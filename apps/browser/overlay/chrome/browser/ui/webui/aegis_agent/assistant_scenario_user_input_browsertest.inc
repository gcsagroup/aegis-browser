// Copyright 2026 GCSA
// Test-only user gestures for MANUAL_ScenarioDriver. These do not create a
// product capability, select a model action, or bypass the actual overlay.
struct ScenarioInputTarget {
  base::WeakPtr<BrowserWindowInterface> window;
  base::WeakPtr<tabs::TabInterface> tab;
  base::WeakPtr<content::WebContents> contents;
  content::WeakDocumentPtr document;
  GURL url;
  std::string tab_id;

  bool SameDocument() const {
    auto* frame = document.AsRenderFrameHostIfValid();
    return contents && frame && frame->IsActive() &&
        frame->IsRenderFrameLive() && !frame->IsErrorDocument() &&
        contents->GetPrimaryMainFrame() == frame;
  }
  bool SameTabContents(BrowserWindowInterface* browser, bool selected) const {
    return window && window.get() == browser && tab && contents &&
        contents->GetBrowserContext() == browser->GetProfile() &&
        browser->tab_strip_model()->GetIndexOfWebContents(contents.get()) >= 0 &&
        tab->GetContents() == contents.get() &&
        (!selected || (browser->GetActiveTabInterface() == tab.get() &&
                       contents->GetVisibility() == content::Visibility::VISIBLE));
  }
  bool Current(BrowserWindowInterface* browser, bool selected) const {
    return SameTabContents(browser, selected) && SameDocument() &&
        contents->GetVisibleURL() == url;
  }
};

// Unlike EvalJs, a timed-out renderer cannot keep an inner wait loop alive.
// Late callbacks only hold this closed result, never stack references.
std::optional<base::Value> ScenarioReadScript(content::WeakDocumentPtr document,
                                            const std::string& script,
                                            base::TimeTicks deadline,
                                            base::DictValue* diagnostic = nullptr,
                                            base::TimeDelta maximum_read_wait = base::Milliseconds(500)) {
  const auto read_started = base::TimeTicks::Now();
  auto* frame = document.AsRenderFrameHostIfValid();
  const auto budget = std::min(deadline - base::TimeTicks::Now(), maximum_read_wait);
  if (diagnostic) {
    diagnostic->Set("hasFrame", !!frame);
    diagnostic->Set("singleBudgetMs", budget.InMillisecondsF());
    diagnostic->Set("wholeRemainingMsAtStart", (deadline - read_started).InMillisecondsF());
  }
  if (!frame || budget <= base::TimeDelta()) return std::nullopt;
  struct Result {
    bool closed = false;
    bool diagnostic = false, callback_seen = false;
    base::Value::Type callback_type = base::Value::Type::NONE;
    std::optional<bool> callback_boolean;
    base::TimeTicks deadline;
    std::optional<base::Value> value;
  };
  auto result = std::make_shared<Result>();
  result->deadline = base::TimeTicks::Now() + budget;
  result->diagnostic = diagnostic != nullptr;
  if (diagnostic) diagnostic->Set("queuedWallMs", static_cast<double>(base::Time::Now().InMillisecondsSinceUnixEpoch()));
  frame->ExecuteJavaScriptForTests(base::UTF8ToUTF16(script), base::BindOnce(
      [](std::shared_ptr<Result> result, base::Value value) {
        const auto received = base::TimeTicks::Now();
        if (result->diagnostic) {
          result->callback_seen = true; result->callback_type = value.type();
          if (value.is_bool()) result->callback_boolean = value.GetBool();
        }
        if (!result->closed && received < result->deadline)
          result->value = std::move(value);
      }, result), content::ISOLATED_WORLD_ID_GLOBAL);
  // This read also runs inside the wheel/controller wait. Its renderer reply
  // and deadline are application tasks; a default nested loop suppresses both.
  base::RunLoop loop(base::RunLoop::Type::kNestableTasksAllowed);
  base::RepeatingTimer poll;
  base::OneShotTimer limit;
  poll.Start(FROM_HERE, base::Milliseconds(10), base::BindLambdaForTesting([&] {
    if (result->value || !document.AsRenderFrameHostIfValid()) loop.Quit();
  }));
  limit.Start(FROM_HERE, budget, loop.QuitClosure());
  loop.Run();
  result->closed = true;
  const auto read_finished = base::TimeTicks::Now();
  const bool read_expired = read_finished >= result->deadline;
  const auto finished_wall_ms = diagnostic ? base::Time::Now().InMillisecondsSinceUnixEpoch() : 0;
  // Copy synchronously before returning. The asynchronous callback owns only
  // Result; it never captures this caller's diagnostic pointer or stack.
  if (diagnostic) {
    diagnostic->Set("callbackSeenBeforeReturn", result->callback_seen);
    diagnostic->Set("callbackTypeBeforeReturn", result->callback_seen ? base::Value::GetTypeName(result->callback_type) : "unobserved");
    diagnostic->Set("valueAvailable", result->value.has_value());
    diagnostic->Set("elapsedMs", (read_finished - read_started).InMillisecondsF());
    diagnostic->Set("singleDeadlineExpired", read_expired);
    diagnostic->Set("wholeDeadlineExpired", read_finished >= deadline);
    diagnostic->Set("returnedWallMs", static_cast<double>(finished_wall_ms));
    if (result->callback_boolean) diagnostic->Set("callbackBooleanBeforeReturn", *result->callback_boolean);
  }
  if (read_expired) return std::nullopt;
  return std::move(result->value);
}

base::DictValue ScenarioActorState(tabs::TabInterface* tab) {
  auto state = base::DictValue().Set("present", false);
  auto* service = tab && tab->GetContents() ? actor::ActorKeyedService::Get(
      Profile::FromBrowserContext(tab->GetContents()->GetBrowserContext())) : nullptr;
  auto* task = service ? service->GetTaskFromTab(*tab) : nullptr;
  if (task) {
    state.Set("present", true);
    state.Set("id", base::NumberToString(task->id().value()));
    state.Set("state", static_cast<int>(task->GetState()));
    state.Set("acting", task->GetState() == actor::ActorTask::State::kActing);
    state.Set("userControlled", task->IsUnderUserControl());
    state.Set("actorControlled", task->IsUnderActorControl());
    state.Set("completed", task->IsCompleted());
  }
  return state;
}

