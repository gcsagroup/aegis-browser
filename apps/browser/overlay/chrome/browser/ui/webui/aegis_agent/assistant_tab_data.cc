// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include <algorithm>
#include <utility>
#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/no_destructor.h"
#include "base/strings/string_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/values.h"
#include "chrome/common/aegis/features.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"

namespace aegis::assistant {
namespace {
constexpr size_t kMaxRestoreDataBytes = 256;
bool ValidMetadataIdentity(const std::string* id) {
  return id && !id->empty() && id->size() <= 160 &&
      std::ranges::all_of(*id, [](char ch) {
        return base::IsAsciiAlpha(ch) || base::IsAsciiDigit(ch) ||
               ch == '_' || ch == '-';
      });
}
int creation_depth = 0;
base::RepeatingClosureList& CreationFinished() {
  static base::NoDestructor<base::RepeatingClosureList> callbacks;
  return *callbacks;
}
base::RepeatingCallbackList<void(BrowserWindowInterface*,
    std::vector<AssistantTabData::ConversationSnapshot>&)>& ConversationQueries() {
  static base::NoDestructor<base::RepeatingCallbackList<void(
      BrowserWindowInterface*, std::vector<AssistantTabData::ConversationSnapshot>&)>> callbacks;
  return *callbacks;
}
}  // namespace
AssistantTabData::CreationScope::CreationScope(BrowserWindowInterface* window)
    : enabled_(Enabled()) {
  if (!enabled_) return;
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  conversation_snapshot_ = CaptureConversation(window);
  ++creation_depth;
}
AssistantTabData::CreationScope::~CreationScope() {
  if (!enabled_) return;
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  if (--creation_depth == 0) CreationFinished().Notify();
}
bool AssistantTabData::CreationInProgress() {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  return creation_depth != 0;
}
base::CallbackListSubscription AssistantTabData::ObserveCreationFinished(base::RepeatingClosure callback) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  return CreationFinished().Add(std::move(callback));
}
base::CallbackListSubscription AssistantTabData::ObserveConversationQuery(
    ConversationQuery callback) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  return ConversationQueries().Add(std::move(callback));
}
std::optional<AssistantTabData::ConversationSnapshot> AssistantTabData::CaptureConversation(
    BrowserWindowInterface* window) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  if (!Enabled() || !window) return std::nullopt;
  std::vector<ConversationSnapshot> answers;
  ConversationQueries().Notify(window, answers);
  if (answers.size() != 1 || !ValidMetadataIdentity(&answers.front().context_id) ||
      answers.front().manual_version < 0 ||
      (!answers.front().session_id.empty() && !ValidMetadataIdentity(&answers.front().session_id)))
    return std::nullopt;
  return std::move(answers.front());
}

class AssistantTabData::AttributedChildNavigation final
    : public content::WebContentsObserver {
 public:
  explicit AttributedChildNavigation(content::WebContents& child)
      : WebContentsObserver(&child) {}
  void DidStartNavigation(content::NavigationHandle* navigation) override {
    began_ |= navigation->IsInPrimaryMainFrame();
  }
  bool began() const { return began_; }

 private:
  bool began_ = false;
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(AssistantTabData);
AssistantTabData::AssistantTabData(content::WebContents* contents)
    : WebContentsUserData(*contents) {}
AssistantTabData::~AssistantTabData() = default;
bool AssistantTabData::Enabled() {
  return !aegis::features::BundledAssistantRoot().empty() ||
         base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
             "aegis-assistant-native-channel") == "stdio-v2";
}
void AssistantTabData::ExpectAttributedOpening(
    const base::UnguessableToken& action, ClaimOpening claim) {
  expected_opening_ = action;
  claim_opening_ = std::move(claim);
}

void AssistantTabData::ForgetAttributedOpening(
    const base::UnguessableToken& action) {
  if (expected_opening_ != action)
    return;
  expected_opening_.reset();
  claim_opening_.Reset();
}

AssistantTabData::OpenedContents AssistantTabData::ClaimAttributedOpening(
    content::RenderFrameHost& opener, const GURL& target,
    const base::UnguessableToken& action) {
  if (!claim_opening_ || expected_opening_ != action)
    return {};
  expected_opening_.reset();
  // Consume the entry once even if subsequent validation refuses creation.
  auto claim = std::move(claim_opening_);
  return std::move(claim).Run(opener, target);
}

