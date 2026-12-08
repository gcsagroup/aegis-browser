// 原生登录的范围仅限主动发起登录的 WebContents 及受信任门户表单。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_BROWSER_LOGIN_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_BROWSER_LOGIN_H_
class GURL;
namespace content {
class WebContents;
}
namespace aegis::link {
// 打开固定门户，成功回执留在前台，由原生窗口核验会话后直接完成登录。
void BeginBrowserLogin(content::WebContents* tab);
// 头像菜单仅复用该标签仍在进行的原生登录，手动访问同源网页不会被选中。
bool IsBrowserLoginInProgress(content::WebContents* tab);
// 密码管理器在展示保存或更新提示前用此函数核对本次凭据的来源。
bool IsBrowserLoginCredential(content::WebContents* tab, const GURL& form);
// 后台核验失败后，原生恢复页重试成功时消费一次性返回标记。
bool TakeCompletedBrowserLogin(content::WebContents* tab);
}  // namespace aegis::link
#endif