base::DictValue ScenarioClickTakeover(BrowserWindowInterface* browser,
                                    const ScenarioInputTarget& target,
                                    const base::DictValue& command,
                                    base::DictValue ack) {
  const auto* epoch = command.FindString("controlEpoch");
  const auto* actor_id = command.FindString("actorTaskId");
  if (!epoch || epoch->empty() || epoch->size() > 128 || !actor_id ||
      actor_id->empty() || actor_id->size() > 32) return ack;
  auto actor_state = ScenarioActorState(target.tab.get());
  ack.Set("actorBefore", actor_state.Clone());
  if (!actor_state.FindBool("present").value_or(false) ||
      !actor_state.FindBool("actorControlled").value_or(false) ||
      actor_state.FindBool("completed").value_or(true)) {
    ack.Set("status", "no-live-actor"); return ack;
  }
  const auto current_control = [&] {
    if (!target.Current(browser, true)) return false;
    auto* ui = actor::ui::ActorUiTabControllerInterface::From(target.tab.get());
    const auto state = ScenarioActorState(target.tab.get());
    return ui && ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kAssistant &&
        ui->GetAegisWorkspaceControlEpoch() == *epoch &&
        state.FindString("id") && *state.FindString("id") == *actor_id &&
        state.FindBool("actorControlled").value_or(false) &&
        !state.FindBool("completed").value_or(true) &&
        target.contents->ShouldIgnoreInputEventsForTesting();
  };
  if (!current_control()) {
    ack.Set("status", "control-or-target-changed"); return ack;
  }
  const auto deadline_at = base::TimeTicks::Now() + base::Seconds(3);
  base::WeakPtr<content::WebContents> overlay;
  content::WeakDocumentPtr overlay_document;
  bool overlay_captured = false;
  struct VisualResult { bool closed = false; std::optional<bool> submitted; };
  auto visual = std::make_shared<VisualResult>();
  bool requested_frame = false;
  bool ready = false;
  bool sampling = false;
  base::RunLoop loop(base::RunLoop::Type::kNestableTasksAllowed);
  base::RepeatingTimer poll;
  base::OneShotTimer limit;
  const auto overlay_current = [&] {
    return overlay && overlay->GetBrowserContext() == browser->GetProfile() &&
        webui::GetTabInterface(overlay.get()) == target.tab.get() &&
        overlay->GetVisibility() == content::Visibility::VISIBLE &&
        overlay->GetPrimaryMainFrame() == overlay_document.AsRenderFrameHostIfValid() &&
        overlay_document.AsRenderFrameHostIfValid() &&
        overlay_document.AsRenderFrameHostIfValid()->IsRenderFrameLive();
  };
  poll.Start(FROM_HERE, base::Milliseconds(20), base::BindLambdaForTesting([&] {
    if (sampling) return;
    base::AutoReset<bool> sample(&sampling, true);
    if (!current_control() || base::TimeTicks::Now() >= deadline_at) { loop.Quit(); return; }
    if (!overlay) {
      if (overlay_captured) { loop.Quit(); return; }
      for (auto* candidate : content::GetAllWebContents()) {
        if (candidate->GetBrowserContext() == browser->GetProfile() &&
            candidate->GetLastCommittedURL().host() == "actor-overlay" &&
            webui::GetTabInterface(candidate) == target.tab.get() &&
            candidate->GetVisibility() == content::Visibility::VISIBLE) {
          overlay = candidate->GetWeakPtr();
          overlay_document = candidate->GetPrimaryMainFrame()->GetWeakDocumentPtr();
          overlay_captured = true;
          break;
        }
      }
      if (!overlay) return;
    }
    if (!overlay_current()) { loop.Quit(); return; }
    // Fixed renderer contract, not externally supplied JS. The complete
    // gesture must land inside both the actual app and current viewport.
    const auto layout = ScenarioReadScript(overlay_document, content::JsReplace(R"JS(
      (()=>{const a=document.querySelector('actor-overlay-app'),r=a?.getBoundingClientRect();
      return a?.workspaceControlEpoch_===$1 && r.left<=25 && r.top<=25 &&
        r.right>25 && r.bottom>25 && innerWidth>25 && innerHeight>25;})()
    )JS", *epoch), deadline_at);
    if (!layout || !layout->is_bool() || !layout->GetBool()) return;
    if (!current_control() || !overlay_current() || base::TimeTicks::Now() >= deadline_at) {
      loop.Quit(); return;
    }
    if (!requested_frame) {
      requested_frame = true;
      overlay_document.AsRenderFrameHostIfValid()->InsertVisualStateCallback(base::BindOnce(
          [](std::shared_ptr<VisualResult> result, bool submitted) {
            if (!result->closed) result->submitted = submitted;
          }, visual));
    }
    if (visual->submitted.has_value()) {
      ready = *visual->submitted && current_control() && overlay_current() &&
          base::TimeTicks::Now() < deadline_at;
      loop.Quit();
    }
  }));
  limit.Start(FROM_HERE, base::Seconds(3), loop.QuitClosure());
  loop.Run();
  poll.Stop(); limit.Stop(); visual->closed = true;
  ack.Set("overlayFrameSubmitted", visual->submitted.value_or(false));
  if (!ready || !current_control() || !overlay_current()) {
    ack.Set("status", "overlay-or-control-not-ready"); return ack;
  }
  ack.Set("accepted", true);
  ack.Set("controlEpochBefore", *epoch);
  // Same complete event route as the existing physical-overlay regression:
  // renderer click -> Mojo -> Native. Never call TakeAegisWorkspaceControl
  // here or retry an unknown click. The separate state read proves human.
  content::SimulateMouseClickAt(overlay.get(), 0, blink::WebMouseEvent::Button::kLeft, gfx::Point(25, 25));
  ack.Set("dispatched", true);
  ack.Set("settled", target.Current(browser, true));
  ack.Set("status", "takeover-click-dispatched");
  ack.Set("actorAfterDispatch", ScenarioActorState(target.tab.get()));
  return ack;
}

base::DictValue ScenarioNavigateUserPage(BrowserWindowInterface* browser,
                                       const ScenarioInputTarget& target,
                                       const GURL& destination,
                                       base::DictValue ack) {
  // Browser-initiated fixture navigation, not a model tool or simulated
  // omnibox keystrokes. Keep the existing selected tab; never activate it here.
  const auto started = base::TimeTicks::Now();
  const auto deadline_at = started + base::Seconds(8);
  RecoveryNavigationProbe probe(target.contents.get(),
      base::BindRepeating([](content::NavigationHandle*) {}));
  content::NavigationController::LoadURLParams params(destination);
  params.transition_type = ui::PAGE_TRANSITION_TYPED;
  params.has_user_gesture = true;
  auto handle = target.contents->GetController().LoadURLWithParams(params);
  ack.Set("dispatched", true);
  ack.Set("requestedURL", destination.spec());
  ack.Set("completionScope", "primary-navigation-finish");
  const int64_t navigation_id = handle ? handle->GetNavigationId() : 0;
  ack.Set("navigationId", base::NumberToString(navigation_id));
  bool expired = false;
  bool matched = false;
  if (navigation_id) {
    base::RunLoop loop(base::RunLoop::Type::kNestableTasksAllowed);
    base::RepeatingTimer poll;
    base::OneShotTimer deadline;
    poll.Start(FROM_HERE, base::Milliseconds(20), base::BindLambdaForTesting([&] {
      if (!target.SameTabContents(browser, true)) { loop.Quit(); return; }
      if (probe.finish() && probe.finish()->id == navigation_id) {
        matched = true;
        loop.Quit();
      }
    }));
    deadline.Start(FROM_HERE, std::max(base::TimeDelta(), deadline_at - base::TimeTicks::Now()),
        base::BindLambdaForTesting([&] { expired = true; loop.Quit(); }));
    loop.Run();
  }
  expired |= base::TimeTicks::Now() >= deadline_at;
  const bool same_tab = target.SameTabContents(browser, true);
  const auto& finish = probe.finish();
  matched = matched && finish && finish->id == navigation_id;
  const bool committed = matched && finish->committed;
  const bool error_page = matched && finish->error_page;
  ack.Set("navigationFinished", matched);
  ack.Set("navigationCommitted", committed);
  ack.Set("navigationErrorPage", error_page);
  ack.Set("sameSelectedTabContents", same_tab);
  // BFCache may retain the old WeakDocumentPtr; only primary-currentness is
  // relevant here. A new Native capture supplies the new document's identity.
  ack.Set("oldMainDocumentCurrent", target.SameDocument());
  ack.Set("oldDocumentStillExists", !!target.document.AsRenderFrameHostIfValid());
  ack.Set("settled", matched && !expired && same_tab);
  ack.Set("elapsedMs", static_cast<double>((base::TimeTicks::Now() - started).InMilliseconds()));
  if (target.contents) {
    ack.Set("visibleURL", target.contents->GetVisibleURL().spec());
    ack.Set("committedURL", target.contents->GetLastCommittedURL().spec());
    ack.Set("pageLoading", target.contents->IsLoading());
  }
  ack.Set("status", !same_tab ? "target-changed" : !matched || expired
      ? "navigation-unconfirmed" : !committed || error_page
      ? "navigation-failed" : "navigation-committed");
  return ack;
}

base::DictValue ScenarioUserInput(
    BrowserWindowInterface* browser, const base::DictValue& command,
    const std::map<std::string, ScenarioInputTarget>& targets,
    const std::set<std::string>& navigation_hosts = {}) {
  auto ack = base::DictValue().Set("accepted", false).Set("dispatched", false)
      .Set("settled", false).Set("status", "invalid-command");
  const auto* nonce = command.FindString("nonce");
  const auto* proof = command.FindString("observationNonce");
  const auto* target_id = command.FindString("targetId");
  const auto* operation = command.FindString("operation");
  if (!nonce || nonce->empty() || nonce->size() > 128 || !proof || !target_id ||
      !operation || (*operation != "select" && *operation != "hover" &&
                     *operation != "wheel-down" && *operation != "navigate" &&
                     *operation != "click-takeover" && *operation != "new-tab" &&
                     *operation != "close-tab" && *operation != "quote-heading")) return ack;
  ack.Set("nonce", *nonce);
  ack.Set("observationNonce", *proof);
  ack.Set("operation", *operation);
  const auto found = targets.find(*proof);
  if (found == targets.end() || found->second.tab_id != *target_id) {
    ack.Set("status", "unknown-target-proof");
    return ack;
  }
  // Copy weak identities: nested UI loops may admit a later observation, but
  // cannot retarget the gesture in progress to that observation's document.
  const auto target = found->second;
  ack.Set("targetId", target.tab_id);
  ack.Set("urlBefore", target.url.spec());
  if (!target.Current(browser, *operation != "select")) {
    ack.Set("status", "stale-or-inactive-target");
    return ack;
  }
  if (*operation == "click-takeover")
    return ScenarioClickTakeover(browser, target, command, std::move(ack));
  if (*operation == "quote-heading") {
    // Fixed test-only substitute for selecting this page's heading and using
    // the context menu. No supplied script, selector, text or permission.
    if (!std::ranges::all_of(command, [](const auto& item) {
          return item.first == "nonce" || item.first == "operation" ||
                 item.first == "observationNonce" || item.first == "targetId";
        }) || !AssistantSelectionIntents::CanCapture(target.window, target.document)) {
      ack.Set("status", "quote-unavailable"); return ack;
    }
    const auto selected = content::EvalJs(target.contents.get(), R"JS((() => {
      const heading = document.querySelector('h1');
      if (!heading || heading.isContentEditable || !heading.getClientRects().length ||
          heading.closest('input,textarea,select,button,form,[contenteditable]')) return '';
      const range = document.createRange(); range.selectNodeContents(heading);
      const text = range.toString();
      if (!text.trim() || text.length > 8000) return '';
      const selection = window.getSelection();
      if (!selection) return '';
      selection.removeAllRanges(); selection.addRange(range);
      return selection.toString();
    })())JS");
    if (!selected.is_string() || selected.ExtractString().empty() ||
        !target.Current(browser, true) ||
        !AssistantSelectionIntents::CanCapture(target.window, target.document)) {
      ack.Set("status", "quote-source-changed-or-empty"); return ack;
    }
    const auto text = base::UTF8ToUTF16(selected.ExtractString());
    if (text.size() > 8000) { ack.Set("status", "quote-too-large"); return ack; }
    const bool captured = AssistantSelectionIntents::Capture(target.window, target.document,
        text, base::BindOnce([](base::WeakPtr<BrowserWindowInterface> window) {
          if (window) aegis::agent::ShowAegisAgentSidePanel(window.get());
        }, target.window));
    ack.Set("accepted", captured); ack.Set("dispatched", captured);
    // Capture is asynchronous. The real sidebar must later show the quote;
    // dispatch alone is not evidence that it arrived or was sent.
    ack.Set("status", captured ? "quote-capture-requested" : "quote-refused");
    ack.Set("selectedText", selected.ExtractString());
    return ack;
  }
  if (*operation == "navigate" || *operation == "new-tab") {
    const auto* url = command.FindString("url");
    const GURL destination(url ? *url : "");
    if (!url || url->size() > 512 || !destination.is_valid() || !destination.SchemeIsHTTPOrHTTPS() ||
        destination.has_username() || destination.has_password() ||
        !navigation_hosts.contains(std::string(destination.host()))) {
      ack.Set("status", "navigation-url-not-allowed");
      return ack;
    }
    ack.Set("accepted", true);
    if (*operation == "new-tab") {
      // The real user command freezes creation/window consent before insertion.
      // AddAndReturnTabAt alone is a lower-level insertion, not that gesture.
      auto* created = &chrome::NewTab(browser, NewTabTypes::kNewTabCommand);
      ack.Set("dispatched", true);
      auto* tab = tabs::TabInterface::GetFromContents(created);
      const auto created_tab = tab->GetWeakPtr();
      ack.Set("createdTabId", "tab-" + base::NumberToString(tab->GetHandle().raw_value()));
      created->GetController().LoadURL(destination, content::Referrer(),
                                       ui::PAGE_TRANSITION_TYPED, std::string());
      ack.Set("navigationRequested", true);
      ack.Set("sourceStillPresent", target.SameTabContents(browser, false));
      ack.Set("settled", created_tab && browser->GetActiveTabInterface() == created_tab.get());
      // Creation/selection facts do not claim that the destination has loaded.
      ack.Set("status", "tab-created");
      return ack;
    }
    return ScenarioNavigateUserPage(browser, target, destination, std::move(ack));
  }
  if (*operation == "close-tab") {
    auto* model = browser->tab_strip_model();
    if (model->count() <= 1) { ack.Set("status", "last-tab-kept"); return ack; }
    ack.Set("accepted", true);
    model->CloseWebContentsAt(model->GetIndexOfWebContents(target.contents.get()),
                             TabCloseTypes::CLOSE_NONE);
    ack.Set("dispatched", true);
    const bool closed = !target.contents ||
        model->GetIndexOfWebContents(target.contents.get()) < 0;
    ack.Set("settled", closed);
    ack.Set("status", closed ? "tab-closed" : "close-requested");
    return ack;
  }
  ack.Set("accepted", true);
  if (*operation == "select") {
    browser->tab_strip_model()->ActivateTabAt(
        browser->tab_strip_model()->GetIndexOfWebContents(target.contents.get()));
    ack.Set("dispatched", true);
    ack.Set("settled", target.Current(browser, true));
    ack.Set("status", target.Current(browser, true) ? "selected" : "target-changed");
    return ack;
  }
  auto* view = target.contents->GetRenderWidgetHostView();
  const auto bounds = view ? view->GetViewBounds() : gfx::Rect();
  if (bounds.width() < 80 || bounds.height() < 80) {
    ack.Set("status", "viewport-unavailable");
    return ack;
  }
  ack.Set("viewX", bounds.x());
  ack.Set("viewY", bounds.y());
  ack.Set("viewWidth", bounds.width());
  ack.Set("viewHeight", bounds.height());
  ui::test::EventGenerator pointer(
      browser->GetWindow()->GetNativeWindow()->GetRootWindow());
  pointer.MoveMouseTo(bounds.CenterPoint());
  const auto still_current = [&] {
    return target.Current(browser, true) && target.contents->GetRenderWidgetHostView() &&
        target.contents->GetRenderWidgetHostView()->GetViewBounds() == bounds;
  };
  if (!still_current()) {
    ack.Set("status", "target-changed");
    return ack;
  }
  if (*operation == "hover") {
    pointer.MoveMouseTo(bounds.CenterPoint() + gfx::Vector2d(12, 0));
    ack.Set("dispatched", true);
    ack.Set("settled", still_current());
    ack.Set("status", still_current() ? "hovered" : "target-changed");
    return ack;
  }

  // Observe scrollend before dispatch. Renderer ACK, a first nonzero frame or
  // a short stable offset alone cannot prove that smooth scrolling ended.
  const auto deadline_at = base::TimeTicks::Now() + base::Seconds(3);
  const auto observer_key = "__aegis_test_wheel_" + base::UnguessableToken::Create().ToString();
  base::DictValue setup_read;
  const auto listener = ScenarioReadScript(target.document,
      content::JsReplace(R"JS(
        (() => {
          const state = {ended: false, before: scrollY};
          const ended = event => {
            if (event.isTrusted && event.target === document) state.ended = true;
          };
          document.addEventListener('scrollend', ended);
          Object.defineProperty(globalThis, $1, {configurable: true, value: {
            state, dispose: () => document.removeEventListener('scrollend', ended)
          }});
          return true;
        })()
      )JS", observer_key), deadline_at, &setup_read, base::Seconds(3));
  auto* setup_view = target.contents ? target.contents->GetRenderWidgetHostView() : nullptr;
  const auto setup_bounds = setup_view ? setup_view->GetViewBounds() : gfx::Rect();
  setup_read.Set("sameDocumentAtReturn", target.SameDocument());
  setup_read.Set("sameSelectedTabAtReturn", target.SameTabContents(browser, true));
  setup_read.Set("sameURLAtReturn", target.contents && target.contents->GetVisibleURL() == target.url);
  setup_read.Set("sameViewportAtReturn", setup_view && setup_bounds == bounds);
  setup_read.Set("loadingAtReturn", target.contents && target.contents->IsLoading());
  setup_read.Set("viewportAtReturn", base::ListValue().Append(setup_bounds.x()).Append(setup_bounds.y()).Append(setup_bounds.width()).Append(setup_bounds.height()));
  ack.Set("setupRead", std::move(setup_read));
  base::ScopedClosureRunner remove_observer(base::BindLambdaForTesting([&] {
    // Same-document hash/pushState changes must not leak the listener. This
    // cleanup is queued after registration, including a late registration.
    if (target.SameDocument())
      target.document.AsRenderFrameHostIfValid()->ExecuteJavaScriptForTests(
          base::UTF8ToUTF16(content::JsReplace(
              "globalThis[$1]?.dispose(); delete globalThis[$1];", observer_key)),
          base::NullCallback(), content::ISOLATED_WORLD_ID_GLOBAL);
  }));
  if (!listener || !listener->is_bool() || !listener->GetBool() ||
      base::TimeTicks::Now() >= deadline_at || !still_current()) {
    ack.Set("status", "observation-unavailable");
    return ack;
  }
  bool wheel_acked = false;
  content::InputEventAckWaiter wheel(
      target.contents->GetPrimaryMainFrame()->GetRenderWidgetHost(),
      base::BindLambdaForTesting([&](blink::mojom::InputEventResultSource source,
                                    blink::mojom::InputEventResultState state,
                                    const blink::WebInputEvent& event) {
        if (event.GetType() != blink::WebInputEvent::Type::kMouseWheel) return false;
        wheel_acked = true;
        return true;
      }));
  const auto started = base::TimeTicks::Now();
  bool settled = false;
  bool sampling = false;
  bool expired = false;
  int unavailable_samples = 0;
  // controller_poll is guarded by user_input_busy, and the sampling callback
  // below has its own reentry guard while the short renderer read is pending.
  base::RunLoop loop(base::RunLoop::Type::kNestableTasksAllowed);
  base::RepeatingTimer poll;
  base::OneShotTimer deadline;
  pointer.MoveMouseWheel(0, -360);
  ack.Set("dispatched", true);
  poll.Start(FROM_HERE, base::Milliseconds(50), base::BindLambdaForTesting([&] {
    if (sampling) return;
    base::AutoReset<bool> sample(&sampling, true);
    if (!still_current()) { loop.Quit(); return; }
    const auto ended = ScenarioReadScript(target.document,
        content::JsReplace("globalThis[$1]?.state.ended === true", observer_key),
        deadline_at);
    if (!ended) {
      ++unavailable_samples;
      if (expired || base::TimeTicks::Now() >= deadline_at || !still_current())
        loop.Quit();
      return;
    }
    if (!expired && base::TimeTicks::Now() < deadline_at && still_current() &&
        wheel_acked && ended->is_bool() && ended->GetBool()) {
      settled = true;
      loop.Quit();
    }
  }));
  deadline.Start(FROM_HERE, std::max(base::TimeDelta(), deadline_at - base::TimeTicks::Now()),
      base::BindLambdaForTesting([&] { expired = true; loop.Quit(); }));
  loop.Run();
  poll.Stop();
  deadline.Stop();
  ack.Set("rendererAck", wheel_acked);
  ack.Set("scrollEnd", settled);
  ack.Set("unavailableReadSamples", unavailable_samples);
  ack.Set("settled", settled);
  ack.Set("sameDocumentAfter", still_current());
  ack.Set("elapsedMs", static_cast<double>((base::TimeTicks::Now() - started).InMilliseconds()));
  if (still_current()) {
    const auto offsets = ScenarioReadScript(target.document,
        content::JsReplace("[globalThis[$1]?.state.before, scrollY]", observer_key),
        deadline_at);
    if (offsets && offsets->is_list() && offsets->GetList().size() == 2) {
      const auto& values = offsets->GetList();
      ack.Set("scrollYBefore", values[0].Clone());
      ack.Set("scrollYAfter", values[1].Clone());
      ack.Set("scrollChanged", values[0] != values[1]);
    }
  }
  ack.Set("status", !still_current() ? "target-changed" : settled ? "wheel-settled" : "wheel-timeout");
  return ack;
}

