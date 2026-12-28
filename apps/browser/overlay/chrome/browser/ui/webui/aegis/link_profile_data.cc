// 原生资料访问。校验整份快照后才在 UI 线程更新当前个人资料的书签树。
#include "chrome/browser/ui/webui/aegis/link_profile_data.h"
#include "chrome/browser/ui/webui/aegis/link_collections.h"

#include <array>
#include <set>

#include "base/location.h"
#include "base/strings/utf_string_conversions.h"
#include "base/uuid.h"
#include "chrome/browser/bookmarks/bookmark_model_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/aegis/link_account.h"
#include "chrome/common/pref_names.h"
#include "components/bookmarks/browser/bookmark_model.h"
#include "components/bookmarks/browser/bookmark_uuids.h"
#include "components/bookmarks/common/bookmark_metrics.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"

namespace aegis::link {
namespace {
using bookmarks::BookmarkModel;
using bookmarks::BookmarkNode;

// 同步的是当前个人资料的三个用户根。策略书签、其他账号的旧专用目录均不属于这些数据。
using Ids = std::set<std::string>;
using Roots = std::array<std::pair<const char*, const BookmarkNode*>, 3>;
constexpr auto kSource = bookmarks::metrics::BookmarkEditSource::kOther;

const BookmarkNode* Lookup(BookmarkModel* model, const std::string& id) {
  const auto uuid = base::Uuid::ParseLowercase(id);
  if (!uuid.is_valid())
    return nullptr;
  return model->GetNodeByUuid(
      uuid, BookmarkModel::NodeTypeForUuidLookup::kLocalOrSyncableNodes);
}

bool ReadTree(const BookmarkNode* folder,
              base::ListValue& rows,
              const Ids& excluded,
              Ids& ids,
              unsigned depth) {
  if (depth > 128)
    return false;
  for (const auto& child : folder->children()) {
    const std::string id = child->uuid().AsLowercaseString();
    if (excluded.contains(id))
      continue;
    if (ids.size() >= 50000 || !ids.insert(id).second)
      return false;
    base::DictValue row;
    row.Set("id", id);
    row.Set("title", base::UTF16ToUTF8(child->GetTitle()));
    if (child->is_folder()) {
      base::ListValue nested;
      if (!ReadTree(child.get(), nested, excluded, ids, depth + 1))
        return false;
      row.Set("children", std::move(nested));
    } else {
      row.Set("url", child->url().spec());
    }
    rows.Append(std::move(row));
  }
  return true;
}

// 写入前核对整棵树与 UUID 归属，禁止用云端条目移动永久根或被排除的本机目录。
bool ValidTree(BookmarkModel* model,
               const base::ListValue& rows,
               const Ids& current,
               Ids& seen,
               unsigned depth) {
  if (depth > 128)
    return false;
  for (const auto& row : rows) {
    const auto* item = row.GetIfDict();
    if (!item)
      return false;
    const auto* id = item->FindString("id");
    const auto* title = item->FindString("title");
    const auto* url = item->FindString("url");
    const auto* children = item->FindList("children");
    if (!id || !base::Uuid::ParseLowercase(*id).is_valid() ||
        *id == bookmarks::kBannedUuidDueToPastSyncBug ||
        *id == bookmarks::kManagedNodeUuid || !title || title->size() > 65536 ||
        (!!url == !!children) || seen.size() >= 50000 ||
        !seen.insert(*id).second)
      return false;
    const auto* existing = Lookup(model, *id);
    if (existing &&
        (!current.contains(*id) || existing->is_folder() != !!children))
      return false;
    if (children) {
      if (!ValidTree(model, *children, current, seen, depth + 1))
        return false;
    } else if (!GURL(*url).is_valid()) {
      return false;
    }
  }
  return true;
}

// 父节点先于子节点移动。只有缺失节点才新建，保留原有
// ID、添加时间、图标和最近使用的文件夹。
void ApplyTree(BookmarkModel* model,
               const BookmarkNode* parent,
               const base::ListValue& rows) {
  size_t index = 0;
  for (const auto& entry : rows) {
    const auto& row = entry.GetDict();
    const auto& id = *row.FindString("id");
    const auto uuid = base::Uuid::ParseLowercase(id);
    const auto title = base::UTF8ToUTF16(*row.FindString("title"));
    const auto* children = row.FindList("children");
    const auto* node = Lookup(model, id);
    if (node) {
      // 先将目标前缀排好；此节点若在相同父目录，只可能已就位或位于目标之后。
      if (node->parent() != parent || parent->GetIndexOf(node) != index)
        model->Move(node, parent, index);
      if (node->GetTitle() != title)
        model->SetTitle(node, title, kSource);
      if (!children && node->url() != GURL(*row.FindString("url")))
        model->SetURL(node, GURL(*row.FindString("url")), kSource);
    } else if (children) {
      node =
          model->AddFolder(parent, index, title, nullptr, std::nullopt, uuid);
    } else {
      node = model->AddURL(parent, index, title, GURL(*row.FindString("url")),
                           nullptr, std::nullopt, uuid);
    }
    if (children)
      ApplyTree(model, node, *children);
    ++index;
  }
}

}  // namespace

base::expected<base::Value, const char*> ProfileData(
    Profile* profile,
    std::string_view account,
    std::string_view email,
    std::string_view collection,
    const base::DictValue& input) {
  PrefService* prefs = profile->GetPrefs();
  const auto* after = input.Find("value");
  const auto* before = input.Find("before");
  if (collection == "reading_list" || collection == "addresses" ||
      collection == "settings")
    return PersonalData(profile, collection, input);
  if (collection == "apps" || collection == "extensions" ||
      collection == "themes")
    return SoftwareData(profile, collection, input);
  if (collection == "preferences") {
    base::DictValue current;
    // 不假定所有平台的字号相同。默认值查询只读，供账号页识别本机自定义字号。
    if (input.FindBool("defaults").value_or(false)) {
      current.Set("defaultSize",
                  prefs->GetDefaultPrefValue(prefs::kWebKitDefaultFontSize)->Clone());
      current.Set("minimumSize",
                  prefs->GetDefaultPrefValue(prefs::kWebKitMinimumFontSize)->Clone());
      return base::Value(std::move(current));
    }
    current.Set("defaultSize",
                prefs->GetInteger(prefs::kWebKitDefaultFontSize));
    current.Set("minimumSize",
                prefs->GetInteger(prefs::kWebKitMinimumFontSize));
    if (!after)
      return base::Value(std::move(current));
    if (!before || !before->is_dict() || current != before->GetDict())
      return base::unexpected("conflict");
    if (!after->is_dict())
      return base::unexpected("invalid");
    auto normal = after->GetDict().FindInt("defaultSize");
    auto minimum = after->GetDict().FindInt("minimumSize");
    if (!normal || *normal < 1 || *normal > 100 || !minimum || *minimum < 0 ||
        *minimum > 100)
      return base::unexpected("invalid");
    if (!prefs->FindPreference(prefs::kWebKitDefaultFontSize)
             ->IsUserModifiable() ||
        !prefs->FindPreference(prefs::kWebKitMinimumFontSize)
             ->IsUserModifiable())
      return base::unexpected("managed");
    prefs->SetInteger(prefs::kWebKitDefaultFontSize, *normal);
    prefs->SetInteger(prefs::kWebKitMinimumFontSize, *minimum);
    return base::Value(true);
  }
  if (collection != "bookmark_tree")
    return base::unexpected("invalid");
  auto* model = BookmarkModelFactory::GetForBrowserContext(profile);
  if (!model || !model->loaded())
    return base::unexpected("folder");
  const Roots roots = {{{"bar", model->bookmark_bar_node()},
                        {"other", model->other_node()},
                        {"mobile", model->mobile_node()}}};
  Ids excluded;
  const auto& old_folders = prefs->GetDict(kFolders);
  for (const auto [key, value] : old_folders) {
    if (key != account && value.is_string())
      excluded.insert(value.GetString());
  }
  // 仅解开此账号的、由旧版本记录 UUID
  // 的默认目录；改过名字的目录保留为普通文件夹。
  if (const auto* old_id = old_folders.FindString(account)) {
    const auto* legacy = Lookup(model, *old_id);
    if (legacy && legacy->is_folder() && !model->is_permanent_node(legacy) &&
        legacy->parent() == model->bookmark_bar_node() &&
        legacy->GetTitle() == u"Aegis Link · " + base::UTF8ToUTF16(email)) {
      const auto* parent = legacy->parent();
      while (!legacy->children().empty()) {
        model->Move(legacy->children().front().get(), parent,
                    *parent->GetIndexOf(legacy));
      }
      model->Remove(legacy, kSource, FROM_HERE);
    }
    ScopedDictPrefUpdate(prefs, kFolders)->Remove(account);
  }
  Ids current_ids;
  base::DictValue current;
  for (const auto& [key, root] : roots) {
    base::ListValue rows;
    if (!ReadTree(root, rows, excluded, current_ids, 0))
      return base::unexpected("limit");
    current.Set(key, std::move(rows));
  }
  if (!after)
    return base::Value(std::move(current));
  if (!before || !before->is_dict() || before->GetDict() != current)
    return base::unexpected("conflict");
  if (!after->is_dict() || after->GetDict().size() != roots.size())
    return base::unexpected("invalid");
  Ids wanted;
  for (const auto& [key, root] : roots) {
    const auto* rows = after->GetDict().FindList(key);
    if (!rows || !ValidTree(model, *rows, current_ids, wanted, 0))
      return base::unexpected("invalid");
  }
  // 其他账号的旧资料可能嵌在普通目录下，先保护其父目录，拒绝可能连带删除的更新。
  for (const auto& id : excluded) {
    const auto* node = Lookup(model, id);
    for (auto* parent = node ? node->parent() : nullptr;
         parent && !model->is_permanent_node(parent);
         parent = parent->parent()) {
      if (!wanted.contains(parent->uuid().AsLowercaseString()))
        return base::unexpected("conflict");
    }
  }
  model->BeginExtensiveChanges();
  for (const auto& [key, root] : roots)
    ApplyTree(model, root, *after->GetDict().FindList(key));
  for (const auto& id : current_ids) {
    if (!wanted.contains(id)) {
      if (const auto* node = Lookup(model, id))
        model->Remove(node, kSource, FROM_HERE);
    }
  }
  model->EndExtensiveChanges();
  return base::Value(true);
}
}  // namespace aegis::link
