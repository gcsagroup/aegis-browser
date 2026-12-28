// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_PAGE_ACTIONS_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_PAGE_ACTIONS_H_

#include <memory>
#include <map>
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include "base/callback_list.h"
#include "base/location.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/unguessable_token.h"
#include "base/values.h"
#include "chrome/browser/actor/actor_keyed_service.h"
#include "chrome/browser/aegis/agent/agent_observation.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_native_channel.h"
#include "chrome/common/chrome_render_frame.mojom.h"
#include "chrome/common/actor.mojom.h"
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/weak_document_ptr.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "url/gurl.h"

namespace blink {
class WebInputEvent;
}

namespace content {
class NavigationHandle;
class RenderWidgetHost;
class WebContents;
}

class BrowserWindowInterface;
class Profile;
namespace tabs {
class TabInterface;
}
namespace aegis::assistant {
struct AssistantActionContextChange {
  enum class Phase { kPending, kReady, kRetired };
  std::string session, request;
  int permission_revision;
  base::DictValue old_document;
  Phase phase;
};
// Physical execution/permission lifetime only. No model or chat state machine.
// One runner per actual window. A cancelled executor holds the gate until the
// old renderer acknowledges its input cancellation (or is known destroyed).
class AssistantPageActions {
  friend class AssistantReloadTestAccess;
 public:
  using UserInterrupted = base::RepeatingCallback<void(const std::string&, const std::string&)>;
  using ContextChanged = base::RepeatingCallback<void(const AssistantActionContextChange&)>;
  // Native authority only; no external observers or physical input here.
  using TaskEnding = base::RepeatingCallback<void(const std::string&, const std::string&, int)>;
  explicit AssistantPageActions(Profile* profile, UserInterrupted interrupted = {},
                                ContextChanged context_changed = {},
                                TaskEnding task_ending = {});
  ~AssistantPageActions();
  bool Begin(const std::string& session, const std::string& request,
             int permission_revision = 0);
  bool Owns(const std::string& session, const std::string& request) const;
  std::string_view LiveSession() const;
  bool CanKeepObservedTab() const;
  // A logical View may retire a settled physical Actor before a browser load.
  // This is not permission to retry an in-flight or user-controlled action.
  bool CanRetireForBrowserNavigation() const;
  // Physical identity survives tab moves; this is not a document/input grant.
  bool TargetsTab(const tabs::TabInterface& tab) const;
  bool HasPendingNavigation() const { return navigation_.has_value(); }
  bool DispatchingInput(const std::string& rpc) const {
    return rpc_ == rpc && busy_ && mutation_in_flight_ && !stopping_ &&
           !pending_user_yield_ && !user_stop_requested_ && !control_pause_requested_;
  }
  bool UserStopRequested() const { return user_stop_requested_; }
  bool ControlPauseRequested() const { return control_pause_requested_; }
  // Workspace control transfer retains this SID/RID and the real ActorTask.
  // The callback only reports the old renderer's ordered cancellation ACK.
  void SetWorkspaceTakeover(base::RepeatingClosure takeover);
  void PauseWorkspace(base::OnceCallback<void(bool)> acknowledged);
  bool ResumeWorkspace();
  bool ResumeStoppedWorkspace(const std::string& session, const std::string& request);
  static bool ValidWorkspaceQuery(const base::DictValue& query);
  bool HasUnfinishedWorkOutsideActiveTab() const;
  bool MatchesObservedTab(const tabs::TabInterface& tab,
                          const base::DictValue& document) const;
  // Identifies the exact first document. Never authorizes foreground input.
  bool MatchesCreatedDocument(const std::string& tab_id,
                              const tabs::TabInterface& tab) const;
  bool CanUseCreatedDocument(const std::string& tab_id,
                             const tabs::TabInterface& tab) const;
  bool HasApprovedForeground(const tabs::TabInterface& tab) const;
  bool ConsumeApprovedSelection(const tabs::TabInterface* old_tab,
                                const tabs::TabInterface* new_tab);
  void RetireCreatedDocument(const std::string& tab_id);
  void InvalidateTabApproval();
  bool StoppedFor(const std::string& session, const std::string& request) const;
  bool SessionMatches(const std::string& session) const;
  bool idle() const {
    return request_.empty() && !stopping_ && !busy_ && !task_;
  }
  void Run(const std::string& rpc,
           tabs::TabInterface& tab,
           base::DictValue document,
           const base::DictValue& query,
           AssistantNativeChannel::Reply reply,
           bool background_value_control = false,
           bool may_open_child = false,
           bool observed_shared_activation = false,
            bool workspace_hover = false,
            const std::string& workspace_child_epoch = std::string());
  void End(AssistantNativeChannel::Reply reply = {}, bool cancel_load = true);
  struct Interruption {
    std::string session, request;
    bool had_live_owner;
  };
  // An ended receipt is only a cancellation hint, never operation authority.
  std::optional<Interruption> InterruptByUser(
      const std::string& active_session);
  void CancelRequest(const std::string& rpc);
  void Invalidate(const std::string& tab_id, bool cancel_load = true);
  // These facts come only from the tracked WebContents, never the model.
  bool NavigationStarted(const std::string& tab_id,
                         content::NavigationHandle& navigation);
  void NavigationReadyToCommit(content::NavigationHandle& navigation);
  bool DocumentReplaced(const std::string& tab_id,
                        content::RenderFrameHost& frame);
  void NavigationFinished(content::NavigationHandle& navigation);
  bool SameDocumentNavigation(const std::string& tab_id,
                              content::NavigationHandle& navigation);
  std::optional<AssistantActionContextChange> NavigationContextChange() const;
  std::optional<std::string> NavigationTarget(const std::string& session) const;
  bool NavigationInputStopped() const;
  void ConsumeNavigationGrant(const base::DictValue& document);
  const base::DictValue* AcknowledgedHandoffDocument(
      const std::string& session, const std::string& request) const;
  // Stop the old physical Actor without ending this exact logical request.
  // Only the broker's subsequently verified browser handle may renew its doc.
  bool PrepareBrowserNavigation(const std::string& session,
      const std::string& request, int permission_revision,
      tabs::TabInterface& source, const GURL& destination,
      base::OnceClosure input_stopped);
  bool BrowserNavigationReady(const std::string& session,
                              const std::string& request) const;
  bool ConfirmBrowserNavigation(const std::string& session,
      const std::string& request, content::NavigationHandle& handle);
  std::optional<base::DictValue> CompleteBrowserNavigation(
      const std::string& session, const std::string& request,
      const base::DictValue& document);

