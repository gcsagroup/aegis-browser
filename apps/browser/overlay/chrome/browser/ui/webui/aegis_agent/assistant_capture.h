// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_CAPTURE_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_CAPTURE_H_

#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>
#include <map>

#include "base/memory/weak_ptr.h"
#include "base/functional/callback.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "content/public/browser/weak_document_ptr.h"
#include "ui/gfx/geometry/rect.h"

class BrowserWindowInterface;
class GURL;
class SkBitmap;
namespace tabs { class TabInterface; }
namespace image_editor {
class ScreenshotFlow;
struct RegionSelectionResult;
}

namespace aegis::assistant {
enum class CaptureStage;
// Both bounds use screen DIP; selection is wrapper-local DIP. Empty never means
// "copy everything" at the product boundary.
std::optional<gfx::Rect> AssistantCaptureRectForView(
    const gfx::Rect& selection, const gfx::Rect& wrapper_bounds,
    const gfx::Rect& surface_bounds);
// Visible-pixel URL policy only. Does not grant DOM access or choose a source.
bool IsAssistantCaptureURL(const GURL& url, bool opaque_origin,
                           std::string_view mime_type = {});
// Untrusted renderer geometry, in renderer-local DIP. Never admits off-screen
// content or a rectangle unrelated to the user's actual click.
std::optional<gfx::Rect> AssistantCaptureElementRect(
    const base::Value& value, const gfx::Point& point, const gfx::Size& viewport);
// One explicitly requested, short-lived image. This is neither a conversation
// store nor a page grant. Only the browser can produce its source and bytes.
class AssistantCapture {
 public:
  static constexpr size_t kMaxBytes = 5 * 1024 * 1024;
  static constexpr size_t kMaxPixels = 16'000'000;
  static constexpr int kMaxDimension = 8192;
  static constexpr size_t kChunkBytes = 128 * 1024;
  static constexpr int kMaxRegions = 32;
  static constexpr int kMaxRegionOperations = 64;
  AssistantCapture(base::WeakPtr<BrowserWindowInterface> window,
                   base::WeakPtr<tabs::TabInterface> tab,
                   content::WeakDocumentPtr document,
                   std::string surface_id, std::string session_id,
                   base::DictValue source_document, int max_regions = 0);
  ~AssistantCapture();
  AssistantCapture(const AssistantCapture&) = delete;
  AssistantCapture& operator=(const AssistantCapture&) = delete;
  const std::string& id() const { return id_; }
  const std::string& surface_id() const { return surface_id_; }
  const std::string& session_id() const { return session_id_; }
  const std::string& tab_id() const;
  bool canceled() const { return state_ == "canceled"; }
  bool pending() const { return state_ == "pending"; }
  void StartLater();
  // Model observation only: no focus change or user selection overlay. The
  // browser-owned validator is pure and runs again at every async boundary.
  void StartViewportLater(base::RepeatingCallback<std::string()> authorization);
  void CheckCurrent();
  void Cancel(const std::string& reason);
  base::DictValue Status();
  bool Read(size_t offset, base::DictValue& result);
  bool ReadRegion(const std::string& region_id, size_t offset, base::DictValue& result);
  bool RemoveRegion(const std::string& region_id);
  void SealRegions();
  bool multiple() const { return max_regions_ > 0; }
  base::ListValue RemovedRegions() const;

 private:
  friend class AssistantCaptureTest;
  struct Encoded;
  bool Current() const;
  void Start();
  void StartViewport();
  void CopyRegion(const gfx::Rect& region);
  bool FreezeGeometry();
  void StartAtRect(const gfx::Rect& rect);
  void AddRegion(const image_editor::RegionSelectionResult& result);
  void AddTap(const gfx::Point& point);
  void StartAtPoint(const gfx::Point& point,
                    base::OnceCallback<void(const gfx::Rect&)> resolved);
  void OnTapResolved(const gfx::Point& point, base::Value value);
  void SyncRegions();
  void DropFlow();
  bool GeometryCurrent() const;
  void OnRegionSelected(const image_editor::RegionSelectionResult& result);
  void OnSurfaceCopied(const SkBitmap& bitmap, std::optional<int> error);
  void EncodeBitmap(SkBitmap bitmap);
  void Diagnostic(CaptureStage stage, int width = 0, int height = 0,
                  int code = 0);
  void OnEncoded(Encoded image);
  const std::string id_;
  const base::WeakPtr<BrowserWindowInterface> window_;
  const base::WeakPtr<tabs::TabInterface> tab_;
  const content::WeakDocumentPtr document_;
  const std::string surface_id_, session_id_;
  const base::DictValue source_document_;
  const int max_regions_;
  std::map<std::string, std::unique_ptr<AssistantCapture>> regions_;
  std::map<std::string, gfx::Rect> region_rects_;
  int region_count_ = 0;
  bool regions_sealed_ = false;
  std::vector<std::string> removed_regions_;
  std::string state_ = "pending", reason_, captured_at_;
  base::DictValue manifest_;
  gfx::Rect wrapper_bounds_, surface_bounds_;
  gfx::Size expected_pixel_size_;
  uintptr_t surface_view_identity_ = 0;
  float surface_scale_ = 1;
  bool viewport_capture_ = false;
  base::RepeatingCallback<std::string()> authorization_;
  std::vector<uint8_t> bytes_;
  std::unique_ptr<image_editor::ScreenshotFlow> flow_;
  bool tap_pending_ = false;
  base::OnceCallback<void(const gfx::Rect&)> tap_resolved_;
  base::OneShotTimer tap_timer_;
  base::OneShotTimer expiry_;
  base::WeakPtrFactory<AssistantCapture> weak_factory_{this};
};
}  // namespace aegis::assistant
#endif
