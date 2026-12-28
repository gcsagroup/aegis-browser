// Copyright 2026 GCSA
// Intended path: chrome/browser/aegis/aegis_service.cc

#include "chrome/browser/aegis/aegis_service.h"
#include "third_party/blink/public/common/aegis/fingerprint_guard.h"
#include "third_party/icu/source/common/unicode/unistr.h"
#include "third_party/icu/source/i18n/unicode/timezone.h"
#include "chrome/browser/aegis/agent/agent_generation_profile_json.h"
#include "chrome/browser/aegis/agent/agent_model_accounting_json.h"

#include <algorithm>
#include <limits>
#include <string_view>

#include "base/base64.h"
#include "base/check.h"
#include "base/containers/flat_set.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/json/json_reader.h"
#include "base/rand_util.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/notreached.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/stringprintf.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "base/unguessable_token.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/aegis_ai_control.h"
#include "chrome/browser/aegis/aegis_bounce_observer.h"
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "chrome/browser/aegis/aegis_city_presets.h"
#include "content/public/browser/site_geolocation_pin.h"
#endif
#include "chrome/browser/aegis/aegis_cookie_janitor.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#include "chrome/browser/aegis/agent/aegis_agent_service.h"
#include "chrome/browser/aegis/agent/aegis_agent_service_factory.h"
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "chrome/browser/aegis/aegis_torrent_client.h"
#endif
#include "chrome/browser/aegis/filter_list_updater.h"
#include "chrome/browser/aegis/model_provider_client.h"
#include "chrome/browser/aegis/threat_feed_updater.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/ui/tab_contents/tab_contents_iterator.h"
#include "chrome/common/aegis/aegis_block_reporter.h"
#include "chrome/common/aegis/builtin_phish_hosts.h"
#include "chrome/common/aegis/cdp_target_filter.h"
#include "chrome/common/aegis/cdp_ws_hook.h"
#include "chrome/common/aegis/features.h"
#include "chrome/common/aegis/filter_list_matcher.h"
#include "chrome/common/aegis/miner_guard_reporter.h"
#include "chrome/common/aegis/phish_score.h"
#include "chrome/common/aegis/pref_names.h"
#include "chrome/common/aegis/site_control.h"
#include "components/os_crypt/async/browser/os_crypt_async.h"
#include "components/os_crypt/async/common/encryptor.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/btm_service.h"
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "third_party/blink/public/common/tokens/tokens.h"
#include "url/gurl.h"

