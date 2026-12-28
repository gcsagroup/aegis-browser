// Copyright 2026 GCSA
#include "components/aegis_access/access_website_acceleration_mode.h"

#include <cstdlib>
#include <iostream>

namespace {

void Require(bool condition, const char* message) {
  if (!condition) {
    std::cerr << "FAIL: " << message << "\n";
    std::exit(1);
  }
}

void TestModeParsingAndPrivateIsolation() {
  using aegis_access::EffectiveWebsiteAccelerationMode;
  using aegis_access::ParseWebsiteAccelerationMode;
  using aegis_access::ParseWebsiteSiteRouteChoice;
  using aegis_access::WebsiteAccelerationMode;
  using aegis_access::WebsiteAccelerationModeToString;
  using aegis_access::WebsiteSiteRouteChoice;
  using aegis_access::WebsiteSiteRouteChoiceToString;

  Require(ParseWebsiteAccelerationMode("manual") ==
              WebsiteAccelerationMode::kManual,
          "manual must parse");
  Require(ParseWebsiteAccelerationMode("auto") ==
              WebsiteAccelerationMode::kAutomatic,
          "auto must parse");
  Require(ParseWebsiteAccelerationMode("global") ==
              WebsiteAccelerationMode::kGlobal,
          "global must parse");
  Require(!ParseWebsiteAccelerationMode("direct").has_value(),
          "legacy direct string must not parse as website mode");
  Require(WebsiteAccelerationModeToString(WebsiteAccelerationMode::kGlobal) ==
              "global",
          "global serialize");

  Require(ParseWebsiteSiteRouteChoice("follow") ==
              WebsiteSiteRouteChoice::kFollowMode,
          "follow choice must parse");
  Require(ParseWebsiteSiteRouteChoice("service") ==
              WebsiteSiteRouteChoice::kUseService,
          "service choice must parse");
  Require(ParseWebsiteSiteRouteChoice("original") ==
              WebsiteSiteRouteChoice::kUseOriginal,
          "original choice must parse");
  Require(!ParseWebsiteSiteRouteChoice("node:1").has_value(),
          "node selector must be rejected as site route choice");
  Require(WebsiteSiteRouteChoiceToString(WebsiteSiteRouteChoice::kUseOriginal) ==
              "original",
          "original serialize");

  // Private/OTR windows never inherit regular-profile Global or Automatic mode.
  Require(EffectiveWebsiteAccelerationMode(WebsiteAccelerationMode::kGlobal,
                                           /*is_off_the_record=*/true,
                                           /*account_acceleration_admitted=*/true) ==
              WebsiteAccelerationMode::kManual,
          "OTR window must stay independent in Manual mode");
  // Release builds outside Beta admission fail closed to Manual.
  Require(EffectiveWebsiteAccelerationMode(WebsiteAccelerationMode::kGlobal,
                                           /*is_off_the_record=*/false,
                                           /*account_acceleration_admitted=*/false) ==
              WebsiteAccelerationMode::kManual,
          "unadmitted build must resolve to Manual");
  // Beta builds (global_mode_admitted = false) unconditionally downgrade stored
  // Global mode to Manual while keeping Automatic mode admitted.
  Require(EffectiveWebsiteAccelerationMode(WebsiteAccelerationMode::kGlobal,
                                           /*is_off_the_record=*/false,
                                           /*account_acceleration_admitted=*/true,
                                           /*global_mode_admitted=*/false) ==
              WebsiteAccelerationMode::kManual,
          "Beta build must downgrade stored Global mode to Manual");
  Require(EffectiveWebsiteAccelerationMode(WebsiteAccelerationMode::kAutomatic,
                                           /*is_off_the_record=*/false,
                                           /*account_acceleration_admitted=*/true,
                                           /*global_mode_admitted=*/false) ==
              WebsiteAccelerationMode::kAutomatic,
          "Beta build must keep Automatic mode admitted");
}

void TestGlobalFailClosedAndEnterprisePrecedence() {
  using aegis_access::EvaluateWebsiteGlobalMode;
  using aegis_access::GlobalModeAvailability;
  using aegis_access::WebsiteAccelerationMode;

  // Signed-out in Global mode fails closed and offers explicit "切回手动".
  const auto signed_out = EvaluateWebsiteGlobalMode(
      WebsiteAccelerationMode::kGlobal, /*is_off_the_record=*/false,
      /*account_acceleration_admitted=*/true,
      /*enterprise_proxy_managed=*/false, /*signed_in=*/false,
      /*catalog_loading=*/false, /*catalog_has_nodes=*/false,
      /*core_preparing=*/false, /*core_ready=*/false);
  Require(signed_out.availability == GlobalModeAvailability::kSignedOut,
          "signed-out global must report kSignedOut");
  Require(signed_out.fail_closed && signed_out.offer_switch_to_manual &&
              signed_out.install_partition_config,
          "signed-out global must fail closed with partition gate and offer manual switch");

  // Quota exhausted / empty catalog fails closed and offers "切回手动".
  const auto exhausted = EvaluateWebsiteGlobalMode(
      WebsiteAccelerationMode::kGlobal, false, true, false, /*signed_in=*/true,
      /*catalog_loading=*/false, /*catalog_has_nodes=*/false,
      /*core_preparing=*/false, /*core_ready=*/false);
  Require(exhausted.availability ==
              GlobalModeAvailability::kNoNodesOrQuotaExhausted,
          "empty catalog must report kNoNodesOrQuotaExhausted");
  Require(exhausted.fail_closed && exhausted.offer_switch_to_manual &&
              exhausted.install_partition_config,
          "exhausted global must fail closed and offer manual switch");

  // Enterprise proxy policy takes precedence over Global mode.
  const auto enterprise = EvaluateWebsiteGlobalMode(
      WebsiteAccelerationMode::kGlobal, false, true,
      /*enterprise_proxy_managed=*/true, /*signed_in=*/true, false, true, false,
      true);
  Require(enterprise.availability ==
              GlobalModeAvailability::kManagedByEnterprisePolicy,
          "enterprise policy must override global mode");
  Require(!enterprise.install_partition_config && !enterprise.fail_closed,
          "enterprise policy must not be overwritten by partition config");

  // Transient catalog verification/network failure reports ServiceUnavailable
  // (fail-closed) rather than falsely claiming quota exhaustion.
  const auto catalog_error = EvaluateWebsiteGlobalMode(
      WebsiteAccelerationMode::kGlobal, false, true, false, /*signed_in=*/true,
      /*catalog_loading=*/false, /*catalog_has_nodes=*/false,
      /*core_preparing=*/false, /*core_ready=*/false,
      /*catalog_failed=*/true);
  Require(catalog_error.availability ==
              GlobalModeAvailability::kServiceUnavailable,
          "catalog fetch failure must report kServiceUnavailable");
  Require(catalog_error.fail_closed && catalog_error.offer_switch_to_manual &&
              catalog_error.install_partition_config,
          "catalog fetch failure must remain fail-closed");

  // Healthy Global mode is ready and does not show fail-closed fallback button.
  const auto ready = EvaluateWebsiteGlobalMode(
      WebsiteAccelerationMode::kGlobal, false, true, false, true, false, true,
      false, /*core_ready=*/true);
  Require(ready.availability == GlobalModeAvailability::kReady,
          "healthy global mode must report kReady");
  Require(!ready.fail_closed && !ready.offer_switch_to_manual &&
              ready.install_partition_config,
          "healthy global mode installs live partition config");

  // Beta build ignores stored Global mode completely (not fail-closed, no partition config).
  const auto beta_global = EvaluateWebsiteGlobalMode(
      WebsiteAccelerationMode::kGlobal, false, true, false, true, false, true,
      false, /*core_ready=*/true, /*catalog_failed=*/false,
      /*global_mode_admitted=*/false);
  Require(beta_global.effective_mode == WebsiteAccelerationMode::kManual &&
              beta_global.availability == GlobalModeAvailability::kNotGlobal &&
              !beta_global.fail_closed && !beta_global.install_partition_config,
          "Beta build must downgrade Global evaluation to kNotGlobal/kManual");
}

void TestMandatoryGlobalBypasses() {
  using aegis_access::IsGlobalModeMandatoryBypassHost;
  constexpr std::string_view kPortal = "link.gcsa.com";

  Require(IsGlobalModeMandatoryBypassHost("link.gcsa.com", kPortal),
          "portal domain must bypass global proxy");
  Require(IsGlobalModeMandatoryBypassHost("auth.link.gcsa.com", kPortal),
          "portal subdomain must bypass global proxy");
  Require(!IsGlobalModeMandatoryBypassHost("evil-link.gcsa.com", kPortal),
          "lookalike prefix domain must NOT bypass global proxy");
  Require(!IsGlobalModeMandatoryBypassHost("example.com", kPortal),
          "ordinary public domain must use global proxy");

  for (const char* local_host :
       {"localhost", "api.localhost", "127.0.0.1", "127.1.2.3", "10.0.0.1",
        "172.16.0.1", "172.31.255.254", "192.168.1.1", "100.64.10.2",
        "169.254.1.2", "[::1]", "[fc00::1]", "[fd12:3456::1]", "[fe80::1]",
        "intranet", "nas.local", "router.lan", "printer.home.arpa",
        "corp.internal"}) {
    Require(IsGlobalModeMandatoryBypassHost(local_host, kPortal),
            local_host);
  }
  for (const char* public_host :
       {"8.8.8.8", "172.32.0.1", "100.128.0.1", "192.169.1.1",
        "[2001:4860:4860::8888]", "wikipedia.org"}) {
    Require(!IsGlobalModeMandatoryBypassHost(public_host, kPortal),
            public_host);
  }
}

}  // namespace

int main() {
  TestModeParsingAndPrivateIsolation();
  TestGlobalFailClosedAndEnterprisePrecedence();
  TestMandatoryGlobalBypasses();
  std::cout << "PASS access_website_acceleration_mode_test\n";
  return 0;
}