IN_PROC_BROWSER_TEST_F(AssistantScenarioBrowserTest,
                      TakeoverGestureRequiresCapturedCurrentTabAndActualActor) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL("about:blank")));
  auto* tab = browser()->GetActiveTabInterface();
  auto* page = tab->GetContents();
  const auto tab_id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
  const std::map<std::string, ScenarioInputTarget> proofs{{"no-actor-proof", {
      browser()->GetWeakPtr(), tab->GetWeakPtr(), page->GetWeakPtr(),
      page->GetPrimaryMainFrame()->GetWeakDocumentPtr(), GURL("about:blank"), tab_id}}};
  const auto gesture = [&](const std::string& proof) {
    return ScenarioUserInput(browser(), base::DictValue().Set("operation", "click-takeover")
        .Set("nonce", "no-actor-click").Set("observationNonce", proof).Set("targetId", tab_id)
        .Set("controlEpoch", "not-a-real-epoch").Set("actorTaskId", "123"), proofs);
  };
  auto result = gesture("not-captured");
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ("unknown-target-proof", *result.FindString("status"));
  result = gesture("no-actor-proof");
  EXPECT_EQ(false, result.FindBool("accepted"));
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ("no-live-actor", *result.FindString("status"));
  EXPECT_EQ(false, result.FindDict("actorBefore")->FindBool("present"));
  auto* other = chrome::AddAndReturnTabAt(browser(), GURL("about:blank"), -1, true);
  ASSERT_TRUE(other && content::WaitForLoadStop(other));
  result = gesture("no-actor-proof");
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ("stale-or-inactive-target", *result.FindString("status"));
  EXPECT_EQ(other, browser()->GetActiveTabInterface()->GetContents());
}

