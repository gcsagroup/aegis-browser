// Windows 普通资料的一次手动 TCP 延迟测试。所有状态和回调都属于 UI 序列。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_NODE_LATENCY_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_NODE_LATENCY_H_

#include <map>
#include <memory>
#include <string>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/values.h"
#include "net/base/host_port_pair.h"

class Profile;

namespace aegis::link {
// 只接收已授权节点的地址，不接触认证密钥。销毁批次取消队列、解析和连接。
class NodeLatency {
 public:
  using Targets = std::map<std::string, net::HostPortPair>;
  NodeLatency(Profile* profile, Targets targets);
  ~NodeLatency();

  // 授权地址变更后必须废弃整批结果。相同列表的例行刷新不打断测速。
  const Targets& targets() const { return targets_; }
  bool running() const { return !active_.empty(); }
  // 结果以节点 ID 为键，整数为毫秒，字符串为失败原因，缺项表示仍在等待。
  const base::DictValue& results() const { return results_; }

 private:
  class Probe;
  void StartNext();
  void Finish(const std::string& id, base::Value result);

  raw_ptr<Profile> profile_;
  const Targets targets_;
  Targets::const_iterator next_;
  base::DictValue results_;
  std::map<std::string, std::unique_ptr<Probe>> active_;
  base::WeakPtrFactory<NodeLatency> weak_{this};
};
}  // namespace aegis::link
#endif
