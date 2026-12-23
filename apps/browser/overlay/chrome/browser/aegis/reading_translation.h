// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_AEGIS_READING_TRANSLATION_H_
#define CHROME_BROWSER_AEGIS_READING_TRANSLATION_H_

#include <memory>

#include "base/callback_list.h"
#include "base/no_destructor.h"
#include "base/supports_user_data.h"
#include "base/time/time.h"
#include "build/build_config.h"
#include "chrome/browser/profiles/profile.h"
#if BUILDFLAG(IS_WIN)
#include "chrome/browser/aegis/question_panel.h"
#include "chrome/browser/ui/side_panel/side_panel_registry.h"
#endif
#include "chrome/browser/ui/side_panel/side_panel_ui.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/weak_document_ptr.h"
#include "content/public/browser/web_contents.h"
#include "url/gurl.h"

namespace aegis {

inline constexpr int kTranslateInReading = 40315;
inline constexpr int kReadCurrentPage = 40317;
inline constexpr char kPageTranslationPref[] = "aegis.page_translation_method";

inline bool CanTranslateInReading(content::WebContents* contents) {
  if (!contents || !Profile::FromBrowserContext(contents->GetBrowserContext())
                        ->IsRegularProfile()) {
    return false;
  }
  const GURL& url = contents->GetLastCommittedURL();
  return url.SchemeIsHTTPOrHTTPS() && !url.has_username() &&
         !url.has_password() && url.spec().size() <= 8192;
}

// 菜单只授权当前文档一次。侧栏已经打开时立即通知，冷启动时由 ShowUI 消费。
enum class PageAction { kAsk, kTranslate, kRead };

struct ReadingTranslationRequest final : base::SupportsUserData::Data {
  explicit ReadingTranslationRequest(content::WebContents* contents, PageAction action)
      : action(action),
        document(contents->GetPrimaryMainFrame()->GetWeakDocumentPtr()),
        url(contents->GetLastCommittedURL()),
        expires(base::TimeTicks::Now() + base::Seconds(30)) {}
  const PageAction action;
  content::WeakDocumentPtr document;
  GURL url;
  base::TimeTicks expires;
};

inline auto& PageTranslationRequests() {
  static base::NoDestructor<base::RepeatingCallbackList<void(BrowserWindowInterface*)>>
      requests;
  return *requests;
}

inline void OpenPageAction(content::WebContents* contents, PageAction action) {
  if (!CanTranslateInReading(contents)) return;
  auto* tab = tabs::TabInterface::MaybeGetFromContents(contents);
  if (!tab || !tab->IsActivated()) return;
  auto* browser = tab->GetBrowserWindowInterface();
  if (!browser) return;
  // 已译页面先提供还原。未翻译时再由侧栏选中默认方式。
  if (auto* panel = SidePanelUI::From(browser)) {
#if BUILDFLAG(IS_WIN)
    const auto entry = action == PageAction::kAsk ? AssistantEntry()
                                                 : SidePanelEntryId::kAegisReading;
    auto* registry = SidePanelRegistry::From(browser);
    if (!registry || !registry->GetEntryForKey(SidePanelEntryKey(entry))) {
      return;
    }
#else
    constexpr auto entry = SidePanelEntryId::kAegisAgent;
#endif
    contents->SetUserData(&PageTranslationRequests(),
                          std::make_unique<ReadingTranslationRequest>(contents, action));
    panel->Show(entry);
    PageTranslationRequests().Notify(browser);
  }
}

inline void TranslateInReading(content::WebContents* contents) {
  OpenPageAction(contents, PageAction::kTranslate);
}

}  // namespace aegis
#endif  // CHROME_BROWSER_AEGIS_READING_TRANSLATION_H_
