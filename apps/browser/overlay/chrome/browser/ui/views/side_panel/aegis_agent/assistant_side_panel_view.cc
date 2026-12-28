// Copyright 2026 GCSA

#include "chrome/browser/ui/views/side_panel/aegis_agent/assistant_side_panel_view.h"

#include <utility>
#include <limits>
#include <optional>
#include <string_view>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/uuid.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/file_select_helper.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/side_panel/side_panel_content_proxy.h"
#include "chrome/browser/ui/side_panel/side_panel_ui.h"
#include "chrome/browser/ui/side_panel/side_panel_util.h"
#include "chrome/browser/ui/views/frame/shadow_frame_view.h"
#include "chrome/browser/ui/views/side_panel/aegis_agent/assistant_page_policy.h"
#include "chrome/browser/ui/views/side_panel/side_panel_web_ui_view.h"
#include "chrome/grit/theme_resources.h"
#include "content/public/browser/file_select_listener.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/page_navigator.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/visibility.h"
#include "content/public/browser/web_contents.h"
#include "net/http/http_response_headers.h"
#include "services/network/public/cpp/web_sandbox_flags.h"
#include "services/network/public/mojom/web_sandbox_flags.mojom.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/models/image_model.h"
#include "ui/base/resource/resource_bundle.h"
#include "ui/color/color_id.h"
#include "ui/compositor/layer.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/views/background.h"
#include "ui/views/border.h"
#include "ui/views/controls/button/image_button.h"
#include "ui/views/controls/button/image_button_factory.h"
#include "ui/views/controls/button/md_text_button.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/controls/scroll_view.h"
#include "ui/views/controls/throbber.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/layout/fill_layout.h"
#include "build/build_config.h"
#if !BUILDFLAG(IS_MAC)
#include "ui/aura/window.h"
#endif
#include "ui/events/event.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/views/widget/widget.h"
#include "ui/views/vector_icons.h"
#include "url/origin.h"

