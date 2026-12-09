// Copyright 2026 GCSA

#include "chrome/browser/ui/views/side_panel/aegis_agent/aegis_agent_side_panel.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "chrome/browser/aegis/aegis_profile_support.h"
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

std::unique_ptr<views::View> CreateAgentView(BrowserWindowInterface* browser,
                                             SidePanelEntryScope& scope) {
  if (aegis::assistant::IsAssistantMode()) {
    return std::make_unique<aegis::assistant::AssistantSidePanelView>(
        browser->GetWeakPtr());
  }
  return std::make_unique<SidePanelWebUIViewT<AegisAgentUI>>(
      scope, base::RepeatingClosure(), base::RepeatingClosure(),
      std::make_unique<WebUIContentsWrapperT<AegisAgentUI>>(
          GURL(chrome::kChromeUIUntrustedAegisAgentURL), browser->GetProfile(),
          IDS_PRODUCT_NAME, /*esc_closes_ui=*/false));
}

}  // namespace

bool IsAegisAgentSidePanelSupported(Profile* profile) {
  if (aegis::assistant::IsAssistantMode()) {
    return aegis::assistant::IsAssistantProfileSupported(profile);
  }
  return aegis::IsAegisProfileSupported(profile) &&
         base::FeatureList::IsEnabled(aegis::features::kAegisAgent);
}

void RegisterAegisAgentSidePanel(BrowserWindowInterface* browser,
                                 SidePanelRegistry* registry) {
  if (!browser || !registry ||
      !IsAegisAgentSidePanelSupported(browser->GetProfile())) {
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
