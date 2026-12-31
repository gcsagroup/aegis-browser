# 四端功能對照清單

[简体中文](platform-features.zh-CN.md) · [繁體中文](platform-features.zh-TW.md) · [English](platform-features.en.md) · [JSON](platform-features.json)

本清單記錄目前工作區的實作範圍，不代表正式發行資格。各功能的本輪驗證範圍分別記錄，具體測試與未驗收項見對應報告。原始碼存在、模擬器通過和實機驗收分別記錄。

原始碼接入表示有實作或合約依據。部分表示僅涵蓋部分流程或交付套件有差異。未移植表示沒有相應實作。系統表示依賴系統能力。不適用表示該項專屬其他平台或介面。

| 平台 | 原始碼接入 | 部分 | 未移植 | 系統 | 不適用 | 有執行紀錄 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| macOS | 74 | 6 | 2 | 1 | 7 | 64 |
| Windows | 71 | 10 | 1 | 3 | 5 | 5 |
| Android | 53 | 20 | 3 | 2 | 12 | 42 |
| iOS | 17 | 41 | 6 | 10 | 16 | 59 |

執行紀錄包括舊版、模擬器、獨立元件及部分流程，可能包含失敗結果。此欄與實作狀態重疊，不能相加或作為通過率。

| # | 功能 | macOS | Windows | Android | iOS |
| ---: | --- | --- | --- | --- | --- |
| 1 | [總開關與設置持久化](#item-kAegisEnabled) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 2 | [跟蹤器攔截](#item-kAegisTrackerBlocking) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 3 | [釣魚警告頁](#item-kAegisPhishInterstitial) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 4 | [指紋防護](#item-kAegisFingerprintGuard) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 5 | [挖礦防護](#item-kAegisMinerGuard) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 6 | [字節碼檢查](#item-kAegisBytecodeShadow) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 未移植 |
| 7 | [過濾列表更新](#item-kAegisFilterListUpdater) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 8 | [鏈接清理](#item-kAegisLinkSanitize) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 9 | [Cookie清理](#item-kAegisCookieJanitor) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 10 | [CNAME識別](#item-kAegisCnameUncloak) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 未移植 |
| 11 | [跳轉跟蹤防護](#item-kAegisBounceTracking) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 系統 |
| 12 | [策略執行](#item-kAegisPolicyWorker) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 13 | [隱私AI](#item-kAegisPrivacyAi) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 14 | [AI權限控制](#item-kAegisAiControl) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 15 | [瀏覽器Agent及隱私資料隔離](#item-kAegisAgent) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 16 | [Agent頁面操作](#item-kAegisAgentPageActions) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 17 | [Agent瀏覽器工具](#item-kAegisAgentBrowserTools) | 原始碼接入 | 原始碼接入 | 部分 | 部分 |
| 18 | [WebMCP實驗開關保持關閉](#item-kAegisAgentWebMcp) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 不適用 |
| 19 | [Agent工作流](#item-kAegisAgentWorkflows) | 原始碼接入 | 原始碼接入 | 部分 | 部分 |
| 20 | [交易實驗開關保持關閉](#item-kAegisAgentTransactionPilot) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 不適用 |
| 21 | [網絡訪問規則和權限](#item-aegis-access) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 22 | [舊資料、隱私模式和重啓兼容](#item-profile-compatibility) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 23 | [已有更新入口、摘要校驗和失敗恢復](#item-release-update) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 系統 |
| 24 | [Mac 手動升級與 Sparkle 更新](#item-macos-sparkle-update) | 原始碼接入 | 不適用 | 不適用 | 不適用 |
| 25 | [Aegis Link 桌面帳號與設定檔同步](#item-aegis-link-desktop-sync) | 原始碼接入 | 原始碼接入 | 部分 | 部分 |
| 26 | [桌面右鍵手勢、配置持久化、練習區與PDF動作](#item-MouseGestures) | 原始碼接入 | 原始碼接入 | 不適用 | 不適用 |
| 27 | [搜索、主頁與啓動](#item-search-home-startup) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 28 | [網頁顯示與網站權限](#item-site-display-permissions) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 29 | [網站存儲管理](#item-site-storage) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 30 | [收藏與歷史](#item-bookmarks-history) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 31 | [標籤、窗口與工作區](#item-tabs-windows-workspaces) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 32 | [HTTP 下載與完整性校驗](#item-http-downloads) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 33 | [Metalink 與鏡像](#item-metalink-mirrors) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 34 | [下載網絡與容量設置](#item-download-network-limits) | 部分 | 部分 | 部分 | 原始碼接入 |
| 35 | [BT 與磁力下載](#item-torrent-magnet) | 原始碼接入 | 部分 | 部分 | 部分 |
| 36 | [閱讀資料與批注庫](#item-reading-library) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 37 | [閱讀翻譯與對照](#item-reading-translation) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 38 | [PDF 文字層批注](#item-pdf-text-notes) | 原始碼接入 | 原始碼接入 | 部分 | 原始碼接入 |
| 39 | [前台網頁變化檢查](#item-foreground-page-watch) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 40 | [第三方擴展安裝](#item-third-party-extensions) | 原始碼接入 | 原始碼接入 | 未移植 | 未移植 |
| 41 | [跨設備同步](#item-cross-device-sync) | 部分 | 部分 | 部分 | 部分 |
| 42 | [默認瀏覽器與語言](#item-default-browser-language) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 系統 |
| 43 | [WebKit 系統強化](#item-webkit-system-hardening) | 不適用 | 不適用 | 不適用 | 部分 |
| 44 | [依網站增強](#item-kAegisWebsiteEnhancements) | 原始碼接入 | 原始碼接入 | 部分 | 部分 |
| 45 | [使用者腳本與 AI 草稿](#item-kAegisUserScripts) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 46 | [內建 Markdown 閱讀](#item-kAegisMarkdownReader) | 原始碼接入 | 原始碼接入 | 部分 | 部分 |
| 47 | [統一設定與舊入口遷移](#item-unified-settings) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 48 | [P01 控制協議和雙跳 TLS 傳輸](#item-p01-two-hop-tls) | 部分 | 部分 | 部分 | 未移植 |
| 49 | [本站代理會話與故障恢復](#item-mac-access-site-proxy-session) | 原始碼接入 | 部分 | 部分 | 部分 |
| 50 | [帳戶節點、額度和登出隔離](#item-mac-access-account) | 原始碼接入 | 部分 | 部分 | 部分 |
| 51 | [本地核心診斷、隱私與分享](#item-mac-access-core-diagnostics) | 原始碼接入 | 部分 | 部分 | 部分 |
| 52 | [Windows解除安裝提示在地化](#item-windows-uninstall-localization) | 不適用 | 原始碼接入 | 不適用 | 不適用 |
| 53 | [整頁截圖與圖片識字](#item-webpage-capture-ocr) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 54 | [DevTools 與 MCP 連線隔離](#item-devtools-mcp-isolation) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 55 | [Windows帳戶、本機核心與診斷分享](#item-windows-access-desktop) | 不適用 | 原始碼接入 | 不適用 | 不適用 |
| 56 | [內部代理選項與測試節點](#item-mac-access-options) | 原始碼接入 | 未移植 | 部分 | 部分 |
| 57 | [桌面網址列權限與焦點恢復](#item-desktop-omnibox-permission-focus) | 原始碼接入 | 原始碼接入 | 不適用 | 不適用 |
| 58 | [站點內容語言與重新導向範圍](#item-mac-site-content-language) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 59 | [Android 網頁資訊中的站點內容語言](#item-android-site-content-language) | 不適用 | 不適用 | 原始碼接入 | 不適用 |
| 60 | [精確主機指紋防護例外](#item-mac-site-fingerprint-exceptions) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 61 | [跨站儲存隔離](#item-mac-storage-partition) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 系統 |
| 62 | [網頁電池資訊保護](#item-mac-web-battery) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 系統 |
| 63 | [Mac 嚴格站點代理與預連線隔離](#item-mac-strict-site-proxy) | 原始碼接入 | 部分 | 部分 | 部分 |
| 64 | [桌面盾牌風險和站點防護開關](#item-desktop-shield-site-protection) | 原始碼接入 | 原始碼接入 | 部分 | 部分 |
| 65 | [Windows 訂閱節點、本站分流與登入入口](#item-windows-subscription-route) | 不適用 | 原始碼接入 | 不適用 | 不適用 |
| 66 | [桌面原生設定、下載入口與返回行為](#item-desktop-settings-navigation) | 原始碼接入 | 原始碼接入 | 不適用 | 不適用 |
| 67 | [桌面內建頁面位址、圖示和產品標識](#item-desktop-internal-address-branding) | 原始碼接入 | 原始碼接入 | 不適用 | 不適用 |
| 68 | [本站城市、語言與時區](#item-site-regional-formats) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 69 | [本站共享位置與定位權限](#item-site-location-sharing) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 70 | [離線文檔查看（文本、Office、CSV）](#item-offline-document-viewer) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 71 | [打開檔案、下載預覽、PDF、圖片與系統交接](#item-file-open-and-handoff) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 72 | [自定義本站 User Agent](#item-site-user-agent) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 部分 |
| 73 | [受保護媒體與 DRM 授權](#item-protected-media-drm) | 部分 | 部分 | 系統 | 系統 |
| 74 | [網頁通行密鑰、指紋登錄與條件式自動填充](#item-browser-passkeys) | 部分 | 系統 | 部分 | 系統 |
| 75 | [網頁應用檢查、添加與獨立啓動](#item-web-app-home-screen) | 原始碼接入 | 原始碼接入 | 部分 | 部分 |
| 76 | [定時檢查、變化提醒與恢復](#item-scheduled-site-monitors) | 原始碼接入 | 原始碼接入 | 部分 | 部分 |
| 77 | [圖片識別服務選擇與上傳確認](#item-ocr-service-choice) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 78 | [外部模型接口格式](#item-model-provider-formats) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 79 | [無痕窗口的服務與數據隔離](#item-private-profile-isolation) | 部分 | 部分 | 部分 | 部分 |
| 80 | [Windows 安裝、修復與解除安裝進度](#item-windows-installer-progress) | 未移植 | 原始碼接入 | 未移植 | 未移植 |
| 81 | [Windows H.264/AAC 分段 MP4 播放](#item-windows-mp4-playback) | 未移植 | 原始碼接入 | 未移植 | 未移植 |
| 82 | [系統 H.264 與 AAC 解碼](#item-platform-media-decoders) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 系統 |
| 83 | [macOS 通行密鑰鑰匙圈](#item-macos-passkey-keychain) | 原始碼接入 | 系統 | 系統 | 系統 |
| 84 | [Android 網頁通行密鑰與憑據選擇器](#item-android-credential-manager) | 系統 | 系統 | 原始碼接入 | 系統 |
| 85 | [離線檔案預覽與安全開啟](#item-offline-file-preview) | 原始碼接入 | 原始碼接入 | 原始碼接入 | 原始碼接入 |
| 86 | [桌面助理工作頁操作與長對話復原](#item-desktop-assistant-workpage) | 原始碼接入 | 原始碼接入 | 不適用 | 不適用 |
| 87 | [舊版任務側欄](#item-kAegisLegacyTaskPanel) | 原始碼接入 | 原始碼接入 | 不適用 | 不適用 |
| 88 | [桌面網頁翻譯入口與原文還原](#item-desktop-page-translation) | 原始碼接入 | 原始碼接入 | 不適用 | 不適用 |
| 89 | [Android 網頁翻譯偏好與傳送確認](#item-android-page-translation) | 不適用 | 不適用 | 原始碼接入 | 不適用 |
| 90 | [Android 帳號同步與本機密碼庫](#item-android-link-account-sync) | 不適用 | 不適用 | 原始碼接入 | 不適用 |

## 四端實作與驗證

<a id="item-kAegisEnabled"></a>

### 總開關與設置持久化

| `kAegisEnabled` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| iOS | **部分** · 提供獨立保護選項，未增加與 Chromium 同構的總開關。 | [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisTrackerBlocking"></a>

### 跟蹤器攔截

| `kAegisTrackerBlocking` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **部分** · 支持 WebKit 網路和元素規則，新增完整主機彈窗規則、例外和常見過濾語法別名。複雜修飾條件仍有差異。 | [ContentFilterCompiler.swift](../apps/ios/BrowserKit/ContentFilterCompiler.swift) · [TrackingProtection.swift](../apps/ios/BrowserKit/TrackingProtection.swift) · [ContentFilterTests.swift](../apps/ios/Tests/AegisTests/ContentFilterTests.swift) | iOS 模擬器證據 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisPhishInterstitial"></a>

### 釣魚警告頁

| `kAegisPhishInterstitial` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **部分** · 簽章本機主機快照、PSL 網址判斷、有限結構觀察與原生阻止頁；檢查在載入後發生，非即時威脅查詢。 | [NavigationPolicy.swift](../apps/ios/BrowserKit/NavigationPolicy.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [RegisteredDomain.swift](../apps/ios/AegisPolicyKit/RegisteredDomain.swift) | iOS 模擬器證據 · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisFingerprintGuard"></a>

### 指紋防護

| `kAegisFingerprintGuard` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 保留嚴格攔截和資源規則，增加畫布、部分 WebGL 和音頻讀數採樣。已驗證畫布讀數、跨次加載的穩定性及嚴格模式。未覆蓋 Worker 和所有引擎接口。 | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [SecurityRules.swift](../apps/ios/BrowserKit/SecurityRules.swift) | iOS 模擬器證據 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisMinerGuard"></a>

### 挖礦防護

| `kAegisMinerGuard` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **部分** · 獨立已知挖礦主機資源攔截；Worker/WASM 組合僅提示，不宣稱未知挖礦辨識。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [SecurityRules.swift](../apps/ios/BrowserKit/SecurityRules.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) | iOS 模擬器證據 · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisBytecodeShadow"></a>

### 字節碼檢查

| `kAegisBytecodeShadow` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **未移植** · 當前使用 WebKit，沒有 V8 字節碼檢查。Chromium 對應實驗預設關閉。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登記執行紀錄 |

<a id="item-kAegisFilterListUpdater"></a>

### 過濾列表更新

| `kAegisFilterListUpdater` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **部分** · 手動更新及可關閉的前台檢查；不承諾後台定時。 | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisLinkSanitize"></a>

### 鏈接清理

| `kAegisLinkSanitize` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **原始碼接入** · 可配置的導航追蹤參數清理；憑據網址始終阻止。 | [NavigationPolicy.swift](../apps/ios/BrowserKit/NavigationPolicy.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisCookieJanitor"></a>

### Cookie清理

| `kAegisCookieJanitor` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **原始碼接入** · 設置可開啓自動清理，預設關閉。沿用桌面分類，考慮暫停過濾的網站。支持變更觀察、頁面加載後及前台復查，已驗證跟蹤項刪除與登錄項保留。 | [TrackingProtection.swift](../apps/ios/BrowserKit/TrackingProtection.swift) · [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) | iOS 模擬器證據 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisCnameUncloak"></a>

### CNAME識別

| `kAegisCnameUncloak` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **未移植** · 未移植 Chromium 網絡層的 CNAME 識別。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登記執行紀錄 |

<a id="item-kAegisBounceTracking"></a>

### 跳轉跟蹤防護

| `kAegisBounceTracking` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **系統** · 由 WebKit 自身追蹤保護處理；沒有獨立 Aegis 跳轉跟蹤模塊。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登記執行紀錄 |

<a id="item-kAegisPolicyWorker"></a>

### 策略執行

| `kAegisPolicyWorker` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **部分** · Swift 策略、能力令牌和來源檢查；與 Chromium 執行架構不同。 | [AgentBroker.swift](../apps/ios/AgentKit/AgentBroker.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisPrivacyAi"></a>

### 隱私AI

| `kAegisPrivacyAi` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| iOS | **部分** · 發送前脫敏與預覽；未內置設備端推理模型。 | [PIIScanner.swift](../apps/ios/AegisPolicyKit/PIIScanner.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |

<a id="item-kAegisAiControl"></a>

### AI權限控制

| `kAegisAiControl` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **部分** · 讀取、發送和操作分別確認，限制窗口、模式和來源。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgent"></a>

### 瀏覽器Agent及隱私資料隔離

| `kAegisAgent` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **部分** · 網頁閱讀、比較、任務保存和有限瀏覽器操作；不覆蓋桌面全部工具。 | [PageAssistantView.swift](../apps/ios/AegisApp/PageAssistantView.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentPageActions"></a>

### Agent頁面操作

| `kAegisAgentPageActions` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **部分** · 固定向下滾動及導航操作；不自動填表、登錄或付款。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentBrowserTools"></a>

### Agent瀏覽器工具

| `kAegisAgentBrowserTools` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 助手側欄僅處理自己視窗內的 Escape，完整鍵盤操作仍待驗證。 | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0745-assistant-escape-mac.patch](../apps/browser/patches/0745-assistant-escape-mac.patch) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **部分** · 瀏覽器工具已恢復視窗清單、新增、切換和關閉操作。最後視窗、未儲存內容和隱私工作階段仍受限制，多視窗需實機驗收。 | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0422-android-agent-window-workflows.patch](../apps/browser/patches-android/0422-android-agent-window-workflows.patch) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 標籤分組、工作區、用戶輸入網址、重載及關閉，執行前確認。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentWebMcp"></a>

### WebMCP實驗開關保持關閉

| `kAegisAgentWebMcp` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **不適用** · 本端未提供該 Chromium 實驗接口，不存在可誤開的對應開關。 | [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) | — |

<a id="item-kAegisAgentWorkflows"></a>

### Agent工作流

| `kAegisAgentWorkflows` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **部分** · 恢復 AI 視窗工具。執行前複核作用中視窗、最後視窗、未儲存狀態及隱私限制。待實機覆蓋。 | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0422-android-agent-window-workflows.patch](../apps/browser/patches-android/0422-android-agent-window-workflows.patch) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 任務中心接入頁面比較、購物比較、書籤整理和帶預期校驗碼的下載。仍需外部模型端到端驗證。 | [WorkflowTests.swift](../apps/ios/Tests/AgentKitTests/WorkflowTests.swift) · [AgentCenterModel.swift](../apps/ios/AegisApp/AgentCenterModel.swift) · [AgentWorkflows.swift](../apps/ios/AgentKit/AgentWorkflows.swift) · [AgentCenterView.swift](../apps/ios/AegisApp/AgentCenterView.swift) · [AgentBroker.swift](../apps/ios/AgentKit/AgentBroker.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentTransactionPilot"></a>

### 交易實驗開關保持關閉

| `kAegisAgentTransactionPilot` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 有功能開關，源碼預設關閉。此項不計為預設可用的能力。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **不適用** · 本端未提供該 Chromium 實驗接口，不存在可誤開的對應開關。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | — |

<a id="item-aegis-access"></a>

### 網絡訪問規則和權限

| `aegis-access` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · Android 可為個別網站選擇直連或帳戶節點，也可跟隨智慧加速規則。 | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) · [0375-integrate-access-a3-manual-and-automatic.patch](../apps/browser/patches-android/0375-integrate-access-a3-manual-and-automatic.patch) · [0376-package-android-access-core.patch](../apps/browser/patches-android/0376-package-android-access-core.patch) | Android 模擬器證據 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| iOS | **部分** · 保留按來源的顯示/腳本/相機麥克風設置；另有 AccessKit loopback HTTP/HTTPS 入站、reality_vision 出站合同與 ProxyConfiguration 接線。本輪僅登記模擬器單元/UI 覆蓋（見 I1–I9 與 REALITY 正反）；實機與 TestFlight 為 NOT_RUN。不等於桌面 Chromium Access 全路由移植，也不把單測綠升為產品五步 PASS。 | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [AccessInboundTransport.swift](../apps/ios/AccessKit/AccessInboundTransport.swift) · [AccessHTTPRealityPath.swift](../apps/ios/AccessKit/AccessHTTPRealityPath.swift) · [AccessHTTPSRealityPath.swift](../apps/ios/AccessKit/AccessHTTPSRealityPath.swift) · [AccessProxyConfigurationApplicator.swift](../apps/ios/AccessKit/AccessProxyConfigurationApplicator.swift) · [AccessRealityVisionOutboundConfigBuilder.swift](../apps/ios/AccessKit/AccessRealityVisionOutboundConfigBuilder.swift) | iOS 模擬器證據 · [ios-access-simulator-evidence-2026-11-08.md](../docs/audit/ios-access-simulator-evidence-2026-11-08.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-profile-compatibility"></a>

### 舊資料、隱私模式和重啓兼容

| `profile-compatibility` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 普通標籤恢復、私密隔離、加密資料及舊下載記錄兼容；格式獨立。 | [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-release-update"></a>

### 已有更新入口、摘要校驗和失敗恢復

| `release-update` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [0252-add-android-release-updates-candidate-110.patch](../apps/browser/patches-android/0252-add-android-release-updates-candidate-110.patch) · [0311-annotate-android-update-network-249.patch](../apps/browser/patches-android/0311-annotate-android-update-network-249.patch) · [0312-allocate-android-update-storage-250.patch](../apps/browser/patches-android/0312-allocate-android-update-storage-250.patch) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| iOS | **系統** · 安裝和更新依賴 iOS 分發資格；無桌面式自更新器。 | [Info.plist](../apps/ios/AegisApp/Info.plist) | 未登記執行紀錄 |

<a id="item-macos-sparkle-update"></a>

### Mac 手動升級與 Sparkle 更新

| `macos-sparkle-update` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 舊版用戶端保留手動升級入口，Sparkle 用戶端可下載更新並請使用者確認安裝。正式簽署套件的升級結果待驗。 | [sparkle_updater.mm](../apps/browser/overlay/chrome/browser/mac/aegis_update/sparkle_updater.mm) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| Windows | **不適用** · Sparkle 是 Mac 專用更新器。各端的更新流程見第 23 項。 | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **不適用** · Sparkle 是 Mac 專用更新器。各端的更新流程見第 23 項。 | [android-delivery.py](../scripts/release/android-delivery.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不適用** · Sparkle 是 Mac 專用更新器。各端的更新流程見第 23 項。 | [Info.plist](../apps/ios/AegisApp/Info.plist) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-aegis-link-desktop-sync"></a>

### Aegis Link 桌面帳號與設定檔同步

| `aegis-link-desktop-sync` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 426 已核對新版同步資源。桌面支援八類資料、舊書籤合併和衝突處理。跨端互通與異常復原尚未全部實測。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 桌面帳號支持八類資料同步、舊書簽合併與衝突處理。已跑本地邏輯測試，未完成當前版本兩台設備的真實帳號驗收。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | 未登記執行紀錄 |
| Android | **部分** · 從瀏覽器首次登入 Aegis Link 時，預設開啟書籤樹、歷史、閱讀清單、一般自動填入地址和瀏覽器設定的雙向加密同步。設定逐項同步兩端支援的搜尋、首頁、下載詢問、自動填入及隱私防護選項。再次登入保留該帳號的選擇。可逐項開關，已開啟的類別由背景自動同步和重試。自動同步不含帶查詢參數或片段的歷史及閱讀連結。可另行開啟密碼同步，以端對端加密同步之後確認儲存的網站密碼。尚未支援桌面應用程式、擴充功能和佈景主題。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0425-android-link-bookmarks.patch](../apps/browser/patches-android/0425-android-link-bookmarks.patch) · [0427-android-link-history.patch](../apps/browser/patches-android/0427-android-link-history.patch) · [android-link-bookmarks.test.mjs](../apps/browser/tests/enhancements/android-link-bookmarks.test.mjs) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [0432-android-link-session.patch](../apps/browser/patches-android/0432-android-link-session.patch) · [0433-android-selected-personal-data.patch](../apps/browser/patches-android/0433-android-selected-personal-data.patch) · [0439-android-link-import-receipts.patch](../apps/browser/patches-android/0439-android-link-import-receipts.patch) · [0523-android-link-account-sync.patch](../apps/browser/patches-android/0523-android-link-account-sync.patch) · [0531-android-link-default-sync-and-title.patch](../apps/browser/patches-android/0531-android-link-default-sync-and-title.patch) · [0532-android-link-account-layout.patch](../apps/browser/patches-android/0532-android-link-account-layout.patch) · [0533-android-link-automatic-only.patch](../apps/browser/patches-android/0533-android-link-automatic-only.patch) · [0534-android-link-sync-switches-only.patch](../apps/browser/patches-android/0534-android-link-sync-switches-only.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [android-link-auto.test.mjs](../apps/browser/tests/enhancements/android-link-auto.test.mjs) | Android 模擬器證據 · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 一般模式登入後按選擇加密同步書籤、歷史和閱讀清單。只加入不含查詢參數和片段的閱讀連結，不覆寫已讀狀態，不傳內文。發行封存需設定正式入口網站，尚缺五類資料。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) · [LinkBookmarkSyncView.swift](../apps/ios/AegisApp/LinkBookmarkSyncView.swift) · [LinkBookmarkSyncTests.swift](../apps/ios/Tests/AegisTests/LinkBookmarkSyncTests.swift) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [ios-delivery.yml](../.github/workflows/ios-delivery.yml) · [cloud-archive.py](../scripts/release/cloud-archive.py) · [release.rb](../fastlane/lib/release.rb) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-MouseGestures"></a>

### 桌面右鍵手勢、配置持久化、練習區與PDF動作

| `MouseGestures` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [gesture_settings.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_settings.cc) · [gesture_recognizer.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_recognizer.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已納入共享 Chromium 功能合同；本輪未重跑該端原生驗收。 | [gesture_settings.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_settings.cc) · [gesture_recognizer.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_recognizer.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登記執行紀錄 |
| Android | **不適用** · 桌面右鍵練習和 PDF 鼠標動作不適用於手機觸控。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不適用** · 桌面右鍵練習和 PDF 鼠標動作不適用於手機觸控。 | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) | — |

<a id="item-search-home-startup"></a>

### 搜索、主頁與啓動

| `search-home-startup` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已核對 Chromium 基線入口，詳見本次復評。當前成品的端到端行為未單獨驗證。 | [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 搜尋引擎選擇、刪除與恢復；空清單只開啟網址，自訂 HTTPS 範本、首頁及一般分頁恢復。 | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [ios-search-engines-2026-10-11.zh-CN.md](../docs/audit/ios-search-engines-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-display-permissions"></a>

### 網頁顯示與網站權限

| `site-display-permissions` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已核對 Chromium 基線入口，詳見本次復評。當前成品的端到端行為未單獨驗證。 | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [chrome_site_settings_delegate.cc](../apps/browser/overlay/chrome/browser/android/site_settings/chrome_site_settings_delegate.cc) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 全局及按來源的縮放、桌面模式、JavaScript、相機/麥克風詢問或阻止；無靜默授權。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-storage"></a>

### 網站存儲管理

| `site-storage` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已核對 Chromium 基線入口，詳見本次復評。當前成品的端到端行為未單獨驗證。 | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [chrome_site_settings_delegate.cc](../apps/browser/overlay/chrome/browser/android/site_settings/chrome_site_settings_delegate.cc) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 按網站清除普通 Cookie、緩存和存儲，先關閉所有窗口的普通標籤。 | [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-bookmarks-history"></a>

### 收藏與歷史

| `bookmarks-history` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [link_history.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_history.cc) · [account_bookmarks.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_bookmarks.js) · [README.md](../apps/browser/README.md) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 功能由 Chromium 產品集成提供，本輪未重跑該端原生驗收。 | [link_history.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_history.cc) · [account_bookmarks.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_bookmarks.js) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 收藏管理和歷史搜索；私密瀏覽不記歷史，顯式保存需確認。 | [BrowserDataStore.swift](../apps/ios/BrowserKit/BrowserDataStore.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-tabs-windows-workspaces"></a>

### 標籤、窗口與工作區

| `tabs-windows-workspaces` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 功能由 Chromium 產品集成提供，本輪未重跑該端原生驗收。 | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 標籤分組、普通窗口恢復、iPad 多窗口；私密標籤不跨啓動恢復。 | [BrowserWindowStore.swift](../apps/ios/BrowserKit/BrowserWindowStore.swift) · [BrowserKeyboardCommands.swift](../apps/ios/AegisApp/BrowserKeyboardCommands.swift) · [AegisRootView.swift](../apps/ios/AegisApp/AegisRootView.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-http-downloads"></a>

### HTTP 下載與完整性校驗

| `http-downloads` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 功能由 Chromium 產品集成提供，本輪未重跑該端原生驗收。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **原始碼接入** · 模擬器從網頁下載種子檔並核對實際內容。其他檔案和失敗重試仍待驗證。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | Android 模擬器證據 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 系統後台 HTTP 下載、暫停續傳、哈希校驗、導出及回收站。 | [DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-metalink-mirrors"></a>

### Metalink 與鏡像

| `metalink-mirrors` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 功能由 Chromium 產品集成提供，本輪未重跑該端原生驗收。 | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 功能由 Chromium 產品集成提供，本輪未重跑該端原生驗收。 | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | 未登記執行紀錄 |
| iOS | **部分** · 導入 Metalink、逐個切換鏡像及 SHA 校驗；不合併鏡像分片。 | [DownloadPlan.swift](../apps/ios/BrowserKit/DownloadPlan.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-download-network-limits"></a>

### 下載網絡與容量設置

| `download-network-limits` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **部分** · Chromium 下載設置及調度，選項與 iOS 不一一對應。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [README.md](../apps/browser/README.md) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · Chromium 下載設置及調度，選項與 iOS 不一一對應。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **部分** · 模擬器已核對 BT 容量上限和檔案重選。其他下載的網路和容量選項仍不齊全。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [README.md](../apps/browser/README.md) · [0440-android-torrent-downloads.patch](../apps/browser/patches-android/0440-android-torrent-downloads.patch) | Android 模擬器證據 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 新任務保存網絡策略和容量上限，續傳沿用原策略。 | [DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-torrent-magnet"></a>

### BT 與磁力下載

| `torrent-magnet` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 11.1（434）原生元件與下載中心已用本機受控範例驗證。未驗公網。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [aegis_torrent_service.cc](../apps/browser/overlay/chrome/services/aegis_torrent/aegis_torrent_service.cc) | 本端原生證據 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 已接入下載入口與隔離傳輸服務。尚無 Windows 原生套件，待驗證程序隔離、檔案存取和實際傳輸。 | [0749-windows-torrent-transfer.patch](../apps/browser/patches/0749-windows-torrent-transfer.patch) · [0751-windows-torrent-require-appcontainer.patch](../apps/browser/patches/0751-windows-torrent-require-appcontainer.patch) · [aegis_torrent_service.cc](../apps/browser/overlay/chrome/services/aegis_torrent/aegis_torrent_service.cc) · [candidate.py](../apps/browser/scripts/ci/candidate.py) | 未登記執行紀錄 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| Android | **部分** · 接入種子與磁力的確認、前景傳輸和檔案管理。模擬器驗證範圍見 11.1 記錄，未驗實機和程序終止後續傳。 | [0440-android-torrent-downloads.patch](../apps/browser/patches-android/0440-android-torrent-downloads.patch) · [0441-android-torrent-engine.patch](../apps/browser/patches-android/0441-android-torrent-engine.patch) · [android_jni.cc](../apps/browser/mobile-torrent/android_jni.cc) · [torrent.cc](../apps/browser/mobile-torrent/torrent.cc) · [0443-android-torrent-localized-status.patch](../apps/browser/patches-android/0443-android-torrent-localized-status.patch) | Android 模擬器證據 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · iPhone 與 iPad 模擬器已驗證本機受控種子、磁力和內容校驗。前景執行，未驗實機及跨程序續傳。 | [TorrentDownloadsView.swift](../apps/ios/AegisApp/TorrentDownloadsView.swift) · [TorrentDownloads.swift](../apps/ios/AegisApp/TorrentDownloads.swift) · [TorrentEngine.swift](../apps/ios/AegisApp/TorrentEngine.swift) · [torrent.cc](../apps/browser/mobile-torrent/torrent.cc) | iOS 模擬器證據 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-reading-library"></a>

### 閱讀資料與批注庫

| `reading-library` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 閱讀工作區支持正文、批注、檢索、加密保存和歸檔。拒絕在無痕資料中持久保存。仍需分端核對成品。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 閱讀工作區支持正文、批注、檢索、加密保存和歸檔。拒絕在無痕資料中持久保存。仍需分端核對成品。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登記執行紀錄 |
| Android | **原始碼接入** · 閱讀工作區支持正文、批注、檢索、加密保存和歸檔。拒絕在無痕資料中持久保存。仍需分端核對成品。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [0283-fix-reading-workspace-restore-151.patch](../apps/browser/patches-android/0283-fix-reading-workspace-restore-151.patch) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 顯式採集正文，AES-GCM 本機保存，引文高亮、批注、檢索、歸檔與導出。 | [ReadingLibrary.swift](../apps/ios/BrowserKit/ReadingLibrary.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-reading-translation"></a>

### 閱讀翻譯與對照

| `reading-translation` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已有網頁分段翻譯與原文對照，限制原文來源和權限。未驗證各端真實模型效果。PDF 走單獨路徑。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 已有網頁分段翻譯與原文對照，限制原文來源和權限。未驗證各端真實模型效果。PDF 走單獨路徑。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已有網頁分段翻譯與原文對照，限制原文來源和權限。未驗證各端真實模型效果。PDF 走單獨路徑。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [0283-fix-reading-workspace-restore-151.patch](../apps/browser/patches-android/0283-fix-reading-workspace-restore-151.patch) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登記執行紀錄 |
| iOS | **部分** · 網頁可預覽脫敏內容後翻譯。iPad 支持並排，iPhone 採用上下對照。未覆蓋桌面本地模型和語言包路徑。 | [ReadingTranslation.swift](../apps/ios/AgentKit/ReadingTranslation.swift) · [ReadingLibraryView.swift](../apps/ios/AegisApp/ReadingLibraryView.swift) | iOS 模擬器證據 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-pdf-text-notes"></a>

### PDF 文字層批注

| `pdf-text-notes` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 啟用 Chromium PDF 時可按頁提取文字並保存批注。沒有文字層的頁面不能靠此路徑讀取。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 啟用 Chromium PDF 時可按頁提取文字並保存批注。沒有文字層的頁面不能靠此路徑讀取。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登記執行紀錄 |
| Android | **部分** · Android 15 及以上可擷取指定頁文字並交給閱讀註記庫。需要可讀文字層，舊版系統和掃描件不在此路徑內。 | [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [0421-android-local-pdf-notes.patch](../apps/browser/patches-android/0421-android-local-pdf-notes.patch) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 可從本機 PDF 預覽選擇指定頁，提取文字並加批注，保存至加密資料庫。沒有文字層的頁面不會自動識別，PDF 不發送給模型。 | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [ReadingLibraryView.swift](../apps/ios/AegisApp/ReadingLibraryView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) · [FilePreviewUITests.swift](../apps/ios/Tests/AegisUITests/FilePreviewUITests.swift) · [ReadingLibrary.swift](../apps/ios/BrowserKit/ReadingLibrary.swift) | iOS 模擬器證據 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-foreground-page-watch"></a>

### 前台網頁變化檢查

| `foreground-page-watch` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 功能由 Chromium 產品集成提供，本輪未重跑該端原生驗收。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 功能由 Chromium 產品集成提供，本輪未重跑該端原生驗收。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 未登記執行紀錄 |
| iOS | **原始碼接入** · 前台可檢查正文、降價、到貨和 HTTP 狀態。支持立即復查及故障恢復提醒，遇到未提交的編輯會停止刷新。 | [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) · [ForegroundPageWatch.swift](../apps/ios/BrowserKit/ForegroundPageWatch.swift) · [PortableFeatureTests.swift](../apps/ios/Tests/AegisTests/PortableFeatureTests.swift) | iOS 模擬器證據 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-third-party-extensions"></a>

### 第三方擴展安裝

| `third-party-extensions` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [toolbar.html.ts](../apps/browser/overlay/chrome/browser/resources/extensions/toolbar.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已核對 Chromium 基線入口，詳見本次復評。當前成品的端到端行為未單獨驗證。 | [toolbar.html.ts](../apps/browser/overlay/chrome/browser/resources/extensions/toolbar.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **未移植** · Android 套件關閉 Chromium 擴充功能建置選項，UserJS 不提供擴充功能安裝能力。 | [aegis-android.gn](../apps/browser/args/aegis-android.gn) · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) | 未登記執行紀錄 |
| iOS | **未移植** · 有項目自帶的 WebExtension 集成，尚無任意第三方擴展安裝入口。 | [WebExtensionIntegrationTests.swift](../apps/ios/Tests/AegisTests/WebExtensionIntegrationTests.swift) · [WebExtensionRuntime.swift](../apps/ios/BrowserKit/WebExtensionRuntime.swift) | 未登記執行紀錄 |

<a id="item-cross-device-sync"></a>

### 跨設備同步

| `cross-device-sync` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **部分** · 桌面有八類資料。行動端按類選取和加入，未驗證全部類別的跨端雙向衝突與復原。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 桌面有八類資料。行動端按類選取和加入，未驗證全部類別的跨端雙向衝突與復原。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | 未登記執行紀錄 |
| Android | **部分** · 從瀏覽器首次登入 Aegis Link 時，預設開啟書籤樹、歷史、閱讀清單、一般自動填入地址和瀏覽器設定的雙向加密同步。設定逐項同步兩端支援的搜尋、首頁、下載詢問、自動填入及隱私防護選項。再次登入保留該帳號的選擇。可逐項開關，已開啟的類別由背景自動同步和重試。自動同步不含帶查詢參數或片段的歷史及閱讀連結。可另行開啟密碼同步，以端對端加密同步之後確認儲存的網站密碼。尚未支援桌面應用程式、擴充功能和佈景主題。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [README.md](../apps/browser/README.md) · [0425-android-link-bookmarks.patch](../apps/browser/patches-android/0425-android-link-bookmarks.patch) · [0427-android-link-history.patch](../apps/browser/patches-android/0427-android-link-history.patch) · [android-link-bookmarks.test.mjs](../apps/browser/tests/enhancements/android-link-bookmarks.test.mjs) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [0432-android-link-session.patch](../apps/browser/patches-android/0432-android-link-session.patch) · [0433-android-selected-personal-data.patch](../apps/browser/patches-android/0433-android-selected-personal-data.patch) · [0439-android-link-import-receipts.patch](../apps/browser/patches-android/0439-android-link-import-receipts.patch) · [0523-android-link-account-sync.patch](../apps/browser/patches-android/0523-android-link-account-sync.patch) · [0531-android-link-default-sync-and-title.patch](../apps/browser/patches-android/0531-android-link-default-sync-and-title.patch) · [0532-android-link-account-layout.patch](../apps/browser/patches-android/0532-android-link-account-layout.patch) · [0533-android-link-automatic-only.patch](../apps/browser/patches-android/0533-android-link-automatic-only.patch) · [0534-android-link-sync-switches-only.patch](../apps/browser/patches-android/0534-android-link-sync-switches-only.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [android-link-auto.test.mjs](../apps/browser/tests/enhancements/android-link-auto.test.mjs) | Android 模擬器證據 · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 一般模式登入後按選擇加密同步書籤、歷史和閱讀清單。只加入不含查詢參數和片段的閱讀連結，不覆寫已讀狀態，不傳內文。發行封存需設定正式入口網站，尚缺五類資料。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) · [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) · [LinkBookmarkSyncView.swift](../apps/ios/AegisApp/LinkBookmarkSyncView.swift) · [LinkBookmarkSyncTests.swift](../apps/ios/Tests/AegisTests/LinkBookmarkSyncTests.swift) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [ios-delivery.yml](../.github/workflows/ios-delivery.yml) · [cloud-archive.py](../scripts/release/cloud-archive.py) · [release.rb](../fastlane/lib/release.rb) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-default-browser-language"></a>

### 默認瀏覽器與語言

| `default-browser-language` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [default_browser_notification_observer.cc](../apps/browser/overlay/chrome/browser/default_browser/default_browser_notification_observer.cc) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已核對 Chromium 基線入口，詳見本次復評。當前成品的端到端行為未單獨驗證。 | [default_browser_notification_observer.cc](../apps/browser/overlay/chrome/browser/default_browser/default_browser_notification_observer.cc) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已納入 Chromium 產品實作。專項測試範圍見 11.0 驗收記錄。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **系統** · 跳轉系統設置；默認瀏覽器資格、App 語言和硬件權限由 iOS 決定。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-webkit-system-hardening"></a>

### WebKit 系統強化

| `webkit-system-hardening` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **不適用** · 此項限定於 WebKit 應用加固，Chromium 防護另行登記。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **不適用** · 此項限定於 WebKit 應用加固，Chromium 防護另行登記。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **不適用** · 此項限定於 WebKit 應用加固，Chromium 防護另行登記。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **部分** · iOS 26.4 以上可選公開安全限制；舊版保留預設保護。保留系統詐騙警告、HTTPS 策略與 Lockdown；模擬器不能證明 MTE 效果。 | [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模擬器證據 · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisWebsiteEnhancements"></a>

### 依網站增強

| `kAegisWebsiteEnhancements` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 426 已核對網站增強資源。保留按站設定與腳本。實際網站與外部模型覆蓋有限。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | 本端原生證據 · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 桌面共用實現已接入。未在當前 Windows 安裝包驗證此項，舊版語言測試不覆蓋本功能。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) | 未登記執行紀錄 |
| Android | **部分** · 支持菜單、選取複製、子域繼承、本站停用和刪除規則。未移植桌面調試功能。 | [0417-android-userjs.patch](../apps/browser/patches-android/0417-android-userjs.patch) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android 模擬器證據 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 已接入長按選單、選擇和複製等按站規則。測試覆蓋快速入口和指令碼暫停。未驗證桌面完整調試功能。 | [WebsiteEnhancements.swift](../apps/ios/BrowserKit/WebsiteEnhancements.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) · [UserScriptController.swift](../apps/ios/BrowserKit/UserScriptController.swift) | iOS 模擬器證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisUserScripts"></a>

### 使用者腳本與 AI 草稿

| `kAegisUserScripts` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 426 已核對管理開關及離開設定時取消舊請求的新版腳本。試執行與實際模型驗收分列。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [enhancement_store.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_store.cc) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | 本端原生證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 桌面共用實現已接入。未在當前 Windows 安裝包驗證此項，舊版語言測試不覆蓋本功能。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [enhancement_store.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_store.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 盾牌與設定可開啟指令碼管理員。包含 AI 草稿、匯入匯出、隔離試執行、依網站暫停、版本回復與私密階段隔離。 | [0417-android-userjs.patch](../apps/browser/patches-android/0417-android-userjs.patch) · [android-userjs.test.mjs](../apps/browser/tests/enhancements/android-userjs.test.mjs) | Android 模擬器證據 · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 提供 AI 草稿、授權和執行。216 模擬器實際操作了手填草稿、試運行、啟用和停用恢復。真實模型生成有早期記錄，當前版本未重跑該步驟。 | [WebsiteEnhancementTests.swift](../apps/ios/Tests/AegisTests/WebsiteEnhancementTests.swift) · [UserScriptController.swift](../apps/ios/BrowserKit/UserScriptController.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) · [WebsiteEnhancements.swift](../apps/ios/BrowserKit/WebsiteEnhancements.swift) | iOS 模擬器證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisMarkdownReader"></a>

### 內建 Markdown 閱讀

| `kAegisMarkdownReader` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 426 已核對新版閱讀腳本，包含右鍵文件識別碼複核。檔案開啟及右鍵路徑分開驗收。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [markdown.js](../apps/browser/overlay/chrome/browser/resources/aegis/markdown.js) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | 本端原生證據 · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 桌面共用實現已接入。未在當前 Windows 安裝包驗證此項，舊版語言測試不覆蓋本功能。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [markdown.js](../apps/browser/overlay/chrome/browser/resources/aegis/markdown.js) | 未登記執行紀錄 |
| Android | **部分** · 本地檔案有目錄、源碼、查找、閱讀外觀和確認後 AI 閱讀。外部圖片、資料庫和網站自動預覽仍有差異。 | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android 模擬器證據 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 有專用閱讀器和 AI 閱讀入口。檔案訪問、外部資源和使用者確認由移動端獨立處理，未逐條驗收桌面路徑。 | [MarkdownReaderView.swift](../apps/ios/AegisApp/MarkdownReaderView.swift) · [MarkdownAssistantView.swift](../apps/ios/AegisApp/MarkdownAssistantView.swift) | iOS 模擬器證據 · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-unified-settings"></a>

### 統一設定與舊入口遷移

| `unified-settings` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已接入分類和舊入口。434 搭配本機助手服務時側欄可以開啟，模型設定停在讀取狀態。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/aegis_page/aegis_page.ts) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已接入分類設置及舊入口遷移。各端返回行為與版本差異需分別核對，見第 66 項。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/aegis_page/aegis_page.ts) | 未登記執行紀錄 |
| Android | **原始碼接入** · 已接入分類設置及舊入口遷移。各端返回行為與版本差異需分別核對，見第 66 項。 | [mobile_settings.ts](../apps/browser/overlay/chrome/browser/resources/aegis/mobile_settings.ts) · [mobile_settings.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/mobile_settings.ts) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · SwiftUI 分類及獨立設定入口已在 iPhone 與 iPad 模擬器開啟。舊入口移轉仍待驗證。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [SettingsFormControls.swift](../apps/ios/AegisApp/SettingsFormControls.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |

<a id="item-p01-two-hop-tls"></a>

### P01 控制協議和雙跳 TLS 傳輸

| `p01-two-hop-tls` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **部分** · 已有控制協定、TLS 和中繼元件。瀏覽器尚未接入實際雙跳調度。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [core_tls_unittest.cc](../apps/browser/overlay/chrome/browser/aegis/proxy/core_tls_unittest.cc) · [0740-port-p01-transport.patch](../apps/browser/patches/0740-port-p01-transport.patch) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 已接入協定、TLS 和中繼元件的建置目標。未完成瀏覽器執行時雙跳調度與真實鏈路驗收。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [0740-port-p01-transport.patch](../apps/browser/patches/0740-port-p01-transport.patch) | 未登記執行紀錄 |
| Android | **部分** · 模擬器通過 15 項傳輸元件測試。瀏覽器尚未接入雙跳調度。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [0426-android-p01-transport.patch](../apps/browser/patches-android/0426-android-p01-transport.patch) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **未移植** · 此平台的建置目標尚未接入 P01 雙跳傳輸。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) | 未登記執行紀錄 |

<a id="item-mac-access-site-proxy-session"></a>

### 本站代理會話與故障恢復

| `mac-access-site-proxy-session` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入本次原始碼與功能回歸要求；新產物原生與實作驗收尚未完成。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_site_proxy_session.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_site_proxy_session.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 內部建置按資格開放固定 HTTPS 綁定，覆蓋請求歸屬、預連線、WebSocket 和故障復原。缺少 Windows 整包驗收。 | [access_paid_site_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_paid_site_win.cc) · [aegis_service_access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_access_account_win.cc) · [0741-windows-strict-site-proxy.patch](../apps/browser/patches/0741-windows-strict-site-proxy.patch) · [0743-fix-strict-proxy-toolbar.patch](../apps/browser/patches/0743-fix-strict-proxy-toolbar.patch) | 未登記執行紀錄 |
| Android | **部分** · 命中帳號代理時阻止預先擷取、預連線走直連，捨棄過期的設定確認。未實作桌面固定 HTTPS 綁定。 | [0375-integrate-access-a3-manual-and-automatic.patch](../apps/browser/patches-android/0375-integrate-access-a3-manual-and-automatic.patch) · [0392-fix-page-info-node-status-and-subscription.patch](../apps/browser/patches-android/0392-fix-page-info-node-status-and-subscription.patch) · [0424-android-protected-route-recovery.patch](../apps/browser/patches-android/0424-android-protected-route-recovery.patch) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 檢查頁面、工作階段與資料儲存區歸屬。受保護節點未就緒時禁止直接探測。WebKit 方式與桌面固定節點仍有差異。 | [AccessSiteProxySessionStore.swift](../apps/ios/AegisApp/AccessSiteProxySessionStore.swift) · [AccessHostStoreCoordinator.swift](../apps/ios/AegisApp/AccessHostStoreCoordinator.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [AccessSiteProxyToggleModel.swift](../apps/ios/AegisApp/AccessSiteProxyToggleModel.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-access-account"></a>

### 帳戶節點、額度和登出隔離

| `mac-access-account` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入本次原始碼與功能回歸要求；新產物原生與實作驗收尚未完成。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_paid_site_mac.mm](../apps/browser/overlay/chrome/browser/aegis/access/access_paid_site_mac.mm) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 有獨立帳戶快照、額度和節點處理，未驗跨帳戶登出後舊會話隔離。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [aegis_service_access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_access_account_win.cc) | 未登記執行紀錄 |
| Android | **部分** · 已接入帳號、節點目錄和流量額度。跨帳號登出與異常恢復未完成同等驗收。 | [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) · [0373-fix-access-live-portal-directional-quota.patch](../apps/browser/patches-android/0373-fix-access-live-portal-directional-quota.patch) · [0392-fix-page-info-node-status-and-subscription.patch](../apps/browser/patches-android/0392-fix-page-info-node-status-and-subscription.patch) | 未登記執行紀錄 |
| iOS | **部分** · iOS保留獨立WebKit帳戶或代理入口；不包含Mac的Chromium連線、子程序與原生測試，不能複用其驗收。 | [AccessAccountSession.swift](../apps/ios/AegisApp/AccessAccountSession.swift) · [AccessAccountUsageView.swift](../apps/ios/AegisApp/AccessAccountUsageView.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-access-core-diagnostics"></a>

### 本地核心診斷、隱私與分享

| `mac-access-core-diagnostics` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已納入本次原始碼與功能回歸要求；新產物原生與實作驗收尚未完成。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_core_log_share.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_share.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · Windows 有本地記錄檔儲存與共享歸檔程式碼。隱私字段、確認分享和清理仍需實測。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_core_log_disk_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_disk_win.cc) · [access_core_log_share.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_share.cc) | 未登記執行紀錄 |
| Android | **部分** · 僅記錄一般模式核心事件，按已核驗帳號顯示。支援預覽、壓縮、確認後分享和清理。待有事件的實際節點驗證匯出。 | [0376-package-android-access-core.patch](../apps/browser/patches-android/0376-package-android-access-core.patch) · [0379-bound-android-core-probe-io.patch](../apps/browser/patches-android/0379-bound-android-core-probe-io.patch) · [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [0423-android-core-diagnostics.patch](../apps/browser/patches-android/0423-android-core-diagnostics.patch) · [0429-android-diagnostic-session.patch](../apps/browser/patches-android/0429-android-diagnostic-session.patch) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 一般和私密網頁資料分開。共用診斷隱藏存取目標和中繼地址，保留時間與事件類型，記錄尚未按視窗分開。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [AccessDiagnosticArchive.swift](../apps/ios/AccessKit/AccessDiagnosticArchive.swift) · [AccessDiagnosticLog.swift](../apps/ios/AccessKit/AccessDiagnosticLog.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-uninstall-localization"></a>

### Windows解除安裝提示在地化

| `windows-uninstall-localization` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **不適用** · 只適用於 Windows 卸載程序。 | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **原始碼接入** · 已納入本次原始碼與功能回歸要求；新產物原生與實作驗收尚未完成。 | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| Android | **不適用** · 只適用於 Windows 卸載程序。 | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不適用** · 只適用於 Windows 卸載程序。 | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-webpage-capture-ocr"></a>

### 整頁截圖與圖片識字

| `webpage-capture-ocr` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 原始碼已包含截圖、裁剪和識字；本輪僅完成原始碼邊界測試，本次候選的圖像辨識、儲存分享與使用者確認仍待實機驗收。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 原始碼已包含截圖、裁剪和識字；本輪僅完成原始碼邊界測試，本次候選的圖像辨識、儲存分享與使用者確認仍待實機驗收。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | 未登記執行紀錄 |
| Android | **原始碼接入** · 原始碼已包含截圖、裁剪和識字；本輪僅完成原始碼邊界測試，本次候選的圖像辨識、儲存分享與使用者確認仍待實機驗收。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | 未登記執行紀錄 |
| iOS | **原始碼接入** · 已在 iPhone、iPad 模擬器驗證截圖本機識字。未驗遠程識別和真機分享。 | [WebpageCaptureView.swift](../apps/ios/AegisApp/WebpageCaptureView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) | iOS 模擬器證據 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-devtools-mcp-isolation"></a>

### DevTools 與 MCP 連線隔離

| `devtools-mcp-isolation` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 原始碼和隔離配接器已接入；本次候選仍須實際驗證目標隔離、導覽權限重驗、網路路由及斷開清理，原型測試不代表瀏覽器驗收。 | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 原始碼和隔離配接器已接入；本次候選仍須實際驗證目標隔離、導覽權限重驗、網路路由及斷開清理，原型測試不代表瀏覽器驗收。 | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 原始碼和隔離配接器已接入；本次候選仍須實際驗證目標隔離、導覽權限重驗、網路路由及斷開清理，原型測試不代表瀏覽器驗收。 | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | 未登記執行紀錄 |
| iOS | **部分** · iOS 使用獨立 WebKit 和應用程式配接器；Chromium DevTools 目標過濾不適用，尚無本輪 iOS MCP 實機驗收。 | [chrome-devtools-ios.mjs](../prototypes/browser-agent-v2/src/chrome-devtools-ios.mjs) · [MobileDevToolsView.swift](../apps/ios/AegisApp/MobileDevToolsView.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-access-desktop"></a>

### Windows帳戶、本機核心與診斷分享

| `windows-access-desktop` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **不適用** · 此項檢查 Windows 集成。各端等價能力見第 49 至 51 項。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |
| Windows | **原始碼接入** · 原始碼已納入本輪候選；平台原生測試、實際介面與隔離邊界尚待本次產物驗收。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | 未登記執行紀錄 |
| Android | **不適用** · 此項檢查 Windows 集成。各端等價能力見第 49 至 51 項。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |
| iOS | **不適用** · 此項檢查 Windows 集成。各端等價能力見第 49 至 51 項。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |

<a id="item-mac-access-options"></a>

### 內部代理選項與測試節點

| `mac-access-options` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 原始碼已納入本輪候選；平台原生測試、實際介面與隔離邊界尚待本次產物驗收。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_options_service.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_service.cc) · [access_options_store.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_store.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **未移植** · Windows 非正式建置可按資格打包指定測試通道的資源。Mac 的內部節點編輯、儲存和啟用流程尚未移植。一般發行套件保持關閉。 | [access_options_service.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_service.cc) · [access_options_store.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_store.cc) · [alpha_access.gni](../apps/browser/overlay/chrome/browser/aegis/access/alpha_access.gni) · [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) | 未登記執行紀錄 |
| Android | **部分** · 一般建置未開放內部節點編輯。現有對話框僅提供唯讀狀態，缺儲存與啟用流程。 | [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) | 未登記執行紀錄 |
| iOS | **部分** · 有受資格與私密狀態限制的測試節點入口。未驗證各類型設定的導入和恢復與桌面一致。 | [AccessTestNodeViews.swift](../apps/ios/AegisApp/AccessTestNodeViews.swift) · [AccessTestNodeEditor.swift](../apps/ios/AegisApp/AccessTestNodeEditor.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-desktop-omnibox-permission-focus"></a>

### 桌面網址列權限與焦點恢復

| `desktop-omnibox-permission-focus` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 桌面權限提示與焦點修復已納入修補及發行門檻；本次產物原生驗收尚未完成。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 桌面權限提示與焦點修復已納入修補及發行門檻；本次產物原生驗收尚未完成。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | 未登記執行紀錄 |
| Android | **不適用** · 此項限定桌面地址欄焦點和權限彈窗。移動端使用獨立控件。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | — |
| iOS | **不適用** · 此項限定桌面地址欄焦點和權限彈窗。移動端使用獨立控件。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | — |

<a id="item-mac-site-content-language"></a>

### 站點內容語言與重新導向範圍

| `mac-site-content-language` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 381 已核對法語主文件與德語子框架的請求，並讀回主頁面的語言。 | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生證據 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · Windows x64 測試包已驗證三個網站的語言與時區，重新導向和各類 Worker 仍待複測。 | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生證據 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| Android | **原始碼接入** · 425 模擬器用 de-DE 和獨立 User Agent 驗證文件、專用和共用 Worker、Service Worker、重新導向及跨站復原，共 15 個請求。 | [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) | Android 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 模擬器已驗證主文檔語言請求頭、頁面語言、時區及跨站恢復。專用 Worker 與頁面子請求仍可能使用設備語言。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-android-site-content-language"></a>

### Android 網頁資訊中的站點內容語言

| `android-site-content-language` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **不適用** · 此項僅檢查 Android 網頁資訊入口。站點語言與城市設置分別見第 58 和 68 項。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | — |
| Windows | **不適用** · 此項僅檢查 Android 網頁資訊入口。站點語言與城市設置分別見第 58 和 68 項。 | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | — |
| Android | **原始碼接入** · Android 網頁資訊可按網站修改地區語言。主文檔、Worker 與對照站的請求驗證見第 58 項。 | [0362-select-android-site-content-language.patch](../apps/browser/patches-android/0362-select-android-site-content-language.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) | Android 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **不適用** · 此項僅檢查 Android 網頁資訊入口。站點語言與城市設置分別見第 58 和 68 項。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | — |

<a id="item-mac-site-fingerprint-exceptions"></a>

### 精確主機指紋防護例外

| `mac-site-fingerprint-exceptions` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 舊版實測本站四檔選擇與重新啟動後保留。新版指紋測試另列，尚未確認所有工作執行緒一致。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) | 本端原生證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 桌面盾牌已接入各網站的指紋保護模式；仍待 Windows 跨重新啟動及跨站的實機複測。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) | 未登記執行紀錄 |
| Android | **原始碼接入** · Android 的「本站設定與權限」已接入跟隨全域、本站固定、每次啟動隨機與本站關閉四種模式。 | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) | 本端原生證據 · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 盾牌和獨立設置頁支持跟隨全局、本站固定、每次啓動隨機、本站關閉。選城市聯動關閉。iOS 按來源隔離，固定樣本不跨普通與隱私會話共享，覆蓋範圍與桌面內核不同。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS 模擬器證據 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-storage-partition"></a>

### 跨站儲存隔離

| `mac-storage-partition` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-storage-partition-runtime.mjs](../apps/browser/scripts/verify-storage-partition-runtime.mjs) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 預設阻止第三方 Cookie，保留已設偏好。待原生隔離測試。 | [0737-windows-cookie-default.patch](../apps/browser/patches/0737-windows-cookie-default.patch) | 未登記執行紀錄 |
| Android | **原始碼接入** · 預設阻止第三方 Cookie，保留已設偏好。 | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) · [verify-storage-partition-runtime.mjs](../apps/browser/scripts/verify-storage-partition-runtime.mjs) | Android 模擬器證據 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) |
| iOS | **系統** · 由 WebKit 管理分區策略，未完成九步對照測試。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登記執行紀錄 |

<a id="item-mac-web-battery"></a>

### 網頁電池資訊保護

| `mac-web-battery` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-web-battery-runtime.mjs](../apps/browser/scripts/verify-web-battery-runtime.mjs) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 跟隨頂層站點的保護開關，尚未在 Windows 原生驗證。 | [0736-windows-web-battery.patch](../apps/browser/patches/0736-windows-web-battery.patch) | 未登記執行紀錄 |
| Android | **原始碼接入** · 428 模擬器的預設受保護站點無法讀取電池資訊，已關閉本站保護的對照站點回傳有效數值。 | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android 模擬器證據 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **系統** · WebKit 管理網頁電池接口，未接入 Blink 保護開關。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登記執行紀錄 |

<a id="item-mac-strict-site-proxy"></a>

### Mac 嚴格站點代理與預連線隔離

| `mac-strict-site-proxy` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [access_strict_site_proxy_mac.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_strict_site_proxy_mac.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 內部建置按資格開放固定 HTTPS 綁定，覆蓋請求歸屬、預連線、WebSocket 和故障復原。缺少 Windows 整包驗收。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0741-windows-strict-site-proxy.patch](../apps/browser/patches/0741-windows-strict-site-proxy.patch) · [0743-fix-strict-proxy-toolbar.patch](../apps/browser/patches/0743-fix-strict-proxy-toolbar.patch) | 未登記執行紀錄 |
| Android | **部分** · 命中帳號代理時阻止預先擷取、預連線走直連，捨棄過期的設定確認。未實作桌面固定 HTTPS 綁定。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0424-android-protected-route-recovery.patch](../apps/browser/patches-android/0424-android-protected-route-recovery.patch) | 未登記執行紀錄 |
| iOS | **部分** · 檢查頁面、工作階段與資料儲存區歸屬。受保護節點未就緒時禁止直接探測。WebKit 方式與桌面固定節點仍有差異。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [AccessHostStoreCoordinator.swift](../apps/ios/AegisApp/AccessHostStoreCoordinator.swift) · [AccessSiteProxyToggleModel.swift](../apps/ios/AegisApp/AccessSiteProxyToggleModel.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-desktop-shield-site-protection"></a>

### 桌面盾牌風險和站點防護開關

| `desktop-shield-site-protection` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| Android | **部分** · 盾牌提供本站開關、攔截數和保護明細。窄螢幕減少重複按鈕並保留新手選的操作。完整風險提示待驗。 | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0435-android-compact-adaptive-toolbar.patch](../apps/browser/patches-android/0435-android-compact-adaptive-toolbar.patch) · [0437-android-explicit-toolbar-choice.patch](../apps/browser/patches-android/0437-android-explicit-toolbar-choice.patch) | Android 模擬器證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 模擬器已覆蓋快捷入口、保護明細和歷史起點關閉標籤。未確認風險展示與桌面一致。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS 模擬器證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-subscription-route"></a>

### Windows 訂閱節點、本站分流與登入入口

| `windows-subscription-route` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **不適用** · 本項限定 Windows 訂閱路由與登入界面。跨端能力見第 21、49、50 項。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [link_subscription.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_subscription.cc) | 未登記執行紀錄 |
| Android | **不適用** · 本項限定 Windows 訂閱路由與登入界面。跨端能力見第 21、49、50 項。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不適用** · 本項限定 Windows 訂閱路由與登入界面。跨端能力見第 21、49、50 項。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-desktop-settings-navigation"></a>

### 桌面原生設定、下載入口與返回行為

| `desktop-settings-navigation` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 426 已核對下載增強點選事件及設定路由資源。頁面跳轉與返回操作見本輪實測。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [downloads_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.html.ts) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [settings_main.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.ts) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [settings_main.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.ts) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Android | **不適用** · 本項限定桌面內置頁和導航。手機使用獨立底欄和設置界面。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不適用** · 本項限定桌面內置頁和導航。手機使用獨立底欄和設置界面。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-desktop-internal-address-branding"></a>

### 桌面內建頁面位址、圖示和產品標識

| `desktop-internal-address-branding` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [desktop_icon.gni](../apps/browser/overlay/components/resources/gcsa_aegis/desktop_icon.gni) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 發行合約列有本端的實作與回歸要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [desktop_icon.gni](../apps/browser/overlay/components/resources/gcsa_aegis/desktop_icon.gni) | 未登記執行紀錄 |
| Android | **不適用** · 本項限定桌面內置頁和導航。手機使用獨立底欄和設置界面。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不適用** · 本項限定桌面內置頁和導航。手機使用獨立底欄和設置界面。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-site-regional-formats"></a>

### 本站城市、語言與時區

| `site-regional-formats` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 407 至 409 試用版實測洛杉磯為 en-US 和 America/Los_Angeles，重啟後仍保留。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · Windows x64 測試包已驗證三個網站的語言與時區，重新導向和各類 Worker 仍待複測。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生證據 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| Android | **原始碼接入** · 城市聯動地區語言和時區。洛杉磯在 425 模擬器上為 en-US 和 America/Los_Angeles，另測了獨立語言設定。 | [0415-regional-city-language-tags-405.patch](../apps/browser/patches-android/0415-regional-city-language-tags-405.patch) · [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [0430-android-location-shortcut.patch](../apps/browser/patches-android/0430-android-location-shortcut.patch) | Android 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 模擬器已驗證主文檔語言請求頭、頁面語言、時區及跨站恢復。專用 Worker 與頁面子請求仍可能使用設備語言。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) | iOS 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-location-sharing"></a>

### 本站共享位置與定位權限

| `site-location-sharing` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 381 支援手選位置，瀏覽器依目前文件的定位許可提供座標。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0712-macos-site-geolocation-pin-permissions.patch](../apps/browser/patches/0712-macos-site-geolocation-pin-permissions.patch) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 接入桌面按站授權和地圖點傳遞。已檢查條件分支，未在 Windows 實測。 | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0712-macos-site-geolocation-pin-permissions.patch](../apps/browser/patches/0712-macos-site-geolocation-pin-permissions.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0735-windows-site-location-permissions.patch](../apps/browser/patches/0735-windows-site-location-permissions.patch) | 未登記執行紀錄 |
| Android | **原始碼接入** · 425 模擬器驗證從盾牌修改、取消、儲存和復原座標。系統和網站均未被自動授權。先前 385 在 Pixel 驗證拒絕，目前版本仍需實機。 | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0430-android-location-shortcut.patch](../apps/browser/patches-android/0430-android-location-shortcut.patch) | 本端原生證據 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 26.5 模擬器中，系統拒絕時，已選城市的網頁收到錯誤碼 1。舊視圖終止已驗證；依網站的 WebKit 原生拒絕回呼需要 iOS 27。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模擬器證據 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-offline-document-viewer"></a>

### 離線文檔查看（文本、Office、CSV）

| `offline-document-viewer` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 426 的離線閱讀資源已與儲存庫核對。格式覆蓋以實際顯示結果為準。 | [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [file_preview.cc](../apps/browser/overlay/chrome/browser/aegis/file_preview.cc) · [0739-file-viewer-language.patch](../apps/browser/patches/0739-file-viewer-language.patch) | 本端原生證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 共享查看器在 Windows 的 Edge 158 通過 8 項斷言。沒有當前 Windows Aegis 安裝包的閱讀結果。 | [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) · [file_preview.cc](../apps/browser/overlay/chrome/browser/aegis/file_preview.cc) · [0739-file-viewer-language.patch](../apps/browser/patches/0739-file-viewer-language.patch) | 獨立元件紀錄，未驗完整套件 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) |
| Android | **原始碼接入** · 共享閱讀器提供簡中、繁中和英文控件，保持檔案名和正文原樣。已實測 Word 和 Excel。 | [file-viewer.test.mjs](../apps/browser/tests/enhancements/file-viewer.test.mjs) · [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0405-offline-file-viewer-assets.patch](../apps/browser/patches-android/0405-offline-file-viewer-assets.patch) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) · [0420-file-viewer-language.patch](../apps/browser/patches-android/0420-file-viewer-language.patch) | Android 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 共享閱讀器提供簡中、繁中和英文控件，保持檔案名和正文原樣。已實測 Word 和 Excel。 | [file-viewer.test.mjs](../apps/browser/tests/enhancements/file-viewer.test.mjs) · [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewTests.swift](../apps/ios/Tests/AegisTests/FilePreviewTests.swift) · [viewer.js](../apps/browser/overlay/chrome/browser/resources/aegis/file_viewer/viewer.js) | iOS 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-file-open-and-handoff"></a>

### 打開檔案、下載預覽、PDF、圖片與系統交接

| `file-open-and-handoff` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 舊版實測檔案選取、下載、拖放及外部應用程式提示。本輪格式測試另列，系統交接尚未完整複測。 | [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) | 本端原生證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · Windows 獨立程序檔案分流通過 17 例。沒有整包 Ctrl+O、拖放與下載清單打開的驗收。 | [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) | 獨立元件紀錄，未驗完整套件 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) |
| Android | **原始碼接入** · 系統選取、內容授權、PDF 翻頁及交給其他應用各有獨立路徑。 | [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0408-offer-external-file-fallback-400.patch](../apps/browser/patches-android/0408-offer-external-file-fallback-400.patch) · [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) | Android 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 已驗系統檔案選擇器、外部文本、下載的 Word、分享領取與過期。PDF 和圖片使用系統預覽。 | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) · [FilePreviewUITests.swift](../apps/ios/Tests/AegisUITests/FilePreviewUITests.swift) | iOS 模擬器證據 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-user-agent"></a>

### 自定義本站 User Agent

| `site-user-agent` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 按主機保存和恢復標識。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 共享桌面導航和渲染層。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 未登記執行紀錄 |
| Android | **原始碼接入** · 425 模擬器用 de-DE 和獨立 User Agent 驗證文件、專用和共用 Worker、Service Worker、重新導向及跨站復原，共 15 個請求。 | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android 模擬器證據 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 按來源設定，已驗主文檔請求、網頁指令碼及跨站重定向恢復。未覆蓋 Worker 和所有子請求。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模擬器證據 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-protected-media-drm"></a>

### 受保護媒體與 DRM 授權

| `protected-media-drm` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **部分** · 未確認 Widevine 分發授權和受保護內容播放。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |
| Windows | **部分** · 未確認 Widevine 分發授權和受保護內容播放。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |
| Android | **系統** · 需用支持的真機驗證 MediaDrm 許可證和播放。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |
| iOS | **系統** · 使用 Apple 平台媒體路徑，未驗受保護服務。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |

<a id="item-browser-passkeys"></a>

### 網頁通行密鑰、指紋登錄與條件式自動填充

| `browser-passkeys` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **部分** · 已配置團隊標識，需正式簽名後做注冊及驗簽。 | [0707-configure-macos-webauthn-team.patch](../apps/browser/patches/0707-configure-macos-webauthn-team.patch) | 未登記執行紀錄 |
| Windows | **系統** · 調用 Windows WebAuthn 路徑。未在本輪 Windows 包驗證注冊、自動填充和驗簽。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |
| Android | **部分** · Pixel 9 Pro Fold 的歷程記錄顯示條件式請求已發出，注冊及服務端驗簽尚未通過。不能據此認定自動填充可用。 | [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | 本端原生證據 · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) |
| iOS | **系統** · 依賴 WebKit 和憑據提供方，待真機驗簽。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |

<a id="item-web-app-home-screen"></a>

### 網頁應用檢查、添加與獨立啓動

| `web-app-home-screen` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 桌面 Chromium 提供網頁應用功能，未重測安裝。 | [devtools-mcp.mjs](../prototypes/browser-agent-v2/src/devtools-mcp.mjs) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 桌面 Chromium 提供網頁應用功能，未重測安裝。 | [devtools-mcp.mjs](../prototypes/browser-agent-v2/src/devtools-mcp.mjs) | 未登記執行紀錄 |
| Android | **部分** · 歷史模擬器驗證主屏幕入口，未生成獨立 WebAPK。 | [android-web-app-mcp.mjs](../prototypes/browser-agent-v2/src/android-web-app-mcp.mjs) | 未登記執行紀錄 |
| iOS | **部分** · 支援在 Aegis 內確認新增、管理及單獨啟動網頁應用程式。系統主畫面安裝與獨立程序未驗證。 | [MobileDevToolsView.swift](../apps/ios/AegisApp/MobileDevToolsView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) · [WebApplicationsView.swift](../apps/ios/AegisApp/WebApplicationsView.swift) · [BrowserWindowStore.swift](../apps/ios/BrowserKit/BrowserWindowStore.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-scheduled-site-monitors"></a>

### 定時檢查、變化提醒與恢復

| `scheduled-site-monitors` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 已接入價格、庫存、正文及網址檢查。通知仍需分端驗證。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 已接入價格、庫存、正文及網址檢查。通知仍需分端驗證。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 未登記執行紀錄 |
| Android | **部分** · 已有監控狀態及恢復程式碼，未驗當前安裝包的定時、通知和恢復。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [0105-fix-agent-android-broker-and-scheduled-state.patch](../apps/browser/patches-android/0105-fix-agent-android-broker-and-scheduled-state.patch) · [0107-fix-agent-restore-enabled-monitors-at-startup.patch](../apps/browser/patches-android/0107-fix-agent-restore-enabled-monitors-at-startup.patch) | 未登記執行紀錄 |
| iOS | **部分** · 普通窗口可為多個標籤保存獨立任務，支持暫停、繼續、刪除和選擇開啓通知。前台運行，切至私密或後台暫停，重啓後手動恢復。通知投遞和後台定時未驗收。 | [ForegroundPageWatch.swift](../apps/ios/BrowserKit/ForegroundPageWatch.swift) · [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) · [PortableFeatureTests.swift](../apps/ios/Tests/AegisTests/PortableFeatureTests.swift) · [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | iOS 模擬器證據 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-ocr-service-choice"></a>

### 圖片識別服務選擇與上傳確認

| `ocr-service-choice` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 支持本機識別與經用戶確認的伺服器識別，需單獨配置服務地址。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [aegis_capture_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_capture_handler.cc) | 本端原生證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 支持本機識別與經用戶確認的伺服器識別，需單獨配置服務地址。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [aegis_capture_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_capture_handler.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 可選本機、自定義服務和預置服務。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [0341-image-ocr-settings-322.patch](../apps/browser/patches-android/0341-image-ocr-settings-322.patch) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 實測切換辨識模式、驗證服務位址和重新啟動後保留設定。未向遠端服務傳送檔案。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [WebpageCaptureView.swift](../apps/ios/AegisApp/WebpageCaptureView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | iOS 模擬器證據 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-model-provider-formats"></a>

### 外部模型接口格式

| `model-provider-formats` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 支持 OpenAI 兼容、Anthropic 和 Gemini 三種接口。尚未逐一連接真實服務。 | [model_provider_policy.h](../apps/browser/overlay/chrome/browser/aegis/model_provider_policy.h) · [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **原始碼接入** · 支持 OpenAI 兼容、Anthropic 和 Gemini 三種接口。尚未逐一連接真實服務。 | [model_provider_policy.h](../apps/browser/overlay/chrome/browser/aegis/model_provider_policy.h) · [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 支持 OpenAI 兼容、Anthropic 和 Gemini 三種接口。尚未逐一連接真實服務。 | [0055-feat-aegis-support-compatible-model-APIs.patch](../apps/browser/patches-android/0055-feat-aegis-support-compatible-model-APIs.patch) | Android 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **原始碼接入** · 支持 OpenAI 兼容、Anthropic 和 Gemini 三種接口。尚未逐一連接真實服務。 | [ModelClient.swift](../apps/ios/AgentKit/ModelClient.swift) · [ModelStreamDecoder.swift](../apps/ios/AgentKit/ModelStreamDecoder.swift) | iOS 模擬器證據 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-private-profile-isolation"></a>

### 無痕窗口的服務與數據隔離

| `private-profile-isolation` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **部分** · 常規與無痕配置各自創建服務。仍需復驗無痕入口、憑據、指令碼和關閉後清理。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) | 獨立元件紀錄，未驗完整套件 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 常規與無痕配置各自創建服務。仍需復驗無痕入口、憑據、指令碼和關閉後清理。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) | 未登記執行紀錄 |
| Android | **部分** · 412 模擬器中普通指令碼未注入無痕標籤。該項僅覆蓋指令碼，憑據、服務及關閉後清理須另驗。 | [0079-feat-aegis-isolate-primary-incognito-profiles.patch](../apps/browser/patches-android/0079-feat-aegis-isolate-primary-incognito-profiles.patch) | Android 模擬器證據 · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 一般和私密網頁資料分開。共用診斷隱藏存取目標和中繼地址，保留時間與事件類型，記錄尚未按視窗分開。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [AccessDiagnosticLog.swift](../apps/ios/AccessKit/AccessDiagnosticLog.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模擬器證據 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-installer-progress"></a>

### Windows 安裝、修復與解除安裝進度

| `windows-installer-progress` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **未移植** · 此項合約限定於 Windows，本端未登記同一實作。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 安裝程式提供進度回饋和同版本修復，安裝包按摘要核驗訂閱核心及授權文件。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_install_progress.h](../apps/browser/overlay/chrome/installer/aegis_install_progress.h) · [aegis_launch_policy.h](../apps/browser/overlay/chrome/installer/setup/aegis_launch_policy.h) · [windows-link-installer_test.py](../apps/browser/scripts/windows-link-installer_test.py) · [windows-installer.zh-CN.md](../docs/windows-installer.zh-CN.md) | 未登記執行紀錄 |
| Android | **未移植** · 此項合約限定於 Windows，本端未登記同一實作。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| iOS | **未移植** · 此項合約限定於 Windows，本端未登記同一實作。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |

<a id="item-windows-mp4-playback"></a>

### Windows H.264/AAC 分段 MP4 播放

| `windows-mp4-playback` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **未移植** · 此項合約限定於 Windows，本端未登記同一實作。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| Windows | **原始碼接入** · Windows 組建啟用 H.264/AAC，回歸入口檢查 MediaSource 播放至結尾及音視訊解碼。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis-windows.gn](../apps/browser/args/aegis-windows.gn) · [windows-mp4.mjs](../apps/browser/tests/media/windows-mp4.mjs) | 未登記執行紀錄 |
| Android | **未移植** · 此項合約限定於 Windows，本端未登記同一實作。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| iOS | **未移植** · 此項合約限定於 Windows，本端未登記同一實作。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |

<a id="item-platform-media-decoders"></a>

### 系統 H.264 與 AAC 解碼

| `platform-media-decoders` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 使用 VideoToolbox 和 AudioToolbox。 | [aegis-release.gn](../apps/browser/args/aegis-release.gn) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) · [0709-macos-native-media-decoders.patch](../apps/browser/patches/0709-macos-native-media-decoders.patch) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 使用系統媒體元件。 | [aegis-windows.gn](../apps/browser/args/aegis-windows.gn) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) · [0710-use-windows-system-media-codecs.patch](../apps/browser/patches/0710-use-windows-system-media-codecs.patch) | 未登記執行紀錄 |
| Android | **原始碼接入** · 使用裝置 MediaCodec，支援範圍取決於裝置。 | [aegis-android.gn](../apps/browser/args/aegis-android.gn) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) | 未登記執行紀錄 |
| iOS | **系統** · 播放由 WebKit 和系統媒體框架提供。 | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |

<a id="item-macos-passkey-keychain"></a>

### macOS 通行密鑰鑰匙圈

| `macos-passkey-keychain` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 按簽署團隊設定應用程式識別碼和鑰匙圈存取群組。 | [0707-configure-macos-webauthn-team.patch](../apps/browser/patches/0707-configure-macos-webauthn-team.patch) · [macos-dmg.py](../scripts/release/macos-dmg.py) | 未登記執行紀錄 |
| Windows | **系統** · Windows 使用自己的系統驗證器。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |
| Android | **系統** · Android 使用系統憑據提供方。 | [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | 未登記執行紀錄 |
| iOS | **系統** · iOS 透過 WebKit 要求系統驗證。 | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |

<a id="item-android-credential-manager"></a>

### Android 網頁通行密鑰與憑據選擇器

| `android-credential-manager` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **系統** · macOS 使用系統驗證與鑰匙圈。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |
| Windows | **系統** · Windows 使用系統 WebAuthn。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |
| Android | **原始碼接入** · 瀏覽器要求使用系統憑據提供方，正式分發依賴套件簽署及提供方登記。 | [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | 未登記執行紀錄 |
| iOS | **系統** · WebKit 要求 iOS 系統驗證。 | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登記執行紀錄 |

<a id="item-offline-file-preview"></a>

### 離線檔案預覽與安全開啟

| `offline-file-preview` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 本機文件在隔離頁面開啟，讀取權限限於發起預覽的分頁和文件。 | [aegis_file_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_file_handler.cc) · [enhancement_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_browsertest.cc) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 本機文件在隔離頁面開啟，讀取權限限於發起預覽的分頁和文件。 | [aegis_file_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_file_handler.cc) · [enhancement_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_browsertest.cc) | 未登記執行紀錄 |
| Android | **原始碼接入** · 從檔案選擇器和下載清單開啟本機文件，PDF 由隔離服務繪製。 | [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0408-offer-external-file-fallback-400.patch](../apps/browser/patches-android/0408-offer-external-file-fallback-400.patch) · [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) | 未登記執行紀錄 |
| iOS | **原始碼接入** · 本機閱讀器使用 WebKit，RTF 等檔案由系統預覽。已在 iPhone 模擬器驗證文件顯示、外部檔案、選擇器與共享檔案處理。 | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) | iOS 模擬器證據 · [offline-file-preview-2026-12-13.zh-CN.md](../docs/audit/offline-file-preview-2026-12-13.zh-CN.md) |

<a id="item-desktop-assistant-workpage"></a>

### 桌面助理工作頁操作與長對話復原

| `desktop-assistant-workpage` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 桌面助理支援工作頁操作和對話復原。仍需用正式安裝包驗證輸入、權限失效和操作去重。 | [workpage-input.ts](../apps/assistant/src/browser/workpage-input.ts) · [pending-continuation.ts](../apps/assistant/src/host/pending-continuation.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 桌面助理支援工作頁操作和對話復原。仍需用正式安裝包驗證輸入、權限失效和操作去重。 | [workpage-input.ts](../apps/assistant/src/browser/workpage-input.ts) · [pending-continuation.ts](../apps/assistant/src/host/pending-continuation.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登記執行紀錄 |
| Android | **不適用** · 此項只涵蓋桌面助理的獨立工作頁。行動端頁面操作見 Agent 頁面操作。 | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) | — |
| iOS | **不適用** · 此項只涵蓋桌面助理的獨立工作頁。行動端頁面操作見 Agent 頁面操作。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | — |

<a id="item-kAegisLegacyTaskPanel"></a>

### 舊版任務側欄

| `kAegisLegacyTaskPanel` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 保留舊版任務側欄的預設入口。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 舊版任務側欄預設關閉。x64 安裝包使用隨附的助手。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | 未登記執行紀錄 |
| Android | **不適用** · 此開關只控制桌面瀏覽器的舊任務側欄。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | — |
| iOS | **不適用** · 此開關只控制桌面瀏覽器的舊任務側欄。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | — |

<a id="item-desktop-page-translation"></a>

### 桌面網頁翻譯入口與原文還原

| `desktop-page-translation` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **原始碼接入** · 一般網頁的右鍵選單只顯示一個翻譯入口，內部頁面不顯示。譯文在原分頁顯示，可還原原文。 | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登記執行紀錄 |
| Windows | **原始碼接入** · 一般網頁的右鍵選單只顯示一個翻譯入口，內部頁面不顯示。譯文在原分頁顯示，可還原原文。 | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登記執行紀錄 |
| Android | **不適用** · Android 從網頁選單進入翻譯，桌面右鍵選單測試不適用。 | [0518-android-page-translation-methods.patch](../apps/browser/patches-android/0518-android-page-translation-methods.patch) · [android-interface.test.mjs](../apps/browser/tests/enhancements/android-interface.test.mjs) | — |
| iOS | **不適用** · iOS 透過 WebKit 和原生選單翻譯網頁，單獨驗證原文還原和預設方式。 | [PageTranslationView.swift](../apps/ios/AegisApp/PageTranslationView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | — |

<a id="item-android-page-translation"></a>

### Android 網頁翻譯偏好與傳送確認

| `android-page-translation` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **不適用** · 桌面端單獨驗證原網頁翻譯。Android 的選單與偏好移轉檢查僅用於行動安裝套件。 | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | — |
| Windows | **不適用** · 桌面端單獨驗證原網頁翻譯。Android 的選單與偏好移轉檢查僅用於行動安裝套件。 | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | — |
| Android | **原始碼接入** · 網頁選單和設定提供本機、AI 和 Google 翻譯。單次選擇會保留預設方式，使用模型服務須經確認。 | [0518-android-page-translation-methods.patch](../apps/browser/patches-android/0518-android-page-translation-methods.patch) · [android-interface.test.mjs](../apps/browser/tests/enhancements/android-interface.test.mjs) | Android 模擬器證據 · [android-page-translation-2026-12-23.zh-CN.md](../docs/audit/android-page-translation-2026-12-23.zh-CN.md) |
| iOS | **不適用** · iOS 透過 WebKit 和原生選單翻譯網頁，單獨驗證原文還原和預設方式。 | [PageTranslationView.swift](../apps/ios/AegisApp/PageTranslationView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | — |

<a id="item-android-link-account-sync"></a>

### Android 帳號同步與本機密碼庫

| `android-link-account-sync` | 四端實作與驗證 | 原始碼 | 驗收依據 |
| --- | --- | --- | --- |
| macOS | **不適用** · 桌面端透過桌面帳號與資料同步項目驗收。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **不適用** · 桌面端透過桌面帳號與資料同步項目驗收。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **原始碼接入** · 首次啟動和頭像入口、帳號切換、跨裝置設定合併與 Android Keystore 密碼庫須在同一正式簽署套件上驗收。 | [0527-android-link-first-run.patch](../apps/browser/patches-android/0527-android-link-first-run.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [0537-android-profile-password-store.patch](../apps/browser/patches-android/0537-android-profile-password-store.patch) · [0538-android-link-shared-settings.patch](../apps/browser/patches-android/0538-android-link-shared-settings.patch) · [0541-android-link-settings-field-handling.patch](../apps/browser/patches-android/0541-android-link-settings-field-handling.patch) · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) | 未登記執行紀錄 |
| iOS | **不適用** · iOS 的帳號資料同步入口獨立驗收。 | [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) | — |

維護方式：修改 JSON 後執行 `node scripts/check-platform-features.mjs --write` 產生三語頁面，再執行 `node scripts/check-platform-features.mjs` 檢查。現有發行合同新增功能時，缺少任意一端的說明會使儲存庫檢查失敗。
