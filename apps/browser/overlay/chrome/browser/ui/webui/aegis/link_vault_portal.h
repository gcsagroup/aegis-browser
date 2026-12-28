// 仅绑定由账号菜单发起的浏览器登录标签。普通网页没有创建通道的接口。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_PORTAL_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_PORTAL_H_
class GURL;
namespace content {
class WebContents;
}
namespace aegis::link {
// 登录 URL 必须严格匹配固定 HTTPS
// 门户和同步入口，单独匹配不能替代文档与会话检查。
bool IsVaultLoginURL(const GURL& url);
// 原生入口在导航前安装标签观察器，重复打开复用当前标签。
void PrepareVaultPortal(content::WebContents* tab);
}  // namespace aegis::link
#endif
