// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_PAGE_TEXT_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_PAGE_TEXT_H_

#include <optional>
#include <string>
#include "base/values.h"

namespace optimization_guide::proto { class AnnotatedPageContent; }

namespace aegis::assistant {
inline constexpr int kPageReadVersion = 4;
// Shares the initial-read exclusion/flattening rules; only queries scan beyond 48KB.
bool ValidPageTextQuery(const base::DictValue& query);
std::optional<base::DictValue> ReadPageText(
    const optimization_guide::proto::AnnotatedPageContent& page,
    const base::DictValue* query, std::string& error);
}  // namespace aegis::assistant
#endif
