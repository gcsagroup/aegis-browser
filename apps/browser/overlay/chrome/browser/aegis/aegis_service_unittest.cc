// Copyright 2026 GCSA

#include "chrome/browser/aegis/aegis_service.h"

#include <limits>
#include <utility>
#include <vector>

#include "base/run_loop.h"
#include "base/test/test_future.h"
#include "base/time/time.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#include "chrome/common/aegis/cdp_target_filter.h"
#include "chrome/common/aegis/pref_names.h"
#include "chrome/common/aegis/site_control.h"
#include "chrome/test/base/chrome_render_view_host_test_harness.h"
#include "chrome/test/base/testing_browser_process.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "net/http/http_request_headers.h"
#include "services/network/public/cpp/weak_wrapper_shared_url_loader_factory.h"
#include "services/network/test/test_url_loader_factory.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace aegis {
namespace {

class AegisServiceDocumentIdTest : public ChromeRenderViewHostTestHarness {};

PageSnapshot PublicSnapshot(std::string url) {
  PageSnapshot snapshot;
  snapshot.url = std::move(url);
  snapshot.title = "Public article";
  snapshot.text_sample = "A public article for the model integration test.";
  return snapshot;
}

PreparedSummary PreparedFor(const PageSnapshot& snapshot) {
  PreparedSummary prepared;
  prepared.schema_version = kPreparedSummarySchemaVersion;
  prepared.snapshot.url = snapshot.url;
  prepared.snapshot.title = snapshot.title;
  prepared.snapshot.text_sample = snapshot.text_sample;
  prepared.snapshot.password_fields = snapshot.password_fields;
  prepared.snapshot.forms = snapshot.forms;
  prepared.summary = "Local fallback summary.";
  prepared.bullets = {"Local fallback bullet."};
  return prepared;
}

TEST_F(AegisServiceDocumentIdTest, ChangesAcrossSameSiteDocuments) {
  NavigateAndCommit(GURL("https://example.test/first"));
  content::RenderFrameHost* first_frame = web_contents()->GetPrimaryMainFrame();
  const std::string first_id =
      AegisService::DocumentIdForWebContents(web_contents());
  EXPECT_EQ(first_frame->GetReportingSource().ToString(), first_id);

  NavigateAndCommit(GURL("https://example.test/second"));
  content::RenderFrameHost* second_frame =
      web_contents()->GetPrimaryMainFrame();
  const std::string second_id =
      AegisService::DocumentIdForWebContents(web_contents());
  EXPECT_EQ(second_frame->GetReportingSource().ToString(), second_id);
  EXPECT_NE(first_id, second_id);
}

class AegisServiceModelSettingsTest : public ChromeRenderViewHostTestHarness {
 protected:
  void SetUp() override {
    ChromeRenderViewHostTestHarness::SetUp();
    TestingBrowserProcess::GetGlobal()->SetSharedURLLoaderFactory(
        test_url_loader_factory_.GetSafeWeakWrapper());
    ASSERT_TRUE(service());
  }

  void TearDown() override {
    TestingBrowserProcess::GetGlobal()->SetSharedURLLoaderFactory(nullptr);
    ChromeRenderViewHostTestHarness::TearDown();
  }

  AegisService* service() {
    return AegisServiceFactory::GetForProfile(profile());
  }

