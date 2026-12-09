// Copyright 2026 GCSA
#include <memory>
#include <string>
#include <vector>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/test/run_until.h"
#include "base/test/test_future.h"
#include "base/values.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_capture.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include "chrome/test/base/in_process_browser_test.h"
#include "chrome/test/base/ui_test_utils.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "content/public/test/browser_test.h"
#include "content/public/test/browser_test_utils.h"
#include "crypto/hash.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "net/test/embedded_test_server/http_request.h"
#include "net/test/embedded_test_server/http_response.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/accessibility/platform/ax_platform.h"
#include "ui/gfx/codec/png_codec.h"

namespace aegis::assistant {
namespace {

// Real renderer/surface and the production Broker. No model, remote network,
// synthetic bitmap, CDP, or replacement screenshot implementation.
class AssistantViewportCaptureBrowserTest : public InProcessBrowserTest {
 protected:
  void SetUpCommandLine(base::CommandLine* command) override {
    InProcessBrowserTest::SetUpCommandLine(command);
    command->AppendSwitch("aegis-assistant-runtime");
    command->AppendSwitchASCII("aegis-assistant-native-channel", "stdio-v2");
  }
  void SetUpOnMainThread() override {
    // Same optional isolation as the existing focused suite; do not reset or
    // bypass Chromium's accessibility leak assertions.
    if (base::CommandLine::ForCurrentProcess()->HasSwitch("aegis-test-isolate-uia")) {
      ui::AXPlatform::GetInstance().DisableActiveUiaProvider();
      ASSERT_FALSE(ui::AXPlatform::GetInstance().IsUiaProviderEnabled());
    }
    server_.RegisterRequestHandler(base::BindRepeating(
        [](const net::test_server::HttpRequest&) -> std::unique_ptr<net::test_server::HttpResponse> {
          auto response = std::make_unique<net::test_server::BasicHttpResponse>();
          response->set_content_type("text/html");
          response->set_content("<!doctype html><title>Viewport observation</title>"
              "<style>html,body{margin:0;background:rgb(21,43,65)}input{position:absolute;top:8px;left:8px}</style>"
              "<input id=focus value='visible page input'>");
          return response;
        }));
    ASSERT_TRUE(server_.Start());
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server_.GetURL("/source")));
    auto* contents = Page();
    ASSERT_TRUE(base::test::RunUntil([&] {
      auto* view = contents->GetRenderWidgetHostView();
      return view && view->IsShowing() && !view->GetViewBounds().IsEmpty();
    }));
    ASSERT_TRUE(content::ExecJs(contents, "document.querySelector('#focus').focus()"));
    content::WaitForCopyableViewInWebContents(contents);
    AssistantTabData::GetOrCreateForWebContents(contents)->SetBinding(kSession);
    broker_ = std::make_unique<AssistantBrowserBroker>(browser()->GetProfile(),
        base::BindRepeating([](const std::string&) {}),
        base::BindRepeating([](const std::string&, int) {}));
    ASSERT_TRUE(broker_->OpenSurface(kSurface, browser()->GetWeakPtr(), registration_));
    EXPECT_EQ(registration_.FindInt("screenshotVersion"), 1);
    ASSERT_TRUE(broker_->ConfirmSurface(kSurface));
    const auto catalog = Call("context/catalog", {});
    const auto* active = catalog.FindString("activeTabId");
    ASSERT_TRUE(active);
    for (const auto& row : *catalog.FindList("tabs")) {
      const auto& tab = row.GetDict();
      if (tab.FindString("tabId") && *tab.FindString("tabId") == *active) {
        document_ = registration_.FindDict("scope")->Clone();
        for (const char* key : {"tabId", "documentId", "url", "title"}) {
          ASSERT_TRUE(tab.FindString(key)); document_.Set(key, *tab.FindString(key));
        }
      }
    }
    ASSERT_FALSE(document_.empty());
    Pin(true);
  }
  void TearDownOnMainThread() override { broker_.reset(); }
  content::WebContents* Page() { return browser()->GetActiveTabInterface()->GetContents(); }
  base::DictValue Call(const std::string& method, base::DictValue payload,
                       const std::string& error = {}, const std::string& rpc = {}) {
    payload.Set("contextId", *registration_.FindString("contextId"));
    base::test::TestFuture<base::DictValue, std::string> result;
    broker_->HandleRequest(rpc.empty() ? "viewport-rpc-" + std::to_string(++rpc_) : rpc,
                           method, payload, result.GetCallback());
    EXPECT_TRUE(result.Wait()); EXPECT_EQ(error, result.Get<1>()) << method;
    return result.Get<0>().Clone();
  }
  void Pin(bool shared) {
    base::ListValue pins, documents;
    if (shared) { pins.Append(*document_.FindString("tabId")); documents.Append(document_.Clone()); }
    const auto result = Call("context/pins", base::DictValue().Set("sessionId", kSession)
        .Set("tabIds", std::move(pins)).Set("documents", std::move(documents)));
    ASSERT_TRUE(result.FindInt("revision")); revision_ = *result.FindInt("revision");
  }
  base::DictValue BeginPayload() {
    return base::DictValue().Set("surfaceId", kSurface).Set("sessionId", kSession)
        .Set("requestId", kRequest).Set("revision", revision_).Set("document", document_.Clone());
  }
  std::string Begin(const std::string& rpc = {}) {
    const auto result = Call("context/screenshot-begin", BeginPayload(), {}, rpc);
    const auto* capture = result.FindString("captureId"); EXPECT_TRUE(capture);
    return capture ? *capture : std::string();
  }
  base::DictValue Owner(const std::string& capture) {
    return base::DictValue().Set("surfaceId", kSurface).Set("sessionId", kSession)
        .Set("requestId", kRequest).Set("captureId", capture);
  }
  base::DictValue Ready(const std::string& capture) {
    base::DictValue result;
    EXPECT_TRUE(base::test::RunUntil([&] {
      result = Call("context/screenshot-status", Owner(capture));
      const auto* state = result.FindString("state");
      return state && *state != "pending";
    }));
    EXPECT_EQ("ready", result.FindString("state") ? *result.FindString("state") : "missing");
    return result;
  }
  void Release(const std::string& capture) {
    EXPECT_EQ(true, Call("context/screenshot-release", Owner(capture)).FindBool("released"));
  }
  static constexpr char kSurface[] = "viewport-surface";
  static constexpr char kSession[] = "viewport-session";
  static constexpr char kRequest[] = "viewport-request";
  net::EmbeddedTestServer server_;
  std::unique_ptr<AssistantBrowserBroker> broker_;
  base::DictValue registration_, document_;
  int revision_ = 0, rpc_ = 0;
};

