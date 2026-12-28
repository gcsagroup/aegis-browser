// Copyright 2026 GCSA
// 原生盾牌按当前文档管理本站操作；Windows x64 普通资料另展示订阅代理。

#include "chrome/browser/ui/views/toolbar/aegis_toolbar_button.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>

#include "base/containers/span.h"
#include "base/feature_list.h"
#include "base/auto_reset.h"
#include "base/callback_list.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/i18n/time_formatting.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "build/build_config.h"
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
#include "chrome/browser/ui/views/toolbar/aegis_proxy_menu.h"
#include "chrome/browser/ui/webui/aegis/link_login_tab.h"
#include "chrome/browser/ui/webui/aegis/link_subscription.h"
#include "chrome/common/aegis/link_account.h"
#endif
#include "base/task/single_thread_task_runner.h"
#include "base/timer/timer.h"
#include "chrome/browser/aegis/access/access_site_dev_allow_block_panel.h"
#include "chrome/browser/aegis/access/access_site_proxy_bubble_controller.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#include "chrome/browser/aegis/enhancements/enhancement_store.h"
#include "chrome/browser/aegis/enhancements/enhancement_tab_helper.h"
#include "chrome/browser/browser_process.h"
#include "ui/views/controls/button/checkbox.h"
#include "url/origin.h"
#if BUILDFLAG(IS_MAC)
#include <CoreFoundation/CFTimeZone.h>

#include "base/apple/scoped_cftyperef.h"
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "base/barrier_closure.h"
#include "base/memory/ref_counted.h"
#include "base/strings/sys_string_conversions.h"
#include "chrome/browser/aegis/access/access_build_channel.h"  // nogncheck
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "components/download/public/common/download_item.h"
#include "components/performance_manager/public/decorators/page_live_state_decorator.h"
#include "components/performance_manager/public/graph/page_node.h"
#include "components/performance_manager/public/performance_manager.h"
#include "content/public/browser/download_manager.h"
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "ui/views/controls/textfield/textfield.h"
#include "chrome/browser/aegis/aegis_city_presets.h"
#include "chrome/browser/aegis/access/access_account_refresh.h"
#include "chrome/browser/aegis/access/access_navigation_retry_tab_helper.h"
#include "chrome/browser/aegis/access/access_paid_site_mac.h"
#endif
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_commands.h"
#include "components/version_info/version_info.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/location_bar/location_bar_bubble_delegate_view.h"
#include "chrome/browser/ui/views/toolbar/aegis_shield_layout.h"
#include "chrome/common/webui_url_constants.h"
#include "components/content_settings/core/browser/host_content_settings_map.h"
#include "components/content_settings/core/browser/permission_settings_registry.h"
#include "components/content_settings/core/common/content_settings_utils.h"
#include "components/permissions/features.h"
#include "components/permissions/permission_actions_history.h"
#include "components/permissions/permission_decision_auto_blocker.h"
#include "components/permissions/permissions_client.h"
#include "components/vector_icons/vector_icons.h"
#include "content/public/browser/back_forward_cache.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/page_navigator.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/common/referrer.h"
#include "net/base/is_potentially_trustworthy.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/cursor/cursor.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/base/models/simple_combobox_model.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/color/color_id.h"
#include "ui/gfx/geometry/insets.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/bubble/bubble_dialog_delegate_view.h"
#include "ui/views/controls/button/button.h"
#include "ui/views/controls/button/md_text_button.h"
#include "ui/views/controls/combobox/combobox.h"
#include "ui/views/controls/button/toggle_button.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/scroll_view.h"
#include "ui/views/controls/throbber.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/style/typography.h"
#include "ui/views/view.h"
#include "ui/views/widget/widget.h"
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "base/strings/stringprintf.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/app/vector_icons/vector_icons.h"
#include "chrome/browser/ui/views/toolbar/aegis_city_art.h"
#include "ui/base/l10n/l10n_util.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/color_utils.h"
#include "ui/gfx/image/image.h"
#include "ui/views/background.h"
#include "ui/views/border.h"
#include "cc/paint/paint_flags.h"
#include "third_party/skia/include/core/SkColor.h"
#include "third_party/skia/include/core/SkPath.h"
#include "third_party/skia/include/core/SkPathBuilder.h"
#include "ui/events/event.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/point_f.h"
#endif

namespace {

#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
constexpr bool kUnifiedShield = true;
#else
constexpr bool kUnifiedShield = false;
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
constexpr bool kTabbedShield = true;
using aegis::FindPrivacyCity;
using aegis::kPrivacyCities;
using aegis::PrivacyCity;
// Windows x64 盾牌宽度上限为 360 DIP，窄窗口仍按可用空间收缩。
constexpr int kBubbleWidth =
    kUnifiedShield ? 360 : (BUILDFLAG(IS_WIN) ? 462 : 448);
#else
constexpr bool kTabbedShield = false;
constexpr int kBubbleWidth = 440;
#endif
constexpr int kSectionSpacing =
    kUnifiedShield ? aegis::shield::kSectionSpacing : 10;
constexpr base::TimeDelta kIntroDuration = base::Seconds(4);

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
std::u16string Copy(std::u16string_view chinese, std::u16string_view english,
                    std::u16string_view traditional);

struct StrictReloadTab {
  base::WeakPtr<BrowserWindowInterface> window;
  base::WeakPtr<content::WebContents> contents;
  GURL url;
};
using StrictReloadTabs = base::RefCountedData<std::vector<StrictReloadTab>>;

// 先检查全部相关标签；任何一页有未保存编辑、正在提交或含 POST 就保持原状。
scoped_refptr<StrictReloadTabs> CollectStrictReloadTabs(
    Profile* profile, const aegis::access::AccessSiteHost& host, std::u16string* reason) {
  auto result = base::MakeRefCounted<StrictReloadTabs>();
  const auto owns = [&](const GURL& url) {
    return aegis::access::ResolveTrustedNavigationHost(url).host == host;
  };
  if (auto* manager = profile->GetDownloadManager()) {
    content::DownloadManager::DownloadVector downloads;
    manager->GetAllDownloads(&downloads);
    manager->GetUninitializedActiveDownloadsIfAny(&downloads);
    for (const auto& item : downloads) {
      if (item->GetState() != download::DownloadItem::IN_PROGRESS && !item->CanResume())
        continue;
      if (owns(item->GetTabUrl()) ||
          (item->GetTabUrl().is_empty() && item->GetRequestInitiator() &&
           owns(item->GetRequestInitiator()->GetURL()))) {
        *reason = Copy(u"请先完成或取消本站已有的下载", u"Finish or cancel this site's existing download",
                       u"請先完成或取消本站已有的下載") + u" · " +
                  item->GetFileNameToReportUser().LossyDisplayName();
        return nullptr;
      }
    }
  }
  bool safe = true;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation([&](BrowserWindowInterface* window) {
    if (window->GetProfile() != profile) return true;
    auto* strip = window->GetTabStripModel();
    for (int i = 0; i < strip->count(); ++i) {
      auto* tab = strip->GetWebContentsAt(i);
      auto& history = tab->GetController();
      const auto* entry = history.GetLastCommittedEntry();
      const auto* pending = history.GetPendingEntry();
      const auto inherited = aegis::access::AccessNavigationRetryTabHelper::
          RequiredProxySourceForFrame(tab->GetPrimaryMainFrame());
      if ((!entry || !owns(entry->GetURL())) && !owns(inherited) &&
          (!pending || !owns(pending->GetURL()))) continue;
      using Media = performance_manager::PageLiveStateDecorator;
      const auto page = performance_manager::PerformanceManager::GetPrimaryPageNodeForWebContents(tab);
      if (!entry || pending || tab->HasUncommittedNavigationInPrimaryMainFrame()) {
        *reason = Copy(u"正在导航，请等页面加载完成后重试。", u"Navigation in progress. Wait for the page to load.",
                       u"正在導覽，請等頁面載入完成後重試。");
      } else if (entry->GetHasPostData()) {
        *reason = Copy(u"当前页面来自 POST 提交，请先转到普通页面。", u"This page resulted from a POST. Open a GET page first.",
                       u"目前頁面來自 POST 提交，請先轉到普通頁面。");
      } else if (!entry->GetURL().SchemeIsHTTPOrHTTPS()) {
        *reason = Copy(u"当前地址无法安全重新加载，请先打开本站网页。", u"Open a reloadable web page for this site first.",
                       u"目前位址無法安全重新載入，請先開啟本站網頁。");
      } else if (page && page->HadUserEdits()) {
        *reason = Copy(u"检测到页面编辑，请保存内容并重新加载此标签。", u"Save your page edits and reload this tab.",
                       u"偵測到頁面編輯，請儲存內容並重新載入此分頁。");
      } else if (!page && tab->NeedToFireBeforeUnload()) {
        *reason = Copy(u"页面请求离开确认，请先保存并关闭此标签。", u"This page requests confirmation before leaving. Save and close this tab.",
                       u"頁面要求離開確認，請先儲存並關閉此分頁。");
      } else if (Media::IsCapturingVideo(tab) || Media::IsCapturingAudio(tab) ||
                 Media::IsBeingMirrored(tab) || Media::IsCapturingWindow(tab) ||
                 Media::IsCapturingDisplay(tab)) {
        *reason = Copy(u"正在录制或共享，请先停止共享。", u"Recording or sharing is active. Stop capture in this tab first.",
                       u"正在錄製或共享，請先停止共享。");
      }
      if (!reason->empty()) {
        *reason = base::NumberToString16(i + 1) + u" · " + tab->GetTitle().substr(0, 80) +
                  u" — " + *reason;
        safe = false;
        return false;
      }
      result->data.push_back({window->GetWeakPtr(), tab->GetWeakPtr(), entry->GetURL()});
    }
    return true;
  });
  return safe ? result : nullptr;
}

// 使用同一标签位置和历史，新内容没有旧文档或旧连接。由策略 ACK 和替换完成共同放行 GET。
void DiscardStrictTabs(const scoped_refptr<StrictReloadTabs>& tabs) {
  for (auto& item : tabs->data) {
    if (!item.window || !item.contents) continue;
    auto* strip = item.window->GetTabStripModel();
    auto* old = item.contents.get();
    if (strip->GetIndexOfWebContents(old) == TabStripModel::kNoTab) continue;
    content::WebContents::CreateParams params(old->GetBrowserContext());
    params.initially_hidden = old->GetVisibility() == content::Visibility::HIDDEN;
    params.desired_renderer_state = content::WebContents::CreateParams::kNoRendererProcess;
    params.last_active_time = old->GetLastActiveTime();
    params.last_active_time_ticks = old->GetLastActiveTimeTicks();
    auto replacement = content::WebContents::Create(params);
    replacement->GetController().CopyStateFrom(&old->GetController(), /*needs_reload=*/false);
    old->AboutToBeDiscarded(replacement.get());
    replacement->SetWasDiscarded(true);
    item.contents = replacement->GetWeakPtr();
    auto retired = strip->DiscardWebContents(old, std::move(replacement));
    retired.reset();
    if (item.contents) item.contents->NotifyWasDiscarded();
  }
}

base::RepeatingClosure StrictTabsReady(const scoped_refptr<StrictReloadTabs>& tabs) {
  return base::BarrierClosure(2, base::BindOnce([](scoped_refptr<StrictReloadTabs> tabs) {
    for (const auto& item : tabs->data) {
      if (!item.contents || !item.window || !item.contents->WasDiscarded()) continue;
      auto& history = item.contents->GetController();
      const auto* entry = history.GetLastCommittedEntry();
      if (entry && entry->GetURL() == item.url && !entry->GetHasPostData() &&
          !history.GetPendingEntry() && !item.contents->HasUncommittedNavigationInPrimaryMainFrame())
        history.Reload(content::ReloadType::BYPASSING_CACHE, /*check_for_repost=*/true);
    }
  }, tabs));
}
#endif

struct ReadingTimeZone {
  const char* city;
  const char* id;
};

constexpr ReadingTimeZone kReadingTimeZones[] = {
    {"纽约 New York", "America/New_York"},
    {"芝加哥 Chicago", "America/Chicago"},
    {"丹佛 Denver", "America/Denver"},
    {"洛杉矶 Los Angeles", "America/Los_Angeles"},
    {"多伦多 Toronto", "America/Toronto"},
    {"墨西哥城 Mexico City", "America/Mexico_City"},
    {"圣保罗 Sao Paulo", "America/Sao_Paulo"},
    {"伦敦 London", "Europe/London"},
    {"巴黎 Paris", "Europe/Paris"},
    {"柏林 Berlin", "Europe/Berlin"},
    {"莫斯科 Moscow", "Europe/Moscow"},
    {"开罗 Cairo", "Africa/Cairo"},
    {"约翰内斯堡 Johannesburg", "Africa/Johannesburg"},
    {"迪拜 Dubai", "Asia/Dubai"},
    {"孟买 Mumbai", "Asia/Kolkata"},
    {"曼谷 Bangkok", "Asia/Bangkok"},
    {"新加坡 Singapore", "Asia/Singapore"},
    {"上海 Shanghai", "Asia/Shanghai"},
    {"香港 Hong Kong", "Asia/Hong_Kong"},
    {"台北 Taipei", "Asia/Taipei"},
    {"东京 Tokyo", "Asia/Tokyo"},
    {"首尔 Seoul", "Asia/Seoul"},
    {"悉尼 Sydney", "Australia/Sydney"},
    {"奥克兰 Auckland", "Pacific/Auckland"},
    {"檀香山 Honolulu", "Pacific/Honolulu"},
    {"协调世界时 UTC", "UTC"},
};

std::u16string FullSiteHost(const GURL& url) {
  std::string host(url.host());
  if (url.has_port()) {
    const std::string port(url.port());
    const bool omit = (url.SchemeIs("https") && port == "443") ||
                      (url.SchemeIs("http") && port == "80");
    if (!omit && !port.empty()) {
      host.push_back(':');
      host.append(port);
    }
  }
  return base::UTF8ToUTF16(host);
}

aegis::AegisService* ServiceForBrowser(BrowserWindowInterface* browser) {
  if (!browser) {
    return nullptr;
  }
  return aegis::AegisServiceFactory::GetForProfile(browser->GetProfile());
}

aegis::AegisService* ServiceForWebContents(
    BrowserWindowInterface* browser,
    content::WebContents* web_contents) {
  aegis::AegisService* service = ServiceForBrowser(browser);
  if (!service || !web_contents) {
    return nullptr;
  }
  Profile* source_profile =
      Profile::FromBrowserContext(web_contents->GetBrowserContext());
  return source_profile == browser->GetProfile() &&
                 service->IsInitializedForProfile(source_profile)
             ? service
             : nullptr;
}

bool UseChinese() {
  return g_browser_process &&
         base::StartsWith(g_browser_process->GetApplicationLocale(), "zh",
                          base::CompareCase::INSENSITIVE_ASCII);
}

std::u16string Copy(std::u16string_view chinese,
                    std::u16string_view english,
                    std::u16string_view traditional) {
  const auto& locale = g_browser_process->GetApplicationLocale();
  if (locale.starts_with("zh-TW") || locale.starts_with("zh-HK") ||
      locale.starts_with("zh-MO") || locale.starts_with("zh-Hant")) {
    return std::u16string(traditional);
  }
  return std::u16string(UseChinese() ? chinese : english);
}

std::u16string MapCoordinates(double latitude, double longitude) {
  return Copy(u"纬度 ", u"Latitude ", u"緯度 ") +
         base::UTF8ToUTF16(base::StringPrintf("%.4f", latitude)) +
         Copy(u"，经度 ", u", longitude ", u"，經度 ") +
         base::UTF8ToUTF16(base::StringPrintf("%.4f", longitude));
}

std::u16string DevAllowBlockStatusCopy(
    aegis::access::AccessDevAllowBlockStatusId id) {
  using Id = aegis::access::AccessDevAllowBlockStatusId;
  switch (id) {
    case Id::kPanelNotRegistered:
      return Copy(u"调试面板未注册", u"Debug panel not registered",
                  u"偵錯面板未註冊");
    case Id::kNoTrustedHost:
      return Copy(u"请先打开需要调试的网站",
                  u"Open a website to debug ALLOW / BLOCK",
                  u"請先開啟需要偵錯的網站");
    case Id::kOff:
      return Copy(u"DEV 预览：关闭", u"DEV preview: off", u"DEV 預覽：關閉");
    case Id::kAllowProxyIntent:
      return Copy(u"DEV 预览：ALLOW", u"DEV preview: ALLOW",
                  u"DEV 預覽：ALLOW");
    case Id::kBlockLocalRefuse:
      return Copy(u"DEV 预览：BLOCK", u"DEV preview: BLOCK",
                  u"DEV 預覽：BLOCK");
  }
  return Copy(u"DEV 预览：关闭", u"DEV preview: off", u"DEV 預覽：關閉");
}

std::u16string IntentStatusCopy(
    aegis::access::AccessSiteProxyIntentStatusId id) {
  using Id = aegis::access::AccessSiteProxyIntentStatusId;
  switch (id) {
    case Id::kNoTrustedSite:
      return Copy(u"请先打开需要设置的网站",
                  u"Open a website to configure site proxy",
                  u"請先開啟需要設定的網站");
    case Id::kOffBrowserDefault:
      return Copy(u"未使用本服务代理 · 使用浏览器原有连接",
                  u"Not using Access proxy · browser default connection",
                  u"未使用本服務代理 · 使用瀏覽器原有連線");
    case Id::kAllowNotConnected:
      return Copy(u"本站代理已开启 · 连接尚未就绪",
                  u"Site proxy on · connection not ready",
                  u"本站代理已開啟 · 連線尚未就緒");
    case Id::kAllowConnected:
      return Copy(u"本站代理已开启", u"Site proxy on", u"本站代理已開啟");
    case Id::kBlockLocalRefuse:
      return Copy(u"本站代理已本地拒绝", u"Site proxy blocked locally",
                  u"本站代理已本地拒絕");
  }
  return Copy(u"未使用本服务代理 · 使用浏览器原有连接",
              u"Not using Access proxy · browser default connection",
              u"未使用本服務代理 · 使用瀏覽器原有連線");
}

std::u16string ConnectionStatusCopy(
    aegis::access::AccessSiteProxyConnectionStatusId id) {
  using Id = aegis::access::AccessSiteProxyConnectionStatusId;
  switch (id) {
    case Id::kIdle:
      return Copy(u"连通：空闲", u"Connection: idle", u"連通：閒置");
    case Id::kConnecting:
      return Copy(u"连通：正在连接", u"Connection: connecting",
                  u"連通：正在連線");
    case Id::kReady:
      return Copy(u"连通：可用", u"Connection: ready", u"連通：可用");
    case Id::kUnavailable:
      return Copy(u"连通：不可用", u"Connection: unavailable",
                  u"連通：不可用");
  }
  return Copy(u"连通：不可用", u"Connection: unavailable", u"連通：不可用");
}

[[maybe_unused]] std::u16string EventKind(const std::string& kind) {
  if (kind == "block") {
    return Copy(u"拦截", u"Blocked", u"攔截");
  }
  if (kind == "param") {
    return Copy(u"参数清理", u"Cleaned parameters", u"引數清理");
  }
  if (kind == "cookie") {
    return Copy(u"Cookie 清理", u"Cleaned cookies", u"Cookie 清理");
  }
  if (kind == "bounce") {
    return Copy(u"跳转清理", u"Cleared bounce tracking", u"跳轉清理");
  }
  if (kind == "phish") {
    return Copy(u"疑似钓鱼（已拦截）", u"Suspected phishing (blocked)",
                u"疑似釣魚（已攔截）");
  }
  if (kind == "miner") {
    return Copy(u"挖矿风险（仅观察）", u"Mining risk (observe-only)",
                u"挖礦風險（僅觀察）");
  }
  return Copy(u"保护动作", u"Protection action", u"保護動作");
}

views::Label* AddLabel(
    views::View* parent,
    std::u16string text,
    int text_context = views::style::CONTEXT_DIALOG_BODY_TEXT) {
  auto label = std::make_unique<views::Label>(std::move(text), text_context);
  label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  label->SetMultiLine(true);
  label->SetAllowCharacterBreak(true);
  return parent->AddChildView(std::move(label));
}

std::unique_ptr<views::View> CreatePanel(
    int spacing = kUnifiedShield ? aegis::shield::kControlSpacing : 10) {
  auto panel = std::make_unique<views::View>();
  auto* layout = panel->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kVertical, gfx::Insets(), spacing));
  layout->set_cross_axis_alignment(
      views::BoxLayout::CrossAxisAlignment::kStretch);
  return panel;
}

// 分组共用弹窗的内容边界，用标题和组间距区分作用域。读屏仍可按组导航。
views::View* AddShieldSection(views::View* parent, const std::u16string& title) {
  auto* section = parent->AddChildView(CreatePanel());
  section->GetViewAccessibility().SetRole(ax::mojom::Role::kGroup);
  section->GetViewAccessibility().SetName(title);
  return section;
}

// 订阅只属于普通资料。私密窗口不能查询普通资料的节点、账号或域名匹配结果。
bool HasBrowserProxy(BrowserWindowInterface* browser) {
  return kUnifiedShield && browser->GetProfile()->IsRegularProfile();
}

std::u16string PanelTitle(BrowserWindowInterface* browser) {
  return HasBrowserProxy(browser)
             ? Copy(u"网站防护与代理", u"Site protection and proxy",
                    u"網站防護與代理")
             : Copy(u"当前网站", u"Current website", u"目前網站");
}

// 图标、悬浮提示、读屏与弹窗共用同一风险解释，不把防护动作数当作风险分数。
std::u16string ProcessedCount(int total) {
  return Copy(u"已处理 ", u"Processed ", u"已處理 ") +
         base::NumberToString16(total) + Copy(u" 项", u"", u" 項");
}

std::u16string ShieldMessage(aegis::ShieldStatus state, int total) {
  using State = aegis::ShieldStatus;
  std::u16string message;
  switch (state) {
    case State::kNeutral:
      return Copy(u"无本站防护状态", u"No site protection status",
                  u"無本站防護狀態");
    case State::kActive:
      message = Copy(u"保护已开启", u"Protection on", u"保護已開啟");
      break;
    case State::kLimited:
      message = Copy(u"部分防护已关闭", u"Some protections are off",
                     u"部分防護已關閉");
      break;
    case State::kStopped:
      message = Copy(u"本站防护已停止", u"Site protection is off",
                     u"本站防護已停止");
      break;
    case State::kMiner:
      message = Copy(u"挖矿风险（仅观察）", u"Mining risk (observe-only)",
                     u"挖礦風險（僅觀察）");
      break;
    case State::kWarning:
      message = Copy(u"浏览器安全警告", u"Browser security warning",
                     u"瀏覽器安全警告");
      break;
  }
  if (total > 0)
    message += u"  ·  " + ProcessedCount(total);
  return message;
}

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
// 使用原生按钮保留键盘、读屏和系统焦点，标签、状态与图标共用整个点击区域。
views::BoxLayout* Horizontal(views::View* parent, int gap, int height = 0,
                             int padding = 0) {
  auto* layout = parent->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kHorizontal, gfx::Insets::VH(0, padding), gap));
  layout->set_cross_axis_alignment(views::BoxLayout::CrossAxisAlignment::kCenter);
  layout->set_minimum_cross_axis_size(height);
  return layout;
}

views::ImageView* PanelIcon(views::View* parent, const gfx::VectorIcon& icon,
                            int size, ui::ColorId color = ui::kColorIconSecondary) {
  auto* image = parent->AddChildView(std::make_unique<views::ImageView>(
      ui::ImageModel::FromVectorIcon(icon, color, size)));
  image->SetCanProcessEventsWithinSubtree(false);
  image->GetViewAccessibility().SetIsIgnored(true);
  return image;
}

views::Label* PanelText(views::View* parent, const std::u16string& text,
                        int size, bool bold = false,
                        ui::ColorId color = ui::kColorLabelForeground) {
  auto* label = parent->AddChildView(std::make_unique<views::Label>(text));
  label->SetFontList(label->font_list().Derive(
      size - label->font_list().GetFontSize(), gfx::Font::NORMAL,
      bold ? gfx::Font::Weight::SEMIBOLD : gfx::Font::Weight::NORMAL));
  label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  label->SetEnabledColor(color);
  label->SetSubpixelRenderingEnabled(false);
  label->SetCanProcessEventsWithinSubtree(false);
  return label;
}

