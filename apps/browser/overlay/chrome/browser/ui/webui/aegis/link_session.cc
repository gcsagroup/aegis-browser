// 原生登录与账号页共享会话验证，身份只取自固定门户的 session 接口。
#include "chrome/browser/ui/webui/aegis/link_session.h"

#include "base/check.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_background_sync.h"
#include "chrome/browser/ui/webui/aegis/link_first_run_choice.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_vault_passwords.h"
#include "chrome/common/aegis/link_account.h"
#include "chrome/common/webui_url_constants.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/web_contents.h"
#include "net/base/isolation_info.h"
#include "net/base/load_flags.h"
#include "services/network/public/cpp/resource_request.h"
#include "url/origin.h"
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
#include "chrome/browser/ui/webui/aegis/link_subscription.h"
#endif

namespace aegis::link {
std::unique_ptr<network::ResourceRequest> PortalRequest(std::string_view path) {
  const GURL portal(AEGIS_LINK_PORTAL_ORIGIN);
  const auto origin = url::Origin::Create(portal);
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = portal.Resolve(path);
  CHECK(origin.IsSameOriginWith(request->url));
  // 禁止重定向和缓存，避免把会话携带到其他来源或复用过期授权。
  request->credentials_mode = network::mojom::CredentialsMode::kInclude;
  request->redirect_mode = network::mojom::RedirectMode::kError;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  request->site_for_cookies = net::SiteForCookies::FromOrigin(origin);
  request->request_initiator = origin;
  request->trusted_params.emplace();
  request->trusted_params->isolation_info =
      net::IsolationInfo::CreateForInternalRequest(origin);
  return request;
}

bool AcceptSession(Profile* profile,
                   const base::DictValue& data,
                   bool explicit_login) {
  const auto* principal = data.FindDict("principal");
  const auto* csrf = data.FindString("csrf_token");
  if (!profile->IsRegularProfile() || profile->IsOffTheRecord() || !principal ||
      !csrf || csrf->empty()) {
    ClearVaultProfile(profile);
    return false;
  }
  const auto* kind = principal->FindString("kind");
  const auto* id = principal->FindString("id");
  const auto* email = principal->FindString("email");
  if (!kind || *kind != "user" || !id || id->empty() || !email ||
      email->empty()) {
    ClearVaultProfile(profile);
    return false;
  }
  // 门户 Cookie 可能仍然有效。只有显式登录的成功回执能恢复本机关联。
  if (profile->GetPrefs()->GetBoolean(kLocallyUnlinked)) {
    if (!explicit_login) return false;
    profile->GetPrefs()->ClearPref(kLocallyUnlinked);
  }
  // 仅更新身份边界。普通登录不读取本机密码，也不会自动开库。
  BindVaultProfile(profile, *id, *csrf);
  const auto* name = principal->FindString("display_name");
  profile->GetPrefs()->SetString(kEmail, *email);
  profile->GetPrefs()->SetString(kDisplayName, name ? *name : "");
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
  SetProxyAccount(profile, *id);
#endif
  return true;
}

void ClearSession(Profile* profile) {
  ClearVaultProfile(profile);
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
  SetProxyAccount(profile, "");
#endif
  profile->GetPrefs()->ClearPref(kEmail);
  profile->GetPrefs()->ClearPref(kDisplayName);
}

void FinishBrowserLogin(content::WebContents* contents) {
  // 同账号再次登录时邮箱偏好不变，仍需显式恢复同步。
  RequestBackgroundSync(
      Profile::FromBrowserContext(contents->GetBrowserContext()));
  if (auto* choice = FirstRunChoice::From(contents)) {
    choice->Complete();
    return;
  }
  content::NavigationController::LoadURLParams target(
      chrome::ChromeUINewTabURLAsGURL());
  target.should_replace_current_entry = true;
  target.transition_type = ui::PAGE_TRANSITION_AUTO_TOPLEVEL;
  contents->GetController().LoadURLWithParams(target);
}
}  // namespace aegis::link
