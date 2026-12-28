// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.
#ifndef THIRD_PARTY_BLINK_PUBLIC_WEB_WEB_OWNED_DRAG_H_
#define THIRD_PARTY_BLINK_PUBLIC_WEB_WEB_OWNED_DRAG_H_

#include <cstdint>
#include "third_party/blink/public/platform/web_common.h"
#include "ui/base/dragdrop/mojom/drag_drop_types.mojom-shared.h"
#include "ui/gfx/geometry/point_f.h"

namespace blink {
class WebLocalFrame;
class WebOwnedMouseInput;
struct WebOwnedDropResult {
  enum class Outcome { kRejected, kInterrupted, kDispatched };
  Outcome outcome = Outcome::kRejected;
  // This is a dispatch boundary fact, not proof of the website's business result.
  bool drop_dispatch_started = false;
  bool handled_by_page = false;
  ui::mojom::DragOperation operation = ui::mojom::DragOperation::kNone;
};

// Only an already captured native source is accepted. Payload and allowed
// operations come from that capture; callers cannot supply or replace either.
// First scope: one visible DHTML target in the original outermost Document.
BLINK_EXPORT WebOwnedDropResult DropOwnedDragToElement(
    WebLocalFrame& original_frame,
    const WebOwnedMouseInput&,
    int32_t observed_destination_dom_id,
    const gfx::PointF& point_in_viewport,
    const gfx::PointF& screen_point);
}  // namespace blink
#endif