IN_PROC_BROWSER_TEST_F(AssistantViewportCaptureBrowserTest,
                       RealViewportPngKeepsFocusAndNeedsNoActionConsent) {
  // Ending an empty Native input runner does not end this formal read RID.
  EXPECT_EQ(true, Call("context/action-end", base::DictValue().Set("sessionId", kSession)
      .Set("requestId", kRequest)).FindBool("inputStopped"));
  auto* before = browser()->GetActiveTabInterface();
  const auto capture = Begin();
  const auto ready = Ready(capture);
  const auto* manifest = ready.FindDict("manifest"); ASSERT_TRUE(manifest);
  EXPECT_EQ(13u, manifest->size());
  EXPECT_EQ("browser-viewport", *manifest->FindString("source"));
  EXPECT_EQ(kRequest, *manifest->FindString("requestId"));
  EXPECT_EQ(revision_, manifest->FindInt("revision"));
  EXPECT_EQ(document_, *manifest->FindDict("document"));
  const auto* viewport = manifest->FindDict("viewport"); ASSERT_TRUE(viewport);
  auto* view = Page()->GetRenderWidgetHostView(); ASSERT_TRUE(view);
  EXPECT_EQ(view->GetViewBounds().width(), viewport->FindInt("widthDip"));
  EXPECT_EQ(view->GetViewBounds().height(), viewport->FindInt("heightDip"));
  EXPECT_EQ(static_cast<double>(view->GetDeviceScaleFactor()), viewport->FindDouble("deviceScaleFactor"));
  const int bytes = manifest->FindInt("byteLength").value();
  ASSERT_GT(bytes, 0); ASSERT_LE(bytes, static_cast<int>(AssistantCapture::kMaxBytes));
  std::vector<uint8_t> png;
  while (png.size() < static_cast<size_t>(bytes)) {
    const auto result = Call("context/screenshot-read", Owner(capture).Set("offset", static_cast<int>(png.size())));
    EXPECT_EQ(static_cast<int>(png.size()), result.FindInt("offset"));
    const auto chunk = base::Base64Decode(*result.FindString("data")); ASSERT_TRUE(chunk);
    ASSERT_GT(chunk->size(), 0u); ASSERT_LE(chunk->size(), AssistantCapture::kChunkBytes);
    png.insert(png.end(), chunk->begin(), chunk->end());
    EXPECT_EQ(png.size() == static_cast<size_t>(bytes), result.FindBool("done"));
  }
  EXPECT_EQ(bytes, static_cast<int>(png.size()));
  EXPECT_EQ(base::ToLowerASCII(base::HexEncode(crypto::hash::Sha256(png))), *manifest->FindString("sha256"));
  const auto bitmap = gfx::PNGCodec::Decode(png); ASSERT_FALSE(bitmap.drawsNothing());
  EXPECT_EQ(bitmap.width(), manifest->FindInt("width"));
  EXPECT_EQ(bitmap.height(), manifest->FindInt("height"));
  EXPECT_EQ(SkColorSetRGB(21, 43, 65), bitmap.getColor(bitmap.width() / 2, bitmap.height() / 2));
  EXPECT_EQ(before, browser()->GetActiveTabInterface());
  EXPECT_EQ("focus", content::EvalJs(Page(), "document.activeElement.id"));
  Release(capture); Release(capture);
}

