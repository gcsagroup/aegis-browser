// Copyright 2026 GCSA
#include "components/aegis_access/access_account_node_scheduler.h"

#include <array>
#include <limits>
#include <utility>

namespace aegis_access {

AccountNodeBindingMetadata MakeAccountNodeBindingMetadata() {
  return AccountNodeBindingMetadata{
      .source = std::string(kAccountNodeSourceId),
      .contract_version = kCurrentSiteBindingContractVersion,
      .core_id = std::string(kDefaultSiteBindingCoreId),
  };
}

SiteBindingCompatibility ValidateAccountNodeBindingMetadata(
    const AccountNodeBindingMetadata& metadata) {
  if (metadata.source != kAccountNodeSourceId) {
    return SiteBindingCompatibility::kRequiresRebindUnsupportedVersion;
  }
  return EvaluateSiteBindingCompatibility(metadata.contract_version,
                                          metadata.core_id);
}

AccountNodeScheduler::AccountNodeScheduler() = default;
AccountNodeScheduler::~AccountNodeScheduler() = default;

uint64_t AccountNodeScheduler::NextEpoch() {
  if (schedule_epoch_ < std::numeric_limits<uint64_t>::max()) {
    ++schedule_epoch_;
  }
  return schedule_epoch_;
}

void AccountNodeScheduler::ResetPerAccountPolicyState() {
  attempted_in_cycle_.clear();
  consecutive_probe_failures_ = 0;
  udp_throttled_in_current_network_ = false;
  high_bandwidth_video_demand_ = false;
  consecutive_high_latency_probes_ = 0;
  udp_boost_trial_pending_ = false;
  udp_trial_baseline_latency_ms_.reset();
  udp_trial_fallback_primary_id_.clear();
  consecutive_cdn_healthy_probes_ = 0;
}

std::optional<size_t> AccountNodeScheduler::FindNodeIndex(
    std::string_view node_id) const {
  for (size_t i = 0; i < nodes_.size(); ++i) {
    if (nodes_[i].node_id == node_id) {
      return i;
    }
  }
  return std::nullopt;
}

std::optional<size_t> AccountNodeScheduler::FindNextUntriedInTier(
    PortalNodeTier tier,
    std::optional<size_t> start_after_index) const {
  if (nodes_.empty()) {
    return std::nullopt;
  }
  const size_t n = nodes_.size();
  if (start_after_index.has_value()) {
    for (size_t offset = 1; offset <= n; ++offset) {
      const size_t idx = (*start_after_index + offset) % n;
      if (nodes_[idx].tier == tier &&
          !attempted_in_cycle_.contains(nodes_[idx].node_id)) {
        return idx;
      }
    }
    return std::nullopt;
  }
  for (size_t idx = 0; idx < n; ++idx) {
    if (nodes_[idx].tier == tier &&
        !attempted_in_cycle_.contains(nodes_[idx].node_id)) {
      return idx;
    }
  }
  return std::nullopt;
}

std::optional<size_t> AccountNodeScheduler::FindInitialNodeIndex() const {
  if (nodes_.empty()) {
    return std::nullopt;
  }
  if (auto idx =
          FindNextUntriedInTier(PortalNodeTier::kPrimaryDirect, std::nullopt)) {
    return idx;
  }
  if (!udp_throttled_in_current_network_) {
    if (auto idx =
            FindNextUntriedInTier(PortalNodeTier::kUdpBoost, std::nullopt)) {
      return idx;
    }
  }
  if (auto idx =
          FindNextUntriedInTier(PortalNodeTier::kCdnFallback, std::nullopt)) {
    return idx;
  }
  // If every non-CDN tier was skipped due to UDP throttling and only UDP exists.
  if (auto idx =
          FindNextUntriedInTier(PortalNodeTier::kUdpBoost, std::nullopt)) {
    return idx;
  }
  return std::nullopt;
}

AccountNodeScheduleTransition AccountNodeScheduler::TransitionToNode(
    size_t index,
    AccountNodeScheduleAction action,
    bool fence_and_retire,
    bool mark_attempted) {
  active_node_ = nodes_[index];
  if (mark_attempted) {
    attempted_in_cycle_.insert(active_node_->node_id);
  }
  consecutive_probe_failures_ = 0;
  consecutive_high_latency_probes_ = 0;
  if (active_node_->tier != PortalNodeTier::kCdnFallback) {
    consecutive_cdn_healthy_probes_ = 0;
  }
  state_ = AccountNodeSchedulerState::kSelected;
  return AccountNodeScheduleTransition{
      .action = action,
      .state = state_,
      .schedule_epoch = NextEpoch(),
      .account_id = account_id_,
      .selected_node = active_node_,
      .consecutive_probe_failures = 0,
      .fence_before_stop = fence_and_retire,
      .retire_active_core = fence_and_retire,
      .never_replay_writes = fence_and_retire,
  };
}

AccountNodeScheduleTransition AccountNodeScheduler::ApplyCatalog(
    std::string account_id,
    uint64_t catalog_generation,
    bool loading,
    bool failed,
    std::vector<ValidatedPortalProxyNode> nodes) {
  const bool had_account = !account_id_.empty();
  const bool had_active_core = active_node_.has_value();

  if (account_id.empty()) {
    account_id_.clear();
    catalog_generation_ = 0;
    has_catalog_generation_ = false;
    nodes_.clear();
    active_node_.reset();
    ResetPerAccountPolicyState();
    state_ = AccountNodeSchedulerState::kSignedOut;
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kRevokeAndPurgeAccount,
        .state = state_,
        .schedule_epoch = NextEpoch(),
        .account_id = {},
        .selected_node = std::nullopt,
        .consecutive_probe_failures = 0,
        .fence_before_stop = had_account || had_active_core,
        .retire_active_core = had_active_core,
        .purge_account_state = had_account,
        .account_switched = false,
        .never_replay_writes = true,
    };
  }

