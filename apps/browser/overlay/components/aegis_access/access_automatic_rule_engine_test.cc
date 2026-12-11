// Copyright 2026 GCSA
#include "components/aegis_access/access_automatic_rule_engine.h"

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <set>
#include <string>
#include <vector>

namespace {

void Require(bool condition, const char* message) {
  if (!condition) {
    std::cerr << "FAIL: " << message << "\n";
    std::exit(1);
  }
}

void TestNetworkRegionApiContract() {
  using aegis_access::NetworkRegion;
  using aegis_access::NetworkRegionEndpointHost;
  using aegis_access::ParseNetworkRegionApiResponse;

  Require(NetworkRegionEndpointHost(/*is_dev_or_alpha=*/true) ==
              "ip.erjinyi.com",
          "DEV/Alpha must query ip.erjinyi.com");
  Require(NetworkRegionEndpointHost(/*is_dev_or_alpha=*/false) == "ip.gcsa.com",
          "Beta must query ip.gcsa.com");

  const auto cn = ParseNetworkRegionApiResponse(
      R"({"code":0,"data":{"ok":true,"location":{"country_code":"CN","normalized_country_code":"CN"},"geo_consistency":{"location_country":"CN"}}})");
  Require(cn.ok && cn.region == NetworkRegion::kMainlandChina &&
              cn.country_code == "CN",
          "Mainland China response must resolve to kMainlandChina");

  const auto sg = ParseNetworkRegionApiResponse(
      R"({"code":0,"data":{"ok":true,"location":{"country_code":"SG","normalized_country_code":"SG"}}})");
  Require(sg.ok && sg.region == NetworkRegion::kOutsideMainlandChina &&
              sg.country_code == "SG",
          "Singapore response must resolve to kOutsideMainlandChina");

  // Consistency mismatch fails closed to unknown.
  const auto mismatch = ParseNetworkRegionApiResponse(
      R"({"code":0,"data":{"ok":true,"location":{"normalized_country_code":"CN"},"geo_consistency":{"location_country":"HK"}}})");
  Require(!mismatch.ok && mismatch.region == NetworkRegion::kUnknown,
          "Mismatched normalized vs geo_consistency must fail closed");

  // Unnormalized raw CN without normalized/consistency fails closed (iOS parity).
  const auto unnormalized_cn = ParseNetworkRegionApiResponse(
      R"({"code":0,"data":{"ok":true,"location":{"country_code":"CN"}}})");
  Require(!unnormalized_cn.ok,
          "Raw CN without normalized or consistency field must fail closed");
}

void TestBundledGeoSiteAndCrossRegionRouting() {
  using aegis_access::AutomaticHostRouteDecision;
  using aegis_access::BundledCommunityGeoSiteSnapshot;
  using aegis_access::EvaluateAutomaticHostRoute;
  using aegis_access::MergeAutomaticRuleSources;
  using aegis_access::NetworkRegion;

  const auto& bundled = BundledCommunityGeoSiteSnapshot();
  Require(bundled.tag == "20261128011702", "bundled GeoSite tag must match");
  Require(bundled.mainland_to_overseas.proxy_domains.size() > 4000,
          "bundled overseas domains must contain GFWLIST-CN inventory");
  Require(bundled.overseas_to_mainland.proxy_domains.size() == 22,
          "bundled Mainland China domains must contain DOUBAN + MEITUAN");

  // In Mainland China: cross-region overseas hits accelerate, same-region
  // Mainland China sites and GFWLIST-CN-EXCLUDE stay direct.
  const auto in_cn = MergeAutomaticRuleSources(
      NetworkRegion::kMainlandChina, /*community_enabled=*/true, bundled,
      /*gcsa_enabled=*/false, /*signed_in=*/false, nullptr, {},
      "link.gcsa.com");
  Require(!in_cn.link_v1_serialized_rule.empty(),
          "Mainland China automatic rule snapshot must serialize");
  Require(EvaluateAutomaticHostRoute("zh.wikipedia.org", "link.gcsa.com", {},
                                     in_cn) ==
              AutomaticHostRouteDecision::kProxyRule,
          "Wikipedia must accelerate in Mainland China");
  Require(EvaluateAutomaticHostRoute("douban.com", "link.gcsa.com", {},
                                     in_cn) ==
              AutomaticHostRouteDecision::kDirectUnmatched,
          "Douban must stay direct in Mainland China");
  Require(EvaluateAutomaticHostRoute("cdn.ampproject.org", "link.gcsa.com", {},
                                     in_cn) ==
              AutomaticHostRouteDecision::kDirectRule,
          "GFWLIST-CN-EXCLUDE host must stay direct in Mainland China");

  // Outside Mainland China: cross-region Mainland China sites accelerate,
  // same-region overseas sites stay direct.
  const auto outside_cn = MergeAutomaticRuleSources(
      NetworkRegion::kOutsideMainlandChina, /*community_enabled=*/true, bundled,
      /*gcsa_enabled=*/false, /*signed_in=*/false, nullptr, {},
      "link.gcsa.com");
  Require(EvaluateAutomaticHostRoute("www.douban.com", "link.gcsa.com", {},
                                     outside_cn) ==
              AutomaticHostRouteDecision::kProxyRule,
          "Douban must accelerate outside Mainland China");
  Require(EvaluateAutomaticHostRoute("meituan.com", "link.gcsa.com", {},
                                     outside_cn) ==
              AutomaticHostRouteDecision::kProxyRule,
          "Meituan must accelerate outside Mainland China");
  Require(EvaluateAutomaticHostRoute("zh.wikipedia.org", "link.gcsa.com", {},
                                     outside_cn) ==
              AutomaticHostRouteDecision::kDirectUnmatched,
          "Wikipedia must stay direct outside Mainland China");
}

void TestDualSourcePrecedenceAndGcsaDigestAndSignOutGate() {
  using aegis_access::AutomaticHostRouteDecision;
  using aegis_access::BundledCommunityGeoSiteSnapshot;
  using aegis_access::EvaluateAutomaticHostRoute;
  using aegis_access::MergeAutomaticRuleSources;
  using aegis_access::NetworkRegion;
  using aegis_access::ParseAndVerifyGcsaPortalRules;

  // Precomputed SHA-256 of:
  // "+gcsa-only.org\n-wikipedia.org\n=exact.gcsa.net\n!api.gcsa-only.org\n"
  const std::string body =
      "+gcsa-only.org\n-wikipedia.org\n=exact.gcsa.net\n!api.gcsa-only.org\n";
  const std::string digest =
      "93cffbfff3bbfea212682e2193928e04b8909130a15d8f34e4fa421f01ef24d7";

  // Tampered digest must reject whole batch.
  Require(!ParseAndVerifyGcsaPortalRules(
               "v1-0000000000000000000000000000000000000000000000000000000000000000",
               body, digest)
               .has_value(),
          "mismatched v1-<sha256> header must reject GCSA rules");

  const auto gcsa = ParseAndVerifyGcsaPortalRules(
      "v1-" + digest, body, digest, "2026-12-08T00:00:00Z");
  Require(gcsa.has_value() && gcsa->rules.TotalEntryCount() == 4,
          "valid GCSA rule batch must parse all 4 entries");

  // Precedence while signed in:
  // 1) Portal & region probe endpoints always direct
  // 2) Per-site "使用原有连接" overrides GCSA/Community PROXY
  // 3) GCSA DIRECT (-wikipedia.org, !api.gcsa-only.org) overrides Community/GCSA PROXY
  // 4) GCSA PROXY (+gcsa-only.org, =exact.gcsa.net) merges with Community PROXY
  const std::set<std::string> orig_sites = {"orig.gcsa-only.org"};
  const auto merged = MergeAutomaticRuleSources(
      NetworkRegion::kMainlandChina, /*community_enabled=*/true,
      BundledCommunityGeoSiteSnapshot(), /*gcsa_enabled=*/true,
      /*signed_in=*/true, &*gcsa, orig_sites, "link.gcsa.com");

  Require(EvaluateAutomaticHostRoute("auth.link.gcsa.com", "link.gcsa.com",
                                     orig_sites, merged) ==
              AutomaticHostRouteDecision::kDirectMandatoryBypass,
          "portal subdomain must always bypass automatic proxy");
  Require(EvaluateAutomaticHostRoute("ip.gcsa.com", "link.gcsa.com",
                                     orig_sites, merged) ==
              AutomaticHostRouteDecision::kDirectMandatoryBypass,
          "region detection host must always bypass automatic proxy");
  Require(EvaluateAutomaticHostRoute("orig.gcsa-only.org", "link.gcsa.com",
                                     orig_sites, merged) ==
              AutomaticHostRouteDecision::kDirectPerSiteOriginal,
          "per-site original connection must override GCSA proxy");
  Require(EvaluateAutomaticHostRoute("zh.wikipedia.org", "link.gcsa.com",
                                     orig_sites, merged) ==
              AutomaticHostRouteDecision::kDirectRule,
          "GCSA DIRECT rule must override Community PROXY rule");
  Require(EvaluateAutomaticHostRoute("api.gcsa-only.org", "link.gcsa.com",
                                     orig_sites, merged) ==
              AutomaticHostRouteDecision::kDirectRule,
          "exact DIRECT rule must override suffix PROXY rule");
  Require(EvaluateAutomaticHostRoute("app.gcsa-only.org", "link.gcsa.com",
                                     orig_sites, merged) ==
              AutomaticHostRouteDecision::kProxyRule,
          "GCSA suffix PROXY rule must accelerate matching subdomain");

  // Signed-out gate: GCSA rules must be excluded immediately when signed_in=false!
  const auto signed_out_merged = MergeAutomaticRuleSources(
      NetworkRegion::kMainlandChina, /*community_enabled=*/true,
      BundledCommunityGeoSiteSnapshot(), /*gcsa_enabled=*/true,
      /*signed_in=*/false, &*gcsa, {}, "link.gcsa.com");
  Require(signed_out_merged.active_gcsa_entries == 0,
          "signed-out profile must ignore GCSA rules");
  Require(EvaluateAutomaticHostRoute("app.gcsa-only.org", "link.gcsa.com", {},
                                     signed_out_merged) ==
              AutomaticHostRouteDecision::kDirectUnmatched,
          "GCSA-only domain must not match after sign-out");
}

void AppendVarint(std::vector<uint8_t>* out, uint64_t val) {
  while (val >= 0x80) {
    out->push_back(static_cast<uint8_t>((val & 0x7f) | 0x80));
    val >>= 7;
  }
  out->push_back(static_cast<uint8_t>(val));
}

void AppendLengthDelimited(std::vector<uint8_t>* out,
                           uint64_t field_no,
                           const std::vector<uint8_t>& payload) {
  AppendVarint(out, (field_no << 3) | 2);
  AppendVarint(out, payload.size());
  out->insert(out->end(), payload.begin(), payload.end());
}

std::vector<uint8_t> EncodeGeoRule(uint64_t kind, std::string_view host) {
  std::vector<uint8_t> msg;
  AppendVarint(&msg, (1 << 3) | 0);
  AppendVarint(&msg, kind);
  std::vector<uint8_t> str_bytes(host.begin(), host.end());
  AppendLengthDelimited(&msg, 2, str_bytes);
  return msg;
}

std::vector<uint8_t> EncodeGeoGroup(
    std::string_view name,
    const std::vector<std::pair<uint64_t, std::string_view>>& rules) {
  std::vector<uint8_t> group;
  std::vector<uint8_t> name_bytes(name.begin(), name.end());
  AppendLengthDelimited(&group, 1, name_bytes);
  for (const auto& [kind, host] : rules) {
    AppendLengthDelimited(&group, 2, EncodeGeoRule(kind, host));
  }
  return group;
}

void TestGeoSiteProtobufWireDecoderAndMonotonicReleaseGuard() {
  using aegis_access::DecodeOfficialGeoSiteDatabase;
  using aegis_access::IsValidGeoSiteReleaseSuccessor;
  using aegis_access::ValidateGeoSiteChecksumFile;

  const std::string sha =
      "ff32ecaf4a8c1d010fe89e1228fdd77f5f4d8e540ee0160b853cb13d6c2423a2";
  Require(ValidateGeoSiteChecksumFile(sha + "  geosite.dat\n", sha),
          "valid geosite.dat.sha256sum must pass");
  Require(!ValidateGeoSiteChecksumFile(sha + "  wrong.dat\n", sha),
          "wrong filename in sha256sum must fail");
  Require(IsValidGeoSiteReleaseSuccessor("20261201010101", "20261128011702"),
          "newer GeoSite release tag must succeed");
  Require(!IsValidGeoSiteReleaseSuccessor("20261120000000", "20261128011702"),
          "older GeoSite release tag rollback must fail");

  std::vector<uint8_t> db;
  AppendLengthDelimited(
      &db, 1,
      EncodeGeoGroup("GFWLIST-CN",
                     {{2, "wikipedia.org"}, {3, "api.openai.com"}}));
  AppendLengthDelimited(
      &db, 1, EncodeGeoGroup("GFWLIST-CN-EXCLUDE", {{2, "cdn.ampproject.org"}}));
  AppendLengthDelimited(&db, 1,
                        EncodeGeoGroup("DOUBAN", {{2, "douban.com"}}));

  const auto decoded = DecodeOfficialGeoSiteDatabase(
      db, "20261201010101", "2026-12-01T01:02:00Z", sha);
  Require(decoded.has_value(), "synthetic geosite.dat protobuf must decode");
  Require(decoded->mainland_to_overseas.proxy_domains.size() == 1 &&
              decoded->mainland_to_overseas.proxy_domains[0] == "wikipedia.org",
          "decoded GFWLIST-CN domain must match");
  Require(decoded->mainland_to_overseas.exact_proxy_hosts.size() == 1 &&
              decoded->mainland_to_overseas.exact_proxy_hosts[0] ==
                  "api.openai.com",
          "decoded GFWLIST-CN full host must match");
  Require(decoded->mainland_to_overseas.direct_domains.size() == 1 &&
              decoded->mainland_to_overseas.direct_domains[0] ==
                  "cdn.ampproject.org",
          "decoded GFWLIST-CN-EXCLUDE domain must match");
  Require(decoded->overseas_to_mainland.proxy_domains.size() == 1 &&
              decoded->overseas_to_mainland.proxy_domains[0] == "douban.com",
          "decoded DOUBAN domain must match");
  Require(decoded->mainland_category_domains
                  .at(aegis_access::MainlandCategory::kDouban)
                  .size() == 1,
          "decoded DOUBAN category projection must match");
}

void TestMainlandCategoryExactHostsAndPersistedMembership() {
  using aegis_access::AutomaticDevAlphaRuleExtensions;
  using aegis_access::AutomaticHostRouteDecision;
  using aegis_access::CommunityGeoSiteSnapshot;
  using aegis_access::CommunityRuleScope;
  using aegis_access::DecodeOfficialGeoSiteDatabase;
  using aegis_access::EvaluateAutomaticHostRoute;
  using aegis_access::MainlandCategory;
  using aegis_access::MergeAutomaticRuleSources;
  using aegis_access::NetworkRegion;
  using aegis_access::PopulateDefaultCategoryProjections;
  using aegis_access::RestoreCategoryMembership;
  using aegis_access::SerializeCategoryMembership;

  const std::string sha =
      "ff32ecaf4a8c1d010fe89e1228fdd77f5f4d8e540ee0160b853cb13d6c2423a2";
  std::vector<uint8_t> db;
  AppendLengthDelimited(&db, 1,
                        EncodeGeoGroup("GFWLIST-CN", {{2, "wikipedia.org"}}));
  AppendLengthDelimited(
      &db, 1, EncodeGeoGroup("GFWLIST-CN-EXCLUDE", {{2, "cdn.ampproject.org"}}));
  AppendLengthDelimited(
      &db, 1,
      EncodeGeoGroup("DOUBAN", {{2, "douban.com"},
                                {2, "new-douban.org"},
                                {3, "exact-douban.org"}}));
  AppendLengthDelimited(&db, 1,
                        EncodeGeoGroup("MEITUAN", {{2, "meituan.com"}}));
  const auto decoded = DecodeOfficialGeoSiteDatabase(
      db, "20261201010101", "2026-12-01T01:02:00Z", sha);
  Require(decoded.has_value(), "synthetic DOUBAN/MEITUAN database must decode");
  const auto& douban_exact =
      decoded->mainland_category_exact_hosts.at(MainlandCategory::kDouban);
  const auto& douban_suffix =
      decoded->mainland_category_domains.at(MainlandCategory::kDouban);
  Require(douban_exact.size() == 1 && douban_exact[0] == "exact-douban.org",
          "kind-3 DOUBAN row must stay an exact category host");
  Require(std::find(douban_suffix.begin(), douban_suffix.end(),
                    "exact-douban.org") == douban_suffix.end(),
          "kind-3 DOUBAN row must not be widened into a suffix domain");

  // Category scope must not proxy subdomains that whole-set leaves direct.
  AutomaticDevAlphaRuleExtensions whole_ext;
  whole_ext.admitted = true;
  AutomaticDevAlphaRuleExtensions douban_ext = whole_ext;
  douban_ext.community_scope = CommunityRuleScope::kCategories;
  douban_ext.mainland_categories = {MainlandCategory::kDouban};
  for (const auto* ext : {&whole_ext, &douban_ext}) {
    const auto merged = MergeAutomaticRuleSources(
        NetworkRegion::kOutsideMainlandChina, /*community_enabled=*/true,
        *decoded, /*gcsa_enabled=*/false, /*signed_in=*/false, nullptr, {},
        "link.gcsa.com", {}, *ext);
    Require(EvaluateAutomaticHostRoute("exact-douban.org", "link.gcsa.com", {},
                                       merged) ==
                AutomaticHostRouteDecision::kProxyRule,
            "exact DOUBAN host must accelerate in whole-set and category scope");
    Require(EvaluateAutomaticHostRoute("sub.exact-douban.org", "link.gcsa.com",
                                       {}, merged) ==
                AutomaticHostRouteDecision::kDirectUnmatched,
            "subdomain of an exact DOUBAN host must stay direct in every scope");
  }

  // Persisted membership survives restart without re-guessing categories.
  const std::vector<std::string> membership =
      SerializeCategoryMembership(*decoded);
  CommunityGeoSiteSnapshot restored = *decoded;
  restored.overseas_category_hosts.clear();
  restored.mainland_category_domains.clear();
  restored.mainland_category_exact_hosts.clear();
  Require(RestoreCategoryMembership(membership, &restored),
          "serialized category membership must restore");
  Require(restored.mainland_category_domains ==
                  decoded->mainland_category_domains &&
              restored.mainland_category_exact_hosts ==
                  decoded->mainland_category_exact_hosts &&
              restored.overseas_category_hosts ==
                  decoded->overseas_category_hosts,
          "restored category membership must equal decoded membership");

  // Legacy inference (no persisted membership) would misfile the new DOUBAN
  // domain as MEITUAN; persisted membership must not.
  CommunityGeoSiteSnapshot legacy = restored;
  legacy.overseas_category_hosts.clear();
  legacy.mainland_category_domains.clear();
  legacy.mainland_category_exact_hosts.clear();
  PopulateDefaultCategoryProjections(&legacy);
  const auto& legacy_meituan =
      legacy.mainland_category_domains.at(MainlandCategory::kMeituan);
  Require(std::find(legacy_meituan.begin(), legacy_meituan.end(),
                    "new-douban.org") != legacy_meituan.end(),
          "legacy inference is limited to the built-in DOUBAN domains");
  const auto& restored_douban =
      restored.mainland_category_domains.at(MainlandCategory::kDouban);
  Require(std::find(restored_douban.begin(), restored_douban.end(),
                    "new-douban.org") != restored_douban.end(),
          "persisted membership must keep new-douban.org in DOUBAN");

  // Tampered or mismatched entries reject the whole restore untouched.
  CommunityGeoSiteSnapshot tampered = restored;
  for (const std::string& bad :
       {std::string("cn:DOUBAN:suffix:evil-widen.org"),
        std::string("cn:DOUBAN:suffix:exact-douban.org"),
        std::string("cn:UNKNOWN:suffix:douban.com"),
        std::string("ov:AI:suffix:wikipedia.org"), std::string("malformed")}) {
    std::vector<std::string> entries = membership;
    entries.push_back(bad);
    Require(!RestoreCategoryMembership(entries, &tampered),
            "tampered category membership entry must reject restore");
    Require(tampered.mainland_category_domains ==
                restored.mainland_category_domains,
            "rejected restore must leave category maps untouched");
  }
  Require(!RestoreCategoryMembership({}, &tampered),
          "empty membership must fall back to legacy inference");
}

void TestDevAlphaCategoriesCustomImportAndBetaFailClosedGate() {
  using aegis_access::AllMainlandCategories;
  using aegis_access::AllOverseasCategories;
  using aegis_access::AutomaticDevAlphaRuleExtensions;
  using aegis_access::AutomaticHostRouteDecision;
  using aegis_access::BundledCommunityGeoSiteSnapshot;
  using aegis_access::CommunityRuleScope;
  using aegis_access::CustomRulesParseError;
  using aegis_access::EvaluateAutomaticHostRoute;
  using aegis_access::MainlandCategory;
  using aegis_access::MergeAutomaticRuleSources;
  using aegis_access::NetworkRegion;
  using aegis_access::OverseasCategory;
  using aegis_access::ParseAndVerifyGcsaPortalRules;
  using aegis_access::ParseCustomLocalRules;

  const auto& bundled = BundledCommunityGeoSiteSnapshot();
  Require(bundled.overseas_category_hosts.size() ==
              AllOverseasCategories().size(),
          "all 8 overseas categories must be populated in bundled snapshot");
  Require(bundled.mainland_category_domains.size() ==
              AllMainlandCategories().size(),
          "both DOUBAN and MEITUAN Mainland categories must be populated");

  // 1) Custom local .txt parser: comments/CRLF/uppercase allowed, malformed or
  //    >2048 rows reject ENTIRE batch with exact 1-based line number.
  const auto bad_line = ParseCustomLocalRules(
      "# local comment\r\n+custom-ok.org\r\ninvalid-without-prefix.com\r\n");
  Require(!bad_line.ok &&
              bad_line.error == CustomRulesParseError::kInvalidSyntaxOrDomain &&
              bad_line.error_line == 3,
          "any malformed row must reject whole custom import batch at line 3");

  const auto dup_line =
      ParseCustomLocalRules("+dup.example.org\n+DUP.example.org\n");
  Require(!dup_line.ok &&
              dup_line.error == CustomRulesParseError::kDuplicateEntry &&
              dup_line.error_line == 2,
          "duplicate custom rule entry must reject whole batch");

  std::string overflow_txt;
  for (size_t i = 0; i < 2049; ++i) {
    overflow_txt += "+host-" + std::to_string(i) + ".custom-limit.org\n";
  }
  const auto too_many = ParseCustomLocalRules(overflow_txt);
  Require(!too_many.ok &&
              too_many.error == CustomRulesParseError::kTooManyEntries &&
              too_many.error_line == 2049,
          ">2048 custom rules must reject whole batch");

  const auto valid_custom = ParseCustomLocalRules(
      "# DEV/Alpha custom local rules\n"
      "+wikipedia.org\n"
      "=dl.google.com\n"
      "-github.com\n"
      "!raw.githubusercontent.com\n",
      {}, "/Users/alice/Desktop/my-rules.txt", "2026-12-08T03:00:00Z");
  Require(valid_custom.ok && valid_custom.snapshot.file_name == "my-rules.txt" &&
              valid_custom.snapshot.rules.TotalEntryCount() == 4,
          "valid custom rules must parse and strip local directory path");

  // GCSA rules have -wikipedia.org (Layer 8 DIRECT) and +gcsa-net.org (Layer 9 PROXY).
  const std::string gcsa_body = "+gcsa-net.org\n-wikipedia.org\n";
  const std::string gcsa_sha =
      "4ee74713ca3bf4a8d28ca8b45463ca4c05c4fc5c4ca7c4f24b7561ee73307c33";
  // Compute or use custom validator-independent GCSA fixture from previous test:
  const std::string gcsa_fixture_body =
      "+gcsa-only.org\n-wikipedia.org\n=exact.gcsa.net\n!api.gcsa-only.org\n";
  const std::string gcsa_fixture_sha =
      "93cffbfff3bbfea212682e2193928e04b8909130a15d8f34e4fa421f01ef24d7";
  (void)gcsa_body;
  (void)gcsa_sha;
  const auto gcsa = ParseAndVerifyGcsaPortalRules(
      "v1-" + gcsa_fixture_sha, gcsa_fixture_body, gcsa_fixture_sha);
  Require(gcsa.has_value(), "GCSA fixture must parse");

  // 2) On DEV/Alpha (admitted = true):
  //    - Community narrowed to AI + DEV categories only (so ChatGPT & GitHub
  //      are in Community category scope, whereas NYTimes / YouTube are NOT)
  //    - Layer 7 Custom DIRECT (-github.com) overrides Community DEV PROXY
  //    - Layer 7 Custom PROXY (+wikipedia.org, =dl.google.com) overrides Layer 8
  //      GCSA DIRECT (-wikipedia.org) and Community GFWLIST-CN-EXCLUDE
  //      (-dl.google.com)!
  //    - Layer 3 Per-site "使用原有连接" (en.wikipedia.org) overrides Layer 7
  //      Custom PROXY (+wikipedia.org)!
  AutomaticDevAlphaRuleExtensions dev_alpha_ext;
  dev_alpha_ext.admitted = true;
  dev_alpha_ext.community_scope = CommunityRuleScope::kCategories;
  dev_alpha_ext.overseas_categories = {OverseasCategory::kAi,
                                       OverseasCategory::kDevelopment};
  dev_alpha_ext.mainland_categories = {MainlandCategory::kDouban};
  dev_alpha_ext.custom_rules_enabled = true;
  dev_alpha_ext.custom_snapshot = &valid_custom.snapshot;

  const std::set<std::string> orig_sites = {"en.wikipedia.org"};
  const auto dev_cn = MergeAutomaticRuleSources(
      NetworkRegion::kMainlandChina, /*community_enabled=*/true, bundled,
      /*gcsa_enabled=*/true, /*signed_in=*/true, &*gcsa, orig_sites,
      "link.gcsa.com", {}, dev_alpha_ext);
  Require(dev_cn.link_v1_serialized_rules.size() == 2,
          "DEV/Alpha with base + custom proxy rules must emit 2 link-v1 tiers");
  // Selected category AI (chatgpt.com) accelerates; unselected NEWS (www.nytimes.com)
  // and whole-set non-projected domain (bbc.co.uk) stay direct!
  Require(EvaluateAutomaticHostRoute("chatgpt.com", "link.gcsa.com", orig_sites,
                                     dev_cn) ==
              AutomaticHostRouteDecision::kProxyRule,
          "selected AI category host chatgpt.com must accelerate");
  Require(EvaluateAutomaticHostRoute("www.nytimes.com", "link.gcsa.com",
                                     orig_sites, dev_cn) ==
              AutomaticHostRouteDecision::kDirectUnmatched,
          "unselected NEWS category host www.nytimes.com must stay direct");
  Require(EvaluateAutomaticHostRoute("bbc.co.uk", "link.gcsa.com", orig_sites,
                                     dev_cn) ==
              AutomaticHostRouteDecision::kDirectUnmatched,
          "non-projected whole-set domain must stay direct in category scope");
  // Layer 7 Custom DIRECT (-github.com) overrides selected DEV category!
  Require(EvaluateAutomaticHostRoute("github.com", "link.gcsa.com", orig_sites,
                                     dev_cn) ==
              AutomaticHostRouteDecision::kDirectRule,
          "Layer 7 custom DIRECT (-github.com) must override Community DEV");
  // Layer 7 Custom PROXY (+wikipedia.org, =dl.google.com) overrides Layer 8
  // GCSA DIRECT (-wikipedia.org) and Community DIRECT (-dl.google.com)!
  Require(EvaluateAutomaticHostRoute("zh.wikipedia.org", "link.gcsa.com",
                                     orig_sites, dev_cn) ==
              AutomaticHostRouteDecision::kProxyRule,
          "Layer 7 custom PROXY (+wikipedia.org) must override GCSA DIRECT");
  Require(EvaluateAutomaticHostRoute("dl.google.com", "link.gcsa.com",
                                     orig_sites, dev_cn) ==
              AutomaticHostRouteDecision::kProxyRule,
          "Layer 7 custom exact PROXY (=dl.google.com) must override Community exclusion");
  // Layer 3 Per-site "使用原有连接" overrides Layer 7 Custom PROXY!
  Require(EvaluateAutomaticHostRoute("en.wikipedia.org", "link.gcsa.com",
                                     orig_sites, dev_cn) ==
              AutomaticHostRouteDecision::kDirectPerSiteOriginal,
          "Layer 3 per-site original must override Layer 7 custom PROXY");

  // Outside Mainland China with Mainland category = DOUBAN only:
  // douban.com accelerates, meituan.com stays direct.
  const auto dev_non_cn = MergeAutomaticRuleSources(
      NetworkRegion::kOutsideMainlandChina, /*community_enabled=*/true, bundled,
      /*gcsa_enabled=*/false, /*signed_in=*/false, nullptr, {}, "link.gcsa.com",
      {}, dev_alpha_ext);
  Require(EvaluateAutomaticHostRoute("www.douban.com", "link.gcsa.com", {},
                                     dev_non_cn) ==
              AutomaticHostRouteDecision::kProxyRule,
          "selected DOUBAN Mainland category must accelerate outside CN");
  Require(EvaluateAutomaticHostRoute("meituan.com", "link.gcsa.com", {},
                                     dev_non_cn) ==
              AutomaticHostRouteDecision::kDirectUnmatched,
          "unselected MEITUAN Mainland category must stay direct outside CN");

  // 3) On Beta/Release (admitted = false): stored category scope and custom
  //    imported rules MUST be completely ignored!
  AutomaticDevAlphaRuleExtensions beta_ext = dev_alpha_ext;
  beta_ext.admitted = false;
  const auto beta_cn = MergeAutomaticRuleSources(
      NetworkRegion::kMainlandChina, /*community_enabled=*/true, bundled,
      /*gcsa_enabled=*/true, /*signed_in=*/true, &*gcsa, {}, "link.gcsa.com",
      {}, beta_ext);
  Require(beta_cn.active_custom_entries == 0 &&
              beta_cn.link_v1_serialized_rules.size() == 1,
          "Beta must ignore custom rules and emit single whole-set tier");
  Require(EvaluateAutomaticHostRoute("www.nytimes.com", "link.gcsa.com", {},
                                     beta_cn) ==
              AutomaticHostRouteDecision::kProxyRule,
          "Beta must ignore category narrowing and use whole-set Community");
  Require(EvaluateAutomaticHostRoute("zh.wikipedia.org", "link.gcsa.com", {},
                                     beta_cn) ==
              AutomaticHostRouteDecision::kDirectRule,
          "Beta must ignore custom +wikipedia.org so GCSA -wikipedia.org wins");

  // 4) Exercise ScopedEntryCountForRegion (all 3 regions + exact-host branch)
  //    and enum/error helper round-trips so standalone LCOV stays consistent.
  Require(bundled.EntryCountForRegion(NetworkRegion::kMainlandChina) > 0 &&
              bundled.EntryCountForRegion(
                  NetworkRegion::kOutsideMainlandChina) > 0 &&
              bundled.EntryCountForRegion(NetworkRegion::kUnknown) ==
                  bundled.TotalAdmittedEntryCount(),
          "region entry counts must reflect admitted sets");
  Require(bundled.ScopedEntryCountForRegion(
              NetworkRegion::kMainlandChina, CommunityRuleScope::kAll,
              dev_alpha_ext.overseas_categories,
              dev_alpha_ext.mainland_categories) ==
              bundled.EntryCountForRegion(NetworkRegion::kMainlandChina),
          "kAll scope must match whole-set region entry count");

  aegis_access::CommunityGeoSiteSnapshot scoped_snapshot = bundled;
  scoped_snapshot.mainland_category_exact_hosts[MainlandCategory::kDouban]
      .push_back("exact-douban.org");
  const size_t scoped_cn = scoped_snapshot.ScopedEntryCountForRegion(
      NetworkRegion::kMainlandChina, CommunityRuleScope::kCategories,
      dev_alpha_ext.overseas_categories, dev_alpha_ext.mainland_categories);
  const size_t scoped_non_cn = scoped_snapshot.ScopedEntryCountForRegion(
      NetworkRegion::kOutsideMainlandChina, CommunityRuleScope::kCategories,
      dev_alpha_ext.overseas_categories, dev_alpha_ext.mainland_categories);
  const size_t scoped_unknown = scoped_snapshot.ScopedEntryCountForRegion(
      NetworkRegion::kUnknown, CommunityRuleScope::kCategories,
      dev_alpha_ext.overseas_categories, dev_alpha_ext.mainland_categories);
  Require(scoped_cn > 0 && scoped_non_cn > 0 &&
              scoped_unknown == scoped_cn + scoped_non_cn,
          "scoped counts must cover overseas/mainland/unknown and exact hosts");

  using aegis_access::CommunityRuleScopeToString;
  using aegis_access::CustomRulesParseErrorToString;
  using aegis_access::NetworkRegionSource;
  using aegis_access::NetworkRegionSourceToString;
  using aegis_access::NetworkRegionToString;
  using aegis_access::OverseasCategoryToString;
  using aegis_access::ParseCommunityRuleScope;
  using aegis_access::ParseNetworkRegion;
  using aegis_access::ParseNetworkRegionSource;
  Require(ParseNetworkRegionSource(NetworkRegionSourceToString(
              NetworkRegionSource::kFollowCurrentNetwork)) ==
              NetworkRegionSource::kFollowCurrentNetwork &&
          ParseNetworkRegionSource(
              NetworkRegionSourceToString(NetworkRegionSource::kManual)) ==
              NetworkRegionSource::kManual &&
          !ParseNetworkRegionSource("bad").has_value(),
          "network region source enum round-trip");
  Require(ParseNetworkRegion(
              NetworkRegionToString(NetworkRegion::kMainlandChina)) ==
              NetworkRegion::kMainlandChina &&
          ParseNetworkRegion(
              NetworkRegionToString(NetworkRegion::kOutsideMainlandChina)) ==
              NetworkRegion::kOutsideMainlandChina &&
          ParseNetworkRegion(NetworkRegionToString(NetworkRegion::kUnknown)) ==
              NetworkRegion::kUnknown &&
          !ParseNetworkRegion("bad").has_value(),
          "network region enum round-trip");
  Require(ParseCommunityRuleScope(
              CommunityRuleScopeToString(CommunityRuleScope::kAll)) ==
              CommunityRuleScope::kAll &&
          ParseCommunityRuleScope(
              CommunityRuleScopeToString(CommunityRuleScope::kCategories)) ==
              CommunityRuleScope::kCategories &&
          !ParseCommunityRuleScope("bad").has_value(),
          "community rule scope enum round-trip");
  Require(!OverseasCategoryToString(OverseasCategory::kAi).empty() &&
              CustomRulesParseErrorToString(
                  CustomRulesParseError::kInvalidSyntaxOrDomain) ==
                  "invalid_syntax_or_domain",
          "category and custom rule error string conversions");
}

}  // namespace

int main() {
  TestNetworkRegionApiContract();
  TestBundledGeoSiteAndCrossRegionRouting();
  TestDualSourcePrecedenceAndGcsaDigestAndSignOutGate();
  TestGeoSiteProtobufWireDecoderAndMonotonicReleaseGuard();
  TestMainlandCategoryExactHostsAndPersistedMembership();
  TestDevAlphaCategoriesCustomImportAndBetaFailClosedGate();
  std::cout << "PASS access_automatic_rule_engine_test\n";
  return 0;
}
