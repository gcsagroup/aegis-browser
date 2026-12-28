// Copyright 2026 GCSA
#include "components/aegis_access/access_android_loopback_lease.h"

#include <cstdlib>
#include <iostream>
#include <string>

namespace {

void Require(bool condition, const char* message) {
  if (!condition) {
    std::cerr << "FAIL: " << message << "\n";
    std::exit(1);
  }
}

void TestBasicCredentialValidationAndEncoding() {
  using aegis_access::FormatLoopbackBasicAuthorizationHeader;
  using aegis_access::IsValidLoopbackBasicCredentialComponent;
  using aegis_access::IsValidLoopbackBasicCredentials;

  Require(!IsValidLoopbackBasicCredentialComponent("", false),
          "empty component must fail");
  Require(!IsValidLoopbackBasicCredentialComponent("user:name", false),
          "colon in username must fail");
  Require(IsValidLoopbackBasicCredentialComponent("pass:word", true),
          "colon in password must be allowed");
  Require(!IsValidLoopbackBasicCredentialComponent("bad\nline", true),
          "control byte must fail");
  Require(!IsValidLoopbackBasicCredentialComponent("bad\x7f", true),
          "DEL byte must fail");
  const std::string max_len(aegis_access::kMaxLoopbackBasicCredentialBytes,
                            'a');
  const std::string too_long(aegis_access::kMaxLoopbackBasicCredentialBytes + 1,
                             'a');
  Require(IsValidLoopbackBasicCredentials(max_len, max_len),
          "256-byte printable components must succeed");
  Require(!IsValidLoopbackBasicCredentials(too_long, "secret"),
          "257-byte username must fail");
  Require(!IsValidLoopbackBasicCredentials("u:ser", "secret"),
          "username with colon must fail");

  // RFC 4648 base64 padding lengths: mod 0, 1, 2.
  Require(FormatLoopbackBasicAuthorizationHeader("a", "b") == "Basic YTpi",
          "padding mod 0 vector must match");
  Require(FormatLoopbackBasicAuthorizationHeader("ab", "cd") ==
              "Basic YWI6Y2Q=",
          "padding mod 2 vector must match");
  Require(FormatLoopbackBasicAuthorizationHeader("a", "bcd") ==
              "Basic YTpiY2Q=",
          "padding mod 1 vector must match");
  Require(!FormatLoopbackBasicAuthorizationHeader("u:s", "p").has_value(),
          "invalid credentials must return nullopt");
}

void TestFourStageLeaseLifecycleAndPortRetention() {
  using aegis_access::AndroidLoopbackLeaseController;
  using aegis_access::AndroidLoopbackLeaseStage;
  using aegis_access::AndroidLoopbackReservation;

  AndroidLoopbackLeaseController controller;
  Require(controller.stage() == AndroidLoopbackLeaseStage::kIdle,
          "initial stage must be kIdle");
  Require(controller.CanDestroyCore(), "idle controller can destroy");
  Require(!controller.CompleteActivation(1000),
          "cannot activate before registration");
  Require(!controller.BeginRevocation(false),
          "cannot revoke from idle stage");
  Require(!controller.ConfirmNetworkServicePortRemoved(),
          "cannot confirm removal from idle stage");

  AndroidLoopbackReservation invalid_res;
  invalid_res.registration_id = "reg-1";
  invalid_res.port = 0;
  invalid_res.network_epoch = 1;
  Require(!controller.BeginPausedReservation(invalid_res, "user1", "pass1"),
          "port 0 reservation must fail");

  const AndroidLoopbackReservation res{
      .registration_id = "reg-1",
      .port = 41234,
      .schedule_epoch = 2,
      .identity_generation = 3,
      .selection_generation = 4,
      .network_epoch = 5,
  };
  Require(!controller.BeginPausedReservation(res, "bad:user", "pass1"),
          "invalid credentials must fail paused reservation");
  Require(controller.BeginPausedReservation(res, "user-1", "pass-1"),
          "valid paused reservation must succeed");
  Require(!controller.BeginPausedReservation(res, "user-1", "pass-1"),
          "duplicate paused reservation must fail");
  Require(controller.stage() == AndroidLoopbackLeaseStage::kPausedReservation,
          "stage must be kPausedReservation");
  Require(controller.reservation() == res,
          "reservation snapshot must be preserved");
  Require(!controller.CanDestroyCore(),
          "cannot destroy before revocation or while reserved");
  Require(!controller.MarkDestroyed(),
          "MarkDestroyed must refuse active reservation");

  Require(controller.RecordNetworkServiceRegistered(
              2, 3, 4, 5, /*network_context_attached=*/true),
          "matching registration ACK must transition to awaiting activation");
  Require(controller.stage() ==
              AndroidLoopbackLeaseStage::kRegisteredAwaitingActivation,
          "stage must await activation");
  Require(controller.network_service_holds_port(),
          "attached NetworkService must mark port held");
  Require(!controller.CompleteActivation(0),
          "zero remaining lease ms must be rejected");
  Require(controller.CompleteActivation(60000),
          "positive lease must activate");
  Require(controller.stage() == AndroidLoopbackLeaseStage::kActive,
          "stage must be kActive");
  Require(controller.remaining_lease_ms() == 60000u,
          "remaining lease ms must be recorded");

  // Revocation drains tunnels and wipes auth while retaining bound port
  // until NetworkService acknowledges removal.
  Require(controller.BeginRevocation(/*network_context_may_reference_port=*/true),
          "revocation from active must succeed");
  Require(controller.stage() == AndroidLoopbackLeaseStage::kRevokedHoldingPort,
          "revocation must hold port pending ACK");
  Require(!controller.CanDestroyCore(),
          "must NOT destroy core while NetworkService still holds port");
  Require(controller.ConfirmNetworkServicePortRemoved(),
          "confirm removal ACK must succeed");
  Require(controller.CanDestroyCore(),
          "may destroy core once NetworkService confirms port removed");
  Require(controller.MarkDestroyed(), "MarkDestroyed must succeed after ACK");
  Require(controller.MarkDestroyed(),
          "MarkDestroyed must be idempotent once destroyed");
}

void TestStaleEpochDriftRefusesActivationAndUnexposedRevoke() {
  using aegis_access::AndroidLoopbackLeaseController;
  using aegis_access::AndroidLoopbackLeaseStage;
  using aegis_access::AndroidLoopbackReservation;

  AndroidLoopbackLeaseController controller;
  Require(!controller.RecordNetworkServiceRegistered(1, 1, 1, 1, false),
          "registration cannot succeed from kIdle");
  const AndroidLoopbackReservation res{
      .registration_id = "reg-drift",
      .port = 42001,
      .schedule_epoch = 10,
      .identity_generation = 20,
      .selection_generation = 30,
      .network_epoch = 40,
  };
  Require(controller.BeginPausedReservation(res, "user-2", "pass-2"),
          "paused reservation must succeed");
  Require(!controller.RecordNetworkServiceRegistered(
              10, 20, 30, 41, /*network_context_attached=*/false),
          "drifted network_epoch must abort before activation");
  Require(controller.stage() == AndroidLoopbackLeaseStage::kRevokedHoldingPort,
          "drifted registration must transition to kRevokedHoldingPort");
  Require(controller.CanDestroyCore(),
          "when no NetworkContext holds port, core may destroy immediately");
  Require(controller.MarkDestroyed(), "MarkDestroyed must succeed");

  AndroidLoopbackLeaseController unattached;
  Require(unattached.BeginPausedReservation(res, "user-unattached",
                                            "pass-unattached"),
          "unattached paused reservation must succeed");
  Require(!unattached.RecordNetworkServiceRegistered(
              10, 20, 30, 40, /*network_context_attached=*/false),
          "unattached NetworkContext must refuse Stage 2->3 transition even "
          "when epochs match");
  Require(unattached.stage() == AndroidLoopbackLeaseStage::kRevokedHoldingPort,
          "unattached registration must transition to kRevokedHoldingPort");
  Require(unattached.CanDestroyCore(),
          "unattached registration may destroy core immediately");
  Require(unattached.MarkDestroyed(), "unattached destroy must succeed");

  AndroidLoopbackLeaseController unexposed;
  Require(unexposed.BeginPausedReservation(res, "user-3", "pass-3"),
          "second paused reservation must succeed");
  Require(unexposed.BeginRevocation(/*network_context_may_reference_port=*/false),
          "revoking unexposed paused reservation must succeed");
  Require(unexposed.CanDestroyCore(),
          "unexposed reservation does not wait for NetworkService ACK");
  Require(unexposed.MarkDestroyed(), "unexposed destroy must succeed");
}

void TestColdStartAndRestartRouteInstallDecisions() {
  using aegis_access::AndroidAccountRouteInstallKind;
  using aegis_access::AndroidLoopbackLeaseStage;
  using aegis_access::EvaluateAndroidAccountRouteInstall;

  const auto no_intent = EvaluateAndroidAccountRouteInstall(
      /*has_protection_intent=*/false,
      /*network_service_restarted_unverified=*/false,
      AndroidLoopbackLeaseStage::kActive, 41234, "Basic dTpw");
  Require(no_intent.kind == AndroidAccountRouteInstallKind::kNativeDirect,
          "no protection intent must stay native direct");

  const auto cold_start = EvaluateAndroidAccountRouteInstall(
      /*has_protection_intent=*/true,
      /*network_service_restarted_unverified=*/false,
      AndroidLoopbackLeaseStage::kPausedReservation, 41234, "Basic dTpw");
  Require(
      cold_start.kind == AndroidAccountRouteInstallKind::kFailClosedPlaceholder,
      "paused cold start must install fail-closed placeholder");
  Require(cold_start.port == 1 && cold_start.proxy_authorization.empty(),
          "fail-closed placeholder must use port 1 and empty auth");

  const auto restarted = EvaluateAndroidAccountRouteInstall(
      /*has_protection_intent=*/true,
      /*network_service_restarted_unverified=*/true,
      AndroidLoopbackLeaseStage::kActive, 41234, "Basic dTpw");
  Require(
      restarted.kind == AndroidAccountRouteInstallKind::kFailClosedPlaceholder,
      "NetworkService restart must scrub old credentials and fail closed");

  const auto active = EvaluateAndroidAccountRouteInstall(
      /*has_protection_intent=*/true,
      /*network_service_restarted_unverified=*/false,
      AndroidLoopbackLeaseStage::kActive, 41234, "Basic dTpw");
  Require(
      active.kind == AndroidAccountRouteInstallKind::kAuthenticatedLoopback,
      "active lease must install authenticated loopback endpoint");
  Require(active.port == 41234 && active.proxy_authorization == "Basic dTpw",
          "active decision must carry exact port and Basic auth");
}

}  // namespace

int main() {
  TestBasicCredentialValidationAndEncoding();
  TestFourStageLeaseLifecycleAndPortRetention();
  TestStaleEpochDriftRefusesActivationAndUnexposedRevoke();
  TestColdStartAndRestartRouteInstallDecisions();
  std::cout << "PASS access_android_loopback_lease_test\n";
  return 0;
}
