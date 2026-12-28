// Copyright 2021 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/image_editor/screenshot_flow.h"

#include <memory>
#include <algorithm>
#include <cstdlib>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/i18n/rtl.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/supports_user_data.h"
#include "base/task/sequenced_task_runner.h"
#include "build/build_config.h"
#include "cc/paint/paint_flags.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/visibility.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/cursor/cursor.h"
#include "ui/base/models/image_model.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/compositor/layer_textured.h"
#include "ui/compositor/paint_recorder.h"
#include "ui/events/event_target.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/image/image.h"
#include "ui/gfx/native_ui_types.h"
#include "ui/gfx/render_text.h"
#include "ui/snapshot/snapshot.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/border.h"
#include "ui/views/bubble/bubble_dialog_delegate_view.h"
#include "ui/views/controls/button/label_button.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/vector_icons.h"
#include "ui/views/widget/widget.h"

#if BUILDFLAG(IS_MAC)
#include "chrome/browser/image_editor/event_capture_mac.h"
#include "components/lens/lens_features.h"
#include "content/public/browser/render_view_host.h"
#endif

#if defined(USE_AURA)
#include "ui/aura/window.h"
#include "ui/wm/core/window_util.h"
#endif

namespace image_editor {
namespace {
const char16_t* SelectionText(const char16_t* simplified,
                              const char16_t* english,
                              const char16_t* traditional) {
  const auto locale = base::i18n::GetConfiguredLocale();
  if (!locale.starts_with("zh")) {
    return english;
  }
  return locale.starts_with("zh-TW") || locale.starts_with("zh-HK") ||
                 locale.starts_with("zh-MO") || locale.starts_with("zh-Hant")
             ? traditional
             : simplified;
}
}  // namespace

// Colors for semitransparent overlay.
static constexpr SkColor kColorSemitransparentOverlayMask =
    SkColorSetARGB(0x9F, 0x00, 0x00, 0x00);
static constexpr SkColor kColorSemitransparentOverlayVisible =
    SkColorSetARGB(0x00, 0x00, 0x00, 0x00);
static constexpr SkColor kColorSelectionRect = SkColorSetRGB(0xEE, 0xEE, 0xEE);

// The legacy image editor keeps its original minimum in local DIP.
static constexpr int kMinimumLegacySelectionEdgeDips = 30;

ScreenshotCapturedData::ScreenshotCapturedData() = default;
ScreenshotCapturedData::~ScreenshotCapturedData() = default;

// UnderlyingWebContentsObserver monitors the WebContents and exits screen
// capture mode if a navigation occurs.
class ScreenshotFlow::UnderlyingWebContentsObserver
    : public content::WebContentsObserver {
 public:
  UnderlyingWebContentsObserver(content::WebContents* web_contents,
                                ScreenshotFlow* screenshot_flow)
      : content::WebContentsObserver(web_contents),
        screenshot_flow_(screenshot_flow) {}

  ~UnderlyingWebContentsObserver() override = default;

  UnderlyingWebContentsObserver(const UnderlyingWebContentsObserver&) = delete;
  UnderlyingWebContentsObserver& operator=(
      const UnderlyingWebContentsObserver&) = delete;

  // content::WebContentsObserver
  void PrimaryPageChanged(content::Page& page) override {
    // We only care to complete/cancel a capture if the capture mode is
    // currently active.
    if (screenshot_flow_->IsCaptureModeActive()) {
      screenshot_flow_->CompleteCapture(
          ScreenshotCaptureResultCode::USER_NAVIGATED_EXIT, gfx::Rect());
    }
  }

  // content::WebContentsObserver
  void FrameSizeChanged(content::RenderFrameHost* render_frame_host,
                        const gfx::Size& frame_size) override {
    // We only care to resize the UI overlay when it's visible to the user.
    if (screenshot_flow_->IsUIOverlayShown()) {
      screenshot_flow_->ResetUIOverlayBounds();
    }
  }

 private:
  raw_ptr<ScreenshotFlow> screenshot_flow_;
};

ScreenshotFlow::ScreenshotFlow(content::WebContents* web_contents)
    : content::WebContentsObserver(web_contents),
      web_contents_(web_contents->GetWeakPtr()) {
  weak_this_ = weak_factory_.GetWeakPtr();
}

ScreenshotFlow::~ScreenshotFlow() {
  RemoveUIOverlay();
}

void ScreenshotFlow::CreateAndAddUIOverlay() {
  if (screen_capture_layer_)
    return;
  web_contents_observer_ = std::make_unique<UnderlyingWebContentsObserver>(
      web_contents_.get(), this);
  screen_capture_layer_ = std::make_unique<ui::LayerTextured>();
  screen_capture_layer_->SetName("ScreenshotFlow:RegionSelection");
  screen_capture_layer_->SetFillsBoundsOpaquely(false);
  screen_capture_layer_->set_delegate(this);
#if BUILDFLAG(IS_MAC)
  gfx::Rect bounds = web_contents_->GetViewBounds();
  const gfx::NativeView web_contents_view =
      web_contents_->GetContentNativeView();
  views::Widget* widget =
      views::Widget::GetWidgetForNativeView(web_contents_view);
  ui::Layer* content_layer = widget->GetLayer();
  const gfx::Rect offset_bounds = widget->GetWindowBoundsInScreen();
  bounds.Offset(-offset_bounds.x(), -offset_bounds.y());

  event_capture_mac_ = std::make_unique<EventCaptureMac>(
      this,
      base::BindOnce(&ScreenshotFlow::CancelCapture, base::Unretained(this)),
      web_contents_view, web_contents_->GetTopLevelNativeWindow());
#else
  const gfx::NativeWindow& native_window = web_contents_->GetNativeView();
  ui::Layer* content_layer = native_window->layer();
  // This layer is a child of native_window's own layer: its origin is local.
  const gfx::Rect bounds(native_window->bounds().size());
  // Capture mouse down and drag events on our window.
  event_capture_.Observe(native_window);
#endif
  content_layer->Add(screen_capture_layer_.get());
  content_layer->StackAtTop(screen_capture_layer_.get());
  screen_capture_layer_->SetBounds(bounds);
  screen_capture_layer_->SetVisible(true);

  SetCursor(ui::mojom::CursorType::kCross);

  // After setup is done, we should set the capture mode to active.
  capture_mode_ = CaptureMode::SELECTION_RECTANGLE;
}

void ScreenshotFlow::RemoveUIOverlay() {
  if (assistant_guide_) {
    assistant_guide_->Hide(); assistant_guide_->Close();
  }
  if (capture_mode_ == CaptureMode::NOT_CAPTURING)
    return;
  is_dragging_ = false;
  capture_mode_ = CaptureMode::NOT_CAPTURING;
  if (!web_contents_ || !screen_capture_layer_)
    return;

#if BUILDFLAG(IS_MAC)
  views::Widget* widget = views::Widget::GetWidgetForNativeView(
      web_contents_->GetContentNativeView());
  if (!widget)
    return;
  ui::Layer* content_layer = widget->GetLayer();
  event_capture_mac_.reset();
#else
  const gfx::NativeWindow& native_window = web_contents_->GetNativeView();
#if BUILDFLAG(IS_WIN)
  // This handles cases where the overlay is removed while a drag is still in
  // progress, including if ScreenshotFlow is destroyed. It is safe to call
  // ReleaseCapture() even if the capture has not been set or has already been
  // released.
  native_window->ReleaseCapture();
#endif  // BUILDFLAG(IS_WIN)
  event_capture_.Reset();
  ui::Layer* content_layer = native_window->layer();
#endif  // else

  content_layer->Remove(screen_capture_layer_.get());

  screen_capture_layer_->set_delegate(nullptr);
  screen_capture_layer_.reset();

  // Restore the cursor to pointer; there's no corresponding GetCursor()
  // to store the pre-capture-mode cursor, and the pointer will have moved
  // in the meantime.
  SetCursor(ui::mojom::CursorType::kPointer);
}

void ScreenshotFlow::Start(ScreenshotCaptureCallback flow_callback) {
  flow_callback_ = std::move(flow_callback);
  CreateAndAddUIOverlay();
  RequestRepaint(gfx::Rect());
}

void ScreenshotFlow::StartFullscreenCapture(
    ScreenshotCaptureCallback flow_callback) {
  // Start and finish the capture process by screenshotting the full window.
  // There is no region selection step in this mode.
  flow_callback_ = std::move(flow_callback);
  CaptureAndRunScreenshotCompleteCallback(ScreenshotCaptureResultCode::SUCCESS,
                                          gfx::Rect(web_contents_->GetSize()));
}

void ScreenshotFlow::StartForRegionSelection(
    RegionSelectionCallback region_selection_callback) {
  region_selection_callback_ = std::move(region_selection_callback);
  CreateAndAddUIOverlay();
}

void ScreenshotFlow::StartForAssistantSelection(
    base::RepeatingCallback<void(const RegionSelectionResult&)> selected,
    base::RepeatingCallback<void(const std::string&)> removed,
    base::RepeatingCallback<void(const gfx::Point&)> tapped,
    base::RepeatingClosure finished) {
  assistant_selected_ = std::move(selected);
  assistant_removed_ = std::move(removed);
  assistant_tapped_ = std::move(tapped);
  assistant_finished_ = std::move(finished);
  CreateAndAddUIOverlay();
  ShowAssistantGuide();
  RequestRepaint(gfx::Rect());
}
void ScreenshotFlow::UpdateAssistantRegions(std::vector<AssistantRegion> regions) {
  assistant_regions_ = std::move(regions);
  RequestRepaint(gfx::Rect());
}
void ScreenshotFlow::StopAssistantSelection() {
  assistant_selected_.Reset(); assistant_removed_.Reset(); assistant_tapped_.Reset(); assistant_finished_.Reset();
  RemoveUIOverlay();
}

void ScreenshotFlow::RequestAssistantFinish() {
  // A Views button may be on this callback stack. The owner seals selection and
  // destroys the flow later; never delete its button synchronously on a click.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
      base::BindOnce([](base::WeakPtr<ScreenshotFlow> flow) {
        if (!flow || !flow->assistant_finished_) return;
        auto finished = flow->assistant_finished_; finished.Run();
      }, weak_this_));
}

