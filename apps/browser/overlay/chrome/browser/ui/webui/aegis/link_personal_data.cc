// 阅读清单、普通自动填充地址和浏览器设置使用 Chromium
// 的公开模型，保持策略和数据库通知生效。
#include "base/base64.h"
#include "base/location.h"
#include "chrome/browser/autofill/personal_data_manager_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/reading_list/reading_list_model_factory.h"
#include "chrome/browser/ui/webui/aegis/link_collections.h"
#include "chrome/common/pref_names.h"
#include "components/autofill/core/browser/data_manager/personal_data_manager.h"
#include "components/autofill/core/browser/webdata/addresses/autofill_profile_sync_util.h"
#include "components/bookmarks/common/bookmark_pref_names.h"
#include "components/prefs/pref_service.h"
#include "components/reading_list/core/reading_list_model.h"
#include "components/sync/protocol/entity_data.h"
#include "components/sync/protocol/entity_specifics.pb.h"
namespace aegis::link {
namespace {
// 只同步明确支持的用户外观和浏览行为偏好。站点授权、扩展权限和设备路径不属于此集合。
constexpr const char* kSettings[] = {
    prefs::kShowHomeButton, bookmarks::prefs::kShowBookmarkBar,
    prefs::kPromptForDownload, prefs::kEnableDoNotTrack,
    prefs::kWebKitDefaultFixedFontSize};
ProfileResult Settings(Profile* profile, const base::DictValue& input) {
  auto* prefs = profile->GetPrefs();
  base::DictValue current;
  // 首次关联时只比较白名单内的平台默认值，避免上传既有的用户偏好。
  const bool defaults = input.FindBool("defaults").value_or(false);
  for (auto* key : kSettings) {
    auto* pref = prefs->FindPreference(key);
    if (pref && pref->IsUserModifiable())
      current.Set(key, (defaults ? prefs->GetDefaultPrefValue(key)
                                 : pref->GetValue())->Clone());
  }
  if (defaults || !input.contains("value"))
    return base::Value(std::move(current));
  if (!input.FindDict("before") || current != *input.FindDict("before"))
    return base::unexpected("conflict");
  auto* next = input.FindDict("value");
  if (!next)
    return base::unexpected("invalid");
  for (const auto [key, val] : *next) {
    const bool supported =
        std::ranges::find(kSettings, key) != std::end(kSettings);
    if (!supported || (!val.is_bool() && !val.is_int()))
      return base::unexpected("invalid");
    if (const auto* pref = prefs->FindPreference(key);
        pref && pref->GetValue()->type() != val.type())
      return base::unexpected("invalid");
    if (val.is_int() && (val.GetInt() < 1 || val.GetInt() > 100))
      return base::unexpected("invalid");
  }
  for (const auto [key, val] : *next)
    if (current.contains(key))
      prefs->Set(key, val);
  return base::Value(true);
}
ProfileResult ReadingList(Profile* profile, const base::DictValue& input) {
  auto* model = ReadingListModelFactory::GetForBrowserContext(profile);
  if (!model || !model->loaded())
    return base::unexpected("unavailable");
  base::DictValue current;
  for (const auto& url : model->GetKeys()) {
    const auto entry = model->GetEntryByURL(url);
    if (!entry)
      return base::unexpected("conflict");
    base::DictValue row;
    row.Set("title", entry->Title());
    row.Set("read", entry->IsRead());
    current.Set(url.spec(), std::move(row));
  }
  if (!input.contains("value"))
    return base::Value(std::move(current));
  if (!input.FindDict("before") || current != *input.FindDict("before"))
    return base::unexpected("conflict");
  auto* next = input.FindDict("value");
  if (!next)
    return base::unexpected("invalid");
  for (const auto [key, val] : *next) {
    const auto* row = val.GetIfDict();
    if (!model->IsUrlSupported(GURL(key)) || !row ||
        !row->FindString("title") || !row->FindBool("read").has_value())
      return base::unexpected("invalid");
  }
  auto batch = model->BeginBatchUpdates();
  for (const auto [key, val] : *next) {
    const auto& row = val.GetDict();
    const GURL url(key);
    if (!current.contains(key))
      model->AddOrReplaceEntry(url, *row.FindString("title"),
                               reading_list::ADDED_VIA_SYNC, std::nullopt,
                               std::nullopt);
    else
      model->SetEntryTitleIfExists(url, *row.FindString("title"));
    model->SetReadStatusIfExists(url, *row.FindBool("read"));
  }
  for (const auto [key, val] : current)
    if (!next->contains(key))
      model->RemoveEntryByURL(GURL(key), FROM_HERE);
  return base::Value(true);
}
ProfileResult Addresses(Profile* profile, const base::DictValue& input) {
  auto* personal =
      autofill::PersonalDataManagerFactory::GetForBrowserContext(profile);
  if (!personal)
    return base::unexpected("unavailable");
  auto& manager = personal->address_data_manager();
  if (!manager.has_initial_load_finished() ||
      !manager.IsAutofillProfileEnabled() ||
      manager.IsAwaitingPendingAddressChanges())
    return base::unexpected("unavailable");
  base::DictValue current;
  using Address = autofill::AutofillProfile;
  for (auto* item :
       manager.GetProfilesByRecordType(Address::RecordType::kLocalOrSyncable)) {
    auto data = autofill::CreateEntityDataFromAutofillProfile(*item);
    if (!data)
      return base::unexpected("invalid");
    current.Set(item->guid(),
                base::Base64Encode(
                    data->specifics.autofill_profile().SerializeAsString()));
  }
  if (!input.contains("value"))
    return base::Value(std::move(current));
  if (!input.FindDict("before") || current != *input.FindDict("before"))
    return base::unexpected("conflict");
  const auto* next = input.FindDict("value");
  if (!next)
    return base::unexpected("invalid");
  std::vector<Address> changes;
  for (const auto [key, val] : *next) {
    if (const auto* old = current.Find(key); old && *old == val)
      continue;
    std::string bytes;
    sync_pb::AutofillProfileSpecifics row;
    if (!val.is_string() || !base::Base64Decode(val.GetString(), &bytes) ||
        !row.ParseFromString(bytes) || row.guid() != key ||
        !autofill::IsAutofillProfileSpecificsValid(row))
      return base::unexpected("invalid");
    if (manager.GetProfileByGUID(key) && !current.contains(key))
      return base::unexpected("conflict");
    changes.push_back(autofill::CreateAutofillProfileFromValidSpecifics(row));
  }
  for (const auto& row : changes) {
    if (current.contains(row.guid()))
      manager.UpdateProfile(row);
    else
      manager.AddProfile(row);
  }
  for (const auto [key, val] : current)
    if (!next->contains(key))
      manager.RemoveProfile(key);
  return base::Value(true);
}
}  // namespace
ProfileResult PersonalData(Profile* profile,
                           std::string_view kind,
                           const base::DictValue& input) {
  if (kind == "settings")
    return Settings(profile, input);
  if (kind == "reading_list")
    return ReadingList(profile, input);
  if (kind == "addresses")
    return Addresses(profile, input);
  return base::unexpected("invalid");
}
}  // namespace aegis::link
