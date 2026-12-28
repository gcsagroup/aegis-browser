// Copyright 2018 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/profiles/renderer_updater.h"

#include <cstddef>
#include <optional>
#include <utility>
#include <vector>

#include "base/atomic_sequence_num.h"
#include "base/base64.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/rand_util.h"
#include "build/chromeos_buildflags.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/content_settings/content_settings_manager_delegate.h"
#include "chrome/browser/content_settings/host_content_settings_map_factory.h"
#include "chrome/browser/global_features.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/aegis/cname_uncloak.h"
#include "chrome/common/aegis/features.h"
#include "chrome/common/aegis/filter_list.h"
#include "chrome/common/aegis/filter_list_matcher.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/common/aegis/pref_names.h"
#include "chrome/common/pref_names.h"
#include "chrome/common/renderer_configuration.mojom.h"
#include "chrome/common/request_header_integrity/buildflags.h"
#include "components/content_settings/common/content_settings_manager.mojom.h"
#include "components/content_settings/core/browser/content_settings_utils.h"
#include "components/content_settings/core/common/content_settings.h"
#include "components/content_settings/core/common/content_settings_utils.h"
#include "components/policy/core/common/policy_pref_names.h"
#include "components/prefs/pref_service.h"
#include "components/signin/public/base/signin_buildflags.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/render_process_host.h"
#include "content/public/common/content_features.h"
#include "extensions/buildflags/buildflags.h"
#include "ipc/ipc_channel_proxy.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "services/network/public/cpp/features.h"

#if BUILDFLAG(IS_CHROMEOS)
#include "chrome/browser/ash/login/signin/merge_session_throttling_utils.h"
#include "chrome/browser/ash/login/signin/oauth2_login_manager_factory.h"
#include "chromeos/ash/components/browser_context_helper/browser_context_types.h"
#endif

#if BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)
#include "chrome/browser/signin/bound_session_credentials/bound_session_cookie_refresh_service.h"
#include "chrome/browser/signin/bound_session_credentials/bound_session_cookie_refresh_service_factory.h"
#endif  // BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)

#if BUILDFLAG(ENABLE_REQUEST_HEADER_INTEGRITY) && !BUILDFLAG(IS_ANDROID)
#include "chrome/browser/request_header_integrity/platform_runtime_host.h"  // nogncheck
#include "net/http/http_request_headers.h"
#endif

namespace {

constexpr size_t kAegisFarblingSecretSize = 32;
base::AtomicSequenceNumber g_aegis_cname_cache_partition_sequence;

bool IsAegisRendererProfileSupported(const Profile* profile) {
  if (!profile || profile->IsGuestSession() || profile->IsSystemProfile()) {
    return false;
  }
#if BUILDFLAG(IS_CHROMEOS)
  if (!ash::IsUserBrowserContext(profile)) {
    return false;
  }
#endif
  return profile->IsRegularProfile() ||
         (profile->IsIncognitoProfile() && profile->IsPrimaryOTRProfile());
}

aegis::CnameCachePartitionId CreateAegisCnameCachePartitionId() {
  // AtomicSequenceNumber is zero-based. Zero is reserved as invalid so that
  // renderer configuration defaults cannot access a cache partition.
  return aegis::CnameCachePartitionId(
      static_cast<uint64_t>(g_aegis_cname_cache_partition_sequence.GetNext()) +
      1);
}

std::string SerializeSiteRules(const base::DictValue& rules) {
  std::string serialized;
  for (const auto [key, value] : rules) {
    if (!value.is_string()) {
      continue;
    }
    const std::string& text = value.GetString();
    if (key.find('\t') != std::string::npos || key.find('\n') != std::string::npos ||
        text.find('\t') != std::string::npos || text.find('\n') != std::string::npos) {
      continue;
    }
    serialized.append(key);
    serialized.push_back('\t');
    serialized.append(text);
    serialized.push_back('\n');
  }
  return serialized;
}

std::string SerializeSiteGeolocationPins(const base::DictValue& rules) {
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  // 渲染进程只需要知道该站是否设置了地图点，以避免复用设备坐标缓存。
  // 实际经纬度留在浏览器进程，等网站获准后才发送给发起请求的文档。
  base::DictValue presence;
  for (const auto [host, value] : rules) {
    if (value.is_string()) {
      presence.Set(host, "set");
    }
  }
  return SerializeSiteRules(presence);
#else
  return SerializeSiteRules(rules);
#endif
}

std::vector<uint8_t> LoadOrCreateAegisFarblingSecret(Profile* profile) {
  if (profile->IsOffTheRecord() || profile->IsGuestSession()) {
    return base::RandBytesAsVector(kAegisFarblingSecretSize);
  }

  PrefService* prefs = profile->GetPrefs();
  const std::optional<std::vector<uint8_t>> decoded = base::Base64Decode(
      prefs->GetString(aegis::prefs::kFingerprintFarblingSecret));
  if (decoded && decoded->size() == kAegisFarblingSecretSize) {
    return *decoded;
  }

  std::vector<uint8_t> secret =
      base::RandBytesAsVector(kAegisFarblingSecretSize);
  prefs->SetString(aegis::prefs::kFingerprintFarblingSecret,
                   base::Base64Encode(secret));
  return secret;
}

}  // namespace