  const bool account_changed = account_id != account_id_;
  const bool account_switched = had_account && account_changed;
  if (!account_changed && has_catalog_generation_ &&
      catalog_generation < catalog_generation_) {
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kIgnoreStale,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = consecutive_probe_failures_,
    };
  }

  if (account_changed) {
    account_id_ = std::move(account_id);
    active_node_.reset();
    nodes_.clear();
    ResetPerAccountPolicyState();
  }
  catalog_generation_ = catalog_generation;
  has_catalog_generation_ = true;

  if (failed) {
    nodes_.clear();
    active_node_.reset();
    attempted_in_cycle_.clear();
    consecutive_probe_failures_ = 0;
    consecutive_high_latency_probes_ = 0;
    udp_boost_trial_pending_ = false;
    udp_trial_baseline_latency_ms_.reset();
    udp_trial_fallback_primary_id_.clear();
    consecutive_cdn_healthy_probes_ = 0;
    state_ = AccountNodeSchedulerState::kCatalogFailed;
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kFenceUnavailable,
        .state = state_,
        .schedule_epoch = NextEpoch(),
        .account_id = account_id_,
        .selected_node = std::nullopt,
        .consecutive_probe_failures = 0,
        .fence_before_stop = true,
        .retire_active_core = had_active_core,
        .purge_account_state = account_switched && had_account,
        .account_switched = account_switched,
        .never_replay_writes = true,
    };
  }

  if (nodes.empty()) {
    nodes_.clear();
    active_node_.reset();
    attempted_in_cycle_.clear();
    consecutive_probe_failures_ = 0;
    consecutive_high_latency_probes_ = 0;
    udp_boost_trial_pending_ = false;
    udp_trial_baseline_latency_ms_.reset();
    udp_trial_fallback_primary_id_.clear();
    consecutive_cdn_healthy_probes_ = 0;
    if (loading) {
      state_ = AccountNodeSchedulerState::kWaitingForCatalog;
      return AccountNodeScheduleTransition{
          .action = AccountNodeScheduleAction::kRevokeAndWaitCatalog,
          .state = state_,
          .schedule_epoch = NextEpoch(),
          .account_id = account_id_,
          .selected_node = std::nullopt,
          .consecutive_probe_failures = 0,
          .fence_before_stop =
              had_active_core || (account_switched && had_account),
          .retire_active_core = had_active_core,
          .purge_account_state = account_switched && had_account,
          .account_switched = account_switched,
          .never_replay_writes = true,
      };
    }
    state_ = AccountNodeSchedulerState::kNoAvailableNodes;
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kFenceUnavailable,
        .state = state_,
        .schedule_epoch = NextEpoch(),
        .account_id = account_id_,
        .selected_node = std::nullopt,
        .consecutive_probe_failures = 0,
        .fence_before_stop = true,
        .retire_active_core = had_active_core,
        .purge_account_state = account_switched && had_account,
        .account_switched = account_switched,
        .never_replay_writes = true,
    };
  }

  nodes_ = std::move(nodes);

  if (!account_switched && active_node_.has_value()) {
    const auto found_index = FindNodeIndex(active_node_->node_id);
    if (found_index.has_value()) {
      const auto& updated = nodes_[*found_index];
      if (updated.outbound_json == active_node_->outbound_json &&
          updated.host == active_node_->host &&
          updated.port == active_node_->port &&
          updated.protocol == active_node_->protocol &&
          updated.tier == active_node_->tier) {
        // Keep active node sticky across server list reorders; refresh display
        // metadata without restarting core or interrupting streams.
        active_node_ = updated;
        return AccountNodeScheduleTransition{
            .action = AccountNodeScheduleAction::kKeepActive,
            .state = state_,
            .schedule_epoch = schedule_epoch_,
            .account_id = account_id_,
            .selected_node = active_node_,
            .consecutive_probe_failures = consecutive_probe_failures_,
        };
      }
      // RB15: Same node_id rotated handshake/address parameters -> immediately
      // fence & stop old core before launching the updated configuration.
      active_node_ = updated;
      attempted_in_cycle_ = {updated.node_id};
      consecutive_probe_failures_ = 0;
      consecutive_high_latency_probes_ = 0;
      udp_boost_trial_pending_ = false;
      udp_trial_baseline_latency_ms_.reset();
      udp_trial_fallback_primary_id_.clear();
      state_ = AccountNodeSchedulerState::kSelected;
      return AccountNodeScheduleTransition{
          .action = AccountNodeScheduleAction::kRotateActiveNode,
          .state = state_,
          .schedule_epoch = NextEpoch(),
          .account_id = account_id_,
          .selected_node = active_node_,
          .consecutive_probe_failures = 0,
          .fence_before_stop = true,
          .retire_active_core = true,
          .purge_account_state = false,
          .account_switched = false,
          .never_replay_writes = true,
      };
    }

    // RB15: Active node was removed from catalog -> immediately fence & retire
    // old core, then select the highest-priority tiered node in server order.
    attempted_in_cycle_.clear();
    udp_boost_trial_pending_ = false;
    udp_trial_baseline_latency_ms_.reset();
    udp_trial_fallback_primary_id_.clear();
    const size_t next_idx = FindInitialNodeIndex().value_or(0);
    active_node_ = nodes_[next_idx];
    attempted_in_cycle_ = {active_node_->node_id};
    consecutive_probe_failures_ = 0;
    consecutive_high_latency_probes_ = 0;
    consecutive_cdn_healthy_probes_ = 0;
    state_ = AccountNodeSchedulerState::kSelected;
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kReplaceRemovedNode,
        .state = state_,
        .schedule_epoch = NextEpoch(),
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = 0,
        .fence_before_stop = true,
        .retire_active_core = true,
        .purge_account_state = false,
        .account_switched = false,
        .never_replay_writes = true,
    };
  }

  // Initial selection (or new account selection): pick first Tier 1 primary
  // direct node in server order (falling back to Tier 2 / Tier 3 only when no
  // higher tier is present in the catalog).
  attempted_in_cycle_.clear();
  const size_t initial_idx = FindInitialNodeIndex().value_or(0);
  active_node_ = nodes_[initial_idx];
  attempted_in_cycle_ = {active_node_->node_id};
  consecutive_probe_failures_ = 0;
  consecutive_high_latency_probes_ = 0;
  consecutive_cdn_healthy_probes_ = 0;
  state_ = AccountNodeSchedulerState::kSelected;
  return AccountNodeScheduleTransition{
      .action = account_switched
                    ? AccountNodeScheduleAction::kSwitchAccountAndSelectNode
                    : AccountNodeScheduleAction::kSelectNode,
      .state = state_,
      .schedule_epoch = NextEpoch(),
      .account_id = account_id_,
      .selected_node = active_node_,
      .consecutive_probe_failures = 0,
      .fence_before_stop = had_active_core || (account_switched && had_account),
      .retire_active_core = had_active_core,
      .purge_account_state = account_switched && had_account,
      .account_switched = account_switched,
      .never_replay_writes = account_switched || had_active_core,
  };
}