class SiteAction : public views::Button {
  METADATA_HEADER(SiteAction, views::Button)
 public:
  SiteAction(const std::u16string& name, base::RepeatingClosure action)
      : views::Button(std::move(action)) {
    GetViewAccessibility().SetIsLeaf(true);
    GetViewAccessibility().SetName(name);
    SetFocusBehavior(FocusBehavior::ALWAYS);
  }

  void SetTabSelected(bool selected) {
    GetViewAccessibility().SetRole(ax::mojom::Role::kTab);
    GetViewAccessibility().SetIsSelected(selected);
    tab_selected_ = selected;
  }

  bool OnKeyPressed(const ui::KeyEvent& event) override {
    if (!tab_selected_.has_value() ||
        (event.key_code() != ui::VKEY_LEFT && event.key_code() != ui::VKEY_RIGHT))
      return views::Button::OnKeyPressed(event);
    // tablist 的直属子视图均为选项卡，左右键循环切换。
    const auto& tabs = parent()->children();
    const size_t index = parent()->GetIndexOf(this).value();
    const size_t step = event.key_code() == ui::VKEY_RIGHT ? 1 : tabs.size() - 1;
    auto* next = static_cast<SiteAction*>(tabs[(index + step) % tabs.size()].get());
    next->NotifyClick(event);
    return true;
  }

  void SetScene(const std::string& city) {
    city_ = city;
    RefreshScene();
  }

  ui::Cursor GetCursor(const ui::MouseEvent&) override {
    return ui::mojom::CursorType::kHand;
  }

 private:
  void OnThemeChanged() override {
    views::Button::OnThemeChanged();
    RefreshScene();
  }
  void RefreshScene() {
    if (city_.empty() || !GetColorProvider())
      return;
    const bool dark = color_utils::IsDark(
        GetColorProvider()->GetColor(ui::kColorBubbleBackground));
    if (dark_ == dark)
      return;
    dark_ = dark;
    scene_ = gfx::Image::CreateFrom1xPNGBytes(
        aegis::shield::CityArt(city_, dark)).AsImageSkia();
    SchedulePaint();
  }

  void OnPaintBackground(gfx::Canvas* canvas) override {
    views::Button::OnPaintBackground(canvas);
    if (!scene_.isNull() && width() > 0 && height() > 0) {
      canvas->Save();
      canvas->ClipPath(SkPath::RRect(
          SkRect::MakeWH(width(), height() + 12), 12, 12), true);
      canvas->DrawImageInt(scene_, 0, 0, scene_.width(), scene_.height(),
                           0, 0, width(), height(), true);
      canvas->Restore();
    }
    if (GetState() == STATE_HOVERED || GetState() == STATE_PRESSED) {
      cc::PaintFlags flags;
      flags.setColor(GetColorProvider()->GetColor(ui::kColorSysStateHover));
      flags.setAntiAlias(true);
      canvas->DrawRoundRect(GetLocalBounds(), 9, flags);
    }
    if (tab_selected_.value_or(false)) {
      cc::PaintFlags line;
      line.setColor(GetColorProvider()->GetColor(ui::kColorSysPrimary));
      line.setAntiAlias(true);
#if BUILDFLAG(IS_WIN)
      const int w = 42;
#else
      const int w = std::max(24, width() - 28);
#endif
      canvas->DrawRoundRect(gfx::Rect((width() - w) / 2, height() - 3, w, 3), 2, line);
    }
  }
  std::optional<bool> tab_selected_;
  std::string city_;
  std::optional<bool> dark_;
  gfx::ImageSkia scene_;
};

BEGIN_METADATA(SiteAction)
END_METADATA

SiteAction* AddAction(views::View* parent, const std::u16string& name,
                      base::RepeatingClosure callback) {
  return parent->AddChildView(
      std::make_unique<SiteAction>(name, std::move(callback)));
}

class MapPinCanvas : public views::View {
  METADATA_HEADER(MapPinCanvas, views::View)
 public:
  using PickCallback = base::RepeatingCallback<void(double, double)>;

  MapPinCanvas(double latitude, double longitude, bool has_pin, PickCallback on_pick)
      : latitude_(latitude),
        longitude_(longitude),
        has_pin_(has_pin),
        on_pick_(std::move(on_pick)) {
    SetPreferredSize(gfx::Size(340, 190));
    GetViewAccessibility().SetName(Copy(u"地图", u"Map", u"地圖"));
  }

  double latitude() const { return latitude_; }
  double longitude() const { return longitude_; }
  bool has_pin() const { return has_pin_; }
  void set_readout(views::Label* readout) { readout_ = readout; }

  void OnPaint(gfx::Canvas* canvas) override {
    const gfx::Rect bounds = GetLocalBounds();
    canvas->FillRect(bounds, SkColorSetRGB(186, 214, 232));
    cc::PaintFlags grid;
    grid.setColor(SkColorSetARGB(80, 255, 255, 255));
    grid.setStrokeWidth(1);
    for (int lat = -60; lat <= 60; lat += 30) {
      const gfx::PointF from = Project(lat, -180, bounds);
      const gfx::PointF to = Project(lat, 180, bounds);
      canvas->DrawLine(from, to, grid);
    }
    for (int lng = -150; lng <= 150; lng += 30) {
      const gfx::PointF from = Project(90, lng, bounds);
      const gfx::PointF to = Project(-90, lng, bounds);
      canvas->DrawLine(from, to, grid);
    }
    cc::PaintFlags land;
    land.setColor(SkColorSetRGB(126, 168, 122));
    land.setAntiAlias(true);
    land.setStyle(cc::PaintFlags::kFill_Style);
    const MapPoint north_america[] = {
        {70, -165}, {72, -100}, {60, -65}, {47, -53}, {30, -82}, {25, -97},
        {18, -105}, {32, -117}, {48, -125}, {60, -145}, {70, -165}};
    const MapPoint south_america[] = {
        {12, -72}, {8, -60}, {-5, -35}, {-23, -42}, {-40, -62}, {-55, -70},
        {-45, -75}, {-15, -76}, {0, -80}, {12, -72}};
    const MapPoint europe[] = {
        {71, 28}, {60, 5}, {51, -5}, {43, -9}, {36, -6}, {36, 12}, {41, 28},
        {55, 30}, {70, 30}, {71, 28}};
    const MapPoint africa[] = {
        {32, -6}, {32, 32}, {12, 43}, {-10, 40}, {-34, 25}, {-34, 18},
        {5, 9}, {15, -17}, {32, -6}};
    const MapPoint asia[] = {
        {70, 40}, {50, 30}, {28, 35}, {8, 78}, {1, 104}, {22, 114}, {35, 140},
        {55, 142}, {70, 160}, {77, 100}, {70, 60}, {70, 40}};
    const MapPoint australia[] = {
        {-12, 131}, {-22, 114}, {-35, 116}, {-38, 145}, {-28, 153}, {-14, 142},
        {-12, 131}};
    const base::span<const MapPoint> rings[] = {
        north_america, south_america, europe, africa, asia, australia};
    for (const auto& ring : rings) {
      canvas->DrawPath(Ring(ring, bounds), land);
    }
    if (!has_pin_) {
      return;
    }
    const gfx::PointF marker_point = Project(latitude_, longitude_, bounds);
    cc::PaintFlags marker;
    marker.setAntiAlias(true);
    marker.setStyle(cc::PaintFlags::kFill_Style);
    marker.setColor(SkColorSetRGB(198, 40, 40));
    canvas->DrawCircle(marker_point, 7, marker);
    marker.setColor(SK_ColorWHITE);
    canvas->DrawCircle(marker_point, 3, marker);
  }

  bool OnMousePressed(const ui::MouseEvent& event) override {
    const gfx::Rect bounds = GetLocalBounds();
    if (bounds.width() <= 0 || bounds.height() <= 0) {
      return true;
    }
    longitude_ = std::clamp(event.x() * 360.0 / bounds.width() - 180.0, -180.0, 180.0);
    latitude_ = std::clamp(90.0 - event.y() * 180.0 / bounds.height(), -90.0, 90.0);
    has_pin_ = true;
    SchedulePaint();
    if (readout_) {
      readout_->SetText(MapCoordinates(latitude_, longitude_));
    }
    if (on_pick_) {
      on_pick_.Run(latitude_, longitude_);
    }
    return true;
  }

 private:
  struct MapPoint {
    double lat;
    double lng;
  };

  static gfx::PointF Project(double latitude, double longitude, const gfx::Rect& bounds) {
    return gfx::PointF(static_cast<float>((longitude + 180.0) / 360.0 * bounds.width()),
                       static_cast<float>((90.0 - latitude) / 180.0 * bounds.height()));
  }

  static SkPath Ring(base::span<const MapPoint> points, const gfx::Rect& bounds) {
    SkPathBuilder path;
    bool first = true;
    for (const auto& point : points) {
      const gfx::PointF projected = Project(point.lat, point.lng, bounds);
      if (first) {
        path.moveTo(projected.x(), projected.y());
        first = false;
      } else {
        path.lineTo(projected.x(), projected.y());
      }
    }
    path.close();
    return path.detach();
  }

  double latitude_;
  double longitude_;
  bool has_pin_;
  PickCallback on_pick_;
  raw_ptr<views::Label> readout_ = nullptr;
};

BEGIN_METADATA(MapPinCanvas)
END_METADATA
#endif

// 面板始终绑定打开时的文档；切换标签或导航后关闭，避免操作落到别的网页。
class AegisPageBubble : public LocationBarBubbleDelegateView {
  METADATA_HEADER(AegisPageBubble, LocationBarBubbleDelegateView)
 public:
  AegisPageBubble(AegisToolbarButton* anchor,
                  BrowserWindowInterface* browser,
                  aegis::PagePrivacySummary summary)
      : LocationBarBubbleDelegateView(views::BubbleAnchor(anchor),
            browser->GetTabStripModel()->GetActiveWebContents(), true),
        browser_(browser), summary_(std::move(summary)),
        source_(browser->GetTabStripModel()->GetActiveWebContents()->GetWeakPtr()) {
    SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));
    address_ = source_->GetLastCommittedURL();
    const auto title = PanelTitle(browser_);
    SetAccessibleTitle(title);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    const bool site = address_.SchemeIsHTTPOrHTTPS();
    SetShowCloseButton(!site);
    set_margins(site ? gfx::Insets() : gfx::Insets(16));
    if (!site)
      SetTitle(title);
#else
    SetTitle(title);
    SetShowCloseButton(true);
    set_margins(gfx::Insets::VH(16, 18));
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    site_width_ = std::min(kBubbleWidth, std::max(220, anchor->GetWidget()->GetSize().width() - 24));
    set_fixed_width(site_width_);
#else
    set_fixed_width(kBubbleWidth);
#endif
    if (auto* helper = Helper()) {
      document_ = aegis::EnhancementField(helper->Snapshot(), "document");
      tab_ = aegis::EnhancementField(helper->Snapshot(), "id");
    }
  }
  ~AegisPageBubble() override {
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    quota_visibility_.RunAndReset();
#endif
  }

 private:
  aegis::EnhancementTabHelper* Helper() const {
    return source_ ? aegis::EnhancementTabHelper::FromWebContents(source_.get()) : nullptr;
  }
  bool Valid() const {
    return source_ && browser_->GetTabStripModel()->GetActiveWebContents() == source_.get() &&
           source_->GetLastCommittedURL() == address_ &&
           (!Helper() || aegis::EnhancementField(Helper()->Snapshot(), "document") == document_);
  }
  void Init() override {
    SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kVertical));
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    if (address_.SchemeIsHTTPOrHTTPS())
      header_ = AddChildView(CreatePanel(0));
#endif
    auto scroll = std::make_unique<views::ScrollView>();
    scroll->SetHorizontalScrollBarMode(views::ScrollView::ScrollBarMode::kDisabled);
    if (kUnifiedShield) {
      // 外层不显示滑块，也不占用开关右侧的空间；滚轮和焦点移入仍可滚动内容。
      scroll->SetVerticalScrollBarMode(
          views::ScrollView::ScrollBarMode::kHiddenButEnabled);
    }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    if (header_) {
      site_scroll_ = scroll.get();
      scroll->ClipHeightTo(0, 490);
    } else
#endif
      scroll->ClipHeightTo(80, 660);
    body_ = scroll->SetContents(CreatePanel(
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
        address_.SchemeIsHTTPOrHTTPS() ? 0 :
#endif
        kSectionSpacing));
    AddChildView(std::move(scroll));
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    if (header_) {
      footer_ = AddChildView(CreatePanel(0));
      footer_->SetBackground(views::CreateSolidBackground(ui::kColorBubbleFooterBackground));
      footer_->SetBorder(views::CreateEmptyBorder(gfx::Insets::VH(5, 12)));
      AppendShortcuts(footer_);
    }
#endif
    Build();
#if BUILDFLAG(IS_MAC) || (BUILDFLAG(IS_WIN) && !defined(ARCH_CPU_X86_64))
    if (auto* controller = AccessBubble()) {
      controller->ReadConfiguredNodeId(base::BindOnce(
          [](base::WeakPtr<AegisPageBubble> bubble, std::string id) {
            if (!bubble || !bubble->Valid()) return;
            bubble->configured_node_id_ = std::move(id);
            bubble->RefreshSoon();
          }, weak_.GetWeakPtr()));
    }
#endif
    timer_.Start(FROM_HERE, base::Milliseconds(500), this, &AegisPageBubble::Poll);
  }
  void Poll() {
    if (!Valid()) {
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
      quota_visibility_.RunAndReset();
#endif
      if (GetWidget()) GetWidget()->Close();
      return;
    }
    auto* store = aegis::EnhancementStore::Get(browser_->GetProfile());
    const auto snapshot = Helper() ? Helper()->Snapshot() : base::DictValue();
    const int revision = store->state().FindInt("revision").value_or(0);
    if (store->ready() != store_ready_ || store->error() != store_error_) {
      Build();
      return;
    }
    if (auto* service = ServiceForWebContents(browser_, source_.get())) {
      auto current = service->GetPageSummary(source_.get());
      if (current.paused != summary_.paused ||
          current.total != summary_.total ||
          current.phishing != summary_.phishing ||
          current.fingerprint_configured != summary_.fingerprint_configured ||
          current.miner_alerts != summary_.miner_alerts) {
        summary_ = std::move(current);
        Build();
        return;
      }
    }
    auto* access = aegis::access::AccessSiteProxyBubbleController::Get(
        browser_->GetProfile());
    const uint64_t access_revision = access ? access->state_revision() : 0;
    const auto access_snapshot = access
        ? std::make_optional(access->SnapshotForCommittedUrl(address_)) : std::nullopt;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    if (InheritedProxy(access) != inherited_proxy_) {
      Build();
      return;
    }
#endif
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
    if (HasBrowserProxy(browser_) && !RequiresSiteProxy()) {
      auto state = ProxyState();
      if (proxy_state_ != state) {
        if (!proxy_panel_ || !proxy_panel_->GetVisible()) {
          const auto previous = ProxySummary();
          proxy_state_ = std::move(state);
          if (IsHome() && ProxySummary() != previous) {
            Build();
            return;
          }
        } else if (aegis::link::UpdateLatencyOnly(proxy_panel_, proxy_state_, state)) {
          proxy_state_ = std::move(state);
        } else {
          Build();
          return;
        }
      }
    }
#elif BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    const auto paid_state = access_snapshot && access_snapshot->has_trusted_site
        ? aegis::access::AccountNodeForSite(browser_->GetProfile(), access_snapshot->host.value)
        : aegis::access::AccountNodeStatus::kOff;
    if (paid_state != paid_status_) { Build(); return; }
    UpdateQuotaVisibility();
    PaintQuota();
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    // Windows x64 的订阅面板单独刷新，磁盘状态和预览有效期仍跟随当前资料。
    if (expanded_.contains("core-logs") && access && access->CanViewCoreLogs() &&
        (log_disk_status_ != access->core_logs()->disk_status() ||
         log_view_version_ != access->core_logs()->view_version())) {
      Build();
      return;
    }
#endif
    if (revision != revision_ || snapshot != snapshot_ ||
        access_revision != access_revision_ || access_snapshot != access_snapshot_) Build();
  }
  void RefreshSoon() {
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&AegisPageBubble::Build, weak_.GetWeakPtr()));
  }
  void Button(views::View* parent, std::u16string title, base::RepeatingClosure action) {
    auto* button = parent->AddChildView(std::make_unique<views::MdTextButton>(
        std::move(action), std::move(title)));
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    button->SetCornerRadius(9);
    button->SetStrokeColorOverride(ui::kColorSeparator);
#endif
  }
  void Toggle(views::View* parent, std::u16string title, bool value,
              base::RepeatingClosure action, std::u16string hint = {}, bool enabled = true) {
    if (kTabbedShield) {
      // 说明与开关共用一行。读屏只聚焦具名开关，长标题保留悬浮全文。
      auto* row = parent->AddChildView(std::make_unique<views::View>());
      auto* layout = row->SetLayoutManager(std::make_unique<views::BoxLayout>(
          views::BoxLayout::Orientation::kHorizontal,
          gfx::Insets::VH(3, 4), 6));
      auto* label = row->AddChildView(std::make_unique<views::Label>(title));
      label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
      label->SetTooltipText(hint.empty() ? title : hint);
      label->SetMultiLine(true);
      label->GetViewAccessibility().SetIsIgnored(true);
      layout->SetFlexForView(label, 1);
      auto* toggle = row->AddChildView(
          std::make_unique<views::ToggleButton>(std::move(action)));
      toggle->SetIsOn(value);
      toggle->SetEnabled(enabled);
      toggle->GetViewAccessibility().SetName(title);
      if (!hint.empty()) {
        toggle->SetTooltipText(hint);
        toggle->GetViewAccessibility().SetDescription(hint);
      }
      return;
    }
    auto checkbox = std::make_unique<views::Checkbox>(std::move(title), std::move(action));
    checkbox->SetChecked(value);
    checkbox->SetEnabled(enabled);
    parent->AddChildView(std::move(checkbox));
  }
  void Expand(const std::string& key) {
    if (!expanded_.erase(key)) expanded_.insert(key);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    if (key == "core-logs") {
      log_share_confirmation_.reset();
      log_clear_requested_ = false;
    }
#endif
    RefreshSoon();
  }
  void Mutate(base::DictValue request, bool keep_open = false) {
    if (!Valid()) return;
    aegis::EnhancementStore::Get(browser_->GetProfile())->Mutate(
        request, base::BindOnce([](base::WeakPtr<AegisPageBubble> self,
                                   bool keep_open, std::string error) {
          if (!self || !self->Valid()) return;
          if (kUnifiedShield && error.empty()) {
            self->notice_.clear();
            self->ApplySiteChange(keep_open);
            return;
          }
          self->notice_ = error.empty()
              ? Copy(u"已保存，重新加载后生效。", u"Saved. Reload to apply.", u"已儲存，重新載入後生效。")
              : base::UTF8ToUTF16(error);
          self->RefreshSoon();
        }, weak_.GetWeakPtr(), keep_open));
  }
  void SetSiteRuleFlag(std::string key, bool value) {
    if (!Valid()) return;
    auto* store = aegis::EnhancementStore::Get(browser_->GetProfile());
    // 快捷开关只写当前精确来源；不意外改变父域名已有的子域规则。
    if (!store->ready() || !store->error().empty()) return;
    const auto* saved = store->Rule(address_);
    base::DictValue rule = saved ? saved->Clone() : base::DictValue();
    const auto origin = url::Origin::Create(address_).Serialize();
    const bool exact = saved && aegis::EnhancementField(*saved, "origin") == origin;
    if (!exact) rule.Set("subdomains", false);
    rule.Set("origin", origin);
    for (const auto* field : {"menu", "copy", "debug", "subdomains", "disabled"})
      if (!rule.FindBool(field)) rule.Set(field, false);
    rule.Set(key, value);
    // 对精确来源校验写入基线，避免并发保存时覆盖其他选项。
    Mutate(base::DictValue().Set("op", "site-save")
               .Set("expected", exact ? base::Value(saved->Clone()) : base::Value())
               .Set("rule", std::move(rule)), /*keep_open=*/key == "disabled");
  }
  void SiteScript(std::string id) {
    if (!Valid()) return;
    const auto* script = aegis::EnhancementStore::Get(browser_->GetProfile())->Script(id);
    if (!script || !script->FindBool("enabled").value_or(false)) return;
    Mutate(base::DictValue().Set("op", "script-site").Set("id", id)
               .Set("revision", script->FindInt("revision").value_or(0))
               .Set("origin", url::Origin::Create(address_).Serialize())
               .Set("enabled", aegis::EnhancementStore::PausedAt(*script, address_)));
  }
  void Menu(std::string id) {
    if (!Valid() || !Helper()) return;
    Helper()->RunMenu(id, base::BindOnce([](base::WeakPtr<AegisPageBubble> self, base::DictValue result) {
      if (!self || !self->Valid()) return;
      const auto error = aegis::EnhancementField(result, "error");
      self->notice_ = !error.empty() ? base::UTF8ToUTF16(error)
          : result.FindDictByDottedPath("result.exceptionDetails")
              ? Copy(u"脚本命令执行失败，请查看详情。", u"Script command failed. See details.", u"腳本命令執行失敗，請查看詳情。")
              : Copy(u"已调用脚本命令，请检查页面。", u"Command called. Check the page.", u"已呼叫腳本命令，請檢查頁面。");
      self->RefreshSoon();
    }, weak_.GetWeakPtr()));
  }
  void OpenDetails() {
    if (!Valid()) return;
    source_->OpenURL(content::OpenURLParams(GURL("chrome://aegis/?workspace=protection"),
        content::Referrer(), WindowOpenDisposition::kNewForegroundTab,
        ui::PAGE_TRANSITION_LINK, false), {});
    if (GetWidget()) GetWidget()->Close();
  }
#if BUILDFLAG(IS_MAC)
  void OpenAccessOptions() {
    if (!Valid() || !browser_->GetProfile()->IsRegularProfile() ||
        !aegis::access::CanUseAccessOptionsForCurrentBuild(
            aegis_access::AccessOptionsOperation::kPage)) {
      return;
    }
    source_->OpenURL(
        content::OpenURLParams(GURL("chrome://aegis/access-options"),
                               content::Referrer(),
                               WindowOpenDisposition::kNewForegroundTab,
                               ui::PAGE_TRANSITION_LINK, false),
        {});
    if (GetWidget()) {
      GetWidget()->Close();
    }
  }
  void UsePreparedTestProfile() {
    if (!Valid()) return;
    auto* controller = AccessBubble();
    if (!controller) return;
    const auto snap = controller->SnapshotForCommittedUrl(address_);
    if (snap.has_trusted_site && snap.toggle_enabled)
      controller->RequestTestProfileForSite(snap.host);
    RefreshSoon();
  }

