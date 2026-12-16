// Copyright 2026 GCSA

#ifndef CHROME_BROWSER_AEGIS_ACCESS_ACCESS_PROXYING_URL_LOADER_FACTORY_H_
#define CHROME_BROWSER_AEGIS_ACCESS_ACCESS_PROXYING_URL_LOADER_FACTORY_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <set>
#include <string>

#include "base/containers/unique_ptr_adapters.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/access/access_browser_request_adapter.h"
#include "components/aegis_access/request_policy_context.h"
#include "content/public/browser/frame_tree_node_id.h"
#include "content/public/browser/weak_document_ptr.h"
#include "mojo/public/cpp/bindings/receiver_set.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "services/network/public/cpp/url_loader_factory_builder.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"
#include "services/network/public/mojom/aegis_access_route.mojom.h"

class GURL;
class Profile;

namespace net { class NetworkAnonymizationKey; class SchemefulSite; }

namespace content {
class BrowserContext;
class RenderFrameHost;
class StoragePartition;
class WebContents;
}

namespace aegis::access {

class AccessPublishedRequestRuntime;
class AccessPrivateContextClient;
class AccessProxyingURLTrackedRequest;

// UI-thread browser-process URLLoaderFactory wrapper for real Access request
// dispatch. It covers primary-page document subresources, primary-page
// main-frame/subframe navigation, Worker main-script factories, frame-owned
// Worker subresource factories, frame-less Worker subresource factories,
// process-backed ServiceWorker subresource plus main/imported-script factories,
// frame-backed renderer prefetch factories, and LoadingPredictor browser-process
// prefetch bound to the Profile default StoragePartition. Browser-owned
// Profile-only process/partition attribution and redirect follow re-evaluation
// remain bound to one stable logical request identity. Search/browser-process
// prefetch outside LoadingPredictor, explicit ServiceWorker update-check,
// preconnect,
// WebSocket, BFCache, and prerender remain later slices.
// Each request is re-evaluated from its browser-owned attribution source and the
// latest published Access state
// before it may reach the target Network Service factory.
//
// DIRECT/absent policy is forwarded unchanged. A PROXY decision is forwarded
// only after exact-host endpoint validation and the synchronous dispatch gate.
// Navigation uses a browser-owned pending-navigation token and derives the
// destination top-level site from the request URL rather than borrowing the
// previously committed document identity.
class AccessProxyingURLLoaderFactory : public network::mojom::URLLoaderFactory {
 public:
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  static bool HandleNavigationPreconnect(
      content::RenderFrameHost* frame, content::RenderFrameHost* parent,
      const GURL& target, const net::NetworkAnonymizationKey& key);
  static network::mojom::AegisAccessWebSocketGrantPtr GrantRequiredDocumentConnection(
      content::RenderFrameHost* frame, const GURL& target);
  static bool MustBlockUnproxiedTransport(content::BrowserContext* context,
                                         content::RenderFrameHost* frame,
                                         const GURL& owner_url,
                                         const net::SchemefulSite* worker_site);
#endif
  using DisconnectCallback =
      base::OnceCallback<void(AccessProxyingURLLoaderFactory*)>;

  AccessProxyingURLLoaderFactory(
      Profile* profile,
      content::FrameTreeNodeId frame_tree_node_id,
      std::optional<int64_t> navigation_id,
      std::optional<int> profile_only_render_process_id,
      content::StoragePartition* profile_only_storage_partition,
      aegis_access::OwnershipKey factory_owner,
      std::optional<aegis_access::BrowserOwnedRequestMetadata> factory_metadata,
      mojo::PendingReceiver<network::mojom::URLLoaderFactory> loader_receiver,
      mojo::PendingRemote<network::mojom::URLLoaderFactory> target_factory,
      std::optional<content::WeakDocumentPtr> document,
      DisconnectCallback on_disconnect,
      mojo::PendingRemote<network::mojom::AegisAccessURLLoaderFactory> private_target = {},
      std::shared_ptr<AccessPrivateContextClient> private_context = nullptr,
      GURL background_source = {});
  AccessProxyingURLLoaderFactory(const AccessProxyingURLLoaderFactory&) =
      delete;
  AccessProxyingURLLoaderFactory& operator=(
      const AccessProxyingURLLoaderFactory&) = delete;
  ~AccessProxyingURLLoaderFactory() override;

  static void MaybeProxyDocumentSubresource(
      Profile* profile,
      content::RenderFrameHost* frame,
      std::optional<int64_t> navigation_id,
      network::URLLoaderFactoryBuilder& factory_builder);
  static void MaybeProxyWorkerMainResource(
      Profile* profile,
      content::RenderFrameHost* frame,
      network::URLLoaderFactoryBuilder& factory_builder);
  static void MaybeProxyWorkerSubResource(
      Profile* profile,
      content::RenderFrameHost* frame,
      int render_process_id,
      network::URLLoaderFactoryBuilder& factory_builder);
  static void MaybeProxyServiceWorkerSubResource(
      Profile* profile,
      int render_process_id,
      network::URLLoaderFactoryBuilder& factory_builder);
  static void MaybeProxyServiceWorkerScript(
      Profile* profile,
      int render_process_id,
      network::URLLoaderFactoryBuilder& factory_builder);
  static void MaybeProxyPrefetch(
      Profile* profile,
      content::RenderFrameHost* frame,
      network::URLLoaderFactoryBuilder& factory_builder);
  static void MaybeProxyBrowserProcessPrefetch(
      Profile* profile,
      content::StoragePartition* partition,
      network::URLLoaderFactoryBuilder& factory_builder);
  static bool CanOfferProxyRetry(content::WebContents* contents);
  static void MaybeProxyNavigation(
      Profile* profile,
      content::RenderFrameHost* frame,
      int64_t navigation_id,
      network::URLLoaderFactoryBuilder& factory_builder);

#if BUILDFLAG(IS_MAC)
  // Installs the private terminal for factory setup tests with a fake context.
  static void BindPrivateFactoryForTesting(
      Profile* profile,
      const aegis_access::OwnershipKey& owner,
      network::URLLoaderFactoryBuilder& factory_builder);
#endif

