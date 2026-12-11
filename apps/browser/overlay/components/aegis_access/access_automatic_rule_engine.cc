// Copyright 2026 GCSA
#include "components/aegis_access/access_automatic_rule_engine.h"

#include <algorithm>
#include <array>
#include <cctype>
#include <map>
#include <set>
#include <utility>

#include "components/aegis_access/access_website_acceleration_mode.h"

namespace aegis_access {
namespace {

constexpr size_t kMaxGcsaRuleBytes = 512 * 1024;
constexpr size_t kMaxLinkV1Entries = 20000;
constexpr size_t kMaxLinkV1Bytes = 513 * 1024;
constexpr size_t kGeoSitePositiveLimit = 8192;
constexpr size_t kGeoSiteExclusionLimit = 512;
constexpr size_t kGeoSiteDomesticLimit = 128;

// ISO-3166-1 alpha-2 geographical territory codes (excluding macro-regions).
constexpr std::array<std::string_view, 249> kValidIsoTerritoryCodes = {
    "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT",
    "AU", "AW", "AX", "AZ", "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI",
    "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS", "BT", "BV", "BW", "BY",
    "BZ", "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK", "CL", "CM", "CN",
    "CO", "CR", "CU", "CV", "CW", "CX", "CY", "CZ", "DE", "DJ", "DK", "DM",
    "DO", "DZ", "EC", "EE", "EG", "EH", "ER", "ES", "ET", "FI", "FJ", "FK",
    "FM", "FO", "FR", "GA", "GB", "GD", "GE", "GF", "GG", "GH", "GI", "GL",
    "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY", "HK", "HM",
    "HN", "HR", "HT", "HU", "ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IR",
    "IS", "IT", "JE", "JM", "JO", "JP", "KE", "KG", "KH", "KI", "KM", "KN",
    "KP", "KR", "KW", "KY", "KZ", "LA", "LB", "LC", "LI", "LK", "LR", "LS",
    "LT", "LU", "LV", "LY", "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK",
    "ML", "MM", "MN", "MO", "MP", "MQ", "MR", "MS", "MT", "MU", "MV", "MW",
    "MX", "MY", "MZ", "NA", "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP",
    "NR", "NU", "NZ", "OM", "PA", "PE", "PF", "PG", "PH", "PK", "PL", "PM",
    "PN", "PR", "PS", "PT", "PW", "PY", "QA", "RE", "RO", "RS", "RU", "RW",
    "SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM",
    "SN", "SO", "SR", "SS", "ST", "SV", "SX", "SY", "SZ", "TC", "TD", "TF",
    "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO", "TR", "TT", "TV", "TW",
    "TZ", "UA", "UG", "UM", "US", "UY", "UZ", "VA", "VC", "VE", "VG", "VI",
    "VN", "VU", "WF", "WS", "YE", "YT", "ZA", "ZM", "ZW",
};

struct OverseasProjection {
  OverseasCategory category;
  std::string_view host;
  std::string_view source;
};

constexpr std::array<OverseasProjection, 43> kOverseasProjections = {{
    {OverseasCategory::kVideo, "www.youtube.com", "YOUTUBE"},
    {OverseasCategory::kVideo, "www.netflix.com", "NETFLIX"},
    {OverseasCategory::kVideo, "vimeo.com", "VIMEO"},
    {OverseasCategory::kVideo, "www.twitch.tv", "TWITCH"},
    {OverseasCategory::kVideo, "m.youtube.com", "YOUTUBE"},
    {OverseasCategory::kVideo, "accounts.google.com", "GOOGLE"},
    {OverseasCategory::kVideo, "m.twitch.tv", "TWITCH"},
    {OverseasCategory::kAi, "chatgpt.com", "OPENAI"},
    {OverseasCategory::kAi, "openai.com", "OPENAI"},
    {OverseasCategory::kAi, "www.anthropic.com", "ANTHROPIC"},
    {OverseasCategory::kAi, "claude.ai", "ANTHROPIC"},
    {OverseasCategory::kAi, "gemini.google.com", "GOOGLE-GEMINI"},
    {OverseasCategory::kAi, "www.perplexity.ai", "PERPLEXITY"},
    {OverseasCategory::kWeb, "www.google.com", "GOOGLE"},
    {OverseasCategory::kWeb, "www.google.com.hk", "GOOGLE"},
    {OverseasCategory::kWeb, "duckduckgo.com", "DUCKDUCKGO"},
    {OverseasCategory::kWeb, "search.yahoo.com", "YAHOO"},
    {OverseasCategory::kSocial, "x.com", "TWITTER"},
    {OverseasCategory::kSocial, "www.instagram.com", "INSTAGRAM"},
    {OverseasCategory::kSocial, "t.me", "TELEGRAM"},
    {OverseasCategory::kSocial, "telegram.org", "TELEGRAM"},
    {OverseasCategory::kSocial, "web.telegram.org", "TELEGRAM"},
    {OverseasCategory::kSocial, "discord.com", "DISCORD"},
    {OverseasCategory::kNews, "www.bbc.com", "BBC"},
    {OverseasCategory::kNews, "www.nytimes.com", "NYTIMES"},
    {OverseasCategory::kNews, "www.reuters.com", "REUTERS"},
    {OverseasCategory::kNews, "www.dw.com", "DW"},
    {OverseasCategory::kDevelopment, "github.com", "GITHUB"},
    {OverseasCategory::kDevelopment, "gist.github.com", "GITHUB"},
    {OverseasCategory::kDevelopment, "raw.githubusercontent.com", "GITHUB"},
    {OverseasCategory::kDevelopment, "github.githubassets.com", "GITHUB"},
    {OverseasCategory::kDevelopment, "avatars.githubusercontent.com", "GITHUB"},
    {OverseasCategory::kDevelopment, "hub.docker.com", "DOCKER"},
    {OverseasCategory::kReference, "zh.wikipedia.org", "WIKIMEDIA"},
    {OverseasCategory::kReference, "www.wikipedia.org", "WIKIMEDIA"},
    {OverseasCategory::kReference, "en.wikipedia.org", "WIKIMEDIA"},
    {OverseasCategory::kReference, "scholar.google.com", "GOOGLE-SCHOLAR"},
    {OverseasCategory::kReference, "archive.org", "ARCHIVE"},
    {OverseasCategory::kCloud, "drive.google.com", "GOOGLE"},
    {OverseasCategory::kCloud, "docs.google.com", "GOOGLE"},
    {OverseasCategory::kCloud, "accounts.google.com", "GOOGLE"},
    {OverseasCategory::kCloud, "www.dropbox.com", "DROPBOX"},
    {OverseasCategory::kCloud, "onedrive.live.com", "MICROSOFT"},
}};

constexpr std::array<std::string_view, 3> kDefaultDoubanDomains = {
    "douban.com",
    "douban.fm",
    "doubanio.com",
};

bool MatchesDomainOrExactInSortedVectors(
    std::string_view host,
    const std::vector<std::string>& domains,
    const std::vector<std::string>& exact_hosts) {
  if (std::binary_search(exact_hosts.begin(), exact_hosts.end(), host)) {
    return true;
  }
  std::string_view suffix = host;
  while (!suffix.empty()) {
    if (std::binary_search(domains.begin(), domains.end(), suffix)) {
      return true;
    }
    const size_t dot = suffix.find('.');
    if (dot == std::string_view::npos) {
      break;
    }
    suffix.remove_prefix(dot + 1);
  }
  return false;
}

std::string SanitizeLocalFileName(std::string_view raw) {
  const size_t slash = raw.find_last_of("/\\");
  if (slash != std::string_view::npos) {
    raw.remove_prefix(slash + 1);
  }
  std::string clean;
  clean.reserve(std::min<size_t>(raw.size(), 128));
  for (unsigned char ch : raw) {
    if (ch < 0x20 || ch == 0x7f) {
      continue;
    }
    clean.push_back(static_cast<char>(ch));
    if (clean.size() >= 128) {
      break;
    }
  }
  return clean;
}

uint64_t Fnv1a64(std::string_view text) {
  uint64_t hash = 14695981039346656037ULL;
  for (unsigned char ch : text) {
    hash ^= ch;
    hash *= 1099511628211ULL;
  }
  return hash;
}

std::string FormatHex64Short(uint64_t val) {
  constexpr char kHex[] = "0123456789abcdef";
  std::string out(8, '0');
  for (int i = 7; i >= 0; --i) {
    out[static_cast<size_t>(i)] = kHex[val & 0x0f];
    val >>= 4;
  }
  return out;
}

std::string SerializeLinkV1Tier(const AutomaticRuleSet& tier,
                                const std::string& effective_portal) {
  if (tier.proxy_domains.empty() && tier.exact_proxy_hosts.empty()) {
    return std::string();
  }
  std::vector<std::string> entries;
  entries.reserve(tier.TotalEntryCount());
  for (const auto& h : tier.exact_direct_hosts) {
    entries.push_back("!" + h);
  }
  for (const auto& h : tier.proxy_domains) {
    entries.push_back("+" + h);
  }
  for (const auto& h : tier.direct_domains) {
    entries.push_back("-" + h);
  }
  for (const auto& h : tier.exact_proxy_hosts) {
    entries.push_back("=" + h);
  }
  std::sort(entries.begin(), entries.end());
  entries.erase(std::unique(entries.begin(), entries.end()), entries.end());
  if (entries.size() > kMaxLinkV1Entries) {
    entries.resize(kMaxLinkV1Entries);
  }
  std::string serialized = "<aegis-link-v1:" + effective_portal + "|";
  for (const auto& entry : entries) {
    if (serialized.size() + entry.size() + 2 > kMaxLinkV1Bytes) {
      break;
    }
    serialized += entry;
    serialized.push_back('|');
  }
  serialized.push_back('>');
  return serialized;
}

std::string NormalizeHost(std::string_view raw) {
  while (!raw.empty() && raw.back() == '.') {
    raw.remove_suffix(1);
  }
  std::string out;
  out.reserve(raw.size());
  for (unsigned char ch : raw) {
    if (ch >= 'A' && ch <= 'Z') {
      out.push_back(static_cast<char>(ch - 'A' + 'a'));
    } else {
      out.push_back(static_cast<char>(ch));
    }
  }
  return out;
}

bool IsLowerHex64(std::string_view hex) {
  if (hex.size() != 64) {
    return false;
  }
  for (unsigned char ch : hex) {
    if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) {
      return false;
    }
  }
  return true;
}

std::optional<std::string> ValidateCountryCode(std::string_view raw) {
  while (!raw.empty() && std::isspace(static_cast<unsigned char>(raw.front()))) {
    raw.remove_prefix(1);
  }
  while (!raw.empty() && std::isspace(static_cast<unsigned char>(raw.back()))) {
    raw.remove_suffix(1);
  }
  if (raw.size() != 2) {
    return std::nullopt;
  }
  std::string upper(2, '\0');
  for (size_t i = 0; i < 2; ++i) {
    const unsigned char ch = static_cast<unsigned char>(raw[i]);
    if (!((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z'))) {
      return std::nullopt;
    }
    upper[i] = static_cast<char>(std::toupper(ch));
  }
  if (!std::binary_search(kValidIsoTerritoryCodes.begin(),
                          kValidIsoTerritoryCodes.end(), upper)) {
    return std::nullopt;
  }
  return upper;
}

// Minimal RFC-8259 scanner sufficient for /api/ipasn?include_location=1
// objects without pulling Chromium base::JSONReader into pure components tests.
class JsonScanner {
 public:
  explicit JsonScanner(std::string_view src) : src_(src) {}

  void SkipWs() {
    while (pos_ < src_.size() &&
           (src_[pos_] == ' ' || src_[pos_] == '\t' || src_[pos_] == '\r' ||
            src_[pos_] == '\n')) {
      ++pos_;
    }
  }

  bool Consume(char expected) {
    SkipWs();
    if (pos_ < src_.size() && src_[pos_] == expected) {
      ++pos_;
      return true;
    }
    return false;
  }

  std::optional<std::string> ParseString() {
    SkipWs();
    if (pos_ >= src_.size() || src_[pos_] != '"') {
      return std::nullopt;
    }
    ++pos_;
    std::string out;
    while (pos_ < src_.size()) {
      const char ch = src_[pos_++];
      if (ch == '"') {
        return out;
      }
      if (ch == '\\') {
        if (pos_ >= src_.size()) {
          return std::nullopt;
        }
        const char esc = src_[pos_++];
        switch (esc) {
          case '"':
          case '\\':
          case '/':
            out.push_back(esc);
            break;
          case 'b':
            out.push_back('\b');
            break;
          case 'f':
            out.push_back('\f');
            break;
          case 'n':
            out.push_back('\n');
            break;
          case 'r':
            out.push_back('\r');
            break;
          case 't':
            out.push_back('\t');
            break;
          case 'u':
            if (pos_ + 4 > src_.size()) {
              return std::nullopt;
            }
            pos_ += 4;
            out.push_back('?');
            break;
          default:
            return std::nullopt;
        }
      } else {
        out.push_back(ch);
      }
    }
    return std::nullopt;
  }

  std::optional<int64_t> ParseInt() {
    SkipWs();
    if (pos_ >= src_.size()) {
      return std::nullopt;
    }
    bool neg = false;
    if (src_[pos_] == '-') {
      neg = true;
      ++pos_;
    }
    if (pos_ >= src_.size() || src_[pos_] < '0' || src_[pos_] > '9') {
      return std::nullopt;
    }
    int64_t val = 0;
    while (pos_ < src_.size() && src_[pos_] >= '0' && src_[pos_] <= '9') {
      val = val * 10 + (src_[pos_] - '0');
      ++pos_;
    }
    if (pos_ < src_.size() &&
        (src_[pos_] == '.' || src_[pos_] == 'e' || src_[pos_] == 'E')) {
      return std::nullopt;
    }
    return neg ? -val : val;
  }

  std::optional<bool> ParseBool() {
    SkipWs();
    if (src_.substr(pos_).starts_with("true")) {
      pos_ += 4;
      return true;
    }
    if (src_.substr(pos_).starts_with("false")) {
      pos_ += 5;
      return false;
    }
    return std::nullopt;
  }

  bool TryConsumeNull() {
    SkipWs();
    if (src_.substr(pos_).starts_with("null")) {
      pos_ += 4;
      return true;
    }
    return false;
  }

  bool SkipValue(int depth = 0) {
    if (depth > 32) {
      return false;
    }
    SkipWs();
    if (pos_ >= src_.size()) {
      return false;
    }
    const char ch = src_[pos_];
    if (ch == '"') {
      return ParseString().has_value();
    }
    if (ch == '{') {
      ++pos_;
      if (Consume('}')) {
        return true;
      }
      while (true) {
        if (!ParseString().has_value() || !Consume(':') ||
            !SkipValue(depth + 1)) {
          return false;
        }
        if (Consume('}')) {
          return true;
        }
        if (!Consume(',')) {
          return false;
        }
      }
    }
    if (ch == '[') {
      ++pos_;
      if (Consume(']')) {
        return true;
      }
      while (true) {
        if (!SkipValue(depth + 1)) {
          return false;
        }
        if (Consume(']')) {
          return true;
        }
        if (!Consume(',')) {
          return false;
        }
      }
    }
    if (TryConsumeNull() || ParseBool().has_value()) {
      return true;
    }
    // Number
    if (ch == '-' || (ch >= '0' && ch <= '9')) {
      if (ch == '-') {
        ++pos_;
      }
      if (pos_ >= src_.size() || src_[pos_] < '0' || src_[pos_] > '9') {
        return false;
      }
      while (pos_ < src_.size() &&
             ((src_[pos_] >= '0' && src_[pos_] <= '9') || src_[pos_] == '.' ||
              src_[pos_] == 'e' || src_[pos_] == 'E' || src_[pos_] == '+' ||
              src_[pos_] == '-')) {
        ++pos_;
      }
      return true;
    }
    return false;
  }

  bool AtEnd() {
    SkipWs();
    return pos_ == src_.size();
  }

 private:
  std::string_view src_;
  size_t pos_ = 0;
};

bool IsValidUtcTag14(std::string_view tag) {
  if (tag.size() != 14) {
    return false;
  }
  for (unsigned char ch : tag) {
    if (ch < '0' || ch > '9') {
      return false;
    }
  }
  auto num = [&](size_t start, size_t len) {
    int v = 0;
    for (size_t i = 0; i < len; ++i) {
      v = v * 10 + (tag[start + i] - '0');
    }
    return v;
  };
  const int year = num(0, 4);
  const int month = num(4, 2);
  const int day = num(6, 2);
  const int hour = num(8, 2);
  const int minute = num(10, 2);
  const int second = num(12, 2);
  return year >= 2020 && month >= 1 && month <= 12 && day >= 1 && day <= 31 &&
         hour < 24 && minute < 60 && second < 60;
}

class ProtoWireReader {
 public:
  struct Field {
    uint64_t number = 0;
    uint64_t wire = 0;
  };

  ProtoWireReader(std::span<const uint8_t> bytes, size_t begin, size_t end)
      : bytes_(bytes), pos_(begin), end_(end) {}

  bool Done() const { return pos_ == end_; }

  std::optional<Field> Next(size_t* budget) {
    if (pos_ == end_) {
      return std::nullopt;
    }
    if (*budget == 0) {
      return std::nullopt;
    }
    --(*budget);
    const auto key = ReadVarint();
    if (!key) {
      return std::nullopt;
    }
    const uint64_t number = (*key) >> 3;
    const uint64_t wire = (*key) & 7;
    if (number == 0 || number > 0x1fffffffULL ||
        !(wire == 0 || wire == 1 || wire == 2 || wire == 5)) {
      return std::nullopt;
    }
    return Field{number, wire};
  }

  std::optional<std::pair<size_t, size_t>> ReadMessage(const Field& field) {
    if (field.wire != 2) {
      return std::nullopt;
    }
    const auto len = ReadVarint();
    if (!len || *len > (end_ - pos_)) {
      return std::nullopt;
    }
    const size_t start = pos_;
    pos_ += static_cast<size_t>(*len);
    return std::make_pair(start, pos_);
  }

  std::optional<uint64_t> ReadScalar(const Field& field) {
    if (field.wire != 0) {
      return std::nullopt;
    }
    return ReadVarint();
  }

  bool Skip(const Field& field) {
    switch (field.wire) {
      case 0:
        return ReadVarint().has_value();
      case 1:
        if (end_ - pos_ < 8) {
          return false;
        }
        pos_ += 8;
        return true;
      case 2:
        return ReadMessage(field).has_value();
      case 5:
        if (end_ - pos_ < 4) {
          return false;
        }
        pos_ += 4;
        return true;
      default:
        return false;
    }
  }

 private:
  std::optional<uint64_t> ReadVarint() {
    uint64_t result = 0;
    for (int index = 0; index < 10; ++index) {
      if (pos_ >= end_) {
        return std::nullopt;
      }
      const uint8_t byte = bytes_[pos_++];
      if (index == 9 && byte > 1) {
        return std::nullopt;
      }
      result |= static_cast<uint64_t>(byte & 0x7f) << (index * 7);
      if (byte < 0x80) {
        if (index > 0 && byte == 0) {
          return std::nullopt;
        }
        return result;
      }
    }
    return std::nullopt;
  }

  std::span<const uint8_t> bytes_;
  size_t pos_ = 0;
  size_t end_ = 0;
};

struct RawGeoRule {
  uint64_t kind = 0;  // 0=keyword, 1=regexp, 2=domain, 3=full
  std::string value;
  bool has_opaque_attr = false;
};

std::optional<std::string> PeekGroupName(std::span<const uint8_t> bytes,
                                         size_t start,
                                         size_t end,
                                         size_t budget) {
  ProtoWireReader reader(bytes, start, end);
  while (!reader.Done()) {
    const auto field = reader.Next(&budget);
    if (!field) {
      return std::nullopt;
    }
    if (field->number == 1) {
      const auto msg = reader.ReadMessage(*field);
      if (!msg) {
        return std::nullopt;
      }
      const size_t len = msg->second - msg->first;
      if (len == 0 || len > 64) {
        return std::nullopt;
      }
      std::string name;
      name.reserve(len);
      for (size_t i = msg->first; i < msg->second; ++i) {
        if (bytes[i] < 33 || bytes[i] > 126) {
          return std::nullopt;
        }
        name.push_back(static_cast<char>(bytes[i]));
      }
      return name;
    }
    if (!reader.Skip(*field)) {
      return std::nullopt;
    }
  }
  return std::nullopt;
}

bool DecodeGeoGroup(std::span<const uint8_t> bytes,
                    size_t start,
                    size_t end,
                    size_t* budget,
                    std::optional<size_t> max_entries,
                    bool strict,
                    std::vector<RawGeoRule>* out) {
  ProtoWireReader reader(bytes, start, end);
  bool has_name = false;
  size_t count = 0;
  while (!reader.Done()) {
    const auto field = reader.Next(budget);
    if (!field) {
      return false;
    }
    if (field->number == 1) {
      if (has_name || !reader.ReadMessage(*field).has_value()) {
        return false;
      }
      has_name = true;
    } else if (field->number == 2) {
      ++count;
      if (max_entries && count > *max_entries) {
        return false;
      }
      const auto msg = reader.ReadMessage(*field);
      if (!msg) {
        return false;
      }
      ProtoWireReader rule_reader(bytes, msg->first, msg->second);
      std::optional<uint64_t> kind;
      std::optional<std::pair<size_t, size_t>> val_range;
      bool opaque = false;
      while (!rule_reader.Done()) {
        const auto rf = rule_reader.Next(budget);
        if (!rf) {
          return false;
        }
        if (rf->number == 1) {
          if (kind.has_value()) {
            return false;
          }
          kind = rule_reader.ReadScalar(*rf);
          if (!kind) {
            return false;
          }
        } else if (rf->number == 2) {
          if (val_range.has_value()) {
            return false;
          }
          val_range = rule_reader.ReadMessage(*rf);
          if (!val_range) {
            return false;
          }
        } else {
          if (strict) {
            return false;
          }
          opaque = true;
          if (!rule_reader.Skip(*rf)) {
            return false;
          }
        }
      }
      const uint64_t k = kind.value_or(0);
      if (!val_range || val_range->first == val_range->second || k > 3) {
        return false;
      }
      std::string text;
      text.reserve(val_range->second - val_range->first);
      for (size_t i = val_range->first; i < val_range->second; ++i) {
        if (bytes[i] == 0 || bytes[i] >= 128) {
          if (strict) {
            return false;
          }
          opaque = true;
          break;
        }
        text.push_back(static_cast<char>(bytes[i]));
      }
      out->push_back(RawGeoRule{k, std::move(text), opaque});
    } else {
      if (strict || !reader.Skip(*field)) {
        return false;
      }
    }
  }
  return has_name;
}

}  // namespace

std::optional<NetworkRegionSource> ParseNetworkRegionSource(
    std::string_view raw) {
  if (raw == "auto") {
    return NetworkRegionSource::kFollowCurrentNetwork;
  }
  if (raw == "manual") {
    return NetworkRegionSource::kManual;
  }
  return std::nullopt;
}

std::string_view NetworkRegionSourceToString(NetworkRegionSource source) {
  switch (source) {
    case NetworkRegionSource::kFollowCurrentNetwork:
      return "auto";
    case NetworkRegionSource::kManual:
      return "manual";
  }
  return "auto";
}

std::optional<NetworkRegion> ParseNetworkRegion(std::string_view raw) {
  if (raw == "cn") {
    return NetworkRegion::kMainlandChina;
  }
  if (raw == "non_cn") {
    return NetworkRegion::kOutsideMainlandChina;
  }
  if (raw == "unknown" || raw.empty()) {
    return NetworkRegion::kUnknown;
  }
  return std::nullopt;
}

std::string_view NetworkRegionToString(NetworkRegion region) {
  switch (region) {
    case NetworkRegion::kUnknown:
      return "unknown";
    case NetworkRegion::kMainlandChina:
      return "cn";
    case NetworkRegion::kOutsideMainlandChina:
      return "non_cn";
  }
  return "unknown";
}

std::optional<CommunityRuleScope> ParseCommunityRuleScope(
    std::string_view raw) {
  if (raw == "all") {
    return CommunityRuleScope::kAll;
  }
  if (raw == "categories") {
    return CommunityRuleScope::kCategories;
  }
  return std::nullopt;
}

std::string_view CommunityRuleScopeToString(CommunityRuleScope scope) {
  switch (scope) {
    case CommunityRuleScope::kAll:
      return "all";
    case CommunityRuleScope::kCategories:
      return "categories";
  }
  return "all";
}

std::optional<OverseasCategory> ParseOverseasCategory(std::string_view raw) {
  if (raw == "VIDEO") return OverseasCategory::kVideo;
  if (raw == "AI") return OverseasCategory::kAi;
  if (raw == "WEB") return OverseasCategory::kWeb;
  if (raw == "SOCIAL") return OverseasCategory::kSocial;
  if (raw == "NEWS") return OverseasCategory::kNews;
  if (raw == "DEV") return OverseasCategory::kDevelopment;
  if (raw == "REFERENCE") return OverseasCategory::kReference;
  if (raw == "CLOUD") return OverseasCategory::kCloud;
  return std::nullopt;
}

std::string_view OverseasCategoryToString(OverseasCategory category) {
  switch (category) {
    case OverseasCategory::kVideo:
      return "VIDEO";
    case OverseasCategory::kAi:
      return "AI";
    case OverseasCategory::kWeb:
      return "WEB";
    case OverseasCategory::kSocial:
      return "SOCIAL";
    case OverseasCategory::kNews:
      return "NEWS";
    case OverseasCategory::kDevelopment:
      return "DEV";
    case OverseasCategory::kReference:
      return "REFERENCE";
    case OverseasCategory::kCloud:
      return "CLOUD";
  }
  return "VIDEO";
}

const std::vector<OverseasCategory>& AllOverseasCategories() {
  static const std::vector<OverseasCategory>* const kAll =
      new std::vector<OverseasCategory>{
          OverseasCategory::kVideo,     OverseasCategory::kAi,
          OverseasCategory::kWeb,       OverseasCategory::kSocial,
          OverseasCategory::kNews,      OverseasCategory::kDevelopment,
          OverseasCategory::kReference, OverseasCategory::kCloud,
      };
  return *kAll;
}

std::optional<MainlandCategory> ParseMainlandCategory(std::string_view raw) {
  if (raw == "DOUBAN") return MainlandCategory::kDouban;
  if (raw == "MEITUAN") return MainlandCategory::kMeituan;
  return std::nullopt;
}

std::string_view MainlandCategoryToString(MainlandCategory category) {
  switch (category) {
    case MainlandCategory::kDouban:
      return "DOUBAN";
    case MainlandCategory::kMeituan:
      return "MEITUAN";
  }
  return "DOUBAN";
}

const std::vector<MainlandCategory>& AllMainlandCategories() {
  static const std::vector<MainlandCategory>* const kAll =
      new std::vector<MainlandCategory>{
          MainlandCategory::kDouban,
          MainlandCategory::kMeituan,
      };
  return *kAll;
}

std::string_view NetworkRegionEndpointHost(bool is_dev_or_alpha) {
  return is_dev_or_alpha ? "ip.erjinyi.com" : "ip.gcsa.com";
}

NetworkRegionDetection ParseNetworkRegionApiResponse(
    std::string_view json_body) {
  if (json_body.empty() || json_body.size() > 64 * 1024) {
    return {};
  }
  JsonScanner scanner(json_body);
  if (!scanner.Consume('{')) {
    return {};
  }

  std::optional<int64_t> code;
  bool has_data = false;
  std::optional<bool> data_ok;
  bool invalid_field = false;
  std::optional<std::string> raw_country;
  std::optional<std::string> normalized_country;
  std::optional<std::string> consistency_country;

  auto parse_code_field = [&](std::optional<std::string>* target) -> bool {
    if (scanner.TryConsumeNull()) {
      return true;
    }
    const auto str = scanner.ParseString();
    if (!str) {
      return false;
    }
    const auto checked = ValidateCountryCode(*str);
    if (!checked) {
      invalid_field = true;
      return true;
    }
    *target = *checked;
    return true;
  };

  if (!scanner.Consume('}')) {
    while (true) {
      const auto key = scanner.ParseString();
      if (!key || !scanner.Consume(':')) {
        return {};
      }
      if (*key == "code") {
        code = scanner.ParseInt();
        if (!code) {
          return {};
        }
      } else if (*key == "data") {
        has_data = true;
        if (!scanner.Consume('{')) {
          return {};
        }
        if (!scanner.Consume('}')) {
          while (true) {
            const auto dkey = scanner.ParseString();
            if (!dkey || !scanner.Consume(':')) {
              return {};
            }
            if (*dkey == "ok") {
              data_ok = scanner.ParseBool();
              if (!data_ok) {
                return {};
              }
            } else if (*dkey == "location") {
              if (!scanner.TryConsumeNull()) {
                if (!scanner.Consume('{')) {
                  return {};
                }
                if (!scanner.Consume('}')) {
                  while (true) {
                    const auto lkey = scanner.ParseString();
                    if (!lkey || !scanner.Consume(':')) {
                      return {};
                    }
                    if (*lkey == "country_code") {
                      if (!parse_code_field(&raw_country)) {
                        return {};
                      }
                    } else if (*lkey == "normalized_country_code") {
                      if (!parse_code_field(&normalized_country)) {
                        return {};
                      }
                    } else if (!scanner.SkipValue()) {
                      return {};
                    }
                    if (scanner.Consume('}')) {
                      break;
                    }
                    if (!scanner.Consume(',')) {
                      return {};
                    }
                  }
                }
              }
            } else if (*dkey == "geo_consistency") {
              if (!scanner.TryConsumeNull()) {
                if (!scanner.Consume('{')) {
                  return {};
                }
                if (!scanner.Consume('}')) {
                  while (true) {
                    const auto gkey = scanner.ParseString();
                    if (!gkey || !scanner.Consume(':')) {
                      return {};
                    }
                    if (*gkey == "location_country") {
                      if (!parse_code_field(&consistency_country)) {
                        return {};
                      }
                    } else if (!scanner.SkipValue()) {
                      return {};
                    }
                    if (scanner.Consume('}')) {
                      break;
                    }
                    if (!scanner.Consume(',')) {
                      return {};
                    }
                  }
                }
              }
            } else if (!scanner.SkipValue()) {
              return {};
            }
            if (scanner.Consume('}')) {
              break;
            }
            if (!scanner.Consume(',')) {
              return {};
            }
          }
        }
      } else if (!scanner.SkipValue()) {
        return {};
      }
      if (scanner.Consume('}')) {
        break;
      }
      if (!scanner.Consume(',')) {
        return {};
      }
    }
  }

  if (!scanner.AtEnd() || invalid_field || !code || *code != 0 || !has_data ||
      !data_ok.value_or(false)) {
    return {};
  }
  if (normalized_country && consistency_country &&
      *normalized_country != *consistency_country) {
    return {};
  }
  const std::optional<std::string> authoritative =
      normalized_country ? normalized_country : consistency_country;
  if (authoritative) {
    return NetworkRegionDetection{
        .ok = true,
        .region = (*authoritative == "CN")
                      ? NetworkRegion::kMainlandChina
                      : NetworkRegion::kOutsideMainlandChina,
        .country_code = *authoritative,
    };
  }
  if (raw_country && *raw_country != "CN") {
    return NetworkRegionDetection{
        .ok = true,
        .region = NetworkRegion::kOutsideMainlandChina,
        .country_code = *raw_country,
    };
  }
  return {};
}

size_t CommunityGeoSiteSnapshot::EntryCountForRegion(
    NetworkRegion region) const {
  switch (region) {
    case NetworkRegion::kMainlandChina:
      return mainland_to_overseas.TotalEntryCount();
    case NetworkRegion::kOutsideMainlandChina:
      return overseas_to_mainland.TotalEntryCount();
    case NetworkRegion::kUnknown:
      return TotalAdmittedEntryCount();
  }
  return 0;
}

size_t CommunityGeoSiteSnapshot::ScopedEntryCountForRegion(
    NetworkRegion region,
    CommunityRuleScope scope,
    const std::set<OverseasCategory>& overseas_categories,
    const std::set<MainlandCategory>& mainland_categories) const {
  if (scope == CommunityRuleScope::kAll) {
    return EntryCountForRegion(region);
  }
  auto count_overseas = [&]() {
    std::set<std::string> hosts;
    for (OverseasCategory cat : overseas_categories) {
      const auto it = overseas_category_hosts.find(cat);
      if (it != overseas_category_hosts.end()) {
        hosts.insert(it->second.begin(), it->second.end());
      }
    }
    return hosts.size() + mainland_to_overseas.direct_domains.size() +
           mainland_to_overseas.exact_direct_hosts.size();
  };
  auto count_mainland = [&]() {
    std::set<std::string> domains;
    std::set<std::string> exact_hosts;
    for (MainlandCategory cat : mainland_categories) {
      const auto it = mainland_category_domains.find(cat);
      if (it != mainland_category_domains.end()) {
        domains.insert(it->second.begin(), it->second.end());
      }
      const auto exact_it = mainland_category_exact_hosts.find(cat);
      if (exact_it != mainland_category_exact_hosts.end()) {
        exact_hosts.insert(exact_it->second.begin(), exact_it->second.end());
      }
    }
    return domains.size() + exact_hosts.size();
  };
  switch (region) {
    case NetworkRegion::kMainlandChina:
      return count_overseas();
    case NetworkRegion::kOutsideMainlandChina:
      return count_mainland();
    case NetworkRegion::kUnknown:
      return count_overseas() + count_mainland();
  }
  return 0;
}

void PopulateDefaultCategoryProjections(CommunityGeoSiteSnapshot* snapshot) {
  if (!snapshot) {
    return;
  }
  if (snapshot->overseas_category_hosts.empty()) {
    std::map<OverseasCategory, std::set<std::string>> by_cat;
    for (const auto& proj : kOverseasProjections) {
      if (MatchesDomainOrExactInSortedVectors(
              proj.host, snapshot->mainland_to_overseas.proxy_domains,
              snapshot->mainland_to_overseas.exact_proxy_hosts) &&
          !MatchesDomainOrExactInSortedVectors(
              proj.host, snapshot->mainland_to_overseas.direct_domains,
              snapshot->mainland_to_overseas.exact_direct_hosts)) {
        by_cat[proj.category].emplace(proj.host);
      }
    }
    for (auto& [cat, hosts] : by_cat) {
      snapshot->overseas_category_hosts[cat].assign(hosts.begin(), hosts.end());
    }
  }
  if (snapshot->mainland_category_domains.empty() &&
      snapshot->mainland_category_exact_hosts.empty()) {
    // Legacy inference only: caches written before category membership was
    // persisted cannot know the decoded group of each entry.
    auto infer = [](std::string_view host) {
      for (std::string_view douban : kDefaultDoubanDomains) {
        if (host == douban ||
            (host.size() > douban.size() && host.ends_with(douban) &&
             host[host.size() - douban.size() - 1] == '.')) {
          return MainlandCategory::kDouban;
        }
      }
      return MainlandCategory::kMeituan;
    };
    for (const std::string& dom : snapshot->overseas_to_mainland.proxy_domains) {
      snapshot->mainland_category_domains[infer(dom)].push_back(dom);
    }
    for (const std::string& host :
         snapshot->overseas_to_mainland.exact_proxy_hosts) {
      snapshot->mainland_category_exact_hosts[infer(host)].push_back(host);
    }
  }
}

std::vector<std::string> SerializeCategoryMembership(
    const CommunityGeoSiteSnapshot& snapshot) {
  std::set<std::string> out;
  for (const auto& [cat, hosts] : snapshot.overseas_category_hosts) {
    for (const std::string& host : hosts) {
      out.insert(std::string("ov:")
                     .append(OverseasCategoryToString(cat))
                     .append(":exact:")
                     .append(host));
    }
  }
  for (const auto& [cat, domains] : snapshot.mainland_category_domains) {
    for (const std::string& dom : domains) {
      out.insert(std::string("cn:")
                     .append(MainlandCategoryToString(cat))
                     .append(":suffix:")
                     .append(dom));
    }
  }
  for (const auto& [cat, hosts] : snapshot.mainland_category_exact_hosts) {
    for (const std::string& host : hosts) {
      out.insert(std::string("cn:")
                     .append(MainlandCategoryToString(cat))
                     .append(":exact:")
                     .append(host));
    }
  }
  return std::vector<std::string>(out.begin(), out.end());
}

bool RestoreCategoryMembership(const std::vector<std::string>& entries,
                               CommunityGeoSiteSnapshot* snapshot) {
  if (!snapshot || entries.empty()) {
    return false;
  }
  std::map<OverseasCategory, std::set<std::string>> overseas;
  std::map<MainlandCategory, std::set<std::string>> mainland_suffix;
  std::map<MainlandCategory, std::set<std::string>> mainland_exact;
  for (const std::string& entry : entries) {
    const size_t first = entry.find(':');
    const size_t second =
        first == std::string::npos ? first : entry.find(':', first + 1);
    const size_t third =
        second == std::string::npos ? second : entry.find(':', second + 1);
    if (third == std::string::npos) {
      return false;
    }
    const std::string_view view(entry);
    const std::string_view scope = view.substr(0, first);
    const std::string_view category = view.substr(first + 1, second - first - 1);
    const std::string_view kind = view.substr(second + 1, third - second - 1);
    const std::string host(view.substr(third + 1));
    if (!IsSyntacticallyValidAutomaticRuleDomain(host)) {
      return false;
    }
    if (scope == "ov") {
      const auto cat = ParseOverseasCategory(category);
      if (!cat || kind != "exact" ||
          !MatchesDomainOrExactInSortedVectors(
              host, snapshot->mainland_to_overseas.proxy_domains,
              snapshot->mainland_to_overseas.exact_proxy_hosts) ||
          MatchesDomainOrExactInSortedVectors(
              host, snapshot->mainland_to_overseas.direct_domains,
              snapshot->mainland_to_overseas.exact_direct_hosts)) {
        return false;
      }
      overseas[*cat].insert(host);
    } else if (scope == "cn") {
      const auto cat = ParseMainlandCategory(category);
      if (!cat) {
        return false;
      }
      const auto& whole_set = snapshot->overseas_to_mainland;
      if (kind == "suffix" &&
          std::binary_search(whole_set.proxy_domains.begin(),
                             whole_set.proxy_domains.end(), host)) {
        mainland_suffix[*cat].insert(host);
      } else if (kind == "exact" &&
                 std::binary_search(whole_set.exact_proxy_hosts.begin(),
                                    whole_set.exact_proxy_hosts.end(), host)) {
        mainland_exact[*cat].insert(host);
      } else {
        return false;
      }
    } else {
      return false;
    }
  }
  snapshot->overseas_category_hosts.clear();
  snapshot->mainland_category_domains.clear();
  snapshot->mainland_category_exact_hosts.clear();
  for (const auto& [cat, hosts] : overseas) {
    snapshot->overseas_category_hosts[cat].assign(hosts.begin(), hosts.end());
  }
  for (const auto& [cat, domains] : mainland_suffix) {
    snapshot->mainland_category_domains[cat].assign(domains.begin(),
                                                    domains.end());
  }
  for (const auto& [cat, hosts] : mainland_exact) {
    snapshot->mainland_category_exact_hosts[cat].assign(hosts.begin(),
                                                        hosts.end());
  }
  return true;
}

bool IsValidGeoSiteReleaseSuccessor(std::string_view candidate_tag,
                                    std::string_view high_water_tag) {
  if (!IsValidUtcTag14(candidate_tag)) {
    return false;
  }
  if (high_water_tag.empty()) {
    return true;
  }
  return IsValidUtcTag14(high_water_tag) && candidate_tag >= high_water_tag;
}

bool ValidateGeoSiteChecksumFile(std::string_view checksum_text,
                                 std::string_view expected_database_sha256) {
  if (!IsLowerHex64(expected_database_sha256) || checksum_text.size() > 4096) {
    return false;
  }
  if (checksum_text.ends_with("\r\n")) {
    checksum_text.remove_suffix(2);
  } else if (checksum_text.ends_with('\n')) {
    checksum_text.remove_suffix(1);
  }
  const std::string expected_space =
      std::string(expected_database_sha256) + "  geosite.dat";
  const std::string expected_star =
      std::string(expected_database_sha256) + " *geosite.dat";
  return checksum_text == expected_space || checksum_text == expected_star;
}

bool IsSyntacticallyValidAutomaticRuleDomain(std::string_view host) {
  if (host.empty() || host.size() > 253 || host.find('.') == host.npos) {
    return false;
  }
  for (unsigned char ch : host) {
    if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '.' ||
          ch == '-')) {
      return false;
    }
  }
  std::string_view rest = host;
  std::string_view last_label;
  while (true) {
    const size_t dot = rest.find('.');
    const std::string_view part = rest.substr(0, dot);
    if (part.empty() || part.size() > 63 || part.front() == '-' ||
        part.back() == '-') {
      return false;
    }
    last_label = part;
    if (dot == std::string_view::npos) {
      break;
    }
    rest.remove_prefix(dot + 1);
  }
  for (unsigned char ch : last_label) {
    if (ch >= '0' && ch <= '9') {
      return false;
    }
  }
  for (std::string_view reserved :
       {"localhost", "local", "internal", "lan", "arpa", "test", "invalid",
        "example", "onion"}) {
    if (last_label == reserved) {
      return false;
    }
  }
  return true;
}

