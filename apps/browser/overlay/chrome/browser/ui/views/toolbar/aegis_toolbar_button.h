// Copyright 2026 GCSA

#ifndef CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_TOOLBAR_BUTTON_H_
#define CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_TOOLBAR_BUTTON_H_

#include "base/memory/raw_ptr.h"
#include "base/timer/timer.h"
#include "chrome/browser/aegis/aegis_service.h"  // nogncheck
#include "chrome/browser/ui/views/toolbar/aegis_shield_icon.h"
#include "chrome/browser/ui/views/toolbar/toolbar_button.h"
#include "content/public/browser/web_contents_observer.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/views/view_tracker.h"

class BrowserWindowInterface;

namespace content {
class WebContents;
}

// 原生工具栏入口，按当前标签的防护摘要更新图标，不向网页注入 UI。
class AegisToolbarButton : public ToolbarButton,
                           public aegis::AegisServiceObserver,
                           public content::WebContentsObserver {
  METADATA_HEADER(AegisToolbarButton, ToolbarButton)

 public:
  explicit AegisToolbarButton(BrowserWindowInterface* browser);
  AegisToolbarButton(const AegisToolbarButton&) = delete;
  AegisToolbarButton& operator=(const AegisToolbarButton&) = delete;
  ~AegisToolbarButton() override;

  // 跟随活动标签切换。空页或已销毁页面不得沿用上一页的计数。
  void Update(content::WebContents* web_contents);
  // 主题、触控尺寸或计数变化时，用当前工具栏颜色重建各状态的图像。
  void UpdateIcon() override;

  // aegis::AegisServiceObserver:
  void OnAegisStateChanged() override;

 private:
  void DidChangeVisibleSecurityState() override;
  void OnPressed();
  void Refresh();
  void ClearIntroHighlight();
  void SetShield(aegis::ShieldStatus status, int count);

  const raw_ptr<BrowserWindowInterface> browser_;
  raw_ptr<aegis::AegisService> observed_service_ = nullptr;
  views::ViewTracker bubble_tracker_;
  base::OneShotTimer intro_timer_;
  aegis::ShieldStatus status_ = aegis::ShieldStatus::kNeutral;
  int icon_count_ = 0;
};

#endif  // CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_TOOLBAR_BUTTON_H_
