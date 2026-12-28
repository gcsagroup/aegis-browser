// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis_agent/assistant_page_text.h"
#include <string>
#include <iostream>
#include <vector>
#include "base/command_line.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/string_util.h"
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace aegis::assistant {
namespace {
optimization_guide::proto::ContentNode* TextNode(
    optimization_guide::proto::ContentNode* parent, const std::string& text) {
  auto* node = parent->add_children_nodes();
  auto* attributes = node->mutable_content_attributes();
  attributes->set_attribute_type(optimization_guide::proto::CONTENT_ATTRIBUTE_TEXT);
  attributes->mutable_text_data()->set_text_content(text);
  return node;
}
base::DictValue PageQuery(const char* kind, int offset = 0) {
  return base::DictValue().Set("kind", kind).Set("offset", offset);
}
optimization_guide::proto::ContentNode* Heading(
    optimization_guide::proto::ContentNode* parent, int level, const std::string& title) {
  auto* node = parent->add_children_nodes();
  node->mutable_content_attributes()->set_attribute_type(optimization_guide::proto::CONTENT_ATTRIBUTE_HEADING);
  if (level) node->mutable_content_attributes()->set_heading_level(level);
  if (!title.empty()) TextNode(node, title);
  return node;
}
}

TEST(AssistantPageTextTest, FindsAfterPrefixAndDistinguishesRealHeadingFromContents) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  TextNode(root, "Directory: 15.5.9 Request Timeout");
  TextNode(root, std::string(100000, 'x'));
  auto* heading = root->add_children_nodes();
  heading->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
  TextNode(heading, "15.5.9 Request Timeout");
  TextNode(root, "Unique actual definition in the distant body.");
  std::string error;
  auto prefix = ReadPageText(page, nullptr, error); ASSERT_TRUE(prefix);
  EXPECT_TRUE(prefix->FindBool("truncated").value());
  EXPECT_EQ(prefix->FindString("text")->find("Unique actual"), std::string::npos);
  auto query = PageQuery("find").Set("text", "15.5.9").Set("headingsOnly", true);
  auto found = ReadPageText(page, &query, error); ASSERT_TRUE(found);
  const auto* view = found->FindDict("page"); ASSERT_TRUE(view);
  ASSERT_EQ(view->FindList("matches")->size(), 1u);
  const int offset = view->FindList("matches")->front().GetDict().FindInt("offset").value();
  EXPECT_GT(offset, 48000);
  query = PageQuery("read", offset).Set("contentVersion", *view->FindString("contentVersion"));
  auto body = ReadPageText(page, &query, error); ASSERT_TRUE(body);
  EXPECT_NE(body->FindString("text")->find("Unique actual definition"), std::string::npos);
}

// Read-v4 regressions, initially prepared against the unmodified v3 contract.
TEST(AssistantPageTextTest, HeadingPreviewsSurviveEarlierBodyMatchPage) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page;
  auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  std::string body;
  for (int i = 0; i < 25; ++i) body += "target ";
  TextNode(root, body);
  Heading(root, 2, "4.2 GET Rules");
  TextNode(root, "UNIQUE_OWNED_SECTION_BODY");
  Heading(root, 2, "4.3 Following Section");
  TextNode(root, "FOLLOWING_SECTION_BODY");
  const auto query = PageQuery("find").Set("text", "GET");
  std::string error;
  const auto found = ReadPageText(page, &query, error);
  ASSERT_TRUE(found);
  const auto* view = found->FindDict("page");
  ASSERT_TRUE(view);
  EXPECT_EQ(view->FindInt("matchCount").value(), 26);
  const auto* matches = view->FindList("matches");
  ASSERT_TRUE(matches);
  ASSERT_EQ(matches->size(), 20u);
  for (size_t i = 0; i < matches->size(); ++i) {
    EXPECT_FALSE((*matches)[i].GetDict().FindBool("heading").value());
    EXPECT_EQ((*matches)[i].GetDict().FindInt("offset").value(),
              3 + 7 * static_cast<int>(i));
  }
  EXPECT_EQ(view->FindInt("nextOffset").value(), 143);
  EXPECT_FALSE(view->FindBool("scanTruncated").value());
  // This assertion fails on the real v3 algorithm: the known heading is not
  // included merely because its literal hit occurs after twenty body hits.
  ASSERT_EQ(view->FindList("sections")->size(), 1u);
  const auto* previews = view->FindList("headingPreviews");
  ASSERT_TRUE(previews);
  ASSERT_EQ(previews->size(), 1u);
  EXPECT_FALSE(view->FindBool("headingPreviewsTruncated").value());
  const auto& preview = previews->front().GetDict();
  EXPECT_EQ(preview.FindInt("offset").value(), 180);
  const auto& section = view->FindList("sections")->front().GetDict();
  EXPECT_EQ(preview.FindInt("sectionIndex"), section.FindInt("index"));
  EXPECT_EQ(*section.FindString("title"), "4.2 GET Rules");
  auto read = PageQuery("read", section.FindInt("start").value())
                  .Set("sectionIndex", section.FindInt("index").value())
                  .Set("contentVersion", *view->FindString("contentVersion"));
  const auto actual = ReadPageText(page, &read, error);
  ASSERT_TRUE(actual);
  EXPECT_NE(actual->FindString("text")->find("UNIQUE_OWNED_SECTION_BODY"),
            std::string::npos);
  EXPECT_EQ(actual->FindString("text")->find("FOLLOWING_SECTION_BODY"),
            std::string::npos);
}

