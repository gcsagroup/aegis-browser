// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis_agent/assistant_selection_intents.h"

#include <algorithm>
#include <utility>
#include "base/functional/bind.h"
#include "base/i18n/time_formatting.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/uuid.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "services/service_manager/public/cpp/interface_provider.h"
#include "third_party/blink/public/mojom/content_extraction/ai_page_content.mojom.h"
#include "url/origin.h"

namespace aegis::assistant {
struct AssistantSelectionIntents::Intent {
  std::string id, session, url, title, text, captured_at, error;
  std::u16string expected;
  content::WeakDocumentPtr document;
  base::WeakPtr<BrowserWindowInterface> window;
  base::TimeTicks expires;
  bool completed = false;
  bool sharing_denied = false;
  bool sharing_spent = false;
  mojo::Remote<blink::mojom::AIPageContentAgent> agent;
  base::OnceClosure show;
};
WEB_CONTENTS_USER_DATA_KEY_IMPL(AssistantSelectionIntents);
AssistantSelectionIntents::AssistantSelectionIntents(content::WebContents* contents)
    : WebContentsUserData(*contents) {}
AssistantSelectionIntents::~AssistantSelectionIntents() = default;

bool AssistantSelectionIntents::Current(const Intent& intent) {
  auto* frame = intent.document.AsRenderFrameHostIfValid();
  auto* tab = tabs::TabInterface::MaybeGetFromContents(&GetWebContents());
  return intent.window && !intent.window->IsDeleteScheduled() && frame &&
      frame == GetWebContents().GetPrimaryMainFrame() && frame->IsActive() &&
      frame->IsRenderFrameLive() && !frame->IsErrorDocument() &&
      !GetWebContents().GetController().GetPendingEntry() &&
      frame->GetLastCommittedURL().spec() == intent.url && tab &&
      tab->GetBrowserWindowInterface() == intent.window.get() &&
      intent.window->GetProfile() == GetWebContents().GetBrowserContext() &&
      IsAssistantProfileSupported(intent.window->GetProfile()) &&
      (intent.session.empty() || AssistantTabData::GetOrCreateForWebContents(&GetWebContents())->binding() == intent.session);
}
void AssistantSelectionIntents::Prune() {
  std::erase_if(intents_, [&](const auto& intent) {
    return base::TimeTicks::Now() >= intent->expires || !Current(*intent);
  });
}
bool AssistantSelectionIntents::CanCapture(
    base::WeakPtr<BrowserWindowInterface> window, content::WeakDocumentPtr document) {
  auto* frame = document.AsRenderFrameHostIfValid();
  auto* contents = frame ? content::WebContents::FromRenderFrameHost(frame) : nullptr;
  auto* tab = contents ? tabs::TabInterface::MaybeGetFromContents(contents) : nullptr;
  if (!IsAssistantMode() || !AssistantTabData::Enabled() || !window || !frame || !tab ||
      !IsAssistantProfileSupported(window->GetProfile()) || window->IsDeleteScheduled() ||
      window->GetProfile() != contents->GetBrowserContext() ||
      tab->GetBrowserWindowInterface() != window.get() || window->GetActiveTabInterface() != tab ||
      frame != contents->GetPrimaryMainFrame() || !frame->IsActive() || !frame->IsRenderFrameLive() ||
      frame->IsErrorDocument() || contents->GetController().GetPendingEntry() ||
      !frame->GetLastCommittedURL().SchemeIsHTTPOrHTTPS() || frame->GetLastCommittedURL().has_username() ||
      frame->GetLastCommittedURL().spec().size() > 4096 ||
      frame->GetLastCommittedURL().has_password() || frame->GetLastCommittedOrigin().opaque() ||
      contents->GetContentsMimeType() != "text/html") return false;
  auto* owner = FromWebContents(contents);
  if (owner) owner->Prune();
  return !owner || owner->intents_.size() < 16;
}
bool AssistantSelectionIntents::Capture(
    base::WeakPtr<BrowserWindowInterface> window,
    content::WeakDocumentPtr document, const std::u16string& expected_text,
    base::OnceClosure show_sidebar) {
  if (expected_text.empty() || !CanCapture(window, document)) return false;
  auto* frame = document.AsRenderFrameHostIfValid();
  auto* contents = content::WebContents::FromRenderFrameHost(frame);
  auto* owner = GetOrCreateForWebContents(contents); owner->Prune();
  if (owner->intents_.size() >= 16) return false;
  auto intent = std::make_unique<Intent>();
  intent->id = base::Uuid::GenerateRandomV4().AsLowercaseString();
  intent->session = AssistantTabData::GetOrCreateForWebContents(contents)->binding();
  intent->document = document; intent->window = window;
  intent->url = frame->GetLastCommittedURL().spec();
  auto title = contents->GetTitle().substr(0, 512);
  if (!title.empty() && title.back() >= 0xd800 && title.back() <= 0xdbff) title.pop_back();
  intent->title = base::UTF16ToUTF8(title);
  intent->expected = expected_text.size() <= 8000 ? expected_text : std::u16string();
  intent->expires = base::TimeTicks::Now() + base::Minutes(2);
  intent->show = std::move(show_sidebar);
  const std::string id = intent->id;
  frame->GetRemoteInterfaces()->GetInterface(intent->agent.BindNewPipeAndPassReceiver());
  auto* agent = intent->agent.get(); owner->intents_.push_back(std::move(intent));
  owner->intents_.back()->agent.set_disconnect_handler(base::BindOnce(
      &AssistantSelectionIntents::Finish, owner->weak_factory_.GetWeakPtr(), id, std::string(), false));
  agent->GetAssistantTextSelection(base::BindOnce(
      &AssistantSelectionIntents::Finish, owner->weak_factory_.GetWeakPtr(), id));
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(FROM_HERE,
      base::BindOnce(&AssistantSelectionIntents::Finish, owner->weak_factory_.GetWeakPtr(), id, std::string(), false), base::Seconds(8));
  return true;
}
void AssistantSelectionIntents::Finish(const std::string& id,
                                        const std::string& text, bool too_large) {
  Prune();
  auto found = std::ranges::find_if(intents_, [&](const auto& value) { return value->id == id; });
  if (found == intents_.end() || (*found)->completed) return;
  auto& intent = **found;
  auto* tab = tabs::TabInterface::MaybeGetFromContents(&GetWebContents());
  if (!tab || intent.window->GetActiveTabInterface() != tab) { intents_.erase(found); return; }
  intent.completed = true;
  if (too_large || base::UTF8ToUTF16(text).size() > 8000 || intent.expected.empty()) intent.error = "selection-too-large";
  else if (text.empty() || !base::IsStringUTF8(text) || base::UTF8ToUTF16(text) != intent.expected) intent.error = "no-selection";
  else { intent.text = text; intent.captured_at = base::TimeFormatAsIso8601(base::Time::Now()); }
  intent.expected.clear(); intent.agent.reset();
  auto show = std::move(intent.show);
  // Showing UI and notifying observers may destroy this tab. No member access follows.
  auto weak = weak_factory_.GetWeakPtr();
  std::move(show).Run();
  if (weak) weak->changed_.Notify();
}
void AssistantSelectionIntents::BindFirstSession(const std::string& session) {
  for (auto& intent : intents_) if (intent->session.empty()) intent->session = session;
}
base::ListValue AssistantSelectionIntents::Pending(
    BrowserWindowInterface* window, const std::string& session) {
  Prune(); base::ListValue result;
  for (const auto& intent : intents_) if (intent->completed && intent->window.get() == window && intent->session == session) result.Append(intent->id);
  return result;
}
base::DictValue AssistantSelectionIntents::Read(
    const std::string& id, BrowserWindowInterface* window,
    const std::string& session, std::string& error) {
  Prune();
  for (const auto& intent : intents_) if (intent->id == id && intent->completed && intent->window.get() == window && intent->session == session) {
    error = intent->error;
    if (!error.empty()) return {};
    return base::DictValue().Set("selectionId", id).Set("text", intent->text)
        .Set("capturedAt", intent->captured_at).Set("title", intent->title);
  }
  error = "stale-document"; return {};
}
bool AssistantSelectionIntents::Acknowledge(
    const std::string& id, BrowserWindowInterface* window, const std::string& session) {
  Prune();
  const auto count = std::erase_if(intents_, [&](const auto& intent) {
    return intent->id == id && intent->completed && intent->window.get() == window && intent->session == session;
  });
  if (count) changed_.Notify();
  return count != 0;
}
bool AssistantSelectionIntents::CheckSharing(
    const std::string& id, BrowserWindowInterface* window,
    const std::string& session, std::string& error) {
  Prune();
  for (const auto& intent : intents_)
    if (intent->id == id && intent->completed && intent->window.get() == window &&
        intent->session == session) {
      error = intent->error;
      if (!error.empty()) return false;
      if (intent->sharing_denied || intent->sharing_spent) {
        error = "quote-sharing-retired";
        return false;
      }
      return true;
    }
  error = "stale-document";
  return false;
}
bool AssistantSelectionIntents::SpendSharing(
    const std::string& id, BrowserWindowInterface* window,
    const std::string& session, std::string& error) {
  if (!CheckSharing(id, window, session, error)) return false;
  for (auto& intent : intents_)
    if (intent->id == id) { intent->sharing_spent = true; return true; }
  error = "stale-document";  // No callbacks/yields occur between these checks.
  return false;
}
void AssistantSelectionIntents::DenySharing(
    BrowserWindowInterface* window, const std::string& session) {
  Prune();
  for (auto& intent : intents_)
    if (intent->window.get() == window &&
        (intent->session.empty() || intent->session == session))
      intent->sharing_denied = true;
}
base::CallbackListSubscription AssistantSelectionIntents::Observe(base::RepeatingClosure callback) {
  return changed_.Add(std::move(callback));
}
}  // namespace aegis::assistant
