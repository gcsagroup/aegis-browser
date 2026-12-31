# 四端功能对照清单

[简体中文](platform-features.zh-CN.md) · [繁體中文](platform-features.zh-TW.md) · [English](platform-features.en.md) · [JSON](platform-features.json)

本清单记录当前工作区的实现范围，不代表正式发行资格。各功能的本轮验证范围分别记录，具体测试与未验收项见对应报告。源码存在、模拟器通过和真机验收分别记录。

源码接入表示有实现或合同依据。部分表示只能覆盖部分流程或交付包存在差异。未移植表示没有对应实现。系统表示依赖系统能力。不适用表示该项专属其他平台或界面。

| 平台 | 源码接入 | 部分 | 未移植 | 系统 | 不适用 | 有运行记录 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| macOS | 74 | 6 | 2 | 1 | 7 | 64 |
| Windows | 71 | 10 | 1 | 3 | 5 | 5 |
| Android | 53 | 20 | 3 | 2 | 12 | 42 |
| iOS | 17 | 41 | 6 | 10 | 16 | 59 |

运行记录包括旧版、模拟器、独立组件和部分流程，可能包含失败结果。此列与实现状态重叠，不能相加或作为通过率。

| # | 功能 | macOS | Windows | Android | iOS |
| ---: | --- | --- | --- | --- | --- |
| 1 | [总开关与设置持久化](#item-kAegisEnabled) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 2 | [跟踪器拦截](#item-kAegisTrackerBlocking) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 3 | [钓鱼警告页](#item-kAegisPhishInterstitial) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 4 | [指纹防护](#item-kAegisFingerprintGuard) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 5 | [挖矿防护](#item-kAegisMinerGuard) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 6 | [字节码检查](#item-kAegisBytecodeShadow) | 源码接入 | 源码接入 | 源码接入 | 未移植 |
| 7 | [过滤列表更新](#item-kAegisFilterListUpdater) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 8 | [链接清理](#item-kAegisLinkSanitize) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 9 | [Cookie清理](#item-kAegisCookieJanitor) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 10 | [CNAME识别](#item-kAegisCnameUncloak) | 源码接入 | 源码接入 | 源码接入 | 未移植 |
| 11 | [跳转跟踪防护](#item-kAegisBounceTracking) | 源码接入 | 源码接入 | 源码接入 | 系统 |
| 12 | [策略执行](#item-kAegisPolicyWorker) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 13 | [隐私AI](#item-kAegisPrivacyAi) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 14 | [AI权限控制](#item-kAegisAiControl) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 15 | [浏览器Agent及隐私资料隔离](#item-kAegisAgent) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 16 | [Agent页面操作](#item-kAegisAgentPageActions) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 17 | [Agent浏览器工具](#item-kAegisAgentBrowserTools) | 源码接入 | 源码接入 | 部分 | 部分 |
| 18 | [WebMCP实验开关保持关闭](#item-kAegisAgentWebMcp) | 源码接入 | 源码接入 | 源码接入 | 不适用 |
| 19 | [Agent工作流](#item-kAegisAgentWorkflows) | 源码接入 | 源码接入 | 部分 | 部分 |
| 20 | [交易实验开关保持关闭](#item-kAegisAgentTransactionPilot) | 源码接入 | 源码接入 | 源码接入 | 不适用 |
| 21 | [网络访问规则和权限](#item-aegis-access) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 22 | [旧资料、隐私模式和重启兼容](#item-profile-compatibility) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 23 | [已有更新入口、摘要校验和失败恢复](#item-release-update) | 源码接入 | 源码接入 | 源码接入 | 系统 |
| 24 | [Mac 手动升级与 Sparkle 更新](#item-macos-sparkle-update) | 源码接入 | 不适用 | 不适用 | 不适用 |
| 25 | [Aegis Link 桌面账号与资料同步](#item-aegis-link-desktop-sync) | 源码接入 | 源码接入 | 部分 | 部分 |
| 26 | [桌面右键手势、配置持久化、练习区与PDF动作](#item-MouseGestures) | 源码接入 | 源码接入 | 不适用 | 不适用 |
| 27 | [搜索、主页与启动](#item-search-home-startup) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 28 | [网页显示与网站权限](#item-site-display-permissions) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 29 | [网站存储管理](#item-site-storage) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 30 | [收藏与历史](#item-bookmarks-history) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 31 | [标签、窗口与工作区](#item-tabs-windows-workspaces) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 32 | [HTTP 下载与完整性校验](#item-http-downloads) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 33 | [Metalink 与镜像](#item-metalink-mirrors) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 34 | [下载网络与容量设置](#item-download-network-limits) | 部分 | 部分 | 部分 | 源码接入 |
| 35 | [BT 与磁力下载](#item-torrent-magnet) | 源码接入 | 部分 | 部分 | 部分 |
| 36 | [阅读资料与批注库](#item-reading-library) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 37 | [阅读翻译与对照](#item-reading-translation) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 38 | [PDF 文字层批注](#item-pdf-text-notes) | 源码接入 | 源码接入 | 部分 | 源码接入 |
| 39 | [前台网页变化检查](#item-foreground-page-watch) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 40 | [第三方扩展安装](#item-third-party-extensions) | 源码接入 | 源码接入 | 未移植 | 未移植 |
| 41 | [跨设备同步](#item-cross-device-sync) | 部分 | 部分 | 部分 | 部分 |
| 42 | [默认浏览器与语言](#item-default-browser-language) | 源码接入 | 源码接入 | 源码接入 | 系统 |
| 43 | [WebKit 系统加固](#item-webkit-system-hardening) | 不适用 | 不适用 | 不适用 | 部分 |
| 44 | [按站点网站增强](#item-kAegisWebsiteEnhancements) | 源码接入 | 源码接入 | 部分 | 部分 |
| 45 | [用户脚本与 AI 草稿](#item-kAegisUserScripts) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 46 | [内置 Markdown 阅读](#item-kAegisMarkdownReader) | 源码接入 | 源码接入 | 部分 | 部分 |
| 47 | [统一设置与旧入口迁移](#item-unified-settings) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 48 | [P01 控制协议和双跳 TLS 传输](#item-p01-two-hop-tls) | 部分 | 部分 | 部分 | 未移植 |
| 49 | [本站代理会话与故障恢复](#item-mac-access-site-proxy-session) | 源码接入 | 部分 | 部分 | 部分 |
| 50 | [账户节点、额度和登出隔离](#item-mac-access-account) | 源码接入 | 部分 | 部分 | 部分 |
| 51 | [本地核心诊断、隐私与分享](#item-mac-access-core-diagnostics) | 源码接入 | 部分 | 部分 | 部分 |
| 52 | [Windows卸载提示本地化](#item-windows-uninstall-localization) | 不适用 | 源码接入 | 不适用 | 不适用 |
| 53 | [整页截图与图片识字](#item-webpage-capture-ocr) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 54 | [DevTools 与 MCP 连接隔离](#item-devtools-mcp-isolation) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 55 | [Windows账户、本地核心与诊断分享](#item-windows-access-desktop) | 不适用 | 源码接入 | 不适用 | 不适用 |
| 56 | [内部代理选项与测试节点](#item-mac-access-options) | 源码接入 | 未移植 | 部分 | 部分 |
| 57 | [桌面地址栏权限与焦点恢复](#item-desktop-omnibox-permission-focus) | 源码接入 | 源码接入 | 不适用 | 不适用 |
| 58 | [站点内容语言与重定向范围](#item-mac-site-content-language) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 59 | [Android 网页信息中的站点内容语言](#item-android-site-content-language) | 不适用 | 不适用 | 源码接入 | 不适用 |
| 60 | [精确主机指纹防护例外](#item-mac-site-fingerprint-exceptions) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 61 | [跨站存储隔离](#item-mac-storage-partition) | 源码接入 | 源码接入 | 源码接入 | 系统 |
| 62 | [网页电池信息保护](#item-mac-web-battery) | 源码接入 | 源码接入 | 源码接入 | 系统 |
| 63 | [Mac 严格站点代理与预连接隔离](#item-mac-strict-site-proxy) | 源码接入 | 部分 | 部分 | 部分 |
| 64 | [桌面盾牌风险和站点防护开关](#item-desktop-shield-site-protection) | 源码接入 | 源码接入 | 部分 | 部分 |
| 65 | [Windows 订阅节点、本站分流与登录入口](#item-windows-subscription-route) | 不适用 | 源码接入 | 不适用 | 不适用 |
| 66 | [桌面原生设置、下载入口与返回行为](#item-desktop-settings-navigation) | 源码接入 | 源码接入 | 不适用 | 不适用 |
| 67 | [桌面内置页地址、图标和产品标识](#item-desktop-internal-address-branding) | 源码接入 | 源码接入 | 不适用 | 不适用 |
| 68 | [本站城市、语言与时区](#item-site-regional-formats) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 69 | [本站共享位置与定位权限](#item-site-location-sharing) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 70 | [离线文档查看（文本、Office、CSV）](#item-offline-document-viewer) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 71 | [打开文件、下载预览、PDF、图片与系统交接](#item-file-open-and-handoff) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 72 | [自定义本站 User Agent](#item-site-user-agent) | 源码接入 | 源码接入 | 源码接入 | 部分 |
| 73 | [受保护媒体与 DRM 授权](#item-protected-media-drm) | 部分 | 部分 | 系统 | 系统 |
| 74 | [网页通行密钥、指纹登录与条件式自动填充](#item-browser-passkeys) | 部分 | 系统 | 部分 | 系统 |
| 75 | [网页应用检查、添加与独立启动](#item-web-app-home-screen) | 源码接入 | 源码接入 | 部分 | 部分 |
| 76 | [定时检查、变化提醒与恢复](#item-scheduled-site-monitors) | 源码接入 | 源码接入 | 部分 | 部分 |
| 77 | [图片识别服务选择与上传确认](#item-ocr-service-choice) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 78 | [外部模型接口格式](#item-model-provider-formats) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 79 | [无痕窗口的服务与数据隔离](#item-private-profile-isolation) | 部分 | 部分 | 部分 | 部分 |
| 80 | [Windows 安装、修复与卸载进度](#item-windows-installer-progress) | 未移植 | 源码接入 | 未移植 | 未移植 |
| 81 | [Windows H.264/AAC 分段 MP4 播放](#item-windows-mp4-playback) | 未移植 | 源码接入 | 未移植 | 未移植 |
| 82 | [系统 H.264 与 AAC 解码](#item-platform-media-decoders) | 源码接入 | 源码接入 | 源码接入 | 系统 |
| 83 | [macOS 通行密钥钥匙串](#item-macos-passkey-keychain) | 源码接入 | 系统 | 系统 | 系统 |
| 84 | [Android 网页通行密钥与凭据选择器](#item-android-credential-manager) | 系统 | 系统 | 源码接入 | 系统 |
| 85 | [离线文件预览和安全打开](#item-offline-file-preview) | 源码接入 | 源码接入 | 源码接入 | 源码接入 |
| 86 | [桌面助手工作页操作与长会话恢复](#item-desktop-assistant-workpage) | 源码接入 | 源码接入 | 不适用 | 不适用 |
| 87 | [旧版任务侧栏](#item-kAegisLegacyTaskPanel) | 源码接入 | 源码接入 | 不适用 | 不适用 |
| 88 | [桌面网页翻译入口与原文恢复](#item-desktop-page-translation) | 源码接入 | 源码接入 | 不适用 | 不适用 |
| 89 | [Android 网页翻译偏好与发送确认](#item-android-page-translation) | 不适用 | 不适用 | 源码接入 | 不适用 |
| 90 | [Android 账号同步与本机密码库](#item-android-link-account-sync) | 不适用 | 不适用 | 源码接入 | 不适用 |

## 四端实现与验证

<a id="item-kAegisEnabled"></a>

### 总开关与设置持久化

| `kAegisEnabled` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| iOS | **部分** · 提供独立保护选项，未增加与 Chromium 同构的总开关。 | [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisTrackerBlocking"></a>

### 跟踪器拦截

| `kAegisTrackerBlocking` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **部分** · 支持 WebKit 网络和元素规则，新增完整主机弹窗规则、例外和常见过滤语法别名。复杂修饰条件仍有差异。 | [ContentFilterCompiler.swift](../apps/ios/BrowserKit/ContentFilterCompiler.swift) · [TrackingProtection.swift](../apps/ios/BrowserKit/TrackingProtection.swift) · [ContentFilterTests.swift](../apps/ios/Tests/AegisTests/ContentFilterTests.swift) | iOS 模拟器证据 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisPhishInterstitial"></a>

### 钓鱼警告页

| `kAegisPhishInterstitial` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **部分** · 签名本地主机快照、PSL 网址判断、有限结构观察与原生阻止页；检查在加载后发生，非实时威胁查询。 | [NavigationPolicy.swift](../apps/ios/BrowserKit/NavigationPolicy.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [RegisteredDomain.swift](../apps/ios/AegisPolicyKit/RegisteredDomain.swift) | iOS 模拟器证据 · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisFingerprintGuard"></a>

### 指纹防护

| `kAegisFingerprintGuard` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 保留严格拦截和资源规则，增加画布、部分 WebGL 和音频读数采样。已验证画布读数、跨次加载的稳定性及严格模式。未覆盖 Worker 和所有引擎接口。 | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [SecurityRules.swift](../apps/ios/BrowserKit/SecurityRules.swift) | iOS 模拟器证据 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisMinerGuard"></a>

### 挖矿防护

| `kAegisMinerGuard` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **部分** · 独立已知挖矿主机资源拦截；Worker/WASM 组合仅提示，不宣称未知挖矿识别。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [SecurityRules.swift](../apps/ios/BrowserKit/SecurityRules.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) | iOS 模拟器证据 · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisBytecodeShadow"></a>

### 字节码检查

| `kAegisBytecodeShadow` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **未移植** · 当前使用 WebKit，没有 V8 字节码检查。Chromium 对应实验默认关闭。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登记运行记录 |

<a id="item-kAegisFilterListUpdater"></a>

### 过滤列表更新

| `kAegisFilterListUpdater` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **部分** · 手动更新及可关闭的前台检查；不承诺后台定时。 | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisLinkSanitize"></a>

### 链接清理

| `kAegisLinkSanitize` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **源码接入** · 可配置的导航追踪参数清理；凭据网址始终阻止。 | [NavigationPolicy.swift](../apps/ios/BrowserKit/NavigationPolicy.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisCookieJanitor"></a>

### Cookie清理

| `kAegisCookieJanitor` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **源码接入** · 设置可开启自动清理，默认关闭。沿用桌面分类，考虑暂停过滤的网站。支持变更观察、页面加载后及前台复查，已验证跟踪项删除与登录项保留。 | [TrackingProtection.swift](../apps/ios/BrowserKit/TrackingProtection.swift) · [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) | iOS 模拟器证据 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisCnameUncloak"></a>

### CNAME识别

| `kAegisCnameUncloak` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **未移植** · 未移植 Chromium 网络层的 CNAME 识别。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登记运行记录 |

<a id="item-kAegisBounceTracking"></a>

### 跳转跟踪防护

| `kAegisBounceTracking` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **系统** · 由 WebKit 自身追踪保护处理；没有独立 Aegis 跳转跟踪模块。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登记运行记录 |

<a id="item-kAegisPolicyWorker"></a>

### 策略执行

| `kAegisPolicyWorker` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **部分** · Swift 策略、能力令牌和来源检查；与 Chromium 执行架构不同。 | [AgentBroker.swift](../apps/ios/AgentKit/AgentBroker.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisPrivacyAi"></a>

### 隐私AI

| `kAegisPrivacyAi` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| iOS | **部分** · 发送前脱敏与预览；未内置设备端推理模型。 | [PIIScanner.swift](../apps/ios/AegisPolicyKit/PIIScanner.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |

<a id="item-kAegisAiControl"></a>

### AI权限控制

| `kAegisAiControl` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **部分** · 读取、发送和操作分别确认，限制窗口、模式和来源。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgent"></a>

### 浏览器Agent及隐私资料隔离

| `kAegisAgent` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **部分** · 网页阅读、比较、任务保存和有限浏览器操作；不覆盖桌面全部工具。 | [PageAssistantView.swift](../apps/ios/AegisApp/PageAssistantView.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentPageActions"></a>

### Agent页面操作

| `kAegisAgentPageActions` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **部分** · 固定向下滚动及导航操作；不自动填表、登录或付款。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentBrowserTools"></a>

### Agent浏览器工具

| `kAegisAgentBrowserTools` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 助手侧栏在本机窗口接收 Escape，其他窗口的按键不触发取消。端到端键盘行为仍需检查。 | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0745-assistant-escape-mac.patch](../apps/browser/patches/0745-assistant-escape-mac.patch) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **部分** · 浏览器工具已恢复窗口列表、新建、激活和关闭操作。最后窗口、未保存内容和隐私会话仍受限制，多窗口需真机验收。 | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0422-android-agent-window-workflows.patch](../apps/browser/patches-android/0422-android-agent-window-workflows.patch) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 标签分组、工作区、用户输入网址、重载及关闭，执行前确认。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentWebMcp"></a>

### WebMCP实验开关保持关闭

| `kAegisAgentWebMcp` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Windows | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **不适用** · 本端未提供该 Chromium 实验接口，不存在可误开的对应开关。 | [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) | — |

<a id="item-kAegisAgentWorkflows"></a>

### Agent工作流

| `kAegisAgentWorkflows` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **部分** · 恢复 AI 窗口工具。执行前复核活动窗口、最后窗口、未保存状态及隐私限制。待真机覆盖。 | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0422-android-agent-window-workflows.patch](../apps/browser/patches-android/0422-android-agent-window-workflows.patch) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 任务中心接入页面比较、购物比较、收藏整理和带预期校验码的下载。仍需外部模型端到端验证。 | [WorkflowTests.swift](../apps/ios/Tests/AgentKitTests/WorkflowTests.swift) · [AgentCenterModel.swift](../apps/ios/AegisApp/AgentCenterModel.swift) · [AgentWorkflows.swift](../apps/ios/AgentKit/AgentWorkflows.swift) · [AgentCenterView.swift](../apps/ios/AegisApp/AgentCenterView.swift) · [AgentBroker.swift](../apps/ios/AgentKit/AgentBroker.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentTransactionPilot"></a>

### 交易实验开关保持关闭

| `kAegisAgentTransactionPilot` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Windows | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 有功能开关，源码默认关闭。此项不计为默认可用的能力。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **不适用** · 本端未提供该 Chromium 实验接口，不存在可误开的对应开关。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | — |

<a id="item-aegis-access"></a>

### 网络访问规则和权限

| `aegis-access` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 安卓通过账户节点为单个网站选择直连或服务节点，也可跟随智能加速规则。 | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) · [0375-integrate-access-a3-manual-and-automatic.patch](../apps/browser/patches-android/0375-integrate-access-a3-manual-and-automatic.patch) · [0376-package-android-access-core.patch](../apps/browser/patches-android/0376-package-android-access-core.patch) | Android 模拟器证据 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| iOS | **部分** · 保留按来源的显示/脚本/相机麦克风设置；另有 AccessKit loopback HTTP/HTTPS 入站、reality_vision 出站合同与 ProxyConfiguration 接线。本轮仅登记模拟器单元/UI 覆盖（见 I1–I9 与 REALITY 正反）；真机与 TestFlight 为 NOT_RUN。不等于桌面 Chromium Access 全路由移植，也不把单测绿升为产品五步 PASS。 | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [AccessInboundTransport.swift](../apps/ios/AccessKit/AccessInboundTransport.swift) · [AccessHTTPRealityPath.swift](../apps/ios/AccessKit/AccessHTTPRealityPath.swift) · [AccessHTTPSRealityPath.swift](../apps/ios/AccessKit/AccessHTTPSRealityPath.swift) · [AccessProxyConfigurationApplicator.swift](../apps/ios/AccessKit/AccessProxyConfigurationApplicator.swift) · [AccessRealityVisionOutboundConfigBuilder.swift](../apps/ios/AccessKit/AccessRealityVisionOutboundConfigBuilder.swift) | iOS 模拟器证据 · [ios-access-simulator-evidence-2026-11-08.md](../docs/audit/ios-access-simulator-evidence-2026-11-08.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-profile-compatibility"></a>

### 旧资料、隐私模式和重启兼容

| `profile-compatibility` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 普通标签恢复、私密隔离、加密资料及旧下载记录兼容；格式独立。 | [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-release-update"></a>

### 已有更新入口、摘要校验和失败恢复

| `release-update` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [0252-add-android-release-updates-candidate-110.patch](../apps/browser/patches-android/0252-add-android-release-updates-candidate-110.patch) · [0311-annotate-android-update-network-249.patch](../apps/browser/patches-android/0311-annotate-android-update-network-249.patch) · [0312-allocate-android-update-storage-250.patch](../apps/browser/patches-android/0312-allocate-android-update-storage-250.patch) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| iOS | **系统** · 安装和更新依赖 iOS 分发资格；无桌面式自更新器。 | [Info.plist](../apps/ios/AegisApp/Info.plist) | 未登记运行记录 |

<a id="item-macos-sparkle-update"></a>

### Mac 手动升级与 Sparkle 更新

| `macos-sparkle-update` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 旧客户端保留手动升级入口，Sparkle 客户端可下载并经用户确认安装。正式签名包的升级回读待验。 | [sparkle_updater.mm](../apps/browser/overlay/chrome/browser/mac/aegis_update/sparkle_updater.mm) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| Windows | **不适用** · Sparkle 是 Mac 专用更新器。各端的更新流程见第 23 项。 | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **不适用** · Sparkle 是 Mac 专用更新器。各端的更新流程见第 23 项。 | [android-delivery.py](../scripts/release/android-delivery.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不适用** · Sparkle 是 Mac 专用更新器。各端的更新流程见第 23 项。 | [Info.plist](../apps/ios/AegisApp/Info.plist) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-aegis-link-desktop-sync"></a>

### Aegis Link 桌面账号与资料同步

| `aegis-link-desktop-sync` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 426 已校验新版同步资源，桌面支持八类资料、旧书签合并和冲突处理。八类互通及异常恢复尚未全部实测。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 桌面账号支持八类资料同步、旧书签合并与冲突处理。已跑本地逻辑测试，未完成当前版本两台设备的真实账号验收。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | 未登记运行记录 |
| Android | **部分** · 从浏览器首次登录 Aegis Link 时，默认开启书签树、历史、阅读清单、普通自动填充地址和浏览器设置的双向加密同步。设置按项同步两端支持的搜索、主页、下载询问、自动填充及隐私防护选项。再次登录保留该账号的选择。可逐项开关，已开启的类别由后台自动同步和重试。自动同步不含带查询参数或片段的历史及阅读链接。可单独开启密码同步，使用端到端加密同步此后确认保存的网站密码。暂不支持桌面应用、扩展和主题。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0425-android-link-bookmarks.patch](../apps/browser/patches-android/0425-android-link-bookmarks.patch) · [0427-android-link-history.patch](../apps/browser/patches-android/0427-android-link-history.patch) · [android-link-bookmarks.test.mjs](../apps/browser/tests/enhancements/android-link-bookmarks.test.mjs) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [0432-android-link-session.patch](../apps/browser/patches-android/0432-android-link-session.patch) · [0433-android-selected-personal-data.patch](../apps/browser/patches-android/0433-android-selected-personal-data.patch) · [0439-android-link-import-receipts.patch](../apps/browser/patches-android/0439-android-link-import-receipts.patch) · [0523-android-link-account-sync.patch](../apps/browser/patches-android/0523-android-link-account-sync.patch) · [0531-android-link-default-sync-and-title.patch](../apps/browser/patches-android/0531-android-link-default-sync-and-title.patch) · [0532-android-link-account-layout.patch](../apps/browser/patches-android/0532-android-link-account-layout.patch) · [0533-android-link-automatic-only.patch](../apps/browser/patches-android/0533-android-link-automatic-only.patch) · [0534-android-link-sync-switches-only.patch](../apps/browser/patches-android/0534-android-link-sync-switches-only.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [android-link-auto.test.mjs](../apps/browser/tests/enhancements/android-link-auto.test.mjs) | Android 模拟器证据 · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 普通模式登录后按选择加密同步收藏、历史和阅读清单。只增加无查询参数和片段的阅读链接，不覆盖已读状态，不传正文。发布归档需配置正式门户，尚缺五类资料。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) · [LinkBookmarkSyncView.swift](../apps/ios/AegisApp/LinkBookmarkSyncView.swift) · [LinkBookmarkSyncTests.swift](../apps/ios/Tests/AegisTests/LinkBookmarkSyncTests.swift) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [ios-delivery.yml](../.github/workflows/ios-delivery.yml) · [cloud-archive.py](../scripts/release/cloud-archive.py) · [release.rb](../fastlane/lib/release.rb) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-MouseGestures"></a>

### 桌面右键手势、配置持久化、练习区与PDF动作

| `MouseGestures` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [gesture_settings.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_settings.cc) · [gesture_recognizer.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_recognizer.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已纳入共享 Chromium 功能合同；本轮未重跑该端原生验收。 | [gesture_settings.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_settings.cc) · [gesture_recognizer.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_recognizer.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | 未登记运行记录 |
| Android | **不适用** · 桌面右键练习和 PDF 鼠标动作不适用于手机触控。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不适用** · 桌面右键练习和 PDF 鼠标动作不适用于手机触控。 | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) | — |

<a id="item-search-home-startup"></a>

### 搜索、主页与启动

| `search-home-startup` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已核对 Chromium 基线入口，详见本次复评。当前成品的端到端行为未单独验证。 | [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 搜索引擎选择、删除与恢复；空列表只打开网址，自定义 HTTPS 模板、主页及普通标签恢复。 | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [ios-search-engines-2026-10-11.zh-CN.md](../docs/audit/ios-search-engines-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-display-permissions"></a>

### 网页显示与网站权限

| `site-display-permissions` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已核对 Chromium 基线入口，详见本次复评。当前成品的端到端行为未单独验证。 | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [chrome_site_settings_delegate.cc](../apps/browser/overlay/chrome/browser/android/site_settings/chrome_site_settings_delegate.cc) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 全局及按来源的缩放、桌面模式、JavaScript、相机/麦克风询问或阻止；无静默授权。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-storage"></a>

### 网站存储管理

| `site-storage` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已核对 Chromium 基线入口，详见本次复评。当前成品的端到端行为未单独验证。 | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [chrome_site_settings_delegate.cc](../apps/browser/overlay/chrome/browser/android/site_settings/chrome_site_settings_delegate.cc) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 按网站清除普通 Cookie、缓存和存储，先关闭所有窗口的普通标签。 | [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-bookmarks-history"></a>

### 收藏与历史

| `bookmarks-history` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [link_history.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_history.cc) · [account_bookmarks.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_bookmarks.js) · [README.md](../apps/browser/README.md) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 功能由 Chromium 产品集成提供，本轮未重跑该端原生验收。 | [link_history.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_history.cc) · [account_bookmarks.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_bookmarks.js) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 收藏管理和历史搜索；私密浏览不记历史，显式保存需确认。 | [BrowserDataStore.swift](../apps/ios/BrowserKit/BrowserDataStore.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-tabs-windows-workspaces"></a>

### 标签、窗口与工作区

| `tabs-windows-workspaces` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 功能由 Chromium 产品集成提供，本轮未重跑该端原生验收。 | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 标签分组、普通窗口恢复、iPad 多窗口；私密标签不跨启动恢复。 | [BrowserWindowStore.swift](../apps/ios/BrowserKit/BrowserWindowStore.swift) · [BrowserKeyboardCommands.swift](../apps/ios/AegisApp/BrowserKeyboardCommands.swift) · [AegisRootView.swift](../apps/ios/AegisApp/AegisRootView.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-http-downloads"></a>

### HTTP 下载与完整性校验

| `http-downloads` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 功能由 Chromium 产品集成提供，本轮未重跑该端原生验收。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **源码接入** · 模拟器从网页下载种子文件并核对实际内容。其他文件和失败重试仍待验证。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | Android 模拟器证据 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 系统后台 HTTP 下载、暂停续传、哈希校验、导出及回收站。 | [DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-metalink-mirrors"></a>

### Metalink 与镜像

| `metalink-mirrors` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 功能由 Chromium 产品集成提供，本轮未重跑该端原生验收。 | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | 未登记运行记录 |
| Android | **源码接入** · 功能由 Chromium 产品集成提供，本轮未重跑该端原生验收。 | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | 未登记运行记录 |
| iOS | **部分** · 导入 Metalink、逐个切换镜像及 SHA 校验；不合并镜像分片。 | [DownloadPlan.swift](../apps/ios/BrowserKit/DownloadPlan.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-download-network-limits"></a>

### 下载网络与容量设置

| `download-network-limits` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **部分** · Chromium 下载设置及调度，选项与 iOS 不一一对应。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [README.md](../apps/browser/README.md) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · Chromium 下载设置及调度，选项与 iOS 不一一对应。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **部分** · 模拟器已核对 BT 容量上限和文件重选。其他下载的网络和容量选项仍不齐全。 | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [README.md](../apps/browser/README.md) · [0440-android-torrent-downloads.patch](../apps/browser/patches-android/0440-android-torrent-downloads.patch) | Android 模拟器证据 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 新任务保存网络策略和容量上限，续传沿用原策略。 | [DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-torrent-magnet"></a>

### BT 与磁力下载

| `torrent-magnet` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 11.1（434）原生组件与下载中心已用本地受控样例验证。未验公网。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [aegis_torrent_service.cc](../apps/browser/overlay/chrome/services/aegis_torrent/aegis_torrent_service.cc) | 本端原生证据 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 已接入下载入口与隔离传输服务。尚无 Windows 原生包，待验证进程隔离、文件访问和实际传输。 | [0749-windows-torrent-transfer.patch](../apps/browser/patches/0749-windows-torrent-transfer.patch) · [0751-windows-torrent-require-appcontainer.patch](../apps/browser/patches/0751-windows-torrent-require-appcontainer.patch) · [aegis_torrent_service.cc](../apps/browser/overlay/chrome/services/aegis_torrent/aegis_torrent_service.cc) · [candidate.py](../apps/browser/scripts/ci/candidate.py) | 未登记运行记录 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| Android | **部分** · 接入种子与磁力的确认、前台传输和文件管理。模拟器验证范围见 11.1 记录，未验真机和进程终止后续传。 | [0440-android-torrent-downloads.patch](../apps/browser/patches-android/0440-android-torrent-downloads.patch) · [0441-android-torrent-engine.patch](../apps/browser/patches-android/0441-android-torrent-engine.patch) · [android_jni.cc](../apps/browser/mobile-torrent/android_jni.cc) · [torrent.cc](../apps/browser/mobile-torrent/torrent.cc) · [0443-android-torrent-localized-status.patch](../apps/browser/patches-android/0443-android-torrent-localized-status.patch) | Android 模拟器证据 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · iPhone 和 iPad 模拟器已验证本地受控种子、磁力和内容校验。前台运行，未验真机及跨进程续传。 | [TorrentDownloadsView.swift](../apps/ios/AegisApp/TorrentDownloadsView.swift) · [TorrentDownloads.swift](../apps/ios/AegisApp/TorrentDownloads.swift) · [TorrentEngine.swift](../apps/ios/AegisApp/TorrentEngine.swift) · [torrent.cc](../apps/browser/mobile-torrent/torrent.cc) | iOS 模拟器证据 · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-reading-library"></a>

### 阅读资料与批注库

| `reading-library` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 阅读工作区支持正文、批注、检索、加密保存和归档。拒绝在无痕资料中持久保存。仍需分端核对成品。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 阅读工作区支持正文、批注、检索、加密保存和归档。拒绝在无痕资料中持久保存。仍需分端核对成品。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登记运行记录 |
| Android | **源码接入** · 阅读工作区支持正文、批注、检索、加密保存和归档。拒绝在无痕资料中持久保存。仍需分端核对成品。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [0283-fix-reading-workspace-restore-151.patch](../apps/browser/patches-android/0283-fix-reading-workspace-restore-151.patch) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 显式采集正文，AES-GCM 本机保存，引文高亮、批注、检索、归档与导出。 | [ReadingLibrary.swift](../apps/ios/BrowserKit/ReadingLibrary.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-reading-translation"></a>

### 阅读翻译与对照

| `reading-translation` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已有网页分段翻译与原文对照，限制原文来源和权限。未验证各端真实模型效果。PDF 走单独路径。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登记运行记录 |
| Windows | **源码接入** · 已有网页分段翻译与原文对照，限制原文来源和权限。未验证各端真实模型效果。PDF 走单独路径。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登记运行记录 |
| Android | **源码接入** · 已有网页分段翻译与原文对照，限制原文来源和权限。未验证各端真实模型效果。PDF 走单独路径。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [0283-fix-reading-workspace-restore-151.patch](../apps/browser/patches-android/0283-fix-reading-workspace-restore-151.patch) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登记运行记录 |
| iOS | **部分** · 网页可预览脱敏内容后翻译。iPad 支持并排，iPhone 采用上下对照。未覆盖桌面本地模型和语言包路径。 | [ReadingTranslation.swift](../apps/ios/AgentKit/ReadingTranslation.swift) · [ReadingLibraryView.swift](../apps/ios/AegisApp/ReadingLibraryView.swift) | iOS 模拟器证据 · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-pdf-text-notes"></a>

### PDF 文字层批注

| `pdf-text-notes` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 启用 Chromium PDF 时可按页提取文字并保存批注。没有文字层的页面不能靠此路径读取。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登记运行记录 |
| Windows | **源码接入** · 启用 Chromium PDF 时可按页提取文字并保存批注。没有文字层的页面不能靠此路径读取。 | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登记运行记录 |
| Android | **部分** · Android 15 及以上可提取指定页文字并交给阅读批注库。需要可读文字层，旧版系统和扫描件不在此路径内。 | [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [0421-android-local-pdf-notes.patch](../apps/browser/patches-android/0421-android-local-pdf-notes.patch) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 可从本机 PDF 预览选择指定页，提取文字并加批注，保存至加密资料库。没有文字层的页面不会自动识别，PDF 不发送给模型。 | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [ReadingLibraryView.swift](../apps/ios/AegisApp/ReadingLibraryView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) · [FilePreviewUITests.swift](../apps/ios/Tests/AegisUITests/FilePreviewUITests.swift) · [ReadingLibrary.swift](../apps/ios/BrowserKit/ReadingLibrary.swift) | iOS 模拟器证据 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-foreground-page-watch"></a>

### 前台网页变化检查

| `foreground-page-watch` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 功能由 Chromium 产品集成提供，本轮未重跑该端原生验收。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 未登记运行记录 |
| Android | **源码接入** · 功能由 Chromium 产品集成提供，本轮未重跑该端原生验收。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 未登记运行记录 |
| iOS | **源码接入** · 前台可检查正文、降价、到货和 HTTP 状态。支持立即复查及故障恢复提醒，遇到未提交的编辑会停止刷新。 | [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) · [ForegroundPageWatch.swift](../apps/ios/BrowserKit/ForegroundPageWatch.swift) · [PortableFeatureTests.swift](../apps/ios/Tests/AegisTests/PortableFeatureTests.swift) | iOS 模拟器证据 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-third-party-extensions"></a>

### 第三方扩展安装

| `third-party-extensions` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [toolbar.html.ts](../apps/browser/overlay/chrome/browser/resources/extensions/toolbar.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已核对 Chromium 基线入口，详见本次复评。当前成品的端到端行为未单独验证。 | [toolbar.html.ts](../apps/browser/overlay/chrome/browser/resources/extensions/toolbar.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **未移植** · Android 包关闭 Chromium 扩展构建开关，UserJS 不提供扩展安装能力。 | [aegis-android.gn](../apps/browser/args/aegis-android.gn) · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) | 未登记运行记录 |
| iOS | **未移植** · 有项目自带的 WebExtension 集成，尚无任意第三方扩展安装入口。 | [WebExtensionIntegrationTests.swift](../apps/ios/Tests/AegisTests/WebExtensionIntegrationTests.swift) · [WebExtensionRuntime.swift](../apps/ios/BrowserKit/WebExtensionRuntime.swift) | 未登记运行记录 |

<a id="item-cross-device-sync"></a>

### 跨设备同步

| `cross-device-sync` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **部分** · 桌面有八类资料。移动端按类选择和追加，未验证全部类别的跨端双向冲突与恢复。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 桌面有八类资料。移动端按类选择和追加，未验证全部类别的跨端双向冲突与恢复。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | 未登记运行记录 |
| Android | **部分** · 从浏览器首次登录 Aegis Link 时，默认开启书签树、历史、阅读清单、普通自动填充地址和浏览器设置的双向加密同步。设置按项同步两端支持的搜索、主页、下载询问、自动填充及隐私防护选项。再次登录保留该账号的选择。可逐项开关，已开启的类别由后台自动同步和重试。自动同步不含带查询参数或片段的历史及阅读链接。可单独开启密码同步，使用端到端加密同步此后确认保存的网站密码。暂不支持桌面应用、扩展和主题。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [README.md](../apps/browser/README.md) · [0425-android-link-bookmarks.patch](../apps/browser/patches-android/0425-android-link-bookmarks.patch) · [0427-android-link-history.patch](../apps/browser/patches-android/0427-android-link-history.patch) · [android-link-bookmarks.test.mjs](../apps/browser/tests/enhancements/android-link-bookmarks.test.mjs) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [0432-android-link-session.patch](../apps/browser/patches-android/0432-android-link-session.patch) · [0433-android-selected-personal-data.patch](../apps/browser/patches-android/0433-android-selected-personal-data.patch) · [0439-android-link-import-receipts.patch](../apps/browser/patches-android/0439-android-link-import-receipts.patch) · [0523-android-link-account-sync.patch](../apps/browser/patches-android/0523-android-link-account-sync.patch) · [0531-android-link-default-sync-and-title.patch](../apps/browser/patches-android/0531-android-link-default-sync-and-title.patch) · [0532-android-link-account-layout.patch](../apps/browser/patches-android/0532-android-link-account-layout.patch) · [0533-android-link-automatic-only.patch](../apps/browser/patches-android/0533-android-link-automatic-only.patch) · [0534-android-link-sync-switches-only.patch](../apps/browser/patches-android/0534-android-link-sync-switches-only.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [android-link-auto.test.mjs](../apps/browser/tests/enhancements/android-link-auto.test.mjs) | Android 模拟器证据 · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 普通模式登录后按选择加密同步收藏、历史和阅读清单。只增加无查询参数和片段的阅读链接，不覆盖已读状态，不传正文。发布归档需配置正式门户，尚缺五类资料。 | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) · [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) · [LinkBookmarkSyncView.swift](../apps/ios/AegisApp/LinkBookmarkSyncView.swift) · [LinkBookmarkSyncTests.swift](../apps/ios/Tests/AegisTests/LinkBookmarkSyncTests.swift) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [ios-delivery.yml](../.github/workflows/ios-delivery.yml) · [cloud-archive.py](../scripts/release/cloud-archive.py) · [release.rb](../fastlane/lib/release.rb) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-default-browser-language"></a>

### 默认浏览器与语言

| `default-browser-language` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [default_browser_notification_observer.cc](../apps/browser/overlay/chrome/browser/default_browser/default_browser_notification_observer.cc) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已核对 Chromium 基线入口，详见本次复评。当前成品的端到端行为未单独验证。 | [default_browser_notification_observer.cc](../apps/browser/overlay/chrome/browser/default_browser/default_browser_notification_observer.cc) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | 未登记运行记录 |
| Android | **源码接入** · 已纳入 Chromium 产品实现。专项测试覆盖范围见 11.0 验收记录。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **系统** · 跳转系统设置；默认浏览器资格、App 语言和硬件权限由 iOS 决定。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-webkit-system-hardening"></a>

### WebKit 系统加固

| `webkit-system-hardening` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **不适用** · 此项限定于 WebKit 应用加固，Chromium 防护另行登记。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **不适用** · 此项限定于 WebKit 应用加固，Chromium 防护另行登记。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **不适用** · 此项限定于 WebKit 应用加固，Chromium 防护另行登记。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **部分** · iOS 26.4 以上可选公开安全限制；旧版保留默认保护。保留系统欺诈警告、HTTPS 策略与 Lockdown；模拟器不能证明 MTE 效果。 | [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模拟器证据 · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisWebsiteEnhancements"></a>

### 按站点网站增强

| `kAegisWebsiteEnhancements` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 426 已核对网站增强相关资源。按站点设置与脚本均保留。真实网站和外部模型覆盖有限。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | 本端原生证据 · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 桌面共用实现已接入。未在当前 Windows 安装包验证此项，旧版语言测试不覆盖本功能。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) | 未登记运行记录 |
| Android | **部分** · 支持菜单、选取复制、子域继承、本站停用和删除规则。未移植桌面调试功能。 | [0417-android-userjs.patch](../apps/browser/patches-android/0417-android-userjs.patch) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android 模拟器证据 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 已接入长按菜单、选择和复制等按站规则。测试覆盖快速入口和脚本暂停。未验证桌面完整调试功能。 | [WebsiteEnhancements.swift](../apps/ios/BrowserKit/WebsiteEnhancements.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) · [UserScriptController.swift](../apps/ios/BrowserKit/UserScriptController.swift) | iOS 模拟器证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisUserScripts"></a>

### 用户脚本与 AI 草稿

| `kAegisUserScripts` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 426 已核对管理开关和离开设置时取消旧请求的新版脚本。试运行和真实模型验收分别记录。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [enhancement_store.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_store.cc) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | 本端原生证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 桌面共用实现已接入。未在当前 Windows 安装包验证此项，旧版语言测试不覆盖本功能。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [enhancement_store.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_store.cc) | 未登记运行记录 |
| Android | **源码接入** · 盾牌与设置可打开脚本管理器。包含 AI 草稿、导入导出、隔离试运行、按站暂停、版本回退与私密会话隔离。 | [0417-android-userjs.patch](../apps/browser/patches-android/0417-android-userjs.patch) · [android-userjs.test.mjs](../apps/browser/tests/enhancements/android-userjs.test.mjs) | Android 模拟器证据 · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 提供 AI 草稿、授权和执行。216 模拟器实际操作了手填草稿、试运行、启用和停用恢复。真实模型生成有早期记录，当前版本未重跑该步骤。 | [WebsiteEnhancementTests.swift](../apps/ios/Tests/AegisTests/WebsiteEnhancementTests.swift) · [UserScriptController.swift](../apps/ios/BrowserKit/UserScriptController.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) · [WebsiteEnhancements.swift](../apps/ios/BrowserKit/WebsiteEnhancements.swift) | iOS 模拟器证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisMarkdownReader"></a>

### 内置 Markdown 阅读

| `kAegisMarkdownReader` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 426 已核对新版阅读脚本，包含右键文档标识复核。实际文档打开与按键路径分别验收。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [markdown.js](../apps/browser/overlay/chrome/browser/resources/aegis/markdown.js) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | 本端原生证据 · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 桌面共用实现已接入。未在当前 Windows 安装包验证此项，旧版语言测试不覆盖本功能。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [markdown.js](../apps/browser/overlay/chrome/browser/resources/aegis/markdown.js) | 未登记运行记录 |
| Android | **部分** · 本地文件有目录、源码、查找、阅读外观和确认后 AI 阅读。外部图片、资料库和网站自动预览仍有差异。 | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android 模拟器证据 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 有专用阅读器和 AI 阅读入口。文件访问、外部资源和用户确认由移动端独立处理，未逐条验收桌面路径。 | [MarkdownReaderView.swift](../apps/ios/AegisApp/MarkdownReaderView.swift) · [MarkdownAssistantView.swift](../apps/ios/AegisApp/MarkdownAssistantView.swift) | iOS 模拟器证据 · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-unified-settings"></a>

### 统一设置与旧入口迁移

| `unified-settings` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已接入分类和旧入口。434 搭配本地助手服务时侧栏可以打开，模型设置停在读取状态。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/aegis_page/aegis_page.ts) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已接入分类设置及旧入口迁移。各端返回行为与版本差异需分别核对，见第 66 项。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/aegis_page/aegis_page.ts) | 未登记运行记录 |
| Android | **源码接入** · 已接入分类设置及旧入口迁移。各端返回行为与版本差异需分别核对，见第 66 项。 | [mobile_settings.ts](../apps/browser/overlay/chrome/browser/resources/aegis/mobile_settings.ts) · [mobile_settings.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/mobile_settings.ts) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · SwiftUI 分类及独立设置入口已在 iPhone 和 iPad 模拟器打开。旧入口迁移仍需验证。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [SettingsFormControls.swift](../apps/ios/AegisApp/SettingsFormControls.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |

<a id="item-p01-two-hop-tls"></a>

### P01 控制协议和双跳 TLS 传输

| `p01-two-hop-tls` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **部分** · 已有控制协议、TLS 和中继组件。浏览器尚未接入实际双跳调度。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [core_tls_unittest.cc](../apps/browser/overlay/chrome/browser/aegis/proxy/core_tls_unittest.cc) · [0740-port-p01-transport.patch](../apps/browser/patches/0740-port-p01-transport.patch) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 已接入协议、TLS 和中继组件的构建目标。未完成浏览器运行时双跳调度与真实链路验收。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [0740-port-p01-transport.patch](../apps/browser/patches/0740-port-p01-transport.patch) | 未登记运行记录 |
| Android | **部分** · 模拟器通过 15 项传输组件测试。浏览器尚未接入双跳调度。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [0426-android-p01-transport.patch](../apps/browser/patches-android/0426-android-p01-transport.patch) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **未移植** · 此平台的构建目标尚未接入 P01 双跳传输。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) | 未登记运行记录 |

<a id="item-mac-access-site-proxy-session"></a>

### 本站代理会话与故障恢复

| `mac-access-site-proxy-session` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入本次源码和功能回归要求；新产物原生与实操验收尚未完成。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_site_proxy_session.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_site_proxy_session.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 内部构建按资格开放固定 HTTPS 绑定，覆盖请求归属、预连接、WebSocket 和故障恢复。缺少 Windows 整包验收。 | [access_paid_site_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_paid_site_win.cc) · [aegis_service_access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_access_account_win.cc) · [0741-windows-strict-site-proxy.patch](../apps/browser/patches/0741-windows-strict-site-proxy.patch) · [0743-fix-strict-proxy-toolbar.patch](../apps/browser/patches/0743-fix-strict-proxy-toolbar.patch) | 未登记运行记录 |
| Android | **部分** · 命中账号代理时阻止预取、预连接走直连，丢弃过期的配置确认。未实现桌面固定 HTTPS 绑定。 | [0375-integrate-access-a3-manual-and-automatic.patch](../apps/browser/patches-android/0375-integrate-access-a3-manual-and-automatic.patch) · [0392-fix-page-info-node-status-and-subscription.patch](../apps/browser/patches-android/0392-fix-page-info-node-status-and-subscription.patch) · [0424-android-protected-route-recovery.patch](../apps/browser/patches-android/0424-android-protected-route-recovery.patch) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 检查页面、会话与数据存储归属。受保护节点未就绪时禁止直接探测。WebKit 方式与桌面固定节点仍有差异。 | [AccessSiteProxySessionStore.swift](../apps/ios/AegisApp/AccessSiteProxySessionStore.swift) · [AccessHostStoreCoordinator.swift](../apps/ios/AegisApp/AccessHostStoreCoordinator.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [AccessSiteProxyToggleModel.swift](../apps/ios/AegisApp/AccessSiteProxyToggleModel.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-access-account"></a>

### 账户节点、额度和登出隔离

| `mac-access-account` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入本次源码和功能回归要求；新产物原生与实操验收尚未完成。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_paid_site_mac.mm](../apps/browser/overlay/chrome/browser/aegis/access/access_paid_site_mac.mm) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 有独立账户快照、额度和节点处理，未验跨账户登出后旧会话隔离。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [aegis_service_access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_access_account_win.cc) | 未登记运行记录 |
| Android | **部分** · 已接入账号、节点目录和流量额度。跨账号登出与异常恢复未完成同等验收。 | [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) · [0373-fix-access-live-portal-directional-quota.patch](../apps/browser/patches-android/0373-fix-access-live-portal-directional-quota.patch) · [0392-fix-page-info-node-status-and-subscription.patch](../apps/browser/patches-android/0392-fix-page-info-node-status-and-subscription.patch) | 未登记运行记录 |
| iOS | **部分** · iOS保留独立WebKit账户或代理入口；不包含Mac的Chromium连接、子进程和原生测试，不能复用其验收。 | [AccessAccountSession.swift](../apps/ios/AegisApp/AccessAccountSession.swift) · [AccessAccountUsageView.swift](../apps/ios/AegisApp/AccessAccountUsageView.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-access-core-diagnostics"></a>

### 本地核心诊断、隐私与分享

| `mac-access-core-diagnostics` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已纳入本次源码和功能回归要求；新产物原生与实操验收尚未完成。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_core_log_share.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_share.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · Windows 有本地日志存储与共享归档代码。隐私字段、确认分享和清理仍需实测。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_core_log_disk_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_disk_win.cc) · [access_core_log_share.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_share.cc) | 未登记运行记录 |
| Android | **部分** · 仅记录普通模式核心事件，按已核验账号显示。支持预览、压缩、确认后分享和清理。需有事件的真实节点验证导出。 | [0376-package-android-access-core.patch](../apps/browser/patches-android/0376-package-android-access-core.patch) · [0379-bound-android-core-probe-io.patch](../apps/browser/patches-android/0379-bound-android-core-probe-io.patch) · [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [0423-android-core-diagnostics.patch](../apps/browser/patches-android/0423-android-core-diagnostics.patch) · [0429-android-diagnostic-session.patch](../apps/browser/patches-android/0429-android-diagnostic-session.patch) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 普通和私密网页数据分开。共享诊断会隐藏访问目标和中继地址，保留时间和事件类型，日志尚未按窗口拆分。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [AccessDiagnosticArchive.swift](../apps/ios/AccessKit/AccessDiagnosticArchive.swift) · [AccessDiagnosticLog.swift](../apps/ios/AccessKit/AccessDiagnosticLog.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-uninstall-localization"></a>

### Windows卸载提示本地化

| `windows-uninstall-localization` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **不适用** · 只适用于 Windows 卸载程序。 | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **源码接入** · 已纳入本次源码和功能回归要求；新产物原生与实操验收尚未完成。 | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| Android | **不适用** · 只适用于 Windows 卸载程序。 | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不适用** · 只适用于 Windows 卸载程序。 | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-webpage-capture-ocr"></a>

### 整页截图与图片识字

| `webpage-capture-ocr` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 源码已包含截图、裁剪和识字；本轮仅完成源码边界测试，本次候选的图像识别、保存分享与用户确认仍待实机验收。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | 未登记运行记录 |
| Windows | **源码接入** · 源码已包含截图、裁剪和识字；本轮仅完成源码边界测试，本次候选的图像识别、保存分享与用户确认仍待实机验收。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | 未登记运行记录 |
| Android | **源码接入** · 源码已包含截图、裁剪和识字；本轮仅完成源码边界测试，本次候选的图像识别、保存分享与用户确认仍待实机验收。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | 未登记运行记录 |
| iOS | **源码接入** · 已在 iPhone、iPad 模拟器验证截图本机识字。未验远程识别和真机分享。 | [WebpageCaptureView.swift](../apps/ios/AegisApp/WebpageCaptureView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) | iOS 模拟器证据 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-devtools-mcp-isolation"></a>

### DevTools 与 MCP 连接隔离

| `devtools-mcp-isolation` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 源码和隔离适配器已接入；本次候选仍须实际验证目标隔离、导航权限重验、网络路由及断开清理，原型测试不代表浏览器验收。 | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 源码和隔离适配器已接入；本次候选仍须实际验证目标隔离、导航权限重验、网络路由及断开清理，原型测试不代表浏览器验收。 | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | 未登记运行记录 |
| Android | **源码接入** · 源码和隔离适配器已接入；本次候选仍须实际验证目标隔离、导航权限重验、网络路由及断开清理，原型测试不代表浏览器验收。 | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | 未登记运行记录 |
| iOS | **部分** · iOS 使用独立 WebKit 和应用适配器；Chromium DevTools 目标过滤不适用，尚无本轮 iOS MCP 真机验收。 | [chrome-devtools-ios.mjs](../prototypes/browser-agent-v2/src/chrome-devtools-ios.mjs) · [MobileDevToolsView.swift](../apps/ios/AegisApp/MobileDevToolsView.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-access-desktop"></a>

### Windows账户、本地核心与诊断分享

| `windows-access-desktop` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **不适用** · 此项检查 Windows 集成。各端等价能力见第 49 至 51 项。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |
| Windows | **源码接入** · 源码已纳入本轮候选；平台原生测试、实际界面与隔离边界尚待本次产物验收。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | 未登记运行记录 |
| Android | **不适用** · 此项检查 Windows 集成。各端等价能力见第 49 至 51 项。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |
| iOS | **不适用** · 此项检查 Windows 集成。各端等价能力见第 49 至 51 项。 | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |

<a id="item-mac-access-options"></a>

### 内部代理选项与测试节点

| `mac-access-options` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 源码已纳入本轮候选；平台原生测试、实际界面与隔离边界尚待本次产物验收。 | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_options_service.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_service.cc) · [access_options_store.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_store.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **未移植** · Windows 非正式构建可按资格打包指定测试通道的资源。Mac 的内部节点编辑、保存和激活流程尚未移植。普通发布包保持关闭。 | [access_options_service.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_service.cc) · [access_options_store.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_store.cc) · [alpha_access.gni](../apps/browser/overlay/chrome/browser/aegis/access/alpha_access.gni) · [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) | 未登记运行记录 |
| Android | **部分** · 普通构建未开放内部节点编辑。现有对话框仅提供只读状态，缺保存与激活流程。 | [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) | 未登记运行记录 |
| iOS | **部分** · 有受资格与私密状态限制的测试节点入口。未验证各类型配置的导入和恢复与桌面一致。 | [AccessTestNodeViews.swift](../apps/ios/AegisApp/AccessTestNodeViews.swift) · [AccessTestNodeEditor.swift](../apps/ios/AegisApp/AccessTestNodeEditor.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-desktop-omnibox-permission-focus"></a>

### 桌面地址栏权限与焦点恢复

| `desktop-omnibox-permission-focus` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 桌面权限提示与焦点修复已纳入补丁和发行门禁；本次产物原生验收尚未完成。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | 未登记运行记录 |
| Windows | **源码接入** · 桌面权限提示与焦点修复已纳入补丁和发行门禁；本次产物原生验收尚未完成。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | 未登记运行记录 |
| Android | **不适用** · 此项限定桌面地址栏焦点和权限弹窗。移动端使用独立控件。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | — |
| iOS | **不适用** · 此项限定桌面地址栏焦点和权限弹窗。移动端使用独立控件。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | — |

<a id="item-mac-site-content-language"></a>

### 站点内容语言与重定向范围

| `mac-site-content-language` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 381 已核对法语主文档和德语子框架的请求，并回读主页面语言。 | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生证据 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · Windows x64 测试包验证过三个站点的语言与时区，重定向和所有 Worker 组合仍待复测。 | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生证据 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| Android | **源码接入** · 425 模拟器用 de-DE 和独立 User Agent 验证文档、专用与共享 Worker、Service Worker、重定向和跨站恢复，共 15 条请求。 | [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) | Android 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 模拟器已验证主文档语言请求头、页面语言、时区及跨站恢复。专用 Worker 与页面子请求仍可能使用设备语言。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-android-site-content-language"></a>

### Android 网页信息中的站点内容语言

| `android-site-content-language` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **不适用** · 此项仅检查 Android 网页信息入口。站点语言与城市设置分别见第 58 和 68 项。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | — |
| Windows | **不适用** · 此项仅检查 Android 网页信息入口。站点语言与城市设置分别见第 58 和 68 项。 | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | — |
| Android | **源码接入** · Android 网页信息可按网站修改地区语言。主文档、Worker 与对照站的请求验证见第 58 项。 | [0362-select-android-site-content-language.patch](../apps/browser/patches-android/0362-select-android-site-content-language.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) | Android 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **不适用** · 此项仅检查 Android 网页信息入口。站点语言与城市设置分别见第 58 和 68 项。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | — |

<a id="item-mac-site-fingerprint-exceptions"></a>

### 精确主机指纹防护例外

| `mac-site-fingerprint-exceptions` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 历史构建实测本站四档选择与重启保留。新版的指纹测试另列，不能据此认定所有工作线程都一致。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) | 本端原生证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 桌面盾牌已接入各站点的指纹保护模式；尚缺 Windows 跨重启及跨站的本机复测。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) | 未登记运行记录 |
| Android | **源码接入** · Android 的「本站设置与权限」已接入跟随全局、本站固定、每次启动随机和本站关闭四档。 | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) | 本端原生证据 · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 盾牌和独立设置页支持跟随全局、本站固定、每次启动随机、本站关闭。选城市联动关闭。iOS 按来源隔离，固定样本不跨普通与隐私会话共享，覆盖范围与桌面内核不同。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS 模拟器证据 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-storage-partition"></a>

### 跨站存储隔离

| `mac-storage-partition` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 发行合同列有本端的实现和回归要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-storage-partition-runtime.mjs](../apps/browser/scripts/verify-storage-partition-runtime.mjs) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 默认阻止第三方 Cookie，保留已设偏好。待原生隔离测试。 | [0737-windows-cookie-default.patch](../apps/browser/patches/0737-windows-cookie-default.patch) | 未登记运行记录 |
| Android | **源码接入** · 默认阻止第三方 Cookie，保留已设偏好。 | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) · [verify-storage-partition-runtime.mjs](../apps/browser/scripts/verify-storage-partition-runtime.mjs) | Android 模拟器证据 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) |
| iOS | **系统** · 由 WebKit 管理分区策略，未完成九步对照测试。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登记运行记录 |

<a id="item-mac-web-battery"></a>

### 网页电池信息保护

| `mac-web-battery` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 发行合同列有本端的实现和回归要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-web-battery-runtime.mjs](../apps/browser/scripts/verify-web-battery-runtime.mjs) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 跟随顶层站点的保护开关，尚未在 Windows 原生验证。 | [0736-windows-web-battery.patch](../apps/browser/patches/0736-windows-web-battery.patch) | 未登记运行记录 |
| Android | **源码接入** · 428 模拟器上默认受保护站点无法读取电池信息，已关闭本站保护的对照站点返回有效值。 | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android 模拟器证据 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **系统** · WebKit 管理网页电池接口，未接入 Blink 保护开关。 | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | 未登记运行记录 |

<a id="item-mac-strict-site-proxy"></a>

### Mac 严格站点代理与预连接隔离

| `mac-strict-site-proxy` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 发行合同列有本端的实现和回归要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [access_strict_site_proxy_mac.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_strict_site_proxy_mac.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 内部构建按资格开放固定 HTTPS 绑定，覆盖请求归属、预连接、WebSocket 和故障恢复。缺少 Windows 整包验收。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0741-windows-strict-site-proxy.patch](../apps/browser/patches/0741-windows-strict-site-proxy.patch) · [0743-fix-strict-proxy-toolbar.patch](../apps/browser/patches/0743-fix-strict-proxy-toolbar.patch) | 未登记运行记录 |
| Android | **部分** · 命中账号代理时阻止预取、预连接走直连，丢弃过期的配置确认。未实现桌面固定 HTTPS 绑定。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0424-android-protected-route-recovery.patch](../apps/browser/patches-android/0424-android-protected-route-recovery.patch) | 未登记运行记录 |
| iOS | **部分** · 检查页面、会话与数据存储归属。受保护节点未就绪时禁止直接探测。WebKit 方式与桌面固定节点仍有差异。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [AccessHostStoreCoordinator.swift](../apps/ios/AegisApp/AccessHostStoreCoordinator.swift) · [AccessSiteProxyToggleModel.swift](../apps/ios/AegisApp/AccessSiteProxyToggleModel.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-desktop-shield-site-protection"></a>

### 桌面盾牌风险和站点防护开关

| `desktop-shield-site-protection` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 发行合同列有本端的实现和回归要求。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 发行合同列有本端的实现和回归要求。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| Android | **部分** · 盾牌提供本站开关、拦截数和保护明细。窄屏缩减重复快捷按钮，保留新手选的操作。未验证完整风险提示。 | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0435-android-compact-adaptive-toolbar.patch](../apps/browser/patches-android/0435-android-compact-adaptive-toolbar.patch) · [0437-android-explicit-toolbar-choice.patch](../apps/browser/patches-android/0437-android-explicit-toolbar-choice.patch) | Android 模拟器证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 模拟器已覆盖快捷入口、保护明细和历史起点关闭标签。未确认风险展示与桌面一致。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS 模拟器证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-subscription-route"></a>

### Windows 订阅节点、本站分流与登录入口

| `windows-subscription-route` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **不适用** · 本项限定 Windows 订阅路由与登录界面。跨端能力见第 21、49、50 项。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **源码接入** · 发行合同列有本端的实现和回归要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [link_subscription.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_subscription.cc) | 未登记运行记录 |
| Android | **不适用** · 本项限定 Windows 订阅路由与登录界面。跨端能力见第 21、49、50 项。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不适用** · 本项限定 Windows 订阅路由与登录界面。跨端能力见第 21、49、50 项。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-desktop-settings-navigation"></a>

### 桌面原生设置、下载入口与返回行为

| `desktop-settings-navigation` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 426 已核对下载增强点击事件及设置路由资源。页面跳转和返回操作见本轮实测。 | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [downloads_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.html.ts) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [settings_main.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.ts) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 发行合同列有本端的实现和回归要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [settings_main.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.ts) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Android | **不适用** · 本项限定桌面内置页和导航。手机使用独立底栏和设置界面。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不适用** · 本项限定桌面内置页和导航。手机使用独立底栏和设置界面。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-desktop-internal-address-branding"></a>

### 桌面内置页地址、图标和产品标识

| `desktop-internal-address-branding` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 发行合同列有本端的实现和回归要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [desktop_icon.gni](../apps/browser/overlay/components/resources/gcsa_aegis/desktop_icon.gni) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 发行合同列有本端的实现和回归要求。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [desktop_icon.gni](../apps/browser/overlay/components/resources/gcsa_aegis/desktop_icon.gni) | 未登记运行记录 |
| Android | **不适用** · 本项限定桌面内置页和导航。手机使用独立底栏和设置界面。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **不适用** · 本项限定桌面内置页和导航。手机使用独立底栏和设置界面。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-site-regional-formats"></a>

### 本站城市、语言与时区

| `site-regional-formats` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 407 至 409 试用版实测洛杉矶为 en-US 和 America/Los_Angeles，重启后仍保留。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · Windows x64 测试包验证过三个站点的语言与时区，重定向和所有 Worker 组合仍待复测。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生证据 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| Android | **源码接入** · 城市联动地区语言和时区。洛杉矶在 425 模拟器上为 en-US 和 America/Los_Angeles，另测了独立语言设置。 | [0415-regional-city-language-tags-405.patch](../apps/browser/patches-android/0415-regional-city-language-tags-405.patch) · [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [0430-android-location-shortcut.patch](../apps/browser/patches-android/0430-android-location-shortcut.patch) | Android 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 模拟器已验证主文档语言请求头、页面语言、时区及跨站恢复。专用 Worker 与页面子请求仍可能使用设备语言。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) | iOS 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-location-sharing"></a>

### 本站共享位置与定位权限

| `site-location-sharing` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 381 有独立于系统坐标的手选点，浏览器按当前文档的定位许可供给坐标。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0712-macos-site-geolocation-pin-permissions.patch](../apps/browser/patches/0712-macos-site-geolocation-pin-permissions.patch) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 接入桌面按站授权和地图点传递。已检查条件分支，未在 Windows 实测。 | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0712-macos-site-geolocation-pin-permissions.patch](../apps/browser/patches/0712-macos-site-geolocation-pin-permissions.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0735-windows-site-location-permissions.patch](../apps/browser/patches/0735-windows-site-location-permissions.patch) | 未登记运行记录 |
| Android | **源码接入** · 425 模拟器验证从盾牌修改、取消、保存和复原坐标。系统和网站均未被自动授权。此前 385 在 Pixel 验证了拒绝，当前版本仍需真机。 | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0430-android-location-shortcut.patch](../apps/browser/patches-android/0430-android-location-shortcut.patch) | 本端原生证据 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 26.5 模拟器中，系统拒绝时，已选城市的网页收到错误码 1。旧视图终止已验证；按网站的 WebKit 原生拒绝回调需要 iOS 27。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模拟器证据 · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-offline-document-viewer"></a>

### 离线文档查看（文本、Office、CSV）

| `offline-document-viewer` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 426 的离线阅读资源已与仓库核对。格式覆盖按实际渲染结果统计。 | [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [file_preview.cc](../apps/browser/overlay/chrome/browser/aegis/file_preview.cc) · [0739-file-viewer-language.patch](../apps/browser/patches/0739-file-viewer-language.patch) | 本端原生证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 共享查看器在 Windows 的 Edge 158 通过 8 项断言。没有当前 Windows Aegis 安装包的阅读结果。 | [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) · [file_preview.cc](../apps/browser/overlay/chrome/browser/aegis/file_preview.cc) · [0739-file-viewer-language.patch](../apps/browser/patches/0739-file-viewer-language.patch) | 独立组件记录，未验整包 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) |
| Android | **源码接入** · 共享阅读器提供简中、繁中和英文控件，保持文件名和正文原样。已实测 Word 和 Excel。 | [file-viewer.test.mjs](../apps/browser/tests/enhancements/file-viewer.test.mjs) · [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0405-offline-file-viewer-assets.patch](../apps/browser/patches-android/0405-offline-file-viewer-assets.patch) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) · [0420-file-viewer-language.patch](../apps/browser/patches-android/0420-file-viewer-language.patch) | Android 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 共享阅读器提供简中、繁中和英文控件，保持文件名和正文原样。已实测 Word 和 Excel。 | [file-viewer.test.mjs](../apps/browser/tests/enhancements/file-viewer.test.mjs) · [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewTests.swift](../apps/ios/Tests/AegisTests/FilePreviewTests.swift) · [viewer.js](../apps/browser/overlay/chrome/browser/resources/aegis/file_viewer/viewer.js) | iOS 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-file-open-and-handoff"></a>

### 打开文件、下载预览、PDF、图片与系统交接

| `file-open-and-handoff` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 历史构建验证文件选择、下载、拖放和外部应用提示。本轮文档测试的具体格式另列，系统交接尚未全量复测。 | [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) | 本端原生证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · Windows 独立程序文件分流通过 17 例。没有整包 Ctrl+O、拖放与下载列表打开的验收。 | [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) | 独立组件记录，未验整包 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) |
| Android | **源码接入** · 系统选取、内容授权、PDF 翻页及交给其他应用各有独立路径。 | [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0408-offer-external-file-fallback-400.patch](../apps/browser/patches-android/0408-offer-external-file-fallback-400.patch) · [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) | Android 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 已验系统文件选择器、外部文本、下载的 Word、分享领取与过期。PDF 和图片使用系统预览。 | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) · [FilePreviewUITests.swift](../apps/ios/Tests/AegisUITests/FilePreviewUITests.swift) | iOS 模拟器证据 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-user-agent"></a>

### 自定义本站 User Agent

| `site-user-agent` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 按主机保存和恢复标识。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 共享桌面导航和渲染层。 | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | 未登记运行记录 |
| Android | **源码接入** · 425 模拟器用 de-DE 和独立 User Agent 验证文档、专用与共享 Worker、Service Worker、重定向和跨站恢复，共 15 条请求。 | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android 模拟器证据 · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 按来源设置，已验主文档请求、网页脚本及跨站重定向恢复。未覆盖 Worker 和所有子请求。 | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模拟器证据 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-protected-media-drm"></a>

### 受保护媒体与 DRM 授权

| `protected-media-drm` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **部分** · 未确认 Widevine 分发授权和受保护内容播放。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |
| Windows | **部分** · 未确认 Widevine 分发授权和受保护内容播放。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |
| Android | **系统** · 需用支持的真机验证 MediaDrm 许可证和播放。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |
| iOS | **系统** · 使用 Apple 平台媒体路径，未验受保护服务。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |

<a id="item-browser-passkeys"></a>

### 网页通行密钥、指纹登录与条件式自动填充

| `browser-passkeys` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **部分** · 已配置团队标识，需正式签名后做注册及验签。 | [0707-configure-macos-webauthn-team.patch](../apps/browser/patches/0707-configure-macos-webauthn-team.patch) | 未登记运行记录 |
| Windows | **系统** · 调用 Windows WebAuthn 路径。未在本轮 Windows 包验证注册、自动填充和验签。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |
| Android | **部分** · Pixel 9 Pro Fold 的历史记录显示条件式请求已发出，注册及服务端验签尚未通过。不能据此认定自动填充可用。 | [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | 本端原生证据 · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) |
| iOS | **系统** · 依赖 WebKit 和凭据提供方，待真机验签。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |

<a id="item-web-app-home-screen"></a>

### 网页应用检查、添加与独立启动

| `web-app-home-screen` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 桌面 Chromium 提供网页应用功能，未重测安装。 | [devtools-mcp.mjs](../prototypes/browser-agent-v2/src/devtools-mcp.mjs) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 桌面 Chromium 提供网页应用功能，未重测安装。 | [devtools-mcp.mjs](../prototypes/browser-agent-v2/src/devtools-mcp.mjs) | 未登记运行记录 |
| Android | **部分** · 历史模拟器验证主屏幕入口，未生成独立 WebAPK。 | [android-web-app-mcp.mjs](../prototypes/browser-agent-v2/src/android-web-app-mcp.mjs) | 未登记运行记录 |
| iOS | **部分** · 支持在 Aegis 内确认添加、管理及单独启动网页应用。系统主屏幕安装与独立进程未验证。 | [MobileDevToolsView.swift](../apps/ios/AegisApp/MobileDevToolsView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) · [WebApplicationsView.swift](../apps/ios/AegisApp/WebApplicationsView.swift) · [BrowserWindowStore.swift](../apps/ios/BrowserKit/BrowserWindowStore.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-scheduled-site-monitors"></a>

### 定时检查、变化提醒与恢复

| `scheduled-site-monitors` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 已接入价格、库存、正文及网址检查。通知仍需分端验证。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 已接入价格、库存、正文及网址检查。通知仍需分端验证。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | 未登记运行记录 |
| Android | **部分** · 已有监控状态及恢复代码，未验当前安装包的定时、通知和恢复。 | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [0105-fix-agent-android-broker-and-scheduled-state.patch](../apps/browser/patches-android/0105-fix-agent-android-broker-and-scheduled-state.patch) · [0107-fix-agent-restore-enabled-monitors-at-startup.patch](../apps/browser/patches-android/0107-fix-agent-restore-enabled-monitors-at-startup.patch) | 未登记运行记录 |
| iOS | **部分** · 普通窗口可为多个标签保存独立任务，支持暂停、继续、删除和选择开启通知。前台运行，切至私密或后台暂停，重启后手动恢复。通知投递和后台定时未验收。 | [ForegroundPageWatch.swift](../apps/ios/BrowserKit/ForegroundPageWatch.swift) · [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) · [PortableFeatureTests.swift](../apps/ios/Tests/AegisTests/PortableFeatureTests.swift) · [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | iOS 模拟器证据 · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-ocr-service-choice"></a>

### 图片识别服务选择与上传确认

| `ocr-service-choice` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 支持本机识别与经用户确认的服务器识别，需单独配置服务地址。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [aegis_capture_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_capture_handler.cc) | 本端原生证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 支持本机识别与经用户确认的服务器识别，需单独配置服务地址。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [aegis_capture_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_capture_handler.cc) | 未登记运行记录 |
| Android | **源码接入** · 可选本机、自定义服务和预置服务。 | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [0341-image-ocr-settings-322.patch](../apps/browser/patches-android/0341-image-ocr-settings-322.patch) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 实测切换识别模式、校验服务地址和重启后保留设置。未向远程服务发送文件。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [WebpageCaptureView.swift](../apps/ios/AegisApp/WebpageCaptureView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | iOS 模拟器证据 · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-model-provider-formats"></a>

### 外部模型接口格式

| `model-provider-formats` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 支持 OpenAI 兼容、Anthropic 和 Gemini 三种接口。尚未逐一连接真实服务。 | [model_provider_policy.h](../apps/browser/overlay/chrome/browser/aegis/model_provider_policy.h) · [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **源码接入** · 支持 OpenAI 兼容、Anthropic 和 Gemini 三种接口。尚未逐一连接真实服务。 | [model_provider_policy.h](../apps/browser/overlay/chrome/browser/aegis/model_provider_policy.h) · [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) | 未登记运行记录 |
| Android | **源码接入** · 支持 OpenAI 兼容、Anthropic 和 Gemini 三种接口。尚未逐一连接真实服务。 | [0055-feat-aegis-support-compatible-model-APIs.patch](../apps/browser/patches-android/0055-feat-aegis-support-compatible-model-APIs.patch) | Android 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **源码接入** · 支持 OpenAI 兼容、Anthropic 和 Gemini 三种接口。尚未逐一连接真实服务。 | [ModelClient.swift](../apps/ios/AgentKit/ModelClient.swift) · [ModelStreamDecoder.swift](../apps/ios/AgentKit/ModelStreamDecoder.swift) | iOS 模拟器证据 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-private-profile-isolation"></a>

### 无痕窗口的服务与数据隔离

| `private-profile-isolation` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **部分** · 常规与无痕配置各自创建服务。仍需复验无痕入口、凭据、脚本和关闭后清理。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) | 独立组件记录，未验整包 · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **部分** · 常规与无痕配置各自创建服务。仍需复验无痕入口、凭据、脚本和关闭后清理。 | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) | 未登记运行记录 |
| Android | **部分** · 412 模拟器中普通脚本未注入无痕标签。该项仅覆盖脚本，凭据、服务及关闭后清理须另验。 | [0079-feat-aegis-isolate-primary-incognito-profiles.patch](../apps/browser/patches-android/0079-feat-aegis-isolate-primary-incognito-profiles.patch) | Android 模拟器证据 · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **部分** · 普通和私密网页数据分开。共享诊断会隐藏访问目标和中继地址，保留时间和事件类型，日志尚未按窗口拆分。 | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [AccessDiagnosticLog.swift](../apps/ios/AccessKit/AccessDiagnosticLog.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS 模拟器证据 · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-installer-progress"></a>

### Windows 安装、修复与卸载进度

| `windows-installer-progress` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **未移植** · 此项合同限定于 Windows，本端没有登记同一实现。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| Windows | **源码接入** · 安装器提供进度反馈和同版本修复，安装包按摘要核验订阅核心及许可证。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_install_progress.h](../apps/browser/overlay/chrome/installer/aegis_install_progress.h) · [aegis_launch_policy.h](../apps/browser/overlay/chrome/installer/setup/aegis_launch_policy.h) · [windows-link-installer_test.py](../apps/browser/scripts/windows-link-installer_test.py) · [windows-installer.zh-CN.md](../docs/windows-installer.zh-CN.md) | 未登记运行记录 |
| Android | **未移植** · 此项合同限定于 Windows，本端没有登记同一实现。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| iOS | **未移植** · 此项合同限定于 Windows，本端没有登记同一实现。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |

<a id="item-windows-mp4-playback"></a>

### Windows H.264/AAC 分段 MP4 播放

| `windows-mp4-playback` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **未移植** · 此项合同限定于 Windows，本端没有登记同一实现。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| Windows | **源码接入** · Windows 构建启用 H.264/AAC，回归入口检查 MediaSource 播放至结尾和音视频解码。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis-windows.gn](../apps/browser/args/aegis-windows.gn) · [windows-mp4.mjs](../apps/browser/tests/media/windows-mp4.mjs) | 未登记运行记录 |
| Android | **未移植** · 此项合同限定于 Windows，本端没有登记同一实现。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| iOS | **未移植** · 此项合同限定于 Windows，本端没有登记同一实现。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |

<a id="item-platform-media-decoders"></a>

### 系统 H.264 与 AAC 解码

| `platform-media-decoders` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 使用 VideoToolbox 和 AudioToolbox。 | [aegis-release.gn](../apps/browser/args/aegis-release.gn) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) · [0709-macos-native-media-decoders.patch](../apps/browser/patches/0709-macos-native-media-decoders.patch) | 未登记运行记录 |
| Windows | **源码接入** · 使用系统媒体组件。 | [aegis-windows.gn](../apps/browser/args/aegis-windows.gn) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) · [0710-use-windows-system-media-codecs.patch](../apps/browser/patches/0710-use-windows-system-media-codecs.patch) | 未登记运行记录 |
| Android | **源码接入** · 使用设备 MediaCodec，支持范围取决于设备。 | [aegis-android.gn](../apps/browser/args/aegis-android.gn) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) | 未登记运行记录 |
| iOS | **系统** · 播放由 WebKit 和系统媒体框架提供。 | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |

<a id="item-macos-passkey-keychain"></a>

### macOS 通行密钥钥匙串

| `macos-passkey-keychain` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 按签名团队配置应用标识和钥匙串访问组。 | [0707-configure-macos-webauthn-team.patch](../apps/browser/patches/0707-configure-macos-webauthn-team.patch) · [macos-dmg.py](../scripts/release/macos-dmg.py) | 未登记运行记录 |
| Windows | **系统** · Windows 使用自己的系统认证器。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |
| Android | **系统** · Android 使用系统凭据提供方。 | [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | 未登记运行记录 |
| iOS | **系统** · iOS 通过 WebKit 请求系统认证。 | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |

<a id="item-android-credential-manager"></a>

### Android 网页通行密钥与凭据选择器

| `android-credential-manager` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **系统** · macOS 使用系统认证与钥匙串。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |
| Windows | **系统** · Windows 使用系统 WebAuthn。 | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |
| Android | **源码接入** · 浏览器请求使用系统凭据提供方，正式分发依赖包签名及提供方登记。 | [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | 未登记运行记录 |
| iOS | **系统** · WebKit 请求 iOS 系统认证。 | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | 未登记运行记录 |

<a id="item-offline-file-preview"></a>

### 离线文件预览和安全打开

| `offline-file-preview` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 本地文档在隔离页面打开，读取权限限定到发起预览的标签页和文档。 | [aegis_file_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_file_handler.cc) · [enhancement_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_browsertest.cc) | 未登记运行记录 |
| Windows | **源码接入** · 本地文档在隔离页面打开，读取权限限定到发起预览的标签页和文档。 | [aegis_file_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_file_handler.cc) · [enhancement_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_browsertest.cc) | 未登记运行记录 |
| Android | **源码接入** · 从文件选择器和下载列表打开本地文档，PDF 由隔离服务渲染。 | [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0408-offer-external-file-fallback-400.patch](../apps/browser/patches-android/0408-offer-external-file-fallback-400.patch) · [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) | 未登记运行记录 |
| iOS | **源码接入** · 本地阅读器使用 WebKit，RTF 等文件由系统预览。已在 iPhone 模拟器验证文档显示、外部文件、选择器和共享文件处理。 | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) | iOS 模拟器证据 · [offline-file-preview-2026-12-13.zh-CN.md](../docs/audit/offline-file-preview-2026-12-13.zh-CN.md) |

<a id="item-desktop-assistant-workpage"></a>

### 桌面助手工作页操作与长会话恢复

| `desktop-assistant-workpage` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 桌面助手支持工作页操作和会话恢复。仍需用正式安装包验证输入、权限失效和操作去重。 | [workpage-input.ts](../apps/assistant/src/browser/workpage-input.ts) · [pending-continuation.ts](../apps/assistant/src/host/pending-continuation.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| Windows | **源码接入** · 桌面助手支持工作页操作和会话恢复。仍需用正式安装包验证输入、权限失效和操作去重。 | [workpage-input.ts](../apps/assistant/src/browser/workpage-input.ts) · [pending-continuation.ts](../apps/assistant/src/host/pending-continuation.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | 未登记运行记录 |
| Android | **不适用** · 此项只覆盖桌面助手的独立工作页。移动端页面操作见 Agent 页面操作。 | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) | — |
| iOS | **不适用** · 此项只覆盖桌面助手的独立工作页。移动端页面操作见 Agent 页面操作。 | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | — |

<a id="item-kAegisLegacyTaskPanel"></a>

### 旧版任务侧栏

| `kAegisLegacyTaskPanel` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 保留旧版任务侧栏的默认入口。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | 未登记运行记录 |
| Windows | **源码接入** · 旧版任务侧栏默认关闭。x64 安装包使用随附的助手。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | 未登记运行记录 |
| Android | **不适用** · 此开关只控制桌面浏览器的旧任务侧栏。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | — |
| iOS | **不适用** · 此开关只控制桌面浏览器的旧任务侧栏。 | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | — |

<a id="item-desktop-page-translation"></a>

### 桌面网页翻译入口与原文恢复

| `desktop-page-translation` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **源码接入** · 普通网页的右键菜单只显示一个翻译入口，内部页面不显示。译文在原标签页显示，可还原原文。 | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登记运行记录 |
| Windows | **源码接入** · 普通网页的右键菜单只显示一个翻译入口，内部页面不显示。译文在原标签页显示，可还原原文。 | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | 未登记运行记录 |
| Android | **不适用** · Android 从网页菜单进入翻译，桌面右键菜单测试不适用。 | [0518-android-page-translation-methods.patch](../apps/browser/patches-android/0518-android-page-translation-methods.patch) · [android-interface.test.mjs](../apps/browser/tests/enhancements/android-interface.test.mjs) | — |
| iOS | **不适用** · iOS 通过 WebKit 和原生菜单翻译网页，单独验证原文恢复和默认方式。 | [PageTranslationView.swift](../apps/ios/AegisApp/PageTranslationView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | — |

<a id="item-android-page-translation"></a>

### Android 网页翻译偏好与发送确认

| `android-page-translation` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **不适用** · 桌面端单独验证原网页翻译。Android 的菜单与偏好迁移检查仅用于移动安装包。 | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | — |
| Windows | **不适用** · 桌面端单独验证原网页翻译。Android 的菜单与偏好迁移检查仅用于移动安装包。 | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | — |
| Android | **源码接入** · 网页菜单和设置提供本机、AI 和 Google 翻译。单次选择保留默认方式，模型服务须经确认。 | [0518-android-page-translation-methods.patch](../apps/browser/patches-android/0518-android-page-translation-methods.patch) · [android-interface.test.mjs](../apps/browser/tests/enhancements/android-interface.test.mjs) | Android 模拟器证据 · [android-page-translation-2026-12-23.zh-CN.md](../docs/audit/android-page-translation-2026-12-23.zh-CN.md) |
| iOS | **不适用** · iOS 通过 WebKit 和原生菜单翻译网页，单独验证原文恢复和默认方式。 | [PageTranslationView.swift](../apps/ios/AegisApp/PageTranslationView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | — |

<a id="item-android-link-account-sync"></a>

### Android 账号同步与本机密码库

| `android-link-account-sync` | 四端实现与验证 | 源码 | 验收依据 |
| --- | --- | --- | --- |
| macOS | **不适用** · 桌面端通过桌面账号与资料同步项验收。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **不适用** · 桌面端通过桌面账号与资料同步项验收。 | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **源码接入** · 首启和头像入口、账号切换、跨端设置合并与 Android Keystore 密码库须在同一正式签名包上验收。 | [0527-android-link-first-run.patch](../apps/browser/patches-android/0527-android-link-first-run.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [0537-android-profile-password-store.patch](../apps/browser/patches-android/0537-android-profile-password-store.patch) · [0538-android-link-shared-settings.patch](../apps/browser/patches-android/0538-android-link-shared-settings.patch) · [0541-android-link-settings-field-handling.patch](../apps/browser/patches-android/0541-android-link-settings-field-handling.patch) · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) | 未登记运行记录 |
| iOS | **不适用** · iOS 的账号资料同步入口独立验收。 | [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) | — |

维护方式：修改 JSON 后运行 `node scripts/check-platform-features.mjs --write` 生成三语页面，再运行 `node scripts/check-platform-features.mjs` 检查。现有发布合同新增功能时，缺少任意一端的说明会使仓库检查失败。
