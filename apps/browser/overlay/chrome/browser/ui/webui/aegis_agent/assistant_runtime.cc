// Copyright 2026 GCSA

#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"

#include <algorithm>
#include <optional>
#include <string_view>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/process/kill.h"
#include "base/process/environment_internal.h"
#include "base/process/launch.h"
#include "base/process/process.h"
#include "base/process/process_handle.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_native_channel.h"
#include "chrome/common/aegis/features.h"
#include "crypto/hash.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>

#include "base/win/scoped_handle.h"
#endif

namespace aegis::assistant {
namespace {

std::string AssistantUiLocale() {
  return g_browser_process ? g_browser_process->GetApplicationLocale() : "en";
}

// 启动任务在后台线程使用提交时捕获的语言，不访问浏览器全局对象。
const char* RuntimeText(std::string_view locale,
                        const char* simplified,
                        const char* english,
                        const char* traditional) {
  if (!locale.starts_with("zh")) {
    return english;
  }
  return locale.starts_with("zh-TW") || locale.starts_with("zh-HK") ||
                 locale.starts_with("zh-MO") || locale.starts_with("zh-Hant")
             ? traditional
             : simplified;
}

constexpr char kNodeSwitch[] = "aegis-assistant-node";
constexpr char kModelSwitch[] = "aegis-assistant-model-config";
constexpr char kNativeChannelSwitch[] = "aegis-assistant-native-channel";
constexpr char kProfileRuntimeKey[] = "aegis-assistant-runtime-v1";
constexpr size_t kMaxDiagnosticBytes = 32 * 1024;
constexpr size_t kMaxDiagnosticEvents = 512;
constexpr auto kStartupTimeout = base::Seconds(45);

#if BUILDFLAG(IS_WIN)
constexpr auto kProgressInterval = base::Seconds(15);
constexpr auto kMaxStartupTimeout = base::Seconds(120);

// 仅在启动期检查助手进程自身的读取进度。无进展、取样失败或到达
// 总时限时均不续期。沿用原截止点，避免轮询延迟累积成额外等待。
struct StartupReads {
  base::TimeDelta extended;
  std::optional<uint64_t> last_bytes;

  bool ShouldSample(base::TimeDelta remaining) const {
    if (!last_bytes) {
      // 在首次截止前 15 秒记下基线，不能拿进程创建以来的总量当进度。
      return remaining.is_positive() && remaining <= kProgressInterval;
    }
    return !remaining.is_positive() && remaining > -kProgressInterval &&
           kStartupTimeout + extended < kMaxStartupTimeout;
  }

