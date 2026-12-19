// Copyright 2015 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/webui/aegis/aegis_ui_handler.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "chrome/browser/ui/webui/aegis/aegis_enhancement_handler.h"
#include "chrome/browser/ui/webui/aegis/aegis_gesture_handler.h"
#include "chrome/grit/aegis_resources_map.h"
#include "content/public/browser/webui_config_map.h"
#include "url/gurl.h"
#include "chrome/browser/ui/webui/settings/settings_ui.h"

#include <stddef.h>

#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/feature_list.h"
#include "base/memory/ptr_util.h"
#include "base/strings/strcat.h"
#include "base/values.h"
#include "build/branding_buildflags.h"
#include "build/build_config.h"
#if BUILDFLAG(IS_WIN) || BUILDFLAG(IS_MAC) || BUILDFLAG(IS_LINUX)
#include "chrome/browser/ui/webui/aegis/link_account_handler.h"
#endif
#include "chrome/browser/browser_features.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/commerce/shopping_service_factory.h"
#include "chrome/browser/compose/compose_enabling.h"
#include "chrome/browser/contextual_cueing/features.h"
#include "chrome/browser/contextual_tasks/contextual_tasks_context_service.h"
#include "chrome/browser/dictation/dictation_keyed_service.h"
#include "chrome/browser/dictation/features.h"
#include "chrome/browser/glic/public/features.h"
#include "chrome/browser/glic/public/glic_enabling.h"
#include "chrome/browser/glic/public/glic_fre_store.h"
#include "chrome/browser/glic/public/glic_keyed_service.h"
#include "chrome/browser/glic/public/glic_provider_spec.h"
#include "chrome/browser/history_embeddings/history_embeddings_utils.h"
#include "chrome/browser/metrics/variations/google_groups_manager_factory.h"
#include "chrome/browser/password_manager/chrome_password_change_service.h"
#include "chrome/browser/password_manager/password_change_service_factory.h"
#include "chrome/browser/performance_manager/public/user_tuning/user_performance_tuning_manager.h"
#include "chrome/browser/performance_manager/public/user_tuning/user_tuning_utils.h"
#include "chrome/browser/personal_context/personal_context_eligibility_service_factory.h"
#include "chrome/browser/preloading/preloading_features.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/regional_capabilities/regional_capabilities_service_factory.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "chrome/browser/signin/identity_manager_factory.h"
#include "chrome/browser/ssl/https_upgrades_util.h"
#include "chrome/browser/subscription_eligibility/subscription_eligibility_service_factory.h"
#include "chrome/browser/sync/sync_service_factory.h"
#include "chrome/browser/ui/browser_element_identifiers.h"
#include "chrome/browser/ui/hats/hats_service.h"
#include "chrome/browser/ui/hats/hats_service_factory.h"
#include "chrome/browser/ui/managed_ui.h"
#include "chrome/browser/ui/passwords/ui_utils.h"
#include "chrome/browser/ui/toasts/toast_features.h"
#include "chrome/browser/ui/ui_features.h"
#include "chrome/browser/ui/webui/batch_upload_promo/batch_upload_promo_handler.h"
#include "chrome/browser/ui/webui/cr_components/customize_color_scheme_mode/customize_color_scheme_mode_handler.h"
#include "chrome/browser/ui/webui/extension_control_handler.h"
#include "chrome/browser/ui/webui/favicon_source.h"
#include "chrome/browser/ui/webui/managed_ui_handler.h"
#include "chrome/browser/ui/webui/metrics_handler.h"
#include "chrome/browser/ui/webui/plural_string_handler.h"
#include "chrome/browser/ui/webui/sanitized_image/sanitized_image_source.h"
#include "chrome/browser/ui/webui/settings/about_handler.h"
#include "chrome/browser/ui/webui/settings/accessibility_main_handler.h"
#include "chrome/browser/ui/webui/settings/appearance_handler.h"
#include "chrome/browser/ui/webui/settings/browser_lifetime_handler.h"
#include "chrome/browser/ui/webui/settings/device_tab_visibility_handler.h"
#include "chrome/browser/ui/webui/settings/dictation_handler.h"
#include "chrome/browser/ui/webui/settings/downloads_handler.h"
#include "chrome/browser/ui/webui/settings/font_handler.h"
#include "chrome/browser/ui/webui/settings/glic_handler.h"
#include "chrome/browser/ui/webui/settings/hats_handler.h"
#include "chrome/browser/ui/webui/settings/import_data_handler.h"
#include "chrome/browser/ui/webui/settings/metrics_reporting_handler.h"
#include "chrome/browser/ui/webui/settings/omnibox_everywhere_settings_handler.h"
#include "chrome/browser/ui/webui/settings/on_startup_handler.h"
#include "chrome/browser/ui/webui/settings/password_manager_handler.h"
#include "chrome/browser/ui/webui/settings/people_handler.h"
#include "chrome/browser/ui/webui/settings/performance_handler.h"
#include "chrome/browser/ui/webui/settings/profile_info_handler.h"
#include "chrome/browser/ui/webui/settings/protocol_handlers_handler.h"
#include "chrome/browser/ui/webui/settings/reset_settings_handler.h"
#include "chrome/browser/ui/webui/settings/safety_hub_handler.h"
#include "chrome/browser/ui/webui/settings/saved_info_handler.h"
#include "chrome/browser/ui/webui/settings/search/settings_search_handler.h"
#include "chrome/browser/ui/webui/settings/search_engines_handler.h"
#include "chrome/browser/ui/webui/settings/security_settings_provider.h"
#include "chrome/browser/ui/webui/settings/settings_clear_browsing_data_handler.h"
#include "chrome/browser/ui/webui/settings/settings_localized_strings_provider.h"
#include "chrome/browser/ui/webui/settings/settings_media_devices_selection_handler.h"
#include "chrome/browser/ui/webui/settings/settings_page_ui_handler.h"
#include "chrome/browser/ui/webui/settings/settings_secure_dns_handler.h"
#include "chrome/browser/ui/webui/settings/settings_security_key_handler.h"
#include "chrome/browser/ui/webui/settings/settings_startup_pages_handler.h"
#include "chrome/browser/ui/webui/settings/settings_telemetry_handler.h"
#include "chrome/browser/ui/webui/settings/shared_settings_localized_strings_provider.h"
#include "chrome/browser/ui/webui/settings/site_settings_handler.h"
#include "chrome/browser/ui/webui/theme_source.h"
#include "chrome/browser/universal_optout/universal_optout_service_factory.h"
#include "chrome/common/channel_info.h"
#include "chrome/common/chrome_features.h"
#include "chrome/common/pref_names.h"
#include "chrome/common/url_constants.h"
#include "chrome/grit/generated_resources.h"
#include "chrome/grit/settings_resources.h"
#include "chrome/grit/settings_resources_map.h"
#include "components/account_manager_core/account_manager_facade.h"
#include "components/autofill/content/browser/content_autofill_client.h"
#include "components/autofill/core/browser/at_memory/at_memory_enablement_util.h"
#include "components/autofill/core/browser/data_manager/payments/payments_data_manager.h"
#include "components/autofill/core/browser/integrators/personal_context/personal_context_autofill_util.h"
#include "components/autofill/core/browser/payments/bnpl_manager.h"
#include "components/autofill/core/browser/payments/payments_autofill_client.h"
#include "components/autofill/core/browser/permissions/autofill_ai/autofill_ai_permission_util.h"
#include "components/autofill/core/common/autofill_features.h"
#include "components/autofill/core/common/autofill_payments_features.h"
#include "components/browsing_data/core/features.h"
#include "components/commerce/core/commerce_feature_list.h"
#include "components/commerce/core/feature_utils.h"
#include "components/commerce/core/shopping_service.h"
#include "components/compose/core/browser/compose_features.h"
#include "components/content_settings/core/common/features.h"
#include "components/contextual_tasks/public/features.h"
#include "components/contextual_tasks/public/prefs.h"
#include "components/favicon_base/favicon_url_parser.h"
#include "components/history/core/browser/features.h"
#include "components/metrics/metrics_reporting_choice_service.h"
#include "components/optimization_guide/core/optimization_guide_features.h"
#include "components/password_manager/core/common/password_manager_features.h"
#include "components/performance_manager/public/features.h"
#include "components/permissions/features.h"
#include "components/personal_context/core/personal_context_eligibility_service.h"
#include "components/personal_context/core/personal_context_types.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_service.h"
#include "components/regional_capabilities/regional_capabilities_service.h"
#include "components/safe_browsing/core/common/features.h"
#include "components/search_engines/search_engine_choice/search_engine_choice_switches.h"
#include "components/search_engines/search_engines_switches.h"
#include "components/search_engines/template_url_service.h"
#include "components/signin/public/base/signin_pref_names.h"
#include "components/signin/public/base/signin_switches.h"
#include "components/skills/features.h"
#include "components/strings/grit/components_strings.h"
#include "components/subscription_eligibility/subscription_eligibility_service.h"
#include "components/sync/base/features.h"
#include "components/universal_optout/features.h"
#include "components/universal_optout/prefs.h"
#include "components/universal_optout/universal_optout_service.h"
#include "content/public/browser/isolated_web_apps_policy.h"
#include "content/public/browser/url_data_source.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "content/public/common/content_features.h"
#include "crypto/crypto_buildflags.h"
#include "device/vr/buildflags/buildflags.h"
#include "printing/buildflags/buildflags.h"
#include "services/device/public/cpp/device_features.h"
#include "services/network/public/cpp/features.h"
#include "third_party/blink/public/common/features.h"
#include "ui/accessibility/accessibility_features.h"
#include "ui/base/interaction/element_identifier.h"
#include "ui/webui/tracked_element/tracked_element_handler_document_singleton.h"
#include "ui/webui/webui_util.h"

