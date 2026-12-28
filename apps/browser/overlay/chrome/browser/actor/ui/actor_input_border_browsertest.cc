// Copyright 2026 GCSA

#include <memory>
#include <optional>
#include <string>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/test/run_until.h"
#include "base/test/scoped_feature_list.h"
#include "base/test/test_future.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/actor/actor_keyed_service.h"
#include "chrome/browser/actor/actor_task.h"
#include "chrome/browser/actor/enterprise_policy_checker.h"
#include "chrome/browser/actor/ui/actor_border_view_controller.h"
#include "chrome/browser/actor/ui/actor_overlay_web_view.h"
#include "chrome/browser/actor/ui/actor_ui_window_controller.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/contents_container_view.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_page_actions.h"
#include "chrome/common/actor/action_result.h"
#include "chrome/common/chrome_features.h"
#include "chrome/test/base/in_process_browser_test.h"
#include "chrome/test/base/ui_test_utils.h"
#include "components/actor/core/task_source_info.h"
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "content/public/test/browser_test.h"
#include "content/public/test/browser_test_utils.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "net/test/embedded_test_server/http_response.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/accessibility/platform/ax_platform.h"
#include "ui/aura/window.h"
#include "ui/base/base_window.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/events/test/event_generator.h"
#include "ui/gfx/color_palette.h"
#include "ui/gfx/geometry/vector2d.h"
#include "ui/views/border.h"
#include "ui/views/test/views_drawing_test_utils.h"

namespace actor::ui {
namespace {

class ActorInputBorderBrowserTest : public InProcessBrowserTest {
 public:
  void SetUp() override {
    features_.InitWithFeaturesAndParameters(
        {{features::kGlicActor, {}},
         {features::kGlicActorUi,
          {{features::kGlicActorUiOverlayName, "true"},
           {features::kGlicActorUiBorderGlowName, "true"}}}},
        {});
    InProcessBrowserTest::SetUp();
  }

 protected:
  void SetUpOnMainThread() override {
    if (base::CommandLine::ForCurrentProcess()->HasSwitch(
            "aegis-test-isolate-uia")) {
      ::ui::AXPlatform::GetInstance().DisableActiveUiaProvider();
    }
    server_.RegisterRequestHandler(base::BindRepeating(
        [](const net::test_server::HttpRequest&)
            -> std::unique_ptr<net::test_server::HttpResponse> {
          auto response =
              std::make_unique<net::test_server::BasicHttpResponse>();
          response->set_content_type("text/html");
          response->set_content(R"HTML(<!doctype html><meta charset=utf-8>
            <style>body{margin:0;padding:32px}button,input{display:block;
            margin:12px;width:240px;height:40px}</style>
            <button type=button id=counter>Counter</button>
            <input id=field aria-label="User input">
            <script>window.clicks=0;window.trustedClick=false;
            window.trustedInput=false;
            counter.onclick=e=>{window.clicks++;window.trustedClick=e.isTrusted};
            field.oninput=e=>window.trustedInput=e.isTrusted;</script>)HTML");
          return response;
        }));
    ASSERT_TRUE(server_.Start());
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server_.GetURL("/")));
  }

  content::WebContents* page() {
    return browser()->GetActiveTabInterface()->GetContents();
  }
  ContentsContainerView* container() {
    return BrowserView::GetBrowserViewForBrowser(browser())
        ->GetActiveContentsContainerView();
  }
  // Use the real view tree so this test compiles against the pre-fix code too.
  // The existing capture outline is 5 DIP, not the requested 3 DIP Actor frame.
  views::View* DrawnThinBorder() {
    for (const auto& child : container()->children()) {
      if (child->IsDrawn() && child->GetBorder() &&
          child->GetBorder()->GetInsets() == gfx::Insets(3)) {
        return child.get();
      }
    }
    return nullptr;
  }
  gfx::Point ElementCenter(const char* id) {
    const gfx::Rect bounds =
        page()->GetRenderWidgetHostView()->GetViewBounds();
    const int x = content::EvalJs(page(), content::JsReplace(
        "(()=>{const r=document.getElementById($1).getBoundingClientRect();"
        "return Math.round(r.x+r.width/2)})()", id)).ExtractInt();
    const int y = content::EvalJs(page(), content::JsReplace(
        "(()=>{const r=document.getElementById($1).getBoundingClientRect();"
        "return Math.round(r.y+r.height/2)})()", id)).ExtractInt();
    return bounds.origin() + gfx::Vector2d(x, y);
  }
  base::DictValue Document() {
    auto* tab = browser()->GetActiveTabInterface();
    return base::DictValue().Set("profileId", "ui-test-profile")
        .Set("windowId", "ui-test-window")
        .Set("tabId", "tab-" + base::NumberToString(tab->GetHandle().raw_value()))
        .Set("documentId", "ui-test-document")
        .Set("url", page()->GetLastCommittedURL().spec()).Set("title", "fixture");
  }

