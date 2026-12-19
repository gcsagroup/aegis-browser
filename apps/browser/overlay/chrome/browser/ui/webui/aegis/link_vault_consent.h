// 本机原生确认框。网页无法传入凭据、代替用户同意或读取验证结果以外的数据。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_CONSENT_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_CONSENT_H_

#include <memory>
#include "base/functional/callback.h"

namespace content {
class WebContents;
}
namespace views {
class View;
}
namespace aegis::link {
// 由浏览器本地绘制，不加载外部图片，也不接收账号或网站信息。
std::unique_ptr<views::View> CreateVaultConsentArt();
struct VaultSyncOffer;
// 保存时只接收已确认的本站条目，设置页只接收当前会话。关闭后由设置重新核实状态。
void ShowVaultConsent(content::WebContents& tab,
                      std::unique_ptr<VaultSyncOffer> offer,
                      base::OnceClosure closed = {});
}  // namespace aegis::link
#endif
