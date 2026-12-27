// 跟踪一次浏览器账号登录，不改变整个 Profile 的密码管理器设置。
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"

#include <algorithm>
#include <cstdint>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/strings/string_split.h"
#include "build/build_config.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_session.h"
#include "chrome/common/aegis/link_account.h"
#include "chrome/common/aegis/link_vault_buildflags.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "net/base/url_util.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/origin.h"

namespace {
using aegis::link::BrowserLoginState;

// 专用页面仅提供账号登录；是否来自原生操作仍由当前标签的 LoginReturn 状态判定。
constexpr char kLoginPath[] = "/login/browser";
// 专用片段不携带凭据，只告知门户本次提交必须使用浏览器提供的受限通道。
#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
constexpr char kEntry[] = "/login/browser#aegis-sync";
#else
constexpr char kEntry[] = "/login/browser#aegis-native";
#endif
constexpr char kRegisterPath[] = "/login/browser/register";
GURL Portal() {
  return GURL(AEGIS_LINK_PORTAL_ORIGIN);
}

bool IsPortalForm(const GURL& url) {
  return url::Origin::Create(Portal()).IsSameOriginWith(url) &&
         (url.path() == kLoginPath || url.path() == kRegisterPath);
}

// 本机开发端口可能被其他站点占用，导致登录入口被路由器自动改回首页。
// 只处理固定入口的自动跳转，用户主动访问首页、返回历史或离站时应释放标签。
bool RedirectedToPortalHome(content::NavigationHandle& nav) {
  if (nav.IsHistory() || nav.GetURL().GetWithoutRef() != Portal()) {
    return false;
  }
  const auto& chain = nav.GetRedirectChain();
  if (nav.WasServerRedirect() && !chain.empty() && IsPortalForm(chain.front())) {
    return true;
  }
  return nav.IsRendererInitiated() && !nav.HasUserGesture() &&
         IsPortalForm(nav.GetPreviousPrimaryMainFrameURL());
}

// 授权地址由门户表单发起。仅记住其声明的本门户回调路径，不保存授权码、state 或第三方地址。
std::string SocialCallbackPath(const GURL& authorization) {
  std::string redirect;
  if (!authorization.SchemeIs("https") ||
      url::Origin::Create(Portal()).IsSameOriginWith(authorization) ||
      !net::GetValueForKeyInQuery(authorization, "redirect_uri", &redirect)) {
    return {};
  }
  const GURL callback(redirect);
  if (!url::Origin::Create(Portal()).IsSameOriginWith(callback) ||
      callback.has_query() || callback.has_ref() || callback.has_username() ||
      callback.has_password()) {
    return {};
  }
  const auto parts = base::SplitStringPiece(
      callback.path(), "/", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL);
  if (parts.size() != 6 || parts[1] != "api" || parts[2] != "user" ||
      parts[3] != "social" || parts[4].empty() || parts[5] != "callback") {
    return {};
  }
  return std::string(callback.path());
}

// 只有从原生登录按钮开始的本次标签页导航可以返回账号页。普通网页不能发起特权导航。
class LoginReturn : public content::WebContentsObserver,
                    public content::WebContentsUserData<LoginReturn> {
 public:
  void Begin() {
    if (state_ == BrowserLoginState::kInProgress) {
      return;
    }
    request_.reset();
    social_callback_path_.clear();
    at_social_landing_ = false;
    completed_ = false;
    submitted_here_ = false;
    // 重试只替换登录标签或首启窗口中的错误页。
    content::NavigationController::LoadURLParams login(Portal().Resolve(kEntry));
    login.should_replace_current_entry = state_ == BrowserLoginState::kRecovery;
    state_ = BrowserLoginState::kInProgress;
    login.transition_type = ui::PAGE_TRANSITION_AUTO_BOOKMARK;
    // 导航检查可能早于 LoadURLWithParams 返回。与 Android 一样，先在本标签等待
    // 主框架起始事件，再绑定具体导航。等待标记本身不能授权任何请求。
    entry_navigation_id_ = kAwaitingEntry;
    if (!web_contents()->GetController().LoadURLWithParams(login)) {
      entry_navigation_id_ = 0;
      state_ = BrowserLoginState::kInactive;
    }
  }
  BrowserLoginState state() const { return state_; }
  bool IsEntry(int64_t id) const {
    return state_ == BrowserLoginState::kInProgress && id > 0 &&
           id == entry_navigation_id_;
  }
  // 离开回执就撤销本次核验，迟到的响应不能覆盖新的页面或登录。
  void DidStartNavigation(content::NavigationHandle* nav) override {
    if (!nav->IsInPrimaryMainFrame()) {
      return;
    }
    if (entry_navigation_id_ == kAwaitingEntry) {
      entry_navigation_id_ = nav->GetNavigationId();
    }
    request_.reset();
  }
  void DidFinishNavigation(content::NavigationHandle* nav) override {
    if (!nav->IsInPrimaryMainFrame()) {
      return;
    }
    // 初次请求被取消时仍停在原页。只释放这次入口，表单内取消的其他导航不影响复用。
    if (nav->GetNavigationId() == entry_navigation_id_) {
      entry_navigation_id_ = 0;
      if (!nav->HasCommitted()) {
        state_ = BrowserLoginState::kInactive;
      }
    }
    if (!nav->HasCommitted()) {
      return;
    }
    const auto& url = nav->GetURL();
    // 回执出现后密码管理器可能才收到表单提交结果，保留本窗口的凭据标记
    // 直到离开认证流程。普通网页登录仍由密码管理器处理。
    const bool login_page =
        url::Origin::Create(url) == url::Origin::Create(Portal()) &&
        (url.path() == kLoginPath || url.path().starts_with("/login/browser/"));
    if (state_ == BrowserLoginState::kRecovery &&
        url != GURL(aegis::link::kLoginRecoveryPage) &&
        url != GURL(aegis::link::kLoginUnavailablePage)) {
      state_ = BrowserLoginState::kInactive;
      completed_ = false;
    }
    if (state_ == BrowserLoginState::kInProgress) {
      if (nav->IsErrorPage() ||
          !ContinueLogin(*nav, login_page || url == Portal().Resolve("/account"))) {
        state_ = BrowserLoginState::kInactive;
        social_callback_path_.clear();
        if ((nav->IsErrorPage() && login_page) || RedirectedToPortalHome(*nav)) {
          // 入口失败与成功回执核验失败不同，不能据此提交凭据或完成登录。
          submitted_here_ = false;
          ShowRecovery(aegis::link::kLoginUnavailablePage);
          return;
        }
      } else if (IsPortalForm(url)) {
        submitted_here_ = true;
      }
    }
    if (!login_page && url != Portal().Resolve("/account") &&
        url.GetWithoutRef() != GURL(aegis::link::kPage) &&
        url.GetWithoutRef() != GURL(aegis::link::kSettingsPage)) {
      submitted_here_ = false;
      completed_ = false;
    }
    if (state_ != BrowserLoginState::kInProgress) {
      return;
    }
    // 新门户只改变成功回执的片段。旧门户仍可返回固定账号地址。
    // 地址不携带身份，手动打开同一地址的标签没有正在进行的原生登录。
    if (url != Portal().Resolve("/login/browser/success#aegis-complete") &&
        url != Portal().Resolve("/login/browser/registered#aegis-complete") &&
        url != Portal().Resolve("/account")) {
      return;
    }
    Verify(url);
  }

  bool Matches(const GURL& form) const {
    // 登录与注册共用门户表单，只有原生发起且同源的这两个凭据表单由客户端管理。
    return submitted_here_ && IsPortalForm(form);
  }

  bool TakeCompletion() { return std::exchange(completed_, false); }

 private:
  // 只替换本次失败的导航，保留登录标签的归属供用户重试。
  void ShowRecovery(const char* page) {
    state_ = BrowserLoginState::kRecovery;
    content::NavigationController::LoadURLParams recovery{GURL(page)};
    recovery.should_replace_current_entry = true;
    recovery.transition_type = ui::PAGE_TRANSITION_AUTO_BOOKMARK;
    web_contents()->GetController().LoadURLWithParams(recovery);
  }

  // 普通登录留在门户内。OAuth 可经多个 HTTPS 页面，只有经过原回调的服务端
  // 重定向才能接回本次登录；返回后仍须等待专用回执并独立核验 Profile 会话。
  bool ContinueLogin(content::NavigationHandle& nav, bool portal_login_page) {
    const auto origin = url::Origin::Create(Portal());
    const auto& chain = nav.GetRedirectChain();
    const auto& url = nav.GetURL();
    // 门户路由器启动时会在已核实的回调落地页原址执行 replaceState，再切换到
    // 专用回执。仅保留同文档、同 URL 的初始化；离开该页即用掉这次许可。
    if (std::exchange(at_social_landing_, false) && nav.IsSameDocument() &&
        nav.IsRendererInitiated() && !nav.IsHistory() &&
        url == nav.GetPreviousPrimaryMainFrameURL()) {
      at_social_landing_ = true;
      return true;
    }
    if (social_callback_path_.empty() && !chain.empty() &&
        nav.GetInitiatorOrigin() == origin &&
        IsPortalForm(nav.GetPreviousPrimaryMainFrameURL())) {
      social_callback_path_ = SocialCallbackPath(chain.front());
    }
    if (social_callback_path_.empty()) {
      return portal_login_page;
    }
    // 用户后退至登录表单可以重试；从地址栏离开或直接打开回执会结束本次授权。
    if (nav.IsHistory() && IsPortalForm(url)) {
      social_callback_path_.clear();
      return true;
    }
    if (!nav.IsRendererInitiated() || nav.IsHistory()) {
      return false;
    }
    if (!origin.IsSameOriginWith(url)) {
      return url.SchemeIs("https");
    }
    const bool callback_return =
        nav.WasServerRedirect() &&
        (url.path() == "/login/success" || url.path() == "/login/social" ||
         url.path() == "/login") &&
        std::ranges::any_of(chain, [&](const GURL& hop) {
          return origin.IsSameOriginWith(hop) &&
                 hop.path() == social_callback_path_;
        });
    social_callback_path_.clear();
    at_social_landing_ = callback_return;
    return callback_return;
  }

  // 请求跟随本标签销毁。网络回调异步执行，核验期间保持当前成功画面，
  // 无需加载 chrome:// 账号文档或把 CSRF 交给网页。
  void Verify(const GURL& receipt) {
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("aegis_native_login", R"(
        semantics { sender: "Aegis Browser Account" description: "Verify the portal session."
          trigger: "Completion of native sign-in." data: "Session cookie."
          destination: OTHER destination_other: "Configured Aegis Link portal" }
        policy { cookies_allowed: YES cookies_store: "Regular profile"
          setting: "Optional sign-in." policy_exception_justification: "Account feature" })");
    request_ = network::SimpleURLLoader::Create(
        aegis::link::PortalRequest("/api/v1/auth/session"), annotation);
    request_->SetTimeoutDuration(base::Seconds(15));
    request_->DownloadToString(
        web_contents()
            ->GetBrowserContext()
            ->GetDefaultStoragePartition()
            ->GetURLLoaderFactoryForBrowserProcess()
            .get(),
        base::BindOnce(&LoginReturn::Verified, base::Unretained(this), receipt),
        256 * 1024);
  }

  void Verified(GURL receipt, std::optional<std::string> body) {
    auto loader = std::move(request_);
    auto* tab = web_contents();
    if (!tab || tab->GetLastCommittedURL() != receipt)
      return;
    state_ = BrowserLoginState::kInactive;
    auto* profile = Profile::FromBrowserContext(tab->GetBrowserContext());
    const auto* info = loader->ResponseInfo();
    const int code = info && info->headers ? info->headers->response_code() : 0;
    auto json = code == 200 && body
                    ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC)
                    : std::nullopt;
    const auto* data = json ? json->FindDict("data") : nullptr;
    if (data && aegis::link::AcceptSession(profile, *data, /*explicit_login=*/true)) {
      aegis::link::FinishBrowserLogin(tab);
      return;
    }
    // 失败才打开原生恢复入口。身份无效立即撤回绑定，临时离线允许重试。
    if (code == 401 || code == 403 || data)
      aegis::link::ClearSession(profile);
    completed_ = true;
    ShowRecovery(aegis::link::kLoginRecoveryPage);
  }