#if !BUILDFLAG(OPTIMIZE_WEBUI)
#include "chrome/grit/settings_shared_resources.h"
#include "chrome/grit/settings_shared_resources_map.h"
#endif

#if BUILDFLAG(IS_WIN) || BUILDFLAG(IS_CHROMEOS)
#include "chrome/browser/ui/webui/settings/languages_handler.h"
#endif  // BUILDFLAG(IS_WIN) || BUILDFLAG(IS_CHROMEOS)

#if BUILDFLAG(IS_CHROMEOS)
#include "ash/webui/eche_app_ui/eche_app_manager.h"
#include "chrome/browser/ash/account_manager/account_apps_availability.h"
#include "chrome/browser/ash/account_manager/account_apps_availability_factory.h"
#include "chrome/browser/ash/account_manager/account_manager_util.h"
#include "chrome/browser/ash/eche_app/eche_app_manager_factory.h"
#include "chrome/browser/ash/multidevice_setup/multidevice_setup_client_factory.h"
#include "chrome/browser/ash/phonehub/phone_hub_manager_factory.h"
#include "chrome/browser/ash/profiles/profile_helper.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/webui/ash/settings/pages/multidevice/multidevice_handler.h"
#include "chrome/browser/ui/webui/ash/settings/pages/people/account_manager_ui_handler.h"
#include "chrome/common/chrome_switches.h"
#include "chromeos/ash/components/account_manager/account_manager_factory.h"
#include "chromeos/ash/components/login/auth/password_visibility_utils.h"
#include "chromeos/ash/components/phonehub/phone_hub_manager.h"
#include "chromeos/ash/experiences/arc/arc_util.h"
#include "chromeos/constants/chromeos_features.h"
#include "components/account_manager_core/chromeos/account_manager.h"
#include "components/user_manager/user.h"
#include "ui/base/ui_base_features.h"
#else  // !BUILDFLAG(IS_CHROMEOS)
#include "chrome/browser/search/background/ntp_custom_background_service_factory.h"
#include "chrome/browser/signin/account_consistency_mode_manager.h"
#include "chrome/browser/ui/webui/cr_components/signin/signin_utils_handler.h"
#include "chrome/browser/ui/webui/cr_components/theme_color_picker/theme_color_picker_handler.h"
#include "chrome/browser/ui/webui/settings/captions_handler.h"
#include "chrome/browser/ui/webui/settings/settings_default_browser_handler.h"
#include "chrome/browser/ui/webui/settings/settings_manage_profile_handler.h"
#include "chrome/browser/ui/webui/settings/system_handler.h"
#include "components/language/core/common/language_experiments.h"
#endif  // BUILDFLAG(IS_CHROMEOS)

#if BUILDFLAG(GOOGLE_CHROME_BRANDING)
#include "chrome/browser/ui/webui/settings/on_device_ai_settings_handler.h"
#endif  // BUILDFLAG(GOOGLE_CHROME_BRANDING)

#if BUILDFLAG(IS_MAC)
#include "chrome/browser/ui/webui/settings/mac_system_settings_handler.h"
#endif

#if BUILDFLAG(IS_WIN)
#include "chrome/install_static/install_util.h"
#endif  // BUILDFLAG(IS_WIN)

#if BUILDFLAG(ENABLE_VR)
#include "device/vr/public/cpp/features.h"
#endif

