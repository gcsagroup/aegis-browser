// 普通 Profile 的历史记录通过异步 HistoryService 读取。查询和应用都受 WebUI
// 生命周期约束。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_HISTORY_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_HISTORY_H_
#include "base/task/cancelable_task_tracker.h"
#include "chrome/browser/ui/webui/aegis/link_collections.h"
#include "components/history/core/browser/history_types.h"
namespace aegis::link {
// 读取已查询的访问记录，或在原像一致且策略允许时按精确访问时间应用差异。
ProfileResult HistoryData(Profile*,
                          const base::DictValue&,
                          const history::QueryResults&,
                          base::CancelableTaskTracker*);
}  // namespace aegis::link
#endif
