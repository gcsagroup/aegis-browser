# Changelog

**English** | [简体中文](CHANGELOG.zh-CN.md) | [繁體中文](CHANGELOG.zh-TW.md)

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project intends to use [Semantic Versioning](https://semver.org/).

The workspace package, historical iOS development candidates and source previews use version numbers independent of the App Store version.

## Aegis 12.0 (desktop build 451) · 2026-12-15

- Grouped site controls into privacy, proxy and enhancements. Privacy now brings together city, regional language tags such as `en-US`, location, time zone, fingerprint settings and User Agent. Mobile keeps the address bar and actions at the bottom.
- Reorganized settings and search. The AI assistant separates prompts, sources, models and tasks. Applying a prompt template can be undone. Fixed keyboard overlap on small screens and untranslated Chinese strings in other locales.
- Added UserJS management, site permissions, automatic execution and AI script drafts on Android. Improved document previews and reading controls. Added BitTorrent and magnet download support to the Windows, Android and iOS source trees.
- Unified Developer ID checks for macOS builds and packages, including nested component entitlements, hardened runtime and secure timestamps.
- This entry covers source changes across four platforms. See the [feature matrix](docs/platform-features.en.md) and [UI verification notes](docs/audit/v12-ui-followup-2026-12-15.zh-CN.md) for coverage. The only binary is a macOS preview for Apple silicon. It is not notarized by Apple and will not be distributed via automatic updates.

## iOS / iPadOS 1.0.2 · Maintenance update

- Prepared from the released 1.0.1 (build 20) line `releases/ios/1.0`. Later work on main is not included.
- The language menu now uses regional options. Follow System stays first, followed by Simplified Chinese, Traditional Chinese (Taiwan and Hong Kong), English (United States and United Kingdom), then the remaining languages. A saved language choice is kept, and system date and number formats stay in effect.
- The support and privacy-policy URLs in this submission are https://www.gcsa.com .
- Packaged and uploaded Release 1.0.2 (build 18) from `releases/ios/1.0` (`c012851d`). Apple processing completed as VALID. [Package and upload](https://github.com/gcsagroup/aegis-browser/actions/runs/43296000198)
- Submitted build 18 for App Review. At submission, App Store Connect recorded WAITING_FOR_REVIEW with manual release.

## iOS / iPadOS 1.0.1 · TestFlight

- Packaged Beta build 13 from upstream main (`93ead15`) and verified the signed IPA and dSYM against the delivery receipt. [TestFlight upload run](https://github.com/gcsagroup/aegis-browser/actions/runs/41715274104). [Packaging run](https://github.com/gcsagroup/aegis-browser/actions/runs/41714005704)
- Added Open Source Licenses & Acknowledgements in Settings → About, with bundled notices available offline. [Source changes](https://github.com/gcsagroup/aegis-browser/pull/70)
- Verified three delivery methods: manual Fastlane with Alpha build 8, GitHub Actions with Beta build 12, and Tag → Draft Release with Release build 11. Apple processing completed for all three builds.
- Local signing scripts discover App Store Connect credentials in Downloads, retrieve the three app/extension provisioning profiles through the API, and unlock the dedicated signing keychain using its local password file. Exported signing files use stable names without dates. [Signing automation](https://github.com/gcsagroup/aegis-browser/pull/68)
- Fixed Tag → Draft Release being skipped after packaging succeeded; added regression coverage for skipped dependency jobs. [Workflow fix](https://github.com/gcsagroup/aegis-browser/pull/67)
- Beta build 12 is assigned to the existing Aegis Beta external group and awaits Apple's Beta review. [TestFlight Beta](https://testflight.apple.com/join/EwUW1VDx)

## iOS / iPadOS 1.0.0 · App Store

- Prepared the app and extension identities and the review materials. [App Store preparation](docs/releases/ios-app-store-preparation-2026-11-02.zh-CN.md)
- Build 38 passed App Review and is published as a formal GitHub Release with its signed IPA, matching dSYM, manifest and checksums. The release tag points to the source used to build the shipped binary. [Release and downloads](https://github.com/gcsagroup/aegis-browser/releases/tag/ios/1.0.0-release.38)
- Confirmed public App Store availability for iPhone and iPad and a separate external TestFlight invitation on 2026-11-03. [App Store](https://apps.apple.com/us/app/gcsa-aegis/id6827988433) · [TestFlight Beta](https://testflight.apple.com/join/EwUW1VDx)
- Expired the other 1.0.0 TestFlight builds and removed obsolete iOS test tags/releases; retained online build 38 and its formal release. Apple closed 1.0.0 for new Beta review submissions, so external testing proceeds with 1.0.1 Beta build 12.

## 2026-10-13 · Desktop 4.0 and iOS 6.0 source integration

Integrates reading notes, local English/Chinese translation with quality notices, site enhancements, controlled user scripts, Markdown reading, and iOS web protection. Missing Google configuration is reported only when its feature is requested.

This is a source submission, not a release. Public source excludes MINIM and PhishLang weights and their vocabulary while redistribution permission is unresolved; existing local experimental files are preserved.

[2026-10-13](docs/audit/github-source-integration-2026-10-13.zh-CN.md) · [2026-10-14](docs/audit/windows-actions-2026-10-13.zh-CN.md)

## iOS 5.0 — 2026-10-12

Adds phishing host and page structure checks, independent mining/fingerprinting resource blocking, system hardening and strict fingerprint limits that are off by default. Rules ship with app updates; unknown behavior only produces notices.

[User guide](docs/ios-webkit-protection.en.md) · [Acceptance record](docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md)

## iOS 4.0 — 2026-10-11

- Search settings now support removing preset/custom engines, selecting a remaining engine automatically, address-only browsing when all are removed, and restoring presets while preserving legacy settings and the custom template.

Adds search and site settings, encrypted reading notes, PDF text layers, translation consent, limited browser operations and download network policies.

[User guide](docs/ios-portable-features.en.md) · [Four-platform comparison](docs/platform-features.en.md) · [Acceptance record](docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

## iOS 3.2 — 2026-10-09 · main integration

iOS Ver 3.2 (69) main integration: The compact interface, private confirmations and download management now work with main’s background recovery safeguards. iPhone: 194 passed and 1 iPad-only check skipped; iPad: 195 passed. See the [integration record](docs/audit/ios-main-merge-2026-10-09.zh-CN.md) for scope and evidence. No signed installation package was released.

## iOS 3.2 — 2026-10-05

Private browsing now supports the library, bookmarks, workspaces, downloads and AI. History, private sessions and tasks are not saved automatically. Explicit persistent saves explain what remains stored and require confirmation. Private AI sends only after confirmation; closing the assistant discards unsaved analysis.

Bookmark and download confirmations show the full URL and retention notice. Ver 3.2 (63) has completed simulator checks on both devices and manual UI verification; see [private browsing validation](docs/audit/ios-private-mode-2026-10-05.zh-CN.md).

## iOS 3.1 — 2026-10-05

A single bottom address bar on iPhone and a single top toolbar on wide iPad windows. Pages use the available width, the shield opens ad filtering directly, and other actions move into the menu. Scrolling long pages reduces auxiliary controls; accessibility text sizes and VoiceOver keep them expanded. See the [interface validation record](docs/audit/ios-compact-ui-2026-10-05.zh-CN.md).

## iOS 3.0 — 2026-10-04

iOS Ver 3.0 development candidate: record backup and recovery, lazy tab loading and memory release, download and library management, streaming for three model protocols, and keyboard controls. Unreleased; see the [Ver 3.0 validation record](docs/audit/ios-3-0-2026-10-04.zh-CN.md).

## ios-v2.2.0-preview.1 · historical source preview — 2026-10-03

### Added

- Native iPhone/iPad page assistant with bounded page reads, redaction preview, destination confirmation, source citations, encrypted task recovery and saved results; OpenAI-compatible, Anthropic and Gemini interfaces.
- HTTP(S) background downloads, pause/resume, mirror retries, Metalink, SHA-256/SHA-512 checks and export to Files.
- Bundled EasyList/EasyPrivacy rules, manual updates, cosmetic filtering and site exceptions; bookmark checks and workspace import/export.
- Persistent tab groups and independent iPad windows with restore; removed the permanent iPad sidebar.

### Fixed and verified

- Hardened validation scripts with fixed file paths, loopback-only HTTP self-tests, and checks that remain active under Python optimization; generated rules remain byte-identical.

- Moved initial window persistence out of view construction to remove SwiftUI runtime warnings. Private pages and groups stay out of window records.
- Preserved upstream Swift coverage and input hash checks; freeze inputs after version updates and project generation, and reuse the fixed build directory from isolated worktrees.
- See the [historical preview notes](docs/releases/ios-2.2.0-preview.1.zh-CN.md) for localization, privacy manifests and simulator evidence. This preview had no installable signed IPA; its device, full VoiceOver, TestFlight and App Store acceptance was unverified. The obsolete preview Draft Release was removed during iOS release cleanup.

## [Unreleased]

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

### 2026-10-04 iOS storage reliability

- Preserve unreadable, oversized, or duplicate-ID workspace/download records and show a visible error instead of overwriting them.
- Reject a 101st workspace or an oversized write without dropping earlier saved workspaces.
- Keep download state and recovery data when retry metadata cannot be saved; report metadata failures after a file finishes downloading.
- Add regression tests using real loopback HTTP, disk write failures, and iPhone/iPad UI interactions, with three-language error messages. This development update is separate from the published source preview.

### 2026-09-14 source update: UI corrections and browser updates

- Patches 0109–0113 add GitHub Release checking and installer downloads with size and SHA-256 verification, shared product-update state, accurate model-configuration status, and trilingual settings and built-in page corrections. Download verification does not replace release signing, notarization, or installation acceptance.
- Historical local macOS acceptance on 2026-09-13: Ver 1.1 (018), 32 findings addressed, 18 native tests and 116 UI checks passed; 170 changed messages and translation placeholders checked. Ver 1.1 (018) identifies the local test App, not a published release or the repository package version. These results cover that test App and the recorded scope, not later source revisions. Windows/Android device acceptance and a real Release installation remain unverified. No binary or tag was published with this source update.
- The 2026-09-14 source-submission record confirms that replaying patches 0109–0113 onto the historical 108-patch tree `319366182c31108e29e62d2f2199aff29a0b86e8` produced tree `6032269758860056c1371ed5d6f9ed6902c23596`. This is a dated replay result, not current-source or release qualification.
- [018 验收记录](docs/ui-copy-acceptance.zh-CN.md) · [更新流程](docs/github-browser-updates.zh-CN.md)

### Release status

- Consolidated development history into `main` on 2026-09-10. Patches 0107–0108 cover startup monitor recovery and verified runtime/summary fixes. [Verification record](docs/audit/main-consolidation-2026-09-10.md); no App build or binary release was performed.

- Historical 2026-09-10 baseline: Browser Agent v2 contained 108 top-level Chromium patches plus 2 nested V8 patches, replayed exactly to source tree `319366182c31108e29e62d2f2199aff29a0b86e8`. The 2026-09-14 update above records the subsequent replay result; neither tree identifies the current source by itself.
- Patch 0106 fixes blocking locale lookup on Windows UI threads without removing the remote-control warning; rebuilt platform regression acceptance remains pending.
- The 57-, 65-, 67-, 95-, and 97-patch records remain historical evidence and do not qualify the current v2 artifacts.
- The project remains release No-Go. Source synchronization does not authorize a tag, GitHub Release, binary, signing, notarization, Play upload, or production deployment.

### Added

- Development-only ASCII-smuggling protection: normalize hidden Unicode before phishing checks and model requests, reject hidden tool arguments, and preserve legitimate emoji. macOS native/UI and local-Qwen checks passed; updated Windows/Android package acceptance is pending.
- Browser Agent v2 native hybrid runtime: model-first goal routing and planning, browser-owned execution/observation/verification, deterministic named-site targets, and safe R0 read-only recovery after one bounded model-format repair.
- Desktop and Android novice entry points, current-page binding, common tasks for summaries/comparison/bookmarks/URL checks/downloads/research, and a separate scheduled-automation workspace.
- Chromium-native privacy and security controls, site protection UI, phishing explanations, and bounded session activity.
- Local threat-feed indexing, bounded phishing page signals, and credential-intent checks.
- HTTP(S) parallel-download controls, Metalink support, and BT/Magnet integration with bounded defaults.
- Fingerprint mitigations for Canvas, OffscreenCanvas, Audio, WebGL, and selected WebGPU surfaces.
- Observe-only MinerGuard signals and research-only AST, provenance-flow, federated-simulation, and V8 bytecode-shadow prototypes.
- User-configured OpenAI-, Claude (Anthropic)-, and Gemini-compatible model APIs, plus an in-page summary shortcut with exact-document session binding.
- A browser-owned Agent with scoped bookmark/URL/page/download/monitor tools, approval receipts, cancellation, audit history, and user takeover before final purchase.
- Trilingual public documentation in English, Simplified Chinese, and Traditional Chinese.

### Changed

- Read the non-coalescing `Retry-After` response header through Chromium's enumeration API, preventing the assertion-enabled Windows browser crash during bounded same-origin bookmark URL checks.
- Converged the product on a Chromium fork; the historical Extension and Electron directions are no longer deliverables.
- Separated source integration, automated tests, build-tree artifacts, runtime evidence, and release qualification in public status wording.
- Kept optional remote summary services provider-compatible rather than binding behavior to a product name.

### Fixed

- Made detached Chromium fetch logs and the vpython wheel/proxy cache follow the checkout selected by `CHROMIUM_ROOT` or `.chromium-root`, instead of silently writing to the retired legacy checkout path.
- Made the accepted Browser Agent toolbar/side-panel entry visible on normal startup without feature flags, including a one-time pin migration for existing profiles.
- Fixed the missing Agent WebUI readiness signal that left toolbar and settings entry clicks waiting forever, and added a regression test that keeps the production readiness wait enabled.
- First-task setup can enable the user-selected provider/model in a regular Profile; experimental WebMCP/transaction capabilities remain disabled by default.
- Replaced technical planning failures with one bounded schema repair, allowlisted read-only recovery, and novice-readable retry guidance.
- Bound model-proposed tab/document capabilities to the browser's live approved task context, so harmless model ID drift no longer breaks a single-tab read-only task while ambiguous or higher-risk actions still fail closed.
- Moved Agent task persistence to a dedicated blocking-capable sequence, eliminating the UI-sequence SQLite crash while preserving redacted task records and bounded shutdown.
- Made bookmark URL checks finish deterministically after a same-origin HTTP 429 by recording the server retry window for all remaining URLs on that origin instead of waiting serially.

- Hardened profile shutdown, cross-sequence report delivery, patch replay, build identity, packaging guards, and local signing checks.
- Added Aegis core, Agent, Actor, settings/menu/toolbar/side-panel, and download surfaces to a distinct primary Incognito Profile; Guest, System, and auxiliary OTR Profiles remain fail closed.
- Moved local ad-hoc signing before build-identity finalization so launching a verified App no longer mutates its bound bytes.
- Made Android packaging reject symlink/path escapes and publish outputs atomically without overwriting existing artifacts.
- Reduced selected filter-list and Canvas hot-path overhead and corrected several browser lifecycle and WebUI issues.

### Security

- Applied exact-document authorization and remote-origin propagation to selected local CDP paths.
- Added fail-closed summary redaction checks, sensitive-page fallback, explicit remote-destination confirmation, and non-echoing system-encrypted API credentials.
- Release verification now checks the sealed schema, current source and dependency state, build graph, and complete artifact tree; only local `.DS_Store` metadata is excluded explicitly.
- Kept MinerGuard and V8 bytecode-shadow work observe-only; neither authorizes script blocking or a general malicious-JavaScript claim.
- Enforced Browser Agent scope, document binding, profile isolation, secret redaction, SSRF controls, exact approvals, browser-side result verification, and fail-closed recovery below the model layer.
- Added a process-wide remote-CDP latch on desktop and Android: creating a primary Incognito Profile stops and blocks desktop HTTP/pipe and Android HTTP/socket transports before deferred startup or target-ownership checks. Desktop recovery requires an explicit enable action from a regular Profile; Android remains latched until process restart.
- Redacted model API-key headers from default NetLog captures and suppressed private Actor journals, diagnostics, and traces. NetLog captures explicitly requested with Chromium's sensitive mode retain Chromium's sensitive-data semantics and must be handled as secret-bearing.
- Used opaque exact-Profile network/CNAME partitions and memory-only Incognito Advanced/Torrent ownership. Closing Incognito cancels active Agent downloads and torrent transfers and revokes control, while retaining already-written torrent bytes and Chromium's native persistence for completed downloads and approved bookmark writes.

### Known limitations

- Formal release qualification remains incomplete: no trusted build attestation, product Developer ID signature, hardened-runtime notarization, stapling, or end-to-end installation and upgrade acceptance for a formal release package. The local 018 test App installation and macOS checks above do not establish release qualification.
- Android and Windows current-source build/device qualification is in progress; no package is accepted until its exact identity and runtime record are complete.
- Chromium egress, telemetry, updater, crash-reporting, and representative feature-behavior audits remain incomplete.
- Phase 2 research uses a synthetic formal fixture. Phase 3 is a separate 13-sample operator-blinded public pilot with recall `1/3`; neither is generalizable production accuracy, false-positive, or security proof.
