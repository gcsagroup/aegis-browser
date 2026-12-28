// Copyright 2026 GCSA
// Intended path: chrome/browser/aegis/aegis_service.h

#ifndef CHROME_BROWSER_AEGIS_AEGIS_SERVICE_H_
#define CHROME_BROWSER_AEGIS_AEGIS_SERVICE_H_

#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/functional/callback.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/observer_list.h"
#include "base/scoped_multi_source_observation.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "build/build_config.h"
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "chrome/browser/aegis/access/access_account_refresh.h"
#endif
#include "chrome/browser/aegis/privacy_event_store.h"
#include "chrome/browser/aegis/summary_policy.h"
#include "chrome/browser/aegis/agent/agent_model_router.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/common/aegis/miner_guard_model.h"
#include "chrome/common/aegis/phish_score.h"
#include "chrome/common/renderer_configuration.mojom.h"
#include "components/keyed_service/core/keyed_service.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/receiver_set.h"

class GURL;
class PrefService;
class Profile;

namespace os_crypt_async {
class Encryptor;
}

namespace content {
class WebContents;
}

namespace aegis {

class FilterListUpdater;
class ThreatFeedUpdater;
class CookieJanitor;
class ModelProviderClient;
class AiControl;

struct PageSnapshot {
  std::string url;
  std::string title;
  std::string text_sample;
  int password_fields = 0;
  int forms = 0;
};

struct SummarizeResult {
  bool ok = false;
  std::string error;
  std::string url;
  std::string summary;
  std::vector<std::string> bullets;
  std::vector<std::string> risks;
  std::string backend;
  bool model_ready = false;
  bool worker_ready = false;
  int chars_in = 0;
  int chars_sent = 0;
  bool stayed_on_device = true;
  std::string destination;
};

struct PagePrivacySummary {
  std::string site_key;
  int total = 0;
  int blocked = 0;
  int params = 0;
  int cookies = 0;
  int bounces = 0;
  int phishing = 0;
  int miner_alerts = 0;
  bool paused = false;
  std::vector<PrivacyEvent> events;
  // 没有文档身份的站点记录单列，不纳入当前页面的计数。
  std::vector<PrivacyEvent> site_history;
  bool fingerprint_configured = false;
};

class AegisServiceObserver : public base::CheckedObserver {
 public:
  virtual void OnAegisStateChanged() = 0;
};

enum class TypeSafeSettingsError {
  kNone,
  kValidation,
  kStorage,
  kSuperseded,
};

using TypeSafeSettingsCallback =
    base::OnceCallback<void(bool ok,
                            std::string error,
                            TypeSafeSettingsError error_type)>;

class AegisService : public KeyedService,
                     public chrome::mojom::AegisHost,
                     public ProfileObserver {
 public:
  explicit AegisService(Profile* profile);
  ~AegisService() override;

  AegisService(const AegisService&) = delete;
  AegisService& operator=(const AegisService&) = delete;

  // The service is owned by the exact regular or primary Incognito Profile.
  // It is never redirected between Profiles.
  bool IsInitializedForProfile(const Profile* profile) const;
  Profile* profile() const { return profile_; }
  const std::string& torrent_owner_id() const { return torrent_owner_id_; }

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  void QueryCurrentAccessAccount(base::OnceCallback<void(base::DictValue)> callback);
  // Revalidates the account capability and ages the observation at every read.
  base::DictValue CurrentAccessAccountSnapshot();
  base::ScopedClosureRunner ObserveAccessAccountUsage();
#endif

  bool IsEnabled() const;
  bool IsTrackerBlockingEnabled() const;
  bool IsPhishInterstitialEnabled() const;
  bool IsFingerprintGuardEnabled() const;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
  bool IsFingerprintGuardDisabledForHost(const GURL& url) const;
  bool SetFingerprintGuardDisabledForHost(const GURL& url, bool disabled);
  enum class FingerprintSampleMode { kFollow, kFixed, kLaunch };
  FingerprintSampleMode GetFingerprintSampleMode(const GURL& url) const;
  bool SetFingerprintSampleMode(const GURL& url, FingerprintSampleMode mode);
  // 本机核对样本是否更换。不是设备标识，也不能还原防护密钥。
  std::string FingerprintSampleMark(const GURL& url) const;
  static uint64_t FingerprintLaunchNonce();
  std::string SiteTimeZone(const GURL& url) const;
  bool SetSiteTimeZone(const GURL& url, std::optional<std::string> time_zone);
  struct GeolocationPin {
    double latitude = 0;
    double longitude = 0;
  };
  std::optional<GeolocationPin> SiteGeolocationPin(const GURL& url) const;
  bool SetSiteGeolocationPin(const GURL& url, std::optional<GeolocationPin> pin);
  std::string SiteUserAgent(const GURL& url) const;
  bool SetSiteUserAgent(const GURL& url, std::optional<std::string> user_agent);
  // 简单隐私选择。空字符串表示还没选过，由盾牌按现有时区、语言和定位推断。
  std::string SitePrivacyPreset(const GURL& url) const;
  bool SetSitePrivacyPreset(const GURL& url, std::string_view preset);
#endif
  bool IsMinerGuardEnabled() const;
  bool IsFilterListAutoUpdateEnabled() const;
  bool IsLinkSanitizeEnabled() const;
  bool IsCookieJanitorEnabled() const;
  bool IsCnameUncloakEnabled() const;
  bool IsBounceTrackingEnabled() const;
  bool IsPolicyWorkerEnabled() const;
  bool IsPrivacyAiEnabled() const;
  bool IsAiControlAvailable() const;
  bool IsAiControlEnabled() const;
  bool IsFilterListUpdating() const;
  int FilterListHostCount() const;
  int64_t FilterListLastUpdated() const;
  std::string FilterListLastError() const;

  void SetTrackerBlockingEnabled(bool enabled);
  void SetPhishInterstitialEnabled(bool enabled);
  void SetFingerprintGuardEnabled(bool enabled);
  void SetMinerGuardEnabled(bool enabled);
  void SetFilterListAutoUpdateEnabled(bool enabled);
  void SetLinkSanitizeEnabled(bool enabled);
  void SetCookieJanitorEnabled(bool enabled);
  void SetCnameUncloakEnabled(bool enabled);
  void SetBounceTrackingEnabled(bool enabled);
  void SetPolicyWorkerEnabled(bool enabled);
  void SetPrivacyAiEnabled(bool enabled);
  void SetAiControlEnabled(bool enabled);
  void UpdateFilterLists(base::OnceCallback<void(bool)> done);

  void AddObserver(AegisServiceObserver* observer);
  void RemoveObserver(AegisServiceObserver* observer);

  PagePrivacySummary GetPageSummary(content::WebContents* web_contents) const;
  struct SiteLanguage {
    std::string_view tag;
    std::u16string_view name;
  };
  // 站点面板与顶层文档请求共用这组有效语言。
  static constexpr SiteLanguage kSiteLanguages[] = {
      {"zh-CN", u"简体中文 · zh-CN"}, {"zh-TW", u"繁體中文 · zh-TW"},
      {"en-US", u"English · en-US"}, {"en-GB", u"English · en-GB"},
      {"en-AU", u"English · en-AU"}, {"en-SG", u"English · en-SG"},
      {"en-ZA", u"English · en-ZA"}, {"en-EG", u"English · en-EG"},
      {"ja-JP", u"日本語 · ja-JP"},  {"ko-KR", u"한국어 · ko-KR"},
      {"de-DE", u"Deutsch · de-DE"}, {"fr-FR", u"Français · fr-FR"},
      {"es-MX", u"Español · es-MX"},
      // 兼容未指定地区的手动选择和已保存的自定义预设。
      {"en", u"English · en"}, {"ja", u"日本語 · ja"}, {"ko", u"한국어 · ko"},
      {"de", u"Deutsch · de"}, {"fr", u"Français · fr"}, {"es", u"Español · es"}};
  std::string SiteContentLanguage(const GURL& url) const;
  bool SetSiteContentLanguage(const GURL& url, const std::string& language);
  // 子域可继承主域规则，显式空值表示跟随浏览器。Mac 盾牌的手选仅作用于当前主机。
  static bool CanInheritSiteContentLanguage(const GURL& url);
  std::optional<std::string> HostContentLanguage(const GURL& url) const;
  bool SetHostContentLanguage(const GURL& url,
                              std::optional<std::string> language);
  bool IsSitePaused(const std::string& host) const;
  // 保存当前资料的站点级防护选择，直到手动开启；钓鱼告警继续遵循独立设置。
  void SetSiteProtectionEnabled(const std::string& host, bool enabled);
  bool ShouldShowAwarenessIntro() const;
  void MarkAwarenessIntroShown();

  static std::string DocumentIdForWebContents(
      content::WebContents* web_contents);

  // Privacy AI accepts only a request-scoped, browser-validated structured
  // preparation. The browser owns the outbound prompt template.
  std::optional<std::string> SummarizePreparedPage(
      PageSnapshot original,
      PreparedSummary prepared,
      const std::string& locale,
      const std::string& provider_id,
      const std::string& base_url,
      const std::string& model,
      base::OnceCallback<void(SummarizeResult)> done);
  bool CancelModelSummaryRequest(const std::string& request_id);
  std::string ConfiguredModelProvider() const;
  std::string ConfiguredModelBaseUrl() const;
  std::string ConfiguredModelName() const;
  uint64_t ModelSettingsRevision() const { return model_settings_revision_; }
  std::optional<std::string> ResolveModelBaseUrl(
      const std::string& provider,
      const std::string& base_url) const;
  bool HasModelApiKey(const std::string& provider,
                      const std::string& base_url) const;
  // Browser-process-only credential access for the Profile-scoped Agent
  // transport. The secret is never exposed through Mojo or WebUI.
  std::optional<std::string> ModelApiKeyForBrowserAgent(
      const Profile* requesting_profile,
      const std::string& provider,
      const std::string& base_url) const;
  std::string ModelCredentialState(const std::string& provider,
                                   const std::string& base_url) const;
  agent::AgentModelSelectionMode ConfiguredAgentModelSelectionMode() const;
  int AgentModelCatalogRevision() const;
  std::vector<agent::AgentModelCatalogEntry> AgentModelCatalog() const;
  bool SetAgentModelRoutingSettings(
      agent::AgentModelSelectionMode mode,
      std::vector<agent::AgentModelCatalogEntry> catalog,
      std::string* error);
  bool IsTypeSafeGoalRoutingEnabled() const;
  bool HasTypeSafeApiKey() const;
  uint64_t TypeSafeSettingsGeneration() const {
    return typesafe_settings_generation_;
  }
  // Browser-process-only access to the separately stored TypeSafe secret.
  // Incognito and disabled configurations always return nullopt.
  std::optional<std::string> TypeSafeApiKeyForBrowserAgent(
      const Profile* requesting_profile) const;
  void SetTypeSafeGoalRoutingSettings(
      bool enabled,
      const std::string& api_key,
      bool clear_api_key,
      TypeSafeSettingsCallback done);
  void SetModelSettings(
      const std::string& provider,
      const std::string& base_url,
      const std::string& model,
      const std::string& api_key,
      bool clear_api_key,
      base::OnceCallback<void(bool ok, std::string error)> done);
  void ListModels(
      const std::string& provider,
      const std::string& base_url,
      const std::string& api_key,
      base::OnceCallback<void(bool ok,
                              std::string error,
                              std::vector<std::string> models)> done);
  int AiControlPort() const;
  std::string AiControlAddress() const;
  bool AiControlLoopbackOnly() const;
  bool AiControlRunning() const;
  size_t CdpWebSocketClientCount() const;
  void SetCdpWebSocketClientCount(size_t count);

  // Renderer → browser：把拦截记到会话清单。
  void BindAegisHost(mojo::PendingReceiver<chrome::mojom::AegisHost> receiver,
                     int render_process_id);

  // chrome.mojom.AegisHost:
  void ReportBlockedRequest(const std::string& url,
                            const std::string& reason,
                            const std::string& cname_alias,
                            const std::string& source_site,
                            const std::string& local_frame_token) override;
  void ReportStrippedReferrer(const std::string& host,
                              const std::vector<std::string>& keys,
                              const std::string& source_site,
                              const std::string& local_frame_token) override;
  void ReportStrippedParams(const std::string& host,
                            const std::vector<std::string>& keys,
                            const std::string& source_site,
                            const std::string& local_frame_token) override;
  // ProfileObserver:
  void OnProfileWillBeDestroyed(Profile* profile) override;

  // KeyedService:
  void Shutdown() override;

  // Host-rule match against builtin seed + compiled EasyList. Callers should
  // skip main-document navigations (RequestDestination::kDocument).
  bool ShouldBlockUrl(const GURL& url) const;

  // Main-frame phishing interstitial decision (seed rules + URL heuristics).
  // Returns the assessment when the page should be blocked.
  std::optional<PhishAssessment> EvaluatePhish(const GURL& url) const;
  PhishAssessment AssessPhishUrl(const GURL& url) const;
  bool ShouldShowPhishInterstitial(const GURL& url) const;

  void RecordStrippedParams(const std::string& host,
                            const std::vector<std::string>& keys,
                            const std::string& document_id = std::string(),
                            const std::string& site_key = std::string());
  void RecordStrippedReferrer(const std::string& host,
                              const std::vector<std::string>& keys,
                              const std::string& document_id = std::string(),
                              const std::string& site_key = std::string());
  void RecordDeletedCookie(const std::string& name,
                           const std::string& domain,
                           const std::string& category);
  void RecordBounceClear(const std::string& site,
                         const std::string& initial_site,
                         const std::string& final_site);
  void RecordBlockedRequest(const GURL& url,
                            const std::string& reason,
                            const std::string& cname_alias,
                            const std::string& document_id = std::string(),
                            const std::string& site_key = std::string());
  void RecordPhishBlock(const std::string& host,
                        const std::string& reason,
                        const std::string& document_id = std::string());
  std::vector<PrivacyEvent> RecentPrivacyEvents() const;

  PrefService* prefs() const { return prefs_; }

 private:
  void OnOffTheRecordProfileCreated(Profile* off_the_record) override;
  static void DisableAiControlForIncognito();
  static void NotifyAiControlAvailabilityChanged();
  static void NotifyAiControlAvailabilityWhenIncognitoDestroyed(
      base::WeakPtr<Profile> retiring_incognito,
      int retries_remaining);

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  friend class AccessAccountRefreshTestPeer;
  base::DictValue ResolveAccessAccountSnapshot(bool reschedule);
  void SetAccessAccountUsageVisible(base::UnguessableToken owner, bool visible);
  void InitializeAccessAccountRefresh();
  void StopAccessAccountRefresh();
  void AccessAccountApplicationStateChanged();
  void UpdateAccessAccountActivity(bool foreground, bool active_profile);
  void RequestAccessAccountSnapshot();
  void ScheduleAccessAccountRefresh();
  void StartAccessAccountRefresh(bool manual);
  void OnAccessAccountReady(base::RepeatingCallback<base::DictValue()> resolve);
  access::AccessAccountRefresh access_account_refresh_;
  base::OneShotTimer access_account_timer_;
  base::ScopedClosureRunner access_account_activation_observer_;
#if BUILDFLAG(IS_WIN)
  base::RepeatingTimer access_account_activity_timer_;
  std::optional<std::pair<bool, bool>> access_account_activity_;
#endif
  base::RepeatingCallback<base::DictValue()> access_account_reply_;
  std::string access_account_reply_state_;
  bool access_account_query_unavailable_ = false;
  std::vector<base::OnceCallback<void(base::DictValue)>> access_account_waiters_;
#endif
  bool initialized_ = false;
  const std::string torrent_owner_id_;
  raw_ptr<PrefService> prefs_ = nullptr;
  raw_ptr<Profile> profile_ = nullptr;
  std::optional<std::string> ReadContentLanguageRule(const std::string& key) const;
  bool WriteContentLanguageRule(const std::string& key,
                                const std::optional<std::string>& language);
  base::DictValue private_site_languages_;
  PrivacyEventStore privacy_events_;
  std::unique_ptr<FilterListUpdater> filter_list_updater_;
  std::unique_ptr<ThreatFeedUpdater> threat_feed_updater_;
  std::unique_ptr<CookieJanitor> cookie_janitor_;
  std::unique_ptr<ModelProviderClient> model_client_;
  std::map<std::string, std::string> model_api_keys_;
  uint64_t model_settings_revision_ = 0;
  bool model_settings_write_pending_ = false;
  bool model_credentials_loading_ = false;
  bool model_credentials_loaded_ = false;
  bool model_credentials_available_ = true;
  std::string typesafe_api_key_;
  bool typesafe_credential_loading_ = false;
  bool typesafe_credential_loaded_ = false;
  bool typesafe_credential_available_ = true;
  bool typesafe_settings_update_pending_ = false;
  uint64_t typesafe_settings_generation_ = 0;
  std::unique_ptr<AiControl> ai_control_;
  mojo::ReceiverSet<chrome::mojom::AegisHost, int> host_receivers_;
  base::ScopedObservation<Profile, ProfileObserver> profile_observation_{this};
  base::ScopedMultiSourceObservation<Profile, ProfileObserver>
      incognito_profile_observations_{this};
  base::ObserverList<AegisServiceObserver> observers_;
  base::RetainingOneShotTimer observer_notification_timer_;
  size_t cdp_ws_clients_ = 0;

  struct MinerDocumentState {
    MinerSignalWindow window;
    base::TimeTicks last_update;
    bool likely_mining_reported = false;
  };
  std::map<std::string, MinerDocumentState> miner_documents_;

  void InstallReporterCallbacks();
  void ClearReporterCallbacks();
  static void RouteBlockedReport(GURL url,
                                 std::string reason,
                                 std::string cname_alias,
                                 std::string source_site,
                                 std::string document_id);
  static void RouteStrippedReferrerReport(std::string host,
                                          std::vector<std::string> keys,
                                          std::string source_site,
                                          std::string document_id);
  static void RouteStrippedParamsReport(std::string host,
                                        std::vector<std::string> keys,
                                        std::string source_site,
                                        std::string document_id);
  static void RouteMinerSignals(std::string document_id,
                                std::string site_key,
                                std::string display_domain,
                                MinerRuntimeSignals signals);
  static void RouteCdpClientCount(size_t count);
  void OnBlockedReport(GURL url,
                       std::string reason,
                       std::string cname_alias,
                       std::string source_site,
                       std::string document_id);
  void OnStrippedReferrerReport(std::string host,
                                std::vector<std::string> keys,
                                std::string source_site,
                                std::string document_id);
  void OnStrippedParamsReport(std::string host,
                              std::vector<std::string> keys,
                              std::string source_site,
                              std::string document_id);
  void OnMinerSignals(std::string document_id,
                      std::string site_key,
                      std::string display_domain,
                      MinerRuntimeSignals signals);
  bool OwnsDocument(const std::string& document_id) const;
  bool IsCurrentProfileDocument(const std::string& document_id,
                                const std::string& site_key) const;
  AegisService* SharedRulesService();
  const AegisService* SharedRulesService() const;
  void ShutdownForProfile();
  void OnModelChat(std::string provider,
                   SummarizeResult fallback,
                   base::OnceCallback<void(SummarizeResult)> done,
                   bool ok,
                   std::string error,
                   std::string content);
  void LoadModelCredentials();
  void OnModelCredentialsLoaded(
      scoped_refptr<os_crypt_async::Encryptor> encryptor);
  void SaveModelApiKey(std::string provider,
                       std::string base_url,
                       std::string model,
                       std::string api_key,
                       base::OnceCallback<void(bool, std::string)> done,
                       scoped_refptr<os_crypt_async::Encryptor> encryptor);
  void LoadTypeSafeCredential();
  void OnTypeSafeCredentialLoaded(
      scoped_refptr<os_crypt_async::Encryptor> encryptor);
  std::optional<std::string> ValidateTypeSafeSettingsMutation(
      const std::string& api_key,
      bool clear_api_key) const;
  void ClearTypeSafeGoalRoutingSettings(
      TypeSafeSettingsCallback done);
  void SetTypeSafeGoalRoutingEnabledOnly(
      bool enabled,
      TypeSafeSettingsCallback done);
  void BeginSaveTypeSafeApiKey(
      uint64_t generation,
      bool enabled,
      std::string api_key,
      TypeSafeSettingsCallback done);
  void SaveTypeSafeApiKey(
      uint64_t generation,
      bool enabled,
      std::string api_key,
      TypeSafeSettingsCallback done,
      scoped_refptr<os_crypt_async::Encryptor> encryptor);
  void PersistModelConfiguration(const std::string& provider,
                                 const std::string& base_url,
                                 const std::string& model);
  std::string EffectiveModelApiKey(const std::string& provider,
                                   const std::string& base_url,
                                   const std::string& candidate) const;
  void PushPrivacyEvent(PrivacyEvent event);
  void NotifyObservers();
  std::string ResolveDocumentContext(const std::string& local_frame_token,
                                     int render_process_id,
                                     std::string* site_key) const;

  base::WeakPtrFactory<AegisService> weak_ptr_factory_{this};
};

}  // namespace aegis

#endif  // CHROME_BROWSER_AEGIS_AEGIS_SERVICE_H_