  net::EmbeddedTestServer server_;
  base::test::ScopedFeatureList features_;
};

IN_PROC_BROWSER_TEST_F(ActorInputBorderBrowserTest,
                       AegisFrameAllowsRealMouseAndKeyboardInput) {
  aegis::assistant::AssistantPageActions runner(browser()->GetProfile());
  ASSERT_TRUE(runner.Begin("ui-test-session", "ui-test-request"));
  auto run = [&](base::DictValue query) {
    base::test::TestFuture<base::DictValue, std::string> reply;
    runner.Run("ui-test-rpc", *browser()->GetActiveTabInterface(), Document(),
               query, reply.GetCallback());
    EXPECT_TRUE(reply.Wait());
    EXPECT_TRUE(reply.Get<1>().empty()) << reply.Get<1>();
    return reply.Get<0>().Clone();
  };
  const auto observed = run(base::DictValue().Set("operation", "observe"));
  ASSERT_TRUE(observed.FindString("ref"));
  ASSERT_TRUE(observed.FindList("nodes"));
  int button = 0;
  for (const auto& value : *observed.FindList("nodes")) {
    const auto& item = value.GetDict();
    if (item.FindInt("form_control_type") ==
        optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON) {
      button = item.FindInt("node_id").value_or(0);
    }
  }
  ASSERT_GT(button, 0);
  const auto clicked = run(base::DictValue().Set("operation", "click")
      .Set("ref", *observed.FindString("ref")).Set("nodeId", button));
  ASSERT_EQ(clicked.FindString("status") ? *clicked.FindString("status") : "",
            "applied");
  ASSERT_TRUE(base::test::RunUntil([&] { return DrawnThinBorder() != nullptr; }));
  auto* border = DrawnThinBorder();
  EXPECT_FALSE(border->GetCanProcessEventsWithinSubtree());
  ASSERT_EQ(border->size(),
            page()->GetRenderWidgetHostView()->GetViewBounds().size());
  // Check the actual view painting too: a blue edge and unchanged centre,
  // rather than accepting a visible but unpainted view or a full-page scrim.
  const SkBitmap painted = views::test::PaintViewToBitmap(border);
  EXPECT_EQ(painted.getColor(painted.width() / 2, 1),
            SkColorSetRGB(0x1B, 0x6E, 0xF3));
  EXPECT_EQ(painted.getColor(painted.width() / 2, painted.height() / 2),
            gfx::kPlaceholderColor);
  EXPECT_FALSE(page()->ShouldIgnoreInputEventsForTesting());
  EXPECT_FALSE(container()->actor_overlay_web_view()->GetVisible());
  EXPECT_EQ(container()->actor_overlay_web_view()->web_contents(), nullptr);
  EXPECT_TRUE(chrome::IsCommandEnabled(browser(), IDC_FIND));
  // Even a generic waiting-on-user UI request must not open the full-page
  // WebUI for this real Aegis-owned task.
  auto* ui_controller = ActorUiWindowController::From(browser());
  ASSERT_TRUE(ui_controller);
  auto* contents = ui_controller->GetControllerForWebContents(page());
  ASSERT_TRUE(contents);
  base::test::TestFuture<void> waiting;
  contents->OnOverlayStateChanged(true, {.is_active = true,
                                       .border_glow_visible = true},
                                 waiting.GetCallback());
  ASSERT_TRUE(waiting.Wait());
  EXPECT_EQ(container()->actor_overlay_web_view()->web_contents(), nullptr);
  EXPECT_FALSE(page()->ShouldIgnoreInputEventsForTesting());

  // Original physical-pixel Actor target is painted in Native DIP space.
  // No WebUI or input surface is reintroduced for the operation cursor.
  const float scale = page()->GetRenderWidgetHostView()->GetDeviceScaleFactor();
  base::test::TestFuture<void> moved;
  contents->OnOverlayStateChanged(true,
      {.is_active = true,
       .mouse_target = gfx::Point(static_cast<int>(160 * scale),
                                 static_cast<int>(120 * scale))},
      moved.GetCallback());
  ASSERT_TRUE(moved.Wait());
  const SkBitmap cursor_paint = views::test::PaintViewToBitmap(border);
  EXPECT_EQ(cursor_paint.getColor(163, 127),
            SkColorSetRGB(0x1B, 0x6E, 0xF3));
  EXPECT_FALSE(border->GetCanProcessEventsWithinSubtree());
  EXPECT_FALSE(page()->ShouldIgnoreInputEventsForTesting());
  base::test::TestFuture<void> hidden;
  contents->OnOverlayStateChanged(false, {}, hidden.GetCallback());
  ASSERT_TRUE(hidden.Wait());
  EXPECT_FALSE(border->GetVisible());
  // Reactivation without a mouse target must not retain the old pointer.
  base::test::TestFuture<void> reactivated;
  contents->OnOverlayStateChanged(true, {.is_active = true},
                                 reactivated.GetCallback());
  ASSERT_TRUE(reactivated.Wait());
  container()->SetAegisActorFeedbackActive(true);
  const SkBitmap cleared = views::test::PaintViewToBitmap(border);
  EXPECT_EQ(cleared.getColor(163, 127), gfx::kPlaceholderColor);

  // Dispatch through the root window's real event targeting, including native
  // child windows. ExecJs/renderer input injection would bypass a blocking HUD.
  browser()->GetWindow()->Activate();
  ::ui::test::EventGenerator events(
      browser()->GetWindow()->GetNativeWindow()->GetRootWindow());
  events.MoveMouseTo(ElementCenter("counter"));
  events.ClickLeftButton();
  ASSERT_TRUE(base::test::RunUntil([&] {
    return content::EvalJs(page(), "window.clicks").ExtractInt() == 2;
  }));
  EXPECT_TRUE(content::EvalJs(page(), "window.trustedClick").ExtractBool());
  events.MoveMouseTo(ElementCenter("field"));
  events.ClickLeftButton();
  events.PressAndReleaseKey(::ui::VKEY_A);
  ASSERT_TRUE(base::test::RunUntil([&] {
    return content::EvalJs(page(), "field.value").ExtractString() == "a";
  }));
  EXPECT_TRUE(content::EvalJs(page(), "window.trustedInput").ExtractBool());
  // Hover and real input cannot create a full-page WebUI/scrim as a side effect.
  EXPECT_EQ(container()->actor_overlay_web_view()->web_contents(), nullptr);
  EXPECT_FALSE(page()->ShouldIgnoreInputEventsForTesting());
  base::test::TestFuture<base::DictValue, std::string> stopped;
  runner.End(stopped.GetCallback());
  ASSERT_TRUE(stopped.Wait());
  EXPECT_EQ(stopped.Get<0>().FindBool("inputStopped"), true);
  EXPECT_TRUE(base::test::RunUntil([&] { return !DrawnThinBorder(); }));
}

