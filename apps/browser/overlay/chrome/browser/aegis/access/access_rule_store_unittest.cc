// Copyright 2026 GCSA

#include "chrome/browser/aegis/access/access_rule_store.h"

#include <array>
#include <limits>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/files/file_util.h"
#include "base/files/scoped_temp_dir.h"
#include "components/aegis_access/access_route_planner.h"
#include "components/aegis_access/request_policy_context.h"
#include "sql/database.h"
#include "sql/meta_table.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace aegis::access {

using aegis_access::BrowserOwnedRequestMetadata;
using aegis_access::CanonicalizeBrowserOwnedRequest;
using aegis_access::EvaluateAccessPolicy;
using aegis_access::GenerationTuple;
using aegis_access::GroupSelection;
using aegis_access::ManagedRestriction;
using aegis_access::PlanAccessRoute;
using aegis_access::PolicyMatchReason;
using aegis_access::PolicyMatchResult;
using aegis_access::PolicyState;
using aegis_access::ProtectionRestriction;
using aegis_access::ProxyRuntimeState;
using aegis_access::PublishedAccessPolicySnapshot;
using aegis_access::RegisteredProxyEntry;
using aegis_access::RequestAttributionKind;
using aegis_access::RequestContextError;
using aegis_access::RequestPolicyContext;
using aegis_access::RequestPolicyContextResult;
using aegis_access::RouteAction;
using aegis_access::RouteInput;
using aegis_access::RoutePlan;
using aegis_access::RulePortSelector;
using aegis_access::SnapshotState;

class AccessRuleStoreTestPeer {
 public:
  static AccessStoreBinding Persistent(
      const base::FilePath& profile_path,
      ChannelNamespace channel = ChannelNamespace::kBeta,
      std::string durable_profile_id = "durable-profile-A",
      std::string runtime_profile_token = "profile-A") {
    return AccessStoreBinding(AccessStoreKind::kPersistentProfile, channel,
                              std::move(durable_profile_id),
                              std::move(runtime_profile_token), profile_path,
                              profile_path.AppendASCII("access.db"));
  }

  static AccessStoreBinding Ephemeral(
      ChannelNamespace channel = ChannelNamespace::kBeta,
      std::string durable_profile_id = "ephemeral-A",
      std::string runtime_profile_token = "ephemeral-A") {
    return AccessStoreBinding(AccessStoreKind::kEphemeralProfile, channel,
                              std::move(durable_profile_id),
                              std::move(runtime_profile_token), {}, {});
  }

  static AccessStoreBinding System() {
    return AccessStoreBinding(AccessStoreKind::kSystemProfile,
                              ChannelNamespace::kBeta, "system", "system", {},
                              {});
  }

  static AccessStoreBinding WithDatabasePath(
      const base::FilePath& profile_path,
      const base::FilePath& database_path) {
    return AccessStoreBinding(AccessStoreKind::kPersistentProfile,
                              ChannelNamespace::kBeta, "durable-profile-A",
                              "profile-A", profile_path, database_path);
  }

  static StoreStatus Import(AccessRuleStore* store,
                            const StoredAccessRule& rule) {
    return store->ImportIndependentRuleForTesting(rule);
  }

  static bool Sql(AccessRuleStore* store, const std::string& sql) {
    return store->ExecuteSqlForTesting(sql);
  }

  static void FailAt(AccessRuleStore* store,
                     AccessRuleStore::FailurePointForTesting point) {
    store->SetFailurePointForTesting(point);
  }

  static void Close(AccessRuleStore* store) { store->CloseForTesting(); }
};

namespace {

OwnershipKey Owner(ChannelNamespace channel = ChannelNamespace::kBeta,
                   std::string profile = "profile-A",
                   std::string partition = "partition-A") {
  return {channel, std::move(profile), std::move(partition)};
}

std::vector<RequestScheme> AllSchemes() {
  return {RequestScheme::kHttp, RequestScheme::kHttps, RequestScheme::kWs,
          RequestScheme::kWss};
}

SiteGroupMutationRequest Mutation(std::string operation_id,
                                  AccessMode mode,
                                  uint64_t expected_revision = 0,
                                  OwnershipKey owner = Owner(),
                                  std::string host = "news.example") {
  const std::string http_site = "http://" + host;
  const std::string https_site = "https://" + host;
  const std::string toggle = "toggle-" + host;
  const std::string proxy = mode == AccessMode::kProxy ? "proxy-profile-A" : "";
  SiteGroupMutationRequest request;
  request.operation_id = std::move(operation_id);
  request.request_fingerprint = "fingerprint-" + request.operation_id;
  request.expected_revision = expected_revision;
  request.candidate_group = {
      .site_toggle_id = toggle,
      .canonical_host = host,
      .owner = owner,
      .http_top_level_site = http_site,
      .https_top_level_site = https_site,
      .member_rule_ids = {toggle + ":http", toggle + ":https"},
  };
  request.candidate_members = {
      SiteProxyRuleMember{
          .rule_id = toggle + ":http",
          .owner = owner,
          .site_toggle_id = toggle,
          .top_level_site = http_site,
          .exact_host = host,
          .schemes = AllSchemes(),
          .ports = PortScope::kAllBrowserPermitted,
          .mode = mode,
          .proxy_group_id = proxy,
          .protection_override = ProtectionOverride::kNone,
      },
      SiteProxyRuleMember{
          .rule_id = toggle + ":https",
          .owner = owner,
          .site_toggle_id = toggle,
          .top_level_site = https_site,
          .exact_host = host,
          .schemes = AllSchemes(),
          .ports = PortScope::kAllBrowserPermitted,
          .mode = mode,
          .proxy_group_id = proxy,
          .protection_override = ProtectionOverride::kNone,
      },
  };
  return request;
}

void SetTopLevelSites(SiteGroupMutationRequest* request,
                      std::string http_site,
                      std::string https_site) {
  request->candidate_group.http_top_level_site = http_site;
  request->candidate_group.https_top_level_site = https_site;
  request->candidate_members[0].top_level_site = std::move(http_site);
  request->candidate_members[1].top_level_site = std::move(https_site);
}

PendingMutationRecord Prepare(AccessRuleStore* store,
                              const SiteGroupMutationRequest& request) {
  StoreResult<PendingMutationRecord> result =
      store->PrepareSiteGroupMutation(request);
  EXPECT_EQ(result.status, StoreStatus::kValid) << result.detail;
  EXPECT_TRUE(result.value.has_value());
  return result.value.value_or(PendingMutationRecord{});
}

PendingMutationRecord Commit(AccessRuleStore* store,
                             const PendingMutationRecord& pending) {
  StoreResult<PendingMutationRecord> result =
      store->CommitPreparedMutation(pending);
  EXPECT_EQ(result.status, StoreStatus::kValid) << result.detail;
  EXPECT_TRUE(result.value.has_value());
  return result.value.value_or(PendingMutationRecord{});
}

const StoredSiteGroup* FindGroup(const StoredPolicySnapshot& snapshot,
                                 const std::string& host) {
  for (const StoredSiteGroup& group : snapshot.site_groups) {
    if (group.group.canonical_host == host) {
      return &group;
    }
  }
  return nullptr;
}

GroupSelection Selection(const StoredSiteGroup& group) {
  std::vector<SiteProxyRuleMember> members;
  for (const StoredAccessRule& rule : group.members) {
    members.push_back({
        rule.policy.rule_id,
        rule.policy.owner,
        rule.site_toggle_id,
        rule.site_toggle_revision,
        rule.policy.top_level_site,
        rule.policy.destination_host,
        rule.policy.schemes,
        rule.policy.ports.scope,
        rule.policy.include_subdomains,
        rule.policy.mode,
        rule.policy.proxy_group_id,
        rule.policy.protection_override,
        rule.policy.last_operation_sequence,
    });
  }
  return ValidateSiteProxyRuleGroup(group.group.owner, &group.group, members)
      .selection;
}

StoredAccessRule IndependentRule(std::string id,
                                 AccessMode mode,
                                 std::string host,
                                 std::string top_site,
                                 std::vector<RequestScheme> schemes,
                                 RulePortSelector ports,
                                 uint64_t revision) {
  StoredAccessRule rule;
  rule.policy = {
      .rule_id = std::move(id),
      .owner = Owner(),
      .scope = PolicyScope::kSite,
      .top_level_site = std::move(top_site),
      .destination_host = std::move(host),
      .include_subdomains = false,
      .schemes = std::move(schemes),
      .ports = std::move(ports),
      .mode = mode,
      .proxy_group_id = mode == AccessMode::kProxy ? "independent-proxy" : "",
      .protection_override = ProtectionOverride::kNone,
      .row_revision = revision,
      .last_operation_sequence = revision,
  };
  rule.source = StoredRuleSource::kTestFixture;
  rule.lifetime = StoredRuleLifetime::kPersistent;
  return rule;
}

StoredPolicySnapshot StoredSnapshotForAdapter(
    uint64_t group_generation = 7,
    uint64_t snapshot_generation = 7) {
  SiteGroupMutationRequest request = Mutation("adapter", AccessMode::kProxy);
  StoredSiteGroup stored_group;
  stored_group.group = request.candidate_group;
  stored_group.group.revision = 1;
  stored_group.group.last_operation_sequence = 1;
  stored_group.policy_generation = group_generation;
  for (const SiteProxyRuleMember& member : request.candidate_members) {
    StoredAccessRule rule;
    rule.policy = {
        .rule_id = member.rule_id,
        .owner = member.owner,
        .scope = PolicyScope::kSite,
        .top_level_site = member.top_level_site,
        .destination_host = member.exact_host,
        .include_subdomains = member.include_subdomains,
        .schemes = member.schemes,
        .ports = {member.ports, {}},
        .mode = member.mode,
        .proxy_group_id = member.proxy_group_id,
        .protection_override = member.protection_override,
        .row_revision = 1,
        .last_operation_sequence = 1,
    };
    rule.site_toggle_id = request.candidate_group.site_toggle_id;
    rule.site_toggle_revision = 1;
    rule.source = StoredRuleSource::kUserAction;
    rule.lifetime = StoredRuleLifetime::kPersistent;
    stored_group.members.push_back(std::move(rule));
  }
  return {
      .owner = Owner(),
      .policy_generation = snapshot_generation,
      .site_groups = {std::move(stored_group)},
  };
}

TEST(AccessRuleStoreTest, RejectsSystemAndUntrustedPersistentPaths) {
  AccessRuleStore system(AccessRuleStoreTestPeer::System());
  EXPECT_EQ(system.Open(), StoreStatus::kInvalidArgument);

  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  AccessRuleStore wrong_name(AccessRuleStoreTestPeer::WithDatabasePath(
      temp.GetPath(), temp.GetPath().AppendASCII("other.db")));
  EXPECT_EQ(wrong_name.Open(), StoreStatus::kInvalidArgument);

  const base::FilePath relative(FILE_PATH_LITERAL("relative-profile"));
  AccessRuleStore relative_path(AccessRuleStoreTestPeer::WithDatabasePath(
      relative, relative.AppendASCII("access.db")));
  EXPECT_EQ(relative_path.Open(), StoreStatus::kInvalidArgument);
}

TEST(AccessRuleStoreTest, EmptyPersistentDatabaseIsMissingAndOwnerBound) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  const AccessStoreBinding binding =
      AccessRuleStoreTestPeer::Persistent(temp.GetPath());
  {
    AccessRuleStore store(binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    StoreResult<StoredPolicySnapshot> empty =
        store.ReadCommittedSnapshot("partition-A");
    EXPECT_EQ(empty.status, StoreStatus::kMissing);
    ASSERT_TRUE(empty.value);
    EXPECT_EQ(empty.value->owner, Owner());
  }
  EXPECT_TRUE(base::PathExists(temp.GetPath().AppendASCII("access.db")));

  AccessRuleStore wrong_owner(AccessRuleStoreTestPeer::Persistent(
      temp.GetPath(), ChannelNamespace::kBeta, "durable-profile-B",
      "profile-B"));
  EXPECT_EQ(wrong_owner.Open(), StoreStatus::kConflict);
  EXPECT_EQ(wrong_owner.Open(), StoreStatus::kConflict);
  EXPECT_FALSE(wrong_owner.is_open());
}

TEST(AccessRuleStoreTest, ReopenRebindsStoredRowsToCurrentRuntimeOwner) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  const AccessStoreBinding old_binding = AccessRuleStoreTestPeer::Persistent(
      temp.GetPath(), ChannelNamespace::kBeta, "durable-profile-A",
      "runtime-old");
  {
    AccessRuleStore store(old_binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    Commit(&store,
           Prepare(&store,
                   Mutation("old-runtime", AccessMode::kProxy, 0,
                            Owner(ChannelNamespace::kBeta, "runtime-old"))));
  }

  const AccessStoreBinding new_binding = AccessRuleStoreTestPeer::Persistent(
      temp.GetPath(), ChannelNamespace::kBeta, "durable-profile-A",
      "runtime-new");
  AccessRuleStore reopened(new_binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  StoreResult<StoredPolicySnapshot> stored =
      reopened.ReadCommittedSnapshot("partition-A");
  ASSERT_EQ(stored.status, StoreStatus::kValid) << stored.detail;
  ASSERT_TRUE(stored.value);
  const OwnershipKey new_owner = Owner(ChannelNamespace::kBeta, "runtime-new");
  EXPECT_EQ(stored.value->owner, new_owner);
  ASSERT_EQ(stored.value->site_groups.size(), 1u);
  EXPECT_EQ(stored.value->site_groups[0].group.owner, new_owner);
  for (const StoredAccessRule& rule : stored.value->site_groups[0].members) {
    EXPECT_EQ(rule.policy.owner, new_owner);
  }
  StoreResult<MatcherRuleSetCandidate> candidate =
      AccessRuleStore::AdaptMatcherSnapshot(*stored.value);
  ASSERT_EQ(candidate.status, StoreStatus::kValid) << candidate.detail;
  ASSERT_TRUE(candidate.value);
  PublishedAccessPolicySnapshot published{
      candidate.value->owner, candidate.value->committed_policy_generation,
      candidate.value->rules};

  BrowserOwnedRequestMetadata new_metadata{
      "new-request",
      new_owner,
      RequestAttributionKind::kDocument,
      "new-document",
      {},
      net::SchemefulSite(GURL("https://news.example/"))};
  RequestPolicyContextResult new_context = CanonicalizeBrowserOwnedRequest(
      new_metadata, GURL("https://news.example/"));
  ASSERT_TRUE(new_context.context);
  EXPECT_EQ(EvaluateAccessPolicy(*new_context.context, published).policy_state,
            PolicyState::kValid);

  BrowserOwnedRequestMetadata old_metadata{
      "old-request",
      Owner(ChannelNamespace::kBeta, "runtime-old"),
      RequestAttributionKind::kDocument,
      "old-document",
      {},
      net::SchemefulSite(GURL("https://news.example/"))};
  RequestPolicyContextResult old_context = CanonicalizeBrowserOwnedRequest(
      old_metadata, GURL("https://news.example/"));
  ASSERT_TRUE(old_context.context);
  PolicyMatchResult rejected =
      EvaluateAccessPolicy(*old_context.context, published);
  EXPECT_EQ(rejected.policy_state, PolicyState::kInvalid);
  EXPECT_EQ(rejected.reason, PolicyMatchReason::kOwnershipMismatch);
}

TEST(AccessRuleStoreTest, EphemeralProfileNeverCreatesAccessDb) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral());
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  EXPECT_EQ(store.ReadCommittedSnapshot("partition-A").status,
            StoreStatus::kMissing);
  PendingMutationRecord pending =
      Prepare(&store, Mutation("ephemeral-enable", AccessMode::kProxy, 0,
                               Owner(ChannelNamespace::kBeta, "ephemeral-A")));
  Commit(&store, pending);
  EXPECT_TRUE(store.binding().database_path().empty());
  EXPECT_TRUE(store.binding().profile_path().empty());
}

