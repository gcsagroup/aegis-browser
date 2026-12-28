// Copyright 2026 GCSA
#include <memory>
#include <algorithm>
#include <string>
#include <string_view>
#include <vector>

#include "base/command_line.h"
#include "base/base64.h"
#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/files/scoped_temp_dir.h"
#include "base/run_loop.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/threading/thread_restrictions.h"
#include "base/functional/bind.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/uuid.h"
#include "base/test/bind.h"
#include "base/test/test_future.h"
#include "base/test/run_until.h"
#include "base/test/scoped_feature_list.h"
#include "base/test/scoped_run_loop_timeout.h"
#include "base/timer/elapsed_timer.h"
#include "base/values.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/download/download_prefs.h"
#include "chrome/browser/actor/actor_task.h"
#include "chrome/browser/actor/ui/actor_ui_tab_controller_interface.h"
#include "chrome/browser/actor/ui/actor_ui_state_manager_interface.h"
#include "chrome/browser/actor/ui/handoff_button_controller.h"
#include "chrome/browser/actor/ui/ui_event.h"
#include "chrome/browser/actor/ui/actor_task_unload_handler.h"
#include "chrome/browser/ui/webui/webui_embedding_context.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_tabstrip.h"
#include "chrome/browser/ui/unload_controller.h"
#include "chrome/browser/ui/tabs/tab_group_model.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_capture.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_page_actions.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_selection_intents.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_workspace_page.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/common/actor/action_result.h"
#include "chrome/common/chrome_features.h"
#include "chrome/test/base/in_process_browser_test.h"
#include "chrome/test/base/ui_test_utils.h"
#include "components/tabs/public/tab_interface.h"
#include "components/download/public/common/download_item.h"
#include "content/public/browser/download_manager.h"
#include "components/actor/core/actor_features.h"
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_process_host.h"
#include "content/public/browser/render_view_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/web_contents.h"
#include "content/public/test/browser_test.h"
#include "content/public/test/browser_test_utils.h"
#include "third_party/blink/public/common/input/web_mouse_wheel_event.h"
#include "crypto/hash.h"
#include "ui/views/widget/widget.h"
#include "ui/views/interaction/element_tracker_views.h"
#include "ui/views/window/dialog_delegate.h"
#include "ui/aura/window.h"
#include "ui/base/base_window.h"
#include "ui/snapshot/snapshot_aura.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "net/test/embedded_test_server/http_request.h"
#include "net/test/embedded_test_server/http_response.h"
#include "net/test/embedded_test_server/controllable_http_response.h"
#include "ui/accessibility/platform/ax_platform.h"
#include "ui/gfx/codec/jpeg_codec.h"
#include "ui/gfx/codec/png_codec.h"
#include "ui/gfx/geometry/size_conversions.h"
#include "ui/gfx/image/image.h"
#include "url/origin.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkColor.h"

namespace aegis::assistant {
class AssistantWorkspaceTestAccess {
 public:
  static std::shared_ptr<AssistantPageActions> Runner(AssistantBrowserBroker& broker) {
    return broker.actions_.size() == 1 ? broker.actions_.begin()->second.runner : nullptr;
  }
};
namespace {
#include "chrome/browser/ui/webui/aegis_agent/assistant_window_snapshot_browsertest.inc"
class OnWorkspaceInsert : public TabStripModelObserver {
 public:
  base::OnceClosure callback;
  base::OnceClosure activated;
  base::OnceClosure group_added;
  void OnTabStripModelChanged(TabStripModel*, const TabStripModelChange& change,
                              const TabStripSelectionChange& selection) override {
    if (change.type() == TabStripModelChange::kInserted && callback)
      std::move(callback).Run();
    if (selection.active_tab_changed() && activated) std::move(activated).Run();
  }
  void OnTabGroupAdded(const tab_groups::TabGroupId&) override {
    if (group_added) std::move(group_added).Run();
  }
};

// Production Broker and real hidden renderers; no model, CDP or fake read body.
class AssistantWorkspaceBrowserTest : public InProcessBrowserTest {
 protected:
  static constexpr char kSurface[] = "workspace-surface";
  static constexpr char kSession[] = "workspace-chat";
  void SetUpCommandLine(base::CommandLine* command) override {
    InProcessBrowserTest::SetUpCommandLine(command);
    command->AppendSwitch("aegis-assistant-runtime");
    command->AppendSwitchASCII("aegis-assistant-native-channel", "stdio-v2");
  }
  void SetUpOnMainThread() override {
    if (base::CommandLine::ForCurrentProcess()->HasSwitch("aegis-test-isolate-uia")) {
      ui::AXPlatform::GetInstance().DisableActiveUiaProvider();
      ASSERT_FALSE(ui::AXPlatform::GetInstance().IsUiaProviderEnabled());
    }
    server_.RegisterRequestHandler(base::BindRepeating(
        [](const net::test_server::HttpRequest& request)
            -> std::unique_ptr<net::test_server::HttpResponse> {
          auto response = std::make_unique<net::test_server::BasicHttpResponse>();
          if (request.relative_url == "/inline-image") {
            response->set_content_type("text/plain");
            response->AddCustomHeader("Content-Disposition", "inline");
            response->set_content("inline");
            return response;
          }
          if (request.relative_url == "/force-save" || request.relative_url == "/force-save?from-user") {
            response->set_content_type("text/plain");
            response->AddCustomHeader("Content-Disposition", "attachment; filename=sample.txt");
            response->set_content("local test only");
            return response;
          }
          if (request.relative_url == "/bounce-to-save") {
            response->set_code(net::HTTP_FOUND);
            response->AddCustomHeader("Location", "/force-save");
            return response;
          }
          if (request.relative_url == "/download-source.txt") {
            response->set_content_type("text/plain");
            response->set_content("AEGIS-ORIGINAL-TEXT\n");
            return response;
          }
          response->set_content_type("text/html");
          if (request.relative_url == "/to-error") {
            response->set_code(net::HTTP_FOUND);
            response->AddCustomHeader("Location", "/missing-final");
            return response;
          }
          if (request.relative_url == "/missing-final") {
            response->set_code(net::HTTP_NOT_FOUND);
            return response;
          }
          if (request.relative_url == "/double-click") {
            response->set_content(R"HTML(<!doctype html><title>Double</title>
<button type="button" aria-label="Double action" ondblclick="document.title='Done'">Double action</button>)HTML");
            return response;
          }
          if (request.relative_url == "/hover") {
            response->set_content(R"HTML(<!doctype html><title>Owned hover page</title>
<style>
body{margin:16px}#css-wrap{width:280px;height:132px}
#css-host{width:260px;height:72px;text-align:left}
#css-icon{width:28px;height:28px;margin-right:180px}
#css-menu,#js-menu{display:none}#css-wrap:has(#css-icon:hover) #css-menu{display:block}
#js-target{width:220px;height:64px}
</style>
<div id=css-wrap><button type=button id=css-host aria-label="CSS hover parent">
<svg id=css-icon role=img aria-label="CSS hover icon" viewBox="0 0 28 28">
<rect width=28 height=28 fill=blue /></svg></button>
<button type=button id=css-menu aria-label="CSS menu action">CSS menu action</button></div>
<button type=button id=js-target aria-label="JS hover target">JS hover target</button>
<button type=button id=js-menu aria-label="JS menu action">JS menu action</button>
<form><button type=submit>Submit</button></form>
<script>
window.hoverMoves=0;window.iconMoves=0;window.jsEnters=0;
window.downs=0;window.ups=0;window.clicks=0;window.submits=0;
document.addEventListener('mousemove',()=>++hoverMoves,true);
document.querySelector('#css-icon').addEventListener('mousemove',()=>++iconMoves);
document.querySelector('#js-target').addEventListener('mouseenter',()=>{
 ++jsEnters;document.querySelector('#js-menu').style.display='block';});
document.addEventListener('mousedown',()=>++downs,true);
document.addEventListener('mouseup',()=>++ups,true);
document.addEventListener('click',()=>++clicks,true);
document.addEventListener('submit',e=>{++submits;e.preventDefault()},true);
window.visibilityLog=[document.visibilityState];
document.addEventListener('visibilitychange',()=>visibilityLog.push(document.visibilityState));
</script>)HTML");
            return response;
          }
          if (request.relative_url.starts_with("/actor")) {
            response->set_content("<!doctype html><title>Owned Actor page</title>"
                "<input id=name aria-label='Draft'><button type=button id=change onclick='window.clicks++'>Count</button>"
                "<a id=next href='/actor-next'>Next document</a><a href='#bottom'>Section</a>"
                "<form onsubmit='window.submits++;return false'><button type=submit>Submit order</button></form>"
                "<div style='height:2600px'>Long page</div><p id=bottom>End</p>"
                "<script>window.clicks=0;window.submits=0;window.visibilityLog=[document.visibilityState];"
                "document.addEventListener('visibilitychange',()=>visibilityLog.push(document.visibilityState));</script>");
            return response;
          }
          response->set_content("<!doctype html><title>Workspace page</title>"
              "<h1>Workspace real hidden content</h1><p>" + request.relative_url +
              "</p><input id=focus value='private-control-value'>"
              "<script>window.visibilityLog=[document.visibilityState];"
              "document.addEventListener('visibilitychange',()=>visibilityLog.push(document.visibilityState));"
              "</script>");
          return response;
        }));
    ASSERT_TRUE(server_.Start());
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server_.GetURL("/user")));
    source_ = browser()->GetActiveTabInterface()->GetContents()->GetWeakPtr();
    ASSERT_TRUE(content::ExecJs(source_.get(), "document.querySelector('#focus').focus()"));
    AssistantTabData::GetOrCreateForWebContents(source_.get())->SetBinding("user-chat");
    broker_ = std::make_unique<AssistantBrowserBroker>(browser()->GetProfile(),
        base::BindRepeating([](const std::string&) {}),
        base::BindRepeating([](const std::string&, int) {}));
    ASSERT_TRUE(broker_->OpenSurface(kSurface, browser()->GetWeakPtr(), registration_));
    ASSERT_EQ(1, registration_.FindInt("workspaceVersion"));
    ASSERT_EQ(2, registration_.FindInt("workspaceActionsVersion"));
    ASSERT_EQ(1, registration_.FindInt("workspaceHoverVersion"));
    context_ = *registration_.FindString("contextId");
    ASSERT_TRUE(broker_->ConfirmSurface(kSurface));
    auto state = Rpc("context/conversation-view", base::DictValue()
        .Set("surfaceId", kSurface).Set("operation", "state"));
    auto selected = Rpc("context/conversation-view", base::DictValue().Set("surfaceId", kSurface)
        .Set("operation", "select").Set("sessionId", kSession).Set("expectedStamp", *state.FindString("stamp")));
    view_stamp_ = *selected.FindString("stamp");
  }
  void TearDownOnMainThread() override { broker_.reset(); }
  base::DictValue Rpc(const std::string& method, base::DictValue payload,
                      const std::string& error = {}) {
    payload.Set("contextId", context_);
    base::test::TestFuture<base::DictValue, std::string> result;
    broker_->HandleRequest("workspace-rpc-" + std::to_string(++serial_), method, payload, result.GetCallback());
    EXPECT_TRUE(result.Wait());
    EXPECT_EQ(error, result.Get<1>());
    return result.Get<0>().Clone();
  }
  base::DictValue Bind(const std::string& rid) {
    return Rpc("context/navigation-bind", base::DictValue().Set("surfaceId", kSurface)
        .Set("sessionId", kSession).Set("requestId", rid)
        .Set("purpose", "conversation-view").Set("viewStamp", view_stamp_));
  }
  base::DictValue CurrentSelector() {
    const auto catalog = Rpc("context/catalog", base::DictValue());
    const auto* rows = catalog.FindList("tabs");
    const auto* active_id = catalog.FindString("activeTabId");
    if (!rows || !active_id || !catalog.FindString("selectionStamp")) return {};
    for (const auto& row : *rows) {
      const auto& item = row.GetDict();
      if (item.FindString("tabId") && *item.FindString("tabId") == *active_id) {
        return base::DictValue().Set("sourceId", *item.FindString("tabId"))
            .Set("sourceStamp", *item.FindString("navigationStamp"))
            .Set("expectedSelectionStamp", *catalog.FindString("selectionStamp"));
      }
    }
    return {};
  }
  base::DictValue BindCurrent(const std::string& rid, const base::DictValue& selector,
                             const std::string& error = {}) {
    return Rpc("context/navigation-bind", base::DictValue().Set("surfaceId", kSurface)
        .Set("sessionId", kSession).Set("requestId", rid)
        .Set("purpose", "conversation-view").Set("viewStamp", view_stamp_)
        .Set("currentSource", selector.Clone()), error);
  }
  base::DictValue Owner(const std::string& rid, const base::DictValue& binding) {
    return base::DictValue().Set("contextId", context_).Set("surfaceId", kSurface)
        .Set("sessionId", kSession).Set("requestId", rid).Set("token", *binding.FindString("token"));
  }
  base::DictValue Work(const std::string& rid, const base::DictValue& binding,
                       base::DictValue args, const std::string& error = {}) {
    const bool control = args.FindString("operation") && *args.FindString("operation") == "control";
    if (!control && control_epochs_.contains(rid) && !args.contains("controlEpoch"))
      args.Set("controlEpoch", control_epochs_.at(rid));
    auto payload = Owner(rid, binding); payload.Merge(std::move(args));
    auto result = Rpc("context/workspace", std::move(payload), error);
    if (control && result.FindString("epoch")) control_epochs_.insert_or_assign(rid, *result.FindString("epoch"));
    return result;
  }
  base::DictValue Open(const std::string& rid, const base::DictValue& binding,
                       const std::string& path) {
    return Work(rid, binding, base::DictValue().Set("operation", "open").Set("url", server_.GetURL(path).spec()));
  }
  base::DictValue List(const std::string& rid, const base::DictValue& binding) {
    return Work(rid, binding, base::DictValue().Set("operation", "list"));
  }
  base::DictValue Target(const std::string& operation, const base::DictValue& page) {
    return base::DictValue().Set("operation", operation).Set("targetId", *page.FindString("targetId"))
        .Set("targetStamp", *page.FindString("targetStamp"));
  }
  base::DictValue Page(const std::string& rid, const base::DictValue& binding, size_t index = 0) {
    auto list = List(rid, binding);
    EXPECT_GT(list.FindList("pages")->size(), index);
    return (*list.FindList("pages"))[index].GetDict().Clone();
  }
  base::DictValue Act(const std::string& rid, const base::DictValue& binding,
      const base::DictValue& page, base::DictValue query, const std::string& error = {}) {
    auto args = Target("action", page); args.Set("query", std::move(query));
    return Work(rid, binding, std::move(args), error);
  }
  base::DictValue PinMaterials(const base::DictValue& catalog, const std::vector<std::string>& selected) {
    base::ListValue ids, documents;
    for (const auto& value : *catalog.FindList("tabs")) {
      const auto& row = value.GetDict();
      if (std::ranges::find(selected, *row.FindString("tabId")) == selected.end()) continue;
      EXPECT_TRUE(row.FindString("documentId"));
      if (!row.FindString("documentId")) continue;
      auto document = registration_.FindDict("scope")->Clone();
      for (const auto* key : {"tabId", "documentId", "url", "title"}) document.Set(key, *row.FindString(key));
      ids.Append(*row.FindString("tabId")); documents.Append(std::move(document));
    }
    return Rpc("context/pins", base::DictValue().Set("sessionId", kSession)
        .Set("tabIds", std::move(ids)).Set("documents", std::move(documents)));
  }
  int Node(const base::DictValue& result, int control_type) {
    const auto* action = result.FindDict("action");
    const auto* nodes = action ? action->FindList("nodes") : nullptr;
    if (nodes) for (const auto& value : *nodes)
      if (value.GetDict().FindInt("form_control_type") == control_type)
        return value.GetDict().FindInt("node_id").value_or(0);
    return 0;
  }
  int LabelledNode(const base::DictValue& result, std::string_view label) {
    const auto* action = result.FindDict("action");
    const auto* nodes = action ? action->FindList("nodes") : nullptr;
    int found = 0;
    if (nodes) for (const auto& value : *nodes) {
      const auto* actual = value.GetDict().FindString("label");
      if (actual && *actual == label) {
        if (found) return 0;
        found = value.GetDict().FindInt("node_id").value_or(0);
      }
    }
    return found;
  }
  void VerifyClickCreatedChild(bool anchor, bool at_limit = false,
                              bool cross_origin = false,
                              bool controlled = true);
  void VerifyPauseAttribution(bool from_actor) {
    const auto binding = Bind("actor-pause");
    ASSERT_TRUE(Open("actor-pause", binding, "/actor").FindString("createdTabId"));
    auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
    const auto page = Page("actor-pause", binding);
    const auto observed = Act("actor-pause", binding, page, base::DictValue().Set("operation", "observe"));
    const int button = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
    ASSERT_GT(button, 0);
    auto payload = Owner("actor-pause", binding); payload.Merge(Target("action", page));
    payload.Set("query", base::DictValue().Set("operation", "click")
        .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", button));
    base::test::TestFuture<base::DictValue, std::string> pending;
    broker_->HandleRequest("actor-pause-click", "context/workspace", payload, pending.GetCallback());
    ASSERT_FALSE(pending.IsReady());
    auto* task = actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(
        *tabs::TabInterface::GetFromContents(work));
    ASSERT_TRUE(task);
    // PerformActions may still be completing its official AddTab readiness.
    // Pause the real in-flight Act, rather than assuming dispatch is immediate.
    ASSERT_TRUE(base::test::RunUntil([&] {
      return task->GetState() == actor::ActorTask::State::kActing || pending.IsReady();
    }));
    ASSERT_FALSE(pending.IsReady());
    ASSERT_EQ(actor::ActorTask::State::kActing, task->GetState());
    const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
    task->Pause(from_actor);
    EXPECT_TRUE(runner->ControlPauseRequested());
    EXPECT_FALSE(pending.IsReady());  // Never StopTask inside Pause's Act callback.
    ASSERT_TRUE(pending.Wait());
    ASSERT_TRUE(base::test::RunUntil([&] {return runner->idle();}));
    EXPECT_EQ(!from_actor, runner->UserStopRequested());
    if (from_actor) {
      EXPECT_EQ("", pending.Get<1>());
      ASSERT_TRUE(pending.Get<0>().FindDict("action"));
      EXPECT_EQ("unknown", *pending.Get<0>().FindDict("action")->FindString("status"));
      EXPECT_EQ(1u, List("actor-pause", binding).FindList("pages")->size());
      Act("actor-pause", binding, page, base::DictValue().Set("operation", "observe"), "canceled");
      auto navigate = Target("navigate", page); navigate.Set("url", server_.GetURL("/must-not-load-paused").spec());
      Work("actor-pause", binding, std::move(navigate), "unavailable");
      Work("actor-pause", binding, base::DictValue().Set("operation", "open")
          .Set("url", server_.GetURL("/must-not-create-paused").spec()), "unavailable");
      // B reuses the physical runner, clearing its pause flag and replacing its
      // last tombstone. A's own permission must remain paused independently.
      const auto next = Bind("after-actor-pause");
      ASSERT_TRUE(Act("after-actor-pause", next, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
      Rpc("context/navigation-end", Owner("after-actor-pause", next));
      Act("actor-pause", binding, page, base::DictValue().Set("operation", "observe"), "canceled");
      EXPECT_EQ(1u, List("actor-pause", binding).FindList("pages")->size());
    } else {
      EXPECT_EQ("canceled", pending.Get<1>());
      Act("actor-pause", binding, page, base::DictValue().Set("operation", "observe"), "scope-mismatch");
    }
    EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
    Rpc("context/navigation-end", Owner("actor-pause", binding));
  }
  base::DictValue PreviewQuery(base::DictValue query) {
    query.Set("contextId", context_); query.Set("surfaceId", kSurface);
    query.Set("sessionId", kSession); query.Set("viewStamp", view_stamp_);
    return query;
  }
  base::DictValue Preview(base::DictValue query, const std::string& error = {}) {
    return Rpc("context/workspace-preview", PreviewQuery(std::move(query)), error);
  }
  content::WebContents* LastPage() {
    auto* strip = browser()->tab_strip_model(); return strip->GetWebContentsAt(strip->count() - 1);
  }
  enum class ActorRetirementReply { kInspect, kNewerSharing, kDestroyBroker };
  void VerifyActorRetirementCommit(ActorRetirementReply reentry) {
    const auto catalog = Rpc("context/catalog", {});
    const std::string original = *catalog.FindString("activeTabId");
    ASSERT_TRUE(PinMaterials(catalog, {original}).FindInt("revision"));
    const std::string rid = "material-commit-before-actor-stop";
    const auto binding = Bind(rid);
    Work(rid, binding, base::DictValue().Set("operation", "control"));
    ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
    ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
    const auto page = Page(rid, binding);
    ASSERT_TRUE(Act(rid, binding, page, base::DictValue().Set("operation", "observe"))
                    .FindDict("action"));
    const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_);
    ASSERT_TRUE(runner);
    ASSERT_TRUE(runner->CanKeepObservedTab());
    // Rejected document proof must not consume the active task. This is not
    // artificial coverage of revision exhaustion or the 64-live-grant limit.
    auto wrong_document = registration_.FindDict("scope")->Clone();
    for (const auto& item : *catalog.FindList("tabs")) {
      const auto& row = item.GetDict();
      if (*row.FindString("tabId") != original) continue;
      for (const char* key : {"tabId", "documentId", "url", "title"})
        wrong_document.Set(key, *row.FindString(key));
    }
    wrong_document.Set("url", server_.GetURL("/incorrect-proof").spec());
    Rpc("context/pins", base::DictValue().Set("sessionId", kSession)
        .Set("tabIds", base::ListValue().Append(original))
        .Set("documents", base::ListValue().Append(std::move(wrong_document))), "stale-document");
    ASSERT_TRUE(runner->CanKeepObservedTab());
    ASSERT_TRUE(runner->Owns(kSession, rid));
    const int before = *Rpc("context/catalog", {}).FindInt("revision");
    auto args = Owner(rid, binding);
    args.Merge(Target("action", page));
    args.Set("controlEpoch", control_epochs_.at(rid));
    args.Set("query", base::DictValue().Set("operation", "observe"));
    base::test::TestFuture<base::DictValue, std::string> retired;
    bool callback_seen = false;
    broker_->HandleRequest("material-pending-observation", "context/workspace", args,
        base::BindLambdaForTesting([&](base::DictValue result, std::string error) {
          callback_seen = true;
          EXPECT_TRUE(error.empty());
          ASSERT_TRUE(result.FindDict("action"));
          EXPECT_EQ("unknown", *result.FindDict("action")->FindString("status"));
          const auto published = Rpc("context/catalog", {});
          EXPECT_GT(*published.FindInt("revision"), before);
          for (const auto& item : *published.FindList("tabs"))
            EXPECT_FALSE(std::ranges::any_of(*item.GetDict().FindList("sharedSessionIds"),
                [&](const base::Value& sid) { return sid.GetString() == kSession; }))
                << "retirement callbacks must see the already committed revocation";
          if (reentry == ActorRetirementReply::kNewerSharing)
            EXPECT_TRUE(PinMaterials(catalog, {original}).FindInt("revision"));
          if (reentry == ActorRetirementReply::kDestroyBroker) broker_.reset();
          retired.SetValue(std::move(result), std::move(error));
        }));
    ASSERT_FALSE(callback_seen) << "must hold a real pending renderer observation";
    const auto committed = PinMaterials(catalog, {});
    EXPECT_TRUE(committed.FindInt("revision"));
    EXPECT_TRUE(callback_seen) << "retire the pending action before publishing the pins reply";
    // Failure-only cleanup keeps a missed End mutation from leaving a live
    // callback referring to this test's stack. It cannot make the assertion pass.
    if (!callback_seen) runner->End();
    EXPECT_TRUE(retired.Wait());
    EXPECT_TRUE(base::test::RunUntil([&] { return runner->idle(); }));
    if (reentry == ActorRetirementReply::kDestroyBroker) {
      EXPECT_FALSE(broker_);
    } else {
      EXPECT_EQ(reentry == ActorRetirementReply::kNewerSharing,
          AssistantTabData::FromWebContents(source_.get())->shared().contains(kSession));
      Rpc("context/navigation-end", Owner(rid, binding));
    }
  }
  net::EmbeddedTestServer server_;
  std::unique_ptr<AssistantBrowserBroker> broker_;
  base::WeakPtr<content::WebContents> source_;
  base::DictValue registration_;
  std::string context_, view_stamp_;
  int serial_ = 0;
  std::map<std::string, std::string> control_epochs_;
};

class AssistantWorkspaceUiLifecycleBrowserTest : public AssistantWorkspaceBrowserTest {
 public:
  void SetUp() override {
    features_.InitWithFeaturesAndParameters(
        {{features::kGlicActor, {}},
         {features::kGlicActorUi,
          {{features::kGlicActorUiOverlayName, "true"},
           {features::kGlicActorUiBorderGlowName, "true"},
           {features::kGlicActorUiHandoffButtonName, "true"}}}}, {});
    AssistantWorkspaceBrowserTest::SetUp();
  }

 protected:
  bool HandoffVisible() {
    // A desktop bubble has its own Widget/context and Aura root. Use Views'
    // owned-window query, which includes the platform's owned tree hosts.
    auto* browser_window = BrowserView::GetBrowserViewForBrowser(browser())
        ->GetWidget()->GetNativeWindow();
    const auto owned = views::Widget::GetAllOwnedWidgets(browser_window);
    for (auto* view : views::ElementTrackerViews::GetInstance()
             ->GetAllMatchingViewsInAnyContext(
                 actor::ui::HandoffButtonController::kHandoffButtonElementId,
                 /*require_visible=*/true)) {
      if (owned.contains(view->GetWidget())) return true;
    }
    return false;
  }
  void Snapshot(const std::string& phase) {
    const auto output = base::CommandLine::ForCurrentProcess()->GetSwitchValuePath(
        "aegis-control-snapshots");
    if (output.empty()) return;
    auto snapshot = std::make_shared<TestWindowSnapshot>();
    snapshot->window = browser()->GetWeakPtr();
    snapshot->output = output;
    snapshot->stem = std::string(testing::UnitTest::GetInstance()->current_test_info()->name()) + "-" + phase;
    snapshot->reason = phase;
    snapshot->Start();
    ASSERT_TRUE(base::test::RunUntil([&] { return snapshot->Ready(); }));
    const auto result = snapshot->Finish();
    ASSERT_TRUE(result.FindString("status"));
    EXPECT_EQ("captured", *result.FindString("status"));
    base::ScopedAllowBlockingForTesting allow;
    ASSERT_TRUE(base::WriteFile(output.AppendASCII(snapshot->stem + ".json"),
        base::WriteJson(result).value()));
  }
  void VerifyEndedUiIgnoresQueuedUpdate(int event_kind) {
    const std::string rid = "queued-ui-end";
    const auto binding = Bind(rid);
    const auto claimed = Work(rid, binding, base::DictValue().Set("operation", "control"));
    ASSERT_EQ("assistant", *claimed.FindString("phase"));
    ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
    auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
    const auto page = Page(rid, binding);
    const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
    ASSERT_TRUE(observed.FindDict("action"));
    const int button = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
    ASSERT_GT(button, 0);
    const auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
        .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", button));
    ASSERT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
    ASSERT_EQ(1, content::EvalJs(work, "clicks"));
    Preview(Target("show", page));
    auto* tab = tabs::TabInterface::GetFromContents(work); ASSERT_TRUE(tab);
    auto* service = actor::ActorKeyedService::Get(browser()->GetProfile()); ASSERT_TRUE(service);
    auto* task = service->GetTaskFromTab(*tab); ASSERT_TRUE(task);
    ASSERT_TRUE(task->IsActingOnTab(tab->GetHandle()));
    const auto task_id = task->id();
    auto* manager = service->GetActorUiStateManagerForTesting(); ASSERT_TRUE(manager);
    auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
    // Positive control: an ordinary queued update must not clear a live task.
    base::test::TestFuture<actor::mojom::ActionResultPtr> live;
    manager->OnUiEvent(actor::ui::StartingToActOnTab(tab->GetHandle(), task_id), live.GetCallback());
    ASSERT_TRUE(live.Wait()); ASSERT_TRUE(actor::IsOk(*live.Get()));
    ASSERT_TRUE(ui->GetCurrentUiTabState().border_glow_visible);
    ASSERT_TRUE(ui->GetCurrentUiTabState().handoff_button.is_active);
    RecordProperty("visible_handoff_widgets", static_cast<int>(views::ElementTrackerViews::GetInstance()
        ->GetAllMatchingViewsInAnyContext(actor::ui::HandoffButtonController::kHandoffButtonElementId,
                                         /*require_visible=*/true).size()));
    Snapshot("live");
    ASSERT_TRUE(base::test::RunUntil([&] { return HandoffVisible(); }));
    base::test::TestFuture<actor::mojom::ActionResultPtr> queued;
    if (event_kind == 0) {
      manager->OnUiEvent(actor::ui::StartingToActOnTab(tab->GetHandle(), task_id), queued.GetCallback());
    } else if (event_kind == 1) {
      manager->OnUiEvent(actor::ui::MouseMove(tab->GetHandle(), gfx::Point(20, 20),
          actor::ui::TargetSource::kToolRequest), queued.GetCallback());
    } else {
      manager->OnUiEvent(actor::ui::MouseClick(tab->GetHandle(),
          actor::mojom::ClickType::kLeft, actor::mojom::ClickCount::kSingle), queued.GetCallback());
    }
    ASSERT_FALSE(queued.IsReady());
    auto ending = Owner(rid, binding);
    ending.Set("expectedControlEpoch", *claimed.FindString("epoch"));
    const auto ended = Rpc("context/navigation-end", std::move(ending));
    ASSERT_EQ(true, ended.FindBool("ended"));
    const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
    ASSERT_TRUE(runner->idle()); ASSERT_TRUE(runner->StoppedFor(kSession, rid));
    ASSERT_TRUE(!service->GetTask(task_id) || service->GetTask(task_id)->IsCompleted());
    ASSERT_FALSE(service->GetTaskFromTab(*tab));
    ASSERT_TRUE(queued.Wait());
    EXPECT_EQ(actor::mojom::ActionResultCode::kTaskWentAway, queued.Get()->code);
    EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase());
    EXPECT_TRUE(ui->GetAegisWorkspaceControlEpoch().empty());
    EXPECT_FALSE(ui->GetCurrentUiTabState().border_glow_visible);
    EXPECT_FALSE(ui->GetCurrentUiTabState().actor_overlay.is_active);
    EXPECT_FALSE(ui->GetCurrentUiTabState().handoff_button.is_active);
    EXPECT_FALSE(HandoffVisible());
    EXPECT_EQ(work, browser()->tab_strip_model()->GetActiveWebContents());
    EXPECT_EQ(1, content::EvalJs(work, "clicks"));
    Snapshot("ended");
  }
  base::test::ScopedFeatureList features_;
};

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceUiLifecycleBrowserTest, QueuedStartCannotRestoreEndedControl) {
  VerifyEndedUiIgnoresQueuedUpdate(0);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceUiLifecycleBrowserTest, QueuedMoveCannotRestoreEndedControl) {
  VerifyEndedUiIgnoresQueuedUpdate(1);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceUiLifecycleBrowserTest, QueuedClickCannotRestoreEndedControl) {
  VerifyEndedUiIgnoresQueuedUpdate(2);
}

