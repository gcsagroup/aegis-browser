// Copyright 2025 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/actor/ui/actor_ui_tab_controller.h"

#include "base/check_op.h"
#include "base/functional/bind.h"
#include "base/functional/concurrent_closures.h"
#include "base/task/single_thread_task_runner.h"
#include "chrome/browser/actor/actor_keyed_service.h"
#include "chrome/browser/actor/actor_task.h"
#include "chrome/browser/actor/ui/actor_border_view_controller.h"
#include "chrome/browser/actor/ui/actor_task_unload_handler.h"
#include "chrome/browser/actor/ui/actor_ui_metrics.h"
#include "chrome/browser/actor/ui/actor_ui_tab_controller_interface.h"
#include "chrome/browser/actor/ui/actor_ui_window_controller.h"
#include "chrome/browser/actor/ui/handoff_button_controller.h"
#include "chrome/browser/glic/public/glic_keyed_service.h"
#include "chrome/browser/glic/public/glic_keyed_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_features.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/common/chrome_features.h"
#include "components/constrained_window/constrained_window_views.h"
#include "components/actor/core/task_source_info.h"
#include "components/tabs/public/tab_interface.h"
#include "ui/base/unowned_user_data/scoped_unowned_user_data.h"
#include "ui/views/bubble/bubble_dialog_model_host.h"
#include "ui/views/widget/widget.h"

DEFINE_USER_DATA(actor::ui::ActorUiTabController);

namespace actor::ui {
using ::tabs::TabInterface;

void LogAndIgnoreCallbackError(const std::string_view source_name,
                               bool result) {
  if (!result) {
    LOG(DFATAL) << "Unexpected error in callback from " << source_name;
    RecordTabControllerError(ActorUiTabControllerError::kCallbackError);
  }
}

// static
ActorUiTabController* ActorUiTabController::From(tabs::TabInterface* tab) {
  if (!tab) {
    return nullptr;
  }
  return Get(tab->GetUnownedUserDataHost());
}

ActorUiTabController::ActorUiTabController(
    tabs::TabInterface& tab,
    ActorKeyedService* actor_keyed_service)
    : ActorUiTabControllerInterface(tab),
      tab_(tab),
      actor_keyed_service_(actor_keyed_service),
      update_scrim_background_debounce_timer_(
          FROM_HERE,
          features::kGlicActorUiDebounceTimer.Get(),
          base::BindRepeating(&ActorUiTabController::UpdateScrimBackground,
                              base::Unretained(this))),
      scoped_unowned_user_data_(tab.GetUnownedUserDataHost(), *this) {
  CHECK(base::FeatureList::IsEnabled(features::kGlicActorUi));
  CHECK(base::FeatureList::IsEnabled(features::kGlicActor));
  CHECK(actor_keyed_service_);
  RegisterTabSubscriptions();
}

ActorUiTabController::~ActorUiTabController() = default;

void ActorUiTabController::RegisterTabSubscriptions() {
  if (base::FeatureList::IsEnabled(
          features::kGlicHandoffButtonHideWhenModalUIShown)) {
    tab_subscriptions_.push_back(
        tab_->RegisterModalUIChanged(base::BindRepeating(
            &ActorUiTabController::OnModalUIChanged, base::Unretained(this))));
  }
}

void ActorUiTabController::OnUiTabStateChange(const UiTabState& ui_tab_state,
                                              UiResultCallback callback) {
  actor_ui_tab_state_ = ui_tab_state;
  const auto effective = EffectiveUiState(ui_tab_state);
  if (current_ui_tab_state_ == effective) {
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(std::move(callback), true));
    return;
  }
  if (!actor_keyed_service_->GetJournal().is_private()) {
    VLOG(4) << "Tab scoped UI components updated FROM -> TO:\n"
            << "ui_tab_state: " << current_ui_tab_state_ << " -> "
            << ui_tab_state << "\n";
  }

  current_ui_tab_state_ = effective;
  UpdateUi(std::move(callback));
}