IN_PROC_BROWSER_TEST_F(AssistantScenarioBrowserTest,
                      UserGesturesRequireCapturedDocumentAndSelectedTab) {
  embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
      [](const net::test_server::HttpRequest& request)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        if (request.relative_url != "/scenario-user-input") return nullptr;
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        response->set_content_type("text/html");
        response->set_content(R"HTML(<!doctype html><style>body{height:16000px}</style>
          <p>User input fixture</p><script>
          window.trustedWheels=0;
          document.addEventListener('wheel',e=>{if(e.isTrusted)trustedWheels++},{passive:true});
          </script>)HTML");
        return response;
      }));
  ASSERT_TRUE(embedded_test_server()->Start());
  const auto url = embedded_test_server()->GetURL("/scenario-user-input");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
  auto* tab = browser()->GetActiveTabInterface();
  auto* page = tab->GetContents();
  // These fixtures test input/observation, not Chrome's paint-holding feature.
  content::SimulateEndOfPaintHoldingOnPrimaryMainFrame(page);
  content::MainThreadFrameObserver(page->GetPrimaryMainFrame()->GetRenderWidgetHost()).Wait();
  const auto tab_id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
  const std::map<std::string, ScenarioInputTarget> proofs{{"captured-A", {
      browser()->GetWeakPtr(), tab->GetWeakPtr(), page->GetWeakPtr(),
      page->GetPrimaryMainFrame()->GetWeakDocumentPtr(), url, tab_id}}};
  const auto gesture = [&](const std::string& operation, const std::string& proof = "captured-A") {
    return ScenarioUserInput(browser(), base::DictValue().Set("operation", operation)
        .Set("nonce", "fixture-" + operation).Set("observationNonce", proof)
        .Set("targetId", tab_id), proofs);
  };
  auto result = gesture("hover", "unknown");
  EXPECT_EQ(false, result.FindBool("accepted"));
  EXPECT_EQ(false, result.FindBool("dispatched"));
  result = gesture("hover");
  EXPECT_EQ(true, result.FindBool("dispatched"));
  EXPECT_EQ("hovered", *result.FindString("status"));
  result = gesture("wheel-down");
  EXPECT_EQ(true, result.FindBool("rendererAck"));
  EXPECT_EQ(true, result.FindBool("scrollEnd"));
  EXPECT_EQ(true, result.FindBool("settled"));
  EXPECT_EQ(true, result.FindBool("scrollChanged"));
  EXPECT_TRUE(content::EvalJs(page, "scrollY > 0 && trustedWheels > 0").ExtractBool());
  EXPECT_EQ(0, content::EvalJs(page,
      "Object.getOwnPropertyNames(globalThis).filter(k=>k.startsWith('__aegis_test_wheel_')).length"));

  // Same-document URL changes invalidate input, while cleanup still belongs
  // to the original document and must remove its listener.
  ASSERT_TRUE(content::ExecJs(page,
      "document.addEventListener('wheel',()=>history.replaceState(null,'','?changed'),{once:true})"));
  result = gesture("wheel-down");
  EXPECT_EQ("target-changed", *result.FindString("status"));
  EXPECT_EQ(false, result.FindBool("settled"));
  EXPECT_EQ(0, content::EvalJs(page,
      "Object.getOwnPropertyNames(globalThis).filter(k=>k.startsWith('__aegis_test_wheel_')).length"));
  ASSERT_TRUE(content::ExecJs(page, content::JsReplace("history.replaceState(null,'',$1)", url.spec())));

  auto* other = chrome::AddAndReturnTabAt(browser(), url, -1, true);
  ASSERT_TRUE(other && content::WaitForLoadStop(other));
  result = gesture("hover");
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ(other, browser()->GetActiveTabInterface()->GetContents());
  result = gesture("select");
  EXPECT_EQ(true, result.FindBool("settled"));
  EXPECT_EQ(tab, browser()->GetActiveTabInterface());

  // The same URL in the same tab is still a new document. An old capture
  // cannot authorize even this test-only hover or implicit selection.
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
  result = gesture("hover");
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ("stale-or-inactive-target", *result.FindString("status"));
  result = gesture("select");
  EXPECT_EQ(false, result.FindBool("dispatched"));
}

