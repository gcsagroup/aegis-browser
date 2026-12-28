// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis_agent/assistant_capture.h"

#include <algorithm>
#include <atomic>
#include <utility>

#include "base/base64.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/i18n/time_formatting.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/task/bind_post_task.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "base/uuid.h"
#include "chrome/browser/image_editor/screenshot_flow.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/public/browser/render_widget_host_view.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "crypto/hash.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/gfx/codec/png_codec.h"
#include "ui/gfx/image/image.h"
#include "url/gurl.h"
#include "url/url_constants.h"

#if BUILDFLAG(IS_WIN)
#include "base/memory/raw_ref.h"
#include "base/scoped_observation.h"
#include "chrome/browser/actor/ui/actor_overlay_web_view.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/webui/webui_embedding_context.h"
#include "ui/aura/window.h"
#include "ui/aura/window_observer.h"
#include "ui/events/event.h"
#endif

namespace aegis::assistant {
#if BUILDFLAG(IS_WIN)
namespace {
// The actor overlay is a sibling WebContents. A selection gesture on that
// surface belongs to the visible picker, never to the page or to takeover.
class AssistantSelectionFlow final : public image_editor::ScreenshotFlow {
 public:
  explicit AssistantSelectionFlow(tabs::TabInterface* tab)
      : ScreenshotFlow(tab->GetContents()), overlay_(*this, tab) {}

 private:
  class OverlayInput final : public ui::EventHandler, public aura::WindowObserver {
   public:
    OverlayInput(AssistantSelectionFlow& flow, tabs::TabInterface* tab)
        : flow_(flow), tab_(tab->GetWeakPtr()) {
      auto* browser = BrowserView::GetBrowserViewForBrowser(tab->GetBrowserWindowInterface());
      auto* container = browser ? browser->GetContentsContainerViewFor(tab->GetContents()) : nullptr;
      auto* view = container ? container->actor_overlay_web_view() : nullptr;
      auto* contents = view ? view->web_contents() : nullptr;
      if (!contents || !contents->GetNativeView()) return;
      contents_ = contents->GetWeakPtr();
      window_.Observe(contents->GetNativeView());
      window_.GetSource()->AddPreTargetHandler(this);
    }
    ~OverlayInput() override { Detach(); }

   private:
    void Detach() {
      if (!window_.IsObserving()) return;
      window_.GetSource()->RemovePreTargetHandler(this);
      window_.Reset();
    }
    void OnWindowDestroying(aura::Window*) override { Detach(); }
    void OnMouseEvent(ui::MouseEvent* event) override {
      if (!flow_->IsCaptureModeActive() || !tab_ || !tab_->IsSelected() ||
          !contents_ || contents_->GetVisibility() != content::Visibility::VISIBLE ||
          webui::GetTabInterface(contents_.get()) != tab_.get() ||
          tab_->GetContents() != flow_->web_contents() ||
          contents_->GetViewBounds() != tab_->GetContents()->GetViewBounds())
        return;
      // ScreenshotFlow converts the original target coordinates and owns
      // clipping and document checks. Never synthesize or replay input.
      static_cast<ui::EventHandler&>(*flow_).OnMouseEvent(event);
      if (event->handled()) event->StopPropagation();
    }

