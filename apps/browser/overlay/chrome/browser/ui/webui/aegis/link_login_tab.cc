// 头像和盾牌共用登录入口。只有原生流程标记的标签可以复用。
#include "chrome/browser/ui/webui/aegis/link_login_tab.h"

#include <utility>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"
#include "content/public/browser/web_contents.h"

namespace aegis::link {
void OpenBrowserLoginTab(BrowserWindowInterface* browser) {
  auto* tabs = browser->GetTabStripModel();
  for (int i = 0; i < tabs->count(); ++i) {
    if (IsBrowserLoginInProgress(tabs->GetWebContentsAt(i))) {
      tabs->ActivateTabAt(i);
      return;
    }
  }
  auto contents = content::WebContents::Create(
      content::WebContents::CreateParams(browser->GetProfile()));
  auto* login_tab = contents.get();
  tabs->AppendWebContents(std::move(contents), true);
  BeginBrowserLogin(login_tab);
}
}  // namespace aegis::link
