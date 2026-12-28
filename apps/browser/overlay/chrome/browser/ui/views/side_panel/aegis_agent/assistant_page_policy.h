// Copyright 2026 GCSA

#ifndef CHROME_BROWSER_UI_VIEWS_SIDE_PANEL_AEGIS_AGENT_ASSISTANT_PAGE_POLICY_H_
#define CHROME_BROWSER_UI_VIEWS_SIDE_PANEL_AEGIS_AGENT_ASSISTANT_PAGE_POLICY_H_

#include "base/functional/callback.h"

class GURL;

namespace content {
class NavigationThrottleRegistry;
class WebContents;
}  // namespace content

namespace aegis::assistant {

// Only the native assistant carrier may attach this policy, before its fresh
// WebContents starts any navigation. The bootstrap fragment is validated but
// not retained. The native guard must remain a passive lifetime/identity check;
// it must not destroy or navigate the WebContents while a throttle is running.
bool AttachAssistantPagePolicy(
    content::WebContents* web_contents,
    const GURL& bootstrap_url,
    base::RepeatingCallback<bool()> service_current);

// Called for both network navigations and commits without a URL loader. Normal
// tabs without the native-only policy UserData do not receive this throttle.
void MaybeCreateAndAddAssistantPageNavigationThrottle(
    content::NavigationThrottleRegistry& registry);

}  // namespace aegis::assistant

#endif  // CHROME_BROWSER_UI_VIEWS_SIDE_PANEL_AEGIS_AGENT_ASSISTANT_PAGE_POLICY_H_
