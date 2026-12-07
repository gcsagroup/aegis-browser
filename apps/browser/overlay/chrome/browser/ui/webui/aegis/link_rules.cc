// 规则属于门户，不含账号或节点数据。缓存和网络内容经过同一校验路径。
#include "chrome/browser/ui/webui/aegis/link_rules.h"

#include <algorithm>
#include <utility>

#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_proxy_route.h"
#include "chrome/common/aegis/link_account.h"
#include "components/prefs/pref_service.h"
#include "crypto/hash.h"
#include "net/base/schemeful_site.h"

namespace aegis::link {
namespace {
// 摘要用于发现错版、截断和缓存损坏。来源认证依赖固定门户与正式环境的 HTTPS。
// Chromium 拷贝规则时重新解析，使用不会被规则列表分隔的 | 替换 LF。
bool ApplySnapshot(ProxyRoute& route,
                   std::string_view version,
                   std::string_view body) {
  if (!ValidRuleVersion(version) || body.size() > kMaxRuleBytes ||
      !body.ends_with('\n') || body.find('|') != body.npos ||
      base::HexEncodeLower(crypto::hash::Sha256(body)) != version.substr(3))
    return false;
  const GURL site = net::SchemefulSite(GURL(AEGIS_LINK_PORTAL_ORIGIN)).GetURL();
  std::string rule = "<aegis-link-v1:" + std::string(site.host()) + "|";
  rule.append(body);
  std::replace(rule.begin(), rule.end(), '\n', '|');
  rule += '>';
  net::ProxyHostMatchingRules checked;
  if (!checked.AddRuleFromString(rule))
    return false;
  route.SetAutomaticRules(std::move(checked));
  return true;
}
}  // namespace

bool ValidRuleVersion(std::string_view version) {
  return version.size() == 67 && version.starts_with("v1-") &&
         base::ContainsOnlyChars(version.substr(3), "0123456789abcdef");
}

std::string RestoreRules(Profile* profile, ProxyRoute& route) {
  const auto& saved = profile->GetPrefs()->GetDict(kProxyRuleCache);
  const auto* origin = saved.FindString("origin");
  const auto* version = saved.FindString("version");
  const auto* body = saved.FindString("body");
  if (!origin || *origin != AEGIS_LINK_PORTAL_ORIGIN || !version || !body ||
      !ApplySnapshot(route, *version, *body))
    return {};
  return *version;
}

bool InstallRules(Profile* profile,
                  ProxyRoute& route,
                  const std::string& version,
                  const std::string& body) {
  if (!ApplySnapshot(route, version, body))
    return false;
  profile->GetPrefs()->SetDict(kProxyRuleCache,
                               base::DictValue()
                                   .Set("origin", AEGIS_LINK_PORTAL_ORIGIN)
                                   .Set("version", version)
                                   .Set("body", body));
  return true;
}
}  // namespace aegis::link
