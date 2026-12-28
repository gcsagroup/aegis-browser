// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis_agent/assistant_browser_broker.h"

#include <memory>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/base64.h"
#include "base/test/bind.h"
#include "base/test/scoped_command_line.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/create_browser_window.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_capture.h"
#include "chrome/browser/image_editor/screenshot_flow.h"
#include "chrome/test/base/browser_with_test_window_test.h"
#include "chrome/test/base/test_browser_window.h"
#include "chrome/test/base/testing_profile.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/test/test_renderer_host.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/image/image.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace aegis::assistant {
namespace {
// 159 的基础夹具只提供配置和任务环境，两个用例都需要真实的标签模型。
class AssistantWindowTest : public BrowserWithTestWindowTest {
 protected:
  void SetUp() override {
    ASSERT_NO_FATAL_FAILURE(BrowserWithTestWindowTest::SetUp());
    window_ = CreateBrowserWithTestWindowForParams(
        BrowserWindowCreateParams(*profile(), /*from_user_gesture=*/true));
    ASSERT_TRUE(window_);
  }

  void TearDown() override {
    if (window_) {
      window_->GetTabStripModel()->CloseAllTabs();
      window_.reset();
    }
    BrowserWithTestWindowTest::TearDown();
  }

  BrowserWindowInterface* browser() { return window_.get(); }

  void AddBlankTab() {
    NavigateParams params(browser(), GURL("about:blank"),
                          ui::PAGE_TRANSITION_TYPED);
    params.disposition = WindowOpenDisposition::kNewForegroundTab;
    Navigate(&params);
    ASSERT_TRUE(params.navigated_or_inserted_contents);
    CommitPendingLoad(&params.navigated_or_inserted_contents->GetController());
  }

