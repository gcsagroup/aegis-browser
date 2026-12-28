// Copyright 2026 GCSA

#include "chrome/browser/ui/webui/aegis_agent/assistant_native_channel.h"

#include <algorithm>
#include <cstdint>
#include <deque>
#include <map>
#include <set>
#include <utility>

#include "base/byte_size.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/location.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/task/bind_post_task.h"
#include "base/timer/timer.h"
#include "content/public/browser/browser_thread.h"
#include "net/base/io_buffer.h"
#include "net/base/net_errors.h"
#include "base/uuid.h"
#include "build/build_config.h"
#include "net/base/file_stream.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>
#endif

namespace aegis::assistant {
namespace {
constexpr size_t kMaxFrame = 1024 * 1024;
constexpr size_t kMaxQueuedBytes = 2 * kMaxFrame;
constexpr size_t kMaxPending = 16;

bool Identifier(const std::string* value) {
  return value && !value->empty() && value->size() <= 80 &&
      std::ranges::all_of(*value, [](char ch) {
        return base::IsAsciiAlpha(ch) || base::IsAsciiDigit(ch) ||
               ch == '_' || ch == '-';
      });
}

bool Exact(const base::DictValue& dict,
           std::initializer_list<std::string_view> keys) {
  if (dict.size() != keys.size()) return false;
  return std::ranges::all_of(keys,
      [&dict](std::string_view key) { return dict.contains(key); });
}

bool FixedError(const std::string& error) {
  constexpr std::string_view errors[] = {
      "unavailable", "not-found", "unsupported-page", "no-current-page", "page-loading", "page-dialog-open", "stale-document", "observation-required", "control-changed",
      "not-shared", "scope-mismatch", "foreground-required", "canceled", "timeout",
      "protocol-error", "range-exhausted", "invalid-target",
      "service-lost", "no-selection", "selection-too-large",
      "submission-expired", "submission-unavailable", "tab-close-expired", "tab-close-requires-user",
      "tab-close-requires-background",
      "tab-activation-expired", "quote-sharing-retired"};
  return std::ranges::find(errors, error) != std::end(errors);
}
}  // namespace

std::unique_ptr<AssistantStdioPipes> CreateAssistantStdioPipes(
    base::LaunchOptions& options) {
#if BUILDFLAG(IS_WIN)
  auto pipes = std::make_unique<AssistantStdioPipes>();
  const std::wstring name = L"\\\\.\\pipe\\aegis.assistant." +
      base::UTF8ToWide(base::Uuid::GenerateRandomV4().AsLowercaseString());
  SECURITY_ATTRIBUTES child_security = {sizeof(SECURITY_ATTRIBUTES), nullptr,
                                        TRUE};
  const std::wstring input = name + L".in";
  const std::wstring output = name + L".out";
  // Match Chromium NativeMessaging's overlapped parent / blocking child I/O
  // shape, without its extension registry, manifest, or command interpreter.
  pipes->read_file = base::File(::CreateNamedPipeW(
      output.c_str(), PIPE_ACCESS_INBOUND | FILE_FLAG_OVERLAPPED |
                          FILE_FLAG_FIRST_PIPE_INSTANCE,
      PIPE_TYPE_BYTE | PIPE_REJECT_REMOTE_CLIENTS, 1, 0, 0, 5000, nullptr), true);
  pipes->write_file = base::File(::CreateNamedPipeW(
      input.c_str(), PIPE_ACCESS_OUTBOUND | FILE_FLAG_OVERLAPPED |
                         FILE_FLAG_FIRST_PIPE_INSTANCE,
      PIPE_TYPE_BYTE | PIPE_REJECT_REMOTE_CLIENTS, 1, 0, 0, 5000, nullptr), true);
  if (!pipes->read_file.IsValid() || !pipes->write_file.IsValid()) return nullptr;
  pipes->child_stdin = base::File(::CreateFileW(
      input.c_str(), GENERIC_READ, 0, &child_security, OPEN_EXISTING,
      FILE_ATTRIBUTE_NORMAL, nullptr));
  pipes->child_stdout = base::File(::CreateFileW(
      output.c_str(), GENERIC_WRITE, 0, &child_security, OPEN_EXISTING,
      FILE_ATTRIBUTE_NORMAL, nullptr));
  // Never mix diagnostics with protocol frames or open a console window.
  pipes->child_stderr = base::File(::CreateFileW(
      L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &child_security,
      OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
  if (!pipes->child_stdin.IsValid() || !pipes->child_stdout.IsValid() ||
      !pipes->child_stderr.IsValid()) return nullptr;
  options.stdin_handle = pipes->child_stdin.GetPlatformFile();
  options.stdout_handle = pipes->child_stdout.GetPlatformFile();
  options.stderr_handle = pipes->child_stderr.GetPlatformFile();
  options.inherit_mode = base::LaunchOptions::Inherit::kSpecific;
  options.handles_to_inherit = {options.stdin_handle, options.stdout_handle,
                                options.stderr_handle};
  return pipes;
#else
  // Windows is the first implementation. Other platforms fail this explicit
  // mode rather than silently claiming a native browser capability.
  return nullptr;
#endif
}

class AssistantNativeChannel::Io {
 public:
  Io(RequestHandler request_handler, CancelHandler cancel_handler,
     base::OnceClosure failed);
  ~Io();
  void Start(std::unique_ptr<AssistantStdioPipes> pipes);
  void Request(const std::string& method, base::DictValue payload, Reply reply);
  void SendEvent(const std::string& method, base::DictValue payload);
  void Close();
 private:
  struct Pending;
  using IoResult = base::expected<base::ByteSize, net::Error>;
  void OnConnected(bool read, net::Error result);
  void Read();
  void OnRead(IoResult result);
  bool ConsumeRead(IoResult result);
  bool Dispatch(base::DictValue frame);
  void Respond(const std::string& id, base::DictValue result, std::string error);
  void Timeout(const std::string& id, bool outbound);
  void WriteFrame(base::DictValue frame);
  void Write();
  void OnWritten(IoResult result);
  bool ConsumeWrite(IoResult result);
  void Fail();
  const scoped_refptr<base::SequencedTaskRunner> backing_runner_;
  RequestHandler request_handler_;
  CancelHandler cancel_handler_;
  base::OnceClosure failed_;
  std::unique_ptr<net::FileStream> read_stream_;
  std::unique_ptr<net::FileStream> write_stream_;
  scoped_refptr<net::IOBufferWithSize> read_buffer_;
  scoped_refptr<net::DrainableIOBuffer> write_buffer_;
  std::deque<std::string> writes_;
  size_t queued_bytes_ = 0;
  std::string received_;
  std::map<std::string, std::unique_ptr<Pending>> outbound_;
  std::map<std::string, std::unique_ptr<base::OneShotTimer>> inbound_;
  std::set<std::string> incoming_ids_;
  std::deque<std::string> incoming_order_;
  bool read_connected_ = false;
  bool write_connected_ = false;
  bool read_pending_ = false;
  bool write_pending_ = false;
  bool closed_ = false;
  base::WeakPtrFactory<Io> weak_factory_{this};
};

struct AssistantNativeChannel::Io::Pending {
  Reply reply;
  base::OneShotTimer timer;
};

AssistantNativeChannel::Io::Io(
    RequestHandler request_handler, CancelHandler cancel_handler,
    base::OnceClosure failed)
    : backing_runner_(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskShutdownBehavior::SKIP_ON_SHUTDOWN})),
      request_handler_(std::move(request_handler)),
      cancel_handler_(std::move(cancel_handler)), failed_(std::move(failed)) {}

AssistantNativeChannel::Io::~Io() { Close(); }

void AssistantNativeChannel::Io::Start(std::unique_ptr<AssistantStdioPipes> pipes) {
  if (closed_ || read_stream_ || !pipes) { Fail(); return; }
  read_stream_ = std::make_unique<net::FileStream>(
      std::move(pipes->read_file), backing_runner_);
  write_stream_ = std::make_unique<net::FileStream>(
      std::move(pipes->write_file), backing_runner_);
#if BUILDFLAG(IS_WIN)
  const int read = read_stream_->ConnectNamedPipe(base::BindOnce(
      &AssistantNativeChannel::Io::OnConnected, weak_factory_.GetWeakPtr(), true));
  const int write = write_stream_->ConnectNamedPipe(base::BindOnce(
      &AssistantNativeChannel::Io::OnConnected, weak_factory_.GetWeakPtr(), false));
  if (read != net::ERR_IO_PENDING) OnConnected(true, static_cast<net::Error>(read));
  if (write != net::ERR_IO_PENDING) OnConnected(false, static_cast<net::Error>(write));
#else
  Fail();
#endif
}

void AssistantNativeChannel::Io::OnConnected(bool read, net::Error result) {
  if (closed_) return;
  if (result != net::OK) { Fail(); return; }
  if (read) read_connected_ = true;
  else write_connected_ = true;
  if (read_connected_ && write_connected_) { Read(); Write(); }
}

void AssistantNativeChannel::Io::Request(const std::string& method,
                                     base::DictValue payload, Reply reply) {
  if (closed_ || outbound_.size() >= kMaxPending || method != "surface/open") {
    std::move(reply).Run({}, "service-lost"); return;
  }
  const auto id = base::Uuid::GenerateRandomV4().AsLowercaseString();
  auto pending = std::make_unique<Pending>();
  pending->reply = std::move(reply);
  pending->timer.Start(FROM_HERE, base::Seconds(10), base::BindOnce(
      &AssistantNativeChannel::Io::Timeout, weak_factory_.GetWeakPtr(), id, true));
  outbound_.emplace(id, std::move(pending));
  WriteFrame(base::DictValue().Set("version", 2).Set("kind", "request")
      .Set("id", id).Set("method", method).Set("payload", std::move(payload)));
}

void AssistantNativeChannel::Io::SendEvent(const std::string& method,
                                       base::DictValue payload) {
  if (closed_) return;
  if (method != "surface/closed" && method != "context/closed" && method != "context/changed" &&
      method != "request/cancel" && method != "context/action-interrupted" &&
      method != "context/action-context-changed") { Fail(); return; }
  WriteFrame(base::DictValue().Set("version", 2).Set("kind", "event")
      .Set("method", method).Set("payload", std::move(payload)));
}

void AssistantNativeChannel::Io::Read() {
  while (!closed_ && read_connected_ && !read_pending_) {
    read_buffer_ = base::MakeRefCounted<net::IOBufferWithSize>(4096);
    if (!ConsumeRead(read_stream_->Read(read_buffer_.get(), 4096, base::BindOnce(
            &AssistantNativeChannel::Io::OnRead, weak_factory_.GetWeakPtr())))) return;
  }
}

void AssistantNativeChannel::Io::OnRead(IoResult result) {
  read_pending_ = false;
  if (ConsumeRead(result)) Read();
}

bool AssistantNativeChannel::Io::ConsumeRead(IoResult result) {
  if (closed_) return false;
  if (!result.has_value()) {
    if (result.error() == net::ERR_IO_PENDING) read_pending_ = true;
    else Fail();
    return false;
  }
  if (result->is_zero()) { Fail(); return false; }
  received_.append(read_buffer_->data(), result->InBytes());
  while (received_.size() >= 4) {
    const auto byte = [this](size_t index) {
      return static_cast<uint32_t>(static_cast<unsigned char>(received_[index]));
    };
    const uint32_t size = byte(0) | (byte(1) << 8) | (byte(2) << 16) |
                          (byte(3) << 24);
    if (!size || size > kMaxFrame) { Fail(); return false; }
    if (received_.size() < 4 + size) return true;
    const std::string bytes = received_.substr(4, size);
    received_.erase(0, 4 + size);
    if (!base::IsStringUTF8(bytes)) { Fail(); return false; }
    auto frame = base::JSONReader::ReadDict(bytes, base::JSON_PARSE_RFC, 32);
    if (!frame || !Dispatch(std::move(*frame))) { Fail(); return false; }
    if (closed_) return false;
  }
  return true;
}

bool AssistantNativeChannel::Io::Dispatch(base::DictValue frame) {
  if (frame.FindInt("version") != 2) return false;
  const auto* kind = frame.FindString("kind");
  if (!kind) return false;
  if (*kind == "response") {
    const auto* id = frame.FindString("id");
    const auto ok = frame.FindBool("ok");
    if (!Identifier(id) || !ok || !Exact(frame, *ok
        ? std::initializer_list<std::string_view>{"version", "kind", "id", "ok", "result"}
        : std::initializer_list<std::string_view>{"version", "kind", "id", "ok", "error"})) return false;
    const auto* result = frame.FindDict("result");
    const auto* error = frame.FindString("error");
    if ((*ok && !result) || (!*ok && (!error || !FixedError(*error)))) return false;
    auto found = outbound_.find(*id);
    // A well-formed late response can never acquire a new caller. Outbound
    // UUIDs are private, generated here and never reused across this instance.
    if (found == outbound_.end()) return true;
    auto pending = std::move(found->second);
    outbound_.erase(found);
    // A consumer may fail/reset its Runtime. Do not invoke it while parsing a
    // frame on this carrier's own stack.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(std::move(pending->reply),
                       result ? result->Clone() : base::DictValue(),
                       error ? *error : std::string()));
    return true;
  }
  if (*kind == "event") {
    if (!Exact(frame, {"version", "kind", "method", "payload"})) return false;
    const auto* method = frame.FindString("method");
    const auto* payload = frame.FindDict("payload");
    if (!method || *method != "request/cancel" || !payload ||
        !Exact(*payload, {"id"}) || !Identifier(payload->FindString("id"))) return false;
    const auto& id = *payload->FindString("id");
    inbound_.erase(id);
    cancel_handler_.Run(id);
    return true;
  }
  if (*kind != "request" ||
      !Exact(frame, {"version", "kind", "id", "method", "payload"})) return false;
  const auto* id = frame.FindString("id");
  const auto* method = frame.FindString("method");
  const auto* payload = frame.FindDict("payload");
  if (!Identifier(id) || !method || !payload ||
      (*method != "context/catalog" && *method != "context/bind" && *method != "context/rebind" &&
       *method != "context/pins" && *method != "context/open-session" && *method != "context/open-branch" &&
       *method != "context/open-link" && *method != "context/open-settings" && *method != "context/read" &&
       *method != "context/read-created" &&
       *method != "context/read-retired-navigation" &&
       *method != "context/read-linked-scope" && *method != "context/read-linked" &&
       *method != "context/reference-scope" && *method != "context/reference-read" &&
       *method != "context/selection" && *method != "context/ack-selection" &&
       *method != "context/capture-begin" && *method != "context/capture-status" &&
       *method != "context/capture-read" && *method != "context/capture-release" && *method != "context/capture-seal" &&
       *method != "context/screenshot-begin" && *method != "context/screenshot-status" &&
       *method != "context/screenshot-read" && *method != "context/screenshot-release" &&
       *method != "context/workspace-screenshot-begin" && *method != "context/workspace-screenshot-status" &&
       *method != "context/workspace-screenshot-read" && *method != "context/workspace-screenshot-release" &&
       *method != "context/action-permission" && *method != "context/action-begin" &&
       *method != "context/action-linked-prepare" && *method != "context/action-linked-begin" &&
       *method != "context/action" && *method != "context/action-end" &&
       *method != "context/navigation-bind" && *method != "context/navigation" &&
        *method != "context/navigation-end" && *method != "context/tab-command" &&
        *method != "context/download-status" && *method != "context/conversation-view" && *method != "context/workspace" &&
        *method != "context/workspace-preview") || incoming_ids_.contains(*id) ||
      inbound_.size() >= kMaxPending) return false;
  incoming_ids_.insert(*id); incoming_order_.push_back(*id);
  if (incoming_order_.size() > 4096) {
    incoming_ids_.erase(incoming_order_.front()); incoming_order_.pop_front();
  }
  auto timer = std::make_unique<base::OneShotTimer>();
  const auto* query = payload->FindDict("query");
  const auto* operation = query ? query->FindString("operation") : nullptr;
  // Allow Actor to observe navigation and stop input in the old renderer.
  // Host waits one second longer for a click or authorized submission reply.
  const bool waits_for_actor_input =
      *method == "context/action" && operation &&
      (*operation == "click" || *operation == "approved-submit");
  // Workspace input is nested one level deeper than context/action.
  // The runner owns cancellation. Reserve time for its stop acknowledgement
  // before the channel or the host expires the same request.
  const auto* outer = payload->FindString("operation");
  const bool workspace_action = *method == "context/workspace" && outer &&
                                *outer == "action" && operation;
  const auto timeout = workspace_action
      ? kWorkspaceActionBudget + base::Seconds(1)
      : waits_for_actor_input ? base::Seconds(15) : base::Seconds(10);
  timer->Start(FROM_HERE, timeout, base::BindOnce(
      &AssistantNativeChannel::Io::Timeout, weak_factory_.GetWeakPtr(), *id, false));
  inbound_.emplace(*id, std::move(timer));
  request_handler_.Run(*id, *method, *payload, base::BindOnce(
      &AssistantNativeChannel::Io::Respond, weak_factory_.GetWeakPtr(), *id));
  return true;
}

