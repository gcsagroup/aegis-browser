// 订阅只提供节点。分流、回环认证和网络服务配置均由浏览器本地生成。
#include "chrome/browser/ui/webui/aegis/link_proxy_route.h"

#include <utility>

#include "base/base64.h"
#include "base/functional/bind.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/aegis/access/access_network_context_transport.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "net/base/schemeful_site.h"
#include "net/proxy_resolution/proxy_info.h"
#include "services/network/public/mojom/network_context.mojom.h"

namespace aegis::link {
namespace {

// 新资料尚无有效 Link 快照时使用原有规则。未命中直连，不下载脚本、不上传网址。
// 同时覆盖常用站点的静态资源和登录域，避免把未知链接或内网入口交给节点。
constexpr const char* kProxyDomains[] = {"google.com",
                                         "googleapis.com",
                                         "gstatic.com",
                                         "googleusercontent.com",
                                         "gmail.com",
                                         "youtube.com",
                                         "youtu.be",
                                         "ytimg.com",
                                         "googlevideo.com",
                                         "github.com",
                                         "githubassets.com",
                                         "githubusercontent.com",
                                         "github.io",
                                         "openai.com",
                                         "chatgpt.com",
                                         "oaistatic.com",
                                         "oaiusercontent.com",
                                         "anthropic.com",
                                         "claude.ai",
                                         "claude.com",
                                         "cloudflare.com",
                                         "x.com",
                                         "twitter.com",
                                         "twimg.com",
                                         "t.co",
                                         "facebook.com",
                                         "fbcdn.net",
                                         "instagram.com",
                                         "cdninstagram.com",
                                         "whatsapp.com",
                                         "whatsapp.net",
                                         "telegram.org",
                                         "t.me",
                                         "discord.com",
                                         "discordapp.net",
                                         "reddit.com",
                                         "redd.it",
                                         "wikipedia.org",
                                         "wikimedia.org"};

void AddDomain(net::ProxyHostMatchingRules& rules, const std::string& host) {
  rules.AddAegisExactSite(host);
  rules.AddRuleFromString("*." + host);
  rules.AddRuleFromString("*." + host + ".");
}

net::ProxyConfig::ProxyRules MakeRules(bool automatic, uint16_t port,
                                       const net::ProxyHostMatchingRules& snapshot) {
  net::ProxyConfig::ProxyRules rules;
  rules.type = net::ProxyConfig::ProxyRules::Type::PROXY_LIST;
  rules.single_proxies.SetSingleProxyServer(
      net::ProxyServer::FromSchemeHostAndPort(net::ProxyServer::SCHEME_HTTP,
                                              "127.0.0.1", port));
  // 账号与凭证刷新必须独立于代理，否则节点故障可能阻断登录和撤销。
  const auto portal =
      net::SchemefulSite(GURL(AEGIS_LINK_PORTAL_ORIGIN)).GetURL();
  rules.reverse_bypass = automatic;
  if (automatic && !snapshot.rules().empty()) {
    rules.bypass_rules = snapshot;
  } else if (automatic) {
    for (const char* domain : kProxyDomains) {
      if (!portal.DomainIs(domain))
        AddDomain(rules.bypass_rules, domain);
    }
  } else {
    AddDomain(rules.bypass_rules, std::string(portal.host()));
    for (const char* suffix : {"local", "lan", "home.arpa", "internal"})
      AddDomain(rules.bypass_rules, suffix);
    // Chromium 自带回环和链路本地豁免，补齐私网 IP 和无域名后缀的主机。
    for (const char* pattern : {"<local>", "10.0.0.0/8", "172.16.0.0/12",
                                "192.168.0.0/16", "100.64.0.0/10", "fc00::/7"})
      rules.bypass_rules.AddRuleFromString(pattern);
  }
  return rules;
}

}  // namespace

ProxyRoute::ProxyRoute(Profile* profile) : profile_(profile) {}
ProxyRoute::~ProxyRoute() = default;

void ProxyRoute::SetAutomaticRules(net::ProxyHostMatchingRules&& rules) {
  automatic_ = std::move(rules);
  if (mode_ == "auto")
    Publish(endpoint_ ? &*endpoint_ : nullptr);
}

bool ProxyRoute::Matches(const GURL& url) const {
  if (mode_ == "direct" || !url.SchemeIsHTTPOrHTTPS())
    return false;
  net::ProxyInfo info;
  rules_.Apply(url, &info);
  return !info.is_direct();
}

void ProxyRoute::Apply(std::string mode, std::string outbound) {
  if (mode == mode_ && outbound == outbound_ && status_ != "error")
    return;
  // 旧探测、进程退出通知及 Mojo 确认均不得覆盖新账号或新选择。
  weak_.InvalidateWeakPtrs();
  mode_ = std::move(mode);
  outbound_ = std::move(outbound);
  status_ = "connecting";
  endpoint_.reset();
  Publish(nullptr);
  core_.reset();
  if (mode_ == "direct")
    return;
  if (outbound_.empty()) {
    status_ = "error";
    return;
  }
  core_ = std::make_unique<access::AccessLocalCoreManager>(
      access::AccessLocalCoreInput{}, outbound_);
  core_->SetStoppedCallback(
      base::BindRepeating(&ProxyRoute::Stopped, weak_.GetWeakPtr()));
  core_->Prepare(base::BindOnce(&ProxyRoute::Prepared, weak_.GetWeakPtr()));
}

void ProxyRoute::Stopped(std::string registration) {
  weak_.InvalidateWeakPtrs();
  endpoint_.reset();
  status_ = "error";
  Publish(nullptr);
}

void ProxyRoute::Prepared(access::AccessLocalCoreReady endpoint) {
  if (!endpoint.ready || !endpoint.local_credentials || !endpoint.port) {
    status_ = "error";
    return;
  }
  endpoint_ = std::move(endpoint);
  Publish(&*endpoint_);
}

void ProxyRoute::Publish(const access::AccessLocalCoreReady* endpoint) {
  auto* transport =
      access::AccessNetworkContextTransport::GetOrCreate(profile_);
  if (!transport) {
    status_ = "error";
    return;
  }
  network::mojom::CustomProxyConfigPtr config;
  if (mode_ != "direct") {
    config = network::mojom::CustomProxyConfig::New();
    // 空认证标记不可用的隧道。网络服务禁止发送 CONNECT，也没有 DIRECT 后备。
    rules_ = MakeRules(mode_ == "auto", endpoint ? endpoint->port : 1, automatic_);
    config->rules = rules_;
    config->allow_non_idempotent_methods = true;
    std::string auth;
    if (endpoint) {
      const auto& local = *endpoint->local_credentials;
      auth = "Basic " + base::Base64Encode(base::UTF16ToUTF8(
                            local.username() + u":" + local.password()));
    }
    config->connect_tunnel_headers.SetHeader(
        net::HttpRequestHeaders::kProxyAuthorization, auth);
  }
  const bool final_update = endpoint || mode_ == "direct";
  transport->SetSubscriptionConfig(
      std::move(config), base::BindOnce(
                             [](base::WeakPtr<ProxyRoute> route,
                                bool final_update, bool accepted) {
                               if (route && final_update) {
                                 route->status_ = !accepted ? "error"
                                                  : route->mode_ == "direct"
                                                      ? "direct"
                                                      : "ready";
                               }
                             },
                             weak_.GetWeakPtr(), final_update));
}
}  // namespace aegis::link