  // network::mojom::URLLoaderFactory:
  void CreateLoaderAndStart(
      mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation)
      override;
  void Clone(mojo::PendingReceiver<network::mojom::URLLoaderFactory>
                 loader_receiver) override;

 private:
  friend class AccessProxyingURLTrackedRequest;

  enum class RequestDisposition {
    kPreserveNative,
    kDispatchControlled,
    kBlock,
  };
  struct PendingStart;

  void OnRequestPolicyReady(
      base::WeakPtr<PendingStart> pending,
      aegis_access::GenerationTuple expected, bool accepted);
  GURL RequiredSourceForRequest(const GURL& target);
  std::optional<std::string> SelectedLocalCoreGroup(const GURL& target);
  void OnRequestCoreReady(
      base::WeakPtr<PendingStart> pending,
      uint64_t expected_policy_generation, std::string expected_group, bool ready);
  void PublishRequestPolicy(base::WeakPtr<PendingStart> pending);
  void FinishPendingStart(PendingStart* pending);
  void PrepareRedirectPolicy(
      const GURL& redirect_url, aegis_access::GenerationTuple expected,
      base::OnceCallback<void(bool)> completion);
  void OnRedirectCoreReady(
      GURL redirect_url, aegis_access::GenerationTuple expected,
      std::string expected_group, base::OnceCallback<void(bool)> completion,
      bool ready);
  void OnRedirectPolicyReady(
      GURL redirect_url, aegis_access::GenerationTuple expected,
      std::string expected_group, base::OnceCallback<void(bool)> completion,
      bool accepted);
  void StartEvaluatedRequest(
      mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver,
      int32_t request_id, uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation);

  RequestDisposition EvaluateRequest(
      const network::ResourceRequest& request,
      int* net_error,
      aegis_access::RequestOwnershipRecord* ownership_record);
  RequestDisposition EvaluateRedirect(
      const GURL& redirect_url,
      const std::string& stable_request_id,
      int* net_error,
      aegis_access::RequestOwnershipRecord* ownership_record);
  AccessBrowserRequestMetadataResult CaptureCurrentMetadata();
  RequestDisposition EvaluateUrl(
      const GURL& request_url,
      const std::optional<std::string>& stable_request_id,
      int* net_error,
      aegis_access::RequestOwnershipRecord* ownership_record);
  RequestDisposition EvaluatePreparedMetadata(
      const GURL& request_url,
      AccessPublishedRequestRuntime* runtime,
      aegis_access::BrowserOwnedRequestMetadata metadata,
      int* net_error,
      aegis_access::RequestOwnershipRecord* ownership_record);
  void ForwardNative(
      mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation);
  static void BlockRequest(
      mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      int net_error);
  std::string StartTargetRequest(
      mojo::PendingReceiver<network::mojom::URLLoader> loader_receiver,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation,
      const aegis_access::RequestOwnershipRecord& ownership,
      mojo::PendingReceiver<network::mojom::AegisAccessURLLoaderControl> control);
#if BUILDFLAG(IS_MAC)
  void OnPreparedListenerAuthFault(
      const aegis_access::RequestOwnershipRecord& ownership,
      const std::string& registration_id);
#endif
  network::mojom::AegisAccessRequestEnvelopePtr BuildEnvelope(
      const aegis_access::RequestOwnershipRecord& ownership,
      const GURL& target, const std::string& method, uint32_t hop);
  void RemoveRequest(AccessProxyingURLTrackedRequest* request);
  void OnTargetFactoryError();
  void OnProxyBindingError();
  void MaybeDestroySelf();

  const raw_ptr<Profile> profile_;
  const content::FrameTreeNodeId frame_tree_node_id_;
  const std::optional<int64_t> navigation_id_;
  const std::optional<int> profile_only_render_process_id_;
  const raw_ptr<content::StoragePartition> profile_only_storage_partition_;
  const aegis_access::OwnershipKey factory_owner_;
  const std::optional<aegis_access::BrowserOwnedRequestMetadata>
      factory_metadata_;
  const GURL background_source_;
  const std::optional<content::WeakDocumentPtr> document_;
  // Factory admission may close while existing private request/control pipes
  // remain live. Their redirect policy must keep the original routing mode.
  const bool is_private_factory_;

  mojo::ReceiverSet<network::mojom::URLLoaderFactory> proxy_receivers_;
  std::set<std::unique_ptr<AccessProxyingURLTrackedRequest>,
           base::UniquePtrComparator>
      requests_;
  mojo::Remote<network::mojom::URLLoaderFactory> target_factory_;
  mojo::Remote<network::mojom::AegisAccessURLLoaderFactory> private_target_factory_;
  std::shared_ptr<AccessPrivateContextClient> private_context_;
  DisconnectCallback on_disconnect_;
  std::set<std::unique_ptr<PendingStart>, base::UniquePtrComparator>
      pending_starts_;
  base::WeakPtrFactory<AccessProxyingURLLoaderFactory> weak_factory_{this};
};

}  // namespace aegis::access

#endif  // CHROME_BROWSER_AEGIS_ACCESS_ACCESS_PROXYING_URL_LOADER_FACTORY_H_
