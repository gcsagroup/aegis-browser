// Windows 普通 Profile 的门户订阅桥。协议凭据不跨越 WebUI 边界。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SUBSCRIPTION_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SUBSCRIPTION_H_

#include <string>
#include "base/values.h"

class Profile;
namespace aegis::link {
// 只接受门户会话接口核验过的账号，空串立即撤销本地授权。
void SetProxyAccount(Profile* profile, const std::string& account);
// 账号页只可选择已授权的入站 ID、修改网站开关和读取公开状态。
base::DictValue ProxyAction(Profile* profile,
                            const std::string& account,
                            const base::DictValue& input);
}  // namespace aegis::link

#endif