UiTabState ActorUiTabController::EffectiveUiState(const UiTabState& actor_state) const {
  if (!aegis_workspace_control_) return actor_state;
  auto state = actor_state;
  const bool human = aegis_workspace_control_->phase == AegisWorkspaceControl::Phase::kHuman;
  state.actor_overlay.is_active = !human;
  state.actor_overlay.border_glow_visible = !human;
  state.handoff_button.is_active = aegis_workspace_control_->phase != AegisWorkspaceControl::Phase::kTaking;
  state.handoff_button.controller = human ? HandoffButtonState::ControlOwnership::kClient
                                        : HandoffButtonState::ControlOwnership::kActor;
  state.tab_indicator = TabIndicatorStatus::kNone;
  state.border_glow_visible = !human;
  return state;
}
void ActorUiTabController::SetAegisWorkspaceControl(std::optional<AegisWorkspaceControl> control) {
  aegis_workspace_control_ = std::move(control);
  current_ui_tab_state_ = EffectiveUiState(actor_ui_tab_state_);
  UpdateUi(base::DoNothing());
}
std::optional<AegisWorkspaceControl::Phase> ActorUiTabController::GetAegisWorkspaceControlPhase() const {
  return aegis_workspace_control_ ? std::make_optional(aegis_workspace_control_->phase) : std::nullopt;
}
std::string ActorUiTabController::GetAegisWorkspaceControlEpoch() const {
  return aegis_workspace_control_ ? aegis_workspace_control_->epoch : std::string();
}
void ActorUiTabController::TakeAegisWorkspaceControl(const std::string& epoch) {
  if (!aegis_workspace_control_ || aegis_workspace_control_->epoch != epoch ||
      aegis_workspace_control_->phase != AegisWorkspaceControl::Phase::kAssistant || !tab_->IsSelected()) return;
  auto change = aegis_workspace_control_->change;
  change.Run(false, epoch);
}

[[nodiscard]] base::ScopedClosureRunner
ActorUiTabController::RegisterActorOverlayBackgroundChange(
    ActorOverlayBackgroundChangeCallback callback) {
  // Crash if attempting to register a null callback, or if a callback is
  // already registered.
  CHECK(!callback.is_null());
  CHECK(actor_overlay_background_changed_callback_.is_null());
  actor_overlay_background_changed_callback_ = std::move(callback);
  return base::ScopedClosureRunner(base::BindOnce(
      &ActorUiTabController::UnregisterActorOverlayBackgroundChange,
      weak_factory_.GetWeakPtr()));
}

[[nodiscard]] base::ScopedClosureRunner
ActorUiTabController::RegisterActorOverlayStateChange(
    ActorOverlayStateChangeCallback callback) {
  // Crash if attempting to register a null callback, or if a callback is
  // already registered.
  CHECK(!callback.is_null());
  CHECK(on_actor_overlay_state_changed_callback_.is_null());
  on_actor_overlay_state_changed_callback_ = std::move(callback);
  return base::ScopedClosureRunner(
      base::BindOnce(&ActorUiTabController::UnregisterActorOverlayStateChange,
                     weak_factory_.GetWeakPtr()));
}

void ActorUiTabController::SetCursorChipText(const std::string& text) {
  if (cursor_chip_text_ == text) {
    return;
  }
  cursor_chip_text_ = text;
  if (cursor_chip_text_changed_callback_) {
    cursor_chip_text_changed_callback_.Run(cursor_chip_text_);
  }
}

std::string ActorUiTabController::GetCursorChipText() const {
  return cursor_chip_text_;
}

[[nodiscard]] base::ScopedClosureRunner
ActorUiTabController::RegisterCursorChipTextChange(
    CursorChipTextChangeCallback callback) {
  CHECK(!callback.is_null());
  CHECK(cursor_chip_text_changed_callback_.is_null());
  cursor_chip_text_changed_callback_ = std::move(callback);
  return base::ScopedClosureRunner(
      base::BindOnce(&ActorUiTabController::UnregisterCursorChipTextChange,
                     weak_factory_.GetWeakPtr()));
}

