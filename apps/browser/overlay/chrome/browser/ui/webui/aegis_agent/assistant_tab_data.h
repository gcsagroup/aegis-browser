// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_TAB_DATA_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_TAB_DATA_H_

#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>
#include "base/callback_list.h"
#include "base/functional/callback.h"
#include "base/unguessable_token.h"
#include "content/public/browser/web_contents_user_data.h"

class GURL;
class BrowserWindowInterface;
namespace content {
class RenderFrameHost;
}

namespace aegis::assistant {
// Native replicas/creation facts only. This object never grants page access.
class AssistantTabData : public content::WebContentsUserData<AssistantTabData> {
 public:
  struct ConversationSnapshot {
    // Existing random Broker context identity also distinguishes its lifetime.
    std::string context_id;
    std::string session_id;
    int manual_version = 0;
  };
  // A synchronous browser creation call may pump a nested UI loop. Unknown
  // classification waits for the outermost call to attach its actual facts.
  class CreationScope {
   public:
    explicit CreationScope(BrowserWindowInterface* window = nullptr);
    ~CreationScope();
    CreationScope(const CreationScope&) = delete;
    CreationScope& operator=(const CreationScope&) = delete;
    const std::optional<ConversationSnapshot>& conversation_snapshot() const {
      return conversation_snapshot_;
    }
   private:
    bool enabled_;
    std::optional<ConversationSnapshot> conversation_snapshot_;
  };
  static bool CreationInProgress();
  static base::CallbackListSubscription ObserveCreationFinished(base::RepeatingClosure callback);
  // Synchronous, read-only queries of an actual window. The subscription list
  // stores no selected SID; only its matching window owner may answer.
  using ConversationQuery = base::RepeatingCallback<void(
      BrowserWindowInterface*, std::vector<ConversationSnapshot>&)>;
  static base::CallbackListSubscription ObserveConversationQuery(
      ConversationQuery callback);
  static std::optional<ConversationSnapshot> CaptureConversation(
      BrowserWindowInterface* window);
  struct Creation {
    std::string kind = "pending";
    std::optional<bool> user_initiated;
    std::string source_tab_id;
    std::string source_session_id;
    // In-memory provenance, never a binding or an access grant.
    std::string source_request_id;
    std::string source_kind;
    // Native-only origin of an attributed workspace click. Not restored or
    // serialized, and never itself a page grant.
    std::string workspace_control_epoch;
    // Native-only fact. nullopt is unconfirmed; an empty session is a known
    // window without a selection. Neither state is future sharing consent.
    // This is separate from legacy opener/task provenance and grants nothing.
    std::optional<ConversationSnapshot> conversation_snapshot;
  };
  static Creation Capture(content::WebContents* source, bool user_gesture);
  static bool Enabled();
  using OpenedContents = base::OnceCallback<void(content::WebContents&)>;
  using ClaimOpening = base::OnceCallback<OpenedContents(
      content::RenderFrameHost&, const GURL&)>;
  void ExpectAttributedOpening(const base::UnguessableToken& action,
                                ClaimOpening claim);
  void ForgetAttributedOpening(const base::UnguessableToken& action);
  OpenedContents ClaimAttributedOpening(content::RenderFrameHost& opener,
                                        const GURL& target,
                                        const base::UnguessableToken& action);
  void MarkAttributedChild(Creation creation, OpenedContents inserted);
  OpenedContents TakeAttributedInsertionCallback();
  // Browser-owned TabRestore extra_data. This is a CID correlation only:
  // never a document identity, sharing intent, capability or read grant.
  // Callers must check the normal Profile; disabled mode leaves data untouched.
  // Restore refuses to replace any existing binding or creation facts.
  static constexpr char kRestoreDataKey[] = "aegis.assistant.conversation";
  static void PopulateRestoreData(
      content::WebContents* contents,
      std::map<std::string, std::string>& extra_data);
  static bool RestoreFromData(
      content::WebContents* contents,
      const std::map<std::string, std::string>& extra_data);
  static void CopyForDiscard(content::WebContents* old_contents,
                             content::WebContents* new_contents);
  void SetCreation(Creation creation);
  // Atomic facts for an actual newly inserted workspace page. The caller must
  // prove that physical creation; metadata alone grants no reading or input.
  // Only pristine pending metadata can commit, so cleared ownership cannot be
  // reclaimed by replaying immutable creation facts.
  bool SetWorkspaceCreation(Creation creation);
  // The Broker separately proves the exact first document and live controller.
  // A prior same-SID catalog bind is correlation only and may be retained.
  bool CommitAttributedWorkspaceChild(const std::string& session,
                                      const std::string& request,
                                      const std::string& control_epoch);
  bool HasPendingAttributedWorkspaceChild() const {
    return attributed_workspace_pending_;
  }
  // Current-run association of an existing original page. The Broker must
  // prove its frozen source; these facts never grant reading or input.
  // A delayed cleanup may remove only its exact association generation.
  bool SetWorkspaceSourceAssociation(const std::string& session, const std::string& token);
  bool ClearWorkspaceSourceAssociation(const std::string& session, const std::string& token);
  void MarkIndependent(
      std::optional<ConversationSnapshot> conversation_snapshot = std::nullopt);
  bool CanShareCreated(const std::string& context, const std::string& session,
                       int manual_version) const;
  // Call only after complete grant validation, before publishing callbacks.
  void ConsumeCreatedSharing() { created_sharing_consumed_ = true; }
  void MarkHistory(const std::string& session);
  void SetBinding(const std::string& session);
  // Caller validates capacity and commits browser grants before this notification.
  void StartConversation(const std::string& session);
  // History switches the binding without sharing the current page with it.
  void OpenConversation(const std::string& session);
  // Browser verifies the complete move first. Commit all metadata before any
  // observer can reenter; the returned closure only publishes notifications.
  static base::OnceClosure CommitBranchMetadata(
      const std::vector<AssistantTabData*>& owned,
      const std::vector<AssistantTabData*>& shared,
      const std::string& previous, const std::string& session);
  void SetShared(const std::string& session, bool shared);
  // Commit metadata before the Broker publishes related grants/view epochs.
  // The returned weak notification may run after reentrant teardown.
  base::OnceClosure CommitSharedMetadata(const std::string& session, bool shared);
  base::CallbackListSubscription Observe(base::RepeatingClosure callback);
  const Creation& creation() const { return creation_; }
  const std::string& binding() const { return binding_; }
  const std::string& workspace_owner() const { return workspace_owner_; }
  const std::string& workspace_source_session() const { return workspace_source_session_; }
  const std::string& workspace_source_token() const { return workspace_source_token_; }
  const std::set<std::string>& shared() const { return shared_; }
  ~AssistantTabData() override;
 private:
  bool created_sharing_consumed_ = false;
  bool attributed_workspace_pending_ = false;
  class AttributedChildNavigation;
  friend content::WebContentsUserData<AssistantTabData>;
  explicit AssistantTabData(content::WebContents* contents);
  Creation creation_;
  std::optional<base::UnguessableToken> expected_opening_;
  ClaimOpening claim_opening_;
  OpenedContents attributed_insertion_;
  std::unique_ptr<AttributedChildNavigation> attributed_navigation_;
  std::string binding_;
  // Current-run physical-page ownership only; never restored as permission.
  std::string workspace_owner_;
  // Separate from immutable creation/Source binding/sharing and never restored.
  std::string workspace_source_session_, workspace_source_token_;
  std::set<std::string> shared_;
  std::deque<std::string> shared_order_;
  base::RepeatingClosureList changed_;
  WEB_CONTENTS_USER_DATA_KEY_DECL();
};
}  // namespace aegis::assistant
#endif
