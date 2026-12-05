// 账号页的浏览器进程桥接。只向打包来源的固定接口发送当前 Profile
// 的第一方会话。
#include "chrome/browser/ui/webui/aegis/link_account_handler.h"

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "chrome/browser/history/history_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_background_sync.h"
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"
#include "chrome/browser/ui/webui/aegis/link_collections.h"
#include "chrome/browser/ui/webui/aegis/link_first_run_choice.h"
#include "chrome/browser/ui/webui/aegis/link_history.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_profile_data.h"
#include "chrome/common/aegis/link_account.h"
#include "chrome/common/webui_url_constants.h"
#include "components/history/core/browser/history_service.h"
#include "components/history/core/common/pref_names.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "net/base/isolation_info.h"
#include "net/base/load_flags.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/origin.h"
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
#include "chrome/browser/ui/webui/aegis/link_subscription.h"
#endif

namespace {
GURL Portal() {
  return GURL(AEGIS_LINK_PORTAL_ORIGIN);
}

std::string Field(const base::DictValue& dict, std::string_view key) {
  const auto* value = dict.FindString(key);
  return value ? *value : std::string();
}

}  // namespace

LinkAccountHandler::LinkAccountHandler() = default;
LinkAccountHandler::~LinkAccountHandler() = default;
void LinkAccountHandler::RegisterMessages() {
  web_ui()->RegisterMessageCallback(
      "aegisLinkAccount", base::BindRepeating(&LinkAccountHandler::Dispatch,
                                              base::Unretained(this)));
}
void LinkAccountHandler::OnJavascriptDisallowed() {
  weak_.InvalidateWeakPtrs();
  history_tasks_.TryCancelAll();
  request_.reset();
  csrf_.clear();
  user_id_.clear();
}
void LinkAccountHandler::Dispatch(const base::ListValue& args) {
  auto* contents = web_ui()->GetWebContents();
  Profile* profile = Profile::FromWebUI(web_ui());
  const auto page = contents->GetLastCommittedURL().GetWithoutRef();
  if (!profile->IsRegularProfile() || profile->IsOffTheRecord() ||
      (page != GURL(aegis::link::kPage) &&
       page != GURL(aegis::link::kProxyPage) &&
       page != GURL(aegis::link::kPortalProfilePage) &&
       page != GURL(aegis::link::kSignoutPage)) ||
      args.size() != 3 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_dict()) {
    return;
  }
  AllowJavascript();
  const auto& callback = args[0];
  const auto& action = args[1].GetString();
  const auto& input = args[2].GetDict();
  // 两个 WebUI 只共享会话。代理页没有读取本地资料、同步密钥和发布同步的权限。
  if (page == GURL(aegis::link::kProxyPage)) {
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
    if (action == "proxy") {
      ResolveJavascriptCallback(callback,
          aegis::link::ProxyAction(profile, user_id_, input));
      return;
    }
    if (!request_ && action == "session") {
      Fetch(callback.GetString(), action, "/api/v1/auth/session", input);
      return;
    }
    if (!request_ && action == "subscription" && !user_id_.empty() &&
        Field(input, "account") == user_id_) {
      Fetch(callback.GetString(), action, "/api/v1/me/subscription", input);
      return;
    }
#endif
    RejectJavascriptCallback(callback, base::Value("unavailable"));
    return;
  }
  if (action == "proxy" || action == "subscription") {
    RejectJavascriptCallback(callback, base::Value("unavailable"));
    return;
  }
  if (action == "finishAutoSync") {
    ResolveJavascriptCallback(callback, base::Value(true));
    aegis::link::FinishBackgroundSync(profile, contents);
    return;
  }
  if (action == "isWelcomeWindow") {
    // 标签页即使打开相同 URL，也只能看到普通账号管理界面。
    ResolveJavascriptCallback(
        callback,
        base::Value(aegis::link::FirstRunChoice::From(contents) != nullptr));
    return;
  }
  if (action == "login" || action == "skip") {
    ResolveJavascriptCallback(callback, base::Value(true));
    if (action == "login") {
      aegis::link::BeginBrowserLogin(contents);
    } else if (auto* decision = aegis::link::FirstRunChoice::From(contents)) {
      decision->Complete();
    }
    return;
  }
  if (request_) {
    RejectJavascriptCallback(callback, base::Value("busy"));
    return;
  }
  if (action == "requestSync" || action == "portalProfile") {
    if (user_id_.empty() || Field(input, "account") != user_id_ ||
        aegis::link::FirstRunChoice::From(contents)) {
      RejectJavascriptCallback(callback, base::Value("account"));
      return;
    }
    // 开关开启后立即排队，任务由 Profile 持有。关闭账号页不会取消后台同步。
    if (action == "requestSync") {
      aegis::link::RequestBackgroundSync(profile);
      ResolveJavascriptCallback(callback, base::Value(true));
      return;
    }
    // 只有管理门户资料会离开当前标签，跳转目标固定为打包来源。
    content::NavigationController::LoadURLParams navigation(
        Portal().Resolve("/profile"));
    navigation.should_replace_current_entry = true;
    navigation.transition_type = ui::PAGE_TRANSITION_AUTO_TOPLEVEL;
    ResolveJavascriptCallback(callback, base::Value(true));
    contents->GetController().LoadURLWithParams(navigation);
    return;
  }
  if (action == "session") {
    Fetch(callback.GetString(), action, "/api/v1/auth/session", input);
    return;
  }
  if (action == "logout" && !user_id_.empty() && !csrf_.empty()) {
    Fetch(callback.GetString(), action, "/api/v1/auth/logout", input);
    return;
  }
  if (action == "key" && !user_id_.empty() && !csrf_.empty() &&
      Field(input, "account") == user_id_) {
    Fetch(callback.GetString(), action, "/api/v1/me/browser-sync/key", input);
    return;
  }
  const auto kind = Field(input, "collection");
  if (user_id_.empty() || Field(input, "account") != user_id_ ||
      (kind != "preferences" && kind != "bookmark_tree" &&
       kind != "reading_list" && kind != "history_tabs" &&
       kind != "addresses" && kind != "settings" && kind != "apps" &&
       kind != "extensions" && kind != "themes" &&
       !(kind == "bookmarks" && action == "read"))) {
    RejectJavascriptCallback(callback, base::Value("account"));
    return;
  }
  if (action == "profile") {
    if (kind == "history_tabs") {
      auto* history = HistoryServiceFactory::GetForProfile(
          profile, ServiceAccessType::IMPLICIT_ACCESS);
      if (!history || profile->GetPrefs()->GetBoolean(
                          prefs::kSavingBrowserHistoryDisabled)) {
        RejectJavascriptCallback(callback, base::Value("managed"));
        return;
      }
      // 默认查询当前资料仍保存的全部可见访问。截断快照会把范围外的记录误判为删除。
      history::QueryOptions options;
      options.duplicate_policy = history::QueryOptions::KEEP_ALL_DUPLICATES;
      history->QueryHistory(
          u"", options,
          base::BindOnce(&LinkAccountHandler::HistoryReady, weak_.GetWeakPtr(),
                         callback.GetString(), user_id_, input.Clone()),
          &history_tasks_);
      return;
    }
    auto data = aegis::link::ProfileData(
        profile, Portal().spec() + user_id_,
        profile->GetPrefs()->GetString(aegis::link::kEmail), kind, input);
    if (data.has_value()) {
      ResolveJavascriptCallback(callback, *data);
    } else {
      RejectJavascriptCallback(callback, base::Value(data.error()));
    }
  } else if (action == "read" || action == "write") {
    Fetch(callback.GetString(), action, "/api/v1/me/browser-sync/" + kind,
          input);
  } else {
    RejectJavascriptCallback(callback, base::Value("invalid"));
  }
}

