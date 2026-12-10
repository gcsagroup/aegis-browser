// Copyright 2020 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/callback_helpers.h"
#include "base/memory/raw_ptr.h"
#include "base/run_loop.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "base/test/bind.h"
#include "base/test/metrics/histogram_tester.h"
#include "base/test/mock_callback.h"
#include "base/test/scoped_feature_list.h"
#include "base/unguessable_token.h"
#include "build/build_config.h"
#include "cc/base/features.h"
#include "cc/layers/solid_color_layer.h"
#include "cc/test/property_tree_test_utils.h"
#include "cc/trees/scroll_source_type.h"
#include "components/viz/common/surfaces/parent_local_surface_id_allocator.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "third_party/blink/public/common/features.h"
#include "third_party/blink/public/common/input/synthetic_web_input_event_builders.h"
#include "third_party/blink/public/mojom/frame/fullscreen.mojom-blink.h"
#include "third_party/blink/public/mojom/page/widget.mojom-shared.h"
#include "third_party/blink/public/platform/web_url.h"
#include "third_party/blink/public/platform/web_url_request.h"
#include "third_party/blink/public/web/web_plugin_params.h"
#include "third_party/blink/public/web/web_script_source.h"
#include "third_party/blink/public/web/web_window_features.h"
#include "third_party/blink/public/web/web_owned_drag.h"
#include "third_party/blink/renderer/core/css/properties/css_property_ref.h"
#include "third_party/blink/renderer/core/css/properties/longhands.h"
#include "third_party/blink/renderer/core/css/style_engine.h"
#include "third_party/blink/renderer/core/dom/events/add_event_listener_options_resolved.h"
#include "third_party/blink/renderer/core/dom/events/native_event_listener.h"
#include "third_party/blink/renderer/core/dom/shadow_root.h"
#include "third_party/blink/renderer/core/dom/flat_tree_traversal.h"
#include "third_party/blink/renderer/core/editing/editing_utilities.h"
#include "third_party/blink/renderer/core/events/web_input_event_conversion.h"
#include "third_party/blink/renderer/core/events/wheel_event.h"
#include "third_party/blink/renderer/core/execution_context/agent.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/visual_viewport.h"
#include "third_party/blink/renderer/core/frame/web_frame_widget_impl.h"
#include "third_party/blink/renderer/core/frame/web_local_frame_impl.h"
#include "third_party/blink/renderer/core/fullscreen/fullscreen.h"
#include "third_party/blink/renderer/core/geometry/dom_rect.h"
#include "third_party/blink/renderer/core/html/forms/html_input_element.h"
#include "third_party/blink/renderer/core/html/forms/html_label_element.h"
#include "third_party/blink/renderer/core/input/mouse_event_manager.h"
#include "third_party/blink/renderer/core/html/forms/html_text_area_element.h"
#include "third_party/blink/renderer/core/html/html_div_element.h"
#include "third_party/blink/renderer/core/html/html_image_element.h"
#include "third_party/blink/renderer/core/input/event_handler.h"
#include "third_party/blink/renderer/core/layout/layout_image.h"
#include "third_party/blink/renderer/core/paint/paint_layer_scrollable_area.h"
#include "third_party/blink/renderer/core/scroll/scrollbar.h"
#include "third_party/blink/renderer/core/testing/fake_local_frame_host.h"
#include "third_party/blink/renderer/core/testing/fake_web_plugin.h"
#include "third_party/blink/renderer/core/testing/scoped_fake_plugin_registry.h"
#include "third_party/blink/renderer/core/testing/sim/sim_request.h"
#include "third_party/blink/renderer/core/testing/sim/sim_test.h"
#include "third_party/blink/renderer/platform/scheduler/test/fake_task_runner.h"
#include "third_party/blink/renderer/platform/testing/runtime_enabled_features_test_helpers.h"
#include "third_party/blink/renderer/platform/testing/unit_test_helpers.h"
#include "third_party/blink/renderer/platform/testing/url_test_helpers.h"
#include "third_party/blink/renderer/platform/widget/input/widget_input_handler_manager.h"
#include "third_party/blink/renderer/platform/widget/widget_base.h"
#include "third_party/blink/renderer/platform/wtf/functional.h"
#include "third_party/blink/public/common/input/web_keyboard_event.h"
#include "third_party/blink/renderer/core/clipboard/data_transfer.h"
#include "third_party/blink/renderer/core/dom/dom_node_ids.h"
#include "third_party/blink/renderer/core/events/drag_event.h"
#include "third_party/blink/renderer/core/testing/fake_local_frame_host.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/core/page/drag_state.h"
#include "third_party/blink/renderer/core/page/page.h"
#include "ui/base/mojom/window_show_state.mojom-blink.h"
#include "ui/display/screen_info.h"

#if BUILDFLAG(IS_WIN)
#include "components/stylus_handwriting/win/features.h"
#endif  // BUILDFLAG(IS_WIN)

namespace blink {

using testing::_;
using testing::ContainerEq;

bool operator==(const InputHandlerProxy::DidOverscrollParams& lhs,
                const InputHandlerProxy::DidOverscrollParams& rhs) {
  return lhs.accumulated_overscroll == rhs.accumulated_overscroll &&
         lhs.latest_overscroll_delta == rhs.latest_overscroll_delta &&
         lhs.current_fling_velocity == rhs.current_fling_velocity &&
         lhs.causal_event_viewport_point == rhs.causal_event_viewport_point &&
         lhs.overscroll_behavior == rhs.overscroll_behavior;
}

namespace {

class CapturingWindowClient final : public frame_test_helpers::TestWebFrameClient {
 public:
  WebView* CreateNewWindow(
      const WebURLRequest& request,
      const WebWindowFeatures& features,
      const WebString&,
      const gfx::Rect&,
      WebNavigationPolicy,
      network::mojom::blink::WebSandboxFlags,
      const SessionStorageNamespaceId&,
      bool&,
      const std::optional<WebPictureInPictureWindowOptions>&,
      const WebURL&) override {
    requests.emplace_back(request.Url().GetString().Utf8(),
                          features.window_open_action);
    return nullptr;
  }

  std::vector<std::pair<std::string, std::optional<base::UnguessableToken>>>
      requests;
};

class WebFrameWidgetWindowAttributionTest : public SimTest {
 protected:
  enum class Attribution { kOrdinary, kCurrentDocument, kOtherDocument };

  std::unique_ptr<frame_test_helpers::TestWebFrameClient>
  CreateWebFrameClientForMainFrame() override {
    auto client = std::make_unique<CapturingWindowClient>();
    client_ = client.get();
    return client;
  }

  void OpenFromInput(const char* html, Attribution attribution) {
    SimRequest request("https://example.test/page.html", "text/html");
    LoadURL("https://example.test/page.html");
    request.Complete(String::FromUtf8(html));
    Compositor().BeginFrame();
    GetPage().SetFocused(true);
    auto& widget = *WebView().MainFrameViewWidget();
    for (auto type : {WebInputEvent::Type::kMouseDown,
                      WebInputEvent::Type::kMouseUp}) {
      const gfx::PointF point(20, 20);
      WebMouseEvent mouse(type, point, point,
                         WebPointerProperties::Button::kLeft, 1,
                         type == WebInputEvent::Type::kMouseDown
                             ? WebInputEvent::kLeftButtonDown
                             : WebInputEvent::kNoModifiers,
                         WebInputEvent::GetStaticTimeStampForTests());
      mouse.SetFrameScale(1);
      const WebCoalescedInputEvent input(mouse, ui::LatencyInfo());
      if (attribution != Attribution::kOrdinary) {
        const DocumentToken document =
            attribution == Attribution::kCurrentDocument ? GetDocument().Token()
                                                          : DocumentToken();
        widget.HandleInputEventWithWindowOpenAttribution(
            input, document, action_);
      } else {
        widget.HandleInputEvent(input);
      }
    }
    test::RunPendingTasks();
  }

  const base::UnguessableToken action_ = base::UnguessableToken::Create();
  raw_ptr<CapturingWindowClient> client_ = nullptr;
};

TEST_F(WebFrameWidgetWindowAttributionTest, AnchorDefaultActionCarriesIdentity) {
  OpenFromInput(R"HTML(
    <a style='position:absolute;left:0;top:0;width:100px;height:50px'
       href='/child' target='_blank' rel='noopener'>Open child</a>
  )HTML", Attribution::kCurrentDocument);
  EXPECT_THAT(client_->requests,
              testing::ElementsAre(
                  testing::Pair("https://example.test/child", action_)));
}

TEST_F(WebFrameWidgetWindowAttributionTest, SynchronousWindowOpenCarriesIdentity) {
  OpenFromInput(R"HTML(
    <button style='position:absolute;left:0;top:0;width:100px;height:50px'
            onclick="window.open('/child', '_blank')">Open child</button>
  )HTML", Attribution::kCurrentDocument);
  EXPECT_THAT(client_->requests,
              testing::ElementsAre(
                  testing::Pair("https://example.test/child", action_)));
}

TEST_F(WebFrameWidgetWindowAttributionTest, OrdinaryInputCarriesNoIdentity) {
  OpenFromInput(R"HTML(
    <button style='position:absolute;left:0;top:0;width:100px;height:50px'
            onclick="window.open('/child', '_blank')">Open child</button>
  )HTML", Attribution::kOrdinary);
  EXPECT_THAT(client_->requests,
              testing::ElementsAre(
                  testing::Pair("https://example.test/child", std::nullopt)));
}

TEST_F(WebFrameWidgetWindowAttributionTest, PromiseOpenCarriesNoIdentity) {
  OpenFromInput(R"HTML(
    <button style='position:absolute;left:0;top:0;width:100px;height:50px'
            onclick="Promise.resolve().then(() => window.open('/child', '_blank'))">
      Open child
    </button>
  )HTML", Attribution::kCurrentDocument);
  EXPECT_THAT(client_->requests,
              testing::ElementsAre(
                  testing::Pair("https://example.test/child", std::nullopt)));
}

TEST_F(WebFrameWidgetWindowAttributionTest,
       WrongDocumentCannotCarryActionIdentity) {
  OpenFromInput(R"HTML(
    <button style='position:absolute;left:0;top:0;width:100px;height:50px'
            onclick="window.open('/child', '_blank')">Open child</button>
  )HTML", Attribution::kOtherDocument);
  EXPECT_THAT(client_->requests,
              testing::ElementsAre(
                  testing::Pair("https://example.test/child", std::nullopt)));
}

TEST_F(WebFrameWidgetWindowAttributionTest,
       AsyncOpenDoesNotConsumeAnchorDefaultActionIdentity) {
  OpenFromInput(R"HTML(
    <a style='position:absolute;left:0;top:0;width:100px;height:50px'
       href='/child' target='_blank' rel='noopener'
       onclick="Promise.resolve().then(() => window.open('/async', '_blank'))">
       Open child
    </a>
  )HTML", Attribution::kCurrentDocument);
  EXPECT_THAT(client_->requests,
              testing::UnorderedElementsAre(
                  testing::Pair("https://example.test/child", action_),
                  testing::Pair("https://example.test/async", std::nullopt)));
}

class TouchMoveEventListener final : public NativeEventListener {
 public:
  void Invoke(ExecutionContext*, Event*) override { invoked_ = true; }

  bool GetInvokedStateAndReset() {
    bool invoked = invoked_;
    invoked_ = false;
    return invoked;
  }

 private:
  bool invoked_ = false;
};

class CountingEventListener final : public NativeEventListener {
 public:
  void Invoke(ExecutionContext*, Event*) override { ++count_; }
  int count() const { return count_; }

 private:
  int count_ = 0;
};

// A LocalFrameHost that holds on to the EnterFullscreen() callback, so that
// tests can decide when, and whether, the browser grants the request.
class DeferredFullscreenLocalFrameHost : public FakeLocalFrameHost {
 public:
  void EnterFullscreen(mojom::blink::FullscreenOptionsPtr options,
                       EnterFullscreenCallback callback) override {
    CHECK(!enter_fullscreen_callback_);
    enter_fullscreen_callback_ = std::move(callback);
  }

  bool HasPendingEnterFullscreen() const {
    return !!enter_fullscreen_callback_;
  }

  void ResolveEnterFullscreen(bool granted) {
    CHECK(enter_fullscreen_callback_);
    std::move(enter_fullscreen_callback_).Run(granted);
  }

 private:
  EnterFullscreenCallback enter_fullscreen_callback_;
};

}  // namespace

namespace {

class DragCaptureFrameHost final : public FakeLocalFrameHost {
 public:
  void StartDragging(const WebDragData& data,
                     DragOperationsMask,
                     const SkBitmap&,
                     const gfx::Vector2d&,
                     const gfx::Rect&,
                     mojom::blink::DragEventSourceInfoPtr) override {
    ++start_count;
    last_data = data;
  }

  int start_count = 0;
  WebDragData last_data;
};

// Populates the actual DataTransfer received by a trusted native dragstart.
// No synthesized DragEvent/DataTransfer or post-action DOM score is involved.
class DragCapturePayloadListener final : public NativeEventListener {
 public:
  enum class Payload { kEmpty, kStrings, kFilename };
  explicit DragCapturePayloadListener(Payload payload) : payload_(payload) {}

  void Invoke(ExecutionContext* context, Event* event) override {
    ++start_count;
    trusted = event->isTrusted();
    auto* transfer = To<DragEvent>(event)->dataTransfer();
    transfer->clearData();
    transfer->setEffectAllowed(AtomicString("copyMove"));
    if (payload_ == Payload::kStrings) {
      transfer->setData("text/plain", "native-value");
      transfer->setData("application/x-capture-test", "custom-value");
    } else if (payload_ == Payload::kFilename) {
      // File-backed metadata only: ToWebDragData copies the path; this fixture
      // does not open a local file or supply user profile data.
      transfer->GetDataObject()->AddFilename(
          context, "/capture-test/not-a-real-file.txt", "visible-name.txt",
          String(), nullptr);
    }
  }

  int start_count = 0;
  bool trusted = false;

 private:
  Payload payload_;
};

class DragCaptureOnceListener final : public NativeEventListener {
 public:
  explicit DragCaptureOnceListener(base::OnceClosure action)
      : action_(std::move(action)) {}
  void Invoke(ExecutionContext*, Event*) override {
    if (action_)
      std::move(action_).Run();
  }

 private:
  base::OnceClosure action_;
};

class DragCaptureClickListener final : public NativeEventListener {
 public:
  void Invoke(ExecutionContext*, Event* event) override {
    ++count;
    trusted = event->isTrusted();
  }
  int count = 0;
  bool trusted = false;
};

}  // namespace

class WebFrameWidgetDragCaptureSimTest : public SimTest {
 protected:
  std::unique_ptr<frame_test_helpers::TestWebFrameClient>
  CreateWebFrameClientForMainFrame() override {
    auto client = std::make_unique<frame_test_helpers::TestWebFrameClient>();
    frame_host_.Init(client->GetRemoteNavigationAssociatedInterfaces());
    return client;
  }

  void LoadDraggables() {
    SimRequest request("https://example.com/drag-capture.html", "text/html");
    LoadURL("https://example.com/drag-capture.html");
    request.Complete(R"HTML(
      <!doctype html>
      <style>
        body { margin: 0; }
        div { position: absolute; top: 0; width: 100px; height: 100px;
              background: gray; }
        #source { left: 0; }
        #other { left: 150px; }
      </style>
      <div id=source draggable=true></div>
      <div id=other draggable=true></div>
      <button id=after style='position:absolute;left:0;top:130px'>after</button>
    )HTML");
    Compositor().BeginFrame();
    GetPage().SetFocused(true);
  }

  WebFrameWidgetImpl& Widget() { return *WebView().MainFrameViewWidget(); }
  Element* Source() {
    return GetDocument().getElementById(AtomicString("source"));
  }
  Element* Other() {
    return GetDocument().getElementById(AtomicString("other"));
  }
  int SourceId() { return DOMNodeIds::IdForNode(Source()); }

  WebCoalescedInputEvent Mouse(WebInputEvent::Type type, gfx::PointF position) {
    WebMouseEvent event(type, position, position,
                        WebPointerProperties::Button::kLeft, 1,
                        type == WebInputEvent::Type::kMouseUp
                            ? WebInputEvent::kNoModifiers
                            : WebInputEvent::kLeftButtonDown,
                        WebInputEvent::GetStaticTimeStampForTests());
    event.SetFrameScale(1);
    return WebCoalescedInputEvent(event, ui::LatencyInfo());
  }

  void Press(gfx::PointF position = gfx::PointF(20, 20)) {
    Widget().HandleInputEvent(Mouse(WebInputEvent::Type::kMouseDown, position));
  }

  void AddAction(base::OnceClosure action) {
    Source()->addEventListener(
        event_type_names::kDragstart,
        MakeGarbageCollected<DragCaptureOnceListener>(std::move(action)), false);
  }

  DragCapturePayloadListener* SetPayload(
      DragCapturePayloadListener::Payload payload) {
    auto* listener = MakeGarbageCollected<DragCapturePayloadListener>(payload);
    Source()->addEventListener(event_type_names::kDragstart, listener, false);
    return listener;
  }

  WebInputEventResult CaptureMove(WebDragStartCapture& capture) {
    return Widget().HandleInputEventWithDragCapture(
        Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(70, 20)),
        GetDocument().Token(), SourceId(), capture);
  }

  // Explicit caller cleanup after the input stack has returned. The capture
  // implementation itself must not invoke this or any dragend/drop callback.
  void EndIsolatedTestDrag() {
    Widget().DragSourceEndedAt(gfx::PointF(70, 20), gfx::PointF(70, 20),
                               ui::mojom::DragOperation::kNone,
                               base::DoNothing());
    EXPECT_FALSE(Widget().DoingDragAndDrop());
  }

  DragCaptureFrameHost frame_host_;
};

TEST_F(WebFrameWidgetDragCaptureSimTest, NativeEmptyDragIsCaptured) {
  LoadDraggables();
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  Press();
  WebDragStartCapture capture;
  CaptureMove(capture);
  EXPECT_EQ(WebDragStartCapture::Outcome::kCaptured, capture.outcome);
  EXPECT_EQ(1, listener->start_count);
  EXPECT_TRUE(listener->trusted);
  EXPECT_TRUE(capture.data.Items().empty());
  EXPECT_EQ(static_cast<DragOperationsMask>(kDragOperationCopy |
                                            kDragOperationMove),
            capture.operations_allowed);
  EXPECT_TRUE(Widget().DoingDragAndDrop());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  EndIsolatedTestDrag();
  auto* click = MakeGarbageCollected<DragCaptureClickListener>();
  GetDocument().getElementById(AtomicString("after"))->addEventListener(
      event_type_names::kClick, click, false);
  Press(gfx::PointF(20, 140));
  Widget().HandleInputEvent(
      Mouse(WebInputEvent::Type::kMouseUp, gfx::PointF(20, 140)));
  EXPECT_EQ(1, click->count);
  EXPECT_TRUE(click->trusted);
}

TEST_F(WebFrameWidgetDragCaptureSimTest, NativeStringItemsAreCopiedExactly) {
  LoadDraggables();
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kStrings);
  Press();
  WebDragStartCapture capture;
  CaptureMove(capture);
  ASSERT_EQ(WebDragStartCapture::Outcome::kCaptured, capture.outcome);
  ASSERT_EQ(2u, capture.data.Items().size());
  bool plain = false;
  bool custom = false;
  for (const auto& item : capture.data.Items()) {
    ASSERT_TRUE(std::holds_alternative<WebDragData::StringItem>(item));
    const auto& string = std::get<WebDragData::StringItem>(item);
    if (string.type == "text/plain") {
      plain = true;
      EXPECT_EQ("native-value", string.data);
    } else if (string.type == "application/x-capture-test") {
      custom = true;
      EXPECT_EQ("custom-value", string.data);
    } else {
      ADD_FAILURE() << "Unexpected MIME type";
    }
  }
  EXPECT_TRUE(plain);
  EXPECT_TRUE(custom);
  EXPECT_TRUE(listener->trusted);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetDragCaptureSimTest, NativeNonStringItemIsNotDiscarded) {
  LoadDraggables();
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kFilename);
  Press();
  WebDragStartCapture capture;
  CaptureMove(capture);
  ASSERT_EQ(WebDragStartCapture::Outcome::kCaptured, capture.outcome);
  ASSERT_EQ(1u, capture.data.Items().size());
  ASSERT_TRUE(std::holds_alternative<WebDragData::FilenameItem>(
      capture.data.Items().front()));
  const auto& file =
      std::get<WebDragData::FilenameItem>(capture.data.Items().front());
  EXPECT_EQ("/capture-test/not-a-real-file.txt", file.filename);
  EXPECT_EQ("visible-name.txt", file.display_name);
  EXPECT_TRUE(listener->trusted);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetDragCaptureSimTest, NoNativeStartHasDistinctNoneOutcome) {
  LoadDraggables();
  WebDragStartCapture capture;
  CaptureMove(capture);  // No preceding mouse down.
  EXPECT_EQ(WebDragStartCapture::Outcome::kNone, capture.outcome);
  EXPECT_TRUE(capture.data.Items().empty());
  EXPECT_EQ(kDragOperationNone, capture.operations_allowed);
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
}

TEST_F(WebFrameWidgetDragCaptureSimTest, OwnedWrongSourceNeverSendsBrowserIpc) {
  LoadDraggables();
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kStrings);
  const int expected_other = DOMNodeIds::IdForNode(Other());
  Press();
  WebDragStartCapture capture;
  Widget().HandleInputEventWithDragCapture(
      Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(70, 20)),
      GetDocument().Token(), expected_other, capture);
  EXPECT_EQ(1, listener->start_count);  // Actual native source path ran.
  EXPECT_TRUE(listener->trusted);
  EXPECT_EQ(WebDragStartCapture::Outcome::kRejectedSource, capture.outcome);
  EXPECT_TRUE(capture.data.Items().empty());
  EXPECT_EQ(kDragOperationNone, capture.operations_allowed);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetDragCaptureSimTest,
       OriginalDocumentTokenIsRequiredAfterSameFrameNavigation) {
  LoadDraggables();
  const DocumentToken original_document = GetDocument().Token();
  LocalFrame* original_frame = MainFrame().GetFrame();
  {
    SimRequest request("https://example.com/replacement.html", "text/html");
    LoadURL("https://example.com/replacement.html");
    request.Complete("<div id=source draggable=true>replacement</div>");
    Compositor().BeginFrame();
  }
  EXPECT_EQ(original_frame, MainFrame().GetFrame());
  ASSERT_NE(original_document, GetDocument().Token());
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kStrings);
  WebDragStartCapture capture;
  EXPECT_EQ(WebInputEventResult::kHandledSuppressed,
            Widget().HandleInputEventWithDragCapture(
                Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(70, 20)),
                original_document, SourceId(), capture));
  EXPECT_EQ(WebDragStartCapture::Outcome::kRejectedSource, capture.outcome);
  EXPECT_EQ(0, listener->start_count);
  EXPECT_FALSE(Widget().DoingDragAndDrop());
}

TEST_F(WebFrameWidgetDragCaptureSimTest,
       NestedCaptureIsSuppressedWithoutReplacingOuterCapture) {
  LoadDraggables();
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  WebDragStartCapture inner;
  AddAction(base::BindLambdaForTesting([&] {
    EXPECT_EQ(WebInputEventResult::kHandledSuppressed, CaptureMove(inner));
  }));
  Press();
  WebDragStartCapture outer;
  CaptureMove(outer);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, inner.outcome);
  EXPECT_EQ(WebDragStartCapture::Outcome::kCaptured, outer.outcome);
  EXPECT_EQ(1, listener->start_count);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetDragCaptureSimTest, OrdinaryNestedInputInterruptsCapture) {
  LoadDraggables();
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  AddAction(base::BindLambdaForTesting([&] {
    WebKeyboardEvent event(WebInputEvent::Type::kKeyUp,
                           WebInputEvent::kNoModifiers,
                           WebInputEvent::GetStaticTimeStampForTests());
    Widget().HandleInputEvent(WebCoalescedInputEvent(event, ui::LatencyInfo()));
  }));
  Press();
  WebDragStartCapture capture;
  CaptureMove(capture);
  EXPECT_EQ(1, listener->start_count);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, capture.outcome);
  EXPECT_TRUE(capture.data.Items().empty());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);  // Resumed outer event cannot go to OS.
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetDragCaptureSimTest,
       NestedUserDragRetainsBrowserIpcAndIsNotCancelledByOuterCall) {
  LoadDraggables();
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  AddAction(base::BindLambdaForTesting([&] {
    Press(gfx::PointF(170, 20));
    Widget().HandleInputEvent(
        Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(220, 20)));
  }));
  Press();
  WebDragStartCapture capture;
  CaptureMove(capture);
  EXPECT_EQ(1, listener->start_count);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, capture.outcome);
  EXPECT_TRUE(capture.data.Items().empty());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(1, frame_host_.start_count);  // Nested ordinary start uses old IPC.
  EXPECT_TRUE(Widget().DoingDragAndDrop());  // Outer did not call native end.
  EndIsolatedTestDrag();  // Explicitly ends the isolated test's nested drag.
}

TEST_F(WebFrameWidgetDragCaptureSimTest,
       OrdinaryInputOnAnotherWidgetAlsoInterruptsCapture) {
  LoadDraggables();
  frame_test_helpers::WebViewHelper other_view;
  other_view.Initialize();
  auto* other_widget = other_view.GetWebView()->MainFrameViewWidget();
  AddAction(base::BindLambdaForTesting([&] {
    WebKeyboardEvent event(WebInputEvent::Type::kKeyUp,
                           WebInputEvent::kNoModifiers,
                           WebInputEvent::GetStaticTimeStampForTests());
    other_widget->HandleInputEvent(
        WebCoalescedInputEvent(event, ui::LatencyInfo()));
  }));
  Press();
  WebDragStartCapture capture;
  CaptureMove(capture);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, capture.outcome);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetDragCaptureSimTest, StandardUncapturedDragStillSendsIpc) {
  LoadDraggables();
  auto* listener = SetPayload(DragCapturePayloadListener::Payload::kStrings);
  Press();
  Widget().HandleInputEvent(
      Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(70, 20)));
  EXPECT_EQ(1, listener->start_count);
  EXPECT_TRUE(listener->trusted);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(1, frame_host_.start_count);
  EXPECT_EQ(2u, frame_host_.last_data.Items().size());
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetDragCaptureSimTest, CloseInvalidatesCaptureWithoutRestore) {
  LoadDraggables();
  WeakPersistent<WebFrameWidgetImpl> old_widget(&Widget());
  AddAction(base::BindLambdaForTesting([&] { WebViewHelper().Reset(); }));
  Press();
  WebDragStartCapture capture;
  CaptureMove(capture);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, capture.outcome);
  EXPECT_TRUE(capture.data.Items().empty());
  if (old_widget)
    EXPECT_FALSE(old_widget->LocalRoot());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  // Do not touch the detached frame/widget or call native cancellation here.
}

