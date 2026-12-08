// Copyright 2026 GCSA

#include "chrome/browser/ui/views/side_panel/aegis_agent/assistant_page_policy.h"

#include <memory>
#include <string>
#include <utility>

#include "base/supports_user_data.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/web_contents.h"
#include "net/base/net_errors.h"
#include "net/http/http_response_headers.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace aegis::assistant {
namespace {

// The key and policy type are private; a renderer cannot opt an ordinary tab in.
const char kAssistantPagePolicyKey[] = "aegis_assistant_page_policy";

bool IsFreshWebContents(content::WebContents* web_contents) {
  auto& controller = web_contents->GetController();
  const auto* entry = controller.GetLastCommittedEntry();
  // M155 creates one initial blank entry even before the first navigation.
  // Reject reused/restored contents with pre-policy history or an active load.
  return controller.IsInitialNavigation() && controller.GetEntryCount() == 1 &&
         entry && entry->IsInitialEntry() && !entry->IsRestored() &&
         !controller.GetPendingEntry();
}

class AssistantPagePolicy : public base::SupportsUserData::Data {
 public:
  AssistantPagePolicy(const GURL& root,
                      base::RepeatingCallback<bool()> service_current)
      : root_(root),
        origin_(url::Origin::Create(root)),
        service_current_(std::move(service_current)) {}

  bool Allows(content::NavigationHandle& navigation) const {
    if (service_current_.is_null() || !service_current_.Run()) {
      return false;
    }
    // Document requests only. Fetch/SSE/other subresources do not pass through
    // a NavigationThrottle and retain their existing server authorization.
    return navigation.IsInPrimaryMainFrame() &&
           navigation.GetRequestMethod() == "GET" &&
           !navigation.IsPost() &&
           url::Origin::Create(navigation.GetURL()) == origin_ &&
           navigation.GetURL().GetWithoutRef() == root_;
  }

 private:
  // The capability never enters this object or a diagnostic.
  const GURL root_;
  const url::Origin origin_;
  const base::RepeatingCallback<bool()> service_current_;
};

AssistantPagePolicy* GetPolicy(content::WebContents* web_contents) {
  return web_contents
             ? static_cast<AssistantPagePolicy*>(
                   web_contents->GetUserData(kAssistantPagePolicyKey))
             : nullptr;
}

class AssistantPageNavigationThrottle : public content::NavigationThrottle {
 public:
  explicit AssistantPageNavigationThrottle(
      content::NavigationThrottleRegistry& registry)
      : content::NavigationThrottle(registry) {}

  ThrottleCheckResult WillStartRequest() override {
    return Allows() ? PROCEED : CANCEL_AND_IGNORE;
  }

  ThrottleCheckResult WillRedirectRequest() override {
    // Even an HTTP redirect back to this same root is not part of the carrier
    // contract. Check the runtime guard again, then fail closed in all cases.
    Allows();
    return CANCEL_AND_IGNORE;
  }

  ThrottleCheckResult WillProcessResponse() override {
    const auto* headers = navigation_handle()->GetResponseHeaders();
    if (!Allows() || navigation_handle()->IsErrorPage() ||
        navigation_handle()->GetNetErrorCode() != net::OK || !headers ||
        headers->response_code() != 200) {
      return CANCEL_AND_IGNORE;
    }
    return PROCEED;
  }

  ThrottleCheckResult WillFailRequest() override {
    // Never replace a failed service request with a committed browser error
    // document that could be mistaken for the assistant page.
    Allows();
    return CANCEL_AND_IGNORE;
  }

  ThrottleCheckResult WillCommitWithoutUrlLoader() override {
    // About/data/blob documents and non-primary frames are not allowed. The
    // root's same-document removal of its bootstrap fragment remains valid.
    // Renderer-synchronous history mutations do not run navigation throttles;
    // they do not fetch or grant access to another document or service.
    return Allows() && navigation_handle()->IsSameDocument()
               ? PROCEED
               : CANCEL_AND_IGNORE;
  }

  const char* GetNameForLogging() override {
    return "AegisAssistantPageNavigationThrottle";
  }

 private:
  bool Allows() const {
    auto* policy = GetPolicy(navigation_handle()->GetWebContents());
    return policy && policy->Allows(*navigation_handle());
  }
};

}  // namespace

bool AttachAssistantPagePolicy(
    content::WebContents* web_contents,
    const GURL& bootstrap_url,
    base::RepeatingCallback<bool()> service_current) {
  if (!web_contents || !IsAssistantMode() ||
      !IsAssistantProfileSupported(
          Profile::FromBrowserContext(web_contents->GetBrowserContext())) ||
      GetPolicy(web_contents) || !IsFreshWebContents(web_contents) ||
      !bootstrap_url.is_valid() || !bootstrap_url.SchemeIs("http") ||
      bootstrap_url.host() != "127.0.0.1" || !bootstrap_url.has_port() ||
      bootstrap_url.IntPort() <= 0 || bootstrap_url.IntPort() > 65535 ||
      bootstrap_url.has_username() || bootstrap_url.has_password() ||
      bootstrap_url.path() != "/" || bootstrap_url.has_query() ||
      !bootstrap_url.has_ref() || bootstrap_url.ref().size() != 64 ||
      bootstrap_url.ref().find_first_not_of("0123456789abcdef") !=
          std::string::npos ||
      service_current.is_null() || !service_current.Run()) {
    return false;
  }
  web_contents->SetUserData(
      kAssistantPagePolicyKey,
      std::make_unique<AssistantPagePolicy>(bootstrap_url.GetWithoutRef(),
                                            std::move(service_current)));
  return true;
}

void MaybeCreateAndAddAssistantPageNavigationThrottle(
    content::NavigationThrottleRegistry& registry) {
  if (GetPolicy(registry.GetNavigationHandle().GetWebContents())) {
    registry.AddThrottle(
        std::make_unique<AssistantPageNavigationThrottle>(registry));
  }
}

}  // namespace aegis::assistant