IN_PROC_BROWSER_TEST_F(AssistantScenarioBrowserTest,
                      UserInputScriptReadHasDeadlineAndIgnoresLateResult) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL("about:blank")));
  auto* page = browser()->GetActiveTabInterface()->GetContents();
  const auto document = page->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  EXPECT_FALSE(ScenarioReadScript(document, "globalThis.expiredReadRan = true",
      base::TimeTicks::Now() - base::Milliseconds(1)));
  EXPECT_EQ("undefined", content::EvalJs(page, "typeof expiredReadRan"));
  // Stall only this isolated fixture renderer. The Native wait must return
  // on its own deadline; the later callback cannot fill a subsequent result.
  EXPECT_FALSE(ScenarioReadScript(document,
      "(()=>{const until=performance.now()+500;while(performance.now()<until){};return 'late'})()",
      base::TimeTicks::Now() + base::Milliseconds(50)));
  const auto fresh = ScenarioReadScript(document, "'fresh'",
      base::TimeTicks::Now() + base::Seconds(2));
  ASSERT_TRUE(fresh && fresh->is_string());
  EXPECT_EQ("fresh", fresh->GetString());
}

IN_PROC_BROWSER_TEST_F(AssistantScenarioBrowserTest,
                      UserNavigationRequiresFreshSelectedProofAndDeclaredHost) {
  embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
      [](const net::test_server::HttpRequest& request)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        if (request.relative_url == "/user-nav-redirect") {
          response->set_code(net::HTTP_FOUND);
          response->AddCustomHeader("Location", "/user-nav-destination");
        } else {
          response->set_content_type("text/html");
          response->set_content("<!doctype html><title>User navigation fixture</title>" + request.relative_url);
        }
        return response;
      }));
  ASSERT_TRUE(embedded_test_server()->Start());
  const auto source = embedded_test_server()->GetURL("/user-nav-source");
  const auto redirect = embedded_test_server()->GetURL("/user-nav-redirect");
  const auto destination = embedded_test_server()->GetURL("/user-nav-destination");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), source));
  auto* tab = browser()->GetActiveTabInterface();
  auto* page = tab->GetContents();
  const auto tab_id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
  const std::map<std::string, ScenarioInputTarget> proofs{{"navigation-source", {
      browser()->GetWeakPtr(), tab->GetWeakPtr(), page->GetWeakPtr(),
      page->GetPrimaryMainFrame()->GetWeakDocumentPtr(), source, tab_id}}};
  const auto navigate = [&](const GURL& url) {
    return ScenarioUserInput(browser(), base::DictValue().Set("operation", "navigate")
        .Set("nonce", "fixture-navigation").Set("observationNonce", "navigation-source")
        .Set("targetId", tab_id).Set("url", url.spec()), proofs, {std::string(source.host())});
  };
  auto result = navigate(GURL("https://not-declared.invalid/"));
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ("navigation-url-not-allowed", *result.FindString("status"));
  result = navigate(GURL("javascript:void(0)"));
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ(source, page->GetLastCommittedURL());
  auto* other = chrome::AddAndReturnTabAt(browser(), source, -1, true);
  ASSERT_TRUE(other && content::WaitForLoadStop(other));
  result = navigate(redirect);
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ(other, browser()->GetActiveTabInterface()->GetContents());
  result = ScenarioUserInput(browser(), base::DictValue().Set("operation", "select")
      .Set("nonce", "fixture-select").Set("observationNonce", "navigation-source")
      .Set("targetId", tab_id), proofs);
  ASSERT_EQ(true, result.FindBool("settled"));
  result = navigate(redirect);
  EXPECT_EQ("navigation-committed", *result.FindString("status"));
  EXPECT_EQ(true, result.FindBool("navigationFinished"));
  EXPECT_EQ(true, result.FindBool("navigationCommitted"));
  EXPECT_EQ(false, result.FindBool("navigationErrorPage"));
  EXPECT_EQ(true, result.FindBool("sameSelectedTabContents"));
  EXPECT_EQ(false, result.FindBool("oldMainDocumentCurrent"));
  EXPECT_EQ(destination.spec(), *result.FindString("committedURL"));
  EXPECT_NE("0", *result.FindString("navigationId"));
  EXPECT_EQ(tab, browser()->GetActiveTabInterface());
  EXPECT_EQ(destination, page->GetLastCommittedURL());
  // Do not require the cached old document to have been destroyed.
  EXPECT_FALSE(proofs.at("navigation-source").SameDocument());
  result = navigate(source);
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ("stale-or-inactive-target", *result.FindString("status"));
  EXPECT_EQ(destination, page->GetLastCommittedURL());
}