TEST(AssistantPageTextTest, HeadingPreviewsBoundDistinctSectionsNotTitleHits) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page;
  auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  std::string body;
  for (int i = 0; i < 25; ++i) body += "target ";
  TextNode(root, body);
  for (int i = 0; i < 25; ++i) {
    Heading(root, 2, "Part " + std::to_string(i) + " GET GET");
    TextNode(root, "SECTION_BODY");
  }
  const auto query = PageQuery("find").Set("text", "GET");
  std::string error;
  const auto found = ReadPageText(page, &query, error);
  ASSERT_TRUE(found);
  const auto* view = found->FindDict("page");
  ASSERT_TRUE(view);
  EXPECT_EQ(view->FindInt("matchCount").value(), 75);
  EXPECT_EQ(view->FindList("matches")->size(), 20u);
  EXPECT_EQ(view->FindInt("nextOffset").value(), 143);
  const auto* previews = view->FindList("headingPreviews");
  ASSERT_TRUE(previews);
  ASSERT_EQ(previews->size(), 20u);
  EXPECT_TRUE(view->FindBool("headingPreviewsTruncated").value());
  ASSERT_EQ(view->FindList("sections")->size(), 20u);
  for (size_t i = 0; i < previews->size(); ++i) {
    EXPECT_EQ((*previews)[i].GetDict().FindInt("sectionIndex").value(),
              static_cast<int>(i));
    EXPECT_EQ((*view->FindList("sections"))[i].GetDict()
                  .FindInt("index").value(), static_cast<int>(i));
  }
}

TEST(AssistantPageTextTest, HeadingPreviewOrderFollowsTextNotOwnerOrdinal) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page;
  auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  auto* parent = root->add_children_nodes();
  parent->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
  parent->mutable_content_attributes()->set_heading_level(1);
  TextNode(parent, "Parent prefix");
  Heading(parent, 2, "needle child");
  TextNode(parent, "needle parent suffix");
  std::string error;
  const auto query = PageQuery("find").Set("text", "needle");
  const auto found = ReadPageText(page, &query, error);
  ASSERT_TRUE(found);
  const auto* view = found->FindDict("page");
  const auto* previews = view->FindList("headingPreviews");
  ASSERT_TRUE(previews);
  ASSERT_EQ(previews->size(), 2u);
  EXPECT_EQ((*previews)[0].GetDict().FindInt("sectionIndex").value(), 1);
  EXPECT_EQ((*previews)[1].GetDict().FindInt("sectionIndex").value(), 0);
  EXPECT_LT((*previews)[0].GetDict().FindInt("offset").value(),
            (*previews)[1].GetDict().FindInt("offset").value());
  const auto* sections = view->FindList("sections");
  ASSERT_EQ(sections->size(), 2u);
  EXPECT_EQ((*sections)[0].GetDict().FindInt("index").value(), 0);
  EXPECT_EQ((*sections)[1].GetDict().FindInt("index").value(), 1);
  for (const char* kind : {"read", "outline"}) {
    const auto other_query = PageQuery(kind);
    const auto other = ReadPageText(page, &other_query, error);
    ASSERT_TRUE(other);
    EXPECT_FALSE(other->FindDict("page")->contains("headingPreviews"));
    EXPECT_FALSE(other->FindDict("page")->contains("headingPreviewsTruncated"));
  }
}

TEST(AssistantPageTextTest, HeadingPreviewsExcludeTextOutsideItsOwnerRange) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page;
  auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  auto* parent = Heading(root, 2, "Parent");
  Heading(parent, 1, "Earlier peer closes parent");
  TextNode(parent, "needle after the owner's known end");
  std::string error;
  const auto query = PageQuery("find").Set("text", "needle");
  const auto found = ReadPageText(page, &query, error);
  ASSERT_TRUE(found);
  const auto* view = found->FindDict("page");
  ASSERT_EQ(view->FindList("matches")->size(), 1u);
  const auto& match = view->FindList("matches")->front().GetDict();
  EXPECT_TRUE(match.FindBool("heading").value());
  EXPECT_FALSE(match.contains("sectionIndex"));
  EXPECT_TRUE(view->FindList("headingPreviews")->empty());
  EXPECT_TRUE(view->FindList("sections")->empty());
  EXPECT_FALSE(view->FindBool("headingPreviewsTruncated").value());
}