bool AccountNodeScheduler::RecordProbeSuccess(uint64_t schedule_epoch) {
  const auto transition =
      RecordProbeSuccessWithLatency(schedule_epoch, std::nullopt);
  return transition.action != AccountNodeScheduleAction::kIgnoreStale;
}

AccountNodeScheduleTransition
AccountNodeScheduler::RecordProbeSuccessWithLatency(
    uint64_t schedule_epoch,
    std::optional<uint32_t> latency_ms) {
  if (schedule_epoch == 0 || schedule_epoch != schedule_epoch_ ||
      !active_node_.has_value()) {
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kIgnoreStale,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = consecutive_probe_failures_,
    };
  }

  consecutive_probe_failures_ = 0;
  state_ = AccountNodeSchedulerState::kReady;

  // Keep CDN fallback untouched in attempted_in_cycle_ unless we are already
  // healthy on a direct node (resetting previous direct cycle failures once
  // healthy).
  if (active_node_->tier != PortalNodeTier::kCdnFallback) {
    attempted_in_cycle_ = {active_node_->node_id};
  }

  // Case A: Evaluating a speculative Tier 2 (Hysteria2) trial for local UDP
  // throttling / QoS shaping.
  if (active_node_->tier == PortalNodeTier::kUdpBoost &&
      udp_boost_trial_pending_) {
    if (latency_ms.has_value()) {
      udp_boost_trial_pending_ = false;
      const bool udp_not_better =
          udp_trial_baseline_latency_ms_.has_value() &&
          *latency_ms >= *udp_trial_baseline_latency_ms_;
      const std::string fallback_id = udp_trial_fallback_primary_id_;
      udp_trial_baseline_latency_ms_.reset();
      udp_trial_fallback_primary_id_.clear();
      if (udp_not_better) {
        // Local ISP is likely rate-limiting/shaping UDP: mark throttled for
        // this network and immediately return to the Tier 1 primary node.
        udp_throttled_in_current_network_ = true;
        high_bandwidth_video_demand_ = false;
        const auto fallback_idx =
            !fallback_id.empty()
                ? FindNodeIndex(fallback_id)
                : FindNextUntriedInTier(PortalNodeTier::kPrimaryDirect,
                                        std::nullopt);
        if (fallback_idx.has_value()) {
          attempted_in_cycle_ = {nodes_[*fallback_idx].node_id};
          return TransitionToNode(
              *fallback_idx,
              AccountNodeScheduleAction::kFallbackFromUdpThrottle,
              /*fence_and_retire=*/true, /*mark_attempted=*/true);
        }
      }
      // UDP trial succeeded and beat baseline latency: keep Tier 2 sticky.
      high_bandwidth_video_demand_ = false;
    }
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kKeepActive,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = 0,
    };
  }

  // Case B: Running on Tier 1 (VLESS REALITY Vision) — detect peak-hour
  // congestion or HD video slowness and speculatively try Tier 2 (Hysteria2).
  if (active_node_->tier == PortalNodeTier::kPrimaryDirect &&
      latency_ms.has_value()) {
    const uint32_t rtt = *latency_ms;
    const bool video_congested =
        high_bandwidth_video_demand_ &&
        rtt >= kAccountNodeVideoCongestionLatencyThresholdMs;
    if (rtt >= kAccountNodeCongestionLatencyThresholdMs) {
      ++consecutive_high_latency_probes_;
    } else {
      consecutive_high_latency_probes_ = 0;
    }

    const bool should_try_udp =
        !udp_throttled_in_current_network_ &&
        (video_congested ||
         consecutive_high_latency_probes_ >=
             kAccountNodeCongestionSampleThreshold);
    if (should_try_udp) {
      if (const auto udp_idx =
              FindNextUntriedInTier(PortalNodeTier::kUdpBoost, std::nullopt)) {
        udp_boost_trial_pending_ = true;
        udp_trial_baseline_latency_ms_ = rtt;
        udp_trial_fallback_primary_id_ = active_node_->node_id;
        high_bandwidth_video_demand_ = false;
        return TransitionToNode(
            *udp_idx, AccountNodeScheduleAction::kPromoteToUdpBoost,
            /*fence_and_retire=*/true, /*mark_attempted=*/true);
      }
    }
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kKeepActive,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = 0,
    };
  }

  // Case C: Running on Tier 3 CDN fallback (e.g. US-XHTTP-CF) — periodically
  // test whether Tier 1 direct nodes have recovered (retaining Tier 3 as an
  // untried backup if Tier 1 is still down).
  if (active_node_->tier == PortalNodeTier::kCdnFallback &&
      latency_ms.has_value()) {
    ++consecutive_cdn_healthy_probes_;
    if (consecutive_cdn_healthy_probes_ >=
        kAccountNodeCdnRecoveryProbeThreshold) {
      consecutive_cdn_healthy_probes_ = 0;
      attempted_in_cycle_.clear();
      if (const auto primary_idx = FindNextUntriedInTier(
              PortalNodeTier::kPrimaryDirect, std::nullopt)) {
        return TransitionToNode(
            *primary_idx, AccountNodeScheduleAction::kRecoverToPrimaryDirect,
            /*fence_and_retire=*/true, /*mark_attempted=*/true);
      }
    }
  }

  return AccountNodeScheduleTransition{
      .action = AccountNodeScheduleAction::kKeepActive,
      .state = state_,
      .schedule_epoch = schedule_epoch_,
      .account_id = account_id_,
      .selected_node = active_node_,
      .consecutive_probe_failures = 0,
  };
}