namespace aegis::assistant {
namespace {

std::u16string PanelText(std::u16string_view simplified,
                         std::u16string_view english,
                         std::u16string_view traditional) {
  const auto& locale = g_browser_process->GetApplicationLocale();
  if (!locale.starts_with("zh")) {
    return std::u16string(english);
  }
  return std::u16string(
      locale.starts_with("zh-TW") || locale.starts_with("zh-HK") ||
              locale.starts_with("zh-MO") || locale.starts_with("zh-Hant")
          ? traditional
          : simplified);
}

bool IsBootstrapURL(const GURL& target, const std::string& ready_origin) {
  const auto token = target.ref();
  return target.is_valid() && target.SchemeIs("http") && target.host() == "127.0.0.1" &&
      target.has_port() && target.EffectiveIntPort() > 0 && !target.has_username() &&
      !target.has_password() && target.path() == "/" && !target.has_query() &&
      token.size() == 64 &&
      token.find_first_not_of("0123456789abcdef") == std::string::npos &&
      url::Origin::Create(target) == url::Origin::Create(GURL(ready_origin));
}

std::optional<StartupStage> ConsoleCategory(
    const std::u16string& message, blink::mojom::ConsoleMessageLevel level) {
  if (level != blink::mojom::ConsoleMessageLevel::kError &&
      level != blink::mojom::ConsoleMessageLevel::kWarning) return std::nullopt;
  const auto text = base::ToLowerASCII(base::UTF16ToUTF8(message));
  const auto has = [&text](std::string_view value) {
    return text.find(value) != std::string::npos;
  };
  if (has("trustedtype") || has("trusted types") ||
      has("trustedscript") || has("trustedhtml"))
    return StartupStage::kConsoleTrustedTypes;
  if (has("content security policy") || has("violates the following content"))
    return StartupStage::kConsoleCSP;
  if (has("referenceerror")) return StartupStage::kConsoleReferenceError;
  if (has("typeerror")) return StartupStage::kConsoleTypeError;
  if (has("module")) return StartupStage::kConsoleModule;
  if (has("net::err_") || has("failed to fetch") || has("failed to load resource"))
    return StartupStage::kConsoleNetwork;
  return level == blink::mojom::ConsoleMessageLevel::kError
      ? std::make_optional(StartupStage::kConsoleOther) : std::nullopt;
}

StartupScript ConsoleScript(const GURL& source, const GURL& page) {
  if (!source.is_valid() || source.has_username() || source.has_password() ||
      url::Origin::Create(source) != url::Origin::Create(page))
    return StartupScript::kUnknown;
  const std::string_view path = source.path();
  if (path == "/app.js") return StartupScript::kClientApp;
  constexpr std::string_view prefix = "/boot-scripts/";
  if (path.starts_with(prefix) && path.ends_with(".js")) {
    const auto index = path.substr(prefix.size(), path.size() - prefix.size() - 3);
    if (!index.empty() && index.size() <= 8 &&
        index.find_first_not_of("0123456789") == std::string_view::npos)
      return StartupScript::kBoot;
  }
  return StartupScript::kUnknown;
}

}  // namespace

#if !BUILDFLAG(IS_MAC)
class AssistantSidePanelView::KeyHandler final : public ui::EventHandler {
 public:
  explicit KeyHandler(base::WeakPtr<AssistantSidePanelView> owner) : owner_(owner) {}
  void OnKeyEvent(ui::KeyEvent* event) override {
    if (owner_) owner_->HandleEscape(event);
  }
 private:
  base::WeakPtr<AssistantSidePanelView> owner_;
};

void AssistantSidePanelView::StartWatchingKeys() {
  key_handler_ = std::make_unique<KeyHandler>(weak_factory_.GetWeakPtr());
  GetWidget()->GetNativeWindow()->AddPreTargetHandler(key_handler_.get());
}
#endif

AssistantSidePanelView::AssistantSidePanelView(
    base::WeakPtr<BrowserWindowInterface> browser)
    : profile_(browser ? browser->GetProfile() : nullptr),
      browser_(std::move(browser)) {
  SetFocusBehavior(FocusBehavior::ALWAYS);
  SetLayoutManager(std::make_unique<views::FillLayout>());
  // SidePanel already supplies the outer gutters. Only add the narrow gap
  // between the page and assistant cards, without insetting their top/bottom.
  SetBorder(views::CreateEmptyBorder(gfx::Insets::TLBR(0, 4, 0, 0)));
  // Match the page's ShadowOverlayView elevation and theme colors. Keep the
  // non-interactive shadow behind the card, outside its rounded content clip.
  card_shadow_ = AddChildView(std::make_unique<ShadowFrameView>(
      4, ShadowFrameView::ShadowAlpha{.light_key = 0.10,
                                    .light_ambient = 0.17,
                                    .dark_key = 0.20,
                                    .dark_ambient = 0.40}));
  card_shadow_->SetShadowCornerRadius(10);
  auto* card = AddChildView(std::make_unique<views::View>());
  card->SetBackground(views::CreateRoundedRectBackground(
      ui::kColorDialogBackground, 10));
  card->SetPaintToLayer();
  card->layer()->SetFillsBoundsOpaquely(false);
  card->layer()->SetRoundedCornerRadius(gfx::RoundedCornersF(10));
  card->layer()->SetIsFastRoundedCorner(true);
  card->layer()->SetMasksToBounds(true);
  auto* root_layout = card->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kVertical));
  auto* header = card->AddChildView(std::make_unique<views::View>());
  auto* header_layout = header->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kHorizontal, gfx::Insets::VH(8, 16), 8));
  header_layout->set_cross_axis_alignment(views::BoxLayout::CrossAxisAlignment::kCenter);
  auto* logo = header->AddChildView(std::make_unique<views::ImageView>(
      ui::ImageModel::FromImageSkia(*ui::ResourceBundle::GetSharedInstance()
                                       .GetImageSkiaNamed(IDR_PRODUCT_LOGO_32))));
  logo->SetImageSize(gfx::Size(24, 24));
  auto* title = header->AddChildView(std::make_unique<views::Label>(
      PanelText(u"AI 助手", u"AI Assistant", u"AI 助手")));
  title->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  header_layout->SetFlexForView(title, 1);
  // 即使服务未连通也能从原生栏进入配置。只打开固定的模型设置地址。
  header->AddChildView(std::make_unique<views::MdTextButton>(
      base::BindRepeating(
          [](base::WeakPtr<BrowserWindowInterface> window) {
            if (!window || !IsAssistantProfileSupported(window->GetProfile())) {
              return;
            }
            auto params = content::OpenURLParams::CreateBrowserInitiated(
                GURL("chrome://settings/aegisAi#api-key"),
                WindowOpenDisposition::kNewForegroundTab,
                ui::PAGE_TRANSITION_LINK, content::Referrer(),
                /*started_from_context_menu=*/false);
            params.user_gesture = true;
            window->OpenURL(params, {});
          },
          browser_),
      PanelText(u"模型设置", u"Model settings", u"模型設定")));
  auto close = views::CreateVectorImageButtonWithNativeTheme(
      base::BindRepeating([](base::WeakPtr<BrowserWindowInterface> browser) {
        if (browser) {
          if (auto* panel = SidePanelUI::From(browser.get())) panel->Close();
        }
      }, browser_), views::kCloseIcon, 18);
  close->SetTooltipText(
      PanelText(u"关闭助手", u"Close assistant", u"關閉助手"));
  close->SetPreferredSize(gfx::Size(32, 32));
  header->AddChildView(std::move(close));
  auto* content = card->AddChildView(std::make_unique<views::View>());
  content->SetLayoutManager(std::make_unique<views::FillLayout>());
  root_layout->SetFlexForView(content, 1);
  auto* loading_scroll = content->AddChildView(std::make_unique<views::ScrollView>());
  loading_scroll->SetHorizontalScrollBarMode(views::ScrollView::ScrollBarMode::kDisabled);
  // The bounded layout sizes ordinary contents and wraps labels to the viewport
  // on Windows, including when compositor scrolling layers are disabled.
  loading_scroll->ClipHeightTo(0, std::numeric_limits<int>::max());
  loading_view_ = loading_scroll;
  auto* loading_content = loading_scroll->SetContents(std::make_unique<views::View>());
  auto* layout = loading_content->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kVertical, gfx::Insets::TLBR(48, 24, 24, 24), 13));
  layout->set_main_axis_alignment(views::BoxLayout::MainAxisAlignment::kStart);
  layout->set_cross_axis_alignment(views::BoxLayout::CrossAxisAlignment::kStart);
  loading_mark_ = loading_content->AddChildView(std::make_unique<views::Throbber>(24));
  status_ = loading_content->AddChildView(std::make_unique<views::Label>(
      PanelText(u"正在启动助手服务…", u"Starting the assistant…",
                u"正在啟動助手服務…")));
  status_->SetMultiLine(true);
  retry_ = loading_content->AddChildView(std::make_unique<views::MdTextButton>(
      base::BindRepeating(&AssistantSidePanelView::Start,
                          weak_factory_.GetWeakPtr()),
      PanelText(u"重试", u"Retry", u"重試")));
  retry_->SetVisible(false);
  web_view_ = content->AddChildView(std::make_unique<views::WebView>());
  web_contents_attached_callback_ = web_view_->AddWebContentsAttachedCallback(
      base::BindRepeating([](views::WebView* view) {
        view->holder()->SetNativeViewCornerRadii(
            gfx::RoundedCornersF(0, 0, 10, 10));
      }));
  web_view_->SetID(SidePanelWebUIView::kSidePanelWebViewId);
  web_view_->SetVisible(false);
  // The native status/error surface is immediately usable. It never waits for
  // a renderer postMessage or a WebUI ShowUI call to reveal the sidebar.
  SidePanelUtil::GetSidePanelContentProxy(this)->SetAvailable(true);
  if (!IsAssistantMode() || !IsAssistantProfileSupported(profile_)) {
    profile_ = nullptr;
    ShowError(
        PanelText(u"当前浏览器环境不支持助手。",
                  u"The assistant is unavailable in this browser profile.",
                  u"目前的瀏覽器環境不支援助手。"));
    return;
  }
  profile_observation_.Observe(profile_);
  if (auto* runtime = AssistantRuntime::Get(profile_)) {
    view_id_ = runtime->NewViewId();
    Record(StartupStage::kNativeViewCreated);
  }
  Start();
}

