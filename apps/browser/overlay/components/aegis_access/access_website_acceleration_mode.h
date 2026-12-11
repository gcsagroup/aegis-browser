// Copyright 2026 GCSA
// Pure C++20 contract for macOS/iOS Website Acceleration modes (Manual,
// Automatic, Global), per-site 3-state overrides, Private/OTR isolation,
// mandatory Global bypass classification, and fail-closed Global availability.
#ifndef COMPONENTS_AEGIS_ACCESS_ACCESS_WEBSITE_ACCELERATION_MODE_H_
#define COMPONENTS_AEGIS_ACCESS_ACCESS_WEBSITE_ACCELERATION_MODE_H_

#include <optional>
#include <string>
#include <string_view>

namespace aegis_access {

enum class WebsiteAccelerationMode {
  kManual,     // Default on fresh install and always in Private/OTR windows.
  kAutomatic,  // Smart cross-region rule routing (Community + GCSA sources).
  kGlobal,     // Regular-profile partition proxy with mandatory bypasses.
};

enum class WebsiteSiteRouteChoice {
  kFollowMode,   // No per-site override ("清除站点选择" / follow current mode).
  kUseService,   // Explicit per-site proxy ("使用连接服务").
  kUseOriginal,  // Explicit per-site native direct ("使用原有连接").
};

enum class GlobalModeAvailability {
  kNotGlobal,
  kReady,
  kConnecting,
  kSignedOut,
  kNoNodesOrQuotaExhausted,
  kServiceUnavailable,
  kManagedByEnterprisePolicy,
};

struct GlobalModeEvaluation {
  WebsiteAccelerationMode effective_mode = WebsiteAccelerationMode::kManual;
  GlobalModeAvailability availability = GlobalModeAvailability::kNotGlobal;
  // True when Global mode is active and must block non-bypassed traffic rather
  // than silently leaking over native direct.
  bool fail_closed = false;
  // True when UI/error surfaces must offer explicit "切回手动" recovery.
  bool offer_switch_to_manual = false;
  // True when regular-profile default partition must install CustomProxyConfig
  // (either live Basic-auth loopback endpoint or empty-auth fail-closed gate).
  bool install_partition_config = false;
};

std::optional<WebsiteAccelerationMode> ParseWebsiteAccelerationMode(
    std::string_view raw);
std::string_view WebsiteAccelerationModeToString(WebsiteAccelerationMode mode);

std::optional<WebsiteSiteRouteChoice> ParseWebsiteSiteRouteChoice(
    std::string_view raw);
std::string_view WebsiteSiteRouteChoiceToString(WebsiteSiteRouteChoice choice);

// Resolves effective mode: Private/OTR profiles and builds outside the Beta
// rollout gate always resolve to kManual without mutating regular prefs;
// Global mode additionally requires `global_mode_admitted` (DEV / Alpha only).
WebsiteAccelerationMode EffectiveWebsiteAccelerationMode(
    WebsiteAccelerationMode configured_mode,
    bool is_off_the_record,
    bool account_acceleration_admitted,
    bool global_mode_admitted = true);

// Evaluates Global mode availability and fail-closed partition-config posture.
GlobalModeEvaluation EvaluateWebsiteGlobalMode(
    WebsiteAccelerationMode configured_mode,
    bool is_off_the_record,
    bool account_acceleration_admitted,
    bool enterprise_proxy_managed,
    bool signed_in,
    bool catalog_loading,
    bool catalog_has_nodes,
    bool core_preparing,
    bool core_ready,
    bool catalog_failed = false,
    bool global_mode_admitted = true);

// Returns true for hosts that must ALWAYS bypass Global mode proxy routing:
// - The configured Aegis Link portal domain and its subdomains
// - Loopback, link-local, RFC1918, CGNAT (100.64/10), and IPv6 ULA/loopback IPs
// - Single-label intranet hostnames and .local/.lan/.home.arpa/.internal domains
bool IsGlobalModeMandatoryBypassHost(std::string_view canonical_host,
                                     std::string_view portal_host);

}  // namespace aegis_access

#endif  // COMPONENTS_AEGIS_ACCESS_ACCESS_WEBSITE_ACCELERATION_MODE_H_