TEST(AccessRuleStoreTest, EmptyBootstrapReservesLiveGenerationBeforeFirstMutation) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  auto binding = AccessRuleStoreTestPeer::Persistent(temp.GetPath());
  {
    AccessRuleStore store(binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    auto initial = store.ReserveCommittedPolicyForPublication("partition-A");
    ASSERT_EQ(initial.status, StoreStatus::kValid);
    ASSERT_TRUE(initial.value);
    EXPECT_EQ(initial.value->owner, Owner());
    EXPECT_EQ(initial.value->policy_generation, 1u);
    EXPECT_TRUE(initial.value->rules.empty());
    EXPECT_EQ(store.ReadCommittedSnapshot("partition-A").status, StoreStatus::kMissing);
  }
  AccessRuleStore reopened(binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  auto pending = Prepare(&reopened, Mutation("first-enable", AccessMode::kProxy));
  EXPECT_EQ(pending.operation_sequence, 2u);
}
TEST(AccessRuleStoreTest, RestoreRepublishesCommittedContentAboveFailedCandidate) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "ephemeral-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  Commit(&store, Prepare(&store, Mutation("enabled", AccessMode::kProxy)));
  auto original = store.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(original.value);
  auto expected = AccessRuleStore::AdaptMatcherSnapshot(*original.value);
  ASSERT_TRUE(expected.value);
  auto failed = Prepare(&store, Mutation("failed-disable", AccessMode::kDirect, 1));
  EXPECT_EQ(store.ReserveCommittedPolicyForPublication("partition-A").status,
            StoreStatus::kRecoveryRequired);
  ASSERT_EQ(store.SupersedePreparedMutation(failed.operation_id,
                                           failed.request_fingerprint),
            StoreStatus::kValid);
  auto restored = store.ReserveCommittedPolicyForPublication("partition-A");
  ASSERT_EQ(restored.status, StoreStatus::kValid);
  ASSERT_TRUE(restored.value);
  EXPECT_GT(restored.value->policy_generation, failed.operation_sequence);
  EXPECT_EQ(restored.value->rules, expected.value->rules);
  auto committed = store.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(committed.value);
  EXPECT_EQ(committed.value->site_groups, original.value->site_groups);
  auto next = Prepare(&store, Mutation("next-disable", AccessMode::kDirect, 1));
  EXPECT_GT(next.operation_sequence, restored.value->policy_generation);
}
TEST(AccessRuleStoreTest, InvalidRestoreDoesNotConsumeGenerationAndOverflowRejects) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "ephemeral-A", "profile-A"));
  EXPECT_FALSE(store.ReserveCommittedPolicyForPublication("partition-A").value);
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  EXPECT_EQ(store.ReserveCommittedPolicyForPublication("").status,
            StoreStatus::kInvalidArgument);
  auto live = store.ReserveCommittedPolicyForPublication("partition-A");
  ASSERT_TRUE(live.value);
  EXPECT_EQ(live.value->policy_generation, 1u);
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(&store,
      "UPDATE access_store_counters SET operation_sequence=9223372036854775807"));
  EXPECT_EQ(store.ReserveCommittedPolicyForPublication("partition-A").status,
            StoreStatus::kConflict);
}