std::optional<CommunityGeoSiteSnapshot> DecodeOfficialGeoSiteDatabase(
    std::span<const uint8_t> database_bytes,
    std::string tag,
    std::string published_at,
    std::string raw_sha256) {
  if (database_bytes.empty() || database_bytes.size() > 16 * 1024 * 1024 ||
      !IsValidUtcTag14(tag) || !IsLowerHex64(raw_sha256)) {
    return std::nullopt;
  }

  std::map<std::string, std::vector<OverseasProjection>> projections_by_source;
  for (const auto& item : kOverseasProjections) {
    projections_by_source[std::string(item.source)].push_back(item);
  }

  ProtoWireReader root(database_bytes, 0, database_bytes.size());
  size_t budget = 4000000;
  std::set<std::string> seen_categories;
  bool has_positive = false;
  bool has_exclusions = false;
  std::vector<RawGeoRule> positive_rows;
  std::vector<RawGeoRule> exclusion_rows;
  std::vector<RawGeoRule> domestic_rows;
  std::map<MainlandCategory, std::set<std::string>> mainland_by_cat;
  std::map<MainlandCategory, std::set<std::string>> mainland_exact_by_cat;
  std::set<std::string> proven_projections;
  std::map<OverseasCategory, std::set<std::string>> proven_by_category;

  while (!root.Done()) {
    const auto field = root.Next(&budget);
    if (!field) {
      return std::nullopt;
    }
    if (field->number != 1) {
      if (!root.Skip(*field)) {
        return std::nullopt;
      }
      continue;
    }
    const auto msg = root.ReadMessage(*field);
    if (!msg) {
      return std::nullopt;
    }
    const auto name =
        PeekGroupName(database_bytes, msg->first, msg->second, budget);
    if (!name) {
      return std::nullopt;
    }
    std::string upper = *name;
    for (char& ch : upper) {
      ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
    }
    if (seen_categories.size() >= 4096 ||
        !seen_categories.insert(upper).second) {
      return std::nullopt;
    }

    if (upper == "GFWLIST-CN") {
      if (*name != upper ||
          !DecodeGeoGroup(database_bytes, msg->first, msg->second, &budget,
                          kGeoSitePositiveLimit, /*strict=*/true,
                          &positive_rows)) {
        return std::nullopt;
      }
      has_positive = true;
      continue;
    }
    if (upper == "GFWLIST-CN-EXCLUDE") {
      if (*name != upper ||
          !DecodeGeoGroup(database_bytes, msg->first, msg->second, &budget,
                          kGeoSiteExclusionLimit, /*strict=*/true,
                          &exclusion_rows)) {
        return std::nullopt;
      }
      has_exclusions = true;
      continue;
    }
    if (upper == "DOUBAN" || upper == "MEITUAN") {
      std::vector<RawGeoRule> group_rows;
      if (*name != upper ||
          !DecodeGeoGroup(database_bytes, msg->first, msg->second, &budget,
                          kGeoSiteDomesticLimit, /*strict=*/true,
                          &group_rows)) {
        return std::nullopt;
      }
      const MainlandCategory cat = upper == "DOUBAN"
                                       ? MainlandCategory::kDouban
                                       : MainlandCategory::kMeituan;
      for (auto& r : group_rows) {
        if (r.kind != 2 && r.kind != 3) {
          return std::nullopt;
        }
        if (IsSyntacticallyValidAutomaticRuleDomain(r.value)) {
          // Preserve the GeoSite match type: kind-2 is a suffix domain,
          // kind-3 an exact host that must not cover subdomains.
          (r.kind == 2 ? mainland_by_cat : mainland_exact_by_cat)[cat].insert(
              r.value);
        }
        domestic_rows.push_back(std::move(r));
      }
      continue;
    }
    const auto proj_it = projections_by_source.find(upper);
    if (proj_it != projections_by_source.end()) {
      std::vector<RawGeoRule> topic_rows;
      if (*name != upper ||
          !DecodeGeoGroup(database_bytes, msg->first, msg->second, &budget,
                          std::nullopt, /*strict=*/false, &topic_rows)) {
        return std::nullopt;
      }
      for (const auto& rule : topic_rows) {
        if (rule.has_opaque_attr || (rule.kind != 2 && rule.kind != 3)) {
          continue;
        }
        for (const OverseasProjection& cand : proj_it->second) {
          if (cand.host == rule.value ||
              (rule.kind == 2 && cand.host.size() > rule.value.size() &&
               cand.host.ends_with(rule.value) &&
               cand.host[cand.host.size() - rule.value.size() - 1] == '.')) {
            proven_projections.emplace(cand.host);
            proven_by_category[cand.category].emplace(cand.host);
          }
        }
      }
    }
  }

  if (!has_positive || !has_exclusions || domestic_rows.empty()) {
    return std::nullopt;
  }

  CommunityGeoSiteSnapshot snapshot;
  snapshot.tag = std::move(tag);
  snapshot.published_at = std::move(published_at);
  snapshot.raw_sha256 = std::move(raw_sha256);

  std::set<std::string> ov_dom, ov_full, ov_exc_dom, ov_exc_full;
  std::vector<std::string> ov_keywords;
  for (const auto& row : exclusion_rows) {
    if (row.kind == 1) {
      return std::nullopt;
    }
    if (row.kind == 0) {
      ov_keywords.push_back(row.value);
      if (row.value.starts_with('.') &&
          IsSyntacticallyValidAutomaticRuleDomain(row.value.substr(1))) {
        ov_exc_dom.insert(row.value.substr(1));
      }
    } else if (row.kind == 2 &&
               IsSyntacticallyValidAutomaticRuleDomain(row.value)) {
      ov_exc_dom.insert(row.value);
    } else if (row.kind == 3 &&
               IsSyntacticallyValidAutomaticRuleDomain(row.value)) {
      ov_exc_full.insert(row.value);
    }
  }

  auto keyword_excluded = [&](const std::string& host) {
    for (const auto& kw : ov_keywords) {
      if (host.find(kw) != std::string::npos) {
        return true;
      }
    }
    return false;
  };

  for (const auto& row : positive_rows) {
    if (row.kind == 2 && IsSyntacticallyValidAutomaticRuleDomain(row.value) &&
        !keyword_excluded(row.value)) {
      ov_dom.insert(row.value);
    } else if (row.kind == 3 &&
               IsSyntacticallyValidAutomaticRuleDomain(row.value) &&
               !keyword_excluded(row.value)) {
      ov_full.insert(row.value);
    }
  }
  for (const std::string& host : proven_projections) {
    if (IsSyntacticallyValidAutomaticRuleDomain(host) &&
        !keyword_excluded(host)) {
      ov_full.insert(host);
    }
  }

  std::set<std::string> cn_dom, cn_full;
  for (const auto& row : domestic_rows) {
    if (row.kind == 2 && IsSyntacticallyValidAutomaticRuleDomain(row.value)) {
      cn_dom.insert(row.value);
    } else if (row.kind == 3 &&
               IsSyntacticallyValidAutomaticRuleDomain(row.value)) {
      cn_full.insert(row.value);
    }
  }

  snapshot.mainland_to_overseas.proxy_domains.assign(ov_dom.begin(),
                                                     ov_dom.end());
  snapshot.mainland_to_overseas.exact_proxy_hosts.assign(ov_full.begin(),
                                                         ov_full.end());
  snapshot.mainland_to_overseas.direct_domains.assign(ov_exc_dom.begin(),
                                                      ov_exc_dom.end());
  snapshot.mainland_to_overseas.exact_direct_hosts.assign(ov_exc_full.begin(),
                                                          ov_exc_full.end());
  snapshot.overseas_to_mainland.proxy_domains.assign(cn_dom.begin(),
                                                     cn_dom.end());
  snapshot.overseas_to_mainland.exact_proxy_hosts.assign(cn_full.begin(),
                                                         cn_full.end());

  for (const auto& [cat, hosts] : proven_by_category) {
    std::vector<std::string> admitted_hosts;
    for (const std::string& host : hosts) {
      if (IsSyntacticallyValidAutomaticRuleDomain(host) &&
          !keyword_excluded(host) &&
          MatchesDomainOrExactInSortedVectors(
              host, snapshot.mainland_to_overseas.proxy_domains,
              snapshot.mainland_to_overseas.exact_proxy_hosts) &&
          !MatchesDomainOrExactInSortedVectors(
              host, snapshot.mainland_to_overseas.direct_domains,
              snapshot.mainland_to_overseas.exact_direct_hosts)) {
        admitted_hosts.push_back(host);
      }
    }
    if (!admitted_hosts.empty()) {
      snapshot.overseas_category_hosts[cat] = std::move(admitted_hosts);
    }
  }
  for (const auto& [cat, domains] : mainland_by_cat) {
    snapshot.mainland_category_domains[cat].assign(domains.begin(),
                                                   domains.end());
  }
  for (const auto& [cat, hosts] : mainland_exact_by_cat) {
    snapshot.mainland_category_exact_hosts[cat].assign(hosts.begin(),
                                                       hosts.end());
  }
  return snapshot;
}

