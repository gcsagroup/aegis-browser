// Copyright 2026 GCSA

#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_BROWSER_BROKER_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_BROWSER_BROKER_H_

#include <cstdint>
#include <cstddef>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/callback_list.h"
#include "base/functional/function_ref.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/values.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_native_channel.h"

class BrowserWindowInterface;
class GURL;
class Profile;
namespace content {
class NavigationHandle;
class RenderFrameHost;
class WebContents;
}
namespace tabs {
class TabInterface;
}

namespace aegis::assistant {
class AssistantPageActions;
class AssistantReloadTestAccess;
struct AssistantActionContextChange;

// Browser-owned facts and revocable read/action grants. Each actual BWI owns one
// context; temporary sidebar surfaces merely expose UI capabilities for it.
class AssistantBrowserBroker : public ProfileObserver {
 public:
  using ContextClosed = base::RepeatingCallback<void(const std::string&)>;
  using ContextChanged = base::RepeatingCallback<void(const std::string&, int)>;
  using ActionInterrupted = base::RepeatingCallback<void(const std::string&, const std::string&, const std::string&)>;
  using ActionContextChanged = base::RepeatingCallback<void(base::DictValue)>;
  AssistantBrowserBroker(Profile* profile, ContextClosed context_closed,
                         ContextChanged context_changed, ActionInterrupted action_interrupted = {},
                         ActionContextChanged action_context_changed = {});
  ~AssistantBrowserBroker() override;
  bool OpenSurface(const std::string& surface_id,
                   base::WeakPtr<BrowserWindowInterface> window,
                   base::DictValue& registration);
  bool ConfirmSurface(const std::string& surface_id);
  void CloseSurface(const std::string& surface_id);
  void SetSurfaceVisible(const std::string& surface_id, bool visible);
  void Reset();
  // Retire one Host generation without forgetting the live browser's chats.
  void ResetForServiceRestart();
  void HandleRequest(const std::string& id, const std::string& method,
                     const base::DictValue& payload,
                     AssistantNativeChannel::Reply reply);
  void CancelRequest(const std::string& id);
  bool InterruptActions(BrowserWindowInterface& window);