 private:
  std::unique_ptr<BrowserWindowInterface> window_;
};

// Exercise the real broker transaction; no model, subprocess or live webpage.
class AssistantConversationTest : public AssistantWindowTest {
 protected:
  void SetUp() override {
    ASSERT_NO_FATAL_FAILURE(AssistantWindowTest::SetUp());
    command_.GetProcessCommandLine()->AppendSwitchASCII(
        "aegis-assistant-native-channel", "stdio-v2");
    ASSERT_NO_FATAL_FAILURE(AddBlankTab());
    ASSERT_NO_FATAL_FAILURE(AddBlankTab());
    for (int i = 0; i < 2; ++i) {
      auto* data = AssistantTabData::GetOrCreateForWebContents(
          browser()->GetTabStripModel()->GetWebContentsAt(i));
      data->SetBinding("X"); data->SetShared("X", true);
    }
  }
  void TearDown() override {
    broker_.reset();
    AssistantWindowTest::TearDown();
  }
  void Open() {
    broker_ = std::make_unique<AssistantBrowserBroker>(profile(),
        base::BindRepeating([](const std::string&) {}),
        base::BindRepeating([](const std::string&, int) {}));
    base::DictValue registration;
    ASSERT_TRUE(broker_->OpenSurface("test-surface", browser()->GetWeakPtr(), registration));
    EXPECT_EQ(registration.FindInt("actionsVersion"), 31);
    context_ = *registration.FindString("contextId");
  }
  base::DictValue Call(const std::string& method, base::DictValue payload,
                      std::string* failure = nullptr) {
    payload.Set("contextId", context_);
    base::DictValue result; std::string error; bool called = false;
    broker_->HandleRequest("test-request", method, payload,
        base::BindLambdaForTesting([&](base::DictValue value, std::string reason) {
          result = std::move(value); error = std::move(reason); called = true;
        }));
    EXPECT_TRUE(called);
    if (failure) *failure = error; else EXPECT_TRUE(error.empty()) << error;
    return result;
  }
  base::DictValue Catalog() { return Call("context/catalog", {}); }
  base::DictValue Change(const base::DictValue& catalog, std::string target = "Y") {
    base::DictValue payload;
    payload.Set("tabId", *catalog.FindString("activeTabId"));
    payload.Set("expectedSessionId", "X"); payload.Set("sessionId", target);
    payload.Set("catalogRevision", *catalog.FindInt("revision"));
    payload.Set("document", base::Value());
    return payload;
  }
  int GrantX(const base::DictValue& catalog) {
    base::ListValue pins;
    for (const auto& record : *catalog.FindList("tabs"))
      pins.Append(*record.GetDict().FindString("tabId"));
    auto result = Call("context/pins", base::DictValue().Set("sessionId", "X")
        .Set("tabIds", std::move(pins)).Set("documents", base::ListValue()));
    return result.FindInt("revision").value();
  }
  base::test::ScopedCommandLine command_;
  std::unique_ptr<AssistantBrowserBroker> broker_;
  std::string context_;
};

TEST_F(AssistantConversationTest, ActionConsentRequiresLiveConfirmedSurfaceAndKnownSession) {
  Open();
  auto payload = base::DictValue().Set("surfaceId", "test-surface")
      .Set("sessionId", "X").Set("operation", "state");
  std::string error;
  Call("context/action-permission", payload.Clone(), &error);
  EXPECT_EQ("scope-mismatch", error);
  ASSERT_TRUE(broker_->ConfirmSurface("test-surface"));
  auto state = Call("context/action-permission", payload.Clone());
  EXPECT_EQ(state.FindBool("allowed"), false);
  EXPECT_EQ(state.FindInt("revision"), 0);
  ASSERT_TRUE(state.FindString("scope"));
  EXPECT_EQ("none", *state.FindString("scope"));
  EXPECT_EQ(3u, state.size());
  EXPECT_FALSE(state.contains("requestId"));
  broker_->SetSurfaceVisible("test-surface", false);
  EXPECT_EQ(state, Call("context/action-permission", payload.Clone()));
  auto unknown = payload.Clone(); unknown.Set("sessionId", "invented-session");
  Call("context/action-permission", std::move(unknown), &error);
  EXPECT_EQ("scope-mismatch", error);
  auto foreign = payload.Clone(); foreign.Set("surfaceId", "foreign-surface");
  Call("context/action-permission", std::move(foreign), &error);
  EXPECT_EQ("scope-mismatch", error);
  auto extra = payload.Clone(); extra.Set("revision", 0);
  Call("context/action-permission", std::move(extra), &error);
  EXPECT_EQ("protocol-error", error);
  auto revoke = payload.Clone(); revoke.Set("operation", "revoke");
  auto denied = Call("context/action-permission", std::move(revoke));
  EXPECT_EQ(denied.FindBool("allowed"), false);
  EXPECT_EQ(denied.FindInt("revision"), 1);
  broker_->CloseSurface("test-surface");
  Call("context/action-permission", std::move(payload), &error);
  EXPECT_EQ("scope-mismatch", error);
}

TEST_F(AssistantConversationTest, ActionConsentRevocationEpochSurvivesHostReset) {
  Open(); ASSERT_TRUE(broker_->ConfirmSurface("test-surface"));
  auto payload = base::DictValue().Set("surfaceId", "test-surface")
      .Set("sessionId", "X").Set("operation", "revoke");
  EXPECT_EQ(Call("context/action-permission", payload.Clone()).FindInt("revision"), 1);
  EXPECT_EQ(Call("context/action-permission", payload.Clone()).FindInt("revision"), 2);
  broker_->Reset();
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface("new-surface", browser()->GetWeakPtr(), registration));
  context_ = *registration.FindString("contextId");
  ASSERT_TRUE(broker_->ConfirmSurface("new-surface"));
  payload.Set("surfaceId", "new-surface"); payload.Set("operation", "state");
  auto state = Call("context/action-permission", payload.Clone());
  EXPECT_EQ(state.FindBool("allowed"), false);
  EXPECT_EQ(state.FindInt("revision"), 2);
  payload.Set("operation", "grant"); payload.Set("scope", "session"); payload.Set("requestId", "late-approval");
  payload.Set("revision", 0); payload.Set("readRevision", 0);
  std::string error;
  Call("context/action-permission", std::move(payload), &error);
  EXPECT_EQ("scope-mismatch", error);
  // A new Profile runtime has no durable consent; a Host reconnect above did.
  Open(); ASSERT_TRUE(broker_->ConfirmSurface("test-surface"));
  state = Call("context/action-permission", base::DictValue()
      .Set("surfaceId", "test-surface").Set("sessionId", "X").Set("operation", "state"));
  EXPECT_EQ(state.FindInt("revision"), 0);
}

