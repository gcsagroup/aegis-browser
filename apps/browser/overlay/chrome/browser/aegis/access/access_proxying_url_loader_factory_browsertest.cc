// Copyright 2026 GCSA

#include "chrome/browser/aegis/access/access_proxying_url_loader_factory.h"

#include <array>
#include <atomic>
#include <cstdint>
#include <limits>
#include <memory>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "base/base64.h"
#include "base/check.h"
#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/path_service.h"
#include "base/run_loop.h"
#include "base/synchronization/lock.h"
#include "base/unguessable_token.h"
#include "base/test/bind.h"
#include "base/test/run_until.h"
#include "base/test/scoped_feature_list.h"
#include "base/test/scoped_run_loop_timeout.h"
#include "base/test/simple_test_tick_clock.h"
#include "base/test/test_future.h"
#include "base/time/default_tick_clock.h"
#include "base/time/time.h"
#include "build/chromeos_buildflags.h"
#if BUILDFLAG(IS_MAC)
#include <arpa/inet.h>
#include <sys/socket.h>

#include "base/files/scoped_file.h"
#endif
#include "chrome/browser/aegis/access/access_browser_request_adapter.h"
#include "chrome/browser/aegis/access/access_identity_generation_source.h"
#include "chrome/browser/aegis/access/access_network_context_transport.h"
#include "chrome/browser/aegis/access/access_private_context_client.h"
#include "chrome/browser/aegis/access/access_proxy_selection_generation_source.h"
#include "chrome/browser/aegis/access/access_published_request_runtime.h"
#include "chrome/browser/aegis/access/access_request_dispatch_state.h"
#include "chrome/browser/aegis/access/access_service_coordinator.h"
#include "chrome/browser/aegis/access/access_site_proxy_bubble_controller.h"
#include "chrome/common/aegis/pref_names.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/navigation_predictor/search_engine_preconnector.h"
#include "chrome/browser/navigation_predictor/search_engine_preconnector_keyed_service_factory.h"
#include "chrome/browser/net/profile_network_context_service.h"
#include "chrome/browser/net/profile_network_context_service_factory.h"
#include "chrome/browser/predictors/predictors_features.h"
#include "chrome/browser/predictors/predictors_switches.h"
#include "chrome/browser/predictors/prefetch_manager.h"
#include "chrome/browser/predictors/resource_prefetch_predictor.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/profiles/profile_test_util.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/common/chrome_paths.h"
#include "chrome/common/chrome_switches.h"
#include "chrome/test/base/in_process_browser_test.h"
#include "chrome/test/base/testing_profile.h"
#include "chrome/test/base/ui_test_utils.h"
#include "components/aegis_access/access_identity_generation_state.h"
#include "components/aegis_access/access_proxy_selection_generation_state.h"
#include "components/aegis_access/request_policy_context.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/common/content_features.h"
#include "content/public/test/back_forward_cache_util.h"
#include "content/public/test/browser_test.h"
#include "content/public/test/browser_test_utils.h"
#include "content/public/test/test_navigation_observer.h"
#include "content/public/test/url_loader_interceptor.h"
#include "mojo/public/cpp/bindings/receiver_set.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/base/auth.h"
#include "net/base/host_port_pair.h"
#include "net/base/load_flags.h"
#include "net/base/net_errors.h"
#include "net/dns/mock_host_resolver.h"
#include "net/http/http_status_code.h"
#include "net/traffic_annotation/network_traffic_annotation_test_helper.h"
#include "net/test/embedded_test_server/connection_tracker.h"
#include "net/test/embedded_test_server/controllable_http_response.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "net/test/embedded_test_server/http_request.h"
#include "net/test/embedded_test_server/http_response.h"
#include "services/network/public/cpp/network_switches.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/cpp/wrapper_shared_url_loader_factory.h"
#include "services/network/public/mojom/aegis_access_route.mojom.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/url_loader_factory_builder.h"
#include "services/network/public/cpp/url_loader_completion_status.h"
#include "services/network/public/cpp/weak_wrapper_shared_url_loader_factory.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "services/network/public/mojom/network_context.mojom.h"
#include "services/network/test/test_url_loader_factory.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace aegis::access {

class AccessRuleStoreTestPeer {
 public:
  static StoreStatus Import(AccessRuleStore* store, StoredAccessRule rule) {
    return store->ImportIndependentRuleForTesting(std::move(rule));
  }

  static AccessStoreBinding Ephemeral(const OwnershipKey& owner) {
    return AccessStoreBinding(AccessStoreKind::kEphemeralProfile, owner.channel,
                              "prepared-browser-test", owner.profile_token, {}, {});
  }
};

namespace {

constexpr char kTargetHost[] = "target.example";
constexpr char kTrailingDotTargetHost[] = "target.example.";
constexpr char kUnselectedRedirectHost[] = "redirect-unselected.example";
constexpr char kRejectedRedirectHost[] = "redirect-rejected.example";
constexpr char kProxyGroup[] = "proxy-group-browser-test";

StoredAccessRule MakeProfileRule(std::string id,
                                 const OwnershipKey& owner,
                                 std::string host,
                                 AccessMode mode,
                                 uint64_t generation) {
  StoredAccessRule rule;
  rule.policy.rule_id = std::move(id);
  rule.policy.owner = owner;
  rule.policy.scope = PolicyScope::kProfile;
  rule.policy.destination_host = std::move(host);
  rule.policy.schemes = {RequestScheme::kHttp};
  rule.policy.ports.scope = PortScope::kAllBrowserPermitted;
  rule.policy.mode = mode;
  if (mode == AccessMode::kProxy)
    rule.policy.proxy_group_id = kProxyGroup;
  rule.policy.protection_override = ProtectionOverride::kNone;
  rule.policy.row_revision = generation;
  rule.policy.last_operation_sequence = generation;
  rule.source = StoredRuleSource::kTestFixture;
  rule.lifetime = StoredRuleLifetime::kPersistent;
  return rule;
}

SiteGroupMutationRequest PreparedNavigationRequest(const OwnershipKey& owner) {
  SiteGroupMutationRequest request;
  request.operation_id = "prepared-navigation";
  request.request_fingerprint = "prepared-navigation-fingerprint";
  request.candidate_group = {
      .site_toggle_id = "navigation-toggle",
      .canonical_host = kTargetHost,
      .owner = owner,
      .http_top_level_site = "http://target.example",
      .https_top_level_site = "https://target.example",
      .member_rule_ids = {"navigation:http", "navigation:https"},
  };
  for (const auto& scheme : {std::string("http"), std::string("https")}) {
    request.candidate_members.push_back({
        .rule_id = "navigation:" + scheme,
        .owner = owner,
        .site_toggle_id = "navigation-toggle",
        .top_level_site = scheme + "://target.example",
        .exact_host = kTargetHost,
        .schemes = {RequestScheme::kHttp, RequestScheme::kHttps,
                    RequestScheme::kWs, RequestScheme::kWss},
        .ports = PortScope::kAllBrowserPermitted,
        .mode = AccessMode::kProxy,
        .proxy_group_id = kProxyGroup,
        .protection_override = ProtectionOverride::kNone,
    });
  }
  return request;
}

enum class ServiceWorkerRequestKind {
  kOther,
  kMainScript,
  kImportedScript,
  kData,
};

ServiceWorkerRequestKind ClassifyServiceWorkerRequest(
    const net::test_server::HttpRequest& request) {
  if (request.relative_url.find("/aegis-service-worker.js") !=
      std::string::npos) {
    return ServiceWorkerRequestKind::kMainScript;
  }
  if (request.relative_url.find("/aegis-service-worker-imported.js") !=
      std::string::npos) {
    return ServiceWorkerRequestKind::kImportedScript;
  }
  if (request.relative_url.find("/service-worker-data") != std::string::npos) {
    return ServiceWorkerRequestKind::kData;
  }
  return ServiceWorkerRequestKind::kOther;
}

void ConfigureServiceWorkerMainScriptResponse(
    net::test_server::BasicHttpResponse* response) {
  response->set_code(net::HTTP_OK);
  response->set_content(
      "importScripts('/aegis-service-worker-imported.js');"
      "self.addEventListener('install', event => "
      "  event.waitUntil(self.skipWaiting()));"
      "self.addEventListener('activate', event => "
      "  event.waitUntil(self.clients.claim()));"
      "self.addEventListener('message', event => {"
      "  const port = event.ports[0];"
      "  if (event.data === 'aegis-script-source') {"
      "    port.postMessage(self.aegisImportedScriptSource || 'missing');"
      "    return;"
      "  }"
      "  event.waitUntil(fetch(event.data, {mode: 'no-cors'})"
      "    .then(() => port.postMessage('resolved'))"
      "    .catch(() => port.postMessage('error')));"
      "});");
  response->set_content_type("application/javascript");
}

std::unique_ptr<net::test_server::HttpResponse> BuildServiceWorkerReply(
    std::atomic<size_t>* counter,
    const net::test_server::HttpRequest& request,
    bool proxy_response) {
  const ServiceWorkerRequestKind kind = ClassifyServiceWorkerRequest(request);
  if (kind == ServiceWorkerRequestKind::kOther) {
    return nullptr;
  }

  counter->fetch_add(1, std::memory_order_relaxed);
  auto response = std::make_unique<net::test_server::BasicHttpResponse>();
  response->set_code(net::HTTP_OK);
  if (kind == ServiceWorkerRequestKind::kMainScript) {
    ConfigureServiceWorkerMainScriptResponse(response.get());
    return response;
  }
  if (kind == ServiceWorkerRequestKind::kImportedScript) {
    response->set_content(proxy_response
                              ? "self.aegisImportedScriptSource = "
                                "'proxy-service-worker-script';"
                              : "self.aegisImportedScriptSource = "
                                "'origin-service-worker-script';");
    response->set_content_type("application/javascript");
    return response;
  }

  response->set_content(proxy_response ? "proxy-service-worker-subresource"
                                       : "origin-service-worker-subresource");
  response->set_content_type("text/plain");
  return response;
}

std::unique_ptr<net::test_server::HttpResponse>
ServiceWorkerOriginReply(std::atomic<size_t>* counter,
                         const net::test_server::HttpRequest& request) {
  return BuildServiceWorkerReply(counter, request, /*proxy_response=*/false);
}

std::unique_ptr<net::test_server::HttpResponse>
ServiceWorkerProxyReply(std::atomic<size_t>* counter,
                        const net::test_server::HttpRequest& request) {
  return BuildServiceWorkerReply(counter, request, /*proxy_response=*/true);
}

std::unique_ptr<net::test_server::HttpResponse> IgnoreAutomaticFavicon(
    const net::test_server::HttpRequest& request) {
  if (request.GetURL().path() != "/favicon.ico") {
    return nullptr;
  }

  // Chromium fetches this after navigation; only route-test resources count.
  auto response = std::make_unique<net::test_server::BasicHttpResponse>();
  response->set_code(net::HTTP_NO_CONTENT);
  return response;
}

std::unique_ptr<net::test_server::HttpResponse> ParserEarlyPageReply(
    std::atomic<size_t>* counter,
    net::test_server::EmbeddedTestServer* origin,
    const net::test_server::HttpRequest& request) {
  if (request.GetURL().path() != "/parser-early-page") {
    return nullptr;
  }
  counter->fetch_add(1, std::memory_order_relaxed);
  const char* resource = request.relative_url.find("blocked") !=
                                 std::string::npos
                             ? "/resource?parser-blocked"
                             : "/resource?parser-healthy";
  auto response = std::make_unique<net::test_server::BasicHttpResponse>();
  response->set_code(net::HTTP_OK);
  response->set_content(
      "<!doctype html><script>window.parserFetchDone = "
      "fetch('" + origin->GetURL(kTargetHost, resource).spec() +
      "', {mode:'no-cors',cache:'no-store'})"
      ".then(() => 'loaded', () => 'error');</script>");
  response->set_content_type("text/html");
  return response;
}

std::unique_ptr<net::test_server::HttpResponse> SandboxedPageReply(
    std::atomic<size_t>* counter,
    net::test_server::EmbeddedTestServer* origin,
    const net::test_server::HttpRequest& request) {
  if (request.GetURL().path() != "/sandboxed-page") {
    return nullptr;
  }
  counter->fetch_add(1, std::memory_order_relaxed);
  const bool healthy = request.relative_url.find("healthy") !=
                       std::string::npos;
  const char* resource = healthy ? "/resource?sandbox-healthy"
                                 : "/resource?sandbox-blocked";
  auto response = std::make_unique<net::test_server::BasicHttpResponse>();
  response->set_code(net::HTTP_OK);
  response->AddCustomHeader("Content-Security-Policy",
                            "sandbox allow-scripts");
  response->set_content(
      "<!doctype html><script>window.sandboxFetchDone = "
      "fetch('" + origin->GetURL(kTargetHost, resource).spec() +
      "', {mode:'no-cors',cache:'no-store'})"
      ".then(() => 'loaded', () => 'error');</script>");
  response->set_content_type("text/html");
  return response;
}

std::unique_ptr<net::test_server::HttpResponse> SandboxedPrefetchPageReply(
    std::atomic<size_t>* counter,
    net::test_server::EmbeddedTestServer* origin,
    const net::test_server::HttpRequest& request) {
  if (request.GetURL().path() != "/sandboxed-prefetch-page") {
    return nullptr;
  }
  counter->fetch_add(1, std::memory_order_relaxed);
  const bool healthy = request.relative_url.find("healthy") !=
                       std::string::npos;
  const char* resource = healthy ? "/resource?sandbox-prefetch-healthy"
                                 : "/resource?sandbox-prefetch-blocked";
  auto response = std::make_unique<net::test_server::BasicHttpResponse>();
  response->set_code(net::HTTP_OK);
  response->AddCustomHeader("Content-Security-Policy",
                            "sandbox allow-scripts");
  response->set_content(
      "<!doctype html><script>window.prefetchDone = new Promise(resolve => "
      "window.resolvePrefetch = resolve)</script>"
      "<link rel='prefetch' as='document' href='" +
      origin->GetURL(kTargetHost, resource).spec() +
      "' onload=\"resolvePrefetch('loaded')\" "
      "onerror=\"resolvePrefetch('error')\">");
  response->set_content_type("text/html");
  return response;
}

std::unique_ptr<net::test_server::HttpResponse> CountAndReply(
    std::atomic<size_t>* counter,
    const char* body,
    const net::test_server::HttpRequest& request) {
  counter->fetch_add(1, std::memory_order_relaxed);
  auto response = std::make_unique<net::test_server::BasicHttpResponse>();
  response->set_code(net::HTTP_OK);
  if (request.GetURL().path() == "/cacheable-resource") {
    response->AddCustomHeader("Cache-Control", "public, max-age=3600");
    response->set_content("origin-cache");
    response->set_content_type("text/plain");
    return response;
  }
  if (request.relative_url.find("/startup-prefetch-page") !=
      std::string::npos) {
    response->set_content(
        "<!doctype html><script>"
        "window.prefetchDone = new Promise(resolve => "
        "  window.resolvePrefetch = resolve);"
        "</script><link rel='prefetch' as='document' "
        "href='/startup-prefetch-resource' "
        "onload=\"resolvePrefetch('loaded')\" "
        "onerror=\"resolvePrefetch('error')\">");
    response->set_content_type("text/html");
    return response;
  }
  if (request.relative_url.find("/worker-page") != std::string::npos) {
    response->set_content("<!doctype html><title>worker-main</title>");
    response->set_content_type("text/html");
    return response;
  }
  if (request.relative_url.find("/shared-worker-subresource.js") !=
      std::string::npos) {
    response->set_content(
        "self.onconnect = event => {"
        "  const port = event.ports[0];"
        "  port.onmessage = async message => {"
        "    try {"
        "      const response = await fetch(message.data);"
        "      port.postMessage(await response.text());"
        "    } catch {"
        "      port.postMessage('error');"
        "    }"
        "  };"
        "  port.start();"
        "  port.postMessage('ready');"
        "};");
    response->set_content_type("application/javascript");
    return response;
  }
  if (request.relative_url.find("/worker-subresource.js") !=
      std::string::npos) {
    response->set_content(
        "self.postMessage('ready');"
        "self.onmessage = async event => {"
        "  try {"
        "    const response = await fetch(event.data);"
        "    self.postMessage(await response.text());"
        "  } catch {"
        "    self.postMessage('error');"
        "  }"
        "};");
    response->set_content_type("application/javascript");
    return response;
  }
  if (request.relative_url.find("/worker-data") != std::string::npos) {
    response->set_content("origin-worker-subresource");
    response->set_content_type("text/plain");
    return response;
  }
  if (request.relative_url.find("/worker.js") != std::string::npos) {
    response->set_content("self.postMessage('origin');");
    response->set_content_type("application/javascript");
    return response;
  }
  response->set_content(body);
  response->set_content_type("text/plain");
  return response;
}

std::unique_ptr<net::test_server::HttpResponse> ProxyReply(
    std::atomic<size_t>* counter,
    net::test_server::EmbeddedTestServer* target_origin,
    const net::test_server::HttpRequest& request) {
  counter->fetch_add(1, std::memory_order_relaxed);
  if (request.relative_url.find("/hang") != std::string::npos) {
    return std::make_unique<net::test_server::HungResponse>();
  }
  auto response = std::make_unique<net::test_server::BasicHttpResponse>();
  if (request.relative_url.find("/worker.js") != std::string::npos) {
    response->set_code(net::HTTP_OK);
    response->set_content("self.postMessage('proxy');");
    response->set_content_type("application/javascript");
    return response;
  }
  if (request.relative_url.find("/worker-data") != std::string::npos) {
    response->set_code(net::HTTP_OK);
    response->set_content("proxy-worker-subresource");
    response->set_content_type("text/plain");
    return response;
  }
  if (request.GetURL().path() == "/redirect-unselected" ||
      request.GetURL().path() == "/redirect-rejected") {
    const char* next_host = request.GetURL().path() == "/redirect-rejected"
                                ? kRejectedRedirectHost
                                : kUnselectedRedirectHost;
    response->set_code(net::HTTP_FOUND);
    response->AddCustomHeader(
        "Location", target_origin->GetURL(next_host, "/resource").spec());
    return response;
  }
  if (request.relative_url.find("/redirect") != std::string::npos) {
    response->set_code(net::HTTP_FOUND);
    response->AddCustomHeader(
        "Location", target_origin->GetURL(kTargetHost, "/resource").spec());
    return response;
  }
  response->set_code(net::HTTP_OK);
  response->set_content("proxy");
  response->set_content_type("text/plain");
  return response;
}

class DataNavigationOutcomeObserver : public content::WebContentsObserver {
 public:
  explicit DataNavigationOutcomeObserver(content::WebContents* contents)
      : content::WebContentsObserver(contents) {}