#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  void ToggleStrictSiteProxy(std::optional<std::string> group) {
    if (!Valid()) return;
    auto* controller = AccessBubble();
    if (!controller) return;
    const auto host = aegis::access::ResolveTrustedNavigationHost(address_).host;
    if (!host) return;
    if (group) {
      ActivateStrictProxy(*host, base::BindOnce(
          &aegis::access::AccessSiteProxyBubbleController::SetStrictSiteProxy,
          base::Unretained(controller), *host, group));
      return;
    }
    controller->SetStrictSiteProxy(*host, std::nullopt, CaptureSiteProxyReload());
    RefreshSoon();
  }

  void ActivateStrictProxy(const aegis::access::AccessSiteHost& host,
                           base::OnceCallback<bool(base::OnceClosure)> save) {
    strict_notice_.clear();
    auto tabs = CollectStrictReloadTabs(browser_->GetProfile(), host, &strict_notice_);
    if (!tabs) {
      RefreshSoon();
      return;
    }
    auto resume = StrictTabsReady(tabs);
    if (!std::move(save).Run(base::BindOnce(resume))) {
      strict_notice_ = Copy(u"未保存。请检查 HTTPS 地址，或等当前节点切换完成后重试。",
                            u"Could not save. Check the HTTPS address or wait for the current change to finish.",
                            u"未儲存。請檢查 HTTPS 位址，或等目前節點切換完成後重試。");
      RefreshSoon();
      return;
    }
    expanded_.erase("strict-endpoint");
    strict_endpoint_field_ = nullptr;
    strict_endpoint_draft_.reset();
    strict_notice_.clear();
    // 替换当前标签可能同步关闭气泡。此后仅使用独立于气泡的对象。
    DiscardStrictTabs(tabs);
    resume.Run();
  }

  // 当前页可能由绑定了指定代理的其他站点打开，沿用发起页的绑定。
  std::optional<aegis::access::AccessSiteProxyBubbleSnapshot> InheritedProxy(
      aegis::access::AccessSiteProxyBubbleController* controller) const {
    if (!controller || !browser_->GetProfile()->IsRegularProfile() ||
        !address_.SchemeIsHTTPOrHTTPS())
      return std::nullopt;
    const auto inherited = aegis::access::AccessNavigationRetryTabHelper::
        RequiredProxySourceForFrame(source_->GetPrimaryMainFrame());
    if (!inherited.is_valid() || inherited.host() == address_.host())
      return std::nullopt;
    auto owner = controller->SnapshotForCommittedUrl(inherited);
    if (!owner.strict_group) return std::nullopt;
    return owner;
  }

  bool RequiresSiteProxy() const {
    return inherited_proxy_ || (access_snapshot_ && access_snapshot_->strict_group);
  }

  void AppendStrictSiteProxy(views::View* parent) {
    if (inherited_proxy_) {
      const auto& owner = *inherited_proxy_;
      AddLabel(parent, Copy(u"此页面沿用发起网站的指定代理", u"This page uses its originating site's proxy",
                            u"此頁面沿用發起網站的指定代理") + u" · " +
                       base::UTF8ToUTF16(owner.host.value));
      if (owner.strict_last_proxy_error || !owner.strict_binding_ready)
        AddLabel(parent, Copy(u"指定代理连接未就绪，受保护请求将被阻止。",
                              u"The bound proxy is unavailable. Protected requests are blocked.",
                              u"指定代理連線尚未就緒，受保護請求將被阻止。"));
      return;
    }
    if (!browser_->GetProfile()->IsRegularProfile() ||
        !access_snapshot_ || !access_snapshot_->has_trusted_site) return;
    const auto& snap = *access_snapshot_;
    const bool enabled = snap.strict_group.has_value();
#if BUILDFLAG(IS_WIN)
    const bool can_edit = aegis::access::CanUseFixedHttpsProxyForCurrentBuild();
    if (!enabled && !can_edit) return;
#else
    const bool can_edit = true;
#endif
    auto* row = CityRow(parent, 375);
    auto* mode = row->AddChildView(CreatePanel(0));
    StretchCityItem(row, mode);
    Toggle(mode, Copy(u"必须使用指定代理", u"Require proxy", u"必須使用指定代理"), enabled,
           enabled || snap.selectable_strict_group
               ? base::BindRepeating(&AegisPageBubble::ToggleStrictSiteProxy,
                                     base::Unretained(this), snap.selectable_strict_group)
               : base::BindRepeating(&AegisPageBubble::Expand, base::Unretained(this),
                                     "strict-endpoint"));
    if (can_edit)
      CityButton(row, Copy(u"指定 HTTPS 代理", u"HTTPS proxy", u"指定 HTTPS 代理"),
                 base::BindRepeating(&AegisPageBubble::Expand, weak_.GetWeakPtr(), "strict-endpoint"));
    if (!strict_notice_.empty()) AddLabel(parent, strict_notice_);
    const auto& group = enabled ? snap.strict_group : snap.selectable_strict_group;
    const auto fixed = group ? AccessBubble()->SavedFixedHttpsProxy(*group) : std::nullopt;
    if (can_edit && expanded_.contains("strict-endpoint")) {
      auto field = std::make_unique<views::Textfield>();
      const auto title = Copy(u"HTTPS 代理地址", u"HTTPS proxy address", u"HTTPS 代理位址");
      field->GetViewAccessibility().SetName(title);
      field->SetPlaceholderText(u"https://proxy.example:443");
      field->SetText(strict_endpoint_draft_.value_or(fixed
          ? base::UTF8ToUTF16(fixed->spec()) : std::u16string()));
      strict_endpoint_field_ = parent->AddChildView(std::move(field));
      AddLabel(parent, Copy(u"请输入专用 HTTPS CONNECT 服务器地址。此入口支持无需密码的节点。",
                            u"Enter a dedicated HTTPS CONNECT server that requires no password.",
                            u"請輸入專用 HTTPS CONNECT 伺服器位址。此入口支援無需密碼的節點。"));
      Button(parent, Copy(u"保存并用于本站", u"Save and use for this site", u"儲存並用於本站"),
             base::BindRepeating(&AegisPageBubble::SaveFixedHttpsProxy, base::Unretained(this)));
    }
    if (fixed)
      AddLabel(parent, Copy(u"指定节点", u"Selected node", u"指定節點") + u" · " +
                       base::UTF8ToUTF16(fixed->spec()));
    if (!group) {
      return;
    }
#if BUILDFLAG(IS_MAC)
    if (aegis::access::AccessSiteProxyBubbleController::IsTestProfileProxyGroup(*group)) {
      const auto id = group->substr(group->find(':') + 1);
      AddLabel(parent, Copy(u"指定节点", u"Selected node", u"指定節點") + u" · " +
                           base::UTF8ToUTF16(id));
    }
#endif
    if (enabled) {
      if (snap.strict_last_proxy_error) {
        AddLabel(parent, Copy(u"上次经指定节点连接失败，请求已阻止。",
                              u"The last connection through this node failed. The request was blocked.",
                              u"上次經指定節點連線失敗，請求已阻止。"));
      } else if (snap.strict_binding_ready) {
        AddLabel(parent, Copy(u"已绑定指定节点，本站及页面发起的请求须使用该节点。",
                 u"This site and its page requests require the bound node.",
                 u"已綁定指定節點，本站及頁面發起的請求須使用該節點。"));
      } else {
        AddLabel(parent, Copy(u"指定节点尚未就绪，本站请求已阻止。",
                 u"The selected node is unavailable. Site requests are blocked.",
                 u"指定節點尚未就緒，本站請求已阻止。"));
      }
    }
  }

  void SaveFixedHttpsProxy() {
    if (!Valid() || !strict_endpoint_field_) return;
    const auto host = aegis::access::ResolveTrustedNavigationHost(address_).host;
    auto* controller = AccessBubble();
    if (!host || !controller) return;
    const std::string text = base::UTF16ToUTF8(strict_endpoint_field_->GetText());
    ActivateStrictProxy(*host, base::BindOnce(
        &aegis::access::AccessSiteProxyBubbleController::SetFixedHttpsProxyForSite,
        base::Unretained(controller), *host, text.size() <= 2048 ? GURL(text) : GURL()));
  }