TEST_F(WebFrameWidgetDragCaptureSimTest,
       CloseDoesNotLetOldScopeConsumeNewWidgetsOrdinaryDrag) {
  LoadDraggables();
  DragCaptureFrameHost new_host;
  frame_test_helpers::TestWebFrameClient new_client;
  new_host.Init(new_client.GetRemoteNavigationAssociatedInterfaces());
  frame_test_helpers::WebViewHelper new_view;
  new_view.Initialize(&new_client);
  frame_test_helpers::LoadHTMLString(
      new_view.LocalMainFrame(),
      "<div draggable=true style='width:100px;height:100px'>new</div>",
      WebURL(KURL("https://example.com/new-widget.html")));
  auto* new_widget = new_view.GetWebView()->MainFrameViewWidget();
  new_widget->Resize(gfx::Size(300, 200));
  new_widget->SetFocus(true);
  new_widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  AddAction(base::BindLambdaForTesting([&] {
    WebViewHelper().Reset();
    new_widget->HandleInputEvent(
        Mouse(WebInputEvent::Type::kMouseDown, gfx::PointF(20, 20)));
    new_widget->HandleInputEvent(
        Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(70, 20)));
  }));
  Press();
  WebDragStartCapture capture;
  CaptureMove(capture);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, capture.outcome);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  EXPECT_EQ(1, new_host.start_count);
  EXPECT_TRUE(new_widget->DoingDragAndDrop());
  new_widget->DragSourceEndedAt(gfx::PointF(70, 20), gfx::PointF(70, 20),
                                ui::mojom::DragOperation::kNone,
                                base::DoNothing());
}

namespace {
class OwnedInputEventCounter final : public NativeEventListener {
 public:
  void Invoke(ExecutionContext*, Event* event) override {
    ++count;
    all_trusted &= event->isTrusted();
  }
  int count = 0;
  bool all_trusted = true;
};
}  // namespace

class WebFrameWidgetOwnedPressSimTest
    : public WebFrameWidgetDragCaptureSimTest {
 protected:
  WebOwnedMouseInput Prepare(int id = 0) {
    return Widget().CreateOwnedMouseInput(GetDocument().Token(),
                                           id ? id : SourceId());
  }
  WebInputEventResult Down(const WebOwnedMouseInput& handle) {
    WebDragStartCapture capture;
    return Widget().HandleInputEventWithOwnedDragCapture(
        Mouse(WebInputEvent::Type::kMouseDown, gfx::PointF(20, 20)), handle,
        capture);
  }
  WebDragStartCapture Move(const WebOwnedMouseInput& handle) {
    WebDragStartCapture capture;
    Widget().HandleInputEventWithOwnedDragCapture(
        Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(70, 20)), handle,
        capture);
    return capture;
  }
  OwnedInputEventCounter* Count(Element* element, const AtomicString& type) {
    auto* count = MakeGarbageCollected<OwnedInputEventCounter>();
    element->addEventListener(type, count, false);
    return count;
  }
  void CheckNormalClick() {
    auto* button = GetDocument().getElementById(AtomicString("after"));
    auto* clicks = Count(button, event_type_names::kClick);
    Press(gfx::PointF(20, 140));
    Widget().HandleInputEvent(
        Mouse(WebInputEvent::Type::kMouseUp, gfx::PointF(20, 140)));
    EXPECT_EQ(1, clicks->count);
    EXPECT_TRUE(clicks->all_trusted);
  }
  bool Pressed() { return GetDocument().GetFrame()->GetEventHandler().MousePressed(); }
};

TEST_F(WebFrameWidgetOwnedPressSimTest, CancelBeforeFirstMoveIsNotMouseUpClick) {
  LoadDraggables();
  auto* clicks = Count(Source(), event_type_names::kClick);
  auto* cancels = Count(Source(), event_type_names::kPointercancel);
  auto* starts = SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto handle = Prepare();
  ASSERT_FALSE(handle.IsNull());
  Down(handle);
  ASSERT_TRUE(Pressed());
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
            Widget().ReleaseOwnedMouseInput(handle));
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_EQ(0, clicks->count);
  EXPECT_EQ(1, cancels->count);
  EXPECT_TRUE(cancels->all_trusted);
  EXPECT_EQ(0, starts->start_count);
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kAlreadyConsumed,
            Widget().ReleaseOwnedMouseInput(handle));
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, Move(handle).outcome);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, EmptyNativeCaptureEndsExactlyOnce) {
  LoadDraggables();
  auto* starts = SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto* ends = Count(Source(), event_type_names::kDragend);
  auto handle = Prepare();
  Down(handle);
  auto capture = Move(handle);
  ASSERT_EQ(WebDragStartCapture::Outcome::kCaptured, capture.outcome);
  EXPECT_TRUE(capture.data.Items().empty());
  EXPECT_TRUE(starts->trusted);
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
            Widget().ReleaseOwnedMouseInput(handle));
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_EQ(1, ends->count);
  EXPECT_TRUE(ends->all_trusted);
  EXPECT_FALSE(GetDocument().GetPage()->GetDragController().GetDragState().drag_src_);
  EXPECT_FALSE(GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_);
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kAlreadyConsumed,
            Widget().ReleaseOwnedMouseInput(handle));
  EXPECT_EQ(1, ends->count);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, SameNodeAndTimestampCannotClaimNewPress) {
  LoadDraggables();
  SetPayload(DragCapturePayloadListener::Payload::kStrings);
  auto old = Prepare();
  Down(old);
  // All Mouse() calls use the same static timestamp, node, coordinates,
  // pointer and button. The intervening real release permits another press.
  Widget().HandleInputEvent(
      Mouse(WebInputEvent::Type::kMouseUp, gfx::PointF(20, 20)));
  Press();
  Widget().HandleInputEvent(
      Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(70, 20)));
  Persistent<DataTransfer> user_transfer(
      GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
  ASSERT_TRUE(user_transfer);
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kSuperseded,
            Widget().ReleaseOwnedMouseInput(old));
  EXPECT_TRUE(Pressed());
  EXPECT_TRUE(Widget().DoingDragAndDrop());
  EXPECT_EQ(user_transfer.Get(), GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(1, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, PreparedHandleCannotStealInterveningUserPress) {
  LoadDraggables();
  auto prepared = Prepare();
  Press();
  EXPECT_EQ(WebInputEventResult::kHandledSuppressed, Down(prepared));
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
            Widget().ReleaseOwnedMouseInput(prepared));
  EXPECT_TRUE(Pressed());
  // Explicitly release the test's ordinary user press; old claim did not.
  Widget().HandleInputEvent(
      Mouse(WebInputEvent::Type::kMouseUp, gfx::PointF(20, 20)));
}

TEST_F(WebFrameWidgetOwnedPressSimTest, InterruptedByKeyUpStillReleasesOwnDrag) {
  LoadDraggables();
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto* ends = Count(Source(), event_type_names::kDragend);
  AddAction(base::BindLambdaForTesting([&] {
    WebKeyboardEvent key(WebInputEvent::Type::kKeyUp,
                         WebInputEvent::kNoModifiers,
                         WebInputEvent::GetStaticTimeStampForTests());
    Widget().HandleInputEvent(WebCoalescedInputEvent(key, ui::LatencyInfo()));
  }));
  auto handle = Prepare();
  Down(handle);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, Move(handle).outcome);
  ASSERT_TRUE(Widget().DoingDragAndDrop());
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
            Widget().ReleaseOwnedMouseInput(handle));
  EXPECT_EQ(1, ends->count);
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_FALSE(Pressed());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, RejectedAncestorSourceIsStillOwnInput) {
  LoadDraggables();
  Source()->SetInnerHTMLWithoutTrustedTypes(
      "<span id=ownedchild style='display:block;width:100px;height:100px'></span>");
  Widget().UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  auto* child = GetDocument().getElementById(AtomicString("ownedchild"));
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto* ends = Count(Source(), event_type_names::kDragend);
  auto handle = Prepare(DOMNodeIds::IdForNode(child));
  Down(handle);
  // The native DHTML source is the draggable ancestor, not the observed child.
  EXPECT_EQ(WebDragStartCapture::Outcome::kRejectedSource, Move(handle).outcome);
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
            Widget().ReleaseOwnedMouseInput(handle));
  EXPECT_EQ(1, ends->count);
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_FALSE(Pressed());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, CancelFromPointerDownCannotDispatchMouseDownOrRepress) {
  LoadDraggables();
  auto handle = Prepare();
  auto* downs = Count(Source(), event_type_names::kMousedown);
  auto* starts = SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  Source()->addEventListener(event_type_names::kPointerdown,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
                  Widget().ReleaseOwnedMouseInput(handle));
      })), false);
  // WidgetEventHandler consumes MouseDown through a void handler and reports
  // kHandledSystem. The owned capture outcome, not that generic classification,
  // must report cancellation of the input that reached pointerdown.
  WebDragStartCapture cancelled_down;
  const auto dispatched = Widget().HandleInputEventWithOwnedDragCapture(
      Mouse(WebInputEvent::Type::kMouseDown, gfx::PointF(20, 20)), handle,
      cancelled_down);
  EXPECT_EQ(WebInputEventResult::kHandledSystem, dispatched);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, cancelled_down.outcome);
  EXPECT_EQ(0, downs->count);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, Move(handle).outcome);
  EXPECT_EQ(0, starts->start_count);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, CancelFromDragStartCannotResumeOrReachOs) {
  LoadDraggables();
  auto handle = Prepare();
  auto* starts = SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto* ends = Count(Source(), event_type_names::kDragend);
  AddAction(base::BindLambdaForTesting([&] {
    EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
              Widget().ReleaseOwnedMouseInput(handle));
  }));
  Down(handle);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, Move(handle).outcome);
  EXPECT_EQ(1, starts->start_count);
  EXPECT_TRUE(starts->trusted);
  EXPECT_EQ(0, ends->count);  // Native drag never started.
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_FALSE(GetDocument().GetPage()->GetDragController().GetDragState().drag_src_);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, NestedUserDragAndDataTransferSurviveOldContinuation) {
  LoadDraggables();
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  Persistent<DataTransfer> user_transfer;
  AddAction(base::BindLambdaForTesting([&] {
    Press(gfx::PointF(170, 20));
    Widget().HandleInputEvent(
        Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(220, 20)));
    user_transfer = GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get();
  }));
  auto handle = Prepare();
  Down(handle);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, Move(handle).outcome);
  ASSERT_TRUE(user_transfer);
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kSuperseded,
            Widget().ReleaseOwnedMouseInput(handle));
  auto& drag = GetDocument().GetPage()->GetDragController().GetDragState();
  EXPECT_EQ(user_transfer.Get(), drag.drag_data_transfer_.Get());
  EXPECT_EQ(Other(), drag.drag_src_.Get());
  EXPECT_TRUE(Pressed());
  EXPECT_TRUE(Widget().DoingDragAndDrop());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(1, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, DragEndReentryCannotClearNewUsersState) {
  LoadDraggables();
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto* ends = Count(Source(), event_type_names::kDragend);
  Persistent<DataTransfer> user_transfer;
  Source()->addEventListener(event_type_names::kDragend,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        Press(gfx::PointF(170, 20));
        Widget().HandleInputEvent(
            Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(220, 20)));
        user_transfer = GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get();
      })), false);
  auto handle = Prepare();
  Down(handle);
  ASSERT_EQ(WebDragStartCapture::Outcome::kCaptured, Move(handle).outcome);
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
            Widget().ReleaseOwnedMouseInput(handle));
  ASSERT_TRUE(user_transfer);
  auto& drag = GetDocument().GetPage()->GetDragController().GetDragState();
  EXPECT_EQ(1, ends->count);
  EXPECT_TRUE(ends->all_trusted);
  EXPECT_EQ(Other(), drag.drag_src_.Get());
  EXPECT_EQ(user_transfer.Get(), drag.drag_data_transfer_.Get());
  EXPECT_TRUE(Pressed());
  EXPECT_TRUE(Widget().DoingDragAndDrop());
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kAlreadyConsumed,
            Widget().ReleaseOwnedMouseInput(handle));
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(1, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, OrdinaryMoveCannotBeClaimedByOriginalHeldPress) {
  LoadDraggables();
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto handle = Prepare();
  Down(handle);
  // No second press: ordinary input initiates a native drag on the held stream.
  Widget().HandleInputEvent(
      Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(70, 20)));
  Persistent<DataTransfer> user_transfer(
      GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
  ASSERT_TRUE(user_transfer);
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kSuperseded,
            Widget().ReleaseOwnedMouseInput(handle));
  EXPECT_EQ(user_transfer.Get(), GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
  EXPECT_TRUE(Widget().DoingDragAndDrop());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(1, frame_host_.start_count);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetOwnedPressSimTest, PointerCancelContinuationPreservesNewUsersCapture) {
  LoadDraggables();
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto handle = Prepare();
  Other()->addEventListener(event_type_names::kPointerdown,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        GetDocument().GetFrame()->GetEventHandler().SetPointerCapture(
            PointerEventFactory::kMouseId, Other());
      })), false);
  Source()->addEventListener(event_type_names::kPointercancel,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
                  Widget().ReleaseOwnedMouseInput(handle));
        Press(gfx::PointF(170, 20));
      })), false);
  Down(handle);
  EXPECT_EQ(WebDragStartCapture::Outcome::kInterrupted, Move(handle).outcome);
  EXPECT_TRUE(Pressed());
  EXPECT_TRUE(GetDocument().GetFrame()->GetEventHandler().HasPointerCapture(
      PointerEventFactory::kMouseId, Other()));
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  // The fixture releases the new user's press only after assertions.
  Widget().HandleInputEvent(
      Mouse(WebInputEvent::Type::kMouseUp, gfx::PointF(170, 20)));
}

// Additional lifecycle RED: same-frame commit can reuse both Page and widget.
TEST_F(WebFrameWidgetOwnedPressSimTest, NewDocumentCannotInheritOwnedNativeDrag) {
  LoadDraggables();
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto* ends = Count(Source(), event_type_names::kDragend);
  auto handle = Prepare();
  Down(handle);
  ASSERT_EQ(WebDragStartCapture::Outcome::kCaptured, Move(handle).outcome);
  LocalFrame* original_frame = MainFrame().GetFrame();
  {
    SimRequest replacement("https://example.com/owned-replacement.html", "text/html");
    LoadURL("https://example.com/owned-replacement.html");
    replacement.Complete(R"HTML(
      <style>body{margin:0}#source{width:100px;height:100px}</style>
      <div id=source draggable=true></div>
      <button id=after style='position:absolute;left:0;top:130px'>after</button>
    )HTML");
    Compositor().BeginFrame();
  }
  ASSERT_EQ(original_frame, MainFrame().GetFrame());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_FALSE(GetDocument().GetPage()->GetDragController().did_initiate_drag());
  EXPECT_FALSE(Pressed());
  EXPECT_EQ(0, ends->count);  // Document retirement does not dispatch old end.
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kAlreadyConsumed,
            Widget().ReleaseOwnedMouseInput(handle));
  EXPECT_FALSE(Prepare().IsNull());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(0, frame_host_.start_count);
  CheckNormalClick();
}

class WebFrameWidgetSimTest : public SimTest {
 protected:
  bool IsFullscreenGranted() {
    return WebView().MainFrameViewWidget()->IsFullscreenGranted();
  }
};

// Tests that if a WebView is auto-resized, the associated
// WebFrameWidgetImpl requests a new viz::LocalSurfaceId to be allocated on the
// impl thread.
// Private RED preparation: existing real native target entry points, not JS
// DragEvent/DataTransfer construction. Not applied, compiled or executed yet.
namespace {
class OwnedTargetAcceptListener final : public NativeEventListener {
 public:
  void Invoke(ExecutionContext*, Event* event) override {
    all_trusted &= event->isTrusted();
    if (event->type() == event_type_names::kDrop)
      ++drops;
    event->preventDefault();
    To<DragEvent>(event)->dataTransfer()->setDropEffect(AtomicString("copy"));
  }
  int drops = 0;
  bool all_trusted = true;
};
}  // namespace

class WebFrameWidgetOwnedTargetRedSimTest
    : public WebFrameWidgetOwnedPressSimTest {
 protected:
  WebFrameWidget& TargetWidget() { return Widget(); }
  void LoadTargets() {
    SimRequest request("https://example.com/owned-target.html", "text/html");
    LoadURL("https://example.com/owned-target.html");
    request.Complete(R"HTML(
      <!doctype html><style>
        body { margin:0 }
        div { position:absolute; top:0; width:100px; height:100px; background:gray }
        #source{left:0} #other{left:150px} #a{left:300px} #b{left:450px}
      </style>
      <div id=source draggable=true></div><div id=other draggable=true></div>
      <div id=a></div><div id=b></div>
      <button id=after style='position:absolute;left:0;top:130px'>after</button>
    )HTML");
    Widget().Resize(gfx::Size(800, 600));
    Compositor().BeginFrame();
    GetPage().SetFocused(true);
  }
  Element* A() { return GetDocument().getElementById(AtomicString("a")); }
  Element* B() { return GetDocument().getElementById(AtomicString("b")); }
  OwnedTargetAcceptListener* Accept(Element* target) {
    auto* listener = MakeGarbageCollected<OwnedTargetAcceptListener>();
    for (const auto& type : {event_type_names::kDragenter,
                             event_type_names::kDragover,
                             event_type_names::kDrop})
      target->addEventListener(type, listener, false);
    return listener;
  }
  bool EnterAndOver(const WebDragData& data, const gfx::PointF& point) {
    bool entered = false, over = false, accepted = false;
    TargetWidget().DragTargetDragEnter(
        data, point, point, static_cast<DragOperationsMask>(kDragOperationCopy | kDragOperationMove), 0,
        base::BindLambdaForTesting([&](ui::mojom::DragOperation, bool) {
          entered = true;
        }));
    TargetWidget().DragTargetDragOver(
        point, point, static_cast<DragOperationsMask>(kDragOperationCopy | kDragOperationMove), 0,
        base::BindLambdaForTesting([&](ui::mojom::DragOperation op, bool handled) {
          over = true;
          accepted = op != ui::mojom::DragOperation::kNone && handled;
        }));
    EXPECT_TRUE(entered);
    EXPECT_TRUE(over);
    EXPECT_TRUE(accepted);
    return entered && over && accepted;
  }
  bool StartRealUserB(const WebOwnedMouseInput& old_owner, WebDragData& data) {
    const auto released = Widget().ReleaseOwnedMouseInput(old_owner);
    EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased, released);
    if (released != WebOwnedMouseInputReleaseResult::kReleased)
      return false;
    Other()->addEventListener(
        event_type_names::kDragstart,
        MakeGarbageCollected<DragCapturePayloadListener>(
            DragCapturePayloadListener::Payload::kStrings), false);
    Press(gfx::PointF(170, 20));
    Widget().HandleInputEvent(
        Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(220, 20)));
    // Drain the actual native StartDragging IPC into the existing fake host.
    // Its payload is not fabricated by this test or provided to product code.
    base::RunLoop().RunUntilIdle();
    EXPECT_EQ(1, frame_host_.start_count);
    if (frame_host_.start_count != 1)
      return false;
    data = frame_host_.last_data;
    EXPECT_FALSE(data.Items().empty());
    if (data.Items().empty())
      return false;
    return EnterAndOver(data, gfx::PointF(470, 20));
  }
};

TEST_F(WebFrameWidgetOwnedTargetRedSimTest,
       OldEnterContinuationMustNotReplaceNewUsersTarget) {
  LoadTargets();
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto* a_events = Accept(A());
  auto* b_events = Accept(B());
  auto owner = Prepare();
  Down(owner);
  auto captured = Move(owner);
  ASSERT_EQ(WebDragStartCapture::Outcome::kCaptured, captured.outcome);
  WebDragData user_data;
  bool user_started = false;
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(
          base::BindLambdaForTesting([&] {
            user_started = StartRealUserB(owner, user_data);
          })), false);
  TargetWidget().DragTargetDragEnter(
      captured.data, gfx::PointF(320, 20), gfx::PointF(320, 20),
      captured.operations_allowed, 0,
      base::BindLambdaForTesting([](ui::mojom::DragOperation, bool) {}));
  ASSERT_TRUE(user_started) << "Setup: real user B IPC/payload/accepted target required";
  TargetWidget().DragTargetDrop(user_data, gfx::PointF(470, 20), gfx::PointF(470, 20),
                          0, base::DoNothing());
  EXPECT_EQ(0, a_events->drops);
  EXPECT_EQ(1, b_events->drops);
  EXPECT_TRUE(b_events->all_trusted);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetOwnedTargetRedSimTest,
       OldLeaveCleanupMustNotClearNewUsersTarget) {
  LoadTargets();
  SetPayload(DragCapturePayloadListener::Payload::kEmpty);
  auto* a_events = Accept(A());
  auto* b_events = Accept(B());
  auto owner = Prepare();
  Down(owner);
  auto captured = Move(owner);
  ASSERT_EQ(WebDragStartCapture::Outcome::kCaptured, captured.outcome);
  ASSERT_TRUE(EnterAndOver(captured.data, gfx::PointF(320, 20)));
  WebDragData user_data;
  bool user_started = false;
  A()->addEventListener(event_type_names::kDragleave,
      MakeGarbageCollected<DragCaptureOnceListener>(
          base::BindLambdaForTesting([&] {
            user_started = StartRealUserB(owner, user_data);
          })), false);
  TargetWidget().DragTargetDragLeave(gfx::PointF(320, 20), gfx::PointF(320, 20));
  ASSERT_TRUE(user_started) << "Setup: real user B IPC/payload/accepted target required";
  TargetWidget().DragTargetDrop(user_data, gfx::PointF(470, 20), gfx::PointF(470, 20),
                          0, base::DoNothing());
  EXPECT_EQ(0, a_events->drops);
  EXPECT_EQ(1, b_events->drops);
  EXPECT_TRUE(b_events->all_trusted);
  EndIsolatedTestDrag();
}

namespace {
class OwnedDropEndFacts final : public NativeEventListener {
 public:
  void Invoke(ExecutionContext*, Event* event) override {
    ++count; trusted &= event->isTrusted();
    auto* drag = To<DragEvent>(event);
    operation = drag->dataTransfer()->dropEffect();
    x = drag->clientX(); y = drag->clientY();
  }
  int count = 0;
  bool trusted = true;
  String operation;
  double x = 0, y = 0;
};
class OwnedMoveAccept final : public NativeEventListener {
 public:
  explicit OwnedMoveAccept(bool none_on_drop = false)
      : none_on_drop_(none_on_drop) {}
  void Invoke(ExecutionContext*, Event* event) override {
    trusted &= event->isTrusted();
    event->preventDefault();
    const bool dropping = event->type() == event_type_names::kDrop;
    if (dropping) ++drops;
    To<DragEvent>(event)->dataTransfer()->setDropEffect(
        AtomicString(dropping && none_on_drop_ ? "none" : "move"));
  }
  int drops = 0;
  bool trusted = true;
 private:
  bool none_on_drop_;
};
class OwnedDropOrder final : public NativeEventListener {
 public:
  void Invoke(ExecutionContext*, Event* event) override {
    order.push_back(event->type());
  }
  Vector<AtomicString> order;
};
}  // namespace