IN_PROC_BROWSER_TEST_F(AssistantScenarioBrowserTest,
                      UserNavigationTimeoutDoesNotReplayOrCancelPendingNavigation) {
  auto requests = std::make_shared<std::atomic<int>>(0);
  embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
      [](std::shared_ptr<std::atomic<int>> requests,
         const net::test_server::HttpRequest& request)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        if (request.relative_url == "/user-nav-pending") {
          ++*requests;
          return std::make_unique<net::test_server::HungResponse>();
        }
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        response->set_content_type("text/html");
        response->set_content("<!doctype html><title>Navigation timeout source</title>");
        return response;
      }, requests));
  ASSERT_TRUE(embedded_test_server()->Start());
  const auto source = embedded_test_server()->GetURL("/user-nav-source");
  const auto pending = embedded_test_server()->GetURL("/user-nav-pending");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), source));
  auto* tab = browser()->GetActiveTabInterface();
  auto* page = tab->GetContents();
  const auto tab_id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
  const std::map<std::string, ScenarioInputTarget> proofs{{"pending-source", {
      browser()->GetWeakPtr(), tab->GetWeakPtr(), page->GetWeakPtr(),
      page->GetPrimaryMainFrame()->GetWeakDocumentPtr(), source, tab_id}}};
  const auto result = ScenarioUserInput(browser(), base::DictValue().Set("operation", "navigate")
      .Set("nonce", "fixture-pending").Set("observationNonce", "pending-source")
      .Set("targetId", tab_id).Set("url", pending.spec()), proofs, {std::string(source.host())});
  EXPECT_EQ(true, result.FindBool("dispatched"));
  EXPECT_EQ(false, result.FindBool("settled"));
  EXPECT_EQ("navigation-unconfirmed", *result.FindString("status"));
  EXPECT_EQ(1, requests->load());
  EXPECT_TRUE(page->IsLoading());
  EXPECT_TRUE(page->GetController().GetPendingEntry());
  EXPECT_EQ(source, page->GetLastCommittedURL());
  page->Stop();  // Explicit fixture cleanup only, after the pending-state assertions.
}

