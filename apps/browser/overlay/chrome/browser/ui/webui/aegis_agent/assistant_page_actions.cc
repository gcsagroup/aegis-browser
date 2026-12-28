// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis_agent/assistant_page_actions.h"
#include <algorithm>
#include <set>
#include <utility>
#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/memory/raw_ref.h"
#include "base/scoped_observation.h"
#include "base/task/sequenced_task_runner.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/to_string.h"
#include "base/strings/utf_string_conversions.h"
#include "base/uuid.h"
#include "chrome/browser/actor/actor_surface_handle.h"
#include "chrome/browser/actor/actor_task.h"
#include "chrome/browser/actor/actor_task_metadata.h"
#include "chrome/browser/actor/enterprise_policy_checker.h"
#include "chrome/browser/actor/tab_observation_strategy.h"
#include "chrome/browser/actor/tools/click_tool_request.h"
#include "chrome/browser/actor/tools/drag_and_release_tool_request.h"
#include "chrome/browser/actor/tools/move_mouse_tool_request.h"
#include "chrome/browser/actor/tools/navigate_tool_request.h"
#include "components/optimization_guide/content/browser/page_content_proto_util.h"
#include "chrome/browser/actor/tools/scroll_tool_request.h"
#include "chrome/browser/actor/tools/select_tool_request.h"
#include "chrome/browser/actor/tools/type_tool_request.h"
#include "chrome/browser/aegis/agent/agent_execution.h"
#include "chrome/browser/aegis/agent/agent_observation.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include "chrome/common/actor.mojom.h"
#include "chrome/common/actor/action_result.h"
#include "chrome/common/actor/actor_constants.h"
#include "components/actor/core/actor_features.h"
#include "components/actor/core/task_source_info.h"
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_process_host.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/render_widget_host_observer.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_controller_with_handles.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/web_contents.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_provider.h"
#include "third_party/blink/public/common/input/web_input_event.h"
#include "third_party/blink/public/common/input/web_keyboard_event.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "url/origin.h"

namespace aegis::assistant {
namespace {
bool ActiveTask(const actor::ActorTask* task) {
  if (!task || task->IsUnderUserControl()) return false;
  const auto state = task->GetState();
  return state == actor::ActorTask::State::kCreated ||
         state == actor::ActorTask::State::kActing ||
         state == actor::ActorTask::State::kReflecting;
}
class PagePolicy final : public actor::EnterprisePolicyChecker {
 public:
  PagePolicy(content::RenderFrameHost& frame,
             base::RepeatingCallback<bool(const GURL&, bool)> navigation_allowed)
      : document_(frame.GetWeakDocumentPtr()),
        url_(frame.GetLastCommittedURL()),
        navigation_allowed_(std::move(navigation_allowed)) {}
  UrlBlockReason Evaluate(const GURL& url) const override {
    // The callback only recognizes the exact live, single-action navigation
    // witnessed by the broker. kNotBlocked preserves Actor's other safety
    // checks; this does not authorize input or content on the new document.
    return navigation_allowed_.Run(url, url == url_)
               ? UrlBlockReason::kNotBlocked
               : UrlBlockReason::kExplicitlyBlocked;
  }
  void ValidateContentSentToRenderer(
      content::RenderFrameHost* frame,
      const std::string&,
      ContentValidationCallback callback) const override {
    std::move(callback).Run(frame && frame ==
                                         document_.AsRenderFrameHostIfValid()
                                ? ContentValidationReason::kAllowed
                                : ContentValidationReason::kBlocked);
  }

