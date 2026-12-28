#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "content/public/browser/devtools_agent_host_client.h"
#include "content/public/browser/aegis_workpage_input.h"
// Copyright 2026 GCSA

#include "chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.h"
#include "chrome/browser/actor/ui/actor_ui_tab_controller_interface.h"

#include <algorithm>
#include <limits>
#include <set>
#include <utility>
#include <variant>
#include <vector>

#include "base/base64.h"
#include "base/callback_list.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/logging.h"
#include "base/i18n/time_formatting.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/supports_user_data.h"
#include "base/task/sequenced_task_runner.h"
#include "base/uuid.h"
#include "crypto/hash.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/actor/actor_keyed_service.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_tabstrip.h"
#include "chrome/browser/ui/singleton_tabs.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params_utils.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/tab_strip_region_view.h"
#include "ui/views/background.h"
#include "ui/views/border.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/view_tracker.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/tabs/tab_group_model.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_workspace_page.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_capture.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_page_text.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_page_actions.h"
#include "components/javascript_dialogs/tab_modal_dialog_manager.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_selection_intents.h"
#include "components/optimization_guide/content/browser/page_content_proto_provider.h"
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include "components/sessions/core/session_id.h"
#include "components/tabs/public/tab_interface.h"
#include "components/download/public/common/download_item.h"
#include "components/download/public/common/download_url_parameters.h"
#include "content/public/browser/download_manager.h"
#include "content/public/browser/document_user_data.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/favicon_status.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/page.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/weak_document_ptr.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/base/net_errors.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/service_manager/public/cpp/interface_provider.h"
#include "skia/ext/image_operations.h"
#include "third_party/blink/public/common/navigation/navigation_policy.h"
#include "third_party/blink/public/mojom/content_extraction/ai_page_content.mojom.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/gfx/codec/png_codec.h"
#include "url/origin.h"

namespace aegis::assistant {
namespace {

// A transient outline on the browser tab, independent of page focus and CU.
void HighlightLinkTab(BrowserWindowInterface* window, tabs::TabInterface* tab) {
  auto* browser = BrowserView::GetBrowserViewForBrowser(window);
  auto* strip = browser ? browser->tab_strip_view() : nullptr;
  auto* anchor = strip ? strip->GetTabAnchorView(tab->GetHandle()) : nullptr;
  if (!anchor || !anchor->IsDrawn()) return;
  auto outline = std::make_unique<views::View>();
  outline->SetProperty(views::kViewIgnoredByLayoutKey, true);
  outline->SetCanProcessEventsWithinSubtree(false);
  outline->SetBorder(views::CreateRoundedRectBorder(2, 8, ui::kColorFocusableBorderFocused));
  outline->SetBackground(views::CreateRoundedRectBackground(
      SkColorSetARGB(52, 54, 135, 255), 8));
  auto bounds = anchor->GetLocalBounds();
  bounds.Inset(gfx::Insets::VH(6, 12));
  outline->SetBoundsRect(bounds);
  auto* marker = anchor->AddChildView(std::move(outline));
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, base::BindOnce([](std::unique_ptr<views::ViewTracker> tracker) {
        if (auto* view = tracker->view(); view && view->parent())
          view->parent()->RemoveChildViewT(view);
      }, std::make_unique<views::ViewTracker>(marker)), base::Milliseconds(850));
}

bool IsWorkspaceClose(const base::DictValue& payload) {
  const auto* operation = payload.FindString("operation");
  return operation && (*operation == "prepare-workspace-close" ||
      *operation == "workspace-close" || *operation == "discard-workspace-close");
}

constexpr size_t kMaxSharedTabs = 10;
// Directory membership is distinct from proof/input/close batch budgets.
constexpr size_t kMaxSharedDirectoryTabs = 32;
constexpr size_t kMaxWorkspaceTabs = 10;
// Bound retained replies even when canceled/timed-out channel slots are reused.
constexpr size_t kMaxPendingNavigationEnds = 16;
constexpr char kAssistantDownloadOwnerKey = 0;
// Attribution only. DownloadManager retains file IO, progress and policy.
struct AssistantDownloadOwner : public base::SupportsUserData::Data {
  AssistantDownloadOwner(std::string sid, std::string wid, std::string tid)
      : session(std::move(sid)), window(std::move(wid)), tab(std::move(tid)) {}
  std::string session, window, tab;
};
base::DictValue DownloadReceipt(const download::DownloadItem& item,
                               const std::string& tab) {
  const char* state = "in-progress";
  if (item.IsDangerous()) state = "requires-user";
  else switch (item.GetState()) {
    case download::DownloadItem::COMPLETE: state = "complete"; break;
    case download::DownloadItem::CANCELLED: state = "cancelled"; break;
    case download::DownloadItem::INTERRUPTED: state = "interrupted"; break;
    case download::DownloadItem::IN_PROGRESS: break;
    case download::DownloadItem::MAX_DOWNLOAD_STATE: state = "interrupted"; break;
  }
  return base::DictValue().Set("kind", "aegis-browser-download").Set("sourceId", tab)
      .Set("status", state).Set("guid", item.GetGuid())
      .Set("fileName", item.GetFileNameToReportUser().BaseName().AsUTF8Unsafe())
      .Set("mimeType", item.GetMimeType())
      .Set("receivedBytes", static_cast<double>(std::max<int64_t>(0, item.GetReceivedBytes())))
      .Set("totalBytes", static_cast<double>(std::max<int64_t>(0, item.GetTotalBytes())));
}

// Display-only cache. Do not fetch icons or turn this into a page capability.
std::string CachedFavicon(content::WebContents* contents) {
  auto& controller = contents->GetController();
  auto* entry = controller.GetLastCommittedEntry();
  if (!entry || controller.GetPendingEntry() ||
      entry->GetURL() != contents->GetVisibleURL()) return {};
  const auto& favicon = entry->GetFavicon();
  if (!favicon.valid || favicon.image.IsEmpty()) return {};
  SkBitmap bitmap = favicon.image.AsBitmap();
  if (bitmap.empty()) return {};
  const int edge = std::max(bitmap.width(), bitmap.height());
  if (edge > 32) bitmap = skia::ImageOperations::Resize(bitmap,
      skia::ImageOperations::RESIZE_BEST,
      std::max(1, bitmap.width() * 32 / edge),
      std::max(1, bitmap.height() * 32 / edge));
  auto png = gfx::PNGCodec::EncodeBGRASkBitmap(bitmap, false);
  if (!png || png->size() > 8192) return {};
  return "data:image/png;base64," + base::Base64Encode(*png);
}

class DocumentIdentity : public content::DocumentUserData<DocumentIdentity> {
 public:
  const std::string id = base::Uuid::GenerateRandomV4().AsLowercaseString();
 private:
  explicit DocumentIdentity(content::RenderFrameHost* frame)
      : DocumentUserData(frame) {}
  friend content::DocumentUserData<DocumentIdentity>;
  DOCUMENT_USER_DATA_KEY_DECL();
};
DOCUMENT_USER_DATA_KEY_IMPL(DocumentIdentity);

bool Exact(const base::DictValue& dict,
           std::initializer_list<std::string_view> keys,
           std::initializer_list<std::string_view> optional = {}) {
  return dict.size() >= keys.size() && std::ranges::all_of(keys,
      [&dict](std::string_view key) { return dict.contains(key); }) &&
      std::ranges::all_of(dict, [&](const auto& row) {
        return std::ranges::find(keys, row.first) != keys.end() ||
               std::ranges::find(optional, row.first) != optional.end();
      });
}

bool Identifier(const std::string* id) {
  return id && !id->empty() && id->size() <= 160 &&
      std::ranges::all_of(*id, [](char ch) {
        return base::IsAsciiAlpha(ch) || base::IsAsciiDigit(ch) ||
               ch == '_' || ch == '-';
      });
}

// This is the same narrowly owned pending-entry cancellation used by Actor's
// NavigateTool. Never stop an unrelated load, a committed page, or a request
// from inside DidStartNavigation.
void CancelOwnedNavigation(base::WeakPtr<content::NavigationHandle> navigation) {
  if (!navigation) return;
  base::SequencedTaskRunner::GetCurrentDefault()->PostNonNestableTask(
      FROM_HERE, base::BindOnce([](base::WeakPtr<content::NavigationHandle> handle) {
        if (!handle || handle->HasCommitted() || handle->IsWaitingToCommit() ||
            handle->GetIgnoredDuplicateNavigationCount() != 0) return;
        auto* contents = handle->GetWebContents();
        const auto* entry = handle->GetNavigationEntry();
        if (contents && !contents->IsBeingDestroyed() && entry &&
            handle->IsInPrimaryMainFrame() &&
            contents->GetController().GetPendingEntry() == entry)
          contents->Stop();
      }, std::move(navigation)));
}

}  // namespace

namespace {
std::string TabId(tabs::TabInterface* tab) {
  return "tab-" + base::NumberToString(tab->GetHandle().raw_value());
}
std::string DevToolsTargetId(content::WebContents* contents) {
  if (!contents) return {};
  auto host = content::DevToolsAgentHost::GetOrCreateFor(contents);
  return host ? host->GetId() : std::string();
}
std::string Title(content::WebContents* contents) {
  auto title = contents->GetTitle().substr(0, 512);
  if (!title.empty() && title.back() >= 0xd800 && title.back() <= 0xdbff)
    title.pop_back();
  return base::UTF16ToUTF8(title);
}
bool SameDocument(const base::DictValue& left, const base::DictValue& right) {
  if (!Exact(left, {"profileId", "windowId", "tabId", "documentId", "url", "title"}) ||
      !Exact(right, {"profileId", "windowId", "tabId", "documentId", "url", "title"}) ||
      !left.FindString("title") || !right.FindString("title")) return false;
  for (auto key : {"profileId", "windowId", "tabId", "documentId", "url"}) {
    const auto* a = left.FindString(key); const auto* b = right.FindString(key);
    if (!a || !b || *a != *b) return false;
  }
  return true;
}
}  // namespace

struct AssistantBrowserBroker::Document {
  base::DictValue value;
  base::WeakPtr<tabs::TabInterface> tab;
  content::WeakDocumentPtr document;
};
struct AssistantBrowserBroker::Surface {
  std::string context_id;
  std::string capability;
  std::string linked_read_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
  // Each UI capability keeps its own admission epoch, even when multiple
  // surfaces expose the same window's selected conversation.
  std::string conversation_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
  bool confirmed = false;
  bool visible = true;
};
struct AssistantBrowserBroker::TrackedTab {
  base::WeakPtr<tabs::TabInterface> tab;
  std::string linked_read_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
  std::unique_ptr<Tracker> tracker;
  base::CallbackListSubscription discarded;
  base::CallbackListSubscription detached;
  base::CallbackListSubscription metadata;
  base::CallbackListSubscription selection_intents;
  base::CallbackListSubscription became_visible;
};
// A private CDP root per input, bound to the existing workspace lease.
// No socket, discovery endpoint or browser-wide auto-attach.
class PrivateWorkpage final : public content::DevToolsAgentHostClient {
 public:
  PrivateWorkpage(std::string id,std::string epoch,content::WebContents* page)
      : id_(std::move(id)),epoch_(std::move(epoch)),
        document_(page->GetPrimaryMainFrame()->GetWeakDocumentPtr()),
        target_(DevToolsTargetId(page)),
        root_(content::DevToolsAgentHost::CreateForBrowser(
              nullptr,content::DevToolsAgentHost::CreateServerSocketCallback())) {
    if (!root_ || !root_->AttachClient(this)) failed_=true;
  }
  ~PrivateWorkpage() override { if(root_)root_->DetachClient(this); }
  bool Arm(const std::string& proof, content::workpage_input::Authorization grant) {
    if (failed_ || !pages_.contains(proof)) return false;
    grant.progress->expected_clicks = grant.typing ? 0 : grant.count;
    const auto expires = grant.expires;
    if (!client_.Arm(proof, std::move(grant))) return false;
    grant_expiry_.Start(FROM_HERE, expires - base::TimeTicks::Now(), this,
                        &PrivateWorkpage::Revoke);
    return true;
  }
  void Revoke() {
    grant_expiry_.Stop();
    client_.Revoke();
  }
  bool Matches(const std::string& id,const std::string& epoch,content::WebContents* page) const {
    return !failed_ && id==id_ && epoch==epoch_ && document_.AsRenderFrameHostIfValid()==page->GetPrimaryMainFrame();
  }
  bool MayAttachToRenderFrameHost(content::RenderFrameHost* frame) override {
    return frame && frame==document_.AsRenderFrameHostIfValid();
  }
  bool MayAttachToURL(const GURL& url,bool webui) override {
    return !webui && url.SchemeIsHTTPOrHTTPS();
  }
  bool MayReadLocalFiles() override {return false;}
  bool MayWriteLocalFiles() override {return false;}
  void AgentHostClosed(content::DevToolsAgentHost*) override { failed_=true; }
  void DispatchProtocolMessage(content::DevToolsAgentHost*,base::span<const uint8_t> data) override {
    if(failed_ || data.size()>256*1024){
      failed_=true;return;
    }
    auto msg=base::JSONReader::ReadDict(base::as_string_view(data),base::JSON_PARSE_RFC);
    if(!msg){failed_=true;return;}
    // Log.enable replays historical diagnostics. This private input transport
    // has no log consumer. Keep replies and all lifecycle events bounded.
    const auto* event = msg->FindString("method");
    if (!msg->contains("id") && event && *event == "Log.entryAdded")
      return;
    if (bytes_ + data.size() > 384 * 1024 || messages_.size() >= 256) {
      failed_ = true;
      return;
    }
    if(const auto* method=msg->FindString("method")){
      const auto* session=msg->FindStringByDottedPath("params.sessionId");
      if(*method=="Target.attachedToTarget" && session){
        const auto* type=msg->FindStringByDottedPath("params.targetInfo.type");
        const auto* id=msg->FindStringByDottedPath("params.targetInfo.targetId");
        if(type && *type=="browser") browser_sessions_.insert(*session);
        else if(id && *id==target_) pages_.insert(*session);
        else return;
      }
      if(*method=="Target.detachedFromTarget" && session){
        pages_.erase(*session);
        browser_sessions_.erase(*session);
      }
    }
    bytes_+=data.size();
    messages_.Append(std::move(*msg));
  }
  bool Exchange(const base::ListValue& batch,base::DictValue& result,const std::string& proof){
    if(batch.size()>64 || failed_)return false;
    for(const auto& value:batch){
      if(!value.is_string())return false;
      auto parsed=base::JSONReader::ReadDict(value.GetString(),base::JSON_PARSE_RFC,96);
      if(!parsed)return false;
      auto msg=std::move(*parsed);
      auto* method=msg.FindString("method");
      if(!method || !msg.FindInt("id"))return false;
      const bool input_command=method->starts_with("Input.");
      const auto* sid=msg.FindString("sessionId");
      if(!sid || browser_sessions_.contains(*sid)){
        if(*method=="Target.setAutoAttach"){
          msg.Set("method","Target.autoAttachRelated");
          msg.Set("params",base::DictValue().Set("targetId",target_)
              .Set("waitForDebuggerOnStart",false)
              .Set("filter",base::ListValue().Append(base::DictValue().Set("type","page"))));
        }else if(*method=="Target.attachToTarget"){
          const auto* target=msg.FindStringByDottedPath("params.targetId");
          if(!target || *target!=target_)return false;

        }else if(*method=="Target.getTargetInfo"){
          if(msg.FindStringByDottedPath("params.targetId"))return false;
        }else if(*method!="Target.attachToBrowserTarget" && *method!="Browser.getVersion" && *method!="Target.getBrowserContexts" &&
                 *method!="Target.detachFromTarget"){
          return false;
        }
      }else if(!pages_.contains(*sid) || method->starts_with("Browser.") ||
                (method->starts_with("Target.") && *method!="Target.getTargetInfo" &&
                 *method!="Target.setAutoAttach" && *method!="Target.detachFromTarget")){
        return false;
      }
      if(input_command){
        if(!pages_.contains(proof))return false;
        if(*method!="Input.dispatchMouseEvent" && *method!="Input.insertText" &&
           *method!="Input.dispatchKeyEvent")return false;
        const auto* grant = client_.Get(proof);
        if (!grant || grant->progress->revoked || grant->progress->failed ||
            grant->expires <= base::TimeTicks::Now()) return false;
        // Page navigation keys only. Never forward a shortcut, edit command or text.
        if (*method == "Input.dispatchKeyEvent") {
          const auto* key = msg.FindStringByDottedPath("params.key");
          const auto* code = msg.FindStringByDottedPath("params.code");
          const auto* phase = msg.FindStringByDottedPath("params.type");
          if (grant->gesture != "key" || !key || !code || !phase ||
              *key != grant->text || *key != *code ||
              (*phase != "rawKeyDown" && *phase != "keyUp") ||
              msg.FindIntByDottedPath("params.modifiers").value_or(-1) != 0)
            return false;
        }
      }
      auto json=base::WriteJson(msg);
      if(!json)return false;
      root_->DispatchProtocolMessage(this,base::as_byte_span(*json));
      if(failed_)return false;
    }
    result.Set("batch",std::move(messages_));
    messages_=base::ListValue();bytes_=0;
    return true;
  }
 private:
  content::workpage_input::Client client_{this};
  base::OneShotTimer grant_expiry_;
  std::string id_,epoch_;
  std::set<std::string> browser_sessions_, pages_;
  content::WeakDocumentPtr document_;
  std::string target_;
  scoped_refptr<content::DevToolsAgentHost> root_;
  base::ListValue messages_;
  size_t bytes_=0;
  bool failed_=false;
};

struct AssistantBrowserBroker::NavigationBinding {
  ~NavigationBinding();
  std::unique_ptr<PrivateWorkpage> private_page;
  void FinishStarting(base::WeakPtr<AssistantBrowserBroker> owner,
                      std::string context_id);
  enum class SourceScriptPhase {
    kStarting, kCommittedWithActions, kCommittedWithoutActions
  };
  bool OwnsCurrentActions(const AssistantBrowserBroker& owner,
                          const WindowContext& context) const;
  bool CanRetainOwnedSourceScript(const AssistantBrowserBroker& owner,
                                 const WindowContext& context,
                                 const std::string& tab_id,
                                 SourceScriptPhase phase) const;
  bool CanRetainPendingSourceScript(const AssistantBrowserBroker& owner,
                                   const WindowContext& context,
                                   const std::string& tab_id,
                                   content::NavigationHandle& navigation) const;
  bool CanRetainCreatedTargetScript(const AssistantBrowserBroker& owner,
                                    const WindowContext& context,
                                    const std::string& tab_id,
                                    content::NavigationHandle& navigation) const;
  std::string surface, surface_stamp, session, request, token, bind_rpc;
  struct SourceAnchor {
    std::string source_id, source_stamp, current_source_stamp, selection_stamp;
    base::WeakPtr<tabs::TabInterface> source, expected_active;
    base::WeakPtr<content::WebContents> source_contents;
  };
  struct CurrentSourceWitness {
    std::string tab_id, source_stamp;
    base::WeakPtr<tabs::TabInterface> tab;
    base::WeakPtr<content::WebContents> contents;
    content::WeakDocumentPtr document;
  };
  struct ViewOwner {
    explicit ViewOwner(std::string value) : stamp(std::move(value)) {}
    std::string stamp;
    // The first bind freezes one original page selector and Native identity.
    // This is not a Source read grant, page association or input permission.
    base::DictValue current_source_selector, current_source_fact;
    std::optional<CurrentSourceWitness> current_source;
    std::string adopted_source_token;
    bool current_source_adopted = false;
  };
  // A view lease is not a source anchor, read grant or input permit.
  std::variant<SourceAnchor, ViewOwner> request_owner = SourceAnchor{};
  bool IsSourceBound() const { return std::holds_alternative<SourceAnchor>(request_owner); }
  SourceAnchor& Source() { return std::get<SourceAnchor>(request_owner); }
  const SourceAnchor& Source() const { return std::get<SourceAnchor>(request_owner); }
  bool ended = false;
  // Physical role only; no source grant or model/chat state. Navigation uses
  // a different transient target below and must never overwrite this owner.
  std::shared_ptr<AssistantPageActions> workspace_actions;
  std::string workspace_action_tab;
  bool workspace_stop_pending = false;
  bool workspace_stop_confirmed = false;
  bool workspace_control_paused = false;
  std::shared_ptr<content::workpage_input::Progress> playwright_input;
  std::string playwright_proof;
  base::ScopedClosureRunner playwright_watch;
  std::shared_ptr<base::ListValue> playwright_alerts;
  std::string workspace_control_phase = "assistant";
  std::string workspace_control_epoch = base::Uuid::GenerateRandomV4().AsLowercaseString();
  bool workspace_control_input_stopped = false;
  bool workspace_takeover_navigation_pending = false;
  // One observation opportunity after an owned navigation. Never a grant:
  // the old stamp can only yield a refusal with a current page descriptor.
  struct FirstRead {
    std::string original, current, epoch;
    content::WeakDocumentPtr document;
    GURL url;
  };
  std::map<std::string, FirstRead> first_reads;
  struct WorkspaceUiProjection {base::WeakPtr<tabs::TabInterface> tab; std::string epoch;};
  std::map<std::string, WorkspaceUiProjection> workspace_ui_epochs;
  // Original pages involved in this RID's actual work. Display association
  // alone must not install input-blocking UI during an unrelated text reply.
  std::map<std::string, std::string> workspace_original_targets;
  bool created_activation_consumed = false;
  // One in-flight browser operation, not an input runner or a document grant.
  std::string rpc, operation, target_id;
  std::string workspace_target_stamp;
  base::WeakPtr<tabs::TabInterface> target;
  base::WeakPtr<content::WebContents> target_contents;
  base::WeakPtr<content::NavigationHandle> handle;
  // Captured for each owned load; the destination commit has separate proof.
  content::WeakDocumentPtr pending_source_document;
  GURL pending_source_url;
  content::WeakDocumentPtr committed_document;
  int committed_entry = 0;
  int committed_net_error = net::OK;
  bool dispatched = false;
  bool created = false;
  bool starting = false;
  bool creating = false;
  int64_t candidate_navigation = 0;
  int64_t navigation_id = 0;
  int64_t cu_navigation_id = 0;
  int cu_permission_revision = -1;
  std::shared_ptr<AssistantPageActions> continuing_actions;
  int continuing_permission = -1;
  base::TimeTicks deadline;
  std::unique_ptr<NavigationObserver> observer;
  AssistantNativeChannel::Reply reply;
  std::map<std::string, AssistantNativeChannel::Reply> end_replies;
  struct ClosePlan {
    std::string challenge, call;
    std::vector<std::pair<std::string, std::string>> targets;
    std::pair<std::string, std::string> survivor;
  };
  std::optional<ClosePlan> close_plan;
};
struct AssistantBrowserBroker::WindowContext {
  struct Grant {
    int revision = 0;
    std::set<std::string> pins;
    std::map<std::string, base::DictValue> documents;
    // Identity of the current SID -> tab authorization edge, not tab identity.
    // No withdrawn edges are retained. Only a same-SID pins update may inherit.
    std::map<std::string, std::string> reference_stamps;
    bool AddPin(const std::string& tab_id) {
      if (!pins.insert(tab_id).second) return false;
      reference_stamps.emplace(tab_id, base::Uuid::GenerateRandomV4().AsLowercaseString());
      return true;
    }
    bool RemovePin(const std::string& tab_id) {
      reference_stamps.erase(tab_id);
      documents.erase(tab_id);
      return pins.erase(tab_id) != 0;
    }
    bool PreserveReferenceStampsFrom(const Grant& prior) {
      for (const auto& tab_id : pins) {
        if (!prior.pins.contains(tab_id)) continue;
        const auto stamp = prior.reference_stamps.find(tab_id);
        if (stamp == prior.reference_stamps.end()) return false;
        reference_stamps.at(tab_id) = stamp->second;
      }
      return true;
    }
    std::string ReferenceStamp(const std::string& tab_id,
                               const std::string& document_stamp) const {
      const auto stamp = reference_stamps.find(tab_id);
      if (!pins.contains(tab_id) || stamp == reference_stamps.end()) return {};
      return document_stamp + "-" + stamp->second;
    }
    // The withdrawn read revision can be renewed once for this script route.
    // It remains unusable for reading and does not grant browser input.
    std::string initial_observation_tab;
    bool can_recover_initial_observation = true;
    void DisableInitialObservationRecovery() {
      initial_observation_tab.clear();
      can_recover_initial_observation = false;
    }
  };
  struct NavigationReadback {
    std::string session, request, tab, source_document;
    GURL destination;
    int revision;
    std::set<std::string> pins;
    content::WeakDocumentPtr committed;
  };
  base::WeakPtr<BrowserWindowInterface> window;
  std::string id;
  std::string window_id;
  // The actual window owns its selected chat. Replacing a sidebar does not
  // replace this fact; closing the window or resetting the Broker still does.
  // This in-memory routing metadata grants neither reading nor input.
  std::string conversation_session;
  int permission_revision = 0;
  int catalog_revision = 1;
  std::string linked_read_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
  std::string linked_read_session;
  // Foreign/manual selection epoch, including same-CID A -> B -> A. Only an
  // exact synchronous selection issued by this navigation lease is consumed.
  std::string selection_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
  std::map<std::string, std::shared_ptr<NavigationBinding>> navigations;
  // One active work request owns input/control in this actual window. Other
  // live leases cannot overwrite its UI or bypass a no-Actor takeover.
  std::weak_ptr<NavigationBinding> workspace_control_owner;
  // Presentation cache only. Page ownership and request authority remain in
  // the existing native facts; a user-mixed group grants no extra access.
  std::map<std::string, tab_groups::TabGroupId> workspace_groups;
  std::unique_ptr<WorkspacePagePreview> workspace_preview;
  std::string workspace_preview_rpc;
  std::string selecting_navigation;
  base::WeakPtr<tabs::TabInterface> selecting_from, selecting_to;
  bool notification_pending = false;
  std::map<std::string, Grant> grants;
  // Ordered manual intent acknowledgements, not grants. Keep revoked/evicted
  // session watermarks until this actual context closes; never replay a denial
  // against a later quote merely because its earlier acknowledgement was lost.
  std::map<std::string, int> manual_sharing_versions;
  std::map<std::string, std::unique_ptr<TrackedTab>> tabs;
  std::unique_ptr<WindowObserver> observer;
  base::CallbackListSubscription window_closed;
  std::unique_ptr<AssistantCapture> capture;
  std::string capture_request_id;
  struct ScreenshotOwner {
    std::string surface, session, request;
    int revision;
    base::DictValue document;
    content::WeakDocumentPtr native_document;
    base::WeakPtr<tabs::TabInterface> tab;
  };
  std::optional<ScreenshotOwner> screenshot_owner;
  struct WorkspaceScreenshot {
    std::string id, begin_rpc, surface, session, request, token, target_id, stamp;
    std::string association_token;
    bool owned = false;
    std::weak_ptr<NavigationBinding> owner;
    base::WeakPtr<tabs::TabInterface> tab;
    base::WeakPtr<content::WebContents> contents;
    content::WeakDocumentPtr document;
    base::DictValue source_document, manifest;
    std::string state = "pending", reason;
    std::vector<uint8_t> bytes;
    std::unique_ptr<WorkspacePagePreview> capture;
    base::OneShotTimer expiry;
  };
  std::unique_ptr<WorkspaceScreenshot> workspace_screenshot;
  std::shared_ptr<AssistantPageActions> actions;
  std::optional<LinkedAction> linked_preparation;
  std::optional<NavigationReadback> navigation_readback;
};
bool AssistantBrowserBroker::NavigationBinding::OwnsCurrentActions(
    const AssistantBrowserBroker& owner, const WindowContext& context) const {
  if (!IsSourceBound()) return false;
  const auto physical = owner.actions_.find(context.window_id);
  const auto permission = owner.action_permissions_.find(session);
  return physical != owner.actions_.end() && !physical->second.linked &&
      context.actions == physical->second.runner &&
      physical->second.runner->Owns(session, request) &&
      permission != owner.action_permissions_.end() && permission->second.allowed &&
      (permission->second.scope == ActionPermission::Scope::kSession ||
       (permission->second.scope == ActionPermission::Scope::kTask &&
        permission->second.task_request == request &&
        permission->second.task_context == context.id));
}
bool AssistantBrowserBroker::NavigationBinding::CanRetainOwnedSourceScript(
    const AssistantBrowserBroker& owner, const WindowContext& context,
    const std::string& tab_id, SourceScriptPhase phase) const {
  if (!IsSourceBound()) return false;
  auto* contents = Source().source_contents.get();
  auto* committed = committed_document.AsRenderFrameHostIfValid();
  const auto physical = owner.actions_.find(context.window_id);
  if (Source().source_id != tab_id || !owner.NavigationOwnerCurrent(context, *this) ||
      !rpc.empty() || reply || starting || creating || handle || observer ||
      !contents || continuing_actions || cu_navigation_id != 0) return false;
  // Binding already owns navigation before the model's first operation. A
  // same-URL script update may rotate only that live source stamp, without
  // acknowledging input or granting document/CU access. Both callers recheck
  // ownership: once at navigation start and again at the actual commit.
  if (operation.empty() && !dispatched && !created && candidate_navigation == 0 &&
      navigation_id == 0 && committed_entry == 0)
    return physical == owner.actions_.end() || physical->second.runner->idle();
  // The observer can record a document before FinishNavigation verifies it.
  // A settled RPC plus the complete old owner/stamp check is also required.
  const bool current_source = operation == "navigate" && dispatched && !created &&
      navigation_id != 0 && committed_entry != 0 &&
      target.get() == Source().source.get() && target_contents.get() == contents &&
      committed && contents->GetPrimaryMainFrame() == committed;
  if (!current_source) return false;
  if (physical == owner.actions_.end() || physical->second.runner->idle()) return true;
  if (!OwnsCurrentActions(owner, context) || !Source().source) return false;
  const auto grant = context.grants.find(session);
  if (grant == context.grants.end()) return false;
  const auto document = grant->second.documents.find(tab_id);
  const auto& runner = context.actions;
  if (document == grant->second.documents.end() ||
      !runner->MatchesObservedTab(*Source().source, document->second)) return false;
  if (phase == SourceScriptPhase::kStarting) return runner->CanKeepObservedTab();
  if (phase != SourceScriptPhase::kCommittedWithActions) return false;
  // The same commit has already entered the existing CU handoff. Keeping the
  // browser lease does not acknowledge input or renew its read/DOM grant.
  const auto change = runner->NavigationContextChange();
  const auto permission = owner.action_permissions_.find(session);
  return change && change->session == session && change->request == request &&
      change->permission_revision == permission->second.revision &&
      SameDocument(change->old_document, document->second) &&
      runner->NavigationTarget(session) == tab_id;
}
bool AssistantBrowserBroker::NavigationBinding::CanRetainPendingSourceScript(
    const AssistantBrowserBroker& owner, const WindowContext& context,
    const std::string& tab_id, content::NavigationHandle& navigation) const {
  if (!IsSourceBound()) return false;
  // Retain observation of the exact owned load while the old document updates.
  // Surface, selection, terminal and physical input ownership still apply.
  auto* contents = Source().source_contents.get();
  auto* frame = pending_source_document.AsRenderFrameHostIfValid();
  const auto* pending = contents ? contents->GetController().GetPendingEntry() : nullptr;
  if (Source().source_id != tab_id || !owner.NavigationOwnerCurrent(context, *this) ||
      rpc.empty() || !reply || operation != "navigate" || !dispatched ||
      starting || creating || created || !handle || !observer ||
      continuing_actions || cu_navigation_id != 0 ||
      base::TimeTicks::Now() >= deadline ||
      target.get() != Source().source.get() || target_contents.get() != contents ||
      !contents || !frame || contents->GetPrimaryMainFrame() != frame ||
      !frame->IsActive() || !frame->IsRenderFrameLive() || frame->IsErrorDocument() ||
      !pending || navigation_id == 0 || handle->GetNavigationId() != navigation_id ||
      handle->HasCommitted() || handle->GetWebContents() != contents ||
      handle->GetNavigationEntry() != pending ||
      !navigation.IsInPrimaryMainFrame() || !navigation.IsSameDocument() ||
      !navigation.IsRendererInitiated() || navigation.HasUserGesture() ||
      navigation.IsHistory() || navigation.GetWebContents() != contents ||
      navigation.GetURL() != pending_source_url ||
      contents->GetLastCommittedURL() != pending_source_url) return false;
  if (navigation.HasCommitted() &&
      (navigation.IsErrorPage() || navigation.GetRenderFrameHost() != frame)) return false;
  const auto physical = owner.actions_.find(context.window_id);
  return physical == owner.actions_.end() || physical->second.runner->idle();
}
bool AssistantBrowserBroker::NavigationBinding::CanRetainCreatedTargetScript(
    const AssistantBrowserBroker& owner, const WindowContext& context,
    const std::string& tab_id, content::NavigationHandle& navigation) const {
  if (!IsSourceBound()) return false;
  auto* contents = target_contents.get();
  auto* frame = committed_document.AsRenderFrameHostIfValid();
  const auto row = context.tabs.find(tab_id);
  auto window = context.window;
  // Only retain the original browser command owner. The child still follows
  // its ordinary document/read invalidation; no source stamp is transferred.
  // `creating` records the requested mode even after creation. Settled state
  // is established by starting/RPC/reply/handle/observer, not that mode bit.
  if (Source().source_id == tab_id || target_id != tab_id ||
      !owner.NavigationOwnerCurrent(context, *this) ||
      !rpc.empty() || reply || starting || handle || observer ||
      operation != "navigate" || !dispatched || !created || navigation_id == 0 ||
      committed_entry == 0 || continuing_actions || cu_navigation_id != 0 ||
      !target || !contents || !frame || !window || !window->GetTabStripModel() ||
      Source().expected_active.get() != target.get() ||
      target->GetContents() != contents || target->GetProfile() != owner.profile_ ||
      target->GetBrowserWindowInterface() != window.get() ||
      window->GetTabStripModel()->GetIndexOfWebContents(contents) < 0 ||
      row == context.tabs.end() || row->second->tab.get() != target.get() ||
      contents->GetPrimaryMainFrame() != frame || !frame->IsActive() ||
      !frame->IsRenderFrameLive() || frame->IsErrorDocument() ||
      !navigation.IsInPrimaryMainFrame() || !navigation.IsSameDocument() ||
      !navigation.IsRendererInitiated() || navigation.HasUserGesture() ||
      navigation.IsHistory() || navigation.GetWebContents() != contents ||
      navigation.GetURL() != contents->GetLastCommittedURL()) return false;
  const auto* data = AssistantTabData::FromWebContents(contents);
  if (!data || data->binding() != session) return false;
  const auto& creation = data->creation();
  if (creation.kind != "assistant-task" || creation.user_initiated != false ||
      creation.source_kind != "browser-navigation" ||
      creation.source_session_id != session || creation.source_request_id != request ||
      creation.source_tab_id != Source().source_id) return false;
  const auto physical = owner.actions_.find(context.window_id);
  return physical == owner.actions_.end() || physical->second.runner->idle();
}
void AssistantBrowserBroker::NavigationBinding::FinishStarting(
    base::WeakPtr<AssistantBrowserBroker> owner, std::string context_id) {
  starting = false;
  if (!IsSourceBound()) {
    if (owner) {
      const auto context = owner->contexts_.find(context_id);
      if (context != owner->contexts_.end()) {
        const auto found = context->second->navigations.find(request);
        if (found != context->second->navigations.end() && found->second.get() == this) {
          const auto binding = found->second;
          owner->FlushWorkspaceEnds(context_id, binding);
          if (owner) owner->FinishWorkspaceTakeover(context_id, binding);
        }
      }
    }
    return;
  }
  // Remove before invoking: an ACK can cancel another RPC or destroy its owner.
  while (!end_replies.empty()) {
    auto next = end_replies.begin();
    auto done = std::move(next->second);
    end_replies.erase(next);
    bool current = false;
    if (owner) {
      const auto context = owner->contexts_.find(context_id);
      const auto view = owner->surfaces_.find(surface);
      if (context != owner->contexts_.end() && context->second->window &&
          !context->second->window->IsDeleteScheduled() && view != owner->surfaces_.end() &&
          view->second->context_id == context_id && view->second->linked_read_stamp == surface_stamp) {
        const auto found = context->second->navigations.find(request);
        current = ended && found != context->second->navigations.end() && found->second.get() == this;
      }
    }
    std::move(done).Run(current ? base::DictValue().Set("ended", true) : base::DictValue(),
                        current ? std::string() : std::string("scope-mismatch"));
  }
}
class AssistantBrowserBroker::NavigationObserver : public content::WebContentsObserver {
 public:
  NavigationObserver(content::WebContents* contents,
      base::WeakPtr<AssistantBrowserBroker> owner, std::string context,
      std::shared_ptr<NavigationBinding> binding, int64_t navigation_id)
      : WebContentsObserver(contents), owner_(owner), context_(std::move(context)),
        binding_(binding), rpc_(binding->rpc), navigation_id_(navigation_id) {}
  void DidFinishNavigation(content::NavigationHandle* handle) override {
    if (!handle->IsInPrimaryMainFrame() || handle->GetNavigationId() != navigation_id_) return;
    if (auto binding = binding_.lock(); binding && handle->HasCommitted()) {
      binding->committed_net_error = handle->GetNetErrorCode();
      if (auto* frame = handle->GetRenderFrameHost())
        binding->committed_document = frame->GetWeakDocumentPtr();
      if (const auto* entry = web_contents()->GetController().GetLastCommittedEntry())
        binding->committed_entry = entry->GetUniqueID();
    }
    Deliver(handle->HasCommitted(), handle->IsErrorPage(), handle->IsDownload(), handle->GetURL().spec());
  }
  void WebContentsDestroyed() override { Deliver(false, false, false, {}); }
 private:
  void Deliver(bool committed, bool error, bool download, const std::string& url) {
    auto binding = binding_.lock();
    if (!binding || delivered_) return;
    delivered_ = true;
    // All ordinary Tracker invalidations must finish before the lease freezes
    // its new source stamp. Do not destroy this observer on its callback stack.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(&AssistantBrowserBroker::FinishNavigation, owner_, context_,
                       std::move(binding), rpc_, committed, error, download, url));
  }
  base::WeakPtr<AssistantBrowserBroker> owner_;
  const std::string context_;
  std::weak_ptr<NavigationBinding> binding_;
  const std::string rpc_;
  const int64_t navigation_id_;
  bool delivered_ = false;
};
AssistantBrowserBroker::NavigationBinding::~NavigationBinding() = default;
class AssistantBrowserBroker::Tracker : public content::WebContentsObserver {
 public:
  Tracker(content::WebContents* contents,
          base::WeakPtr<AssistantBrowserBroker> owner, std::string context,
          std::string tab)
      : WebContentsObserver(contents), owner_(owner), context_(std::move(context)),
        tab_(std::move(tab)) {}
  void DidStartNavigation(content::NavigationHandle* n) override {
    if (n->IsInPrimaryMainFrame())
      if (owner_) owner_->NavigationStarted(context_, tab_, *n);
  }
  void ReadyToCommitNavigation(content::NavigationHandle* n) override {
    if (owner_ && n->IsInPrimaryMainFrame() && n->IsServedFromBackForwardCache())
      owner_->NavigationReadyToCommit(context_, *n);
  }
  void PrimaryPageChanged(content::Page& page) override {
    if (owner_) owner_->DocumentReplaced(context_, tab_, page.GetMainDocument());
  }
  void DidFinishNavigation(content::NavigationHandle* n) override {
    if (n->IsInPrimaryMainFrame()) {
      if (n->HasCommitted() && n->IsSameDocument()) {
        if (owner_) owner_->SameDocumentNavigation(context_, tab_, *n);
      } else if (owner_) {
        owner_->NavigationFinished(context_, *n);
        owner_->Changed(context_);
      }
    }
  }
  void TitleWasSet(content::NavigationEntry*) override {
    if (owner_) owner_->Changed(context_);
  }
  void WebContentsDestroyed() override { Invalidate(); }
  void PrimaryMainFrameRenderProcessGone(base::TerminationStatus) override { Invalidate(); }
 private:
  void Invalidate(bool cancel_load = true) {
    if (owner_) owner_->InvalidateTab(context_, tab_, cancel_load);
  }
  base::WeakPtr<AssistantBrowserBroker> owner_;
  const std::string context_, tab_;
};
class AssistantBrowserBroker::WindowObserver : public TabStripModelObserver {
 public:
  WindowObserver(TabStripModel* model, base::WeakPtr<AssistantBrowserBroker> owner,
                 std::string id) : model_(model), owner_(owner), id_(std::move(id)) {
    model_->AddObserver(this);
  }
  ~WindowObserver() override { if (model_) model_->RemoveObserver(this); }
  void OnTabStripModelChanged(TabStripModel*, const TabStripModelChange& change,
                             const TabStripSelectionChange& selection) override {
    auto activation = TabActivation::kUnchanged;
    if (selection.active_tab_changed()) {
      activation = change.type() == TabStripModelChange::kSelectionOnly &&
                           selection.old_tab && selection.new_tab &&
                           selection.old_tab != selection.new_tab &&
                           (selection.reason & CHANGE_REASON_USER_GESTURE)
                       ? TabActivation::kUserSelection
                       : TabActivation::kOther;
    }
    if (owner_) owner_->SyncTabs(id_, false, activation, selection.old_tab,
                                 selection.new_tab);
  }
  void OnTabChangedAt(tabs::TabInterface*, TabChangeType) override {
    if (owner_) owner_->Changed(id_);
  }
  void OnTabStripModelDestroyed(TabStripModel*) override {
    model_ = nullptr;
    // Close out of the observer stack; BWI's close callback usually does it first.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(&AssistantBrowserBroker::CloseContext, owner_, id_));
  }
 private:
  raw_ptr<TabStripModel> model_;
  base::WeakPtr<AssistantBrowserBroker> owner_;
  const std::string id_;
};
struct AssistantBrowserBroker::ReadRequest {
  struct Workspace {
    std::weak_ptr<NavigationBinding> owner;
    std::string stamp;
    std::string control_epoch;
  };
  std::optional<Workspace> workspace;
  struct LinkedOrigin {
    std::string context_id, surface_id, tab_id, stamp;
    base::WeakPtr<tabs::TabInterface> tab;
    std::string view_stamp;
  };
  std::string context_id, session_id, request_id;
  std::string created_request;
  std::string retired_request, retired_surface;
  int retired_scope_revision = 0;
  int action_permission_revision = 0;
  std::optional<LinkedOrigin> linked_origin;
  std::string linked_target_stamp;
  bool selection_only = false;
  mojo::Remote<blink::mojom::AIPageContentAgent> selection_agent;
  int revision = 0;
  base::DictValue query, page_view;
  std::optional<std::string> preview;
  std::unique_ptr<Document> document;
  AssistantNativeChannel::Reply reply;
};
AssistantBrowserBroker::AssistantBrowserBroker(
    Profile* profile, ContextClosed closed, ContextChanged changed, ActionInterrupted interrupted,
    ActionContextChanged action_context_changed)
    : profile_(profile), profile_id_(base::Uuid::GenerateRandomV4().AsLowercaseString()),
      context_closed_(std::move(closed)), context_changed_(std::move(changed)), action_interrupted_(std::move(interrupted)),
      action_context_changed_(std::move(action_context_changed)) {
  observation_.Observe(profile);
  if (AssistantTabData::Enabled())
    creation_finished_ = AssistantTabData::ObserveCreationFinished(base::BindRepeating(
        &AssistantBrowserBroker::ResolvePendingCreations, weak_factory_.GetWeakPtr()));
  if (AssistantTabData::Enabled())
    conversation_query_ = AssistantTabData::ObserveConversationQuery(
        base::BindRepeating([](base::WeakPtr<AssistantBrowserBroker> owner,
                              BrowserWindowInterface* window,
                              std::vector<AssistantTabData::ConversationSnapshot>& answers) {
          if (!owner || !owner->profile_ || !owner->profile_->IsRegularProfile() ||
              !window || window->IsDeleteScheduled() ||
              window->GetProfile() != owner->profile_ ||
              window->GetType() != BrowserWindowInterface::TYPE_NORMAL) return;
          for (const auto& [id, context] : owner->contexts_)
            if (context->window.get() == window) {
              const auto version = context->manual_sharing_versions.find(context->conversation_session);
              answers.push_back({id, context->conversation_session,
                  version == context->manual_sharing_versions.end() ? 0 : version->second});
              return;
            }
        }, weak_factory_.GetWeakPtr()));
}
AssistantBrowserBroker::~AssistantBrowserBroker() {
  weak_factory_.InvalidateWeakPtrs(); observation_.Reset(); Reset();
}
bool AssistantBrowserBroker::ExpireTaskPermission(
    const std::string& session, const std::string& request,
    int expected_revision, const std::string& context) {
  auto found = action_permissions_.find(session);
  if (found == action_permissions_.end()) return false;
  auto& permission = found->second;
  if (!permission.allowed || permission.scope != ActionPermission::Scope::kTask ||
      permission.task_request != request ||
      (expected_revision >= 0 && permission.revision != expected_revision) ||
      (!context.empty() && permission.task_context != context))
    return false;
  // Seal authority before any End/Actor/observer callbacks can run.
  permission.allowed = false;
  permission.scope = ActionPermission::Scope::kNone;
  permission.task_request.clear();
  permission.task_context.clear();
  if (permission.revision < std::numeric_limits<int>::max())
    ++permission.revision;
  return true;
}
AssistantBrowserBroker::PhysicalActions*
AssistantBrowserBroker::PrepareActionRunner(WindowContext& context,
                                            bool replace_stopped,
                                            bool presentation_only) {
  for (const auto& [id, scope] : contexts_) {
    const auto lease = scope->workspace_control_owner.lock();
    if (!presentation_only && scope->window_id == context.window_id && lease && RequestOwnerCurrent(*scope, *lease) &&
        lease->workspace_control_phase != "assistant") return nullptr;
  }
  auto prior = actions_.find(context.window_id);
  if (prior != actions_.end() && prior->second.ui_showing) return nullptr;
  if (prior != actions_.end() && prior->second.runner->idle()) {
    // Preserve each lease's actual ACK before a later RID reuses the runner
    // and replaces its last physical tombstone. This grants no new input.
    for (auto& [id, scope] : contexts_)
      for (auto& [request, binding] : scope->navigations)
        if (binding->workspace_actions == prior->second.runner &&
            prior->second.runner->StoppedFor(binding->session, binding->request))
          binding->workspace_stop_confirmed = true;
  }
  if (replace_stopped && (prior == actions_.end() || !prior->second.runner->idle() ||
      prior->second.linked || prior->second.window.get() != context.window.get())) return nullptr;
  if (prior == actions_.end() || replace_stopped) {
    if (prior == actions_.end() && actions_.size() >= 64)
      return nullptr;
    const std::string generation = base::Uuid::GenerateRandomV4().AsLowercaseString();
    auto interrupted = base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> owner,
           base::WeakPtr<BrowserWindowInterface> window,
           std::string window_id, std::string generation,
           const std::string& session, const std::string& request) {
          if (!owner || !window) return;
          const auto physical = owner->actions_.find(window_id);
          if (physical == owner->actions_.end() || physical->second.generation != generation) return;
          for (const auto& [id, current] : owner->contexts_) {
            if (current->window.get() != window.get() || current->actions != physical->second.runner) continue;
            // The event belongs to the captured RID even if the runner has stopped.
            owner->NotifyUserActionInterrupted(id, session, request);
            return;
          }
        }, weak_factory_.GetWeakPtr(), context.window, context.window_id, generation);
    auto changed = base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> owner,
           base::WeakPtr<BrowserWindowInterface> window,
           std::string window_id, std::string generation,
           const AssistantActionContextChange& change) {
          if (!owner || !window) return;
          const auto physical = owner->actions_.find(window_id);
          if (physical == owner->actions_.end() || physical->second.generation != generation) return;
          for (const auto& [id, current] : owner->contexts_) {
            if (current->window.get() == window.get() && current->actions == physical->second.runner) {
              owner->NotifyActionContextChanged(id, change);
              return;
            }
          }
        }, weak_factory_.GetWeakPtr(), context.window, context.window_id, generation);
    auto ending = base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> owner,
           std::string window_id, std::string generation,
           const std::string& session, const std::string& request, int revision) {
          if (!owner) return;
          const auto physical = owner->actions_.find(window_id);
          if (physical == owner->actions_.end() || physical->second.generation != generation) return;
          // User termination seals logical authority before Stop returns any
          // operation callback. Local timeouts/unknowns retain the View lease.
          if (physical->second.runner->UserStopRequested())
            for (auto& [id, current] : owner->contexts_) {
              const auto found = current->navigations.find(request);
              if (found != current->navigations.end() && !found->second->IsSourceBound() &&
                  found->second->session == session &&
                  found->second->workspace_actions == physical->second.runner)
                owner->SealWorkspaceUserStop(id, found->second);
            }
          owner->ExpireTaskPermission(session, request, revision);
        }, weak_factory_.GetWeakPtr(), context.window_id, generation);
    prior = actions_.insert_or_assign(context.window_id, PhysicalActions{
        context.window, std::make_shared<AssistantPageActions>(
            profile_, std::move(interrupted), std::move(changed), std::move(ending)),
        std::nullopt, false, generation}).first;
  }
  if (prior->second.window.get() != context.window.get())
    return nullptr;
  context.actions = prior->second.runner;
  return &prior->second;
}
bool AssistantBrowserBroker::LinkedTargetInUse(const std::string& tab_id) const {
  return std::ranges::any_of(actions_, [&](const auto& entry) {
    const auto& owner = entry.second;
    return owner.linked && owner.linked->target_tab == tab_id &&
        owner.runner->Owns(owner.linked->session, owner.linked->request);
  });
}
void AssistantBrowserBroker::RetireLinkedActions(
    base::FunctionRef<bool(const LinkedAction&)> matches,
    base::OnceClosure before_stopping) {
  struct PendingApproval {
    std::string context, session, request;
  };
  std::vector<PendingApproval> canceled;
  for (auto& [id, context] : contexts_) {
    if (context->linked_preparation && matches(*context->linked_preparation)) {
      canceled.push_back({id, context->linked_preparation->session,
                          context->linked_preparation->request});
      context->linked_preparation.reset();
    }
  }
  if (!canceled.empty()) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE, base::BindOnce(
        [](base::WeakPtr<AssistantBrowserBroker> owner, std::vector<PendingApproval> approvals) {
          for (const auto& approval : approvals)
            if (owner && owner->action_interrupted_)
              owner->action_interrupted_.Run(approval.context, approval.session, approval.request);
        }, weak_factory_.GetWeakPtr(), std::move(canceled)));
  }
  struct Stop {
    std::shared_ptr<AssistantPageActions> runner;
    std::string session, request;
  };
  std::vector<Stop> stopping;
  for (auto& [window_id, owner] : actions_) {
    if (owner.linked && !owner.linked->retired && matches(*owner.linked)) {
      owner.linked->retired = true;
      if (owner.runner->Owns(owner.linked->session, owner.linked->request))
        stopping.push_back({owner.runner, owner.linked->session, owner.linked->request});
    }
  }
  // Freeze all old owners before any stop callback can introduce a new one.
  // From here onward only local values may be used: the callback can destroy us.
  if (before_stopping) std::move(before_stopping).Run();
  for (const auto& stop : stopping)
    if (stop.runner->Owns(stop.session, stop.request))
      stop.runner->End({}, /*cancel_load=*/false);
}
void AssistantBrowserBroker::ExpireTaskPermissions(
    const std::string& context, std::string_view keep_session,
    const AssistantPageActions* keep_runner) {
  for (auto& [session, permission] : action_permissions_) {
    if (permission.scope != ActionPermission::Scope::kTask ||
        (!context.empty() && permission.task_context != context) ||
        session == keep_session ||
        (keep_runner && keep_runner->Owns(session, permission.task_request)))
      continue;
    const auto request = permission.task_request;
    ExpireTaskPermission(session, request, permission.revision, context);
  }
}
void AssistantBrowserBroker::NotifyUserActionInterrupted(
    std::string context_id, const std::string& session, const std::string& request) {
  const auto context = contexts_.find(context_id);
  if (context != contexts_.end()) {
    RetireNavigations(*context->second, [&](const NavigationBinding& binding) {
      return binding.session == session && binding.request == request;
    });
    auto& proof = context->second->navigation_readback;
    if (proof && proof->session == session && proof->request == request)
      proof.reset();
  }
  std::vector<AssistantNativeChannel::Reply> replies;
  for (auto it = reads_.begin(); it != reads_.end();) {
    auto& read = *it->second;
    if (read.context_id == context_id && read.session_id == session &&
        read.retired_request == request) {
      replies.push_back(std::move(read.reply));
      it = reads_.erase(it);
    } else {
      ++it;
    }
  }
  auto notify = action_interrupted_;
  if (notify) notify.Run(context_id, session, request);
  for (auto& reply : replies) std::move(reply).Run({}, "canceled");
}
bool AssistantBrowserBroker::InterruptActions(BrowserWindowInterface& window) {
  for (const auto& [id, context] : contexts_) {
    if (context->window.get() != &window) continue;
    const bool visible = std::ranges::any_of(surfaces_, [&](const auto& entry) {
      return entry.second->context_id == id && entry.second->confirmed && entry.second->visible;
    });
    if (!visible) return false;
    // End may synchronously invalidate this context or even its owner.
    const auto context_id = id;
    const auto target_window = context->window;
    const auto runner = context->actions;
    auto owner = weak_factory_.GetWeakPtr();
    auto* active = window.GetActiveTabInterface();
    const auto* data = active ? AssistantTabData::FromWebContents(active->GetContents()) : nullptr;
    // Window Escape addresses a physical owner even while the user views
    // another chat. A stopped receipt is still scoped to the visible chat.
    std::string active_session = data ? data->binding() : std::string();
    if (runner && !runner->LiveSession().empty())
      active_session = runner->LiveSession();
    if (active_session.empty()) return false;
    if ((!runner || runner->idle()) && context->linked_preparation &&
        context->linked_preparation->session == active_session) {
      const auto request = context->linked_preparation->request;
      RetireLinkedActions([&](const LinkedAction& action) {
        return action.origin_context == context_id && action.session == active_session &&
            action.request == request;
      });
      return true;
    }
    const auto permission = action_permissions_.find(active_session);
    if (permission != action_permissions_.end() && permission->second.allowed &&
        permission->second.scope == ActionPermission::Scope::kTask &&
        permission->second.task_context == context_id) {
      const auto request = permission->second.task_request;
      ExpireTaskPermission(active_session, request, permission->second.revision, context_id);
      // Permission can commit before action-begin. There is no input belonging
      // to this pending RID to stop, but Esc must retire its authority and Host.
      if (!runner || !runner->Owns(active_session, request)) {
        NotifyUserActionInterrupted(context_id, active_session, request);
        return true;
      }
    }
    if (!runner) return false;
    const auto interrupted = runner->InterruptByUser(active_session);
    if (!interrupted) return false;
    if (owner) {
      const auto current = contexts_.find(context_id);
      if (current != contexts_.end() && current->second->window.get() == target_window.get() &&
          target_window && current->second->actions == runner)
        NotifyUserActionInterrupted(context_id, interrupted->session, interrupted->request);
    }
    return interrupted->had_live_owner;
  }
  return false;
}
AssistantBrowserBroker::WindowContext* AssistantBrowserBroker::EnsureWindowContext(
    base::WeakPtr<BrowserWindowInterface> window,
    const std::string& selected_session) {
  if (!profile_ || !window || window->IsDeleteScheduled() ||
      window->GetProfile() != profile_ || !profile_->IsRegularProfile() ||
      !window->GetTabStripModel()) return nullptr;
  for (const auto& [id, value] : contexts_)
    if (value->window.get() == window.get()) return value.get();
  if (contexts_.size() >= 64) return nullptr;
  const auto alive = weak_factory_.GetWeakPtr();
  std::string context_id;
  {
    auto next = std::make_unique<WindowContext>();
    next->id = base::Uuid::GenerateRandomV4().AsLowercaseString();
    next->window = window;
    next->window_id = "window-" + base::NumberToString(window->GetSessionID().id());
    next->conversation_session = selected_session;
    context_id = next->id;
    next->window_closed = window->RegisterBrowserDidClose(base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> owner, std::string id,
           BrowserWindowInterface*) { if (owner) owner->CloseContext(id); },
        weak_factory_.GetWeakPtr(), next->id));
    auto* context = next.get();
    contexts_.emplace(next->id, std::move(next));
    context->observer = std::make_unique<WindowObserver>(window->GetTabStripModel(),
        weak_factory_.GetWeakPtr(), context->id);
    SyncTabs(context->id, true);
  }
  // SyncTabs can publish callbacks that close a window/context or reset us.
  if (!alive || !profile_ || !window || window->IsDeleteScheduled() ||
      window->GetProfile() != profile_) return nullptr;
  const auto current = contexts_.find(context_id);
  return current != contexts_.end() && current->second->window.get() == window.get()
      ? current->second.get() : nullptr;
}
bool AssistantBrowserBroker::OpenSurface(
    const std::string& surface_id, base::WeakPtr<BrowserWindowInterface> window,
    base::DictValue& registration) {
  PruneClosedContexts();
  if (!Identifier(&surface_id) || surfaces_.contains(surface_id) ||
      surfaces_.size() >= 64) return false;
  auto* context = EnsureWindowContext(window);
  if (!context || surfaces_.contains(surface_id) || surfaces_.size() >= 64) return false;
  auto surface = std::make_unique<Surface>();
  surface->context_id = context->id;
  surface->capability = base::ToLowerASCII(base::HexEncode(base::RandBytesAsString(32)));
  registration = base::DictValue().Set("surfaceId", surface_id)
      .Set("pageReadSupported", true)
      .Set("pageReadVersion", kPageReadVersion)
      .Set("linkedReadSupported",
           window->GetType() == BrowserWindowInterface::TYPE_NORMAL)
      .Set("linkedViewReadVersion", 3)
      .Set("linkedActionSupported",
           window->GetType() == BrowserWindowInterface::TYPE_NORMAL)
      .Set("actionsVersion", 31)
      .Set("navigationVersion", 3)
      .Set("navigationSharingVersion", 1)
      .Set("branchVersion", 1)
      .Set("conversationViewVersion", 1)
      .Set("conversationLifecycleVersion", 1)
      .Set("createdTabSharingVersion", 1)
      .Set("sharedDirectoryVersion", 1)
      .Set("sharedDirectoryLimit", static_cast<int>(kMaxSharedDirectoryTabs))
      .Set("quoteSharingVersion", 1)
      .Set("requestOwnerVersion", 1)
      .Set("workspaceVersion", 1)
      .Set("workspaceDownloadsVersion", 1)
      .Set("workspaceActionsVersion", 2)
      .Set("workspaceHoverVersion", 1)
      .Set("workspaceClickTabCreationVersion", 1)
      .Set("workspaceScreenshotVersion", 1)
      .Set("workspaceControlVersion", 1)
      .Set("workspaceCurrentSourceVersion", 1)
      .Set("workspacePreviewVersion", 1)
      .Set("tabCommandVersion", 1)
      .Set("screenshotVersion", 1)
      .Set("contextId", context->id).Set("capability", surface->capability)
      .Set("scope", base::DictValue().Set("profileId", profile_id_)
          .Set("windowId", context->window_id));
  surfaces_.emplace(surface_id, std::move(surface)); return true;
}
bool AssistantBrowserBroker::ConfirmSurface(const std::string& surface_id) {
  PruneClosedContexts();
  auto found = surfaces_.find(surface_id);
  if (found == surfaces_.end()) return false;
  auto context = contexts_.find(found->second->context_id);
  if (context == contexts_.end() || !context->second->window ||
      context->second->window->IsDeleteScheduled()) return false;
  found->second->confirmed = true; return true;
}
std::vector<AssistantNativeChannel::Reply>
AssistantBrowserBroker::TakeReadReplies(
    base::FunctionRef<bool(const ReadRequest&)> matches) {
  std::vector<AssistantNativeChannel::Reply> replies;
  for (auto it = reads_.begin(); it != reads_.end();) {
    if (matches(*it->second)) {
      replies.push_back(std::move(it->second->reply));
      it = reads_.erase(it);
    } else {
      ++it;
    }
  }
  return replies;
}
void AssistantBrowserBroker::CloseSurface(const std::string& surface_id) {
  auto linked_replies = TakeReadReplies([&](const ReadRequest& read) {
    return read.linked_origin && read.linked_origin->surface_id == surface_id;
  });
  auto surface = surfaces_.find(surface_id);
  if (surface != surfaces_.end()) {
    surface->second->visible = false;
    auto context = contexts_.find(surface->second->context_id);
    if (context != contexts_.end()) {
      if (context->second->workspace_preview) context->second->workspace_preview->CheckCurrent();
      RetireNavigations(*context->second, [&](const NavigationBinding& binding) {
        return binding.surface == surface_id;
      });
      ExpireTaskPermissions(context->first);
      for (auto& [session, grant] : context->second->grants)
        grant.DisableInitialObservationRecovery();
      if (context->second->actions) context->second->actions->End();
    }
  }
  for (auto& [id, context] : contexts_)
    if (context->capture && context->capture->surface_id() == surface_id)
      context->capture->Cancel("canceled");
  surfaces_.erase(surface_id); PruneClosedContexts();
  RetireLinkedActions([&](const LinkedAction& action) { return action.surface == surface_id; });
  for (auto& reply : linked_replies) std::move(reply).Run({}, "canceled");
}
void AssistantBrowserBroker::SetSurfaceVisible(const std::string& surface_id, bool visible) {
  auto surface = surfaces_.find(surface_id);
  if (surface == surfaces_.end()) return;
  if (!visible && surface->second->visible) {
    surface->second->linked_read_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
    surface->second->conversation_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
  }
  surface->second->visible = visible;
  std::vector<AssistantNativeChannel::Reply> linked_replies;
  if (!visible) {
    linked_replies = TakeReadReplies([&](const ReadRequest& read) {
      return read.linked_origin && read.linked_origin->surface_id == surface_id;
    });
    auto context = contexts_.find(surface->second->context_id);
    if (context != contexts_.end()) {
      if (context->second->workspace_preview) context->second->workspace_preview->CheckCurrent();
      RetireNavigations(*context->second, [&](const NavigationBinding& binding) {
        return binding.surface == surface_id;
      });
      ExpireTaskPermissions(context->first);
      for (auto& [session, grant] : context->second->grants)
        grant.DisableInitialObservationRecovery();
      if (context->second->actions) context->second->actions->End();
    }
  }
  if (!visible) for (auto& [id, context] : contexts_)
    if (context->capture && context->capture->surface_id() == surface_id)
      context->capture->Cancel("canceled");
  if (!visible)
    RetireLinkedActions([&](const LinkedAction& action) { return action.surface == surface_id; });
  for (auto& reply : linked_replies) std::move(reply).Run({}, "canceled");
}
void AssistantBrowserBroker::PruneClosedContexts() {
  std::vector<std::string> closed;
  for (const auto& [id, context] : contexts_)
    if (!context->window || context->window->IsDeleteScheduled() || !profile_ ||
        context->window->GetProfile() != profile_) closed.push_back(id);
  for (const auto& id : closed) CloseContext(id);
}
void AssistantBrowserBroker::PruneActions() {
  for (auto it = actions_.begin(); it != actions_.end();) {
    const bool referenced = std::ranges::any_of(contexts_, [&](const auto& entry) { return entry.second->actions == it->second.runner && entry.second->window.get() == it->second.window.get(); });
    if (!referenced) it->second.runner->End();
    if (!referenced && !it->second.ui_showing && it->second.runner->idle()) it = actions_.erase(it); else ++it;
  }
}
void AssistantBrowserBroker::CatalogChanged(const std::string& id) {
  auto found = contexts_.find(id); if (found == contexts_.end()) return;
  auto& context = *found->second;
  if (context.catalog_revision < std::numeric_limits<int>::max()) ++context.catalog_revision;
  if (!context.notification_pending) {
    context.notification_pending = true;
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(FROM_HERE,
        base::BindOnce(&AssistantBrowserBroker::NotifyChanged, weak_factory_.GetWeakPtr(), id),
        base::Milliseconds(25));
  }
}
void AssistantBrowserBroker::Changed(const std::string& id) {
  CatalogChanged(id);
  auto found = contexts_.find(id); if (found == contexts_.end()) return;
  auto& context = *found->second;
  if (context.workspace_preview) context.workspace_preview->CheckCurrent();
  std::vector<std::shared_ptr<AssistantPageActions>> revoked_work;
  for (const auto& [request, binding] : context.navigations)
    if (binding->workspace_actions && binding->workspace_actions->Owns(binding->session, binding->request) &&
        !WorkspaceControlTargetCurrent(context, *binding, binding->workspace_action_tab))
      revoked_work.push_back(binding->workspace_actions);
  auto owner = weak_factory_.GetWeakPtr();
  for (const auto& runner : revoked_work) {
    runner->End({}, /*cancel_load=*/false);
    if (!owner) return;
  }
  // Capture cancellation may synchronously reenter or destroy this context.
  // Publish its revision first and leave no context access after the callback.
  const auto capture_owner = weak_factory_.GetWeakPtr();
  CheckWorkspaceScreenshot(id);
  if (!capture_owner) return;
  found = contexts_.find(id);
  if (found != contexts_.end() && found->second->capture) found->second->capture->CheckCurrent();
}
void AssistantBrowserBroker::NotifyChanged(const std::string& id) {
  auto found = contexts_.find(id); if (found == contexts_.end()) return;
  found->second->notification_pending = false;
  const auto owner = weak_factory_.GetWeakPtr();
  if (const auto lease = found->second->workspace_control_owner.lock()) UpdateWorkspaceControl(id, lease);
  if (!owner) return;
  const auto live = contexts_.find(id);
  if (live != contexts_.end()) context_changed_.Run(id, live->second->catalog_revision);
}
void AssistantBrowserBroker::ResolvePendingCreations() {
  if (AssistantTabData::CreationInProgress()) return;
  std::vector<std::pair<std::string, base::WeakPtr<tabs::TabInterface>>> pending;
  for (const auto& [id, context] : contexts_)
    for (const auto& [tab_id, tracked] : context->tabs) pending.emplace_back(id, tracked->tab);
  auto owner = weak_factory_.GetWeakPtr();
  for (const auto& [context_id, tab] : pending) {
    if (!owner || AssistantTabData::CreationInProgress()) return;
    auto found = contexts_.find(context_id);
    if (found == contexts_.end() || !tab || !profile_ || tab->GetProfile() != profile_ ||
        !profile_->IsRegularProfile() || !found->second->window ||
        found->second->window->IsDeleteScheduled() || found->second->window->GetProfile() != profile_ ||
        tab->GetBrowserWindowInterface() != found->second->window.get()) continue;
    auto* model = found->second->window->GetTabStripModel();
    if (!tab->GetContents() || !model || model->GetIndexOfWebContents(tab->GetContents()) < 0) continue;
    auto* data = AssistantTabData::FromWebContents(tab->GetContents());
    if (!data || data->creation().kind != "pending") continue;
    AssistantTabData::Creation unknown; unknown.kind = "unknown";
    data->SetCreation(std::move(unknown));
  }
}
void AssistantBrowserBroker::SyncTabs(const std::string& id, bool initial,
                                     TabActivation activation,
                                     const tabs::TabInterface* old_tab,
                                     const tabs::TabInterface* new_tab) {
  auto found = contexts_.find(id); if (found == contexts_.end()) return;
  auto& context = *found->second;
  auto window = context.window;
  if (!window || window->IsDeleteScheduled() || !profile_ || window->GetProfile() != profile_) return;
  auto* model = window->GetTabStripModel(); if (!model) return;
  std::set<std::string> live;
  for (int i = 0; i < model->count(); ++i) {
    auto* tab = model->GetTabAtIndex(i);
    auto* contents = tab ? tab->GetContents() : nullptr;
    if (!contents || tab->GetProfile() != profile_) continue;
    const auto tab_id = TabId(tab); live.insert(tab_id);
    auto old = context.tabs.find(tab_id);
    if (old != context.tabs.end() && old->second->tracker->web_contents() == contents) continue;
    if (old != context.tabs.end()) InvalidateTab(id, tab_id);
    auto tracked = std::make_unique<TrackedTab>(); tracked->tab = tab->GetWeakPtr();
    const bool had_creation = AssistantTabData::FromWebContents(contents) != nullptr;
    auto* data = AssistantTabData::GetOrCreateForWebContents(contents);
    if (data->creation().kind == "pending") {
      AssistantTabData::Creation creation;
      if (initial && !had_creation && !AssistantTabData::CreationInProgress()) creation.kind = "existing";
      if (creation.kind != "pending") data->SetCreation(std::move(creation));
      else {
        // Delegate::OpenURLFromTab completes after insertion on this same stack.
        base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
            base::BindOnce([](base::WeakPtr<AssistantBrowserBroker> owner,
                              std::string context_id, base::WeakPtr<tabs::TabInterface> tab) {
              if (!owner || !tab || AssistantTabData::CreationInProgress()) return;
              auto found = owner->contexts_.find(context_id);
              if (found == owner->contexts_.end() || !owner->profile_ ||
                  !owner->profile_->IsRegularProfile() || tab->GetProfile() != owner->profile_ ||
                  !found->second->window || found->second->window->IsDeleteScheduled() ||
                  found->second->window->GetProfile() != owner->profile_ ||
                  tab->GetBrowserWindowInterface() != found->second->window.get()) return;
              auto* model = found->second->window->GetTabStripModel();
              if (!tab->GetContents() || !model || model->GetIndexOfWebContents(tab->GetContents()) < 0) return;
              auto* data = AssistantTabData::GetOrCreateForWebContents(tab->GetContents());
              AssistantTabData::Creation unknown; unknown.kind = "unknown";
              data->SetCreation(std::move(unknown));
            }, weak_factory_.GetWeakPtr(), id, tab->GetWeakPtr()));
      }
    }
    tracked->tracker = std::make_unique<Tracker>(contents, weak_factory_.GetWeakPtr(), id, tab_id);
    tracked->metadata = data->Observe(base::BindRepeating(&AssistantBrowserBroker::Changed,
        weak_factory_.GetWeakPtr(), id));
    tracked->selection_intents = AssistantSelectionIntents::GetOrCreateForWebContents(contents)->Observe(
        base::BindRepeating(&AssistantBrowserBroker::Changed, weak_factory_.GetWeakPtr(), id));
    tracked->became_visible = tab->RegisterDidBecomeVisible(base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> owner, const std::string& context_id,
           const std::string& tab_id, tabs::TabInterface*) {
          if (owner) owner->RetireLinkedActions([&](const LinkedAction& action) {
            return action.target_context == context_id && action.target_tab == tab_id;
          });
        }, weak_factory_.GetWeakPtr(), id, tab_id));
    tracked->discarded = tab->RegisterWillDiscardContents(base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> owner, std::string context_id, std::string tab_id,
           tabs::TabInterface*, content::WebContents* old_contents, content::WebContents* next) {
          AssistantTabData::CopyForDiscard(old_contents, next);
          if (!owner) return;
          owner->InvalidateTab(context_id, tab_id);
          base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
              base::BindOnce(&AssistantBrowserBroker::SyncTabs, owner,
                             context_id, false, TabActivation::kUnchanged,
                             nullptr, nullptr));
        }, weak_factory_.GetWeakPtr(), id, tab_id));
    tracked->detached = tab->RegisterWillDetach(base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> owner, std::string context_id,
           std::string tab_id, tabs::TabInterface* tab, tabs::TabInterface::DetachReason) {
          if (!owner) return;
          auto before = owner->contexts_.find(context_id);
          if (before != owner->contexts_.end() && before->second->actions) {
            before->second->actions->RetireCreatedDocument(tab_id);
          }
          owner->InvalidateTab(context_id, tab_id);
          auto found = owner->contexts_.find(context_id);
          if (found != owner->contexts_.end()) {
            for (auto& [session, grant] : found->second->grants) grant.RemovePin(tab_id);
          }
          auto* data = AssistantTabData::FromWebContents(tab->GetContents());
          if (data) {
            data->ConsumeCreatedSharing();
            auto shared = data->shared();
            for (const auto& session : shared) data->SetShared(session, false);
          }
        }, weak_factory_.GetWeakPtr(), id, tab_id));
    context.tabs[tab_id] = std::move(tracked);
  }
  std::vector<std::string> removed;
  for (const auto& [tab_id, tracked] : context.tabs)
    if (!live.contains(tab_id)) removed.push_back(tab_id);
  for (const auto& tab_id : removed) {
    InvalidateTab(id, tab_id);
    for (auto& [session, grant] : context.grants) grant.RemovePin(tab_id);
    if (auto tab = context.tabs[tab_id]->tab) {
      if (auto* data = AssistantTabData::FromWebContents(tab->GetContents())) {
        auto shared = data->shared();
        for (const auto& session : shared) data->SetShared(session, false);
      }
    }
    context.tabs.erase(tab_id);
  }
  std::vector<AssistantNativeChannel::Reply> linked_replies;
  std::vector<std::shared_ptr<NavigationBinding>> retired_navigations;
  if (activation != TabActivation::kUnchanged) {
    for (auto& [session, grant] : context.grants)
      grant.DisableInitialObservationRecovery();
    auto* active = window->GetActiveTabInterface();
    const auto* data = active
        ? AssistantTabData::FromWebContents(active->GetContents()) : nullptr;
    const std::string active_session = data ? data->binding() : std::string();
    if (context.linked_read_session != active_session) {
      context.linked_read_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
      context.linked_read_session = active_session;
    }
    linked_replies = TakeReadReplies([&](const ReadRequest& read) {
      return read.linked_origin && read.linked_origin->context_id == id &&
             read.session_id != active_session;
    });
    const std::string active_tab = active ? TabId(active) : std::string();
    const auto runner = context.actions;
    if (runner) runner->InvalidateTabApproval();
    const bool user_selection = activation == TabActivation::kUserSelection;
    // Only the exact synchronous selection from the one-shot dispatch can
    // preserve the original request when the new tab has its own conversation.
    const bool approved = runner && (activation == TabActivation::kOther && active == new_tab
        ? runner->ConsumeApprovedSelection(old_tab, new_tab)
        : runner->ConsumeApprovedSelection(nullptr, nullptr));
    auto own_navigation = std::ranges::find_if(context.navigations, [&](const auto& entry) {
      const auto& binding = *entry.second;
      return binding.IsSourceBound() && !binding.ended && binding.token == context.selecting_navigation &&
          activation == TabActivation::kOther && context.selecting_from.get() == old_tab &&
          context.selecting_to.get() == new_tab && active == new_tab;
    });
    if (own_navigation != context.navigations.end()) {
      own_navigation->second->Source().expected_active = context.selecting_to;
      // Consume before subsequent observers can trigger another selection.
      context.selecting_navigation.clear();
      context.selecting_from.reset(); context.selecting_to.reset();
    } else if (approved) {
      for (auto& [request, binding] : context.navigations)
        if (binding->IsSourceBound() && !binding->ended && runner->Owns(binding->session, binding->request))
          binding->Source().expected_active = active ? active->GetWeakPtr() : nullptr;
    } else {
      context.selection_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
      for (auto& [request, binding] : context.navigations)
        if (binding->IsSourceBound() && !binding->ended) {
          binding->ended = true;
          retired_navigations.push_back(binding);
        }
    }
    const bool workspace = runner && std::ranges::any_of(context.navigations, [&](const auto& row) {
      return row.second->workspace_actions == runner && WorkspaceActorCurrent(context, *row.second);
    });
    const bool keep = workspace || approved || (user_selection && runner && runner->CanKeepObservedTab());
    ExpireTaskPermissions(id, active_session, keep ? runner.get() : nullptr);
    if (!keep && runner && (!runner->SessionMatches(active_session) ||
        (user_selection && runner->HasUnfinishedWorkOutsideActiveTab()))) {
      runner->End();
    }
    RetireLinkedActions([&](const LinkedAction& action) {
      return (action.origin_context == id && action.session != active_session) ||
          (action.target_context == id && action.target_tab == active_tab);
    });
  }
  Changed(id);
  for (auto& binding : retired_navigations) EndNavigation(id, binding);
  for (auto& reply : linked_replies) std::move(reply).Run({}, "canceled");
}
void AssistantBrowserBroker::InvalidateTab(const std::string& id,
                                          const std::string& tab_id,
                                          bool cancel_load, bool keep_action,
                                          const base::DictValue* script_route,
                                          bool same_document_navigation,
                                          content::NavigationHandle* source_navigation) {
  auto found = contexts_.find(id); if (found == contexts_.end()) return;
  auto& context = *found->second;
  std::string retained_linked_request;
  if (auto tab = context.tabs.find(tab_id); tab != context.tabs.end()) {
    LinkedAction* action = nullptr;
    if (same_document_navigation) {
      auto owner = actions_.find(context.window_id);
      if (owner != actions_.end() && owner->second.linked) {
        auto& linked = *owner->second.linked;
        if (!linked.retired && linked.origin_context == id &&
            linked.origin_tab == tab_id &&
            owner->second.runner->Owns(linked.session, linked.request) &&
            LinkedReadOriginStamp(context, linked.surface, tab_id,
                                  linked.session, false) == linked.origin_stamp) {
          action = &linked;
        }
      }
    }
    std::vector<std::shared_ptr<NavigationBinding>> script_leases;
    if (script_route && same_document_navigation && tab->second->tab) {
      auto* contents = tab->second->tab->GetContents();
      auto* frame = contents ? contents->GetPrimaryMainFrame() : nullptr;
      const auto* route_tab = script_route->FindString("tabId");
      const auto* route_document = script_route->FindString("documentId");
      const auto* route_url = script_route->FindString("url");
      if (frame && route_tab && *route_tab == tab_id && route_document &&
          *route_document == DocumentIdentity::GetOrCreateForCurrentDocument(frame)->id &&
          route_url && *route_url == contents->GetLastCommittedURL().spec()) {
        for (const auto& [request, binding] : context.navigations)
          if (binding->CanRetainOwnedSourceScript(*this, context, tab_id,
                  keep_action ? NavigationBinding::SourceScriptPhase::kCommittedWithActions
                              : NavigationBinding::SourceScriptPhase::kCommittedWithoutActions))
            script_leases.push_back(binding);
      }
    }
    // A pending browser navigation has no readable TabDocument. Keep only its
    // exact private source fact, without turning it into a read/DOM grant.
    if (same_document_navigation && source_navigation && source_navigation->HasCommitted() &&
        !source_navigation->IsErrorPage()) {
      for (const auto& [request, binding] : context.navigations)
        if (binding->CanRetainPendingSourceScript(*this, context, tab_id, *source_navigation))
          script_leases.push_back(binding);
    }
    const auto controller = context.workspace_control_owner.lock();
    const auto next_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
    if (controller) {
      auto& pending = controller->first_reads;
      const auto it = pending.find(tab_id);
      if (it != pending.end()) {
        auto& first = it->second;
        if (script_route && same_document_navigation && source_navigation &&
            first.document.AsRenderFrameHostIfValid() == source_navigation->GetRenderFrameHost() &&
            first.url == source_navigation->GetURL() &&
            first.current == tab->second->linked_read_stamp &&
            first.epoch == controller->workspace_control_epoch &&
            controller->workspace_control_phase == "assistant") {
          first.current = next_stamp;
        } else {
          pending.erase(it);
        }
      }
    }
    tab->second->linked_read_stamp = next_stamp;
    // Full old-stamp ownership was checked above. Transfer only this rotation,
    // before any invalidation callback can stop/revoke or change the owner.
    // Later callbacks still win; no stamp is written back after they run.
    for (const auto& binding : script_leases)
      binding->Source().current_source_stamp = tab->second->linked_read_stamp;
    // A committed same-document navigation in the chat's own tab changes its
    // read proof. An already approved action in another window still targets
    // its original document and independently checks that document and grant.
    if (action) {
      auto stamp = LinkedReadOriginStamp(context, action->surface, tab_id,
                                        action->session, false);
      if (stamp) {
        action->origin_stamp = std::move(*stamp);
        retained_linked_request = action->request;
      }
    }
  }
  if (context.capture && context.capture->tab_id() == tab_id)
    context.capture->Cancel("stale-document");
  if (context.actions && !keep_action) context.actions->Invalidate(tab_id, cancel_load);
  if (context.permission_revision < std::numeric_limits<int>::max()) ++context.permission_revision;
  // A CU handoff still revokes the old read proof until its real input ACK
  // and fresh pins. The script fact above preserves only the browser lease.
  const auto* read_route = keep_action ? nullptr : script_route;
  for (auto& [session, grant] : context.grants) {
    const auto previous = grant.documents.find(tab_id);
    // Script updates can change the page state without changing the exact
    // document covered by a read grant. In-progress reads and actions still
    // use the invalidation paths so stale results or input cannot be reused.
    if (read_route && previous != grant.documents.end() &&
        SameDocument(previous->second, *read_route)) {
      continue;
    }
    if (grant.can_recover_initial_observation && grant.pins.contains(tab_id)) {
      if (read_route && grant.initial_observation_tab.empty() &&
          previous != grant.documents.end() &&
          previous->second.FindString("documentId") &&
          *previous->second.FindString("documentId") ==
              *read_route->FindString("documentId") &&
          url::Origin::Create(GURL(*previous->second.FindString("url"))) ==
              url::Origin::Create(GURL(*read_route->FindString("url")))) {
        grant.initial_observation_tab = tab_id;
      } else if (!read_route || grant.initial_observation_tab != tab_id) {
        grant.DisableInitialObservationRecovery();
      }
    }
    // Sharing follows the tab; a different document identity needs a new grant.
    grant.documents.erase(tab_id);
  }
  std::vector<std::string> revoked;
  for (const auto& [request, read] : reads_) {
    const auto& origin = read->linked_origin;
    if ((read->context_id == id && read->document->value.FindString("tabId") &&
         *read->document->value.FindString("tabId") == tab_id) ||
        (origin && origin->context_id == id && origin->tab_id == tab_id)) {
      revoked.push_back(request);
      if (VLOG_IS_ON(1)) {
        const auto* read_tab = read->document->value.FindString("tabId");
        const bool target_hit = read->context_id == id && read_tab && *read_tab == tab_id;
        bool grant_preserved = false;
        if (target_hit) {
          const auto retained = context.grants.find(read->session_id);
          if (retained != context.grants.end()) {
            const auto proof = retained->second.documents.find(tab_id);
            grant_preserved = retained->second.revision == read->revision &&
                retained->second.pins.contains(tab_id) &&
                proof != retained->second.documents.end() &&
                SameDocument(proof->second, read->document->value);
          }
        }
        VLOG(1) << "Aegis read-diagnostic phase=invalidate rpc="
                << base::Uuid::ParseCaseInsensitive(request).AsLowercaseString()
                << " same_document=" << same_document_navigation
                << " keep_action=" << keep_action
                << " script_route=" << (script_route != nullptr)
                << " read_route_matches="
                << (read_route && SameDocument(read->document->value, *read_route))
                << " read_grant_preserved=" << grant_preserved
                << " target_hit=" << target_hit
                << " origin_hit="
                << (origin && origin->context_id == id && origin->tab_id == tab_id)
                << " query=" << !read->query.empty()
                << " selection=" << read->selection_only
                << " linked=" << read->linked_origin.has_value()
                << " created=" << !read->created_request.empty()
                << " retired=" << !read->retired_request.empty();
      }
    }
  }
  for (const auto& request : revoked) FinishRead(request, {}, false, "stale-document");
  RetireLinkedActions([&](const LinkedAction& action) {
    return (action.target_context == id && action.target_tab == tab_id) ||
        (action.origin_context == id && action.origin_tab == tab_id &&
         (!action.challenge.empty() || action.request != retained_linked_request));
  });
  Changed(id);
}
void AssistantBrowserBroker::NavigationStarted(
    const std::string& id, const std::string& tab_id,
    content::NavigationHandle& navigation) {
  auto found = contexts_.find(id);
  if (found == contexts_.end()) return;
  const auto actions = found->second->actions;
  // Snapshot the old ready handoff before NavigationStarted replaces its ID.
  // These locals cannot survive a callback or confer a new action permission.
  const auto prior_change = actions ? actions->NavigationContextChange() : std::nullopt;
  const auto prior_target = prior_change && actions->NavigationInputStopped()
      ? actions->NavigationTarget(prior_change->session) : std::nullopt;
  const bool keep = actions && actions->NavigationStarted(tab_id, navigation);
  // The old CU runner already owns a precise same-origin handoff. Preserve
  // only its matching RID/source candidate, never a SID or URL exception.
  for (auto& [request, binding] : found->second->navigations) {
    if (!binding->IsSourceBound()) continue;
    const auto permission = action_permissions_.find(binding->session);
    const bool continuing_ready_handoff = keep && navigation.IsSameDocument() &&
        prior_change && prior_change->phase == AssistantActionContextChange::Phase::kReady &&
        prior_target == tab_id && binding->cu_navigation_id != 0 &&
        prior_change->session == binding->session && prior_change->request == binding->request &&
        permission != action_permissions_.end() &&
        prior_change->permission_revision == permission->second.revision &&
        binding->cu_permission_revision == permission->second.revision &&
        navigation.GetWebContents() == binding->Source().source_contents.get() &&
        binding->OwnsCurrentActions(*this, *found->second) &&
        // Only the unconsumed handoff's rotated stamp is exempted. All other
        // surface, selection, source and expected-active ownership still holds.
        NavigationOwnerCurrent(*found->second, *binding, false);
    if (!binding->ended && binding->rpc.empty() && keep &&
        binding->Source().source_id == tab_id &&
        (binding->cu_navigation_id == 0 || continuing_ready_handoff) &&
        actions->Owns(binding->session, binding->request) &&
        permission != action_permissions_.end() && permission->second.allowed) {
      binding->cu_navigation_id = navigation.GetNavigationId();
      binding->cu_permission_revision = permission->second.revision;
    }
  }
  RetireNavigations(*found->second, [&](const NavigationBinding& binding) {
    if (!binding.IsSourceBound()) return false;
    if (tab_id != binding.Source().source_id && tab_id != binding.target_id) return false;
    if (binding.CanRetainCreatedTargetScript(*this, *found->second, tab_id, navigation))
      return false;
    if (navigation.IsInPrimaryMainFrame() && navigation.IsSameDocument() &&
        navigation.IsRendererInitiated() && !navigation.HasUserGesture() &&
        !navigation.IsHistory() &&
        navigation.GetWebContents() == binding.Source().source_contents.get() &&
        (binding.CanRetainOwnedSourceScript(*this, *found->second, tab_id,
             NavigationBinding::SourceScriptPhase::kStarting) ||
         binding.CanRetainPendingSourceScript(*this, *found->second, tab_id, navigation)) &&
        navigation.GetURL() == binding.Source().source_contents->GetLastCommittedURL())
      return false;  // Only trusted commit may transfer this lease's stamp.
    if (keep && actions->Owns(binding.session, binding.request) &&
        tab_id == binding.Source().source_id && binding.cu_navigation_id == navigation.GetNavigationId()) return false;
    if (binding.starting && !binding.creating && tab_id == binding.Source().source_id &&
        binding.candidate_navigation == 0) return false;
    return binding.rpc.empty() || binding.operation != "navigate" ||
        binding.navigation_id != navigation.GetNavigationId() || tab_id != binding.target_id;
  });
  // Navigate() reports its owned handle only on return. Retain just the first
  // synchronous source notification as a candidate, then compare exact IDs.
  for (auto& [request, binding] : found->second->navigations)
    if (binding->IsSourceBound() && !binding->ended && binding->starting && !binding->creating &&
        tab_id == binding->Source().source_id && binding->candidate_navigation == 0)
      binding->candidate_navigation = navigation.GetNavigationId();
  auto& readback = found->second->navigation_readback;
  if (readback && readback->tab == tab_id && readback->committed.AsRenderFrameHostIfValid())
    readback.reset();
  if (navigation.IsSameDocument())
    return;  // Same-document authorization is updated only on trusted commit.
  // NavigationRequest forbids synchronous Stop() from this notification.
  // Grant/ref revocation still happens even when the single Actor tool settles.
  InvalidateTab(id, tab_id, /*cancel_load=*/false, keep);
}
void AssistantBrowserBroker::DocumentReplaced(
    const std::string& id, const std::string& tab_id,
    content::RenderFrameHost& frame) {
  auto found = contexts_.find(id);
  if (found == contexts_.end()) return;
  auto& actions = found->second->actions;
  const bool keep = actions && actions->DocumentReplaced(tab_id, frame);
  auto& readback = found->second->navigation_readback;
  if (readback && readback->tab == tab_id) {
    if (keep && actions->Owns(readback->session, readback->request) &&
        frame.GetLastCommittedURL() == readback->destination &&
        !frame.IsErrorDocument() && !readback->committed.AsRenderFrameHostIfValid()) {
      readback->committed = frame.GetWeakDocumentPtr();
    } else {
      readback.reset();
    }
  }
  const auto owner = weak_factory_.GetWeakPtr();
  const std::string context_id = id, child_id = tab_id;
  InvalidateTab(id, tab_id, /*cancel_load=*/true, keep);
  if (owner) owner->CommitWorkspaceClickChild(context_id, child_id);
}
void AssistantBrowserBroker::NavigationReadyToCommit(
    const std::string& id, content::NavigationHandle& navigation) {
  auto found = contexts_.find(id);
  if (found != contexts_.end() && found->second->actions)
    found->second->actions->NavigationReadyToCommit(navigation);
}
void AssistantBrowserBroker::NavigationFinished(
    const std::string& id, content::NavigationHandle& navigation) {
  auto found = contexts_.find(id);
  if (found != contexts_.end() && found->second->actions)
    found->second->actions->NavigationFinished(navigation);
}
void AssistantBrowserBroker::SameDocumentNavigation(
    const std::string& id, const std::string& tab_id,
    content::NavigationHandle& navigation) {
  auto found = contexts_.find(id);
  if (found == contexts_.end()) return;
  const auto actions = found->second->actions;
  const auto row = found->second->tabs.find(tab_id);
  const bool same_scope = row != found->second->tabs.end() && row->second->tab &&
      row->second->tab->GetProfile() == profile_ &&
      row->second->tab->GetBrowserWindowInterface() == found->second->window.get();
  const bool keep = same_scope && actions && actions->SameDocumentNavigation(tab_id, navigation);
  std::string reason;
  const auto route = same_scope && navigation.IsRendererInitiated() &&
                             !navigation.HasUserGesture() && !navigation.IsHistory()
                         ? TabDocument(*found->second, tab_id, reason)
                         : nullptr;
  const bool script_route =
      route && route->document.AsRenderFrameHostIfValid() ==
                   navigation.GetRenderFrameHost();
  const bool same_document = same_scope && navigation.HasCommitted() &&
      navigation.IsSameDocument() && !navigation.IsErrorPage() &&
      navigation.GetWebContents() == row->second->tab->GetContents() &&
      navigation.GetRenderFrameHost() ==
          row->second->tab->GetContents()->GetPrimaryMainFrame();
  auto owner = weak_factory_.GetWeakPtr();
  InvalidateTab(id, tab_id, /*cancel_load=*/!keep, keep,
                script_route ? &route->value : nullptr, same_document,
                same_document ? &navigation : nullptr);
  if (!owner || !keep) return;
  // Deliver the input/ACK phase immediately; the ordinary catalog UI notice
  // remains coalesced. Neither notification grants operation permission.
  if (const auto change = actions->NavigationContextChange())
    NotifyActionContextChanged(id, *change);
  actions->NavigationFinished(navigation);
}
void AssistantBrowserBroker::NotifyActionContextChanged(
    const std::string& id, const AssistantActionContextChange& change) {
  auto found = contexts_.find(id);
  if (found == contexts_.end() || !action_context_changed_) return;
  const auto* tab_id = change.old_document.FindString("tabId");
  if (!tab_id) return;
  std::string reason;
  auto current = TabDocument(*found->second, *tab_id, reason);
  const char* phase = change.phase == AssistantActionContextChange::Phase::kReady ? "ready"
      : change.phase == AssistantActionContextChange::Phase::kPending ? "pending" : "retired";
  action_context_changed_.Run(base::DictValue().Set("contextId", id)
      .Set("revision", found->second->catalog_revision)
      .Set("sessionId", change.session).Set("requestId", change.request)
      .Set("sourceId", *tab_id).Set("changeKind", "same-document")
      .Set("permissionRevision", change.permission_revision)
      .Set("oldDocument", change.old_document.Clone())
      .Set("newDocument", current ? base::Value(current->value.Clone()) : base::Value())
      .Set("phase", phase));
}
void AssistantBrowserBroker::InvalidateContext(const std::string& id) {
  auto found = contexts_.find(id); if (found == contexts_.end()) return;
  ExpireTaskPermissions(id);
  RetireNavigations(*found->second, [](const NavigationBinding&) { return true; });
  if (found->second->capture) found->second->capture->Cancel("stale-document");
  if (found->second->actions) found->second->actions->End();
  for (auto& [session, grant] : found->second->grants) {
    grant.documents.clear();
    grant.DisableInitialObservationRecovery();
  }
  std::vector<std::string> revoked;
  for (const auto& [request, read] : reads_) {
    if (read->context_id == id || (read->linked_origin && read->linked_origin->context_id == id))
      revoked.push_back(request);
  }
  for (const auto& request : revoked) FinishRead(request, {}, false, "scope-mismatch");
  RetireLinkedActions([&](const LinkedAction& action) {
    return action.origin_context == id || action.target_context == id;
  });
}
void AssistantBrowserBroker::CloseContext(const std::string& id) {
  if (!contexts_.contains(id)) return;
  InvalidateContext(id);
  for (auto it = surfaces_.begin(); it != surfaces_.end();)
    if (it->second->context_id == id) it = surfaces_.erase(it); else ++it;
  contexts_.erase(id); context_closed_.Run(id);
}
void AssistantBrowserBroker::ResetForServiceRestart() {
  Reset(true);
}
void AssistantBrowserBroker::Reset() {
  Reset(false);
}
void AssistantBrowserBroker::Reset(bool preserve_live_conversations) {
  const auto alive = weak_factory_.GetWeakPtr();
  const auto generation = ++reset_generation_;
  const auto current = [&] { return alive && alive->reset_generation_ == generation; };
  struct LivePage {
    base::WeakPtr<BrowserWindowInterface> window;
    base::WeakPtr<tabs::TabInterface> tab;
    base::WeakPtr<content::WebContents> contents;
  };
  std::vector<LivePage> pages;
  std::vector<base::CallbackListSubscription> detach_guards;
  const auto remember_pages = [&](bool keep_detach) {
    for (const auto& [id, context] : contexts_)
      for (const auto& [tab_id, tracked] : context->tabs)
        if (tracked->tab && tracked->tab->GetContents()) {
          pages.push_back({context->window, tracked->tab,
                           tracked->tab->GetContents()->GetWeakPtr()});
          if (keep_detach) detach_guards.push_back(std::move(tracked->detached));
        }
  };
  // Preserve the original window boundary before any cleanup callback. Keep
  // only the existing detach cleanup alive across old Context destruction:
  // moving a tab out and back must still retire its committed sharing.
  if (preserve_live_conversations) remember_pages(true);
  // Runtime Fail/Start/Host loss reaches this path, including a task grant
  // whose action-begin reply was never sent. Session grants retain old meaning.
  ExpireTaskPermissions();
  if (!current()) return;
  std::vector<std::pair<std::string, std::shared_ptr<NavigationBinding>>> navigations;
  for (auto& [id, context] : contexts_)
    for (auto& [request, binding] : context->navigations) {
      binding->ended = true;
      navigations.emplace_back(id, binding);
    }
  for (auto& [id, binding] : navigations) {
    EndNavigation(id, binding);
    if (!current()) return;
  }
  auto reads = std::move(reads_); surfaces_.clear();
  base::ScopedClosureRunner finish_reads(base::BindOnce(
      [](decltype(reads) pending) {
        for (auto& [id, read] : pending) std::move(read->reply).Run({}, "service-lost");
      }, std::move(reads)));
  std::vector<std::shared_ptr<AssistantPageActions>> runners;
  for (const auto& [window_id, actions] : actions_) runners.push_back(actions.runner);
  for (const auto& runner : runners) {
    runner->End();
    if (!current()) return;
  }
  if (!preserve_live_conversations) remember_pages(false);
  for (const auto& saved : pages) {
    const auto& page = saved.contents;
    auto* data = page ? AssistantTabData::FromWebContents(page.get()) : nullptr;
    if (!data) continue;
    if (preserve_live_conversations) {
      // A current-run association is not part of the committed share result.
      const auto session = data->workspace_source_session();
      const auto token = data->workspace_source_token();
      data->ClearWorkspaceSourceAssociation(session, token);
      if (!current()) return;
    } else {
      const auto shared = data->shared();
      for (const auto& session : shared) {
        if (!page) break;
        data = AssistantTabData::FromWebContents(page.get());
        if (!data) break;
        data->SetShared(session, false);
        if (!current()) return;
      }
    }
  }
  std::vector<std::pair<base::WeakPtr<BrowserWindowInterface>, std::string>> selected;
  std::vector<std::string> closed;
  for (const auto& [id, context] : contexts_) {
    closed.push_back(id);
    if (preserve_live_conversations)
      selected.emplace_back(context->window, context->conversation_session);
  }
  decltype(contexts_) retired;
  retired.swap(contexts_);
  retired.clear();
  if (!current()) return;
  for (const auto& id : closed) {
    context_closed_.Run(id);
    if (!current()) return;
  }
  // New contexts have new Surface/view/grant/creation epochs. Preserve only
  // the actual live window's selection; a callback's newer selection wins.
  // Manual intent counters restart with the replacement Host, not old epochs.
  for (const auto& [window, session] : selected) {
    auto* context = EnsureWindowContext(window, session);
    if (!current()) return;
    if (!context) continue;
    // Native's committed membership survives a Host replacement. Rebuild its
    // read prerequisites with fresh edges/revisions, never old proofs or input
    // authority. Passive Host catalogs and ordinary reads do not do this.
    std::map<std::string, std::set<std::string>> members;
    for (const auto& saved : pages) {
      if (!saved.window || saved.window.get() != window.get() || !saved.tab || !saved.contents ||
          saved.tab->GetProfile() != profile_ ||
          saved.tab->GetBrowserWindowInterface() != window.get() ||
          saved.tab->GetContents() != saved.contents.get() ||
          window->GetTabStripModel()->GetIndexOfWebContents(saved.contents.get()) < 0) continue;
      const auto tab_id = TabId(saved.tab.get());
      const auto tracked = context->tabs.find(tab_id);
      if (tracked == context->tabs.end() || tracked->second->tab.get() != saved.tab.get()) continue;
      const auto* data = AssistantTabData::FromWebContents(saved.contents.get());
      if (data) for (const auto& sid : data->shared())
        if (Identifier(&sid)) members[sid].insert(tab_id);
    }
    if (members.size() > 64) continue;
    for (const auto& [sid, pins] : members) {
      if (pins.empty() || pins.size() > kMaxSharedDirectoryTabs || context->grants.contains(sid)) continue;
      if (context->grants.size() >= 64 ||
          context->permission_revision == std::numeric_limits<int>::max()) break;
      WindowContext::Grant next;
      next.DisableInitialObservationRecovery();
      for (const auto& tab_id : pins) {
        next.AddPin(tab_id);
        std::string reason;
        if (const auto document = TabDocument(*context, tab_id, reason))
          next.documents.emplace(tab_id, document->value.Clone());
      }
      next.revision = ++context->permission_revision;
      context->grants.emplace(sid, std::move(next));
    }
  }
}
void AssistantBrowserBroker::OnProfileWillBeDestroyed(Profile*) {
  observation_.Reset(); profile_ = nullptr; Reset();
}
std::unique_ptr<AssistantBrowserBroker::Document> AssistantBrowserBroker::TabDocument(
    WindowContext& context, const std::string& tab_id, std::string& reason) {
  auto window = context.window;
  if (!profile_ || !window || window->IsDeleteScheduled() ||
      window->GetProfile() != profile_ || !profile_->IsRegularProfile()) {
    reason = "scope-mismatch"; return nullptr;
  }
  auto tracked = context.tabs.find(tab_id);
  auto tab = tracked == context.tabs.end() ? base::WeakPtr<tabs::TabInterface>() : tracked->second->tab;
  if (!tab || tab->GetProfile() != profile_ || tab->GetBrowserWindowInterface() != window.get() ||
      window->GetTabStripModel()->GetIndexOfWebContents(tab->GetContents()) < 0) {
    reason = "no-current-page"; return nullptr;
  }
  auto* contents = tab->GetContents();
  auto* frame = contents ? contents->GetPrimaryMainFrame() : nullptr;
  if (!contents || contents->GetBrowserContext() != profile_ || !frame ||
      !frame->IsActive() || !frame->IsRenderFrameLive() || frame->IsErrorDocument() ||
      contents->GetController().GetPendingEntry()) { reason = "no-current-page"; return nullptr; }
  const GURL& url = frame->GetLastCommittedURL();
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS() || url.has_username() || url.has_password() ||
      url.spec().size() > 4096 || frame->GetLastCommittedOrigin().opaque() ||
      contents->GetContentsMimeType() != "text/html") { reason = "unsupported-page"; return nullptr; }
  auto result = std::make_unique<Document>();
  result->tab = tab; result->document = frame->GetWeakDocumentPtr();
  result->value = base::DictValue().Set("profileId", profile_id_).Set("windowId", context.window_id)
      .Set("tabId", tab_id).Set("documentId", DocumentIdentity::GetOrCreateForCurrentDocument(frame)->id)
      .Set("url", url.spec()).Set("title", Title(contents));
  return result;
}
std::unique_ptr<AssistantBrowserBroker::Document> AssistantBrowserBroker::CaptureDocument(
    WindowContext& context, const std::string& tab_id, std::string& reason) {
  // Pixel capture has its own admission rule. In particular, a blank/NTP has
  // a real document identity but must not become eligible for DOM extraction.
  auto window = context.window;
  if (!profile_ || !window || window->IsDeleteScheduled() ||
      window->GetProfile() != profile_ || !IsAssistantProfileSupported(profile_)) {
    reason = "scope-mismatch"; return nullptr;
  }
  auto tracked = context.tabs.find(tab_id);
  auto tab = tracked == context.tabs.end() ? base::WeakPtr<tabs::TabInterface>() : tracked->second->tab;
  if (!tab || tab->GetProfile() != profile_ || tab->GetBrowserWindowInterface() != window.get() ||
      window->GetTabStripModel()->GetIndexOfWebContents(tab->GetContents()) < 0) {
    reason = "no-current-page"; return nullptr;
  }
  auto* contents = tab->GetContents();
  auto* frame = contents ? contents->GetPrimaryMainFrame() : nullptr;
  if (!contents || contents->GetBrowserContext() != profile_ || !frame ||
      !frame->IsActive() || !frame->IsRenderFrameLive() || frame->IsErrorDocument() ||
      contents->GetController().GetPendingEntry()) { reason = "no-current-page"; return nullptr; }
  const GURL& url = frame->GetLastCommittedURL();
  if (!IsAssistantCaptureURL(url, frame->GetLastCommittedOrigin().opaque(),
                             contents->GetContentsMimeType())) {
    reason = "unsupported-page"; return nullptr;
  }
  auto result = std::make_unique<Document>();
  result->tab = tab; result->document = frame->GetWeakDocumentPtr();
  result->value = base::DictValue().Set("profileId", profile_id_).Set("windowId", context.window_id)
      .Set("tabId", tab_id).Set("documentId", DocumentIdentity::GetOrCreateForCurrentDocument(frame)->id)
      .Set("url", url.spec()).Set("title", Title(contents));
  return result;
}
void AssistantBrowserBroker::HandleActionPermission(
    WindowContext& context, const base::DictValue& payload,
    const std::string& session_id, AssistantNativeChannel::Reply reply) {
  const auto* operation = payload.FindString("operation");
  const auto* surface_id = payload.FindString("surfaceId");
  const bool grant = operation && *operation == "grant";
  if (!operation || (*operation != "state" && *operation != "revoke" && !grant) ||
      !Identifier(surface_id) ||
      !(grant ? Exact(payload, {"contextId", "surfaceId", "sessionId", "operation",
                               "requestId", "revision", "readRevision", "scope"})
              : Exact(payload, {"contextId", "surfaceId", "sessionId", "operation"}))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const auto surface = surfaces_.find(*surface_id);
  if (surface == surfaces_.end() || !surface->second->confirmed ||
      surface->second->context_id != context.id) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  const auto* scope = payload.FindString("scope");
  if (grant && (!scope || (*scope != "task" && *scope != "session"))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const auto scope_name = [](ActionPermission::Scope value) {
    return value == ActionPermission::Scope::kTask ? "task" :
        value == ActionPermission::Scope::kSession ? "session" : "none";
  };
  auto permission = action_permissions_.find(session_id);
  // A surface cannot invent another conversation. Existing consent/revocation
  // facts are Profile-wide; otherwise require an actual tab or read grant.
  const bool known = permission != action_permissions_.end() ||
      std::ranges::any_of(contexts_, [&](const auto& entry) {
        return entry.second->grants.contains(session_id) ||
            std::ranges::any_of(entry.second->tabs, [&](const auto& tracked) {
              auto tab = tracked.second->tab;
              const auto* data = tab && tab->GetContents()
                  ? AssistantTabData::FromWebContents(tab->GetContents()) : nullptr;
              return data && data->binding() == session_id;
            });
      });
  if (!known) { std::move(reply).Run({}, "scope-mismatch"); return; }
  const int current_revision = permission == action_permissions_.end()
      ? 0 : permission->second.revision;
  if (*operation == "state") {
    std::move(reply).Run(base::DictValue()
        .Set("allowed", permission != action_permissions_.end() && permission->second.allowed)
        .Set("revision", current_revision)
        .Set("scope", permission == action_permissions_.end() ? "none" :
            scope_name(permission->second.scope)), {});
    return;
  }
  if (grant) {
    const auto revision = payload.FindInt("revision");
    const auto read_revision = payload.FindInt("readRevision");
    if (!Identifier(payload.FindString("requestId")) || !revision ||
        *revision < 0 || !read_revision || *read_revision < 0) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    auto* active = context.window->GetActiveTabInterface();
    const auto* data = active
        ? AssistantTabData::FromWebContents(active->GetContents()) : nullptr;
    if (!surface->second->visible || !data || data->binding() != session_id ||
        *revision != current_revision ||
        (permission != action_permissions_.end() && permission->second.allowed)) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    const auto physical = actions_.find(context.window_id);
    if (physical != actions_.end() && !physical->second.runner->idle()) {
      // A second chat cannot commit a grant while this window's prior input
      // owner is live or still waiting for its Renderer stop acknowledgement.
      std::move(reply).Run({}, "unavailable"); return;
    }
    if (current_revision == std::numeric_limits<int>::max()) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    const auto read = context.grants.find(session_id);
    if (read == context.grants.end() || read->second.revision != *read_revision ||
        read->second.documents.empty()) {
      std::move(reply).Run({}, "not-shared"); return;
    }
    for (const auto& [tab_id, expected] : read->second.documents) {
      std::string reason;
      auto current = TabDocument(context, tab_id, reason);
      const auto* shared = current
          ? AssistantTabData::FromWebContents(current->tab->GetContents()) : nullptr;
      if (!current || !SameDocument(current->value, expected) || !shared ||
          !shared->shared().contains(session_id)) {
        std::move(reply).Run({}, "stale-document"); return;
      }
    }
  }
  // Retain revoked epochs without eviction. Exhaustion denies new consent
  // rather than reusing revision zero for an old conversation.
  if (permission == action_permissions_.end()) {
    if (action_permissions_.size() >= 1024) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    permission = action_permissions_.emplace(session_id, ActionPermission{}).first;
  }
  permission->second.allowed = grant;
  permission->second.scope = !grant ? ActionPermission::Scope::kNone :
      *scope == "task" ? ActionPermission::Scope::kTask : ActionPermission::Scope::kSession;
  permission->second.task_request = grant && *scope == "task" ?
      *payload.FindString("requestId") : std::string();
  permission->second.task_context = grant && *scope == "task" ?
      context.id : std::string();
  if (permission->second.revision < std::numeric_limits<int>::max())
    ++permission->second.revision;
  auto result = base::DictValue().Set("allowed", grant)
      .Set("revision", permission->second.revision)
      .Set("scope", scope_name(permission->second.scope));
  if (!grant) {
    // Revoke authority before cancellation can synchronously invoke callbacks.
    // The permission response is not a renderer stop acknowledgement; action-end
    // still owns that barrier. Copy runners so reentrant callbacks cannot
    // invalidate iteration or leave another window of this SID running.
    std::vector<std::pair<std::string, std::shared_ptr<AssistantPageActions>>> runners;
    for (const auto& [id, other] : contexts_) {
      RetireNavigations(*other, [&](const NavigationBinding& binding) {
        return binding.session == session_id;
      });
      if (other->navigation_readback && other->navigation_readback->session == session_id)
        other->navigation_readback.reset();
      if (auto read_grant = other->grants.find(session_id);
          read_grant != other->grants.end()) {
        read_grant->second.DisableInitialObservationRecovery();
      }
      if (other->actions && other->actions->SessionMatches(session_id))
        runners.emplace_back(id, other->actions);
    }
    auto notify = action_interrupted_;
    for (const auto& [id, runner] : runners) {
      auto interruption = runner->InterruptByUser(session_id);
      if (interruption && interruption->had_live_owner && notify)
        notify.Run(id, session_id, interruption->request);
    }
    std::vector<std::string> revoked_readbacks;
    for (const auto& [id, read] : reads_) {
      if (!read->retired_request.empty() && read->session_id == session_id)
        revoked_readbacks.push_back(id);
    }
    for (const auto& id : revoked_readbacks) FinishRead(id, {}, false, "not-shared");
  }
  RetireLinkedActions([&](const LinkedAction& action) { return action.session == session_id; });
  std::move(reply).Run(std::move(result), {});
}
std::optional<std::string> AssistantBrowserBroker::LinkedReadOriginStamp(
    WindowContext& origin, const std::string& surface_id,
    const std::string& tab_id, const std::string& session_id, bool initial) {
  const auto surface = surfaces_.find(surface_id);
  const auto tab = origin.tabs.find(tab_id);
  auto* active = origin.window ? origin.window->GetActiveTabInterface() : nullptr;
  const auto* active_data =
      active ? AssistantTabData::FromWebContents(active->GetContents()) : nullptr;
  if (!profile_ || !profile_->IsRegularProfile() || !origin.window ||
      origin.window->IsDeleteScheduled() || origin.window->GetProfile() != profile_ ||
      origin.window->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      surface == surfaces_.end() || surface->second->context_id != origin.id ||
      !surface->second->confirmed || !surface->second->visible ||
      !active || active->GetProfile() != profile_ ||
      active->GetBrowserWindowInterface() != origin.window.get() ||
      tab == origin.tabs.end() || !tab->second->tab ||
      tab->second->tab->GetBrowserWindowInterface() != origin.window.get() ||
      (initial && tab->second->tab.get() != active) ||
      !active_data || active_data->binding() != session_id)
    return std::nullopt;
  const auto* originating_data =
      AssistantTabData::FromWebContents(tab->second->tab->GetContents());
  if (!originating_data || originating_data->binding() != session_id)
    return std::nullopt;
  if (initial && origin.linked_read_session != session_id) {
    origin.linked_read_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
    origin.linked_read_session = session_id;
  }
  return surface->second->linked_read_stamp + origin.linked_read_stamp +
         tab->second->linked_read_stamp;
}

std::optional<std::string> AssistantBrowserBroker::ReferenceOriginStamp(
    WindowContext& origin, const std::string& surface_id,
    const std::string& session_id, const std::string& view_stamp,
    const std::string& request_id) {
  const auto surface = surfaces_.find(surface_id);
  if (!profile_ || !profile_->IsRegularProfile() || !origin.window ||
      origin.window->IsDeleteScheduled() || origin.window->GetProfile() != profile_ ||
      origin.window->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      surface == surfaces_.end() || surface->second->context_id != origin.id ||
      !surface->second->confirmed || !surface->second->visible ||
      origin.conversation_session != session_id ||
      surface->second->conversation_stamp != view_stamp) return std::nullopt;
  if (!request_id.empty()) {
    const auto lease = origin.navigations.find(request_id);
    if (lease == origin.navigations.end() || lease->second->IsSourceBound() ||
        lease->second->surface != surface_id || lease->second->session != session_id ||
        !RequestOwnerCurrent(origin, *lease->second)) return std::nullopt;
  }
  return view_stamp;
}

void AssistantBrowserBroker::HandleLinkedReadScope(
    WindowContext& origin, const base::DictValue& payload,
    const std::string& session_id, AssistantNativeChannel::Reply reply, bool reference) {
  const auto* surface_id = payload.FindString("originSurfaceId");
  const auto* tab_id = payload.FindString("originTabId");
  const auto* view_stamp = payload.FindString("originViewStamp");
  const auto* request_id = payload.FindString("requestId");
  const auto* sources = payload.FindList("sources");
  const auto* expected = payload.FindDict("expected");
  const bool keys = reference ? (payload.contains("expected")
      ? expected && Exact(payload, {"contextId", "sessionId", "requestId", "originSurfaceId", "originViewStamp", "sources", "expected"})
      : Exact(payload, {"contextId", "sessionId", "requestId", "originSurfaceId", "originViewStamp", "sources"})) : payload.contains("expected")
      ? expected && Exact(payload, {"contextId", "sessionId", "requestId",
          "originSurfaceId", "originTabId", "sources", "expected"})
      : Exact(payload, {"contextId", "sessionId", "requestId",
          "originSurfaceId", "originTabId", "sources"});
  if (!keys || !Identifier(surface_id) || (reference ? !view_stamp || !base::Uuid::ParseLowercase(*view_stamp).is_valid() : !Identifier(tab_id)) ||
      !Identifier(request_id) || !sources || sources->empty() ||
      sources->size() > kMaxSharedTabs) {
    std::move(reply).Run({}, "protocol-error");
    return;
  }
  auto origin_stamp = reference ? ReferenceOriginStamp(origin, *surface_id, session_id, *view_stamp)
      : LinkedReadOriginStamp(origin, *surface_id, *tab_id, session_id, !expected);
  if (!origin_stamp) {
    std::move(reply).Run({}, "scope-mismatch");
    return;
  }

  // Validate every document and revision in one browser UI sequence turn. Do
  // not republish a grant or notify observers while checking the batch.
  std::set<std::string> seen;
  base::ListValue grants;
  for (const auto& item : *sources) {
    const auto* source = item.GetIfDict();
    const auto* context_id = source ? source->FindString("contextId") : nullptr;
    const auto* document = source ? source->FindDict("document") : nullptr;
    const auto* target_id = document ? document->FindString("tabId") : nullptr;
    if (!source || !Exact(*source, {"contextId", "document"}) ||
        !Identifier(context_id) || !Identifier(target_id) ||
        !seen.insert(*target_id).second) {
      std::move(reply).Run({}, "protocol-error");
      return;
    }
    auto target = contexts_.find(*context_id);
    if (target == contexts_.end() || (!reference && target->second.get() == &origin) ||
        !target->second->window || target->second->window->IsDeleteScheduled() ||
        target->second->window->GetProfile() != profile_ ||
        target->second->window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
      std::move(reply).Run({}, "scope-mismatch");
      return;
    }
    const auto grant = target->second->grants.find(session_id);
    if (grant == target->second->grants.end() ||
        !grant->second.pins.contains(*target_id)) {
      std::move(reply).Run({}, "not-shared");
      return;
    }
    std::string reason;
    auto current = TabDocument(*target->second, *target_id, reason);
    if (!current || !SameDocument(current->value, *document)) {
      std::move(reply).Run({}, "stale-document");
      return;
    }
    const auto target_stamp = reference
        ? grant->second.ReferenceStamp(*target_id, target->second->tabs.at(*target_id)->linked_read_stamp)
        : target->second->tabs.at(*target_id)->linked_read_stamp;
    if (target_stamp.empty()) {
      std::move(reply).Run({}, "not-shared"); return;
    }
    grants.Append(base::DictValue().Set("contextId", *context_id)
        .Set("tabId", *target_id)
        .Set("documentId", *current->value.FindString("documentId"))
        .Set("url", *current->value.FindString("url"))
        .Set("targetStamp", target_stamp)
        .Set("revision", grant->second.revision));
  }
  auto proof = base::DictValue()
      .Set("originStamp", std::move(*origin_stamp))
      .Set("requestId", *request_id).Set("sessionId", session_id)
      .Set("grants", std::move(grants));
  if (reference) proof.Set("purpose", "conversation-reference");
  if (expected && *expected != proof) {
    std::move(reply).Run({}, "stale-document");
    return;
  }
  std::move(reply).Run(std::move(proof), {});
}

std::unique_ptr<AssistantBrowserBroker::Document>
AssistantBrowserBroker::LinkedActionTarget(
    WindowContext& origin, const LinkedAction& action, std::string& error) {
  const auto stamp = LinkedReadOriginStamp(origin, action.surface, action.origin_tab,
                                          action.session, false);
  const auto target = contexts_.find(action.target_context);
  if (!stamp || *stamp != action.origin_stamp || target == contexts_.end() ||
      !target->second->window || target->second->window->IsDeleteScheduled() ||
      target->second->window->GetProfile() != profile_ ||
      target->second->window.get() == origin.window.get() ||
      target->second->window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
    error = "stale-document";
    return nullptr;
  }
  const auto current_permission = action_permissions_.find(action.session);
  const int permission_revision = current_permission == action_permissions_.end()
      ? 0 : current_permission->second.revision;
  const auto grant = target->second->grants.find(action.session);
  if (permission_revision != action.permission_revision ||
      grant == target->second->grants.end() || grant->second.revision != action.revision ||
      !grant->second.pins.contains(action.target_tab)) {
    error = "not-shared";
    return nullptr;
  }
  auto document = TabDocument(*target->second, action.target_tab, error);
  const auto* shared = document ? AssistantTabData::FromWebContents(
      document->tab->GetContents()) : nullptr;
  if (!document || !SameDocument(document->value, action.document) ||
      target->second->tabs.at(action.target_tab)->linked_read_stamp != action.target_stamp ||
      !shared || !shared->shared().contains(action.session)) {
    error = "stale-document";
    return nullptr;
  }
  if (document->tab->IsVisible() || document->tab->IsActivated()) {
    error = "foreground-required";
    return nullptr;
  }
  return document;
}

void AssistantBrowserBroker::PrepareLinkedAction(
    WindowContext& origin, const std::string& id, const base::DictValue& payload,
    const std::string& session, AssistantNativeChannel::Reply reply) {
  const auto* surface = payload.FindString("surfaceId");
  const auto* origin_tab = payload.FindString("originTabId");
  const auto* origin_stamp = payload.FindString("originStamp");
  const auto* target_context = payload.FindString("targetContextId");
  const auto* target_stamp = payload.FindString("targetStamp");
  const auto* request = payload.FindString("requestId");
  const auto* document = payload.FindDict("document");
  const auto* target_tab = document ? document->FindString("tabId") : nullptr;
  const auto revision = payload.FindInt("revision");
  const auto permission = payload.FindInt("permissionRevision");
  if (!Exact(payload, {"contextId", "surfaceId", "originTabId", "originStamp",
                       "targetContextId", "targetStamp", "sessionId", "requestId",
                       "document", "revision", "permissionRevision"}) ||
      !Identifier(surface) || !Identifier(origin_tab) || !Identifier(origin_stamp) ||
      !Identifier(target_context) || !Identifier(target_stamp) ||
      !Identifier(request) || !Identifier(target_tab) || !revision || *revision < 0 ||
      !permission || *permission < 0) {
    std::move(reply).Run({}, "protocol-error");
    return;
  }
  auto action = LinkedAction{origin.id, *surface, *origin_tab, *origin_stamp,
                             *target_context, *target_tab, *target_stamp,
                             session, *request, id, base::Uuid::GenerateRandomV4().AsLowercaseString(),
                             *revision, *permission,
                             document->Clone()};
  std::string error;
  auto target = LinkedActionTarget(origin, action, error);
  if (!target) {
    std::move(reply).Run({}, error);
    return;
  }
  const auto preview = base::DictValue().Set("title", *target->value.FindString("title"))
      .Set("origin", url::Origin::Create(GURL(*target->value.FindString("url"))).Serialize());
  const auto challenge = action.challenge;
  origin.linked_preparation = std::move(action);
  std::move(reply).Run(base::DictValue().Set("challenge", challenge)
      .Set("preview", preview.Clone()), {});
}

void AssistantBrowserBroker::BeginLinkedAction(
    WindowContext& origin, const std::string& id, const base::DictValue& payload,
    const std::string& session, AssistantNativeChannel::Reply reply) {
  const auto* request = payload.FindString("requestId");
  const auto* challenge = payload.FindString("challenge");
  if (!Exact(payload, {"contextId", "sessionId", "requestId", "challenge"}) ||
      !Identifier(request) || !Identifier(challenge)) {
    std::move(reply).Run({}, "protocol-error");
    return;
  }
  if (!origin.linked_preparation || origin.linked_preparation->session != session ||
      origin.linked_preparation->request != *request ||
      origin.linked_preparation->challenge != *challenge) {
    std::move(reply).Run({}, "stale-document");
    return;
  }
  auto action = std::move(*origin.linked_preparation);
  origin.linked_preparation.reset();
  action.rpc = id;
  action.challenge.clear();
  std::string error;
  if (!LinkedActionTarget(origin, action, error)) {
    std::move(reply).Run({}, error);
    return;
  }
  const auto& target = *contexts_.at(action.target_context);
  const auto other = actions_.find(target.window_id);
  if (LinkedTargetInUse(action.target_tab) ||
      (other != actions_.end() && !other->second.runner->idle())) {
    std::move(reply).Run({}, "unavailable");
    return;
  }
  auto* owner = PrepareActionRunner(origin);
  if (!owner || !owner->runner->idle() ||
      owner->runner->StoppedFor(session, *request) ||
      !owner->runner->Begin(session, *request, action.permission_revision)) {
    std::move(reply).Run({}, "unavailable");
    return;
  }
  owner->linked = std::move(action);
  std::move(reply).Run(base::DictValue().Set("accepted", true), {});
}

void AssistantBrowserBroker::RunLinkedAction(
    WindowContext& origin, PhysicalActions& owner, const std::string& id,
    const base::DictValue& payload, const std::string& session,
    AssistantNativeChannel::Reply reply) {
  const auto& action = *owner.linked;
  const auto* document = payload.FindDict("document");
  const auto* query = payload.FindDict("query");
  const auto* operation = query ? query->FindString("operation") : nullptr;
  if (!Exact(payload, {"contextId", "sessionId", "requestId", "revision",
                       "permissionRevision", "document", "query"}) ||
      !Identifier(payload.FindString("requestId")) || !document || !operation) {
    std::move(reply).Run({}, "protocol-error");
    return;
  }
  if (action.retired || action.origin_context != origin.id || action.session != session ||
      *payload.FindString("requestId") != action.request ||
      !owner.runner->Owns(session, action.request) ||
      payload.FindInt("revision") != action.revision ||
      payload.FindInt("permissionRevision") != action.permission_revision ||
      !SameDocument(action.document, *document)) {
    std::move(reply).Run({}, "scope-mismatch");
    return;
  }
  if (*operation != "observe" && *operation != "fill") {
    std::move(reply).Run({}, "unsupported-page");
    return;
  }
  std::string error;
  auto target = LinkedActionTarget(origin, action, error);
  const auto runner = owner.runner;
  if (!target) {
    owner.linked->retired = true;
    runner->End();
    std::move(reply).Run({}, error);
    return;
  }
  runner->Run(id, *target->tab, std::move(target->value), *query,
              std::move(reply), /*background_value_control=*/true);
}

bool AssistantBrowserBroker::BrowserMutationPending(const WindowContext& context) const {
  const auto physical = actions_.find(context.window_id);
  if (physical != actions_.end() && physical->second.ui_showing) return true;
  for (const auto& [id, scope] : contexts_) {
    const auto owner = scope->workspace_control_owner.lock();
    if (scope->window_id == context.window_id && owner && RequestOwnerCurrent(*scope, *owner) &&
        owner->workspace_control_phase != "assistant") return true;
  }
  // End seals the request before the synchronous creation stack unwinds.
  // Its starting fence must still exclude another Source or View mutation.
  return std::ranges::any_of(context.navigations, [](const auto& row) {
    return row.second->starting || !row.second->rpc.empty();
  });
}
bool AssistantBrowserBroker::RequestOwnerCurrent(
    const WindowContext& context, const NavigationBinding& binding) const {
  const auto surface = surfaces_.find(binding.surface);
  const auto registered = context.navigations.find(binding.request);
  auto window = context.window;
  if (binding.ended || !profile_ || !profile_->IsRegularProfile() || !window ||
      window->IsDeleteScheduled() || window->GetProfile() != profile_ ||
      window->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      registered == context.navigations.end() || registered->second.get() != &binding ||
      surface == surfaces_.end() || surface->second->context_id != context.id ||
      !surface->second->confirmed || !surface->second->visible ||
      surface->second->linked_read_stamp != binding.surface_stamp) return false;
  const auto* view = std::get_if<NavigationBinding::ViewOwner>(&binding.request_owner);
  return !view || (view->stamp == surface->second->conversation_stamp &&
                   binding.session == context.conversation_session);
}

bool AssistantBrowserBroker::NavigationOwnerCurrent(
    const WindowContext& context, const NavigationBinding& binding,
    bool check_source_stamp) const {
  // Existing navigation/CU call sites require a real source anchor. A valid
  // conversation lease alone must never satisfy this operation gate.
  if (!binding.IsSourceBound() || !RequestOwnerCurrent(context, binding)) return false;
  const auto source = context.tabs.find(binding.Source().source_id);
  auto window = context.window;
  const auto* data = binding.Source().source_contents
      ? AssistantTabData::FromWebContents(binding.Source().source_contents.get()) : nullptr;
  return window &&
      !window->IsDeleteScheduled() && window->GetProfile() == profile_ &&
      window->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
      context.selection_stamp == binding.Source().selection_stamp && binding.Source().source &&
      binding.Source().source_contents && binding.Source().source->GetContents() == binding.Source().source_contents.get() &&
      binding.Source().source->GetProfile() == profile_ &&
      binding.Source().source->GetBrowserWindowInterface() == window.get() &&
      window->GetTabStripModel() &&
      window->GetTabStripModel()->GetIndexOfWebContents(binding.Source().source_contents.get()) >= 0 &&
      source != context.tabs.end() && source->second->tab.get() == binding.Source().source.get() &&
      (!check_source_stamp || source->second->linked_read_stamp == binding.Source().current_source_stamp) &&
      data && data->binding() == binding.session && binding.Source().expected_active &&
      window->GetActiveTabInterface() == binding.Source().expected_active.get();
}

base::DictValue AssistantBrowserBroker::NavigationResult(
    const WindowContext& context, const NavigationBinding& binding,
    const char* navigation, const char* presentation, const std::string& url) const {
  base::DictValue result;
  result.Set("operation", binding.operation);
  result.Set("dispatch", binding.dispatched ? "dispatched" : "not-dispatched");
  auto navigation_fact = base::DictValue().Set("status", navigation);
  if (std::string_view(navigation) == "committed" || std::string_view(navigation) == "download") navigation_fact.Set("url", url);
  result.Set("navigation", std::move(navigation_fact));
  result.Set("presentation", base::DictValue().Set("status", presentation));
  if (!binding.IsSourceBound()) {
    result.Set("version", 1); result.Set("selectionStamp", context.selection_stamp);
  }
  const auto row = context.tabs.find(binding.target_id);
  if (binding.dispatched && binding.target && binding.target_contents &&
      row != context.tabs.end() && row->second->tab.get() == binding.target.get() &&
      binding.target->GetContents() == binding.target_contents.get() &&
      binding.target->GetProfile() == profile_ &&
      binding.target->GetBrowserWindowInterface() == context.window.get() &&
      (binding.IsSourceBound() || WorkspaceTargetCurrent(context, binding, binding.target_id,
          binding.operation == "show" ? binding.workspace_target_stamp : std::string()))) {
    result.Set("targetId", binding.target_id);
    result.Set("targetStamp", row->second->linked_read_stamp);
    if (binding.created) result.Set("createdTabId", binding.target_id);
  }
  return result;
}

void AssistantBrowserBroker::EndNavigation(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding) {
  binding->ended = true;  // Seal before observer removal or callbacks can reenter.
  if (!binding->IsSourceBound()) {
    const auto owner = weak_factory_.GetWeakPtr();
    UpdateWorkspaceControl(context_id, binding);
    if (!owner) return;
    auto replies = TakeReadReplies([&](const ReadRequest& read) {
      return read.workspace && read.workspace->owner.lock() == binding;
    });
    const std::string rpc = binding->rpc;
    if (binding->operation != "action")
      FinishWorkspaceOperation(context_id, binding, rpc, binding->dispatched ? "unknown" : "not-requested");
    if (!owner) return;
    StopWorkspaceActor(context_id, binding);
    for (auto& reply : replies) std::move(reply).Run({}, "canceled");
    if (owner) owner->CheckWorkspaceScreenshot(context_id);
    return;
  }
  binding->close_plan.reset();
  auto handle = std::move(binding->handle);
  binding->pending_source_document = {}; binding->pending_source_url = GURL();
  binding->observer.reset();
  auto reply = std::move(binding->reply);
  binding->rpc.clear();
  auto actions = std::move(binding->continuing_actions);
  base::DictValue result;
  const auto context = contexts_.find(context_id);
  const bool context_exists = context != contexts_.end();
  if (reply && context != contexts_.end())
    result = NavigationResult(*context->second, *binding,
        binding->operation == "navigate" && binding->dispatched ? "unknown" : "not-requested",
        binding->dispatched ? "unknown" : "not-shown");
  CancelOwnedNavigation(std::move(handle));
  if (actions && actions->Owns(binding->session, binding->request))
    actions->End({}, false);  // End CU, never cancel the browser-owned load.
  if (reply) {
    // Retiring can run inside tab-strip, surface, or permission callbacks.
    // Deliver after those authority changes finish; never reenter their maps.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(std::move(reply), std::move(result),
                       context_exists ? std::string() : std::string("scope-mismatch")));
  }
}

void AssistantBrowserBroker::RetireNavigations(
    WindowContext& context,
    base::FunctionRef<bool(const NavigationBinding&)> matches) {
  const std::string id = context.id;
  std::vector<std::shared_ptr<NavigationBinding>> retired;
  for (const auto& [request, binding] : context.navigations)
    if (!binding->ended && matches(*binding)) {
      binding->ended = true;
      retired.push_back(binding);
    }
  // Local shared owners survive a synchronous response / Host reset.
  for (auto& binding : retired) EndNavigation(id, binding);
}

void AssistantBrowserBroker::HandleNavigationBind(
    WindowContext& context, const std::string& rpc, const base::DictValue& payload,
    AssistantNativeChannel::Reply reply) {
  const auto* surface_id = payload.FindString("surfaceId");
  const auto* session = payload.FindString("sessionId");
  const auto* request = payload.FindString("requestId");
  const auto* source_id = payload.FindString("sourceId");
  const auto* source_stamp = payload.FindString("sourceStamp");
  const auto* selection = payload.FindString("expectedSelectionStamp");
  const auto* purpose = payload.FindString("purpose");
  const auto* view_stamp = payload.FindString("viewStamp");
  const bool view_bound = purpose && *purpose == "conversation-view";
  const auto* current_source = payload.FindDict("currentSource");
  if (payload.contains("currentSource") && (!view_bound || !current_source ||
      !Exact(*current_source, {"sourceId", "sourceStamp", "expectedSelectionStamp"}) ||
      !Identifier(current_source->FindString("sourceId")) ||
      !Identifier(current_source->FindString("sourceStamp")) ||
      !Identifier(current_source->FindString("expectedSelectionStamp")))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  if (!(view_bound
          ? Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "purpose", "viewStamp"}, {"currentSource"}) &&
                view_stamp && base::Uuid::ParseLowercase(*view_stamp).is_valid()
          : Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "sourceId",
                            "sourceStamp", "expectedSelectionStamp"}) &&
                Identifier(source_id) && Identifier(source_stamp) && Identifier(selection)) ||
      !Identifier(surface_id) || !Identifier(session) || !Identifier(request) ||
      (purpose && !view_bound)) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const auto result_for = [](const NavigationBinding& binding) {
    auto result = base::DictValue().Set("token", binding.token);
    if (binding.IsSourceBound()) {
      result.Set("sourceId", binding.Source().source_id);
      result.Set("sourceStamp", binding.Source().source_stamp);
    } else {
      result.Set("purpose", "conversation-view");
      const auto& view = std::get<NavigationBinding::ViewOwner>(binding.request_owner);
      result.Set("viewStamp", view.stamp);
      if (!view.current_source_selector.empty()) result.Set("currentSource", view.current_source_fact.Clone());
    }
    return result;
  };
  auto old = context.navigations.find(*request);
  if (old != context.navigations.end()) {
    const auto binding = old->second;
    if (binding->ended) { std::move(reply).Run({}, "canceled"); return; }
    const bool same_owner = view_bound
        ? !binding->IsSourceBound() &&
              std::get<NavigationBinding::ViewOwner>(binding->request_owner).stamp == *view_stamp &&
              (current_source
                ? std::get<NavigationBinding::ViewOwner>(binding->request_owner).current_source_selector == *current_source
                : std::get<NavigationBinding::ViewOwner>(binding->request_owner).current_source_selector.empty()) &&
              RequestOwnerCurrent(context, *binding)
        : binding->IsSourceBound() && binding->Source().source_id == *source_id &&
              binding->Source().source_stamp == *source_stamp &&
              binding->Source().selection_stamp == *selection && NavigationOwnerCurrent(context, *binding);
    if (binding->surface != *surface_id || binding->session != *session || !same_owner) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    std::move(reply).Run(result_for(*binding), {});
    return;
  }
  const auto surface = surfaces_.find(*surface_id);
  const auto source = view_bound ? context.tabs.end() : context.tabs.find(*source_id);
  auto window = context.window;
  if (!profile_ || !profile_->IsRegularProfile() || !window || window->IsDeleteScheduled() ||
      window->GetProfile() != profile_ || window->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      surface == surfaces_.end() || surface->second->context_id != context.id ||
      !surface->second->confirmed || !surface->second->visible) {
    VLOG(1) << "Aegis navigation bind refused request=" << *request
            << " stage=surface";
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  if (view_bound && (context.conversation_session != *session ||
                     surface->second->conversation_stamp != *view_stamp)) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  // Source execution/read facts can precede navigation-bind. Do not mint a
  // different purpose for a RID already owned by those retained facts.
  const bool other_lease = std::ranges::any_of(contexts_, [&](const auto& entry) {
    if (entry.second.get() == &context) return false;
    const auto found = entry.second->navigations.find(*request);
    return found != entry.second->navigations.end() && found->second->session == *session &&
        (view_bound || !found->second->IsSourceBound());
  });
  const bool source_fact = view_bound && (
      std::ranges::any_of(actions_, [&](const auto& entry) {
        return entry.second.runner->Owns(*session, *request) ||
            (entry.second.linked && entry.second.linked->session == *session && entry.second.linked->request == *request);
      }) || std::ranges::any_of(contexts_, [&](const auto& entry) {
        const auto& other = *entry.second;
        return (other.linked_preparation && other.linked_preparation->session == *session && other.linked_preparation->request == *request) ||
            (other.screenshot_owner && other.screenshot_owner->session == *session && other.screenshot_owner->request == *request);
      }) || std::ranges::any_of(reads_, [&](const auto& entry) {
        return entry.second->session_id == *session && entry.second->request_id == *request;
      }));
  if (other_lease || source_fact) { std::move(reply).Run({}, "scope-mismatch"); return; }
  if (!view_bound && (context.selection_stamp != *selection || source == context.tabs.end() ||
      !source->second->tab || source->second->linked_read_stamp != *source_stamp ||
      source->second->tab.get() != window->GetActiveTabInterface() ||
      source->second->tab->GetProfile() != profile_ ||
      source->second->tab->GetBrowserWindowInterface() != window.get())) {
    VLOG(1) << "Aegis navigation bind refused request=" << *request
            << " stage=selection selectionMatches="
            << (context.selection_stamp == *selection)
            << " hasSource=" << (source != context.tabs.end())
            << " sourceStampMatches="
            << (source != context.tabs.end() &&
                source->second->linked_read_stamp == *source_stamp)
            << " activeTabMatches="
            << (source != context.tabs.end() && source->second->tab &&
                source->second->tab.get() == window->GetActiveTabInterface());
    std::move(reply).Run({}, "stale-document"); return;
  }
  auto* contents = view_bound ? nullptr : source->second->tab->GetContents();
  const auto* data = contents ? AssistantTabData::FromWebContents(contents) : nullptr;
  if (!view_bound && (!data || data->binding() != *session)) {
    VLOG(1) << "Aegis navigation bind refused request=" << *request
            << " stage=session";
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  // Terminal records are a bounded replay fence, not a second chat ledger.
  // Never evict a live lease. Tokens are random and are never reused.
  if (context.navigations.size() >= 128) {
    for (auto it = context.navigations.begin(); it != context.navigations.end();) {
      if (it->second->ended && !it->second->starting && it->second->end_replies.empty() &&
          !it->second->workspace_stop_pending &&
          (!it->second->workspace_actions || it->second->workspace_stop_confirmed))
        it = context.navigations.erase(it);
      else ++it;
    }
    if (context.navigations.size() >= 128) { std::move(reply).Run({}, "unavailable"); return; }
  }
  if (std::ranges::count_if(context.navigations, [](const auto& entry) {
        return !entry.second->ended;
      }) >= 64) { std::move(reply).Run({}, "unavailable"); return; }
  auto binding = std::make_shared<NavigationBinding>();
  binding->surface = *surface_id; binding->surface_stamp = surface->second->linked_read_stamp;
  binding->session = *session; binding->request = *request; binding->bind_rpc = rpc;
  binding->token = base::Uuid::GenerateRandomV4().AsLowercaseString();
  if (view_bound) {
    NavigationBinding::ViewOwner view(*view_stamp);
    if (current_source) {
      view.current_source_selector = current_source->Clone();
      view.current_source_fact.Set("status", "unavailable");
      view.current_source_fact.Set("reason", "stale-document");
      const auto& id = *current_source->FindString("sourceId");
      const auto row = context.tabs.find(id);
      auto* tab = row == context.tabs.end() ? nullptr : row->second->tab.get();
      auto* page = tab ? tab->GetContents() : nullptr;
      const auto* metadata = page ? AssistantTabData::FromWebContents(page) : nullptr;
      if (tab && page && metadata && tab == window->GetActiveTabInterface() &&
          tab->GetProfile() == profile_ && tab->GetBrowserWindowInterface() == window.get() &&
          context.selection_stamp == *current_source->FindString("expectedSelectionStamp") &&
          row->second->linked_read_stamp == *current_source->FindString("sourceStamp")) {
        const auto url = page->GetLastCommittedURL();
        const auto visible_url = page->GetVisibleURL();
        if (!metadata->workspace_owner().empty() && metadata->workspace_owner() != *session) {
          view.current_source_fact.Set("reason", "scope-mismatch");
        } else if (!visible_url.is_valid() || !visible_url.SchemeIsHTTPOrHTTPS() ||
                   visible_url.has_username() || visible_url.has_password() || visible_url.spec().size() > 4096) {
          view.current_source_fact.Set("reason", "unsupported-page");
        } else {
          auto info = WorkspacePageInfo(context, id);
          // The selected tab's checked identity is independent of readable
          // document authority. Keep HTTP loading/error metadata, but never
          // mint a CurrentSourceWitness or expose a document through it.
          auto identity = info.Clone();
          identity.Set("documentId", base::Value());
          view.current_source_fact.Set("page", std::move(identity));
          if (page->GetController().GetPendingEntry() || !page->GetPrimaryMainFrame()->IsDOMContentLoaded()) {
            view.current_source_fact.Set("reason", "page-loading");
          } else if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS() || url.has_username() || url.has_password() ||
                     !info.FindString("documentId")) {
            view.current_source_fact.Set("reason", "unsupported-page");
          } else {
            view.current_source = NavigationBinding::CurrentSourceWitness{id,
                row->second->linked_read_stamp, tab->GetWeakPtr(), page->GetWeakPtr(),
                page->GetPrimaryMainFrame()->GetWeakDocumentPtr()};
            view.current_source_fact = base::DictValue().Set("status", "ready")
                .Set("page", std::move(info));
          }
        }
      }
    }
    binding->request_owner = std::move(view);
  }
  else {
    binding->Source().source_id = *source_id; binding->Source().source_stamp = *source_stamp;
    binding->Source().current_source_stamp = *source_stamp; binding->Source().selection_stamp = *selection;
    binding->Source().source = source->second->tab; binding->Source().expected_active = binding->Source().source;
    binding->Source().source_contents = contents->GetWeakPtr();
  }
  context.navigations.emplace(*request, binding);
  std::move(reply).Run(result_for(*binding), {});
}

bool AssistantBrowserBroker::SelectNavigationTarget(
    WindowContext& context, const std::shared_ptr<NavigationBinding>& binding,
    tabs::TabInterface& target) {
  auto window = context.window;
  auto* model = window ? window->GetTabStripModel() : nullptr;
  const auto tab = target.GetWeakPtr();
  if (!model || !NavigationOwnerCurrent(context, *binding, false) || !tab ||
      tab->GetProfile() != profile_ || tab->GetBrowserWindowInterface() != window.get()) return false;
  const int index = model->GetIndexOfWebContents(tab->GetContents());
  if (index < 0) return false;
  const std::string id = context.id;
  context.selecting_navigation = binding->token;
  context.selecting_from = binding->Source().expected_active;
  context.selecting_to = tab;
  auto owner = weak_factory_.GetWeakPtr();
  model->ActivateTabAt(index);
  if (!owner) return false;
  auto found = contexts_.find(id);
  if (found == contexts_.end()) return false;
  auto& current = *found->second;
  if (current.selecting_navigation == binding->token) {
    current.selecting_navigation.clear(); current.selecting_from.reset(); current.selecting_to.reset();
  }
  return !binding->ended && window && tab && window->GetActiveTabInterface() == tab.get() &&
      NavigationOwnerCurrent(current, *binding, false);
}

void AssistantBrowserBroker::FinishNavigation(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding,
    const std::string& rpc, bool committed, bool error, bool download, const std::string& url) {
  if (!binding->IsSourceBound()) {
    FinishWorkspaceNavigation(context_id, binding, rpc, committed, error, download, url); return;
  }
  auto found = contexts_.find(context_id);
  if (found == contexts_.end() || binding->rpc != rpc || !binding->reply) return;
  auto& context = *found->second;
  const bool source_target = binding->target.get() == binding->Source().source.get();
  const auto row = context.tabs.find(binding->target_id);
  auto* contents = binding->target_contents.get();
  const auto* entry = contents ? contents->GetController().GetLastCommittedEntry() : nullptr;
  const bool exact_target = binding->target && contents && row != context.tabs.end() &&
      row->second->tab.get() == binding->target.get() && binding->target->GetContents() == contents &&
      binding->target->GetProfile() == profile_ &&
      binding->target->GetBrowserWindowInterface() == context.window.get();
  const bool current = exact_target && NavigationOwnerCurrent(context, *binding, !source_target);
  const GURL final_url(url);
  const bool verified = current && committed && !error && final_url.is_valid() &&
      final_url.SchemeIsHTTPOrHTTPS() && !final_url.has_username() && !final_url.has_password() &&
      url.size() <= 4096 && entry && entry->GetUniqueID() == binding->committed_entry &&
      binding->committed_document.AsRenderFrameHostIfValid() == contents->GetPrimaryMainFrame() &&
      contents->GetLastCommittedURL() == final_url;
  // IsDownload belongs to the exact observed navigation. It only proves the
  // response was handed to DownloadManager; policy may still refuse the file.
  const bool download_handoff = current && source_target && download && !committed && !error &&
      final_url.is_valid() && url.size() <= 4096 && final_url.SchemeIsHTTPOrHTTPS() && !final_url.has_username() && !final_url.has_password() &&
      binding->pending_source_document.AsRenderFrameHostIfValid() == contents->GetPrimaryMainFrame() &&
      contents->GetLastCommittedURL() == binding->pending_source_url;
  if ((verified || download_handoff) && source_target) binding->Source().current_source_stamp = row->second->linked_read_stamp;
  auto result = NavigationResult(context, *binding,
      verified ? "committed" : download_handoff ? "download" : current && error ? "error" : "unknown",
      download_handoff ? "not-shown" : current && context.window->GetActiveTabInterface() == binding->target.get() ? "shown" : "unknown",
      verified || download_handoff ? url : std::string());
  auto actions = std::move(binding->continuing_actions);
  if (actions && verified && source_target && context.actions == actions) {
    const auto permission = action_permissions_.find(binding->session);
    std::string reason;
    const auto document = TabDocument(context, binding->Source().source_id, reason);
    if (permission != action_permissions_.end() && permission->second.allowed &&
        permission->second.revision == binding->continuing_permission && document) {
      if (auto proof = actions->CompleteBrowserNavigation(
              binding->session, binding->request, document->value)) {
        result.Set("cuContinuation", std::move(*proof));
        actions.reset();  // Fresh pins/observation must consume the handoff.
      }
    }
  }
  auto reply = std::move(binding->reply);
  binding->rpc.clear(); binding->handle.reset(); binding->observer.reset();
  binding->pending_source_document = {}; binding->pending_source_url = GURL();
  if (!current || (!verified && !error && !download_handoff)) binding->ended = true;
  // Preserve the independently verified receipt before retiring old CU.
  if (actions && actions->Owns(binding->session, binding->request))
    actions->End({}, false);
  std::move(reply).Run(std::move(result), {});
}

void AssistantBrowserBroker::HandleTabCommand(
    WindowContext& context, const base::DictValue& payload,
    AssistantNativeChannel::Reply reply) {
  const auto* session = payload.FindString("sessionId");
  const auto* request = payload.FindString("requestId");
  const auto* surface = payload.FindString("surfaceId");
  const auto* token = payload.FindString("token");
  const auto* operation = payload.FindString("operation");
  if (!Identifier(session) || !Identifier(request) || !Identifier(surface) ||
      !Identifier(token) || !operation) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  // Only this distinct close route accepts a conversation lease. Never
  // reinterpret a view as permission to use source-bound commands.
  const bool workspace_close = IsWorkspaceClose(payload);
  const auto current = [&](const NavigationBinding& owner) {
    if (!workspace_close) return NavigationOwnerCurrent(context, owner);
    return !owner.IsSourceBound() && RequestOwnerCurrent(context, owner) &&
        owner.workspace_control_phase == "assistant" && !owner.workspace_control_paused &&
        !owner.workspace_stop_pending;
  };
  const auto lease = context.navigations.find(*request);
  if (lease == context.navigations.end() || lease->second->session != *session ||
      lease->second->surface != *surface || lease->second->token != *token ||
      !lease->second->rpc.empty() || !current(*lease->second)) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  const auto binding = lease->second;
  const auto base_keys = std::initializer_list<std::string_view>{
      "contextId", "surfaceId", "sessionId", "requestId", "token", "operation"};
  const auto exact_operation = [&](std::initializer_list<std::string_view> extra) {
    if (payload.size() != base_keys.size() + extra.size()) return false;
    return std::ranges::all_of(base_keys, [&](auto key) {return payload.contains(key);}) &&
        std::ranges::all_of(extra, [&](auto key) {return payload.contains(key);});
  };
  std::string close_reason = "scope-mismatch";
  const auto target = [&](const std::string& id, const std::string& stamp, bool closing)
      -> tabs::TabInterface* {
    close_reason = "scope-mismatch";
    const auto tracked = context.tabs.find(id);
    if (tracked == context.tabs.end() || tracked->second->linked_read_stamp != stamp ||
        !tracked->second->tab || !tracked->second->tab->GetContents()) return nullptr;
    auto* tab = tracked->second->tab.get();
    auto* contents = tab->GetContents();
    const auto* data = AssistantTabData::FromWebContents(contents);
    const auto grant = context.grants.find(*session);
    const auto& url = contents->GetLastCommittedURL();
    if (workspace_close) {
      if (!closing || !OwnedWorkspacePage(context, *session, id, stamp) ||
          contents->GetController().GetPendingEntry() || !url.SchemeIsHTTPOrHTTPS() ||
          url.has_username() || url.has_password()) return nullptr;
    } else if (tab->GetProfile() != profile_ || tab->GetBrowserWindowInterface() != context.window.get() ||
        !data || !data->shared().contains(*session) || grant == context.grants.end() ||
        !grant->second.pins.contains(id) || !url.SchemeIsHTTPOrHTTPS() || url.has_username() || url.has_password()) return nullptr;
    if (!closing) return tab;
    const auto& creation = data->creation();
    auto* model = context.window->GetTabStripModel();
    const int index = model->GetIndexOfWebContents(contents);
    auto* actors = actor::ActorKeyedService::Get(profile_);
    if (model->count() < 2) {close_reason = "tab-close-last-page"; return nullptr;}
    if (data->binding() != *session || creation.kind != "assistant-task" || creation.user_initiated != false ||
        index < 0 || model->IsTabPinned(index)) {close_reason = "tab-close-protected"; return nullptr;}
    if (actors && actors->GetTaskFromTab(*tab)) {close_reason = "unavailable"; return nullptr;}
    return tab;
  };
  if (*operation == "download-status") {
    const auto* guid = payload.FindString("guid");
    if (!exact_operation({"guid"}) || !Identifier(guid)) {std::move(reply).Run({}, "protocol-error"); return;}
    ReplyDownloadStatus(context, *session, *guid, std::move(reply)); return;
  }
  // Closing changes the Actor's tab set. Passive DownloadManager IO does not
  // send physical input and does not retire an otherwise valid CU task.
  const auto physical = actions_.find(context.window_id);
  if (*operation == "prepare-close" || *operation == "prepare-workspace-close") {
    if (physical != actions_.end() && !physical->second.runner->idle()) {std::move(reply).Run({}, "unavailable"); return;}
    const auto* call = payload.FindString("callId");
    const auto* list = payload.FindList("targets");
    if (!exact_operation({"targets", "callId"}) || !Identifier(call) || !list || list->empty() || list->size() > kMaxSharedTabs || binding->close_plan) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    NavigationBinding::ClosePlan plan;
    plan.challenge = base::Uuid::GenerateRandomV4().AsLowercaseString(); plan.call = *call;
    base::ListValue targets, previews; std::set<std::string> ids;
    for (const auto& row : *list) {
      const auto* entry = row.GetIfDict();
      const auto* id = entry ? entry->FindString("sourceId") : nullptr;
      const auto* stamp = entry ? entry->FindString("stamp") : nullptr;
      if (!entry || !Exact(*entry, {"sourceId", "stamp"}) || !Identifier(id) || !Identifier(stamp) || !ids.insert(*id).second) {
        std::move(reply).Run({}, "protocol-error"); return;
      }
      auto* tab = target(*id, *stamp, true);
      if (!tab) {std::move(reply).Run({}, close_reason); return;}
      auto title = tab->GetContents()->GetTitle().substr(0, 512);
      if (!title.empty() && title.back() >= 0xd800 && title.back() <= 0xdbff) title.pop_back();
      plan.targets.emplace_back(*id, *stamp);
      targets.Append(base::DictValue().Set("sourceId", *id).Set("stamp", *stamp));
      previews.Append(base::DictValue().Set("title", base::UTF16ToUTF8(title))
          .Set("origin", url::Origin::Create(tab->GetContents()->GetLastCommittedURL()).Serialize()));
    }
    if (workspace_close) {
      if (static_cast<size_t>(context.window->GetTabStripModel()->count()) <= ids.size()) {
        std::move(reply).Run({}, "tab-close-last-page"); return;
      }
    } else {
      // Switching to an exact retained page is part of this approved close,
      // never permission to activate an unrelated conversation or create a tab.
      for (const auto& [id, row] : context.tabs) {
        if (ids.contains(id)) continue;
        auto* tab = target(id, row->linked_read_stamp, false);
        const auto* data = tab ? AssistantTabData::FromWebContents(tab->GetContents()) : nullptr;
        if (data && data->binding() == *session) {plan.survivor = {id, row->linked_read_stamp}; break;}
      }
      if (plan.survivor.first.empty()) {std::move(reply).Run({}, "tab-close-no-survivor"); return;}
    }
    auto result = base::DictValue().Set("challenge", plan.challenge).Set("targets", std::move(targets))
        .Set("preview", base::DictValue().Set("tabs", std::move(previews)));
    binding->close_plan = std::move(plan); std::move(reply).Run(std::move(result), {}); return;
  }
  if (workspace_close || *operation == "close" || *operation == "discard-close") {
    const auto* challenge = payload.FindString("challenge");
    const auto* call = payload.FindString("callId");
    if (!exact_operation({"challenge", "callId"}) || !Identifier(challenge) || !Identifier(call) || !binding->close_plan ||
        binding->close_plan->challenge != *challenge || binding->close_plan->call != *call) {
      std::move(reply).Run({}, "tab-close-expired"); return;
    }
    const auto plan = std::move(*binding->close_plan); binding->close_plan.reset();
    if (*operation == "discard-close" || *operation == "discard-workspace-close") {std::move(reply).Run(base::DictValue().Set("discarded", true), {}); return;}
    if (physical != actions_.end() && !physical->second.runner->idle()) {std::move(reply).Run({}, "unavailable"); return;}
    for (const auto& [id, stamp] : plan.targets) {
      if (!target(id, stamp, true)) {std::move(reply).Run({}, "tab-close-expired"); return;}
    }
    if (workspace_close) {
      if (static_cast<size_t>(context.window->GetTabStripModel()->count()) <= plan.targets.size()) {
        std::move(reply).Run({}, "tab-close-last-page"); return;
      }
    } else {
      const auto survivor = [&]() -> tabs::TabInterface* {
        auto* tab = target(plan.survivor.first, plan.survivor.second, false);
        const auto* data = tab ? AssistantTabData::FromWebContents(tab->GetContents()) : nullptr;
        return data && data->binding() == *session ? tab : nullptr;
      };
      auto* retained = survivor();
      if (!retained) {std::move(reply).Run({}, "tab-close-expired"); return;}
      const auto selection_owner = weak_factory_.GetWeakPtr();
      if (!SelectNavigationTarget(context, binding, *retained)) {std::move(reply).Run({}, "tab-close-expired"); return;}
      if (!selection_owner || !context.window || context.window->IsDeleteScheduled() || !survivor() ||
          !NavigationOwnerCurrent(context, *binding)) {std::move(reply).Run({}, "tab-close-expired"); return;}
      for (const auto& [id, stamp] : plan.targets) {
        if (!target(id, stamp, true)) {std::move(reply).Run({}, "tab-close-expired"); return;}
      }
    }
    base::ListValue results; const auto weak = weak_factory_.GetWeakPtr();
    const auto window = context.window; const auto context_id = context.id;
    std::vector<size_t> order;
    for (size_t i = 0; i < plan.targets.size(); ++i) order.push_back(i);
    // Closing the request's original source retires this lease, even after
    // another tab was activated. Perform that exact target last; retain the
    // caller's original order in the receipt.
    if (!workspace_close) std::stable_sort(order.begin(), order.end(), [&](size_t a, size_t b) {
      return (plan.targets[a].first == binding->Source().source_id) < (plan.targets[b].first == binding->Source().source_id);
    });
    std::vector<std::string> outcomes(plan.targets.size(), "not-closed");
    bool continuing = true;
    for (const auto index : order) {
      const auto& [id, stamp] = plan.targets[index];
      const char* outcome = "not-closed";
      const auto live = weak ? weak->contexts_.find(context_id) : decltype(contexts_.find(context_id)){};
      if (continuing && weak && live != weak->contexts_.end() && live->second.get() == &context && window &&
          !window->IsDeleteScheduled() && current(*binding)) {
        auto* tab = target(id, stamp, true);
        if (tab) {
          auto closing = tab->GetContents()->GetWeakPtr();
          // Chrome owns beforeunload, including a possible user decision. A
          // registered lifecycle handler alone does not imply a dialog. Seal
          // the source's old mutation lease before dispatch, even if the
          // renderer later cancels closing; a new request must bind afresh.
          if (!workspace_close && id == binding->Source().source_id) binding->ended = true;
          window->GetTabStripModel()->CloseWebContents(closing.get(), TabCloseTypes::CLOSE_CREATE_HISTORICAL_TAB);
          outcome = !closing ? "closed" : "close-requested";
        }
      }
      outcomes[index] = outcome;
      continuing &= std::string_view(outcome) == "closed" || std::string_view(outcome) == "close-requested";
    }
    for (size_t i = 0; i < plan.targets.size(); ++i)
      results.Append(base::DictValue().Set("sourceId", plan.targets[i].first).Set("status", outcomes[i]));
    std::move(reply).Run(base::DictValue().Set("kind", "aegis-browser-tabs").Set("operation", "close").Set("results", std::move(results)), {}); return;
  }
  if (*operation == "download") {
    const auto* id = payload.FindString("sourceId"); const auto* stamp = payload.FindString("stamp");
    const auto* url = payload.FindString("url");
    if (!(url ? exact_operation({"sourceId", "stamp", "url"}) : exact_operation({"sourceId", "stamp"})) || !Identifier(id) || !Identifier(stamp) || binding->close_plan) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    auto* tab = target(*id, *stamp, false);
    if (!tab) {std::move(reply).Run({}, "not-shared"); return;}
    StartResourceDownload(context, *session, *id, *tab->GetContents(), url, std::move(reply)); return;
  }
  std::move(reply).Run({}, "protocol-error");
}

// Callers own role-specific authorization. This helper only initiates browser
// IO and records the actual DownloadItem; it never navigates or retires Actor.
void AssistantBrowserBroker::StartResourceDownload(
    WindowContext& context, const std::string& session, const std::string& tab_id,
    content::WebContents& contents, const std::string* url,
    AssistantNativeChannel::Reply reply) {
    const auto& source = contents.GetLastCommittedURL();
    if (!source.is_valid() || !source.SchemeIsHTTPOrHTTPS() || source.has_username() || source.has_password()) {
      std::move(reply).Run({}, "unsupported-page"); return;
    }
    if (contents.HasUncommittedNavigationInPrimaryMainFrame() ||
        contents.GetVisibleURL() != contents.GetLastCommittedURL()) {
      std::move(reply).Run({}, "page-loading"); return;
    }
    auto* frame = contents.GetPrimaryMainFrame();
    if (!frame || !frame->IsRenderFrameLive()) {std::move(reply).Run({}, "unsupported-page"); return;}
    const GURL destination(url ? *url : contents.GetLastCommittedURL().spec());
    if (!destination.is_valid() || !destination.SchemeIsHTTPOrHTTPS() || destination.has_username() || destination.has_password() ||
        destination.spec().size() > 4096 || (url && (url->size() > 4096 || std::ranges::any_of(*url, [](unsigned char ch) {return ch <= 0x1f || ch == 0x7f;})))) {
      std::move(reply).Run({}, "invalid-target"); return;
    }
    constexpr net::NetworkTrafficAnnotationTag annotation = net::DefineNetworkTrafficAnnotation("aegis_assistant_tab_download", R"(
      semantics { sender: "Aegis browser assistant" description: "Downloads a resource from a user-shared tab or assistant-owned work tab when requested through the assistant."
        trigger: "The assistant invokes download for an authorized browser tab." data: "The resource URL and normal browser request context." destination: WEBSITE }
      policy { cookies_allowed: YES cookies_store: "user" setting: "Controlled through assistant tab scope, user control and browser download settings."
        chrome_policy { DownloadRestrictions { DownloadRestrictions: 3 } } }
    )");
    auto params = frame->CreateDownloadUrlParameters(destination, annotation);
    params->set_do_not_prompt_for_login(true);
    params->set_callback(base::BindOnce([](std::string sid, std::string wid, std::string source_id,
        AssistantNativeChannel::Reply done, download::DownloadItem* item, download::DownloadInterruptReason reason) {
      if (!item) {
        std::move(done).Run(base::DictValue().Set("kind", "aegis-browser-download").Set("sourceId", source_id)
            .Set("status", "not-started").Set("interruptCode", static_cast<int>(reason)), {}); return;
      }
      item->SetUserData(&kAssistantDownloadOwnerKey, std::make_unique<AssistantDownloadOwner>(std::move(sid), std::move(wid), source_id));
      std::move(done).Run(DownloadReceipt(*item, source_id), {});
    }, session, context.window_id, tab_id, std::move(reply)));
    profile_->GetDownloadManager()->DownloadUrl(std::move(params)); return;
}

void AssistantBrowserBroker::HandleDownloadStatus(
    WindowContext& context, const base::DictValue& payload,
    AssistantNativeChannel::Reply reply) {
  const auto* session = payload.FindString("sessionId");
  const auto* request = payload.FindString("requestId");
  const auto* surface_id = payload.FindString("surfaceId");
  const auto* guid = payload.FindString("guid");
  if (!Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "guid"}) ||
      !Identifier(session) || !Identifier(request) || !Identifier(surface_id) || !Identifier(guid)) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const auto surface = surfaces_.find(*surface_id);
  const auto lease = context.navigations.find(*request);
  auto window = context.window;
  auto* active = window ? window->GetActiveTabInterface() : nullptr;
  const auto* data = active && active->GetContents()
      ? AssistantTabData::FromWebContents(active->GetContents()) : nullptr;
  // File IO outlives its original page. This query grants no page access and
  // accepts an ended navigation record, but never another surface, selection
  // epoch, conversation, Profile or window. Host also retires the request's
  // information lifetime on Stop/turn end before awaiting any RPC.
  if (!profile_ || !profile_->IsRegularProfile() || !window || window->IsDeleteScheduled() ||
      window->GetProfile() != profile_ || window->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      !active || active->GetProfile() != profile_ || active->GetBrowserWindowInterface() != window.get() ||
      !data || data->binding() != *session || surface == surfaces_.end() ||
      surface->second->context_id != context.id || !surface->second->confirmed || !surface->second->visible ||
      lease == context.navigations.end() || lease->second->session != *session || lease->second->surface != *surface_id ||
      !lease->second->IsSourceBound() ||
      lease->second->surface_stamp != surface->second->linked_read_stamp ||
      lease->second->Source().selection_stamp != context.selection_stamp) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  ReplyDownloadStatus(context, *session, *guid, std::move(reply));
}

void AssistantBrowserBroker::ReplyDownloadStatus(
    WindowContext& context, const std::string& session, const std::string& guid,
    AssistantNativeChannel::Reply reply) {
  auto* item = profile_->GetDownloadManager()->GetDownloadByGuid(guid);
  const auto* owner = item ? static_cast<const AssistantDownloadOwner*>(item->GetUserData(&kAssistantDownloadOwnerKey)) : nullptr;
  if (!owner || owner->session != session || owner->window != context.window_id) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  std::move(reply).Run(DownloadReceipt(*item, owner->tab), {});
}

void AssistantBrowserBroker::HandleNavigation(
    WindowContext& context, const std::string& rpc, const base::DictValue& payload,
    bool ending, AssistantNativeChannel::Reply reply) {
  const auto* surface = payload.FindString("surfaceId");
  const auto* session = payload.FindString("sessionId");
  const auto* request = payload.FindString("requestId");
  const auto* token = payload.FindString("token");
  const auto* operation = payload.FindString("operation");
  const auto* expected_control_epoch = payload.FindString("expectedControlEpoch");
  if (!Identifier(surface) || !Identifier(session) || !Identifier(request) || !Identifier(token) ||
      (payload.contains("expectedControlEpoch") && (!ending || !Identifier(expected_control_epoch))) ||
      (ending ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token"}, {"expectedControlEpoch"})
              : !operation || (*operation != "navigate" && *operation != "activate"))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const auto old = context.navigations.find(*request);
  if (old == context.navigations.end() || old->second->surface != *surface ||
      old->second->session != *session || old->second->token != *token) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  const auto binding = old->second;
  if (ending) {
    // Retire only the exact sampled state, including a settled human takeover.
    // Completion ends the browser task rather than waiting for Done forever;
    // the existing End still requires the real Actor stop ACK before replying.
    const bool settled_human = binding->workspace_control_phase == "human" &&
        binding->workspace_control_input_stopped && !binding->starting && binding->rpc.empty() &&
        !binding->workspace_takeover_navigation_pending && !binding->handle;
    if (expected_control_epoch && (binding->IsSourceBound() ||
        (!binding->ended && ((binding->workspace_control_phase != "assistant" && !settled_human) ||
                            binding->workspace_control_epoch != *expected_control_epoch)))) {
      std::move(reply).Run({}, "control-changed"); return;
    }
    if (!binding->IsSourceBound()) {
      if (binding->end_replies.contains(rpc) || binding->end_replies.size() >= kMaxPendingNavigationEnds) {
        std::move(reply).Run({}, "unavailable"); return;
      }
      // Queue first: no-task End and result callbacks may be synchronous.
      binding->end_replies.emplace(rpc, std::move(reply));
      EndNavigation(context.id, binding);
      return;
    }
    EndNavigation(context.id, binding);
    if (binding->starting) {
      if (binding->end_replies.contains(rpc) || binding->end_replies.size() >= kMaxPendingNavigationEnds) {
        std::move(reply).Run({}, "unavailable"); return;
      }
      binding->end_replies.emplace(rpc, std::move(reply));
      return;
    }
    std::move(reply).Run(base::DictValue().Set("ended", true), {}); return;
  }
  if (!binding->IsSourceBound()) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  const bool navigate = *operation == "navigate";
  const auto* source = payload.FindString("sourceId");
  const auto* target_id = payload.FindString("targetId");
  const auto* target_stamp = payload.FindString("targetStamp");
  const auto* url_text = payload.FindString("url");
  const auto* target_mode = payload.FindString("target");
  const auto created_only = payload.FindBool("createdOnly");
  if (navigate ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token",
                               "operation", "sourceId", "url", "target"}) ||
                     !Identifier(source) || !url_text || url_text->empty() || url_text->size() > 4096 ||
                     !target_mode || (*target_mode != "current" && *target_mode != "new")
               : !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token",
                               "operation", "targetId", "targetStamp", "createdOnly"}) ||
                     !Identifier(target_id) || !Identifier(target_stamp) || !created_only) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  GURL destination(navigate ? *url_text : std::string());
  if (navigate && (!destination.is_valid() || !destination.SchemeIsHTTPOrHTTPS() ||
      destination.has_username() || destination.has_password() || destination.spec().size() > 4096 ||
      std::ranges::any_of(*url_text, [](unsigned char ch) { return ch <= 0x1f || ch == 0x7f; }))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const auto deny = [&] {
    std::move(reply).Run(base::DictValue().Set("operation", *operation).Set("dispatch", "not-dispatched")
        .Set("navigation", base::DictValue().Set("status", "not-requested"))
        .Set("presentation", base::DictValue().Set("status", "not-shown")), {});
  };
  // A browser mutation may not overlap a physical Actor, even for this RID.
  // Reset/CloseContext keeps that owner beyond the old context's lifetime.
  const auto physical = actions_.find(context.window_id);
  const auto permission = action_permissions_.find(binding->session);
  const bool continue_cu = navigate && *target_mode == "current" &&
      binding->OwnsCurrentActions(*this, context);
  if (BrowserMutationPending(context) || !NavigationOwnerCurrent(context, *binding) ||
      (physical != actions_.end() && !physical->second.runner->idle() && !continue_cu) ||
      (navigate && *source != binding->Source().source_id)) { deny(); return; }
  base::WeakPtr<tabs::TabInterface> target;
  if (!navigate) {
    if (*created_only) {
      if (binding->created_activation_consumed) { deny(); return; }
      binding->created_activation_consumed = true;
    }
    const auto row = context.tabs.find(*target_id);
    target = row != context.tabs.end() ? row->second->tab : nullptr;
    const auto* data = target && target->GetContents()
        ? AssistantTabData::FromWebContents(target->GetContents()) : nullptr;
    const bool created = data && data->creation().kind == "assistant-task" &&
        data->creation().user_initiated == false &&
        data->creation().source_session_id == binding->session &&
        data->creation().source_request_id == binding->request &&
        data->creation().source_tab_id == binding->Source().source_id;
    const bool scoped = data && (target.get() == binding->Source().source.get() ||
        (data->binding() == binding->session && data->shared().contains(binding->session)) || created);
    if (!target || target->GetProfile() != profile_ ||
        target->GetBrowserWindowInterface() != context.window.get() ||
        row->second->linked_read_stamp != *target_stamp || !scoped ||
        (data && !data->binding().empty() && data->binding() != binding->session) ||
        (*created_only && (!created || !context.actions ||
                          !context.actions->StoppedFor(binding->session, binding->request)))) { deny(); return; }
  }
  binding->operation = *operation; binding->rpc = rpc;
  binding->dispatched = false; binding->created = false; binding->target.reset();
  binding->target_contents.reset(); binding->target_id.clear();
  binding->committed_document = {}; binding->committed_entry = 0;
  binding->committed_net_error = net::OK;
  binding->pending_source_document = {}; binding->pending_source_url = GURL();
  binding->candidate_navigation = 0; binding->navigation_id = 0;
  binding->reply = std::move(reply);
  const std::string context_id = context.id;
  auto owner = weak_factory_.GetWeakPtr();
  if (!navigate) {
    binding->target = target; binding->target_id = *target_id;
    binding->target_contents = target->GetContents()->GetWeakPtr();
    binding->dispatched = true;
    const bool shown = SelectNavigationTarget(context, binding, *target);
    if (!owner || !binding->reply) return;
    auto current = contexts_.find(context_id);
    if (current == contexts_.end()) return;
    auto result = NavigationResult(*current->second, *binding, "not-requested", shown ? "shown" : "unknown");
    auto done = std::move(binding->reply); binding->rpc.clear();
    if (!shown) binding->ended = true;
    std::move(done).Run(std::move(result), {}); return;
  }
  // One deadline covers input ACK, synchronous creation and network commit.
  binding->deadline = base::TimeTicks::Now() + base::Seconds(8);
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(FROM_HERE,
      base::BindOnce([](base::WeakPtr<AssistantBrowserBroker> owner, std::string id,
                        std::shared_ptr<NavigationBinding> binding, std::string rpc) {
        if (owner && binding->rpc == rpc && binding->reply)
          owner->EndNavigation(id, binding);
      }, owner, context_id, binding, rpc), base::Seconds(8));
  if (continue_cu) {
    binding->continuing_actions = physical->second.runner;
    binding->continuing_permission = permission->second.revision;
    if (!binding->continuing_actions->PrepareBrowserNavigation(
        binding->session, binding->request, binding->continuing_permission,
        *binding->Source().source, destination,
        base::BindOnce(&AssistantBrowserBroker::StartBrowserNavigation, owner,
                       context_id, binding, rpc, destination.spec(), false))) {
      binding->continuing_actions.reset();
      auto done = std::move(binding->reply); binding->rpc.clear();
      std::move(done).Run(NavigationResult(context, *binding, "not-requested", "not-shown"), {});
    }
    return;
  }
  StartBrowserNavigation(context_id, binding, rpc, destination.spec(), *target_mode == "new");
}
void AssistantBrowserBroker::StartBrowserNavigation(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding,
    const std::string& rpc, const std::string& url, bool create) {
  auto found = contexts_.find(context_id);
  if (found == contexts_.end() || binding->rpc != rpc || !binding->reply) return;
  auto& context = *found->second;
  const auto physical = actions_.find(context.window_id);
  const auto permission = action_permissions_.find(binding->session);
  const bool ready = binding->continuing_actions &&
      context.actions == binding->continuing_actions &&
      physical != actions_.end() && !physical->second.linked &&
      physical->second.runner == binding->continuing_actions &&
      permission != action_permissions_.end() && permission->second.allowed &&
      permission->second.revision == binding->continuing_permission &&
      binding->continuing_actions->BrowserNavigationReady(binding->session, binding->request);
  if (base::TimeTicks::Now() >= binding->deadline ||
      !NavigationOwnerCurrent(context, *binding) ||
      (physical != actions_.end() && !physical->second.runner->idle() && !ready) ||
      (binding->continuing_actions && !ready)) {
    EndNavigation(context_id, binding); return;
  }
  const GURL destination(url);
  auto owner = weak_factory_.GetWeakPtr();
  base::WeakPtr<tabs::TabInterface> target;
  if (create) {
    size_t created = 0;
    for (const auto& [id, row] : context.tabs) {
      const auto* data = row->tab ? AssistantTabData::FromWebContents(row->tab->GetContents()) : nullptr;
      if (data && data->creation().kind == "assistant-task" &&
          data->creation().source_session_id == binding->session &&
          data->creation().source_request_id == binding->request) ++created;
    }
    if (created >= kMaxSharedTabs - 1) {
      auto done = std::move(binding->reply); binding->rpc.clear();
      std::move(done).Run(NavigationResult(context, *binding, "not-requested", "not-shown"), {}); return;
    }
  }
  auto window = context.window;
  std::set<std::string> existing_tabs;
  for (int i = 0; i < window->GetTabStripModel()->count(); ++i)
    existing_tabs.insert(TabId(window->GetTabStripModel()->GetTabAtIndex(i)));
  NavigateParams params(window.get(), destination, ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
  params.source_contents = binding->Source().source_contents.get();
  params.disposition = create ? WindowOpenDisposition::kNewBackgroundTab : WindowOpenDisposition::kCurrentTab;
  params.window_action = NavigateParams::WindowAction::kNoAction;
  if (auto* source = binding->Source().source_contents->GetPrimaryMainFrame()) {
    binding->pending_source_document = source->GetWeakDocumentPtr();
    binding->pending_source_url = source->GetLastCommittedURL();
  }
  AssistantTabData::CreationScope creation_scope;
  binding->dispatched = true;  // The following Chromium call may reenter/end us.
  binding->starting = true; binding->creating = create;
  base::ScopedClosureRunner finish_start(base::BindOnce(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string context_id,
         std::shared_ptr<NavigationBinding> binding) {
        binding->FinishStarting(std::move(owner), std::move(context_id));
      }, owner, context_id, binding));
  auto handle = Navigate(&params);
  if (!owner || !window || window->IsDeleteScheduled() || !profile_ ||
      window->GetProfile() != profile_) {
    CancelOwnedNavigation(std::move(handle));
    if (owner) EndNavigation(context_id, binding);
    return;
  }
  auto current = contexts_.find(context_id);
  if (current == contexts_.end() || current->second->window.get() != window.get()) {
    CancelOwnedNavigation(std::move(handle)); return;
  }
  auto* model = window->GetTabStripModel();
  // Navigate may pump nested UI loops. Its raw output is only an address to
  // look up in the still-live original tab strip, never a lifetime guarantee.
  auto* actual_address = params.navigated_or_inserted_contents.get();
  const int index = actual_address && model ? model->GetIndexOfWebContents(actual_address) : -1;
  target = index >= 0 ? model->GetTabAtIndex(index)->GetWeakPtr() : nullptr;
  if (!target || target->GetProfile() != profile_ ||
      target->GetBrowserWindowInterface() != window.get()) {
    CancelOwnedNavigation(std::move(handle)); EndNavigation(context_id, binding); return;
  }
  auto actual = target->GetContents()->GetWeakPtr();
  binding->target = target; binding->target_id = TabId(target.get());
  binding->target_contents = actual;
  binding->created = create && actual.get() != binding->Source().source_contents.get() &&
      !existing_tabs.contains(binding->target_id);
  // Provenance records the actual creation even if its owner was canceled
  // synchronously. It never installs a shared document or old CU created map.
  if (binding->created) {
    auto* data = AssistantTabData::GetOrCreateForWebContents(actual.get());
    AssistantTabData::Creation fact;
    fact.kind = "assistant-task"; fact.user_initiated = false;
    fact.source_tab_id = binding->Source().source_id; fact.source_session_id = binding->session;
    fact.source_kind = "browser-navigation";
    fact.source_request_id = binding->request; data->SetCreation(std::move(fact));
    if (owner && actual && target && target->GetContents() == actual.get()) {
      data = AssistantTabData::GetOrCreateForWebContents(actual.get());
      if (data->binding().empty()) data->SetBinding(binding->session);
    }
  }
  if (binding->ended) CancelOwnedNavigation(std::move(handle));
  // Ownership/provenance is now determined; never wait for network or DOM.
  finish_start.RunAndReset();
  if (!owner) { CancelOwnedNavigation(std::move(handle)); return; }
  current = contexts_.find(context_id);
  if (current == contexts_.end()) { CancelOwnedNavigation(std::move(handle)); return; }
  auto& live = *current->second;
  if (binding->ended || !binding->reply || !target || !actual || !handle ||
      target->GetContents() != actual.get() || handle->GetWebContents() != actual.get() ||
      (!create && binding->candidate_navigation != 0 &&
       binding->candidate_navigation != handle->GetNavigationId()) ||
      !NavigationOwnerCurrent(live, *binding, create)) {
    CancelOwnedNavigation(std::move(handle));
    EndNavigation(context_id, binding); return;
  }
  // Our own cross-document start revoked the old read stamp before Navigate
  // returned. Adopt that rotation only after pairing its exact pending handle
  // and unchanged physical source; subsequent script checks still need the
  // complete current owner and must not reuse the old read authorization.
  auto* source_frame = binding->pending_source_document.AsRenderFrameHostIfValid();
  const auto source_row = live.tabs.find(binding->Source().source_id);
  if (!create && !binding->continuing_actions && binding->cu_navigation_id == 0 &&
      target.get() == binding->Source().source.get() && actual.get() == binding->Source().source_contents.get() &&
      source_row != live.tabs.end() && source_frame &&
      actual->GetPrimaryMainFrame() == source_frame && source_frame->IsActive() &&
      source_frame->IsRenderFrameLive() && !source_frame->IsErrorDocument() &&
      actual->GetLastCommittedURL() == binding->pending_source_url &&
      !handle->HasCommitted() && actual->GetController().GetPendingEntry() &&
      handle->GetNavigationEntry() == actual->GetController().GetPendingEntry())
    binding->Source().current_source_stamp = source_row->second->linked_read_stamp;
  binding->handle = handle;
  binding->navigation_id = handle->GetNavigationId();
  if (binding->continuing_actions &&
      !binding->continuing_actions->ConfirmBrowserNavigation(
          binding->session, binding->request, *handle)) {
    EndNavigation(context_id, binding); return;
  }
  binding->observer = std::make_unique<NavigationObserver>(actual.get(), owner, context_id, binding,
                                                          handle->GetNavigationId());
  if (!SelectNavigationTarget(live, binding, *target)) {
    EndNavigation(context_id, binding); return;
  }
}

bool AssistantBrowserBroker::WorkspaceTargetCurrent(
    const WindowContext& context, const NavigationBinding& binding,
    const std::string& tab_id, const std::string& stamp) const {
  if (binding.IsSourceBound() || !RequestOwnerCurrent(context, binding)) return false;
  return AssociatedWorkspacePage(context, binding.session, tab_id, stamp);
}
bool AssistantBrowserBroker::ClaimWorkspaceControl(
    WindowContext& context, const std::shared_ptr<NavigationBinding>& binding) {
  if (binding->IsSourceBound() || !RequestOwnerCurrent(context, *binding)) return false;
  for (const auto& [id, scope] : contexts_) {
    if (scope->window_id != context.window_id) continue;
    const auto current = scope->workspace_control_owner.lock();
    if (current && current != binding && RequestOwnerCurrent(*scope, *current)) return false;
  }
  if(context.workspace_control_owner.lock()!=binding)
    binding->workspace_control_epoch=base::Uuid::GenerateRandomV4().AsLowercaseString();
  context.workspace_control_owner = binding;
  const auto owner = weak_factory_.GetWeakPtr();
  const auto cid = context.id;
  UpdateWorkspaceControl(cid, binding);
  if (!owner) return false;
  const auto live = contexts_.find(cid);
  return live != contexts_.end() && live->second->workspace_control_owner.lock() == binding && RequestOwnerCurrent(*live->second, *binding);
}
void AssistantBrowserBroker::UpdateWorkspaceControl(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding) {
  const auto owner = weak_factory_.GetWeakPtr();
  const auto epoch = binding->workspace_control_epoch;
  const auto old_projections = binding->workspace_ui_epochs;
  std::map<std::string, base::WeakPtr<tabs::TabInterface>> targets;
  for (const auto& [id, projection] : old_projections) targets.emplace(id, projection.tab);
  {
    const auto found = contexts_.find(context_id);
    if (found == contexts_.end()) return;
    for (const auto& [id, tab] : found->second->tabs) targets.insert_or_assign(id, tab->tab);
  }
  using Control = actor::ui::AegisWorkspaceControl;
  for (const auto& [id, tab] : targets) {
    if (!owner || binding->workspace_control_epoch != epoch) return;
    if (!tab) {binding->workspace_ui_epochs.erase(id); continue;}
    auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab.get());
    if (!ui) continue;
    bool current = false;
    {
      const auto found = contexts_.find(context_id);
      if (found == contexts_.end()) return;
      const auto tracked = found->second->tabs.find(id);
      const auto previous = old_projections.find(id);
      const auto* data = AssistantTabData::FromWebContents(tab->GetContents());
      // Owning a retained page is not evidence that this request is using it.
      // Reuse this binding's real UI projection through handoff/tool waits.
      const bool projected = previous != old_projections.end() && previous->second.tab.get() == tab.get();
      const bool created_here = data && data->creation().source_kind == "browser-workspace" &&
          data->creation().source_session_id == binding->session &&
          data->creation().source_request_id == binding->request &&
          OwnedWorkspacePage(*found->second, binding->session, id);
      const bool acting = binding->workspace_action_tab == id && binding->workspace_actions &&
          binding->workspace_actions->Owns(binding->session, binding->request);
      const bool navigating = !binding->rpc.empty() &&
          (binding->operation == "open" || binding->operation == "navigate") &&
          binding->target_id == id && binding->target.get() == tab.get() &&
          binding->target_contents && binding->target_contents.get() == tab->GetContents();
      current = tracked != found->second->tabs.end() && tracked->second->tab.get() == tab.get() &&
          found->second->workspace_control_owner.lock() == binding && !binding->IsSourceBound() &&
          RequestOwnerCurrent(*found->second, *binding) && WorkspaceControlTargetCurrent(*found->second, *binding, id) &&
          (projected || created_here || acting || navigating);
    }
    // No context/map iterator survives Set...: original UI updates may create a
    // WebContents and synchronously close this surface/context/Broker.
    if (!current) {
      const auto previous = old_projections.find(id);
      binding->workspace_ui_epochs.erase(id);
      if (previous != old_projections.end() && ui->GetAegisWorkspaceControlEpoch() == previous->second.epoch)
        ui->SetAegisWorkspaceControl(std::nullopt);
      continue;
    }
    const auto phase = binding->workspace_control_phase == "human" ? Control::Phase::kHuman
        : binding->workspace_control_phase == "taking" ? Control::Phase::kTaking : Control::Phase::kAssistant;
    auto change = base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
           std::weak_ptr<NavigationBinding> lease, std::string tab_id,
           bool resume, const std::string& expected) {
          if (const auto binding = lease.lock(); owner && binding)
            owner->ChangeWorkspaceControl(cid, binding, tab_id, expected, resume);
        }, owner, context_id, std::weak_ptr<NavigationBinding>(binding), id);
    binding->workspace_ui_epochs.insert_or_assign(id, NavigationBinding::WorkspaceUiProjection{tab, epoch});
    ui->SetAegisWorkspaceControl(Control{phase, epoch, std::move(change)});
  }
}
void AssistantBrowserBroker::ChangeWorkspaceControl(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding,
    const std::string& tab_id, const std::string& epoch, bool resume) {
  const auto owner = weak_factory_.GetWeakPtr();
  const auto found = contexts_.find(context_id);
  if (found == contexts_.end() || found->second->workspace_control_owner.lock() != binding ||
      binding->workspace_control_epoch != epoch || !WorkspaceTargetCurrent(*found->second, *binding, tab_id) ||
      !WorkspaceControlTargetCurrent(*found->second, *binding, tab_id)) return;
  auto& context = *found->second;
  if (!context.tabs.at(tab_id)->tab->IsSelected()) return;
  if (resume) {
    if (binding->workspace_control_phase != "human" || !binding->workspace_control_input_stopped ||
        binding->starting || !binding->rpc.empty()) return;
    const auto runner = binding->workspace_actions;
    if (runner && runner->Owns(binding->session, binding->request) && !runner->ResumeWorkspace()) return;
    if (!owner || binding->ended) return;
    // A human navigation may have already retired the old physical task. Its
    // real stop ACK is required before an explicit Done permits fresh observe.
    if (runner && !runner->Owns(binding->session, binding->request) &&
        !runner->ResumeStoppedWorkspace(binding->session, binding->request)) return;
    binding->workspace_control_phase = "assistant";
    binding->workspace_control_paused = false;
    binding->workspace_control_epoch = base::Uuid::GenerateRandomV4().AsLowercaseString();
    UpdateWorkspaceControl(context_id, binding);
    return;
  }
  if (binding->workspace_control_phase != "assistant") return;
  // Seal every later input/Load boundary before Actor/UI callbacks can run.
  binding->first_reads.clear();
  if (binding->private_page) binding->private_page->Revoke();
  if (binding->playwright_input) binding->playwright_input->revoked = true;
  binding->playwright_watch.RunAndReset();
  binding->workspace_control_phase = "taking";
  binding->workspace_control_paused = true;
  binding->workspace_control_epoch = base::Uuid::GenerateRandomV4().AsLowercaseString();
  binding->workspace_control_input_stopped = false;
  binding->workspace_takeover_navigation_pending = !!binding->handle;
  UpdateWorkspaceControl(context_id, binding);
  if (!owner || binding->ended || binding->workspace_control_phase != "taking") return;
  const auto runner = binding->workspace_actions;
  auto acknowledged = base::BindOnce(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
         std::shared_ptr<NavigationBinding> binding, std::string epoch, bool stopped) {
        if (!owner || binding->ended || binding->workspace_control_epoch != epoch ||
            binding->workspace_control_phase != "taking") return;
        binding->workspace_control_input_stopped = stopped;
        owner->FinishWorkspaceTakeover(cid, binding);
      }, weak_factory_.GetWeakPtr(), context_id, binding, binding->workspace_control_epoch);
  if (runner && runner->Owns(binding->session, binding->request)) {
    runner->PauseWorkspace(std::move(acknowledged));
  } else {
    std::move(acknowledged).Run(!runner || (runner->idle() &&
        (binding->workspace_stop_confirmed || runner->StoppedFor(binding->session, binding->request))));
  }
  if (!owner || binding->ended || binding->workspace_control_phase != "taking") return;
  // No Actor is not evidence that a browser load has settled. Invalidate its
  // continuation first, then cancel its exact Native handle and settle RPC.
  if (!binding->rpc.empty() && binding->operation != "action") {
    if (binding->handle) {
      CancelOwnedNavigation(binding->handle);
      // NavigationObserver owns the real DidFinish/abort fact. A pending
      // commit cannot be cancelled and must finish before human ownership.
    } else if (!binding->starting) {
      FinishWorkspaceOperation(context_id, binding, binding->rpc,
          binding->dispatched ? "unknown" : "not-requested");
    }
  }
  if (owner) FinishWorkspaceTakeover(context_id, binding);
}
void AssistantBrowserBroker::FinishWorkspaceTakeover(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding) {
  const auto found = contexts_.find(context_id);
  if (found == contexts_.end() || found->second->workspace_control_owner.lock() != binding ||
      !RequestOwnerCurrent(*found->second, *binding) || binding->workspace_control_phase != "taking" ||
      !binding->workspace_control_input_stopped || binding->workspace_takeover_navigation_pending ||
      binding->starting || !binding->rpc.empty()) return;
  if(binding->playwright_input && !binding->playwright_input->Done()){
    if(base::TimeTicks::Now()>=binding->playwright_input->expires) return;
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(FROM_HERE,
        base::BindOnce(&AssistantBrowserBroker::FinishWorkspaceTakeover,weak_factory_.GetWeakPtr(),context_id,binding),base::Milliseconds(20));
    return;
  }
  binding->workspace_control_phase = "human";
  UpdateWorkspaceControl(context_id, binding);
}
void AssistantBrowserBroker::SealWorkspaceUserStop(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding) {
  binding->ended = true;
  auto replies = TakeReadReplies([&](const ReadRequest& read) {
    return read.workspace && read.workspace->owner.lock() == binding;
  });
  // Called before PageActions::Stop has entered its own stopping state. Seal
  // and detach reads now, but leave that stack before asking for its real ACK.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
      base::BindOnce([](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
          std::shared_ptr<NavigationBinding> binding) {
        if (owner) owner->EndNavigation(cid, binding);
      }, weak_factory_.GetWeakPtr(), context_id, binding));
  for (auto& reply : replies)
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(std::move(reply), base::DictValue(), std::string("canceled")));
}
bool AssistantBrowserBroker::WorkspaceActorCurrent(
    const WindowContext& context, const NavigationBinding& binding) const {
  const auto physical = actions_.find(context.window_id);
  return !binding.IsSourceBound() && RequestOwnerCurrent(context, binding) &&
      binding.workspace_actions && physical != actions_.end() &&
      physical->second.runner == binding.workspace_actions &&
      binding.workspace_actions->Owns(binding.session, binding.request) &&
      !binding.workspace_actions->UserStopRequested() &&
      WorkspaceControlTargetCurrent(context, binding, binding.workspace_action_tab);
}
void AssistantBrowserBroker::FlushWorkspaceEnds(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding) {
  if (binding->starting || binding->workspace_stop_pending || !binding->ended) return;
  const bool stopped = !binding->workspace_actions || binding->workspace_stop_confirmed;
  auto owner = weak_factory_.GetWeakPtr();
  while (!binding->end_replies.empty()) {
    auto next = binding->end_replies.begin();
    auto reply = std::move(next->second); binding->end_replies.erase(next);
    const auto context = contexts_.find(context_id);
    const bool registered = context != contexts_.end() &&
        context->second->navigations.contains(binding->request) &&
        context->second->navigations.at(binding->request) == binding;
    std::move(reply).Run(stopped && registered ? base::DictValue().Set("ended", true) : base::DictValue(),
        !registered ? "scope-mismatch" : stopped ? std::string() : "unavailable");
    if (!owner) return;
  }
}
void AssistantBrowserBroker::StopWorkspaceActor(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding,
    base::OnceCallback<void(bool)> stopped) {
  if(binding->playwright_input){
    if (binding->private_page) binding->private_page->Revoke();
    binding->playwright_input->revoked = true;
    binding->playwright_watch.RunAndReset();
    if(!binding->playwright_input->Done()){
      if(base::TimeTicks::Now()>=binding->playwright_input->expires){
        if(stopped)std::move(stopped).Run(false);
        return;
      }
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(FROM_HERE,
         base::BindOnce(&AssistantBrowserBroker::StopWorkspaceActor,weak_factory_.GetWeakPtr(),context_id,binding,std::move(stopped)),base::Milliseconds(20));
      return;
    }
  }
  if (binding->workspace_stop_pending) return;  // Existing exact End owns its ACK.
  const auto runner = binding->workspace_actions;
  if (!runner || ((binding->workspace_stop_confirmed || runner->StoppedFor(binding->session, binding->request)) &&
                  !runner->Owns(binding->session, binding->request))) {
    binding->workspace_stop_confirmed = true;
    auto owner = weak_factory_.GetWeakPtr();
    FlushWorkspaceEnds(context_id, binding);
    if (owner && stopped) std::move(stopped).Run(true);
    return;
  }
  if (!runner->Owns(binding->session, binding->request)) {
    FlushWorkspaceEnds(context_id, binding);
    if (stopped) std::move(stopped).Run(false);
    return;
  }
  binding->workspace_stop_pending = true;
  runner->End(base::BindOnce(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string context_id,
         std::shared_ptr<NavigationBinding> binding, std::shared_ptr<AssistantPageActions> runner,
         base::OnceCallback<void(bool)> stopped, base::DictValue result, std::string error) {
        const bool acknowledged = error.empty() && result.FindBool("inputStopped") == true &&
            runner->StoppedFor(binding->session, binding->request);
        binding->workspace_stop_pending = false;
        binding->workspace_stop_confirmed = acknowledged;
        if (!owner) return;
        owner->FlushWorkspaceEnds(context_id, binding);
        if (owner && stopped) std::move(stopped).Run(acknowledged);
      }, weak_factory_.GetWeakPtr(), context_id, binding, runner, std::move(stopped)),
      /*cancel_load=*/false);
}
bool AssistantBrowserBroker::WorkspaceViewCurrent(
    const WindowContext& context, const std::string& surface_id,
    const std::string& session, const std::string& stamp) const {
  const auto view = surfaces_.find(surface_id);
  return profile_ && profile_->IsRegularProfile() && context.window &&
      !context.window->IsDeleteScheduled() && context.window->GetProfile() == profile_ &&
      context.window->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
      view != surfaces_.end() && view->second->context_id == context.id &&
      view->second->confirmed && view->second->visible &&
      context.conversation_session == session &&
      view->second->conversation_stamp == stamp;
}

size_t AssistantBrowserBroker::ActiveCaptureCount() const {
  size_t count = 0;
  for (const auto& [id, context] : contexts_) {
    if (context->capture && !context->capture->canceled()) ++count;
    if (context->workspace_preview) ++count;
    if (context->workspace_screenshot &&
        (context->workspace_screenshot->state == "pending" ||
         context->workspace_screenshot->state == "ready" ||
         (context->workspace_screenshot->capture && context->workspace_screenshot->capture->pending()))) ++count;
  }
  return count;
}
bool AssistantBrowserBroker::CapturePending(const WindowContext& context) const {
  return (context.capture && context.capture->pending()) ||
      (context.workspace_preview && context.workspace_preview->pending()) ||
      (context.workspace_screenshot && context.workspace_screenshot->capture &&
       context.workspace_screenshot->capture->pending());
}
std::string AssistantBrowserBroker::WorkspaceScreenshotScopeError(
    const std::string& context_id, const std::string& capture_id) {
  const auto found = contexts_.find(context_id);
  if (!IsAssistantMode() || !profile_ || !IsAssistantProfileSupported(profile_) ||
      found == contexts_.end() || !found->second->workspace_screenshot ||
      found->second->workspace_screenshot->id != capture_id) return "scope-mismatch";
  auto& context = *found->second;
  const auto& shot = *context.workspace_screenshot;
  const auto binding = shot.owner.lock();
  const auto registered = context.navigations.find(shot.request);
  const auto surface = surfaces_.find(shot.surface);
  if (!binding || registered == context.navigations.end() || registered->second != binding ||
      binding->IsSourceBound() || binding->surface != shot.surface || binding->session != shot.session ||
      binding->request != shot.request || binding->token != shot.token ||
      !RequestOwnerCurrent(context, *binding) || surface == surfaces_.end() ||
      !surface->second->visible || !surface->second->confirmed || surface->second->context_id != context_id)
    return "scope-mismatch";
  if (!shot.tab || !shot.contents || shot.tab->GetContents() != shot.contents.get() ||
      !WorkspaceTargetCurrent(context, *binding, shot.target_id, shot.stamp)) return "stale-document";
  const auto tab = context.tabs.find(shot.target_id);
  if (tab == context.tabs.end() || tab->second->tab.get() != shot.tab.get()) return "stale-document";
  const auto* data = AssistantTabData::FromWebContents(shot.contents.get());
  if (!data || (shot.owned ? !OwnedWorkspacePage(context, shot.session, shot.target_id, shot.stamp)
      : !data->workspace_owner().empty() || data->workspace_source_token() != shot.association_token))
    return "stale-document";
  auto* frame = shot.document.AsRenderFrameHostIfValid();
  std::string reason;
  const auto current = TabDocument(context, shot.target_id, reason);
  if (!frame || !current || current->document.AsRenderFrameHostIfValid() != frame ||
      shot.contents->GetPrimaryMainFrame() != frame || !SameDocument(current->value, shot.source_document))
    return "stale-document";
  return {};
}
void AssistantBrowserBroker::CancelWorkspaceScreenshot(
    const std::string& context_id, const std::string& capture_id, const std::string& reason) {
  const auto found = contexts_.find(context_id);
  if (found == contexts_.end() || !found->second->workspace_screenshot ||
      found->second->workspace_screenshot->id != capture_id) return;
  auto& shot = *found->second->workspace_screenshot;
  if (shot.state == "canceled") return;
  shot.state = "canceled"; shot.reason = reason; shot.manifest.clear();
  std::vector<uint8_t>().swap(shot.bytes); shot.expiry.Stop();
  // Seal all publication facts before releasing a capturer can notify UI.
  if (shot.capture) shot.capture->Cancel(reason);
}
void AssistantBrowserBroker::CheckWorkspaceScreenshot(const std::string& context_id) {
  const auto found = contexts_.find(context_id);
  if (found == contexts_.end() || !found->second->workspace_screenshot) return;
  const auto& shot = *found->second->workspace_screenshot;
  if (shot.state == "canceled") return;
  const auto id = shot.id;
  auto reason = WorkspaceScreenshotScopeError(context_id, id);
  if (reason.empty() && shot.capture && !shot.capture->GeometryCurrent()) reason = "viewport-changed";
  if (!reason.empty()) CancelWorkspaceScreenshot(context_id, id, reason);
}
namespace {
bool PageDialogOpen(content::WebContents* contents) {
  const auto* manager =
      javascript_dialogs::TabModalDialogManager::FromWebContents(contents);
  return manager && manager->HasBlockingDialog();
}
}  // namespace

void AssistantBrowserBroker::HandleWorkspaceScreenshot(
    WindowContext& context, const std::string& rpc, const std::string& method,
    const base::DictValue& payload, AssistantNativeChannel::Reply reply) {
  const bool begin = method == "context/workspace-screenshot-begin";
  const bool read = method == "context/workspace-screenshot-read";
  const bool release = method == "context/workspace-screenshot-release";
  const auto* surface = payload.FindString("surfaceId"); const auto* session = payload.FindString("sessionId");
  const auto* request = payload.FindString("requestId"); const auto* token = payload.FindString("token");
  const auto* target = payload.FindString("targetId"); const auto* stamp = payload.FindString("targetStamp");
  const auto* capture_id = payload.FindString("captureId");
  const bool keys = begin ? Exact(payload, {"contextId","surfaceId","sessionId","requestId","token","targetId","targetStamp"})
      : read ? Exact(payload, {"contextId","surfaceId","sessionId","requestId","token","targetId","targetStamp","captureId","offset"})
             : Exact(payload, {"contextId","surfaceId","sessionId","requestId","token","targetId","targetStamp","captureId"});
  if (!keys || !Identifier(surface) || !Identifier(session) || !Identifier(request) || !Identifier(token) ||
      !Identifier(target) || !Identifier(stamp) || (!begin && !Identifier(capture_id))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const std::string cid = context.id;
  if (!begin) {
    const auto* shot = context.workspace_screenshot.get();
    if (!shot || shot->id != *capture_id || shot->surface != *surface || shot->session != *session ||
        shot->request != *request || shot->token != *token || shot->target_id != *target || shot->stamp != *stamp) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    const std::string id = shot->id;
    if (release) {
      auto& owned = *context.workspace_screenshot;
      if (owned.state == "pending") {
        CancelWorkspaceScreenshot(cid, id, "released");
      } else if (owned.state == "ready") {
        // Retain only the original short-lived scope/manifest. This is not
        // readable pixels and cannot renew the RID, association or deadline.
        owned.state = "released"; std::vector<uint8_t>().swap(owned.bytes);
      }
      std::move(reply).Run(base::DictValue().Set("released", true), {}); return;
    }
    const auto scope_owner = weak_factory_.GetWeakPtr();
    CheckWorkspaceScreenshot(cid);
    if (!scope_owner) {std::move(reply).Run({}, "canceled"); return;}
    const auto live = contexts_.find(cid);
    if (live == contexts_.end() || !live->second->workspace_screenshot ||
        live->second->workspace_screenshot->id != id) {std::move(reply).Run({}, "canceled"); return;}
    const auto& current = *live->second->workspace_screenshot;
    if (!read) {
      auto result = base::DictValue().Set("captureId", id).Set("state", current.state);
      if (current.state == "ready" || current.state == "released") result.Set("manifest", current.manifest.Clone());
      if (current.state == "canceled") result.Set("reason", current.reason);
      std::move(reply).Run(std::move(result), {}); return;
    }
    const auto offset = payload.FindInt("offset");
    if (!offset || *offset < 0 || static_cast<size_t>(*offset) > AssistantCapture::kMaxBytes) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    if (current.state != "ready" || static_cast<size_t>(*offset) > current.bytes.size()) {
      std::move(reply).Run({}, "canceled"); return;
    }
    const size_t length = std::min(AssistantCapture::kChunkBytes, current.bytes.size() - *offset);
    const auto bytes = base::span(current.bytes).subspan(static_cast<size_t>(*offset), length);
    std::move(reply).Run(base::DictValue().Set("captureId", id).Set("offset", *offset)
        .Set("data", base::Base64Encode(bytes)).Set("done", *offset + length == current.bytes.size()), {}); return;
  }
  const auto entry = context.navigations.find(*request);
  if (entry == context.navigations.end() || entry->second->IsSourceBound() ||
      entry->second->surface != *surface || entry->second->session != *session || entry->second->token != *token ||
      !WorkspaceTargetCurrent(context, *entry->second, *target, *stamp)) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  if (CapturePending(context) || ActiveCaptureCount() >= 4 ||
      (context.workspace_screenshot && context.workspace_screenshot->state == "ready")) {
    std::move(reply).Run({}, "unavailable"); return;
  }
  std::string reason; auto document = TabDocument(context, *target, reason);
  if (!document) {std::move(reply).Run({}, reason); return;}
  if (PageDialogOpen(document->tab->GetContents())) {
    std::move(reply).Run({}, "page-dialog-open"); return;
  }
  auto shot = std::make_unique<WindowContext::WorkspaceScreenshot>();
  shot->id = base::Uuid::GenerateRandomV4().AsLowercaseString(); shot->begin_rpc = rpc;
  shot->surface = *surface; shot->session = *session; shot->request = *request; shot->token = *token;
  shot->target_id = *target; shot->stamp = *stamp; shot->owner = entry->second;
  shot->tab = document->tab; shot->contents = document->tab->GetContents()->GetWeakPtr();
  shot->document = document->document; shot->source_document = document->value.Clone();
  const auto* data = AssistantTabData::FromWebContents(shot->contents.get());
  shot->owned = OwnedWorkspacePage(context, *session, *target, *stamp);
  if (!data) {std::move(reply).Run({}, "stale-document"); return;}
  if (!shot->owned) shot->association_token = data->workspace_source_token();
  const auto id = shot->id; const auto owner = weak_factory_.GetWeakPtr();
  shot->capture = WorkspacePagePreview::ForModel(shot->tab, shot->document,
      base::BindRepeating([](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid, std::string id) {
        return owner && owner->WorkspaceScreenshotScopeError(cid, id).empty();
      }, owner, cid, id),
      base::BindOnce([](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid, std::string id,
          std::vector<uint8_t> bytes, gfx::Size size, const std::string& error) {
        if (!owner) return;
        owner->CheckWorkspaceScreenshot(cid);
        if (!owner) return;
        const auto found = owner->contexts_.find(cid);
        if (found == owner->contexts_.end() || !found->second->workspace_screenshot ||
            found->second->workspace_screenshot->id != id || found->second->workspace_screenshot->state != "pending") return;
        auto& shot = *found->second->workspace_screenshot;
        if (!error.empty() || bytes.empty() || bytes.size() > AssistantCapture::kMaxBytes || size.IsEmpty()) {
          owner->CancelWorkspaceScreenshot(cid, id, error.empty() ? "unavailable" : error); return;
        }
        const auto hash = crypto::hash::Sha256(bytes);
        shot.manifest = base::DictValue().Set("captureId", id).Set("sessionId", shot.session)
            .Set("requestId", shot.request).Set("targetId", shot.target_id).Set("targetStamp", shot.stamp)
            .Set("document", shot.source_document.Clone()).Set("capturedAt", shot.capture->captured_at())
            .Set("source", "workspace-viewport").Set("mimeType", "image/png")
            .Set("width", size.width()).Set("height", size.height()).Set("byteLength", static_cast<int>(bytes.size()))
            .Set("sha256", base::ToLowerASCII(base::HexEncode(hash))).Set("viewport", base::DictValue()
                .Set("widthDip", shot.capture->viewport().width()).Set("heightDip", shot.capture->viewport().height())
                .Set("deviceScaleFactor", static_cast<double>(shot.capture->device_scale_factor())));
        shot.bytes = std::move(bytes); shot.state = "ready";
      }, owner, cid, id));
  shot->expiry.Start(FROM_HERE, base::Minutes(2), base::BindOnce(
      &AssistantBrowserBroker::CancelWorkspaceScreenshot, owner, cid, id, "expired"));
  context.workspace_screenshot = std::move(shot);
  const auto error = WorkspaceScreenshotScopeError(cid, id);
  if (!error.empty()) {CancelWorkspaceScreenshot(cid, id, error); std::move(reply).Run({}, error); return;}
  context.workspace_screenshot->capture->Start();
  std::move(reply).Run(base::DictValue().Set("captureId", id), {});
}

// Link reuse is a user navigation only. It never adds a preview, read or action grant.
bool AssistantBrowserBroker::CanShowConversationLink(
    const WindowContext& context, const std::string& session,
    const std::string& tab_id, const std::string& stamp, const GURL& url) const {
  const auto row = context.tabs.find(tab_id);
  auto* tab = row == context.tabs.end() ? nullptr : row->second->tab.get();
  if (!tab || tab->GetProfile() != profile_ || tab->GetBrowserWindowInterface() != context.window.get() ||
      row->second->linked_read_stamp != stamp) return false;
  auto* contents = tab->GetContents();
  if (!contents || contents->GetLastCommittedURL() != url || contents->GetVisibleURL() != url ||
      contents->GetController().GetPendingEntry() || contents->IsCrashed()) return false;
  if (AssociatedWorkspacePage(context, session, tab_id, stamp)) return true;
  const auto grant = context.grants.find(session);
  const auto* data = AssistantTabData::FromWebContents(contents);
  return grant != context.grants.end() && grant->second.pins.contains(tab_id) &&
      data && data->creation().kind == "user-link" && data->creation().user_initiated &&
      data->creation().source_session_id == session && data->workspace_owner().empty() &&
      data->workspace_source_session().empty();
}

void AssistantBrowserBroker::HandleWorkspacePreview(
    WindowContext& context, const std::string& rpc,
    const base::DictValue& payload, AssistantNativeChannel::Reply reply,
    const GURL* clicked_link) {
  const auto* surface = payload.FindString("surfaceId");
  const auto* session = payload.FindString("sessionId");
  const auto* view_stamp = payload.FindString("viewStamp");
  const auto* operation = payload.FindString("operation");
  const auto* target_id = payload.FindString("targetId");
  const auto* stamp = payload.FindString("targetStamp");
  if (!Identifier(surface) || !Identifier(session) || !Identifier(view_stamp) || !operation ||
      (*operation == "list" ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "viewStamp", "operation"})
       : (*operation != "capture" && *operation != "show") ||
          !Exact(payload, {"contextId", "surfaceId", "sessionId", "viewStamp", "operation", "targetId", "targetStamp"}) ||
          !Identifier(target_id) || !Identifier(stamp))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  if (!WorkspaceViewCurrent(context, *surface, *session, *view_stamp)) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  if (*operation == "list") {
    base::ListValue pages;
    for (const auto& [id, row] : context.tabs) if (AssociatedWorkspacePage(context, *session, id)) {
      if (pages.size() == kMaxWorkspaceTabs) {std::move(reply).Run({}, "unavailable"); return;}
      pages.Append(WorkspacePageInfo(context, id));
    }
    std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "list")
        .Set("selectionStamp", context.selection_stamp).Set("pages", std::move(pages)), {}); return;
  }
  if (clicked_link ? (*operation != "show" ||
          !CanShowConversationLink(context, *session, *target_id, *stamp, *clicked_link))
      : !AssociatedWorkspacePage(context, *session, *target_id, *stamp)) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  const std::string cid = context.id, sid = *session, surface_id = *surface,
      epoch = *view_stamp, id = *target_id, target_stamp = *stamp;
  const auto owner = weak_factory_.GetWeakPtr();
  auto tab = context.tabs.at(id)->tab;
  auto contents = tab->GetContents()->GetWeakPtr();
  auto document = contents->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  const auto current = base::BindRepeating(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
         std::string surface, std::string session, std::string epoch,
         std::string id, std::string stamp,
         base::WeakPtr<tabs::TabInterface> tab,
         base::WeakPtr<content::WebContents> contents, content::WeakDocumentPtr document, GURL link) {
        if (!owner || !tab || !contents || tab->GetContents() != contents.get() ||
            document.AsRenderFrameHostIfValid() != contents->GetPrimaryMainFrame()) return false;
        const auto found = owner->contexts_.find(cid);
        return found != owner->contexts_.end() &&
            owner->WorkspaceViewCurrent(*found->second, surface, session, epoch) &&
            (link.is_empty() ? owner->AssociatedWorkspacePage(*found->second, session, id, stamp)
                             : owner->CanShowConversationLink(*found->second, session, id, stamp, link)) &&
            found->second->tabs.at(id)->tab.get() == tab.get();
      }, owner, cid, surface_id, sid, epoch, id, target_stamp, tab, contents, document, clicked_link ? *clicked_link : GURL());
  if (*operation == "show") {
    auto* physical = PrepareActionRunner(context, false, true);
    const bool own_actor = physical && std::ranges::any_of(context.navigations, [&](const auto& row) {
      const auto& binding = *row.second;
      return binding.surface == surface_id && binding.session == sid &&
          binding.workspace_actions == physical->runner && WorkspaceActorCurrent(context, binding);
    });
    const bool other_mutation = std::ranges::any_of(context.navigations, [&](const auto& row) {
      return row.second->starting || (!row.second->rpc.empty() &&
          !(own_actor && row.second->workspace_actions == physical->runner &&
            row.second->operation == "action" && row.second->surface == surface_id && row.second->session == sid));
    });
    if (!physical || physical->ui_showing || other_mutation || (!physical->runner->idle() && !own_actor)) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    physical->ui_showing = true;
    const auto window_id = context.window_id; const auto runner = physical->runner;
    base::ScopedClosureRunner clear(base::BindOnce(
        [](base::WeakPtr<AssistantBrowserBroker> owner, std::string id,
           std::shared_ptr<AssistantPageActions> runner) {
          if (!owner) return;
          const auto found = owner->actions_.find(id);
          if (found != owner->actions_.end() && found->second.runner == runner)
            found->second.ui_showing = false;
        }, owner, window_id, runner));
    auto window = context.window;
    const int index = window->GetTabStripModel()->GetIndexOfWebContents(contents.get());
    if (index < 0) {std::move(reply).Run({}, "stale-document"); return;}
    if (!clicked_link || window->GetActiveTabInterface() != tab.get())
      window->GetTabStripModel()->ActivateTabAt(index);
    if (!current.Run() || !window || window->GetActiveTabInterface() != tab.get()) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    if (clicked_link) HighlightLinkTab(window.get(), tab.get());
    std::move(reply).Run(base::DictValue().Set("targetId", id).Set("targetStamp", target_stamp), {}); return;
  }
  if (CapturePending(context) || ActiveCaptureCount() >= 4) {std::move(reply).Run({}, "unavailable"); return;}
  // A modal dialog blocks renderer capture. Keep "show" available so the
  // user can open the tab and respond; only decline the image request.
  if (PageDialogOpen(contents.get())) {
    std::move(reply).Run({}, "page-dialog-open"); return;
  }
  context.workspace_preview_rpc = rpc;
  context.workspace_preview = std::make_unique<WorkspacePagePreview>(tab, document, current,
      base::BindOnce([](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
          std::string rpc, std::string id, std::string stamp,
          base::RepeatingCallback<bool()> current, AssistantNativeChannel::Reply reply,
          std::vector<uint8_t> bytes, gfx::Size size, const std::string& error) {
        if (!owner) {std::move(reply).Run({}, "canceled"); return;}
        const auto found = owner->contexts_.find(cid);
        const bool valid = found != owner->contexts_.end() &&
            found->second->workspace_preview_rpc == rpc && current.Run();
        if (found != owner->contexts_.end() && found->second->workspace_preview_rpc == rpc) {
          found->second->workspace_preview_rpc.clear();
          found->second->workspace_preview.reset();
        }
        if (!valid || !error.empty()) {
          std::move(reply).Run({}, valid ? error : std::string("stale-document")); return;
        }
        std::move(reply).Run(base::DictValue().Set("version", 1).Set("targetId", id)
            .Set("targetStamp", stamp).Set("width", size.width()).Set("height", size.height())
            .Set("mimeType", "image/jpeg").Set("data", base::Base64Encode(bytes)), {});
      }, owner, cid, rpc, id, target_stamp, current, std::move(reply)));
  context.workspace_preview->Start();
}
bool AssistantBrowserBroker::OwnedWorkspacePage(
    const WindowContext& context, const std::string& session,
    const std::string& tab_id, const std::string& stamp) const {
  const auto row = context.tabs.find(tab_id);
  auto* tab = row != context.tabs.end() ? row->second->tab.get() : nullptr;
  const auto* data = tab ? AssistantTabData::FromWebContents(tab->GetContents()) : nullptr;
  return tab && tab->GetProfile() == profile_ &&
      tab->GetBrowserWindowInterface() == context.window.get() && data &&
      data->workspace_owner() == session && data->binding() == session &&
      data->creation().kind == "assistant-task" && data->creation().user_initiated == false &&
      data->creation().source_kind == "browser-workspace" &&
      (stamp.empty() || row->second->linked_read_stamp == stamp);
}

size_t AssistantBrowserBroker::WorkspaceCreationSlots(
    const WindowContext& context, const NavigationBinding& binding,
    const std::string& excluded) const {
  size_t count = 0;
  for (const auto& [id, row] : context.tabs) {
    if (id == excluded) continue;
    if (WorkspaceTargetCurrent(context, binding, id)) {++count; continue;}
    const auto* data = row->tab ? AssistantTabData::FromWebContents(row->tab->GetContents()) : nullptr;
    if (!data) continue;
    const auto& fact = data->creation();
    // Reserve a real insertion even before its first navigation commits. A
    // delayed child cannot bypass the same existing ten-page live scope cap.
    if (!data->HasPendingAttributedWorkspaceChild() || fact.kind != "assistant-task" ||
        fact.user_initiated != false || fact.source_kind != "browser-workspace" ||
        fact.source_session_id != binding.session) continue;
    const auto entry = context.navigations.find(fact.source_request_id);
    if (entry == context.navigations.end()) continue;
    const auto& origin = *entry->second;
    if (RequestOwnerCurrent(context, origin) && origin.session == binding.session &&
        origin.workspace_control_epoch == fact.workspace_control_epoch &&
        origin.workspace_control_phase == "assistant" && !origin.workspace_control_paused &&
        !origin.workspace_stop_pending) ++count;
  }
  return count;
}

void AssistantBrowserBroker::CommitWorkspaceClickChild(
    const std::string& context_id, const std::string& tab_id) {
  const auto found = contexts_.find(context_id);
  if (found == contexts_.end()) return;
  auto& context = *found->second;
  const auto row = context.tabs.find(tab_id);
  auto* tab = row != context.tabs.end() ? row->second->tab.get() : nullptr;
  auto* data = tab ? AssistantTabData::FromWebContents(tab->GetContents()) : nullptr;
  if (!data || tab->GetProfile() != profile_ ||
      tab->GetBrowserWindowInterface() != context.window.get()) return;
  const auto& fact = data->creation();
  if (fact.kind != "assistant-task" || fact.user_initiated != false ||
      fact.source_kind != "browser-workspace" || fact.workspace_control_epoch.empty() ||
      fact.source_tab_id.empty() || fact.source_tab_id == tab_id) return;
  const auto entry = context.navigations.find(fact.source_request_id);
  if (entry == context.navigations.end()) return;
  const auto binding = entry->second;
  const auto physical = actions_.find(context.window_id);
  if (!RequestOwnerCurrent(context, *binding) || binding->IsSourceBound() ||
      binding->session != fact.source_session_id ||
      context.workspace_control_owner.lock() != binding ||
      binding->workspace_control_epoch != fact.workspace_control_epoch ||
      binding->workspace_control_phase != "assistant" || binding->workspace_control_paused ||
      binding->workspace_stop_pending || !binding->workspace_actions ||
      physical == actions_.end() || physical->second.runner != binding->workspace_actions ||
      !binding->workspace_actions->Owns(binding->session, binding->request) ||
      !binding->workspace_actions->MatchesCreatedDocument(tab_id, *tab) ||
      WorkspaceCreationSlots(context, *binding, tab_id) >= kMaxWorkspaceTabs) return;
  // All identities were proved from the physical runner and its first exact
  // document. This one-shot metadata commit may synchronously destroy owners;
  // no saved context/tab/runner reference is used after its notification.
  data->CommitAttributedWorkspaceChild(binding->session, binding->request,
                                        binding->workspace_control_epoch);
}

bool AssistantBrowserBroker::AssociatedWorkspacePage(
    const WindowContext& context, const std::string& session,
    const std::string& tab_id, const std::string& stamp) const {
  if (OwnedWorkspacePage(context, session, tab_id, stamp)) return true;
  const auto row = context.tabs.find(tab_id);
  auto* tab = row != context.tabs.end() ? row->second->tab.get() : nullptr;
  const auto* data = tab ? AssistantTabData::FromWebContents(tab->GetContents()) : nullptr;
  return tab && tab->GetProfile() == profile_ &&
      tab->GetBrowserWindowInterface() == context.window.get() && data && data->workspace_owner().empty() &&
      data->workspace_source_session() == session && !data->workspace_source_token().empty() &&
      (stamp.empty() || row->second->linked_read_stamp == stamp);
}

bool AssistantBrowserBroker::WorkspaceControlTargetCurrent(
    const WindowContext& context, const NavigationBinding& binding,
    const std::string& tab_id, const std::string& stamp) const {
  if (binding.IsSourceBound()) return false;
  if (OwnedWorkspacePage(context, binding.session, tab_id, stamp)) return true;
  if (!AssociatedWorkspacePage(context, binding.session, tab_id, stamp)) return false;
  const auto participant = binding.workspace_original_targets.find(tab_id);
  const auto* data = AssistantTabData::FromWebContents(context.tabs.at(tab_id)->tab->GetContents());
  return participant != binding.workspace_original_targets.end() &&
      participant->second == data->workspace_source_token();
}

bool AssistantBrowserBroker::EnrollWorkspaceTarget(
    WindowContext& context, const std::shared_ptr<NavigationBinding>& binding,
    const std::string& tab_id) {
  if (!WorkspaceTargetCurrent(context, *binding, tab_id)) return false;
  auto tab = context.tabs.at(tab_id)->tab;
  // A tab may have moved between windows while its old physical Actor was
  // stopping. The new window being idle is not that Actor's stop ACK.
  for (const auto& [id, physical] : actions_) {
    if (!physical.runner->TargetsTab(*tab) || physical.runner->idle()) continue;
    if (physical.runner != binding->workspace_actions || !WorkspaceActorCurrent(context, *binding) ||
        !(physical.runner->CanRetireForBrowserNavigation() || physical.runner->NavigationInputStopped())) return false;
  }
  if (OwnedWorkspacePage(context, binding->session, tab_id)) return true;
  if (context.workspace_control_owner.lock() != binding || binding->workspace_control_phase != "assistant") return false;
  if (WorkspaceControlTargetCurrent(context, *binding, tab_id)) return true;
  const auto* data = AssistantTabData::FromWebContents(tab->GetContents());
  if (data->workspace_owner().empty())
    binding->workspace_original_targets.insert_or_assign(tab_id, data->workspace_source_token());
  const auto owner = weak_factory_.GetWeakPtr(); const auto cid = context.id;
  const auto epoch = binding->workspace_control_epoch;
  UpdateWorkspaceControl(cid, binding);
  if (!owner) return false;
  const auto live = contexts_.find(cid);
  return live != contexts_.end() && RequestOwnerCurrent(*live->second, *binding) &&
      live->second->workspace_control_owner.lock() == binding && binding->workspace_control_phase == "assistant" &&
      binding->workspace_control_epoch == epoch && WorkspaceControlTargetCurrent(*live->second, *binding, tab_id);
}

void AssistantBrowserBroker::AdoptCurrentWorkspacePage(
    WindowContext& context, const std::shared_ptr<NavigationBinding>& binding,
    AssistantNativeChannel::Reply reply) {
  auto& view = std::get<NavigationBinding::ViewOwner>(binding->request_owner);
  if (!view.current_source) {
    const auto* status = view.current_source_fact.FindString("status");
    const auto* reason = view.current_source_fact.FindString("reason");
    const bool known = status && *status == "unavailable" && reason &&
        (*reason == "unsupported-page" || *reason == "page-loading" || *reason == "scope-mismatch");
    std::move(reply).Run({}, known ? *reason : std::string("stale-document")); return;
  }
  const auto witness = *view.current_source;
  const bool first_adoption = !view.current_source_adopted;
  const auto row = context.tabs.find(witness.tab_id);
  auto* tab = witness.tab.get(); auto* contents = witness.contents.get();
  if (row == context.tabs.end() || row->second->tab.get() != tab || !tab || !contents ||
      tab->GetContents() != contents || tab->GetProfile() != profile_ ||
      tab->GetBrowserWindowInterface() != context.window.get()) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  auto* data = AssistantTabData::GetOrCreateForWebContents(contents);
  if (view.current_source_adopted) {
    // Idempotent retries retain the originally adopted physical target; they
    // never sample the active tab or mint a replacement association.
    if (view.adopted_source_token.empty() ? !OwnedWorkspacePage(context, binding->session, witness.tab_id)
        : data->workspace_source_session() != binding->session || data->workspace_source_token() != view.adopted_source_token) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
  } else {
    auto* frame = witness.document.AsRenderFrameHostIfValid();
    if (!frame || contents->GetPrimaryMainFrame() != frame || !frame->IsActive() || !frame->IsRenderFrameLive() ||
        frame->IsErrorDocument() || contents->GetController().GetPendingEntry() ||
        row->second->linked_read_stamp != witness.source_stamp) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    if ((!data->workspace_owner().empty() && !OwnedWorkspacePage(context, binding->session, witness.tab_id)) || (!data->workspace_source_session().empty() &&
        data->workspace_source_session() != binding->session)) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    for (const auto& [id, physical] : actions_) {
      if (!physical.runner->TargetsTab(*tab) || physical.runner->idle()) continue;
      if (physical.runner != binding->workspace_actions || !WorkspaceActorCurrent(context, *binding) ||
          !physical.runner->CanRetireForBrowserNavigation()) {
        std::move(reply).Run({}, "unavailable"); return;
      }
    }
    if (BrowserMutationPending(context) || binding->workspace_stop_pending || binding->workspace_control_paused) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    if (!AssociatedWorkspacePage(context, binding->session, witness.tab_id)) {
      size_t count = 0;
      for (const auto& [id, page] : context.tabs) if (AssociatedWorkspacePage(context, binding->session, id)) ++count;
      if (count >= kMaxWorkspaceTabs) {std::move(reply).Run({}, "unavailable"); return;}
    }
    if (OwnedWorkspacePage(context, binding->session, witness.tab_id)) {
      // A current page already created by this chat keeps its creation facts.
      // Reuse creation identity; final UI validation below seals adoption.
    } else {
    const auto owner = weak_factory_.GetWeakPtr(); const auto cid = context.id;
    const auto association = base::Uuid::GenerateRandomV4().AsLowercaseString();
    view.adopted_source_token = association;
    if (!data->SetWorkspaceSourceAssociation(binding->session, association)) {
      view.adopted_source_token.clear(); std::move(reply).Run({}, "scope-mismatch"); return;
    }
    if (!owner) {std::move(reply).Run({}, "canceled"); return;}
    const auto live = contexts_.find(cid);
    if (live == contexts_.end() || !RequestOwnerCurrent(*live->second, *binding) ||
        !WorkspaceTargetCurrent(*live->second, *binding, witness.tab_id) ||
        !witness.tab || !witness.contents || witness.tab->GetContents() != witness.contents.get() ||
        live->second->tabs.at(witness.tab_id)->tab.get() != witness.tab.get() ||
        witness.document.AsRenderFrameHostIfValid() != witness.contents->GetPrimaryMainFrame() ||
        live->second->tabs.at(witness.tab_id)->linked_read_stamp != witness.source_stamp ||
        AssistantTabData::FromWebContents(witness.contents.get())->workspace_source_token() != association) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    }
  }
  const auto owner = weak_factory_.GetWeakPtr(); const auto cid = context.id;
  if (!EnrollWorkspaceTarget(context, binding, witness.tab_id)) {
    std::move(reply).Run({}, "control-changed"); return;
  }
  if (!owner) {std::move(reply).Run({}, "canceled"); return;}
  const auto live = contexts_.find(cid);
  if (live == contexts_.end()) {std::move(reply).Run({}, "canceled"); return;}
  if (first_adoption && (!WorkspaceTargetCurrent(*live->second, *binding, witness.tab_id) ||
      live->second->tabs.at(witness.tab_id)->tab.get() != witness.tab.get() ||
      !witness.contents || witness.document.AsRenderFrameHostIfValid() != witness.contents->GetPrimaryMainFrame() ||
      live->second->tabs.at(witness.tab_id)->linked_read_stamp != witness.source_stamp)) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  view.current_source_adopted = true;
  std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "adopt_current")
      .Set("page", WorkspacePageInfo(*live->second, witness.tab_id)), {});
}

namespace {
// Report only a current browser error surface. Never expose its DOM or grant
// a document capability. A URL suffix alone is not an HTTP status.
void AppendBrowserError(content::WebContents& contents, base::DictValue& fact) {
  auto* frame = contents.GetPrimaryMainFrame();
  const auto* entry = contents.GetController().GetLastCommittedEntry();
  if (!frame || !frame->IsActive() || !frame->IsErrorDocument() || !entry ||
      contents.GetController().GetPendingEntry() ||
      contents.GetVisibleURL() != entry->GetURL())
    return;
  fact.Set("browserErrorPage", true);
  const int status = entry->GetHttpStatusCode();
  if (status >= 400 && status <= 599)
    fact.Set("httpStatus", status);
}
}  // namespace

base::DictValue AssistantBrowserBroker::WorkspacePageInfo(
    WindowContext& context, const std::string& tab_id) {
  const auto& row = *context.tabs.at(tab_id);
  auto* contents = row.tab->GetContents();
  GURL url = contents->GetVisibleURL();
  GURL::Replacements strip; strip.ClearUsername(); strip.ClearPassword();
  url = url.ReplaceComponents(strip);
  std::string reason; auto document = TabDocument(context, tab_id, reason);
  const bool ready = document && !contents->GetController().GetPendingEntry() &&
      contents->GetPrimaryMainFrame()->IsDOMContentLoaded();
  std::string title = base::UTF16ToUTF8(contents->GetTitle());
  title.resize(base::TruncateUTF8ToByteSize(title, 512).size());
  base::DictValue page;
  if (!document && contents->GetBrowserContext() == profile_)
    AppendBrowserError(*contents, page);
  page.Set("targetId", tab_id);
  page.Set("targetStamp", row.linked_read_stamp);
  page.Set("url", url.spec().size() <= 4096 ? url.spec() : std::string());
  page.Set("title", title);
  page.Set("documentId", ready ? base::Value(*document->value.FindString("documentId")) : base::Value());
  return page;
}

void AssistantBrowserBroker::FinishWorkspaceOperation(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding,
    const std::string& rpc, const char* navigation, const std::string& url) {
  if (binding->IsSourceBound() || binding->rpc != rpc) return;
  auto context = contexts_.find(context_id);
  const bool context_exists = context != contexts_.end();
  base::DictValue result;
  if (context != contexts_.end()) {
    const bool actual = binding->target && binding->target_contents &&
        binding->target->GetContents() == binding->target_contents.get() &&
        binding->target->GetBrowserWindowInterface() == context->second->window.get() &&
        WorkspaceTargetCurrent(*context->second, *binding, binding->target_id,
            binding->operation == "show" ? binding->workspace_target_stamp : std::string());
    const char* presentation = !binding->dispatched ? "not-shown" : !actual ? "unknown"
        : context->second->window->GetActiveTabInterface() == binding->target.get() ? "shown" : "background";
    result = NavigationResult(*context->second, *binding, navigation, presentation, url);
    if (actual && std::string_view(navigation) == "committed" &&
        result.FindString("targetStamp") && context->second->workspace_control_owner.lock() == binding &&
        binding->workspace_control_phase == "assistant" &&
        OwnedWorkspacePage(*context->second, binding->session, binding->target_id)) {
      const auto& stamp = *result.FindString("targetStamp");
      if (binding->first_reads.size() < kMaxWorkspaceTabs) {
        binding->first_reads.insert_or_assign(binding->target_id, NavigationBinding::FirstRead{
            stamp, stamp, binding->workspace_control_epoch, binding->committed_document, GURL(url)});
      }
    }
    if (actual && std::string_view(navigation) == "error" && result.contains("targetId")) {
      auto* contents = binding->target_contents.get();
      const auto* entry = contents->GetController().GetLastCommittedEntry();
      if (entry && entry->GetUniqueID() == binding->committed_entry &&
          binding->committed_document.AsRenderFrameHostIfValid() == contents->GetPrimaryMainFrame()) {
        auto& fact = *result.FindDict("navigation");
        AppendBrowserError(*contents, fact);
        // This is the address shown for a failed document, never a successful
        // navigation URL. Do not expose a pending or credential-bearing URL.
        const GURL visible = contents->GetVisibleURL();
        if (fact.contains("browserErrorPage") && visible.is_valid() &&
            visible.SchemeIsHTTPOrHTTPS() && !visible.has_username() &&
            !visible.has_password() && visible.spec().size() <= 4096) {
          fact.Set("errorPageUrl", visible.spec());
          if (binding->committed_net_error < net::OK)
            fact.Set("netError", net::ErrorToShortString(binding->committed_net_error));
        }
      }
    }
  }
  if (!binding->ended && binding->workspace_control_phase == "taking" && binding->workspace_takeover_navigation_pending) {
    auto done = std::move(binding->reply);
    CancelOwnedNavigation(binding->handle);
    if (done) base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(std::move(done), std::move(result), std::string()));
    return; // Keep RPC/observer until the actual NavigationObserver finishes.
  }
  // Seal this operation before canceling its exact load or invoking callbacks.
  // A stale timer/observer carries the old rpc and cannot clear a later one.
  auto done = std::move(binding->reply); auto handle = std::move(binding->handle);
  binding->rpc.clear(); binding->observer.reset(); binding->target.reset(); binding->target_contents.reset();
  binding->target_id.clear(); binding->pending_source_document = {}; binding->pending_source_url = GURL();
  binding->workspace_target_stamp.clear();
  binding->committed_document = {}; binding->committed_entry = 0;
  binding->committed_net_error = net::OK;
  binding->dispatched = false; binding->created = false;
  CancelOwnedNavigation(std::move(handle));
  if (done) base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
      base::BindOnce(std::move(done), std::move(result),
          context_exists ? std::string() : std::string("scope-mismatch")));
  const auto owner = weak_factory_.GetWeakPtr();
  UpdateWorkspaceControl(context_id, binding);
  if (owner) FinishWorkspaceTakeover(context_id, binding);
}

void AssistantBrowserBroker::FinishWorkspaceNavigation(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding,
    const std::string& rpc, bool committed, bool error, bool download, const std::string& url) {
  const auto found = contexts_.find(context_id);
  if (found == contexts_.end() || binding->rpc != rpc || (!binding->reply && !binding->workspace_takeover_navigation_pending)) return;
  binding->workspace_takeover_navigation_pending = false;
  const auto& context = *found->second;
  auto* contents = binding->target_contents.get();
  const bool current = contents && binding->target && binding->target->GetContents() == contents &&
      WorkspaceTargetCurrent(context, *binding, binding->target_id);
  const auto* entry = contents ? contents->GetController().GetLastCommittedEntry() : nullptr;
  const GURL destination(url);
  const bool safe_url = destination.is_valid() && destination.SchemeIsHTTPOrHTTPS() &&
      !destination.has_username() && !destination.has_password() && url.size() <= 4096;
  const bool verified = current && committed && !error && safe_url && entry &&
      entry->GetUniqueID() == binding->committed_entry &&
      binding->committed_document.AsRenderFrameHostIfValid() == contents->GetPrimaryMainFrame() &&
      contents->GetLastCommittedURL() == destination;
  const bool handoff = current && download && !committed && !error && safe_url &&
      binding->pending_source_document.AsRenderFrameHostIfValid() == contents->GetPrimaryMainFrame() &&
      contents->GetLastCommittedURL() == binding->pending_source_url;
  FinishWorkspaceOperation(context_id, binding, rpc,
      verified ? "committed" : handoff ? "download" : current && error ? "error" : "unknown",
      verified || handoff ? url : std::string());
}

void AssistantBrowserBroker::HandleWorkspaceAction(
    WindowContext& context, const std::string& rpc,
    const std::shared_ptr<NavigationBinding>& binding, const std::string& tab_id,
    const std::string& stamp, const base::DictValue& query,
    AssistantNativeChannel::Reply reply) {
  if (binding->workspace_control_paused) {std::move(reply).Run({}, "canceled"); return;}
  if (BrowserMutationPending(context) || binding->workspace_stop_pending) {
    std::move(reply).Run({}, "unavailable"); return;
  }
  if (!EnrollWorkspaceTarget(context, binding, tab_id) || !WorkspaceTargetCurrent(context, *binding, tab_id, stamp) ||
      BrowserMutationPending(context) || binding->workspace_stop_pending || binding->workspace_control_paused) {
    std::move(reply).Run({}, "control-changed"); return;
  }
  std::string reason; auto document = TabDocument(context, tab_id, reason);
  if (!document) {std::move(reply).Run({}, reason); return;}
  auto* contents = document->tab->GetContents();
  if (contents->GetController().GetPendingEntry() || !contents->GetPrimaryMainFrame()->IsDOMContentLoaded()) {
    std::move(reply).Run({}, "page-loading"); return;
  }
  if (PageDialogOpen(contents)) {
    std::move(reply).Run({}, "page-dialog-open"); return;
  }
  const bool observing = query.FindString("operation") && *query.FindString("operation") == "observe";
  auto prior = actions_.find(context.window_id);
  if (prior != actions_.end() && !prior->second.runner->idle() &&
      !WorkspaceActorCurrent(context, *binding)) {
    std::move(reply).Run({}, "unavailable"); return;
  }
  // A stopped physical generation stays stopped. Only an explicit fresh
  // observation with the same live View and a Native-owned page may replace it.
  const bool replace = observing && prior != actions_.end() &&
      binding->workspace_actions == prior->second.runner &&
      (prior->second.runner->StoppedFor(binding->session, binding->request) || binding->workspace_stop_confirmed) &&
      prior->second.runner->idle() &&
      !(prior->second.runner->StoppedFor(binding->session, binding->request) &&
        (prior->second.runner->UserStopRequested() || prior->second.runner->ControlPauseRequested()));
  auto* physical = PrepareActionRunner(context, replace);
  if (!physical) {std::move(reply).Run({}, "unavailable"); return;}
  const auto runner = physical->runner; const auto generation = physical->generation;
  if (runner->HasPendingNavigation()) {
    if (!observing || !runner->NavigationInputStopped() ||
        runner->NavigationTarget(binding->session) != tab_id) {
      std::move(reply).Run({}, "page-loading"); return;
    }
    // Physical handoff proof plus this exact owned Native document; no pins or
    // Source permission are manufactured for the View role.
    runner->ConsumeNavigationGrant(document->value);
  }
  // Freeze this narrow fact before Begin: its stopping path may synchronously
  // finish callbacks. An idle retired generation cannot dispatch this input,
  // and an explicit observation can replace it for the same live binding.
  const auto* current_document_id = document->value.FindString("documentId");
  const bool needs_fresh_observation = !observing && binding->workspace_actions == runner &&
      runner->idle() && runner->StoppedFor(binding->session, binding->request) &&
      !runner->UserStopRequested() && !runner->ControlPauseRequested() &&
      current_document_id && document->document.AsRenderFrameHostIfValid() &&
      document->document.AsRenderFrameHostIfValid() == contents->GetPrimaryMainFrame();
  if (!runner->Begin(binding->session, binding->request)) {
    if (needs_fresh_observation) {
      std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "action")
          .Set("dispatch", "not-dispatched").Set("failureCode", "observation-required")
          .Set("targetId", tab_id).Set("targetStamp", stamp).Set("documentId", *current_document_id), {}); return;
    }
    std::move(reply).Run({}, "canceled"); return;
  }
  binding->workspace_actions = runner; binding->workspace_action_tab = tab_id;
  const auto takeover = base::BindRepeating(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
         std::weak_ptr<NavigationBinding> lease, std::string target) {
        if (const auto binding = lease.lock(); owner && binding)
          owner->ChangeWorkspaceControl(cid, binding, target, binding->workspace_control_epoch, false);
      }, weak_factory_.GetWeakPtr(), context.id, std::weak_ptr<NavigationBinding>(binding), tab_id);
  if (context.workspace_control_owner.lock() == binding) {
    runner->SetWorkspaceTakeover(takeover);
  }
  binding->workspace_stop_confirmed = false;
  binding->rpc = rpc; binding->operation = "action"; binding->starting = true;
  const auto cid = context.id; const auto window_id = context.window_id;
  const auto owner = weak_factory_.GetWeakPtr();
  base::ScopedClosureRunner finish_start(base::BindOnce(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
         std::shared_ptr<NavigationBinding> binding) {binding->FinishStarting(owner, cid);},
      owner, cid, binding));
  auto native_document = document->document;
  auto initial = document->value.Clone();
  const auto action_tab = document->tab->GetWeakPtr();
  const bool ordinary_click = query.FindString("operation") && *query.FindString("operation") == "click" &&
      (!query.FindString("button") || *query.FindString("button") != "right");
  const bool may_open_child = ordinary_click &&
      context.workspace_control_owner.lock() == binding &&
      context.window->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
      WorkspaceCreationSlots(context, *binding) < kMaxWorkspaceTabs;
  // The negotiated child route uses the existing explicit control epoch.
  // Legacy callers retain their previous no-child scope and are not silently
  // upgraded to a controller whose epoch they have never acknowledged.
  const auto control_epoch = binding->workspace_control_epoch;
  owner->UpdateWorkspaceControl(cid, binding);
  // Showing the control UI can synchronously close/revoke/take over the page.
  // Recheck the original owner and document before the first Actor operation.
  const auto ready = [&] {
    if (!owner || !action_tab || binding->ended || binding->rpc != rpc || binding->operation != "action" ||
        binding->workspace_control_phase != "assistant" || binding->workspace_control_epoch != control_epoch ||
        !runner->Owns(binding->session, binding->request)) return false;
    const auto live = owner->contexts_.find(cid);
    const auto physical = owner->actions_.find(window_id);
    return live != owner->contexts_.end() && physical != owner->actions_.end() &&
        physical->second.runner == runner && physical->second.generation == generation &&
        action_tab->GetBrowserWindowInterface() == live->second->window.get() &&
        native_document.AsRenderFrameHostIfValid() &&
        action_tab->GetContents()->GetPrimaryMainFrame() == native_document.AsRenderFrameHostIfValid() &&
        owner->WorkspaceTargetCurrent(*live->second, *binding, tab_id, stamp);
  };
  if (!ready()) {
    if (binding->rpc == rpc && binding->operation == "action") {binding->rpc.clear(); binding->operation.clear();}
    std::move(reply).Run({}, "control-changed"); return;
  }
  // Keep the Actor argument independent of the callback-owned readback. C++
  // may construct BindOnce (moving initial) before evaluating Run's arguments.
  // Modal alerts block the renderer before normal post-click observation.
  // Only the current, dispatched, controlled input may release a notification.
  // No page text from an adopted user tab crosses this boundary.
  auto alerts = std::make_shared<base::ListValue>();
  base::ScopedClosureRunner watch;
  if (ordinary_click && !control_epoch.empty() &&
      context.workspace_control_owner.lock() == binding) {
    watch = javascript_dialogs::TabModalDialogManager::WatchInputAlerts(
        contents, base::BindRepeating(
            [](base::WeakPtr<AssistantBrowserBroker> owner, const std::string& cid,
               const std::string& rpc, const std::string& tab_id, const std::string& stamp,
               content::WeakDocumentPtr native_document, const std::string& control_epoch,
               std::weak_ptr<NavigationBinding> lease, std::shared_ptr<base::ListValue> alerts,
               content::RenderFrameHost* frame, content::JavaScriptDialogType type,
               const std::u16string& text) {
              const auto live = lease.lock();
              const bool playwright=live && live->playwright_input &&
                  live->playwright_alerts==alerts && !live->playwright_input->revoked &&
                  live->playwright_input->clicks && base::TimeTicks::Now()<live->playwright_input->expires;
              if (!owner || !live || live->ended || (!playwright && live->rpc != rpc) ||
                  live->workspace_control_epoch != control_epoch ||
                  live->workspace_control_phase != "assistant" ||
                  live->workspace_control_paused || live->workspace_stop_pending ||
                  !live->workspace_actions ||
                  (!playwright && !live->workspace_actions->DispatchingInput(rpc)) ||
                  native_document.AsRenderFrameHostIfValid() != frame ||
                  alerts->size() >= 2)
                return false;
              const auto ctx = owner->contexts_.find(cid);
              if (ctx == owner->contexts_.end() ||
                  ctx->second->workspace_control_owner.lock() != live ||
                  !owner->WorkspaceControlTargetCurrent(*ctx->second, *live, tab_id, stamp) ||
                  !owner->RequestOwnerCurrent(*ctx->second, *live))
                return false;
              const bool dismiss = type == content::JAVASCRIPT_DIALOG_TYPE_ALERT &&
                  owner->OwnedWorkspacePage(*ctx->second, live->session, tab_id, stamp);
              auto alert = base::DictValue().Set("type",
                  type == content::JAVASCRIPT_DIALOG_TYPE_ALERT ? "alert" :
                  type == content::JAVASCRIPT_DIALOG_TYPE_CONFIRM ? "confirm" : "prompt");
              alert.Set("disposition", dismiss ? "dismissed" : "requires-user");
              if (dismiss) {
                alert.Set("untrustedPageText", text.substr(0, 256));
              } else {
                // The renderer is blocked. Stop only this RPC after the dialog
                // callback unwinds. Stop returns unknown, never a no-op claim.
                base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
                    FROM_HERE, base::BindOnce(
                        [](std::weak_ptr<NavigationBinding> lease, std::string rpc,
                           std::string epoch, content::WeakDocumentPtr doc) {
                          const auto item = lease.lock();
                          auto* frame = doc.AsRenderFrameHostIfValid();
                          if (item && frame && item->rpc == rpc && item->workspace_actions &&
                              item->workspace_control_epoch == epoch &&
                              item->workspace_control_phase == "assistant" &&
                              PageDialogOpen(content::WebContents::FromRenderFrameHost(frame)))
                            item->workspace_actions->CancelRequest(rpc);
                        }, lease, rpc, control_epoch, native_document));
              }
              alerts->Append(std::move(alert));
              return dismiss;
            }, owner, cid, rpc, tab_id, stamp, native_document, control_epoch,
            std::weak_ptr<NavigationBinding>(binding), alerts));
  }
  auto action_document = initial.Clone();
  runner->Run(rpc, *action_tab, std::move(action_document), query,
      base::BindOnce([](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
          std::string window_id, std::string generation, std::string rpc,
          std::shared_ptr<NavigationBinding> binding, std::string tab_id, std::string stamp,
          content::WeakDocumentPtr native_document, base::DictValue initial,
          std::string epoch, std::shared_ptr<base::ListValue> alerts,
          base::ScopedClosureRunner watch,
          AssistantNativeChannel::Reply reply, base::DictValue action, std::string error) {
        if(action.FindInt("playwrightNode") && !action.contains("expectedValue") &&
           binding->rpc==rpc && binding->workspace_control_epoch==epoch && !binding->ended){
          binding->playwright_watch=std::move(watch);
          binding->playwright_alerts=alerts;
        }
        watch.RunAndReset();
        const bool matching = binding->rpc == rpc && binding->operation == "action";
        if (matching && owner) {
          const auto physical = owner->actions_.find(window_id);
          if (physical != owner->actions_.end() && physical->second.generation == generation &&
              physical->second.runner == binding->workspace_actions && physical->second.runner->ControlPauseRequested())
            binding->workspace_control_paused = true;
        }
        if (matching) {binding->rpc.clear(); binding->operation.clear();}
        if (!owner || !matching) {std::move(reply).Run({}, "canceled"); return;}
        if (error.empty()) {
          if (const auto* child = action.FindString("createdTabId"))
            owner->CommitWorkspaceClickChild(cid, *child);
        }
        if (!owner) {std::move(reply).Run({}, "canceled"); return;}
        const auto context = owner->contexts_.find(cid);
        const auto physical = owner->actions_.find(window_id);
        if (context == owner->contexts_.end() || physical == owner->actions_.end() ||
            physical->second.generation != generation || physical->second.runner != binding->workspace_actions ||
            !owner->RequestOwnerCurrent(*context->second, *binding)) {
          std::move(reply).Run({}, "canceled"); return;
        }
        if (!error.empty()) {std::move(reply).Run({}, error); return;}
        const bool owned = owner->WorkspaceControlTargetCurrent(*context->second, *binding, tab_id);
        const bool observed = action.FindString("status") && *action.FindString("status") == "observed";
        if (observed && (!owned || !owner->WorkspaceControlTargetCurrent(*context->second, *binding, tab_id, stamp) ||
            native_document.AsRenderFrameHostIfValid() !=
                context->second->tabs.at(tab_id)->tab->GetContents()->GetPrimaryMainFrame())) {
          std::move(reply).Run({}, "stale-document"); return;
        }
        auto result = base::DictValue().Set("version", 1).Set("operation", "action")
            .Set("actorGeneration", generation).Set("document", std::move(initial)).Set("action", std::move(action));
        if (!alerts->empty() && owned &&
            binding->workspace_control_phase == "assistant" &&
            binding->workspace_control_epoch == epoch &&
            context->second->workspace_control_owner.lock() == binding &&
            owner->WorkspaceControlTargetCurrent(*context->second, *binding, tab_id, stamp) &&
            native_document.AsRenderFrameHostIfValid() ==
                context->second->tabs.at(tab_id)->tab->GetContents()->GetPrimaryMainFrame()) {
          result.Set("pageAlerts", std::move(*alerts));
        }
        if (owned) result.Set("page", owner->WorkspacePageInfo(*context->second, tab_id));
        std::move(reply).Run(std::move(result), {});
      }, owner, cid, window_id, generation, rpc, binding, tab_id, stamp, native_document,
      std::move(initial), control_epoch, alerts, std::move(watch), std::move(reply)),
      /*background_value_control=*/query.FindString("operation") && *query.FindString("operation") == "fill",
      may_open_child, /*observed_shared_activation=*/false,
      /*workspace_hover=*/true, control_epoch);
  if (owner && binding->rpc == rpc)
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(FROM_HERE,
        base::BindOnce([](base::WeakPtr<AssistantBrowserBroker> owner, std::string rpc,
            std::shared_ptr<NavigationBinding> binding, std::shared_ptr<AssistantPageActions> runner) {
          if (owner && binding->rpc == rpc && binding->workspace_actions == runner) runner->CancelRequest(rpc);
        }, owner, rpc, binding, runner), kWorkspaceActionBudget);
}

void AssistantBrowserBroker::HandleWorkspace(
    WindowContext& context, const std::string& rpc, const base::DictValue& payload,
    AssistantNativeChannel::Reply reply) {
  const auto* surface = payload.FindString("surfaceId");
  const auto* session = payload.FindString("sessionId");
  const auto* request = payload.FindString("requestId");
  const auto* token = payload.FindString("token");
  const auto* operation = payload.FindString("operation");
  const auto* target_id = payload.FindString("targetId");
  const auto* stamp = payload.FindString("targetStamp");
  const auto* url = payload.FindString("url");
  const auto* selection = payload.FindString("expectedSelectionStamp");
  const auto* query = payload.FindDict("query");
  const auto* control_epoch = payload.FindString("controlEpoch");
  const auto* guid = payload.FindString("guid");
  const auto* action = query ? query->FindString("operation") : nullptr;
  const bool click = operation && *operation == "action" && action && *action == "click";
  // A sequential sender waits for the press acknowledgement before sending
  // the release. Reject it before creating an input grant for paired clicks.
  if (!Identifier(surface) || !Identifier(session) || !Identifier(request) || !Identifier(token) || !operation ||
      (click ? payload.FindInt("clickProtocol") != 1 : payload.contains("clickProtocol")) ||
      (payload.contains("controlEpoch") && !Identifier(control_epoch)) ||
      (*operation=="workpage-pipe" ? !Exact(payload,{"contextId","surfaceId","sessionId","requestId","token","operation","targetId","targetStamp","controlEpoch","query"})
      : *operation=="finish-input" ? !Exact(payload,{"contextId","surfaceId","sessionId","requestId","token","operation","playwrightSession","controlEpoch"})
      : (*operation == "list" || *operation == "control" || *operation == "adopt_current") ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token", "operation"}, {"controlEpoch"})
      : *operation == "open" ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token", "operation", "url"}, {"controlEpoch"})
      : *operation == "download_status" ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token", "operation", "guid"}, {"controlEpoch"})
      : *operation == "download" ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token", "operation", "targetId", "targetStamp"}, {"controlEpoch", "url"})
      : *operation == "navigate" ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token", "operation", "targetId", "targetStamp", "url"}, {"controlEpoch"})
      : *operation == "workpage-gesture" ? !Exact(payload, {"contextId","surfaceId","sessionId","requestId","token","operation","targetId","targetStamp","controlEpoch","query","playwrightSession"})
      : (*operation == "read" || *operation == "action") ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token", "operation", "targetId", "targetStamp", "query"}, {"controlEpoch", "playwrightSession", "clickProtocol"})
      : *operation == "show" ? !Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "token", "operation", "targetId", "targetStamp", "expectedSelectionStamp"}, {"controlEpoch"}) : true) ||
      (*operation != "finish-input" && *operation != "list" && *operation != "control" && *operation != "adopt_current" && *operation != "open" && *operation != "download_status" && (!Identifier(target_id) || !Identifier(stamp))) ||
      (*operation == "download_status" && !Identifier(guid)) ||
      (*operation == "download" && payload.contains("url") && !url) ||
      (*operation == "read" && (!query || !ValidPageTextQuery(*query))) ||
      (*operation == "action" && (!query || !AssistantPageActions::ValidWorkspaceQuery(*query))) ||
      (*operation == "show" && !Identifier(selection))) {std::move(reply).Run({}, "protocol-error"); return;}
  const auto entry = context.navigations.find(*request);
  if (entry == context.navigations.end() || entry->second->IsSourceBound() || entry->second->surface != *surface ||
      entry->second->session != *session || entry->second->token != *token || !RequestOwnerCurrent(context, *entry->second)) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  auto binding = entry->second;
  const auto controller = context.workspace_control_owner.lock();
  if (controller && controller != binding && RequestOwnerCurrent(context, *controller)) {
    std::move(reply).Run({}, "unavailable"); return;
  }
  if (*operation=="finish-input") {
    const auto* proof=payload.FindString("playwrightSession");
    if(!proof || *proof!=binding->playwright_proof || !binding->playwright_input ||
       controller!=binding || !control_epoch || *control_epoch!=binding->workspace_control_epoch) {
      std::move(reply).Run({},"control-changed");return;
    }
    auto& progress=*binding->playwright_input;
    progress.revoked=true;
    if (binding->private_page) binding->private_page->Revoke();
    binding->playwright_watch.RunAndReset();
    const bool stopped = progress.Done();
    const bool acknowledged = stopped && !progress.failed &&
        (progress.expected_clicks > 0 ? progress.upAck == progress.expected_clicks
                                      : progress.imeAck);
    auto receipt=base::DictValue().Set("inputStopped",stopped).Set("acknowledged",acknowledged);
    if(binding->playwright_alerts && !binding->playwright_alerts->empty())
      receipt.Set("pageAlerts",binding->playwright_alerts->Clone());
    std::move(reply).Run(std::move(receipt),{});
    return;
  }
  if (*operation == "control") {
    if (control_epoch || !ClaimWorkspaceControl(context, binding)) {std::move(reply).Run({}, "unavailable"); return;}
    std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "control")
        .Set("epoch", binding->workspace_control_epoch).Set("phase", binding->workspace_control_phase), {}); return;
  }
  if (*operation == "action" && query && query->FindString("operation") &&
      *query->FindString("operation") == "hover" &&
      (controller != binding || !control_epoch ||
       *control_epoch != binding->workspace_control_epoch ||
       binding->workspace_control_phase != "assistant")) {
    std::move(reply).Run({}, "control-changed"); return;
  }
  if (controller == binding && *operation != "list" && *operation != "download_status" &&
      (!control_epoch || *control_epoch != binding->workspace_control_epoch || binding->workspace_control_phase != "assistant")) {
    std::move(reply).Run({}, "control-changed"); return;
  }
  if (control_epoch && (controller != binding || *control_epoch != binding->workspace_control_epoch)) {
    std::move(reply).Run({}, "control-changed"); return;
  }

  if (*operation=="workpage-pipe") {
    const auto* id=query?query->FindString("id"):nullptr;
    const auto* batch=query?query->FindList("batch"):nullptr;
    if (!Identifier(id) || !batch || !control_epoch || controller!=binding ||
        binding->workspace_stop_pending || binding->workspace_control_paused ||
        !WorkspaceTargetCurrent(context,*binding,*target_id,*stamp) ||
        !WorkspaceControlTargetCurrent(context,*binding,*target_id,*stamp)) {
      std::move(reply).Run({},"scope-mismatch"); return;
    }
    auto* contents=context.tabs.at(*target_id)->tab->GetContents();
    auto& pipe=binding->private_page;
    if(query->FindBool("begin").value_or(false)){
      if(pipe && binding->playwright_input && !binding->playwright_input->Done()){
        std::move(reply).Run({},"unavailable");return;
      }
      pipe=std::make_unique<PrivateWorkpage>(*id,*control_epoch,contents);
    }
    if(!pipe || !pipe->Matches(*id,*control_epoch,contents)){
      std::move(reply).Run({},"stale-document");return;
    }
    base::DictValue result;
    if(query->FindBool("end").value_or(false)) pipe.reset();
    else if(!pipe->Exchange(*batch,result,binding->playwright_proof)){
      pipe.reset();std::move(reply).Run({},"unavailable");return;
    }
    std::move(reply).Run(std::move(result),{});return;
  }
  // Each tab consumes only its own proof. A second open must not overwrite
  // the first page while the model is gathering several sources.
  std::optional<NavigationBinding::FirstRead> first;
  if (target_id) {
    auto node = binding->first_reads.extract(*target_id);
    if (!node.empty()) first.emplace(std::move(node.mapped()));
  }
  if (*operation == "download" || *operation == "download_status") {
    // Readback grants no page access; item ownership survives the old page/RID.
    auto download_reply = base::BindOnce([](std::string operation,
        AssistantNativeChannel::Reply done, base::DictValue result, std::string error) {
      if (!error.empty()) {std::move(done).Run({}, error); return;}
      std::move(done).Run(base::DictValue().Set("version", 1).Set("operation", operation)
          .Set("download", std::move(result)), {});
    }, *operation, std::move(reply));
    if (*operation == "download_status") {
      ReplyDownloadStatus(context, *session, *guid, std::move(download_reply)); return;
    }
    if (controller != binding || !control_epoch || binding->workspace_control_phase != "assistant") {
      std::move(download_reply).Run({}, "control-changed"); return;
    }
    if (!OwnedWorkspacePage(context, *session, *target_id, *stamp)) {
      std::move(download_reply).Run({}, "stale-document"); return;
    }
    if (BrowserMutationPending(context) || binding->workspace_control_paused || binding->workspace_stop_pending) {
      std::move(download_reply).Run({}, "unavailable"); return;
    }
    auto* contents = context.tabs.at(*target_id)->tab->GetContents();
    StartResourceDownload(context, *session, *target_id, *contents, url, std::move(download_reply)); return;
  }
  if (*operation == "list") {
    base::ListValue pages;
    for (const auto& [id, row] : context.tabs) if (WorkspaceTargetCurrent(context, *binding, id)) {
      if (pages.size() == kMaxWorkspaceTabs) {std::move(reply).Run({}, "unavailable"); return;}
      pages.Append(WorkspacePageInfo(context, id));
    }
    std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "list")
        .Set("selectionStamp", context.selection_stamp).Set("pages", std::move(pages)), {}); return;
  }
  if (*operation == "adopt_current") {
    if (controller != binding) {std::move(reply).Run({}, "control-changed"); return;}
    AdoptCurrentWorkspacePage(context, binding, std::move(reply)); return;
  }
  if (*operation != "open" && !WorkspaceTargetCurrent(context, *binding, *target_id, *stamp)) {
    // An initial, unversioned read may request fresh coordinates once.
    // Validate the new stamp independently. Extraction still requires a new
    // RPC and passes the ordinary document, lease and control checks.
    if (*operation == "read" && first && controller == binding && control_epoch &&
        *control_epoch == first->epoch &&
        *stamp == first->original && first->current != *stamp &&
        query->FindInt("offset") == 0 && !query->contains("contentVersion") &&
        !query->contains("sectionIndex") && !BrowserMutationPending(context) &&
        !binding->workspace_control_paused && !binding->workspace_stop_pending &&
        OwnedWorkspacePage(context, *session, *target_id, first->current)) {
      auto* contents = context.tabs.at(*target_id)->tab->GetContents();
      if (first->document.AsRenderFrameHostIfValid() == contents->GetPrimaryMainFrame() &&
          contents->GetLastCommittedURL() == first->url && contents->GetVisibleURL() == first->url) {
        auto page = WorkspacePageInfo(context, *target_id);
        if (page.FindString("documentId")) {
          std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "read")
              .Set("dispatch", "not-dispatched").Set("failureCode", "stale-document")
              .Set("targetStamp", *stamp).Set("page", std::move(page)), {});
          return;
        }
      }
    }
    if (*operation == "action" && *query->FindString("operation") != "observe") {
      // This target preflight precedes HandleWorkspaceAction and Actor::Run.
      // Do not generalize this fact to a later Actor error or cancellation.
      std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "action")
          .Set("dispatch", "not-dispatched").Set("failureCode", "stale-document")
          .Set("targetId", *target_id).Set("targetStamp", *stamp), {}); return;
    }
    std::move(reply).Run({}, "stale-document"); return;
  }
  if (*operation == "action" || *operation == "workpage-gesture") {
    if (!query) {std::move(reply).Run({},"protocol-error");return;}
    if(binding->playwright_input && (!binding->playwright_input->revoked || !binding->playwright_input->Done())){
      std::move(reply).Run({},"unavailable");return;
    }
    const auto* op=query->FindString("operation");
    const bool gesture = *operation == "workpage-gesture";
    if (gesture && (!op || (*op!="move" && *op!="wheel" && *op!="key") ||
        !Exact(*query,{"operation"},{"key"}) || (*op=="key")!=query->contains("key") ||
        !WorkspaceControlTargetCurrent(context,*binding,*target_id,*stamp) ||
        binding->workspace_stop_pending || binding->workspace_control_paused)) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    if (op && (gesture || *op=="click" || *op=="fill" || *op=="drag")) {
      const auto* proof=payload.FindString("playwrightSession");
      if (!proof || proof->size()!=32 || !control_epoch || controller!=binding) {
        std::move(reply).Run({}, "scope-mismatch");return;
      }
      auto* wc=context.tabs.at(*target_id)->tab->GetContents();
      auto guard=base::BindRepeating([](base::WeakPtr<AssistantBrowserBroker> owner,
          std::weak_ptr<NavigationBinding> lease, std::string cid,std::string id,std::string stamp,
          std::string epoch,content::WeakDocumentPtr document,GURL url,content::RenderWidgetHost* widget){
        auto live=lease.lock();
        auto* frame=document.AsRenderFrameHostIfValid();
        if(!owner || !live || !frame || live->workspace_control_epoch!=epoch ||
           live->workspace_control_phase!="assistant" || live->workspace_stop_pending ||
           live->workspace_control_paused || frame->GetRenderWidgetHost()!=widget ||
           frame->GetLastCommittedURL()!=url)return false;
        auto it=owner->contexts_.find(cid);
        if(it==owner->contexts_.end())return false;
        auto& ctx=*it->second;
        return ctx.workspace_control_owner.lock()==live &&
            owner->WorkspaceTargetCurrent(ctx,*live,id,stamp) &&
            owner->WorkspaceControlTargetCurrent(ctx,*live,id,stamp) &&
            ctx.tabs.at(id)->tab->GetContents()->GetPrimaryMainFrame()==frame;
      },weak_factory_.GetWeakPtr(),std::weak_ptr<NavigationBinding>(binding),context.id,*target_id,
        *stamp,*control_epoch,wc->GetPrimaryMainFrame()->GetWeakDocumentPtr(),wc->GetLastCommittedURL());
      if (gesture) {
        const auto* key = query->FindString("key");
        if (*op=="key" && (!key || (*key!="ArrowLeft" && *key!="ArrowRight" &&
            *key!="ArrowUp" && *key!="ArrowDown" && *key!="Home" &&
            *key!="End" && *key!="PageUp" && *key!="PageDown"))) {
          std::move(reply).Run({},"invalid-target");return;
        }
        auto progress=std::make_shared<content::workpage_input::Progress>();
        if (!binding->private_page || !binding->private_page->Arm(*proof,
            content::workpage_input::Authorization{base::TimeTicks::Now()+base::Seconds(6),
            std::move(guard),false,0,0,false,key?*key:"",progress,*op})) {
          std::move(reply).Run({},"unavailable");return;
        }
        binding->playwright_input=std::move(progress);
        binding->playwright_proof=*proof;
        std::move(reply).Run(base::DictValue().Set("armed",true),{});return;
      }
      reply=base::BindOnce([](AssistantNativeChannel::Reply next, std::shared_ptr<NavigationBinding> lease,std::string proof,
            content::workpage_input::Authorization grant,base::DictValue result,std::string error){
          auto* target=result.FindDict("action");
          if(error.empty() && target && target->FindInt("playwrightNode")) {
            grant.node = *target->FindInt("playwrightNode");
            auto progress = grant.progress;
            const bool typing = grant.typing;
            if (!lease->private_page ||
                !lease->private_page->Arm(proof, std::move(grant))) {
              std::move(next).Run({}, "unavailable");
              return;
            }
            if (typing) lease->playwright_alerts.reset();
            lease->playwright_input = std::move(progress);
            lease->playwright_proof = proof;
          }
          std::move(next).Run(std::move(result),std::move(error));
        },std::move(reply),binding,*proof,content::workpage_input::Authorization{
          base::TimeTicks::Now()+base::Seconds(6),std::move(guard),*op=="fill",0,query->FindInt("clickCount").value_or(1),
          query->FindString("button")&&*query->FindString("button")=="right",
          query->FindString("text")?*query->FindString("text"):"",
          std::make_shared<content::workpage_input::Progress>(),*op=="drag"?"drag":""});
    }
    HandleWorkspaceAction(context, rpc, binding, *target_id, *stamp, *query, std::move(reply)); return;
  }
  if (*operation == "read") {
    if (reads_.contains(rpc) || reads_.size() >= 16) {std::move(reply).Run({}, "unavailable"); return;}
    std::string reason; auto document = TabDocument(context, *target_id, reason);
    if (!document) {std::move(reply).Run({}, reason); return;}
    auto* contents = document->tab->GetContents();
    if (contents->GetController().GetPendingEntry() || !contents->GetPrimaryMainFrame()->IsDOMContentLoaded()) {
      std::move(reply).Run({}, "page-loading"); return;
    }
    auto read = std::make_unique<ReadRequest>(); read->context_id = context.id;
    read->session_id = *session; read->request_id = *request; read->workspace =
        ReadRequest::Workspace{binding, *stamp, control_epoch ? *control_epoch : std::string()};
    read->document = std::move(document); read->query = query->Clone(); read->reply = std::move(reply);
    reads_.emplace(rpc, std::move(read)); StartReadExtraction(rpc, contents); return;
  }
  if (*operation == "show") {
    if (context.selection_stamp != *selection) {std::move(reply).Run({}, "stale-document"); return;}
    // Watching is a synchronous presentation transaction. It must not occupy
    // or rewrite an in-flight action's rpc, target, observer or reply slot.
    const std::string id = *target_id, target_stamp = *stamp;
    auto show = base::DictValue().Set("contextId", context.id).Set("surfaceId", *surface).Set("sessionId", *session)
        .Set("viewStamp", std::get<NavigationBinding::ViewOwner>(binding->request_owner).stamp)
        .Set("operation", "show").Set("targetId", id).Set("targetStamp", target_stamp);
    HandleWorkspacePreview(context, rpc, show, base::BindOnce(
        [](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
           std::shared_ptr<NavigationBinding> binding, AssistantNativeChannel::Reply reply,
           std::string id, std::string stamp,
           base::DictValue shown, std::string error) {
          // A synchronous activation observer can revoke/close the target
          // after selection. Preserve the existing honest navigation receipt.
          if (error == "stale-document") {
            if (!owner) {std::move(reply).Run({}, "canceled"); return;}
            const auto live = owner->contexts_.find(cid);
            if (live == owner->contexts_.end()) {std::move(reply).Run({}, "canceled"); return;}
            std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "show")
                .Set("selectionStamp", live->second->selection_stamp)
                .Set("dispatch", "dispatched").Set("navigation", base::DictValue().Set("status", "not-requested"))
                .Set("presentation", base::DictValue().Set("status", "unknown")), {}); return;
          }
          if (!error.empty()) {std::move(reply).Run({}, error); return;}
          if (!owner) {std::move(reply).Run({}, "canceled"); return;}
          const auto context = owner->contexts_.find(cid);
          if (context == owner->contexts_.end() || !owner->RequestOwnerCurrent(*context->second, *binding)) {
            std::move(reply).Run({}, "canceled"); return;
          }
          std::move(reply).Run(base::DictValue().Set("version", 1).Set("operation", "show")
              .Set("dispatch", "dispatched").Set("targetId", id).Set("targetStamp", stamp)
              .Set("selectionStamp", context->second->selection_stamp)
              .Set("navigation", base::DictValue().Set("status", "not-requested"))
              .Set("presentation", base::DictValue().Set("status", "shown")), {});
        }, weak_factory_.GetWeakPtr(), context.id, binding, std::move(reply), id, target_stamp));
    return;
  }
  const GURL destination(url ? *url : std::string());
  if (!url || url->empty() || url->size() > 4096 || !destination.is_valid() ||
      !destination.SchemeIsHTTPOrHTTPS() || destination.has_username() || destination.has_password() ||
      std::ranges::any_of(*url, [](char ch) {return base::IsAsciiControl(ch);})) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  if (*operation == "navigate" && (!EnrollWorkspaceTarget(context, binding, *target_id) ||
      !WorkspaceTargetCurrent(context, *binding, *target_id, *stamp))) {
    std::move(reply).Run({}, "control-changed"); return;
  }
  // Enroll updates the original control UI and may synchronously reenter.
  // Acquire the physical runner only after it returns, then recheck admission.
  const auto active = actions_.find(context.window_id);
  // Acknowledged page handoff retains its grant for a future observation.
  // Browser navigation may retire that exact target without granting input or
  // consuming the observation grant; StopWorkspaceActor still owns its ACK.
  const bool stopped_handoff = *operation == "navigate" && active != actions_.end() &&
      WorkspaceActorCurrent(context, *binding) && !active->second.runner->ControlPauseRequested() &&
      active->second.runner->NavigationInputStopped() &&
      active->second.runner->NavigationTarget(binding->session) == *target_id;
  if (binding->workspace_control_paused || BrowserMutationPending(context) || binding->workspace_stop_pending ||
      (active != actions_.end() && !active->second.runner->idle() &&
       (!WorkspaceActorCurrent(context, *binding) ||
        (!active->second.runner->CanRetireForBrowserNavigation() && !stopped_handoff)))) {
    std::move(reply).Run({}, "unavailable"); return;
  }
  binding->rpc = rpc; binding->operation = *operation; binding->reply = std::move(reply);
  binding->created = false; binding->dispatched = false;
  const auto owner = weak_factory_.GetWeakPtr(); const std::string cid = context.id;
  if (active != actions_.end() && !active->second.runner->idle()) {
    StopWorkspaceActor(cid, binding, base::BindOnce(
        [](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
           std::shared_ptr<NavigationBinding> binding, std::string rpc, base::DictValue payload, bool stopped) {
          if (!owner || binding->rpc != rpc) return;
          if (!stopped) {owner->FinishWorkspaceOperation(cid, binding, rpc, "not-requested"); return;}
          owner->StartWorkspaceOperation(cid, binding, rpc, payload);
        }, owner, cid, binding, rpc, payload.Clone()));
    return;
  }
  StartWorkspaceOperation(cid, binding, rpc, payload);
}

void AssistantBrowserBroker::StartWorkspaceOperation(
    const std::string& context_id, const std::shared_ptr<NavigationBinding>& binding,
    const std::string& rpc, const base::DictValue& payload) {
  const auto found = contexts_.find(context_id);
  if (found == contexts_.end() || binding->rpc != rpc) return;
  auto& context = *found->second;
  if (!RequestOwnerCurrent(context, *binding)) {
    FinishWorkspaceOperation(context_id, binding, rpc, "not-requested"); return;
  }
  const bool open = binding->operation == "open";
  const auto* target_id = payload.FindString("targetId");
  const auto* stamp = payload.FindString("targetStamp");
  const GURL destination(*payload.FindString("url"));
  if (!open && !WorkspaceTargetCurrent(context, *binding, *target_id, *stamp)) {
    FinishWorkspaceOperation(context_id, binding, rpc, "not-requested"); return;
  }
  auto window = context.window;
  if (open) {
    const size_t count = WorkspaceCreationSlots(context, *binding);
    if (count >= kMaxWorkspaceTabs || window->GetTabStripModel()->count() == 0 || !window->GetActiveTabInterface()) {
      FinishWorkspaceOperation(context_id, binding, rpc, "not-requested"); return;
    }
  }
  const auto owner = weak_factory_.GetWeakPtr();
  const auto current = [&]() -> WindowContext* {
    if (!owner || !window || binding->rpc != rpc || binding->workspace_control_phase != "assistant") return nullptr;
    const auto found = contexts_.find(context_id);
    if (found == contexts_.end() || found->second->window.get() != window.get() || !RequestOwnerCurrent(*found->second, *binding)) return nullptr;
    const auto physical = actions_.find(found->second->window_id);
    return physical == actions_.end() || physical->second.runner->idle() ? found->second.get() : nullptr;
  };
  binding->starting = true;
  base::ScopedClosureRunner finish_start(base::BindOnce(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string id, std::shared_ptr<NavigationBinding> binding) {
        binding->FinishStarting(std::move(owner), std::move(id));
      }, owner, context_id, binding));
  AssistantTabData::CreationScope creation_scope;
  if (open) {
    binding->dispatched = true;
    auto page = InsertWorkspacePage(window, [&] {return current() != nullptr;});
    if (!page || !page->tab || !page->contents || !window) {
      if (owner) FinishWorkspaceOperation(context_id, binding, rpc, "unknown"); return;
    }
    const std::string id = TabId(page->tab.get());
    // Record irreversible creation, even when a nested callback ended its
    // request. Only a still-current, pristine creation gets workspace ownership.
    AssistantTabData::Creation fact;
    fact.kind = "assistant-task"; fact.user_initiated = false; fact.source_kind = "browser-workspace";
    fact.source_session_id = binding->session; fact.source_request_id = binding->request;
    const bool pristine = WorkspacePageStillPristine(*page, *window);
    auto* initial = current();
    std::string initial_stamp;
    if (initial) {
      const auto tracked = initial->tabs.find(id);
      if (tracked != initial->tabs.end()) initial_stamp = tracked->second->linked_read_stamp;
    }
    auto* data = AssistantTabData::GetOrCreateForWebContents(page->contents.get());
    if (initial && !initial_stamp.empty() && pristine) data->SetWorkspaceCreation(fact); else data->SetCreation(std::move(fact));
    auto* live = current();
    if (!live || !WorkspacePageStillPristine(*page, *window) || !WorkspaceTargetCurrent(*live, *binding, id, initial_stamp)) {
      if (owner) FinishWorkspaceOperation(context_id, binding, rpc, "unknown"); return;
    }
    auto* strip = window->GetTabStripModel();
    if (!strip->SupportsTabGroups()) {
      FinishWorkspaceOperation(context_id, binding, rpc, "unknown"); return;
    }
    std::erase_if(live->workspace_groups, [&](const auto& row) {
      return !strip->group_model()->ContainsTabGroup(row.second);
    });
    std::optional<tab_groups::TabGroupId> existing_group;
    const auto cached = live->workspace_groups.find(binding->session);
    if (cached != live->workspace_groups.end()) {
      // Do not reclaim a group the user reused after moving all work pages
      // elsewhere. A retained same-chat page is only a presentation anchor.
      for (const auto& [other_id, row] : live->tabs) {
        if (other_id != id && AssociatedWorkspacePage(*live, binding->session, other_id) &&
            row->tab->GetGroup() == cached->second) {
          existing_group = cached->second; break;
        }
      }
    }
    const auto group = GroupWorkspacePage(*page, window, existing_group, [&] {
      auto* scope = current();
      return scope && WorkspaceTargetCurrent(*scope, *binding, id, initial_stamp);
    });
    live = current();
    if (!group || !live || !WorkspacePageStillPristine(*page, *window) ||
        !WorkspaceTargetCurrent(*live, *binding, id, initial_stamp)) {
      if (owner) FinishWorkspaceOperation(context_id, binding, rpc, "unknown"); return;
    }
    live->workspace_groups.insert_or_assign(binding->session, *group);
    binding->target = page->tab; binding->target_contents = page->contents; binding->target_id = id; binding->created = true;
  } else {
    binding->target = context.tabs.at(*target_id)->tab; binding->target_contents = binding->target->GetContents()->GetWeakPtr();
    binding->target_id = *target_id;
  }
  auto* live = current();
  if (!live || !WorkspaceTargetCurrent(*live, *binding, binding->target_id, open ? std::string() : *stamp)) {
    if (owner) FinishWorkspaceOperation(context_id, binding, rpc, "unknown"); return;
  }
  auto contents = binding->target_contents;
  binding->pending_source_document = contents->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  binding->pending_source_url = contents->GetLastCommittedURL();
  const auto control_epoch = binding->workspace_control_epoch;
  const auto native_document = binding->pending_source_document;
  const auto actual_target = binding->target_id;
  UpdateWorkspaceControl(context_id, binding);
  live = current();
  if (!live || !contents || !binding->target || binding->target_id != actual_target ||
      binding->target->GetContents() != contents.get() || binding->workspace_control_epoch != control_epoch ||
      !native_document.AsRenderFrameHostIfValid() ||
      contents->GetPrimaryMainFrame() != native_document.AsRenderFrameHostIfValid() ||
      !WorkspaceTargetCurrent(*live, *binding, actual_target, open ? std::string() : *stamp)) {
    if (owner) FinishWorkspaceOperation(context_id, binding, rpc, "not-requested"); return;
  }
  binding->deadline = base::TimeTicks::Now() + base::Seconds(8); binding->dispatched = true;
  content::NavigationController::LoadURLParams params(destination);
  params.transition_type = ui::PAGE_TRANSITION_AUTO_TOPLEVEL;
  // Workspace open/navigate carries no user gesture to save a file. Keep
  // attachment responses (including redirects) on the explicit download path.
  params.download_policy.SetDisallowed(blink::NavigationDownloadType::kNoGesture);
  auto handle = contents->GetController().LoadURLWithParams(params);
  live = current();
  if (!live || !contents || !binding->target || !handle || handle->GetWebContents() != contents.get() ||
      !WorkspaceTargetCurrent(*live, *binding, binding->target_id)) {
    if (owner && handle && contents && binding->rpc == rpc && !binding->ended &&
        binding->workspace_control_phase == "taking" && handle->GetWebContents() == contents.get()) {
      binding->handle = handle; binding->navigation_id = handle->GetNavigationId();
      binding->workspace_takeover_navigation_pending = true;
      binding->observer = std::make_unique<NavigationObserver>(contents.get(), owner, context_id, binding, handle->GetNavigationId());
      CancelOwnedNavigation(handle);
      return; // Real navigation finish, not queued cancellation, releases taking.
    }
    CancelOwnedNavigation(std::move(handle));
    if (owner) FinishWorkspaceOperation(context_id, binding, rpc, "unknown"); return;
  }
  binding->handle = handle; binding->navigation_id = handle->GetNavigationId();
  binding->observer = std::make_unique<NavigationObserver>(contents.get(), owner, context_id, binding, handle->GetNavigationId());
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(FROM_HERE,
      base::BindOnce([](base::WeakPtr<AssistantBrowserBroker> owner, std::string id,
                       std::shared_ptr<NavigationBinding> binding, std::string rpc) {
        if (owner && binding->rpc == rpc) owner->FinishWorkspaceOperation(id, binding, rpc, "unknown");
      }, owner, context_id, binding, rpc), base::Seconds(8));
}

void AssistantBrowserBroker::HandleConversationView(
    WindowContext& context, const base::DictValue& payload,
    AssistantNativeChannel::Reply reply) {
  const auto* operation = payload.FindString("operation");
  const auto* surface_id = payload.FindString("surfaceId");
  const bool seed = operation && *operation == "seed";
  const bool select = seed || (operation && *operation == "select");
  const auto* source_value = payload.Find("currentSource");
  const auto* source = payload.FindDict("currentSource");
  if (!operation || (*operation != "state" && !select) ||
      !Identifier(surface_id) ||
      !(seed ? Exact(payload, {"contextId", "surfaceId", "operation",
                               "sessionId", "expectedStamp", "currentSource"})
        : select ? Exact(payload, {"contextId", "surfaceId", "operation",
                                "sessionId", "expectedStamp"})
               : Exact(payload, {"contextId", "surfaceId", "operation"})) ||
      (seed && (!source_value || (!source_value->is_none() && (!source ||
          !Exact(*source, {"sourceId", "sourceStamp", "expectedSelectionStamp"}) ||
          !Identifier(source->FindString("sourceId")) ||
          !Identifier(source->FindString("sourceStamp")) ||
          !Identifier(source->FindString("expectedSelectionStamp"))))))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const auto surface = surfaces_.find(*surface_id);
  auto window = context.window;
  if (surface == surfaces_.end() || !surface->second->confirmed ||
      !surface->second->visible || surface->second->context_id != context.id ||
      !profile_ || !profile_->IsRegularProfile() || !window ||
      window->IsDeleteScheduled() || window->GetProfile() != profile_ ||
      window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  const std::string context_id = context.id;
  bool changed = false;
  std::string seeded_tab;
  base::OnceClosure notify_seed;
  std::set<std::pair<std::string, std::string>> retired_epochs;
  if (select) {
    const auto* session = payload.FindString("sessionId");
    const auto* expected = payload.FindString("expectedStamp");
    // Official same-Profile SID existence is checked by the trusted Host
    // adapter. Identifier syntax here never grants page access or input.
    if (!Identifier(session) || !expected ||
        !base::Uuid::ParseLowercase(*expected).is_valid()) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    // Compare first, including same-SID CAS: ABA/hide must retire old stamps.
    if (*expected != surface->second->conversation_stamp) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    if (seed) {
      bool collision = *session == context.conversation_session || context.grants.contains(*session);
      for (const auto& [id, row] : context.tabs) if (row->tab) {
        const auto* data = AssistantTabData::FromWebContents(row->tab->GetContents());
        if (data && (data->binding() == *session || data->shared().contains(*session))) collision = true;
      }
      if (collision || context.grants.size() >= 64 ||
          context.permission_revision == std::numeric_limits<int>::max()) {
        std::move(reply).Run({}, "unavailable"); return;
      }
    }
    if (*session != context.conversation_session) {
      if (context.catalog_revision == std::numeric_limits<int>::max()) {
        std::move(reply).Run({}, "unavailable"); return;
      }
      // Another Surface cannot bypass the UI's running-turn gate. Ended RID
      // tombstones remain only for replay rejection. A seed also excludes live
      // Source owners and physical stopping/input; it must not interrupt them.
      if (std::ranges::any_of(context.navigations, [&](const auto& entry) {
            return (seed || !entry.second->IsSourceBound()) &&
                RequestOwnerCurrent(context, *entry.second);
          }) || (seed && (BrowserMutationPending(context) ||
              (actions_.contains(context.window_id) &&
               !actions_.at(context.window_id).runner->idle())))) {
        std::move(reply).Run({}, "busy"); return;
      }
      if (seed) {
        WindowContext::Grant next;
        next.DisableInitialObservationRecovery();
        auto* active = window->GetActiveTabInterface();
        const auto row = source ? context.tabs.find(*source->FindString("sourceId")) : context.tabs.end();
        // The gesture's actual page may have changed while Host created Y.
        // Select Y without seeding; never substitute the new current page.
        if (source && context.selection_stamp == *source->FindString("expectedSelectionStamp") &&
            row != context.tabs.end() && row->second->tab && row->second->tab.get() == active &&
            active->GetProfile() == profile_ && active->GetBrowserWindowInterface() == window.get() &&
            active->GetContents() && window->GetTabStripModel()->GetIndexOfWebContents(active->GetContents()) >= 0 &&
            row->second->linked_read_stamp == *source->FindString("sourceStamp")) {
          auto* data = AssistantTabData::GetOrCreateForWebContents(active->GetContents());
          if (data->shared().size() >= 64) {
            std::move(reply).Run({}, "unavailable"); return;
          }
          seeded_tab = row->first;
          next.AddPin(seeded_tab);
          std::string reason;
          if (auto document = TabDocument(context, seeded_tab, reason))
            next.documents.emplace(seeded_tab, document->value.Clone());
          notify_seed = data->CommitSharedMetadata(*session, true);
        }
        // Even an empty seed is committed once; replay cannot revive it.
        next.revision = ++context.permission_revision;
        context.grants.emplace(*session, std::move(next));
      }
      changed = true;
      // Commit all window selection facts before any preview/retirement
      // callback can reenter. Surface visibility still rotates only itself.
      context.conversation_session = *session;
      // The passive catalog now carries this SID. Ordinary routing still
      // changes no grants, but old catalog pages cannot share its revision.
      if (!seed) ++context.catalog_revision;
      for (auto& [id, candidate] : surfaces_)
        if (candidate->context_id == context.id) {
          retired_epochs.emplace(id, candidate->conversation_stamp);
          candidate->conversation_stamp =
              base::Uuid::GenerateRandomV4().AsLowercaseString();
        }
    }
  }
  const auto& view = *surface->second;
  auto result = base::DictValue()
      .Set("sessionId", context.conversation_session.empty()
                            ? base::Value() : base::Value(context.conversation_session))
      .Set("stamp", view.conversation_stamp);
  if (seed) result.Set("seededTabId", seeded_tab.empty() ? base::Value() : base::Value(seeded_tab));
  const auto weak = weak_factory_.GetWeakPtr();
  if (changed && seed) Changed(context_id);
  else if (changed && context.workspace_preview) context.workspace_preview->CheckCurrent();
  if (!weak || !contexts_.contains(context_id) ||
      contexts_.at(context_id).get() != &context) {
    std::move(reply).Run({}, "canceled"); return;
  }
  if (changed) RetireNavigations(context, [&](const NavigationBinding& binding) {
    const auto* owner = std::get_if<NavigationBinding::ViewOwner>(&binding.request_owner);
    return owner && retired_epochs.contains({binding.surface, owner->stamp});
  });
  if (!weak) { std::move(reply).Run({}, "canceled"); return; }
  // Metadata notification is last: it may open a lease for the new epoch or
  // destroy the Broker. Only local values and the independent reply follow it.
  if (notify_seed) std::move(notify_seed).Run();
  // Ordinary select remains routing-only; its legacy grants are unchanged.
  std::move(reply).Run(std::move(result), {});
}

void AssistantBrowserBroker::OpenUserLink(
    WindowContext& context, const std::string& session,
    const std::string& view_surface, const GURL& url,
    base::RepeatingCallback<bool()> authorized, AssistantNativeChannel::Reply reply) {
  auto window = context.window;
  if (!authorized.Run() || !profile_ || !profile_->IsRegularProfile() || !window ||
      window->IsDeleteScheduled() || window->GetProfile() != profile_) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  auto* model = window->GetTabStripModel();
  auto* source = window->GetActiveTabInterface();
  if (!model || !source || source->GetProfile() != profile_ ||
      source->GetBrowserWindowInterface() != window.get() || !source->GetContents() ||
      model->GetIndexOfWebContents(source->GetContents()) < 0) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  auto* physical = PrepareActionRunner(context, false, true);
  const auto control = context.workspace_control_owner.lock();
  // A user link changes presentation, not the Actor's work document. As with
  // showing a work-page preview, a settled Actor for this exact View can keep
  // working in the background. In-flight input, handoff and other owners still
  // require the existing physical gate; legacy Source clicks get no exception.
  const bool settled_actor = physical && !view_surface.empty() && control &&
      control->surface == view_surface && control->session == session &&
      control->workspace_actions == physical->runner &&
      control->workspace_control_phase == "assistant" &&
      !control->workspace_stop_pending && WorkspaceActorCurrent(context, *control) &&
      physical->runner->CanRetireForBrowserNavigation();
  if (!physical || BrowserMutationPending(context) ||
      (!physical->runner->idle() && !settled_actor)) {
    std::move(reply).Run({}, "unavailable"); return;
  }
  physical->ui_showing = true;
  const auto owner = weak_factory_.GetWeakPtr();
  const auto window_id = context.window_id, cid = context.id;
  const std::string sid = session, source_id = TabId(source);
  const auto runner = physical->runner;
  base::ScopedClosureRunner clear(base::BindOnce(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string id,
         std::shared_ptr<AssistantPageActions> runner) {
        if (!owner) return;
        const auto found = owner->actions_.find(id);
        if (found != owner->actions_.end() && found->second.runner == runner)
          found->second.ui_showing = false;
      }, owner, window_id, runner));
  AssistantTabData::CreationScope creation_scope(window.get());
  auto* inserted = chrome::AddAndReturnTabAt(window.get(), url, -1, true);
  // Tab insertion/activation and metadata notification can synchronously close
  // windows, change the selected conversation or destroy this Broker.
  if (!owner) {std::move(reply).Run({}, "service-lost"); return;}
  const auto valid = [&] {
    if (!owner || !window || window->IsDeleteScheduled() || !owner->profile_ ||
        !owner->profile_->IsRegularProfile() || window->GetProfile() != owner->profile_) return false;
    const auto found = owner->contexts_.find(cid);
    return found != owner->contexts_.end() && found->second->window.get() == window.get() && authorized.Run();
  };
  if (!valid()) {std::move(reply).Run({}, "stale-document"); return;}
  model = window->GetTabStripModel();
  const int index = inserted && model ? model->GetIndexOfWebContents(inserted) : -1;
  auto* tab = index >= 0 ? model->GetTabAtIndex(index) : nullptr;
  if (!tab || tab->GetContents() != inserted || tab->GetProfile() != profile_ ||
      tab->GetBrowserWindowInterface() != window.get() || TabId(tab) == source_id ||
      window->GetActiveTabInterface() != tab) {
    std::move(reply).Run({}, "unavailable"); return;
  }
  const auto created = tab->GetWeakPtr();
  const auto contents = inserted->GetWeakPtr();
  const std::string target_id = TabId(tab);
  auto* data = AssistantTabData::GetOrCreateForWebContents(inserted);
  if (data->creation().kind != "pending") {std::move(reply).Run({}, "unavailable"); return;}
  AssistantTabData::Creation creation;
  creation.kind = "user-link"; creation.user_initiated = true;
  // Use the chat at click time. A tab activation may run a nested UI loop.
  const auto& snapshot = creation_scope.conversation_snapshot();
  if (snapshot && snapshot->context_id == cid && snapshot->session_id == sid)
    creation.conversation_snapshot = snapshot;
  // The entry point proves the chat; Native records the real physical opener.
  // A conversation View may be A while the active browsing page belongs to B.
  creation.source_tab_id = source_id; creation.source_session_id = sid;
  data->SetCreation(std::move(creation));
  if (!valid() || !created || !contents || created->GetContents() != contents.get() ||
      created->GetProfile() != profile_ || created->GetBrowserWindowInterface() != window.get() ||
      window->GetActiveTabInterface() != created.get()) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  const auto* actual = AssistantTabData::FromWebContents(contents.get());
  if (!actual || actual->creation().kind != "user-link" ||
      actual->creation().user_initiated != true || actual->creation().source_tab_id != source_id ||
      actual->creation().source_session_id != sid) {
    std::move(reply).Run({}, "unavailable"); return;
  }
  // This creation fact is not a binding, read grant or new model request.
  std::move(reply).Run(base::DictValue().Set("tabId", target_id), {});
}

void AssistantBrowserBroker::HandleRequest(
    const std::string& id, const std::string& method,
    const base::DictValue& payload, AssistantNativeChannel::Reply reply) {
  PruneClosedContexts();
  if (method == "context/action-begin" || method == "context/action-linked-begin")
    PruneActions();
  const auto* context_id = payload.FindString("contextId");
  auto found = context_id ? contexts_.find(*context_id) : contexts_.end();
  if (found == contexts_.end()) { std::move(reply).Run({}, "scope-mismatch"); return; }
  auto& context = *found->second;
  if (method == "context/conversation-view") {
    HandleConversationView(context, payload, std::move(reply)); return;
  }
  if (method == "context/workspace") {
    if (IsWorkspaceClose(payload)) {
      HandleTabCommand(context, payload, std::move(reply)); return;
    }
    HandleWorkspace(context, id, payload, std::move(reply)); return;
  }
  if (method == "context/workspace-preview") {
    HandleWorkspacePreview(context, id, payload, std::move(reply)); return;
  }
  if (method == "context/workspace-screenshot-begin" || method == "context/workspace-screenshot-status" ||
      method == "context/workspace-screenshot-read" || method == "context/workspace-screenshot-release") {
    HandleWorkspaceScreenshot(context, id, method, payload, std::move(reply)); return;
  }
  if (method == "context/navigation-bind") {
    HandleNavigationBind(context, id, payload, std::move(reply)); return;
  }
  if (method == "context/navigation" || method == "context/navigation-end") {
    HandleNavigation(context, id, payload, method == "context/navigation-end", std::move(reply)); return;
  }
  // This version introduces only a conversation-owned request lease. A caller
  // with a valid old page grant still cannot use it as an old operation RID.
  if (method != "context/action-end" && method != "context/reference-scope" && method != "context/reference-read") {
    const auto* request = payload.FindString("requestId");
    const auto* session = payload.FindString("sessionId");
    if (request && session && std::ranges::any_of(contexts_, [&](const auto& entry) {
          const auto lease = entry.second->navigations.find(*request);
          return lease != entry.second->navigations.end() && lease->second->session == *session &&
              !lease->second->IsSourceBound();
        })) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
  }
  if (method == "context/tab-command") {
    HandleTabCommand(context, payload, std::move(reply)); return;
  }
  if (method == "context/download-status") {
    HandleDownloadStatus(context, payload, std::move(reply)); return;
  }
  if (method == "context/open-settings") {
    const auto* surface_id = payload.FindString("surfaceId");
    const auto surface = surface_id ? surfaces_.find(*surface_id) : surfaces_.end();
    auto window = context.window;
    if (!Exact(payload, {"contextId", "surfaceId"}) || surface == surfaces_.end() ||
        surface->second->context_id != *context_id || !surface->second->confirmed ||
        !surface->second->visible || !profile_ || !profile_->IsRegularProfile() ||
        !window || window->IsDeleteScheduled() || window->GetProfile() != profile_) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    // No destination, opener, referrer, token or POST is accepted from the page.
    auto params = GetSingletonTabNavigateParams(window.get(), GURL("chrome://settings/aegisAi"));
    // Use Chromium's Profile-scoped lookup and tab activation. An existing
    // settings document keeps its editor; a new tab preserves the caller tab.
    const auto existing = GetIndexAndBrowserOfMatchingTab(profile_, params);
    if (existing.first) params.browser = existing.first;
    Navigate(&params);
    std::move(reply).Run(base::DictValue().Set("ok", params.navigated_or_inserted_contents != nullptr), {}); return;
  }
  if (method == "context/catalog") {
    const bool first = Exact(payload, {"contextId"});
    auto revision = payload.FindInt("revision"); auto cursor = payload.FindInt("cursor");
    if (!first && (!Exact(payload, {"contextId", "revision", "cursor"}) || !revision ||
                   !cursor || *cursor < 0 || *cursor % 32 != 0)) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    if (!first && *revision != context.catalog_revision) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    auto* model = context.window->GetTabStripModel();
    int start = first ? 0 : *cursor;
    if (start > model->count()) { std::move(reply).Run({}, "protocol-error"); return; }
    base::ListValue records;
    const int end = std::min(start + 32, model->count());
    for (int index = start; index < end; ++index) {
      auto* tab = model->GetTabAtIndex(index); auto* contents = tab->GetContents();
      auto* data = AssistantTabData::GetOrCreateForWebContents(contents);
      const auto& fact = data->creation();
      base::DictValue creation;
      creation.Set("kind", fact.kind);
      creation.Set("userInitiated", fact.user_initiated ? base::Value(*fact.user_initiated) : base::Value());
      if (!fact.source_tab_id.empty()) creation.Set("sourceTabId", fact.source_tab_id);
      if (!fact.source_session_id.empty()) creation.Set("sourceSessionId", fact.source_session_id);
      if (fact.kind == "assistant-task" && !fact.source_request_id.empty())
        creation.Set("sourceRequestId", fact.source_request_id);
      if (!fact.source_kind.empty()) creation.Set("sourceKind", fact.source_kind);
      base::ListValue shared; for (const auto& session : data->shared()) shared.Append(session);
      std::string reason; auto document = TabDocument(context, TabId(tab), reason);
      GURL display_url = contents->GetVisibleURL();
      if (display_url.has_username() || display_url.has_password()) {
        GURL::Replacements replacement; replacement.ClearUsername(); replacement.ClearPassword();
        display_url = display_url.ReplaceComponents(replacement);
      }
      std::string url = display_url.spec(); if (url.size() > 4096) url.clear();
      base::DictValue record;
      record.Set("tabId", TabId(tab)); record.Set("url", url);
      const auto tracked = context.tabs.find(TabId(tab));
      if (tracked != context.tabs.end()) record.Set("navigationStamp", tracked->second->linked_read_stamp);
      record.Set("title", Title(contents)); record.Set("creation", std::move(creation));
      const std::string target_id = DevToolsTargetId(contents);
      if (!target_id.empty()) record.Set("targetId", target_id);
      std::string favicon = CachedFavicon(contents);
      if (!favicon.empty()) record.Set("faviconDataUrl", std::move(favicon));
      record.Set("sharedSessionIds", std::move(shared));
      if (fact.conversation_snapshot) {
        const auto& sid = fact.conversation_snapshot->session_id;
        const auto version = context.manual_sharing_versions.find(sid);
        if (data->CanShareCreated(context.id, sid,
              version == context.manual_sharing_versions.end() ? 0 : version->second))
          record.Set("createdSharingSessionId", sid);
      }
      record.Set("documentId", document ? base::Value(*document->value.FindString("documentId")) : base::Value());
      std::string capture_reason; auto capture = CaptureDocument(context, TabId(tab), capture_reason);
      if (capture) record.Set("captureDocument", capture->value.Clone());
      // Readable records expose the same committed URL as the read identity.
      if (document) record.Set("url", *document->value.FindString("url"));
      record.Set("bindingSessionId", data->binding().empty() ? base::Value() : base::Value(data->binding()));
      records.Append(std::move(record));
    }
    base::DictValue result;
    result.Set("revision", context.catalog_revision); result.Set("tabs", std::move(records));
    result.Set("selectionStamp", context.selection_stamp);
    result.Set("conversationSessionId", context.conversation_session.empty()
        ? base::Value() : base::Value(context.conversation_session));
    result.Set("selectionSupported", true);
    result.Set("captureSupported", true);
    result.Set("captureMultiSupported", true);
    auto* active = context.window->GetActiveTabInterface();
    result.Set("activeTabId", active ? base::Value(TabId(active)) : base::Value());
    result.Set("pendingSelectionIds", active ? AssistantSelectionIntents::GetOrCreateForWebContents(active->GetContents())->Pending(
        context.window.get(), AssistantTabData::GetOrCreateForWebContents(active->GetContents())->binding()) : base::ListValue());
    result.Set("nextCursor", end < model->count() ? base::Value(end) : base::Value());
    std::move(reply).Run(std::move(result), {}); return;
  }
  const auto* session = payload.FindString("sessionId");
  if (!Identifier(session)) { std::move(reply).Run({}, "protocol-error"); return; }
  if (method == "context/read-linked-scope" || method == "context/reference-scope") {
    HandleLinkedReadScope(context, payload, *session, std::move(reply), method == "context/reference-scope");
    return;
  }
  if (method == "context/action-permission") {
    HandleActionPermission(context, payload, *session, std::move(reply));
    return;
  }
  if (method == "context/action-linked-begin") {
    BeginLinkedAction(context, id, payload, *session, std::move(reply));
    return;
  }
  if (method == "context/action-linked-prepare") {
    PrepareLinkedAction(context, id, payload, *session, std::move(reply));
    return;
  }
  if (method == "context/action-end") {
    const auto* request = payload.FindString("requestId");
    if (!Exact(payload, {"contextId", "sessionId", "requestId"}) || !Identifier(request)) { std::move(reply).Run({}, "protocol-error"); return; }
    if (context.linked_preparation && context.linked_preparation->session == *session &&
        context.linked_preparation->request == *request)
      context.linked_preparation.reset();
    const bool expired = ExpireTaskPermission(*session, *request, -1, context.id);
    if (!context.actions) { std::move(reply).Run(base::DictValue().Set("inputStopped", true), {}); return; }
    if (context.actions->StoppedFor(*session, *request)) { std::move(reply).Run(base::DictValue().Set("inputStopped", true), {}); return; }
    if (!context.actions->Owns(*session, *request)) {
      if (expired) std::move(reply).Run(base::DictValue().Set("inputStopped", true), {});
      else std::move(reply).Run({}, "scope-mismatch");
      return;
    }
    context.actions->End(std::move(reply)); return;
  }
  if (method == "context/action-begin" || method == "context/action") {
    const auto* candidate_query = payload.FindDict("query");
    if (method == "context/action" && candidate_query &&
        candidate_query->FindString("operation") &&
        *candidate_query->FindString("operation") == "hover") {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    auto physical = actions_.find(context.window_id);
    if (method == "context/action" && physical != actions_.end() && physical->second.linked) {
      RunLinkedAction(context, physical->second, id, payload, *session, std::move(reply));
      return;
    }
    const auto* request = payload.FindString("requestId"); const auto revision = payload.FindInt("revision");
    const auto permission_revision = payload.FindInt("permissionRevision");
    auto grant = context.grants.find(*session);
    const bool begin = method == "context/action-begin";
    if (!Identifier(request) || !revision || !permission_revision || *permission_revision < 0 ||
        !(begin ? Exact(payload, {"contextId", "sessionId", "requestId", "revision", "permissionRevision"})
        : Exact(payload, {"contextId", "sessionId", "requestId", "revision", "permissionRevision", "document", "query"}))) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    const auto permission = action_permissions_.find(*session);
    if (permission == action_permissions_.end() || !permission->second.allowed ||
        permission->second.revision != *permission_revision ||
        permission->second.scope == ActionPermission::Scope::kNone ||
        (permission->second.scope == ActionPermission::Scope::kTask &&
         (permission->second.task_request != *request ||
          permission->second.task_context != context.id))) {
      std::move(reply).Run({}, "not-shared"); return;
    }
    if (grant == context.grants.end() || grant->second.revision != *revision || grant->second.documents.empty()) { std::move(reply).Run({}, "not-shared"); return; }
    if (begin) {
      const bool visible = std::ranges::any_of(surfaces_, [&](const auto& entry) {
        return entry.second->context_id == *context_id && entry.second->confirmed && entry.second->visible;
      });
      auto* active = context.window->GetActiveTabInterface();
      const auto* data = active ? AssistantTabData::FromWebContents(active->GetContents()) : nullptr;
      if (!visible || !active) {
        std::move(reply).Run({}, "scope-mismatch");
        return;
      }
      if (!data || data->binding() != *session) {
        const auto* handoff = context.actions
            ? context.actions->AcknowledgedHandoffDocument(*session, *request)
            : nullptr;
        const auto* tab_id = handoff ? handoff->FindString("tabId") : nullptr;
        if (!tab_id) {
          std::move(reply).Run({}, "scope-mismatch");
          return;
        }
        const auto granted = grant->second.documents.find(*tab_id);
        std::string reason;
        const auto current = TabDocument(context, *tab_id, reason);
        if (!current || granted == grant->second.documents.end() ||
            !SameDocument(granted->second, *handoff) ||
            !SameDocument(current->value, *handoff)) {
          std::move(reply).Run({}, "stale-document");
          return;
        }
      }
      auto* owner = PrepareActionRunner(context);
      if (!owner || (owner->linked && !owner->runner->idle()) ||
          !owner->runner->Begin(*session, *request, *permission_revision)) {
        std::move(reply).Run({}, "unavailable"); return;
      }
      owner->linked.reset();
      context.navigation_readback.reset();
      std::move(reply).Run(base::DictValue().Set("accepted", true), {}); return;
    }
    const auto* document = payload.FindDict("document"); const auto* query = payload.FindDict("query");
    const auto* tab = document ? document->FindString("tabId") : nullptr;
    if (!context.actions || !context.actions->Owns(*session, *request) || !document || !query || !Identifier(tab)) { std::move(reply).Run({}, "scope-mismatch"); return; }
    if (LinkedTargetInUse(*tab)) { std::move(reply).Run({}, "unavailable"); return; }
    std::string reason; auto current = TabDocument(context, *tab, reason);
    const auto expected = grant->second.documents.find(*tab);
    const auto* operation = query->FindString("operation");
    const bool close_tab = operation && (*operation == "prepare-close-tab" ||
        *operation == "approved-close-tab" || *operation == "discard-close-tab");
    const bool activate_tab = operation && (*operation == "prepare-activate-tab" ||
        *operation == "approved-activate-tab" || *operation == "discard-activate-tab");
    const bool shared_document = expected != grant->second.documents.end() &&
        SameDocument(expected->second, *document);
    const bool created_document = current && !grant->second.pins.contains(*tab) &&
        operation && (*operation == "observe" || *operation == "fill" ||
                      *operation == "click" || close_tab || activate_tab) &&
        context.actions->CanUseCreatedDocument(*tab, *current->tab);
    if (!current || !SameDocument(current->value, *document) ||
        (close_tab ? !created_document : !shared_document && !created_document)) {
      std::move(reply).Run({}, "stale-document");
      return;
    }
    auto* active = context.window->GetActiveTabInterface();
    const auto* active_data = active ? AssistantTabData::FromWebContents(active->GetContents()) : nullptr;
    const bool foreground_session = (active_data && active_data->binding() == *session) ||
        (active && context.actions->HasApprovedForeground(*active));
    if (operation && *operation == "prepare-enter" &&
        (!context.window->IsActive() || active != current->tab.get() ||
         !current->tab->IsVisible())) {
      LOG(WARNING) << "Aegis Enter rejected before input: window_active=" << context.window->IsActive()
                   << " target_selected=" << (active == current->tab.get())
                   << " target_visible=" << current->tab->IsVisible();
      std::move(reply).Run({}, "foreground-required");
      return;
    }
    if (created_document && *operation == "click" && active == current->tab.get() &&
        (!current->tab->IsVisible() || !context.window->IsActive())) {
      std::move(reply).Run({}, "foreground-required");
      return;
    }
    const bool background_value_control = operation &&
        (*operation == "fill" || (*operation == "select" && shared_document)) &&
        active != current->tab.get() && !current->tab->IsVisible() &&
        context.actions->MatchesObservedTab(*current->tab, *document);
    const bool background_observe = operation && *operation == "observe" &&
        active != current->tab.get() &&
        (created_document || context.actions->MatchesObservedTab(*current->tab, *document));
    const bool background_navigation = operation &&
        (*operation == "navigate" || *operation == "reload" ||
         *operation == "traverse-history") &&
        active != current->tab.get() && !current->tab->IsVisible() &&
        context.actions->MatchesObservedTab(*current->tab, *document);
    if (activate_tab && context.window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
      std::move(reply).Run({}, "unsupported-page"); return;
    }
    // A grant/document mismatch is not recoverable through activation. Only
    // classify an already observed, authorized hidden target as needing the
    // foreground, and reject before any input is dispatched.
    if (operation && foreground_session && active != current->tab.get() &&
        !current->tab->IsVisible() &&
        (*operation == "click" || *operation == "scroll" || *operation == "drag") &&
        context.actions->MatchesObservedTab(*current->tab, *document)) {
      std::move(reply).Run({}, "foreground-required"); return;
    }
    if (!close_tab && !background_value_control && !background_observe && !background_navigation &&
        (!foreground_session || (operation && *operation != "observe" &&
          !activate_tab && active != current->tab.get()))) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    const bool explicit_open = operation && *operation == "open-tab";
    const bool ordinary_click = operation && *operation == "click";
    bool may_open_child = false;
    if (explicit_open || ordinary_click) {
      // Chromium's navigation helper can redirect a new tab to a different
      // window if the source window cannot host tabs. This route admits only
      // regular tabbed windows, before the browser can create anything.
      const bool normal_window =
          context.window->GetType() == BrowserWindowInterface::TYPE_NORMAL;
      if (explicit_open && !normal_window) {
        std::move(reply).Run({}, "unsupported-page");
        return;
      }
      // Created tabs remain separate from durable session sharing. Count both
      // to bound the live work scope before issuing another browser operation.
      size_t used = grant->second.pins.size();
      for (const auto& [tab_id, tracked] : context.tabs) {
        auto* contents = tracked->tab ? tracked->tab->GetContents() : nullptr;
        if (!contents || grant->second.pins.contains(tab_id)) continue;
        const auto* data = AssistantTabData::FromWebContents(contents);
        if (!data) continue;
        const auto& fact = data->creation();
        if (fact.kind == "assistant-task" && fact.source_session_id == *session &&
            fact.source_request_id == *request) {
          ++used;
        }
      }
      if (explicit_open && used >= kMaxSharedTabs) {
        std::move(reply).Run({}, "unavailable"); return;
      }
      may_open_child = ordinary_click && normal_window && used < kMaxSharedTabs;
    }
    // A title displayed in approval UI must come from the actual browser.
    const bool observed_shared_activation = activate_tab && shared_document &&
        context.actions->MatchesObservedTab(*current->tab, *document);
    // The broker keeps proof of an exact committed navigation separately from
    // the actor. Cancellation can destroy the actor before Host receives its ACK.
    context.navigation_readback.reset();
    if (shared_document && operation && *operation == "navigate" &&
        grant->second.pins.size() == grant->second.documents.size()) {
      const auto* url = query->FindString("url");
      if (url && GURL(*url).SchemeIsHTTPOrHTTPS()) {
        context.navigation_readback.emplace(WindowContext::NavigationReadback{
            *session, *request, *tab, *document->FindString("documentId"),
            GURL(*url), *revision, grant->second.pins, {}});
      }
    }
    context.actions->Run(id, *current->tab,
                         (close_tab || activate_tab) ? std::move(current->value) : document->Clone(), *query,
                         std::move(reply), background_value_control, may_open_child,
                         observed_shared_activation);
    return;
  }
  if (method == "context/screenshot-begin" || method == "context/screenshot-status" ||
      method == "context/screenshot-read" || method == "context/screenshot-release") {
    HandleScreenshot(context, id, method, payload, *session, std::move(reply)); return;
  }
  if (method == "context/capture-begin" || method == "context/capture-status" || method == "context/capture-seal" ||
      method == "context/capture-read" || method == "context/capture-release") {
    HandleCapture(context, id, method, payload, *session, std::move(reply)); return;
  }
  if (method == "context/selection" || method == "context/ack-selection") {
    const auto* expected = payload.FindDict("document");
    const auto* tab_id = expected ? expected->FindString("tabId") : nullptr;
    const auto* intent_id = payload.FindString("intentId");
    if (!((Exact(payload, {"contextId", "sessionId", "document"}) && method == "context/selection") ||
          (Exact(payload, {"contextId", "sessionId", "document", "intentId"}) && Identifier(intent_id))) || !expected || !tab_id ||
        reads_.contains(id) || reads_.size() >= 16) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    std::string reason; auto current = TabDocument(context, *tab_id, reason);
    auto* active = context.window->GetActiveTabInterface();
    if (!current || !active || active != current->tab.get() || !SameDocument(current->value, *expected) ||
        AssistantTabData::GetOrCreateForWebContents(active->GetContents())->binding() != *session) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    auto* contents = current->tab->GetContents();
    auto* frame = current->document.AsRenderFrameHostIfValid();
    if (intent_id) {
      auto* intents = AssistantSelectionIntents::GetOrCreateForWebContents(contents);
      if (method == "context/ack-selection") {
        intents->Acknowledge(*intent_id, context.window.get(), *session);
        std::move(reply).Run(base::DictValue().Set("accepted", true), {}); return;
      }
      auto quote = intents->Read(*intent_id, context.window.get(), *session, reason);
      if (!reason.empty()) { std::move(reply).Run({}, reason); return; }
      auto document = current->value.Clone(); document.Set("title", *quote.FindString("title")); quote.Remove("title");
      quote.Set("sessionId", *session); quote.Set("document", std::move(document));
      std::move(reply).Run(std::move(quote), {}); return;
    }
    // First slice supports the main document only. Never attribute iframe text
    // to its parent URL. The renderer separately validates the actual range.
    if (!frame || (contents->GetFocusedFrame() && contents->GetFocusedFrame() != frame) || !frame->HasSelection()) {
      std::move(reply).Run({}, "no-selection"); return;
    }
    auto read = std::make_unique<ReadRequest>(); read->context_id = *context_id;
    read->session_id = *session; read->selection_only = true; read->document = std::move(current);
    read->reply = std::move(reply);
    frame->GetRemoteInterfaces()->GetInterface(read->selection_agent.BindNewPipeAndPassReceiver());
    auto* agent = read->selection_agent.get(); reads_.emplace(id, std::move(read));
    reads_.at(id)->selection_agent.set_disconnect_handler(base::BindOnce(
        &AssistantBrowserBroker::FinishSelection, weak_factory_.GetWeakPtr(), id, std::string(), false));
    agent->GetAssistantTextSelection(base::BindOnce(&AssistantBrowserBroker::FinishSelection,
        weak_factory_.GetWeakPtr(), id));
    return;
  }
  if (method == "context/rebind" || method == "context/open-session" || method == "context/open-branch") {
    const bool branch = method == "context/open-branch";
    const bool history = method == "context/open-session";
    const auto* tab_id = payload.FindString("tabId");
    const auto* previous = payload.FindString("expectedSessionId");
    const auto revision = payload.FindInt("catalogRevision");
    const auto* expected = payload.FindDict("document");
    const auto* document_value = payload.Find("document");
    if (!Exact(payload, {"contextId", "tabId", "expectedSessionId", "sessionId", "catalogRevision", "document"}) ||
        !Identifier(tab_id) || !Identifier(previous) || *previous == *session ||
        !revision || (!expected && (!document_value || !document_value->is_none()))) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    auto window = context.window;
    auto* active = window ? window->GetActiveTabInterface() : nullptr;
    if (!profile_ || !profile_->IsRegularProfile() || !window ||
        window->IsDeleteScheduled() || window->GetProfile() != profile_ || !active ||
        active->GetProfile() != profile_ || active->GetBrowserWindowInterface() != window.get() ||
        !active->GetContents() || TabId(active) != *tab_id ||
        context.catalog_revision != *revision) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    auto* data = AssistantTabData::GetOrCreateForWebContents(active->GetContents());
    if (data->binding() != *previous) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    std::string reason;
    auto current = TabDocument(context, *tab_id, reason);
    if ((expected && (!current || !SameDocument(current->value, *expected))) ||
        (!expected && current)) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    bool collision = context.grants.contains(*session);
    for (const auto& [tracked_tab_id, tracked] : context.tabs) {
      if (!tracked->tab) continue;
      const auto* other = AssistantTabData::FromWebContents(tracked->tab->GetContents());
      if (other && (other->binding() == *session || other->shared().contains(*session))) collision = true;
    }
    const auto old = context.grants.find(*previous);
    const bool removes_old = old != context.grants.end() &&
        (old->second.pins.empty() || (old->second.pins.size() == 1 && old->second.pins.contains(*tab_id)));
    if (branch) {
      const auto physical = actions_.find(context.window_id);
      if (collision || context.permission_revision == std::numeric_limits<int>::max() ||
          context.catalog_revision == std::numeric_limits<int>::max() ||
          (physical != actions_.end() && !physical->second.runner->idle()) ||
          std::ranges::any_of(context.navigations, [](const auto& item) { return !item.second->rpc.empty(); })) {
        std::move(reply).Run({}, "unavailable"); return;
      }
      // Retire old operation authority first. This copies neither an Actor
      // task nor a conversation approval to the new official DSH identity.
      const std::string context_key = context.id;
      auto owner = weak_factory_.GetWeakPtr();
      WindowContext* const expected_context = &context;
      const auto alive = [&] {
        if (!owner) return false;
        const auto found = owner->contexts_.find(context_key);
        return found != owner->contexts_.end() && found->second.get() == expected_context;
      };
      ExpireTaskPermissions(context_key);
      if (!alive()) { std::move(reply).Run({}, "canceled"); return; }
      const auto actions = context.actions;
      if (actions) actions->End();
      if (!alive()) { std::move(reply).Run({}, "canceled"); return; }
      RetireNavigations(context, [&](const NavigationBinding& binding) { return binding.session == *previous; });
      if (!alive()) { std::move(reply).Run({}, "canceled"); return; }
      RetireLinkedActions([&](const LinkedAction& action) {
        return action.origin_context == context_key ||
            (action.target_context == context_key && action.session == *previous);
      });
      if (!alive() ||
          !window || window->IsDeleteScheduled() || window->GetActiveTabInterface() != active ||
          context.catalog_revision != *revision) {
        std::move(reply).Run({}, "stale-document"); return;
      }
      // Ownership and sharing are different sets: a manually shared page
      // belonging to another chat keeps that binding during this continuation.
      std::vector<AssistantTabData*> owned_tabs;
      std::vector<AssistantTabData*> shared_tabs;
      for (const auto& [tracked_id, tracked] : context.tabs) {
        if (!tracked->tab || !tracked->tab->GetContents()) continue;
        auto* metadata = AssistantTabData::GetOrCreateForWebContents(tracked->tab->GetContents());
        if (metadata->binding() == *previous) owned_tabs.push_back(metadata);
      }
      WindowContext::Grant next;
      const auto prior = context.grants.find(*previous);
      if (prior != context.grants.end()) {
        for (const auto& pin : prior->second.pins) {
          const auto shared_tab = context.tabs.find(pin);
          if (shared_tab == context.tabs.end() || !shared_tab->second->tab || !shared_tab->second->tab->GetContents()) {
            std::move(reply).Run({}, "stale-document"); return;
          }
          auto* metadata = AssistantTabData::GetOrCreateForWebContents(shared_tab->second->tab->GetContents());
          if (!metadata->shared().contains(*previous)) {
            std::move(reply).Run({}, "stale-document"); return;
          }
          shared_tabs.push_back(metadata); next.AddPin(pin);
          std::string unused;
          if (auto document = TabDocument(context, pin, unused))
            next.documents.emplace(pin, document->value.Clone());
        }
      }
      // Detach every old read before publishing any new relationship. Replies
      // are held locally until metadata, fresh pins and revision all agree.
      std::vector<std::unique_ptr<ReadRequest>> revoked;
      for (auto read = reads_.begin(); read != reads_.end();) {
        const auto& linked = read->second->linked_origin;
        if (read->second->session_id == *previous &&
            (read->second->context_id == context_key || (linked && linked->context_id == context_key))) {
          revoked.push_back(std::move(read->second)); read = reads_.erase(read);
        } else ++read;
      }
      context.grants.erase(*previous);
      next.revision = ++context.permission_revision;
      if (!next.pins.empty()) context.grants.emplace(*session, std::move(next));
      context.linked_read_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
      context.linked_read_session = *session;
      auto notify = AssistantTabData::CommitBranchMetadata(owned_tabs, shared_tabs, *previous, *session);
      base::DictValue result; result.Set("sessionId", *session);
      // Changed may itself invoke capture callbacks. All authoritative state
      // above is committed; only safe closures and replies follow this point.
      Changed(context_key);
      std::move(notify).Run();
      for (auto& read : revoked) std::move(read->reply).Run({}, "not-shared");
      std::move(reply).Run(std::move(result), {}); return;
    }
    if ((!history && (collision || (context.grants.size() >= 64 && !removes_old) ||
        data->shared().size() - data->shared().count(*previous) >= 64)) ||
        context.permission_revision == std::numeric_limits<int>::max() ||
        context.catalog_revision == std::numeric_limits<int>::max()) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    // Prepare everything before publishing; never expose bind-with-old-grants.
    context.linked_read_stamp = base::Uuid::GenerateRandomV4().AsLowercaseString();
    context.linked_read_session = *session;
    ExpireTaskPermissions(context.id);
    if (context.actions) context.actions->End();
    WindowContext::Grant next;
    next.AddPin(*tab_id);
    if (current) next.documents.emplace(*tab_id, current->value.Clone());
    next.revision = ++context.permission_revision;
    if (old != context.grants.end()) {
      old->second.DisableInitialObservationRecovery();
      if (old->second.RemovePin(*tab_id)) old->second.revision = next.revision;
      if (old->second.pins.empty()) context.grants.erase(old);
    }
    if (!history) context.grants.emplace(*session, std::move(next));
    RetireLinkedActions([&](const LinkedAction& action) {
      return action.origin_context == *context_id ||
          (action.target_context == *context_id && action.session == *previous);
    });
    // Remove the entire revoked set before any callback can reenter the broker.
    std::vector<std::unique_ptr<ReadRequest>> revoked;
    for (auto read = reads_.begin(); read != reads_.end();) {
      const auto& origin = read->second->linked_origin;
      if (read->second->session_id == *previous &&
          ((read->second->context_id == *context_id &&
            *read->second->document->value.FindString("tabId") == *tab_id) ||
           (origin && origin->context_id == *context_id && origin->tab_id == *tab_id))) {
        revoked.push_back(std::move(read->second)); read = reads_.erase(read);
      } else ++read;
    }
    base::DictValue result;
    if (history) result.Set("tabId", *tab_id); else result.Set("sessionId", *session);
    const std::string next_session = *session;
    // Earlier metadata subscribers may synchronously query the catalog before
    // our own subscriber runs. Publish its new version before any notification.
    Changed(*context_id);
    // Notify may reenter or destroy this broker. Only local values follow it.
    if (history) data->OpenConversation(next_session); else data->StartConversation(next_session);
    for (auto& read : revoked) std::move(read->reply).Run({}, "not-shared");
    std::move(reply).Run(std::move(result), {}); return;
  }
  if (method == "context/bind") {
    const auto* tab_id = payload.FindString("tabId");
    if (!Exact(payload, {"contextId", "tabId", "sessionId"}) || !Identifier(tab_id)) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    auto row = context.tabs.find(*tab_id);
    if (row == context.tabs.end() || !row->second->tab ||
        row->second->tab->GetBrowserWindowInterface() != context.window.get()) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    auto* contents = row->second->tab->GetContents();
    auto* data = AssistantTabData::GetOrCreateForWebContents(contents);
    if (!data->binding().empty() && data->binding() != *session) {
      // Catalog initialization may arrive late. Conversation changes own the
      // verified rebind/open-session paths, which also retire real input.
      std::move(reply).Run({}, "stale-document");
      return;
    }
    AssistantSelectionIntents::GetOrCreateForWebContents(contents)->BindFirstSession(*session);
    data->SetBinding(*session);
    std::move(reply).Run(base::DictValue().Set("sessionId", *session), {}); return;
  }
  if (method == "context/open-link") {
    // Explicit product click: reuse a conversation page. URL selects a
    // candidate only; Native View, ownership and exact live identity authorize.
    if (payload.contains("viewStamp")) {
      const auto* surface_id = payload.FindString("surfaceId");
      const auto* stamp = payload.FindString("viewStamp");
      const auto* text = payload.FindString("url");
      if (!Exact(payload, {"contextId", "surfaceId", "sessionId", "viewStamp", "url"}, {"newTab"}) ||
          (payload.contains("newTab") && !payload.FindBool("newTab").has_value()) ||
          !Identifier(surface_id) || !Identifier(stamp) || !text || text->empty() || text->size() > 4096 ||
          std::ranges::any_of(*text, [](unsigned char c) {return c <= 0x1f || c == 0x7f;})) {
        std::move(reply).Run({}, "protocol-error"); return;
      }
      const GURL url(*text);
      if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS() || url.has_username() || url.has_password()) {
        std::move(reply).Run({}, "protocol-error"); return;
      }
      if (!WorkspaceViewCurrent(context, *surface_id, *session, *stamp)) {
        std::move(reply).Run({}, "scope-mismatch"); return;
      }
      std::string target_id, target_stamp;
      if (!payload.FindBool("newTab").value_or(false)) {
        for (const auto& [candidate_id, row] : context.tabs) {
          if (!CanShowConversationLink(context, *session, candidate_id, row->linked_read_stamp, url))
            continue;
          const bool active = context.window->GetActiveTabInterface() == row->tab.get();
          if (target_id.empty() || active) {
            target_id = candidate_id;
            target_stamp = row->linked_read_stamp;
          }
          if (active) break;
        }
      }
      if (target_id.empty()) {
        auto current = base::BindRepeating(
            [](base::WeakPtr<AssistantBrowserBroker> owner, std::string cid,
               std::string surface, std::string sid, std::string stamp) {
              if (!owner) return false;
              const auto found = owner->contexts_.find(cid);
              return found != owner->contexts_.end() &&
                  owner->WorkspaceViewCurrent(*found->second, surface, sid, stamp);
            }, weak_factory_.GetWeakPtr(), context.id, *surface_id, *session, *stamp);
        OpenUserLink(context, *session, *surface_id, url, std::move(current), std::move(reply)); return;
      }
      HandleWorkspacePreview(context, id, base::DictValue().Set("surfaceId", *surface_id)
          .Set("contextId", context.id).Set("sessionId", *session).Set("viewStamp", *stamp)
          .Set("operation", "show").Set("targetId", target_id).Set("targetStamp", target_stamp),
          base::BindOnce([](AssistantNativeChannel::Reply done, base::DictValue result, std::string error) {
            const auto* tab = result.FindString("targetId");
            std::move(done).Run(tab ? base::DictValue().Set("tabId", *tab) : base::DictValue(), error);
          }, std::move(reply)), &url);
      return;
    }
    const auto* source_tab_id = payload.FindString("sourceTabId");
    const auto* target_url = payload.FindString("url");
    if (!Exact(payload, {"contextId", "sessionId", "sourceTabId", "url"}) ||
        !Identifier(source_tab_id) || !target_url || target_url->empty() ||
        target_url->size() > 4096 ||
        std::ranges::any_of(*target_url, [](unsigned char ch) {
          return ch <= 0x1f || ch == 0x7f;
        })) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    const GURL url(*target_url);
    if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS() ||
        url.has_username() || url.has_password() || url.spec().size() > 4096) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    auto window = context.window;
    if (!profile_ || !profile_->IsRegularProfile() || !window ||
        window->IsDeleteScheduled() || window->GetProfile() != profile_) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    auto* model = window->GetTabStripModel();
    auto* source = window->GetActiveTabInterface();
    if (!model || !source || source->GetProfile() != profile_ ||
        source->GetBrowserWindowInterface() != window.get() ||
        !source->GetContents() ||
        model->GetIndexOfWebContents(source->GetContents()) < 0 ||
        TabId(source) != *source_tab_id) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    auto* source_data = AssistantTabData::FromWebContents(source->GetContents());
    if (!source_data || source_data->binding() != *session) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    // Source proves its own binding; a View proves its selected chat instead.
    // Only their physical user-link creation is shared, never their authority.
    auto current = base::BindRepeating(
        [](base::WeakPtr<tabs::TabInterface> source, std::string sid) {
          if (!source || !source->GetContents()) return false;
          const auto* data = AssistantTabData::FromWebContents(source->GetContents());
          return data && data->binding() == sid;
        }, source->GetWeakPtr(), *session);
    OpenUserLink(context, *session, {}, url, std::move(current), std::move(reply)); return;
  }
  if (method == "context/pins") {
    const auto* tab_ids = payload.FindList("tabIds"); const auto* docs = payload.FindList("documents");
    const auto* observation = payload.FindDict("observation");
    const bool checks_navigation = payload.contains("expectedNavigation");
    const auto* expected_navigation = payload.FindDict("expectedNavigation");
    const bool checks_revision = payload.contains("expectedRevision");
    const auto expected_revision = payload.FindInt("expectedRevision");
    const bool checks_sharing = payload.contains("sharingIntent");
    const auto* sharing_intent = payload.FindDict("sharingIntent");
    if (!(checks_sharing ? Exact(payload, {"contextId", "sessionId", "tabIds", "documents", "sharingIntent"})
                      : checks_navigation ? Exact(payload, {"contextId", "sessionId", "tabIds", "documents", "expectedNavigation"})
                      : observation ? Exact(payload, {"contextId", "sessionId", "tabIds", "documents", "observation"})
                      : checks_revision ? Exact(payload, {"contextId", "sessionId", "tabIds", "documents", "expectedRevision"})
                      : Exact(payload, {"contextId", "sessionId", "tabIds", "documents"})) ||
        (checks_revision && !expected_revision) || (checks_sharing && !sharing_intent) ||
        !tab_ids || !docs || tab_ids->size() > kMaxSharedDirectoryTabs || docs->size() > tab_ids->size()) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    const auto* sharing_kind = sharing_intent ? sharing_intent->FindString("kind") : nullptr;
    const bool manual_sharing = sharing_kind && *sharing_kind == "manual";
    const bool created_sharing = sharing_kind && *sharing_kind == "created";
    const auto* created_ids = sharing_intent ? sharing_intent->FindList("tabIds") : nullptr;
    const auto manual_version = sharing_intent ? sharing_intent->FindInt("version") : std::nullopt;
    const auto* quote_id = sharing_intent ? sharing_intent->FindString("intentId") : nullptr;
    const auto* quote_document = sharing_intent ? sharing_intent->FindDict("document") : nullptr;
    if (checks_sharing &&
        !(manual_sharing ? Exact(*sharing_intent, {"kind", "version"}) && manual_version && *manual_version > 0
                        : created_sharing ? Exact(*sharing_intent, {"kind", "tabIds"}) && created_ids &&
                            !created_ids->empty() && created_ids->size() <= kMaxSharedDirectoryTabs
                        : sharing_kind && *sharing_kind == "quote" && Identifier(quote_id) &&
                          quote_document && Exact(*sharing_intent, {"kind", "intentId", "document"}) &&
                          Exact(*quote_document, {"profileId", "windowId", "tabId", "documentId", "url", "title"}))) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    auto old = context.grants.find(*session);
    WindowContext::Grant next;
    for (const auto& value : *tab_ids) {
      const auto* tab_id = value.GetIfString();
      auto row = tab_id ? context.tabs.find(*tab_id) : context.tabs.end();
      if (!Identifier(tab_id) || row == context.tabs.end() || !row->second->tab ||
          row->second->tab->GetProfile() != profile_ ||
          row->second->tab->GetBrowserWindowInterface() != context.window.get() ||
          !next.AddPin(*tab_id)) {
        std::move(reply).Run({}, "scope-mismatch"); return;
      }
    }
    // Created membership does not renew other pages after navigation. Preserve
    // their actual Native grants, including a deliberately absent document.
    if (created_sharing && old != context.grants.end())
      for (const auto& [tab_id, document] : old->second.documents)
        next.documents.emplace(tab_id, document.Clone());
    for (const auto& value : *docs) {
      const auto* expected = value.GetIfDict();
      const auto* tab_id = expected ? expected->FindString("tabId") : nullptr;
      std::string reason;
      auto current = tab_id ? TabDocument(context, *tab_id, reason) : nullptr;
      if (!current || !next.pins.contains(*tab_id) || !SameDocument(current->value, *expected) ||
          !next.documents.emplace(*tab_id, current->value.Clone()).second) {
        std::move(reply).Run({}, "stale-document"); return;
      }
    }
    if (checks_navigation) {
      const auto* tab_id = expected_navigation ? expected_navigation->FindString("tabId") : nullptr;
      const auto* stamp = expected_navigation ? expected_navigation->FindString("stamp") : nullptr;
      if (!expected_navigation || !Exact(*expected_navigation, {"tabId", "stamp"}) ||
          !Identifier(tab_id) || !Identifier(stamp)) {
        std::move(reply).Run({}, "protocol-error"); return;
      }
      const auto row = context.tabs.find(*tab_id);
      auto* data = row != context.tabs.end() && row->second->tab
          ? AssistantTabData::FromWebContents(row->second->tab->GetContents()) : nullptr;
      if (!next.pins.contains(*tab_id) || !data || data->binding() != *session ||
          row->second->linked_read_stamp != *stamp) {
        std::move(reply).Run({}, "stale-document"); return;
      }
    }
    if (manual_sharing) {
      const auto previous = context.manual_sharing_versions.find(*session);
      if (previous != context.manual_sharing_versions.end() && *manual_version <= previous->second) {
        // A repeated/older intent is not a fresh full-set write. A grant may
        // already have been evicted; do not manufacture a read revision for it.
        auto result = base::DictValue().Set("intentApplied", false);
        if (old != context.grants.end()) result.Set("revision", old->second.revision);
        std::move(reply).Run(std::move(result), {}); return;
      }
      if (previous == context.manual_sharing_versions.end() && context.manual_sharing_versions.size() >= 1024) {
        std::move(reply).Run({}, "unavailable"); return;
      }
    }
    std::vector<AssistantTabData*> created_owners;
    if (created_sharing) {
      std::set<std::string> consumed;
      std::set<std::string> permitted = old == context.grants.end()
          ? std::set<std::string>() : old->second.pins;
      const auto version = context.manual_sharing_versions.find(*session);
      const int current_version = version == context.manual_sharing_versions.end() ? 0 : version->second;
      for (const auto& value : *created_ids) {
        const auto* tab_id = value.GetIfString();
        const auto row = tab_id ? context.tabs.find(*tab_id) : context.tabs.end();
        auto* data = row != context.tabs.end() && row->second->tab
            ? AssistantTabData::FromWebContents(row->second->tab->GetContents()) : nullptr;
        if (!Identifier(tab_id) || !consumed.insert(*tab_id).second || !data ||
            !data->CanShareCreated(context.id, *session, current_version)) {
          std::move(reply).Run({}, "stale-document"); return;
        }
        permitted.insert(*tab_id); created_owners.push_back(data);
      }
      if (next.pins != permitted) {
        std::move(reply).Run({}, "scope-mismatch"); return;
      }
      // A creation intent adds only membership. Renewal of an old document
      // still belongs to the existing navigation/read handoff, not this route.
      if (old != context.grants.end()) for (const auto& tab_id : old->second.pins) {
        const auto before = old->second.documents.find(tab_id);
        const auto after = next.documents.find(tab_id);
        if ((before == old->second.documents.end()) != (after == next.documents.end()) ||
            (before != old->second.documents.end() && !SameDocument(before->second, after->second))) {
          std::move(reply).Run({}, "stale-document"); return;
        }
      }
    }
    AssistantSelectionIntents* quote_owner = nullptr;
    if (quote_document) {
      const auto* source_id = quote_document->FindString("tabId");
      std::string reason;
      const auto source = source_id ? TabDocument(context, *source_id, reason) : nullptr;
      if (!source || !SameDocument(source->value, *quote_document) ||
          !next.documents.contains(*source_id) ||
          !SameDocument(next.documents.at(*source_id), *quote_document)) {
        std::move(reply).Run({}, "stale-document"); return;
      }
      // A quote can add only its actual source. It cannot rewrite a stale full
      // set over newer materials, renew another document or add an unrelated tab.
      std::set<std::string> permitted = old == context.grants.end()
          ? std::set<std::string>() : old->second.pins;
      permitted.insert(*source_id);
      if (next.pins != permitted) {
        std::move(reply).Run({}, "scope-mismatch"); return;
      }
      for (const auto& tab_id : permitted) {
        if (tab_id == *source_id) continue;
        const auto before = old->second.documents.find(tab_id);
        const auto after = next.documents.find(tab_id);
        if ((before == old->second.documents.end()) != (after == next.documents.end()) ||
            (before != old->second.documents.end() && !SameDocument(before->second, after->second))) {
          std::move(reply).Run({}, "stale-document"); return;
        }
      }
      quote_owner = AssistantSelectionIntents::FromWebContents(source->tab->GetContents());
      if (!quote_owner || !quote_owner->CheckSharing(*quote_id, context.window.get(), *session, reason)) {
        std::move(reply).Run({}, quote_owner ? reason : "stale-document"); return;
      }
    }
    auto commit_sharing_intent = [&]() {
      for (auto* data : created_owners) data->ConsumeCreatedSharing();
      if (quote_owner) {
        std::string reason;
        if (!quote_owner->SpendSharing(*quote_id, context.window.get(), *session, reason)) {
          std::move(reply).Run({}, reason); return false;
        }
      } else if (manual_sharing) {
        context.manual_sharing_versions[*session] = *manual_version;
        for (const auto& [tab_id, tracked] : context.tabs)
          if (tracked->tab && !next.pins.contains(tab_id))
            if (auto* intents = AssistantSelectionIntents::FromWebContents(tracked->tab->GetContents()))
              intents->DenySharing(context.window.get(), *session);
      }
      return true;
    };
    if (observation) {
      const auto prior_revision = observation->FindInt("revision");
      const auto* source = observation->FindString("tabId");
      const auto* surface_id = observation->FindString("surfaceId");
      if (!Exact(*observation, {"revision", "tabId", "surfaceId"}) ||
          !prior_revision || !Identifier(source) || !Identifier(surface_id)) {
        std::move(reply).Run({}, "protocol-error"); return;
      }
      auto surface = surfaces_.find(*surface_id);
      auto* active = context.window->GetActiveTabInterface();
      const auto* data = active
          ? AssistantTabData::FromWebContents(active->GetContents()) : nullptr;
      const bool owner = surface != surfaces_.end() && surface->second->confirmed &&
          surface->second->visible && surface->second->context_id == *context_id &&
          active && TabId(active) == *source && data && data->binding() == *session;
      if (!owner || old == context.grants.end() ||
          old->second.revision != *prior_revision ||
          old->second.initial_observation_tab != *source ||
          old->second.pins != next.pins || !next.documents.contains(*source) ||
          next.documents.size() != next.pins.size() ||
          old->second.documents.size() + 1 != next.documents.size()) {
        std::move(reply).Run({}, "stale-document"); return;
      }
      for (const auto& [tab_id, previous] : old->second.documents) {
        const auto now = next.documents.find(tab_id);
        if (now == next.documents.end() || !SameDocument(previous, now->second)) {
          std::move(reply).Run({}, "stale-document"); return;
        }
      }
      const auto live = actions_.find(context.window_id);
      if (live != actions_.end() && !live->second.runner->idle()) {
        std::move(reply).Run({}, "unavailable"); return;
      }
    }
    bool same = old != context.grants.end() && old->second.pins == next.pins &&
                old->second.documents.size() == next.documents.size();
    if (same) for (const auto& [tab_id, doc] : next.documents) {
      auto prior = old->second.documents.find(tab_id);
      if (prior == old->second.documents.end() || !SameDocument(prior->second, doc)) { same = false; break; }
    }
    // A preflight checks the original grant without overwriting the evidence
    // of a route change.
    if (checks_revision && (!same || old->second.revision != *expected_revision)) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    if ((created_sharing || manual_sharing) &&
        context.catalog_revision == std::numeric_limits<int>::max()) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    if (same) {
      auto result = base::DictValue().Set("revision", old->second.revision);
      if (manual_sharing) result.Set("intentApplied", true);
      if (commit_sharing_intent()) {
        // Even a membership no-op retires the real one-shot creation intent.
        // Manual watermarks can also retire an intent not yet attached to a tab.
        if (created_sharing || manual_sharing) CatalogChanged(*context_id);
        std::move(reply).Run(std::move(result), {});
      }
      return;
    }
    // Only one observed document transition may renew the same pinned scope.
    // Source-bound membership/document changes still end that task. An intact
    // private workspace actor has a separate target/owner, checked below.
    bool navigation_grant = false;
    std::shared_ptr<AssistantPageActions> stop_actions;
    if (context.actions && context.actions->SessionMatches(*session)) {
      const auto target = context.actions->NavigationTarget(*session);
      navigation_grant = target && old != context.grants.end() &&
          old->second.pins == next.pins && next.documents.contains(*target) &&
          next.documents.size() == next.pins.size();
      if (navigation_grant) for (const auto& tab_id : next.pins) {
        if (tab_id == *target) continue;
        auto previous = old->second.documents.find(tab_id);
        auto current = next.documents.find(tab_id);
        if (previous == old->second.documents.end() ||
            current == next.documents.end() ||
            !SameDocument(previous->second, current->second)) {
          navigation_grant = false;
          break;
        }
      }
      if (navigation_grant && !context.actions->NavigationInputStopped()) {
        std::move(reply).Run({}, "unavailable");
        return;  // No renewed grant before the old Renderer cancellation ACK.
      }
      bool preserves_old_materials = old != context.grants.end() &&
          old->second.pins.size() < next.pins.size() &&
          std::ranges::includes(next.pins, old->second.pins);
      if (preserves_old_materials) for (const auto& tab_id : old->second.pins) {
        const auto before = old->second.documents.find(tab_id);
        const auto after = next.documents.find(tab_id);
        if ((before == old->second.documents.end()) != (after == next.documents.end()) ||
            (before != old->second.documents.end() && !SameDocument(before->second, after->second))) {
          preserves_old_materials = false; break;
        }
      }
      const bool keeps_private_actor = preserves_old_materials &&
          std::ranges::any_of(context.navigations, [&](const auto& entry) {
            const auto& binding = *entry.second;
            return binding.session == *session && binding.workspace_actions == context.actions &&
                WorkspaceActorCurrent(context, binding) &&
                OwnedWorkspacePage(context, *session, binding.workspace_action_tab);
          });
      if (!navigation_grant && !keeps_private_actor) stop_actions = context.actions;
    }
    if (context.permission_revision == std::numeric_limits<int>::max()) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    std::vector<base::OnceClosure> metadata_notifications;
    auto unused = context.grants.end();
    if (old == context.grants.end() && context.grants.size() >= 64) {
      const auto live_session = context.actions
          ? context.actions->LiveSession() : std::string_view();
      unused = std::ranges::find_if(context.grants, [&](const auto& row) {
        return row.first != live_session && std::ranges::none_of(actions_, [&](const auto& entry) {
          const auto& owner = entry.second;
          return owner.linked && owner.linked->target_context == *context_id &&
              owner.linked->session == row.first &&
              owner.runner->Owns(owner.linked->session, owner.linked->request);
        }) && std::ranges::none_of(reads_, [&](const auto& read) {
          return read.second->context_id == *context_id && read.second->session_id == row.first;
        });
      });
      if (unused == context.grants.end()) { std::move(reply).Run({}, "unavailable"); return; }
    }
    // This update is for the same SID. Branch/seed/rebind instead construct
    // fresh edges; queries never create or repair a missing edge identity.
    if (old != context.grants.end() && !next.PreserveReferenceStampsFrom(old->second)) {
      std::move(reply).Run({}, "not-shared"); return;
    }
    if (!commit_sharing_intent()) return;
    if (unused != context.grants.end()) {
      for (const auto& [tab_id, tracked] : context.tabs)
        if (tracked->tab) {
          auto notify = AssistantTabData::GetOrCreateForWebContents(tracked->tab->GetContents())
              ->CommitSharedMetadata(unused->first, false);
          if (notify) metadata_notifications.push_back(std::move(notify));
        }
      context.grants.erase(unused);
    }
    next.revision = ++context.permission_revision;
    const int result_revision = next.revision;
    auto result = base::DictValue().Set("revision", result_revision);
    if (manual_sharing) result.Set("intentApplied", true);
    context.grants[*session] = std::move(next);
    if (navigation_grant) {
      const auto target = context.actions->NavigationTarget(*session);
      context.actions->ConsumeNavigationGrant(context.grants.at(*session).documents.at(*target));
      // Input ACK + the existing exact read-grant handoff establish this new
      // baseline. context.permission_revision is the read revision and changes
      // normally here; only the separate action permission epoch is compared.
      for (auto& [request, binding] : context.navigations) {
        if (!binding->IsSourceBound()) continue;
        const auto permission = action_permissions_.find(binding->session);
        const auto* acknowledged = context.actions->AcknowledgedHandoffDocument(binding->session, binding->request);
        std::string reason;
        auto current = binding->cu_navigation_id && binding->Source().source_id == *target
            ? TabDocument(context, binding->Source().source_id, reason) : nullptr;
        if (!binding->ended && binding->rpc.empty() && current && acknowledged &&
            NavigationOwnerCurrent(context, *binding, false) &&
            permission != action_permissions_.end() && permission->second.allowed &&
            permission->second.revision == binding->cu_permission_revision &&
            SameDocument(*acknowledged, current->value)) {
          binding->Source().current_source_stamp = context.tabs.at(binding->Source().source_id)->linked_read_stamp;
          binding->cu_navigation_id = 0; binding->cu_permission_revision = -1;
        }
      }
    }
    auto& grant = context.grants[*session];
    for (const auto& [tab_id, tracked] : context.tabs)
      if (tracked->tab) {
        auto notify = AssistantTabData::GetOrCreateForWebContents(tracked->tab->GetContents())
            ->CommitSharedMetadata(*session, grant.pins.contains(tab_id));
        if (notify) metadata_notifications.push_back(std::move(notify));
      }
    // A different tab's navigation or membership must not cancel an intact read.
    std::vector<std::string> revoked;
    for (const auto& [request, read] : reads_) {
      if (read->selection_only || read->context_id != *context_id || read->session_id != *session) continue;
      const auto& tab_id = *read->document->value.FindString("tabId");
      if (!read->created_request.empty()) {
        if (grant.revision != read->revision || grant.pins.contains(tab_id))
          revoked.push_back(request);
        continue;
      }
      if (read->linked_origin) {
        const bool reference = !read->linked_origin->view_stamp.empty();
        if (!grant.pins.contains(tab_id) || (reference
                ? grant.ReferenceStamp(tab_id, context.tabs.at(tab_id)->linked_read_stamp) != read->linked_target_stamp
                : grant.revision != read->revision))
          revoked.push_back(request);
        continue;
      }
      auto doc = grant.documents.find(tab_id);
      if (doc == grant.documents.end() || !SameDocument(doc->second, read->document->value)) revoked.push_back(request);
    }
    // Freeze cleanup before callbacks can introduce a newer scope. Publish the
    // complete metadata set first; notifications never write an older value.
    // Cleanup callbacks may synchronously read the catalog before notifications.
    if (!metadata_notifications.empty() || created_sharing || manual_sharing)
      CatalogChanged(*context_id);
    const std::string context_key = *context_id, session_key = *session;
    const auto owner = weak_factory_.GetWeakPtr();
    base::OnceClosure end_old_actions;
    if (stop_actions) end_old_actions = base::BindOnce(
        [](std::shared_ptr<AssistantPageActions> runner) { runner->End(); },
        std::move(stop_actions));
    RetireLinkedActions([&](const LinkedAction& action) {
      return action.target_context == context_key && action.session == session_key &&
          action.revision != result_revision;
    }, std::move(end_old_actions));
    for (const auto& request : revoked) {
      if (!owner) break;
      FinishRead(request, {}, false, "not-shared");
    }
    for (auto& notify : metadata_notifications) {
      if (!owner) break;
      std::move(notify).Run();
    }
    std::move(reply).Run(std::move(result), {}); return;
  }
  auto revision = payload.FindInt("revision"); const auto* expected = payload.FindDict("document");
  const auto* tab_id = expected ? expected->FindString("tabId") : nullptr;
  const auto* query = payload.FindDict("query");
  const bool reference = method == "context/reference-read";
  const bool linked = method == "context/read-linked" || reference;
  const bool created = method == "context/read-created";
  const bool retired = method == "context/read-retired-navigation";
  const auto* action_request = payload.FindString("requestId");
  const auto action_permission = payload.FindInt("permissionRevision");
  const bool has_query = payload.contains("query");
  const bool after_dom_loaded = created && payload.contains("afterDOMContentLoaded");
  const bool keys = reference
      ? (has_query ? Exact(payload, {"contextId", "originSurfaceId", "originViewStamp", "originStamp", "targetStamp", "sessionId", "requestId", "document", "revision", "query"})
                   : Exact(payload, {"contextId", "originSurfaceId", "originViewStamp", "originStamp", "targetStamp", "sessionId", "requestId", "document", "revision"})) : linked
      ? (has_query ? Exact(payload, {"contextId", "originSurfaceId", "originTabId", "originStamp", "targetStamp", "sessionId", "requestId", "document", "revision", "query"})
                   : Exact(payload, {"contextId", "originSurfaceId", "originTabId", "originStamp", "targetStamp", "sessionId", "requestId", "document", "revision"}))
      : created ? (after_dom_loaded
          ? Exact(payload, {"contextId", "sessionId", "requestId", "document", "revision", "permissionRevision", "query", "afterDOMContentLoaded"})
          : Exact(payload, {"contextId", "sessionId", "requestId", "document", "revision", "permissionRevision", "query"}))
      : retired ? Exact(payload, {"contextId", "sessionId", "requestId", "document", "revision", "query",
                                  "retiredReason", "surfaceId", "originDocumentId"})
      : (has_query ? Exact(payload, {"contextId", "sessionId", "requestId", "document", "revision", "query"})
                   : Exact(payload, {"contextId", "sessionId", "requestId", "document", "revision"}));
  if ((!linked && !created && !retired && method != "context/read") || !keys ||
      (created && (!action_permission || *action_permission < 0)) ||
      (after_dom_loaded && payload.FindBool("afterDOMContentLoaded") != true) ||
      (has_query && (!query || !ValidPageTextQuery(*query))) ||
      !Identifier(action_request) || !revision || !expected || !Identifier(tab_id) ||
      reads_.contains(id) || reads_.size() >= 16) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  VLOG(1) << "Aegis read-diagnostic phase=begin rpc="
          << base::Uuid::ParseCaseInsensitive(id).AsLowercaseString()
          << " request="
          << base::Uuid::ParseCaseInsensitive(*action_request).AsLowercaseString();
  std::optional<ReadRequest::LinkedOrigin> linked_origin;
  const auto* target_stamp = linked ? payload.FindString("targetStamp") : nullptr;
  if (linked) {
    // The original sidebar proves the request's conversation. The target's
    // own grant below must independently admit the actual document.
    const auto* origin_surface_id = payload.FindString("originSurfaceId");
    const auto* origin_tab_id = payload.FindString("originTabId");
    const auto* origin_view_stamp = payload.FindString("originViewStamp");
    const auto* origin_stamp = payload.FindString("originStamp");
    if (!Identifier(origin_surface_id) || (reference ? !origin_view_stamp || !base::Uuid::ParseLowercase(*origin_view_stamp).is_valid() : !Identifier(origin_tab_id)) ||
        !Identifier(origin_stamp) || !Identifier(target_stamp)) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    const auto surface = surfaces_.find(*origin_surface_id);
    if (surface == surfaces_.end()) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    const auto origin = contexts_.find(surface->second->context_id);
    if (origin == contexts_.end() || (!reference && origin->first == context.id) ||
        !context.window || context.window->IsDeleteScheduled() ||
        context.window->GetProfile() != profile_ ||
        (!reference && origin->second->window.get() == context.window.get()) ||
        context.window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    auto current_stamp = reference ? ReferenceOriginStamp(*origin->second, *origin_surface_id, *session, *origin_view_stamp, *action_request)
        : LinkedReadOriginStamp(*origin->second, *origin_surface_id, *origin_tab_id, *session, false);
    if (!current_stamp) {
      std::move(reply).Run({}, "scope-mismatch"); return;
    }
    if (*current_stamp != *origin_stamp) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    linked_origin = ReadRequest::LinkedOrigin{
        origin->first, *origin_surface_id, reference ? std::string() : *origin_tab_id, *origin_stamp,
        reference ? base::WeakPtr<tabs::TabInterface>() : origin->second->tabs.at(*origin_tab_id)->tab,
        reference ? *origin_view_stamp : std::string()};
  }
  auto grant = context.grants.find(*session);
  if (!created && (grant == context.grants.end() || grant->second.revision != *revision ||
      !grant->second.pins.contains(*tab_id) ||
      (!linked && !retired && (!grant->second.documents.contains(*tab_id) ||
        !SameDocument(grant->second.documents.at(*tab_id), *expected))))) {
    std::move(reply).Run({}, "not-shared"); return;
  }
  std::string reason; auto current = TabDocument(context, *tab_id, reason);
  if (!current || !SameDocument(current->value, *expected) ||
      (linked && (reference
          ? grant->second.ReferenceStamp(*tab_id, context.tabs.at(*tab_id)->linked_read_stamp)
          : context.tabs.at(*tab_id)->linked_read_stamp) != *target_stamp)) {
    VLOG(1) << "Aegis read-diagnostic phase=admission-stale rpc="
            << base::Uuid::ParseCaseInsensitive(id).AsLowercaseString()
            << " current_exists=" << static_cast<bool>(current);
    std::move(reply).Run({}, "stale-document"); return;
  }
  if (created && !CanReadCreatedDocument(context, *session, *action_request,
                                         *revision, *action_permission, *current)) {
    std::move(reply).Run({}, "not-shared"); return;
  }
  std::string retired_surface;
  if (retired) {
    const auto* retirement_reason = payload.FindString("retiredReason");
    const auto* surface_id = payload.FindString("surfaceId");
    const auto* source_document = payload.FindString("originDocumentId");
    if (!retirement_reason || (*retirement_reason != "timeout" && *retirement_reason != "unknown") ||
        !Identifier(surface_id) || !Identifier(source_document)) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    const auto surface = surfaces_.find(*surface_id);
    const auto& proof = context.navigation_readback;
    auto* committed = proof ? proof->committed.AsRenderFrameHostIfValid() : nullptr;
    if (!proof || proof->session != *session || proof->request != *action_request ||
        proof->tab != *tab_id || proof->source_document != *source_document ||
        proof->revision != *revision || !committed ||
        committed != current->document.AsRenderFrameHostIfValid() ||
        committed->GetLastCommittedURL() != proof->destination ||
        !context.actions || !context.actions->idle() || !context.actions->StoppedFor(*session, *action_request) ||
        surface == surfaces_.end() || !surface->second->confirmed ||
        surface->second->context_id != context.id ||
        grant->second.pins != proof->pins ||
        grant->second.documents.contains(*tab_id) ||
        grant->second.documents.size() + 1 != grant->second.pins.size()) {
      std::move(reply).Run({}, "not-shared"); return;
    }
    // A tab can be removed from the grant without advancing its revision.
    // Compare the original membership and permit only the target's erased doc.
    context.navigation_readback.reset();
    retired_surface = *surface_id;
  }
  auto* contents = current->tab->GetContents();
  if (after_dom_loaded && !contents->GetPrimaryMainFrame()->IsDOMContentLoaded()) {
    std::move(reply).Run({}, "page-loading"); return;
  }
  auto read = std::make_unique<ReadRequest>(); read->context_id = *context_id;
  if (retired) {
    read->retired_request = *action_request;
    read->retired_surface = std::move(retired_surface);
    read->retired_scope_revision = context.permission_revision;
  }
  read->linked_origin = std::move(linked_origin);
  if (target_stamp) read->linked_target_stamp = *target_stamp;
  if (created) {
    read->created_request = *action_request;
    read->action_permission_revision = *action_permission;
  }
  read->session_id = *session; read->request_id = *action_request;
  read->revision = *revision; read->document = std::move(current);
  if (query) read->query = query->Clone();
  read->reply = std::move(reply); reads_.emplace(id, std::move(read));
  StartReadExtraction(id, contents);
}
void AssistantBrowserBroker::StartReadExtraction(const std::string& id, content::WebContents* contents) {
  const auto read = reads_.find(id);
  if (read == reads_.end()) return;
  if (PageDialogOpen(contents)) {
    FinishRead(id, {}, false, "page-dialog-open"); return;
  }
  auto options = optimization_guide::DefaultAIPageContentOptions(true);
  options->main_frame_only = true; options->exclude_form_and_editable_content = true;
  options->require_complete_traversal = true;
  options->include_heading_anchors = !read->second->query.empty();
  optimization_guide::GetAIPageContent(contents, std::move(options), base::BindOnce(
      [](base::WeakPtr<AssistantBrowserBroker> owner, std::string id,
         optimization_guide::AIPageContentResultOrError result) {
        if (!owner || !owner->reads_.contains(id)) return;
        if (!result.has_value()) { owner->FinishRead(id, {}, false, "unsupported-page"); return; }
        auto& read = *owner->reads_.at(id);
        std::string error;
        auto value = ReadPageText(result->proto, read.query.empty() ? nullptr : &read.query, error);
        if (!value) { owner->FinishRead(id, {}, false, error); return; }
        if (auto* view = value->FindDict("page")) read.page_view = std::move(*view);
        if (const auto* preview = value->FindString("preview")) read.preview = *preview;
        owner->FinishRead(id, std::move(*value->FindString("text")), *value->FindBool("truncated"), {});
      }, weak_factory_.GetWeakPtr(), id));
}
bool AssistantBrowserBroker::CanReadCreatedDocument(
    const WindowContext& context, const std::string& session,
    const std::string& request, int revision, int permission_revision,
    const Document& document) const {
  const auto& tab_id = *document.value.FindString("tabId");
  const auto grant = context.grants.find(session);
  const auto permission = action_permissions_.find(session);
  if (!document.tab || LinkedTargetInUse(tab_id) || !context.actions ||
      !context.actions->Owns(session, request) ||
      grant == context.grants.end() || grant->second.revision != revision ||
      grant->second.documents.empty() || grant->second.pins.contains(tab_id) ||
      permission == action_permissions_.end() || !permission->second.allowed ||
      permission->second.revision != permission_revision) {
    return false;
  }
  const auto& scope = permission->second;
  return (scope.scope == ActionPermission::Scope::kSession ||
          (scope.scope == ActionPermission::Scope::kTask &&
           scope.task_context == context.id && scope.task_request == request)) &&
         context.actions->CanUseCreatedDocument(tab_id, *document.tab);
}
void AssistantBrowserBroker::FinishRead(const std::string& id, std::string text,
                                        bool truncated, const std::string& error) {
  auto found = reads_.find(id); if (found == reads_.end()) return;
  auto read = std::move(found->second); reads_.erase(found);
  if (!error.empty()) {
    VLOG(1) << "Aegis read-diagnostic phase=finish-upstream rpc="
            << base::Uuid::ParseCaseInsensitive(id).AsLowercaseString()
            << " stale=" << (error == "stale-document");
    std::move(read->reply).Run({}, error); return;
  }
  auto context = contexts_.find(read->context_id);
  if (context == contexts_.end()) {
    std::move(read->reply).Run({}, "scope-mismatch"); return;
  }
  if (const auto& owner = read->linked_origin) {
    const auto origin = contexts_.find(owner->context_id);
    if (origin == contexts_.end() || (owner->view_stamp.empty() && !owner->tab)) {
      std::move(read->reply).Run({}, "scope-mismatch"); return;
    }
    auto stamp = owner->view_stamp.empty() ? LinkedReadOriginStamp(*origin->second, owner->surface_id,
                                      owner->tab_id, read->session_id, false)
        : ReferenceOriginStamp(*origin->second, owner->surface_id, read->session_id, owner->view_stamp, read->request_id);
    if (!stamp || (owner->view_stamp.empty() && origin->second->tabs.at(owner->tab_id)->tab.get() != owner->tab.get())) {
      std::move(read->reply).Run({}, "scope-mismatch"); return;
    }
    if (*stamp != owner->stamp) {
      std::move(read->reply).Run({}, "stale-document"); return;
    }
  }
  const auto& tab_id = *read->document->value.FindString("tabId");
  auto grant = context->second->grants.find(read->session_id);
  std::string reason; auto current = TabDocument(*context->second, tab_id, reason);
  auto* frame = read->document->document.AsRenderFrameHostIfValid();
  if (!current || !frame || !read->document->tab ||
      current->tab.get() != read->document->tab.get() ||
      current->document.AsRenderFrameHostIfValid() != frame ||
      !SameDocument(current->value, read->document->value)) {
    VLOG(1) << "Aegis read-diagnostic phase=finish-identity-stale rpc="
            << base::Uuid::ParseCaseInsensitive(id).AsLowercaseString();
    std::move(read->reply).Run({}, "stale-document"); return;
  }
  if (read->workspace) {
    const auto owner = read->workspace->owner.lock();
    if (!owner || !WorkspaceTargetCurrent(*context->second, *owner, tab_id, read->workspace->stamp)) {
      std::move(read->reply).Run({}, "canceled"); return;
    }
    // Content extraction is asynchronous. Handoff (even with immediate
    // return) invalidates snapshots admitted by the previous controller.
    if (!read->workspace->control_epoch.empty() &&
        (owner != context->second->workspace_control_owner.lock() ||
         owner->workspace_control_phase != "assistant" ||
         owner->workspace_control_epoch != read->workspace->control_epoch)) {
      std::move(read->reply).Run({}, "control-changed");
      return;
    }
  } else if (!read->retired_request.empty()) {
    const auto surface = surfaces_.find(read->retired_surface);
    if (grant == context->second->grants.end() || grant->second.revision != read->revision ||
        !grant->second.pins.contains(tab_id) ||
        context->second->permission_revision != read->retired_scope_revision ||
        !context->second->actions || !context->second->actions->idle() ||
        !context->second->actions->StoppedFor(read->session_id, read->retired_request) ||
        surface == surfaces_.end() || !surface->second->confirmed || surface->second->context_id != read->context_id) {
      std::move(read->reply).Run({}, "not-shared"); return;
    }
  } else if (!read->created_request.empty()) {
    if (!CanReadCreatedDocument(*context->second, read->session_id,
                                read->created_request, read->revision,
                                read->action_permission_revision, *current)) {
      std::move(read->reply).Run({}, "not-shared"); return;
    }
  } else if (grant == context->second->grants.end() || !grant->second.pins.contains(tab_id) ||
      ((read->linked_origin ? read->linked_origin->view_stamp.empty() : !read->query.empty()) &&
        grant->second.revision != read->revision) ||
      (read->linked_origin
          ? (read->linked_origin->view_stamp.empty()
                ? context->second->tabs.at(tab_id)->linked_read_stamp
                : grant->second.ReferenceStamp(tab_id, context->second->tabs.at(tab_id)->linked_read_stamp)) != read->linked_target_stamp
          : !grant->second.documents.contains(tab_id) ||
            !SameDocument(grant->second.documents.at(tab_id), read->document->value))) {
    VLOG(1) << "Aegis read-diagnostic phase=finish-grant-stale rpc="
            << base::Uuid::ParseCaseInsensitive(id).AsLowercaseString();
    std::move(read->reply).Run({}, "stale-document"); return;
  }
  auto result = read->document->value.Clone();
  result.Set("version", 1); result.Set("sessionId", read->session_id);
  result.Set("capturedAt", base::TimeFormatAsIso8601(base::Time::Now()));
  result.Set("text", std::move(text)); result.Set("truncated", truncated);
  if (!read->page_view.empty()) result.Set("page", std::move(read->page_view));
  if (read->preview) result.Set("preview", std::move(*read->preview));
  VLOG(1) << "Aegis read-diagnostic phase=finish-ready rpc="
          << base::Uuid::ParseCaseInsensitive(id).AsLowercaseString();
  std::move(read->reply).Run(std::move(result), {});
}
void AssistantBrowserBroker::HandleCapture(
    WindowContext& context, const std::string& request_id,
    const std::string& method, const base::DictValue& payload,
    const std::string& session_id, AssistantNativeChannel::Reply reply) {
  // Model observations and interactive user selections have different grants.
  // A known screenshot handle must never be usable through the user API.
  if (context.screenshot_owner) {
    if (context.capture) context.capture->CheckCurrent();
    if (method == "context/capture-begin" && (!context.capture || context.capture->canceled())) {
      context.capture.reset(); context.capture_request_id.clear(); context.screenshot_owner.reset();
    } else { std::move(reply).Run({}, "scope-mismatch"); return; }
  }
  const auto* surface_id = payload.FindString("surfaceId");
  if (!Identifier(surface_id)) { std::move(reply).Run({}, "protocol-error"); return; }
  auto surface = surfaces_.find(*surface_id);
  const auto* cleanup_id = payload.FindString("captureId");
  const bool closed_cleanup = method == "context/capture-release" &&
      context.capture && cleanup_id && context.capture->id() == *cleanup_id &&
      context.capture->surface_id() == *surface_id && context.capture->session_id() == session_id;
  if ((!closed_cleanup && (surface == surfaces_.end() || !surface->second->confirmed ||
      surface->second->context_id != context.id)) || !IsAssistantMode() ||
      !IsAssistantProfileSupported(profile_)) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  if (context.capture) context.capture->CheckCurrent();
  if (method == "context/capture-begin") {
    if (!surface->second->visible) { std::move(reply).Run({}, "scope-mismatch"); return; }
    const auto* expected = payload.FindDict("document");
    const auto* tab_id = expected ? expected->FindString("tabId") : nullptr;
    const auto max_regions = payload.FindInt("maxRegions");
    if (!(max_regions ? Exact(payload, {"contextId", "surfaceId", "sessionId", "document", "maxRegions"}) :
                       Exact(payload, {"contextId", "surfaceId", "sessionId", "document"})) ||
        (max_regions && (*max_regions < 1 || *max_regions > AssistantCapture::kMaxRegions)) || !Identifier(tab_id)) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    std::string reason; auto current = CaptureDocument(context, *tab_id, reason);
    if (!current || !context.window || context.window->GetActiveTabInterface() != current->tab.get() ||
        !SameDocument(current->value, *expected) ||
        AssistantTabData::GetOrCreateForWebContents(current->tab->GetContents())->binding() != session_id) {
      std::move(reply).Run({}, "stale-document"); return;
    }
    auto* contents = current->tab->GetContents();
    if (!contents->GetNativeView() || contents->GetViewBounds().IsEmpty()) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    // Bound transient encoded data/encoding concurrency across this Profile too.
    for (auto& [id, window] : contexts_) {
      if (window->capture) window->capture->CheckCurrent();
    }
    if ((context.capture && !context.capture->canceled()) || CapturePending(context) || ActiveCaptureCount() >= 4) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    context.capture = std::make_unique<AssistantCapture>(context.window, current->tab,
        current->document, *surface_id, session_id, std::move(current->value), max_regions.value_or(0));
    context.capture_request_id = request_id;
    auto result = base::DictValue().Set("captureId", context.capture->id());
    context.capture->StartLater();
    std::move(reply).Run(std::move(result), {}); return;
  }
  const auto* capture_id = payload.FindString("captureId");
  const bool reading = method == "context/capture-read";
  const auto* region_id = payload.FindString("regionId");
  if (!Identifier(capture_id) ||
      (region_id && !Identifier(region_id)) ||
      (reading ? !(region_id ? Exact(payload, {"contextId", "surfaceId", "sessionId", "captureId", "offset", "regionId"}) :
                              Exact(payload, {"contextId", "surfaceId", "sessionId", "captureId", "offset"})) :
                 !(region_id && method == "context/capture-release" ? Exact(payload, {"contextId", "surfaceId", "sessionId", "captureId", "regionId"}) :
                              Exact(payload, {"contextId", "surfaceId", "sessionId", "captureId"})))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  if (method == "context/capture-release") {
    base::ListValue removed;
    if (context.capture && context.capture->id() == *capture_id) {
      if (context.capture->surface_id() != *surface_id || context.capture->session_id() != session_id) {
        std::move(reply).Run({}, "scope-mismatch"); return;
      }
      if (region_id) context.capture->RemoveRegion(*region_id);
      else { removed = context.capture->RemovedRegions(); context.capture.reset(); context.capture_request_id.clear(); }
    }
    auto result = base::DictValue().Set("released", true);
    if (!region_id) result.Set("removedRegionIds", std::move(removed));
    std::move(reply).Run(std::move(result), {}); return;
  }
  if (!context.capture || context.capture->id() != *capture_id) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  if (context.capture->surface_id() != *surface_id || context.capture->session_id() != session_id) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  if (method == "context/capture-seal") context.capture->SealRegions();
  if (method == "context/capture-status" || method == "context/capture-seal") {
    std::move(reply).Run(context.capture->Status(), {}); return;
  }
  auto offset = payload.FindInt("offset"); base::DictValue result;
  if (!offset || *offset < 0 || *offset > static_cast<int>(AssistantCapture::kMaxBytes)) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  if (!(region_id ? context.capture->ReadRegion(*region_id, static_cast<size_t>(*offset), result) :
                    context.capture->Read(static_cast<size_t>(*offset), result))) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  std::move(reply).Run(std::move(result), {});
}
std::string AssistantBrowserBroker::ScreenshotScopeError(
    const std::string& context_id, const std::string& capture_id) {
  const auto found = contexts_.find(context_id);
  if (found == contexts_.end()) return "scope-mismatch";
  auto& context = *found->second;
  if (!context.capture || context.capture->id() != capture_id || !context.screenshot_owner)
    return "scope-mismatch";
  const auto& owner = *context.screenshot_owner;
  const auto surface = surfaces_.find(owner.surface);
  if (!IsAssistantMode() || !profile_ || !IsAssistantProfileSupported(profile_) ||
      surface == surfaces_.end() || !surface->second->confirmed || !surface->second->visible ||
      surface->second->context_id != context_id) return "scope-mismatch";
  const auto* tab_id = owner.document.FindString("tabId");
  const auto grant = context.grants.find(owner.session);
  if (!tab_id || grant == context.grants.end() || grant->second.revision != owner.revision ||
      !grant->second.pins.contains(*tab_id) || !grant->second.documents.contains(*tab_id) ||
      !SameDocument(grant->second.documents.at(*tab_id), owner.document)) return "not-shared";
  std::string reason;
  const auto current = TabDocument(context, *tab_id, reason);
  auto* frame = owner.native_document.AsRenderFrameHostIfValid();
  if (!current || !frame || !owner.tab || current->tab.get() != owner.tab.get() ||
      current->document.AsRenderFrameHostIfValid() != frame ||
      !SameDocument(current->value, owner.document) || !context.window ||
      context.window->GetActiveTabInterface() != current->tab.get() ||
      AssistantTabData::GetOrCreateForWebContents(current->tab->GetContents())->binding() != owner.session)
    return "stale-document";
  auto* contents = current->tab->GetContents();
  auto* view = contents->GetRenderWidgetHostView();
  if (contents->GetVisibility() != content::Visibility::VISIBLE || !view || !view->IsShowing() ||
      view->GetViewBounds().IsEmpty()) return "unavailable";
  return {};
}
void AssistantBrowserBroker::HandleScreenshot(
    WindowContext& context, const std::string& rpc_id, const std::string& method,
    const base::DictValue& payload, const std::string& session_id,
    AssistantNativeChannel::Reply reply) {
  const auto* surface_id = payload.FindString("surfaceId");
  const auto* request_id = payload.FindString("requestId");
  const auto* capture_id = payload.FindString("captureId");
  const bool beginning = method == "context/screenshot-begin";
  const bool reading = method == "context/screenshot-read";
  const bool releasing = method == "context/screenshot-release";
  const bool keys = beginning
      ? Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "revision", "document"})
      : reading ? Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "captureId", "offset"})
                : Exact(payload, {"contextId", "surfaceId", "sessionId", "requestId", "captureId"});
  if (!keys || !Identifier(surface_id) || !Identifier(request_id) ||
      (!beginning && !Identifier(capture_id))) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  const auto surface = surfaces_.find(*surface_id);
  const bool owns_capture = !beginning && context.capture && context.screenshot_owner &&
      context.capture->id() == *capture_id && context.screenshot_owner->surface == *surface_id &&
      context.screenshot_owner->session == session_id && context.screenshot_owner->request == *request_id;
  // A hidden/closed surface can clean up its own handle, never acquire pixels.
  if ((!releasing || !owns_capture) &&
      (surface == surfaces_.end() || !surface->second->confirmed || !surface->second->visible ||
       surface->second->context_id != context.id)) {
    std::move(reply).Run({}, "scope-mismatch"); return;
  }
  if (releasing) {
    if (context.capture && context.capture->id() == *capture_id) {
      if (!owns_capture) { std::move(reply).Run({}, "scope-mismatch"); return; }
      context.capture.reset(); context.capture_request_id.clear(); context.screenshot_owner.reset();
    }
    std::move(reply).Run(base::DictValue().Set("released", true), {}); return;
  }
  if (beginning) {
    const auto revision = payload.FindInt("revision");
    const auto* document = payload.FindDict("document");
    const auto* tab_id = document ? document->FindString("tabId") : nullptr;
    if (!revision || *revision < 0 || !document || !Identifier(tab_id)) {
      std::move(reply).Run({}, "protocol-error"); return;
    }
    std::string reason;
    auto current = TabDocument(context, *tab_id, reason);
    if (!current || !SameDocument(current->value, *document)) {
      std::move(reply).Run({}, current ? "stale-document" : reason); return;
    }
    for (auto& [id, window] : contexts_) {
      if (window->capture) window->capture->CheckCurrent();
    }
    if ((context.capture && !context.capture->canceled()) || CapturePending(context) || ActiveCaptureCount() >= 4) {
      std::move(reply).Run({}, "unavailable"); return;
    }
    context.capture = std::make_unique<AssistantCapture>(context.window, current->tab,
        current->document, *surface_id, session_id, current->value.Clone());
    context.capture_request_id = rpc_id;
    context.screenshot_owner.emplace(WindowContext::ScreenshotOwner{
        *surface_id, session_id, *request_id, *revision, current->value.Clone(),
        current->document, current->tab});
    const std::string captured_id = context.capture->id();
    const auto error = ScreenshotScopeError(context.id, captured_id);
    if (!error.empty()) {
      context.capture.reset(); context.capture_request_id.clear(); context.screenshot_owner.reset();
      std::move(reply).Run({}, error); return;
    }
    context.capture->StartViewportLater(base::BindRepeating(
        [](base::WeakPtr<AssistantBrowserBroker> broker, const std::string& context_id,
           const std::string& capture_id) {
          return broker ? broker->ScreenshotScopeError(context_id, capture_id) : std::string("scope-mismatch");
        }, weak_factory_.GetWeakPtr(), context.id, captured_id));
    std::move(reply).Run(base::DictValue().Set("captureId", captured_id), {}); return;
  }
  if (!owns_capture) { std::move(reply).Run({}, "scope-mismatch"); return; }
  if (method == "context/screenshot-status") {
    auto result = context.capture->Status();
    if (auto* manifest = result.FindDict("manifest")) {
      manifest->Set("requestId", *request_id);
      manifest->Set("revision", context.screenshot_owner->revision);
    }
    std::move(reply).Run(std::move(result), {}); return;
  }
  const auto offset = payload.FindInt("offset");
  if (!offset || *offset < 0 || *offset > static_cast<int>(AssistantCapture::kMaxBytes)) {
    std::move(reply).Run({}, "protocol-error"); return;
  }
  base::DictValue result;
  if (!context.capture->Read(static_cast<size_t>(*offset), result)) {
    std::move(reply).Run({}, "stale-document"); return;
  }
  std::move(reply).Run(std::move(result), {});
}
void AssistantBrowserBroker::CancelRequest(const std::string& id) {
  const auto screenshot_owner = weak_factory_.GetWeakPtr();
  for (auto& [context_id, context] : contexts_)
    for (auto& [request, binding] : context->navigations)
      binding->end_replies.erase(id);
  std::vector<std::pair<std::string, std::shared_ptr<NavigationBinding>>> workspace_ops;
  for (const auto& [context_id, context] : contexts_)
    for (const auto& [request, binding] : context->navigations)
      if (!binding->IsSourceBound() && binding->operation != "action" && binding->rpc == id)
        workspace_ops.emplace_back(context_id, binding);
  for (const auto& [context_id, binding] : workspace_ops)
    FinishWorkspaceOperation(context_id, binding, id, "unknown");
  for (auto& [context_id, context] : contexts_)
    RetireNavigations(*context, [&](const NavigationBinding& binding) {
      return binding.bind_rpc == id || (binding.IsSourceBound() && binding.rpc == id);
    });
  RetireLinkedActions([&](const LinkedAction& action) {
    return action.rpc == id;
  });
  reads_.erase(id);
  for (auto& [context_id, context] : contexts_) if (context->actions) context->actions->CancelRequest(id);
  // A canceled begin may have committed before its reply was delivered. Its
  // caller then has no captureId to release, so retain the original RPC id too.
  for (auto& [context_id, context] : contexts_)
    if (context->capture && context->capture_request_id == id)
      context->capture->Cancel("canceled");
  for (auto& [context_id, context] : contexts_)
    if (context->workspace_preview && context->workspace_preview_rpc == id)
      context->workspace_preview->Cancel("canceled");
  if (!screenshot_owner) return;
  std::vector<std::pair<std::string, std::string>> screenshots;
  for (const auto& [context_id, context] : contexts_)
    if (context->workspace_screenshot && context->workspace_screenshot->begin_rpc == id)
      screenshots.emplace_back(context_id, context->workspace_screenshot->id);
  const auto owner = screenshot_owner;
  for (const auto& [context_id, capture_id] : screenshots) {
    if (!owner) return;
    owner->CancelWorkspaceScreenshot(context_id, capture_id, "canceled");
  }
}
void AssistantBrowserBroker::FinishSelection(const std::string& id,
    const std::string& text, bool too_large) {
  auto found = reads_.find(id); if (found == reads_.end()) return;
  auto read = std::move(found->second); reads_.erase(found);
  auto context = contexts_.find(read->context_id);
  if (context == contexts_.end()) { std::move(read->reply).Run({}, "scope-mismatch"); return; }
  std::string reason;
  auto current = TabDocument(*context->second, *read->document->value.FindString("tabId"), reason);
  auto* frame = read->document->document.AsRenderFrameHostIfValid();
  auto* active = context->second->window->GetActiveTabInterface();
  if (!current || !frame || !active || active != current->tab.get() ||
      current->document.AsRenderFrameHostIfValid() != frame || !SameDocument(current->value, read->document->value) ||
      AssistantTabData::GetOrCreateForWebContents(active->GetContents())->binding() != read->session_id) {
    std::move(read->reply).Run({}, "stale-document"); return;
  }
  if (too_large || base::UTF8ToUTF16(text).size() > 8000) { std::move(read->reply).Run({}, "selection-too-large"); return; }
  if (text.empty()) { std::move(read->reply).Run({}, "no-selection"); return; }
  auto result = base::DictValue().Set("selectionId", base::Uuid::GenerateRandomV4().AsLowercaseString())
      .Set("sessionId", read->session_id).Set("document", read->document->value.Clone())
      .Set("capturedAt", base::TimeFormatAsIso8601(base::Time::Now()))
      .Set("text", text);
  std::move(read->reply).Run(std::move(result), {});
}
}  // namespace aegis::assistant