TEST(AssistantPageTextTest, UnicodePagingIsLosslessAndOldPositionsRejectChangedContent) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  std::string expected;
  for (int i = 0; i < 5000; ++i) expected += "中文🧭e\xcc\x81";
  auto* node = TextNode(root, expected);
  int offset = 0; std::string actual, version, error;
  for (int i = 0; i < 100; ++i) {
    auto query = PageQuery("read", offset);
    if (!version.empty()) query.Set("contentVersion", version);
    auto result = ReadPageText(page, &query, error); ASSERT_TRUE(result);
    const auto& text = *result->FindString("text"); EXPECT_TRUE(base::IsStringUTF8(text));
    EXPECT_LE(text.size(), 12000u); actual += text;
    const auto* view = result->FindDict("page"); ASSERT_TRUE(view);
    if (offset) {
      const auto* before = view->FindDict("contextBefore"); ASSERT_TRUE(before);
      const int start = before->FindInt("offset").value();
      EXPECT_EQ(before->FindInt("endOffset").value(), offset);
      EXPECT_LE(before->FindString("text")->size(), 1024u);
      EXPECT_TRUE(base::IsStringUTF8(*before->FindString("text")));
      EXPECT_EQ(*before->FindString("text"), expected.substr(start, offset - start));
    } else {
      EXPECT_FALSE(view->contains("contextBefore"));
    }
    version = *view->FindString("contentVersion");
    auto next = view->FindInt("nextOffset"); if (!next) break;
    EXPECT_GT(*next, offset); offset = *next;
  }
  EXPECT_EQ(actual, expected);
  auto eof_query = PageQuery("read", static_cast<int>(expected.size()));
  EXPECT_FALSE(ReadPageText(page, &eof_query, error));
  EXPECT_EQ(error, "range-exhausted");
  node->mutable_content_attributes()->mutable_text_data()->set_text_content("new content");
  auto query = PageQuery("read").Set("contentVersion", version);
  EXPECT_FALSE(ReadPageText(page, &query, error)); EXPECT_EQ(error, "stale-document");
}

TEST(AssistantPageTextTest, ScanLimitsAndExclusionsCannotBecomeWholePageAbsence) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  for (const auto type : {CONTENT_ATTRIBUTE_IFRAME, CONTENT_ATTRIBUTE_FORM_CONTROL}) {
    auto* excluded = root->add_children_nodes(); excluded->mutable_content_attributes()->set_attribute_type(type);
    TextNode(excluded, "PRIVATE-EXCLUDED");
  }
  TextNode(root, std::string(4 * 1024 * 1024 + 100, 'a') + "UNSCANNED-END");
  std::string error;
  auto query = PageQuery("find").Set("text", "PRIVATE-EXCLUDED");
  auto result = ReadPageText(page, &query, error); ASSERT_TRUE(result);
  const auto* view = result->FindDict("page"); ASSERT_TRUE(view);
  EXPECT_TRUE(view->FindBool("scanTruncated").value());
  EXPECT_EQ(view->FindInt("matchCount").value(), 0);
  query = PageQuery("find").Set("text", "UNSCANNED-END");
  result = ReadPageText(page, &query, error); ASSERT_TRUE(result);
  EXPECT_TRUE(result->FindDict("page")->FindBool("scanTruncated").value());
  EXPECT_EQ(result->FindDict("page")->FindInt("matchCount").value(), 0);
  EXPECT_FALSE(ValidPageTextQuery(PageQuery("read").Set("url", "https://unshared.test/")));
  EXPECT_FALSE(ValidPageTextQuery(PageQuery("find").Set("text", "")));
}

TEST(AssistantPageTextTest, HeadingMetadataCannotCollideWithLiteralBodyText) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent heading_page, text_page;
  auto* heading_root = heading_page.mutable_root_node();
  heading_root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
  TextNode(heading_root, "test");
  auto* text_root = text_page.mutable_root_node();
  text_root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  TextNode(text_root, "test\nH:0:4");
  auto query = PageQuery("read"); std::string error;
  auto first = ReadPageText(heading_page, &query, error), second = ReadPageText(text_page, &query, error);
  ASSERT_TRUE(first); ASSERT_TRUE(second);
  EXPECT_NE(*first->FindDict("page")->FindString("contentVersion"), *second->FindDict("page")->FindString("contentVersion"));
}

TEST(AssistantPageTextTest, HeadingOnlyCannotIncludeTheFollowingBody) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  auto* heading = root->add_children_nodes(); heading->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
  TextNode(heading, "Title"); TextNode(root, "secret");
  auto query = PageQuery("find").Set("text", "Title\nsecret").Set("headingsOnly", true);
  std::string error; auto found = ReadPageText(page, &query, error); ASSERT_TRUE(found);
  EXPECT_EQ(found->FindDict("page")->FindInt("matchCount").value(), 0);
}

TEST(AssistantPageTextTest, HeadingRankChangesInvalidatePositionsWithoutChangingText) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* heading = page.mutable_root_node();
  auto* attributes = heading->mutable_content_attributes();
  attributes->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
  attributes->set_heading_level(1);
  TextNode(heading, "Same visible title");
  std::string error; auto query = PageQuery("read");
  auto first = ReadPageText(page, &query, error); ASSERT_TRUE(first);
  const std::string version = *first->FindDict("page")->FindString("contentVersion");
  attributes->set_heading_level(2);
  auto second = ReadPageText(page, &query, error); ASSERT_TRUE(second);
  EXPECT_EQ(*first->FindString("text"), *second->FindString("text"));
  EXPECT_NE(version, *second->FindDict("page")->FindString("contentVersion"));
  query.Set("contentVersion", version);
  EXPECT_FALSE(ReadPageText(page, &query, error));
  EXPECT_EQ(error, "stale-document");
  query = PageQuery("read");
  attributes->clear_heading_level();
  EXPECT_TRUE(ReadPageText(page, &query, error));
  for (const uint32_t invalid : {0u, 7u}) {
    attributes->set_heading_level(invalid);
    EXPECT_FALSE(ReadPageText(page, &query, error));
  }
  attributes->set_heading_level(1);
  attributes->set_attribute_type(CONTENT_ATTRIBUTE_PARAGRAPH);
  EXPECT_FALSE(ReadPageText(page, &query, error));
}