TEST(AccessRuleStoreTest, PrepareIsDurableButDoesNotReplaceCommittedRows) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  const AccessStoreBinding binding =
      AccessRuleStoreTestPeer::Persistent(temp.GetPath());
  PendingMutationRecord pending;
  {
    AccessRuleStore store(binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    pending = Prepare(&store, Mutation("enable", AccessMode::kProxy));
    EXPECT_EQ(pending.operation_sequence, 1u);
    EXPECT_EQ(pending.committed_policy_generation, 0u);
    EXPECT_EQ(pending.candidate.policy_generation, pending.operation_sequence);
    EXPECT_EQ(store.ReadCommittedSnapshot("partition-A").status,
              StoreStatus::kRecoveryRequired);
  }
  AccessRuleStore reopened(binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  StoreResult<RecoveryState> recovery = reopened.LoadRecoveryState();
  ASSERT_EQ(recovery.status, StoreStatus::kRecoveryRequired);
  ASSERT_TRUE(recovery.value);
  ASSERT_EQ(recovery.value->pending.size(), 1u);
  EXPECT_EQ(recovery.value->pending[0], pending);
  ASSERT_EQ(reopened.SupersedePreparedMutation(pending.operation_id,
                                               pending.request_fingerprint),
            StoreStatus::kValid);
  EXPECT_EQ(reopened.ReadCommittedSnapshot("partition-A").status,
            StoreStatus::kMissing);
}

TEST(AccessRuleStoreTest, ReservedPolicyGenerationIsRecoveredAndNeverReused) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  const AccessStoreBinding binding =
      AccessRuleStoreTestPeer::Persistent(temp.GetPath());
  PendingMutationRecord first;
  {
    AccessRuleStore store(binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    first = Prepare(&store, Mutation("reserve-first", AccessMode::kProxy));
    EXPECT_EQ(first.candidate.policy_generation, first.operation_sequence);
  }

  AccessRuleStore reopened(binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  StoreResult<RecoveryState> recovery = reopened.LoadRecoveryState();
  ASSERT_EQ(recovery.status, StoreStatus::kRecoveryRequired);
  ASSERT_TRUE(recovery.value);
  ASSERT_EQ(recovery.value->pending.size(), 1u);
  EXPECT_EQ(recovery.value->pending[0].candidate.policy_generation,
            first.candidate.policy_generation);
  ASSERT_EQ(reopened.SupersedePreparedMutation(
                first.operation_id, first.request_fingerprint),
            StoreStatus::kValid);

  PendingMutationRecord second =
      Prepare(&reopened, Mutation("reserve-second", AccessMode::kProxy));
  EXPECT_GT(second.candidate.policy_generation,
            first.candidate.policy_generation);
  EXPECT_EQ(second.candidate.policy_generation, second.operation_sequence);
  PendingMutationRecord committed = Commit(&reopened, second);
  EXPECT_EQ(committed.committed_policy_generation,
            second.candidate.policy_generation);
}

TEST(AccessRuleStoreTest, CommitReopensAsCompleteNewVersion) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  const AccessStoreBinding binding =
      AccessRuleStoreTestPeer::Persistent(temp.GetPath());
  {
    AccessRuleStore store(binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    PendingMutationRecord pending =
        Prepare(&store, Mutation("enable", AccessMode::kProxy));
    PendingMutationRecord committed = Commit(&store, pending);
    EXPECT_EQ(committed.phase, MutationPhase::kCommitted);
    EXPECT_EQ(committed.committed_policy_generation,
              committed.operation_sequence);
    EXPECT_EQ(committed.candidate.policy_generation,
              committed.operation_sequence);
  }
  AccessRuleStore reopened(binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  StoreResult<StoredPolicySnapshot> snapshot =
      reopened.ReadCommittedSnapshot("partition-A");
  ASSERT_EQ(snapshot.status, StoreStatus::kValid) << snapshot.detail;
  ASSERT_TRUE(snapshot.value);
  ASSERT_EQ(snapshot.value->site_groups.size(), 1u);
  EXPECT_EQ(snapshot.value->policy_generation, 1u);
  EXPECT_EQ(Selection(snapshot.value->site_groups[0]),
            GroupSelection::kEnabled);
  EXPECT_EQ(reopened.LoadRecoveryState().status, StoreStatus::kValid);
}

TEST(AccessRuleStoreTest, EveryPrepareBoundaryRollsBackOnReopen) {
  constexpr std::array points = {
      AccessRuleStore::FailurePointForTesting::kPrepareAfterRetentionCleanup,
      AccessRuleStore::FailurePointForTesting::kPrepareAfterCounterUpdate,
      AccessRuleStore::FailurePointForTesting::kPrepareBeforeJournalInsert,
      AccessRuleStore::FailurePointForTesting::kPrepareAfterJournalInsert,
  };
  for (size_t i = 0; i < points.size(); ++i) {
    SCOPED_TRACE(i);
    base::ScopedTempDir temp;
    ASSERT_TRUE(temp.CreateUniqueTempDir());
    const AccessStoreBinding binding =
        AccessRuleStoreTestPeer::Persistent(temp.GetPath());
    {
      AccessRuleStore store(binding);
      ASSERT_EQ(store.Open(), StoreStatus::kValid);
      AccessRuleStoreTestPeer::FailAt(&store, points[i]);
      EXPECT_EQ(store
                    .PrepareSiteGroupMutation(
                        Mutation("prepare-failure", AccessMode::kProxy))
                    .status,
                StoreStatus::kIoError);
    }
    AccessRuleStore reopened(binding);
    ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
    EXPECT_EQ(reopened.LoadRecoveryState().status, StoreStatus::kValid);
    EXPECT_EQ(reopened.ReadCommittedSnapshot("partition-A").status,
              StoreStatus::kMissing);
    EXPECT_EQ(Prepare(&reopened, Mutation("after-rollback", AccessMode::kProxy))
                  .operation_sequence,
              1u);
  }
}

TEST(AccessRuleStoreTest, EveryCommitBoundaryKeepsCompleteOldVersion) {
  constexpr std::array points = {
      AccessRuleStore::FailurePointForTesting::kCommitAfterRuleDelete,
      AccessRuleStore::FailurePointForTesting::kCommitAfterGroupDelete,
      AccessRuleStore::FailurePointForTesting::kCommitAfterGroupInsert,
      AccessRuleStore::FailurePointForTesting::kCommitAfterFirstMemberInsert,
      AccessRuleStore::FailurePointForTesting::kCommitBeforeJournalUpdate,
      AccessRuleStore::FailurePointForTesting::kCommitAfterJournalUpdate,
  };
  for (size_t i = 0; i < points.size(); ++i) {
    SCOPED_TRACE(i);
    base::ScopedTempDir temp;
    ASSERT_TRUE(temp.CreateUniqueTempDir());
    const AccessStoreBinding binding =
        AccessRuleStoreTestPeer::Persistent(temp.GetPath());
    PendingMutationRecord closing;
    {
      AccessRuleStore store(binding);
      ASSERT_EQ(store.Open(), StoreStatus::kValid);
      Commit(&store, Prepare(&store, Mutation("seed", AccessMode::kProxy)));
      closing = Prepare(&store, Mutation("close", AccessMode::kDirect, 1));
      AccessRuleStoreTestPeer::FailAt(&store, points[i]);
      EXPECT_EQ(store.CommitPreparedMutation(closing).status,
                StoreStatus::kIoError);
    }
    AccessRuleStore reopened(binding);
    ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
    StoreResult<RecoveryState> recovery = reopened.LoadRecoveryState();
    ASSERT_EQ(recovery.status, StoreStatus::kRecoveryRequired);
    ASSERT_TRUE(recovery.value);
    ASSERT_EQ(recovery.value->pending.size(), 1u);
    ASSERT_EQ(reopened.SupersedePreparedMutation(closing.operation_id,
                                                 closing.request_fingerprint),
              StoreStatus::kValid);
    StoreResult<StoredPolicySnapshot> old =
        reopened.ReadCommittedSnapshot("partition-A");
    ASSERT_EQ(old.status, StoreStatus::kValid) << old.detail;
    ASSERT_TRUE(old.value);
    const StoredSiteGroup* group = FindGroup(*old.value, "news.example");
    ASSERT_NE(group, nullptr);
    EXPECT_EQ(group->members.size(), 2u);
    EXPECT_EQ(Selection(*group), GroupSelection::kEnabled);
    EXPECT_EQ(group->policy_generation, 1u);
  }
}

TEST(AccessRuleStoreTest, RevisionSequenceFingerprintAndGenerationAreBound) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  PendingMutationRecord pending =
      Prepare(&store, Mutation("bound", AccessMode::kProxy));
  EXPECT_EQ(pending.operation_sequence, 1u);
  EXPECT_EQ(pending.candidate.policy_generation, pending.operation_sequence);
  EXPECT_EQ(pending.committed_policy_generation, 0u);

  PendingMutationRecord altered = pending;
  altered.request_fingerprint = "other";
  EXPECT_EQ(store.CommitPreparedMutation(altered).status,
            StoreStatus::kConflict);
  PendingMutationRecord altered_generation = pending;
  ++altered_generation.candidate.policy_generation;
  EXPECT_EQ(store.CommitPreparedMutation(altered_generation).status,
            StoreStatus::kConflict);

  PendingMutationRecord committed = Commit(&store, pending);
  EXPECT_EQ(committed.committed_policy_generation, pending.operation_sequence);
  EXPECT_EQ(committed.candidate.policy_generation, pending.operation_sequence);

  EXPECT_EQ(
      store.PrepareSiteGroupMutation(Mutation("stale", AccessMode::kDirect, 0))
          .status,
      StoreStatus::kConflict);
  PendingMutationRecord next =
      Prepare(&store, Mutation("next", AccessMode::kDirect, 1));
  EXPECT_EQ(next.operation_sequence, 2u);
  EXPECT_EQ(next.candidate.policy_generation, next.operation_sequence);
  PendingMutationRecord next_committed = Commit(&store, next);
  EXPECT_GT(next_committed.committed_policy_generation,
            committed.committed_policy_generation);
}

TEST(AccessRuleStoreTest,
     CommittedJournalGenerationMustMatchReservedSequence) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  PendingMutationRecord committed = Commit(
      &store, Prepare(&store, Mutation("generation-integrity",
                                      AccessMode::kProxy)));
  ASSERT_EQ(committed.committed_policy_generation,
            committed.operation_sequence);
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store,
      "UPDATE access_mutation_journal SET committed_policy_generation="
      "operation_sequence+1 WHERE operation_id='generation-integrity'"));
  StoreResult<RecoveryState> recovery = store.LoadRecoveryState();
  EXPECT_EQ(recovery.status, StoreStatus::kCorrupt);
  EXPECT_FALSE(recovery.value.has_value());
}

TEST(AccessRuleStoreTest,
     CommittedGroupGenerationMustMatchOperationSequence) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  PendingMutationRecord committed = Commit(
      &store, Prepare(&store, Mutation("group-generation-integrity",
                                      AccessMode::kProxy)));
  ASSERT_EQ(committed.committed_policy_generation,
            committed.operation_sequence);
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store,
      "UPDATE access_site_groups SET committed_policy_generation="
      "last_operation_sequence+1 WHERE site_toggle_id='toggle-news.example'"));
  StoreResult<StoredPolicySnapshot> snapshot =
      store.ReadCommittedSnapshot("partition-A");
  EXPECT_EQ(snapshot.status, StoreStatus::kCorrupt);
  EXPECT_FALSE(snapshot.value.has_value());
}

TEST(AccessRuleStoreTest, CounterOverflowFailsWithoutJournal) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store,
      "UPDATE access_store_counters SET operation_sequence="
      "9223372036854775807 WHERE singleton=1"));
  EXPECT_EQ(
      store.PrepareSiteGroupMutation(Mutation("overflow", AccessMode::kProxy))
          .status,
      StoreStatus::kConflict);
  EXPECT_EQ(store.LoadRecoveryState().status, StoreStatus::kValid);
}