AssistantSidePanelView::~AssistantSidePanelView() {
  StopWatchingKeys();
  weak_factory_.InvalidateWeakPtrs();
  profile_observation_.Reset();
  DestroyPage();
}

void AssistantSidePanelView::Start() {
  if (!profile_ || loading_) return;
  ++generation_;
  DestroyPage();
  loading_ = true;
  loading_view_->SetVisible(true);
  loading_mark_->SetVisible(true);
  loading_mark_->Start();
  status_->SetText(PanelText(u"正在启动助手服务…", u"Starting the assistant…",
                             u"正在啟動助手服務…"));
  status_->SetVisible(true);
  retry_->SetVisible(false);
  auto* runtime = AssistantRuntime::Get(profile_);
  if (!runtime) {
    ShowError(
        PanelText(u"当前浏览器环境不支持助手。",
                  u"The assistant is unavailable in this browser profile.",
                  u"目前的瀏覽器環境不支援助手。"));
    return;
  }
  runtime_ = runtime->GetWeakPtr();
  surface_id_ = base::Uuid::GenerateRandomV4().AsLowercaseString();
  startup_timer_.Start(FROM_HERE, AssistantRuntime::SurfaceBootstrapTimeout(),
      base::BindOnce(&AssistantSidePanelView::OnStartupTimeout,
                     weak_factory_.GetWeakPtr(), generation_));
  Record(StartupStage::kBootstrapRequest);
  auto current = base::BindRepeating(
      [](base::WeakPtr<AssistantSidePanelView> view, uint64_t generation) {
        return view && view->profile_ && view->generation_ == generation &&
               view->loading_;
      }, weak_factory_.GetWeakPtr(), generation_);
  runtime->GetSurfaceBootstrap(surface_id_, browser_, std::move(current),
      base::BindOnce(&AssistantSidePanelView::OnBootstrap,
                    weak_factory_.GetWeakPtr(), generation_));
}