TEST_F(AssistantConversationTest, ActionConsentDoesNotUpgradeLegacyActionsOrUnsupportedPages) {
  Open(); ASSERT_TRUE(broker_->ConfirmSurface("test-surface"));
  const int read_revision = GrantX(Catalog());
  auto payload = base::DictValue().Set("sessionId", "X").Set("requestId", "request-one")
      .Set("revision", read_revision);
  std::string error;
  Call("context/action-begin", payload.Clone(), &error);
  EXPECT_EQ("protocol-error", error);  // v4 omits permissionRevision.
  payload.Set("permissionRevision", 0);
  Call("context/action-begin", std::move(payload), &error);
  EXPECT_EQ("not-shared", error);
  auto grant = base::DictValue().Set("surfaceId", "test-surface")
      .Set("sessionId", "X").Set("operation", "grant").Set("scope", "session").Set("requestId", "request-one")
      .Set("revision", 0).Set("readRevision", read_revision);
  auto missing_scope = grant.Clone(); missing_scope.Remove("scope");
  Call("context/action-permission", std::move(missing_scope), &error);
  EXPECT_EQ("protocol-error", error);
  auto invalid_scope = grant.Clone(); invalid_scope.Set("scope", "none");
  Call("context/action-permission", std::move(invalid_scope), &error);
  EXPECT_EQ("protocol-error", error);
  broker_->SetSurfaceVisible("test-surface", false);
  Call("context/action-permission", grant.Clone(), &error);
  EXPECT_EQ("scope-mismatch", error);
  broker_->SetSurfaceVisible("test-surface", true);
  Call("context/action-permission", grant.Clone(), &error);
  EXPECT_EQ("not-shared", error);  // about:blank has no readable document grant.
  grant.Set("revision", true);
  Call("context/action-permission", std::move(grant), &error);
  EXPECT_EQ("protocol-error", error);
}

TEST_F(AssistantConversationTest, ObserverSeesCommittedVersionAndOnlyCurrentTabMoves) {
  auto* current = browser()->GetActiveTabInterface()->GetContents();
  auto* data = AssistantTabData::FromWebContents(current);
  data->SetShared("Z", true);
  int notifications = 0; int before = 0;
  // Register BEFORE the broker: version cannot rely on its subscriber order.
  auto observer = data->Observe(base::BindLambdaForTesting([&] {
    ++notifications;
    auto catalog = Catalog();
    EXPECT_GT(*catalog.FindInt("revision"), before);
    EXPECT_EQ("Y", data->binding());
    EXPECT_FALSE(data->shared().contains("X"));
    EXPECT_TRUE(data->shared().contains("Y"));
    EXPECT_TRUE(data->shared().contains("Z"));
  }));
  Open(); GrantX(Catalog()); auto old = Catalog(); before = *old.FindInt("revision");
  auto result = Call("context/rebind", Change(old));
  EXPECT_EQ("Y", *result.FindString("sessionId")); EXPECT_EQ(1, notifications);
  auto catalog = Catalog();
  for (const auto& record : *catalog.FindList("tabs")) {
    const auto& tab = record.GetDict();
    EXPECT_EQ(*tab.FindString("tabId") == *old.FindString("activeTabId") ? "Y" : "X",
              *tab.FindString("bindingSessionId"));
  }
}

