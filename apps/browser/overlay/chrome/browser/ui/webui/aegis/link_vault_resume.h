// 原生后台同步专用，页面及普通网页登录没有直接解锁入口。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_RESUME_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_RESUME_H_

#include <string_view>
class Profile;
namespace aegis::link {
// 仅使用本次会话验证得到的字段。绑定、设备种子或服务端授权失效时保持锁定。
void ResumeVaultSession(Profile& profile,
                        std::string_view account,
                        std::string_view csrf);
}  // namespace aegis::link
#endif
