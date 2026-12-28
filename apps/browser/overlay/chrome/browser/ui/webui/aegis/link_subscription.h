// Windows 普通 Profile 的门户订阅桥。协议凭据不跨越 WebUI 边界。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SUBSCRIPTION_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SUBSCRIPTION_H_

#include <string>
#include "base/values.h"

class Profile;
class GURL;
namespace aegis::link {
// 只接受门户会话接口核验过的账号，空串立即撤销本地授权。
void SetProxyAccount(Profile* profile, const std::string& account);
// 原生菜单读取模式、本页规则结果和节点名称。选择绑定打开菜单时的账号。
base::DictValue ProxyMenuState(Profile* profile, const GURL& url);
void SelectProxy(Profile* profile,
                 const std::string& account,
                 const std::string& choice);
// 仅限普通窗口的手动测速，重新核验账号，使用现有订阅节点，不修改线路。
void TestProxyLatency(Profile* profile, const std::string& account);
// 内置代理页只可读取公开状态、刷新列表或独立选择模式和已授权节点。
base::DictValue ProxyAction(Profile* profile,
                            const std::string& account,
                            const base::DictValue& input);
}  // namespace aegis::link

#endif