#endif
  void OpenReading() {
    if (!Valid()) return;
    content::OpenURLParams params(GURL("chrome://aegis/markdown.html#tab=" + tab_),
        content::Referrer(), WindowOpenDisposition::kNewForegroundTab,
        ui::PAGE_TRANSITION_LINK, false);
    source_->OpenURL(params, {});
    if (GetWidget()) GetWidget()->Close();
  }
  // 兼容仍使用独立脚本管理器的桌面版本。新版会携带 tab 和 script 跳转到设置中心。
  void OpenManager(std::string script) {
    OpenSettings(!script.empty(), script);
  }
  void OpenSettings(bool scripts, const std::string& script) {
    if (!Valid()) return;
    // 设置中心在普通窗口打开，私密会话的标签、脚本标识不得带过去。
    const bool private_window = browser_->GetProfile()->IsOffTheRecord();
    const std::string page = scripts
        ? "chrome://aegis/enhancements.html#tab=" : "chrome://settings/aegisEnhancements#tab=";
    std::string target;
    if (private_window) {
      target = scripts ? "chrome://settings/aegisScripts" : "chrome://settings/aegisEnhancements";
      if (scripts && (script == "new" || script == "new&writer=ai"))
        target += "#script=" + script;
    } else {
      target = page + tab_ + "&script=" + script;
    }
    content::OpenURLParams params(
        GURL(target),
        content::Referrer(), WindowOpenDisposition::kNewForegroundTab,
        ui::PAGE_TRANSITION_LINK, false);
    source_->OpenURL(params, {});
    if (GetWidget()) GetWidget()->Close();
  }
  void Reload() {
    if (!Valid()) return;
    if (privacy_reload_pending_) {
      // 后退时旧文档可能沿用已缓存的语言，和新建的工作线程不一致。
      // 仅在用户确认重载后，让当前标签中本站的旧页面重新请求。
      using Frame = content::RenderFrameHost;
      using Cache = content::BackForwardCache;
      std::vector<content::GlobalRenderFrameHostId> stale;
      source_->ForEachRenderFrameHost([&](Frame* frame) {
        if (!frame->GetParentOrOuterDocument() &&
            frame->IsInLifecycleState(Frame::LifecycleState::kInBackForwardCache) &&
            frame->GetLastCommittedURL().host() == address_.host()) {
          stale.push_back(frame->GetGlobalId());
        }
      });
      for (auto id : stale) {
        Cache::DisableForRenderFrameHost(
            id, {Cache::DisabledSource::kEmbedder, /*id=*/0,
                 "AegisSitePreferences", "", "masked"});
      }
    }
    if (GetWidget()) GetWidget()->Close();
    source_->GetController().Reload(content::ReloadType::NORMAL, true);
  }
  void AddReloadAction(views::View* parent, std::u16string title) {
    Button(parent, std::move(title),
           base::BindRepeating(&AegisPageBubble::Reload, base::Unretained(this)));
    AddLabel(parent, Copy(u"重新加载后，尚未提交的输入可能丢失。",
                          u"Unsent input may be lost when reloading.",
                          u"重新載入後，尚未送出的輸入可能遺失。"));
  }

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  bool CityPresetMatches(aegis::AegisService* service, const PrivacyCity& city) const {
    return service->HostContentLanguage(address_) == city.language &&
           aegis::MatchesCityLocation(*service, address_, city);
  }

  bool DevicePresetMatches(aegis::AegisService* service) const {
    return service->SiteTimeZone(address_).empty() &&
           service->HostContentLanguage(address_).value_or("").empty() &&
           !service->SiteGeolocationPin(address_) &&
           service->SiteUserAgent(address_).empty();
  }

  // device、城市 id 或 custom。没保存过时，按现有三项是否刚好等于某个城市来推断。
  std::string EffectivePrivacyPreset(aegis::AegisService* service) const {
    const std::string stored = service->SitePrivacyPreset(address_);
    if (const PrivacyCity* city = FindPrivacyCity(stored)) {
      return CityPresetMatches(service, *city) ? stored : "custom";
    }
    if (stored == "device") {
      return DevicePresetMatches(service) ? stored : "custom";
    }
    if (stored == "custom") {
      return stored;
    }
    for (const auto& city : kPrivacyCities) {
      if (CityPresetMatches(service, city)) {
        return city.id;
      }
    }
    return DevicePresetMatches(service) ? "device" : "custom";
  }

  void NoteAdvancedPrivacyEdit() {
    if (auto* service = ServiceForWebContents(browser_, source_.get())) {
      service->SetSitePrivacyPreset(address_, "custom");
      draft_.reset();
    }
  }

  void ApplyDevicePrivacy() {
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) {
      return;
    }
    service->SetSiteTimeZone(address_, std::nullopt);
    service->SetHostContentLanguage(address_, std::nullopt);
    service->SetSiteGeolocationPin(address_, std::nullopt);
    service->SetSiteUserAgent(address_, std::nullopt);
    (void)service->SetFingerprintGuardDisabledForHost(address_, false);
    service->SetSitePrivacyPreset(address_, "device");
    aegis::ForgetCitySelection(browser_->GetProfile(), address_);
    // 恢复本机只清预设，不改用户已经选过的允许、拒绝或询问。
    privacy_reload_pending_ = true;
    RefreshSoon();
  }

  void ApplyCityPrivacy(const PrivacyCity& city) {
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) {
      return;
    }
    service->SetSiteTimeZone(address_, city.time_zone);
    service->SetHostContentLanguage(address_, std::string(city.language));
    service->SetSiteGeolocationPin(
        address_, aegis::AegisService::GeolocationPin{city.latitude, city.longitude});
    service->SetSiteUserAgent(address_, std::nullopt);
    // 这个站把画布和音频的原始字节逐个对比。伪装时不再改这些读数。
    (void)service->SetFingerprintGuardDisabledForHost(address_, true);
    service->SetSitePrivacyPreset(address_, city.id);
    aegis::ForgetCitySelection(browser_->GetProfile(), address_);
    // 选城市只保存预设位置。网页能不能读到它，仍由原来的定位权限决定。
    privacy_reload_pending_ = true;
    RefreshSoon();
  }

  // 编辑草稿随气泡保存。后台计数变化重画界面时仍保留尚未提交的键入内容。
  struct CityDraft {
    aegis::CityPreset value;
    std::string latitude;
    std::string longitude;
    bool use_pin = false;
  };

  views::View* CityRow(views::View* parent, int minimum_width = 430) {
    const bool horizontal = site_width_ >= minimum_width;
    auto* row = parent->AddChildView(std::make_unique<views::View>());
    auto* layout = row->SetLayoutManager(std::make_unique<views::BoxLayout>(
        horizontal ? views::BoxLayout::Orientation::kHorizontal
                   : views::BoxLayout::Orientation::kVertical,
        gfx::Insets(), 8));
    layout->set_cross_axis_alignment(horizontal
        ? views::BoxLayout::CrossAxisAlignment::kCenter
        : views::BoxLayout::CrossAxisAlignment::kStretch);
    return row;
  }

  void StretchCityItem(views::View* row, views::View* item) {
    auto* box = static_cast<views::BoxLayout*>(row->GetLayoutManager());
    if (box->GetOrientation() == views::BoxLayout::Orientation::kHorizontal)
      box->SetFlexForView(item, 1);
  }

  views::MdTextButton* CityButton(views::View* row, std::u16string title,
                                  base::RepeatingClosure callback) {
    auto* button = row->AddChildView(std::make_unique<views::MdTextButton>(
        std::move(callback), std::move(title)));
    button->SetCustomPadding(gfx::Insets::VH(5, 8));
    button->SetCornerRadius(9);
    button->SetStrokeColorOverride(ui::kColorSeparator);
    return button;
  }

  static std::u16string ShortCity(const PrivacyCity& city) {
    const auto text = Copy(std::u16string(city.zh), std::u16string(city.en),
                           std::u16string(city.tw));
    const auto first = text.find(u" · ");
    if (first == text.npos) return text;
    const auto start = first + 3;
    return text.substr(start, text.find(u" · ", start) - start);
  }

  void ApplySavedCity(std::string id) {
    if (!Valid()) return;
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) return;
    // 重新读取 ID，避免另一个窗口删除、重命名后应用陈旧的下标。
    for (const auto& city : aegis::SavedCities(browser_->GetProfile())) {
      if (city.id == id) {
        if (aegis::ApplyCity(browser_->GetProfile(), service, address_, city)) {
          privacy_reload_pending_ = true;
          expanded_.erase("city-library");
          draft_.reset();
        }
        break;
      }
    }
    RefreshSoon();
  }

  void ChooseCity(std::string id) {
    if (!Valid()) return;
    preview_city_id_.clear();
    lower_section_.clear();
    draft_.reset();
    if (id == "device") {
      ApplyDevicePrivacy();
    } else if (const auto* city = FindPrivacyCity(id)) {
      ApplyCityPrivacy(*city);
    } else {
      ApplySavedCity(id);
    }
  }

  void SetCityDraft(aegis::CityPreset city) {
    draft_.emplace();
    draft_->use_pin = city.latitude.has_value();
    if (city.latitude) {
      draft_->latitude = base::NumberToString(*city.latitude);
      draft_->longitude = base::NumberToString(*city.longitude);
    }
    draft_->value = std::move(city);
    city_error_.clear();
  }

  aegis::CityPreset ReadSiteCity(aegis::AegisService* service) const {
    auto city = aegis::CurrentCity(browser_->GetProfile(), service, address_);
    if (const auto* built_in = FindPrivacyCity(EffectivePrivacyPreset(service)))
      city.city = base::UTF16ToUTF8(ShortCity(*built_in));
    return city;
  }

  void OpenCityEditor(std::string id) {
    if (!Valid()) return;
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) return;
    auto city = ReadSiteCity(service);
    city.id.clear();
    city.name.clear();
    if (!id.empty()) {
      const auto saved = aegis::SavedCities(browser_->GetProfile());
      const auto it = std::ranges::find(saved, id, &aegis::CityPreset::id);
      if (it == saved.end()) { RefreshSoon(); return; }
      city = *it;
    }
    SetCityDraft(std::move(city));
    expanded_.erase("city-library");
    expanded_.insert("privacy-advanced");
    RefreshSoon();
  }

  bool IsHome() const {
    return (lower_section_.empty() || lower_section_ == "proxy" || lower_section_ == "tools") &&
           !expanded_.contains("privacy-advanced") &&
           !expanded_.contains("city-library");
  }

  void ToggleSiteSection(std::string section) {
    if (IsHome() && section == lower_section_)
      return;
    // 仅主动切页时复位。后台刷新保留滚动和当前编辑状态。
    site_scroll_->ScrollToOffset(gfx::PointF());
    show_map_picker_ = false;
    preview_city_id_.clear();
    editing_ua_ = false;
    if (expanded_.contains("privacy-advanced"))
      draft_.reset();
    expanded_.erase("city-library");
    expanded_.erase("privacy-advanced");
    expanded_.erase("city-details");
    deleting_id_.clear();
    city_error_.clear();
    if (lower_section_ == "proxy") {
      expanded_.erase("proxy-info");
      expanded_.erase("access-quota");
      expanded_.erase("core-logs");
      quota_visibility_.RunAndReset();
    }
    if (section == "privacy-advanced" || section == "city-library") {
      expanded_.insert(section);
      lower_section_.clear();
    } else {
      lower_section_ = std::move(section);
    }
    RefreshSoon();
  }

  void RemoveSavedCity(std::string id) {
    if (!Valid()) return;
    if (deleting_id_ == id) {
      aegis::RemoveCity(browser_->GetProfile(), id);
      deleting_id_.clear();
      if (draft_ && draft_->value.id == id) draft_.reset();
    } else {
      deleting_id_ = id;
    }
    RefreshSoon();
  }

  void AddCityLibrary(views::View* parent, const std::vector<aegis::CityPreset>& saved) {
    auto* heading = CityRow(parent, 290);
    StretchCityItem(heading, AddLabel(heading, Copy(u"预设名称", u"Preset name", u"預設名稱")));
    CityButton(heading, Copy(u"添加预设", u"Add preset", u"新增預設"),
        base::BindRepeating(&AegisPageBubble::OpenCityEditor, weak_.GetWeakPtr(), std::string()));
    if (saved.empty())
      AddLabel(parent, Copy(u"还没有预设。可以把常用的城市设置保存到这里。", u"No presets yet. Save your favorite city settings here.", u"還沒有預設。可以把常用的城市設定儲存到這裡。"));
    for (const auto& item : saved) {
      auto* row = CityRow(parent);
      auto* name = AddLabel(row, base::UTF8ToUTF16(item.name));
      name->SetTooltipText(base::UTF8ToUTF16(item.city + " · " + item.language + " · " + item.zone));
      StretchCityItem(row, name);
      auto* actions = CityRow(row, 280);
      CityButton(actions, Copy(u"应用", u"Apply", u"套用"),
          base::BindRepeating(&AegisPageBubble::ApplySavedCity, weak_.GetWeakPtr(), item.id));
      CityButton(actions, Copy(u"编辑", u"Edit", u"編輯"),
          base::BindRepeating(&AegisPageBubble::OpenCityEditor, weak_.GetWeakPtr(), item.id));
      CityButton(actions, deleting_id_ == item.id
              ? Copy(u"确认删除", u"Confirm delete", u"確認刪除")
              : Copy(u"删除", u"Delete", u"刪除"),
          base::BindRepeating(&AegisPageBubble::RemoveSavedCity, weak_.GetWeakPtr(), item.id));
    }
  }

  views::View* CityField(views::View* row, std::u16string title) {
    auto* cell = row->AddChildView(CreatePanel(2));
    StretchCityItem(row, cell);
    AddLabel(cell, std::move(title));
    return cell;
  }

  void AddCityText(views::View* row, std::u16string title, std::string value,
                   base::RepeatingCallback<void(std::string)> changed,
                   std::u16string placeholder = {}) {
    auto* field = CityField(row, title)->AddChildView(std::make_unique<views::Textfield>());
    field->SetDefaultWidthInChars(10);
    field->SetMinimumWidthInChars(1);
    field->GetViewAccessibility().SetName(title);
    field->SetText(base::UTF8ToUTF16(value));
    field->SetPlaceholderText(placeholder);
    city_subscriptions_.push_back(field->AddTextChangedCallback(base::BindRepeating(
        [](views::Textfield* field, base::RepeatingCallback<void(std::string)> changed) {
          changed.Run(base::UTF16ToUTF8(field->GetText()));
        }, field, std::move(changed))));
  }

  void UpdateCityText(std::string aegis::CityPreset::*field, std::string text) {
    if (draft_) draft_->value.*field = std::move(text);
  }

  void UpdateCoordinate(bool latitude, std::string text) {
    if (draft_) (latitude ? draft_->latitude : draft_->longitude) = std::move(text);
  }

  void SubmitCity(bool save) {
    if (!Valid() || !draft_) return;
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) return;
    auto city = draft_->value;
    city.latitude.reset();
    city.longitude.reset();
    if (draft_->use_pin) {
      double lat, lon;
      if (!base::StringToDouble(draft_->latitude, &lat) ||
          !base::StringToDouble(draft_->longitude, &lon) ||
          !std::isfinite(lat) || !std::isfinite(lon) || std::abs(lat) > 90 || std::abs(lon) > 180) {
        city_error_ = Copy(u"纬度须在 −90 至 90 之间，经度须在 −180 至 180 之间。",
                           u"Latitude must be within ±90 and longitude within ±180.",
                           u"緯度須在 −90 至 90 之間，經度須在 −180 至 180 之間。");
        RefreshSoon();
        return;
      }
      city.latitude = lat;
      city.longitude = lon;
    }
    if (city.name.empty()) city.name = city.city;
    if (!aegis::ValidateCity(city) || (save && city.name.empty())) {
      city_error_ = Copy(u"请检查预设名称、城市与 IANA 时区。", u"Check the preset name, city and IANA time zone.", u"請檢查預設名稱、城市與 IANA 時區。");
    } else if (save && aegis::SaveCity(browser_->GetProfile(), city)) {
      draft_.reset();
      city_error_.clear();
      expanded_.erase("privacy-advanced");
      expanded_.insert("city-library");
    } else if (!save && aegis::ApplyCity(browser_->GetProfile(), service, address_, city)) {
      draft_.reset();
      city_error_.clear();
      expanded_.erase("privacy-advanced");
      privacy_reload_pending_ = true;
    } else {
      city_error_ = Copy(u"预设已更改，请重新打开。", u"The preset changed. Open it again.", u"預設已變更，請重新開啟。");
    }
    RefreshSoon();
  }

  void AddCityEditor(views::View* parent, const aegis::CityPreset& current) {
    if (!draft_) {
      auto initial = current;
      initial.id.clear();
      SetCityDraft(std::move(initial));
    }
    auto& city = draft_->value;
    auto* first = CityRow(parent, 360);
    AddCityText(first, Copy(u"城市", u"City", u"城市"), city.city,
        base::BindRepeating(&AegisPageBubble::UpdateCityText, weak_.GetWeakPtr(), &aegis::CityPreset::city));
    auto language_title = Copy(u"语言", u"Language", u"語言");
    auto* language_cell = CityField(first, language_title);
    std::vector<ui::SimpleComboboxModel::Item> languages;
    languages.emplace_back(Copy(u"继承站点设置", u"Inherit site setting", u"繼承網站設定"));
    languages.emplace_back(Copy(u"跟随浏览器", u"Browser default", u"跟隨瀏覽器"));
    size_t selected = city.language.empty() ? 1 : 0;
    for (const auto& item : aegis::AegisService::kSiteLanguages) {
      if (item.tag == city.language) selected = languages.size();
      languages.emplace_back(std::u16string(item.name));
    }
    auto* language = language_cell->AddChildView(std::make_unique<views::Combobox>(
        std::make_unique<ui::SimpleComboboxModel>(std::move(languages))));
    language->GetViewAccessibility().SetName(language_title);
    language->SetSelectedIndex(selected);
    language->SetSizeToLargestLabel(false);
    language->SetCallback(base::BindRepeating([](AegisPageBubble* self, views::Combobox* box) {
      if (!self->draft_ || !box->GetSelectedIndex()) return;
      const size_t n = *box->GetSelectedIndex();
      self->draft_->value.language = n < 2 ? (n == 0 ? "inherit" : "") :
          std::string(base::span(aegis::AegisService::kSiteLanguages)[n - 2].tag);
    }, base::Unretained(this), language));

    auto* second = CityRow(parent);
    AddCityText(second, Copy(u"时区", u"Time zone", u"時區"), city.zone,
        base::BindRepeating(&AegisPageBubble::UpdateCityText, weak_.GetWeakPtr(), &aegis::CityPreset::zone),
        u"Asia/Tokyo");
    const auto source_title = Copy(u"位置来源", u"Location source", u"位置來源");
    std::vector<ui::SimpleComboboxModel::Item> locations;
    locations.emplace_back(Copy(u"跟随设备", u"Device", u"跟隨裝置"));
    locations.emplace_back(Copy(u"指定坐标", u"Coordinates", u"指定座標"));
    auto* location = CityField(second, source_title)->AddChildView(std::make_unique<views::Combobox>(
        std::make_unique<ui::SimpleComboboxModel>(std::move(locations))));
    location->GetViewAccessibility().SetName(source_title);
    location->SetSelectedIndex(draft_->use_pin ? 1 : 0);
    location->SetCallback(base::BindRepeating([](AegisPageBubble* self, views::Combobox* box) {
      if (!self->draft_) return;
      self->draft_->use_pin = box->GetSelectedIndex() == 1u;
      self->RefreshSoon();
    }, base::Unretained(this), location));
    if (draft_->use_pin) {
      auto* coordinates = CityRow(parent, 360);
      AddCityText(coordinates, Copy(u"纬度", u"Latitude", u"緯度"), draft_->latitude,
          base::BindRepeating(&AegisPageBubble::UpdateCoordinate, weak_.GetWeakPtr(), true));
      AddCityText(coordinates, Copy(u"经度", u"Longitude", u"經度"), draft_->longitude,
          base::BindRepeating(&AegisPageBubble::UpdateCoordinate, weak_.GetWeakPtr(), false));
    }
    auto* name_row = CityRow(parent);
    AddCityText(name_row, Copy(u"预设名称", u"Preset name", u"預設名稱"), city.name,
        base::BindRepeating(&AegisPageBubble::UpdateCityText, weak_.GetWeakPtr(), &aegis::CityPreset::name),
        base::UTF8ToUTF16(city.city));
    auto* fingerprint = name_row->AddChildView(CreatePanel(2));
    StretchCityItem(name_row, fingerprint);
    AddSiteFingerprintControl(fingerprint);
    if (!city_error_.empty()) AddLabel(parent, city_error_);
    auto* actions = CityRow(parent, 360);
    StretchCityItem(actions, CityButton(actions, city.id.empty()
          ? Copy(u"存为我的预设", u"Save as preset", u"存為我的預設")
          : Copy(u"保存预设", u"Save preset", u"儲存預設"),
        base::BindRepeating(&AegisPageBubble::SubmitCity, weak_.GetWeakPtr(), true)));
    StretchCityItem(actions, CityButton(actions, Copy(u"应用到本站", u"Apply to this site", u"套用到本站"),
        base::BindRepeating(&AegisPageBubble::SubmitCity, weak_.GetWeakPtr(), false)));
  }

  base::RepeatingClosure Section(std::string name) {
    return base::BindRepeating(&AegisPageBubble::ToggleSiteSection,
                               weak_.GetWeakPtr(), std::move(name));
  }

  // 首页只展示可核实的开关或线路状态，不把已选择节点当成连接成功。
  std::u16string ProxySummary() const {
    const auto unavailable = Copy(u"不可用", u"Unavailable", u"無法使用");
    if (RequiresSiteProxy()) {
      const auto& bound = inherited_proxy_ ? *inherited_proxy_ : *access_snapshot_;
      if (!bound.strict_binding_ready || bound.strict_last_proxy_error)
        return Copy(u"代理中断", u"Proxy interrupted", u"代理中斷");
      return inherited_proxy_ ? Copy(u"沿用发起站点", u"Inherited", u"沿用發起網站")
                              : Copy(u"指定节点", u"Bound", u"指定節點");
    }
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
    if (!HasBrowserProxy(browser_))
      return unavailable;
    const auto* mode = proxy_state_.FindString("mode");
    const auto* state = proxy_state_.FindString("status");
    if (!mode) return unavailable;
    if (*mode == "direct")
      return Copy(u"直连", u"Direct", u"直連");
    if (state && *state == "error") return unavailable;
    if (state && *state == "connecting")
      return Copy(u"连接中", u"Connecting", u"連線中");
    // 模式对普通标签页生效，但自动分流、局域网等例外仍须看本次匹配。
    const auto matched = proxy_state_.FindBool("matched");
    if (!matched || !state || *state != "ready")
      return unavailable;
    return *matched ? Copy(u"使用代理", u"Proxied", u"使用代理")
                    : Copy(u"直连", u"Direct", u"直連");
#else
    const auto on = Copy(u"已开启", u"On", u"已開啟");
    if (!access_snapshot_ || !access_snapshot_->has_trusted_site)
      return {};
    const auto& snap = *access_snapshot_;
    using Paid = aegis::access::AccountNodeStatus;
    if (paid_status_ == Paid::kUnavailable) return unavailable;
    if (paid_status_ == Paid::kAcquiring)
      return Copy(u"分配中", u"Assigning", u"分配中");
    if (paid_status_ == Paid::kAssigned) return on;
    if (snap.intent_status == aegis::access::AccessSiteProxyIntentStatusId::kBlockLocalRefuse)
      return Copy(u"已拒绝", u"Blocked", u"已拒絕");
    using Connection = aegis::access::AccessSiteProxyConnectionStatusId;
    if (snap.toggle_on && snap.connection_status != Connection::kReady) {
      if (snap.connection_status == Connection::kUnavailable) return unavailable;
      if (snap.connection_status == Connection::kConnecting)
        return Copy(u"连接中", u"Connecting", u"連線中");
      return Copy(u"待连接", u"Not connected", u"待連線");
    }
    return snap.toggle_on ? on : Copy(u"跟随浏览器", u"Browser default", u"跟隨瀏覽器");
#endif
  }

  void AppendProxyRoute(views::View* parent) {
    auto* route = parent->AddChildView(std::make_unique<views::View>());
    auto* layout = Horizontal(route, 8, 58, 12);
    route->SetBackground(views::CreateRoundedRectBackground(ui::kColorBubbleFooterBackground, 12));
    if (site_width_ >= 360)
      PanelIcon(route, vector_icons::kDesktopWindowsIcon, 17);
    PanelText(route, Copy(u"本机", u"Device", u"本機"), 13);
    PanelIcon(route, vector_icons::kArrowRightAltIcon, 16);
    const auto status = ProxySummary();
    auto* label = PanelText(route, status.empty() ? Copy(u"不可用", u"Unavailable", u"無法使用")
                                                 : status, 13, true, ui::kColorSysPrimary);
    label->SetHorizontalAlignment(gfx::ALIGN_CENTER);
    label->SetTooltipText(status);
    layout->SetFlexForView(label, 1);
    PanelIcon(route, vector_icons::kArrowRightAltIcon, 16);
    if (site_width_ >= 360)
      PanelIcon(route, vector_icons::kGlobeIcon, 17);
    PanelText(route, Copy(u"本站", u"This site", u"本站"), 13);
    if (RequiresSiteProxy()) {
      AddLabel(parent, Copy(u"严格代理中断时将阻止连接，不会自动直连。请检查节点后重试。",
                            u"Strict mode blocks connections if the proxy fails. Check the node before retrying.",
                            u"嚴格代理中斷時將阻止連線，不會自動直連。請檢查節點後重試。"))
          ->SetEnabledColor(ui::kColorLabelForegroundSecondary);
    }
  }

  void PanelHeader(views::View* parent, bool home, aegis::ShieldStatus state) {
    auto* bar = parent->AddChildView(std::make_unique<views::View>());
    auto* layout = Horizontal(bar, 9, home ? 58 : 40, 17);
    if (home) {
      auto* shield = bar->AddChildView(std::make_unique<views::ImageView>());
      if (auto* anchor = GetAnchorView(); anchor && anchor->GetColorProvider())
        shield->SetImage(aegis::ShieldImage(state, 0, 36, *anchor->GetColorProvider(),
                                             /*panel=*/true));
      shield->SetTooltipText(ShieldMessage(state, summary_.total));
    } else {
      auto* back = AddAction(bar, Copy(u"返回", u"Back", u"返回"), Section(""));
      Horizontal(back, 0, 32, 6);
      PanelIcon(back, vector_icons::kArrowBackIcon, 20);
    }
    auto* identity = bar->AddChildView(CreatePanel(1));
    layout->SetFlexForView(identity, 1);
    const auto host = FullSiteHost(address_);
    auto* title = PanelText(identity, host, home ? 18 : 15, true);
    title->SetElideBehavior(gfx::ELIDE_MIDDLE);
    title->SetTooltipText(host);
    if (home) {
      const auto status = state == aegis::ShieldStatus::kStopped
          ? Copy(u"已暂停", u"Paused", u"已暫停")
          : state == aegis::ShieldStatus::kActive ? Copy(u"保护中", u"Protected", u"保護中")
                                                  : ShieldMessage(state, 0);
      const auto color = state == aegis::ShieldStatus::kActive
          ? ui::kColorAlertLowSeverity
          : state == aegis::ShieldStatus::kWarning || state == aegis::ShieldStatus::kMiner
                ? ui::kColorAlertHighSeverity : ui::kColorLabelForegroundSecondary;
      const auto details = Copy(u"保护明细", u"Protection details", u"保護明細") +
                           u" (" + base::NumberToString16(summary_.total) + u")";
      auto* link = AddAction(identity, status + u" · " + details,
          base::BindRepeating(&AegisPageBubble::OpenDetails, weak_.GetWeakPtr()));
      Horizontal(link, 5, 21);
      PanelText(link, status, 12, true, color);
      auto* detail_text = PanelText(link, u"·  " + details, 12, false,
                                    ui::kColorLabelForegroundSecondary);
      detail_text->SetMaximumWidthSingleLine(std::max(60, site_width_ - 276));
      PanelIcon(link, vector_icons::kKeyboardArrowRightFlippableIcon, 14);
      auto counts = Copy(u"拦截请求 ", u"Blocked ", u"攔截請求 ") +
          base::NumberToString16(summary_.blocked) +
          Copy(u" · 参数清理 ", u" · Parameters ", u" · 參數清理 ") +
          base::NumberToString16(summary_.params) +
          Copy(u" · Cookie 清理 ", u" · Cookies ", u" · Cookie 清理 ") +
          base::NumberToString16(summary_.cookies);
      if (summary_.bounces)
        counts += Copy(u" · 跳转清理 ", u" · Redirects ", u" · 跳轉清理 ") +
                  base::NumberToString16(summary_.bounces);
      if (summary_.phishing)
        counts += Copy(u" · 钓鱼警告 ", u" · Phishing ", u" · 釣魚警告 ") +
                  base::NumberToString16(summary_.phishing);
      link->SetTooltipText(counts);
      link->GetViewAccessibility().SetDescription(counts);
      auto* toggle = bar->AddChildView(std::make_unique<views::ToggleButton>(
          base::BindRepeating(&AegisPageBubble::SetSiteProtectionEnabled,
                              weak_.GetWeakPtr(), summary_.paused)));
      toggle->SetIsOn(!summary_.paused);
      toggle->SetTooltipText(SiteProtectionAction());
      toggle->GetViewAccessibility().SetName(Copy(u"本站防护", u"Site protection", u"本站防護"));
      toggle->GetViewAccessibility().SetDescription(SiteProtectionHint());
    }
    auto* close = AddAction(bar, Copy(u"关闭", u"Close", u"關閉"),
        base::BindRepeating([](AegisPageBubble* self) {
          if (self->GetWidget()) self->GetWidget()->Close();
        }, base::Unretained(this)));
    Horizontal(close, 0, 32, 6);
    PanelIcon(close, vector_icons::kCloseIcon, 20);
  }

  // 三个固定入口共享域名、状态和底栏，子页面才显示返回按钮。
  void AppendSiteTabs(views::View* parent, bool refocus) {
    auto* tabs = parent->AddChildView(std::make_unique<views::View>());
    tabs->GetViewAccessibility().SetRole(ax::mojom::Role::kTabList);
    tabs->GetViewAccessibility().SetName(Copy(u"网站功能", u"Site controls", u"網站功能"));
    auto* layout = Horizontal(tabs, 0, 42, 10);
    auto tab = [&](const char* key, const gfx::VectorIcon& icon, std::u16string text) {
      const bool active = lower_section_ == key;
      const auto color = active ? ui::kColorSysPrimary : ui::kColorLabelForegroundSecondary;
      auto* button = AddAction(tabs, text, Section(key));
      button->SetTabSelected(active);
      button->SetPreferredSize(gfx::Size(0, 42));
      layout->SetFlexForView(button, 1);
      auto* row = Horizontal(button, 6);
      row->set_main_axis_alignment(views::BoxLayout::MainAxisAlignment::kCenter);
      if (site_width_ >= 360)
        PanelIcon(button, icon, 16, color);
      auto* label = PanelText(button, text, 14, active, color);
      label->SetMaximumWidthSingleLine(std::max(45, (site_width_ - 20) / 3 - 24));
      button->SetTooltipText(text);
      if (active) {
        active_tab_.SetView(button);
        if (refocus)
          button->RequestFocus();
      }
      return button;
    };
    tab("", vector_icons::kLockIcon, Copy(u"隐私保护", u"Privacy", u"隱私保護"));
    auto* proxy = tab("proxy", vector_icons::kGlobeIcon, Copy(u"本站代理", u"Site proxy", u"本站代理"));
    proxy->GetViewAccessibility().SetDescription(ProxySummary());
    tab("tools", vector_icons::kChromeExtensionIcon, Copy(u"网站增强", u"Enhancements", u"網站增強"));
  }

  void SiteRow(views::View* parent, const gfx::VectorIcon& icon,
               const std::u16string& text, base::RepeatingClosure callback,
               const std::u16string& status) {
    auto* button = AddAction(parent, text + u" · " + status, std::move(callback));
    auto* layout = Horizontal(button, 10, 46, 6);
    PanelIcon(button, icon, 18);
    layout->SetFlexForView(PanelText(button, text, 14, true), 1);
    auto* value = PanelText(button, status, 13, false, ui::kColorLabelForegroundSecondary);
    value->SetMaximumWidthSingleLine(std::max(70, site_width_ - 210));
    button->SetTooltipText(text + u" · " + status);
    PanelIcon(button, vector_icons::kKeyboardArrowRightFlippableIcon, 16);
  }

  void Shortcut(views::View* row, const gfx::VectorIcon& icon, const std::u16string& name,
                base::RepeatingClosure action, bool external = false) {
    if (!row->children().empty()) {
      auto* line = row->AddChildView(std::make_unique<views::View>());
      line->SetPreferredSize(gfx::Size(1, 16));
      line->SetBackground(views::CreateSolidBackground(ui::kColorSeparator));
    }
    auto* button = AddAction(row, name, std::move(action));
    button->SetTooltipText(name);
    auto* layout = Horizontal(button, 6, 42);
    layout->set_main_axis_alignment(views::BoxLayout::MainAxisAlignment::kCenter);
    const auto color = &icon == &vector_icons::kChatSparkIcon
                           ? ui::kColorSysPrimary : ui::kColorLabelForeground;
    if (site_width_ >= 360)
      PanelIcon(button, icon, 16, color);
    auto* text = PanelText(button, name, 13, true, color);
    text->SetMaximumWidthSingleLine(std::max(42, (site_width_ - 40) / 3 -
        (site_width_ >= 360 ? (external ? 41 : 22) : 0)));
    if (external && site_width_ >= 360)
      PanelIcon(button, vector_icons::kOpenInNewFlippableIcon, 13, color);
    button->SetPreferredSize(gfx::Size(0, 42));
    StretchCityItem(row, button);
  }

  void AppendShortcuts(views::View* parent) {
    auto* row = parent->AddChildView(std::make_unique<views::View>());
    Horizontal(row, 0);
    if (chrome::IsCommandEnabled(browser_, IDC_SHOW_AEGIS_AGENT))
      Shortcut(row, vector_icons::kChatSparkIcon, Copy(u"AI 助手", u"AI Assistant", u"AI 助手"),
               base::BindRepeating(&AegisPageBubble::OpenAssistant, weak_.GetWeakPtr()));
    auto scripts = base::BindRepeating(&AegisPageBubble::OpenSettings,
                                       weak_.GetWeakPtr(), true, std::string());
    Shortcut(row, vector_icons::kCodeIcon, u"UserJS", std::move(scripts));
    Shortcut(row, vector_icons::kSettingsIcon, Copy(u"本站设置", u"Site settings", u"本站設定"),
             base::BindRepeating(&AegisPageBubble::OpenManager, weak_.GetWeakPtr(),
                                 std::string()), true);
  }

  static std::u16string LanguageLabel(std::string_view tag) {
    return tag.empty() ? Copy(u"跟随浏览器", u"Browser default", u"跟隨瀏覽器")
                       : base::UTF8ToUTF16(tag);
  }

  static std::u16string ZoneName(const std::string& zone) {
    if (zone.empty()) return Copy(u"跟随本机", u"Device time", u"跟隨本機");
    if (zone == "America/Los_Angeles")
      return Copy(u"太平洋时间", u"Pacific Time", u"太平洋時間");
    if (zone == "America/New_York")
      return Copy(u"美国东部时间", u"Eastern Time", u"美國東部時間");
    for (const auto& city : kPrivacyCities) {
      if (zone == city.time_zone)
        return ShortCity(city) + Copy(u"时间", u" time", u"時間");
    }
    return base::UTF8ToUTF16(zone);
  }

  void PreviewCity(std::string id) {
    if (!Valid()) return;
    preview_city_id_ = std::move(id);
    site_scroll_->ScrollToOffset(gfx::PointF());
    RefreshSoon();
  }

  void CityOptions(views::View* parent, const std::string& active,
                   const std::vector<aegis::CityPreset>& saved) {
    AddLabel(parent, Copy(u"切换城市", u"Change city", u"切換城市"),
             views::style::CONTEXT_DIALOG_TITLE);
    // 预览不写偏好，所有联动字段一次确认。返回时丢弃未应用的选择。
    if (!preview_city_id_.empty()) {
      std::u16string summary;
      if (preview_city_id_ == "device") {
        summary = Copy(u"恢复本机语言、时区、位置、User Agent 和默认指纹防护。",
                       u"Restore device language, time zone, location, user agent and default fingerprint protection.",
                       u"還原本機語言、時區、位置、User Agent 和預設指紋防護。");
      } else if (const auto* city = FindPrivacyCity(preview_city_id_)) {
        summary = ShortCity(*city) + u" · " + LanguageLabel(city->language) +
                  u" · " + base::UTF8ToUTF16(city->time_zone) + u"\n" +
                  base::UTF8ToUTF16(base::StringPrintf(
                      "%.3f, %.3f", city->latitude, city->longitude)) + u"\n" +
                  Copy(u"将恢复默认 User Agent 并关闭本站指纹防护。",
                       u"Resets the user agent and disables fingerprint protection on this host.",
                       u"將還原預設 User Agent 並關閉本站指紋防護。");
      } else {
        const auto it = std::ranges::find(saved, preview_city_id_, &aegis::CityPreset::id);
        if (it != saved.end()) {
          summary = base::UTF8ToUTF16(it->name + " · " + it->city + " · " +
                                     it->language + " · " + it->zone);
          if (it->latitude && it->longitude)
            summary += u"\n" + base::UTF8ToUTF16(base::StringPrintf(
                "%.3f, %.3f", *it->latitude, *it->longitude));
        }
      }
      if (!summary.empty()) {
        AddLabel(parent, summary);
        Button(parent, Copy(u"应用到本站", u"Apply to this site", u"套用到本站"),
               base::BindRepeating(&AegisPageBubble::ChooseCity, weak_.GetWeakPtr(),
                                   preview_city_id_));
      }
    }
    auto option = [&](views::View* row, std::string id, std::u16string title,
                      std::u16string subtitle) {
      auto* button = AddAction(row, title + u" " + subtitle,
          base::BindRepeating(&AegisPageBubble::PreviewCity, weak_.GetWeakPtr(), id));
      auto* layout = Horizontal(button, 4, subtitle.empty() ? 38 : 50, 9);
      auto* labels = button->AddChildView(CreatePanel(0));
      labels->SetCanProcessEventsWithinSubtree(false);
      layout->SetFlexForView(labels, 1);
      PanelText(labels, title, 14, true);
      if (!subtitle.empty())
        PanelText(labels, subtitle, 12, false, ui::kColorLabelForegroundSecondary);
      if (id == active) {
        button->SetBackground(views::CreateRoundedRectBackground(ui::kColorSubtleAccent, 9));
        PanelIcon(button, vector_icons::kCheckCircleFilledIcon, 16, ui::kColorLinkForeground);
        button->GetViewAccessibility().SetDescription(Copy(u"当前选择", u"Selected", u"目前選擇"));
      }
      button->SetTooltipText(title);
      return button;
    };
    option(parent, "device", Copy(u"跟随本机", u"This device", u"跟隨本機"), {});
    auto* choices = parent->AddChildView(CreatePanel(3));
    views::View* row = nullptr;
    for (const auto& city : kPrivacyCities) {
      if (!row || row->children().size() == 2 || site_width_ < 310)
        row = CityRow(choices, 310);
      auto* button = option(row, city.id, ShortCity(city), LanguageLabel(city.language));
      if (site_width_ >= 310) {
        button->SetPreferredSize(gfx::Size(0, 50));
        StretchCityItem(row, button);
      }
    }
    AddLabel(parent, Copy(u"选择城市会设置语言、时区和位置，并关闭本站指纹防护。定位权限和代理保持不变。",
                          u"Choosing a city sets language, time zone and location, and turns off fingerprint protection for this site. Permissions and proxy stay unchanged.",
                          u"選擇城市會設定語言、時區和位置，並關閉本站指紋防護。定位權限和代理保持不變。"))
        ->SetEnabledColor(ui::kColorLabelForegroundSecondary);
    for (const auto& preset : saved)
      option(parent, preset.id, base::UTF8ToUTF16(preset.name),
             base::UTF8ToUTF16(preset.city));
  }

  void PairedActions(views::View* parent, const gfx::VectorIcon& first_icon,
                     const std::u16string& first, base::RepeatingClosure first_action,
                     const gfx::VectorIcon& second_icon, const std::u16string& second,
                     base::RepeatingClosure second_action) {
    auto* tabs = CityRow(parent, 310);
    auto entry = [&](const gfx::VectorIcon& icon, std::u16string title, base::RepeatingClosure callback) {
      auto* button = AddAction(tabs, title, std::move(callback));
      auto* layout = Horizontal(button, 6, 42, 4);
      layout->set_main_axis_alignment(views::BoxLayout::MainAxisAlignment::kCenter);
      PanelIcon(button, icon, 17);
      PanelText(button, title, 13, true);
      if (site_width_ >= 310) {
        button->SetPreferredSize(gfx::Size(0, 42));
        StretchCityItem(tabs, button);
      }
    };
    entry(first_icon, first, std::move(first_action));
    if (site_width_ >= 310) {
      auto* divider = tabs->AddChildView(std::make_unique<views::View>());
      divider->SetPreferredSize(gfx::Size(1, 17));
      divider->SetBackground(views::CreateSolidBackground(ui::kColorSeparator));
    }
    entry(second_icon, second, std::move(second_action));
  }

  void OpenAssistant() {
    if (!Valid() || !chrome::IsCommandEnabled(browser_, IDC_SHOW_AEGIS_AGENT))
      return;
    // 只打开现有侧栏，不提交问题，也不向模型传递当前页面。
    auto* browser = browser_.get();
    if (GetWidget()) GetWidget()->Close();
    chrome::ExecuteCommand(browser, IDC_SHOW_AEGIS_AGENT);
  }

  void AppendSiteEnvironment(views::View* parent) {
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service || !address_.SchemeIsHTTPOrHTTPS()) return;
    const auto current = ReadSiteCity(service);
    const auto saved = aegis::SavedCities(browser_->GetProfile());
    const auto active = current.id.empty() ? EffectivePrivacyPreset(service) : current.id;
    if (lower_section_ == "language") {
      AddSiteLanguageControl(parent);
      return;
    }
    if (lower_section_ == "zone") {
      AddSiteTimeZone(parent);
      return;
    }
    if (lower_section_ == "location") {
      AddSiteLocationControl(parent);
      AppendMapPicker(parent);
      return;
    }
    if (lower_section_ == "ua") {
      AddSiteUserAgent(parent);
      return;
    }
    if (lower_section_ == "city") {
      CityOptions(parent, active, saved);
      return;
    }
    if (expanded_.contains("city-library")) {
      AddLabel(parent, Copy(u"我的预设", u"My presets", u"我的預設"),
               views::style::CONTEXT_DIALOG_TITLE);
      AddCityLibrary(parent, saved);
      return;
    }
    if (expanded_.contains("privacy-advanced")) {
      AddLabel(parent, Copy(u"高级选项", u"Advanced", u"進階選項"),
               views::style::CONTEXT_DIALOG_TITLE);
      AddCityEditor(parent, current);
      Button(parent, Copy(u"定位权限、时区搜索与标识", u"Location permission, time zone search and user agent", u"定位權限、時區搜尋與識別"),
          base::BindRepeating(&AegisPageBubble::Expand, weak_.GetWeakPtr(), "city-details"));
      if (expanded_.contains("city-details")) {
        AddPrivacyGrid(parent);
        AddSiteUserAgent(parent);
        AppendMapPicker(parent);
      }
      return;
    }

    const auto device = Copy(u"跟随本机", u"This device", u"跟隨本機");
    const auto name = active == "device" ? device :
        !current.name.empty() ? base::UTF8ToUTF16(current.name) :
        !current.city.empty() ? base::UTF8ToUTF16(current.city) :
        Copy(u"自定义", u"Custom", u"自訂");
    const auto subtitle = active == "device"
        ? Copy(u"使用设备设置", u"Use device settings", u"使用裝置設定")
        : LanguageLabel(service->SiteContentLanguage(address_)) + u" · " + ZoneName(current.zone);
    const auto* built_in = FindPrivacyCity(active);
    auto heading = Copy(u"城市设置", u"City settings", u"城市設定");
    if (built_in) {
      std::string_view tag(built_in->language);
      const auto country = l10n_util::GetDisplayNameForCountry(
          tag.substr(tag.find('-') + 1), g_browser_process->GetApplicationLocale());
      if (!country.empty())
        heading = Copy(u"城市 · ", u"City · ", u"城市 · ") + country;
    }
    auto* card = parent->AddChildView(CreatePanel(0));
    card->SetBorder(views::CreateRoundedRectBorder(1, 13, ui::kColorSeparator));
    auto* hero = AddAction(card, heading + u" · " + name + u" · " + subtitle, Section("city"));
    auto* hero_layout = Horizontal(hero, 0, 100, 17);
    auto* column = hero->AddChildView(CreatePanel(4));
    column->SetCanProcessEventsWithinSubtree(false);
    column->SetPreferredSize(gfx::Size(std::max(110, (site_width_ - 52) / 2), 53));
    hero_layout->SetFlexForView(column, 1);
    auto* badge = column->AddChildView(std::make_unique<views::View>());
    Horizontal(badge, 4);
    PanelIcon(badge, vector_icons::kLocationOnIcon, 15);
    PanelText(badge, heading, 12, false, ui::kColorLabelForegroundSecondary);
    auto* city = column->AddChildView(std::make_unique<views::View>());
    Horizontal(city, 5);
    auto* title = PanelText(city, name, 22, true);
    title->SetMaximumWidthSingleLine(std::max(84, (site_width_ - 100) / 2));
    PanelIcon(city, vector_icons::kKeyboardArrowDownIcon, 20);
    hero->SetTooltipText(name + u" · " + subtitle);
    hero->SetScene(FindPrivacyCity(active) ? active : "device");

    auto library = Copy(u"我的预设", u"My presets", u"我的預設");
    if (!saved.empty()) library += u" (" + base::NumberToString16(saved.size()) + u")";
    PairedActions(card, kBookmarkManagerIcon, library, Section("city-library"),
                  kAddCircleIcon, Copy(u"存为预设", u"Save preset", u"存為預設"),
                  Section("privacy-advanced"));

    auto* locale = CityRow(parent, 335);
    auto field = [&](const gfx::VectorIcon& icon, const std::u16string& title,
                     const std::u16string& value, const char* key,
                     const std::u16string& compact = {}) {
      auto* button = AddAction(locale, title + u" · " + value, Section(key));
      auto* row = Horizontal(button, 8, 60, 6);
      PanelIcon(button, icon, 18);
      auto* labels = button->AddChildView(CreatePanel(4));
      labels->SetCanProcessEventsWithinSubtree(false);
      row->SetFlexForView(labels, 1);
      PanelText(labels, title, 12, false, ui::kColorLabelForegroundSecondary);
      PanelText(labels, compact.empty() ? value : compact, 14, true);
      PanelIcon(button, vector_icons::kKeyboardArrowRightFlippableIcon, 16);
      button->SetTooltipText(title + u" · " + value);
      if (site_width_ >= 335) {
        button->SetPreferredSize(gfx::Size(0, 62));
        StretchCityItem(locale, button);
      }
    };
    const auto tag = service->SiteContentLanguage(address_);
    // 双列卡片只显示有效语言码，完整的本地化名称保留给读屏和悬停提示。
    const auto language_code = LanguageLabel(tag);
    auto language = language_code;
    if (!tag.empty()) {
      const auto display = l10n_util::GetDisplayNameForLocale(
          tag, g_browser_process->GetApplicationLocale(), true);
      if (!display.empty())
        language = display + u" · " + language_code;
    }
    field(vector_icons::kGlobeIcon, Copy(u"语言", u"Language", u"語言"),
          language, "language", language_code);
    field(kScheduleIcon, Copy(u"时区", u"Time zone", u"時區"), ZoneName(current.zone), "zone");
    const auto coords = current.latitude && current.longitude
        ? base::UTF8ToUTF16(base::StringPrintf("%.3f, %.3f", *current.latitude, *current.longitude))
        : Copy(u"跟随本机", u"This device", u"跟隨本機");
    SiteRow(parent, vector_icons::kLocationOnIcon, Copy(u"位置", u"Location", u"位置"),
            Section("location"), coords);
    auto* rule = parent->AddChildView(std::make_unique<views::View>());
    rule->SetPreferredSize(gfx::Size(0, 1));
    rule->SetBackground(views::CreateSolidBackground(ui::kColorSeparator));
    AddSiteFingerprintControl(parent, true);
    // 电池 API 使用顶层主机的指纹策略，没有独立的授权或到期计时。
    const auto battery = service->IsFingerprintGuardDisabledForHost(address_)
        ? Copy(u"本站电池读取保护已关闭。选“跟随全局”并重新加载可撤销例外。",
               u"Battery protection is off for this site. Choose “Use global setting” and reload to remove the exception.",
               u"本站電池讀取防護已關閉。選「跟隨全域」並重新載入可撤銷例外。")
        : Copy(u"网页电池信息跟随本站指纹防护，暂停防护时也会暂停。",
               u"Battery access follows this site’s fingerprint protection, including pauses.",
               u"網頁電池資訊跟隨本站指紋防護，暫停防護時也會暫停。");
    auto* hint = PanelText(parent, battery, 12, false,
                           ui::kColorLabelForegroundSecondary);
    hint->SetMultiLine(true);
    hint->SetAllowCharacterBreak(true);
    const auto ua = service->SiteUserAgent(address_);
    SiteRow(parent, vector_icons::kDevicesIcon, u"User Agent", Section("ua"),
            ua.empty() ? Copy(u"系统默认", u"System default", u"系統預設")
            : ua == WindowsChromeUserAgent() ? u"Windows · Chrome"
            : ua == AndroidChromeUserAgent() ? u"Android · Chrome"
                                             : Copy(u"自定义", u"Custom", u"自訂"));
  }

  void AddSiteFingerprintControl(views::View* parent, bool compact = false) {
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service)
      return;
    const auto title = Copy(u"指纹防护", u"Fingerprint protection", u"指紋防護");
    if (compact) {
      parent = parent->AddChildView(std::make_unique<views::View>());
      auto* layout = Horizontal(parent, 10, 46, 6);
      PanelIcon(parent, vector_icons::kFingerprintIcon, 18);
      layout->SetFlexForView(PanelText(parent, title, 14, true), 1);
    } else {
      AddLabel(parent, title);
    }
    std::vector<ui::SimpleComboboxModel::Item> items;
    items.emplace_back(Copy(u"跟随全局", u"Use global setting", u"跟隨全域"));
    items.emplace_back(Copy(u"本站固定", u"Fixed for this site", u"本站固定"));
    items.emplace_back(Copy(u"每次启动随机", u"New sample each launch", u"每次啟動隨機"));
    items.emplace_back(Copy(u"本站关闭", u"Off for this site", u"本站關閉"));
    const bool fingerprint_off = service->IsFingerprintGuardDisabledForHost(address_);
    const auto mode = service->GetFingerprintSampleMode(address_);
    const size_t selected = fingerprint_off ? 3
                           : mode == aegis::AegisService::FingerprintSampleMode::kFixed ? 1
                           : mode == aegis::AegisService::FingerprintSampleMode::kLaunch ? 2
                                                                                        : 0;
    auto* select = parent->AddChildView(std::make_unique<views::Combobox>(
        std::make_unique<ui::SimpleComboboxModel>(std::move(items))));
    select->GetViewAccessibility().SetName(title);
    select->SetSelectedIndex(selected);
    select->SetCallback(base::BindRepeating(
        &AegisPageBubble::SaveSiteFingerprint, base::Unretained(this), select));
    const std::string mark = service->FingerprintSampleMark(address_);
    const auto sample = Copy(u"样本", u"Sample", u"樣本") + u" · " +
        (mark.empty() ? Copy(u"尚无", u"none", u"尚無") : base::UTF8ToUTF16(mark));
    if (compact) {
      const auto status = service->IsFingerprintGuardEnabled() && !fingerprint_off
          ? Copy(u"已开启", u"On", u"已開啟") : Copy(u"已关闭", u"Off", u"已關閉");
      select->SetTooltipText(status + u" · " + sample);
      select->GetViewAccessibility().SetDescription(status + u" · " + sample);
      select->SetPreferredSize(gfx::Size(std::min(std::max(110, site_width_ - 220),
                                                  UseChinese() ? 142 : 184), 34));
    } else {
      AddLabel(parent, sample);
    }
  }

  void SaveSiteFingerprint(views::Combobox* select) {
    if (!Valid() || !select->GetSelectedIndex()) {
      return;
    }
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service || !select->GetSelectedIndex()) {
      return;
    }
    const size_t index = *select->GetSelectedIndex();
    if (index == 3) {
      (void)service->SetFingerprintGuardDisabledForHost(address_, true);
    } else {
      (void)service->SetFingerprintGuardDisabledForHost(address_, false);
      const auto mode = index == 1
                            ? aegis::AegisService::FingerprintSampleMode::kFixed
                        : index == 2
                            ? aegis::AegisService::FingerprintSampleMode::kLaunch
                            : aegis::AegisService::FingerprintSampleMode::kFollow;
      (void)service->SetFingerprintSampleMode(address_, mode);
    }
    privacy_reload_pending_ = true;
    RefreshSoon();
  }

  std::string ChromeUserAgentToken() const {
    const std::string version(version_info::GetVersionNumber());
    const size_t dot = version.find('.');
    return (dot == std::string::npos ? version : version.substr(0, dot)) + ".0.0.0";
  }

  std::string WindowsChromeUserAgent() const {
    return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
           ChromeUserAgentToken() + " Safari/537.36";
  }

  std::string AndroidChromeUserAgent() const {
    return "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
           ChromeUserAgentToken() + " Mobile Safari/537.36";
  }

  void AddSiteUserAgent(views::View* parent) {
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) {
      return;
    }
    const std::u16string title = u"User Agent";
    AddLabel(parent, title);
    const std::string saved = service->SiteUserAgent(address_);
    const std::string windows = WindowsChromeUserAgent();
    const std::string android = AndroidChromeUserAgent();
    std::vector<ui::SimpleComboboxModel::Item> items;
    items.emplace_back(Copy(u"跟随浏览器", u"Browser default", u"跟隨瀏覽器"));
    items.emplace_back(Copy(u"Windows · Chrome", u"Windows · Chrome", u"Windows · Chrome"));
    items.emplace_back(Copy(u"Android · Chrome", u"Android · Chrome", u"Android · Chrome"));
    items.emplace_back(Copy(u"自定义", u"Custom", u"自訂"));
    const size_t selected = editing_ua_ ? 3 : saved.empty() ? 0
                           : saved == windows ? 1
                           : saved == android ? 2
                                              : 3;
    auto* select = parent->AddChildView(std::make_unique<views::Combobox>(
        std::make_unique<ui::SimpleComboboxModel>(std::move(items))));
    select->GetViewAccessibility().SetName(title);
    select->SetSelectedIndex(selected);
    select->SetCallback(base::BindRepeating(&AegisPageBubble::SaveSiteUserAgentChoice,
                                            base::Unretained(this), select));
    if (selected == 3) {
      auto* field = parent->AddChildView(std::make_unique<views::Textfield>());
      field->SetText(base::UTF8ToUTF16(saved));
      field->SetPlaceholderText(Copy(u"完整 User-Agent", u"Full user agent", u"完整 User-Agent"));
      field->GetViewAccessibility().SetName(title);
      ua_custom_subscription_ = field->AddTextChangedCallback(base::BindRepeating(
          &AegisPageBubble::SaveCustomUserAgent, base::Unretained(this), field));
    }
    AddLabel(parent, Copy(u"页面、iframe 和请求头使用同一个标识。重新加载后生效。",
                          u"The page, iframes, and request headers use this same identity after reload.",
                          u"頁面、iframe 和請求標頭使用同一個識別。重新載入後生效。"));
  }

  void SaveSiteUserAgentChoice(views::Combobox* select) {
    if (!Valid() || !select->GetSelectedIndex()) {
      return;
    }
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) {
      return;
    }
    const size_t index = *select->GetSelectedIndex();
    std::optional<std::string> value;
    if (index == 1) {
      value = WindowsChromeUserAgent();
    } else if (index == 2) {
      value = AndroidChromeUserAgent();
    } else if (index == 3) {
      // 选择自定义只打开编辑框，不写入占位文字或重置原设置。
      editing_ua_ = true;
      RefreshSoon();
      return;
    }
    editing_ua_ = false;
    if (service->SetSiteUserAgent(address_, std::move(value))) {
      NoteAdvancedPrivacyEdit();
      privacy_reload_pending_ = true;
      RefreshSoon();
    }
  }

  void SaveCustomUserAgent(views::Textfield* field) {
    if (!Valid() || !field) {
      return;
    }
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) {
      return;
    }
    editing_ua_ = true;
    const std::string text = base::UTF16ToUTF8(field->GetText());
    if (!service->SetSiteUserAgent(address_, text.empty() ? std::nullopt
                                                          : std::make_optional(text))) {
      notice_ = Copy(u"标识不能包含换行，并且要短于 256 个字符。",
                     u"The user agent cannot contain line breaks and must be shorter than 256 characters.",
                     u"識別不能包含換行，並且要短於 256 個字元。");
    } else {
      NoteAdvancedPrivacyEdit();
    }
    privacy_reload_pending_ = true;
  }

  std::unique_ptr<ui::SimpleComboboxModel> TimeZoneModel(
      const std::string& saved, size_t& selected) {
    zone_ids_.clear();
    zone_ids_.push_back("");
    std::vector<ui::SimpleComboboxModel::Item> items;
    items.emplace_back(Copy(u"跟随浏览器", u"Browser default", u"跟隨瀏覽器"));
    selected = 0;
    const std::string query = base::ToLowerASCII(base::UTF16ToUTF8(zone_query_text_));
    for (const auto& zone : kReadingTimeZones) {
      const std::string haystack = base::ToLowerASCII(std::string(zone.city) + " " + zone.id);
      if (!query.empty() && haystack.find(query) == std::string::npos &&
          saved != zone.id) {
        continue;
      }
      if (saved == zone.id) {
        selected = items.size();
      }
      items.emplace_back(base::UTF8ToUTF16(zone.id));
      zone_ids_.push_back(zone.id);
    }
    // 保留未列入常用城市的已选时区。只为尚未列出的 IANA 名称增加候选。
    if (!saved.empty() && !selected) {
      selected = items.size();
      items.emplace_back(base::UTF8ToUTF16(saved));
      zone_ids_.push_back(saved);
    }
    if (query.find('/') != std::string::npos &&
        !std::ranges::any_of(zone_ids_, [&](const std::string& id) {
          return base::EqualsCaseInsensitiveASCII(id, query);
        })) {
      items.emplace_back(zone_query_text_);
      zone_ids_.push_back(base::UTF16ToUTF8(zone_query_text_));
    }
    return std::make_unique<ui::SimpleComboboxModel>(std::move(items));
  }

  void AddSiteTimeZone(views::View* parent) {
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) {
      return;
    }
    const auto title = Copy(u"时区", u"Time zone", u"時區");
    AddLabel(parent, title);
    auto* query_field = parent->AddChildView(std::make_unique<views::Textfield>());
    query_field->SetPlaceholderText(Copy(u"搜索城市或 IANA 时区", u"Search a city or IANA time zone", u"搜尋城市或 IANA 時區"));
    query_field->GetViewAccessibility().SetName(Copy(u"搜索时区", u"Search time zones", u"搜尋時區"));
    query_field->SetText(zone_query_text_);
    zone_query_ = query_field;
    zone_query_subscription_ = query_field->AddTextChangedCallback(base::BindRepeating(
        &AegisPageBubble::FilterTimeZones, base::Unretained(this)));
    size_t selected;
    auto* select = parent->AddChildView(std::make_unique<views::Combobox>(
        TimeZoneModel(service->SiteTimeZone(address_), selected)));
    select->GetViewAccessibility().SetName(title);
    select->SetSelectedIndex(selected);
    zone_select_ = select;
    select->SetCallback(base::BindRepeating(&AegisPageBubble::SaveSiteTimeZone,
                                            base::Unretained(this), select));
  }

  void FilterTimeZones() {
    if (!zone_query_ || !zone_select_) {
      return;
    }
    zone_query_text_ = std::u16string(zone_query_->GetText());
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) {
      return;
    }
    size_t selected;
    zone_select_->SetOwnedModel(
        TimeZoneModel(service->SiteTimeZone(address_), selected));
    zone_select_->SetSelectedIndex(selected);
  }

  void SaveSiteTimeZone(views::Combobox* select) {
    if (!Valid() || !select->GetSelectedIndex()) {
      return;
    }
    const size_t index = *select->GetSelectedIndex();
    if (index >= zone_ids_.size()) {
      return;
    }
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service) {
      return;
    }
    const std::string& zone = zone_ids_[index];
    if (service->SetSiteTimeZone(address_, zone.empty() ? std::nullopt
                                                        : std::make_optional(zone))) {
      NoteAdvancedPrivacyEdit();
      privacy_reload_pending_ = true;
      RefreshSoon();
    } else {
      notice_ = Copy(u"无法识别这个时区。请用城市名或 IANA 名称，例如 America/New_York。",
                     u"That time zone was not recognized. Use a city or an IANA name such as America/New_York.",
                     u"無法識別這個時區。請用城市名或 IANA 名稱，例如 America/New_York。");
      RefreshSoon();
    }
  }

  void AddSiteLanguageControl(views::View* parent) {
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service || !address_.SchemeIsHTTPOrHTTPS()) {
      return;
    }
    const auto title = Copy(u"语言", u"Language", u"語言");
    AddLabel(parent, title);
    std::vector<ui::SimpleComboboxModel::Item> items;
    if (aegis::AegisService::CanInheritSiteContentLanguage(address_)) {
      items.emplace_back(Copy(u"继承主域设置", u"Use parent site setting",
                              u"繼承主網域設定"));
    }
    const size_t browser_default_index = items.size();
    items.emplace_back(Copy(u"跟随浏览器", u"Browser default", u"跟隨瀏覽器"));
    const auto saved = service->HostContentLanguage(address_);
    size_t selected = saved.has_value() ? browser_default_index : 0;
    for (const auto& language : aegis::AegisService::kSiteLanguages) {
      if (saved && language.tag == *saved) {
        selected = items.size();
      }
      items.emplace_back(std::u16string(language.name));
    }
    auto* select = parent->AddChildView(std::make_unique<views::Combobox>(
        std::make_unique<ui::SimpleComboboxModel>(std::move(items))));
    select->GetViewAccessibility().SetName(title);
    select->SetSelectedIndex(selected);
    select->SetCallback(base::BindRepeating(&AegisPageBubble::SaveSiteLanguage,
                                            base::Unretained(this), select,
                                            browser_default_index));
  }

  void SaveSiteLanguage(views::Combobox* select, size_t browser_default_index) {
    if (!Valid() || !select->GetSelectedIndex()) {
      return;
    }
    const size_t index = *select->GetSelectedIndex();
    const auto languages = base::span(aegis::AegisService::kSiteLanguages);
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service || index > browser_default_index + languages.size()) {
      return;
    }
    std::optional<std::string> value;
    if (index == browser_default_index) {
      value.emplace();
    } else if (index > browser_default_index) {
      value.emplace(languages[index - browser_default_index - 1].tag);
    }
    if (service->SetHostContentLanguage(address_, std::move(value))) {
      NoteAdvancedPrivacyEdit();
      privacy_reload_pending_ = true;
      RefreshSoon();
    }
  }
  enum class LocationChoice : size_t { kDevice = 0, kAsk = 1, kBlock = 2, kPin = 3 };

  views::View* AddPrivacyCell(views::View* row, views::BoxLayout* layout) {
    auto* cell = row->AddChildView(std::make_unique<views::View>());
    auto* cell_layout = cell->SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kVertical, gfx::Insets(), 6));
    cell_layout->set_cross_axis_alignment(
        views::BoxLayout::CrossAxisAlignment::kStretch);
    layout->SetFlexForView(cell, 1);
    return cell;
  }

  void AddPrivacyGrid(views::View* parent) {
    auto add_row = [&]() {
      auto* row = parent->AddChildView(std::make_unique<views::View>());
      auto* layout = row->SetLayoutManager(std::make_unique<views::BoxLayout>(
          views::BoxLayout::Orientation::kHorizontal, gfx::Insets(), 16));
      layout->set_cross_axis_alignment(views::BoxLayout::CrossAxisAlignment::kStart);
      return std::pair<views::View*, views::BoxLayout*>(row, layout);
    };
    auto first = add_row();
    AddSiteTimeZone(AddPrivacyCell(first.first, first.second));
    AddSiteLanguageControl(AddPrivacyCell(first.first, first.second));
    AddSiteLocationControl(parent);
  }

  bool WriteLocationPermission(std::optional<ContentSetting> setting) {
    if (!Valid() || !net::IsUrlPotentiallyTrustworthy(address_)) {
      return false;
    }
    auto* profile = browser_->GetProfile();
    auto* client = permissions::PermissionsClient::Get();
    auto* map = client->GetSettingsMap(profile);
    const GURL origin = url::Origin::Create(address_).GetURL();
    const auto type = content_settings::GeolocationContentSettingsType();
    content_settings::SettingInfo info;
    map->GetPermissionSetting(origin, origin, type, &info);
    if (info.source != content_settings::SettingSource::kUser) {
      return false;
    }
    if (!setting.has_value() || *setting != CONTENT_SETTING_BLOCK) {
      client->GetPermissionDecisionAutoBlocker(profile)->RemoveEmbargoAndResetCounts(origin, type);
    }
    if (base::FeatureList::IsEnabled(permissions::features::kPermissionHeuristicAutoGrant)) {
      client->GetPermissionActionsHistory(profile)->ResetHeuristicData(origin, type);
    }
    if (setting.has_value() && *setting == CONTENT_SETTING_ASK &&
        info.metadata.session_model() == content_settings::mojom::SessionModel::ONE_TIME) {
      map->SetPermissionSettingDefaultScope(origin, origin, type, std::nullopt);
    }
    std::optional<PermissionSetting> value;
    if (setting) {
      value = content_settings::PermissionSettingsRegistry::GetInstance()
                  ->Get(type)->delegate().ToPermissionSetting(*setting);
    }
    map->SetPermissionSettingDefaultScope(origin, origin, type, value);
    return true;
  }

  void AddSiteLocationControl(views::View* parent) {
    const auto title = Copy(u"定位", u"Location", u"定位");
    AddLabel(parent, title);
    if (!net::IsUrlPotentiallyTrustworthy(address_)) {
      AddLabel(parent, Copy(u"此页面无法使用定位。",
                            u"This page cannot use location.",
                            u"此頁面無法使用定位。"));
      return;
    }
    auto* profile = browser_->GetProfile();
    auto* client = permissions::PermissionsClient::Get();
    auto* map = client->GetSettingsMap(profile);
    const GURL origin = url::Origin::Create(address_).GetURL();
    const auto type = content_settings::GeolocationContentSettingsType();
    content_settings::SettingInfo info;
    const auto setting = map->GetPermissionSetting(origin, origin, type, &info);
    const auto& delegate =
        content_settings::PermissionSettingsRegistry::GetInstance()->Get(type)->delegate();
    const bool blocked = delegate.IsBlocked(setting);
    const bool managed = info.source != content_settings::SettingSource::kUser;
    auto* service = ServiceForWebContents(browser_, source_.get());
    const auto pin = service ? service->SiteGeolocationPin(address_) : std::nullopt;
    std::vector<ui::SimpleComboboxModel::Item> items;
    LocationChoice choice = LocationChoice::kDevice;
    if (managed) {
      items.emplace_back(Copy(u"受管理", u"Managed", u"受管理"));
      choice = LocationChoice::kDevice;
    } else {
      items.emplace_back(Copy(u"跟随设备", u"This device", u"跟隨裝置"));
      items.emplace_back(Copy(u"询问", u"Ask", u"詢問"));
      items.emplace_back(Copy(u"阻止", u"Block", u"阻止"));
      items.emplace_back(Copy(u"地图选点", u"Map pin", u"地圖選點"));
      if (pin) {
        choice = LocationChoice::kPin;
      } else if (blocked) {
        choice = LocationChoice::kBlock;
      } else if (!delegate.IsAnyPermissionAllowed(setting) &&
                 !delegate.IsUndecided(setting)) {
        choice = LocationChoice::kAsk;
      }
    }
    auto* select = parent->AddChildView(std::make_unique<views::Combobox>(
        std::make_unique<ui::SimpleComboboxModel>(std::move(items))));
    select->GetViewAccessibility().SetName(title);
    select->SetSelectedIndex(static_cast<size_t>(choice));
    select->SetEnabled(!managed);
    if (!managed) {
      select->SetCallback(base::BindRepeating(&AegisPageBubble::SaveSiteLocation,
                                              base::Unretained(this), select));
    }
    if (pin && !show_map_picker_) {
      Button(parent,
             base::UTF8ToUTF16(base::StringPrintf("%.4f, %.4f", pin->latitude, pin->longitude)),
             base::BindRepeating(&AegisPageBubble::PickMapPin, base::Unretained(this)));
    }
  }

  void AppendMapPicker(views::View* parent) {
    if (!show_map_picker_) {
      return;
    }
    AddLabel(parent, Copy(u"在地图上点一下，再使用这个点。允许定位后，本站调用定位接口会读到它。",
                          u"Click the map, then use this point. After location is allowed, this site reads that point.",
                          u"在地圖上點一下，再使用這個點。允許定位後，本站呼叫定位介面會讀到它。"));
    auto* readout = AddLabel(
        parent, MapCoordinates(pending_pin_latitude_, pending_pin_longitude_));
    auto* canvas = parent->AddChildView(std::make_unique<MapPinCanvas>(
        pending_pin_latitude_, pending_pin_longitude_, true,
        base::BindRepeating(&AegisPageBubble::OnMapPicked, base::Unretained(this))));
    canvas->SetPreferredSize(gfx::Size(std::min(500, site_width_ - 48), 220));
    canvas->set_readout(readout);
    Button(parent, Copy(u"使用这个点", u"Use this point", u"使用這個點"),
           base::BindRepeating(&AegisPageBubble::SavePendingMapPin, base::Unretained(this)));
    Button(parent, Copy(u"取消", u"Cancel", u"取消"),
           base::BindRepeating(&AegisPageBubble::CancelMapPin, base::Unretained(this)));
  }

  void SaveSiteLocation(views::Combobox* select) {
    if (!Valid() || !select->GetSelectedIndex() ||
        !net::IsUrlPotentiallyTrustworthy(address_)) {
      return;
    }
    const auto choice = static_cast<LocationChoice>(*select->GetSelectedIndex());
    if (choice == LocationChoice::kPin) {
      PickMapPin();
      return;
    }
    show_map_picker_ = false;
    if (auto* service = ServiceForWebContents(browser_, source_.get())) {
      service->SetSiteGeolocationPin(address_, std::nullopt);
    }
    const std::optional<ContentSetting> setting =
        choice == LocationChoice::kBlock ? std::optional<ContentSetting>(CONTENT_SETTING_BLOCK)
        : choice == LocationChoice::kAsk ? std::optional<ContentSetting>(CONTENT_SETTING_ASK)
                                         : std::nullopt;
    if (!WriteLocationPermission(setting)) {
      notice_ = Copy(u"这个网站的定位由其他规则管理，盾牌不能改。",
                     u"Location for this site is managed elsewhere.",
                     u"這個網站的定位由其他規則管理，盾牌不能改。");
    }
    NoteAdvancedPrivacyEdit();
    RefreshSoon();
  }

  void PickMapPin() {
    if (!Valid()) {
      return;
    }
    if (!show_map_picker_) {
      pending_pin_latitude_ = 25.0330;
      pending_pin_longitude_ = 121.5650;
      if (auto* service = ServiceForWebContents(browser_, source_.get())) {
        if (const auto pin = service->SiteGeolocationPin(address_)) {
          pending_pin_latitude_ = pin->latitude;
          pending_pin_longitude_ = pin->longitude;
        }
      }
    }
    show_map_picker_ = true;
    RefreshSoon();
  }

  void OnMapPicked(double latitude, double longitude) {
    pending_pin_latitude_ = latitude;
    pending_pin_longitude_ = longitude;
  }

  void SavePendingMapPin() {
    show_map_picker_ = false;
    SaveMapPin(pending_pin_latitude_, pending_pin_longitude_);
  }

  void CancelMapPin() {
    show_map_picker_ = false;
    RefreshSoon();
  }

  void SaveMapPin(double latitude, double longitude) {
    if (!Valid()) {
      return;
    }
    auto* service = ServiceForWebContents(browser_, source_.get());
    if (!service ||
        !service->SetSiteGeolocationPin(
            address_, aegis::AegisService::GeolocationPin{latitude, longitude})) {
      notice_ = Copy(u"这个地图点没有保存。", u"The map pin was not saved.",
                     u"這個地圖點沒有儲存。");
      RefreshSoon();
      return;
    }
    NoteAdvancedPrivacyEdit();
    RefreshSoon();
  }