void LinkAccountHandler::HistoryReady(std::string callback,
                                      std::string account,
                                      base::DictValue input,
                                      history::QueryResults rows) {
  const base::Value id(callback);
  // 账号必须仍然有效，查询也必须到达历史起点。不完整的结果不得参与合并或写回。
  if (account != user_id_ || !rows.reached_beginning()) {
    RejectJavascriptCallback(
        id, base::Value(account == user_id_ ? "unavailable" : "account"));
    return;
  }
  auto result = aegis::link::HistoryData(Profile::FromWebUI(web_ui()), input,
                                         rows, &history_tasks_);
  if (result.has_value())
    ResolveJavascriptCallback(id, *result);
  else
    RejectJavascriptCallback(id, base::Value(result.error()));
}

void LinkAccountHandler::Fetch(std::string callback,
                               std::string action,
                               std::string path,
                               const base::DictValue& input) {
  auto request = std::make_unique<network::ResourceRequest>();
  const auto origin = url::Origin::Create(Portal());
  request->url = Portal().Resolve(path);
  request->credentials_mode = network::mojom::CredentialsMode::kInclude;
  request->redirect_mode = network::mojom::RedirectMode::kError;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  request->site_for_cookies = net::SiteForCookies::FromOrigin(origin);
  request->request_initiator = origin;
  request->trusted_params.emplace();
  request->trusted_params->isolation_info =
      net::IsolationInfo::CreateForInternalRequest(origin);
  std::string payload;
  if (action != "session") {
    request->headers.SetHeader("X-Aegis-Browser-Account", user_id_);
  }
  if (action == "write") {
    auto* change = input.FindDict("change");
    if (!change || csrf_.empty() ||
        !base::JSONWriter::Write(*change, &payload) ||
        payload.size() > 3 * 1024 * 1024) {
      RejectJavascriptCallback(base::Value(callback), base::Value("invalid"));
      return;
    }
    request->method = "PUT";
    request->headers.SetHeader("Origin", origin.Serialize());
    request->headers.SetHeader("X-CSRF-Token", csrf_);
  }
  if (action == "logout" || action == "key") {
    request->method = "POST";
    request->headers.SetHeader("Origin", origin.Serialize());
    request->headers.SetHeader("X-CSRF-Token", csrf_);
    payload = "{}";
  }
  constexpr auto annotation =
      net::DefineNetworkTrafficAnnotation("aegis_profile_account", R"(
    semantics { sender: "Aegis Browser Account" description: "Check the portal session or sync encrypted profile data."
      trigger: "Sign-in, opening the account page, or periodic sync of selected data."
      data: "First-party session, account encryption key or encrypted collection."
      destination: OTHER destination_other: "The Aegis Link portal selected at build time." }
    policy { cookies_allowed: YES cookies_store: "Current regular profile"
      setting: "Select sync categories in Manage sync or sign out to stop."
      policy_exception_justification: "Available to signed-in regular profiles." })");
  request_ = network::SimpleURLLoader::Create(std::move(request), annotation);
  request_->SetTimeoutDuration(base::Seconds(15));
  request_->SetAllowHttpErrorResults(true);
  if (!payload.empty()) {
    request_->AttachStringForUpload(payload, "application/json");
  }
  request_->DownloadToString(
      Profile::FromWebUI(web_ui())
          ->GetDefaultStoragePartition()
          ->GetURLLoaderFactoryForBrowserProcess()
          .get(),
      base::BindOnce(&LinkAccountHandler::Received, weak_.GetWeakPtr(),
                     std::move(callback), std::move(action)),
      3 * 1024 * 1024);
}

