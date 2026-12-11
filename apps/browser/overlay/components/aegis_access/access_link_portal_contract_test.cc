// Copyright 2026 GCSA
#include "components/aegis_access/access_link_portal_contract.h"

#include <cstdlib>
#include <iostream>
#include <string>

namespace {

int g_failures = 0;

void Expect(bool condition, const char* message) {
  if (!condition) {
    ++g_failures;
    std::cerr << "FAIL: " << message << '\n';
  }
}

aegis_access::PortalProxyNodeInput ValidNodeSample() {
  aegis_access::PortalProxyNodeInput sample;
  sample.id = "hk01";
  sample.name = "Hong Kong 01 · VLESS + REALITY + Vision";
  sample.host = "edge-hk01.example.net";
  sample.port = 443;
  sample.server_name = "sni.example.net";
  sample.public_key = "0123456789abcdefghijklmnopqrstuvwxyzABCDE_-";
  sample.has_short_id = true;
  sample.short_id = "0a1b2c3d";
  sample.uuid = "550e8400-e29b-41d4-a716-446655440000";
  return sample;
}

void TestSubscriptionUsageValidation() {
  // Exact 64-bit / > 2^53 arithmetic.
  const auto valid = aegis_access::ValidatePortalSubscriptionUsage(
      "9007199254741037", "9007199254740997", "40", "2026-12-08T01:30:00Z");
  Expect(valid.has_value(), "valid large decimal counters must succeed");
  if (valid) {
    Expect(valid->quota_bytes == "9007199254741037", "quota preserved");
    Expect(valid->used_bytes == "9007199254740997", "used preserved");
    Expect(valid->remaining_bytes == "40", "remaining preserved");
    Expect(valid->usage_measured_at == "2026-12-08T01:30:00Z",
           "measured timestamp preserved");
  }

  // Overage clamps remaining to "0".
  const auto exhausted = aegis_access::ValidatePortalSubscriptionUsage(
      "107374182400", "107374182999", "0");
  Expect(exhausted.has_value(), "exhausted overage with remaining 0 succeeds");

  // Missing, non-canonical, or inconsistent remaining must fail closed (omitted).
  Expect(!aegis_access::ValidatePortalSubscriptionUsage(
              std::nullopt, "0", "0")
              .has_value(),
         "missing quota rejected");
  Expect(!aegis_access::ValidatePortalSubscriptionUsage(
              "100", "20", "79")
              .has_value(),
         "inconsistent remaining rejected");
  Expect(!aegis_access::ValidatePortalSubscriptionUsage(
              "0100", "20", "80")
              .has_value(),
         "leading zero rejected");
  Expect(!aegis_access::ValidatePortalSubscriptionUsage(
              "100", "-1", "101")
              .has_value(),
         "negative number rejected");
  Expect(!aegis_access::ValidatePortalSubscriptionUsage(
              "100", "20", "80", "2026-12-08\nmalicious")
              .has_value(),
         "control char in measured timestamp rejected");

  // Live portal directional counters (total_bytes, up_bytes, down_bytes).
  const auto directional =
      aegis_access::ValidatePortalSubscriptionUsageFromDirectionalCounters(
          "1073741824000", "0", "0");
  Expect(directional.has_value(), "live portal directional counters succeed");
  if (directional) {
    Expect(directional->quota_bytes == "1073741824000", "total -> quota");
    Expect(directional->used_bytes == "0", "0+0 -> used 0");
    Expect(directional->remaining_bytes == "1073741824000",
           "remaining equals total when unused");
  }
  const auto dir_used =
      aegis_access::ValidatePortalSubscriptionUsageFromDirectionalCounters(
          "1073741824000", "104857600", "209715200");
  Expect(dir_used.has_value() && dir_used->used_bytes == "314572800" &&
             dir_used->remaining_bytes == "1073427251200",
         "up+down summed and subtracted accurately");
  const auto dir_overage =
      aegis_access::ValidatePortalSubscriptionUsageFromDirectionalCounters(
          "1000", "600", "700");
  Expect(dir_overage.has_value() && dir_overage->used_bytes == "1300" &&
             dir_overage->remaining_bytes == "0",
         "directional overage clamps remaining to 0");
  Expect(!aegis_access::ValidatePortalSubscriptionUsageFromDirectionalCounters(
              "1000", "340282366920938463463374607431768211455", "1")
              .has_value(),
         "uint128 overflow in up+down rejected");
}

void TestNodeAndCatalogValidation() {
  const auto base = ValidNodeSample();
  const auto parsed = aegis_access::ValidatePortalProxyNode(base);
  Expect(parsed.has_value(), "valid node sample must parse");
  if (parsed) {
    Expect(parsed->node_id == "@node:hk01", "prefixed node_id");
    Expect(parsed->display_name == "Hong Kong 01",
           "strips VLESS + REALITY + Vision suffix");
    Expect(parsed->outbound_json.find("\"protocol\":\"vless\"") !=
               std::string::npos,
           "produces vless outbound");
    Expect(parsed->outbound_json.find("\"flow\":\"xtls-rprx-vision\"") !=
               std::string::npos,
           "produces xtls-rprx-vision flow");
    Expect(parsed->outbound_json.find("Hong Kong") == std::string::npos,
           "display name never enters Xray config JSON");
  }

  // Injection / malformed field tests.
  auto bad_host = base;
  bad_host.host = "edge.example.net\",\"inbounds\":[{}]";
  Expect(!aegis_access::ValidatePortalProxyNode(bad_host).has_value(),
         "JSON injection in host rejected");

  auto bad_id = base;
  bad_id.id = "../etc";
  Expect(!aegis_access::ValidatePortalProxyNode(bad_id).has_value(),
         "non-alphanumeric id rejected");

  auto bad_sid = base;
  bad_sid.short_id = "abc";  // odd hex length
  Expect(!aegis_access::ValidatePortalProxyNode(bad_sid).has_value(),
         "odd short_id rejected");

  auto missing_sid = base;
  missing_sid.has_short_id = false;
  Expect(!aegis_access::ValidatePortalProxyNode(missing_sid).has_value(),
         "missing short_id field rejected");

  auto second = base;
  second.id = "sg02";
  second.name = "Singapore 02";
  second.host = "2001:db8::1";
  const auto catalog =
      aegis_access::ValidatePortalProxyCatalog({base, second});
  Expect(catalog.has_value() && catalog->size() == 2,
         "ordered valid catalog succeeds");
  if (catalog) {
    Expect((*catalog)[0].node_id == "@node:hk01" &&
               (*catalog)[1].node_id == "@node:sg02",
           "preserves server order");
  }

  // Duplicate ID or one bad row must reject the entire catalog!
  Expect(!aegis_access::ValidatePortalProxyCatalog({base, base}).has_value(),
         "duplicate node id rejects entire catalog");
  Expect(!aegis_access::ValidatePortalProxyCatalog({base, bad_host}).has_value(),
         "any invalid row rejects entire catalog");
  const auto empty_catalog = aegis_access::ValidatePortalProxyCatalog({});
  Expect(empty_catalog.has_value() && empty_catalog->empty(),
         "empty catalog is valid (no active nodes)");
}

void TestMultiProtocolAndUnsupportedSkipValidation() {
  // 1. VLESS + REALITY + Vision (Tier 1 default).
  auto vless = ValidNodeSample();
  vless.id = "us-reality-01";
  vless.protocol = "vless";
  vless.transport = "tcp";
  vless.security = "reality";
  vless.flow = "xtls-rprx-vision";

  // 2. Hysteria2 (Tier 2 default UDP boost) with Brutal params.
  aegis_access::PortalProxyNodeInput hy2;
  hy2.id = "us-hy2-01";
  hy2.name = "US HY2 · Hysteria2";
  hy2.host = "hy2.example.net";
  hy2.port = 8443;
  hy2.server_name = "hy2.example.net";
  hy2.protocol = "hysteria2";
  hy2.auth = "pass-1234";
  hy2.up_mbps = 50;
  hy2.down_mbps = 200;

  // 3. VLESS + XHTTP + TLS (Tier 3 default CDN fallback, e.g. US-XHTTP-CF).
  aegis_access::PortalProxyNodeInput xhttp;
  xhttp.id = "us-xhttp-cf";
  xhttp.name = "US-XHTTP-CF · VLESS + XHTTP";
  xhttp.host = "cf.example.net";
  xhttp.port = 443;
  xhttp.server_name = "cf.example.net";
  xhttp.uuid = "550e8400-e29b-41d4-a716-446655440000";
  xhttp.protocol = "vless";
  xhttp.transport = "xhttp";
  xhttp.security = "tls";
  xhttp.path = "/xhttp-cf";
  xhttp.xhttp_mode = "auto";

  // 4. Clean rows for non-Xray protocols (anytls, tuic) must be skipped per row
  //    without rejecting valid Xray rows.
  aegis_access::PortalProxyNodeInput anytls;
  anytls.id = "us-anytls-01";
  anytls.name = "US AnyTLS";
  anytls.protocol = "anytls";

  aegis_access::PortalProxyNodeInput tuic;
  tuic.id = "us-tuic-01";
  tuic.name = "US TUIC";
  tuic.protocol = "tuic";

  const auto mixed = aegis_access::ValidatePortalProxyCatalog(
      {vless, anytls, hy2, tuic, xhttp});
  Expect(mixed.has_value() && mixed->size() == 3,
         "mixed catalog skips anytls/tuic and keeps all 3 Xray protocols");
  if (mixed && mixed->size() == 3) {
    Expect((*mixed)[0].protocol ==
                   aegis_access::PortalProxyProtocol::kVlessRealityVision &&
               (*mixed)[0].tier == aegis_access::PortalNodeTier::kPrimaryDirect,
           "VLESS REALITY Vision defaults to Tier 1 primary direct");
    Expect((*mixed)[1].protocol ==
                   aegis_access::PortalProxyProtocol::kHysteria2 &&
               (*mixed)[1].tier == aegis_access::PortalNodeTier::kUdpBoost,
           "Hysteria2 defaults to Tier 2 UDP boost");
    Expect((*mixed)[1].outbound_json.find("\"protocol\":\"hysteria\"") !=
                   std::string::npos &&
               (*mixed)[1].outbound_json.find("\"allowInsecure\":false") !=
                   std::string::npos &&
               (*mixed)[1].outbound_json.find("\"brutalDown\":\"200mbps\"") !=
                   std::string::npos,
           "Hysteria2 emits valid Xray v26.11.9 JSON with strict TLS");
    Expect((*mixed)[2].protocol ==
                   aegis_access::PortalProxyProtocol::kVlessXhttpTls &&
               (*mixed)[2].tier == aegis_access::PortalNodeTier::kCdnFallback,
           "VLESS XHTTP TLS defaults to Tier 3 CDN fallback");
    Expect((*mixed)[2].outbound_json.find("\"network\":\"xhttp\"") !=
                   std::string::npos &&
               (*mixed)[2].outbound_json.find("\"path\":\"/xhttp-cf\"") !=
                   std::string::npos &&
               (*mixed)[2].outbound_json.find("\"allowInsecure\":false") !=
                   std::string::npos,
           "VLESS XHTTP emits valid Xray v26.11.9 JSON with strict TLS");
  }

  // Security rejections: allow_insecure, path traversal, bad protocol token,
  // and malformed supported rows still reject the entire catalog!
  auto insecure_hy2 = hy2;
  insecure_hy2.allow_insecure = true;
  Expect(!aegis_access::ValidatePortalProxyCatalog({vless, insecure_hy2})
              .has_value(),
         "allow_insecure=true must reject entire catalog");

  auto bad_xhttp_path = xhttp;
  bad_xhttp_path.path = "/ok/../escape";
  Expect(!aegis_access::ValidatePortalProxyCatalog({vless, bad_xhttp_path})
              .has_value(),
         "XHTTP path traversal must reject entire catalog");

  auto bad_proto_injection = anytls;
  bad_proto_injection.protocol = "anytls\",\"evil\":1";
  Expect(!aegis_access::ValidatePortalProxyCatalog({vless, bad_proto_injection})
              .has_value(),
         "malformed protocol token must reject entire catalog");

  auto duplicate_skipped_id = anytls;
  duplicate_skipped_id.id = vless.id;
  Expect(!aegis_access::ValidatePortalProxyCatalog({vless, duplicate_skipped_id})
              .has_value(),
         "duplicate node id across skipped/valid rows must reject catalog");
}

}  // namespace

int main() {
  TestSubscriptionUsageValidation();
  TestNodeAndCatalogValidation();
  TestMultiProtocolAndUnsupportedSkipValidation();
  return g_failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
