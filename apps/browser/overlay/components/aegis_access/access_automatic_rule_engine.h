// Copyright 2026 GCSA
// Pure C++20 Automatic Website Acceleration rule & network-region engine:
// - Network region environment ("auto" via ip.gcsa.com / ip.erjinyi.com, or
//   manual "cn" / "non_cn") matching iOS AccessNetworkRegionLookup 1-to-1
// - Community GeoSite source (bundled 20261128011702 snapshot + zero-dependency
//   protobuf wire decoder for signed XTLS/Xray-rules-dat updates; whole-set on
//   Beta, whole-set or per-category on DEV/Alpha matching iOS 8 overseas +
//   2 Mainland categories)
// - GCSA portal /api/v1/me/browser-rules v1-<sha256> whole-batch verifier
// - Local custom .txt rule importer (DEV/Alpha only, max 2048 entries, whole-
//   batch validation, stored locally only)
// - Tiered merger enforcing 10-layer priority:
//   Per-site original > Mandatory bypass (portal/LAN/region-probe) >
//   DEV/Alpha Custom Import (DIRECT > PROXY) >
//   Community/GCSA DIRECT > Community/GCSA PROXY > Native direct
#ifndef COMPONENTS_AEGIS_ACCESS_ACCESS_AUTOMATIC_RULE_ENGINE_H_
#define COMPONENTS_AEGIS_ACCESS_ACCESS_AUTOMATIC_RULE_ENGINE_H_

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#if __has_include("base/memory/raw_ptr_exclusion.h")
#include "base/memory/raw_ptr_exclusion.h"
#define AEGIS_ACCESS_RAW_PTR_EXCLUSION RAW_PTR_EXCLUSION
#else
#define AEGIS_ACCESS_RAW_PTR_EXCLUSION
#endif

namespace aegis_access {

inline constexpr size_t kMaxCustomImportedRuleEntries = 2048;
inline constexpr size_t kMaxCustomImportedRuleBytes = 256 * 1024;

enum class NetworkRegionSource {
  kFollowCurrentNetwork,  // "auto": ip.gcsa.com (ip.erjinyi.com on DEV/Alpha)
  kManual,                // "manual": user explicitly picked cn / non_cn
};

enum class NetworkRegion {
  kUnknown,
  kMainlandChina,         // "cn" (中国大陆 -> accelerate overseas)
  kOutsideMainlandChina,  // "non_cn" (中国大陆以外 -> accelerate Mainland China)
};

enum class CommunityRuleScope {
  kAll,         // "all" (mandatory on Beta; default on DEV/Alpha)
  kCategories,  // "categories" (DEV/Alpha only)
};

enum class OverseasCategory {
  kVideo,        // "VIDEO"
  kAi,           // "AI"
  kWeb,          // "WEB"
  kSocial,       // "SOCIAL"
  kNews,         // "NEWS"
  kDevelopment,  // "DEV"
  kReference,    // "REFERENCE"
  kCloud,        // "CLOUD"
};

enum class MainlandCategory {
  kDouban,   // "DOUBAN"
  kMeituan,  // "MEITUAN"
};

struct NetworkRegionDetection {
  bool ok = false;
  NetworkRegion region = NetworkRegion::kUnknown;
  std::string country_code;
};

std::optional<NetworkRegionSource> ParseNetworkRegionSource(
    std::string_view raw);
std::string_view NetworkRegionSourceToString(NetworkRegionSource source);

std::optional<NetworkRegion> ParseNetworkRegion(std::string_view raw);
std::string_view NetworkRegionToString(NetworkRegion region);

std::optional<CommunityRuleScope> ParseCommunityRuleScope(std::string_view raw);
std::string_view CommunityRuleScopeToString(CommunityRuleScope scope);

std::optional<OverseasCategory> ParseOverseasCategory(std::string_view raw);
std::string_view OverseasCategoryToString(OverseasCategory category);
const std::vector<OverseasCategory>& AllOverseasCategories();

std::optional<MainlandCategory> ParseMainlandCategory(std::string_view raw);
std::string_view MainlandCategoryToString(MainlandCategory category);
const std::vector<MainlandCategory>& AllMainlandCategories();

// Returns "ip.erjinyi.com" on DEV/Alpha and "ip.gcsa.com" on Beta.
std::string_view NetworkRegionEndpointHost(bool is_dev_or_alpha);

// Parses /api/ipasn?include_location=1 JSON payload using the same strict
// normalized_country_code / geo_consistency.location_country rules as iOS.
NetworkRegionDetection ParseNetworkRegionApiResponse(
    std::string_view json_body);

struct AutomaticRuleSet {
  std::vector<std::string> proxy_domains;       // '+' suffix + exact match
  std::vector<std::string> exact_proxy_hosts;   // '=' exact host only
  std::vector<std::string> direct_domains;      // '-' suffix + exact direct
  std::vector<std::string> exact_direct_hosts;  // '!' exact host direct