void ActorUiTabController::SetActorTabIndicatorVisibility(
    TabIndicatorStatus tab_indicator_status,
    base::OnceClosure callback) {
  // When GLIC isn't enabled, we never set the tab indicator.
  // TODO(crbug.com/461457730) remove GLIC dependency once the ACTOR_ACCESSING
  // alert migrates away from the GLIC_ACCESSING resources.
  if (tab_indicator_ != tab_indicator_status) {
    tab_indicator_ = tab_indicator_status;
    NotifyActorTabIndicatorStateChanged(tab_indicator_);
  }
  std::move(callback).Run();
}

void ActorUiTabController::OnViewBoundsChanged() {
  if (!aegis_workspace_control_ && !actor_keyed_service_->GetTaskFromTab(*tab_)) {
    return;
  }
  UpdateUi(base::BindOnce(&LogAndIgnoreCallbackError, "OnViewBoundsChanged"));
}

void ActorUiTabController::UpdateUi(UiResultCallback callback) {
  // TODO(crbug.com/447593256): Propagate errors when component update fails.
  // TODO(crbug.com/428216197): Only notify relevant UI components on change and
  // decouple visibility + state changes into 2 functions.
  // TODO(crbug.com/454339982): Use ConcurrentCallback for each UI component to
  // signal if their update was successful or not, rather than just signaling
  // that the update is complete.
  base::ConcurrentClosures concurrent_closures;
  // Actor Overlay
  if (features::kGlicActorUiOverlay.Get() &&
      on_actor_overlay_state_changed_callback_) {
    on_actor_overlay_state_changed_callback_.Run(
        ComputeActorOverlayVisibility(), current_ui_tab_state_.actor_overlay,
        concurrent_closures.CreateClosure());
  }
  // Handoff Button
  if (features::kGlicActorUiHandoffButton.Get() && handoff_button_controller_) {
    handoff_button_controller_->UpdateState(
        current_ui_tab_state_.handoff_button, ComputeHandoffButtonVisibility(),
        concurrent_closures.CreateClosure());
  }
  // Tab Indicator
  if (features::kGlicActorUiTabIndicator.Get()) {
    SetActorTabIndicatorVisibility(current_ui_tab_state_.tab_indicator,
                                   concurrent_closures.CreateClosure());
  }
  // Border Glow
  if (features::kGlicActorUiBorderGlow.Get()) {
    SetBorderGlowVisibility(concurrent_closures.CreateClosure());
  }
  // Once all UI components have been updated, we can run the final callback.
  std::move(concurrent_closures)
      .Done(callback ? base::BindOnce(std::move(callback), true)
                     : base::DoNothing());
}

void ActorUiTabController::OnWebContentsAttached() {
  UpdateUi(base::BindOnce(&LogAndIgnoreCallbackError, "OnWebContentsAttached"));
}

void ActorUiTabController::OnImmersiveModeChanged() {
  UpdateUi(
      base::BindOnce(&LogAndIgnoreCallbackError, "OnImmersiveModeChanged"));
}

void ActorUiTabController::SetBorderGlowVisibility(base::OnceClosure callback) {
  if (auto* controller =
          ActorBorderViewController::From(tab_->GetBrowserWindowInterface())) {
    controller->SetGlowEnabled(
        base::to_address(tab_),
        current_ui_tab_state_.border_glow_visible && tab_->IsSelected());
  }
  std::move(callback).Run();
}

bool ActorUiTabController::ComputeActorOverlayVisibility() {
  // Only visible when its state and the associated tab are both active.
  return current_ui_tab_state_.actor_overlay.is_active && tab_->IsSelected();
}

