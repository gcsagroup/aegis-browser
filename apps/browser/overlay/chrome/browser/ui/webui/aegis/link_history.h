// 普通 Profile 的历史记录通过异步 HistoryService 读取。查询和应用都受 WebUI
// 生命周期约束。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_HISTORY_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_HISTORY_H_
#include "base/task/cancelable_task_tracker.h"
#include "chrome/browser/ui/webui/aegis/link_collections.h"
#include "components/history/core/browser/history_types.h"
namespace aegis::link {
// 生成原生可同步访问与本机正在打开的普通标签；接收其他设备标签不会导航当前窗口。
ProfileResult HistoryData(Profile*,
                          const base::DictValue&,
                          const history::QueryResults&,
                          base::CancelableTaskTracker*);
}  // namespace aegis::link
#endif
