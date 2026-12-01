// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_MAC_AEGIS_UPDATE_SPARKLE_STATUS_H_
#define CHROME_BROWSER_MAC_AEGIS_UPDATE_SPARKLE_STATUS_H_

#include <string>
#include <string_view>

namespace aegis {
struct MacUpdateSummary {
  std::string message;
  bool current;
};
// 关于页与安全检查读取同一次检查结果。调用本函数不会触发网络请求。
MacUpdateSummary GetMacUpdateSummary(std::string_view locale);
}  // namespace aegis

#endif  // CHROME_BROWSER_MAC_AEGIS_UPDATE_SPARKLE_STATUS_H_