TEST(AssistantPageTextTest, EmptyHeadingRankAlsoChangesTheStructureVersion) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  auto* attributes = root->add_children_nodes()->mutable_content_attributes();
  attributes->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
  attributes->set_heading_level(1);
  TextNode(root, "Unchanged body after an empty heading");
  std::string error; auto query = PageQuery("read");
  auto first = ReadPageText(page, &query, error); ASSERT_TRUE(first);
  const std::string version = *first->FindDict("page")->FindString("contentVersion");
  attributes->set_heading_level(2);
  auto second = ReadPageText(page, &query, error); ASSERT_TRUE(second);
  EXPECT_EQ(*first->FindString("text"), *second->FindString("text"));
  EXPECT_NE(version, *second->FindDict("page")->FindString("contentVersion"));
  query.Set("contentVersion", version);
  EXPECT_FALSE(ReadPageText(page, &query, error));
  EXPECT_EQ(error, "stale-document");
}

TEST(AssistantPageTextTest, WhitespaceSearchKeepsOriginalUtf8Coordinates) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  TextNode(root, "中文🧭");
  auto* heading = root->add_children_nodes();
  heading->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
  TextNode(heading, "15.5.9"); TextNode(heading, "Request\xc2\xa0\t"); TextNode(heading, "Timeout");
  const std::string expected = "中文🧭\n15.5.9\nRequest\xc2\xa0\t\nTimeout";
  auto query = PageQuery("find").Set("text", "15.5.9 REQUEST Timeout").Set("headingsOnly", true);
  std::string error; auto found = ReadPageText(page, &query, error); ASSERT_TRUE(found);
  const auto* view = found->FindDict("page"); ASSERT_TRUE(view);
  ASSERT_EQ(view->FindInt("matchCount").value(), 1);
  const int offset = view->FindList("matches")->front().GetDict().FindInt("offset").value();
  EXPECT_EQ(offset, static_cast<int>(std::string("中文🧭\n").size()));
  EXPECT_FALSE(view->contains("contextBefore"));
  query = PageQuery("read", offset).Set("contentVersion", *view->FindString("contentVersion"));
  auto read = ReadPageText(page, &query, error); ASSERT_TRUE(read);
  EXPECT_EQ(*read->FindString("text"), expected.substr(offset));
  EXPECT_EQ(*read->FindDict("page")->FindDict("contextBefore")->FindString("text"), expected.substr(0, offset));
}

TEST(AssistantPageTextTest, HeadingGroupingCannotJoinIndependentHeadingsOrBody) {
  using namespace optimization_guide::proto;
  std::vector<std::string> versions;
  std::string error;
  for (int kind = 0; kind < 3; ++kind) {
    AnnotatedPageContent page; auto* root = page.mutable_root_node();
    root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
    auto* first = root->add_children_nodes();
    first->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
    TextNode(first, "Title");
    auto* second = kind == 0 ? first : root;
    if (kind == 1) {
      second = root->add_children_nodes();
      second->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_HEADING);
    }
    TextNode(second, "secret");
    auto query = PageQuery("find").Set("text", "title secret").Set("headingsOnly", true);
    auto found = ReadPageText(page, &query, error); ASSERT_TRUE(found);
    const auto* view = found->FindDict("page"); ASSERT_TRUE(view);
    EXPECT_EQ(view->FindInt("matchCount").value(), kind == 0 ? 1 : 0);
    versions.push_back(*view->FindString("contentVersion"));
  }
  EXPECT_NE(versions[0], versions[1]); EXPECT_NE(versions[1], versions[2]);
}

TEST(AssistantPageTextTest, NormalizedSearchPaginationAndWhitespaceSuffixAreLossless) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  std::string text = "中文🧭"; std::vector<int> offsets;
  for (int i = 0; i < 27; ++i) {
    offsets.push_back(static_cast<int>(text.size())); text += "A\xc2\xa0\tB中|";
  }
  TextNode(root, text);
  auto query = PageQuery("find").Set("text", "a b");
  std::string error; auto found = ReadPageText(page, &query, error); ASSERT_TRUE(found);
  const auto* view = found->FindDict("page"); ASSERT_TRUE(view);
  EXPECT_EQ(view->FindInt("matchCount").value(), 27);
  ASSERT_EQ(view->FindList("matches")->size(), 20u);
  for (size_t i = 0; i < 20; ++i)
    EXPECT_EQ((*view->FindList("matches"))[i].GetDict().FindInt("offset").value(), offsets[i]);
  EXPECT_EQ(view->FindInt("nextOffset").value(), offsets[20]);
  query = PageQuery("find", offsets[20]).Set("text", "a b").Set("contentVersion", *view->FindString("contentVersion"));
  auto tail = ReadPageText(page, &query, error); ASSERT_TRUE(tail);
  const auto* tail_view = tail->FindDict("page");
  EXPECT_EQ(tail_view->FindInt("matchCount").value(), 7);
  for (size_t i = 0; i < 7; ++i)
    EXPECT_EQ((*tail_view->FindList("matches"))[i].GetDict().FindInt("offset").value(), offsets[i + 20]);
  EXPECT_FALSE(tail_view->FindInt("nextOffset"));
  // Starting at the tab inside NBSP+tab must not return the earlier NBSP byte.
  const int inside_run = offsets[0] + 3;
  query = PageQuery("find", inside_run).Set("text", " b");
  auto suffix = ReadPageText(page, &query, error); ASSERT_TRUE(suffix);
  EXPECT_EQ(suffix->FindDict("page")->FindList("matches")->front().GetDict().FindInt("offset").value(), inside_run);
}