void AssistantNativeChannel::Io::Respond(const std::string& id,
                                     base::DictValue result, std::string error) {
  if (closed_ || !inbound_.erase(id)) return;
  if (!error.empty() && !FixedError(error)) { Fail(); return; }
  auto frame = base::DictValue().Set("version", 2).Set("kind", "response")
      .Set("id", id).Set("ok", error.empty());
  if (error.empty()) frame.Set("result", std::move(result));
  else frame.Set("error", error);
  WriteFrame(std::move(frame));
}

void AssistantNativeChannel::Io::Timeout(const std::string& id, bool outbound) {
  if (closed_) return;
  if (outbound) {
    auto found = outbound_.find(id);
    if (found == outbound_.end()) return;
    auto pending = std::move(found->second);
    outbound_.erase(found);
    SendEvent("request/cancel", base::DictValue().Set("id", id));
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(std::move(pending->reply), base::DictValue(), "timeout"));
  } else {
    cancel_handler_.Run(id);
    Respond(id, {}, "timeout");
  }
}

void AssistantNativeChannel::Io::WriteFrame(base::DictValue frame) {
  if (closed_) return;
  std::string json;
  if (!base::JSONWriter::Write(frame, &json) || json.empty() ||
      json.size() > kMaxFrame || writes_.size() >= 64 ||
      queued_bytes_ + json.size() + 4 > kMaxQueuedBytes) { Fail(); return; }
  const uint32_t size = static_cast<uint32_t>(json.size());
  std::string bytes(4, '\0');
  for (unsigned i = 0; i < 4; ++i) bytes[i] = static_cast<char>(size >> (i * 8));
  bytes += json; queued_bytes_ += bytes.size();
  writes_.push_back(std::move(bytes)); Write();
}

