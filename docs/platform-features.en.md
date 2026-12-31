# Feature comparison across four platforms

[简体中文](platform-features.zh-CN.md) · [繁體中文](platform-features.zh-TW.md) · [English](platform-features.en.md) · [JSON](platform-features.json)

This catalog describes the current working tree and does not establish release eligibility. Validation scope is recorded per feature; consult its linked report for exact tests and unverified items. Source integration, Simulator results and physical-device acceptance are recorded separately.

Source indicates code or contract coverage. Partial indicates a subset or a build discrepancy. Not ported indicates a missing implementation. System means platform-managed. N/A identifies an item specific to another platform or interface.

| Platform | Source | Partial | Not ported | System | N/A | Runtime records |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| macOS | 74 | 6 | 2 | 1 | 7 | 64 |
| Windows | 71 | 10 | 1 | 3 | 5 | 5 |
| Android | 53 | 20 | 3 | 2 | 12 | 42 |
| iOS | 17 | 41 | 6 | 10 | 16 | 59 |

Runtime records may cover older builds, simulators, isolated components, individual steps or failures. They overlap with implementation counts and do not measure a pass rate.

| # | Feature | macOS | Windows | Android | iOS |
| ---: | --- | --- | --- | --- | --- |
| 1 | [Master control and persistence](#item-kAegisEnabled) | Source | Source | Source | Partial |
| 2 | [Tracker blocking](#item-kAegisTrackerBlocking) | Source | Source | Source | Partial |
| 3 | [Phishing warning](#item-kAegisPhishInterstitial) | Source | Source | Source | Partial |
| 4 | [Fingerprint protection](#item-kAegisFingerprintGuard) | Source | Source | Source | Partial |
| 5 | [Mining protection](#item-kAegisMinerGuard) | Source | Source | Source | Partial |
| 6 | [Bytecode inspection](#item-kAegisBytecodeShadow) | Source | Source | Source | Not ported |
| 7 | [Filter list updates](#item-kAegisFilterListUpdater) | Source | Source | Source | Partial |
| 8 | [Link cleanup](#item-kAegisLinkSanitize) | Source | Source | Source | Source |
| 9 | [Cookie cleanup](#item-kAegisCookieJanitor) | Source | Source | Source | Source |
| 10 | [CNAME detection](#item-kAegisCnameUncloak) | Source | Source | Source | Not ported |
| 11 | [Bounce tracking protection](#item-kAegisBounceTracking) | Source | Source | Source | System |
| 12 | [Policy execution](#item-kAegisPolicyWorker) | Source | Source | Source | Partial |
| 13 | [Privacy AI](#item-kAegisPrivacyAi) | Source | Source | Source | Partial |
| 14 | [AI permissions](#item-kAegisAiControl) | Source | Source | Source | Partial |
| 15 | [Browser agent and private data isolation](#item-kAegisAgent) | Source | Source | Source | Partial |
| 16 | [Agent page actions](#item-kAegisAgentPageActions) | Source | Source | Source | Partial |
| 17 | [Agent browser tools](#item-kAegisAgentBrowserTools) | Source | Source | Partial | Partial |
| 18 | [WebMCP experiment disabled](#item-kAegisAgentWebMcp) | Source | Source | Source | N/A |
| 19 | [Agent workflows](#item-kAegisAgentWorkflows) | Source | Source | Partial | Partial |
| 20 | [Transaction experiment disabled](#item-kAegisAgentTransactionPilot) | Source | Source | Source | N/A |
| 21 | [Network access rules and permissions](#item-aegis-access) | Source | Source | Source | Partial |
| 22 | [Profile and restart compatibility](#item-profile-compatibility) | Source | Source | Source | Partial |
| 23 | [Updates, integrity and recovery](#item-release-update) | Source | Source | Source | System |
| 24 | [Mac manual and Sparkle updates](#item-macos-sparkle-update) | Source | N/A | N/A | N/A |
| 25 | [Aegis Link desktop accounts and profile sync](#item-aegis-link-desktop-sync) | Source | Source | Partial | Partial |
| 26 | [Desktop mouse gestures](#item-MouseGestures) | Source | Source | N/A | N/A |
| 27 | [Search, home page and startup](#item-search-home-startup) | Source | Source | Source | Source |
| 28 | [Page display and site permissions](#item-site-display-permissions) | Source | Source | Source | Partial |
| 29 | [Site storage management](#item-site-storage) | Source | Source | Source | Source |
| 30 | [Bookmarks and history](#item-bookmarks-history) | Source | Source | Source | Source |
| 31 | [Tabs, windows and workspaces](#item-tabs-windows-workspaces) | Source | Source | Source | Partial |
| 32 | [HTTP downloads and integrity](#item-http-downloads) | Source | Source | Source | Source |
| 33 | [Metalink and mirrors](#item-metalink-mirrors) | Source | Source | Source | Partial |
| 34 | [Download network and size limits](#item-download-network-limits) | Partial | Partial | Partial | Source |
| 35 | [BitTorrent and magnet downloads](#item-torrent-magnet) | Source | Partial | Partial | Partial |
| 36 | [Reading library and notes](#item-reading-library) | Source | Source | Source | Source |
| 37 | [Reading translation and comparison](#item-reading-translation) | Source | Source | Source | Partial |
| 38 | [PDF text-layer notes](#item-pdf-text-notes) | Source | Source | Partial | Source |
| 39 | [Foreground page change checks](#item-foreground-page-watch) | Source | Source | Source | Source |
| 40 | [Third-party extension installation](#item-third-party-extensions) | Source | Source | Not ported | Not ported |
| 41 | [Cross-device sync](#item-cross-device-sync) | Partial | Partial | Partial | Partial |
| 42 | [Default browser and language](#item-default-browser-language) | Source | Source | Source | System |
| 43 | [WebKit system hardening](#item-webkit-system-hardening) | N/A | N/A | N/A | Partial |
| 44 | [Per-site website enhancements](#item-kAegisWebsiteEnhancements) | Source | Source | Partial | Partial |
| 45 | [User scripts and AI drafts](#item-kAegisUserScripts) | Source | Source | Source | Partial |
| 46 | [Built-in Markdown reader](#item-kAegisMarkdownReader) | Source | Source | Partial | Partial |
| 47 | [Unified settings and legacy routes](#item-unified-settings) | Source | Source | Source | Source |
| 48 | [P01 control protocol and two-hop TLS transport](#item-p01-two-hop-tls) | Partial | Partial | Partial | Not ported |
| 49 | [Site proxy sessions and recovery](#item-mac-access-site-proxy-session) | Source | Partial | Partial | Partial |
| 50 | [Account nodes, quotas and sign-out isolation](#item-mac-access-account) | Source | Partial | Partial | Partial |
| 51 | [Local core diagnostics, privacy and sharing](#item-mac-access-core-diagnostics) | Source | Partial | Partial | Partial |
| 52 | [Windows uninstall prompt localization](#item-windows-uninstall-localization) | N/A | Source | N/A | N/A |
| 53 | [Full-page capture and image OCR](#item-webpage-capture-ocr) | Source | Source | Source | Source |
| 54 | [DevTools and MCP connection isolation](#item-devtools-mcp-isolation) | Source | Source | Source | Partial |
| 55 | [Windows account, local core and diagnostic sharing](#item-windows-access-desktop) | N/A | Source | N/A | N/A |
| 56 | [Internal proxy options and test nodes](#item-mac-access-options) | Source | Not ported | Partial | Partial |
| 57 | [Desktop omnibox permission and focus restoration](#item-desktop-omnibox-permission-focus) | Source | Source | N/A | N/A |
| 58 | [Per-site language and redirects](#item-mac-site-content-language) | Source | Source | Source | Partial |
| 59 | [Android Page Info site language](#item-android-site-content-language) | N/A | N/A | Source | N/A |
| 60 | [Exact-host fingerprint protection exceptions](#item-mac-site-fingerprint-exceptions) | Source | Source | Source | Partial |
| 61 | [Cross-site storage isolation](#item-mac-storage-partition) | Source | Source | Source | System |
| 62 | [Web battery privacy](#item-mac-web-battery) | Source | Source | Source | System |
| 63 | [macOS strict site proxy and preconnect isolation](#item-mac-strict-site-proxy) | Source | Partial | Partial | Partial |
| 64 | [Desktop shield risk status and site protection control](#item-desktop-shield-site-protection) | Source | Source | Partial | Partial |
| 65 | [Windows subscription nodes, site routing and sign-in](#item-windows-subscription-route) | N/A | Source | N/A | N/A |
| 66 | [Desktop settings navigation and downloads entry](#item-desktop-settings-navigation) | Source | Source | N/A | N/A |
| 67 | [Desktop internal addresses, icons and branding](#item-desktop-internal-address-branding) | Source | Source | N/A | N/A |
| 68 | [Per-site city, language and time zone](#item-site-regional-formats) | Source | Source | Source | Partial |
| 69 | [Per-site shared location and permissions](#item-site-location-sharing) | Source | Source | Source | Partial |
| 70 | [Offline documents (text, Office, CSV)](#item-offline-document-viewer) | Source | Source | Source | Source |
| 71 | [Open files, download previews, PDF, images and system handoff](#item-file-open-and-handoff) | Source | Source | Source | Source |
| 72 | [Custom per-site User Agent](#item-site-user-agent) | Source | Source | Source | Partial |
| 73 | [Protected media and DRM licenses](#item-protected-media-drm) | Partial | Partial | System | System |
| 74 | [Web passkeys, biometrics and conditional autofill](#item-browser-passkeys) | Partial | System | Partial | System |
| 75 | [Web app inspection, installation and standalone launch](#item-web-app-home-screen) | Source | Source | Partial | Partial |
| 76 | [Scheduled checks, change alerts and resumption](#item-scheduled-site-monitors) | Source | Source | Partial | Partial |
| 77 | [OCR service selection and upload approval](#item-ocr-service-choice) | Source | Source | Source | Source |
| 78 | [External model API formats](#item-model-provider-formats) | Source | Source | Source | Source |
| 79 | [Private browsing services and data isolation](#item-private-profile-isolation) | Partial | Partial | Partial | Partial |
| 80 | [Windows installation, repair and uninstall progress](#item-windows-installer-progress) | Not ported | Source | Not ported | Not ported |
| 81 | [Fragmented MP4 playback with H.264 and AAC on Windows](#item-windows-mp4-playback) | Not ported | Source | Not ported | Not ported |
| 82 | [System H.264 and AAC decoding](#item-platform-media-decoders) | Source | Source | Source | System |
| 83 | [macOS passkey keychain access](#item-macos-passkey-keychain) | Source | System | System | System |
| 84 | [Android web passkeys and credential selection](#item-android-credential-manager) | System | System | Source | System |
| 85 | [Offline file preview and safe opening](#item-offline-file-preview) | Source | Source | Source | Source |
| 86 | [Desktop assistant work page and long session recovery](#item-desktop-assistant-workpage) | Source | Source | N/A | N/A |
| 87 | [Legacy task panel](#item-kAegisLegacyTaskPanel) | Source | Source | N/A | N/A |
| 88 | [Desktop page translation and original text restoration](#item-desktop-page-translation) | Source | Source | N/A | N/A |
| 89 | [Android page translation preferences and consent](#item-android-page-translation) | N/A | N/A | Source | N/A |
| 90 | [Android account sync and local password store](#item-android-link-account-sync) | N/A | N/A | Source | N/A |

## Implementation and verification by platform

<a id="item-kAegisEnabled"></a>

### Master control and persistence

| `kAegisEnabled` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| iOS | **Partial** · Separate protection options; no equivalent Chromium master switch. | [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisTrackerBlocking"></a>

### Tracker blocking

| `kAegisTrackerBlocking` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Partial** · WebKit network and cosmetic rules now support host-only popup filters, exceptions and common aliases. More complex modifiers differ. | [ContentFilterCompiler.swift](../apps/ios/BrowserKit/ContentFilterCompiler.swift) · [TrackingProtection.swift](../apps/ios/BrowserKit/TrackingProtection.swift) · [ContentFilterTests.swift](../apps/ios/Tests/AegisTests/ContentFilterTests.swift) | iOS Simulator evidence · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisPhishInterstitial"></a>

### Phishing warning

| `kAegisPhishInterstitial` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_phish_blocking_page.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_phish_blocking_page.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Partial** · Signed local host snapshot, PSL URL checks, bounded structure observation and a native warning. Structure checks start after loading; no real-time threat query. | [NavigationPolicy.swift](../apps/ios/BrowserKit/NavigationPolicy.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [RegisteredDomain.swift](../apps/ios/AegisPolicyKit/RegisteredDomain.swift) | iOS Simulator evidence · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisFingerprintGuard"></a>

### Fingerprint protection

| `kAegisFingerprintGuard` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Added sampling for canvas and selected WebGL and audio reads. Canvas stability, strict mode and resource controls tested. Workers and all engine surfaces are not covered. | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [SecurityRules.swift](../apps/ios/BrowserKit/SecurityRules.swift) | iOS Simulator evidence · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisMinerGuard"></a>

### Mining protection

| `kAegisMinerGuard` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [miner_guard_model.cc](../apps/browser/overlay/chrome/common/aegis/miner_guard_model.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Partial** · Independent blocking of known mining host resources. Worker/WASM combinations only produce notices, without claiming unknown miner detection. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [SecurityRules.swift](../apps/ios/BrowserKit/SecurityRules.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) | iOS Simulator evidence · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisBytecodeShadow"></a>

### Bytecode inspection

| `kAegisBytecodeShadow` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [aegis-bytecode-shadow.cc](../apps/browser/overlay/v8/src/interpreter/aegis-bytecode-shadow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Not ported** · This WebKit build has no V8 bytecode inspection. The Chromium experiment is disabled by default. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | No runtime record listed |

<a id="item-kAegisFilterListUpdater"></a>

### Filter list updates

| `kAegisFilterListUpdater` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [filter_list_updater.cc](../apps/browser/overlay/chrome/browser/aegis/filter_list_updater.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Partial** · Manual updates and optional foreground checks; no background schedule guarantee. | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisLinkSanitize"></a>

### Link cleanup

| `kAegisLinkSanitize` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_link_sanitize_navigation_throttle.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_link_sanitize_navigation_throttle.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Source** · Configurable tracking parameter cleanup; credentialed URLs remain blocked. | [NavigationPolicy.swift](../apps/ios/BrowserKit/NavigationPolicy.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisCookieJanitor"></a>

### Cookie cleanup

| `kAegisCookieJanitor` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_cookie_janitor.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_cookie_janitor.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Source** · Opt-in cleanup uses desktop classification and site exceptions. Observes changes and rechecks on page load and in the foreground. Tested tracking removal and session retention. | [TrackingProtection.swift](../apps/ios/BrowserKit/TrackingProtection.swift) · [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) | iOS Simulator evidence · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisCnameUncloak"></a>

### CNAME detection

| `kAegisCnameUncloak` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [cname_uncloak.cc](../apps/browser/overlay/chrome/common/aegis/cname_uncloak.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Not ported** · Chromium network-layer CNAME detection is not ported. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | No runtime record listed |

<a id="item-kAegisBounceTracking"></a>

### Bounce tracking protection

| `kAegisBounceTracking` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_bounce_observer.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_bounce_observer.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **System** · Handled by WebKit tracking protection; no separate Aegis bounce tracking module. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | No runtime record listed |

<a id="item-kAegisPolicyWorker"></a>

### Policy execution

| `kAegisPolicyWorker` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [policy_worker.cc](../apps/browser/overlay/chrome/browser/aegis/policy_worker.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Partial** · Swift policies, capability tokens and source checks use a different execution architecture. | [AgentBroker.swift](../apps/ios/AgentKit/AgentBroker.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisPrivacyAi"></a>

### Privacy AI

| `kAegisPrivacyAi` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Redaction and preview before sending; no bundled on-device inference model. | [PIIScanner.swift](../apps/ios/AegisPolicyKit/PIIScanner.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |

<a id="item-kAegisAiControl"></a>

### AI permissions

| `kAegisAiControl` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_ai_control.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_ai_control.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Partial** · Separate read, send and execution confirmations bound to window, mode and sources. | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgent"></a>

### Browser agent and private data isolation

| `kAegisAgent` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_agent_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service_factory.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Partial** · Page reading, comparison, task saving and limited browser operations; not all desktop tools. | [PageAssistantView.swift](../apps/ios/AegisApp/PageAssistantView.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentPageActions"></a>

### Agent page actions

| `kAegisAgentPageActions` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **Partial** · Fixed scroll and navigation operations; no automatic form filling, sign-in or payment. | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentBrowserTools"></a>

### Agent browser tools

| `kAegisAgentBrowserTools` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The assistant listens for Escape in its own Mac window only. End-to-end keyboard behavior needs verification. | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0745-assistant-escape-mac.patch](../apps/browser/patches/0745-assistant-escape-mac.patch) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Partial** · Window list, create, activate and close tools are restored. Last-window, unsaved-data and privacy checks remain in force. Device multi-window verification is pending. | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0422-android-agent-window-workflows.patch](../apps/browser/patches-android/0422-android-agent-window-workflows.patch) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Confirmed grouping, workspaces, user-supplied URLs, reload and close operations. | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentWebMcp"></a>

### WebMCP experiment disabled

| `kAegisAgentWebMcp` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Windows | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **N/A** · This Chromium experiment has no interface or switch here. | [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) | — |

<a id="item-kAegisAgentWorkflows"></a>

### Agent workflows

| `kAegisAgentWorkflows` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Partial** · Restores AI window tools with active, last-window, unsaved-data and private-mode checks. Needs device coverage. | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [agent_workflow.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_workflow.cc) · [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0422-android-agent-window-workflows.patch](../apps/browser/patches-android/0422-android-agent-window-workflows.patch) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Task center routes page and shopping comparisons, bookmark organization and verified downloads. External-model end-to-end validation remains. | [WorkflowTests.swift](../apps/ios/Tests/AgentKitTests/WorkflowTests.swift) · [AgentCenterModel.swift](../apps/ios/AegisApp/AgentCenterModel.swift) · [AgentWorkflows.swift](../apps/ios/AgentKit/AgentWorkflows.swift) · [AgentCenterView.swift](../apps/ios/AegisApp/AgentCenterView.swift) · [AgentBroker.swift](../apps/ios/AgentKit/AgentBroker.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisAgentTransactionPilot"></a>

### Transaction experiment disabled

| `kAegisAgentTransactionPilot` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Windows | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · The feature flag is off by default. This entry does not establish an active capability. | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **N/A** · This Chromium experiment has no interface or switch here. | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | — |

<a id="item-aegis-access"></a>

### Network access rules and permissions

| `aegis-access` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Android supports direct or account-node routing per site and automatic acceleration rules. | [access_route_planner.cc](../apps/browser/overlay/components/aegis_access/access_route_planner.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) · [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) · [0375-integrate-access-a3-manual-and-automatic.patch](../apps/browser/patches-android/0375-integrate-access-a3-manual-and-automatic.patch) · [0376-package-android-access-core.patch](../apps/browser/patches-android/0376-package-android-access-core.patch) | Android Emulator evidence · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| iOS | **Partial** · Keeps per-origin display, script, camera and microphone settings; AccessKit also covers loopback HTTP/HTTPS inbound, reality_vision outbound contracts, and ProxyConfiguration wiring. This round records Simulator unit/UI coverage only (I1–I9 and REALITY ±); physical device and TestFlight remain NOT_RUN. Not a full Chromium Access routing port, and unit green is not a product five-step PASS. | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [AccessInboundTransport.swift](../apps/ios/AccessKit/AccessInboundTransport.swift) · [AccessHTTPRealityPath.swift](../apps/ios/AccessKit/AccessHTTPRealityPath.swift) · [AccessHTTPSRealityPath.swift](../apps/ios/AccessKit/AccessHTTPSRealityPath.swift) · [AccessProxyConfigurationApplicator.swift](../apps/ios/AccessKit/AccessProxyConfigurationApplicator.swift) · [AccessRealityVisionOutboundConfigBuilder.swift](../apps/ios/AccessKit/AccessRealityVisionOutboundConfigBuilder.swift) | iOS Simulator evidence · [ios-access-simulator-evidence-2026-11-08.md](../docs/audit/ios-access-simulator-evidence-2026-11-08.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-profile-compatibility"></a>

### Profile and restart compatibility

| `profile-compatibility` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Normal tab restoration, private isolation, encrypted items and legacy download records; independent formats. | [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-release-update"></a>

### Updates, integrity and recovery

| `release-update` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [0252-add-android-release-updates-candidate-110.patch](../apps/browser/patches-android/0252-add-android-release-updates-candidate-110.patch) · [0311-annotate-android-update-network-249.patch](../apps/browser/patches-android/0311-annotate-android-update-network-249.patch) · [0312-allocate-android-update-storage-250.patch](../apps/browser/patches-android/0312-allocate-android-update-storage-250.patch) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| iOS | **System** · Installation and updates depend on iOS distribution eligibility; no desktop-style updater. | [Info.plist](../apps/ios/AegisApp/Info.plist) | No runtime record listed |

<a id="item-macos-sparkle-update"></a>

### Mac manual and Sparkle updates

| `macos-sparkle-update` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Legacy clients retain manual updates. Sparkle clients can download an update and ask for installation. Upgrading to a signed release still needs verification. | [sparkle_updater.mm](../apps/browser/overlay/chrome/browser/mac/aegis_update/sparkle_updater.mm) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| Windows | **N/A** · Sparkle is specific to Mac. See item 23 for platform update paths. | [aegis_github_update.cc](../apps/browser/overlay/chrome/browser/ui/webui/help/aegis_github_update.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **N/A** · Sparkle is specific to Mac. See item 23 for platform update paths. | [android-delivery.py](../scripts/release/android-delivery.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **N/A** · Sparkle is specific to Mac. See item 23 for platform update paths. | [Info.plist](../apps/ios/AegisApp/Info.plist) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-aegis-link-desktop-sync"></a>

### Aegis Link desktop accounts and profile sync

| `aegis-link-desktop-sync` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Build 426 verified current sync resources. Desktop supports eight collections, legacy bookmarks and conflicts. Full recovery and interoperability remain unverified. | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Desktop accounts support eight categories, legacy bookmark merging and conflict resolution. Local logic was tested, but a live two-device run is outstanding. | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | No runtime record listed |
| Android | **Partial** · First sign-in through the browser enables encrypted two-way sync for bookmark folders, history, reading list, local autofill addresses and browser settings. Supported search, home button, download prompt, autofill and privacy preferences sync individually. Subsequent sign-ins retain previous choices for each account. Each category has a switch. The browser syncs enabled categories in the background and retries automatically. Auto-sync excludes history and reading URLs with queries or fragments. Password sync requires separate consent and uses end-to-end encryption for passwords you confirm saving afterwards. Desktop apps, extensions and themes are unavailable. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0425-android-link-bookmarks.patch](../apps/browser/patches-android/0425-android-link-bookmarks.patch) · [0427-android-link-history.patch](../apps/browser/patches-android/0427-android-link-history.patch) · [android-link-bookmarks.test.mjs](../apps/browser/tests/enhancements/android-link-bookmarks.test.mjs) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [0432-android-link-session.patch](../apps/browser/patches-android/0432-android-link-session.patch) · [0433-android-selected-personal-data.patch](../apps/browser/patches-android/0433-android-selected-personal-data.patch) · [0439-android-link-import-receipts.patch](../apps/browser/patches-android/0439-android-link-import-receipts.patch) · [0523-android-link-account-sync.patch](../apps/browser/patches-android/0523-android-link-account-sync.patch) · [0531-android-link-default-sync-and-title.patch](../apps/browser/patches-android/0531-android-link-default-sync-and-title.patch) · [0532-android-link-account-layout.patch](../apps/browser/patches-android/0532-android-link-account-layout.patch) · [0533-android-link-automatic-only.patch](../apps/browser/patches-android/0533-android-link-automatic-only.patch) · [0534-android-link-sync-switches-only.patch](../apps/browser/patches-android/0534-android-link-sync-switches-only.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [android-link-auto.test.mjs](../apps/browser/tests/enhancements/android-link-auto.test.mjs) | Android Emulator evidence · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Signed-in regular profiles merge selected bookmarks, history and reading lists with encryption. Only new reading links without queries or fragments are added. Read status is not overwritten and articles stay local. A production portal is required for release archives. Five categories remain. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) · [LinkBookmarkSyncView.swift](../apps/ios/AegisApp/LinkBookmarkSyncView.swift) · [LinkBookmarkSyncTests.swift](../apps/ios/Tests/AegisTests/LinkBookmarkSyncTests.swift) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [ios-delivery.yml](../.github/workflows/ios-delivery.yml) · [cloud-archive.py](../scripts/release/cloud-archive.py) · [release.rb](../fastlane/lib/release.rb) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-MouseGestures"></a>

### Desktop mouse gestures

| `MouseGestures` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [gesture_settings.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_settings.cc) · [gesture_recognizer.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_recognizer.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Included in the shared Chromium feature contract; native acceptance was not rerun for this platform. | [gesture_settings.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_settings.cc) · [gesture_recognizer.cc](../apps/browser/overlay/chrome/browser/aegis/gestures/gesture_recognizer.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_prefs.cc) | No runtime record listed |
| Android | **N/A** · Desktop right-click training and PDF mouse gestures do not apply to touch navigation. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **N/A** · Desktop right-click training and PDF mouse gestures do not apply to touch navigation. | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) | — |

<a id="item-search-home-startup"></a>

### Search, home page and startup

| `search-home-startup` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Chromium baseline entry points were checked in the review. The packaged end-to-end path was not retested. | [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · Select, remove and restore search engines; an empty list permits direct addresses only. Supports custom HTTPS templates, a home page and regular-tab restore. | [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [ios-search-engines-2026-10-11.zh-CN.md](../docs/audit/ios-search-engines-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-display-permissions"></a>

### Page display and site permissions

| `site-display-permissions` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Chromium baseline entry points were checked in the review. The packaged end-to-end path was not retested. | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [chrome_site_settings_delegate.cc](../apps/browser/overlay/chrome/browser/android/site_settings/chrome_site_settings_delegate.cc) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Global and per-origin zoom, desktop mode, JavaScript and camera/microphone ask or deny; no silent grants. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-storage"></a>

### Site storage management

| `site-storage` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Chromium baseline entry points were checked in the review. The packaged end-to-end path was not retested. | [privacy_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/privacy_page/privacy_page.html.ts) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [chrome_site_settings_delegate.cc](../apps/browser/overlay/chrome/browser/android/site_settings/chrome_site_settings_delegate.cc) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · Clear normal cookies, cache and storage per site after closing normal tabs across windows. | [BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-bookmarks-history"></a>

### Bookmarks and history

| `bookmarks-history` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [link_history.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_history.cc) · [account_bookmarks.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_bookmarks.js) · [README.md](../apps/browser/README.md) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Provided through the Chromium product integration; native acceptance was not rerun for this platform. | [link_history.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_history.cc) · [account_bookmarks.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_bookmarks.js) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · Bookmark management and history search; private browsing keeps no history and saving requires confirmation. | [BrowserDataStore.swift](../apps/ios/BrowserKit/BrowserDataStore.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-tabs-windows-workspaces"></a>

### Tabs, windows and workspaces

| `tabs-windows-workspaces` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Provided through the Chromium product integration; native acceptance was not rerun for this platform. | [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [0233-android-workspace-scope-091.patch](../apps/browser/patches-android/0233-android-workspace-scope-091.patch) · [aegis_browser_tools.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_browser_tools.cc) · [README.md](../apps/browser/README.md) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Tab groups, normal window restoration and iPad multiwindow support; private tabs do not survive relaunch. | [BrowserWindowStore.swift](../apps/ios/BrowserKit/BrowserWindowStore.swift) · [BrowserKeyboardCommands.swift](../apps/ios/AegisApp/BrowserKeyboardCommands.swift) · [AegisRootView.swift](../apps/ios/AegisApp/AegisRootView.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-http-downloads"></a>

### HTTP downloads and integrity

| `http-downloads` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Provided through the Chromium product integration; native acceptance was not rerun for this platform. | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Source** · A torrent file was downloaded over HTTP in the emulator and checked against the fixture. Other files and retries remain unverified. | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [metalink_download_verifier.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_download_verifier.cc) · [README.md](../apps/browser/README.md) | Android Emulator evidence · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · System background HTTP downloads, pause/resume, hashing, export and recycle bin. | [DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-metalink-mirrors"></a>

### Metalink and mirrors

| `metalink-mirrors` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Provided through the Chromium product integration; native acceptance was not rerun for this platform. | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | No runtime record listed |
| Android | **Source** · Provided through the Chromium product integration; native acceptance was not rerun for this platform. | [metalink_parser.cc](../apps/browser/overlay/chrome/browser/aegis/metalink_parser.cc) | No runtime record listed |
| iOS | **Partial** · Metalink import, sequential mirror failover and SHA checks; no merged mirror chunks. | [DownloadPlan.swift](../apps/ios/BrowserKit/DownloadPlan.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-download-network-limits"></a>

### Download network and size limits

| `download-network-limits` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Partial** · Chromium download settings and scheduling; options do not map one to one to iOS. | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [README.md](../apps/browser/README.md) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Chromium download settings and scheduling; options do not map one to one to iOS. | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Partial** · BT size limits and file reselection were checked in the emulator. Network and size settings for other downloads remain incomplete. | [aegis_download_prefs.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_download_prefs.cc) · [README.md](../apps/browser/README.md) · [0440-android-torrent-downloads.patch](../apps/browser/patches-android/0440-android-torrent-downloads.patch) | Android Emulator evidence · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · New tasks capture network policies and size limits; resumes keep their original rules. | [DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-torrent-magnet"></a>

### BitTorrent and magnet downloads

| `torrent-magnet` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Native components and the download center were exercised with local fixtures on 11.1 (434). Public swarms were not tested. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [aegis_torrent_service.cc](../apps/browser/overlay/chrome/services/aegis_torrent/aegis_torrent_service.cc) | Native platform evidence · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Download entry points and an isolated service are wired up. Windows packaging, process isolation, file access and transfers still require native validation. | [0749-windows-torrent-transfer.patch](../apps/browser/patches/0749-windows-torrent-transfer.patch) · [0751-windows-torrent-require-appcontainer.patch](../apps/browser/patches/0751-windows-torrent-require-appcontainer.patch) · [aegis_torrent_service.cc](../apps/browser/overlay/chrome/services/aegis_torrent/aegis_torrent_service.cc) · [candidate.py](../apps/browser/scripts/ci/candidate.py) | No runtime record listed · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| Android | **Partial** · Torrent and magnet confirmation, foreground transfers and file management are integrated. See the 11.1 report for emulator coverage. Device and process-death recovery remain unverified. | [0440-android-torrent-downloads.patch](../apps/browser/patches-android/0440-android-torrent-downloads.patch) · [0441-android-torrent-engine.patch](../apps/browser/patches-android/0441-android-torrent-engine.patch) · [android_jni.cc](../apps/browser/mobile-torrent/android_jni.cc) · [torrent.cc](../apps/browser/mobile-torrent/torrent.cc) · [0443-android-torrent-localized-status.patch](../apps/browser/patches-android/0443-android-torrent-localized-status.patch) | Android Emulator evidence · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Controlled torrent and magnet transfers and byte checks ran in iPhone and iPad simulators. Foreground only. Devices and cross-process resume remain unverified. | [TorrentDownloadsView.swift](../apps/ios/AegisApp/TorrentDownloadsView.swift) · [TorrentDownloads.swift](../apps/ios/AegisApp/TorrentDownloads.swift) · [TorrentEngine.swift](../apps/ios/AegisApp/TorrentEngine.swift) · [torrent.cc](../apps/browser/mobile-torrent/torrent.cc) | iOS Simulator evidence · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-reading-library"></a>

### Reading library and notes

| `reading-library` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Reading supports capture, notes, search, encrypted storage and archiving. Persistence is blocked in private profiles. Packaged behavior still needs verification. | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Reading supports capture, notes, search, encrypted storage and archiving. Persistence is blocked in private profiles. Packaged behavior still needs verification. | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | No runtime record listed |
| Android | **Source** · Reading supports capture, notes, search, encrypted storage and archiving. Persistence is blocked in private profiles. Packaged behavior still needs verification. | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [0283-fix-reading-workspace-restore-151.patch](../apps/browser/patches-android/0283-fix-reading-workspace-restore-151.patch) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · Explicit text capture, local AES-GCM storage, quote highlighting, notes, search, archiving and export. | [ReadingLibrary.swift](../apps/ios/BrowserKit/ReadingLibrary.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-reading-translation"></a>

### Reading translation and comparison

| `reading-translation` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Web pages support paragraph translation and side-by-side reading with source and permission checks. Model quality is unverified. PDF follows a separate path. | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | No runtime record listed |
| Windows | **Source** · Web pages support paragraph translation and side-by-side reading with source and permission checks. Model quality is unverified. PDF follows a separate path. | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | No runtime record listed |
| Android | **Source** · Web pages support paragraph translation and side-by-side reading with source and permission checks. Model quality is unverified. PDF follows a separate path. | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [0283-fix-reading-workspace-restore-151.patch](../apps/browser/patches-android/0283-fix-reading-workspace-restore-151.patch) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | No runtime record listed |
| iOS | **Partial** · Redacted web text can be reviewed before translation. iPad uses columns and iPhone uses stacked text. Desktop local models and language packs are not covered. | [ReadingTranslation.swift](../apps/ios/AgentKit/ReadingTranslation.swift) · [ReadingLibraryView.swift](../apps/ios/AegisApp/ReadingLibraryView.swift) | iOS Simulator evidence · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-pdf-text-notes"></a>

### PDF text-layer notes

| `pdf-text-notes` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · With Chromium PDF enabled, per-page text can be captured and annotated. A text layer is required. | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | No runtime record listed |
| Windows | **Source** · With Chromium PDF enabled, per-page text can be captured and annotated. A text layer is required. | [agent.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/agent.ts) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [reading_workspace.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/reading_workspace.ts) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | No runtime record listed |
| Android | **Partial** · Android 15 and later can send a selected PDF text page to the annotation library. Requires a text layer. Older systems and image-only pages are outside this path. | [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) · [0277-feat-reading-workspace-145.patch](../apps/browser/patches-android/0277-feat-reading-workspace-145.patch) · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [reading_workspace.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc) · [0421-android-local-pdf-notes.patch](../apps/browser/patches-android/0421-android-local-pdf-notes.patch) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · Select a local PDF page from preview, extract its text and save notes to the encrypted library. No OCR or model upload. | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [ReadingLibraryView.swift](../apps/ios/AegisApp/ReadingLibraryView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) · [FilePreviewUITests.swift](../apps/ios/Tests/AegisUITests/FilePreviewUITests.swift) · [ReadingLibrary.swift](../apps/ios/BrowserKit/ReadingLibrary.swift) | iOS Simulator evidence · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-foreground-page-watch"></a>

### Foreground page change checks

| `foreground-page-watch` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Provided through the Chromium product integration; native acceptance was not rerun for this platform. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | No runtime record listed |
| Android | **Source** · Provided through the Chromium product integration; native acceptance was not rerun for this platform. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | No runtime record listed |
| iOS | **Source** · Foreground text, price, stock and HTTP checks support manual runs and recovery alerts. Unsaved edits stop reloads. | [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) · [ForegroundPageWatch.swift](../apps/ios/BrowserKit/ForegroundPageWatch.swift) · [PortableFeatureTests.swift](../apps/ios/Tests/AegisTests/PortableFeatureTests.swift) | iOS Simulator evidence · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-third-party-extensions"></a>

### Third-party extension installation

| `third-party-extensions` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [toolbar.html.ts](../apps/browser/overlay/chrome/browser/resources/extensions/toolbar.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Chromium baseline entry points were checked in the review. The packaged end-to-end path was not retested. | [toolbar.html.ts](../apps/browser/overlay/chrome/browser/resources/extensions/toolbar.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Not ported** · The Android build disables Chromium extensions. UserJS does not install extensions. | [aegis-android.gn](../apps/browser/args/aegis-android.gn) · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) | No runtime record listed |
| iOS | **Not ported** · Bundled WebExtension integration is present; arbitrary third-party installation is unavailable. | [WebExtensionIntegrationTests.swift](../apps/ios/Tests/AegisTests/WebExtensionIntegrationTests.swift) · [WebExtensionRuntime.swift](../apps/ios/BrowserKit/WebExtensionRuntime.swift) | No runtime record listed |

<a id="item-cross-device-sync"></a>

### Cross-device sync

| `cross-device-sync` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Partial** · Desktop supports eight collections. Mobile uses selective transfer. Cross-device conflicts and recovery have not been tested bidirectionally across every collection. | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Desktop supports eight collections. Mobile uses selective transfer. Cross-device conflicts and recovery have not been tested bidirectionally across every collection. | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [0747-link-history-and-settings-test.patch](../apps/browser/patches/0747-link-history-and-settings-test.patch) | No runtime record listed |
| Android | **Partial** · First sign-in through the browser enables encrypted two-way sync for bookmark folders, history, reading list, local autofill addresses and browser settings. Supported search, home button, download prompt, autofill and privacy preferences sync individually. Subsequent sign-ins retain previous choices for each account. Each category has a switch. The browser syncs enabled categories in the background and retries automatically. Auto-sync excludes history and reading URLs with queries or fragments. Password sync requires separate consent and uses end-to-end encryption for passwords you confirm saving afterwards. Desktop apps, extensions and themes are unavailable. | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [README.md](../apps/browser/README.md) · [0425-android-link-bookmarks.patch](../apps/browser/patches-android/0425-android-link-bookmarks.patch) · [0427-android-link-history.patch](../apps/browser/patches-android/0427-android-link-history.patch) · [android-link-bookmarks.test.mjs](../apps/browser/tests/enhancements/android-link-bookmarks.test.mjs) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [0432-android-link-session.patch](../apps/browser/patches-android/0432-android-link-session.patch) · [0433-android-selected-personal-data.patch](../apps/browser/patches-android/0433-android-selected-personal-data.patch) · [0439-android-link-import-receipts.patch](../apps/browser/patches-android/0439-android-link-import-receipts.patch) · [0523-android-link-account-sync.patch](../apps/browser/patches-android/0523-android-link-account-sync.patch) · [0531-android-link-default-sync-and-title.patch](../apps/browser/patches-android/0531-android-link-default-sync-and-title.patch) · [0532-android-link-account-layout.patch](../apps/browser/patches-android/0532-android-link-account-layout.patch) · [0533-android-link-automatic-only.patch](../apps/browser/patches-android/0533-android-link-automatic-only.patch) · [0534-android-link-sync-switches-only.patch](../apps/browser/patches-android/0534-android-link-sync-switches-only.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [android-link-auto.test.mjs](../apps/browser/tests/enhancements/android-link-auto.test.mjs) | Android Emulator evidence · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Signed-in regular profiles merge selected bookmarks, history and reading lists with encryption. Only new reading links without queries or fragments are added. Read status is not overwritten and articles stay local. A production portal is required for release archives. Five categories remain. | [link_account_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_account_handler.cc) · [account_sync.js](../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js) · [aegis-link-sync_test.mjs](../apps/browser/scripts/aegis-link-sync_test.mjs) · [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) · [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) · [LinkBookmarkSyncView.swift](../apps/ios/AegisApp/LinkBookmarkSyncView.swift) · [LinkBookmarkSyncTests.swift](../apps/ios/Tests/AegisTests/LinkBookmarkSyncTests.swift) · [link-loopback-fixture.mjs](../apps/browser/tests/enhancements/link-loopback-fixture.mjs) · [ios-delivery.yml](../.github/workflows/ios-delivery.yml) · [cloud-archive.py](../scripts/release/cloud-archive.py) · [release.rb](../fastlane/lib/release.rb) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-default-browser-language"></a>

### Default browser and language

| `default-browser-language` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [default_browser_notification_observer.cc](../apps/browser/overlay/chrome/browser/default_browser/default_browser_notification_observer.cc) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Chromium baseline entry points were checked in the review. The packaged end-to-end path was not retested. | [default_browser_notification_observer.cc](../apps/browser/overlay/chrome/browser/default_browser/default_browser_notification_observer.cc) · [settings_main.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.html.ts) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | No runtime record listed |
| Android | **Source** · Included in the Chromium product. See the 11.0 acceptance report for tested scenarios. | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [README.md](../apps/browser/README.md) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **System** · Opens system settings; iOS controls browser eligibility, app language and hardware permissions. | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-webkit-system-hardening"></a>

### WebKit system hardening

| `webkit-system-hardening` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **N/A** · This entry covers WebKit app hardening. Chromium protections are tracked separately. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **N/A** · This entry covers WebKit app hardening. Chromium protections are tracked separately. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **N/A** · This entry covers WebKit app hardening. Chromium protections are tracked separately. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **Partial** · Optional public security restriction on iOS 26.4+. Earlier systems retain default protection. System fraud warnings, HTTPS policy and Lockdown remain; Simulator cannot establish MTE effectiveness. | [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS Simulator evidence · [ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisWebsiteEnhancements"></a>

### Per-site website enhancements

| `kAegisWebsiteEnhancements` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Build 426 includes verified enhancement resources, site rules and scripts. Coverage of real sites and external models is limited. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | Native platform evidence · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Desktop implementation is shared. Current Windows package validation is missing. Earlier locale tests do not cover this feature. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) | No runtime record listed |
| Android | **Partial** · Supports menus, selection, copy, subdomain inheritance, site opt-out and removal. Desktop debugging tools are not included. | [0417-android-userjs.patch](../apps/browser/patches-android/0417-android-userjs.patch) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android Emulator evidence · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Site rules cover context menus, selection and copying. Tests cover shortcuts and pausing scripts. Desktop debugging parity is unverified. | [WebsiteEnhancements.swift](../apps/ios/BrowserKit/WebsiteEnhancements.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) · [UserScriptController.swift](../apps/ios/BrowserKit/UserScriptController.swift) | iOS Simulator evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisUserScripts"></a>

### User scripts and AI drafts

| `kAegisUserScripts` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Build 426 verified updated management and cancellation scripts. Trial runs and live model calls are tracked separately. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [enhancement_store.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_store.cc) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | Native platform evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Desktop implementation is shared. Current Windows package validation is missing. Earlier locale tests do not cover this feature. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [enhancements.js](../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js) · [enhancement_tab_helper.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_tab_helper.cc) · [enhancement_store.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_store.cc) | No runtime record listed |
| Android | **Source** · The shield and settings open the manager. Includes AI drafts, import/export, isolated trials, site pauses, rollback and private session isolation. | [0417-android-userjs.patch](../apps/browser/patches-android/0417-android-userjs.patch) · [android-userjs.test.mjs](../apps/browser/tests/enhancements/android-userjs.test.mjs) | Android Emulator evidence · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Drafts, approvals and execution are implemented. Simulator build 216 exercised a manually entered script, trial, activation and recovery. Live model generation was tested only on an earlier build. | [WebsiteEnhancementTests.swift](../apps/ios/Tests/AegisTests/WebsiteEnhancementTests.swift) · [UserScriptController.swift](../apps/ios/BrowserKit/UserScriptController.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) · [WebsiteEnhancements.swift](../apps/ios/BrowserKit/WebsiteEnhancements.swift) | iOS Simulator evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-kAegisMarkdownReader"></a>

### Built-in Markdown reader

| `kAegisMarkdownReader` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Build 426 verified the reader with context menu document identity checks. Opening files and context menu behavior require separate acceptance. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [markdown.js](../apps/browser/overlay/chrome/browser/resources/aegis/markdown.js) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | Native platform evidence · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Desktop implementation is shared. Current Windows package validation is missing. Earlier locale tests do not cover this feature. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/BUILD.gn) · [markdown.js](../apps/browser/overlay/chrome/browser/resources/aegis/markdown.js) | No runtime record listed |
| Android | **Partial** · Local files support outline, source, find, appearance and confirmed AI reading. Remote images, library and website auto-preview differ. | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android Emulator evidence · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · A dedicated reader and AI entry are present. File access, remote resources and consent use a separate mobile flow. Desktop parity is not fully tested. | [MarkdownReaderView.swift](../apps/ios/AegisApp/MarkdownReaderView.swift) · [MarkdownAssistantView.swift](../apps/ios/AegisApp/MarkdownAssistantView.swift) | iOS Simulator evidence · [site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-unified-settings"></a>

### Unified settings and legacy routes

| `unified-settings` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Settings categories and legacy links are integrated. On 434 with the local assistant service, the sidebar opened while model settings remained stuck loading. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/aegis_page/aegis_page.ts) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| Windows | **Source** · Section navigation and legacy routes are wired. Check back navigation and build differences separately for each platform under item 66. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/aegis_page/aegis_page.ts) | No runtime record listed |
| Android | **Source** · Section navigation and legacy routes are wired. Check back navigation and build differences separately for each platform under item 66. | [mobile_settings.ts](../apps/browser/overlay/chrome/browser/resources/aegis/mobile_settings.ts) · [mobile_settings.ts](../apps/browser/overlay/chrome/browser/resources/aegis_agent/mobile_settings.ts) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |
| iOS | **Source** · Settings categories and destinations opened on iPhone and iPad simulators. Legacy entry migration needs verification. | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [SettingsFormControls.swift](../apps/ios/AegisApp/SettingsFormControls.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-1-platform-acceptance-2026-12-14.zh-CN.md) · [v11-1-ui-review-2026-12-14.zh-CN.md](../docs/audit/v11-1-ui-review-2026-12-14.zh-CN.md) |

<a id="item-p01-two-hop-tls"></a>

### P01 control protocol and two-hop TLS transport

| `p01-two-hop-tls` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Partial** · Control, TLS and relay components are present. Integration with browser routing is missing. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [core_tls_unittest.cc](../apps/browser/overlay/chrome/browser/aegis/proxy/core_tls_unittest.cc) · [0740-port-p01-transport.patch](../apps/browser/patches/0740-port-p01-transport.patch) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Protocol, TLS and relay targets are present. Browser routing and a live two-hop path have not been validated. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [0740-port-p01-transport.patch](../apps/browser/patches/0740-port-p01-transport.patch) | No runtime record listed |
| Android | **Partial** · The emulator passed 15 transport component tests. Browser routing is not integrated. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) · [0426-android-p01-transport.patch](../apps/browser/patches-android/0426-android-p01-transport.patch) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Not ported** · The build for this platform does not include the P01 two-hop transport. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn) | No runtime record listed |

<a id="item-mac-access-site-proxy-session"></a>

### Site proxy sessions and recovery

| `mac-access-site-proxy-session` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Integrated into this source candidate and regression requirements; native and interactive acceptance of the new artifact is pending. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_site_proxy_session.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_site_proxy_session.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Eligible internal builds gate fixed HTTPS bindings, request ownership, preconnect, WebSockets and recovery. No complete Windows build validated. | [access_paid_site_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_paid_site_win.cc) · [aegis_service_access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_access_account_win.cc) · [0741-windows-strict-site-proxy.patch](../apps/browser/patches/0741-windows-strict-site-proxy.patch) · [0743-fix-strict-proxy-toolbar.patch](../apps/browser/patches/0743-fix-strict-proxy-toolbar.patch) | No runtime record listed |
| Android | **Partial** · Blocks direct prefetch and preconnect for account-proxied requests and ignores stale acknowledgements. No fixed desktop HTTPS binding. | [0375-integrate-access-a3-manual-and-automatic.patch](../apps/browser/patches-android/0375-integrate-access-a3-manual-and-automatic.patch) · [0392-fix-page-info-node-status-and-subscription.patch](../apps/browser/patches-android/0392-fix-page-info-node-status-and-subscription.patch) · [0424-android-protected-route-recovery.patch](../apps/browser/patches-android/0424-android-protected-route-recovery.patch) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Checks page, session and store ownership. Protected routes cannot probe directly while unavailable. WebKit does not implement the same fixed-node binding. | [AccessSiteProxySessionStore.swift](../apps/ios/AegisApp/AccessSiteProxySessionStore.swift) · [AccessHostStoreCoordinator.swift](../apps/ios/AegisApp/AccessHostStoreCoordinator.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [AccessSiteProxyToggleModel.swift](../apps/ios/AegisApp/AccessSiteProxyToggleModel.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-access-account"></a>

### Account nodes, quotas and sign-out isolation

| `mac-access-account` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Integrated into this source candidate and regression requirements; native and interactive acceptance of the new artifact is pending. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_paid_site_mac.mm](../apps/browser/overlay/chrome/browser/aegis/access/access_paid_site_mac.mm) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Account snapshots, quotas and nodes have Windows implementations. Session isolation after account changes requires validation. | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [aegis_service_access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_access_account_win.cc) | No runtime record listed |
| Android | **Partial** · Account, node catalog and usage paths are wired. Cross-account sign-out and recovery lack equivalent acceptance. | [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) · [0373-fix-access-live-portal-directional-quota.patch](../apps/browser/patches-android/0373-fix-access-live-portal-directional-quota.patch) · [0392-fix-page-info-node-status-and-subscription.patch](../apps/browser/patches-android/0392-fix-page-info-node-status-and-subscription.patch) | No runtime record listed |
| iOS | **Partial** · iOS retains separate WebKit account or proxy entry points. Mac Chromium connections, child processes and native tests do not establish iOS acceptance. | [AccessAccountSession.swift](../apps/ios/AegisApp/AccessAccountSession.swift) · [AccessAccountUsageView.swift](../apps/ios/AegisApp/AccessAccountUsageView.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-access-core-diagnostics"></a>

### Local core diagnostics, privacy and sharing

| `mac-access-core-diagnostics` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Integrated into this source candidate and regression requirements; native and interactive acceptance of the new artifact is pending. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_core_log_share.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_share.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Windows includes local log storage and archive sharing. Redaction, consent and cleanup need runtime checks. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_core_log_disk_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_disk_win.cc) · [access_core_log_share.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_share.cc) | No runtime record listed |
| Android | **Partial** · Only regular-profile core events are recorded and shown for a verified account. Preview, archive, confirmed sharing and clearing are implemented. Export with live events remains unverified. | [0376-package-android-access-core.patch](../apps/browser/patches-android/0376-package-android-access-core.patch) · [0379-bound-android-core-probe-io.patch](../apps/browser/patches-android/0379-bound-android-core-probe-io.patch) · [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [0423-android-core-diagnostics.patch](../apps/browser/patches-android/0423-android-core-diagnostics.patch) · [0429-android-diagnostic-session.patch](../apps/browser/patches-android/0429-android-diagnostic-session.patch) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Regular and private website data use separate stores. Shared diagnostics suppress destinations and relay addresses. Times and event types remain in a common log. | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [AccessDiagnosticArchive.swift](../apps/ios/AccessKit/AccessDiagnosticArchive.swift) · [AccessDiagnosticLog.swift](../apps/ios/AccessKit/AccessDiagnosticLog.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-uninstall-localization"></a>

### Windows uninstall prompt localization

| `windows-uninstall-localization` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **N/A** · Specific to the Windows uninstaller. | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **Source** · Integrated into this source candidate and regression requirements; native and interactive acceptance of the new artifact is pending. | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| Android | **N/A** · Specific to the Windows uninstaller. | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **N/A** · Specific to the Windows uninstaller. | [windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-webpage-capture-ocr"></a>

### Full-page capture and image OCR

| `webpage-capture-ocr` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Capture, cropping and OCR source is integrated. This run covers source boundaries only; recognition, saving, sharing and user confirmation still require candidate device acceptance. | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | No runtime record listed |
| Windows | **Source** · Capture, cropping and OCR source is integrated. This run covers source boundaries only; recognition, saving, sharing and user confirmation still require candidate device acceptance. | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | No runtime record listed |
| Android | **Source** · Capture, cropping and OCR source is integrated. This run covers source boundaries only; recognition, saving, sharing and user confirmation still require candidate device acceptance. | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [capture.js](../apps/browser/overlay/chrome/browser/resources/aegis/capture.js) | No runtime record listed |
| iOS | **Source** · Local screenshot OCR passed on iPhone and iPad simulators. Remote OCR and device sharing remain untested. | [WebpageCaptureView.swift](../apps/ios/AegisApp/WebpageCaptureView.swift) · [WebsiteEnhancementUITests.swift](../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) | iOS Simulator evidence · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-devtools-mcp-isolation"></a>

### DevTools and MCP connection isolation

| `devtools-mcp-isolation` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Source and isolated adapters are integrated. Target isolation, navigation revalidation, network routing and disconnect cleanup still need candidate runtime acceptance; prototype tests do not establish browser acceptance. | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Source and isolated adapters are integrated. Target isolation, navigation revalidation, network routing and disconnect cleanup still need candidate runtime acceptance; prototype tests do not establish browser acceptance. | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | No runtime record listed |
| Android | **Source** · Source and isolated adapters are integrated. Target isolation, navigation revalidation, network routing and disconnect cleanup still need candidate runtime acceptance; prototype tests do not establish browser acceptance. | [cdp_target_filter.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter.cc) · [cdp_target_filter_unittest.cc](../apps/browser/overlay/chrome/common/aegis/cdp_target_filter_unittest.cc) | No runtime record listed |
| iOS | **Partial** · iOS uses WebKit and a separate app adapter. Chromium DevTools target filtering does not apply, and no current iOS MCP device acceptance is claimed. | [chrome-devtools-ios.mjs](../prototypes/browser-agent-v2/src/chrome-devtools-ios.mjs) · [MobileDevToolsView.swift](../apps/ios/AegisApp/MobileDevToolsView.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-access-desktop"></a>

### Windows account, local core and diagnostic sharing

| `windows-access-desktop` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **N/A** · Windows integration check. See items 49–51 for equivalent capabilities. | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |
| Windows | **Source** · Source is included in this candidate; platform native tests, UI and isolation boundaries still require acceptance with the candidate artifact. | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | No runtime record listed |
| Android | **N/A** · Windows integration check. See items 49–51 for equivalent capabilities. | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |
| iOS | **N/A** · Windows integration check. See items 49–51 for equivalent capabilities. | [access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc) | — |

<a id="item-mac-access-options"></a>

### Internal proxy options and test nodes

| `mac-access-options` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Source is included in this candidate; platform native tests, UI and isolation boundaries still require acceptance with the candidate artifact. | [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) · [access_options_service.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_service.cc) · [access_options_store.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_store.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Not ported** · Non-official Windows builds can bundle resources for an authorized test channel. The Mac editor, save and activation flow has not been ported. Public builds keep it off. | [access_options_service.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_service.cc) · [access_options_store.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_store.cc) · [alpha_access.gni](../apps/browser/overlay/chrome/browser/aegis/access/alpha_access.gni) · [BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/access/BUILD.gn) | No runtime record listed |
| Android | **Partial** · Public builds keep internal editing disabled. The existing dialog is read-only. Save and activation are missing. | [0371-backflow-android-access-options-and-account.patch](../apps/browser/patches-android/0371-backflow-android-access-options-and-account.patch) | No runtime record listed |
| iOS | **Partial** · Test nodes are gated by eligibility and private mode. Import and recovery across profile types have not been verified against desktop. | [AccessTestNodeViews.swift](../apps/ios/AegisApp/AccessTestNodeViews.swift) · [AccessTestNodeEditor.swift](../apps/ios/AegisApp/AccessTestNodeEditor.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-desktop-omnibox-permission-focus"></a>

### Desktop omnibox permission and focus restoration

| `desktop-omnibox-permission-focus` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Desktop permission and focus fixes are included in patches and release gates; native acceptance of this artifact is pending. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | No runtime record listed |
| Windows | **Source** · Desktop permission and focus fixes are included in patches and release gates; native acceptance of this artifact is pending. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | No runtime record listed |
| Android | **N/A** · Desktop address-bar focus and permission bubbles are separate from mobile controls. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | — |
| iOS | **N/A** · Desktop address-bar focus and permission bubbles are separate from mobile controls. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch) | — |

<a id="item-mac-site-content-language"></a>

### Per-site language and redirects

| `mac-site-content-language` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Build 381 checked French document and German subframe headers and the page language. | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | Native platform evidence · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · A Windows x64 build tested language and time zones on three sites. Redirects and all worker combinations still need coverage. | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | Native platform evidence · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| Android | **Source** · Build 425 verified 15 requests on the emulator with de-DE and a distinct user agent, including documents, dedicated, shared and service workers, redirects and cross-site restoration. | [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) | Android Emulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Main document headers, page locale, time zone and cross-site reset tested in the simulator. Dedicated workers and subrequests may retain the device language. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS Simulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-android-site-content-language"></a>

### Android Page Info site language

| `android-site-content-language` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **N/A** · Android Page Info entry only. See 58 and 68 for language and city settings. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | — |
| Windows | **N/A** · Android Page Info entry only. See 58 and 68 for language and city settings. | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | — |
| Android | **Source** · Android Page Info lets users set the site locale. See item 58 for network tests of documents, workers and control sites. | [0362-select-android-site-content-language.patch](../apps/browser/patches-android/0362-select-android-site-content-language.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) | Android Emulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **N/A** · Android Page Info entry only. See 58 and 68 for language and city settings. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | — |

<a id="item-mac-site-fingerprint-exceptions"></a>

### Exact-host fingerprint protection exceptions

| `mac-site-fingerprint-exceptions` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Older builds covered site exceptions and restart persistence. Current fingerprint tests do not establish parity across every worker. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [fingerprint_guard.cc](../apps/browser/overlay/third_party/blink/common/aegis/fingerprint_guard.cc) | Native platform evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · The desktop shield exposes per-site fingerprint protection modes. Cross-restart and cross-site Windows tests remain open. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) | No runtime record listed |
| Android | **Source** · The Android site settings panel supports the global default, a fixed value for this host, a new value per launch, and switching protection off for this host. | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) | Native platform evidence · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · The shield and settings offer global, fixed, per-launch and off. Choosing a city turns sampling off. Per-origin samples are separated between ordinary and private browsing. Coverage differs from desktop. | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [WebKitProtectionTests.swift](../apps/ios/Tests/AegisTests/WebKitProtectionTests.swift) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS Simulator evidence · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-mac-storage-partition"></a>

### Cross-site storage isolation

| `mac-storage-partition` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The release contract defines implementation and regression coverage for this platform. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-storage-partition-runtime.mjs](../apps/browser/scripts/verify-storage-partition-runtime.mjs) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Third-party cookies blocked by default, preserving existing preferences. Native isolation check pending. | [0737-windows-cookie-default.patch](../apps/browser/patches/0737-windows-cookie-default.patch) | No runtime record listed |
| Android | **Source** · Third-party cookies blocked by default, preserving existing preferences. | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) · [verify-storage-partition-runtime.mjs](../apps/browser/scripts/verify-storage-partition-runtime.mjs) | Android Emulator evidence · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) |
| iOS | **System** · WebKit manages partitioning. The nine-stage comparison is pending. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | No runtime record listed |

<a id="item-mac-web-battery"></a>

### Web battery privacy

| `mac-web-battery` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The release contract defines implementation and regression coverage for this platform. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [verify-web-battery-runtime.mjs](../apps/browser/scripts/verify-web-battery-runtime.mjs) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Follows the top-level site protection setting. Native verification pending. | [0736-windows-web-battery.patch](../apps/browser/patches/0736-windows-web-battery.patch) | No runtime record listed |
| Android | **Source** · On emulator build 428, the protected site could not read battery data. A site with a pre-existing exception returned valid values. | [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android Emulator evidence · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **System** · WebKit manages battery API exposure. The Blink toggle is unavailable. | [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | No runtime record listed |

<a id="item-mac-strict-site-proxy"></a>

### macOS strict site proxy and preconnect isolation

| `mac-strict-site-proxy` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The release contract defines implementation and regression coverage for this platform. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [access_strict_site_proxy_mac.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_strict_site_proxy_mac.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Eligible internal builds gate fixed HTTPS bindings, request ownership, preconnect, WebSockets and recovery. No complete Windows build validated. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0741-windows-strict-site-proxy.patch](../apps/browser/patches/0741-windows-strict-site-proxy.patch) · [0743-fix-strict-proxy-toolbar.patch](../apps/browser/patches/0743-fix-strict-proxy-toolbar.patch) | No runtime record listed |
| Android | **Partial** · Blocks direct prefetch and preconnect for account-proxied requests and ignores stale acknowledgements. No fixed desktop HTTPS binding. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [0424-android-protected-route-recovery.patch](../apps/browser/patches-android/0424-android-protected-route-recovery.patch) | No runtime record listed |
| iOS | **Partial** · Checks page, session and store ownership. Protected routes cannot probe directly while unavailable. WebKit does not implement the same fixed-node binding. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [AccessHostStoreCoordinator.swift](../apps/ios/AegisApp/AccessHostStoreCoordinator.swift) · [AccessSiteProxyToggleModel.swift](../apps/ios/AegisApp/AccessSiteProxyToggleModel.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-desktop-shield-site-protection"></a>

### Desktop shield risk status and site protection control

| `desktop-shield-site-protection` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The release contract defines implementation and regression coverage for this platform. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · The release contract defines implementation and regression coverage for this platform. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| Android | **Partial** · Site controls include exceptions, counters and details. Narrow layouts hide redundant shortcuts while respecting new manual choices. Full risk notices are unverified. | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0435-android-compact-adaptive-toolbar.patch](../apps/browser/patches-android/0435-android-compact-adaptive-toolbar.patch) · [0437-android-explicit-toolbar-choice.patch](../apps/browser/patches-android/0437-android-explicit-toolbar-choice.patch) | Android Emulator evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Simulator tests covered shortcuts, protection details and closing the tab at the start of its history. Desktop risk UI parity is unverified. | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift) | iOS Simulator evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-subscription-route"></a>

### Windows subscription nodes, site routing and sign-in

| `windows-subscription-route` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **N/A** · Windows subscription routes and sign-in UI only. See 21, 49 and 50 for cross-platform checks. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **Source** · The release contract defines implementation and regression coverage for this platform. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [link_subscription.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/link_subscription.cc) | No runtime record listed |
| Android | **N/A** · Windows subscription routes and sign-in UI only. See 21, 49 and 50 for cross-platform checks. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **N/A** · Windows subscription routes and sign-in UI only. See 21, 49 and 50 for cross-platform checks. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-desktop-settings-navigation"></a>

### Desktop settings navigation and downloads entry

| `desktop-settings-navigation` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Build 426 verified the downloads click handler and route assets. See the current report for navigation and return behavior. | [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [downloads_page.html.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.html.ts) · [downloads_page.ts](../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [settings_main.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.ts) · [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · The release contract defines implementation and regression coverage for this platform. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [settings_main.ts](../apps/browser/overlay/chrome/browser/resources/settings/settings_main/settings_main.ts) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Android | **N/A** · Desktop internal pages and navigation only. Mobile has separate controls and settings. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **N/A** · Desktop internal pages and navigation only. Mobile has separate controls and settings. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-desktop-internal-address-branding"></a>

### Desktop internal addresses, icons and branding

| `desktop-internal-address-branding` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The release contract defines implementation and regression coverage for this platform. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [desktop_icon.gni](../apps/browser/overlay/components/resources/gcsa_aegis/desktop_icon.gni) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · The release contract defines implementation and regression coverage for this platform. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [desktop_icon.gni](../apps/browser/overlay/components/resources/gcsa_aegis/desktop_icon.gni) | No runtime record listed |
| Android | **N/A** · Desktop internal pages and navigation only. Mobile has separate controls and settings. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| iOS | **N/A** · Desktop internal pages and navigation only. Mobile has separate controls and settings. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |

<a id="item-site-regional-formats"></a>

### Per-site city, language and time zone

| `site-regional-formats` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Previews 407–409 showed en-US and America/Los_Angeles for Los Angeles, including after restart. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | Native platform evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · A Windows x64 build tested language and time zones on three sites. Redirects and all worker combinations still need coverage. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | Native platform evidence · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) |
| Android | **Source** · On emulator build 425 Los Angeles selected en-US and America/Los_Angeles. A separate language override was also checked. | [0415-regional-city-language-tags-405.patch](../apps/browser/patches-android/0415-regional-city-language-tags-405.patch) · [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0004-site-formatting.patch](../apps/browser/patches-android/v8/0004-site-formatting.patch) · [0430-android-location-shortcut.patch](../apps/browser/patches-android/0430-android-location-shortcut.patch) | Android Emulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Main document headers, page locale, time zone and cross-site reset tested in the simulator. Dedicated workers and subrequests may retain the device language. | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [AccessHostRecoveryWebKitTests.swift](../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift) | iOS Simulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-location-sharing"></a>

### Per-site shared location and permissions

| `site-location-sharing` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Build 381 offers manual positions subject to the current document’s location permission. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0712-macos-site-geolocation-pin-permissions.patch](../apps/browser/patches/0712-macos-site-geolocation-pin-permissions.patch) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Desktop site permissions and selected coordinates are integrated. Branches checked without native Windows tests. | [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0712-macos-site-geolocation-pin-permissions.patch](../apps/browser/patches/0712-macos-site-geolocation-pin-permissions.patch) · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0735-windows-site-location-permissions.patch](../apps/browser/patches/0735-windows-site-location-permissions.patch) | No runtime record listed |
| Android | **Source** · Build 425 on the emulator covered editing, canceling, saving and restoring coordinates without automatically granting site or system permission. Pixel denial was checked on build 385 only. | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [0430-android-location-shortcut.patch](../apps/browser/patches-android/0430-android-location-shortcut.patch) | Native platform evidence · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · On Simulator 26.5, system denial returned error 1 despite a city preset. View invalidation was verified. Per-site native WebKit denial needs iOS 27. | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS Simulator evidence · [site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-offline-document-viewer"></a>

### Offline documents (text, Office, CSV)

| `offline-document-viewer` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Offline reader assets in build 426 match the source. Format coverage is based on actual rendering. | [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [file_preview.cc](../apps/browser/overlay/chrome/browser/aegis/file_preview.cc) · [0739-file-viewer-language.patch](../apps/browser/patches/0739-file-viewer-language.patch) | Native platform evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · The shared viewer passed eight assertions in Edge 158 on Windows. No equivalent run in the current Windows Aegis package was found. | [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) · [file_preview.cc](../apps/browser/overlay/chrome/browser/aegis/file_preview.cc) · [0739-file-viewer-language.patch](../apps/browser/patches/0739-file-viewer-language.patch) | Component only, full package unverified · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) |
| Android | **Source** · Shared Simplified Chinese, Traditional Chinese and English controls preserve filenames and content. Word and Excel tested. | [file-viewer.test.mjs](../apps/browser/tests/enhancements/file-viewer.test.mjs) · [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0405-offline-file-viewer-assets.patch](../apps/browser/patches-android/0405-offline-file-viewer-assets.patch) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) · [0420-file-viewer-language.patch](../apps/browser/patches-android/0420-file-viewer-language.patch) | Android Emulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · Shared Simplified Chinese, Traditional Chinese and English controls preserve filenames and content. Word and Excel tested. | [file-viewer.test.mjs](../apps/browser/tests/enhancements/file-viewer.test.mjs) · [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewTests.swift](../apps/ios/Tests/AegisTests/FilePreviewTests.swift) · [viewer.js](../apps/browser/overlay/chrome/browser/resources/aegis/file_viewer/viewer.js) | iOS Simulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-file-open-and-handoff"></a>

### Open files, download previews, PDF, images and system handoff

| `file-open-and-handoff` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Older builds covered file selection, downloads, drag and drop and external application prompts. See this round’s format checks separately. System handoff still needs full coverage. | [verify-file-viewer-resources.py](../apps/browser/scripts/verify-file-viewer-resources.py) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) | Native platform evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · The standalone Windows file router passed 17 cases. Ctrl+O, drop and download entry points are untested in the full package. | [0721-desktop-file-preview.patch](../apps/browser/patches/0721-desktop-file-preview.patch) | Component only, full package unverified · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) |
| Android | **Source** · Includes the system picker, content grants, PDF paging and external apps. | [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0408-offer-external-file-fallback-400.patch](../apps/browser/patches-android/0408-offer-external-file-fallback-400.patch) · [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) | Android Emulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · Checked the picker, external text, downloaded Word documents, share claims and expiration. PDF and images use system preview. | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) · [FilePreviewUITests.swift](../apps/ios/Tests/AegisUITests/FilePreviewUITests.swift) | iOS Simulator evidence · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-site-user-agent"></a>

### Custom per-site User Agent

| `site-user-agent` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Saves and resets a per-host identifier. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [aegis_service.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service.cc) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Shares desktop navigation and renderer support. | [aegis_toolbar_button.cc](../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [0677-site-environment-engine.patch](../apps/browser/patches/0677-site-environment-engine.patch) · [0738-worker-site-headers.patch](../apps/browser/patches/0738-worker-site-headers.patch) | No runtime record listed |
| Android | **Source** · Build 425 verified 15 requests on the emulator with de-DE and a distinct user agent, including documents, dedicated, shared and service workers, redirects and cross-site restoration. | [0416-site-controls-tabs.patch](../apps/browser/patches-android/0416-site-controls-tabs.patch) · [0419-worker-site-headers.patch](../apps/browser/patches-android/0419-worker-site-headers.patch) · [verify-worker-site-headers.py](../apps/browser/scripts/verify-worker-site-headers.py) · [0418-site-identity-and-tools.patch](../apps/browser/patches-android/0418-site-identity-and-tools.patch) | Android Emulator evidence · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Per origin. Main requests, page scripts and reset across redirects tested. Workers and all subrequests remain unverified. | [SiteEnvironmentControls.swift](../apps/ios/AegisApp/SiteEnvironmentControls.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS Simulator evidence · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-protected-media-drm"></a>

### Protected media and DRM licenses

| `protected-media-drm` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Partial** · Widevine distribution and protected playback are unverified. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |
| Windows | **Partial** · Widevine distribution and protected playback are unverified. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |
| Android | **System** · MediaDrm license and playback need a supported device. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |
| iOS | **System** · Uses Apple platform media. Protected services are unverified. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |

<a id="item-browser-passkeys"></a>

### Web passkeys, biometrics and conditional autofill

| `browser-passkeys` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Partial** · Team identity is configured. Registration and signature checks need a signed build. | [0707-configure-macos-webauthn-team.patch](../apps/browser/patches/0707-configure-macos-webauthn-team.patch) | No runtime record listed |
| Windows | **System** · Uses Windows WebAuthn. Registration, autofill and server verification have not been exercised on this Windows build. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |
| Android | **Partial** · Historical Pixel 9 Pro Fold testing reached a conditional request. Registration and server verification did not complete. Autofill is unproven. | [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | Native platform evidence · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) |
| iOS | **System** · Depends on WebKit and credential providers. Device login signatures are unverified. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |

<a id="item-web-app-home-screen"></a>

### Web app inspection, installation and standalone launch

| `web-app-home-screen` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Desktop Chromium provides web apps. Installation was not retested. | [devtools-mcp.mjs](../prototypes/browser-agent-v2/src/devtools-mcp.mjs) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Desktop Chromium provides web apps. Installation was not retested. | [devtools-mcp.mjs](../prototypes/browser-agent-v2/src/devtools-mcp.mjs) | No runtime record listed |
| Android | **Partial** · Earlier emulator testing covered home screen shortcuts but produced no standalone WebAPK. | [android-web-app-mcp.mjs](../prototypes/browser-agent-v2/src/android-web-app-mcp.mjs) | No runtime record listed |
| iOS | **Partial** · Aegis can save, manage and open web apps. System home screen installation and standalone processes are unverified. | [MobileDevToolsView.swift](../apps/ios/AegisApp/MobileDevToolsView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) · [WebApplicationsView.swift](../apps/ios/AegisApp/WebApplicationsView.swift) · [BrowserWindowStore.swift](../apps/ios/BrowserKit/BrowserWindowStore.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-scheduled-site-monitors"></a>

### Scheduled checks, change alerts and resumption

| `scheduled-site-monitors` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Price, inventory, page changes and URL checks are integrated. Notifications need platform testing. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Price, inventory, page changes and URL checks are integrated. Notifications need platform testing. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [agent_monitor_scheduler.cc](../apps/browser/overlay/chrome/browser/aegis/agent/agent_monitor_scheduler.cc) | No runtime record listed |
| Android | **Partial** · Monitor state and restore code exist. Scheduling, notifications and restoration need testing on this build. | [aegis_agent_service.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_service.cc) · [0105-fix-agent-android-broker-and-scheduled-state.patch](../apps/browser/patches-android/0105-fix-agent-android-broker-and-scheduled-state.patch) · [0107-fix-agent-restore-enabled-monitors-at-startup.patch](../apps/browser/patches-android/0107-fix-agent-restore-enabled-monitors-at-startup.patch) | No runtime record listed |
| iOS | **Partial** · Regular windows support multiple saved tab checks, pause, resume, deletion and optional notifications. Checks pause in private mode or the background. Resume manually after restart. Notification delivery and background scheduling remain unverified. | [ForegroundPageWatch.swift](../apps/ios/BrowserKit/ForegroundPageWatch.swift) · [BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift) · [PortableFeatureTests.swift](../apps/ios/Tests/AegisTests/PortableFeatureTests.swift) · [AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | iOS Simulator evidence · [local-parity-2026-12-14.zh-CN.md](../docs/audit/local-parity-2026-12-14.zh-CN.md) · [worker-watch-viewer-2026-12-14.zh-CN.md](../docs/audit/worker-watch-viewer-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-ocr-service-choice"></a>

### OCR service selection and upload approval

| `ocr-service-choice` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Supports local OCR and confirmed server processing. The service address requires configuration. | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [aegis_capture_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_capture_handler.cc) | Native platform evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · Supports local OCR and confirmed server processing. The service address requires configuration. | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [aegis_capture_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_capture_handler.cc) | No runtime record listed |
| Android | **Source** · Local, custom and preconfigured services are selectable. | [webpage_capture.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture.cc) · [0341-image-ocr-settings-322.patch](../apps/browser/patches-android/0341-image-ocr-settings-322.patch) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · Mode selection, endpoint validation and persistence after restart tested. No files were sent to a remote service. | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [WebpageCaptureView.swift](../apps/ios/AegisApp/WebpageCaptureView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | iOS Simulator evidence · [cross-session-parity-2026-12-14.zh-CN.md](../docs/audit/cross-session-parity-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-model-provider-formats"></a>

### External model API formats

| `model-provider-formats` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · OpenAI-compatible, Anthropic and Gemini protocols. No live acceptance across all three services. | [model_provider_policy.h](../apps/browser/overlay/chrome/browser/aegis/model_provider_policy.h) · [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Source** · OpenAI-compatible, Anthropic and Gemini protocols. No live acceptance across all three services. | [model_provider_policy.h](../apps/browser/overlay/chrome/browser/aegis/model_provider_policy.h) · [model_provider_client.cc](../apps/browser/overlay/chrome/browser/aegis/model_provider_client.cc) | No runtime record listed |
| Android | **Source** · OpenAI-compatible, Anthropic and Gemini protocols. No live acceptance across all three services. | [0055-feat-aegis-support-compatible-model-APIs.patch](../apps/browser/patches-android/0055-feat-aegis-support-compatible-model-APIs.patch) | Android Emulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Source** · OpenAI-compatible, Anthropic and Gemini protocols. No live acceptance across all three services. | [ModelClient.swift](../apps/ios/AgentKit/ModelClient.swift) · [ModelStreamDecoder.swift](../apps/ios/AgentKit/ModelStreamDecoder.swift) | iOS Simulator evidence · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-private-profile-isolation"></a>

### Private browsing services and data isolation

| `private-profile-isolation` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Partial** · Separate services for regular and private profiles. Recheck private controls, credentials, scripts and disposal. | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) | Component only, full package unverified · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| Windows | **Partial** · Separate services for regular and private profiles. Recheck private controls, credentials, scripts and disposal. | [aegis_service_factory.cc](../apps/browser/overlay/chrome/browser/aegis/aegis_service_factory.cc) | No runtime record listed |
| Android | **Partial** · On emulator build 412 a regular script did not execute in an incognito tab. Credentials, services and cleanup require separate checks. | [0079-feat-aegis-isolate-primary-incognito-profiles.patch](../apps/browser/patches-android/0079-feat-aegis-isolate-primary-incognito-profiles.patch) | Android Emulator evidence · [android-userjs-parity-2026-12-14.zh-CN.md](../docs/audit/android-userjs-parity-2026-12-14.zh-CN.md) · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |
| iOS | **Partial** · Regular and private website data use separate stores. Shared diagnostics suppress destinations and relay addresses. Times and event types remain in a common log. | [BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [AccessDiagnosticLog.swift](../apps/ios/AccessKit/AccessDiagnosticLog.swift) · [BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) | iOS Simulator evidence · [feature-review-80-2026-12-14.zh-CN.md](../docs/audit/feature-review-80-2026-12-14.zh-CN.md) · [v11-platform-acceptance-2026-12-14.zh-CN.md](../docs/audit/v11-platform-acceptance-2026-12-14.zh-CN.md) |

<a id="item-windows-installer-progress"></a>

### Windows installation, repair and uninstall progress

| `windows-installer-progress` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Not ported** · This contract is scoped to Windows and does not register the same implementation here. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| Windows | **Source** · The installer reports progress, supports same-version repair and verifies the bundled subscription core and license by digest. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis_install_progress.h](../apps/browser/overlay/chrome/installer/aegis_install_progress.h) · [aegis_launch_policy.h](../apps/browser/overlay/chrome/installer/setup/aegis_launch_policy.h) · [windows-link-installer_test.py](../apps/browser/scripts/windows-link-installer_test.py) · [windows-installer.zh-CN.md](../docs/windows-installer.zh-CN.md) | No runtime record listed |
| Android | **Not ported** · This contract is scoped to Windows and does not register the same implementation here. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| iOS | **Not ported** · This contract is scoped to Windows and does not register the same implementation here. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |

<a id="item-windows-mp4-playback"></a>

### Fragmented MP4 playback with H.264 and AAC on Windows

| `windows-mp4-playback` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Not ported** · This contract is scoped to Windows and does not register the same implementation here. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| Windows | **Source** · The Windows build enables H.264 and AAC. The regression checks MediaSource playback to the end and verifies audio and video decoding. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) · [aegis-windows.gn](../apps/browser/args/aegis-windows.gn) · [windows-mp4.mjs](../apps/browser/tests/media/windows-mp4.mjs) | No runtime record listed |
| Android | **Not ported** · This contract is scoped to Windows and does not register the same implementation here. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| iOS | **Not ported** · This contract is scoped to Windows and does not register the same implementation here. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |

<a id="item-platform-media-decoders"></a>

### System H.264 and AAC decoding

| `platform-media-decoders` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Uses VideoToolbox and AudioToolbox. | [aegis-release.gn](../apps/browser/args/aegis-release.gn) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) · [0709-macos-native-media-decoders.patch](../apps/browser/patches/0709-macos-native-media-decoders.patch) | No runtime record listed |
| Windows | **Source** · Uses Windows media components. | [aegis-windows.gn](../apps/browser/args/aegis-windows.gn) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) · [0710-use-windows-system-media-codecs.patch](../apps/browser/patches/0710-use-windows-system-media-codecs.patch) | No runtime record listed |
| Android | **Source** · Uses MediaCodec within the capabilities of the device. | [aegis-android.gn](../apps/browser/args/aegis-android.gn) · [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) | No runtime record listed |
| iOS | **System** · Playback uses WebKit and the system media frameworks. | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |

<a id="item-macos-passkey-keychain"></a>

### macOS passkey keychain access

| `macos-passkey-keychain` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Configures the application identifier and keychain group for the signing team. | [0707-configure-macos-webauthn-team.patch](../apps/browser/patches/0707-configure-macos-webauthn-team.patch) · [macos-dmg.py](../scripts/release/macos-dmg.py) | No runtime record listed |
| Windows | **System** · Windows uses its system authenticator. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |
| Android | **System** · Android uses its system credential provider. | [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | No runtime record listed |
| iOS | **System** · iOS requests system authentication through WebKit. | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |

<a id="item-android-credential-manager"></a>

### Android web passkeys and credential selection

| `android-credential-manager` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **System** · macOS uses system authentication and Keychain. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |
| Windows | **System** · Windows uses system WebAuthn. | [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |
| Android | **Source** · Browser requests use the system credential provider. Distribution depends on package signing and provider registration. | [0395-integrate-validated-site-settings.patch](../apps/browser/patches-android/0395-integrate-validated-site-settings.patch) · [android-site-fingerprint-passkeys-2026-12-10.zh-CN.md](../docs/audit/android-site-fingerprint-passkeys-2026-12-10.zh-CN.md) | No runtime record listed |
| iOS | **System** · WebKit requests iOS system authentication. | [BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md) | No runtime record listed |

<a id="item-offline-file-preview"></a>

### Offline file preview and safe opening

| `offline-file-preview` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · Local documents open in an isolated viewer. Read access is limited to the requesting tab and document. | [aegis_file_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_file_handler.cc) · [enhancement_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_browsertest.cc) | No runtime record listed |
| Windows | **Source** · Local documents open in an isolated viewer. Read access is limited to the requesting tab and document. | [aegis_file_handler.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_file_handler.cc) · [enhancement_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/enhancements/enhancement_browsertest.cc) | No runtime record listed |
| Android | **Source** · The file picker and downloads list open local documents. An isolated service renders PDFs. | [0404-open-local-documents-android.patch](../apps/browser/patches-android/0404-open-local-documents-android.patch) · [0408-offer-external-file-fallback-400.patch](../apps/browser/patches-android/0408-offer-external-file-fallback-400.patch) · [0410-localize-pdf-pagination-402.patch](../apps/browser/patches-android/0410-localize-pdf-pagination-402.patch) | No runtime record listed |
| iOS | **Source** · The local reader uses WebKit and opens RTF with system preview. iPhone Simulator tests covered rendering, external files, the picker and shared files. | [FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift) | iOS Simulator evidence · [offline-file-preview-2026-12-13.zh-CN.md](../docs/audit/offline-file-preview-2026-12-13.zh-CN.md) |

<a id="item-desktop-assistant-workpage"></a>

### Desktop assistant work page and long session recovery

| `desktop-assistant-workpage` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The desktop assistant supports page actions and session recovery. Input, permission expiry and duplicate action prevention still need verification in an installed release build. | [workpage-input.ts](../apps/assistant/src/browser/workpage-input.ts) · [pending-continuation.ts](../apps/assistant/src/host/pending-continuation.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| Windows | **Source** · The desktop assistant supports page actions and session recovery. Input, permission expiry and duplicate action prevention still need verification in an installed release build. | [workpage-input.ts](../apps/assistant/src/browser/workpage-input.ts) · [pending-continuation.ts](../apps/assistant/src/host/pending-continuation.ts) · [release-feature-contract.json](../apps/browser/release-feature-contract.json) | No runtime record listed |
| Android | **N/A** · This entry covers the desktop assistant’s dedicated work page. Mobile page actions are tracked under Agent page actions. | [aegis_actor_bridge.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_actor_bridge.cc) | — |
| iOS | **N/A** · This entry covers the desktop assistant’s dedicated work page. Mobile page actions are tracked under Agent page actions. | [BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift) | — |

<a id="item-kAegisLegacyTaskPanel"></a>

### Legacy task panel

| `kAegisLegacyTaskPanel` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The legacy task panel remains enabled by default. | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | No runtime record listed |
| Windows | **Source** · The legacy task panel is off by default. The x64 installer includes the assistant. | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | No runtime record listed |
| Android | **N/A** · This flag only controls the legacy desktop task panel. | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | — |
| iOS | **N/A** · This flag only controls the legacy desktop task panel. | [features.cc](../apps/browser/overlay/chrome/common/aegis/features.cc) · [aegis_agent_ui.cc](../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.cc) | — |

<a id="item-desktop-page-translation"></a>

### Desktop page translation and original text restoration

| `desktop-page-translation` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **Source** · The context menu offers a single translation command on regular pages and hides it on internal pages. Readers can restore the original text in the same tab. | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | No runtime record listed |
| Windows | **Source** · The context menu offers a single translation command on regular pages and hides it on internal pages. Readers can restore the original text in the same tab. | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | No runtime record listed |
| Android | **N/A** · Android uses the page menu. Desktop context menu tests do not apply. | [0518-android-page-translation-methods.patch](../apps/browser/patches-android/0518-android-page-translation-methods.patch) · [android-interface.test.mjs](../apps/browser/tests/enhancements/android-interface.test.mjs) | — |
| iOS | **N/A** · iOS uses WebKit and native menus. Its tests cover restoring the original text and remembering the default method. | [PageTranslationView.swift](../apps/ios/AegisApp/PageTranslationView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | — |

<a id="item-android-page-translation"></a>

### Android page translation preferences and consent

| `android-page-translation` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **N/A** · Desktop browsers have separate page translation checks. The Android menu and preference migration tests apply only to the APK. | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | — |
| Windows | **N/A** · Desktop browsers have separate page translation checks. The Android menu and preference migration tests apply only to the APK. | [webpage_capture_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/webpage_capture_browsertest.cc) · [aegis_agent_browsertest.cc](../apps/browser/overlay/chrome/browser/aegis/agent/aegis_agent_browsertest.cc) · [reading-workspace_test.mjs](../apps/browser/scripts/reading-workspace_test.mjs) | — |
| Android | **Source** · The page menu and settings offer on-device, AI and Google translation. A one-time choice preserves the default. Sending text to a model requires confirmation. | [0518-android-page-translation-methods.patch](../apps/browser/patches-android/0518-android-page-translation-methods.patch) · [android-interface.test.mjs](../apps/browser/tests/enhancements/android-interface.test.mjs) | Android Emulator evidence · [android-page-translation-2026-12-23.zh-CN.md](../docs/audit/android-page-translation-2026-12-23.zh-CN.md) |
| iOS | **N/A** · iOS uses WebKit and native menus. Its tests cover restoring the original text and remembering the default method. | [PageTranslationView.swift](../apps/ios/AegisApp/PageTranslationView.swift) · [AegisUITests.swift](../apps/ios/Tests/AegisUITests/AegisUITests.swift) | — |

<a id="item-android-link-account-sync"></a>

### Android account sync and local password store

| `android-link-account-sync` | Implementation and verification by platform | Source | Validation evidence |
| --- | --- | --- | --- |
| macOS | **N/A** · Desktop account and profile sync has its own checks. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Windows | **N/A** · Desktop account and profile sync has its own checks. | [release-feature-contract.json](../apps/browser/release-feature-contract.json) | — |
| Android | **Source** · Verify first run, avatar access, account switching, cross-device settings and the Android Keystore password store on the same release-signed build. | [0527-android-link-first-run.patch](../apps/browser/patches-android/0527-android-link-first-run.patch) · [0535-android-link-password-vault.patch](../apps/browser/patches-android/0535-android-link-password-vault.patch) · [0537-android-profile-password-store.patch](../apps/browser/patches-android/0537-android-profile-password-store.patch) · [0538-android-link-shared-settings.patch](../apps/browser/patches-android/0538-android-link-shared-settings.patch) · [0541-android-link-settings-field-handling.patch](../apps/browser/patches-android/0541-android-link-settings-field-handling.patch) · [android-link-sync.zh-CN.md](../docs/acceptance/android-link-sync.zh-CN.md) | No runtime record listed |
| iOS | **N/A** · iOS account sync is checked separately. | [LinkBookmarkSync.swift](../apps/ios/AegisApp/LinkBookmarkSync.swift) | — |

Maintenance: edit the JSON, run `node scripts/check-platform-features.mjs --write` to generate all three pages, then run `node scripts/check-platform-features.mjs`. A new release-contract feature fails repository checks until every platform has a recorded status and explanation.
