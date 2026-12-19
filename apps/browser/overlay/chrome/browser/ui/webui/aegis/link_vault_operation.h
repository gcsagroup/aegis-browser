// 原生登录窗口持有操作直至认证成功，之后只有对应的 Profile 会话可以调度。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_OPERATION_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_OPERATION_H_
#include <deque>
#include <memory>
#include <string>
#include "base/timer/timer.h"
#include "chrome/browser/ui/webui/aegis/link_vault_account.h"
#include "chrome/browser/ui/webui/aegis/link_vault_passwords.h"

namespace aegis::link {
class VaultOperation final : public LiveVault {
 public:
  using Output = base::RepeatingCallback<void(VaultEvent, std::string_view)>;
  VaultOperation(Profile& profile,
                 base::WeakPtr<VaultPasswords> session,
                 std::string csrf,
                 Output output);
  ~VaultOperation() override;
  // 输入只借用到 Start 返回。
  void Start(VaultMode mode, const VaultBytes (&fields)[6]);
  // 复用原会话的浏览器凭据。持有独占租约直到双向证明及目录校验结束。
  void Resume(std::string_view account,
              base::span<const uint8_t, 32> seed,
              base::ScopedClosureRunner lease);
  // 登录回执和独立的会话查询一致后，才附加设备密钥并启动密码库证明。
  void Bind(base::WeakPtr<VaultPasswords> session,
            std::string csrf,
            base::span<const uint8_t, 32> seed);
  void Confirm(std::string_view text);
  // 移交后不再引用窗口，按授权有效期主动同步。
  void Activate();
  bool active() const override;
  VaultMatch Compare(const password_manager::PasswordForm& form) const override;
  void Save(const password_manager::PasswordForm& form,
            bool update,
            uint64_t expected_version) override;
  void Fill(std::string_view realm,
            std::string_view user,
            Delivery result) override;
  void Suggestions(std::string_view realm, Delivery result) override;

 private:
  void Schedule();
  void Poll();
  void Reply(std::string_view value);
  void Fail();
  void Refresh();
  void Pump();
  void Complete(VaultEvent event, std::string_view data);
  base::WeakPtr<Profile> profile_;
  base::WeakPtr<VaultPasswords> session_;
  std::string csrf_;
  Output output_;
  std::unique_ptr<VaultAccount> login_;
  VaultTransport transport_;
  std::unique_ptr<VaultJob, decltype(&aegis_vault_drop)> job_{nullptr,
                                                              aegis_vault_drop};
  base::OneShotTimer timer_;
  base::RepeatingTimer refresh_;
  base::ScopedClosureRunner resume_lease_;
  // 固定上限的串行队列，提交或注销后主动清除待加密的明文。
  struct Command;
  std::deque<std::unique_ptr<Command>> queue_;
  // 只用于尚未授予任何同步权限的登录预备，不能放宽其他操作的失败处理。
  bool preparing_ = false;
  bool pending_ = false;
  bool refresh_pending_ = false;
  base::WeakPtrFactory<VaultOperation> weak_{this};
};
}  // namespace aegis::link
#endif