  network::TestURLLoaderFactory test_url_loader_factory_;
};

TEST_F(AegisServiceModelSettingsTest,
       SiteContentLanguageFollowsSiteAndPrivateProfile) {
  const GURL shop("https://shop.example.com/cart");
  const GURL docs("https://docs.example.com/");
  const GURL other("https://other.test/");
  EXPECT_TRUE(service()->SiteContentLanguage(shop).empty());
  ASSERT_TRUE(service()->SetSiteContentLanguage(shop, "ja"));
  EXPECT_EQ("ja", service()->SiteContentLanguage(docs));
  EXPECT_TRUE(service()->SiteContentLanguage(other).empty());
  EXPECT_FALSE(service()->SetSiteContentLanguage(shop, "en\r\nX-Bad: true"));
  EXPECT_FALSE(
      service()->SetSiteContentLanguage(GURL("chrome://settings"), "ja"));

  Profile* otr = profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  auto* private_service = AegisServiceFactory::GetForProfile(otr);
  ASSERT_TRUE(private_service);
  EXPECT_TRUE(private_service->SiteContentLanguage(shop).empty());
  ASSERT_TRUE(private_service->SetSiteContentLanguage(shop, "de"));
  EXPECT_EQ("ja", service()->SiteContentLanguage(shop));
  EXPECT_EQ("de", private_service->SiteContentLanguage(shop));
  profile()->DestroyOffTheRecordProfile(otr);
  otr = profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  EXPECT_TRUE(AegisServiceFactory::GetForProfile(otr)
                  ->SiteContentLanguage(shop)
                  .empty());
  EXPECT_TRUE(service()->SetSiteContentLanguage(docs, ""));
  EXPECT_TRUE(service()->SiteContentLanguage(shop).empty());
}

TEST_F(AegisServiceModelSettingsTest, HostLanguageOverridesExistingSiteDefault) {
  const GURL site("https://example.com");
  const GURL shop("https://shop.example.com");
  const GURL news("https://news.example.com");
  const GURL nested("https://img.shop.example.com");
  EXPECT_FALSE(AegisService::CanInheritSiteContentLanguage(site));
  EXPECT_TRUE(AegisService::CanInheritSiteContentLanguage(shop));
  EXPECT_EQ("", service()->HostContentLanguage(site));
  EXPECT_EQ(std::nullopt, service()->HostContentLanguage(shop));
  ASSERT_TRUE(service()->SetSiteContentLanguage(news, "ja"));
  ASSERT_TRUE(service()->SetHostContentLanguage(
      GURL("https://SHOP.EXAMPLE.COM.:9443/cart"), "de"));
  EXPECT_EQ("de", service()->HostContentLanguage(shop));
  EXPECT_EQ("de", service()->SiteContentLanguage(shop));
  EXPECT_EQ("ja", service()->SiteContentLanguage(news));
  EXPECT_EQ("ja", service()->SiteContentLanguage(nested));
  ASSERT_TRUE(service()->SetHostContentLanguage(shop, ""));
  EXPECT_EQ("", service()->HostContentLanguage(shop));
  EXPECT_TRUE(service()->SiteContentLanguage(shop).empty());
  ASSERT_TRUE(service()->SetHostContentLanguage(shop, std::nullopt));
  EXPECT_EQ("ja", service()->SiteContentLanguage(shop));
  ASSERT_TRUE(service()->SetHostContentLanguage(site, "fr"));
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
  EXPECT_EQ("fr", service()->HostContentLanguage(site));
  EXPECT_EQ("fr", service()->SiteContentLanguage(site));
  EXPECT_EQ("ja", service()->SiteContentLanguage(shop));
  ASSERT_TRUE(service()->SetHostContentLanguage(site, ""));
  EXPECT_TRUE(service()->SiteContentLanguage(site).empty());
  EXPECT_EQ("ja", service()->SiteContentLanguage(shop));
#else
  EXPECT_EQ("fr", service()->SiteContentLanguage(shop));
  ASSERT_TRUE(service()->SetHostContentLanguage(site, ""));
  EXPECT_TRUE(service()->SiteContentLanguage(shop).empty());
  EXPECT_TRUE(profile()->GetPrefs()->GetDict(prefs::kSiteContentLanguages).empty());
#endif
}

#if BUILDFLAG(IS_MAC)
TEST_F(AegisServiceModelSettingsTest, FingerprintExceptionUsesExactHostAndProfile) {
  const GURL site("https://Shop.Example.com.:443/page");
  const GURL same("http://shop.example.com:81/");
  const GURL other("https://example.com/");
  const GURL nested("https://img.shop.example.com/");
  ASSERT_TRUE(service()->SetFingerprintGuardDisabledForHost(site, true));
  EXPECT_TRUE(service()->IsFingerprintGuardDisabledForHost(same));
  EXPECT_FALSE(service()->IsFingerprintGuardDisabledForHost(other));
  EXPECT_FALSE(service()->IsFingerprintGuardDisabledForHost(nested));
  EXPECT_FALSE(service()->IsSitePaused("shop.example.com"));
  EXPECT_FALSE(service()->SetFingerprintGuardDisabledForHost(GURL("chrome://settings"), true));

  Profile* otr = profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  auto* private_service = AegisServiceFactory::GetForProfile(otr);
  EXPECT_FALSE(private_service->IsFingerprintGuardDisabledForHost(site));
  ASSERT_TRUE(private_service->SetFingerprintGuardDisabledForHost(other, true));
  EXPECT_FALSE(service()->IsFingerprintGuardDisabledForHost(other));
  EXPECT_TRUE(profile()->GetPrefs()->GetList(prefs::FingerprintDisabledHostsPref(true)).empty());
  profile()->DestroyOffTheRecordProfile(otr);
  otr = profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  EXPECT_FALSE(AegisServiceFactory::GetForProfile(otr)->IsFingerprintGuardDisabledForHost(other));

  ASSERT_TRUE(service()->SetFingerprintGuardDisabledForHost(site, false));
  EXPECT_FALSE(service()->IsFingerprintGuardDisabledForHost(site));
}
TEST_F(AegisServiceModelSettingsTest, NewHostLanguageDoesNotSetParentDefault) {
  const GURL site("https://example.com/");
  const GURL shop("https://shop.example.com/");
  ASSERT_TRUE(service()->SetHostContentLanguage(site, "fr"));
  EXPECT_EQ("fr", service()->SiteContentLanguage(site));
  EXPECT_TRUE(service()->SiteContentLanguage(shop).empty());
  EXPECT_EQ(std::nullopt, service()->HostContentLanguage(shop));
  ASSERT_TRUE(service()->SetHostContentLanguage(site, ""));
  EXPECT_TRUE(service()->SiteContentLanguage(site).empty());
  EXPECT_TRUE(profile()->GetPrefs()->GetDict(prefs::kSiteContentLanguages).empty());
}
#endif

TEST_F(AegisServiceModelSettingsTest, HostLanguageChecksPrivateSitesAndInvalidData) {
  const GURL host("https://docs.first.github.io");
  const GURL other("https://docs.second.github.io");
  EXPECT_TRUE(AegisService::CanInheritSiteContentLanguage(host));
  EXPECT_FALSE(AegisService::CanInheritSiteContentLanguage(GURL("http://localhost")));
  EXPECT_FALSE(AegisService::CanInheritSiteContentLanguage(GURL("https://[::1]")));
  base::DictValue old;
  old.Set("first.github.io", "ja");
  old.Set("docs.first.github.io", 123);
  profile()->GetPrefs()->SetDict(prefs::kSiteContentLanguages, std::move(old));
  EXPECT_EQ("ja", service()->SiteContentLanguage(host));
  EXPECT_TRUE(service()->SiteContentLanguage(other).empty());
  EXPECT_EQ(std::nullopt, service()->HostContentLanguage(host));
  EXPECT_FALSE(service()->SetHostContentLanguage(GURL("chrome://settings"), "de"));
  EXPECT_FALSE(service()->SetHostContentLanguage(GURL(), "de"));
  EXPECT_FALSE(service()->SetHostContentLanguage(host, "en\r\nX-Test: bad"));
  EXPECT_EQ("ja", service()->SiteContentLanguage(host));
  Profile* otr = profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  auto* private_service = AegisServiceFactory::GetForProfile(otr);
  ASSERT_TRUE(private_service);
  EXPECT_TRUE(private_service->SiteContentLanguage(host).empty());
  ASSERT_TRUE(private_service->SetHostContentLanguage(host, "fr"));
  EXPECT_EQ("fr", private_service->SiteContentLanguage(host));
  EXPECT_EQ("ja", service()->SiteContentLanguage(host));
  profile()->DestroyOffTheRecordProfile(otr);
  otr = profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  EXPECT_EQ(std::nullopt,
            AegisServiceFactory::GetForProfile(otr)->HostContentLanguage(host));
}

class CountingAegisServiceObserver : public AegisServiceObserver {
 public:
  void OnAegisStateChanged() override { ++change_count_; }

  int change_count() const { return change_count_; }