namespace aegis {
namespace {

constexpr base::TimeDelta kObserverNotificationInterval =
    base::Milliseconds(250);
constexpr base::TimeDelta kMinerObservationWindow = base::Seconds(30);
constexpr size_t kMaxMinerDocuments = 100;
constexpr size_t kMaxModelApiKeyBytes = 4096;
constexpr size_t kMaxAgentModelCatalogEntries = 8;
constexpr std::string_view kLegacyOllamaBaseUrl = "http://127.0.0.1:11434";
constexpr std::string_view kLegacyOllamaModel = "llama3.2:3b";

bool IsValidModelApiKey(std::string_view key) {
  if (key.empty() || key.size() > kMaxModelApiKeyBytes ||
      !base::IsStringUTF8(key)) {
    return false;
  }
  return std::ranges::none_of(
      key, [](unsigned char c) { return c <= 0x20 || c == 0x7f; });
}

std::optional<std::string> NormalizeModelBaseUrl(ModelProvider provider,
                                                 std::string_view candidate) {
  std::string value(base::TrimWhitespaceASCII(candidate, base::TRIM_ALL));
  if (value.empty()) {
    value = std::string(DefaultModelBaseUrl(provider));
  }
  const GURL parsed(value);
  if (!IsAllowedModelBaseUrl(provider, parsed)) {
    return std::nullopt;
  }

  std::string path(parsed.path());
  while (path.size() > 1 && path.ends_with('/')) {
    path.pop_back();
  }
  if (path == parsed.path()) {
    return parsed.spec();
  }
  GURL::Replacements replacements;
  replacements.SetPathStr(path);
  return parsed.ReplaceComponents(replacements).spec();
}

std::string_view AgentModelSelectionModeName(
    agent::AgentModelSelectionMode mode) {
  switch (mode) {
    case agent::AgentModelSelectionMode::kFixed:
      return "fixed";
    case agent::AgentModelSelectionMode::kBalanced:
      return "balanced";
    case agent::AgentModelSelectionMode::kQuality:
      return "quality";
    case agent::AgentModelSelectionMode::kCost:
      return "cost";
    case agent::AgentModelSelectionMode::kLocalOnly:
      return "local_only";
  }
  NOTREACHED();
}

agent::AgentModelSelectionMode ParseAgentModelSelectionMode(
    std::string_view value) {
  if (value == "balanced") {
    return agent::AgentModelSelectionMode::kBalanced;
  }
  if (value == "quality") {
    return agent::AgentModelSelectionMode::kQuality;
  }
  if (value == "cost") {
    return agent::AgentModelSelectionMode::kCost;
  }
  if (value == "local_only") {
    return agent::AgentModelSelectionMode::kLocalOnly;
  }
  return agent::AgentModelSelectionMode::kFixed;
}

std::string ModelCredentialKey(ModelProvider provider,
                               const std::string& normalized_base_url) {
  return std::string(ModelProviderId(provider)) + "|" + normalized_base_url;
}

bool IsValidModelCredentialKey(std::string_view key) {
  const size_t separator = key.find('|');
  if (separator == std::string_view::npos) {
    return false;
  }
  const std::optional<ModelProvider> provider =
      ParseModelProvider(key.substr(0, separator));
  if (!provider) {
    return false;
  }
  const std::string_view base_url = key.substr(separator + 1);
  const std::optional<std::string> normalized =
      NormalizeModelBaseUrl(*provider, base_url);
  return normalized && ModelCredentialKey(*provider, *normalized) == key;
}

bool HasUserSetting(PrefService* prefs, const char* name) {
  const PrefService::Preference* preference = prefs->FindPreference(name);
  return preference && preference->HasUserSetting();
}

std::optional<agent::AgentModelCatalogEntry> DeserializeAgentModelCatalogEntry(
    const base::DictValue& item) {
  const std::string* id = item.FindString("id");
  const std::string* provider_name = item.FindString("provider");
  const std::string* base_url = item.FindString("base_url");
  const std::string* model = item.FindString("model");
  const std::optional<bool> enabled = item.FindBool("enabled");
  const std::optional<bool> tools = item.FindBool("supports_tool_calls");
  const std::optional<bool> long_context =
      item.FindBool("supports_long_context");
  const std::optional<bool> reasoning =
      item.FindBool("supports_strong_reasoning");
  const std::optional<int> quality = item.FindInt("quality_score");
  const std::optional<int> latency = item.FindInt("latency_score");
  const std::optional<int> priority = item.FindInt("priority");
  const std::optional<ModelProvider> provider =
      provider_name ? ParseModelProvider(*provider_name) : std::nullopt;
  const std::optional<std::string> endpoint =
      provider && base_url ? NormalizeModelBaseUrl(*provider, *base_url)
                           : std::nullopt;
  if (!id || !model || !enabled || !tools || !long_context || !reasoning ||
      !quality || !latency || !priority || !provider || !endpoint ||
      !IsValidModelName(*provider, *model)) {
    return std::nullopt;
  }
  agent::AgentModelCatalogEntry entry{
      .id = *id,
      .destination =
          {.kind = IsLocalModelEndpoint(*provider, GURL(*endpoint))
                       ? agent::AgentModelDestination::Kind::kLoopback
                       : agent::AgentModelDestination::Kind::kCloud,
           .provider = std::string(ModelProviderId(*provider)),
           .endpoint = *endpoint,
           .model = *model},
      .enabled = *enabled,
      .authorized = true,
      .supports_tool_calls = *tools,
      .supports_long_context = *long_context,
      .supports_strong_reasoning = *reasoning,
      .quality_score = *quality,
      .latency_score = *latency,
      .priority = *priority};
  if (const base::Value* cost =
          item.Find("cost_microusd_per_million_tokens")) {
    int64_t parsed = 0;
    if (cost->is_int()) {
      // Read catalogs saved before prices used lossless decimal strings.
      parsed = cost->GetInt();
    } else if (!cost->is_string() ||
               !base::StringToInt64(cost->GetString(), &parsed)) {
      return std::nullopt;
    }
    entry.cost_microusd_per_million_tokens = parsed;
  }
  if (!agent::ReadGenerationPolicy(item, &entry.generation_policy) ||
      !agent::ReadTokenPrices(item, "token_prices", &entry.token_prices)) {
    return std::nullopt;
  }
  return entry.IsValid() ? std::make_optional(std::move(entry)) : std::nullopt;
}

std::optional<base::DictValue> SerializeAgentModelCatalogEntry(
    agent::AgentModelCatalogEntry* entry,
    base::flat_set<std::string>* ids) {
  const std::optional<ModelProvider> provider =
      ParseModelProvider(entry->destination.provider);
  const std::optional<std::string> endpoint =
      provider ? NormalizeModelBaseUrl(*provider, entry->destination.endpoint)
               : std::nullopt;
  if (!provider || !endpoint ||
      !IsValidModelName(*provider, entry->destination.model) ||
      !ids->insert(entry->id).second) {
    return std::nullopt;
  }
  entry->destination.provider = std::string(ModelProviderId(*provider));
  entry->destination.endpoint = *endpoint;
  entry->destination.kind =
      IsLocalModelEndpoint(*provider, GURL(*endpoint))
          ? agent::AgentModelDestination::Kind::kLoopback
          : agent::AgentModelDestination::Kind::kCloud;
  entry->authorized = true;
  if (!entry->IsValid()) {
    return std::nullopt;
  }
  base::DictValue item;
  item.Set("id", entry->id);
  item.Set("provider", entry->destination.provider);
  item.Set("base_url", entry->destination.endpoint);
  item.Set("model", entry->destination.model);
  item.Set("enabled", entry->enabled);
  item.Set("supports_tool_calls", entry->supports_tool_calls);
  item.Set("supports_long_context", entry->supports_long_context);
  item.Set("supports_strong_reasoning", entry->supports_strong_reasoning);
  item.Set("quality_score", entry->quality_score);
  item.Set("latency_score", entry->latency_score);
  item.Set("priority", entry->priority);
  agent::WriteGenerationPolicy(entry->generation_policy, &item);
  item.Set("token_prices", agent::SerializeTokenPrices(entry->token_prices));
  if (entry->cost_microusd_per_million_tokens) {
    item.Set("cost_microusd_per_million_tokens",
             base::NumberToString(*entry->cost_microusd_per_million_tokens));
  }
  return item;
}

bool IsValidAgentModelSelectionMode(agent::AgentModelSelectionMode mode) {
  return mode >= agent::AgentModelSelectionMode::kFixed &&
         mode <= agent::AgentModelSelectionMode::kLocalOnly;
}

std::optional<std::string> LegacyOllamaBaseToOpenAI(
    std::string_view legacy_base_url) {
  std::optional<std::string> normalized =
      NormalizeModelBaseUrl(ModelProvider::kOpenAI, legacy_base_url);
  if (!normalized) {
    return std::nullopt;
  }
  const GURL parsed(*normalized);
  if (parsed.path() != "/") {
    return normalized;
  }
  GURL::Replacements replacements;
  replacements.SetPathStr("/v1");
  return parsed.ReplaceComponents(replacements).spec();
}

void MigrateLegacyOllamaSettings(PrefService* pref_service) {
  const bool explicit_model_provider =
      HasUserSetting(pref_service, prefs::kModelProvider);
  const bool explicit_ollama_provider =
      explicit_model_provider &&
      pref_service->GetString(prefs::kModelProvider) == "ollama";
  const bool has_new_model_setting =
      explicit_model_provider ||
      HasUserSetting(pref_service, prefs::kModelBaseUrl) ||
      HasUserSetting(pref_service, prefs::kModelName);
  const bool has_legacy_setting =
      HasUserSetting(pref_service, prefs::kOllamaBaseUrl) ||
      HasUserSetting(pref_service, prefs::kOllamaModel);
  if (!explicit_ollama_provider &&
      (has_new_model_setting || !has_legacy_setting)) {
    return;
  }

  std::string legacy_base_url;
  std::string legacy_model;
  if (explicit_ollama_provider) {
    legacy_base_url = pref_service->GetString(prefs::kModelBaseUrl);
    legacy_model = pref_service->GetString(prefs::kModelName);
  }
  if (legacy_base_url.empty()) {
    legacy_base_url = pref_service->GetString(prefs::kOllamaBaseUrl);
  }
  if (legacy_model.empty()) {
    legacy_model = pref_service->GetString(prefs::kOllamaModel);
  }
  if (legacy_base_url.empty()) {
    legacy_base_url = std::string(kLegacyOllamaBaseUrl);
  }
  if (legacy_model.empty()) {
    legacy_model = std::string(kLegacyOllamaModel);
  }

  std::optional<std::string> migrated_base_url =
      LegacyOllamaBaseToOpenAI(legacy_base_url);
  if (!migrated_base_url ||
      !IsValidModelName(ModelProvider::kOpenAI, legacy_model)) {
    return;
  }
  pref_service->SetString(prefs::kModelProvider,
                          std::string(ModelProviderId(ModelProvider::kOpenAI)));
  pref_service->SetString(prefs::kModelBaseUrl, *migrated_base_url);
  pref_service->SetString(prefs::kModelName, legacy_model);
}

int64_t NowUnixSeconds() {
  return (base::Time::Now() - base::Time::UnixEpoch()).InSeconds();
}

std::string SafeToken(std::string value, size_t max_length) {
  value = base::ToLowerASCII(value);
  value.erase(std::remove_if(value.begin(), value.end(),
                             [](char c) {
                               return !base::IsAsciiAlphaNumeric(c) &&
                                      c != '_' && c != '-' && c != '.';
                             }),
              value.end());
  if (value.size() > max_length) {
    value.resize(max_length);
  }
  return value;
}

std::vector<std::string> SafeDetails(const std::vector<std::string>& values) {
  std::vector<std::string> result;
  for (const std::string& value : values) {
    const std::string safe = SafeToken(value, 32);
    if (safe.empty() || std::ranges::find(result, safe) != result.end()) {
      continue;
    }
    result.push_back(safe);
    if (result.size() >= PrivacyEventStore::kMaxDetails) {
      break;
    }
  }
  return result;
}

base::flat_set<AegisService*>& ActiveAegisServices() {
  static base::NoDestructor<base::flat_set<AegisService*>> services;
  return *services;
}

#if !BUILDFLAG(IS_ANDROID)
constexpr base::TimeDelta kIncognitoAvailabilityPollInterval =
    base::Milliseconds(50);
constexpr base::TimeDelta kIncognitoAvailabilitySlowPollInterval =
    base::Seconds(1);
constexpr int kIncognitoAvailabilityPollRetries = 80;

bool HasActivePrimaryIncognitoProfile(Profile* requesting_profile) {
  auto has_primary_incognito = [](Profile* profile) {
    if (!profile) {
      return false;
    }
    Profile* original = profile->GetOriginalProfile();
    return original && original->IsRegularProfile() &&
           original->HasPrimaryOTRProfile();
  };
  if (has_primary_incognito(requesting_profile)) {
    return true;
  }
  for (AegisService* service : ActiveAegisServices()) {
    if (has_primary_incognito(service->profile())) {
      return true;
    }
  }
  if (!g_browser_process || !g_browser_process->profile_manager()) {
    return false;
  }
  for (Profile* loaded :
       g_browser_process->profile_manager()->GetLoadedProfiles()) {
    if (loaded->IsRegularProfile() && loaded->HasPrimaryOTRProfile()) {
      return true;
    }
  }
  return false;
}
#endif

}  // namespace

AegisService::AegisService(Profile* profile)
    : torrent_owner_id_(base::UnguessableToken::Create().ToString()) {
  CHECK(profile);
  CHECK(IsAegisProfileSupported(profile));
  profile_ = profile;
  profile_observation_.Observe(profile);
  if (profile->IsRegularProfile() && profile->HasPrimaryOTRProfile()) {
#if !BUILDFLAG(IS_ANDROID)
    Profile* incognito =
        profile->GetPrimaryOTRProfile(/*create_if_needed=*/false);
    CHECK(incognito);
    incognito_profile_observations_.AddObservation(incognito);
#endif
    DisableAiControlForIncognito();
  }
  if (!IsEnabled()) {
    VLOG(1) << "Aegis product disabled; Incognito guard remains active";
    return;
  }
  prefs_ = profile->GetPrefs();
  initialized_ = true;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  content::SetSiteGeolocationPinLookup(
      profile,
      base::BindRepeating(
          [](base::WeakPtr<AegisService> service,
             const GURL& origin) -> std::optional<content::SiteGeolocationPin> {
            auto pin =
                service ? service->SiteGeolocationPin(origin) : std::nullopt;
            if (!pin) {
              return std::nullopt;
            }
            return content::SiteGeolocationPin{pin->latitude, pin->longitude};
          },
          weak_ptr_factory_.GetWeakPtr()));
#endif
  // Torrent ownership is process- and Profile-session-scoped. The registry is
  // authoritative; never resurrect a task id persisted by an older session.
  prefs_->SetString(prefs::kLastTorrentTaskId, std::string());
  if (profile->IsIncognitoProfile() && profile->IsPrimaryOTRProfile()) {
    DisableAiControlForIncognito();
  }
  if (profile->IsOffTheRecord()) {
    // OTR model credentials are a fresh session namespace. Never inherit or
    // decrypt the original Profile's persisted ciphertexts. A process-wide
    // torrent client may still own a regular-Profile task, but its random owner
    // capability is different and cannot be restored or controlled here.
    prefs_->SetDict(prefs::kModelApiKeyCiphertexts, base::DictValue());
  } else {
    MigrateLegacyOllamaSettings(prefs_);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    MigrateCityLanguages(profile, *this);
#endif
  }
  // Public rule caches are maintained once by the original Profile. Incognito
  // services consume the in-memory matcher/index without writing to the
  // original Profile directory.
  if (!profile->IsOffTheRecord() &&
      base::FeatureList::IsEnabled(features::kAegisFilterListUpdater)) {
    filter_list_updater_ = std::make_unique<FilterListUpdater>(profile);
    // LoadFromDisk 完成后再决定是否自动更新，避免缓存未读完就重新下载。
    filter_list_updater_->LoadFromDisk();
  }
  if (!profile->IsOffTheRecord() && IsPhishInterstitialEnabled()) {
    threat_feed_updater_ = std::make_unique<ThreatFeedUpdater>(profile);
    threat_feed_updater_->LoadFromDisk();
  }
  if (base::FeatureList::IsEnabled(features::kAegisCookieJanitor) &&
      IsCookieJanitorEnabled()) {
    cookie_janitor_ = std::make_unique<CookieJanitor>(profile);
    cookie_janitor_->Start();
  }
  if (base::FeatureList::IsEnabled(features::kAegisBounceTracking)) {
    if (content::BtmService* btm = content::BtmService::Get(profile)) {
      BounceObserver::CreateFor(btm, profile);
    }
  }
  model_client_ = std::make_unique<ModelProviderClient>();
  LoadModelCredentials();
  LoadTypeSafeCredential();
  InstallReporterCallbacks();
#if !BUILDFLAG(IS_ANDROID)
  if (!profile->IsOffTheRecord()) {
    ai_control_ = std::make_unique<AiControl>();
    if (prefs_ && prefs_->GetBoolean(prefs::kAiControlEnabled) &&
        (IsRemoteCdpBlockedForIncognito() || !IsAiControlAvailable() ||
         !ai_control_->Start())) {
      prefs_->SetBoolean(prefs::kAiControlEnabled, false);
    }
  }
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  InitializeAccessAccountRefresh();
#endif
  LOG(INFO) << "GCSA-aegis initialized for profile"
            << (IsTrackerBlockingEnabled() ? " (tracker blocking on)"
                                           : " (tracker blocking off)");
}

AegisService::~AegisService() {
  ShutdownForProfile();
}

bool AegisService::IsInitializedForProfile(const Profile* profile) const {
  return initialized_ && profile_ == profile;
}

void AegisService::OnProfileWillBeDestroyed(Profile* profile) {
#if !BUILDFLAG(IS_ANDROID)
  if (profile_ && profile_ != profile && profile_->IsRegularProfile() &&
      profile->IsPrimaryOTRProfile() &&
      profile->GetOriginalProfile() == profile_ &&
      incognito_profile_observations_.IsObservingSource(profile)) {
    // ProfileDestroyer sends this notification before it waits for OTR render
    // processes and erases the Profile from the original Profile's map. Stop
    // observing the retiring object immediately, then wait through a weak OTR
    // reference until that exact Profile is actually gone.
    base::WeakPtr<Profile> retiring_incognito = profile->GetWeakPtr();
    incognito_profile_observations_.RemoveObservation(profile);
    content::GetUIThreadTaskRunner({})->PostTask(
        FROM_HERE,
        base::BindOnce(
            &AegisService::NotifyAiControlAvailabilityWhenIncognitoDestroyed,
            std::move(retiring_incognito),
            kIncognitoAvailabilityPollRetries));
    return;
  }
#endif  // !BUILDFLAG(IS_ANDROID)
#if !BUILDFLAG(IS_ANDROID)
  if (profile_ == profile && profile->IsRegularProfile() &&
      profile->HasPrimaryOTRProfile()) {
    // A regular Profile can be unloaded while its last Incognito Profile is
    // still waiting on renderer teardown. Its own service is about to stop
    // observing the child, so leave an OTR-weak completion task that can
    // refresh WebUIs belonging to other regular Profiles.
    Profile* incognito =
        profile->GetPrimaryOTRProfile(/*create_if_needed=*/false);
    CHECK(incognito);
    content::GetUIThreadTaskRunner({})->PostTask(
        FROM_HERE,
        base::BindOnce(
            &AegisService::NotifyAiControlAvailabilityWhenIncognitoDestroyed,
            incognito->GetWeakPtr(), kIncognitoAvailabilityPollRetries));
  }
#endif  // !BUILDFLAG(IS_ANDROID)
  if (profile_ == profile) {
    ShutdownForProfile();
  }
}

void AegisService::OnOffTheRecordProfileCreated(Profile* off_the_record) {
  if (!profile_ || !profile_->IsRegularProfile() ||
      !IsAegisProfileSupported(off_the_record) ||
      off_the_record->GetOriginalProfile() != profile_) {
    return;
  }
#if !BUILDFLAG(IS_ANDROID)
  if (!incognito_profile_observations_.IsObservingSource(off_the_record)) {
    incognito_profile_observations_.AddObservation(off_the_record);
  }
#endif
  DisableAiControlForIncognito();
}

// static
void AegisService::DisableAiControlForIncognito() {
  // Set the process-level policy first so no remote operation can race the
  // asynchronous listener shutdown or the first Incognito tab creation.
  SetRemoteCdpBlockedForIncognito(true);
  StopAllRemoteDebuggingTransportsForIncognito();
#if !BUILDFLAG(IS_ANDROID)
  std::vector<base::WeakPtr<AegisService>> regular_services;
  for (AegisService* service : ActiveAegisServices()) {
    if (!service->profile_ || service->profile_->IsOffTheRecord()) {
      continue;
    }
    regular_services.push_back(service->weak_ptr_factory_.GetWeakPtr());
  }
  for (base::WeakPtr<AegisService>& service : regular_services) {
    if (!service) {
      continue;
    }
    if (service->prefs_) {
      service->prefs_->SetBoolean(prefs::kAiControlEnabled, false);
    }
    if (service->ai_control_) {
      service->ai_control_->Stop();
    }
    service->cdp_ws_clients_ = 0;
    service->NotifyObservers();
  }
#endif
}

// static
void AegisService::NotifyAiControlAvailabilityChanged() {
#if !BUILDFLAG(IS_ANDROID)
  std::vector<base::WeakPtr<AegisService>> regular_services;
  for (AegisService* service : ActiveAegisServices()) {
    if (service->profile_ && service->profile_->IsRegularProfile()) {
      regular_services.push_back(service->weak_ptr_factory_.GetWeakPtr());
    }
  }
  // Observer callbacks may synchronously tear down another Profile service.
  // Iterate a weak snapshot rather than the mutable process registry.
  for (base::WeakPtr<AegisService>& service : regular_services) {
    if (service) {
      service->NotifyObservers();
    }
  }
#endif
}

// static
void AegisService::NotifyAiControlAvailabilityWhenIncognitoDestroyed(
    base::WeakPtr<Profile> retiring_incognito,
    int retries_remaining) {
#if !BUILDFLAG(IS_ANDROID)
  if (!retiring_incognito) {
    // Recompute globally: another primary OTR may have opened while this exact
    // Profile was retiring, in which case WebUIs must remain unavailable.
    NotifyAiControlAvailabilityChanged();
    return;
  }
  const bool fast_poll = retries_remaining > 0;
  content::GetUIThreadTaskRunner({})->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(
          &AegisService::NotifyAiControlAvailabilityWhenIncognitoDestroyed,
          std::move(retiring_incognito),
          fast_poll ? retries_remaining - 1 : 0),
      fast_poll ? kIncognitoAvailabilityPollInterval
                : kIncognitoAvailabilitySlowPollInterval);
#else
  (void)retiring_incognito;
  (void)retries_remaining;
#endif
}

