// Copyright 2026 GCSA
// Intended path: chrome/browser/aegis/aegis_prefs.cc

#include "chrome/browser/aegis/aegis_prefs.h"

#include <string>

#include "build/build_config.h"

#include "chrome/browser/aegis/access/access_build_channel.h"
#include "chrome/browser/aegis/gestures/gesture_settings.h"
#include "chrome/common/aegis/features.h"
#include "chrome/common/aegis/link_account.h"
#include "chrome/common/aegis/pref_names.h"
#include "components/pref_registry/pref_registry_syncable.h"

namespace aegis {

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
  // 账号标识和书签映射只属于本机 Profile，不参与 Chromium 的云偏好同步。
  // 节点选择限定本 Profile，不同步到其他设备。
  registry->RegisterDictionaryPref(link::kProxyChoices);
  // 密码库设备密文专用，禁止注册为可同步偏好。
  registry->RegisterDictionaryPref(link::kVaultDevices);
  registry->RegisterDictionaryPref(link::kProxyRuleCache);
  registry->RegisterBooleanPref(link::kLocallyUnlinked, false);
  registry->RegisterStringPref(link::kEmail, "");
  registry->RegisterStringPref(link::kDisplayName, "");
  registry->RegisterBooleanPref(link::kWelcomeSeen, false);
  registry->RegisterBooleanPref(link::kWelcomePending, false);
  registry->RegisterDictionaryPref(link::kFolders);
  const std::string core_log_level(access::DefaultCoreLogLevelForCurrentBuild());
  registry->RegisterStringPref(kAccessCoreLogLevel, core_log_level);
  registry->RegisterStringPref(kAccessPrivateCoreLogLevel, core_log_level);
  registry->RegisterDictionaryPref(prefs::kStrictSiteProxyNodes);
  registry->RegisterDictionaryPref(prefs::kStrictHttpsProxyEndpoints);
  registry->RegisterDictionaryPref(kMouseGesturesPref,
                                   GestureSettings::Defaults().ToValue());
  registry->RegisterBooleanPref(prefs::kTrackerBlockingEnabled, true);
  registry->RegisterBooleanPref(prefs::kPhishInterstitialEnabled, true);
  // FingerprintGuard on by default when the feature is enabled.
  registry->RegisterBooleanPref(prefs::kFingerprintGuardEnabled, true);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
  registry->RegisterListPref(prefs::FingerprintDisabledHostsPref(false));
  registry->RegisterListPref(prefs::FingerprintDisabledHostsPref(true));
#endif
  registry->RegisterBooleanPref(prefs::kMinerGuardEnabled, true);
  // Profile 本地密钥；不设置 SYNCABLE_PREF，避免跨设备同步。
  registry->RegisterStringPref(prefs::kFingerprintFarblingSecret,
                               std::string());
  registry->RegisterBooleanPref(prefs::kFilterListAutoUpdateEnabled, true);
  registry->RegisterInt64Pref(prefs::kFilterListLastUpdated, 0);
  registry->RegisterIntegerPref(prefs::kFilterListHostCount, 0);
  registry->RegisterIntegerPref(prefs::kFilterListGeneration, 0);
  registry->RegisterStringPref(prefs::kFilterListLastError, std::string());
  registry->RegisterInt64Pref(prefs::kFilterListLastAttempt, 0);
  registry->RegisterDictionaryPref(prefs::kFilterListHttpValidators);
  registry->RegisterBooleanPref(prefs::kLinkSanitizeEnabled, true);
  registry->RegisterBooleanPref(prefs::kCookieJanitorEnabled, true);
  registry->RegisterBooleanPref(prefs::kCnameUncloakEnabled, true);
  registry->RegisterBooleanPref(prefs::kBounceTrackingEnabled, true);
  registry->RegisterBooleanPref(prefs::kPolicyWorkerEnabled, true);
  registry->RegisterBooleanPref(prefs::kPrivacyAiEnabled, true);
  registry->RegisterDictionaryPref(prefs::kImageOcrSettings);
  registry->RegisterStringPref(prefs::kModelProvider, "openai");
  registry->RegisterStringPref(prefs::kModelBaseUrl, std::string());
  registry->RegisterStringPref(prefs::kModelName, std::string());
  // API keys are encrypted with OSCrypt before being stored in this local,
  // non-syncable dictionary. Values are never exposed through WebUI status.
  registry->RegisterDictionaryPref(prefs::kModelApiKeyCiphertexts);
  registry->RegisterStringPref(prefs::kAgentModelSelectionMode, "fixed");
  registry->RegisterListPref(prefs::kAgentModelCatalog);
  registry->RegisterIntegerPref(prefs::kAgentModelCatalogRevision, 0);
  registry->RegisterBooleanPref(prefs::kTypeSafeGoalRoutingEnabled, false);
  // The independent TypeSafe credential is encrypted with OSCrypt and remains
  // local to this profile. It is never returned through WebUI snapshots.
  registry->RegisterStringPref(prefs::kTypeSafeApiKeyCiphertext, std::string());
  // 仅用于识别有真实 user setting 的旧配置；新安装不会从这些默认值迁移。
  registry->RegisterStringPref(prefs::kOllamaBaseUrl, "http://127.0.0.1:11434");
  registry->RegisterStringPref(prefs::kOllamaModel, "llama3.2:3b");
  registry->RegisterBooleanPref(prefs::kAiControlEnabled, false);
  registry->RegisterBooleanPref(prefs::kAgentEnabled, false);
  registry->RegisterIntegerPref(prefs::kAgentTaskRetentionDays, 30);
  registry->RegisterDictionaryPref(prefs::kAgentWorkspaces);
  registry->RegisterStringPref("aegis.page_translation_method", "local");
  // 用户主动保存的阅读资料，仅持久化系统加密密文，不同步。
  registry->RegisterStringPref("aegis.reading_library", std::string());
  registry->RegisterBooleanPref("aegis.research_minim_enabled", false);
  registry->RegisterBooleanPref("aegis.research_phishlang_enabled", false);
  registry->RegisterDictionaryPref(prefs::kSiteContentLanguages);
  registry->RegisterDictionaryPref(prefs::kSiteTimeZones);
  registry->RegisterDictionaryPref(prefs::kSiteGeolocationPins);
  registry->RegisterDictionaryPref(prefs::kSiteUserAgents);
  registry->RegisterDictionaryPref(prefs::kSitePrivacyPresets);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  registry->RegisterDictionaryPref(kCityLibrary);
  registry->RegisterDictionaryPref(kPrivateCityLibrary);
#endif
  registry->RegisterDictionaryPref(prefs::kFingerprintSampleModes);
  registry->RegisterStringPref(prefs::kPausedSites, std::string());
  registry->RegisterBooleanPref(prefs::kAwarenessIntroShown, false);
  registry->RegisterBooleanPref(prefs::kTorrentDisclosureAcknowledged, false);
  registry->RegisterStringPref(prefs::kLastTorrentTaskId, std::string());
}

}  // namespace aegis