class WebFrameWidgetOwnedLocalDropSimTest
    : public WebFrameWidgetOwnedTargetRedSimTest {
 protected:
  bool Begin(WebOwnedMouseInput& owner) {
    SetPayload(DragCapturePayloadListener::Payload::kEmpty);
    owner = Prepare();
    if (owner.IsNull()) return false;
    Down(owner);
    auto capture = Move(owner);
    EXPECT_EQ(WebDragStartCapture::Outcome::kCaptured, capture.outcome);
    EXPECT_TRUE(capture.data.Items().empty());
    captured_data_ = capture.data;
    return capture.outcome == WebDragStartCapture::Outcome::kCaptured &&
           capture.data.Items().empty();
  }
  WebOwnedDropResult Drop(const WebOwnedMouseInput& owner) {
    return DropOwnedDragToElement(MainFrame(), owner, DOMNodeIds::IdForNode(A()),
                                  gfx::PointF(320, 20), gfx::PointF(320, 20));
  }
  OwnedDropEndFacts* EndFacts() {
    auto* facts = MakeGarbageCollected<OwnedDropEndFacts>();
    Source()->addEventListener(event_type_names::kDragend, facts, false);
    return facts;
  }
  bool StartUserBAfterConsumed(WebDragData& data) {
    Other()->addEventListener(event_type_names::kDragstart,
        MakeGarbageCollected<DragCapturePayloadListener>(
            DragCapturePayloadListener::Payload::kStrings), false);
    Press(gfx::PointF(170, 20));
    Widget().HandleInputEvent(Mouse(WebInputEvent::Type::kMouseMove,
                                   gfx::PointF(220, 20)));
    base::RunLoop().RunUntilIdle();
    EXPECT_EQ(1, frame_host_.start_count);
    if (frame_host_.start_count != 1) return false;
    data = frame_host_.last_data;
    EXPECT_FALSE(data.Items().empty());
    return !data.Items().empty() && EnterAndOver(data, gfx::PointF(470, 20));
  }
  WebDragData captured_data_;
};

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, EmptyNativePayloadDropsOnceAndEndsWithCopy) {
  LoadTargets();
  auto* accepted = Accept(A());
  auto* ends = EndFacts();
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  EXPECT_EQ(WebOwnedDropResult::Outcome::kDispatched, result.outcome);
  EXPECT_TRUE(result.drop_dispatch_started);
  EXPECT_TRUE(result.handled_by_page);
  EXPECT_EQ(ui::mojom::DragOperation::kCopy, result.operation);
  EXPECT_EQ(1, accepted->drops);
  EXPECT_TRUE(accepted->all_trusted);
  EXPECT_EQ(1, ends->count);
  EXPECT_TRUE(ends->trusted);
  EXPECT_EQ("copy", ends->operation);
  EXPECT_EQ(320, ends->x);
  EXPECT_EQ(20, ends->y);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_FALSE(Drop(owner).drop_dispatch_started);
  EXPECT_EQ(1, accepted->drops);
  EXPECT_EQ(1, ends->count);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, OverOnlyAcceptanceUsesNativeMoveEffect) {
  LoadTargets();
  auto* accepted = MakeGarbageCollected<OwnedMoveAccept>();
  A()->addEventListener(event_type_names::kDragover, accepted, false);
  A()->addEventListener(event_type_names::kDrop, accepted, false);
  auto* enters = Count(A(), event_type_names::kDragenter);
  auto* ends = EndFacts();
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  EXPECT_EQ(1, enters->count);
  EXPECT_TRUE(result.drop_dispatch_started);
  EXPECT_TRUE(result.handled_by_page);
  EXPECT_EQ(ui::mojom::DragOperation::kMove, result.operation);
  EXPECT_EQ(1, accepted->drops);
  EXPECT_EQ(1, ends->count);
  EXPECT_EQ("move", ends->operation);
  EXPECT_TRUE(accepted->trusted && ends->trusted);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, DropMayRejectNegotiatedEffectWithoutReplay) {
  LoadTargets();
  auto* accepted = MakeGarbageCollected<OwnedMoveAccept>(true);
  A()->addEventListener(event_type_names::kDragover, accepted, false);
  A()->addEventListener(event_type_names::kDrop, accepted, false);
  auto* ends = EndFacts();
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  EXPECT_TRUE(result.drop_dispatch_started);
  EXPECT_EQ(ui::mojom::DragOperation::kNone, result.operation);
  EXPECT_EQ("none", ends->operation);
  EXPECT_EQ(1, ends->count);
  EXPECT_FALSE(Drop(owner).drop_dispatch_started);
  EXPECT_EQ(1, accepted->drops);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, EnterInterruptionPreservesRealUsersTarget) {
  LoadTargets();
  auto* a = Accept(A());
  auto* b = Accept(B());
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  WebDragData user_data;
  bool user_started = false;
  Persistent<DataTransfer> user_transfer;
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        user_started = StartRealUserB(owner, user_data);
        if (user_started)
          user_transfer = GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get();
      })), false);
  const auto result = Drop(owner);
  ASSERT_TRUE(user_started) << "Real B IPC, payload and accepted target required";
  ASSERT_TRUE(user_transfer);
  EXPECT_TRUE(Pressed());
  EXPECT_TRUE(Widget().DoingDragAndDrop());
  EXPECT_EQ(Other(), GetDocument().GetPage()->GetDragController().GetDragState().drag_src_.Get());
  EXPECT_EQ(user_transfer.Get(), GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
  EXPECT_EQ(WebOwnedDropResult::Outcome::kInterrupted, result.outcome);
  EXPECT_FALSE(result.drop_dispatch_started);
  TargetWidget().DragTargetDrop(user_data, gfx::PointF(470, 20),
      gfx::PointF(470, 20), 0, base::DoNothing());
  EXPECT_EQ(0, a->drops);
  EXPECT_EQ(1, b->drops);
  EXPECT_TRUE(b->all_trusted);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, LeaveInterruptionPreservesRealUsersTarget) {
  LoadTargets();
  auto* a = Accept(A());
  auto* b = Accept(B());
  auto* leaves = Count(A(), event_type_names::kDragleave);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  WebDragData user_data;
  bool user_started = false;
  Persistent<DataTransfer> user_transfer;
  A()->addEventListener(event_type_names::kDragleave,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        EXPECT_EQ(WebOwnedMouseInputReleaseResult::kAlreadyConsumed,
                  Widget().ReleaseOwnedMouseInput(owner));
        user_started = StartUserBAfterConsumed(user_data);
        if (user_started)
          user_transfer = GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get();
      })), false);
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
                  Widget().ReleaseOwnedMouseInput(owner));
      })), false);
  const auto result = Drop(owner);
  ASSERT_EQ(1, leaves->count) << "The native cancel leave must actually execute";
  ASSERT_TRUE(user_started) << "Real B IPC, payload and accepted target required";
  ASSERT_TRUE(user_transfer);
  EXPECT_TRUE(Pressed());
  EXPECT_TRUE(Widget().DoingDragAndDrop());
  EXPECT_EQ(Other(), GetDocument().GetPage()->GetDragController().GetDragState().drag_src_.Get());
  EXPECT_EQ(user_transfer.Get(), GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
  EXPECT_EQ(WebOwnedDropResult::Outcome::kInterrupted, result.outcome);
  EXPECT_FALSE(result.drop_dispatch_started);
  TargetWidget().DragTargetDrop(user_data, gfx::PointF(470, 20),
      gfx::PointF(470, 20), 0, base::DoNothing());
  EXPECT_EQ(0, a->drops);
  EXPECT_EQ(1, b->drops);
  EXPECT_TRUE(b->all_trusted);
  EndIsolatedTestDrag();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, CancelFromOverCannotDispatchDropLater) {
  LoadTargets();
  auto* a = Accept(A());
  auto* leaves = Count(A(), event_type_names::kDragleave);
  auto* ends = EndFacts();
  auto* order = MakeGarbageCollected<OwnedDropOrder>();
  Source()->addEventListener(event_type_names::kDrag, order, false);
  Source()->addEventListener(event_type_names::kDragend, order, false);
  A()->addEventListener(event_type_names::kDragleave, order, false);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  A()->addEventListener(event_type_names::kDragover,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        order->order.clear();  // Measure cancellation only, excluding initial drag.
        EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
                  Widget().ReleaseOwnedMouseInput(owner));
      })), false);
  const auto result = Drop(owner);
  EXPECT_EQ(WebOwnedDropResult::Outcome::kInterrupted, result.outcome);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, a->drops);
  EXPECT_EQ(1, leaves->count);
  EXPECT_EQ(1, ends->count);
  EXPECT_EQ("none", ends->operation);
  ASSERT_GE(order->order.size(), 3u);
  EXPECT_EQ(event_type_names::kDrag, order->order[order->order.size() - 3]);
  EXPECT_EQ(event_type_names::kDragleave, order->order[order->order.size() - 2]);
  EXPECT_EQ(event_type_names::kDragend, order->order.back());
  EXPECT_FALSE(Drop(owner).drop_dispatch_started);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, CancelInsideDropRetainsDispatchFactAndNeverRepeats) {
  LoadTargets();
  auto* a = Accept(A());
  auto* leaves = Count(A(), event_type_names::kDragleave);
  auto* ends = EndFacts();
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  A()->addEventListener(event_type_names::kDrop,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
                  Widget().ReleaseOwnedMouseInput(owner));
      })), false);
  const auto result = Drop(owner);
  EXPECT_EQ(WebOwnedDropResult::Outcome::kInterrupted, result.outcome);
  EXPECT_TRUE(result.drop_dispatch_started);
  EXPECT_FALSE(result.handled_by_page);
  EXPECT_EQ(1, a->drops);
  EXPECT_EQ(0, leaves->count);
  EXPECT_EQ(1, ends->count);
  EXPECT_EQ("none", ends->operation);
  EXPECT_FALSE(Drop(owner).drop_dispatch_started);
  EXPECT_EQ(1, a->drops);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, SameHitMovedOutsideObservedDestinationIsRejected) {
  LoadTargets();
  A()->SetInnerHTMLWithoutTrustedTypes(
      "<span id=hit style='display:block;width:100px;height:100px'></span>");
  Compositor().BeginFrame();
  auto* a = Accept(A());
  auto* hit = GetDocument().getElementById(AtomicString("hit"));
  auto* drops = Count(hit, event_type_names::kDrop);
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        MainFrame().ExecuteScript(WebScriptSource(
            "const h=document.getElementById('hit');document.body.append(h);"
            "h.style.cssText='position:fixed;left:300px;top:0;width:100px;height:100px;display:block';"));
      })), false);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  EXPECT_EQ(WebOwnedDropResult::Outcome::kInterrupted, result.outcome);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, drops->count);
  EXPECT_EQ(0, a->drops);
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, EmbeddedFrameOwnerCannotBecomeMainDocumentDropTarget) {
  LoadTargets();
  A()->SetInnerHTMLWithoutTrustedTypes(
      "<iframe style='border:0;width:100px;height:100px' srcdoc='<p>child</p>'></iframe>");
  Compositor().BeginFrame();
  auto* a = Accept(A());
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, a->drops);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, OrdinaryTargetWithoutNewPressStillInvalidatesOldContinuation) {
  LoadTargets();
  auto* a = Accept(A());
  auto* b = Accept(B());
  auto* ends = EndFacts();
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  bool target_started = false;
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        // Deliberately no second mouse press. The ordinary target API itself
        // must revoke the older local target, not merely its source sequence.
        target_started = EnterAndOver(captured_data_, gfx::PointF(470, 20));
      })), false);
  const auto result = Drop(owner);
  ASSERT_TRUE(target_started);
  EXPECT_EQ(WebOwnedDropResult::Outcome::kInterrupted, result.outcome);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, ends->count) << "Old finish must not rebase itself onto B's epoch";
  TargetWidget().DragTargetDrop(captured_data_, gfx::PointF(470, 20),
      gfx::PointF(470, 20), 0, base::DoNothing());
  EXPECT_EQ(0, a->drops);
  EXPECT_EQ(1, b->drops);
  EXPECT_TRUE(b->all_trusted);
  EXPECT_FALSE(Pressed());
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, CloseFromEnterStopsRemainingNativeEvents) {
  LoadTargets();
  Persistent<OwnedInputEventCounter> drops(Count(A(), event_type_names::kDrop));
  Persistent<OwnedDropEndFacts> ends(EndFacts());
  auto* accepted = Accept(A());
  bool closed = false;
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        closed = true;
        WebViewHelper().Reset();
      })), false);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  ASSERT_TRUE(closed);
  EXPECT_EQ(WebOwnedDropResult::Outcome::kInterrupted, result.outcome);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, drops->count);
  EXPECT_EQ(0, ends->count);
  EXPECT_EQ(0, accepted->drops);
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, NewDocumentCannotInheritCapturedDrop) {
  LoadTargets();
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto old_token = GetDocument().Token();
  auto* old_frame = MainFrame().GetFrame();
  SimRequest replacement("https://example.com/drop-new-document.html", "text/html");
  LoadURL("https://example.com/drop-new-document.html");
  replacement.Complete(R"HTML(
    <style>body{margin:0}#source{width:100px;height:100px}#a{position:absolute;left:300px;top:0;width:100px;height:100px}</style>
    <div id=source draggable=true></div><div id=a></div>
    <button id=after style='position:absolute;left:0;top:130px'>after</button>
  )HTML");
  Compositor().BeginFrame();
  ASSERT_EQ(old_frame, MainFrame().GetFrame());
  ASSERT_NE(old_token, GetDocument().Token());
  auto* accepted = Accept(A());
  const auto result = Drop(owner);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, accepted->drops);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}


TEST_F(WebFrameWidgetSimTest, AutoResizeAllocatedLocalSurfaceId) {
  LoadURL("about:blank");
  // Resets CommitState::new_local_surface_id_request.
  Compositor().BeginFrame();

  viz::ParentLocalSurfaceIdAllocator allocator;

  // Enable auto-resize.
  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());
  visual_properties.auto_resize_enabled = true;
  visual_properties.min_size_for_auto_resize = gfx::Size(100, 100);
  visual_properties.max_size_for_auto_resize = gfx::Size(200, 200);
  allocator.GenerateId();
  visual_properties.local_surface_id = allocator.GetCurrentLocalSurfaceId();
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  WebView().MainFrameViewWidget()->UpdateSurfaceAndScreenInfo(
      visual_properties.local_surface_id.value(),
      visual_properties.compositor_viewport_pixel_rect,
      visual_properties.screen_infos);

  EXPECT_EQ(allocator.GetCurrentLocalSurfaceId(),
            WebView().MainFrameViewWidget()->LocalSurfaceIdFromParent());
  EXPECT_FALSE(WebView()
                   .MainFrameViewWidget()
                   ->LayerTreeHostForTesting()
                   ->new_local_surface_id_request_for_testing());

  constexpr gfx::Size size(200, 200);
  WebView().MainFrameViewWidget()->DidAutoResize(size);
  EXPECT_EQ(allocator.GetCurrentLocalSurfaceId(),
            WebView().MainFrameViewWidget()->LocalSurfaceIdFromParent());
  EXPECT_TRUE(WebView()
                  .MainFrameViewWidget()
                  ->LayerTreeHostForTesting()
                  ->new_local_surface_id_request_for_testing());
}

TEST_F(WebFrameWidgetSimTest, ColorGamutChangeTriggersMediaQuery) {
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(R"HTML(
    <script>
      window.__changed = false;
      const mq = window.matchMedia("(color-gamut: p3)");
      mq.addEventListener("change", () => { window.__changed = true; });
    </script>
  )HTML");

  viz::ParentLocalSurfaceIdAllocator allocator;
  allocator.GenerateId();

  VisualProperties visual_properties;
  visual_properties.local_surface_id = allocator.GetCurrentLocalSurfaceId();

  display::ScreenInfo screen_info;
  screen_info.display_color_spaces =
      gfx::DisplayColorSpaces(gfx::ColorSpace::CreateSRGB());
  visual_properties.screen_infos = display::ScreenInfos(screen_info);

  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  WebView().MainFrameViewWidget()->UpdateSurfaceAndScreenInfo(
      visual_properties.local_surface_id.value(),
      visual_properties.compositor_viewport_pixel_rect,
      visual_properties.screen_infos);

  Compositor().BeginFrame();
  test::RunPendingTasks();

  screen_info.display_color_spaces =
      gfx::DisplayColorSpaces(gfx::ColorSpace::CreateDisplayP3D65());
  visual_properties.screen_infos = display::ScreenInfos(screen_info);

  WebView().MainFrameViewWidget()->UpdateSurfaceAndScreenInfo(
      visual_properties.local_surface_id.value(),
      visual_properties.compositor_viewport_pixel_rect,
      visual_properties.screen_infos);

  Compositor().BeginFrame();
  test::RunPendingTasks();

  v8::HandleScope handle_scope(Window().GetIsolate());
  v8::Local<v8::Value> changed = MainFrame().ExecuteScriptAndReturnValue(
      WebScriptSource("window.__changed"));
  EXPECT_TRUE(changed->BooleanValue(Window().GetIsolate()));
}

TEST_F(WebFrameWidgetSimTest, CoalescedFullscreenEnterAndExitRejectsRequest) {
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete("<!DOCTYPE html><div id='target'></div>");
  Compositor().BeginFrame();

  Document& document = GetDocument();
  Element* target = document.getElementById(AtomicString("target"));
  ASSERT_TRUE(target);

  auto* fullscreen_change_listener =
      MakeGarbageCollected<CountingEventListener>();
  document.addEventListener(event_type_names::kFullscreenchange,
                            fullscreen_change_listener, false);
  auto* fullscreen_error_listener =
      MakeGarbageCollected<CountingEventListener>();
  document.addEventListener(event_type_names::kFullscreenerror,
                            fullscreen_error_listener, false);

  LocalFrame::NotifyUserActivation(
      document.GetFrame(), mojom::blink::UserActivationNotificationType::kTest);
  Fullscreen::RequestFullscreen(*target);
  EXPECT_EQ(nullptr, Fullscreen::FullscreenElementFrom(document));

  // Simulate a coalesced false -> true -> false transition arriving in a single
  // VisualProperties update (`is_fullscreen_granted = false`,
  // `fullscreen_grant_count` incremented by 1 for the intermediate entry).
  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());
  visual_properties.new_size_device_px = gfx::Size(800, 600);
  visual_properties.visible_viewport_size_device_px = gfx::Size(800, 600);
  visual_properties.is_fullscreen_granted = false;
  visual_properties.fullscreen_grant_count = 1;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  Compositor().BeginFrame();

  // The intermediate entry was not granted, so the pending request is rejected:
  // no `fullscreenchange` events fired, one `fullscreenerror` event fired,
  // and `FullscreenController` returned to `State::kInitial`.
  EXPECT_EQ(0, fullscreen_change_listener->count());
  EXPECT_EQ(1, fullscreen_error_listener->count());
  EXPECT_EQ(nullptr, Fullscreen::FullscreenElementFrom(document));

  visual_properties.is_fullscreen_granted = true;
  visual_properties.fullscreen_grant_count = 2;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  EXPECT_EQ(nullptr, Fullscreen::FullscreenElementFrom(document));
}

TEST_F(WebFrameWidgetSimTest,
       CoalescedFullscreenExitAndReenterStaysInFullscreen) {
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete("<!DOCTYPE html><div id='target'></div>");
  Compositor().BeginFrame();

  Document& document = GetDocument();
  Element* target = document.getElementById(AtomicString("target"));
  ASSERT_TRUE(target);

  LocalFrame::NotifyUserActivation(
      document.GetFrame(), mojom::blink::UserActivationNotificationType::kTest);
  Fullscreen::RequestFullscreen(*target);

  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());
  visual_properties.new_size_device_px = gfx::Size(800, 600);
  visual_properties.visible_viewport_size_device_px = gfx::Size(800, 600);
  visual_properties.is_fullscreen_granted = true;
  visual_properties.fullscreen_grant_count = 1;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  ASSERT_EQ(target, Fullscreen::FullscreenElementFrom(document));

  // Simulate a coalesced true -> false -> true transition
  // (`is_fullscreen_granted = true`, `fullscreen_grant_count` incremented by 1
  // for the new fullscreen entry). The document must remain in fullscreen
  // rather than getting exited to State::kInitial.
  visual_properties.is_fullscreen_granted = true;
  visual_properties.fullscreen_grant_count = 2;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  EXPECT_EQ(target, Fullscreen::FullscreenElementFrom(document));
  EXPECT_TRUE(IsFullscreenGranted());
}

TEST_F(WebFrameWidgetSimTest,
       PreviousExitUpdateBeforeGrantedReentryCompletesPendingRequest) {
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete("<!DOCTYPE html><div id='target'></div>");
  Compositor().BeginFrame();

  Document& document = GetDocument();
  Element* target = document.getElementById(AtomicString("target"));
  ASSERT_TRUE(target);

  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());
  visual_properties.new_size_device_px = gfx::Size(800, 600);
  visual_properties.visible_viewport_size_device_px = gfx::Size(800, 600);

  // Enter browser-controlled fullscreen without a DOM fullscreen request.
  visual_properties.is_fullscreen_granted = true;
  visual_properties.fullscreen_grant_count = 1;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  ASSERT_TRUE(IsFullscreenGranted());
  ASSERT_EQ(nullptr, Fullscreen::FullscreenElementFrom(document));

  LocalFrame::NotifyUserActivation(
      document.GetFrame(), mojom::blink::UserActivationNotificationType::kTest);
  Fullscreen::RequestFullscreen(*target);

  // Deliver the previous fullscreen exit before the browser's grant callback
  // for the new request.
  visual_properties.is_fullscreen_granted = false;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  test::RunPendingTasks();

  // The post-ack update reports the granted re-entry through the incremented
  // count. The pending request should complete even though the delayed exit
  // reset the controller state before the grant callback arrived.
  visual_properties.is_fullscreen_granted = true;
  visual_properties.fullscreen_grant_count = 2;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  EXPECT_EQ(target, Fullscreen::FullscreenElementFrom(document));
}

TEST_F(WebFrameWidgetSimTest,
       PreviousExitUpdateBeforeFailedReentryRejectsPendingRequest) {
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete("<!DOCTYPE html><div id='target'></div>");
  Compositor().BeginFrame();

  Document& document = GetDocument();
  Element* target = document.getElementById(AtomicString("target"));
  ASSERT_TRUE(target);
  auto* fullscreen_error_listener =
      MakeGarbageCollected<CountingEventListener>();
  document.addEventListener(event_type_names::kFullscreenerror,
                            fullscreen_error_listener, false);

  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());
  visual_properties.new_size_device_px = gfx::Size(800, 600);
  visual_properties.visible_viewport_size_device_px = gfx::Size(800, 600);

  // Enter browser-controlled fullscreen without a DOM fullscreen request.
  visual_properties.is_fullscreen_granted = true;
  visual_properties.fullscreen_grant_count = 1;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);

  LocalFrame::NotifyUserActivation(
      document.GetFrame(), mojom::blink::UserActivationNotificationType::kTest);
  Fullscreen::RequestFullscreen(*target);

  // Deliver the previous fullscreen exit before the browser's grant callback
  // for the new request.
  visual_properties.is_fullscreen_granted = false;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  test::RunPendingTasks();

  // Report that the granted entry was followed by another exit. The pending
  // request should be rejected even though the delayed exit reset the
  // controller state before the grant callback arrived.
  visual_properties.fullscreen_grant_count = 2;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  Compositor().BeginFrame();

  EXPECT_EQ(1, fullscreen_error_listener->count());
  EXPECT_EQ(nullptr, Fullscreen::FullscreenElementFrom(document));
}

// Tests for requesting fullscreen on a new element while the exit from a
// previous fullscreen element is still in flight to the browser. See
// crbug.com/556640930.
class WebFrameWidgetFullscreenReenterTest : public WebFrameWidgetSimTest {
 protected:
  void SetUp() override {
    WebFrameWidgetSimTest::SetUp();

    SimRequest request("https://example.com/test.html", "text/html");
    LoadURL("https://example.com/test.html");
    request.Complete(
        "<!DOCTYPE html><div id='first'></div><div id='second'></div>");
    Compositor().BeginFrame();

    first_ = GetElementById("first");
    second_ = GetElementById("second");
    ASSERT_TRUE(first_);
    ASSERT_TRUE(second_);

    fullscreen_change_listener_ = MakeGarbageCollected<CountingEventListener>();
    GetDocument().addEventListener(event_type_names::kFullscreenchange,
                                   fullscreen_change_listener_, false);
    fullscreen_error_listener_ = MakeGarbageCollected<CountingEventListener>();
    GetDocument().addEventListener(event_type_names::kFullscreenerror,
                                   fullscreen_error_listener_, false);
  }

  std::unique_ptr<frame_test_helpers::TestWebFrameClient>
  CreateWebFrameClientForMainFrame() override {
    auto client = WebFrameWidgetSimTest::CreateWebFrameClientForMainFrame();
    frame_host_.Init(client->GetRemoteNavigationAssociatedInterfaces());
    return client;
  }

  // Requests fullscreen on `element` and waits for the request to reach the
  // browser. The request stays pending until ResolveEnterFullscreen().
  void RequestFullscreen(Element& element) {
    LocalFrame::NotifyUserActivation(
        GetDocument().GetFrame(),
        mojom::blink::UserActivationNotificationType::kTest);
    Fullscreen::RequestFullscreen(element);
    test::RunPendingTasks();
    ASSERT_TRUE(frame_host_.HasPendingEnterFullscreen());
  }

  void ResolveEnterFullscreen(bool granted) {
    frame_host_.ResolveEnterFullscreen(granted);
    // Wait for the mojo response to reach FullscreenController.
    test::RunPendingTasks();
    // A denied request schedules a frame to dispatch `fullscreenerror`.
    if (Compositor().NeedsBeginFrame()) {
      Compositor().BeginFrame();
    }
  }

  // Simulates the browser sending a VisualProperties update with the given
  // fullscreen state.
  void ApplyFullscreenVisualProperties(bool is_fullscreen_granted,
                                       int fullscreen_grant_count) {
    VisualProperties visual_properties;
    visual_properties.screen_infos =
        display::ScreenInfos(display::ScreenInfo());
    visual_properties.new_size_device_px = gfx::Size(800, 600);
    visual_properties.visible_viewport_size_device_px = gfx::Size(800, 600);
    visual_properties.is_fullscreen_granted = is_fullscreen_granted;
    visual_properties.fullscreen_grant_count = fullscreen_grant_count;
    WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
    Compositor().BeginFrame();
  }

  // Enters fullscreen on `first_`, then removes it from the DOM. Blink
  // synchronously clears the fullscreen element and sends ExitFullscreen() to
  // the browser, so on return the exit is still in flight.
  void EnterFullscreenThenRemoveElement() {
    RequestFullscreen(*first_);
    ResolveEnterFullscreen(/*granted=*/true);
    ApplyFullscreenVisualProperties(/*is_fullscreen_granted=*/true,
                                    /*fullscreen_grant_count=*/1);
    ASSERT_EQ(first_, Fullscreen::FullscreenElementFrom(GetDocument()));
    EXPECT_EQ(1, fullscreen_change_listener_->count());

    first_->remove();
    EXPECT_EQ(nullptr, Fullscreen::FullscreenElementFrom(GetDocument()));
    Compositor().BeginFrame();
    EXPECT_EQ(2, fullscreen_change_listener_->count());
  }

  Element* FullscreenElement() {
    return Fullscreen::FullscreenElementFrom(GetDocument());
  }

  DeferredFullscreenLocalFrameHost frame_host_;
  Persistent<Element> first_;
  Persistent<Element> second_;
  Persistent<CountingEventListener> fullscreen_change_listener_;
  Persistent<CountingEventListener> fullscreen_error_listener_;
};

// The exit and the re-entry arrive from the browser as separate
// VisualProperties updates.
TEST_F(WebFrameWidgetFullscreenReenterTest, ReenterWhileExiting) {
  EnterFullscreenThenRemoveElement();

  // Blink must wait for the browser rather than synchronously entering
  // fullscreen and having the late exit unfullscreen `second_`.
  RequestFullscreen(*second_);
  EXPECT_EQ(nullptr, FullscreenElement());

  // The browser grants the request, and the in-flight exit arrives first.
  ResolveEnterFullscreen(/*granted=*/true);
  ApplyFullscreenVisualProperties(/*is_fullscreen_granted=*/false,
                                  /*fullscreen_grant_count=*/1);
  EXPECT_EQ(nullptr, FullscreenElement());
  EXPECT_EQ(2, fullscreen_change_listener_->count());
  EXPECT_EQ(0, fullscreen_error_listener_->count());

  // The re-entry arrives next.
  ApplyFullscreenVisualProperties(/*is_fullscreen_granted=*/true,
                                  /*fullscreen_grant_count=*/2);
  EXPECT_EQ(second_, FullscreenElement());
  EXPECT_TRUE(IsFullscreenGranted());
  EXPECT_EQ(3, fullscreen_change_listener_->count());
  EXPECT_EQ(0, fullscreen_error_listener_->count());
}