void ScreenshotFlow::PositionAssistantGuide() {
  if (!assistant_guide_ || !web_contents_) return;
  const auto content = web_contents_->GetViewBounds();
  const int width = std::max(1, std::min(420, content.width() - 16));
  assistant_guide_->SetBounds(gfx::Rect(content.CenterPoint().x() - width / 2,
                                       content.y() + 8, width, 52));
}

void ScreenshotFlow::OnAssistantGuideClosed() {
  assistant_guide_.reset(); assistant_guide_delegate_.reset();
}

void ScreenshotFlow::ShowAssistantGuide() {
  auto* parent = views::Widget::GetTopLevelWidgetForNativeView(web_contents_->GetNativeView());
  if (!parent) return;
  // The guide is owned by the browser Widget, outside the renderer-window
  // subtree observed by the selector. Its button must not become a page tap.
  assistant_guide_delegate_ = std::make_unique<views::BubbleDialogDelegate>(
      nullptr, views::BubbleBorder::NONE, views::BubbleBorder::NO_SHADOW);
  auto* guide = assistant_guide_delegate_.get();
  guide->set_parent_window(parent->GetNativeView());
  guide->set_close_on_deactivate(false); guide->set_corner_radius(20);
  guide->SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));
  guide->SetShowTitle(false); guide->SetShowCloseButton(false);
  guide->SetAccessibleTitle(
      SelectionText(u"框选网页内容", u"Select web content", u"框選網頁內容"));
  guide->SetBackgroundColor(SkColorSetRGB(0xEA, 0xF2, 0xFF));
  guide->set_margins(gfx::Insets::VH(6, 12));
  guide->SetCancelCallback(base::BindOnce(&ScreenshotFlow::RequestAssistantFinish, weak_this_));
  auto* content = guide->SetContentsView(std::make_unique<views::View>());
  auto* layout = content->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kHorizontal, gfx::Insets(), 10));
  layout->set_cross_axis_alignment(views::BoxLayout::CrossAxisAlignment::kCenter);
  content->AddChildView(std::make_unique<views::ImageView>(ui::ImageModel::FromVectorIcon(
      views::kDragGeneralSelectionCustomIcon, SkColorSetRGB(0x17, 0x3B, 0x63), 18)));
  auto* label =
      content->AddChildView(std::make_unique<views::Label>(SelectionText(
          u"点击或拖动，选取网页内容", u"Click or drag to select web content",
          u"按一下或拖曳，選取網頁內容")));
  label->SetMultiLine(false); label->SetElideBehavior(gfx::ELIDE_TAIL);
  label->SetTooltipText(
      SelectionText(u"点击或拖动，选取网页内容；点击完成或按 Esc 结束",
                    u"Click or drag to select web content. Choose Done or "
                    u"press Esc to finish.",
                    u"按一下或拖曳，選取網頁內容。按「完成」或 Esc 結束。"));
  label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  label->SetEnabledColor(SkColorSetRGB(0x17, 0x3B, 0x63)); layout->SetFlexForView(label, 1);
  auto* done = content->AddChildView(std::make_unique<views::LabelButton>(
      base::BindRepeating(&ScreenshotFlow::RequestAssistantFinish, weak_this_),
      SelectionText(u"完成", u"Done", u"完成")));
  done->GetViewAccessibility().SetName(
      SelectionText(u"结束框选并保留已选择的图片",
                    u"Finish selecting and keep the selected images",
                    u"結束框選並保留所選圖片"));
  done->SetEnabledTextColors(SkColorSetRGB(0x17, 0x3B, 0x63));
  done->SetHorizontalAlignment(gfx::ALIGN_CENTER);
  done->SetBorder(views::CreateRoundedRectBorder(1, 12, SkColorSetRGB(0xA8, 0xC7, 0xFA)));
  done->SetMinSize(gfx::Size(48, 30));
  assistant_guide_ = views::BubbleDialogDelegate::CreateBubble(guide,
      base::BindOnce([](base::WeakPtr<ScreenshotFlow> flow, views::Widget::ClosedReason) {
        if (flow) flow->OnAssistantGuideClosed();
      }, weak_this_));
  PositionAssistantGuide(); assistant_guide_->ShowInactive();
}
gfx::Rect ScreenshotFlow::AssistantTapRect(const gfx::Point& point,
                                          const gfx::Size& viewport) {
  if (viewport.IsEmpty()) return {};
  if (viewport.width() < 300 || viewport.height() < 300) return gfx::Rect(viewport);
  return gfx::Rect(std::clamp(point.x() - 150, 0, viewport.width() - 300),
                   std::clamp(point.y() - 150, 0, viewport.height() - 300), 300, 300);
}
gfx::Rect ScreenshotFlow::AssistantCloseRect(const gfx::Rect& region,
                                            const gfx::Size& viewport) {
  gfx::Rect close(region.right() - 14, region.y() - 14, 28, 28);
  close.AdjustToFit(gfx::Rect(viewport));
  return close;
}