void AegisService::Shutdown() {
  ShutdownForProfile();
}

void AegisService::ShutdownForProfile() {
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  StopAccessAccountRefresh();
#endif
  profile_observation_.Reset();
  incognito_profile_observations_.RemoveAllObservations();
  if (!initialized_) {
    profile_ = nullptr;
    return;
  }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  // The utility process outlives chrome://aegis pages. Revoke this Profile's
  // capability before clearing any state so a late StartTorrent callback is
  // immediately cancelled. Already-written user files are intentionally kept.
  AegisTorrentClient::GetInstance()->RevokeOwnerTasks(torrent_owner_id_);
#endif
  if (prefs_) {
    prefs_->SetString(prefs::kLastTorrentTaskId, std::string());
  }
  host_receivers_.Clear();
  ClearReporterCallbacks();
  if (ai_control_) {
    ai_control_->Stop();
  }
  ai_control_.reset();
  model_client_.reset();
  model_api_keys_.clear();
  model_credentials_loading_ = false;
  model_credentials_loaded_ = false;
  model_credentials_available_ = true;
  typesafe_api_key_.clear();
  typesafe_credential_loading_ = false;
  typesafe_credential_loaded_ = false;
  typesafe_credential_available_ = true;
  typesafe_settings_update_pending_ = false;
  ++typesafe_settings_generation_;
  if (cookie_janitor_) {
    cookie_janitor_->Stop();
  }
  cookie_janitor_.reset();
  threat_feed_updater_.reset();
  filter_list_updater_.reset();
  observer_notification_timer_.Stop();
  privacy_events_.Clear();
  miner_documents_.clear();
  cdp_ws_clients_ = 0;
  prefs_ = nullptr;
  profile_ = nullptr;
  initialized_ = false;
  NotifyObservers();
}

AegisService* AegisService::SharedRulesService() {
  if (!profile_ || !profile_->IsOffTheRecord()) {
    return this;
  }
  return AegisServiceFactory::GetForProfile(profile_->GetOriginalProfile());
}

const AegisService* AegisService::SharedRulesService() const {
  return const_cast<AegisService*>(this)->SharedRulesService();
}

bool AegisService::IsEnabled() const {
  return base::FeatureList::IsEnabled(features::kAegisEnabled);
}

bool AegisService::IsTrackerBlockingEnabled() const {
  if (!IsEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisTrackerBlocking)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kTrackerBlockingEnabled);
}

bool AegisService::IsPhishInterstitialEnabled() const {
  if (!IsEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisPhishInterstitial)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kPhishInterstitialEnabled);
}

bool AegisService::IsFingerprintGuardEnabled() const {
  return features::IsFingerprintGuardGloballyEnabled(
      !prefs_ || prefs_->GetBoolean(prefs::kFingerprintGuardEnabled));
}

bool AegisService::IsMinerGuardEnabled() const {
  return features::IsMinerGuardGloballyEnabled(
      !prefs_ || prefs_->GetBoolean(prefs::kMinerGuardEnabled));
}

void AegisService::SetTrackerBlockingEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kTrackerBlockingEnabled, enabled);
  }
  NotifyObservers();
}

void AegisService::SetPhishInterstitialEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kPhishInterstitialEnabled, enabled);
  }
  if (initialized_ && profile_ && !profile_->IsOffTheRecord() && enabled &&
      !threat_feed_updater_) {
    threat_feed_updater_ = std::make_unique<ThreatFeedUpdater>(profile_);
    threat_feed_updater_->LoadFromDisk();
  } else if (!enabled) {
    threat_feed_updater_.reset();
  }
  NotifyObservers();
}

void AegisService::SetFingerprintGuardEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kFingerprintGuardEnabled, enabled);
  }
  NotifyObservers();
}

void AegisService::SetMinerGuardEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kMinerGuardEnabled, enabled);
  }
  if (!enabled) {
    miner_documents_.clear();
  }
  NotifyObservers();
}

bool AegisService::IsFilterListAutoUpdateEnabled() const {
  if (!IsEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisFilterListUpdater)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kFilterListAutoUpdateEnabled);
}

bool AegisService::IsFilterListUpdating() const {
  const AegisService* rules = SharedRulesService();
  return rules && rules->filter_list_updater_ &&
         rules->filter_list_updater_->updating();
}

int AegisService::FilterListHostCount() const {
  return static_cast<int>(
      FilterListMatcher::GetInstance()->compiled_host_count());
}

int64_t AegisService::FilterListLastUpdated() const {
  const AegisService* rules = SharedRulesService();
  if (!rules || !rules->prefs_) {
    return 0;
  }
  return rules->prefs_->GetInt64(prefs::kFilterListLastUpdated);
}

std::string AegisService::FilterListLastError() const {
  const AegisService* rules = SharedRulesService();
  if (!rules || !rules->prefs_) {
    return std::string();
  }
  return rules->prefs_->GetString(prefs::kFilterListLastError);
}

void AegisService::SetFilterListAutoUpdateEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kFilterListAutoUpdateEnabled, enabled);
  }
  if (filter_list_updater_) {
    filter_list_updater_->OnAutoUpdateEnabledChanged();
  }
  NotifyObservers();
}

bool AegisService::IsLinkSanitizeEnabled() const {
  if (!IsEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisLinkSanitize)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kLinkSanitizeEnabled);
}

bool AegisService::IsCookieJanitorEnabled() const {
  if (!IsEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisCookieJanitor)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kCookieJanitorEnabled);
}

void AegisService::SetLinkSanitizeEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kLinkSanitizeEnabled, enabled);
  }
  NotifyObservers();
}

void AegisService::SetCookieJanitorEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kCookieJanitorEnabled, enabled);
  }
  NotifyObservers();
  if (!enabled) {
    if (cookie_janitor_) {
      cookie_janitor_->Stop();
    }
    return;
  }
  if (!cookie_janitor_ && profile_ &&
      base::FeatureList::IsEnabled(features::kAegisCookieJanitor)) {
    cookie_janitor_ = std::make_unique<CookieJanitor>(profile_);
  }
  if (cookie_janitor_) {
    cookie_janitor_->Start();
  }
}

bool AegisService::IsCnameUncloakEnabled() const {
  if (!IsTrackerBlockingEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisCnameUncloak)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kCnameUncloakEnabled);
}

bool AegisService::IsBounceTrackingEnabled() const {
  if (!IsEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisBounceTracking)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kBounceTrackingEnabled);
}

void AegisService::SetCnameUncloakEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kCnameUncloakEnabled, enabled);
  }
  NotifyObservers();
}

void AegisService::SetBounceTrackingEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kBounceTrackingEnabled, enabled);
  }
  NotifyObservers();
}

bool AegisService::IsPolicyWorkerEnabled() const {
  if (!IsEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisPolicyWorker)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kPolicyWorkerEnabled);
}

bool AegisService::IsPrivacyAiEnabled() const {
  if (!IsEnabled() ||
      !base::FeatureList::IsEnabled(features::kAegisPrivacyAi)) {
    return false;
  }
  if (!prefs_) {
    return true;
  }
  return prefs_->GetBoolean(prefs::kPrivacyAiEnabled);
}

void AegisService::SetPolicyWorkerEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kPolicyWorkerEnabled, enabled);
  }
  NotifyObservers();
}

void AegisService::SetPrivacyAiEnabled(bool enabled) {
  if (prefs_) {
    prefs_->SetBoolean(prefs::kPrivacyAiEnabled, enabled);
  }
  NotifyObservers();
}

bool AegisService::IsAiControlAvailable() const {
#if BUILDFLAG(IS_ANDROID)
  return false;
#else
  return profile_ && !profile_->IsOffTheRecord() && IsEnabled() &&
         base::FeatureList::IsEnabled(features::kAegisAiControl) &&
         !HasActivePrimaryIncognitoProfile(profile_);
#endif
}

bool AegisService::IsAiControlEnabled() const {
#if BUILDFLAG(IS_ANDROID)
  return false;
#else
  if (!IsAiControlAvailable()) {
    return false;
  }
  if (!prefs_) {
    return false;
  }
  return prefs_->GetBoolean(prefs::kAiControlEnabled);
#endif
}

void AegisService::SetAiControlEnabled(bool enabled) {
#if BUILDFLAG(IS_ANDROID)
  (void)enabled;
#else
  if (!profile_ || profile_->IsOffTheRecord()) {
    return;
  }
  // Chromium's remote DevTools server is process-global and cannot constrain
  // a client to one BrowserContext. Incognito creation disables every Aegis
  // endpoint; reopening requires a later explicit user action.
  if (enabled && !IsAiControlAvailable()) {
    if (prefs_) {
      prefs_->SetBoolean(prefs::kAiControlEnabled, false);
    }
    if (ai_control_) {
      ai_control_->Stop();
    }
    NotifyObservers();
    return;
  }
  if (prefs_) {
    prefs_->SetBoolean(prefs::kAiControlEnabled, enabled);
  }
  if (!ai_control_) {
    ai_control_ = std::make_unique<AiControl>();
  }
  if (enabled && IsAiControlEnabled()) {
    SetRemoteCdpBlockedForIncognito(false);
    if (!ai_control_->Start()) {
      // Clearing the sticky post-Incognito latch is part of a successful
      // explicit restart. Preserve fail-closed state when the endpoint cannot
      // be opened or safely adopted.
      SetRemoteCdpBlockedForIncognito(true);
      if (prefs_) {
        prefs_->SetBoolean(prefs::kAiControlEnabled, false);
      }
    }
    NotifyObservers();
    return;
  }
  ai_control_->Stop();
  NotifyObservers();
#endif
}

void AegisService::AddObserver(AegisServiceObserver* observer) {
  observers_.AddObserver(observer);
}

void AegisService::RemoveObserver(AegisServiceObserver* observer) {
  observers_.RemoveObserver(observer);
}

// static
std::string AegisService::DocumentIdForWebContents(
    content::WebContents* web_contents) {
  if (!web_contents || !web_contents->GetPrimaryMainFrame()) {
    return std::string();
  }
  return web_contents->GetPrimaryMainFrame()->GetReportingSource().ToString();
}

PagePrivacySummary AegisService::GetPageSummary(
    content::WebContents* web_contents) const {
  PagePrivacySummary summary;
  if (!web_contents) {
    return summary;
  }
  summary.site_key =
      SiteKeyForHost(std::string(web_contents->GetLastCommittedURL().host()));
  summary.paused = IsSitePaused(summary.site_key);
  summary.events = privacy_events_.ForDocumentAndSite(
      DocumentIdForWebContents(web_contents), std::string());
  summary.site_history =
      privacy_events_.ForDocumentAndSite(std::string(), summary.site_key);
  summary.fingerprint_configured = IsFingerprintGuardEnabled();
#if BUILDFLAG(IS_MAC)
  summary.fingerprint_configured &=
      !IsFingerprintGuardDisabledForHost(web_contents->GetLastCommittedURL());
#endif
  for (const PrivacyEvent& event : summary.events) {
    if (event.kind == "miner") {
      summary.miner_alerts += event.count;
      continue;
    }
    summary.total += event.count;
    if (event.kind == "block") {
      summary.blocked += event.count;
    } else if (event.kind == "param") {
      summary.params += event.count;
    } else if (event.kind == "cookie") {
      summary.cookies += event.count;
    } else if (event.kind == "bounce") {
      summary.bounces += event.count;
    } else if (event.kind == "phish") {
      summary.phishing += event.count;
    }
  }
  return summary;
}

namespace {

bool IsSupportedSiteLanguage(std::string_view language) {
  return std::ranges::find(AegisService::kSiteLanguages, language,
                           &AegisService::SiteLanguage::tag) !=
         std::end(AegisService::kSiteLanguages);
}

// GURL 已将国际化域名和大小写规范为 ASCII。绝对域名的尾点不构成另一个主机。
std::string SitePreferenceHost(const GURL& url) {
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
    return {};
  }
  return std::string(base::TrimString(url.host(), ".", base::TRIM_TRAILING));
}

std::string ContentLanguageHostKey(const std::string& host,
                                   const std::string& site) {
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
  // 旧版用注册域键保存供子域继承的语言。盾牌新选的语言只属于当前主机。
  // 主机名不含斜杠，因此两条规则可以共存，旧资料无需迁移。
  if (!host.empty() && host == site) {
    return "host/" + host;
  }
#endif
  return host;
}

}  // namespace

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
bool AegisService::IsFingerprintGuardDisabledForHost(const GURL& url) const {
  const std::string host = SitePreferenceHost(url);
  return !host.empty() && profile_ && prefs_ &&
         prefs_->GetList(prefs::FingerprintDisabledHostsPref(
                             profile_->IsOffTheRecord())).contains(host);
}