IN_PROC_BROWSER_TEST_F(ActorInputBorderBrowserTest,
                       NonAegisOverlayKeepsItsExistingInputContract) {
  auto* service = ActorKeyedService::Get(browser()->GetProfile());
  ASSERT_TRUE(service);
  const auto task_id = service->CreateTask(
      TaskSourceInfo(TaskSourceInfo::Client::kTest, std::nullopt),
      GetNullEnterprisePolicyChecker());
  auto* task = service->GetTask(task_id);
  ASSERT_TRUE(task);
  base::test::TestFuture<actor::mojom::ActionResultPtr> added;
  task->AddTab(browser()->GetActiveTabInterface()->GetHandle(),
               /*stop_task_on_detach=*/true, added.GetCallback());
  ASSERT_TRUE(added.Wait());
  ASSERT_TRUE(IsOk(*added.Get()));
  ASSERT_EQ(service->GetTaskFromTab(*browser()->GetActiveTabInterface()), task);
  EXPECT_EQ(task->source_info().type, TaskSourceInfo::Client::kTest);
  EXPECT_EQ(DrawnThinBorder(), nullptr);
  EXPECT_TRUE(container()->actor_overlay_web_view()->GetVisible());
  EXPECT_NE(container()->actor_overlay_web_view()->web_contents(), nullptr);
  EXPECT_TRUE(page()->ShouldIgnoreInputEventsForTesting());
  service->StopTask(task_id, ActorTask::StoppedReason::kTaskComplete);
  ASSERT_TRUE(base::test::RunUntil(
      [&] { return !page()->ShouldIgnoreInputEventsForTesting(); }));
  EXPECT_FALSE(container()->actor_overlay_web_view()->GetVisible());
}

