// Windows 浏览器进程持有门户凭证与订阅，生命周期限定在单个普通 Profile。
#include "chrome/browser/ui/webui/aegis/link_subscription.h"

#include <map>
#include <optional>
#include <utility>
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/raw_ptr.h"
#include "base/strings/string_util.h"
#include "base/supports_user_data.h"
#include "base/timer/timer.h"
#include "base/uuid.h"
#include "chrome/browser/aegis/access/access_site_proxy_bubble_controller.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/common/aegis/link_account.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/storage_partition.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "net/base/load_flags.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "net/base/schemeful_site.h"
#include "net/cookies/cookie_change_dispatcher.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/origin.h"

namespace aegis::link {
namespace {
using access::AccessSiteProxyBubbleController;
const char kSubscription[] = "aegis.subscription";
constexpr char kAlphaNum[] =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

std::string Field(const base::DictValue& row, std::string_view key) {
  const auto* value = row.FindString(key);
  return value ? *value : std::string();
}

struct Node {
  std::string name;
  std::string config;
};

// 不导入服务器提供的 JSON 配置、路径或路由，只从已校验的字段构造固定协议。
std::optional<Node> ParseNode(const base::DictValue& row) {
  const auto name = Field(row, "name");
  const auto host = Field(row, "host");
  const auto sni = Field(row, "server_name");
  const auto key = Field(row, "public_key");
  const auto sid = Field(row, "short_id");
  const auto uuid = Field(row, "uuid");
  const int port = row.FindInt("port").value_or(0);
  const std::string chars(kAlphaNum);
  if (name.empty() || name.size() > 512 || host.empty() || host.size() > 253 ||
      !base::ContainsOnlyChars(host, chars + ".-:") || sni.empty() ||
      sni.size() > 253 || !base::ContainsOnlyChars(sni, chars + ".-") ||
      key.size() != 43 || !base::ContainsOnlyChars(key, chars + "-_") ||
      !row.FindString("short_id") || sid.size() > 16 || sid.size() % 2 ||
      !base::ContainsOnlyChars(sid, "0123456789abcdefABCDEF") ||
      !base::Uuid::ParseCaseInsensitive(uuid).is_valid() || port <= 0 ||
      port > 65535)
    return std::nullopt;

  auto user = base::DictValue()
                  .Set("id", uuid)
                  .Set("encryption", "none")
                  .Set("flow", "xtls-rprx-vision");
  auto remote = base::DictValue()
                    .Set("address", host)
                    .Set("port", port)
                    .Set("users", base::ListValue().Append(std::move(user)));
  auto reality = base::DictValue()
                     .Set("serverName", sni)
                     .Set("publicKey", key)
                     .Set("shortId", sid)
                     .Set("fingerprint", "chrome");
  auto stream = base::DictValue()
                    .Set("network", "tcp")
                    .Set("security", "reality")
                    .Set("realitySettings", std::move(reality));
  auto outbound =
      base::DictValue()
          .Set("protocol", "vless")
          .Set("settings",
               base::DictValue().Set(
                   "vnext", base::ListValue().Append(std::move(remote))))
          .Set("streamSettings", std::move(stream));
  auto json = base::WriteJson(base::DictValue().Set(
      "outbounds", base::ListValue().Append(std::move(outbound))));
  if (!json)
    return std::nullopt;
  return Node{name, std::move(*json)};
}

// 全部回调在 UI 序列执行。换号销毁 loader，旧响应不能再恢复上一账号的核心。
class Subscription final : public base::SupportsUserData::Data,
                           public network::mojom::CookieChangeListener {
 public:
  explicit Subscription(Profile* profile) : profile_(profile) {}

  void Bind(const std::string& account) {
    if (account_ == account)
      return;
    timer_.Stop();
    listener_.reset();
    loader_.reset();
    nodes_.clear();
    loaded_ = false;
    failed_ = false;
    selected_.clear();
    account_ = account;
    Apply();
    if (account.empty())
      return;
    // 仅记住站点来源和账号对应的入站 ID，重启后重新鉴权；不保存密钥。
    const auto* previous = profile_->GetPrefs()
                               ->GetDict(kProxyChoices)
                               .FindString(portal_.spec() + account);
    if (previous)
      selected_ = *previous;
    profile_->GetDefaultStoragePartition()
        ->GetCookieManagerForBrowserProcess()
        ->AddCookieChangeListener(portal_, std::nullopt,
                                  listener_.BindNewPipeAndPassRemote());
    listener_.set_disconnect_handler(base::BindOnce(
        &Subscription::Bind, base::Unretained(this), std::string()));
    if (!selected_.empty())
      Refresh();
  }

  base::DictValue Action(const std::string& account,
                         const base::DictValue& input) {
    if (account.empty() || account != account_ ||
        Field(input, "account") != account_)
      return {};
    // 未选用订阅时后台不轮询凭据。首次打开账号页才读取节点列表。
    if ((!loaded_ || input.FindBool("refresh").value_or(false)) && !loader_)
      Refresh();
    if (const auto* id = input.FindString("select")) {
      if (!id->empty() && !nodes_.contains(*id))
        return {};
      selected_ = *id;
      ScopedDictPrefUpdate(profile_->GetPrefs(), kProxyChoices)
          ->Set(portal_.spec() + account_, *id);
      if (id->empty()) {
        timer_.Stop();
        Apply();
      } else if (!timer_.IsRunning() && !loader_) {
        // 闲置选择框中的列表可能过期。重新确认后才能启动核心。
        Refresh();
      } else {
        Apply();
      }
    }
    base::ListValue labels;
    for (const auto& [id, node] : nodes_) {
      labels.Append(base::DictValue().Set("id", id).Set("name", node.name));
    }
    auto result = base::DictValue()
                      .Set("nodes", std::move(labels))
                      .Set("selected", selected_)
                      .Set("loading", !!loader_)
                      .Set("failed", failed_);
    const auto website = Field(input, "website");
    if (website.empty())
      return result;
    // 管理入口和工具栏调用相同的网站规范化与发布流程，不接受任意匹配模式。
    GURL url(website);
    if (!url.SchemeIsHTTPOrHTTPS() || url.has_username() ||
        url.has_password() || url.HostIsIPAddress() ||
        net::registry_controlled_domains::GetDomainAndRegistry(
            url, net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES)
            .empty() ||
        net::SchemefulSite(url).GetURL().host() ==
            net::SchemefulSite(portal_).GetURL().host())
      return result;
    auto* controller = AccessSiteProxyBubbleController::GetOrCreate(profile_);
    if (!controller)
      return result;
    // 按与工具栏相同的可注册域读取，包括尚未成功发布时的错误。
    const auto root = net::SchemefulSite(url).GetURL();
    auto site = controller->SnapshotForCommittedUrl(root);
    if (!site.toggle_enabled)
      return result;
    if (auto enabled = input.FindBool("enabled")) {
      if ((*enabled && !nodes_.contains(selected_)) ||
          !controller->RequestHostProxySession(site.host, *enabled))
        return result;
      site = controller->SnapshotForCommittedUrl(root);
    }
    result.Set("site", site.host.value);
    result.Set("error", !site.failure_reason.empty());
    result.Set("reason", site.failure_reason);
    result.Set("on", site.toggle_on);
    result.Set("ready", site.connection_status ==
                            access::AccessSiteProxyConnectionStatusId::kReady);
    result.Set("connecting",
               site.connection_status ==
                   access::AccessSiteProxyConnectionStatusId::kConnecting);
    return result;
  }

 private:
  // 其他标签退出、会话覆盖或清除 Cookie 时立即撤销，不等待下次定时刷新。
  void OnCookieChange(const net::CookieChangeInfo& change) override {
    // 滑动会话的每次续期都会先 OVERWRITE，再报告插入类型。
    // 只忽略同值续期；新值 INSERTED 和真实删除仍立即撤销。
    using Cause = net::CookieChangeCause;
    if (change.cause == Cause::OVERWRITE ||
        change.cause == Cause::INSERTED_NO_CHANGE_OVERWRITE ||
        change.cause == Cause::INSERTED_NO_VALUE_CHANGE_OVERWRITE)
      return;
    if (change.cookie.Name() == "aegis_dev_user" ||
        change.cookie.Name() == "__Host-aegis_user")
      Bind("");
  }

  void Apply() {
    // 未选择订阅的开发 Profile 保持原有本地节点设置。
    if (profile_->GetPrefs()->GetDict(kProxyChoices).empty())
      return;
    auto* controller = AccessSiteProxyBubbleController::GetOrCreate(profile_);
    if (!controller)
      return;
    auto it = nodes_.find(selected_);
    if (it == nodes_.end())
      controller->SetSubscription("", "");
    else
      controller->SetSubscription(it->second.name, it->second.config);
  }

  void Refresh() {
    timer_.Stop();
    auto request = std::make_unique<network::ResourceRequest>();
    auto origin = url::Origin::Create(portal_);
    request->url = portal_.Resolve("/api/v1/me/browser-proxies");
    request->headers.SetHeader("X-Aegis-Browser-Account", account_);
    request->load_flags = net::LOAD_DISABLE_CACHE;
    request->redirect_mode = network::mojom::RedirectMode::kError;
    request->credentials_mode = network::mojom::CredentialsMode::kInclude;
    request->request_initiator = origin;
    request->site_for_cookies = net::SiteForCookies::FromOrigin(origin);
    request->trusted_params.emplace();
    request->trusted_params->isolation_info =
        net::IsolationInfo::CreateForInternalRequest(origin);
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("aegis_link_proxy_list", R"(
        semantics { sender: "Aegis subscription" description: "Check available proxy bindings."
          trigger: "While signed in to Aegis Link." data: "Account ID and session cookie."
          destination: OTHER destination_other: "Configured Aegis Link portal" }
        policy { cookies_allowed: YES cookies_store: "Regular profile"
          setting: "Sign out to stop." policy_exception_justification: "Account feature" })");
    loader_ = network::SimpleURLLoader::Create(std::move(request), annotation);
    loader_->SetTimeoutDuration(base::Seconds(10));
    loader_->DownloadToString(
        profile_->GetDefaultStoragePartition()
            ->GetURLLoaderFactoryForBrowserProcess()
            .get(),
        base::BindOnce(&Subscription::Received, base::Unretained(this)),
        512 * 1024);
  }

  // 离线、权限撤销或结构异常均撤回旧出站。短暂故障恢复后只恢复所选节点。
  void Received(std::optional<std::string> body) {
    auto loader = std::move(loader_);
    const auto* info = loader->ResponseInfo();
    const auto code =
        info && info->headers ? info->headers->response_code() : 0;
    if (code == 401 || code == 403) {
      Bind("");
      return;
    }
    auto root = code == 200 && body
                    ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC)
                    : std::nullopt;
    const auto* list = root ? root->FindList("data") : nullptr;
    nodes_.clear();
    loaded_ = true;
    failed_ = !list;
    if (list) {
      for (const auto& item : *list) {
        const auto* row = item.GetIfDict();
        auto node = row ? ParseNode(*row) : std::nullopt;
        const auto id = row ? Field(*row, "id") : "";
        if (!node || id.empty() || id.size() > 13 ||
            !base::ContainsOnlyChars(id, kAlphaNum) ||
            !nodes_.emplace(id, std::move(*node)).second) {
          nodes_.clear();
          failed_ = true;
          break;
        }
      }
    }
    Apply();
    if (!selected_.empty())
      timer_.Start(FROM_HERE, base::Seconds(60), this, &Subscription::Refresh);
  }

  raw_ptr<Profile> profile_;
  const GURL portal_{AEGIS_LINK_PORTAL_ORIGIN};
  std::string account_;
  std::string selected_;
  std::map<std::string, Node> nodes_;
  bool loaded_ = false;
  bool failed_ = false;
  base::OneShotTimer timer_;
  mojo::Receiver<network::mojom::CookieChangeListener> listener_{this};
  std::unique_ptr<network::SimpleURLLoader> loader_;
};

Subscription* Get(Profile* profile) {
  return static_cast<Subscription*>(profile->GetUserData(kSubscription));
}
}  // namespace

void SetProxyAccount(Profile* profile, const std::string& account) {
  if (!profile->IsRegularProfile() || profile->IsOffTheRecord())
    return;
  if (!Get(profile)) {
    if (account.empty())
      return;
    profile->SetUserData(kSubscription,
                         std::make_unique<Subscription>(profile));
  }
  Get(profile)->Bind(account);
}

base::DictValue ProxyAction(Profile* profile,
                            const std::string& account,
                            const base::DictValue& input) {
  auto* service = Get(profile);
  return service ? service->Action(account, input) : base::DictValue();
}
}  // namespace aegis::link
