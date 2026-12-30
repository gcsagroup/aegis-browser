> **2026-11-24 · 安全更新源码候选**　桌面 `158.0.8127.89`、Android `158.0.8127.92`。包含官方 Variations 输入校验修复 CVE-2026-134401；未标注已被利用。原 Ver 7.5 (344) 产物仍对应旧内核及原构建提交，不作为本候选验收。新版本编译、三平台签名和实机升级验收尚未完成；下次真实编译前递增产品构建号。

[English](./android.md) | [简体中文](./android.zh-CN.md) | [**繁體中文**](./android.zh-TW.md)

# Android 狀態：No-Go

本文只涵蓋 Android 瀏覽器目標。iOS 和 WebView 外殼不在目前產品範圍內。

## 目前證據邊界

- Android 使用正式 Stable `155.0.8059.39`，桌面使用 `155.0.8059.40`。Android 保留獨立的 `ci-pins/android.json` 與 `patches-android/` 輸入。
- 預留 application ID 為 `com.gcsa.aegis`；預留不證明已經形成有效套件或 Play 身分。
- 2026-10-09 原始碼候選為 Ver 2.2 (144)，versionCode `2002000144`，含276個Chromium補丁與3個V8補丁。完整Chromium重放通過，與已驗證桌面原始碼僅有官方 `chrome/VERSION` 差異；共享Agent修復和桌面手勢的平台限制均保留，不會在Android開啟桌面手勢。APK建置、簽章、套件身分及實機驗收仍待完成。
- 目前沒有綁定身分的 APK 或 AAB。即使存在 `$HOME/Desktop/GCSA-aegis.apk` 之類的歷史檔案，也不能對應到目前原始碼，更不是 RC。
- v2 原始碼會解析全頁 Agent 分頁背後的公開網頁，並把目前頁面工作綁定到該文件。頁面擷取、去識別化、導覽失效和結果仍需實機驗收。
- v2 原始碼將處理程序層級遠端偵錯 latch 置於 Android DevTools HTTP/socket 啟動之前，並涵蓋延遲啟動。無痕 Profile 一旦觸發 latch，本處理程序內待處理和後續啟動都會被拒絕；實機驗證仍未完成。

在完成目前原始碼建置和真機驗收前，Android 維持 **No-Go**。

## 受支援的建置環境

Android 成品驗證需要安全解析圖示與主題 XML。請在建置所用的 Python 虛擬環境中，從儲存庫根目錄執行 `python3 -m pip install -r apps/browser/scripts/grit-test-requirements.txt`。品質檢查環境使用相同的版本清單。

Chromium Android client 不能直接在 macOS 或 Windows 上建置。本專案需要獨立、受支援的 **x86-64 Linux** checkout，並符合：

- 至少 200 GB 可用磁碟空間；
- 足夠完成 Chromium 建置的記憶體；
- 精確固定的 Chromium 基線與補丁輸入；以及
- 不把現有 macOS checkout 重複用作 Android 建置樹。

歷史 ARM64 Linux 和 QEMU 實驗不屬於目前可重現建置門禁。

## 未來建置入口

以下命令會擷取或同步網路內容。只能在獲准的 Linux 環境中執行，並先固定精確原始碼身分。

```bash
export PATH="$HOME/depot_tools:$PATH"

pnpm --filter @gcsa-aegis/browser fetch
bash apps/browser/scripts/enable-android-gclient.sh
pnpm --filter @gcsa-aegis/browser apply-patches
pnpm --filter @gcsa-aegis/browser sync
pnpm --filter @gcsa-aegis/browser build:android
pnpm --filter @gcsa-aegis/browser package:android
```

預期候選路徑如下，但它們**目前不是已驗收輸出**：

- `$CHROMIUM_ROOT/src/out/AegisAndroid/apks/ChromePublic.apk`
- `apps/browser/dist/GCSA-aegis.apk`
- application ID：`com.gcsa.aegis`
- 啟動器名稱：`GCSA-aegis`

進行商店工作前，還必須定義並驗證 AAB 路徑和 Play 簽署身分。

## 驗收條件

1. 在乾淨的x86-64 Linux原始碼目錄，從Android獨立固定基線精確重放276個Chromium補丁與3個V8補丁，核對完整原始碼樹和產品版本。
2. 建置成功，並由清單綁定根儲存庫 commit、Chromium commit、兩套補丁序列身分、GN 參數和 APK/AAB SHA-256。
3. 驗證最終套件名稱、版本、啟動器名稱、圖示、權限、原生程式庫和簽署結構。
4. 在專用實機保留舊版資料，以原套件名稱和簽章安裝升級套件，核對資料相容、正常網頁、`chrome://aegis`與核心保護。首次安裝另用隔離裝置驗證，不透過解除安裝舊版規避升級相容問題。
5. 在實機驗證頁面擷取、文件綁定、去識別化、確認、導覽失效和結果處理。
6. 完成啟動、前後台、當機、儲存、升級和網路驗收，不能留下殘留程序或無法解釋的出站，並驗證延遲 DevTools 啟動不能繞過無痕處理程序 latch。
7. 內部候選通過與 Play 可發布仍是兩道獨立門禁。

## Play Store 邊界

請參閱 [Play Store 準備情況](./play-store.zh-TW.md)。專案目前沒有生產 upload key、Play Console 應用程式、已上傳產物或獲准的 Data Safety 聲明。

## 刻意不做

- iOS 或 WebView 外殼
- 把 CDP 作為 Android 產品功能
- 把本機模型 sidecar 寫成 Android 承諾
- 在現有 macOS checkout 中建置 Android

相關公開文件：[Browser README](../README.zh-TW.md) 和 [fork 架構](./fork-architecture.zh-TW.md)。