 private:
  int change_count_ = 0;
};

TEST_F(AegisServiceModelSettingsTest,
       ModelCatalogPricesRetainInt64PrecisionAndReadLegacyIntegers) {
  agent::AgentModelCatalogEntry entry{
      .id = "price-fixture",
      .destination = {.kind = agent::AgentModelDestination::Kind::kCloud,
                      .provider = "openai",
                      .endpoint = "https://api.openai.com/v1",
                      .model = "gpt-4.1"},
      .enabled = true,
      .authorized = true};
  std::string error;
  for (const int64_t price : {int64_t{0},
                              int64_t{std::numeric_limits<int>::max()},
                              int64_t{std::numeric_limits<int>::max()} + 1,
                              std::numeric_limits<int64_t>::max()}) {
    entry.cost_microusd_per_million_tokens = price;
    ASSERT_TRUE(service()->SetAgentModelRoutingSettings(
        agent::AgentModelSelectionMode::kCost, {entry}, &error)) << error;
    const auto restored = service()->AgentModelCatalog();
    ASSERT_EQ(restored.size(), 1u);
    EXPECT_EQ(restored[0].cost_microusd_per_million_tokens, price);
    const auto& stored = profile()->GetPrefs()->GetList(prefs::kAgentModelCatalog);
    ASSERT_EQ(stored.size(), 1u);
    EXPECT_TRUE(stored[0].GetDict()
                    .FindString("cost_microusd_per_million_tokens"));
  }

  auto legacy = profile()->GetPrefs()->GetList(prefs::kAgentModelCatalog).Clone();
  legacy[0].GetDict().Set("cost_microusd_per_million_tokens", 2147483647);
  profile()->GetPrefs()->SetList(prefs::kAgentModelCatalog, std::move(legacy));
  const auto restored_legacy = service()->AgentModelCatalog();
  ASSERT_EQ(restored_legacy.size(), 1u);
  EXPECT_EQ(restored_legacy[0].cost_microusd_per_million_tokens, 2147483647);

  for (const auto* invalid : {"", "-1", "9223372036854775808", "1.5", "invalid"}) {
    auto stored = profile()->GetPrefs()->GetList(prefs::kAgentModelCatalog).Clone();
    stored[0].GetDict().Set("cost_microusd_per_million_tokens", invalid);
    profile()->GetPrefs()->SetList(prefs::kAgentModelCatalog, std::move(stored));
    EXPECT_TRUE(service()->AgentModelCatalog().empty()) << invalid;
  }
  entry.cost_microusd_per_million_tokens = -1;
  EXPECT_FALSE(service()->SetAgentModelRoutingSettings(
      agent::AgentModelSelectionMode::kCost, {entry}, &error));
  entry.cost_microusd_per_million_tokens.reset();
  ASSERT_TRUE(service()->SetAgentModelRoutingSettings(
      agent::AgentModelSelectionMode::kCost, {entry}, &error)) << error;
  const auto unknown = service()->AgentModelCatalog();
  ASSERT_EQ(unknown.size(), 1u);
  EXPECT_FALSE(unknown[0].cost_microusd_per_million_tokens);
}

TEST_F(AegisServiceModelSettingsTest,
       PageSummaryDoesNotCountOtherPageSiteHistory) {
  NavigateAndCommit(GURL("https://same.test/current"));
  auto* current = service();
  const auto document = AegisService::DocumentIdForWebContents(web_contents());
  current->RecordBlockedRequest(GURL("https://tracker.test/pixel"), "easylist",
                                "", document, "same.test");
  current->RecordPhishBlock("same.test", "url_risk", "");
  current->RecordBlockedRequest(GURL("https://tracker.test/other"), "easylist",
                                "", "another-document", "same.test");
  auto summary = current->GetPageSummary(web_contents());
  EXPECT_EQ(summary.total, 1);
  EXPECT_EQ(summary.blocked, 1);
  EXPECT_EQ(summary.phishing, 0);
  ASSERT_EQ(summary.events.size(), 1u);
  EXPECT_EQ(summary.events[0].document_id, document);
  ASSERT_EQ(summary.site_history.size(), 1u);
  EXPECT_EQ(summary.site_history[0].kind, "phish");
  NavigateAndCommit(GURL("https://same.test/next"));
  summary = current->GetPageSummary(web_contents());
  EXPECT_EQ(summary.total, 0);
  EXPECT_TRUE(summary.events.empty());
  EXPECT_EQ(summary.site_history.size(), 1u);
}

TEST_F(AegisServiceModelSettingsTest,
       NewProfileDefaultsToOpenAIWithoutMigration) {
  AegisService* service = this->service();
  EXPECT_EQ("openai", service->ConfiguredModelProvider());
  EXPECT_EQ("https://api.openai.com/v1", service->ConfiguredModelBaseUrl());
  EXPECT_EQ("gpt-4.1-mini", service->ConfiguredModelName());
  EXPECT_FALSE(profile()
                   ->GetPrefs()
                   ->FindPreference(prefs::kOllamaBaseUrl)
                   ->HasUserSetting());
  EXPECT_FALSE(profile()
                   ->GetPrefs()
                   ->FindPreference(prefs::kModelBaseUrl)
                   ->HasUserSetting());
}

// 新选择一直保留到手动开启；写入其他站点时不能扩大旧版的限时例外。
TEST_F(AegisServiceModelSettingsTest, SiteProtectionStaysOffUntilTurnedOn) {
  auto* profile_prefs = profile()->GetPrefs();
  const int64_t now = (base::Time::Now() - base::Time::UnixEpoch()).InSeconds();
  const auto legacy = SetSitePaused("", "legacy.test", now + 600, now);
  profile_prefs->SetString(prefs::kPausedSites, legacy);

  auto* current = service();
  const bool phishing = current->IsPhishInterstitialEnabled();
  current->SetSiteProtectionEnabled("www.example.com", false);
  const auto saved = profile_prefs->GetString(prefs::kPausedSites);
  EXPECT_TRUE(IsSitePaused(saved, "cdn.example.com", now + 600));
  EXPECT_TRUE(IsSitePaused(saved, "example.com", now + 86400 * 365));
  EXPECT_FALSE(IsSitePaused(saved, "elsewhere.test", now));
  EXPECT_TRUE(IsSitePaused(saved, "legacy.test", now + 599));
  EXPECT_FALSE(IsSitePaused(saved, "legacy.test", now + 600));
  EXPECT_EQ(phishing, current->IsPhishInterstitialEnabled());

  current->SetSiteProtectionEnabled("cdn.example.com", false);
  EXPECT_EQ(saved, profile_prefs->GetString(prefs::kPausedSites));
  current->SetSiteProtectionEnabled("example.com", true);
  EXPECT_FALSE(current->IsSitePaused("www.example.com"));
  EXPECT_EQ(legacy, profile_prefs->GetString(prefs::kPausedSites));
}

TEST_F(AegisServiceModelSettingsTest,
       RegularAndIncognitoServicesAreIndependent) {
  AegisService* service = this->service();
  EXPECT_TRUE(service->IsAiControlAvailable());
  service->SetTrackerBlockingEnabled(true);
  auto other_profile = TestingProfile::Builder().Build();
  Profile* off_the_record =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  AegisService* off_the_record_service =
      AegisServiceFactory::GetForProfile(off_the_record);
  Profile* auxiliary_off_the_record = profile()->GetOffTheRecordProfile(
      Profile::OTRProfileID::CreateUniqueForTesting(),
      /*create_if_needed=*/true);

  EXPECT_TRUE(service->IsInitializedForProfile(profile()));
  EXPECT_FALSE(service->IsInitializedForProfile(nullptr));
  EXPECT_FALSE(service->IsInitializedForProfile(other_profile.get()));
  EXPECT_FALSE(service->IsInitializedForProfile(off_the_record));
  EXPECT_EQ(nullptr,
            AegisServiceFactory::GetForProfile(auxiliary_off_the_record));
  ASSERT_TRUE(off_the_record_service);
  EXPECT_NE(service, off_the_record_service);
  EXPECT_EQ(profile(), service->profile());
  EXPECT_EQ(off_the_record, off_the_record_service->profile());
  EXPECT_TRUE(off_the_record_service->IsInitializedForProfile(off_the_record));
  EXPECT_FALSE(off_the_record_service->IsInitializedForProfile(profile()));

  off_the_record_service->SetTrackerBlockingEnabled(false);
  off_the_record_service->SetSiteProtectionEnabled("private.test", false);
  off_the_record_service->SetAiControlEnabled(true);
  EXPECT_FALSE(off_the_record_service->IsTrackerBlockingEnabled());
  EXPECT_TRUE(service->IsTrackerBlockingEnabled());
  EXPECT_TRUE(off_the_record_service->IsSitePaused("private.test"));
  EXPECT_FALSE(service->IsSitePaused("private.test"));
  EXPECT_FALSE(off_the_record_service->IsAiControlEnabled());
  EXPECT_FALSE(service->IsAiControlAvailable());
  EXPECT_TRUE(IsRemoteCdpBlockedForIncognito());

  service->RecordStrippedParams("regular.test", {"utm_source"});
  off_the_record_service->RecordStrippedParams("private.test", {"fbclid"});
  ASSERT_EQ(1u, service->RecentPrivacyEvents().size());
  ASSERT_EQ(1u, off_the_record_service->RecentPrivacyEvents().size());
  EXPECT_EQ("regular.test", service->RecentPrivacyEvents()[0].site_key);
  EXPECT_EQ("private.test",
            off_the_record_service->RecentPrivacyEvents()[0].site_key);
}

TEST_F(AegisServiceModelSettingsTest,
       BounceDetailsOnlyExposeRegistrableSitesInRegularSession) {
  auto* regular = service();
  regular->RecordBounceClear("cdn.redirect.example", "news.start.example",
                             "shop.end.example");
  auto events = regular->RecentPrivacyEvents();
  ASSERT_EQ(1u, events.size());
  EXPECT_EQ("redirect.example", events.front().display_domain);
  EXPECT_EQ((std::vector<std::string>{"start.example", "end.example"}),
            events.front().details);
  regular->RecordBounceClear("other.example", "start.example/path?token=test",
                             "end.example");
  regular->RecordBounceClear("ip.example", "start.example", "192.0.2.1");
  regular->RecordBounceClear("missing.example", "", "end.example");
  events = regular->RecentPrivacyEvents();
  ASSERT_EQ(4u, events.size());
  for (const auto& event : events) {
    if (event.display_domain != "redirect.example")
      EXPECT_TRUE(event.details.empty());
  }
  auto* priv = AegisServiceFactory::GetForProfile(
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true));
  ASSERT_TRUE(priv);
  priv->RecordBounceClear("redirect.example", "a.example", "b.example");
  const auto private_events = priv->RecentPrivacyEvents();
  ASSERT_EQ(1u, private_events.size());
  EXPECT_TRUE(private_events.front().details.empty());
  EXPECT_EQ(4u, regular->RecentPrivacyEvents().size());
}

