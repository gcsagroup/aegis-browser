// Windows 普通资料的一次手动代理 HTTPS 延迟测试。所有状态和回调都属于 UI 序列。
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
// 仅接收原生订阅服务校验的出站，销毁时取消解析并释放每个独立核心。
class NodeLatency {
 public:
  // 握手信息仅用于独立核心和判断授权是否轮换，严禁传到菜单或日志。
  struct Target {
    net::HostPortPair address;
    std::string outbound;
    bool operator==(const Target&) const = default;
  };
  using Targets = std::map<std::string, Target>;
  NodeLatency(Profile* profile, Targets targets);
  ~NodeLatency();

  // 授权地址或密钥变更后必须废弃整批结果。相同列表的例行刷新不打断测速。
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