uint64_t AegisService::FingerprintLaunchNonce() {
  static const uint64_t nonce = [] {
    const std::vector<uint8_t> bytes = base::RandBytesAsVector(sizeof(uint64_t));
    uint64_t value = 0;
    for (size_t i = 0; i < bytes.size(); ++i) {
      value |= static_cast<uint64_t>(bytes[i]) << (8 * i);
    }
    return value | 1;
  }();
  return nonce;
}

std::string CanonicalTimeZone(std::string_view id) {
  if (id.empty() || id.size() > 80 ||
      id.find_first_of(" \t\r\n") != std::string_view::npos) {
    return {};
  }
  icu::UnicodeString requested(id.data(), static_cast<int32_t>(id.size()));
  icu::UnicodeString canonical;
  UErrorCode status = U_ZERO_ERROR;
  icu::TimeZone::getCanonicalID(requested, canonical, status);
  if (U_FAILURE(status) || canonical.isEmpty()) {
    return {};
  }
  std::string result;
  canonical.toUTF8String(result);
  if (result == "Etc/UTC" || result == "Etc/GMT") {
    return "UTC";
  }
  return result;
}

AegisService::FingerprintSampleMode AegisService::GetFingerprintSampleMode(
    const GURL& url) const {
  const std::string host = SitePreferenceHost(url);
  const std::string* value =
      host.empty() || !prefs_ ? nullptr
                              : prefs_->GetDict(prefs::kFingerprintSampleModes).FindString(host);
  if (!value) {
    return FingerprintSampleMode::kFollow;
  }
  if (*value == "fixed") {
    return FingerprintSampleMode::kFixed;
  }
  if (*value == "launch") {
    return FingerprintSampleMode::kLaunch;
  }
  return FingerprintSampleMode::kFollow;
}

bool AegisService::SetFingerprintSampleMode(const GURL& url,
                                           FingerprintSampleMode mode) {
  const std::string host = SitePreferenceHost(url);
  if (host.empty() || !prefs_) {
    return false;
  }
  if (GetFingerprintSampleMode(url) == mode) {
    return true;
  }
  ScopedDictPrefUpdate modes(prefs_, prefs::kFingerprintSampleModes);
  if (mode == FingerprintSampleMode::kFollow) {
    modes->Remove(host);
  } else {
    modes->Set(host, mode == FingerprintSampleMode::kFixed ? "fixed" : "launch");
  }
  return true;
}

std::string AegisService::FingerprintSampleMark(const GURL& url) const {
  if (!prefs_) {
    return {};
  }
  const std::optional<std::vector<uint8_t>> secret = base::Base64Decode(
      prefs_->GetString(prefs::kFingerprintFarblingSecret));
  if (!secret) {
    return {};
  }
  const auto mode = GetFingerprintSampleMode(url);
  const auto blink_mode = mode == FingerprintSampleMode::kFixed
                              ? blink::aegis::FingerprintSampleMode::kFixed
                          : mode == FingerprintSampleMode::kLaunch
                              ? blink::aegis::FingerprintSampleMode::kLaunch
                              : blink::aegis::FingerprintSampleMode::kFollow;
  return blink::aegis::FingerprintSampleMark(
      SitePreferenceHost(url), *secret, blink_mode, FingerprintLaunchNonce(),
      static_cast<int64_t>(base::Time::Now().InSecondsFSinceUnixEpoch()));
}

std::string AegisService::SiteTimeZone(const GURL& url) const {
  const std::string host = SitePreferenceHost(url);
  const std::string* value =
      host.empty() || !prefs_ ? nullptr
                              : prefs_->GetDict(prefs::kSiteTimeZones).FindString(host);
  return value ? *value : std::string();
}

bool AegisService::SetSiteTimeZone(const GURL& url,
                                  std::optional<std::string> time_zone) {
  const std::string host = SitePreferenceHost(url);
  if (host.empty() || !prefs_) {
    return false;
  }
  std::string canonical;
  if (time_zone && !time_zone->empty()) {
    canonical = CanonicalTimeZone(*time_zone);
    if (canonical.empty()) {
      return false;
    }
  }
  if (SiteTimeZone(url) == canonical) {
    return true;
  }
  ScopedDictPrefUpdate zones(prefs_, prefs::kSiteTimeZones);
  if (canonical.empty()) {
    zones->Remove(host);
  } else {
    zones->Set(host, canonical);
  }
  return true;
}

std::optional<AegisService::GeolocationPin> AegisService::SiteGeolocationPin(
    const GURL& url) const {
  const std::string host = SitePreferenceHost(url);
  const std::string* value =
      host.empty() || !prefs_ ? nullptr
                              : prefs_->GetDict(prefs::kSiteGeolocationPins).FindString(host);
  if (!value) {
    return std::nullopt;
  }
  const size_t comma = value->find(',');
  double latitude = 0;
  double longitude = 0;
  if (comma == std::string::npos ||
      !base::StringToDouble(value->substr(0, comma), &latitude) ||
      !base::StringToDouble(value->substr(comma + 1), &longitude) ||
      latitude < -90.0 || latitude > 90.0 || longitude < -180.0 ||
      longitude > 180.0) {
    return std::nullopt;
  }
  return GeolocationPin{latitude, longitude};
}

bool AegisService::SetSiteGeolocationPin(const GURL& url,
                                        std::optional<GeolocationPin> pin) {
  const std::string host = SitePreferenceHost(url);
  if (host.empty() || !prefs_) {
    return false;
  }
  if (pin && (pin->latitude < -90.0 || pin->latitude > 90.0 ||
              pin->longitude < -180.0 || pin->longitude > 180.0)) {
    return false;
  }
  const auto current = SiteGeolocationPin(url);
  if (current.has_value() == pin.has_value() &&
      (!pin || (current->latitude == pin->latitude &&
                current->longitude == pin->longitude))) {
    return true;
  }
  ScopedDictPrefUpdate pins(prefs_, prefs::kSiteGeolocationPins);
  if (!pin) {
    pins->Remove(host);
  } else {
    pins->Set(host, base::StringPrintf("%.6f,%.6f", pin->latitude, pin->longitude));
  }
  return true;
}

std::string AegisService::SiteUserAgent(const GURL& url) const {
  const std::string host = SitePreferenceHost(url);
  const std::string* value =
      host.empty() || !prefs_ ? nullptr
                              : prefs_->GetDict(prefs::kSiteUserAgents).FindString(host);
  return value ? *value : std::string();
}

bool AegisService::SetSiteUserAgent(const GURL& url,
                                   std::optional<std::string> user_agent) {
  const std::string host = SitePreferenceHost(url);
  if (host.empty() || !prefs_) {
    return false;
  }
  std::string value;
  if (user_agent && !user_agent->empty()) {
    if (user_agent->size() > 256 ||
        user_agent->find_first_of("\r\n\t") != std::string::npos) {
      return false;
    }
    value = *user_agent;
  }
  if (SiteUserAgent(url) == value) {
    return true;
  }
  ScopedDictPrefUpdate agents(prefs_, prefs::kSiteUserAgents);
  if (value.empty()) {
    agents->Remove(host);
  } else {
    agents->Set(host, value);
  }
  return true;
}

std::string AegisService::SitePrivacyPreset(const GURL& url) const {
  const std::string host = SitePreferenceHost(url);
  const std::string* value =
      host.empty() || !prefs_ ? nullptr
                              : prefs_->GetDict(prefs::kSitePrivacyPresets).FindString(host);
  return value ? *value : std::string();
}

bool AegisService::SetSitePrivacyPreset(const GURL& url, std::string_view preset) {
  const std::string host = SitePreferenceHost(url);
  if (host.empty() || !prefs_ || preset.empty() || preset.size() > 32 ||
      preset.find_first_not_of("abcdefghijklmnopqrstuvwxyz_") != std::string_view::npos) {
    return false;
  }
  if (SitePrivacyPreset(url) == preset) {
    return true;
  }
  ScopedDictPrefUpdate presets(prefs_, prefs::kSitePrivacyPresets);
  presets->Set(host, std::string(preset));
  return true;
}

bool AegisService::SetFingerprintGuardDisabledForHost(const GURL& url,
                                                     bool disabled) {
  const std::string host = SitePreferenceHost(url);
  if (host.empty() || !profile_ || !prefs_) {
    return false;
  }
  if (IsFingerprintGuardDisabledForHost(url) != disabled) {
    ScopedListPrefUpdate hosts(
        prefs_, prefs::FingerprintDisabledHostsPref(profile_->IsOffTheRecord()));
    if (disabled) {
      hosts->Append(host);
    } else {
      hosts->EraseValue(base::Value(host));
    }
  }
  return true;
}
#endif

std::optional<std::string> AegisService::ReadContentLanguageRule(
    const std::string& key) const {
  if (key.empty() || !profile_ || !prefs_) {
    return std::nullopt;
  }
  const auto& rules = profile_->IsOffTheRecord()
                          ? private_site_languages_
                          : prefs_->GetDict(prefs::kSiteContentLanguages);
  const auto* value = rules.FindString(key);
  if (value && (value->empty() || IsSupportedSiteLanguage(*value))) {
    return *value;
  }
  return std::nullopt;
}

std::string AegisService::SiteContentLanguage(const GURL& url) const {
  const std::string host = SitePreferenceHost(url);
  const std::string site = SiteKeyForHost(host);
  const std::string key = ContentLanguageHostKey(host, site);
  if (auto exact = ReadContentLanguageRule(key)) {
    return *exact;
  }
  return key == site ? std::string() : ReadContentLanguageRule(site).value_or("");
}

bool AegisService::CanInheritSiteContentLanguage(const GURL& url) {
  const std::string host = SitePreferenceHost(url);
  const std::string site = SiteKeyForHost(host);
  return !site.empty() && site != host;
}

std::optional<std::string> AegisService::HostContentLanguage(
    const GURL& url) const {
  const std::string host = SitePreferenceHost(url);
  const std::string site = SiteKeyForHost(host);
  auto value = ReadContentLanguageRule(ContentLanguageHostKey(host, site));
  if (!value && !host.empty() && host == site) {
    return ReadContentLanguageRule(site).value_or("");
  }
  return value;
}

bool AegisService::SetHostContentLanguage(
    const GURL& url,
    std::optional<std::string> language) {
  const std::string host = SitePreferenceHost(url);
  const std::string site = SiteKeyForHost(host);
  if (site.empty()) {
    return false;
  }
  const std::string key = ContentLanguageHostKey(host, site);
  // 若有独立的旧主域规则，需保存空值才能让当前主机单独跟随浏览器。
  if (host == site && language && language->empty() &&
      (key == site || ReadContentLanguageRule(site).value_or("").empty())) {
    language.reset();
  }
  return WriteContentLanguageRule(key, language);
}

bool AegisService::SetSiteContentLanguage(const GURL& url,
                                          const std::string& language) {
  return WriteContentLanguageRule(SiteKeyForHost(SitePreferenceHost(url)),
                                  language.empty() ? std::nullopt
                                                   : std::make_optional(language));
}

bool AegisService::WriteContentLanguageRule(
    const std::string& key,
    const std::optional<std::string>& language) {
  if (!profile_ || !prefs_ || key.empty() ||
      (language && !language->empty() && !IsSupportedSiteLanguage(*language))) {
    return false;
  }
  const auto update = [&](base::DictValue& rules) {
    if (language) {
      rules.Set(key, *language);
    } else {
      rules.Remove(key);
    }
  };
  if (profile_->IsOffTheRecord()) {
    update(private_site_languages_);
  } else {
    ScopedDictPrefUpdate rules(prefs_, prefs::kSiteContentLanguages);
    update(rules.Get());
  }
  return true;
}

bool AegisService::IsSitePaused(const std::string& host) const {
  return prefs_ && aegis::IsSitePaused(prefs_->GetString(prefs::kPausedSites),
                                       host, NowUnixSeconds());
}

void AegisService::SetSiteProtectionEnabled(const std::string& host,
                                            bool enabled) {
  if (!prefs_) {
    return;
  }
  const std::string current = prefs_->GetString(prefs::kPausedSites);
  const int64_t now = NowUnixSeconds();
  // 浏览器和渲染进程共用“站点|到期秒数”格式。最大值表示手动停止，
  // 旧版写入的有限期限仍按原时间到期，避免升级时扩大既有例外。
  const std::string next =
      enabled ? ResumeSite(current, host, now)
              : aegis::SetSitePaused(current, host,
                                     std::numeric_limits<int64_t>::max(), now);
  if (next == current) {
    return;
  }
  prefs_->SetString(prefs::kPausedSites, next);
  if (!enabled) {
    std::erase_if(miner_documents_, [&host](const auto& entry) {
      return entry.first.ends_with("|" + SiteKeyForHost(host));
    });
  }
  NotifyObservers();
}

