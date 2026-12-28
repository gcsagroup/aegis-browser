# 變更日誌

[English](CHANGELOG.md) | [简体中文](CHANGELOG.zh-CN.md) | **繁體中文**

本文件記錄專案的重要變更。格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，專案計畫採用[語意化版本](https://semver.org/lang/zh-TW/)。

軟體套件、歷史 iOS 開發候選及原始碼預覽各自使用獨立於 App Store 的版本號。

## Aegis 12.0（桌面組建 451） · 2026-12-15

- 網站面板分為隱私保護、本站代理及網站增強。集中管理城市、地區語言（如 `en-US`）、位置、時區、指紋和 User Agent。手機保留底部網址列與操作區。
- 重新整理設定和搜尋入口。AI 助手分開顯示提問、資料、模型與工作，套用範本後可復原。修正小螢幕鍵盤遮擋及部分非中文介面混入中文的問題。
- Android 新增 UserJS 管理、網站授權、自動執行及 AI 指令碼草稿。改善文件預覽與閱讀操作，為 Windows、Android、iOS 加入 BT 與磁力連結下載。
- macOS 建置和封裝統一核對 Developer ID，檢查巢狀元件權限、強化執行階段及簽章時間戳記。
- 本條記錄四個平台的原始碼變更。驗證範圍請見[功能對照](docs/platform-features.zh-TW.md)和[介面複驗](docs/audit/v12-ui-followup-2026-12-15.zh-CN.md)。本次僅提供搭載 Apple 晶片的 Mac 測試版，未經 Apple 公證，不推送自動更新。

## iOS / iPadOS 1.0.2 · 維護更新

- 基於已發布的 1.0.1（組建 20）維護線 `releases/ios/1.0` 準備本版，不納入此後 main 上的其他功能。
- 語言選單改為地區選項。跟隨系統仍排在最前，其後為簡體中文、繁體中文（台灣、香港）、英語（美國、英國），然後是其餘語言。已儲存的語言選擇會保留，並繼續使用系統的日期與數字格式。
- 本版送審資料中的技術支援與隱私權政策網址為 https://www.gcsa.com 。
- 已從 `releases/ios/1.0`（`c012851d`）打包並上傳 Release 1.0.2（組建 18），Apple 處理完成且狀態為 VALID。[打包與上傳](https://github.com/gcsagroup/aegis-browser/actions/runs/43296000198)
- 已將組建 18 提交 App Review。提交時，App Store Connect 記錄為 WAITING_FOR_REVIEW，發佈方式為手動。

## iOS / iPadOS 1.0.1 · TestFlight

- 已基於上游 main（`93ead15`）完成 Beta 組建 13 打包，並依交付回執核驗簽名 IPA 與 dSYM。[TestFlight 上傳紀錄](https://github.com/gcsagroup/aegis-browser/actions/runs/41715274104)。[打包紀錄](https://github.com/gcsagroup/aegis-browser/actions/runs/41714005704)
- 在「設定 → 關於」中新增「開源授權與鳴謝」，隨應用程式提供可離線查看的授權說明。[原始碼變更](https://github.com/gcsagroup/aegis-browser/pull/70)
- 完成三種交付方式驗證：手動 Fastlane 使用 Alpha 組建 8、GitHub Actions 使用 Beta 組建 12、Tag → Draft Release 使用 Release 組建 11；三者均已完成 Apple 處理。
- 本機簽名指令碼自動尋找下載目錄中的 App Store Connect 憑證資料，透過 API 取得應用程式與擴充功能的三份描述檔，並讀取本機密碼檔案解鎖專用簽名鑰匙圈；匯出的簽名檔案採用不含日期的固定名稱。[簽名自動化](https://github.com/gcsagroup/aegis-browser/pull/68)
- 修復 Tag 打包成功後 Draft Release 被略過的問題，新增相依工作略過情境的回歸測試。[工作流程修復](https://github.com/gcsagroup/aegis-browser/pull/67)
- Beta 組建 12 已關聯現有 Aegis Beta 外部測試群組，並提交 Apple Beta 審核，目前等待審核。[TestFlight Beta](https://testflight.apple.com/join/EwUW1VDx)

## iOS / iPadOS 1.0.0 · App Store 上架

- 準備應用程式與擴充功能的識別碼和送審資料。[商店審核準備](docs/releases/ios-app-store-preparation-2026-11-02.zh-CN.md)
- 組建 38 通過 Apple 審核，並作為正式 GitHub Release 發布簽名 IPA、相符的 dSYM、清單與校驗檔案；正式標籤指向線上安裝套件的實際建置原始碼。[正式發行與下載](https://github.com/gcsagroup/aegis-browser/releases/tag/ios/1.0.0-release.38)
- 2026-11-03 確認 iPhone 和 iPad 版已在 App Store 上架，並核實獨立的 TestFlight 外部測試邀請。[App Store](https://apps.apple.com/tw/app/gcsa-aegis/id6827988433) · [TestFlight Beta](https://testflight.apple.com/join/EwUW1VDx)
- 其餘 1.0.0 TestFlight 組建已設為過期，舊 iOS 測試標籤與測試發行已清理，保留線上組建 38 及其正式發行。Apple 已關閉 1.0.0 的新 Beta 審核入口，外部測試改用 1.0.1 Beta 組建 12。

## 2026-10-13 · 桌面 4.0 與 iOS 6.0 原始碼整合

整合閱讀批註、本機中英翻譯與品質提示、網站增強、受控使用者腳本、Markdown 閱讀及 iOS 網頁防護；Google 服務缺少設定時僅在主動使用對應功能後提示。

本次為原始碼提交，並非正式發行。公開原始碼不包含授權尚未明確的 MINIM、PhishLang 權重與配套詞表，本機實驗檔案保留。

[2026-10-13](docs/audit/github-source-integration-2026-10-13.zh-CN.md) · [2026-10-14](docs/audit/windows-actions-2026-10-13.zh-CN.md)

## iOS 5.0 — 2026-10-12

新增釣魚主機與頁面結構檢查、獨立挖礦／指紋資源攔截、系統強化及預設關閉的嚴格指紋限制。規則隨 App 更新；未知行為只提示。

[使用說明](docs/ios-webkit-protection.zh-TW.md) · [驗收紀錄](docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md)

## iOS 4.0 — 2026-10-11

- 搜尋設定支援刪除預設/自訂引擎、刪除目前項目後自動切換、全部刪除後僅網址導覽，以及恢復預設清單；保留舊設定相容性和自訂範本。

新增搜尋與網站設定、加密閱讀批註、PDF 文字層、翻譯確認、有限瀏覽器操作和下載網路規則。

[功能使用說明](docs/ios-portable-features.zh-TW.md) · [四端功能對照](docs/platform-features.zh-TW.md) · [驗收記錄](docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

## iOS 3.2 — 2026-10-09 · 主線整合

iOS Ver 3.2 (69) 主線整合： 精簡介面、私密確認與下載管理已接入 main 的背景復原保護；iPhone 194 項通過、1 項 iPad 專屬檢查略過，iPad 195 項通過。範圍與證據見[整合記錄](docs/audit/ios-main-merge-2026-10-09.zh-CN.md)。本次未發布簽名安裝套件。

## iOS 3.2 — 2026-10-05

私密模式開放資料、書籤、工作區、下載與 AI。歷史、私密工作階段和任務仍不自動儲存；主動持久儲存前會說明並確認。私密 AI 僅在明確傳送後呼叫模型，關閉助手即捨棄未儲存分析。

儲存書籤與下載前顯示完整網址及保留說明。Ver 3.2 (63) 已完成雙機模擬器檢查與實際介面複核，詳見 [私密模式驗證](docs/audit/ios-private-mode-2026-10-05.zh-CN.md)。

## iOS 3.1 — 2026-10-05

iPhone 底部單行網址列、iPad 頂部單行工具列；網頁移除卡片留白，網址列直接開啟廣告過濾，其他功能集中到選單。瀏覽長網頁時收起輔助按鈕，大字體與 VoiceOver 保持展開。開發候選的模擬器驗證見[介面記錄](docs/audit/ios-compact-ui-2026-10-05.zh-CN.md)。

## iOS 3.0 — 2026-10-04

iOS Ver 3.0 開發候選：記錄備份還原、分頁按需載入和記憶體釋放、下載與資料管理、三種模型介面串流回答及鍵盤操作。尚未發佈；詳見 [Ver 3.0 驗證記錄](docs/audit/ios-3-0-2026-10-04.zh-CN.md)。

## ios-v2.2.0-preview.1 · 歷史原始碼預覽 — 2026-10-03

### 新增

- 原生 iPhone/iPad 網頁助手：有界頁面讀取、脫敏預覽、模型目的地確認、來源引用、加密任務復原與結果儲存；支援 OpenAI 相容、Anthropic 及 Gemini 介面。
- HTTP(S) 背景下載、暫停與續傳、鏡像重試、Metalink、SHA-256/SHA-512 校驗及系統檔案匯出。
- EasyList/EasyPrivacy 內建規則、手動更新、元素隱藏及網站例外；書籤連結檢查與工作區匯入匯出。
- 分頁分組與重啟復原、iPad 獨立視窗與視窗復原；移除常駐側邊欄，網頁使用完整視窗。

### 修復與驗證

- 驗收腳本改用固定檔案路徑、本機 HTTP 自測和最佳化模式下仍執行的明確檢查；重新產生的規則位元組不變。

- 修復視窗初始化期間發布共用狀態的 SwiftUI 警告；私密頁面及分組不寫入視窗記錄。
- 保留上游 Swift 覆蓋率及輸入雜湊檢查；版本遞增及專案產生後凍結輸入，獨立工作樹可沿用固定建置目錄。
- 三語介面、隱私清單與模擬器驗證見[歷史預覽說明](docs/releases/ios-2.2.0-preview.1.zh-CN.md)。該預覽沒有可安裝的簽章 IPA，未完成實機、VoiceOver 全流程、TestFlight 及 App Store 驗收；舊預覽 Draft Release 已隨 iOS 發行清理移除。

## [未發布]

### 2026-10-09 源码整合：Quinn 功能与 Chromium 155 主线

- 在同一源码整合中保留桌面鼠标手势，纳入 Quinn develop 的双节点租约、双 relay、本地 SM-00 预检与工作流文档，并纳入其 PR #203 的 Agent 接管、监控订阅、研究来源绑定及 iOS 下载持久化/恢复修复。
- 适配新增研究测试到 Chromium 155；固定租约 SQL 查询并增加非法表名拒绝回归。Mac 候选提升为 Ver 2.2 (144)，276 个补丁和 506 项 overlay 完整重放通过；iOS 下载定向测试在 iPhone/iPad 模拟器各通过 43 项。
- 合入路径统一为 [#32](https://github.com/gcsagroup/aegis-browser/pull/32)；[#33](https://github.com/gcsagroup/aegis-browser/pull/33) 已并入该整合分支。下方 141 记录保留为历史证据；最新范围和验证见[整合记录](docs/audit/main-quinn-integration-2026-10-09.zh-CN.md)。本次不创建正式发行，原型与模拟器结果不代表生产接入或实机验收。

### 2026-10-09 源码更新：桌面鼠标手势与 Chromium 155 适配

- 新增原生右键手势、方向绑定、轨迹提示、识别距离、网站排除及不执行真实动作的练习区；普通网页、设置页和内置 PDF 使用一致的通用动作，PDF 另可绑定翻页、适合宽度和整页。
- 保留右键轻点菜单及左键点击、拖选；Esc、导航、失焦和离开内容区会取消手势。修复跨框架测试的输入时序，以及 Chromium 155 设置项改名后的旧测试取值。
- Mac ARM64 验收版 Ver 2.2 (141)：33 项测试及跨框架额外 5 次复测通过；273 个桌面补丁完整重放，506 项 overlay 核对通过，并完成实际 App 设置保存回读。具体版本和证据范围见[验收记录](docs/audit/mouse-gestures-acceptance-2026-10-09.zh-CN.md)。
- 上游同步改为分别跟踪源码 PR、主线兼容验收和正式发行；鼠标手势纳入持续功能回归。代码位于依赖 [#32](https://github.com/gcsagroup/aegis-browser/pull/32) 的 [#33](https://github.com/gcsagroup/aegis-browser/pull/33) 草稿 PR，记录时 main 尚未升级。Windows/Android 兼容验收、上游 PR 扫描问题及正式签名、公证仍待完成。
- [鼠标手势使用指南](apps/browser/docs/mouse-gestures.zh-CN.md)。本次补充文档不重新编译 App，验收收据仍绑定原构建提交。

### 2026-10-04 iOS 儲存穩定性

- 下載和工作區記錄損壞、過大或識別碼重複時保留原始檔案並顯示錯誤，拒絕覆寫。
- 工作區達到 100 個或寫入大小超限時拒絕本次儲存，保留既有工作區。
- 下載重試儲存失敗時維持原狀態與復原資料；檔案下載完成但記錄儲存失敗時明確提示。
- 新增本機真實 HTTP、寫入故障和 iPhone/iPad 介面迴歸，並補齊三語錯誤提示。本次為開發變更，已發布原始碼預覽版的記錄獨立保留。

### 2026-09-14 原始碼更新：介面整改與瀏覽器更新

- 0109–0113 補齊 GitHub 正式版本檢查、安裝套件下載及大小和 SHA-256 校驗、產品更新共享狀態、準確的模型設定狀態，以及設定和內建頁面的三語整改。下載校驗不取代發行簽名、公證或安裝驗收。
- 2026-09-13 的歷史本機 macOS 驗收為 Ver 1.1 (018)：32 項整改完成，18 項原生測試、116 項介面回歸通過，170 條改動文案及翻譯佔位符檢查通過。Ver 1.1 (018) 是本機測試 App 識別，不是已發布版本或儲存庫套件版本。結果僅適用於該測試 App 及記錄中的驗收範圍，不涵蓋後續原始碼。Windows/Android 實機及真實 Release 安裝尚未驗收；該次原始碼更新未發布二進位檔或 tag。
- 2026-09-14 原始碼提交記錄確認：在歷史 108 補丁樹 `319366182c31108e29e62d2f2199aff29a0b86e8` 上重放 0109–0113 後，得到原始碼樹 `6032269758860056c1371ed5d6f9ed6902c23596`。這是當次重放結果，不代表目前原始碼或發行資格驗收。
- [018 驗收記錄](docs/ui-copy-acceptance.zh-CN.md) · [更新流程](docs/github-browser-updates.zh-CN.md)

### 發行狀態

- 2026-09-10 將開發歷史合入 `main`。0107–0108 補齊冷啟動監控恢復及已核驗的執行、摘要修復。見[驗證記錄](docs/audit/main-consolidation-2026-09-10.md)；本次沒有編譯 App 或發布二進位檔。

- 2026-09-10 歷史基線：Browser Agent v2 包含 108 個頂層 Chromium 補丁和 2 個巢狀 V8 補丁，精確重放到原始碼樹 `319366182c31108e29e62d2f2199aff29a0b86e8`。後續重放結果見上方 2026-09-14 更新；這兩個樹識別均不能單獨代表目前原始碼。
- 補丁 0106 修復 Windows 介面執行緒讀取語言資源造成的崩潰，保留遠端控制安全提示；新成品的跨平台回歸驗收仍待完成。
- 57、65、67、95 和 97 補丁記錄只保留為歷史證據，不能為目前 v2 成品授予資格。
- 專案整體仍為發行 No-Go。原始碼同步不授權 tag、GitHub Release、二進位檔、簽名、公證、Play 上傳或正式環境部署。

### 新增

- 開發版新增 ASCII 走私防護：反釣魚檢測及模型請求前清理隱藏 Unicode，拒絕帶隱藏載體的操作參數，保留合法 emoji。macOS 原生、介面及本地 Qwen 驗證通過；Windows/Android 新成品仍待驗收。
- Browser Agent v2 原生混合 Runtime：模型優先理解/規劃，瀏覽器掌控執行/觀察/驗證，確定性點名網站目標，以及一次有界模型格式修復後的安全 R0 唯讀恢復。
- 桌面和 Android 新手入口、目前頁面綁定、頁面摘要/商品比較/書籤/URL 檢查/官方下載/研究等常用工作，以及獨立的定時自動化工作區。
- Chromium 原生隱私安全控制、網站保護介面、釣魚解釋和有界工作階段活動記錄。
- 本機威脅情報索引、有界釣魚頁面訊號和憑證意圖檢查。
- HTTP(S) 平行下載控制、Metalink 支援，以及帶有界預設值的 BT/Magnet 整合。
- Canvas、OffscreenCanvas、Audio、WebGL 和部分 WebGPU 表面的反指紋措施。
- 僅觀察 MinerGuard 訊號，以及研究性質的 AST、來源流、聯邦模擬和 V8 bytecode shadow 原型。
- 使用者設定的 OpenAI、Claude（Anthropic）和 Gemini 相容模型 API，以及綁定精確文件工作階段的頁內摘要入口。
- 瀏覽器掌控的 Agent：包含有範圍約束的書籤/URL/頁面/下載/監控工具、核准回執、取消、稽核歷史，以及最終購買前的使用者接管。
- 英文、簡體中文和繁體中文公開文件。

### 變更

- 透過 Chromium 列舉介面讀取不可合併的 `Retry-After` 回應標頭，避免啟用斷言的 Windows 瀏覽器在有界同源書籤 URL 檢查期間崩潰。
- 產品收斂為 Chromium fork；歷史 Extension 和 Electron 方向不再屬於交付物。
- 公開狀態文案明確分開原始碼整合、自動化測試、build-tree 產物、執行證據和發行資格。
- 可選遠端摘要服務採用相容格式，不把行為綁定到特定產品名稱。

### 修正

- Chromium 背景抓取日誌與 vpython wheel/proxy 快取現在跟隨 `CHROMIUM_ROOT` 或 `.chromium-root` 選取的 checkout，不再靜默寫入已停用的舊 checkout 路徑。
- 修正正常啟動看不到 Browser Agent 工具列/側欄入口的問題，並為既有 Profile 增加一次性固定遷移。
- 修正 Agent WebUI 未送出側欄就緒通知、導致工具列和設定入口點擊後持續等待且介面不出現的問題；新增不繞過正式等待路徑的迴歸測試。
- 一般 Profile 可在第一次工作中啟用使用者選擇的 provider/model；實驗性 WebMCP 與交易能力繼續預設關閉。
- 把技術性規劃失敗改為一次有界 schema 修復、白名單唯讀恢復和新手可讀的重試提示。
- 把模型提出的分頁/文件能力綁定到瀏覽器即時核准的工作上下文：單分頁唯讀工作不再因模型 ID 輕微漂移而失敗，存在歧義或風險較高的動作仍維持 fail closed。
- 將 Agent 工作持久化移到允許阻塞的專用序列，消除 UI 序列上的 SQLite 當機，同時保留脫敏工作記錄和有界關閉行為。
- 書籤 URL 檢查遇到同源 HTTP 429 後，會把伺服器重試時窗記錄到該來源其餘 URL 並確定性結束，不再逐一等待。

- 加固 Profile 結束、跨序列報告投遞、補丁重播、構建身分、封裝保護和本機簽名檢查。
- 為獨立的主要無痕 Profile 補齊 Aegis 核心、Agent、Actor、設定/選單/工具列/側欄和下載介面；Guest、System 與輔助 OTR Profile 繼續 fail closed。
- 把本機 ad-hoc 簽名移到構建身分 finalize 之前，啟動已驗證 App 時不再修改已綁定位元組。
- Android 封裝現在拒絕符號連結和路徑逸出，並以不覆寫既有產物的原子方式發布輸出。
- 降低部分過濾列表與 Canvas 熱路徑開銷，並修正若干瀏覽器生命週期和 WebUI 問題。

### 安全

- 對所選本機 CDP 路徑套用精確文件授權和遠端來源傳播。
- 增加 fail-closed 摘要脫敏、敏感頁面回退、遠端目標明確確認，以及不回顯、由系統加密的 API 憑證。
- Release 驗證現在檢查密封 schema、目前原始碼與依賴狀態、構建圖和完整產物樹；只明確排除本機 `.DS_Store` 中繼資料。
- MinerGuard 和 V8 bytecode shadow 保持僅觀察；兩者都不能授權腳本阻斷或「通用惡意 JavaScript 防護」聲明。
- 在模型層以下強制執行 Browser Agent scope、文件綁定、Profile 隔離、秘密脫敏、SSRF 控制、精確審批、瀏覽器側結果驗證和 fail-closed 恢復。
- 增加桌面與 Android 處理程序層級遠端 CDP latch：建立主要無痕 Profile 會在延遲啟動或目標所有權檢查之前停止並阻斷桌面 HTTP/pipe 與 Android HTTP/socket 傳輸。桌面只能由一般 Profile 明確重新啟用，Android 在處理程序重新啟動前維持鎖止。
- 預設 NetLog 擷取會遮蔽模型 API key 請求標頭，Actor 私密 journal、診斷與 trace 也會抑制私密資料。明確使用 Chromium 敏感模式的 NetLog 仍沿用其敏感資料語意，必須按可能包含秘密處理。
- 使用不透明且精確依 Profile 隔離的網路/CNAME 分區，以及只存在於記憶體的無痕 Advanced/Torrent 所有權。關閉無痕會取消作用中的 Agent 下載與種子傳輸並撤銷控制，同時保留已寫入的種子位元組，以及已完成下載和獲准書籤寫入的 Chromium 原生持久語意。

### 已知限制

- 正式發行資格仍未完成：缺少受信任構建證明、正式產品 Developer ID 簽名、hardened runtime 公證、stapling，以及正式發行安裝套件的端到端安裝與升級驗收。上方本機 018 測試 App 的安裝及 macOS 檢查不構成正式發行資格。
- Android 與 Windows 目前原始碼建置/裝置資格正在驗證；完成精確身分和執行記錄前不接受任何套件。
- Chromium 出站、遙測、更新、崩潰報告和代表性功能行為稽核仍未完成。
- Phase 2 研究使用 synthetic formal fixture。Phase 3 是獨立的 13 樣本 operator-blinded public pilot，召回率為 `1/3`；兩者都不能泛化為正式環境準確率、誤報率或安全證明。
