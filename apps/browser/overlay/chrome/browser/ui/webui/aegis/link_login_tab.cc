// 头像、盾牌和设置只复用当前窗口中原生流程标记的标签，不按门户网址猜测。
#include "chrome/browser/ui/webui/aegis/link_login_tab.h"

#include <utility>

#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"
#include "chrome/browser/ui/webui/aegis/link_first_run_choice.h"
#include "chrome/common/aegis/link_vault_buildflags.h"
#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
#include "chrome/browser/ui/webui/aegis/link_vault_portal.h"
#endif
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/web_contents.h"

namespace aegis::link {
namespace {

// 只给承载登录的页面准备原生通道，来源网页不参与账号流程。
void OpenPortal(content::WebContents* tab) {
#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
  PrepareVaultPortal(tab);
#endif
  BeginBrowserLogin(tab);
}

}  // namespace

void OpenBrowserLoginTab(BrowserWindowInterface* browser) {
  auto* tabs = browser->GetTabStripModel();
  auto* active = tabs->GetActiveWebContents();
  if (!active || active->IsBeingDestroyed()) {
    return;
  }
  for (int i = 0; i < tabs->count(); ++i) {
    auto* contents = tabs->GetWebContentsAt(i);
    const auto state = GetBrowserLoginState(contents);
    if (state == BrowserLoginState::kInactive) {
      continue;
    }
    if (contents != active) {
      tabs->ActivateTabAt(i);
    }
    // 显式登录可以在失败的标签中重试。已有表单或第三方授权只聚焦。
    if (state == BrowserLoginState::kRecovery) {
      OpenPortal(contents);
    }
    return;
  }

  // 复用窗口的浏览上下文，独立承载登录导航，保留原标签的表单与历史。
  auto login = content::WebContents::Create(
      content::WebContents::CreateParams(active->GetBrowserContext()));
  auto* contents = login.get();
  tabs->AppendWebContents(std::move(login), /*foreground=*/true);
  OpenPortal(contents);
}

void OpenBrowserLoginFrom(content::WebContents* source) {
  if (!source || source->IsBeingDestroyed()) {
    return;
  }
  // 只有独立欢迎窗持有启动回调。已脱离窗口的普通页面不能退回到原页登录。
  if (FirstRunChoice::From(source)) {
    OpenPortal(source);
    return;
  }
  auto* tab = tabs::TabInterface::MaybeGetFromContents(source);
  if (auto* browser = tab ? tab->GetBrowserWindowInterface() : nullptr) {
    OpenBrowserLoginTab(browser);
  }
}

}  // namespace aegis::link
