// 头像、盾牌和设置只复用当前窗口中原生流程标记的标签，不按门户网址猜测。
#include "chrome/browser/ui/webui/aegis/link_login_tab.h"

#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/web_contents.h"

namespace aegis::link {
void OpenBrowserLoginFrom(content::WebContents* source) {
  auto* tab = tabs::TabInterface::MaybeGetFromContents(source);
  auto* browser = tab ? tab->GetBrowserWindowInterface() : nullptr;
  if (browser) {
    auto* tabs = browser->GetTabStripModel();
    for (int i = 0; i < tabs->count(); ++i) {
      auto* contents = tabs->GetWebContentsAt(i);
      const auto state = GetBrowserLoginState(contents);
      if (state == BrowserLoginState::kInactive) {
        continue;
      }
      if (contents != tabs->GetActiveWebContents()) {
        tabs->ActivateTabAt(i);
      }
      // 显式登录可以在失败的标签中重试。已有表单或第三方授权只聚焦。
      if (state == BrowserLoginState::kRecovery) {
        BeginBrowserLogin(contents);
      }
      return;
    }
  }
  // 首启窗口没有标签栏，使用原 WebContents 才能保留其启动回调。
  BeginBrowserLogin(source);
}

void OpenBrowserLoginTab(BrowserWindowInterface* browser) {
  if (auto* active = browser->GetTabStripModel()->GetActiveWebContents()) {
    OpenBrowserLoginFrom(active);
  }
}
}  // namespace aegis::link