  void DidFinishNavigation(content::NavigationHandle* navigation) override {
    if (!navigation->GetURL().SchemeIs("data")) {
      return;
    }
    ++count_;
    net_error_ = navigation->GetNetErrorCode();
    has_committed_ = navigation->HasCommitted();
    is_error_page_ = navigation->IsErrorPage();
  }

  int count() const { return count_; }
  int net_error() const { return net_error_; }
  bool has_committed() const { return has_committed_; }
  bool is_error_page() const { return is_error_page_; }

 private:
  int count_ = 0;
  int net_error_ = net::ERR_FAILED;
  bool has_committed_ = false;
  bool is_error_page_ = false;
};

// Only the downstream relay is controlled here. The real Browser factory still
// publishes its private policy and builds the ownership record and envelope.
// End-to-end proxy tests below independently exercise the Network registry.
class PrivateRelayTestFactory final
    : public network::mojom::AegisAccessURLLoaderFactory,
      public network::mojom::AegisAccessURLLoaderControl {
 public:
  PrivateRelayTestFactory(Profile* profile,
                         content::RenderFrameHost* frame,
                         const aegis_access::OwnershipKey& owner,
                         AccessNetworkContextTransport* transport,
                         network::TestURLLoaderFactory* terminal)
      : terminal_(terminal) {
    base::test::TestFuture<AccessNetworkContextTransport::PrivateContext> bound;
    transport->BindPrivateContext(
        owner, frame->GetStoragePartition()->GetNetworkContext(),
        bound.GetCallback());
    auto context = bound.Get();
    CHECK(context);
    auto metadata = BuildBrowserOwnedRequestMetadata(
        profile,
        base::BindRepeating(&content::WebContents::FromFrameTreeNodeId,
                            frame->GetFrameTreeNodeId()),
        frame->GetFrameTreeNodeId(), std::nullopt);
    CHECK(metadata.metadata);
    mojo::PendingRemote<network::mojom::AegisAccessURLLoaderFactory> target;
    receivers_.Add(this, target.InitWithNewPipeAndPassReceiver());
    mojo::PendingRemote<network::mojom::URLLoaderFactory> client;
    proxy_ = std::make_unique<AccessProxyingURLLoaderFactory>(
        profile, frame->GetFrameTreeNodeId(), std::nullopt, std::nullopt,
        nullptr, owner, std::move(metadata.metadata),
        client.InitWithNewPipeAndPassReceiver(),
        mojo::PendingRemote<network::mojom::URLLoaderFactory>(),
        frame->GetWeakDocumentPtr(),
        base::BindOnce([](AccessProxyingURLLoaderFactory*) {}),
        std::move(target), std::move(context));
    factory_ = base::MakeRefCounted<network::WrapperSharedURLLoaderFactory>(
        std::move(client));
  }

  scoped_refptr<network::SharedURLLoaderFactory> factory() { return factory_; }

  void CreateLoaderAndStartWithRoute(
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      mojo::PendingReceiver<network::mojom::AegisAccessURLLoaderControl> control,
      int32_t request_id, uint32_t options,
      network::mojom::AegisAccessRoutedRequestPtr request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& annotation) override {
    ASSERT_TRUE(request);
    ASSERT_TRUE(request->envelope);
    EXPECT_FALSE(request->envelope->registration_id.empty());
    EXPECT_EQ(request->envelope->target, request->request.url);
    controls_.Add(this, std::move(control));
    terminal_->CreateLoaderAndStart(std::move(loader), request_id, options,
                                   request->request, std::move(client), annotation);
  }

  void PreconnectNavigation(network::mojom::AegisAccessRequestEnvelopePtr,
                            const net::NetworkAnonymizationKey&) override {}
  void Clone(mojo::PendingReceiver<network::mojom::AegisAccessURLLoaderFactory>
                 receiver) override {
    receivers_.Add(this, std::move(receiver));
  }

  void FollowRedirectWithRoute(
      network::HttpRequestHeadersUpdateParams,
      const std::optional<GURL>&,
      network::mojom::AegisAccessRequestEnvelopePtr) override {
    ADD_FAILURE() << "Relay lifetime fixtures do not issue redirects";
  }

 private:
  const raw_ptr<network::TestURLLoaderFactory> terminal_;
  mojo::ReceiverSet<network::mojom::AegisAccessURLLoaderFactory> receivers_;
  mojo::ReceiverSet<network::mojom::AegisAccessURLLoaderControl> controls_;
  std::unique_ptr<AccessProxyingURLLoaderFactory> proxy_;
  scoped_refptr<network::SharedURLLoaderFactory> factory_;
};

class AccessProxyingURLLoaderFactoryBrowserTest : public InProcessBrowserTest {
 public:
  AccessProxyingURLLoaderFactoryBrowserTest()
      : target_origin_(net::test_server::EmbeddedTestServer::TYPE_HTTP),
        proxy_server_(net::test_server::EmbeddedTestServer::TYPE_HTTP) {}
  ~AccessProxyingURLLoaderFactoryBrowserTest() override = default;

  void SetUpOnMainThread() override {
    InProcessBrowserTest::SetUpOnMainThread();

    host_resolver()->AddRule(kTargetHost, "127.0.0.1");
    host_resolver()->AddRule(kTrailingDotTargetHost, "127.0.0.1");
    host_resolver()->AddRule(kUnselectedRedirectHost, "127.0.0.1");
    host_resolver()->AddRule(kRejectedRedirectHost, "127.0.0.1");

    target_origin_.RegisterRequestHandler(base::BindRepeating(
        &AccessProxyingURLLoaderFactoryBrowserTest::LifecycleReply,
        base::Unretained(this), false));
    proxy_server_.RegisterRequestHandler(base::BindRepeating(
        &AccessProxyingURLLoaderFactoryBrowserTest::LifecycleReply,
        base::Unretained(this), true));
    target_origin_.RegisterRequestHandler(
        base::BindRepeating(&IgnoreAutomaticFavicon));
    target_origin_.RegisterRequestHandler(base::BindRepeating(
        &ParserEarlyPageReply, base::Unretained(&origin_requests_),
        base::Unretained(&target_origin_)));
    target_origin_.RegisterRequestHandler(base::BindRepeating(
        &SandboxedPageReply, base::Unretained(&origin_requests_),
        base::Unretained(&target_origin_)));
    target_origin_.RegisterRequestHandler(base::BindRepeating(
        &SandboxedPrefetchPageReply, base::Unretained(&origin_requests_),
        base::Unretained(&target_origin_)));
    target_origin_.RegisterRequestHandler(base::BindRepeating(
        &ServiceWorkerOriginReply, base::Unretained(&origin_requests_)));
    target_origin_.RegisterRequestHandler(base::BindRepeating(
        &CountAndReply, base::Unretained(&origin_requests_), "origin"));
    held_proxy_response_.emplace(&proxy_server_, "/held-access-response");
    proxy_server_.RegisterRequestHandler(
        base::BindRepeating(&IgnoreAutomaticFavicon));
    proxy_server_.RegisterRequestHandler(base::BindRepeating(
        &ServiceWorkerProxyReply, base::Unretained(&proxy_requests_)));
    proxy_server_.RegisterRequestHandler(base::BindRepeating(
        &ProxyReply, base::Unretained(&proxy_requests_),
        base::Unretained(&target_origin_)));
    ASSERT_TRUE(target_origin_.Start());
    ASSERT_TRUE(proxy_server_.Start());
    ASSERT_TRUE(embedded_test_server()->Start());

    ASSERT_TRUE(ui_test_utils::NavigateToURL(
        browser(), embedded_test_server()->GetURL("/title1.html")));

    transport_ = AccessNetworkContextTransport::Get(browser()->GetProfile());
    ASSERT_NE(transport_, nullptr);

    owner_ = transport_->OwnerForPartition(
        aegis_access::ChannelNamespace::kDev, base::FilePath());
    ASSERT_TRUE(owner_.has_value());
    ASSERT_TRUE(transport_->OwnsConfiguredPartition(*owner_));

    // Startup reserves a policy version even when the durable store is empty.
    // Join restoration before publishing test policies with newer versions.
    auto* coordinator =
        AccessServiceCoordinator::GetOrCreate(browser()->GetProfile());
    ASSERT_NE(coordinator, nullptr);
    base::test::TestFuture<bool> initialized;
    coordinator->InitializeForProfile(*owner_, initialized.GetCallback());
    ASSERT_TRUE(initialized.Get());
    auto* runtime =
        AccessPublishedRequestRuntime::GetOrCreate(browser()->GetProfile());
    ASSERT_NE(runtime, nullptr);
    const auto* restored = runtime->GetPublishedPolicySnapshot(*owner_);
    ASSERT_NE(restored, nullptr);
    bootstrap_policy_generation_ = restored->policy_generation;
  }

 protected:
  content::WebContents* web_contents() {
    return browser()->tab_strip_model()->GetActiveWebContents();
  }

  GURL target_url() const {
    return target_origin_.GetURL(kTargetHost, "/resource");
  }

  GURL worker_page_url() const {
    return target_origin_.GetURL(kTargetHost, "/worker-page");
  }

  GURL worker_script_url() const {
    return target_origin_.GetURL(kTargetHost, "/worker.js");
  }

  GURL worker_subresource_script_url() const {
    return target_origin_.GetURL(kTargetHost, "/worker-subresource.js");
  }

  GURL worker_subresource_url() const {
    return target_origin_.GetURL(kTargetHost, "/worker-data");
  }

  GURL shared_worker_subresource_script_url() const {
    return target_origin_.GetURL(kTargetHost, "/shared-worker-subresource.js");
  }

  GURL service_worker_page_url() const {
    return target_origin_.GetURL("localhost", "/worker-page");
  }

  GURL service_worker_script_url() const {
    return target_origin_.GetURL("localhost", "/aegis-service-worker.js");
  }

  GURL service_worker_subresource_url() const {
    return target_origin_.GetURL("localhost", "/service-worker-data");
  }

  GURL redirect_url() const {
    return target_origin_.GetURL(kTargetHost, "/redirect");
  }

  GURL unselected_redirect_url() const {
    return target_origin_.GetURL(kTargetHost, "/redirect-unselected");
  }

  GURL hanging_url() const {
    return target_origin_.GetURL(kTargetHost, "/hang");
  }

  void BuildCancellationSelector(
      const GURL& url,
      aegis_access::RequestCancellationSelector* selector) {
    ASSERT_NE(selector, nullptr);
    Profile* profile = browser()->GetProfile();
    content::RenderFrameHost* frame = web_contents()->GetPrimaryMainFrame();
    ASSERT_NE(frame, nullptr);
    const content::FrameTreeNodeId frame_tree_node_id =
        frame->GetFrameTreeNodeId();
    auto wc_getter =
        base::BindRepeating(&content::WebContents::FromFrameTreeNodeId,
                            frame_tree_node_id);
    AccessBrowserRequestMetadataResult metadata = BuildBrowserOwnedRequestMetadata(
        profile, wc_getter, frame_tree_node_id, std::nullopt);
    ASSERT_EQ(metadata.status, AccessBrowserRequestMetadataStatus::kOk);
    ASSERT_TRUE(metadata.metadata.has_value());

    aegis_access::RequestPolicyContextResult context =
        aegis_access::CanonicalizeBrowserOwnedRequest(*metadata.metadata, url);
    ASSERT_TRUE(context.context.has_value());
    *selector = {context.context->owner(),
                 context.context->document_token(),
                 context.context->pending_navigation_token(),
                 context.context->top_level_site(),
                 context.context->exact_host(),
                 context.context->scheme(),
                 context.context->port()};
  }

  void StartPendingFetch(const GURL& url) {
    ASSERT_TRUE(content::ExecJs(
        web_contents(),
        content::JsReplace(
            "window.aegisFetchState = 'pending';"
            "fetch($1, {mode: 'no-cors'})"
            ".then(() => { window.aegisFetchState = 'resolved'; })"
            ".catch(() => { window.aegisFetchState = 'blocked'; });"
            "true;",
            url.spec())));
  }

  std::string PendingFetchState() {
    return content::EvalJs(web_contents(), "window.aegisFetchState")
        .ExtractString();
  }