TEST_F(AegisServiceModelSettingsTest,
       IncognitoDisablesAiControlWithoutAutomaticReenable) {
  AegisService* regular = service();
  ASSERT_TRUE(regular->IsAiControlAvailable());
  profile()->GetPrefs()->SetBoolean(prefs::kAiControlEnabled, true);

  Profile* off_the_record =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  EXPECT_FALSE(profile()->GetPrefs()->GetBoolean(prefs::kAiControlEnabled));
  EXPECT_FALSE(regular->IsAiControlAvailable());
  EXPECT_TRUE(IsRemoteCdpBlockedForIncognito());

  AegisService* incognito = AegisServiceFactory::GetForProfile(off_the_record);
  ASSERT_TRUE(incognito);
  incognito->SetAiControlEnabled(true);
  regular->SetAiControlEnabled(true);
  EXPECT_FALSE(incognito->IsAiControlAvailable());
  EXPECT_FALSE(regular->IsAiControlEnabled());
  EXPECT_FALSE(profile()->GetPrefs()->GetBoolean(prefs::kAiControlEnabled));

  profile()->DestroyOffTheRecordProfile(off_the_record);
  // The process gate stays latched through actual Profile destruction. Only
  // an explicit later user enable may clear it after the OTR scan is clean.
  EXPECT_TRUE(IsRemoteCdpBlockedForIncognito());
  EXPECT_TRUE(regular->IsAiControlAvailable());
  EXPECT_FALSE(regular->IsAiControlEnabled());
  EXPECT_FALSE(profile()->GetPrefs()->GetBoolean(prefs::kAiControlEnabled));
}

