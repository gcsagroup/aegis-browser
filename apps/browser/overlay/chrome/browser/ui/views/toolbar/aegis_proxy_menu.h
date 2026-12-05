// Windows 订阅菜单只消费公开快照；弹窗持有动作和文档的生命周期。
#ifndef CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_PROXY_MENU_H_
#define CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_PROXY_MENU_H_

#include <string>

#include "base/functional/callback.h"
#include "base/values.h"

class GURL;
namespace views {
class View;
}

namespace aegis::link {
// 选择回调携带生成这一行时的账号，实际授权由订阅服务重新检查。
void AppendProxyMenu(
    views::View* panel,
    const base::DictValue& state,
    const GURL& page,
    bool regular,
    bool chinese,
    base::RepeatingCallback<void(std::string, std::string)> select,
    base::RepeatingClosure website,
    base::RepeatingClosure account);
}  // namespace aegis::link
#endif