  bool Advance(uint64_t bytes) {
    const bool progressed = last_bytes && bytes > *last_bytes;
    last_bytes = bytes;
    if (progressed) {
      extended += kProgressInterval;
    }
    return progressed;
  }
};
#endif

// AegisService exposes the owned DevTools endpoint as the validated
// host:port pair used by its settings UI. The assistant Host accepts a URL
// because Playwright's connectOverCDP contract is URL-shaped. Keep that
// conversion at this boundary instead of changing the service-wide address
// contract or making the child guess the transport format.
std::string PlaywrightEndpointFromAiControlAddress(
    const std::string& address) {
  if (address.empty()) {
    return std::string();
  }
  return base::StartsWith(address, "http://",
                          base::CompareCase::INSENSITIVE_ASCII) ||
                 base::StartsWith(address, "https://",
                                  base::CompareCase::INSENSITIVE_ASCII)
             ? address
             : "http://" + address;
}

const char* StageName(StartupStage stage) {
  switch (stage) {
    case StartupStage::kDocumentCreated: return "document_created";
    case StartupStage::kDocumentCommitted: return "document_committed";
    case StartupStage::kNativeViewCreated: return "native_view_created";
    case StartupStage::kNativeNavigationStarted: return "native_navigation_started";
    case StartupStage::kNativeNavigationCommitted: return "native_navigation_committed";
    case StartupStage::kNativeNavigationError: return "native_navigation_error";
    case StartupStage::kNativeNavigationFailed: return "native_navigation_failed";
    case StartupStage::kNativeDocumentLoaded: return "native_document_loaded";
    case StartupStage::kNativeServiceLost: return "native_service_lost";
    case StartupStage::kChildNavigationStarted: return "child_navigation_started";
    case StartupStage::kChildNavigationSucceeded: return "child_navigation_succeeded";
    case StartupStage::kChildNavigationError: return "child_navigation_error";
    case StartupStage::kChildNavigationFailed: return "child_navigation_failed";
    case StartupStage::kChildOriginExpected: return "child_origin_expected";
    case StartupStage::kChildOriginOpaque: return "child_origin_opaque";
    case StartupStage::kChildOriginOther: return "child_origin_other";
    case StartupStage::kHostStart: return "host_start";
    case StartupStage::kProcessCreated: return "process_created";
    case StartupStage::kStartupExtended: return "startup_extended";
    case StartupStage::kReadyVerified: return "ready_verified";
    case StartupStage::kHostFailed: return "host_failed";
    case StartupStage::kBootstrapRequest: return "bootstrap_request";
    case StartupStage::kBootstrapReply: return "bootstrap_reply";
    case StartupStage::kReloadRequired: return "reload_required";
    case StartupStage::kNativeRefreshRequested: return "native_refresh_requested";
    case StartupStage::kWrapperLoaded: return "wrapper_loaded";
    case StartupStage::kBootstrapReceived: return "bootstrap_received";
    case StartupStage::kFrameRequested: return "frame_requested";
    case StartupStage::kFrameLoaded: return "frame_loaded";
    case StartupStage::kSurfaceReady: return "surface_ready";
    case StartupStage::kClientReady: return "client_ready";
    case StartupStage::kStartupFailed: return "startup_failed";
    case StartupStage::kShowUI: return "show_ui";
    case StartupStage::kShowUINoEmbedder: return "show_ui_no_embedder";
    case StartupStage::kConsoleCSP: return "console_csp";
    case StartupStage::kConsoleTrustedTypes: return "console_trusted_types";
    case StartupStage::kConsoleReferenceError: return "console_reference_error";
    case StartupStage::kConsoleTypeError: return "console_type_error";
    case StartupStage::kConsoleModule: return "console_module";
    case StartupStage::kConsoleNetwork: return "console_network";
    case StartupStage::kConsoleOther: return "console_other";
  }
  return "unknown_stage";
}

const char* ScriptName(StartupScript script) {
  switch (script) {
    case StartupScript::kUnknown: return "unknown";
    case StartupScript::kWrapper: return "assistant.js";
    case StartupScript::kMojo: return "aegis_agent.mojom-webui.js";
    case StartupScript::kClientApp: return "app.js";
    case StartupScript::kBoot: return "boot_script";
    case StartupScript::kSharedMojo: return "shared_mojo";
  }
  return "unknown";
}

void WriteStartupRecord(const base::FilePath& path, const std::string& record) {
  if (!base::CreateDirectory(path.DirName())) return;
  std::string previous;
  if (!base::ReadFileToStringWithMaxSize(path, &previous, kMaxDiagnosticBytes)) {
    previous.clear();
  }
  if (previous.size() + record.size() > kMaxDiagnosticBytes) {
    const size_t excess = previous.size() + record.size() - kMaxDiagnosticBytes;
    const size_t end = previous.find('\n', excess);
    previous.erase(0, end == std::string::npos ? previous.size() : end + 1);
  }
  // Each write is bounded even if a prior process left an oversized log. This
  // log is diagnostic-only and must never delay or determine application state.
  previous += record;
  if (previous.size() <= kMaxDiagnosticBytes) base::WriteFile(path, previous);
}

void DeleteReadyFile(const base::FilePath& path) {
  if (!path.empty()) {
    base::DeleteFile(path);
  }
}

void FinishChild(base::Process process,
                 const base::FilePath& ready_path,
                 std::shared_ptr<bool> can_launch) {
  if (process.IsValid()) {
    int exit_code = 0;
    *can_launch = process.WaitForExitWithTimeout(base::Seconds(5), &exit_code);
  }
  DeleteReadyFile(ready_path);
}

}  // namespace

struct AssistantRuntime::Child {
  Child(scoped_refptr<base::SequencedTaskRunner> runner,
        std::shared_ptr<bool> allowed)
      : io_runner(std::move(runner)), can_launch(std::move(allowed)) {}

  const scoped_refptr<base::SequencedTaskRunner> io_runner;
  const std::shared_ptr<bool> can_launch;
  base::Process process;
#if BUILDFLAG(IS_WIN)
  // The browser owns the Host and its descendants, including an optional local
  // vision runner. Never inherit this handle: its last close revokes the tree.
  base::win::ScopedHandle job;
  std::optional<StartupReads> startup_reads;
#endif
  base::FilePath ready_path;
  std::string error;
  std::unique_ptr<AssistantStdioPipes> pipes;

