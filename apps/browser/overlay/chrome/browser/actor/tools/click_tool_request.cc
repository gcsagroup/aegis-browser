// Copyright 2025 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/actor/tools/click_tool_request.h"

#include <optional>

#include "chrome/browser/actor/tools/tool_request_visitor_functor.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/common/actor.mojom-shared.h"
#include "chrome/common/actor.mojom.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/render_widget_host.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"

namespace actor {

using ::tabs::TabHandle;

ClickToolRequest::ClickToolRequest(
    TabHandle tab_handle,
    const PageTarget& target,
    mojom::ClickType type,
    mojom::ClickCount count,
    bool requires_opening_web_contents,
    std::optional<ObservationDelayController::PageStabilityConfig>
        page_stability_config,
    bool allow_text_node_target,
    bool enforce_non_submit_target,
    std::optional<ApprovedSubmission> approved_submission,
    std::optional<base::UnguessableToken> window_open_action,
    std::optional<base::WeakPtr<BrowserWindowInterface>> foreground_window)
    : PageToolRequest(tab_handle, target),
      click_type_(type),
      click_count_(count),
      requires_opening_web_contents_(requires_opening_web_contents),
      page_stability_config_(page_stability_config),
      allow_text_node_target_(allow_text_node_target),
      enforce_non_submit_target_(enforce_non_submit_target),
      approved_submission_(std::move(approved_submission)),
      window_open_action_(window_open_action),
      foreground_window_(std::move(foreground_window)) {}

ClickToolRequest::ClickToolRequest(const ClickToolRequest& other) = default;
ClickToolRequest& ClickToolRequest::operator=(const ClickToolRequest& other) =
    default;

ClickToolRequest::~ClickToolRequest() = default;

void ClickToolRequest::Apply(ToolRequestVisitorFunctor& f) const {
  f.Apply(*this);
}

std::string_view ClickToolRequest::Name() const {
  return kName;
}

bool ClickToolRequest::RequiresOpeningWebContents() const {
  return requires_opening_web_contents_ ||
         PageToolRequest::RequiresOpeningWebContents();
}

mojom::ToolActionPtr ClickToolRequest::ToMojoToolAction(
    content::RenderFrameHost& frame) const {
  auto click = mojom::ClickAction::New();
  click->type = click_type_;
  click->count = click_count_;
  click->allow_text_node_target = allow_text_node_target_;
  click->enforce_non_submit_target = enforce_non_submit_target_;
  click->window_open_action = window_open_action_;
  if (approved_submission_) {
    click->approved_submission = mojom::AegisSubmissionBinding::New(
        approved_submission_->submitter_node_id,
        approved_submission_->form_node_id,
        approved_submission_->document_token,
        approved_submission_->fingerprint);
  }
  return mojom::ToolAction::NewClick(std::move(click));
}

std::unique_ptr<PageToolRequest> ClickToolRequest::Clone() const {
  return std::make_unique<ClickToolRequest>(*this);
}

bool ClickToolRequest::RequiresTargetInLastApc() const {
  // Direct activation bypasses hit testing, so its target must appear in the
  // last APC even when TOCTOU validation is off.
  return click_type_ == mojom::ClickType::kLeftOnOccludedTarget ||
         PageToolRequest::RequiresTargetInLastApc();
}

bool ClickToolRequest::IsSubframeTargetingAllowed() const {
  return click_type_ != mojom::ClickType::kLeftOnOccludedTarget;
}

bool ClickToolRequest::CanDispatchToRenderer() const {
  if (!foreground_window_) {
    return true;
  }
  auto* window = foreground_window_->get();
  auto* tab = GetTabHandle().Get();
  return window && tab && tab->GetBrowserWindowInterface() == window &&
         window->GetActiveTabInterface() == tab && window->IsActive() &&
         tab->IsVisible();
}

ObservationDelayController::PageStabilityConfig
ClickToolRequest::GetObservationPageStabilityConfig() const {
  if (page_stability_config_.has_value()) {
    return *page_stability_config_;
  }
  return ObservationDelayController::PageStabilityConfig{
      .supports_paint_stability = true,
  };
}

void ClickToolRequest::WillSendToRenderer(
    content::RenderWidgetHost* render_widget_host) {
  blink::WebMouseEvent event = blink::WebMouseEvent();
  event.SetType(blink::WebInputEvent::Type::kMouseDown);

  // Trigger user interaction notification.
  render_widget_host->SimulateUserInteraction(event);
}

}  // namespace actor
