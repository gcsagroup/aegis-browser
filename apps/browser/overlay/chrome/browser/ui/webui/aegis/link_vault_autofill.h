// Chromium 桌面表单观察入口。仅普通 Profile 的原生密码 UI 可以安装。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_AUTOFILL_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_AUTOFILL_H_

#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/containers/span.h"

class GURL;
class Profile;
namespace content {
class WebContents;
}
namespace password_manager {
class PasswordManagerClient;
struct StoredCredential;
}  // namespace password_manager

namespace aegis::link {
// 仅返回当前 HTTPS 来源的本机记录尚未覆盖的用户名。输入须来自 Rust
// 针对此来源的查询，格式错误时整批拒绝，禁止把部分列表当作唯一账号。
std::optional<std::vector<std::u16string>> AdditionalVaultUsernames(
    const GURL& site,
    base::span<const password_manager::StoredCredential> local,
    std::string_view encoded);

// 与原生密码 UI 控制器同生共死。关闭标签前先从表单缓存注销。
void AttachVaultAutofill(content::WebContents& tab,
                         password_manager::PasswordManagerClient* client);
void DetachVaultAutofill(content::WebContents& tab);
// 只传递会话状态。续期完成时允许已打开的登录页再匹配，失效时撤回原生候选。
void VaultAutofillStateChanged(Profile& profile, bool ready);
}  // namespace aegis::link
#endif