TEST_F(AegisServiceModelSettingsTest,
       IncognitoDestructionNotifiesRegularWebUiAvailability) {
  AegisService* regular = service();
  CountingAegisServiceObserver observer;
  regular->AddObserver(&observer);

  Profile* off_the_record =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  EXPECT_EQ(nullptr,
            AegisServiceFactory::GetForProfileIfExists(off_the_record));
  const int notifications_before_destroy = observer.change_count();

  profile()->DestroyOffTheRecordProfile(off_the_record);
  base::RunLoop().RunUntilIdle();

  EXPECT_TRUE(regular->IsAiControlAvailable());
  EXPECT_GT(observer.change_count(), notifications_before_destroy);
  regular->RemoveObserver(&observer);
}

TEST_F(AegisServiceModelSettingsTest,
       OriginalProfileDestructionNotifiesOtherRegularWebUi) {
  auto other_profile = TestingProfile::Builder().Build();
  AegisService* other_service =
      AegisServiceFactory::GetForProfile(other_profile.get());
  ASSERT_TRUE(other_service);
  CountingAegisServiceObserver observer;
  other_service->AddObserver(&observer);

  auto doomed_profile = TestingProfile::Builder().Build();
  AegisService* doomed_service =
      AegisServiceFactory::GetForProfile(doomed_profile.get());
  ASSERT_TRUE(doomed_service);
  ASSERT_TRUE(
      doomed_profile->GetPrimaryOTRProfile(/*create_if_needed=*/true));
  EXPECT_FALSE(other_service->IsAiControlAvailable());
  const int notifications_before_destroy = observer.change_count();

  doomed_profile.reset();
  base::RunLoop().RunUntilIdle();

  EXPECT_TRUE(other_service->IsAiControlAvailable());
  EXPECT_GT(observer.change_count(), notifications_before_destroy);
  other_service->RemoveObserver(&observer);
}

TEST_F(AegisServiceModelSettingsTest,
       IncognitoModelKeyIsMemoryOnlyAndClearedOnReopen) {
  constexpr char kBaseUrl[] = "https://api.openai.com/v1";
  constexpr char kCredentialKey[] = "openai|https://api.openai.com/v1";
  base::DictValue original_ciphertexts;
  original_ciphertexts.Set(kCredentialKey, "regular-profile-sentinel");
  profile()->GetPrefs()->SetDict(prefs::kModelApiKeyCiphertexts,
                                 original_ciphertexts.Clone());

  Profile* off_the_record =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  AegisService* incognito = AegisServiceFactory::GetForProfile(off_the_record);
  ASSERT_TRUE(incognito);
  EXPECT_TRUE(off_the_record->GetPrefs()
                  ->GetDict(prefs::kModelApiKeyCiphertexts)
                  .empty());

  base::test::TestFuture<bool, std::string> saved;
  incognito->SetModelSettings("openai", kBaseUrl, "gpt-test-model",
                              "sk-private-session-only", false,
                              saved.GetCallback());
  ASSERT_TRUE(saved.Get<0>()) << saved.Get<1>();
  EXPECT_TRUE(incognito->HasModelApiKey("openai", kBaseUrl));
  EXPECT_FALSE(service()->HasModelApiKey("openai", kBaseUrl));
  EXPECT_EQ("regular-profile-sentinel",
            *profile()
                 ->GetPrefs()
                 ->GetDict(prefs::kModelApiKeyCiphertexts)
                 .FindString(kCredentialKey));
  EXPECT_TRUE(off_the_record->GetPrefs()
                  ->GetDict(prefs::kModelApiKeyCiphertexts)
                  .empty());

  profile()->DestroyOffTheRecordProfile(off_the_record);
  Profile* reopened =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  AegisService* reopened_service = AegisServiceFactory::GetForProfile(reopened);
  ASSERT_TRUE(reopened_service);
  EXPECT_FALSE(reopened_service->HasModelApiKey("openai", kBaseUrl));
  EXPECT_TRUE(
      reopened->GetPrefs()->GetDict(prefs::kModelApiKeyCiphertexts).empty());
}

TEST_F(AegisServiceModelSettingsTest,
       IncognitoTorrentTaskIdIsIndependentAndClearedOnReopen) {
  profile()->GetPrefs()->SetString(prefs::kLastTorrentTaskId,
                                   "regular-task-sentinel");

  Profile* off_the_record =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  ASSERT_TRUE(AegisServiceFactory::GetForProfile(off_the_record));
  EXPECT_TRUE(
      off_the_record->GetPrefs()->GetString(prefs::kLastTorrentTaskId).empty());
  EXPECT_EQ("regular-task-sentinel",
            profile()->GetPrefs()->GetString(prefs::kLastTorrentTaskId));

  off_the_record->GetPrefs()->SetString(prefs::kLastTorrentTaskId,
                                        "private-task-sentinel");
  EXPECT_EQ("regular-task-sentinel",
            profile()->GetPrefs()->GetString(prefs::kLastTorrentTaskId));

  profile()->DestroyOffTheRecordProfile(off_the_record);
  Profile* reopened =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  ASSERT_TRUE(AegisServiceFactory::GetForProfile(reopened));
  EXPECT_TRUE(
      reopened->GetPrefs()->GetString(prefs::kLastTorrentTaskId).empty());
  EXPECT_EQ("regular-task-sentinel",
            profile()->GetPrefs()->GetString(prefs::kLastTorrentTaskId));
}

