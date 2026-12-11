// Copyright 2026 GCSA

#ifndef CONTENT_PUBLIC_BROWSER_SITE_GEOLOCATION_PIN_H_
#define CONTENT_PUBLIC_BROWSER_SITE_GEOLOCATION_PIN_H_

#include <optional>

#include "base/functional/callback.h"
#include "content/common/content_export.h"

class GURL;

namespace content {
class BrowserContext;
class RenderFrameHost;

struct SiteGeolocationPin {
  double latitude;
  double longitude;
};

// 浏览器资料提供当前来源的手选位置。网页和渲染进程不能注册数据源。
using SiteGeolocationPinLookup =
    base::RepeatingCallback<std::optional<SiteGeolocationPin>(const GURL&)>;
CONTENT_EXPORT void SetSiteGeolocationPinLookup(
    BrowserContext* context,
    SiteGeolocationPinLookup lookup);
CONTENT_EXPORT std::optional<SiteGeolocationPin> GetSiteGeolocationPin(
    RenderFrameHost* frame);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_SITE_GEOLOCATION_PIN_H_
