// Copyright 2026 GCSA
#ifndef COMPONENTS_AEGIS_ACCESS_ACCESS_LINK_PORTAL_CONTRACT_H_
#define COMPONENTS_AEGIS_ACCESS_ACCESS_LINK_PORTAL_CONTRACT_H_

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace aegis_access {

// Canonical read-only byte counters returned by /api/v1/me/subscription.
// Byte values are canonical non-negative decimal strings (may exceed 2^53)
// satisfying remaining_bytes == max(0, quota_bytes - used_bytes).
struct PortalSubscriptionUsage {
  std::string quota_bytes;
  std::string used_bytes;
  std::string remaining_bytes;
  std::string usage_measured_at;

  bool operator==(const PortalSubscriptionUsage&) const = default;
};

// Admitted outbound protocols compiled into locked Xray v26.11.9 (676eaf66).
// Unsupported protocols (e.g. anytls, tuic) are skipped per row during catalog
// validation rather than introducing non-Xray cores or poisoning valid rows.
enum class PortalProxyProtocol {
  kVlessRealityVision,  // VLESS + TCP + REALITY + xtls-rprx-vision
  kHysteria2,           // Hysteria2 + TLS (QUIC/UDP)
  kVlessXhttpTls,       // VLESS + XHTTP + TLS (e.g. CDN fallback)
};

// Hidden scheduling tier assigned to each admitted node.
enum class PortalNodeTier {
  kPrimaryDirect,  // Tier 1: daily primary direct TCP (VLESS REALITY Vision)
  kUdpBoost,       // Tier 2: HD video / peak congestion UDP trial (Hysteria2)
  kCdnFallback,    // Tier 3: CDN fallback when all direct nodes fail (XHTTP-CF)
};

enum class PortalProxyNodeValidationStatus {
  kValid,
  kUnsupportedProtocolSkipped,
  kInvalid,
};

struct PortalProxyNodeInput {
  std::string id;
  std::string name;
  std::string host;
  int port = 0;
  std::string server_name;
  std::string public_key;
  bool has_short_id = false;
  std::string short_id;
  std::string uuid;
  // Backward-compatible v2 multi-protocol & scheduling fields (all optional
  // for existing VLESS REALITY Vision v1 rows):
  std::string protocol;     // empty/"vless" | "hysteria2"/"hysteria" | skipped token
  std::string transport;    // empty/"tcp" | "hysteria"/"udp" | "xhttp"/"splithttp"
  std::string security;     // empty/"reality" | "tls"
  std::string flow;         // empty/"xtls-rprx-vision"
  std::string role;         // empty | "primary"/"direct" | "udp_boost"/"udp" | "cdn_fallback"/"cdn"
  std::string fingerprint;  // empty/"chrome" | "safari" | "firefox" | "ios" | "random"
  std::string auth;         // Hysteria2 auth / password
  std::string path;         // XHTTP path (starts with '/')
  std::string xhttp_host;   // Optional XHTTP Host header (defaults to server_name)
  std::string xhttp_mode;   // empty/"auto" | "packet-up" | "stream-up" | "stream-one"
  int up_mbps = 0;          // Optional Hysteria2 Brutal uplink Mbps (0 = BBR)
  int down_mbps = 0;        // Optional Hysteria2 Brutal downlink Mbps (0 = BBR)
  bool allow_insecure = false;  // Explicitly rejected when true
};

struct ValidatedPortalProxyNode {
  std::string node_id;        // "@node:" + id
  std::string display_name;   // display label without protocol suffix
  std::string host;
  uint16_t port = 0;
  std::string outbound_json;  // locked Xray v26.11.9 outbound JSON
  PortalProxyProtocol protocol = PortalProxyProtocol::kVlessRealityVision;
  PortalNodeTier tier = PortalNodeTier::kPrimaryDirect;

  bool operator==(const ValidatedPortalProxyNode&) const = default;
};

struct PortalProxyNodeValidationResult {
  PortalProxyNodeValidationStatus status =
      PortalProxyNodeValidationStatus::kInvalid;
  std::optional<ValidatedPortalProxyNode> node;
};

// Validates optional byte-counter fields on /api/v1/me/subscription.
// Returns std::nullopt when any required byte field is absent, malformed, or
// inconsistent with remaining == max(0, quota - used), so callers omit the
// whole usage group and render "—" without affecting plan metadata or routing.
std::optional<PortalSubscriptionUsage> ValidatePortalSubscriptionUsage(
    std::optional<std::string_view> quota_bytes,
    std::optional<std::string_view> used_bytes,
    std::optional<std::string_view> remaining_bytes,
    std::optional<std::string_view> usage_measured_at = std::nullopt);

// Validates live portal directional counters (total_bytes, up_bytes,
// down_bytes) when explicit quota_bytes/used_bytes/remaining_bytes are absent.
// Computes used = up_bytes + down_bytes and remaining = max(0, total - used)
// using exact 128-bit unsigned decimal arithmetic.
std::optional<PortalSubscriptionUsage>
ValidatePortalSubscriptionUsageFromDirectionalCounters(
    std::optional<std::string_view> total_bytes,
    std::optional<std::string_view> up_bytes,
    std::optional<std::string_view> down_bytes,
    std::optional<std::string_view> usage_measured_at = std::nullopt);

// Classifies and validates a single node row from /api/v1/me/browser-proxies
// against the strict allowlist. Returns kUnsupportedProtocolSkipped for clean
// rows advertising non-Xray protocols (e.g. anytls, tuic), kInvalid for any
// malformed or unsafe row, and kValid with canonical Xray v26.11.9 JSON.
PortalProxyNodeValidationResult ValidatePortalProxyNodeDetailed(
    const PortalProxyNodeInput& input);

// Convenience wrapper returning the validated node only when status == kValid.
std::optional<ValidatedPortalProxyNode> ValidatePortalProxyNode(
    const PortalProxyNodeInput& input);

// Validates an entire /api/v1/me/browser-proxies node catalog in server order.
// Skips clean rows whose protocol is unsupported by locked Xray v26.11.9 (such
// as anytls/tuic). Rejects the entire catalog (returns std::nullopt) if any
// row is malformed/unsafe or if duplicate node IDs appear.
std::optional<std::vector<ValidatedPortalProxyNode>> ValidatePortalProxyCatalog(
    const std::vector<PortalProxyNodeInput>& rows);

}  // namespace aegis_access

#endif  // COMPONENTS_AEGIS_ACCESS_ACCESS_LINK_PORTAL_CONTRACT_H_
