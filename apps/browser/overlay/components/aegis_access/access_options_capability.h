// Copyright 2026 GCSA
#ifndef COMPONENTS_AEGIS_ACCESS_ACCESS_OPTIONS_CAPABILITY_H_
#define COMPONENTS_AEGIS_ACCESS_ACCESS_OPTIONS_CAPABILITY_H_

#include <string_view>
#include "components/aegis_access/browser_request_metadata_seed.h"

namespace aegis_access {

enum class AccessProductChannel { kUnknown, kDebug, kAlpha, kBeta, kStable };
constexpr AccessProductChannel ParseAccessProductChannel(std::string_view value) {
  if (value == "debug") return AccessProductChannel::kDebug;
  if (value == "alpha") return AccessProductChannel::kAlpha;
  if (value == "beta") return AccessProductChannel::kBeta;
  if (value == "stable") return AccessProductChannel::kStable;
  return AccessProductChannel::kUnknown;
}
enum class AccessOptionsOperation { kPage, kRead, kWrite, kImport, kActivate };

struct AccessBuildIdentity {
  ChannelNamespace channel = ChannelNamespace::kInvalid;
  AccessProductChannel product = AccessProductChannel::kUnknown;
  bool internal_options = false;
  bool conflict = false;
};

// Inputs originate in native build flags and Chromium's own channel authority.
// A node resource can supply legacy ownership only for an unspecified product.
inline AccessBuildIdentity ResolveAccessBuildIdentity(
    AccessProductChannel product,
    BrowserReleaseChannel browser,
    ChannelNamespace bundled_channel,
    bool internal_options) {
  AccessBuildIdentity result;
  result.product = product;
  result.channel = MapBrowserReleaseChannel(browser);
  if (product == AccessProductChannel::kUnknown) {
    if (browser == BrowserReleaseChannel::kUnknown &&
        (bundled_channel == ChannelNamespace::kAlpha ||
         bundled_channel == ChannelNamespace::kBeta)) {
      result.channel = bundled_channel;
    }
    return result;
  }
  ChannelNamespace declared = ChannelNamespace::kInvalid;
  switch (product) {
    case AccessProductChannel::kDebug: declared = ChannelNamespace::kDev; break;
    case AccessProductChannel::kAlpha: declared = ChannelNamespace::kAlpha; break;
    case AccessProductChannel::kBeta: declared = ChannelNamespace::kBeta; break;
    case AccessProductChannel::kStable: declared = ChannelNamespace::kRelease; break;
    case AccessProductChannel::kUnknown: break;
  }
  result.conflict = declared == ChannelNamespace::kInvalid ||
      browser == BrowserReleaseChannel::kInvalid ||
      (browser == BrowserReleaseChannel::kBeta && declared != ChannelNamespace::kBeta) ||
      (browser == BrowserReleaseChannel::kStable && declared != ChannelNamespace::kRelease);
  if (result.conflict)
    return result;
  result.channel = declared;
  result.internal_options = internal_options &&
      (product == AccessProductChannel::kDebug || product == AccessProductChannel::kAlpha);
  return result;
}

inline bool CanUseAccessOptions(const AccessBuildIdentity& identity,
                               AccessOptionsOperation operation) {
  if (identity.conflict || !identity.internal_options ||
      (identity.product != AccessProductChannel::kDebug &&
       identity.product != AccessProductChannel::kAlpha)) {
    return false;
  }
  if ((identity.product == AccessProductChannel::kDebug && identity.channel != ChannelNamespace::kDev) ||
      (identity.product == AccessProductChannel::kAlpha && identity.channel != ChannelNamespace::kAlpha)) {
    return false;
  }
  switch (operation) {
    case AccessOptionsOperation::kPage:
    case AccessOptionsOperation::kRead:
    case AccessOptionsOperation::kWrite:
    case AccessOptionsOperation::kImport:
    case AccessOptionsOperation::kActivate:
      return true;
  }
  return false;
}

// Fixed remote HTTPS CONNECT proxies (`fixed-https:`) bypass the local Xray
// core and managed account/entitlement controls. Admit them only on
// non-official internal DEV/Alpha builds; Beta, Release, official builds, and
// conflicted build identities must stay fail-closed.
inline bool CanUseFixedHttpsProxy(const AccessBuildIdentity& identity,
                                  bool dev_local_node_allowed) {
  if (identity.conflict || !dev_local_node_allowed ||
      !ChannelAllowsFixedHttpsProxy(identity.channel)) {
    return false;
  }
  if (identity.product == AccessProductChannel::kBeta ||
      identity.product == AccessProductChannel::kStable) {
    return false;
  }
  return true;
}

// v1 Account & Website Acceleration rollout is gated to DEV, Alpha, and Beta
// channels for testing; Stable/Release builds (including unbranded official
// Release builds where dev_local_node_allowed is false) and conflicted build
// identities fail closed.
inline bool CanUseAccountAccelerationInBeta(const AccessBuildIdentity& identity,
                                            bool dev_local_node_allowed) {
  if (identity.conflict ||
      identity.product == AccessProductChannel::kStable ||
      identity.channel == ChannelNamespace::kRelease ||
      identity.channel == ChannelNamespace::kInvalid) {
    return false;
  }
  if (identity.channel == ChannelNamespace::kAlpha ||
      identity.channel == ChannelNamespace::kBeta) {
    return true;
  }
  if (identity.channel == ChannelNamespace::kDev) {
    return identity.product == AccessProductChannel::kDebug ||
           dev_local_node_allowed;
  }
  return false;
}

// Automatic-mode per-category Community selection and local custom .txt rule
// import are restricted strictly to DEV and Alpha builds; Beta and
// Stable/Release builds fail closed (hiding UI and ignoring stored settings).
inline bool CanUseAutomaticCategoriesAndCustomRules(
    const AccessBuildIdentity& identity,
    bool dev_local_node_allowed) {
  if (!CanUseAccountAccelerationInBeta(identity, dev_local_node_allowed)) {
    return false;
  }
  if (identity.channel == ChannelNamespace::kBeta ||
      identity.product == AccessProductChannel::kBeta) {
    return false;
  }
  return identity.channel == ChannelNamespace::kDev ||
         identity.channel == ChannelNamespace::kAlpha;
}

// Global ("全部使用代理") acceleration mode is restricted strictly to DEV and
// Alpha builds across macOS, iOS, and Android; Beta and Stable/Release builds
// hide the entry and unconditionally fall back to Manual mode.
inline bool CanUseGlobalAccelerationMode(
    const AccessBuildIdentity& identity,
    bool dev_local_node_allowed) {
  return CanUseAutomaticCategoriesAndCustomRules(identity,
                                                 dev_local_node_allowed);
}
}  // namespace aegis_access
#endif