TEST_F(AssistantConversationTest, StaleSelectionAndCollisionRejectWithoutMutation) {
  Open(); GrantX(Catalog()); const auto before = Catalog();
  auto stale = Change(before); stale.Set("catalogRevision", 0);
  std::string error; Call("context/rebind", std::move(stale), &error);
  EXPECT_EQ("stale-document", error); EXPECT_EQ(before, Catalog());
  auto* model = browser()->GetTabStripModel();
  auto* other = model->GetWebContentsAt(model->active_index() == 0 ? 1 : 0);
  AssistantTabData::FromWebContents(other)->SetShared("Y", true);
  const auto collision = Catalog();
  Call("context/rebind", Change(collision), &error);
  EXPECT_EQ("unavailable", error); EXPECT_EQ(collision, Catalog());
}

TEST_F(AssistantConversationTest, HistoryMovesOnlyBindingWithoutNewTabOrNewPageGrant) {
  auto* model = browser()->GetTabStripModel();
  auto* current = AssistantTabData::GetOrCreateForWebContents(browser()->GetActiveTabInterface()->GetContents());
  current->SetShared("Z", true);
  auto* other = AssistantTabData::GetOrCreateForWebContents(model->GetWebContentsAt(0));
  other->SetBinding("Y"); other->SetShared("Y", true);
  Open(); GrantX(Catalog());
  auto before = Catalog();
  std::string other_id;
  for (const auto& row : *before.FindList("tabs")) {
    const auto* id = row.GetDict().FindString("tabId");
    if (*id != *before.FindString("activeTabId")) other_id = *id;
  }
  base::ListValue pins; pins.Append(other_id);
  Call("context/pins", base::DictValue().Set("sessionId", "Y").Set("tabIds", std::move(pins)).Set("documents", base::ListValue()));
  before = Catalog(); const int count = model->count();
  auto result = Call("context/open-session", Change(before, "Y"));
  EXPECT_EQ(*before.FindString("activeTabId"), *result.FindString("tabId"));
  EXPECT_EQ(model->count(), count);
  EXPECT_EQ("Y", current->binding()); EXPECT_FALSE(current->shared().contains("X"));
  EXPECT_FALSE(current->shared().contains("Y")); EXPECT_TRUE(current->shared().contains("Z"));
  EXPECT_EQ("Y", other->binding()); EXPECT_TRUE(other->shared().contains("Y"));
  auto stale = Change(before, "Z"); std::string error;
  Call("context/open-session", std::move(stale), &error);
  EXPECT_EQ("stale-document", error); EXPECT_EQ("Y", current->binding());
}

TEST_F(AssistantConversationTest, FullGrantTableKeepsOldConversationUntouched) {
  Open(); auto catalog = Catalog(); const int revision = GrantX(catalog);
  for (int i = 0; i < 63; ++i)
    Call("context/pins", base::DictValue().Set("sessionId", "extra-" + std::to_string(i))
        .Set("tabIds", base::ListValue()).Set("documents", base::ListValue()));
  catalog = Catalog(); std::string error;
  Call("context/rebind", Change(catalog), &error);
  EXPECT_EQ("unavailable", error); EXPECT_EQ(catalog, Catalog());
  EXPECT_EQ(revision, GrantX(Catalog()));
}

TEST_F(AssistantConversationTest, SelectionCannotAdmitCallerChosenOrUnsupportedDocument) {
  Open(); const auto before = Catalog();
  EXPECT_EQ(before.FindBool("selectionSupported"), true);
  std::string error;
  auto forged = base::DictValue().Set("profileId", "foreign").Set("windowId", "foreign")
      .Set("tabId", *before.FindString("activeTabId")).Set("documentId", "foreign")
      .Set("url", "https://example.test").Set("title", "foreign");
  Call("context/selection", base::DictValue().Set("sessionId", "X")
      .Set("document", std::move(forged)), &error);
  EXPECT_EQ(error, "stale-document"); EXPECT_EQ(before, Catalog());
  Call("context/selection", base::DictValue().Set("sessionId", "X")
      .Set("document", base::Value()), &error);
  EXPECT_EQ(error, "protocol-error"); EXPECT_EQ(before, Catalog());
}

