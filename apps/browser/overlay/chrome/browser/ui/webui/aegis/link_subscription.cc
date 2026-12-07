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
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_node_latency.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_proxy_route.h"
#include "chrome/browser/ui/webui/aegis/link_rules.h"
#include "chrome/common/aegis/link_account.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/storage_partition.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "net/base/load_flags.h"
#include "net/cookies/cookie_change_dispatcher.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "url/origin.h"

namespace aegis::link {
namespace {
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
  net::HostPortPair target;
};

// 不导入服务器提供的 JSON 配置、路径或路由，只从已校验的字段构造固定协议。
std::optional<Node> ParseNode(const base::DictValue& row) {
  auto name = Field(row, "name");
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
  // 本入口只支持 Vision，门户统一附加的协议名会挤掉菜单中的地区或线路名。
  // 只移除完整后缀；实际选择和授权始终按入站 ID，不依赖展示名称。
  constexpr std::string_view suffix = " · VLESS + REALITY + Vision";
  if (name.ends_with(suffix) && name.size() > suffix.size())
    name.resize(name.size() - suffix.size());
  return Node{std::move(name), std::move(*json),
              net::HostPortPair(host, static_cast<uint16_t>(port))};
}

// 全部回调在 UI 序列执行。换号销毁 loader，旧响应不能再恢复上一账号的核心。
class Subscription final : public base::SupportsUserData::Data,
                           public network::mojom::CookieChangeListener {
 public:
  explicit Subscription(Profile* profile) : profile_(profile) {
    rule_version_ = RestoreRules(profile, route_);
  }

  void Bind(const std::string& account) {
    if (account_ == account)
      return;
    timer_.Stop();
    listener_.reset();
    loader_.reset();
    rule_loader_.reset();
    latency_.reset();
    nodes_.clear();
    node_.clear();
    preferred_mode_ = "auto";
    failed_ = false;
    account_ = account;
    route_.Apply("direct", "");
    if (account.empty())
      return;
    // 旧版选节点隐含全局代理。这不是用户明确选择全局，升级只保留
    // 节点并改用自动；更早的逐站裸 ID 不参与路由。所有选择都要重新鉴权。
    const auto& choices = profile_->GetPrefs()->GetDict(kProxyChoices);
    const auto key = portal_.spec() + account_;
    if (const auto* saved = choices.FindDict(key)) {
      const auto mode = Field(*saved, "mode");
      if (mode == "direct" || mode == "global")
        preferred_mode_ = mode;
      node_ = Field(*saved, "node");
    } else if (const auto* legacy = choices.FindString(key)) {
      if (*legacy == "@direct")
        preferred_mode_ = "direct";
      else if (legacy->starts_with("@node:"))
        node_ = *legacy;
    }
    profile_->GetDefaultStoragePartition()
        ->GetCookieManagerForBrowserProcess()
        ->AddCookieChangeListener(portal_, std::nullopt,
                                  listener_.BindNewPipeAndPassRemote());
    listener_.set_disconnect_handler(base::BindOnce(
        &Subscription::Bind, base::Unretained(this), std::string()));
    Refresh();
  }

  // 原生菜单与代理页共用公开状态和选择入口，过期账号的点击不能修改新会话。
  base::DictValue Action(const std::string& account,
                         const base::DictValue& input) {
    if (account.empty() || account != account_ ||
        Field(input, "account") != account_)
      return {};
    if (input.FindBool("refresh").value_or(false) && !loader_)
      Refresh();
    // 每次只写一个字段，其他窗口切换过的模式或节点不能被旧页面覆盖。
    const auto* mode = input.FindString("mode");
    const auto* node = input.FindString("node");
    if (mode && !node && !mode->starts_with("@node:"))
      Select(account, *mode);
    if (node && !mode && nodes_.contains(*node))
      Select(account, *node);
    return Snapshot(GURL());
  }

  // 模式与节点 ID 使用不相交的命名空间；选择节点绝不能提升代理范围。
  void Select(const std::string& account, const std::string& choice) {
    if (account.empty() || account != account_)
      return;
    if (nodes_.contains(choice)) {
      node_ = choice;
    } else if (choice == "direct" ||
               (!nodes_.empty() && (choice == "auto" || choice == "global"))) {
      preferred_mode_ = choice;
    } else {
      return;
    }
    Save();
    Apply();
  }

  // 只有原生菜单能发起测试。入口不接受地址、端口或凭据，重入复用进行中的批次。
  void TestLatency(const std::string& owner) {
    if (owner.empty() || owner != account_ || nodes_.empty() ||
        (latency_ && latency_->running()))
      return;
    latency_ = std::make_unique<NodeLatency>(profile_, Targets());
  }

  // 仅向本资料的原生面板公开耗时，不进入 WebUI、偏好或门户请求。
  base::DictValue MenuState(const GURL& url) const {
    auto state = Snapshot(url);
    if (latency_) {
      state.Set("latencies", latency_->results().Clone());
      state.Set("testing", latency_->running());
    }
    return state;
  }

  base::DictValue Snapshot(const GURL& url) const {
    base::ListValue labels;
    for (const auto& [id, node] : nodes_)
      labels.Append(base::DictValue().Set("id", id).Set("name", node.name));
    return base::DictValue()
        .Set("account", account_)
        .Set("nodes", std::move(labels))
        .Set("mode", route_.mode())
        .Set("node", nodes_.empty() ? "" : node_)
        .Set("matched", route_.Matches(url))
        .Set("status", route_.status())
        .Set("loading", !!loader_)
        .Set("failed", failed_);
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

  NodeLatency::Targets Targets() const {
    NodeLatency::Targets targets;
    for (const auto& [id, node] : nodes_)
      targets.emplace(id, NodeLatency::Target{node.target, node.config});
    return targets;
  }

  void Save() {
    ScopedDictPrefUpdate(profile_->GetPrefs(), kProxyChoices)
        ->Set(
            portal_.spec() + account_,
            base::DictValue().Set("mode", preferred_mode_).Set("node", node_));
  }

  void Apply() {
    if (preferred_mode_ == "direct" || (!failed_ && nodes_.empty())) {
      // 直连时切换节点只保存偏好，不启动核心。确认没有授权时也立即直连。
      route_.Apply("direct", "");
    } else if (failed_) {
      // 未核验时不使用旧凭证，仅阻止此前有效模式下需走代理的请求。
      route_.Apply(route_.mode(), "");
    } else {
      route_.Apply(preferred_mode_, nodes_.at(node_).config);
    }
  }

  // 两个入口均绑定同一会话和固定门户，不跟随重定向或附带访问目标。
  std::unique_ptr<network::ResourceRequest> PortalRequest(const char* path) {
    auto request = std::make_unique<network::ResourceRequest>();
    auto origin = url::Origin::Create(portal_);
    request->url = portal_.Resolve(path);
    request->headers.SetHeader("X-Aegis-Browser-Account", account_);
    request->load_flags = net::LOAD_DISABLE_CACHE;
    request->redirect_mode = network::mojom::RedirectMode::kError;
    request->credentials_mode = network::mojom::CredentialsMode::kInclude;
    request->request_initiator = origin;
    request->site_for_cookies = net::SiteForCookies::FromOrigin(origin);
    request->trusted_params.emplace();
    request->trusted_params->isolation_info =
        net::IsolationInfo::CreateForInternalRequest(origin);
    return request;
  }

  void Refresh() {
    timer_.Stop();
    auto request = PortalRequest("/api/v1/me/browser-proxies");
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

  // 确认无授权时直连。超时或坏响应只撤回凭证，不将已代理的请求泄漏到直连。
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
    std::string first;
    failed_ = !list;
    if (list) {
      for (const auto& item : *list) {
        const auto* row = item.GetIfDict();
        auto node = row ? ParseNode(*row) : std::nullopt;
        const auto id = row ? Field(*row, "id") : "";
        if (!node || id.empty() || id.size() > 13 ||
            !base::ContainsOnlyChars(id, kAlphaNum) ||
            !nodes_.emplace("@node:" + id, std::move(*node)).second) {
          nodes_.clear();
          failed_ = true;
          break;
        }
        if (first.empty())
          first = "@node:" + id;
      }
    }
    // 节点撤销、同 ID 更换地址或密钥或授权失败时取消测试和旧结果。
    if (latency_ && latency_->targets() != Targets())
      latency_.reset();
    // 初次授权或节点移除时选服务端首项；列表重排不改变已选出口。
    if (!nodes_.empty() && !nodes_.contains(node_)) {
      node_ = std::move(first);
      Save();
    }
    Apply();
    // 旧门户无版本头时继续使用现有规则。无可用节点不下载规则。
    if (!nodes_.empty()) {
      SyncRules(info->headers->GetNormalizedHeader(kRuleVersionHeader).value_or(""));
    } else {
      rule_loader_.reset();
    }
    // 空订阅也定期复核，购买或恢复服务后无需重新登录。
    timer_.Start(FROM_HERE, base::Seconds(60), this, &Subscription::Refresh);
  }

  // 授权复核与规则下载独立。版本改变时取消旧请求，失败等下次复核再试。
  void SyncRules(const std::string& version) {
    if (rule_loader_ && pending_version_ == version)
      return;
    rule_loader_.reset();
    if (!ValidRuleVersion(version) || version == rule_version_)
      return;
    pending_version_ = version;
    constexpr auto annotation = net::DefineNetworkTrafficAnnotation(
        "aegis_link_proxy_rules", R"(
        semantics { sender: "Aegis subscription" description: "Download domain rules."
          trigger: "The subscribed portal advertises a new rule version."
          data: "Session cookie and account ID. No browsing targets."
          destination: OTHER destination_other: "Configured Aegis Link portal" }
        policy { cookies_allowed: YES cookies_store: "Regular profile"
          setting: "Sign out to stop." policy_exception_justification: "Account feature" })");
    rule_loader_ = network::SimpleURLLoader::Create(
        PortalRequest("/api/v1/me/browser-rules"), annotation);
    rule_loader_->SetTimeoutDuration(base::Seconds(15));
    rule_loader_->DownloadToString(
        profile_->GetDefaultStoragePartition()->GetURLLoaderFactoryForBrowserProcess().get(),
        base::BindOnce(&Subscription::RulesReceived, base::Unretained(this)),
        kMaxRuleBytes);
  }

  void RulesReceived(std::optional<std::string> body) {
    auto loader = std::move(rule_loader_);
    const auto* info = loader->ResponseInfo();
    if (body && info && info->headers && info->headers->response_code() == 200 &&
        info->headers->GetNormalizedHeader(kRuleVersionHeader) == pending_version_ &&
        InstallRules(profile_, route_, pending_version_, *body)) {
      rule_version_ = pending_version_;
    }
  }

  raw_ptr<Profile> profile_;
  const GURL portal_{AEGIS_LINK_PORTAL_ORIGIN};
  std::string account_;
  std::string preferred_mode_ = "auto";
  std::string node_;
  ProxyRoute route_{profile_};
  std::map<std::string, Node> nodes_;
  std::unique_ptr<NodeLatency> latency_;
  bool failed_ = false;
  base::OneShotTimer timer_;
  mojo::Receiver<network::mojom::CookieChangeListener> listener_{this};
  std::unique_ptr<network::SimpleURLLoader> loader_;
  std::string rule_version_;
  std::string pending_version_;
  std::unique_ptr<network::SimpleURLLoader> rule_loader_;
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

base::DictValue ProxyMenuState(Profile* profile, const GURL& url) {
  auto* service = Get(profile);
  return service ? service->MenuState(url)
                 : base::DictValue().Set("mode", "direct");
}

void TestProxyLatency(Profile* profile, const std::string& account) {
  if (!profile->IsRegularProfile() || profile->IsOffTheRecord())
    return;
  if (auto* service = Get(profile))
    service->TestLatency(account);
}

void SelectProxy(Profile* profile,
                 const std::string& account,
                 const std::string& choice) {
  if (auto* service = Get(profile))
    service->Select(account, choice);
}

base::DictValue ProxyAction(Profile* profile,
                            const std::string& account,
                            const base::DictValue& input) {
  auto* service = Get(profile);
  return service ? service->Action(account, input) : base::DictValue();
}
}  // namespace aegis::link