#endif  // BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)

  // 保存回执只能重载发起修改的当前文档，不打断新导航或自动重发 POST。
  // 使用单个标签的控制器，避免浏览器的多选标签刷新命令波及其他页面。
  void ApplySiteChange(bool keep_open = false) {
    if (!Valid())
      return;
    if (keep_open)
      Build();
    auto& controller = source_->GetController();
    auto* entry = controller.GetLastCommittedEntry();
    if (entry && !entry->GetHasPostData() && !controller.GetPendingEntry() &&
        !source_->HasUncommittedNavigationInPrimaryMainFrame()) {
      base::AutoReset<bool> starting(&starting_tools_reload_, keep_open);
      controller.Reload(content::ReloadType::NORMAL, true);
    }
    if (!keep_open && GetWidget())
      GetWidget()->Close();
  }

  // 只接续当前开关同步触发的主文档重载。独立导航仍受 Valid 的文档校验约束。
  void DidStartNavigation(content::NavigationHandle* navigation) override {
    if (starting_tools_reload_ && navigation->IsInPrimaryMainFrame() &&
        !navigation->IsRendererInitiated() && navigation->GetURL() == address_ &&
        navigation->GetReloadType() == content::ReloadType::NORMAL) {
      document_ = base::NumberToString(navigation->GetNavigationId());
    }
  }

  void DidFinishNavigation(content::NavigationHandle* navigation) override {
    LocationBarBubbleDelegateView::DidFinishNavigation(navigation);
    if (navigation->IsInPrimaryMainFrame() && !navigation->IsSameDocument() &&
        base::NumberToString(navigation->GetNavigationId()) == document_ &&
        (!navigation->HasCommitted() || navigation->IsErrorPage() || !Valid()) &&
        GetWidget()) {
      GetWidget()->Close();
    }
  }
  // 按按钮上显示的动作写入目标状态，重复点击不会反转其他标签刚保存的选择。
  void SetSiteProtectionEnabled(bool enabled) {
    if (!Valid()) return;
    if (auto* service = ServiceForWebContents(browser_, source_.get())) {
      service->SetSiteProtectionEnabled(summary_.site_key, enabled);
      if (kUnifiedShield) {
        ApplySiteChange();
        return;
      }
      summary_ = service->GetPageSummary(source_.get());
      notice_ = Copy(u"保护设置已保存，重新加载后应用。", u"Protection saved. Reload to apply.", u"保護設定已儲存，重新載入後套用。");
      RefreshSoon();
    }
  }
  aegis::access::AccessSiteProxyBubbleController* AccessBubble() const {
    return aegis::access::AccessSiteProxyBubbleController::GetOrCreate(
        browser_->GetProfile());
  }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  bool UseAccountNode(aegis::access::AccessSiteProxyBubbleController* controller,
                      const aegis::access::AccessSiteProxyBubbleSnapshot& snap,
                      aegis::access::AccountNodeStatus state) const {
    auto* profile = browser_->GetProfile();
    return state != aegis::access::AccountNodeStatus::kOff ||
        (!snap.toggle_on && aegis::access::UsesAccountNode(profile,
            profile->IsOffTheRecord() && !controller->GetFailedNavigationRetryHandler().is_null()));
  }

  base::OnceClosure CaptureSiteProxyReload() const {
    auto* helper = aegis::access::AccessNavigationRetryTabHelper::FromWebContents(
        source_.get());
    auto reload = helper ? helper->CaptureSiteProxyReload() : base::OnceClosure();
    if (!reload) return {};
    return base::BindOnce(
        [](base::WeakPtr<BrowserWindowInterface> browser,
           base::WeakPtr<content::WebContents> tab, base::OnceClosure reload) {
          if (browser && tab &&
              browser->GetTabStripModel()->GetActiveWebContents() == tab.get()) {
            std::move(reload).Run();
          }
        }, browser_->GetWeakPtr(), source_, std::move(reload));
  }