TEST_F(AssistantConversationTest, FullGrantTableCanReuseAnAlreadyEmptyOldSlot) {
  Open();
  auto empty = Call("context/pins", base::DictValue().Set("sessionId", "X")
      .Set("tabIds", base::ListValue()).Set("documents", base::ListValue()));
  const int previous_revision = empty.FindInt("revision").value();
  for (int i = 0; i < 63; ++i)
    Call("context/pins", base::DictValue().Set("sessionId", "extra-" + std::to_string(i))
        .Set("tabIds", base::ListValue()).Set("documents", base::ListValue()));
  auto result = Call("context/rebind", Change(Catalog()));
  EXPECT_EQ("Y", *result.FindString("sessionId"));
  auto recreated = Call("context/pins", base::DictValue().Set("sessionId", "X")
      .Set("tabIds", base::ListValue()).Set("documents", base::ListValue()));
  EXPECT_GT(recreated.FindInt("revision").value(), previous_revision);
}

TEST_F(AssistantConversationTest, CaptureRequiresConfirmedSurfaceAndNativeDocument) {
  command_.GetProcessCommandLine()->AppendSwitch("aegis-assistant-runtime");
  Open(); EXPECT_EQ(Catalog().FindBool("captureSupported"), true);
  auto source = base::DictValue().Set("profileId", "forged").Set("windowId", "forged")
      .Set("tabId", *Catalog().FindString("activeTabId")).Set("documentId", "forged")
      .Set("url", "https://example.test/").Set("title", "forged");
  auto request = base::DictValue().Set("surfaceId", "test-surface")
      .Set("sessionId", "X").Set("document", std::move(source));
  std::string error;
  Call("context/capture-begin", request.Clone(), &error);
  EXPECT_EQ(error, "scope-mismatch");
  ASSERT_TRUE(broker_->ConfirmSurface("test-surface"));
  broker_->SetSurfaceVisible("test-surface", false);
  Call("context/capture-begin", request.Clone(), &error);
  EXPECT_EQ(error, "scope-mismatch");
  broker_->SetSurfaceVisible("test-surface", true);
  Call("context/capture-begin", request.Clone(), &error);
  EXPECT_EQ(error, "stale-document");
  request.Set("surfaceId", "foreign-surface");
  Call("context/capture-begin", std::move(request), &error);
  EXPECT_EQ(error, "scope-mismatch");
}

TEST_F(AssistantConversationTest, CaptureUnknownHandleCannotBeReadAndReleaseIsIdempotent) {
  command_.GetProcessCommandLine()->AppendSwitch("aegis-assistant-runtime");
  Open(); ASSERT_TRUE(broker_->ConfirmSurface("test-surface"));
  auto request = base::DictValue().Set("surfaceId", "test-surface")
      .Set("sessionId", "X").Set("captureId", "never-captured");
  std::string error;
  Call("context/capture-status", request.Clone(), &error);
  EXPECT_EQ(error, "stale-document");
  Call("context/capture-read", request.Clone().Set("offset", 0), &error);
  EXPECT_EQ(error, "stale-document");
  EXPECT_EQ(Call("context/capture-release", request.Clone()).FindBool("released"), true);
  EXPECT_EQ(Call("context/capture-release", request.Clone()).FindBool("released"), true);
}