  friend class content::WebContentsUserData<LoginReturn>;
  explicit LoginReturn(content::WebContents* tab)
      : content::WebContentsObserver(tab),
        content::WebContentsUserData<LoginReturn>(*tab) {}
  BrowserLoginState state_ = BrowserLoginState::kInactive;
  static constexpr int64_t kAwaitingEntry = -1;
  int64_t entry_navigation_id_ = 0;
  bool submitted_here_ = false;
  bool completed_ = false;
  bool at_social_landing_ = false;
  std::string social_callback_path_;
  std::unique_ptr<network::SimpleURLLoader> request_;
  WEB_CONTENTS_USER_DATA_KEY_DECL();
};
WEB_CONTENTS_USER_DATA_KEY_IMPL(LoginReturn);

}  // namespace

namespace aegis::link {
void BeginBrowserLogin(content::WebContents* tab) {
  LoginReturn::CreateForWebContents(tab);
  LoginReturn::FromWebContents(tab)->Begin();
}

bool IsDevelopmentPortalEntry(content::NavigationHandle& navigation) {
#if AEGIS_LINK_DEV_RELAY && BUILDFLAG(IS_WIN)
  // 只接受本机开发包预置的完整目标及本次原生操作的导航编号。
  if (!navigation.IsInPrimaryMainFrame() || navigation.IsRendererInitiated() ||
      navigation.WasServerRedirect() || navigation.IsHistory() ||
      navigation.GetURL() != Portal().Resolve(kEntry)) {
    return false;
  }
  auto* login = LoginReturn::FromWebContents(navigation.GetWebContents());
  return login && login->IsEntry(navigation.GetNavigationId());
#else
  return false;
#endif
}
BrowserLoginState GetBrowserLoginState(content::WebContents* tab) {
  auto* login = LoginReturn::FromWebContents(tab);
  return login ? login->state() : BrowserLoginState::kInactive;
}
bool IsBrowserLoginCredential(content::WebContents* tab, const GURL& form) {
  auto* login = LoginReturn::FromWebContents(tab);
  return login && login->Matches(form);
}
bool TakeCompletedBrowserLogin(content::WebContents* tab) {
  auto* login = LoginReturn::FromWebContents(tab);
  return login && login->TakeCompletion();
}
}  // namespace aegis::link
