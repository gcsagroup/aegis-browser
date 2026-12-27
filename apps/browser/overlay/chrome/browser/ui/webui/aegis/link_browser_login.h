// 原生登录的范围仅限主动发起登录的 WebContents 及受信任门户表单。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_BROWSER_LOGIN_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_BROWSER_LOGIN_H_
class GURL;
namespace content {
class NavigationHandle;
class WebContents;
}
namespace aegis::link {
// 打开固定门户，成功回执留在前台，由原生窗口核验会话后直接完成登录。
void BeginBrowserLogin(content::WebContents* tab);
// 仅识别本机中继的原生登录首跳。外部打开、重定向及历史导航均不匹配。
bool IsDevelopmentPortalEntry(content::NavigationHandle& navigation);
// 只有浏览器发起的登录可以被复用。恢复页只允许显式重试，不接受登录回执。
enum class BrowserLoginState { kInactive, kInProgress, kRecovery };
// 查询指定标签的原生登录状态，普通网页即使地址相同也返回 kInactive。
BrowserLoginState GetBrowserLoginState(content::WebContents* tab);
// 密码管理器在展示保存或更新提示前用此函数核对本次凭据的来源。
bool IsBrowserLoginCredential(content::WebContents* tab, const GURL& form);
// 后台核验失败后，原生恢复页重试成功时消费一次性返回标记。
bool TakeCompletedBrowserLogin(content::WebContents* tab);
}  // namespace aegis::link
#endif