TEST_F(AssistantConversationTest, BlankCaptureIdentityDoesNotEnableDomReading) {
  command_.GetProcessCommandLine()->AppendSwitch("aegis-assistant-runtime");
  auto* frame = browser()->GetActiveTabInterface()->GetContents()->GetPrimaryMainFrame();
  content::RenderFrameHostTester::For(frame)->InitializeRenderFrameIfNeeded();
  Open(); auto catalog = Catalog();
  const base::DictValue* active = nullptr;
  for (const auto& row : *catalog.FindList("tabs"))
    if (*row.GetDict().FindString("tabId") == *catalog.FindString("activeTabId")) active = &row.GetDict();
  ASSERT_TRUE(active); ASSERT_TRUE(active->Find("documentId")->is_none());
  const auto* capture = active->FindDict("captureDocument"); ASSERT_TRUE(capture);
  EXPECT_EQ(*capture->FindString("url"), "about:blank");
  EXPECT_FALSE(capture->FindString("documentId")->empty());
  std::string error;
  Call("context/selection", base::DictValue().Set("sessionId", "X")
      .Set("document", capture->Clone()), &error);
  EXPECT_EQ(error, "stale-document");
  EXPECT_TRUE(AssistantTabData::FromWebContents(browser()->GetActiveTabInterface()->GetContents())->shared().contains("X"));
}
}  // namespace

TEST(AssistantCaptureURLTest, ExplicitPixelAllowlistIsIndependentFromHttpDomReadability) {
  for (auto value : {"about:blank", "about:blank#x", "about:blank?x", "chrome://newtab/#x", "chrome://new-tab-page/?x"})
    EXPECT_TRUE(IsAssistantCaptureURL(GURL(value), true)) << value;
  for (auto value : {"about:blank/", "about:blank/#x", "about:srcdoc", "chrome://settings/", "chrome://newtab/other", "file:///C:/private"})
    EXPECT_FALSE(IsAssistantCaptureURL(GURL(value), false)) << value;
  EXPECT_TRUE(IsAssistantCaptureURL(GURL("https://example.test/"), false));
  EXPECT_FALSE(IsAssistantCaptureURL(GURL("https://example.test/"), true));
  EXPECT_FALSE(IsAssistantCaptureURL(GURL("https://user:password@example.test/"), false));
}

TEST(AssistantCaptureURLTest, SandboxedRasterImageIsEligibleForPixelsOnly) {
  for (auto mime : {"image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp"}) {
    EXPECT_TRUE(IsAssistantCaptureURL(GURL("https://example.test/raw"), true, mime));
    for (auto url : {"file:///C:/private.png", "data:image/png;base64,AA==", "chrome-untrusted://image/", "chrome://settings/", "https://user:pass@example.test/raw"})
      EXPECT_FALSE(IsAssistantCaptureURL(GURL(url), true, mime)) << url;
  }
  for (auto mime : {"text/html", "image/svg+xml", "application/pdf", "application/octet-stream", ""})
    EXPECT_FALSE(IsAssistantCaptureURL(GURL("https://example.test/image.png"), true, mime)) << mime;
}