void LinkAccountHandler::Received(std::string callback,
                                  std::string action,
                                  std::optional<std::string> body) {
  auto loader = std::move(request_);
  const auto* info = loader->ResponseInfo();
  const int status = info && info->headers ? info->headers->response_code() : 0;
  auto* prefs = Profile::FromWebUI(web_ui())->GetPrefs();
  const base::Value id(callback);
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
  if (status == 401 || status == 403 || (action == "logout" && status == 200))
    aegis::link::SetProxyAccount(Profile::FromWebUI(web_ui()), "");
#endif
  if (status == 401 || status == 403) {
    user_id_.clear();
    csrf_.clear();
    prefs->ClearPref(aegis::link::kEmail);
    prefs->ClearPref(aegis::link::kDisplayName);
    RejectJavascriptCallback(id, base::Value("signin"));
    return;
  }
  if (action == "logout" && status == 200) {
    user_id_.clear();
    csrf_.clear();
    prefs->ClearPref(aegis::link::kEmail);
    prefs->ClearPref(aegis::link::kDisplayName);
    ResolveJavascriptCallback(id, base::Value(true));
    return;
  }
  if (status == 409) {
    RejectJavascriptCallback(id, base::Value("conflict"));
    return;
  }
  auto json = body && status == 200
                  ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC)
                  : std::nullopt;
  auto* data = json ? json->FindDict("data") : nullptr;
  if (!data) {
    RejectJavascriptCallback(id, base::Value("network"));
    return;
  }
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
  if (action == "subscription") {
    // 换号或删除 Cookie 后不再显示旧套餐。前端只接收状态、套餐名和到期时间。
    const auto session = aegis::link::ProxyMenuState(Profile::FromWebUI(web_ui()), GURL());
    if (user_id_.empty() || Field(session, "account") != user_id_) {
      RejectJavascriptCallback(id, base::Value("signin"));
      return;
    }
    base::DictValue summary;
    summary.Set("state", Field(*data, "state"));
    if (const auto* period = data->FindDict("current_period")) {
      summary.Set("plan", Field(*period, "plan_name"));
      summary.Set("end", Field(*period, "end_at"));
    }
    ResolveJavascriptCallback(id, summary);
    return;
  }