  bool Fetch(const GURL& url) {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "fetch($1, {mode: 'no-cors'}).then(() => true)"
                   ".catch(() => false)",
                   url.spec()))
        .ExtractBool();
  }

  bool FetchTarget() { return Fetch(target_url()); }

  int FetchWithFactory(network::mojom::URLLoaderFactory* factory,
                       const GURL& url,
                       const GURL& initiator_url) {
    auto request = std::make_unique<network::ResourceRequest>();
    request->url = url;
    request->request_initiator = url::Origin::Create(initiator_url);
    request->load_flags = net::LOAD_BYPASS_CACHE;
    auto loader = network::SimpleURLLoader::Create(
        std::move(request), TRAFFIC_ANNOTATION_FOR_TESTS);
    base::test::TestFuture<std::optional<std::string>> result;
    loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
        factory, result.GetCallback());
    EXPECT_TRUE(result.Wait());
    return loader->NetError();
  }

  bool FetchNoStore(const GURL& url) {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "fetch($1, {mode: 'no-cors', cache: 'no-store'})"
                   ".then(() => true).catch(() => false)",
                   url.spec()))
        .ExtractBool();
  }

  std::optional<std::string> FetchBrowserProcessPrefetchOnPartition(
      content::StoragePartition* partition,
      const GURL& url) {
    Profile* profile = browser()->GetProfile();
    EXPECT_NE(partition, nullptr);
    if (!partition) {
      return std::nullopt;
    }

    network::URLLoaderFactoryBuilder factory_builder;
    AccessProxyingURLLoaderFactory::MaybeProxyBrowserProcessPrefetch(
        profile, partition, factory_builder);
    scoped_refptr<network::SharedURLLoaderFactory> factory;
    if (factory_builder.RequiresFreshFactory()) {
      factory = std::move(factory_builder)
                    .Finish(partition->GetNetworkContext(),
                            partition->CreateURLLoaderFactoryParams());
    } else {
      factory = std::move(factory_builder)
                    .Finish(partition->GetURLLoaderFactoryForBrowserProcess());
    }

    auto request = std::make_unique<network::ResourceRequest>();
    request->method = "GET";
    request->url = url;
    request->load_flags = net::LOAD_PREFETCH;
    request->mode = network::mojom::RequestMode::kNoCors;
    request->destination = network::mojom::RequestDestination::kEmpty;
    auto loader = network::SimpleURLLoader::Create(
        std::move(request), TRAFFIC_ANNOTATION_FOR_TESTS);
    base::test::TestFuture<std::optional<std::string>> result;
    loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
        factory.get(), result.GetCallback());
    EXPECT_TRUE(result.Wait());
    if (loader->NetError() != net::OK) {
      return std::nullopt;
    }
    return result.Get();
  }

  std::optional<std::string> FetchBrowserProcessPrefetch(const GURL& url) {
    return FetchBrowserProcessPrefetchOnPartition(
        browser()->GetProfile()->GetDefaultStoragePartition(), url);
  }

  std::string RunPrefetch(const GURL& url) {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "new Promise(resolve => {"
                   "  const link = document.createElement('link');"
                   "  link.rel = 'prefetch';"
                   "  link.as = 'document';"
                   "  link.href = $1;"
                   "  link.onload = () => resolve('loaded');"
                   "  link.onerror = () => resolve('error');"
                   "  document.head.appendChild(link);"
                   "})",
                   url.spec()))
        .ExtractString();
  }

  void PreparePrefetchTest(size_t* origin_before, size_t* proxy_before) {
    ASSERT_NE(origin_before, nullptr);
    ASSERT_NE(proxy_before, nullptr);
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
    *origin_before = origin_requests_.load(std::memory_order_relaxed);
    *proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  }

  void ExpectRoutingDelta(size_t origin_before,
                          size_t proxy_before,
                          size_t origin_delta,
                          size_t proxy_delta) {
    if (origin_delta > 0u) {
      EXPECT_TRUE(base::test::RunUntil([&] {
        return origin_requests_.load(std::memory_order_relaxed) ==
               origin_before + origin_delta;
      }));
    }
    if (proxy_delta > 0u) {
      EXPECT_TRUE(base::test::RunUntil([&] {
        return proxy_requests_.load(std::memory_order_relaxed) ==
               proxy_before + proxy_delta;
      }));
    }
    EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed),
              origin_before + origin_delta);
    EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed),
              proxy_before + proxy_delta);
  }

  std::string RunWorkerMainScript(const GURL& script_url) {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "new Promise(resolve => {"
                   "  const worker = new Worker($1);"
                   "  worker.onmessage = event => resolve(event.data);"
                   "  worker.onerror = event => {"
                   "    event.preventDefault();"
                   "    resolve('error');"
                   "  };"
                   "})",
                   script_url.spec()))
        .ExtractString();
  }

  void StartWorkerSubresourceHarness() {
    EXPECT_EQ(
        content::EvalJs(
            web_contents(),
            content::JsReplace(
                "new Promise(resolve => {"
                "  window.aegisSubresourceWorker = new Worker($1);"
                "  window.aegisSubresourceWorker.onmessage = event => {"
                "    if (event.data === 'ready') resolve('ready');"
                "  };"
                "  window.aegisSubresourceWorker.onerror = event => {"
                "    event.preventDefault();"
                "    resolve('error');"
                "  };"
                "})",
                worker_subresource_script_url().spec()))
            .ExtractString(),
        "ready");
  }

  void PrepareWorkerSubresourceTest(size_t* origin_before,
                                    size_t* proxy_before) {
    ASSERT_NE(origin_before, nullptr);
    ASSERT_NE(proxy_before, nullptr);
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
    StartWorkerSubresourceHarness();
    *origin_before = origin_requests_.load(std::memory_order_relaxed);
    *proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  }

  std::string FetchWorkerSubresource(const GURL& url) {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "new Promise(resolve => {"
                   "  const worker = window.aegisSubresourceWorker;"
                   "  worker.onmessage = event => resolve(event.data);"
                   "  worker.onerror = event => {"
                   "    event.preventDefault();"
                   "    resolve('error');"
                   "  };"
                   "  worker.postMessage($1);"
                   "})",
                   url.spec()))
        .ExtractString();
  }

  void StartSharedWorkerSubresourceHarness() {
    EXPECT_EQ(
        content::EvalJs(
            web_contents(),
            content::JsReplace(
                "new Promise(resolve => {"
                "  const worker = new SharedWorker($1);"
                "  const port = worker.port;"
                "  window.aegisSharedWorker = worker;"
                "  window.aegisSharedWorkerPort = port;"
                "  port.onmessage = event => {"
                "    if (event.data === 'ready') resolve('ready');"
                "  };"
                "  port.start();"
                "})",
                shared_worker_subresource_script_url().spec()))
            .ExtractString(),
        "ready");
  }

  void PrepareSharedWorkerSubresourceTest(size_t* origin_before,
                                          size_t* proxy_before) {
    ASSERT_NE(origin_before, nullptr);
    ASSERT_NE(proxy_before, nullptr);
    ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
    StartSharedWorkerSubresourceHarness();
    *origin_before = origin_requests_.load(std::memory_order_relaxed);
    *proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  }

  std::string FetchSharedWorkerSubresource(const GURL& url) {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "new Promise(resolve => {"
                   "  const port = window.aegisSharedWorkerPort;"
                   "  port.onmessage = event => resolve(event.data);"
                   "  port.postMessage($1);"
                   "})",
                   url.spec()))
        .ExtractString();
  }

  std::string StartServiceWorkerHarness() {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "new Promise(async resolve => {"
                   "  try {"
                   "    const registration = "
                   "        await navigator.serviceWorker.register($1);"
                   "    await navigator.serviceWorker.ready;"
                   "    const worker = registration.active;"
                   "    if (!worker) { resolve('error'); return; }"
                   "    window.aegisServiceWorker = worker;"
                   "    resolve('ready');"
                   "  } catch { resolve('error'); }"
                   "})",
                   service_worker_script_url().spec()))
        .ExtractString();
  }

  void PrepareServiceWorkerSubresourceTest(size_t* origin_before,
                                           size_t* proxy_before) {
    ASSERT_NE(origin_before, nullptr);
    ASSERT_NE(proxy_before, nullptr);
    ASSERT_TRUE(
        ui_test_utils::NavigateToURL(browser(), service_worker_page_url()));
    ASSERT_EQ(StartServiceWorkerHarness(), "ready");
    *origin_before = origin_requests_.load(std::memory_order_relaxed);
    *proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  }

  std::string ServiceWorkerScriptSource() {
    return content::EvalJs(
               web_contents(),
               "new Promise(resolve => {"
               "  const worker = window.aegisServiceWorker;"
               "  const channel = new MessageChannel();"
               "  channel.port1.onmessage = event => resolve(event.data);"
               "  worker.postMessage('aegis-script-source', [channel.port2]);"
               "})")
        .ExtractString();
  }

  std::string FetchServiceWorkerSubresource(const GURL& url) {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "new Promise(resolve => {"
                   "  const worker = window.aegisServiceWorker;"
                   "  const channel = new MessageChannel();"
                   "  channel.port1.onmessage = event => resolve(event.data);"
                   "  worker.postMessage($1, [channel.port2]);"
                   "})",
                   url.spec()))
        .ExtractString();
  }

  void ExpectRedirectFollowedThroughProxy() {
    EXPECT_TRUE(base::test::RunUntil([&] {
      return proxy_requests_.load(std::memory_order_relaxed) == 2u;
    }));
    EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), 0u);
  }

  void NavigateNewIframe(const GURL& url) {
    ASSERT_TRUE(content::ExecJs(
        web_contents(),
        content::JsReplace(
            "const frame = document.createElement('iframe');"
            "frame.src = $1;"
            "document.body.appendChild(frame);",
            url.spec())));
  }

  std::string CreateInlineIframe(bool srcdoc, const GURL& resource) {
    const std::string markup =
        "<!doctype html><script>"
        "window.addEventListener('message', event => {"
        "  if (event.source !== parent || event.data !== 'fetch') return;"
        "  fetch('" + resource.spec() +
        "', {mode:'no-cors',cache:'no-store'})"
        "  .then(() => parent.postMessage('loaded', '*'), "
        "  () => parent.postMessage('error', '*'));"
        "});"
        "parent.postMessage('ready', '*');</script>";
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "new Promise(resolve => {"
                   "  const frame = document.createElement('iframe');"
                   "  window.accessTestFrame = frame;"
                   "  const markup = $2;"
                   "  const timeout = setTimeout(() => {"
                   "    window.removeEventListener('message', listener);"
                   "    frame.remove();"
                   "    resolve('timeout:' + stages.join(','));"
                   "  }, 10000);"
                   "  const stages = [];"
                   "  const listener = event => {"
                   "    if (event.source !== frame.contentWindow) return;"
                   "    if (event.data !== 'ready') return;"
                   "    clearTimeout(timeout);"
                   "    window.removeEventListener('message', listener);"
                   "    resolve('ready');"
                   "  };"
                   "  frame.onload = () => { stages.push('frame-loaded'); };"
                   "  frame.onerror = () => { stages.push('frame-error'); };"
                   "  window.addEventListener('message', listener);"
                   "  if ($1) frame.srcdoc = markup;"
                   "  else frame.src = 'data:text/html;base64,' + btoa(markup);"
                   "  document.body.appendChild(frame);"
                   "})",
                   srcdoc, markup))
        .ExtractString();
  }

  std::string FetchFromInlineIframe() {
    return content::EvalJs(
               web_contents(),
               "new Promise(resolve => {"
               "  const frame = window.accessTestFrame;"
               "  if (!frame) { resolve('missing-frame'); return; }"
               "  const timeout = setTimeout(() => {"
               "    window.removeEventListener('message', listener);"
               "    resolve('timeout');"
               "  }, 10000);"
               "  const listener = event => {"
               "    if (event.source !== frame.contentWindow ||"
               "        (event.data !== 'loaded' && event.data !== 'error'))"
               "      return;"
               "    clearTimeout(timeout);"
               "    window.removeEventListener('message', listener);"
               "    resolve(event.data);"
               "  };"
               "  window.addEventListener('message', listener);"
               "  frame.contentWindow.postMessage('fetch', '*');"
               "})")
        .ExtractString();
  }

  uint64_t CommitIdentityGenerationForProxyPolicy() {
    auto* identity =
        AccessIdentityGenerationSource::GetOrCreate(browser()->GetProfile());
    EXPECT_NE(identity, nullptr);
    if (!identity) {
      return 0;
    }

    const auto commit = identity->CommitIdentity(
        {aegis_access::AccessIdentityKind::kInstallationGuest,
         "guest-browser-test", "entitlement-browser-test", "dev", "access"});
    EXPECT_EQ(commit.status,
              aegis_access::IdentityGenerationCommitStatus::kCommitted);
    return commit.generation;
  }

  uint64_t CommitSelectionGenerationForProxyPolicy() {
    auto* selection =
        AccessProxySelectionGenerationSource::GetOrCreate(browser()->GetProfile());
    EXPECT_NE(selection, nullptr);
    if (!selection) {
      return 0;
    }

    const auto commit = selection->CommitSelection(
        {kProxyGroup, "endpoint-browser-test", "lease-browser-test",
         "assignment-browser-test", 1});
    EXPECT_EQ(commit.status,
              aegis_access::ProxySelectionGenerationCommitStatus::kCommitted);
    return commit.generation;
  }

  uint64_t CurrentBaseProxyGeneration() {
    auto* network_service =
        ProfileNetworkContextServiceFactory::GetForContext(browser()->GetProfile());
    EXPECT_NE(network_service, nullptr);
    if (!network_service) {
      return 0;
    }

    const uint64_t generation =
        network_service->GetAegisBaseProxyConfigGeneration();
    EXPECT_GT(generation, 0u);
    return generation;
  }

  void PublishCommittedRule(const std::string& destination_host,
                            aegis_access::AccessMode mode,
                            uint64_t publication_sequence = 1,
                            const char* rejected_host = nullptr) {
    const uint64_t policy_generation =
        bootstrap_policy_generation_ + publication_sequence;
    StoredPolicySnapshot snapshot;
    snapshot.owner = *owner_;
    snapshot.policy_generation = policy_generation;
    snapshot.independent_rules.push_back(MakeProfileRule(
        "rule-browser-test", *owner_, destination_host, mode, policy_generation));
    if (rejected_host) {
      snapshot.independent_rules.push_back(MakeProfileRule(
          "rule-browser-redirect-reject", *owner_, rejected_host,
          AccessMode::kReject, policy_generation));
    }

    auto* runtime =
        AccessPublishedRequestRuntime::GetOrCreate(browser()->GetProfile());
    EXPECT_NE(runtime, nullptr);
    if (!runtime) {
      return;
    }

    const AccessPolicyPublicationResult publication =
        runtime->PublishCommittedPolicySnapshot(snapshot);
    EXPECT_EQ(publication.status, AccessPolicyPublicationStatus::kPublished);
    EXPECT_EQ(publication.policy_generation, policy_generation);
    if (publication.status == AccessPolicyPublicationStatus::kPublished)
      last_publication_generation_ = publication.policy_generation;
  }

  void PublishSelectedProxyEndpoint(
      const aegis_access::GenerationTuple& generations) {
    const aegis_access::RegisteredProxyEndpoint endpoint{
        "registration-browser-test", kProxyGroup, *owner_, generations,
        aegis_access::RegisteredProxyTransport::kHttp, "127.0.0.1",
        static_cast<uint16_t>(proxy_server_.port())};
    EXPECT_TRUE(transport_->RegisterPreparedProxy(
        {endpoint, net::AuthCredentials(u"browser-test", u"local-fixture")}));
  }

  void PublishProxyPolicy(bool publish_endpoint,
                          std::string destination_host = kTargetHost,
                          const char* rejected_host = nullptr) {
    const aegis_access::GenerationTuple generations{
        bootstrap_policy_generation_ + 1,
        CommitIdentityGenerationForProxyPolicy(),
        CommitSelectionGenerationForProxyPolicy(),
        transport_->network_epoch(),
        CurrentBaseProxyGeneration(),
    };

    PublishCommittedRule(destination_host, aegis_access::AccessMode::kProxy,
                         /*publication_sequence=*/1, rejected_host);
    if (publish_endpoint) {
      PublishSelectedProxyEndpoint(generations);
    }
  }

  void PublishRejectPolicy() {
    PublishCommittedRule(kTargetHost, aegis_access::AccessMode::kReject);
  }

  std::optional<aegis_access::RequestCancellationSelector> CurrentSiteSelector() {
    const auto metadata = BuildBrowserOwnedRequestMetadata(
        browser()->GetProfile(), base::BindRepeating(
            &AccessProxyingURLLoaderFactoryBrowserTest::web_contents,
            base::Unretained(this)),
        web_contents()->GetPrimaryMainFrame()->GetFrameTreeNodeId(), std::nullopt);
    if (!metadata.metadata) {
      return std::nullopt;
    }
    const auto context = aegis_access::CanonicalizeBrowserOwnedRequest(
        *metadata.metadata, target_url());
    if (!context.context) {
      return std::nullopt;
    }
    const auto& value = *context.context;
    return aegis_access::RequestCancellationSelector{
        value.owner(), value.document_token(), value.pending_navigation_token(),
        value.top_level_site(), value.exact_host(), value.scheme(), value.port()};
  }

  void AcknowledgeLifecyclePublication(const std::string& run,
                                       const std::string& phase,
                                       uint64_t generation, bool proxy) {
    ASSERT_EQ(last_publication_generation_, generation);
    const auto selector = CurrentSiteSelector();
    ASSERT_TRUE(selector.has_value());
    ASSERT_EQ(selector->owner, *owner_);
    aegis_access::PolicyPublicationIdentity identity;
    identity.operation_id = "lifecycle-" + run + "-" + phase;
    identity.operation_sequence = generation;
    identity.policy_generation = generation;
    identity.network_epoch = transport_->network_epoch();
    identity.selector = *selector;
    if (proxy) {
      const auto endpoint =
          transport_->CaptureSelectedProxyEndpoint(*owner_, kProxyGroup, kTargetHost);
      ASSERT_TRUE(endpoint.has_value());
      ASSERT_EQ(endpoint->registration_id, "registration-browser-test");
      ASSERT_EQ(endpoint->owner, *owner_);
      ASSERT_EQ(endpoint->generations.policy_generation, generation);
      ASSERT_EQ(endpoint->generations.network_epoch, identity.network_epoch);
      identity.proxy_group_id = endpoint->proxy_group_id;
      identity.selection_generation = endpoint->generations.selection_generation;
      ASSERT_GT(identity.selection_generation, 0u);
    } else {
      ASSERT_FALSE(transport_->CurrentEndpoint(*owner_).has_value());
      ASSERT_TRUE(identity.proxy_group_id.empty());
      ASSERT_EQ(identity.selection_generation, 0u);
    }
    using Identity = aegis_access::PolicyPublicationIdentity;
    auto acknowledged = std::make_shared<std::optional<Identity>>();
    base::test::TestFuture<bool> settled;
    auto* runtime = AccessPublishedRequestRuntime::Get(browser()->GetProfile());
    ASSERT_TRUE(runtime);
    const auto* policy = runtime->GetPublishedPolicySnapshot(*owner_);
    const auto common = runtime->CaptureCommonGenerationTupleOnUiThread(*owner_);
    ASSERT_TRUE(policy);
    ASSERT_TRUE(common);
    ASSERT_EQ(policy->policy_generation, generation);
    ASSERT_EQ(common->policy_generation, generation);
    const auto start = transport_->PublishPrivatePolicy(
        *policy, *common,
        base::BindOnce(
            [](Identity requested,
               std::shared_ptr<std::optional<Identity>> acknowledged,
               base::OnceCallback<void(bool)> completion, bool success) {
              // This completion belongs to this exact publication call.
              // Private publication waits for each current NetworkContext ACK.
              if (success)
                *acknowledged = std::move(requested);
              std::move(completion).Run(success);
            },
            identity, acknowledged, settled.GetCallback()));
    ASSERT_EQ(start.status, AccessNetworkConfigAckStatus::kStarted);
    ASSERT_GT(start.required_client_acks, 0u);
    ASSERT_TRUE(settled.Wait());
    ASSERT_TRUE(settled.Get());
    ASSERT_TRUE(acknowledged->has_value());
    ASSERT_EQ(**acknowledged, identity);
    ASSERT_EQ(transport_->network_epoch(), identity.network_epoch);
    ASSERT_TRUE(transport_->HasCurrentPrivatePolicy(*owner_, *common));
    last_lifecycle_ack_ = **acknowledged;
  }

  std::string LifecycleBody(bool proxy, const std::string& path) const {
    return proxy ? "proxy-endpoint:127.0.0.1:" +
                       std::to_string(proxy_server_.port()) + ":" + path
                 : "origin:" + path;
  }

  std::unique_ptr<net::test_server::HttpResponse> LifecycleReply(
      bool proxy, const net::test_server::HttpRequest& request) {
    const std::string path(request.GetURL().path());
    if (!path.starts_with("/aegis-lifecycle/"))
      return nullptr;
    {
      base::AutoLock lock(lifecycle_lock_);
      (proxy ? lifecycle_proxy_ : lifecycle_origin_)[path]++;
    }
    (proxy ? proxy_requests_ : origin_requests_).fetch_add(
        1, std::memory_order_relaxed);
    // A controlled empty-response connection failure, not an HTTP error body.
    // Separate fixture receiver barriers remain reachable on localhost.
    if (proxy && lifecycle_fault_.load(std::memory_order_acquire) &&
        path.find("/barrier-") == std::string::npos)
      return std::make_unique<net::test_server::RawHttpResponse>("", "");
    auto response = std::make_unique<net::test_server::BasicHttpResponse>();
    response->set_code(net::HTTP_OK);
    response->set_content(LifecycleBody(proxy, path));
    response->set_content_type("text/plain");
    response->AddCustomHeader("Cache-Control", "no-store");
    return response;
  }

  void ExpectLifecycleStage(const std::string& run, const std::string& phase,
                            bool selected_proxy, bool fault) {
    const std::string base = "/aegis-lifecycle/" + run + "/";
    const std::string browser_path = base + phase + "-browser";
    const std::string renderer_path = base + phase + "-renderer";
    // The actual browser-process Prefetch loader reports network completion;
    // a renderer link Prefetch independently supplies a positive event.
    const auto body = FetchBrowserProcessPrefetch(
        target_origin_.GetURL(kTargetHost, browser_path));
    if (fault)
      ASSERT_FALSE(body.has_value());
    else
      ASSERT_EQ(body, std::optional<std::string>(
                          LifecycleBody(selected_proxy, browser_path)));
    ASSERT_EQ(RunPrefetch(target_origin_.GetURL(kTargetHost, renderer_path)),
              fault ? "error" : "loaded");

    auto* dispatch = AccessRequestDispatchState::GetOrCreate(browser()->GetProfile());
    ASSERT_NE(dispatch, nullptr);
    ASSERT_TRUE(base::test::RunUntil(
        [&] { return dispatch->ownership().size() == 0u; }));
    // Both receivers complete an explicit tagged barrier after client
    // completion. No-DIRECT is checked after these barriers, never by sleeping.
    for (bool proxy : {false, true}) {
      const std::string barrier = base + "barrier-" + phase +
                                  (proxy ? "-proxy" : "-origin");
      const GURL url = proxy ? proxy_server_.GetURL("localhost", barrier)
                             : target_origin_.GetURL("localhost", barrier);
      ASSERT_EQ(FetchBrowserProcessPrefetch(url),
                std::optional<std::string>(LifecycleBody(proxy, barrier)));
    }
    ASSERT_TRUE(base::test::RunUntil(
        [&] { return dispatch->ownership().size() == 0u; }));
    base::AutoLock lock(lifecycle_lock_);
    for (const std::string& path : {browser_path, renderer_path}) {
      EXPECT_EQ(lifecycle_origin_[path], selected_proxy ? 0u : 1u) << path;
      if (fault)
        EXPECT_GE(lifecycle_proxy_[path], 1u) << path;
      else
        EXPECT_EQ(lifecycle_proxy_[path], selected_proxy ? 1u : 0u) << path;
    }
  }

  std::atomic<size_t> origin_requests_{0};
  std::atomic<size_t> proxy_requests_{0};
  uint64_t bootstrap_policy_generation_ = 0;
  // Servers are destroyed before their callback state (reverse member order).
  std::atomic<bool> lifecycle_fault_{false};
  base::Lock lifecycle_lock_;
  std::map<std::string, size_t> lifecycle_origin_;
  std::map<std::string, size_t> lifecycle_proxy_;
  uint64_t last_publication_generation_ = 0;
  std::optional<aegis_access::PolicyPublicationIdentity> last_lifecycle_ack_;
  net::test_server::EmbeddedTestServer target_origin_;
  net::test_server::EmbeddedTestServer proxy_server_;
  std::optional<net::test_server::ControllableHttpResponse> held_proxy_response_;
  raw_ptr<AccessNetworkContextTransport> transport_ = nullptr;
  std::optional<aegis_access::OwnershipKey> owner_;
};