IN_PROC_BROWSER_TEST_F(AssistantViewportCaptureBrowserTest, OwnersAndInteractiveHandlesStaySeparate) {
  const auto capture = Begin(); Ready(capture);
  auto wrong = Owner(capture); wrong.Set("requestId", "other-request");
  Call("context/screenshot-status", wrong.Clone(), "scope-mismatch");
  Call("context/screenshot-release", std::move(wrong), "scope-mismatch");
  auto interactive = Owner(capture); interactive.Remove("requestId");
  Call("context/capture-status", interactive.Clone(), "scope-mismatch");
  Call("context/capture-read", interactive.Clone().Set("offset", 0), "scope-mismatch");
  Call("context/capture-release", std::move(interactive), "scope-mismatch");
  EXPECT_EQ("ready", *Ready(capture).FindString("state"));
  Release(capture);
  auto stale = BeginPayload(); stale.FindDict("document")->Set("documentId", "old-document");
  Call("context/screenshot-begin", std::move(stale), "stale-document");
  Pin(false); Call("context/screenshot-begin", BeginPayload(), "not-shared");
}

IN_PROC_BROWSER_TEST_F(AssistantViewportCaptureBrowserTest, RevocationBeforeCopyAndAfterReadyDropsPixels) {
  const auto first = Begin(); Pin(false);
  const auto canceled = Call("context/screenshot-status", Owner(first));
  EXPECT_EQ("canceled", *canceled.FindString("state"));
  EXPECT_EQ("not-shared", *canceled.FindString("reason")); EXPECT_FALSE(canceled.contains("manifest"));
  Call("context/screenshot-read", Owner(first).Set("offset", 0), "stale-document"); Release(first);
  Pin(true); const auto second = Begin(); Ready(second); Pin(false);
  const auto revoked = Call("context/screenshot-status", Owner(second));
  EXPECT_EQ("canceled", *revoked.FindString("state")); EXPECT_FALSE(revoked.contains("manifest"));
  Call("context/screenshot-read", Owner(second).Set("offset", 0), "stale-document"); Release(second);
}

IN_PROC_BROWSER_TEST_F(AssistantViewportCaptureBrowserTest, CanceledBeginAndNavigationCannotReviveBytes) {
  const auto first = Begin("viewport-canceled-begin");
  broker_->CancelRequest("viewport-canceled-begin");
  const auto canceled = Call("context/screenshot-status", Owner(first));
  EXPECT_EQ("canceled", *canceled.FindString("state")); EXPECT_FALSE(canceled.contains("manifest"));
  Release(first);
  const auto second = Begin();
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), server_.GetURL("/destination")));
  const auto navigated = Call("context/screenshot-status", Owner(second));
  EXPECT_EQ("canceled", *navigated.FindString("state")); EXPECT_FALSE(navigated.contains("manifest"));
  Call("context/screenshot-read", Owner(second).Set("offset", 0), "stale-document"); Release(second);
}

IN_PROC_BROWSER_TEST_F(AssistantViewportCaptureBrowserTest, UserSelectionIsNotOverwrittenAndHiddenSurfaceOnlyCleansUp) {
  const auto begun = Call("context/capture-begin", base::DictValue().Set("surfaceId", kSurface)
      .Set("sessionId", kSession).Set("document", document_.Clone()));
  const auto* interactive = begun.FindString("captureId"); ASSERT_TRUE(interactive);
  Call("context/screenshot-begin", BeginPayload(), "unavailable");
  auto user_owner = base::DictValue().Set("surfaceId", kSurface).Set("sessionId", kSession).Set("captureId", *interactive);
  EXPECT_EQ("pending", *Call("context/capture-status", user_owner.Clone()).FindString("state"));
  EXPECT_EQ(true, Call("context/capture-release", std::move(user_owner)).FindBool("released"));
  const auto capture = Begin(); Ready(capture);
  broker_->SetSurfaceVisible(kSurface, false);
  Call("context/screenshot-status", Owner(capture), "scope-mismatch");
  Call("context/screenshot-read", Owner(capture).Set("offset", 0), "scope-mismatch");
  Release(capture);
}

}  // namespace
}  // namespace aegis::assistant
