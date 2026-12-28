// Copyright 2026 GCSA

#ifndef CHROME_BROWSER_UI_VIEWS_SIDE_PANEL_AEGIS_AGENT_ASSISTANT_SIDE_PANEL_VIEW_H_
#define CHROME_BROWSER_UI_VIEWS_SIDE_PANEL_AEGIS_AGENT_ASSISTANT_SIDE_PANEL_VIEW_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string>

#include "base/functional/callback.h"
#include "base/callback_list.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/timer/timer.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "content/public/browser/web_contents_delegate.h"
#include "content/public/browser/web_contents_observer.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/views/controls/webview/unhandled_keyboard_event_handler.h"
#include "ui/views/view.h"
#include "ui/events/event_handler.h"
#include "ui/views/widget/widget_observer.h"
#include "url/gurl.h"

class Profile;
class BrowserWindowInterface;
class ShadowFrameView;

namespace views {
class Label;
class MdTextButton;
class WebView;
class Throbber;
}

namespace aegis::assistant {

// An ordinary, non-guest WebContents owned by the sidebar View. The Profile
// owns the independent Host process; destroying this View never stops it.
class AssistantSidePanelView final : public views::View,
                                     public content::WebContentsObserver,
                                     public content::WebContentsDelegate,
                                     public ProfileObserver,
                                     public views::WidgetObserver {
  METADATA_HEADER(AssistantSidePanelView, views::View)

 public:
  explicit AssistantSidePanelView(base::WeakPtr<BrowserWindowInterface> browser);
  ~AssistantSidePanelView() override;

 private:
  friend class AssistantReloadTestAccess;
  void Start();
  void OnBootstrap(uint64_t generation, std::string url, std::string error);
  void OnStartupTimeout(uint64_t generation);
  void RestartAfterReload(uint64_t generation);
  void ShowError(const std::u16string& message);
  void ClearFailedPage(uint64_t generation);
  void DestroyPage();
  void CheckService();
  void SyncPageVisibility();
  void StartWatchingKeys();
  void StopWatchingKeys();
  void OnWidgetDestroying(views::Widget* widget) override;
  void OnWidgetActivationChanged(views::Widget* widget, bool active) override;
  class KeyHandler;
  void HandleEscape(ui::KeyEvent* event);
  void Record(StartupStage stage, int32_t net_error = 0, int32_t http_status = 0);

  // views::View:
  void AddedToWidget() override;
  void RemovedFromWidget() override;
  void ViewHierarchyChanged(
      const views::ViewHierarchyChangedDetails& details) override;
  void VisibilityChanged(views::View* starting_from, bool is_visible) override;

  // ProfileObserver:
  void OnProfileWillBeDestroyed(Profile* profile) override;

  // content::WebContentsObserver:
  void DidStartNavigation(content::NavigationHandle* navigation) override;
  void DidFinishNavigation(content::NavigationHandle* navigation) override;
  void DOMContentLoaded(content::RenderFrameHost* frame) override;
  void DidFinishLoad(content::RenderFrameHost* frame, const GURL& url) override;
  void PrimaryMainFrameRenderProcessGone(base::TerminationStatus status) override;
  void OnDidAddMessageToConsole(
      content::RenderFrameHost* source_frame,
      blink::mojom::ConsoleMessageLevel level,
      const std::u16string& message,
      int32_t line,
      const std::u16string& source_id,
      const std::optional<std::u16string>& untrusted_stack_trace) override;

  // content::WebContentsDelegate: native context-menu links open in the browser;
  // arbitrary renderer navigation, popups and fullscreen remain unavailable.
  content::WebContents* OpenURLFromTab(
      content::WebContents* source,
      const content::OpenURLParams& params,
      base::OnceCallback<void(content::NavigationHandle&)> callback) override;
  content::WebContents* AddNewContents(
      content::WebContents* source,
      std::unique_ptr<content::WebContents> new_contents,
      const GURL& target_url,
      WindowOpenDisposition disposition,
      const blink::mojom::WindowFeatures& window_features,
      bool user_gesture,
      bool* was_blocked) override;
  void CanDownload(const GURL& url,
                   const std::string& method,
                   base::OnceCallback<void(bool)> callback) override;
  bool CanEnterFullscreenModeForTab(content::RenderFrameHost* frame) override;
  void RunFileChooser(content::RenderFrameHost* frame,
                      scoped_refptr<content::FileSelectListener> listener,
                      const blink::mojom::FileChooserParams& params) override;
  bool HandleKeyboardEvent(content::WebContents* source,
                           const input::NativeWebKeyboardEvent& event) override;

  raw_ptr<Profile> profile_;
  base::WeakPtr<BrowserWindowInterface> browser_;
  base::WeakPtr<AssistantRuntime> runtime_;
  std::string surface_id_;
  base::ScopedObservation<Profile, ProfileObserver> profile_observation_{this};
  base::ScopedObservation<views::Widget, views::WidgetObserver> key_widget_{this};
  std::unique_ptr<ui::EventHandler> key_handler_;
  bool escape_pressed_ = false;
  raw_ptr<views::Label> status_ = nullptr;
  raw_ptr<views::View> loading_view_ = nullptr;
  raw_ptr<views::Throbber> loading_mark_ = nullptr;
  raw_ptr<views::MdTextButton> retry_ = nullptr;
  raw_ptr<views::WebView> web_view_ = nullptr;
  raw_ptr<ShadowFrameView> card_shadow_ = nullptr;
  base::CallbackListSubscription web_contents_attached_callback_;
  std::unique_ptr<content::WebContents> contents_;
  GURL page_url_;
  base::RepeatingCallback<bool()> service_current_;
  base::OneShotTimer startup_timer_;
  base::RepeatingTimer health_timer_;
  views::UnhandledKeyboardEventHandler keyboard_handler_;
  uint32_t view_id_ = 0;
  uint64_t generation_ = 0;
  std::optional<int64_t> reload_navigation_;
  bool loading_ = false;
  size_t console_count_ = 0;
  base::WeakPtrFactory<AssistantSidePanelView> weak_factory_{this};
};

}  // namespace aegis::assistant

#endif  // CHROME_BROWSER_UI_VIEWS_SIDE_PANEL_AEGIS_AGENT_ASSISTANT_SIDE_PANEL_VIEW_H_