    const raw_ref<AssistantSelectionFlow> flow_;
    const base::WeakPtr<tabs::TabInterface> tab_;
    base::WeakPtr<content::WebContents> contents_;
    base::ScopedObservation<aura::Window, aura::WindowObserver> window_{this};
  };
  OverlayInput overlay_;
};
}  // namespace
#endif


std::optional<gfx::Rect> AssistantCaptureRectForView(
    const gfx::Rect& selection, const gfx::Rect& wrapper_bounds,
    const gfx::Rect& surface_bounds) {
  if (selection.IsEmpty() || !gfx::Rect(wrapper_bounds.size()).Contains(selection))
    return std::nullopt;
  gfx::Rect converted = selection;
  converted.Offset(wrapper_bounds.x() - surface_bounds.x(),
                   wrapper_bounds.y() - surface_bounds.y());
  if (converted.IsEmpty() || !gfx::Rect(surface_bounds.size()).Contains(converted))
    return std::nullopt;
  return converted;
}

bool IsAssistantCaptureURL(const GURL& url, bool opaque_origin,
                           std::string_view mime_type) {
  const bool ntp = url.SchemeIs("chrome") && url.path() == "/" &&
      (url.host() == "newtab" || url.host() == "new-tab-page");
  const bool blank = url.SchemeIs(url::kAboutScheme) && url.path() == "blank";
  // Raw image hosts can sandbox their image documents into an opaque origin.
  // Only native-confirmed raster MIME types get this visible-pixel exception;
  // it never admits an opaque HTML/SVG document or grants DOM extraction.
  const bool raster = mime_type == "image/png" || mime_type == "image/jpeg" ||
      mime_type == "image/gif" || mime_type == "image/webp" ||
      mime_type == "image/avif" || mime_type == "image/bmp";
  return url.is_valid() && !url.has_username() && !url.has_password() && url.spec().size() <= 4096 &&
      (ntp || blank || (url.SchemeIsHTTPOrHTTPS() && (!opaque_origin || raster)));
}
std::optional<gfx::Rect> AssistantCaptureElementRect(
    const base::Value& value, const gfx::Point& point, const gfx::Size& viewport) {
  const auto* rect = value.GetIfList();
  if (!rect || rect->size() != 4) return std::nullopt;
  for (const auto& coordinate : *rect) if (!coordinate.is_int()) return std::nullopt;
  const int x = (*rect)[0].GetInt(), y = (*rect)[1].GetInt();
  const int width = (*rect)[2].GetInt(), height = (*rect)[3].GetInt();
  // Check subtraction before constructing gfx::Rect: renderer numbers must
  // not overflow geometry arithmetic.
  if (x < 0 || y < 0 || width < 8 || height < 8 || x > viewport.width() || y > viewport.height() ||
      width > viewport.width() - x || height > viewport.height() - y) return std::nullopt;
  const gfx::Rect result(x, y, width, height);
  return result.Contains(point) ? std::make_optional(result) : std::nullopt;
}
namespace {
// Cancellation discards a reply, but cannot interrupt PNGCodec mid-call. Keep
// those workers bounded too; a slot is released even if its task is dropped.
std::atomic_size_t g_encoders{0};
struct EncodingSlot {
  EncodingSlot() { g_encoders.fetch_add(1, std::memory_order_relaxed); }
  ~EncodingSlot() { g_encoders.fetch_sub(1, std::memory_order_relaxed); }
};
}  // namespace
struct AssistantCapture::Encoded {
  int width = 0, height = 0;
  std::vector<uint8_t> bytes;
  std::string error;
};
AssistantCapture::AssistantCapture(
    base::WeakPtr<BrowserWindowInterface> window,
    base::WeakPtr<tabs::TabInterface> tab, content::WeakDocumentPtr document,
    std::string surface_id, std::string session_id,
    base::DictValue source_document, int max_regions)
    : id_(base::Uuid::GenerateRandomV4().AsLowercaseString()), window_(window),
      tab_(tab), document_(document), surface_id_(std::move(surface_id)),
      session_id_(std::move(session_id)), source_document_(std::move(source_document)), max_regions_(max_regions) {}
AssistantCapture::~AssistantCapture() {
  weak_factory_.InvalidateWeakPtrs();
  DropFlow();
}
const std::string& AssistantCapture::tab_id() const {
  return *source_document_.FindString("tabId");
}
bool AssistantCapture::Current() const {
  auto* frame = document_.AsRenderFrameHostIfValid();
  auto* contents = tab_ ? tab_->GetContents() : nullptr;
  const auto* url = source_document_.FindString("url");
  return IsAssistantMode() && AssistantTabData::Enabled() && window_ &&
      !window_->IsDeleteScheduled() && IsAssistantProfileSupported(window_->GetProfile()) &&
      tab_ && contents && frame && url && window_->GetActiveTabInterface() == tab_.get() &&
      tab_->GetBrowserWindowInterface() == window_.get() &&
      contents->GetBrowserContext() == window_->GetProfile() &&
      frame == contents->GetPrimaryMainFrame() && frame->IsActive() &&
      frame->IsRenderFrameLive() && !frame->IsErrorDocument() &&
      !contents->GetController().GetPendingEntry() &&
      frame->GetLastCommittedURL().spec() == *url &&
      AssistantTabData::GetOrCreateForWebContents(contents)->binding() == session_id_;
}
void AssistantCapture::CheckCurrent() {
  if (canceled()) return;
  if (!Current()) { Cancel("stale-document"); return; }
  if (authorization_) {
    const auto error = authorization_.Run();
    if (!error.empty()) { Cancel(error); return; }
  }
  if (viewport_capture_ && surface_view_identity_ && !GeometryCurrent())
    Cancel("viewport-changed");
}
void AssistantCapture::StartLater() {
  expiry_.Start(FROM_HERE, base::Minutes(2), base::BindOnce(
      &AssistantCapture::Cancel, weak_factory_.GetWeakPtr(), "timeout"));
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
      base::BindOnce(&AssistantCapture::Start, weak_factory_.GetWeakPtr()));
}
void AssistantCapture::StartViewportLater(
    base::RepeatingCallback<std::string()> authorization) {
  if (!authorization || max_regions_) { Cancel("scope-mismatch"); return; }
  viewport_capture_ = true;
  authorization_ = std::move(authorization);
  expiry_.Start(FROM_HERE, base::Minutes(2), base::BindOnce(
      &AssistantCapture::Cancel, weak_factory_.GetWeakPtr(), "timeout"));
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
      base::BindOnce(&AssistantCapture::StartViewport, weak_factory_.GetWeakPtr()));
}
void AssistantCapture::StartViewport() {
  CheckCurrent();
  if (canceled() || !FreezeGeometry()) return;
  Diagnostic(CaptureStage::kBegin, surface_bounds_.width(), surface_bounds_.height());
  // Copy the explicit nonempty renderer-local viewport, never browser chrome
  // and never CopyFromSurface's empty-rect/full-page convention.
  CopyRegion(gfx::Rect(surface_bounds_.size()));
}
void AssistantCapture::Start() {
  CheckCurrent();
  if (canceled()) return;
  auto weak = weak_factory_.GetWeakPtr();
  // Esc must go to the capture view even when the button was in the sidebar.
  tab_->GetContents()->Focus();
  if (!weak) return;
  CheckCurrent();
  if (canceled()) return;
  if (!FreezeGeometry()) return;
  Diagnostic(CaptureStage::kBegin, wrapper_bounds_.width(), wrapper_bounds_.height());
#if BUILDFLAG(IS_WIN)
  flow_ = std::make_unique<AssistantSelectionFlow>(tab_.get());
#else
  flow_ = std::make_unique<image_editor::ScreenshotFlow>(tab_->GetContents());
#endif
  if (max_regions_) {
    flow_->StartForAssistantSelection(
        base::BindRepeating(&AssistantCapture::AddRegion, weak_factory_.GetWeakPtr()),
        base::BindRepeating([](base::WeakPtr<AssistantCapture> capture, const std::string& id) {
          if (capture) capture->RemoveRegion(id);
        }, weak_factory_.GetWeakPtr()),
        base::BindRepeating(&AssistantCapture::AddTap, weak_factory_.GetWeakPtr()),
        base::BindRepeating(&AssistantCapture::SealRegions, weak_factory_.GetWeakPtr()));
  } else flow_->StartForRegionSelection(base::BindOnce(
      &AssistantCapture::OnRegionSelected, weak_factory_.GetWeakPtr()));
}
bool AssistantCapture::FreezeGeometry() {
  auto* view = tab_->GetContents()->GetRenderWidgetHostView();
  if (!view || view->GetViewBounds().IsEmpty()) { Cancel("unavailable"); return false; }
  wrapper_bounds_ = tab_->GetContents()->GetViewBounds();
  surface_bounds_ = view->GetViewBounds();
  surface_scale_ = view->GetDeviceScaleFactor();
  surface_view_identity_ = reinterpret_cast<uintptr_t>(view);
  return true;
}
void AssistantCapture::StartAtRect(const gfx::Rect& rect) {
  CheckCurrent();
  if (canceled() || !FreezeGeometry()) return;
  OnRegionSelected({.result_code = image_editor::ScreenshotCaptureResultCode::SUCCESS,
                    .selected_rect = rect});
}
void AssistantCapture::AddRegion(const image_editor::RegionSelectionResult& result) {
  CheckCurrent(); if (canceled()) return;
  if (regions_sealed_) return;
  if (result.result_code != image_editor::ScreenshotCaptureResultCode::SUCCESS) {
    Cancel(result.result_code == image_editor::ScreenshotCaptureResultCode::USER_ESCAPE_EXIT ? "canceled" : "stale-document"); return;
  }
  if (!GeometryCurrent()) { Cancel("viewport-changed"); return; }
  if (regions_.size() >= static_cast<size_t>(max_regions_)) return;
  // Bound lifetime allocation without discarding already accepted captures or
  // misreporting a resource limit as a timeout. A new picker gets a new lease.
  if (region_count_ >= kMaxRegionOperations) { SealRegions(); return; }
  ++region_count_;
  auto capture = std::make_unique<AssistantCapture>(window_, tab_, document_,
      surface_id_, session_id_, source_document_.Clone());
  const auto id = capture->id();
  auto* child = capture.get();
  regions_.emplace(id, std::move(capture)); region_rects_.emplace(id, result.selected_rect);
  SyncRegions();
  child->StartAtRect(result.selected_rect);
}
void AssistantCapture::AddTap(const gfx::Point& point) {
  CheckCurrent();
  if (canceled() || regions_sealed_ || !max_regions_ || !GeometryCurrent() ||
      !gfx::Rect(wrapper_bounds_.size()).Contains(point) ||
      regions_.size() >= static_cast<size_t>(max_regions_)) return;
  if (region_count_ >= kMaxRegionOperations) { SealRegions(); return; }
  ++region_count_;
  auto capture = std::make_unique<AssistantCapture>(window_, tab_, document_,
      surface_id_, session_id_, source_document_.Clone());
  const auto id = capture->id(); auto* child = capture.get();
  // Register the pending selection before the async hit test. Seal drains
  // these accepted clicks instead of silently dropping the last screenshot.
  regions_.emplace(id, std::move(capture));
  child->StartAtPoint(point, base::BindOnce(
      [](base::WeakPtr<AssistantCapture> owner, std::string id, const gfx::Rect& rect) {
        if (!owner || owner->canceled() || !owner->regions_.contains(id)) return;
        owner->region_rects_[id] = rect; owner->SyncRegions();
      }, weak_factory_.GetWeakPtr(), id));
}
void AssistantCapture::StartAtPoint(
    const gfx::Point& point, base::OnceCallback<void(const gfx::Rect&)> resolved) {
  CheckCurrent(); if (canceled() || !FreezeGeometry()) return;
  tap_pending_ = true; tap_resolved_ = std::move(resolved);
  const auto local = AssistantCaptureRectForView(gfx::Rect(point, gfx::Size(1, 1)), wrapper_bounds_, surface_bounds_);
  if (!local) { Cancel("viewport-changed"); return; }
  tap_timer_.Start(FROM_HERE, base::Seconds(1), base::BindOnce(
      &AssistantCapture::OnTapResolved, weak_factory_.GetWeakPtr(), point, base::Value()));
  auto* frame = document_.AsRenderFrameHostIfValid();
  // Raster opaque documents retain their pixel-only exception. Do not turn
  // it into DOM access; their click uses the bounded visible-area fallback.
  if (!frame || frame->GetLastCommittedOrigin().opaque()) {
    OnTapResolved(point, base::Value()); return;
  }
  const std::string script = base::StringPrintf(R"JS((() => {
    const sx = innerWidth / %d, sy = innerHeight / %d;
    const px = %d * sx, py = %d * sy;
    if (!(sx > 0 && sy > 0) || (visualViewport &&
        (visualViewport.scale !== 1 || visualViewport.offsetLeft !== 0 || visualViewport.offsetTop !== 0))) return null;
    let node = document.elementFromPoint(px, py);
    for (let depth = 0; node && node.shadowRoot && depth < 4; depth++) {
      const next = node.shadowRoot.elementFromPoint(px, py); if (!next || next === node) break; node = next;
    }
    if (!node || node === document.body || node === document.documentElement) return null;
    node = node.closest('img,video,canvas,svg,table,pre,p,li,h1,h2,h3,h4,h5,h6,blockquote,figure,iframe') || node;
    const r = node.getBoundingClientRect();
    const x = Math.max(0, Math.floor(r.left / sx)), y = Math.max(0, Math.floor(r.top / sy));
    const right = Math.min(%d, Math.ceil(r.right / sx)), bottom = Math.min(%d, Math.ceil(r.bottom / sy));
    if ((right - x) * (bottom - y) > %d * %d * .85) return null;
    return [x, y, right - x, bottom - y];
  })())JS", surface_bounds_.width(), surface_bounds_.height(), local->x(), local->y(),
      surface_bounds_.width(), surface_bounds_.height(), surface_bounds_.width(), surface_bounds_.height());
  // Fixed geometry-only query, no page text, arbitrary script RPC or model
  // authority. User click and frozen browser-owned document remain the grant.
  frame->ExecuteJavaScriptInIsolatedWorld(base::UTF8ToUTF16(script),
      base::BindOnce(&AssistantCapture::OnTapResolved, weak_factory_.GetWeakPtr(), point),
      ISOLATED_WORLD_ID_CHROME_INTERNAL);
}
void AssistantCapture::OnTapResolved(const gfx::Point& point, base::Value value) {
  if (!tap_pending_) return;
  tap_pending_ = false; tap_timer_.Stop(); CheckCurrent();
  if (canceled()) return;
  if (!GeometryCurrent()) { Cancel("viewport-changed"); return; }
  const gfx::Point local(point.x() + wrapper_bounds_.x() - surface_bounds_.x(),
                         point.y() + wrapper_bounds_.y() - surface_bounds_.y());
  auto rect = AssistantCaptureElementRect(value, local, surface_bounds_.size());
  gfx::Rect selection = rect ? *rect : image_editor::ScreenshotFlow::AssistantTapRect(local, surface_bounds_.size());
  selection.Offset(surface_bounds_.x() - wrapper_bounds_.x(), surface_bounds_.y() - wrapper_bounds_.y());
  if (tap_resolved_) std::move(tap_resolved_).Run(selection);
  OnRegionSelected({.result_code = image_editor::ScreenshotCaptureResultCode::SUCCESS, .selected_rect = selection});
}
void AssistantCapture::SyncRegions() {
  if (!flow_) return;
  std::vector<image_editor::ScreenshotFlow::AssistantRegion> display;
  for (const auto& [id, rect] : region_rects_) display.push_back({id, rect});
  flow_->UpdateAssistantRegions(std::move(display));
}
bool AssistantCapture::RemoveRegion(const std::string& id) {
  if (!max_regions_ || canceled()) return false;
  if (regions_.contains(id) && removed_regions_.size() < kMaxRegionOperations) removed_regions_.push_back(id);
  regions_.erase(id); region_rects_.erase(id); SyncRegions();
  return true;
}
void AssistantCapture::SealRegions() {
  if (!max_regions_ || canceled()) return;
  regions_sealed_ = true;
  if (flow_) {
    flow_->StopAssistantSelection();
    base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(FROM_HERE, std::move(flow_));
  }
}
base::ListValue AssistantCapture::RemovedRegions() const {
  base::ListValue result;
  for (const auto& id : removed_regions_) result.Append(id);
  return result;
}
bool AssistantCapture::ReadRegion(const std::string& id, size_t offset, base::DictValue& result) {
  CheckCurrent();
  const auto child = regions_.find(id);
  return !canceled() && child != regions_.end() && child->second->Read(offset, result);
}
bool AssistantCapture::GeometryCurrent() const {
  auto* contents = tab_ ? tab_->GetContents() : nullptr;
  auto* view = contents ? contents->GetRenderWidgetHostView() : nullptr;
  return view && reinterpret_cast<uintptr_t>(view) == surface_view_identity_ &&
      contents->GetViewBounds() == wrapper_bounds_ &&
      view->GetViewBounds() == surface_bounds_ &&
      view->GetDeviceScaleFactor() == surface_scale_;
}
void AssistantCapture::Diagnostic(CaptureStage stage, int width, int height, int code) {
  if (window_ && !window_->IsDeleteScheduled())
    AssistantRuntime::Get(window_->GetProfile())->RecordCapture(stage, width, height, code);
}
void AssistantCapture::DropFlow() {
  if (!flow_) return;
  // Callbacks can run synchronously from native mouse/visibility dispatch.
  // Remove UI now, but destroy its event handler only after that stack unwinds.
  flow_->CancelCapture();
  base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(FROM_HERE, std::move(flow_));
}
void AssistantCapture::Cancel(const std::string& reason) {
  if (canceled()) return;
  const int code = reason == "canceled" ? 1 : reason == "stale-document" ? 2 :
      reason == "timeout" ? 3 : reason == "capture-too-large" ? 4 :
      reason == "viewport-changed" ? 6 : 5;
  Diagnostic(CaptureStage::kCanceled, 0, 0, code);
  state_ = "canceled"; reason_ = reason;
  weak_factory_.InvalidateWeakPtrs(); expiry_.Stop(); tap_timer_.Stop(); tap_pending_ = false; tap_resolved_.Reset();
  std::vector<uint8_t>().swap(bytes_); manifest_.clear();
  regions_.clear(); region_rects_.clear();
  DropFlow();
}
void AssistantCapture::OnRegionSelected(const image_editor::RegionSelectionResult& result) {
  if (state_ != "pending") return;
  CheckCurrent();
  if (canceled()) return;
  if (result.result_code != image_editor::ScreenshotCaptureResultCode::SUCCESS) {
    Cancel(result.result_code == image_editor::ScreenshotCaptureResultCode::USER_ESCAPE_EXIT ? "canceled" : "stale-document");
    return;
  }
  if (!GeometryCurrent()) { Cancel("viewport-changed"); return; }
  const auto region = AssistantCaptureRectForView(result.selected_rect, wrapper_bounds_, surface_bounds_);
  if (!region) { Diagnostic(CaptureStage::kSurfaceError, 0, 0, -2); Cancel("unavailable"); return; }
  CopyRegion(*region);
}
void AssistantCapture::CopyRegion(const gfx::Rect& region) {
  CheckCurrent();
  if (canceled()) return;
  if (region.IsEmpty() || !gfx::Rect(surface_bounds_.size()).Contains(region)) {
    Cancel("unavailable"); return;
  }
  // RWHV accepts local DIP and scales internally. Empty would request the full
  // page, so only the validated nonempty region can reach this call.
  expected_pixel_size_ = gfx::ScaleToRoundedRect(region, surface_scale_).size();
  if (expected_pixel_size_.IsEmpty() || expected_pixel_size_.width() > kMaxDimension ||
      expected_pixel_size_.height() > kMaxDimension ||
      static_cast<uint64_t>(expected_pixel_size_.width()) * expected_pixel_size_.height() > kMaxPixels) {
    Cancel("capture-too-large"); return;
  }
  Diagnostic(CaptureStage::kSelected, region.width(), region.height());
  captured_at_ = base::TimeFormatAsIso8601(base::Time::Now());
  if (flow_) base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(FROM_HERE, std::move(flow_));
  auto* view = tab_->GetContents()->GetRenderWidgetHostView();
  view->CopyFromSurface(region, gfx::Size(), base::Seconds(5),
      base::BindPostTaskToCurrentDefault(base::BindOnce(
          [](base::WeakPtr<AssistantCapture> capture, const content::CopyFromSurfaceResult& copy) {
            if (!capture) return;
            capture->OnSurfaceCopied(copy.has_value() ? copy->bitmap : SkBitmap(),
                copy.has_value() ? std::nullopt : std::make_optional(static_cast<int>(copy.error())));
          }, weak_factory_.GetWeakPtr())));
}
void AssistantCapture::OnSurfaceCopied(const SkBitmap& bitmap, std::optional<int> error) {
  if (state_ != "pending") return;
  CheckCurrent();
  if (canceled()) return;
  if (error || bitmap.drawsNothing()) {
    Diagnostic(CaptureStage::kSurfaceError, 0, 0, error.value_or(-1));
    Cancel("unavailable"); return;
  }
  if (!GeometryCurrent()) { Cancel("viewport-changed"); return; }
  if (bitmap.width() != expected_pixel_size_.width() || bitmap.height() != expected_pixel_size_.height()) {
    Diagnostic(CaptureStage::kSurfaceError, bitmap.width(), bitmap.height(), -3);
    Cancel("unavailable"); return;
  }
  EncodeBitmap(bitmap);
}
void AssistantCapture::EncodeBitmap(SkBitmap bitmap) {
  if (state_ != "pending") return;
  CheckCurrent();
  if (canceled()) return;
  if (bitmap.drawsNothing() || bitmap.width() <= 0 || bitmap.height() <= 0 ||
      bitmap.width() > kMaxDimension || bitmap.height() > kMaxDimension ||
      static_cast<uint64_t>(bitmap.width()) * bitmap.height() > kMaxPixels) {
    Cancel("capture-too-large"); return;
  }
  if (g_encoders.load(std::memory_order_relaxed) >= 4) { Cancel("unavailable"); return; }
  if (captured_at_.empty()) captured_at_ = base::TimeFormatAsIso8601(base::Time::Now());
  bitmap.setImmutable();
  base::ThreadPool::PostTaskAndReplyWithResult(FROM_HERE,
      {base::TaskPriority::USER_VISIBLE},
      base::BindOnce([](SkBitmap bitmap, [[maybe_unused]] std::unique_ptr<EncodingSlot> slot) {
        Encoded result; result.width = bitmap.width(); result.height = bitmap.height();
        auto bytes = gfx::PNGCodec::EncodeBGRASkBitmap(bitmap, false);
        if (!bytes || bytes->empty()) result.error = "unavailable";
        else if (bytes->size() > kMaxBytes) result.error = "capture-too-large";
        else result.bytes = std::move(*bytes);
        return result;
      }, std::move(bitmap), std::make_unique<EncodingSlot>()),
      base::BindOnce(&AssistantCapture::OnEncoded, weak_factory_.GetWeakPtr()));
}
void AssistantCapture::OnEncoded(Encoded image) {
  CheckCurrent();
  if (canceled()) return;
  if (surface_view_identity_ && !GeometryCurrent()) { Cancel("viewport-changed"); return; }
  if (image.bytes.empty()) { Diagnostic(CaptureStage::kEncodeError); Cancel(image.error.empty() ? "unavailable" : image.error); return; }
  const auto hash = crypto::hash::Sha256(image.bytes);
  manifest_ = base::DictValue().Set("captureId", id_).Set("sessionId", session_id_)
      .Set("document", source_document_.Clone()).Set("capturedAt", captured_at_)
      .Set("source", viewport_capture_ ? "browser-viewport" : "browser-region").Set("mimeType", "image/png")
      .Set("width", image.width).Set("height", image.height)
      .Set("byteLength", static_cast<int>(image.bytes.size()))
      .Set("sha256", base::ToLowerASCII(base::HexEncode(hash)));
  if (viewport_capture_) manifest_.Set("viewport", base::DictValue()
      .Set("widthDip", surface_bounds_.width()).Set("heightDip", surface_bounds_.height())
      .Set("deviceScaleFactor", static_cast<double>(surface_scale_)));
  bytes_ = std::move(image.bytes); state_ = "ready";
  Diagnostic(CaptureStage::kReady, image.width, image.height);
}
base::DictValue AssistantCapture::Status() {
  CheckCurrent();
  auto result = base::DictValue().Set("captureId", id_).Set("state", state_);
  if (state_ == "ready") result.Set("manifest", manifest_.Clone());
  if (canceled()) result.Set("reason", reason_);
  if (max_regions_) {
    result.Set("removedRegionIds", RemovedRegions());
    result.Set("finished", regions_sealed_);
  }
  if (max_regions_ && !canceled()) {
    base::ListValue regions;
    for (const auto& [id, child] : regions_) regions.Append(child->Status());
    result.Set("regions", std::move(regions));
  }
  return result;
}
bool AssistantCapture::Read(size_t offset, base::DictValue& result) {
  CheckCurrent();
  if (state_ != "ready" || offset > bytes_.size()) return false;
  const size_t length = std::min(kChunkBytes, bytes_.size() - offset);
  auto chunk = base::span(bytes_).subspan(offset, length);
  result = base::DictValue().Set("captureId", id_).Set("offset", static_cast<int>(offset))
      .Set("data", base::Base64Encode(chunk)).Set("done", offset + length == bytes_.size());
  return true;
}
}  // namespace aegis::assistant
