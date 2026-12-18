// 仅接受来自受信任的浏览器菜单与设置命令。当前标签生命周期结束时销毁全部未完成操作。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_DIALOG_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_DIALOG_H_
#include <string_view>
#include "base/functional/callback_forward.h"
namespace content {
class WebContents;
}
namespace aegis::link {
// 账号已登录但无法解锁时仅显示说明，不接收秘密。
void ShowVaultLocked(content::WebContents* tab, base::OnceClosure closed);
// 只接收原生侧核验过的账号和会话。WebUI 仅获知弹窗关闭，不接收任何密钥。
enum class VaultSetting { kBackup, kRecover, kRestart };
void ShowVaultSetting(content::WebContents& tab,
                      VaultSetting setting,
                      std::string_view owner,
                      std::string_view csrf,
                      base::OnceClosure closed);
// 打开当前 Profile 的原生密码库窗口，不允许 URL 或网页消息传入登录参数。
void ShowVaultDialog(content::WebContents* tab);
}  // namespace aegis::link
#endif