void ScreenshotFlow::CaptureAndRunScreenshotCompleteCallback(
    ScreenshotCaptureResultCode result_code,
    gfx::Rect region) {
  if (region.IsEmpty()) {
    RunScreenshotCompleteCallback(result_code, gfx::Rect(), gfx::Image());
    return;
  }

  gfx::Rect bounds = web_contents_->GetViewBounds();
  ui::GrabSnapshotImageCallback screenshot_callback =
      base::BindOnce(&ScreenshotFlow::RunScreenshotCompleteCallback, weak_this_,
                     result_code, bounds);
  ui::GrabViewSnapshot(web_contents_->GetNativeView(), region,
                       std::move(screenshot_callback));
}

void ScreenshotFlow::CancelCapture() {
  CompleteCapture(ScreenshotCaptureResultCode::USER_NAVIGATED_EXIT,
                  gfx::Rect());
}

void ScreenshotFlow::OnKeyEvent(ui::KeyEvent* event) {
  if (assistant_selected_ && event->type() == ui::EventType::kKeyPressed &&
      !event->IsControlDown() && !event->IsAltDown() && !event->IsCommandDown() &&
      (event->key_code() == ui::VKEY_SPACE || event->key_code() == ui::VKEY_PRIOR ||
       event->key_code() == ui::VKEY_NEXT || event->key_code() == ui::VKEY_HOME ||
       event->key_code() == ui::VKEY_END || event->key_code() == ui::VKEY_UP ||
       event->key_code() == ui::VKEY_DOWN || event->key_code() == ui::VKEY_LEFT ||
       event->key_code() == ui::VKEY_RIGHT)) {
    event->StopPropagation(); return;
  }
  if (event->type() == ui::EventType::kKeyPressed &&
      event->key_code() == ui::VKEY_ESCAPE) {
    event->StopPropagation();
    if (assistant_finished_) { RequestAssistantFinish(); return; }
    CompleteCapture(ScreenshotCaptureResultCode::USER_ESCAPE_EXIT, gfx::Rect());
  }
}

