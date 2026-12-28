// Copyright 2026 GCSA
#include "components/aegis_access/access_options_capability.h"
#include <cassert>
#include <iostream>

int main() {
  using namespace aegis_access;
  unsigned checks = 0;
  assert(ParseAccessProductChannel("debug") == AccessProductChannel::kDebug);
  assert(ParseAccessProductChannel("alpha") == AccessProductChannel::kAlpha);
  assert(ParseAccessProductChannel("beta") == AccessProductChannel::kBeta);
  assert(ParseAccessProductChannel("stable") == AccessProductChannel::kStable);
  assert(ParseAccessProductChannel("future") == AccessProductChannel::kUnknown);
  assert(ChannelAllowsFixedHttpsProxy(ChannelNamespace::kDev));
  assert(ChannelAllowsFixedHttpsProxy(ChannelNamespace::kAlpha));
  assert(!ChannelAllowsFixedHttpsProxy(ChannelNamespace::kBeta));
  assert(!ChannelAllowsFixedHttpsProxy(ChannelNamespace::kRelease));
  assert(!ChannelAllowsFixedHttpsProxy(ChannelNamespace::kInvalid));
  assert(EvaluateSiteBindingCompatibility(kCurrentSiteBindingContractVersion,
                                          kDefaultSiteBindingCoreId) ==
         SiteBindingCompatibility::kCompatible);
  assert(EvaluateSiteBindingCompatibility(0, "xray") ==
         SiteBindingCompatibility::kRequiresRebindUnsupportedVersion);
  assert(EvaluateSiteBindingCompatibility(2, "xray") ==
         SiteBindingCompatibility::kRequiresRebindUnsupportedVersion);
  assert(EvaluateSiteBindingCompatibility(1, "sing-box") ==
         SiteBindingCompatibility::kRequiresRebindUnsupportedCore);
  assert(EvaluateSiteBindingCompatibility(1, "") ==
         SiteBindingCompatibility::kRequiresRebindUnsupportedCore);
  checks += 15;
  for (auto product : {AccessProductChannel::kUnknown, AccessProductChannel::kDebug,
                       AccessProductChannel::kAlpha, AccessProductChannel::kBeta,
                       AccessProductChannel::kStable}) {
    for (auto browser : {BrowserReleaseChannel::kUnknown, BrowserReleaseChannel::kDev,
                         BrowserReleaseChannel::kCanary, BrowserReleaseChannel::kBeta,
                         BrowserReleaseChannel::kStable, BrowserReleaseChannel::kInvalid}) {
      for (bool enabled : {false, true}) {
        for (auto bundled : {ChannelNamespace::kInvalid, ChannelNamespace::kAlpha,
                             ChannelNamespace::kBeta}) {
          const auto identity = ResolveAccessBuildIdentity(product, browser, bundled, enabled);
          const bool internal = product == AccessProductChannel::kDebug ||
                                product == AccessProductChannel::kAlpha;
          const bool known_release = browser == BrowserReleaseChannel::kBeta ||
                                     browser == BrowserReleaseChannel::kStable;
          const bool compatible = !known_release ||
              (browser == BrowserReleaseChannel::kBeta && product == AccessProductChannel::kBeta) ||
              (browser == BrowserReleaseChannel::kStable && product == AccessProductChannel::kStable) ||
              product == AccessProductChannel::kUnknown;
          const bool admitted = enabled && internal && compatible &&
                                browser != BrowserReleaseChannel::kInvalid;
          for (auto operation : {AccessOptionsOperation::kPage, AccessOptionsOperation::kRead,
                                 AccessOptionsOperation::kWrite, AccessOptionsOperation::kImport,
                                 AccessOptionsOperation::kActivate}) {
            assert(CanUseAccessOptions(identity, operation) == admitted);
            ++checks;
          }
          for (bool dev_local_allowed : {false, true}) {
            const bool fixed_https_expected =
                dev_local_allowed && !identity.conflict &&
                product != AccessProductChannel::kBeta &&
                product != AccessProductChannel::kStable &&
                (identity.channel == ChannelNamespace::kDev ||
                 identity.channel == ChannelNamespace::kAlpha);
            assert(CanUseFixedHttpsProxy(identity, dev_local_allowed) ==
                   fixed_https_expected);
            ++checks;
            const bool beta_rollout_expected =
                !identity.conflict &&
                product != AccessProductChannel::kStable &&
                (identity.channel == ChannelNamespace::kAlpha ||
                 identity.channel == ChannelNamespace::kBeta ||
                 (identity.channel == ChannelNamespace::kDev &&
                  (product == AccessProductChannel::kDebug ||
                   dev_local_allowed)));
            assert(CanUseAccountAccelerationInBeta(identity,
                                                   dev_local_allowed) ==
                   beta_rollout_expected);
            ++checks;
            const bool dev_alpha_extensions_expected =
                beta_rollout_expected &&
                product != AccessProductChannel::kBeta &&
                identity.channel != ChannelNamespace::kBeta &&
                (identity.channel == ChannelNamespace::kDev ||
                 identity.channel == ChannelNamespace::kAlpha);
            assert(CanUseAutomaticCategoriesAndCustomRules(identity,
                                                           dev_local_allowed) ==
                   dev_alpha_extensions_expected);
            assert(CanUseGlobalAccelerationMode(identity, dev_local_allowed) ==
                   dev_alpha_extensions_expected);
            checks += 2;
          }
          if (product == AccessProductChannel::kUnknown) {
            const auto expected = browser == BrowserReleaseChannel::kUnknown &&
                bundled != ChannelNamespace::kInvalid ? bundled : MapBrowserReleaseChannel(browser);
            assert(identity.channel == expected);
            ++checks;
          }
          if (known_release) {
            assert(identity.channel == MapBrowserReleaseChannel(browser));
            ++checks;
          }
        }
      }
    }
  }
  const auto alpha = ResolveAccessBuildIdentity(AccessProductChannel::kAlpha,
      BrowserReleaseChannel::kUnknown, ChannelNamespace::kInvalid, true);
  assert(alpha.channel == ChannelNamespace::kAlpha && alpha.internal_options);
  assert(CanUseFixedHttpsProxy(alpha, /*dev_local_node_allowed=*/true));
  assert(!CanUseFixedHttpsProxy(alpha, /*dev_local_node_allowed=*/false));
  const auto unbranded_official_release = ResolveAccessBuildIdentity(
      AccessProductChannel::kUnknown, BrowserReleaseChannel::kUnknown,
      ChannelNamespace::kInvalid, false);
  assert(!CanUseFixedHttpsProxy(unbranded_official_release,
                                /*dev_local_node_allowed=*/false));
  assert(CanUseFixedHttpsProxy(unbranded_official_release,
                               /*dev_local_node_allowed=*/true));
  const auto beta = ResolveAccessBuildIdentity(AccessProductChannel::kBeta,
      BrowserReleaseChannel::kUnknown, ChannelNamespace::kAlpha, true);
  assert(beta.channel == ChannelNamespace::kBeta && !beta.internal_options);
  assert(!CanUseFixedHttpsProxy(beta, /*dev_local_node_allowed=*/true));
  const auto bundled_beta = ResolveAccessBuildIdentity(
      AccessProductChannel::kUnknown, BrowserReleaseChannel::kUnknown,
      ChannelNamespace::kBeta, false);
  assert(!CanUseFixedHttpsProxy(bundled_beta, /*dev_local_node_allowed=*/true));
  const auto conflict = ResolveAccessBuildIdentity(AccessProductChannel::kDebug,
      BrowserReleaseChannel::kStable, ChannelNamespace::kAlpha, true);
  assert(conflict.conflict && conflict.channel == ChannelNamespace::kRelease);
  assert(!CanUseFixedHttpsProxy(conflict, /*dev_local_node_allowed=*/true));
  auto inconsistent = alpha;
  inconsistent.channel = ChannelNamespace::kBeta;
  assert(!CanUseAccessOptions(inconsistent, AccessOptionsOperation::kActivate));
  assert(!CanUseFixedHttpsProxy(inconsistent, /*dev_local_node_allowed=*/true));
  assert(!CanUseAccessOptions(alpha, static_cast<AccessOptionsOperation>(999)));
  checks += 10;
  std::cout << "PASS: Access Options capability " << checks + 3 << " checks\n";
}