void AccountNodeScheduler::RecordHighBandwidthVideoDemand() {
  if (active_node_.has_value() &&
      active_node_->tier == PortalNodeTier::kPrimaryDirect &&
      !udp_throttled_in_current_network_) {
    high_bandwidth_video_demand_ = true;
  }
}

AccountNodeScheduleTransition AccountNodeScheduler::OnNetworkChanged() {
  udp_throttled_in_current_network_ = false;
  high_bandwidth_video_demand_ = false;
  consecutive_high_latency_probes_ = 0;
  udp_boost_trial_pending_ = false;
  udp_trial_baseline_latency_ms_.reset();
  udp_trial_fallback_primary_id_.clear();
  consecutive_cdn_healthy_probes_ = 0;

  if (account_id_.empty() || nodes_.empty()) {
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kKeepActive,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = consecutive_probe_failures_,
    };
  }

  // If currently on Tier 3 CDN fallback when network changes (e.g. Wi-Fi <->
  // cellular), try recovering to Tier 1 primary direct while leaving Tier 3
  // available as immediate fallback if direct nodes remain unreachable.
  if (active_node_.has_value() &&
      active_node_->tier == PortalNodeTier::kCdnFallback) {
    attempted_in_cycle_.clear();
    if (const auto primary_idx = FindNextUntriedInTier(
            PortalNodeTier::kPrimaryDirect, std::nullopt)) {
      return TransitionToNode(
          *primary_idx, AccountNodeScheduleAction::kRecoverToPrimaryDirect,
          /*fence_and_retire=*/true, /*mark_attempted=*/true);
    }
  }

  return AccountNodeScheduleTransition{
      .action = AccountNodeScheduleAction::kKeepActive,
      .state = state_,
      .schedule_epoch = schedule_epoch_,
      .account_id = account_id_,
      .selected_node = active_node_,
      .consecutive_probe_failures = consecutive_probe_failures_,
  };
}