namespace settings {

using optimization_guide::UserVisibleFeatureKey;

namespace {

// Returns true if the Gemini Enterprise settings section should be shown. With
// `features::kGeicFre`, the section stays hidden until the GEiC FRE is
// completed.
// TODO(crbug.com/571928442): Remove when AI settings page visibility is
// derived in one place. `ShouldShowSettingsPage()` already requires FRE consent
// from the active provider's store, so this helper can go away then.
bool ShouldShowGeicSettings(glic::GlicKeyedService* glic_service) {
  return glic_service &&
         glic_service->provider_spec().GetSettingsSection() ==
             glic::GlicSettingsSection::kGeminiEnterprise &&
         (!glic_service->provider_spec()
               .GetFreStore()
               .HidesSettingsUntilCompleted() ||
          glic_service->enabling().HasConsented());
}

}  // namespace

// static
void SettingsUI::RegisterProfilePrefs(
    user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterBooleanPref(prefs::kImportDialogAutofillFormData, true);
  registry->RegisterBooleanPref(prefs::kImportDialogBookmarks, true);
  registry->RegisterBooleanPref(prefs::kImportDialogHistory, true);
  registry->RegisterBooleanPref(prefs::kImportDialogSavedPasswords, true);
  registry->RegisterBooleanPref(prefs::kImportDialogSearchEngine, true);
  registry->RegisterDictionaryPref(prefs::kDeviceTabVisibilityHiddenSessions);
}

SettingsUI::SettingsUI(content::WebUI* web_ui)
    : ui::MojoWebUIController(web_ui, /*enable_chrome_send=*/true) {
  Profile* profile = Profile::FromWebUI(web_ui);
  content::WebUIDataSource* html_source =
      content::WebUIDataSource::CreateAndAdd(
          web_ui->GetWebContents()->GetBrowserContext(),
          chrome::kChromeUISettingsHost);
  web_ui->AddMessageHandler(std::make_unique<AegisUIHandler>());
  web_ui->AddMessageHandler(std::make_unique<AegisEnhancementHandler>());
  web_ui->AddMessageHandler(std::make_unique<AegisGestureHandler>());
  for (const auto& resource : kAegisResources)
    html_source->AddResourcePath(std::string("aegis/") + resource.path, resource.id);
  const auto& locale = g_browser_process->GetApplicationLocale();
  const bool chinese = locale.starts_with("zh");
  const bool traditional = locale == "zh-TW" || locale == "zh-HK";
  html_source->AddString("aegisSettingsTitle", chinese ? (traditional ? "Aegis 功能設定" : "Aegis 功能设置") : "Aegis settings");
  html_source->AddString("aegisExperimentsTitle", chinese ? (traditional ? "實驗功能" : "实验功能") : "Experimental features");
  html_source->AddString("aegisExperimentsDescription", chinese ? (traditional ? "MINIM、PhishLang 段落分析實驗，預設關閉" : "MINIM、PhishLang 段落分析实验，默认关闭") : "MINIM and PhishLang paragraph analysis experiments, off by default");
  html_source->AddString(
      "aegisOllamaHttpsRequired",
      chinese ? (traditional ? "請使用 HTTPS 連線至 Ollama，例如 https://ollama.com/v1"
                             : "请使用 HTTPS 连接 Ollama，例如 https://ollama.com/v1")
              : "Use HTTPS for Ollama, for example https://ollama.com/v1");
  html_source->AddString("aegisAiTitle", chinese ? (traditional ? "AI 與模型" : "AI 与模型") : "AI and models");
  html_source->AddString("aegisDownloadsTitle", chinese ? (traditional ? "下載增強" : "下载增强") : "Download enhancements");
  html_source->AddString("aegisOcrTitle",
                         chinese ? (traditional ? "圖片文字辨識" : "图片文字识别")
                                 : "Image text recognition");
  html_source->AddString(
      "aegisOcrDescription",
      chinese ? (traditional ? "設定本機辨識與伺服器備援" : "设置本机识别与服务器兜底")
              : "Choose a server for OCR fallback");
  html_source->AddString("aegisToolsTitle", chinese ? (traditional ? "本機工具連線" : "本机工具连接") : "Local tool connections");
  html_source->AddString("aegisAgentSettingsTitle", chinese ? (traditional ? "助手模型設定" : "助手模型设置") : "Assistant model settings");
  html_source->AddString("aegisSharedModelDescription", chinese ? (traditional ? "摘要與助手共用基礎模型連線；儲存任一模型表單會更新這個連線。助手的模型池與路由、TypeSafe 金鑰另行管理。" : "摘要与助手共用基础模型连接；保存任一模型表单会更新这个连接。助手的模型池与路由、TypeSafe 密钥另行管理。") : "Summaries and the assistant share the base model connection. Saving either model form updates that connection. The assistant model pool, routing and TypeSafe key are managed separately.");
  html_source->AddString(
      "aegisLinkDescription",
      chinese ? (traditional ? "跨裝置同步書籤、瀏覽記錄和設定"
                             : "跨设备同步书签、浏览记录和设置")
              : "Sync bookmarks, browsing history and settings across devices");
  html_source->AddString("aegisEnhancementsDescription", chinese ? (traditional ? "網站規則與腳本管理入口" : "网站规则与脚本管理入口") : "Site rules and script manager");
  html_source->AddString("aegisReadingDescription", chinese ? (traditional ? "預設外觀、自動預覽網站與翻譯語言包" : "默认外观、自动预览网站与翻译语言包") : "Default appearance, automatic previews and language packs");
  html_source->AddString("aegisGesturesDescription", chinese ? (traditional ? "手勢動作、軌跡、網站例外與練習" : "手势动作、轨迹、网站例外与练习") : "Actions, trails, site exceptions and practice");
  html_source->AddString("aegisAiDescription", chinese ? (traditional ? "助手、摘要、共用連線與模型池" : "助手、摘要、共用连接与模型池") : "Assistant, summaries, shared connection and model pool");
  html_source->AddString("aegisDownloadsDescription", chinese ? (traditional ? "並行下載策略與種子新任務預設值" : "并行下载策略与种子新任务默认值") : "Parallel download policy and torrent task defaults");
  html_source->AddString("aegisToolsDescription", chinese ? (traditional ? "本機 AI 工具連線、權限與連線狀態" : "本机 AI 工具连接、权限与连接状态") : "Local AI tool access, permissions and connection status");
  // 桌面普通资料可管理账号；代理还要求 Windows x64 的本地订阅服务。
#if BUILDFLAG(IS_WIN) || BUILDFLAG(IS_MAC) || BUILDFLAG(IS_LINUX)
  const bool account_available = profile->IsRegularProfile() && !profile->IsOffTheRecord();
  if (account_available)
    web_ui->AddMessageHandler(std::make_unique<LinkAccountHandler>());
#else
  constexpr bool account_available = false;
#endif
  html_source->AddBoolean("aegisLinkAvailable", account_available);
  // 与侧栏使用同一资料及运行模式判断。实际可用性由模型服务的状态回包决定。
  html_source->AddBoolean("aegisAssistantRuntime",
                          aegis::assistant::IsAssistantMode() &&
                              aegis::assistant::IsAssistantProfileSupported(profile));
  html_source->AddBoolean(
      "aegisAgentAvailable",
      content::WebUIConfigMap::GetInstance().GetConfig(
          profile, GURL("chrome-untrusted://aegis-agent/")) != nullptr);
  html_source->AddString("aegisNetworkTitle",
                         chinese ? (traditional ? "網路與代理" : "网络与代理")
                                 : "Network and proxy");
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
  html_source->AddBoolean("aegisProxyAvailable", account_available);
#else
  html_source->AddBoolean("aegisProxyAvailable", false);
#endif
  html_source->AddString("aegisScriptsTitle", chinese ? (traditional ? "使用者腳本管理員" : "用户脚本管理器") : "User script manager");
  html_source->AddString("aegisProxyTitle", chinese ? (traditional ? "代理設定" : "代理设置") : "Proxy settings");
  html_source->AddString(
      "aegisProxyDescription",
      chinese ? (traditional ? "選擇代理模式和節點，查看連線狀態"
                             : "选择代理模式和节点，查看连接状态")
              : "Choose a proxy mode and node, and check connection status");
  html_source->AddString("aegisEnhancementsTitle", chinese ? (traditional ? "網站增強與腳本" : "网站增强与脚本") : "Website enhancements and scripts");
  html_source->AddString("aegisReadingTitle", chinese ? (traditional ? "閱讀與 Markdown" : "阅读与 Markdown") : "Reading and Markdown");
  html_source->AddString("aegisGesturesTitle", chinese ? (traditional ? "滑鼠手勢" : "鼠标手势") : "Mouse gestures");
#if BUILDFLAG(IS_WIN)
  html_source->AddString("aegisTrackingProtectionTitle", chinese ? (traditional ? "追蹤與指紋防護" : "跟踪与指纹防护") : "Tracking and fingerprint protection");
  html_source->AddString("aegisTrackingProtectionDescription", chinese ? (traditional ? "網站例外與防護記錄" : "网站例外与防护记录") : "Site exceptions and protection history");
#endif
  html_source->AddString("aegisPrivacyTitle", chinese ? (traditional ? "隱私與防護" : "隐私与防护") : "Privacy and protection");
  html_source->AddString("aegisPrivacyDescription", chinese ? (traditional ? "網頁防護、追蹤清理與過濾規則" : "网页防护、跟踪清理与过滤规则") : "Page protection, tracking cleanup and filter lists");
  // 默认 language 仅保留基础语言；动态文案需要地区信息区分简繁体。
  html_source->AddString("aegisLocale",
                         g_browser_process->GetApplicationLocale());
  html_source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::WorkerSrc,
      "worker-src blob: chrome://resources 'self';");

