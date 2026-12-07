// Windows 普通 Profile 的订阅出口。只在 UI 序列使用，不写操作系统代理设置。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_PROXY_ROUTE_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_PROXY_ROUTE_H_

#include <memory>
#include <optional>
#include <string>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/aegis/access/access_local_core_manager.h"
#include "net/proxy_resolution/proxy_config.h"

class Profile;
namespace aegis::link {

// 每次切换先收回旧认证，进程通过 HTTPS 探测且网络服务确认后才报告就绪。
class ProxyRoute {
 public:
  explicit ProxyRoute(Profile* profile);
  ~ProxyRoute();
  // direct、auto 或 global。非直连模式下空配置表示授权待复核，禁止降级。
  void Apply(std::string mode, std::string outbound);
  // 仅更新自动分流，复用当前出口，不启动或恢复已撤销的核心。
  void SetAutomaticRules(net::ProxyHostMatchingRules&& rules);
  // 与网络服务使用相同的规则，供菜单显示当前网址的路由。
  bool Matches(const GURL& url) const;
  // 网络层生效的模式。未授权时可与已保存的偏好不同。
  const std::string& mode() const { return mode_; }
  const std::string& status() const { return status_; }

 private:
  void Publish(const access::AccessLocalCoreReady* endpoint);
  void Prepared(access::AccessLocalCoreReady endpoint);
  void Stopped(std::string registration);

  raw_ptr<Profile> profile_;
  std::unique_ptr<access::AccessLocalCoreManager> core_;
  std::string outbound_;
  std::string mode_ = "direct";
  std::string status_ = "direct";
  net::ProxyConfig::ProxyRules rules_;
  net::ProxyHostMatchingRules automatic_;
  std::optional<access::AccessLocalCoreReady> endpoint_;
  base::WeakPtrFactory<ProxyRoute> weak_{this};
};

}  // namespace aegis::link
#endif
