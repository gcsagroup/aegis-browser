// Copyright 2026 GCSA
// Pure C++20 hidden tiered node scheduler for Aegis Link portal-managed browser
// nodes (locked Xray v26.11.9):
// - Tier 1 (Primary Direct): VLESS + REALITY + Vision — daily default, sticky.
// - Tier 2 (UDP Boost): Hysteria2 — speculative upgrade on HD video or peak
//   congestion, with local UDP throttling/QoS detection & cooldown fallback to
//   Tier 1 (reset on network change).
// - Tier 3 (CDN Fallback): VLESS + XHTTP (e.g. US-XHTTP-CF) — entered only when
//   all direct nodes fail, with periodic and network-change recovery to Tier 1.
//
// User-facing layers never observe node IDs, server names, latencies, or egress
// addresses; persisted site bindings store only {source: "account",
// contract_version: 1, core_id: "xray"}.
#ifndef COMPONENTS_AEGIS_ACCESS_ACCESS_ACCOUNT_NODE_SCHEDULER_H_
#define COMPONENTS_AEGIS_ACCESS_ACCESS_ACCOUNT_NODE_SCHEDULER_H_

#include <cstddef>
#include <cstdint>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "components/aegis_access/access_link_portal_contract.h"
#include "components/aegis_access/access_route_types.h"

namespace aegis_access {

inline constexpr std::string_view kAccountManagedProxyGroupId =
    "aegis-account-managed-node";
inline constexpr std::string_view kAccountNodeSourceId = "account";
inline constexpr uint32_t kAccountNodeFailoverProbeFailureThreshold = 2;
inline constexpr uint32_t kAccountNodeCongestionLatencyThresholdMs = 500;
inline constexpr uint32_t kAccountNodeVideoCongestionLatencyThresholdMs = 250;
inline constexpr uint32_t kAccountNodeCongestionSampleThreshold = 2;
inline constexpr uint32_t kAccountNodeCdnRecoveryProbeThreshold = 5;

struct AccountNodeBindingMetadata {
  std::string source = std::string(kAccountNodeSourceId);
  uint32_t contract_version = kCurrentSiteBindingContractVersion;
  std::string core_id = std::string(kDefaultSiteBindingCoreId);

  bool operator==(const AccountNodeBindingMetadata&) const = default;
};

AccountNodeBindingMetadata MakeAccountNodeBindingMetadata();

SiteBindingCompatibility ValidateAccountNodeBindingMetadata(
    const AccountNodeBindingMetadata& metadata);

enum class AccountNodeSchedulerState {
  kSignedOut,
  kWaitingForCatalog,
  kSelected,
  kReady,
  kNoAvailableNodes,
  kCatalogFailed,
  kAllNodesUnavailable,
};

enum class AccountNodeScheduleAction {
  kIgnoreStale,
  kKeepActive,
  kSelectNode,
  kRotateActiveNode,
  kReplaceRemovedNode,
  kRetryCurrentNode,
  kFailoverToNextNode,
  kFenceUnavailable,
  kRevokeAndWaitCatalog,
  kRevokeAndPurgeAccount,
  kSwitchAccountAndSelectNode,
  kPromoteToUdpBoost,
  kFallbackFromUdpThrottle,
  kFallbackToCdn,
  kRecoverToPrimaryDirect,
};

struct AccountNodeScheduleTransition {
  AccountNodeScheduleAction action = AccountNodeScheduleAction::kIgnoreStale;
  AccountNodeSchedulerState state = AccountNodeSchedulerState::kSignedOut;
  uint64_t schedule_epoch = 0;
  std::string account_id;
  // Internal-only active node configuration for launching Xray v26.11.9.
  // Must never cross WebUI/prefs/log boundaries.
  std::optional<ValidatedPortalProxyNode> selected_node;
  uint32_t consecutive_probe_failures = 0;
  bool fence_before_stop = false;
  bool retire_active_core = false;
  bool purge_account_state = false;
  bool account_switched = false;
  bool never_replay_writes = false;
};

class AccountNodeScheduler {
 public:
  AccountNodeScheduler();
  ~AccountNodeScheduler();

  AccountNodeScheduler(const AccountNodeScheduler&) = delete;
  AccountNodeScheduler& operator=(const AccountNodeScheduler&) = delete;

  AccountNodeSchedulerState state() const { return state_; }
  uint64_t schedule_epoch() const { return schedule_epoch_; }
  const std::string& account_id() const { return account_id_; }
  uint64_t catalog_generation() const { return catalog_generation_; }
  uint32_t consecutive_probe_failures() const {
    return consecutive_probe_failures_;
  }
  bool udp_throttled_in_current_network() const {
    return udp_throttled_in_current_network_;
  }
  const std::optional<ValidatedPortalProxyNode>& active_node() const {
    return active_node_;
  }
  size_t catalog_size() const { return nodes_.size(); }