bool IsValidGcsaRuleVersionHeader(std::string_view version_header) {
  return version_header.size() == 67 && version_header.starts_with("v1-") &&
         IsLowerHex64(version_header.substr(3));
}

std::optional<GcsaPortalRuleSnapshot> ParseAndVerifyGcsaPortalRules(
    std::string_view version_header,
    std::string_view raw_body,
    std::string_view body_sha256_hex,
    std::string updated_at) {
  if (!IsValidGcsaRuleVersionHeader(version_header) || raw_body.empty() ||
      raw_body.size() > kMaxGcsaRuleBytes || !raw_body.ends_with('\n') ||
      raw_body.find('|') != std::string_view::npos ||
      !IsLowerHex64(body_sha256_hex) ||
      body_sha256_hex != version_header.substr(3)) {
    return std::nullopt;
  }

  GcsaPortalRuleSnapshot snapshot;
  snapshot.version = std::string(version_header);
  snapshot.updated_at = std::move(updated_at);

  std::set<std::string> seen_entries;
  size_t pos = 0;
  size_t count = 0;
  while (pos < raw_body.size()) {
    const size_t nl = raw_body.find('\n', pos);
    if (nl == std::string_view::npos) {
      return std::nullopt;
    }
    const std::string_view line = raw_body.substr(pos, nl - pos);
    pos = nl + 1;
    if (line.size() < 2 || ++count > kMaxLinkV1Entries) {
      return std::nullopt;
    }
    const char prefix = line.front();
    const std::string_view host = line.substr(1);
    if ((prefix != '+' && prefix != '=' && prefix != '-' && prefix != '!') ||
        !IsSyntacticallyValidAutomaticRuleDomain(host) ||
        !seen_entries.emplace(line).second) {
      return std::nullopt;
    }
    switch (prefix) {
      case '+':
        snapshot.rules.proxy_domains.emplace_back(host);
        break;
      case '=':
        snapshot.rules.exact_proxy_hosts.emplace_back(host);
        break;
      case '-':
        snapshot.rules.direct_domains.emplace_back(host);
        break;
      case '!':
        snapshot.rules.exact_direct_hosts.emplace_back(host);
        break;
    }
  }

  if (snapshot.rules.TotalEntryCount() == 0) {
    return std::nullopt;
  }
  std::sort(snapshot.rules.proxy_domains.begin(),
            snapshot.rules.proxy_domains.end());
  std::sort(snapshot.rules.exact_proxy_hosts.begin(),
            snapshot.rules.exact_proxy_hosts.end());
  std::sort(snapshot.rules.direct_domains.begin(),
            snapshot.rules.direct_domains.end());
  std::sort(snapshot.rules.exact_direct_hosts.begin(),
            snapshot.rules.exact_direct_hosts.end());
  return snapshot;
}