// The exit and the re-entry are coalesced into a single VisualProperties update
// (`is_fullscreen_granted` stays true and `fullscreen_grant_count` increments).
TEST_F(WebFrameWidgetFullscreenReenterTest, ReenterWhileExitingCoalesced) {
  EnterFullscreenThenRemoveElement();

  RequestFullscreen(*second_);
  EXPECT_EQ(nullptr, FullscreenElement());

  ResolveEnterFullscreen(/*granted=*/true);
  ApplyFullscreenVisualProperties(/*is_fullscreen_granted=*/true,
                                  /*fullscreen_grant_count=*/2);
  EXPECT_EQ(second_, FullscreenElement());
  EXPECT_TRUE(IsFullscreenGranted());
  EXPECT_EQ(3, fullscreen_change_listener_->count());
  EXPECT_EQ(0, fullscreen_error_listener_->count());
}

// The browser denies the re-entry request before the exit arrives. The request
// is rejected, the exit still completes, and fullscreen can be entered again.
TEST_F(WebFrameWidgetFullscreenReenterTest, ReenterWhileExitingDenied) {
  EnterFullscreenThenRemoveElement();

  RequestFullscreen(*second_);
  ResolveEnterFullscreen(/*granted=*/false);
  EXPECT_EQ(nullptr, FullscreenElement());
  EXPECT_EQ(2, fullscreen_change_listener_->count());
  EXPECT_EQ(1, fullscreen_error_listener_->count());

  // The in-flight exit arrives.
  ApplyFullscreenVisualProperties(/*is_fullscreen_granted=*/false,
                                  /*fullscreen_grant_count=*/1);
  EXPECT_EQ(nullptr, FullscreenElement());
  EXPECT_FALSE(IsFullscreenGranted());
  EXPECT_EQ(2, fullscreen_change_listener_->count());
  EXPECT_EQ(1, fullscreen_error_listener_->count());

  // A new request is handled normally.
  RequestFullscreen(*second_);
  ResolveEnterFullscreen(/*granted=*/true);
  ApplyFullscreenVisualProperties(/*is_fullscreen_granted=*/true,
                                  /*fullscreen_grant_count=*/2);
  EXPECT_EQ(second_, FullscreenElement());
  EXPECT_TRUE(IsFullscreenGranted());
  EXPECT_EQ(3, fullscreen_change_listener_->count());
  EXPECT_EQ(1, fullscreen_error_listener_->count());
}

// The exit, re-entry grant, and a subsequent exit all coalesce before a
// VisualProperties update is acknowledged. The re-entry request is rejected,
// both exits are settled, and the controller is left in State::kInitial so
// subsequent requests can proceed.
TEST_F(WebFrameWidgetFullscreenReenterTest,
       ReenterWhileExitingCoalescedWithSecondExit) {
  EnterFullscreenThenRemoveElement();

  RequestFullscreen(*second_);
  EXPECT_EQ(nullptr, FullscreenElement());

  // The browser grants the re-entry request and immediately exits again before
  // VisualProperties can be dispatched.
  ResolveEnterFullscreen(/*granted=*/true);
  ApplyFullscreenVisualProperties(/*is_fullscreen_granted=*/false,
                                  /*fullscreen_grant_count=*/2);
  EXPECT_EQ(nullptr, FullscreenElement());
  EXPECT_FALSE(IsFullscreenGranted());
  EXPECT_EQ(2, fullscreen_change_listener_->count());
  EXPECT_EQ(1, fullscreen_error_listener_->count());

  // A new request is handled normally and can successfully enter fullscreen.
  RequestFullscreen(*second_);
  ResolveEnterFullscreen(/*granted=*/true);
  ApplyFullscreenVisualProperties(/*is_fullscreen_granted=*/true,
                                  /*fullscreen_grant_count=*/3);
  EXPECT_EQ(second_, FullscreenElement());
  EXPECT_TRUE(IsFullscreenGranted());
  EXPECT_EQ(3, fullscreen_change_listener_->count());
  EXPECT_EQ(1, fullscreen_error_listener_->count());
}

TEST_F(WebFrameWidgetSimTest, FrameSinkIdHitTestAPI) {
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <style>
      html, body {
        margin :0px;
        padding: 0px;
      }
      </style>

      <div style='background: green; padding: 100px; margin: 0px;'>
        <iframe style='width: 200px; height: 100px;'
          srcdoc='<body style="margin : 0px; height : 100px; width : 200px;">
          </body>'>
        </iframe>
      </div>

      )HTML");

  gfx::PointF point;
  viz::FrameSinkId main_frame_sink_id =
      WebView().MainFrameViewWidget()->GetFrameSinkIdAtPoint(
          gfx::PointF(10.43, 10.74), &point);
  EXPECT_EQ(WebView().MainFrameViewWidget()->GetFrameSinkId(),
            main_frame_sink_id);
  EXPECT_EQ(gfx::PointF(10.43, 10.74), point);

  // Targeting a child frame should also return the FrameSinkId for the main
  // widget.
  viz::FrameSinkId frame_sink_id =
      WebView().MainFrameViewWidget()->GetFrameSinkIdAtPoint(
          gfx::PointF(150.27, 150.25), &point);
  EXPECT_EQ(main_frame_sink_id, frame_sink_id);
  EXPECT_EQ(gfx::PointF(150.27, 150.25), point);
}

class FrameSinkIdTestPlugin : public FakeWebPlugin {
 public:
  FrameSinkIdTestPlugin(const WebPluginParams& params,
                        viz::FrameSinkId frame_sink_id)
      : FakeWebPlugin(params), frame_sink_id_(frame_sink_id) {}

  viz::FrameSinkId GetFrameSinkId() override { return frame_sink_id_; }

 private:
  viz::FrameSinkId frame_sink_id_;
};

class FrameSinkIdPluginWebFrameClient
    : public frame_test_helpers::TestWebFrameClient {
 public:
  explicit FrameSinkIdPluginWebFrameClient(viz::FrameSinkId frame_sink_id)
      : frame_sink_id_(frame_sink_id) {}

  WebPlugin* CreatePlugin(const WebPluginParams& params) override {
    return new FrameSinkIdTestPlugin(params, frame_sink_id_);
  }

 private:
  viz::FrameSinkId frame_sink_id_;
};

class WebFrameWidgetPluginHitTestTest : public SimTest {
 public:
  std::unique_ptr<frame_test_helpers::TestWebFrameClient>
  CreateWebFrameClientForMainFrame() override {
    return std::make_unique<FrameSinkIdPluginWebFrameClient>(
        plugin_frame_sink_id_);
  }

 protected:
  viz::FrameSinkId plugin_frame_sink_id_{42, 42};
  ScopedFakePluginRegistry fake_plugins_;
};

TEST_F(WebFrameWidgetPluginHitTestTest, GetFrameSinkIdAtPointPlugin) {
  WebView().GetPage()->GetSettings().SetPluginsEnabled(true);

  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <style>
      html, body {
        margin: 0px;
        padding: 0px;
      }
      </style>
      <embed id='plugin' type='application/x-webkit-test-webplugin'
             style='width: 200px; height: 100px; margin: 0px; padding: 0px;'></embed>
      )HTML");

  Compositor().BeginFrame();
  test::RunPendingTasks();

  gfx::PointF point;
  viz::FrameSinkId frame_sink_id =
      WebView().MainFrameViewWidget()->GetFrameSinkIdAtPoint(
          gfx::PointF(100.0f, 50.0f), &point);
  EXPECT_EQ(plugin_frame_sink_id_, frame_sink_id);
  EXPECT_EQ(gfx::PointF(100.0f, 50.0f), point);

  // Test a point outside of the plugin.
  viz::FrameSinkId frame_sink_id_outside =
      WebView().MainFrameViewWidget()->GetFrameSinkIdAtPoint(
          gfx::PointF(250.0f, 150.0f), &point);
  EXPECT_EQ(WebView().MainFrameViewWidget()->GetFrameSinkId(),
            frame_sink_id_outside);
  EXPECT_EQ(gfx::PointF(250.0f, 150.0f), point);
}

#if BUILDFLAG(IS_ANDROID)
TEST_F(WebFrameWidgetSimTest, ForceSendMetadataOnInput) {
  const cc::LayerTreeHost* layer_tree_host =
      WebView().MainFrameViewWidget()->LayerTreeHostForTesting();
  // We should not have any force send metadata requests at start.
  EXPECT_FALSE(
      layer_tree_host->pending_commit_state()->force_send_metadata_request);
  // ShowVirtualKeyboard will trigger a text input state update.
  WebView().MainFrameViewWidget()->ShowVirtualKeyboard();
  // We should now have a force send metadata request.
  EXPECT_TRUE(
      layer_tree_host->pending_commit_state()->force_send_metadata_request);
}
#endif  // BUILDFLAG(IS_ANDROID)

class WebFrameWidgetScrollContainerHitTest : public WebFrameWidgetSimTest {
 public:
  void SetUp() override {
    WebFrameWidgetSimTest::SetUp();

    WebView().Resize(gfx::Size(1000, 1000));
    WebView().MainFrameViewWidget()->SetPageScaleStateAndLimits(1.0f, true,
                                                                1.0f, 3.0f);
    GetVisualViewport().SetSize(gfx::Size(500, 500));

    SimRequest request("https://example.com/test.html", "text/html");
    LoadURL("https://example.com/test.html");
    request.Complete(
        R"HTML(
      <style>
      html, body {
        margin :0px;
        padding: 0px;
      }
      .box {
        width: 100px;
        height: 100px;
        overflow: scroll;
      }
      .space {
        height: 200vh;
        width: 200vw;
      }
      </style>

      <div id='box1' class='box'>
        <div class='space'></div>
      </div>
      <div id='box2' class='box'>
        <div class='space'></div>
      </div>

      )HTML");
    WebView().MainFrameViewWidget()->UpdateAllLifecyclePhases(
        DocumentUpdateReason::kTest);
  }

  VisualViewport& GetVisualViewport() {
    return WebView().MainFrameViewWidget()->GetPage()->GetVisualViewport();
  }

  void TestScrollContainerHitTest(gfx::PointF box1_target_offset,
                                  gfx::PointF box2_target_offset) {
    Element* box1 = GetElementById("box1");
    Element* box2 = GetElementById("box2");

    const cc::ElementId box1_dom_node_id =
        box1->GetLayoutBox()->GetScrollableArea()->GetScrollElementId();
    const cc::ElementId box2_dom_node_id =
        box2->GetLayoutBox()->GetScrollableArea()->GetScrollElementId();

    WebFrameWidgetImpl& widget = *WebView().MainFrameViewWidget();
    VisualViewport& visual_viewport = GetVisualViewport();
    EXPECT_EQ(visual_viewport.GetScrollOffset(), ScrollOffset(0, 0));

    cc::ElementId scrollable_id =
        widget.GetScrollableContainerIdAt(box1_target_offset);
    EXPECT_EQ(scrollable_id, box1_dom_node_id);

    visual_viewport.SetScrollOffset(
        ScrollOffset(0, 50), mojom::blink::ScrollType::kProgrammatic,
        cc::ScrollSourceType::kNone, mojom::blink::ScrollBehavior::kInstant);
    EXPECT_EQ(visual_viewport.GetScrollOffset(), ScrollOffset(0, 50));
    scrollable_id = widget.GetScrollableContainerIdAt(box2_target_offset);
    EXPECT_EQ(scrollable_id, box2_dom_node_id);
  }
};

TEST_F(WebFrameWidgetScrollContainerHitTest, PageScaleOne) {
  GetVisualViewport().SetScale(1);

  // Here is a note about the selection of numbers for hitting box2:
  // The hit test offset should account for the visual viewport scroll
  // offset (50). The hit test offset should be the following:
  //   50 (scroll offset) + 1 (page scale) * 75 = 125 > 100
  // which should hit box2.
  // If the scroll offset is (incorrectly) not taken into account, we should hit
  // the wrong box: 75 < 100
  TestScrollContainerHitTest(gfx::PointF(50, 50), gfx::PointF(50, 75));
}

TEST_F(WebFrameWidgetScrollContainerHitTest, PageScaleHalf) {
  GetVisualViewport().SetScale(2.0f);

  // Here is a note about the selection of numbers for hitting box2:
  // The page scale should be applied only once to get the hit test offset. The
  // hit test offset should be the following:
  //   50 (scroll offset) + 0.5 (page scale) * 150 = 125 > 100
  // which should hit box2.
  // If the page scale is (incorrectly) applied more than once, e.g.:
  //   50 + 0.5 * 0.5 * 150 = 87.5 < 100
  // we'll hit the wrong box.
  TestScrollContainerHitTest(gfx::PointF(50, 50), gfx::PointF(50, 150));
}

class WebFrameWidgetImplRemoteFrameSimTest : public SimTest {
 public:
  void SetUp() override {
    SimTest::SetUp();
    InitializeRemote();
    CHECK(static_cast<WebFrameWidgetImpl*>(LocalFrameRoot().FrameWidget())
              ->ForSubframe());
  }

  WebFrameWidgetImpl* LocalFrameRootWidget() {
    return static_cast<WebFrameWidgetImpl*>(LocalFrameRoot().FrameWidget());
  }
};

// Tests that the value of VisualProperties::is_pinch_gesture_active is
// propagated to the LayerTreeHost when properties are synced for child local
// roots.
TEST_F(WebFrameWidgetImplRemoteFrameSimTest,
       ActivePinchGestureUpdatesLayerTreeHostSubFrame) {
  cc::LayerTreeHost* layer_tree_host =
      LocalFrameRootWidget()->LayerTreeHostForTesting();
  EXPECT_FALSE(layer_tree_host->is_external_pinch_gesture_active_for_testing());
  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());

  // Sync visual properties on a child widget.
  visual_properties.is_pinch_gesture_active = true;
  LocalFrameRootWidget()->ApplyVisualProperties(visual_properties);
  // We expect the |is_pinch_gesture_active| value to propagate to the
  // LayerTreeHost for sub-frames. Since GesturePinch events are handled
  // directly in the main-frame's layer tree (and only there), information about
  // whether or not we're in a pinch gesture must be communicated separately to
  // sub-frame layer trees, via OnUpdateVisualProperties. This information
  // is required to allow sub-frame compositors to throttle rastering while
  // pinch gestures are active.
  EXPECT_TRUE(layer_tree_host->is_external_pinch_gesture_active_for_testing());
  visual_properties.is_pinch_gesture_active = false;
  LocalFrameRootWidget()->ApplyVisualProperties(visual_properties);
  EXPECT_FALSE(layer_tree_host->is_external_pinch_gesture_active_for_testing());
}

class WebFrameWidgetWheelPageScaleTest
    : public WebFrameWidgetImplRemoteFrameSimTest,
      public testing::WithParamInterface<bool> {};

TEST_P(WebFrameWidgetWheelPageScaleTest, PixelDeltasWithExternalPageScale) {
  ScopedWheelEventDeltaExternalPageScaleForTest feature(GetParam());
  LocalDOMWindow& window = *LocalFrameRoot().GetFrame()->DomWindow();
  for (float css_zoom : {1.0f, 1.5f}) {
    for (float page_scale : {1.2f, 2.0f}) {
      VisualProperties properties;
      properties.screen_infos = display::ScreenInfos(display::ScreenInfo());
      properties.css_zoom_factor = css_zoom;
      properties.page_scale_factor = page_scale;
      LocalFrameRootWidget()->ApplyVisualProperties(properties);
      ASSERT_NEAR(css_zoom, window.devicePixelRatio(), 1.0e-6);

      for (int modifiers :
           {WebInputEvent::kNoModifiers, WebInputEvent::kFromDebugger}) {
        for (auto units : {ui::ScrollGranularity::kScrollByPixel,
                           ui::ScrollGranularity::kScrollByPrecisePixel}) {
          SCOPED_TRACE(testing::Message()
                       << "css zoom=" << css_zoom << " page scale="
                       << page_scale << " modifiers=" << modifiers
                       << " units=" << static_cast<int>(units));
          WebMouseWheelEvent native_event(
              WebInputEvent::Type::kMouseWheel, modifiers,
              WebInputEvent::GetStaticTimeStampForTests());
          native_event.delta_x = -55 * css_zoom * page_scale;
          native_event.delta_y = 70 * css_zoom * page_scale;
          native_event.delta_units = units;
          native_event.wheel_ticks_x = -1;
          native_event.wheel_ticks_y = 1;
          native_event.SetPositionInWidget(27, 33);
          WheelEvent* event = WheelEvent::Create(native_event, window);

          const float remaining_scale = GetParam() ? 1.0f : page_scale;
          EXPECT_NEAR(55 * remaining_scale, event->deltaX(), 1.0e-4);
          EXPECT_NEAR(-70 * remaining_scale, event->deltaY(), 1.0e-4);
          EXPECT_EQ(WheelEvent::kDomDeltaPixel, event->deltaMode());
          // DOM normalization must not change the event forwarded to plugins
          // or the browser-side event that generates gesture scrolling.
          EXPECT_FLOAT_EQ(native_event.delta_x, event->NativeEvent().delta_x);
          EXPECT_FLOAT_EQ(native_event.delta_y, event->NativeEvent().delta_y);
          EXPECT_FLOAT_EQ(native_event.wheel_ticks_x,
                          event->NativeEvent().wheel_ticks_x);
          EXPECT_FLOAT_EQ(native_event.wheel_ticks_y,
                          event->NativeEvent().wheel_ticks_y);
          EXPECT_EQ(native_event.PositionInWidget(),
                    event->NativeEvent().PositionInWidget());
          EXPECT_EQ(modifiers, event->NativeEvent().GetModifiers());
        }
      }
    }
  }
}

TEST_P(WebFrameWidgetWheelPageScaleTest, PageDeltasKeepExistingNormalization) {
  ScopedWheelEventDeltaExternalPageScaleForTest feature(GetParam());
  VisualProperties properties;
  properties.screen_infos = display::ScreenInfos(display::ScreenInfo());
  properties.css_zoom_factor = 1.5f;
  properties.page_scale_factor = 1.2f;
  LocalFrameRootWidget()->ApplyVisualProperties(properties);
  LocalDOMWindow& window = *LocalFrameRoot().GetFrame()->DomWindow();

  for (int modifiers :
       {WebInputEvent::kNoModifiers, WebInputEvent::kFromDebugger}) {
    WebMouseWheelEvent native_event(
        WebInputEvent::Type::kMouseWheel, modifiers,
        WebInputEvent::GetStaticTimeStampForTests());
    native_event.delta_x = -1;
    native_event.delta_y = 1;
    native_event.delta_units = ui::ScrollGranularity::kScrollByPage;
    WheelEvent* event = WheelEvent::Create(native_event, window);
    EXPECT_DOUBLE_EQ(1 / window.devicePixelRatio(), event->deltaX());
    EXPECT_DOUBLE_EQ(-1 / window.devicePixelRatio(), event->deltaY());
    EXPECT_EQ(WheelEvent::kDomDeltaPage, event->deltaMode());
    EXPECT_FLOAT_EQ(-1, event->NativeEvent().delta_x);
    EXPECT_FLOAT_EQ(1, event->NativeEvent().delta_y);
  }
}

INSTANTIATE_TEST_SUITE_P(All,
                         WebFrameWidgetWheelPageScaleTest,
                         testing::Bool());

TEST_F(WebFrameWidgetSimTest, WheelDeltasDoNotApplyTopLevelPageScaleTwice) {
  ScopedWheelEventDeltaExternalPageScaleForTest feature(true);
  WebView().SetPageScaleFactor(2.0f);
  for (int modifiers :
       {WebInputEvent::kNoModifiers, WebInputEvent::kFromDebugger}) {
    WebMouseWheelEvent native_event(
        WebInputEvent::Type::kMouseWheel, modifiers,
        WebInputEvent::GetStaticTimeStampForTests());
    native_event.delta_x = -110;
    native_event.delta_y = 140;
    native_event.delta_units = ui::ScrollGranularity::kScrollByPrecisePixel;
    WebMouseWheelEvent transformed = TransformWebMouseWheelEvent(
        MainFrame().GetFrame()->View(), native_event);
    ASSERT_FLOAT_EQ(2, transformed.FrameScale());
    WheelEvent* event = WheelEvent::Create(transformed, Window());
    EXPECT_DOUBLE_EQ(55, event->deltaX());
    EXPECT_DOUBLE_EQ(-70, event->deltaY());
    EXPECT_FLOAT_EQ(native_event.delta_x, event->NativeEvent().delta_x);
    EXPECT_FLOAT_EQ(native_event.delta_y, event->NativeEvent().delta_y);
    EXPECT_FLOAT_EQ(2, event->NativeEvent().FrameScale());
  }
}

// Since std::unique_ptr<InputHandlerProxy::DidOverscrollParams> isn't copyable
// we can't use the MockCallback template.
class MockHandledEventCallback {
 public:
  MockHandledEventCallback() = default;
  MockHandledEventCallback(const MockHandledEventCallback&) = delete;
  MockHandledEventCallback& operator=(const MockHandledEventCallback&) = delete;
  MOCK_METHOD4_T(Run,
                 void(mojom::InputEventResultState,
                      const ui::LatencyInfo&,
                      InputHandlerProxy::DidOverscrollParams*,
                      std::optional<cc::TouchAction>));

  WidgetBaseInputHandler::HandledEventCallback GetCallback() {
    return BindOnce(&MockHandledEventCallback::HandleCallback,
                    Unretained(this));
  }

 private:
  void HandleCallback(
      mojom::InputEventResultState ack_state,
      const ui::LatencyInfo& latency_info,
      std::unique_ptr<InputHandlerProxy::DidOverscrollParams> overscroll,
      std::optional<cc::TouchAction> touch_action) {
    Run(ack_state, latency_info, overscroll.get(), touch_action);
  }
};

class MockWebFrameWidgetImpl : public frame_test_helpers::TestWebFrameWidget {
 public:
  using frame_test_helpers::TestWebFrameWidget::TestWebFrameWidget;

  MOCK_METHOD1(HandleInputEvent,
               WebInputEventResult(const WebCoalescedInputEvent&));
  MOCK_METHOD0(DispatchBufferedTouchEvents, WebInputEventResult());

  MOCK_METHOD4(ObserveGestureEventAndResult,
               void(const WebGestureEvent& gesture_event,
                    const gfx::Vector2dF& unused_delta,
                    const cc::OverscrollBehavior& overscroll_behavior,
                    bool event_processed));

  MOCK_METHOD3(RequestDecode,
               void(const cc::DrawImage&,
                    base::OnceCallback<void(bool)>,
                    bool));
};

class WebFrameWidgetImplSimTest : public SimTest {
 public:
  frame_test_helpers::TestWebFrameWidget* CreateWebFrameWidget(
      base::PassKey<WebLocalFrame> pass_key,
      CrossVariantMojoAssociatedRemote<
          mojom::blink::FrameWidgetHostInterfaceBase> frame_widget_host,
      CrossVariantMojoAssociatedReceiver<mojom::blink::FrameWidgetInterfaceBase>
          frame_widget,
      CrossVariantMojoAssociatedRemote<mojom::blink::WidgetHostInterfaceBase>
          widget_host,
      CrossVariantMojoAssociatedReceiver<mojom::blink::WidgetInterfaceBase>
          widget,
      scoped_refptr<base::SingleThreadTaskRunner> task_runner,
      const viz::FrameSinkId& frame_sink_id,
      bool hidden,
      bool never_composited,
      bool is_for_child_local_root,
      bool is_for_nested_main_frame,
      bool is_for_scalable_page) override {
    return MakeGarbageCollected<MockWebFrameWidgetImpl>(
        pass_key, std::move(frame_widget_host), std::move(frame_widget),
        std::move(widget_host), std::move(widget), std::move(task_runner),
        frame_sink_id, hidden, never_composited, is_for_child_local_root,
        is_for_nested_main_frame, is_for_scalable_page);
  }

  MockWebFrameWidgetImpl* MockMainFrameWidget() {
    return static_cast<MockWebFrameWidgetImpl*>(MainFrame().FrameWidget());
  }

  EventHandler& GetEventHandler() {
    return GetDocument().GetFrame()->GetEventHandler();
  }

  void SendInputEvent(const WebInputEvent& event,
                      WidgetBaseInputHandler::HandledEventCallback callback) {
    MockMainFrameWidget()->ProcessInputEventSynchronouslyForTesting(
        WebCoalescedInputEvent(event.Clone(), {}, {}, ui::LatencyInfo()),
        std::move(callback));
  }

  void OnStartStylusWriting() {
    MockMainFrameWidget()->OnStartStylusWriting(
#if BUILDFLAG(IS_WIN)
        /*focus_widget_rect_in_dips=*/gfx::Rect(),
#endif  // BUILDFLAG(IS_WIN)
        base::DoNothing());
  }
};

TEST_F(WebFrameWidgetImplSimTest, CursorChange) {
  ui::Cursor cursor;

  frame_test_helpers::TestWebFrameWidgetHost& widget_host =
      MockMainFrameWidget()->WidgetHost();

  MockMainFrameWidget()->SetCursor(cursor);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(widget_host.CursorSetCount(), 1u);

  MockMainFrameWidget()->SetCursor(cursor);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(widget_host.CursorSetCount(), 1u);

  EXPECT_CALL(*MockMainFrameWidget(), HandleInputEvent(_))
      .WillOnce(::testing::Return(WebInputEventResult::kNotHandled));
  SendInputEvent(
      SyntheticWebMouseEventBuilder::Build(WebInputEvent::Type::kMouseLeave),
      base::DoNothing());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(widget_host.CursorSetCount(), 1u);

  MockMainFrameWidget()->SetCursor(cursor);
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(widget_host.CursorSetCount(), 2u);
}

// Ensures that the compositor thread gets sent the gesture event & overscroll
// amount for an overscroll initiated by a touchpad.
TEST_F(WebFrameWidgetImplSimTest, SendElasticOverscrollForTouchpad) {
  WebGestureEvent scroll(WebInputEvent::Type::kGestureScrollUpdate,
                         WebInputEvent::kNoModifiers, base::TimeTicks::Now(),
                         WebGestureDevice::kTouchpad);
  scroll.SetPositionInWidget(gfx::PointF(-10, 0));
  scroll.data.scroll_update.delta_y = 10;

  // We only really care that ObserveGestureEventAndResult was called; we
  // therefore suppress the warning for the call to
  // HandleInputEvent().
  EXPECT_CALL(*MockMainFrameWidget(), ObserveGestureEventAndResult(_, _, _, _))
      .Times(1);
  EXPECT_CALL(*MockMainFrameWidget(), HandleInputEvent(_))
      .Times(testing::AnyNumber());

  SendInputEvent(scroll, base::DoNothing());
}

