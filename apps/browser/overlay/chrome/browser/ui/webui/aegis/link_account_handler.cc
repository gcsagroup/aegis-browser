// 账号页的浏览器进程桥接。只向打包来源的固定接口发送当前 Profile
// 的第一方会话。
#include "chrome/browser/ui/webui/aegis/link_account_handler.h"

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/history/history_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_background_sync.h"
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"
#include "chrome/browser/ui/webui/aegis/link_collections.h"
#include "chrome/browser/ui/webui/aegis/link_first_run_choice.h"
#include "chrome/browser/ui/webui/aegis/link_history.h"
#include "chrome/browser/ui/webui/aegis/link_login_tab.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_profile_data.h"
#include "chrome/browser/ui/webui/aegis/link_session.h"
#include "chrome/browser/ui/webui/aegis/link_signout_dialog.h"
#include "chrome/browser/ui/webui/aegis/link_signout_extensions.h"
#include "chrome/common/aegis/link_account.h"
#include "chrome/common/aegis/link_vault_buildflags.h"
#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
#include "chrome/browser/ui/webui/aegis/link_vault_consent.h"
#include "chrome/browser/ui/webui/aegis/link_vault_passwords.h"
#include "chrome/browser/ui/webui/aegis/link_vault_resume.h"
#endif
#include "components/history/core/browser/history_service.h"
#include "components/history/core/common/pref_names.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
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
  active_page_ = GURL();
  offline_email_.clear();
  pending_callback_.clear();
  csrf_.clear();
  user_id_.clear();
}
void LinkAccountHandler::Dispatch(const base::ListValue& args) {
  auto* contents = web_ui()->GetWebContents();
  Profile* profile = Profile::FromWebUI(web_ui());
  const auto page = contents->GetLastCommittedURL().GetWithoutRef();
  const bool settings_account = page == GURL(aegis::link::kSettingsPage);
  if (!profile->IsRegularProfile() || profile->IsOffTheRecord() ||
      (!settings_account && page != GURL(aegis::link::kPage) &&
       page != GURL(aegis::link::kProxyPage) &&
       page != GURL(aegis::link::kPortalProfilePage) &&
       page != GURL(aegis::link::kSignoutPage)) ||
      args.size() != 3 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_dict()) {
    return;
  }
  AllowJavascript();
  if (active_page_ != page) {
    // 用户可以在账号和代理之间直接切换。结清旧请求，让新页面立即重新核验会话。
    if (request_) {
      request_.reset();
      RejectJavascriptCallback(base::Value(std::move(pending_callback_)),
                               base::Value("unavailable"));
    }
    user_id_.clear();
    csrf_.clear();
    active_page_ = page;
    offline_email_.clear();
  }
  const auto& callback = args[0];
  const auto& action = args[1].GetString();
  const auto& input = args[2].GetDict();
  // 设置页仅管理账号和开关。密钥与集合读写不再经由设置页转发，退出窗仍独立核验扩展清单。
  if (settings_account && action != "session" && action != "login" &&
      action != "requestSync" && action != "openSignout" &&
      action != "passwordSync") {
    RejectJavascriptCallback(callback, base::Value("unavailable"));
    return;
  }
  // 代理详情只获得显式登录及代理相关操作权限，设置中心的其他路由不取得账号权限。
  if (page == GURL(aegis::link::kProxyPage)) {
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
    if (action == "login") {
      StartLogin(callback);
      return;
    }
    if (action == "proxy") {
      ResolveJavascriptCallback(
          callback, aegis::link::ProxyAction(profile, user_id_, input));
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
  if (action == "login") {
    StartLogin(callback);
    return;
  }
  if (action == "skip") {
    ResolveJavascriptCallback(callback, base::Value(true));
    if (auto* decision = aegis::link::FirstRunChoice::From(contents)) {
      decision->Complete();
    }
    return;
  }
  // 取消可发生在会话核验或扩展列表仍在加载时。关闭仅作用于这个模态窗口。
  if (action == "closeSignout" && page == GURL(aegis::link::kSignoutPage)) {
    if (!aegis::link::SignoutDialog::Close(contents))
      ResolveJavascriptCallback(callback, base::Value(false));
    return;
  }
  if (request_) {
    RejectJavascriptCallback(callback, base::Value("busy"));
    return;
  }
#if BUILDFLAG(IS_MAC)
  if (action == "unlinkLocal") {
    const auto expected = aegis::link::SignoutDialog::ExpectedEpoch(contents);
    if (page != GURL(aegis::link::kSignoutPage) ||
        !aegis::link::SignoutDialog::IsOpen(contents) ||
        offline_email_.empty() ||
        offline_email_ != profile->GetPrefs()->GetString(aegis::link::kEmail) ||
        (!expected.empty() && expected != Field(input, "epoch")) ||
        contents->GetVisibility() != content::Visibility::VISIBLE ||
        !contents->GetPrimaryMainFrame()->ConsumeTransientUserActivation()) {
      RejectJavascriptCallback(callback, base::Value("account"));
      return;
    }
    offline_email_.clear();
    user_id_.clear();
    csrf_.clear();
    profile->GetPrefs()->SetBoolean(aegis::link::kLocallyUnlinked, true);
    aegis::link::ClearSession(profile);
    ResolveJavascriptCallback(callback, base::Value(true));
    return;
  }
#endif
  // 已打开的旧页面也不能沿用解除关联前的身份读写同步集合。
  if (profile->GetPrefs()->GetBoolean(aegis::link::kLocallyUnlinked)) {
    RejectJavascriptCallback(callback, base::Value("signin"));
    return;
  }
#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
  if (action == "passwordSync") {
    // 只接受前台设置页的真实点击。WebUI
    // 只能关闭或请求原生确认，不能授权、传入口令或条目。
    auto session =
        aegis::link::VaultPasswords::ForAccount(profile, user_id_, csrf_);
    const auto enabled = input.FindBool("enabled");
    if (!settings_account || !session || !enabled.has_value() ||
        Field(input, "account") != user_id_ ||
        contents->GetVisibility() != content::Visibility::VISIBLE ||
        !contents->GetPrimaryMainFrame()->ConsumeTransientUserActivation()) {
      RejectJavascriptCallback(callback, base::Value("unavailable"));
      return;
    }
    if (!*enabled) {
      session->SetSyncEnabled(false);
      ResolveJavascriptCallback(callback, base::Value(true));
      return;
    }
    if (session->SyncEnabled()) {
      ResolveJavascriptCallback(callback, base::Value(true));
      return;
    }
    auto offer = std::make_unique<aegis::link::VaultSyncOffer>();
    offer->session = session;
    aegis::link::ShowVaultConsent(
        *contents, std::move(offer),
        base::BindOnce(
            [](base::WeakPtr<LinkAccountHandler> handler,
               std::string callback) {
              if (handler && handler->IsJavascriptAllowed())
                handler->ResolveJavascriptCallback(base::Value(callback),
                                                   base::Value(true));
            },
            weak_.GetWeakPtr(), callback.GetString()));
    return;
  }
#endif
  if (action == "openSignout") {
    const auto& url = contents->GetLastCommittedURL();
    const auto epoch = Field(input, "epoch");
    // 只有显示当前账号的设置标签可发起，首启页和隐藏的自动同步页都不能打开弹窗。
    if ((!settings_account && page != GURL(aegis::link::kPage)) ||
        url == GURL(aegis::link::kBackgroundPage) ||
        aegis::link::FirstRunChoice::From(contents) || user_id_.empty() ||
        Field(input, "account") != user_id_ || epoch.empty()) {
      RejectJavascriptCallback(callback, base::Value("account"));
      return;
    }
    aegis::link::SignoutDialog::Show(contents, epoch);
    ResolveJavascriptCallback(callback, base::Value(true));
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
    // 头像菜单打开打包门户的账号概览，页面不能传入其他跳转地址。
    content::NavigationController::LoadURLParams navigation(
        Portal().Resolve("/account"));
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
  if (action == "logout" || action == "signoutExtensions") {
    if (page != GURL(aegis::link::kSignoutPage) || user_id_.empty() ||
        csrf_.empty() || Field(input, "account") != user_id_) {
      RejectJavascriptCallback(callback, base::Value("account"));
      return;
    }
    if (action == "signoutExtensions") {
      ResolveJavascriptCallback(callback,
                                aegis::link::PreviewSignoutExtensions(
                                    contents, user_id_, input.FindList("ids")));
      return;
    }
    // 退出只接受对本弹窗快照的选择，不能在提交阶段追加待卸载 ID。
    if (!aegis::link::SelectSignoutExtensions(
            contents, user_id_,
            input.FindBool("removeExtensions").value_or(false))) {
      RejectJavascriptCallback(callback, base::Value("account"));
      return;
    }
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
                         callback.GetString(), page, user_id_, input.Clone()),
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
                                      GURL source_page,
                                      std::string account,
                                      base::DictValue input,
                                      history::QueryResults rows) {
  const base::Value id(callback);
  if (web_ui()->GetWebContents()->GetLastCommittedURL().GetWithoutRef() !=
      source_page) {
    RejectJavascriptCallback(id, base::Value("unavailable"));
    return;
  }
  // 账号必须仍然有效，后端也必须明确返回最后一页。查询失败或截断时禁止合并和写回。
  if (account != user_id_ || !rows.is_range_complete()) {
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
  auto request = aegis::link::PortalRequest(path);
  const auto origin = url::Origin::Create(Portal());
  std::string payload;
  if (action != "session") {
    request->headers.SetHeader("X-Aegis-Browser-Account", user_id_);
  }
  if (action == "write") {
    // WebUI 已生成带整数 token 的 JSON。保留原文以免 base::Value 经 double 舍入
    // int64。 路径、账号、CSRF
    // 和正文上限仍由原生桥控制，门户严格解码允许的字段。
    const auto* change = input.FindString("change");
    if (!change || change->empty() || change->size() > 3 * 1024 * 1024 ||
        csrf_.empty()) {
      RejectJavascriptCallback(base::Value(callback), base::Value("invalid"));
      return;
    }
    payload = *change;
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
  pending_callback_ = std::move(callback);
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
                     std::move(action)),
      3 * 1024 * 1024);
}

void LinkAccountHandler::StartLogin(const base::Value& callback) {
  // 切换标签或离开 WebUI 前先应答，所有入口都直接进入同一原生登录流程。
  ResolveJavascriptCallback(callback, base::Value(true));
  aegis::link::OpenBrowserLoginFrom(web_ui()->GetWebContents());
}

void LinkAccountHandler::Received(std::string action,
                                  std::optional<std::string> body) {
  auto loader = std::move(request_);
  const base::Value id(std::move(pending_callback_));
  // 侧栏切换不一定销毁 WebUI；回包只属于发起它的账号或代理路由。
  const auto page =
      web_ui()->GetWebContents()->GetLastCommittedURL().GetWithoutRef();
  if (page != active_page_) {
    user_id_.clear();
    csrf_.clear();
    RejectJavascriptCallback(id, base::Value("unavailable"));
    return;
  }
  const auto* info = loader->ResponseInfo();
  const int status = info && info->headers ? info->headers->response_code() : 0;
  auto* profile = Profile::FromWebUI(web_ui());
  if (profile->GetPrefs()->GetBoolean(aegis::link::kLocallyUnlinked)) {
    RejectJavascriptCallback(id, base::Value("signin"));
    return;
  }
#if BUILDFLAG(IS_MAC)
  offline_email_.clear();
  if (status == 0 && (action == "session" || action == "logout") &&
      page == GURL(aegis::link::kSignoutPage) &&
      aegis::link::SignoutDialog::IsOpen(web_ui()->GetWebContents())) {
    offline_email_ = profile->GetPrefs()->GetString(aegis::link::kEmail);
    if (!offline_email_.empty()) {
      RejectJavascriptCallback(id, base::Value("offlineSignout"));
      return;
    }
  }
#endif
  const bool signed_out = action == "logout" && status == 200;
  if (action == "logout" && !signed_out && status != 401) {
    // 请求被拒绝或断网时保留会话与扩展，允许用户重新核验后重试。
    RejectJavascriptCallback(id, base::Value("network"));
    return;
  }
  if (status == 401 || status == 403 || signed_out) {
    const bool cleaned =
        !signed_out || aegis::link::FinishSignoutExtensions(
                           web_ui()->GetWebContents(), user_id_);
    user_id_.clear();
    csrf_.clear();
    aegis::link::ClearSession(profile);
    if (signed_out)
      ResolveJavascriptCallback(id, base::Value(cleaned));
    else
      RejectJavascriptCallback(id, base::Value("signin"));
    return;
  }
  if (status == 409) {
    RejectJavascriptCallback(id, base::Value("conflict"));
    return;
  }
  if ((action == "read" || action == "write") && status == 200 && body) {
    // 仅集合回执交给 WebUI 从原文解析版本；会话和账号密钥继续由各自分支处理。
    ResolveJavascriptCallback(id, base::Value(std::move(*body)));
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
    const auto session =
        aegis::link::ProxyMenuState(Profile::FromWebUI(web_ui()), GURL());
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
    if (!aegis::link::AcceptSession(profile, *data)) {
      user_id_.clear();
      csrf_.clear();
      aegis::link::ClearSession(profile);
      RejectJavascriptCallback(id, base::Value("signin"));
      return;
    }
    const auto* principal = data->FindDict("principal");
    user_id_ = Field(*principal, "id");
    csrf_ = Field(*data, "csrf_token");
#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
    // 只使用后台同步刚刚向 Link 核验的身份。WebUI
    // 无权指定账号、种子或解密操作。
    if (web_ui()->GetWebContents()->GetLastCommittedURL() ==
        GURL(aegis::link::kBackgroundPage)) {
      aegis::link::ResumeVaultSession(*profile, user_id_, csrf_);
    }
#endif
    base::DictValue result;
    result.Set("id", user_id_);
#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
    if (page == GURL(aegis::link::kSettingsPage)) {
      auto session =
          aegis::link::VaultPasswords::ForAccount(profile, user_id_, csrf_);
      if (session)
        result.Set("passwordSync", session->SyncEnabled());
    }
#endif
    if (page == GURL(aegis::link::kPage) ||
        page == GURL(aegis::link::kSettingsPage))
      result.Set("signoutLabel",
                 base::UTF16ToUTF8(aegis::link::SignoutDialog::Label()));
    if (page == GURL(aegis::link::kSignoutPage))
      result.Set("expectedEpoch", aegis::link::SignoutDialog::ExpectedEpoch(
                                      web_ui()->GetWebContents()));
    result.Set("email", Field(*principal, "email"));
    result.Set("origin", url::Origin::Create(Portal()).Serialize());
#if BUILDFLAG(IS_WIN) && AEGIS_LINK_DEV_RELAY
    // 本机开发门户曾从 5176 切换到 5276。按新到旧列出历史标识，只用于
    // 同账号的数据迁移，不参与网络请求。页面和门户均不能补充来源。
    base::ListValue previous_origins;
    // 同一网卡升级到 HTTPS 后，原 HTTP 标识只用于同账号本机基线和已认证云端数据。
    previous_origins.Append("http://" + std::string(GURL(AEGIS_LINK_PORTAL_ORIGIN).host()) + ":5276");
    previous_origins.Append("http://localhost:5276");
    previous_origins.Append("http://localhost:5176");
    result.Set("previousSyncOrigins", std::move(previous_origins));
#endif
    ResolveJavascriptCallback(id, result);
    // 会话和 CSRF 由门户验证成功后，首启窗口才能恢复启动请求。
    auto* contents = web_ui()->GetWebContents();
    if (aegis::link::FirstRunChoice::From(contents) ||
        aegis::link::TakeCompletedBrowserLogin(contents)) {
      aegis::link::FinishBrowserLogin(contents);
    }
    return;
  }
  ResolveJavascriptCallback(id, *data);
}
