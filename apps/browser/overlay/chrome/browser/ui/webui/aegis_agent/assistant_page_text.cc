// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis_agent/assistant_page_text.h"

#include <algorithm>
#include <cstdint>
#include <string_view>
#include <utility>
#include <vector>
#include "base/check.h"
#include "base/strings/string_number_conversions.h"
#include "base/memory/raw_ptr.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversion_utils.h"
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include "crypto/hash.h"

namespace aegis::assistant {
namespace {
constexpr size_t kInitialBytes = 48000;
constexpr size_t kScanBytes = 4 * 1024 * 1024;
constexpr size_t kExcerptBytes = 12000;
constexpr size_t kContextBytes = 1024;
struct FlatText {
  struct Heading {
    size_t start;
    size_t end;
    uint32_t level;  // 0 means the extractor did not provide a rank.
    size_t section;
  };
  struct Section {
    size_t start;
    uint32_t level;
    std::string title;
    bool title_truncated = false;
    size_t available_end = 0;
    std::string boundary;
    std::string anchor_fragment;
    bool containing_section = false;
  };
  std::string text;
  std::optional<std::pair<size_t, size_t>> preview;
  bool truncated = false;
  std::vector<Heading> headings;
  // Every real heading in traversal order, including empty/repeated headings.
  // A section starts before the separator preceding that heading, so empty
  // headings can share a byte position but always have different ordinals.
  std::vector<Section> sections;
};
bool Boundary(std::string_view text, size_t offset) {
  return offset == text.size() ||
      (static_cast<unsigned char>(text[offset]) & 0xc0) != 0x80;
}

bool ValidHeadingFragment(std::string_view fragment) {
  if (fragment.empty() || fragment.size() > 1536) return false;
  for (size_t i = 0; i < fragment.size(); ++i) {
    const char ch = fragment[i];
    if (ch == '%') {
      if (i + 2 >= fragment.size() || !base::IsHexDigit(fragment[i + 1]) ||
          !base::IsHexDigit(fragment[i + 2])) return false;
      i += 2;
    } else if (!base::IsAsciiAlphaNumeric(ch) &&
               std::string_view("-._~!()*/").find(ch) == std::string_view::npos) {
      return false;
    }
  }
  return true;
}
size_t End(std::string_view text, size_t end) {
  while (end && !Boundary(text, end)) --end;
  return end;
}
struct SearchText {
  std::string text;
  // One entry per normalized byte, followed by the original end sentinel.
  std::vector<uint32_t> offsets;
};
SearchText ForSearch(std::string_view text, size_t original_offset = 0) {
  SearchText result;
  result.text.reserve(text.size());
  result.offsets.reserve(text.size() + 1);
  for (size_t i = 0; i < text.size(); ++i) {
    const size_t start = i;
    base_icu::UChar32 point = static_cast<unsigned char>(text[i]);
    if (point >= 0x80) CHECK(base::ReadUnicodeCharacter(text, &i, &point));
    const bool whitespace = point < 0x80
        ? base::IsAsciiWhitespace(static_cast<char>(point))
        : base::IsUnicodeWhitespace(point);
    if (whitespace) {
      if (result.text.empty() || result.text.back() != ' ') {
        result.text.push_back(' ');
        result.offsets.push_back(static_cast<uint32_t>(original_offset + start));
      }
    } else {
      for (size_t byte = start; byte <= i; ++byte) {
        result.text.push_back(base::ToLowerASCII(text[byte]));
        result.offsets.push_back(static_cast<uint32_t>(original_offset + byte));
      }
    }
  }
  result.offsets.push_back(static_cast<uint32_t>(original_offset + text.size()));
  return result;
}
std::optional<FlatText> Flatten(
    const optimization_guide::proto::AnnotatedPageContent& page, size_t budget,
    bool bind_structure) {
  using namespace optimization_guide::proto;
  if (!page.has_root_node()) return std::nullopt;
  struct Node {
    raw_ptr<const ContentNode> node;
    std::optional<size_t> heading;
    bool main = false;
    bool preview_excluded = false;
    raw_ptr<const ContentNode> paragraph = nullptr;
  };
  std::vector<Node> pending{{&page.root_node(), std::nullopt}};
  FlatText result;
  std::optional<size_t> last_text_heading;
  const ContentNode* preview_paragraph = nullptr;
  bool preview_closed = false;
  size_t visited = 0;
  while (!pending.empty()) {
    auto [node, heading, main, preview_excluded, paragraph] = pending.back(); pending.pop_back();
    if (++visited > 100000) { result.truncated = true; break; }
    if (!node->has_content_attributes()) return std::nullopt;
    const auto& attributes = node->content_attributes();
    if (attributes.has_heading_level() &&
        (attributes.attribute_type() != CONTENT_ATTRIBUTE_HEADING ||
         attributes.heading_level() < 1 || attributes.heading_level() > 6))
      return std::nullopt;
    if (attributes.has_heading_anchor() &&
        (!attributes.has_heading_level() ||
         !ValidHeadingFragment(attributes.heading_anchor().fragment())))
      return std::nullopt;
    if (attributes.attribute_type() == CONTENT_ATTRIBUTE_FORM_CONTROL ||
        attributes.attribute_type() == CONTENT_ATTRIBUTE_IFRAME ||
        attributes.redaction_decision() != REDACTION_DECISION_NO_REDACTION_NECESSARY)
      continue;
    if (attributes.has_interaction_info() &&
        std::ranges::find(attributes.interaction_info().clickability_reasons(),
                         CLICKABILITY_REASON_EDITABLE) !=
            attributes.interaction_info().clickability_reasons().end()) continue;
    // Preview selection uses APC semantics without changing canonical text or
    // query offsets. It never crosses an excluded ancestor or invents a summary.
    for (const auto role : attributes.annotated_roles()) {
      main |= role == ANNOTATED_ROLE_MAIN || role == ANNOTATED_ROLE_ARTICLE;
      preview_excluded |= role == ANNOTATED_ROLE_HEADER || role == ANNOTATED_ROLE_NAV ||
          role == ANNOTATED_ROLE_SEARCH || role == ANNOTATED_ROLE_ASIDE || role == ANNOTATED_ROLE_FOOTER;
    }
    if (attributes.attribute_type() == CONTENT_ATTRIBUTE_PARAGRAPH) paragraph = node;
    if (attributes.attribute_type() == CONTENT_ATTRIBUTE_HEADING) {
      if (bind_structure) {
        heading = result.sections.size();
        result.sections.push_back({.start = result.text.size(),
                                   .level = attributes.heading_level()});
        if (attributes.has_heading_anchor()) {
          auto& section = result.sections.back();
          section.anchor_fragment = attributes.heading_anchor().fragment();
          section.containing_section = attributes.heading_anchor().containing_section();
        }
      }
    }
    if (attributes.attribute_type() == CONTENT_ATTRIBUTE_TEXT && attributes.has_text_data()) {
      const auto& value = attributes.text_data().text_content();
      if (!base::IsStringUTF8(value)) return std::nullopt;
      if (!value.empty()) {
        if (!result.text.empty() && result.text.size() < budget) result.text.push_back('\n');
        const size_t start = result.text.size();
        const size_t take = End(value, std::min(value.size(), budget - start));
        result.text.append(value, 0, take);
        const bool preview_candidate = take && main && !preview_excluded && paragraph;
        if (!preview_paragraph && preview_candidate) {
          preview_paragraph = paragraph;
          result.preview = std::pair(start, start + take);
        } else if (take && preview_paragraph && !preview_closed) {
          if (preview_candidate && preview_paragraph == paragraph) {
            result.preview->second = start + take;
          } else {
            // A preview is one contiguous safe range. Once foreign text has
            // intervened, returning to the same paragraph cannot bridge it.
            preview_closed = true;
          }
        }
        if (heading && take) {
          auto& section = result.sections[*heading];
          if (!section.title.empty() && section.title.size() < 600)
            section.title.push_back('\n');
          const size_t title_take = End(value, std::min(take, 600 - section.title.size()));
          section.title.append(value, 0, title_take);
          section.title_truncated |= title_take < value.size();
          if (last_text_heading == heading)
            result.headings.back().end = start + take;
          else
            result.headings.push_back(
                {start, start + take, section.level, *heading});
        }
        last_text_heading = heading;
        if (take < value.size()) { result.truncated = true; break; }
      }
    }
    if (result.text.size() >= budget) { result.truncated = true; break; }
    for (auto it = node->children_nodes().rbegin(); it != node->children_nodes().rend(); ++it)
      pending.push_back({&*it, heading, main, preview_excluded, paragraph});
  }
  // Monotone stack: an unknown rank might close any preceding open section.
  // Stop at that proved prefix instead of guessing that it is a subheading.
  std::vector<size_t> open;
  for (size_t i = 0; i < result.sections.size(); ++i) {
    auto& current = result.sections[i];
    while (!open.empty()) {
      auto& previous = result.sections[open.back()];
      if (current.level && previous.level && current.level > previous.level)
        break;
      previous.available_end = current.start;
      previous.boundary = current.level && previous.level ? "next-heading" : "unknown-heading";
      open.pop_back();
    }
    open.push_back(i);
  }
  for (size_t index : open) {
    auto& section = result.sections[index];
    section.available_end = result.text.size();
    section.boundary = result.truncated ? "scan-limit" :
        section.level ? "loaded-end" : "unknown-heading";
  }
  return result;
}

base::DictValue SectionValue(const FlatText& flat, size_t index) {
  const auto& section = flat.sections[index];
  const bool known = section.boundary == "next-heading" || section.boundary == "loaded-end";
  return base::DictValue().Set("index", static_cast<int>(index))
      .Set("start", static_cast<int>(section.start))
      .Set("end", known ? base::Value(static_cast<int>(section.available_end)) : base::Value())
      .Set("availableEnd", static_cast<int>(section.available_end))
      .Set("level", section.level ? base::Value(static_cast<int>(section.level)) : base::Value())
      .Set("title", section.title).Set("titleTruncated", section.title_truncated)
      .Set("boundary", section.boundary)
      .Set("anchor", section.anchor_fragment.empty() ? base::Value() :
          base::Value(base::DictValue().Set("fragment", section.anchor_fragment)
              .Set("containingSection", section.containing_section)));
}
}  // namespace

bool ValidPageTextQuery(const base::DictValue& query) {
  const auto* kind = query.FindString("kind");
  const auto offset = query.FindInt("offset");
  if (!kind || (*kind != "read" && *kind != "find" && *kind != "outline") || !offset || *offset < 0 ||
      *offset > static_cast<int>(kScanBytes)) return false;
  for (const auto item : query) {
    if (item.first != "kind" && item.first != "offset" && item.first != "contentVersion" &&
        !((*kind == "read" || *kind == "outline") && item.first == "sectionIndex") &&
        !(*kind == "find" && (item.first == "text" || item.first == "headingsOnly"))) return false;
  }
  if (query.contains("sectionIndex") &&
      (!query.FindInt("sectionIndex") || *query.FindInt("sectionIndex") < 0 ||
       *query.FindInt("sectionIndex") >= 100000)) return false;
  if (*kind == "outline" && *offset != 0) return false;
  if (query.contains("contentVersion")) {
    const auto* version = query.FindString("contentVersion");
    if (!version || version->size() != 64 || !std::ranges::all_of(*version, [](char c) {
      return base::IsHexDigit(c) && !base::IsAsciiUpper(c);
    })) return false;
  }
  if (*kind == "find") {
    const auto* text = query.FindString("text");
    if (!text || text->empty() || text->size() > 200 || !base::IsStringUTF8(*text) ||
        (query.contains("headingsOnly") && !query.FindBool("headingsOnly"))) return false;
  }
  return true;
}

std::optional<base::DictValue> ReadPageText(
    const optimization_guide::proto::AnnotatedPageContent& page,
    const base::DictValue* query, std::string& error) {
  if (query && !ValidPageTextQuery(*query)) { error = "protocol-error"; return std::nullopt; }
  auto flat = Flatten(page, query ? kScanBytes : kInitialBytes, query != nullptr);
  if (!flat) { error = "unsupported-page"; return std::nullopt; }
  if (!query) {
    std::string preview;
    if (flat->preview) {
      const auto [start, end] = *flat->preview;
      preview = flat->text.substr(start, End(std::string_view(flat->text).substr(start, end - start), std::min(size_t{1200}, end - start)));
    }
    return base::DictValue().Set("text", std::move(flat->text)).Set("truncated", flat->truncated).Set("preview", std::move(preview));
  }
  // Bind offsets and heading matches to the same text and heading classification.
  std::string identity = "page-read-v" + base::NumberToString(kPageReadVersion) + ":" +
      base::NumberToString(flat->text.size()) + ":" + flat->text +
      (flat->truncated ? ";truncated;" : ";complete;");
  for (const auto& [start, end, level, section] : flat->headings)
    identity += "\nH:" + base::NumberToString(start) + ":" +
        base::NumberToString(end) + ":" + base::NumberToString(level) + ":" + base::NumberToString(section);
  for (const auto& section : flat->sections)
    identity += "\nD:" + base::NumberToString(section.start) + ":" + base::NumberToString(section.level) + ":" +
        base::NumberToString(section.anchor_fragment.size()) + ":" + section.anchor_fragment + ":" +
        (section.containing_section ? "container" : "heading");
  const std::string version = base::ToLowerASCII(base::HexEncode(crypto::hash::Sha256(identity)));
  if (const auto* expected = query->FindString("contentVersion"); expected && *expected != version) {
    error = "stale-document"; return std::nullopt;
  }
  const size_t offset = static_cast<size_t>(*query->FindInt("offset"));
  if (offset > flat->text.size() || !Boundary(flat->text, offset)) { error = "protocol-error"; return std::nullopt; }
  const auto& kind = *query->FindString("kind");
  const bool finding = kind == "find";
  const bool outlining = kind == "outline";
  size_t end = flat->text.size();
  base::Value next;
  base::ListValue matches;
  base::ListValue sections;
  std::vector<size_t> matched_sections;
  base::ListValue heading_previews;
  bool heading_previews_truncated = false;
  base::Value next_section;
  std::string excerpt;
  int count = 0;
  size_t scope_start = 0, scope_end = flat->text.size();
  bool scope_known = !flat->truncated;
  bool scope_truncated = flat->truncated;
  if (outlining) {
    const size_t first = query->FindInt("sectionIndex").value_or(0);
    if (first > flat->sections.size()) { error = "protocol-error"; return std::nullopt; }
    const size_t last = std::min(first + 20, flat->sections.size());
    for (size_t i = first; i < last; ++i) sections.Append(SectionValue(*flat, i));
    if (last < flat->sections.size()) next_section = base::Value(static_cast<int>(last));
    count = static_cast<int>(flat->sections.size() - first);
  } else if (finding) {
    // Normalize only the requested suffix so a start inside a whitespace run
    // still refers to that exact original byte. Read text and hashes stay raw.
    const auto haystack = ForSearch(std::string_view(flat->text).substr(offset), offset);
    const auto needle = ForSearch(*query->FindString("text")).text;
    const bool headings_only = query->FindBool("headingsOnly").value_or(false);
    size_t heading_index = 0;
    size_t next_match = 0;
    for (size_t match = haystack.text.find(needle); match != std::string::npos;
         match = haystack.text.find(needle, next_match)) {
      next_match = match + needle.size();
      const size_t pos = haystack.offsets[match];
      const size_t match_end = haystack.offsets[match + needle.size()];
      while (heading_index < flat->headings.size() && flat->headings[heading_index].end <= pos) ++heading_index;
      const bool heading = heading_index < flat->headings.size() && flat->headings[heading_index].start <= pos &&
          match_end <= flat->headings[heading_index].end;
      if (headings_only && !heading) {
        // A filtered cross-boundary hit must not consume an overlapping valid
        // title hit. Accepted results retain the usual non-overlap behavior.
        next_match = match + 1;
        continue;
      }
      ++count;
      std::optional<size_t> section_index;
      if (heading) {
        const size_t section = flat->headings[heading_index].section;
        // Use the same owner-range check for snippet refs and previews.
        // Malformed nested headings may have title text outside their owner.
        if (pos >= flat->sections[section].start &&
            match_end <= flat->sections[section].available_end) {
          section_index = section;
          if (std::ranges::find(matched_sections, section) == matched_sections.end()) {
            if (matched_sections.size() < 20) {
              matched_sections.push_back(section);
              heading_previews.Append(base::DictValue()
                  .Set("sectionIndex", static_cast<int>(section))
                  .Set("offset", static_cast<int>(pos)));
            } else {
              heading_previews_truncated = true;
            }
          }
        }
      }
      if (matches.size() < 20) {
        size_t start = pos > 120 ? pos - 120 : 0;
        while (!Boundary(flat->text, start)) ++start;
        size_t finish = End(flat->text, std::min(flat->text.size(), start + 600));
        base::DictValue item = base::DictValue().Set("offset", static_cast<int>(pos)).Set("heading", heading)
            .Set("text", flat->text.substr(start, finish - start));
        if (section_index) item.Set("sectionIndex", static_cast<int>(*section_index));
        matches.Append(std::move(item));
      } else if (next.is_none()) next = base::Value(static_cast<int>(pos));
    }
    std::ranges::sort(matched_sections);
    for (size_t index : matched_sections) sections.Append(SectionValue(*flat, index));
  } else {
    if (const auto index = query->FindInt("sectionIndex")) {
      if (static_cast<size_t>(*index) >= flat->sections.size()) { error = "protocol-error"; return std::nullopt; }
      const auto& section = flat->sections[*index];
      scope_start = section.start; scope_end = section.available_end;
      scope_known = section.boundary == "next-heading" || section.boundary == "loaded-end";
      scope_truncated = section.boundary == "scan-limit";
      if (offset < scope_start || offset > scope_end) { error = "protocol-error"; return std::nullopt; }
      sections.Append(SectionValue(*flat, *index));
    }
    // A known nonempty range has no suffix starting at its exclusive end.
    // Reject it instead of returning partial + empty text + repeated context.
    // This does not claim any preceding bytes were delivered or understood.
    if (scope_known && scope_start < scope_end && offset == scope_end) {
      error = "range-exhausted";
      return std::nullopt;
    }
    end = End(flat->text, std::min(scope_end, offset + kExcerptBytes));
    excerpt = flat->text.substr(offset, end - offset);
    if (end < scope_end) next = base::Value(static_cast<int>(end));
  }
  base::DictValue view;
  view.Set("contentVersion", version); view.Set("totalBytes", static_cast<int>(flat->text.size()));
  view.Set("scanTruncated", flat->truncated); view.Set("offset", static_cast<int>(offset));
  view.Set("endOffset", static_cast<int>(end)); view.Set("nextOffset", std::move(next));
  view.Set("text", excerpt); view.Set("matches", std::move(matches)); view.Set("matchCount", count);
  view.Set("sections", std::move(sections)); view.Set("nextSectionIndex", std::move(next_section));
  if (finding) {
    view.Set("headingPreviews", std::move(heading_previews));
    view.Set("headingPreviewsTruncated", heading_previews_truncated);
  }
  // Complete describes this operation's supported scope, never all website
  // content, prior delivered ranges, or the model's comprehension.
  view.Set("status", (finding || outlining) ? (flat->truncated ? "truncated" :
      view.FindInt("nextOffset") || view.FindInt("nextSectionIndex") ? "partial" : "complete") :
      end < scope_end || scope_truncated ? "truncated" :
      !scope_known || offset != scope_start ? "partial" : "complete");
  if (!finding && !outlining && offset) {
    size_t start = offset > kContextBytes ? offset - kContextBytes : 0;
    while (!Boundary(flat->text, start)) ++start;
    view.Set("contextBefore", base::DictValue().Set("offset", static_cast<int>(start))
        .Set("endOffset", static_cast<int>(offset)).Set("text", flat->text.substr(start, offset - start)));
  }
  return base::DictValue().Set("text", std::move(excerpt))
      .Set("truncated", finding || outlining || end < scope_end || !scope_known).Set("page", std::move(view));
}
}  // namespace aegis::assistant
