# Feature comparison across four platforms

[简体中文](platform-features.zh-CN.md) · [繁體中文](platform-features.zh-TW.md) · [English](platform-features.en.md) · [JSON](platform-features.json)

This catalog describes the current working tree and does not establish release eligibility. Validation scope is recorded per feature; consult its linked report for exact tests and unverified items. Source integration, Simulator results and physical-device acceptance are recorded separately.

Source: supported by source or the product contract. Partial: defined differences remain. Not ported: unavailable in this port. System: managed by the platform. The JSON records the reasons, source paths and validation state for all four platforms.

| Feature | macOS | Windows | Android | iOS |
| --- | --- | --- | --- | --- |
| Master control and persistence | Source | Source | Source | Partial |
| Tracker blocking | Source | Source | Source | Partial |
| Phishing warning | Source | Source | Source | Partial |
| Fingerprint protection | Source | Source | Source | Partial |
| Mining protection | Source | Source | Source | Partial |
| Bytecode inspection | Source | Source | Source | Not ported |
| Filter list updates | Source | Source | Source | Partial |
| Link cleanup | Source | Source | Source | Source |
| Cookie cleanup | Source | Source | Source | Partial |
| CNAME detection | Source | Source | Source | Not ported |
| Bounce tracking protection | Source | Source | Source | System |
| Policy execution | Source | Source | Source | Partial |
| Privacy AI | Source | Source | Source | Partial |
| AI permissions | Source | Source | Source | Partial |
| Browser agent and private data isolation | Source | Source | Source | Partial |
| Agent page actions | Source | Source | Source | Partial |
| Agent browser tools | Source | Source | Source | Partial |
| WebMCP experiment disabled | Source | Source | Source | Not ported |
| Agent workflows | Source | Source | Source | Partial |
| Transaction experiment disabled | Source | Source | Source | Not ported |
| Network access rules and permissions | Source | Source | Source | Partial |
| Profile and restart compatibility | Source | Source | Source | Partial |
| Updates, integrity and recovery | Source | Source | Source | System |
| Mac manual and Sparkle updates | Source | Not ported | Not ported | System |
| Aegis Link desktop accounts and profile sync | Source | Source | Not ported | Not ported |
| Desktop mouse gestures | Source | Source | Not ported | Not ported |
| Search, home page and startup | Source | Source | Source | Source |
| Page display and site permissions | Source | Source | Source | Partial |
| Site storage management | Source | Source | Source | Source |
| Bookmarks and history | Source | Source | Source | Source |
| Tabs, windows and workspaces | Source | Source | Source | Partial |
| HTTP downloads and integrity | Source | Source | Source | Source |
| Metalink and mirrors | Source | Source | Source | Partial |
| Download network and size limits | Partial | Partial | Partial | Source |
| BitTorrent and magnet downloads | Source | Source | Source | Not ported |
| Reading library and notes | Partial | Partial | Partial | Source |
| Reading translation and comparison | Partial | Partial | Partial | Partial |
| PDF text-layer notes | Partial | Partial | Partial | Partial |
| Foreground page change checks | Source | Source | Source | Partial |
| Third-party extension installation | Source | Source | Source | Not ported |
| Cross-device sync | Not ported | Not ported | Not ported | Not ported |
| Default browser and language | Source | Source | Source | System |
| WebKit system hardening | Not ported | Not ported | Not ported | Partial |
| Per-site website enhancements | Partial | Source | Not ported | Partial |
| User scripts and AI drafts | Partial | Source | Not ported | Partial |
| Built-in Markdown reader | Partial | Source | Not ported | Partial |
| Unified settings and legacy routes | Source | Source | Source | Source |
| P01 control protocol and two-hop TLS transport | Source | Not ported | Not ported | Not ported |
| Mac site proxy session and recovery | Source | Not ported | Not ported | Partial |
| Mac account nodes, quota and sign-out isolation | Source | Not ported | Not ported | Partial |
| Mac local core diagnostic privacy and sharing | Source | Not ported | Not ported | Not ported |
| Windows uninstall prompt localization | Not ported | Source | Not ported | Not ported |
| Full-page capture and image OCR | Source | Source | Source | Source |
| DevTools and MCP connection isolation | Source | Source | Source | Partial |
| Windows account, local core and diagnostic sharing | Not ported | Source | Not ported | Not ported |
| Mac internal Access Options | Source | Not ported | Not ported | Not ported |
| Desktop omnibox permission and focus restoration | Source | Source | Not ported | Not ported |
| macOS per-site language and redirects | Source | Source | Source | Partial |
| Android Page Info site language | Partial | Partial | Source | Partial |
| macOS exact-host fingerprint protection exceptions | Source | Source | Source | Partial |
| macOS cross-site storage isolation | Source | Not ported | Not ported | Not ported |
| macOS web battery privacy | Source | Not ported | Not ported | Not ported |
| macOS strict site proxy and preconnect isolation | Source | Not ported | Not ported | Not ported |
| Desktop shield risk status and site protection control | Source | Source | Not ported | Partial |
| Windows subscription nodes, site routing and sign-in | Not ported | Source | Not ported | Not ported |
| Desktop settings navigation and downloads entry | Source | Source | Not ported | Not ported |
| Desktop internal addresses, icons and branding | Source | Source | Not ported | Not ported |
| Per-site city, language and time zone | Source | Source | Source | Partial |
| Per-site shared location and permissions | Source | Partial | Source | Partial |
| Windows installation, repair and uninstall progress | Not ported | Source | Not ported | Not ported |
| Fragmented MP4 playback with H.264 and AAC on Windows | Not ported | Source | Not ported | Not ported |
| System H.264 and AAC decoding | Source | Source | Source | System |
| macOS passkey keychain access | Source | System | System | System |
| Android web passkeys and credential selection | System | System | Source | System |
| Offline file preview and safe opening | Source | Source | Source | Source |