void AssistantTabData::MarkAttributedChild(Creation creation,
                                           OpenedContents inserted) {
  if (creation_.kind != "pending")
    return;
  attributed_navigation_ =
      std::make_unique<AttributedChildNavigation>(GetWebContents());
  attributed_insertion_ = std::move(inserted);
  attributed_workspace_pending_ = creation.source_kind == "browser-workspace" &&
      !creation.workspace_control_epoch.empty();
  SetCreation(std::move(creation));
}

AssistantTabData::OpenedContents
AssistantTabData::TakeAttributedInsertionCallback() {
  if (!attributed_insertion_)
    return {};
  return base::BindOnce(
      [](std::unique_ptr<AttributedChildNavigation> watch,
         OpenedContents inserted, content::WebContents& child) {
        // Another insertion observer can navigate the page before the broker
        // has a stable tab ID. Do not call a later load its first navigation.
        if (!watch->began())
          std::move(inserted).Run(child);
      },
      std::move(attributed_navigation_), std::move(attributed_insertion_));
}

void AssistantTabData::PopulateRestoreData(
    content::WebContents* contents,
    std::map<std::string, std::string>& extra_data) {
  if (!Enabled() || !contents) return;
  extra_data.erase(kRestoreDataKey);
  const auto* data = FromWebContents(contents);
  if (!data || !ValidMetadataIdentity(&data->binding_)) return;
  base::DictValue value;
  value.Set("version", 1);
  value.Set("sessionId", data->binding_);
  auto serialized = base::WriteJson(value);
  if (serialized && serialized->size() <= kMaxRestoreDataBytes)
    extra_data.emplace(kRestoreDataKey, std::move(*serialized));
}
bool AssistantTabData::RestoreFromData(
    content::WebContents* contents,
    const std::map<std::string, std::string>& extra_data) {
  if (!Enabled() || !contents) return false;
  // This hook is for a fresh restored WebContents, before insertion. A stale
  // restore record must never replace a binding or other existing tab facts.
  const auto* existing = FromWebContents(contents);
  if (existing && (!existing->binding_.empty() || !existing->shared_.empty() || !existing->workspace_source_session_.empty() ||
                   existing->creation_.kind != "pending")) return false;
  const auto found = extra_data.find(kRestoreDataKey);
  if (found == extra_data.end() || found->second.size() > kMaxRestoreDataBytes)
    return false;
  auto value = base::JSONReader::ReadDict(found->second, base::JSON_PARSE_RFC, 3);
  if (!value || value->size() != 2 || value->FindInt("version") != 1 ||
      !value->contains("sessionId") ||
      !ValidMetadataIdentity(value->FindString("sessionId"))) return false;
  GetOrCreateForWebContents(contents)->MarkHistory(*value->FindString("sessionId"));
  return true;
}
AssistantTabData::Creation AssistantTabData::Capture(
    content::WebContents* source, bool user_gesture) {
  Creation result;
  result.kind = user_gesture ? "user-link" : "script";
  result.user_initiated = user_gesture;
  auto* tab = source ? tabs::TabInterface::MaybeGetFromContents(source) : nullptr;
  if (!tab) { result.kind = "unknown"; return result; }
  result.source_tab_id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
  if (user_gesture)
    result.conversation_snapshot =
        CaptureConversation(tab->GetBrowserWindowInterface());
  if (auto* data = FromWebContents(source))
    result.source_session_id = data->binding();
  return result;
}
void AssistantTabData::SetCreation(Creation creation) {
  // A creation fact cannot be replaced by a later navigation/source binding.
  if (creation_.kind != "pending") return;
  creation_ = std::move(creation); changed_.Notify();
}
bool AssistantTabData::SetWorkspaceCreation(Creation creation) {
  if (creation_.kind != "pending" || !binding_.empty() || !shared_.empty() ||
      !workspace_owner_.empty() || !workspace_source_session_.empty() || creation.kind != "assistant-task" ||
      !creation.user_initiated.has_value() || *creation.user_initiated ||
      creation.source_kind != "browser-workspace" ||
      !ValidMetadataIdentity(&creation.source_session_id) ||
      !ValidMetadataIdentity(&creation.source_request_id)) {
    return false;
  }
  creation_ = std::move(creation);
  binding_ = creation_.source_session_id;
  workspace_owner_ = binding_;
  changed_.Notify();
  return true;
}
bool AssistantTabData::CommitAttributedWorkspaceChild(
    const std::string& session, const std::string& request,
    const std::string& control_epoch) {
  if (!attributed_workspace_pending_ || creation_.kind != "assistant-task" ||
      creation_.user_initiated != false || creation_.source_kind != "browser-workspace" ||
      !ValidMetadataIdentity(&session) || !ValidMetadataIdentity(&request) ||
      control_epoch.empty() || creation_.source_session_id != session ||
      creation_.source_request_id != request || creation_.workspace_control_epoch != control_epoch ||
      (!binding_.empty() && binding_ != session) || !shared_.empty() ||
      !workspace_owner_.empty() || !workspace_source_session_.empty()) return false;
  // Linearize the one-shot commit before any synchronous catalog observer.
  attributed_workspace_pending_ = false;
  binding_ = session;
  workspace_owner_ = session;
  changed_.Notify();
  return true;
}
bool AssistantTabData::SetWorkspaceSourceAssociation(const std::string& session, const std::string& token) {
  if (!ValidMetadataIdentity(&session) || !ValidMetadataIdentity(&token) || !workspace_owner_.empty() ||
      (!workspace_source_session_.empty() && workspace_source_session_ != session)) return false;
  if (workspace_source_session_ == session && workspace_source_token_ == token) return true;
  attributed_workspace_pending_ = false;
  workspace_source_session_ = session; workspace_source_token_ = token;
  changed_.Notify(); return true;
}
bool AssistantTabData::ClearWorkspaceSourceAssociation(const std::string& session, const std::string& token) {
  if (workspace_source_session_ != session || workspace_source_token_ != token || token.empty()) return false;
  workspace_source_session_.clear(); workspace_source_token_.clear(); changed_.Notify(); return true;
}
void AssistantTabData::MarkIndependent(
    std::optional<ConversationSnapshot> conversation_snapshot) {
  Creation creation; creation.kind = "independent";
  creation.conversation_snapshot = std::move(conversation_snapshot);
  creation.user_initiated = true; SetCreation(std::move(creation));
}
bool AssistantTabData::CanShareCreated(const std::string& context,
                                       const std::string& session,
                                       int manual_version) const {
  const auto& snapshot = creation_.conversation_snapshot;
  return !created_sharing_consumed_ && snapshot && !session.empty() &&
      creation_.user_initiated == true &&
      (creation_.kind == "independent" || creation_.kind == "user-link") &&
      snapshot->context_id == context && snapshot->session_id == session &&
      snapshot->manual_version == manual_version;
}
void AssistantTabData::MarkHistory(const std::string& session) {
  // Called synchronously by the browser-owned history command for its new tab.
  attributed_workspace_pending_ = false;
  creation_ = Creation(); creation_.kind = "history";
  creation_.user_initiated = true; binding_ = session;
  workspace_owner_.clear(); workspace_source_session_.clear(); workspace_source_token_.clear(); changed_.Notify();
}
void AssistantTabData::SetBinding(const std::string& session) {
  // BrowserSessionService may correlate the creation's SID before its first
  // commit. It cannot grant ownership, nor revive a consumed/revoked pending bit.
  if (session != creation_.source_session_id) attributed_workspace_pending_ = false;
  if (binding_ == session &&
      (workspace_owner_.empty() || workspace_owner_ == session)) return;
  if (workspace_owner_ != session) workspace_owner_.clear();
  if (binding_ != session) {workspace_source_session_.clear(); workspace_source_token_.clear();}
  binding_ = session; changed_.Notify();
}
void AssistantTabData::StartConversation(const std::string& session) {
  attributed_workspace_pending_ = false;
  if (binding_ != session) {workspace_source_session_.clear(); workspace_source_token_.clear();}
  shared_.erase(binding_);
  std::erase(shared_order_, binding_);
  binding_ = session;
  if (workspace_owner_ != session) workspace_owner_.clear();
  if (shared_.insert(session).second) shared_order_.push_back(session);
  changed_.Notify();
}
void AssistantTabData::OpenConversation(const std::string& session) {
  attributed_workspace_pending_ = false;
  if (binding_ != session) {workspace_source_session_.clear(); workspace_source_token_.clear();}
  shared_.erase(binding_);
  std::erase(shared_order_, binding_);
  binding_ = session;
  if (workspace_owner_ != session) workspace_owner_.clear();
  changed_.Notify();
}
void AssistantTabData::SetShared(const std::string& session, bool shared) {
  auto notify = CommitSharedMetadata(session, shared);
  if (notify) std::move(notify).Run();
}
base::OnceClosure AssistantTabData::CommitSharedMetadata(
    const std::string& session, bool shared) {
  attributed_workspace_pending_ = false;
  if (shared) {
    if (shared_.contains(session)) return {};
    // This is a bounded restoration hint, never the product's chat/pin store.
    if (shared_.size() >= 64) {
      shared_.erase(shared_order_.front()); shared_order_.pop_front();
    }
    shared_.insert(session); shared_order_.push_back(session);
  } else {
    if (!shared_.erase(session)) return {};
    std::erase(shared_order_, session);
    if (workspace_source_session_ == session) {workspace_source_session_.clear(); workspace_source_token_.clear();}
  }
  return base::BindOnce([](base::WeakPtr<content::WebContents> contents) {
    if (contents) {
      if (auto* data = AssistantTabData::FromWebContents(contents.get()))
        data->changed_.Notify();
    }
  }, GetWebContents().GetWeakPtr());
}
base::OnceClosure AssistantTabData::CommitBranchMetadata(
    const std::vector<AssistantTabData*>& owned,
    const std::vector<AssistantTabData*>& shared,
    const std::string& previous, const std::string& session) {
  std::vector<AssistantTabData*> affected;
  for (auto* data : owned)
    if (std::ranges::find(affected, data) == affected.end()) affected.push_back(data);
  for (auto* data : shared)
    if (std::ranges::find(affected, data) == affected.end()) affected.push_back(data);
  std::vector<base::WeakPtr<content::WebContents>> contents;
  for (auto* data : affected) {
    data->attributed_workspace_pending_ = false;
    contents.push_back(data->GetWebContents().GetWeakPtr());
    if (data->shared_.erase(previous) && data->workspace_source_session_ == previous) {
      data->workspace_source_session_.clear(); data->workspace_source_token_.clear();
    }
    std::erase(data->shared_order_, previous);
  }
  for (auto* data : owned) {
    if (data->binding_ != session) {data->workspace_source_session_.clear(); data->workspace_source_token_.clear();}
    data->binding_ = session;
    if (!data->workspace_owner_.empty() && data->workspace_owner_ == previous)
      data->workspace_owner_ = session;
  }
  for (auto* data : shared) {
    if (data->shared_.insert(session).second)
      data->shared_order_.push_back(session);
  }
  return base::BindOnce(
      [](std::vector<base::WeakPtr<content::WebContents>> contents) {
        for (const auto& item : contents) {
          if (!item) continue;
          if (auto* data = AssistantTabData::FromWebContents(item.get()))
            data->changed_.Notify();
        }
      }, std::move(contents));
}
base::CallbackListSubscription AssistantTabData::Observe(base::RepeatingClosure callback) {
  return changed_.Add(std::move(callback));
}
void AssistantTabData::CopyForDiscard(content::WebContents* old_contents,
                                      content::WebContents* new_contents) {
  auto* old = FromWebContents(old_contents);
  if (!old) return;
  auto* next = GetOrCreateForWebContents(new_contents);
  next->creation_ = old->creation_; next->binding_ = old->binding_;
  next->created_sharing_consumed_ = old->created_sharing_consumed_;
  next->workspace_owner_ = old->workspace_owner_;
  next->workspace_source_session_ = old->workspace_source_session_;
  next->workspace_source_token_ = old->workspace_source_token_;
  next->shared_ = old->shared_; next->shared_order_ = old->shared_order_;
}
}  // namespace aegis::assistant