IN_PROC_BROWSER_TEST_F(ActorInputBorderBrowserTest,
                       AegisFrameFollowsItsTabAndIgnoresOldTabNotifications) {
  auto* service = ActorKeyedService::Get(browser()->GetProfile());
  ASSERT_TRUE(service);
  auto* first_tab = browser()->GetActiveTabInterface();
  const auto task_id = service->CreateTask(
      TaskSourceInfo(TaskSourceInfo::Client::kAegis, "ui-tab-test"),
      GetNullEnterprisePolicyChecker());
  auto* task = service->GetTask(task_id);
  ASSERT_TRUE(task);
  base::test::TestFuture<actor::mojom::ActionResultPtr> added;
  task->AddTab(first_tab->GetHandle(), /*stop_task_on_detach=*/true,
               added.GetCallback());
  ASSERT_TRUE(added.Wait());
  ASSERT_TRUE(IsOk(*added.Get()));
  ASSERT_EQ(service->GetTaskFromTab(*first_tab), task);
  ASSERT_TRUE(base::test::RunUntil([&] { return DrawnThinBorder() != nullptr; }));

  browser()->tab_strip_model()->AppendWebContents(
      content::WebContents::Create(
          content::WebContents::CreateParams(browser()->GetProfile())),
      /*foreground=*/true);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server_.GetURL("/second")));
  auto* second_tab = browser()->GetActiveTabInterface();
  ASSERT_NE(first_tab, second_tab);
  ASSERT_EQ(service->GetTaskFromTab(*second_tab), nullptr);
  ASSERT_TRUE(base::test::RunUntil([&] { return !DrawnThinBorder(); }));
  auto* border_controller = ActorBorderViewController::From(browser());
  ASSERT_TRUE(border_controller);
  border_controller->SetGlowEnabled(first_tab, true);
  EXPECT_EQ(DrawnThinBorder(), nullptr);
  EXPECT_FALSE(page()->ShouldIgnoreInputEventsForTesting());

  browser()->tab_strip_model()->ActivateTabAt(0);
  ASSERT_EQ(browser()->GetActiveTabInterface(), first_tab);
  ASSERT_TRUE(base::test::RunUntil([&] { return DrawnThinBorder() != nullptr; }));
  border_controller->SetGlowEnabled(second_tab, false);
  EXPECT_NE(DrawnThinBorder(), nullptr);
  EXPECT_FALSE(container()->actor_overlay_web_view()->GetVisible());
  service->StopTask(task_id, ActorTask::StoppedReason::kTaskComplete);
  ASSERT_TRUE(base::test::RunUntil([&] { return !DrawnThinBorder(); }));
}

}  // namespace
}  // namespace actor::ui