 private:
  class PageInputObserver;
  void ObservePageInput(content::RenderFrameHost& frame);
  void YieldForPageInput(const content::RenderWidgetHost& widget,
                         const blink::WebInputEvent& event);
  base::UnguessableToken ExpectClickOpening(tabs::TabInterface& source,
                                           bool may_open_child,
                                           const std::string& workspace_child_epoch);
  bool IsCurrentClickOpening(const base::UnguessableToken& action) const;
  base::OnceCallback<void(content::WebContents&)> ClaimClickOpening(
      const base::UnguessableToken& action,
      content::RenderFrameHost& opener,
      const GURL& target_url);
  void ConfirmClickOpening(const base::UnguessableToken& action,
                           const GURL& target_url,
                           content::WebContents& child);
  void ClearClickOpening();
  void OpenTab(const std::string& rpc,
               tabs::TabInterface& source,
               base::DictValue document,
               const GURL& destination,
               AssistantNativeChannel::Reply reply);
  void RunTabCommand(const std::string& rpc,
                   tabs::TabInterface& tab,
                   const base::DictValue& document,
                   const base::DictValue& query,
                   AssistantNativeChannel::Reply reply,
                   bool observed_shared_activation);
  const char* TabCloseError(tabs::TabInterface& tab,
                            const base::DictValue& document) const;
  const char* TabActivationError(tabs::TabInterface& tab,
                                 const base::DictValue& document,
                                 bool observed_shared_activation) const;
  void FinishTabCommandAfterAck(bool close,
                                bool observed_shared_activation,
                                base::WeakPtr<tabs::TabInterface> tab,
                                base::WeakPtr<tabs::TabInterface> active,
                                content::WeakDocumentPtr target_document,
                                base::DictValue document);
  void CloseTab(base::WeakPtr<tabs::TabInterface> tab,
                base::WeakPtr<tabs::TabInterface> active,
                const base::DictValue& document,
                AssistantNativeChannel::Reply reply);
  void ActivateTab(base::WeakPtr<tabs::TabInterface> tab,
                   base::WeakPtr<tabs::TabInterface> active,
                   content::WeakDocumentPtr target_document,
                   const base::DictValue& document,
                   AssistantNativeChannel::Reply reply,
                   bool observed_shared_activation);
  void SubmissionPrepared(std::string call_id, int enter_node_id,
                          actor::mojom::AegisSubmissionPreviewPtr preview);
  void DispatchAction(const std::string& rpc, tabs::TabInterface& tab,
                      std::unique_ptr<actor::ToolRequest> action,
                      bool may_navigate, AssistantNativeChannel::Reply reply,
                      bool current_native_value_feedback = false,
                      bool ordinary_click = false,
                      bool guarded_foreground_fill = false);
  void Observed(bool offscreen_link_hints,
                bool capture_scroll_containers,
                actor::ActorKeyedService::TabObservationResult result);
  void Performed(bool current_native_value_feedback, bool is_select,
                 bool is_scroll, bool ordinary_click,
                 bool guarded_foreground_fill,
                 std::vector<actor::ActionResultWithLatencyInfo> results,
                 actor::TabObservationStrategy strategy);
  void Complete(std::string status, bool input_stopped,
                std::string failure_code = {},
                bool current_native_value_feedback = false);
  void Stop(bool cancel_load = true, std::string failure_code = {},
            const base::Location& from = FROM_HERE);
  void ClearObservation();
  void ClearObservedReference();
  void ClearObservedControls();
  void Stopped();
  void Disconnected();
  bool MatchesForegroundDocument(const tabs::TabInterface& tab) const;
  bool IsForegroundHandoffTarget(content::RenderFrameHost& frame) const;
  bool IsNavigationInputTarget(content::RenderFrameHost& frame) const;
  void ClearApprovedForeground();
  void ConfirmExplicitNavigationStart(int64_t tool_navigation_id);
  void FinishNavigation();
  void NavigationStopped();
  void BrowserInputStopped();
  raw_ptr<Profile> profile_;
  UserInterrupted user_interrupted_;
  ContextChanged context_changed_;
  TaskEnding task_ending_;
  // Survives Stop's synchronous result/Actor callbacks until a new Begin.
  // Local cancellation and browser-owned navigation do not set this fact.
  bool user_stop_requested_ = false;
  // kTaskPaused precedes Actor's final state, so it is not a user-stop fact.
  // It blocks this physical request while the posted state check settles it.
  bool control_pause_requested_ = false;
  bool workspace_pause_acknowledged_ = false;
  base::RepeatingClosure workspace_takeover_;
  base::OnceCallback<void(bool)> workspace_pause_ack_;
  void WorkspacePauseAcknowledged(bool stopped);
  std::optional<base::CallbackListSubscription> task_changes_;
  base::WeakPtr<actor::ActorKeyedService> service_;
  std::optional<actor::TaskId> task_;
  std::string session_, request_, rpc_, ref_, document_token_;
  struct PendingSubmission {
    std::string challenge, call_id;
    int enter_node_id;
    actor::mojom::AegisSubmissionPreviewPtr preview;
  };
  std::optional<PendingSubmission> pending_submission_;
  std::optional<GURL> approved_post_destination_;
  struct PendingTabCommand {
    bool close;
    std::string challenge;
    std::string call_id;
    base::WeakPtr<tabs::TabInterface> active;
    base::DictValue document;
  };
  std::optional<PendingTabCommand> pending_tab_command_;
  bool tab_command_waiting_for_ack_ = false;
  bool submission_denied_ = false;
  int permission_revision_ = 0;
  std::string stopped_session_, stopped_request_;
  base::DictValue document_;
  base::DictValue view_;
  base::ListValue nodes_;
  // Native-only exact APC values for this one-use ref, never model projection.
  std::map<int, std::string> observed_text_values_;
  std::map<int, optimization_guide::proto::ContentAttributes> owned_drag_nodes_;
  std::map<int, agent::ObservedClickRestriction> click_restrictions_;
  bool text_target_relations_complete_ = false;
  bool truncated_ = false, busy_ = false, stopping_ = false;
  bool mutation_in_flight_ = false;
  bool navigation_candidate_ = false;
  void ApprovedFormRedirected(content::NavigationHandle& navigation,
                              bool see_other_get);
  struct Navigation {
    enum class Kind { kNewDocument, kSameDocument };
    Kind kind;
    int64_t id;
    GURL url;
    bool awaiting_ack = false;
    bool explicitly_requested = false;
    std::optional<int64_t> tool_navigation_id = std::nullopt;
    std::optional<int> expected_history_entry_id = std::nullopt;
    content::WeakDocumentPtr cached_destination = {};
    bool cached_commit_confirmed = false;
    bool old_renderer_disconnected = false;
    bool ineligible_form_redirect = false;
    // The committed document may yield to user input before it may be used.
    content::WeakDocumentPtr input_document = {};
    // The browser owns this handle. It is never an Actor NavigateTool ID.
    bool browser_owned = false;
    bool browser_dispatching = false;
    // Navigate may return this handle before DidStartNavigation fills id.
    int64_t browser_navigation_id = 0;
    // Set only by the trusted commit callback for this physical document.
    bool same_document_committed = false;