RendererUpdater::RendererUpdater(Profile* profile)
    : profile_(profile),
      is_off_the_record_(profile_->IsOffTheRecord()),
      original_profile_(profile->GetOriginalProfile()),
      aegis_profile_supported_(IsAegisRendererProfileSupported(profile_)),
      aegis_cname_cache_partition_id_(
          aegis_profile_supported_ ? CreateAegisCnameCachePartitionId()
                                   : aegis::kInvalidCnameCachePartitionId),
      aegis_farbling_secret_(aegis_profile_supported_
                                 ? LoadOrCreateAegisFarblingSecret(profile)
                                 : std::vector<uint8_t>())
#if BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)
      ,
      bound_session_cookie_refresh_service_(
          BoundSessionCookieRefreshServiceFactory::GetForProfile(profile))
#endif
{
#if BUILDFLAG(IS_CHROMEOS)
  oauth2_login_manager_ =
      ash::OAuth2LoginManagerFactory::GetForProfile(original_profile_);
  oauth2_login_manager_->AddObserver(this);
  merge_session_running_ =
      ash::merge_session_throttling_utils::ShouldDelayRequestForProfile(
          original_profile_);
#endif

#if BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)
  if (bound_session_cookie_refresh_service_) {
    // `base::Unretained` is safe as `this` deregister itself on destruction.
    bound_session_cookie_refresh_service_
        ->SetRendererBoundSessionThrottlerParamsUpdaterDelegate(
            base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                                base::Unretained(this)));
  }
#endif

  PrefService* pref_service = profile_->GetPrefs();
  force_google_safesearch_.Init(policy::policy_prefs::kForceGoogleSafeSearch,
                                pref_service);
  force_youtube_restrict_.Init(policy::policy_prefs::kForceYouTubeRestrict,
                               pref_service);
  allowed_domains_for_apps_.Init(prefs::kAllowedDomainsForApps, pref_service);
  aegis_tracker_blocking_.Init(aegis::prefs::kTrackerBlockingEnabled,
                               pref_service);
  aegis_fingerprint_guard_.Init(aegis::prefs::kFingerprintGuardEnabled,
                                pref_service);
  aegis_cname_uncloak_.Init(aegis::prefs::kCnameUncloakEnabled, pref_service);
  aegis_link_sanitize_.Init(aegis::prefs::kLinkSanitizeEnabled, pref_service);
  aegis_paused_sites_.Init(aegis::prefs::kPausedSites, pref_service);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
  aegis_fingerprint_disabled_hosts_.Init(
      aegis::prefs::FingerprintDisabledHostsPref(is_off_the_record_), pref_service);
