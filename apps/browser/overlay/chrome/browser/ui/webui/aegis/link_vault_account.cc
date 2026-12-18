// Aegis Link 的原生登录传输仅供 Rust 固定事件使用。网页、填充回调和同步命令都不能指定
// URL。
#include "chrome/browser/ui/webui/aegis/link_vault_account.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_session.h"
#include "chrome/common/aegis/link_account.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/storage_partition.h"
#include "crypto/hash.h"
#include "crypto/secure_util.h"
#include "net/http/http_util.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "ui/base/idle/idle.h"

namespace aegis::link {
namespace {
std::string_view Path(VaultEvent event) {
  switch (event) {
    case VaultEvent::kPrepare:
      return "/api/v1/auth/opaque/prepare";
    case VaultEvent::kStart:
      return "/api/v1/auth/opaque/start";
    case VaultEvent::kFinish:
      return "/api/v1/auth/opaque/finish";
    case VaultEvent::kAccountLogin:
      return "/api/v1/auth/login";
    case VaultEvent::kLegacy:
      return "/api/v1/auth/opaque/legacy";
    case VaultEvent::kStage:
      return "/api/v1/auth/opaque/stage";
    case VaultEvent::kActivate:
      return "/api/v1/auth/opaque/activate";
    default:
      return {};
  }
}
}  // namespace
VaultAccount::VaultAccount(Profile& profile, std::string_view email)
    : profile_(profile.GetWeakPtr()) {
  // 记录本机已经完成 OPAQUE 的账号。服务端返回旧方案或更换 pin
  // 也不能降级发出口令。
  const auto normalized =
      base::ToLowerASCII(base::TrimWhitespaceASCII(email, base::TRIM_ALL));
  slot_ = "opaque:" +
          base::HexEncode(crypto::hash::Sha256(
              std::string(AEGIS_LINK_PORTAL_ORIGIN) + "\n" + normalized));
}
VaultAccount::~VaultAccount() {
  crypto::SecureZeroBuffer(base::as_writable_byte_span(csrf_));
}

void VaultAccount::Post(VaultEvent event,
                        std::string_view data,
                        Reply callback) {
  const auto path = Path(event);
  const bool protected_request =
      event == VaultEvent::kStage || event == VaultEvent::kActivate;
  if (!profile_ || loader_ || path.empty() || data.empty() ||
      data.size() > 4096 || !profile_->IsRegularProfile() ||
      profile_->IsOffTheRecord() || profile_->IsGuestSession() ||
      !GURL(AEGIS_LINK_PORTAL_ORIGIN).SchemeIs("https") ||
      ui::CheckIdleStateIsLocked() ||
      (protected_request &&
       (csrf_.empty() || !net::HttpUtil::IsValidHeaderValue(csrf_))) ||
      ((event == VaultEvent::kLegacy || event == VaultEvent::kAccountLogin) &&
       (password_request_ != event ||
        profile_->GetPrefs()->GetDict(kVaultDevices).contains(slot_)))) {
    std::move(callback).Run({});
    return;
  }
  password_request_.reset();
  constexpr auto annotation = net::DefineNetworkTrafficAnnotation(
      "aegis_link_native_password_login", R"(
 semantics { sender: "Aegis Link sign-in"
 description: "Sign in to the fixed HTTPS Aegis Link account service."
 trigger: "User confirms the native Aegis Link sign-in form."
 data: "Email, first-party cookies, OPAQUE messages and only for an unconverted registration the account password."
 destination: OTHER destination_other: "Configured Aegis Link portal" }
 policy {cookies_allowed: YES cookies_store: "Regular profile"
 setting: "Sign in to Aegis Link" policy_exception_justification: "User-initiated login." })");
  auto request = PortalRequest(path);
  request->method = "POST";
  request->headers.SetHeader("Origin", AEGIS_LINK_PORTAL_ORIGIN);
  if (protected_request)
    request->headers.SetHeader("X-CSRF-Token", csrf_);
  loader_ = network::SimpleURLLoader::Create(std::move(request), annotation);
  loader_->SetTimeoutDuration(base::Seconds(15));
  loader_->AttachStringForUpload(std::string(data), "application/json");
  loader_->DownloadToString(
      profile_->GetDefaultStoragePartition()
          ->GetURLLoaderFactoryForBrowserProcess()
          .get(),
      base::BindOnce(&VaultAccount::Complete, weak_.GetWeakPtr(), event,
                     std::move(callback)),
      128 * 1024);
}

void VaultAccount::Complete(VaultEvent event,
                            Reply callback,
                            std::optional<std::string> body) {
  auto loader = std::move(loader_);
  const auto* info = loader->ResponseInfo();
  auto json = profile_ && body && info &&
                      info->mime_type == "application/json" && info->headers &&
                      info->headers->response_code() == 200 &&
                      !ui::CheckIdleStateIsLocked()
                  ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC)
                  : std::nullopt;
  auto* data = json ? json->FindDict("data") : nullptr;
  if (!data) {
    std::move(callback).Run({});
    return;
  }
  if (event == VaultEvent::kPrepare) {
    const auto* scheme = data->FindString("scheme");
    // 与 Rust 独立检查服务端许可。普通登录和迁移互斥，任何缺失都不能触发重试。
    if (scheme && *scheme == "legacy") {
      if (!data->contains("account_only") && data->FindString("flow")) {
        password_request_ = VaultEvent::kLegacy;
      } else if (data->FindBool("account_only").value_or(false) &&
                 !data->contains("flow")) {
        password_request_ = VaultEvent::kAccountLogin;
      }
    }
  }
  if (event == VaultEvent::kLegacy) {
    auto registration =
        info->headers->GetNormalizedHeader("X-Aegis-Registration");
    const auto* csrf = data->FindString("csrf_token");
    if (!registration || registration->size() != 132 || !csrf ||
        csrf->empty()) {
      std::move(callback).Run({});
      return;
    }
    csrf_ = *csrf;
    data->Set("registration", *registration);
  }
  if (event == VaultEvent::kFinish || event == VaultEvent::kActivate) {
    ScopedDictPrefUpdate update(profile_->GetPrefs(), kVaultDevices);
    update->Set(slot_, true);
  }
  std::move(callback).Run(base::WriteJson(*json).value_or(""));
}
}  // namespace aegis::link