// Synthetic pixels exercise the real native PNG/buffer lifecycle without
// launching capture UI or claiming an actual user screenshot was taken.
class AssistantCaptureTest : public AssistantWindowTest {
 protected:
  void SetUp() override {
    ASSERT_NO_FATAL_FAILURE(AssistantWindowTest::SetUp());
    command_.GetProcessCommandLine()->AppendSwitch("aegis-assistant-runtime");
    command_.GetProcessCommandLine()->AppendSwitchASCII("aegis-assistant-native-channel", "stdio-v2");
    ASSERT_NO_FATAL_FAILURE(AddBlankTab());
    auto* tab = browser()->GetActiveTabInterface();
    content::RenderFrameHostTester::For(tab->GetContents()->GetPrimaryMainFrame())->InitializeRenderFrameIfNeeded();
    AssistantTabData::GetOrCreateForWebContents(tab->GetContents())->SetBinding("X");
    source_ = base::DictValue().Set("profileId", "fixture-profile").Set("windowId", "fixture-window")
        .Set("tabId", "fixture-tab").Set("documentId", "fixture-document")
        .Set("url", "about:blank").Set("title", "Fixture");
    capture_ = std::make_unique<AssistantCapture>(browser()->GetWeakPtr(), tab->GetWeakPtr(),
        tab->GetContents()->GetPrimaryMainFrame()->GetWeakDocumentPtr(), "fixture-surface", "X", source_.Clone());
  }
  void TearDown() override {
    capture_.reset(); task_environment()->RunUntilIdle();
    AssistantWindowTest::TearDown();
  }
  void Pixels(int width = 256, int height = 256) {
    SkBitmap bitmap; bitmap.allocN32Pixels(width, height);
    uint32_t value = 91;
    for (int y = 0; y < bitmap.height(); ++y) for (int x = 0; x < bitmap.width(); ++x) {
      value = value * 1664525u + 1013904223u;
      *bitmap.getAddr32(x, y) = SkColorSetRGB((value >> 16) & 255, (value >> 8) & 255, value & 255);
    }
    // Encoding seam only; actual surface crop/overlay remains window acceptance.
    capture_->EncodeBitmap(bitmap);
  }
  void SurfaceFailure() { capture_->OnSurfaceCopied(SkBitmap(), 3); }
  base::test::ScopedCommandLine command_;
  base::DictValue source_;
  std::unique_ptr<AssistantCapture> capture_;
};

TEST(AssistantCaptureGeometryTest, NonzeroWrapperOriginConvertsToRendererLocalDip) {
  const gfx::Rect selection(20, 30, 300, 200);
  EXPECT_EQ(AssistantCaptureRectForView(selection, gfx::Rect(40, 110, 800, 600),
      gfx::Rect(50, 130, 780, 560)), gfx::Rect(10, 10, 300, 200));
  // Moving the entire browser cannot add its screen origin to the crop.
  EXPECT_EQ(AssistantCaptureRectForView(selection, gfx::Rect(500, 900, 800, 600),
      gfx::Rect(510, 920, 780, 560)), gfx::Rect(10, 10, 300, 200));
  EXPECT_EQ(AssistantCaptureRectForView(selection, gfx::Rect(40, 110, 800, 600),
      gfx::Rect(40, 110, 800, 600)), selection);
}
TEST(AssistantCaptureGeometryTest, EmptyAndOutOfViewRegionsNeverBecomeFullPageCopies) {
  const gfx::Rect wrapper(40, 110, 800, 600), surface(50, 130, 780, 560);
  EXPECT_FALSE(AssistantCaptureRectForView(gfx::Rect(), wrapper, surface));
  EXPECT_FALSE(AssistantCaptureRectForView(gfx::Rect(-1, 30, 20, 20), wrapper, surface));
  EXPECT_FALSE(AssistantCaptureRectForView(gfx::Rect(0, 0, 20, 20), wrapper, surface));
  EXPECT_FALSE(AssistantCaptureRectForView(gfx::Rect(780, 580, 20, 20), wrapper, surface));
}
TEST(AssistantCaptureGeometryTest, ClickGeometryIsVisibleBoundedAndContainsTheActualClick) {
  const gfx::Size viewport(800, 600); const gfx::Point point(120, 80);
  EXPECT_EQ(AssistantCaptureElementRect(base::Value(base::ListValue().Append(100).Append(60).Append(200).Append(100)), point, viewport), gfx::Rect(100, 60, 200, 100));
  const auto rejected = [&](base::ListValue value) { EXPECT_FALSE(AssistantCaptureElementRect(base::Value(std::move(value)), point, viewport)); };
  rejected(base::ListValue().Append(-1).Append(60).Append(200).Append(100));
  rejected(base::ListValue().Append(100).Append(60).Append(900).Append(100));
  rejected(base::ListValue().Append(100).Append(60).Append(2).Append(100));
  rejected(base::ListValue().Append(100).Append(60).Append(200).Append(2147483647));
  rejected(base::ListValue().Append(300).Append(200).Append(200).Append(100));
  EXPECT_FALSE(AssistantCaptureElementRect(base::Value(), point, viewport));
  EXPECT_FALSE(AssistantCaptureElementRect(base::Value(base::ListValue().Append(100.5).Append(60).Append(200).Append(100)), point, viewport));
}
TEST_F(AssistantCaptureTest, SurfaceFailureIsUnavailableRatherThanInventedNavigation) {
  SurfaceFailure();
  auto status = capture_->Status();
  EXPECT_EQ(*status.FindString("state"), "canceled");
  EXPECT_EQ(*status.FindString("reason"), "unavailable");
  EXPECT_FALSE(status.contains("manifest"));
}