bool ActorUiTabController::ComputeHandoffButtonVisibility() {
  if (base::FeatureList::IsEnabled(
          features::kGlicHandoffButtonHideWhenModalUIShown) &&
      !tab_->CanShowModalUI()) {
    return false;
  }

  // TODO(crbug.com/436662421): Clean up this null check for
  // ActorUiWindowController. The GetImmersiveModeController call is done
  // on the BrowserView, which causes crashes in test scenarios where the
  // BrowserView is not properly created in test environments. To ensure a
  // BrowserView exists, we can check if ActorUiWindowController has been
  // created, since its creation relies on a valid BrowserView. Once those tests
  // are cleaned up, this null checks on the window controller can be removed.
  auto* window_controller =
      ActorUiWindowController::From(tab_->GetBrowserWindowInterface());
  if (!window_controller) {
    return false;
  }
  if (window_controller->IsImmersiveModeEnabled()) {
    if (!base::FeatureList::IsEnabled(
            features::kGlicHandoffButtonShowInImmersiveMode)) {
      return false;
    }
    // Still hide the button in the specific scenario where the toolbar is
    // revealed temporarily but not pinned.
    if (window_controller->IsToolbarRevealed() &&
        !window_controller->IsToolbarPinned()) {
      return false;
    }
  }
  if (base::FeatureList::IsEnabled(
          features::kGlicHandoffButtonHideWhenOmniboxPopupOpened) &&
      window_controller->IsAnyOmniboxPopupOpened()) {
    return false;
  }

  // Only visible when its state is active and the associated tab is selected.
  return tab_->IsSelected() && current_ui_tab_state_.handoff_button.is_active;
}

void ActorUiTabController::SetActorTaskPaused() {
  if (aegis_workspace_control_) {
    TakeAegisWorkspaceControl(aegis_workspace_control_->epoch);
    return;
  }
  if (auto* task = actor_keyed_service_->GetTaskFromTab(*tab_)) {
    task->Pause(/*from_actor=*/false);
  } else {
    VLOG(1) << "There is no active task acting on this tab.";
  }
}

void ActorUiTabController::SetActorTaskResume() {
  if (aegis_workspace_control_) {
    if (aegis_workspace_control_->phase == AegisWorkspaceControl::Phase::kHuman && tab_->IsSelected()) {
      auto change = aegis_workspace_control_->change;
      const auto epoch = aegis_workspace_control_->epoch;
      change.Run(true, epoch);
    }
    return;
  }
  if (auto* task = actor_keyed_service_->GetTaskFromTab(*tab_)) {
    task->Resume();
  } else {
    VLOG(1) << "There is no active task acting on this tab.";
  }
}

void ActorUiTabController::OpenTaskUi() {
  BrowserWindowInterface* browser = tab_->GetBrowserWindowInterface();
  ActorTask* task = actor_keyed_service_->GetTaskFromTab(*tab_);
  if (!browser || !task) {
    return;
  }
  if (task->source_info().type == TaskSourceInfo::Client::kAegis) {
    // The Aegis side panel is already the owning task UI. Pausing is enough;
    // opening Glic here would route the task into the wrong client and can
    // trip Glic's availability checks.
    return;
  }
  auto* glic_service =
      glic::GlicKeyedServiceFactory::GetGlicKeyedService(browser->GetProfile());
  if (glic_service) {
    glic_service->ToggleUI(browser, /*prevent_close=*/true,
                           glic::mojom::InvocationSource::kHandoffButton);
  }
}

// TODO(crbug.com/447624564): After migrating the Handoff button off the TDM
// and onto contents container, investigate removing debouncing on the tab
// controller side and handle it on the ui component side.
void ActorUiTabController::UpdateScrimBackground() {
  bool should_show_scrim_background =
      is_overlay_hovered_ || (handoff_button_controller_ &&
                              (handoff_button_controller_->IsHovering() ||
                               handoff_button_controller_->IsFocused()));
  if (should_show_scrim_background_ == should_show_scrim_background) {
    return;
  }
  should_show_scrim_background_ = should_show_scrim_background;
  // TODO(chrstne): Move this notify to UpdateUI + consolidate visibility &
  // background into 1 struct.
  if (features::kGlicActorUiOverlay.Get() &&
      actor_overlay_background_changed_callback_) {
    actor_overlay_background_changed_callback_.Run(
        should_show_scrim_background_);
  }
}