class AssistantWorkspaceDownloadBrowserTest : public AssistantWorkspaceBrowserTest {
 protected:
  void SetUpOnMainThread() override {
    slow_ = std::make_unique<net::test_server::ControllableHttpResponse>(&server_, "/slow-download");
    pending_ = std::make_unique<net::test_server::ControllableHttpResponse>(&server_, "/pending-download");
    AssistantWorkspaceBrowserTest::SetUpOnMainThread();
    ASSERT_TRUE(download_dir_.CreateUniqueTempDir());
    prefs_ = std::make_unique<DownloadPrefs>(browser()->GetProfile());
    prefs_->SetDownloadPath(download_dir_.GetPath());
    ASSERT_EQ(1, registration_.FindInt("workspaceDownloadsVersion"));
  }
  void TearDownOnMainThread() override {
    broker_.reset(); slow_.reset(); pending_.reset(); prefs_.reset();
    AssistantWorkspaceBrowserTest::TearDownOnMainThread();
  }
  size_t Downloads() {
    std::vector<raw_ptr<download::DownloadItem, VectorExperimental>> items;
    browser()->GetProfile()->GetDownloadManager()->GetAllDownloads(&items); return items.size();
  }
  base::ScopedTempDir download_dir_;
  std::unique_ptr<DownloadPrefs> prefs_;
  std::unique_ptr<net::test_server::ControllableHttpResponse> slow_, pending_;
};

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceDownloadBrowserTest, ViewClickDoesNotSaveAttachment) {
  const std::string rid = "explicit-view";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(work));
  ASSERT_TRUE(content::ExecJs(work, R"JS(
    document.body.innerHTML = '<button type="button">View file</button>';
    window.viewClicks = 0;
    document.querySelector('button').onclick = ()=>{++viewClicks;location.href = '/force-save'};
  )JS"));
  const auto page = Page(rid, binding);
  const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  const int button = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  ASSERT_GT(button, 0);
  const auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", button));
  ASSERT_TRUE(clicked.FindDict("action"));
  ASSERT_EQ(1, content::EvalJs(work, "viewClicks"));
  ASSERT_TRUE(content::WaitForLoadStop(work));
  // Also catch late delivery to the download manager after load stops.
  base::RunLoop wait;
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(FROM_HERE, wait.QuitClosure(), base::Seconds(1));
  wait.Run();
  EXPECT_EQ(0u, Downloads());
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceDownloadBrowserTest, SameTabHumanCanSaveAfterTakeover) {
  const std::string rid = "manual-save";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  const int button = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  ASSERT_GT(button, 0);
  const auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", button));
  ASSERT_TRUE(clicked.FindDict("action"));
  EXPECT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  auto* strip = browser()->tab_strip_model();
  strip->ActivateTabAt(strip->GetIndexOfWebContents(work));
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tabs::TabInterface::GetFromContents(work));
  ASSERT_TRUE(ui);
  ui->SetActorTaskPaused();
  ASSERT_TRUE(base::test::RunUntil([&] {
    return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;
  }));
  ASSERT_TRUE(content::ExecJs(work, R"JS(
    const a = document.createElement('a');a.href = '/force-save?from-user';
    document.body.appendChild(a);a.click();
  )JS"));
  auto* manager = browser()->GetProfile()->GetDownloadManager();
  ASSERT_TRUE(base::test::RunUntil([&] {
    std::vector<raw_ptr<download::DownloadItem, VectorExperimental>> items;
    manager->GetAllDownloads(&items);
    for (auto& item : items)
      if (item->GetURL() == server_.GetURL("/force-save?from-user") && item->IsDone())
        return item->GetState() == download::DownloadItem::COMPLETE;
    return false;
  }));
  EXPECT_EQ(1u, Downloads());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, InitialReadRefreshAfterScriptHistory) {
  const std::string rid = "history-first-read";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
  const auto open = Open(rid, binding, "/work");
  ASSERT_TRUE(open.FindString("targetStamp"));
  auto* work = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto original = Page(rid, binding);
  ASSERT_TRUE(original.FindString("documentId"));
  ASSERT_TRUE(content::ExecJs(work, R"(
      document.body.innerText = 'First read of updated text';
      history.replaceState({section:1}, '', location.href);
      history.replaceState({section:2}, '', location.href);
    )", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto current = Page(rid, binding);
  ASSERT_NE(*open.FindString("targetStamp"), *current.FindString("targetStamp"));
  ASSERT_EQ(*original.FindString("documentId"), *current.FindString("documentId"));
  const auto fresh = Work(rid, binding, Target("read", open).Set("query",
      base::DictValue().Set("kind", "read").Set("offset", 0)));
  ASSERT_TRUE(fresh.FindDict("page"));
  EXPECT_EQ("not-dispatched", *fresh.FindString("dispatch"));
  EXPECT_EQ("stale-document", *fresh.FindString("failureCode"));
  EXPECT_EQ(current, *fresh.FindDict("page"));
  EXPECT_FALSE(fresh.contains("text"));
  Work(rid, binding, Target("read", open).Set("query",
      base::DictValue().Set("kind", "read").Set("offset", 0)), "stale-document");
  const auto body = Work(rid, binding, Target("read", current).Set("query",
      base::DictValue().Set("kind", "read").Set("offset", 0)));
  ASSERT_TRUE(body.FindString("text"));
  EXPECT_NE(body.FindString("text")->find("First read of updated text"), std::string::npos);
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, InitialReadRefreshDoesNotCrossBoundaries) {
  const std::string rid = "history-read-boundaries";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
  for (std::string mode : {"moved", "reload", "offset", "wrong", "observe", "gesture", "version", "takeover"}) {
    SCOPED_TRACE(mode);
    const auto open = Open(rid, binding, "/work");
    ASSERT_TRUE(open.FindString("targetStamp"));
    auto* work = LastPage();
    ASSERT_TRUE(content::WaitForLoadStop(work));
    if (mode == "moved") {
      ASSERT_TRUE(content::ExecJs(work,
          "history.replaceState({}, '', '?q=x'); history.replaceState({}, '', '/work')",
          content::EXECUTE_SCRIPT_NO_USER_GESTURE));
    } else if (mode == "reload") {
      ASSERT_TRUE(content::NavigateToURL(work, server_.GetURL("/work")));
    } else {
      ASSERT_TRUE(content::ExecJs(work, "history.replaceState({}, '', location.href)",
          mode == "gesture" ? content::EXECUTE_SCRIPT_DEFAULT_OPTIONS : content::EXECUTE_SCRIPT_NO_USER_GESTURE));
    }
    auto target = Target("read", open);
    auto query = base::DictValue().Set("kind", "read").Set("offset", mode == "offset" ? 1 : 0);
    if (mode == "version") query.Set("contentVersion", std::string(64, 'a'));
    if (mode == "wrong") target.Set("targetStamp", "unrelated");
    if (mode == "observe") {
      Act(rid, binding, open, base::DictValue().Set("operation", "observe"), "stale-document");
    }
    if (mode == "takeover") {
      auto* strip = browser()->tab_strip_model();
      strip->ActivateTabAt(strip->GetIndexOfWebContents(work));
      auto* ui = actor::ui::ActorUiTabControllerInterface::From(tabs::TabInterface::GetFromContents(work));
      ASSERT_TRUE(ui);
      ui->SetActorTaskPaused();
      ASSERT_TRUE(base::test::RunUntil([&] {
        return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;
      }));
      Work(rid, binding, Target("read", open).Set("query", query.Clone()), "control-changed");
      ui->SetActorTaskResume();
      ASSERT_TRUE(base::test::RunUntil([&] {
        return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kAssistant;
      }));
      ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
    }
    target.Set("query", std::move(query));
    Work(rid, binding, std::move(target), "stale-document");
  }
}


IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, InitialReadRefreshSealsInFlightReadOnTakeover) {
  const std::string rid = "read-pending-takeover";
  const auto binding = Bind(rid);
  const auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(control.FindString("epoch"));
  const auto open = Open(rid, binding, "/work");
  ASSERT_TRUE(open.FindString("targetStamp"));
  auto* work = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(work));
  auto* strip = browser()->tab_strip_model();
  strip->ActivateTabAt(strip->GetIndexOfWebContents(work));
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tabs::TabInterface::GetFromContents(work));
  ASSERT_TRUE(ui);
  const auto page = Page(rid, binding);
  auto payload = Owner(rid, binding);
  payload.Merge(Target("read", page));
  payload.Set("controlEpoch", *control.FindString("epoch"));
  payload.Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("read-before-handoff", "context/workspace", payload, pending.GetCallback());
  ASSERT_FALSE(pending.IsReady());
  ui->TakeAegisWorkspaceControl(*control.FindString("epoch"));
  ASSERT_TRUE(base::test::RunUntil([&] {
    return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;
  }));
  ASSERT_TRUE(pending.Wait());
  EXPECT_EQ("control-changed", pending.Get<1>());
  EXPECT_TRUE(pending.Get<0>().empty());
  ui->SetActorTaskResume();
  const auto after = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("assistant", *after.FindString("phase"));
  ASSERT_NE(*control.FindString("epoch"), *after.FindString("epoch"));
  const auto current = Page(rid, binding);
  const auto body = Work(rid, binding, Target("read", current).Set("query",
      base::DictValue().Set("kind", "read").Set("offset", 0)));
  ASSERT_TRUE(body.FindString("text"));
}


IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, InitialReadRefreshIsIndependentAcrossWorkPages) {
  const std::string rid = "history-read-two-pages";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
  const auto first = Open(rid, binding, "/work");
  ASSERT_TRUE(first.FindString("targetStamp"));
  auto* a = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(a));
  const auto second = Open(rid, binding, "/work");
  ASSERT_TRUE(second.FindString("targetStamp"));
  auto* b = LastPage();
  ASSERT_NE(a, b);
  ASSERT_TRUE(content::WaitForLoadStop(b));
  ASSERT_TRUE(content::ExecJs(b, R"(
      document.body.innerText='Second independent page';
      history.replaceState({}, '', location.href);
    )", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  ASSERT_TRUE(content::ExecJs(a, R"(
      document.body.innerText='First independent page';
      history.replaceState({}, '', location.href);
    )", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  auto read = [&](const base::DictValue& page) {
    return Work(rid, binding, Target("read", page).Set("query",
        base::DictValue().Set("kind", "read").Set("offset", 0)));
  };
  const auto x = read(first);
  const auto y = read(second);
  ASSERT_TRUE(x.FindDict("page"));
  ASSERT_TRUE(y.FindDict("page"));
  ASSERT_EQ(*first.FindString("targetId"), *x.FindDict("page")->FindString("targetId"));
  ASSERT_EQ(*second.FindString("targetId"), *y.FindDict("page")->FindString("targetId"));
  ASSERT_NE(*x.FindDict("page")->FindString("documentId"),
            *y.FindDict("page")->FindString("documentId"));
  const auto body_b = read(*y.FindDict("page"));
  const auto body_a = read(*x.FindDict("page"));
  ASSERT_TRUE(body_a.FindString("text"));
  ASSERT_TRUE(body_b.FindString("text"));
  EXPECT_NE(body_a.FindString("text")->find("First independent page"), std::string::npos);
  EXPECT_NE(body_b.FindString("text")->find("Second independent page"), std::string::npos);
}



IN_PROC_BROWSER_TEST_F(AssistantWorkspaceDownloadBrowserTest, ViewOnlyNavigationDoesNotWriteOrClaimDownload) {
  const std::string rid = "view-only";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
  const auto viewed = Open(rid, binding, "/inline-image");
  ASSERT_TRUE(viewed.FindDict("navigation"));
  ASSERT_EQ("committed", *viewed.FindDict("navigation")->FindString("status"));
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  EXPECT_EQ("inline", content::EvalJs(LastPage(), "document.body.textContent"));
  auto visit = Target("navigate", Page(rid, binding));
  visit.Set("url", server_.GetURL("/force-save").spec());
  const auto direct = Work(rid, binding, std::move(visit));
  ASSERT_TRUE(direct.FindDict("navigation"));
  const auto* first = direct.FindDict("navigation")->FindString("status");
  ASSERT_TRUE(first);
  EXPECT_NE("committed", *first);
  EXPECT_NE("download", *first);
  const auto via = Open(rid, binding, "/bounce-to-save");
  ASSERT_TRUE(via.FindDict("navigation"));
  const auto* second = via.FindDict("navigation")->FindString("status");
  ASSERT_TRUE(second);
  EXPECT_NE("committed", *second);
  EXPECT_NE("download", *second);
  const auto ordinary = Open(rid, binding, "/still-browsing");
  ASSERT_TRUE(ordinary.FindDict("navigation"));
  ASSERT_EQ("committed", *ordinary.FindDict("navigation")->FindString("status"));
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  EXPECT_EQ("Workspace page", content::EvalJs(LastPage(), "document.title"));
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ(0u, Downloads());
  ASSERT_TRUE(content::ExecJs(source_.get(), R"(
    const a = document.createElement('a');
    a.href = '/force-save?from-user';
    document.body.appendChild(a);
    a.click();
  )"));
  auto* manager = browser()->GetProfile()->GetDownloadManager();
  ASSERT_TRUE(base::test::RunUntil([&] {
    std::vector<raw_ptr<download::DownloadItem, VectorExperimental>> items;
    manager->GetAllDownloads(&items);
    for (auto& item : items) {
      if (item->GetURL() == server_.GetURL("/force-save?from-user") && item->IsDone())
        return item->GetState() == download::DownloadItem::COMPLETE;
    }
    return false;
  }));
  EXPECT_EQ(1u, Downloads());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceDownloadBrowserTest, ActualOriginalAndLateItemSurviveEndAndSourceClosure) {
  const std::string rid = "download-original";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
  ASSERT_TRUE(Open(rid, binding, "/download-source.txt").FindString("targetId"));
  auto* contents = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(contents));
  const auto page = Page(rid, binding);
  EXPECT_TRUE(page.Find("documentId")->is_none());  // Non-HTML still downloads.
  const auto original = Work(rid, binding, Target("download", page));
  const auto* original_item = original.FindDict("download"); ASSERT_TRUE(original_item);
  ASSERT_TRUE(original_item->FindString("guid"));
  const auto guid = *original_item->FindString("guid");
  auto* manager = browser()->GetProfile()->GetDownloadManager();
  ASSERT_TRUE(base::test::RunUntil([&] {auto* item = manager->GetDownloadByGuid(guid); return item && item->IsDone();}));
  auto* item = manager->GetDownloadByGuid(guid); ASSERT_EQ(download::DownloadItem::COMPLETE, item->GetState());
  {
    base::ScopedAllowBlockingForTesting allow; std::string bytes;
    EXPECT_TRUE(download_dir_.GetPath().IsParent(item->GetTargetFilePath()));
    ASSERT_TRUE(base::ReadFileToString(item->GetTargetFilePath(), &bytes));
    EXPECT_EQ("AEGIS-ORIGINAL-TEXT\n", bytes);
  }
  // Delay the actual DownloadItem callback across formal End. It must retain
  // its fact owner, without writing a navigation/Actor continuation.
  auto payload = Owner(rid, binding); payload.Merge(Target("download", page));
  payload.Set("controlEpoch", control_epochs_.at(rid));
  payload.Set("url", server_.GetURL("/slow-download").spec());
  base::test::TestFuture<base::DictValue, std::string> delayed;
  broker_->HandleRequest("late-download-rpc", "context/workspace", payload, delayed.GetCallback());
  slow_->WaitForRequest(); ASSERT_FALSE(delayed.IsReady());
  Rpc("context/navigation-end", Owner(rid, binding));
  browser()->tab_strip_model()->CloseWebContents(contents, TabCloseTypes::CLOSE_CREATE_HISTORICAL_TAB);
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  const std::string body = "AEGIS-LATE-ORIGINAL\n";
  slow_->Send("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=late.txt\r\nContent-Length: " + std::to_string(body.size()) + "\r\n\r\n" + body);
  slow_->Done(); ASSERT_TRUE(delayed.Wait()); EXPECT_TRUE(delayed.Get<1>().empty());
  const auto* late = delayed.Get<0>().FindDict("download"); ASSERT_TRUE(late); ASSERT_TRUE(late->FindString("guid"));
  const std::string late_guid = *late->FindString("guid"); EXPECT_NE(guid, late_guid);
  Work(rid, binding, base::DictValue().Set("operation", "download_status").Set("guid", late_guid), "scope-mismatch");
  const auto next = Bind("next-download-rid");
  ASSERT_TRUE(base::test::RunUntil([&] {auto* found = manager->GetDownloadByGuid(late_guid); return found && found->IsDone();}));
  const auto status = Work("next-download-rid", next, base::DictValue().Set("operation", "download_status").Set("guid", late_guid));
  ASSERT_EQ("complete", *status.FindDict("download")->FindString("status"));
  {
    base::ScopedAllowBlockingForTesting allow; std::string bytes;
    ASSERT_TRUE(base::ReadFileToString(manager->GetDownloadByGuid(late_guid)->GetTargetFilePath(), &bytes)); EXPECT_EQ(body, bytes);
  }
  auto foreign = Owner("next-download-rid", next);
  foreign.Set("operation", "download_status"); foreign.Set("guid", late_guid); foreign.Set("sessionId", "foreign-chat");
  Rpc("context/workspace", std::move(foreign), "scope-mismatch");
  auto* other = CreateBrowser(browser()->GetProfile());
  base::DictValue other_registration;
  ASSERT_TRUE(broker_->OpenSurface("other-download-surface", other->GetWeakPtr(), other_registration));
  ASSERT_TRUE(broker_->ConfirmSurface("other-download-surface"));
  const auto other_rpc = [&](const std::string& method, base::DictValue payload) {
    payload.Set("contextId", *other_registration.FindString("contextId"));
    base::test::TestFuture<base::DictValue, std::string> future;
    broker_->HandleRequest("other-download-" + std::to_string(++serial_), method, payload, future.GetCallback());
    EXPECT_TRUE(future.Wait()); return std::make_pair(future.Get<0>().Clone(), future.Get<1>());
  };
  const auto other_state = other_rpc("context/conversation-view", base::DictValue().Set("surfaceId", "other-download-surface").Set("operation", "state"));
  const auto other_view = other_rpc("context/conversation-view", base::DictValue().Set("surfaceId", "other-download-surface")
      .Set("operation", "select").Set("sessionId", kSession).Set("expectedStamp", *other_state.first.FindString("stamp")));
  const auto other_binding = other_rpc("context/navigation-bind", base::DictValue().Set("surfaceId", "other-download-surface")
      .Set("sessionId", kSession).Set("requestId", "other-download-rid").Set("purpose", "conversation-view").Set("viewStamp", *other_view.first.FindString("stamp")));
  const auto other_status = other_rpc("context/workspace", base::DictValue().Set("surfaceId", "other-download-surface")
      .Set("sessionId", kSession).Set("requestId", "other-download-rid").Set("token", *other_binding.first.FindString("token"))
      .Set("operation", "download_status").Set("guid", late_guid));
  EXPECT_EQ("scope-mismatch", other_status.second);
  EXPECT_EQ(2u, Downloads());
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceDownloadBrowserTest, RefusesWrongOwnerPendingPageAndHumanControlWithoutDispatch) {
  const std::string rid = "download-denials";
  const auto binding = Bind(rid);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(Open(rid, binding, "/work").FindString("targetId"));
  auto* contents = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(contents));
  auto page = Page(rid, binding);
  auto stale = Target("download", page); stale.Set("targetStamp", "stale");
  Work(rid, binding, std::move(stale), "stale-document");
  auto epoch = Target("download", page); epoch.Set("controlEpoch", "old-epoch");
  Work(rid, binding, std::move(epoch), "control-changed");
  auto unsafe = Target("download", page); unsafe.Set("url", "file:///C:/private.txt");
  Work(rid, binding, std::move(unsafe), "invalid-target");
  contents->GetController().LoadURL(server_.GetURL("/pending-download"), content::Referrer(), ui::PAGE_TRANSITION_TYPED, std::string());
  pending_->WaitForRequest(); page = Page(rid, binding);
  Work(rid, binding, Target("download", page), "page-loading");
  pending_->Send("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 17\r\n\r\n<p>new target</p>"); pending_->Done();
  ASSERT_TRUE(content::WaitForLoadStop(contents)); page = Page(rid, binding);
  ASSERT_TRUE(content::NavigateToURL(contents, GURL("about:blank"))); page = Page(rid, binding);
  auto non_http = Target("download", page); non_http.Set("url", server_.GetURL("/download-source.txt").spec());
  Work(rid, binding, std::move(non_http), "unsupported-page");
  ASSERT_TRUE(content::NavigateToURL(contents, server_.GetURL("/work"))); page = Page(rid, binding);
  Preview(Target("show", page));
  ASSERT_EQ(contents, browser()->tab_strip_model()->GetActiveWebContents());
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tabs::TabInterface::GetFromContents(contents)); ASSERT_TRUE(ui);
  ui->TakeAegisWorkspaceControl(control_epochs_.at(rid));
  ASSERT_TRUE(base::test::RunUntil([&] {return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;}));
  Work(rid, binding, Target("download", page), "control-changed");
  Rpc("context/navigation-end", Owner(rid, binding));
  Work(rid, binding, Target("download", page), "scope-mismatch");
  const auto uncontrolled = Bind("download-without-control");
  Work("download-without-control", uncontrolled, Target("download", page), "control-changed");
  Rpc("context/navigation-end", Owner("download-without-control", uncontrolled));
  // Adopting a user page associates it for the existing live task; this narrow
  // bridge must not silently reinterpret that association as owned creation.
  auto* strip = browser()->tab_strip_model();
  strip->ActivateTabAt(strip->GetIndexOfWebContents(source_.get()));
  ASSERT_EQ(source_.get(), strip->GetActiveWebContents());
  const auto adopted = BindCurrent("download-adopted", CurrentSelector());
  Work("download-adopted", adopted, base::DictValue().Set("operation", "control"));
  const auto adoption = Work("download-adopted", adopted, base::DictValue().Set("operation", "adopt_current"));
  ASSERT_TRUE(adoption.FindDict("page"));
  Work("download-adopted", adopted, Target("download", *adoption.FindDict("page")), "stale-document");
  EXPECT_EQ(0u, Downloads());
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
}