void AssistantNativeChannel::Io::Write() {
  while (!closed_ && write_connected_ && !write_pending_) {
    if (!write_buffer_ || !write_buffer_->BytesRemaining()) {
      write_buffer_.reset();
      if (writes_.empty()) return;
      auto bytes = std::move(writes_.front()); writes_.pop_front();
      queued_bytes_ -= bytes.size();
      const int size = static_cast<int>(bytes.size());
      write_buffer_ = base::MakeRefCounted<net::DrainableIOBuffer>(
          base::MakeRefCounted<net::StringIOBuffer>(std::move(bytes)), size);
    }
    if (!ConsumeWrite(write_stream_->Write(write_buffer_.get(),
        write_buffer_->BytesRemaining(), base::BindOnce(
            &AssistantNativeChannel::Io::OnWritten, weak_factory_.GetWeakPtr())))) return;
  }
}

void AssistantNativeChannel::Io::OnWritten(IoResult result) {
  write_pending_ = false;
  if (ConsumeWrite(result)) Write();
}

bool AssistantNativeChannel::Io::ConsumeWrite(IoResult result) {
  if (closed_) return false;
  if (!result.has_value()) {
    if (result.error() == net::ERR_IO_PENDING) write_pending_ = true;
    else Fail();
    return false;
  }
  if (result->is_zero()) { Fail(); return false; }
  write_buffer_->DidConsume(static_cast<int>(result->InBytes()));
  return true;
}