void AssistantSidePanelView::OnBootstrap(uint64_t generation,
                                         std::string url,
                                         std::string error) {
  if (!profile_ || generation != generation_ || !loading_) return;
  Record(StartupStage::kBootstrapReply);
  auto* runtime = runtime_.get();
  const GURL bootstrap(url);
  if (!error.empty()) {
    ShowError(base::UTF8ToUTF16(error));
    return;
  }
  if (!runtime || !IsBootstrapURL(bootstrap, runtime->ready_origin())) {
    ShowError(
        PanelText(u"助手连接身份无效，请重试。",
                  u"The assistant connection could not be verified. Try again.",
                  u"無法驗證助手連線，請重試。"));
    return;
  }
  service_current_ = runtime->GetCurrentServiceGuard();
  const std::string instance = runtime->service_instance_id();
  if (!service_current_ || !service_current_.Run() || instance.empty()) {
    ShowError(PanelText(u"助手服务已失效，请重试。",
                        u"The assistant connection expired. Try again.",
                        u"助手服務已失效，請重試。"));
    return;
  }
  page_url_ = bootstrap.GetWithoutRef();
  // Reopening this service instance reuses its in-memory storage, without
  // sharing the ordinary Profile partition or granting a guest/PWC capability.
  const auto partition = content::StoragePartitionConfig::Create(
      profile_, "aegisassistant", instance, /*in_memory=*/true);
  content::WebContents::CreateParams params(
      profile_, content::SiteInstance::CreateForFixedStoragePartition(
                    profile_, page_url_, partition));
  const auto sandbox = network::ParseWebSandboxPolicy(
      "allow-scripts allow-same-origin allow-downloads", network::mojom::WebSandboxFlags::kNone);
  if (!sandbox.error_message.empty()) {
    ShowError(
        PanelText(u"助手页面限制未能初始化，请重试。",
                  u"Could not apply assistant page restrictions. Try again.",
                  u"無法初始化助手頁面限制，請重試。"));
    return;
  }
  params.starting_sandbox_flags = sandbox.flags;
  params.initially_hidden = true;
  contents_ = content::WebContents::Create(params);
  if (!contents_ || !AttachAssistantPagePolicy(
          contents_.get(), bootstrap, service_current_)) {
    ShowError(
        PanelText(u"助手页面策略未能初始化，请重试。",
                  u"Could not apply the assistant page policy. Try again.",
                  u"無法初始化助手頁面原則，請重試。"));
    return;
  }
  Observe(contents_.get());
  contents_->SetDelegate(this);
  web_view_->SetWebContents(contents_.get());
  // Ordinary WebContents may not have a live main frame yet. Do not require a
  // live renderer merely to boost loading priority; show the page on commit.
  SyncPageVisibility();
  status_->SetText(
      PanelText(u"正在打开聊天页面…", u"Opening chat…", u"正在開啟聊天頁面…"));
  startup_timer_.Start(FROM_HERE, base::Seconds(15),
      base::BindOnce(&AssistantSidePanelView::OnStartupTimeout,
                     weak_factory_.GetWeakPtr(), generation_));
  health_timer_.Start(FROM_HERE, base::Seconds(1),
      base::BindRepeating(&AssistantSidePanelView::CheckService,
                          weak_factory_.GetWeakPtr()));
  content::NavigationController::LoadURLParams load(bootstrap);
  load.transition_type = ui::PAGE_TRANSITION_AUTO_TOPLEVEL;
  // This is a browser-owned main-frame navigation, with no renderer initiator.
  // The normal Chromium LNA checks and the attached application policy remain.
  contents_->GetController().LoadURLWithParams(load);
}

