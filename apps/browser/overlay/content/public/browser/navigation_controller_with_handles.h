// Copyright 2026 GCSA
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CONTENT_PUBLIC_BROWSER_NAVIGATION_CONTROLLER_WITH_HANDLES_H_
#define CONTENT_PUBLIC_BROWSER_NAVIGATION_CONTROLLER_WITH_HANDLES_H_

#include "base/functional/callback_forward.h"
#include "content/common/content_export.h"
#include "content/public/browser/navigation_controller.h"

namespace content {

class NavigationHandle;

// Reloads the expected committed GET entry through the normal reload path.
// Refuses pending, initial, error and non-GET entries before touching the
// controller. Like GoToIndex(), returned handles may not have started and can
// expire before commit. Empty does not prove that no navigation occurred.
CONTENT_EXPORT NavigationController::WeakNavigationHandleVector
ReloadGetDocument(NavigationController& controller,
                  int expected_entry_id,
                  ReloadType reload_type);

// Traverses only when Chromium's planned requests contain exactly one
// primary-document navigation. Validates the expected committed and target
// entries before selecting the pending entry.
CONTENT_EXPORT NavigationController::WeakNavigationHandleVector
TraversePrimaryDocument(NavigationController& controller,
                        int expected_entry_id,
                        int destination_index,
                        int destination_entry_id);

// Indicates whether every persisted frame in this browser history entry
// records a GET. This is narrower than inspecting the top frame's POST flag.
CONTENT_EXPORT bool NavigationEntryOnlyHasGetRequests(
    const NavigationEntry& entry);

// Suppresses transport retries for this browser-approved form POST. The
// browser-only callback observes each redirect on this same handle before
// navigation throttles run. The bool identifies a 303 converted to bodyless
// GET. This callback supplies a fact and does not exempt the navigation from
// any throttle. Register from DidStartNavigation, before creating the loader.
CONTENT_EXPORT bool ProtectApprovedFormPost(
    NavigationHandle& navigation,
    base::RepeatingCallback<void(NavigationHandle&, bool)> on_redirect);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_NAVIGATION_CONTROLLER_WITH_HANDLES_H_