// Exercise the Source consumer's exact context/bind operation before the new
// child's first HTTP commit. This is real Native/Renderer, not a running Host.
class AssistantWorkspaceChildTimingBrowserTest
    : public AssistantWorkspaceBrowserTest {
 protected:
  void SetUpOnMainThread() override {
    child_response_ =
        std::make_unique<net::test_server::ControllableHttpResponse>(
            &server_, "/timed-click-child");
    AssistantWorkspaceBrowserTest::SetUpOnMainThread();
  }
  enum class View { kBackground, kWatch, kSwitchBack, kTakeover };
  void VerifyInitialCommit(bool end_before_commit, View view = View::kBackground) {
    const std::string rid = "timed-child-rid";
    const auto binding = Bind(rid);
    const auto opened = Open(rid, binding, "/actor-timed-child-source");
    ASSERT_TRUE(opened.FindString("createdTabId"));
    auto work = LastPage()->GetWeakPtr();
    ASSERT_TRUE(content::WaitForLoadStop(work.get()));
    const auto page = Page(rid, binding);
    const auto control = Work(rid, binding,
        base::DictValue().Set("operation", "control"));
    ASSERT_TRUE(control.FindString("epoch"));
    const std::string epoch = *control.FindString("epoch");
    const auto destination = server_.GetURL("/timed-click-child");
    ASSERT_TRUE(content::ExecJs(work.get(), content::JsReplace(R"JS(
      document.body.innerHTML='<button type="button" id="open">Open timing child</button>';
      window.timingClicks=0;window.timingTrusted=false;
      document.getElementById('open').onclick=e=>{
        ++timingClicks;timingTrusted=e.isTrusted;window.open($1,'_blank');
      };
    )JS", destination.spec())));
    const auto observed = Act(rid, binding, page,
        base::DictValue().Set("operation", "observe"));
    const auto* action = observed.FindDict("action");
    ASSERT_TRUE(action && action->FindString("ref"));
    const int trigger = Node(observed,
        optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
    ASSERT_GT(trigger, 0);
    auto* strip = browser()->tab_strip_model();
    const int before = strip->count();
    base::WeakPtr<content::WebContents> child;
    base::test::TestFuture<base::DictValue, std::string> automatic_bind;
    OnWorkspaceInsert insertion;
    insertion.callback = base::BindLambdaForTesting([&] {
      for (int i = 0; i < strip->count(); ++i) {
        auto* candidate = strip->GetWebContentsAt(i);
        const auto* data = AssistantTabData::FromWebContents(candidate);
        if (data && data->creation().source_request_id == rid &&
            data->creation().source_tab_id == *page.FindString("targetId"))
          child = candidate->GetWeakPtr();
      }
      ASSERT_TRUE(child);
      EXPECT_FALSE(child->GetLastCommittedURL().SchemeIsHTTPOrHTTPS());
      const auto* data = AssistantTabData::FromWebContents(child.get());
      ASSERT_TRUE(data);
      EXPECT_EQ("browser-workspace", data->creation().source_kind);
      EXPECT_EQ(epoch, data->creation().workspace_control_epoch);
      EXPECT_TRUE(data->workspace_owner().empty());
      auto* tab = tabs::TabInterface::GetFromContents(child.get());
      ASSERT_TRUE(tab);
      // Same operation issued by ensureSource, not a test-written owner.
      broker_->HandleRequest("timing-auto-source-bind", "context/bind",
          base::DictValue().Set("contextId", context_)
              .Set("tabId", "tab-" + base::NumberToString(tab->GetHandle().raw_value()))
              .Set("sessionId", kSession), automatic_bind.GetCallback());
    });
    strip->AddObserver(&insertion);
    base::ScopedClosureRunner unobserve(base::BindOnce(
        [](TabStripModel* strip, OnWorkspaceInsert* observer) {
          strip->RemoveObserver(observer);
        }, strip, &insertion));
    auto payload = Owner(rid, binding);
    payload.Merge(Target("action", page));
    payload.Set("controlEpoch", epoch);
    payload.Set("query", base::DictValue().Set("operation", "click")
        .Set("ref", *action->FindString("ref")).Set("nodeId", trigger));
    base::test::TestFuture<base::DictValue, std::string> clicked;
    broker_->HandleRequest("timing-child-click", "context/workspace", payload,
                           clicked.GetCallback());
    ASSERT_TRUE(base::test::RunUntil([&] {return child || clicked.IsReady();}));
    ASSERT_TRUE(child) << "A real attributed child must be inserted before timing checks";
    child_response_->WaitForRequest();
    ASSERT_TRUE(automatic_bind.IsReady());
    ASSERT_TRUE(automatic_bind.Get<1>().empty());
    ASSERT_TRUE(automatic_bind.Get<0>().FindString("sessionId"));
    EXPECT_EQ(kSession, *automatic_bind.Get<0>().FindString("sessionId"));
    const auto* pending = AssistantTabData::FromWebContents(child.get());
    ASSERT_TRUE(pending);
    EXPECT_EQ(kSession, pending->binding());
    EXPECT_TRUE(pending->workspace_owner().empty());
    EXPECT_NE(destination, child->GetLastCommittedURL());
    ASSERT_EQ(source_.get(), strip->GetActiveWebContents());
    if (view == View::kTakeover) {
      strip->ActivateTabAt(strip->GetIndexOfWebContents(work.get()));
      auto* ui = actor::ui::ActorUiTabControllerInterface::From(
          tabs::TabInterface::GetFromContents(work.get()));
      ASSERT_TRUE(ui);
      ui->SetActorTaskPaused();
      ASSERT_TRUE(base::test::RunUntil([&] {
        return ui->GetAegisWorkspaceControlPhase() ==
               actor::ui::AegisWorkspaceControl::Phase::kHuman;
      }));
    } else if (view != View::kBackground) {
      strip->ActivateTabAt(strip->GetIndexOfWebContents(child.get()));
      ASSERT_EQ(child.get(), strip->GetActiveWebContents());
      if (view == View::kSwitchBack)
        strip->ActivateTabAt(strip->GetIndexOfWebContents(source_.get()));
    }
    if (end_before_commit) {
      auto ending = Owner(rid, binding);
      ending.Set("expectedControlEpoch", epoch);
      EXPECT_EQ(true, Rpc("context/navigation-end", std::move(ending)).FindBool("ended"));
    }
    const std::string body = "<!doctype html><h1>Timing child committed</h1>";
    child_response_->Send("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: " +
        std::to_string(body.size()) + "\r\n\r\n" + body);
    child_response_->Done();
    ASSERT_TRUE(content::WaitForLoadStop(child.get()));
    ASSERT_TRUE(clicked.Wait());
    ASSERT_TRUE(child && work && source_);
    EXPECT_EQ(destination, child->GetLastCommittedURL());
    EXPECT_EQ(before + 1, strip->count());
    EXPECT_EQ(1, content::EvalJs(work.get(), "timingClicks"));
    EXPECT_EQ(true, content::EvalJs(work.get(), "timingTrusted"));
    EXPECT_EQ(view == View::kWatch ? child.get() :
              view == View::kTakeover ? work.get() : source_.get(),
              strip->GetActiveWebContents());
    const auto* data = AssistantTabData::FromWebContents(child.get());
    ASSERT_TRUE(data);
    EXPECT_EQ(kSession, data->creation().source_session_id);
    EXPECT_EQ(rid, data->creation().source_request_id);
    EXPECT_EQ(epoch, data->creation().workspace_control_epoch);
    EXPECT_TRUE(data->shared().empty());
    EXPECT_TRUE(data->workspace_source_session().empty());
    if (view == View::kTakeover) {
      EXPECT_TRUE(data->workspace_owner().empty());
      auto* ui = actor::ui::ActorUiTabControllerInterface::From(
          tabs::TabInterface::GetFromContents(work.get()));
      ASSERT_TRUE(ui);
      ASSERT_EQ(actor::ui::AegisWorkspaceControl::Phase::kHuman,
                ui->GetAegisWorkspaceControlPhase());
      ui->SetActorTaskResume();
      const auto resumed = Work(rid, binding, base::DictValue().Set("operation", "control"));
      ASSERT_TRUE(resumed.FindString("phase"));
      ASSERT_EQ("assistant", *resumed.FindString("phase"));
      const auto fresh = Act(rid, binding, page,
          base::DictValue().Set("operation", "observe"));
      ASSERT_TRUE(fresh.FindDict("action"));
      EXPECT_EQ("observed", *fresh.FindDict("action")->FindString("status"));
      EXPECT_TRUE(data->workspace_owner().empty());
      return;
    }
    if (end_before_commit) {
      EXPECT_TRUE(data->workspace_owner().empty());
      Work(rid, binding, base::DictValue().Set("operation", "control"), "scope-mismatch");
      const auto next = Bind("after-timing-end");
      const auto listed = List("after-timing-end", next);
      ASSERT_TRUE(listed.FindList("pages"));
      EXPECT_EQ(1u, listed.FindList("pages")->size());
      return;
    }
    EXPECT_TRUE(clicked.Get<1>().empty());
    ASSERT_TRUE(clicked.Get<0>().FindDict("action"));
    ASSERT_TRUE(clicked.Get<0>().FindDict("action")->FindString("status"));
    EXPECT_EQ("applied", *clicked.Get<0>().FindDict("action")->FindString("status"));
    EXPECT_EQ(kSession, data->workspace_owner());
    const auto listed = List(rid, binding);
    ASSERT_TRUE(listed.FindList("pages"));
    ASSERT_EQ(2u, listed.FindList("pages")->size());
    const auto* tab = tabs::TabInterface::GetFromContents(child.get());
    ASSERT_TRUE(tab);
    const std::string id = "tab-" + base::NumberToString(tab->GetHandle().raw_value());
    base::DictValue child_page;
    for (const auto& value : *listed.FindList("pages"))
      if (value.GetDict().FindString("targetId") &&
          *value.GetDict().FindString("targetId") == id)
        child_page = value.GetDict().Clone();
    ASSERT_TRUE(child_page.FindString("targetStamp"));
    const auto read = Work(rid, binding, Target("read", child_page).Set("query",
        base::DictValue().Set("kind", "read").Set("offset", 0)));
    ASSERT_TRUE(read.FindString("text"));
    EXPECT_NE(std::string::npos, read.FindString("text")->find("Timing child committed"));
  }
  std::unique_ptr<net::test_server::ControllableHttpResponse> child_response_;
};

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceChildTimingBrowserTest,
                       SameSidAutomaticBindBeforeFirstCommitKeepsChildEligibility) {
  VerifyInitialCommit(/*end_before_commit=*/false);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceChildTimingBrowserTest,
                       EndBeforeFirstCommitCannotGrantLateChildOwnership) {
  VerifyInitialCommit(/*end_before_commit=*/true);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceChildTimingBrowserTest, WatchBeforeCommit) {
  VerifyInitialCommit(false, View::kWatch);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceChildTimingBrowserTest, WatchThenSwitchBack) {
  VerifyInitialCommit(false, View::kSwitchBack);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceChildTimingBrowserTest, WatchThenEnd) {
  VerifyInitialCommit(true, View::kWatch);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceChildTimingBrowserTest, TakeoverBeforeCommit) {
  VerifyInitialCommit(false, View::kTakeover);
}

// Proposed regression only: real workspace Broker -> Actor -> Renderer child.
// Same-URL private-page checks run before the positive assertions as well.
void AssistantWorkspaceBrowserTest::VerifyClickCreatedChild(
    bool anchor, bool at_limit, bool cross_origin, bool controlled) {
  ASSERT_FALSE(at_limit && cross_origin);
  const std::string rid = "workspace-click-child";
  const auto binding = Bind(rid);
  const auto opened = Open(rid, binding, "/actor-popup-source");
  ASSERT_TRUE(opened.FindString("createdTabId"));
  auto work = LastPage()->GetWeakPtr();
  ASSERT_TRUE(content::WaitForLoadStop(work.get()));
  auto* strip = browser()->tab_strip_model();
  ASSERT_TRUE(source_);
  const auto original_user_frame = source_->GetPrimaryMainFrame()->GetGlobalId();
  const auto original_work_frame = work->GetPrimaryMainFrame()->GetGlobalId();
  const auto original_work_url = work->GetLastCommittedURL();
  GURL destination = server_.GetURL("/click-child-result?query=fixture");
  net::EmbeddedTestServer foreign;
  if (cross_origin) {
    foreign.ServeFilesFromSourceDirectory("chrome/test/data");
    ASSERT_TRUE(foreign.Start());
    destination = foreign.GetURL("/title1.html");
    ASSERT_NE(url::Origin::Create(original_work_url),
              url::Origin::Create(destination));
  }
  // A matching URL is a decoy, never authority to reuse an existing user tab.
  auto* private_contents = chrome::AddAndReturnTabAt(
      browser(), destination, -1, false);
  ASSERT_TRUE(private_contents);
  auto private_page = private_contents->GetWeakPtr();
  ASSERT_TRUE(content::WaitForLoadStop(private_page.get()));
  auto* private_data = AssistantTabData::GetOrCreateForWebContents(private_page.get());
  private_data->SetBinding("private-other-chat");
  const auto private_frame = private_page->GetPrimaryMainFrame()->GetGlobalId();
  const auto private_creation = private_data->creation().kind;
  ASSERT_TRUE(private_data->workspace_owner().empty());
  ASSERT_TRUE(private_data->workspace_source_session().empty());
  ASSERT_TRUE(private_data->shared().empty());
  if (at_limit) {
    for (int i = 1; i < 10; ++i) {
      ASSERT_TRUE(Open(rid, binding, "/scope-fill-" + base::NumberToString(i))
                      .FindString("createdTabId"));
    }
  }
  const auto before_list = List(rid, binding);
  ASSERT_TRUE(before_list.FindList("pages"));
  ASSERT_EQ(at_limit ? 10u : 1u, before_list.FindList("pages")->size());
  ASSERT_TRUE(content::ExecJs(work.get(), content::JsReplace(R"JS(
    document.body.innerHTML = $1
      ? '<a id="search" target="_blank">Open fixture result</a>'
      : '<button type="button" id="search">Open fixture result</button>';
    document.body.style.cssText='margin:24px;font:20px sans-serif';
    search.style.cssText='display:inline-block;padding:20px';
    if ($1) search.href = $2;
    window.popupClicks=0;window.popupTrusted=false;
    search.addEventListener('click', e=>{
      ++window.popupClicks;window.popupTrusted=e.isTrusted;
      if (!$1) window.open($2, '_blank');
    });
  )JS", anchor, destination.spec())));
  const auto work_id = *opened.FindString("createdTabId");
  base::DictValue page;
  for (const auto& value : *before_list.FindList("pages"))
    if (value.GetDict().FindString("targetId") &&
        *value.GetDict().FindString("targetId") == work_id)
      page = value.GetDict().Clone();
  ASSERT_TRUE(page.FindString("targetId"));
  if (controlled) {
    // Formal Node admission samples and acknowledges control before an action.
    // Keep the same positive effect assertions; do not infer this authorization
    // from an unacknowledged binding or a later child's creation metadata.
    const auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
    ASSERT_TRUE(control.FindString("epoch"));
    ASSERT_FALSE(control.FindString("epoch")->empty());
    ASSERT_TRUE(control.FindString("phase"));
    ASSERT_EQ("assistant", *control.FindString("phase"));
  } else {
    // Article extraction may omit form-control labels. Give the legacy read
    // its own real body text rather than assuming a button label is article text.
    ASSERT_TRUE(content::ExecJs(work.get(),
        "document.body.insertAdjacentHTML('beforeend','<p>Legacy parent remains readable</p>')"));
  }
  const auto observed = Act(rid, binding, page,
      base::DictValue().Set("operation", "observe"));
  const auto* action = observed.FindDict("action");
  ASSERT_TRUE(action && action->FindString("ref") && action->FindList("nodes"));
  ASSERT_TRUE(action->FindString("status"));
  ASSERT_EQ("observed", *action->FindString("status"));
  int trigger = 0;
  for (const auto& value : *action->FindList("nodes")) {
    const auto& node = value.GetDict();
    const auto* text = node.FindString("text");
    if (!text || *text != "Open fixture result") continue;
    const int id = node.FindInt("click_target_node_id").value_or(
        node.FindInt("node_id").value_or(0));
    ASSERT_TRUE(trigger == 0 || trigger == id);
    trigger = id;
  }
  ASSERT_GT(trigger, 0) << "Real APC must expose the actual trigger before dispatch";
  const int before_tabs = strip->count();
  const auto clicked = Act(rid, binding, page,
      base::DictValue().Set("operation", "click")
          .Set("ref", *action->FindString("ref")).Set("nodeId", trigger));
  ASSERT_TRUE(clicked.FindDict("action"));
  const auto& result = *clicked.FindDict("action");
  ASSERT_TRUE(work && source_ && private_page);
  EXPECT_EQ(1, content::EvalJs(work.get(), "window.popupClicks"));
  EXPECT_EQ(true, content::EvalJs(work.get(), "window.popupTrusted"));
  EXPECT_EQ(original_work_frame, work->GetPrimaryMainFrame()->GetGlobalId());
  EXPECT_EQ(original_work_url, work->GetLastCommittedURL());
  EXPECT_EQ(source_.get(), strip->GetActiveWebContents());
  EXPECT_EQ(original_user_frame, source_->GetPrimaryMainFrame()->GetGlobalId());
  EXPECT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
  EXPECT_EQ(private_frame, private_page->GetPrimaryMainFrame()->GetGlobalId());
  EXPECT_EQ(destination, private_page->GetLastCommittedURL());
  private_data = AssistantTabData::FromWebContents(private_page.get());
  ASSERT_TRUE(private_data);
  EXPECT_EQ(private_creation, private_data->creation().kind);
  EXPECT_EQ("private-other-chat", private_data->binding());
  EXPECT_TRUE(private_data->workspace_owner().empty());
  EXPECT_TRUE(private_data->workspace_source_session().empty());
  EXPECT_TRUE(private_data->shared().empty());
  if (at_limit || cross_origin || !controlled) {
    ASSERT_TRUE(result.FindString("status"));
    EXPECT_EQ("unknown", *result.FindString("status"));
    ASSERT_TRUE(result.FindString("failureCode"));
    EXPECT_EQ("kNewTabDeniedByScope", *result.FindString("failureCode"));
    EXPECT_EQ(true, result.FindBool("inputStopped"));
    EXPECT_FALSE(result.FindString("createdTabId"));
    EXPECT_EQ(before_tabs, strip->count());
    if (!controlled) {
      // No implicit claim: a legacy read without an epoch must still succeed.
      // An automatic controller upgrade would reject it as control-changed.
      const auto read = Work(rid, binding, Target("read", page).Set("query",
          base::DictValue().Set("kind", "read").Set("offset", 0)));
      ASSERT_TRUE(read.FindString("text"));
      EXPECT_NE(std::string::npos, read.FindString("text")->find("Legacy parent remains readable"));
    }
    return;
  }
  // Original production must go red here, not at the fixture preconditions.
  ASSERT_TRUE(result.FindString("status"));
  RecordProperty("workspace_child_result", *result.FindString("status"));
  if (result.FindString("failureCode"))
    RecordProperty("workspace_child_failure", *result.FindString("failureCode"));
  ASSERT_EQ("applied", *result.FindString("status"))
      << base::WriteJson(result).value_or("<invalid result>");
  ASSERT_TRUE(result.FindString("createdTabId"));
  const std::string child_id = *result.FindString("createdTabId");
  EXPECT_NE(work_id, child_id);
  ASSERT_EQ(before_tabs + 1, strip->count());
  base::WeakPtr<content::WebContents> child;
  for (int i = 0; i < strip->count(); ++i) {
    auto* tab = strip->GetTabAtIndex(i);
    if ("tab-" + base::NumberToString(tab->GetHandle().raw_value()) == child_id)
      child = tab->GetContents()->GetWeakPtr();
  }
  ASSERT_TRUE(child);
  EXPECT_NE(private_page.get(), child.get());
  ASSERT_TRUE(content::WaitForLoadStop(child.get()));
  EXPECT_EQ(destination, child->GetLastCommittedURL());
  const auto* child_data = AssistantTabData::FromWebContents(child.get());
  ASSERT_TRUE(child_data);
  EXPECT_EQ("assistant-task", child_data->creation().kind);
  EXPECT_EQ("browser-workspace", child_data->creation().source_kind);
  EXPECT_EQ(kSession, child_data->creation().source_session_id);
  EXPECT_EQ(rid, child_data->creation().source_request_id);
  EXPECT_EQ(work_id, child_data->creation().source_tab_id);
  EXPECT_EQ(kSession, child_data->binding());
  EXPECT_EQ(kSession, child_data->workspace_owner());
  EXPECT_TRUE(child_data->shared().empty());
  EXPECT_EQ(content::Visibility::HIDDEN, child->GetVisibility());
  const auto after_list = List(rid, binding);
  ASSERT_TRUE(after_list.FindList("pages"));
  ASSERT_EQ(2u, after_list.FindList("pages")->size());
  base::DictValue child_page;
  for (const auto& value : *after_list.FindList("pages"))
    if (value.GetDict().FindString("targetId") &&
        *value.GetDict().FindString("targetId") == child_id)
      child_page = value.GetDict().Clone();
  ASSERT_TRUE(child_page.FindString("targetStamp"));
  const auto read = Work(rid, binding, Target("read", child_page).Set("query",
      base::DictValue().Set("kind", "read").Set("offset", 0)));
  ASSERT_TRUE(read.FindString("text"));
  EXPECT_NE(std::string::npos,
            read.FindString("text")->find("Workspace real hidden content"));
  const auto fresh = Act(rid, binding, child_page,
      base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(fresh.FindDict("action"));
  ASSERT_TRUE(fresh.FindDict("action")->FindString("status"));
  EXPECT_EQ("observed", *fresh.FindDict("action")->FindString("status"));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       WorkspaceWindowOpenClaimsOnlyItsExactOwnedChild) {
  VerifyClickCreatedChild(/*anchor=*/false);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       WorkspaceAnchorClaimsOnlyItsExactOwnedChild) {
  VerifyClickCreatedChild(/*anchor=*/true);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       WorkspaceClickCannotCreateBeyondOwnedCapacity) {
  VerifyClickCreatedChild(/*anchor=*/false, /*at_limit=*/true);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       WorkspaceClickCannotInheritCrossOriginChild) {
  VerifyClickCreatedChild(/*anchor=*/true, /*at_limit=*/false,
                         /*cross_origin=*/true);
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       LegacyClickCannotCreateChildOrImplicitlyClaimControl) {
  VerifyClickCreatedChild(/*anchor=*/false, /*at_limit=*/false,
                         /*cross_origin=*/false, /*controlled=*/false);
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OriginalPageAssociationPreservesFactsAndCleanupUsesExactGeneration) {
  auto* data = AssistantTabData::FromWebContents(source_.get()); ASSERT_TRUE(data);
  const auto creation = data->creation(); const auto shared = data->shared();
  ASSERT_TRUE(data->SetWorkspaceSourceAssociation(kSession, "association-A"));
  EXPECT_EQ("user-chat", data->binding()); EXPECT_TRUE(data->workspace_owner().empty());
  EXPECT_EQ(creation.kind, data->creation().kind);
  EXPECT_EQ(creation.source_request_id, data->creation().source_request_id);
  EXPECT_EQ(creation.source_kind, data->creation().source_kind);
  EXPECT_EQ(shared, data->shared());
  int notifications = 0;
  auto observed = data->Observe(base::BindLambdaForTesting([&] {++notifications;}));
  EXPECT_FALSE(data->SetWorkspaceSourceAssociation("another-session", "foreign-association"));
  EXPECT_EQ(kSession, data->workspace_source_session());
  EXPECT_EQ("association-A", data->workspace_source_token());
  EXPECT_EQ(0, notifications);
  EXPECT_TRUE(data->SetWorkspaceSourceAssociation(kSession, "association-A"));
  EXPECT_EQ(0, notifications);
  ASSERT_TRUE(data->SetWorkspaceSourceAssociation(kSession, "association-B"));
  EXPECT_FALSE(data->ClearWorkspaceSourceAssociation(kSession, "association-A"));
  EXPECT_EQ("association-B", data->workspace_source_token());
  EXPECT_EQ(1, notifications);
  EXPECT_TRUE(data->ClearWorkspaceSourceAssociation(kSession, "association-B"));
  EXPECT_TRUE(data->workspace_source_session().empty());
  EXPECT_EQ(2, notifications);
  const auto binding = Bind("created-not-adopted");
  Open("created-not-adopted", binding, "/created");
  auto* created = AssistantTabData::FromWebContents(LastPage()); ASSERT_TRUE(created);
  EXPECT_FALSE(created->SetWorkspaceSourceAssociation("other-session", "association-C"));
  EXPECT_EQ(kSession, created->workspace_owner());
  Rpc("context/navigation-end", Owner("created-not-adopted", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OriginalPageAssociationIsNotRestoredAndBranchDoesNotInheritIt) {
  auto* data = AssistantTabData::FromWebContents(source_.get()); ASSERT_TRUE(data);
  ASSERT_TRUE(data->SetWorkspaceSourceAssociation(kSession, "association-A"));
  std::map<std::string, std::string> saved;
  AssistantTabData::PopulateRestoreData(source_.get(), saved);
  ASSERT_TRUE(saved.contains(AssistantTabData::kRestoreDataKey));
  EXPECT_EQ(std::string::npos, saved.at(AssistantTabData::kRestoreDataKey).find("association-A"));
  auto restored = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  ASSERT_TRUE(AssistantTabData::RestoreFromData(restored.get(), saved));
  auto* cold = AssistantTabData::FromWebContents(restored.get()); ASSERT_TRUE(cold);
  EXPECT_EQ("user-chat", cold->binding()); EXPECT_TRUE(cold->workspace_source_session().empty());
  // Trusted discard replacement preserves display correlation only. Actual
  // document/input/epoch invalidation remains in the Broker's discard path.
  auto discarded = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  AssistantTabData::CopyForDiscard(source_.get(), discarded.get());
  auto* replacement = AssistantTabData::FromWebContents(discarded.get()); ASSERT_TRUE(replacement);
  EXPECT_EQ(kSession, replacement->workspace_source_session());
  EXPECT_EQ("association-A", replacement->workspace_source_token());
  auto notify = AssistantTabData::CommitBranchMetadata({data}, {}, "user-chat", "branched-chat");
  EXPECT_EQ("branched-chat", data->binding());
  EXPECT_TRUE(data->workspace_source_session().empty());
  std::move(notify).Run();
  EXPECT_EQ(kSession, replacement->workspace_source_session());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OriginalPageAssociationClearsOnItsRevocationAndRealConversationChange) {
  auto* data = AssistantTabData::FromWebContents(source_.get()); ASSERT_TRUE(data);
  data->SetShared(kSession, true); data->SetShared("other-session", true);
  ASSERT_TRUE(data->SetWorkspaceSourceAssociation(kSession, "association-A"));
  data->SetShared("other-session", false);
  EXPECT_EQ("association-A", data->workspace_source_token());
  data->SetShared(kSession, false);
  EXPECT_TRUE(data->workspace_source_session().empty());
  ASSERT_TRUE(data->SetWorkspaceSourceAssociation(kSession, "association-B"));
  data->SetBinding("user-chat");
  EXPECT_EQ("association-B", data->workspace_source_token());
  data->OpenConversation("next-source-chat");
  EXPECT_TRUE(data->workspace_source_session().empty());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, CurrentSourceWitnessFreezesIdentityWithoutPageAuthority) {
  const auto selector = CurrentSelector(); ASSERT_FALSE(selector.empty());
  const auto binding = BindCurrent("current-source-freeze", selector);
  const auto* witness = binding.FindDict("currentSource"); ASSERT_TRUE(witness);
  ASSERT_EQ("ready", *witness->FindString("status"));
  const auto* page = witness->FindDict("page"); ASSERT_TRUE(page);
  EXPECT_EQ(*selector.FindString("sourceId"), *page->FindString("targetId"));
  EXPECT_EQ(server_.GetURL("/user").spec(), *page->FindString("url"));
  EXPECT_FALSE(witness->contains("text")); EXPECT_FALSE(page->contains("text"));
  // Freezing a selector is not adoption, read consent or a creation fact.
  EXPECT_EQ(0u, List("current-source-freeze", binding).FindList("pages")->size());
  Work("current-source-freeze", binding, Target("read", *page).Set("query",
      base::DictValue().Set("kind", "read").Set("offset", 0)), "stale-document");
  ASSERT_TRUE(content::ExecJs(source_.get(),
      "window.witnessClicks=0;document.addEventListener('click',()=>witnessClicks++)"));
  const auto refused = Act("current-source-freeze", binding, *page, base::DictValue().Set("operation", "click")
      .Set("ref", "dddddddd-dddd-4ddd-addd-dddddddddddd").Set("nodeId", 1));
  ASSERT_TRUE(refused.FindString("dispatch")); EXPECT_EQ("not-dispatched", *refused.FindString("dispatch"));
  EXPECT_EQ("stale-document", *refused.FindString("failureCode"));
  EXPECT_EQ(0, content::EvalJs(source_.get(), "witnessClicks"));
  EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(
      *tabs::TabInterface::GetFromContents(source_.get())));
  const auto* data = AssistantTabData::FromWebContents(source_.get()); ASSERT_TRUE(data);
  EXPECT_EQ("user-chat", data->binding()); EXPECT_TRUE(data->workspace_owner().empty());
  EXPECT_TRUE(data->shared().empty());
  // A later page cannot replace the original selector during bind replay.
  Open("current-source-freeze", binding, "/other-page");
  browser()->tab_strip_model()->ActivateTabAt(browser()->tab_strip_model()->count() - 1);
  const auto replayed = BindCurrent("current-source-freeze", selector);
  ASSERT_TRUE(replayed.FindDict("currentSource"));
  EXPECT_EQ(*witness, *replayed.FindDict("currentSource"));
  const auto fresh_selector = CurrentSelector(); ASSERT_FALSE(fresh_selector.empty());
  BindCurrent("current-source-freeze", fresh_selector, "stale-document");
  const auto stale = BindCurrent("current-source-stale", selector);
  ASSERT_TRUE(stale.FindDict("currentSource"));
  EXPECT_EQ("unavailable", *stale.FindDict("currentSource")->FindString("status"));
  EXPECT_EQ("stale-document", *stale.FindDict("currentSource")->FindString("reason"));
  // A stale original-page selector does not disable independent page work.
  EXPECT_TRUE(Open("current-source-stale", stale, "/still-independent").FindString("createdTabId"));
  Rpc("context/navigation-end", Owner("current-source-stale", stale));
  Rpc("context/navigation-end", Owner("current-source-freeze", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, CurrentSourceAdoptionKeepsTheOriginalPhysicalPageAndCreationFacts) {
  const std::string rid = "adopt-original";
  const auto selector = CurrentSelector(); const auto binding = BindCurrent(rid, selector);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  auto* original = browser()->GetActiveTabInterface();
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(original); ASSERT_TRUE(ui);
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase());
  const int count = browser()->tab_strip_model()->count();
  const auto adopted = Work(rid, binding, base::DictValue().Set("operation", "adopt_current"));
  const auto* page = adopted.FindDict("page"); ASSERT_TRUE(page);
  EXPECT_EQ(*selector.FindString("sourceId"), *page->FindString("targetId"));
  EXPECT_FALSE(adopted.contains("createdTabId"));
  EXPECT_EQ(count, browser()->tab_strip_model()->count());
  EXPECT_EQ(original, browser()->GetActiveTabInterface());
  const auto* data = AssistantTabData::FromWebContents(source_.get()); ASSERT_TRUE(data);
  EXPECT_EQ("user-chat", data->binding()); EXPECT_TRUE(data->workspace_owner().empty()); EXPECT_TRUE(data->shared().empty());
  EXPECT_EQ(kSession, data->workspace_source_session());
  EXPECT_NE("assistant-task", data->creation().kind);
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase());
  const auto association = data->workspace_source_token();
  const auto replay = Work(rid, binding, base::DictValue().Set("operation", "adopt_current"));
  ASSERT_TRUE(replay.FindDict("page")); EXPECT_EQ(association, data->workspace_source_token());
  const auto observed = Act(rid, binding, *page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  EXPECT_EQ(actor::ui::AegisWorkspaceControl::Phase::kAssistant, ui->GetAegisWorkspaceControlPhase());
  const int input = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TEXT); ASSERT_GT(input, 0);
  const auto filled = Act(rid, binding, *page, base::DictValue().Set("operation", "fill")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", input).Set("text", "original-page-value"));
  ASSERT_EQ("applied", *filled.FindDict("action")->FindString("status"));
  EXPECT_EQ("original-page-value", content::EvalJs(source_.get(), "document.querySelector('#focus').value"));
  Rpc("context/navigation-end", Owner(rid, binding));
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase());
  // A later chat-only turn can list/read a retained page without taking it over.
  const auto next = Bind("after-adoption-chat");
  Work("after-adoption-chat", next, base::DictValue().Set("operation", "control"));
  EXPECT_EQ(1u, List("after-adoption-chat", next).FindList("pages")->size());
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase());
  Rpc("context/navigation-end", Owner("after-adoption-chat", next));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceDownloadBrowserTest, PendingCurrentSourceKeepsVisibleIdentityWithoutPageAuthority) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL("chrome://newtab/")));
  auto* contents = browser()->GetActiveTabInterface()->GetContents();
  const GURL url = server_.GetURL("/pending-download");
  contents->GetController().LoadURL(url, content::Referrer(), ui::PAGE_TRANSITION_TYPED, std::string());
  pending_->WaitForRequest(); ASSERT_TRUE(contents->GetController().GetPendingEntry());
  const auto selector = CurrentSelector(); ASSERT_FALSE(selector.empty());
  const auto binding = BindCurrent("pending-current-source", selector);
  const auto* fact = binding.FindDict("currentSource"); ASSERT_TRUE(fact);
  ASSERT_EQ("unavailable", *fact->FindString("status"));
  ASSERT_EQ("page-loading", *fact->FindString("reason"));
  const auto* page = fact->FindDict("page"); ASSERT_TRUE(page);
  EXPECT_EQ(*selector.FindString("sourceId"), *page->FindString("targetId"));
  EXPECT_EQ(*selector.FindString("sourceStamp"), *page->FindString("targetStamp"));
  EXPECT_EQ(url.spec(), *page->FindString("url"));
  ASSERT_TRUE(page->Find("documentId")); EXPECT_TRUE(page->Find("documentId")->is_none());
  EXPECT_EQ(0u, List("pending-current-source", binding).FindList("pages")->size());
  Work("pending-current-source", binding, base::DictValue().Set("operation", "control"));
  Work("pending-current-source", binding, base::DictValue().Set("operation", "adopt_current"), "page-loading");
  const auto* data = AssistantTabData::FromWebContents(contents); ASSERT_TRUE(data);
  EXPECT_TRUE(data->workspace_owner().empty()); EXPECT_TRUE(data->shared().empty());
  Rpc("context/navigation-end", Owner("pending-current-source", binding));
  pending_->Send("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 17\r\n\r\n<p>new target</p>"); pending_->Done();
  ASSERT_TRUE(content::WaitForLoadStop(contents));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, ErrorCurrentSourceKeepsIdentityWithoutPageAuthority) {
  const GURL url("http://127.0.0.1:1/identity-only");
  // Chromium 158 returns the committed RenderFrameHost, including an error
  // document. A non-null result alone does not prove successful page loading.
  auto* error_frame = ui_test_utils::NavigateToURL(browser(), url);
  ASSERT_TRUE(error_frame); ASSERT_TRUE(error_frame->IsErrorDocument());
  auto* contents = browser()->GetActiveTabInterface()->GetContents();
  ASSERT_TRUE(contents->GetPrimaryMainFrame()->IsErrorDocument());
  const auto selector = CurrentSelector(); ASSERT_FALSE(selector.empty());
  const auto binding = BindCurrent("error-current-source", selector);
  const auto* fact = binding.FindDict("currentSource"); ASSERT_TRUE(fact);
  ASSERT_EQ("unavailable", *fact->FindString("status"));
  ASSERT_EQ("unsupported-page", *fact->FindString("reason"));
  const auto* page = fact->FindDict("page"); ASSERT_TRUE(page);
  EXPECT_EQ(*selector.FindString("sourceId"), *page->FindString("targetId"));
  EXPECT_EQ(*selector.FindString("sourceStamp"), *page->FindString("targetStamp"));
  EXPECT_EQ(url.spec(), *page->FindString("url"));
  ASSERT_TRUE(page->Find("documentId")); EXPECT_TRUE(page->Find("documentId")->is_none());
  EXPECT_EQ(0u, List("error-current-source", binding).FindList("pages")->size());
  Work("error-current-source", binding, base::DictValue().Set("operation", "control"));
  Work("error-current-source", binding, base::DictValue().Set("operation", "adopt_current"), "unsupported-page");
  const auto* data = AssistantTabData::FromWebContents(contents); ASSERT_TRUE(data);
  EXPECT_TRUE(data->workspace_owner().empty()); EXPECT_TRUE(data->shared().empty());
  Rpc("context/navigation-end", Owner("error-current-source", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, UnsupportedCurrentSourceKeepsItsNativeReasonAndDoesNotGrantPageAuthority) {
  int round = 0;
  for (const auto* url : {"about:blank", "chrome://newtab/"}) {
    SCOPED_TRACE(url);
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL(url)));
    const auto source = browser()->GetActiveTabInterface()->GetWeakPtr();
    ASSERT_TRUE(source);
    const int count = browser()->tab_strip_model()->count();
    const std::string rid = "unsupported-current-" + std::to_string(++round);
    const auto selector = CurrentSelector(); ASSERT_FALSE(selector.empty());
    const auto binding = BindCurrent(rid, selector);
    const auto* fact = binding.FindDict("currentSource"); ASSERT_TRUE(fact);
    ASSERT_EQ("unavailable", *fact->FindString("status"));
    ASSERT_EQ("unsupported-page", *fact->FindString("reason"));
    EXPECT_FALSE(fact->contains("page"));
    Work(rid, binding, base::DictValue().Set("operation", "control"));
    for (int attempt = 0; attempt < 2; ++attempt)
      Work(rid, binding, base::DictValue().Set("operation", "adopt_current"), "unsupported-page");
    EXPECT_EQ(count, browser()->tab_strip_model()->count());
    EXPECT_EQ(source.get(), browser()->GetActiveTabInterface());
    EXPECT_EQ(0u, List(rid, binding).FindList("pages")->size());
    const auto* data = AssistantTabData::FromWebContents(source->GetContents()); ASSERT_TRUE(data);
    EXPECT_EQ("user-chat", data->binding()); EXPECT_TRUE(data->shared().empty());
    EXPECT_TRUE(data->workspace_source_session().empty()); EXPECT_TRUE(data->workspace_owner().empty());
    EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(*source));
    Rpc("context/navigation-end", Owner(rid, binding));
  }
  const auto next = Bind("after-unsupported");
  EXPECT_TRUE(Open("after-unsupported", next, "/after-unsupported").FindString("createdTabId"));
  Rpc("context/navigation-end", Owner("after-unsupported", next));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, StaleCurrentSourceCannotBeRetargetedAndBackgroundOpeningStillWorks) {
  const std::string rid = "adopt-stale";
  const auto selector = CurrentSelector(); const auto binding = BindCurrent(rid, selector);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server_.GetURL("/changed-user")));
  Work(rid, binding, base::DictValue().Set("operation", "adopt_current"), "stale-document");
  EXPECT_TRUE(AssistantTabData::FromWebContents(source_.get())->workspace_source_session().empty());
  EXPECT_EQ(0u, List(rid, binding).FindList("pages")->size());
  auto* original = browser()->GetActiveTabInterface();
  const auto opened = Open(rid, binding, "/independent-after-stale");
  ASSERT_TRUE(opened.FindString("createdTabId"));
  EXPECT_NE(*selector.FindString("sourceId"), *opened.FindString("createdTabId"));
  EXPECT_EQ(original, browser()->GetActiveTabInterface());
  EXPECT_EQ(server_.GetURL("/changed-user"), source_->GetLastCommittedURL());
  EXPECT_EQ("private-control-value", content::EvalJs(source_.get(), "document.querySelector('#focus').value"));
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, CurrentSourceSelectorRejectsMalformedInputWithoutClaimingRequest) {
  auto selector = CurrentSelector(); ASSERT_FALSE(selector.empty());
  selector.Set("url", server_.GetURL("/different-target").spec());
  BindCurrent("malformed-current-source", selector, "protocol-error");
  const auto valid = BindCurrent("malformed-current-source", CurrentSelector());
  ASSERT_TRUE(valid.FindString("token"));
  Rpc("context/navigation-end", Owner("malformed-current-source", valid));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, ChangedTargetPreflightReportsNoDispatchAndFreshObservationContinues) {
  const std::string rid = "preflight-stale-target";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto original = Page(rid, binding);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  const auto observed = Act(rid, binding, original, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  const auto old_ref = *observed.FindDict("action")->FindString("ref");
  const auto node = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  ASSERT_GT(node, 0);
  ASSERT_TRUE(content::ExecJs(work, "history.replaceState(null, '', '?updated=1')"));
  ASSERT_TRUE(base::test::RunUntil([&] {
    return *Page(rid, binding).FindString("targetStamp") != *original.FindString("targetStamp");
  }));
  const auto current = Page(rid, binding);
  EXPECT_EQ(*original.FindString("documentId"), *current.FindString("documentId"));
  const auto refused = Act(rid, binding, original, base::DictValue().Set("operation", "click").Set("ref", old_ref).Set("nodeId", node));
  ASSERT_TRUE(refused.FindString("dispatch")); EXPECT_EQ("not-dispatched", *refused.FindString("dispatch"));
  EXPECT_EQ("stale-document", *refused.FindString("failureCode"));
  EXPECT_EQ(*original.FindString("targetId"), *refused.FindString("targetId"));
  EXPECT_EQ(*original.FindString("targetStamp"), *refused.FindString("targetStamp"));
  EXPECT_FALSE(refused.contains("actorGeneration")); EXPECT_FALSE(refused.contains("document")); EXPECT_FALSE(refused.contains("action"));
  EXPECT_EQ(0, content::EvalJs(work, "window.clicks"));
  const auto fresh = Act(rid, binding, current, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(fresh.FindDict("action")); EXPECT_NE(old_ref, *fresh.FindDict("action")->FindString("ref"));
  const auto clicked = Act(rid, binding, current, base::DictValue().Set("operation", "click")
      .Set("ref", *fresh.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(fresh, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_TRUE(clicked.FindDict("action")); EXPECT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  EXPECT_EQ(1, content::EvalJs(work, "window.clicks")); EXPECT_EQ(source_.get(), browser()->GetActiveTabInterface()->GetContents());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       WorkspaceRedirectToErrorReportsVisibleAddress) {
  const std::string rid = "owned-error-redirect";
  const auto binding = Bind(rid);
  const auto result = Open(rid, binding, "/to-error");
  const auto* nav = result.FindDict("navigation");
  ASSERT_TRUE(nav);
  ASSERT_TRUE(nav->FindString("status"));
  EXPECT_EQ("error", *nav->FindString("status"));
  EXPECT_FALSE(nav->contains("url"));
  EXPECT_EQ(404, nav->FindInt("httpStatus").value_or(0));
  ASSERT_TRUE(nav->FindString("errorPageUrl"));
  EXPECT_EQ(server_.GetURL("/missing-final").spec(), *nav->FindString("errorPageUrl"));
  ASSERT_TRUE(nav->FindString("netError"));
  EXPECT_EQ("ERR_HTTP_RESPONSE_CODE_FAILURE", *nav->FindString("netError"));
  ASSERT_TRUE(LastPage()->GetPrimaryMainFrame()->IsErrorDocument());
  const auto page = Page(rid, binding);
  ASSERT_TRUE(page.Find("documentId"));
  EXPECT_TRUE(page.Find("documentId")->is_none());
  const auto success = Open(rid, binding, "/work");
  const auto* next = success.FindDict("navigation");
  ASSERT_TRUE(next);
  EXPECT_FALSE(next->contains("errorPageUrl"));
  EXPECT_FALSE(next->contains("netError"));
  EXPECT_FALSE(next->contains("browserErrorPage"));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, WorkspaceErrorPageIsNotReadable) {
  const std::string rid = "owned-error";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/work").FindString("targetId"));
  auto* work = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(work));
  EXPECT_FALSE(Page(rid, binding).contains("browserErrorPage"));
  EXPECT_FALSE(content::NavigateToURL(work, GURL("http://127.0.0.1:1/blocked")));
  ASSERT_TRUE(work->GetPrimaryMainFrame()->IsErrorDocument());
  const auto page = Page(rid, binding);
  EXPECT_TRUE(page.FindBool("browserErrorPage").value_or(false));
  EXPECT_FALSE(page.contains("httpStatus"));
  ASSERT_TRUE(page.Find("documentId"));
  EXPECT_TRUE(page.Find("documentId")->is_none());
  ASSERT_TRUE(content::NavigateToURL(work, server_.GetURL("/work")));
  EXPECT_FALSE(Page(rid, binding).contains("browserErrorPage"));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, WorkspaceDoubleClick) {
  const std::string rid = "owned-double";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/double-click").FindString("createdTabId"));
  auto* work = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  const int id = LabelledNode(observed, "Double action");
  ASSERT_GT(id, 0);
  auto input = base::DictValue().Set("operation", "click").Set("nodeId", id)
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("clickCount", 2);
  const auto result = Act(rid, binding, page, std::move(input));
  ASSERT_TRUE(result.FindDict("action"));
  EXPECT_EQ("Done", content::EvalJs(work, "document.title"));
  EXPECT_FALSE(work->GetRenderWidgetHostView()->HasFocus());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       WorkspaceHoverRevealsCssAndJsMenusWithoutForegroundOrClick) {
  const std::string rid = "hover-background-menus";
  const auto source_document = source_->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  const GURL source_url = source_->GetLastCommittedURL();
  ASSERT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
  const bool source_focused = source_->GetRenderWidgetHostView()->HasFocus();
  const bool window_active = browser()->GetWindow()->IsActive();
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/hover").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  const int icon = LabelledNode(observed, "CSS hover icon");
  const int parent = LabelledNode(observed, "CSS hover parent");
  ASSERT_GT(icon, 0); ASSERT_GT(parent, 0); ASSERT_NE(icon, parent);
  bool mapped_to_parent = false;
  for (const auto& value : *observed.FindDict("action")->FindList("nodes")) {
    const auto& node = value.GetDict();
    if (node.FindInt("node_id") == icon)
      mapped_to_parent = node.FindInt("click_target_node_id") == parent;
  }
  ASSERT_TRUE(mapped_to_parent);  // Hover must not follow this click-only map.
  const std::string old_ref = *observed.FindDict("action")->FindString("ref");
  const auto moved = Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", old_ref).Set("nodeId", icon));
  ASSERT_TRUE(moved.FindDict("action"));
  EXPECT_EQ("applied", *moved.FindDict("action")->FindString("status"));
  EXPECT_TRUE(moved.FindDict("action")->FindBool("inputStopped").value_or(false));
  ASSERT_TRUE(moved.FindDict("action")->Find("ref"));
  EXPECT_TRUE(moved.FindDict("action")->Find("ref")->is_none());
  ASSERT_TRUE(base::test::RunUntil([&] {
    return content::EvalJs(work,
        "iconMoves>0 && getComputedStyle(document.querySelector('#css-menu')).display==='block'"
        " && document.querySelector('#css-menu').getClientRects().length>0").ExtractBool();
  }));
  Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", old_ref).Set("nodeId", icon), "observation-required");
  observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  EXPECT_GT(LabelledNode(observed, "CSS menu action"), 0);
  const int js_target = LabelledNode(observed, "JS hover target");
  ASSERT_GT(js_target, 0);
  const auto js_moved = Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", js_target));
  ASSERT_TRUE(js_moved.FindDict("action"));
  EXPECT_EQ("applied", *js_moved.FindDict("action")->FindString("status"));
  ASSERT_TRUE(base::test::RunUntil([&] {
    return content::EvalJs(work,
        "jsEnters>0 && getComputedStyle(document.querySelector('#js-menu')).display==='block'"
        " && document.querySelector('#js-menu').getClientRects().length>0").ExtractBool();
  }));
  observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  EXPECT_GT(LabelledNode(observed, "JS menu action"), 0);
  EXPECT_EQ(0, content::EvalJs(work, "downs+ups+clicks+submits"));
  EXPECT_EQ("hidden", content::EvalJs(work, "document.visibilityState"));
  EXPECT_FALSE(content::EvalJs(work, "visibilityLog.includes('visible')").ExtractBool());
  EXPECT_EQ(source_.get(), browser()->GetActiveTabInterface()->GetContents());
  EXPECT_EQ(source_document.AsRenderFrameHostIfValid(), source_->GetPrimaryMainFrame());
  EXPECT_EQ(source_url, source_->GetLastCommittedURL());
  EXPECT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
  EXPECT_EQ(source_focused, source_->GetRenderWidgetHostView()->HasFocus());
  EXPECT_EQ(window_active, browser()->GetWindow()->IsActive());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       WorkspaceHoverRejectsMalformedAndLegacyInputsBeforeMove) {
  const std::string rid = "hover-input-validation";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/hover").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", "not-observed").Set("nodeId", 1), "control-changed");
  EXPECT_EQ(0, content::EvalJs(work, "hoverMoves+jsEnters+downs+ups+clicks+submits"));
  EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(
      *tabs::TabInterface::GetFromContents(work)));
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  const int target = LabelledNode(observed, "JS hover target"); ASSERT_GT(target, 0);
  const std::string ref = *observed.FindDict("action")->FindString("ref");
  Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", "").Set("nodeId", target), "protocol-error");
  for (const char* extra : {"button", "text", "x"}) {
    auto query = base::DictValue().Set("operation", "hover").Set("ref", ref).Set("nodeId", target);
    query.Set(extra, std::string_view(extra) == "button" ? "left" : "unexpected");
    Act(rid, binding, page, std::move(query), "protocol-error");
  }
  Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", ref).Set("nodeId", 2000000000), "invalid-target");
  // This legacy protocol has no hover capability, even though the same runner
  // supports it for its separately admitted owned-workspace caller.
  const auto legacy_hover = base::DictValue().Set("sessionId", kSession)
      .Set("requestId", rid).Set("revision", 0).Set("permissionRevision", 0)
      .Set("document", base::DictValue()).Set("query", base::DictValue()
          .Set("operation", "hover").Set("ref", ref).Set("nodeId", target));
  // The View RID is rejected by the pre-existing scope fence before legacy
  // action parsing. A distinct old-protocol RID reaches the hover rejection.
  Rpc("context/action", legacy_hover.Clone(), "scope-mismatch");
  Rpc("context/action", legacy_hover.Clone().Set("requestId", "legacy-hover-source"), "protocol-error");
  EXPECT_EQ(0, content::EvalJs(work, "hoverMoves+jsEnters+downs+ups+clicks+submits"));
  EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(
      *tabs::TabInterface::GetFromContents(work)));
  const auto moved = Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", ref).Set("nodeId", target));
  ASSERT_TRUE(moved.FindDict("action"));
  EXPECT_EQ("applied", *moved.FindDict("action")->FindString("status"));
  EXPECT_GT(content::EvalJs(work, "jsEnters").ExtractInt(), 0);
  EXPECT_EQ(0, content::EvalJs(work, "downs+ups+clicks+submits"));
  EXPECT_EQ(source_.get(), browser()->GetActiveTabInterface()->GetContents());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       WorkspaceHoverCannotDispatchAfterHumanTakeoverOrEnd) {
  const std::string rid = "hover-control-boundaries";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/hover").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  int target = LabelledNode(observed, "JS hover target"); ASSERT_GT(target, 0);
  const auto moved = Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", target));
  ASSERT_TRUE(moved.FindDict("action"));
  ASSERT_EQ("applied", *moved.FindDict("action")->FindString("status"));
  observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  target = LabelledNode(observed, "CSS hover icon"); ASSERT_GT(target, 0);
  const std::string ref = *observed.FindDict("action")->FindString("ref");
  auto* tab = tabs::TabInterface::GetFromContents(work);
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
  Preview(Target("show", page));  // Explicit test-user presentation, not hover.
  ui->TakeAegisWorkspaceControl(ui->GetAegisWorkspaceControlEpoch());
  ASSERT_TRUE(base::test::RunUntil([&] {
    return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;
  }));
  const int moves = content::EvalJs(work, "hoverMoves").ExtractInt();
  Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", ref).Set("nodeId", target), "control-changed");
  EXPECT_EQ(moves, content::EvalJs(work, "hoverMoves"));
  Rpc("context/navigation-end", Owner(rid, binding));
  Act(rid, binding, page, base::DictValue().Set("operation", "hover")
      .Set("ref", ref).Set("nodeId", target), "scope-mismatch");
  EXPECT_EQ(moves, content::EvalJs(work, "hoverMoves"));
  EXPECT_EQ(0, content::EvalJs(work, "downs+ups+clicks+submits"));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, WorkspaceTakeoverRetainsActorAndDoneRequiresFreshObservation) {
  const std::string rid = "resumable-control";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  auto page = Page(rid, binding);
  auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("assistant", *control.FindString("phase"));
  auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  // RequestTabObservation creates an Actor but does not attach it to the tab.
  // Exercise a real action first, so GetTaskFromTab proves the actual Actor
  // whose identity must survive takeover/Done below.
  auto initial_click = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_EQ("applied", *initial_click.FindDict("action")->FindString("status"));
  observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  const auto old_ref = *observed.FindDict("action")->FindString("ref");
  auto* tab = tabs::TabInterface::GetFromContents(work);
  auto* service = actor::ActorKeyedService::Get(browser()->GetProfile());
  auto* task = service->GetTaskFromTab(*tab); ASSERT_TRUE(task);
  const auto task_id = task->id();
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
  ASSERT_TRUE(ui->GetAegisWorkspaceControlPhase().has_value());
  EXPECT_FALSE(tab->IsSelected());
  Preview(Target("show", page));
  EXPECT_TRUE(tab->IsSelected());
  // Watching/hover does not pause the existing real Actor.
  ui->OnOverlayHoverStatusChanged(true);
  EXPECT_FALSE(task->IsUnderUserControl());
  const auto old_epoch = ui->GetAegisWorkspaceControlEpoch();
  ASSERT_TRUE(base::test::RunUntil([&] {return work->ShouldIgnoreInputEventsForTesting();}));
  content::WebContents* overlay = nullptr;
  ASSERT_TRUE(base::test::RunUntil([&] {
    for (auto* candidate : content::GetAllWebContents())
      if (candidate->GetLastCommittedURL().host() == "actor-overlay" && webui::GetTabInterface(candidate) == tab)
        overlay = candidate;
    return overlay && !overlay->IsLoading();
  }));
  // Load completion does not guarantee that the Mojo epoch has reached the
  // WebUI or that its first input surface has been submitted. Wait for the
  // actual renderer contract before sending a physical gesture; retain the
  // click -> Mojo -> Native assertion rather than calling the handler here.
  ASSERT_EQ(old_epoch, content::EvalJs(overlay, content::JsReplace(R"JS(
    new Promise(resolve => {
      const ready = () => {
        const app = document.querySelector('actor-overlay-app');
        const rect = app?.getBoundingClientRect();
        if (app?.workspaceControlEpoch_ === $1 && rect.width > 25 && rect.height > 25)
          resolve(app.workspaceControlEpoch_);
        else requestAnimationFrame(ready);
      };
      ready();
    })
  )JS", old_epoch)));
  content::SimulateEndOfPaintHoldingOnPrimaryMainFrame(overlay);
  content::MainThreadFrameObserver(
      overlay->GetPrimaryMainFrame()->GetRenderWidgetHost()).Wait();
  // Watching can scroll the real document without activating its controls.
  ASSERT_TRUE(content::ExecJs(work, R"JS(
    document.body.style.minHeight = '400vh';
    window.observedWheels = 0;
    addEventListener('wheel', e => { if (e.isTrusted) ++observedWheels; }, {passive:true});
  )JS"));
  content::MainThreadFrameObserver(work->GetPrimaryMainFrame()->GetRenderWidgetHost()).Wait();
  content::SimulateMouseWheelEvent(overlay, gfx::Point(160, 160), gfx::Vector2d(0, -360),
      blink::WebMouseWheelEvent::Phase::kPhaseBegan);
  content::SimulateMouseWheelEvent(overlay, gfx::Point(160, 160), gfx::Vector2d(),
      blink::WebMouseWheelEvent::Phase::kPhaseEnded);
  EXPECT_EQ(true, content::EvalJs(work, R"JS(
    new Promise(resolve => {
      const deadline = performance.now() + 3000;
      function check() {
        if (scrollY > 0 && observedWheels > 0) resolve(true);
        else if (performance.now() >= deadline) resolve(false);
        else requestAnimationFrame(check);
      }
      check();
    })
  )JS"));
  EXPECT_EQ(old_epoch, ui->GetAegisWorkspaceControlEpoch());
  EXPECT_FALSE(task->IsUnderUserControl());
  EXPECT_TRUE(work->ShouldIgnoreInputEventsForTesting());
  EXPECT_EQ(1, content::EvalJs(work, "clicks"));
  // Scroll back through the overlay before resuming the original button test.
  content::SimulateMouseWheelEvent(overlay, gfx::Point(160, 160), gfx::Vector2d(0, 720),
      blink::WebMouseWheelEvent::Phase::kPhaseBegan);
  content::SimulateMouseWheelEvent(overlay, gfx::Point(160, 160), gfx::Vector2d(),
      blink::WebMouseWheelEvent::Phase::kPhaseEnded);
  ASSERT_EQ(true, content::EvalJs(work, R"JS(
    new Promise(resolve => {
      const deadline = performance.now() + 3000;
      function check() {
        if (scrollY === 0 && observedWheels >= 2) resolve(true);
        else if (performance.now() >= deadline) resolve(false);
        else requestAnimationFrame(check);
      }
      check();
    })
  )JS"));
  // Exercise the actual WebUI click -> Mojo -> exact Native lease route.
  // The first full gesture must not be forwarded to the underlying page.
  content::SimulateMouseClickAt(overlay, 0, blink::WebMouseEvent::Button::kLeft, gfx::Point(25, 25));
  ASSERT_TRUE(base::test::RunUntil([&] {return task->IsUnderUserControl();}));
  EXPECT_TRUE(task->IsUnderUserControl());
  ASSERT_TRUE(base::test::RunUntil([&] {
    return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;
  }));
  ASSERT_EQ(task_id, service->GetTaskFromTab(*tab)->id());
  EXPECT_FALSE(work->ShouldIgnoreInputEventsForTesting());
  EXPECT_EQ(1, content::EvalJs(work, "clicks"));
  control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("human", *control.FindString("phase"));
  Rpc("context/navigation-end", Owner(rid, binding).Set("expectedControlEpoch", old_epoch), "control-changed");
  EXPECT_TRUE(ui->GetAegisWorkspaceControlPhase().has_value());
  Act(rid, binding, page, base::DictValue().Set("operation", "observe"), "control-changed");
  const auto competing = Bind("cannot-bypass-human");
  Work("cannot-bypass-human", competing, base::DictValue().Set("operation", "control"), "unavailable");
  Act("cannot-bypass-human", competing, page, base::DictValue().Set("operation", "observe"), "unavailable");
  Rpc("context/navigation-end", Owner("cannot-bypass-human", competing));
  ASSERT_TRUE(content::ExecJs(work, "document.querySelector('#name').value='human draft'"));
  ui->TakeAegisWorkspaceControl(old_epoch);  // A late click cannot change ownership.
  EXPECT_TRUE(task->IsUnderUserControl());
  ui->SetActorTaskResume();
  EXPECT_FALSE(task->IsUnderUserControl());
  ASSERT_EQ(task_id, service->GetTaskFromTab(*tab)->id());
  Work(rid, binding, Target("action", page).Set("controlEpoch", old_epoch)
      .Set("query", base::DictValue().Set("operation", "observe")), "control-changed");
  control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("assistant", *control.FindString("phase"));
  Rpc("context/navigation-end", Owner(rid, binding).Set("expectedControlEpoch", old_epoch), "control-changed");
  Act(rid, binding, page, base::DictValue().Set("operation", "click").Set("ref", old_ref)
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)), "observation-required");
  observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_EQ("observed", *observed.FindDict("action")->FindString("status"));
  EXPECT_NE(old_ref, *observed.FindDict("action")->FindString("ref"));
  EXPECT_EQ("human draft", content::EvalJs(work, "document.querySelector('#name').value"));
  auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  EXPECT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  EXPECT_EQ(2, content::EvalJs(work, "clicks"));
  Rpc("context/navigation-end", Owner(rid, binding).Set("expectedControlEpoch", *control.FindString("epoch")));
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase().has_value());
  ui->SetActorTaskResume(); // No original task is left to revive.
  EXPECT_FALSE(service->GetTaskFromTab(*tab));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, WorkspaceHumanNavigationNeedsDoneAndKeepsLogicalRequest) {
  const std::string rid = "human-navigation-control";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  auto page = Page(rid, binding);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  Preview(Target("show", page));
  auto* tab = tabs::TabInterface::GetFromContents(work);
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
  ui->SetActorTaskPaused();
  ASSERT_TRUE(base::test::RunUntil([&] {
    return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;
  }));
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server_.GetURL("/actor-next")));
  auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(base::test::RunUntil([&] {return runner->idle();}));
  EXPECT_EQ(actor::ui::AegisWorkspaceControl::Phase::kHuman, ui->GetAegisWorkspaceControlPhase());
  auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("human", *control.FindString("phase"));
  ui->SetActorTaskResume();
  control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("assistant", *control.FindString("phase"));
  page = Page(rid, binding);
  EXPECT_NE(*observed.FindDict("document")->FindString("documentId"), *page.FindString("documentId"));
  const auto fresh = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_EQ("observed", *fresh.FindDict("action")->FindString("status"));
  EXPECT_NE(*observed.FindString("actorGeneration"), *fresh.FindString("actorGeneration"));
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                      RetainedWorkPageDoesNotShowControlForAnUnrelatedNextTurn) {
  const std::string previous_rid = "previous-work-page";
  const auto previous = Bind(previous_rid);
  ASSERT_TRUE(Open(previous_rid, previous, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(previous_rid, previous);
  auto* tab = tabs::TabInterface::GetFromContents(work);
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
  Rpc("context/navigation-end", Owner(previous_rid, previous));
  ASSERT_FALSE(ui->GetAegisWorkspaceControlPhase().has_value());

  const std::string rid = "ordinary-next-turn";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Work(rid, binding, base::DictValue().Set("operation", "control")).FindString("epoch"));
  ASSERT_EQ(1u, List(rid, binding).FindList("pages")->size());
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase().has_value());
  Preview(Target("show", page));
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase().has_value());
  EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(*tab));
  auto read = Target("read", page);
  read.Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  const auto readback = Work(rid, binding, std::move(read));
  ASSERT_TRUE(readback.FindString("text"));
  EXPECT_FALSE(readback.FindString("text")->empty());
  ASSERT_TRUE(readback.FindString("tabId"));
  ASSERT_TRUE(readback.FindString("url"));
  EXPECT_EQ(*page.FindString("targetId"), *readback.FindString("tabId"));
  EXPECT_EQ(*page.FindString("url"), *readback.FindString("url"));
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase().has_value());

  ASSERT_TRUE(Act(rid, binding, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
  EXPECT_EQ(actor::ui::AegisWorkspaceControl::Phase::kAssistant,
            ui->GetAegisWorkspaceControlPhase());
  Rpc("context/navigation-end", Owner(rid, binding));
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase().has_value());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, WorkspaceNoActorTakeoverCanEndWithoutRevivingLateDone) {
  const std::string rid = "no-actor-control";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  auto* tab = tabs::TabInterface::GetFromContents(work);
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
  Preview(Target("show", page));
  ui->TakeAegisWorkspaceControl(ui->GetAegisWorkspaceControlEpoch());
  ASSERT_EQ(actor::ui::AegisWorkspaceControl::Phase::kHuman, ui->GetAegisWorkspaceControlPhase());
  EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(*tab));
  const auto epoch = ui->GetAegisWorkspaceControlEpoch();
  Rpc("context/navigation-end", Owner(rid, binding));
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase().has_value());
  ui->TakeAegisWorkspaceControl(epoch); ui->SetActorTaskResume();
  Work(rid, binding, base::DictValue().Set("operation", "control"), "scope-mismatch");
  const auto next = Bind("after-control-end");
  ASSERT_TRUE(Work("after-control-end", next, base::DictValue().Set("operation", "control")).FindString("epoch"));
  ASSERT_TRUE(Act("after-control-end", next, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
  Rpc("context/navigation-end", Owner("after-control-end", next));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, SettledHumanCompletionRetiresWithoutDoneAndRequiresFreshNextRequest) {
  for (const bool with_actor : {false, true}) {
    const std::string rid = with_actor ? "human-actor-complete" : "human-no-actor-complete";
    const auto binding = Bind(rid);
    const auto opened = Open(rid, binding, "/actor");
    ASSERT_TRUE(opened.FindString("createdTabId"));
    auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
    base::DictValue page;
    const auto pages = List(rid, binding);
    ASSERT_TRUE(pages.FindList("pages"));
    for (const auto& candidate : *pages.FindList("pages"))
      if (candidate.GetDict().FindString("targetId") &&
          *candidate.GetDict().FindString("targetId") == *opened.FindString("createdTabId"))
        page = candidate.GetDict().Clone();
    ASSERT_FALSE(page.empty());
    const auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
    ASSERT_TRUE(control.FindString("epoch"));
    std::string old_ref;
    if (with_actor) {
      const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
      ASSERT_TRUE(observed.FindDict("action"));
      ASSERT_TRUE(observed.FindDict("action")->FindString("ref"));
      old_ref = *observed.FindDict("action")->FindString("ref");
      ASSERT_EQ("applied", *Act(rid, binding, page, base::DictValue().Set("operation", "click")
          .Set("ref", old_ref).Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)))
          .FindDict("action")->FindString("status"));
      const auto fresh = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
      ASSERT_TRUE(fresh.FindDict("action"));
      ASSERT_TRUE(fresh.FindDict("action")->FindString("ref"));
      old_ref = *fresh.FindDict("action")->FindString("ref");
    }
    auto* tab = tabs::TabInterface::GetFromContents(work);
    auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
    auto* service = actor::ActorKeyedService::Get(browser()->GetProfile());
    EXPECT_EQ(with_actor, service->GetTaskFromTab(*tab) != nullptr);
    Preview(Target("show", page));
    ui->TakeAegisWorkspaceControl(*control.FindString("epoch"));
    ASSERT_TRUE(base::test::RunUntil([&] {
      return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;
    }));
    const auto human = Work(rid, binding, base::DictValue().Set("operation", "control"));
    ASSERT_TRUE(human.FindString("phase"));
    ASSERT_TRUE(human.FindString("epoch"));
    ASSERT_EQ("human", *human.FindString("phase"));
    Rpc("context/navigation-end", Owner(rid, binding).Set("expectedControlEpoch", *control.FindString("epoch")), "control-changed");
    EXPECT_EQ(actor::ui::AegisWorkspaceControl::Phase::kHuman, ui->GetAegisWorkspaceControlPhase());
    const auto ended = Rpc("context/navigation-end", Owner(rid, binding).Set("expectedControlEpoch", *human.FindString("epoch")));
    ASSERT_EQ(true, ended.FindBool("ended"));
    EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase());
    EXPECT_FALSE(service->GetTaskFromTab(*tab));
    EXPECT_FALSE(work->ShouldIgnoreInputEventsForTesting());
    EXPECT_EQ(work, browser()->tab_strip_model()->GetActiveWebContents());
    ui->SetActorTaskResume();  // Late Done cannot revive a completed RID.
    EXPECT_FALSE(service->GetTaskFromTab(*tab));
    Work(rid, binding, base::DictValue().Set("operation", "control"), "scope-mismatch");
    const std::string next_rid = rid + "-next";
    const auto next = Bind(next_rid);
    const auto next_control = Work(next_rid, next, base::DictValue().Set("operation", "control"));
    ASSERT_TRUE(next_control.FindString("epoch"));
    EXPECT_NE(*human.FindString("epoch"), *next_control.FindString("epoch"));
    if (with_actor) {
      Act(next_rid, next, page, base::DictValue().Set("operation", "click").Set("ref", old_ref).Set("nodeId", 1), "observation-required");
      EXPECT_EQ(1, content::EvalJs(work, "clicks"));
    }
    ASSERT_TRUE(Act(next_rid, next, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
    Rpc("context/navigation-end", Owner(next_rid, next));
  }
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OwnedActorUsesRealHiddenInputAndEndAck) {
  const auto binding = Bind("actor-turn");
  ASSERT_TRUE(Open("actor-turn", binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page("actor-turn", binding);
  auto observed = Act("actor-turn", binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  ASSERT_EQ("observed", *observed.FindDict("action")->FindString("status"));
  const int button = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  ASSERT_GT(button, 0);
  auto clicked = Act("actor-turn", binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", button));
  ASSERT_TRUE(clicked.FindDict("action"));
  EXPECT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  EXPECT_EQ(1, content::EvalJs(work, "clicks"));
  observed = Act("actor-turn", binding, page, base::DictValue().Set("operation", "observe"));
  const int field = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TEXT);
  ASSERT_GT(field, 0);
  const auto filled = Act("actor-turn", binding, page, base::DictValue().Set("operation", "fill")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", field).Set("text", "owned draft"));
  ASSERT_TRUE(filled.FindDict("action"));
  EXPECT_EQ("applied", *filled.FindDict("action")->FindString("status"));
  EXPECT_EQ("owned draft", content::EvalJs(work, "document.querySelector('#name').value"));
  observed = Act("actor-turn", binding, page, base::DictValue().Set("operation", "observe"));
  const auto scrolled = Act("actor-turn", binding, page, base::DictValue().Set("operation", "scroll")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("direction", "down").Set("amount", 400));
  ASSERT_TRUE(scrolled.FindDict("action"));
  EXPECT_EQ("applied", *scrolled.FindDict("action")->FindString("status"));
  EXPECT_EQ(true, content::EvalJs(work, "scrollY>0"));
  EXPECT_EQ(false, content::EvalJs(work, "visibilityLog.includes('visible')"));
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ("private-control-value", content::EvalJs(source_.get(), "document.querySelector('#focus').value"));
  EXPECT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
  EXPECT_EQ(0, content::EvalJs(source_.get(), "scrollY"));
  EXPECT_TRUE(AssistantTabData::FromWebContents(work)->shared().empty());
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  const auto ended = Rpc("context/navigation-end", Owner("actor-turn", binding));
  EXPECT_EQ(true, ended.FindBool("ended"));
  EXPECT_TRUE(runner->idle()); EXPECT_TRUE(runner->StoppedFor(kSession, "actor-turn"));
  Act("actor-turn", binding, page, base::DictValue().Set("operation", "observe"), "scope-mismatch");
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, UserReplyLinkDuringSettledWorkspaceActorDoesNotNeedTurnEnd) {
  const std::string rid = "user-reply-link";
  const auto binding = Bind(rid);
  const auto claimed = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(claimed.FindString("phase")); ASSERT_TRUE(claimed.FindString("epoch"));
  ASSERT_EQ("assistant", *claimed.FindString("phase"));
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  ASSERT_EQ("observed", *observed.FindDict("action")->FindString("status"));
  const int button = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  ASSERT_GT(button, 0);
  auto clicking = Owner(rid, binding);
  clicking.Merge(Target("action", page));
  clicking.Set("controlEpoch", *claimed.FindString("epoch"));
  clicking.Set("query", base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", button));
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("user-link-during-input", "context/workspace", clicking, pending.GetCallback());
  ASSERT_FALSE(pending.IsReady());
  const auto during_input = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(during_input);
  ASSERT_FALSE(during_input->CanRetireForBrowserNavigation());
  const int before_input = browser()->tab_strip_model()->count();
  Rpc("context/open-link", PreviewQuery(base::DictValue()
      .Set("url", server_.GetURL("/must-not-open-during-input").spec())), "unavailable");
  EXPECT_EQ(before_input, browser()->tab_strip_model()->count());
  ASSERT_TRUE(pending.Wait()); ASSERT_EQ("", pending.Get<1>());
  const auto action = pending.Get<0>().Clone();
  ASSERT_TRUE(action.FindDict("action"));
  ASSERT_EQ("applied", *action.FindDict("action")->FindString("status"));
  ASSERT_EQ(1, content::EvalJs(work, "clicks"));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(runner->Owns(kSession, rid)); ASSERT_FALSE(runner->idle());
  ASSERT_TRUE(runner->CanRetireForBrowserNavigation());
  auto* tab = tabs::TabInterface::GetFromContents(work); ASSERT_TRUE(tab);
  auto* service = actor::ActorKeyedService::Get(browser()->GetProfile());
  ASSERT_TRUE(service);
  auto* task = service->GetTaskFromTab(*tab); ASSERT_TRUE(task); ASSERT_FALSE(task->IsCompleted());
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ("private-control-value", content::EvalJs(source_.get(), "document.querySelector('#focus').value"));
  // This URL has never been an owned work page. It must exercise the explicit
  // user-created link path, not reuse the separate preview/show path.
  const int before = browser()->tab_strip_model()->count();
  const auto opened = Rpc("context/open-link", PreviewQuery(base::DictValue()
      .Set("url", server_.GetURL("/user-reply-during-turn").spec())));
  EXPECT_TRUE(opened.FindString("tabId"));
  EXPECT_EQ(before + 1, browser()->tab_strip_model()->count());
  EXPECT_EQ(1u, List(rid, binding).FindList("pages")->size());
  EXPECT_TRUE(AssistantTabData::FromWebContents(work)->shared().empty());
  EXPECT_EQ("private-control-value", content::EvalJs(source_.get(), "document.querySelector('#focus').value"));
  const auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(control.FindString("epoch"));
  const auto continued = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(continued.FindDict("action")); ASSERT_EQ("observed", *continued.FindDict("action")->FindString("status"));
  const auto clicked_again = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *continued.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(continued, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_TRUE(clicked_again.FindDict("action")); ASSERT_EQ("applied", *clicked_again.FindDict("action")->FindString("status"));
  EXPECT_EQ(2, content::EvalJs(work, "clicks"));
  auto ending = Owner(rid, binding); ending.Set("expectedControlEpoch", *control.FindString("epoch"));
  const auto ended = Rpc("context/navigation-end", std::move(ending));
  ASSERT_EQ(true, ended.FindBool("ended"));
  EXPECT_TRUE(runner->idle()); EXPECT_TRUE(runner->StoppedFor(kSession, rid));
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase()); EXPECT_TRUE(ui->GetAegisWorkspaceControlEpoch().empty());
  if (auto* remaining = service->GetTaskFromTab(*tab)) EXPECT_TRUE(remaining->IsCompleted());
  const int after_end = browser()->tab_strip_model()->count();
  const auto later = Rpc("context/open-link", PreviewQuery(base::DictValue()
      .Set("url", server_.GetURL("/user-reply-after-turn").spec())));
  EXPECT_TRUE(later.FindString("tabId")); EXPECT_EQ(after_end + 1, browser()->tab_strip_model()->count());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, ClosedWorkPageRecoveryEndsControlBeforeUserReplyLink) {
  const std::string rid = "close-and-recover";
  const auto binding = Bind(rid);
  const auto claimed = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(claimed.FindString("phase")); ASSERT_TRUE(claimed.FindString("epoch"));
  ASSERT_EQ("assistant", *claimed.FindString("phase"));
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* old = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(old));
  const auto old_page = Page(rid, binding);
  const auto observed = Act(rid, binding, old_page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  ASSERT_EQ("observed", *observed.FindDict("action")->FindString("status"));
  const int button = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  ASSERT_GT(button, 0);
  const auto clicked = Act(rid, binding, old_page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", button));
  ASSERT_TRUE(clicked.FindDict("action")); ASSERT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  ASSERT_EQ(1, content::EvalJs(old, "clicks"));
  const auto old_runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(old_runner);
  const auto old_contents = old->GetWeakPtr();
  const auto old_frame = old->GetPrimaryMainFrame()->GetGlobalId();
  ASSERT_TRUE(actor::ActorTaskTabCloseConfirmDialog::ShouldShow(old));
  content::WebContentsDestroyedWatcher destroyed(old);
  browser()->tab_strip_model()->CloseWebContentsAt(
      browser()->tab_strip_model()->GetIndexOfWebContents(old), TabCloseTypes::CLOSE_NONE);
  // Close the live Actor page through Chromium's real user confirmation,
  // rather than disabling its unload protection or stopping the task first.
  auto* unload = UnloadController::From(browser()); ASSERT_TRUE(unload);
  views::Widget* close_dialog = nullptr;
  ASSERT_TRUE(base::test::RunUntil([&] {
    for (const auto& handler : unload->tab_unload_handlers_for_testing()) {
      auto* actor_handler = static_cast<actor::ActorTaskUnloadHandler*>(handler.get());
      if (auto* widget = actor_handler->GetActiveDialogWidgetForTesting()) {
        close_dialog = widget; return true;
      }
    }
    return false;
  }));
  ASSERT_TRUE(close_dialog->widget_delegate()->AsDialogDelegate());
  close_dialog->widget_delegate()->AsDialogDelegate()->AcceptDialog();
  destroyed.Wait(); ASSERT_FALSE(old_contents);
  RecordProperty("closed_actor_idle", old_runner->idle() ? "true" : "false");
  RecordProperty("closed_actor_owns", old_runner->Owns(kSession, rid) ? "true" : "false");
  RecordProperty("closed_actor_retirable", old_runner->CanRetireForBrowserNavigation() ? "true" : "false");
  {
    // WebContents destruction and renderer Stop ACK are distinct. Await the
    // real physical barrier before asking the same logical task to act again.
    base::test::ScopedRunLoopTimeout stop_timeout(FROM_HERE, base::Seconds(5));
    EXPECT_TRUE(base::test::RunUntil([&] {return old_runner->idle();}));
  }
  auto* remaining_frame = content::RenderFrameHost::FromID(old_frame);
  RecordProperty("closed_actor_frame_live", remaining_frame && remaining_frame->IsRenderFrameLive() ? "true" : "false");
  ASSERT_TRUE(old_runner->idle()); ASSERT_TRUE(old_runner->StoppedFor(kSession, rid));
  const auto after_close_control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(after_close_control.FindString("phase")); ASSERT_EQ("assistant", *after_close_control.FindString("phase"));
  EXPECT_TRUE(List(rid, binding).FindList("pages")->empty());
  ASSERT_TRUE(Open(rid, binding, "/actor-next").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  ASSERT_NE(*old_page.FindString("targetId"), *page.FindString("targetId"));
  const auto recovered = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(recovered.FindDict("action")); ASSERT_EQ("observed", *recovered.FindDict("action")->FindString("status"));
  const auto recovered_click = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *recovered.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(recovered, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_TRUE(recovered_click.FindDict("action"));
  ASSERT_EQ("applied", *recovered_click.FindDict("action")->FindString("status"));
  EXPECT_EQ(1, content::EvalJs(work, "clicks"));
  Preview(Target("show", page));
  auto* tab = tabs::TabInterface::GetFromContents(work); ASSERT_TRUE(tab);
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(runner->Owns(kSession, rid)); ASSERT_FALSE(runner->idle());
  auto* service = actor::ActorKeyedService::Get(browser()->GetProfile()); ASSERT_TRUE(service);
  auto* task = service->GetTaskFromTab(*tab); ASSERT_TRUE(task); ASSERT_FALSE(task->IsCompleted());
  const auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(control.FindString("epoch"));
  ASSERT_EQ(actor::ui::AegisWorkspaceControl::Phase::kAssistant, ui->GetAegisWorkspaceControlPhase());
  ASSERT_EQ(*control.FindString("epoch"), ui->GetAegisWorkspaceControlEpoch());
  auto ending = Owner(rid, binding); ending.Set("expectedControlEpoch", *control.FindString("epoch"));
  ASSERT_EQ(true, Rpc("context/navigation-end", std::move(ending)).FindBool("ended"));
  // Do not drain extra tasks or call End again to make an early ACK look safe.
  EXPECT_TRUE(runner->idle()); EXPECT_TRUE(runner->StoppedFor(kSession, rid));
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase()); EXPECT_TRUE(ui->GetAegisWorkspaceControlEpoch().empty());
  const int before = browser()->tab_strip_model()->count();
  EXPECT_TRUE(Rpc("context/open-link", PreviewQuery(base::DictValue()
      .Set("url", server_.GetURL("/after-close-user-reply").spec()))).FindString("tabId"));
  EXPECT_EQ(before + 1, browser()->tab_strip_model()->count());
  EXPECT_TRUE(Rpc("context/open-link", PreviewQuery(base::DictValue()
      .Set("url", server_.GetURL("/actor-next").spec()))).FindString("tabId"));
  EXPECT_EQ(work, browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_FALSE(ui->GetAegisWorkspaceControlPhase()); EXPECT_TRUE(runner->idle());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OrdinaryTabChurnKeepsLiveActorAndConversationOwner) {
  const std::string rid = "ordinary-tab-churn";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding);
  auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  auto* service = actor::ActorKeyedService::Get(browser()->GetProfile());
  auto* work_tab = tabs::TabInterface::GetFromContents(work);
  auto* task = service->GetTaskFromTab(*work_tab); ASSERT_TRUE(task);
  const auto task_id = task->id();
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  const auto control_before = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("assistant", *control_before.FindString("phase"));
  const auto epoch = *control_before.FindString("epoch");
  std::vector<base::WeakPtr<content::WebContents>> user_pages;
  for (int index = 0; index < 3; ++index) {
    auto* user = chrome::AddAndReturnTabAt(browser(),
        server_.GetURL("/ordinary-" + base::NumberToString(index)), -1, true);
    ASSERT_TRUE(user && content::WaitForLoadStop(user));
    user_pages.push_back(user->GetWeakPtr());
    const auto* data = AssistantTabData::FromWebContents(user);
    EXPECT_TRUE(!data || data->workspace_owner().empty());
    EXPECT_TRUE(!data || data->shared().empty());
    content::SimulateEndOfPaintHoldingOnPrimaryMainFrame(user);
    content::MainThreadFrameObserver(
        user->GetPrimaryMainFrame()->GetRenderWidgetHost()).Wait();
    ASSERT_TRUE(content::ExecJs(user,
        "window.trustedInputs=0; document.querySelector('#focus').addEventListener('input',"
        "event=>{if(event.isTrusted)++window.trustedInputs;});"));
    content::SimulateMouseClickOrTapElementWithId(user, "focus");
    content::RunUntilInputProcessed(user->GetPrimaryMainFrame()->GetRenderWidgetHost());
    ASSERT_TRUE(content::EvalJs(user,
        "document.activeElement===document.querySelector('#focus')").ExtractBool());
    ASSERT_TRUE(content::ExecJs(user,
        "const input=document.querySelector('#focus');"
        "input.setSelectionRange(input.value.length,input.value.length);"));
    content::SimulateCharTyped(user, u'u');
    ASSERT_TRUE(base::test::RunUntil([&] {
      return content::EvalJs(user, "window.trustedInputs===1").ExtractBool();
    }));
    ASSERT_EQ("private-control-valueu",
              content::EvalJs(user, "document.querySelector('#focus').value"));
    observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
    ASSERT_EQ("observed", *observed.FindDict("action")->FindString("status"));
    clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
        .Set("ref", *observed.FindDict("action")->FindString("ref"))
        .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
    ASSERT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
    EXPECT_EQ(index + 2, content::EvalJs(work, "clicks"));
    EXPECT_EQ(user, browser()->tab_strip_model()->GetActiveWebContents());
    EXPECT_EQ("private-control-valueu", content::EvalJs(user, "document.querySelector('#focus').value"));
    EXPECT_EQ(1, content::EvalJs(user, "window.trustedInputs"));
    EXPECT_TRUE(content::EvalJs(user,
        "document.activeElement===document.querySelector('#focus')").ExtractBool());
    EXPECT_EQ(runner, AssistantWorkspaceTestAccess::Runner(*broker_));
    ASSERT_TRUE(service->GetTaskFromTab(*work_tab));
    EXPECT_EQ(task_id, service->GetTaskFromTab(*work_tab)->id());
    EXPECT_FALSE(service->GetTaskFromTab(*work_tab)->IsUnderUserControl());
    const auto control = Work(rid, binding, base::DictValue().Set("operation", "control"));
    EXPECT_EQ("assistant", *control.FindString("phase"));
    EXPECT_EQ(epoch, *control.FindString("epoch"));
  }
  auto* model = browser()->tab_strip_model();
  model->ActivateTabAt(model->GetIndexOfWebContents(user_pages[0].get()));
  model->ActivateTabAt(model->GetIndexOfWebContents(user_pages[1].get()));
  const int before_close = model->count();
  model->CloseWebContentsAt(model->GetIndexOfWebContents(user_pages[1].get()), TabCloseTypes::CLOSE_NONE);
  ASSERT_TRUE(base::test::RunUntil([&] { return model->count() == before_close - 1; }));
  model->ActivateTabAt(model->GetIndexOfWebContents(user_pages[2].get()));
  observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_EQ("observed", *observed.FindDict("action")->FindString("status"));
  clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  EXPECT_EQ(5, content::EvalJs(work, "clicks"));
  const auto view = Rpc("context/conversation-view", base::DictValue().Set("surfaceId", kSurface).Set("operation", "state"));
  EXPECT_EQ(kSession, *view.FindString("sessionId"));
  EXPECT_EQ(view_stamp_, *view.FindString("stamp"));
  Rpc("context/navigation-end", Owner(rid, binding));
  EXPECT_TRUE(runner->StoppedFor(kSession, rid));
  EXPECT_EQ(user_pages[2].get(), model->GetActiveWebContents());
  EXPECT_EQ(server_.GetURL("/user"), source_->GetLastCommittedURL());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OwnedActorCancelAllowsExplicitFreshObserveSameView) {
  const auto binding = Bind("actor-recover");
  ASSERT_TRUE(Open("actor-recover", binding, "/actor").FindString("createdTabId"));
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto page = Page("actor-recover", binding);
  const auto first = Act("actor-recover", binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(first.FindString("actorGeneration"));
  const auto old_runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(old_runner);
  auto payload = Owner("actor-recover", binding); payload.Merge(Target("action", page));
  payload.Set("query", base::DictValue().Set("operation", "observe"));
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("actor-cancel-observe", "context/workspace", payload, pending.GetCallback());
  ASSERT_FALSE(pending.IsReady());
  broker_->CancelRequest("actor-cancel-observe");
  ASSERT_TRUE(pending.Wait()); EXPECT_EQ("", pending.Get<1>());
  ASSERT_TRUE(pending.Get<0>().FindDict("action"));
  EXPECT_EQ("unknown", *pending.Get<0>().FindDict("action")->FindString("status"));
  ASSERT_TRUE(base::test::RunUntil([&] {return old_runner->idle();}));
  EXPECT_TRUE(old_runner->StoppedFor(kSession, "actor-recover"));
  const auto next = Act("actor-recover", binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(next.FindDict("action"));
  EXPECT_EQ("observed", *next.FindDict("action")->FindString("status"));
  EXPECT_NE(*first.FindString("actorGeneration"), *next.FindString("actorGeneration"));
  EXPECT_NE(old_runner, AssistantWorkspaceTestAccess::Runner(*broker_));
  EXPECT_TRUE(old_runner->StoppedFor(kSession, "actor-recover"));
  Rpc("context/navigation-end", Owner("actor-recover", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OwnedActorNavigationRetiresOldInputWithoutEndingView) {
  const auto binding = Bind("actor-navigation");
  ASSERT_TRUE(Open("actor-navigation", binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page("actor-navigation", binding);
  const auto first = Act("actor-navigation", binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(first.FindDict("action"));
  const auto old_runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(old_runner);
  auto nav = Target("navigate", page); nav.Set("url", server_.GetURL("/actor-next").spec());
  const auto moved = Work("actor-navigation", binding, std::move(nav));
  ASSERT_TRUE(moved.FindDict("navigation"));
  EXPECT_EQ("committed", *moved.FindDict("navigation")->FindString("status"));
  EXPECT_TRUE(old_runner->idle()); EXPECT_TRUE(old_runner->StoppedFor(kSession, "actor-navigation"));
  Act("actor-navigation", binding, page, base::DictValue().Set("operation", "observe"), "stale-document");
  const auto current = Page("actor-navigation", binding);
  const auto blocked = Act("actor-navigation", binding, current, base::DictValue().Set("operation", "click")
      .Set("ref", *first.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(first, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_TRUE(blocked.FindString("dispatch")); EXPECT_EQ("not-dispatched", *blocked.FindString("dispatch"));
  EXPECT_EQ("observation-required", *blocked.FindString("failureCode"));
  EXPECT_EQ(*current.FindString("documentId"), *blocked.FindString("documentId"));
  EXPECT_FALSE(blocked.contains("actorGeneration")); EXPECT_FALSE(blocked.contains("action"));
  EXPECT_EQ(0, content::EvalJs(work, "window.clicks"));
  const auto next = Act("actor-navigation", binding, current, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(next.FindDict("action"));
  EXPECT_EQ("observed", *next.FindDict("action")->FindString("status"));
  EXPECT_NE(*first.FindString("actorGeneration"), *next.FindString("actorGeneration"));
  EXPECT_EQ(server_.GetURL("/actor-next"), work->GetLastCommittedURL());
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  Rpc("context/navigation-end", Owner("actor-navigation", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OwnedActorWatchDoesNotOverwriteInFlightObservation) {
  const auto binding = Bind("actor-watch");
  ASSERT_TRUE(Open("actor-watch", binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page("actor-watch", binding);
  auto payload = Owner("actor-watch", binding); payload.Merge(Target("action", page));
  payload.Set("query", base::DictValue().Set("operation", "observe"));
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("actor-watch-observe", "context/workspace", payload, pending.GetCallback());
  ASSERT_FALSE(pending.IsReady());
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  const auto shown = Preview(Target("show", page));
  ASSERT_TRUE(shown.FindString("targetId"));
  EXPECT_EQ(*page.FindString("targetId"), *shown.FindString("targetId"));
  EXPECT_EQ(work, browser()->tab_strip_model()->GetActiveWebContents());
  ASSERT_TRUE(pending.Wait()); EXPECT_EQ("", pending.Get<1>());
  ASSERT_TRUE(pending.Get<0>().FindDict("action"));
  EXPECT_EQ("observed", *pending.Get<0>().FindDict("action")->FindString("status"));
  EXPECT_TRUE(runner->Owns(kSession, "actor-watch"));
  EXPECT_FALSE(runner->StoppedFor(kSession, "actor-watch"));
  EXPECT_EQ(runner, AssistantWorkspaceTestAccess::Runner(*broker_));
  const int button = Node(pending.Get<0>(), optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  ASSERT_GT(button, 0);
  const auto clicked = Act("actor-watch", binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *pending.Get<0>().FindDict("action")->FindString("ref")).Set("nodeId", button));
  ASSERT_TRUE(clicked.FindDict("action"));
  EXPECT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  EXPECT_EQ(1, content::EvalJs(work, "clicks"));
  Rpc("context/navigation-end", Owner("actor-watch", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OwnedActorRefusesForeignPageAndUnapprovedSubmission) {
  const auto binding = Bind("actor-boundaries");
  ASSERT_TRUE(Open("actor-boundaries", binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page("actor-boundaries", binding);
  auto wrong = page.Clone(); wrong.Set("targetStamp", "stale-stamp");
  Act("actor-boundaries", binding, wrong, base::DictValue().Set("operation", "observe"), "stale-document");
  Act("actor-boundaries", binding, page, base::DictValue().Set("operation", "approved-submit")
      .Set("callId", "invented").Set("challenge", "invented"), "protocol-error");
  const auto observed = Act("actor-boundaries", binding, page, base::DictValue().Set("operation", "observe"));
  const int submit = Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT);
  ASSERT_GT(submit, 0);
  const auto refused = Act("actor-boundaries", binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", submit));
  ASSERT_TRUE(refused.FindDict("action"));
  EXPECT_EQ("requires-user", *refused.FindDict("action")->FindString("status"));
  EXPECT_EQ(0, content::EvalJs(work, "submits"));
  AssistantTabData::GetOrCreateForWebContents(work)->SetBinding("foreign-chat");
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(base::test::RunUntil([&] {return runner->idle();}));
  Act("actor-boundaries", binding, page, base::DictValue().Set("operation", "observe"), "stale-document");
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  Rpc("context/navigation-end", Owner("actor-boundaries", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OwnedActorUserStopSealsViewAndCancelsPendingRead) {
  const auto binding = Bind("actor-user-stop");
  ASSERT_TRUE(Open("actor-user-stop", binding, "/actor").FindString("createdTabId"));
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto page = Page("actor-user-stop", binding);
  ASSERT_TRUE(Act("actor-user-stop", binding, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  auto read = Owner("actor-user-stop", binding); read.Merge(Target("read", page));
  read.Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("actor-stopped-read", "context/workspace", read, pending.GetCallback());
  ASSERT_FALSE(pending.IsReady());
  ASSERT_TRUE(broker_->InterruptActions(*browser()));
  EXPECT_TRUE(runner->UserStopRequested());
  // Even synchronous reentry before physical ACK cannot acquire a new Actor.
  Act("actor-user-stop", binding, page, base::DictValue().Set("operation", "observe"), "scope-mismatch");
  ASSERT_TRUE(pending.Wait()); EXPECT_EQ("canceled", pending.Get<1>());
  EXPECT_TRUE(pending.Get<0>().empty());
  const auto ended = Rpc("context/navigation-end", Owner("actor-user-stop", binding));
  EXPECT_EQ(true, ended.FindBool("ended"));
  EXPECT_TRUE(runner->idle());
  EXPECT_TRUE(runner->StoppedFor(kSession, "actor-user-stop"));
  const auto next = Bind("after-user-stop");
  ASSERT_TRUE(Act("after-user-stop", next, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
  Rpc("context/navigation-end", Owner("after-user-stop", next));
}

class AssistantWorkspaceSynchronousPauseBrowserTest : public AssistantWorkspaceBrowserTest {
 public:
  AssistantWorkspaceSynchronousPauseBrowserTest() {
    features_.InitAndEnableFeature(actor::kGlicPerformActionsReturnsBeforeStateChange);
  }
 private:
  base::test::ScopedFeatureList features_;
};
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceSynchronousPauseBrowserTest, ActorPauseDoesNotClaimUserTerminationOrAutoRecover) {
  VerifyPauseAttribution(true);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceSynchronousPauseBrowserTest, UserPauseSealsViewAfterSynchronousActCallback) {
  VerifyPauseAttribution(false);
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, InFlightHistoryCommitThenGetRetainsExactActor) {
  const std::string rid = "history-then-get";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  ASSERT_TRUE(content::ExecJs(work, R"JS(
    change.onclick = () => {
      history.pushState({}, '', '?intermediate=one');
      location.assign('/actor-next');
    };
  )JS", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto page = Page(rid, binding);
  const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  const auto* observed_status = observed.FindStringByDottedPath("action.status");
  ASSERT_TRUE(observed_status);
  ASSERT_EQ("observed", *observed_status);
  const auto* ref = observed.FindStringByDottedPath("action.ref");
  ASSERT_TRUE(ref);
  ASSERT_FALSE(ref->empty());
  const auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *ref)
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  const auto* action = clicked.FindDict("action");
  ASSERT_TRUE(action);
  const auto* status = action->FindString("status");
  ASSERT_TRUE(status);
  ASSERT_EQ("document-changed", *status);
  const auto* change_kind = action->FindString("changeKind");
  ASSERT_TRUE(change_kind);
  EXPECT_EQ("new-document", *change_kind);
  EXPECT_EQ(true, action->FindBool("inputStopped"));
  ASSERT_TRUE(content::WaitForLoadStop(work));
  EXPECT_EQ(server_.GetURL("/actor-next"), work->GetLastCommittedURL());
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  EXPECT_TRUE(runner->Owns(kSession, rid));
  const auto fresh = Act(rid, binding, Page(rid, binding), base::DictValue().Set("operation", "observe"));
  const auto* fresh_status = fresh.FindStringByDottedPath("action.status");
  ASSERT_TRUE(fresh_status);
  EXPECT_EQ("observed", *fresh_status);
  EXPECT_EQ(source_.get(), browser()->GetTabStripModel()->GetActiveWebContents());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, InFlightHistoryCommitCannotCarryActorAcrossOrigins) {
  net::EmbeddedTestServer other;
  other.RegisterRequestHandler(base::BindRepeating(
      [](const net::test_server::HttpRequest&) -> std::unique_ptr<net::test_server::HttpResponse> {
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        response->set_content_type("text/html"); response->set_content("<title>Other origin</title>Foreign document");
        return response;
      }));
  ASSERT_TRUE(other.Start());
  const std::string rid = "history-then-foreign";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  ASSERT_TRUE(content::ExecJs(work, content::JsReplace(R"JS(
    change.onclick = () => {history.pushState({}, '', '?intermediate=one'); location.assign($1);};
  )JS", other.GetURL("/foreign").spec()), content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto page = Page(rid, binding);
  const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  const auto* observed_status = observed.FindStringByDottedPath("action.status");
  ASSERT_TRUE(observed_status);
  ASSERT_EQ("observed", *observed_status);
  const auto* ref = observed.FindStringByDottedPath("action.ref");
  ASSERT_TRUE(ref);
  ASSERT_FALSE(ref->empty());
  const auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *ref)
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  const auto* click_status = clicked.FindStringByDottedPath("action.status");
  ASSERT_TRUE(click_status);
  EXPECT_EQ("unknown", *click_status);
  ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  EXPECT_TRUE(base::test::RunUntil([&] {return !runner->Owns(kSession, rid);}));
  EXPECT_EQ(source_.get(), browser()->GetTabStripModel()->GetActiveWebContents());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, StoppedSpaHandoffCanNavigateWithoutAnotherObservation) {
  const std::string rid = "stopped-spa-then-navigation";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  ASSERT_TRUE(content::ExecJs(work, R"JS(
    document.body.insertAdjacentHTML('afterbegin', '<h1>Workspace SPA navigation witness</h1>');
    change.onclick = () => {
      window.clicks++;
      history.pushState({}, '', '?view=detail');
    };
  )JS", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  auto page = Page(rid, binding);
  const auto original_stamp = *page.FindString("targetStamp");
  const auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  const auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_TRUE(clicked.FindDict("action"));
  ASSERT_EQ("document-changed", *clicked.FindDict("action")->FindString("status"));
  ASSERT_EQ("same-document", *clicked.FindDict("action")->FindString("changeKind"));
  ASSERT_EQ(true, clicked.FindDict("action")->FindBool("inputStopped"));
  ASSERT_EQ(1, content::EvalJs(work, "clicks"));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(runner->NavigationInputStopped());
  ASSERT_TRUE(runner->Owns(kSession, rid));
  RecordProperty("can_retire_stopped_navigation", runner->CanRetireForBrowserNavigation() ? "true" : "false");
  page = Page(rid, binding);
  ASSERT_NE(original_stamp, *page.FindString("targetStamp"));
  ASSERT_EQ(server_.GetURL("/actor?view=detail"), work->GetLastCommittedURL());
  auto read = Target("read", page);
  read.Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  const auto body = Work(rid, binding, std::move(read));
  ASSERT_TRUE(body.FindString("text"));
  EXPECT_NE(std::string::npos, body.FindString("text")->find("Workspace SPA navigation witness"));
  // Model already has a current page identity and an acknowledged stop. Do not
  // insert observe here: that would erase the state which caused the failure.
  auto navigate = Target("navigate", page);
  navigate.Set("url", work->GetLastCommittedURL().spec());
  const auto reloaded = Work(rid, binding, std::move(navigate));
  ASSERT_TRUE(reloaded.FindString("dispatch"));
  ASSERT_EQ("dispatched", *reloaded.FindString("dispatch"));
  ASSERT_TRUE(reloaded.FindDict("navigation"));
  ASSERT_EQ("committed", *reloaded.FindDict("navigation")->FindString("status"));
  ASSERT_TRUE(content::WaitForLoadStop(work));
  page = Page(rid, binding);
  const auto moved = Work(rid, binding, Target("navigate", page).Set("url", server_.GetURL("/another-page").spec()));
  ASSERT_TRUE(moved.FindDict("navigation"));
  ASSERT_EQ("committed", *moved.FindDict("navigation")->FindString("status"));
  ASSERT_TRUE(content::WaitForLoadStop(work));
  EXPECT_EQ(server_.GetURL("/another-page"), work->GetLastCommittedURL());
  EXPECT_EQ(source_.get(), browser()->GetTabStripModel()->GetActiveWebContents());
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, StoppedSpaAfterDoneKeepsNavigationTargetAndStopBoundaries) {
  const std::string rid = "done-spa-navigation-boundaries";
  const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/other-owned-page").FindString("createdTabId"));
  auto* other = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(other));
  auto other_page = Page(rid, binding);
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  auto page = Page(rid, binding, 1);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  auto observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  auto clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_TRUE(clicked.FindDict("action"));
  ASSERT_EQ("applied", *clicked.FindDict("action")->FindString("status"));
  Preview(Target("show", page));
  auto* tab = tabs::TabInterface::GetFromContents(work);
  auto* service = actor::ActorKeyedService::Get(browser()->GetProfile());
  auto* task = service->GetTaskFromTab(*tab); ASSERT_TRUE(task);
  const auto task_id = task->id();
  auto* ui = actor::ui::ActorUiTabControllerInterface::From(tab); ASSERT_TRUE(ui);
  ui->SetActorTaskPaused();
  ASSERT_TRUE(base::test::RunUntil([&] {
    return ui->GetAegisWorkspaceControlPhase() == actor::ui::AegisWorkspaceControl::Phase::kHuman;
  }));
  const auto human = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("human", *human.FindString("phase"));
  ASSERT_TRUE(task->IsUnderUserControl());
  Work(rid, binding, Target("navigate", page).Set("url", server_.GetURL("/must-not-load-human").spec()), "control-changed");
  ui->SetActorTaskResume();
  const auto assistant = Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_EQ("assistant", *assistant.FindString("phase"));
  ASSERT_TRUE(service->GetTaskFromTab(*tab));
  EXPECT_EQ(task_id, service->GetTaskFromTab(*tab)->id());
  ASSERT_NE(*human.FindString("epoch"), *assistant.FindString("epoch"));
  Work(rid, binding, Target("navigate", page).Set("controlEpoch", *human.FindString("epoch"))
      .Set("url", server_.GetURL("/must-not-load-old-epoch").spec()), "control-changed");
  ASSERT_TRUE(content::ExecJs(work, R"JS(
    change.onclick = () => {
      window.clicks++;
      history.pushState({}, '', '?view=after-done');
    };
  )JS", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  observed = Act(rid, binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  clicked = Act(rid, binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref"))
      .Set("nodeId", Node(observed, optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON)));
  ASSERT_TRUE(clicked.FindDict("action"));
  ASSERT_EQ("document-changed", *clicked.FindDict("action")->FindString("status"));
  ASSERT_EQ("same-document", *clicked.FindDict("action")->FindString("changeKind"));
  ASSERT_EQ(true, clicked.FindDict("action")->FindBool("inputStopped"));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(runner->NavigationInputStopped());
  const GURL handed_off = server_.GetURL("/actor?view=after-done");
  ASSERT_EQ(handed_off, work->GetLastCommittedURL());
  Work(rid, binding, Target("navigate", page).Set("url", server_.GetURL("/must-not-load-old-stamp").spec()), "stale-document");
  page = Page(rid, binding, 1);
  ASSERT_TRUE(runner->NavigationTarget(kSession));
  ASSERT_EQ(*page.FindString("targetId"), *runner->NavigationTarget(kSession));
  Work(rid, binding, Target("navigate", other_page).Set("url", server_.GetURL("/must-not-load-other-target").spec()), "unavailable");
  EXPECT_EQ(runner, AssistantWorkspaceTestAccess::Runner(*broker_));
  EXPECT_TRUE(runner->Owns(kSession, rid));
  EXPECT_TRUE(runner->NavigationInputStopped());
  EXPECT_EQ(handed_off, work->GetLastCommittedURL());
  EXPECT_EQ(server_.GetURL("/other-owned-page"), other->GetLastCommittedURL());
  const auto body = Work(rid, binding, Target("read", page)
      .Set("query", base::DictValue().Set("kind", "read").Set("offset", 0)));
  ASSERT_TRUE(body.FindString("text"));
  // No fresh observe after the SPA stop: browser navigation needs the exact
  // current target and stop ACK, not a new control-input observation.
  const GURL destination = server_.GetURL("/after-done-destination");
  const auto moved = Work(rid, binding, Target("navigate", page).Set("url", destination.spec()));
  ASSERT_TRUE(moved.FindDict("navigation"));
  ASSERT_EQ("committed", *moved.FindDict("navigation")->FindString("status"));
  ASSERT_TRUE(content::WaitForLoadStop(work));
  EXPECT_EQ(destination, work->GetLastCommittedURL());
  EXPECT_TRUE(runner->idle());
  EXPECT_TRUE(runner->StoppedFor(kSession, rid));
  EXPECT_EQ(work, browser()->GetTabStripModel()->GetActiveWebContents());
  EXPECT_EQ(server_.GetURL("/user"), source_->GetLastCommittedURL());
  EXPECT_EQ(true, Rpc("context/navigation-end", Owner(rid, binding)).FindBool("ended"));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, OwnedActorLinkNavigationRequiresFreshNativeObservation) {
  const auto binding = Bind("actor-link");
  ASSERT_TRUE(Open("actor-link", binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page("actor-link", binding);
  const auto observed = Act("actor-link", binding, page, base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindDict("action"));
  int link = 0;
  for (const auto& value : *observed.FindDict("action")->FindList("nodes"))
    if (value.GetDict().FindString("text") && *value.GetDict().FindString("text") == "Next document")
      link = value.GetDict().FindInt("node_id").value_or(0);
  ASSERT_GT(link, 0);
  const auto clicked = Act("actor-link", binding, page, base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindDict("action")->FindString("ref")).Set("nodeId", link));
  ASSERT_TRUE(clicked.FindDict("action"));
  EXPECT_EQ("document-changed", *clicked.FindDict("action")->FindString("status"));
  EXPECT_EQ(true, clicked.FindDict("action")->FindBool("inputStopped"));
  ASSERT_TRUE(content::WaitForLoadStop(work));
  EXPECT_EQ(server_.GetURL("/actor-next"), work->GetLastCommittedURL());
  Act("actor-link", binding, page, base::DictValue().Set("operation", "observe"), "stale-document");
  const auto next = Act("actor-link", binding, Page("actor-link", binding), base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(next.FindDict("action"));
  EXPECT_EQ("observed", *next.FindDict("action")->FindString("status"));
  EXPECT_NE(*observed.FindDict("action")->FindString("documentId"), *next.FindDict("action")->FindString("documentId"));
  EXPECT_NE(*observed.FindDict("action")->FindString("ref"), *next.FindDict("action")->FindString("ref"));
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ(false, content::EvalJs(work, "visibilityLog.includes('visible')"));
  Rpc("context/navigation-end", Owner("actor-link", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, HiddenCaptureNavigationKeepsNewDocumentHidden) {
  const auto binding = Bind("hidden-capture-navigation");
  ASSERT_TRUE(Open("hidden-capture-navigation", binding, "/actor").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  {
    auto capture = work->IncrementCapturerCount(gfx::Size(), /*stay_hidden=*/true,
        /*stay_awake=*/false, /*is_activity=*/false);
    ASSERT_TRUE(work->IsBeingCaptured());
    ASSERT_EQ(content::Visibility::HIDDEN, work->GetVisibility());
    const auto before = std::pair{work->GetRenderViewHost()->GetProcess()->GetID(),
        work->GetRenderViewHost()->GetRoutingID()};
    // Cross-site navigation requires a fresh RVH, exercising initialization
    // rather than merely a visibility update on the existing view.
    ASSERT_TRUE(content::NavigateToURL(work, server_.GetURL("localhost", "/actor-next")));
    const auto after = std::pair{work->GetRenderViewHost()->GetProcess()->GetID(),
        work->GetRenderViewHost()->GetRoutingID()};
    EXPECT_NE(before, after);
    RecordProperty("new_render_view", before != after);
    EXPECT_EQ(false, content::EvalJs(work, "visibilityLog.includes('visible')"));
    EXPECT_EQ("hidden", content::EvalJs(work, "document.visibilityState"));
    EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
    EXPECT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
  }
  EXPECT_FALSE(work->IsBeingCaptured());
  Rpc("context/navigation-end", Owner("hidden-capture-navigation", binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, HiddenPreviewReadsFreshPixelsAfterTurnEnd) {
  const auto binding = Bind("preview-turn");
  ASSERT_TRUE(Open("preview-turn", binding, "/preview").FindString("createdTabId"));
  auto* page = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(page));
  ASSERT_TRUE(page->GetRenderWidgetHostView());
  const auto initial_view = page->GetRenderWidgetHostView()->GetViewBounds();
  RecordProperty("initial_preview_width", initial_view.width());
  RecordProperty("initial_preview_height", initial_view.height());
  EXPECT_FALSE(initial_view.IsEmpty());
  EXPECT_EQ(source_->GetContainerBounds().size(), initial_view.size());
  Rpc("context/navigation-end", Owner("preview-turn", binding));
  const auto listing = Preview(base::DictValue().Set("operation", "list"));
  ASSERT_EQ(1u, listing.FindList("pages")->size());
  const auto target = listing.FindList("pages")->front().GetDict().Clone();
  const auto color = [&](const char* css) -> SkColor {
    EXPECT_TRUE(content::ExecJs(page, content::JsReplace(
        "document.documentElement.style.background=$1; document.body.style.background=$1", css)));
    const auto result = Preview(Target("capture", target));
    const auto* data = result.FindString("data");
    if (!data) {ADD_FAILURE() << "No Native pixels"; return SK_ColorTRANSPARENT;}
    std::string bytes;
    EXPECT_TRUE(base::Base64Decode(*data, &bytes));
    const auto bitmap = gfx::JPEGCodec::Decode(base::as_byte_span(bytes));
    if (bitmap.drawsNothing()) {ADD_FAILURE() << "Invalid Native JPEG"; return SK_ColorTRANSPARENT;}
    EXPECT_EQ(bitmap.width(), result.FindInt("width"));
    EXPECT_EQ(bitmap.height(), result.FindInt("height"));
    EXPECT_LE(std::max(bitmap.width(), bitmap.height()), 512);
    EXPECT_FALSE(page->IsBeingCaptured());
    return bitmap.getColor(bitmap.width() / 2, bitmap.height() / 2);
  };
  const auto red = color("#ff0000");
  EXPECT_GT(SkColorGetR(red), 220u); EXPECT_LT(SkColorGetB(red), 25u);
  const auto blue = color("#0000ff");
  EXPECT_GT(SkColorGetB(blue), 220u); EXPECT_LT(SkColorGetR(blue), 25u);
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ(content::Visibility::HIDDEN, page->GetVisibility());
  EXPECT_EQ(false, content::EvalJs(page, "visibilityLog.includes('visible')"));
  EXPECT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
  EXPECT_TRUE(AssistantTabData::FromWebContents(page)->shared().empty());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, PreviewClickSelectsExactTabEvenWithSameURL) {
  const auto binding = Bind("preview-same-url");
  const auto first = Open("preview-same-url", binding, "/same-url");
  ASSERT_TRUE(first.FindString("createdTabId"));
  auto* first_contents = LastPage();
  const auto second = Open("preview-same-url", binding, "/same-url");
  ASSERT_TRUE(second.FindString("createdTabId"));
  auto* second_contents = LastPage(); ASSERT_NE(first_contents, second_contents);
  Rpc("context/navigation-end", Owner("preview-same-url", binding));
  const auto shown_first = Preview(Target("show", first));
  EXPECT_EQ(*first.FindString("targetId"), *shown_first.FindString("targetId"));
  EXPECT_EQ(first_contents, browser()->tab_strip_model()->GetActiveWebContents());
  const auto shown_second = Preview(Target("show", second));
  EXPECT_EQ(*second.FindString("targetId"), *shown_second.FindString("targetId"));
  EXPECT_EQ(second_contents, browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ(server_.GetURL("/user"), source_->GetLastCommittedURL());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, ViewAndRpcCancellationReleaseHiddenPreviewImmediately) {
  const auto binding = Bind("preview-cancel");
  const auto opened = Open("preview-cancel", binding, "/cancel");
  ASSERT_TRUE(opened.FindString("createdTabId"));
  auto* page = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(page));
  auto query = PreviewQuery(Target("capture", opened));
  base::test::TestFuture<base::DictValue, std::string> canceled;
  broker_->HandleRequest("preview-cancel-rpc", "context/workspace-preview", query, canceled.GetCallback());
  EXPECT_TRUE(page->IsBeingCaptured());
  broker_->CancelRequest("preview-cancel-rpc");
  EXPECT_FALSE(page->IsBeingCaptured());
  ASSERT_TRUE(canceled.Wait()); EXPECT_EQ("canceled", canceled.Get<1>()); EXPECT_TRUE(canceled.Get<0>().empty());
  base::test::TestFuture<base::DictValue, std::string> hidden;
  broker_->HandleRequest("preview-hide-rpc", "context/workspace-preview", query, hidden.GetCallback());
  EXPECT_TRUE(page->IsBeingCaptured());
  broker_->SetSurfaceVisible(kSurface, false);
  EXPECT_FALSE(page->IsBeingCaptured());
  ASSERT_TRUE(hidden.Wait()); EXPECT_EQ("stale-document", hidden.Get<1>()); EXPECT_TRUE(hidden.Get<0>().empty());
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, MetadataRevocationCancelsPreviewAndMixedUserPageIsDenied) {
  const auto binding = Bind("preview-revoke");
  const auto opened = Open("preview-revoke", binding, "/revoke");
  ASSERT_TRUE(opened.FindString("createdTabId"));
  auto* page = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(page));
  auto query = PreviewQuery(Target("capture", opened));
  base::test::TestFuture<base::DictValue, std::string> result;
  broker_->HandleRequest("preview-revoke-rpc", "context/workspace-preview", query, result.GetCallback());
  EXPECT_TRUE(page->IsBeingCaptured());
  AssistantTabData::GetOrCreateForWebContents(page)->SetBinding("other-chat");
  EXPECT_FALSE(page->IsBeingCaptured());
  ASSERT_TRUE(result.Wait()); EXPECT_EQ("stale-document", result.Get<1>()); EXPECT_TRUE(result.Get<0>().empty());
  auto* strip = browser()->tab_strip_model();
  const auto group = tabs::TabInterface::GetFromContents(page)->GetGroup(); ASSERT_TRUE(group);
  strip->AddToExistingGroup({strip->GetIndexOfWebContents(source_.get())}, *group);
  const auto catalog = Rpc("context/catalog", base::DictValue());
  const auto* rows = catalog.FindList("tabs"); ASSERT_TRUE(rows);
  bool denied_user_page = false;
  for (const auto& row : *rows) if (*row.GetDict().FindString("url") == server_.GetURL("/user").spec()) {
    Preview(base::DictValue().Set("operation", "capture").Set("targetId", *row.GetDict().FindString("tabId"))
        .Set("targetStamp", *row.GetDict().FindString("navigationStamp")), "stale-document");
    denied_user_page = true;
  }
  EXPECT_TRUE(denied_user_page);
  EXPECT_FALSE(source_->IsBeingCaptured());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, RendererStallHasBoundedPreviewAndCanRecover) {
  const auto binding = Bind("preview-stall");
  const auto opened = Open("preview-stall", binding, "/stall");
  ASSERT_TRUE(opened.FindString("createdTabId"));
  auto* page = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(page));
  content::DOMMessageQueue messages(page);
  content::ExecuteScriptAsync(page,
      "domAutomationController.send('blocking'); const end=performance.now()+5500;"
      "while(performance.now()<end) {} window.previewStallFinished=true;");
  std::string message; ASSERT_TRUE(messages.WaitForMessage(&message));
  ASSERT_EQ("\"blocking\"", message);
  base::ElapsedTimer elapsed;
  const auto result = Preview(Target("capture", opened), "timeout");
  EXPECT_TRUE(result.empty());
  EXPECT_LT(elapsed.Elapsed(), base::Seconds(5));
  EXPECT_FALSE(page->IsBeingCaptured());
  EXPECT_EQ(true, content::EvalJs(page, "window.previewStallFinished"));
  const auto recovered = Preview(Target("capture", opened));
  ASSERT_TRUE(recovered.FindString("data"));
  EXPECT_FALSE(page->IsBeingCaptured());
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ(content::Visibility::HIDDEN, page->GetVisibility());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, HiddenOpenReadNavigateAndExplicitShow) {
  const auto binding = Bind("read-turn");
  const auto original = source_->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  const auto opened = Open("read-turn", binding, "/first");
  ASSERT_TRUE(opened.FindString("createdTabId"));
  ASSERT_TRUE(opened.FindDict("navigation"));
  EXPECT_EQ("committed", *opened.FindDict("navigation")->FindString("status"));
  EXPECT_EQ("background", *opened.FindDict("presentation")->FindString("status"));
  auto* page = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(page));
  EXPECT_NE(source_.get(), page);
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ(content::Visibility::HIDDEN, page->GetVisibility());
  const auto* metadata = AssistantTabData::FromWebContents(page);
  ASSERT_TRUE(metadata);
  EXPECT_EQ(kSession, metadata->workspace_owner());
  EXPECT_TRUE(metadata->shared().empty());
  EXPECT_TRUE(metadata->creation().source_tab_id.empty());
  const auto group = tabs::TabInterface::GetFromContents(page)->GetGroup();
  ASSERT_TRUE(group);
  EXPECT_FALSE(tabs::TabInterface::GetFromContents(source_.get())->GetGroup());
  auto listing = List("read-turn", binding);
  ASSERT_EQ(1u, listing.FindList("pages")->size());
  const auto first = listing.FindList("pages")->front().GetDict().Clone();
  auto read = Target("read", first); read.Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  const auto text = Work("read-turn", binding, std::move(read));
  ASSERT_TRUE(text.FindString("text"));
  EXPECT_NE(std::string::npos, text.FindString("text")->find("Workspace real hidden content"));
  EXPECT_NE(std::string::npos, text.FindString("text")->find("/first"));
  EXPECT_EQ(std::string::npos, text.FindString("text")->find("private-control-value"));
  EXPECT_EQ("hidden", content::EvalJs(page, "document.visibilityState"));
  EXPECT_EQ(false, content::EvalJs(page, "visibilityLog.includes('visible')"));
  EXPECT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
  auto navigate = Target("navigate", first); navigate.Set("url", server_.GetURL("/second").spec());
  const auto moved = Work("read-turn", binding, std::move(navigate));
  EXPECT_EQ("committed", *moved.FindDict("navigation")->FindString("status"));
  ASSERT_TRUE(content::WaitForLoadStop(page));
  auto stale = Target("read", first); stale.Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  Work("read-turn", binding, std::move(stale), "stale-document");
  listing = List("read-turn", binding);
  ASSERT_EQ(1u, listing.FindList("pages")->size());
  auto show = Target("show", listing.FindList("pages")->front().GetDict());
  show.Set("expectedSelectionStamp", *listing.FindString("selectionStamp"));
  const auto shown = Work("read-turn", binding, std::move(show));
  EXPECT_EQ("shown", *shown.FindDict("presentation")->FindString("status"));
  EXPECT_EQ(page, browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ(original.AsRenderFrameHostIfValid(), source_->GetPrimaryMainFrame());
  EXPECT_EQ(server_.GetURL("/user"), source_->GetLastCommittedURL());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, SameConversationGroupsNewPagesWithoutTakingUserFocus) {
  auto* strip = browser()->tab_strip_model();
  const auto original_document = source_->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  const auto binding = Bind("group-turn");
  const int initial_count = strip->count();
  const auto first_open = Open("group-turn", binding, "/group-first");
  ASSERT_TRUE(first_open.FindString("createdTabId"));
  ASSERT_EQ("committed", *first_open.FindDict("navigation")->FindString("status"));
  ASSERT_EQ(initial_count + 1, strip->count());
  auto first = LastPage()->GetWeakPtr();
  const auto first_group = tabs::TabInterface::GetFromContents(first.get())->GetGroup();
  ASSERT_TRUE(first_group);
  const auto second_open = Open("group-turn", binding, "/group-second");
  ASSERT_TRUE(second_open.FindString("createdTabId"));
  ASSERT_EQ("committed", *second_open.FindDict("navigation")->FindString("status"));
  ASSERT_NE(*first_open.FindString("createdTabId"), *second_open.FindString("createdTabId"));
  ASSERT_EQ(initial_count + 2, strip->count());
  auto* second = LastPage();
  ASSERT_NE(first.get(), second);
  EXPECT_EQ(first_group, tabs::TabInterface::GetFromContents(second)->GetGroup());
  EXPECT_EQ(source_.get(), strip->GetActiveWebContents());
  EXPECT_EQ(original_document.AsRenderFrameHostIfValid(), source_->GetPrimaryMainFrame());
  EXPECT_FALSE(strip->IsTabPinned(strip->GetIndexOfWebContents(source_.get())));
  EXPECT_FALSE(tabs::TabInterface::GetFromContents(source_.get())->GetGroup());
  EXPECT_EQ(content::Visibility::HIDDEN, first->GetVisibility());
  EXPECT_EQ(content::Visibility::HIDDEN, second->GetVisibility());
  EXPECT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, DifferentConversationsDoNotAdoptEachOthersGroup) {
  const auto first_binding = Bind("first-group-turn");
  const auto first_open = Open("first-group-turn", first_binding, "/first-chat");
  ASSERT_TRUE(first_open.FindString("createdTabId"));
  ASSERT_EQ("committed", *first_open.FindDict("navigation")->FindString("status"));
  const auto first_group = tabs::TabInterface::GetFromContents(LastPage())->GetGroup();
  ASSERT_TRUE(first_group);
  const auto before = Rpc("context/conversation-view", base::DictValue()
      .Set("surfaceId", kSurface).Set("operation", "state"));
  Rpc("context/conversation-view", base::DictValue().Set("surfaceId", kSurface)
      .Set("operation", "select").Set("sessionId", "other-workspace")
      .Set("expectedStamp", view_stamp_), "busy");
  EXPECT_EQ(before, Rpc("context/conversation-view", base::DictValue()
      .Set("surfaceId", kSurface).Set("operation", "state")));
  EXPECT_EQ(true, Rpc("context/navigation-end", Owner("first-group-turn", first_binding))
      .FindBool("ended"));
  auto selected = Rpc("context/conversation-view", base::DictValue().Set("surfaceId", kSurface)
      .Set("operation", "select").Set("sessionId", "other-workspace")
      .Set("expectedStamp", view_stamp_));
  ASSERT_TRUE(selected.FindString("stamp"));
  const auto binding = Rpc("context/navigation-bind", base::DictValue().Set("surfaceId", kSurface)
      .Set("sessionId", "other-workspace").Set("requestId", "other-group-turn")
      .Set("purpose", "conversation-view").Set("viewStamp", *selected.FindString("stamp")));
  ASSERT_TRUE(binding.FindString("token"));
  const auto opened = Rpc("context/workspace", base::DictValue().Set("surfaceId", kSurface)
      .Set("sessionId", "other-workspace").Set("requestId", "other-group-turn")
      .Set("token", *binding.FindString("token")).Set("operation", "open")
      .Set("url", server_.GetURL("/other-chat").spec()));
  ASSERT_TRUE(opened.FindDict("navigation"));
  ASSERT_TRUE(opened.FindDict("navigation")->FindString("status"));
  ASSERT_EQ("committed", *opened.FindDict("navigation")->FindString("status"));
  const auto second_group = tabs::TabInterface::GetFromContents(LastPage())->GetGroup();
  ASSERT_TRUE(second_group);
  EXPECT_NE(first_group, second_group);
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, UserReusedGroupDoesNotPullOldWorkPagesBack) {
  const auto binding = Bind("manual-group-turn");
  const auto first_open = Open("manual-group-turn", binding, "/old-work");
  ASSERT_TRUE(first_open.FindString("createdTabId"));
  ASSERT_EQ("committed", *first_open.FindDict("navigation")->FindString("status"));
  auto first = LastPage()->GetWeakPtr();
  auto* strip = browser()->tab_strip_model();
  const auto old_group = tabs::TabInterface::GetFromContents(first.get())->GetGroup();
  ASSERT_TRUE(old_group);
  // The user adds a private page, then moves the only work page out. The old
  // group still exists, but no longer represents this conversation's work.
  strip->AddToExistingGroup({strip->GetIndexOfWebContents(source_.get())}, *old_group);
  strip->RemoveFromGroup({strip->GetIndexOfWebContents(first.get())});
  ASSERT_TRUE(strip->group_model()->ContainsTabGroup(*old_group));
  ASSERT_FALSE(tabs::TabInterface::GetFromContents(first.get())->GetGroup());
  const auto next_open = Open("manual-group-turn", binding, "/new-work");
  ASSERT_TRUE(next_open.FindString("createdTabId"));
  ASSERT_EQ("committed", *next_open.FindDict("navigation")->FindString("status"));
  ASSERT_NE(first.get(), LastPage());
  const auto new_group = tabs::TabInterface::GetFromContents(LastPage())->GetGroup();
  ASSERT_TRUE(new_group);
  EXPECT_NE(old_group, new_group);
  EXPECT_FALSE(tabs::TabInterface::GetFromContents(first.get())->GetGroup());
  EXPECT_EQ(old_group, tabs::TabInterface::GetFromContents(source_.get())->GetGroup());
  EXPECT_TRUE(AssistantTabData::FromWebContents(source_.get())->workspace_owner().empty());
  EXPECT_EQ(source_.get(), strip->GetActiveWebContents());
  // Dissolving an assistant group is distinct from leaving a user page in it.
  // The next real insertion gets a new native group; old pages stay ungrouped.
  auto previous = LastPage()->GetWeakPtr();
  strip->RemoveFromGroup({strip->GetIndexOfWebContents(previous.get())});
  ASSERT_FALSE(strip->group_model()->ContainsTabGroup(*new_group));
  const auto replacement_open = Open("manual-group-turn", binding, "/after-group-dissolved");
  ASSERT_TRUE(replacement_open.FindString("createdTabId"));
  ASSERT_EQ("committed", *replacement_open.FindDict("navigation")->FindString("status"));
  ASSERT_NE(previous.get(), LastPage());
  const auto replacement = tabs::TabInterface::GetFromContents(LastPage())->GetGroup();
  ASSERT_TRUE(replacement);
  EXPECT_NE(new_group, replacement);
  EXPECT_FALSE(tabs::TabInterface::GetFromContents(previous.get())->GetGroup());
  EXPECT_EQ(old_group, tabs::TabInterface::GetFromContents(source_.get())->GetGroup());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, EndInsideGroupNotificationPreventsNavigation) {
  const auto binding = Bind("group-ending-turn");
  OnWorkspaceInsert observer;
  base::test::TestFuture<base::DictValue, std::string> end;
  bool grouped = false;
  observer.group_added = base::BindLambdaForTesting([&] {
    grouped = true;
    broker_->HandleRequest("group-end", "context/navigation-end", Owner("group-ending-turn", binding), end.GetCallback());
    EXPECT_FALSE(end.IsReady());
  });
  browser()->tab_strip_model()->AddObserver(&observer);
  const auto opened = Open("group-ending-turn", binding, "/must-not-load-after-group-end");
  browser()->tab_strip_model()->RemoveObserver(&observer);
  ASSERT_TRUE(grouped);
  EXPECT_EQ("unknown", *opened.FindDict("navigation")->FindString("status"));
  ASSERT_TRUE(end.Wait());
  EXPECT_EQ("", end.Get<1>());
  auto* page = LastPage();
  EXPECT_TRUE(page->GetController().IsInitialBlankNavigation());
  EXPECT_FALSE(page->GetController().GetPendingEntry());
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, EndCancelsPendingReadAndNextTurnCanReadOwnedPage) {
  const auto binding = Bind("pending-turn");
  Open("pending-turn", binding, "/pending-read");
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto listing = List("pending-turn", binding);
  ASSERT_EQ(1u, listing.FindList("pages")->size());
  const auto page = listing.FindList("pages")->front().GetDict().Clone();
  auto args = Target("read", page); args.Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  auto payload = Owner("pending-turn", binding); payload.Merge(std::move(args));
  base::test::TestFuture<base::DictValue, std::string> read;
  broker_->HandleRequest("pending-read", "context/workspace", payload, read.GetCallback());
  ASSERT_FALSE(read.IsReady());
  const auto ended = Rpc("context/navigation-end", Owner("pending-turn", binding));
  EXPECT_EQ(true, ended.FindBool("ended"));
  ASSERT_TRUE(read.IsReady());
  EXPECT_EQ("canceled", read.Get<1>());
  EXPECT_TRUE(read.Get<0>().empty());
  const auto next = Bind("next-turn");
  auto query = Target("read", page); query.Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  const auto text = Work("next-turn", next, std::move(query));
  ASSERT_TRUE(text.FindString("text"));
  EXPECT_NE(std::string::npos, text.FindString("text")->find("/pending-read"));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, CancelOperationKeepsRequestAndAllowsNextOpen) {
  const auto binding = Bind("cancel-turn");
  auto payload = Owner("cancel-turn", binding); payload.Set("operation", "open");
  payload.Set("url", server_.GetURL("/canceled-load").spec());
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("cancel-open", "context/workspace", payload, pending.GetCallback());
  broker_->CancelRequest("cancel-open");
  ASSERT_TRUE(pending.Wait());
  EXPECT_EQ("", pending.Get<1>());
  EXPECT_EQ("unknown", *pending.Get<0>().FindDict("navigation")->FindString("status"));
  const auto next = Open("cancel-turn", binding, "/after-cancel");
  ASSERT_TRUE(next.FindDict("navigation"));
  EXPECT_EQ("committed", *next.FindDict("navigation")->FindString("status"));
  EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, EndingCreationStillBlocksAnotherMutationUntilUnwound) {
  const auto binding = Bind("creating-turn");
  const auto next = Bind("nested-turn");
  OnWorkspaceInsert observer;
  base::test::TestFuture<base::DictValue, std::string> end;
  bool inserted = false;
  observer.callback = base::BindLambdaForTesting([&] {
    inserted = true;
    broker_->HandleRequest("nested-end", "context/navigation-end", Owner("creating-turn", binding), end.GetCallback());
    EXPECT_FALSE(end.IsReady());
    Work("nested-turn", next, base::DictValue().Set("operation", "open")
        .Set("url", server_.GetURL("/must-not-open").spec()), "unavailable");
    EXPECT_EQ(2, browser()->tab_strip_model()->count());
  });
  browser()->tab_strip_model()->AddObserver(&observer);
  const auto result = Open("creating-turn", binding, "/ended-in-insertion");
  browser()->tab_strip_model()->RemoveObserver(&observer);
  EXPECT_TRUE(inserted);
  EXPECT_EQ("unknown", *result.FindDict("navigation")->FindString("status"));
  ASSERT_TRUE(end.Wait());
  EXPECT_EQ("", end.Get<1>());
  EXPECT_EQ(true, end.Get<0>().FindBool("ended"));
  const auto opened = Open("nested-turn", next, "/after-unwind");
  EXPECT_EQ("committed", *opened.FindDict("navigation")->FindString("status"));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, CreationObserverCannotNavigateThenBeClaimedAsPristine) {
  OnWorkspaceInsert observer;
  bool changed = false;
  observer.callback = base::BindLambdaForTesting([&] {
    changed = true;
    ASSERT_TRUE(content::NavigateToURL(LastPage(), server_.GetURL("/observer-page")));
  });
  browser()->tab_strip_model()->AddObserver(&observer);
  const auto binding = Bind("changed-creation");
  const auto result = Open("changed-creation", binding, "/must-not-overwrite");
  browser()->tab_strip_model()->RemoveObserver(&observer);
  EXPECT_TRUE(changed);
  EXPECT_EQ("unknown", *result.FindDict("navigation")->FindString("status"));
  EXPECT_EQ(server_.GetURL("/observer-page"), LastPage()->GetLastCommittedURL());
  const auto* data = AssistantTabData::FromWebContents(LastPage());
  ASSERT_TRUE(data);
  EXPECT_TRUE(data->workspace_owner().empty());
  EXPECT_EQ(0u, List("changed-creation", binding).FindList("pages")->size());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, ShowCannotReportAnOwnerChangedInsideActivation) {
  const auto binding = Bind("show-turn");
  Open("show-turn", binding, "/show-target");
  auto* page = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(page));
  const auto listing = List("show-turn", binding);
  ASSERT_EQ(1u, listing.FindList("pages")->size());
  auto show = Target("show", listing.FindList("pages")->front().GetDict());
  show.Set("expectedSelectionStamp", *listing.FindString("selectionStamp"));
  OnWorkspaceInsert observer;
  bool changed = false;
  observer.activated = base::BindLambdaForTesting([&] {
    changed = true;
    AssistantTabData::GetOrCreateForWebContents(page)->SetBinding("different-chat");
  });
  browser()->tab_strip_model()->AddObserver(&observer);
  const auto result = Work("show-turn", binding, std::move(show));
  browser()->tab_strip_model()->RemoveObserver(&observer);
  EXPECT_TRUE(changed);
  EXPECT_EQ(page, browser()->tab_strip_model()->GetActiveWebContents());
  ASSERT_TRUE(result.FindDict("presentation"));
  EXPECT_NE("shown", *result.FindDict("presentation")->FindString("status"));
  EXPECT_FALSE(result.FindString("targetId"));
  EXPECT_EQ(0u, List("show-turn", binding).FindList("pages")->size());
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest, UserLinkShowsOnlyAnOwnedPageAndHoldsThePhysicalGate) {
  const auto binding = Bind("ui-link-turn");
  Open("ui-link-turn", binding, "/ui-link-target");
  auto* page = LastPage();
  ASSERT_TRUE(content::WaitForLoadStop(page));
  Rpc("context/navigation-end", Owner("ui-link-turn", binding));
  const auto next = Bind("ui-next-turn");
  auto link = base::DictValue().Set("surfaceId", kSurface).Set("sessionId", kSession)
      .Set("viewStamp", view_stamp_).Set("url", server_.GetURL("/user").spec());
  const auto user_link = Rpc("context/open-link", link.Clone());
  ASSERT_TRUE(user_link.FindString("tabId"));
  auto* user_page = browser()->tab_strip_model()->GetActiveWebContents();
  ASSERT_NE(source_.get(), user_page); ASSERT_NE(page, user_page);
  ASSERT_TRUE(content::WaitForLoadStop(user_page));
  EXPECT_EQ(server_.GetURL("/user"), user_page->GetLastCommittedURL());
  EXPECT_EQ("user-link", AssistantTabData::FromWebContents(user_page)->creation().kind);
  EXPECT_TRUE(AssistantTabData::FromWebContents(user_page)->shared().empty());
  link.Set("url", server_.GetURL("/ui-link-target").spec());
  auto wrong = link.Clone(); wrong.Set("viewStamp", "wrong-stamp");
  Rpc("context/open-link", std::move(wrong), "scope-mismatch");
  OnWorkspaceInsert observer;
  bool blocked = false;
  observer.activated = base::BindLambdaForTesting([&] {
    blocked = true;
    Work("ui-next-turn", next, base::DictValue().Set("operation", "open")
        .Set("url", server_.GetURL("/must-not-open").spec()), "unavailable");
  });
  browser()->tab_strip_model()->AddObserver(&observer);
  const auto shown = Rpc("context/open-link", std::move(link));
  browser()->tab_strip_model()->RemoveObserver(&observer);
  EXPECT_TRUE(blocked);
  EXPECT_TRUE(shown.FindString("tabId"));
  EXPECT_EQ(page, browser()->tab_strip_model()->GetActiveWebContents());
  EXPECT_EQ(3, browser()->tab_strip_model()->count());
  EXPECT_EQ(1u, List("ui-next-turn", next).FindList("pages")->size());
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       AddingUnrelatedSharedPageDoesNotStopPrivateWorkspaceActor) {
  chrome::AddTabAt(browser(), server_.GetURL("/unrelated-material"), -1, false);
  auto* extra = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(extra));
  const auto catalog = Rpc("context/catalog", {});
  const std::string source_id = *catalog.FindString("activeTabId");
  std::string extra_id;
  for (const auto& value : *catalog.FindList("tabs")) if (*value.GetDict().FindString("url") == server_.GetURL("/unrelated-material").spec())
    extra_id = *value.GetDict().FindString("tabId");
  ASSERT_TRUE(PinMaterials(catalog, {source_id}).FindInt("revision")); ASSERT_FALSE(extra_id.empty());
  const std::string rid = "private-actor-sharing-addition";
  const auto binding = Bind(rid);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto page = Page(rid, binding);
  ASSERT_TRUE(Act(rid, binding, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(runner->Owns(kSession, rid));
  ASSERT_TRUE(runner->CanKeepObservedTab());
  ASSERT_TRUE(PinMaterials(catalog, {source_id, extra_id}).FindInt("revision"));
  ASSERT_TRUE(runner->CanKeepObservedTab()) << "adding a different material must not begin stopping the private task";
  ASSERT_TRUE(runner->Owns(kSession, rid)) << "adding a different material must not stop an intact private task";
  EXPECT_TRUE(Act(rid, binding, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
  // Reading membership cannot enlarge the task's independent input ownership.
  base::DictValue unrelated;
  for (const auto& value : *catalog.FindList("tabs")) if (*value.GetDict().FindString("tabId") == extra_id) {
    unrelated.Set("targetId", extra_id);
    unrelated.Set("targetStamp", *value.GetDict().FindString("navigationStamp"));
  }
  ASSERT_TRUE(unrelated.FindString("targetStamp"));
  Act(rid, binding, unrelated, base::DictValue().Set("operation", "observe"), "stale-document");
  EXPECT_TRUE(runner->Owns(kSession, rid));
  // This narrow case does not change the existing revocation boundary.
  ASSERT_TRUE(PinMaterials(catalog, {source_id}).FindInt("revision"));
  EXPECT_TRUE(base::test::RunUntil([&] {return runner->idle();}));
  EXPECT_FALSE(runner->Owns(kSession, rid));
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       MaterialGrowthStillRetiresSourceBoundPhysicalControl) {
  chrome::AddTabAt(browser(), server_.GetURL("/other-source-material"), -1, false);
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  AssistantTabData::FromWebContents(source_.get())->SetBinding(kSession);
  const auto catalog = Rpc("context/catalog", {});
  const std::string source_id = *catalog.FindString("activeTabId");
  std::vector<std::string> all;
  for (const auto& value : *catalog.FindList("tabs")) all.push_back(*value.GetDict().FindString("tabId"));
  ASSERT_EQ(2u, all.size());
  const auto grant = PinMaterials(catalog, {source_id}); ASSERT_TRUE(grant.FindInt("revision"));
  const std::string rid = "source-bound-sharing-addition";
  const auto permission = Rpc("context/action-permission", base::DictValue()
      .Set("surfaceId", kSurface).Set("sessionId", kSession).Set("operation", "grant")
      .Set("requestId", rid).Set("revision", 0).Set("readRevision", *grant.FindInt("revision")).Set("scope", "task"));
  ASSERT_EQ(true, permission.FindBool("allowed"));
  ASSERT_EQ(true, Rpc("context/action-begin", base::DictValue().Set("sessionId", kSession)
      .Set("requestId", rid).Set("revision", *grant.FindInt("revision"))
      .Set("permissionRevision", *permission.FindInt("revision"))).FindBool("accepted"));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(runner->Owns(kSession, rid));
  ASSERT_TRUE(PinMaterials(catalog, all).FindInt("revision"));
  EXPECT_TRUE(base::test::RunUntil([&] {return runner->idle();}));
  EXPECT_FALSE(runner->Owns(kSession, rid));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       GrowthWithOldDocumentRenewalStillRetiresPrivateControl) {
  chrome::AddTabAt(browser(), server_.GetURL("/extra-renewal-material"), -1, false);
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto before = Rpc("context/catalog", {});
  const std::string source_id = *before.FindString("activeTabId");
  std::vector<std::string> selected;
  for (const auto& value : *before.FindList("tabs")) selected.push_back(*value.GetDict().FindString("tabId"));
  ASSERT_TRUE(PinMaterials(before, {source_id}).FindInt("revision"));
  const std::string rid = "growth-with-old-document-renewal";
  const auto binding = Bind(rid);
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  ASSERT_TRUE(Open(rid, binding, "/actor").FindString("createdTabId"));
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto page = Page(rid, binding);
  ASSERT_TRUE(Act(rid, binding, page, base::DictValue().Set("operation", "observe")).FindDict("action"));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(runner->CanKeepObservedTab());
  // The user changes the original material; the private actor targets another page.
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server_.GetURL("/user-new-document")));
  ASSERT_TRUE(runner->Owns(kSession, rid));
  const auto current = Rpc("context/catalog", {});
  ASSERT_TRUE(PinMaterials(current, selected).FindInt("revision"));
  EXPECT_TRUE(base::test::RunUntil([&] {return runner->idle();}));
  EXPECT_FALSE(runner->Owns(kSession, rid));
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       MaterialGrowthDoesNotUsePrivateExceptionForBorrowedUserPage) {
  chrome::AddTabAt(browser(), server_.GetURL("/borrowed-extra-material"), -1, false);
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto catalog = Rpc("context/catalog", {});
  const std::string source_id = *catalog.FindString("activeTabId");
  std::vector<std::string> all;
  for (const auto& value : *catalog.FindList("tabs")) all.push_back(*value.GetDict().FindString("tabId"));
  ASSERT_TRUE(PinMaterials(catalog, {source_id}).FindInt("revision"));
  const std::string rid = "borrowed-sharing-addition";
  const auto binding = BindCurrent(rid, CurrentSelector());
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  const auto adopted = Work(rid, binding, base::DictValue().Set("operation", "adopt_current"));
  ASSERT_TRUE(adopted.FindDict("page"));
  const auto* data = AssistantTabData::FromWebContents(source_.get()); ASSERT_TRUE(data);
  ASSERT_TRUE(data->workspace_owner().empty()); ASSERT_EQ(kSession, data->workspace_source_session());
  ASSERT_FALSE(data->workspace_source_token().empty());
  ASSERT_TRUE(Act(rid, binding, *adopted.FindDict("page"), base::DictValue().Set("operation", "observe")).FindDict("action"));
  const auto runner = AssistantWorkspaceTestAccess::Runner(*broker_); ASSERT_TRUE(runner);
  ASSERT_TRUE(runner->Owns(kSession, rid)); ASSERT_TRUE(runner->CanKeepObservedTab());
  ASSERT_TRUE(PinMaterials(catalog, all).FindInt("revision"));
  ASSERT_FALSE(runner->CanKeepObservedTab());
  EXPECT_TRUE(base::test::RunUntil([&] {return runner->idle();}));
  EXPECT_FALSE(runner->Owns(kSession, rid));
  Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       MaterialMetadataIsCompleteBeforeFirstNotification) {
  chrome::AddTabAt(browser(), server_.GetURL("/published-material"), -1, false);
  auto* other = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(other));
  const auto catalog = Rpc("context/catalog", {});
  ASSERT_EQ(2u, catalog.FindList("tabs")->size());
  const std::string original = *catalog.FindString("activeTabId");
  const std::string added = *catalog.FindList("tabs")->back().GetDict().FindString("tabId");
  ASSERT_NE(original, added);
  PinMaterials(catalog, {original});
  auto* old_data = AssistantTabData::FromWebContents(source_.get());
  auto* new_data = AssistantTabData::FromWebContents(other);
  ASSERT_TRUE(old_data); ASSERT_TRUE(new_data);
  ASSERT_TRUE(old_data->shared().contains(kSession));
  ASSERT_FALSE(new_data->shared().contains(kSession));
  bool observed = false;
  const auto check_complete = base::BindLambdaForTesting([&] {
    observed = true;
    EXPECT_FALSE(old_data->shared().contains(kSession));
    EXPECT_TRUE(new_data->shared().contains(kSession))
        << "the first notification must see the complete Native material set";
    const auto published = Rpc("context/catalog", {});
    for (const auto& item : *published.FindList("tabs")) {
      const auto& row = item.GetDict();
      const bool expected = *row.FindString("tabId") == added;
      EXPECT_EQ(expected, std::ranges::any_of(*row.FindList("sharedSessionIds"),
          [&](const base::Value& sid) { return sid.GetString() == kSession; }));
    }
  });
  auto old_subscription = old_data->Observe(check_complete);
  auto new_subscription = new_data->Observe(check_complete);
  PinMaterials(catalog, {added});
  EXPECT_TRUE(observed);
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       NotificationCannotRestoreAnOlderMaterialSetOverNewerIntent) {
  chrome::AddTabAt(browser(), server_.GetURL("/older-material-intent"), -1, false);
  auto* other = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(other));
  const auto catalog = Rpc("context/catalog", {});
  ASSERT_EQ(2u, catalog.FindList("tabs")->size());
  const std::string original = *catalog.FindString("activeTabId");
  const std::string added = *catalog.FindList("tabs")->back().GetDict().FindString("tabId");
  ASSERT_NE(original, added);
  PinMaterials(catalog, {original});
  auto* old_data = AssistantTabData::FromWebContents(source_.get());
  auto* new_data = AssistantTabData::FromWebContents(other);
  ASSERT_TRUE(old_data); ASSERT_TRUE(new_data);
  bool replaced = false;
  auto subscription = old_data->Observe(base::BindLambdaForTesting([&] {
    if (replaced) return;
    replaced = true;
    // A real nested Broker mutation stands for a newer user cancellation.
    PinMaterials(catalog, {});
  }));
  PinMaterials(catalog, {added});
  EXPECT_TRUE(replaced);
  EXPECT_FALSE(old_data->shared().contains(kSession));
  EXPECT_FALSE(new_data->shared().contains(kSession))
      << "an older operation must not write metadata after its notification";
  const auto current = Rpc("context/catalog", {});
  for (const auto& item : *current.FindList("tabs"))
    EXPECT_FALSE(std::ranges::any_of(*item.GetDict().FindList("sharedSessionIds"),
        [&](const base::Value& sid) { return sid.GetString() == kSession; }));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       MaterialNotificationCanDestroyBrokerAfterCompleteCommit) {
  chrome::AddTabAt(browser(), server_.GetURL("/material-before-close"), -1, false);
  auto* other = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(other));
  const auto catalog = Rpc("context/catalog", {});
  ASSERT_EQ(2u, catalog.FindList("tabs")->size());
  const std::string original = *catalog.FindString("activeTabId");
  const std::string added = *catalog.FindList("tabs")->back().GetDict().FindString("tabId");
  PinMaterials(catalog, {original});
  auto* old_data = AssistantTabData::FromWebContents(source_.get());
  auto* new_data = AssistantTabData::FromWebContents(other);
  ASSERT_TRUE(old_data); ASSERT_TRUE(new_data);
  bool destroyed = false;
  auto subscription = old_data->Observe(base::BindLambdaForTesting([&] {
    if (destroyed) return;
    destroyed = true;
    EXPECT_FALSE(old_data->shared().contains(kSession));
    EXPECT_TRUE(new_data->shared().contains(kSession));
    broker_.reset();
  }));
  const auto committed = PinMaterials(catalog, {added});
  EXPECT_TRUE(destroyed);
  EXPECT_FALSE(broker_);
  EXPECT_TRUE(committed.FindInt("revision"));
  EXPECT_FALSE(old_data->shared().contains(kSession));
  EXPECT_FALSE(new_data->shared().contains(kSession));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       MaterialRevisionIsPublishedBeforeReadRetirementReply) {
  chrome::AddTabAt(browser(), server_.GetURL("/material-during-read"), -1, false);
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto catalog = Rpc("context/catalog", {});
  ASSERT_EQ(2u, catalog.FindList("tabs")->size());
  const std::string original = *catalog.FindString("activeTabId");
  const std::string added = *catalog.FindList("tabs")->back().GetDict().FindString("tabId");
  const auto pinned = PinMaterials(catalog, {original});
  ASSERT_TRUE(pinned.FindInt("revision"));
  auto document = registration_.FindDict("scope")->Clone();
  for (const auto& item : *catalog.FindList("tabs")) {
    const auto& row = item.GetDict();
    if (*row.FindString("tabId") != original) continue;
    for (const char* key : {"tabId", "documentId", "url", "title"})
      document.Set(key, *row.FindString(key));
  }
  const int before = *Rpc("context/catalog", {}).FindInt("revision");
  base::test::TestFuture<base::DictValue, std::string> retired;
  bool callback_seen = false;
  auto payload = base::DictValue().Set("contextId", context_).Set("sessionId", kSession)
      .Set("requestId", "material-read-turn").Set("revision", *pinned.FindInt("revision"))
      .Set("document", std::move(document));
  broker_->HandleRequest("material-pending-read", "context/read", payload,
      base::BindLambdaForTesting([&](base::DictValue result, std::string error) {
        callback_seen = true;
        EXPECT_EQ("not-shared", error);
        const auto published = Rpc("context/catalog", {});
        EXPECT_GT(*published.FindInt("revision"), before)
            << "new metadata and its directory version must publish together";
        for (const auto& item : *published.FindList("tabs")) {
          const auto& row = item.GetDict();
          EXPECT_EQ(*row.FindString("tabId") == added,
              std::ranges::any_of(*row.FindList("sharedSessionIds"),
                  [&](const base::Value& sid) { return sid.GetString() == kSession; }));
        }
        retired.SetValue(std::move(result), std::move(error));
      }));
  ASSERT_FALSE(callback_seen) << "must hold an actual pending Native renderer read";
  PinMaterials(catalog, {added});
  EXPECT_TRUE(retired.Wait());
  EXPECT_TRUE(callback_seen);
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       MaterialCommitPrecedesPendingActorRetirementReply) {
  VerifyActorRetirementCommit(ActorRetirementReply::kInspect);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       PendingActorReplyCanReplaceSharingAfterCommit) {
  VerifyActorRetirementCommit(ActorRetirementReply::kNewerSharing);
}
IN_PROC_BROWSER_TEST_F(AssistantWorkspaceBrowserTest,
                       PendingActorReplyCanDestroyBrokerAfterCommit) {
  VerifyActorRetirementCommit(ActorRetirementReply::kDestroyBroker);
}
class AssistantWorkspaceScreenshotBrowserTest : public AssistantWorkspaceBrowserTest {
 protected:
  base::DictValue ShotOwner(const std::string& rid, const base::DictValue& binding,
                           const base::DictValue& page) {
    auto value = Owner(rid, binding);
    value.Set("targetId", *page.FindString("targetId"));
    value.Set("targetStamp", *page.FindString("targetStamp"));
    return value;
  }
  std::string BeginShot(const base::DictValue& owner) {
    const auto value = Rpc("context/workspace-screenshot-begin", owner.Clone());
    const auto* id = value.FindString("captureId"); EXPECT_TRUE(id);
    return id ? *id : std::string();
  }
  base::DictValue ReadyShot(const base::DictValue& owner, const std::string& id) {
    base::DictValue value;
    EXPECT_TRUE(base::test::RunUntil([&] {
      value = Rpc("context/workspace-screenshot-status", owner.Clone().Set("captureId", id));
      return value.FindString("state") && *value.FindString("state") != "pending";
    }));
    EXPECT_EQ("ready", value.FindString("state") ? *value.FindString("state") : "missing");
    return value;
  }
  std::vector<uint8_t> ShotBytes(const base::DictValue& owner, const std::string& id,
                               const base::DictValue& manifest) {
    const int length = manifest.FindInt("byteLength").value_or(0);
    EXPECT_GT(length, 0); EXPECT_LE(length, static_cast<int>(AssistantCapture::kMaxBytes));
    std::vector<uint8_t> bytes;
    while (length > 0 && bytes.size() < static_cast<size_t>(length)) {
      const auto value = Rpc("context/workspace-screenshot-read",
          owner.Clone().Set("captureId", id).Set("offset", static_cast<int>(bytes.size())));
      EXPECT_EQ(static_cast<int>(bytes.size()), value.FindInt("offset"));
      const auto* data = value.FindString("data"); if (!data) {ADD_FAILURE(); return {};}
      const auto chunk = base::Base64Decode(*data); if (!chunk) {ADD_FAILURE(); return {};}
      EXPECT_EQ(std::min(AssistantCapture::kChunkBytes, static_cast<size_t>(length) - bytes.size()), chunk->size());
      if (chunk->empty()) {ADD_FAILURE(); return {};}
      bytes.insert(bytes.end(), chunk->begin(), chunk->end());
      EXPECT_EQ(bytes.size() == static_cast<size_t>(length), value.FindBool("done"));
    }
    EXPECT_EQ(base::ToLowerASCII(base::HexEncode(crypto::hash::Sha256(bytes))), *manifest.FindString("sha256"));
    return bytes;
  }
  void Paint(content::WebContents* contents, const char* color) {
    ASSERT_TRUE(content::ExecJs(contents, content::JsReplace(
        "(()=>{document.body.style.margin='0';document.body.innerHTML='<canvas id=p></canvas>';"
        "const p=document.querySelector('#p');p.width=innerWidth;p.height=innerHeight;"
        "const c=p.getContext('2d');c.fillStyle=$1;c.fillRect(0,0,p.width,p.height);})()", color)));
  }
  void ReleaseShot(const base::DictValue& owner, const std::string& id) {
    EXPECT_EQ(true, Rpc("context/workspace-screenshot-release", owner.Clone().Set("captureId", id)).FindBool("released"));
  }
};

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceScreenshotBrowserTest,
                       RealBackgroundPngIsFreshFullViewportWithoutActorOrFocus) {
  EXPECT_EQ(1, registration_.FindInt("workspaceScreenshotVersion"));
  const auto source_document = source_->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  const bool focus = source_->GetRenderWidgetHostView()->HasFocus();
  const bool active = browser()->GetWindow()->IsActive();
  const std::string rid = "model-pixels"; const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/model-pixels").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto bounds = work->GetRenderWidgetHostView()->GetViewBounds();
  const auto expected = gfx::ScaleToRoundedSize(bounds.size(), work->GetRenderWidgetHostView()->GetDeviceScaleFactor());
  const auto page = Page(rid, binding), owner = ShotOwner(rid, binding, page);
  Paint(work, "red"); const auto first = BeginShot(owner); ASSERT_FALSE(first.empty());
  const auto red = ReadyShot(owner, first); const auto* manifest = red.FindDict("manifest"); ASSERT_TRUE(manifest);
  EXPECT_EQ(14u, manifest->size()); EXPECT_EQ("workspace-viewport", *manifest->FindString("source"));
  EXPECT_EQ(rid, *manifest->FindString("requestId")); EXPECT_EQ(kSession, *manifest->FindString("sessionId"));
  EXPECT_EQ(*page.FindString("documentId"), *manifest->FindDict("document")->FindString("documentId"));
  const auto red_bytes = ShotBytes(owner, first, *manifest);
  const auto red_bitmap = gfx::PNGCodec::Decode(red_bytes); ASSERT_FALSE(red_bitmap.drawsNothing());
  EXPECT_EQ(expected, gfx::Size(red_bitmap.width(), red_bitmap.height()));
  EXPECT_EQ(SK_ColorRED, red_bitmap.getColor(red_bitmap.width()/2, red_bitmap.height()/2));
  EXPECT_FALSE(work->IsBeingCaptured());
  // Ready bytes consume a Profile lease, not the physical capture slot for a
  // user's existing JPEG preview while a model may be interpreting the PNG.
  const auto preview = Preview(Target("capture", page)); EXPECT_EQ("image/jpeg", *preview.FindString("mimeType"));
  EXPECT_EQ(*manifest, *Rpc("context/workspace-screenshot-status", owner.Clone().Set("captureId", first)).FindDict("manifest"));
  ReleaseShot(owner, first); ReleaseShot(owner, first);
  const auto released = Rpc("context/workspace-screenshot-status", owner.Clone().Set("captureId", first));
  EXPECT_EQ("released", *released.FindString("state")); EXPECT_EQ(*manifest, *released.FindDict("manifest"));
  Rpc("context/workspace-screenshot-read", owner.Clone().Set("captureId", first).Set("offset", 0), "canceled");
  Paint(work, "blue"); const auto second = BeginShot(owner); EXPECT_NE(first, second);
  const auto blue = ReadyShot(owner, second); ASSERT_TRUE(blue.FindDict("manifest"));
  const auto blue_bytes = ShotBytes(owner, second, *blue.FindDict("manifest"));
  const auto blue_bitmap = gfx::PNGCodec::Decode(blue_bytes);
  ASSERT_FALSE(blue_bitmap.drawsNothing()); EXPECT_EQ(expected, gfx::Size(blue_bitmap.width(), blue_bitmap.height()));
  EXPECT_EQ(SK_ColorBLUE, blue_bitmap.getColor(blue_bitmap.width()/2, blue_bitmap.height()/2));
  EXPECT_NE(*manifest->FindString("sha256"), *blue.FindDict("manifest")->FindString("sha256"));
  EXPECT_FALSE(work->IsBeingCaptured()); EXPECT_EQ(bounds, work->GetRenderWidgetHostView()->GetViewBounds());
  EXPECT_EQ("hidden", content::EvalJs(work, "document.visibilityState"));
  EXPECT_FALSE(content::EvalJs(work, "visibilityLog.includes('visible')").ExtractBool());
  EXPECT_EQ(source_.get(), browser()->GetActiveTabInterface()->GetContents());
  EXPECT_EQ(source_document.AsRenderFrameHostIfValid(), source_->GetPrimaryMainFrame());
  EXPECT_EQ("focus", content::EvalJs(source_.get(), "document.activeElement.id"));
  EXPECT_EQ(focus, source_->GetRenderWidgetHostView()->HasFocus()); EXPECT_EQ(active, browser()->GetWindow()->IsActive());
  EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(*tabs::TabInterface::GetFromContents(work)));
  ReleaseShot(owner, second); Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceScreenshotBrowserTest,
                       OwnerAndSourceProtocolsStaySeparateAndNavigationRevokesPixels) {
  const std::string rid = "model-pixel-owner"; const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/model-owner").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding), owner = ShotOwner(rid, binding, page);
  const auto original = CurrentSelector();
  Rpc("context/workspace-screenshot-begin", owner.Clone().Set("targetId", *original.FindString("sourceId"))
      .Set("targetStamp", *original.FindString("sourceStamp")), "scope-mismatch");
  const auto id = BeginShot(owner); const auto status = ReadyShot(owner, id); ASSERT_TRUE(status.FindDict("manifest"));
  for (const char* field : {"sessionId","requestId","token","targetStamp"})
    Rpc("context/workspace-screenshot-status", owner.Clone().Set("captureId", id).Set(field, "wrong-owner"), "scope-mismatch");
  // An owned View lease is not a Source screenshot grant, even for this exact
  // physical document. This does not manufacture an ordinary read revision.
  Rpc("context/screenshot-begin", base::DictValue().Set("surfaceId", kSurface).Set("sessionId", kSession)
      .Set("requestId", rid).Set("revision", 0)
      .Set("document", status.FindDict("manifest")->FindDict("document")->Clone()), "scope-mismatch");
  ASSERT_TRUE(content::NavigateToURL(work, server_.GetURL("/model-owner")));
  const auto stale = Rpc("context/workspace-screenshot-status", owner.Clone().Set("captureId", id));
  EXPECT_EQ("canceled", *stale.FindString("state"));
  Rpc("context/workspace-screenshot-read", owner.Clone().Set("captureId", id).Set("offset", 0), "canceled");
  ReleaseShot(owner, id);
  const auto fresh_owner = ShotOwner(rid, binding, Page(rid, binding));
  const auto fresh = BeginShot(fresh_owner); EXPECT_EQ("ready", *ReadyShot(fresh_owner, fresh).FindString("state"));
  ReleaseShot(fresh_owner, fresh); Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceScreenshotBrowserTest,
                       ReleasedScopeTombstoneRejectsReassociatedSameDocument) {
  const std::string rid = "model-adopted-aba";
  const auto binding = BindCurrent(rid, CurrentSelector());
  Work(rid, binding, base::DictValue().Set("operation", "control"));
  const auto adopted = Work(rid, binding, base::DictValue().Set("operation", "adopt_current"));
  ASSERT_TRUE(adopted.FindDict("page")); const auto page = adopted.FindDict("page")->Clone();
  const auto owner = ShotOwner(rid, binding, page);
  const auto id = BeginShot(owner);
  ASSERT_TRUE(ReadyShot(owner, id).FindDict("manifest")); ReleaseShot(owner, id);
  auto* data = AssistantTabData::FromWebContents(source_.get()); ASSERT_TRUE(data);
  const std::string old_token = data->workspace_source_token(); ASSERT_FALSE(old_token.empty());
  ASSERT_TRUE(data->ClearWorkspaceSourceAssociation(kSession, old_token));
  ASSERT_TRUE(data->SetWorkspaceSourceAssociation(kSession, base::Uuid::GenerateRandomV4().AsLowercaseString()));
  EXPECT_NE(old_token, data->workspace_source_token());
  const auto current = Page(rid, binding);
  EXPECT_EQ(*page.FindString("documentId"), *current.FindString("documentId"));
  EXPECT_EQ(*page.FindString("targetStamp"), *current.FindString("targetStamp"));
  const auto invalid = Rpc("context/workspace-screenshot-status", owner.Clone().Set("captureId", id));
  EXPECT_EQ("canceled", *invalid.FindString("state"));
  ReleaseShot(owner, id); Rpc("context/navigation-end", Owner(rid, binding));
}

IN_PROC_BROWSER_TEST_F(AssistantWorkspaceScreenshotBrowserTest,
                       CanceledCaptureAndEndedRidReleaseResourcesAndRecover) {
  const std::string rid = "model-cancel"; const auto binding = Bind(rid);
  ASSERT_TRUE(Open(rid, binding, "/model-cancel").FindString("createdTabId"));
  auto* work = LastPage(); ASSERT_TRUE(content::WaitForLoadStop(work));
  const auto page = Page(rid, binding), owner = ShotOwner(rid, binding, page);
  auto payload = owner.Clone(); payload.Set("contextId", context_);
  base::test::TestFuture<base::DictValue, std::string> begun;
  broker_->HandleRequest("model-cancel-begin", "context/workspace-screenshot-begin", payload, begun.GetCallback());
  ASSERT_TRUE(begun.Wait()); ASSERT_TRUE(begun.Get<1>().empty());
  const auto id = *begun.Get<0>().FindString("captureId"); ASSERT_TRUE(work->IsBeingCaptured());
  Rpc("context/workspace-screenshot-begin", owner.Clone(), "unavailable");
  Preview(Target("capture", page), "unavailable");
  broker_->CancelRequest("model-cancel-begin"); EXPECT_FALSE(work->IsBeingCaptured());
  EXPECT_EQ("canceled", *Rpc("context/workspace-screenshot-status", owner.Clone().Set("captureId", id)).FindString("state"));
  ReleaseShot(owner, id);
  const auto recovered = BeginShot(owner); EXPECT_EQ("ready", *ReadyShot(owner, recovered).FindString("state"));
  Rpc("context/navigation-end", Owner(rid, binding)); EXPECT_FALSE(work->IsBeingCaptured());
  EXPECT_EQ("canceled", *Rpc("context/workspace-screenshot-status", owner.Clone().Set("captureId", recovered)).FindString("state"));
  Rpc("context/workspace-screenshot-begin", owner.Clone(), "scope-mismatch"); ReleaseShot(owner, recovered);
  const auto next_binding = Bind("model-after-stop");
  const auto next_owner = ShotOwner("model-after-stop", next_binding, Page("model-after-stop", next_binding));
  const auto next = BeginShot(next_owner); EXPECT_EQ("ready", *ReadyShot(next_owner, next).FindString("state"));
  ReleaseShot(next_owner, next); Rpc("context/navigation-end", Owner("model-after-stop", next_binding));
  EXPECT_EQ(source_.get(), browser()->GetActiveTabInterface()->GetContents());
}

#include "chrome/browser/ui/webui/aegis_agent/assistant_quote_sharing_browsertest.inc"
#include "chrome/browser/ui/webui/aegis_agent/assistant_background_text_browsertest.inc"
}  // namespace
}  // namespace aegis::assistant
