// Copyright 2026 GCSA
#include "chrome/browser/aegis/aegis_city_presets.h"

#include <algorithm>
#include <cmath>

#include "base/strings/string_util.h"
#include "base/uuid.h"
#include "base/values.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/browser/aegis/aegis_prefs.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/aegis/pref_names.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "url/gurl.h"

namespace aegis {
namespace {
const char* LibraryKey(Profile* p) {
  return p->IsOffTheRecord() ? kPrivateCityLibrary : kCityLibrary;
}

std::string HostKey(const GURL& url) {
  return std::string(base::TrimString(url.host(), ".", base::TRIM_TRAILING));
}

bool ValidText(std::string_view text) {
  return text.size() <= 256 && text.find_first_of("\r\n\t") == text.npos;
}

std::optional<CityPreset> Decode(std::string_view id, const base::Value& value) {
  const auto* dict = value.GetIfDict();
  if (!dict) return std::nullopt;
  const auto* name = dict->FindString("name");
  const auto* city = dict->FindString("city");
  const auto* language = dict->FindString("language");
  const auto* zone = dict->FindString("zone");
  if (!name || !city || !language || !zone) return std::nullopt;
  CityPreset item{std::string(id), *name, *city, *language, *zone,
                  dict->FindDouble("latitude"), dict->FindDouble("longitude")};
  return ValidateCity(item) ? std::make_optional(std::move(item)) : std::nullopt;
}
}  // namespace

const PrivacyCity* FindPrivacyCity(std::string_view id) {
  for (const auto& city : kPrivacyCities) {
    if (id == city.id)
      return &city;
  }
  return nullptr;
}

bool MatchesCityLocation(const AegisService& service, const GURL& url,
                         const PrivacyCity& city) {
  const auto pin = service.SiteGeolocationPin(url);
  return pin && std::abs(pin->latitude - city.latitude) < 0.0005 &&
         std::abs(pin->longitude - city.longitude) < 0.0005 &&
         service.SiteTimeZone(url) == city.time_zone &&
         service.SiteUserAgent(url).empty();
}

void MigrateCityLanguages(Profile* profile, AegisService& service) {
  // 渲染进程也直接读取偏好字典，须在首次导航前更新旧内置城市的精确主机规则。
  // 自定义预设、手动语言、继承的主域规则和已经带地区的值都保持原样。
  if (profile->IsOffTheRecord())
    return;
  for (const auto [host, value] :
       profile->GetPrefs()->GetDict(prefs::kSitePrivacyPresets)) {
    const auto* city = value.is_string() ? FindPrivacyCity(value.GetString()) : nullptr;
    if (!city)
      continue;
    const GURL url("https://" + std::string(host) + "/");
    if (!url.is_valid() || url.host() != host)
      continue;
    const auto language = service.HostContentLanguage(url);
    if (language && language->size() == 2 &&
        std::string_view(city->language).starts_with(*language) &&
        MatchesCityLocation(service, url, *city)) {
      service.SetHostContentLanguage(url, std::string(city->language));
    }
  }
}

bool ValidateCity(CityPreset& item) {
  if (!ValidText(item.city) || !ValidText(item.name) ||
      (item.language != "inherit" && !item.language.empty() &&
       std::ranges::none_of(AegisService::kSiteLanguages, [&](const auto& lang) {
         return lang.tag == item.language;
       }))) {
    return false;
  }
  if (!item.zone.empty()) {
    const auto canonical = CanonicalTimeZone(item.zone);
    if (canonical.empty()) return false;
    item.zone = canonical;
  }
  if (item.latitude.has_value() != item.longitude.has_value()) return false;
  if (item.latitude) {
    if (!std::isfinite(*item.latitude) || !std::isfinite(*item.longitude) ||
        std::abs(*item.latitude) > 90 || std::abs(*item.longitude) > 180) return false;
    // 站点坐标按六位小数保存，库中的比较使用相同精度。
    item.latitude = std::round(*item.latitude * 1e6) / 1e6;
    item.longitude = std::round(*item.longitude * 1e6) / 1e6;
  }
  return true;
}

std::vector<CityPreset> SavedCities(Profile* profile) {
  std::vector<CityPreset> result;
  const auto* items = profile->GetPrefs()->GetDict(LibraryKey(profile)).FindDict("items");
  if (items) {
    for (const auto [id, value] : *items) {
      if (auto item = Decode(id, value)) result.push_back(std::move(*item));
    }
  }
  std::ranges::sort(result, {}, &CityPreset::name);
  return result;
}

bool SaveCity(Profile* profile, CityPreset item) {
  if (item.name.empty() || !ValidateCity(item)) return false;
  ScopedDictPrefUpdate update(profile->GetPrefs(), LibraryKey(profile));
  auto* items = update->EnsureDict("items");
  if (item.id.empty()) {
    item.id = base::Uuid::GenerateRandomV4().AsLowercaseString();
  } else if (!items->contains(item.id)) {
    // 编辑窗口打开期间，另一个窗口可能已经删除此项。
    return false;
  }
  base::DictValue dict;
  dict.Set("name", item.name);
  dict.Set("city", item.city);
  dict.Set("language", item.language);
  dict.Set("zone", item.zone);
  if (item.latitude) {
    dict.Set("latitude", *item.latitude);
    dict.Set("longitude", *item.longitude);
  }
  items->Set(item.id, std::move(dict));
  return true;
}

bool RemoveCity(Profile* profile, std::string_view id) {
  ScopedDictPrefUpdate update(profile->GetPrefs(), LibraryKey(profile));
  auto* items = update->FindDict("items");
  return items && items->Remove(id);
}

CityPreset CurrentCity(Profile* profile, AegisService* service, const GURL& url) {
  CityPreset result;
  result.language = service->HostContentLanguage(url).value_or("inherit");
  result.zone = service->SiteTimeZone(url);
  if (auto pin = service->SiteGeolocationPin(url)) {
    result.latitude = pin->latitude;
    result.longitude = pin->longitude;
  }
  if (service->SitePrivacyPreset(url) == "custom") {
    const auto& library = profile->GetPrefs()->GetDict(LibraryKey(profile));
    const auto* sites = library.FindDict("sites");
    const auto* entry = sites ? sites->FindDict(HostKey(url)) : nullptr;
    if (entry) {
      if (const auto* city = entry->FindString("city")) result.city = *city;
      if (const auto* id = entry->FindString("id")) {
        const auto* items = library.FindDict("items");
        const auto* value = items ? items->Find(*id) : nullptr;
        auto item = value ? Decode(*id, *value) : std::nullopt;
        // 根主机没有主域可继承，Service 用空字符串表示浏览器语言。
        const bool language_matches = item && (item->language == result.language ||
            (item->language == "inherit" && result.language.empty() &&
             !AegisService::CanInheritSiteContentLanguage(url)));
        if (item && item->zone == result.zone && item->city == result.city &&
            language_matches && item->latitude == result.latitude &&
            item->longitude == result.longitude) {
          result.id = *id;
          result.name = item->name;
        }
      }
    }
  }
  return result;
}

bool ApplyCity(Profile* profile, AegisService* service, const GURL& url,
               CityPreset item) {
  if (!url.SchemeIsHTTPOrHTTPS() || !ValidateCity(item)) return false;
  // 先验证完整输入；只应用环境三项，使用坐标仍取决于本站定位权限。
  std::optional<AegisService::GeolocationPin> pin;
  if (item.latitude) pin = AegisService::GeolocationPin{*item.latitude, *item.longitude};
  if (!service->SetSiteTimeZone(url, item.zone) ||
      !service->SetHostContentLanguage(url, item.language == "inherit"
           ? std::nullopt : std::make_optional(item.language)) ||
      !service->SetSiteGeolocationPin(url, pin) ||
      !service->SetSitePrivacyPreset(url, "custom")) return false;
  ScopedDictPrefUpdate update(profile->GetPrefs(), LibraryKey(profile));
  auto* sites = update->EnsureDict("sites");
  base::DictValue entry;
  entry.Set("city", item.city);
  entry.Set("id", item.id);
  sites->Set(HostKey(url), std::move(entry));
  return true;
}

void ForgetCitySelection(Profile* profile, const GURL& url) {
  ScopedDictPrefUpdate update(profile->GetPrefs(), LibraryKey(profile));
  if (auto* sites = update->FindDict("sites")) sites->Remove(HostKey(url));
}
}  // namespace aegis