// Ensures that the compositor thread gets sent the gesture event & overscroll
// amount for an overscroll initiated by a touchscreen.
TEST_F(WebFrameWidgetImplSimTest, SendElasticOverscrollForTouchscreen) {
  WebGestureEvent scroll(WebInputEvent::Type::kGestureScrollUpdate,
                         WebInputEvent::kNoModifiers, base::TimeTicks::Now(),
                         WebGestureDevice::kTouchscreen);
  scroll.SetPositionInWidget(gfx::PointF(-10, 0));
  scroll.data.scroll_update.delta_y = 10;

  // We only really care that ObserveGestureEventAndResult was called; we
  // therefore suppress the warning for the call to
  // HandleInputEvent().
  EXPECT_CALL(*MockMainFrameWidget(), ObserveGestureEventAndResult(_, _, _, _))
      .Times(1);
  EXPECT_CALL(*MockMainFrameWidget(), HandleInputEvent(_))
      .Times(testing::AnyNumber());

  SendInputEvent(scroll, base::DoNothing());
}

TEST_F(WebFrameWidgetImplSimTest, TestStartStylusWritingForInputElement) {
  ScopedStylusHandwritingForTest enable_stylus_handwriting(true);
  WebView().MainFrameViewWidget()->Resize(gfx::Size(400, 400));
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <body style='padding: 0px; width: 400px; height: 400px;'>
      <input type='text' id='first' style='width: 100px; height: 100px;'>
      </body>
      )HTML");
  Compositor().BeginFrame();
  Element* first = DynamicTo<Element>(GetElementById("first"));
  WebPointerEvent event(
      WebInputEvent::Type::kPointerDown,
      WebPointerProperties(1, WebPointerProperties::PointerType::kPen,
                           WebPointerProperties::Button::kLeft,
                           gfx::PointF(100, 100), gfx::PointF(100, 100)),
      1, 1);
  GetEventHandler().HandlePointerEvent(event, Vector<WebPointerEvent>(),
                                       Vector<WebPointerEvent>());
  EXPECT_EQ(nullptr, GetDocument().FocusedElement());
  OnStartStylusWriting();
  EXPECT_EQ(first, GetDocument().FocusedElement());
}

TEST_F(WebFrameWidgetImplSimTest,
       TestStartStylusWritingForContentEditableElement) {
  ScopedStylusHandwritingForTest enable_stylus_handwriting(true);
  WebView().MainFrameViewWidget()->Resize(gfx::Size(400, 400));
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <body style='padding: 0px; width: 400px; height: 400px;'>
      <div contenteditable='true' id='first' style='width: 100px; height: 100px;'></div>
      </body>
      )HTML");
  Compositor().BeginFrame();
  Element* first = DynamicTo<Element>(GetElementById("first"));
  WebPointerEvent event(
      WebInputEvent::Type::kPointerDown,
      WebPointerProperties(1, WebPointerProperties::PointerType::kPen,
                           WebPointerProperties::Button::kLeft,
                           gfx::PointF(100, 100), gfx::PointF(100, 100)),
      1, 1);
  GetEventHandler().HandlePointerEvent(event, Vector<WebPointerEvent>(),
                                       Vector<WebPointerEvent>());
  EXPECT_EQ(nullptr, GetDocument().FocusedElement());
  OnStartStylusWriting();
  EXPECT_EQ(first, GetDocument().FocusedElement());
}

TEST_F(WebFrameWidgetImplSimTest,
       TestStartStylusWritingForContentEditableChildElement) {
  ScopedStylusHandwritingForTest enable_stylus_handwriting(true);
  WebView().MainFrameViewWidget()->Resize(gfx::Size(400, 400));
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <body style='padding: 0px; width: 400px; height: 400px;'>
      <div contenteditable='true' id='first'>
      <div id='second' style='width: 100px; height: 100px;'>Hello</div>
      </div>
      </body>
      )HTML");
  Compositor().BeginFrame();
  Element* first = DynamicTo<Element>(GetElementById("first"));
  Element* second = DynamicTo<Element>(GetElementById("second"));
  WebPointerEvent event(
      WebInputEvent::Type::kPointerDown,
      WebPointerProperties(1, WebPointerProperties::PointerType::kPen,
                           WebPointerProperties::Button::kLeft,
                           gfx::PointF(100, 100), gfx::PointF(100, 100)),
      1, 1);
  GetEventHandler().HandlePointerEvent(event, Vector<WebPointerEvent>(),
                                       Vector<WebPointerEvent>());
  EXPECT_EQ(second, GetEventHandler().CurrentTouchDownElement());
  EXPECT_EQ(nullptr, GetDocument().FocusedElement());
  OnStartStylusWriting();
  EXPECT_EQ(first, GetDocument().FocusedElement());
}

TEST_F(WebFrameWidgetImplSimTest, SpeculativeDecodeSimple) {
  base::test::ScopedFeatureList scoped_feature_list;
  scoped_feature_list.InitWithFeatures(
      /*enabled_features=*/
      {features::kSpeculativeImageDecodes,
       ::features::kSendExplicitDecodeRequestsImmediately},
      /*disabled_features=*/{});
  url_test_helpers::RegisterMockedURLLoad(
      url_test_helpers::ToKURL("https://example.com/image.png"),
      test::CoreTestDataPath("background_image.png"));
  WebView().MainFrameViewWidget()->Resize(gfx::Size(800, 600));
  SimRequest doc_request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(1);
  doc_request.Complete(
      R"HTML(
<!DOCTYPE html>
<img id="img" width=400 height=300 src="image.png">
      )HTML");
  url_test_helpers::ServeAsynchronousRequests();
}

TEST_F(WebFrameWidgetImplSimTest, SpeculativeDecodeOutsideViewport) {
  base::test::ScopedFeatureList scoped_feature_list;
  scoped_feature_list.InitWithFeatures(
      /*enabled_features=*/
      {features::kSpeculativeImageDecodes,
       ::features::kSendExplicitDecodeRequestsImmediately},
      /*disabled_features=*/{});
  url_test_helpers::RegisterMockedURLLoad(
      url_test_helpers::ToKURL("https://example.com/image.png"),
      test::CoreTestDataPath("background_image.png"));
  WebView().MainFrameViewWidget()->Resize(gfx::Size(800, 600));
  SimRequest doc_request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(0);
  doc_request.Complete(
      R"HTML(
<!DOCTYPE html>
<div id="spacer" style="height:110vh"></div>
<img id="img" width=300 height=300 src="image.png">
      )HTML");
  url_test_helpers::ServeAsynchronousRequests();
  Compositor().BeginFrame();
}

TEST_F(WebFrameWidgetImplSimTest, SpeculativeDecodeBackgroundImage) {
  base::test::ScopedFeatureList scoped_feature_list;
  scoped_feature_list.InitWithFeatures(
      /*enabled_features=*/
      {features::kSpeculativeImageDecodes,
       ::features::kSendExplicitDecodeRequestsImmediately},
      /*disabled_features=*/{});
  url_test_helpers::RegisterMockedURLLoad(
      url_test_helpers::ToKURL("https://example.com/image.png"),
      test::CoreTestDataPath("background_image.png"));
  WebView().MainFrameViewWidget()->Resize(gfx::Size(800, 600));
  SimRequest doc_request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(0);
  doc_request.Complete(
      R"HTML(
<!DOCTYPE html>
<div style="background-image:url('image.png');height:300px;width:300px"></div>
      )HTML");
  url_test_helpers::ServeAsynchronousRequests();
}

// An img element may get a small layout size when layout runs prior to
// intrinsic sizing info being available. In that case, we skip the expensive
// visibility computation for performance reasons. When the image resource loads
// and it turns out to be above the speculative decode size threshold, we may
// still speculatively decode it, but not until a subsequent layout runs during
// which the img element's visibility will be computed.
TEST_F(WebFrameWidgetImplSimTest, SpeculativeDecodeSmallLayoutSizeBeforeLoad) {
  base::test::ScopedFeatureList scoped_feature_list;
  scoped_feature_list.InitWithFeatures(
      /*enabled_features=*/
      {features::kSpeculativeImageDecodes,
       ::features::kSendExplicitDecodeRequestsImmediately},
      /*disabled_features=*/{});
  SimRequest image_1_request("https://example.com/image1.png", "image/png");
  SimRequest image_2_request("https://example.com/image2.png", "image/png");
  auto* widget = WebView().MainFrameViewWidget();
  widget->Resize(gfx::Size(800, 600));
  SimRequest doc_request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");

  {
    EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(0);
    doc_request.Complete(
        R"HTML(<!DOCTYPE html>
        <img id="img1">
        <img id="img2" style="min-width:10px;min-height:10px">
      )HTML");
    Compositor().BeginFrame();
    test::RunPendingTasks();
  }

  {
    // Set the src attribute and load the image without doing layout. Priority
    // has not been calculated, so speculative decode cannot start.
    EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(0);
    HTMLImageElement* image1 = To<HTMLImageElement>(
        GetDocument().QuerySelector(AtomicString("#img1")));
    image1->setAttribute(html_names::kSrcAttr, AtomicString("image1.png"));
    HTMLImageElement* image2 = To<HTMLImageElement>(
        GetDocument().QuerySelector(AtomicString("#img2")));
    image2->setAttribute(html_names::kSrcAttr, AtomicString("image2.png"));
    // The fetch is initiated synchronously from a microtask after src is set.
    GetDocument().GetAgent().PerformMicrotaskCheckpoint();
    image_1_request.Complete(*test::ReadFromFile(
        test::CoreTestDataPath("notifications/120x120.png")));
    image_2_request.Complete(*test::ReadFromFile(
        test::CoreTestDataPath("notifications/500x500.png")));
    EXPECT_FALSE(To<LayoutImage>(image1->GetLayoutObject())
                     ->CachedResourcePriority()
                     .has_value());
    EXPECT_FALSE(To<LayoutImage>(image2->GetLayoutObject())
                     ->CachedResourcePriority()
                     .has_value());
  }

  {
    // Speculative decode should start after the next layout.
    EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(2);
    widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  }
}

// A speculative decode of an image with extrinsic sizes does not need to wait
// for layout.
TEST_F(WebFrameWidgetImplSimTest, SpeculativeDecodeWithExtrinsicSize) {
  base::test::ScopedFeatureList scoped_feature_list;
  scoped_feature_list.InitWithFeatures(
      /*enabled_features=*/
      {features::kSpeculativeImageDecodes,
       ::features::kSendExplicitDecodeRequestsImmediately},
      /*disabled_features=*/{});
  SimRequest image_request("https://example.com/image.png", "image/png");
  auto* widget = WebView().MainFrameViewWidget();
  widget->Resize(gfx::Size(800, 600));
  SimRequest doc_request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");

  {
    EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(1);
    doc_request.Complete(
        R"HTML(<!DOCTYPE html>
        <img style="width:240px;height:240px" src="image.png">
      )HTML");
    Compositor().BeginFrame();
    test::RunPendingTasks();
    image_request.Complete(*test::ReadFromFile(
        test::CoreTestDataPath("notifications/120x120.png")));
    test::RunPendingTasks();
  }
}

TEST_F(WebFrameWidgetImplSimTest, SpeculativeImageDecodeBeforeLayout) {
  // Check that a speculative decode can start as soon as an img element gets a
  // src based on prior layout information, without waiting for a subsequent
  // layout to happen.
  base::test::ScopedFeatureList feature_list(
      features::kSpeculativeImageDecodes);
  SimRequest request("https://example.com/test.html", "text/html");
  SimRequest image_request("https://example.com/image.png", "image/png");
  LoadURL("https://example.com/test.html");
  request.Complete(R"HTML(
      <!DOCTYPE html>
      <html><body><img width=340 height=380/></body></html>
  )HTML");
  Compositor().BeginFrame();
  HTMLImageElement* image =
      To<HTMLImageElement>(GetDocument().QuerySelector(AtomicString("img")));
  LayoutImage* layout_image = To<LayoutImage>(image->GetLayoutObject());
  EXPECT_TRUE(layout_image->CachedResourcePriority().has_value());
  EXPECT_EQ(layout_image->CachedResourcePriority()
                .value_or(ResourcePriority())
                .visibility,
            ResourcePriority::kVisible);
  // Decode size should be based on layout size; note that this does not
  // actually match the intrinsic size of the data URL below.
  EXPECT_EQ(layout_image->CachedSpeculativeDecodeSize(), gfx::Size(340, 380));

  image->setAttribute(html_names::kSrcAttr, AtomicString("image.png"));
  // The fetch is initiated synchronously from a microtask after src is set.
  GetDocument().GetAgent().PerformMicrotaskCheckpoint();
  EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, true)).Times(1);
  image_request.Complete(*test::ReadFromFile(
      test::CoreTestDataPath("notifications/3000x2000.png")));
}

TEST_F(WebFrameWidgetImplSimTest, SpeculativeImageDecodeMinimumSize) {
  // Tests that an image with large layout size but small intrinsic image size
  // will not be speculatively decoded.
  base::test::ScopedFeatureList scoped_feature_list;
  scoped_feature_list.InitWithFeatures(
      /*enabled_features=*/
      {features::kSpeculativeImageDecodes,
       ::features::kSendExplicitDecodeRequestsImmediately},
      /*disabled_features=*/{});
  url_test_helpers::RegisterMockedURLLoad(
      url_test_helpers::ToKURL("https://example.com/image.png"),
      test::CoreTestDataPath("notifications/48x48.png"));
  WebView().MainFrameViewWidget()->Resize(gfx::Size(800, 600));
  SimRequest doc_request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(0);
  doc_request.Complete(
      R"HTML(
<!DOCTYPE html>
<img id="img" width=400 height=300 src="image.png">
      )HTML");
  url_test_helpers::ServeAsynchronousRequests();
}

TEST_F(WebFrameWidgetImplSimTest, SpeculativeImageDecodeMultiple) {
  base::test::ScopedFeatureList scoped_feature_list;
  scoped_feature_list.InitWithFeatures(
      /*enabled_features=*/
      {features::kSpeculativeImageDecodes,
       ::features::kSendExplicitDecodeRequestsImmediately},
      /*disabled_features=*/{});
  WebView().MainFrameViewWidget()->Resize(gfx::Size(800, 600));
  SimRequest doc_request("https://example.com/test.html", "text/html");
  SimRequest image_a_request("https://example.com/a.png", "image/png");
  SimRequest image_b_request("https://example.com/b.png", "image/png");
  LoadURL("https://example.com/test.html");
  {
    EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, _)).Times(0);
    doc_request.Complete(
        R"HTML(
<!DOCTYPE html>
<img id="img_a" width=500 height=500 src="a.png">
<img id="img_b" width=3000 height=1000 src="b.png">
      )HTML");
    Compositor().BeginFrame();
    test::RunPendingTasks();
  }
  EXPECT_CALL(*MockMainFrameWidget(), RequestDecode(_, _, true)).Times(2);
  image_a_request.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("notifications/500x500.png")));
  image_b_request.Complete(*test::ReadFromFile(
      test::CoreTestDataPath("notifications/3000x1000.png")));
}

#if BUILDFLAG(IS_WIN)
struct ProximateBoundsCollectionArgs final {
  base::RepeatingCallback<gfx::Rect(const Document&)>
      get_focus_widget_rect_in_dips;
  std::string expected_focus_id;
  bool expect_null_proximate_bounds;
  gfx::Range expected_range;
  std::vector<gfx::Rect> expected_bounds;
};

std::ostream& operator<<(std::ostream& os,
                         const ProximateBoundsCollectionArgs& args) {
  os << "\nexpected_focus_id: " << args.expected_focus_id;
  os << "\nexpect_null_proximate_bounds: " << args.expect_null_proximate_bounds;
  os << "\nexpected_range: " << args.expected_range;
  os << "\nexpected_bounds.size: [";
  for (const auto& bounds : args.expected_bounds) {
    os << "{" << bounds.ToString() << "}, ";
  }
  os << "]";
  return os;
}

struct WebFrameWidgetProximateBoundsCollectionSimTestParam {
  using TupleType = std::tuple</*enable_stylus_handwriting_win=*/bool,
                               /*html_document=*/std::string,
                               /*args=*/ProximateBoundsCollectionArgs>;
  explicit WebFrameWidgetProximateBoundsCollectionSimTestParam(TupleType tup)
      : enable_stylus_handwriting_win_(std::get<0>(tup)),
        html_document_(std::get<1>(tup)),
        proximate_bounds_collection_args_(std::get<2>(tup)) {}

  bool IsStylusHandwritingWinEnabled() const {
    return enable_stylus_handwriting_win_;
  }

  const std::string& GetHTMLDocument() const { return html_document_; }

  const std::string& GetExpectedFocusId() const {
    return proximate_bounds_collection_args_.expected_focus_id;
  }

  gfx::Rect GetFocusWidgetRectInDips(const Document& document) const {
    return proximate_bounds_collection_args_.get_focus_widget_rect_in_dips.Run(
        document);
  }

  bool ExpectNullProximateBounds() const {
    return proximate_bounds_collection_args_.expect_null_proximate_bounds;
  }

  const gfx::Range& GetExpectedRange() const {
    return proximate_bounds_collection_args_.expected_range;
  }

  const std::vector<gfx::Rect>& GetExpectedBounds() const {
    return proximate_bounds_collection_args_.expected_bounds;
  }

 private:
  friend std::ostream& operator<<(
      std::ostream& os,
      const WebFrameWidgetProximateBoundsCollectionSimTestParam& param);
  const bool enable_stylus_handwriting_win_;
  const std::string html_document_;
  const ProximateBoundsCollectionArgs proximate_bounds_collection_args_;
};

std::ostream& operator<<(
    std::ostream& os,
    const WebFrameWidgetProximateBoundsCollectionSimTestParam& param) {
  return os << "\nenable_stylus_handwriting_win: "
            << param.enable_stylus_handwriting_win_
            << "\nhtml_document: " << param.html_document_
            << "\nproximate_bounds_collection_args: {"
            << param.proximate_bounds_collection_args_ << "}";
}

class WebFrameWidgetProximateBoundsCollectionSimTestBase
    : public WebFrameWidgetImplSimTest {
 public:
  void LoadDocument(const String& html_document) {
    WebView().MainFrameViewWidget()->Resize(gfx::Size(400, 400));
    SimRequest request("https://example.com/test.html", "text/html");
    SimSubresourceRequest style_resource("https://example.com/styles.css",
                                         "text/css");
    SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                        "font/woff2");
    LoadURL("https://example.com/test.html");
    request.Complete(html_document);
    style_resource.Complete(R"CSS(
      @font-face {
        font-family: custom-font;
        src: url(https://example.com/Ahem.woff2) format("woff2");
      }
      body {
        margin: 0;
        padding: 0;
        border: 0;
        width: 400px;
        height: 400px;
      }
      #target_editable,
      #target_readonly,
      #second,
      #touch_fallback {
        font: 10px/1 custom-font, monospace;
        margin: 0;
        padding: 0;
        border: none;
        width: 260px;
      }
      #touch_fallback {
        position: absolute;
        left: 0px;
        top: 200px;
      }
    )CSS");
    Compositor().BeginFrame();
    // Finish font loading, and trigger invalidations.
    font_resource.Complete(
        *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
    Compositor().BeginFrame();
  }

  void HandlePointerDownEventOverTouchFallback() {
    const Element* touch_fallback = GetElementById("touch_fallback");
    const gfx::Point tap_point = touch_fallback->BoundsInWidget().CenterPoint();
    const WebPointerEvent event(
        WebInputEvent::Type::kPointerDown,
        WebPointerProperties(1, WebPointerProperties::PointerType::kPen,
                             WebPointerProperties::Button::kLeft,
                             gfx::PointF(tap_point), gfx::PointF(tap_point)),
        1, 1);
    GetEventHandler().HandlePointerEvent(event, Vector<WebPointerEvent>(),
                                         Vector<WebPointerEvent>());
    EXPECT_EQ(GetDocument().FocusedElement(), nullptr);
  }

  void OnStartStylusWriting(const gfx::Rect& focus_widget_rect_in_dips) {
    MockMainFrameWidget()->OnStartStylusWriting(
        focus_widget_rect_in_dips,
        blink::BindOnce(&WebFrameWidgetProximateBoundsCollectionSimTestBase::
                            OnStartStylusWritingComplete,
                        weak_factory_.GetWeakPtr()));
  }

  const mojom::blink::ProximateCharacterRangeBounds* GetLastProximateBounds()
      const {
    return last_proximate_bounds_.get();
  }

 protected:
  explicit WebFrameWidgetProximateBoundsCollectionSimTestBase(
      bool enable_stylus_handwriting_win) {
    if (enable_stylus_handwriting_win) {
      // Note: kProximateBoundsCollectionHalfLimit is negative here to exercise
      // the absolute value logic in `ProximateBoundsCollectionHalfLimit()`.
      // Logically positive and negative values are equivalent for this, so it
      // has no special meaning.
      scoped_feature_list_.InitWithFeaturesAndParameters(
          /*enabled_features=*/
          {{stylus_handwriting::win::kStylusHandwritingWin,
            base::FieldTrialParams()},
           {stylus_handwriting::win::kProximateBoundsCollection,
            base::FieldTrialParams(
                {{stylus_handwriting::win::kProximateBoundsCollectionHalfLimit
                      .name,
                  base::NumberToString(-2)}})}},
          /*disabled_features=*/{});
      enable_stylus_handwriting_.emplace(true);
    } else {
      scoped_feature_list_.InitWithFeaturesAndParameters(
          /*enabled_features=*/{},
          /*disabled_features=*/{
              stylus_handwriting::win::kStylusHandwritingWin});
    }
  }

 private:
  void OnStartStylusWritingComplete(
      mojom::blink::StylusWritingFocusResultPtr focus_result) {
    last_proximate_bounds_ =
        focus_result ? std::move(focus_result->proximate_bounds) : nullptr;
  }

  base::test::ScopedFeatureList scoped_feature_list_;
  // Needed in tests because StyleAdjuster::AdjustEffectiveTouchAction depends
  // on `RuntimeEnabledFeatures::StylusHandwritingEnabled()` to remove
  // TouchAction::kInternalNotWritable from TouchAction::kAuto.
  // In production this will be handled by web contents prefs propagation.
  std::optional<ScopedStylusHandwritingForTest> enable_stylus_handwriting_;
  mojom::blink::ProximateCharacterRangeBoundsPtr last_proximate_bounds_;
  base::WeakPtrFactory<WebFrameWidgetProximateBoundsCollectionSimTestBase>
      weak_factory_{this};
};

class WebFrameWidgetProximateBoundsCollectionSimTestF
    : public WebFrameWidgetProximateBoundsCollectionSimTestBase {
 public:
  WebFrameWidgetProximateBoundsCollectionSimTestF()
      : WebFrameWidgetProximateBoundsCollectionSimTestBase(
            /*enable_stylus_handwriting_win=*/true) {}

  void StartStylusWritingOnElementCenter(const Element& element) {
    gfx::Rect focus_widget_rect_in_dips(element.BoundsInWidget().CenterPoint(),
                                        gfx::Size());
    focus_widget_rect_in_dips.Outset(gfx::Outsets(25));
    OnStartStylusWriting(focus_widget_rect_in_dips);
  }
};

class WebFrameWidgetProximateBoundsCollectionSimTestP
    : public WebFrameWidgetProximateBoundsCollectionSimTestBase,
      public testing::WithParamInterface<
          WebFrameWidgetProximateBoundsCollectionSimTestParam> {
 public:
  WebFrameWidgetProximateBoundsCollectionSimTestP()
      : WebFrameWidgetProximateBoundsCollectionSimTestBase(
            /*enable_stylus_handwriting_win=*/GetParam()
                .IsStylusHandwritingWinEnabled()) {}
};

