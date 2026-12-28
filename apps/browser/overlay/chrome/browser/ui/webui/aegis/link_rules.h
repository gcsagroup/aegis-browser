// Windows 普通资料中的自动分流规则。接口只接受完整快照，不接受单站指令。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_RULES_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_RULES_H_

#include <string>
#include <string_view>

class Profile;

namespace aegis::link {
class ProxyRoute;
inline constexpr size_t kMaxRuleBytes = 512 * 1024;
inline constexpr char kRuleVersionHeader[] = "X-Aegis-Rules-Version";

// 固定版本前缀和摘要长度，拒绝未知协议。
bool ValidRuleVersion(std::string_view version);
// 只恢复同一门户的有效缓存，返回空串表示继续使用内置规则。
std::string RestoreRules(Profile* profile, ProxyRoute& route);
// 整批通过校验才更新路由与本机偏好，失败保持旧版本。
bool InstallRules(Profile* profile,
                  ProxyRoute& route,
                  const std::string& version,
                  const std::string& body);
}  // namespace aegis::link
#endif
