// Copyright 2026 GCSA
// Intended path: chrome/browser/aegis/aegis_prefs.h

#ifndef CHROME_BROWSER_AEGIS_AEGIS_PREFS_H_
#define CHROME_BROWSER_AEGIS_AEGIS_PREFS_H_

class PrefRegistrySimple;

namespace user_prefs {
class PrefRegistrySyncable;
}

namespace aegis {

inline constexpr char kAccessCoreLogLevel[] = "aegis.access_core_log_level";

inline constexpr char kAccessPrivateCoreLogLevel[] = "aegis.access_private_core_log_level";

// 本地资料与私密会话分别取值，避免私密窗口列出普通资料的城市。
inline constexpr char kCityLibrary[] = "aegis.local_city_library";
inline constexpr char kPrivateCityLibrary[] = "aegis.private_city_library";

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry);

}  // namespace aegis

#endif  // CHROME_BROWSER_AEGIS_AEGIS_PREFS_H_