TEST_F(AegisServiceModelSettingsTest, EncryptsAndClearsProviderApiKey) {
  constexpr char kApiKey[] = "sk-test-provider-secret";
  constexpr char kBaseUrl[] = "http://127.0.0.1:8000/v1";
  constexpr char kCredentialKey[] = "openai|http://127.0.0.1:8000/v1";
  AegisService* service = this->service();
  base::test::TestFuture<bool, std::string> saved;
  service->SetModelSettings("openai", kBaseUrl, "gpt-test-model", kApiKey,
                            false, saved.GetCallback());

  ASSERT_TRUE(saved.Get<0>()) << saved.Get<1>();
  EXPECT_EQ("openai", service->ConfiguredModelProvider());
  EXPECT_EQ(kBaseUrl, service->ConfiguredModelBaseUrl());
  EXPECT_EQ("gpt-test-model", service->ConfiguredModelName());
  EXPECT_TRUE(service->HasModelApiKey("openai", kBaseUrl));
  EXPECT_TRUE(service->HasModelApiKey("openai", "http://127.0.0.1:8000/v1/"));
  EXPECT_FALSE(service->HasModelApiKey(
      "openai", "https://gateway.example/custom/prefix"));
  const std::string* ciphertext = profile()
                                      ->GetPrefs()
                                      ->GetDict(prefs::kModelApiKeyCiphertexts)
                                      .FindString(kCredentialKey);
  ASSERT_TRUE(ciphertext);
  EXPECT_FALSE(ciphertext->empty());
  EXPECT_EQ(std::string::npos, ciphertext->find(kApiKey));

  base::test::TestFuture<bool, std::string> switched;
  service->SetModelSettings("openai", "https://gateway.example/custom/prefix/",
                            "gateway-model", std::string(), false,
                            switched.GetCallback());
  ASSERT_TRUE(switched.Get<0>()) << switched.Get<1>();
  EXPECT_EQ("https://gateway.example/custom/prefix",
            service->ConfiguredModelBaseUrl());
  EXPECT_TRUE(service->HasModelApiKey("openai", kBaseUrl));
  EXPECT_FALSE(service->HasModelApiKey(
      "openai", "https://gateway.example/custom/prefix"));

  const GURL models_endpoint("https://gateway.example/custom/prefix/models");
  base::test::TestFuture<bool, std::string, std::vector<std::string>> listed;
  service->ListModels("openai", "https://gateway.example/custom/prefix/", "",
                      listed.GetCallback());
  test_url_loader_factory_.WaitForRequest(models_endpoint);
  const network::ResourceRequest* request = nullptr;
  ASSERT_TRUE(
      test_url_loader_factory_.IsPending(models_endpoint.spec(), &request));
  ASSERT_TRUE(request);
  EXPECT_FALSE(
      request->headers.HasHeader(net::HttpRequestHeaders::kAuthorization));
  ASSERT_TRUE(test_url_loader_factory_.SimulateResponseForPendingRequest(
      models_endpoint.spec(), R"({"data":[{"id":"gateway-model"}]})"));
  EXPECT_TRUE(listed.Get<0>()) << listed.Get<1>();
  ASSERT_EQ(1u, listed.Get<2>().size());
  EXPECT_EQ("gateway-model", listed.Get<2>()[0]);

  base::test::TestFuture<bool, std::string> gateway_key_saved;
  service->SetModelSettings("openai", "https://gateway.example/custom/prefix",
                            "gateway-model", "gateway-test-secret", false,
                            gateway_key_saved.GetCallback());
  ASSERT_TRUE(gateway_key_saved.Get<0>()) << gateway_key_saved.Get<1>();
  EXPECT_TRUE(service->HasModelApiKey("openai",
                                      "https://gateway.example/custom/prefix"));

  base::test::TestFuture<bool, std::string> cleared;
  service->SetModelSettings("openai", "https://gateway.example/custom/prefix",
                            "gateway-model", std::string(), true,
                            cleared.GetCallback());
  ASSERT_TRUE(cleared.Get<0>()) << cleared.Get<1>();
  EXPECT_TRUE(service->HasModelApiKey("openai", kBaseUrl));
  EXPECT_FALSE(service->HasModelApiKey(
      "openai", "https://gateway.example/custom/prefix"));
  EXPECT_TRUE(profile()
                  ->GetPrefs()
                  ->GetDict(prefs::kModelApiKeyCiphertexts)
                  .contains(kCredentialKey));
}

TEST_F(AegisServiceModelSettingsTest,
       EncryptsAndReplacesIndependentTypeSafeKey) {
  constexpr char kApiKey[] = "ts-test-routing-secret";
  constexpr char kReplacementApiKey[] = "ts-test-replacement-secret";
  AegisService* service = this->service();
  EXPECT_FALSE(service->IsTypeSafeGoalRoutingEnabled());
  EXPECT_FALSE(service->HasTypeSafeApiKey());

  base::test::TestFuture<bool, std::string, TypeSafeSettingsError> saved;
  service->SetTypeSafeGoalRoutingSettings(true, kApiKey, false,
                                          saved.GetCallback());
  ASSERT_TRUE(saved.Get<0>()) << saved.Get<1>();
  EXPECT_EQ(saved.Get<2>(), TypeSafeSettingsError::kNone);
  EXPECT_TRUE(service->IsTypeSafeGoalRoutingEnabled());
  EXPECT_TRUE(service->HasTypeSafeApiKey());
  const std::string ciphertext = profile()->GetPrefs()->GetString(
      prefs::kTypeSafeApiKeyCiphertext);
  EXPECT_FALSE(ciphertext.empty());
  EXPECT_EQ(ciphertext.find(kApiKey), std::string::npos);
  EXPECT_EQ(kApiKey,
            service->TypeSafeApiKeyForBrowserAgent(profile()).value_or(""));

  base::test::TestFuture<bool, std::string, TypeSafeSettingsError> replaced;
  service->SetTypeSafeGoalRoutingSettings(
      true, kReplacementApiKey, false, replaced.GetCallback());
  EXPECT_FALSE(replaced.IsReady());
  EXPECT_FALSE(service->IsTypeSafeGoalRoutingEnabled());
  EXPECT_FALSE(service->TypeSafeApiKeyForBrowserAgent(profile()).has_value());
  ASSERT_TRUE(replaced.Get<0>()) << replaced.Get<1>();
  EXPECT_TRUE(service->IsTypeSafeGoalRoutingEnabled());
  EXPECT_EQ(kReplacementApiKey,
            service->TypeSafeApiKeyForBrowserAgent(profile()).value_or(""));
}

TEST_F(AegisServiceModelSettingsTest,
       DisablesReenablesAndClearsIndependentTypeSafeKey) {
  constexpr char kApiKey[] = "ts-test-routing-secret";
  AegisService* service = this->service();
  base::test::TestFuture<bool, std::string, TypeSafeSettingsError> saved;
  service->SetTypeSafeGoalRoutingSettings(true, kApiKey, false,
                                          saved.GetCallback());
  ASSERT_TRUE(saved.Get<0>()) << saved.Get<1>();

  base::test::TestFuture<bool, std::string, TypeSafeSettingsError> disabled;
  service->SetTypeSafeGoalRoutingSettings(false, std::string(), false,
                                          disabled.GetCallback());
  ASSERT_TRUE(disabled.Get<0>()) << disabled.Get<1>();
  EXPECT_FALSE(service->IsTypeSafeGoalRoutingEnabled());
  EXPECT_TRUE(service->HasTypeSafeApiKey());

  base::test::TestFuture<bool, std::string, TypeSafeSettingsError> reenabled;
  service->SetTypeSafeGoalRoutingSettings(true, std::string(), false,
                                          reenabled.GetCallback());
  ASSERT_TRUE(reenabled.Get<0>()) << reenabled.Get<1>();
  EXPECT_TRUE(service->IsTypeSafeGoalRoutingEnabled());

  base::test::TestFuture<bool, std::string, TypeSafeSettingsError> cleared;
  service->SetTypeSafeGoalRoutingSettings(true, std::string(), true,
                                          cleared.GetCallback());
  ASSERT_TRUE(cleared.Get<0>()) << cleared.Get<1>();
  EXPECT_FALSE(service->IsTypeSafeGoalRoutingEnabled());
  EXPECT_FALSE(service->HasTypeSafeApiKey());
  EXPECT_TRUE(profile()
                  ->GetPrefs()
                  ->GetString(prefs::kTypeSafeApiKeyCiphertext)
                  .empty());
}