  size_t TotalEntryCount() const {
    return proxy_domains.size() + exact_proxy_hosts.size() +
           direct_domains.size() + exact_direct_hosts.size();
  }
};

struct CommunityGeoSiteSnapshot {
  std::string tag;
  std::string published_at;
  std::string raw_sha256;
  // Whole-set cross-region rules when effective region is Mainland China ("cn").
  AutomaticRuleSet mainland_to_overseas;
  // Whole-set cross-region rules when effective region is Outside Mainland ("non_cn").
  AutomaticRuleSet overseas_to_mainland;
  // Per-category proven exact overseas hosts (DEV/Alpha scope == kCategories).
  std::map<OverseasCategory, std::vector<std::string>> overseas_category_hosts;
  // Per-category Mainland suffix domains (DEV/Alpha scope == kCategories).
  std::map<MainlandCategory, std::vector<std::string>>
      mainland_category_domains;
  // Per-category Mainland exact hosts (GeoSite kind-3 rows). These keep their
  // exact-host semantics and are never widened into suffix rules.
  std::map<MainlandCategory, std::vector<std::string>>
      mainland_category_exact_hosts;

  size_t EntryCountForRegion(NetworkRegion region) const;
  size_t ScopedEntryCountForRegion(
      NetworkRegion region,
      CommunityRuleScope scope,
      const std::set<OverseasCategory>& overseas_categories,
      const std::set<MainlandCategory>& mainland_categories) const;
  size_t TotalAdmittedEntryCount() const {
    return mainland_to_overseas.TotalEntryCount() +
           overseas_to_mainland.TotalEntryCount();
  }
};

// Returns the verified bundled Community GeoSite snapshot (tag 20261128011702,
// published 2026-11-28T01:18:08Z, sha256 ff32ecaf...).
const CommunityGeoSiteSnapshot& BundledCommunityGeoSiteSnapshot();

// Populates overseas_category_hosts and the Mainland category maps from a
// snapshot's admitted whole-set inventories when restoring legacy caches that
// predate persisted category membership. Maps that are already populated are
// left untouched.
void PopulateDefaultCategoryProjections(CommunityGeoSiteSnapshot* snapshot);

// Serializes decoded category membership for the local rule cache as
// "ov:<CATEGORY>:exact:<host>", "cn:<CATEGORY>:suffix:<domain>" and
// "cn:<CATEGORY>:exact:<host>" entries (sorted, de-duplicated).
std::vector<std::string> SerializeCategoryMembership(
    const CommunityGeoSiteSnapshot& snapshot);

// Restores membership written by SerializeCategoryMembership(). Every entry
// must be well formed and admitted by |snapshot|'s whole-set inventories
// (Mainland suffix/exact entries must be present in overseas_to_mainland with
// the same match type; overseas hosts must be admitted proxy hosts). On any
// violation, or when |entries| is empty, the category maps are left untouched
// and false is returned.
bool RestoreCategoryMembership(const std::vector<std::string>& entries,
                               CommunityGeoSiteSnapshot* snapshot);

// Validates a 14-digit UTC GeoSite release tag (YYYYMMDDHHMMSS) and enforces
// monotonic non-rollback progression against |high_water_tag|.
bool IsValidGeoSiteReleaseSuccessor(std::string_view candidate_tag,
                                    std::string_view high_water_tag);

// Validates geosite.dat.sha256sum content against |expected_database_sha256|.
bool ValidateGeoSiteChecksumFile(std::string_view checksum_text,
                                 std::string_view expected_database_sha256);

// Decodes an official Xray geosite.dat protobuf binary into a verified
// CommunityGeoSiteSnapshot without external protobuf dependencies.
std::optional<CommunityGeoSiteSnapshot> DecodeOfficialGeoSiteDatabase(
    std::span<const uint8_t> database_bytes,
    std::string tag,
    std::string published_at,
    std::string raw_sha256);

struct GcsaPortalRuleSnapshot {
  std::string version;
  std::string updated_at;
  AutomaticRuleSet rules;
};

bool IsValidGcsaRuleVersionHeader(std::string_view version_header);

// Verifies X-Aegis-Rules-Version ("v1-<64hex>") against |body_sha256_hex| and
// parses the whole batch of +domain / =exact / -domain / !exact lines. Any
// invalid or unsorted/malformed row rejects the entire batch.
std::optional<GcsaPortalRuleSnapshot> ParseAndVerifyGcsaPortalRules(
    std::string_view version_header,
    std::string_view raw_body,
    std::string_view body_sha256_hex,
    std::string updated_at = {});

using AutomaticDomainValidator = std::function<bool(std::string_view)>;

bool IsSyntacticallyValidAutomaticRuleDomain(std::string_view host);

enum class CustomRulesParseError {
  kNone,
  kEmpty,
  kTooLarge,
  kTooManyEntries,
  kInvalidEncodingOrChar,
  kInvalidSyntaxOrDomain,
  kDuplicateEntry,
};

std::string_view CustomRulesParseErrorToString(CustomRulesParseError error);

struct CustomImportedRuleSnapshot {
  std::string version;
  std::string file_name;
  std::string updated_at;
  AutomaticRuleSet rules;
};

struct CustomRulesParseResult {
  bool ok = false;
  CustomRulesParseError error = CustomRulesParseError::kNone;
  size_t error_line = 0;
  CustomImportedRuleSnapshot snapshot;
};

// Whole-batch parser for DEV/Alpha local .txt custom rule import:
// - Supports blank lines and '#' comment lines
// - Rule rows use GCSA syntax (+domain, =exact, -domain, !exact)
// - Max 2048 rule entries (kMaxCustomImportedRuleEntries)
// - Any malformed row, non-registrable/reserved domain, duplicate entry, or
//   overflow rejects the ENTIRE batch and reports 1-based |error_line|.
CustomRulesParseResult ParseCustomLocalRules(
    std::string_view raw_text,
    AutomaticDomainValidator domain_validator = {},
    std::string_view file_name = {},
    std::string updated_at = {});

enum class AutomaticHostRouteDecision {
  kDirectMandatoryBypass,
  kDirectPerSiteOriginal,
  kDirectRule,
  kProxyRule,
  kDirectUnmatched,
};

struct AutomaticDevAlphaRuleExtensions {
  bool admitted = false;
  CommunityRuleScope community_scope = CommunityRuleScope::kAll;
  std::set<OverseasCategory> overseas_categories;
  std::set<MainlandCategory> mainland_categories;
  bool custom_rules_enabled = false;
  AEGIS_ACCESS_RAW_PTR_EXCLUSION const CustomImportedRuleSnapshot*
      custom_snapshot = nullptr;
};

struct MergedAutomaticRules {
  // Primary serialized <aegis-link-v1:...> rule (empty when zero proxy rules
  // are active across all enabled tiers).
  std::string link_v1_serialized_rule;
  // Ordered <aegis-link-v1:...> tiers for net::ProxyHostMatchingRules
  // (0, 1, or 2 entries: base Community/GCSA tier + higher-priority DEV/Alpha
  // custom tier whose proxy entries can override base-tier direct entries).
  std::vector<std::string> link_v1_serialized_rules;
  AutomaticRuleSet merged;
  AutomaticRuleSet base_tier;
  AutomaticRuleSet custom_tier;
  size_t active_community_entries = 0;
  size_t active_gcsa_entries = 0;
  size_t active_custom_entries = 0;