bool AegisService::ShouldShowAwarenessIntro() const {
  return prefs_ && profile_ && !profile_->IsOffTheRecord() &&
         !prefs_->GetBoolean(prefs::kAwarenessIntroShown);
}

void AegisService::MarkAwarenessIntroShown() {
  if (prefs_ && profile_ && !profile_->IsOffTheRecord()) {
    prefs_->SetBoolean(prefs::kAwarenessIntroShown, true);
  }
}

int AegisService::AiControlPort() const {
  if (!ai_control_) {
    return 0;
  }
  return ai_control_->port();
}

std::string AegisService::AiControlAddress() const {
  if (!ai_control_) {
    return std::string();
  }
  return ai_control_->address();
}

bool AegisService::AiControlLoopbackOnly() const {
  return ai_control_ && ai_control_->loopback_only();
}

bool AegisService::AiControlRunning() const {
  return ai_control_ && ai_control_->running();
}

size_t AegisService::CdpWebSocketClientCount() const {
  return cdp_ws_clients_;
}

void AegisService::SetCdpWebSocketClientCount(size_t count) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  if (cdp_ws_clients_ == count) {
    return;
  }
  cdp_ws_clients_ = count;
  PrivacyEvent event;
  event.kind = "cdp";
  event.reason = count == 0 ? "disconnected" : "connected";
  event.count = 1;
  event.first_unix_seconds = NowUnixSeconds();
  event.last_unix_seconds = event.first_unix_seconds;
  PushPrivacyEvent(std::move(event));
}

void AegisService::BindAegisHost(
    mojo::PendingReceiver<chrome::mojom::AegisHost> receiver,
    int render_process_id) {
  host_receivers_.Add(this, std::move(receiver), render_process_id);
}

void AegisService::ReportBlockedRequest(const std::string& url,
                                        const std::string& reason,
                                        const std::string& cname_alias,
                                        const std::string& source_site,
                                        const std::string& local_frame_token) {
  std::string site_key = source_site;
  const std::string document_id = ResolveDocumentContext(
      local_frame_token, host_receivers_.current_context(), &site_key);
  if (document_id.empty()) {
    return;
  }
  RecordBlockedRequest(GURL(url), reason, cname_alias, document_id, site_key);
}

void AegisService::ReportStrippedReferrer(
    const std::string& host,
    const std::vector<std::string>& keys,
    const std::string& source_site,
    const std::string& local_frame_token) {
  std::string site_key = source_site;
  const std::string document_id = ResolveDocumentContext(
      local_frame_token, host_receivers_.current_context(), &site_key);
  if (document_id.empty()) {
    return;
  }
  RecordStrippedReferrer(host, keys, document_id, site_key);
}

void AegisService::ReportStrippedParams(const std::string& host,
                                        const std::vector<std::string>& keys,
                                        const std::string& source_site,
                                        const std::string& local_frame_token) {
  std::string site_key = source_site;
  const std::string document_id = ResolveDocumentContext(
      local_frame_token, host_receivers_.current_context(), &site_key);
  if (document_id.empty()) {
    return;
  }
  RecordStrippedParams(host, keys, document_id, site_key);
}

// static
void AegisService::RouteBlockedReport(GURL url,
                                      std::string reason,
                                      std::string cname_alias,
                                      std::string source_site,
                                      std::string document_id) {
  for (AegisService* service : ActiveAegisServices()) {
    service->OnBlockedReport(url, reason, cname_alias, source_site,
                             document_id);
  }
}

// static
void AegisService::RouteStrippedReferrerReport(std::string host,
                                               std::vector<std::string> keys,
                                               std::string source_site,
                                               std::string document_id) {
  for (AegisService* service : ActiveAegisServices()) {
    service->OnStrippedReferrerReport(host, keys, source_site, document_id);
  }
}

// static
void AegisService::RouteStrippedParamsReport(std::string host,
                                             std::vector<std::string> keys,
                                             std::string source_site,
                                             std::string document_id) {
  for (AegisService* service : ActiveAegisServices()) {
    service->OnStrippedParamsReport(host, keys, source_site, document_id);
  }
}

// static
void AegisService::RouteMinerSignals(std::string document_id,
                                     std::string site_key,
                                     std::string display_domain,
                                     MinerRuntimeSignals signals) {
  for (AegisService* service : ActiveAegisServices()) {
    service->OnMinerSignals(document_id, site_key, display_domain, signals);
  }
}

// static
void AegisService::RouteCdpClientCount(size_t count) {
  if (!content::BrowserThread::CurrentlyOn(content::BrowserThread::UI)) {
    content::GetUIThreadTaskRunner({})->PostTask(
        FROM_HERE, base::BindOnce(&AegisService::RouteCdpClientCount, count));
    return;
  }
  for (AegisService* service : ActiveAegisServices()) {
    if (service->AiControlRunning()) {
      service->SetCdpWebSocketClientCount(count);
    }
  }
}

void AegisService::OnBlockedReport(GURL url,
                                   std::string reason,
                                   std::string cname_alias,
                                   std::string source_site,
                                   std::string document_id) {
  if (!OwnsDocument(document_id)) {
    return;
  }
  RecordBlockedRequest(url, reason, cname_alias, document_id, source_site);
}

void AegisService::OnStrippedReferrerReport(std::string host,
                                            std::vector<std::string> keys,
                                            std::string source_site,
                                            std::string document_id) {
  if (!OwnsDocument(document_id)) {
    return;
  }
  RecordStrippedReferrer(host, keys, document_id, source_site);
}

void AegisService::OnStrippedParamsReport(std::string host,
                                          std::vector<std::string> keys,
                                          std::string source_site,
                                          std::string document_id) {
  if (!OwnsDocument(document_id)) {
    return;
  }
  RecordStrippedParams(host, keys, document_id, source_site);
}

void AegisService::InstallReporterCallbacks() {
  const bool install_process_callbacks = ActiveAegisServices().empty();
  ActiveAegisServices().insert(this);
  if (!install_process_callbacks) {
    return;
  }
  BlockReporter::SetCallbacks(
      content::GetUIThreadTaskRunner({}),
      base::BindRepeating(&AegisService::RouteBlockedReport),
      base::BindRepeating(&AegisService::RouteStrippedReferrerReport),
      base::BindRepeating(&AegisService::RouteStrippedParamsReport));
  MinerGuardReporter::SetCallback(
      content::GetUIThreadTaskRunner({}),
      base::BindRepeating(&AegisService::RouteMinerSignals));
  CdpWsHook::SetClientCountCallback(
      base::BindRepeating(&AegisService::RouteCdpClientCount));
}

void AegisService::ClearReporterCallbacks() {
  weak_ptr_factory_.InvalidateWeakPtrs();
  ActiveAegisServices().erase(this);
  if (!ActiveAegisServices().empty()) {
    return;
  }
  BlockReporter::ClearCallbacks();
  MinerGuardReporter::ClearCallback();
  CdpWsHook::SetClientCountCallback({});
}

bool AegisService::IsCurrentProfileDocument(const std::string& document_id,
                                            const std::string& site_key) const {
  if (!profile_ || document_id.empty() || site_key.empty()) {
    return false;
  }
  bool found = false;
  tabs::ForEachTabInterface([&](tabs::TabInterface* tab) {
    content::WebContents* web_contents = tab->GetContents();
    if (!web_contents || web_contents->GetBrowserContext() != profile_ ||
        DocumentIdForWebContents(web_contents) != document_id) {
      return true;
    }
    found = SiteKeyForHost(
                std::string(web_contents->GetLastCommittedURL().host())) ==
            SiteKeyForHost(site_key);
    return !found;
  });
  return found;
}

bool AegisService::OwnsDocument(const std::string& document_id) const {
  if (!profile_ || document_id.empty()) {
    return false;
  }
  bool found = false;
  tabs::ForEachTabInterface([&](tabs::TabInterface* tab) {
    content::WebContents* web_contents = tab->GetContents();
    if (web_contents && web_contents->GetBrowserContext() == profile_ &&
        DocumentIdForWebContents(web_contents) == document_id) {
      found = true;
    }
    return !found;
  });
  return found;
}

void AegisService::OnMinerSignals(std::string document_id,
                                  std::string site_key,
                                  std::string display_domain,
                                  MinerRuntimeSignals signals) {
  site_key = SiteKeyForHost(site_key);
  const std::string state_key = document_id + "|" + site_key;
  if (!IsMinerGuardEnabled() || IsSitePaused(site_key) ||
      !IsCurrentProfileDocument(document_id, site_key)) {
    miner_documents_.erase(state_key);
    return;
  }

  const base::TimeTicks now = base::TimeTicks::Now();
  std::erase_if(miner_documents_, [now](const auto& entry) {
    return now - entry.second.last_update > kMinerObservationWindow;
  });
  auto it = miner_documents_.find(state_key);
  if (it == miner_documents_.end() &&
      miner_documents_.size() >= kMaxMinerDocuments) {
    auto oldest = std::min_element(
        miner_documents_.begin(), miner_documents_.end(),
        [](const auto& left, const auto& right) {
          return left.second.last_update < right.second.last_update;
        });
    if (oldest != miner_documents_.end()) {
      miner_documents_.erase(oldest);
    }
  }
  it = miner_documents_.try_emplace(state_key).first;
  it->second.last_update = now;
  MinerDocumentState& state = it->second;
  AddMinerSignalsToWindow(signals, now, kMinerObservationWindow, &state.window);
  const MinerAssessment assessment = AssessMinerSignals(state.window.signals);
  if (assessment.verdict != MinerVerdict::kLikelyMining ||
      state.likely_mining_reported) {
    return;
  }
  state.likely_mining_reported = true;

  PrivacyEvent event;
  event.document_id = std::move(document_id);
  event.site_key = std::move(site_key);
  event.kind = "miner";
  event.reason = "likely_mining";
  event.display_domain = SiteKeyForHost(display_domain);
  event.details = SafeDetails(assessment.reasons);
  event.first_unix_seconds = NowUnixSeconds();
  event.last_unix_seconds = event.first_unix_seconds;
  PushPrivacyEvent(std::move(event));
  LOG(INFO) << "[AegisMinerGuard] schema=1 mode=observe_only "
               "verdict=likely_mining score_bucket=high";
}

namespace {

std::string NormalizeLocale(const std::string& locale) {
  if (locale.starts_with("zh-TW") || locale.starts_with("zh-HK") ||
      locale.starts_with("zh-MO") || locale.starts_with("zh-Hant")) {
    return "zh-TW";
  }
  if (locale.starts_with("zh")) {
    return "zh-CN";
  }
  return "en";
}

std::vector<std::string> StringList(const base::DictValue& dict,
                                    const char* key) {
  std::vector<std::string> out;
  const base::ListValue* list = dict.FindList(key);
  if (!list) {
    return out;
  }
  for (const base::Value& value : *list) {
    if (value.is_string()) {
      out.push_back(value.GetString());
    }
  }
  return out;
}

void AttachLocalProvenance(SummarizeResult* result,
                           const PageSnapshot& snapshot) {
  // 与预览页的 String.length 使用相同的正文范围和 UTF-16 单位。
  result->chars_in =
      static_cast<int>(base::UTF8ToUTF16(snapshot.text_sample).size());
  result->stayed_on_device = true;
  if (result->destination.empty()) {
    result->destination = "local";
  }
}

SummarizeResult RejectedPreparedSummary(const PageSnapshot& snapshot,
                                        std::string error) {
  SummarizeResult result;
  result.ok = false;
  result.url = snapshot.url;
  result.backend = "unavailable";
  result.model_ready = false;
  result.worker_ready = false;
  result.error = std::move(error);
  AttachLocalProvenance(&result, snapshot);
  return result;
}

SummarizeResult ValidatedHeuristic(const PageSnapshot& snapshot,
                                   const PreparedSummary& prepared) {
  SummarizeResult result;
  result.ok = true;
  result.url = snapshot.url;
  result.worker_ready = true;
  result.summary = prepared.summary;
  result.backend = "heuristic";
  result.model_ready = false;
  result.bullets = prepared.bullets;
  result.risks = prepared.risks;
  AttachLocalProvenance(&result, snapshot);
  return result;
}

bool ParseModelJson(const std::string& raw, SummarizeResult* result) {
  const size_t start = raw.find('{');
  const size_t end = raw.rfind('}');
  if (start == std::string::npos || end == std::string::npos || end <= start) {
    return false;
  }
  std::optional<base::Value> parsed = base::JSONReader::Read(
      raw.substr(start, end - start + 1), base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed || !parsed->is_dict()) {
    return false;
  }
  const base::DictValue& dict = parsed->GetDict();
  result->summary =
      dict.FindString("summary") ? *dict.FindString("summary") : "";
  result->bullets = StringList(dict, "bullets");
  result->risks = StringList(dict, "risks");
  return !result->summary.empty();
}

}  // namespace