TEST(AccessRuleStoreTest, FreshDatabaseInitializesOperationSequence) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  AccessRuleStore store(AccessRuleStoreTestPeer::Persistent(temp.GetPath()));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  PendingMutationRecord first =
      Prepare(&store, Mutation("first-sequence", AccessMode::kProxy));
  EXPECT_EQ(first.operation_sequence, 1u);
}

TEST(AccessRuleStoreTest, MissingOrLaggingCounterFailsClosedOnReopen) {
  base::ScopedTempDir missing_temp;
  ASSERT_TRUE(missing_temp.CreateUniqueTempDir());
  const AccessStoreBinding missing_binding =
      AccessRuleStoreTestPeer::Persistent(missing_temp.GetPath());
  {
    AccessRuleStore store(missing_binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    Commit(&store,
           Prepare(&store, Mutation("missing-counter", AccessMode::kDirect)));
    ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
        &store, "DELETE FROM access_store_counters WHERE singleton=1"));
  }
  AccessRuleStore missing_counter(missing_binding);
  EXPECT_EQ(missing_counter.Open(), StoreStatus::kCorrupt);
  StoreResult<StoredPolicySnapshot> missing_snapshot =
      missing_counter.ReadCommittedSnapshot("partition-A");
  EXPECT_EQ(missing_snapshot.status, StoreStatus::kCorrupt);
  EXPECT_FALSE(missing_snapshot.value.has_value());
  StoreResult<PendingMutationRecord> missing_mutation =
      missing_counter.PrepareSiteGroupMutation(
          Mutation("must-not-prepare", AccessMode::kProxy, 1));
  EXPECT_EQ(missing_mutation.status, StoreStatus::kCorrupt);
  EXPECT_FALSE(missing_mutation.value.has_value());

  // Repair the fixture while the failed store is closed, then retry that
  // same store. The committed rule and its operation sequence must survive.
  {
    sql::Database database("AegisAccess");
    ASSERT_TRUE(database.Open(missing_binding.database_path()));
    ASSERT_TRUE(database.Execute(
        "INSERT INTO access_store_counters(singleton,operation_sequence) "
        "VALUES(1,1)"));
  }
  ASSERT_EQ(missing_counter.Open(), StoreStatus::kValid);
  const auto recovered = missing_counter.ReadCommittedSnapshot("partition-A");
  ASSERT_EQ(recovered.status, StoreStatus::kValid);
  ASSERT_TRUE(recovered.value);
  ASSERT_EQ(recovered.value->site_groups.size(), 1u);
  EXPECT_EQ(recovered.value->policy_generation, 1u);

  base::ScopedTempDir lagging_temp;
  ASSERT_TRUE(lagging_temp.CreateUniqueTempDir());
  const AccessStoreBinding lagging_binding =
      AccessRuleStoreTestPeer::Persistent(lagging_temp.GetPath());
  {
    AccessRuleStore store(lagging_binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    Commit(&store,
           Prepare(&store, Mutation("sequence-one", AccessMode::kProxy)));
    Commit(&store,
           Prepare(&store, Mutation("sequence-two", AccessMode::kDirect, 1)));
    ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
        &store,
        "UPDATE access_store_counters SET operation_sequence=1 WHERE "
        "singleton=1"));
  }
  AccessRuleStore lagging_counter(lagging_binding);
  EXPECT_EQ(lagging_counter.Open(), StoreStatus::kCorrupt);
  EXPECT_EQ(lagging_counter.LoadRecoveryState().status, StoreStatus::kCorrupt);
}

TEST(AccessRuleStoreTest, CanonicalizesUnsortedSchemesAndRejectsDuplicates) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  SiteGroupMutationRequest unsorted = Mutation("unsorted", AccessMode::kProxy);
  for (SiteProxyRuleMember& member : unsorted.candidate_members) {
    member.schemes = {RequestScheme::kWss, RequestScheme::kHttp,
                      RequestScheme::kWs, RequestScheme::kHttps};
  }
  PendingMutationRecord canonical = Prepare(&store, unsorted);
  for (const StoredAccessRule& member : canonical.candidate.members) {
    EXPECT_EQ(member.policy.schemes, AllSchemes());
  }
  ASSERT_EQ(store.SupersedePreparedMutation(canonical.operation_id,
                                            canonical.request_fingerprint),
            StoreStatus::kValid);

  SiteGroupMutationRequest duplicate =
      Mutation("duplicate", AccessMode::kProxy);
  duplicate.candidate_members[0].schemes = {
      RequestScheme::kHttp, RequestScheme::kHttps, RequestScheme::kWs,
      RequestScheme::kWs};
  EXPECT_EQ(store.PrepareSiteGroupMutation(duplicate).status,
            StoreStatus::kInvalidArgument);
}

TEST(AccessRuleStoreTest, ValidatesCanonicalSchemefulSitesAtPrepareBoundary) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  struct SiteCase {
    const char* host;
    const char* http_site;
    const char* https_site;
  };
  constexpr SiteCase cases[] = {
      {"www.example.com", "http://example.com", "https://example.com"},
      {"www.tenant.github.io", "http://tenant.github.io",
       "https://tenant.github.io"},
      {"192.0.2.1", "http://192.0.2.1", "https://192.0.2.1"},
      {"[2001:db8::1]", "http://[2001:db8::1]", "https://[2001:db8::1]"},
  };
  size_t case_index = 0;
  for (const auto& site_case : cases) {
    SCOPED_TRACE(site_case.host);
    const std::string suffix = std::to_string(case_index++);
    SiteGroupMutationRequest request = Mutation(
        "canonical-site-" + suffix, AccessMode::kProxy, 0,
        Owner(ChannelNamespace::kBeta, "profile-A", "partition-" + suffix),
        site_case.host);
    SetTopLevelSites(&request, site_case.http_site, site_case.https_site);
    StoreResult<PendingMutationRecord> prepared =
        store.PrepareSiteGroupMutation(request);
    ASSERT_EQ(prepared.status, StoreStatus::kValid) << prepared.detail;
    ASSERT_TRUE(prepared.value);
    EXPECT_EQ(
        store.SupersedePreparedMutation(prepared.value->operation_id,
                                        prepared.value->request_fingerprint),
        StoreStatus::kValid);
  }
}

TEST(AccessRuleStoreTest, RejectsTopLevelSiteFromDifferentRegistrableDomain) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  SiteGroupMutationRequest request = Mutation("wrong-site", AccessMode::kProxy);
  SetTopLevelSites(&request, "http://other.example", "https://other.example");
  StoreResult<PendingMutationRecord> prepared =
      store.PrepareSiteGroupMutation(request);
  EXPECT_EQ(prepared.status, StoreStatus::kInvalidArgument);
  EXPECT_FALSE(prepared.value.has_value());
  EXPECT_EQ(store.LoadRecoveryState().status, StoreStatus::kValid);
}

TEST(AccessRuleStoreTest, CorruptTopLevelSiteFailsClosedOnReadAndAdapter) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  Commit(&store, Prepare(&store, Mutation("seed-site", AccessMode::kProxy)));
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store,
      "UPDATE access_site_groups SET "
      "http_top_level_site='http://other.example',"
      "https_top_level_site='https://other.example'"));
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store,
      "UPDATE access_rules SET top_level_site='http://other.example' WHERE "
      "rule_id='toggle-news.example:http'"));
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store,
      "UPDATE access_rules SET top_level_site='https://other.example' WHERE "
      "rule_id='toggle-news.example:https'"));
  StoreResult<StoredPolicySnapshot> corrupted =
      store.ReadCommittedSnapshot("partition-A");
  EXPECT_EQ(corrupted.status, StoreStatus::kCorrupt);
  EXPECT_FALSE(corrupted.value.has_value());

  StoredPolicySnapshot stored = StoredSnapshotForAdapter();
  stored.site_groups[0].group.http_top_level_site = "http://other.example";
  stored.site_groups[0].group.https_top_level_site = "https://other.example";
  stored.site_groups[0].members[0].policy.top_level_site =
      "http://other.example";
  stored.site_groups[0].members[1].policy.top_level_site =
      "https://other.example";
  StoreResult<MatcherRuleSetCandidate> candidate =
      AccessRuleStore::AdaptMatcherSnapshot(stored);
  EXPECT_EQ(candidate.status, StoreStatus::kCorrupt);
  EXPECT_FALSE(candidate.value.has_value());
}

TEST(AccessRuleStoreTest, AdapterRejectsInvalidAtomicSiteGroups) {
  auto expect_rejected = [](const StoredPolicySnapshot& snapshot) {
    StoreResult<MatcherRuleSetCandidate> result =
        AccessRuleStore::AdaptMatcherSnapshot(snapshot);
    EXPECT_EQ(result.status, StoreStatus::kCorrupt);
    EXPECT_FALSE(result.value.has_value());
  };

  StoredPolicySnapshot missing_member = StoredSnapshotForAdapter();
  missing_member.site_groups[0].members.pop_back();
  expect_rejected(missing_member);

  StoredPolicySnapshot mixed_mode = StoredSnapshotForAdapter();
  mixed_mode.site_groups[0].members[1].policy.mode = AccessMode::kDirect;
  mixed_mode.site_groups[0].members[1].policy.proxy_group_id.clear();
  expect_rejected(mixed_mode);

  StoredPolicySnapshot mixed_owner = StoredSnapshotForAdapter();
  mixed_owner.site_groups[0].members[1].policy.owner.profile_token =
      "other-runtime";
  expect_rejected(mixed_owner);

  StoredPolicySnapshot mixed_revision = StoredSnapshotForAdapter();
  mixed_revision.site_groups[0].members[1].site_toggle_revision = 2;
  mixed_revision.site_groups[0].members[1].policy.row_revision = 2;
  expect_rejected(mixed_revision);

  StoredPolicySnapshot mismatched_toggle = StoredSnapshotForAdapter();
  mismatched_toggle.site_groups[0].members[1].site_toggle_id = "other-toggle";
  expect_rejected(mismatched_toggle);
}

