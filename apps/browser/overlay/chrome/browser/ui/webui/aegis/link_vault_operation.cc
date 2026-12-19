// UI 只负责绑定会话、调度 HTTPS 和交付同源候选。密钥与目录都在 Rust 工作线程。
#include "chrome/browser/ui/webui/aegis/link_vault_operation.h"
#include <array>

#include "base/functional/bind.h"
#include "base/numerics/byte_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_vault_autofill.h"
#include "components/password_manager/core/browser/password_form.h"
#include "crypto/secure_util.h"
#include "ui/base/idle/idle.h"

namespace aegis::link {
namespace {
void Wipe(std::string& text) {
  crypto::SecureZeroBuffer(base::as_writable_byte_span(text));
}
// 比对与提交使用相同的严格编码。拒绝无效代理项，避免替换字符造成误匹配。
// 调用方只临时持有 UTF-8 口令，包括转换失败的分支也必须清零。
bool EncodeLogin(const password_manager::PasswordForm& form,
                 std::string& user,
                 std::string& password) {
  const auto& name = form.username_value;
  auto secret = form.password_value.secure_value();
  return !name.empty() && name.size() <= 1024 && !secret.empty() &&
         secret.size() <= 4096 &&
         base::UTF16ToUTF8(name.data(), name.size(), &user) &&
         base::UTF16ToUTF8(secret.data(), secret.size(), &password);
}
}  // namespace
struct VaultOperation::Command {
  explicit Command(char action)
      : refresh(action == 1), suggestions(action == 6), data(1, action) {}
  ~Command() { Wipe(data); }
  const bool refresh;
  const bool suggestions;
  std::string data;
  Delivery result;
  // 保留完整来源及区分大小写的用户名，分隔符不允许出现在用户输入中。
  bool Set(std::string_view realm,
           std::string_view user,
           std::string_view password) {
    if (realm.size() > 2048 || user.empty() || user.size() > 1024 ||
        password.size() > 4096 || realm.contains('\0') || user.contains('\0') ||
        password.contains('\0')) {
      return false;
    }
    data.reserve(data.size() + 2 + realm.size() + user.size() + password.size());
    data.append(realm).push_back('\0');
    data.append(user).push_back('\0');
    data.append(password);
    return true;
  }
};
VaultOperation::VaultOperation(Profile& profile,
                               base::WeakPtr<VaultPasswords> session,
                               std::string csrf,
                               Output output)
    : profile_(profile.GetWeakPtr()),
      session_(session),
      csrf_(std::move(csrf)),
      output_(std::move(output)) {}
VaultOperation::~VaultOperation() {
  if (refresh_.IsRunning() && profile_)
    VaultAutofillStateChanged(*profile_, false);
  Wipe(csrf_);
}
void VaultOperation::Start(VaultMode mode, const VaultBytes (&fields)[6]) {
  if (mode == VaultMode::kLogin) {
    login_ = std::make_unique<VaultAccount>(
        *profile_,
        std::string_view(reinterpret_cast<const char*>(fields[5].data),
                         fields[5].len));
  }
  job_.reset(aegis_vault_start(mode, fields));
  Schedule();
}
void VaultOperation::Resume(std::string_view account,
                            base::span<const uint8_t, 32> seed,
                            base::ScopedClosureRunner lease) {
  resume_lease_ = std::move(lease);
  const VaultBytes fields[6] = {
      VaultBytes::From(account), {seed.data(), seed.size()}, {}, {}, {}, {}};
  Start(VaultMode::kResume, fields);
}
void VaultOperation::Bind(base::WeakPtr<VaultPasswords> session,
                          std::string csrf,
                          base::span<const uint8_t, 32> seed) {
  session_ = session;
  csrf_ = std::move(csrf);
  login_.reset();
  // 原生侧根据已核验账号读取选择位；缺失或关闭只允许预备，不能开库。
  std::array<uint8_t, 33> binding = {};
  base::span(binding).first<32>().copy_from(seed);
  preparing_ = !session || !session->SyncEnabled();
  binding.back() = preparing_ ? 0 : 1;
  Reply(std::string_view(reinterpret_cast<const char*>(binding.data()),
                         binding.size()));
  crypto::SecureZeroBuffer(binding);
}
void VaultOperation::Schedule() {
  timer_.Start(FROM_HERE, base::Milliseconds(20),
               base::BindOnce(&VaultOperation::Poll, weak_.GetWeakPtr()));
}
void VaultOperation::Fail() {
  job_.reset();
  timer_.Stop();
  resume_lease_.RunAndReset();
  const bool was_live = refresh_.IsRunning();
  refresh_.Stop();
  transport_.Cancel();
  Wipe(csrf_);
  auto queue = std::move(queue_);
  auto output = output_;
  if (was_live && profile_)
    VaultAutofillStateChanged(*profile_, false);
  if (output)
    output.Run(VaultEvent::kFailure, {});
  for (auto& cmd : queue)
    if (cmd->result)
      std::move(cmd->result).Run({});
}
void VaultOperation::Confirm(std::string_view text) {
  Reply(text);
}
void VaultOperation::Reply(std::string_view value) {
  if (!profile_ || (!session_ && !login_) || value.empty() ||
      ui::CheckIdleStateIsLocked() ||
      !aegis_vault_reply(job_.get(), VaultBytes::From(value))) {
    Fail();
    return;
  }
  Schedule();
}
void VaultOperation::Poll() {
  if (!profile_ || (!session_ && !login_) || !job_ ||
      ui::CheckIdleStateIsLocked()) {
    Fail();
    return;
  }
  VaultBytes out;
  auto event = aegis_vault_poll(job_.get(), &out);
  if (event == VaultEvent::kPending) {
    Schedule();
    return;
  }
  // 只有本机用户名列表可以容纳完整目录，每个名字最多 1024 字节加分隔符。
  // 网络消息、密钥和单条口令继续使用原上限。
  const bool names = event == VaultEvent::kDelivered && !queue_.empty() &&
                     queue_.front()->suggestions;
  if (event == VaultEvent::kFailure ||
      out.len > (names ? 10000u * 1025u : 128u * 1024u) || !out.data) {
    Fail();
    return;
  }
  std::string_view value(reinterpret_cast<const char*>(out.data), out.len);
  if (login_ &&
      ((event >= VaultEvent::kPrepare && event <= VaultEvent::kActivate) ||
       event == VaultEvent::kAccountLogin)) {
    login_->Post(event, value,
                 base::BindOnce(&VaultOperation::Reply, weak_.GetWeakPtr()));
    return;
  }
  if (session_ && (event == VaultEvent::kBegin || event == VaultEvent::kStep)) {
    transport_.Post(
        *profile_, csrf_,
        event == VaultEvent::kBegin ? "/api/v1/me/password-vault/begin"
                                    : "/api/v1/me/password-vault/step",
        std::string(value),
        base::BindOnce(
            [](base::WeakPtr<VaultOperation> self, int code, std::string body) {
              if (!self)
                return;
              // 两端同时首次登录时，较晚的候选注册可能冲突。只在尚无授权的
              // 预备阶段允许重新证明。正式提交、写入冲突、401/403
              // 和证书错误均不重放。
              const bool unavailable = code == VaultTransport::kUnavailable ||
                                       code == 502 || code == 503 ||
                                       code == 504;
              if ((self->preparing_ && (code == 409 || unavailable)) ||
                  (self->active() && unavailable)) {
                self->Reply(std::string_view("\0", 1));
                return;
              }
              self->Reply(code == 200 && !body.contains('\0')
                              ? std::string_view(body)
                              : std::string_view());
            },
            weak_.GetWeakPtr()));
    return;
  }
  if (resume_lease_) {
    // 自动恢复禁止注册、请求密码、产生恢复码或进入交互分支。
    if (event != VaultEvent::kReady || !value.empty()) {
      Fail();
      return;
    }
    resume_lease_.RunAndReset();
    Activate();
    return;
  }
  if (!output_) {
    Complete(event, value);
    return;
  }
  // 回调可在同一栈上移交或销毁操作，回调后禁止访问成员。
  auto callback = output_;
  callback.Run(event, value);
}
void VaultOperation::Activate() {
  output_.Reset();
  refresh_.Start(FROM_HERE, base::Seconds(30), this, &VaultOperation::Refresh);
  // 激活后立即续期，核对授权与版本索引。
  Refresh();
}
bool VaultOperation::active() const {
  return job_ && session_ && profile_ && refresh_.IsRunning();
}
void VaultOperation::Refresh() {
  // 网络恢复前合并定时任务。为续期保留一个队列位置，避免页面反复解析挤掉续期。
  if (refresh_pending_)
    return;
  refresh_pending_ = true;
  queue_.push_back(std::make_unique<Command>(1));
  Pump();
}
VaultMatch VaultOperation::Compare(
    const password_manager::PasswordForm& form) const {
  VaultMatch match;
  if (!active()) {
    return match;
  }
  std::string user;
  std::string password;
  if (EncodeLogin(form, user, password)) {
    const VaultBytes fields[] = {VaultBytes::From(form.signon_realm),
                                 VaultBytes::From(user),
                                 VaultBytes::From(password)};
    match.same = aegis_vault_compare(job_.get(), fields, &match.version);
  }
  Wipe(password);
  return match;
}
void VaultOperation::Save(const password_manager::PasswordForm& form,
                          bool update,
                          uint64_t expected_version) {
  if (!active() || queue_.size() >= 15) {
    return;
  }
  // 命令 7 的大端版本头只在进程内传送。由 Rust 在执行队列中再次核对。
  auto cmd = std::make_unique<Command>(expected_version ? 7 : (update ? 3 : 2));
  if (expected_version) {
    const auto bytes = base::U64ToBigEndian(expected_version);
    cmd->data.append(reinterpret_cast<const char*>(bytes.data()), bytes.size());
  }
  std::string user;
  std::string password;
  const bool valid = EncodeLogin(form, user, password) &&
                     cmd->Set(form.signon_realm, user, password);
  Wipe(password);
  if (!valid)
    return;
  queue_.push_back(std::move(cmd));
  Pump();
}
void VaultOperation::Fill(std::string_view realm,
                          std::string_view user,
                          Delivery result) {
  auto cmd = std::make_unique<Command>(4);
  if (!active() || queue_.size() >= 15 || !cmd->Set(realm, user, {})) {
    std::move(result).Run({});
    return;
  }
  cmd->result = std::move(result);
  queue_.push_back(std::move(cmd));
  Pump();
}
void VaultOperation::Suggestions(std::string_view realm, Delivery result) {
  if (!active() || queue_.size() >= 12 || realm.size() > 2048 ||
      !realm.starts_with("https://") || realm.contains('\0')) {
    std::move(result).Run({});
    return;
  }
  auto cmd = std::make_unique<Command>(6);
  cmd->data.append(realm);
  cmd->result = std::move(result);
  queue_.push_back(std::move(cmd));
  Pump();
}
void VaultOperation::Pump() {
  if (pending_ || queue_.empty())
    return;
  pending_ = true;
  auto& cmd = queue_.front();
  auto weak = weak_.GetWeakPtr();
  Reply(cmd->data);
  if (weak && job_)
    Wipe(cmd->data);
}
void VaultOperation::Complete(VaultEvent event, std::string_view data) {
  if (queue_.empty() || !pending_) {
    Fail();
    return;
  }
  if (event == VaultEvent::kDelivered && queue_.front()->result) {
    auto result = std::move(queue_.front()->result);
    auto weak = weak_.GetWeakPtr();
    std::move(result).Run(data);
    // 确保明文输出不会在 Rust 句柄内留到下一次定时刷新。
    if (weak)
      Reply("\x05");
    return;
  }
  if (event != VaultEvent::kSynced || queue_.front()->result) {
    Fail();
    return;
  }
  pending_ = false;
  const bool refreshed = queue_.front()->refresh;
  queue_.pop_front();
  if (refreshed) {
    refresh_pending_ = false;
    VaultAutofillStateChanged(*profile_, true);
  }
  Pump();
}
}  // namespace aegis::link