TEST_F(WebFrameWidgetProximateBoundsCollectionSimTestF,
       ProximateBoundsDisabled) {
  base::test::ScopedFeatureList scoped_feature_list;
  scoped_feature_list.InitWithFeaturesAndParameters(
      /*enabled_features=*/
      {{stylus_handwriting::win::kProximateBoundsCollection,
        base::FieldTrialParams(
            {{stylus_handwriting::win::kProximateBoundsCollectionHalfLimit.name,
              base::NumberToString(0)}})}},
      /*disabled_features=*/{});
  LoadDocument(String(R"HTML(
    <!doctype html>
    <link rel="stylesheet" href="styles.css">
    <body>
      <div id='target_editable' contenteditable>ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
      <div id="touch_fallback" contenteditable>Fallback Text</div>
    </body>
  )HTML"));
  HandlePointerDownEventOverTouchFallback();
  const Element& target_editable = *GetElementById("target_editable");
  StartStylusWritingOnElementCenter(target_editable);
  EXPECT_EQ(GetDocument().FocusedElement(), target_editable);
  EXPECT_EQ(GetLastProximateBounds(), nullptr);
}

TEST_F(WebFrameWidgetProximateBoundsCollectionSimTestF, EmptyTextRange) {
  LoadDocument(String(R"HTML(
    <!doctype html>
    <link rel="stylesheet" href="styles.css">
    <body>
      <div id='target_editable' contenteditable></div>
      <div id="touch_fallback" contenteditable></div>
    </body>
  )HTML"));
  HandlePointerDownEventOverTouchFallback();
  const Element& target_editable = *GetElementById("target_editable");
  StartStylusWritingOnElementCenter(target_editable);
  EXPECT_EQ(GetDocument().FocusedElement(), target_editable);
  EXPECT_EQ(GetLastProximateBounds(), nullptr);
}

TEST_F(WebFrameWidgetProximateBoundsCollectionSimTestF, EmptyFocusRect) {
  LoadDocument(String(R"HTML(
    <!doctype html>
    <link rel="stylesheet" href="styles.css">
    <body>
      <div id='target_editable' contenteditable></div>
      <div id="touch_fallback" contenteditable>ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
    </body>
  )HTML"));
  HandlePointerDownEventOverTouchFallback();
  OnStartStylusWriting(gfx::Rect());
  EXPECT_EQ(GetDocument().FocusedElement(), GetElementById("touch_fallback"));
  EXPECT_EQ(GetLastProximateBounds(), nullptr);
}

INSTANTIATE_TEST_SUITE_P(
    All,
    WebFrameWidgetProximateBoundsCollectionSimTestP,
    ::testing::ConvertGenerator<
        WebFrameWidgetProximateBoundsCollectionSimTestParam::TupleType>(
        testing::Combine(
            // std::get<0> enable_stylus_handwriting_win
            testing::Bool(),
            // std::get<1> document
            testing::Values(
                // input element test
                R"HTML(
                <!doctype html>
                <link rel="stylesheet" href="styles.css">
                <body>
                <input type='text' id='target_editable'
                       value='ABCDEFGHIJKLMNOPQRSTUVWXYZ'/>
                <div id="target_readonly">ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
                <div id="touch_fallback" contenteditable>Fallback Text</div>
                </body>
                )HTML",
                // contenteditable element test
                R"HTML(
                <!doctype html>
                <link rel="stylesheet" href="styles.css">
                <body>
                <div id='target_editable' contenteditable>ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
                <div id="target_readonly">ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
                <div id="touch_fallback" contenteditable>Fallback Text</div>
                </body>
                )HTML",
                // contenteditable child element test
                R"HTML(
                <!doctype html>
                <link rel="stylesheet" href="styles.css">
                <body>
                <div id='target_editable' contenteditable><span id='second'>ABCDEFGHIJKLMNOPQRSTUVWXYZ</span></div>
                <div id="target_readonly">ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
                <div id="touch_fallback" contenteditable>Fallback Text</div>
                </body>
                )HTML",
                // contenteditable inside <svg> <foreignObject> test
                R"HTML(
                <!doctype html>
                <link rel="stylesheet" href="styles.css">
                <svg viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg">
                  <foreignObject x="0" y="0" width="400" height="400">
                    <div id='target_editable' contenteditable>ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
                    <div id="target_readonly">ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
                    <div id="touch_fallback" contenteditable>Fallback Text</div>
                  </foreignObject>
                </svg>
                )HTML"),
            // std::get<2> proximate_bounds_collection_args
            testing::Values(
                // Test that bounds collection expands in both
                // directions relative to the pivot position up-to
                // the `ProximateBoundsCollectionHalfLimit()`.
                ProximateBoundsCollectionArgs{
                    /*get_focus_widget_rect_in_dips=*/base::BindRepeating(
                        [](const Document& document) -> gfx::Rect {
                          const Element* target = document.getElementById(
                              AtomicString("target_editable"));
                          gfx::Rect focus_widget_rect_in_dips(
                              target->BoundsInWidget().top_center(),
                              gfx::Size());
                          focus_widget_rect_in_dips.Outset(gfx::Outsets(25));
                          return focus_widget_rect_in_dips;
                        }),
                    /*expected_focus_id=*/"target_editable",
                    /*expect_null_proximate_bounds=*/false,
                    /*expected_range=*/gfx::Range(11, 15),
                    /*expected_bounds=*/
                    {gfx::Rect(110, 0, 10, 10), gfx::Rect(120, 0, 10, 10),
                     gfx::Rect(130, 0, 10, 10), gfx::Rect(140, 0, 10, 10)}},
                // Test that bounds collection at the start of a text
                // range only expands in one direction up-to the
                // `ProximateBoundsCollectionHalfLimit()`.
                ProximateBoundsCollectionArgs{
                    /*get_focus_widget_rect_in_dips=*/base::BindRepeating(
                        [](const Document& document) -> gfx::Rect {
                          const Element* target = document.getElementById(
                              AtomicString("target_editable"));
                          gfx::Rect focus_widget_rect_in_dips(
                              target->BoundsInWidget().origin(), gfx::Size());
                          focus_widget_rect_in_dips.Outset(gfx::Outsets(25));
                          return focus_widget_rect_in_dips;
                        }),
                    /*expected_focus_id=*/"target_editable",
                    /*expect_null_proximate_bounds=*/false,
                    /*expected_range=*/gfx::Range(0, 2),
                    /*expected_bounds=*/
                    {gfx::Rect(0, 0, 10, 10), gfx::Rect(10, 0, 10, 10)}},
                // Test that bounds collection at the end of a text
                // range only expands in one direction up-to the
                // `ProximateBoundsCollectionHalfLimit()`.
                ProximateBoundsCollectionArgs{
                    /*get_focus_widget_rect_in_dips=*/base::BindRepeating(
                        [](const Document& document) -> gfx::Rect {
                          const Element* target = document.getElementById(
                              AtomicString("target_editable"));
                          gfx::Rect focus_widget_rect_in_dips(
                              target->BoundsInWidget().top_right() -
                                  gfx::Vector2d(1, 0),
                              gfx::Size());
                          focus_widget_rect_in_dips.Outset(gfx::Outsets(25));
                          return focus_widget_rect_in_dips;
                        }),
                    /*expected_focus_id=*/"target_editable",
                    /*expect_null_proximate_bounds=*/false,
                    /*expected_range=*/gfx::Range(24, 26),
                    /*expected_bounds=*/
                    {gfx::Rect(240, 0, 10, 10), gfx::Rect(250, 0, 9, 10)}},
                // Test that `touch_fallback` is focused when
                // `focus_widget_rect_in_dips` misses, but it shouldn't collect
                // bounds because the pivot offset cannot be determined.
                ProximateBoundsCollectionArgs{
                    /*get_focus_widget_rect_in_dips=*/base::BindRepeating(
                        [](const Document& document) -> gfx::Rect {
                          const Element* target = document.getElementById(
                              AtomicString("target_editable"));
                          gfx::Rect focus_widget_rect_in_dips(
                              target->BoundsInWidget().right_center() +
                                  gfx::Vector2d(100, 0),
                              gfx::Size());
                          focus_widget_rect_in_dips.Outset(gfx::Outsets(25));
                          return focus_widget_rect_in_dips;
                        }),
                    /*expected_focus_id=*/"touch_fallback",
                    /*expect_null_proximate_bounds=*/true,
                    /*expected_range=*/gfx::Range(),
                    /*expected_bounds=*/{}},
                // Test that `touch_fallback` is focused when
                // `focus_widget_rect_in_dips` hits non-editable content, but it
                // shouldn't collect bounds because the pivot offset cannot be
                // determined.
                ProximateBoundsCollectionArgs{
                    /*get_focus_widget_rect_in_dips=*/base::BindRepeating(
                        [](const Document& document) -> gfx::Rect {
                          const Element* target = document.getElementById(
                              AtomicString("target_readonly"));
                          gfx::Rect focus_widget_rect_in_dips(
                              target->BoundsInWidget().CenterPoint(),
                              gfx::Size());
                          focus_widget_rect_in_dips.Outset(gfx::Outsets(25));
                          return focus_widget_rect_in_dips;
                        }),
                    /*expected_focus_id=*/"touch_fallback",
                    /*expect_null_proximate_bounds=*/true,
                    /*expected_range=*/gfx::Range(),
                    /*expected_bounds=*/{}}))));

TEST_P(WebFrameWidgetProximateBoundsCollectionSimTestP,
       TestProximateBoundsCollection) {
  LoadDocument(String(GetParam().GetHTMLDocument()));
  HandlePointerDownEventOverTouchFallback();
  OnStartStylusWriting(GetParam().GetFocusWidgetRectInDips(GetDocument()));
  if (!GetParam().IsStylusHandwritingWinEnabled()) {
    EXPECT_EQ(GetDocument().FocusedElement(), nullptr);
    EXPECT_EQ(GetLastProximateBounds(), nullptr);
    return;
  }

  // Focus expectations.
  const Element* expected_focus =
      GetElementById(GetParam().GetExpectedFocusId().c_str());
  const Element* actual_focus = GetDocument().FocusedElement();
  ASSERT_NE(actual_focus, nullptr);
  EXPECT_EQ(actual_focus, expected_focus);

  // `Proximate` bounds cache expectations.
  EXPECT_EQ(!GetLastProximateBounds(), GetParam().ExpectNullProximateBounds());
  if (!GetParam().ExpectNullProximateBounds()) {
    EXPECT_EQ(GetLastProximateBounds()->range, GetParam().GetExpectedRange());
    EXPECT_TRUE(
        std::equal(GetLastProximateBounds()->widget_bounds_in_dips.begin(),
                   GetLastProximateBounds()->widget_bounds_in_dips.end(),
                   GetParam().GetExpectedBounds().begin(),
                   GetParam().GetExpectedBounds().end()));
  }
}
#endif  // BUILDFLAG(IS_WIN)

class NotifySwapTimesWebFrameWidgetTest : public SimTest {
 public:
  void SetUp() override {
    SimTest::SetUp();

    WebView().StopDeferringMainFrameUpdate();
    FrameWidgetBase()->UpdateCompositorViewportRect(gfx::Rect(200, 100));
    Compositor().BeginFrame();

    auto* root_layer =
        FrameWidgetBase()->LayerTreeHostForTesting()->root_layer();
    auto color_layer = cc::SolidColorLayer::Create();
    color_layer->SetBounds(gfx::Size(100, 100));
    cc::CopyProperties(root_layer, color_layer.get());
    root_layer->SetChildLayerList(cc::LayerList({color_layer}));
    color_layer->SetBackgroundColor(SkColors::kRed);
  }

  WebFrameWidgetImpl* FrameWidgetBase() {
    return static_cast<WebFrameWidgetImpl*>(MainFrame().FrameWidget());
  }

  // |swap_to_presentation| determines how long after swap should presentation
  // happen. This can be negative, positive, or zero. If zero, an invalid (null)
  // presentation time is used.
  void CompositeAndWaitForPresentation(base::TimeDelta swap_to_presentation) {
    base::RunLoop swap_run_loop;
    base::RunLoop presentation_run_loop;

    // Register callbacks for swap and presentation times.
    base::TimeTicks swap_time;
    static_cast<WebFrameWidgetImpl*>(MainFrame().FrameWidget())
        ->NotifySwapAndPresentationTimeForTesting(
            {blink::BindOnce(
                 [](base::OnceClosure swap_quit_closure,
                    base::TimeTicks* swap_time, base::TimeTicks timestamp) {
                   CHECK(!timestamp.is_null());
                   *swap_time = timestamp;
                   std::move(swap_quit_closure).Run();
                 },
                 swap_run_loop.QuitClosure(), blink::Unretained(&swap_time)),
             blink::BindOnce(
                 [](base::OnceClosure presentation_quit_closure,
                    const viz::FrameTimingDetails& presentation_details) {
                   base::TimeTicks timestamp =
                       presentation_details.presentation_feedback.timestamp;
                   CHECK(!timestamp.is_null());
                   std::move(presentation_quit_closure).Run();
                 },
                 presentation_run_loop.QuitClosure())});

    // Composite and wait for the swap to complete.
    Compositor().BeginFrame(/*time_delta_in_seconds=*/0.016, /*raster=*/true);
    swap_run_loop.Run();

    // Present and wait for it to complete.
    viz::FrameTimingDetails timing_details;
    if (!swap_to_presentation.is_zero()) {
      timing_details.presentation_feedback = gfx::PresentationFeedback(
          swap_time + swap_to_presentation, base::Milliseconds(16), 0);
    }
    auto* last_frame_sink = GetWebFrameWidget().LastCreatedFrameSink();
    last_frame_sink->NotifyDidPresentCompositorFrame(1, timing_details);
    presentation_run_loop.Run();
  }
};

// Verifies that the presentation callback is called after the first successful
// presentation (skips failed presentations in between).
TEST_F(NotifySwapTimesWebFrameWidgetTest, NotifyOnSuccessfulPresentation) {
  base::HistogramTester histograms;

  constexpr base::TimeDelta swap_to_failed = base::Microseconds(2);
  constexpr base::TimeDelta failed_to_successful = base::Microseconds(3);

  base::RunLoop swap_run_loop;
  base::RunLoop presentation_run_loop;

  base::TimeTicks failed_presentation_time;
  base::TimeTicks successful_presentation_time;

  WebFrameWidgetImpl::PromiseCallbacks callbacks = {
      base::BindLambdaForTesting([&](base::TimeTicks timestamp) {
        DCHECK(!timestamp.is_null());

        // Now that the swap time is known, we can determine what
        // timestamps should we use for the failed and the subsequent
        // successful presentations.
        DCHECK(failed_presentation_time.is_null());
        failed_presentation_time = timestamp + swap_to_failed;
        DCHECK(successful_presentation_time.is_null());
        successful_presentation_time =
            failed_presentation_time + failed_to_successful;

        swap_run_loop.Quit();
      }),
      base::BindLambdaForTesting(
          [&](const viz::FrameTimingDetails& presentation_details) {
            base::TimeTicks timestamp =
                presentation_details.presentation_feedback.timestamp;
            CHECK(!timestamp.is_null());
            CHECK(!failed_presentation_time.is_null());
            CHECK(!successful_presentation_time.is_null());

            // Verify that this callback is run in response to the
            // successful presentation, not the failed one before that.
            EXPECT_NE(timestamp, failed_presentation_time);
            EXPECT_EQ(timestamp, successful_presentation_time);

            presentation_run_loop.Quit();
          })};

#if BUILDFLAG(IS_MAC)
  // Assign a ca_layer error code.
  constexpr gfx::CALayerResult ca_layer_error_code =
      gfx::kCALayerFailedTileNotCandidate;

  callbacks.core_animation_error_code_callback = base::BindLambdaForTesting(
      [&](gfx::CALayerResult core_animation_error_code) {
        // Verify that the error code received here is the same as the
        // one sent to DidPresentCompositorFrame.
        EXPECT_EQ(ca_layer_error_code, core_animation_error_code);

        presentation_run_loop.Quit();
      });
#endif

  // Register callbacks for swap and presentation times.
  static_cast<WebFrameWidgetImpl*>(MainFrame().FrameWidget())
      ->NotifySwapAndPresentationTimeForTesting(std::move(callbacks));

  // Composite and wait for the swap to complete.
  Compositor().BeginFrame(/*time_delta_in_seconds=*/0.016, /*raster=*/true);
  swap_run_loop.Run();

  // Respond with a failed presentation feedback.
  DCHECK(!failed_presentation_time.is_null());
  viz::FrameTimingDetails failed_timing_details;
  failed_timing_details.presentation_feedback = gfx::PresentationFeedback(
      failed_presentation_time, base::Milliseconds(16),
      gfx::PresentationFeedback::kFailure);
  GetWebFrameWidget().LastCreatedFrameSink()->NotifyDidPresentCompositorFrame(
      1, failed_timing_details);

  // Respond with a successful presentation feedback.
  DCHECK(!successful_presentation_time.is_null());
  viz::FrameTimingDetails successful_timing_details;
  successful_timing_details.presentation_feedback = gfx::PresentationFeedback(
      successful_presentation_time, base::Milliseconds(16), 0);
#if BUILDFLAG(IS_MAC)
  successful_timing_details.presentation_feedback.ca_layer_error_code =
      ca_layer_error_code;
#endif
  GetWebFrameWidget().LastCreatedFrameSink()->NotifyDidPresentCompositorFrame(
      2, successful_timing_details);

  // Wait for the presentation callback to be called. It should be called with
  // the timestamp of the successful presentation.
  presentation_run_loop.Run();
}

// Tests that the presentation callback is only triggered if there’s
// a successful commit to the compositor.
TEST_F(NotifySwapTimesWebFrameWidgetTest,
       ReportPresentationOnlyOnSuccessfulCommit) {
  base::HistogramTester histograms;
  constexpr base::TimeDelta delta = base::Milliseconds(16);
  constexpr base::TimeDelta delta_from_swap_time = base::Microseconds(2);

  base::RunLoop swap_run_loop;
  base::RunLoop presentation_run_loop;
  base::TimeTicks presentation_time;

  // Register callbacks for swap and presentation times.
  static_cast<WebFrameWidgetImpl*>(MainFrame().FrameWidget())
      ->NotifySwapAndPresentationTimeForTesting(
          {base::BindLambdaForTesting([&](base::TimeTicks timestamp) {
             DCHECK(!timestamp.is_null());
             DCHECK(presentation_time.is_null());

             // Set the expected presentation time after the swap takes place.
             presentation_time = timestamp + delta_from_swap_time;
             swap_run_loop.Quit();
           }),
           base::BindLambdaForTesting(
               [&](const viz::FrameTimingDetails& presentation_details) {
                 base::TimeTicks timestamp =
                     presentation_details.presentation_feedback.timestamp;
                 CHECK(!timestamp.is_null());
                 CHECK(!presentation_time.is_null());

                 // Verify that the presentation is only reported on the
                 // successful commit to the compositor.
                 EXPECT_EQ(timestamp, presentation_time);
                 presentation_run_loop.Quit();
               })});

  // Simulate a failed commit to the compositor, which should not trigger either
  // a swap or a presentation callback in response.
  auto* layer_tree_host = Compositor().LayerTreeHost();
  layer_tree_host->GetSwapPromiseManager()->BreakSwapPromises(
      cc::SwapPromise::DidNotSwapReason::COMMIT_FAILS);

  // Check that a swap callback wasn't triggered for the above failed commit.
  EXPECT_TRUE(presentation_time.is_null());

  // Composite and wait for the swap to complete successfully.
  Compositor().BeginFrame(delta.InSecondsF(), true);
  swap_run_loop.Run();

  // Make sure that the swap is completed successfully.
  EXPECT_FALSE(presentation_time.is_null());

  // Respond with a presentation feedback.
  viz::FrameTimingDetails frame_timing_details;
  frame_timing_details.presentation_feedback =
      gfx::PresentationFeedback(presentation_time, delta, 0);
  GetWebFrameWidget().LastCreatedFrameSink()->NotifyDidPresentCompositorFrame(
      1, frame_timing_details);

  // Wait for the presentation callback to be called.
  presentation_run_loop.Run();
}

// Tests that the value of VisualProperties::is_pinch_gesture_active is
// not propagated to the LayerTreeHost when properties are synced for main
// frame.
TEST_F(WebFrameWidgetSimTest, ActivePinchGestureUpdatesLayerTreeHost) {
  auto* layer_tree_host =
      WebView().MainFrameViewWidget()->LayerTreeHostForTesting();
  EXPECT_FALSE(layer_tree_host->is_external_pinch_gesture_active_for_testing());
  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());

  // Sync visual properties on a mainframe RenderWidget.
  visual_properties.is_pinch_gesture_active = true;
  WebView().MainFrameViewWidget()->ApplyVisualProperties(visual_properties);
  // We do not expect the |is_pinch_gesture_active| value to propagate to the
  // LayerTreeHost for the main-frame. Since GesturePinch events are handled
  // directly by the layer tree for the main frame, it already knows whether or
  // not a pinch gesture is active, and so we shouldn't propagate this
  // information to the layer tree for a main-frame's widget.
  EXPECT_FALSE(layer_tree_host->is_external_pinch_gesture_active_for_testing());
}

// Prepared, not yet staged or run. Preserve the original owned45 selection.
namespace {
Element* AddOwnedReadonlyControl(Document& document) {
  auto* control = document.CreateRawElement(html_names::kInputTag);
  control->setAttribute(html_names::kIdAttr, AtomicString("owned-policy-control"));
  control->setAttribute(html_names::kTypeAttr, AtomicString("password"));
  control->setAttribute(html_names::kReadonlyAttr, g_empty_atom);
  control->setAttribute(html_names::kStyleAttr, AtomicString("position:absolute;left:1000px;top:0"));
  document.body()->AppendChild(control);
  return control;
}
Element* WrapOwnedNodeInControlLabel(Element& node, Element& control) {
  auto* label = node.GetDocument().CreateRawElement(html_names::kLabelTag);
  label->setAttribute(html_names::kForAttr, control.GetIdAttribute());
  node.parentNode()->InsertBefore(label, &node);
  label->AppendChild(&node);
  return label;
}
}  // namespace

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, ReadonlyNativeControlCannotBeDHTMLDropHit) {
  LoadTargets();
  A()->SetInnerHTMLWithoutTrustedTypes(
      "<input id=owned-readonly-hit readonly type=password style='display:block;width:100px;height:100px;box-sizing:border-box;border:0;margin:0;padding:0'>");
  Compositor().BeginFrame();
  auto* hit = GetDocument().getElementById(AtomicString("owned-readonly-hit"));
  ASSERT_TRUE(hit);
  ASSERT_FALSE(IsEditable(*hit));
  ASSERT_EQ(hit, GetDocument().GetFrame()->GetEventHandler().ResolveDragTarget(
      static_cast<const WebMouseEvent&>(Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(320, 20)).Event())));
  auto* accepted = Accept(A());
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, accepted->drops);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, TargetLabelBecomingAssociatedDuringEnterCannotReceiveDrop) {
  LoadTargets();
  auto* control = AddOwnedReadonlyControl(GetDocument());
  auto* accepted = Accept(A());
  auto* enters = Count(A(), event_type_names::kDragenter);
  bool wrapped = false;
  Persistent<OwnedMouseInputState> captured_owner;
  Persistent<DataTransfer> captured_transfer;
  uint64_t captured_generation = 0;
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        auto* label = WrapOwnedNodeInControlLabel(*A(), *control);
        Widget().UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
        ASSERT_EQ(control, To<HTMLLabelElement>(label)->Control());
        ASSERT_EQ(label, A()->parentNode());
        ASSERT_EQ(captured_owner.Get(), GetDocument().GetFrame()->GetEventHandler().MouseEventManagerForOwnedInput()->CurrentOwnedMouseInput());
        ASSERT_TRUE(captured_owner->IsCurrent());
        ASSERT_EQ(captured_transfer.Get(), GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
        ASSERT_EQ(captured_generation, GetDocument().GetPage()->GetDragController().OrdinaryTargetGeneration());
        ASSERT_EQ(A(), GetDocument().GetFrame()->GetEventHandler().ResolveDragTarget(
            static_cast<const WebMouseEvent&>(Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(320, 20)).Event())));
        wrapped = true;
      })), false);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  captured_owner = GetDocument().GetFrame()->GetEventHandler().MouseEventManagerForOwnedInput()->CurrentOwnedMouseInput();
  captured_transfer = GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get();
  captured_generation = GetDocument().GetPage()->GetDragController().OrdinaryTargetGeneration();
  ASSERT_TRUE(captured_owner && captured_owner->IsCurrent());
  ASSERT_TRUE(captured_transfer);
  const auto result = Drop(owner);
  ASSERT_TRUE(wrapped);
  ASSERT_EQ(1, enters->count);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, accepted->drops);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, SourceLabelBecomingAssociatedDuringOverCannotReceiveDrop) {
  LoadTargets();
  auto* control = AddOwnedReadonlyControl(GetDocument());
  auto* accepted = Accept(A());
  auto* overs = Count(A(), event_type_names::kDragover);
  bool wrapped = false;
  Persistent<OwnedMouseInputState> captured_owner;
  Persistent<DataTransfer> captured_transfer;
  uint64_t captured_generation = 0;
  A()->addEventListener(event_type_names::kDragover,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        auto* label = WrapOwnedNodeInControlLabel(*Source(), *control);
        Widget().UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
        ASSERT_EQ(control, To<HTMLLabelElement>(label)->Control());
        ASSERT_EQ(label, Source()->parentNode());
        ASSERT_EQ(captured_owner.Get(), GetDocument().GetFrame()->GetEventHandler().MouseEventManagerForOwnedInput()->CurrentOwnedMouseInput());
        ASSERT_TRUE(captured_owner->IsCurrent());
        ASSERT_EQ(captured_transfer.Get(), GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
        ASSERT_EQ(captured_generation, GetDocument().GetPage()->GetDragController().OrdinaryTargetGeneration());
        ASSERT_EQ(Source(), GetDocument().GetPage()->GetDragController().GetDragState().drag_src_.Get());
        ASSERT_EQ(A(), GetDocument().GetFrame()->GetEventHandler().ResolveDragTarget(
            static_cast<const WebMouseEvent&>(Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(320, 20)).Event())));
        wrapped = true;
      })), false);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  captured_owner = GetDocument().GetFrame()->GetEventHandler().MouseEventManagerForOwnedInput()->CurrentOwnedMouseInput();
  captured_transfer = GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get();
  captured_generation = GetDocument().GetPage()->GetDragController().OrdinaryTargetGeneration();
  ASSERT_TRUE(captured_owner && captured_owner->IsCurrent());
  ASSERT_TRUE(captured_transfer);
  const auto result = Drop(owner);
  ASSERT_TRUE(wrapped);
  ASSERT_EQ(1, overs->count);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, accepted->drops);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, CompletedDropAllowsFreshClickAndSecondOwnedDrag) {
  LoadTargets();
  auto* accepted = Accept(A());
  auto* ends = EndFacts();
  WebOwnedMouseInput first;
  ASSERT_TRUE(Begin(first));
  ASSERT_TRUE(Drop(first).drop_dispatch_started);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  EXPECT_FALSE(GetDocument().GetPage()->GetDragController().GetDragState().drag_src_);
  EXPECT_FALSE(GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_);
  CheckNormalClick();
  WebOwnedMouseInput second;
  ASSERT_TRUE(Begin(second));
  EXPECT_FALSE(Drop(first).drop_dispatch_started);
  EXPECT_TRUE(Pressed());
  EXPECT_TRUE(Widget().DoingDragAndDrop());
  EXPECT_TRUE(Drop(second).drop_dispatch_started);
  EXPECT_EQ(2, accepted->drops);
  EXPECT_EQ(2, ends->count);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, CancelThenNewUserClickSurvivesOldDropReturn) {
  LoadTargets();
  auto* accepted = Accept(A());
  auto* clicks = Count(Other(), event_type_names::kClick);
  auto* downs = Count(Other(), event_type_names::kMousedown);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        ASSERT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
                  Widget().ReleaseOwnedMouseInput(owner));
        Press(gfx::PointF(170, 20));
        EXPECT_EQ(1, downs->count);
        EXPECT_TRUE(Pressed());
      })), false);
  const auto result = Drop(owner);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, accepted->drops);
  EXPECT_EQ(1, downs->count);
  EXPECT_TRUE(Pressed());
  Widget().HandleInputEvent(Mouse(WebInputEvent::Type::kMouseUp, gfx::PointF(170, 20)));
  EXPECT_EQ(1, clicks->count);
  EXPECT_TRUE(clicks->all_trusted);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  const auto next = Prepare();
  ASSERT_FALSE(next.IsNull());
  EXPECT_EQ(WebOwnedMouseInputReleaseResult::kReleased,
            Widget().ReleaseOwnedMouseInput(next));
  CheckNormalClick();
}