TEST(AssistantPageTextTest, FilteredCrossBoundaryHitsCannotHideRealHeadings) {
  using namespace optimization_guide::proto;
  for (const std::string& word : {std::string("x"), std::string("目")}) {
    AnnotatedPageContent page; auto* root = page.mutable_root_node();
    root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
    for (int i = 0; i < 27; ++i) {
      TextNode(root, word);
      Heading(root, 2, word + " " + word);
      TextNode(root, "separator");
    }
    auto query = PageQuery("find").Set("text", word + " " + word)
        .Set("headingsOnly", true);
    std::string error; auto first = ReadPageText(page, &query, error);
    ASSERT_TRUE(first);
    const auto* view = first->FindDict("page");
    EXPECT_EQ(view->FindInt("matchCount").value(), 27);
    ASSERT_EQ(view->FindList("matches")->size(), 20u);
    ASSERT_EQ(view->FindList("sections")->size(), 20u);
    for (int i = 0; i < 20; ++i) {
      EXPECT_EQ((*view->FindList("matches"))[i].GetDict()
                    .FindInt("sectionIndex").value(), i);
    }
    query.Set("offset", view->FindInt("nextOffset").value());
    query.Set("contentVersion", *view->FindString("contentVersion"));
    auto tail = ReadPageText(page, &query, error); ASSERT_TRUE(tail);
    const auto* tail_view = tail->FindDict("page");
    EXPECT_EQ(tail_view->FindInt("matchCount").value(), 7);
    ASSERT_EQ(tail_view->FindList("matches")->size(), 7u);
    for (int i = 0; i < 7; ++i) {
      EXPECT_EQ((*tail_view->FindList("matches"))[i].GetDict()
                    .FindInt("sectionIndex").value(), i + 20);
    }
    EXPECT_FALSE(tail_view->FindInt("nextOffset"));
  }
}

TEST(AssistantPageTextTest, SearchDoesNotEraseNonWhitespaceOrFoldUnicodeLetters) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  TextNode(root, "A\xe2\x80\x8b" "B e\xcc\x81 É Title\xe2\x80\x83" "end");
  std::string error;
  for (const auto* needle : {"AB", "é"}) {
    auto query = PageQuery("find").Set("text", needle);
    auto found = ReadPageText(page, &query, error); ASSERT_TRUE(found);
    EXPECT_EQ(found->FindDict("page")->FindInt("matchCount").value(), 0);
  }
  auto query = PageQuery("find").Set("text", "title end");
  auto found = ReadPageText(page, &query, error); ASSERT_TRUE(found);
  EXPECT_EQ(found->FindDict("page")->FindInt("matchCount").value(), 1);
}

TEST(AssistantPageTextTest, SectionReadsIncludeSubheadingsButStopBeforeNextPeer) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  TextNode(root, "Contents: Arbitrary alpha");
  Heading(root, 2, "7.3 Arbitrary alpha"); TextNode(root, "Before child");
  Heading(root, 4, "Child"); TextNode(root, "Child conditions and exceptions");
  Heading(root, 2, "Next peer"); TextNode(root, "OUTSIDE SELECTED SECTION");
  std::string error;
  auto find = PageQuery("find").Set("text", "Arbitrary alpha").Set("headingsOnly", true);
  auto result = ReadPageText(page, &find, error); ASSERT_TRUE(result);
  const auto* view = result->FindDict("page");
  ASSERT_EQ(view->FindList("matches")->size(), 1u);
  ASSERT_EQ(view->FindList("sections")->size(), 1u);
  const auto& section = view->FindList("sections")->front().GetDict();
  EXPECT_EQ(section.FindString("boundary")->compare("next-heading"), 0);
  EXPECT_LT(*section.FindInt("start"), *view->FindList("matches")->front().GetDict().FindInt("offset"));
  auto read = PageQuery("read", *section.FindInt("start")).Set("sectionIndex", 0)
      .Set("contentVersion", *view->FindString("contentVersion"));
  auto body = ReadPageText(page, &read, error); ASSERT_TRUE(body);
  EXPECT_NE(body->FindString("text")->find("7.3 Arbitrary alpha"), std::string::npos);
  EXPECT_NE(body->FindString("text")->find("Child conditions and exceptions"), std::string::npos);
  EXPECT_EQ(body->FindString("text")->find("Next peer"), std::string::npos);
  EXPECT_EQ(*body->FindDict("page")->FindString("status"), "complete");
  EXPECT_FALSE(body->FindDict("page")->FindInt("nextOffset"));
  read.Set("offset", *section.FindInt("start") + 1);
  auto suffix = ReadPageText(page, &read, error); ASSERT_TRUE(suffix);
  EXPECT_EQ(*suffix->FindDict("page")->FindString("status"), "partial");
  read.Set("offset", *section.FindInt("end"));
  EXPECT_FALSE(ReadPageText(page, &read, error));
  EXPECT_EQ(error, "range-exhausted");
  // The next actual section ref is still valid; an exhausted ref must not
  // change the document/version or turn a suffix into full-scope coverage.
  read.Set("offset", *section.FindInt("start"));
  EXPECT_TRUE(ReadPageText(page, &read, error));
  read.Set("offset", *section.FindInt("end") + 1);
  EXPECT_FALSE(ReadPageText(page, &read, error));
}

