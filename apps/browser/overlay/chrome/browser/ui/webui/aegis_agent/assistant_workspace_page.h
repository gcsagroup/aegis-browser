// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_WORKSPACE_PAGE_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_WORKSPACE_PAGE_H_

#include <optional>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>
#include "base/functional/callback.h"
#include "base/functional/callback_helpers.h"
#include "base/functional/function_ref.h"
#include "base/memory/weak_ptr.h"
#include "base/timer/timer.h"
#include "components/tab_groups/tab_group_id.h"
#include "content/public/browser/weak_document_ptr.h"
#include "ui/gfx/geometry/size.h"
#include "url/gurl.h"

class BrowserWindowInterface;
class SkBitmap;
namespace tabs { class TabInterface; }
namespace content { class WebContents; }
namespace aegis::assistant {

// Physical insertion evidence only, not a request/read/input permission.
struct InsertedWorkspacePage {
  base::WeakPtr<tabs::TabInterface> tab;
  base::WeakPtr<content::WebContents> contents;
  content::WeakDocumentPtr initial_document;
  GURL initial_url;
  std::optional<int> initial_entry_id;
};

// Caller holds CreationScope through insertion and provenance commit, then
// revalidates its owner before any navigation. This helper never loads a URL.
std::optional<InsertedWorkspacePage> InsertWorkspacePage(
    base::WeakPtr<BrowserWindowInterface> window,
    base::FunctionRef<bool()> current);
bool WorkspacePageStillPristine(const InsertedWorkspacePage& page,
                                BrowserWindowInterface& window);

// Visual organization of this exact new page only. The caller owns request
// authority and revalidates it across synchronous tab-strip notifications.
// Existing pages are never moved or inferred from a group name.
std::optional<tab_groups::TabGroupId> GroupWorkspacePage(
    const InsertedWorkspacePage& page,
    base::WeakPtr<BrowserWindowInterface> window,
    std::optional<tab_groups::TabGroupId> existing,
    base::FunctionRef<bool()> current);

// A scoped image of one browser-owned document: UI thumbnail or model PNG.
// It neither grants input/read access nor changes visibility, focus or size.
class WorkspacePagePreview {
 public:
  using Reply = base::OnceCallback<void(std::vector<uint8_t>, gfx::Size,
                                        const std::string&)>;
  WorkspacePagePreview(base::WeakPtr<tabs::TabInterface> tab,
      content::WeakDocumentPtr document, base::RepeatingCallback<bool()> current,
      Reply reply);
  ~WorkspacePagePreview();
  // Private model observation format; the ordinary UI constructor stays JPEG.
  static std::unique_ptr<WorkspacePagePreview> ForModel(
      base::WeakPtr<tabs::TabInterface> tab, content::WeakDocumentPtr document,
      base::RepeatingCallback<bool()> current, Reply reply);
  void Start();
  void CheckCurrent();
  void Cancel(const std::string& reason);
  bool pending() const { return !reply_.is_null() || (model_png_ && encoding_); }
  bool GeometryCurrent() const { return Current(); }
  const gfx::Size& viewport() const { return viewport_; }
  float device_scale_factor() const { return device_scale_factor_; }
  const std::string& captured_at() const { return captured_at_; }
 private:
  WorkspacePagePreview(base::WeakPtr<tabs::TabInterface> tab,
      content::WeakDocumentPtr document, base::RepeatingCallback<bool()> current,
      Reply reply, bool model_png);
  bool Current() const;
  void Copy(bool submitted);
  void Copied(const SkBitmap& bitmap);
  void Complete(std::vector<uint8_t> bytes, gfx::Size size,
                const std::string& reason);
  const base::WeakPtr<tabs::TabInterface> tab_;
  const content::WeakDocumentPtr document_;
  const base::RepeatingCallback<bool()> current_;
  Reply reply_;
  base::ScopedClosureRunner capturer_;
  base::OneShotTimer deadline_;
  gfx::Size viewport_, output_;
  const bool model_png_;
  // A canceled model encoder still occupies the bounded per-window slot until
  // its worker actually finishes; cancellation cannot spawn unlimited workers.
  bool encoding_ = false;
  float device_scale_factor_ = 0;
  std::string captured_at_;
  uintptr_t view_identity_ = 0;
  base::WeakPtrFactory<WorkspacePagePreview> weak_factory_{this};
  // Unlike publication/copy callbacks, the encoder cleanup must survive Cancel.
  base::WeakPtrFactory<WorkspacePagePreview> encoding_weak_factory_{this};
};
}  // namespace aegis::assistant
#endif