AccountNodeScheduleTransition AccountNodeScheduler::RecordProbeFailure(
    uint64_t schedule_epoch) {
  if (schedule_epoch == 0 || schedule_epoch != schedule_epoch_ ||
      !active_node_.has_value()) {
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kIgnoreStale,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = consecutive_probe_failures_,
    };
  }

  ++consecutive_probe_failures_;
  if (consecutive_probe_failures_ < kAccountNodeFailoverProbeFailureThreshold) {
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kRetryCurrentNode,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = consecutive_probe_failures_,
    };
  }

  return AdvanceToNextNodeInCycle(
      AccountNodeScheduleAction::kFailoverToNextNode);
}

AccountNodeScheduleTransition
AccountNodeScheduler::RecordCoreExitOrPrepareFailure(uint64_t schedule_epoch) {
  if (schedule_epoch == 0 || schedule_epoch != schedule_epoch_ ||
      !active_node_.has_value()) {
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kIgnoreStale,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = consecutive_probe_failures_,
    };
  }

  return AdvanceToNextNodeInCycle(
      AccountNodeScheduleAction::kFailoverToNextNode);
}

AccountNodeScheduleTransition AccountNodeScheduler::AdvanceToNextNodeInCycle(
    AccountNodeScheduleAction failover_action) {
  consecutive_probe_failures_ = 0;
  consecutive_high_latency_probes_ = 0;
  if (nodes_.empty() || !active_node_.has_value()) {
    active_node_.reset();
    attempted_in_cycle_.clear();
    udp_boost_trial_pending_ = false;
    udp_trial_baseline_latency_ms_.reset();
    udp_trial_fallback_primary_id_.clear();
    state_ = AccountNodeSchedulerState::kNoAvailableNodes;
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kFenceUnavailable,
        .state = state_,
        .schedule_epoch = NextEpoch(),
        .account_id = account_id_,
        .selected_node = std::nullopt,
        .fence_before_stop = true,
        .retire_active_core = true,
        .never_replay_writes = true,
    };
  }

  const auto current_tier = active_node_->tier;
  const std::optional<size_t> current_idx = FindNodeIndex(active_node_->node_id);
  attempted_in_cycle_.insert(active_node_->node_id);

  // Special case 1: Failing during a speculative Tier 2 (Hysteria2) UDP boost
  // trial! Try any remaining untried Tier 2 node first; once Tier 2 is
  // exhausted, mark UDP throttled in this network and fall back to the Tier 1
  // primary node that was working before promotion.
  if (current_tier == PortalNodeTier::kUdpBoost && udp_boost_trial_pending_) {
    if (const auto next_udp =
            FindNextUntriedInTier(PortalNodeTier::kUdpBoost, current_idx)) {
      return TransitionToNode(*next_udp, failover_action,
                              /*fence_and_retire=*/true,
                              /*mark_attempted=*/true);
    }
    udp_throttled_in_current_network_ = true;
    udp_boost_trial_pending_ = false;
    udp_trial_baseline_latency_ms_.reset();
    const std::string fallback_id = udp_trial_fallback_primary_id_;
    udp_trial_fallback_primary_id_.clear();
    const auto fallback_idx =
        !fallback_id.empty()
            ? FindNodeIndex(fallback_id)
            : FindNextUntriedInTier(PortalNodeTier::kPrimaryDirect,
                                    std::nullopt);
    if (fallback_idx.has_value()) {
      attempted_in_cycle_ = {nodes_[*fallback_idx].node_id};
      return TransitionToNode(
          *fallback_idx, AccountNodeScheduleAction::kFallbackFromUdpThrottle,
          /*fence_and_retire=*/true, /*mark_attempted=*/true);
    }
  }

  // Tier 1 (Primary Direct): rotate through remaining untried Tier 1 nodes in
  // server order first.
  if (current_tier == PortalNodeTier::kPrimaryDirect) {
    if (const auto next_primary =
            FindNextUntriedInTier(PortalNodeTier::kPrimaryDirect, current_idx)) {
      return TransitionToNode(*next_primary, failover_action,
                              /*fence_and_retire=*/true,
                              /*mark_attempted=*/true);
    }
    // All Tier 1 nodes exhausted -> try Tier 2 direct UDP boost if not marked
    // throttled in this network.
    if (!udp_throttled_in_current_network_) {
      if (const auto next_udp =
              FindNextUntriedInTier(PortalNodeTier::kUdpBoost, std::nullopt)) {
        return TransitionToNode(*next_udp, failover_action,
                                /*fence_and_retire=*/true,
                                /*mark_attempted=*/true);
      }
    }
    // All direct nodes (Tier 1 + eligible Tier 2) are down -> fall back to
    // Tier 3 CDN (e.g. US-XHTTP-CF) to restore connectivity immediately!
    if (const auto next_cdn =
            FindNextUntriedInTier(PortalNodeTier::kCdnFallback, std::nullopt)) {
      consecutive_cdn_healthy_probes_ = 0;
      return TransitionToNode(*next_cdn,
                              AccountNodeScheduleAction::kFallbackToCdn,
                              /*fence_and_retire=*/true,
                              /*mark_attempted=*/true);
    }
  } else if (current_tier == PortalNodeTier::kUdpBoost) {
    // Non-trial Tier 2 failure: try remaining untried Tier 2 nodes, then any
    // untried Tier 1 nodes, and only after all direct nodes fail enter Tier 3.
    if (const auto next_udp =
            FindNextUntriedInTier(PortalNodeTier::kUdpBoost, current_idx)) {
      return TransitionToNode(*next_udp, failover_action,
                              /*fence_and_retire=*/true,
                              /*mark_attempted=*/true);
    }
    udp_throttled_in_current_network_ = true;
    if (const auto next_primary = FindNextUntriedInTier(
            PortalNodeTier::kPrimaryDirect, std::nullopt)) {
      return TransitionToNode(
          *next_primary, AccountNodeScheduleAction::kFallbackFromUdpThrottle,
          /*fence_and_retire=*/true, /*mark_attempted=*/true);
    }
    if (const auto next_cdn =
            FindNextUntriedInTier(PortalNodeTier::kCdnFallback, std::nullopt)) {
      consecutive_cdn_healthy_probes_ = 0;
      return TransitionToNode(*next_cdn,
                              AccountNodeScheduleAction::kFallbackToCdn,
                              /*fence_and_retire=*/true,
                              /*mark_attempted=*/true);
    }
  } else {
    // Tier 3 CDN failure: try remaining untried Tier 3 CDN nodes.
    if (const auto next_cdn =
            FindNextUntriedInTier(PortalNodeTier::kCdnFallback, current_idx)) {
      consecutive_cdn_healthy_probes_ = 0;
      return TransitionToNode(*next_cdn, failover_action,
                              /*fence_and_retire=*/true,
                              /*mark_attempted=*/true);
    }
  }

  // Every eligible node across all tiers has been attempted without a healthy
  // probe in this cycle: fail closed rather than spinning background launches.
  active_node_.reset();
  state_ = AccountNodeSchedulerState::kAllNodesUnavailable;
  return AccountNodeScheduleTransition{
      .action = AccountNodeScheduleAction::kFenceUnavailable,
      .state = state_,
      .schedule_epoch = NextEpoch(),
      .account_id = account_id_,
      .selected_node = std::nullopt,
      .consecutive_probe_failures = 0,
      .fence_before_stop = true,
      .retire_active_core = true,
      .never_replay_writes = true,
  };
}