#endif

  pref_change_registrar_.Init(pref_service);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
  pref_change_registrar_.Add(
      aegis::prefs::FingerprintDisabledHostsPref(is_off_the_record_),
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  for (const char* pref : {aegis::prefs::kSiteContentLanguages,
                           aegis::prefs::kSiteTimeZones,
                           aegis::prefs::kFingerprintSampleModes,
                           aegis::prefs::kSiteGeolocationPins,
                           aegis::prefs::kSiteUserAgents}) {
    pref_change_registrar_.Add(
        pref, base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                                  base::Unretained(this)));
  }
#endif
  pref_change_registrar_.Add(
      policy::policy_prefs::kForceGoogleSafeSearch,
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  pref_change_registrar_.Add(
      policy::policy_prefs::kForceYouTubeRestrict,
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  pref_change_registrar_.Add(
      prefs::kAllowedDomainsForApps,
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  pref_change_registrar_.Add(
      aegis::prefs::kTrackerBlockingEnabled,
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  pref_change_registrar_.Add(
      aegis::prefs::kFingerprintGuardEnabled,
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  pref_change_registrar_.Add(
      aegis::prefs::kCnameUncloakEnabled,
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  pref_change_registrar_.Add(
      aegis::prefs::kLinkSanitizeEnabled,
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  pref_change_registrar_.Add(
      aegis::prefs::kPausedSites,
      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                          base::Unretained(this)));
  pref_change_registrar_.Add(
      aegis::prefs::kFilterListGeneration,
      base::BindRepeating(&RendererUpdater::PushAegisFilterList,
                          base::Unretained(this)));

#if BUILDFLAG(ENABLE_REQUEST_HEADER_INTEGRITY) && !BUILDFLAG(IS_ANDROID)
  if (auto* platform_runtime_host =
          g_browser_process->GetFeatures()->platform_runtime_host()) {
    platform_runtime_subscription_ =
        platform_runtime_host->RegisterHeadersChangedCallback(
            base::BindRepeating(&RendererUpdater::UpdateAllRenderers,
                                base::Unretained(this)));
  }
#endif
}

RendererUpdater::~RendererUpdater() {
#if BUILDFLAG(IS_CHROMEOS)
  CHECK(!oauth2_login_manager_, base::NotFatalUntil::M162);
#endif
#if BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)
  if (bound_session_cookie_refresh_service_) {
    bound_session_cookie_refresh_service_
        ->SetRendererBoundSessionThrottlerParamsUpdaterDelegate(
            base::RepeatingClosure());
  }
#endif
}

void RendererUpdater::Shutdown() {
  pref_change_registrar_.RemoveAll();
  aegis::CnameUncloakCache::GetInstance()->ClearPartition(
      aegis_cname_cache_partition_id_);
#if BUILDFLAG(IS_CHROMEOS)
  oauth2_login_manager_->RemoveObserver(this);
  oauth2_login_manager_ = nullptr;
#endif
}

void RendererUpdater::InitializeRenderer(
    content::RenderProcessHost* render_process_host) {
  CHECK_EQ(
      profile_,
      Profile::FromBrowserContext(render_process_host->GetBrowserContext()),
      base::NotFatalUntil::M162);
  auto renderer_configuration = GetRendererConfiguration(render_process_host);

  mojo::PendingReceiver<chrome::mojom::ChromeOSListener>
      chromeos_listener_receiver;
#if BUILDFLAG(IS_CHROMEOS)
  if (merge_session_running_) {
    mojo::Remote<chrome::mojom::ChromeOSListener> chromeos_listener;
    chromeos_listener_receiver = chromeos_listener.BindNewPipeAndPassReceiver();
    chromeos_listeners_.push_back(std::move(chromeos_listener));
  }
#endif  // BUILDFLAG(IS_CHROMEOS)
  mojo::PendingRemote<content_settings::mojom::ContentSettingsManager>
      content_settings_manager;
  content_settings::ContentSettingsManagerImpl::Create(
      render_process_host,
      content_settings_manager.InitWithNewPipeAndPassReceiver(),
      std::make_unique<ContentSettingsManagerDelegate>());
  mojo::PendingRemote<chrome::mojom::BoundSessionRequestThrottledHandler>
      bound_session_request_throttled_handler;
#if BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)
  if (bound_session_cookie_refresh_service_) {
    bound_session_cookie_refresh_service_
        ->AddBoundSessionRequestThrottledHandlerReceiver(
            bound_session_request_throttled_handler
                .InitWithNewPipeAndPassReceiver());
  }
#endif
  renderer_configuration->SetInitialConfiguration(
      is_off_the_record_, std::move(chromeos_listener_receiver),
      std::move(content_settings_manager),
      std::move(bound_session_request_throttled_handler));

  renderer_configuration->SetConfiguration(CreateRendererDynamicParams());
  PushAegisFilterListTo(renderer_configuration);
}

void RendererUpdater::SetAegisHost(
    content::RenderProcessHost* render_process_host,
    mojo::PendingRemote<chrome::mojom::AegisHost> host) {
  auto renderer_configuration = GetRendererConfiguration(render_process_host);
  if (!renderer_configuration) {
    return;
  }
  renderer_configuration->SetAegisHost(std::move(host));
}

RendererUpdater::RendererConfigurations
RendererUpdater::GetRendererConfigurations() {
  RendererConfigurations rc;
  for (content::RenderProcessHost::iterator it(
           content::RenderProcessHost::AllHostsIterator());
       !it.IsAtEnd(); it.Advance()) {
    content::RenderProcessHost* render_process_host = it.GetCurrentValue();
    Profile* renderer_profile =
        Profile::FromBrowserContext(render_process_host->GetBrowserContext());
    if (renderer_profile == profile_) {
      auto renderer_configuration =
          GetRendererConfiguration(render_process_host);
      if (renderer_configuration) {
        rc.push_back(std::make_pair(render_process_host,
                                    std::move(renderer_configuration)));
      }
    }
  }
  return rc;
}

mojo::AssociatedRemote<chrome::mojom::RendererConfiguration>
RendererUpdater::GetRendererConfiguration(
    content::RenderProcessHost* render_process_host) {
  IPC::ChannelProxy* channel = render_process_host->GetChannel();
  if (!channel) {
    return mojo::AssociatedRemote<chrome::mojom::RendererConfiguration>();
  }

  mojo::AssociatedRemote<chrome::mojom::RendererConfiguration>
      renderer_configuration;
  channel->GetRemoteAssociatedInterface(&renderer_configuration);
  return renderer_configuration;
}

#if BUILDFLAG(IS_CHROMEOS)
void RendererUpdater::OnSessionRestoreStateChanged(
    Profile* user_profile,
    ash::OAuth2LoginManager::SessionRestoreState state) {
  merge_session_running_ =
      ash::merge_session_throttling_utils::ShouldDelayRequestForProfile(
          original_profile_);
  if (merge_session_running_) {
    return;
  }

  for (auto& chromeos_listener : chromeos_listeners_) {
    chromeos_listener->MergeSessionComplete();
  }
  chromeos_listeners_.clear();
}
#endif

#if BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)
std::vector<chrome::mojom::BoundSessionThrottlerParamsPtr>
RendererUpdater::GetBoundSessionThrottlerParams() const {
  if (bound_session_cookie_refresh_service_) {
    return bound_session_cookie_refresh_service_
        ->GetBoundSessionThrottlerParams();
  }
  return {};
}
#endif  // BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)

void RendererUpdater::UpdateAllRenderers() {
  chrome::mojom::DynamicParamsPtr dynamic_params =
      CreateRendererDynamicParams();
  auto renderer_configurations = GetRendererConfigurations();
  for (auto& renderer_configuration : renderer_configurations) {
    content::RenderProcessHost* render_process_host =
        renderer_configuration.first;
    if (!render_process_host->IsInitializedAndNotDead()) {
      continue;
    }
    renderer_configuration.second->SetConfiguration(dynamic_params.Clone());
  }
}

void RendererUpdater::PushAegisFilterList() {
  if (!aegis_profile_supported_) {
    return;
  }
  auto renderer_configurations = GetRendererConfigurations();
  for (auto& renderer_configuration : renderer_configurations) {
    content::RenderProcessHost* render_process_host =
        renderer_configuration.first;
    if (!render_process_host->IsInitializedAndNotDead()) {
      continue;
    }
    PushAegisFilterListTo(renderer_configuration.second);
  }
}

void RendererUpdater::PushAegisFilterListTo(
    mojo::AssociatedRemote<chrome::mojom::RendererConfiguration>& remote) {
  if (!aegis_profile_supported_ || !remote) {
    return;
  }
  const aegis::CompiledFilterList list =
      aegis::FilterListMatcher::GetInstance()->CurrentList();
  remote->SetAegisFilterList(aegis::JoinNewline(list.hosts),
                             aegis::JoinNewline(list.path_rules),
                             aegis::JoinNewline(list.exceptions));
}

chrome::mojom::DynamicParamsPtr
RendererUpdater::CreateRendererDynamicParamsForTesting() const {
  return CreateRendererDynamicParams();
}

chrome::mojom::DynamicParamsPtr RendererUpdater::CreateRendererDynamicParams()
    const {
  return chrome::mojom::DynamicParams::New(
#if BUILDFLAG(ENABLE_BOUND_SESSION_CREDENTIALS)
      GetBoundSessionThrottlerParams(),
#endif
      force_google_safesearch_.GetValue(), force_youtube_restrict_.GetValue(),
      allowed_domains_for_apps_.GetValue(), aegis_profile_supported_,
      aegis_cname_cache_partition_id_.value(),
      aegis_tracker_blocking_.GetValue(),
      aegis_profile_supported_ &&
          aegis::features::IsFingerprintGuardGloballyEnabled(
              aegis_fingerprint_guard_.GetValue()),
      aegis_cname_uncloak_.GetValue(), aegis_link_sanitize_.GetValue(),
      aegis_paused_sites_.GetValue(),
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN) || BUILDFLAG(IS_ANDROID)
      aegis_profile_supported_ ? aegis_fingerprint_disabled_hosts_.GetValue()
                               : std::vector<std::string>(),
      SerializeSiteRules(profile_->GetPrefs()->GetDict(
          aegis::prefs::kSiteContentLanguages)),
      SerializeSiteRules(profile_->GetPrefs()->GetDict(aegis::prefs::kSiteTimeZones)),
      SerializeSiteRules(profile_->GetPrefs()->GetDict(
          aegis::prefs::kFingerprintSampleModes)),
      SerializeSiteGeolocationPins(profile_->GetPrefs()->GetDict(
          aegis::prefs::kSiteGeolocationPins)),
      SerializeSiteRules(profile_->GetPrefs()->GetDict(
          aegis::prefs::kSiteUserAgents)),
      aegis::AegisService::FingerprintLaunchNonce(),
#else
      std::vector<std::string>(),
      std::string(),
      std::string(),
      std::string(),
      std::string(),
      std::string(),
      uint64_t{0},
#endif
      aegis_farbling_secret_
#if BUILDFLAG(ENABLE_REQUEST_HEADER_INTEGRITY) && !BUILDFLAG(IS_ANDROID)
          ,
      GetPlatformRuntimeHeaders()
#endif
  );
}

#if BUILDFLAG(ENABLE_REQUEST_HEADER_INTEGRITY) && !BUILDFLAG(IS_ANDROID)
net::HttpRequestHeaders RendererUpdater::GetPlatformRuntimeHeaders() const {
  auto* host = g_browser_process->GetFeatures()->platform_runtime_host();
  return host ? host->headers() : net::HttpRequestHeaders();
}
#endif