  // 设置页面只嵌入已有的 Aegis 内部界面，保留原有配置与权限边界。
  web_ui->AddRequestableScheme("chrome-untrusted");
  html_source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::FrameSrc,
      "frame-src chrome://aegis chrome-untrusted://aegis-agent;");

  AddSettingsPageUIHandler(std::make_unique<AppearanceHandler>(web_ui));

#if BUILDFLAG(IS_CHROMEOS)
  AddSettingsPageUIHandler(std::make_unique<LanguagesHandler>(profile));
#endif  // BUILDFLAG(IS_CHROMEOS)
  html_source->AddBoolean("axTreeFixingEnabled", base::FeatureList::IsEnabled(
                                                     features::kAXTreeFixing));

  AddSettingsPageUIHandler(std::make_unique<AccessibilityMainHandler>());
  AddSettingsPageUIHandler(std::make_unique<BrowserLifetimeHandler>());
  AddSettingsPageUIHandler(
      std::make_unique<ClearBrowsingDataHandler>(web_ui, profile));
  AddSettingsPageUIHandler(std::make_unique<SafetyHubHandler>(profile));
  if (base::FeatureList::IsEnabled(syncer::kDeviceTabVisibilitySettings)) {
    AddSettingsPageUIHandler(
        std::make_unique<DeviceTabVisibilityHandler>(profile));
  }
  AddSettingsPageUIHandler(std::make_unique<DictationHandler>());
  AddSettingsPageUIHandler(std::make_unique<DownloadsHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<ExtensionControlHandler>());
  AddSettingsPageUIHandler(std::make_unique<FontHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<ImportDataHandler>());
  AddSettingsPageUIHandler(std::make_unique<HatsHandler>());

#if BUILDFLAG(IS_WIN)
  AddSettingsPageUIHandler(std::make_unique<LanguagesHandler>());
#endif  // BUILDFLAG(IS_WIN)

  AddSettingsPageUIHandler(
      std::make_unique<MediaDevicesSelectionHandler>(profile));
#if BUILDFLAG(GOOGLE_CHROME_BRANDING) && !BUILDFLAG(IS_CHROMEOS)
  AddSettingsPageUIHandler(std::make_unique<MetricsReportingHandler>());
#endif

#if BUILDFLAG(GOOGLE_CHROME_BRANDING)
  AddSettingsPageUIHandler(std::make_unique<OnDeviceAiSettingsHandler>());
#endif  // BUILDFLAG(GOOGLE_CHROME_BRANDING)
  AddSettingsPageUIHandler(std::make_unique<OnStartupHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<PeopleHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<ProfileInfoHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<ProtocolHandlersHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<SearchEnginesHandler>(profile));
  AddSettingsPageUIHandler(
      std::make_unique<OmniboxEverywhereSettingsHandler>());
  AddSettingsPageUIHandler(std::make_unique<SecureDnsHandler>());
  AddSettingsPageUIHandler(std::make_unique<SiteSettingsHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<StartupPagesHandler>(web_ui));
  AddSettingsPageUIHandler(std::make_unique<SettingsTelemetryHandler>());
  AddSettingsPageUIHandler(std::make_unique<SecurityKeysPINHandler>());
  AddSettingsPageUIHandler(std::make_unique<SecurityKeysResetHandler>());
  AddSettingsPageUIHandler(std::make_unique<SecurityKeysCredentialHandler>());
  AddSettingsPageUIHandler(
      std::make_unique<SecurityKeysBioEnrollmentHandler>());
  AddSettingsPageUIHandler(std::make_unique<PasswordManagerHandler>());
  AddSettingsPageUIHandler(std::make_unique<SavedInfoHandler>(profile));
#if BUILDFLAG(IS_WIN) || BUILDFLAG(IS_MAC)
  AddSettingsPageUIHandler(std::make_unique<PasskeysHandler>());
#endif

#if BUILDFLAG(IS_CHROMEOS)
  InitBrowserSettingsWebUIHandlers();
#else
  AddSettingsPageUIHandler(
      std::make_unique<CaptionsHandler>(profile->GetPrefs()));
  AddSettingsPageUIHandler(std::make_unique<DefaultBrowserHandler>());
  AddSettingsPageUIHandler(std::make_unique<ManageProfileHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<SystemHandler>());

#endif

#if BUILDFLAG(IS_MAC)
  AddSettingsPageUIHandler(std::make_unique<MacSystemSettingsHandler>());
#endif

  html_source->AddBoolean("signinAllowed", !profile->IsGuestSession() &&
                                               profile->GetPrefs()->GetBoolean(
                                                   prefs::kSigninAllowed));
  html_source->AddBoolean(
      "showPeopleSettings",
      BUILDFLAG(GOOGLE_CHROME_BRANDING) || BUILDFLAG(CHROME_FOR_TESTING));
  html_source->AddBoolean(
      "showGoogleServicesSettings",
      BUILDFLAG(GOOGLE_CHROME_BRANDING) || BUILDFLAG(CHROME_FOR_TESTING));

  html_source->AddBoolean("shouldUseMetricsConsentRestructure",
                          metrics::MetricsReportingChoiceService::
                              ShouldUseMetricsConsentRestructure());

  ProfileAttributesEntry* entry =
      g_browser_process->profile_manager()
          ->GetProfileAttributesStorage()
          .GetProfileAttributesWithPath(profile->GetPath());

  html_source->AddBoolean("isDasherlessProfile",
                          entry && entry->IsDasherlessManagement());

  html_source->AddBoolean("hasEnterpriseLabel",
                          entry && !entry->GetEnterpriseProfileLabel().empty());

  commerce::ShoppingService* shopping_service =
      commerce::ShoppingServiceFactory::GetForBrowserContext(profile);
  html_source->AddBoolean("changePriceEmailNotificationsEnabled",
                          shopping_service->IsShoppingListEligible());
  if (shopping_service->IsShoppingListEligible()) {
    commerce::ShoppingServiceFactory::GetForBrowserContext(profile)
        ->FetchPriceEmailPref();
  }

  TemplateURLService* template_url_service =
      TemplateURLServiceFactory::GetForProfile(profile);
  html_source->AddBoolean(
      "showSearchAggregatorSuggest",
      template_url_service->GetEnterpriseSearchAggregatorEngine());

  regional_capabilities::RegionalCapabilitiesService* regional_capabilties =
      regional_capabilities::RegionalCapabilitiesServiceFactory::GetForProfile(
          profile);
  html_source->AddBoolean(
      "mayShowLinkedGoogleServicesSetting",
      regional_capabilties->MayShowLinkedGoogleServicesSetting());