  ~Child() {
    if (process.IsValid()) {
      // The process is not owned by a WebUI view. Profile teardown (or a failed
      // startup) revokes this local service; the Node parent-watch is a crash
      // fallback, not the primary owner.
      process.Terminate(/*exit_code=*/0, /*wait=*/false);
    }
    // A subsequent Launch uses this same sequence, so a failed child releases
    // its process and data handles before an explicit retry starts another.
    io_runner->PostTask(FROM_HERE, base::BindOnce(
        &FinishChild, std::move(process), ready_path, can_launch));
  }
};

struct AssistantRuntime::Ready {
  enum class Kind { kPending, kReady, kInvalid };
  Kind kind = Kind::kPending;
  int port = 0;
};

bool IsAssistantMode() {
#if BUILDFLAG(IS_ANDROID)
  return false;
#else
  return !aegis::features::BundledAssistantRoot().empty() ||
         base::CommandLine::ForCurrentProcess()->HasSwitch(aegis::features::kAssistantRuntimeSwitch);
#endif
}

bool IsAssistantProfileSupported(const Profile* profile) {
  return profile && profile->IsRegularProfile() && !profile->IsGuestSession() &&
         !profile->IsSystemProfile();
}

base::TimeDelta AssistantRuntime::SurfaceBootstrapTimeout() {
#if BUILDFLAG(IS_WIN)
  if (!aegis::features::BundledAssistantRoot().empty()) {
    // 服务就绪后还需等待原生通道注册侧栏（最多 10 秒）与回调调度。
    return kMaxStartupTimeout + base::Seconds(15);
  }
#endif
  return base::Seconds(50);
}

AssistantRuntime* AssistantRuntime::Get(Profile* profile) {
  if (!IsAssistantMode() || !IsAssistantProfileSupported(profile)) {
    return nullptr;
  }
  if (!profile->GetUserData(kProfileRuntimeKey)) {
    profile->SetUserData(kProfileRuntimeKey,
                         std::make_unique<AssistantRuntime>(profile));
  }
  return static_cast<AssistantRuntime*>(profile->GetUserData(kProfileRuntimeKey));
}

AssistantRuntime::AssistantRuntime(Profile* profile)
    : data_root_(profile->GetPath().AppendASCII("AegisAssistant")),
      profile_(profile),
      io_runner_(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskShutdownBehavior::BLOCK_SHUTDOWN})),
      diagnostic_runner_(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskPriority::BEST_EFFORT,
           base::TaskShutdownBehavior::SKIP_ON_SHUTDOWN})) {
  browser_broker_ = std::make_unique<AssistantBrowserBroker>(profile,
      base::BindRepeating(&AssistantRuntime::OnBrowserContextClosed,
                          weak_factory_.GetWeakPtr()),
      base::BindRepeating(&AssistantRuntime::OnBrowserContextChanged,
                          weak_factory_.GetWeakPtr()),
      base::BindRepeating(&AssistantRuntime::OnActionInterrupted,
                          weak_factory_.GetWeakPtr()),
      base::BindRepeating(&AssistantRuntime::OnActionContextChanged,
                          weak_factory_.GetWeakPtr()));
  const auto* command = base::CommandLine::ForCurrentProcess();
  native_channel_enabled_ = !aegis::features::BundledAssistantRoot().empty() ||
                            command->HasSwitch(kNativeChannelSwitch);
  native_channel_valid_ = !command->HasSwitch(kNativeChannelSwitch) ||
      command->GetSwitchValueASCII(kNativeChannelSwitch) == "stdio-v2";
}

AssistantRuntime::~AssistantRuntime() {
  weak_factory_.InvalidateWeakPtrs(); timer_.Stop();
  if (native_channel_) native_channel_->Close();
  browser_broker_->Reset();
  native_channel_.reset(); browser_broker_.reset(); child_.reset();
}

std::string AssistantRuntime::service_instance_id() const {
  return state_ == State::kReady ? token_digest_ : std::string();
}

base::RepeatingCallback<bool()> AssistantRuntime::GetCurrentServiceGuard() {
  if (state_ != State::kReady || ready_origin_.empty() || token_digest_.empty())
    return {};
  return base::BindRepeating(
      [](base::WeakPtr<AssistantRuntime> runtime, const std::string& digest,
         const std::string& origin) {
        if (!runtime || runtime->state_ != State::kReady ||
            runtime->token_digest_ != digest || runtime->ready_origin_ != origin ||
            !runtime->child_ || !runtime->child_->process.IsValid()) return false;
        int exit_code = 0;
        return base::GetTerminationStatus(runtime->child_->process.Handle(),
                                           &exit_code) ==
               base::TERMINATION_STATUS_STILL_RUNNING;
      },
      weak_factory_.GetWeakPtr(), token_digest_, ready_origin_);
}

uint32_t AssistantRuntime::NewViewId() {
  return ++view_sequence_;
}

void AssistantRuntime::RecordStartup(StartupStage stage,
                                      uint32_t view_id,
                                      StartupScript script,
                                      int32_t line,
                                      int32_t net_error,
                                      int32_t http_status) {
  if (diagnostic_count_ >= kMaxDiagnosticEvents) return;
  ++diagnostic_count_;
  const std::string record =
      base::NumberToString(base::Time::Now().InMillisecondsSinceUnixEpoch()) +
      " stage=" + StageName(stage) + " view=" + base::NumberToString(view_id) +
      " script=" + ScriptName(script) +
      " line=" + base::NumberToString(std::clamp(line, 0, 100000)) +
      " net_error=" + base::NumberToString(std::clamp(net_error, -10000, 0)) +
      " http_status=" + base::NumberToString(
          http_status >= 100 && http_status <= 599 ? http_status : 0) + "\n";
  diagnostic_runner_->PostTask(FROM_HERE, base::BindOnce(
      &WriteStartupRecord,
      data_root_.AppendASCII("runtime").AppendASCII("startup-native.log"),
      record));
}

