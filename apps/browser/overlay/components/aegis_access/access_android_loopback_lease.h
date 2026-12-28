// Copyright 2026 GCSA
// Pure C++20 authenticated loopback lease & cold-start/restart recovery
// contract for Android's in-process Xray runtime (libaegis_android_access_core).
#ifndef COMPONENTS_AEGIS_ACCESS_ACCESS_ANDROID_LOOPBACK_LEASE_H_
#define COMPONENTS_AEGIS_ACCESS_ACCESS_ANDROID_LOOPBACK_LEASE_H_

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace aegis_access {

inline constexpr size_t kMaxLoopbackBasicCredentialBytes = 256;

// Validates one Basic authentication component against RFC 7617 and
// apps/browser/access-android-core/loopback.go. Control bytes (including
// NUL, CR, LF) and DEL are rejected; ':' is disallowed in usernames.
bool IsValidLoopbackBasicCredentialComponent(std::string_view value,
                                             bool allow_colon);

bool IsValidLoopbackBasicCredentials(std::string_view username,
                                     std::string_view password);

// Formats a "Basic <base64(username:password)>" header value when both
// components satisfy IsValidLoopbackBasicCredentials, or std::nullopt.
std::optional<std::string> FormatLoopbackBasicAuthorizationHeader(
    std::string_view username,
    std::string_view password);

enum class AndroidLoopbackLeaseStage {
  kIdle,
  kPausedReservation,
  kRegisteredAwaitingActivation,
  kActive,
  kRevokedHoldingPort,
  kDestroyed,
};

struct AndroidLoopbackReservation {
  std::string registration_id;
  uint16_t port = 0;
  uint64_t schedule_epoch = 0;
  uint64_t identity_generation = 0;
  uint64_t selection_generation = 0;
  uint64_t network_epoch = 0;

  bool operator==(const AndroidLoopbackReservation&) const = default;
};

// Enforces Android's 4-stage loopback lease lifecycle:
//   PrepareAuthenticatedHTTPLoopback (TCP_CLOSE paused reservation) ->
//   Upstream check + NetworkService registration ACK ->
//   ActivateLoopback (with remaining lease ms) ->
//   RevokeLoopback (wipes auth & resets tunnels, retains bound port until
//   NetworkService removal ACK completes) ->
//   Destroy.
class AndroidLoopbackLeaseController {
 public:
  AndroidLoopbackLeaseController();
  ~AndroidLoopbackLeaseController();

  AndroidLoopbackLeaseController(const AndroidLoopbackLeaseController&) =
      delete;
  AndroidLoopbackLeaseController& operator=(
      const AndroidLoopbackLeaseController&) = delete;

  AndroidLoopbackLeaseStage stage() const { return stage_; }
  const std::optional<AndroidLoopbackReservation>& reservation() const {
    return reservation_;
  }
  bool network_service_holds_port() const {
    return network_service_holds_port_;
  }
  uint32_t remaining_lease_ms() const { return remaining_lease_ms_; }

  bool BeginPausedReservation(AndroidLoopbackReservation reservation,
                              std::string_view username,
                              std::string_view password);

  // Records completion of NetworkService endpoint registration. If any epoch
  // or generation drifted while waiting, transitions to kRevokedHoldingPort
  // and returns false so the paused listener is never activated stale.
  bool RecordNetworkServiceRegistered(uint64_t current_schedule_epoch,
                                      uint64_t current_identity_generation,
                                      uint64_t current_selection_generation,
                                      uint64_t current_network_epoch,
                                      bool network_context_attached);

  bool CompleteActivation(uint32_t remaining_lease_ms);

  // Transitions to kRevokedHoldingPort after RevokeLoopback is issued.
  bool BeginRevocation(bool network_context_may_reference_port);

  // Marks that NetworkService has ACKed removal/replacement of the port.
  bool ConfirmNetworkServicePortRemoved();

  // True only when destroying the core will not free a bound loopback port
  // that NetworkService may still route requests to.
  bool CanDestroyCore() const;

  bool MarkDestroyed();

 private:
  AndroidLoopbackLeaseStage stage_ = AndroidLoopbackLeaseStage::kIdle;
  std::optional<AndroidLoopbackReservation> reservation_;
  bool network_service_holds_port_ = false;
  uint32_t remaining_lease_ms_ = 0;
};

enum class AndroidAccountRouteInstallKind {
  kNativeDirect,
  kFailClosedPlaceholder,
  kAuthenticatedLoopback,
};

struct AndroidAccountRouteInstallDecision {
  AndroidAccountRouteInstallKind kind =
      AndroidAccountRouteInstallKind::kNativeDirect;
  uint16_t port = 0;
  std::string proxy_authorization;

  bool operator==(const AndroidAccountRouteInstallDecision&) const = default;
};

// Determines what CustomProxyConfig proxy target and Basic credential should
// be installed on Android's default StoragePartition across cold start
// (process recycle), NetworkService crash/restart, active lease, and sign-out.
AndroidAccountRouteInstallDecision EvaluateAndroidAccountRouteInstall(
    bool has_protection_intent,
    bool network_service_restarted_unverified,
    AndroidLoopbackLeaseStage stage,
    uint16_t active_port,
    std::string_view basic_authorization);

}  // namespace aegis_access

#endif  // COMPONENTS_AEGIS_ACCESS_ACCESS_ANDROID_LOOPBACK_LEASE_H_
