// 仅同步当前普通个人资料的历史访问，不枚举窗口或标签页。删除按 URL 和精确访问时间定位。
#include "chrome/browser/ui/webui/aegis/link_history.h"
#include <algorithm>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/history/history_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "components/history/core/browser/history_backend.h"
#include "components/history/core/browser/history_service.h"
#include "components/history/core/common/pref_names.h"
#include "components/prefs/pref_service.h"
namespace aegis::link {
namespace {
// 双向仅接受普通网页，排除浏览器内部地址及内嵌凭据的 URL。
bool SyncURL(const GURL& url) {
  return url.is_valid() && url.SchemeIsHTTPOrHTTPS() && !url.has_username() &&
         !url.has_password();
}
}  // namespace
ProfileResult HistoryData(Profile* profile,
                          const base::DictValue& input,
                          const history::QueryResults& results,
                          base::CancelableTaskTracker* tracker) {
  auto* history = HistoryServiceFactory::GetForProfile(
      profile, ServiceAccessType::IMPLICIT_ACCESS);
  if (!history ||
      profile->GetPrefs()->GetBoolean(prefs::kSavingBrowserHistoryDisabled))
    return base::unexpected("managed");
  base::DictValue visits;
  for (const auto& row : results) {
    if (!SyncURL(row.url()))
      continue;
    auto time = row.visit_time().ToDeltaSinceWindowsEpoch().InMicroseconds();
    visits.Set(base::NumberToString(time) + " " + row.url().spec(),
               base::UTF16ToUTF8(row.title()));
  }
  if (!input.contains("value")) {
    base::DictValue current;
    current.Set("visits", std::move(visits));
    return base::Value(std::move(current));
  }
  const auto* before = input.FindDict("before");
  const auto* next = input.FindDict("value");
  if (!before || !before->FindDict("visits") ||
      *before->FindDict("visits") != visits)
    return base::unexpected("conflict");
  if (!next)
    return base::unexpected("invalid");
  auto parse = [](std::string_view key, GURL& url, base::Time& time) {
    size_t pos = key.find(' ');
    int64_t us;
    if (pos == std::string_view::npos ||
        !base::StringToInt64(key.substr(0, pos), &us) || us <= 0)
      return false;
    url = GURL(key.substr(pos + 1));
    time = base::Time::FromDeltaSinceWindowsEpoch(base::Microseconds(us));
    return SyncURL(url) && time <= base::Time::Now() + base::Minutes(5);
  };
  std::vector<history::ExpireHistoryArgs> removals;
  for (const auto [key, value] : *next) {
    GURL url;
    base::Time time;
    if (!value.is_string() || !parse(key, url, time))
      return base::unexpected("invalid");
  }
  for (const auto [key, value] : visits) {
    if (next->contains(key))
      continue;
    if (!profile->GetPrefs()->GetBoolean(prefs::kAllowDeletingBrowserHistory))
      return base::unexpected("managed");
    GURL url;
    base::Time time;
    if (!parse(key, url, time))
      return base::unexpected("invalid");
    history::ExpireHistoryArgs removal;
    removal.urls.insert(url);
    removal.begin_time = time;
    removal.end_time = time + base::Microseconds(1);
    removals.push_back(std::move(removal));
  }
  if (!removals.empty())
    history->ExpireHistory(removals, base::DoNothing(), tracker);
  struct Visit {
    GURL url;
    base::Time when;
    std::u16string title;
  };
  std::vector<Visit> selected;
  for (const auto [key, value] : *next) {
    if (visits.contains(key))
      continue;
    GURL url;
    base::Time time;
    parse(key, url, time);
    selected.push_back({std::move(url), time, base::UTF8ToUTF16(value.GetString())});
  }
  if (selected.empty())
    return base::Value(true);
  // 同一网址共用一个标题。新网址取本批最后一次访问的标题，保留所有访问时间。
  std::sort(selected.begin(), selected.end(),
            [](const Visit& a, const Visit& b) { return a.when > b.when; });
  // 预览不包括隐藏网址，且之后可能新增访问。在历史线程连续查重和写入，
  // 只在首次建行时附带标题，避免单独改标题时连带修改近期重定向链。
  history->ScheduleDBTaskForUI(base::BindOnce(
      [](std::vector<Visit> visits, history::HistoryBackend* backend,
         history::URLDatabase* db) {
        if (!db)
          return;
        for (auto& visit : visits) {
          if (!backend->CanAddURL(visit.url))
            continue;
          history::HistoryAddPageArgs args;
          args.url = visit.url;
          args.time = visit.when;
          args.visit_source = history::SOURCE_SYNCED;
          args.top_level_url = visit.url;
          args.frame_url = visit.url;
          if (!backend->GetURL(visit.url, nullptr))
            args.title = std::move(visit.title);
          backend->AddPage(args);
        }
      },
      std::move(selected)));
  return base::Value(true);
}
}  // namespace aegis::link