void AssistantRuntime::RecordCapture(CaptureStage stage, int width, int height,
                                     int code) {
  if (diagnostic_count_ >= kMaxDiagnosticEvents) return;
  ++diagnostic_count_;
  const char* name = "capture_unknown";
  switch (stage) {
    case CaptureStage::kBegin: name = "capture_begin"; break;
    case CaptureStage::kSelected: name = "capture_selected"; break;
    case CaptureStage::kSurfaceError: name = "capture_surface_error"; break;
    case CaptureStage::kEncodeError: name = "capture_encode_error"; break;
    case CaptureStage::kReady: name = "capture_ready"; break;
    case CaptureStage::kCanceled: name = "capture_canceled"; break;
  }
  const std::string record =
      base::NumberToString(base::Time::Now().InMillisecondsSinceUnixEpoch()) +
      " stage=" + name + " width=" + base::NumberToString(std::clamp(width, 0, 100000)) +
      " height=" + base::NumberToString(std::clamp(height, 0, 100000)) +
      " code=" + base::NumberToString(std::clamp(code, -1000, 1000)) + "\n";
  diagnostic_runner_->PostTask(FROM_HERE, base::BindOnce(
      &WriteStartupRecord,
      data_root_.AppendASCII("runtime").AppendASCII("startup-native.log"), record));
}

void AssistantRuntime::GetBootstrap(BootstrapCallback callback) {
  if (!native_channel_valid_) {
    std::move(callback).Run(
        {}, RuntimeText(AssistantUiLocale(), "助手原生通道参数无效。",
                        "The assistant channel settings are invalid.",
                        "助手原生通道參數無效。"));
    return;
  }
  if (state_ == State::kReady) {
    int exit_code = 0;
    if (base::GetTerminationStatus(child_->process.Handle(), &exit_code) !=
        base::TERMINATION_STATUS_STILL_RUNNING) {
      Fail(RuntimeText(AssistantUiLocale(), "助手进程已退出，请重试。",
                       "The assistant process stopped. Try again.",
                       "助手程序已結束，請重試。"));
      std::move(callback).Run({}, error_);
      return;
    }
    std::move(callback).Run(ready_origin_ + "/#" + token_, {});
    return;
  }
  pending_.push_back(std::move(callback));
  if (state_ == State::kIdle || state_ == State::kFailed) {
    Start();
  }
}

void AssistantRuntime::GetSurfaceBootstrap(
    const std::string& surface_id,
    base::WeakPtr<BrowserWindowInterface> window,
    base::RepeatingCallback<bool()> surface_current,
    BootstrapCallback callback) {
  GetBootstrap(base::BindOnce(&AssistantRuntime::OnSurfaceServiceReady,
      weak_factory_.GetWeakPtr(), surface_id, window, std::move(surface_current),
      std::move(callback)));
}

void AssistantRuntime::OnSurfaceServiceReady(
    std::string surface_id, base::WeakPtr<BrowserWindowInterface> window,
    base::RepeatingCallback<bool()> surface_current, BootstrapCallback callback,
    std::string url, std::string error) {
  if (!surface_current.Run()) return;
  if (!error.empty() || !native_channel_enabled_) {
    std::move(callback).Run(std::move(url), std::move(error)); return;
  }
  base::DictValue registration;
  if (!native_channel_ || state_ != State::kReady ||
      !browser_broker_->OpenSurface(surface_id, window, registration)) {
    std::move(callback).Run(
        {},
        RuntimeText(AssistantUiLocale(), "助手窗口范围未能登记，请重试。",
                    "Could not register the assistant window scope. Try again.",
                    "無法登記助手視窗範圍，請重試。"));
    return;
  }
  const std::string capability = *registration.FindString("capability");
  native_channel_->Request("surface/open", std::move(registration), base::BindOnce(
      &AssistantRuntime::OnSurfaceOpened, weak_factory_.GetWeakPtr(), generation_,
      surface_id, capability, std::move(surface_current), std::move(callback)));
}

void AssistantRuntime::OnSurfaceOpened(
    size_t generation, std::string surface_id, std::string capability,
    base::RepeatingCallback<bool()> surface_current, BootstrapCallback callback,
    base::DictValue result, std::string error) {
  if (generation != generation_ || !surface_current.Run()) {
    CloseSurface(surface_id); return;
  }
  if (!error.empty() || state_ != State::kReady || result.size() != 1 ||
      result.FindBool("accepted") != true ||
      !browser_broker_->ConfirmSurface(surface_id)) {
    CloseSurface(surface_id);
    std::move(callback).Run(
        {},
        RuntimeText(
            AssistantUiLocale(), "助手窗口连接登记失败，请重试。",
            "Could not register the assistant window connection. Try again.",
            "助手視窗連線登記失敗，請重試。"));
    return;
  }
  std::move(callback).Run(ready_origin_ + "/#" + capability, {});
}