#if BUILDFLAG(IS_MAC)
// 两个独立 HTTPS 接收端使用同一域名和端口。浏览器的普通解析指向
// ::1，受控 HTTP CONNECT 节点只转发到 127.0.0.1。断开节点时，两台
// HTTPS 接收端继续运行，普通标签页可立即对同一资源做正对照。
class AccessStrictSiteProxyBrowserTest
    : public AccessProxyingURLLoaderFactoryBrowserTest {
 protected:
  static constexpr char kProtected[] = "secure.a.test";
  static constexpr char kSibling[] = "ordinary.a.test";
  static constexpr char kCdn[] = "b.test";

  void TearDownOnMainThread() override {
    regular_page_ = nullptr;
    AccessProxyingURLLoaderFactoryBrowserTest::TearDownOnMainThread();
  }

  void SetUpCommandLine(base::CommandLine* command_line) override {
    AccessProxyingURLLoaderFactoryBrowserTest::SetUpCommandLine(command_line);
    // 普通接收端由本用例提供，避免将测试域名交给机器上的系统代理。
    command_line->AppendSwitch(switches::kNoProxyServer);
    // 三个测试域名的普通路径都固定到回环，不依赖机器是否有公网 IPv6。
    command_line->AppendSwitchASCII(network::switches::kHostResolverRules,
        "MAP secure.a.test [::1], MAP ordinary.a.test [::1], MAP b.test [::1]");
  }

  void StartReceivers() {
    for (auto* receiver : {&via_node_, &ordinary_}) {
      receiver->SetSSLConfig(net::EmbeddedTestServer::CERT_TEST_NAMES);
      receiver->RegisterRequestHandler(
          base::BindRepeating(&AccessStrictSiteProxyBrowserTest::RecordRequest,
                              base::Unretained(this), receiver == &via_node_));
    }
    ASSERT_TRUE(via_node_.Start());
    ASSERT_TRUE(ordinary_.Start(via_node_.port(), "::1"));
  }

  std::unique_ptr<net::test_server::HttpResponse> RecordRequest(
      bool via_node,
      const net::test_server::HttpRequest& request) {
    const std::string path(request.GetURL().path());
    const std::string body = via_node ? "node" : "ordinary";
    {
      base::AutoLock lock(lock_);
      ++(via_node ? node_paths_ : ordinary_paths_)[path];
    }
    auto response = std::make_unique<net::test_server::BasicHttpResponse>();
    response->set_code(net::HTTP_OK);
    response->AddCustomHeader("Cache-Control", "no-store");
    response->AddCustomHeader("Access-Control-Allow-Origin", "*");
    if (path == "/page") {
      response->set_content_type("text/html");
      response->set_content("<!doctype html><title>" + body + "</title>");
    } else {
      response->set_content_type("text/plain");
      response->set_content(body);
    }
    return response;
  }

  void StartNode(int port = 0,
                 net::EmbeddedTestServer::ServerCertificate cert =
                     net::EmbeddedTestServer::CERT_OK) {
    tunnel_ = std::make_unique<net::EmbeddedTestServer>(
        net::EmbeddedTestServer::TYPE_HTTPS);
    tunnel_->SetSSLConfig(cert);
    std::vector<net::HostPortPair> allowed;
    for (const char* host : {kProtected, kCdn})
      allowed.emplace_back(host, via_node_.port());
    tunnel_->EnableConnectProxy(allowed);
    tunnel_->RegisterRequestMonitor(base::BindLambdaForTesting(
        [this](const net::test_server::HttpRequest& request) {
          if (request.method == net::test_server::METHOD_CONNECT) {
            base::AutoLock lock(lock_);
            ++connects_[net::HostPortPair::FromString(request.relative_url)
                            .host()];
          }
        }));
    ASSERT_TRUE(tunnel_->Start(port));
  }

  void InstallPin() {
    Profile* profile = browser()->GetProfile();
    auto* controller = AccessSiteProxyBubbleController::GetOrCreate(profile);
    base::test::TestFuture<void> bound;
    ASSERT_TRUE(controller->SetFixedHttpsProxyForSite(
        {kProtected}, tunnel_->GetURL("/"), bound.GetCallback()));
    ASSERT_TRUE(bound.Wait());
    const auto& pins =
        profile->GetPrefs()->GetDict(aegis::prefs::kStrictSiteProxyNodes);
    const std::string* group = pins.FindString(kProtected);
    ASSERT_TRUE(group);
    ASSERT_TRUE(group->starts_with("fixed-https:"));
    ASSERT_FALSE(pins.Find(kSibling));
    const auto snapshot =
        AccessServiceCoordinator::Get(profile)->ReadCommittedSnapshot(
            owner_->storage_partition_token);
    ASSERT_TRUE(snapshot.value);
    ASSERT_EQ(snapshot.value->site_groups.size(), 1u);
    const auto& rules = snapshot.value->site_groups.front().members;
    ASSERT_EQ(rules.size(), 2u);
    for (const auto& rule : rules) {
      EXPECT_EQ(rule.policy.proxy_group_id, *group);
      EXPECT_EQ(rule.policy.destination_host, kProtected);
    }
  }

  void CheckFetch(content::RenderFrameHost* page,
                  const std::string& path,
                  const std::string& expected,
                  int node_hits,
                  int ordinary_hits) {
    const auto resource = via_node_.GetURL(kCdn, path);
    const auto value = content::EvalJs(
        page,
        content::JsReplace(
            "fetch($1, {cache:'no-store'}).then(r=>r.text(), ()=>'blocked')",
            resource));
    EXPECT_EQ(value, expected) << path;
    base::AutoLock lock(lock_);
    EXPECT_EQ(node_paths_[path], node_hits) << path;
    EXPECT_EQ(ordinary_paths_[path], ordinary_hits) << path;
  }

  void OpenOrdinaryPage() {
    ASSERT_TRUE(ui_test_utils::NavigateToURL(
        browser(), via_node_.GetURL(kSibling, "/page")));
    regular_page_ = web_contents()->GetPrimaryMainFrame();
    ASSERT_EQ(content::EvalJs(regular_page_, "document.title"), "ordinary");
  }

  base::Lock lock_;
  std::map<std::string, int> node_paths_;
  std::map<std::string, int> ordinary_paths_;
  std::map<std::string, int> connects_;
  // 服务器销毁后再释放其套接字监听器。
  std::unique_ptr<net::test_server::ConnectionTracker> ordinary_connections_;
  net::EmbeddedTestServer via_node_{net::EmbeddedTestServer::TYPE_HTTPS};
  net::EmbeddedTestServer ordinary_{net::EmbeddedTestServer::TYPE_HTTPS};
  std::unique_ptr<net::EmbeddedTestServer> tunnel_;
  raw_ptr<content::RenderFrameHost> regular_page_ = nullptr;
};

class AccessSearchPreconnectBrowserTest : public AccessStrictSiteProxyBrowserTest {
 protected:
  AccessSearchPreconnectBrowserTest() {
    features_.InitAndEnableFeature(features::kPreconnectFromKeyedService);
  }

 private:
  base::test::ScopedFeatureList features_;
};

IN_PROC_BROWSER_TEST_F(AccessSearchPreconnectBrowserTest,
                       ProtectedNavigationDoesNotRefreshSearchActivity) {
  ASSERT_NO_FATAL_FAILURE(StartReceivers());
  ASSERT_NO_FATAL_FAILURE(StartNode());
  ASSERT_NO_FATAL_FAILURE(InstallPin());
  auto* search = SearchEnginePreconnectorKeyedServiceFactory::GetForProfile(
      browser()->GetProfile());
  ASSERT_TRUE(search);
  base::SimpleTestTickClock clock;
  clock.SetNowTicks(base::TimeTicks::Now());
  search->SetTickClockForTesting(&clock);
  base::ScopedClosureRunner restore_clock(base::BindOnce(
      &SearchEnginePreconnector::SetTickClockForTesting, base::Unretained(search),
      base::DefaultTickClock::GetInstance()));

  const GURL ordinary = via_node_.GetURL(kSibling, "/page");
  const GURL pinned = via_node_.GetURL(kProtected, "/page");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), ordinary));
  EXPECT_TRUE(search->IsBrowserAppLikelyInForeground());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), pinned));
  ASSERT_EQ(content::EvalJs(web_contents(), "document.title"), "node");
  // 普通页退到后台后有一秒宽限期，受保护标签应已从可见集合移除。
  clock.Advance(base::Seconds(2));
  EXPECT_FALSE(search->IsBrowserAppLikelyInForeground());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), pinned.Resolve("#online")));
  EXPECT_FALSE(search->IsBrowserAppLikelyInForeground());

  // iframe 的导航结束也会通知同一个 WebContentsObserver。
  ASSERT_TRUE(content::ExecJs(web_contents(),
      "document.body.appendChild(document.createElement('iframe')).id='child'"));
  ASSERT_TRUE(content::NavigateIframeToURL(
      web_contents(), "child", via_node_.GetURL(kCdn, "/page")));
  EXPECT_FALSE(search->IsBrowserAppLikelyInForeground());

  ASSERT_TRUE(tunnel_->ShutdownAndWaitUntilComplete());
  ASSERT_TRUE(content::NavigateIframeToURL(
      web_contents(), "child", via_node_.GetURL(kCdn, "/offline-child")));
  auto* child = content::ChildFrameAt(web_contents()->GetPrimaryMainFrame(), 0);
  ASSERT_TRUE(child);
  EXPECT_TRUE(child->IsErrorDocument());
  EXPECT_FALSE(search->IsBrowserAppLikelyInForeground());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), pinned.Resolve("#offline")));
  EXPECT_FALSE(search->IsBrowserAppLikelyInForeground());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), pinned.Resolve("/stopped")));
  ASSERT_TRUE(web_contents()->GetPrimaryMainFrame()->IsErrorDocument());
  EXPECT_FALSE(search->IsBrowserAppLikelyInForeground());

  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), ordinary));
  EXPECT_EQ(content::EvalJs(web_contents(), "document.title"), "ordinary");
  EXPECT_TRUE(search->IsBrowserAppLikelyInForeground());
}

IN_PROC_BROWSER_TEST_F(AccessStrictSiteProxyBrowserTest,
                       CrossSiteIframePreconnectUsesPinnedNode) {
  ordinary_connections_ =
      std::make_unique<net::test_server::ConnectionTracker>(&ordinary_);
  ASSERT_NO_FATAL_FAILURE(StartReceivers());
  ASSERT_NO_FATAL_FAILURE(StartNode());
  ASSERT_NO_FATAL_FAILURE(InstallPin());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), via_node_.GetURL(kProtected, "/page")));
  ASSERT_EQ(content::EvalJs(web_contents(), "document.title"), "node");

  // 在发出 URL 请求前暂停导航。接收端此时只能看见导航的预连接。
  const GURL child = via_node_.GetURL(kCdn, "/iframe-preconnect");
  content::TestNavigationManager navigation(web_contents(), child);
  const size_t initial_ordinary =
      ordinary_connections_->GetAcceptedSocketCount();
  auto node_tunnels = [&] {
    base::AutoLock lock(lock_);
    return connects_[kCdn];
  };
  const int initial_tunnels = node_tunnels();
  ASSERT_TRUE(content::ExecJs(
      web_contents(),
      content::JsReplace("const f = document.createElement('iframe');"
                         "f.src = $1; document.body.appendChild(f);", child)));
  ASSERT_TRUE(navigation.WaitForRequestStart());
  ASSERT_TRUE(base::test::RunUntil([&] {
    return node_tunnels() > initial_tunnels ||
           ordinary_connections_->GetAcceptedSocketCount() > initial_ordinary;
  }));
  EXPECT_GT(node_tunnels(), initial_tunnels);
  EXPECT_EQ(ordinary_connections_->GetAcceptedSocketCount(), initial_ordinary);
  navigation.ResumeNavigation();
  ASSERT_TRUE(navigation.WaitForNavigationFinished());
}

IN_PROC_BROWSER_TEST_F(AccessStrictSiteProxyBrowserTest,
                       TaggedThirdPartyFetchFailsClosedWhenNodeStops) {
  ASSERT_NO_FATAL_FAILURE(StartReceivers());
  ASSERT_NO_FATAL_FAILURE(StartNode());
  const auto port = tunnel_->port();
  ASSERT_NO_FATAL_FAILURE(InstallPin());
  ASSERT_NO_FATAL_FAILURE(OpenOrdinaryPage());
  const std::string prefix = "/" + base::UnguessableToken::Create().ToString();
  CheckFetch(regular_page_, prefix + "/before", "ordinary", 0, 1);
  auto* protected_page = ui_test_utils::NavigateToURLWithDisposition(
      browser(), via_node_.GetURL(kProtected, "/page"),
      WindowOpenDisposition::kNewForegroundTab,
      ui_test_utils::BROWSER_TEST_WAIT_FOR_LOAD_STOP);
  ASSERT_TRUE(protected_page);
  ASSERT_EQ(content::EvalJs(protected_page, "document.title"), "node");
  CheckFetch(protected_page, prefix + "/on", "node", 1, 0);
  {
    base::AutoLock lock(lock_);
    EXPECT_GT(connects_[kProtected], 0);
    EXPECT_GT(connects_[kCdn], 0);
    EXPECT_EQ(connects_[kSibling], 0);
  }
  ASSERT_TRUE(tunnel_->ShutdownAndWaitUntilComplete());
  // 析构 HTTPS 测试服务器会清空共享测试根证书。关闭监听即可模拟节点断线。
  auto stopped_node = std::move(tunnel_);
  CheckFetch(protected_page, prefix + "/offline", "blocked", 0, 0);
  CheckFetch(regular_page_, prefix + "/control", "ordinary", 0, 1);
  ASSERT_NO_FATAL_FAILURE(StartNode(port));
  CheckFetch(protected_page, prefix + "/back", "node", 1, 0);
  // 正常对照完成后再次核对离线标记，检测迟到的传输或重试。
  base::AutoLock lock(lock_);
  EXPECT_EQ(node_paths_[prefix + "/offline"], 0);
  EXPECT_EQ(ordinary_paths_[prefix + "/offline"], 0);
}