TEST(AccessRuleStoreTest, AdapterPreservesBoundedOwnerValidation) {
  // The shared owner helper only checks for nonempty tokens. Storage must
  // retain its stricter length bound when resolving the two helpers' names.
  for (const size_t length : {size_t{0}, size_t{256}, size_t{257}}) {
    for (const bool profile_token : {false, true}) {
      StoredPolicySnapshot snapshot;
      snapshot.owner = Owner();
      snapshot.policy_generation = 1;
      std::string& token = profile_token
                               ? snapshot.owner.profile_token
                               : snapshot.owner.storage_partition_token;
      token.assign(length, 'a');
      const auto result = AccessRuleStore::AdaptMatcherSnapshot(snapshot);
      EXPECT_EQ(result.status, length == 256 ? StoreStatus::kValid
                                            : StoreStatus::kCorrupt);
      EXPECT_EQ(result.value.has_value(), length == 256);
    }
  }
  StoredPolicySnapshot invalid_channel;
  invalid_channel.owner = Owner(ChannelNamespace::kInvalid);
  invalid_channel.policy_generation = 1;
  EXPECT_EQ(AccessRuleStore::AdaptMatcherSnapshot(invalid_channel).status,
            StoreStatus::kCorrupt);
}

TEST(AccessRuleStoreTest, AdapterRejectsSnapshotGenerationMismatch) {
  StoredPolicySnapshot stale_group = StoredSnapshotForAdapter(7, 8);
  StoreResult<MatcherRuleSetCandidate> result =
      AccessRuleStore::AdaptMatcherSnapshot(stale_group);
  EXPECT_EQ(result.status, StoreStatus::kCorrupt);
  EXPECT_FALSE(result.value.has_value());

  StoredPolicySnapshot future_group = StoredSnapshotForAdapter(8, 7);
  result = AccessRuleStore::AdaptMatcherSnapshot(future_group);
  EXPECT_EQ(result.status, StoreStatus::kCorrupt);
  EXPECT_FALSE(result.value.has_value());
}

TEST(AccessRuleStoreTest, CompletionTimeNeverPrecedesCreatedTime) {
  constexpr int64_t kFutureMicros = std::numeric_limits<int64_t>::max() - 1000;
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);

  SiteGroupMutationRequest supersede_request =
      Mutation("future-supersede", AccessMode::kProxy);
  PendingMutationRecord supersede = Prepare(&store, supersede_request);
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store, "UPDATE access_mutation_journal SET created_at_micros=" +
                  std::to_string(kFutureMicros) +
                  " WHERE operation_id='future-supersede'"));
  ASSERT_EQ(store.SupersedePreparedMutation(supersede.operation_id,
                                            supersede.request_fingerprint),
            StoreStatus::kValid);
  StoreResult<PendingMutationRecord> superseded =
      store.PrepareSiteGroupMutation(supersede_request);
  ASSERT_EQ(superseded.status, StoreStatus::kValid) << superseded.detail;
  ASSERT_TRUE(superseded.value);
  EXPECT_EQ(superseded.value->phase, MutationPhase::kSuperseded);
  EXPECT_EQ(superseded.value->created_at_micros, kFutureMicros);
  EXPECT_EQ(superseded.value->completed_at_micros, kFutureMicros);

  SiteGroupMutationRequest commit_request =
      Mutation("future-commit", AccessMode::kProxy);
  Prepare(&store, commit_request);
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store, "UPDATE access_mutation_journal SET created_at_micros=" +
                  std::to_string(kFutureMicros) +
                  " WHERE operation_id='future-commit'"));
  StoreResult<RecoveryState> recovery = store.LoadRecoveryState();
  ASSERT_EQ(recovery.status, StoreStatus::kRecoveryRequired);
  ASSERT_TRUE(recovery.value);
  ASSERT_EQ(recovery.value->pending.size(), 1u);
  PendingMutationRecord committed =
      Commit(&store, recovery.value->pending[0]);
  EXPECT_EQ(committed.created_at_micros, kFutureMicros);
  EXPECT_EQ(committed.completed_at_micros, kFutureMicros);
  StoreResult<PendingMutationRecord> replay =
      store.PrepareSiteGroupMutation(commit_request);
  ASSERT_EQ(replay.status, StoreStatus::kValid) << replay.detail;
  ASSERT_TRUE(replay.value);
  EXPECT_EQ(replay.value->phase, MutationPhase::kCommitted);
  EXPECT_EQ(replay.value->completed_at_micros, kFutureMicros);
}

TEST(AccessRuleStoreTest, JournalRetentionNeverDeletesPreparedAndIsBounded) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  PendingMutationRecord completed = Commit(
      &store,
      Prepare(&store, Mutation("expired-completed", AccessMode::kProxy)));
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store,
      "UPDATE access_mutation_journal SET completed_at_micros=1 WHERE "
      "operation_id='expired-completed'"));
  SiteGroupMutationRequest reuse = Mutation(
      "expired-completed", AccessMode::kDirect, 0, Owner(), "fresh.example");
  reuse.request_fingerprint = "fresh-fingerprint";
  PendingMutationRecord fresh = Prepare(&store, reuse);
  EXPECT_GT(fresh.operation_sequence, completed.operation_sequence);

  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &store,
      "UPDATE access_mutation_journal SET created_at_micros=1 WHERE "
      "operation_id='expired-completed'"));
  StoreResult<RecoveryState> retained = store.LoadRecoveryState();
  ASSERT_EQ(retained.status, StoreStatus::kRecoveryRequired);
  ASSERT_TRUE(retained.value);
  ASSERT_EQ(retained.value->pending.size(), 1u);
  EXPECT_EQ(retained.value->pending[0].operation_id, "expired-completed");

  AccessRuleStore bounded(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-bounded", "runtime-bounded"));
  ASSERT_EQ(bounded.Open(), StoreStatus::kValid);
  PendingMutationRecord first;
  for (size_t i = 0; i < 128; ++i) {
    const std::string suffix = std::to_string(i);
    SiteGroupMutationRequest request =
        Mutation("pending-" + suffix, AccessMode::kProxy, 0,
                 Owner(ChannelNamespace::kBeta, "runtime-bounded",
                       "partition-" + suffix),
                 "site-" + suffix + ".example");
    PendingMutationRecord pending = Prepare(&bounded, request);
    if (i == 0) {
      first = pending;
    }
  }
  SiteGroupMutationRequest overflow = Mutation(
      "capacity-overflow", AccessMode::kProxy, 0,
      Owner(ChannelNamespace::kBeta, "runtime-bounded", "partition-new"),
      "new.example");
  EXPECT_EQ(bounded.PrepareSiteGroupMutation(overflow).status,
            StoreStatus::kCapacity);
  ASSERT_EQ(bounded.SupersedePreparedMutation(first.operation_id,
                                              first.request_fingerprint),
            StoreStatus::kValid);
  ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
      &bounded,
      "UPDATE access_mutation_journal SET completed_at_micros=1 WHERE "
      "operation_id='pending-0'"));
  EXPECT_EQ(Prepare(&bounded, overflow).operation_sequence, 129u);
}

TEST(AccessRuleStoreTest, DetectsMissingOrphanMixedRevisionOwnerAndJournal) {
  struct Corruption {
    const char* sql;
    StoreStatus expected;
    bool journal;
  };
  constexpr Corruption corruptions[] = {
      {"DELETE FROM access_rules WHERE rule_id='toggle-news.example:http'",
       StoreStatus::kCorrupt, false},
      {"DELETE FROM access_site_groups", StoreStatus::kCorrupt, false},
      {"UPDATE access_rules SET mode=1 WHERE "
       "rule_id='toggle-news.example:http'",
       StoreStatus::kCorrupt, false},
      {"UPDATE access_rules SET site_toggle_revision=99 WHERE "
       "rule_id='toggle-news.example:http'",
       StoreStatus::kCorrupt, false},
      {"UPDATE access_rules SET durable_profile_id='profile-B' WHERE "
       "rule_id='toggle-news.example:http'",
       StoreStatus::kConflict, false},
      {"UPDATE access_mutation_journal SET after_image='broken' WHERE "
       "operation_id='pending'",
       StoreStatus::kCorrupt, true},
  };
  for (const Corruption& corruption : corruptions) {
    SCOPED_TRACE(corruption.sql);
    AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
        ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    Commit(&store, Prepare(&store, Mutation("seed", AccessMode::kProxy)));
    if (corruption.journal) {
      Prepare(&store, Mutation("pending", AccessMode::kDirect, 1));
    }
    ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(&store, corruption.sql));
    if (corruption.journal) {
      EXPECT_EQ(store.LoadRecoveryState().status, corruption.expected);
    } else {
      EXPECT_EQ(store.ReadCommittedSnapshot("partition-A").status,
                corruption.expected);
    }
  }
}

TEST(AccessRuleStoreTest, InvalidJournalStateNeverLooksCommittedOrMissing) {
  for (bool with_committed_group : {false, true}) {
    SCOPED_TRACE(with_committed_group);
    AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
        ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    if (with_committed_group) {
      Commit(&store,
             Prepare(&store, Mutation("seed-direct", AccessMode::kDirect)));
    }
    Prepare(&store, Mutation("corrupt-state", AccessMode::kProxy,
                             with_committed_group ? 1 : 0));
    ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
        &store,
        "UPDATE access_mutation_journal SET state=99 WHERE "
        "operation_id='corrupt-state'"));

    StoreResult<RecoveryState> recovery = store.LoadRecoveryState();
    EXPECT_EQ(recovery.status, StoreStatus::kCorrupt);
    EXPECT_FALSE(recovery.value.has_value());
    StoreResult<StoredPolicySnapshot> snapshot =
        store.ReadCommittedSnapshot("partition-A");
    EXPECT_EQ(snapshot.status, StoreStatus::kCorrupt);
    EXPECT_FALSE(snapshot.value.has_value());
  }
}

TEST(AccessRuleStoreTest, CorruptJournalRevisionUpperBoundFailsClosed) {
  for (bool with_committed_group : {false, true}) {
    SCOPED_TRACE(with_committed_group);
    base::ScopedTempDir temp;
    ASSERT_TRUE(temp.CreateUniqueTempDir());
    const AccessStoreBinding binding =
        AccessRuleStoreTestPeer::Persistent(temp.GetPath());
    {
      AccessRuleStore store(binding);
      ASSERT_EQ(store.Open(), StoreStatus::kValid);
      if (with_committed_group) {
        Commit(&store,
               Prepare(&store, Mutation("seed-direct", AccessMode::kDirect)));
      }
      Prepare(&store, Mutation("corrupt-revision", AccessMode::kProxy,
                               with_committed_group ? 1 : 0));
      ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
          &store, "UPDATE access_mutation_journal SET "
                  "expected_revision=9223372036854775807 WHERE "
                  "operation_id='corrupt-revision'"));
    }
    AccessRuleStore reopened(binding);
    ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
    const auto recovery = reopened.LoadRecoveryState();
    EXPECT_EQ(recovery.status, StoreStatus::kCorrupt);
    EXPECT_FALSE(recovery.value.has_value());
    EXPECT_EQ(recovery.detail, "invalid_journal_version");
    const auto snapshot = reopened.ReadCommittedSnapshot("partition-A");
    EXPECT_EQ(snapshot.status, StoreStatus::kCorrupt);
    EXPECT_FALSE(snapshot.value.has_value());
  }
}