void AssistantRuntime::CloseSurface(const std::string& surface_id) {
  if (surface_id.empty() || !browser_broker_) return;
  browser_broker_->CloseSurface(surface_id);
  if (native_channel_) native_channel_->SendEvent(
      "surface/closed", base::DictValue().Set("surfaceId", surface_id));
}
void AssistantRuntime::SetSurfaceVisible(const std::string& surface_id, bool visible) {
  if (browser_broker_ && !surface_id.empty()) browser_broker_->SetSurfaceVisible(surface_id, visible);
}
bool AssistantRuntime::InterruptActions(BrowserWindowInterface& window) {
  return state_ == State::kReady && browser_broker_ && browser_broker_->InterruptActions(window);
}
void AssistantRuntime::OnActionInterrupted(const std::string& context_id, const std::string& session, const std::string& request) {
  if (state_ == State::kReady && native_channel_)
    native_channel_->SendEvent("context/action-interrupted", base::DictValue()
        .Set("contextId", context_id).Set("sessionId", session).Set("requestId", request));
}
void AssistantRuntime::OnActionContextChanged(base::DictValue change) {
  if (state_ == State::kReady && native_channel_)
    native_channel_->SendEvent("context/action-context-changed", std::move(change));
}

void AssistantRuntime::OnNativeRequest(
    size_t generation, const std::string& id, const std::string& method,
    const base::DictValue& payload,
    base::OnceCallback<void(base::DictValue, std::string)> reply) {
  if (generation != generation_ || state_ != State::kReady) {
    std::move(reply).Run({}, "service-lost"); return;
  }
  auto current = GetCurrentServiceGuard();
  if (!current || !current.Run()) {
    std::move(reply).Run({}, "service-lost"); return;
  }
  browser_broker_->HandleRequest(id, method, payload, std::move(reply));
}

void AssistantRuntime::OnNativeCancel(size_t generation, const std::string& id) {
  if (generation == generation_) browser_broker_->CancelRequest(id);
}

void AssistantRuntime::OnBrowserContextChanged(const std::string& context_id,
                                               int revision) {
  if (state_ == State::kReady && native_channel_) native_channel_->SendEvent(
      "context/changed", base::DictValue().Set("contextId", context_id).Set("revision", revision));
}

void AssistantRuntime::OnBrowserContextClosed(const std::string& context_id) {
  if (state_ == State::kReady && native_channel_) native_channel_->SendEvent(
      "context/closed", base::DictValue().Set("contextId", context_id));
}

void AssistantRuntime::OnNativeFailed(size_t generation) {
  if (generation == generation_ &&
      (state_ == State::kReady || state_ == State::kStarting))
    Fail(state_ == State::kStarting
             ? RuntimeText(AssistantUiLocale(),
                           "助手启动连接已中断。请重新打开侧栏；如仍失败，请联"
                           "系管理员（HOST_START_CHANNEL_CLOSED）。",
                           "The assistant disconnected during startup. Reopen "
                           "the sidebar. If this continues, contact your "
                           "administrator (HOST_START_CHANNEL_CLOSED).",
                           "助手啟動時連線中斷。請重新開啟側欄，若仍失敗，請聯"
                           "絡管理員（HOST_START_CHANNEL_CLOSED）。")
             : RuntimeText(AssistantUiLocale(),
                           "助手连接已中断。请重新打开侧栏，并先检查原任务状态"
                           "，避免重复操作（HOST_CONNECTION_CLOSED）。",
                           "The assistant disconnected. Reopen the sidebar and "
                           "check the task status before trying again "
                           "(HOST_CONNECTION_CLOSED).",
                           "助手連線中斷。請重新開啟側欄，並先檢查原任務狀態，"
                           "避免重複操作（HOST_CONNECTION_CLOSED）。"));
}

void AssistantRuntime::LaunchChild(const base::FilePath& ready_path,
                                   std::string playwright_endpoint) {
  if (state_ != State::kStarting || child_ || launch_pending_) {
    return;
  }
  io_runner_->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(&AssistantRuntime::Launch, io_runner_, can_launch_,
                     data_root_, ready_path, token_,
                     std::move(playwright_endpoint),
                     g_browser_process ? g_browser_process->GetApplicationLocale() : "en",
                     native_channel_enabled_),
      base::BindOnce(&AssistantRuntime::OnLaunched, weak_factory_.GetWeakPtr(),
                     generation_));
  launch_pending_ = true;
}