IN_PROC_BROWSER_TEST_F(
    AccessStrictSiteProxyBrowserTest,
    OfflineNodeBeforeFirstNavigationPreservesSiblingControl) {
  ASSERT_NO_FATAL_FAILURE(StartReceivers());
  ASSERT_NO_FATAL_FAILURE(StartNode());
  ASSERT_NO_FATAL_FAILURE(InstallPin());
  ASSERT_TRUE(tunnel_->ShutdownAndWaitUntilComplete());
  ASSERT_NO_FATAL_FAILURE(OpenOrdinaryPage());
  const std::string prefix = "/" + base::UnguessableToken::Create().ToString();
  const auto blocked = via_node_.GetURL(kProtected, prefix + "/first");
  auto* frame = ui_test_utils::NavigateToURLWithDisposition(
      browser(), blocked, WindowOpenDisposition::kNewForegroundTab,
      ui_test_utils::BROWSER_TEST_WAIT_FOR_LOAD_STOP);
  ASSERT_TRUE(frame);
  EXPECT_TRUE(frame->IsErrorDocument());
  CheckFetch(regular_page_, prefix + "/control", "ordinary", 0, 1);
  base::AutoLock lock(lock_);
  EXPECT_EQ(node_paths_[prefix + "/first"], 0);
  EXPECT_EQ(ordinary_paths_[prefix + "/first"], 0);
}

IN_PROC_BROWSER_TEST_F(AccessStrictSiteProxyBrowserTest,
                       InvalidNodeCertificatePreventsOriginAccess) {
  ASSERT_NO_FATAL_FAILURE(StartReceivers());
  ASSERT_NO_FATAL_FAILURE(
      StartNode(0, net::EmbeddedTestServer::CERT_MISMATCHED_NAME));
  ASSERT_NO_FATAL_FAILURE(InstallPin());
  ASSERT_NO_FATAL_FAILURE(OpenOrdinaryPage());
  const std::string prefix = "/" + base::UnguessableToken::Create().ToString();
  auto* frame = ui_test_utils::NavigateToURLWithDisposition(
      browser(), via_node_.GetURL(kProtected, prefix + "/bad-cert"),
      WindowOpenDisposition::kNewForegroundTab,
      ui_test_utils::BROWSER_TEST_WAIT_FOR_LOAD_STOP);
  ASSERT_TRUE(frame);
  EXPECT_TRUE(frame->IsErrorDocument());
  CheckFetch(regular_page_, prefix + "/control", "ordinary", 0, 1);
  base::AutoLock lock(lock_);
  EXPECT_EQ(connects_[kProtected], 0);
  EXPECT_EQ(node_paths_[prefix + "/bad-cert"], 0);
  EXPECT_EQ(ordinary_paths_[prefix + "/bad-cert"], 0);
}

// 用每次新分配的 UDP 端口给该页单独计数。检查到包的接收端验证 STUN
// Binding 的消息类型与 magic cookie，不把 JS 回报、超时或候选列表当作接收回执。
IN_PROC_BROWSER_TEST_F(AccessStrictSiteProxyBrowserTest,
                       StrictPageBlocksStunWhileSiblingReachesUdpReceiver) {
  ASSERT_NO_FATAL_FAILURE(StartReceivers());
  ASSERT_NO_FATAL_FAILURE(StartNode());
  ASSERT_NO_FATAL_FAILURE(InstallPin());
  ASSERT_NO_FATAL_FAILURE(OpenOrdinaryPage());
  auto* protected_page = ui_test_utils::NavigateToURLWithDisposition(
      browser(), via_node_.GetURL(kProtected, "/page"),
      WindowOpenDisposition::kNewForegroundTab,
      ui_test_utils::BROWSER_TEST_WAIT_FOR_LOAD_STOP);
  ASSERT_TRUE(protected_page);
  ASSERT_EQ(content::EvalJs(protected_page, "document.title"), "node");
  auto probe = [&](content::RenderFrameHost* page, bool expect_udp) {
    base::ScopedFD fd(socket(AF_INET, SOCK_DGRAM, 0));
    ASSERT_TRUE(fd.is_valid());
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    ASSERT_EQ(bind(fd.get(), reinterpret_cast<const sockaddr*>(&address),
                   sizeof(address)),
              0);
    socklen_t size = sizeof(address);
    ASSERT_EQ(
        getsockname(fd.get(), reinterpret_cast<sockaddr*>(&address), &size), 0);
    ASSERT_TRUE(
        content::EvalJs(page, content::JsReplace(R"(
      (async () => {
        let pc;
        try {
          pc = new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:' + $1}]});
          pc.createDataChannel('probe');
          await pc.setLocalDescription(await pc.createOffer());
          await new Promise(r => setTimeout(r, 2000));
        } catch {} finally { pc?.close(); }
        return true;
      })()
    )",
                                                 ntohs(address.sin_port)))
            .ExtractBool());
    std::array<uint8_t, 2048> packet{};
    size_t received = 0;
    for (;;) {
      const ssize_t bytes =
          recv(fd.get(), packet.data(), packet.size(), MSG_DONTWAIT);
      if (bytes < 0) {
        ASSERT_EQ(errno, EAGAIN);
        break;
      }
      if (bytes >= 20 && packet[0] == 0 && packet[1] == 1 &&
          packet[4] == 0x21 && packet[5] == 0x12 && packet[6] == 0xa4 &&
          packet[7] == 0x42)
        ++received;
    }
    EXPECT_EQ(received > 0, expect_udp)
        << "STUN Binding requests received: " << received;
  };
  ASSERT_NO_FATAL_FAILURE(probe(regular_page_, true));
  ASSERT_NO_FATAL_FAILURE(probe(protected_page, false));
  ASSERT_NO_FATAL_FAILURE(probe(regular_page_, true));
}
#endif  // BUILDFLAG(IS_MAC)

// P-mac-5 browser fixture: controlled node/runtime fault must not open the
// origin via DIRECT; recovery restores the PROXY path; OFF returns native.
// Product session drill: AccessSiteProxySessionTest.ProductFaultDrillHealthyOnFaultRecoveryOff
// and RunSiteProxyFaultProductDrill (access_site_proxy_fault_fixture.h).
// P-mac-6 five-step evidence (B2-1..B2-5 + correlation IDs):
// AccessSiteProxySessionTest.Phase1EvidenceDrillOnLoadFaultRecoveryOff and
// RunSiteProxyPhase1EvidenceDrill (access_site_proxy_phase1_evidence_fixture.h).
// Overlay/unit drills alone must not be recorded as product B4 PASS.
IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       ControlledOnFaultRecoveryOffPreservesRoute) {
  size_t ignored_origin = 0, ignored_proxy = 0;
  ASSERT_NO_FATAL_FAILURE(
      PreparePrefetchTest(&ignored_origin, &ignored_proxy));
  Profile* const profile = browser()->GetProfile();
  const std::string run = base::UnguessableToken::Create().ToString();

  ASSERT_NO_FATAL_FAILURE(ExpectLifecycleStage(run, "healthy", false, false));
  ASSERT_EQ(browser()->GetProfile(), profile);

  const uint64_t on_generation = bootstrap_policy_generation_ + 1;
  const uint64_t off_generation = on_generation + 1;
  PublishProxyPolicy(/*publish_endpoint=*/true);
  ASSERT_EQ(last_publication_generation_, on_generation);
  auto* runtime = AccessPublishedRequestRuntime::GetOrCreate(profile);
  ASSERT_NE(runtime, nullptr);
  const auto on = runtime->CaptureProxyGenerationTupleOnUiThread(*owner_, kProxyGroup);
  ASSERT_EQ(on.status, aegis_access::RequestGenerationTupleBuildStatus::kComplete);
  ASSERT_TRUE(on.generations.has_value());
  ASSERT_EQ(on.generations->policy_generation, on_generation);
  ASSERT_NO_FATAL_FAILURE(AcknowledgeLifecyclePublication(run, "on", on_generation, true));
  ASSERT_TRUE(last_lifecycle_ack_.has_value());
  ASSERT_EQ(last_lifecycle_ack_->policy_generation, on.generations->policy_generation);
  ASSERT_EQ(last_lifecycle_ack_->selection_generation, on.generations->selection_generation);
  ASSERT_EQ(last_lifecycle_ack_->proxy_group_id, kProxyGroup);
  ASSERT_NO_FATAL_FAILURE(ExpectLifecycleStage(run, "on", true, false));

  lifecycle_fault_.store(true, std::memory_order_release);
  ASSERT_NO_FATAL_FAILURE(ExpectLifecycleStage(run, "fault", true, true));
  const auto fault = runtime->CaptureProxyGenerationTupleOnUiThread(*owner_, kProxyGroup);
  ASSERT_EQ(fault.generations, on.generations);

  lifecycle_fault_.store(false, std::memory_order_release);
  ASSERT_NO_FATAL_FAILURE(ExpectLifecycleStage(run, "recovery", true, false));
  const auto recovered = runtime->CaptureProxyGenerationTupleOnUiThread(*owner_, kProxyGroup);
  ASSERT_EQ(recovered.generations, on.generations);

  PublishCommittedRule(kTargetHost, aegis_access::AccessMode::kDirect,
                       /*publication_sequence=*/2);
  ASSERT_TRUE(transport_->ForgetPreparedProxy(
      *owner_, kProxyGroup, "registration-browser-test"));
  ASSERT_FALSE(transport_->CurrentEndpoint(*owner_).has_value());
  ASSERT_NO_FATAL_FAILURE(AcknowledgeLifecyclePublication(run, "off", off_generation, false));
  ASSERT_TRUE(last_lifecycle_ack_.has_value());
  ASSERT_EQ(last_lifecycle_ack_->policy_generation, off_generation);
  ASSERT_TRUE(last_lifecycle_ack_->proxy_group_id.empty());
  ASSERT_EQ(last_lifecycle_ack_->selection_generation, 0u);
  ASSERT_FALSE(transport_->CurrentEndpoint(*owner_).has_value());
  ASSERT_EQ(last_publication_generation_, off_generation);
  ASSERT_NO_FATAL_FAILURE(ExpectLifecycleStage(run, "off", false, false));
  ASSERT_EQ(browser()->GetProfile(), profile);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       NoPublishedPolicyPreservesNativePath) {
  EXPECT_TRUE(FetchTarget());
  EXPECT_TRUE(base::test::RunUntil([&] {
    return origin_requests_.load(std::memory_order_relaxed) == 1u;
  }));
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       DataDocumentWithoutPolicyPreservesNativeSubresource) {
  const GURL resource = target_url().Resolve("/data-document-health");
  const std::string markup =
      "<!doctype html><script>window.resourceDone = "
      "fetch('" + resource.spec() +
      "', {mode:'no-cors',cache:'no-store'})"
      ".then(() => 'loaded', () => 'error');</script>";
  const GURL data_page("data:text/html;base64," + base::Base64Encode(markup));
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), data_page));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.resourceDone")
                .ExtractString(),
            "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       PublishedProxyPolicyPreservesDataNavigationAndBlocksFetch) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  PublishProxyPolicy(/*publish_endpoint=*/false);
  DataNavigationOutcomeObserver navigation(web_contents());
  const GURL resource = target_url().Resolve("/published-data-proxy");
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);

  const std::string ready = CreateInlineIframe(/*srcdoc=*/false, resource);
  EXPECT_EQ(navigation.count(), 1);
  EXPECT_EQ(navigation.net_error(), net::OK);
  EXPECT_TRUE(navigation.has_committed());
  EXPECT_FALSE(navigation.is_error_page());
  ASSERT_EQ(ready, "ready");
  ExpectRoutingDelta(origin_before, proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);

  EXPECT_EQ(FetchFromInlineIframe(), "error");
  ExpectRoutingDelta(origin_before, proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       PublishedRejectPolicyPreservesDataNavigationAndBlocksFetch) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  PublishRejectPolicy();
  DataNavigationOutcomeObserver navigation(web_contents());
  const GURL resource = target_url().Resolve("/published-data-reject");
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);

  const std::string ready = CreateInlineIframe(/*srcdoc=*/false, resource);
  EXPECT_EQ(navigation.count(), 1);
  EXPECT_EQ(navigation.net_error(), net::OK);
  EXPECT_TRUE(navigation.has_committed());
  EXPECT_FALSE(navigation.is_error_page());
  ASSERT_EQ(ready, "ready");
  ExpectRoutingDelta(origin_before, proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);

  EXPECT_EQ(FetchFromInlineIframe(), "error");
  ExpectRoutingDelta(origin_before, proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       DataIframeWithoutEndpointFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const GURL resource = target_url().Resolve("/data-iframe-policy");
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_EQ(CreateInlineIframe(/*srcdoc=*/false, resource), "ready");
  EXPECT_EQ(FetchFromInlineIframe(), "loaded");
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);

  PublishProxyPolicy(/*publish_endpoint=*/false);
  const size_t blocked_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t blocked_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_EQ(FetchFromInlineIframe(), "error");
  ExpectRoutingDelta(blocked_origin_before, blocked_proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SrcdocIframeWithoutEndpointFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const GURL resource = target_url().Resolve("/srcdoc-iframe-policy");
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_EQ(CreateInlineIframe(/*srcdoc=*/true, resource), "ready");
  EXPECT_EQ(FetchFromInlineIframe(), "loaded");
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);

  PublishProxyPolicy(/*publish_endpoint=*/false);
  const size_t blocked_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t blocked_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_EQ(FetchFromInlineIframe(), "error");
  ExpectRoutingDelta(blocked_origin_before, blocked_proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       DataIframeRejectPolicyFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const GURL resource = target_url().Resolve("/data-iframe-reject");
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_EQ(CreateInlineIframe(/*srcdoc=*/false, resource), "ready");
  EXPECT_EQ(FetchFromInlineIframe(), "loaded");
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);

  PublishRejectPolicy();
  const size_t blocked_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t blocked_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_EQ(FetchFromInlineIframe(), "error");
  ExpectRoutingDelta(blocked_origin_before, blocked_proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SrcdocIframeRejectPolicyFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const GURL resource = target_url().Resolve("/srcdoc-iframe-reject");
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_EQ(CreateInlineIframe(/*srcdoc=*/true, resource), "ready");
  EXPECT_EQ(FetchFromInlineIframe(), "loaded");
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);

  PublishRejectPolicy();
  const size_t blocked_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t blocked_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_EQ(FetchFromInlineIframe(), "error");
  ExpectRoutingDelta(blocked_origin_before, blocked_proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       ParserEarlySubresourceWaitsForCommittedDocument) {
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL("localhost", "/parser-early-page?healthy")));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.parserFetchDone")
                .ExtractString(),
            "loaded");
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/2u, /*proxy_delta=*/0u);

  PublishProxyPolicy(/*publish_endpoint=*/false);
  const size_t blocked_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t blocked_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL("localhost", "/parser-early-page?blocked")));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.parserFetchDone")
                .ExtractString(),
            "error");
  // The unselected page loads once; its parser-issued target request does not.
  ExpectRoutingDelta(blocked_origin_before, blocked_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       ParserEarlySubresourceUsesSelectedProxy) {
  PublishProxyPolicy(/*publish_endpoint=*/true);
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL("localhost", "/parser-early-page?healthy")));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.parserFetchDone")
                .ExtractString(),
            "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/1u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SandboxedHttpWithoutPolicyPreservesNativePath) {
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL("localhost", "/sandboxed-page?healthy")));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.sandboxFetchDone")
                .ExtractString(),
            "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/2u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SandboxedHttpWithMissingEndpointFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL("localhost", "/sandboxed-page?healthy")));
  ASSERT_EQ(content::EvalJs(web_contents(), "window.sandboxFetchDone")
                .ExtractString(),
            "loaded");
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  PublishProxyPolicy(/*publish_endpoint=*/false);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL("localhost", "/sandboxed-page?blocked")));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.sandboxFetchDone")
                .ExtractString(),
            "error");
  // The unselected page is served, while its selected target is blocked.
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
  EXPECT_EQ(content::EvalJs(
                web_contents(),
                "fetch('" + target_url().Resolve("/resource?sandbox-postcommit")
                                  .spec() +
                    "', {mode:'no-cors',cache:'no-store'})"
                    ".then(() => 'loaded', () => 'error')")
                .ExtractString(),
            "error");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);

  // A newly created factory for this already committed opaque document must
  // still carry its trusted HTTP document URL and fail closed.
  content::RenderFrameHost* frame = web_contents()->GetPrimaryMainFrame();
  ASSERT_TRUE(frame->GetLastCommittedOrigin().opaque());
  mojo::Remote<network::mojom::URLLoaderFactory> recreated_factory;
  frame->CreateNetworkServiceDefaultFactory(
      recreated_factory.BindNewPipeAndPassReceiver());
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = target_url().Resolve("/resource?sandbox-recreated");
  request->request_initiator = frame->GetLastCommittedOrigin();
  request->load_flags = net::LOAD_BYPASS_CACHE;
  auto loader = network::SimpleURLLoader::Create(
      std::move(request), TRAFFIC_ANNOTATION_FOR_TESTS);
  base::test::TestFuture<std::optional<std::string>> result;
  loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
      recreated_factory.get(), result.GetCallback());
  ASSERT_TRUE(result.Wait());
  EXPECT_EQ(loader->NetError(), net::ERR_BLOCKED_BY_CLIENT);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SandboxedHttpWithSelectedEndpointFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL("localhost", "/sandboxed-page?healthy")));
  ASSERT_EQ(content::EvalJs(web_contents(), "window.sandboxFetchDone")
                .ExtractString(),
            "loaded");
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  PublishProxyPolicy(/*publish_endpoint=*/true);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL("localhost", "/sandboxed-page?blocked")));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.sandboxFetchDone")
                .ExtractString(),
            "error");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SandboxedHttpPrefetchWithPolicyFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(),
      target_origin_.GetURL("localhost", "/sandboxed-prefetch-page?healthy")));
  ASSERT_EQ(content::EvalJs(web_contents(), "window.prefetchDone")
                .ExtractString(),
            "loaded");
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  PublishProxyPolicy(/*publish_endpoint=*/false);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(),
      target_origin_.GetURL("localhost", "/sandboxed-prefetch-page?blocked")));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.prefetchDone")
                .ExtractString(),
            "error");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       PendingDocumentFactoryClosesWhenTabIsDestroyed) {
  ASSERT_NE(ui_test_utils::NavigateToURLWithDisposition(
                browser(), worker_page_url(),
                WindowOpenDisposition::kNewForegroundTab,
                ui_test_utils::BROWSER_TEST_WAIT_FOR_LOAD_STOP),
            nullptr);
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_TRUE(FetchNoStore(target_url().Resolve("/pending-health")));
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  network::URLLoaderFactoryBuilder builder;
  // A synthetic never-committing navigation leaves the new wrapper endpoint
  // pending. Destroying its WebContents must close queued requests, not run
  // them through the downstream factory.
  AccessProxyingURLLoaderFactory::MaybeProxyDocumentSubresource(
      browser()->GetProfile(), web_contents()->GetPrimaryMainFrame(),
      std::numeric_limits<int64_t>::max(), builder);
  auto* partition = browser()->GetProfile()->GetDefaultStoragePartition();
  ASSERT_TRUE(builder.RequiresFreshFactory());
  scoped_refptr<network::SharedURLLoaderFactory> pending_factory =
      std::move(builder).Finish(partition->GetNetworkContext(),
                                partition->CreateURLLoaderFactoryParams());
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = target_url().Resolve("/pending-cancelled");
  request->request_initiator = url::Origin::Create(worker_page_url());
  auto loader = network::SimpleURLLoader::Create(
      std::move(request), TRAFFIC_ANNOTATION_FOR_TESTS);
  base::test::TestFuture<std::optional<std::string>> result;
  loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
      pending_factory.get(), result.GetCallback());
  base::RunLoop().RunUntilIdle();
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);

  browser()->tab_strip_model()->CloseWebContentsAt(
      browser()->tab_strip_model()->active_index(), TabCloseTypes::CLOSE_NONE);
  ASSERT_TRUE(result.Wait());
  EXPECT_NE(loader->NetError(), net::OK);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       CancelledNavigationClosesPendingFactoryAndClone) {
  const GURL first_page = worker_page_url();
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), first_page));
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_TRUE(FetchNoStore(target_url().Resolve("/cancel-health")));
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);

  const GURL pending_url =
      target_origin_.GetURL(kTargetHost, "/worker-page?pending-cancel");
  content::TestNavigationManager navigation(web_contents(), pending_url);
  auto pending_navigation = web_contents()->GetController().LoadURL(
      pending_url, content::Referrer(), ui::PAGE_TRANSITION_TYPED,
      std::string());
  ASSERT_TRUE(pending_navigation);
  ASSERT_TRUE(navigation.WaitForResponse());
  content::NavigationHandle* handle = navigation.GetNavigationHandle();
  ASSERT_NE(handle, nullptr);
  content::RenderFrameHost* pending_frame = handle->GetRenderFrameHost();
  ASSERT_NE(pending_frame, nullptr);

  network::URLLoaderFactoryBuilder builder;
  AccessProxyingURLLoaderFactory::MaybeProxyDocumentSubresource(
      browser()->GetProfile(), pending_frame,
      handle->GetNavigationId(), builder);
  auto* partition = browser()->GetProfile()->GetDefaultStoragePartition();
  ASSERT_TRUE(builder.RequiresFreshFactory());
  scoped_refptr<network::SharedURLLoaderFactory> pending_factory =
      std::move(builder).Finish(partition->GetNetworkContext(),
                                partition->CreateURLLoaderFactoryParams());
  mojo::Remote<network::mojom::URLLoaderFactory> clone;
  pending_factory->Clone(clone.BindNewPipeAndPassReceiver());

  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  auto start_queued = [&](network::mojom::URLLoaderFactory* factory,
                          const GURL& url,
                          base::test::TestFuture<std::optional<std::string>>&
                              result) {
    auto request = std::make_unique<network::ResourceRequest>();
    request->url = url;
    request->request_initiator = url::Origin::Create(pending_url);
    request->load_flags = net::LOAD_BYPASS_CACHE;
    auto loader = network::SimpleURLLoader::Create(
        std::move(request), TRAFFIC_ANNOTATION_FOR_TESTS);
    loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
        factory, result.GetCallback());
    return loader;
  };
  base::test::TestFuture<std::optional<std::string>> original_result;
  base::test::TestFuture<std::optional<std::string>> clone_result;
  auto original_loader = start_queued(
      pending_factory.get(), target_url().Resolve("/cancel-original"),
      original_result);
  auto clone_loader = start_queued(
      clone.get(), target_url().Resolve("/cancel-clone"), clone_result);
  base::RunLoop().RunUntilIdle();
  EXPECT_FALSE(original_result.IsReady());
  EXPECT_FALSE(clone_result.IsReady());
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);

  web_contents()->Stop();
  ASSERT_TRUE(navigation.WaitForNavigationFinished());
  ASSERT_TRUE(original_result.Wait());
  ASSERT_TRUE(clone_result.Wait());
  EXPECT_NE(original_loader->NetError(), net::OK);
  EXPECT_NE(clone_loader->NetError(), net::OK);
  EXPECT_EQ(web_contents()->GetLastCommittedURL(), first_page);
  EXPECT_EQ(web_contents(),
            browser()->tab_strip_model()->GetActiveWebContents());
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);
}