void ScreenshotFlow::OnMouseEvent(ui::MouseEvent* event) {
  if (assistant_selected_ && event->type() == ui::EventType::kMouseCaptureChanged) {
    if (is_dragging_) {
      is_dragging_ = false; drag_start_ = {}; drag_end_ = {};
      RequestRepaint(gfx::Rect());
    }
    return;
  }
  if (!event->IsLocatedEvent())
    return;
  const ui::LocatedEvent* located_event = ui::LocatedEvent::FromIfValid(event);
  if (!located_event)
    return;

  gfx::Point location = located_event->location();
  gfx::Rect web_contents_bounds = web_contents_->GetViewBounds();
#if BUILDFLAG(IS_MAC)
  // Offset |location| be relative to the WebContents widget, vs the parent
  // window, recomputed rather than cached in case e.g. user disables
  // bookmarks bar from another window.
  const gfx::NativeView web_contents_view =
      web_contents_->GetContentNativeView();
  views::Widget* widget =
      views::Widget::GetWidgetForNativeView(web_contents_view);
  if (!widget)
    return;
  const gfx::Rect widget_bounds = widget->GetWindowBoundsInScreen();
  location.set_x(location.x() + (widget_bounds.x() - web_contents_bounds.x()));
  location.set_y(location.y() + (widget_bounds.y() - web_contents_bounds.y()));
#else
  // Pre-target observers also receive events dispatched to a renderer child.
  // Store one coordinate system for the mask, gesture and returned region.
  if (auto* target = static_cast<aura::Window*>(event->target())) {
    aura::Window::ConvertPointToTarget(target, web_contents_->GetNativeView(),
                                      &location);
  }
#endif
  switch (event->type()) {
    case ui::EventType::kMouseMoved: {
      const bool over_remove = assistant_selected_ && !is_dragging_ &&
          std::ranges::any_of(assistant_regions_, [&](const auto& region) {
            return AssistantCloseRect(region.rect, web_contents_bounds.size()).Contains(location);
          });
      SetCursor(over_remove ? ui::mojom::CursorType::kHand : ui::mojom::CursorType::kCross);
      event->SetHandled();
      break;
    }
    case ui::EventType::kMousePressed:
      if (event->IsOnlyLeftMouseButton()) {
        // Don't capture initial clicks on browser ui outside the webcontents.
        if (location.x() < 0 || location.y() < 0 ||
            location.x() > web_contents_bounds.width() ||
            location.y() > web_contents_bounds.height()) {
          return;
        }
        if (assistant_selected_) {
          for (auto it = assistant_regions_.rbegin(); it != assistant_regions_.rend(); ++it) {
            const auto& region = *it;
            const auto close = AssistantCloseRect(region.rect, web_contents_bounds.size());
            if (close.Contains(location)) {
              const std::string id = region.id;
              event->SetHandled(); SetCursor(ui::mojom::CursorType::kCross);
              assistant_removed_.Run(id); return;
            }
          }
        }
        SetIsDragging(true);
        drag_start_ = location;
        drag_end_ = location;
        event->SetHandled();
      }
      break;
    case ui::EventType::kMouseDragged:
      if (event->IsOnlyLeftMouseButton() && is_dragging_) {
        drag_end_ = location;
        RequestRepaint(gfx::Rect());
        event->SetHandled();
      }
      break;
    case ui::EventType::kMouseReleased:
      if ((capture_mode_ == CaptureMode::SELECTION_RECTANGLE ||
           capture_mode_ == CaptureMode::SELECTION_ELEMENT) &&
          is_dragging_) {
        SetIsDragging(false);
        if (assistant_selected_) drag_end_ = location;
        AttemptRegionCapture(web_contents_bounds);
        event->SetHandled();
      }
      break;
    // This event type is never called on Mac.
    case ui::EventType::kMousewheel:
      if (assistant_selected_) { event->SetHandled(); break; }
      if ((capture_mode_ == CaptureMode::SELECTION_RECTANGLE ||
           capture_mode_ == CaptureMode::SELECTION_ELEMENT) &&
          event->AsMouseWheelEvent()->y_offset() > 0 && is_dragging_) {
        SetIsDragging(false);
        AttemptRegionCapture(web_contents_bounds);
        event->SetHandled();
      }
      break;
    default:
      break;
  }
}