TEST(AssistantPageTextTest, OutlinePaginationRetainsEmptyAndRepeatedHeadingsByOrdinal) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  for (int i = 0; i < 24; ++i) Heading(root, 2, "");
  Heading(root, 2, "Repeated"); Heading(root, 2, "Repeated");
  std::string error; auto query = PageQuery("outline");
  auto first = ReadPageText(page, &query, error); ASSERT_TRUE(first);
  const auto* view = first->FindDict("page");
  EXPECT_EQ(*view->FindInt("matchCount"), 26);
  ASSERT_EQ(view->FindList("sections")->size(), 20u);
  EXPECT_EQ(*view->FindInt("nextSectionIndex"), 20);
  EXPECT_EQ(*view->FindString("status"), "partial");
  for (int i = 0; i < 20; ++i) {
    const auto& section = (*view->FindList("sections"))[i].GetDict();
    EXPECT_EQ(*section.FindInt("index"), i); EXPECT_EQ(*section.FindInt("start"), 0);
    EXPECT_EQ(*section.FindInt("end"), 0);
  }
  query.Set("sectionIndex", 20);
  query.Set("contentVersion", *view->FindString("contentVersion"));
  auto tail = ReadPageText(page, &query, error); ASSERT_TRUE(tail);
  const auto* tail_view = tail->FindDict("page");
  ASSERT_EQ(tail_view->FindList("sections")->size(), 6u);
  EXPECT_EQ(*tail_view->FindList("sections")->front().GetDict().FindInt("index"), 20);
  EXPECT_EQ(*tail_view->FindList("sections")->back().GetDict().FindInt("index"), 25);
  EXPECT_FALSE(tail_view->FindInt("nextSectionIndex"));
  EXPECT_EQ(*tail_view->FindString("status"), "complete");
}

TEST(AssistantPageTextTest, UnknownRankAndScanLimitNeverClaimSectionCompletion) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  Heading(root, 1, "Known"); TextNode(root, "Proved prefix");
  Heading(root, 0, "Unknown rank"); TextNode(root, "CANNOT ASSIGN TO PREVIOUS");
  Heading(root, 1, "Next known"); TextNode(root, std::string(13000, 'x'));
  std::string error; auto outline = PageQuery("outline");
  auto found = ReadPageText(page, &outline, error); ASSERT_TRUE(found);
  const auto* view = found->FindDict("page");
  const auto& first = view->FindList("sections")->front().GetDict();
  EXPECT_TRUE(first.Find("end")->is_none());
  EXPECT_EQ(*first.FindString("boundary"), "unknown-heading");
  auto read = PageQuery("read", *first.FindInt("start")).Set("sectionIndex", 0)
      .Set("contentVersion", *view->FindString("contentVersion"));
  auto prefix = ReadPageText(page, &read, error); ASSERT_TRUE(prefix);
  EXPECT_EQ(*prefix->FindDict("page")->FindString("status"), "partial");
  EXPECT_EQ(prefix->FindString("text")->find("Unknown rank"), std::string::npos);
  const auto& last = view->FindList("sections")->back().GetDict();
  read.Set("offset", *last.FindInt("start"));
  read.Set("sectionIndex", 2);
  auto chunk = ReadPageText(page, &read, error); ASSERT_TRUE(chunk);
  const auto* chunk_view = chunk->FindDict("page");
  EXPECT_EQ(*chunk_view->FindString("status"), "truncated");
  ASSERT_TRUE(chunk_view->FindInt("nextOffset"));
  read.Set("offset", *chunk_view->FindInt("nextOffset"));
  auto final_chunk = ReadPageText(page, &read, error); ASSERT_TRUE(final_chunk);
  EXPECT_EQ(*final_chunk->FindDict("page")->FindString("status"), "partial");
  TextNode(root, std::string(4 * 1024 * 1024, 'y'));
  auto scanned = ReadPageText(page, &outline, error); ASSERT_TRUE(scanned);
  const auto& limited = scanned->FindDict("page")->FindList("sections")->back().GetDict();
  EXPECT_TRUE(limited.Find("end")->is_none()); EXPECT_EQ(*limited.FindString("boundary"), "scan-limit");
}

