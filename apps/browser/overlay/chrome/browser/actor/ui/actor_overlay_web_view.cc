#include "content/public/browser/aegis_workpage_input.h"
// Copyright 2025 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/actor/ui/actor_overlay_web_view.h"

#include <algorithm>
#include <array>

#include "base/auto_reset.h"
#include "base/memory/ref_counted.h"
#include "base/scoped_observation.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/render_widget_host_observer.h"
#include "third_party/blink/public/common/input/web_gesture_event.h"
#include "third_party/blink/public/common/input/web_mouse_wheel_event.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/webui/webui_embedding_context.h"
#include "chrome/common/chrome_features.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/controls/webview/web_contents_set_background_color.h"
#include "ui/views/view_class_properties.h"

// The overlay and the work page are separate WebContents. Forward only a
// native unmodified wheel received by the visible overlay, never a DOM message.
class ActorOverlayWebView::WorkspaceWheel
    : public content::RenderWidgetHostObserver,
      public content::RenderWidgetHost::InputEventObserver {
 public:
  WorkspaceWheel(content::WebContents* overlay, tabs::TabInterface* tab)
      : overlay_(overlay->GetWeakPtr()), tab_(tab->GetWeakPtr()), target_(tab->GetContents()->GetWeakPtr()) {
    auto* host = overlay->GetPrimaryMainFrame()->GetRenderWidgetHost();
    lifetime_.Observe(host);
    events_.Observe(host);
  }

  void RenderWidgetHostDestroyed(content::RenderWidgetHost*) override {
    events_.Reset();
    lifetime_.Reset();
  }

  void OnInputEvent(const content::RenderWidgetHost& host,
                    const blink::WebInputEvent& event,
                    InputEventSource) override {
    if (event.GetType() != blink::WebInputEvent::Type::kMouseWheel ||
        (event.GetModifiers() & blink::WebInputEvent::kKeyModifiers) ||
        !overlay_ || !tab_ || !tab_->IsSelected() ||
        webui::GetTabInterface(overlay_.get()) != tab_.get() ||
        overlay_->GetVisibility() != content::Visibility::VISIBLE) {
      return;
    }
    if (!target_ || target_.get() != tab_->GetContents()) return;
    auto* from = overlay_->GetRenderWidgetHostView();
    auto* to = tab_->GetContents()->GetRenderWidgetHostView();
    if (!from || !to || from->GetRenderWidgetHost() != &host ||
        from->GetViewBounds() != to->GetViewBounds()) {
      return;
    }
    auto gate = forwarding;
    auto& state = gate->data;
    state.times[state.next++ % state.times.size()] = event.TimeStamp();
    base::AutoReset<bool> allow(&state.sending, true);
    to->GetRenderWidgetHost()->ForwardWheelEvent(
        static_cast<const blink::WebMouseWheelEvent&>(event));
  }

  // Keep the input suppression token even during a scroll. No key, click,
  // accessibility action or unrelated wheel can pass this audit.
  // Chromium's MouseWheelEventQueue dispatches scroll gestures after the
  // wheel ACK. They retain the original wheel timestamp, even when coalesced.
  struct Gate {
    bool Allows(const blink::WebInputEvent& event) const {
      if (content::workpage_input::Allowed(&event)) return true;
      using Type = blink::WebInputEvent::Type;
      const auto type = event.GetType();
      if (type == Type::kMouseWheel) return sending;
      if (type != Type::kGestureScrollBegin && type != Type::kGestureScrollUpdate &&
          type != Type::kGestureScrollEnd) return false;
      return !event.TimeStamp().is_null() &&
             static_cast<const blink::WebGestureEvent&>(event).SourceDevice() ==
                 blink::WebGestureDevice::kTouchpad &&
             std::ranges::contains(times, event.TimeStamp());
    }
    bool sending = false;
    size_t next = 0;
    std::array<base::TimeTicks, 32> times{};
  };
  scoped_refptr<base::RefCountedData<Gate>> forwarding =
      base::MakeRefCounted<base::RefCountedData<Gate>>();

 private:
  base::WeakPtr<content::WebContents> overlay_;
  base::WeakPtr<tabs::TabInterface> tab_;
  base::WeakPtr<content::WebContents> target_;
  base::ScopedObservation<content::RenderWidgetHost, content::RenderWidgetHostObserver>
      lifetime_{this};
  base::ScopedObservation<content::RenderWidgetHost, content::RenderWidgetHost::InputEventObserver>
      events_{this};
};

ActorOverlayWebView::ActorOverlayWebView(BrowserWindowInterface* browser)
    : browser_(browser) {
  // Required to create a new web contents if one doesn't exist.
  SetBrowserContext(browser->GetProfile());
  SetVisible(false);
  SetFocusBehavior(views::View::FocusBehavior::NEVER);
  GetViewAccessibility().SetIsIgnored(true);
}

ActorOverlayWebView::~ActorOverlayWebView() {
  CloseUI();
  SetWebContents(nullptr);
}