std::optional<std::string> AegisService::SummarizePreparedPage(
    PageSnapshot original,
    PreparedSummary prepared,
    const std::string& locale,
    const std::string& provider_id,
    const std::string& base_url,
    const std::string& model,
    base::OnceCallback<void(SummarizeResult)> done) {
  if (!IsPrivacyAiEnabled() || !IsPolicyWorkerEnabled()) {
    SummarizeResult result = RejectedPreparedSummary(
        original, "privacy summary or policy worker disabled");
    std::move(done).Run(std::move(result));
    return std::nullopt;
  }

  std::string validation_error;
  if (!ValidatePreparedSummary(original, prepared, &validation_error)) {
    SummarizeResult result = RejectedPreparedSummary(
        original, "prepared summary rejected: " + validation_error);
    std::move(done).Run(std::move(result));
    return std::nullopt;
  }

  SummarizeResult heuristic = ValidatedHeuristic(original, prepared);
  std::string model_error;
  if (!IsModelSummaryAllowed(original, &model_error)) {
    heuristic.error = std::move(model_error);
    std::move(done).Run(std::move(heuristic));
    return std::nullopt;
  }
  const std::string normalized_locale = NormalizeLocale(locale);
  std::optional<ModelPrompt> prompt = BuildValidatedModelPrompt(
      original, prepared, normalized_locale, &validation_error);
  if (!prompt) {
    heuristic.error = "outbound prompt rejected: " + validation_error;
    std::move(done).Run(std::move(heuristic));
    return std::nullopt;
  }
  if (!model_client_ || !prefs_) {
    heuristic.error = "model provider unavailable";
    std::move(done).Run(std::move(heuristic));
    return std::nullopt;
  }
  const std::optional<ModelProvider> provider = ParseModelProvider(provider_id);
  const GURL parsed_base_url(base_url);
  if (!provider || !IsAllowedModelBaseUrl(*provider, parsed_base_url) ||
      !IsValidModelName(*provider, model)) {
    heuristic.error = "invalid model provider configuration";
    std::move(done).Run(std::move(heuristic));
    return std::nullopt;
  }
  const bool local = IsLocalModelEndpoint(*provider, parsed_base_url);
  const std::string api_key =
      EffectiveModelApiKey(provider_id, base_url, std::string());
  if (ModelProviderRequiresApiKey(*provider) && api_key.empty()) {
    heuristic.error = "model provider API key is not configured";
    std::move(done).Run(std::move(heuristic));
    return std::nullopt;
  }
  if (model_client_->busy()) {
    heuristic.error = "model request already in progress";
    std::move(done).Run(std::move(heuristic));
    return std::nullopt;
  }

  heuristic.chars_sent = static_cast<int>(
      base::UTF8ToUTF16(prepared.snapshot.text_sample).size());
  heuristic.destination = base_url;
  heuristic.stayed_on_device = local;
  return model_client_->Chat(
      *provider, base_url, api_key, model, prompt->system, prompt->user,
      base::BindOnce(&AegisService::OnModelChat, weak_ptr_factory_.GetWeakPtr(),
                     provider_id, std::move(heuristic), std::move(done)));
}

bool AegisService::CancelModelSummaryRequest(const std::string& request_id) {
  return model_client_ && model_client_->CancelChat(request_id);
}

void AegisService::OnModelChat(std::string provider,
                               SummarizeResult fallback,
                               base::OnceCallback<void(SummarizeResult)> done,
                               bool ok,
                               std::string error,
                               std::string content) {
  if (!ok) {
    fallback.error = std::move(error);
    std::move(done).Run(std::move(fallback));
    return;
  }
  SummarizeResult result = fallback;
  result.backend = std::move(provider);
  result.model_ready = true;
  if (!ParseModelJson(content, &result)) {
    result.summary = content.size() > 500 ? content.substr(0, 500) : content;
    if (result.summary.empty()) {
      fallback.error = "model returned an empty summary";
      std::move(done).Run(std::move(fallback));
      return;
    }
  }
  std::move(done).Run(std::move(result));
}

std::string AegisService::ConfiguredModelProvider() const {
  if (!prefs_) {
    return std::string(ModelProviderId(ModelProvider::kOpenAI));
  }
  const std::string configured = prefs_->GetString(prefs::kModelProvider);
  const std::optional<ModelProvider> provider = ParseModelProvider(configured);
  return provider ? std::string(ModelProviderId(*provider))
                  : std::string(ModelProviderId(ModelProvider::kOpenAI));
}

std::string AegisService::ConfiguredModelBaseUrl() const {
  const ModelProvider provider = ParseModelProvider(ConfiguredModelProvider())
                                     .value_or(ModelProvider::kOpenAI);
  if (!prefs_) {
    return std::string(DefaultModelBaseUrl(provider));
  }
  const std::optional<std::string> configured =
      NormalizeModelBaseUrl(provider, prefs_->GetString(prefs::kModelBaseUrl));
  return configured.value_or(std::string(DefaultModelBaseUrl(provider)));
}

std::string AegisService::ConfiguredModelName() const {
  const ModelProvider provider = ParseModelProvider(ConfiguredModelProvider())
                                     .value_or(ModelProvider::kOpenAI);
  if (!prefs_) {
    return std::string(DefaultModelName(provider));
  }
  const std::string configured = prefs_->GetString(prefs::kModelName);
  return IsValidModelName(provider, configured)
             ? configured
             : std::string(DefaultModelName(provider));
}

std::optional<std::string> AegisService::ResolveModelBaseUrl(
    const std::string& provider,
    const std::string& base_url) const {
  const std::optional<ModelProvider> parsed_provider =
      ParseModelProvider(provider);
  return parsed_provider ? NormalizeModelBaseUrl(*parsed_provider, base_url)
                         : std::nullopt;
}

bool AegisService::HasModelApiKey(const std::string& provider,
                                  const std::string& base_url) const {
  const std::optional<ModelProvider> parsed_provider =
      ParseModelProvider(provider);
  const std::optional<std::string> normalized_base_url =
      ResolveModelBaseUrl(provider, base_url);
  return parsed_provider && normalized_base_url &&
         model_api_keys_.contains(
             ModelCredentialKey(*parsed_provider, *normalized_base_url));
}

std::optional<std::string> AegisService::ModelApiKeyForBrowserAgent(
    const Profile* requesting_profile,
    const std::string& provider,
    const std::string& base_url) const {
  if (!IsInitializedForProfile(requesting_profile) ||
      model_credentials_loading_ || !model_credentials_loaded_) {
    return std::nullopt;
  }
  const std::optional<ModelProvider> parsed_provider =
      ParseModelProvider(provider);
  const std::optional<std::string> normalized_base_url =
      ResolveModelBaseUrl(provider, base_url);
  if (!parsed_provider || !normalized_base_url) {
    return std::nullopt;
  }
  return EffectiveModelApiKey(provider, *normalized_base_url, std::string());
}

std::string AegisService::ModelCredentialState(
    const std::string& provider,
    const std::string& base_url) const {
  if (!ResolveModelBaseUrl(provider, base_url)) {
    return "invalid";
  }
  if (model_credentials_loading_ || !model_credentials_loaded_) {
    return "loading";
  }
  return model_credentials_available_ ? "ready" : "unavailable";
}

agent::AgentModelSelectionMode
AegisService::ConfiguredAgentModelSelectionMode() const {
  return prefs_ ? ParseAgentModelSelectionMode(
                      prefs_->GetString(prefs::kAgentModelSelectionMode))
                : agent::AgentModelSelectionMode::kFixed;
}

int AegisService::AgentModelCatalogRevision() const {
  return prefs_ ? std::max(0, prefs_->GetInteger(
                                  prefs::kAgentModelCatalogRevision))
                : 0;
}

std::vector<agent::AgentModelCatalogEntry>
AegisService::AgentModelCatalog() const {
  std::vector<agent::AgentModelCatalogEntry> result;
  if (!prefs_) {
    return result;
  }
  const base::ListValue& stored = prefs_->GetList(prefs::kAgentModelCatalog);
  for (const base::Value& value : stored) {
    const base::DictValue* item = value.GetIfDict();
    if (!item) {
      continue;
    }
    std::optional<agent::AgentModelCatalogEntry> entry =
        DeserializeAgentModelCatalogEntry(*item);
    if (entry) {
      // Adding an entry is the user's explicit destination authorization.
      // Credential availability is checked again immediately before use.
      result.push_back(std::move(*entry));
    }
    if (result.size() >= kMaxAgentModelCatalogEntries) {
      break;
    }
  }
  if (!result.empty() || !HasUserSetting(prefs_, prefs::kModelProvider) ||
      !HasUserSetting(prefs_, prefs::kModelBaseUrl) ||
      !HasUserSetting(prefs_, prefs::kModelName)) {
    return result;
  }

  const std::optional<ModelProvider> provider =
      ParseModelProvider(ConfiguredModelProvider());
  const std::optional<std::string> endpoint =
      provider ? NormalizeModelBaseUrl(*provider, ConfiguredModelBaseUrl())
               : std::nullopt;
  const std::string model = ConfiguredModelName();
  if (provider && endpoint && IsValidModelName(*provider, model)) {
    result.push_back({
        .id = "fixed",
        .destination =
            {.kind = IsLocalModelEndpoint(*provider, GURL(*endpoint))
                         ? agent::AgentModelDestination::Kind::kLoopback
                         : agent::AgentModelDestination::Kind::kCloud,
             .provider = std::string(ModelProviderId(*provider)),
             .endpoint = *endpoint,
             .model = model},
        .enabled = true,
        .authorized = true});
  }
  return result;
}

bool AegisService::SetAgentModelRoutingSettings(
    agent::AgentModelSelectionMode mode,
    std::vector<agent::AgentModelCatalogEntry> catalog,
    std::string* error) {
  if (!error || !prefs_) {
    return false;
  }
  error->clear();
  if (!IsValidAgentModelSelectionMode(mode) ||
      catalog.size() > kMaxAgentModelCatalogEntries ||
      (mode != agent::AgentModelSelectionMode::kFixed && catalog.empty())) {
    *error = "invalid Agent model routing settings";
    return false;
  }
  base::flat_set<std::string> ids;
  base::ListValue serialized;
  for (agent::AgentModelCatalogEntry& entry : catalog) {
    std::optional<base::DictValue> item =
        SerializeAgentModelCatalogEntry(&entry, &ids);
    if (!item) {
      *error = "invalid Agent model catalog entry";
      return false;
    }
    serialized.Append(std::move(*item));
  }
  // A route is bound to the model policy that started it. Revoke pending
  // analysis before publishing a different mode, catalog, or revision so a
  // late TypeSafe/model callback cannot mix old requirements with new models.
  if (auto* agent_service =
          agent::AegisAgentServiceFactory::GetForProfileIfExists(profile_)) {
    agent_service->CancelPendingGoalRouting();
    agent_service->InvalidatePendingModelDispatches();
  }
  prefs_->SetList(prefs::kAgentModelCatalog, std::move(serialized));
  prefs_->SetString(prefs::kAgentModelSelectionMode,
                    AgentModelSelectionModeName(mode));
  const int revision = AgentModelCatalogRevision();
  prefs_->SetInteger(prefs::kAgentModelCatalogRevision,
                     revision == std::numeric_limits<int>::max()
                         ? 1
                         : revision + 1);
  NotifyObservers();
  return true;
}

bool AegisService::IsTypeSafeGoalRoutingEnabled() const {
  return prefs_ && profile_ && !profile_->IsOffTheRecord() &&
         !typesafe_settings_update_pending_ &&
         prefs_->GetBoolean(prefs::kTypeSafeGoalRoutingEnabled) &&
         HasTypeSafeApiKey();
}

bool AegisService::HasTypeSafeApiKey() const {
  return profile_ && !profile_->IsOffTheRecord() &&
         typesafe_credential_loaded_ && !typesafe_credential_loading_ &&
         !typesafe_api_key_.empty();
}

