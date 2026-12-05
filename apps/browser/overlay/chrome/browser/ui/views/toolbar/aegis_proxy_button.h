// Windows x64 浏览器代理入口，与逐站保护的盾牌并列。
#ifndef CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_PROXY_BUTTON_H_
#define CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_PROXY_BUTTON_H_

#include <memory>

class BrowserWindowInterface;
class ToolbarButton;

namespace aegis::link {
// 按钮归所属窗口工具栏持有，关闭窗口时同步撤销弹窗。
std::unique_ptr<ToolbarButton> CreateProxyButton(
    BrowserWindowInterface* browser);
}  // namespace aegis::link
#endif