#if BUILDFLAG(IS_CHROMEOS)
  html_source->AddBoolean(
      "userCannotManuallyEnterPassword",
      !ash::password_visibility::AccountHasUserFacingPassword(
          g_browser_process->local_state(), ash::ProfileHelper::Get()
                                                ->GetUserByProfile(profile)
                                                ->GetAccountId()));

  // This is the browser settings page.
  html_source->AddBoolean("isOSSettings", false);
#endif  // BUILDFLAG(IS_CHROMEOS)

  bool show_privacy_guide =
      base::FeatureList::IsEnabled(features::kPrivacyGuideForceAvailable) ||
      (!ShouldDisplayManagedUi(profile) && !profile->IsChild());
  html_source->AddBoolean("showPrivacyGuide", show_privacy_guide);

  html_source->AddBoolean("enableHandTrackingContentSetting",
#if BUILDFLAG(ENABLE_VR)
                          device::features::IsHandTrackingEnabled());
#else
                          false);
#endif

  html_source->AddBoolean("sensorsAllowAskBlockPermissionModelEnabled",
                          base::FeatureList::IsEnabled(
                              features::kSensorsAllowAskBlockPermissionModel));

  html_source->AddBoolean(
      "enableKeyboardLockPrompt",
      base::FeatureList::IsEnabled(permissions::features::kKeyboardLockPrompt));

#if BUILDFLAG(ENABLE_COMPOSE)
  const bool compose_enabled = ComposeEnabling::IsEnabledForProfile(profile);
  const bool compose_visible = ComposeEnabling::IsSettingVisible(profile);
#else
  const bool compose_enabled = false;
  const bool compose_visible = false;
#endif  // BUILDFLAG(ENABLE_COMPOSE)

  html_source->AddBoolean(
      "enableComposeProactiveNudge",
      compose_enabled && base::FeatureList::IsEnabled(
                             compose::features::kEnableComposeProactiveNudge));

  auto* subscription_service = subscription_eligibility::
      SubscriptionEligibilityServiceFactory::GetForProfile(profile);

  const bool use_paid_tier =
      subscription_service && subscription_service->GetAiSubscriptionTier() > 0;

  html_source->AddBoolean(
      "showGeminiPersonalContextLink",
      base::FeatureList::IsEnabled(features::kGlicPersonalContext) &&
          use_paid_tier);
  html_source->AddBoolean(
      "showInstructionLink",
      (base::FeatureList::IsEnabled(features::kGlicPersonalContext) &&
       !use_paid_tier) ||
          (base::FeatureList::IsEnabled(features::kGlicGeminiInstructions) &&
           !base::FeatureList::IsEnabled(features::kGlicPersonalContext)));

#if BUILDFLAG(IS_CHROMEOS)
  const bool download_bubble_controlled_by_pref = false;
#else
  const bool download_bubble_controlled_by_pref = true;
#endif
  html_source->AddBoolean("downloadBubblePartialViewControlledByPref",
                          download_bubble_controlled_by_pref);

  html_source->AddBoolean(
      "shouldShowPayOverTimeSettings",
      autofill::ContentAutofillClient::FromWebContents(web_ui->GetWebContents())
          ->GetPaymentsAutofillClient()
          ->GetPaymentsDataManager()
          .ShouldShowBnplSettings());

  html_source->AddBoolean(
      "shoppingIntegrationEnabled",
      base::FeatureList::IsEnabled(
          autofill::features::kAutofillAmbientAutofill) ||
          base::FeatureList::IsEnabled(
              autofill::features::kAutofillAiWalletShopping));

  AddSettingsPageUIHandler(std::make_unique<AboutHandler>(profile));
  AddSettingsPageUIHandler(std::make_unique<ResetSettingsHandler>(profile));

  // Add a handler to provide pluralized strings.
  auto plural_string_handler = std::make_unique<PluralStringHandler>();
  plural_string_handler->AddLocalizedString("securityKeysNewPIN",
                                            IDS_SETTINGS_SECURITY_KEYS_NEW_PIN);
  plural_string_handler->AddLocalizedString(
      "safetyHubExtensionsReviewLabel",
      IDS_SETTINGS_SAFETY_CHECK_REVIEW_EXTENSIONS);
  plural_string_handler->AddLocalizedString(
      "safetyHubUnusedSitePermissionsPrimaryLabel",
      IDS_SETTINGS_SAFETY_CHECK_UNUSED_SITE_PERMISSIONS_PRIMARY_LABEL);
  plural_string_handler->AddLocalizedString(
      "safetyHubUnusedSitePermissionsSecondaryLabel",
      IDS_SETTINGS_SAFETY_CHECK_UNUSED_SITE_PERMISSIONS_SECONDARY_LABEL);
  plural_string_handler->AddLocalizedString(
      "safetyHubRevokedPermissionsSecondaryLabel",
      IDS_SETTINGS_SAFETY_HUB_REVOKED_PERMISSIONS_SECONDARY_LABEL);
  plural_string_handler->AddLocalizedString(
      "safetyHubUnusedSitePermissionsToastBulkLabel",
      IDS_SETTINGS_SAFETY_CHECK_UNUSED_SITE_PERMISSIONS_TOAST_BULK_LABEL);
  plural_string_handler->AddLocalizedString(
      "batchUploadPromoLabel", IDS_BATCH_UPLOAD_PROMO_SUBTITLE_ITEMS_WITH_LINK);
  plural_string_handler->AddLocalizedString("cpuPerformanceCores",
                                            IDS_SETTINGS_CPU_PERFORMANCE_CORES);
  web_ui->AddMessageHandler(std::move(plural_string_handler));

  // Add the metrics handler to write uma stats.
  web_ui->AddMessageHandler(std::make_unique<MetricsHandler>());

  webui::SetupWebUIDataSource(html_source, kSettingsResources,
                              IDR_SETTINGS_SETTINGS_HTML);

#if !BUILDFLAG(OPTIMIZE_WEBUI)
  html_source->AddResourcePaths(kSettingsSharedResources);
#endif

  AddLocalizedStrings(html_source, profile, web_ui->GetWebContents());
  AddSecurityData(html_source);

  ManagedUIHandler::Initialize(web_ui, html_source);

  content::URLDataSource::Add(
      profile, std::make_unique<FaviconSource>(
                   profile, chrome::FaviconUrlFormat::kFavicon2));
  content::URLDataSource::Add(profile,
                              std::make_unique<SanitizedImageSource>(profile));
  content::URLDataSource::Add(profile, std::make_unique<ThemeSource>(profile));

  // Performance
  AddSettingsPageUIHandler(std::make_unique<PerformanceHandler>());
  html_source->AddBoolean(
      "isBatterySaverModeManagedByOS",
      performance_manager::user_tuning::IsBatterySaverModeManagedByOS());

  html_source->AddBoolean(
      "enableCapturedSurfaceControl",
      base::FeatureList::IsEnabled(blink::features::kCapturedSurfaceControl));

#if BUILDFLAG(IS_CHROMEOS)
  html_source->AddBoolean(
      "enableSmartCardReadersContentSetting",
      base::FeatureList::IsEnabled(blink::features::kSmartCard) &&
          content::AreIsolatedWebAppsEnabled(profile));
  html_source->AddBoolean("enableWebPrintingContentSetting",
                          content::AreIsolatedWebAppsEnabled(profile));
