// 桌面菜单的显式登录入口，标签的查找和创建均限于调用方所在的窗口。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_LOGIN_TAB_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_LOGIN_TAB_H_

class BrowserWindowInterface;

namespace aegis::link {
// 激活该窗口正在进行的原生登录，或保留原标签并从新标签直接打开门户。
void OpenBrowserLoginTab(BrowserWindowInterface* browser);
}  // namespace aegis::link
#endif