TEST(AccessRuleStoreTest, LastRepresentableJournalRevisionRemainsValid) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  const AccessStoreBinding binding =
      AccessRuleStoreTestPeer::Persistent(temp.GetPath());
  constexpr uint64_t maximum_revision =
      static_cast<uint64_t>(std::numeric_limits<int64_t>::max());
  PendingMutationRecord last;
  {
    AccessRuleStore store(binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    Commit(&store, Prepare(&store, Mutation("seed", AccessMode::kDirect)));
    ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
        &store, "UPDATE access_site_groups SET revision=9223372036854775806"));
    ASSERT_TRUE(AccessRuleStoreTestPeer::Sql(
        &store,
        "UPDATE access_rules SET site_toggle_revision=9223372036854775806,"
        "row_revision=9223372036854775806"));
    last = Prepare(&store, Mutation("last-revision", AccessMode::kProxy,
                                    maximum_revision - 1));
    EXPECT_EQ(last.target_revision, maximum_revision);
  }
  AccessRuleStore reopened(binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  const auto recovery = reopened.LoadRecoveryState();
  ASSERT_EQ(recovery.status, StoreStatus::kRecoveryRequired);
  ASSERT_TRUE(recovery.value.has_value());
  ASSERT_EQ(recovery.value->pending.size(), 1u);
  EXPECT_EQ(recovery.value->pending.front().target_revision, maximum_revision);
  Commit(&reopened, last);
  const auto snapshot = reopened.ReadCommittedSnapshot("partition-A");
  ASSERT_EQ(snapshot.status, StoreStatus::kValid);
  ASSERT_TRUE(snapshot.value.has_value());
  ASSERT_EQ(snapshot.value->site_groups.size(), 1u);
  EXPECT_EQ(snapshot.value->site_groups.front().group.revision,
            maximum_revision);
  const auto exhausted = reopened.PrepareSiteGroupMutation(
      Mutation("exhausted", AccessMode::kDirect, maximum_revision));
  EXPECT_EQ(exhausted.status, StoreStatus::kConflict);
  EXPECT_FALSE(exhausted.value.has_value());
}

TEST(AccessRuleStoreTest, UnknownSchemaAndIoErrorsRemainDistinct) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  const base::FilePath database_path = temp.GetPath().AppendASCII("access.db");
  {
    sql::Database database("AegisAccess");
    ASSERT_TRUE(database.Open(database_path));
    sql::MetaTable meta;
    ASSERT_TRUE(meta.Init(&database, 99, 99));
  }
  AccessRuleStore incompatible(
      AccessRuleStoreTestPeer::Persistent(temp.GetPath()));
  EXPECT_EQ(incompatible.Open(), StoreStatus::kIncompatible);

  base::ScopedTempDir meta_only_dir;
  ASSERT_TRUE(meta_only_dir.CreateUniqueTempDir());
  {
    sql::Database database("AegisAccess");
    ASSERT_TRUE(
        database.Open(meta_only_dir.GetPath().AppendASCII("access.db")));
    sql::MetaTable meta;
    ASSERT_TRUE(meta.Init(&database, 1, 1));
  }
  AccessRuleStore meta_only(
      AccessRuleStoreTestPeer::Persistent(meta_only_dir.GetPath()));
  EXPECT_EQ(meta_only.Open(), StoreStatus::kCorrupt);

  base::ScopedTempDir file_parent;
  ASSERT_TRUE(file_parent.CreateUniqueTempDir());
  const base::FilePath not_directory =
      file_parent.GetPath().AppendASCII("profile-file");
  ASSERT_TRUE(base::WriteFile(not_directory, "not a directory"));
  AccessRuleStore io_error(AccessRuleStoreTestPeer::Persistent(not_directory));
  EXPECT_EQ(io_error.Open(), StoreStatus::kIoError);
}

TEST(AccessRuleStoreTest, IsolatesProfilesPartitionsAndAllChannels) {
  constexpr std::array channels = {
      ChannelNamespace::kDev, ChannelNamespace::kAlpha, ChannelNamespace::kBeta,
      ChannelNamespace::kRelease};
  base::ScopedTempDir root;
  ASSERT_TRUE(root.CreateUniqueTempDir());
  for (size_t i = 0; i < channels.size(); ++i) {
    const std::string profile = "profile-" + std::to_string(i);
    const base::FilePath path =
        root.GetPath().AppendASCII("channel-" + std::to_string(i));
    ASSERT_TRUE(base::CreateDirectory(path));
    AccessRuleStore store(AccessRuleStoreTestPeer::Persistent(
        path, channels[i], "durable-" + profile, profile));
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    Commit(
        &store,
        Prepare(&store, Mutation("partition-A-op", AccessMode::kProxy, 0,
                                 Owner(channels[i], profile, "partition-A"))));
    EXPECT_EQ(store.ReadCommittedSnapshot("partition-A").status,
              StoreStatus::kValid);
    EXPECT_EQ(store.ReadCommittedSnapshot("partition-B").status,
              StoreStatus::kMissing);
    Commit(&store,
           Prepare(&store, Mutation("partition-B-op", AccessMode::kDirect, 0,
                                    Owner(channels[i], profile, "partition-B"),
                                    "other.example")));
    EXPECT_EQ(store.ReadCommittedSnapshot("partition-B").status,
              StoreStatus::kValid);
  }

  const base::FilePath profile_a = root.GetPath().AppendASCII("profile-a");
  const base::FilePath profile_b = root.GetPath().AppendASCII("profile-b");
  ASSERT_TRUE(base::CreateDirectory(profile_a));
  ASSERT_TRUE(base::CreateDirectory(profile_b));
  AccessRuleStore first(AccessRuleStoreTestPeer::Persistent(
      profile_a, ChannelNamespace::kBeta, "durable-first", "first"));
  AccessRuleStore second(AccessRuleStoreTestPeer::Persistent(
      profile_b, ChannelNamespace::kBeta, "durable-second", "second"));
  ASSERT_EQ(first.Open(), StoreStatus::kValid);
  ASSERT_EQ(second.Open(), StoreStatus::kValid);
  Commit(&first,
         Prepare(&first, Mutation("first-only", AccessMode::kProxy, 0,
                                  Owner(ChannelNamespace::kBeta, "first"))));
  EXPECT_EQ(second.ReadCommittedSnapshot("partition-A").status,
            StoreStatus::kMissing);
}

TEST(AccessRuleStoreTest, PreparedSnapshotPreservesDurableBaseUntilCommit) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  Commit(&store, Prepare(&store, Mutation("enable", AccessMode::kProxy)));
  Commit(&store, Prepare(&store, Mutation("other", AccessMode::kDirect, 0,
                                         Owner(), "other.example")));
  const auto independent = IndependentRule(
      "independent-reject", AccessMode::kReject, "cdn.news.example",
      "https://news.example", {RequestScheme::kHttps},
      {PortScope::kExplicitSubset, {443}}, 51);
  ASSERT_EQ(AccessRuleStoreTestPeer::Import(&store, independent),
            StoreStatus::kValid);
  const auto before = store.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(before.value);
  const auto pending = Prepare(&store, Mutation("close", AccessMode::kDirect, 1));
  const auto candidate = store.BuildPreparedCandidateSnapshot(pending);
  ASSERT_EQ(candidate.status, StoreStatus::kValid) << candidate.detail;
  ASSERT_TRUE(candidate.value);
  EXPECT_EQ(pending.committed_policy_generation, 0u);
  EXPECT_EQ(candidate.value->policy_generation, pending.operation_sequence);
  ASSERT_EQ(candidate.value->site_groups.size(), 2u);
  const auto* changed = FindGroup(*candidate.value, "news.example");
  ASSERT_TRUE(changed);
  EXPECT_EQ(changed->policy_generation, pending.operation_sequence);
  EXPECT_EQ(Selection(*changed), GroupSelection::kDisabled);
  const auto* other = FindGroup(*candidate.value, "other.example");
  const auto* old_other = FindGroup(*before.value, "other.example");
  ASSERT_TRUE(other);
  ASSERT_TRUE(old_other);
  EXPECT_EQ(*other, *old_other);
  EXPECT_EQ(candidate.value->independent_rules, before.value->independent_rules);
  EXPECT_EQ(store.ReadCommittedSnapshot("partition-A").status,
            StoreStatus::kRecoveryRequired);
  ASSERT_EQ(store.SupersedePreparedMutation(pending.operation_id,
                                           pending.request_fingerprint),
            StoreStatus::kValid);
  const auto after = store.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(after.value);
  EXPECT_EQ(*after.value, *before.value);
}

TEST(AccessRuleStoreTest, PreparedSnapshotRejectsForgedOrSupersededRecord) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  const auto pending = Prepare(&store, Mutation("enable", AccessMode::kProxy));
  auto forged = pending;
  forged.request_fingerprint += "-forged";
  EXPECT_EQ(store.BuildPreparedCandidateSnapshot(forged).status,
            StoreStatus::kConflict);
  forged = pending;
  forged.committed_policy_generation = pending.operation_sequence;
  EXPECT_EQ(store.BuildPreparedCandidateSnapshot(forged).status,
            StoreStatus::kInvalidArgument);
  ASSERT_EQ(store.SupersedePreparedMutation(pending.operation_id,
                                           pending.request_fingerprint),
            StoreStatus::kValid);
  EXPECT_EQ(store.BuildPreparedCandidateSnapshot(pending).status,
            StoreStatus::kConflict);
}