#endif

#if BUILDFLAG(IS_WIN) && BUILDFLAG(GOOGLE_CHROME_BRANDING)
  // System
  html_source->AddBoolean(
      "showFeatureNotificationsSetting",
      base::FeatureList::IsEnabled(features::kRegisterOsUpdateHandlerWin));
#endif  // BUILDFLAG(IS_WIN) && BUILDFLAG(GOOGLE_CHROME_BRANDING)

#if BUILDFLAG(IS_WIN)
  html_source->AddBoolean(
      "showProcessIsolationSetting",
      install_static::IsSystemInstall() &&
          (base::FeatureList::IsEnabled(features::kProcessIsolationSettings) ||
           g_browser_process->local_state()->GetBoolean(
               prefs::kProcessIsolationEnabled)));
#endif  // BUILDFLAG(IS_WIN)

  html_source->AddBoolean(
      "enableWebAppInstallation",
      base::FeatureList::IsEnabled(blink::features::kWebAppInstallation));

  html_source->AddBoolean(
      "enableLocalNetworkAccessSetting",
      base::FeatureList::IsEnabled(
          network::features::kLocalNetworkAccessChecks) &&
          !network::features::kLocalNetworkAccessChecksWarn.Get());

  html_source->AddBoolean(
      "autofillEnableWalletBranding",
      base::FeatureList::IsEnabled(
          autofill::features::kAutofillEnableWalletBranding));

  html_source->AddBoolean(
      "autofillEnableGradientGoogleLogos",
      base::FeatureList::IsEnabled(
          autofill::features::kAutofillEnableGradientGoogleLogos));

  html_source->AddBoolean(
      "enableAutofillAiWalletPrivatePasses",
      base::FeatureList::IsEnabled(
          autofill::features::kAutofillAiWalletPrivatePasses));

  html_source->AddBoolean(
      "enableWalletDisclosureNoticePublicPass",
      base::FeatureList::IsEnabled(
          autofill::features::kAutofillEnableWalletDisclosureNoticePublicPass));

  html_source->AddBoolean(
      "enableInlineCueMenuContentSetting",
      base::FeatureList::IsEnabled(features::kGlicSelectionPrompt));

  // AI
  auto* glic_service = glic::GlicKeyedService::Get(profile);
  const bool show_geic_section = ShouldShowGeicSettings(glic_service);
  bool show_glic_section = false;
  bool glic_disallowed_by_admin = false;

#if BUILDFLAG(GOOGLE_CHROME_BRANDING) || BUILDFLAG(CHROME_FOR_TESTING)
  auto glic_enablement = glic::GlicEnabling::EnablementForProfile(profile);
  // No service means an ineligible profile shown via
  // kAiSettingsPageForceAvailable; keep showing the Gemini page there.
  // TODO(crbug.com/571928442): Derive AI settings page visibility in one place
  // instead of checking the settings section per provider.
  show_glic_section =
      glic_enablement.ShouldShowSettingsPage() &&
      (!glic_service || glic_service->provider_spec().GetSettingsSection() ==
                            glic::GlicSettingsSection::kGemini);
  glic_disallowed_by_admin = glic_enablement.DisallowedByAdmin();

  if (glic_enablement.IsProfileEligible()) {
    AddSettingsPageUIHandler(std::make_unique<GlicHandler>());

    CHECK(glic_service);

    // `this` unretained because the subscription is owned by this and will
    // unregister the callback on destruction.
    glic_settings_state_subscription_ =
        glic_service->enabling().RegisterOnShowSettingsPageChanged(
            base::BindRepeating(&SettingsUI::UpdateShowGlicState,
                                base::Unretained(this)));
  }
#endif

  html_source->AddBoolean("showGlicSettings", show_glic_section);
  html_source->AddBoolean("showGeicSettings", show_geic_section);
  html_source->AddBoolean("glicDisallowedByAdmin", glic_disallowed_by_admin);

  const auto& autofill_client =
      *autofill::ContentAutofillClient::FromWebContents(
          web_ui->GetWebContents());
  html_source->AddBoolean(
      "showAutofillAiControl",
      autofill::MayPerformAutofillAiAction(
          autofill_client,
          autofill::AutofillAiAction::kListEntityInstancesInSettings));
  auto* dictation_keyed_service =
      dictation::DictationKeyedService::Get(profile);
  bool show_dictation_control =
      dictation_keyed_service && dictation_keyed_service->IsEnabledAndReady();

  std::pair<const std::string_view, bool> optimization_guide_features[] = {
      {"showComposeControl", compose_visible},
      {"showHistorySearchControl",
       history_embeddings::IsHistoryEmbeddingsSettingVisible(profile)},
      {"showPasswordChangeControl",
       PasswordChangeServiceFactory::GetForProfile(profile) &&
           PasswordChangeServiceFactory::GetForProfile(profile)
               ->UserIsActivePasswordChangeUser()},
      {"showAiSuggestionsControl",
       base::FeatureList::IsEnabled(contextual_cueing::kContextualCueingV2)},
      {"showInlineCueMenuControl",
       base::FeatureList::IsEnabled(features::kGlicSelectionPrompt) &&
           show_glic_section},
      {"showSkillsSettingPage",
       base::FeatureList::IsEnabled(features::kSkillsEnabled)},
      {"showIndigoControl", base::FeatureList::IsEnabled(features::kIndigo)},
      {"showGoogleSearchAiModeWorkspaceControl",
       base::FeatureList::IsEnabled(features::kGoogleSearchAiModeWorkspace)},
      {"showDictationControl", show_dictation_control},
  };

  html_source->AddString("aiSuggestionsHelpCenterArticleLink",
                         contextual_cueing::kHelpCenterArticleLink.Get());

  const bool enable_ai_mode_search =
      contextual_tasks::ContextualTasksContextService::
          GetIsSmartTabSharingEnabled(profile) &&
      base::FeatureList::IsEnabled(
          contextual_tasks::
              kContextualTasksContextSmartTabSharingDefaultOnAvailability);
  html_source->AddBoolean("enableAiModeSearchSetting", enable_ai_mode_search);

  const bool show_ai_settings_for_testing = base::FeatureList::IsEnabled(
      optimization_guide::features::kAiSettingsPageForceAvailable);

  // Show the AI features section in the AI page if any of the AI features are
  // enabled.
  bool show_ai_features_section = show_ai_settings_for_testing;
  for (auto [name, visible] : optimization_guide_features) {
    html_source->AddBoolean(name, visible || show_ai_settings_for_testing);
    show_ai_features_section |= visible;
  }

#if BUILDFLAG(GOOGLE_CHROME_BRANDING)
  // The On Device AI setting is always shown on branded builds.
  // TODO(crbug.com/466442880): Grey out toggle based on device capability and
  // enterprise policy.
  show_ai_features_section = true;
#endif  // BUILDFLAG(GOOGLE_CHROME_BRANDING)

#if BUILDFLAG(GOOGLE_CHROME_BRANDING) || \
    BUILDFLAG(CHROME_FOR_TESTING)
  // Within the AI subpage are separate sections for Glic, for GEIC, and for all
  // other AI features. The visibility of these is separately controlled, but
  // we want to show the subpage if any of them are enabled.
  html_source->AddBoolean("showAiPage",
                          show_glic_section || show_ai_features_section ||
                              enable_ai_mode_search || show_geic_section);
