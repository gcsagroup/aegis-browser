// 原生登录与账号 WebUI 共用的会话边界，限普通 Profile 的 UI 序列。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SESSION_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SESSION_H_

#include <memory>
#include <string_view>

class Profile;
namespace base {
class DictValue;
}
namespace content {
class WebContents;
}
namespace network {
struct ResourceRequest;
}

namespace aegis::link {
// path 必须是浏览器内置的门户 API 路径，使用当前资料的第一方 Cookie。
std::unique_ptr<network::ResourceRequest> PortalRequest(std::string_view path);
// 只接受用户会话和非空 CSRF，验证通过后更新头像及订阅绑定。
bool AcceptSession(Profile* profile,
                   const base::DictValue& data,
                   bool explicit_login = false);
// 退出或身份失效时同时撤回订阅授权和展示缓存。
void ClearSession(Profile* profile);
// 仅用于已验证的原生登录，恢复首启请求或在当前标签打开新标签页。
void FinishBrowserLogin(content::WebContents* contents);
}  // namespace aegis::link
#endif
