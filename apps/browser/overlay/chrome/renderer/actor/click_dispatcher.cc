// Copyright 2025 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/renderer/actor/click_dispatcher.h"

#include <utility>

#include "base/check.h"
#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/location.h"
#include "base/memory/raw_ref.h"
#include "base/memory/weak_ptr.h"
#include "base/task/sequenced_task_runner.h"
#include "base/task/task_runner.h"
#include "base/time/time.h"
#include "chrome/common/actor.mojom.h"
#include "chrome/common/actor/action_result.h"
#include "chrome/common/chrome_features.h"
#include "chrome/renderer/actor/tool_base.h"
#include "components/actor/core/actor_features.h"
#include "components/actor/public/mojom/actor_types.mojom.h"
#include "content/public/renderer/render_frame.h"
#include "third_party/blink/public/common/input/web_coalesced_input_event.h"
#include "third_party/blink/public/common/input/web_input_event.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "third_party/blink/public/platform/web_input_event_result.h"
#include "third_party/blink/public/web/web_document.h"
#include "third_party/blink/public/web/web_frame_widget.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_widget.h"
#include "ui/events/base_event_utils.h"
#include "ui/latency/latency_info.h"

namespace actor {

using ::blink::WebInputEvent;
using ::blink::WebMouseEvent;
using ::blink::WebWidget;

ClickDispatcher::ClickDispatcher(
    WebMouseEvent::Button button,
    int count,
    const ResolvedTarget& target,
    const ToolBase& tool,
    base::OnceCallback<void(mojom::ActionResultPtr)> on_complete,
    std::optional<base::UnguessableToken> window_open_action)
    : target_(target),
      tool_(tool),
      on_complete_(std::move(on_complete)),
      window_open_action_(window_open_action) {
  WebWidget* widget = target.GetWidget(*tool_);
  CHECK(widget);
  if (window_open_action_ && button == WebMouseEvent::Button::kLeft &&
      count == 1 && !target_.popup_handle) {
    const auto document = tool_->frame()->GetWebFrame()->GetDocument();
    if (!document.IsNull())
      window_open_document_ = document.Token();
  }
  if (base::FeatureList::IsEnabled(features::kGlicActorMoveBeforeClick)) {
    WebMouseEvent mouse_move(WebInputEvent::Type::kMouseMove,
                             WebInputEvent::kNoModifiers,
                             ui::EventTimeForNow());
    // No button for move
    mouse_move.button = WebMouseEvent::Button::kNoButton;
    mouse_move.SetPositionInWidget(target.widget_point);
    mouse_move.SetPositionInScreen(
        target.widget_point +
        gfx::Vector2dF(widget->ViewRect().OffsetFromOrigin()));

    // Mouse move is considered optional, so we don't check this result.
    base::WeakPtr<ClickDispatcher> weak_this = weak_ptr_factory_.GetWeakPtr();
    widget->HandleInputEvent(
        blink::WebCoalescedInputEvent(mouse_move, ui::LatencyInfo()));

    if (!weak_this) {
      return;
    }

    base::TimeDelta delay = features::kGlicActorMoveBeforeClickDelay.Get();
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(&ClickDispatcher::DoMouseDown,
                       weak_ptr_factory_.GetWeakPtr(), button, count, target),
        delay);
  } else {
    DoMouseDown(button, count, target);
  }
}

ClickDispatcher::~ClickDispatcher() = default;

void ClickDispatcher::Cancel() {
  weak_ptr_factory_.InvalidateWeakPtrs();
  on_complete_.Reset();

  if (mouse_up_event_) {
    // If the mouse is down during cancelation, lift the mouse back up.
    DoMouseUpImpl(/*attribute_window_open=*/false);
  }
}