class AccessProxyingURLLoaderFactorySameFrameBrowserTest
    : public AccessProxyingURLLoaderFactoryBrowserTest {
 public:
  AccessProxyingURLLoaderFactorySameFrameBrowserTest() {
    features_.InitAndDisableFeature(features::kRenderDocument);
  }

 private:
  base::test::ScopedFeatureList features_;
};

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactorySameFrameBrowserTest,
                       SameFrameOldDocumentFactoryCloneAbortsWithoutPolicy) {
  content::DisableBackForwardCacheForTesting(
      web_contents(), content::BackForwardCache::TEST_REQUIRES_NO_CACHING);
  const GURL first_page = worker_page_url();
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), first_page));
  content::RenderFrameHost* frame = web_contents()->GetPrimaryMainFrame();
  ASSERT_NE(frame, nullptr);
  const content::GlobalRenderFrameHostId frame_id = frame->GetGlobalId();
  const content::WeakDocumentPtr first_document = frame->GetWeakDocumentPtr();

  mojo::Remote<network::mojom::URLLoaderFactory> first_factory;
  frame->CreateNetworkServiceDefaultFactory(
      first_factory.BindNewPipeAndPassReceiver());
  mojo::Remote<network::mojom::URLLoaderFactory> old_clone;
  first_factory->Clone(old_clone.BindNewPipeAndPassReceiver());
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_EQ(FetchWithFactory(first_factory.get(),
                             target_url().Resolve("/same-frame-health"),
                             first_page),
            net::OK);
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);

  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL(kTargetHost, "/worker-page?second")));
  ASSERT_EQ(web_contents()->GetPrimaryMainFrame()->GetGlobalId(), frame_id);
  ASSERT_EQ(first_document.AsRenderFrameHostIfValid(), nullptr);
  const size_t stale_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t stale_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_EQ(FetchWithFactory(old_clone.get(),
                             target_url().Resolve("/same-frame-stale"),
                             first_page),
            net::ERR_ABORTED);
  ExpectRoutingDelta(stale_origin_before, stale_proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       TrailingDotHostBlocksWithRestoredAndProxyPolicies) {
  const GURL trailing_url =
      target_origin_.GetURL(kTrailingDotTargetHost, "/resource");
  ASSERT_EQ(trailing_url.host(), kTrailingDotTargetHost);

  // Startup has already restored and published an empty snapshot. The
  // canonical-boundary contract rejects dotted DNS names for every published
  // snapshot, including one with no matching rules. A normal host stays native.
  auto* runtime = AccessPublishedRequestRuntime::Get(browser()->GetProfile());
  ASSERT_TRUE(runtime);
  const auto* restored = runtime->GetPublishedPolicySnapshot(*owner_);
  ASSERT_TRUE(restored);
  ASSERT_EQ(restored->policy_generation, bootstrap_policy_generation_);
  ASSERT_TRUE(restored->rules.empty());
  ASSERT_TRUE(FetchNoStore(target_url()));

  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_FALSE(FetchNoStore(trailing_url));
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);

  PublishProxyPolicy(/*publish_endpoint=*/true);
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_FALSE(FetchNoStore(trailing_url));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);

  ASSERT_TRUE(FetchNoStore(target_url()));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/1u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       TrailingDotNavigationBlocksWithRestoredAndProxyPolicies) {
  const GURL trailing_page =
      target_origin_.GetURL(kTrailingDotTargetHost, "/worker-page");
  ASSERT_EQ(trailing_page.host(), kTrailingDotTargetHost);
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  content::TestNavigationObserver restored_navigation(web_contents());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), trailing_page));
  EXPECT_FALSE(restored_navigation.last_navigation_succeeded());
  EXPECT_EQ(restored_navigation.last_net_error_code(),
            net::ERR_BLOCKED_BY_CLIENT);
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);

  PublishProxyPolicy(/*publish_endpoint=*/true);
  // Return to a valid document so the second result cannot be attributed to
  // an opaque error-page origin or to reuse of the failed navigation.
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  content::TestNavigationObserver proxy_navigation(web_contents());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), trailing_page));
  EXPECT_FALSE(proxy_navigation.last_navigation_succeeded());
  EXPECT_EQ(proxy_navigation.last_net_error_code(), net::ERR_BLOCKED_BY_CLIENT);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       MainNavigationWithoutPolicyPreservesNativePath) {
  EXPECT_TRUE(ui_test_utils::NavigateToURL(browser(), target_url()));
  EXPECT_TRUE(base::test::RunUntil([&] {
    return origin_requests_.load(std::memory_order_relaxed) == 1u;
  })) << "origin=" << origin_requests_.load(std::memory_order_relaxed)
      << " proxy=" << proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       MainNavigationUsesPendingNavigationProxy) {
  PublishProxyPolicy(/*publish_endpoint=*/true);

  EXPECT_TRUE(ui_test_utils::NavigateToURL(browser(), target_url()));
  EXPECT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) == 1u;
  }));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       MainNavigationConsumesPreparedSnapshotBeforeCommit) {
  AccessRuleStore store(AccessRuleStoreTestPeer::Ephemeral(*owner_));
  ASSERT_EQ(store.Open(), StoreStatus::kValid);
  const auto restored =
      store.ReserveCommittedPolicyForPublication(owner_->storage_partition_token);
  ASSERT_TRUE(restored.value) << restored.detail;
  ASSERT_EQ(restored.value->policy_generation, bootstrap_policy_generation_);
  const auto request = PreparedNavigationRequest(*owner_);
  const auto prepared = store.PrepareSiteGroupMutation(request);
  ASSERT_TRUE(prepared.value) << prepared.detail;
  EXPECT_EQ(prepared.value->committed_policy_generation, 0u);
  const auto candidate = store.BuildPreparedCandidateSnapshot(*prepared.value);
  ASSERT_TRUE(candidate.value) << candidate.detail;
  const aegis_access::GenerationTuple generations{
      prepared.value->operation_sequence,
      CommitIdentityGenerationForProxyPolicy(),
      CommitSelectionGenerationForProxyPolicy(),
      transport_->network_epoch(), CurrentBaseProxyGeneration()};
  PublishSelectedProxyEndpoint(generations);
  auto* runtime = AccessPublishedRequestRuntime::GetOrCreate(browser()->GetProfile());
  ASSERT_EQ(runtime->PublishPreparedPolicyCandidate(*candidate.value).status,
            AccessPolicyPublicationStatus::kPublished);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), target_url()));
  EXPECT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) == 1u;
  }));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), 0u);
  EXPECT_EQ(store.ReadCommittedSnapshot(owner_->storage_partition_token).status,
            StoreStatus::kRecoveryRequired);
  EXPECT_EQ(prepared.value->committed_policy_generation, 0u);
}

// Seed the test profile before Chrome opens its exclusive store. Startup
// restores the rule under the new session's owner, as it does after a restart.
class AccessRestoredProxyRuleBrowserTest
    : public AccessProxyingURLLoaderFactoryBrowserTest {
 protected:
  bool SetUpUserDataDirectory() override {
    if (!AccessProxyingURLLoaderFactoryBrowserTest::SetUpUserDataDirectory())
      return false;
    const auto profile_dir = base::PathService::CheckedGet(chrome::DIR_USER_DATA)
                                 .AppendASCII(TestingProfile::kTestUserProfileDir);
    if (!base::CreateDirectory(profile_dir))
      return false;
    const OwnershipKey prior_owner{ChannelNamespace::kDev, "previous-session",
                                   "<default>"};
    auto binding = TrustedAccessStoreBindingFactory::CreatePersistent(
        prior_owner.channel, "aegis-access-profile:" + profile_dir.AsUTF8Unsafe(),
        prior_owner.profile_token, profile_dir);
    if (!binding)
      return false;
    AccessRuleStore store(std::move(*binding));
    return store.Open() == StoreStatus::kValid &&
           AccessRuleStoreTestPeer::Import(
               &store, MakeProfileRule("restored-profile-proxy", prior_owner,
                                       kTargetHost, AccessMode::kProxy, 1)) ==
               StoreStatus::kValid;
  }
};

IN_PROC_BROWSER_TEST_F(AccessRestoredProxyRuleBrowserTest,
                       ConflictingSiteProxyGroupPreservesNavigationRoute) {
  auto* runtime = AccessPublishedRequestRuntime::Get(browser()->GetProfile());
  ASSERT_TRUE(runtime);
  const auto* published = runtime->GetPublishedPolicySnapshot(*owner_);
  ASSERT_TRUE(published);
  ASSERT_EQ(published->rules.size(), 1u);
  ASSERT_EQ(published->rules.front().rule_id, "restored-profile-proxy");
  ASSERT_EQ(published->rules.front().owner, *owner_);
  const auto published_before = *published;
  PublishSelectedProxyEndpoint(
      {published_before.policy_generation, CommitIdentityGenerationForProxyPolicy(),
       CommitSelectionGenerationForProxyPolicy(), transport_->network_epoch(),
       CurrentBaseProxyGeneration()});
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), target_url()));
  ExpectRoutingDelta(0, 0, /*origin_delta=*/0u, /*proxy_delta=*/1u);
  // Hold a response from the selected proxy across the rejected publication.
  ASSERT_TRUE(content::ExecJs(web_contents(), R"(
      window.redirectResult =
          fetch('/held-access-response').then(response => response.text());
      true;
  )"));
  held_proxy_response_->WaitForRequest();
  auto request = PreparedNavigationRequest(*owner_);
  for (auto& member : request.candidate_members) {
    member.proxy_group_id = "conflicting-group";
  }
  const auto selector = CurrentSiteSelector();
  ASSERT_TRUE(selector);
  const auto selection_before = transport_->CurrentSelection(*owner_);
  auto* coordinator = AccessServiceCoordinator::GetOrCreate(browser()->GetProfile());
  ASSERT_TRUE(coordinator);
  base::test::TestFuture<AccessMutationTransactionResult> result;
  ASSERT_TRUE(coordinator->has_retained_store());
  coordinator->CommitSiteGroupMutation(nullptr, request, *selector,
                                       result.GetCallback());
  ASSERT_TRUE(result.Wait());
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(result.Get().status,
            AccessMutationTransactionStatus::kUnsupportedTransportScope);
  EXPECT_EQ(result.Get().store_status, StoreStatus::kValid);
  const auto* restored = runtime->GetPublishedPolicySnapshot(*owner_);
  ASSERT_TRUE(restored);
  EXPECT_EQ(*restored, published_before);
  held_proxy_response_->Send(
      "HTTP/1.1 302 Found\r\nLocation: /after-inflight-redirect\r\n"
      "Content-Length: 0\r\n\r\n");
  held_proxy_response_->Done();
  EXPECT_EQ("proxy", content::EvalJs(web_contents(), "window.redirectResult"));
  ExpectRoutingDelta(0, 0, /*origin_delta=*/0u, /*proxy_delta=*/2u);
  const auto persisted =
      coordinator->ReadCommittedSnapshot(owner_->storage_partition_token);
  ASSERT_TRUE(persisted.value);
  EXPECT_TRUE(persisted.value->site_groups.empty());
  ASSERT_EQ(persisted.value->independent_rules.size(), 1u);
  EXPECT_EQ(persisted.value->independent_rules.front().policy,
            published_before.rules.front());
  EXPECT_EQ(transport_->CurrentSelection(*owner_), selection_before);
  EXPECT_EQ(coordinator->state_generation(), 0u);
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_url().Resolve("/after-rejected-site-mutation")));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/1u);
}

#if !BUILDFLAG(IS_CHROMEOS)
IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       MainNavigationRoutingIsolatedAcrossProfiles) {
  PublishProxyPolicy(/*publish_endpoint=*/true);

  size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_TRUE(ui_test_utils::NavigateToURL(browser(), target_url()));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/1u);

  ProfileManager* profile_manager = g_browser_process->profile_manager();
  ASSERT_NE(profile_manager, nullptr);
  Profile* second_profile = &profiles::testing::CreateProfileSync(
      profile_manager, profile_manager->GenerateNextProfileDirectoryPath());
  ASSERT_NE(second_profile, nullptr);
  BrowserWindowInterface* second_browser = CreateBrowser(second_profile);
  ASSERT_NE(second_browser, nullptr);

  origin_before = origin_requests_.load(std::memory_order_relaxed);
  proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_TRUE(ui_test_utils::NavigateToURL(second_browser, target_url()));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}