void ActorUiTabController::OnWindowOmniboxPopupVisibilityChanged() {
  UpdateUi(base::BindOnce(&LogAndIgnoreCallbackError,
                          "OnWindowOmniboxPopupVisibilityChanged"));
}

void ActorUiTabController::OnModalUIChanged(tabs::TabInterface* tab) {
  CHECK_EQ(tab, base::to_address(tab_), base::NotFatalUntil::M161);
  UpdateUi(base::BindOnce(&LogAndIgnoreCallbackError, "OnModalUIChanged"));
}

void ActorUiTabController::OnOverlayHoverStatusChanged(bool is_hovering) {
  is_overlay_hovered_ = is_hovering;
  update_scrim_background_debounce_timer_.Reset();
}

void ActorUiTabController::OnHandoffButtonHoverStatusChanged() {
  update_scrim_background_debounce_timer_.Reset();
}

void ActorUiTabController::UnregisterActorOverlayStateChange() {
  on_actor_overlay_state_changed_callback_.Reset();
}

void ActorUiTabController::UnregisterActorOverlayBackgroundChange() {
  actor_overlay_background_changed_callback_.Reset();
}

void ActorUiTabController::UnregisterCursorChipTextChange() {
  cursor_chip_text_changed_callback_.Reset();
}

void ActorUiTabController::UnregisterHandoffButtonController() {
  handoff_button_controller_ = nullptr;
}

void ActorUiTabController::OnHandoffButtonFocusStatusChanged() {
  update_scrim_background_debounce_timer_.Reset();
}

[[nodiscard]] base::ScopedClosureRunner
ActorUiTabController::RegisterHandoffButtonController(
    HandoffButtonController* controller) {
  handoff_button_controller_ = controller;
  return base::ScopedClosureRunner(
      base::BindOnce(&ActorUiTabController::UnregisterHandoffButtonController,
                     weak_factory_.GetWeakPtr()));
}

base::WeakPtr<ActorUiTabControllerInterface>
ActorUiTabController::GetWeakPtr() {
  return weak_factory_.GetWeakPtr();
}

UiTabState ActorUiTabController::GetCurrentUiTabState() const {
  return current_ui_tab_state_;
}

bool ActorUiTabController::MaybeDeferNavigation(
    tabs::TabInterface* tab,
    const GURL& url,
    ActorNavigationThrottle::Delegate::NavigationConfirmedCallback callback) {
  CHECK(!tab || tab == &*tab_);
  content::WebContents* contents = tab_->GetContents();
  if (!ActorTaskTabCloseConfirmDialog::ShouldShow(contents)) {
    return false;
  }

  // A newer navigation supersedes the pending one. This frees the tab-modal
  // slot for the dialog created below.
  CancelNavigationConfirmation(tab);

  // The task is left running here. If the user accepts, the throttle stops it
  // with `kUserNavigatedAway`.
  std::unique_ptr<views::BubbleDialogModelHost> delegate =
      ActorTaskTabCloseConfirmDialog::CreateDelegate(contents,
                                                     std::move(callback));
  if (!delegate) {
    return false;
  }
  active_navigation_confirm_widget_ =
      constrained_window::ShowWebModalDialogViews(delegate.release(), contents)
          ->GetWeakPtr();
  return true;
}

#if !BUILDFLAG(IS_ANDROID)
void ActorUiTabController::CancelNavigationConfirmation(
    tabs::TabInterface* tab) {
  CHECK(!tab || tab == &*tab_);
  // Closing synchronously releases the old dialog's tab-modal slot and rejects
  // its navigation if that navigation's throttle still exists; the navigation
  // may already have been superseded.
  if (active_navigation_confirm_widget_) {
    active_navigation_confirm_widget_->CloseNow();
  }
}

views::Widget*
ActorUiTabController::GetActiveNavigationConfirmDialogWidgetForTesting() const {
  return active_navigation_confirm_widget_.get();
}
#endif

}  // namespace actor::ui