void ActorOverlayWebView::ShowUI(tabs::TabInterface* tab,
                                 base::OnceClosure callback) {
  CHECK(base::FeatureList::IsEnabled(features::kGlicActorUi));
  CHECK(features::kGlicActorUiOverlay.Get());
  if (!web_contents()) {
    // Creates a new web contents if one doesn't exist.
    LoadInitialURL(GURL(chrome::kChromeUIActorOverlayURL));
  }
  workspace_wheel_.reset();
  // Disable mouse, keyboard, and a11y input events to underlying tab
  // contents.
  scoped_ignore_input_events_ =
      tab->GetContents()->IgnoreInputEvents(std::nullopt);
  // Set the tab interface
  webui::SetTabInterface(web_contents(), tab);

  // Make the view background transparent so it can act as an overlay.
  web_contents()->SetPageBaseBackgroundColor(SK_ColorTRANSPARENT);
  content::RenderWidgetHostView* rwhv =
      web_contents()->GetRenderWidgetHostView();
  if (rwhv) {
    rwhv->SetBackgroundColor(SK_ColorTRANSPARENT);
  }

  SetVisible(true);
  web_contents()->WasShown();
  // If the WebUI is available, let it handle the callback. Otherwise, add the
  // callback to the list until the navigation commits.
  if (actor::ui::ActorOverlayUI* webui = GetWebUi()) {
    webui->SetHandlerInitializedCallback(std::move(callback));
  } else {
    pending_webui_init_callbacks_.push_back(std::move(callback));
  }
}

void ActorOverlayWebView::CloseUI() {
  workspace_wheel_.reset();
  if (web_contents()) {
    SetVisible(false);
    // Re-enable mouse, keyboard, and a11y input events to the underlying web
    // contents by resetting the ScopedIgnoreInputEvents object.
    scoped_ignore_input_events_.reset();
    // Clear the embedding tab context when the overlay closes.
    webui::SetTabInterface(web_contents(), nullptr);
    web_contents()->WasHidden();
  }
}

void ActorOverlayWebView::SetOverlayBackground(bool is_visible) {
  actor::ui::ActorOverlayUI* web_ui = GetWebUi();
  if (!web_ui) {
    return;
  }

  web_ui->SetOverlayBackground(is_visible);
}

void ActorOverlayWebView::SetBorderGlowVisibility(bool is_visible) {
  actor::ui::ActorOverlayUI* web_ui = GetWebUi();
  if (!web_ui) {
    return;
  }

  web_ui->SetBorderGlowVisibility(is_visible);
}
void ActorOverlayWebView::SetWorkspaceControlEpoch(const std::string& epoch,
                                                   bool allow_scroll) {
  workspace_wheel_.reset();
  auto* tab = web_contents() ? webui::GetTabInterface(web_contents()) : nullptr;
  if (allow_scroll && !epoch.empty() && tab && tab->GetContents() && GetVisible()) {
    workspace_wheel_ = std::make_unique<WorkspaceWheel>(web_contents(), tab);
    scoped_ignore_input_events_ = tab->GetContents()->IgnoreInputEvents(
        base::BindRepeating([](scoped_refptr<base::RefCountedData<WorkspaceWheel::Gate>> gate,
                               const blink::WebInputEvent& event) {
          return gate->data.Allows(event);
        }, workspace_wheel_->forwarding));
  }
  if (auto* ui = GetWebUi()) ui->SetWorkspaceControlEpoch(epoch);
}

void ActorOverlayWebView::MoveCursorTo(const gfx::Point& point,
                                       base::OnceClosure callback) {
  // Ensure the callback runs on any early return. We Release() ownership only
  // when passing the callback to an asynchronous operation.
  base::ScopedClosureRunner runner(std::move(callback));
  if (!base::FeatureList::IsEnabled(features::kGlicActorUiMagicCursor)) {
    return;
  }
  if (actor::ui::ActorOverlayUI* web_ui = GetWebUi()) {
    web_ui->MoveCursorTo(point, runner.Release());
  }
}

void ActorOverlayWebView::TriggerClickAnimation(base::OnceClosure callback) {
  // Ensure the callback runs on any early return. We Release() ownership only
  // when passing the callback to an asynchronous operation.
  base::ScopedClosureRunner runner(std::move(callback));
  if (!base::FeatureList::IsEnabled(features::kGlicActorUiMagicCursor)) {
    return;
  }
  if (actor::ui::ActorOverlayUI* web_ui = GetWebUi()) {
    web_ui->TriggerClickAnimation(runner.Release());
  }
}

void ActorOverlayWebView::SetCursorChip(const std::string& text) {
  if (actor::ui::ActorOverlayUI* web_ui = GetWebUi()) {
    web_ui->SetCursorChip(text);
  }
}

actor::ui::ActorOverlayUI* ActorOverlayWebView::GetWebUi() {
  if (!web_contents()) {
    return nullptr;
  }

  // Null when the current page has no WebUI, e.g. after a failed navigation.
  content::WebUI* web_ui = web_contents()->GetWebUI();
  if (!web_ui) {
    return nullptr;
  }
  return web_ui->GetController()->GetAs<actor::ui::ActorOverlayUI>();
}

void ActorOverlayWebView::PrimaryPageChanged(content::Page& page) {
  content::RenderWidgetHostView* rwhv =
      web_contents()->GetRenderWidgetHostView();
  if (rwhv) {
    rwhv->SetBackgroundColor(SK_ColorTRANSPARENT);
  }

  if (pending_webui_init_callbacks_.empty()) {
    return;
  }
  if (actor::ui::ActorOverlayUI* webui = GetWebUi()) {
    for (auto& callback : pending_webui_init_callbacks_) {
      webui->SetHandlerInitializedCallback(std::move(callback));
    }
  } else {
    // TODO(crbug.com/422539773): Handle when WebUI initialization fails, this
    // could happen if the navigation fails or renderer crashes. Running
    // callback to not block actuation.
    for (auto& callback : pending_webui_init_callbacks_) {
      std::move(callback).Run();
    }
  }
  pending_webui_init_callbacks_.clear();
}

BEGIN_METADATA(ActorOverlayWebView)
END_METADATA