#else
  html_source->AddBoolean("showAiPage", false);
#endif
  html_source->AddBoolean("showAiPageAiFeatureSection",
                          show_ai_features_section);

#if BUILDFLAG(GOOGLE_CHROME_BRANDING) || BUILDFLAG(CHROME_FOR_TESTING)
  html_source->AddBoolean("replaceSyncPromosWithSignInPromos",
                          syncer::IsReplaceSyncPromosWithSignInPromosEnabled());
#else
  html_source->AddBoolean("replaceSyncPromosWithSignInPromos", false);
#endif

#if BUILDFLAG(ENABLE_DICE_SUPPORT)
  html_source->AddBoolean("unoPhase2FollowUp", base::FeatureList::IsEnabled(
                                                   syncer::kUnoPhase2FollowUp));
#endif

  html_source->AddBoolean(
      "searchSettingsUpdate",
      base::FeatureList::IsEnabled(switches::kSearchSettingsUpdate));
  html_source->AddBoolean(
      "pickerWithMoreEngines",
      base::FeatureList::IsEnabled(switches::kSearchSettingsWithMoreEngines));

  html_source->AddString(
      "settingsRefresh2026",
      features::IsSettingsRefresh2026Enabled() ? "settings-refresh-2026" : "");

#if BUILDFLAG(GOOGLE_CHROME_BRANDING) || BUILDFLAG(CHROME_FOR_TESTING)
  personal_context::PersonalContextEligibilityService* eligibility_service =
      PersonalContextEligibilityServiceFactory::GetForProfile(profile);
  html_source->AddBoolean("showSuggestionsFromGeminiSettings",
                          autofill::ShouldShowPersonalContextAutofillSetting(
                              autofill_client, eligibility_service));
  html_source->AddBoolean(
      "isAtMemoryEnabled",
      autofill::MayPerformAtMemoryAction(
          autofill::AtMemoryAction::kShowAtMemoryInSettings, autofill_client));

  html_source->AddBoolean(
      "isAtMemoryTriggerCustomizationAllowed",
      autofill::MayPerformAtMemoryAction(
          autofill::AtMemoryAction::kAllowCustomizeAtMemoryShortcut,
          autofill_client));
#else
  html_source->AddBoolean("showSuggestionsFromGeminiSettings", false);
  html_source->AddBoolean("isAtMemoryEnabled", false);
  html_source->AddBoolean("isAtMemoryTriggerCustomizationAllowed", false);
#endif

  html_source->AddBoolean("isAtMemoryDoubleCtrlEnabled",
                          base::FeatureList::IsEnabled(
                              autofill::features::kAutofillAtMemoryDoubleCtrl));

  html_source->AddString(
      "webuiRefresh2026",
      features::IsWebuiRefresh2026Enabled() ? "webui-refresh-2026" : "");

  universal_optout::UniversalOptOutService* universal_optout_service =
      universal_optout::UniversalOptOutServiceFactory::GetForProfile(profile);
  html_source->AddBoolean(
      "showUniversalOptOutSettings",
      base::FeatureList::IsEnabled(
          universal_optout::features::kUniversalOptOut) &&
          base::FeatureList::IsEnabled(
              universal_optout::features::kUniversalOptOutSettings) &&
          (profile->GetPrefs()->GetBoolean(
               universal_optout::prefs::kUniversalOptOutEnabled) ||
           (universal_optout_service &&
            universal_optout_service->IsEligible())));

  ui::TrackedElementHandlerDocumentSingleton::Register(
      this, std::vector<ui::ElementIdentifier>{
                kEnhancedProtectionSettingElementId,
                kAnonymizedUrlCollectionPersonalizationSettingId,
                kInactiveTabSettingElementId,
                kGlicOsToggleElementId,
                kGlicOsWidgetKeyboardShortcutElementId,
                kTabStylingSettingElementId,
            });

  TryShowHatsSurveyWithTimeout();
}

SettingsUI::~SettingsUI() = default;

#if BUILDFLAG(IS_CHROMEOS)
void SettingsUI::InitBrowserSettingsWebUIHandlers() {
  Profile* profile = Profile::FromWebUI(web_ui());

  // TODO(jamescook): Sort out how account management is split between Chrome OS
  // and browser settings.
  if (ash::IsAccountManagerAvailable(profile)) {
    auto* account_manager =
        ash::AccountManagerFactory::Get()->GetAccountManager(
            profile->GetPath().value());
    CHECK(account_manager, base::NotFatalUntil::M162);
    auto* account_manager_facade =
        ash::AccountManagerFactory::Get()->GetAccountManagerFacade(
            profile->GetPath().value());
    CHECK(account_manager_facade, base::NotFatalUntil::M162);

    web_ui()->AddMessageHandler(
        std::make_unique<ash::settings::AccountManagerUIHandler>(
            account_manager, account_manager_facade,
            IdentityManagerFactory::GetForProfile(profile),
            ash::AccountAppsAvailabilityFactory::GetForProfile(profile)));
  }

  if (!profile->IsGuestSession()) {
    ash::phonehub::PhoneHubManager* phone_hub_manager =
        ash::phonehub::PhoneHubManagerFactory::GetForProfile(profile);
    ash::eche_app::EcheAppManager* eche_app_manager =
        ash::eche_app::EcheAppManagerFactory::GetForProfile(profile);

    web_ui()->AddMessageHandler(std::make_unique<
                                ash::settings::MultideviceHandler>(
        profile->GetPrefs(),
        ash::multidevice_setup::MultiDeviceSetupClientFactory::GetForProfile(
            profile),
        phone_hub_manager
            ? phone_hub_manager->GetMultideviceFeatureAccessManager()
            : nullptr,
        eche_app_manager ? eche_app_manager->GetAppsAccessManager() : nullptr,
        phone_hub_manager ? phone_hub_manager->GetCameraRollManager() : nullptr,
        phone_hub_manager ? phone_hub_manager->GetBrowserTabsModelProvider()
                          : nullptr));
  }
}
#else   // BUILDFLAG(IS_CHROMEOS)
void SettingsUI::BindInterface(
    mojo::PendingReceiver<
        theme_color_picker::mojom::ThemeColorPickerHandlerFactory>
        pending_receiver) {
  if (theme_color_picker_handler_factory_receiver_.is_bound()) {
    theme_color_picker_handler_factory_receiver_.reset();
  }
  theme_color_picker_handler_factory_receiver_.Bind(
      std::move(pending_receiver));
}

void SettingsUI::BindInterface(
    mojo::PendingReceiver<signin::mojom::SigninPageHandlerFactory>
        pending_receiver) {
  if (signin_handler_factory_receiver_.is_bound()) {
    signin_handler_factory_receiver_.reset();
  }
  signin_handler_factory_receiver_.Bind(std::move(pending_receiver));
}
#endif  // !BUILDFLAG(IS_CHROMEOS)

void SettingsUI::BindInterface(
    mojo::PendingReceiver<batch_upload_promo::mojom::PageHandlerFactory>
        pending_receiver) {
  if (batch_upload_promo_factory_receiver_.is_bound()) {
    batch_upload_promo_factory_receiver_.reset();
  }
  batch_upload_promo_factory_receiver_.Bind(std::move(pending_receiver));
}

