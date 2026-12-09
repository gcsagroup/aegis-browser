// Copyright 2025 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_ACTOR_TOOLS_NAVIGATE_TOOL_REQUEST_H_
#define CHROME_BROWSER_ACTOR_TOOLS_NAVIGATE_TOOL_REQUEST_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

#include "base/functional/callback.h"
#include "chrome/browser/actor/actor_surface_handle.h"
#include "chrome/browser/actor/tools/tool_request.h"
#include "content/public/browser/weak_document_ptr.h"
#include "url/gurl.h"

namespace actor {
class ToolRequestVisitorFunctor;

struct BrowserHistoryNavigation {
  enum class Operation { kReload, kTraverse };
  Operation operation;
  content::WeakDocumentPtr source_document;
  GURL source_url;
  int source_entry_id;
  int destination_index;
  int destination_entry_id;
};

// A hidden page's beforeunload dialog would activate a browser widget.
bool HistoryNavigationRequiresForeground(tabs::TabInterface& tab);

// Navigates a specified tab to a specified URL.
class NavigateToolRequest : public TabToolRequest {
 public:
  static constexpr char kName[] = "Navigate";
  // Canonical model-facing name exposed in LLM prompt schemas and indexed by
  // `ToolRegistry` for lookup and routing via `GetToolDefinition()`.
  static constexpr std::string_view kModelFacingName = "navigate";
  // JSON argument key for the destination URL parameter.
  static constexpr std::string_view kUrlParam = "url";

  NavigateToolRequest(ActorSurfaceHandle actor_surface_handle,
                      GURL url,
                      base::RepeatingCallback<void(int64_t)> on_started = {},
                      std::optional<BrowserHistoryNavigation> history = std::nullopt);
  ~NavigateToolRequest() override;
  NavigateToolRequest(const NavigateToolRequest&);
  NavigateToolRequest& operator=(const NavigateToolRequest&);

  // Returns the `ToolId::kNavigate` tool schema definition.
  static std::optional<ToolDefinition> GetToolDefinition();

  bool RequiresUrlCheckInCurrentTab() const override;
  void Apply(ToolRequestVisitorFunctor& f) const override;

  // ToolRequest
  CreateToolResult CreateTool(TaskId task_id,
                              ToolDelegate& tool_delegate) const override;
  std::string_view Name() const override;

  std::optional<url::Origin> AssociatedOriginGrant() const override;

 private:
  GURL url_;
  base::RepeatingCallback<void(int64_t)> on_started_;
  std::optional<BrowserHistoryNavigation> history_;
};

}  // namespace actor

#endif  // CHROME_BROWSER_ACTOR_TOOLS_NAVIGATE_TOOL_REQUEST_H_
