// 原生数据适配器只读写由用户明确选择的类别；地址限普通自动填充资料，付款和凭据不进入同步。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_COLLECTIONS_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_COLLECTIONS_H_
#include <string_view>
#include "base/types/expected.h"
#include "base/values.h"
class Profile;
namespace aegis::link {
using ProfileResult = base::expected<base::Value, const char*>;
// 写入需要与读取时相同的本地前像，防止覆盖同步期间发生的用户修改。
ProfileResult PersonalData(Profile*, std::string_view, const base::DictValue&);
ProfileResult SoftwareData(Profile*, std::string_view, const base::DictValue&);
}  // namespace aegis::link
#endif