void SettingsUI::BindInterface(
    mojo::PendingReceiver<help_bubble::mojom::HelpBubbleHandlerFactory>
        pending_receiver) {
  if (help_bubble_handler_factory_receiver_.is_bound()) {
    help_bubble_handler_factory_receiver_.reset();
  }
  help_bubble_handler_factory_receiver_.Bind(std::move(pending_receiver));
}

void SettingsUI::AddSettingsPageUIHandler(
    std::unique_ptr<content::WebUIMessageHandler> handler) {
  CHECK(handler, base::NotFatalUntil::M162);
  web_ui()->AddMessageHandler(std::move(handler));
}

void SettingsUI::TryShowHatsSurveyWithTimeout() {
  HatsService* hats_service =
      HatsServiceFactory::GetForProfile(Profile::FromWebUI(web_ui()),
                                        /* create_if_necessary = */ true);
  if (hats_service) {
    int timeout_ms =
        features::kHappinessTrackingSurveysForDesktopSettingsTime.Get()
            .InMilliseconds();
    hats_service->LaunchDelayedSurveyForWebContents(
        kHatsSurveyTriggerSettings, web_ui()->GetWebContents(), timeout_ms, {},
        {}, HatsService::NavigationBehavior::REQUIRE_SAME_ORIGIN);
  }
}

#if !BUILDFLAG(IS_CHROMEOS)
void SettingsUI::CreateThemeColorPickerHandler(
    mojo::PendingRemote<theme_color_picker::mojom::ThemeColorPickerClient>
        client,
    mojo::PendingReceiver<theme_color_picker::mojom::ThemeColorPickerHandler>
        handler) {
  theme_color_picker_handler_ = std::make_unique<ThemeColorPickerHandler>(
      std::move(handler), std::move(client),
      NtpCustomBackgroundServiceFactory::GetForProfile(
          Profile::FromWebUI(web_ui())),
      web_ui()->GetWebContents());
}

void SettingsUI::CreateSigninPageHandler(
    mojo::PendingReceiver<signin::mojom::SigninPageHandler> handler) {
#if BUILDFLAG(ENABLE_DICE_SUPPORT)
  signin_handler_ = std::make_unique<SigninUtilsHandler>(
      std::move(handler), Profile::FromWebUI(web_ui()));
#endif
}
#endif  // !BUILDFLAG(IS_CHROMEOS)

void SettingsUI::CreateBatchUploadPromoHandler(
    mojo::PendingRemote<batch_upload_promo::mojom::Page> pending_page,
    mojo::PendingReceiver<batch_upload_promo::mojom::PageHandler>
        pending_page_handler) {
  Profile* profile = Profile::FromWebUI(web_ui());
  CHECK(profile);

  // Batch upload needs the sync service to be present in order to start.
  if (!SyncServiceFactory::GetForProfile(profile)) {
    return;
  }

  batch_upload_promo_handler_ = std::make_unique<BatchUploadPromoHandler>(
      std::move(pending_page_handler), std::move(pending_page),
      Profile::FromWebUI(web_ui()), web_ui()->GetWebContents());
}

void SettingsUI::CreateHelpBubbleHandler(
    mojo::PendingRemote<help_bubble::mojom::HelpBubbleClient> client,
    mojo::PendingReceiver<help_bubble::mojom::HelpBubbleHandler> handler) {
  help_bubble_handler_ = std::make_unique<user_education::HelpBubbleHandler>(
      std::move(handler), std::move(client),
      ui::TrackedElementHandlerDocumentSingleton::GetOrCreate(
          web_ui()->GetRenderFrameHost()));
}

void SettingsUI::CreateCustomizeColorSchemeModeHandler(
    mojo::PendingRemote<
        customize_color_scheme_mode::mojom::CustomizeColorSchemeModeClient>
        client,
    mojo::PendingReceiver<
        customize_color_scheme_mode::mojom::CustomizeColorSchemeModeHandler>
        handler) {
  customize_color_scheme_mode_handler_ =
      std::make_unique<CustomizeColorSchemeModeHandler>(
          std::move(client), std::move(handler), Profile::FromWebUI(web_ui()));
}

void SettingsUI::BindInterface(
    mojo::PendingReceiver<customize_color_scheme_mode::mojom::
                              CustomizeColorSchemeModeHandlerFactory>
        pending_receiver) {
  if (customize_color_scheme_mode_handler_factory_receiver_.is_bound()) {
    customize_color_scheme_mode_handler_factory_receiver_.reset();
  }
  customize_color_scheme_mode_handler_factory_receiver_.Bind(
      std::move(pending_receiver));
}

void SettingsUI::BindInterface(
    mojo::PendingReceiver<settings_search::mojom::SettingsSearchHandlerFactory>
        pending_receiver) {
  if (!features::IsSettingsSearch2026Enabled()) {
    return;
  }
  settings_search_handler_.reset();
  settings_search_handler_factory_receiver_.reset();
  settings_search_handler_factory_receiver_.Bind(std::move(pending_receiver));
}

void SettingsUI::CreateSettingsSearchHandler(
    mojo::PendingReceiver<settings_search::mojom::SettingsSearchHandler>
        handler) {
  if (!features::IsSettingsSearch2026Enabled()) {
    return;
  }
  if (settings_search_handler_) {
    settings_search_handler_factory_receiver_.ReportBadMessage(
        "CreateSettingsSearchHandler called more than once.");
    return;
  }
  // TODO(b/571663356): Populate from the SettingsSearchRegistry once it
  // exists. Until then the handler is bound but has nothing to search.
  settings_search_handler_ =
      std::make_unique<settings_search::SettingsSearchHandler>(
          std::move(handler),
          std::vector<std::unique_ptr<settings_search::SettingsSearchItem>>());
}

void SettingsUI::UpdateShowGlicState() {
  // The visibility of the Glic page can change based on the user accepting the
  // FRE. Propagate this state to the WebUI value used to display the settings
  // page.
  base::DictValue update;
#if BUILDFLAG(GOOGLE_CHROME_BRANDING) || BUILDFLAG(CHROME_FOR_TESTING)
  Profile* profile = Profile::FromWebUI(web_ui());
  auto enablement = glic::GlicEnabling::EnablementForProfile(profile);
  auto* glic_service = glic::GlicKeyedService::Get(profile);
  // TODO(crbug.com/571928442): Derive AI settings page visibility in one place
  // instead of checking the settings section per provider.
  const bool show_glic =
      enablement.ShouldShowSettingsPage() &&
      (!glic_service || glic_service->provider_spec().GetSettingsSection() ==
                            glic::GlicSettingsSection::kGemini);
  // Like `show_glic`, only takes effect on the next page load (e.g. a
  // refresh, which reuses this controller), since `loadTimeData` is read once
  // at startup.
  const bool show_geic = ShouldShowGeicSettings(glic_service);

  update.Set("showGlicSettings", show_glic);
  update.Set("showGeicSettings", show_geic);
  update.Set("glicDisallowedByAdmin", enablement.DisallowedByAdmin());
  if (show_glic || show_geic) {
    update.Set("showAiPage", true);
  }
#else
  update.Set("showGlicSettings", false);
  update.Set("glicDisallowedByAdmin", false);
  update.Set("showAiPage", false);
#endif

  content::WebUIDataSource::Update(
      web_ui()->GetWebContents()->GetBrowserContext(),
      chrome::kChromeUISettingsHost, std::move(update));
}

WEB_UI_CONTROLLER_TYPE_IMPL(SettingsUI)

}  // namespace settings