void AssistantNativeChannel::Io::Close() {
  if (closed_) return;
  closed_ = true;
  weak_factory_.InvalidateWeakPtrs();
  read_stream_.reset(); write_stream_.reset();
  read_buffer_.reset(); write_buffer_.reset();
  received_.clear(); writes_.clear(); inbound_.clear();
  auto pending = std::move(outbound_);
  // Complete independently of our lifetime; callers may tear down the Runtime.
  for (auto& [id, value] : pending) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(std::move(value->reply), base::DictValue(), "service-lost"));
  }
}

void AssistantNativeChannel::Io::Fail() {
  if (closed_) return;
  Close();
  if (failed_) base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, std::move(failed_));
}

AssistantNativeChannel::AssistantNativeChannel(
    RequestHandler request_handler, CancelHandler cancel_handler,
    base::OnceClosure failed)
    : owner_runner_(base::SequencedTaskRunner::GetCurrentDefault()),
      io_(content::GetIOThreadTaskRunner({}),
          base::BindRepeating(
              [](scoped_refptr<base::SequencedTaskRunner> owner,
                 RequestHandler handler, const std::string& id,
                 const std::string& method, const base::DictValue& payload,
                 Reply reply) {
                owner->PostTask(FROM_HERE, base::BindOnce(handler, id, method,
                    payload.Clone(), base::BindPostTask(
                        content::GetIOThreadTaskRunner({}), std::move(reply))));
              }, owner_runner_, std::move(request_handler)),
          base::BindPostTask(owner_runner_, std::move(cancel_handler)),
          base::BindPostTask(owner_runner_, std::move(failed))) {}

AssistantNativeChannel::~AssistantNativeChannel() { Close(); }

void AssistantNativeChannel::Start(std::unique_ptr<AssistantStdioPipes> pipes) {
  if (!closed_) io_.AsyncCall(&Io::Start).WithArgs(std::move(pipes));
}

void AssistantNativeChannel::Request(const std::string& method,
                                     base::DictValue payload, Reply reply) {
  if (closed_) { std::move(reply).Run({}, "service-lost"); return; }
  io_.AsyncCall(&Io::Request).WithArgs(method, std::move(payload),
      base::BindPostTask(owner_runner_, std::move(reply)));
}

void AssistantNativeChannel::SendEvent(const std::string& method,
                                       base::DictValue payload) {
  if (!closed_) io_.AsyncCall(&Io::SendEvent).WithArgs(method, std::move(payload));
}

void AssistantNativeChannel::Close() {
  if (closed_) return;
  closed_ = true;
  io_.Reset();
}

}  // namespace aegis::assistant