#endif
  // Trusted URL for Access is the committed navigation only (address_).
  void ToggleSiteProxy() {
    if (!Valid()) {
      return;
    }
    auto* controller = AccessBubble();
    if (!controller) {
      return;
    }
    const auto snap = controller->SnapshotForCommittedUrl(address_);
    if (!snap.has_trusted_site || !snap.toggle_enabled) {
      return;
    }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    auto* profile = browser_->GetProfile();
    using AccountStatus = aegis::access::AccountNodeStatus;
    const auto account_status = aegis::access::AccountNodeForSite(profile, snap.host.value);
    if (UseAccountNode(controller, snap, account_status)) {
      auto weak = weak_.GetWeakPtr();
      if (snap.toggle_on) {
        controller->RequestHostProxySession(snap.host, false, base::BindOnce(
            &aegis::access::DisableAccountNodeSite, browser_->GetProfile(), snap.host.value));
      } else if (snap.connection != aegis::access::AccessSiteConnectionState::kConnecting) {
        auto reload = account_status == AccountStatus::kOff && address_.SchemeIs("https")
                          ? CaptureSiteProxyReload() : base::OnceClosure();
        aegis::access::ToggleAccountNodeSite(profile, snap.host.value, std::move(reload));
      }
      if (weak) weak->RefreshSoon();
      return;
    }
    auto reload = snap.toggle_on ? base::OnceClosure() : CaptureSiteProxyReload();
    controller->RequestHostProxySession(snap.host, !snap.toggle_on, std::move(reload));
#else
    controller->RequestHostProxySession(snap.host, !snap.toggle_on);
#endif
    RefreshSoon();
  }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  void UpdateQuotaVisibility() {
    auto* widget = GetWidget();
    const bool visible = expanded_.contains("access-quota") && widget &&
        widget->IsVisibleOnScreen();
    if (!visible) {
      quota_visibility_.RunAndReset();
      return;
    }
    if (quota_visibility_) return;
    if (auto* service = ServiceForWebContents(browser_, source_.get())) {
      quota_visibility_ = service->ObserveAccessAccountUsage();
    }
  }

  void PaintQuota() {
    if (!quota_status_ || !quota_values_ || !quota_freshness_) return;
    auto* service = ServiceForWebContents(browser_, source_.get());
    const auto snapshot = service ? service->CurrentAccessAccountSnapshot()
                                  : base::DictValue();
    const auto* state = snapshot.FindString("state");
    const auto* data = snapshot.FindDict("entitlement");
    const auto* status = data ? data->FindString("status") : nullptr;
    const bool stale = snapshot.FindBool("stale").value_or(false);
    std::u16string status_text;
    std::u16string values;
    std::u16string freshness;
    if (!status) {
      if (state && *state == "signed_out") {
        status_text = Copy(u"尚未绑定额度查询账户", u"No usage account is bound",
                           u"尚未綁定額度查詢帳戶");
      } else if (state && *state == "loading") {
        status_text = Copy(u"正在查询额度…", u"Loading usage…", u"正在查詢額度…");
      } else {
        status_text = Copy(u"额度查询失败，请刷新",
                           u"Usage unavailable. Refresh to retry.",
                           u"額度查詢失敗，請重新整理");
      }
    } else if (*status == "not_subscribed") {
      status_text = Copy(u"尚无有效套餐", u"No active plan", u"尚無有效方案");
    } else {
      status_text = *status == "expired"
          ? Copy(u"授权已到期", u"Authorization expired", u"授權已到期")
          : *status == "exhausted"
              ? Copy(u"服务端报告：额度已耗尽", u"Service reports quota exhausted",
                     u"伺服器回報：額度已耗盡")
              : Copy(u"服务端报告：额度有效", u"Service reports available quota",
                     u"伺服器回報：額度有效");
      const auto row = [&](std::u16string title, std::u16string value) {
        if (!values.empty()) values += u"\n";
        values += std::move(title) + u"  " + std::move(value);
      };
      const auto bytes = [&](std::string_view key) -> std::u16string {
        const auto* value = data->FindString(key);
        return value ? aegis::access::FormatAccessUsageBytes(*value) : u"—";
      };
      const auto timestamp = [&](std::string_view key) -> std::u16string {
        const auto value = data->FindDouble(key);
        if (!value) return u"—";
        return base::TimeFormatShortDateAndTime(
            base::Time::FromMillisecondsSinceUnixEpoch(static_cast<int64_t>(*value)));
      };
      row(Copy(u"总额度", u"Total quota", u"總額度"), bytes("quotaBytes"));
      row(Copy(u"已用", u"Used", u"已用"), bytes("usedBytes"));
      if (const auto* available = data->FindString("availableBytes")) {
        if (*status == "active" && *available == "0") {
          status_text = Copy(u"剩余额度已预留，暂不可用", u"Remaining quota is reserved",
                             u"剩餘額度已預留，暫時無法使用");
        }
        row(Copy(u"预留流量", u"Reserved data", u"預留流量"), bytes("heldBytes"));
        row(Copy(u"当前可用", u"Available now", u"目前可用"), bytes("availableBytes"));
      } else {
        row(Copy(u"剩余", u"Remaining", u"剩餘"), bytes("remainingBytes"));
      }
      row(Copy(u"上传", u"Uploaded", u"上傳"), bytes("uploadedBytes"));
      row(Copy(u"下载", u"Downloaded", u"下載"), bytes("downloadedBytes"));
      const auto* quota_source = data->FindString("quotaSource");
      const bool alpha = quota_source && *quota_source == "3xui_alpha";
      row(alpha ? Copy(u"查询授权截止", u"Query authorization expiry", u"查詢授權截止")
                : Copy(u"到期时间", u"Expiry", u"到期時間"), timestamp("expiresAt"));
      if (alpha) {
        row(Copy(u"来源", u"Source", u"來源"), u"3X-UI Alpha");
        const auto* mode = data->FindString("panelExpiryMode");
        row(Copy(u"节点到期", u"Node expiry", u"節點到期"),
            mode && *mode == "none"
                ? Copy(u"未设到期", u"No expiry configured", u"未設到期")
                : timestamp("panelExpiresAt"));
      }
      row(Copy(u"服务端测量时间", u"Source measurement time", u"伺服器測量時間"),
          timestamp("measuredAt"));
      row(Copy(u"数据接收时间", u"Source receipt time", u"資料接收時間"),
          timestamp("receivedAt"));
      const auto* age = data->FindString("freshness");
      if (age && *age == "current") {
        freshness = Copy(u"用量测量较新", u"Recent usage measurement", u"用量測量較新");
      } else if (age && *age == "delayed") {
        freshness = Copy(u"用量同步有延迟", u"Usage synchronization delayed",
                         u"用量同步有延遲");
      } else {
        freshness = Copy(u"用量测量时间未知或数据已陈旧",
                         u"Measurement time unknown or usage stale",
                         u"用量測量時間未知或資料已陳舊");
      }
    }
    if (stale) {
      status_text = Copy(u"这是上次查询结果，当前额度尚未确认",
                         u"Last result; current balance is unconfirmed",
                         u"這是上次查詢結果，目前額度尚未確認");
      freshness.clear();
    }
    const auto set = [](views::Label* label, std::u16string text) {
      if (label->GetText() != text) label->SetText(text);
      label->SetVisible(!text.empty());
    };
    set(quota_status_, std::move(status_text));
    set(quota_values_, std::move(values));
    set(quota_freshness_, std::move(freshness));
  }

  void RefreshQuota() {
    if (!Valid() || !expanded_.contains("access-quota")) return;
    if (auto* service = ServiceForWebContents(browser_, source_.get())) {
      service->QueryCurrentAccessAccount(base::BindOnce(
          [](base::WeakPtr<AegisPageBubble> bubble, base::DictValue) {
            if (bubble && bubble->Valid()) bubble->PaintQuota();
          }, weak_.GetWeakPtr()));
    }
  }

  void AppendQuota(views::View* parent, bool show_button = true) {
    auto* profile = browser_->GetProfile();
    if (!profile->IsRegularProfile() || profile->IsOffTheRecord()) return;
    if (show_button)
      Button(parent, Copy(u"Access 账户额度", u"Access account usage", u"Access 帳戶額度"),
           base::BindRepeating(&AegisPageBubble::Expand, base::Unretained(this),
                               std::string("access-quota")));
    if (!expanded_.contains("access-quota")) return;
    quota_status_ = AddLabel(parent, {});
    quota_values_ = AddLabel(parent, {});
    quota_values_->SetSelectable(true);
    quota_freshness_ = AddLabel(parent, {});
    Button(parent, Copy(u"刷新额度", u"Refresh usage", u"重新整理額度"),
           base::BindRepeating(&AegisPageBubble::RefreshQuota,
                               base::Unretained(this)));
    UpdateQuotaVisibility();
    PaintQuota();
  }

  void AppendCoreLogs(views::View* parent,
                      aegis::access::AccessSiteProxyBubbleController* controller,
                      bool show_button = true) {
    if (!controller->CanViewCoreLogs()) return;
    if (show_button)
      Button(parent, Copy(u"本机代理诊断日志", u"Local proxy diagnostic logs", u"本機代理診斷日誌"),
           base::BindRepeating(&AegisPageBubble::Expand, base::Unretained(this),
                               std::string("core-logs")));
    if (!expanded_.contains("core-logs")) return;
    AddLabel(parent, browser_->GetProfile()->IsOffTheRecord()
        ? Copy(u"隐私浏览日志", u"Private browsing logs", u"私密瀏覽日誌")
        : Copy(u"普通浏览日志", u"Regular browsing logs", u"一般瀏覽日誌"));
    AddLabel(parent, Copy(u"两种模式的日志分开保存在本机，退出后仍保留最近 128 条。清除日志或选择 none 只删除当前模式的历史，不会删除已保存或已分享的副本。",
        u"Regular and private logs are saved separately on this device. The latest 128 entries survive quitting. Clear logs or choose none to delete this mode’s history. Saved and shared copies remain.",
        u"兩種模式的日誌分開儲存在本機，結束後仍保留最近 128 筆。清除日誌或選擇 none 只會刪除目前模式的歷史，不會刪除已儲存或已分享的副本。"));
    AddLabel(parent, Copy(u"当前级别：", u"Level: ", u"目前層級：") +
                     base::UTF8ToUTF16(controller->core_logs()->Level()));
    AddLabel(parent, Copy(u"提高详细程度需重新启动代理核心；降低级别立即过滤。",
        u"More detail starts with the next proxy core launch. Lower detail filters immediately.",
        u"提高詳細程度需重新啟動代理核心；降低層級會立即篩選。"));
    for (auto level : aegis::access::kCoreLogLevels) {
      Button(parent, base::UTF8ToUTF16(level),
          base::BindRepeating([](AegisPageBubble* self, std::string level) {
            if (!self->Valid()) return;
            self->log_clear_requested_ = false;
            if (auto* controller = self->AccessBubble()) controller->SetCoreLogLevel(level);
            self->RefreshSoon();
          }, base::Unretained(this), std::string(level)));
    }
    using DiskStatus = aegis::access::AccessCoreLogStore::DiskStatus;
    log_disk_status_ = controller->core_logs()->disk_status();
    if (log_disk_status_ == DiskStatus::kError) {
      log_clear_requested_ = false;
      AddLabel(parent, Copy(u"磁盘操作失败，历史记录可能仍在磁盘上。请检查磁盘空间和权限，再次清除可重试。",
          u"A disk operation failed. History may still be on disk. Check space and permissions. Clear logs again to retry deletion.",
          u"磁碟操作失敗，歷史記錄可能仍在磁碟上。請檢查磁碟空間和權限，再次清除可重試。"));
    } else if (log_disk_status_ == DiskStatus::kLoading) {
      AddLabel(parent, Copy(u"正在读取日志…", u"Loading saved logs…", u"正在讀取日誌…"));
    } else if (log_disk_status_ == DiskStatus::kClearing) {
      AddLabel(parent, Copy(u"正在删除磁盘记录…", u"Deleting saved logs…", u"正在刪除磁碟記錄…"));
    }
    Button(parent, Copy(u"清除日志", u"Clear logs", u"清除日誌"),
        base::BindRepeating([](AegisPageBubble* self) {
          if (!self->Valid()) return;
          if (auto* c = self->AccessBubble(); c && c->CanViewCoreLogs()) {
            self->log_share_confirmation_.reset();
            self->log_clear_requested_ = true;
            c->core_logs()->Clear();
          }
          self->RefreshSoon();
        }, base::Unretained(this)));
    const auto [latest, version] = controller->core_logs()->ViewSnapshot();
    log_view_version_ = version;
    if (log_share_confirmation_ &&
        (latest.empty() || log_share_confirmation_->second != version)) {
      log_share_confirmation_.reset();
    }
    // 追加记录不会使已审核的快照失效。确认时摘要和正文必须与即将导出的副本一致。
    const std::string& text = log_share_confirmation_ ?
        log_share_confirmation_->first : latest;
    if (log_clear_requested_ && log_disk_status_ == DiskStatus::kReady) {
      AddLabel(parent, Copy(u"已清除当前模式的历史日志。", u"Log history cleared for this mode.",
                            u"已清除目前模式的歷史日誌。"));
    }
    if (text.empty()) {
      if (!log_clear_requested_ && log_disk_status_ == DiskStatus::kReady)
        AddLabel(parent, Copy(u"暂无日志", u"No log entries", u"目前沒有日誌"));
    } else {
      // 已校验的日期时间以固定宽度年月日开头。多路日志可能乱序到达。
      const auto lines = base::SplitStringPiece(
          text, "\n", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL);
      const auto [first, last] = std::minmax_element(lines.begin(), lines.end());
      const auto first_time = base::UTF8ToUTF16(first->substr(0, 19));
      const auto last_time = base::UTF8ToUTF16(last->substr(0, 19));
      AddLabel(parent, base::NumberToString16(lines.size()) +
          Copy(u" 条记录 · 压缩前 ", u" entries · before compression ",
               u" 筆記錄 · 壓縮前 ") + base::NumberToString16(text.size()) +
          Copy(u" 字节", u" bytes", u" 位元組"));
      AddLabel(parent, first_time == last_time ? first_time :
                       first_time + u" – " + last_time);
      AddLabel(parent, Copy(
          u"已隐藏来源地址、网址路径和查询参数。目标域名、IP 和端口仍可能可见。请检查下方内容。",
          u"Source addresses, URL paths and query parameters are hidden. Destination domains, IP addresses and ports may still be visible. Review the text below.",
          u"已隱藏來源位址、網址路徑和查詢參數。目標網域、IP 和連接埠仍可能可見。請檢查下方內容。"));
      AddLabel(parent, base::UTF8ToUTF16(text))->SetSelectable(true);
      if (!log_share_confirmation_) {
#if BUILDFLAG(IS_WIN)
        const auto archive_action = Copy(u"导出压缩日志…", u"Save compressed logs…", u"匯出壓縮日誌…");
#else
        const auto archive_action = Copy(u"分享压缩日志…", u"Share compressed logs…", u"分享壓縮日誌…");
#endif
        Button(parent, archive_action,
            base::BindRepeating([](AegisPageBubble* self, std::string preview, uint64_t version) {
              if (!self->Valid()) return;
              self->log_notice_.clear();
              self->log_clear_requested_ = false;
              self->log_share_confirmation_.emplace(std::move(preview), version);
              self->RefreshSoon();
            }, base::Unretained(this), text, version));
      } else {
#if BUILDFLAG(IS_WIN)
        AddLabel(parent, Copy(u"仅导出上面预览的日志。确认保存到你选择的目录？",
            u"Save just the logs shown above to a folder you choose?",
            u"只匯出上方預覽的日誌。確認儲存到你選擇的資料夾？"));
        const auto confirm_action = Copy(u"确认导出", u"Confirm export", u"確認匯出");
#else
        AddLabel(parent, Copy(u"仅分享上面预览的日志。确认分享给可信的接收方？",
            u"Share just the logs shown above with a trusted recipient?",
            u"只分享上方預覽的日誌。確認分享給可信的接收方？"));
        const auto confirm_action = Copy(u"确认分享", u"Confirm share", u"確認分享");
#endif
        Button(parent, confirm_action,
               base::BindRepeating(&AegisPageBubble::ConfirmCoreLogShare,
                                   base::Unretained(this)));
        Button(parent, Copy(u"取消", u"Cancel", u"取消"),
               base::BindRepeating([](AegisPageBubble* self) {
                 self->log_share_confirmation_.reset();
                 self->RefreshSoon();
               }, base::Unretained(this)));
      }
    }
    if (!log_share_confirmation_) {
      Button(parent, Copy(u"刷新日志", u"Refresh logs", u"重新整理日誌"),
          base::BindRepeating([](AegisPageBubble* self) {
            self->log_clear_requested_ = false;
            self->RefreshSoon();
          }, base::Unretained(this)));
    }
    if (!log_notice_.empty()) AddLabel(parent, log_notice_);
  }
  void ConfirmCoreLogShare() {
    auto confirmation = std::exchange(log_share_confirmation_, std::nullopt);
    if (!Valid() || !confirmation)
      return;
    RefreshSoon();
    if (auto* controller = AccessBubble()) {
      auto [preview, version] = std::move(*confirmation);
      using ShareResult = aegis::access::AccessSiteProxyBubbleController::CoreLogShareResult;
      controller->ShareCoreLogs(source_.get(), std::move(preview), version,
          base::BindOnce([](base::WeakPtr<AegisPageBubble> self, ShareResult result) {
            if (!self || result == ShareResult::kCompleted)
              return;
            if (result == ShareResult::kCleanupFailed) {
              self->log_notice_ = Copy(u"未能删除临时压缩日志。下次生成压缩包前会重试清理。",
                  u"The temporary archive could not be deleted. Cleanup will be retried before creating another archive.",
                  u"無法刪除暫存壓縮日誌。下次建立壓縮檔前會重試清理。");
            } else {
#if BUILDFLAG(IS_WIN)
              self->log_notice_ = Copy(u"未能导出日志，请检查保存位置和写入权限后重试。",
                  u"Could not export logs. Check the destination and write permissions, then try again.",
                  u"無法匯出日誌，請檢查儲存位置和寫入權限後重試。");
#else
              self->log_notice_ = Copy(u"未能分享日志，请重试。",
                  u"Could not share the logs. Try again.",
                  u"未能分享日誌，請重試。");
#endif
            }
            self->RefreshSoon();
          }, weak_.GetWeakPtr()));
    }
  }
