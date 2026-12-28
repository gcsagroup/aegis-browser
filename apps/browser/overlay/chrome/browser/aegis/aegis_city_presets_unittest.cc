// Copyright 2026 GCSA
// 使用真实的普通和私密 Profile 检查站点选择以及预设的生命周期。
#include "chrome/browser/aegis/aegis_city_presets.h"
#include "chrome/browser/aegis/aegis_prefs.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/test/base/chrome_render_view_host_test_harness.h"
#include "chrome/test/base/testing_browser_process.h"
#include "components/prefs/pref_service.h"
#include "services/network/public/cpp/weak_wrapper_shared_url_loader_factory.h"
#include "services/network/test/test_url_loader_factory.h"
#include "testing/gtest/include/gtest/gtest.h"
namespace aegis {
class DesktopCityPresetNativeTest : public ChromeRenderViewHostTestHarness {
 protected:
  void SetUp() override {
    ChromeRenderViewHostTestHarness::SetUp();
    TestingBrowserProcess::GetGlobal()->SetSharedURLLoaderFactory(
        loader_.GetSafeWeakWrapper());
  }
  void TearDown() override {
    TestingBrowserProcess::GetGlobal()->SetSharedURLLoaderFactory(nullptr);
    ChromeRenderViewHostTestHarness::TearDown();
  }
  network::TestURLLoaderFactory loader_;
};
TEST_F(DesktopCityPresetNativeTest, RegionalCityLanguages) {
  auto* service = AegisServiceFactory::GetForProfile(profile());
  ASSERT_TRUE(service);
  const GURL url("https://shop.example.test/");
  ASSERT_TRUE(service->SetSiteContentLanguage(url, "ja"));
  for (const auto& city : kPrivacyCities) {
    SCOPED_TRACE(city.id);
    const std::string tag(city.language);
    ASSERT_TRUE(service->SetSitePrivacyPreset(url, city.id));
    ASSERT_TRUE(service->SetSiteTimeZone(url, city.time_zone));
    ASSERT_TRUE(service->SetSiteGeolocationPin(
        url, AegisService::GeolocationPin{city.latitude, city.longitude}));
    ASSERT_TRUE(service->SetHostContentLanguage(
        url, tag.starts_with("zh-") ? tag : tag.substr(0, 2)));
    MigrateCityLanguages(profile(), *service);
    EXPECT_EQ(service->SiteContentLanguage(url), tag);
    EXPECT_EQ(CurrentCity(profile(), service, url).language, tag);
    EXPECT_EQ(service->SiteContentLanguage(GURL("https://docs.example.test/")), "ja");
  }
  // 手动修改后的城市、同一时区的自定义预设和显式跟随浏览器均不参与升级。
  ASSERT_TRUE(service->SetHostContentLanguage(url, "en"));
  ASSERT_TRUE(service->SetSiteTimeZone(url, "Europe/London"));
  MigrateCityLanguages(profile(), *service);
  EXPECT_EQ(service->SiteContentLanguage(url), "en");
  ASSERT_TRUE(service->SetSiteTimeZone(url, "Australia/Sydney"));
  ASSERT_TRUE(service->SetSitePrivacyPreset(url, "custom"));
  MigrateCityLanguages(profile(), *service);
  EXPECT_EQ(service->SiteContentLanguage(url), "en");
  ASSERT_TRUE(service->SetSitePrivacyPreset(url, "sydney"));
  ASSERT_TRUE(service->SetHostContentLanguage(url, ""));
  MigrateCityLanguages(profile(), *service);
  EXPECT_TRUE(service->SiteContentLanguage(url).empty());
}

TEST_F(DesktopCityPresetNativeTest, RegularCrudAndHostSelection) {
  const GURL a("https://shop.example.test/");
  const GURL b("https://docs.example.test/");
  auto* service = AegisServiceFactory::GetForProfile(profile());
  CityPreset city{"",           "东京出差",  "东京", "ja",
                  "Asia/Tokyo", 35.68112398, 139.767};
  ASSERT_TRUE(SaveCity(profile(), city));
  auto saved = SavedCities(profile());
  ASSERT_EQ(saved.size(), 1u);
  auto entry = saved.front();
  EXPECT_DOUBLE_EQ(*entry.latitude, 35.681124);
  ASSERT_TRUE(ApplyCity(profile(), service, a, entry));
  auto active = CurrentCity(profile(), service, a);
  EXPECT_EQ(active.id, entry.id);
  EXPECT_EQ(active.zone, "Asia/Tokyo");
  EXPECT_EQ(active.language, "ja");
  EXPECT_TRUE(CurrentCity(profile(), service, b).zone.empty());
  entry.name = "东京项目";
  entry.city = "大阪";
  entry.latitude = 34.6937;
  ASSERT_TRUE(SaveCity(profile(), entry));
  EXPECT_EQ(SavedCities(profile()).front().name, "东京项目");
  EXPECT_TRUE(CurrentCity(profile(), service, a).id.empty());
  ASSERT_TRUE(ApplyCity(profile(), service, a, entry));
  EXPECT_EQ(CurrentCity(profile(), service, a).city, "大阪");
  const GURL root_host("https://127.0.0.1/");
  entry.language = "inherit";
  ASSERT_TRUE(SaveCity(profile(), entry));
  ASSERT_TRUE(ApplyCity(profile(), service, root_host, entry));
  EXPECT_EQ(CurrentCity(profile(), service, root_host).id, entry.id);
  ASSERT_TRUE(RemoveCity(profile(), entry.id));
  EXPECT_TRUE(SavedCities(profile()).empty());
  EXPECT_FALSE(SaveCity(profile(), entry));
  EXPECT_EQ(CurrentCity(profile(), service, a).city, "大阪");
}
TEST_F(DesktopCityPresetNativeTest, PrivateLibraryIsSeparateAndEphemeral) {
  CityPreset regular{"",     "上海办公室", "上海", "zh-CN", "Asia/Shanghai",
                     31.230, 121.474};
  CityPreset temporary{"",           "临时东京", "东京", "ja",
                       "Asia/Tokyo", 35.681,     139.767};
  ASSERT_TRUE(SaveCity(profile(), regular));
  Profile* private_profile = profile()->GetPrimaryOTRProfile(true);
  ASSERT_TRUE(SavedCities(private_profile).empty());
  ASSERT_TRUE(SaveCity(private_profile, temporary));
  EXPECT_EQ(SavedCities(private_profile).front().name, temporary.name);
  EXPECT_EQ(SavedCities(profile()).front().name, regular.name);
  EXPECT_TRUE(profile()->GetPrefs()->GetDict(kPrivateCityLibrary).empty());
  profile()->DestroyOffTheRecordProfile(private_profile);
  private_profile = profile()->GetPrimaryOTRProfile(true);
  EXPECT_TRUE(SavedCities(private_profile).empty());
  EXPECT_EQ(SavedCities(profile()).front().name, regular.name);
}
TEST_F(DesktopCityPresetNativeTest, InvalidInputDoesNotPartiallyChangeSite) {
  const GURL address("https://example.test/");
  auto* service = AegisServiceFactory::GetForProfile(profile());
  CityPreset city{"",     "有效", "上海", "zh-CN", "Asia/Shanghai",
                  31.230, 121.474};
  ASSERT_TRUE(ApplyCity(profile(), service, address, city));
  city.zone = "not/a-real-zone";
  EXPECT_FALSE(SaveCity(profile(), city));
  EXPECT_FALSE(ApplyCity(profile(), service, address, city));
  city.zone = "Asia/Tokyo";
  city.latitude = 91.0;
  EXPECT_FALSE(ApplyCity(profile(), service, address, city));
  EXPECT_EQ(CurrentCity(profile(), service, address).zone, "Asia/Shanghai");
  city.latitude.reset();
  EXPECT_FALSE(ValidateCity(city));
  EXPECT_TRUE(SavedCities(profile()).empty());
}
}  // namespace aegis
