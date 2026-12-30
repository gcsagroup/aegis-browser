// 两端统一使用 Chromium 偏好名作为加密字段名。仅同步用户可修改的全局选项，
// 不接受任意偏好路径、站点授权、设备路径、模型凭据或付款资料。
#include "chrome/browser/ui/webui/aegis/link_sync_settings.h"

#include <string_view>

#include "base/feature_list.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "chrome/browser/ui/safety_hub/safety_hub_prefs.h"
#include "chrome/browser/universal_optout/universal_optout_service_factory.h"
#include "chrome/common/aegis/pref_names.h"
#include "chrome/common/pref_names.h"
#include "components/autofill/core/common/autofill_prefs.h"
#include "components/bookmarks/common/bookmark_pref_names.h"
#include "components/payments/core/payment_prefs.h"
#include "components/prefs/pref_service.h"
#include "components/search_engines/template_url.h"
#include "components/search_engines/template_url_service.h"
#include "components/translate/core/browser/translate_pref_names.h"
#include "components/universal_optout/features.h"
#include "components/universal_optout/prefs.h"
#include "components/universal_optout/universal_optout_service.h"

#if BUILDFLAG(IS_ANDROID)
#include "base/android/device_info.h"
#include "chrome/browser/download/download_prompt_status.h"
#include "components/download/public/common/download_features.h"
#endif