## iOS scope and evidence

### Master control and persistence

`kAegisEnabled` — Separate protection options; no equivalent Chromium master switch.

Source：[apps/ios/AegisApp/BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Tracker blocking

`kAegisTrackerBlocking` — WebKit content rules filter ads and trackers with different rule syntax coverage.

Source：[apps/ios/BrowserKit/ContentFilterCompiler.swift](../apps/ios/BrowserKit/ContentFilterCompiler.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Phishing warning

`kAegisPhishInterstitial` — Signed local host snapshot, PSL URL checks, bounded structure observation and a native warning. Structure checks start after loading; no real-time threat query.

Source：[apps/ios/BrowserKit/NavigationPolicy.swift](../apps/ios/BrowserKit/NavigationPolicy.swift) · [apps/ios/BrowserKit/PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [apps/ios/AegisPolicyKit/RegisteredDomain.swift](../apps/ios/AegisPolicyKit/RegisteredDomain.swift)

iOS Simulator evidence：[docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md)

### Fingerprint protection

`kAegisFingerprintGuard` — Independent known fingerprint resource rules and optional page API limits. Workers can bypass them; engine-level noise is not ported.

Source：[apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [apps/ios/BrowserKit/SecurityRules.swift](../apps/ios/BrowserKit/SecurityRules.swift) · [apps/ios/BrowserKit/PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift)

iOS Simulator evidence：[docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md)

### Mining protection

`kAegisMinerGuard` — Independent blocking of known mining host resources. Worker/WASM combinations only produce notices, without claiming unknown miner detection.

Source：[apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [apps/ios/BrowserKit/SecurityRules.swift](../apps/ios/BrowserKit/SecurityRules.swift) · [apps/ios/BrowserKit/PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift)

iOS Simulator evidence：[docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md)

### Bytecode inspection

`kAegisBytecodeShadow` — System WebKit does not use this project's V8 bytecode inspection patches.

Source：[apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift)

Runtime acceptance not completed for this item in this work。

### Filter list updates

`kAegisFilterListUpdater` — Manual updates and optional foreground checks; no background schedule guarantee.

Source：[apps/ios/BrowserKit/BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Link cleanup

`kAegisLinkSanitize` — Configurable tracking parameter cleanup; credentialed URLs remain blocked.

Source：[apps/ios/BrowserKit/NavigationPolicy.swift](../apps/ios/BrowserKit/NavigationPolicy.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Cookie cleanup

`kAegisCookieJanitor` — Per-site and full clearing; automatic cookie cleanup policies are not ported.

Source：[apps/ios/AegisApp/BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### CNAME detection

`kAegisCnameUncloak` — Chromium network-layer CNAME detection is not ported.

Source：[apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift)

Runtime acceptance not completed for this item in this work。

### Bounce tracking protection

`kAegisBounceTracking` — Handled by WebKit tracking protection; no separate Aegis bounce tracking module.

Source：[apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift)

Runtime acceptance not completed for this item in this work。

### Policy execution

`kAegisPolicyWorker` — Swift policies, capability tokens and source checks use a different execution architecture.

Source：[apps/ios/AgentKit/AgentBroker.swift](../apps/ios/AgentKit/AgentBroker.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Privacy AI

`kAegisPrivacyAi` — Redaction and preview before sending; no bundled on-device inference model.

Source：[apps/ios/AegisPolicyKit/PIIScanner.swift](../apps/ios/AegisPolicyKit/PIIScanner.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### AI permissions

`kAegisAiControl` — Separate read, send and execution confirmations bound to window, mode and sources.

Source：[apps/ios/AgentKit/BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Browser agent and private data isolation

`kAegisAgent` — Page reading, comparison, task saving and limited browser operations; not all desktop tools.

Source：[apps/ios/AegisApp/PageAssistantView.swift](../apps/ios/AegisApp/PageAssistantView.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Agent page actions

`kAegisAgentPageActions` — Fixed scroll and navigation operations; no automatic form filling, sign-in or payment.

Source：[apps/ios/AgentKit/BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift)

Runtime acceptance not completed for this item in this work。

### Agent browser tools

`kAegisAgentBrowserTools` — Confirmed grouping, workspaces, user-supplied URLs, reload and close operations.

Source：[apps/ios/AgentKit/BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### WebMCP experiment disabled

`kAegisAgentWebMcp` — WebMCP is not integrated and has no nonfunctional enable switch.

Source：[apps/ios/AegisApp/BrowserOperationsView.swift](../apps/ios/AegisApp/BrowserOperationsView.swift)

Runtime acceptance not completed for this item in this work。

### Agent workflows

`kAegisAgentWorkflows` — Existing workflows plus foreground page-change checks; background scheduling is not ported.

Source：[apps/ios/BrowserKit/ForegroundPageWatch.swift](../apps/ios/BrowserKit/ForegroundPageWatch.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Transaction experiment disabled

`kAegisAgentTransactionPilot` — No transaction execution interface; users complete purchases.

Source：[apps/ios/AgentKit/BrowserOperations.swift](../apps/ios/AgentKit/BrowserOperations.swift)

Runtime acceptance not completed for this item in this work。

### Network access rules and permissions

`aegis-access` — Keeps per-origin display, script, camera and microphone settings; AccessKit also covers loopback HTTP/HTTPS inbound, reality_vision outbound contracts, and ProxyConfiguration wiring. This round records Simulator unit/UI coverage only (I1–I9 and REALITY ±); physical device and TestFlight remain NOT_RUN. Not a full Chromium Access routing port, and unit green is not a product five-step PASS.

Source：[apps/ios/BrowserKit/BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [apps/ios/AccessKit/AccessInboundTransport.swift](../apps/ios/AccessKit/AccessInboundTransport.swift) · [apps/ios/AccessKit/AccessHTTPRealityPath.swift](../apps/ios/AccessKit/AccessHTTPRealityPath.swift) · [apps/ios/AccessKit/AccessHTTPSRealityPath.swift](../apps/ios/AccessKit/AccessHTTPSRealityPath.swift) · [apps/ios/AccessKit/AccessProxyConfigurationApplicator.swift](../apps/ios/AccessKit/AccessProxyConfigurationApplicator.swift) · [apps/ios/AccessKit/AccessRealityVisionOutboundConfigBuilder.swift](../apps/ios/AccessKit/AccessRealityVisionOutboundConfigBuilder.swift)

iOS Simulator evidence：[docs/audit/ios-access-simulator-evidence-2026-11-08.md](../docs/audit/ios-access-simulator-evidence-2026-11-08.md)

### Profile and restart compatibility

`profile-compatibility` — Normal tab restoration, private isolation, encrypted items and legacy download records; independent formats.

Source：[apps/ios/AegisApp/AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Updates, integrity and recovery

`release-update` — Installation and updates depend on iOS distribution eligibility; no desktop-style updater.

Source：[apps/ios/AegisApp/Info.plist](../apps/ios/AegisApp/Info.plist)

Runtime acceptance not completed for this item in this work。

### Mac manual and Sparkle updates

`macos-sparkle-update` — iOS installation and updates follow the system distribution flow.

Source：[apps/ios/AegisApp/Info.plist](../apps/ios/AegisApp/Info.plist) · [apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Aegis Link desktop accounts and profile sync

`aegis-link-desktop-sync` — The current Aegis Link account and profile sync release scope covers Mac and Windows.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Desktop mouse gestures

`MouseGestures` — Uses touch and system navigation; desktop right-button gestures are not ported.

Source：[apps/ios/BrowserKit/BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift)

Runtime acceptance not completed for this item in this work。

### Search, home page and startup

`search-home-startup` — Select, remove and restore search engines; an empty list permits direct addresses only. Supports custom HTTPS templates, a home page and regular-tab restore.

Source：[apps/ios/BrowserKit/BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md) · [docs/audit/ios-search-engines-2026-10-11.zh-CN.md](../docs/audit/ios-search-engines-2026-10-11.zh-CN.md)

### Page display and site permissions

`site-display-permissions` — Global and per-origin zoom, desktop mode, JavaScript and camera/microphone ask or deny; no silent grants.

Source：[apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Site storage management

`site-storage` — Clear normal cookies, cache and storage per site after closing normal tabs across windows.

Source：[apps/ios/AegisApp/BrowserPreferenceViews.swift](../apps/ios/AegisApp/BrowserPreferenceViews.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Bookmarks and history

`bookmarks-history` — Bookmark management and history search; private browsing keeps no history and saving requires confirmation.

Source：[apps/ios/BrowserKit/BrowserDataStore.swift](../apps/ios/BrowserKit/BrowserDataStore.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Tabs, windows and workspaces

`tabs-windows-workspaces` — Tab groups, normal window restoration and iPad multiwindow support; private tabs do not survive relaunch.

Source：[apps/ios/BrowserKit/BrowserWindowStore.swift](../apps/ios/BrowserKit/BrowserWindowStore.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### HTTP downloads and integrity

`http-downloads` — System background HTTP downloads, pause/resume, hashing, export and recycle bin.

Source：[apps/ios/BrowserKit/DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Metalink and mirrors

`metalink-mirrors` — Metalink import, sequential mirror failover and SHA checks; no merged mirror chunks.

Source：[apps/ios/BrowserKit/DownloadPlan.swift](../apps/ios/BrowserKit/DownloadPlan.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Download network and size limits

`download-network-limits` — New tasks capture network policies and size limits; resumes keep their original rules.

Source：[apps/ios/BrowserKit/DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### BitTorrent and magnet downloads

`torrent-magnet` — Requires an iOS-specific transfer backend and background scheduling design; not ported in this work.

Source：[apps/ios/BrowserKit/DownloadManager.swift](../apps/ios/BrowserKit/DownloadManager.swift)

Runtime acceptance not completed for this item in this work。

### Reading library and notes

`reading-library` — Explicit text capture, local AES-GCM storage, quote highlighting, notes, search, archiving and export.

Source：[apps/ios/BrowserKit/ReadingLibrary.swift](../apps/ios/BrowserKit/ReadingLibrary.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Reading translation and comparison

`reading-translation` — Translate page text after a redacted preview; side by side on iPad and stacked on iPhone, persisted only on save.

Source：[apps/ios/AegisApp/ReadingLibraryView.swift](../apps/ios/AegisApp/ReadingLibraryView.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### PDF text-layer notes

`pdf-text-notes` — Import text from a selected page of a local PDF; no OCR or PDF model upload.

Source：[apps/ios/BrowserKit/ReadingLibrary.swift](../apps/ios/BrowserKit/ReadingLibrary.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Foreground page change checks

`foreground-page-watch` — Reload and compare page text at intervals while the panel stays foreground; stopping or leaving the foreground cancels it.

Source：[apps/ios/BrowserKit/ForegroundPageWatch.swift](../apps/ios/BrowserKit/ForegroundPageWatch.swift)

iOS Simulator evidence：[docs/audit/ios-portable-features-2026-10-11.zh-CN.md](../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

### Third-party extension installation

`third-party-extensions` — Bundled WebExtension integration is present; arbitrary third-party installation is unavailable.

Source：[apps/ios/BrowserKit/WebExtensionRuntime.swift](../apps/ios/BrowserKit/WebExtensionRuntime.swift)

Runtime acceptance not completed for this item in this work。

### Cross-device sync

`cross-device-sync` — Local storage only; no account sync service in this work.

Source：[apps/ios/AegisApp/AegisApp.swift](../apps/ios/AegisApp/AegisApp.swift)

Runtime acceptance not completed for this item in this work。

### Default browser and language

`default-browser-language` — Opens system settings; iOS controls browser eligibility, app language and hardware permissions.

Source：[apps/ios/AegisApp/BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift)

Runtime acceptance not completed for this item in this work。

### WebKit system hardening

`webkit-system-hardening` — Optional public security restriction on iOS 26.4+. Earlier systems retain default protection. System fraud warnings, HTTPS policy and Lockdown remain; Simulator cannot establish MTE effectiveness.

Source：[apps/ios/BrowserKit/PageProtection.swift](../apps/ios/BrowserKit/PageProtection.swift) · [apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift)

iOS Simulator evidence：[docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md](../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md)

### Per-site website enhancements

`kAegisWebsiteEnhancements` — Integrated with SwiftUI/WKWebView; the report records iPhone/iPad Simulator evidence, not physical-device, minimum-OS runtime or distribution acceptance.

Source：[apps/ios/BrowserKit/UserScriptController.swift](../apps/ios/BrowserKit/UserScriptController.swift)

iOS Simulator evidence：[docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md)

### User scripts and AI drafts

`kAegisUserScripts` — Integrated with SwiftUI/WKWebView; the report records iPhone/iPad Simulator evidence, not physical-device, minimum-OS runtime or distribution acceptance.

Source：[apps/ios/BrowserKit/WebsiteEnhancements.swift](../apps/ios/BrowserKit/WebsiteEnhancements.swift)

iOS Simulator evidence：[docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md)

### Built-in Markdown reader

`kAegisMarkdownReader` — Integrated with SwiftUI/WKWebView; the report records iPhone/iPad Simulator evidence, not physical-device, minimum-OS runtime or distribution acceptance.

Source：[apps/ios/AegisApp/MarkdownReaderView.swift](../apps/ios/AegisApp/MarkdownReaderView.swift)

iOS Simulator evidence：[docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md](../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md)

### Unified settings and legacy routes

`unified-settings` — Preserves the SwiftUI categories and forms merged into main. iOS uses WebKit; its acceptance was not rerun in this integration.

Source：[apps/ios/AegisApp/BrowserSettings.swift](../apps/ios/AegisApp/BrowserSettings.swift) · [apps/ios/AegisApp/SettingsFormControls.swift](../apps/ios/AegisApp/SettingsFormControls.swift)

Runtime acceptance not completed for this item in this work。

### P01 control protocol and two-hop TLS transport

`p01-two-hop-tls` — The build for this platform does not include the P01 two-hop transport.

Source：[apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn](../apps/browser/overlay/chrome/browser/aegis/proxy/BUILD.gn)

Runtime acceptance not completed for this item in this work。

### Mac site proxy session and recovery

`mac-access-site-proxy-session` — iOS retains separate WebKit account or proxy entry points. Mac Chromium connections, child processes and native tests do not establish iOS acceptance.

Source：[apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift) · [apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Mac account nodes, quota and sign-out isolation

`mac-access-account` — iOS retains separate WebKit account or proxy entry points. Mac Chromium connections, child processes and native tests do not establish iOS acceptance.

Source：[apps/ios/AegisApp/AccessAccountSession.swift](../apps/ios/AegisApp/AccessAccountSession.swift) · [apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Mac local core diagnostic privacy and sharing

`mac-access-core-diagnostics` — This item is scoped to the Mac native integration; its source and tests do not establish implementation on this platform.

Source：[apps/browser/overlay/chrome/browser/aegis/access/access_core_log_share.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_core_log_share.cc) · [apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Windows uninstall prompt localization

`windows-uninstall-localization` — This item is scoped to the Windows uninstaller; its source and tests do not establish implementation on this platform.

Source：[apps/browser/scripts/windows-uninstall-locales_test.py](../apps/browser/scripts/windows-uninstall-locales_test.py) · [apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Full-page capture and image OCR

`webpage-capture-ocr` — Capture, cropping and OCR source is integrated. This run covers source boundaries only; recognition, saving, sharing and user confirmation still require candidate device acceptance.

Source：[apps/ios/AegisApp/WebpageCaptureView.swift](../apps/ios/AegisApp/WebpageCaptureView.swift)

Runtime acceptance not completed for this item in this work。

### DevTools and MCP connection isolation

`devtools-mcp-isolation` — iOS uses WebKit and a separate app adapter. Chromium DevTools target filtering does not apply, and no current iOS MCP device acceptance is claimed.

Source：[prototypes/browser-agent-v2/src/chrome-devtools-ios.mjs](../prototypes/browser-agent-v2/src/chrome-devtools-ios.mjs) · [apps/ios/AegisApp/MobileDevToolsView.swift](../apps/ios/AegisApp/MobileDevToolsView.swift)

Runtime acceptance not completed for this item in this work。

### Windows account, local core and diagnostic sharing

`windows-access-desktop` — This item describes the Windows implementation. It is not ported to this platform and does not describe other account or proxy capabilities.

Source：[apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_account_win.cc) · [apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_win.cc)

Runtime acceptance not completed for this item in this work。

### Mac internal Access Options

`mac-access-options` — This item describes the macOS implementation. It is not ported to this platform and does not describe other account or proxy capabilities.

Source：[apps/browser/overlay/chrome/browser/aegis/access/access_options_service.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_service.cc) · [apps/browser/overlay/chrome/browser/aegis/access/access_options_store.cc](../apps/browser/overlay/chrome/browser/aegis/access/access_options_store.cc)

Runtime acceptance not completed for this item in this work。

### Desktop omnibox permission and focus restoration

`desktop-omnibox-permission-focus` — This item covers desktop Views/WebUI omnibox windows and does not apply to this port; mobile permission and focus behavior requires separate acceptance.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json) · [apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch](../apps/browser/patches/0555-complete-aim-permission-dismissal-focus.patch) · [apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch](../apps/browser/patches/0556-complete-permission-focus-across-voice-and-window-handoff.patch)

Runtime acceptance not completed for this item in this work。

### macOS per-site language and redirects

`mac-site-content-language` — On Simulator 26.5, city presets changed the page language. The document request header and dedicated worker retained the system language.

Source：[apps/ios/BrowserKit/BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [apps/ios/AegisApp/WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift)

iOS Simulator evidence：[docs/audit/site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md)

### Android Page Info site language

`android-site-content-language` — On Simulator 26.5, city presets changed the page language. The document request header and dedicated worker retained the system language.

Source：[apps/ios/BrowserKit/BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [apps/ios/AegisApp/WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift)

iOS Simulator evidence：[docs/audit/site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md)

### macOS exact-host fingerprint protection exceptions

`mac-site-fingerprint-exceptions` — Strict fingerprint protection is present. The regular-tab city picker describes unmodified canvas and audio. Private tabs hide the picker. The four desktop modes are outstanding.

Source：[apps/ios/BrowserKit/BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [apps/ios/AegisApp/WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift)

Runtime acceptance not completed for this item in this work。

### macOS cross-site storage isolation

`mac-storage-partition` — This contract is scoped to macOS and does not register the same implementation here.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### macOS web battery privacy

`mac-web-battery` — This contract is scoped to macOS and does not register the same implementation here.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### macOS strict site proxy and preconnect isolation

`mac-strict-site-proxy` — This contract is scoped to macOS and does not register the same implementation here.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Desktop shield risk status and site protection control

`desktop-shield-site-protection` — This platform has a separate site settings path with its own scope and acceptance criteria.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json) · [apps/ios/AegisApp/WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift)

Runtime acceptance not completed for this item in this work。

### Windows subscription nodes, site routing and sign-in

`windows-subscription-route` — This contract is scoped to Windows and does not register the same implementation here.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Desktop settings navigation and downloads entry

`desktop-settings-navigation` — This contract is scoped to macOS / Windows and does not register the same implementation here.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Desktop internal addresses, icons and branding

`desktop-internal-address-branding` — This contract is scoped to macOS / Windows and does not register the same implementation here.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Per-site city, language and time zone

`site-regional-formats` — Regular windows offer 14 cities. On Simulator 26.5, Paris changed the page language and time zone. The document header and dedicated worker kept their defaults.

Source：[apps/ios/BrowserKit/BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [apps/ios/AegisApp/WebsiteEnhancementsView.swift](../apps/ios/AegisApp/WebsiteEnhancementsView.swift)

iOS Simulator evidence：[docs/audit/site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md)

### Per-site shared location and permissions

`site-location-sharing` — On Simulator 26.5, system denial returned error 1 despite a city preset. View invalidation was verified. Per-site native WebKit denial needs iOS 27.

Source：[apps/ios/BrowserKit/BrowserPreferences.swift](../apps/ios/BrowserKit/BrowserPreferences.swift) · [apps/ios/BrowserKit/BrowserSession.swift](../apps/ios/BrowserKit/BrowserSession.swift)

iOS Simulator evidence：[docs/audit/site-settings-ports-2026-12-10.zh-CN.md](../docs/audit/site-settings-ports-2026-12-10.zh-CN.md)

### Windows installation, repair and uninstall progress

`windows-installer-progress` — This contract is scoped to Windows and does not register the same implementation here.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### Fragmented MP4 playback with H.264 and AAC on Windows

`windows-mp4-playback` — This contract is scoped to Windows and does not register the same implementation here.

Source：[apps/browser/release-feature-contract.json](../apps/browser/release-feature-contract.json)

Runtime acceptance not completed for this item in this work。

### System H.264 and AAC decoding

`platform-media-decoders` — Playback uses WebKit and the system media frameworks.

Source：[apps/ios/BrowserKit/BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [docs/development/macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md)

Runtime acceptance not completed for this item in this work。

### macOS passkey keychain access

`macos-passkey-keychain` — iOS requests system authentication through WebKit.

Source：[apps/ios/BrowserKit/BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [docs/development/macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md)

Runtime acceptance not completed for this item in this work。

### Android web passkeys and credential selection

`android-credential-manager` — WebKit requests iOS system authentication.

Source：[apps/ios/BrowserKit/BrowserWebView.swift](../apps/ios/BrowserKit/BrowserWebView.swift) · [docs/development/macos-media-cross-platform-approvals.zh-CN.md](../docs/development/macos-media-cross-platform-approvals.zh-CN.md)

Runtime acceptance not completed for this item in this work。

### Offline file preview and safe opening

`offline-file-preview` — The local reader uses WebKit and opens RTF with system preview. iPhone Simulator tests covered rendering, external files, the picker and shared files.

Source：[apps/ios/AegisApp/FilePreviewView.swift](../apps/ios/AegisApp/FilePreviewView.swift) · [apps/ios/Shared/FilePreviewItem.swift](../apps/ios/Shared/FilePreviewItem.swift)

iOS Simulator evidence：[docs/audit/offline-file-preview-2026-12-13.zh-CN.md](../docs/audit/offline-file-preview-2026-12-13.zh-CN.md)

Maintenance: edit the JSON, run `node scripts/check-platform-features.mjs --write` to generate all three pages, then run `node scripts/check-platform-features.mjs`. A new release-contract feature fails repository checks until every platform has a recorded status and explanation.