void AssistantSidePanelView::OnStartupTimeout(uint64_t generation) {
  if (generation == generation_ && loading_)
    ShowError(PanelText(u"助手页面启动超时，请重试。",
                        u"The assistant page took too long to open. Try again.",
                        u"助手頁面啟動逾時，請重試。"));
}

void AssistantSidePanelView::ShowError(const std::u16string& message) {
  loading_view_->SetVisible(true);
  loading_mark_->Stop();
  loading_mark_->SetVisible(false);
  ++generation_;
  reload_navigation_.reset();
  loading_ = false;
  startup_timer_.Stop();
  health_timer_.Stop();
  web_view_->SetVisible(false);
  SyncPageVisibility();
  status_->SetText(message);
  status_->SetVisible(true);
  retry_->SetVisible(profile_ != nullptr);
  Record(StartupStage::kStartupFailed);
  // Observer notifications can run on WebContents' own navigation stack.
  // Hide immediately, but destroy only after that stack has unwound.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
      base::BindOnce(&AssistantSidePanelView::ClearFailedPage,
                     weak_factory_.GetWeakPtr(), generation_));
}

void AssistantSidePanelView::ClearFailedPage(uint64_t generation) {
  if (generation == generation_ && !loading_) DestroyPage();
}

void AssistantSidePanelView::DestroyPage() {
  reload_navigation_.reset();
  if (runtime_ && !surface_id_.empty()) runtime_->CloseSurface(surface_id_);
  surface_id_.clear();
  startup_timer_.Stop();
  health_timer_.Stop();
  Observe(nullptr);
  if (contents_) contents_->SetDelegate(nullptr);
  if (web_view_) web_view_->SetWebContents(nullptr);
  contents_.reset();
  page_url_ = GURL();
  service_current_.Reset();
}

void AssistantSidePanelView::CheckService() {
  // This bounded liveness check is not per-request authentication of HTTP.
  if (!service_current_ || !service_current_.Run()) {
    Record(StartupStage::kNativeServiceLost);
    ShowError(PanelText(u"助手服务已退出，请重试。",
                        u"The assistant service stopped. Try again.",
                        u"助手服務已結束，請重試。"));
  }
}

void AssistantSidePanelView::Record(StartupStage stage,
                                    int32_t net_error,
                                    int32_t http_status) {
  if (!profile_) return;
  if (auto* runtime = AssistantRuntime::Get(profile_)) {
    runtime->RecordStartup(stage, view_id_, StartupScript::kUnknown, 0,
                           net_error, http_status);
  }
}

void AssistantSidePanelView::SyncPageVisibility() {
  const bool visible = IsDrawn() && web_view_->GetVisible();
  auto runtime = runtime_; const std::string surface = surface_id_;
  if (contents_) contents_->UpdateWebContentsVisibility(
      visible ? content::Visibility::VISIBLE : content::Visibility::HIDDEN);
  if (runtime) runtime->SetSurfaceVisible(surface, visible);
}