std::unique_ptr<AssistantRuntime::Child> AssistantRuntime::Launch(
    scoped_refptr<base::SequencedTaskRunner> io_runner,
    std::shared_ptr<bool> can_launch,
    const base::FilePath& data_root,
    const base::FilePath& ready_path,
    const std::string& token,
    const std::string& playwright_endpoint,
    const std::string& ui_locale,
    bool native_channel) {
  auto child = std::make_unique<Child>(std::move(io_runner), can_launch);
  child->ready_path = ready_path;
  if (!*can_launch) {
    child->error =
        RuntimeText(ui_locale, "助手上一个进程未能退出，请重启开发浏览器。",
                    "The previous assistant process is still running. Restart "
                    "the development browser.",
                    "上一個助手程序未能結束，請重新啟動開發版瀏覽器。");
    return child;
  }
  const auto* command = base::CommandLine::ForCurrentProcess();
  const auto bundle = aegis::features::BundledAssistantRoot();
  const auto runtime = bundle.empty()
      ? command->GetSwitchValuePath(aegis::features::kAssistantRuntimeSwitch)
      : bundle.AppendASCII("assistant");
  const auto node = bundle.empty()
      ? command->GetSwitchValuePath(kNodeSwitch)
      : bundle.AppendASCII("tools").AppendASCII("node").AppendASCII("node.exe");
  const auto config = bundle.empty() ? command->GetSwitchValuePath(kModelSwitch)
                                     : base::FilePath();
  const auto entry = bundle.empty()
      ? runtime.AppendASCII("dist").AppendASCII("src")
            .AppendASCII("server").AppendASCII("main.js")
      : bundle.AppendASCII("bootstrap.mjs");
  if (!runtime.IsAbsolute() || !node.IsAbsolute() ||
      (!config.empty() && (!config.IsAbsolute() || !base::PathExists(config))) ||
      !base::PathExists(entry) || !base::PathExists(node) ||
      !base::CreateDirectory(ready_path.DirName())) {
    child->error =
        RuntimeText(ui_locale, "助手启动路径未配置完整，请检查开发配置。",
                    "The assistant startup paths are incomplete. Check your "
                    "development settings.",
                    "助手啟動路徑設定不完整，請檢查開發設定。");
    return child;
  }
  base::CommandLine launch(node);
  launch.AppendArgPath(entry);
  launch.AppendArg("--data-root");
  launch.AppendArgPath(data_root);
  if (!config.empty()) {
    launch.AppendArg("--model-config");
    launch.AppendArgPath(config);
  }
  launch.AppendArg("--ready-file");
  launch.AppendArgPath(ready_path);
  launch.AppendArg("--parent-pid");
  launch.AppendArg(base::NumberToString(base::GetCurrentProcId()));
  base::LaunchOptions options;
  options.current_directory = runtime;
#if BUILDFLAG(IS_WIN)
  options.start_hidden = true;
  if (!bundle.empty()) {
    child->startup_reads.emplace();
  }
  child->job.Set(::CreateJobObjectW(nullptr, nullptr));
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!child->job.is_valid() ||
      !::SetInformationJobObject(child->job.get(), JobObjectExtendedLimitInformation,
                                &limits, sizeof(limits))) {
    child->error = RuntimeText(
        ui_locale, "助手进程托管未能建立，请重新打开侧栏。",
        "Could not manage the assistant process. Reopen the sidebar.",
        "無法建立助手程序管理，請重新開啟側欄。");
    return child;
  }
  // LaunchProcess fails closed if assignment fails. Child descendants remain
  // in this job; no breakaway or global process-name termination is enabled.
  options.job_handle = child->job.get();
  // AlterEnvironment removes empty changes, but matches spelling exactly while
  // Windows environment lookup is case-insensitive. Remove existing spellings
  // of Node preload settings and the bootstrap key before adding our key.
  // This bounded snapshot is never logged or passed to the renderer.
  const auto inherited = base::internal::GetEnvironment();
  const std::wstring_view block(inherited.data(), inherited.size());
  size_t offset = 0;
  while (offset < block.size() && block[offset] != L'\0') {
    const size_t end = block.find(L'\0', offset);
    if (end == std::wstring_view::npos) break;
    const size_t equals = block.find(L'=', offset);
    if (equals < end) {
      const auto name = block.substr(offset, equals - offset);
      if (base::EqualsCaseInsensitiveASCII(name, L"NODE_OPTIONS") ||
          base::EqualsCaseInsensitiveASCII(name, L"NODE_PATH") ||
          base::EqualsCaseInsensitiveASCII(
              name, L"AEGIS_ASSISTANT_BOOTSTRAP_TOKEN") ||
          base::EqualsCaseInsensitiveASCII(
              name, L"AEGIS_ASSISTANT_NATIVE_CHANNEL") ||
          base::EqualsCaseInsensitiveASCII(
              name, L"AEGIS_ASSISTANT_UI_LOCALE") ||
              base::EqualsCaseInsensitiveASCII(
                  name, L"AEGIS_ASSISTANT_PLAYWRIGHT_CDP_ENDPOINT")) {
        options.environment[std::wstring(name)] = L"";
      }
    }
    offset = end + 1;
  }
  options.environment[L"NODE_OPTIONS"] = L"";
  options.environment[L"NODE_PATH"] = L"";
  options.environment[L"AEGIS_ASSISTANT_BOOTSTRAP_TOKEN"] =
      base::ASCIIToWide(token);
  options.environment[L"AEGIS_ASSISTANT_NATIVE_CHANNEL"] =
      native_channel ? L"stdio-v2" : L"";
  options.environment[L"AEGIS_ASSISTANT_UI_LOCALE"] = base::UTF8ToWide(ui_locale);
  options.environment[L"AEGIS_ASSISTANT_PLAYWRIGHT_CDP_ENDPOINT"] =
      base::ASCIIToWide(playwright_endpoint);