void ScreenshotFlow::OnScrollEvent(ui::ScrollEvent* event) {
  // Keep selected rectangles aligned with the visible page while choosing.
  if (assistant_selected_) { event->SetHandled(); return; }
  // A single tap can create a scroll event, so ignore scroll starts and
  // cancels but complete capture when scrolls actually occur.
  if (event->type() == ui::EventType::kScrollFlingStart ||
      event->type() == ui::EventType::kScrollFlingCancel) {
    return;
  }

  gfx::Rect web_contents_bounds = web_contents_->GetViewBounds();
  if ((capture_mode_ == CaptureMode::SELECTION_RECTANGLE ||
       capture_mode_ == CaptureMode::SELECTION_ELEMENT) &&
      event->y_offset() > 0 && is_dragging_) {
    SetIsDragging(false);
    AttemptRegionCapture(web_contents_bounds);
    event->SetHandled();
  }
}

void ScreenshotFlow::CompleteCapture(ScreenshotCaptureResultCode result_code,
                                     const gfx::Rect& region) {
  if (assistant_selected_) {
    const bool success = result_code == ScreenshotCaptureResultCode::SUCCESS;
    auto callback = assistant_selected_;
    if (!success) { RemoveUIOverlay(); assistant_selected_.Reset(); assistant_removed_.Reset(); assistant_tapped_.Reset(); }
    callback.Run({.result_code = result_code, .selected_rect = region});
    return;
  }
  RemoveUIOverlay();
  if (region_selection_callback_) {
    RegionSelectionResult result = {.result_code = result_code,
                                    .selected_rect = region};
    std::move(region_selection_callback_).Run(result);
    return;
  }
  CaptureAndRunScreenshotCompleteCallback(result_code, region);
}

