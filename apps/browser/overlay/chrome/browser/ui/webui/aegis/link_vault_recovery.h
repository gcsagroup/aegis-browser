// 仅用于用户中心的原生恢复入口，与登录、自动填充和设置页的授权分离。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_RECOVERY_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_RECOVERY_H_

class GURL;
namespace content {
class WebContents;
}
namespace aegis::link {
// URL 必须逐字匹配打包的 HTTPS 入口，不接受查询参数、片段或其他页面。
bool IsRecoveryURL(const GURL& url);
// 除地址外还要核对普通资料、主文档来源、证书和混合内容。
bool IsRecoveryPage(content::WebContents& tab);
// 随桌面标签安装。只有合格文档能够收到仅供唤起原生窗口的专用端口。
void AttachVaultRecovery(content::WebContents& tab);
}  // namespace aegis::link
#endif