    bool HasConfirmedStart() const {
      return !ineligible_form_redirect &&
             (browser_owned ? id != 0 && browser_navigation_id == id
                            : !explicitly_requested ||
                                  (id != 0 && tool_navigation_id == id));
    }
  };
  std::optional<Navigation> navigation_;
  base::OnceClosure browser_input_stopped_;
  base::WeakPtr<tabs::TabInterface> target_tab_;
  content::WeakDocumentPtr target_document_;
  content::GlobalRenderFrameHostId target_frame_;
  std::unique_ptr<PageInputObserver> page_input_observer_;
  struct ApprovedForeground {
    std::string tab_id;
    base::WeakPtr<tabs::TabInterface> from;
    base::WeakPtr<tabs::TabInterface> target;
    content::WeakDocumentPtr document;
    GURL url;
    bool created_target;
    bool selected = false;
  };
  // A browser-owned selection fact in the existing RID, not a chat binding.
  std::optional<ApprovedForeground> approved_foreground_;
  std::unique_ptr<PageInputObserver> foreground_input_observer_;
  struct CreatedDocument {
    base::WeakPtr<content::WebContents> contents;
    int64_t initial_navigation_id;
    GURL expected_url;
    content::WeakDocumentPtr document;
    std::optional<content::WeakDocumentPtr> initial_opener;
  };
  // Volatile scope of the current action request. Catalog provenance can
  // survive End, while these exact document identities cannot.
  std::map<std::string, CreatedDocument> created_documents_;
  struct ClickOpening {
    base::UnguessableToken action;
    base::WeakPtr<content::WebContents> source;
    base::WeakPtr<BrowserWindowInterface> window;
    std::string child_id;
    bool may_open_child;
    std::string workspace_child_epoch;
    bool denied = false;
    bool claimed = false;
  };
  std::optional<ClickOpening> click_opening_;
  bool pending_user_yield_ = false;
  mojo::AssociatedRemote<chrome::mojom::ChromeRenderFrame> renderer_;
  AssistantNativeChannel::Reply reply_, stop_reply_;
  // Policy callbacks follow the existing Actor task, not each APC observation.
  base::WeakPtrFactory<AssistantPageActions> task_weak_factory_{this};
  // A captured user interruption must survive Stop() retiring the execution
  // callbacks for that request. Only runner destruction retires this fact.
  base::WeakPtrFactory<AssistantPageActions> lifetime_weak_factory_{this};
  base::WeakPtrFactory<AssistantPageActions> weak_factory_{this};
};
}  // namespace aegis::assistant
#endif
