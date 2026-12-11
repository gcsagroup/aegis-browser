// Copyright 2026 GCSA
#include "components/aegis_access/access_link_portal_contract.h"

#include <algorithm>
#include <array>
#include <set>

namespace aegis_access {
namespace {

constexpr size_t kMaxDecimalDigits = 39;  // Full 128-bit unsigned range.
constexpr std::string_view kMaxUint128Decimal =
    "340282366920938463463374607431768211455";
constexpr size_t kMaxNodeIdLength = 64;
constexpr size_t kMaxNodeNameLength = 512;
constexpr size_t kMaxHostLength = 253;
constexpr size_t kRealityPublicKeyLength = 43;
constexpr size_t kMaxShortIdLength = 16;
constexpr size_t kMaxMeasuredAtLength = 64;
constexpr size_t kMaxTokenLength = 32;
constexpr size_t kMaxAuthLength = 256;
constexpr size_t kMaxPathLength = 256;
constexpr int kMaxBrutalMbps = 10000;

constexpr std::array<std::string_view, 5> kProtocolSuffixes = {
    " · VLESS + REALITY + Vision",
    " · VLESS + XHTTP",
    " · VLESS + XHTTP + TLS",
    " · Hysteria2",
    " · Hysteria 2",
};

constexpr bool IsAsciiAlpha(char ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
}

constexpr bool IsAsciiLowerAlpha(char ch) {
  return ch >= 'a' && ch <= 'z';
}

constexpr bool IsAsciiDigit(char ch) {
  return ch >= '0' && ch <= '9';
}

constexpr bool IsAsciiAlphaNum(char ch) {
  return IsAsciiAlpha(ch) || IsAsciiDigit(ch);
}

constexpr bool IsAsciiHex(char ch) {
  return IsAsciiDigit(ch) || (ch >= 'a' && ch <= 'f') ||
         (ch >= 'A' && ch <= 'F');
}

std::string ToLowerAscii(std::string_view value) {
  std::string out;
  out.reserve(value.size());
  for (char ch : value) {
    if (ch >= 'A' && ch <= 'Z') {
      out.push_back(static_cast<char>(ch - 'A' + 'a'));
    } else {
      out.push_back(ch);
    }
  }
  return out;
}

bool IsValidToken(std::string_view value) {
  if (value.empty() || value.size() > kMaxTokenLength) {
    return false;
  }
  return std::ranges::all_of(value, [](char ch) {
    return IsAsciiLowerAlpha(ch) || IsAsciiDigit(ch) || ch == '_' || ch == '-';
  });
}

bool IsValidNodeId(std::string_view id) {
  if (id.empty() || id.size() > kMaxNodeIdLength || !IsAsciiAlphaNum(id[0])) {
    return false;
  }
  return std::ranges::all_of(id, [](char ch) {
    return IsAsciiAlphaNum(ch) || ch == '-' || ch == '_';
  });
}

bool IsCanonicalUnsignedDecimal(std::string_view value) {
  if (value.empty() || value.size() > kMaxDecimalDigits) {
    return false;
  }
  if (value.size() > 1 && value.front() == '0') {
    return false;
  }
  return std::ranges::all_of(value, IsAsciiDigit);
}

int CompareCanonicalDecimals(std::string_view lhs, std::string_view rhs) {
  if (lhs.size() != rhs.size()) {
    return lhs.size() < rhs.size() ? -1 : 1;
  }
  if (lhs == rhs) {
    return 0;
  }
  return lhs < rhs ? -1 : 1;
}

// Assumes lhs > rhs and both are canonical unsigned decimal strings.
std::string SubtractCanonicalDecimals(std::string_view lhs,
                                      std::string_view rhs) {
  std::string reversed;
  reversed.reserve(lhs.size());
  int borrow = 0;
  for (size_t idx = 0; idx < lhs.size(); ++idx) {
    const int lhs_digit = lhs[lhs.size() - 1 - idx] - '0';
    const int rhs_digit =
        idx < rhs.size() ? (rhs[rhs.size() - 1 - idx] - '0') : 0;
    int diff = lhs_digit - rhs_digit - borrow;
    if (diff < 0) {
      diff += 10;
      borrow = 1;
    } else {
      borrow = 0;
    }
    reversed.push_back(static_cast<char>('0' + diff));
  }
  while (reversed.size() > 1 && reversed.back() == '0') {
    reversed.pop_back();
  }
  std::ranges::reverse(reversed);
  return reversed;
}

std::optional<std::string> AddCanonicalDecimalsUint128(std::string_view lhs,
                                                       std::string_view rhs) {
  if (!IsCanonicalUnsignedDecimal(lhs) || !IsCanonicalUnsignedDecimal(rhs)) {
    return std::nullopt;
  }
  const size_t max_len = std::max(lhs.size(), rhs.size());
  std::string reversed;
  reversed.reserve(max_len + 1);
  int carry = 0;
  for (size_t idx = 0; idx < max_len; ++idx) {
    const int lhs_digit =
        idx < lhs.size() ? (lhs[lhs.size() - 1 - idx] - '0') : 0;
    const int rhs_digit =
        idx < rhs.size() ? (rhs[rhs.size() - 1 - idx] - '0') : 0;
    const int sum = lhs_digit + rhs_digit + carry;
    reversed.push_back(static_cast<char>('0' + (sum % 10)));
    carry = sum / 10;
  }
  if (carry > 0) {
    reversed.push_back(static_cast<char>('0' + carry));
  }
  std::ranges::reverse(reversed);
  if (!IsCanonicalUnsignedDecimal(reversed) ||
      CompareCanonicalDecimals(reversed, kMaxUint128Decimal) > 0) {
    return std::nullopt;
  }
  return reversed;
}

bool IsValidSafeDisplayName(std::string_view name) {
  if (name.empty() || name.size() > kMaxNodeNameLength) {
    return false;
  }
  return std::ranges::all_of(name, [](unsigned char ch) {
    return ch >= 0x20 && ch != 0x7F;
  });
}

bool IsValidHostChars(std::string_view host, bool allow_colon) {
  if (host.empty() || host.size() > kMaxHostLength) {
    return false;
  }
  return std::ranges::all_of(host, [allow_colon](char ch) {
    return IsAsciiAlphaNum(ch) || ch == '.' || ch == '-' ||
           (allow_colon && ch == ':');
  });
}

bool IsValidRfcUuid(std::string_view value) {
  if (value.size() != 36) {
    return false;
  }
  for (size_t i = 0; i < value.size(); ++i) {
    if (i == 8 || i == 13 || i == 18 || i == 23) {
      if (value[i] != '-') {
        return false;
      }
    } else if (!IsAsciiHex(value[i])) {
      return false;
    }
  }
  return true;
}

bool IsValidFingerprint(std::string_view fp) {
  return fp == "chrome" || fp == "safari" || fp == "firefox" || fp == "ios" ||
         fp == "random";
}

bool IsValidXhttpMode(std::string_view mode) {
  return mode == "auto" || mode == "packet-up" || mode == "stream-up" ||
         mode == "stream-one";
}

bool IsValidXhttpPath(std::string_view path) {
  if (path.empty() || path.size() > kMaxPathLength || path.front() != '/') {
    return false;
  }
  if (path.find("..") != std::string_view::npos ||
      path.find("//") != std::string_view::npos) {
    return false;
  }
  return std::ranges::all_of(path, [](char ch) {
    return IsAsciiAlphaNum(ch) || ch == '/' || ch == '_' || ch == '-' ||
           ch == '.' || ch == '~';
  });
}

bool IsValidAuthToken(std::string_view auth) {
  if (auth.empty() || auth.size() > kMaxAuthLength) {
    return false;
  }
  return std::ranges::all_of(auth, [](unsigned char ch) {
    return ch >= 0x21 && ch <= 0x7E;
  });
}

std::string JsonEscapeAscii(std::string_view raw) {
  std::string escaped;
  escaped.reserve(raw.size());
  for (char ch : raw) {
    if (ch == '"' || ch == '\\') {
      escaped.push_back('\\');
    }
    escaped.push_back(ch);
  }
  return escaped;
}

std::optional<PortalNodeTier> ParseRole(std::string_view raw_role,
                                        PortalNodeTier default_tier) {
  if (raw_role.empty()) {
    return default_tier;
  }
  const std::string lower = ToLowerAscii(raw_role);
  if (lower == "primary" || lower == "direct") {
    return PortalNodeTier::kPrimaryDirect;
  }
  if (lower == "udp_boost" || lower == "udp") {
    return PortalNodeTier::kUdpBoost;
  }
  if (lower == "cdn_fallback" || lower == "cdn") {
    return PortalNodeTier::kCdnFallback;
  }
  return std::nullopt;
}

std::string StripProtocolSuffix(std::string display_name) {
  for (const auto suffix : kProtocolSuffixes) {
    if (display_name.ends_with(suffix) && display_name.size() > suffix.size()) {
      display_name.resize(display_name.size() - suffix.size());
      break;
    }
  }
  return display_name;
}

}  // namespace

std::optional<PortalSubscriptionUsage> ValidatePortalSubscriptionUsage(
    std::optional<std::string_view> quota_bytes,
    std::optional<std::string_view> used_bytes,
    std::optional<std::string_view> remaining_bytes,
    std::optional<std::string_view> usage_measured_at) {
  if (!quota_bytes || !used_bytes || !remaining_bytes ||
      !IsCanonicalUnsignedDecimal(*quota_bytes) ||
      !IsCanonicalUnsignedDecimal(*used_bytes) ||
      !IsCanonicalUnsignedDecimal(*remaining_bytes)) {
    return std::nullopt;
  }

  const std::string expected_remaining =
      CompareCanonicalDecimals(*quota_bytes, *used_bytes) > 0
          ? SubtractCanonicalDecimals(*quota_bytes, *used_bytes)
          : std::string("0");
  if (*remaining_bytes != expected_remaining) {
    return std::nullopt;
  }

  std::string measured;
  if (usage_measured_at && !usage_measured_at->empty()) {
    if (usage_measured_at->size() > kMaxMeasuredAtLength ||
        !std::ranges::all_of(*usage_measured_at, [](unsigned char ch) {
          return ch >= 0x21 && ch <= 0x7E;
        })) {
      return std::nullopt;
    }
    measured.assign(*usage_measured_at);
  }

  return PortalSubscriptionUsage{
      .quota_bytes = std::string(*quota_bytes),
      .used_bytes = std::string(*used_bytes),
      .remaining_bytes = std::string(*remaining_bytes),
      .usage_measured_at = std::move(measured),
  };
}

std::optional<PortalSubscriptionUsage>
ValidatePortalSubscriptionUsageFromDirectionalCounters(
    std::optional<std::string_view> total_bytes,
    std::optional<std::string_view> up_bytes,
    std::optional<std::string_view> down_bytes,
    std::optional<std::string_view> usage_measured_at) {
  if (!total_bytes || !up_bytes || !down_bytes ||
      !IsCanonicalUnsignedDecimal(*total_bytes) ||
      CompareCanonicalDecimals(*total_bytes, kMaxUint128Decimal) > 0 ||
      !IsCanonicalUnsignedDecimal(*up_bytes) ||
      !IsCanonicalUnsignedDecimal(*down_bytes)) {
    return std::nullopt;
  }
  const auto used = AddCanonicalDecimalsUint128(*up_bytes, *down_bytes);
  if (!used) {
    return std::nullopt;
  }
  const std::string remaining =
      CompareCanonicalDecimals(*total_bytes, *used) > 0
          ? SubtractCanonicalDecimals(*total_bytes, *used)
          : std::string("0");
  return ValidatePortalSubscriptionUsage(*total_bytes, *used, remaining,
                                         usage_measured_at);
}

PortalProxyNodeValidationResult ValidatePortalProxyNodeDetailed(
    const PortalProxyNodeInput& input) {
  if (input.allow_insecure) {
    return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
  }
  if (!IsValidNodeId(input.id)) {
    return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
  }

  const std::string proto = ToLowerAscii(input.protocol);
  const std::string transport = ToLowerAscii(input.transport);
  const std::string security = ToLowerAscii(input.security);
  const std::string flow = ToLowerAscii(input.flow);

  // Clean rows for non-Xray protocols (e.g. anytls, tuic) are skipped per row
  // so portals can publish mixed multi-core catalogs without poisoning Xray.
  if (!proto.empty() && proto != "vless" && proto != "hysteria2" &&
      proto != "hysteria") {
    if (IsValidToken(proto)) {
      return {PortalProxyNodeValidationStatus::kUnsupportedProtocolSkipped,
              std::nullopt};
    }
    return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
  }

  if (!IsValidSafeDisplayName(input.name) ||
      !IsValidHostChars(input.host, /*allow_colon=*/true) ||
      !IsValidHostChars(input.server_name, /*allow_colon=*/false) ||
      input.port <= 0 || input.port > 65535) {
    return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
  }

  // Case 1: Hysteria2 (Tier 2 default: UDP / QUIC boost).
  if (proto == "hysteria2" || proto == "hysteria") {
    if ((!transport.empty() && transport != "hysteria" && transport != "udp") ||
        (!security.empty() && security != "tls") || !flow.empty() ||
        !IsValidAuthToken(input.auth) || input.up_mbps < 0 ||
        input.down_mbps < 0 || input.up_mbps > kMaxBrutalMbps ||
        input.down_mbps > kMaxBrutalMbps ||
        ((input.up_mbps == 0) != (input.down_mbps == 0))) {
      return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
    }
    const auto tier = ParseRole(input.role, PortalNodeTier::kUdpBoost);
    if (!tier) {
      return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
    }

    std::string finalmask_fragment;
    if (input.up_mbps > 0 && input.down_mbps > 0) {
      finalmask_fragment =
          ",\"finalmask\":{\"quicParams\":{\"brutalDown\":\"" +
          std::to_string(input.down_mbps) + "mbps\",\"brutalUp\":\"" +
          std::to_string(input.up_mbps) + "mbps\",\"congestion\":\"brutal\"}}";
    }

    std::string outbound_json =
        "{\"outbounds\":[{\"protocol\":\"hysteria\",\"settings\":{\"address\":\"" +
        input.host + "\",\"port\":" + std::to_string(input.port) +
        ",\"version\":2},\"streamSettings\":{"
        "\"hysteriaSettings\":{\"auth\":\"" +
        JsonEscapeAscii(input.auth) +
        "\",\"version\":2},\"network\":\"hysteria\",\"security\":\"tls\","
        "\"tlsSettings\":{\"allowInsecure\":false,\"alpn\":[\"h3\"],"
        "\"serverName\":\"" +
        input.server_name + "\",\"useSystemCA\":true}" + finalmask_fragment +
        "}}]}";

    return {PortalProxyNodeValidationStatus::kValid,
            ValidatedPortalProxyNode{
                .node_id = "@node:" + input.id,
                .display_name = StripProtocolSuffix(input.name),
                .host = input.host,
                .port = static_cast<uint16_t>(input.port),
                .outbound_json = std::move(outbound_json),
                .protocol = PortalProxyProtocol::kHysteria2,
                .tier = *tier,
            }};
  }

  // Remaining branch: proto is empty or "vless".
  if (transport == "xhttp" || transport == "splithttp") {
    // Case 2: VLESS + XHTTP + TLS (Tier 3 default: CDN fallback e.g. US-XHTTP-CF).
    const std::string fp =
        input.fingerprint.empty() ? "chrome" : ToLowerAscii(input.fingerprint);
    const std::string xhttp_mode =
        input.xhttp_mode.empty() ? "auto" : ToLowerAscii(input.xhttp_mode);
    const std::string xhttp_host =
        input.xhttp_host.empty() ? input.server_name : input.xhttp_host;
    if ((!security.empty() && security != "tls") || !flow.empty() ||
        !IsValidRfcUuid(input.uuid) || !IsValidXhttpPath(input.path) ||
        !IsValidHostChars(xhttp_host, /*allow_colon=*/false) ||
        !IsValidFingerprint(fp) || !IsValidXhttpMode(xhttp_mode)) {
      return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
    }
    const auto tier = ParseRole(input.role, PortalNodeTier::kCdnFallback);
    if (!tier) {
      return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
    }

    std::string outbound_json =
        "{\"outbounds\":[{\"protocol\":\"vless\",\"settings\":{\"vnext\":[{"
        "\"address\":\"" +
        input.host + "\",\"port\":" + std::to_string(input.port) +
        ",\"users\":[{\"encryption\":\"none\",\"id\":\"" + input.uuid +
        "\"}]}]},\"streamSettings\":{\"network\":\"xhttp\","
        "\"security\":\"tls\",\"tlsSettings\":{\"allowInsecure\":false,"
        "\"fingerprint\":\"" +
        fp + "\",\"serverName\":\"" + input.server_name +
        "\",\"useSystemCA\":true},\"xhttpSettings\":{\"host\":\"" + xhttp_host +
        "\",\"mode\":\"" + xhttp_mode + "\",\"path\":\"" + input.path +
        "\"}}}]}";

    return {PortalProxyNodeValidationStatus::kValid,
            ValidatedPortalProxyNode{
                .node_id = "@node:" + input.id,
                .display_name = StripProtocolSuffix(input.name),
                .host = input.host,
                .port = static_cast<uint16_t>(input.port),
                .outbound_json = std::move(outbound_json),
                .protocol = PortalProxyProtocol::kVlessXhttpTls,
                .tier = *tier,
            }};
  }

  if (!transport.empty() && transport != "tcp") {
    if (IsValidToken(transport)) {
      return {PortalProxyNodeValidationStatus::kUnsupportedProtocolSkipped,
              std::nullopt};
    }
    return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
  }

  // Case 3: VLESS + TCP + REALITY + Vision (Tier 1 default: daily primary).
  const std::string fp =
      input.fingerprint.empty() ? "chrome" : ToLowerAscii(input.fingerprint);
  if ((!security.empty() && security != "reality") ||
      (!flow.empty() && flow != "xtls-rprx-vision") ||
      !IsValidFingerprint(fp) ||
      input.public_key.size() != kRealityPublicKeyLength ||
      !std::ranges::all_of(input.public_key,
                           [](char ch) {
                             return IsAsciiAlphaNum(ch) || ch == '-' ||
                                    ch == '_';
                           }) ||
      !input.has_short_id || input.short_id.size() > kMaxShortIdLength ||
      (input.short_id.size() % 2) != 0 ||
      !std::ranges::all_of(input.short_id, IsAsciiHex) ||
      !IsValidRfcUuid(input.uuid)) {
    return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
  }
  const auto tier = ParseRole(input.role, PortalNodeTier::kPrimaryDirect);
  if (!tier) {
    return {PortalProxyNodeValidationStatus::kInvalid, std::nullopt};
  }

  // Every serialized string field (host, port, uuid, public_key, server_name,
  // short_id, fingerprint) is strictly restricted to [A-Za-z0-9._:-],
  // preventing any JSON syntax, path, or multi-outbound injection.
  std::string outbound_json =
      "{\"outbounds\":[{\"protocol\":\"vless\",\"settings\":{\"vnext\":[{"
      "\"address\":\"" +
      input.host + "\",\"port\":" + std::to_string(input.port) +
      ",\"users\":[{\"encryption\":\"none\",\"flow\":\"xtls-rprx-vision\","
      "\"id\":\"" +
      input.uuid +
      "\"}]}]},\"streamSettings\":{\"network\":\"tcp\",\"realitySettings\":{"
      "\"fingerprint\":\"" +
      fp + "\",\"publicKey\":\"" + input.public_key + "\",\"serverName\":\"" +
      input.server_name + "\",\"shortId\":\"" + input.short_id +
      "\"},\"security\":\"reality\"}}]}";

  return {PortalProxyNodeValidationStatus::kValid,
          ValidatedPortalProxyNode{
              .node_id = "@node:" + input.id,
              .display_name = StripProtocolSuffix(input.name),
              .host = input.host,
              .port = static_cast<uint16_t>(input.port),
              .outbound_json = std::move(outbound_json),
              .protocol = PortalProxyProtocol::kVlessRealityVision,
              .tier = *tier,
          }};
}

std::optional<ValidatedPortalProxyNode> ValidatePortalProxyNode(
    const PortalProxyNodeInput& input) {
  auto result = ValidatePortalProxyNodeDetailed(input);
  if (result.status != PortalProxyNodeValidationStatus::kValid) {
    return std::nullopt;
  }
  return std::move(result.node);
}

std::optional<std::vector<ValidatedPortalProxyNode>> ValidatePortalProxyCatalog(
    const std::vector<PortalProxyNodeInput>& rows) {
  std::vector<ValidatedPortalProxyNode> validated;
  validated.reserve(rows.size());
  std::set<std::string> seen_ids;
  for (const auto& row : rows) {
    auto result = ValidatePortalProxyNodeDetailed(row);
    if (result.status == PortalProxyNodeValidationStatus::kInvalid) {
      return std::nullopt;
    }
    const std::string canonical_id = "@node:" + row.id;
    if (!seen_ids.insert(canonical_id).second) {
      return std::nullopt;
    }
    if (result.status == PortalProxyNodeValidationStatus::kValid &&
        result.node.has_value()) {
      validated.push_back(std::move(*result.node));
    }
  }
  return validated;
}

}  // namespace aegis_access
