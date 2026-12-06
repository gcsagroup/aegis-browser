// 测量浏览器到订阅节点的 TCP 建连耗时，不经过当前代理，不发应用数据。
#include "chrome/browser/ui/webui/aegis/link_node_latency.h"

#include <optional>
#include <utility>
#include "base/functional/bind.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "content/public/browser/storage_partition.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/base/address_list.h"
#include "net/base/net_errors.h"
#include "net/base/network_anonymization_key.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/simple_host_resolver.h"
#include "services/network/public/mojom/network_context.mojom.h"
#include "services/network/public/mojom/tcp_socket.mojom.h"
#include "url/gurl.h"

namespace aegis::link {

// DNS 与连接共享五秒上限，报告值只计连接阶段。每个探测拥有独立的取消边界。
class NodeLatency::Probe {
 public:
  void Start(Profile* profile,
             const net::HostPortPair& target,
             base::OnceCallback<void(base::Value)> done) {
    done_ = std::move(done);
    timeout_.Start(FROM_HERE, base::Seconds(5),
                   base::BindOnce(&Probe::Finish, weak_.GetWeakPtr(),
                                  base::Value("timeout")));
    resolver_ = network::SimpleHostResolver::Create(
        profile->GetDefaultStoragePartition()->GetNetworkContext());
    resolver_->ResolveHost(
        network::mojom::HostResolverHost::NewHostPortPair(target),
        net::NetworkAnonymizationKey::CreateTransient(), nullptr,
        base::BindOnce(&Probe::Resolved, weak_.GetWeakPtr(), profile, target));
  }

 private:
  void Resolved(Profile* profile,
                const net::HostPortPair& target,
                int result,
                const net::ResolveErrorInfo&,
                const net::AddressList& addresses,
                const net::HostResolverEndpointResults&) {
    if (result != net::OK || addresses.empty()) {
      Finish(base::Value("failed"));
      return;
    }
    // 固定已核验的 IP 和订阅端口，防止二次解析或恶意订阅探测内网。
    // 仅本机开发门户允许明确写为 127.0.0.1 的回环测试节点。
    const bool local_test =
        GURL(AEGIS_LINK_PORTAL_ORIGIN).host() == "localhost" &&
        target.host() == "127.0.0.1";
    net::AddressList allowed;
    for (const auto& endpoint : addresses) {
      const auto& ip = endpoint.address();
      if ((ip.IsValid() && ip.IsPubliclyRoutable() && !ip.IsMulticast()) ||
          (local_test && ip.IsLoopback()))
        allowed.push_back(net::IPEndPoint(ip, target.port()));
    }
    if (allowed.empty()) {
      Finish(base::Value("blocked"));
      return;
    }
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("aegis_link_node_latency", R"(
        semantics { sender: "Aegis node latency" description: "Measure TCP connection time."
          trigger: "User selects Test in the shield menu."
          data: "TCP handshake only. No credentials, cookies or browsing targets."
          destination: OTHER destination_other: "Authorized subscription nodes" }
        policy { cookies_allowed: NO setting: "Manual action only."
          policy_exception_justification: "User initiated diagnostic" })");
    auto* network = profile->GetDefaultStoragePartition()->GetNetworkContext();
    start_ = base::TimeTicks::Now();
    network->CreateTCPConnectedSocket(
        std::nullopt, allowed, nullptr,
        net::MutableNetworkTrafficAnnotationTag(annotation),
        socket_.BindNewPipeAndPassReceiver(), mojo::NullRemote(),
        base::BindOnce(&Probe::Connected, weak_.GetWeakPtr()));
  }

  void Connected(int result,
                 const std::optional<net::IPEndPoint>&,
                 const std::optional<net::IPEndPoint>&,
                 mojo::ScopedDataPipeConsumerHandle,
                 mojo::ScopedDataPipeProducerHandle) {
    if (result == net::OK) {
      Finish(base::Value(static_cast<int>(
          (base::TimeTicks::Now() - start_).InMilliseconds())));
    } else {
      Finish(base::Value(result == net::ERR_TIMED_OUT ||
                                 result == net::ERR_CONNECTION_TIMED_OUT
                             ? "timeout"
                             : "failed"));
    }
  }

  // 完成回调从活动表移除本对象。弱引用使迟到的网络响应和超时互斥。
  void Finish(base::Value result) { std::move(done_).Run(std::move(result)); }

  base::OnceCallback<void(base::Value)> done_;
  std::unique_ptr<network::SimpleHostResolver> resolver_;
  mojo::Remote<network::mojom::TCPConnectedSocket> socket_;
  base::OneShotTimer timeout_;
  base::TimeTicks start_;
  base::WeakPtrFactory<Probe> weak_{this};
};

NodeLatency::NodeLatency(Profile* profile, Targets targets)
    : profile_(profile), targets_(std::move(targets)), next_(targets_.begin()) {
  // 限制并发，避免大量节点同时占用连接或扰动日常浏览。
  for (int i = 0; i < 4; ++i)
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
