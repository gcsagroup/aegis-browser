// 隔离验收夹具。只使用合成输入，标准输入输出连接 Go
// 测试进程，绝不读真实用户配置。
// 两个实例独立登录，未经授权不能借用另一个实例的解锁会话。
#include <array>
#include <chrono>
#include <iostream>
#include <memory>
#include <string>
#include <thread>
#include "chrome/browser/ui/webui/aegis/link_vault_bridge.h"
namespace {
using namespace aegis::link;
constexpr auto kPassword = "correct horse battery staple";
constexpr auto kEmail = "vault-sync@example.test";
constexpr auto kSecret = "synthetic password only";

// 对应版本 1 的两次确认，后一次刻意沿用旧版本，不能回滚已经更新的条目。
std::string Command(int action, bool stale = false) {
  std::string cmd(1, static_cast<char>(action));
  if (action == 7) {
    cmd.append(7, '\0');
    cmd.push_back(1);
  }
  cmd.append("https://fixture.invalid/").push_back(0);
  cmd.append("synthetic user").push_back(0);
  if (action != 4)
    cmd.append(kSecret);
  if (action == 7 && !stale)
    cmd.append(" updated");
  return cmd;
}

// 使用与浏览器完全相同的只读 ABI，在投递前和重启后均可识别重复登录。
bool CheckPrompt(VaultJob* job, uint64_t revision) {
  const auto compare = [&](std::string_view user, std::string_view password,
                           uint64_t expected, bool same) {
    const VaultBytes fields[] = {VaultBytes::From("https://fixture.invalid/"),
                                 VaultBytes::From(user),
                                 VaultBytes::From(password)};
    uint64_t version = 99;
    return aegis_vault_compare(job, fields, &version) == same &&
           version == expected;
  };
  return compare("synthetic user", kSecret, revision, revision == 1) &&
         compare("synthetic user", std::string(kSecret) + " updated", revision,
                 revision == 2) &&
         compare("Synthetic user", kSecret, 0, false);
}

// 只传来源，不提供网站用户名，模拟 Chromium 刚解析出另一个设备的登录表单。
std::string Suggestions(const char* site) {
  return std::string(1, 6) + site;
}

// 链接生产
// ABI，严格按授权、就绪、写入、刷新、填充顺序推进，验证明文只在投递事件出现。
bool Run(int slot, std::string& owner, VaultMode mode, bool paused = false) {
  const bool login = mode == VaultMode::kLogin;
  VaultBytes fields[6] = {{}, {}, VaultBytes::From(kPassword),
                          {}, {}, VaultBytes::From(kEmail)};
  // 销毁原句柄后，仅使用同一资料的测试种子和独立验过的账号 ID。
  const std::string seed(32, static_cast<char>(slot + 1));
  if (!login) {
    fields[0] = VaultBytes::From(owner);
    fields[1] = VaultBytes::From(seed);
    fields[2] = {};
    fields[5] = {};
  }
  std::unique_ptr<VaultJob, decltype(&aegis_vault_drop)> job(
      aegis_vault_start(mode, fields),
      aegis_vault_drop);
  if (!job)
    return false;
  if (!CheckPrompt(job.get(), 0))
    return false;
  bool bound = !login, ready = false, filled = false, dropped = false;
  int step = 0;
  for (;;) {
    VaultBytes output;
    auto event = aegis_vault_poll(job.get(), &output);
    if (event == VaultEvent::kPending) {
      std::this_thread::sleep_for(std::chrono::milliseconds(2));
      continue;
    }
    if (event == VaultEvent::kFailure)
      return false;
    std::string data(reinterpret_cast<const char*>(output.data), output.len),
        reply;
    // 停迁时只允许协商、普通登录、核对会话，不绑定设备种子，也不允许继续发出其他事件。
    if (paused && event == VaultEvent::kAccountOnly) {
      std::cout << "{\"slot\":0,\"event\":21,\"body\":" << data << "}"
                << std::endl;
      return !aegis_vault_reply(job.get(), VaultBytes::From(seed));
    }
    if (paused && event != VaultEvent::kPrepare &&
        event != VaultEvent::kAccountLogin)
      return false;
    if (event == VaultEvent::kAuthenticated) {
      if (bound || ready)
        return false;
      bound = true;
      std::cout << "{\"slot\":" << slot << ",\"event\":16,\"body\":" << data
                << "}" << std::endl;
      if (!std::getline(std::cin, owner) || owner.empty() || owner.size() > 13)
        return false;
      reply.assign(32, static_cast<char>(slot + 1));
      // 在两台新设备上都先保持关闭，账号登录不得直接授权。
      reply.push_back('\0');
    } else if (event == VaultEvent::kDone) {
      return login && bound && !ready && data.empty();
    } else if (event == VaultEvent::kReady) {
      if (login || !bound || ready || !data.empty())
        return false;
      if (!CheckPrompt(job.get(), slot ? 2 : 0))
        return false;
      ready = true;
      reply = slot ? Suggestions("https://other.invalid/") : Command(2);
    } else if (event == VaultEvent::kSynced) {
      if (!ready || !data.empty())
        return false;
      if (slot) {
        if (step == 3)
          return filled;
        if (!filled)
          return false;
        filled = false;
        reply =
            step == 1 ? Suggestions("https://fixture.invalid/") : Command(4);
      } else {
        if (!CheckPrompt(job.get(), step == 0 ? 1 : 2))
          return false;
        if (step == 3)
          return dropped;
        reply = step == 2 ? std::string(1, 1) : Command(7, step == 1);
        ++step;
      }
    } else if (event == VaultEvent::kDelivered) {
      if (!slot || !ready || filled)
        return false;
      // 列表仅返回同源用户名，选择后才可取得最新的单条口令。
      const auto password = std::string(kSecret) + " updated";
      const auto name = std::string("synthetic user") + '\0';
      if ((step == 0 && !data.empty()) || (step == 1 && data != name) ||
          (step == 2 && data != password))
        return false;
      ++step;
      filled = true;
      reply.assign(1, 5);
    } else {
      // 旧版本在本地拒绝，不能另行向服务端请求写入。
      if (!slot && step == 2)
        return false;
      if (data.find(kSecret) != std::string::npos ||
          data.find("fixture.invalid") != std::string::npos ||
          (event != (paused ? VaultEvent::kAccountLogin : VaultEvent::kLegacy) &&
           data.find(kPassword) != std::string::npos))
        return false;
      std::cout << "{\"slot\":" << slot
                << ",\"event\":" << static_cast<unsigned>(event)
                << ",\"body\":" << data << "}" << std::endl;
      if (!std::getline(std::cin, reply))
        return false;
      // 模拟服务端已提交续期但响应丢失。只能重新申请挑战，重放旧 step
      // 会被拒绝。
      if (!slot && step == 3 && !dropped && event == VaultEvent::kStep) {
        dropped = true;
        reply.assign(1, 0);
      }
    }
    if (!aegis_vault_reply(job.get(), VaultBytes::From(reply)))
      return false;
  }
}
}  // namespace
int main(int argc, char** argv) {
  std::string owner;
  // 跨平台验收时，两份进程各持有一个设备身份。父进程只交接协议帧和阶段信号，
  // 每端独立验证读回内容。网站密码、种子和已解锁句柄不经过父进程。
  if (argc == 2 && (std::string_view(argv[1]) == "writer" ||
                    std::string_view(argv[1]) == "reader")) {
    const int slot = std::string_view(argv[1]) == "reader" ? 1 : 0;
    for (auto mode : {VaultMode::kLogin, VaultMode::kEnable, VaultMode::kResume}) {
      if (!slot && mode == VaultMode::kResume)
        break;
      std::string start;
      if (!std::getline(std::cin, start) || start != "next" ||
          !Run(slot, owner, mode))
        return 6;
      std::cout << "done" << std::endl;
    }
    return 0;
  }
  if (argc == 2 && std::string_view(argv[1]) == "paused")
    return Run(0, owner, VaultMode::kLogin, true) ? 0 : 4;
  if (argc != 1)
    return 5;
  // 两台设备先完成登录，再依次开启，确保 B 能使用 A 建库后的凭据。
  if (!Run(0, owner, VaultMode::kLogin) || !Run(1, owner, VaultMode::kLogin))
    return 1;
  if (!Run(0, owner, VaultMode::kEnable) || !Run(1, owner, VaultMode::kEnable))
    return 2;
  if (!Run(1, owner, VaultMode::kResume))
    return 3;
  return 0;
}