TEST_F(AegisServiceModelSettingsTest, TypeSafeRoutingIsUnavailableInIncognito) {
  Profile* off_the_record =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  AegisService* incognito =
      AegisServiceFactory::GetForProfile(off_the_record);
  ASSERT_TRUE(incognito);
  base::test::TestFuture<bool, std::string, TypeSafeSettingsError> saved;
  incognito->SetTypeSafeGoalRoutingSettings(
      true, "ts-private-session-secret", false, saved.GetCallback());
  EXPECT_FALSE(saved.Get<0>());
  EXPECT_EQ(saved.Get<2>(), TypeSafeSettingsError::kValidation);
  EXPECT_FALSE(incognito->IsTypeSafeGoalRoutingEnabled());
  EXPECT_FALSE(incognito->HasTypeSafeApiKey());
}

TEST_F(AegisServiceModelSettingsTest,
       SendsPublicSummaryButKeepsSensitiveHostLocal) {
  AegisService* service = this->service();
  base::test::TestFuture<bool, std::string> saved;
  service->SetModelSettings("openai", "https://api.openai.com/v1",
                            "gpt-test-model", "sk-test-provider-secret", false,
                            saved.GetCallback());
  ASSERT_TRUE(saved.Get<0>()) << saved.Get<1>();

  PageSnapshot public_snapshot =
      PublicSnapshot("https://news.example.test/article");
  public_snapshot.text_sample = "文章 Aegis 🚲";
  base::test::TestFuture<SummarizeResult> remote_future;
  service->SummarizePreparedPage(
      public_snapshot, PreparedFor(public_snapshot), "en-US",
      service->ConfiguredModelProvider(), service->ConfiguredModelBaseUrl(),
      service->ConfiguredModelName(), remote_future.GetCallback());

  const GURL endpoint("https://api.openai.com/v1/chat/completions");
  test_url_loader_factory_.WaitForRequest(endpoint);
  ASSERT_TRUE(test_url_loader_factory_.SimulateResponseForPendingRequest(
      endpoint.spec(),
      R"({"choices":[{"message":{"content":"{\"summary\":\"remote ok\",\"bullets\":[\"selected model\"],\"risks\":[]}"}}]})"));
  const SummarizeResult remote = remote_future.Take();
  EXPECT_TRUE(remote.ok);
  EXPECT_EQ("openai", remote.backend);
  EXPECT_EQ("remote ok", remote.summary);
  EXPECT_TRUE(remote.model_ready);
  EXPECT_FALSE(remote.stayed_on_device);
  EXPECT_EQ("https://api.openai.com/v1", remote.destination);
  // 预览和发送回执均只统计正文，中文各占一个 UTF-16 单元，表情占两个。
  EXPECT_EQ(11, remote.chars_in);
  EXPECT_EQ(11, remote.chars_sent);
  EXPECT_FALSE(test_url_loader_factory_.IsPending(endpoint.spec()));

  const PageSnapshot sensitive_snapshot =
      PublicSnapshot("https://secure-bank.example.test/account");
  base::test::TestFuture<SummarizeResult> local_future;
  service->SummarizePreparedPage(
      sensitive_snapshot, PreparedFor(sensitive_snapshot), "en-US",
      service->ConfiguredModelProvider(), service->ConfiguredModelBaseUrl(),
      service->ConfiguredModelName(), local_future.GetCallback());
  const SummarizeResult local = local_future.Take();
  EXPECT_TRUE(local.ok);
  EXPECT_EQ("heuristic", local.backend);
  EXPECT_TRUE(local.stayed_on_device);
  EXPECT_EQ("local", local.destination);
  EXPECT_EQ(0, local.chars_sent);
  EXPECT_NE(std::string::npos, local.error.find("sensitive host label"));
  EXPECT_FALSE(test_url_loader_factory_.IsPending(endpoint.spec()));
}

TEST_F(AegisServiceModelSettingsTest,
       NumericLoopbackStaysLocalForAnthropicFormat) {
  AegisService* service = this->service();
  base::test::TestFuture<bool, std::string> saved;
  service->SetModelSettings("anthropic", "http://127.0.0.1:8000/v1",
                            "local-claude-compatible", std::string(), false,
                            saved.GetCallback());
  ASSERT_TRUE(saved.Get<0>()) << saved.Get<1>();

  const PageSnapshot snapshot =
      PublicSnapshot("https://news.example.test/local-article");
  base::test::TestFuture<SummarizeResult> summarized;
  service->SummarizePreparedPage(
      snapshot, PreparedFor(snapshot), "en-US",
      service->ConfiguredModelProvider(), service->ConfiguredModelBaseUrl(),
      service->ConfiguredModelName(), summarized.GetCallback());

  const GURL endpoint("http://127.0.0.1:8000/v1/messages");
  test_url_loader_factory_.WaitForRequest(endpoint);
  ASSERT_TRUE(test_url_loader_factory_.SimulateResponseForPendingRequest(
      endpoint.spec(),
      R"({"content":[{"type":"text","text":"{\"summary\":\"local compatible ok\",\"bullets\":[],\"risks\":[]}"}]})"));
  const SummarizeResult result = summarized.Take();
  EXPECT_TRUE(result.ok);
  EXPECT_EQ("anthropic", result.backend);
  EXPECT_EQ("local compatible ok", result.summary);
  EXPECT_TRUE(result.model_ready);
  EXPECT_TRUE(result.stayed_on_device);
  EXPECT_EQ("http://127.0.0.1:8000/v1", result.destination);
}

