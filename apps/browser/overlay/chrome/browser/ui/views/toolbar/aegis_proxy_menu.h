// Windows 订阅菜单只消费公开快照；弹窗持有动作和文档的生命周期。
#ifndef CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_PROXY_MENU_H_
#define CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_PROXY_MENU_H_

#include <string>
#include <string_view>

#include "base/functional/callback.h"
#include "base/values.h"

namespace views {
class View;
}

namespace aegis::link {
// 三种候选文案只在调用时借用，返回值由菜单控件持有。
using CopyText = std::u16string (*)(std::u16string_view,
                                    std::u16string_view,
                                    std::u16string_view);

// 仅当两份快照的差异限于测速时更新原控件；其余变化由调用者重建菜单。
bool UpdateLatencyOnly(views::View* panel,
                       const base::DictValue& previous,
                       const base::DictValue& current);
// 选择和测速回调均携带生成菜单时的账号，实际授权由订阅服务重新检查。
// 普通窗口传入当前 HTTP(S) 页的主机名，其他页面传空。标题只展示可确定的自动分流结果。
// 访客菜单只提供显式登录；代理设置入口随账号显示。生成或刷新菜单不会触发导航。
void AppendProxyMenu(
    views::View* panel,
    const base::DictValue& state,
    std::string_view site_host,
    base::RepeatingCallback<void(std::string)> measure,
    CopyText copy,
    base::RepeatingCallback<void(std::string, std::string)> select,
    base::RepeatingClosure settings,
    base::RepeatingClosure sign_in);
}  // namespace aegis::link
#endif
