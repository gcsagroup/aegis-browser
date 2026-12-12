// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_AEGIS_AEGIS_CITY_PRESETS_H_
#define CHROME_BROWSER_AEGIS_AEGIS_CITY_PRESETS_H_

#include <optional>
#include <string>
#include <string_view>
#include <vector>

class Profile;
class GURL;

namespace aegis {
class AegisService;

struct CityPreset {
  std::string id;
  std::string name;
  std::string city;
  std::string language;  // inherit 为继承，空字符串为浏览器语言。
  std::string zone;
  std::optional<double> latitude;
  std::optional<double> longitude;
};

std::vector<CityPreset> SavedCities(Profile* profile);
bool SaveCity(Profile* profile, CityPreset preset);
bool RemoveCity(Profile* profile, std::string_view id);
bool ValidateCity(CityPreset& preset);
// 与站点时区设置共用 ICU 规范化。无效名称返回空字符串。
std::string CanonicalTimeZone(std::string_view id);
CityPreset CurrentCity(Profile* profile, AegisService* service, const GURL& url);
bool ApplyCity(Profile* profile, AegisService* service, const GURL& url,
               CityPreset preset);
void ForgetCitySelection(Profile* profile, const GURL& url);
}  // namespace aegis
#endif  // CHROME_BROWSER_AEGIS_AEGIS_CITY_PRESETS_H_