IN_PROC_BROWSER_TEST_F(AssistantScenarioBrowserTest,
                      OrdinaryTabCreationAndCloseRequireCurrentCapturedIdentity) {
  embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
      [](const net::test_server::HttpRequest&)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        response->set_content_type("text/html");
        response->set_content("<!doctype html><title>Ordinary user tab</title><p>User page</p>");
        return response;
      }));
  ASSERT_TRUE(embedded_test_server()->Start());
  const auto url = embedded_test_server()->GetURL("/user-source");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
  ASSERT_EQ(1, browser()->tab_strip_model()->count());
  auto* source = browser()->GetActiveTabInterface()->GetContents();
  std::map<std::string, ScenarioInputTarget> proofs;
  const auto capture = [&](const std::string& key, content::WebContents* page) {
    auto* tab = tabs::TabInterface::GetFromContents(page);
    const auto id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
    proofs.emplace(key, ScenarioInputTarget{browser()->GetWeakPtr(), tab->GetWeakPtr(),
        page->GetWeakPtr(), page->GetPrimaryMainFrame()->GetWeakDocumentPtr(),
        page->GetVisibleURL(), id});
    return id;
  };
  const auto source_id = capture("source-proof", source);
  const auto input = [&](const std::string& op, const std::string& proof,
                         const std::string& id, const std::string& destination = "") {
    auto query = base::DictValue().Set("operation", op).Set("nonce", "fixture-" + op)
        .Set("observationNonce", proof).Set("targetId", id);
    if (!destination.empty()) query.Set("url", destination);
    return ScenarioUserInput(browser(), query, proofs, {std::string(url.host())});
  };
  auto result = input("new-tab", "unknown", source_id, url.spec());
  EXPECT_EQ(false, result.FindBool("dispatched"));
  result = input("new-tab", "source-proof", source_id, "https://not-declared.invalid/");
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ(1, browser()->tab_strip_model()->count());
  result = input("new-tab", "source-proof", source_id,
                 embedded_test_server()->GetURL("/user-new").spec());
  ASSERT_EQ("tab-created", *result.FindString("status"));
  ASSERT_EQ(true, result.FindBool("dispatched"));
  ASSERT_EQ(true, result.FindBool("sourceStillPresent"));
  ASSERT_EQ(2, browser()->tab_strip_model()->count());
  auto* created = browser()->GetActiveTabInterface()->GetContents();
  ASSERT_NE(source, created);
  ASSERT_TRUE(content::WaitForLoadStop(created));
  const auto created_id = capture("created-proof", created);
  EXPECT_EQ(created_id, *result.FindString("createdTabId"));
  const auto* data = AssistantTabData::FromWebContents(created);
  EXPECT_TRUE(!data || data->workspace_owner().empty());
  EXPECT_TRUE(!data || data->shared().empty());
  // An old but live source proof cannot close a different selected tab.
  result = input("close-tab", "source-proof", source_id);
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ(2, browser()->tab_strip_model()->count());
  result = input("close-tab", "created-proof", created_id);
  ASSERT_EQ(true, result.FindBool("dispatched"));
  ASSERT_TRUE(base::test::RunUntil([&] { return browser()->tab_strip_model()->count() == 1; }));
  EXPECT_EQ(source, browser()->GetActiveTabInterface()->GetContents());
  result = input("close-tab", "created-proof", created_id);
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ("stale-or-inactive-target", *result.FindString("status"));
  result = input("close-tab", "source-proof", source_id);
  EXPECT_EQ(false, result.FindBool("dispatched"));
  EXPECT_EQ("last-tab-kept", *result.FindString("status"));
  EXPECT_EQ(1, browser()->tab_strip_model()->count());
  EXPECT_EQ(url, source->GetLastCommittedURL());
}

class AssistantWheelObserverBrowserTest : public AssistantScenarioBrowserTest {
 protected:
  void CheckRendererDelay(int delay_ms, bool should_settle) {
    embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
        [](int delay_ms, const net::test_server::HttpRequest&)
            -> std::unique_ptr<net::test_server::HttpResponse> {
          auto response = std::make_unique<net::test_server::BasicHttpResponse>();
          response->set_content_type("text/html");
          response->set_content("<!doctype html><style>body{height:16000px}</style><p>Busy user page</p>"
              "<script>window.trustedWheels=0;document.addEventListener('wheel',e=>{"
              "if(e.isTrusted){trustedWheels++;const end=performance.now()+" +
              base::NumberToString(delay_ms) + ";while(performance.now()<end){}}"
              "},{once:true,passive:true});</script>");
          return response;
        }, delay_ms));
    ASSERT_TRUE(embedded_test_server()->Start());
    const auto url = embedded_test_server()->GetURL("/busy-user-page");
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
    auto* tab = browser()->GetActiveTabInterface();
    auto* page = tab->GetContents();
    content::SimulateEndOfPaintHoldingOnPrimaryMainFrame(page);
    content::MainThreadFrameObserver(page->GetPrimaryMainFrame()->GetRenderWidgetHost()).Wait();
    const auto tab_id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
    const std::map<std::string, ScenarioInputTarget> proofs{{"busy-user-proof", {
        browser()->GetWeakPtr(), tab->GetWeakPtr(), page->GetWeakPtr(),
        page->GetPrimaryMainFrame()->GetWeakDocumentPtr(), url, tab_id}}};
    const auto result = ScenarioUserInput(browser(), base::DictValue().Set("operation", "wheel-down")
        .Set("nonce", "one-busy-wheel").Set("observationNonce", "busy-user-proof")
        .Set("targetId", tab_id), proofs);
    EXPECT_EQ(true, result.FindBool("accepted"));
    EXPECT_EQ(true, result.FindBool("dispatched"));
    EXPECT_EQ(should_settle, result.FindBool("settled"));
    EXPECT_EQ(should_settle, result.FindBool("scrollEnd"));
    EXPECT_EQ(true, result.FindBool("sameDocumentAfter"));
    ASSERT_TRUE(result.FindInt("unavailableReadSamples"));
    EXPECT_GT(*result.FindInt("unavailableReadSamples"), 0);
    if (should_settle) {
      EXPECT_EQ(true, result.FindBool("rendererAck"));
      EXPECT_EQ(true, result.FindBool("scrollChanged"));
    }
    EXPECT_EQ(1, content::EvalJs(page, "trustedWheels"));
    EXPECT_EQ(0, content::EvalJs(page,
        "Object.getOwnPropertyNames(globalThis).filter(k=>k.startsWith('__aegis_test_wheel_')).length"));
  }
};

