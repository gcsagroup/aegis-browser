// 用 Chromium
// 的应用、扩展和主题服务恢复个人设置。扩展仅允许官方商店签名包，忽略云端安装地址和权限。
#include "base/base64.h"
#include "base/strings/string_number_conversions.h"
#include "base/version.h"
#include "chrome/browser/extensions/updater/extension_updater.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/themes/theme_service.h"
#include "chrome/browser/themes/theme_service_factory.h"
#include "chrome/browser/ui/webui/aegis/link_collections.h"
#include "chrome/browser/web_applications/web_app.h"
#include "chrome/browser/web_applications/web_app_provider.h"
#include "chrome/browser/web_applications/web_app_registrar.h"
#include "chrome/browser/web_applications/web_app_sync_bridge.h"
#include "components/crx_file/id_util.h"
#include "components/sync/model/entity_change.h"
#include "components/sync/model/metadata_change_list.h"
#include "components/sync/protocol/entity_data.h"
#include "components/sync/protocol/entity_specifics.pb.h"
#include "extensions/browser/disable_reason.h"
#include "extensions/browser/extension_prefs.h"
#include "extensions/browser/extension_registrar.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/extension_system.h"
#include "extensions/browser/management_policy.h"
#include "extensions/browser/pending_extension_manager.h"
#include "extensions/common/extension.h"
#include "extensions/common/extension_urls.h"
namespace aegis::link {
namespace {
// 仅包含普通资料中用户自己安装的 Web 应用。云端恢复走 Chromium
// 同一套清单和来源校验。
ProfileResult Apps(Profile* profile, const base::DictValue& input) {
  auto* provider = web_app::WebAppProvider::GetForWebApps(profile);
  if (!provider || !provider->on_registry_ready().is_signaled())
    return base::unexpected("unavailable");
  auto& registrar = provider->registrar_unsafe();
  auto& bridge = provider->sync_bridge_unsafe();
  base::DictValue current;
  for (const auto& app : registrar.GetAppsIncludingStubs()) {
    if (!app.GetSources().Has(web_app::WebAppManagement::kUserInstalled) &&
        !app.IsSynced())
      continue;
    if (!app.start_url().SchemeIs(url::kHttpsScheme))
      continue;
    current.Set(app.app_id(),
                base::Base64Encode(web_app::CreateSyncEntityData(app)
                                       ->specifics.web_app()
                                       .SerializeAsString()));
  }
  if (!input.contains("value"))
    return base::Value(std::move(current));
  if (!input.FindDict("before") || current != *input.FindDict("before"))
    return base::unexpected("conflict");
  const auto* next = input.FindDict("value");
  if (!next)
    return base::unexpected("invalid");
  syncer::EntityChangeList changes;
  for (const auto [id, value] : *next) {
    if (const auto* old = current.Find(id); old && *old == value)
      continue;
    syncer::EntityData data;
    auto* web = data.specifics.mutable_web_app();
    std::string bytes;
    if (!value.is_string() || !base::Base64Decode(value.GetString(), &bytes) ||
        !web->ParseFromString(bytes) ||
        !GURL(web->start_url()).SchemeIs(url::kHttpsScheme) ||
        !bridge.IsEntityDataValid(data) || bridge.GetStorageKey(data) != id)
      return base::unexpected("invalid");
    if (!current.contains(id) && registrar.GetAppById(id))
      return base::unexpected("managed");
    data.name = web->name();
    changes.push_back(syncer::EntityChange::CreateUpdate(id, std::move(data)));
  }
  for (const auto [id, value] : current)
    if (!next->contains(id)) {
      // Chromium 只移除同步来源，其他安装来源继续由本机管理。
      if (registrar.GetAppById(id)->IsSynced())
        changes.push_back(
            syncer::EntityChange::CreateDelete(id, syncer::EntityData()));
    }
  if (!changes.empty() &&
      bridge.ApplyIncrementalSyncChanges(bridge.CreateMetadataChangeList(),
                                         std::move(changes)))
    return base::unexpected("unavailable");
  return base::Value(true);
}
// 只允许商店签名的预期类型，下载、审核、权限提示继续由 Chromium 安装器负责。
bool AllowExtension(const extensions::Extension* item,
                    content::BrowserContext*) {
  return item->is_extension() && item->from_webstore();
}
bool AllowTheme(const extensions::Extension* item, content::BrowserContext*) {
  return item->is_theme() && item->from_webstore();
}
void RequestStoreItem(Profile* profile, const std::string& id, bool theme) {
  auto* pending = extensions::PendingExtensionManager::Get(profile);
  if (pending->GetById(id))
    return;
  if (pending->AddFromSync(id, extension_urls::GetDefaultWebstoreUpdateUrl(),
                           base::Version(), theme ? AllowTheme : AllowExtension,
                           true)) {
    if (auto* updater = extensions::ExtensionUpdater::Get(profile))
      updater->CheckSoon();
  }
}
ProfileResult Extensions(Profile* profile, const base::DictValue& input) {
  auto* system = extensions::ExtensionSystem::Get(profile);
  auto* registry = extensions::ExtensionRegistry::Get(profile);
  auto* registrar = extensions::ExtensionRegistrar::Get(profile);
  if (!system || !system->is_ready() || !registry || !registrar)
    return base::unexpected("unavailable");
  base::DictValue current;
  for (const auto& ext : registry->GenerateInstalledExtensionsSet()) {
    if (!ext->is_extension() || !ext->from_webstore() ||
        ext->location() != extensions::mojom::ManifestLocation::kInternal ||
        (!registry->enabled_extensions().Contains(ext->id()) &&
         !registry->disabled_extensions().Contains(ext->id())))
      continue;
    base::DictValue row;
    row.Set("version", ext->version().GetString());
    row.Set("enabled", registry->enabled_extensions().Contains(ext->id()));
    current.Set(ext->id(), std::move(row));
  }
  if (!input.contains("value"))
    return base::Value(std::move(current));
  if (!input.FindDict("before") || current != *input.FindDict("before"))
    return base::unexpected("conflict");
  const auto* next = input.FindDict("value");
  if (!next)
    return base::unexpected("invalid");
  auto* prefs = extensions::ExtensionPrefs::Get(profile);
  for (const auto [id, value] : *next) {
    const auto* row = value.GetIfDict();
    if (!crx_file::id_util::IdIsValid(id) || !row ||
        !row->FindString("version") ||
        !base::Version(*row->FindString("version")).IsValid() ||
        !row->FindBool("enabled").has_value())
      return base::unexpected("invalid");
    if (registry->GetInstalledExtension(id) && !current.contains(id))
      return base::unexpected("managed");
  }
  bool pending = false;
  for (const auto [id, value] : *next) {
    const auto* ext = registry->GetInstalledExtension(id);
    if (!ext) {
      if (prefs->IsExternalExtensionUninstalled(id))
        return base::unexpected("managed");
      RequestStoreItem(profile, id, false);
      pending = true;
      continue;
    }
    if (!system->management_policy()->UserMayModifySettings(ext, nullptr))
      continue;
    const bool enabled = *value.GetDict().FindBool("enabled");
    if (enabled == registry->enabled_extensions().Contains(id))
      continue;
    if (!enabled)
      registrar->DisableExtension(
          id, {extensions::disable_reason::DISABLE_USER_ACTION});
    else if (prefs->GetDisableReasons(id) ==
             extensions::DisableReasonSet{
                 extensions::disable_reason::DISABLE_USER_ACTION})
      registrar->EnableExtension(id);
    else
      return base::unexpected("approval");
  }
  for (const auto [id, value] : current)
    if (!next->contains(id)) {
      auto* extension = registry->GetInstalledExtension(id);
      if (extension &&
          system->management_policy()->UserMayModifySettings(extension,
                                                             nullptr) &&
          !registrar->UninstallExtension(id, extensions::UNINSTALL_REASON_SYNC,
                                         nullptr))
        return base::unexpected("managed");
    }
  if (pending)
    return base::unexpected("approval");
  return base::Value(true);
}
ProfileResult Theme(Profile* profile, const base::DictValue& input) {
  auto* service = ThemeServiceFactory::GetForProfile(profile);
  if (!service || service->UsingPolicyTheme())
    return base::unexpected("managed");
  base::DictValue current;
  current.Set("scheme", static_cast<int>(service->GetBrowserColorScheme()));
  current.Set("system", service->UsingSystemTheme());
  current.Set("gray", service->GetIsGrayscale());
  if (auto color = service->GetUserColor())
    current.Set("color", base::NumberToString(*color));
  if (service->UsingAutogeneratedTheme())
    current.Set("generated",
                base::NumberToString(service->GetAutogeneratedThemeColor()));
  if (service->UsingExtensionTheme())
    current.Set("extension", service->GetThemeID());
  if (!input.contains("value"))
    return base::Value(std::move(current));
  if (!input.FindDict("before") || current != *input.FindDict("before"))
    return base::unexpected("conflict");
  const auto* next = input.FindDict("value");
  if (!next)
    return base::unexpected("invalid");
  auto scheme = next->FindInt("scheme");
  uint32_t color = 0, generated = 0;
  const auto* custom = next->FindString("color");
  const auto* automatic = next->FindString("generated");
  if (!scheme || *scheme < 0 || *scheme > 2 ||
      !next->FindBool("system").has_value() ||
      !next->FindBool("gray").has_value() ||
      (custom && !base::StringToUint(*custom, &color)) ||
      (automatic && !base::StringToUint(*automatic, &generated)))
    return base::unexpected("invalid");
  if (const auto* id = next->FindString("extension")) {
    const auto* ext =
        extensions::ExtensionRegistry::Get(profile)->GetInstalledExtension(*id);
    if (!crx_file::id_util::IdIsValid(*id))
      return base::unexpected("invalid");
    if (!ext) {
      RequestStoreItem(profile, *id, true);
      return base::unexpected("approval");
    }
    if (!ext->is_theme() || !ext->from_webstore() ||
        !extensions::ExtensionRegistry::Get(profile)
             ->enabled_extensions()
             .Contains(*id))
      return base::unexpected("approval");
    service->SetTheme(ext);
  } else if (custom)
    service->SetUserColor(color);
  else if (automatic)
    service->BuildAutogeneratedThemeFromColor(generated);
  else if (*next->FindBool("system"))
    service->UseSystemTheme();
  else
    service->UseDefaultTheme();
  service->SetIsGrayscale(*next->FindBool("gray"));
  service->SetBrowserColorScheme(
      static_cast<ThemeService::BrowserColorScheme>(*scheme));
  return base::Value(true);
}
}  // namespace
ProfileResult SoftwareData(Profile* profile,
                           std::string_view kind,
                           const base::DictValue& input) {
  if (kind == "apps")
    return Apps(profile, input);
  if (kind == "extensions")
    return Extensions(profile, input);
  if (kind == "themes")
    return Theme(profile, input);
  return base::unexpected("invalid");
}
}  // namespace aegis::link
