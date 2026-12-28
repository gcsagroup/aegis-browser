// 桌面菜单和账号 WebUI 共用窗口内的原生登录标签，不跨窗口或资料查找。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_LOGIN_TAB_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_LOGIN_TAB_H_

class BrowserWindowInterface;
namespace content {
class WebContents;
}

namespace aegis::link {
// 头像和盾牌聚焦同窗的原生登录标签，没有时新建前台标签，保留当前页面。
void OpenBrowserLoginTab(BrowserWindowInterface* browser);
// 账号和代理设置沿用同一窗口规则。仅独立首启欢迎窗在自身内登录。
void OpenBrowserLoginFrom(content::WebContents* source);
}  // namespace aegis::link
#endif