std::optional<std::string> AegisService::TypeSafeApiKeyForBrowserAgent(
    const Profile* requesting_profile) const {
  if (!IsInitializedForProfile(requesting_profile) ||
      !IsTypeSafeGoalRoutingEnabled()) {
    return std::nullopt;
  }
  return typesafe_api_key_;
}

void AegisService::SetTypeSafeGoalRoutingSettings(
    bool enabled,
    const std::string& api_key,
    bool clear_api_key,
    TypeSafeSettingsCallback done) {
  std::optional<std::string> validation_error =
      ValidateTypeSafeSettingsMutation(api_key, clear_api_key);
  if (validation_error) {
    std::move(done).Run(false, std::move(*validation_error),
                        TypeSafeSettingsError::kValidation);
    return;
  }
  if (auto* agent_service =
          agent::AegisAgentServiceFactory::GetForProfileIfExists(profile_)) {
    agent_service->CancelPendingGoalRouting();
  }
  const uint64_t generation = ++typesafe_settings_generation_;
  if (clear_api_key) {
    ClearTypeSafeGoalRoutingSettings(std::move(done));
    return;
  }
  if (api_key.empty()) {
    SetTypeSafeGoalRoutingEnabledOnly(enabled, std::move(done));
    return;
  }
  BeginSaveTypeSafeApiKey(generation, enabled, api_key, std::move(done));
}

std::optional<std::string> AegisService::ValidateTypeSafeSettingsMutation(
    const std::string& api_key,
    bool clear_api_key) const {
  if (!prefs_ || !profile_) {
    return "TypeSafe goal routing is unavailable in this profile";
  }
  if (profile_->IsOffTheRecord()) {
    return "TypeSafe goal routing is unavailable in this profile";
  }
  if (clear_api_key && !api_key.empty()) {
    return "cannot set and clear a TypeSafe API key together";
  }
  if (!api_key.empty() && !IsValidModelApiKey(api_key)) {
    return "invalid TypeSafe API key";
  }
  if (typesafe_credential_loading_) {
    return "TypeSafe credentials are still loading";
  }
  return std::nullopt;
}

void AegisService::ClearTypeSafeGoalRoutingSettings(
    TypeSafeSettingsCallback done) {
  typesafe_settings_update_pending_ = false;
  typesafe_api_key_.clear();
  prefs_->SetString(prefs::kTypeSafeApiKeyCiphertext, std::string());
  prefs_->SetBoolean(prefs::kTypeSafeGoalRoutingEnabled, false);
  NotifyObservers();
  std::move(done).Run(true, std::string(), TypeSafeSettingsError::kNone);
}

void AegisService::SetTypeSafeGoalRoutingEnabledOnly(
    bool enabled,
    TypeSafeSettingsCallback done) {
  typesafe_settings_update_pending_ = false;
  if (enabled && !HasTypeSafeApiKey()) {
    std::move(done).Run(false, "TypeSafe API key is not configured",
                        TypeSafeSettingsError::kValidation);
    return;
  }
  prefs_->SetBoolean(prefs::kTypeSafeGoalRoutingEnabled, enabled);
  NotifyObservers();
  std::move(done).Run(true, std::string(), TypeSafeSettingsError::kNone);
}

void AegisService::BeginSaveTypeSafeApiKey(
    uint64_t generation,
    bool enabled,
    std::string api_key,
    TypeSafeSettingsCallback done) {
  if (!g_browser_process || !g_browser_process->os_crypt_async()) {
    typesafe_settings_update_pending_ = false;
    std::move(done).Run(false, "secure credential storage unavailable",
                        TypeSafeSettingsError::kStorage);
    return;
  }
  // Do not let a route started during OSCrypt work observe the new settings
  // generation while still using the old in-memory credential.
  typesafe_settings_update_pending_ = true;
  g_browser_process->os_crypt_async()->GetInstance(base::BindOnce(
      &AegisService::SaveTypeSafeApiKey, weak_ptr_factory_.GetWeakPtr(),
      generation, enabled, api_key, std::move(done)));
}

void AegisService::SaveTypeSafeApiKey(
    uint64_t generation,
    bool enabled,
    std::string api_key,
    TypeSafeSettingsCallback done,
    scoped_refptr<os_crypt_async::Encryptor> encryptor) {
  if (generation != typesafe_settings_generation_) {
    std::move(done).Run(false, "TypeSafe settings changed while saving",
                        TypeSafeSettingsError::kSuperseded);
    return;
  }
  if (!prefs_ || !profile_ || profile_->IsOffTheRecord() || !encryptor ||
      !encryptor->IsEncryptionAvailable()) {
    typesafe_settings_update_pending_ = false;
    std::move(done).Run(false, "secure credential storage unavailable",
                        TypeSafeSettingsError::kStorage);
    return;
  }
  std::optional<std::vector<uint8_t>> ciphertext =
      encryptor->EncryptString(api_key);
  if (!ciphertext) {
    typesafe_settings_update_pending_ = false;
    std::move(done).Run(false, "failed to encrypt TypeSafe API key",
                        TypeSafeSettingsError::kStorage);
    return;
  }
  prefs_->SetString(prefs::kTypeSafeApiKeyCiphertext,
                    base::Base64Encode(*ciphertext));
  prefs_->SetBoolean(prefs::kTypeSafeGoalRoutingEnabled, enabled);
  typesafe_api_key_ = std::move(api_key);
  typesafe_credential_loaded_ = true;
  typesafe_credential_available_ = true;
  typesafe_settings_update_pending_ = false;
  NotifyObservers();
  std::move(done).Run(true, std::string(), TypeSafeSettingsError::kNone);
}

void AegisService::LoadTypeSafeCredential() {
  typesafe_api_key_.clear();
  typesafe_credential_loading_ = false;
  typesafe_credential_loaded_ = false;
  typesafe_credential_available_ = true;
  if (!prefs_ || !profile_ || profile_->IsOffTheRecord()) {
    typesafe_credential_loaded_ = true;
    return;
  }
  const std::string ciphertext =
      prefs_->GetString(prefs::kTypeSafeApiKeyCiphertext);
  if (ciphertext.empty()) {
    typesafe_credential_loaded_ = true;
    return;
  }
  if (!g_browser_process || !g_browser_process->os_crypt_async()) {
    typesafe_credential_loaded_ = true;
    typesafe_credential_available_ = false;
    return;
  }
  typesafe_credential_loading_ = true;
  g_browser_process->os_crypt_async()->GetInstance(base::BindOnce(
      &AegisService::OnTypeSafeCredentialLoaded,
      weak_ptr_factory_.GetWeakPtr()));
}

void AegisService::OnTypeSafeCredentialLoaded(
    scoped_refptr<os_crypt_async::Encryptor> encryptor) {
  typesafe_credential_loading_ = false;
  typesafe_credential_loaded_ = true;
  typesafe_credential_available_ =
      encryptor && encryptor->IsEncryptionAvailable();
  if (!prefs_ || !typesafe_credential_available_) {
    NotifyObservers();
    return;
  }
  std::optional<std::vector<uint8_t>> ciphertext =
      base::Base64Decode(prefs_->GetString(prefs::kTypeSafeApiKeyCiphertext));
  if (ciphertext) {
    std::optional<std::string> api_key = encryptor->DecryptData(*ciphertext);
    if (api_key && IsValidModelApiKey(*api_key)) {
      typesafe_api_key_ = std::move(*api_key);
    }
  }
  NotifyObservers();
}

void AegisService::PersistModelConfiguration(const std::string& provider,
                                             const std::string& base_url,
                                             const std::string& model) {
  if (auto* agent_service =
          agent::AegisAgentServiceFactory::GetForProfileIfExists(profile_)) {
    agent_service->CancelPendingGoalRouting();
    agent_service->InvalidatePendingModelDispatches();
  }
  ++model_settings_revision_;
  prefs_->SetString(prefs::kModelProvider, provider);
  prefs_->SetString(prefs::kModelBaseUrl, base_url);
  prefs_->SetString(prefs::kModelName, model);
}

void AegisService::SetModelSettings(
    const std::string& provider_id,
    const std::string& base_url,
    const std::string& model,
    const std::string& api_key,
    bool clear_api_key,
    base::OnceCallback<void(bool, std::string)> done) {
  // 安全存储的异步回调完成前拒绝其他写入，避免旧回包恢复已经清除的密钥。
  if (model_settings_write_pending_) {
    std::move(done).Run(false, "model_settings_busy");
    return;
  }
  if (!prefs_) {
    std::move(done).Run(false, "profile preferences unavailable");
    return;
  }
  const std::optional<ModelProvider> provider = ParseModelProvider(provider_id);
  if (!provider) {
    std::move(done).Run(false, "unsupported model provider");
    return;
  }
  const std::string normalized_provider(ModelProviderId(*provider));
  const std::optional<std::string> normalized_base_url =
      NormalizeModelBaseUrl(*provider, base_url);
  if (!normalized_base_url) {
    std::move(done).Run(false, "invalid model provider base URL");
    return;
  }
  std::string trimmed_model(base::TrimWhitespaceASCII(model, base::TRIM_ALL));
  if (trimmed_model.empty()) {
    trimmed_model = std::string(DefaultModelName(*provider));
  }
  if (!IsValidModelName(*provider, trimmed_model)) {
    std::move(done).Run(false, "invalid model name");
    return;
  }
  if (clear_api_key && !api_key.empty()) {
    std::move(done).Run(false, "cannot set and clear an API key together");
    return;
  }
  if (!api_key.empty() && !IsValidModelApiKey(api_key)) {
    std::move(done).Run(false, "invalid API key");
    return;
  }

  if (clear_api_key) {
    if (model_credentials_loading_) {
      std::move(done).Run(false, "model credentials are still loading");
      return;
    }
    const std::string credential_key =
        ModelCredentialKey(*provider, *normalized_base_url);
    model_api_keys_.erase(credential_key);
    if (!profile_ || !profile_->IsOffTheRecord()) {
      ScopedDictPrefUpdate update(prefs_, prefs::kModelApiKeyCiphertexts);
      update->Remove(credential_key);
    }
    PersistModelConfiguration(normalized_provider, *normalized_base_url,
                              trimmed_model);
    NotifyObservers();
    std::move(done).Run(true, std::string());
    return;
  }
  if (api_key.empty()) {
    PersistModelConfiguration(normalized_provider, *normalized_base_url,
                              trimmed_model);
    NotifyObservers();
    std::move(done).Run(true, std::string());
    return;
  }
  if (model_credentials_loading_) {
    std::move(done).Run(false, "model credentials are still loading");
    return;
  }
  if (profile_ && profile_->IsOffTheRecord()) {
    const std::string credential_key =
        ModelCredentialKey(*provider, *normalized_base_url);
    model_api_keys_[credential_key] = api_key;
    model_credentials_loaded_ = true;
    model_credentials_available_ = true;
    PersistModelConfiguration(normalized_provider, *normalized_base_url,
                              trimmed_model);
    NotifyObservers();
    std::move(done).Run(true, std::string());
    return;
  }
  if (!g_browser_process || !g_browser_process->os_crypt_async()) {
    std::move(done).Run(false, "secure credential storage unavailable");
    return;
  }
  model_settings_write_pending_ = true;
  g_browser_process->os_crypt_async()->GetInstance(base::BindOnce(
      &AegisService::SaveModelApiKey, weak_ptr_factory_.GetWeakPtr(),
      normalized_provider, *normalized_base_url, trimmed_model, api_key,
      std::move(done)));
}

void AegisService::SaveModelApiKey(
    std::string provider,
    std::string base_url,
    std::string model,
    std::string api_key,
    base::OnceCallback<void(bool, std::string)> done,
    scoped_refptr<os_crypt_async::Encryptor> encryptor) {
  model_settings_write_pending_ = false;
  if (!prefs_ || !encryptor || !encryptor->IsEncryptionAvailable()) {
    std::move(done).Run(false, "secure credential storage unavailable");
    return;
  }
  std::optional<std::vector<uint8_t>> ciphertext =
      encryptor->EncryptString(api_key);
  if (!ciphertext) {
    std::move(done).Run(false, "failed to encrypt API key");
    return;
  }
  ScopedDictPrefUpdate update(prefs_, prefs::kModelApiKeyCiphertexts);
  const std::optional<ModelProvider> parsed_provider =
      ParseModelProvider(provider);
  const std::optional<std::string> normalized_base_url =
      parsed_provider ? NormalizeModelBaseUrl(*parsed_provider, base_url)
                      : std::nullopt;
  if (!parsed_provider || !normalized_base_url) {
    std::move(done).Run(false, "invalid model provider configuration");
    return;
  }
  const std::string credential_key =
      ModelCredentialKey(*parsed_provider, *normalized_base_url);
  update->Set(credential_key, base::Base64Encode(*ciphertext));
  model_api_keys_[credential_key] = std::move(api_key);
  model_credentials_loaded_ = true;
  model_credentials_available_ = true;
  PersistModelConfiguration(provider, *normalized_base_url, model);
  NotifyObservers();
  std::move(done).Run(true, std::string());
}

