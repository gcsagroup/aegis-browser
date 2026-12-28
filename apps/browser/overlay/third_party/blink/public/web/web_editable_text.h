// Copyright 2026 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_PUBLIC_WEB_WEB_EDITABLE_TEXT_H_
#define THIRD_PARTY_BLINK_PUBLIC_WEB_WEB_EDITABLE_TEXT_H_

#include <optional>

#include "third_party/blink/public/platform/web_common.h"
#include "third_party/blink/public/platform/web_string.h"

namespace blink {
class WebElement;

// Complete plain editing text for an ordinary, author-declared editable root.
// Not available for inherited/ARIA-only editability, protected or unsupported
// descendants, or an over-budget root. This is a value fact, not authority.
BLINK_EXPORT std::optional<WebString> GetEditableRootTextForReplacement(
    const WebElement&);

// Replace that same root through Blink editing after checking its complete
// old value. May focus/select within this document; never activates a tab or
// uses the system clipboard/keyboard. Page callbacks can cancel the edit.
BLINK_EXPORT bool ReplaceEditableRootText(const WebElement&,
                                          const WebString& expected,
                                          const WebString& replacement);
}  // namespace blink
#endif  // THIRD_PARTY_BLINK_PUBLIC_WEB_WEB_EDITABLE_TEXT_H_