std::string_view CustomRulesParseErrorToString(CustomRulesParseError error) {
  switch (error) {
    case CustomRulesParseError::kNone:
      return "none";
    case CustomRulesParseError::kEmpty:
      return "empty";
    case CustomRulesParseError::kTooLarge:
      return "too_large";
    case CustomRulesParseError::kTooManyEntries:
      return "too_many_entries";
    case CustomRulesParseError::kInvalidEncodingOrChar:
      return "invalid_char";
    case CustomRulesParseError::kInvalidSyntaxOrDomain:
      return "invalid_syntax_or_domain";
    case CustomRulesParseError::kDuplicateEntry:
      return "duplicate_entry";
  }
  return "invalid_syntax_or_domain";
}

CustomRulesParseResult ParseCustomLocalRules(
    std::string_view raw_text,
    AutomaticDomainValidator domain_validator,
    std::string_view file_name,
    std::string updated_at) {
  CustomRulesParseResult res;
  if (raw_text.size() > kMaxCustomImportedRuleBytes) {
    res.error = CustomRulesParseError::kTooLarge;
    return res;
  }
  if (raw_text.empty()) {
    res.error = CustomRulesParseError::kEmpty;
    return res;
  }
  if (raw_text.starts_with("\xEF\xBB\xBF")) {
    raw_text.remove_prefix(3);
  }
  for (unsigned char ch : raw_text) {
    if (ch == 0 || (ch < 0x20 && ch != '\n' && ch != '\r' && ch != '\t') ||
        ch == 0x7f) {
      res.error = CustomRulesParseError::kInvalidEncodingOrChar;
      return res;
    }
  }

  CustomImportedRuleSnapshot snap;
  snap.file_name = SanitizeLocalFileName(file_name);
  snap.updated_at = std::move(updated_at);
  snap.version = "local-" + FormatHex64Short(Fnv1a64(raw_text));

  std::set<std::string> seen_entries;
  size_t pos = 0;
  size_t line_no = 0;
  size_t entry_count = 0;
  while (pos <= raw_text.size()) {
    const size_t nl = raw_text.find('\n', pos);
    std::string_view line = (nl == std::string_view::npos)
                                ? raw_text.substr(pos)
                                : raw_text.substr(pos, nl - pos);
    ++line_no;
    if (!line.empty() && line.back() == '\r') {
      line.remove_suffix(1);
    }
    while (!line.empty() && (line.front() == ' ' || line.front() == '\t')) {
      line.remove_prefix(1);
    }
    while (!line.empty() && (line.back() == ' ' || line.back() == '\t')) {
      line.remove_suffix(1);
    }

    if (!line.empty() && line.front() != '#') {
      if (line.find('|') != std::string_view::npos) {
        res.error = CustomRulesParseError::kInvalidEncodingOrChar;
        res.error_line = line_no;
        return res;
      }
      if (line.size() < 2) {
        res.error = CustomRulesParseError::kInvalidSyntaxOrDomain;
        res.error_line = line_no;
        return res;
      }
      const char prefix = line.front();
      if (prefix != '+' && prefix != '=' && prefix != '-' && prefix != '!') {
        res.error = CustomRulesParseError::kInvalidSyntaxOrDomain;
        res.error_line = line_no;
        return res;
      }
      std::string host;
      host.reserve(line.size() - 1);
      for (unsigned char ch : line.substr(1)) {
        if (ch >= 'A' && ch <= 'Z') {
          host.push_back(static_cast<char>(ch - 'A' + 'a'));
        } else {
          host.push_back(static_cast<char>(ch));
        }
      }
      if (!IsSyntacticallyValidAutomaticRuleDomain(host) ||
          (domain_validator && !domain_validator(host))) {
        res.error = CustomRulesParseError::kInvalidSyntaxOrDomain;
        res.error_line = line_no;
        return res;
      }
      if (++entry_count > kMaxCustomImportedRuleEntries) {
        res.error = CustomRulesParseError::kTooManyEntries;
        res.error_line = line_no;
        return res;
      }
      std::string normalized_entry;
      normalized_entry.reserve(host.size() + 1);
      normalized_entry.push_back(prefix);
      normalized_entry += host;
      if (!seen_entries.insert(std::move(normalized_entry)).second) {
        res.error = CustomRulesParseError::kDuplicateEntry;
        res.error_line = line_no;
        return res;
      }
      switch (prefix) {
        case '+':
          snap.rules.proxy_domains.push_back(std::move(host));
          break;
        case '=':
          snap.rules.exact_proxy_hosts.push_back(std::move(host));
          break;
        case '-':
          snap.rules.direct_domains.push_back(std::move(host));
          break;
        case '!':
          snap.rules.exact_direct_hosts.push_back(std::move(host));
          break;
      }
    }

    if (nl == std::string_view::npos) {
      break;
    }
    pos = nl + 1;
  }

  if (entry_count == 0) {
    res.error = CustomRulesParseError::kEmpty;
    return res;
  }
  std::sort(snap.rules.proxy_domains.begin(), snap.rules.proxy_domains.end());
  std::sort(snap.rules.exact_proxy_hosts.begin(),
            snap.rules.exact_proxy_hosts.end());
  std::sort(snap.rules.direct_domains.begin(), snap.rules.direct_domains.end());
  std::sort(snap.rules.exact_direct_hosts.begin(),
            snap.rules.exact_direct_hosts.end());
  res.ok = true;
  res.snapshot = std::move(snap);
  return res;
}

