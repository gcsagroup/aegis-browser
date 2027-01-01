// Aegis 独立更新注册，系统安装只读写 HKLM，用户安装只读写 HKCU。
// 保持 32 位视图与原生 Windows Updater 一致，禁止借用其他浏览器的注册项。
#ifndef CHROME_INSTALL_STATIC_AEGIS_UPDATE_H_
#define CHROME_INSTALL_STATIC_AEGIS_UPDATE_H_

#include <windows.h>
#include <string>

#include "base/strings/utf_string_conversions.h"
#include "base/version.h"
#include "base/win/registry.h"

namespace aegis {
inline constexpr char kBrowserUpdateId[] =
    "{be9ee2aa-0aa9-45a5-b83b-258214a6f60c}";
inline constexpr wchar_t kBrowserUpdateKey[] =
    L"Software\\AegisBrowser\\Update\\Clients\\"
    L"{be9ee2aa-0aa9-45a5-b83b-258214a6f60c}";
// Updater 只从同一应用的 ClientState 轮询展示进度，不能写入版本登记键。
inline constexpr wchar_t kBrowserUpdateStateKey[] =
    L"Software\\AegisBrowser\\Update\\ClientState\\"
    L"{be9ee2aa-0aa9-45a5-b83b-258214a6f60c}";

// 仅返回安装事务提交后的产品版本。便携构建无注册项，禁止由关于页自行提权安装。
inline base::Version InstalledProductVersion(bool system) {
  base::win::RegKey key(system ? HKEY_LOCAL_MACHINE : HKEY_CURRENT_USER,
                        kBrowserUpdateKey, KEY_QUERY_VALUE | KEY_WOW64_32KEY);
  std::wstring value;
  if (key.ReadValue(L"pv", &value) != ERROR_SUCCESS) {
    return {};
  }
  return base::Version(base::WideToUTF8(value));
}
}  // namespace aegis
#endif  // CHROME_INSTALL_STATIC_AEGIS_UPDATE_H_
