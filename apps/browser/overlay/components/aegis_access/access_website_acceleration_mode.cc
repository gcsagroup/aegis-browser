// Copyright 2026 GCSA
#include "components/aegis_access/access_website_acceleration_mode.h"

#include <array>
#include <cstdint>

namespace aegis_access {
namespace {

std::string StripTrailingDotsAndLower(std::string_view input) {
  while (!input.empty() && input.back() == '.') {
    input.remove_suffix(1);
  }
  std::string out;
  out.reserve(input.size());
  for (unsigned char ch : input) {
    if (ch >= 'A' && ch <= 'Z') {
      out.push_back(static_cast<char>(ch - 'A' + 'a'));
    } else {
      out.push_back(static_cast<char>(ch));
    }
  }
  return out;
}

bool DomainMatchesOrSubdomain(std::string_view host, std::string_view domain) {
  if (host.empty() || domain.empty()) {
    return false;
  }
  if (host == domain) {
    return true;
  }
  return host.size() > domain.size() && host.ends_with(domain) &&
         host[host.size() - domain.size() - 1] == '.';
}

bool ParseIpv4Octets(std::string_view host, std::array<uint8_t, 4>* octets) {
  size_t pos = 0;
  for (size_t i = 0; i < 4; ++i) {
    if (pos >= host.size()) {
      return false;
    }
    const size_t dot =
        (i < 3) ? host.find('.', pos) : std::string_view::npos;
    if ((i < 3 && dot == std::string_view::npos) ||
        (i == 3 && host.find('.', pos) != std::string_view::npos)) {
      return false;
    }
    const std::string_view part =
        (i < 3) ? host.substr(pos, dot - pos) : host.substr(pos);
    if (part.empty() || part.size() > 3 ||
        (part.size() > 1 && part.front() == '0')) {
      return false;
    }
    uint32_t value = 0;
    for (unsigned char ch : part) {
      if (ch < '0' || ch > '9') {
        return false;
      }
      value = value * 10 + static_cast<uint32_t>(ch - '0');
    }
    if (value > 255) {
      return false;
    }
    (*octets)[i] = static_cast<uint8_t>(value);
    pos = (i < 3) ? (dot + 1) : host.size();
  }
  return true;
}

bool IsPrivateOrLoopbackIpv4(std::string_view host) {
  std::array<uint8_t, 4> ip{};
  if (!ParseIpv4Octets(host, &ip)) {
    return false;
  }
  // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (ip[0] == 0 || ip[0] == 10 || ip[0] == 127) {
    return true;
  }
  // 100.64.0.0/10 (Carrier-Grade NAT)
  if (ip[0] == 100 && (ip[1] & 0xC0) == 64) {
    return true;
  }
  // 169.254.0.0/16 (Link-local)
  if (ip[0] == 169 && ip[1] == 254) {
    return true;
  }
  // 172.16.0.0/12
  if (ip[0] == 172 && (ip[1] >= 16 && ip[1] <= 31)) {
    return true;
  }
  // 192.168.0.0/16
  if (ip[0] == 192 && ip[1] == 168) {
    return true;
  }
  return false;
}

int HexDigitValue(char ch) {
  if (ch >= '0' && ch <= '9') {
    return ch - '0';
  }
  if (ch >= 'a' && ch <= 'f') {
    return 10 + (ch - 'a');
  }
  return -1;
}

bool IsPrivateOrLoopbackIpv6(std::string_view host) {
  if (host.size() >= 2 && host.front() == '[' && host.back() == ']') {
    host.remove_prefix(1);
    host.remove_suffix(1);
  }
  if (host.find(':') == std::string_view::npos) {
    return false;
  }
  if (host == "::1" || host == "::") {
    return true;
  }
  // IPv4-mapped loopback/private ::ffff:a.b.c.d
  if (host.starts_with("::ffff:")) {
    return IsPrivateOrLoopbackIpv4(host.substr(7));
  }
  // Unique Local (fc00::/7) and Link-Local (fe80::/10)
  const size_t colon = host.find(':');
  if (colon == 0 || colon > 4) {
    return false;
  }
  uint16_t first_hextet = 0;
  for (size_t i = 0; i < colon; ++i) {
    const int d = HexDigitValue(host[i]);
    if (d < 0) {
      return false;
    }
    first_hextet = static_cast<uint16_t>((first_hextet << 4) | d);
  }
  return (first_hextet & 0xFE00) == 0xFC00 ||
         (first_hextet & 0xFFC0) == 0xFE80;
}

}  // namespace

std::optional<WebsiteAccelerationMode> ParseWebsiteAccelerationMode(
    std::string_view raw) {
  if (raw == "manual") {
    return WebsiteAccelerationMode::kManual;
  }
  if (raw == "auto") {
    return WebsiteAccelerationMode::kAutomatic;
  }
  if (raw == "global") {
    return WebsiteAccelerationMode::kGlobal;
  }
  return std::nullopt;
}

std::string_view WebsiteAccelerationModeToString(WebsiteAccelerationMode mode) {
  switch (mode) {
    case WebsiteAccelerationMode::kManual:
      return "manual";
    case WebsiteAccelerationMode::kAutomatic:
      return "auto";
    case WebsiteAccelerationMode::kGlobal:
      return "global";
  }
  return "manual";
}

