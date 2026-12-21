// Copyright 2026 GCSA

#include "chrome/browser/ui/webui/aegis_agent/assistant_tab_data.h"

#include <map>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/test/bind.h"
#include "base/json/json_writer.h"
#include "base/test/scoped_command_line.h"
#include "base/values.h"
#include "chrome/test/base/chrome_render_view_host_test_harness.h"
#include "content/public/browser/web_contents.h"
#include "content/public/test/web_contents_tester.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace aegis::assistant {
namespace {
using RestoreData = std::map<std::string, std::string>;

RestoreData Record(const std::string& session) {
  base::DictValue value;
  value.Set("version", 1);
  value.Set("sessionId", session);
  return {{AssistantTabData::kRestoreDataKey, base::WriteJson(value).value()}};
}

class AssistantTabRestoreDataTest : public ChromeRenderViewHostTestHarness {
 public:
  void SetUp() override {
    ChromeRenderViewHostTestHarness::SetUp();
    command_line_.GetProcessCommandLine()->AppendSwitchASCII(
        "aegis-assistant-native-channel", "stdio-v2");
  }
 protected:
  base::test::ScopedCommandLine command_line_;
};

TEST_F(AssistantTabRestoreDataTest, NewConversationPublishesOneCompleteMetadataChange) {
  auto* data = AssistantTabData::GetOrCreateForWebContents(web_contents());
  data->SetBinding("X"); data->SetShared("X", true); data->SetShared("Z", true);
  int notifications = 0;
  auto observer = data->Observe(base::BindLambdaForTesting([&] {
    ++notifications;
    EXPECT_EQ("Y", data->binding());
    EXPECT_FALSE(data->shared().contains("X"));
    EXPECT_TRUE(data->shared().contains("Y"));
    EXPECT_TRUE(data->shared().contains("Z"));
  }));
  data->StartConversation("Y");
  EXPECT_EQ(1, notifications);
}

TEST_F(AssistantTabRestoreDataTest, RoundTripRestoresOnlyCIDBeforeNavigation) {
  auto* source = AssistantTabData::GetOrCreateForWebContents(web_contents());
  AssistantTabData::Creation creation;
  creation.kind = "user-link";
  creation.user_initiated = true;
  creation.source_tab_id = "old-tab";
  creation.source_session_id = "old-source-chat";
  source->SetCreation(std::move(creation));
  source->SetBinding("saved-chat");
  source->SetShared("saved-chat", true);
  source->SetShared("another-chat", true);
  RestoreData saved{{"other-feature", "untouched"}};
  AssistantTabData::PopulateRestoreData(web_contents(), saved);
  EXPECT_EQ("untouched", saved.at("other-feature"));
  auto value = base::JSONReader::ReadDict(
      saved.at(AssistantTabData::kRestoreDataKey), base::JSON_PARSE_RFC);
  ASSERT_TRUE(value);
  EXPECT_EQ(2u, value->size());
  EXPECT_EQ(1, value->FindInt("version"));
  ASSERT_TRUE(value->FindString("sessionId"));
  EXPECT_EQ("saved-chat", *value->FindString("sessionId"));

  auto target = CreateTestWebContents();
  const GURL initial_url = target->GetLastCommittedURL();
  ASSERT_TRUE(AssistantTabData::RestoreFromData(target.get(), saved));
  auto* restored = AssistantTabData::FromWebContents(target.get());
  ASSERT_TRUE(restored);
  EXPECT_EQ("saved-chat", restored->binding());
  EXPECT_EQ("history", restored->creation().kind);
  EXPECT_TRUE(restored->shared().empty());
  EXPECT_TRUE(restored->creation().source_tab_id.empty());
  EXPECT_TRUE(restored->creation().source_session_id.empty());
  EXPECT_EQ(initial_url, target->GetLastCommittedURL());
}

TEST_F(AssistantTabRestoreDataTest, SameURLKeepsDistinctConversationCorrelations) {
  auto a = CreateTestWebContents();
  auto b = CreateTestWebContents();
  const GURL same_url("https://example.test/same");
  content::WebContentsTester::For(a.get())->NavigateAndCommit(same_url);
  content::WebContentsTester::For(b.get())->NavigateAndCommit(same_url);
  AssistantTabData::GetOrCreateForWebContents(a.get())->SetBinding("chat_A");
  AssistantTabData::GetOrCreateForWebContents(b.get())->SetBinding("chat_B");
  RestoreData saved_a, saved_b;
  AssistantTabData::PopulateRestoreData(a.get(), saved_a);
  AssistantTabData::PopulateRestoreData(b.get(), saved_b);
  EXPECT_NE(saved_a, saved_b);
  a.reset(); b.reset();
  auto restored_a = CreateTestWebContents();
  auto restored_b = CreateTestWebContents();
  ASSERT_TRUE(AssistantTabData::RestoreFromData(restored_a.get(), saved_a));
  ASSERT_TRUE(AssistantTabData::RestoreFromData(restored_b.get(), saved_b));
  EXPECT_EQ("chat_A", AssistantTabData::FromWebContents(restored_a.get())->binding());
  EXPECT_EQ("chat_B", AssistantTabData::FromWebContents(restored_b.get())->binding());
}

TEST_F(AssistantTabRestoreDataTest, DisabledModeDoesNotReadOrWriteRestoreState) {
  command_line_.GetProcessCommandLine()->RemoveSwitch("aegis-assistant-native-channel");
  auto saved = Record("old-chat");
  const auto original = saved;
  AssistantTabData::GetOrCreateForWebContents(web_contents())->SetBinding("current-chat");
  AssistantTabData::PopulateRestoreData(web_contents(), saved);
  EXPECT_EQ(original, saved);
  auto target = CreateTestWebContents();
  EXPECT_FALSE(AssistantTabData::RestoreFromData(target.get(), saved));
  EXPECT_FALSE(AssistantTabData::FromWebContents(target.get()));
  command_line_.GetProcessCommandLine()->AppendSwitchASCII(
      "aegis-assistant-native-channel", "stdio-v1");
  EXPECT_FALSE(AssistantTabData::RestoreFromData(target.get(), saved));
  EXPECT_FALSE(AssistantTabData::FromWebContents(target.get()));
}

TEST_F(AssistantTabRestoreDataTest, RejectsMalformedVersionedRecordsWithoutCreatingState) {
  const std::vector<std::string> invalid = {
      "", "null", "[]", "{}", "{\"version\":1}",
      "{\"version\":2,\"sessionId\":\"chat\"}",
      "{\"version\":\"1\",\"sessionId\":\"chat\"}",
      "{\"version\":1,\"sessionId\":1}",
      "{\"version\":1,\"sessionId\":\"\"}",
      "{\"version\":1,\"sessionId\":\"bad/value\"}",
      "{\"version\":1,\"sessionId\":\"bad\\nvalue\"}",
      "{\"version\":1,\"sessionId\":\"chat\",\"sharedSessionIds\":[\"chat\"]}",
      "{\"version\":1,\"sessionId\":\"chat\",\"url\":\"https://example.test\"}",
      std::string(257, ' '),
      Record(std::string(161, 'x')).at(AssistantTabData::kRestoreDataKey),
  };
  for (const auto& value : invalid) {
    SCOPED_TRACE(value.size());
    auto target = CreateTestWebContents();
    EXPECT_FALSE(AssistantTabData::RestoreFromData(
        target.get(), {{AssistantTabData::kRestoreDataKey, value}}));
    EXPECT_FALSE(AssistantTabData::FromWebContents(target.get()));
  }
  auto target = CreateTestWebContents();
  EXPECT_FALSE(AssistantTabData::RestoreFromData(target.get(), {}));
  EXPECT_FALSE(AssistantTabData::FromWebContents(target.get()));
}

TEST_F(AssistantTabRestoreDataTest, NeverOverwritesExistingBindingOrCreationFacts) {
  auto* existing = AssistantTabData::GetOrCreateForWebContents(web_contents());
  existing->SetBinding("current-chat");
  existing->SetShared("current-chat", true);
  EXPECT_FALSE(AssistantTabData::RestoreFromData(web_contents(), Record("old-chat")));
  EXPECT_EQ("current-chat", existing->binding());
  EXPECT_TRUE(existing->shared().contains("current-chat"));
  EXPECT_EQ("pending", existing->creation().kind);

  auto target = CreateTestWebContents();
  auto* independent = AssistantTabData::GetOrCreateForWebContents(target.get());
  independent->MarkIndependent();
  EXPECT_FALSE(AssistantTabData::RestoreFromData(target.get(), Record("old-chat")));
  EXPECT_TRUE(independent->binding().empty());
  EXPECT_EQ("independent", independent->creation().kind);
}

TEST_F(AssistantTabRestoreDataTest, BoundedCIDSerializationDoesNotRetainStaleOrForeignFields) {
  auto* source = AssistantTabData::GetOrCreateForWebContents(web_contents());
  const std::string maximum(160, 'a');
  source->SetBinding(maximum);
  RestoreData saved;
  AssistantTabData::PopulateRestoreData(web_contents(), saved);
  ASSERT_TRUE(saved.contains(AssistantTabData::kRestoreDataKey));
  EXPECT_LE(saved.at(AssistantTabData::kRestoreDataKey).size(), 256u);
  auto target = CreateTestWebContents();
  ASSERT_TRUE(AssistantTabData::RestoreFromData(target.get(), saved));
  EXPECT_EQ(maximum, AssistantTabData::FromWebContents(target.get())->binding());
  source->SetBinding(std::string(161, 'a'));
  saved["other-feature"] = "preserved";
  AssistantTabData::PopulateRestoreData(web_contents(), saved);
  EXPECT_FALSE(saved.contains(AssistantTabData::kRestoreDataKey));
  EXPECT_EQ("preserved", saved.at("other-feature"));
}
AssistantTabData::Creation AttributedWorkspaceCreation() {
  AssistantTabData::Creation creation;
  creation.kind = "assistant-task";
  creation.user_initiated = false;
  creation.source_tab_id = "click-opener";
  creation.source_session_id = "click-chat";
  creation.source_request_id = "click-request";
  creation.source_kind = "browser-workspace";
  creation.workspace_control_epoch = "click-epoch";
  return creation;
}

TEST_F(AssistantTabRestoreDataTest,
       AttributedWorkspaceChildAllowsSameSidCorrelationButCommitsOnlyOnce) {
  auto* data = AssistantTabData::GetOrCreateForWebContents(web_contents());
  data->MarkAttributedChild(AttributedWorkspaceCreation(),
      base::BindOnce([](content::WebContents&) {}));
  EXPECT_TRUE(data->binding().empty());
  EXPECT_TRUE(data->workspace_owner().empty());
  int notifications = 0;
  auto observer = data->Observe(base::BindLambdaForTesting([&] {
    ++notifications;
    EXPECT_EQ("click-chat", data->binding());
    if (!data->workspace_owner().empty()) {
      EXPECT_EQ("click-chat", data->workspace_owner());
      // Consume the one-use mark before Notify can reenter this public method.
      EXPECT_FALSE(data->CommitAttributedWorkspaceChild(
          "click-chat", "click-request", "click-epoch"));
    }
  }));
  // Ordinary CID correlation, as used by ensureSource, is not a grant.
  data->SetBinding("click-chat");
  data->SetBinding("click-chat");
  EXPECT_TRUE(data->workspace_owner().empty());
  EXPECT_TRUE(data->shared().empty());
  ASSERT_TRUE(data->CommitAttributedWorkspaceChild(
      "click-chat", "click-request", "click-epoch"));
  EXPECT_EQ(2, notifications);
  EXPECT_EQ("assistant-task", data->creation().kind);
  EXPECT_EQ("click-opener", data->creation().source_tab_id);
  EXPECT_EQ("click-chat", data->creation().source_session_id);
  EXPECT_EQ("click-request", data->creation().source_request_id);
  EXPECT_EQ("browser-workspace", data->creation().source_kind);
  EXPECT_EQ("click-epoch", data->creation().workspace_control_epoch);
  EXPECT_FALSE(data->CommitAttributedWorkspaceChild(
      "click-chat", "click-request", "click-epoch"));
}

TEST_F(AssistantTabRestoreDataTest,
       AttributedWorkspaceChildCannotRecoverRevokedEligibilityByRebinding) {
  for (int operation = 0; operation < 6; ++operation) {
    SCOPED_TRACE(operation);
    auto page = CreateTestWebContents();
    auto* data = AssistantTabData::GetOrCreateForWebContents(page.get());
    data->MarkAttributedChild(AttributedWorkspaceCreation(),
        base::BindOnce([](content::WebContents&) {}));
    data->SetBinding("click-chat");
    switch (operation) {
      case 0: data->SetBinding("other-chat"); break;
      case 1: data->StartConversation("click-chat"); break;
      case 2: data->OpenConversation("click-chat"); break;
      case 3: data->MarkHistory("click-chat"); break;
      // Explicit withdrawal counts even when sharing was already false.
      case 4: data->SetShared("click-chat", false); break;
      case 5: {
        auto notify = AssistantTabData::CommitBranchMetadata(
            {data}, {}, "click-chat", "branch-chat");
        if (notify) std::move(notify).Run();
        break;
      }
    }
    data->SetBinding("click-chat");
    EXPECT_FALSE(data->CommitAttributedWorkspaceChild(
        "click-chat", "click-request", "click-epoch"));
    EXPECT_TRUE(data->workspace_owner().empty());
  }
}

TEST_F(AssistantTabRestoreDataTest,
       AttributedWorkspaceChildRequiresExactTupleAndDoesNotClonePending) {
  for (int mismatch = 0; mismatch < 4; ++mismatch) {
    SCOPED_TRACE(mismatch);
    auto page = CreateTestWebContents();
    auto* data = AssistantTabData::GetOrCreateForWebContents(page.get());
    auto creation = AttributedWorkspaceCreation();
    if (mismatch == 3) creation.workspace_control_epoch.clear();
    data->MarkAttributedChild(std::move(creation),
        base::BindOnce([](content::WebContents&) {}));
    EXPECT_FALSE(data->CommitAttributedWorkspaceChild(
        mismatch == 0 ? "other-chat" : "click-chat",
        mismatch == 1 ? "other-request" : "click-request",
        mismatch == 2 ? "other-epoch" : "click-epoch"));
    EXPECT_TRUE(data->binding().empty());
    EXPECT_TRUE(data->workspace_owner().empty());
  }
  auto* original = AssistantTabData::GetOrCreateForWebContents(web_contents());
  original->MarkAttributedChild(AttributedWorkspaceCreation(),
      base::BindOnce([](content::WebContents&) {}));
  original->SetBinding("click-chat");
  auto replacement = CreateTestWebContents();
  AssistantTabData::CopyForDiscard(web_contents(), replacement.get());
  auto* copied = AssistantTabData::FromWebContents(replacement.get());
  ASSERT_TRUE(copied);
  EXPECT_EQ("click-chat", copied->binding());
  EXPECT_FALSE(copied->CommitAttributedWorkspaceChild(
      "click-chat", "click-request", "click-epoch"));
  EXPECT_TRUE(copied->workspace_owner().empty());
}
}  // namespace
}  // namespace aegis::assistant
