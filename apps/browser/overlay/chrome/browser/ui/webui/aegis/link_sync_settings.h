// Aegis Link 设置适配器。仅供已核验账号、集合开关和后台文档的原生桥调用。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SYNC_SETTINGS_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SYNC_SETTINGS_H_

#include <optional>

#include "base/values.h"
#include "build/build_config.h"

class Profile;

namespace aegis::link {

#if BUILDFLAG(IS_ANDROID)
// 仅供设置同步在 UI 线程调用。受管或不可用时不提供主页值，写入须通过快照校验。
std::optional<bool> AndroidHomeButtonForSync();
void ApplySyncedAndroidHomeButton(bool enabled);
#endif

// 读取本机可写字段或默认值。写入必须携带完整原像和新值，validate 只做预检。
// 返回空字典表示提交成功，策略变化、值非法或原像过期均返回 nullopt。
std::optional<base::DictValue> SyncSettings(Profile* profile,
                                            const base::DictValue& input);

}  // namespace aegis::link
#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SYNC_SETTINGS_H_
