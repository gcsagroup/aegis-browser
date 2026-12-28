// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_AEGIS_FILE_PREVIEW_NAVIGATION_THROTTLE_H_
#define CHROME_BROWSER_AEGIS_FILE_PREVIEW_NAVIGATION_THROTTLE_H_

namespace content {
class NavigationThrottleRegistry;
}

namespace aegis {
void MaybeAddFilePreviewThrottle(content::NavigationThrottleRegistry& registry);
}

#endif  // CHROME_BROWSER_AEGIS_FILE_PREVIEW_NAVIGATION_THROTTLE_H_