#endif

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SubframeNavigationWithoutPolicyPreservesNativePath) {
  NavigateNewIframe(target_url());
  EXPECT_TRUE(base::test::RunUntil([&] {
    return origin_requests_.load(std::memory_order_relaxed) == 1u;
  }));
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SubframeNavigationUsesPrimaryPageProxy) {
  PublishProxyPolicy(/*publish_endpoint=*/true);

  NavigateNewIframe(target_url());
  EXPECT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) == 1u;
  }));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       PrefetchWithoutPolicyPreservesNativePath) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PreparePrefetchTest(&origin_before, &proxy_before);

  ASSERT_EQ(RunPrefetch(target_url()), "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       StartupMarkupPrefetchWithoutPolicyPreservesNativePath) {
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  ASSERT_TRUE(ui_test_utils::NavigateToURL(
      browser(), target_origin_.GetURL(kTargetHost, "/startup-prefetch-page")));
  EXPECT_EQ(content::EvalJs(web_contents(), "window.prefetchDone")
                .ExtractString(),
            "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/2u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       PrefetchUsesSelectedProxy) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PreparePrefetchTest(&origin_before, &proxy_before);
  PublishProxyPolicy(/*publish_endpoint=*/true);

  ASSERT_EQ(RunPrefetch(target_url()), "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/1u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       TargetLoaderDisconnectWaitsForClientCompletion) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  PublishProxyPolicy(/*publish_endpoint=*/true);
  auto* dispatch_state =
      AccessRequestDispatchState::GetOrCreate(browser()->GetProfile());
  ASSERT_NE(dispatch_state, nullptr);
  // Navigation and automatic page requests can finish after NavigateToURL.
  // Establish an empty registry before asserting exact relay ownership
  // transitions; an unrelated completion could otherwise hide the new entry.
  ASSERT_TRUE(base::test::RunUntil(
      [&] { return dispatch_state->ownership().size() == 0u; }))
      << "Previous request ownership did not quiesce";
  const size_t ownership_before = dispatch_state->ownership().size();
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  network::TestURLLoaderFactory terminal(/*observe_loader_requests=*/true);
  PrivateRelayTestFactory relay(
      browser()->GetProfile(), web_contents()->GetPrimaryMainFrame(), *owner_,
      transport_, &terminal);
  scoped_refptr<network::SharedURLLoaderFactory> factory = relay.factory();

  const GURL completed_url = target_url().Resolve("/relay-complete");
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = completed_url;
  request->request_initiator = url::Origin::Create(worker_page_url());
  auto loader = network::SimpleURLLoader::Create(
      std::move(request), TRAFFIC_ANNOTATION_FOR_TESTS);
  base::test::TestFuture<std::optional<std::string>> result;
  loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
      factory.get(), result.GetCallback());
  terminal.WaitForRequest(completed_url);
  ASSERT_EQ(terminal.NumPending(), 1);
  ASSERT_EQ(dispatch_state->ownership().size(), ownership_before + 1u);
  ASSERT_NE(terminal.pending_requests()->front().test_url_loader, nullptr);

  // The downstream control pipe closes before its independent client pipe
  // delivers OnComplete. This order must not turn a successful response into
  // a connection error or remove its ownership record prematurely.
  terminal.pending_requests()->front().test_url_loader.reset();
  base::RunLoop().RunUntilIdle();
  EXPECT_FALSE(result.IsReady());
  EXPECT_EQ(dispatch_state->ownership().size(), ownership_before + 1u);
  ASSERT_TRUE(terminal.SimulateResponseForPendingRequest(
      completed_url.spec(), "relay-ok"));
  ASSERT_TRUE(result.Wait());
  EXPECT_EQ(result.Get(), std::optional<std::string>("relay-ok"));
  EXPECT_EQ(loader->NetError(), net::OK);
  EXPECT_EQ(dispatch_state->ownership().size(), ownership_before);

  // A real downstream client disconnect without OnComplete still cleans up.
  const GURL disconnected_url = target_url().Resolve("/relay-disconnect");
  auto disconnected_request = std::make_unique<network::ResourceRequest>();
  disconnected_request->url = disconnected_url;
  disconnected_request->request_initiator =
      url::Origin::Create(worker_page_url());
  auto disconnected_loader = network::SimpleURLLoader::Create(
      std::move(disconnected_request), TRAFFIC_ANNOTATION_FOR_TESTS);
  base::test::TestFuture<std::optional<std::string>> disconnected_result;
  disconnected_loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
      factory.get(), disconnected_result.GetCallback());
  terminal.WaitForRequest(disconnected_url);
  ASSERT_EQ(terminal.NumPending(), 1);
  EXPECT_EQ(dispatch_state->ownership().size(), ownership_before + 1u);
  terminal.pending_requests()->front().test_url_loader.reset();
  terminal.pending_requests()->front().client.reset();
  ASSERT_TRUE(disconnected_result.Wait());
  EXPECT_NE(disconnected_loader->NetError(), net::OK);
  EXPECT_EQ(dispatch_state->ownership().size(), ownership_before);
  // TestURLLoaderFactory retains manually disconnected pending requests.
  // Remove the consumed entry before WaitForRequest scans its client remote.
  ASSERT_EQ(terminal.pending_requests()->size(), 1u);
  terminal.pending_requests()->clear();

  // A BLOCK barrier must also terminate a request during the interval after
  // control-pipe disconnect but before client completion or watchdog expiry.
  const GURL blocked_url = target_url().Resolve("/relay-blocked");
  auto blocked_request = std::make_unique<network::ResourceRequest>();
  blocked_request->url = blocked_url;
  blocked_request->request_initiator = url::Origin::Create(worker_page_url());
  auto blocked_loader = network::SimpleURLLoader::Create(
      std::move(blocked_request), TRAFFIC_ANNOTATION_FOR_TESTS);
  base::test::TestFuture<std::optional<std::string>> blocked_result;
  blocked_loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
      factory.get(), blocked_result.GetCallback());
  terminal.WaitForRequest(blocked_url);
  ASSERT_EQ(terminal.NumPending(), 1);
  ASSERT_EQ(dispatch_state->ownership().size(), ownership_before + 1u);
  terminal.pending_requests()->back().test_url_loader.reset();
  base::RunLoop().RunUntilIdle();
  ASSERT_FALSE(blocked_result.IsReady());
  EXPECT_EQ(dispatch_state->ownership().size(), ownership_before + 1u);

  aegis_access::RequestCancellationSelector selector;
  BuildCancellationSelector(blocked_url, &selector);
  const AccessBlockAndCancelResult barrier_result =
      dispatch_state->InstallBlockBarrierAndCancelMatching(
          {"relay-control-disconnected", 1, std::move(selector)});
  EXPECT_EQ(barrier_result.barrier_status,
            aegis_access::RequestDispatchBarrierStatus::kOk);
  EXPECT_EQ(barrier_result.cancellation_status,
            aegis_access::RequestOwnershipStatus::kOk);
  EXPECT_EQ(barrier_result.matched_requests, 1u);
  EXPECT_EQ(barrier_result.terminated_requests, 1u);
  ASSERT_TRUE(blocked_result.Wait());
  EXPECT_NE(blocked_loader->NetError(), net::OK);
  EXPECT_EQ(dispatch_state->ownership().size(), ownership_before);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);

}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       CallerCancelAfterTargetLoaderDisconnectReleasesOwnership) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  PublishProxyPolicy(/*publish_endpoint=*/true);
  auto* dispatch_state =
      AccessRequestDispatchState::GetOrCreate(browser()->GetProfile());
  ASSERT_NE(dispatch_state, nullptr);
  ASSERT_TRUE(base::test::RunUntil(
      [&] { return dispatch_state->ownership().size() == 0u; }));
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  network::TestURLLoaderFactory terminal(/*observe_loader_requests=*/true);
  PrivateRelayTestFactory relay(
      browser()->GetProfile(), web_contents()->GetPrimaryMainFrame(), *owner_,
      transport_, &terminal);
  scoped_refptr<network::SharedURLLoaderFactory> factory = relay.factory();

  const GURL cancelled_url = target_url().Resolve("/relay-caller-cancelled");
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = cancelled_url;
  request->request_initiator = url::Origin::Create(worker_page_url());
  auto loader = network::SimpleURLLoader::Create(
      std::move(request), TRAFFIC_ANNOTATION_FOR_TESTS);
  base::test::TestFuture<std::optional<std::string>> result;
  loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
      factory.get(), result.GetCallback());
  terminal.WaitForRequest(cancelled_url);
  ASSERT_EQ(terminal.NumPending(), 1);
  ASSERT_EQ(dispatch_state->ownership().size(), 1u);
  const base::TimeTicks target_disconnected_at = base::TimeTicks::Now();
  terminal.pending_requests()->front().test_url_loader.reset();
  base::RunLoop().RunUntilIdle();
  ASSERT_FALSE(result.IsReady());
  ASSERT_EQ(dispatch_state->ownership().size(), 1u);

  loader.reset();
  {
    // The production watchdog starts after target disconnect and fires after
    // 30 seconds. Cancellation must release ownership before that fallback.
    base::test::ScopedRunLoopTimeout timeout(FROM_HERE, base::Seconds(5));
    ASSERT_TRUE(base::test::RunUntil(
        [&] { return dispatch_state->ownership().size() == 0u; }));
    EXPECT_FALSE(result.IsReady());
    ASSERT_TRUE(base::test::RunUntil([&] {
      return !terminal.pending_requests()->front().client.is_connected();
    }));
  }
  EXPECT_LT(base::TimeTicks::Now() - target_disconnected_at,
            base::Seconds(10));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       TargetLoaderDisconnectWatchdogFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  PublishProxyPolicy(/*publish_endpoint=*/true);
  auto* dispatch_state =
      AccessRequestDispatchState::GetOrCreate(browser()->GetProfile());
  ASSERT_NE(dispatch_state, nullptr);
  ASSERT_TRUE(base::test::RunUntil(
      [&] { return dispatch_state->ownership().size() == 0u; }));
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  network::TestURLLoaderFactory terminal(/*observe_loader_requests=*/true);
  PrivateRelayTestFactory relay(
      browser()->GetProfile(), web_contents()->GetPrimaryMainFrame(), *owner_,
      transport_, &terminal);
  scoped_refptr<network::SharedURLLoaderFactory> factory = relay.factory();

  const GURL timed_out_url = target_url().Resolve("/relay-watchdog");
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = timed_out_url;
  request->request_initiator = url::Origin::Create(worker_page_url());
  auto loader = network::SimpleURLLoader::Create(
      std::move(request), TRAFFIC_ANNOTATION_FOR_TESTS);
  base::test::TestFuture<std::optional<std::string>> result;
  loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
      factory.get(), result.GetCallback());
  terminal.WaitForRequest(timed_out_url);
  ASSERT_EQ(terminal.NumPending(), 1);
  ASSERT_EQ(dispatch_state->ownership().size(), 1u);
  terminal.pending_requests()->front().test_url_loader.reset();
  base::RunLoop().RunUntilIdle();
  ASSERT_FALSE(result.IsReady());
  ASSERT_EQ(dispatch_state->ownership().size(), 1u);

  // Exercise the production 30-second timer rather than invoking FailClosed
  // directly; the bound also fails if the timer is never armed.
  {
    base::test::ScopedRunLoopTimeout timeout(FROM_HERE, base::Seconds(45));
    ASSERT_TRUE(result.Wait());
  }
  EXPECT_EQ(result.Get(), std::nullopt);
  EXPECT_EQ(loader->NetError(), net::ERR_BLOCKED_BY_CLIENT);
  EXPECT_EQ(dispatch_state->ownership().size(), 0u);
  ASSERT_TRUE(base::test::RunUntil([&] {
    return !terminal.pending_requests()->front().client.is_connected();
  }));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);

  // The timed-out relay must not poison a later request in the same factory.
  terminal.pending_requests()->clear();
  const GURL healthy_url = target_url().Resolve("/relay-after-watchdog");
  auto healthy_request = std::make_unique<network::ResourceRequest>();
  healthy_request->url = healthy_url;
  healthy_request->request_initiator = url::Origin::Create(worker_page_url());
  auto healthy_loader = network::SimpleURLLoader::Create(
      std::move(healthy_request), TRAFFIC_ANNOTATION_FOR_TESTS);
  base::test::TestFuture<std::optional<std::string>> healthy_result;
  healthy_loader->DownloadToStringOfUnboundedSizeUntilCrashAndDie(
      factory.get(), healthy_result.GetCallback());
  terminal.WaitForRequest(healthy_url);
  ASSERT_EQ(terminal.NumPending(), 1);
  ASSERT_EQ(dispatch_state->ownership().size(), 1u);
  ASSERT_TRUE(terminal.SimulateResponseForPendingRequest(
      healthy_url.spec(), "relay-after-watchdog-ok"));
  ASSERT_TRUE(healthy_result.Wait());
  EXPECT_EQ(healthy_result.Get(),
            std::optional<std::string>("relay-after-watchdog-ok"));
  EXPECT_EQ(healthy_loader->NetError(), net::OK);
  EXPECT_EQ(dispatch_state->ownership().size(), 0u);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       PrefetchWithoutEndpointFailsClosed) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PreparePrefetchTest(&origin_before, &proxy_before);

  ASSERT_EQ(RunPrefetch(target_url().Resolve("/prefetch-endpoint-health")),
            "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);

  PublishProxyPolicy(/*publish_endpoint=*/false);
  origin_before = origin_requests_.load(std::memory_order_relaxed);
  proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  ASSERT_EQ(RunPrefetch(target_url().Resolve("/prefetch-no-endpoint")), "error");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       PrefetchUsesCurrentPolicyForNewUrls) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PreparePrefetchTest(&origin_before, &proxy_before);

  ASSERT_EQ(RunPrefetch(target_url().Resolve("/prefetch-before-policy")),
            "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);

  PublishProxyPolicy(/*publish_endpoint=*/true);
  origin_before = origin_requests_.load(std::memory_order_relaxed);
  proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_EQ(RunPrefetch(target_url().Resolve("/prefetch-after-policy")),
            "loaded");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/1u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       BrowserProcessPrefetchWithoutPolicyPreservesNativePath) {
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);

  const std::optional<std::string> body =
      FetchBrowserProcessPrefetch(target_url());
  ASSERT_TRUE(body.has_value());
  EXPECT_EQ(*body, "origin");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       BrowserProcessPrefetchUsesSelectedProxy) {
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  PublishProxyPolicy(/*publish_endpoint=*/true);

  const std::optional<std::string> body =
      FetchBrowserProcessPrefetch(target_url());
  ASSERT_TRUE(body.has_value());
  EXPECT_EQ(*body, "proxy");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/1u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       BrowserProcessPrefetchWithoutEndpointFailsClosed) {
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  PublishProxyPolicy(/*publish_endpoint=*/false);

  EXPECT_FALSE(FetchBrowserProcessPrefetch(target_url()).has_value());
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(
    AccessProxyingURLLoaderFactoryBrowserTest,
    BrowserProcessPrefetchRedirectUsesNextHostPolicy) {
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  PublishProxyPolicy(/*publish_endpoint=*/true, kTargetHost, kRejectedRedirectHost);

  EXPECT_EQ(FetchBrowserProcessPrefetch(unselected_redirect_url()), "origin");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/1u);

  EXPECT_FALSE(FetchBrowserProcessPrefetch(
                   target_url().Resolve("/redirect-rejected")).has_value());
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/2u);
}

