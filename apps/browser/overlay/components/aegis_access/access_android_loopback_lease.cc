// Copyright 2026 GCSA
#include "components/aegis_access/access_android_loopback_lease.h"

#include <array>
#include <utility>

namespace aegis_access {
namespace {

constexpr std::string_view kBase64Alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

std::string EncodeBase64(std::string_view input) {
  std::string out;
  out.reserve(((input.size() + 2) / 3) * 4);
  size_t i = 0;
  while (i + 3 <= input.size()) {
    const uint32_t triple =
        (static_cast<uint32_t>(static_cast<unsigned char>(input[i])) << 16) |
        (static_cast<uint32_t>(static_cast<unsigned char>(input[i + 1])) << 8) |
        static_cast<uint32_t>(static_cast<unsigned char>(input[i + 2]));
    out.push_back(kBase64Alphabet[(triple >> 18) & 0x3f]);
    out.push_back(kBase64Alphabet[(triple >> 12) & 0x3f]);
    out.push_back(kBase64Alphabet[(triple >> 6) & 0x3f]);
    out.push_back(kBase64Alphabet[triple & 0x3f]);
    i += 3;
  }
  const size_t remaining = input.size() - i;
  if (remaining == 1) {
    const uint32_t b0 =
        static_cast<uint32_t>(static_cast<unsigned char>(input[i]));
    out.push_back(kBase64Alphabet[(b0 >> 2) & 0x3f]);
    out.push_back(kBase64Alphabet[(b0 & 0x03) << 4]);
    out.push_back('=');
    out.push_back('=');
  } else if (remaining == 2) {
    const uint32_t b0 =
        static_cast<uint32_t>(static_cast<unsigned char>(input[i]));
    const uint32_t b1 =
        static_cast<uint32_t>(static_cast<unsigned char>(input[i + 1]));
    out.push_back(kBase64Alphabet[(b0 >> 2) & 0x3f]);
    out.push_back(kBase64Alphabet[((b0 & 0x03) << 4) | ((b1 >> 4) & 0x0f)]);
    out.push_back(kBase64Alphabet[(b1 & 0x0f) << 2]);
    out.push_back('=');
  }
  return out;
}

void SecureZeroString(std::string& secret) {
  for (char& ch : secret) {
    *static_cast<volatile char*>(&ch) = 0;
  }
  secret.clear();
}

}  // namespace

bool IsValidLoopbackBasicCredentialComponent(std::string_view value,
                                             bool allow_colon) {
  if (value.empty() || value.size() > kMaxLoopbackBasicCredentialBytes) {
    return false;
  }
  for (unsigned char ch : value) {
    if (ch < 0x20 || ch > 0x7e) {
      return false;
    }
    if (!allow_colon && ch == ':') {
      return false;
    }
  }
  return true;
}

bool IsValidLoopbackBasicCredentials(std::string_view username,
                                     std::string_view password) {
  return IsValidLoopbackBasicCredentialComponent(username,
                                                 /*allow_colon=*/false) &&
         IsValidLoopbackBasicCredentialComponent(password,
                                                 /*allow_colon=*/true);
}

std::optional<std::string> FormatLoopbackBasicAuthorizationHeader(
    std::string_view username,
    std::string_view password) {
  if (!IsValidLoopbackBasicCredentials(username, password)) {
    return std::nullopt;
  }
  std::string combined;
  combined.reserve(username.size() + 1 + password.size());
  combined.append(username);
  combined.push_back(':');
  combined.append(password);
  std::string encoded = EncodeBase64(combined);
  SecureZeroString(combined);
  std::string header = "Basic " + encoded;
  SecureZeroString(encoded);
  return header;
}

AndroidLoopbackLeaseController::AndroidLoopbackLeaseController() = default;
AndroidLoopbackLeaseController::~AndroidLoopbackLeaseController() = default;

bool AndroidLoopbackLeaseController::BeginPausedReservation(
    AndroidLoopbackReservation reservation,
    std::string_view username,
    std::string_view password) {
  if (stage_ != AndroidLoopbackLeaseStage::kIdle ||
      reservation.registration_id.empty() || reservation.port == 0 ||
      reservation.network_epoch == 0 ||
      !IsValidLoopbackBasicCredentials(username, password)) {
    return false;
  }
  reservation_ = std::move(reservation);
  stage_ = AndroidLoopbackLeaseStage::kPausedReservation;
  network_service_holds_port_ = false;
  remaining_lease_ms_ = 0;
  return true;
}

bool AndroidLoopbackLeaseController::RecordNetworkServiceRegistered(
    uint64_t current_schedule_epoch,
    uint64_t current_identity_generation,
    uint64_t current_selection_generation,
    uint64_t current_network_epoch,
    bool network_context_attached) {
  if (stage_ != AndroidLoopbackLeaseStage::kPausedReservation ||
      !reservation_.has_value()) {
    return false;
  }
  network_service_holds_port_ = network_context_attached;
  if (!network_context_attached ||
      current_schedule_epoch != reservation_->schedule_epoch ||
      current_identity_generation != reservation_->identity_generation ||
      current_selection_generation != reservation_->selection_generation ||
      current_network_epoch != reservation_->network_epoch) {
    stage_ = AndroidLoopbackLeaseStage::kRevokedHoldingPort;
    return false;
  }
  stage_ = AndroidLoopbackLeaseStage::kRegisteredAwaitingActivation;
  return true;
}

bool AndroidLoopbackLeaseController::CompleteActivation(
    uint32_t remaining_lease_ms) {
  if (stage_ != AndroidLoopbackLeaseStage::kRegisteredAwaitingActivation ||
      remaining_lease_ms == 0) {
    return false;
  }
  remaining_lease_ms_ = remaining_lease_ms;
  stage_ = AndroidLoopbackLeaseStage::kActive;
  return true;
}

bool AndroidLoopbackLeaseController::BeginRevocation(
    bool network_context_may_reference_port) {
  if (stage_ != AndroidLoopbackLeaseStage::kPausedReservation &&
      stage_ != AndroidLoopbackLeaseStage::kRegisteredAwaitingActivation &&
      stage_ != AndroidLoopbackLeaseStage::kActive) {
    return false;
  }
  network_service_holds_port_ =
      network_service_holds_port_ || network_context_may_reference_port;
  stage_ = AndroidLoopbackLeaseStage::kRevokedHoldingPort;
  remaining_lease_ms_ = 0;
  return true;
}

bool AndroidLoopbackLeaseController::ConfirmNetworkServicePortRemoved() {
  if (stage_ != AndroidLoopbackLeaseStage::kRevokedHoldingPort) {
    return false;
  }
  network_service_holds_port_ = false;
  return true;
}

bool AndroidLoopbackLeaseController::CanDestroyCore() const {
  return stage_ == AndroidLoopbackLeaseStage::kIdle ||
         (stage_ == AndroidLoopbackLeaseStage::kRevokedHoldingPort &&
          !network_service_holds_port_);
}

bool AndroidLoopbackLeaseController::MarkDestroyed() {
  if (!CanDestroyCore() && stage_ != AndroidLoopbackLeaseStage::kDestroyed) {
    return false;
  }
  stage_ = AndroidLoopbackLeaseStage::kDestroyed;
  reservation_.reset();
  remaining_lease_ms_ = 0;
  return true;
}

AndroidAccountRouteInstallDecision EvaluateAndroidAccountRouteInstall(
    bool has_protection_intent,
    bool network_service_restarted_unverified,
    AndroidLoopbackLeaseStage stage,
    uint16_t active_port,
    std::string_view basic_authorization) {
  if (!has_protection_intent) {
    return {};
  }
  if (network_service_restarted_unverified ||
      stage != AndroidLoopbackLeaseStage::kActive || active_port == 0 ||
      basic_authorization.empty()) {
    return {
        .kind = AndroidAccountRouteInstallKind::kFailClosedPlaceholder,
        .port = 1,
        .proxy_authorization = {},
    };
  }
  return {
      .kind = AndroidAccountRouteInstallKind::kAuthenticatedLoopback,
      .port = active_port,
      .proxy_authorization = std::string(basic_authorization),
  };
}

}  // namespace aegis_access