TEST(AssistantPageTextTest, SectionPagingPreservesEveryUtf8ByteAndNeverCrossesItsKnownEnd) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  Heading(root, 1, "Parent"); Heading(root, 2, "指定章节🧭");
  std::string paragraph;
  for (int i = 0; i < 3000; ++i) paragraph += "中文🧭e\xcc\x81";
  TextNode(root, paragraph); Heading(root, 2, "Next"); TextNode(root, "NOT IN CHAPTER");
  std::string error; auto outline = PageQuery("outline");
  auto index = ReadPageText(page, &outline, error); ASSERT_TRUE(index);
  const auto* view = index->FindDict("page");
  const auto& section = (*view->FindList("sections"))[1].GetDict();
  const int start = *section.FindInt("start"), end = *section.FindInt("end");
  auto all_query = PageQuery("read");
  std::string complete;
  for (int offset = 0;;) {
    all_query.Set("offset", offset);
    auto part = ReadPageText(page, &all_query, error); ASSERT_TRUE(part);
    complete += *part->FindString("text");
    auto next = part->FindDict("page")->FindInt("nextOffset"); if (!next) break;
    offset = *next;
  }
  auto read = PageQuery("read", start).Set("sectionIndex", 1)
      .Set("contentVersion", *view->FindString("contentVersion"));
  std::string delivered;
  for (;;) {
    auto part = ReadPageText(page, &read, error); ASSERT_TRUE(part);
    const auto* range = part->FindDict("page");
    EXPECT_TRUE(base::IsStringUTF8(*part->FindString("text")));
    EXPECT_LE(*range->FindInt("endOffset"), end);
    delivered += *part->FindString("text");
    auto next = range->FindInt("nextOffset"); if (!next) {
      EXPECT_EQ(*range->FindString("status"), "partial"); break;
    }
    EXPECT_EQ(*range->FindString("status"), "truncated"); read.Set("offset", *next);
  }
  EXPECT_EQ(delivered, complete.substr(start, end - start));
  EXPECT_EQ(delivered.find("NOT IN CHAPTER"), std::string::npos);
}
TEST(AssistantPageTextTest, HeadingAnchorIdentityChangesInvalidateOldRanges) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page;
  auto* root = page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  auto* heading = Heading(root, 2, "Same heading");
  auto* anchor = heading->mutable_content_attributes()->mutable_heading_anchor();
  anchor->set_fragment("first%3Apart");
  TextNode(root, "SAME EVIDENCE");
  std::string error;
  auto outline_query = PageQuery("outline");
  auto outline = ReadPageText(page, &outline_query, error); ASSERT_TRUE(outline);
  const auto& section = outline->FindDict("page")->FindList("sections")->front().GetDict();
  ASSERT_TRUE(section.FindDict("anchor"));
  EXPECT_EQ(*section.FindDict("anchor")->FindString("fragment"), "first%3Apart");
  EXPECT_FALSE(*section.FindDict("anchor")->FindBool("containingSection"));
  auto read = PageQuery("read").Set("sectionIndex", 0)
      .Set("contentVersion", *outline->FindDict("page")->FindString("contentVersion"));
  anchor->set_fragment("changed-target");
  EXPECT_FALSE(ReadPageText(page, &read, error));
  EXPECT_EQ(error, "stale-document");
  anchor->set_fragment("first%3Apart"); anchor->set_containing_section(true);
  EXPECT_FALSE(ReadPageText(page, &read, error));
  EXPECT_EQ(error, "stale-document");
  read.Remove("contentVersion");
  auto current = ReadPageText(page, &read, error); ASSERT_TRUE(current);
  EXPECT_NE(current->FindString("text")->find("SAME EVIDENCE"), std::string::npos);
  EXPECT_TRUE(*current->FindDict("page")->FindList("sections")->front()
                   .GetDict().FindDict("anchor")->FindBool("containingSection"));
}

TEST(AssistantPageTextTest, InvalidHeadingAnchorMetadataIsNotEvidence) {
  using namespace optimization_guide::proto;
  for (const auto& fragment : {std::string(), std::string("bad%Q0"),
                               std::string("https://other.test/"),
                               std::string("raw:~:text=x"), std::string(1537, 'x')}) {
    AnnotatedPageContent page;
    auto* root = page.mutable_root_node();
    root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
    auto* heading = Heading(root, 2, "Heading");
    heading->mutable_content_attributes()->mutable_heading_anchor()->set_fragment(fragment);
    auto query = PageQuery("outline"); std::string error;
    EXPECT_FALSE(ReadPageText(page, &query, error));
    EXPECT_EQ(error, "unsupported-page");
  }
}
}  // namespace aegis::assistant

// Test-only stdin seam: public HTML fixtures can exercise the exact native query
// implementation. It does not replace Chromium APC extraction or grant checks.
int main(int argc, char** argv) {
  base::CommandLine::Init(argc, argv);
  if (base::CommandLine::ForCurrentProcess()->HasSwitch("fixture")) {
    std::string raw, line;
    while (std::getline(std::cin, line)) {
      raw += line;
      if (raw.size() > 8 * 1024 * 1024) return 2;
    }
    auto input = base::JSONReader::Read(raw, base::JSON_PARSE_RFC);
    if (!input || !input->is_dict()) return 2;
    const auto* nodes = input->GetDict().FindList("nodes"); if (!nodes) return 2;
    optimization_guide::proto::AnnotatedPageContent page;
    auto* root = page.mutable_root_node();
    root->mutable_content_attributes()->set_attribute_type(optimization_guide::proto::CONTENT_ATTRIBUTE_ROOT);
    for (const auto& value : *nodes) {
      if (!value.is_dict() || !value.GetDict().FindString("text")) return 2;
      auto* parent = root;
      if (value.GetDict().FindBool("heading").value_or(false)) {
        parent = root->add_children_nodes();
        parent->mutable_content_attributes()->set_attribute_type(optimization_guide::proto::CONTENT_ATTRIBUTE_HEADING);
        if (const auto level = value.GetDict().FindInt("level"))
          parent->mutable_content_attributes()->set_heading_level(*level);
        if (const auto* anchor = value.GetDict().FindDict("anchor")) {
          const auto* fragment = anchor->FindString("fragment");
          const auto container = anchor->FindBool("containingSection");
          if (!fragment || !container) return 2;
          auto* data = parent->mutable_content_attributes()->mutable_heading_anchor();
          data->set_fragment(*fragment); data->set_containing_section(*container);
        }
      }
      aegis::assistant::TextNode(parent, *value.GetDict().FindString("text"));
    }
    std::string error;
    auto result = aegis::assistant::ReadPageText(page, input->GetDict().FindDict("query"), error);
    base::Value output(result ? std::move(*result) : base::DictValue().Set("error", error));
    output.GetDict().Set("pageReadVersion", aegis::assistant::kPageReadVersion);
    auto encoded = base::WriteJson(output); if (!encoded) return 2;
    std::cout << *encoded << std::endl; return 0;
  }
  testing::InitGoogleTest(&argc, argv);
  return RUN_ALL_TESTS();
}