void ClickDispatcher::DoMouseDown(WebMouseEvent::Button button,
                                  int count,
                                  const ResolvedTarget& target) {
  auto guarded_owner = weak_ptr_factory_.GetWeakPtr();
  auto refusal = tool_->ValidateBeforeMouseDown(target);
  if (!guarded_owner)
    return;
  if (refusal) {
    // Movement may already have produced hover effects, but mouse down/up have
    // not started. Preserve the existing release-on-cancel contract below.
    refusal->requires_page_stabilization =
        base::FeatureList::IsEnabled(features::kGlicActorMoveBeforeClick);
    Finish(std::move(refusal));
    return;
  }
  WebWidget* widget = target.GetWidget(*tool_);
  if (!widget) {
    Finish(MakeResult(mojom::ActionResultCode::kFrameWentAway,
                      /*requires_page_stabilization=*/true,
                      "No widget when dispatching mouse down"));
    return;
  }

  WebMouseEvent mouse_down(WebInputEvent::Type::kMouseDown,
                           WebInputEvent::kNoModifiers, ui::EventTimeForNow());
  mouse_down.button = button;
  mouse_down.click_count = count;
  mouse_down.SetPositionInWidget(target.widget_point);

  gfx::PointF screen_point =
      target.widget_point +
      gfx::Vector2dF(widget->ViewRect().OffsetFromOrigin());
  mouse_down.SetPositionInScreen(screen_point);
  mouse_down.UpdateEventModifiersToMatchButton();

  base::WeakPtr<ClickDispatcher> weak_this = weak_ptr_factory_.GetWeakPtr();
  const auto result =
      DispatchMouseEvent(*widget, mouse_down, /*attribute_window_open=*/true);

  if (!weak_this) {
    return;
  }

  if (result == blink::WebInputEventResult::kHandledSuppressed) {
    Finish(MakeResult(mojom::ActionResultCode::kClickSuppressed,
                      /*requires_page_stabilization=*/false));
    return;
  }

  mouse_up_event_ = mouse_down;
  mouse_up_event_->SetType(WebInputEvent::Type::kMouseUp);
  mouse_up_event_->UpdateEventModifiersToMatchButton();

  const base::TimeDelta delay = kActorClickDelayParam.Get();

  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&ClickDispatcher::DoMouseUp,
                     weak_ptr_factory_.GetWeakPtr()),
      delay);
}

void ClickDispatcher::DoMouseUp() {
  base::WeakPtr<ClickDispatcher> weak_this = weak_ptr_factory_.GetWeakPtr();
  DoMouseUpImpl(/*attribute_window_open=*/true);
  if (!weak_this) {
    return;
  }
  Finish(MakeOkResult());
}

void ClickDispatcher::DoMouseUpImpl(bool attribute_window_open) {
  WebWidget* widget = target_.GetWidget(*tool_);

  if (!widget) {
    Finish(MakeResult(mojom::ActionResultCode::kFrameWentAway,
                      /*requires_page_stabilization=*/true,
                      "No widget when dispatching mouse up"));
    return;
  }

  mouse_up_event_->SetTimeStamp(ui::EventTimeForNow());
  base::WeakPtr<ClickDispatcher> weak_this = weak_ptr_factory_.GetWeakPtr();
  const auto result = DispatchMouseEvent(*widget, *mouse_up_event_,
                                         attribute_window_open);

  if (!weak_this) {
    return;
  }

  mouse_up_event_.reset();
  if (result == blink::WebInputEventResult::kHandledSuppressed) {
    Finish(MakeResult(mojom::ActionResultCode::kClickSuppressed,
                      /*requires_page_stabilization=*/false));
    return;
  }
}

blink::WebInputEventResult ClickDispatcher::DispatchMouseEvent(
    WebWidget& widget,
    const WebMouseEvent& event,
    bool attribute_window_open) {
  blink::WebCoalescedInputEvent input(event, ui::LatencyInfo());
  if (window_open_document_) {
    auto* frame = tool_->frame()->GetWebFrame();
    auto* frame_widget = frame ? frame->FrameWidget() : nullptr;
    if (frame_widget == &widget) {
      // Cancellation still releases the pressed button. Mark that release
      // with an unregistered token so a resulting window request is denied,
      // even if the original action's token has not yet been retired.
      const auto action = attribute_window_open
                              ? *window_open_action_
                              : base::UnguessableToken::Create();
      return frame_widget->HandleInputEventWithWindowOpenAttribution(
          input, *window_open_document_, action);
    }
  }
  return widget.HandleInputEvent(input);
}

void ClickDispatcher::Finish(mojom::ActionResultPtr result) {
  if (!on_complete_) {
    return;
  }
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(std::move(on_complete_), std::move(result)));
  // This instance may now be deleted once the callback runs.
}

}  // namespace actor