void AssistantSidePanelView::AddedToWidget() {
  views::View::AddedToWidget();
  card_shadow_->SetShadowVisible(true);
  if (GetWidget() && !key_widget_.IsObserving()) {
    key_widget_.Observe(GetWidget());
    StartWatchingKeys();
  }
  SyncPageVisibility();
}
void AssistantSidePanelView::RemovedFromWidget() {
  card_shadow_->SetShadowVisible(false);
  StopWatchingKeys();
  views::View::RemovedFromWidget();
}
void AssistantSidePanelView::StopWatchingKeys() {
  if (key_widget_.IsObserving()) {
#if !BUILDFLAG(IS_MAC)
    if (auto* window = key_widget_.GetSource()->GetNativeWindow())
      window->RemovePreTargetHandler(key_handler_.get());
#endif
    key_widget_.Reset();
  }
  key_handler_.reset();
  escape_pressed_ = false;
}
void AssistantSidePanelView::OnWidgetDestroying(views::Widget*) { StopWatchingKeys(); }
void AssistantSidePanelView::OnWidgetActivationChanged(views::Widget*, bool active) {
  if (!active) escape_pressed_ = false;
}
void AssistantSidePanelView::HandleEscape(ui::KeyEvent* event) {
  if (event->key_code() != ui::VKEY_ESCAPE) return;
  if (escape_pressed_) {
    if (event->type() == ui::EventType::kKeyReleased) escape_pressed_ = false;
    event->SetHandled(); event->StopPropagation(); return;
  }
  if (event->type() != ui::EventType::kKeyPressed || event->is_repeat() ||
      event->IsShiftDown() || event->IsControlDown() || event->IsAltDown() || event->IsCommandDown() ||
      !IsDrawn() || !runtime_ || !browser_) return;
  // A live CU owner seals its physical gate first. An ended receipt can only
  // hint to Host; ordinary/default Escape handling remains untouched then.
  auto owner = weak_factory_.GetWeakPtr();
  const bool interrupted = runtime_->InterruptActions(*browser_);
  if (!owner) return;
  if (interrupted) {
    escape_pressed_ = true;
    event->SetHandled(); event->StopPropagation();
  }
}

void AssistantSidePanelView::ViewHierarchyChanged(
    const views::ViewHierarchyChangedDetails& details) {
  views::View::ViewHierarchyChanged(details);
  if (details.child != this || !contents_) return;
  if (details.is_add) {
    SyncPageVisibility();
  } else {
    auto runtime = runtime_; const std::string surface = surface_id_;
    contents_->UpdateWebContentsVisibility(content::Visibility::HIDDEN);
    if (runtime) runtime->SetSurfaceVisible(surface, false);
  }
}

void AssistantSidePanelView::VisibilityChanged(views::View* starting_from,
                                               bool is_visible) {
  views::View::VisibilityChanged(starting_from, is_visible);
  SyncPageVisibility();
}

void AssistantSidePanelView::OnProfileWillBeDestroyed(Profile* profile) {
  if (profile != profile_) return;
  ++generation_;
  loading_ = false;
  profile_ = nullptr;
  profile_observation_.Reset();
  DestroyPage();
  web_view_->SetBrowserContext(nullptr);
  status_->SetText(PanelText(u"浏览器个人资料已关闭。",
                             u"The browser profile has closed.",
                             u"瀏覽器個人資料已關閉。"));
  loading_view_->SetVisible(true);
  loading_mark_->Stop();
  loading_mark_->SetVisible(false);
  status_->SetVisible(true);
  retry_->SetVisible(false);
  web_view_->SetVisible(false);
}

void AssistantSidePanelView::DidStartNavigation(
    content::NavigationHandle* navigation) {
  if (!navigation->IsInPrimaryMainFrame() || navigation->IsSameDocument()) return;
  Record(StartupStage::kNativeNavigationStarted);
  if (!contents_ || navigation->GetWebContents() != contents_.get() ||
      navigation->GetReloadType() == content::ReloadType::NONE ||
      navigation->GetURL().GetWithoutRef() != page_url_ ||
      !service_current_ || !service_current_.Run() ||
      (surface_id_.empty() && !reload_navigation_)) return;
  ++generation_;
  reload_navigation_ = navigation->GetNavigationId();
  loading_ = true;
  web_view_->SetVisible(false);
  SyncPageVisibility();
  // Revoke the old page's input authority before waiting for network/commit.
  // The per-window runner and its stop-ACK gate remain owned by the Runtime.
  if (runtime_ && !surface_id_.empty()) runtime_->CloseSurface(surface_id_);
  surface_id_.clear();
  loading_view_->SetVisible(true);
  loading_mark_->SetVisible(true);
  loading_mark_->Start();
  status_->SetText(PanelText(
      u"正在恢复助手连接，聊天记录会保留…",
      u"Reconnecting to the assistant. Your chat history will be kept…",
      u"正在恢復助手連線，聊天記錄會保留…"));
  status_->SetVisible(true);
  retry_->SetVisible(false);
  startup_timer_.Start(FROM_HERE, base::Seconds(15),
      base::BindOnce(&AssistantSidePanelView::OnStartupTimeout,
                     weak_factory_.GetWeakPtr(), generation_));
}

