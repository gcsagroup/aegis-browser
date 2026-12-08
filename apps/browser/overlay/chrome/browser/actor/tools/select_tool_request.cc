// Copyright 2025 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/actor/tools/select_tool_request.h"

#include <utility>

#include "chrome/browser/actor/tools/tool_request_visitor_functor.h"
#include "chrome/common/actor.mojom.h"

namespace actor {

using ::tabs::TabHandle;

SelectToolRequest::SelectToolRequest(TabHandle tab_handle,
                                     const PageTarget& target,
                                     std::string_view value,
                                     bool require_unique_visible_option,
                                     std::optional<std::string> expected_background_value)
    : PageToolRequest(tab_handle, target),
      value_(value),
      require_unique_visible_option_(require_unique_visible_option),
      expected_background_value_(std::move(expected_background_value)) {}

SelectToolRequest::SelectToolRequest(const SelectToolRequest& other) = default;
SelectToolRequest& SelectToolRequest::operator=(const SelectToolRequest& other) =
    default;

SelectToolRequest::~SelectToolRequest() = default;

void SelectToolRequest::Apply(ToolRequestVisitorFunctor& f) const {
  f.Apply(*this);
}

std::string_view SelectToolRequest::Name() const {
  return kName;
}

mojom::ToolActionPtr SelectToolRequest::ToMojoToolAction(
    content::RenderFrameHost& frame) const {
  auto select = mojom::SelectAction::New();

  select->value = value_;
  select->require_unique_visible_option = require_unique_visible_option_;
  select->expected_background_value = expected_background_value_;

  return mojom::ToolAction::NewSelect(std::move(select));
}

std::unique_ptr<PageToolRequest> SelectToolRequest::Clone() const {
  return std::make_unique<SelectToolRequest>(*this);
}

}  // namespace actor
