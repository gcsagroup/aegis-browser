// 保存本次可见的扩展列表；账号权属来自已解密的同步基线，卸载权限由 Chromium 决定。
#include "chrome/browser/ui/webui/aegis/link_signout_extensions.h"

#include <map>
#include "base/supports_user_data.h"
#include "base/time/time.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/extension_prefs.h"
#include "extensions/browser/extension_registrar.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/extension_system.h"
#include "extensions/browser/install_prefs_helper.h"
#include "extensions/browser/management_policy.h"
#include "extensions/common/extension.h"

namespace aegis::link {
namespace {
const char kSnapshotKey = 0;
struct Snapshot : base::SupportsUserData::Data {
  std::string account;
  std::map<std::string, base::Time> installations;
  bool remove = false;
};

// 组件、非商店扩展以及管理员要求保留的安装均不提供清理入口。
bool CanRemove(content::BrowserContext* context, const extensions::Extension& item) {
  auto* system = extensions::ExtensionSystem::Get(context);
  if (!system || !system->is_ready() || !item.is_extension() || !item.from_webstore() ||
      item.location() != extensions::mojom::ManifestLocation::kInternal)
    return false;
  auto* policy = system->management_policy();
  return policy && policy->UserMayModifySettings(&item, nullptr) &&
         !policy->MustRemainInstalled(&item, nullptr);
}
}  // namespace

base::ListValue PreviewSignoutExtensions(content::WebContents* contents,
                                         const std::string& account,
                                         const base::ListValue* ids) {
  auto snapshot = std::make_unique<Snapshot>();
  snapshot->account = account;
  base::ListValue names;
  auto* context = contents->GetBrowserContext();
  auto* registry = extensions::ExtensionRegistry::Get(context);
  auto* prefs = extensions::ExtensionPrefs::Get(context);
  if (ids && registry && prefs) {
    for (const auto& value : *ids) {
      const auto* id = value.GetIfString();
      const auto* item = id ? registry->GetInstalledExtension(*id) : nullptr;
      if (!item || !CanRemove(context, *item))
        continue;
      auto installed = extensions::GetFirstInstallTime(prefs, *id);
      if (!installed.is_null() && snapshot->installations.emplace(*id, installed).second)
        names.Append(item->name());
    }
  }
  contents->SetUserData(&kSnapshotKey, std::move(snapshot));
  return names;
}

bool SelectSignoutExtensions(content::WebContents* contents, const std::string& account,
                             bool remove) {
  auto* snapshot = static_cast<Snapshot*>(contents->GetUserData(&kSnapshotKey));
  if (snapshot)
    snapshot->remove = remove && snapshot->account == account;
  return !remove || (snapshot && snapshot->remove && !snapshot->installations.empty());
}

bool FinishSignoutExtensions(content::WebContents* contents, const std::string& account) {
  auto owned = contents->TakeUserData(&kSnapshotKey);
  auto* snapshot = static_cast<Snapshot*>(owned.get());
  if (!snapshot || !snapshot->remove)
    return true;
  if (snapshot->account != account)
    return false;
  auto* context = contents->GetBrowserContext();
  auto* registry = extensions::ExtensionRegistry::Get(context);
  auto* prefs = extensions::ExtensionPrefs::Get(context);
  auto* registrar = extensions::ExtensionRegistrar::Get(context);
  if (!registry || !prefs || !registrar)
    return false;
  bool complete = true;
  for (const auto& [id, installed] : snapshot->installations) {
    const auto* item = registry->GetInstalledExtension(id);
    if (!item)
      continue;
    // 弹窗打开后可能重装、换策略。由注册器清理扩展数据，绝不按路径自行删除。
    if (installed != extensions::GetFirstInstallTime(prefs, id) || !CanRemove(context, *item) ||
        !registrar->UninstallExtension(id, extensions::UNINSTALL_REASON_USER_INITIATED, nullptr))
      complete = false;
  }
  return complete;
}
}  // namespace aegis::link
