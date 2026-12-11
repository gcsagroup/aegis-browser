// Copyright 2026 GCSA
#include "components/aegis_access/access_account_node_scheduler.h"

#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

namespace {

void Require(bool condition, const char* message) {
  if (!condition) {
    std::cerr << "FAIL: " << message << "\n";
    std::exit(1);
  }
}

aegis_access::ValidatedPortalProxyNode MakeNode(
    const std::string& id,
    const std::string& host,
    uint16_t port = 443,
    const std::string& key_char = "A") {
  aegis_access::PortalProxyNodeInput raw;
  raw.id = id;
  raw.name = "Node " + id + " · VLESS + REALITY + Vision";
  raw.host = host;
  raw.port = port;
  raw.server_name = "sni.example.com";
  raw.public_key = std::string(43, key_char[0]);
  raw.has_short_id = true;
  raw.short_id = "0123abcd";
  raw.uuid = "550e8400-e29b-41d4-a716-446655440000";
  const auto validated = aegis_access::ValidatePortalProxyNode(raw);
  Require(validated.has_value(), "synthetic test node must validate");
  return *validated;
}

void TestBindingMetadataContract() {
  const auto valid = aegis_access::MakeAccountNodeBindingMetadata();
  Require(valid.source == "account", "source must be 'account'");
  Require(valid.contract_version == 1u, "contract_version must be 1");
  Require(valid.core_id == "xray", "core_id must be 'xray'");
  Require(aegis_access::ValidateAccountNodeBindingMetadata(valid) ==
              aegis_access::SiteBindingCompatibility::kCompatible,
          "default account binding metadata must be compatible");

  auto wrong_core = valid;
  wrong_core.core_id = "sing-box";
  Require(
      aegis_access::ValidateAccountNodeBindingMetadata(wrong_core) ==
          aegis_access::SiteBindingCompatibility::kRequiresRebindUnsupportedCore,
      "sing-box must fail closed");

  auto wrong_version = valid;
  wrong_version.contract_version = 2u;
  Require(aegis_access::ValidateAccountNodeBindingMetadata(wrong_version) ==
              aegis_access::SiteBindingCompatibility::
                  kRequiresRebindUnsupportedVersion,
          "unknown contract_version must fail closed");

  auto wrong_source = valid;
  wrong_source.source = "node:hk01";
  Require(aegis_access::ValidateAccountNodeBindingMetadata(wrong_source) ==
              aegis_access::SiteBindingCompatibility::
                  kRequiresRebindUnsupportedVersion,
          "persisting node ID in source must fail closed");
}

void TestStickyServerOrderSelectionAndReorder() {
  aegis_access::AccountNodeScheduler scheduler;
  const auto n1 = MakeNode("hk01", "hk1.example.com");
  const auto n2 = MakeNode("sg02", "sg2.example.com");
  const auto n3 = MakeNode("jp03", "jp3.example.com");

  const auto initial =
      scheduler.ApplyCatalog("acct-1", 1, /*loading=*/false, /*failed=*/false,
                             {n1, n2, n3});
  Require(initial.action == aegis_access::AccountNodeScheduleAction::kSelectNode,
          "initial catalog must select first node in server order");
  Require(initial.selected_node.has_value() &&
              initial.selected_node->node_id == "@node:hk01",
          "first node in server order must be selected");
  Require(scheduler.RecordProbeSuccess(initial.schedule_epoch),
          "probe success for current epoch must mark ready");
  Require(scheduler.state() == aegis_access::AccountNodeSchedulerState::kReady,
          "scheduler state must be kReady");

  // Reordering the server catalog without changing hk01's parameters must keep
  // hk01 sticky without restarting Xray.
  const auto reordered =
      scheduler.ApplyCatalog("acct-1", 2, /*loading=*/false, /*failed=*/false,
                             {n2, n1, n3});
  Require(
      reordered.action == aegis_access::AccountNodeScheduleAction::kKeepActive,
      "catalog reorder must keep active node sticky");
  Require(reordered.schedule_epoch == initial.schedule_epoch,
          "sticky reorder must not advance schedule_epoch");
  Require(!reordered.retire_active_core, "sticky reorder must not retire core");
  Require(scheduler.active_node()->node_id == "@node:hk01",
          "active node must remain hk01");

  // Stale catalog generation must be ignored (RB08).
  const auto stale =
      scheduler.ApplyCatalog("acct-1", 1, /*loading=*/false, /*failed=*/false,
                             {n3});
  Require(stale.action == aegis_access::AccountNodeScheduleAction::kIgnoreStale,
          "older catalog generation must be ignored");
  Require(scheduler.active_node()->node_id == "@node:hk01",
          "stale catalog must not replace active node");
}

void TestTwoProbeFailuresAndCoreExitFailover() {
  aegis_access::AccountNodeScheduler scheduler;
  const auto n1 = MakeNode("hk01", "hk1.example.com");
  const auto n2 = MakeNode("sg02", "sg2.example.com");
  const auto n3 = MakeNode("jp03", "jp3.example.com");

  const auto initial =
      scheduler.ApplyCatalog("acct-1", 1, false, false, {n1, n2, n3});
  const uint64_t epoch1 = initial.schedule_epoch;
  Require(scheduler.RecordProbeSuccess(epoch1), "epoch1 ready");

  // 1st probe failure must keep current node and retry once.
  const auto fail1 = scheduler.RecordProbeFailure(epoch1);
  Require(fail1.action ==
              aegis_access::AccountNodeScheduleAction::kRetryCurrentNode,
          "single 204 failure must retry current node");
  Require(fail1.consecutive_probe_failures == 1u,
          "consecutive failure counter must be 1");
  Require(scheduler.active_node()->node_id == "@node:hk01",
          "single failure must not thrash nodes");

  // Stale epoch failure must be ignored.
  const auto stale_fail = scheduler.RecordProbeFailure(epoch1 + 99);
  Require(stale_fail.action ==
              aegis_access::AccountNodeScheduleAction::kIgnoreStale,
          "unknown epoch failure must be ignored");

  // 2nd consecutive probe failure must fence and fail over to sg02 in server order (RB14).
  const auto fail2 = scheduler.RecordProbeFailure(epoch1);
  Require(fail2.action ==
              aegis_access::AccountNodeScheduleAction::kFailoverToNextNode,
          "2nd consecutive 204 failure must fail over");
  Require(fail2.fence_before_stop && fail2.retire_active_core &&
              fail2.never_replay_writes,
          "failover must fence, retire old core, and forbid write replay");
  Require(fail2.schedule_epoch > epoch1, "failover must advance epoch");
  Require(fail2.selected_node.has_value() &&
              fail2.selected_node->node_id == "@node:sg02",
          "failover must select next node in server order (sg02)");

  // Late probe success from old epoch1 must be discarded (RB08).
  Require(!scheduler.RecordProbeSuccess(epoch1),
          "late probe success from retired epoch must be rejected");

  // Unexpected core exit on sg02 immediately fails over to jp03 (RB14).
  const uint64_t epoch2 = fail2.schedule_epoch;
  Require(scheduler.RecordProbeSuccess(epoch2), "sg02 ready");
  const auto crashed = scheduler.RecordCoreExitOrPrepareFailure(epoch2);
  Require(crashed.action ==
              aegis_access::AccountNodeScheduleAction::kFailoverToNextNode,
          "unexpected core exit must fail over immediately");
  Require(crashed.selected_node.has_value() &&
              crashed.selected_node->node_id == "@node:jp03",
          "core exit must advance to jp03");

  // Once sg02 crashed and both remaining nodes (jp03, hk01) also fail without a
  // healthy probe, scheduler bounds the cycle to kAllNodesUnavailable instead
  // of immediately re-launching the crashed sg02 in an infinite loop.
  const auto f_hk =
      scheduler.RecordCoreExitOrPrepareFailure(crashed.schedule_epoch);
  Require(f_hk.selected_node && f_hk.selected_node->node_id == "@node:hk01",
          "wrap-around tries hk01 once in current cycle");
  const auto exhausted =
      scheduler.RecordCoreExitOrPrepareFailure(f_hk.schedule_epoch);
  Require(exhausted.action ==
              aegis_access::AccountNodeScheduleAction::kFenceUnavailable,
          "all nodes failing in one cycle must fail closed");
  Require(exhausted.state ==
              aegis_access::AccountNodeSchedulerState::kAllNodesUnavailable,
          "state must be kAllNodesUnavailable");

  // User-initiated retry starts a fresh demand cycle from first server node.
  const auto retry = scheduler.BeginDemandCycle();
  Require(retry.action == aegis_access::AccountNodeScheduleAction::kSelectNode,
          "BeginDemandCycle must restart from first server node");
  Require(retry.selected_node && retry.selected_node->node_id == "@node:hk01",
          "demand cycle must select hk01");
}

void TestNodeRemovalParameterRotationAndAccountRevocation() {
  aegis_access::AccountNodeScheduler scheduler;
  const auto n1 = MakeNode("hk01", "hk1.example.com", 443, "A");
  const auto n2 = MakeNode("sg02", "sg2.example.com", 443, "B");

  const auto initial =
      scheduler.ApplyCatalog("acct-1", 1, false, false, {n1, n2});
  Require(scheduler.RecordProbeSuccess(initial.schedule_epoch), "n1 ready");

  // RB15: Same node ID rotates public key -> immediately retire old core & reselect.
  const auto n1_rotated = MakeNode("hk01", "hk1.example.com", 443, "C");
  const auto rotated =
      scheduler.ApplyCatalog("acct-1", 2, false, false, {n1_rotated, n2});
  Require(rotated.action ==
              aegis_access::AccountNodeScheduleAction::kRotateActiveNode,
          "parameter rotation on active node must rotate core immediately");
  Require(rotated.fence_before_stop && rotated.retire_active_core,
          "rotation must fence and retire old core");
  Require(rotated.selected_node &&
              rotated.selected_node->outbound_json == n1_rotated.outbound_json,
          "rotated outbound_json must be selected");

  // RB15: Active node removed from catalog -> immediately retire & pick first remaining.
  const auto removed =
      scheduler.ApplyCatalog("acct-1", 3, false, false, {n2});
  Require(removed.action ==
              aegis_access::AccountNodeScheduleAction::kReplaceRemovedNode,
          "removed active node must be replaced immediately");
  Require(removed.fence_before_stop && removed.retire_active_core,
          "removal must fence and retire old core");
  Require(removed.selected_node &&
              removed.selected_node->node_id == "@node:sg02",
          "replacement must select first node in server order");

  // RB04: Account switch purges previous account state and selects new account's first node.
  const auto n_acct2 = MakeNode("us01", "us1.example.com");
  const auto switched =
      scheduler.ApplyCatalog("acct-2", 1, false, false, {n_acct2});
  Require(
      switched.action ==
          aegis_access::AccountNodeScheduleAction::kSwitchAccountAndSelectNode,
      "account switch must revoke old account and select new node");
  Require(switched.account_switched && switched.purge_account_state &&
              switched.fence_before_stop && switched.retire_active_core,
          "account switch must purge old account state and fence/retire old core");
  Require(switched.selected_node &&
              switched.selected_node->node_id == "@node:us01",
          "new account's first node must be selected");

  // Catalog failure fails closed without leaking to direct.
  const auto bad_catalog =
      scheduler.ApplyCatalog("acct-2", 2, false, /*failed=*/true, {});
  Require(bad_catalog.action ==
              aegis_access::AccountNodeScheduleAction::kFenceUnavailable,
          "catalog failure must fence unavailable");
  Require(!scheduler.active_node().has_value(),
          "catalog failure must clear active node");

  // Sign-out / 401 / 403 / cookie deletion revokes and purges immediately.
  const auto signed_out =
      scheduler.ApplyCatalog("", 0, false, false, {});
  Require(signed_out.action ==
              aegis_access::AccountNodeScheduleAction::kRevokeAndPurgeAccount,
          "sign-out must revoke and purge account");
  Require(signed_out.purge_account_state && signed_out.fence_before_stop,
          "sign-out must fence and purge account state");
  Require(
      scheduler.state() == aegis_access::AccountNodeSchedulerState::kSignedOut,
      "state must be kSignedOut");
}

aegis_access::ValidatedPortalProxyNode MakeHysteria2Node(
    const std::string& id,
    const std::string& host) {
  aegis_access::PortalProxyNodeInput raw;
  raw.id = id;
  raw.name = "Node " + id + " · Hysteria2";
  raw.host = host;
  raw.port = 8443;
  raw.server_name = host;
  raw.protocol = "hysteria2";
  raw.auth = "hy2-auth-secret";
  const auto validated = aegis_access::ValidatePortalProxyNode(raw);
  Require(validated.has_value(), "synthetic hy2 node must validate");
  return *validated;
}

aegis_access::ValidatedPortalProxyNode MakeXhttpCdnNode(
    const std::string& id,
    const std::string& host) {
  aegis_access::PortalProxyNodeInput raw;
  raw.id = id;
  raw.name = "US-XHTTP-CF · VLESS + XHTTP";
  raw.host = host;
  raw.port = 443;
  raw.server_name = host;
  raw.uuid = "550e8400-e29b-41d4-a716-446655440000";
  raw.protocol = "vless";
  raw.transport = "xhttp";
  raw.security = "tls";
  raw.path = "/xhttp";
  const auto validated = aegis_access::ValidatePortalProxyNode(raw);
  Require(validated.has_value(), "synthetic xhttp node must validate");
  return *validated;
}

void TestTieredCongestionUdpThrottleAndCdnFallback() {
  aegis_access::AccountNodeScheduler scheduler;
  const auto v1 = MakeNode("vless01", "v1.example.com");
  const auto v2 = MakeNode("vless02", "v2.example.com");
  const auto hy = MakeHysteria2Node("hy01", "hy1.example.com");
  const auto cf = MakeXhttpCdnNode("us-xhttp-cf", "cf.example.com");

  // Even if server lists HY2 and CF first, Tier 1 (VLESS REALITY Vision) is
  // always selected first for daily traffic.
  const auto init =
      scheduler.ApplyCatalog("acct-tiered", 1, false, false, {hy, cf, v1, v2});
  Require(init.action == aegis_access::AccountNodeScheduleAction::kSelectNode,
          "initial selection picks Tier 1");
  Require(init.selected_node && init.selected_node->node_id == "@node:vless01",
          "must pick first Tier 1 VLESS REALITY node");

  // Healthy low-latency probe stays on Tier 1.
  const auto fast =
      scheduler.RecordProbeSuccessWithLatency(init.schedule_epoch, 90);
  Require(fast.action == aegis_access::AccountNodeScheduleAction::kKeepActive,
          "low latency keeps Tier 1 active");

  // Peak congestion (2 consecutive >= 500ms probes) promotes to Tier 2 Hysteria2.
  const auto slow1 =
      scheduler.RecordProbeSuccessWithLatency(init.schedule_epoch, 620);
  Require(slow1.action == aegis_access::AccountNodeScheduleAction::kKeepActive,
          "single high-latency probe waits for confirmation");
  const auto slow2 =
      scheduler.RecordProbeSuccessWithLatency(init.schedule_epoch, 680);
  Require(slow2.action ==
              aegis_access::AccountNodeScheduleAction::kPromoteToUdpBoost,
          "2nd high-latency probe promotes to Hysteria2");
  Require(slow2.fence_before_stop && slow2.retire_active_core &&
              slow2.never_replay_writes,
          "UDP promotion must fence and avoid write replay");
  Require(slow2.selected_node && slow2.selected_node->node_id == "@node:hy01",
          "must select Hysteria2 node");

  // Local ISP UDP QoS shaping: Hysteria2 probe is slower (>= 680ms) -> mark
  // UDP throttled and fall back cleanly to Tier 1 without flapping.
  const auto udp_slow =
      scheduler.RecordProbeSuccessWithLatency(slow2.schedule_epoch, 850);
  Require(
      udp_slow.action ==
          aegis_access::AccountNodeScheduleAction::kFallbackFromUdpThrottle,
      "slower Hysteria2 probe must detect local UDP throttling and fall back");
  Require(scheduler.udp_throttled_in_current_network(),
          "scheduler must remember UDP throttling in current network");
  Require(udp_slow.selected_node &&
              udp_slow.selected_node->node_id == "@node:vless01",
          "must return to prior Tier 1 node");

  // Subsequent high-latency probes or HD video demand in the same throttled
  // network must NOT flap back to Hysteria2.
  scheduler.RecordHighBandwidthVideoDemand();
  const auto no_flap =
      scheduler.RecordProbeSuccessWithLatency(udp_slow.schedule_epoch, 700);
  Require(no_flap.action == aegis_access::AccountNodeScheduleAction::kKeepActive,
          "UDP throttled network must not flap back to Hysteria2");

  // Network switch clears UDP throttle flag -> HD video demand + single 300ms
  // probe promotes to Hysteria2, and faster 120ms probe keeps Hysteria2 sticky!
  const auto net_chg = scheduler.OnNetworkChanged();
  Require(net_chg.action == aegis_access::AccountNodeScheduleAction::kKeepActive,
          "network change while on Tier 1 stays on Tier 1");
  Require(!scheduler.udp_throttled_in_current_network(),
          "network change must clear UDP throttle flag");
  scheduler.RecordHighBandwidthVideoDemand();
  const auto video_promo =
      scheduler.RecordProbeSuccessWithLatency(udp_slow.schedule_epoch, 300);
  Require(video_promo.action ==
              aegis_access::AccountNodeScheduleAction::kPromoteToUdpBoost,
          "HD video slow probe promotes to Hysteria2");
  const auto hy_fast =
      scheduler.RecordProbeSuccessWithLatency(video_promo.schedule_epoch, 120);
  Require(hy_fast.action == aegis_access::AccountNodeScheduleAction::kKeepActive,
          "faster Hysteria2 stays sticky");
  Require(scheduler.active_node()->node_id == "@node:hy01",
          "active node remains hy01");

  // Now simulate ALL direct nodes going down: hy01 fails -> tries untried Tier 1
  // vless01 -> vless02 -> ONLY THEN falls back to Tier 3 US-XHTTP-CF!
  const auto f_hy =
      scheduler.RecordCoreExitOrPrepareFailure(video_promo.schedule_epoch);
  Require(f_hy.selected_node && f_hy.selected_node->node_id == "@node:vless01",
          "hy01 failure falls back to untried Tier 1 vless01");
  const auto f_v1 =
      scheduler.RecordCoreExitOrPrepareFailure(f_hy.schedule_epoch);
  Require(f_v1.selected_node && f_v1.selected_node->node_id == "@node:vless02",
          "vless01 failure advances to vless02");
  const auto f_v2 =
      scheduler.RecordCoreExitOrPrepareFailure(f_v1.schedule_epoch);
  Require(f_v2.action ==
              aegis_access::AccountNodeScheduleAction::kFallbackToCdn,
          "exhausting all direct nodes must fall back to Tier 3 CDN");
  Require(f_v2.selected_node &&
              f_v2.selected_node->node_id == "@node:us-xhttp-cf",
          "must select US-XHTTP-CF");

  // Periodic recovery after 5 steady healthy CDN probes tries Tier 1 again, and
  // if Tier 1 is still down it falls right back to US-XHTTP-CF!
  uint64_t cf_epoch = f_v2.schedule_epoch;
  for (uint32_t i = 0; i < aegis_access::kAccountNodeCdnRecoveryProbeThreshold - 1;
       ++i) {
    const auto steady = scheduler.RecordProbeSuccessWithLatency(cf_epoch, 180);
    Require(steady.action == aegis_access::AccountNodeScheduleAction::kKeepActive,
            "steady CDN probes wait until recovery interval");
  }
  const auto recover = scheduler.RecordProbeSuccessWithLatency(cf_epoch, 180);
  Require(recover.action ==
              aegis_access::AccountNodeScheduleAction::kRecoverToPrimaryDirect,
          "5th CDN probe attempts recovery back to Tier 1");
  Require(recover.selected_node &&
              recover.selected_node->node_id == "@node:vless01",
          "recovery selects Tier 1 vless01");

  // If direct nodes are still dead, failover returns right back to US-XHTTP-CF.
  const auto still_dead_1 =
      scheduler.RecordCoreExitOrPrepareFailure(recover.schedule_epoch);
  const auto still_dead_2 =
      scheduler.RecordCoreExitOrPrepareFailure(still_dead_1.schedule_epoch);
  Require(still_dead_2.action ==
              aegis_access::AccountNodeScheduleAction::kFallbackToCdn,
          "failed direct recovery returns to US-XHTTP-CF");
  Require(still_dead_2.selected_node &&
              still_dead_2.selected_node->node_id == "@node:us-xhttp-cf",
          "returns to US-XHTTP-CF");

  // Network change while on CDN also resets UDP throttling and retries Tier 1.
  const auto net_recover = scheduler.OnNetworkChanged();
  Require(net_recover.action ==
              aegis_access::AccountNodeScheduleAction::kRecoverToPrimaryDirect,
          "network change on CDN triggers direct recovery");
  Require(!scheduler.udp_throttled_in_current_network(),
          "network change resets UDP throttle");

  // Video host classification helper (exact + subdomain, rejecting suffix spoof).
  Require(aegis_access::IsHighBandwidthVideoHost("www.youtube.com"),
          "www.youtube.com is video");
  Require(aegis_access::IsHighBandwidthVideoHost("bilibili.com"),
          "bilibili.com is video");
  Require(!aegis_access::IsHighBandwidthVideoHost("notyoutube.com"),
          "suffix spoof must not match video");
  Require(!aegis_access::IsHighBandwidthVideoHost("example.com"),
          "ordinary host is not video");
}

}  // namespace

int main() {
  TestBindingMetadataContract();
  TestStickyServerOrderSelectionAndReorder();
  TestTwoProbeFailuresAndCoreExitFailover();
  TestNodeRemovalParameterRotationAndAccountRevocation();
  TestTieredCongestionUdpThrottleAndCdnFallback();
  std::cout << "PASS access_account_node_scheduler_test\n";
  return 0;
}
