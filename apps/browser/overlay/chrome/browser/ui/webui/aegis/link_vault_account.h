// 原生登录一次一实例，身份和短期流程 Cookie 仅属于创建窗口的普通 Profile。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_ACCOUNT_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_ACCOUNT_H_
#include <memory>
#include <optional>
#include <string>
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/ui/webui/aegis/link_vault_bridge.h"
class Profile;
namespace network {
class SimpleURLLoader;
}
namespace aegis::link {
class VaultAccount {
 public:
  using Reply = base::OnceCallback<void(std::string_view)>;
  VaultAccount(Profile& profile, std::string_view email);
  ~VaultAccount();
  // 只允许账号认证事件，任何网络错误以空结果终止本次流程。
  void Post(VaultEvent event, std::string_view data, Reply callback);

 private:
  void Complete(VaultEvent event,
                Reply callback,
                std::optional<std::string> body);
  base::WeakPtr<Profile> profile_;
  std::string slot_, csrf_;
  // 只允许本轮协商明确选中的一个口令接口，用后即撤销。
  std::optional<VaultEvent> password_request_;
  std::unique_ptr<network::SimpleURLLoader> loader_;
  base::WeakPtrFactory<VaultAccount> weak_{this};
};
}  // namespace aegis::link
#endif
