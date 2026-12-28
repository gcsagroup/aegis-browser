// 密码库沿用原生登录的禁止跳转、禁用缓存和第一方 Cookie
// 隔离边界。禁止自动重试已消费挑战。
#include "chrome/browser/ui/webui/aegis/link_vault_transport.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/time/time.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_session.h"
#include "content/public/browser/storage_partition.h"
#include "net/base/net_errors.h"
#include "net/http/http_util.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"

namespace aegis::link {
namespace {
// 防止错误复用账号原密码请求、把恢复字段或任意页面 URL 交给通用网络层。
bool IsProtocolFrame(std::string_view path, const std::string& body) {
  const bool begin = path == "/api/v1/me/password-vault/begin";
  if ((!begin && path != "/api/v1/me/password-vault/step") ||
      body.size() > (begin ? 1024u : 90u * 1024u)) {
    return false;
  }
  auto fields = base::JSONReader::ReadDict(body, base::JSON_PARSE_RFC);
  if (!fields || fields->size() != 3) {
    return false;
  }
  if (begin) {
    return fields->FindString("operation") && fields->FindString("device") &&
           fields->FindString("ke1");
  }
  return fields->FindString("flow") && fields->FindString("data") &&
         fields->FindString("signature");
}
}  // namespace

VaultTransport::VaultTransport() = default;
VaultTransport::~VaultTransport() = default;
void VaultTransport::Cancel() {
  weak_.InvalidateWeakPtrs();
  loader_.reset();
}

void VaultTransport::Post(Profile& profile,
                          std::string_view csrf,
                          std::string_view path,
                          std::string body,
                          Response callback) {
  if (loader_ || !profile.IsRegularProfile() || profile.IsGuestSession() ||
      profile.IsOffTheRecord() ||
      !GURL(AEGIS_LINK_PORTAL_ORIGIN).SchemeIs("https") || csrf.empty() ||
      !net::HttpUtil::IsValidHeaderValue(csrf) ||
      !IsProtocolFrame(path, body)) {
    std::move(callback).Run(0, {});
    return;
  }
  constexpr auto annotation =
      net::DefineNetworkTrafficAnnotation("aegis_link_password_vault", R"(
    semantics {
      sender: "Aegis Link password vault"
      description: "Verify a device or synchronize a user-selected encrypted password."
      trigger: "Native Aegis Link sign-in, periodic sync, confirmed save or autofill."
      data: "First-party session cookie, device proofs and OPAQUE messages or encrypted records."
      destination: OTHER
      destination_other: "Configured Aegis Link HTTPS portal"
    }
    policy {
      cookies_allowed: YES
      cookies_store: "Regular profile"
      setting: "The user must opt into Aegis Link password synchronization."
      policy_exception_justification: "Optional user-initiated operation."
    })");
  auto request = PortalRequest(path);
  request->method = "POST";
  request->headers.SetHeader("Origin", AEGIS_LINK_PORTAL_ORIGIN);
  request->headers.SetHeader("X-CSRF-Token", csrf);
  loader_ = network::SimpleURLLoader::Create(std::move(request), annotation);
  loader_->SetTimeoutDuration(base::Seconds(15));
  loader_->AttachStringForUpload(std::move(body), "application/json");
  loader_->DownloadToString(
      profile.GetDefaultStoragePartition()
          ->GetURLLoaderFactoryForBrowserProcess()
          .get(),
      base::BindOnce(&VaultTransport::Complete, weak_.GetWeakPtr(),
                     std::move(callback)),
      128 * 1024);
}

void VaultTransport::Complete(Response callback,
                              std::optional<std::string> body) {
  auto loader = std::move(loader_);
  const auto* info = loader->ResponseInfo();
  const int code = info && info->headers ? info->headers->response_code() : 0;
  // 证书、重定向及未知错误均不得触发重试。即使响应丢失也不在这里重发旧签名。
  switch (loader->NetError()) {
    case net::ERR_TIMED_OUT:
    case net::ERR_CONNECTION_TIMED_OUT:
    case net::ERR_NETWORK_CHANGED:
    case net::ERR_CONNECTION_CLOSED:
    case net::ERR_CONNECTION_RESET:
    case net::ERR_CONNECTION_REFUSED:
    case net::ERR_INTERNET_DISCONNECTED:
    case net::ERR_NAME_NOT_RESOLVED:
    case net::ERR_EMPTY_RESPONSE:
      if (!code || code == 200) {
        std::move(callback).Run(kUnavailable, {});
        return;
      }
  }
  if (code != 200 || !body || info->mime_type != "application/json") {
    std::move(callback).Run(code == 200 ? 0 : code, {});
    return;
  }
  std::move(callback).Run(200, std::move(*body));
}
}  // namespace aegis::link
