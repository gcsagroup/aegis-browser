// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis_agent/assistant_workspace_page.h"

#include <algorithm>
#include <cmath>
#include "base/i18n/time_formatting.h"
#include "base/functional/bind.h"
#include "base/task/bind_post_task.h"
#include "base/task/sequenced_task_runner.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_group_model.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_capture.h"
#include "components/tabs/public/tab_interface.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/gfx/codec/jpeg_codec.h"
#include "ui/gfx/codec/png_codec.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size_conversions.h"
#include "ui/base/base_window.h"

namespace aegis::assistant {
bool WorkspacePageStillPristine(const InsertedWorkspacePage& page,
                                BrowserWindowInterface& window) {
  if (!page.contents) return false;
  auto& controller = page.contents->GetController();
  const auto* entry = controller.GetLastCommittedEntry();
  const std::optional<int> entry_id = entry ? std::make_optional(entry->GetUniqueID()) : std::nullopt;
  return page.tab && page.contents && !window.IsDeleteScheduled() &&
      page.tab->GetBrowserWindowInterface() == &window &&
      page.tab->GetContents() == page.contents.get() &&
      window.GetTabStripModel()->GetIndexOfWebContents(page.contents.get()) >= 0 &&
      page.initial_document.AsRenderFrameHostIfValid() == page.contents->GetPrimaryMainFrame() &&
      controller.IsInitialBlankNavigation() && entry_id == page.initial_entry_id &&
      (page.initial_url.is_empty() || page.initial_url == GURL("about:blank")) &&
      page.contents->GetLastCommittedURL() == page.initial_url &&
      !controller.GetPendingEntry() && !page.contents->IsLoading();
}

std::optional<InsertedWorkspacePage> InsertWorkspacePage(
    base::WeakPtr<BrowserWindowInterface> window, base::FunctionRef<bool()> current) {
  if (!current() || !AssistantTabData::CreationInProgress() || !window || window->IsDeleteScheduled() ||
      window->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      !window->GetProfile()->IsRegularProfile() || !window->GetTabStripModel() ||
      window->GetTabStripModel()->count() == 0 || !window->GetActiveTabInterface()) return std::nullopt;
  content::WebContents::CreateParams params(window->GetProfile());
  params.initially_hidden = true;
#if defined(USE_AURA)
  // Match Chromium's normal NEW_BACKGROUND_TAB construction. Without the
  // real native-window context a fresh hidden view can remain unparented and
  // have no compositor viewport until first shown.
  if (window->GetWindow() && window->GetWindow()->GetNativeWindow())
    params.context = window->GetWindow()->GetNativeWindow();
#endif
  auto contents = content::WebContents::Create(params);
  auto* frame = contents->GetPrimaryMainFrame();
  if (!frame || !contents->GetController().IsInitialBlankNavigation()) return std::nullopt;
  InsertedWorkspacePage page;
  page.contents = contents->GetWeakPtr();
  page.initial_document = frame->GetWeakDocumentPtr();
  page.initial_url = contents->GetLastCommittedURL();
  if (const auto* entry = contents->GetController().GetLastCommittedEntry())
    page.initial_entry_id = entry->GetUniqueID();
  if (!window || window->IsDeleteScheduled() || window->GetTabStripModel()->count() == 0 ||
      !window->GetActiveTabInterface()) return std::nullopt;
  // Fixed Chromium implementation uses ADD_NONE for this insertion. Never
  // inherit a user-page opener, activate, or roll back an intervening selection.
  window->GetTabStripModel()->AppendWebContents(std::move(contents), false);
  if (!window || !page.contents || window->IsDeleteScheduled()) return std::nullopt;
  auto* tab = tabs::TabInterface::MaybeGetFromContents(page.contents.get());
  if (!tab || tab->GetBrowserWindowInterface() != window.get()) return std::nullopt;
  page.tab = tab->GetWeakPtr();
  if (current() && WorkspacePageStillPristine(page, *window)) {
    if (auto* active = window->GetActiveTabInterface()) {
      // AppendWebContents bypasses AddTab's background initialization. Reuse
      // the same public Resize and real container size before the first load;
      // otherwise a never-shown page starts layout with a 0px viewport.
      // Do not import AddTab's opener/group policies or resize existing pages.
      const auto size = active->GetContents()->GetContainerBounds().size();
      page.contents->Resize(gfx::Rect(size));
    }
  }
  return page;
}

std::optional<tab_groups::TabGroupId> GroupWorkspacePage(
    const InsertedWorkspacePage& page,
    base::WeakPtr<BrowserWindowInterface> window,
    std::optional<tab_groups::TabGroupId> existing,
    base::FunctionRef<bool()> current) {
  if (!current() || !window || !WorkspacePageStillPristine(page, *window))
    return std::nullopt;
  auto* strip = window->GetTabStripModel();
  const int index = strip->GetIndexOfWebContents(page.contents.get());
  // Respect an intervening manual grouping instead of moving it back.
  if (!strip->SupportsTabGroups() || index < 0 ||
      strip->GetTabGroupForTab(index)) return std::nullopt;
  const bool reuse = existing && strip->group_model()->ContainsTabGroup(*existing);
  const auto group = reuse ? *existing : strip->AddToNewGroup({index});
  if (reuse) strip->AddToExistingGroup({index}, group, /*add_to_end=*/true);
  // Both native APIs notify observers and may move indices or lose the owner.
  const auto matches = [&] {
    if (!current() || !window || !WorkspacePageStillPristine(page, *window))
      return false;
    auto* live = window->GetTabStripModel();
    const int actual = live->GetIndexOfWebContents(page.contents.get());
    return live->SupportsTabGroups() && actual >= 0 &&
        live->group_model()->ContainsTabGroup(group) &&
        live->GetTabGroupForTab(actual) == group;
  };
  if (!matches()) return std::nullopt;
  if (!reuse) {
    window->GetTabStripModel()->ChangeTabGroupVisuals(group,
        tab_groups::TabGroupVisualData(u"Aegis", tab_groups::TabGroupColorId::kBlue));
    if (!matches()) return std::nullopt;
  }
  return group;
}

WorkspacePagePreview::WorkspacePagePreview(
    base::WeakPtr<tabs::TabInterface> tab, content::WeakDocumentPtr document,
    base::RepeatingCallback<bool()> current, Reply reply)
    : WorkspacePagePreview(tab, document, std::move(current), std::move(reply), false) {}
WorkspacePagePreview::WorkspacePagePreview(
    base::WeakPtr<tabs::TabInterface> tab, content::WeakDocumentPtr document,
    base::RepeatingCallback<bool()> current, Reply reply, bool model_png)
    : tab_(tab), document_(document), current_(std::move(current)),
      reply_(std::move(reply)), model_png_(model_png) {}
std::unique_ptr<WorkspacePagePreview> WorkspacePagePreview::ForModel(
    base::WeakPtr<tabs::TabInterface> tab, content::WeakDocumentPtr document,
    base::RepeatingCallback<bool()> current, Reply reply) {
  return std::unique_ptr<WorkspacePagePreview>(new WorkspacePagePreview(
      tab, document, std::move(current), std::move(reply), true));
}
WorkspacePagePreview::~WorkspacePagePreview() { Cancel("canceled"); }
bool WorkspacePagePreview::Current() const {
  auto* frame = document_.AsRenderFrameHostIfValid();
  auto* contents = tab_ ? tab_->GetContents() : nullptr;
  auto* view = contents ? contents->GetRenderWidgetHostView() : nullptr;
  return current_ && current_.Run() && frame && frame->IsActive() &&
      frame->IsRenderFrameLive() && !frame->IsErrorDocument() && contents &&
      contents->GetPrimaryMainFrame() == frame &&
      frame->GetLastCommittedURL().SchemeIsHTTPOrHTTPS() &&
      !contents->GetController().GetPendingEntry() && view &&
      (!view_identity_ || (view_identity_ == reinterpret_cast<uintptr_t>(view) &&
                          viewport_ == view->GetViewBounds().size() &&
                          (!model_png_ || device_scale_factor_ == view->GetDeviceScaleFactor())));
}
void WorkspacePagePreview::Start() {
  if (!reply_ || deadline_.IsRunning()) return;
  if (!Current()) { Cancel("stale-document"); return; }
  // One total deadline includes visual submission, Viz copy and encoding.
  deadline_.Start(FROM_HERE, base::Seconds(3), base::BindOnce(
      &WorkspacePagePreview::Cancel, weak_factory_.GetWeakPtr(), "timeout"));
  auto* contents = tab_->GetContents();
  auto* view = contents->GetRenderWidgetHostView();
  viewport_ = view->GetViewBounds().size();
  view_identity_ = reinterpret_cast<uintptr_t>(view);
  if (viewport_.IsEmpty() || viewport_.width() > 8192 || viewport_.height() > 8192) {
    Cancel("unavailable"); return;
  }
  device_scale_factor_ = view->GetDeviceScaleFactor();
  if (model_png_ && (!std::isfinite(device_scale_factor_) ||
      device_scale_factor_ <= 0 || device_scale_factor_ > 8)) {
    Cancel("unavailable"); return;
  }
  const float scale = model_png_ ? device_scale_factor_
      : std::min(1.f, 512.f / std::max(viewport_.width(), viewport_.height()));
  output_ = gfx::ScaleToRoundedSize(viewport_, scale);
  if (output_.IsEmpty() || (model_png_ &&
      (output_.width() > AssistantCapture::kMaxDimension ||
       output_.height() > AssistantCapture::kMaxDimension ||
       static_cast<size_t>(output_.width()) * output_.height() > AssistantCapture::kMaxPixels))) {
    Cancel("unavailable"); return;
  }
  // Chromium's public capture primitive disables hidden-render optimizations
  // without reporting VISIBLE, overriding preferred size or preventing sleep.
  const auto weak = weak_factory_.GetWeakPtr();
  auto capturer = contents->IncrementCapturerCount(gfx::Size(),
      /*stay_hidden=*/true, /*stay_awake=*/false, /*is_activity=*/false);
  if (!weak) return;
  if (!reply_) return;
  capturer_ = std::move(capturer);
  if (!Current()) { Cancel("stale-document"); return; }
  contents->GetPrimaryMainFrame()->InsertVisualStateCallback(base::BindOnce(
      &WorkspacePagePreview::Copy, weak_factory_.GetWeakPtr()));
}
void WorkspacePagePreview::CheckCurrent() {
  if (reply_ && !Current()) Cancel("stale-document");
}
void WorkspacePagePreview::Copy(bool submitted) {
  if (!reply_) return;
  if (!Current()) { Cancel("stale-document"); return; }
  if (!submitted) { Cancel("unavailable"); return; }
  tab_->GetContents()->GetRenderWidgetHostView()->CopyFromSurface(
      gfx::Rect(viewport_), output_, base::Seconds(2),
      base::BindPostTaskToCurrentDefault(base::BindOnce(
          [](base::WeakPtr<WorkspacePagePreview> self,
             const content::CopyFromSurfaceResult& result) {
            if (self) self->Copied(result.has_value() ? result->bitmap : SkBitmap());
          }, weak_factory_.GetWeakPtr())));
}
void WorkspacePagePreview::Copied(const SkBitmap& bitmap) {
  if (!reply_) return;
  if (!Current()) { Cancel("stale-document"); return; }
  if (bitmap.drawsNothing() || bitmap.width() != output_.width() ||
      bitmap.height() != output_.height()) { Cancel("unavailable"); return; }
  SkBitmap frozen = bitmap;
  frozen.setImmutable();
  captured_at_ = base::TimeFormatAsIso8601(base::Time::Now());
  encoding_ = true;
  base::ThreadPool::PostTaskAndReplyWithResult(FROM_HERE,
      {base::TaskPriority::USER_VISIBLE}, base::BindOnce([](SkBitmap image, bool model_png) {
        auto bytes = model_png ? gfx::PNGCodec::EncodeBGRASkBitmap(image, false)
                               : gfx::JPEGCodec::Encode(image, 65);
        // UI JPEG is one small frame; model PNG uses authenticated chunks.
        return bytes && bytes->size() <= (model_png ? AssistantCapture::kMaxBytes : 256 * 1024)
            ? std::move(*bytes) : std::vector<uint8_t>();
      }, std::move(frozen), model_png_), base::BindOnce(
          [](base::WeakPtr<WorkspacePagePreview> self, std::vector<uint8_t> bytes) {
            if (!self) return;
            self->encoding_ = false;
            if (!self->reply_) return;
            if (!self->Current()) { self->Cancel("stale-document"); return; }
            if (bytes.empty()) { self->Cancel("unavailable"); return; }
            self->Complete(std::move(bytes), self->output_, {});
          }, encoding_weak_factory_.GetWeakPtr()));
}
void WorkspacePagePreview::Cancel(const std::string& reason) { Complete({}, {}, reason); }
void WorkspacePagePreview::Complete(std::vector<uint8_t> bytes, gfx::Size size,
                                    const std::string& reason) {
  if (!reply_) return;
  auto reply = std::move(reply_);  // Seal before releasing browser resources.
  weak_factory_.InvalidateWeakPtrs();
  deadline_.Stop();
  capturer_.RunAndReset();
  // Never destroy this helper inside a WebContents/metadata observer stack.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
      base::BindOnce(std::move(reply), std::move(bytes), size, reason));
}
}  // namespace aegis::assistant
