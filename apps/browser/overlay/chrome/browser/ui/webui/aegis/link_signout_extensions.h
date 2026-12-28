// 退出确认只处理这个 WebContents 已展示、且属于当前 Aegis Link 账号的扩展。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SIGNOUT_EXTENSIONS_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SIGNOUT_EXTENSIONS_H_
#include <string>
#include "base/values.h"
namespace content { class WebContents; }
namespace aegis::link {
// 将账号同步基线的候选 ID 与当前可卸载的安装实例取交集，回传显示名称。
base::ListValue PreviewSignoutExtensions(content::WebContents*, const std::string& account,
                                         const base::ListValue* ids);
// 默认保留扩展。勾选清理时要求快照仍属于此账号。
bool SelectSignoutExtensions(content::WebContents*, const std::string& account, bool remove);
// 仅在服务端确认退出后调用；跳过已替换的实例并报告未能清理的项目。
bool FinishSignoutExtensions(content::WebContents*, const std::string& account);
}  // namespace aegis::link
#endif