#endif
  void AppendSiteProxySection(views::View* parent) {
    if (!kTabbedShield || !address_.SchemeIsHTTPOrHTTPS())
      AddLabel(parent, Copy(u"本站代理", u"Site proxy", u"本站代理"),
               views::style::CONTEXT_DIALOG_TITLE);
#if BUILDFLAG(IS_MAC)
    if (browser_->GetProfile()->IsRegularProfile() &&
        aegis::access::CanUseAccessOptionsForCurrentBuild(
            aegis_access::AccessOptionsOperation::kPage)) {
      Button(parent, Copy(u"Access 选项", u"Access Options", u"Access 選項"),
             base::BindRepeating(&AegisPageBubble::OpenAccessOptions,
                                 base::Unretained(this)));
    }
#endif
    auto* controller = AccessBubble();
    if (!controller) {
      AddLabel(parent, Copy(u"当前用户资料不可用",
                            u"Unavailable for this profile",
                            u"目前使用者資料不可用"));
      return;
    }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    AppendStrictSiteProxy(parent);
    if (RequiresSiteProxy()) return;
#endif
    const auto snap = controller->SnapshotForCommittedUrl(address_);
    if (!snap.has_trusted_site) {
      AddLabel(parent, IntentStatusCopy(snap.intent_status));
      AddLabel(parent, ConnectionStatusCopy(snap.connection_status));
      return;
    }
#if BUILDFLAG(IS_MAC)
    if (controller->CanSelectTestProfileForSite(snap.host) && snap.toggle_enabled) {
      Button(parent, Copy(u"用测试配置保护本站", u"Protect site with Test Profile",
                          u"用測試設定保護本站"),
             base::BindRepeating(&AegisPageBubble::UsePreparedTestProfile,
                                 base::Unretained(this)));
    }
#endif
    bool toggle_on = snap.toggle_on;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    auto* profile = browser_->GetProfile();
    using Paid = aegis::access::AccountNodeStatus;
    const auto state = paid_status_ = aegis::access::AccountNodeForSite(profile, snap.host.value);
    const bool paid = UseAccountNode(controller, snap, state);
    if (paid) {
      toggle_on = state != Paid::kOff;
      AddLabel(parent, Copy(u"由服务分配账户节点",
                            u"Service-issued account node",
                            u"由服務分配帳戶節點"));
      AddLabel(parent, Copy(u"账户代理用于此主机，其他主机使用各自的设置。",
                            u"The account proxy applies to this host. Other hosts use their own settings.",
                            u"帳戶代理用於此主機，其他主機使用各自的設定。"));
    } else {
      if (configured_node_id_ && (toggle_on || expanded_.contains("proxy-info"))) {
        AddLabel(parent, configured_node_id_->empty()
            ? Copy(u"未找到可用的本地节点配置",
                   u"No usable local node is configured",
                   u"未找到可用的本機節點設定")
            : Copy(u"本地节点配置（匿名标识）",
                   u"Local node configuration (anonymous ID)",
                   u"本機節點設定（匿名識別碼）") + u" · " +
                  base::UTF8ToUTF16(*configured_node_id_));
      }
    }
#endif
    Toggle(parent,
           Copy(u"当前网站使用代理", u"Use Access proxy for this site",
                u"目前網站使用代理"),
           toggle_on,
           base::BindRepeating(&AegisPageBubble::ToggleSiteProxy,
                               base::Unretained(this)), {}, snap.toggle_enabled);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    if (paid && state != Paid::kOff) {
      AddLabel(parent, state == Paid::kAssigned
          ? Copy(u"账户节点已分配", u"Account node assigned", u"帳戶節點已分配")
          : ConnectionStatusCopy(state == Paid::kAcquiring
                ? aegis::access::AccessSiteProxyConnectionStatusId::kConnecting
                : aegis::access::AccessSiteProxyConnectionStatusId::kUnavailable));
      return;
    }
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    if (address_.SchemeIsHTTPOrHTTPS()) {
      SiteRow(parent, vector_icons::kRouterIcon, Copy(u"连接详情", u"Connection", u"連線詳情"),
              base::BindRepeating(&AegisPageBubble::Expand, weak_.GetWeakPtr(), "proxy-info"),
              ConnectionStatusCopy(snap.connection_status));
      if (!expanded_.contains("proxy-info") && snap.failure_reason.empty() && snap.toggle_enabled)
        return;
    } else
#endif
      AddLabel(parent, ConnectionStatusCopy(snap.connection_status));
    AddLabel(parent, IntentStatusCopy(snap.intent_status));
    if (!snap.failure_reason.empty()) {
      AddLabel(parent, base::UTF8ToUTF16(snap.failure_reason));
    }
    AddLabel(parent, Copy(u"适用于本站及符合规则的页面资源",
                          u"Applies to this site and eligible page resources",
                          u"適用於本站及符合規則的頁面資源"));
  }
  void ApplyDevAllowBlock(aegis::access::AccessDevAllowBlockAction action) {
    if (!Valid()) {
      return;
    }
    auto* controller = AccessBubble();
    if (!controller || !controller->IsDevAllowBlockPanelRegistered()) {
      return;
    }
    const auto snap = controller->DevAllowBlockSnapshotForCommittedUrl(address_);
    if (!snap.has_explicit_host) {
      return;
    }
    controller->ApplyDevAllowBlock(snap.host.value, action);
    RefreshSoon();
  }
  // DEV/Alpha only. Beta/Release never register this section or a general
  // Access rule editor.
  void AppendDevAllowBlockSection(views::View* parent) {
    auto* controller = AccessBubble();
    if (!controller || !controller->IsDevAllowBlockPanelRegistered()) {
      return;
    }
    const auto snap = controller->DevAllowBlockSnapshotForCommittedUrl(address_);
    if (!snap.panel_registered) {
      return;
    }
    AddLabel(parent,
             Copy(u"DEV ALLOW / BLOCK 预览", u"DEV ALLOW / BLOCK preview",
                  u"DEV ALLOW / BLOCK 預覽"),
             views::style::CONTEXT_DIALOG_TITLE);
    AddLabel(parent, DevAllowBlockStatusCopy(snap.status_id));
    if (!snap.has_explicit_host) {
      return;
    }
    AddLabel(parent, base::UTF8ToUTF16(snap.host.value));
    Button(parent, Copy(u"ALLOW", u"ALLOW", u"ALLOW"),
           base::BindRepeating(&AegisPageBubble::ApplyDevAllowBlock,
                               base::Unretained(this),
                               aegis::access::AccessDevAllowBlockAction::kAllow));
    Button(parent, Copy(u"BLOCK", u"BLOCK", u"BLOCK"),
           base::BindRepeating(&AegisPageBubble::ApplyDevAllowBlock,
                               base::Unretained(this),
                               aegis::access::AccessDevAllowBlockAction::kBlock));
    Button(parent, Copy(u"清除", u"Clear", u"清除"),
           base::BindRepeating(&AegisPageBubble::ApplyDevAllowBlock,
                               base::Unretained(this),
                               aegis::access::AccessDevAllowBlockAction::kOff));
    AddLabel(parent,
             Copy(u"此处仅预览主机意图；请用网站代理开关改变请求路由。",
                  u"Host intent preview. Use the site proxy switch to change routing.",
                  u"此處僅預覽主機意圖；請用網站代理開關改變請求路由。"));
  }

#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
  // 服务会重新核对账号。切换只影响后续请求，不能自动重放当前页的表单。
  void SelectProxy(std::string owner, std::string choice) {
    if (!Valid() || !HasBrowserProxy(browser_))
      return;
    aegis::link::SelectProxy(browser_->GetProfile(), owner, choice);
    // 避免在点击回调中重建按钮。
    RefreshSoon();
  }
  // 测速仅接受当前普通资料的账号，不使用本页域名或网站防护状态。
  void TestLatency(std::string owner) {
    if (!Valid() || !HasBrowserProxy(browser_))
      return;
    aegis::link::TestProxyLatency(browser_->GetProfile(), owner);
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&AegisPageBubble::Poll, weak_.GetWeakPtr()));
  }
  void OpenProxySettings() {
    if (!Valid() || !HasBrowserProxy(browser_))
      return;
    source_->OpenURL(content::OpenURLParams(
                         GURL(aegis::link::kProxyPage), content::Referrer(),
                         WindowOpenDisposition::kNewForegroundTab,
                         ui::PAGE_TRANSITION_LINK, false),
                     {});
    if (GetWidget())
      GetWidget()->Close();
  }
  // 只有访客主动点击才打开登录；弹窗关闭后由窗口持有登录标签。
  void OpenProxyLogin() {
    if (!Valid() || !HasBrowserProxy(browser_))
      return;
    auto* browser = browser_.get();
    if (GetWidget())
      GetWidget()->Close();
    aegis::link::OpenBrowserLoginTab(browser);
  }
  // 可用节点不变时，后台刷新进度不影响显示，无需重建按钮。
  base::DictValue ProxyState() const {
    auto state = aegis::link::ProxyMenuState(browser_->GetProfile(), address_);
    if (const auto* nodes = state.FindList("nodes"); nodes && !nodes->empty())
      state.Remove("loading");
    return state;
  }

  void UpdateProxyPanel() {
    auto state = ProxyState();
    if (!proxy_panel_) {
      proxy_panel_ = AddShieldSection(
          body_, Copy(u"浏览器代理", u"Browser proxy", u"瀏覽器代理"));
      if (address_.SchemeIsHTTPOrHTTPS())
        proxy_panel_->SetBorder(views::CreateEmptyBorder(gfx::Insets::TLBR(0, 17, 16, 17)));
    } else if (proxy_panel_->GetVisible() && state == proxy_state_) {
      return;
    }
    proxy_panel_->SetVisible(true);
    proxy_state_ = std::move(state);
    proxy_panel_->RemoveAllChildViews();
    aegis::link::AppendProxyMenu(
        proxy_panel_, proxy_state_,
        address_.SchemeIsHTTPOrHTTPS() ? address_.host() : std::string_view(),
        base::BindRepeating(&AegisPageBubble::TestLatency, weak_.GetWeakPtr()),
        &Copy,
        base::BindRepeating(&AegisPageBubble::SelectProxy, weak_.GetWeakPtr()),
        base::BindRepeating(&AegisPageBubble::OpenProxySettings,
                            weak_.GetWeakPtr()),
        base::BindRepeating(&AegisPageBubble::OpenProxyLogin,
                            weak_.GetWeakPtr()));
  }
  raw_ptr<views::View> proxy_panel_ = nullptr;
  base::DictValue proxy_state_;
#endif

  void Build() {
    if (!Valid()) return;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    city_subscriptions_.clear();
    zone_query_subscription_ = {};
    ua_custom_subscription_ = {};
    zone_query_ = nullptr;
    zone_select_ = nullptr;
#endif
    // 保存回执和重载都可能重绘菜单，键盘焦点跟随原本聚焦的总开关。
    const bool refocus_tools = tools_toggle_.view() && tools_toggle_.view()->HasFocus();
    auto* store = aegis::EnhancementStore::Get(browser_->GetProfile());
    snapshot_ = Helper() ? Helper()->Snapshot() : base::DictValue();
    store_ready_ = store->ready();
    store_error_ = store->error();
    revision_ = store->state().FindInt("revision").value_or(0);
    auto* access = kTabbedShield && address_.SchemeIsHTTPOrHTTPS() &&
                           browser_->GetProfile()->IsRegularProfile()
                       ? AccessBubble()
                       : aegis::access::AccessSiteProxyBubbleController::Get(browser_->GetProfile());
    access_revision_ = access ? access->state_revision() : 0;
    access_snapshot_ = access
        ? std::make_optional(access->SnapshotForCommittedUrl(address_)) : std::nullopt;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    inherited_proxy_ = InheritedProxy(access);
    if (strict_endpoint_field_) {
      strict_endpoint_draft_ = std::u16string(strict_endpoint_field_->GetText());
      strict_endpoint_field_ = nullptr;
    }
#endif
    // 本站统计或脚本变化只重绘网站区，避免打断代理区的键盘操作。
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
    if (HasBrowserProxy(browser_)) {
      if (!address_.SchemeIsHTTPOrHTTPS() ||
          (lower_section_ == "proxy" && !RequiresSiteProxy())) {
        UpdateProxyPanel();
      } else {
        if (proxy_panel_) proxy_panel_->SetVisible(false);
        if (!RequiresSiteProxy()) proxy_state_ = ProxyState();
      }
      if (!address_.SchemeIsHTTPOrHTTPS()) {
        if (GetWidget())
          SizeToContents();
        return;
      }
    }
    if (panel_) {
      panel_->RemoveAllChildViews();
    } else if (address_.SchemeIsHTTPOrHTTPS()) {
      panel_ = body_->AddChildView(CreatePanel(0));
      body_->ReorderChildView(panel_, 0);
      panel_->GetViewAccessibility().SetRole(ax::mojom::Role::kGroup);
      panel_->GetViewAccessibility().SetName(
          Copy(u"当前网站", u"Current site", u"目前網站"));
    } else {
      panel_ = body_;
    }
#else
    panel_ = body_;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    paid_status_ = access_snapshot_ && access_snapshot_->has_trusted_site
        ? aegis::access::AccountNodeForSite(browser_->GetProfile(), access_snapshot_->host.value)
        : aegis::access::AccountNodeStatus::kOff;
    quota_status_ = nullptr;
    quota_values_ = nullptr;
    quota_freshness_ = nullptr;
#endif
    panel_->RemoveAllChildViews();
#endif
    if (!address_.SchemeIsHTTPOrHTTPS()) {
      AddLabel(panel_, Copy(u"浏览器内部页面", u"Browser internal page", u"瀏覽器內部頁面"), views::style::CONTEXT_DIALOG_TITLE);
#if !BUILDFLAG(IS_WIN) || !defined(ARCH_CPU_X86_64)
      AppendSiteProxySection(panel_);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
      AppendQuota(panel_);
      if (auto* controller = AccessBubble()) AppendCoreLogs(panel_, controller);
#endif
      AppendDevAllowBlockSection(panel_);
#endif
      AddLabel(panel_, Copy(u"此页面不支持网站增强与用户脚本。", u"Website enhancements and scripts are unavailable here.", u"此頁面不支援網站增強與使用者腳本。"));
      Button(panel_, Copy(u"网站增强与脚本设置", u"Enhancement and script settings", u"網站增強與腳本設定"),
             base::BindRepeating(&AegisPageBubble::OpenManager, base::Unretained(this), std::string()));
      if (GetWidget())
        SizeToContents();
      return;
    }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    const bool home = IsHome();
    const bool refocus_tab = active_tab_.view() && active_tab_.view()->HasFocus();
    header_->RemoveAllChildViews();
    header_->SetBorder(views::CreateEmptyBorder(gfx::Insets::TLBR(10, 0, 0, 0)));
    footer_->SetVisible(home);
    auto* outer = panel_.get();
    const bool privacy = home && lower_section_.empty();
    panel_ = outer->AddChildView(CreatePanel(privacy ? 4 : 10));
    panel_->SetBorder(views::CreateEmptyBorder(gfx::Insets::TLBR(14, 18, home ? 10 : 16, 18)));
    const auto state = aegis::GetShieldStatus(
        ServiceForWebContents(browser_, source_.get()), source_.get(), summary_);
    PanelHeader(header_, home, state);
    if (home)
      AppendSiteTabs(header_, refocus_tab);
    if (browser_->GetProfile()->IsOffTheRecord())
      AddLabel(panel_, Copy(u"私密会话 · UserJS 管理和完整设置在普通窗口打开",
                            u"Private session · UserJS manager and full settings open in a regular window",
                            u"私密階段 · UserJS 管理與完整設定在一般視窗開啟"))
          ->SetEnabledColor(ui::kColorLabelForegroundSecondary);
    if (privacy) {
      AppendSiteEnvironment(panel_);
    } else if (lower_section_ == "proxy") {
      AppendProxyRoute(panel_);
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
      AppendStrictSiteProxy(panel_);
      if (!RequiresSiteProxy())
        AddLabel(panel_, HasBrowserProxy(browser_)
            ? Copy(u"浏览器代理 · 适用于所有普通标签页", u"Browser proxy · all regular tabs",
                   u"瀏覽器代理 · 適用於所有一般分頁")
            : Copy(u"此资料不支持浏览器代理", u"Proxy unavailable in this profile",
                   u"此設定檔不支援瀏覽器代理"));
      // 仅使用当前资料的本机日志。可见性由控制器判断，不读取普通窗口的订阅信息。
      if (auto* controller = AccessBubble())
        AppendCoreLogs(panel_, controller);
#else
      AppendSiteProxySection(panel_);
      auto* controller = AccessBubble();
      const bool pair_links = browser_->GetProfile()->IsRegularProfile() &&
          !browser_->GetProfile()->IsOffTheRecord() && controller && controller->CanViewCoreLogs();
      if (pair_links)
        PairedActions(panel_, vector_icons::kChecklistIcon,
                      Copy(u"代理额度", u"Proxy usage", u"代理額度"),
                      base::BindRepeating(&AegisPageBubble::Expand, weak_.GetWeakPtr(), "access-quota"),
                      vector_icons::kRouterIcon,
                      Copy(u"连接诊断", u"Diagnostics", u"連線診斷"),
                      base::BindRepeating(&AegisPageBubble::Expand, weak_.GetWeakPtr(), "core-logs"));
      AppendQuota(panel_, !pair_links);
      if (controller)
        AppendCoreLogs(panel_, controller, !pair_links);
      AppendDevAllowBlockSection(panel_);
#endif
    } else if (lower_section_ == "tools") {
      AppendTools(panel_, store);
    } else {
      AppendSiteEnvironment(panel_);
    }
    if (privacy_reload_pending_ && (privacy || !home || !notice_.empty()))
      AddReloadAction(panel_, Copy(u"重新加载本站", u"Reload this site", u"重新載入本站"));
    AppendNotice();
    panel_ = outer;
#else
    AddLabel(panel_, Copy(u"当前网站", u"Current website", u"目前網站") +
                         u" · " + FullSiteHost(address_), views::style::CONTEXT_DIALOG_TITLE);
    if (browser_->GetProfile()->IsOffTheRecord())
      AddLabel(panel_, Copy(u"私密会话 · 设置与脚本仅保留在本次会话", u"Private session · settings and scripts stay in this session", u"私密階段 · 設定與腳本僅保留於本次階段"));
    AppendSiteProxySection(panel_);
    AppendDevAllowBlockSection(panel_);
    AppendProtection();
    AppendTools(panel_, store);
    AppendNotice();
#endif
    if (refocus_tools && tools_toggle_.view())
      tools_toggle_.view()->RequestFocus();
    InvalidateLayout();
    if (GetWidget())
      SizeToContents();
  }

