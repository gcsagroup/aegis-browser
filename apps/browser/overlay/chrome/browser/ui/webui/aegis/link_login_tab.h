// 桌面菜单和账号 WebUI 共用窗口内的原生登录标签，不跨窗口或资料查找。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_LOGIN_TAB_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_LOGIN_TAB_H_

class BrowserWindowInterface;
namespace content {
class WebContents;
}

namespace aegis::link {
// 头像和盾牌从当前标签直接登录，后退可回到原页。
void OpenBrowserLoginTab(BrowserWindowInterface* browser);
// 复用同窗已有的原生登录，否则在来源页直接打开门户。首启窗口独立处理。
void OpenBrowserLoginFrom(content::WebContents* source);
}  // namespace aegis::link
#endif
