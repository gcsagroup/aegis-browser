// 仅接受来自受信任的浏览器菜单命令。当前标签生命周期结束时销毁全部未完成操作。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_DIALOG_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_DIALOG_H_
#include <string_view>
#include "base/functional/callback_forward.h"
namespace content {
class WebContents;
}
namespace aegis::link {
// 首次建库只在原生窗口显示恢复码。空值表示已登录但密码库仍锁定。
void ShowVaultResult(content::WebContents* tab,
                     std::u16string_view code,
                     base::OnceClosure closed);
// 打开当前 Profile 的原生密码库窗口，不允许 URL 或网页消息传入登录参数。
void ShowVaultDialog(content::WebContents* tab);
}  // namespace aegis::link
#endif
