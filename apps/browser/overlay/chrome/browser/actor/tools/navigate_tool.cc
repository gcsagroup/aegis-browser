// Copyright 2025 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/actor/tools/navigate_tool.h"

#include <utility>

#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/actor/actor_task.h"
#include "chrome/browser/actor/site_policy.h"
#include "chrome/browser/actor/tools/observation_delay_controller.h"
#include "chrome/browser/actor/tools/tool_callbacks.h"
#include "chrome/browser/actor/tools/validate_url_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/actor.mojom.h"
#include "chrome/common/actor/action_result.h"
#include "components/actor/core/actor_features.h"
#include "components/actor/core/journal_details_builder.h"
#include "components/actor/public/mojom/actor_types.mojom.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_controller_with_handles.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "third_party/abseil-cpp/absl/strings/str_format.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "url/gurl.h"
#include "url/origin.h"

using content::NavigationHandle;
using content::WebContents;
using tabs::TabInterface;

namespace actor {
namespace {

void CancelPendingNavigation(base::WeakPtr<NavigationHandle> navigation) {
  if (!navigation) {
    return;
  }
  // DidStartNavigation observers cannot delete the request on their stack.
  // Revalidate the actual pending entry after returning to the UI loop.
  base::SequencedTaskRunner::GetCurrentDefault()->PostNonNestableTask(
      FROM_HERE, base::BindOnce([](base::WeakPtr<NavigationHandle> handle) {
        if (!handle || handle->HasCommitted() || handle->IsWaitingToCommit() ||
            handle->GetIgnoredDuplicateNavigationCount() != 0) {
          return;
        }
        auto* contents = handle->GetWebContents();
        const auto* entry = handle->GetNavigationEntry();
        if (contents && !contents->IsBeingDestroyed() && entry &&
            handle->IsInPrimaryMainFrame() &&
            contents->GetController().GetPendingEntry() == entry) {
          contents->Stop();
        }
      }, std::move(navigation)));
}

}  // namespace

bool HistoryNavigationRequiresForeground(TabInterface& tab) {
  auto* frame = tab.GetContents()->GetPrimaryMainFrame();
  if (!frame || tab.IsVisible())
    return false;
  bool requires_foreground = false;
  frame->ForEachRenderFrameHost([&](content::RenderFrameHost* child) {
    requires_foreground |= child->CouldDisplayBeforeUnloadDialog();
  });
  return requires_foreground;
}

NavigateTool::NavigateTool(TaskId task_id,
                           ToolDelegate& tool_delegate,
                           TabInterface& tab,
                           const GURL& url,
                           base::RepeatingCallback<void(int64_t)> on_started,
                           std::optional<BrowserHistoryNavigation> history)
    : Tool(task_id, tool_delegate),
      WebContentsObserver(tab.GetContents()),
      url_(url),
      on_started_(std::move(on_started)),
      history_(std::move(history)),
      tab_handle_(tab.GetHandle()) {}

NavigateTool::~NavigateTool() {
  if (invoke_callback_) {
    CancelPendingNavigation(std::move(cancelable_navigation_));
  }
}

void NavigateTool::Validate(ToolCallback callback) {
  ValidateUrlIsAcceptableNavigationDestination(url_, tool_delegate(),
                                               std::move(callback));
}

void NavigateTool::Invoke(ToolCallback callback) {
  CHECK(web_contents());
  invoke_callback_ = std::move(callback);

  if (history_) {
    InvokeHistoryNavigation();
    return;
  }
  if (base::FeatureList::IsEnabled(kGlicNavigateUsingLoadURL)) {
    content::NavigationController::LoadURLParams params(url_);

    if (base::FeatureList::IsEnabled(kGlicNavigateToolUseOpaqueInitiator)) {
      params.initiator_origin = url::Origin();
    }

    params.transition_type = ::ui::PAGE_TRANSITION_AUTO_TOPLEVEL;
    params.is_renderer_initiated = false;
    params.has_user_gesture = true;
    const auto owner = weak_ptr_factory_.GetWeakPtr();
    const bool tracks_owned_load = !on_started_.is_null();
    base::WeakPtr<content::NavigationHandle> handle =
        web_contents()->GetController().LoadURLWithParams(params);
    // Synchronous navigation observers can end the owning Actor task.
    if (!owner) {
      if (tracks_owned_load) {
        CancelPendingNavigation(std::move(handle));
      }
      return;
    }
    if (handle) {
      if (tracks_owned_load) {
        cancelable_navigation_ = handle;
      }
      NavigationHandleCallback(*handle);
    } else {
      PostResponseTask(
          std::move(invoke_callback_),
          MakeResult(mojom::ActionResultCode::kNavigateFailedToStart));
    }
    return;
  }

  // TODO(b/460113906): Legacy code path - remove once the
  // NavigateUsingLoadURL path lands safely.
  content::OpenURLParams params =
      content::OpenURLParams::CreateBrowserInitiated(
          url_, WindowOpenDisposition::CURRENT_TAB,
          ::ui::PageTransition::PAGE_TRANSITION_AUTO_TOPLEVEL);

  // TODO(b/460113906): Alternate to the NavigateUsingLoadURL path to fix for
  // this bug. Unfortunately, OpenURL has the side effect that a navigation
  // having a user gesture will force the navigating window to be activated.
  // Setting this to false fixes the issue but may have other consequences...
  if (base::FeatureList::IsEnabled(kGlicNavigateWithoutUserGesture)) {
    params.user_gesture = false;
  }

  // TODO(crbug.com/406545255): If the page has a BeforeUnload handler the user
  // may be prompted to confirm/abort the navigation, what should we do in those
  // cases?
  web_contents()->OpenURL(
      params, base::BindOnce(&NavigateTool::NavigationHandleCallback,
                             weak_ptr_factory_.GetWeakPtr()));
}

void NavigateTool::InvokeHistoryNavigation() {
  const BrowserHistoryNavigation target = *history_;
  auto* contents = web_contents();
  auto& controller = contents->GetController();
  auto* frame = contents->GetPrimaryMainFrame();
  auto* tab = tab_handle_.Get();
  const auto* current = controller.GetLastCommittedEntry();
  const auto* destination = controller.GetEntryAtIndex(target.destination_index);
  if (contents->IsLoading() || controller.GetPendingEntry() || !frame ||
      !tab || tab->GetContents() != contents ||
      frame != target.source_document.AsRenderFrameHostIfValid() ||
      frame->GetLastCommittedURL() != target.source_url ||
      !current || current->GetUniqueID() != target.source_entry_id ||
      !destination || destination->GetUniqueID() != target.destination_entry_id ||
      destination->GetURL() != url_ ||
      !content::NavigationEntryOnlyHasGetRequests(*destination) ||
      HistoryNavigationRequiresForeground(*tab)) {
    PostResponseTask(std::move(invoke_callback_),
                     MakeResult(mojom::ActionResultCode::kNavigateFailedToStart));
    return;
  }

  auto owner = weak_ptr_factory_.GetWeakPtr();
  auto handles = target.operation == BrowserHistoryNavigation::Operation::kReload
      ? content::ReloadGetDocument(controller, target.source_entry_id,
                                   content::ReloadType::NORMAL)
      : content::TraversePrimaryDocument(controller, target.source_entry_id,
                                         target.destination_index, target.destination_entry_id);
  base::WeakPtr<NavigationHandle> main_handle;
  for (const auto& handle : handles) {
    if (!handle || !handle->IsInPrimaryMainFrame()) continue;
    if (main_handle) {
      main_handle.reset();
      break;
    }
    main_handle = handle;
  }
  if (!owner) {
    CancelPendingNavigation(std::move(main_handle));
    return;
  }
  if (!main_handle) {
    // History can update a child frame without changing the top document.
    // Without an owned primary handle the caller cannot certify the outcome.
    PostResponseTask(std::move(invoke_callback_),
                     MakeResult(mojom::ActionResultCode::kNavigateFailedToStart));
    return;
  }
  cancelable_navigation_ = main_handle;
  NavigationHandleCallback(*main_handle);
}

std::string NavigateTool::DebugString() const {
  return absl::StrFormat("NavigateTool[%s]", url_.spec());
}

std::string NavigateTool::JournalEvent() const {
  return "Navigate";
}

std::unique_ptr<ObservationDelayController> NavigateTool::GetObservationDelayer(
    ObservationDelayController::PageStabilityConfig page_stability_config) {
  return std::make_unique<ObservationDelayController>(
      *web_contents()->GetPrimaryMainFrame(), task_id(), journal(),
      page_stability_config);
}

void NavigateTool::UpdateTaskBeforeInvoke(ActorTask& task,
                                          ToolCallback callback) const {
  task.AddTab(tab_handle_, /*stop_task_on_detach=*/true, std::move(callback));
}

tabs::TabHandle NavigateTool::GetTargetTab() const {
  return tab_handle_;
}

void NavigateTool::DidFinishNavigation(NavigationHandle* navigation_handle) {
  if (pending_navigation_handle_id_ &&
      navigation_handle->GetNavigationId() == *pending_navigation_handle_id_) {
    journal().Log(url_, task_id(), "NavigateTool::DidFinishNavigation",
                  JournalDetailsBuilder()
                      .Add("id", navigation_handle->GetNavigationId())
                      .Build());
    auto result =
        navigation_handle->HasCommitted() && !navigation_handle->IsErrorPage()
            ? MakeOkResult()
            : MakeResult(mojom::ActionResultCode::kNavigateCommittedErrorPage);

    if (invoke_callback_) {
      PostResponseTask(std::move(invoke_callback_), std::move(result));
      return;
    }
  }
}

void NavigateTool::NavigationHandleCallback(NavigationHandle& handle) {
  journal().Log(
      url_, task_id(), "NavigateTool::NavigationHandleCallback",
      JournalDetailsBuilder().Add("id", handle.GetNavigationId()).Build());
  const int64_t id = handle.GetNavigationId();
  pending_navigation_handle_id_ = id;
  // Report only the handle created by this tool. Keep the callback alive if
  // the owner synchronously cancels the Actor task from the notification.
  const auto started = on_started_;
  if (started) {
    started.Run(id);
  }
}

}  // namespace actor