TEST_F(AssistantCaptureTest, NativeManifestAndChunksBelongToTheFrozenSource) {
  Pixels(); task_environment()->RunUntilIdle();
  auto status = capture_->Status(); ASSERT_EQ(*status.FindString("state"), "ready");
  const auto* manifest = status.FindDict("manifest"); ASSERT_TRUE(manifest);
  EXPECT_EQ(*manifest->FindDict("document"), source_);
  EXPECT_EQ(*manifest->FindString("source"), "browser-region");
  EXPECT_EQ(manifest->FindInt("width"), 256); EXPECT_EQ(manifest->FindInt("height"), 256);
  const int length = manifest->FindInt("byteLength").value();
  ASSERT_GT(length, static_cast<int>(AssistantCapture::kChunkBytes));
  size_t offset = 0;
  while (offset < static_cast<size_t>(length)) {
    base::DictValue chunk; ASSERT_TRUE(capture_->Read(offset, chunk));
    auto data = base::Base64Decode(*chunk.FindString("data")); ASSERT_TRUE(data);
    ASSERT_FALSE(data->empty()); ASSERT_LE(data->size(), AssistantCapture::kChunkBytes);
    EXPECT_EQ(chunk.FindInt("offset"), static_cast<int>(offset)); offset += data->size();
    EXPECT_EQ(chunk.FindBool("done"), offset == static_cast<size_t>(length));
  }
  base::DictValue ignored; EXPECT_FALSE(capture_->Read(offset + 1, ignored));
}

TEST_F(AssistantCaptureTest, NavigationDuringEncodingDiscardsLateBytes) {
  Pixels();
  NavigateAndCommit(browser()->GetActiveTabInterface()->GetContents(), GURL("https://other.test/"));
  task_environment()->RunUntilIdle();
  auto status = capture_->Status();
  EXPECT_EQ(*status.FindString("state"), "canceled");
  EXPECT_EQ(*status.FindString("reason"), "stale-document");
  EXPECT_FALSE(status.contains("manifest"));
  base::DictValue ignored; EXPECT_FALSE(capture_->Read(0, ignored));
}

TEST_F(AssistantCaptureTest, CancellationCannotBeRevivedByLatePixels) {
  capture_->Cancel("canceled"); Pixels(); task_environment()->RunUntilIdle();
  auto status = capture_->Status();
  EXPECT_EQ(*status.FindString("state"), "canceled"); EXPECT_FALSE(status.contains("manifest"));
  base::DictValue ignored; EXPECT_FALSE(capture_->Read(0, ignored));
}

TEST_F(AssistantCaptureTest, OversizeDimensionIsRejectedBeforeEncodingEvenBelowPixelBudget) {
  Pixels(AssistantCapture::kMaxDimension + 1, 1); task_environment()->RunUntilIdle();
  auto status = capture_->Status();
  EXPECT_EQ(*status.FindString("state"), "canceled");
  EXPECT_EQ(*status.FindString("reason"), "capture-too-large");
  EXPECT_FALSE(status.contains("manifest"));
  base::DictValue ignored; EXPECT_FALSE(capture_->Read(0, ignored));
}
}  // namespace aegis::assistant