class WebFrameWidgetInputEventsSimTest
    : public WebFrameWidgetSimTest,
      public testing::WithParamInterface<bool> {
 public:
  WebFrameWidgetInputEventsSimTest() {
    if (GetParam()) {
      feature_list_.InitAndEnableFeature(
          features::kPausePagesPerBrowsingContextGroup);
    } else {
      feature_list_.InitAndDisableFeature(
          features::kPausePagesPerBrowsingContextGroup);
    }
  }

 private:
  base::test::ScopedFeatureList feature_list_;
};

INSTANTIATE_TEST_SUITE_P(All,
                         WebFrameWidgetInputEventsSimTest,
                         testing::Values(true, false));

// Tests that dispatch buffered touch events does not process events during
// drag and devtools handling.
TEST_P(WebFrameWidgetInputEventsSimTest, DispatchBufferedTouchEvents) {
  auto* widget = WebView().MainFrameViewWidget();

  auto* listener = MakeGarbageCollected<TouchMoveEventListener>();
  AddEventListenerOptionsResolved options;
  Window().addEventListener(event_type_names::kTouchmove, listener, options);
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);

  // Send a start.
  SyntheticWebTouchEvent touch;
  touch.PressPoint(10, 10);
  touch.touch_start_or_first_touch_move = true;
  widget->ProcessInputEventSynchronouslyForTesting(
      WebCoalescedInputEvent(touch.Clone(), {}, {}, ui::LatencyInfo()),
      base::DoNothing());

  // Expect listener gets called.
  touch.MovePoint(0, 10, 10);
  widget->ProcessInputEventSynchronouslyForTesting(
      WebCoalescedInputEvent(touch.Clone(), {}, {}, ui::LatencyInfo()),
      base::DoNothing());
  EXPECT_TRUE(listener->GetInvokedStateAndReset());

  const base::UnguessableToken browsing_context_group_token =
      WebView().GetPage()->BrowsingContextGroupToken();

  // Expect listener does not get called, due to devtools flag.
  touch.MovePoint(0, 12, 12);
  WebFrameWidgetImpl::SetIgnoreInputEvents(browsing_context_group_token, true);
  widget->ProcessInputEventSynchronouslyForTesting(
      WebCoalescedInputEvent(touch.Clone(), {}, {}, ui::LatencyInfo()),
      base::DoNothing());
  EXPECT_TRUE(
      WebFrameWidgetImpl::IgnoreInputEvents(browsing_context_group_token));
  EXPECT_FALSE(listener->GetInvokedStateAndReset());
  WebFrameWidgetImpl::SetIgnoreInputEvents(browsing_context_group_token, false);

  // Expect listener does not get called, due to drag.
  touch.MovePoint(0, 14, 14);
  widget->StartDragging(MainFrame().GetFrame(), WebDragData(),
                        kDragOperationCopy, SkBitmap(), gfx::Vector2d(),
                        gfx::Rect());
  widget->ProcessInputEventSynchronouslyForTesting(
      WebCoalescedInputEvent(touch.Clone(), {}, {}, ui::LatencyInfo()),
      base::DoNothing());
  EXPECT_TRUE(widget->DoingDragAndDrop());
  EXPECT_FALSE(
      WebFrameWidgetImpl::IgnoreInputEvents(browsing_context_group_token));
  EXPECT_FALSE(listener->GetInvokedStateAndReset());
}

// Tests that page scale is propagated to all remote frames controlled
// by a widget.
TEST_F(WebFrameWidgetSimTest, PropagateScaleToRemoteFrames) {
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <iframe style='width: 200px; height: 100px;'
        srcdoc='<iframe srcdoc="plain text"></iframe>'>
        </iframe>

      )HTML");
  base::RunLoop().RunUntilIdle();
  EXPECT_TRUE(WebView().MainFrame()->FirstChild());
  {
    WebFrame* grandchild = WebView().MainFrame()->FirstChild()->FirstChild();
    EXPECT_TRUE(grandchild);
    EXPECT_TRUE(grandchild->IsWebLocalFrame());
    frame_test_helpers::SwapRemoteFrame(grandchild,
                                        frame_test_helpers::CreateRemote());
  }
  auto* widget = WebView().MainFrameViewWidget();
  widget->SetPageScaleStateAndLimits(1.3f, true, 1.0f, 3.0f);
  EXPECT_EQ(
      To<WebRemoteFrameImpl>(WebView().MainFrame()->FirstChild()->FirstChild())
          ->GetFrame()
          ->GetPendingVisualPropertiesForTesting()
          .page_scale_factor,
      1.3f);
  WebView().MainFrame()->FirstChild()->FirstChild()->Detach();
}

#if BUILDFLAG(IS_ANDROID)
TEST_F(WebFrameWidgetSimTest, TestCursorAnchorInfoIsEmptyBeforeFocus) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                      "font/woff2");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          border: 0;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
        }
      </style>
      <input type='text' id='first' class='target' />
      )HTML");
  Compositor().BeginFrame();
  // Finish font loading, and trigger invalidations.
  font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  mojom::blink::InputCursorAnchorInfoPtr& actual =
      widget->GetLastCursorAnchorInfoForTesting();
  EXPECT_TRUE(actual.is_null());
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsAreCorrectAfterFocusChange) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                      "font/woff2");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          border: 0;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
        }
      </style>
      <input type='text' id='first' class='target' />
      <input type='text' id='second' class='target' />
      )HTML");
  Compositor().BeginFrame();
  // Finish font loading, and trigger invalidations.
  font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();
  HTMLInputElement* first =
      DynamicTo<HTMLInputElement>(GetElementById("first"));
  HTMLInputElement* second =
      DynamicTo<HTMLInputElement>(GetElementById("second"));
  // Focus the first element and check the line bounds.
  first->SetValue("ABCD");
  first->Focus();
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  Vector<gfx::Rect> expected(Vector({gfx::Rect(0, 0, 40, 10)}));
  Vector<gfx::Rect> actual =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  EXPECT_EQ(expected.size(), actual.size());
  for (wtf_size_t i = 0; i < expected.size(); ++i) {
    EXPECT_EQ(expected.at(i), actual.at(i));
  }

  // Focus the second element and check the line bounds have updated.
  second->SetValue("ABCD EFGH");
  second->Focus();
  gfx::Point origin =
      second->GetBoundingClientRect()->ToEnclosingRect().origin();
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  expected = Vector({gfx::Rect(origin.x(), origin.y(), 90, 10)});
  actual = widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  EXPECT_EQ(expected.size(), actual.size());
  for (wtf_size_t i = 0; i < expected.size(); ++i) {
    EXPECT_EQ(expected.at(i), actual.at(i));
  }
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsAreCorrectForContenteditable) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                      "font/woff2");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          border: 0;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
        }
      </style>
      <div contenteditable id='first' class='target'>ABCD</div>
      )HTML");
  Compositor().BeginFrame();
  // Finish font loading, and trigger invalidations.
  font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();
  Element* first = GetElementById("first");
  first->Focus();
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);

  Vector<gfx::Rect> expected = {gfx::Rect(0, 0, 40, 10)};
  Vector<gfx::Rect> actual =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  EXPECT_THAT(expected, ContainerEq(actual));
}

TEST_F(WebFrameWidgetSimTest, DisplayStateMatchesWindowShowState) {
  base::test::ScopedFeatureList feature_list(
      ScopedDesktopPWAsAdditionalWindowingControlsForTest);

  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
        <!doctype html>
        <style>
        body {
          background-color: white;
        }
        @media (display-state: normal) {
          body {
            background-color: yellow;
          }
        }
        @media (display-state: minimized) {
          body {
            background-color: cyan;
          }
        }
        @media (display-state: maximized) {
          body {
            background-color: red;
          }
        }
        @media (display-state: fullscreen) {
          body {
            background-color: blue;
          }
        }
      </style>
      <body></body>
      )HTML");

  auto* widget = WebView().MainFrameViewWidget();
  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());

  // display-state: normal
  // Default is set in /third_party/blink/renderer/core/frame/settings.json5.
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  EXPECT_EQ(Color::FromRGB(/*yellow*/ 255, 255, 0),
            GetDocument().body()->GetComputedStyle()->VisitedDependentColor(
                GetCSSPropertyBackgroundColor()));

  Vector<std::pair<ui::mojom::blink::WindowShowState, Color>> test_cases = {
      {ui::mojom::blink::WindowShowState::kMinimized,
       Color::FromRGB(/*cyan*/ 0, 255, 255)},
      {ui::mojom::blink::WindowShowState::kMaximized,
       Color::FromRGB(/*red*/ 255, 0, 0)},
      {ui::mojom::blink::WindowShowState::kFullscreen,
       Color::FromRGB(/*blue*/ 0, 0, 255)}};

  for (const auto& [show_state, color] : test_cases) {
    visual_properties.window_show_state = show_state;
    WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
    widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
    EXPECT_EQ(color,
              GetDocument().body()->GetComputedStyle()->VisitedDependentColor(
                  GetCSSPropertyBackgroundColor()));
  }
}

TEST_F(WebFrameWidgetSimTest, ResizableMatchesCanResize) {
  base::test::ScopedFeatureList feature_list(
      ScopedDesktopPWAsAdditionalWindowingControlsForTest);

  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
        <!doctype html>
        <style>
          body {
            /* This should never activate. */
            background-color: white;
          }
          @media (resizable: true) {
            body {
              background-color: yellow;
            }
          }
          @media (resizable: false) {
            body {
              background-color: cyan;
            }
          }
        </style>
        <body></body>
      )HTML");

  auto* widget = WebView().MainFrameViewWidget();
  VisualProperties visual_properties;
  visual_properties.screen_infos = display::ScreenInfos(display::ScreenInfo());

  // resizable: true
  // Default is set in /third_party/blink/renderer/core/frame/settings.json5.
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  EXPECT_EQ(Color::FromRGB(/*yellow*/ 255, 255, 0),
            GetDocument().body()->GetComputedStyle()->VisitedDependentColor(
                GetCSSPropertyBackgroundColor()));

  // resizable: false
  visual_properties.resizable = false;
  WebView().MainFrameWidget()->ApplyVisualProperties(visual_properties);
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  EXPECT_EQ(Color::FromRGB(/*cyan*/ 0, 255, 255),
            GetDocument().body()->GetComputedStyle()->VisitedDependentColor(
                GetCSSPropertyBackgroundColor()));
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsAreCorrectAfterLayoutChange) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                      "font/woff2");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          border: 0;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
        }
      </style>
      <div id='d' style='height: 0;'></div>
      <input type='text' id='first' class='target' />
      )HTML");
  Compositor().BeginFrame();
  // Finish font loading, and trigger invalidations.
  font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();
  HTMLInputElement* first =
      DynamicTo<HTMLInputElement>(GetElementById("first"));
  // Focus the element and check the line bounds.
  first->Focus();
  first->SetValue("hello world");
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  Vector<gfx::Rect> expected =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  // Offset each line bound by 200 pixels downwards (for after layout shift).
  for (auto& i : expected) {
    i.Offset(0, 200);
  }

  GetElementById("d")->setAttribute(html_names::kStyleAttr,
                                    AtomicString("height: 200px"));
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  Vector<gfx::Rect> actual =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  for (wtf_size_t i = 0; i < expected.size(); ++i) {
    EXPECT_EQ(expected.at(i), actual.at(i));
  }
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsAreCorrectAfterPageScroll) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                      "font/woff2");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          border: 0;
          height: 150vh;
          overflow: scrollY;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
          position: absolute;
          top: 100px;
        }
      </style>
      <textarea type='text' id='first' class='target' >
          The quick brown fox jumps over the lazy dog.
      </textarea>
      )HTML");
  Compositor().BeginFrame();
  // Finish font loading, and trigger invalidations.
  font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();
  HTMLTextAreaElement* first =
      DynamicTo<HTMLTextAreaElement>(GetElementById("first"));
  // Focus the element and check the line bounds.
  first->Focus();
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);

  Vector<gfx::Rect> expected;
  for (auto& i :
       widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds) {
    gfx::Rect bound(i.origin(), i.size());
    bound.Offset(0, -50);
    expected.push_back(bound);
  }

  // Scroll by 50 pixels down.
  widget->FocusedLocalFrameInWidget()->View()->LayoutViewport()->ScrollBy(
      ScrollOffset(0, 50), mojom::blink::ScrollType::kUser);
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);

  // As line bounds are calculated in document coordinates, a document scroll
  // should not have any effect. Assert that they are the same as before.
  Vector<gfx::Rect> actual =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  for (wtf_size_t i = 0; i < expected.size(); ++i) {
    EXPECT_EQ(expected.at(i).ToString(), actual.at(i).ToString());
  }
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsAreCorrectAfterElementScroll) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                      "font/woff2");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          border: 0;
          height: 150vh;
          overflow: scrollY;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
          overflow-y: scroll;
          position: absolute;
          top: 150px;
        }
      </style>
      <textarea type='text' id='first' class='target' >
          The quick brown fox jumps over the lazy dog.
          The quick brown fox jumps over the lazy dog.
          The quick brown fox jumps over the lazy dog.
          The quick brown fox jumps over the lazy dog.
      </textarea>
      )HTML");
  Compositor().BeginFrame();
  // Finish font loading, and trigger invalidations.
  font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();
  HTMLTextAreaElement* first =
      DynamicTo<HTMLTextAreaElement>(GetElementById("first"));
  // Focus the element and check the line bounds.
  first->Focus();
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  Vector<gfx::Rect> expected;

  // Offset each line bound by 50 pixels upwards (for after a scroll down).
  for (auto& i :
       widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds) {
    gfx::Rect bound(i.origin(), i.size());
    bound.Offset(0, -50);
    expected.push_back(bound);
  }

  // Scroll element by 50 pixels down.
  GetDocument().FocusedElement()->scrollByForTesting(0, 50);
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);

  Vector<gfx::Rect> actual =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  EXPECT_EQ(expected.size(), actual.size());
  for (wtf_size_t i = 0; i < expected.size(); ++i) {
    EXPECT_EQ(expected.at(i), actual.at(i));
  }
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsAreCorrectAfterCommit) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                      "font/woff2");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          border: 0;
          height: 150vh;
          overflow: scrollY;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
          overflow-y: scroll;
        }
      </style>
      <textarea type='text' id='first' class='target' ></textarea>
      )HTML");
  Compositor().BeginFrame();
  // Finish font loading, and trigger invalidations.
  font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();
  HTMLTextAreaElement* first =
      DynamicTo<HTMLTextAreaElement>(GetElementById("first"));
  // Focus the element and check the line bounds.
  first->Focus();
  gfx::Point origin =
      first->GetBoundingClientRect()->ToEnclosingRect().origin();
  String text = "hello world";
  for (wtf_size_t i = 0; i < text.length(); ++i) {
    first->SetValue(first->Value() + text[i]);
    widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
    EXPECT_EQ(1U, widget->GetLastCursorAnchorInfoForTesting()
                      ->visible_line_bounds.size());
    EXPECT_EQ(
        gfx::Rect(origin.x(), origin.y(), 10 * (i + 1), 10),
        widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds.at(0));
  }
  first->SetValue(first->Value() + "\n");
  String new_text = "goodbye world";
  for (wtf_size_t i = 0; i < new_text.length(); ++i) {
    first->SetValue(first->Value() + new_text[i]);
    widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
    EXPECT_EQ(2U, widget->GetLastCursorAnchorInfoForTesting()
                      ->visible_line_bounds.size());
    EXPECT_EQ(
        gfx::Rect(origin.x(), origin.y() + 10, 10 * (i + 1), 10),
        widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds.at(1));
  }
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsAreCorrectAfterDelete) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  SimSubresourceRequest font_resource("https://example.com/Ahem.woff2",
                                      "font/woff2");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          border: 0;
          height: 150vh;
          overflow: scrollY;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
          overflow-y: scroll;
        }
      </style>
      <textarea type='text' id='first' class='target' ></textarea>
      )HTML");
  Compositor().BeginFrame();
  // Finish font loading, and trigger invalidations.
  font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();
  HTMLTextAreaElement* first =
      DynamicTo<HTMLTextAreaElement>(GetElementById("first"));

  first->Focus();
  first->SetValue("hello world\rgoodbye world");
  gfx::Point origin =
      first->GetBoundingClientRect()->ToEnclosingRect().origin();

  String last_line = "goodbye world";
  for (wtf_size_t i = last_line.length() - 1; i > 0; --i) {
    widget->FocusedWebLocalFrameInWidget()->DeleteSurroundingText(1, 0);
    widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
    EXPECT_EQ(2U, widget->GetLastCursorAnchorInfoForTesting()
                      ->visible_line_bounds.size());
    EXPECT_EQ(
        gfx::Rect(origin.x(), origin.y() + 10, 10 * i, 10),
        widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds.at(1));
  }

  // Remove the last character on the second line.
  // This is outside the for loop as after this happens, there should only be 1
  // line bound.
  widget->FocusedWebLocalFrameInWidget()->DeleteSurroundingText(1, 0);
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  EXPECT_EQ(
      1U,
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds.size());

  // Remove the new line character.
  widget->FocusedWebLocalFrameInWidget()->DeleteSurroundingText(1, 0);
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  EXPECT_EQ(
      1U,
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds.size());

  String first_line = "hello world";
  for (wtf_size_t i = first_line.length() - 1; i > 0; --i) {
    widget->FocusedWebLocalFrameInWidget()->DeleteSurroundingText(1, 0);
    widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
    EXPECT_EQ(1U, widget->GetLastCursorAnchorInfoForTesting()
                      ->visible_line_bounds.size());
    EXPECT_EQ(
        gfx::Rect(origin.x(), origin.y(), 10 * i, 10),
        widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds.at(0));
  }

  // Remove last character
  widget->FocusedWebLocalFrameInWidget()->DeleteSurroundingText(1, 0);
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  EXPECT_EQ(
      0U,
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds.size());
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsInFrame) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest main_resource("https://example.com/test.html", "text/html");
  SimRequest child_frame_resource("https://example.com/child_frame.html",
                                  "text/html");
  SimSubresourceRequest child_font_resource("https://example.com/Ahem.woff2",
                                            "font/woff2");

  LoadURL("https://example.com/test.html");
  main_resource.Complete(
      R"HTML(
        <!doctype html>
        <style>
          html, body, iframe {
            margin: 0;
            padding: 0;
            border: 0;
          }
        </style>
        <div style='height: 123px;'></div>
        <iframe src='https://example.com/child_frame.html'
                id='child_frame' width='300px' height='300px'></iframe>)HTML");
  Compositor().BeginFrame();

  child_frame_resource.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
        }
      </style>
      <div style='height: 42px;'></div>
      <input type='text' id='first' class='target' value='ABCD' />
      <script>
        first.focus();
      </script>
      )HTML");
  Compositor().BeginFrame();

  child_font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();

  Vector<gfx::Rect> expected(Vector({gfx::Rect(0, /* 123+42= */ 165, 40, 10)}));
  Vector<gfx::Rect> actual =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  EXPECT_EQ(expected.size(), actual.size());
  for (wtf_size_t i = 0; i < expected.size(); ++i) {
    EXPECT_EQ(expected.at(i), actual.at(i));
  }
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsWithDifferentZoom) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest main_resource("https://example.com/test.html", "text/html");
  SimRequest child_frame_resource("https://example.com/child_frame.html",
                                  "text/html");
  SimSubresourceRequest child_font_resource("https://example.com/Ahem.woff2",
                                            "font/woff2");

  LoadURL("https://example.com/test.html");
  main_resource.Complete(
      R"HTML(
        <!doctype html>
        <style>
          html, body, iframe {
            margin: 0;
            padding: 0;
            border: 0;
          }
          html {
            zoom: 1.2;
          }
        </style>
        <div style='height: 70px;'></div>
        <iframe src='https://example.com/child_frame.html'
                id='child_frame' width='300px' height='300px'></iframe>)HTML");
  Compositor().BeginFrame();

  child_frame_resource.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        html {
          zoom: 1.5;
        }
        body {
          margin: 0;
          padding: 0;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
        }
      </style>
      <div style='height: 40px;'></div>
      <input type='text' id='first' class='target' value='ABCD' />
      <script>
        first.focus();
      </script>
      )HTML");
  Compositor().BeginFrame();

  child_font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();

  Vector<gfx::Rect> expected(
      Vector({gfx::Rect(0, /* 70*1.2+40*1.2*1.5= */ 156, /* 40*1.2*1.5= */ 72,
                        /* 10*1.2*1.5= */ 18)}));
  Vector<gfx::Rect> actual =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  EXPECT_EQ(expected.size(), actual.size());
  for (wtf_size_t i = 0; i < expected.size(); ++i) {
    EXPECT_EQ(expected.at(i), actual.at(i));
  }
}

TEST_F(WebFrameWidgetSimTest, TestLineBoundsAreClippedInSubframe) {
  WebView().ResizeVisualViewport(gfx::Size(200, 200));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest main_resource("https://example.com/test.html", "text/html");
  SimRequest child_frame_resource("https://example.com/child_frame.html",
                                  "text/html");
  SimSubresourceRequest child_font_resource("https://example.com/Ahem.woff2",
                                            "font/woff2");

  LoadURL("https://example.com/test.html");
  main_resource.Complete(
      R"HTML(
        <!doctype html>
        <style>
          html, body, iframe {
            margin: 0;
            padding: 0;
            border: 0;
          }
        </style>
        <div style='height: 100px;'></div>
        <iframe src='https://example.com/child_frame.html'
                id='child_frame' width='200px' height='100px'></iframe>)HTML");
  Compositor().BeginFrame();

  child_frame_resource.Complete(
      R"HTML(
      <!doctype html>
      <style>
        @font-face {
          font-family: custom-font;
          src: url(https://example.com/Ahem.woff2) format("woff2");
        }
        body {
          margin: 0;
          padding: 0;
          zoom: 11;
        }
        .target {
          font: 10px/1 custom-font, monospace;
          margin: 0;
          padding: 0;
          border: none;
        }
      </style>
      <input type='text' id='first' class='target' value='ABCD' />
      <script>
        first.focus();
      </script>
      )HTML");
  Compositor().BeginFrame();

  child_font_resource.Complete(
      *test::ReadFromFile(test::CoreTestDataPath("Ahem.woff2")));
  Compositor().BeginFrame();

  // The expected top value is 100 because of the spacer div in the main frame.
  // The expected width is 40 * 11 = 440 but this should be clipped to the
  // screen width which is 200px.
  // The expected height is 10 * 11 = 110 but this should be clipped as to the
  // screen height of 200px - 100px for the top of the bound.
  Vector<gfx::Rect> expected(Vector({gfx::Rect(0, 100, 200, 100)}));
  Vector<gfx::Rect> actual =
      widget->GetLastCursorAnchorInfoForTesting()->visible_line_bounds;
  EXPECT_EQ(expected.size(), actual.size());
  for (wtf_size_t i = 0; i < expected.size(); ++i) {
    EXPECT_EQ(expected.at(i), actual.at(i));
  }
}

TEST_F(WebFrameWidgetSimTest, TestCursorAnchorInfoWithEditContext) {
  WebView().ResizeVisualViewport(gfx::Size(1000, 1000));
  auto* widget = WebView().MainFrameViewWidget();
  SimRequest request("https://example.com/test.html", "text/html");
  LoadURL("https://example.com/test.html");
  request.Complete(
      R"HTML(
      <!doctype html>
      <div id="target" style='width:200px;height:200px'></div>
      <script>
        const editContext = new EditContext();
        const target = document.getElementById('target');
        target.editContext = editContext;
        target.focus();
        let controlBounds = new DOMRect(10, 20, 100, 50);
        editContext.updateControlBounds(controlBounds);
        let selectionBounds = new DOMRect(15, 25, 2, 10);
        editContext.updateSelectionBounds(selectionBounds);
      </script>
      )HTML");
  Compositor().BeginFrame();
  widget->UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);

  // Directly verify CalculateCursorAnchorInfo using ForTesting helper
  mojom::blink::InputCursorAnchorInfoPtr info =
      widget->CalculateCursorAnchorInfoForTesting(/*update_requested=*/true);
  ASSERT_TRUE(info);
  EXPECT_EQ(gfx::RectF(10, 20, 100, 50),
            info->editor_bounds_info->editor_bounds);
  EXPECT_TRUE(info->insertion_marker.has_value());
  EXPECT_EQ(gfx::Rect(15, 25, 2, 10), info->insertion_marker.value());

  // Also verify UpdateCursorAnchorInfo properly populates
  // last_cursor_anchor_info_
  widget->UpdateCursorAnchorInfo(/*update_requested=*/true);
  mojom::blink::InputCursorAnchorInfoPtr& actual =
      widget->GetLastCursorAnchorInfoForTesting();
  ASSERT_TRUE(actual);
  EXPECT_EQ(gfx::RectF(10, 20, 100, 50),
            actual->editor_bounds_info->editor_bounds);
  EXPECT_TRUE(actual->insertion_marker.has_value());
  EXPECT_EQ(gfx::Rect(15, 25, 2, 10), actual->insertion_marker.value());
}
#endif  // BUILDFLAG(IS_ANDROID)

class WebFrameWidgetEditContextBoundsSimTest : public WebFrameWidgetSimTest {
 protected:
  // Loads a page with a focused element whose EditContext is active, and
  // flushes the initial frame and TextInputStateChanged IPCs.
  void LoadPageWithActiveEditContext() {
    SimRequest request("https://example.com/test.html", "text/html");
    LoadURL("https://example.com/test.html");
    request.Complete(R"HTML(
        <!doctype html>
        <div id="target" style="width:200px;height:200px"></div>
        <script>
          target.editContext = new EditContext();
          target.focus();
        </script>
        )HTML");
    Compositor().BeginFrame();
    test::RunPendingTasks();
  }

  // Runs JS outside of any frame, like a setTimeout/debounce callback would.
  void RunScript(const char* script) {
    MainFrame().ExecuteScript(WebScriptSource(WebString::FromUtf8(script)));
  }

  void BeginFrameAndFlushIpcs() {
    Compositor().BeginFrame();
    test::RunPendingTasks();
  }

  frame_test_helpers::TestWebFrameWidgetHost& Host() {
    return GetWebFrameWidget().WidgetHost();
  }
};