TEST_F(AegisServiceModelSettingsTest, SensitivePageSkipsNumericLoopbackModel) {
  AegisService* service = this->service();
  base::test::TestFuture<bool, std::string> saved;
  service->SetModelSettings("anthropic", "http://127.0.0.1:8000/v1",
                            "local-claude-compatible", std::string(), false,
                            saved.GetCallback());
  ASSERT_TRUE(saved.Get<0>()) << saved.Get<1>();

  const PageSnapshot snapshot =
      PublicSnapshot("https://secure-bank.example.test/account");
  base::test::TestFuture<SummarizeResult> summarized;
  service->SummarizePreparedPage(
      snapshot, PreparedFor(snapshot), "en-US",
      service->ConfiguredModelProvider(), service->ConfiguredModelBaseUrl(),
      service->ConfiguredModelName(), summarized.GetCallback());

  const SummarizeResult result = summarized.Take();
  EXPECT_TRUE(result.ok);
  EXPECT_EQ("heuristic", result.backend);
  EXPECT_FALSE(result.model_ready);
  EXPECT_TRUE(result.stayed_on_device);
  EXPECT_EQ("local", result.destination);
  EXPECT_EQ(0, result.chars_sent);
  EXPECT_NE(std::string::npos, result.error.find("sensitive host label"));
  EXPECT_FALSE(
      test_url_loader_factory_.IsPending("http://127.0.0.1:8000/v1/messages"));
}

TEST_F(AegisServiceModelSettingsTest,
       UsesPreviewedModelDestinationAfterSettingsChange) {
  AegisService* service = this->service();
  base::test::TestFuture<bool, std::string> local_saved;
  service->SetModelSettings("openai", "http://127.0.0.1:8000/v1",
                            "previewed-local-model", std::string(), false,
                            local_saved.GetCallback());
  ASSERT_TRUE(local_saved.Get<0>()) << local_saved.Get<1>();
  const std::string previewed_provider = service->ConfiguredModelProvider();
  const std::string previewed_base_url = service->ConfiguredModelBaseUrl();
  const std::string previewed_model = service->ConfiguredModelName();

  base::test::TestFuture<bool, std::string> remote_saved;
  service->SetModelSettings("openai", "https://gateway.example.test/v1",
                            "later-remote-model", std::string(), false,
                            remote_saved.GetCallback());
  ASSERT_TRUE(remote_saved.Get<0>()) << remote_saved.Get<1>();

  const PageSnapshot snapshot =
      PublicSnapshot("https://news.example.test/config-race");
  base::test::TestFuture<SummarizeResult> summarized;
  service->SummarizePreparedPage(snapshot, PreparedFor(snapshot), "en-US",
                                 previewed_provider, previewed_base_url,
                                 previewed_model, summarized.GetCallback());

  const GURL local_endpoint("http://127.0.0.1:8000/v1/chat/completions");
  test_url_loader_factory_.WaitForRequest(local_endpoint);
  EXPECT_FALSE(test_url_loader_factory_.IsPending(
      "https://gateway.example.test/v1/chat/completions"));
  ASSERT_TRUE(test_url_loader_factory_.SimulateResponseForPendingRequest(
      local_endpoint.spec(),
      R"({"choices":[{"message":{"content":"previewed destination"}}]})"));
  const SummarizeResult result = summarized.Take();
  EXPECT_TRUE(result.ok);
  EXPECT_EQ("previewed destination", result.summary);
  EXPECT_EQ(previewed_base_url, result.destination);
  EXPECT_TRUE(result.stayed_on_device);
}

class AegisServiceLegacyMigrationTest : public ChromeRenderViewHostTestHarness {
 protected:
  void SetUp() override {
    ChromeRenderViewHostTestHarness::SetUp();
    TestingBrowserProcess::GetGlobal()->SetSharedURLLoaderFactory(
        test_url_loader_factory_.GetSafeWeakWrapper());
  }

  void TearDown() override {
    TestingBrowserProcess::GetGlobal()->SetSharedURLLoaderFactory(nullptr);
    ChromeRenderViewHostTestHarness::TearDown();
  }

  network::TestURLLoaderFactory test_url_loader_factory_;
};

TEST_F(AegisServiceLegacyMigrationTest,
       MigratesRealLegacyOllamaUserSettingsToOpenAIFormat) {
  profile()->GetPrefs()->SetString(prefs::kOllamaBaseUrl,
                                   "http://127.0.0.1:8000");
  profile()->GetPrefs()->SetString(prefs::kOllamaModel, "legacy-local-model");
  ASSERT_TRUE(profile()
                  ->GetPrefs()
                  ->FindPreference(prefs::kOllamaBaseUrl)
                  ->HasUserSetting());

  AegisService* service = AegisServiceFactory::GetForProfile(profile());
  EXPECT_EQ("openai", service->ConfiguredModelProvider());
  EXPECT_EQ("http://127.0.0.1:8000/v1", service->ConfiguredModelBaseUrl());
  EXPECT_EQ("legacy-local-model", service->ConfiguredModelName());
}

TEST_F(AegisServiceLegacyMigrationTest,
       MigratesExplicitOllamaProviderWithoutReusingProviderOnlyKey) {
  profile()->GetPrefs()->SetString(prefs::kModelProvider, "ollama");
  profile()->GetPrefs()->SetString(prefs::kModelBaseUrl,
                                   "http://127.0.0.1:8000");
  profile()->GetPrefs()->SetString(prefs::kModelName, "legacy-local-model");
  base::DictValue legacy_keys;
  legacy_keys.Set("ollama", "not-a-valid-ciphertext");
  profile()->GetPrefs()->SetDict(prefs::kModelApiKeyCiphertexts,
                                 std::move(legacy_keys));

  AegisService* service = AegisServiceFactory::GetForProfile(profile());
  EXPECT_EQ("openai", service->ConfiguredModelProvider());
  EXPECT_EQ("http://127.0.0.1:8000/v1", service->ConfiguredModelBaseUrl());
  EXPECT_EQ("legacy-local-model", service->ConfiguredModelName());
  EXPECT_FALSE(service->HasModelApiKey("openai", "http://127.0.0.1:8000/v1"));
}

}  // namespace
}  // namespace aegis
