// Copyright 2026 GCSA
// Intended path: third_party/blink/common/aegis/fingerprint_guard.cc

#include "third_party/blink/public/common/aegis/fingerprint_guard.h"

#include <array>
#include <cstdint>
#include <map>
#include <string>
#include <vector>

#include "base/containers/flat_set.h"
#include "base/containers/span.h"
#include "base/no_destructor.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/stringprintf.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/synchronization/lock.h"
#include "base/time/time.h"
#include "crypto/hmac.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"

namespace blink::aegis {
namespace {

constexpr uint64_t kSecondsPerWeek = 7 * 24 * 60 * 60;
constexpr std::string_view kHmacDomain = "aegis-farbling-v1";

struct FingerprintGuardState {
  base::Lock lock;
  bool enabled = false;
  std::vector<uint8_t> secret;
  std::string paused_sites;
  base::flat_set<std::string> disabled_hosts;
};

FingerprintGuardState& State() {
  static base::NoDestructor<FingerprintGuardState> state;
  return *state;
}

std::string SiteKeyForHost(std::string_view host) {
  std::string normalized = base::ToLowerASCII(host);
  while (!normalized.empty() && normalized.back() == '.') {
    normalized.pop_back();
  }
  if (normalized.empty() || normalized.find('/') != std::string::npos ||
      normalized.find('|') != std::string::npos ||
      normalized.find('\n') != std::string::npos) {
    return std::string();
  }
  const std::string registrable =
      net::registry_controlled_domains::GetDomainAndRegistry(
          normalized,
          net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
  return registrable.empty() ? normalized : registrable;
}

bool IsPaused(std::string_view serialized,
              std::string_view host,
              int64_t now_unix_seconds) {
  const std::string target = SiteKeyForHost(host);
  if (target.empty()) {
    return false;
  }
  for (std::string_view line :
       base::SplitStringPiece(serialized, "\n", base::TRIM_WHITESPACE,
                              base::SPLIT_WANT_NONEMPTY)) {
    const std::vector<std::string_view> fields = base::SplitStringPiece(
        line, "|", base::TRIM_WHITESPACE, base::SPLIT_WANT_ALL);
    int64_t expiry = 0;
    if (fields.size() == 2 && base::StringToInt64(fields[1], &expiry) &&
        expiry > now_unix_seconds && SiteKeyForHost(fields[0]) == target) {
      return true;
    }
  }
  return false;
}

void AppendUint64BigEndian(uint64_t value, std::vector<uint8_t>* output) {
  for (int shift = 56; shift >= 0; shift -= 8) {
    output->push_back(static_cast<uint8_t>(value >> shift));
  }
}

void AppendUint32BigEndian(uint32_t value, std::vector<uint8_t>* output) {
  for (int shift = 24; shift >= 0; shift -= 8) {
    output->push_back(static_cast<uint8_t>(value >> shift));
  }
}

template <typename T, size_t N>
T BucketDown(T actual, const std::array<T, N>& buckets) {
  T result = actual;
  bool found = false;
  for (T bucket : buckets) {
    if (bucket <= actual) {
      result = bucket;
      found = true;
    }
  }
  return found ? result : actual;
}

std::vector<uint8_t> SnapshotSecret() {
  FingerprintGuardState& state = State();
  base::AutoLock lock(state.lock);
  return state.secret;
}

struct SiteBrowsingRules {
  base::Lock lock;
  std::map<std::string, std::string> languages;
  std::map<std::string, std::string> time_zones;
  std::map<std::string, std::string> sample_modes;
  std::map<std::string, std::string> geolocation_pins;
  std::map<std::string, std::string> user_agents;
  uint64_t launch_nonce = 0;
};

SiteBrowsingRules& BrowsingRules() {
  static base::NoDestructor<SiteBrowsingRules> rules;
  return *rules;
}

std::map<std::string, std::string> ParseRules(std::string_view serialized) {
  std::map<std::string, std::string> rules;
  for (std::string_view line :
       base::SplitStringPiece(serialized, "\n", base::TRIM_WHITESPACE,
                              base::SPLIT_WANT_NONEMPTY)) {
    const size_t tab = line.find('\t');
    if (tab == std::string_view::npos || tab == 0 || tab + 1 >= line.size()) {
      continue;
    }
    rules.insert_or_assign(std::string(line.substr(0, tab)),
                           std::string(line.substr(tab + 1)));
  }
  return rules;
}

std::string NormalizeHost(std::string_view host) {
  std::string normalized = base::ToLowerASCII(host);
  while (!normalized.empty() && normalized.back() == '.') {
    normalized.pop_back();
  }
  return normalized;
}

std::string LookupLanguage(const std::map<std::string, std::string>& rules,
                           std::string_view host) {
  const std::string normalized = NormalizeHost(host);
  const std::string site = SiteKeyForHost(normalized);
  const std::string key = (!normalized.empty() && normalized == site)
                              ? "host/" + normalized
                              : normalized;
  if (const auto exact = rules.find(key); exact != rules.end()) {
    return exact->second;
  }
  if (key != site) {
    if (const auto inherited = rules.find(site); inherited != rules.end()) {
      return inherited->second;
    }
  }
  return std::string();
}

}  // namespace

void SetFingerprintGuardConfiguration(bool enabled,
                                      base::span<const uint8_t> profile_secret,
                                      std::string_view paused_sites,
                                      base::span<const std::string> disabled_hosts) {
  FingerprintGuardState& state = State();
  base::AutoLock lock(state.lock);
  const bool valid_secret = profile_secret.size() == kFarblingSecretSize;
  state.enabled = enabled && valid_secret;
  state.secret.assign(profile_secret.begin(), profile_secret.end());
  state.paused_sites.assign(paused_sites);
  state.disabled_hosts = base::flat_set<std::string>(disabled_hosts.begin(),
                                                    disabled_hosts.end());
}

void SetFingerprintGuardEnabled(bool enabled) {
  FingerprintGuardState& state = State();
  base::AutoLock lock(state.lock);
  if (enabled && state.secret.size() != kFarblingSecretSize) {
    state.secret = base::RandBytesAsVector(kFarblingSecretSize);
  }
  state.enabled = enabled;
}

bool IsFingerprintGuardEnabled() {
  FingerprintGuardState& state = State();
  base::AutoLock lock(state.lock);
  return state.enabled && state.secret.size() == kFarblingSecretSize;
}

bool FingerprintProtectionEnabledForSiteForTesting(
    bool enabled,
    std::string_view paused_sites,
    std::string_view top_level_host,
    int64_t now_unix_seconds) {
  return enabled && !IsPaused(paused_sites, top_level_host, now_unix_seconds);
}

bool IsFingerprintGuardEnabledForSite(std::string_view top_level_host) {
  FingerprintGuardState& state = State();
  bool enabled = false;
  std::string paused_sites;
  {
    base::AutoLock lock(state.lock);
    // 兼容例外仅匹配顶层完整主机。旧的临时暂停仍由下方的主域规则决定。
    if (!state.disabled_hosts.empty() &&
        state.disabled_hosts.contains(base::ToLowerASCII(
            base::TrimString(top_level_host, ".", base::TRIM_TRAILING)))) {
      return false;
    }
    enabled = state.enabled && state.secret.size() == kFarblingSecretSize;
    paused_sites = state.paused_sites;
  }
  const int64_t now =
      static_cast<int64_t>(base::Time::Now().InSecondsFSinceUnixEpoch());
  return FingerprintProtectionEnabledForSiteForTesting(enabled, paused_sites,
                                                       top_level_host, now);
}

uint64_t ComputeFarblingTokenForTesting(
    base::span<const uint8_t> secret,
    std::string_view schemeful_top_level_site,
    FarblingSurface surface,
    uint64_t epoch) {
  if (secret.size() != kFarblingSecretSize ||
      schemeful_top_level_site.empty()) {
    return 0;
  }

  std::vector<uint8_t> message;
  message.reserve(kHmacDomain.size() + schemeful_top_level_site.size() + 16);
  message.insert(message.end(), kHmacDomain.begin(), kHmacDomain.end());
  message.push_back(0);
  message.push_back(static_cast<uint8_t>(surface));
  AppendUint64BigEndian(epoch, &message);
  AppendUint32BigEndian(static_cast<uint32_t>(schemeful_top_level_site.size()),
                        &message);
  message.insert(message.end(), schemeful_top_level_site.begin(),
                 schemeful_top_level_site.end());

  const auto digest = crypto::hmac::SignSha256(secret, message);
  uint64_t token = 0;
  for (size_t i = 0; i < sizeof(token); ++i) {
    token = (token << 8) | digest[i];
  }
  return token == 0 ? 1 : token;
}

uint64_t FarblingTokenForSite(std::string_view schemeful_top_level_site,
                              FarblingSurface surface) {
  const std::vector<uint8_t> secret = SnapshotSecret();
  const uint64_t epoch = static_cast<uint64_t>(
      base::Time::Now().InSecondsFSinceUnixEpoch() / kSecondsPerWeek);
  return ComputeFarblingTokenForTesting(secret, schemeful_top_level_site,
                                        surface, epoch);
}

uint64_t FarblingTokenForHost(std::string_view host) {
  const std::string site = SiteKeyForHost(host);
  return site.empty() ? 0
                      : FarblingTokenForSite("https://" + site,
                                             FarblingSurface::kCanvas);
}

bool ParseGeolocationPin(std::string_view value,
                         double* latitude,
                         double* longitude) {
  const size_t comma = value.find(',');
  if (comma == std::string_view::npos || comma == 0 || comma + 1 >= value.size()) {
    return false;
  }
  double lat = 0;
  double lng = 0;
  if (!base::StringToDouble(value.substr(0, comma), &lat) ||
      !base::StringToDouble(value.substr(comma + 1), &lng)) {
    return false;
  }
  if (lat < -90.0 || lat > 90.0 || lng < -180.0 || lng > 180.0) {
    return false;
  }
  *latitude = lat;
  *longitude = lng;
  return true;
}

void SetSiteBrowsingRules(std::string_view content_languages,
                          std::string_view time_zones,
                          std::string_view sample_modes,
                          std::string_view geolocation_pins,
                          std::string_view user_agents,
                          uint64_t launch_nonce) {
  SiteBrowsingRules& rules = BrowsingRules();
  base::AutoLock lock(rules.lock);
  rules.languages = ParseRules(content_languages);
  rules.time_zones = ParseRules(time_zones);
  rules.sample_modes = ParseRules(sample_modes);
  rules.geolocation_pins = ParseRules(geolocation_pins);
  rules.user_agents = ParseRules(user_agents);
  rules.launch_nonce = launch_nonce;
}

std::string SiteContentLanguageForHost(std::string_view host) {
  SiteBrowsingRules& rules = BrowsingRules();
  base::AutoLock lock(rules.lock);
  return LookupLanguage(rules.languages, host);
}

std::string SiteTimeZoneForHost(std::string_view host) {
  SiteBrowsingRules& rules = BrowsingRules();
  base::AutoLock lock(rules.lock);
  const auto found = rules.time_zones.find(NormalizeHost(host));
  return found == rules.time_zones.end() ? std::string() : found->second;
}

std::string SiteUserAgentForHost(std::string_view host) {
  SiteBrowsingRules& rules = BrowsingRules();
  base::AutoLock lock(rules.lock);
  const auto found = rules.user_agents.find(NormalizeHost(host));
  return found == rules.user_agents.end() ? std::string() : found->second;
}

std::string PlatformForSiteUserAgent(std::string_view user_agent) {
  if (user_agent.find("Windows") != std::string_view::npos) {
    return "Win32";
  }
  if (user_agent.find("Android") != std::string_view::npos) {
    return "Linux armv8l";
  }
  if (user_agent.find("iPhone") != std::string_view::npos ||
      user_agent.find("iPad") != std::string_view::npos) {
    return "iPhone";
  }
  if (user_agent.find("Macintosh") != std::string_view::npos) {
    return "MacIntel";
  }
  if (user_agent.find("Linux") != std::string_view::npos) {
    return "Linux x86_64";
  }
  return {};
}

std::string ClientHintPlatformForUserAgent(std::string_view user_agent) {
  if (user_agent.find("Android") != std::string_view::npos) {
    return "Android";
  }
  if (user_agent.find("iPhone") != std::string_view::npos ||
      user_agent.find("iPad") != std::string_view::npos) {
    return "iOS";
  }
  if (user_agent.find("Windows") != std::string_view::npos) {
    return "Windows";
  }
  if (user_agent.find("Macintosh") != std::string_view::npos) {
    return "macOS";
  }
  if (user_agent.find("Linux") != std::string_view::npos) {
    return "Linux";
  }
  return {};
}

bool SiteUserAgentIsMobile(std::string_view user_agent) {
  return user_agent.find("Android") != std::string_view::npos ||
         user_agent.find("iPhone") != std::string_view::npos ||
         user_agent.find("iPad") != std::string_view::npos ||
         user_agent.find(" Mobile") != std::string_view::npos;
}

void ApplySiteUserAgentMetadata(std::string_view host,
                                UserAgentMetadata* metadata) {
  if (!metadata) {
    return;
  }
  const std::string user_agent = SiteUserAgentForHost(host);
  const std::string platform = ClientHintPlatformForUserAgent(user_agent);
  if (user_agent.empty() || platform.empty()) {
    return;
  }
  metadata->platform = platform;
  metadata->mobile = SiteUserAgentIsMobile(user_agent);
  metadata->wow64 = false;
  if (user_agent.find("Windows") != std::string::npos) {
    metadata->platform_version = "10.0.0";
    metadata->architecture = "x86";
    metadata->bitness = "64";
    metadata->model.clear();
    metadata->form_factors = {kDesktopFormFactor};
  } else if (user_agent.find("Android") != std::string::npos) {
    metadata->platform_version = "14.0.0";
    metadata->architecture = "arm";
    metadata->bitness = "64";
    metadata->model =
        user_agent.find("Pixel 8") != std::string::npos ? "Pixel 8" : "";
    metadata->form_factors = {kMobileFormFactor};
  } else if (user_agent.find("iPhone") != std::string::npos ||
             user_agent.find("iPad") != std::string::npos) {
    metadata->platform_version = "17.0.0";
    metadata->architecture = "arm";
    metadata->bitness = "64";
    metadata->model =
        user_agent.find("iPad") != std::string::npos ? "iPad" : "iPhone";
    metadata->form_factors = {user_agent.find("iPad") != std::string::npos
                                  ? kTabletFormFactor
                                  : kMobileFormFactor};
  } else if (user_agent.find("Linux") != std::string::npos) {
    metadata->platform_version = "6.5.0";
    metadata->architecture = "x86";
    metadata->bitness = "64";
    metadata->model.clear();
    metadata->form_factors = {kDesktopFormFactor};
  }
}

bool HasSiteGeolocationPinForHost(std::string_view host) {
  SiteBrowsingRules& rules = BrowsingRules();
  base::AutoLock lock(rules.lock);
  return rules.geolocation_pins.contains(NormalizeHost(host));
}

bool SiteGeolocationPinForHost(std::string_view host,
                               double* latitude,
                               double* longitude) {
  if (!latitude || !longitude) {
    return false;
  }
  SiteBrowsingRules& rules = BrowsingRules();
  base::AutoLock lock(rules.lock);
  const auto found = rules.geolocation_pins.find(NormalizeHost(host));
  if (found == rules.geolocation_pins.end()) {
    return false;
  }
  return ParseGeolocationPin(found->second, latitude, longitude);
}

FingerprintSampleMode FingerprintSampleModeForHost(std::string_view host) {
  SiteBrowsingRules& rules = BrowsingRules();
  base::AutoLock lock(rules.lock);
  const auto found = rules.sample_modes.find(NormalizeHost(host));
  if (found == rules.sample_modes.end()) {
    return FingerprintSampleMode::kFollow;
  }
  if (found->second == "fixed") {
    return FingerprintSampleMode::kFixed;
  }
  if (found->second == "launch") {
    return FingerprintSampleMode::kLaunch;
  }
  return FingerprintSampleMode::kFollow;
}

uint64_t FingerprintEpochForMode(FingerprintSampleMode mode,
                                uint64_t launch_nonce,
                                int64_t now_unix_seconds) {
  if (mode == FingerprintSampleMode::kFixed) {
    return 0;
  }
  if (mode == FingerprintSampleMode::kLaunch && launch_nonce != 0) {
    return launch_nonce;
  }
  return static_cast<uint64_t>(now_unix_seconds) / kSecondsPerWeek;
}

uint64_t CurrentFingerprintEpochForHost(std::string_view host) {
  SiteBrowsingRules& rules = BrowsingRules();
  FingerprintSampleMode mode;
  uint64_t nonce = 0;
  {
    base::AutoLock lock(rules.lock);
    const auto found = rules.sample_modes.find(NormalizeHost(host));
    if (found == rules.sample_modes.end() || found->second == "follow") {
      mode = FingerprintSampleMode::kFollow;
    } else if (found->second == "fixed") {
      mode = FingerprintSampleMode::kFixed;
    } else if (found->second == "launch") {
      mode = FingerprintSampleMode::kLaunch;
    } else {
      mode = FingerprintSampleMode::kFollow;
    }
    nonce = rules.launch_nonce;
  }
  const int64_t now =
      static_cast<int64_t>(base::Time::Now().InSecondsFSinceUnixEpoch());
  return FingerprintEpochForMode(mode, nonce, now);
}

uint64_t FarblingTokenForSiteAtEpoch(std::string_view schemeful_top_level_site,
                                    FarblingSurface surface,
                                    uint64_t epoch) {
  return ComputeFarblingTokenForTesting(SnapshotSecret(),
                                        schemeful_top_level_site, surface,
                                        epoch);
}

std::string FingerprintSampleMark(std::string_view host,
                                 base::span<const uint8_t> secret,
                                 FingerprintSampleMode mode,
                                 uint64_t launch_nonce,
                                 int64_t now_unix_seconds) {
  const std::string site = SiteKeyForHost(NormalizeHost(host));
  if (site.empty() || secret.size() != kFarblingSecretSize) {
    return std::string();
  }
  const uint64_t token = ComputeFarblingTokenForTesting(
      secret, "https://" + site, FarblingSurface::kCanvas,
      FingerprintEpochForMode(mode, launch_nonce, now_unix_seconds));
  const uint32_t mark =
      static_cast<uint32_t>(token ^ (token >> 32));
  return base::StringPrintf("%08x", mark);
}

uint64_t BucketWebGPUMaxBufferSize(uint64_t actual) {
  constexpr std::array<uint64_t, 5> kBuckets = {
      268435456ULL, 536870912ULL, 1073741824ULL, 2147483648ULL, 4294967296ULL};
  return BucketDown(actual, kBuckets);
}

uint32_t BucketWebGPUMaxWorkgroupStorage(uint32_t actual) {
  constexpr std::array<uint32_t, 3> kBuckets = {16384u, 32768u, 65536u};
  return BucketDown(actual, kBuckets);
}

uint32_t BucketWebGPUMaxTexture3D(uint32_t actual) {
  constexpr std::array<uint32_t, 3> kBuckets = {2048u, 4096u, 8192u};
  return BucketDown(actual, kBuckets);
}

}  // namespace blink::aegis