#endif
  if (action == "session") {
    const auto* principal = data->FindDict("principal");
    if (!principal || Field(*principal, "kind") != "user" ||
        Field(*principal, "id").empty() || Field(*principal, "email").empty() ||
        Field(*data, "csrf_token").empty()) {
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
      aegis::link::SetProxyAccount(Profile::FromWebUI(web_ui()), "");
#endif
      user_id_.clear();
      csrf_.clear();
      prefs->ClearPref(aegis::link::kEmail);
      prefs->ClearPref(aegis::link::kDisplayName);
      RejectJavascriptCallback(id, base::Value("signin"));
      return;
    }
    user_id_ = Field(*principal, "id");
    csrf_ = Field(*data, "csrf_token");
    prefs->SetString(aegis::link::kEmail, Field(*principal, "email"));
    prefs->SetString(aegis::link::kDisplayName,
                     Field(*principal, "display_name"));

    base::DictValue result;
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
    aegis::link::SetProxyAccount(Profile::FromWebUI(web_ui()), user_id_);
#endif
    result.Set("id", user_id_);
    result.Set("email", Field(*principal, "email"));
    result.Set("origin", url::Origin::Create(Portal()).Serialize());
    ResolveJavascriptCallback(id, result);
    // 会话和 CSRF 由门户验证成功后，首启窗口才能恢复启动请求。
    auto* contents = web_ui()->GetWebContents();
    if (auto* choice = aegis::link::FirstRunChoice::From(contents)) {
      aegis::link::RequestBackgroundSync(Profile::FromWebUI(web_ui()));
      choice->Complete();
    } else if (aegis::link::TakeCompletedBrowserLogin(contents)) {
      // 邮箱与上次相同时偏好观察器不会触发，仍须在验证登录后启动同步。
      aegis::link::RequestBackgroundSync(Profile::FromWebUI(web_ui()));
      // 头像菜单登录复用当前标签，打开带有默认搜索和快捷方式的新标签页。
      content::NavigationController::LoadURLParams target(
          chrome::ChromeUINewTabURLAsGURL());
      target.should_replace_current_entry = true;
      target.transition_type = ui::PAGE_TRANSITION_AUTO_TOPLEVEL;
      contents->GetController().LoadURLWithParams(target);
    }
    return;
  }
  ResolveJavascriptCallback(id, *data);
}
