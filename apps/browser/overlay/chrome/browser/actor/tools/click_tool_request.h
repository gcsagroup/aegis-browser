// Copyright 2025 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_ACTOR_TOOLS_CLICK_TOOL_REQUEST_H_
#define CHROME_BROWSER_ACTOR_TOOLS_CLICK_TOOL_REQUEST_H_

#include <memory>
#include <optional>
#include <string>
#include <string_view>

#include "base/memory/weak_ptr.h"
#include "base/unguessable_token.h"
#include "chrome/browser/actor/actor_surface_handle.h"
#include "chrome/browser/actor/tools/observation_delay_controller.h"
#include "chrome/browser/actor/tools/page_tool_request.h"
#include "chrome/common/actor.mojom-forward.h"

class BrowserWindowInterface;

namespace actor {
class ToolRequestVisitorFunctor;

class ClickToolRequest : public PageToolRequest {
 public:
  struct ApprovedSubmission {
    int submitter_node_id;
    int form_node_id;
    std::string document_token;
    std::string fingerprint;
  };
  static constexpr char kName[] = "Click";
  // Canonical model-facing name exposed in LLM prompt schemas and indexed by
  // `ToolRegistry` for lookup and routing via `GetToolDefinition()`.
  static constexpr std::string_view kModelFacingName = "click";
  // JSON argument key for the target element's DOM node ID parameter.
  static constexpr std::string_view kDomNodeIdParam = "dom_node_id";

  ClickToolRequest(
      ActorSurfaceHandle actor_surface_handle,
      const PageTarget& target,
      mojom::ClickType type,
      mojom::ClickCount count,
      bool requires_opening_web_contents = false,
      std::optional<ObservationDelayController::PageStabilityConfig>
          page_stability_config = std::nullopt,
      bool allow_text_node_target = false,
      bool enforce_non_submit_target = false,
      std::optional<ApprovedSubmission> approved_submission = std::nullopt,
      std::optional<base::UnguessableToken> window_open_action = std::nullopt,
      std::optional<base::WeakPtr<BrowserWindowInterface>> foreground_window =
          std::nullopt);
  ClickToolRequest(const ClickToolRequest& other);
  ClickToolRequest& operator=(const ClickToolRequest& other);
  ~ClickToolRequest() override;

  // Returns the `ToolId::kClick` tool schema definition.
  static std::optional<ToolDefinition> GetToolDefinition();

  void Apply(ToolRequestVisitorFunctor& f) const override;

  mojom::ClickType GetClickType() const { return click_type_; }
  mojom::ClickCount GetClickCount() const { return click_count_; }

  // ToolRequest
  std::string_view Name() const override;
  bool RequiresOpeningWebContents() const override;
  ObservationDelayController::PageStabilityConfig
  GetObservationPageStabilityConfig() const override;

  // PageToolRequest
  mojom::ToolActionPtr ToMojoToolAction(
      content::RenderFrameHost& frame) const override;
  std::unique_ptr<PageToolRequest> Clone() const override;
  bool RequiresTargetInLastApc() const override;
  bool IsSubframeTargetingAllowed() const override;
  bool CanDispatchToRenderer() const override;

  void WillSendToRenderer(
      content::RenderWidgetHost* render_widget_host) override;

 private:
  mojom::ClickType click_type_;
  mojom::ClickCount click_count_;
  bool requires_opening_web_contents_ = false;
  std::optional<ObservationDelayController::PageStabilityConfig>
      page_stability_config_;
  bool allow_text_node_target_ = false;
  bool enforce_non_submit_target_ = false;
  std::optional<ApprovedSubmission> approved_submission_;
  std::optional<base::UnguessableToken> window_open_action_;
  std::optional<base::WeakPtr<BrowserWindowInterface>> foreground_window_;
};

}  // namespace actor

#endif  // CHROME_BROWSER_ACTOR_TOOLS_CLICK_TOOL_REQUEST_H_