namespace aegis::link {
namespace {

constexpr char kSearchEngine[] = "search.prepopulate_id";
constexpr const char* kSwitches[] = {
    ::prefs::kEnableDoNotTrack,
    ::prefs::kSearchSuggestEnabled,
    ::prefs::kCaretBrowsingEnabled,
    translate::prefs::kOfferTranslateEnabled,
    autofill::prefs::kAutofillProfileEnabled,
    autofill::prefs::kAutofillCreditCardEnabled,
    payments::kCanMakePaymentEnabled,
    safety_hub_prefs::kUnusedSitePermissionsRevocationEnabled,
};

// 防护设置必须走产品服务，直接改 Pref
// 会漏掉规则更新、后台任务和已有页面的通知。
struct Protection {
  const char* key;
  void (AegisService::*apply)(bool);
};

constexpr Protection kProtections[] = {
    {prefs::kTrackerBlockingEnabled, &AegisService::SetTrackerBlockingEnabled},
    {prefs::kPhishInterstitialEnabled,
     &AegisService::SetPhishInterstitialEnabled},
    {prefs::kFingerprintGuardEnabled,
     &AegisService::SetFingerprintGuardEnabled},
    {prefs::kMinerGuardEnabled, &AegisService::SetMinerGuardEnabled},
    {prefs::kFilterListAutoUpdateEnabled,
     &AegisService::SetFilterListAutoUpdateEnabled},
    {prefs::kLinkSanitizeEnabled, &AegisService::SetLinkSanitizeEnabled},
    {prefs::kCookieJanitorEnabled, &AegisService::SetCookieJanitorEnabled},
    {prefs::kCnameUncloakEnabled, &AegisService::SetCnameUncloakEnabled},
    {prefs::kBounceTrackingEnabled, &AegisService::SetBounceTrackingEnabled},
};

// 本地自定义、扩展和策略提供商不参与匹配，绝不根据远端指令安装引擎或导入模板。
bool Builtin(const TemplateURL* engine) {
  return engine && engine->prepopulate_id() > 0 &&
         engine->safe_for_autoreplace() && !engine->CreatedByPolicy() &&
         engine->type() == TemplateURL::NORMAL;
}

TemplateURL* Selectable(TemplateURLService* service, int id) {
  if (!service || !service->loaded() || id <= 0 ||
      !service->CanDefaultSearchProviderBeModifiedByUser() ||
      !Builtin(service->GetDefaultSearchProvider()))
    return nullptr;
  for (TemplateURL* engine : service->GetTemplateURLs()) {
    if (engine->prepopulate_id() == id && Builtin(engine) &&
        service->CanMakeDefault(engine))
      return engine;
  }
  return nullptr;
}

#if BUILDFLAG(IS_ANDROID)
// Android 桌面模式启用系统文件选择器时与 PC 共用布尔偏好，其余设备使用三态。
bool UsesDownloadDialog() {
  return !base::android::device_info::is_desktop() ||
         !base::FeatureList::IsEnabled(
             download::features::kEnableDownloadSaveAsSystemFileDialog);
}
#endif

// 与两端隐私设置使用相同的功能开关和资格服务。地区历史只是资格来源之一。
// 已失去资格时界面仍可让用户撤销本机选择，但不能再从云端自动开启。
bool CanSyncUniversalOptOut(Profile* profile) {
  if (!base::FeatureList::IsEnabled(
          universal_optout::features::kUniversalOptOut) ||
      !base::FeatureList::IsEnabled(
          universal_optout::features::kUniversalOptOutSettings))
    return false;
  auto* opt_out =
      universal_optout::UniversalOptOutServiceFactory::GetForProfile(profile);
  return opt_out && opt_out->IsEligible();
}

// 本机实际可写的快照同时是此次回写的权限边界。未注册、策略锁定的字段不作为删除上传。
base::DictValue Snapshot(Profile* profile,
                         AegisService* protection,
                         TemplateURLService* search,
                         bool defaults) {
  auto* service = profile->GetPrefs();
  base::DictValue result;
  auto read_writable_pref = [&](const char* key) -> const base::Value* {
    const auto* pref = service->FindPreference(key);
    if (!pref || !pref->IsUserModifiable())
      return nullptr;
    return defaults ? service->GetDefaultPrefValue(key) : pref->GetValue();
  };
  auto add = [&](const char* key) {
    if (const auto* value = read_writable_pref(key); value && value->is_bool())
      result.Set(key, value->GetBool());
  };
  for (const char* key : kSwitches)
    add(key);
  if (protection && protection->IsEnabled()) {
    for (const auto& item : kProtections)
      add(item.key);
  }
  if (CanSyncUniversalOptOut(profile))
    add(universal_optout::prefs::kUniversalOptOutEnabled);

  // 预加载的历史值 1 与标准模式 0 同义。只在实际模式改变时写入。
  if (const auto* mode = read_writable_pref(::prefs::kNetworkPredictionOptions);
      mode && mode->is_int() && mode->GetInt() >= 0 && mode->GetInt() <= 3) {
    result.Set(::prefs::kNetworkPredictionOptions,
               mode->GetInt() == 1 ? 0 : mode->GetInt());
  }
  if (search && search->loaded() && !defaults &&
      search->CanDefaultSearchProviderBeModifiedByUser()) {
    if (const auto* engine = search->GetDefaultSearchProvider();
        Builtin(engine))
      result.Set(kSearchEngine, engine->prepopulate_id());
  }

#if BUILDFLAG(IS_ANDROID)
  // 主页在 Java 侧还有独立开关。不能用桌面的默认值推断手机的用户选择。
  if (!defaults && read_writable_pref(::prefs::kShowHomeButton)) {
    if (auto state = AndroidHomeButtonForSync())
      result.Set(::prefs::kShowHomeButton, *state);
  }
  // 手机没有书签栏，平板独立使用设备偏好。仅桌面形态使用资料内的书签栏开关。
  if (base::android::device_info::is_desktop())
    add(bookmarks::prefs::kShowBookmarkBar);
#else
  add(::prefs::kShowHomeButton);
  add(bookmarks::prefs::kShowBookmarkBar);
  if (const auto* size = read_writable_pref(::prefs::kWebKitDefaultFixedFontSize);
      size && size->is_int() && size->GetInt() > 0 && size->GetInt() <= 100)
    result.Set(::prefs::kWebKitDefaultFixedFontSize, size->GetInt());
#endif

  // 受管下载目录可能强制静默保存，不能仅检查询问偏好自身。
  if (read_writable_pref(::prefs::kDownloadDefaultDirectory) &&
      read_writable_pref(::prefs::kPromptForDownload)) {
#if BUILDFLAG(IS_ANDROID)
    if (UsesDownloadDialog()) {
      const auto* status = read_writable_pref(::prefs::kPromptForDownloadAndroid);
      if (status && status->is_int() && status->GetInt() >= 0 &&
          status->GetInt() <
              static_cast<int>(DownloadPromptStatus::MAX_VALUE)) {
        result.Set(::prefs::kPromptForDownload,
                   status->GetInt() !=
                       static_cast<int>(DownloadPromptStatus::DONT_SHOW));
      }
      return result;
    }
#endif
    add(::prefs::kPromptForDownload);
  }
  return result;
}

// 只处理已通过全量校验且实际改变的字段，避免把本地默认值固化成用户覆盖值。
void Apply(PrefService* service,
           AegisService* protection,
           std::string_view key,
           const base::Value& value) {
  for (const auto& item : kProtections) {
    if (key == item.key) {
      (protection->*item.apply)(value.GetBool());
      return;
    }
  }
#if BUILDFLAG(IS_ANDROID)
  if (key == ::prefs::kShowHomeButton) {
    ApplySyncedAndroidHomeButton(value.GetBool());
    return;
  }
  if (key == ::prefs::kPromptForDownload && UsesDownloadDialog()) {
    // SHOW_INITIAL 的等效值为开启，未改变开关时不会消耗首次询问。
    auto status = value.GetBool() ? DownloadPromptStatus::SHOW_PREFERENCE
                                  : DownloadPromptStatus::DONT_SHOW;
    service->SetInteger(::prefs::kPromptForDownloadAndroid,
                        static_cast<int>(status));
    return;
  }
#endif
  service->Set(key, value);
}

}  // namespace

std::optional<base::DictValue> SyncSettings(Profile* profile,
                                            const base::DictValue& input) {
  if (!profile || profile->IsOffTheRecord())
    return std::nullopt;
  auto* service = profile->GetPrefs();
  auto* search = TemplateURLServiceFactory::GetForProfile(profile);
  if (input.contains("searchCandidate")) {
    base::DictValue response;
    response.Set(
        "available",
        Selectable(search, input.FindInt("searchCandidate").value_or(0)) !=
            nullptr);
    return response;
  }
  if (search && !search->loaded())
    search->Load();
  auto* protection = AegisServiceFactory::GetForProfile(profile);
  const bool defaults = input.FindBool("defaults").value_or(false);
  auto current = Snapshot(profile, protection, search, defaults);
  if (defaults || !input.contains("value"))
    return current;
  const auto* before = input.FindDict("before");
  const auto* next = input.FindDict("value");
  if (!before || current != *before || !next || next->size() != current.size())
    return std::nullopt;

  // 先核验所有键、类型和枚举，禁止前半批已生效才发现后半批含非法值。
  TemplateURL* selected = nullptr;
  for (const auto [key, value] : *next) {
    const auto* old = current.Find(key);
    if (!old || old->type() != value.type())
      return std::nullopt;
    if (*old == value || value.is_bool())
      continue;
    if (key == kSearchEngine) {
      selected = Selectable(search, value.GetInt());
      if (!selected)
        return std::nullopt;
    } else if (key == ::prefs::kNetworkPredictionOptions) {
      int mode = value.GetInt();
      if (mode != 0 && mode != 2 && mode != 3)
        return std::nullopt;
    } else if (key != ::prefs::kWebKitDefaultFixedFontSize ||
               value.GetInt() < 1 || value.GetInt() > 100) {
      return std::nullopt;
    }
  }
  if (input.FindBool("validate").value_or(false))
    return base::DictValue();
  if (selected)
    search->SetUserSelectedDefaultSearchProvider(selected);
  for (const auto [key, value] : *next) {
    if (key != kSearchEngine && *current.Find(key) != value)
      Apply(service, protection, key, value);
  }
  return base::DictValue();
}

}  // namespace aegis::link
