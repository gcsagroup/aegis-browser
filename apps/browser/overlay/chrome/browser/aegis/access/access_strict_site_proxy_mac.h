// Copyright 2026 GCSA
// macOS 严格站点代理绑定的只读接口。导航和网络服务无需创建工具栏控件。

#ifndef CHROME_BROWSER_AEGIS_ACCESS_ACCESS_STRICT_SITE_PROXY_MAC_H_
#define CHROME_BROWSER_AEGIS_ACCESS_ACCESS_STRICT_SITE_PROXY_MAC_H_

#include <optional>
#include <string>

class GURL;
namespace content {
class BrowserContext;
}
namespace net {
class SchemefulSite;
}

namespace aegis::access {

// 只读取普通 Profile 已保存的精确主机绑定。调用方传入浏览器确认的 URL。
std::optional<std::string> StrictSiteProxyGroupForUrl(
    content::BrowserContext* context,
    const GURL& url);

// Worker 仅提供站点时，检查该站点是否可能包含已绑定的主机。
bool StrictSiteProxyMayOwnSite(content::BrowserContext* context,
                               const net::SchemefulSite& site);

}  // namespace aegis::access

#endif  // CHROME_BROWSER_AEGIS_ACCESS_ACCESS_STRICT_SITE_PROXY_MAC_H_