AccountNodeScheduleTransition AccountNodeScheduler::BeginDemandCycle() {
  if (account_id_.empty() || nodes_.empty() ||
      state_ != AccountNodeSchedulerState::kAllNodesUnavailable) {
    return AccountNodeScheduleTransition{
        .action = AccountNodeScheduleAction::kIgnoreStale,
        .state = state_,
        .schedule_epoch = schedule_epoch_,
        .account_id = account_id_,
        .selected_node = active_node_,
        .consecutive_probe_failures = consecutive_probe_failures_,
    };
  }
  attempted_in_cycle_.clear();
  consecutive_probe_failures_ = 0;
  consecutive_high_latency_probes_ = 0;
  udp_boost_trial_pending_ = false;
  udp_trial_baseline_latency_ms_.reset();
  udp_trial_fallback_primary_id_.clear();
  consecutive_cdn_healthy_probes_ = 0;
  const size_t initial_idx = FindInitialNodeIndex().value_or(0);
  active_node_ = nodes_[initial_idx];
  attempted_in_cycle_ = {active_node_->node_id};
  state_ = AccountNodeSchedulerState::kSelected;
  return AccountNodeScheduleTransition{
      .action = AccountNodeScheduleAction::kSelectNode,
      .state = state_,
      .schedule_epoch = NextEpoch(),
      .account_id = account_id_,
      .selected_node = active_node_,
      .consecutive_probe_failures = 0,
      .fence_before_stop = false,
      .retire_active_core = false,
      .never_replay_writes = false,
  };
}

bool IsHighBandwidthVideoHost(std::string_view canonical_host) {
  if (canonical_host.empty()) {
    return false;
  }
  std::string lower;
  lower.reserve(canonical_host.size());
  for (char ch : canonical_host) {
    lower.push_back(
        (ch >= 'A' && ch <= 'Z') ? static_cast<char>(ch - 'A' + 'a') : ch);
  }
  while (!lower.empty() && lower.back() == '.') {
    lower.pop_back();
  }
  if (lower.empty()) {
    return false;
  }
  static constexpr std::array<std::string_view, 12> kVideoDomains = {
      "youtube.com",   "youtu.be",   "googlevideo.com", "netflix.com",
      "vimeo.com",     "twitch.tv",  "disneyplus.com",  "hulu.com",
      "bilibili.com",  "iqiyi.com",  "youku.com",       "v.qq.com",
  };
  for (std::string_view domain : kVideoDomains) {
    if (lower == domain) {
      return true;
    }
    if (lower.size() > domain.size() &&
        lower[lower.size() - domain.size() - 1] == '.' &&
        lower.ends_with(domain)) {
      return true;
    }
  }
  return false;
}

}  // namespace aegis_access
