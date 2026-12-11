// Copyright 2026 GCSA

#include "content/public/browser/site_geolocation_pin.h"

#include <cmath>
#include <memory>
#include <utility>

#include "base/supports_user_data.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/render_frame_host.h"
#include "url/origin.h"

namespace content {
namespace {
const char kSitePinLookupKey = 0;

class SitePinData final : public base::SupportsUserData::Data {
 public:
  explicit SitePinData(SiteGeolocationPinLookup lookup)
      : lookup(std::move(lookup)) {}
  SiteGeolocationPinLookup lookup;
};
}  // namespace

void SetSiteGeolocationPinLookup(BrowserContext* context,
                                 SiteGeolocationPinLookup lookup) {
  context->SetUserData(&kSitePinLookupKey,
                       std::make_unique<SitePinData>(std::move(lookup)));
}

std::optional<SiteGeolocationPin> GetSiteGeolocationPin(
    RenderFrameHost* frame) {
  if (!frame || frame->GetLastCommittedOrigin().opaque()) {
    return std::nullopt;
  }
  const auto* data = static_cast<const SitePinData*>(
      frame->GetBrowserContext()->GetUserData(&kSitePinLookupKey));
  if (!data) {
    return std::nullopt;
  }
  auto pin = data->lookup.Run(frame->GetLastCommittedOrigin().GetURL());
  if (!pin || !std::isfinite(pin->latitude) || !std::isfinite(pin->longitude) ||
      std::abs(pin->latitude) > 90 || std::abs(pin->longitude) > 180) {
    return std::nullopt;
  }
  return pin;
}

}  // namespace content