#else
  options.environment["NODE_OPTIONS"] = "";
  options.environment["NODE_PATH"] = "";
  options.environment["AEGIS_ASSISTANT_BOOTSTRAP_TOKEN"] = token;
  options.environment["AEGIS_ASSISTANT_NATIVE_CHANNEL"] =
      native_channel ? "stdio-v2" : "";
  options.environment["AEGIS_ASSISTANT_UI_LOCALE"] = ui_locale;
  options.environment["AEGIS_ASSISTANT_PLAYWRIGHT_CDP_ENDPOINT"] =
      playwright_endpoint;
#endif
  if (native_channel) {
    child->pipes = CreateAssistantStdioPipes(options);
    if (!child->pipes) {
      child->error =
          RuntimeText(ui_locale, "助手原生通道未能创建，请检查开发环境。",
                      "Could not create the assistant channel. Check your "
                      "development environment.",
                      "無法建立助手原生通道，請檢查開發環境。");
      return child;
    }
  }
  child->process = base::LaunchProcess(launch, options);
  if (child->pipes) {
    // Only the child retains these endpoints after Launch. Keeping an extra
    // writer here would prevent EOF and conceal a dead service instance.
    child->pipes->child_stdin.Close(); child->pipes->child_stdout.Close();
    child->pipes->child_stderr.Close();
  }
  if (!child->process.IsValid()) {
    child->error =
        RuntimeText(ui_locale, "无法启动助手进程，请重试。",
                    "Could not start the assistant process. Try again.",
                    "無法啟動助手程序，請重試。");
  } else {
    // Reserve the Profile on this IO sequence before posting the result to UI.
    // A timed-out launch can otherwise be followed by a retry before its stale
    // UI reply destroys Child and queues the exit wait.
    *can_launch = false;
  }
  return child;
}

AssistantRuntime::Ready AssistantRuntime::ReadReady(
    const base::FilePath& path,
    int child_pid,
    const std::string& token_digest) {
  Ready result;
  if (!base::PathExists(path)) {
    return result;
  }
  std::string bytes;
  if (!base::ReadFileToStringWithMaxSize(path, &bytes, 4096)) {
    result.kind = Ready::Kind::kInvalid;
    return result;
  }
  const auto data = base::JSONReader::ReadDict(bytes, base::JSON_PARSE_RFC);
  const auto* digest = data ? data->FindString("tokenDigest") : nullptr;
  const auto port = data ? data->FindInt("port") : std::nullopt;
  if (!data || data->FindInt("version") != 1 ||
      data->FindInt("pid") != child_pid || !port || *port < 1 || *port > 65535 ||
      !digest || *digest != token_digest) {
    result.kind = Ready::Kind::kInvalid;
    return result;
  }
  result.kind = Ready::Kind::kReady;
  result.port = *port;
  base::DeleteFile(path);
  return result;
}

void AssistantRuntime::Start() {
  RecordStartup(StartupStage::kHostStart);
  state_ = State::kStarting;
  poll_pending_ = false;
  error_.clear();
  ready_origin_.clear();
  if (native_channel_) native_channel_->Close();
  native_channel_.reset(); browser_broker_->ResetForServiceRestart();
  child_.reset();
  launch_pending_ = false;
  pending_ready_path_.clear();
  token_ = base::ToLowerASCII(base::HexEncode(base::RandBytesAsString(32)));
  token_digest_ = base::ToLowerASCII(base::HexEncode(crypto::hash::Sha256(token_)));
  const auto ready_path =
      data_root_.AppendASCII("runtime")
          .AppendASCII("ready-" + base::HexEncode(base::RandBytesAsString(16)) +
                       ".json");
  ++generation_;
  std::string playwright_endpoint;
  bool wait_for_playwright_endpoint = false;
  if (auto* service = AegisServiceFactory::GetForProfile(profile_)) {
    playwright_endpoint = PlaywrightEndpointFromAiControlAddress(
        service->AiControlAddress());
    wait_for_playwright_endpoint = service->IsAiControlEnabled() &&
                                   playwright_endpoint.empty();
  }
  deadline_ = base::TimeTicks::Now() + kStartupTimeout;
  timer_.Start(FROM_HERE, base::Milliseconds(200), this, &AssistantRuntime::Poll);
  if (wait_for_playwright_endpoint) {
    pending_ready_path_ = ready_path;
    return;
  }
  LaunchChild(ready_path, std::move(playwright_endpoint));
}

