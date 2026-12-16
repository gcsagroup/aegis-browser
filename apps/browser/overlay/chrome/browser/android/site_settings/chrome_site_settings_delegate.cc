// Copyright 2024 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include <algorithm>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "base/android/jni_array.h"
#include "base/android/jni_string.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#include "chrome/browser/file_system_access/chrome_file_system_access_permission_context.h"
#include "chrome/browser/file_system_access/file_system_access_permission_context_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "url/gurl.h"
#include "url/origin.h"

// Must come after all headers that specialize FromJniType() / ToJniType().
#include "chrome/android/chrome_jni_headers/ChromeSiteSettingsDelegate_jni.h"

static std::vector<std::string>
JNI_ChromeSiteSettingsDelegate_GetOriginsWithFileSystemAccessGrants(
    JNIEnv* env,
    const jni_zero::JavaRef<jobject>& j_profile) {
  Profile* profile = Profile::FromJavaObject(j_profile);
  std::vector<std::string> result;
  auto* context =
      FileSystemAccessPermissionContextFactory::GetForProfileIfExists(profile);
  if (context) {
    std::set<url::Origin> origins = context->GetOriginsWithGrants();
    for (const auto& origin : origins) {
      result.push_back(origin.Serialize());
    }
  }
  return result;
}

static jni_zero::ScopedJavaLocalRef<jobjectArray>
JNI_ChromeSiteSettingsDelegate_GetFileSystemAccessGrants(
    JNIEnv* env,
    const jni_zero::JavaRef<jobject>& j_profile,
    const std::string& origin) {
  Profile* profile = Profile::FromJavaObject(j_profile);
  std::vector<std::string> paths;
  std::vector<std::string> display_names;
  auto* context =
      FileSystemAccessPermissionContextFactory::GetForProfileIfExists(profile);
  if (context) {
    ChromeFileSystemAccessPermissionContext::Grants grants =
        context->ConvertObjectsToGrants(
            context->GetGrantedObjects(url::Origin::Create(GURL(origin))));
    for (const content::PathInfo& grant : grants.file_write_grants) {
      paths.push_back(grant.path.value());
      display_names.push_back(grant.display_name);
    }
    for (const content::PathInfo& grant : grants.directory_write_grants) {
      paths.push_back(grant.path.value());
      display_names.push_back(grant.display_name);
    }

    std::ranges::sort(grants.file_write_grants);
    for (const content::PathInfo& grant : grants.file_read_grants) {
      if (!std::ranges::binary_search(grants.file_write_grants, grant)) {
        paths.push_back(grant.path.value());
        display_names.push_back(grant.display_name);
      }
    }

    std::ranges::sort(grants.directory_write_grants);
    for (const content::PathInfo& grant : grants.directory_read_grants) {
      if (!std::ranges::binary_search(grants.directory_write_grants, grant)) {
        paths.push_back(grant.path.value());
        display_names.push_back(grant.display_name);
      }
    }
  }
  return base::android::ToJavaArrayOfStringArray(
      env, std::vector<std::vector<std::string>>(
               {std::move(paths), std::move(display_names)}));
}

namespace {

struct AegisEnvironmentCity {
  const char* id;
  const char* time_zone;
  const char* language;
  double latitude;
  double longitude;
};

constexpr AegisEnvironmentCity kAegisEnvironmentCities[] = {
    {"shanghai", "Asia/Shanghai", "zh-CN", 31.230, 121.474},
    {"taipei", "Asia/Taipei", "zh-TW", 25.033, 121.565},
    {"tokyo", "Asia/Tokyo", "ja-JP", 35.681, 139.767},
    {"seoul", "Asia/Seoul", "ko-KR", 37.566, 126.978},
    {"singapore", "Asia/Singapore", "en-SG", 1.352, 103.820},
    {"london", "Europe/London", "en-GB", 51.507, -0.128},
    {"paris", "Europe/Paris", "fr-FR", 48.857, 2.352},
    {"berlin", "Europe/Berlin", "de-DE", 52.520, 13.405},
    {"cairo", "Africa/Cairo", "en-EG", 30.044, 31.236},
    {"johannesburg", "Africa/Johannesburg", "en-ZA", -26.205, 28.050},
    {"new_york", "America/New_York", "en-US", 40.713, -74.006},
    {"los_angeles", "America/Los_Angeles", "en-US", 34.052, -118.244},
    {"mexico_city", "America/Mexico_City", "es-MX", 19.433, -99.133},
    {"sydney", "Australia/Sydney", "en-AU", -33.869, 151.209},
};

const AegisEnvironmentCity* FindAegisEnvironmentCity(std::string_view id) {
  for (const auto& city : kAegisEnvironmentCities) {
    if (id == city.id) {
      return &city;
    }
  }
  return nullptr;
}

}  // namespace

static std::string JNI_ChromeSiteSettingsDelegate_GetAegisSiteEnvironment(
    JNIEnv* env,
    const jni_zero::JavaRef<jobject>& j_profile,
    const std::string& url) {
  Profile* profile = Profile::FromJavaObject(j_profile);
  auto* service = profile ? aegis::AegisServiceFactory::GetForProfile(profile) : nullptr;
  return service ? service->SitePrivacyPreset(GURL(url)) : std::string();
}

static jboolean JNI_ChromeSiteSettingsDelegate_SetAegisSiteEnvironment(
    JNIEnv* env,
    const jni_zero::JavaRef<jobject>& j_profile,
    const std::string& url_text,
    const std::string& preset) {
  Profile* profile = Profile::FromJavaObject(j_profile);
  auto* service = profile ? aegis::AegisServiceFactory::GetForProfile(profile) : nullptr;
  const GURL url(url_text);
  if (!service || !url.SchemeIsHTTPOrHTTPS()) {
    return false;
  }
  if (preset == "device") {
    service->SetSiteTimeZone(url, std::nullopt);
    service->SetHostContentLanguage(url, std::nullopt);
    service->SetSiteGeolocationPin(url, std::nullopt);
    service->SetSiteUserAgent(url, std::nullopt);
    (void)service->SetFingerprintGuardDisabledForHost(url, false);
    service->SetSitePrivacyPreset(url, "device");
    return true;
  }
  const AegisEnvironmentCity* city = FindAegisEnvironmentCity(preset);
  if (!city) {
    return false;
  }
  service->SetSiteTimeZone(url, city->time_zone);
  service->SetHostContentLanguage(url, std::string(city->language));
  service->SetSiteGeolocationPin(
      url, aegis::AegisService::GeolocationPin{city->latitude, city->longitude});
  service->SetSiteUserAgent(url, std::nullopt);
  (void)service->SetFingerprintGuardDisabledForHost(url, true);
  service->SetSitePrivacyPreset(url, city->id);
  return true;
}

static void JNI_ChromeSiteSettingsDelegate_RevokeFileSystemAccessGrant(
    JNIEnv* env,
    const jni_zero::JavaRef<jobject>& j_profile,
    const std::string& origin,
    const std::string& file) {
  Profile* profile = Profile::FromJavaObject(j_profile);
  auto* context =
      FileSystemAccessPermissionContextFactory::GetForProfileIfExists(profile);
  if (context) {
    context->RevokeGrant(url::Origin::Create(GURL(origin)),
                         base::FilePath(file));
  }
}

DEFINE_JNI(ChromeSiteSettingsDelegate)