std::optional<WebsiteSiteRouteChoice> ParseWebsiteSiteRouteChoice(
    std::string_view raw) {
  if (raw.empty() || raw == "follow") {
    return WebsiteSiteRouteChoice::kFollowMode;
  }
  if (raw == "service") {
    return WebsiteSiteRouteChoice::kUseService;
  }
  if (raw == "original") {
    return WebsiteSiteRouteChoice::kUseOriginal;
  }
  return std::nullopt;
}

std::string_view WebsiteSiteRouteChoiceToString(WebsiteSiteRouteChoice choice) {
  switch (choice) {
    case WebsiteSiteRouteChoice::kFollowMode:
      return "follow";
    case WebsiteSiteRouteChoice::kUseService:
      return "service";
    case WebsiteSiteRouteChoice::kUseOriginal:
      return "original";
  }
  return "follow";
}

WebsiteAccelerationMode EffectiveWebsiteAccelerationMode(
    WebsiteAccelerationMode configured_mode,
    bool is_off_the_record,
    bool account_acceleration_admitted,
    bool global_mode_admitted) {
  if (is_off_the_record || !account_acceleration_admitted) {
    return WebsiteAccelerationMode::kManual;
  }
  if (configured_mode == WebsiteAccelerationMode::kGlobal &&
      !global_mode_admitted) {
    return WebsiteAccelerationMode::kManual;
  }
  return configured_mode;
}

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
    bool catalog_failed,
    bool global_mode_admitted) {
  const auto effective = EffectiveWebsiteAccelerationMode(
      configured_mode, is_off_the_record, account_acceleration_admitted,
      global_mode_admitted);
  if (effective != WebsiteAccelerationMode::kGlobal) {
    return GlobalModeEvaluation{
        .effective_mode = effective,
        .availability = GlobalModeAvailability::kNotGlobal,
        .fail_closed = false,
        .offer_switch_to_manual = false,
        .install_partition_config = false,
    };
  }
  if (enterprise_proxy_managed) {
    return GlobalModeEvaluation{
        .effective_mode = WebsiteAccelerationMode::kGlobal,
        .availability = GlobalModeAvailability::kManagedByEnterprisePolicy,
        .fail_closed = false,
        .offer_switch_to_manual = false,
        .install_partition_config = false,
    };
  }
  if (!signed_in) {
    return GlobalModeEvaluation{
        .effective_mode = WebsiteAccelerationMode::kGlobal,
        .availability = GlobalModeAvailability::kSignedOut,
        .fail_closed = true,
        .offer_switch_to_manual = true,
        .install_partition_config = true,
    };
  }
  if (core_ready && catalog_has_nodes) {
    return GlobalModeEvaluation{
        .effective_mode = WebsiteAccelerationMode::kGlobal,
        .availability = GlobalModeAvailability::kReady,
        .fail_closed = false,
        .offer_switch_to_manual = false,
        .install_partition_config = true,
    };
  }
  if (catalog_loading || (catalog_has_nodes && core_preparing)) {
    return GlobalModeEvaluation{
        .effective_mode = WebsiteAccelerationMode::kGlobal,
        .availability = GlobalModeAvailability::kConnecting,
        .fail_closed = true,
        .offer_switch_to_manual = false,
        .install_partition_config = true,
    };
  }
  if (catalog_failed) {
    return GlobalModeEvaluation{
        .effective_mode = WebsiteAccelerationMode::kGlobal,
        .availability = GlobalModeAvailability::kServiceUnavailable,
        .fail_closed = true,
        .offer_switch_to_manual = true,
        .install_partition_config = true,
    };
  }
  if (!catalog_has_nodes) {
    return GlobalModeEvaluation{
        .effective_mode = WebsiteAccelerationMode::kGlobal,
        .availability = GlobalModeAvailability::kNoNodesOrQuotaExhausted,
        .fail_closed = true,
        .offer_switch_to_manual = true,
        .install_partition_config = true,
    };
  }
  return GlobalModeEvaluation{
      .effective_mode = WebsiteAccelerationMode::kGlobal,
      .availability = GlobalModeAvailability::kServiceUnavailable,
      .fail_closed = true,
      .offer_switch_to_manual = true,
      .install_partition_config = true,
  };
}

bool IsGlobalModeMandatoryBypassHost(std::string_view canonical_host,
                                     std::string_view portal_host) {
  const std::string host = StripTrailingDotsAndLower(canonical_host);
  if (host.empty()) {
    return false;
  }
  const std::string portal = StripTrailingDotsAndLower(portal_host);
  if (!portal.empty() && DomainMatchesOrSubdomain(host, portal)) {
    return true;
  }
  if (host == "localhost" || DomainMatchesOrSubdomain(host, "localhost")) {
    return true;
  }
  if (IsPrivateOrLoopbackIpv4(host) || IsPrivateOrLoopbackIpv6(host)) {
    return true;
  }
  // Single-label intranet hostnames (<local>)
  if (host.find('.') == std::string::npos &&
      host.find(':') == std::string::npos) {
    return true;
  }
  for (std::string_view suffix : {"local", "lan", "home.arpa", "internal"}) {
    if (DomainMatchesOrSubdomain(host, suffix)) {
      return true;
    }
  }
  return false;
}

}  // namespace aegis_access