// Regression test: EditContext.updateSelectionBounds() and
// updateControlBounds() called from an async task (which neither mutates the
// DOM nor dirties layout) must schedule a frame so that the new bounds are sent
// to the browser via TextInputStateChanged.
TEST_F(WebFrameWidgetEditContextBoundsSimTest,
       BoundsUpdateSchedulesFrameAndSendsTextInputState) {
  LoadPageWithActiveEditContext();
  ASSERT_FALSE(Compositor().NeedsBeginFrame());

  // Simulate a debounced caret update, as done by e.g. Google Docs.
  RunScript(
      "target.editContext.updateSelectionBounds(new DOMRect(15, 25, 2, 10));");
  ASSERT_TRUE(Compositor().NeedsBeginFrame());
  BeginFrameAndFlushIpcs();
  ASSERT_TRUE(Host().LastTextInputState());
  EXPECT_EQ(gfx::Rect(15, 25, 2, 10),
            Host().LastTextInputState()->edit_context_selection_bounds);

  // Setting identical bounds is a no-op and should not request a frame.
  RunScript(
      "target.editContext.updateSelectionBounds(new DOMRect(15, 25, 2, 10));");
  EXPECT_FALSE(Compositor().NeedsBeginFrame());

  // Control bounds changes are also propagated.
  RunScript(
      "target.editContext.updateControlBounds(new DOMRect(10, 20, 100, 50));");
  ASSERT_TRUE(Compositor().NeedsBeginFrame());
  BeginFrameAndFlushIpcs();
  ASSERT_TRUE(Host().LastTextInputState());
  EXPECT_EQ(gfx::Rect(10, 20, 100, 50),
            Host().LastTextInputState()->edit_context_control_bounds);
  EXPECT_EQ(gfx::Rect(15, 25, 2, 10),
            Host().LastTextInputState()->edit_context_selection_bounds);

  // Multiple updates before the next frame are coalesced into a single IPC
  // carrying the latest bounds.
  const size_t count_before = Host().TextInputStateChangedCount();
  RunScript(R"JS(
      target.editContext.updateSelectionBounds(new DOMRect(30, 40, 2, 10));
      target.editContext.updateSelectionBounds(new DOMRect(50, 60, 2, 10));
  )JS");
  ASSERT_TRUE(Compositor().NeedsBeginFrame());
  BeginFrameAndFlushIpcs();
  EXPECT_EQ(count_before + 1, Host().TextInputStateChangedCount());
  EXPECT_EQ(gfx::Rect(50, 60, 2, 10),
            Host().LastTextInputState()->edit_context_selection_bounds);
}

// Bounds updates on an EditContext that is not the active one should not
// request frames.
TEST_F(WebFrameWidgetEditContextBoundsSimTest,
       InactiveEditContextDoesNotScheduleFrame) {
  LoadPageWithActiveEditContext();
  ASSERT_FALSE(Compositor().NeedsBeginFrame());

  RunScript(R"JS(
      const inactive = new EditContext();
      inactive.updateSelectionBounds(new DOMRect(1, 2, 3, 4));
      inactive.updateControlBounds(new DOMRect(5, 6, 7, 8));
  )JS");
  EXPECT_FALSE(Compositor().NeedsBeginFrame());
}

// With the fix disabled, an async bounds update leaves the browser with stale
// bounds until some unrelated frame occurs. This documents the original bug.
TEST_F(WebFrameWidgetEditContextBoundsSimTest, KillSwitchRestoresOldBehavior) {
  ScopedEditContextBoundsUpdateSchedulesFrameForTest disable_fix(false);
  LoadPageWithActiveEditContext();
  ASSERT_FALSE(Compositor().NeedsBeginFrame());
  const size_t count_before = Host().TextInputStateChangedCount();

  RunScript(
      "target.editContext.updateSelectionBounds(new DOMRect(15, 25, 2, 10));");
  EXPECT_FALSE(Compositor().NeedsBeginFrame());
  test::RunPendingTasks();
  EXPECT_EQ(count_before, Host().TextInputStateChangedCount());
}

class EventHandlingWebFrameWidgetSimTest : public SimTest {
 public:
  void SetUp() override {
    SimTest::SetUp();

    WebView().StopDeferringMainFrameUpdate();
    GetWebFrameWidget().UpdateCompositorViewportRect(gfx::Rect(200, 100));
    Compositor().BeginFrame();
  }

  frame_test_helpers::TestWebFrameWidget* CreateWebFrameWidget(
      base::PassKey<WebLocalFrame> pass_key,
      CrossVariantMojoAssociatedRemote<
          mojom::blink::FrameWidgetHostInterfaceBase> frame_widget_host,
      CrossVariantMojoAssociatedReceiver<mojom::blink::FrameWidgetInterfaceBase>
          frame_widget,
      CrossVariantMojoAssociatedRemote<mojom::blink::WidgetHostInterfaceBase>
          widget_host,
      CrossVariantMojoAssociatedReceiver<mojom::blink::WidgetInterfaceBase>
          widget,
      scoped_refptr<base::SingleThreadTaskRunner> task_runner,
      const viz::FrameSinkId& frame_sink_id,
      bool hidden,
      bool never_composited,
      bool is_for_child_local_root,
      bool is_for_nested_main_frame,
      bool is_for_scalable_page) override {
    return MakeGarbageCollected<TestWebFrameWidget>(
        pass_key, std::move(frame_widget_host), std::move(frame_widget),
        std::move(widget_host), std::move(widget), std::move(task_runner),
        frame_sink_id, hidden, never_composited, is_for_child_local_root,
        is_for_nested_main_frame, is_for_scalable_page);
  }

 protected:
  // A test `cc::SwapPromise` implementation that can be used to track the state
  // of the swap promise.
  class TestSwapPromise : public cc::SwapPromise {
   public:
    enum class State {
      kPending,
      kResolved,
      kBroken,
      kMaxValue = kBroken,
    };

    explicit TestSwapPromise(State* state) : state_(state) {
      DCHECK(state_);
      *state_ = State::kPending;
    }

    void DidActivate() override {}

    void WillSwap(viz::CompositorFrameMetadata* metadata) override {}

    void DidSwap() override {
      DCHECK_EQ(State::kPending, *state_);
      *state_ = State::kResolved;
    }

    DidNotSwapAction DidNotSwap(DidNotSwapReason reason,
                                base::TimeTicks) override {
      DCHECK_EQ(State::kPending, *state_);
      *state_ = State::kBroken;
      return DidNotSwapAction::BREAK_PROMISE;
    }

    int64_t GetTraceId() const override { return 0; }

   private:
    const raw_ptr<State, UnprotectedInRelease | DanglingUntriaged> state_;
  };

  // A test `WebFrameWidget` implementation that fakes handling of an event.
  class TestWebFrameWidget : public frame_test_helpers::TestWebFrameWidget {
   public:
    using frame_test_helpers::TestWebFrameWidget::TestWebFrameWidget;

    WebInputEventResult HandleInputEvent(
        const WebCoalescedInputEvent& coalesced_event) override {
      if (event_causes_update_) {
        RequestUpdateIfNecessary();
      }
      return WebInputEventResult::kHandledApplication;
    }

    void set_event_causes_update(bool event_causes_update) {
      event_causes_update_ = event_causes_update;
    }

    void RequestUpdateIfNecessary() {
      if (update_requested_) {
        return;
      }

      LayerTreeHost()->SetNeedsCommit();
      update_requested_ = true;
    }

    void QueueSwapPromise(TestSwapPromise::State* state) {
      LayerTreeHost()->GetSwapPromiseManager()->QueueSwapPromise(
          std::make_unique<TestSwapPromise>(state));
    }

    void SendInputEventAndWaitForDispatch(
        std::unique_ptr<WebInputEvent> event) {
      MainThreadEventQueue* input_event_queue =
          GetWidgetInputHandlerManager()->input_event_queue();
      input_event_queue->HandleEvent(
          std::make_unique<WebCoalescedInputEvent>(std::move(event),
                                                   ui::LatencyInfo()),
          MainThreadEventQueue::DispatchType::kNonBlocking,
          mojom::blink::InputEventResultState::kSetNonBlocking,
          WebInputEventAttribution(), nullptr, base::DoNothing());
      FlushInputHandlerTasks();
    }

    void CompositeAndWaitForPresentation(SimCompositor& compositor) {
      base::RunLoop swap_run_loop;
      base::RunLoop presentation_run_loop;

      // Register callbacks for swap and presentation times.
      base::TimeTicks swap_time;
      NotifySwapAndPresentationTimeForTesting(
          {blink::BindOnce(
               [](base::OnceClosure swap_quit_closure,
                  base::TimeTicks* swap_time, base::TimeTicks timestamp) {
                 DCHECK(!timestamp.is_null());
                 *swap_time = timestamp;
                 std::move(swap_quit_closure).Run();
               },
               swap_run_loop.QuitClosure(), blink::Unretained(&swap_time)),
           blink::BindOnce(
               [](base::OnceClosure presentation_quit_closure,
                  const viz::FrameTimingDetails& presentation_details) {
                 base::TimeTicks timestamp =
                     presentation_details.presentation_feedback.timestamp;
                 CHECK(!timestamp.is_null());
                 std::move(presentation_quit_closure).Run();
               },
               presentation_run_loop.QuitClosure())});

      // Composite and wait for the swap to complete.
      compositor.BeginFrame(/*time_delta_in_seconds=*/0.016, /*raster=*/true);
      swap_run_loop.Run();

      // Present and wait for it to complete.
      viz::FrameTimingDetails timing_details;
      timing_details.presentation_feedback = gfx::PresentationFeedback(
          swap_time + base::Milliseconds(2), base::Milliseconds(16), 0);
      LastCreatedFrameSink()->NotifyDidPresentCompositorFrame(1,
                                                              timing_details);
      presentation_run_loop.Run();
    }

   private:
    // Whether an update is already requested. Used to avoid calling
    // `LayerTreeHost::SetNeedsCommit()` multiple times.
    bool update_requested_ = false;

    // Whether handling of the event should end up in an update or not.
    bool event_causes_update_ = false;
  };

  TestWebFrameWidget& GetTestWebFrameWidget() {
    return static_cast<TestWebFrameWidget&>(GetWebFrameWidget());
  }
};

// Verifies that when a non-rAF-aligned event is handled without causing an
// update, swap promises will be broken.
TEST_F(EventHandlingWebFrameWidgetSimTest, NonRafAlignedEventWithoutUpdate) {
  TestSwapPromise::State swap_promise_state;
  GetTestWebFrameWidget().QueueSwapPromise(&swap_promise_state);
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().set_event_causes_update(false);

  GetTestWebFrameWidget().SendInputEventAndWaitForDispatch(
      std::make_unique<WebKeyboardEvent>(
          WebInputEvent::Type::kRawKeyDown, WebInputEvent::kNoModifiers,
          WebInputEvent::GetStaticTimeStampForTests()));
  EXPECT_EQ(TestSwapPromise::State::kBroken, swap_promise_state);
}

// Verifies that when a non-rAF-aligned event is handled without causing an
// update while an update is already requested, swap promises won't be broken.
TEST_F(EventHandlingWebFrameWidgetSimTest,
       NonRafAlignedEventWithoutUpdateAfterUpdate) {
  GetTestWebFrameWidget().RequestUpdateIfNecessary();

  TestSwapPromise::State swap_promise_state;
  GetTestWebFrameWidget().QueueSwapPromise(&swap_promise_state);
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().set_event_causes_update(false);

  GetTestWebFrameWidget().SendInputEventAndWaitForDispatch(
      std::make_unique<WebKeyboardEvent>(
          WebInputEvent::Type::kRawKeyDown, WebInputEvent::kNoModifiers,
          WebInputEvent::GetStaticTimeStampForTests()));
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().CompositeAndWaitForPresentation(Compositor());
  EXPECT_EQ(TestSwapPromise::State::kResolved, swap_promise_state);
}

// Verifies that when a non-rAF-aligned event is handled and causes an update,
// swap promises won't be broken.
TEST_F(EventHandlingWebFrameWidgetSimTest, NonRafAlignedEventWithUpdate) {
  TestSwapPromise::State swap_promise_state;
  GetTestWebFrameWidget().QueueSwapPromise(&swap_promise_state);
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().set_event_causes_update(true);

  GetTestWebFrameWidget().SendInputEventAndWaitForDispatch(
      std::make_unique<WebKeyboardEvent>(
          WebInputEvent::Type::kRawKeyDown, WebInputEvent::kNoModifiers,
          WebInputEvent::GetStaticTimeStampForTests()));
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().CompositeAndWaitForPresentation(Compositor());
  EXPECT_EQ(TestSwapPromise::State::kResolved, swap_promise_state);
}

// Verifies that when a rAF-aligned event is handled without causing an update,
// swap promises won't be broken.
TEST_F(EventHandlingWebFrameWidgetSimTest, RafAlignedEventWithoutUpdate) {
  TestSwapPromise::State swap_promise_state;
  GetTestWebFrameWidget().QueueSwapPromise(&swap_promise_state);
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().set_event_causes_update(false);

  GetTestWebFrameWidget().SendInputEventAndWaitForDispatch(
      std::make_unique<WebMouseEvent>(WebInputEvent::Type::kMouseMove, 0,
                                      base::TimeTicks::Now()));
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().CompositeAndWaitForPresentation(Compositor());
  EXPECT_EQ(TestSwapPromise::State::kResolved, swap_promise_state);
}

// Verifies that when a rAF-aligned event is handled and causes an update, swap
// promises won't be broken.
TEST_F(EventHandlingWebFrameWidgetSimTest, RafAlignedEventWithUpdate) {
  TestSwapPromise::State swap_promise_state;
  GetTestWebFrameWidget().QueueSwapPromise(&swap_promise_state);
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().set_event_causes_update(true);

  GetTestWebFrameWidget().SendInputEventAndWaitForDispatch(
      std::make_unique<WebMouseEvent>(WebInputEvent::Type::kMouseMove, 0,
                                      base::TimeTicks::Now()));
  EXPECT_EQ(TestSwapPromise::State::kPending, swap_promise_state);

  GetTestWebFrameWidget().CompositeAndWaitForPresentation(Compositor());
  EXPECT_EQ(TestSwapPromise::State::kResolved, swap_promise_state);
}

#if !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_IOS)

class WebFrameWidgetAdditionalWindowingControlsTest : public SimTest {
 public:
  WebFrameWidgetAdditionalWindowingControlsTest()
      : SimTest(base::test::TaskEnvironment::TimeSource::MOCK_TIME) {}
  void SetUp() override {
    feature_list_.InitAndEnableFeature(
        features::kDesktopPWAsAdditionalWindowingControls);
    SimTest::SetUp();
  }
  void FastForwardBy(base::TimeDelta delta) {
    task_environment().FastForwardBy(delta);
  }

 private:
  base::test::ScopedFeatureList feature_list_;
};

TEST_F(WebFrameWidgetAdditionalWindowingControlsTest, MaximizeCallbackCalled) {
  using ui::mojom::blink::WindowShowState;

  const std::vector<WindowShowState> start_states = {
      WindowShowState::kDefault, WindowShowState::kNormal,
      WindowShowState::kMinimized, WindowShowState::kFullscreen};

  for (const WindowShowState start_state : start_states) {
    SCOPED_TRACE(testing::Message() << "Testing transition from " << start_state
                                    << " to " << WindowShowState::kMaximized);
    base::MockOnceCallback<void(bool)> maximize_callback;
    EXPECT_CALL(maximize_callback, Run(true));

    WebView().MainFrameViewWidget()->MaximizeRequested(maximize_callback.Get());
    WebView().MainFrameViewWidget()->OnWindowShowStateChanged(
        /*old_state=*/start_state,
        /*new_state=*/WindowShowState::kMaximized);
  }
}

TEST_F(WebFrameWidgetAdditionalWindowingControlsTest, MinimizeCallbackCalled) {
  using ui::mojom::blink::WindowShowState;

  const std::vector<WindowShowState> start_states = {
      WindowShowState::kDefault, WindowShowState::kNormal,
      WindowShowState::kMaximized, WindowShowState::kFullscreen};

  for (const WindowShowState start_state : start_states) {
    SCOPED_TRACE(testing::Message() << "Testing transition from " << start_state
                                    << " to " << WindowShowState::kMinimized);
    base::MockOnceCallback<void(bool)> minimize_callback;
    EXPECT_CALL(minimize_callback, Run(true));

    WebView().MainFrameViewWidget()->MinimizeRequested(minimize_callback.Get());
    WebView().MainFrameViewWidget()->OnWindowShowStateChanged(
        /*old_state=*/start_state,
        /*new_state=*/WindowShowState::kMinimized);
  }
}

TEST_F(WebFrameWidgetAdditionalWindowingControlsTest,
       RestoreToNormalCallbackCalled) {
  using ui::mojom::blink::WindowShowState;

  const std::vector<WindowShowState> start_states = {
      WindowShowState::kMinimized, WindowShowState::kMaximized,
      WindowShowState::kFullscreen};

  for (const WindowShowState start_state : start_states) {
    SCOPED_TRACE(testing::Message() << "Testing transition from " << start_state
                                    << " to " << WindowShowState::kNormal);
    base::MockOnceCallback<void(bool)> restore_callback;
    EXPECT_CALL(restore_callback, Run(true));

    WebView().MainFrameViewWidget()->RestoreRequested(restore_callback.Get());
    WebView().MainFrameViewWidget()->OnWindowShowStateChanged(
        /*old_state=*/start_state,
        /*new_state=*/WindowShowState::kNormal);
  }
}

TEST_F(WebFrameWidgetAdditionalWindowingControlsTest,
       RestoreToMaximizedCallbackCalled) {
  using ui::mojom::blink::WindowShowState;

  const std::vector<WindowShowState> start_states = {
      WindowShowState::kMinimized, WindowShowState::kFullscreen};

  for (const WindowShowState start_state : start_states) {
    SCOPED_TRACE(testing::Message() << "Testing transition from " << start_state
                                    << " to " << WindowShowState::kMaximized);
    base::MockOnceCallback<void(bool)> restore_callback;
    EXPECT_CALL(restore_callback, Run(true));

    WebView().MainFrameViewWidget()->RestoreRequested(restore_callback.Get());
    WebView().MainFrameViewWidget()->OnWindowShowStateChanged(
        /*old_state=*/start_state,
        /*new_state=*/WindowShowState::kMaximized);
  }
}

TEST_F(WebFrameWidgetAdditionalWindowingControlsTest,
       SetResizableCallbackCalled) {
  const std::vector<bool> values_to_test = {true, false};
  for (const bool value_to_test : values_to_test) {
    base::MockOnceCallback<void(bool)> set_resizable_callback;
    EXPECT_CALL(set_resizable_callback, Run(true));

    WebView().MainFrameViewWidget()->SetResizableRequested(
        value_to_test, set_resizable_callback.Get());
    WebView().MainFrameViewWidget()->OnResizableChanged(
        /*new_resizable=*/value_to_test);
  }
}

TEST_F(WebFrameWidgetAdditionalWindowingControlsTest,
       WindowShowStateChangeTimeout) {
  using ui::mojom::blink::WindowShowState;
  static constexpr base::TimeDelta kWindowShowStateChangeTimeout =
      base::Seconds(5);

  {
    base::MockOnceCallback<void(bool)> maximize_callback;
    EXPECT_CALL(maximize_callback, Run(false));
    WebView().MainFrameViewWidget()->MaximizeRequested(maximize_callback.Get());
    FastForwardBy(kWindowShowStateChangeTimeout + base::Seconds(1));
    WebView().MainFrameViewWidget()->OnWindowShowStateChanged(
        /*old_state=*/WindowShowState::kNormal,
        /*new_state=*/WindowShowState::kMaximized);
  }
  {
    base::MockOnceCallback<void(bool)> minimize_callback;
    EXPECT_CALL(minimize_callback, Run(false));
    WebView().MainFrameViewWidget()->MinimizeRequested(minimize_callback.Get());
    FastForwardBy(kWindowShowStateChangeTimeout + base::Seconds(1));
    WebView().MainFrameViewWidget()->OnWindowShowStateChanged(
        /*old_state=*/WindowShowState::kMaximized,
        /*new_state=*/WindowShowState::kMinimized);
  }
  {
    base::MockOnceCallback<void(bool)> restore_callback;
    EXPECT_CALL(restore_callback, Run(false));
    WebView().MainFrameViewWidget()->RestoreRequested(restore_callback.Get());
    FastForwardBy(kWindowShowStateChangeTimeout + base::Seconds(1));
    WebView().MainFrameViewWidget()->OnWindowShowStateChanged(
        /*old_state=*/WindowShowState::kMinimized,
        /*new_state=*/WindowShowState::kMaximized);
  }
}

TEST_F(WebFrameWidgetAdditionalWindowingControlsTest, SetResizableTimeout) {
  static constexpr base::TimeDelta kWindowShowStateChangeTimeout =
      base::Seconds(5);
  WebView().MainFrameViewWidget()->SetResizableRequested(/*resizable=*/false,
                                                         base::DoNothing());
  WebView().MainFrameViewWidget()->OnResizableChanged(/*new_resizable=*/false);

  base::MockOnceCallback<void(bool)> set_resizable_callback;
  EXPECT_CALL(set_resizable_callback, Run(false));
  WebView().MainFrameViewWidget()->SetResizableRequested(
      /*resizable=*/true, set_resizable_callback.Get());
  FastForwardBy(kWindowShowStateChangeTimeout + base::Seconds(1));
  WebView().MainFrameViewWidget()->OnResizableChanged(/*new_resizable=*/true);
}

#endif  // !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_IOS)


TEST_F(WebFrameWidgetOwnedLocalDropSimTest, FlatLabelAssociationDuringEnterBlocksFurtherDispatch) {
  LoadTargets();
  A()->SetInnerHTMLWithoutTrustedTypes("<div id=flat-hit slot=drop style='inset:0;width:100px;height:100px'></div>");
  auto& shadow = A()->AttachShadowRootForTesting(ShadowRootMode::kOpen);
  shadow.SetInnerHTMLWithoutTrustedTypes(
      "<label id=flat-label style='display:contents'><slot id=flat-slot name=drop></slot></label>"
      "<input id=flat-control type=password readonly style='position:absolute;left:1000px'>");
  Widget().UpdateAllLifecyclePhases(DocumentUpdateReason::kTest);
  auto* hit = GetDocument().getElementById(AtomicString("flat-hit"));
  auto* label = To<HTMLLabelElement>(shadow.getElementById(AtomicString("flat-label")));
  auto* slot = shadow.getElementById(AtomicString("flat-slot"));
  auto* control = shadow.getElementById(AtomicString("flat-control"));
  ASSERT_TRUE(hit && label && slot && control);
  ASSERT_FALSE(label->Control());
  ASSERT_EQ(A(), hit->parentNode());
  ASSERT_EQ(slot, FlatTreeTraversal::Parent(*hit));
  ASSERT_EQ(label, FlatTreeTraversal::Parent(*slot));
  ASSERT_EQ(hit, GetDocument().GetFrame()->GetEventHandler().ResolveDragTarget(
      static_cast<const WebMouseEvent&>(Mouse(WebInputEvent::Type::kMouseMove, gfx::PointF(320, 20)).Event())));
  auto* accepted = Accept(A());
  auto* overs = Count(A(), event_type_names::kDragover);
  bool associated = false;
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  Persistent<OwnedMouseInputState> captured_owner = GetDocument().GetFrame()->GetEventHandler().MouseEventManagerForOwnedInput()->CurrentOwnedMouseInput();
  Persistent<DataTransfer> captured_transfer = GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get();
  const auto generation = GetDocument().GetPage()->GetDragController().OrdinaryTargetGeneration();
  ASSERT_TRUE(captured_owner && captured_transfer);
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        label->setAttribute(html_names::kForAttr, control->GetIdAttribute());
        ASSERT_EQ(control, label->Control());
        ASSERT_EQ(A(), hit->parentNode());
        ASSERT_EQ(slot, FlatTreeTraversal::Parent(*hit));
        ASSERT_EQ(label, FlatTreeTraversal::Parent(*slot));
        ASSERT_TRUE(captured_owner->IsCurrent());
        ASSERT_EQ(captured_owner.Get(), GetDocument().GetFrame()->GetEventHandler().MouseEventManagerForOwnedInput()->CurrentOwnedMouseInput());
        ASSERT_EQ(captured_transfer.Get(), GetDocument().GetPage()->GetDragController().GetDragState().drag_data_transfer_.Get());
        ASSERT_EQ(generation, GetDocument().GetPage()->GetDragController().OrdinaryTargetGeneration());
        associated = true;
      })), false);
  const auto result = Drop(owner);
  ASSERT_TRUE(associated);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_EQ(0, accepted->drops);
  EXPECT_EQ(0, overs->count);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, DirtyEditableEnterCannotDispatchOverBeforeFreshPolicy) {
  LoadTargets();
  auto* accepted = Accept(A());
  auto* overs = Count(A(), event_type_names::kDragover);
  ASSERT_FALSE(IsEditable(*A()));
  bool changed = false;
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        A()->setAttribute(html_names::kContenteditableAttr, AtomicString("true"));
        changed = true;  // No test-side style/layout/hit-test flush here.
      })), false);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  ASSERT_TRUE(changed);
  EXPECT_TRUE(IsEditable(*A()));
  EXPECT_EQ(0, overs->count);
  EXPECT_EQ(0, accepted->drops);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}

TEST_F(WebFrameWidgetOwnedLocalDropSimTest, EnterChangingRoleToTextboxCannotDispatchOver) {
  LoadTargets();
  auto* accepted = Accept(A());
  auto* overs = Count(A(), event_type_names::kDragover);
  bool changed = false;
  A()->addEventListener(event_type_names::kDragenter,
      MakeGarbageCollected<DragCaptureOnceListener>(base::BindLambdaForTesting([&] {
        A()->setAttribute(html_names::kRoleAttr, AtomicString("textbox"));
        changed = true;
      })), false);
  WebOwnedMouseInput owner;
  ASSERT_TRUE(Begin(owner));
  const auto result = Drop(owner);
  ASSERT_TRUE(changed);
  EXPECT_EQ(AtomicString("textbox"), A()->FastGetAttribute(html_names::kRoleAttr));
  EXPECT_EQ(0, overs->count);
  EXPECT_EQ(0, accepted->drops);
  EXPECT_FALSE(result.drop_dispatch_started);
  EXPECT_FALSE(Pressed());
  EXPECT_FALSE(Widget().DoingDragAndDrop());
  CheckNormalClick();
}

}  // namespace blink