IN_PROC_BROWSER_TEST_F(
    AccessProxyingURLLoaderFactoryBrowserTest,
    BrowserProcessPrefetchNonDefaultPartitionStaysNative) {
  Profile* profile = browser()->GetProfile();
  const content::StoragePartitionConfig config =
      content::StoragePartitionConfig::Create(
          profile, "aegis-prefetch-test", "non-default",
          /*in_memory=*/true);
  content::StoragePartition* partition =
      profile->GetStoragePartition(config, /*can_create=*/true);
  ASSERT_NE(partition, nullptr);
  ASSERT_NE(partition, profile->GetDefaultStoragePartition());

  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  PublishProxyPolicy(/*publish_endpoint=*/true);

  const std::optional<std::string> body =
      FetchBrowserProcessPrefetchOnPartition(partition, target_url());
  ASSERT_TRUE(body.has_value());
  EXPECT_EQ(*body, "origin");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       WorkerMainResourceWithoutPolicyPreservesNativePath) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);

  EXPECT_EQ(RunWorkerMainScript(worker_script_url()), "origin");
  EXPECT_TRUE(base::test::RunUntil([&] {
    return origin_requests_.load(std::memory_order_relaxed) ==
           origin_before + 1u;
  }));
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       WorkerMainResourceUsesSelectedProxy) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  PublishProxyPolicy(/*publish_endpoint=*/true);

  EXPECT_EQ(RunWorkerMainScript(worker_script_url()), "proxy");
  EXPECT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) == 1u;
  }));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), origin_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       WorkerMainResourceWithoutEndpointFailsClosed) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  PublishProxyPolicy(/*publish_endpoint=*/false);

  EXPECT_EQ(RunWorkerMainScript(worker_script_url()), "error");
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), 0u);
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), origin_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       WorkerSubresourceWithoutPolicyPreservesNativePath) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareWorkerSubresourceTest(&origin_before, &proxy_before);

  EXPECT_EQ(FetchWorkerSubresource(worker_subresource_url()),
            "origin-worker-subresource");
  EXPECT_TRUE(base::test::RunUntil([&] {
    return origin_requests_.load(std::memory_order_relaxed) ==
           origin_before + 1u;
  }));
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), proxy_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       WorkerSubresourceUsesSelectedProxy) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareWorkerSubresourceTest(&origin_before, &proxy_before);
  PublishProxyPolicy(/*publish_endpoint=*/true);

  EXPECT_EQ(FetchWorkerSubresource(worker_subresource_url()),
            "proxy-worker-subresource");
  EXPECT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) ==
           proxy_before + 1u;
  }));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), origin_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       WorkerSubresourceWithoutEndpointFailsClosed) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareWorkerSubresourceTest(&origin_before, &proxy_before);
  PublishProxyPolicy(/*publish_endpoint=*/false);

  EXPECT_EQ(FetchWorkerSubresource(worker_subresource_url()), "error");
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), proxy_before);
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), origin_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SharedWorkerSubresourceWithoutPolicyPreservesNativePath) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareSharedWorkerSubresourceTest(&origin_before, &proxy_before);

  EXPECT_EQ(FetchSharedWorkerSubresource(worker_subresource_url()),
            "origin-worker-subresource");
  EXPECT_TRUE(base::test::RunUntil([&] {
    return origin_requests_.load(std::memory_order_relaxed) ==
           origin_before + 1u;
  }));
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), proxy_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SharedWorkerSubresourceUsesSelectedProxy) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareSharedWorkerSubresourceTest(&origin_before, &proxy_before);
  PublishProxyPolicy(/*publish_endpoint=*/true);

  EXPECT_EQ(FetchSharedWorkerSubresource(worker_subresource_url()),
            "proxy-worker-subresource");
  EXPECT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) ==
           proxy_before + 1u;
  }));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), origin_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SharedWorkerSubresourceWithoutEndpointFailsClosed) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareSharedWorkerSubresourceTest(&origin_before, &proxy_before);
  PublishProxyPolicy(/*publish_endpoint=*/false);

  EXPECT_EQ(FetchSharedWorkerSubresource(worker_subresource_url()), "error");
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), proxy_before);
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), origin_before);
}

IN_PROC_BROWSER_TEST_F(
    AccessProxyingURLLoaderFactoryBrowserTest,
    ServiceWorkerProcessScriptWithoutPolicyPreservesNativePath) {
  ASSERT_TRUE(
      ui_test_utils::NavigateToURL(browser(), service_worker_page_url()));

  ASSERT_EQ(StartServiceWorkerHarness(), "ready");
  EXPECT_EQ(ServiceWorkerScriptSource(), "origin-service-worker-script");
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       ServiceWorkerProcessScriptUsesSelectedProxy) {
  ASSERT_TRUE(
      ui_test_utils::NavigateToURL(browser(), service_worker_page_url()));
  PublishProxyPolicy(/*publish_endpoint=*/true, "localhost");

  ASSERT_EQ(StartServiceWorkerHarness(), "ready");
  EXPECT_EQ(ServiceWorkerScriptSource(), "proxy-service-worker-script");
  EXPECT_GT(proxy_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(
    AccessProxyingURLLoaderFactoryBrowserTest,
    ServiceWorkerBrowserProcessScriptStaysNativeBeforeProcessScriptFailsClosed) {
  ASSERT_TRUE(
      ui_test_utils::NavigateToURL(browser(), service_worker_page_url()));
  const size_t origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  PublishProxyPolicy(/*publish_endpoint=*/false, "localhost");

  ASSERT_EQ(StartServiceWorkerHarness(), "error");
  // The browser-process main script uses kInvalidUniqueID and stays native.
  // The subsequent process-backed importScripts() request is what fails closed.
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed),
            origin_before + 1u);
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(
    AccessProxyingURLLoaderFactoryBrowserTest,
    ServiceWorkerSubresourceWithoutPolicyPreservesNativePath) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareServiceWorkerSubresourceTest(&origin_before, &proxy_before);

  EXPECT_EQ(FetchServiceWorkerSubresource(service_worker_subresource_url()),
            "resolved");
  EXPECT_TRUE(base::test::RunUntil([&] {
    return origin_requests_.load(std::memory_order_relaxed) ==
           origin_before + 1u;
  }));
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), proxy_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       ServiceWorkerSubresourceUsesSelectedProxy) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareServiceWorkerSubresourceTest(&origin_before, &proxy_before);
  PublishProxyPolicy(/*publish_endpoint=*/true, "localhost");

  EXPECT_EQ(FetchServiceWorkerSubresource(service_worker_subresource_url()),
            "resolved");
  EXPECT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) ==
           proxy_before + 1u;
  }));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), origin_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       ServiceWorkerSubresourceWithoutEndpointFailsClosed) {
  size_t origin_before = 0;
  size_t proxy_before = 0;
  PrepareServiceWorkerSubresourceTest(&origin_before, &proxy_before);
  PublishProxyPolicy(/*publish_endpoint=*/false, "localhost");

  EXPECT_EQ(FetchServiceWorkerSubresource(service_worker_subresource_url()),
            "error");
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), proxy_before);
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), origin_before);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       RuntimePolicyUpdateRoutesExistingFactoryThroughProxy) {
  PublishProxyPolicy(/*publish_endpoint=*/true);

  EXPECT_TRUE(FetchTarget());
  EXPECT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) == 1u;
  }));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       RejectPolicyBlocksCachedSubresourceDelivery) {
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), worker_page_url()));
  const GURL cached_url =
      target_origin_.GetURL(kTargetHost, "/cacheable-resource?block-after-hit");
  auto fetch_body = [&](const GURL& url) {
    return content::EvalJs(
               web_contents(),
               content::JsReplace(
                   "fetch($1, {cache: 'force-cache'})"
                   ".then(response => response.text())"
                   ".catch(() => 'blocked')",
                   url.spec()))
        .ExtractString();
  };

  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  ASSERT_EQ(fetch_body(cached_url), "origin-cache");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
  ASSERT_EQ(fetch_body(cached_url), "origin-cache");
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);

  PublishRejectPolicy();
  const size_t blocked_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t blocked_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  EXPECT_EQ(fetch_body(cached_url), "blocked");
  ExpectRoutingDelta(blocked_origin_before, blocked_proxy_before,
                     /*origin_delta=*/0u, /*proxy_delta=*/0u);

  // A fresh unmatched destination must still work, proving the observation
  // path is healthy after REJECT publication.
  const GURL healthy_url = target_origin_.GetURL(
      kUnselectedRedirectHost, "/cacheable-resource?unmatched-health");
  EXPECT_TRUE(Fetch(healthy_url));
  ExpectRoutingDelta(blocked_origin_before, blocked_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       ProxyPolicyWithoutSelectedEndpointFailsClosed) {
  PublishProxyPolicy(/*publish_endpoint=*/false);

  EXPECT_FALSE(FetchTarget());
  EXPECT_EQ(proxy_requests_.load(std::memory_order_relaxed), 0u);
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), 0u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SameHostRedirectReevaluatesThroughProxy) {
  PublishProxyPolicy(/*publish_endpoint=*/true);

  EXPECT_TRUE(Fetch(redirect_url()));
  ExpectRedirectFollowedThroughProxy();
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       MainNavigationRedirectReevaluatesThroughProxy) {
  PublishProxyPolicy(/*publish_endpoint=*/true);

  EXPECT_TRUE(ui_test_utils::NavigateToURL(browser(), redirect_url()));
  ExpectRedirectFollowedThroughProxy();
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       SubframeNavigationRedirectReevaluatesThroughProxy) {
  PublishProxyPolicy(/*publish_endpoint=*/true);

  NavigateNewIframe(redirect_url());
  ExpectRedirectFollowedThroughProxy();
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       RedirectUsesNextHostPolicy) {
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  PublishProxyPolicy(/*publish_endpoint=*/true, kTargetHost, kRejectedRedirectHost);

  EXPECT_TRUE(Fetch(unselected_redirect_url()));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/1u);

  EXPECT_FALSE(Fetch(target_url().Resolve("/redirect-rejected")));
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/2u);
}

IN_PROC_BROWSER_TEST_F(AccessProxyingURLLoaderFactoryBrowserTest,
                       BlockBarrierTerminatesInFlightProxyRequest) {
  PublishProxyPolicy(/*publish_endpoint=*/true);
  content::WebContents* selected_tab = web_contents();
  auto* survivor_frame = ui_test_utils::NavigateToURLWithDisposition(
      browser(), target_url(), WindowOpenDisposition::kNewBackgroundTab,
      ui_test_utils::BROWSER_TEST_WAIT_FOR_LOAD_STOP);
  ASSERT_TRUE(survivor_frame);
  ASSERT_EQ(web_contents(), selected_tab);
  ASSERT_NE(survivor_frame, selected_tab->GetPrimaryMainFrame());
  ASSERT_EQ(survivor_frame->GetBrowserContext(),
            selected_tab->GetBrowserContext());
  ASSERT_TRUE(content::ExecJs(survivor_frame, R"(
      window.survivorResult =
          fetch('/held-access-response').then(response => response.text());
      true;
  )"));
  held_proxy_response_->WaitForRequest();
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  StartPendingFetch(hanging_url());
  ASSERT_TRUE(base::test::RunUntil([&] {
    return proxy_requests_.load(std::memory_order_relaxed) == proxy_before + 1;
  }));
  EXPECT_EQ(PendingFetchState(), "pending");

  aegis_access::RequestCancellationSelector selector;
  BuildCancellationSelector(hanging_url(), &selector);
  auto* dispatch_state =
      AccessRequestDispatchState::GetOrCreate(browser()->GetProfile());
  ASSERT_NE(dispatch_state, nullptr);
  // Both documents now have a live request at the selected proxy.
  const size_t ownership_before = dispatch_state->ownership().size();
  ASSERT_GE(ownership_before, 2u);
  const AccessBlockAndCancelResult result =
      dispatch_state->InstallBlockBarrierAndCancelMatching(
          {"block-browser-0136", 1, std::move(selector)});
  EXPECT_EQ(result.barrier_status,
            aegis_access::RequestDispatchBarrierStatus::kOk);
  EXPECT_EQ(result.cancellation_status,
            aegis_access::RequestOwnershipStatus::kOk);
  EXPECT_EQ(result.matched_requests, 1u);
  EXPECT_EQ(result.terminated_requests, 1u);
  EXPECT_EQ(dispatch_state->ownership().size(), ownership_before - 1u);

  EXPECT_TRUE(base::test::RunUntil(
      [&] { return PendingFetchState() == "blocked"; }));
  held_proxy_response_->Send(net::HTTP_OK, "text/plain", "surviving-proxy-body");
  held_proxy_response_->Done();
  EXPECT_EQ("surviving-proxy-body",
            content::EvalJs(survivor_frame, "window.survivorResult"));
  EXPECT_EQ(origin_requests_.load(std::memory_order_relaxed), 0u);
}

class LoadingPredictorPrefetchCompletion final
    : public predictors::PrefetchManager::Delegate,
      public predictors::PrefetchManager::Observer {
 public:
  LoadingPredictorPrefetchCompletion(const GURL& navigation_url,
                                     const GURL& resource_url)
      : navigation_url_(navigation_url), resource_url_(resource_url) {}

  base::WeakPtr<predictors::PrefetchManager::Delegate> GetDelegateWeakPtr() {
    return weak_factory_.GetWeakPtr();
  }

  void PrefetchInitiated(const GURL& url, const GURL& prefetch_url) override {
    EXPECT_EQ(url, navigation_url_);
    EXPECT_EQ(prefetch_url, resource_url_);
    ++initiated_count_;
  }

  void PrefetchFinished(
      std::unique_ptr<predictors::PrefetchStats> stats) override {
    EXPECT_EQ(stats->url, navigation_url_);
    delegate_finished_ = true;
  }

  void OnPrefetchFinished(
      const GURL& url,
      const GURL& prefetch_url,
      const network::URLLoaderCompletionStatus& status) override {
    EXPECT_EQ(url, navigation_url_);
    EXPECT_EQ(prefetch_url, resource_url_);
    completion_error_ = status.error_code;
    ++completion_count_;
  }

  void OnAllPrefetchesFinished(const GURL& url) override {
    EXPECT_EQ(url, navigation_url_);
    all_done_.SetValue();
  }

  bool Wait() { return all_done_.Wait(); }
  size_t initiated_count() const { return initiated_count_; }
  size_t completion_count() const { return completion_count_; }
  bool delegate_finished() const { return delegate_finished_; }
  std::optional<int> completion_error() const { return completion_error_; }

 private:
  const GURL navigation_url_;
  const GURL resource_url_;
  size_t initiated_count_ = 0;
  size_t completion_count_ = 0;
  bool delegate_finished_ = false;
  std::optional<int> completion_error_;
  base::test::TestFuture<void> all_done_;
  base::WeakPtrFactory<LoadingPredictorPrefetchCompletion> weak_factory_{this};
};

class AccessLoadingPredictorPrefetchBrowserTest
    : public AccessProxyingURLLoaderFactoryBrowserTest {
 public:
  AccessLoadingPredictorPrefetchBrowserTest() {
    features_.InitWithFeatures(
        {features::kLoadingPredictorPrefetch,
         features::kPrefetchManagerUseNetworkContextPrefetch},
        {});
  }

  void SetUpCommandLine(base::CommandLine* command_line) override {
    AccessProxyingURLLoaderFactoryBrowserTest::SetUpCommandLine(command_line);
    command_line->AppendSwitch(
        switches::kLoadingPredictorAllowLocalRequestForTesting);
  }

 protected:
  std::optional<int> StartPrefetchAndWait(const GURL& resource_url) {
    const GURL navigation_url = web_contents()->GetLastCommittedURL();
    LoadingPredictorPrefetchCompletion completion(navigation_url, resource_url);
    predictors::PrefetchManager manager(completion.GetDelegateWeakPtr(),
                                        browser()->GetProfile());
    manager.set_observer_for_testing(&completion);
    manager.Start(navigation_url,
                  {predictors::PrefetchRequest(
                      resource_url, network::mojom::RequestDestination::kScript)});
    if (!completion.Wait()) {
      ADD_FAILURE() << "PrefetchManager did not finish its production request";
      return std::nullopt;
    }
    EXPECT_EQ(completion.initiated_count(), 1u);
    EXPECT_EQ(completion.completion_count(), 1u);
    EXPECT_TRUE(completion.delegate_finished());
    return completion.completion_error();
  }

 private:
  base::test::ScopedFeatureList features_;
};

IN_PROC_BROWSER_TEST_F(AccessLoadingPredictorPrefetchBrowserTest,
                       WithoutPolicyPreservesNativePath) {
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  const std::optional<int> completion_error = StartPrefetchAndWait(target_url());
  ASSERT_TRUE(completion_error.has_value());
  EXPECT_EQ(*completion_error, net::OK);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/1u,
                     /*proxy_delta=*/0u);
}

IN_PROC_BROWSER_TEST_F(AccessLoadingPredictorPrefetchBrowserTest,
                       UsesSelectedProxy) {
  PublishProxyPolicy(/*publish_endpoint=*/true);
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  const std::optional<int> completion_error = StartPrefetchAndWait(target_url());
  ASSERT_TRUE(completion_error.has_value());
  EXPECT_EQ(*completion_error, net::OK);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/1u);
}

IN_PROC_BROWSER_TEST_F(AccessLoadingPredictorPrefetchBrowserTest,
                       FreshFactoryPreservesBrowserProcessInterceptor) {
  PublishProxyPolicy(/*publish_endpoint=*/true);
  const GURL resource = target_url().Resolve("/intercepted-prefetch");
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);
  std::atomic<int> observations{0};
  content::URLLoaderInterceptor interceptor(base::BindLambdaForTesting(
      [&](content::URLLoaderInterceptor::RequestParams* params) {
        if (params->url_request.url == resource &&
            params->process_id == network::mojom::kBrowserProcessId) {
          ++observations;
        }
        return false;  // Continue through the installed private terminal.
      }));
  ASSERT_EQ(StartPrefetchAndWait(resource), net::OK);
  EXPECT_EQ(observations.load(), 1);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/1u);
}

IN_PROC_BROWSER_TEST_F(AccessLoadingPredictorPrefetchBrowserTest,
                       WithoutEndpointFailsClosed) {
  // Prove this fixture can observe a completed origin request before checking
  // that a selected host with no endpoint sends nothing to either server.
  const size_t healthy_origin_before =
      origin_requests_.load(std::memory_order_relaxed);
  const size_t healthy_proxy_before =
      proxy_requests_.load(std::memory_order_relaxed);
  const std::optional<int> healthy_error = StartPrefetchAndWait(
      target_url().Resolve("/loading-predictor-health"));
  ASSERT_TRUE(healthy_error.has_value());
  ASSERT_EQ(*healthy_error, net::OK);
  ExpectRoutingDelta(healthy_origin_before, healthy_proxy_before,
                     /*origin_delta=*/1u, /*proxy_delta=*/0u);

  PublishProxyPolicy(/*publish_endpoint=*/false);
  const size_t origin_before = origin_requests_.load(std::memory_order_relaxed);
  const size_t proxy_before = proxy_requests_.load(std::memory_order_relaxed);

  const std::optional<int> completion_error = StartPrefetchAndWait(
      target_url().Resolve("/loading-predictor-blocked"));
  ASSERT_TRUE(completion_error.has_value());
  EXPECT_NE(*completion_error, net::OK);
  ExpectRoutingDelta(origin_before, proxy_before, /*origin_delta=*/0u,
                     /*proxy_delta=*/0u);
}

}  // namespace
}  // namespace aegis::access