IN_PROC_BROWSER_TEST_F(AssistantWheelObserverBrowserTest,
                      TransientRendererReadDelayKeepsOriginalWheelDeadline) {
  CheckRendererDelay(750, true);
}

IN_PROC_BROWSER_TEST_F(AssistantWheelObserverBrowserTest,
                      PersistentRendererDelayCannotClaimWheelSettled) {
  CheckRendererDelay(3300, false);
}

class AssistantWheelSetupObserverBrowserTest : public AssistantScenarioBrowserTest {
 protected:
  void CheckInitialRegistrationDelay(int delay_ms, bool should_dispatch) {
    embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
        [](const net::test_server::HttpRequest&) -> std::unique_ptr<net::test_server::HttpResponse> {
          auto response = std::make_unique<net::test_server::BasicHttpResponse>();
          response->set_content_type("text/html");
          response->set_content("<!doctype html><style>body{height:16000px}</style>"
              "<script>window.trustedWheels=0;document.addEventListener('wheel',e=>{"
              "if(e.isTrusted)trustedWheels++;},{passive:true});</script>");
          return response;
        }));
    ASSERT_TRUE(embedded_test_server()->Start());
    const auto url = embedded_test_server()->GetURL("/setup-busy-page");
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
    auto* tab = browser()->GetActiveTabInterface(); auto* page = tab->GetContents();
    content::SimulateEndOfPaintHoldingOnPrimaryMainFrame(page);
    content::MainThreadFrameObserver(page->GetPrimaryMainFrame()->GetRenderWidgetHost()).Wait();
    const auto bounds = page->GetRenderWidgetHostView()->GetViewBounds();
    const auto tab_id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
    const std::map<std::string, ScenarioInputTarget> proofs{{"setup-proof", {
        browser()->GetWeakPtr(), tab->GetWeakPtr(), page->GetWeakPtr(),
        page->GetPrimaryMainFrame()->GetWeakDocumentPtr(), url, tab_id}}};
    base::test::ScopedRunLoopTimeout marker_limit(FROM_HERE, base::Seconds(8));
    content::DOMMessageQueue queue(page->GetPrimaryMainFrame());
    content::ExecuteScriptAsyncWithoutUserGesture(page, content::JsReplace(R"JS(
      window.setupBusyStartWall=Date.now();window.setupBusyStart=performance.now();
      domAutomationController.send('setup-busy-start');
      const until=performance.now()+$1;while(performance.now()<until){}
      window.setupBusyEnd=performance.now();window.setupBusyEndWall=Date.now();
      domAutomationController.send('setup-busy-end');
    )JS", delay_ms));
    std::string message; ASSERT_TRUE(queue.WaitForMessage(&message));
    ASSERT_EQ("\"setup-busy-start\"", message);
    const auto received_start = base::Time::Now().InMillisecondsSinceUnixEpoch();
    const auto result = ScenarioUserInput(browser(), base::DictValue().Set("operation", "wheel-down")
        .Set("nonce", "one-setup-wheel").Set("observationNonce", "setup-proof")
        .Set("targetId", tab_id), proofs);
    RecordProperty("initial_registration_ack", base::WriteJson(result).value_or("{}"));
    RecordProperty("busy_start_received_wall_ms", std::to_string(received_start));
    EXPECT_EQ(true, result.FindBool("accepted"));
    EXPECT_EQ(should_dispatch, result.FindBool("dispatched"));
    EXPECT_EQ(should_dispatch, result.FindBool("settled"));
    if (should_dispatch) {
      EXPECT_EQ(true, result.FindBool("rendererAck"));
      EXPECT_EQ(true, result.FindBool("scrollEnd"));
      EXPECT_EQ(true, result.FindBool("scrollChanged"));
    } else EXPECT_EQ("observation-unavailable", *result.FindString("status"));
    ASSERT_TRUE(queue.WaitForMessage(&message)); ASSERT_EQ("\"setup-busy-end\"", message);
    const auto busy_start = content::EvalJs(page, "setupBusyStartWall").ExtractDouble();
    const auto busy_end = content::EvalJs(page, "setupBusyEndWall").ExtractDouble();
    RecordProperty("busy_start_wall_ms", std::to_string(busy_start));
    RecordProperty("busy_end_wall_ms", std::to_string(busy_end));
    EXPECT_GE(content::EvalJs(page, "setupBusyEnd-setupBusyStart").ExtractDouble(), delay_ms);
    const auto* read = result.FindDict("setupRead"); ASSERT_TRUE(read);
    const auto queued = read->FindDouble("queuedWallMs"); ASSERT_TRUE(queued);
    EXPECT_GE(received_start, busy_start); EXPECT_LT(received_start, busy_end);
    EXPECT_GE(*queued, busy_start); EXPECT_LT(*queued, busy_end);
    RecordProperty("busy_remaining_at_registration_ms", std::to_string(busy_end - *queued));
    EXPECT_GT(busy_end - *queued, 500.0);
    EXPECT_EQ(true, read->FindBool("sameDocumentAtReturn"));
    EXPECT_EQ(true, read->FindBool("sameSelectedTabAtReturn"));
    EXPECT_EQ(true, read->FindBool("sameViewportAtReturn"));
    EXPECT_TRUE(proofs.at("setup-proof").Current(browser(), true));
    EXPECT_EQ(bounds, page->GetRenderWidgetHostView()->GetViewBounds());
    EXPECT_EQ(should_dispatch ? 1 : 0, content::EvalJs(page, "trustedWheels"));
    // The queued disposal precedes these renderer reads, even after a timeout.
    EXPECT_EQ(0, content::EvalJs(page,
        "Object.getOwnPropertyNames(globalThis).filter(k=>k.startsWith('__aegis_test_wheel_')).length"));
  }
};

IN_PROC_BROWSER_TEST_F(AssistantWheelSetupObserverBrowserTest,
                      InitialRegistrationDelayKeepsOriginalWheelDeadline) {
  CheckInitialRegistrationDelay(750, true);
}
IN_PROC_BROWSER_TEST_F(AssistantWheelSetupObserverBrowserTest,
                      InitialRegistrationBeyondDeadlineNeverDispatchesWheel) {
  CheckInitialRegistrationDelay(3300, false);
}