#if !BUILDFLAG(IS_MAC) && !BUILDFLAG(IS_WIN)
  void AppendProtection() {
    auto status =
        (summary_.paused
             ? Copy(u"本站防护已停止", u"Site protection is off", u"本站防護已停止")
             : Copy(u"保护已开启", u"Protection on", u"保護已開啟"));
    status += u"  ·  " + ProcessedCount(summary_.total);
    if (summary_.miner_alerts > 0)
      AddLabel(panel_, Copy(u"发现挖矿风险（仅观察）",
                            u"Mining risk detected (observe-only)",
                            u"發現挖礦風險（僅觀察）"));
    AddLabel(panel_, Copy(u"隐私保护", u"Privacy protection", u"隱私保護"),
             views::style::CONTEXT_DIALOG_TITLE);
    AddLabel(panel_, status);
    Button(panel_, Copy(u"保护明细", u"Protection details", u"保護明細"),
           base::BindRepeating(&AegisPageBubble::Expand, base::Unretained(this),
                               "privacy"));
    if (expanded_.contains("privacy")) {
      AddLabel(panel_, Copy(u"拦截请求 / 参数清理 / Cookie：",
                            u"Blocked / parameters / cookies: ",
                            u"攔截請求 / 參數清理 / Cookie：") +
                           base::NumberToString16(summary_.blocked) + u" / " +
                           base::NumberToString16(summary_.params) + u" / " +
                           base::NumberToString16(summary_.cookies));
      for (size_t i = 0; i < std::min<size_t>(3, summary_.events.size()); ++i)
        AddLabel(panel_,
                 EventKind(summary_.events[i].kind) + u" · " +
                     base::UTF8ToUTF16(summary_.events[i].display_domain));
      Button(panel_, SiteProtectionAction(), base::BindRepeating(
          &AegisPageBubble::SetSiteProtectionEnabled, weak_.GetWeakPtr(),
          summary_.paused));
      AddLabel(panel_, SiteProtectionHint());
    }
    Button(panel_,
           Copy(u"防护详情与本次浏览记录",
                u"Protection details and browsing events",
                u"防護詳情與本次瀏覽記錄"),
           base::BindRepeating(&AegisPageBubble::OpenDetails,
                               base::Unretained(this)));
  }

#endif
  std::u16string SiteProtectionAction() const {
    return summary_.paused
               ? Copy(u"开启本站防护", u"Turn on protection", u"開啟本站防護")
               : Copy(u"停止本站防护", u"Stop protection", u"停止本站防護");
  }

  std::u16string SiteProtectionHint() const {
    return Copy(u"停止后可手动开启，钓鱼防护仍按浏览器设置生效。",
                u"Turn it back on at any time. Phishing protection follows your browser settings.",
                u"停止後可手動開啟，釣魚防護仍依瀏覽器設定生效。");
  }

  void AppendNotice() {
    if (notice_.empty()) return;
    AddLabel(panel_, notice_);
    if (!kUnifiedShield && !privacy_reload_pending_)
      AddReloadAction(panel_, Copy(u"重新加载", u"Reload", u"重新載入"));
  }

  // 规则管理入口与总开关同列，收起本站选项后仍然可达。
  void AppendSiteRulesLink(views::View* parent) {
    auto* link = parent->AddChildView(std::make_unique<views::MdTextButton>(
        base::BindRepeating(&AegisPageBubble::OpenManager, weak_.GetWeakPtr(),
                            std::string()),
        Copy(u"网站规则", u"Site rules", u"網站規則")));
    link->SetStyle(ui::ButtonStyle::kText);
    link->SetCustomPadding(gfx::Insets::VH(4, 8));
    link->GetViewAccessibility().SetRole(ax::mojom::Role::kLink);
  }

  // 标题是静态文本；总开关同时控制本站规则的启用和四项设置的可见性。
  void AppendToolsHeader(views::View* parent, const std::u16string& name,
                         bool ready, bool enabled) {
    auto* heading = parent->AddChildView(std::make_unique<views::View>());
    auto* layout = heading->SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kHorizontal, gfx::Insets(), 8));
    auto* icon = heading->AddChildView(std::make_unique<views::ImageView>());
    icon->SetImage(ui::ImageModel::FromVectorIcon(vector_icons::kTuneIcon,
                                                  ui::kColorIconSecondary, 20));
    auto* title = AddLabel(heading, name);
    title->SetTextStyle(views::style::STYLE_BODY_2_BOLD);
    layout->SetFlexForView(title, 1);
    AppendSiteRulesLink(heading);
    // 读取旧规则的 disabled 位；关闭只改变这一位，重新开启即沿用原有选项。
    auto* toggle = heading->AddChildView(std::make_unique<views::ToggleButton>(
        base::BindRepeating(&AegisPageBubble::SetSiteRuleFlag,
                            weak_.GetWeakPtr(), "disabled", enabled)));
    toggle->SetEnabled(ready);
    toggle->SetIsOn(ready && enabled);
    tools_toggle_.SetView(toggle);
    toggle->GetViewAccessibility().SetName(
        Copy(u"启用本站增强", u"Enable site enhancements", u"啟用本站增強"));
  }

  void AppendSiteRuleControls(views::View* parent, const base::DictValue* rule) {
    const auto flag = [&](const char* key) { return rule && rule->FindBool(key).value_or(false); };
    auto change = [&](const char* key) {
      return base::BindRepeating(&AegisPageBubble::SetSiteRuleFlag,
                                 weak_.GetWeakPtr(), std::string(key), !flag(key));
    };
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    auto option = [&](views::View* row, const char* key, const std::u16string& title,
                      const std::u16string& hint = {}) {
      auto* cell = row->AddChildView(CreatePanel(0));
      Toggle(cell, title, flag(key), change(key), hint);
      if (site_width_ >= 360) {
        cell->SetPreferredSize(gfx::Size(0, UseChinese() ? 40 : 52));
        StretchCityItem(row, cell);
      }
    };
    auto* row = CityRow(parent, 360);
    option(row, "copy", Copy(u"允许复制", u"Allow copying", u"允許複製"),
           Copy(u"允许选取和复制", u"Allow selection and copy", u"允許選取與複製"));
    option(row, "menu", Copy(u"恢复右键", u"Context menu", u"恢復右鍵"),
           Copy(u"恢复右键菜单", u"Restore context menu", u"恢復右鍵選單"));
    row = CityRow(parent, 360);
    option(row, "debug", Copy(u"调试兼容", u"Debug compatibility", u"偵錯相容"),
           Copy(u"处理部分网页的调试干扰，不关闭普通断点。",
                u"Handles some page debugging interference; keeps normal breakpoints.",
                u"處理部分網頁的偵錯干擾，保留一般中斷點。"));
    option(row, "subdomains", Copy(u"包含子域名", u"Subdomains", u"包含子網域"),
           base::UTF8ToUTF16(url::Origin::Create(address_).Serialize()));
#else
    Toggle(parent, Copy(u"恢复右键菜单", u"Restore context menu", u"恢復右鍵選單"), flag("menu"),
           change("menu"));
    Toggle(parent, Copy(u"允许选取和复制", u"Allow selection and copy", u"允許選取與複製"), flag("copy"),
           change("copy"));
    if (!kUnifiedShield) {
      Button(parent,
             Copy(u"更多选项与适用范围", u"More options and scope",
                  u"更多選項與適用範圍"),
             base::BindRepeating(&AegisPageBubble::Expand,
                                 base::Unretained(this), "scope"));
    }
    if (kUnifiedShield || expanded_.contains("scope")) {
      const auto debug_hint = Copy(u"处理部分网页的调试干扰，不关闭普通断点。",
                                   u"Handles some page debugging interference; keeps normal breakpoints.",
                                   u"處理部分網頁的偵錯干擾，保留一般中斷點。");
      const auto origin = base::UTF8ToUTF16(url::Origin::Create(address_).Serialize());
      Toggle(parent, Copy(u"网页调试兼容", u"Web debugging compatibility", u"網頁偵錯相容"), flag("debug"),
             change("debug"), debug_hint);
      if (!kUnifiedShield)
        AddLabel(parent, debug_hint);
      Toggle(parent, Copy(u"将当前网站规则也用于其子域名", u"Also apply this site's rules to its subdomains", u"將目前網站規則也用於其子網域"), flag("subdomains"),
             change("subdomains"), origin);
      if (!kUnifiedShield) {
        Toggle(parent, Copy(u"启用本站增强", u"Enable site enhancements", u"啟用本站增強"),
               !flag("disabled"), change("disabled"));
        AddLabel(parent, origin);
      }
    }
#endif
  }

  void AppendTools(views::View* parent, aegis::EnhancementStore* store) {
    const bool ready = store->ready() && store->error().empty();
    const auto* rule = ready ? store->Rule(address_) : nullptr;
    const bool tools_enabled = !rule || !rule->FindBool("disabled").value_or(false);
    auto* rules = parent;
    if (kTabbedShield) {
      const auto name = Copy(u"页面操作", u"Page actions", u"頁面操作");
      rules = AddShieldSection(parent, name);
      AppendToolsHeader(rules, name, ready, tools_enabled);
    } else {
      AddLabel(parent, Copy(u"网站增强", u"Website enhancements", u"網站增強"),
               views::style::CONTEXT_DIALOG_TITLE);
    }
    if (!ready) {
      AddLabel(rules, store->error().empty()
                          ? Copy(u"正在读取设置…", u"Loading settings…", u"正在讀取設定…")
                          : base::UTF8ToUTF16(store->error()));
    } else if (!kTabbedShield || tools_enabled) {
      AppendSiteRuleControls(rules, rule);
    }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    auto* tools = AddShieldSection(parent, Copy(u"快捷工具", u"Quick tools", u"快捷工具"));
    PanelText(tools, Copy(u"快捷工具", u"Quick tools", u"快捷工具"), 14, true);
    auto* row = tools->AddChildView(std::make_unique<views::View>());
    Horizontal(row, 0);
    row->SetBackground(views::CreateRoundedRectBackground(ui::kColorBubbleFooterBackground, 10));
    Shortcut(row, kNotesIcon, Copy(u"原文阅读", u"Read text", u"原文閱讀"),
             base::BindRepeating(&AegisPageBubble::OpenReading, weak_.GetWeakPtr()));
    Shortcut(row, vector_icons::kEditIcon, Copy(u"新建脚本", u"New script", u"新增腳本"),
             base::BindRepeating(&AegisPageBubble::OpenManager, weak_.GetWeakPtr(), std::string("new")));
    Shortcut(row, vector_icons::kChatSparkIcon, Copy(u"AI 编写", u"Write with AI", u"AI 編寫"),
             base::BindRepeating(&AegisPageBubble::OpenManager, weak_.GetWeakPtr(), std::string("new&writer=ai")));
#endif
    if (ready)
      AppendScripts(parent, store);
  }

  // 脚本有独立启用状态，网站增强总开关只影响页面规则。
  void AppendScripts(views::View* parent, aegis::EnhancementStore* store) {
    const auto title = Copy(u"本页脚本", u"Scripts on this page", u"本頁腳本");
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    parent = AddShieldSection(parent, title);
    auto* heading = CityRow(parent, 310);
    StretchCityItem(heading, PanelText(heading, title, 14, true));
    auto* manage = CityButton(heading, Copy(u"管理", u"Manage", u"管理"),
        base::BindRepeating(&AegisPageBubble::OpenSettings, weak_.GetWeakPtr(), true, std::string()));
    manage->SetStyle(ui::ButtonStyle::kText);
#else
    AddLabel(parent, title, views::style::CONTEXT_DIALOG_TITLE);
#endif
    const auto* statuses = snapshot_.FindDict("statuses");
    const auto* menus = snapshot_.FindList("menus");
    size_t visible = 0;
    for (const auto& value : *store->state().FindList("scripts")) {
      const auto& script = value.GetDict();
      const auto id = aegis::EnhancementField(script, "id");
      const auto* status = statuses ? statuses->FindDict(id) : nullptr;
      if (!status && !aegis::EnhancementStore::Applies(script, address_, true)) continue;
      if (++visible > 4 && !expanded_.contains("all")) continue;
      const bool enabled = script.FindBool("enabled").value_or(false);
      const bool paused = aegis::EnhancementStore::PausedAt(script, address_);
      std::u16string state;
      const auto result = status ? aegis::EnhancementField(*status, "status") : "";
      if (status && status->FindBool("trial").value_or(false))
        state = Copy(u"试运行 · ", u"Trial · ", u"試執行 · ");
      state += result == "completed" ? Copy(u"已执行", u"Executed", u"已執行")
             : result == "running" ? Copy(u"执行中", u"Running", u"執行中")
             : result == "failed" ? Copy(u"执行失败", u"Failed", u"執行失敗")
             : !enabled ? Copy(u"已停用 / 待授权", u"Disabled / needs permission", u"已停用 / 待授權")
             : paused ? Copy(u"本站已停用", u"Disabled on this site", u"本站已停用")
             : aegis::EnhancementField(script, "world") == "page"
                 ? Copy(u"已启用 · 无执行回执", u"Enabled · no execution receipt", u"已啟用 · 無執行回報")
                 : Copy(u"等待重新加载", u"Waiting for reload", u"等待重新載入");
      if (status && !status->FindBool("mainFrame").value_or(true))
        state += Copy(u"（子框架）", u" (subframe)", u"（子框架）");
      Button(parent, base::UTF8ToUTF16(aegis::EnhancementField(*script.FindDict("metadata"), "name")) + u" · " + state,
             base::BindRepeating(&AegisPageBubble::Expand, base::Unretained(this), id));
      if (expanded_.contains(id)) {
        if (status && !aegis::EnhancementField(*status, "error").empty())
          AddLabel(parent, base::UTF8ToUTF16(aegis::EnhancementField(*status, "error")));
        if (enabled)
          Toggle(parent, Copy(u"在本站启用", u"Enable on this site", u"在本站啟用"), !paused,
                 base::BindRepeating(&AegisPageBubble::SiteScript, base::Unretained(this), id));
        Button(parent, Copy(u"源码、权限与全局设置", u"Source, permissions and global settings", u"原始碼、權限與全域設定"),
               base::BindRepeating(&AegisPageBubble::OpenManager, base::Unretained(this), id));
        if (menus) for (const auto& item : *menus) {
          const auto& menu = item.GetDict();
          if (aegis::EnhancementField(menu, "script") == id)
            Button(parent, base::UTF8ToUTF16(aegis::EnhancementField(menu, "label")),
                   base::BindRepeating(&AegisPageBubble::Menu, base::Unretained(this), aegis::EnhancementField(menu, "id")));
        }
      }
    }
    if (!visible)
      AddLabel(parent,
               Copy(u"此页面没有适用脚本。", u"No scripts apply to this page.",
                    u"此頁面沒有適用腳本。"));
    if (visible > 4)
      Button(parent, Copy(u"查看全部脚本", u"Show all scripts", u"查看全部腳本"),
             base::BindRepeating(&AegisPageBubble::Expand, base::Unretained(this), "all"));
    const auto runtime_error = aegis::EnhancementField(snapshot_, "error");
    if (!runtime_error.empty()) AddLabel(parent, base::UTF8ToUTF16(runtime_error));
#if !BUILDFLAG(IS_MAC) && !BUILDFLAG(IS_WIN)
    Button(parent, Copy(u"新建或用 AI 编写脚本", u"Create a script or write with AI", u"新增或用 AI 編寫腳本"),
           base::BindRepeating(&AegisPageBubble::OpenManager, base::Unretained(this), std::string("new")));
    if (address_.SchemeIsHTTPOrHTTPS())
      Button(parent, Copy(u"将本页原文作为 Markdown 阅读", u"Read this page as Markdown", u"將本頁原文作為 Markdown 閱讀"),
             base::BindRepeating(&AegisPageBubble::OpenReading, base::Unretained(this)));
    Button(parent, Copy(u"此网站的全部设置", u"All settings for this site", u"此網站的全部設定"),
           base::BindRepeating(&AegisPageBubble::OpenManager, base::Unretained(this), std::string()));
#endif
  }
  raw_ptr<BrowserWindowInterface> browser_;
  aegis::PagePrivacySummary summary_;
  base::WeakPtr<content::WebContents> source_;
  GURL address_;
  std::string document_, tab_;
  raw_ptr<views::View> body_ = nullptr;
  raw_ptr<views::View> panel_ = nullptr;
  base::DictValue snapshot_;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  aegis::access::AccountNodeStatus paid_status_ = aegis::access::AccountNodeStatus::kOff;
#endif
  bool store_ready_ = false;
  std::string store_error_;
  int revision_ = -1;
  uint64_t access_revision_ = 0;
  std::optional<aegis::access::AccessSiteProxyBubbleSnapshot> access_snapshot_;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  std::optional<aegis::access::AccessSiteProxyBubbleSnapshot> inherited_proxy_;
  raw_ptr<views::Textfield> strict_endpoint_field_ = nullptr;
  std::optional<std::u16string> strict_endpoint_draft_;
  std::u16string strict_notice_;
#endif
  std::set<std::string> expanded_;
  bool starting_tools_reload_ = false;
  views::ViewTracker tools_toggle_;
  bool privacy_reload_pending_ = false;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  views::ViewTracker active_tab_;
  raw_ptr<views::ScrollView> site_scroll_ = nullptr;
  raw_ptr<views::View> header_ = nullptr;
  raw_ptr<views::View> footer_ = nullptr;
  int site_width_ = kBubbleWidth;
  std::optional<CityDraft> draft_;
  std::vector<base::CallbackListSubscription> city_subscriptions_;
  std::u16string city_error_;
  std::string deleting_id_;
  std::string lower_section_;
  std::string preview_city_id_;
  std::vector<std::string> zone_ids_;
  std::u16string zone_query_text_;
  raw_ptr<views::Textfield> zone_query_ = nullptr;
  raw_ptr<views::Combobox> zone_select_ = nullptr;
  bool editing_ua_ = false;
  bool show_map_picker_ = false;
  double pending_pin_latitude_ = 25.0330;
  double pending_pin_longitude_ = 121.5650;
  base::CallbackListSubscription zone_query_subscription_;
  base::CallbackListSubscription ua_custom_subscription_;
#endif
  std::u16string notice_;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  base::ScopedClosureRunner quota_visibility_;
  raw_ptr<views::Label> quota_status_ = nullptr;
  raw_ptr<views::Label> quota_values_ = nullptr;
  raw_ptr<views::Label> quota_freshness_ = nullptr;
  std::optional<std::string> configured_node_id_;
  std::u16string log_notice_;
  bool log_clear_requested_ = false;
  std::optional<std::pair<std::string, uint64_t>> log_share_confirmation_;
  uint64_t log_view_version_ = 0;
  std::optional<aegis::access::AccessCoreLogStore::DiskStatus> log_disk_status_;
#endif
  base::RepeatingTimer timer_;
  base::WeakPtrFactory<AegisPageBubble> weak_{this};
};

BEGIN_METADATA(AegisPageBubble)
END_METADATA

}  // namespace

AegisToolbarButton::AegisToolbarButton(
    BrowserWindowInterface* browser)
    : ToolbarButton(base::BindRepeating(&AegisToolbarButton::OnPressed,
                                        base::Unretained(this))),
      browser_(browser) {
  SetVectorIcon(vector_icons::kShieldIcon);
  SetFlipCanvasOnPaintForRTLUI(false);
  SetLabelSideSpacing(4);
  GetViewAccessibility().SetHasPopup(ax::mojom::HasPopup::kDialog);
  if (aegis::AegisService* service = ServiceForBrowser(browser_)) {
    service->AddObserver(this);
    observed_service_ = service;
  }
  Update(browser_->GetTabStripModel()->GetActiveWebContents());
}

AegisToolbarButton::~AegisToolbarButton() {
  Observe(nullptr);
  if (observed_service_) {
    observed_service_->RemoveObserver(this);
    observed_service_ = nullptr;
  }
  if (bubble_tracker_.view() && bubble_tracker_.view()->GetWidget()) {
    bubble_tracker_.view()->GetWidget()->Close();
  }
}

void AegisToolbarButton::Update(content::WebContents* web_contents) {
  Observe(web_contents);
  Refresh();
}

void AegisToolbarButton::DidChangeVisibleSecurityState() {
  // 拦截页可能在工具栏更新之后才完成登记或撤销，按最终状态刷新。
  Refresh();
}

void AegisToolbarButton::OnAegisStateChanged() {
  Update(browser_->GetTabStripModel()->GetActiveWebContents());
}

void AegisToolbarButton::OnPressed() {
  if (!aegis::IsAegisProfileSupported(browser_->GetProfile())) {
    return;
  }
  if (bubble_tracker_.view() && bubble_tracker_.view()->GetWidget()) {
    bubble_tracker_.view()->GetWidget()->Close();
    return;
  }
  content::WebContents* const contents = web_contents();
  if (!contents) {
    return;
  }
  aegis::PagePrivacySummary summary;
  if (aegis::AegisService* service =
          ServiceForWebContents(browser_, contents)) {
    summary = service->GetPageSummary(contents);
  }
  auto bubble =
      std::make_unique<AegisPageBubble>(this, browser_, std::move(summary));
  bubble_tracker_.SetView(bubble.get());
  auto* bubble_view = bubble.get();
  views::BubbleDialogDelegateView::CreateBubble(std::move(bubble));
  bubble_view->ShowForReason(LocationBarBubbleDelegateView::USER_GESTURE);
}

void AegisToolbarButton::SetShield(aegis::ShieldStatus status, int count) {
  // 达到 99+ 后图形不再变化，完整数值仍随提示和读屏说明更新。
  count = std::clamp(count, 0, 100);
  if (status_ == status && icon_count_ == count)
    return;
  status_ = status;
  icon_count_ = count;
  if (GetColorProvider())
    UpdateIcon();
}

void AegisToolbarButton::UpdateIcon() {
  if (status_ == aegis::ShieldStatus::kNeutral) {
    ToolbarButton::UpdateIcon();
    return;
  }
  // 悬停和按下仍由原生按钮绘制背景，风险颜色与标记保持一致。
  const auto image = aegis::ShieldImage(status_, icon_count_, GetIconSize(),
                                        *GetColorProvider());
  for (auto state : {STATE_NORMAL, STATE_HOVERED, STATE_PRESSED})
    SetImageModel(state, image);
}

void AegisToolbarButton::Refresh() {
  const bool profile_supported =
      aegis::IsAegisProfileSupported(browser_->GetProfile());
  SetVisible(profile_supported);
  SetEnabled(profile_supported);
  if (!profile_supported) {
    intro_timer_.Stop();
    SetShield(aegis::ShieldStatus::kNeutral, 0);
    SetHighlight(std::u16string(), std::nullopt);
    SetText(std::u16string());
    PreferredSizeChanged();
    return;
  }

  content::WebContents* const contents = web_contents();
  aegis::AegisService* service = ServiceForWebContents(browser_, contents);
  if (!service) {
    intro_timer_.Stop();
    SetShield(aegis::ShieldStatus::kNeutral, 0);
    SetHighlight(std::u16string(), std::nullopt);
    SetText(std::u16string());
    const std::u16string status =
        Copy(u"Aegis：此用户资料不可用", u"Aegis: unavailable for this profile",
             u"Aegis：此使用者資料不可用");
    SetTooltipText(status);
    GetViewAccessibility().SetName(status);
    PreferredSizeChanged();
    return;
  }
  const aegis::PagePrivacySummary summary = service->GetPageSummary(contents);

  const auto state = aegis::GetShieldStatus(service, contents, summary);
  SetShield(state, summary.total);
  auto status = ShieldMessage(state, summary.total);
  if (state == aegis::ShieldStatus::kActive && !summary.total &&
      !summary.site_history.empty())
    status += Copy(u"（本站历史未计入）", u" (site history excluded)",
                   u"（本站歷史未計入）");
  const auto title = PanelTitle(browser_);
  SetTooltipText(title + u" · " + status);
  GetViewAccessibility().SetName(HasBrowserProxy(browser_) ? title : status);
  if (HasBrowserProxy(browser_))
    GetViewAccessibility().SetDescription(status);

  // 风险提示优先，切到其他页面时也不能残留上页的首次防护介绍。
  if (state != aegis::ShieldStatus::kActive || !summary.total) {
    if (intro_timer_.IsRunning()) {
      intro_timer_.Stop();
      ClearIntroHighlight();
    }
    return;
  }
  if (service->ShouldShowAwarenessIntro() && GetWidget()) {
    SetHighlight(Copy(u"Aegis 已保护本页", u"Aegis protected this page",
                      u"Aegis 已保護本頁"),
                 std::nullopt);
    service->MarkAwarenessIntroShown();
    intro_timer_.Start(FROM_HERE, kIntroDuration,
                       base::BindOnce(&AegisToolbarButton::ClearIntroHighlight,
                                      base::Unretained(this)));
  }
}

void AegisToolbarButton::ClearIntroHighlight() {
  SetHighlight(std::u16string(), std::nullopt);
  // 默认收缩动画会在稍后清空按钮的读屏名称，让整段动态提示顶替入口名。
  // 同步收起介绍并恢复固定名称，动态状态仍由读屏描述提供。
  if (HasBrowserProxy(browser_)) {
    SetText({});
    GetViewAccessibility().SetName(PanelTitle(browser_));
  }
}

BEGIN_METADATA(AegisToolbarButton)
END_METADATA