MergedAutomaticRules MergeAutomaticRuleSources(
    NetworkRegion effective_region,
    bool community_enabled,
    const CommunityGeoSiteSnapshot& community_snapshot,
    bool gcsa_enabled,
    bool signed_in,
    const GcsaPortalRuleSnapshot* gcsa_snapshot,
    const std::set<std::string>& original_connection_sites,
    std::string_view portal_host,
    AutomaticDomainValidator domain_validator,
    const AutomaticDevAlphaRuleExtensions& extensions) {
  auto valid = [&](std::string_view candidate) {
    if (!IsSyntacticallyValidAutomaticRuleDomain(candidate)) {
      return false;
    }
    return !domain_validator || domain_validator(candidate);
  };

  // Hard channel gate: on Beta/Release (extensions.admitted == false),
  // per-category narrowing and custom local rules are unconditionally ignored.
  const CommunityRuleScope effective_scope =
      extensions.admitted ? extensions.community_scope
                          : CommunityRuleScope::kAll;
  const bool use_custom_rules = extensions.admitted &&
                                extensions.custom_rules_enabled &&
                                extensions.custom_snapshot != nullptr;

  MergedAutomaticRules out;
  std::set<std::string> base_proxy_dom, base_exact_proxy, base_direct_dom,
      base_exact_direct;
  std::set<std::string> custom_proxy_dom, custom_exact_proxy, custom_direct_dom,
      custom_exact_direct;

  auto absorb_into = [&](const AutomaticRuleSet& set,
                         std::set<std::string>* p_dom,
                         std::set<std::string>* p_exact,
                         std::set<std::string>* d_dom,
                         std::set<std::string>* d_exact, size_t* counter) {
    size_t added = 0;
    for (const auto& h : set.proxy_domains) {
      if (valid(h)) {
        p_dom->insert(h);
        ++added;
      }
    }
    for (const auto& h : set.exact_proxy_hosts) {
      if (valid(h)) {
        p_exact->insert(h);
        ++added;
      }
    }
    for (const auto& h : set.direct_domains) {
      if (valid(h)) {
        d_dom->insert(h);
        ++added;
      }
    }
    for (const auto& h : set.exact_direct_hosts) {
      if (valid(h)) {
        d_exact->insert(h);
        ++added;
      }
    }
    if (counter) {
      *counter += added;
    }
  };

  if (community_enabled) {
    if (effective_region == NetworkRegion::kMainlandChina) {
      if (effective_scope == CommunityRuleScope::kAll) {
        absorb_into(community_snapshot.mainland_to_overseas, &base_proxy_dom,
                    &base_exact_proxy, &base_direct_dom, &base_exact_direct,
                    &out.active_community_entries);
      } else {
        // Per-category narrows ONLY Community proxy entries; Community direct
        // exclusions remain active.
        for (OverseasCategory cat : extensions.overseas_categories) {
          const auto it = community_snapshot.overseas_category_hosts.find(cat);
          if (it != community_snapshot.overseas_category_hosts.end()) {
            for (const std::string& h : it->second) {
              if (valid(h) && base_exact_proxy.insert(h).second) {
                ++out.active_community_entries;
              }
            }
          }
        }
        for (const std::string& h :
             community_snapshot.mainland_to_overseas.direct_domains) {
          if (valid(h) && base_direct_dom.insert(h).second) {
            ++out.active_community_entries;
          }
        }
        for (const std::string& h :
             community_snapshot.mainland_to_overseas.exact_direct_hosts) {
          if (valid(h) && base_exact_direct.insert(h).second) {
            ++out.active_community_entries;
          }
        }
      }
    } else if (effective_region == NetworkRegion::kOutsideMainlandChina) {
      if (effective_scope == CommunityRuleScope::kAll) {
        absorb_into(community_snapshot.overseas_to_mainland, &base_proxy_dom,
                    &base_exact_proxy, &base_direct_dom, &base_exact_direct,
                    &out.active_community_entries);
      } else {
        for (MainlandCategory cat : extensions.mainland_categories) {
          const auto it =
              community_snapshot.mainland_category_domains.find(cat);
          if (it != community_snapshot.mainland_category_domains.end()) {
            for (const std::string& h : it->second) {
              if (valid(h) && base_proxy_dom.insert(h).second) {
                ++out.active_community_entries;
              }
            }
          }
          const auto exact_it =
              community_snapshot.mainland_category_exact_hosts.find(cat);
          if (exact_it !=
              community_snapshot.mainland_category_exact_hosts.end()) {
            for (const std::string& h : exact_it->second) {
              if (valid(h) && base_exact_proxy.insert(h).second) {
                ++out.active_community_entries;
              }
            }
          }
        }
      }
    }
  }

  // GCSA portal rules strictly require an authenticated portal session;
  // sign-out immediately excludes them even if the toggle pref remains true.
  if (gcsa_enabled && signed_in && gcsa_snapshot) {
    absorb_into(gcsa_snapshot->rules, &base_proxy_dom, &base_exact_proxy,
                &base_direct_dom, &base_exact_direct, &out.active_gcsa_entries);
  }

  if (use_custom_rules) {
    absorb_into(extensions.custom_snapshot->rules, &custom_proxy_dom,
                &custom_exact_proxy, &custom_direct_dom, &custom_exact_direct,
                &out.active_custom_entries);
    // Layer 7 Custom DIRECT also suppresses Layer 9 Base (Community/GCSA) PROXY.
    base_direct_dom.insert(custom_direct_dom.begin(), custom_direct_dom.end());
    base_exact_direct.insert(custom_exact_direct.begin(),
                             custom_exact_direct.end());
  }

  // Mandatory direct endpoints for local network region detection + per-site
  // "使用原有连接" overrides apply to BOTH base and custom tiers.
  auto add_mandatory_and_original_direct =
      [&](std::set<std::string>* d_dom, std::set<std::string>* d_exact) {
        for (std::string_view region_probe :
             {"ip.gcsa.com", "ip.erjinyi.com"}) {
          if (valid(region_probe)) {
            d_dom->emplace(region_probe);
          }
        }
        for (const std::string& raw_site : original_connection_sites) {
          const std::string normalized = NormalizeHost(raw_site);
          if (valid(normalized)) {
            d_dom->insert(normalized);
            d_exact->insert(normalized);
          }
        }
      };

  add_mandatory_and_original_direct(&base_direct_dom, &base_exact_direct);
  if (use_custom_rules) {
    add_mandatory_and_original_direct(&custom_direct_dom, &custom_exact_direct);
  }

  out.base_tier.proxy_domains.assign(base_proxy_dom.begin(),
                                     base_proxy_dom.end());
  out.base_tier.exact_proxy_hosts.assign(base_exact_proxy.begin(),
                                         base_exact_proxy.end());
  out.base_tier.direct_domains.assign(base_direct_dom.begin(),
                                      base_direct_dom.end());
  out.base_tier.exact_direct_hosts.assign(base_exact_direct.begin(),
                                          base_exact_direct.end());

  out.custom_tier.proxy_domains.assign(custom_proxy_dom.begin(),
                                       custom_proxy_dom.end());
  out.custom_tier.exact_proxy_hosts.assign(custom_exact_proxy.begin(),
                                           custom_exact_proxy.end());
  out.custom_tier.direct_domains.assign(custom_direct_dom.begin(),
                                        custom_direct_dom.end());
  out.custom_tier.exact_direct_hosts.assign(custom_exact_direct.begin(),
                                            custom_exact_direct.end());

  // Combined union summary for diagnostics/tests.
  std::set<std::string> union_p_dom = base_proxy_dom;
  union_p_dom.insert(custom_proxy_dom.begin(), custom_proxy_dom.end());
  std::set<std::string> union_p_exact = base_exact_proxy;
  union_p_exact.insert(custom_exact_proxy.begin(), custom_exact_proxy.end());
  out.merged.proxy_domains.assign(union_p_dom.begin(), union_p_dom.end());
  out.merged.exact_proxy_hosts.assign(union_p_exact.begin(),
                                      union_p_exact.end());
  out.merged.direct_domains = out.base_tier.direct_domains;
  out.merged.exact_direct_hosts = out.base_tier.exact_direct_hosts;

  const std::string clean_portal = NormalizeHost(portal_host);
  const std::string effective_portal =
      clean_portal.empty() ? "localhost" : clean_portal;

  std::string serialized_base =
      SerializeLinkV1Tier(out.base_tier, effective_portal);
  std::string serialized_custom =
      use_custom_rules ? SerializeLinkV1Tier(out.custom_tier, effective_portal)
                       : std::string();

  if (!serialized_base.empty()) {
    out.link_v1_serialized_rules.push_back(std::move(serialized_base));
  }
  if (!serialized_custom.empty()) {
    out.link_v1_serialized_rules.push_back(std::move(serialized_custom));
  }
  if (!out.link_v1_serialized_rules.empty()) {
    out.link_v1_serialized_rule = out.link_v1_serialized_rules.front();
  }
  return out;
}

