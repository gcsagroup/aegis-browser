// 普通资料的手动测速。订阅节点使用独立核心，绝不改写网页或系统代理。
#include "chrome/browser/ui/webui/aegis/link_node_latency.h"

#include <optional>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/aegis/access/access_local_core_manager.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "content/public/browser/storage_partition.h"
#include "net/base/address_list.h"
#include "net/base/net_errors.h"
#include "net/base/network_anonymization_key.h"
#include "services/network/public/cpp/simple_host_resolver.h"
#include "services/network/public/mojom/network_context.mojom.h"
#include "url/gurl.h"

namespace aegis::link {
namespace {
// 开发门户可明确下发局域网测试节点。域名解析到内网、链路本地、
// 非标准回环写法或生产门户的私网节点一律不能借测速探测本地服务。
bool Allowed(const net::IPAddress& ip, const std::string& host) {
  if (!ip.IsValid() || ip.IsMulticast())
    return false;
  if (ip.IsPubliclyRoutable())
    return true;
  if (GURL(AEGIS_LINK_PORTAL_ORIGIN).host() != "localhost" || !ip.IsIPv4() ||
      ip.ToString() != host)
    return false;
  const auto& b = ip.bytes();
  return host == "127.0.0.1" || b[0] == 10 ||
         (b[0] == 172 && b[1] >= 16 && b[1] <= 31) ||
         (b[0] == 192 && b[1] == 168);
}
}  // namespace

// 节点 DNS、核心启动和网络检查共用上限。销毁探测即撤销迟到回调。
class NodeLatency::Probe {
 public:
  void Start(Profile* profile,
             const Target& target,
             base::OnceCallback<void(base::Value)> done) {
    done_ = std::move(done);
    timeout_.Start(FROM_HERE, base::Seconds(12),
                   base::BindOnce(&Probe::Finish, weak_.GetWeakPtr(),
                                  base::Value("timeout")));
    resolver_ = network::SimpleHostResolver::Create(
        profile->GetDefaultStoragePartition()->GetNetworkContext());
    resolver_->ResolveHost(
        network::mojom::HostResolverHost::NewHostPortPair(target.address),
        net::NetworkAnonymizationKey::CreateTransient(), nullptr,
        base::BindOnce(&Probe::Resolved, weak_.GetWeakPtr(), target));
  }

 private:
  void Resolved(const Target& target,
                int result,
                const net::ResolveErrorInfo&,
                const net::AddressList& addresses,
                const net::HostResolverEndpointResults&) {
    if (result != net::OK || addresses.empty()) {
      Finish(base::Value("dns"));
      return;
    }
    // 固定核验过的 IP，保留原 REALITY SNI，避免核心二次解析绕过限制。
    // 每族最多尝试一个地址，避免异常 DNS 答案导致反复启动进程。
    bool v4 = false, v6 = false;
    for (const auto& endpoint : addresses) {
      const auto& ip = endpoint.address();
      bool& seen = ip.IsIPv4() ? v4 : v6;
      if (!seen && Allowed(ip, target.address.host())) {
        ips_.push_back(ip.ToString());
        seen = true;
      }
    }
    if (ips_.empty()) {
      Finish(base::Value("blocked"));
      return;
    }
    // 仅解析 ParseNode 生成的固定单出站结构，不接受外部配置。
    config_ = base::JSONReader::ReadDict(target.outbound, base::JSON_PARSE_RFC);
    TryAddress();
  }

  void TryAddress() {
    auto* out = config_ ? config_->FindList("outbounds") : nullptr;
    auto* servers =
        out && out->size() == 1 && out->front().is_dict()
            ? out->front().GetDict().FindListByDottedPath("settings.vnext")
            : nullptr;
    if (!servers || servers->size() != 1 || !servers->front().is_dict()) {
      Finish(base::Value("failed"));
      return;
    }
    servers->front().GetDict().Set("address", ips_[attempt_++]);
    auto json = base::WriteJson(*config_);
    if (!json) {
      Finish(base::Value("failed"));
      return;
    }
    core_ = std::make_unique<access::AccessLocalCoreManager>(
        access::AccessLocalCoreInput{}, std::move(*json));
    // 首个地址无响应时留出另一地址族的机会。旧核心回执不能覆盖新结果。
    if (attempt_ < ips_.size())
      fallback_.Start(FROM_HERE, base::Seconds(5),
                      base::BindOnce(&Probe::TryAddress, weak_.GetWeakPtr()));
    core_->Measure(
        base::BindOnce(&Probe::Measured, weak_.GetWeakPtr(), attempt_));
  }

  void Measured(size_t attempt, std::optional<int> delay) {
    if (attempt != attempt_)
      return;
    fallback_.Stop();
    if (!delay && attempt_ < ips_.size()) {
      TryAddress();
      return;
    }
    Finish(delay ? base::Value(*delay) : base::Value("failed"));
  }

  // 回调会从活动表移除本对象，随后独立核心在自己的 IO 序列退出。
  void Finish(base::Value result) { std::move(done_).Run(std::move(result)); }

  base::OnceCallback<void(base::Value)> done_;
  std::unique_ptr<network::SimpleHostResolver> resolver_;
  std::unique_ptr<access::AccessLocalCoreManager> core_;
  std::optional<base::DictValue> config_;
  std::vector<std::string> ips_;
  size_t attempt_ = 0;
  base::OneShotTimer timeout_;
  base::OneShotTimer fallback_;
  base::WeakPtrFactory<Probe> weak_{this};
};

NodeLatency::NodeLatency(Profile* profile, Targets targets)
    : profile_(profile), targets_(std::move(targets)), next_(targets_.begin()) {
  // 限制并发，避免大量节点同时占用连接或扰动日常浏览。
  for (int i = 0; i < 2; ++i)
    StartNext();
}
NodeLatency::~NodeLatency() = default;

void NodeLatency::StartNext() {
  if (next_ == targets_.end())
    return;
  const auto& [id, target] = *next_++;
  auto& probe = active_[id];
  probe = std::make_unique<Probe>();
  probe->Start(profile_, target,
               base::BindOnce(&NodeLatency::Finish, weak_.GetWeakPtr(), id));
}

void NodeLatency::Finish(const std::string& id, base::Value result) {
  results_.Set(id, std::move(result));
  active_.erase(id);
  StartNext();
}
}  // namespace aegis::link
