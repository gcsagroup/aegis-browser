// Copyright 2026 GCSA
// 在浏览器侧读取 Profile 的持久化绑定。此处只查询配置，无需启动代理或显示界面。

#include "chrome/browser/aegis/access/access_strict_site_proxy_mac.h"

#include "base/values.h"
#include "chrome/browser/aegis/access/access_site_intent.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/aegis/pref_names.h"
#include "components/prefs/pref_service.h"
#include "net/base/schemeful_site.h"
#include "url/gurl.h"

namespace aegis::access {
namespace {

const base::DictValue* GetBindings(content::BrowserContext* context) {
  Profile* profile = Profile::FromBrowserContext(context);
  if (!profile || !profile->IsRegularProfile()) {
    return nullptr;
  }
  const PrefService* preferences = profile->GetPrefs();
  if (!preferences || !preferences->FindPreference(prefs::kStrictSiteProxyNodes)) {
    return nullptr;
  }
  return &preferences->GetDict(prefs::kStrictSiteProxyNodes);
}

}  // namespace

std::optional<std::string> StrictSiteProxyGroupForUrl(
    content::BrowserContext* context,
    const GURL& url) {
  const auto* bindings = GetBindings(context);
  if (!bindings) {
    return std::nullopt;
  }
  const auto host = ResolveTrustedNavigationHost(url).host;
  const auto* value = host ? bindings->Find(host->value) : nullptr;
  if (!value) {
    return std::nullopt;
  }
  // 损坏的绑定仍受保护，找不到对应的运行节点时请求会被拒绝。
  const std::string* group = value->GetIfString();
  return group && !group->empty() ? *group : "invalid-strict-site-binding";
}

bool StrictSiteProxyMayOwnSite(content::BrowserContext* context,
                               const net::SchemefulSite& site) {
  if (site.opaque()) {
    return false;
  }
  const auto* bindings = GetBindings(context);
  if (!bindings) {
    return false;
  }
  const std::string prefix = std::string(site.GetURL().scheme()) + "://";
  for (const auto [host, unused] : *bindings) {
    if (net::SchemefulSite(GURL(prefix + std::string(host))) == site) {
      return true;
    }
  }
  return false;
}

}  // namespace aegis::access
