// Link 原生密码管理器适配层。只在普通 Profile 的 UI 序列使用，不提供 WebUI
// 或批量接口。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_PASSWORDS_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_PASSWORDS_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string_view>

#include "base/functional/callback.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/ui/webui/aegis/link_vault_device.h"
#include "chrome/browser/ui/webui/aegis/link_vault_transport.h"
#include "components/password_manager/core/browser/password_store/stored_credential.h"

class Profile;
namespace content {
class WebContents;
}
namespace password_manager {
class PasswordManagerClient;
struct PasswordForm;
}  // namespace password_manager

namespace aegis::link {

// 仅从已验证的 session
// 更新绑定。重新登录同一账号但会话变化时也作废所有未完成的回调。
void BindVaultProfile(Profile* profile,
                      std::string_view account,
                      std::string_view csrf);
void ClearVaultProfile(Profile* profile);

// 只有同一来源、同一账号的已验证条目才能改变原生保存提示。
enum class VaultSaveDisposition { kNative, kUnchanged, kUpdate };

// 仅在原生 UI 内决定是否提示，绝不写入密码。传空表单只撤销旧提示的授权。
VaultSaveDisposition BeginVaultSave(
    content::WebContents& tab,
    password_manager::PasswordManagerClient& client,
    const password_manager::PasswordForm* form,
    bool update);

class VaultPasswords;
// 首次保存邀请仅在原生 UI 内移动。未登录时不传网站凭据，登录后也不回扫本机库。
struct VaultSyncOffer {
  base::WeakPtr<VaultPasswords> session;
  std::optional<password_manager::StoredCredential> saved;
  bool update = false;
  bool signed_out = false;
};
// 校验保存确认。开启后只同步当前条目，未选择时仅返回原生邀请，拒绝后无操作。
std::unique_ptr<VaultSyncOffer> ConfirmVaultSave(
    content::WebContents& tab,
    password_manager::PasswordManagerClient& client,
    const password_manager::PasswordForm& form);

// 零版本表示未找到可信条目，不能据此抑制提示或推断密码有变化。
struct VaultMatch {
  uint64_t version = 0;
  bool same = false;
};

// 登录后只由绑定的 Profile 持有。销毁即取消所有网络、填充回调及 Rust 工作线程。
class LiveVault {
 public:
  virtual ~LiveVault() = default;
  virtual bool active() const = 0;
  // 结果仅在回调期间有效。自动填充使用同一 HTTPS 来源的有限候选，绝不跨站。
  using Delivery = base::OnceCallback<void(std::string_view)>;
  // 仅本次会话内的只读查询，不访问网络，不向页面暴露结果。
  virtual VaultMatch Compare(
      const password_manager::PasswordForm& form) const = 0;
  // 确认更新时绑定提示中的版本，防止覆盖等待确认期间的其他设备修改。
  virtual void Save(const password_manager::PasswordForm& form,
                    bool update,
                    uint64_t expected_version = 0) = 0;
  virtual void Fill(std::string_view realm,
                    std::string_view user,
                    Delivery result) = 0;
  // 只返回同源、NUL 结尾的 UTF-8 用户名列表。口令须按选定账号另行申请。
  virtual void Suggestions(std::string_view realm, Delivery result) = 0;

 protected:
  LiveVault() = default;
};

// 一次原生操作的权限范围。必须在启动密码库解锁前取得弱引用，完成时禁止重新查找当前账号。
// 只把单条结果交给持有本次解锁能力的原生调用方。取消、切号或关闭页面不交付凭据。
class VaultPasswords {
 public:
  using Credential = password_manager::StoredCredential;
  using Result = base::OnceCallback<void(std::optional<Credential>)>;

  // 当前 Profile 没有已验证会话、账号或 CSRF 指纹不匹配均返回空引用。
  static base::WeakPtr<VaultPasswords> ForAccount(Profile* profile,
                                                  std::string_view account,
                                                  std::string_view csrf);
  // 只借用当前 Profile 内已解锁的能力，切号或锁屏立即作废。
  static base::WeakPtr<VaultPasswords> ForAutofill(Profile* profile);
  // 同步同意仅属于当前门户、账号和
  // Profile。原生验证成功后才开启，关闭立即作废旧能力。
  virtual bool SyncEnabled() const = 0;
  virtual void SetSyncEnabled(bool enabled) = 0;
  // 一个 Profile 同时只允许一个原生密码库窗口工作。释放时撤回本次请求。
  virtual base::ScopedClosureRunner Acquire() = 0;
  // 已显式启用同步后才允许初始化本机设备。解封失败不能静默生成替代设备。
  virtual bool WithDevice(os_crypt_async::Encryptor& encryptor,
                          bool enroll,
                          DeviceConsumer consume) = 0;
  // 每次发包核对本次认证的会话指纹，退出、暂停或切换账号立即取消在途请求。
  virtual void Post(std::string_view csrf,
                    std::string_view path,
                    std::string body,
                    VaultTransport::Response callback) = 0;
  // 登录成功后移交解锁能力。无会话时仅能使用独立的改密或恢复入口。
  virtual void Adopt(std::unique_ptr<LiveVault> live) = 0;
  virtual LiveVault* Current() = 0;
  // 填充前检查本机冲突，绝不把云端密码持久化到本机密码存储。
  virtual void Match(content::WebContents& tab,
                     password_manager::PasswordManagerClient& client,
                     Credential candidate,
                     Result result) = 0;

 protected:
  virtual ~VaultPasswords() = default;
};
}  // namespace aegis::link
#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_PASSWORDS_H_
