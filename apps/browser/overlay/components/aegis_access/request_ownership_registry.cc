// Copyright 2026 GCSA

#include "components/aegis_access/request_ownership_registry.h"

#include <utility>

namespace aegis_access {
namespace {

bool IsComplete(const RequestOwnershipRecord& record) {
  const auto& generations = record.generations;
  if (!generations.policy_generation || !generations.identity_generation ||
      !generations.network_epoch || !generations.base_proxy_config_generation)
    return false;
  switch (record.route) {
    case RequestOwnershipRoute::kProxy:
      return generations.selection_generation != 0;
    case RequestOwnershipRoute::kNative:
      return generations.selection_generation == 0;
  }
  return false;
}

bool IsKnown(RequestScheme scheme) {
  switch (scheme) {
    case RequestScheme::kHttp:
    case RequestScheme::kHttps:
    case RequestScheme::kWs:
    case RequestScheme::kWss:
      return true;
    case RequestScheme::kInvalid:
      return false;
  }
  return false;
}

bool HasExactlyOneAttributionToken(const RequestOwnershipRecord& record) {
  return record.document_token.empty() !=
         record.pending_navigation_token.empty();
}

bool HasExactlyOneAttributionToken(const RequestCancellationSelector& selector) {
  return selector.document_token.empty() !=
         selector.pending_navigation_token.empty();
}

bool HasValidRequestMetadata(const RequestOwnershipRecord& record) {
  return !record.request_id.empty() && IsCompleteOwner(record.owner) &&
         IsComplete(record) && !record.exact_host.empty() &&
         IsKnown(record.scheme) && record.port != 0;
}

bool HasValidAttribution(const RequestOwnershipRecord& record) {
  if (record.site_ownership_reliable) {
    return !record.top_level_site.empty() &&
           HasExactlyOneAttributionToken(record);
  }
  return record.top_level_site.empty() && record.document_token.empty() &&
         record.pending_navigation_token.empty();
}

bool IsValidRecord(const RequestOwnershipRecord& record) {
  return HasValidRequestMetadata(record) && HasValidAttribution(record);
}

bool IsValidSelector(const RequestCancellationSelector& selector) {
  if (selector.website_context &&
      selector.top_level_site != "http://" + selector.exact_host &&
      selector.top_level_site != "https://" + selector.exact_host) return false;
  return IsCompleteOwner(selector.owner) &&
         HasExactlyOneAttributionToken(selector) &&
         !selector.top_level_site.empty() && !selector.exact_host.empty() &&
         IsKnown(selector.scheme) && selector.port != 0;
}

bool MatchesSelector(const RequestOwnershipRecord& record,
                     const RequestCancellationSelector& selector) {
  if (selector.website_context) {
    return record.site_ownership_reliable && record.owner == selector.owner &&
        (record.top_level_site == "http://" + selector.exact_host ||
         record.top_level_site == "https://" + selector.exact_host);
  }
  if (!record.site_ownership_reliable || record.owner != selector.owner ||
      record.top_level_site != selector.top_level_site ||
      record.exact_host != selector.exact_host ||
      record.scheme != selector.scheme || record.port != selector.port) {
    return false;
  }
  if (!selector.document_token.empty()) {
    return record.document_token == selector.document_token &&
           record.pending_navigation_token.empty();
  }
  return record.document_token.empty() &&
         record.pending_navigation_token == selector.pending_navigation_token;
}

bool SameSelector(const RequestCancellationSelector& left,
                  const RequestCancellationSelector& right) {
  return left.owner == right.owner &&
         left.document_token == right.document_token &&
         left.pending_navigation_token == right.pending_navigation_token &&
         left.top_level_site == right.top_level_site &&
         left.exact_host == right.exact_host && left.scheme == right.scheme &&
         left.port == right.port && left.website_context == right.website_context;
}

bool IsValidBarrier(const RequestDispatchBarrier& barrier) {
  return !barrier.operation_id.empty() && barrier.operation_sequence != 0 &&
         IsValidSelector(barrier.selector);
}

RequestOwnershipStatus ValidateExpected(
    const RequestOwnershipRecord& record,
    const OwnershipKey& expected_owner,
    const GenerationTuple& expected_generations) {
  if (record.owner != expected_owner) {
    return RequestOwnershipStatus::kOwnershipMismatch;
  }
  if (record.generations != expected_generations) {
    return RequestOwnershipStatus::kStaleGeneration;
  }
  return RequestOwnershipStatus::kOk;
}

}  // namespace

bool RequestTerminationHandle::WaitsForRemoteTermination() const {
  return false;
}

bool IsValidRequestCancellationSelector(
    const RequestCancellationSelector& selector) {
  return IsValidSelector(selector);
}

bool SameRequestCancellationSelector(
    const RequestCancellationSelector& left,
    const RequestCancellationSelector& right) {
  return SameSelector(left, right);
}

RequestDispatchBarrierRegistry::RequestDispatchBarrierRegistry(
    size_t max_barriers)
    : max_barriers_(max_barriers) {}

RequestDispatchBarrierRegistry::~RequestDispatchBarrierRegistry() = default;

RequestDispatchBarrierStatus
RequestDispatchBarrierRegistry::InstallBlockBarrier(
    RequestDispatchBarrier barrier) {
  if (!IsValidBarrier(barrier)) {
    return RequestDispatchBarrierStatus::kInvalidBarrier;
  }

  for (auto& existing : barriers_) {
    if (!SameSelector(existing.selector, barrier.selector)) {
      continue;
    }
    if (existing.operation_sequence == barrier.operation_sequence &&
        existing.operation_id == barrier.operation_id) {
      return RequestDispatchBarrierStatus::kOk;
    }
    if (barrier.operation_sequence <= existing.operation_sequence) {
      return RequestDispatchBarrierStatus::kStaleOperation;
    }
    existing = std::move(barrier);
    return RequestDispatchBarrierStatus::kOk;
  }

  if (barriers_.size() >= max_barriers_) {
    return RequestDispatchBarrierStatus::kCapacityExceeded;
  }
  barriers_.push_back(std::move(barrier));
  return RequestDispatchBarrierStatus::kOk;
}

RequestDispatchEvaluationResult
RequestDispatchBarrierRegistry::EvaluateRequest(
    const RequestOwnershipRecord& record) const {
  if (!IsValidRecord(record)) {
    return {RequestDispatchBarrierStatus::kInvalidRequest,
            RequestDispatchDecision::kBlock, std::nullopt};
  }
  for (const auto& barrier : barriers_) {
    if (MatchesSelector(record, barrier.selector)) {
      return {RequestDispatchBarrierStatus::kOk,
              RequestDispatchDecision::kBlock, barrier};
    }
  }
  return {RequestDispatchBarrierStatus::kOk,
          RequestDispatchDecision::kAllow, std::nullopt};
}

RequestDispatchBarrierStatus
RequestDispatchBarrierRegistry::ReleaseBlockBarrier(
    const RequestCancellationSelector& selector,
    const std::string& operation_id,
    uint64_t operation_sequence) {
  if (!IsValidSelector(selector) || operation_id.empty() ||
      operation_sequence == 0) {
    return RequestDispatchBarrierStatus::kInvalidBarrier;
  }

  for (auto it = barriers_.begin(); it != barriers_.end(); ++it) {
    if (!SameSelector(it->selector, selector)) {
      continue;
    }
    if (it->operation_sequence != operation_sequence ||
        it->operation_id != operation_id) {
      return RequestDispatchBarrierStatus::kStaleOperation;
    }
    barriers_.erase(it);
    return RequestDispatchBarrierStatus::kOk;
  }
  return RequestDispatchBarrierStatus::kNotFound;
}

RequestOwnershipRegistry::RequestOwnershipRegistry(size_t max_entries)
    : max_entries_(max_entries) {}

RequestOwnershipRegistry::~RequestOwnershipRegistry() = default;

RequestOwnershipStatus RequestOwnershipRegistry::Register(
    RequestOwnershipRecord record) {
  if (!IsValidRecord(record)) {
    return RequestOwnershipStatus::kInvalidRecord;
  }
  if (entries_.contains(record.request_id)) {
    return RequestOwnershipStatus::kDuplicateRequestId;
  }
  if (entries_.size() >= max_entries_) {
    return RequestOwnershipStatus::kCapacityExceeded;
  }
  const std::string request_id = record.request_id;
  entries_.emplace(request_id,
                   Entry{std::move(record), RequestOwnershipLifecycle::kNew,
                         nullptr});
  return RequestOwnershipStatus::kOk;
}

RequestOwnershipLookupResult RequestOwnershipRegistry::Lookup(
    const std::string& request_id,
    const OwnershipKey& expected_owner,
    const GenerationTuple& expected_generations) const {
  const auto it = entries_.find(request_id);
  if (it == entries_.end()) {
    return {RequestOwnershipStatus::kNotFound, std::nullopt};
  }
  const RequestOwnershipStatus status = ValidateExpected(
      it->second.record, expected_owner, expected_generations);
  if (status != RequestOwnershipStatus::kOk) {
    return {status, std::nullopt};
  }
  return {RequestOwnershipStatus::kOk,
          RequestOwnershipSnapshot{it->second.record, it->second.lifecycle,
                                   it->second.termination_handle != nullptr}};
}

RequestOwnershipStatus RequestOwnershipRegistry::MarkDispatched(
    const std::string& request_id,
    const OwnershipKey& expected_owner,
    const GenerationTuple& expected_generations,
    std::unique_ptr<RequestTerminationHandle> termination_handle) {
  auto it = entries_.find(request_id);
  if (it == entries_.end()) {
    return RequestOwnershipStatus::kNotFound;
  }
  const RequestOwnershipStatus status = ValidateExpected(
      it->second.record, expected_owner, expected_generations);
  if (status != RequestOwnershipStatus::kOk) {
    return status;
  }
  if (it->second.lifecycle != RequestOwnershipLifecycle::kNew) {
    return RequestOwnershipStatus::kInvalidLifecycle;
  }
  if (!termination_handle) {
    return RequestOwnershipStatus::kMissingTerminationHandle;
  }
  it->second.lifecycle = RequestOwnershipLifecycle::kDispatched;
  it->second.termination_handle = std::move(termination_handle);
  return RequestOwnershipStatus::kOk;
}

RequestOwnershipStatus RequestOwnershipRegistry::MarkStreaming(
    const std::string& request_id,
    const OwnershipKey& expected_owner,
    const GenerationTuple& expected_generations) {
  auto it = entries_.find(request_id);
  if (it == entries_.end()) {
    return RequestOwnershipStatus::kNotFound;
  }
  const RequestOwnershipStatus status = ValidateExpected(
      it->second.record, expected_owner, expected_generations);
  if (status != RequestOwnershipStatus::kOk) {
    return status;
  }
  if (it->second.lifecycle != RequestOwnershipLifecycle::kDispatched ||
      it->second.termination_pending) {
    return RequestOwnershipStatus::kInvalidLifecycle;
  }
  it->second.lifecycle = RequestOwnershipLifecycle::kStreaming;
  return RequestOwnershipStatus::kOk;
}

RequestOwnershipStatus RequestOwnershipRegistry::FindAndValidateEntry(
    const std::string& request_id,
    const OwnershipKey& expected_owner,
    const GenerationTuple& expected_generations,
    Entry** entry) {
  auto it = entries_.find(request_id);
  if (it == entries_.end()) {
    return RequestOwnershipStatus::kNotFound;
  }
  const RequestOwnershipStatus status = ValidateExpected(
      it->second.record, expected_owner, expected_generations);
  if (status != RequestOwnershipStatus::kOk) {
    return status;
  }
  *entry = &it->second;
  return RequestOwnershipStatus::kOk;
}

RequestOwnershipTerminalResult RequestOwnershipRegistry::Complete(
    const std::string& request_id,
    const OwnershipKey& expected_owner,
    const GenerationTuple& expected_generations) {
  Entry* entry = nullptr;
  const RequestOwnershipStatus status = FindAndValidateEntry(
      request_id, expected_owner, expected_generations, &entry);
  if (status != RequestOwnershipStatus::kOk) {
    RequestOwnershipTerminalResult result;
    result.status = status;
    return result;
  }

  RequestOwnershipTerminalResult result;
  result.status = RequestOwnershipStatus::kOk;
  result.record = std::move(entry->record);
  result.previous_lifecycle = entry->lifecycle;
  entries_.erase(request_id);
  return result;
}

// static
RequestOwnershipRegistry::Cancellation
RequestOwnershipRegistry::PrepareCancellation(Entry& entry) {
  Cancellation cancellation;
  if (entry.lifecycle != RequestOwnershipLifecycle::kNew &&
      !entry.termination_handle && !entry.termination_pending) {
    cancellation.result.status = RequestOwnershipStatus::kMissingTerminationHandle;
    return cancellation;
  }

  cancellation.handle = std::move(entry.termination_handle);
  if (cancellation.handle) {
    entry.termination_pending = cancellation.handle->WaitsForRemoteTermination();
  }
  auto& result = cancellation.result;
  result.status = RequestOwnershipStatus::kOk;
  if (entry.termination_pending) {
    result.record = entry.record;
  } else {
    result.record = std::move(entry.record);
  }
  result.previous_lifecycle = entry.lifecycle;
  result.termination_invoked = !!cancellation.handle;
  result.termination_pending = entry.termination_pending;
  return cancellation;
}

RequestOwnershipTerminalResult RequestOwnershipRegistry::Cancel(
    const std::string& request_id,
    const OwnershipKey& expected_owner,
    const GenerationTuple& expected_generations) {
  Entry* entry = nullptr;
  const RequestOwnershipStatus status = FindAndValidateEntry(
      request_id, expected_owner, expected_generations, &entry);
  if (status != RequestOwnershipStatus::kOk) {
    RequestOwnershipTerminalResult result;
    result.status = status;
    return result;
  }

  Cancellation cancellation = PrepareCancellation(*entry);
  if (cancellation.result.status == RequestOwnershipStatus::kOk &&
      !cancellation.result.termination_pending) {
    entries_.erase(request_id);
  }
  // The terminal state is visible before calling an externally owned handle.
  if (cancellation.handle) {
    cancellation.handle->Terminate();
  }
  return std::move(cancellation.result);
}

RequestOwnershipBatchCancelResult
RequestOwnershipRegistry::CancelMatchingPageTarget(
    const RequestCancellationSelector& selector) {
  if (!IsValidSelector(selector)) {
    return {RequestOwnershipStatus::kInvalidCancellationSelector, {}};
  }
  for (const auto& item : entries_) {
    const Entry& entry = item.second;
    if (MatchesSelector(entry.record, selector) &&
        entry.lifecycle != RequestOwnershipLifecycle::kNew &&
        !entry.termination_handle && !entry.termination_pending) {
      return {RequestOwnershipStatus::kMissingTerminationHandle, {}};
    }
  }

  RequestOwnershipBatchCancelResult result;
  std::vector<std::unique_ptr<RequestTerminationHandle>> handles;
  for (auto it = entries_.begin(); it != entries_.end();) {
    auto current = it++;
    if (!MatchesSelector(current->second.record, selector)) {
      continue;
    }
    Cancellation cancellation = PrepareCancellation(current->second);
    if (!cancellation.result.termination_pending) {
      entries_.erase(current);
    }
    if (cancellation.handle) {
      handles.push_back(std::move(cancellation.handle));
    }
    result.cancellations.push_back(std::move(cancellation.result));
  }
  for (const auto& handle : handles) {
    handle->Terminate();
  }
  return result;
}

bool RequestOwnershipRegistry::HasPendingTerminations(
    const RequestCancellationSelector& selector) const {
  if (!IsValidSelector(selector)) {
    return false;
  }
  for (const auto& item : entries_) {
    if (item.second.termination_pending &&
        MatchesSelector(item.second.record, selector)) {
      return true;
    }
  }
  return false;
}

}  // namespace aegis_access