AutomaticHostRouteDecision EvaluateAutomaticHostRoute(
    std::string_view raw_host,
    std::string_view portal_host,
    const std::set<std::string>& original_connection_sites,
    const MergedAutomaticRules& compiled) {
  const std::string host = NormalizeHost(raw_host);
  const std::string portal = NormalizeHost(portal_host);
  if (host.empty() || IsGlobalModeMandatoryBypassHost(host, portal) ||
      IsGlobalModeMandatoryBypassHost(host, "ip.gcsa.com") ||
      IsGlobalModeMandatoryBypassHost(host, "ip.erjinyi.com")) {
    return AutomaticHostRouteDecision::kDirectMandatoryBypass;
  }

  for (const std::string& orig : original_connection_sites) {
    const std::string clean_orig = NormalizeHost(orig);
    if (!clean_orig.empty() &&
        (host == clean_orig ||
         (host.size() > clean_orig.size() && host.ends_with(clean_orig) &&
          host[host.size() - clean_orig.size() - 1] == '.'))) {
      return AutomaticHostRouteDecision::kDirectPerSiteOriginal;
    }
  }

  // Layer 7 (DEV/Alpha Custom Import): Custom DIRECT > Custom PROXY, and
  // Custom PROXY overrides Layer 8 Community/GCSA DIRECT.
  if (MatchesDomainOrExactInSortedVectors(
          host, compiled.custom_tier.direct_domains,
          compiled.custom_tier.exact_direct_hosts)) {
    return AutomaticHostRouteDecision::kDirectRule;
  }
  if (MatchesDomainOrExactInSortedVectors(
          host, compiled.custom_tier.proxy_domains,
          compiled.custom_tier.exact_proxy_hosts)) {
    return AutomaticHostRouteDecision::kProxyRule;
  }

  // Layer 8 & 9 (Community / GCSA): DIRECT > PROXY.
  if (MatchesDomainOrExactInSortedVectors(
          host, compiled.base_tier.direct_domains,
          compiled.base_tier.exact_direct_hosts)) {
    return AutomaticHostRouteDecision::kDirectRule;
  }
  if (MatchesDomainOrExactInSortedVectors(
          host, compiled.base_tier.proxy_domains,
          compiled.base_tier.exact_proxy_hosts)) {
    return AutomaticHostRouteDecision::kProxyRule;
  }

  return AutomaticHostRouteDecision::kDirectUnmatched;
}

}  // namespace aegis_access
