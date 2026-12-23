// Copyright 2026 GCSA

#include "chrome/browser/ui/views/side_panel/aegis_agent/aegis_agent_side_panel.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/aegis_profile_support.h"
#include "chrome/browser/aegis/question_panel.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/side_panel/side_panel_entry.h"
#include "chrome/browser/ui/side_panel/side_panel_registry.h"
#include "chrome/browser/ui/side_panel/side_panel_ui.h"
#include "chrome/browser/ui/views/side_panel/aegis_agent/assistant_side_panel_view.h"
#include "chrome/browser/ui/views/side_panel/side_panel_web_ui_view.h"
#include "chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "chrome/browser/ui/webui/top_chrome/webui_contents_wrapper.h"
#include "chrome/common/aegis/features.h"
#include "chrome/common/webui_url_constants.h"
#include "chrome/grit/branded_strings.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/base_window.h"
#include "ui/gfx/geometry/rect.h"

using SidePanelWebUIViewT_AegisAgentUI = SidePanelWebUIViewT<AegisAgentUI>;
BEGIN_TEMPLATE_METADATA(SidePanelWebUIViewT_AegisAgentUI, SidePanelWebUIViewT)
END_METADATA

namespace aegis::agent {
namespace {

std::unique_ptr<views::View> CreateWorkspaceView(BrowserWindowInterface* browser,
                                                 const GURL& url,
                                                 SidePanelEntryScope& scope) {
  auto view = std::make_unique<SidePanelWebUIViewT<AegisAgentUI>>(
      scope, base::RepeatingClosure(), base::RepeatingClosure(),
      std::make_unique<WebUIContentsWrapperT<AegisAgentUI>>(
          url, browser->GetProfile(), IDS_PRODUCT_NAME, /*esc_closes_ui=*/false));
#if BUILDFLAG(IS_WIN)
  // 阅读页有独立的加载提示，先显示容器，避免隐藏窗口等待页面就绪。
  if (url.query() == "view=reading" || url.query() == "view=questions") {
    auto* wrapper = view->contents_wrapper();
    AegisAgentUI::SetReadingHost(wrapper->web_contents(), wrapper->GetWeakPtr());
    view->ShowUI();
  }
#endif
  return view;
}

std::unique_ptr<views::View> CreateAgentView(BrowserWindowInterface* browser,
                                             SidePanelEntryScope& scope) {
  if (aegis::assistant::IsAssistantMode()) {
    return std::make_unique<aegis::assistant::AssistantSidePanelView>(
        browser->GetWeakPtr());
  }
  return CreateWorkspaceView(browser, GURL(chrome::kChromeUIUntrustedAegisAgentURL),
                             scope);
}

}  // namespace

bool IsAegisAgentSidePanelSupported(Profile* profile) {
  if (aegis::assistant::IsAssistantMode()) {
    return aegis::assistant::IsAssistantProfileSupported(profile);
  }
  return aegis::IsAegisProfileSupported(profile) &&
         aegis::features::IsAgentPanelEnabled();
}

void RegisterAegisAgentSidePanel(BrowserWindowInterface* browser,
                                 SidePanelRegistry* registry) {
  if (!browser || !registry) {
    return;
  }
#if BUILDFLAG(IS_WIN)
  // 翻译始终交给阅读工作区，不能依赖助手组件是否安装或占用其入口。
  if (browser->GetProfile()->IsRegularProfile() &&
      aegis::IsAegisProfileSupported(browser->GetProfile()) &&
      base::FeatureList::IsEnabled(aegis::features::kAegisAgent)) {
    auto reading = std::make_unique<SidePanelEntry>(
        SidePanelEntry::Key(SidePanelEntry::Id::kAegisReading),
        base::BindRepeating(&CreateWorkspaceView, base::Unretained(browser),
                            GURL(chrome::kChromeUIUntrustedAegisAgentURL)
                                .Resolve(aegis::UseQuestionPanel() ? "?view=questions"
                                                                   : "?view=reading")),
        base::NullCallback());
    // 标题由内容区显示，翻译、阅读时不再叠加固定的助手标题。
    reading->SetProperty(kShouldShowTitleInSidePanelHeaderKey, false);
    reading->set_should_show_ephemerally_in_toolbar(false);
    registry->Register(std::move(reading));
  }
#endif
  if (!IsAegisAgentSidePanelSupported(browser->GetProfile())) {
    return;
  }
  base::RepeatingCallback<int()> default_content_width;
  if (aegis::assistant::IsAssistantMode()) {
    default_content_width = base::BindRepeating(
        [](base::WeakPtr<BrowserWindowInterface> owner) {
          const auto* window = owner ? owner->GetWindow() : nullptr;
          return window ? std::clamp(window->GetBounds().width() * 28 / 100, 360, 520) : 420;
        }, browser->GetWeakPtr());
  }
  auto entry = std::make_unique<SidePanelEntry>(
      SidePanelEntry::Key(SidePanelEntry::Id::kAegisAgent),
      base::BindRepeating(&CreateAgentView, base::Unretained(browser)),
      std::move(default_content_width));
  // The assistant owns one in-content header, including a native close button.
  // Keep Chromium's standard header for the legacy task-oriented panel.
  if (aegis::assistant::IsAssistantMode()) entry->set_should_show_header(false);
  entry->SetProperty(kShouldShowTitleInSidePanelHeaderKey, false);
  registry->Register(std::move(entry));
}

bool ShowAegisAgentSidePanel(BrowserWindowInterface* browser) {
  if (!browser || !IsAegisAgentSidePanelSupported(browser->GetProfile())) {
    return false;
  }
  SidePanelUI* side_panel = SidePanelUI::From(browser);
  if (!side_panel) {
    return false;
  }
  side_panel->Show(SidePanelEntry::Id::kAegisAgent);
  return true;
}

}  // namespace aegis::agent
