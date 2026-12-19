// 独立 C++ 链接验收，只接受测试管道的合成账号与 HTTPS 回执。
// 真实应用必须由用户重新输入恢复码，只有本测试自动回验。
#include "chrome/browser/ui/webui/aegis/link_vault_bridge.h"

#include <array>
#include <chrono>
#include <iostream>
#include <memory>
#include <string>
#include <thread>

namespace {
using namespace aegis::link;
constexpr auto kSite = "https://fixture.invalid/";
constexpr auto kLogin = "synthetic user";
constexpr auto kSecret = "synthetic password only";
constexpr auto kOld = "correct horse battery staple";
constexpr auto kNew = "changed synthetic password";
std::string recovery;
std::string owner;

bool Run(VaultMode mode,
         int slot,
         std::string_view password,
         std::string_view extra = {}) {
  std::array<uint8_t, 32> seed{};
  seed.fill(static_cast<uint8_t>(slot + 1));
  VaultBytes fields[] = {VaultBytes::From(owner),    {seed.data(), seed.size()},
                         VaultBytes::From(password), VaultBytes::From(extra),
                         VaultBytes::From(kSite),    VaultBytes::From(kLogin)};
  std::unique_ptr<VaultJob, decltype(&aegis_vault_drop)> job(
      aegis_vault_start(mode, fields), aegis_vault_drop);
  if (!job)
    return false;
  // 未收到请求时不能向工作线程塞入明文，取消或消息错序必须拒绝。
  if (aegis_vault_reply(job.get(), VaultBytes::From("unexpected")))
    return false;
  bool selected = false;
  for (;;) {
    VaultBytes output;
    const auto event = aegis_vault_poll(job.get(), &output);
    if (event == VaultEvent::kPending) {
      std::this_thread::sleep_for(std::chrono::milliseconds(2));
      continue;
    }
    if (event == VaultEvent::kFailure)
      return false;
    if (event == VaultEvent::kDone)
      return mode != VaultMode::kFill && (mode != VaultMode::kSave || selected);
    const std::string value(reinterpret_cast<const char*>(output.data),
                            output.len);
    if (event == VaultEvent::kFill)
      return mode == VaultMode::kFill && value == kSecret;
    std::string response;
    if (event == VaultEvent::kSelect && mode == VaultMode::kSave) {
      // 只有成功通过双域握手后才允许选择一条密码。
      if (selected || !value.empty())
        return false;
      selected = true;
      response = kSecret;
    } else if (event == VaultEvent::kBackup) {
      response = value;
      if (mode == VaultMode::kCreate)
        recovery = value;
    } else {
      const bool post =
          event == VaultEvent::kBegin || event == VaultEvent::kStep;
      if (post) {
        if (value.find(kSecret) != std::string::npos ||
            value.find(password) != std::string::npos ||
            value.find(kNew) != std::string::npos ||
            (!recovery.empty() && value.find(recovery) != std::string::npos))
          return false;
        std::cout << "{\"slot\":" << slot
                  << ",\"path\":\"/api/v1/me/password-vault/"
                  << (event == VaultEvent::kBegin ? "begin" : "step")
                  << "\",\"body\":" << value << "}" << std::endl;
      } else {
        return false;
      }
      if (!std::getline(std::cin, response) || response == "null")
        return false;
      // 仅上述两个已校验的接口接收服务器回执。
      response = "{\"data\":" + response + "}";
    }
    if (!aegis_vault_reply(job.get(), VaultBytes::From(response)))
      return false;
    if (aegis_vault_reply(job.get(), VaultBytes::From(response)))
      return false;
  }
}
}  // namespace
int main() {
  if (!std::getline(std::cin, owner) || owner.size() < 3)
    return 1;
  owner = owner.substr(1, owner.size() - 2);
  if (!Run(VaultMode::kCreate, 0, kOld) || !Run(VaultMode::kSave, 0, kOld))
    return 2;
  if (!Run(VaultMode::kFill, 1, kOld))
    return 3;
  if (Run(VaultMode::kChange, 0, kOld, kNew) || !Run(VaultMode::kFill, 0, kOld))
    return 4;
  if (!Run(VaultMode::kChange, 0, kOld, kNew) ||
      !Run(VaultMode::kFill, 1, kNew))
    return 5;
  if (!Run(VaultMode::kRecover, 1, kNew, recovery) ||
      !Run(VaultMode::kFill, 1, kNew))
    return 6;
  return 0;
}