namespace aegis::assistant {
TEST(AssistantPageTextTest, SemanticPreviewKeepsCanonicalNavigationOffsetsAndExcludesPrivateSubtrees) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root=page.mutable_root_node();
  root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  auto* nav=root->add_children_nodes(); nav->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_CONTAINER);
  nav->mutable_content_attributes()->add_annotated_roles(ANNOTATED_ROLE_NAV); TextNode(nav,"Menu Sign In Close");
  auto* main=root->add_children_nodes(); main->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_CONTAINER);
  main->mutable_content_attributes()->add_annotated_roles(ANNOTATED_ROLE_MAIN);
  Heading(main,1,"Real article title");
  auto* private_node=main->add_children_nodes(); private_node->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_FORM_CONTROL);
  auto* private_p=private_node->add_children_nodes(); private_p->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_PARAGRAPH); TextNode(private_p,"PRIVATE_FORM_VALUE");
  auto* paragraph=main->add_children_nodes(); paragraph->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_PARAGRAPH);
  TextNode(paragraph,"Actual article paragraph "); TextNode(paragraph,"continues across nodes.");
  std::string error; const auto first=ReadPageText(page,nullptr,error); ASSERT_TRUE(first);
  const auto* text=first->FindString("text"); ASSERT_TRUE(text);
  EXPECT_TRUE(text->starts_with("Menu Sign In Close")); EXPECT_EQ(std::string::npos,text->find("PRIVATE_FORM_VALUE"));
  const auto* preview=first->FindString("preview"); ASSERT_TRUE(preview);
  EXPECT_EQ("Actual article paragraph \ncontinues across nodes.",*preview);
  EXPECT_NE(std::string::npos,text->find(*preview));
  const auto query=PageQuery("read"); const auto read=ReadPageText(page,&query,error); ASSERT_TRUE(read);
  EXPECT_EQ(*text,*read->FindString("text")); EXPECT_FALSE(read->contains("preview"));
}
TEST(AssistantPageTextTest, NoArticleSemanticsMeansNoInventedPreview) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page; auto* root=page.mutable_root_node(); root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  TextNode(root,"Ordinary application page controls"); std::string error;
  const auto first=ReadPageText(page,nullptr,error); ASSERT_TRUE(first);
  EXPECT_EQ("",*first->FindString("preview")); EXPECT_EQ("Ordinary application page controls",*first->FindString("text"));
}
}  // namespace aegis::assistant

namespace aegis::assistant {
TEST(AssistantPageTextTest, NestedExcludedParagraphCannotBridgeThePreviewAcrossNavigation) {
  using namespace optimization_guide::proto;
  AnnotatedPageContent page;auto* root=page.mutable_root_node();root->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_ROOT);
  auto* main=root->add_children_nodes();main->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_CONTAINER);main->mutable_content_attributes()->add_annotated_roles(ANNOTATED_ROLE_MAIN);
  auto* outer=main->add_children_nodes();outer->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_PARAGRAPH);TextNode(outer,"Safe article prefix");
  auto* nav=outer->add_children_nodes();nav->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_CONTAINER);nav->mutable_content_attributes()->add_annotated_roles(ANNOTATED_ROLE_NAV);
  auto* inner=nav->add_children_nodes();inner->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_PARAGRAPH);TextNode(inner,"EXCLUDED_NAVIGATION");
  TextNode(outer,"Safe article suffix");
  auto* footer=main->add_children_nodes();footer->mutable_content_attributes()->set_attribute_type(CONTENT_ATTRIBUTE_CONTAINER);footer->mutable_content_attributes()->add_annotated_roles(ANNOTATED_ROLE_FOOTER);TextNode(footer,"Footer");
  std::string error;const auto first=ReadPageText(page,nullptr,error);ASSERT_TRUE(first);
  EXPECT_EQ("Safe article prefix",*first->FindString("preview"));
  EXPECT_NE(std::string::npos,first->FindString("text")->find("EXCLUDED_NAVIGATION"));
  const auto query=PageQuery("read");const auto read=ReadPageText(page,&query,error);ASSERT_TRUE(read);
  EXPECT_EQ(*first->FindString("text"),*read->FindString("text"));
}
}  // namespace aegis::assistant