void ScreenshotFlow::RunScreenshotCompleteCallback(
    ScreenshotCaptureResultCode result_code,
    gfx::Rect bounds,
    gfx::Image image) {
  if (flow_callback_.is_null())
    return;

  ScreenshotCaptureResult result;
  result.result_code = result_code;
  result.image = image;
  result.screen_bounds = bounds;

  std::move(flow_callback_).Run(result);
}

bool ScreenshotFlow::IsUIOverlayShown() {
  return screen_capture_layer_ != nullptr && screen_capture_layer_->visible();
}

void ScreenshotFlow::ResetUIOverlayBounds() {
#if BUILDFLAG(IS_MAC)
  gfx::Rect bounds = web_contents_->GetViewBounds();
  const gfx::NativeView web_contents_view =
      web_contents_->GetContentNativeView();
  views::Widget* widget =
      views::Widget::GetWidgetForNativeView(web_contents_view);
  if (widget != nullptr) {
    const gfx::Rect offset_bounds = widget->GetWindowBoundsInScreen();
    bounds.Offset(-offset_bounds.x(), -offset_bounds.y());
  }
#else
  const gfx::NativeWindow& native_window = web_contents_->GetNativeView();
  const gfx::Rect bounds(native_window->bounds().size());
#endif
  screen_capture_layer_->SetBounds(bounds);
  PositionAssistantGuide();
}