 private:
  friend class AssistantReloadTestAccess;
  friend class AssistantWorkspaceTestAccess;
  struct Surface;
  struct WindowContext;
  WindowContext* EnsureWindowContext(
      base::WeakPtr<BrowserWindowInterface> window,
      const std::string& selected_session = {});
  void Reset(bool preserve_live_conversations);
  struct Document;
  struct ReadRequest;
  struct NavigationBinding;
  class NavigationObserver;
  // Routing facts only until the versioned request/target contract is wired.
  void HandleConversationView(WindowContext& context,
                              const base::DictValue& payload,
                              AssistantNativeChannel::Reply reply);
  void HandleNavigationBind(WindowContext& context, const std::string& rpc,
                            const base::DictValue& payload,
                            AssistantNativeChannel::Reply reply);
  void HandleWorkspace(WindowContext& context, const std::string& rpc,
                       const base::DictValue& payload,
                       AssistantNativeChannel::Reply reply);
  void HandleWorkspaceAction(WindowContext& context, const std::string& rpc,
      const std::shared_ptr<NavigationBinding>& binding, const std::string& tab_id,
      const std::string& stamp, const base::DictValue& query,
      AssistantNativeChannel::Reply reply);
  void AdoptCurrentWorkspacePage(WindowContext& context,
      const std::shared_ptr<NavigationBinding>& binding,
      AssistantNativeChannel::Reply reply);
  bool EnrollWorkspaceTarget(WindowContext& context,
      const std::shared_ptr<NavigationBinding>& binding, const std::string& tab_id);
  void UpdateWorkspaceControl(const std::string& context_id,
      const std::shared_ptr<NavigationBinding>& binding);
  void ChangeWorkspaceControl(const std::string& context_id,
      const std::shared_ptr<NavigationBinding>& binding, const std::string& tab_id,
      const std::string& epoch, bool resume);
  void FinishWorkspaceTakeover(const std::string& context_id,
      const std::shared_ptr<NavigationBinding>& binding);
  bool ClaimWorkspaceControl(WindowContext& context,
      const std::shared_ptr<NavigationBinding>& binding);
  void StartWorkspaceOperation(const std::string& context_id,
      const std::shared_ptr<NavigationBinding>& binding, const std::string& rpc,
      const base::DictValue& payload);
  bool WorkspaceActorCurrent(const WindowContext& context,
                            const NavigationBinding& binding) const;
  void StopWorkspaceActor(const std::string& context_id,
      const std::shared_ptr<NavigationBinding>& binding,
      base::OnceCallback<void(bool)> stopped = {});
  void FlushWorkspaceEnds(const std::string& context_id,
                         const std::shared_ptr<NavigationBinding>& binding);
  void SealWorkspaceUserStop(const std::string& context_id,
                            const std::shared_ptr<NavigationBinding>& binding);
  bool WorkspaceTargetCurrent(const WindowContext& context,
      const NavigationBinding& binding, const std::string& tab_id,
      const std::string& stamp = {}) const;
  bool OwnedWorkspacePage(const WindowContext& context, const std::string& session,
      const std::string& tab_id, const std::string& stamp = {}) const;
  bool AssociatedWorkspacePage(const WindowContext& context, const std::string& session,
      const std::string& tab_id, const std::string& stamp = {}) const;
  bool WorkspaceControlTargetCurrent(const WindowContext& context,
      const NavigationBinding& binding, const std::string& tab_id,
      const std::string& stamp = {}) const;
  base::DictValue WorkspacePageInfo(WindowContext& context,
                                   const std::string& tab_id);
  size_t WorkspaceCreationSlots(const WindowContext& context,
                                const NavigationBinding& binding,
                                const std::string& excluded = std::string()) const;
  void CommitWorkspaceClickChild(const std::string& context_id,
                                 const std::string& tab_id);
  bool WorkspaceViewCurrent(const WindowContext& context,
      const std::string& surface, const std::string& session,
      const std::string& stamp) const;
  bool CanShowConversationLink(const WindowContext& context,
      const std::string& session, const std::string& tab_id,
      const std::string& stamp, const GURL& url) const;
  void HandleWorkspacePreview(WindowContext& context, const std::string& rpc,
      const base::DictValue& payload, AssistantNativeChannel::Reply reply,
      const GURL* clicked_link = nullptr);
  void HandleWorkspaceScreenshot(WindowContext& context, const std::string& rpc,
      const std::string& method, const base::DictValue& payload,
      AssistantNativeChannel::Reply reply);
  std::string WorkspaceScreenshotScopeError(const std::string& context_id,
                                          const std::string& capture_id);
  void CheckWorkspaceScreenshot(const std::string& context_id);
  void CancelWorkspaceScreenshot(const std::string& context_id,
      const std::string& capture_id, const std::string& reason);
  size_t ActiveCaptureCount() const;
  bool CapturePending(const WindowContext& context) const;
  void OpenUserLink(WindowContext& context, const std::string& session,
      const std::string& view_surface, const GURL& url,
      base::RepeatingCallback<bool()> authorized,
      AssistantNativeChannel::Reply reply);
  void FinishWorkspaceNavigation(const std::string& context_id,
      const std::shared_ptr<NavigationBinding>& binding, const std::string& rpc,
      bool committed, bool error, bool download, const std::string& url);
  void FinishWorkspaceOperation(const std::string& context_id,
      const std::shared_ptr<NavigationBinding>& binding, const std::string& rpc,
      const char* navigation, const std::string& url = {});
  void StartReadExtraction(const std::string& rpc, content::WebContents* contents);
  void HandleNavigation(WindowContext& context, const std::string& rpc,
                        const base::DictValue& payload, bool ending,
                        AssistantNativeChannel::Reply reply);
  void HandleTabCommand(WindowContext& context, const base::DictValue& payload,
                        AssistantNativeChannel::Reply reply);
  void HandleDownloadStatus(WindowContext& context, const base::DictValue& payload,
                            AssistantNativeChannel::Reply reply);
  void StartResourceDownload(WindowContext& context, const std::string& session,
      const std::string& tab_id, content::WebContents& contents,
      const std::string* url, AssistantNativeChannel::Reply reply);
  void ReplyDownloadStatus(WindowContext& context, const std::string& session,
      const std::string& guid, AssistantNativeChannel::Reply reply);
  bool NavigationOwnerCurrent(const WindowContext& context,
                              const NavigationBinding& binding,
                              bool check_source_stamp = true) const;
  bool RequestOwnerCurrent(const WindowContext& context,
                           const NavigationBinding& binding) const;
  bool BrowserMutationPending(const WindowContext& context) const;
  bool SelectNavigationTarget(WindowContext& context,
                              const std::shared_ptr<NavigationBinding>& binding,
                              tabs::TabInterface& target);
  void FinishNavigation(const std::string& context_id,
                        const std::shared_ptr<NavigationBinding>& binding,
                        const std::string& rpc, bool committed, bool error, bool download,
                        const std::string& url);
  void StartBrowserNavigation(const std::string& context_id,
      const std::shared_ptr<NavigationBinding>& binding,
      const std::string& rpc, const std::string& url, bool create);
  void RetireNavigations(WindowContext& context,
                         base::FunctionRef<bool(const NavigationBinding&)> matches);
  void EndNavigation(const std::string& context_id,
                     const std::shared_ptr<NavigationBinding>& binding);
  base::DictValue NavigationResult(const WindowContext& context,
                                   const NavigationBinding& binding,
                                   const char* navigation,
                                   const char* presentation,
                                   const std::string& url = {}) const;
  struct ActionPermission {
    bool allowed = false;
    int revision = 0;
    enum class Scope { kNone, kTask, kSession };
    Scope scope = Scope::kNone;
    std::string task_request, task_context;
  };
  // Only authority data changes here; no callbacks or physical input.
  bool ExpireTaskPermission(const std::string& session, const std::string& request,
                            int expected_revision = -1,
                            const std::string& context = {});
  void ExpireTaskPermissions(const std::string& context = {},
                             std::string_view keep_session = {},
                             const AssistantPageActions* keep_runner = nullptr);
  enum class TabActivation { kUnchanged, kUserSelection, kOther };
  class Tracker;
  class WindowObserver;
  struct TrackedTab;
  struct LinkedAction {
    std::string origin_context, surface, origin_tab, origin_stamp;
    std::string target_context, target_tab, target_stamp;
    std::string session, request, rpc, challenge;
    int revision, permission_revision;
    base::DictValue document;
    bool retired = false;
  };
  struct PhysicalActions {
    base::WeakPtr<BrowserWindowInterface> window;
    std::shared_ptr<AssistantPageActions> runner;
    std::optional<LinkedAction> linked;
    bool ui_showing = false;
    std::string generation;
  };
  void ResolvePendingCreations();
  void SyncTabs(const std::string& context_id, bool initial = false,
                TabActivation activation = TabActivation::kUnchanged,
                const tabs::TabInterface* old_tab = nullptr,
                const tabs::TabInterface* new_tab = nullptr);
  void Changed(const std::string& context_id);
  // Publish catalog facts without entering document/Actor/capture callbacks.
  void CatalogChanged(const std::string& context_id);
  void NotifyChanged(const std::string& context_id);
  void NotifyUserActionInterrupted(std::string context_id,
                                   const std::string& session,
                                   const std::string& request);
  void InvalidateTab(const std::string& context_id,
                     const std::string& tab_id, bool cancel_load = true,
                     bool keep_action = false,
                     const base::DictValue* script_route = nullptr,
                     bool same_document_navigation = false,
                     content::NavigationHandle* source_navigation = nullptr);
  void NavigationStarted(const std::string& context_id,
                         const std::string& tab_id,
                         content::NavigationHandle& navigation);
  void NavigationReadyToCommit(const std::string& context_id,
                               content::NavigationHandle& navigation);
  void NavigationFinished(const std::string& context_id,
                          content::NavigationHandle& navigation);
  void SameDocumentNavigation(const std::string& context_id, const std::string& tab_id,
                              content::NavigationHandle& navigation);
  void NotifyActionContextChanged(const std::string& context_id,
                                  const AssistantActionContextChange& change);
  void DocumentReplaced(const std::string& context_id,
                        const std::string& tab_id,
                        content::RenderFrameHost& frame);
  void InvalidateContext(const std::string& context_id);
  void CloseContext(const std::string& context_id);
  std::vector<AssistantNativeChannel::Reply> TakeReadReplies(
      base::FunctionRef<bool(const ReadRequest&)> matches);
  bool CanReadCreatedDocument(const WindowContext& context,
                              const std::string& session,
                              const std::string& request,
                              int revision,
                              int permission_revision,
                              const Document& document) const;
  std::optional<std::string> LinkedReadOriginStamp(
      WindowContext& origin, const std::string& surface_id,
      const std::string& tab_id, const std::string& session_id,
      bool initial);
  std::optional<std::string> ReferenceOriginStamp(
      WindowContext& origin, const std::string& surface_id,
      const std::string& session_id, const std::string& view_stamp,
      const std::string& request_id = std::string());
  void HandleLinkedReadScope(WindowContext& origin,
                             const base::DictValue& payload,
                             const std::string& session_id,
                             AssistantNativeChannel::Reply reply,
                             bool reference = false);
  PhysicalActions* PrepareActionRunner(WindowContext& context,
                                      bool replace_stopped = false,
                                      bool presentation_only = false);
  bool LinkedTargetInUse(const std::string& tab_id) const;
  void RetireLinkedActions(base::FunctionRef<bool(const LinkedAction&)> matches,
                           base::OnceClosure before_stopping = {});
  std::unique_ptr<Document> LinkedActionTarget(WindowContext& origin,
                                                const LinkedAction& action,
                                                std::string& error);
  void PrepareLinkedAction(WindowContext& origin, const std::string& id,
                           const base::DictValue& payload,
                           const std::string& session,
                           AssistantNativeChannel::Reply reply);
  void BeginLinkedAction(WindowContext& origin, const std::string& id,
                         const base::DictValue& payload, const std::string& session,
                         AssistantNativeChannel::Reply reply);
  void RunLinkedAction(WindowContext& origin, PhysicalActions& owner,
                       const std::string& id, const base::DictValue& payload,
                       const std::string& session,
                       AssistantNativeChannel::Reply reply);
  void PruneClosedContexts();
  void PruneActions();
  std::unique_ptr<Document> TabDocument(WindowContext& context,
                                       const std::string& tab_id,
                                       std::string& reason);
  std::unique_ptr<Document> CaptureDocument(WindowContext& context,
                                          const std::string& tab_id,
                                          std::string& reason);
  void FinishRead(const std::string& id, std::string text,
                  bool truncated, const std::string& error);
  void FinishSelection(const std::string& id, const std::string& text, bool too_large);
  void HandleCapture(WindowContext& context, const std::string& request_id,
                     const std::string& method,
                     const base::DictValue& payload,
                     const std::string& session_id,
                     AssistantNativeChannel::Reply reply);
  void HandleScreenshot(WindowContext& context, const std::string& rpc_id,
                        const std::string& method, const base::DictValue& payload,
                        const std::string& session_id,
                        AssistantNativeChannel::Reply reply);
  // Pure validation; it must not destroy the capture while CheckCurrent runs.
  std::string ScreenshotScopeError(const std::string& context_id,
                                   const std::string& capture_id);
  void HandleActionPermission(WindowContext& context,
                              const base::DictValue& payload,
                              const std::string& session_id,
                              AssistantNativeChannel::Reply reply);
  void OnProfileWillBeDestroyed(Profile* profile) override;

  raw_ptr<Profile> profile_;
  const std::string profile_id_;
  ContextClosed context_closed_;
  ContextChanged context_changed_;
  ActionInterrupted action_interrupted_;
  ActionContextChanged action_context_changed_;
  base::CallbackListSubscription creation_finished_;
  base::CallbackListSubscription conversation_query_;
  base::ScopedObservation<Profile, ProfileObserver> observation_{this};
  std::map<std::string, std::unique_ptr<Surface>> surfaces_;
  std::map<std::string, std::unique_ptr<WindowContext>> contexts_;
  std::map<std::string, std::unique_ptr<ReadRequest>> reads_;
  // A synchronous cleanup callback may enter a stronger reset.
  uint64_t reset_generation_ = 0;
  // Physical cancellation must outlive a Host/context reset on a live window.
  std::map<std::string, PhysicalActions> actions_;
  // Session consent survives Host reconnects; task consent ends with its exact RID.
  // Keep revoked epochs: removing one could resurrect a late grant response.
  std::map<std::string, ActionPermission> action_permissions_;
  base::WeakPtrFactory<AssistantBrowserBroker> weak_factory_{this};
};

}  // namespace aegis::assistant
#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_BROWSER_BROKER_H_