void AssistantSidePanelView::RestartAfterReload(uint64_t generation) {
  if (generation != generation_ || !profile_ || !reload_navigation_) return;
  if (!service_current_ || !service_current_.Run()) {
    ShowError(PanelText(u"助手服务已退出，请重试。",
                        u"The assistant service stopped. Try again.",
                        u"助手服務已結束，請重試。"));
    return;
  }
  loading_ = false;
  // Start destroys the old contents off its navigation notification stack and
  // obtains a fresh bootstrap. Never restore a token in JS or replay a prompt.
  Start();
}

void AssistantSidePanelView::DidFinishNavigation(
    content::NavigationHandle* navigation) {
  if (!navigation->IsInPrimaryMainFrame() || navigation->IsSameDocument()) return;
  if (reload_navigation_ &&
      navigation->GetNavigationId() != *reload_navigation_) return;
  const auto* headers = navigation->GetResponseHeaders();
  const int32_t status = headers ? headers->response_code() : 0;
  const int32_t error = static_cast<int32_t>(navigation->GetNetErrorCode());
  if (!navigation->HasCommitted() || navigation->IsErrorPage()) {
    Record(navigation->HasCommitted() ? StartupStage::kNativeNavigationError
                                     : StartupStage::kNativeNavigationFailed,
            error, status);
    ShowError(PanelText(u"聊天页面未能打开，请重试。",
                        u"Could not open chat. Try again.",
                        u"無法開啟聊天頁面，請重試。"));
    return;
  }
  auto* frame = navigation->GetRenderFrameHost();
  if (!contents_ || !frame || frame != contents_->GetPrimaryMainFrame() ||
      !service_current_ || !service_current_.Run() ||
      frame->GetLastCommittedURL().GetWithoutRef() != page_url_ ||
      frame->GetLastCommittedOrigin() != url::Origin::Create(page_url_)) {
    Record(StartupStage::kNativeNavigationFailed, error, status);
    ShowError(PanelText(u"助手页面身份已变化，请重试。",
                        u"The assistant page identity changed. Try again.",
                        u"助手頁面身分已變更，請重試。"));
    return;
  }
  Record(StartupStage::kNativeNavigationCommitted, error, status);
  if (reload_navigation_) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
        base::BindOnce(&AssistantSidePanelView::RestartAfterReload,
                       weak_factory_.GetWeakPtr(), generation_));
    return;
  }
  // Commit confirms identity, not that HTML/CSS/deferred scripts can paint
  // the page's own loading state. Keep native status until DOMContentLoaded.
}

void AssistantSidePanelView::DOMContentLoaded(content::RenderFrameHost* frame) {
  if (!loading_ || reload_navigation_ || !contents_ ||
      frame != contents_->GetPrimaryMainFrame() || !service_current_ ||
      !service_current_.Run() ||
      frame->GetLastCommittedURL().GetWithoutRef() != page_url_ ||
      frame->GetLastCommittedOrigin() != url::Origin::Create(page_url_)) return;
  loading_ = false;
  startup_timer_.Stop();
  status_->SetVisible(false);
  retry_->SetVisible(false);
  loading_view_->SetVisible(false);
  loading_mark_->Stop();
  web_view_->SetVisible(true);
  SyncPageVisibility();
  if (IsDrawn()) web_view_->RequestFocus();
}

void AssistantSidePanelView::DidFinishLoad(content::RenderFrameHost* frame,
                                          const GURL&) {
  if (contents_ && frame == contents_->GetPrimaryMainFrame() &&
      service_current_ && service_current_.Run())
    Record(StartupStage::kNativeDocumentLoaded);
}

void AssistantSidePanelView::PrimaryMainFrameRenderProcessGone(
    base::TerminationStatus) {
  ShowError(PanelText(u"聊天页面已退出，请重试。",
                      u"The chat page closed. Try again.",
                      u"聊天頁面已關閉，請重試。"));
}

void AssistantSidePanelView::OnDidAddMessageToConsole(
    content::RenderFrameHost* source_frame,
    blink::mojom::ConsoleMessageLevel level,
    const std::u16string& message,
    int32_t line,
    const std::u16string& source_id,
    const std::optional<std::u16string>&) {
  if (!profile_ || !contents_ || console_count_ >= 32 || !source_frame ||
      source_frame != contents_->GetPrimaryMainFrame() ||
      !source_frame->IsActive() || source_frame->IsErrorDocument() ||
      source_frame->GetLastCommittedOrigin() != url::Origin::Create(page_url_) ||
      !service_current_ || !service_current_.Run()) return;
  const auto category = ConsoleCategory(message, level);
  if (!category) return;
  ++console_count_;
  // Persist only a fixed category and a known script label. The source URL,
  // console message/stack, capability and user/model text are never written.
  if (auto* runtime = AssistantRuntime::Get(profile_)) {
    runtime->RecordStartup(*category, view_id_,
        ConsoleScript(GURL(base::UTF16ToUTF8(source_id)), page_url_), line);
  }
}

