// 浏览器代理入口只操作所属 Profile。当前网址仅用来显示分流结果。
#include "chrome/browser/ui/views/toolbar/aegis_proxy_button.h"

#include "base/functional/bind.h"
#include "base/timer/timer.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/location_bar/location_bar_bubble_delegate_view.h"
#include "chrome/browser/ui/views/toolbar/aegis_proxy_menu.h"
#include "chrome/browser/ui/views/toolbar/toolbar_button.h"
#include "chrome/browser/ui/webui/aegis/link_subscription.h"
#include "chrome/common/aegis/link_account.h"
#include "components/vector_icons/vector_icons.h"
#include "content/public/browser/page_navigator.h"
#include "content/public/browser/web_contents.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/controls/scroll_view.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/view_tracker.h"
#include "ui/views/widget/widget.h"

namespace aegis::link {
namespace {
bool Chinese() {
  return g_browser_process->GetApplicationLocale().starts_with("zh");
}
std::u16string Title() {
  return Chinese() ? u"浏览器代理" : u"Browser proxy";
}

// 弹窗跟随当前标签，切换标签或导航后关闭。失效的行也无法更改另一账号的选择。
class ProxyBubble : public LocationBarBubbleDelegateView {
  METADATA_HEADER(ProxyBubble, LocationBarBubbleDelegateView)
 public:
  ProxyBubble(ToolbarButton* anchor,
              BrowserWindowInterface* browser,
              content::WebContents* tab)
      : LocationBarBubbleDelegateView(views::BubbleAnchor(anchor), tab, true),
        browser_(browser),
        tab_(tab->GetWeakPtr()),
        url_(tab->GetLastCommittedURL()) {
    SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));
    SetShowCloseButton(true);
    SetTitle(Title());
    SetAccessibleTitle(Title());
    set_fixed_width(320);
    set_margins(gfx::Insets::VH(16, 18));
  }

 private:
  void Init() override {
    SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kVertical));
    auto scroll = std::make_unique<views::ScrollView>();
    scroll->SetHorizontalScrollBarMode(
        views::ScrollView::ScrollBarMode::kDisabled);
    scroll->ClipHeightTo(80, 550);
    rows_ = scroll->SetContents(std::make_unique<views::View>());
    rows_->SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kVertical, gfx::Insets(), 10));
    AddChildView(std::move(scroll));
    Refresh();
    timer_.Start(FROM_HERE, base::Milliseconds(350), this,
                 &ProxyBubble::Refresh);
  }

  bool Valid() const {
    return tab_ &&
           browser_->GetTabStripModel()->GetActiveWebContents() == tab_.get() &&
           url_ == tab_->GetLastCommittedURL();
  }

  void Refresh() {
    if (!Valid()) {
      GetWidget()->Close();
      return;
    }
    auto* profile = browser_->GetProfile();
    auto state = ProxyMenuState(profile, url_);
    if (state_ == state)
      return;
    state_ = std::move(state);
    rows_->RemoveAllChildViews();
    AppendProxyMenu(
        rows_, state_, url_, Chinese(),
        base::BindRepeating(&ProxyBubble::Select, weak_.GetWeakPtr()),
        base::BindRepeating(&ProxyBubble::OpenSettings, weak_.GetWeakPtr()));
    if (GetWidget())
      SizeToContents();
  }

  // 不重放可能带有 POST 的页面，也不在点击回调中销毁按钮。
  void Select(std::string owner, std::string choice) {
    if (Valid())
      SelectProxy(browser_->GetProfile(), owner, choice);
  }
  void OpenSettings() {
    if (!Valid())
      return;
    tab_->OpenURL(
        content::OpenURLParams(GURL(kProxyPage), content::Referrer(),
                               WindowOpenDisposition::kNewForegroundTab,
                               ui::PAGE_TRANSITION_LINK, false),
        {});
    if (GetWidget())
      GetWidget()->Close();
  }

  raw_ptr<BrowserWindowInterface> browser_;
  base::WeakPtr<content::WebContents> tab_;
  GURL url_;
  base::DictValue state_;
  raw_ptr<views::View> rows_ = nullptr;
  base::RepeatingTimer timer_;
  base::WeakPtrFactory<ProxyBubble> weak_{this};
};
BEGIN_METADATA(ProxyBubble)
END_METADATA

class ProxyButton : public ToolbarButton {
  METADATA_HEADER(ProxyButton, ToolbarButton)
 public:
  explicit ProxyButton(BrowserWindowInterface* browser)
      : ToolbarButton(
            base::BindRepeating(&ProxyButton::Open, base::Unretained(this))),
        browser_(browser) {
    SetVectorIcon(vector_icons::kGlobeIcon);
    SetTooltipText(Title());
    GetViewAccessibility().SetName(Title());
    GetViewAccessibility().SetHasPopup(ax::mojom::HasPopup::kDialog);
    SetVisible(browser->GetProfile()->IsRegularProfile());
  }
  ~ProxyButton() override {
    if (popup_.view() && popup_.view()->GetWidget())
      popup_.view()->GetWidget()->Close();
  }

 private:
  void Open() {
    if (popup_.view() && popup_.view()->GetWidget()) {
      popup_.view()->GetWidget()->Close();
      return;
    }
    auto* tab = browser_->GetTabStripModel()->GetActiveWebContents();
    if (!tab || !browser_->GetProfile()->IsRegularProfile())
      return;
    auto bubble = std::make_unique<ProxyBubble>(this, browser_, tab);
    auto* view = bubble.get();
    popup_.SetView(view);
    views::BubbleDialogDelegateView::CreateBubble(std::move(bubble));
    view->ShowForReason(LocationBarBubbleDelegateView::USER_GESTURE);
  }
  raw_ptr<BrowserWindowInterface> browser_;
  views::ViewTracker popup_;
};
BEGIN_METADATA(ProxyButton)
END_METADATA
}  // namespace

std::unique_ptr<ToolbarButton> CreateProxyButton(
    BrowserWindowInterface* browser) {
  return std::make_unique<ProxyButton>(browser);
}
}  // namespace aegis::link