  bool HasActiveProxyRules() const {
    return !link_v1_serialized_rules.empty();
  }
};

// Merges Community + GCSA + (DEV/Alpha-only) Custom Imported rules with
// per-site "使用原有连接" overrides and mandatory direct hosts.
// - |gcsa_snapshot| is unconditionally ignored when |signed_in| is false.
// - |extensions| (per-category narrowing and custom local rules) are
//   unconditionally ignored when |extensions.admitted| is false (Beta/Release).
MergedAutomaticRules MergeAutomaticRuleSources(
    NetworkRegion effective_region,
    bool community_enabled,
    const CommunityGeoSiteSnapshot& community_snapshot,
    bool gcsa_enabled,
    bool signed_in,
    const GcsaPortalRuleSnapshot* gcsa_snapshot,
    const std::set<std::string>& original_connection_sites,
    std::string_view portal_host,
    AutomaticDomainValidator domain_validator = {},
    const AutomaticDevAlphaRuleExtensions& extensions = {});

AutomaticHostRouteDecision EvaluateAutomaticHostRoute(
    std::string_view host,
    std::string_view portal_host,
    const std::set<std::string>& original_connection_sites,
    const MergedAutomaticRules& compiled);

}  // namespace aegis_access

#endif  // COMPONENTS_AEGIS_ACCESS_ACCESS_AUTOMATIC_RULE_ENGINE_H_