TEST(AccessRuleStoreTest, IndependentRulesRestoreWithoutSiteGroups) {
  base::ScopedTempDir temp;
  ASSERT_TRUE(temp.CreateUniqueTempDir());
  const auto binding = AccessRuleStoreTestPeer::Persistent(temp.GetPath());
  const auto proxy = IndependentRule(
      "a-proxy", AccessMode::kProxy, "proxy.example", "https://page.example",
      {RequestScheme::kHttps}, {PortScope::kAllBrowserPermitted, {}}, 7);
  const auto reject = IndependentRule(
      "z-reject", AccessMode::kReject, "blocked.example", "https://page.example",
      {RequestScheme::kHttps}, {PortScope::kAllBrowserPermitted, {}}, 3);
  {
    AccessRuleStore store(binding);
    ASSERT_EQ(store.Open(), StoreStatus::kValid);
    ASSERT_EQ(AccessRuleStoreTestPeer::Import(&store, reject), StoreStatus::kValid);
    ASSERT_EQ(AccessRuleStoreTestPeer::Import(&store, proxy), StoreStatus::kValid);
  }
  AccessRuleStore reopened(binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  auto snapshot = reopened.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(snapshot.value) << snapshot.detail;
  EXPECT_TRUE(snapshot.value->site_groups.empty());
  EXPECT_EQ(snapshot.value->policy_generation, 7u);
  auto adapted = AccessRuleStore::AdaptMatcherSnapshot(*snapshot.value);
  ASSERT_TRUE(adapted.value) << adapted.detail;
  EXPECT_EQ(adapted.value->rules,
            (std::vector<AccessPolicyRule>{proxy.policy, reject.policy}));
  auto published = reopened.ReserveCommittedPolicyForPublication("partition-A");
  ASSERT_TRUE(published.value) << published.detail;
  EXPECT_GT(published.value->policy_generation, snapshot.value->policy_generation);
  EXPECT_EQ(published.value->rules, adapted.value->rules);
}

TEST(AccessRuleStoreTest, ClosingReplacesOnlyGroupOwnedRows) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  Commit(&store, Prepare(&store, Mutation("enable", AccessMode::kProxy)));

  StoredAccessRule reject = IndependentRule(
      "independent-reject", AccessMode::kReject, "cdn.news.example",
      "https://news.example", {RequestScheme::kHttps},
      {PortScope::kExplicitSubset, {443}}, 51);
  StoredAccessRule proxy = IndependentRule(
      "independent-proxy", AccessMode::kProxy, "api.news.example",
      "https://news.example", {RequestScheme::kHttps, RequestScheme::kWss},
      {PortScope::kExplicitSubset, {443, 8443}}, 53);
  ASSERT_EQ(AccessRuleStoreTestPeer::Import(&store, reject),
            StoreStatus::kValid);
  ASSERT_EQ(AccessRuleStoreTestPeer::Import(&store, proxy),
            StoreStatus::kValid);

  PendingMutationRecord close =
      Prepare(&store, Mutation("close", AccessMode::kDirect, 1));
  EXPECT_EQ(close.operation_sequence, 54u);
  Commit(&store, close);
  StoreResult<StoredPolicySnapshot> snapshot =
      store.ReadCommittedSnapshot("partition-A");
  ASSERT_EQ(snapshot.status, StoreStatus::kValid) << snapshot.detail;
  ASSERT_TRUE(snapshot.value);
  ASSERT_EQ(snapshot.value->site_groups.size(), 1u);
  EXPECT_EQ(snapshot.value->policy_generation, close.operation_sequence);
  EXPECT_EQ(Selection(snapshot.value->site_groups[0]),
            GroupSelection::kDisabled);
  ASSERT_EQ(snapshot.value->independent_rules.size(), 2u);
  EXPECT_EQ(snapshot.value->independent_rules[0].policy.mode,
            AccessMode::kProxy);
  EXPECT_EQ(snapshot.value->independent_rules[1].policy.mode,
            AccessMode::kReject);
  EXPECT_EQ(snapshot.value->independent_rules[0].policy.ports.explicit_ports,
            (std::vector<uint16_t>{443, 8443}));
}

RequestPolicyContext Context(const GURL& top, const GURL& request) {
  BrowserOwnedRequestMetadata metadata{
      "request",  Owner(), RequestAttributionKind::kDocument,
      "document", {},      net::SchemefulSite(top)};
  RequestPolicyContextResult result =
      CanonicalizeBrowserOwnedRequest(metadata, request);
  EXPECT_EQ(result.error, RequestContextError::kNone);
  return std::move(*result.context);
}

TEST(AccessRuleStoreTest, StoredSnapshotFeedsRealMatcherAndPlanner) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  Commit(&store, Prepare(&store, Mutation("enable", AccessMode::kProxy)));
  StoreResult<StoredPolicySnapshot> stored =
      store.ReadCommittedSnapshot("partition-A");
  ASSERT_EQ(stored.status, StoreStatus::kValid) << stored.detail;
  ASSERT_TRUE(stored.value);
  StoreResult<MatcherRuleSetCandidate> candidate =
      AccessRuleStore::AdaptMatcherSnapshot(*stored.value);
  ASSERT_EQ(candidate.status, StoreStatus::kValid) << candidate.detail;
  ASSERT_TRUE(candidate.value);

  // Publication is deliberately explicit in the fixture, separate from the
  // database read and validation adapter.
  PublishedAccessPolicySnapshot published{
      candidate.value->owner, candidate.value->committed_policy_generation,
      candidate.value->rules};
  const struct {
    const char* top;
    const char* request;
  } matching[] = {
      {"http://news.example/", "http://news.example/path"},
      {"https://news.example/", "https://news.example/path"},
      {"http://news.example/", "ws://news.example/socket"},
      {"https://news.example/", "wss://news.example/socket"},
      {"https://news.example/", "https://news.example:8443/path"},
  };
  for (const auto& test : matching) {
    SCOPED_TRACE(test.request);
    PolicyMatchResult match = EvaluateAccessPolicy(
        Context(GURL(test.top), GURL(test.request)), published);
    ASSERT_EQ(match.policy_state, PolicyState::kValid);
    ASSERT_EQ(match.effective_mode, AccessMode::kProxy);
    const GenerationTuple generations{
        candidate.value->committed_policy_generation, 3, 5, 7, 11};
    RouteInput input{
        .policy_state = match.policy_state,
        .effective_mode = match.effective_mode,
        .policy_scope = match.policy_scope,
        .effective_proxy_group_id = match.effective_proxy_group_id,
        .require_proxy_intent = true,
        .site_ownership_reliable = true,
        .request_owner = Owner(),
        .snapshot_state = SnapshotState::kPublished,
        .snapshot_owner = Owner(),
        .request_generations = generations,
        .snapshot_generations = generations,
        .protection_restriction = ProtectionRestriction::kNone,
        .managed_restriction = ManagedRestriction::kNone,
        .runtime_state = ProxyRuntimeState::kReady,
        .registered_proxy_entry =
            RegisteredProxyEntry{"entry-profile-A", "proxy-profile-A", Owner(),
                                 generations},
    };
    RoutePlan plan = PlanAccessRoute(input);
    EXPECT_EQ(plan.action, RouteAction::kUseRegisteredProxy);
    ASSERT_TRUE(plan.registered_proxy_entry);
    EXPECT_EQ(plan.registered_proxy_entry->registration_id, "entry-profile-A");
  }

  const struct {
    const char* top;
    const char* request;
  } non_matching[] = {
      {"https://news.example/", "https://sub.news.example/"},
      {"https://news.example/", "https://cdn.example/"},
      {"https://other.example/", "https://news.example/"},
  };
  for (const auto& test : non_matching) {
    SCOPED_TRACE(test.request);
    PolicyMatchResult match = EvaluateAccessPolicy(
        Context(GURL(test.top), GURL(test.request)), published);
    EXPECT_EQ(match.policy_state, PolicyState::kAbsent);
    EXPECT_EQ(match.reason, PolicyMatchReason::kNoMatchingRule);
  }
}

TEST(AccessRuleStoreTest, UnsupportedIndependentFixtureShapeIsRejected) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(
      ChannelNamespace::kBeta, "durable-profile-A", "profile-A"));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  StoredAccessRule invalid = IndependentRule(
      "invalid", AccessMode::kProxy, "api.news.example", "https://news.example",
      {RequestScheme::kHttps}, {PortScope::kExplicitSubset, {8443}}, 1);
  invalid.source = StoredRuleSource::kUserEdit;
  EXPECT_EQ(AccessRuleStoreTestPeer::Import(&store, invalid),
            StoreStatus::kInvalidArgument);
  invalid.source = StoredRuleSource::kTestFixture;
  invalid.lifetime = StoredRuleLifetime::kUntil;
  invalid.expires_at_micros = 123456789;
  EXPECT_EQ(AccessRuleStoreTestPeer::Import(&store, invalid),
            StoreStatus::kInvalidArgument);
  invalid.lifetime = StoredRuleLifetime::kProfileSession;
  invalid.expires_at_micros = 0;
  EXPECT_EQ(AccessRuleStoreTestPeer::Import(&store, invalid),
            StoreStatus::kInvalidArgument);
}

SiteGroupMutationRequest BubbleWebsiteFixture(std::string operation,
    std::string host, bool website, AccessMode mode = AccessMode::kProxy,
    uint64_t revision = 0, bool strict = false) {
  auto request = Mutation(std::move(operation), mode, revision, Owner(), host);
  const std::string site(net::SchemefulSite(GURL("https://" + host)).GetURL().host());
  const std::string id = (strict ? "strict-site:" : website ? "bubble-site:" : "bubble:") + host;
  request.candidate_group.site_toggle_id = id;
  request.candidate_group.website_context = website;
  request.candidate_group.member_rule_ids = {id + ":http", id + ":https"};
  SetTopLevelSites(&request, "http://" + site, "https://" + site);
  for (size_t i = 0; i < request.candidate_members.size(); ++i) {
    auto& member = request.candidate_members[i];
    member.rule_id = request.candidate_group.member_rule_ids[i];
    member.site_toggle_id = id;
    member.scope = website ? PolicyScope::kWebsite : PolicyScope::kSite;
  }
  return request;
}