void AegisService::LoadModelCredentials() {
  model_api_keys_.clear();
  model_credentials_loading_ = false;
  model_credentials_loaded_ = false;
  model_credentials_available_ = true;
  if (!prefs_) {
    model_credentials_loaded_ = true;
    model_credentials_available_ = false;
    return;
  }
  if (profile_ && profile_->IsOffTheRecord()) {
    model_credentials_loaded_ = true;
    return;
  }
  if (prefs_->GetDict(prefs::kModelApiKeyCiphertexts).empty()) {
    model_credentials_loaded_ = true;
    return;
  }
  if (!g_browser_process || !g_browser_process->os_crypt_async()) {
    model_credentials_loaded_ = true;
    model_credentials_available_ = false;
    return;
  }
  model_credentials_loading_ = true;
  g_browser_process->os_crypt_async()->GetInstance(base::BindOnce(
      &AegisService::OnModelCredentialsLoaded, weak_ptr_factory_.GetWeakPtr()));
}

void AegisService::OnModelCredentialsLoaded(
    scoped_refptr<os_crypt_async::Encryptor> encryptor) {
  model_credentials_loading_ = false;
  model_credentials_loaded_ = true;
  model_credentials_available_ =
      encryptor && encryptor->IsEncryptionAvailable();
  if (!prefs_ || !model_credentials_available_) {
    NotifyObservers();
    return;
  }
  for (const auto [credential_key, value] :
       prefs_->GetDict(prefs::kModelApiKeyCiphertexts)) {
    if (!IsValidModelCredentialKey(credential_key) || !value.is_string()) {
      continue;
    }
    std::optional<std::vector<uint8_t>> ciphertext =
        base::Base64Decode(value.GetString());
    if (!ciphertext) {
      continue;
    }
    std::optional<std::string> api_key = encryptor->DecryptData(*ciphertext);
    if (api_key && IsValidModelApiKey(*api_key)) {
      model_api_keys_[credential_key] = std::move(*api_key);
    }
  }
  NotifyObservers();
}

std::string AegisService::EffectiveModelApiKey(
    const std::string& provider,
    const std::string& base_url,
    const std::string& candidate) const {
  if (!candidate.empty()) {
    return candidate;
  }
  const std::optional<ModelProvider> parsed_provider =
      ParseModelProvider(provider);
  const std::optional<std::string> normalized_base_url =
      ResolveModelBaseUrl(provider, base_url);
  if (!parsed_provider || !normalized_base_url) {
    return std::string();
  }
  const auto it = model_api_keys_.find(
      ModelCredentialKey(*parsed_provider, *normalized_base_url));
  return it == model_api_keys_.end() ? std::string() : it->second;
}

void AegisService::ListModels(
    const std::string& provider_id,
    const std::string& base_url,
    const std::string& api_key,
    base::OnceCallback<void(bool, std::string, std::vector<std::string>)>
        done) {
  const std::optional<ModelProvider> provider = ParseModelProvider(provider_id);
  if (!provider || !model_client_) {
    std::move(done).Run(false, "unsupported model provider", {});
    return;
  }
  const std::optional<std::string> normalized_base_url =
      NormalizeModelBaseUrl(*provider, base_url);
  if (!normalized_base_url) {
    std::move(done).Run(false, "invalid model provider base URL", {});
    return;
  }
  if (!api_key.empty() && !IsValidModelApiKey(api_key)) {
    std::move(done).Run(false, "invalid API key", {});
    return;
  }
  const std::string normalized_provider(ModelProviderId(*provider));
  const std::string effective_key =
      EffectiveModelApiKey(normalized_provider, *normalized_base_url, api_key);
  if (ModelProviderRequiresApiKey(*provider) && effective_key.empty()) {
    std::move(done).Run(false, "model provider API key is not configured", {});
    return;
  }
  model_client_->ListModels(*provider, *normalized_base_url, effective_key,
                            std::move(done));
}

void AegisService::UpdateFilterLists(base::OnceCallback<void(bool)> done) {
  AegisService* rules = SharedRulesService();
  if (!rules || !rules->filter_list_updater_) {
    std::move(done).Run(false);
    return;
  }
  rules->filter_list_updater_->UpdateNow(std::move(done));
}

bool AegisService::ShouldBlockUrl(const GURL& url) const {
  if (!IsTrackerBlockingEnabled()) {
    return false;
  }
  return FilterListMatcher::GetInstance()->ShouldBlock(url);
}

bool AegisService::ShouldShowPhishInterstitial(const GURL& url) const {
  return EvaluatePhish(url).has_value();
}

std::optional<PhishAssessment> AegisService::EvaluatePhish(
    const GURL& url) const {
  if (!IsPhishInterstitialEnabled()) {
    return std::nullopt;
  }
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS() || !url.has_host()) {
    return std::nullopt;
  }
  PhishAssessment assessment = AssessPhishUrl(url);
  if (MatchesBuiltinPhishRule(url)) {
    assessment.reasons.push_back({"seed_host", 100, std::string(url.host())});
    assessment.score = std::min(100, assessment.score + 100);
    assessment.should_block = true;
  }
  if (!assessment.should_block) {
    return std::nullopt;
  }
  return assessment;
}

PhishAssessment AegisService::AssessPhishUrl(const GURL& url) const {
  PhishAssessment assessment = AssessPhishingUrl(url);
  const AegisService* rules = SharedRulesService();
  if (!rules || !rules->threat_feed_updater_) {
    return assessment;
  }
  const std::optional<ThreatMatch> match =
      rules->threat_feed_updater_->Match(url, NowUnixSeconds());
  if (!match) {
    return assessment;
  }
  const std::vector<std::string> source_names =
      ThreatSourceNames(match->sources);
  const std::string detail = base::JoinString(source_names, "+");
  const bool exact_url = match->kind == ThreatEntryKind::kUrl;
  const int weight = match->stale ? 25 : (exact_url ? 100 : 35);
  const std::string code =
      match->stale
          ? "stale_threat_feed_match"
          : (exact_url ? "threat_feed_match" : "threat_feed_domain_match");
  assessment.reasons.push_back({code, weight, detail});
  assessment.score = std::min(100, assessment.score + weight);
  assessment.should_block = assessment.score >= kPhishBlockThreshold;
  return assessment;
}

void AegisService::PushPrivacyEvent(PrivacyEvent event) {
  privacy_events_.Record(std::move(event));
  if (!observer_notification_timer_.IsRunning()) {
    observer_notification_timer_.Start(
        FROM_HERE, kObserverNotificationInterval,
        base::BindRepeating(&AegisService::NotifyObservers,
                            base::Unretained(this)));
  }
}

void AegisService::NotifyObservers() {
  for (AegisServiceObserver& observer : observers_) {
    observer.OnAegisStateChanged();
  }
}

void AegisService::RecordStrippedParams(const std::string& host,
                                        const std::vector<std::string>& keys,
                                        const std::string& document_id,
                                        const std::string& site_key) {
  if (keys.empty()) {
    return;
  }
  PrivacyEvent event;
  event.document_id = document_id;
  event.site_key = SiteKeyForHost(site_key.empty() ? host : site_key);
  event.kind = "param";
  event.reason = "navigation";
  event.display_domain = SiteKeyForHost(host);
  event.details = SafeDetails(keys);
  event.first_unix_seconds = NowUnixSeconds();
  event.last_unix_seconds = event.first_unix_seconds;
  PushPrivacyEvent(std::move(event));
}

void AegisService::RecordStrippedReferrer(const std::string& host,
                                          const std::vector<std::string>& keys,
                                          const std::string& document_id,
                                          const std::string& site_key) {
  if (keys.empty()) {
    return;
  }
  PrivacyEvent event;
  event.document_id = document_id;
  event.site_key = SiteKeyForHost(site_key.empty() ? host : site_key);
  event.kind = "param";
  event.reason = "referrer";
  event.display_domain = SiteKeyForHost(host);
  event.details = SafeDetails(keys);
  event.first_unix_seconds = NowUnixSeconds();
  event.last_unix_seconds = event.first_unix_seconds;
  PushPrivacyEvent(std::move(event));
}

void AegisService::RecordDeletedCookie(const std::string& name,
                                       const std::string& domain,
                                       const std::string& category) {
  PrivacyEvent event;
  event.site_key = SiteKeyForHost(domain);
  event.kind = "cookie";
  event.reason = SafeToken(category, 64);
  event.display_domain = SiteKeyForHost(domain);
  event.first_unix_seconds = NowUnixSeconds();
  event.last_unix_seconds = event.first_unix_seconds;
  PushPrivacyEvent(std::move(event));
}

void AegisService::RecordBounceClear(const std::string& site,
                                     const std::string& initial_site,
                                     const std::string& final_site) {
  if (site.empty()) {
    return;
  }
  PrivacyEvent event;
  event.site_key = SiteKeyForHost(site);
  event.kind = "bounce";
  event.reason = "storage-clear";
  event.display_domain = SiteKeyForHost(site);
  // 只给普通资料本次会话的详情补充首尾站点。不保留 IP、内网单标签、
  // 子域名或带路径、查询参数的输入。缺一端时仍显示原有的清理记录。
  if (profile_ && profile_->IsRegularProfile() && !profile_->IsOffTheRecord()) {
    const auto registrable = [](const std::string& value) -> std::string {
      if (value.empty() || value.size() > 253 ||
          !std::ranges::all_of(value, [](char c) {
            return base::IsAsciiAlphaNumeric(c) || c == '.' || c == '-';
          })) {
        return {};
      }
      return net::registry_controlled_domains::GetDomainAndRegistry(
          value, net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
    };
    auto from = registrable(initial_site);
    auto to = registrable(final_site);
    if (!from.empty() && !to.empty())
      event.details = {from, to};
  }
  event.first_unix_seconds = NowUnixSeconds();
  event.last_unix_seconds = event.first_unix_seconds;
  PushPrivacyEvent(std::move(event));
}

void AegisService::RecordBlockedRequest(const GURL& url,
                                        const std::string& reason,
                                        const std::string& cname_alias,
                                        const std::string& document_id,
                                        const std::string& site_key) {
  if (!url.is_valid() || !url.has_host()) {
    return;
  }
  PrivacyEvent event;
  event.document_id = document_id;
  event.site_key =
      SiteKeyForHost(site_key.empty() ? std::string(url.host()) : site_key);
  event.kind = "block";
  event.reason = SafeToken(reason, 64);
  event.display_domain = SiteKeyForHost(std::string(url.host()));
  if (!cname_alias.empty()) {
    event.details = {SiteKeyForHost(cname_alias)};
  }
  event.first_unix_seconds = NowUnixSeconds();
  event.last_unix_seconds = event.first_unix_seconds;
  PushPrivacyEvent(std::move(event));
}

void AegisService::RecordPhishBlock(const std::string& host,
                                    const std::string& reason,
                                    const std::string& document_id) {
  if (host.empty()) {
    return;
  }
  PrivacyEvent event;
  event.document_id = document_id;
  event.site_key = SiteKeyForHost(host);
  event.kind = "phish";
  event.reason = SafeToken(reason, 64);
  event.display_domain = SiteKeyForHost(host);
  event.first_unix_seconds = NowUnixSeconds();
  event.last_unix_seconds = event.first_unix_seconds;
  PushPrivacyEvent(std::move(event));
}

std::vector<PrivacyEvent> AegisService::RecentPrivacyEvents() const {
  return privacy_events_.Recent();
}

std::string AegisService::ResolveDocumentContext(
    const std::string& local_frame_token,
    int render_process_id,
    std::string* site_key) const {
  const std::optional<base::UnguessableToken> token =
      base::UnguessableToken::DeserializeFromString(local_frame_token);
  if (!token) {
    *site_key = SiteKeyForHost(*site_key);
    return std::string();
  }
  content::RenderFrameHost* frame = content::RenderFrameHost::FromFrameToken(
      content::GlobalRenderFrameHostToken{render_process_id,
                                          blink::LocalFrameToken(*token)});
  if (!frame || frame->GetBrowserContext() != profile_ ||
      !frame->GetOutermostMainFrame()) {
    *site_key = SiteKeyForHost(*site_key);
    return std::string();
  }
  content::RenderFrameHost* main_frame = frame->GetOutermostMainFrame();
  *site_key =
      SiteKeyForHost(std::string(main_frame->GetLastCommittedURL().host()));
  return main_frame->GetReportingSource().ToString();
}

}  // namespace aegis
