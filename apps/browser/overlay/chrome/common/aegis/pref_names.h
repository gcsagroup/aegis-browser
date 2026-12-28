// Copyright 2026 GCSA
// Intended path: chrome/common/aegis/pref_names.h

#ifndef CHROME_COMMON_AEGIS_PREF_NAMES_H_
#define CHROME_COMMON_AEGIS_PREF_NAMES_H_

namespace aegis::prefs {

inline constexpr char kStrictSiteProxyNodes[] = "aegis.access.strict_site_proxy_nodes";
inline constexpr char kStrictHttpsProxyEndpoints[] = "aegis.access.strict_https_proxy_endpoints";

// Profile prefs for chrome://aegis module toggles.
inline constexpr char kTrackerBlockingEnabled[] =
    "aegis.tracker_blocking_enabled";
inline constexpr char kPhishInterstitialEnabled[] =
    "aegis.phish_interstitial_enabled";
inline constexpr char kFingerprintGuardEnabled[] =
    "aegis.fingerprint_guard_enabled";
// 无痕只向独立的内存偏好写例外，普通浏览不会读到无痕访问过的主机。
inline constexpr const char* FingerprintDisabledHostsPref(bool off_the_record) {
  return off_the_record ? "aegis.private_fingerprint_disabled_hosts"
                        : "aegis.fingerprint_disabled_hosts";
}
// 本站指纹样本：fixed 跨重启不变，launch 每次浏览器进程轮换。缺省为跟随全局。
inline constexpr char kFingerprintSampleModes[] = "aegis.fingerprint_sample_modes";
// 本站默认日期时间格式使用的 IANA 时区。缺省为跟随浏览器。
inline constexpr char kSiteTimeZones[] = "aegis.site_time_zones";
// 本站地图选点，值是「纬度,经度」。缺省时网站读取设备定位。
inline constexpr char kSiteGeolocationPins[] = "aegis.site_geolocation_pins";
// 本站 User-Agent。缺省时页面和请求头都用浏览器原来的标识。
inline constexpr char kSiteUserAgents[] = "aegis.site_user_agents";
// 简单隐私选择：device 跟随本机，custom 已在高级里改过，其余是伪装城市 id。
inline constexpr char kSitePrivacyPresets[] = "aegis.site_privacy_presets";
inline constexpr char kMinerGuardEnabled[] = "aegis.miner_guard_enabled";
inline constexpr char kFingerprintFarblingSecret[] =
    "aegis.fingerprint_farbling_secret";
inline constexpr char kFilterListAutoUpdateEnabled[] =
    "aegis.filter_list_auto_update";
inline constexpr char kFilterListLastUpdated[] =
    "aegis.filter_list_last_updated";
inline constexpr char kFilterListHostCount[] = "aegis.filter_list_host_count";
inline constexpr char kFilterListGeneration[] = "aegis.filter_list_generation";
inline constexpr char kFilterListLastError[] = "aegis.filter_list_last_error";
inline constexpr char kFilterListLastAttempt[] =
    "aegis.filter_list_last_attempt";
inline constexpr char kFilterListHttpValidators[] =
    "aegis.filter_list_http_validators";
inline constexpr char kLinkSanitizeEnabled[] = "aegis.link_sanitize_enabled";
inline constexpr char kCookieJanitorEnabled[] = "aegis.cookie_janitor_enabled";
inline constexpr char kCnameUncloakEnabled[] = "aegis.cname_uncloak_enabled";
inline constexpr char kBounceTrackingEnabled[] =
    "aegis.bounce_tracking_enabled";
inline constexpr char kPolicyWorkerEnabled[] = "aegis.policy_worker_enabled";
inline constexpr char kPrivacyAiEnabled[] = "aegis.privacy_ai_enabled";
inline constexpr char kImageOcrSettings[] = "aegis.image_ocr_settings";
inline constexpr char kModelProvider[] = "aegis.model_provider";
inline constexpr char kModelBaseUrl[] = "aegis.model_base_url";
inline constexpr char kModelName[] = "aegis.model_name";
inline constexpr char kModelApiKeyCiphertexts[] =
    "aegis.model_api_key_ciphertexts";
inline constexpr char kAgentModelSelectionMode[] =
    "aegis.agent_model_selection_mode";
inline constexpr char kAgentModelCatalog[] = "aegis.agent_model_catalog";
inline constexpr char kAgentModelCatalogRevision[] =
    "aegis.agent_model_catalog_revision";
inline constexpr char kTypeSafeGoalRoutingEnabled[] =
    "aegis.typesafe_goal_routing_enabled";
inline constexpr char kTypeSafeApiKeyCiphertext[] =
    "aegis.typesafe_api_key_ciphertext";
// Legacy Ollama prefs retained only for one-way migration.
inline constexpr char kOllamaBaseUrl[] = "aegis.ollama_base_url";
inline constexpr char kOllamaModel[] = "aegis.ollama_model";
inline constexpr char kAiControlEnabled[] = "aegis.ai_control_enabled";
inline constexpr char kAgentEnabled[] = "aegis.agent_enabled";
inline constexpr char kAgentTaskRetentionDays[] =
    "aegis.agent_task_retention_days";
inline constexpr char kAgentWorkspaces[] = "aegis.agent_workspaces";
inline constexpr char kSiteContentLanguages[] = "aegis.site_content_languages";
inline constexpr char kPausedSites[] = "aegis.paused_sites";
inline constexpr char kAwarenessIntroShown[] = "aegis.awareness_intro_shown";
inline constexpr char kTorrentDisclosureAcknowledged[] =
    "aegis.torrent_disclosure_acknowledged";
inline constexpr char kLastTorrentTaskId[] = "aegis.last_torrent_task_id";

}  // namespace aegis::prefs

#endif  // CHROME_COMMON_AEGIS_PREF_NAMES_H_
