// Windows 订阅菜单只消费公开快照；弹窗持有动作和文档的生命周期。
#ifndef CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_PROXY_MENU_H_
#define CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_PROXY_MENU_H_

#include <string>

#include "base/functional/callback.h"
#include "base/values.h"

namespace views {
class View;
}

namespace aegis::link {
// 仅当两份快照的差异限于测速时更新原控件；其余变化由调用者重建菜单。
bool UpdateLatencyOnly(views::View* panel,
                       const base::DictValue& previous,
                       const base::DictValue& current);
// 选择和测速回调均携带生成菜单时的账号，实际授权由订阅服务重新检查。
// 仅用于普通窗口。返回当前域名的本地分流结果，未就绪时不推断出口。
std::u16string AppendProxyMenu(
    views::View* panel,
    const base::DictValue& state,
    base::RepeatingCallback<void(std::string)> measure,
    std::u16string (*copy)(std::u16string, std::u16string, std::u16string),
    base::RepeatingCallback<void(std::string, std::string)> select,
    base::RepeatingClosure settings);
}  // namespace aegis::link
#endif