void ScreenshotFlow::OnPaintLayer(const ui::PaintContext& context) {
  if (!screen_capture_layer_)
    return;

  const gfx::Rect& screen_bounds(screen_capture_layer_->bounds());
  ui::PaintRecorder recorder(context, screen_bounds.size());
  gfx::Canvas* canvas = recorder.canvas();

  auto selection_rect = gfx::BoundingRect(drag_start_, drag_end_);
  // Draw border exclusively outside selected region.
  selection_rect.Inset(gfx::Insets::TLBR(-1, -1, 0, 0));
  PaintSelectionLayer(canvas, selection_rect, gfx::Rect());
  paint_invalidation_ = gfx::Rect();
}

void ScreenshotFlow::RequestRepaint(gfx::Rect region) {
  if (!screen_capture_layer_)
    return;

  if (region.IsEmpty()) {
    const gfx::Size& layer_size = screen_capture_layer_->size();
    region = gfx::Rect(0, 0, layer_size.width(), layer_size.height());
  }

  paint_invalidation_.Union(region);
  screen_capture_layer_->SchedulePaint(region);
}

void ScreenshotFlow::PaintSelectionLayer(gfx::Canvas* canvas,
                                         const gfx::Rect& selection,
                                         const gfx::Rect& invalidation_region) {
  // Adjust for hidpi and lodpi support.
  canvas->UndoDeviceScaleFactor();

  // Clear the canvas with our mask color.
  canvas->DrawColor(assistant_selected_ ? SkColorSetARGB(0x22, 0, 0, 0)
                                      : kColorSemitransparentOverlayMask);
  const float scale = screen_capture_layer_->device_scale_factor();
  for (const auto& region : assistant_regions_) {
    const gfx::Rect rect = gfx::ScaleToEnclosingRect(region.rect, scale);
    canvas->FillRect(rect, SK_ColorTRANSPARENT, SkBlendMode::kClear);
    canvas->DrawRect(gfx::RectF(rect), SkColorSetRGB(0xA8, 0xC7, 0xFA));
  }
  // Allow the user's selection to show through, and add a border around it.
  if (!selection.IsEmpty()) {
    float scale_factor = screen_capture_layer_->device_scale_factor();
    gfx::Rect selection_scaled =
        gfx::ScaleToEnclosingRect(selection, scale_factor);
    canvas->FillRect(selection_scaled, kColorSemitransparentOverlayVisible,
                     SkBlendMode::kClear);
    canvas->DrawRect(gfx::RectF(selection_scaled), kColorSelectionRect);
  }
  for (const auto& region : assistant_regions_) {
    const gfx::Rect close = gfx::ScaleToEnclosingRect(
        AssistantCloseRect(region.rect, screen_capture_layer_->size()), scale);
    cc::PaintFlags background; background.setAntiAlias(true);
    background.setColor(SkColorSetARGB(0xC8, 0x5F, 0x68, 0x6B));
    canvas->DrawCircle(gfx::PointF(close.CenterPoint()), close.width() / 2.0f, background);
    const auto a = close.CenterPoint();
    const int d = std::max(4, static_cast<int>(5 * scale));
    cc::PaintFlags stroke; stroke.setAntiAlias(true); stroke.setColor(SK_ColorWHITE); stroke.setStrokeWidth(1.6f * scale);
    canvas->DrawLine(gfx::Point(a.x()-d, a.y()-d), gfx::Point(a.x()+d, a.y()+d), stroke);
    canvas->DrawLine(gfx::Point(a.x()-d, a.y()+d), gfx::Point(a.x()+d, a.y()-d), stroke);
  }
}

