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

struct PrivacyCity {
  const char* id;
  std::u16string_view zh;
  std::u16string_view en;
  std::u16string_view tw;
  const char* time_zone;
  const char* language;
  double latitude;
  double longitude;
};

// 工具栏和旧版站点设置升级共用同一份城市数据。
inline constexpr PrivacyCity kPrivacyCities[] = {
    {"shanghai", u"亚洲 · 上海 · 简体中文", u"Asia · Shanghai · Simplified Chinese", u"亞洲 · 上海 · 簡體中文",
     "Asia/Shanghai", "zh-CN", 31.230, 121.474},
    {"taipei", u"亚洲 · 台北 · 繁體中文", u"Asia · Taipei · Traditional Chinese", u"亞洲 · 台北 · 繁體中文",
     "Asia/Taipei", "zh-TW", 25.033, 121.565},
    {"tokyo", u"亚洲 · 东京 · 日本語", u"Asia · Tokyo · Japanese", u"亞洲 · 東京 · 日本語",
     "Asia/Tokyo", "ja-JP", 35.681, 139.767},
    {"seoul", u"亚洲 · 首尔 · 한국어", u"Asia · Seoul · Korean", u"亞洲 · 首爾 · 한국어",
     "Asia/Seoul", "ko-KR", 37.566, 126.978},
    {"singapore", u"亚洲 · 新加坡 · English", u"Asia · Singapore · English", u"亞洲 · 新加坡 · English",
     "Asia/Singapore", "en-SG", 1.352, 103.820},
    {"london", u"欧洲 · 伦敦 · English", u"Europe · London · English", u"歐洲 · 倫敦 · English",
     "Europe/London", "en-GB", 51.507, -0.128},
    {"paris", u"欧洲 · 巴黎 · Français", u"Europe · Paris · French", u"歐洲 · 巴黎 · Français",
     "Europe/Paris", "fr-FR", 48.857, 2.352},
    {"berlin", u"欧洲 · 柏林 · Deutsch", u"Europe · Berlin · German", u"歐洲 · 柏林 · Deutsch",
     "Europe/Berlin", "de-DE", 52.520, 13.405},
    {"cairo", u"非洲 · 开罗 · English", u"Africa · Cairo · English", u"非洲 · 開羅 · English",
     "Africa/Cairo", "en-EG", 30.044, 31.236},
    {"johannesburg", u"非洲 · 约翰内斯堡 · English", u"Africa · Johannesburg · English", u"非洲 · 約翰尼斯堡 · English",
     "Africa/Johannesburg", "en-ZA", -26.205, 28.050},
    {"new_york", u"北美洲 · 纽约 · English", u"North America · New York · English", u"北美洲 · 紐約 · English",
     "America/New_York", "en-US", 40.713, -74.006},
    {"los_angeles", u"北美洲 · 洛杉矶 · English", u"North America · Los Angeles · English", u"北美洲 · 洛杉磯 · English",
     "America/Los_Angeles", "en-US", 34.052, -118.244},
    {"mexico_city", u"北美洲 · 墨西哥城 · Español", u"North America · Mexico City · Spanish", u"北美洲 · 墨西哥城 · Español",
     "America/Mexico_City", "es-MX", 19.433, -99.133},
    {"sydney", u"大洋洲 · 悉尼 · English", u"Oceania · Sydney · English", u"大洋洲 · 雪梨 · English",
     "Australia/Sydney", "en-AU", -33.869, 151.209},
};

const PrivacyCity* FindPrivacyCity(std::string_view id);
bool MatchesCityLocation(const AegisService& service, const GURL& url,
                         const PrivacyCity& city);
void MigrateCityLanguages(Profile* profile, AegisService& service);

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