content::WebContents* AssistantSidePanelView::OpenURLFromTab(
    content::WebContents* source, const content::OpenURLParams& params,
    base::OnceCallback<void(content::NavigationHandle&)> callback) {
  // Chromium's context menu calls WebContents::OpenURL directly, bypassing
  // the product's authenticated left-click bridge. Rebuild the navigation
  // without forwarding the carrier's origin,
  // referrer, opener, POST body or bootstrap capability to a normal tab.
  if (!contents_ || source != contents_.get() || !browser_ ||
      browser_->IsDeleteScheduled() || browser_->GetProfile() != profile_ ||
      !profile_ || !profile_->IsRegularProfile() || !service_current_ ||
      !service_current_.Run() || params.is_renderer_initiated ||
      !params.started_from_context_menu || !params.url.is_valid() ||
      !params.url.SchemeIsHTTPOrHTTPS() || params.url.has_username() ||
      params.url.has_password() || params.url.spec().size() > 4096 ||
      contents_->GetLastCommittedURL().GetWithoutRef() != page_url_ ||
      !contents_->GetPrimaryMainFrame()->IsActive()) return nullptr;
  switch (params.disposition) {
    case WindowOpenDisposition::kNewForegroundTab:
    case WindowOpenDisposition::kNewBackgroundTab:
    case WindowOpenDisposition::kNewWindow:
    case WindowOpenDisposition::kOffTheRecord:
      break;
    default:
      return nullptr;
  }
  auto clean = content::OpenURLParams::CreateBrowserInitiated(
      params.url, params.disposition, ui::PAGE_TRANSITION_LINK,
      content::Referrer(), /*started_from_context_menu=*/true);
  clean.user_gesture = true;
  return browser_->OpenURL(clean, std::move(callback));
}

content::WebContents* AssistantSidePanelView::AddNewContents(
    content::WebContents*, std::unique_ptr<content::WebContents>, const GURL&,
    WindowOpenDisposition, const blink::mojom::WindowFeatures&, bool,
    bool* was_blocked) {
  if (was_blocked) *was_blocked = true;
  return nullptr;
}

void AssistantSidePanelView::CanDownload(
    const GURL& url, const std::string& method,
    base::OnceCallback<void(bool)> callback) {
  auto* frame = contents_ ? contents_->GetPrimaryMainFrame() : nullptr;
  // The trusted application creates export Blobs. This does not grant remote
  // page, file:, data:, or ordinary HTTP downloads/navigation to the assistant.
  std::move(callback).Run(frame && frame->IsActive() && service_current_ &&
      service_current_.Run() && method == "GET" && url.SchemeIsBlob() &&
      frame->GetLastCommittedURL().GetWithoutRef() == page_url_ &&
      frame->GetLastCommittedOrigin() == url::Origin::Create(page_url_) &&
      url::Origin::Create(url) == url::Origin::Create(page_url_));
}

bool AssistantSidePanelView::CanEnterFullscreenModeForTab(
    content::RenderFrameHost*) {
  return false;
}

void AssistantSidePanelView::RunFileChooser(
    content::RenderFrameHost* frame,
    scoped_refptr<content::FileSelectListener> listener,
    const blink::mojom::FileChooserParams& params) {
  if (!contents_ || !frame || frame != contents_->GetPrimaryMainFrame() ||
      !frame->IsActive() || !service_current_ || !service_current_.Run() ||
      frame->GetLastCommittedURL().GetWithoutRef() != page_url_ ||
      frame->GetLastCommittedOrigin() != url::Origin::Create(page_url_)) {
    listener->FileSelectionCanceled();
    return;
  }
  FileSelectHelper::RunFileChooser(frame, std::move(listener), params);
}

bool AssistantSidePanelView::HandleKeyboardEvent(
    content::WebContents*, const input::NativeWebKeyboardEvent& event) {
  return GetWidget() && keyboard_handler_.HandleKeyboardEvent(event, GetFocusManager());
}

BEGIN_METADATA(AssistantSidePanelView)
END_METADATA

}  // namespace aegis::assistant