void AssistantRuntime::OnLaunched(size_t generation,
                                  std::unique_ptr<Child> child) {
  if (generation != generation_ || state_ != State::kStarting) {
    return;
  }
  launch_pending_ = false;
  if (!child->error.empty()) {
    Fail(child->error);
    return;
  }
  child_ = std::move(child);
  if (native_channel_enabled_) {
    native_channel_ = std::make_unique<AssistantNativeChannel>(base::BindRepeating(
        &AssistantRuntime::OnNativeRequest, weak_factory_.GetWeakPtr(), generation),
        base::BindRepeating(&AssistantRuntime::OnNativeCancel,
                            weak_factory_.GetWeakPtr(), generation),
        base::BindOnce(&AssistantRuntime::OnNativeFailed,
                       weak_factory_.GetWeakPtr(), generation));
    native_channel_->Start(std::move(child_->pipes));
  }
  RecordStartup(StartupStage::kProcessCreated);
  Poll();
}

void AssistantRuntime::Poll() {
  if (state_ != State::kStarting) {
    return;
  }
  const auto now = base::TimeTicks::Now();
#if BUILDFLAG(IS_WIN)
  if (child_ && child_->startup_reads &&
      child_->startup_reads->ShouldSample(deadline_ - now)) {
    IO_COUNTERS io = {};
    if (::GetProcessIoCounters(child_->process.Handle(), &io) &&
        child_->startup_reads->Advance(io.ReadTransferCount)) {
      deadline_ += kProgressInterval;
      RecordStartup(StartupStage::kStartupExtended);
    }
  }
#endif
  if (now >= deadline_) {
    Fail(RuntimeText(
        AssistantUiLocale(),
        "助手服务启动超时。请重新打开侧栏；如仍失败，请联系管理员（HOST_START_"
        "TIMEOUT）。",
        "Assistant startup timed out. Reopen the sidebar. If this continues, "
        "contact your administrator (HOST_START_TIMEOUT).",
        "助手服務啟動逾時。請重新開啟側欄，若仍失敗，請聯絡管理員（HOST_START_"
        "TIMEOUT）。"));
    return;
  }
  if (poll_pending_) {
    return;
  }
  if (!child_) {
    if (launch_pending_ || pending_ready_path_.empty()) {
      return;
    }
    auto* service = AegisServiceFactory::GetForProfile(profile_);
    const std::string playwright_endpoint = service
                                                ? PlaywrightEndpointFromAiControlAddress(
                                                      service->AiControlAddress())
                                                : std::string();
    if (playwright_endpoint.empty()) {
      return;
    }
    auto ready_path = std::move(pending_ready_path_);
    pending_ready_path_.clear();
    LaunchChild(ready_path, playwright_endpoint);
    return;
  }
  int exit_code = 0;
  if (base::GetTerminationStatus(child_->process.Handle(), &exit_code) !=
      base::TERMINATION_STATUS_STILL_RUNNING) {
    Fail(RuntimeText(
        AssistantUiLocale(),
        "助手服务在启动时退出。请重新打开侧栏；如仍失败，请联系管理员（HOST_"
        "START_EXITED）。",
        "The assistant stopped during startup. Reopen the sidebar. If this "
        "continues, contact your administrator (HOST_START_EXITED).",
        "助手服務在啟動時結束。請重新開啟側欄，若仍失敗，請聯絡管理員（HOST_"
        "START_EXITED）。"));
    return;
  }
  poll_pending_ = true;
  io_runner_->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(&AssistantRuntime::ReadReady, child_->ready_path,
                     static_cast<int>(child_->process.Pid()), token_digest_),
      base::BindOnce(&AssistantRuntime::OnReady, weak_factory_.GetWeakPtr(),
                     generation_));
}

void AssistantRuntime::OnReady(size_t generation, Ready ready) {
  if (generation != generation_ || state_ != State::kStarting) {
    return;
  }
  poll_pending_ = false;
  if (ready.kind == Ready::Kind::kInvalid) {
    Fail(RuntimeText(AssistantUiLocale(), "助手启动身份校验失败，请重试。",
                     "Could not verify the assistant at startup. Try again.",
                     "助手啟動身分驗證失敗，請重試。"));
    return;
  }
  if (ready.kind == Ready::Kind::kReady) {
    timer_.Stop();
    state_ = State::kReady;
    ready_origin_ = "http://127.0.0.1:" + base::NumberToString(ready.port);
    RecordStartup(StartupStage::kReadyVerified);
    ResolvePending();
  }
}

void AssistantRuntime::Fail(const std::string& error) {
  RecordStartup(StartupStage::kHostFailed);
  timer_.Stop();
  poll_pending_ = false;
  launch_pending_ = false;
  pending_ready_path_.clear();
  state_ = State::kFailed;
  ready_origin_.clear();
  token_.clear();
  error_ = error;
  if (native_channel_) native_channel_->Close();
  native_channel_.reset(); browser_broker_->ResetForServiceRestart();
  child_.reset();
  ResolvePending();
}

void AssistantRuntime::ResolvePending() {
  auto callbacks = std::move(pending_);
  for (auto& callback : callbacks) {
    std::move(callback).Run(
        state_ == State::kReady ? ready_origin_ + "/#" + token_ : "", error_);
  }
}

}  // namespace aegis::assistant
