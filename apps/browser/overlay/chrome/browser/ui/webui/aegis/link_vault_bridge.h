// 与 prototypes/link-opaque/bridge 的 C ABI 严格对应。仅浏览器进程 UI
// 序列可调用。
// 句柄独占，输入在调用返回前被复制，输出仅在下一次调用前有效。不得把缓冲区交给
// WebUI。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_BRIDGE_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_BRIDGE_H_

#include <cstddef>
#include <cstdint>
#include <string_view>

namespace aegis::link {
struct VaultJob;
struct VaultBytes {
  const uint8_t* data = nullptr;
  size_t len = 0;
  static VaultBytes From(std::string_view value) {
    return {reinterpret_cast<const uint8_t*>(value.data()), value.size()};
  }
};
enum class VaultMode : uint32_t {
  kCreate = 1,
  kSave,
  kFill,
  kChange,
  kRecover,
  kLogin,
  // 只接收已验证账号和当前 Profile 现有的设备种子，不接收密码。
  kResume,
  // 已登录的原生用户明确同意后，仅对当前账号执行密码库验证，不再次登录账号。
  kEnable,
  // 仅用户中心唤起的原生窗口可备份或在确认放弃旧库后重新开始。
  kBackup,
  kRestart,
  kRestoreBackup
};
enum class VaultEvent : uint32_t {
  kPending,
  kBegin,
  kStep,
  kBackup = 5,
  kDone,
  kFill,
  kFailure,
  kSelect,
  kPrepare,
  kStart,
  kFinish,
  kLegacy,
  kStage,
  kActivate,
  // 浏览器回复 32 字节设备种子和 1 字节本账号是否已同意，不接受缺省授权。
  kAuthenticated,
  kReady,
  kDelivered,
  kSynced,
  // 与 Rust ABI 追加的 20、21 一致。仅账号登录结束后不回传设备种子。
  kAccountLogin = 20,
  kAccountOnly = 21
};
extern "C" {
// 参数依次为账号、设备种子、Link 密码、附加输入、精确来源、网站用户名。
VaultJob* aegis_vault_start(VaultMode mode, const VaultBytes fields[6]);
VaultEvent aegis_vault_poll(VaultJob* job, VaultBytes* output);
bool aegis_vault_reply(VaultJob* job, VaultBytes input);
// 只在当前已解锁的会话中比对来源、用户名和密码。无可靠记录时版本为零。
bool aegis_vault_compare(const VaultJob* job,
                         const VaultBytes fields[3],
                         uint64_t* version);
void aegis_vault_drop(VaultJob* job);
}
}  // namespace aegis::link
#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_BRIDGE_H_