void ScreenshotFlow::SetCursor(ui::mojom::CursorType cursor_type) {
  if (!web_contents_) {
    return;
  }

#if BUILDFLAG(IS_MAC)
  if (cursor_type == ui::mojom::CursorType::kCross) {
    EventCaptureMac::SetCrossCursor();
    return;
  }
#endif

  content::RenderWidgetHost* host =
      web_contents_->GetPrimaryMainFrame()->GetRenderWidgetHost();
  if (host) {
    ui::Cursor cursor(cursor_type);
    host->SetCursor(cursor);
  }
}

void ScreenshotFlow::SetIsDragging(bool value) {
  is_dragging_ = value;
#if BUILDFLAG(IS_WIN)
  const gfx::NativeWindow& native_window = web_contents_->GetNativeView();
  if (value) {
    native_window->SetCapture();
  } else {
    native_window->ReleaseCapture();
  }
#endif
}

bool ScreenshotFlow::IsCaptureModeActive() {
  return capture_mode_ != CaptureMode::NOT_CAPTURING;
}

void ScreenshotFlow::WebContentsDestroyed() {
  if (IsCaptureModeActive()) {
    CancelCapture();
  }
}

void ScreenshotFlow::OnVisibilityChanged(content::Visibility visibility) {
  if (assistant_selected_) {
    // Occlusion, Alt+Tab and minimization are not navigation. The assistant's
    // owner separately validates active tab and exact document identity.
    if (is_dragging_) { SetIsDragging(false); drag_start_ = {}; drag_end_ = {}; RequestRepaint(gfx::Rect()); }
    return;
  }
  if (IsCaptureModeActive()) {
    CancelCapture();
  }
}

void ScreenshotFlow::AttemptRegionCapture(gfx::Rect view_bounds) {
  // On Mac, it is possible for drag_end_ to end up outside of the
  // Browser UI. This causes an error when completing the region
  // capture. Update drag_end_ to be within the web content bounds.
  drag_end_.SetToMin(gfx::Point(view_bounds.width(), view_bounds.height()));
  drag_end_.SetToMax(gfx::Point(0, 0));

  gfx::Rect selection = gfx::BoundingRect(drag_start_, drag_end_);
  const bool tapped = assistant_tapped_ && std::abs(drag_start_.x() - drag_end_.x()) <= 5 &&
      std::abs(drag_start_.y() - drag_end_.y()) <= 5;
  const gfx::Point point = drag_end_;
  drag_start_.SetPoint(0, 0);
  drag_end_.SetPoint(0, 0);
  if (tapped) { RequestRepaint(gfx::Rect()); assistant_tapped_.Run(point); return; }
  // Assistant clicks were already handled above. A deliberate nonempty drag
  // may be small or thin; an empty rectangle must never request a full page.
  const bool valid_selection = assistant_selected_ ? !selection.IsEmpty()
      : selection.width() >= kMinimumLegacySelectionEdgeDips &&
        selection.height() >= kMinimumLegacySelectionEdgeDips;
  if (valid_selection) {
    CompleteCapture(ScreenshotCaptureResultCode::SUCCESS, selection);
  } else {
    RequestRepaint(gfx::Rect());
  }
}

}  // namespace image_editor