  // Applies a portal catalog snapshot (including sign-out when |account_id| is
  // empty, account switches, 401/403 revocations, catalog failures, node
  // removals, and parameter rotations).
  AccountNodeScheduleTransition ApplyCatalog(
      std::string account_id,
      uint64_t catalog_generation,
      bool loading,
      bool failed,
      std::vector<ValidatedPortalProxyNode> nodes);

  // Records a successful authenticated HTTPS 204 probe for |schedule_epoch|
  // without latency-driven tier changes (backward-compatible helper).
  bool RecordProbeSuccess(uint64_t schedule_epoch);

  // Records a successful authenticated HTTPS 204 probe with observed round-trip
  // latency (ms). May trigger:
  // - kPromoteToUdpBoost (Tier 1 congested / HD video -> trial Tier 2 Hysteria2)
  // - kFallbackFromUdpThrottle (Tier 2 trial slower than Tier 1 -> mark local
  //   UDP throttled and fall back to Tier 1)
  // - kRecoverToPrimaryDirect (periodic direct recovery check after steady CDN
  //   fallback probes)
  AccountNodeScheduleTransition RecordProbeSuccessWithLatency(
      uint64_t schedule_epoch,
      std::optional<uint32_t> latency_ms);

  // Signals that an active proxied navigation matched high-bandwidth video
  // traffic (e.g. Community VIDEO category), lowering the Tier 1 -> Tier 2 UDP
  // boost congestion threshold while UDP is not marked throttled.
  void RecordHighBandwidthVideoDemand();

  // Resets per-network UDP throttling state on OS network changes. If currently
  // running on Tier 3 CDN fallback and Tier 1 primary nodes exist, attempts an
  // immediate fenced recovery back to Tier 1 while retaining Tier 3 as backup.
  AccountNodeScheduleTransition OnNetworkChanged();

  // Records an HTTPS 204 health-probe failure on an already-prepared node.
  // Fails over only after 2 consecutive probe failures (RB14). Stale epochs
  // return kIgnoreStale (RB08).
  AccountNodeScheduleTransition RecordProbeFailure(uint64_t schedule_epoch);

  // Records an initial Prepare() failure or unexpected child exit (RB14) for
  // |schedule_epoch|, immediately fencing and advancing according to tier order
  // (Tier 1 -> eligible Tier 2 -> Tier 3 CDN fallback -> kAllNodesUnavailable).
  AccountNodeScheduleTransition RecordCoreExitOrPrepareFailure(
      uint64_t schedule_epoch);

  // Starts a fresh on-demand selection cycle when recovering from
  // kAllNodesUnavailable on an explicit user navigation or retry.
  AccountNodeScheduleTransition BeginDemandCycle();

 private:
  AccountNodeScheduleTransition AdvanceToNextNodeInCycle(
      AccountNodeScheduleAction failover_action);
  std::optional<size_t> FindNodeIndex(std::string_view node_id) const;
  std::optional<size_t> FindInitialNodeIndex() const;
  std::optional<size_t> FindNextUntriedInTier(
      PortalNodeTier tier,
      std::optional<size_t> start_after_index) const;
  AccountNodeScheduleTransition TransitionToNode(
      size_t index,
      AccountNodeScheduleAction action,
      bool fence_and_retire,
      bool mark_attempted);
  void ResetPerAccountPolicyState();
  uint64_t NextEpoch();

  AccountNodeSchedulerState state_ = AccountNodeSchedulerState::kSignedOut;
  uint64_t schedule_epoch_ = 0;
  std::string account_id_;
  uint64_t catalog_generation_ = 0;
  bool has_catalog_generation_ = false;
  std::vector<ValidatedPortalProxyNode> nodes_;
  std::optional<ValidatedPortalProxyNode> active_node_;
  std::set<std::string> attempted_in_cycle_;
  uint32_t consecutive_probe_failures_ = 0;

  // Tiered hidden scheduling state (never persisted or exposed to UI/logs).
  bool udp_throttled_in_current_network_ = false;
  bool high_bandwidth_video_demand_ = false;
  uint32_t consecutive_high_latency_probes_ = 0;
  bool udp_boost_trial_pending_ = false;
  std::optional<uint32_t> udp_trial_baseline_latency_ms_;
  std::string udp_trial_fallback_primary_id_;
  uint32_t consecutive_cdn_healthy_probes_ = 0;
};

// Returns true if |canonical_host| belongs to a high-bandwidth streaming video
// domain (exact or subdomain match), used as an internal congestion hint for
// speculative Tier 2 (Hysteria2) promotion when local UDP is not throttled.
bool IsHighBandwidthVideoHost(std::string_view canonical_host);

}  // namespace aegis_access

#endif  // COMPONENTS_AEGIS_ACCESS_ACCESS_ACCOUNT_NODE_SCHEDULER_H_