TEST(AccessRuleStoreTest, ExactStrictBindingSurvivesOrdinaryWebsiteChanges) {
  base::ScopedTempDir directory;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  const auto binding = AccessRuleStoreTestPeer::Persistent(directory.GetPath());
  AccessRuleStore store(binding);
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  Commit(&store, Prepare(&store, BubbleWebsiteFixture("ordinary", "app.example.com", false)));
  Commit(&store, Prepare(&store, BubbleWebsiteFixture("strict", "app.example.com", false,
                                                       AccessMode::kProxy, 0, true)));
  Commit(&store, Prepare(&store, BubbleWebsiteFixture("website", "example.com", true)));
  AccessRuleStoreTestPeer::Close(&store);
  AccessRuleStore reopened(binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  const auto durable = reopened.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(durable.value);
  ASSERT_EQ(durable.value->site_groups.size(), 2u);
  const auto& strict = durable.value->site_groups.back();
  EXPECT_EQ(strict.group.site_toggle_id, "strict-site:app.example.com");
  EXPECT_EQ(strict.group.canonical_host, "app.example.com");
  EXPECT_EQ(strict.group.revision, 1u);
  ASSERT_TRUE(AccessRuleStore::AdaptMatcherSnapshot(*durable.value).value);
}

TEST(AccessRuleStoreTest, ExplicitWebsiteMutationAtomicallyCoalescesLegacyAliases) {
  base::ScopedTempDir directory;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  const auto binding = AccessRuleStoreTestPeer::Persistent(directory.GetPath());
  AccessRuleStore store(binding);
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  for (const char* host : {"example.com", "www.example.com", "help.example.com"})
    Commit(&store, Prepare(&store, BubbleWebsiteFixture(host, host, false)));
  const auto before = store.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(before.value);
  ASSERT_EQ(before.value->site_groups.size(), 3u);
  const auto pending = Prepare(&store, BubbleWebsiteFixture("website", "example.com", true));
  const auto candidate = store.BuildPreparedCandidateSnapshot(pending);
  ASSERT_TRUE(candidate.value);
  ASSERT_EQ(candidate.value->site_groups.size(), 1u);
  EXPECT_TRUE(candidate.value->site_groups[0].group.website_context);
  EXPECT_EQ(candidate.value->site_groups[0].members[0].policy.scope, PolicyScope::kWebsite);
  Commit(&store, pending);
  AccessRuleStoreTestPeer::Close(&store);
  AccessRuleStore reopened(binding);
  ASSERT_EQ(reopened.Open(), StoreStatus::kValid);
  const auto persisted = reopened.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(persisted.value);
  EXPECT_EQ(persisted.value->site_groups, candidate.value->site_groups);
  auto matcher = AccessRuleStore::AdaptMatcherSnapshot(*persisted.value);
  ASSERT_TRUE(matcher.value);
  const BrowserOwnedRequestMetadata page{"cdn", Owner(), RequestAttributionKind::kDocument,
      "doc", {}, net::SchemefulSite(GURL("https://www.example.com/"))};
  const auto context = CanonicalizeBrowserOwnedRequest(page, GURL("https://cdn.other.test/app.js"));
  ASSERT_TRUE(context.context);
  const PublishedAccessPolicySnapshot published{matcher.value->owner,
      matcher.value->committed_policy_generation, matcher.value->rules};
  EXPECT_EQ(EvaluateAccessPolicy(*context.context, published).effective_mode, AccessMode::kProxy);
}

TEST(AccessRuleStoreTest, WebsiteAliasDeletionRollsBackWithTheWholeMutation) {
  base::ScopedTempDir directory;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  AccessRuleStore store(AccessRuleStoreTestPeer::Persistent(directory.GetPath()));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  for (const char* host : {"example.com", "www.example.com"})
    Commit(&store, Prepare(&store, BubbleWebsiteFixture(host, host, false)));
  const auto before = store.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(before.value);
  const auto pending = Prepare(&store, BubbleWebsiteFixture("website-rollback", "example.com", true));
  AccessRuleStoreTestPeer::FailAt(&store, AccessRuleStore::FailurePointForTesting::kCommitAfterRuleDelete);
  EXPECT_EQ(store.CommitPreparedMutation(pending).status, StoreStatus::kIoError);
  AccessRuleStoreTestPeer::FailAt(&store, AccessRuleStore::FailurePointForTesting::kNone);
  ASSERT_EQ(store.SupersedePreparedMutation(pending.operation_id, pending.request_fingerprint), StoreStatus::kValid);
  const auto after = store.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(after.value);
  EXPECT_EQ(after.value->site_groups, before.value->site_groups);
}

TEST(AccessRuleStoreTest, WebsiteAndLegacyPendingMutationsCannotCross) {
  base::ScopedTempDir directory;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  AccessRuleStore store(AccessRuleStoreTestPeer::Persistent(directory.GetPath()));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  const auto legacy = Prepare(&store, BubbleWebsiteFixture("legacy-pending", "www.example.com", false));
  EXPECT_EQ(store.PrepareSiteGroupMutation(BubbleWebsiteFixture("website-conflict", "example.com", true)).status,
            StoreStatus::kRecoveryRequired);
  ASSERT_EQ(store.SupersedePreparedMutation(legacy.operation_id, legacy.request_fingerprint), StoreStatus::kValid);
  const auto website = Prepare(&store, BubbleWebsiteFixture("website-pending", "example.com", true));
  EXPECT_EQ(store.PrepareSiteGroupMutation(BubbleWebsiteFixture("legacy-conflict", "www.example.com", false)).status,
            StoreStatus::kRecoveryRequired);
  Commit(&store, website);
  EXPECT_EQ(store.PrepareSiteGroupMutation(BubbleWebsiteFixture("legacy-after-upgrade", "help.example.com", false)).status,
            StoreStatus::kConflict);
}

TEST(AccessRuleStoreTest, LegacySchemaMigrationPreservesExactGrantAndPreparedJournal) {
  base::ScopedTempDir directory;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  const auto binding = AccessRuleStoreTestPeer::Persistent(directory.GetPath());
  AccessRuleStore store(binding);
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  Commit(&store, Prepare(&store, BubbleWebsiteFixture("old-enable", "www.example.com", false)));
  const auto pending = Prepare(&store, BubbleWebsiteFixture("old-disable", "www.example.com", false,
                                                           AccessMode::kDirect, 1));
  AccessRuleStoreTestPeer::Close(&store);
  {
    sql::Database legacy("AegisAccess");
    ASSERT_TRUE(legacy.Open(binding.database_path()));
    ASSERT_TRUE(legacy.Execute("ALTER TABLE access_site_groups DROP COLUMN website_context"));
    ASSERT_TRUE(legacy.Execute("ALTER TABLE access_mutation_journal DROP COLUMN website_context"));
    ASSERT_TRUE(legacy.Execute("UPDATE access_store_identity SET schema_version=1"));
    ASSERT_TRUE(legacy.Execute("UPDATE access_mutation_journal SET schema_version=1"));
    ASSERT_TRUE(legacy.Execute("UPDATE meta SET value=1 WHERE key IN ('version','last_compatible_version')"));
  }
  AccessRuleStore migrated(binding);
  ASSERT_EQ(migrated.Open(), StoreStatus::kValid);
  const auto recovery = migrated.LoadRecoveryState();
  ASSERT_TRUE(recovery.value);
  ASSERT_EQ(recovery.value->pending.size(), 1u);
  EXPECT_EQ(recovery.value->pending[0].before_image, pending.before_image);
  EXPECT_EQ(recovery.value->pending[0].after_image, pending.after_image);
  EXPECT_FALSE(recovery.value->pending[0].candidate.group.website_context);
  ASSERT_EQ(migrated.SupersedePreparedMutation(pending.operation_id, pending.request_fingerprint), StoreStatus::kValid);
  const auto restored = migrated.ReadCommittedSnapshot("partition-A");
  ASSERT_TRUE(restored.value);
  ASSERT_EQ(restored.value->site_groups.size(), 1u);
  EXPECT_FALSE(restored.value->site_groups[0].group.website_context);
  EXPECT_EQ(restored.value->site_groups[0].group.canonical_host, "www.example.com");
  EXPECT_EQ(restored.value->site_groups[0].members[0].policy.scope, PolicyScope::kSite);
}

TEST(AccessRuleStoreTest, LegacySchemaCannotReinterpretUnknownOrdinalAsWebsiteGrant) {
  base::ScopedTempDir directory;
  ASSERT_TRUE(directory.CreateUniqueTempDir());
  const auto binding = AccessRuleStoreTestPeer::Persistent(directory.GetPath());
  AccessRuleStore store(binding);
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  auto independent = IndependentRule("future-scope", AccessMode::kProxy,
      "example.com", "https://example.com", AllSchemes(),
      {PortScope::kAllBrowserPermitted, {}}, 1);
  ASSERT_EQ(AccessRuleStoreTestPeer::Import(&store, independent), StoreStatus::kValid);
  AccessRuleStoreTestPeer::Close(&store);
  {
    sql::Database legacy("AegisAccess");
    ASSERT_TRUE(legacy.Open(binding.database_path()));
    ASSERT_TRUE(legacy.Execute("ALTER TABLE access_site_groups DROP COLUMN website_context"));
    ASSERT_TRUE(legacy.Execute("ALTER TABLE access_mutation_journal DROP COLUMN website_context"));
    ASSERT_TRUE(legacy.Execute("UPDATE access_store_identity SET schema_version=1"));
    ASSERT_TRUE(legacy.Execute("UPDATE meta SET value=1 WHERE key IN ('version','last_compatible_version')"));
    ASSERT_TRUE(legacy.Execute("UPDATE access_rules SET scope=4 WHERE rule_id='future-scope'"));
  }
  AccessRuleStore migrated(binding);
  EXPECT_EQ(migrated.Open(), StoreStatus::kCorrupt);
  EXPECT_EQ(migrated.Open(), StoreStatus::kCorrupt);
  EXPECT_FALSE(migrated.is_open());
  {
    // Both failed migrations must roll back. Repair only the unsupported
    // ordinal, then retry the same store and preserve its exact-host rule.
    sql::Database legacy("AegisAccess");
    ASSERT_TRUE(legacy.Open(binding.database_path()));
    const auto repair = "UPDATE access_rules SET scope=" +
        std::to_string(static_cast<int>(PolicyScope::kSite)) +
        " WHERE rule_id='future-scope'";
    ASSERT_TRUE(legacy.Execute(repair));
  }
  ASSERT_EQ(migrated.Open(), StoreStatus::kValid);
  const auto recovered = migrated.ReadCommittedSnapshot("partition-A");
  ASSERT_EQ(recovered.status, StoreStatus::kValid);
  ASSERT_TRUE(recovered.value);
  ASSERT_EQ(recovered.value->independent_rules.size(), 1u);
  const auto& restored = recovered.value->independent_rules.front().policy;
  EXPECT_EQ(restored.scope, PolicyScope::kSite);
  EXPECT_EQ(restored.destination_host, "example.com");
  EXPECT_FALSE(restored.include_subdomains);
}

}  // namespace
}  // namespace aegis::access