 private:
  content::WeakDocumentPtr document_;
  GURL url_;
  base::RepeatingCallback<bool(const GURL&, bool)> navigation_allowed_;
};
bool IsCloseTabCommand(const std::string& operation) {
  return operation == "prepare-close-tab" || operation == "approved-close-tab" ||
         operation == "discard-close-tab";
}
bool IsActivateTabCommand(const std::string& operation) {
  return operation == "prepare-activate-tab" ||
         operation == "approved-activate-tab" ||
         operation == "discard-activate-tab";
}
bool ExactQuery(const base::DictValue& query, const std::string& operation) {
  if (operation == "observe")
    return query.size() == 1 ||
           (query.size() == 2 && query.FindBool("offscreenLinkHints") == true);
  if (operation == "reload")
    return query.size() == 1;
  if (operation == "traverse-history")
    return query.size() == 2 && query.FindInt("delta").has_value();
  if (operation == "navigate" || operation == "open-tab") {
    const auto* url = query.FindString("url");
    return query.size() == 2 && url && !url->empty() && url->size() <= 2048 &&
           std::ranges::none_of(*url, [](unsigned char ch) {
             return ch <= 0x1f || ch == 0x7f;
           });
  }
  const auto* call = query.FindString("callId");
  if (operation == "prepare-close-tab" || operation == "prepare-activate-tab")
    return query.size() == 2 && call && !call->empty() && call->size() <= 128;
  if (operation == "approved-submit" || operation == "discard-submit" ||
      IsCloseTabCommand(operation) || IsActivateTabCommand(operation)) {
    const auto* challenge = query.FindString("challenge");
    return query.size() == 3 && call && !call->empty() && call->size() <= 128 &&
        challenge && base::Uuid::ParseLowercase(*challenge).is_valid();
  }
  if (operation == "prepare-submit" || operation == "prepare-enter")
    return query.size() == 4 && call && !call->empty() && call->size() <= 128 &&
        query.FindString("ref") && query.FindInt("nodeId").value_or(0) > 0;
  if (!query.FindString("ref"))
    return false;
  if (operation == "hover")
    return query.size() == 3 && !query.FindString("ref")->empty() &&
           query.FindInt("nodeId").value_or(0) > 0;
  if (operation == "click") {
    const auto* button = query.FindString("button");
    const auto count = query.FindInt("clickCount");
    return query.FindInt("nodeId").value_or(0) > 0 &&
        query.size() == 3u + (button != nullptr) + count.has_value() &&
        (!button || *button == "left" || *button == "right") &&
        (!count || (*count == 2 && (!button || *button == "left")));
  }
  if (operation == "drag") {
    return query.size() == 4 && query.FindInt("nodeId").value_or(0) > 0 &&
        query.FindInt("toNodeId").value_or(0) > 0 &&
        query.FindInt("nodeId") != query.FindInt("toNodeId");
  }
  if (operation == "fill") {
    const auto* text = query.FindString("text");
    const auto* feedback = query.FindString("feedback");
    return (query.size() == 4 ||
            (query.size() == 5 && feedback &&
             *feedback == "current-native-value")) &&
           query.FindInt("nodeId").value_or(0) > 0 &&
           text && text->size() <= 16000;
  }
  if (operation == "select") {
    const auto* value = query.FindString("value");
    return query.size() == 4 && query.FindInt("nodeId").value_or(0) > 0 &&
           value && value->size() <= 2048;
  }
  const auto* direction = query.FindString("direction");
  const int amount = query.FindInt("amount").value_or(0);
  return operation == "scroll" &&
         (query.size() == 4 ||
          (query.size() == 5 && query.FindInt("nodeId").value_or(0) > 0)) && direction &&
         (*direction == "up" || *direction == "down" || *direction == "left" ||
          *direction == "right") &&
         amount > 0 && amount <= 2000;
}
bool IsBackgroundTextControl(int type) {
  return type == optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE ||
      type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TEXT ||
      type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_SEARCH ||
      type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE ||
      type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_EMAIL ||
      type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_URL ||
      type == optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA;
}
bool SameIdentity(const base::DictValue& a, const base::DictValue& b) {
  for (auto key : {"profileId", "windowId", "tabId", "documentId", "url"}) {
    const auto* left = a.FindString(key);
    const auto* right = b.FindString(key);
    if (!left || !right || *left != *right)
      return false;
  }
  return true;
}
base::DictValue ActionResult(const base::DictValue& document,
                             const std::string& status,
                             bool input_stopped) {
  return base::DictValue()
      .Set("sourceId", *document.FindString("tabId"))
      .Set("documentId", *document.FindString("documentId"))
      .Set("url", *document.FindString("url"))
      .Set("status", status)
      .Set("inputStopped", input_stopped)
      .Set("ref", base::Value())
      .Set("nodes", base::ListValue())
      .Set("truncated", false)
      .Set("view", base::Value());
}
enum class ActionPolicyReason { kSubmitControl, kSensitiveControl };
std::optional<ActionPolicyReason> ClickPolicyReason(const base::DictValue& node) {
  const int type = node.FindInt("form_control_type").value_or(-1);
  if (node.FindBool("is_sensitive_control").value_or(false))
    return ActionPolicyReason::kSensitiveControl;
  for (const auto* field : {"label", "text"}) {
    const auto* text = node.FindString(field);
    if (text && agent::ShouldAegisRequireUserTakeoverForClick(*text, false))
      return ActionPolicyReason::kSensitiveControl;
  }
  if ((type == optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT &&
       node.FindBool("has_form_owner") != false) ||
      type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_SUBMIT ||
      type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_IMAGE)
    return ActionPolicyReason::kSubmitControl;
  return std::nullopt;
}
base::DictValue PolicyRefusal(const base::DictValue& document,
                              ActionPolicyReason reason) {
  return ActionResult(document, "requires-user", true)
      .Set("policyReason", reason == ActionPolicyReason::kSubmitControl
                               ? "submit-control"
                               : "sensitive-control");
}
}  // namespace

class AssistantPageActions::PageInputObserver final
    : public content::RenderWidgetHost::InputEventObserver,
      public content::RenderWidgetHostObserver {
 public:
  PageInputObserver(AssistantPageActions& owner,
                    content::RenderWidgetHost& widget)
      : owner_(owner) {
    lifetime_.Observe(&widget);
    input_.Observe(&widget);
  }
  bool Observes(const content::RenderWidgetHost* widget) const {
    return input_.GetSource() == widget;
  }

  void OnInputEvent(const content::RenderWidgetHost& host,
                    const blink::WebInputEvent& event,
                    InputEventSource source) override {
    if ((source != InputEventSource::kBrowser && source != InputEventSource::kViz) ||
        (event.GetModifiers() & blink::WebInputEvent::kFromDebugger)) {
      return;
    }
    const auto type = event.GetType();
    if (type == blink::WebInputEvent::Type::kRawKeyDown ||
        type == blink::WebInputEvent::Type::kMouseDown) {
      owner_->YieldForPageInput(host, event);
    }
  }
  void RenderWidgetHostDestroyed(content::RenderWidgetHost*) override {
    input_.Reset();
    lifetime_.Reset();
  }

 private:
  const raw_ref<AssistantPageActions> owner_;
  base::ScopedObservation<content::RenderWidgetHost,
                          content::RenderWidgetHostObserver> lifetime_{this};
  base::ScopedObservation<content::RenderWidgetHost,
                          content::RenderWidgetHost::InputEventObserver> input_{this};
};

AssistantPageActions::AssistantPageActions(Profile* profile,
                                         UserInterrupted interrupted,
                                         ContextChanged context_changed,
                                         TaskEnding task_ending)
    : profile_(profile), user_interrupted_(std::move(interrupted)),
      context_changed_(std::move(context_changed)),
      task_ending_(std::move(task_ending)) {}
AssistantPageActions::~AssistantPageActions() {
  ClearClickOpening();
  page_input_observer_.reset();
  if (!request_.empty() && task_ending_)
    task_ending_.Run(session_, request_, permission_revision_);
  task_changes_.reset();
  lifetime_weak_factory_.InvalidateWeakPtrs();
  weak_factory_.InvalidateWeakPtrs();
  task_weak_factory_.InvalidateWeakPtrs();
  if (service_ && task_ && service_->GetTask(*task_))
    service_->StopTask(*task_, actor::ActorTask::StoppedReason::kShutdown);
}
bool AssistantPageActions::Begin(const std::string& session,
                                 const std::string& request,
                                 int permission_revision) {
  if (stopping_) {
    auto* frame = content::RenderFrameHost::FromID(target_frame_);
    if (!frame || !frame->IsRenderFrameLive())
      Stopped();
  }
  if (StoppedFor(session, request) || stopping_ || pending_user_yield_ || busy_ ||
      (control_pause_requested_ && !request_.empty()) ||
      (!request_.empty() && (!Owns(session, request) ||
                            permission_revision_ != permission_revision)))
    return false;
  if (request_.empty()) {
    submission_denied_ = false;
    user_stop_requested_ = false;
    control_pause_requested_ = false;
  }
  session_ = session;
  request_ = request;
  permission_revision_ = permission_revision;
  return true;
}
bool AssistantPageActions::Owns(const std::string& session,
                                const std::string& request) const {
  return !request_.empty() && session_ == session && request_ == request;
}
std::string_view AssistantPageActions::LiveSession() const {
  return request_.empty() ? std::string_view() : std::string_view(session_);
}
bool AssistantPageActions::CanKeepObservedTab() const {
  return !request_.empty() && !stopping_ && !busy_ && !navigation_ &&
         !pending_submission_ && !document_token_.empty() && target_tab_ &&
         MatchesObservedTab(*target_tab_, document_) && service_ && task_ &&
         ActiveTask(service_->GetTask(*task_));
}
bool AssistantPageActions::CanRetireForBrowserNavigation() const {
  return !request_.empty() && !stopping_ && !busy_ && !pending_user_yield_ &&
      !user_stop_requested_ && !control_pause_requested_ && !navigation_ && !pending_submission_ &&
      !pending_tab_command_ && !tab_command_waiting_for_ack_ &&
      (!task_ || (service_ && ActiveTask(service_->GetTask(*task_))));
}
bool AssistantPageActions::TargetsTab(const tabs::TabInterface& tab) const {
  return target_tab_.get() == &tab;
}
bool AssistantPageActions::ValidWorkspaceQuery(const base::DictValue& query) {
  const auto* operation = query.FindString("operation");
  return operation && (*operation == "observe" || *operation == "click" ||
      *operation == "fill" || *operation == "hover" || *operation == "drag" ||
      (*operation == "scroll" && !query.contains("nodeId"))) &&
      ExactQuery(query, *operation);
}
bool AssistantPageActions::HasUnfinishedWorkOutsideActiveTab() const {
  return target_tab_ && !target_tab_->IsActivated() &&
         (busy_ || pending_submission_ || navigation_);
}
bool AssistantPageActions::MatchesObservedTab(
    const tabs::TabInterface& tab, const base::DictValue& document) const {
  auto* frame = target_document_.AsRenderFrameHostIfValid();
  return frame && target_tab_.get() == &tab && tab.GetContents() &&
         tab.GetContents()->GetPrimaryMainFrame() == frame &&
         SameIdentity(document_, document);
}
bool AssistantPageActions::CanUseCreatedDocument(
    const std::string& tab_id,
    const tabs::TabInterface& tab) const {
  return MatchesCreatedDocument(tab_id, tab) &&
         (!tab.IsVisible() || HasApprovedForeground(tab));
}
bool AssistantPageActions::MatchesCreatedDocument(
    const std::string& tab_id,
    const tabs::TabInterface& tab) const {
  const auto found = created_documents_.find(tab_id);
  if (found == created_documents_.end() || stopping_ || pending_user_yield_ ||
      !found->second.contents ||
      tab.GetContents() != found->second.contents.get()) {
    return false;
  }
  auto* frame = found->second.document.AsRenderFrameHostIfValid();
  return frame && tab.GetContents()->GetPrimaryMainFrame() == frame &&
         frame->GetLastCommittedURL() == found->second.expected_url;
}
bool AssistantPageActions::HasApprovedForeground(
    const tabs::TabInterface& tab) const {
  return approved_foreground_ && approved_foreground_->selected &&
         MatchesForegroundDocument(tab);
}
bool AssistantPageActions::MatchesForegroundDocument(
    const tabs::TabInterface& tab) const {
  if (!approved_foreground_ ||
      approved_foreground_->target.get() != &tab || !tab.IsActivated() ||
      request_.empty() || stopping_ || pending_user_yield_ || !tab.GetContents()) {
    return false;
  }
  const auto* data = AssistantTabData::FromWebContents(tab.GetContents());
  if (approved_foreground_->created_target
          ? !created_documents_.contains(approved_foreground_->tab_id)
          : !data || !data->shared().contains(session_)) {
    return false;
  }
  auto* frame = approved_foreground_->document.AsRenderFrameHostIfValid();
  return frame && frame->IsRenderFrameLive() &&
         tab.GetContents()->GetPrimaryMainFrame() == frame &&
         frame->GetLastCommittedURL() == approved_foreground_->url;
}
bool AssistantPageActions::IsForegroundHandoffTarget(
    content::RenderFrameHost& frame) const {
  if (!approved_foreground_ || !approved_foreground_->selected ||
      approved_foreground_->created_target || !target_tab_ ||
      approved_foreground_->target.get() != target_tab_.get() ||
      !target_tab_->IsActivated() || !frame.IsRenderFrameLive() ||
      frame.IsErrorDocument() || !frame.GetRenderWidgetHost() ||
      frame.GetLastCommittedOrigin() != url::Origin::Create(approved_foreground_->url)) {
    return false;
  }
  auto* contents = target_tab_->GetContents();
  if (!contents || contents->GetPrimaryMainFrame() != &frame)
    return false;
  const auto* data = AssistantTabData::FromWebContents(contents);
  return data && data->shared().contains(session_);
}
bool AssistantPageActions::IsNavigationInputTarget(
    content::RenderFrameHost& frame) const {
  auto* contents = target_tab_ ? target_tab_->GetContents() : nullptr;
  const auto* original_url = document_.FindString("url");
  if (!contents || !navigation_ || !original_url || !frame.IsRenderFrameLive() ||
      frame.IsErrorDocument() || !frame.GetRenderWidgetHost() ||
      contents->GetPrimaryMainFrame() != &frame ||
      frame.GetLastCommittedURL() != navigation_->url ||
      frame.GetLastCommittedOrigin() != url::Origin::Create(GURL(*original_url))) {
    return false;
  }
  const auto* data = AssistantTabData::FromWebContents(contents);
  return data && data->shared().contains(session_);
}
bool AssistantPageActions::ConsumeApprovedSelection(
    const tabs::TabInterface* old_tab, const tabs::TabInterface* new_tab) {
  if (approved_foreground_ && !approved_foreground_->selected && old_tab && new_tab &&
      approved_foreground_->from.get() == old_tab &&
      approved_foreground_->target.get() == new_tab) {
    approved_foreground_->selected = true;
    if (HasApprovedForeground(*new_tab))
      return true;
  }
  ClearApprovedForeground();
  return false;
}
void AssistantPageActions::ClearApprovedForeground() {
  foreground_input_observer_.reset();
  approved_foreground_.reset();
}
void AssistantPageActions::RetireCreatedDocument(const std::string& tab_id) {
  created_documents_.erase(tab_id);
  if (pending_tab_command_ && *pending_tab_command_->document.FindString("tabId") == tab_id)
    InvalidateTabApproval();
}
void AssistantPageActions::InvalidateTabApproval() {
  pending_tab_command_.reset();
  tab_command_waiting_for_ack_ = false;
}
const char* AssistantPageActions::TabCloseError(
    tabs::TabInterface& tab, const base::DictValue& document) const {
  auto* contents = tab.GetContents();
  auto* window = tab.GetBrowserWindowInterface();
  auto* model = window && !window->IsDeleteScheduled()
                    ? window->GetTabStripModel() : nullptr;
  const int index = model ? model->GetIndexOfWebContents(contents) : -1;
  if (!CanUseCreatedDocument(*document.FindString("tabId"), tab) ||
      index < 0 || model->count() < 2 || !window->GetActiveTabInterface() ||
      model->IsTabPinned(index)) {
    return "scope-mismatch";
  }
  if (tab.IsVisible() || tab.IsActivated())
    return "tab-close-requires-background";
  auto title = contents->GetTitle().substr(0, 512);
  if (!title.empty() && title.back() >= 0xd800 && title.back() <= 0xdbff)
    title.pop_back();
  if (*document.FindString("title") != base::UTF16ToUTF8(title))
    return "tab-close-expired";
  if (contents->NeedToFireBeforeUnloadOrUnloadEvents()) {
    return "tab-close-requires-user";
  }
  return nullptr;
}
const char* AssistantPageActions::TabActivationError(
    tabs::TabInterface& tab,
    const base::DictValue& document,
    bool observed_shared_activation) const {
  auto* contents = tab.GetContents();
  auto* window = tab.GetBrowserWindowInterface();
  auto* data = AssistantTabData::FromWebContents(contents);
  // The Broker checked the exact grant and observation before retiring the
  // Actor. The share marker also has to be present at dispatch.
  if (!window || window->IsDeleteScheduled() || !data ||
      (data->binding() != session_ &&
       !(observed_shared_activation && data->shared().contains(session_)) &&
       !CanUseCreatedDocument(*document.FindString("tabId"), tab)) ||
      !window->GetActiveTabInterface() ||
      window->GetTabStripModel()->GetIndexOfWebContents(contents) < 0) {
    return "scope-mismatch";
  }
  auto title = contents->GetTitle().substr(0, 512);
  if (!title.empty() && title.back() >= 0xd800 && title.back() <= 0xdbff)
    title.pop_back();
  if (*document.FindString("title") != base::UTF16ToUTF8(title) ||
      *document.FindString("url") != contents->GetLastCommittedURL().spec()) {
    return "tab-activation-expired";
  }
  auto* actor_service = actor::ActorKeyedService::Get(profile_);
  auto* target_owner = actor_service ? actor_service->GetTaskFromTab(tab) : nullptr;
  if (target_owner && (!task_ || target_owner != actor_service->GetTask(*task_)))
    return "unavailable";
  return nullptr;
}
void AssistantPageActions::RunTabCommand(
    const std::string& rpc,
    tabs::TabInterface& tab,
    const base::DictValue& document,
    const base::DictValue& query,
    AssistantNativeChannel::Reply reply,
    bool observed_shared_activation) {
  const auto& operation = *query.FindString("operation");
  const auto& call_id = *query.FindString("callId");
  const bool close = IsCloseTabCommand(operation);
  const char* expired = close ? "tab-close-expired" : "tab-activation-expired";
  const bool preparing = operation == "prepare-close-tab" || operation == "prepare-activate-tab";
  auto* window = tab.GetBrowserWindowInterface();
  auto* selected = window ? window->GetActiveTabInterface() : nullptr;
  if (preparing) {
    InvalidateTabApproval();
  } else {
    if (!pending_tab_command_ || pending_tab_command_->close != close ||
        pending_tab_command_->challenge != *query.FindString("challenge") ||
        pending_tab_command_->call_id != call_id ||
        !pending_tab_command_->active || pending_tab_command_->active.get() != selected ||
        !SameIdentity(pending_tab_command_->document, document)) {
      std::move(reply).Run({}, expired);
      return;
    }
    // Consume before calling Chromium, including when revalidation refuses.
    const bool title_matches = *pending_tab_command_->document.FindString("title") == *document.FindString("title");
    InvalidateTabApproval();
    if (operation == "discard-close-tab" || operation == "discard-activate-tab") {
      std::move(reply).Run(base::DictValue().Set("discarded", true), {});
      return;
    }
    if (!title_matches) {
      std::move(reply).Run({}, expired);
      return;
    }
  }
  if (const char* error =
          close ? TabCloseError(tab, document)
                : TabActivationError(tab, document,
                                     observed_shared_activation)) {
    std::move(reply).Run({}, error);
    return;
  }
  if (preparing) {
    const auto challenge = base::Uuid::GenerateRandomV4().AsLowercaseString();
    pending_tab_command_.emplace(PendingTabCommand{close, challenge, call_id, selected->GetWeakPtr(), document.Clone()});
    auto preview = base::DictValue()
        .Set("title", *document.FindString("title"))
        .Set("origin", url::Origin::Create(tab.GetContents()->GetLastCommittedURL()).Serialize());
    std::move(reply).Run(base::DictValue().Set("challenge", challenge)
                             .Set("preview", std::move(preview)), {});
    return;
  }

  ClearObservedReference();
  owned_drag_nodes_.clear();
  auto active = selected->GetWeakPtr();
  auto target = tab.GetWeakPtr();
  auto target_document = tab.GetContents()->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  const bool retire_actor = close ? target_tab_.get() == &tab : task_.has_value();
  if (retire_actor &&
      (!task_ || !renderer_.is_bound() || !renderer_.is_connected() ||
       !service_ || !ActiveTask(service_->GetTask(*task_)) ||
       !target_tab_ || !MatchesObservedTab(*target_tab_, document_))) {
    std::move(reply).Run({}, "unavailable");
    return;
  }
  busy_ = true;
  rpc_ = rpc;
  if (!retire_actor) {
    if (close) {
      CloseTab(target, active, document, std::move(reply));
    } else {
      ActivateTab(target, active, target_document, document, std::move(reply),
                  observed_shared_activation);
    }
    return;
  }
  // Retire the physical Actor through the old Renderer ACK barrier before
  // switching foreground or closing an Actor-controlled tab.
  tab_command_waiting_for_ack_ = true;
  reply_ = std::move(reply);
  renderer_->CancelTool(*task_);
  renderer_.internal_state()->QueryVersion(base::BindOnce(
      [](base::WeakPtr<AssistantPageActions> self,
         bool close,
         bool observed_shared_activation,
         base::WeakPtr<tabs::TabInterface> tab,
         base::WeakPtr<tabs::TabInterface> active,
         content::WeakDocumentPtr target_document, base::DictValue document,
         uint32_t) {
        if (self) {
          self->FinishTabCommandAfterAck(close, observed_shared_activation, tab,
                                         active, target_document,
                                         std::move(document));
        }
      }, weak_factory_.GetWeakPtr(), close, observed_shared_activation,
         target, active, target_document, document.Clone()));
}
void AssistantPageActions::FinishTabCommandAfterAck(
    bool close,
    bool observed_shared_activation,
    base::WeakPtr<tabs::TabInterface> tab,
    base::WeakPtr<tabs::TabInterface> active,
    content::WeakDocumentPtr target_document,
    base::DictValue document) {
  if (!reply_ || stopping_) return;
  if (!tab_command_waiting_for_ack_ || pending_user_yield_ || !tab || !task_ ||
      !service_ || !ActiveTask(service_->GetTask(*task_)) ||
      !target_tab_ || !MatchesObservedTab(*target_tab_, document_)) {
    Stop(/*cancel_load=*/false);
    return;
  }
  auto reply = std::move(reply_);
  auto owner = weak_factory_.GetWeakPtr();
  const auto old_task = *task_;
  task_.reset();
  renderer_.reset();
  task_weak_factory_.InvalidateWeakPtrs();
  ClearObservation();
  if (service_ && service_->GetTask(old_task))
    service_->StopTask(old_task, actor::ActorTask::StoppedReason::kTaskComplete);
  if (!owner || !tab_command_waiting_for_ack_ || pending_user_yield_) {
    if (owner) Stop(/*cancel_load=*/false);
    std::move(reply).Run({}, "canceled");
    return;
  }
  tab_command_waiting_for_ack_ = false;
  if (close) CloseTab(tab, active, document, std::move(reply));
  else ActivateTab(tab, active, target_document, document, std::move(reply),
                   observed_shared_activation);
}
void AssistantPageActions::CloseTab(
    base::WeakPtr<tabs::TabInterface> tab,
    base::WeakPtr<tabs::TabInterface> active,
    const base::DictValue& document,
    AssistantNativeChannel::Reply reply) {
  auto* window = tab ? tab->GetBrowserWindowInterface() : nullptr;
  const char* error = window && active && window->GetActiveTabInterface() == active.get()
      ? TabCloseError(*tab, document) : "tab-close-expired";
  if (!error) {
    auto* service = actor::ActorKeyedService::Get(profile_);
    if (service && service->GetTaskFromTab(*tab)) error = "tab-close-requires-user";
  }
  if (error) {
    busy_ = false;
    rpc_.clear();
    std::move(reply).Run({}, error);
    return;
  }
  auto owner = weak_factory_.GetWeakPtr();
  auto closing = tab->GetContents()->GetWeakPtr();
  // Use the regular single-tab close path. Chrome retains its unload checks
  // and stores an entry in recently closed tabs where supported.
  window->GetTabStripModel()->CloseWebContents(
      closing.get(), TabCloseTypes::CLOSE_CREATE_HISTORICAL_TAB);
  const bool closed = !closing;
  const bool continuing = owner && !stopping_ && !pending_user_yield_;
  if (owner) {
    busy_ = false;
    rpc_.clear();
    if (!closed && continuing)
      Stop(/*cancel_load=*/false);
  }
  std::move(reply).Run(ActionResult(document, closed ? "applied" : "unknown",
                                   closed && continuing), {});
}
void AssistantPageActions::ActivateTab(
    base::WeakPtr<tabs::TabInterface> tab,
    base::WeakPtr<tabs::TabInterface> active,
    content::WeakDocumentPtr target_document,
    const base::DictValue& document,
    AssistantNativeChannel::Reply reply,
    bool observed_shared_activation) {
  auto* window = tab ? tab->GetBrowserWindowInterface() : nullptr;
  auto* frame = target_document.AsRenderFrameHostIfValid();
  const char* error = window && active && window->GetActiveTabInterface() == active.get() &&
                              frame && frame->IsRenderFrameLive() &&
                              frame == tab->GetContents()->GetPrimaryMainFrame()
                          ? TabActivationError(*tab, document, observed_shared_activation)
                          : "tab-activation-expired";
  if (error) {
    busy_ = false;
    rpc_.clear();
    std::move(reply).Run({}, error);
    return;
  }
  auto owner = weak_factory_.GetWeakPtr();
  auto target_window = window->GetWeakPtr();
  auto* model = window->GetTabStripModel();
  const bool created_target = CanUseCreatedDocument(*document.FindString("tabId"), *tab);
  const auto* data = AssistantTabData::FromWebContents(tab->GetContents());
  const bool needs_selection_confirmation = created_target ||
      (observed_shared_activation && data->binding() != session_);
  const bool changing = tab.get() != active.get();
  if (changing && needs_selection_confirmation) {
    auto* widget = frame->GetRenderWidgetHost();
    if (!widget || !user_interrupted_) {
      busy_ = false;
      rpc_.clear();
      std::move(reply).Run({}, "unavailable");
      return;
    }
    // Install before Chromium notifies observers of the selection. This
    // follows the new visible document even before the first APC observation.
    approved_foreground_.emplace(ApprovedForeground{
        *document.FindString("tabId"), active, tab, target_document,
        frame->GetLastCommittedURL(), created_target});
    foreground_input_observer_ = std::make_unique<PageInputObserver>(*this, *widget);
  }
  model->ActivateTabAt(model->GetIndexOfWebContents(tab->GetContents()));
  const bool activated = tab && target_window &&
      target_window->GetActiveTabInterface() == tab.get();
  const bool confirmed = activated && (!needs_selection_confirmation ||
      (owner && HasApprovedForeground(*tab)));
  const bool continuing = owner && !stopping_ && !pending_user_yield_;
  if (owner) {
    busy_ = false;
    rpc_.clear();
    if (!confirmed && continuing)
      Stop(/*cancel_load=*/false);
  }
  if (!confirmed || !continuing) {
    std::move(reply).Run(ActionResult(document, "unknown", false), {});
    return;
  }
  const bool same_document = target_document.AsRenderFrameHostIfValid() ==
      tab->GetContents()->GetPrimaryMainFrame() &&
      *document.FindString("url") == tab->GetContents()->GetLastCommittedURL().spec();
  auto result = ActionResult(document, same_document ? "applied" : "document-changed", true);
  if (same_document) {
    result.Set("view", base::DictValue().Set("active", true).Set("rootScroller", base::Value()));
  } else {
    result.Set("changeKind", "new-document");
  }
  std::move(reply).Run(std::move(result), {});
}
base::UnguessableToken AssistantPageActions::ExpectClickOpening(
    tabs::TabInterface& source,
    bool may_open_child,
    const std::string& workspace_child_epoch) {
  auto action = base::UnguessableToken::Create();
  click_opening_.emplace(ClickOpening{
      .action = action,
      .source = source.GetContents()->GetWeakPtr(),
      .window = source.GetBrowserWindowInterface()->GetWeakPtr(),
      .child_id = {},
      .may_open_child = may_open_child,
      .workspace_child_epoch = workspace_child_epoch});
  AssistantTabData::GetOrCreateForWebContents(source.GetContents())
      ->ExpectAttributedOpening(
          action,
          base::BindOnce(
              [](base::WeakPtr<AssistantPageActions> owner,
                 const base::UnguessableToken& action,
                 content::RenderFrameHost& opener,
                 const GURL& target_url) -> AssistantTabData::OpenedContents {
                if (!owner)
                  return {};
                return owner->ClaimClickOpening(action, opener, target_url);
              },
              weak_factory_.GetWeakPtr(), action));
  return action;
}

bool AssistantPageActions::IsCurrentClickOpening(
    const base::UnguessableToken& action) const {
  return click_opening_ && click_opening_->action == action &&
         click_opening_->source && click_opening_->window &&
         !click_opening_->window->IsDeleteScheduled() && target_tab_ &&
         target_tab_->GetContents() == click_opening_->source.get() &&
         target_tab_->GetBrowserWindowInterface() == click_opening_->window.get() &&
         target_tab_->GetProfile() == profile_ && !profile_->IsOffTheRecord() &&
         !request_.empty() && busy_ && mutation_in_flight_ &&
         !pending_user_yield_ && !stopping_ &&
         MatchesObservedTab(*target_tab_, document_) &&
         task_ && service_ && ActiveTask(service_->GetTask(*task_));
}

base::OnceCallback<void(content::WebContents&)>
AssistantPageActions::ClaimClickOpening(const base::UnguessableToken& action,
                                        content::RenderFrameHost& opener,
                                        const GURL& target_url) {
  if (!IsCurrentClickOpening(action) ||
      target_document_.AsRenderFrameHostIfValid() != &opener) {
    return {};
  }
  if (!click_opening_->may_open_child || !target_url.is_valid() ||
      !target_url.SchemeIsHTTPOrHTTPS() ||
      target_url.has_username() || target_url.has_password() ||
      target_url.spec().size() > 2048 ||
      url::Origin::Create(target_url) != opener.GetLastCommittedOrigin()) {
    click_opening_->denied = true;
    return {};
  }
  click_opening_->claimed = true;
  AssistantTabData::Creation creation;
  creation.kind = "assistant-task";
  creation.user_initiated = false;
  creation.source_tab_id = *document_.FindString("tabId");
  creation.source_session_id = session_;
  creation.source_request_id = request_;
  if (!click_opening_->workspace_child_epoch.empty()) {
    creation.source_kind = "browser-workspace";
    creation.workspace_control_epoch = click_opening_->workspace_child_epoch;
  }
  return base::BindOnce(
      [](AssistantTabData::Creation creation,
         AssistantTabData::OpenedContents on_inserted,
         content::WebContents& child) {
        // The actual child can outlive this task. Provenance cannot grant its
        // next document access if the task stops during browser insertion.
        AssistantTabData::GetOrCreateForWebContents(&child)
            ->MarkAttributedChild(std::move(creation), std::move(on_inserted));
      },
      std::move(creation),
      base::BindOnce(&AssistantPageActions::ConfirmClickOpening,
                     weak_factory_.GetWeakPtr(), action, target_url));
}

void AssistantPageActions::ConfirmClickOpening(
    const base::UnguessableToken& action,
    const GURL& target_url,
    content::WebContents& child) {
  if (!IsCurrentClickOpening(action) ||
      &child == click_opening_->source.get() ||
      child.GetBrowserContext() != profile_) {
    return;
  }
  auto* tab = tabs::TabInterface::MaybeGetFromContents(&child);
  auto* window = click_opening_->window.get();
  const auto* provenance = AssistantTabData::FromWebContents(&child);
  const auto* entry = child.GetController().GetLastCommittedEntry();
  if (!tab || tab->GetContents() != &child || tab->IsVisible() ||
      tab->GetBrowserWindowInterface() != window ||
      window->GetTabStripModel()->GetIndexOfWebContents(&child) < 0 ||
      (entry && !entry->IsInitialEntry()) ||
      !provenance || provenance->creation().kind != "assistant-task" ||
      provenance->creation().source_session_id != session_ ||
      provenance->creation().source_request_id != request_) {
    return;
  }
  const std::string id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
  if (created_documents_.emplace(id, CreatedDocument{
          child.GetWeakPtr(), 0, target_url, {}, target_document_}).second) {
    click_opening_->child_id = id;
  }
}

void AssistantPageActions::ClearClickOpening() {
  if (click_opening_ && click_opening_->source) {
    auto* data = AssistantTabData::FromWebContents(click_opening_->source.get());
    if (data)
      data->ForgetAttributedOpening(click_opening_->action);
  }
  click_opening_.reset();
}

void AssistantPageActions::OpenTab(const std::string& rpc,
                                  tabs::TabInterface& source,
                                  base::DictValue document,
                                  const GURL& destination,
                                  AssistantNativeChannel::Reply reply) {
  auto* browser_window = source.GetBrowserWindowInterface();
  if (!browser_window || browser_window->IsDeleteScheduled()) {
    std::move(reply).Run({}, "stale-document");
    return;
  }
  auto window = browser_window->GetWeakPtr();
  auto source_tab = source.GetWeakPtr();
  const auto source_document = target_document_;
  const std::string source_id = *document.FindString("tabId");
  const std::string session = session_;
  const std::string request = request_;
  auto owner = weak_factory_.GetWeakPtr();
  base::WeakPtr<tabs::TabInterface> new_tab;
  base::WeakPtr<content::WebContents> new_page;
  base::WeakPtr<content::NavigationHandle> initial_navigation;
  busy_ = true;
  rpc_ = rpc;
  {
    // Classify only the actual returned object, including when End has
    // already retired the request. Provenance does not restore authority.
    AssistantTabData::CreationScope creation_scope;
    // These are the same background-tab parameters used by AddAndReturnTabAt.
    // Keep the browser's actual initial navigation identity alongside the tab.
    NavigateParams params(window.get(), destination, ui::PAGE_TRANSITION_TYPED);
    params.disposition = WindowOpenDisposition::kNewBackgroundTab;
    params.web_app_navigation_data.emplace();
    params.web_app_navigation_data->SetNavigationCapturingForceOff(true);
    initial_navigation = Navigate(&params);
    auto* opened = params.navigated_or_inserted_contents.get();
    auto* model = window && !window->IsDeleteScheduled()
                      ? window->GetTabStripModel()
                      : nullptr;
    const int index = opened && model ? model->GetIndexOfWebContents(opened) : -1;
    auto* tab = index >= 0 ? model->GetTabAtIndex(index) : nullptr;
    if (tab && tab != source_tab.get() && tab->GetContents() == opened &&
        tab->GetProfile() == window->GetProfile() &&
        tab->GetBrowserWindowInterface() == window.get()) {
      auto* data = AssistantTabData::GetOrCreateForWebContents(opened);
      if (data->creation().kind == "pending") {
        new_tab = tab->GetWeakPtr();
        new_page = opened->GetWeakPtr();
        AssistantTabData::Creation creation;
        creation.kind = "assistant-task";
        creation.user_initiated = false;
        creation.source_tab_id = source_id;
        creation.source_session_id = session;
        creation.source_request_id = request;
        data->SetCreation(std::move(creation));
      }
    }
  }
  const bool confirmed = owner && !stopping_ && !pending_user_yield_ &&
                         Owns(session, request) && window &&
                         !window->IsDeleteScheduled() && source_tab &&
                         source_tab->GetBrowserWindowInterface() == window.get() &&
                         source_document.AsRenderFrameHostIfValid() &&
                         MatchesObservedTab(*source_tab, document) && new_tab &&
                         new_page && new_tab->GetContents() == new_page.get() &&
                         new_tab->GetBrowserWindowInterface() == window.get();
  auto result = ActionResult(document, confirmed ? "applied" : "unknown",
                             confirmed);
  if (confirmed) {
    const std::string tab_id =
        "tab-" + base::NumberToString(new_tab->GetHandle().raw_value());
    result.Set("createdTabId", tab_id);
    if (initial_navigation && initial_navigation->GetWebContents() == new_page.get()) {
      created_documents_.emplace(tab_id, CreatedDocument{
          new_page, initial_navigation->GetNavigationId(), destination, {},
          std::nullopt});
    }
  }
  if (owner) {
    busy_ = false;
    rpc_.clear();
    if (!confirmed && Owns(session, request)) {
      // The browser call has already run. Retire this request so an unknown
      // result cannot lead to a second open from the same work slot.
      Stop(/*cancel_load=*/false);
    }
  }
  std::move(reply).Run(std::move(result), {});
}
bool AssistantPageActions::StoppedFor(const std::string& session,
                                      const std::string& request) const {
  return !stopped_request_.empty() && stopped_session_ == session &&
         stopped_request_ == request;
}
bool AssistantPageActions::SessionMatches(const std::string& session) const {
  return request_.empty() || session_ == session;
}
void AssistantPageActions::ObservePageInput(content::RenderFrameHost& frame) {
  if (!user_interrupted_) {
    return;
  }
  auto* widget = frame.GetRenderWidgetHost();
  if (!widget) {
    page_input_observer_.reset();
  } else if (!page_input_observer_ || !page_input_observer_->Observes(widget)) {
    page_input_observer_ = std::make_unique<PageInputObserver>(*this, *widget);
  }
}
void AssistantPageActions::SetWorkspaceTakeover(base::RepeatingClosure takeover) {
  workspace_takeover_ = std::move(takeover);
}
void AssistantPageActions::PauseWorkspace(base::OnceCallback<void(bool)> acknowledged) {
  if (!workspace_takeover_ || request_.empty() || stopping_ || workspace_pause_ack_) {
    std::move(acknowledged).Run(false);
    return;
  }
  // Pause synchronously completes Act before cancel/state change. Seal first,
  // invalidate old observations, and leave the real request/task alive.
  control_pause_requested_ = true;
  workspace_pause_acknowledged_ = false;
  workspace_pause_ack_ = std::move(acknowledged);
  weak_factory_.InvalidateWeakPtrs();
  ClearObservedControls();
  auto owner = lifetime_weak_factory_.GetWeakPtr();
  auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
  if (task && !task->IsUnderUserControl()) task->Pause(false);
  if (!owner || stopping_) return;
  auto* frame = content::RenderFrameHost::FromID(target_frame_);
  if (!task || !frame || !frame->IsRenderFrameLive()) {
    WorkspacePauseAcknowledged(true);
    return;
  }
  if (!renderer_.is_bound() || !renderer_.is_connected()) {
    WorkspacePauseAcknowledged(false);
    return;
  }
  renderer_.set_disconnect_handler(base::BindOnce(
      &AssistantPageActions::WorkspacePauseAcknowledged, owner, false));
  renderer_.internal_state()->QueryVersion(base::BindOnce(
      [](base::WeakPtr<AssistantPageActions> self, uint32_t) {
        if (self && self->control_pause_requested_ && !self->stopping_)
          self->WorkspacePauseAcknowledged(true);
      }, owner));
}
void AssistantPageActions::WorkspacePauseAcknowledged(bool stopped) {
  if (!workspace_pause_ack_ || stopping_) return;
  workspace_pause_acknowledged_ = stopped;
  auto acknowledged = std::move(workspace_pause_ack_);
  auto owner = lifetime_weak_factory_.GetWeakPtr();
  if (reply_) Complete("unknown", stopped, "kTaskPaused");
  if (owner) std::move(acknowledged).Run(stopped);
}
bool AssistantPageActions::ResumeWorkspace() {
  if (!workspace_takeover_ || !control_pause_requested_ ||
      !workspace_pause_acknowledged_ || workspace_pause_ack_ || stopping_ ||
      request_.empty() || busy_) return false;
  auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
  if (task && !task->IsUnderUserControl()) return false;
  control_pause_requested_ = false;
  workspace_pause_acknowledged_ = false;
  // Ref/node proof stays invalid until a fresh real observe.
  ClearObservedControls();
  if (task) task->Resume();
  return true;
}
bool AssistantPageActions::ResumeStoppedWorkspace(
    const std::string& session, const std::string& request) {
  if (!idle() || !StoppedFor(session, request) || user_stop_requested_) return false;
  control_pause_requested_ = false;
  return true;
}
void AssistantPageActions::YieldForPageInput(
    const content::RenderWidgetHost& widget,
    const blink::WebInputEvent& event) {
  if (pending_user_yield_ || stopping_ || request_.empty()) {
    return;
  }
  if (workspace_takeover_) {
    if (event.GetType() == blink::WebInputEvent::Type::kMouseDown)
      workspace_takeover_.Run();
    return;
  }
  auto* foreground = approved_foreground_ ? approved_foreground_->target.get() : nullptr;
  // A browser observer can forward real input after B becomes active but
  // before the Broker has consumed the selection. Input revocation needs the
  // exact document/widget, not that later permission confirmation.
  const bool from_foreground = foreground && foreground_input_observer_ &&
      foreground_input_observer_->Observes(&widget) && MatchesForegroundDocument(*foreground);
  auto* tab = from_foreground ? foreground : target_tab_.get();
  if (!tab || !tab->IsActivated() || !tab->IsVisible()) return;
  auto* frame = from_foreground ? approved_foreground_->document.AsRenderFrameHostIfValid()
                               : target_document_.AsRenderFrameHostIfValid();
  auto* contents = tab->GetContents();
  auto* handoff = navigation_ && target_tab_.get() == tab
      ? navigation_->input_document.AsRenderFrameHostIfValid() : nullptr;
  const bool from_handoff = handoff && page_input_observer_ &&
      page_input_observer_->Observes(&widget) &&
      IsNavigationInputTarget(*handoff);
  if (from_handoff)
    frame = handoff;
  // NavigationTarget proves the current physical same-document destination.
  // The renderer ACK can precede pins; that unobserved window must yield too.
  const bool ready_same_document_handoff = navigation_ &&
      navigation_->kind == Navigation::Kind::kSameDocument &&
      NavigationInputStopped() && NavigationTarget(session_).has_value();
  const bool unobserved_foreground = from_handoff ||
      (from_foreground &&
       (target_tab_.get() != foreground || document_token_.empty())) ||
      (tab == target_tab_.get() &&
       (AcknowledgedHandoffDocument(session_, request_) ||
        ready_same_document_handoff));
  const bool pointer_down =
      event.GetType() == blink::WebInputEvent::Type::kMouseDown;
  bool may_submit_by_key = false;
  if (pending_submission_ &&
      event.GetType() == blink::WebInputEvent::Type::kRawKeyDown) {
    // A focused submit button is not editable. Its activation can still
    // submit the form without changing the document or the preview values.
    const auto& key = static_cast<const blink::WebKeyboardEvent&>(event);
    may_submit_by_key = key.windows_key_code == ui::VKEY_RETURN ||
                        key.windows_key_code == ui::VKEY_SPACE;
  }
  if (!frame || !contents || contents->GetPrimaryMainFrame() != frame ||
      frame->GetRenderWidgetHost() != &widget ||
      (pointer_down ? !unobserved_foreground && !mutation_in_flight_ && !pending_submission_ &&
                          !pending_tab_command_ && !tab_command_waiting_for_ack_
                    : !may_submit_by_key &&
                          !contents->IsFocusedElementEditable())) {
    return;
  }
  // Seal new proposals before leaving the widget's input dispatch stack.
  // Actor shutdown can run observers and must happen outside that stack.
  pending_user_yield_ = true;
  user_stop_requested_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE,
      base::BindOnce([](base::WeakPtr<AssistantPageActions> owner,
                        const std::string& session, const std::string& request) {
        if (!owner) return;
        const auto notify = owner->user_interrupted_;
        // Navigation or End may already have stopped this exact request. The
        // captured event still belongs to it, even if the runner now has a
        // different owner. Only the old owner is eligible for a further stop.
        if (owner->pending_user_yield_ && owner->Owns(session, request))
          owner->Stop(/*cancel_load=*/false);
        notify.Run(session, request);
      }, lifetime_weak_factory_.GetWeakPtr(), session_, request_));
}
void AssistantPageActions::Run(const std::string& rpc,
                               tabs::TabInterface& tab,
                               base::DictValue document,
                               const base::DictValue& query,
                               AssistantNativeChannel::Reply reply,
                               bool background_value_control,
                               bool may_open_child,
                               bool observed_shared_activation,
                                bool workspace_hover,
                                const std::string& workspace_child_epoch) {
  const auto* operation = query.FindString("operation");
  // Only the Broker's owned-workspace path supplies this trusted caller bit.
  // The legacy shared-page protocol must not acquire a new action implicitly.
  if (!workspace_hover && ((operation && *operation == "hover") ||
                           query.contains("clickCount"))) {
    std::move(reply).Run({}, "protocol-error");
    return;
  }
  if (pending_user_yield_ || control_pause_requested_) {
    std::move(reply).Run({}, "canceled");
    return;
  }
  if (request_.empty() || stopping_ || busy_) {
    std::move(reply).Run({}, "unavailable");
    return;
  }
  if (!operation || !ExactQuery(query, *operation)) {
    std::move(reply).Run({}, "protocol-error");
    return;
  }
  if (workspace_takeover_ && *operation != "observe" && document_token_.empty()) {
    std::move(reply).Run({}, "observation-required");
    return;
  }
  if (*operation != "approved-submit" && *operation != "discard-submit")
    pending_submission_.reset();
  const bool tab_command = IsCloseTabCommand(*operation) || IsActivateTabCommand(*operation);
  if (!tab_command)
    InvalidateTabApproval();
  auto* frame = tab.GetContents()->GetPrimaryMainFrame();
  if (!frame || !frame->IsRenderFrameLive() ||
      !frame->GetLastCommittedURL().SchemeIsHTTPOrHTTPS()) {
    std::move(reply).Run({}, "unsupported-page");
    return;
  }
  if (tab_command) {
    RunTabCommand(rpc, tab, document, query, std::move(reply),
                  observed_shared_activation);
    return;
  }
  if (*operation == "observe") {
    auto* service = actor::ActorKeyedService::Get(profile_);
    auto* existing = service && service_.get() == service && task_
                         ? service->GetTask(*task_)
                         : nullptr;
    auto* occupied = service ? service->GetTaskFromTab(tab) : nullptr;
    if (!service || (occupied && occupied != existing)) {
      std::move(reply).Run({}, "unavailable");
      return;
    }
    const bool same_document = existing &&
        target_document_.AsRenderFrameHostIfValid() == frame &&
        SameIdentity(document_, document);
    // A new target does not revoke the user's pause/stop. Only a new explicitly
    // admitted action turn may create a replacement after external termination.
    if ((task_ && !existing) ||
        (existing && (existing->GetState() == actor::ActorTask::State::kPausedByUser ||
         existing->GetState() == actor::ActorTask::State::kPausedByActor ||
         existing->GetState() == actor::ActorTask::State::kWaitingOnUser ||
         existing->GetState() == actor::ActorTask::State::kCancelled ||
         existing->GetState() == actor::ActorTask::State::kFailed ||
         existing->GetState() == actor::ActorTask::State::kFinished)) ||
        (renderer_.is_bound() && !renderer_.is_connected())) {
      if (existing && existing->IsUnderUserControl()) {
        control_pause_requested_ = true;
        user_stop_requested_ = existing->GetState() == actor::ActorTask::State::kPausedByUser;
      }
      Stop();
      std::move(reply).Run({}, "canceled");
      return;
    }
    const bool reuse = same_document && occupied == existing &&
        (existing->GetState() == actor::ActorTask::State::kReflecting ||
         existing->GetState() == actor::ActorTask::State::kCreated);
    const auto target_tab = tab.GetWeakPtr();
    const auto observing_document = frame->GetWeakDocumentPtr();
    const auto actor_service = service->GetWeakPtr();
    const auto target_is_live = [&]() {
      auto* observed_frame = observing_document.AsRenderFrameHostIfValid();
      return actor_service && target_tab && observed_frame &&
             target_tab->GetContents() &&
             target_tab->GetContents()->GetPrimaryMainFrame() == observed_frame;
    };
    // Actor state changes can synchronously notify browser UI observers. Occupy
    // the existing RPC slot before them, as for tab activation above.
    busy_ = true;
    rpc_ = rpc;
    // Invalidate callbacks from an earlier observation/task before reusing the
    // holder, even when that earlier APC request ignored its cancellation.
    weak_factory_.InvalidateWeakPtrs();
    if (!reuse)
      task_weak_factory_.InvalidateWeakPtrs();
    auto owner = weak_factory_.GetWeakPtr();
    if (!reuse && service_ && task_ && service_->GetTask(*task_))
      service_->StopTask(*task_,
                         actor::ActorTask::StoppedReason::kTaskComplete);
    if (!owner) { std::move(reply).Run({}, "canceled"); return; }
    if (!target_is_live()) {
      Stop();
      std::move(reply).Run({}, "stale-document");
      return;
    }
    service_ = actor_service;
    if (user_interrupted_ && !task_changes_) {
      task_changes_.emplace(service_->AddTaskStateChangedCallback(base::BindRepeating(
          [](AssistantPageActions* self, actor::ActorTask& changed) {
            if (!self->task_ || *self->task_ != changed.id() || self->request_.empty() ||
                changed.GetState() != actor::ActorTask::State::kPausedByUser) return;
            if (self->workspace_takeover_) {
              if (!self->control_pause_requested_) self->workspace_takeover_.Run();
              return;
            }
            self->user_stop_requested_ = true;
            // Leave Actor's state notification stack before cancelling it. This
            // is an explicit handoff-button pause, never ordinary page input.
            base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
                base::BindOnce([](base::WeakPtr<AssistantPageActions> owner,
                                  std::string session, std::string request) {
                  if (!owner) return;
                  auto notify = owner->user_interrupted_;
                  // An intervening tool may already have sealed the old gate.
                  // Never apply the old pause to a newer request on this runner.
                  if (owner->Owns(session, request)) owner->InterruptByUser(session);
                  if (notify) notify.Run(session, request);
                }, self->lifetime_weak_factory_.GetWeakPtr(), self->session_, self->request_));
          }, base::Unretained(this))));
    }
    if (!reuse && service_->GetTaskFromTab(*target_tab)) {
      busy_ = false;
      rpc_.clear();
      std::move(reply).Run({}, "unavailable");
      return;
    }
    if (!reuse) {
      actor::TaskSourceInfo source(actor::TaskSourceInfo::Client::kAegis,
                                   request_);
      source.preserve_page_visibility = true;
      const auto created = actor_service->CreateTaskWithOwnedPolicyChecker(
          source,
          std::make_unique<PagePolicy>(*frame, base::BindRepeating(
              [](base::WeakPtr<AssistantPageActions> self, const GURL& url,
                 bool original_url) {
                if (!self || !self->navigation_ || !self->busy_ || self->stopping_)
                  return original_url;
                // A method-preserving redirect cannot resend to the original
                // page just because that URL ordinarily allows observation.
                if (self->navigation_->ineligible_form_redirect)
                  return false;
                return original_url ||
                       (self->navigation_->url == url && url.SchemeIsHTTPOrHTTPS() &&
                        (self->navigation_->kind == Navigation::Kind::kNewDocument ||
                         (self->target_document_.AsRenderFrameHostIfValid() && self->target_tab_ &&
                          self->target_tab_->GetContents()->GetPrimaryMainFrame() ==
                              self->target_document_.AsRenderFrameHostIfValid())));
              }, task_weak_factory_.GetWeakPtr())), nullptr, nullptr);
      if (!owner) {
        if (actor_service && !created.is_null() && actor_service->GetTask(created))
          actor_service->StopTask(created, actor::ActorTask::StoppedReason::kStoppedByUser);
        std::move(reply).Run({}, "canceled");
        return;
      }
      task_ = created;
    }
    if (!target_is_live()) {
      Stop();
      std::move(reply).Run({}, "stale-document");
      return;
    }
    if (task_->is_null() || !actor_service->GetTask(*task_)) {
      task_.reset();
      busy_ = false;
      rpc_.clear();
      std::move(reply).Run({}, "unavailable");
      return;
    }
    renderer_.reset();
    frame->GetRemoteAssociatedInterfaces()->GetInterface(&renderer_);
    renderer_.set_disconnect_handler(base::BindOnce(
        &AssistantPageActions::Disconnected, weak_factory_.GetWeakPtr()));
    target_document_ = frame->GetWeakDocumentPtr();
    target_frame_ = frame->GetGlobalId();
    target_tab_ = tab.GetWeakPtr();
    ObservePageInput(*frame);
    navigation_.reset();
    navigation_candidate_ = false;
    document_ = std::move(document);
    nodes_.clear();
    owned_drag_nodes_.clear();
    click_restrictions_.clear();
    text_target_relations_complete_ = false;
    view_.clear();
    pending_submission_.reset();
  ClearObservedReference();
  owned_drag_nodes_.clear();
    document_token_.clear();
    rpc_ = rpc;
    reply_ = std::move(reply);
    busy_ = true;
    service_->RequestTabObservation(
        *target_tab, *task_, std::nullopt,
        base::BindOnce(&AssistantPageActions::Observed,
                       weak_factory_.GetWeakPtr(),
                       !background_value_control &&
                           query.FindBool("offscreenLinkHints") == true,
                       /*capture_scroll_containers=*/ !background_value_control));
    return;
  }
  // Broker already admitted this owner with the current document/read grant
  // and exact user permission epoch. Begin does not manufacture an observation;
  // a wholly empty holder needs one before input, including in a later turn.
  // A lost Actor or pending navigation/stop retains other execution facts and
  // must still fail closed below (or at Run's stopping/busy entry gate).
  const bool empty_observation = !task_ && !renderer_.is_bound() &&
      document_.empty() && nodes_.empty() && view_.empty() && ref_.empty() &&
      document_token_.empty() && !target_tab_ &&
      !target_document_.AsRenderFrameHostIfValid() && !navigation_ &&
      !mutation_in_flight_;
  const bool waiting_for_observation =
      AcknowledgedHandoffDocument(session_, request_) &&
      MatchesObservedTab(tab, document);
  if (empty_observation || waiting_for_observation) {
    std::move(reply).Run({}, "observation-required");
    return;
  }
  if (!task_ || !service_ || !service_->GetTask(*task_) ||
      !target_document_.AsRenderFrameHostIfValid() ||
      target_document_.AsRenderFrameHostIfValid() != frame ||
      !SameIdentity(document_, document)) {
    std::move(reply).Run({}, "stale-document");
    return;
  }
  if (auto* occupied = service_->GetTaskFromTab(tab);
      occupied && occupied != service_->GetTask(*task_)) {
    std::move(reply).Run({}, "unavailable");
    return;
  }
  if (*operation == "open-tab") {
    const GURL destination(*query.FindString("url"));
    if (!destination.is_valid() || !destination.SchemeIsHTTPOrHTTPS() ||
        destination.has_username() || destination.has_password() ||
        url::Origin::Create(destination) != frame->GetLastCommittedOrigin()) {
      std::move(reply).Run({}, "unsupported-page");
      return;
    }
    if (tab.GetContents()->IsLoading() || !ActiveTask(service_->GetTask(*task_))) {
      std::move(reply).Run({}, "unavailable");
      return;
    }
    OpenTab(rpc, tab, std::move(document), destination, std::move(reply));
    return;
  }
  if (*operation == "reload" || *operation == "traverse-history") {
    auto* contents = tab.GetContents();
    auto& controller = contents->GetController();
    if (contents->IsLoading() || controller.GetPendingEntry() ||
        !ActiveTask(service_->GetTask(*task_))) {
      std::move(reply).Run({}, "unavailable");
      return;
    }
    const bool reload = *operation == "reload";
    const int delta = reload ? 0 : *query.FindInt("delta");
    if (!reload && delta == 0) {
      std::move(reply).Run(ActionResult(document, "applied", true), {});
      return;
    }
    const int64_t index =
        static_cast<int64_t>(controller.GetLastCommittedEntryIndex()) + delta;
    const auto* current = controller.GetLastCommittedEntry();
    const auto* entry = index >= 0 && index < controller.GetEntryCount()
        ? controller.GetEntryAtIndex(static_cast<int>(index))
        : nullptr;
    if (!entry || !current) {
      std::move(reply).Run({}, "invalid-target");
      return;
    }
    const GURL& destination = entry->GetURL();
    if (!destination.SchemeIsHTTPOrHTTPS() ||
        destination.has_username() || destination.has_password() ||
        url::Origin::Create(destination) != frame->GetLastCommittedOrigin() ||
        (reload && destination != frame->GetLastCommittedURL()) ||
        !content::NavigationEntryOnlyHasGetRequests(*entry)) {
      std::move(reply).Run({}, "unsupported-page");
      return;
    }
    if (actor::HistoryNavigationRequiresForeground(tab)) {
      std::move(reply).Run({}, "foreground-required");
      return;
    }
    navigation_ = Navigation{.kind = Navigation::Kind::kNewDocument,
                             .id = 0,
                             .url = destination,
                             .explicitly_requested = true,
                             .expected_history_entry_id = entry->GetUniqueID()};
    const actor::BrowserHistoryNavigation target{
        reload ? actor::BrowserHistoryNavigation::Operation::kReload
               : actor::BrowserHistoryNavigation::Operation::kTraverse,
        frame->GetWeakDocumentPtr(), frame->GetLastCommittedURL(),
        current->GetUniqueID(), static_cast<int>(index), entry->GetUniqueID()};
    auto action = std::make_unique<actor::NavigateToolRequest>(
        actor::ActorSurfaceHandle::From(tab.GetHandle()), destination,
        base::BindRepeating(&AssistantPageActions::ConfirmExplicitNavigationStart,
                            weak_factory_.GetWeakPtr()),
        target);
    DispatchAction(rpc, tab, std::move(action), /*may_navigate=*/true,
                   std::move(reply));
    return;
  }
  if (*operation == "navigate") {
    const GURL destination(*query.FindString("url"));
    // The first browser navigation path is limited to the already-approved
    // origin and the non-activating Actor implementation. Cross-origin reads
    // and writes require separately established task scope.
    if (!destination.is_valid() || !destination.SchemeIsHTTPOrHTTPS() ||
        destination.has_username() || destination.has_password() ||
        url::Origin::Create(destination) != frame->GetLastCommittedOrigin() ||
        (destination == frame->GetLastCommittedURL() && !destination.has_ref()) ||
        !base::FeatureList::IsEnabled(actor::kGlicNavigateUsingLoadURL)) {
      std::move(reply).Run({}, "unsupported-page");
      return;
    }
    if (tab.GetContents()->IsLoading() || !ActiveTask(service_->GetTask(*task_))) {
      std::move(reply).Run({}, "unavailable");
      return;
    }
    navigation_ = Navigation{.kind = Navigation::Kind::kNewDocument,
                             .id = 0,
                             .url = destination,
                             .explicitly_requested = true};
    auto action = std::make_unique<actor::NavigateToolRequest>(
        actor::ActorSurfaceHandle::From(tab.GetHandle()), destination,
        base::BindRepeating(&AssistantPageActions::ConfirmExplicitNavigationStart,
                            weak_factory_.GetWeakPtr()));
    DispatchAction(rpc, tab, std::move(action), /*may_navigate=*/true,
                   std::move(reply));
    return;
  }
  if (*operation == "approved-submit" || *operation == "discard-submit") {
    if (!pending_submission_ ||
        pending_submission_->challenge != *query.FindString("challenge") ||
        pending_submission_->call_id != *query.FindString("callId")) {
      std::move(reply).Run({}, "submission-expired");
      return;
    }
    const int enter_node_id = pending_submission_->enter_node_id;
    auto approved = std::move(pending_submission_->preview);
    pending_submission_.reset();  // Consume before dispatch, including failures.
    if (*operation == "discard-submit") {
      submission_denied_ = true;
      std::move(reply).Run(base::DictValue().Set("discarded", true), {});
      return;
    }
    const auto* window = tab.GetBrowserWindowInterface();
    if (submission_denied_ || !ActiveTask(service_->GetTask(*task_)) ||
        (enter_node_id && (!window || !window->IsActive() ||
                           !tab.IsVisible() || !tab.IsActivated())) ||
        !target_tab_ || target_tab_->GetContents()->GetPrimaryMainFrame() != frame) {
      std::move(reply).Run({}, "submission-expired");
      return;
    }
    if (workspace_hover) { std::move(reply).Run({}, "submission-unavailable");return; }
    if (approved->method == "POST")
      approved_post_destination_.emplace(approved->destination);
    if (enter_node_id) {
      auto action = std::make_unique<actor::TypeToolRequest>(actor::ActorSurfaceHandle::From(tab.GetHandle()),
          actor::PageTarget(actor::DomNode{enter_node_id, document_token_}),
          "", false, actor::TypeToolRequest::Mode::kAppend);
      action->aegis_enter_fingerprint = approved->fingerprint;
      DispatchAction(rpc, tab, std::move(action), true, std::move(reply));
      return;
    }
    actor::ClickToolRequest::ApprovedSubmission binding{
        approved->submitter_node_id, approved->form_node_id,
        approved->document_token, approved->fingerprint};
    auto action = std::make_unique<actor::ClickToolRequest>(actor::ActorSurfaceHandle::From(tab.GetHandle()),
        actor::PageTarget(actor::DomNode{approved->submitter_node_id, document_token_}),
        actor::mojom::ClickType::kLeft, actor::mojom::ClickCount::kSingle,
        false, std::nullopt, false, true, std::move(binding));
    DispatchAction(rpc, tab, std::move(action), true, std::move(reply));
    return;
  }
  // A consumed/mismatched observation is not a document or grant revocation.
  // No Actor action has been dispatched; permit a new explicit observation.
  if (ref_.empty() || *query.FindString("ref") != ref_) {
    std::move(reply).Run({}, "observation-required");
    return;
  }
  std::unique_ptr<actor::ToolRequest> action;
  bool current_native_value_feedback = false;
  bool guarded_foreground_fill = false;
  const bool preparing = *operation == "prepare-submit";
  const bool preparing_enter = *operation == "prepare-enter";
  if (*operation == "hover") {
    const int id = *query.FindInt("nodeId");
    const auto node = std::ranges::find_if(nodes_, [id](const base::Value& item) {
      return item.GetDict().FindInt("node_id") == id;
    });
    if (node == nodes_.end() ||
        node->GetDict().FindBool("in_viewport") != true ||
        node->GetDict().FindBool("is_disabled").value_or(false)) {
      std::move(reply).Run({}, "invalid-target");
      return;
    }
    if (node->GetDict().FindBool("is_sensitive_control").value_or(false)) {
      std::move(reply).Run(
          PolicyRefusal(document_, ActionPolicyReason::kSensitiveControl), {});
      return;
    }
    // Hover the observed node itself. A click-target ancestor is a different
    // pointer location, and can reveal a different menu or trigger page code.
    action = std::make_unique<actor::MoveMouseToolRequest>(
        actor::ActorSurfaceHandle::From(tab.GetHandle()), actor::PageTarget(actor::DomNode{id, document_token_}));
  } else if (*operation == "click" || preparing || preparing_enter || *operation == "fill" ||
      *operation == "select") {
    int id = *query.FindInt("nodeId");
    auto node = std::ranges::find_if(nodes_, [id](const base::Value& item) {
      return item.GetDict().FindInt("node_id") == id;
    });
    const auto* selected = node == nodes_.end() ? nullptr : &node->GetDict();
    if ((*operation == "click" || preparing) && node != nodes_.end() &&
        !(query.FindString("button") && *query.FindString("button") == "right")) {
      id = node->GetDict().FindInt("click_target_node_id").value_or(id);
      node = std::ranges::find_if(nodes_, [id](const base::Value& item) {
        return item.GetDict().FindInt("node_id") == id;
      });
    }
    if (node == nodes_.end()) {
      // Document, task and ref are still valid. A target absent from this
      // observation is a correctable pre-dispatch rejection, not navigation.
      std::move(reply).Run({}, "invalid-target");
      return;
    }
    if (node->GetDict().FindBool("is_sensitive_control").value_or(false)) {
      std::move(reply).Run(
          PolicyRefusal(document_, ActionPolicyReason::kSensitiveControl), {});
      return;
    }
    if (*operation == "click" || preparing) {
      const auto restricted = click_restrictions_.find(*query.FindInt("nodeId"));
      const auto target_restricted = click_restrictions_.find(id);
      if (restricted != click_restrictions_.end() || target_restricted != click_restrictions_.end()) {
        const bool sensitive =
            (restricted != click_restrictions_.end() && restricted->second == agent::ObservedClickRestriction::kSensitiveControl) ||
            (target_restricted != click_restrictions_.end() && target_restricted->second == agent::ObservedClickRestriction::kSensitiveControl);
        if (sensitive || !preparing) {
          std::move(reply).Run(PolicyRefusal(document_, sensitive
              ? ActionPolicyReason::kSensitiveControl : ActionPolicyReason::kSubmitControl), {});
          return;
        }
      }
    }
    const auto& value = node->GetDict();
    const int type = value.FindInt("form_control_type").value_or(-1);
    if (preparing_enter) {
      if (background_value_control || !tab.IsVisible() || !tab.IsActivated()) {
        std::move(reply).Run({}, "foreground-required");
        return;
      }
      if (submission_denied_ ||
          !text_target_relations_complete_ ||
          !ActiveTask(service_->GetTask(*task_)) ||
          (type != optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_SEARCH &&
           type != optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TEXT) ||
          value.FindBool("in_viewport") != true ||
          value.FindBool("is_disabled") == true) {
        std::move(reply).Run({}, "submission-unavailable");
        return;
      }
      ClearObservedReference();
      owned_drag_nodes_.clear();
      rpc_ = rpc;
      reply_ = std::move(reply);
      busy_ = true;
      renderer_->GetAegisSubmissionPreview(
          id, frame->GetLastCommittedURL().spec(), /*enter=*/true,
          base::BindOnce(&AssistantPageActions::SubmissionPrepared,
              weak_factory_.GetWeakPtr(), *query.FindString("callId"), id));
      return;
    }
    if (*operation == "click" || preparing) {
      auto refusal = ClickPolicyReason(value);
      // A text-to-control alias supplies the physical Actor target; it must
      // never discard the selected text's original sensitive semantics.
      if (selected && selected != &value) {
        auto selected_refusal = ClickPolicyReason(*selected);
        if (!refusal || selected_refusal == ActionPolicyReason::kSensitiveControl)
          refusal = selected_refusal;
      }
      if (refusal && (!preparing || *refusal == ActionPolicyReason::kSensitiveControl)) {
        std::move(reply).Run(PolicyRefusal(document_, *refusal), {});
        return;
      }
    }
    if (preparing) {
      if (submission_denied_ || !text_target_relations_complete_ ||
          !ActiveTask(service_->GetTask(*task_)) ||
          (type != optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT &&
           type != optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_SUBMIT)) {
        std::move(reply).Run({}, "submission-unavailable");
        return;
      }
      ClearObservedReference();
  owned_drag_nodes_.clear();  // Prepare is single-use; no old observation can race it.
      rpc_ = rpc;
      reply_ = std::move(reply);
      busy_ = true;
      renderer_->GetAegisSubmissionPreview(id, frame->GetLastCommittedURL().spec(),
          /*enter=*/false,
          base::BindOnce(&AssistantPageActions::SubmissionPrepared,
              weak_factory_.GetWeakPtr(), *query.FindString("callId"), 0));
      return;
    }
    if (*operation == "fill" &&
        type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_PASSWORD) {
      std::move(reply).Run(
          PolicyRefusal(document_, ActionPolicyReason::kSensitiveControl),
          {});
      return;
    }
    if (*operation == "fill") {
      using namespace optimization_guide::proto;
      switch (type) {
        case FORM_CONTROL_TYPE_CONTENT_EDITABLE:
        case FORM_CONTROL_TYPE_INPUT_EMAIL:
        case FORM_CONTROL_TYPE_INPUT_DATE:
        case FORM_CONTROL_TYPE_INPUT_RANGE:
        case FORM_CONTROL_TYPE_INPUT_NUMBER:
        case FORM_CONTROL_TYPE_INPUT_SEARCH:
        case FORM_CONTROL_TYPE_INPUT_TELEPHONE:
        case FORM_CONTROL_TYPE_INPUT_TEXT:
        case FORM_CONTROL_TYPE_INPUT_URL:
        case FORM_CONTROL_TYPE_TEXT_AREA:
          break;
        default:
          std::move(reply).Run({}, "invalid-target");
          return;
      }
    }
    std::optional<std::string> expected_background_selection;
    if (*operation == "select") {
      const auto* options = value.FindList("select_options");
      const auto* requested = query.FindString("value");
      size_t matches = 0;
      bool selection_known = true;
      bool selectable =
          type == optimization_guide::proto::FORM_CONTROL_TYPE_SELECT_ONE &&
          !value.FindBool("is_disabled").value_or(false) &&
          value.FindBool("options_incomplete") == false && options &&
          options->size() <= agent::kMaxObservationSelectOptions;
      if (options) {
        for (const auto& option : *options) {
          const auto& o = option.GetDict();
          const auto* actual = o.FindString("value");
          // Missing and sanitized/truncated values are not exact selectors.
          if (!actual || o.FindBool("value_incomplete").value_or(false))
            selectable = false;
          if (actual && *actual == *requested) {
            ++matches;
            selectable &= o.FindBool("is_disabled") == false;
          }
          if (background_value_control) {
            const auto selected_state = o.FindBool("is_selected");
            if (!selected_state || (*selected_state && expected_background_selection)) {
              selection_known = false;
            } else if (*selected_state && actual) {
              expected_background_selection = *actual;
            }
          }
        }
      }
      if (!selectable || matches != 1) {
        std::move(reply).Run({}, "invalid-target");
        return;
      }
      if (background_value_control &&
          (!selection_known || !expected_background_selection)) {
        std::move(reply).Run({}, "foreground-required");
        return;
      }
    }
    if (workspace_hover && (*operation=="click" || *operation=="fill")) {
      auto ticket=base::DictValue().Set("playwrightNode",id);
      if (*operation=="fill") {
        const auto* previous=value.FindString("field_value");
        if (!IsBackgroundTextControl(type) || !previous || value.FindBool("field_value_incomplete").value_or(false) ||
            value.FindBool("is_disabled").value_or(false)) {
          std::move(reply).Run({}, "invalid-target");return;
        }
        ticket.Set("expectedValue",*previous);
      }
      ClearObservedReference();
      std::move(reply).Run(std::move(ticket),{});return;
    }
    const actor::PageTarget target(actor::DomNode{id, document_token_});
    if (*operation == "click") {
      const bool right = query.FindString("button") &&
                         *query.FindString("button") == "right";
      std::optional<base::UnguessableToken> window_open_action;
      if (!right)
        window_open_action = ExpectClickOpening(tab, may_open_child, workspace_child_epoch);
      std::optional<base::WeakPtr<BrowserWindowInterface>> foreground_window;
      if (approved_foreground_ && approved_foreground_->created_target &&
          approved_foreground_->target.get() == &tab) {
        auto* window = tab.GetBrowserWindowInterface();
        foreground_window =
            window ? window->GetWeakPtr() : base::WeakPtr<BrowserWindowInterface>();
      }
      action = std::make_unique<actor::ClickToolRequest>(
          actor::ActorSurfaceHandle::From(tab.GetHandle()), target, right ? actor::mojom::ClickType::kRight
                                         : actor::mojom::ClickType::kLeft,
          query.FindInt("clickCount") == 2 ? actor::mojom::ClickCount::kDouble
                                           : actor::mojom::ClickCount::kSingle,
          /*requires_opening_web_contents=*/false, std::nullopt,
          /*allow_text_node_target=*/text_target_relations_complete_,
          /*enforce_non_submit_target=*/true, std::nullopt, window_open_action,
          std::move(foreground_window));
    } else if (*operation == "fill") {
      std::optional<std::string> expected_text;
      if (background_value_control) {
        const auto* previous = value.FindString("field_value");
        const auto native = observed_text_values_.find(id);
        if (!IsBackgroundTextControl(type) ||
            (native == observed_text_values_.end() &&
             (!previous || value.FindBool("field_value_incomplete").value_or(false)))) {
          std::move(reply).Run({}, "invalid-target");
          return;
        }
        expected_text = native != observed_text_values_.end() ? native->second : *previous;
      }
      const bool native_value =
          type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_DATE ||
          type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_RANGE;
      current_native_value_feedback = native_value &&
          query.FindString("feedback") &&
          *query.FindString("feedback") == "current-native-value";
      auto type_action = std::make_unique<actor::TypeToolRequest>(
          actor::ActorSurfaceHandle::From(tab.GetHandle()), target, *query.FindString("text"), false,
          actor::TypeToolRequest::Mode::kReplace, native_value,
          current_native_value_feedback, std::move(expected_text));
      guarded_foreground_fill = !native_value && !background_value_control &&
          tab.IsActivated() && tab.IsVisible();
      type_action->require_unoccluded_target = guarded_foreground_fill;
      action = std::move(type_action);
    } else {
      action = std::make_unique<actor::SelectToolRequest>(
          actor::ActorSurfaceHandle::From(tab.GetHandle()), target, *query.FindString("value"),
          /*require_unique_visible_option=*/true,
          std::move(expected_background_selection));
    }
  } else if (*operation == "drag") {
    const int from_id = *query.FindInt("nodeId");
    const int to_id = *query.FindInt("toNodeId");
    const auto from = owned_drag_nodes_.find(from_id);
    const auto to = owned_drag_nodes_.find(to_id);
    if (from == owned_drag_nodes_.end() || to == owned_drag_nodes_.end()) {
      std::move(reply).Run({}, "invalid-target");
      return;
    }
    if (workspace_hover) {
      if (click_restrictions_.contains(from_id) || click_restrictions_.contains(to_id)) {
        std::move(reply).Run({}, "invalid-target");return;
      }
      ClearObservedReference();
      std::move(reply).Run(base::DictValue().Set("playwrightNode",from_id)
          .Set("playwrightDestination",to_id),{});
      return;
    }
    actor::DragAndReleaseToolRequest::OwnedEndpoints endpoints{
        from->second, to->second};
    action = std::make_unique<actor::DragAndReleaseToolRequest>(
        actor::ActorSurfaceHandle::From(tab.GetHandle()), actor::PageTarget(actor::DomNode{from_id, document_token_}),
        actor::PageTarget(actor::DomNode{to_id, document_token_}),
        std::move(endpoints));
  } else if (*operation == "scroll") {
    int target_node = actor::kRootElementDomNodeId;
    if (const auto id = query.FindInt("nodeId")) {
      const auto candidate = std::ranges::find_if(nodes_, [id](const base::Value& value) {
        return value.GetDict().FindInt("node_id") == id;
      });
      // The final retained observation is the sole candidate authority. Never
      // substitute a click alias, ancestor, coordinate hit or the page root.
      const auto* node = candidate == nodes_.end() ? nullptr : &candidate->GetDict();
      if (!node || !node->FindDict("scroll_container") ||
          node->FindBool("in_viewport") != true ||
          node->FindBool("is_sensitive_control") == true ||
          node->FindBool("is_disabled") == true || node->contains("form_control_type")) {
        std::move(reply).Run({}, "invalid-target");
        return;
      }
      target_node = *id;
    }
    const auto& direction = *query.FindString("direction");
    const auto d =
        direction == "up"      ? actor::ScrollToolRequest::Direction::kUp
        : direction == "left"  ? actor::ScrollToolRequest::Direction::kLeft
        : direction == "right" ? actor::ScrollToolRequest::Direction::kRight
                               : actor::ScrollToolRequest::Direction::kDown;
    action = std::make_unique<actor::ScrollToolRequest>(
        actor::ActorSurfaceHandle::From(tab.GetHandle()),
        actor::PageTarget(
            actor::DomNode{target_node, document_token_}),
        d, static_cast<float>(*query.FindInt("amount")));
  }
  DispatchAction(rpc, tab, std::move(action), *operation == "click",
                 std::move(reply), current_native_value_feedback,
                 /*ordinary_click=*/ *operation == "click",
                 guarded_foreground_fill);
}
void AssistantPageActions::SubmissionPrepared(
    std::string call_id, int enter_node_id,
    actor::mojom::AegisSubmissionPreviewPtr preview) {
  if (!busy_ || stopping_ || !reply_) return;
  busy_ = false;
  rpc_.clear();
  auto reply = std::move(reply_);
  if (!preview || !target_document_.AsRenderFrameHostIfValid() ||
      !target_tab_ || target_tab_->GetContents()->GetPrimaryMainFrame() !=
          target_document_.AsRenderFrameHostIfValid() ||
      target_document_.AsRenderFrameHostIfValid()->GetLastCommittedURL().spec() !=
          *document_.FindString("url") ||
      !task_ || !service_ ||
      !ActiveTask(service_->GetTask(*task_))) {
    std::move(reply).Run({}, "submission-unavailable");
    return;
  }
  // Preserve every known raw APC sensitive/private restriction on the actual
  // associated controls, including controls omitted from model projection.
  for (int id : preview->control_node_ids) {
    const auto restriction = click_restrictions_.find(id);
    if (restriction != click_restrictions_.end() &&
        restriction->second == agent::ObservedClickRestriction::kSensitiveControl) {
      std::move(reply).Run(PolicyRefusal(document_, ActionPolicyReason::kSensitiveControl), {});
      return;
    }
  }
  // Full native form text is policy-only; never forward it or its fingerprint.
  for (const auto& text : preview->policy_texts) {
    if (agent::IsAegisFinalTransactionControlText(text)) {
      std::move(reply).Run(PolicyRefusal(document_, ActionPolicyReason::kSensitiveControl), {});
      return;
    }
  }
  base::ListValue fields;
  for (const auto& field : preview->fields)
    fields.Append(base::DictValue().Set("label", field->label).Set("value", field->value));
  const std::string challenge = base::Uuid::GenerateRandomV4().AsLowercaseString();
  base::DictValue display;
  display.Set("destination", preview->destination);
  display.Set("method", preview->method);
  display.Set("submitterLabel", preview->submitter_label);
  display.Set("fields", std::move(fields));
  if (enter_node_id) display.Set("trigger", "enter");
  pending_submission_.emplace(PendingSubmission{challenge, std::move(call_id),
                                                enter_node_id, std::move(preview)});
  std::move(reply).Run(base::DictValue().Set("challenge", challenge)
                         .Set("preview", std::move(display)), {});
}
void AssistantPageActions::DispatchAction(
    const std::string& rpc, tabs::TabInterface& tab,
    std::unique_ptr<actor::ToolRequest> action, bool may_navigate,
    AssistantNativeChannel::Reply reply, bool current_native_value_feedback,
    bool ordinary_click, bool guarded_foreground_fill) {
  pending_submission_.reset();
  ClearObservedReference();
  owned_drag_nodes_.clear();
  rpc_ = rpc;
  reply_ = std::move(reply);
  busy_ = true;
  mutation_in_flight_ = true;
  // A child frame can still be loading when the observed document is ready.
  // Keep competing primary navigations excluded; NavigationStarted still owns
  // the exact source, initiator, gesture and navigation-ID handoff checks.
  navigation_candidate_ = may_navigate &&
      !tab.GetContents()->HasUncommittedNavigationInPrimaryMainFrame();
  VLOG(1) << "Aegis action dispatch tool=" << action->Name()
          << " mayNavigate=" << may_navigate
          << " sourceLoading=" << tab.GetContents()->IsLoading()
          << " candidate=" << navigation_candidate_;
  std::vector<std::unique_ptr<actor::ToolRequest>> actions;
  const bool is_select = action->Name() == actor::SelectToolRequest::kName;
  const bool is_scroll = action->Name() == actor::ScrollToolRequest::kName;
  actions.push_back(std::move(action));
  service_->PerformActions(*task_, std::move(actions),
                           actor::ActorTaskMetadata(),
                           base::BindOnce(&AssistantPageActions::Performed,
                                          weak_factory_.GetWeakPtr(),
                                          current_native_value_feedback,
                                          is_select, is_scroll, ordinary_click,
                                          guarded_foreground_fill));
}
void AssistantPageActions::Observed(
    bool offscreen_link_hints,
    bool capture_scroll_containers,
    actor::ActorKeyedService::TabObservationResult result) {
  if (!busy_ || stopping_)
    return;
  if (!target_document_.AsRenderFrameHostIfValid() || !result.has_value() ||
      !result.value()->annotated_page_content_result.has_value()) {
    auto reply = std::move(reply_);
    busy_ = false;
    rpc_.clear();
    std::move(reply).Run({}, "stale-document");
    return;
  }
  const auto& page = result.value()->annotated_page_content_result->proto;
  document_token_ =
      page.main_frame_data().document_identifier().serialized_token();
  if (document_token_.empty() ||
      page.main_frame_data().url() != *document_.FindString("url")) {
    auto reply = std::move(reply_);
    busy_ = false;
    std::move(reply).Run({}, "unsupported-page");
    return;
  }
  auto* tab = tabs::TabInterface::MaybeGetFromContents(
      content::WebContents::FromRenderFrameHost(
          target_document_.AsRenderFrameHostIfValid()));
  auto nodes = agent::BuildAgentViewportObservationNodes(
      page.root_node(), /*capture_download_links=*/false,
      offscreen_link_hints && tab && tab->IsVisible() && tab->IsActivated(),
      capture_scroll_containers);
  nodes_ = std::move(nodes.nodes);
  click_restrictions_ = std::move(nodes.click_restrictions);
  text_target_relations_complete_ = nodes.text_target_relations_complete;
  truncated_ = nodes.truncated;
  // Retain only id/geometry from this exact APC for final projected endpoints.
  // Last-observed ActorTabData can be replaced before a request executes and
  // therefore is not the authority for this one-use ref's geometry.
  owned_drag_nodes_.clear();
  std::map<int, size_t> projected_id_counts;
  std::set<int> icon_candidates;
  for (const auto& item : nodes_) {
    const int id = item.GetDict().FindInt("node_id").value_or(0);
    if (id > 0) ++projected_id_counts[id];
  }
  for (auto& item : nodes_) {
    auto& node = item.GetDict();
    const int id = node.FindInt("node_id").value_or(0);
    if (id <= 0 || projected_id_counts[id] != 1 || node.FindBool("in_viewport") != true ||
        node.FindBool("is_sensitive_control").value_or(false) ||
        node.FindBool("is_disabled").value_or(false) ||
        node.FindInt("form_control_type") ||
        click_restrictions_.contains(id) || ClickPolicyReason(node)) continue;
    const auto original = optimization_guide::FindNodeWithID(
        page, document_token_, id);
    if (!original ||
        original->document_identifier.serialized_token() != document_token_)
      continue;
    const auto& attributes = original->node->content_attributes();
    if (node.FindInt("kind") != static_cast<int>(attributes.attribute_type()))
      continue;
    // Conservative candidates, not a proof of DOM type or live draggability.
    // Keep text readable without offering its ID as an Actor Element endpoint.
    switch (attributes.attribute_type()) {
      case optimization_guide::proto::CONTENT_ATTRIBUTE_UNKNOWN:
      case optimization_guide::proto::CONTENT_ATTRIBUTE_ROOT:
      case optimization_guide::proto::CONTENT_ATTRIBUTE_TEXT:
      case optimization_guide::proto::CONTENT_ATTRIBUTE_IFRAME:
        continue;
      default: break;
    }
    if (attributes.has_label_for_dom_node_id()) continue;
    if (!attributes.has_common_ancestor_dom_node_id() ||
        attributes.common_ancestor_dom_node_id() != id ||
        !attributes.has_geometry() ||
        !attributes.geometry().has_outer_bounding_box() ||
        !attributes.geometry().has_visible_bounding_box() ||
        attributes.geometry().visible_bounding_box().width() <= 0 ||
        attributes.geometry().visible_bounding_box().height() <= 0) continue;
    optimization_guide::proto::ContentAttributes bounded;
    bounded.set_common_ancestor_dom_node_id(id);
    *bounded.mutable_geometry() = attributes.geometry();
    owned_drag_nodes_.emplace(id, std::move(bounded));
    node.Set("drag_endpoint_candidate", true);
    // Same-observation visual hints only. No independent coordinate target.
    if (!node.contains("label") && !node.contains("text") &&
        node.FindInt("click_target_node_id").value_or(id) == id &&
        std::ranges::any_of(attributes.interaction_info().clickability_reasons(),
                            [](int reason) {
                              namespace proto = optimization_guide::proto;
                              return reason == proto::CLICKABILITY_REASON_CLICK_HANDLER ||
                                     reason == proto::CLICKABILITY_REASON_MOUSE_CLICK ||
                                     reason == proto::CLICKABILITY_REASON_CLICKABLE_CONTROL ||
                                     reason == proto::CLICKABILITY_REASON_CURSOR_POINTER ||
                                     reason == proto::CLICKABILITY_REASON_ARIA_ROLE;
                            })) {
      icon_candidates.insert(id);
    }
  }
  // Bound the final enriched representation, including keys and geometry
  // facts, to the receiving protocol's existing 150 kB nodes limit.
  size_t bytes = 2, kept = 0;
  for (const auto& item : nodes_) {
    const auto json = base::WriteJson(item);
    const size_t next = json ? json->size() + (kept ? 1 : 0) : 150001;
    if (bytes + next > 150000)
      break;
    bytes += next;
    ++kept;
  }
  if (kept < nodes_.size()) {
    nodes_.resize(kept);
    truncated_ = true;
  }
  // Spend only spare bytes after retaining the original controls. Bounds are
  // clipped APC units, not screenshot pixels or a guarantee of hit testing.
  size_t hints = 0;
  for (auto& item : nodes_) {
    if (icon_candidates.empty() || hints == 32) break;
    auto& node = item.GetDict();
    const int id = node.FindInt("node_id").value_or(0);
    if (!icon_candidates.erase(id)) continue;
    const auto& rect = owned_drag_nodes_.at(id).geometry().visible_bounding_box();
    auto bounds = base::DictValue()
                      .Set("x", rect.x())
                      .Set("y", rect.y())
                      .Set("width", rect.width())
                      .Set("height", rect.height());
    const auto encoded = base::WriteJson(bounds);
    constexpr size_t kKeyBytes = sizeof(",\"visible_click_bounds_apc\":") - 1;
    if (!encoded || bytes + kKeyBytes + encoded->size() > 150000) break;
    bytes += kKeyBytes + encoded->size();
    node.Set("visible_click_bounds_apc", std::move(bounds));
    ++hints;
  }
  // Negative information only. A missing annotation never grants authority.
  // Spend spare bytes after geometry; do not displace controls or their IDs.
  if (workspace_takeover_) {
    std::map<int, std::optional<ActionPolicyReason>> policy;
    for (const auto& item : nodes_) {
      const auto& node = item.GetDict();
      const int id = node.FindInt("node_id").value_or(0);
      if (id <= 0 || projected_id_counts[id] != 1) continue;
      auto reason = ClickPolicyReason(node);
      const auto restriction = click_restrictions_.find(id);
      if (restriction != click_restrictions_.end()) {
        if (restriction->second == agent::ObservedClickRestriction::kSensitiveControl)
          reason = ActionPolicyReason::kSensitiveControl;
        else if (!reason)
          reason = ActionPolicyReason::kSubmitControl;
      }
      policy.emplace(id, reason);
    }
    for (auto& item : nodes_) {
      auto& node = item.GetDict();
      const int id = node.FindInt("node_id").value_or(0);
      const auto own = policy.find(id);
      const auto target = policy.find(node.FindInt("click_target_node_id").value_or(id));
      if (own == policy.end() || target == policy.end()) continue;
      auto reason = target->second;
      if (!reason || own->second == ActionPolicyReason::kSensitiveControl)
        reason = own->second;
      if (!reason) continue;
      const std::string_view value = *reason == ActionPolicyReason::kSensitiveControl
          ? "sensitive-control" : "submit-control";
      const size_t cost = sizeof(",\"assistant_click_blocked\":\"\"") - 1 + value.size();
      if (bytes + cost > 150000) continue;
      node.Set("assistant_click_blocked", std::string(value));
      bytes += cost;
    }
  }
  // The final byte cap can remove candidates. Never retain an unprojected ID.
  std::set<int> retained;
  for (const auto& item : nodes_)
    if (const auto id = item.GetDict().FindInt("node_id")) retained.insert(*id);
  for (auto it = owned_drag_nodes_.begin(); it != owned_drag_nodes_.end();) {
    if (!retained.contains(it->first)) it = owned_drag_nodes_.erase(it);
    else ++it;
  }
  observed_text_values_.clear();
  // Model redaction is presentation, not the authority for exact-value CAS.
  // Keep only this ref's eligible main-document controls. FindNodeWithID can
  // prefer popup nodes; never use that lookup for private values with a popup.
  size_t private_value_bytes = 0;
  if (!page.has_popup_window()) for (const auto& item : nodes_) {
    const auto& node = item.GetDict();
    const int id = node.FindInt("node_id").value_or(0);
    const int type = node.FindInt("form_control_type").value_or(0);
    if (id <= 0 || projected_id_counts[id] != 1 || !IsBackgroundTextControl(type) ||
        node.FindBool("in_viewport") != true ||
        node.FindBool("is_sensitive_control").value_or(false) ||
        node.FindBool("is_disabled").value_or(false) ||
        click_restrictions_.contains(id) || ClickPolicyReason(node)) continue;
    const auto original = optimization_guide::FindNodeWithID(page, document_token_, id);
    if (!original || original->document_identifier.serialized_token() != document_token_)
      continue;
    const auto& attributes = original->node->content_attributes();
    if (attributes.common_ancestor_dom_node_id() != id ||
        node.FindInt("kind") != static_cast<int>(attributes.attribute_type()) ||
        !attributes.has_form_control_data()) continue;
    const auto& control = attributes.form_control_data();
    if (static_cast<int>(control.form_control_type()) != type || !control.has_field_value() ||
        control.field_value().size() > 16000 ||
        control.field_value().size() > 128 * 1024 - private_value_bytes) continue;
    private_value_bytes += control.field_value().size();
    observed_text_values_.emplace(id, control.field_value());
  }
  view_.Set(
      "active",
      tab && tab->GetBrowserWindowInterface() &&
          tab->GetBrowserWindowInterface()->GetActiveTabInterface() == tab);
  view_.Set("rootScroller", base::Value());
  const auto& interaction =
      page.root_node().content_attributes().interaction_info();
  if (interaction.has_scroller_info() &&
      interaction.scroller_info().has_visible_area() &&
      interaction.scroller_info().has_scrolling_bounds()) {
    const auto& scroller = interaction.scroller_info();
    const auto& area = scroller.visible_area();
    view_.Set("rootScroller",
              base::DictValue()
                  .Set("x", area.x())
                  .Set("y", area.y())
                  .Set("width", area.width())
                  .Set("height", area.height())
                  .Set("scrollWidth", scroller.scrolling_bounds().width())
                  .Set("scrollHeight", scroller.scrolling_bounds().height()));
  }
  if (!nodes.offscreen_new_tab_links.empty()) {
    view_.Set("offscreenNewTabLinks", std::move(nodes.offscreen_new_tab_links));
  }
  ref_ = base::Uuid::GenerateRandomV4().AsLowercaseString();
  Complete("observed", true);
}
void AssistantPageActions::Performed(
    bool current_native_value_feedback, bool is_select, bool is_scroll,
    bool ordinary_click, bool guarded_foreground_fill,
    std::vector<actor::ActionResultWithLatencyInfo> results,
    actor::TabObservationStrategy) {
  if (!busy_ || stopping_)
    return;
  if (results.size() != 1) {
    Stop(true, "actor-result-count-invalid");
    return;
  }
  if (!results[0].result) {
    Stop(true, "actor-result-missing");
    return;
  }
  const auto& result = *results[0].result;
  if (result.code == actor::mojom::ActionResultCode::kTaskPaused) {
    if (workspace_takeover_) {
      if (!control_pause_requested_) workspace_takeover_.Run();
      return;
    }
    // Pause invokes Act before Cancel/SetState. Keep the RPC occupied and
    // prohibit new input; stopping/reentering here would corrupt that stack
    // and cannot distinguish actor/user control. Read the exact task later.
    control_pause_requested_ = true;
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce([](base::WeakPtr<AssistantPageActions> self,
            std::string session, std::string request, std::optional<actor::TaskId> task_id,
            base::WeakPtr<actor::ActorKeyedService> service) {
          if (!self || !self->Owns(session, request) || self->stopping_ ||
              self->task_ != task_id || self->service_.get() != service.get()) return;
          const auto* task = service && task_id ? service->GetTask(*task_id) : nullptr;
          if (task && task->GetState() == actor::ActorTask::State::kPausedByUser)
            self->user_stop_requested_ = true;
          self->Stop(false, "kTaskPaused");
        }, lifetime_weak_factory_.GetWeakPtr(), session_, request_, task_, service_));
    return;
  }
  if (!actor::IsOk(result)) {
    const std::string code = base::ToString(result.code);
    auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
    const auto state = task ? task->GetState() : actor::ActorTask::State::kFailed;
    auto* frame = target_document_.AsRenderFrameHostIfValid();
    auto* contents = frame ? content::WebContents::FromRenderFrameHost(frame) : nullptr;
    // SelectTool exits before SetValue in these cases. Our root ScrollTool
    // rejects an unscrollable target before execution, or reports an instant
    // SetScrollOffset result when the offset did not change. The
    // renderer finished the tool, but the requested change did not happen.
    // ClickTool reports an invalid DOM node before mouse down. Target
    // validation can still move the pointer or viewport.
    const bool known_no_change =
        result.code == actor::mojom::ActionResultCode::kSelectNoSuchOption ||
        result.code == actor::mojom::ActionResultCode::kSelectOptionDisabled ||
        (is_select && result.code == actor::mojom::ActionResultCode::kObservedTargetElementChanged) ||
        (ordinary_click && !navigation_ &&
         result.code == actor::mojom::ActionResultCode::kInvalidDomNodeId) ||
        // These guarded TypeTool results precede focusing mouse down/keys.
        // Mouse movement or scrolling can already have affected the page.
        (guarded_foreground_fill && !navigation_ &&
         (result.code == actor::mojom::ActionResultCode::kTargetNodeInteractionPointObscured ||
          result.code == actor::mojom::ActionResultCode::kTypeTargetChangedBeforeMouseDown)) ||
        (is_scroll && !navigation_ &&
         (result.code == actor::mojom::ActionResultCode::kScrollOffsetDidNotChange ||
          result.code == actor::mojom::ActionResultCode::kScrollTargetNotUserScrollable));
    if (known_no_change &&
        task && !task->IsUnderUserControl() &&
        (state == actor::ActorTask::State::kCreated ||
         state == actor::ActorTask::State::kActing ||
         state == actor::ActorTask::State::kReflecting) &&
        frame && frame->IsRenderFrameLive() && contents &&
        contents->GetPrimaryMainFrame() == frame) {
      // Run already consumed the ref. Keep the same task/request so the model
      // can explicitly observe again; never repair parameters or replay input.
      Complete("not-applied", true, code);
    } else {
      Stop(true, code);
    }
    return;
  }
  if (navigation_) {
    // Actor completion and document commit may arrive in either order.
    // Keep this RPC occupied until both existing facts are known.
    mutation_in_flight_ = false;
    if (NavigationTarget(session_))
      FinishNavigation();
    else if (navigation_->explicitly_requested)
      Stop(false);  // NavigateTool OK already requires its committed handle.
    return;
  }
  if (!target_document_.AsRenderFrameHostIfValid()) {
    Stop(false);
    return;
  }
  navigation_.reset();
  navigation_candidate_ = false;
  Complete("applied", true, {}, current_native_value_feedback);
}
bool AssistantPageActions::NavigationStarted(
    const std::string& tab_id, content::NavigationHandle& navigation) {
  const auto created = created_documents_.find(tab_id);
  if (!navigation.IsSameDocument() && created != created_documents_.end()) {
    auto& first = created->second;
    auto* opener = first.initial_opener
        ? first.initial_opener->AsRenderFrameHostIfValid()
        : nullptr;
    if (first.initial_navigation_id == 0 && first.contents &&
        first.contents.get() == navigation.GetWebContents() &&
        opener && navigation.IsRendererInitiated() &&
        navigation.GetInitiatorFrameToken() == opener->GetFrameToken() &&
        navigation.GetInitiatorProcessId() == opener->GetProcess()->GetID() &&
        navigation.IsInPrimaryMainFrame() && !navigation.IsSameDocument() &&
        navigation.GetURL() == first.expected_url) {
      first.initial_navigation_id = navigation.GetNavigationId();
      first.initial_opener.reset();
    } else if (first.initial_navigation_id != navigation.GetNavigationId()) {
      created_documents_.erase(created);
    }
  }
  auto* frame = target_document_.AsRenderFrameHostIfValid();
  if (navigation_ && navigation_->browser_owned) {
    if (!navigation_->browser_dispatching || navigation_->awaiting_ack ||
        stopping_ || pending_user_yield_ || task_ || !target_tab_ ||
        !document_.FindString("tabId") || *document_.FindString("tabId") != tab_id ||
        navigation.GetWebContents() != target_tab_->GetContents() ||
        !navigation.IsInPrimaryMainFrame() || navigation.IsRendererInitiated() ||
        navigation_->id != 0 ||
        (navigation_->browser_navigation_id != 0 &&
         navigation_->browser_navigation_id != navigation.GetNavigationId()))
      return false;
    // The start may precede or follow confirmation of the returned handle.
    navigation_->id = navigation.GetNavigationId();
    navigation_->kind = navigation.IsSameDocument()
        ? Navigation::Kind::kSameDocument : Navigation::Kind::kNewDocument;
    return true;
  }
  auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
  // Match the live approved action before the generic navigation handoff.
  // A page still loading can submit without qualifying for that handoff.
  if (approved_post_destination_ && busy_ && mutation_in_flight_ &&
      !stopping_ && !pending_user_yield_ && ActiveTask(task) && frame &&
      target_tab_ && target_tab_->GetContents() == navigation.GetWebContents() &&
      target_tab_->GetContents()->GetPrimaryMainFrame() == frame &&
      service_->GetTaskFromTab(*target_tab_) == task &&
      document_.FindString("tabId") && *document_.FindString("tabId") == tab_id &&
      navigation.GetInitiatorFrameToken() == frame->GetFrameToken() &&
      navigation.GetInitiatorProcessId() == frame->GetProcess()->GetID() &&
      navigation.HasUserGesture() &&
      navigation.GetURL().EqualsIgnoringRef(*approved_post_destination_) &&
      content::ProtectApprovedFormPost(
          navigation, base::BindRepeating(
              &AssistantPageActions::ApprovedFormRedirected,
              task_weak_factory_.GetWeakPtr()))) {
    approved_post_destination_.reset();
  }
  if (navigation_candidate_) {
    VLOG(1) << "Aegis navigation start id=" << navigation.GetNavigationId()
            << " registered=" << (navigation_ ? navigation_->id : 0)
            << " actorHandle=" << (navigation_ ? navigation_->tool_navigation_id.value_or(0) : 0)
            << " sameDocument=" << navigation.IsSameDocument()
            << " rendererInitiated=" << navigation.IsRendererInitiated()
            << " userGesture=" << navigation.HasUserGesture()
            << " expectedUrl=" << (navigation_ && navigation.GetURL() == navigation_->url)
            << " matchingInitiator=" << (frame && navigation.GetInitiatorFrameToken() &&
                navigation.GetInitiatorProcessId() == frame->GetProcess()->GetID() &&
                *navigation.GetInitiatorFrameToken() == frame->GetFrameToken())
            << " observedTab=" << (document_.FindString("tabId") &&
                                   *document_.FindString("tabId") == tab_id)
            << " hasSourceDocument=" << !!frame
            << " activeTask=" << ActiveTask(task)
            << " candidate=" << navigation_candidate_
            << " inputInFlight=" << mutation_in_flight_
            << " busy=" << busy_ << " stopping=" << stopping_
            << " userYield=" << pending_user_yield_;
  }
  // Reflecting carries an existing Actor execution scope, not an action log
  // or proof that this document update was caused by a particular input.
  // Created/observation-only tasks and competing work do not qualify here.
  const bool reflecting_actor_scope = navigation.IsSameDocument() &&
      !request_.empty() && !busy_ && !mutation_in_flight_ &&
      rpc_.empty() && !reply_ && !navigation_ && !pending_submission_ &&
      !pending_tab_command_ && !tab_command_waiting_for_ack_ &&
      renderer_.is_bound() && renderer_.is_connected() && task &&
      task->GetState() == actor::ActorTask::State::kReflecting &&
      target_tab_ && task->IsActingOnTab(target_tab_->GetHandle());
  // The old renderer ACK can leave either a ready handoff awaiting pins or
  // its consumed document baseline awaiting observation. Neither has an Actor,
  // but both retain this exact logical owner; they never authorize old input.
  const auto prior_change = NavigationContextChange();
  const bool stopped_handoff_scope = navigation.IsSameDocument() &&
      !request_.empty() && !StoppedFor(session_, request_) &&
      !task_ && !renderer_.is_bound() && !busy_ && !mutation_in_flight_ &&
      rpc_.empty() && !reply_ && !browser_input_stopped_ &&
      !pending_submission_ && !pending_tab_command_ &&
      !tab_command_waiting_for_ack_ && target_tab_ && service_ &&
      !service_->GetTaskFromTab(*target_tab_) &&
      ((prior_change &&
        prior_change->phase == AssistantActionContextChange::Phase::kReady &&
        NavigationInputStopped() && NavigationTarget(session_) == tab_id) ||
       AcknowledgedHandoffDocument(session_, request_));
  if (!document_.FindString("tabId") || *document_.FindString("tabId") != tab_id ||
      stopping_ || pending_user_yield_ ||
      ((!busy_ || !mutation_in_flight_) && !reflecting_actor_scope &&
       !stopped_handoff_scope) ||
      !frame || (!ActiveTask(task) && !stopped_handoff_scope) ||
      !navigation.IsInPrimaryMainFrame() ||
      !navigation.GetURL().SchemeIsHTTPOrHTTPS()) {
    return false;
  }
  if (navigation.IsSameDocument() && (!navigation_ || stopped_handoff_scope)) {
    const auto* original_url = document_.FindString("url");
    const auto& initiator_origin = navigation.GetInitiatorOrigin();
    // A synchronous history-state commit has no initiator token/process pair.
    // It binds its actual current RFH before DidStartNavigation. Match the
    // current execution scope or acknowledged owner and physical source, not
    // a cause of this update. A stopped handoff also requires no competing Actor.
    if (!navigation.IsRendererInitiated() || navigation.IsHistory() ||
        !target_tab_ || !frame->IsRenderFrameLive() || frame->IsErrorDocument() ||
        navigation.GetWebContents() != target_tab_->GetContents() ||
        navigation.GetRenderFrameHost() != frame ||
        target_tab_->GetContents()->GetPrimaryMainFrame() != frame ||
        service_->GetTaskFromTab(*target_tab_) != task || !original_url ||
        !navigation.GetURL().is_valid() || navigation.GetURL().has_username() ||
        navigation.GetURL().has_password() ||
        frame->GetLastCommittedOrigin() != url::Origin::Create(GURL(*original_url)) ||
        url::Origin::Create(navigation.GetURL()) != frame->GetLastCommittedOrigin() ||
        (initiator_origin && *initiator_origin != frame->GetLastCommittedOrigin()))
      return false;
    navigation_ = Navigation{Navigation::Kind::kSameDocument,
                             navigation.GetNavigationId(), navigation.GetURL()};
    pending_submission_.reset();
    ClearObservedReference();
    owned_drag_nodes_.clear();
    return true;
  }
  if (!navigation_candidate_) return false;
  if (navigation_ && navigation_->explicitly_requested) {
    const int64_t id = navigation.GetNavigationId();
    if (navigation.IsRendererInitiated() || navigation.GetURL() != navigation_->url ||
        navigation_->id != 0 ||
        (navigation_->tool_navigation_id && navigation_->tool_navigation_id != id)) {
      return false;
    }
    navigation_->id = id;
    navigation_->kind = navigation.IsSameDocument()
        ? Navigation::Kind::kSameDocument
        : Navigation::Kind::kNewDocument;
    return true;
  }
  // A click handler can commit history state before starting its GET load.
  // Keep the still-in-flight Actor scope through that exact physical document;
  // do not carry a stopped, acknowledged, foreign-origin or POST handoff.
  if (navigation_ && navigation_->kind == Navigation::Kind::kSameDocument &&
      navigation_->same_document_committed && !navigation_->awaiting_ack &&
      !navigation_->explicitly_requested && !navigation_->browser_owned &&
      !browser_input_stopped_ && reply_ && !rpc_.empty() &&
      !navigation.IsSameDocument() && !navigation.IsHistory() &&
      !navigation.IsPost() && navigation.IsRendererInitiated() &&
      navigation.HasUserGesture() && navigation.GetInitiatorFrameToken() &&
      navigation.GetInitiatorProcessId() == frame->GetProcess()->GetID() &&
      *navigation.GetInitiatorFrameToken() == frame->GetFrameToken() &&
      target_tab_ && target_tab_->GetContents() == navigation.GetWebContents() &&
      target_tab_->GetContents()->GetPrimaryMainFrame() == frame &&
      frame->GetLastCommittedURL() == navigation_->url &&
      !navigation.GetURL().has_username() &&
      !navigation.GetURL().has_password() &&
      frame->GetLastCommittedOrigin().IsSameOriginWith(navigation.GetURL())) {
    navigation_.reset();
  }
  if (navigation_ || navigation.IsSameDocument() ||
      !navigation.IsRendererInitiated() || !navigation.HasUserGesture() ||
      !navigation.GetInitiatorFrameToken() ||
      navigation.GetInitiatorProcessId() != frame->GetProcess()->GetID() ||
      *navigation.GetInitiatorFrameToken() != frame->GetFrameToken())
    return false;
  navigation_ = Navigation{Navigation::Kind::kNewDocument,
                           navigation.GetNavigationId(), navigation.GetURL()};
  pending_submission_.reset();
  ClearObservedReference();
  owned_drag_nodes_.clear();
  return true;
}
void AssistantPageActions::ApprovedFormRedirected(
    content::NavigationHandle& navigation,
    bool see_other_get) {
  auto* frame = target_document_.AsRenderFrameHostIfValid();
  auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
  if (!navigation_ || navigation_->explicitly_requested ||
      navigation_->kind != Navigation::Kind::kNewDocument ||
      navigation_->id != navigation.GetNavigationId() || !busy_ || stopping_ ||
      pending_user_yield_ || !navigation.HasUserGesture() || !target_tab_ ||
      !frame || target_tab_->GetContents() != navigation.GetWebContents() ||
      target_tab_->GetContents()->GetPrimaryMainFrame() != frame ||
      !ActiveTask(task) || service_->GetTaskFromTab(*target_tab_) != task) {
    return;
  }
  const auto& chain = navigation.GetRedirectChain();
  const auto& destination = navigation.GetURL();
  const bool in_scope =
      !navigation_->ineligible_form_redirect && see_other_get &&
      navigation.WasServerRedirect() && chain.size() == 2 &&
      chain.front() == navigation_->url &&
      destination.SchemeIsHTTPOrHTTPS() && !destination.has_username() &&
      !destination.has_password() &&
      frame->GetLastCommittedOrigin().IsSameOriginWith(navigation_->url) &&
      frame->GetLastCommittedOrigin().IsSameOriginWith(destination);
  // Keep the exact handoff target. A new origin, a still-mutating redirect,
  // or a second hop cannot inherit the approved POST's navigation scope.
  if (in_scope)
    navigation_->url = destination;
  else
    navigation_->ineligible_form_redirect = true;
  VLOG(1) << "Aegis approved form redirect id=" << navigation_->id
          << " inScope=" << in_scope;
}
void AssistantPageActions::ConfirmExplicitNavigationStart(int64_t tool_navigation_id) {
  if (!navigation_ || !navigation_->explicitly_requested || !busy_ ||
      stopping_ || pending_user_yield_) {
    return;
  }
  // Recording a different ID keeps the handoff unconfirmed. Let the
  // existing navigation/Actor callbacks retire it outside Invoke's stack.
  VLOG(1) << "Aegis navigation Actor handle id=" << tool_navigation_id
          << " registered=" << navigation_->id;
  navigation_->tool_navigation_id = tool_navigation_id;
}
void AssistantPageActions::NavigationReadyToCommit(
    content::NavigationHandle& navigation) {
  if (!navigation_ || !navigation_->expected_history_entry_id ||
      navigation_->kind != Navigation::Kind::kNewDocument ||
      !navigation_->explicitly_requested || !busy_ || stopping_ ||
      pending_user_yield_ || !target_tab_ ||
      target_tab_->GetContents() != navigation.GetWebContents() ||
      navigation.GetNavigationId() != navigation_->id ||
      navigation.GetURL() != navigation_->url ||
      !navigation.IsServedFromBackForwardCache()) {
    return;
  }
  auto* frame = navigation.GetRenderFrameHost();
  if (frame && frame->IsRenderFrameLive() && !frame->IsErrorDocument() &&
      frame->GetLastCommittedURL() == navigation_->url &&
      frame != target_document_.AsRenderFrameHostIfValid()) {
    // A restored document keeps the ID of its original creation. Bind to
    // that exact document only through this history request's live handle.
    navigation_->cached_destination = frame->GetWeakDocumentPtr();
  }
}
bool AssistantPageActions::DocumentReplaced(
    const std::string& tab_id, content::RenderFrameHost& frame) {
  if (navigation_ && navigation_->browser_owned) {
    // The broker validates the returned handle and final commit separately.
    // Keeping this provisional owner does not install a read/DOM grant.
    return navigation_->browser_dispatching && !navigation_->awaiting_ack &&
        !stopping_ && !pending_user_yield_ && !task_ && target_tab_ &&
        document_.FindString("tabId") && *document_.FindString("tabId") == tab_id &&
        target_tab_->GetContents()->GetPrimaryMainFrame() == &frame &&
        navigation_->id != 0 && navigation_->id == frame.GetNavigationId();
  }
  auto created = created_documents_.find(tab_id);
  if (created != created_documents_.end()) {
    auto& first = created->second;
    if (first.contents && first.contents->GetPrimaryMainFrame() == &frame &&
        first.initial_navigation_id == frame.GetNavigationId() &&
        first.expected_url == frame.GetLastCommittedURL() && !frame.IsErrorDocument()) {
      first.document = frame.GetWeakDocumentPtr();
    } else {
      created_documents_.erase(created);
    }
  }
  auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
  const bool owned_commit = navigation_ && navigation_->kind == Navigation::Kind::kNewDocument &&
         navigation_->HasConfirmedStart() && !pending_user_yield_ &&
         document_.FindString("tabId") &&
         *document_.FindString("tabId") == tab_id && busy_ && !stopping_ &&
         target_tab_ &&
         target_tab_->GetContents()->GetPrimaryMainFrame() == &frame &&
         ActiveTask(task) &&
         (frame.GetNavigationId() == navigation_->id ||
          navigation_->cached_destination.AsRenderFrameHostIfValid() == &frame) &&
         frame.GetLastCommittedURL() == navigation_->url &&
         frame.GetLastCommittedURL().SchemeIsHTTPOrHTTPS();
  if (navigation_) {
    VLOG(1) << "Aegis navigation primary document id=" << frame.GetNavigationId()
            << " registered=" << navigation_->id
            << " owned=" << owned_commit;
  }
  if (owned_commit && IsNavigationInputTarget(frame)) {
    navigation_->input_document = frame.GetWeakDocumentPtr();
    ObservePageInput(frame);
  }
  return owned_commit;
}
void AssistantPageActions::NavigationFinished(
    content::NavigationHandle& navigation) {
  if (navigation_ && navigation_->browser_owned)
    return;  // The exact browser-owned observer settles this RPC.
  if (!navigation_ || navigation_->id != navigation.GetNavigationId() ||
      stopping_)
    return;
  VLOG(1) << "Aegis navigation finish id=" << navigation_->id
          << " committed=" << navigation.HasCommitted()
          << " error=" << navigation.IsErrorPage();
  if (!navigation.HasCommitted() || navigation.IsErrorPage()) {
    Stop(false, navigation.HasCommitted() ? "kNavigationErrorPage"
                                         : "kNavigationNotCommitted");
    return;
  }
  if (navigation.IsServedFromBackForwardCache()) {
    auto* restored = navigation_->cached_destination.AsRenderFrameHostIfValid();
    auto* contents = navigation.GetWebContents();
    if (!restored || !contents || navigation.GetRenderFrameHost() != restored ||
        !target_tab_ || target_tab_->GetContents() != contents ||
        contents->GetPrimaryMainFrame() != restored ||
        !navigation_->HasConfirmedStart()) {
      Stop(false);
      return;
    }
    navigation_->cached_commit_confirmed = true;
  }
  if (!mutation_in_flight_)
    FinishNavigation();
}
bool AssistantPageActions::SameDocumentNavigation(
    const std::string& tab_id, content::NavigationHandle& navigation) {
  if (navigation_ && navigation_->browser_owned) {
    return navigation_->browser_dispatching && !navigation_->awaiting_ack &&
        !stopping_ && !pending_user_yield_ && !task_ && target_tab_ &&
        document_.FindString("tabId") && *document_.FindString("tabId") == tab_id &&
        navigation.GetWebContents() == target_tab_->GetContents() &&
        navigation.IsInPrimaryMainFrame() && navigation.IsSameDocument() &&
        navigation.HasCommitted() && !navigation.IsErrorPage() &&
        navigation_->id != 0 && navigation_->id == navigation.GetNavigationId();
  }
  const bool opening_child = click_opening_ && click_opening_->claimed &&
      click_opening_->child_id == tab_id &&
      IsCurrentClickOpening(click_opening_->action);
  auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
  // Same-URL script state changes need fresh controls, within the exact child
  // document and existing owner. Input, navigation and approvals in flight
  // keep their normal invalidation path.
  const bool settled_child = !request_.empty() && !stopping_ && !busy_ &&
      !mutation_in_flight_ && !pending_user_yield_ && !navigation_ &&
      !pending_submission_ && !pending_tab_command_ &&
      !tab_command_waiting_for_ack_ && target_tab_ && renderer_.is_bound() &&
      renderer_.is_connected() && ActiveTask(task);
  if ((opening_child || settled_child) &&
      navigation.IsInPrimaryMainFrame() && navigation.IsSameDocument() &&
      navigation.IsRendererInitiated() && !navigation.HasUserGesture() &&
      !navigation.IsHistory() && navigation.HasCommitted() &&
      !navigation.IsErrorPage()) {
    const auto* tab = tabs::TabInterface::MaybeGetFromContents(
        navigation.GetWebContents());
    const auto created = created_documents_.find(tab_id);
    if (tab && created != created_documents_.end() && !tab->IsVisible() &&
        tab->GetProfile() == profile_ && CanUseCreatedDocument(tab_id, *tab) &&
        navigation.GetRenderFrameHost() ==
            created->second.document.AsRenderFrameHostIfValid() &&
        navigation.GetURL() == created->second.expected_url) {
      if (opening_child &&
          tab->GetBrowserWindowInterface() == click_opening_->window.get()) {
        return false;  // The broker still invalidates read grants for this event.
      }
      if (settled_child && !tab->IsActivated()) {
        const bool targets_child = target_tab_.get() == tab;
        // The opener can still be the observed target when the child updates.
        // Preserve its controls in that case. Never reuse the child's old ones.
        const auto* occupied = service_->GetTaskFromTab(*tab);
        if ((!occupied || occupied == task) &&
            (!targets_child || MatchesObservedTab(*tab, document_))) {
          VLOG(1) << "Aegis retained task child across same-URL update"
                  << " targetWasChild=" << targets_child;
          if (targets_child)
            ClearObservedControls();
          return true;
        }
      }
    }
  }
  RetireCreatedDocument(tab_id);
  auto* frame = target_document_.AsRenderFrameHostIfValid();
  const auto* old_url = document_.FindString("url");
  // A destination can update its history state before Actor returns. Keep
  // the original recognized navigation only when the current primary document
  // still proves its exact committed destination. The broker still revokes
  // old read grants, and Actor completion still gates the handoff.
  if (navigation_ && navigation_->kind == Navigation::Kind::kNewDocument &&
      navigation_->id != 0 && navigation_->HasConfirmedStart() &&
      old_url && url::IsSameOriginWith(navigation_->url, GURL(*old_url)) &&
      !navigation_->expected_history_entry_id && busy_ && mutation_in_flight_ &&
      !pending_user_yield_ && ActiveTask(task) && target_tab_ &&
      navigation.IsInPrimaryMainFrame() && navigation.IsSameDocument() &&
      navigation.IsRendererInitiated() && !navigation.HasUserGesture() &&
      !navigation.IsHistory() && navigation.HasCommitted() &&
      !navigation.IsErrorPage() && navigation.GetURL() == navigation_->url &&
      navigation.GetWebContents() == target_tab_->GetContents() &&
      navigation.GetRenderFrameHost() ==
          target_tab_->GetContents()->GetPrimaryMainFrame() &&
      NavigationTarget(session_) == tab_id) {
    return true;
  }
  // URL equality remains mandatory everywhere else. Only the trusted commit
  // notification can establish that the exact original physical document moved.
  if (request_.empty() || stopping_ || pending_user_yield_ ||
      !document_.FindString("tabId") ||
      *document_.FindString("tabId") != tab_id || !target_tab_ || !frame ||
      !frame->IsRenderFrameLive() || !old_url ||
      target_tab_->GetContents()->GetPrimaryMainFrame() != frame ||
      !navigation.IsInPrimaryMainFrame() || !navigation.IsSameDocument() ||
      !navigation.HasCommitted() || navigation.IsErrorPage() ||
      navigation.GetRenderFrameHost() != frame ||
      !navigation.GetURL().SchemeIsHTTPOrHTTPS() ||
      navigation.GetURL().has_username() || navigation.GetURL().has_password() ||
      frame->GetLastCommittedURL() != navigation.GetURL() ||
      frame->GetLastCommittedOrigin() != url::Origin::Create(GURL(*old_url)) ||
      (busy_ && !mutation_in_flight_) || (task_ && !ActiveTask(task)) ||
      (task_ && (!renderer_.is_bound() || !renderer_.is_connected())) ||
      (!task_ && renderer_.is_bound()) ||
      (navigation_ && navigation_->kind != Navigation::Kind::kSameDocument))
    return false;
  if (navigation_ && navigation_->explicitly_requested) {
    if (!navigation_->HasConfirmedStart() ||
        navigation_->id != navigation.GetNavigationId() ||
        navigation_->url != navigation.GetURL() ||
        navigation.IsRendererInitiated()) {
      return false;
    }
  } else {
    const bool awaiting_ack = navigation_ && navigation_->awaiting_ack;
    navigation_ = Navigation{Navigation::Kind::kSameDocument,
                             navigation.GetNavigationId(), navigation.GetURL(),
                             awaiting_ack};
  }
  pending_submission_.reset();
  ClearObservedControls();
  navigation_->same_document_committed = true;
  return true;
}
std::optional<AssistantActionContextChange>
AssistantPageActions::NavigationContextChange() const {
  if (!navigation_ || navigation_->browser_owned ||
      navigation_->kind != Navigation::Kind::kSameDocument ||
      request_.empty() || stopping_)
    return std::nullopt;
  return AssistantActionContextChange{session_, request_, permission_revision_,
      document_.Clone(),
      NavigationInputStopped() ? AssistantActionContextChange::Phase::kReady
                               : AssistantActionContextChange::Phase::kPending};
}
std::optional<std::string> AssistantPageActions::NavigationTarget(
    const std::string& session) const {
  const auto* tab = document_.FindString("tabId");
  if (!navigation_ || !navigation_->HasConfirmedStart() || stopping_ ||
      pending_user_yield_ || request_.empty() || session_ != session ||
      !tab || !target_tab_)
    return std::nullopt;
  auto* frame = target_tab_->GetContents()->GetPrimaryMainFrame();
  if (!frame || !frame->IsRenderFrameLive() ||
      frame->GetLastCommittedURL() != navigation_->url ||
      !frame->GetLastCommittedURL().SchemeIsHTTPOrHTTPS())
    return std::nullopt;
  if (navigation_->expected_history_entry_id) {
    const auto* entry = target_tab_->GetContents()->GetController()
                            .GetLastCommittedEntry();
    if (!entry || entry->GetUniqueID() != *navigation_->expected_history_entry_id)
      return std::nullopt;
  }
  if (navigation_->kind == Navigation::Kind::kSameDocument) {
    const auto* original_url = document_.FindString("url");
    if (frame != target_document_.AsRenderFrameHostIfValid() || !original_url ||
        frame->GetLastCommittedOrigin() !=
            url::Origin::Create(GURL(*original_url)))
      return std::nullopt;
  } else if (frame == target_document_.AsRenderFrameHostIfValid() ||
             (frame->GetNavigationId() != navigation_->id &&
              !(navigation_->cached_commit_confirmed &&
                navigation_->cached_destination.AsRenderFrameHostIfValid() == frame))) {
    return std::nullopt;
  }
  return *tab;
}
bool AssistantPageActions::NavigationInputStopped() const {
  return navigation_ && !navigation_->awaiting_ack && !busy_ && !stopping_ &&
         !task_;
}
void AssistantPageActions::ConsumeNavigationGrant(const base::DictValue& document) {
  const auto target = NavigationTarget(session_);
  if (!target || !NavigationInputStopped() || !document.FindString("tabId") ||
      *document.FindString("tabId") != *target || !document.FindString("url") ||
      GURL(*document.FindString("url")) != navigation_->url) {
    Stop(false);
    return;
  }
  // The broker validated this exact current read grant. No observation or
  // actor survives the handoff; only its physical document baseline advances.
  document_ = document.Clone();
  auto* frame = target_tab_->GetContents()->GetPrimaryMainFrame();
  target_document_ = frame->GetWeakDocumentPtr();
  target_frame_ = frame->GetGlobalId();
  ObservePageInput(*frame);
  if (approved_foreground_ && approved_foreground_->target.get() == target_tab_.get()) {
    if (IsForegroundHandoffTarget(*frame)) {
      // The selected tab stayed in place through the acknowledged same-origin
      // navigation. Observe input on its new document; old observations and
      // one-time approval challenges were already cleared by the handoff.
      approved_foreground_->document = target_document_;
      approved_foreground_->url = frame->GetLastCommittedURL();
      auto* widget = frame->GetRenderWidgetHost();
      if (!foreground_input_observer_ || !foreground_input_observer_->Observes(widget))
        foreground_input_observer_ = std::make_unique<PageInputObserver>(*this, *widget);
    } else {
      ClearApprovedForeground();
    }
  }
  navigation_.reset();
  navigation_candidate_ = false;
}
const base::DictValue* AssistantPageActions::AcknowledgedHandoffDocument(
    const std::string& session, const std::string& request) const {
  // Only ConsumeNavigationGrant leaves a live document baseline with no
  // navigation, Actor task or renderer channel. A new owner has no baseline.
  if (!Owns(session, request) || busy_ || stopping_ || navigation_ || task_ ||
      renderer_.is_bound() || !target_tab_ ||
      !MatchesObservedTab(*target_tab_, document_)) {
    return nullptr;
  }
  return &document_;
}
bool AssistantPageActions::PrepareBrowserNavigation(
    const std::string& session, const std::string& request,
    int permission_revision, tabs::TabInterface& source,
    const GURL& destination, base::OnceClosure input_stopped) {
  if (!Owns(session, request) || permission_revision_ != permission_revision ||
      stopping_ || busy_ || mutation_in_flight_ || reply_ || !rpc_.empty() ||
      pending_user_yield_ || navigation_ || browser_input_stopped_ ||
      pending_submission_ || pending_tab_command_ || tab_command_waiting_for_ack_ ||
      !MatchesObservedTab(source, document_) ||
      !destination.SchemeIsHTTPOrHTTPS() ||
      (task_ && (!service_ || !ActiveTask(service_->GetTask(*task_)))) ||
      (task_ && (!renderer_.is_bound() || !renderer_.is_connected())))
    return false;
  navigation_ = Navigation{Navigation::Kind::kNewDocument, 0, destination};
  navigation_->browser_owned = true;
  navigation_->awaiting_ack = true;
  browser_input_stopped_ = std::move(input_stopped);
  task_weak_factory_.InvalidateWeakPtrs();
  ClearClickOpening();
  ClearApprovedForeground();
  InvalidateTabApproval();
  page_input_observer_.reset();
  ClearObservedControls();
  busy_ = true;
  if (!task_) {
    BrowserInputStopped();
    return true;
  }
  // Ordered on the actual old frame's associated channel. StopTask alone does
  // not acknowledge renderer input, and would synchronously call old results.
  renderer_->CancelTool(*task_);
  renderer_.internal_state()->QueryVersion(base::BindOnce(
      [](base::WeakPtr<AssistantPageActions> self, uint32_t) {
        if (self) self->BrowserInputStopped();
      }, weak_factory_.GetWeakPtr()));
  return true;
}
void AssistantPageActions::BrowserInputStopped() {
  if (!navigation_ || !navigation_->browser_owned ||
      !navigation_->awaiting_ack || stopping_ || pending_user_yield_ ||
      !browser_input_stopped_)
    return;
  auto owner = weak_factory_.GetWeakPtr();
  if (service_ && task_ && service_->GetTask(*task_))
    service_->StopTask(*task_, actor::ActorTask::StoppedReason::kTaskComplete);
  if (!owner || stopping_ || !navigation_ || !navigation_->browser_owned)
    return;
  task_.reset(); renderer_.reset(); mutation_in_flight_ = false;
  navigation_->awaiting_ack = false;
  // The settled old RPC was required at admission; never replace an in-flight
  // tool result or admit a competing input under the guise of a handoff.
  navigation_->browser_dispatching = true;
  std::move(browser_input_stopped_).Run();
}
bool AssistantPageActions::BrowserNavigationReady(
    const std::string& session, const std::string& request) const {
  return Owns(session, request) && navigation_ && navigation_->browser_owned &&
      navigation_->browser_dispatching && !navigation_->awaiting_ack &&
      !stopping_ && !pending_user_yield_ && !task_ && !renderer_.is_bound();
}
bool AssistantPageActions::ConfirmBrowserNavigation(
    const std::string& session, const std::string& request,
    content::NavigationHandle& handle) {
  if (!BrowserNavigationReady(session, request) || !target_tab_ ||
      handle.GetWebContents() != target_tab_->GetContents() ||
      !handle.IsInPrimaryMainFrame() || handle.IsRendererInitiated() ||
      handle.GetNavigationId() == 0 ||
      (navigation_->id != 0 && navigation_->id != handle.GetNavigationId()) ||
      (navigation_->browser_navigation_id != 0 &&
       navigation_->browser_navigation_id != handle.GetNavigationId()))
    return false;
  navigation_->browser_navigation_id = handle.GetNavigationId();
  return true;
}
std::optional<base::DictValue> AssistantPageActions::CompleteBrowserNavigation(
    const std::string& session, const std::string& request,
    const base::DictValue& document) {
  const auto* old_id = document_.FindString("documentId");
  const auto* new_id = document.FindString("documentId");
  const auto* old_url = document_.FindString("url");
  const auto* new_url = document.FindString("url");
  const auto* old_tab = document_.FindString("tabId");
  const auto* new_tab = document.FindString("tabId");
  if (!BrowserNavigationReady(session, request) || !navigation_->HasConfirmedStart() ||
      !old_id || !new_id || !old_url || !new_url || !old_tab || !new_tab ||
      *old_tab != *new_tab || !target_tab_ ||
      !url::IsSameOriginWith(GURL(*old_url), GURL(*new_url)))
    return std::nullopt;
  navigation_->url = GURL(*new_url);
  navigation_->kind = *old_id == *new_id ? Navigation::Kind::kSameDocument
                                        : Navigation::Kind::kNewDocument;
  busy_ = false;
  if (!NavigationTarget(session)) {
    busy_ = true;
    return std::nullopt;
  }
  auto* frame = target_tab_->GetContents()->GetPrimaryMainFrame();
  navigation_->input_document = frame->GetWeakDocumentPtr();
  ObservePageInput(*frame);
  return base::DictValue().Set("changeKind", *old_id == *new_id ? "same-document" : "new-document")
      .Set("oldDocumentId", *old_id).Set("newDocumentId", *new_id)
      .Set("permissionRevision", permission_revision_);
}
void AssistantPageActions::FinishNavigation() {
  if (!navigation_ || navigation_->awaiting_ack || mutation_in_flight_)
    return;
  if (!NavigationTarget(session_)) {
    Stop(false);
    return;
  }
  navigation_->awaiting_ack = true;
  if (!task_ && !busy_ && navigation_->kind == Navigation::Kind::kSameDocument) {
    // The previous handoff already acknowledged its renderer. There is no
    // outstanding Actor input to cancel before renewing this read grant.
    navigation_->awaiting_ack = false;
    return;
  }
  if (navigation_->old_renderer_disconnected && navigation_->explicitly_requested) {
    NavigationStopped();
    return;
  }
  auto* frame = content::RenderFrameHost::FromID(target_frame_);
  if (!frame || !frame->IsRenderFrameLive()) {
    NavigationStopped();
    return;
  }
  if (navigation_->old_renderer_disconnected) {
    // Actor can settle a renderer tool when its frame is swapped out,
    // without an input ACK. Reconnect only to the live old document.
    // A reused RFH is not proof that the same document owns the endpoint.
    auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
    if (frame != target_document_.AsRenderFrameHostIfValid() ||
        !target_tab_ || !ActiveTask(task) ||
        service_->GetTaskFromTab(*target_tab_) != task) {
      Stop(false);
      return;
    }
    frame->GetRemoteAssociatedInterfaces()->GetInterface(&renderer_);
    renderer_.set_disconnect_handler(base::BindOnce(
        &AssistantPageActions::Disconnected, weak_factory_.GetWeakPtr()));
  }
  if (!renderer_.is_bound() || !renderer_.is_connected() || !task_) {
    Stop(false);
    return;
  }
  // A successful PageTool callback may precede its old Renderer callback.
  // Cancel that exact task on its old channel before querying the ACK barrier.
  renderer_->CancelTool(*task_);
  renderer_.internal_state()->QueryVersion(base::BindOnce(
      [](base::WeakPtr<AssistantPageActions> self, uint32_t) {
        if (self)
          self->NavigationStopped();
      }, weak_factory_.GetWeakPtr()));
}
void AssistantPageActions::NavigationStopped() {
  auto* task = service_ && task_ ? service_->GetTask(*task_) : nullptr;
  const bool same_document = navigation_ &&
      navigation_->kind == Navigation::Kind::kSameDocument;
  if ((!reply_ && !same_document) || (!busy_ && !same_document) || stopping_ ||
      mutation_in_flight_ ||
      !NavigationTarget(session_) || !ActiveTask(task)) {
    if (navigation_ && !stopping_)
      Stop(false);
    return;
  }
  auto owner = weak_factory_.GetWeakPtr();
  task_weak_factory_.InvalidateWeakPtrs();
  service_->StopTask(*task_, actor::ActorTask::StoppedReason::kTaskComplete);
  if (!owner || stopping_ || !navigation_)
    return;
  task_.reset();
  navigation_->awaiting_ack = false;
  renderer_.reset();
  nodes_.clear();
  owned_drag_nodes_.clear();
  click_restrictions_.clear();
  text_target_relations_complete_ = false;
  view_.clear();
  pending_submission_.reset();
  ClearObservedReference();
  document_token_.clear();
  owned_drag_nodes_.clear();
  // Keep only the logical owner. New input still requires a fresh document
  // grant and explicit observation, which creates the next Actor task.
  if (reply_)
    Complete("document-changed", true);
  else
    busy_ = false;
  if (owner && context_changed_) {
    const auto changed = NavigationContextChange();
    if (changed)
      context_changed_.Run(*changed);
  }
}
void AssistantPageActions::Complete(std::string status, bool input_stopped,
                                    std::string failure_code,
                                    bool current_native_value_feedback) {
  approved_post_destination_.reset();
  if (!reply_)
    return;
  auto created = click_opening_ && click_opening_->claimed
      ? created_documents_.find(click_opening_->child_id)
      : created_documents_.end();
  if (click_opening_ && click_opening_->claimed &&
      (status != "applied" || !input_stopped ||
       created == created_documents_.end() || !created->second.contents)) {
    // The browser might already have opened a page. Retire without giving
    // the caller an ordinary click result that could lead to repeating it.
    Stop(/*cancel_load=*/false);
    return;
  }
  if (click_opening_ && click_opening_->denied && status == "applied" &&
      input_stopped) {
    // The click was dispatched and could have other effects. Only the new
    // context was denied, so do not report that the click was never applied.
    status = "unknown";
    failure_code = "kNewTabDeniedByScope";
  }
  auto result = ActionResult(document_, status, input_stopped);
  if (created != created_documents_.end()) {
    result.Set("createdTabId", created->first);
    result.Set("createdTabUrl", created->second.expected_url.spec());
  }
  ClearClickOpening();
  // A policy-selection fact from this single callback, not a value-match,
  // stability, navigation or task-completion proof. All failure paths omit it.
  if (current_native_value_feedback && status == "applied" && input_stopped)
    result.Set("feedbackMode", "current-native-value");
  if (status == "document-changed" && navigation_)
    result.Set("changeKind", navigation_->kind == Navigation::Kind::kSameDocument
                                 ? "same-document" : "new-document");
  if (!failure_code.empty())
    result.Set("failureCode", std::move(failure_code));
  result.Set("ref", ref_.empty() ? base::Value() : base::Value(ref_));
  result.Set("nodes",
             status == "observed" ? nodes_.Clone() : base::ListValue());
  result.Set("truncated", status == "document-changed" ? false : truncated_);
  if (status == "observed")
    result.Set("view", view_.Clone());
  auto reply = std::move(reply_);
  busy_ = false;
  mutation_in_flight_ = false;
  rpc_.clear();
  std::move(reply).Run(std::move(result), {});
}
void AssistantPageActions::CancelRequest(const std::string& rpc) {
  if (rpc_ == rpc && busy_)
    Stop();
}
std::optional<AssistantPageActions::Interruption>
AssistantPageActions::InterruptByUser(const std::string& active_session) {
  const bool live = !request_.empty();
  Interruption owner{live ? session_ : stopped_session_,
                     live ? request_ : stopped_request_, live};
  if (owner.request.empty() || owner.session != active_session)
    return std::nullopt;
  // Copy ownership before End: no-task stops can synchronously clear it and
  // callbacks can destroy this object. Host notification must not await ACK.
  if (live) {
    user_stop_requested_ = true;
    End();
  }
  return owner;
}
void AssistantPageActions::Invalidate(const std::string& tab_id,
                                      bool cancel_load) {
  if ((document_.FindString("tabId") && *document_.FindString("tabId") == tab_id) ||
      (approved_foreground_ && approved_foreground_->tab_id == tab_id))
    Stop(cancel_load);
}
void AssistantPageActions::End(AssistantNativeChannel::Reply reply, bool cancel_load) {
  if (request_.empty()) {
    if (reply)
      std::move(reply).Run(base::DictValue().Set("inputStopped", true), {});
    return;
  }
  if (stop_reply_) {
    if (reply)
      std::move(reply).Run({}, "unavailable");
    return;
  }
  stop_reply_ = std::move(reply);
  Stop(cancel_load && busy_);
}
void AssistantPageActions::Stop(bool cancel_load, std::string failure_code,
                                const base::Location& from) {
  workspace_takeover_.Reset();
  workspace_pause_acknowledged_ = false;
  if (workspace_pause_ack_) std::move(workspace_pause_ack_).Run(false);
  browser_input_stopped_.Reset();
  approved_post_destination_.reset();
  if (busy_ || navigation_candidate_ || navigation_) {
    VLOG(1) << "Aegis navigation stop id=" << (navigation_ ? navigation_->id : 0)
            << " actorHandle=" << (navigation_ ? navigation_->tool_navigation_id.value_or(0) : 0)
            << " from=" << from.function_name() << ':' << from.line_number()
            << " failureCode=" << failure_code
            << " inputInFlight=" << mutation_in_flight_
            << " awaitingAck=" << (navigation_ && navigation_->awaiting_ack);
  }
  ClearClickOpening();
  created_documents_.clear();
  ClearApprovedForeground();
  InvalidateTabApproval();
  pending_user_yield_ = false;
  page_input_observer_.reset();
  // Stop ends the logical RID. NavigationStopped's successful Actor handoff
  // deliberately does not call Stop and must preserve task-duration authority.
  if (!request_.empty() && task_ending_)
    task_ending_.Run(session_, request_, permission_revision_);
  auto changed = NavigationContextChange();
  const bool settling_navigation = navigation_.has_value();
  const bool actor_handles_navigation_cancel = navigation_ && navigation_->explicitly_requested;
  navigation_.reset();
  navigation_candidate_ = false;
  task_weak_factory_.InvalidateWeakPtrs();
  if (stopping_) {
    auto* old_frame = content::RenderFrameHost::FromID(target_frame_);
    if (!old_frame || !old_frame->IsRenderFrameLive())
      Stopped();
    else if (stop_reply_ &&
             (!renderer_.is_bound() || !renderer_.is_connected()))
      std::move(stop_reply_)
          .Run(base::DictValue().Set("inputStopped", false), {});
    return;
  }
  stopping_ = true;
  pending_submission_.reset();
  ClearObservedReference();
  owned_drag_nodes_.clear();
  const auto* actor_task =
      service_ && task_ ? service_->GetTask(*task_) : nullptr;
  const bool owned_load = cancel_load && !actor_handles_navigation_cancel &&
                          (mutation_in_flight_ || settling_navigation) && actor_task &&
                          !actor_task->IsUnderUserControl();
  weak_factory_.InvalidateWeakPtrs();
  auto owner = weak_factory_.GetWeakPtr();
  if (changed && context_changed_) {
    changed->phase = AssistantActionContextChange::Phase::kRetired;
    context_changed_.Run(*changed);
    if (!owner) return;
  }
  if (reply_)
    Complete("unknown", false, std::move(failure_code));
  if (!owner)
    return;
  if (renderer_.is_bound())
    renderer_.set_disconnect_handler(
        base::BindOnce(&AssistantPageActions::Disconnected, owner));
  const bool had_task = task_.has_value();
  // StopTask invokes its callback before cancelling: mark the gate first.
  if (service_ && task_ && service_->GetTask(*task_))
    service_->StopTask(*task_, actor::ActorTask::StoppedReason::kStoppedByUser);
  if (!owner)
    return;
  auto* frame = content::RenderFrameHost::FromID(target_frame_);
  if (frame && owned_load)
    content::WebContents::FromRenderFrameHost(frame)->Stop();
  if (!owner)
    return;
  frame = content::RenderFrameHost::FromID(target_frame_);
  if (!had_task || !frame || !frame->IsRenderFrameLive()) {
    Stopped();
    return;
  }
  if (!renderer_.is_bound() || !renderer_.is_connected()) {
    if (stop_reply_)
      std::move(stop_reply_)
          .Run(base::DictValue().Set("inputStopped", false), {});
    return;  // A live but disconnected renderer is not a stop acknowledgement.
  }
  // Associated messages share the actual old frame's ordered channel. This
  // round trip acknowledges synchronous CancelTool handling, not JS rollback.
  // This pinned Chromium AssociatedRemote exposes the standard control query
  // through its public state accessor, rather than a QueryVersion wrapper.
  renderer_.internal_state()->QueryVersion(base::BindOnce(
      [](base::WeakPtr<AssistantPageActions> self, uint32_t) {
        if (self)
          self->Stopped();
      },
      weak_factory_.GetWeakPtr()));
}
void AssistantPageActions::Stopped() {
  if (reply_)
    Complete("unknown", true);
  if (!request_.empty()) {
    stopped_session_ = session_;
    stopped_request_ = request_;
  }
  task_.reset();
  renderer_.reset();
  request_.clear();
  session_.clear();
  rpc_.clear();
  pending_submission_.reset();
  ClearObservation();
  busy_ = false;
  stopping_ = false;
  mutation_in_flight_ = false;
  if (stop_reply_)
    std::move(stop_reply_).Run(base::DictValue().Set("inputStopped", true), {});
}
void AssistantPageActions::ClearObservation() {
  page_input_observer_.reset();
  document_.clear();
  ClearObservedControls();
  target_document_ = {};
  target_frame_ = {};
  target_tab_.reset();
}
void AssistantPageActions::ClearObservedReference() {
  ref_.clear();
  observed_text_values_.clear();
}
void AssistantPageActions::ClearObservedControls() {
  ClearObservedReference();
  nodes_.clear();
  owned_drag_nodes_.clear();
  click_restrictions_.clear();
  text_target_relations_complete_ = false;
  view_.clear();
  document_token_.clear();
  truncated_ = false;
}
void AssistantPageActions::Disconnected() {
  auto* frame = content::RenderFrameHost::FromID(target_frame_);
  const auto* original_url = document_.FindString("url");
  if (navigation_ && navigation_->kind == Navigation::Kind::kNewDocument &&
      navigation_->id != 0 && navigation_->HasConfirmedStart() &&
      original_url && url::Origin::Create(navigation_->url) ==
                          url::Origin::Create(GURL(*original_url)) &&
      busy_ && !stopping_ && !pending_user_yield_ &&
      target_tab_) {
    // A recognized navigation can close the old channel before the new
    // document commits, while the old RenderFrameHost is still live.
    // A renderer tool still needs a separate stop ACK while its frame lives.
    VLOG(1) << "Aegis navigation old renderer disconnected id=" << navigation_->id;
    renderer_.reset();
    const bool already_disconnected = navigation_->old_renderer_disconnected;
    navigation_->old_renderer_disconnected = true;
    if (navigation_->awaiting_ack) {
      if (navigation_->explicitly_requested || !frame || !frame->IsRenderFrameLive()) {
        NavigationStopped();
      } else if (already_disconnected) {
        // The rebound old-document channel also failed to acknowledge.
        Stop(false);
      } else {
        navigation_->awaiting_ack = false;
        FinishNavigation();
      }
    }
    return;
  }
  if (navigation_ && navigation_->kind == Navigation::Kind::kNewDocument && busy_ && !stopping_ &&
      (!frame || !frame->IsRenderFrameLive())) {
    renderer_.reset();
    if (!mutation_in_flight_)
      NavigationStopped();
    return;
  }
  if (!frame || !frame->IsRenderFrameLive()) {
    if (!stopping_)
      Stop();
    else
      Stopped();
  } else if (!stopping_)
    Stop();
  else if (stop_reply_)
    std::move(stop_reply_)
        .Run(base::DictValue().Set("inputStopped", false), {});
}
}  // namespace aegis::assistant
