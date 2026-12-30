# Aegis browser

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/final/svg/gcsa-aegis-logo-reversed.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/final/svg/gcsa-aegis-logo-color.svg">
    <img src="assets/brand/final/svg/gcsa-aegis-logo-color.svg" alt="Aegis 標誌" width="112">
  </picture>
</p>

[English](README.md) | [简体中文](README.zh-CN.md) | **繁體中文**

[![CI](https://github.com/gcsagroup/aegis-browser/actions/workflows/quality.yml/badge.svg?branch=main&event=push)](https://github.com/gcsagroup/aegis-browser/actions/workflows/quality.yml) [![C++ 單元測試](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml/badge.svg?branch=main&event=push)](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml) [![Codacy Grade](https://app.codacy.com/project/badge/Grade/7b3008e649154ca0a7d5906c514488cc?branch=main)](https://app.codacy.com/gh/gcsagroup/aegis-browser/dashboard?branch=main) [![License: Apache-2.0](assets/badges/license.svg)](LICENSE) [![App Store (HK) 1.0.3](https://img.shields.io/badge/App_Store_HK-1.0.3-007AFF?logo=apple&logoColor=white)](https://apps.apple.com/hk/app/gcsa-aegis/id6827988433)

**一個本機優先的隱私與安全瀏覽器，內建可控的 AI Agent。**

[開始參與](#開始參與) · [平台進度](#平台進度) · [路線圖](docs/roadmap.zh-TW.md) · [文件](docs/README.zh-TW.md)

Aegis Browser 1.0.3 已在 App Store 上架，支援 iPhone 和 iPad。本次維護更新調整了「設定 → 關於」中的網站、技術支援和隱私權政策連結。開放原始碼授權與致謝也可在此離線檢視。[發布說明](https://github.com/gcsagroup/aegis-browser/releases/tag/ios/1.0.3-release.20)

## 桌面帳號與同步

從首次啟動的歡迎視窗或工具列帳號選單登入後，瀏覽器會顯示新分頁。若是點選外部網址啟動瀏覽器，歡迎視窗結束後會繼續開啟該網址。

從工具列帳號選單、盾牌選單、「Aegis Link」或「代理設定」登入時，瀏覽器會在同一個視窗另開登入分頁，保留原來的頁面。再次點選登入會切回既有的登入分頁，保留已填寫的內容。

在兩台裝置登入同一帳號，從右上角帳號選單進入瀏覽器帳號頁，開啟「書籤」。個人資料首次關聯帳號時，已開啟的類別會在背景自動同步。書籤列、其他書籤及行動裝置書籤自動合併，之後會同步新增、移動、重新命名和刪除。升級時，舊版自動建立的帳號資料夾中的收藏會移回書籤列。遇到編輯衝突，或需要舊密語才能移轉資料時，可從瀏覽器帳號頁處理。

工具列帳號選單與帳號設定頁共用登出入口，在目前分頁開啟同一個確認視窗。取消即可回到原頁面，確認後這台裝置會停止同步。

每台裝置可分別選擇八個同步類別，新帳號預設全部開啟。瀏覽紀錄會同步瀏覽器仍保留的造訪紀錄。切換帳號或升級前已標記為本機專用的項目會留在裝置上。

## 核心能力

| 能力 | 用途 | 平台與目前階段 |
| --- | --- | --- |
| 隱私瀏覽 | 在 macOS 上透過連結、Cookie、網路釣魚及部分指紋保護減少追蹤與高風險導覽；原生 App 隔離一般與私密設定檔。 | macOS：原始碼已包含，執行驗收待完成。iOS/iPadOS：支援私密瀏覽，使用獨立工作階段，儲存內容或傳送至模型前需要確認。 |
| 可控 Agent | 顯示計畫，由瀏覽器策略約束操作，並在敏感操作前請求確認。 | macOS：原始碼已包含，執行驗收待完成。iOS/iPadOS：支援確認後的網頁模型請求，以及對已儲存書籤的個別授權整理。 |
| 原生下載 | 使用 Chromium 瀏覽器下載介面及受限的下載路徑。 | macOS：原始碼已包含，執行驗收待完成。 |
| 存取策略 | 透過原生代理元件路由選定流量；必要路徑不可用時按 fail-closed 處理。 | macOS：原始碼已包含，整合與真實網路驗收待完成。 |

## 開始參與

### 桌面帳號與同步

首次啟動時，在歡迎視窗選擇「登入」或「保持未登入狀態」。登入後，點選工具列上的頭像即可查看帳號名稱和電子郵件地址。「管理您的 Aegis Link 帳號」會直接開啟入口網站的帳號總覽，「您在 Aegis Browser 中的帳號」可選擇要同步的項目。選擇「立即同步」後，瀏覽器會開啟首頁，並在背景同步。

將要同步的書籤儲存在書籤列的「Aegis Link · 電子郵件」資料夾。同步的字級包含預設和最小字級。請在另一台裝置登入同一個帳號。如果兩端都有修改，請開啟瀏覽器的帳號頁面，選擇「處理同步問題」，再選擇要保留的副本。舊版加密的資料在移轉時需要輸入一次原始密語。

### 準備開發環境

安裝 Git、[mise](https://mise.jdx.dev/)、ripgrep（`rg`）和 C++20 編譯器（預設 `clang++`）。macOS 可用 `xcode-select --install` 安裝 Command Line Tools，Homebrew 使用者可用 `brew install ripgrep`。信任工具鏈設定前，請先檢視 [`.mise.toml`](.mise.toml)。

```bash
git clone https://github.com/gcsagroup/aegis-browser.git
cd aegis-browser
mise trust .mise.toml
mise install
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm run quality:fast
```

這組命令執行共用 workspace 檢查，不取得 Chromium，也不建置兩端原生 App。

### 從原始碼建置 macOS 瀏覽器

[Browser 指南](apps/browser/README.zh-TW.md)包含主機相依項目、`depot_tools`、獨立 Chromium 原始碼、補丁重放、建置與驗證步驟。

### 為桌面建置設定 Aegis Link

Windows 與 Android 聯測時，將兩端的 `AEGIS_LINK_DEV_PORTAL` 設為相同的區域網路來源，例如 `https://192.168.1.20:5276`。詳見[本機中繼設定](docs/acceptance/android-link-sync.zh-CN.md)。打包時，使用 GN 參數 `aegis_link_environment` 選擇環境，並用 `aegis_link_portal` 指定入口網站。測試版和正式版必須明確指定 HTTPS 網域。Windows 和 macOS 的正式版預設組態會在 GN 產生建置檔案時讀取 `AEGIS_LINK_PRODUCTION_PORTAL`。

### 開啟 iOS 專案

開啟 `apps/ios/Aegis.xcodeproj`；Xcode 和 iPhone/iPad Simulator 設定見 [iOS 指南](apps/ios/README.zh-TW.md)。僅重新產生專案時需要 XcodeGen。

## 平台進度

| 平台 | 階段 | 狀態 |
| --- | --- | --- |
| iOS / iPadOS | 已上架維護 | GeoSite 規則復原與網址列修正已合併至上游 main。[原始碼變更](https://github.com/gcsagroup/aegis-browser/pull/287) · [美國 App Store](https://apps.apple.com/us/app/gcsa-aegis/id6827988433) · [香港 App Store](https://apps.apple.com/hk/app/gcsa-aegis/id6827988433) |
| macOS | 發布驗收 | 三段 Bot 渠道已退役，舊測試包 [0.8.0 ad-hoc.1](https://github.com/gcsagroup/aegis-browser/releases/tag/candidate/macos/0.8.0-ad-hoc.1) 僅保留下載。目前試跑走四段 `macos-stable` 的 `ad-hoc`，不匯入 Developer ID。正式簽署、公證和 Sparkle 發布仍待完成。[穩定更新](docs/development/macos-stable.zh-CN.md) |
| Windows | 同事負責 · 原生驗收暫停 | 同事負責 Windows 原始碼移植和原生驗收。runner 准入及原生建置、測試、瀏覽器和安裝器驗收按既有決定保持暫停。這條線不阻塞 iOS 或 macOS。 |
| Android | 封裝驗證 | 交付流程已將 Chromium 編譯與簽署拆開。Alpha 0.8.0（組建 1）的封裝嘗試[於 2026 年 12 月 1 日失敗](https://github.com/gcsagroup/aegis-browser/actions/runs/46476949318)。12 月 2 日的[重試失敗](https://github.com/gcsagroup/aegis-browser/actions/runs/46828744951)，[隨後一次嘗試遭取消](https://github.com/gcsagroup/aegis-browser/actions/runs/46881472053)。截至 12 月 4 日，上游尚未發布此組建的封裝產物。 [交付流程變更](https://github.com/gcsagroup/aegis-browser/pull/310) |
| Linux | 評估 | 已有原始碼和評估入口。 |

iOS 維護與 macOS 發布資格並行。Windows 保持在負責該軌道的同事手上。Access 順序和完成標準見[路線圖](docs/roadmap.zh-TW.md)。

## 隱私與 AI

網頁摘要使用有界頁面快照，並由瀏覽器再次驗證和脫敏；敏感頁面會退回裝置端啟發式處理。遠端摘要請求可能將經過裁剪和脫敏的頁面內容傳送給使用者選擇的相容模型端點；使用非 loopback 目的地前，需要明確選擇並確認。Browser Agent 的操作受瀏覽器策略約束，敏感操作還需要單獨確認。iOS 網頁助手可在預覽脫敏內容並確認目的地後請求使用者設定的模型；合成模型驗收不代表外部服務品質，模型無法呼叫網頁操作工具。這些控制不構成通用的資料外洩防護邊界，詳見[架構與隱私邊界](docs/architecture.zh-TW.md)。

## 架構

| 目錄 | 職責 |
| --- | --- |
| [`packages/core`](packages/core) | 共用 TypeScript 策略、產生的資源和 Agent 契約。 |
| [`apps/browser`](apps/browser) | Chromium fork、原生服務、建置和桌面封裝。 |
| [`apps/ios`](apps/ios) | 原生 SwiftUI/WKWebView App 與內嵌擴充功能。 |

## 貢獻與文件

### 參與貢獻

Fork [`gcsagroup/aegis-browser`](https://github.com/gcsagroup/aegis-browser)，向上游 `main` 提交範圍聚焦的 PR，附上驗證結果和已知限制。

### 文件導覽

[文件索引](docs/README.zh-TW.md) · [架構](docs/architecture.zh-TW.md) · [研究](docs/research-map.zh-TW.md) · [歷史稽核](docs/audit/README.zh-TW.md) · [變更紀錄](CHANGELOG.zh-TW.md)

### 授權與致謝

GCSA 原創原始碼採用 [Apache-2.0](LICENSE)。第三方元件保留各自授權，見[第三方聲明](THIRD_PARTY_NOTICES.md)。

<details>
<summary>徽章說明</summary>

- **CI：**公開 `main` 分支的品質檢查。
- **C++ 單元測試：**standalone Access 測試、Chromium GoogleTest 接線與補丁檢查。
- **Codacy Grade：**上游 `main` 的靜態分析，不是測試覆蓋率。
- **App Store** 顯示 iOS/iPadOS 公開版本。

CI 和靜態分析徽章反映原始碼檢查結果。

</details>
