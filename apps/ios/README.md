[**English**](./README.md) | [简体中文](./README.zh-CN.md) | [繁體中文](./README.zh-TW.md)

# Aegis Browser for iPhone and iPad

A native SwiftUI and system WebKit browser for iOS 18.4 and later, developed for worldwide App Store technical requirements, including mainland China. Functionality and testing come first; submission materials will be supplied later. Simulator results do not establish release qualification.

[Catalog localization](./LOCALIZATION.md): all 1,068 entries translated in 14 resource languages, serving 17 language preferences. Regional fallbacks, remaining call-site/WebView gaps and validation scope are documented separately.

## iOS Ver 6.0 · Site enhancements and Markdown

[Ver 6.0 (108)](../../docs/audit/site-enhancement-markdown-2026-10-13.zh-CN.md) · Simulator scope only; real-model and site acceptance still has outstanding items.

## iOS Ver 5.0 · Web protection

Local phishing rules and structure checks, independent mining/fingerprinting resource blocking, optional WebKit hardening and experimental strict fingerprint limits. Security rules ship with app updates; unknown behavior is only reported as a signal.

[Guide](../../docs/ios-webkit-protection.en.md) · [Acceptance](../../docs/audit/ios-webkit-protection-2026-10-12.zh-CN.md)

## iOS Ver 4.0 portable features

Adds search, home page, startup and site permissions, encrypted reading notes, selected PDF pages, translation previews, limited browser operations, foreground page checks and download network rules.

Ver 6.0 is the current development line. The dated 3.x results below remain historical and do not validate this implementation.

[User guide](../../docs/ios-portable-features.en.md) · [Four-platform comparison](../../docs/platform-features.en.md) · [Acceptance record](../../docs/audit/ios-portable-features-2026-10-11.zh-CN.md)

## Ver 3.2 private browsing candidate

Private browsing now supports the library, bookmarks, workspaces, downloads and AI. History, private sessions and AI tasks are not saved automatically. Explicit bookmark, workspace, download and report save/export actions explain what remains stored. AI reads only selected tabs from the current browsing mode; each send shows the service and scope for confirmation. Closing the assistant discards the temporary analysis. Explicitly saved reports remain in task history.

Historical candidate: **Ver 3.2 (69)**. After integration with main and corrective reruns, iPhone completed 194 checks with 1 iPad-only check skipped; iPad passed 195. Each device ran 185 native tests plus interface flows for downloads, recovery and private confirmations. See the [main integration validation](../../docs/audit/ios-main-merge-2026-10-09.zh-CN.md); the earlier [private browsing validation](../../docs/audit/ios-private-mode-2026-10-05.zh-CN.md) and [interface validation](../../docs/audit/ios-compact-ui-2026-10-05.zh-CN.md) remain historical records. This is Simulator acceptance only. The published source preview remains 2.2.

## Ver 3.1 interface candidate

iPhone uses a single bottom address bar; wide iPad windows use a single top toolbar. The persistent status row and page card margins are removed. The shield opens ad filtering directly, and the More menu keeps tabs, library, downloads, AI assistance, and page actions. On iPhone, dragging down a long page reduces the controls; scrolling back or editing the address restores them. Automatic reduction is disabled for accessibility text sizes and VoiceOver. The address displays the hostname while browsing and retains the full URL for editing and accessibility.

## Ver 3.0 development candidate

- Recover download and workspace records by exporting originals, reloading, restoring a backup, or backing up before reset. Completed files have separate receipts and checksum recovery. Local backups are retained.
- Restore only the selected tab initially. Idle ordinary pages can release memory; edited forms, playing media, frames, navigation history and assistant sources stay loaded. Repeated content-process failures stop automatic reload.
- Search and sort bookmarks, history and workspaces. Downloads add search, filters, sorting, batch management, system preview, storage usage, 1–4 concurrent tasks, low-storage errors and recoverable trash.
- Stream all three model protocols with draft and validated-result states. Cancelled, truncated, incomplete or invalidly cited output cannot be saved as a completed result. Connection, quota, permission and service errors have separate messages.
- Large-text layouts and iPad shortcuts: Command-L/T/W/F/R, Command-[/], and Escape. Background transfers are system-scheduled; force quitting stops them, and reopening allows review and resume.

See the [Ver 3.0 validation record](../../docs/audit/ios-3-0-2026-10-04.zh-CN.md) for implementation and test results. Simulator fixtures establish protocol and interaction behavior only. Real model, physical-device lock-screen transfer, energy use and Safari-host acceptance require separate evidence.

## Features

- Tabs and windows: create, rename, move and ungroup tabs while keeping pages open. Regular groups persist; private groups stay in memory. iPad windows save their own tabs and groups, sharing bookmarks, downloads and settings. Pages use the full window with no permanent sidebar.

- Browsing: search, tabs, regular session recovery, private browsing, bookmarks, history, find, system sharing/printing and workspaces with rename, delete, import preview and JSON export.
- Choose a method and target language in **More → Translate page**. On-device translation is selected the first time. Changes here apply only to this translation. To change the default, open **Settings → Reading and files → Default page translation method**. If you previously chose Translate in place, Translate in Reader, or AI assistant as your default, the upgrade selects AI translation.
  - **On-device translation** runs on your iPhone or iPad. iOS may ask to download language packs the first time you use a language. This option requires a physical device and is unavailable in Simulator.
  - In **AI translation**, choose **Set up AI model** if needed. Saving returns you to the same translation panel. Review the service, language and passage count. Expand **Text to send** to inspect all passages. The model receives the text only after you confirm. You can also choose **Translate in Reader** to compare, annotate, and save text, or **AI assistant** to edit the translation task.
  - **Google Translate** requires a Google Cloud Translation Basic (v2) API key. Enter it in the secure field. Aegis uses the key only for this translation. Google receives the previewed text after you confirm. Charges may apply.
- Translations appear on the original page. Choose **More → Show original** to restore it while keeping any passages the site has updated. Only visible text in the main document is translated. The app skips forms, editable areas, code, math, hidden content, embedded frames, and regions marked `translate="no"` or `.notranslate`. It stops if it detects fields for passwords, credit card numbers, or one-time codes. In-place translation is limited to 24,000 characters and 1,200 text nodes per page.
- Page assistant: explicitly select up to five pages, read visible text, review redaction and confirm the model destination. Summarize, translate, ask questions or compare sources/products. Open cited pages and export the report. Regular-mode task metadata is encrypted. Private mode creates a record only after explicit report-save confirmation; reports are saved only on request. Restored tasks require a fresh page read and confirmation.
- Model settings: OpenAI-compatible, Anthropic and Gemini APIs; model discovery and manual entry. Service-specific keys are kept in Keychain. Model requests do not follow redirects.
- Bookmark management: preview, confirm, deduplicate and undo, including recovery after relaunch. Link checking is explicit and never automatically deletes bookmarks.
- Downloads: HTTP(S), progress, pause, resume where supported, cancel, retry, system background transfer, up to 16 fallback mirrors, Metalink import with confirmation, SHA-256/SHA-512 and size verification, and sharing to Files. The default file limit is 1 GB; new tasks can select 100 MB through 5 GB. HTTPS and loopback HTTP are supported; remote cleartext HTTP remains subject to system transport policy.
- Protection: bundled EasyList/EasyPrivacy, manual updates, network blocking, element hiding and site exceptions, tracking-parameter removal, URL risk checks and history/website-data clearing. Private browsing does not automatically save history or sessions; persistent saves and model sends require explicit actions and confirmation.
- Interface: Simplified Chinese, Traditional Chinese and English, iPhone controls, iPad full-window browser, light/dark appearance, large text and landscape layouts.
- Extensions: the share extension transfers only short-lived HTTP(S) links. The Safari extension retains its bounded read authorization and hands a URL to the app for a separate open confirmation.

## Build and test

Requires Xcode, an available iOS Simulator runtime, XcodeGen, Node.js and Python 3. This iteration uses Xcode 27.0 / iOS Simulator 26.5. Keep default simulator signing enabled; disabling signing can break Keychain tests.

```bash
bash apps/ios/scripts/run-simulator-tests.sh --dry-run
bash apps/ios/scripts/run-simulator-tests.sh \
  --execute --output-dir /tmp/aegis-ios-YOUR-UNIQUE-RUN
```

The runner increments the build number in `project.yml`, regenerates the project, builds once and tests the same product on both named QA simulators. Build output stays in the sibling directory `GCSA-aegis-build/ios/DerivedData`; the app is always `Build/Products/Debug-iphonesimulator/Aegis.app`. Evidence gets a new directory for each run. Existing simulators and evidence are not erased.

Evidence includes input hashes for `apps/ios`, `packages/core` and the browser’s `enhancements_shared` resources referenced by the iOS project, plus the EmbeddedCore preparation/verifier scripts and the actual linked XCFramework and build metadata outside the checkout, with separate source, generated build-input and post-test manifests. Metadata records the original Git state and the state after project generation. The runner verifies the app's `CFBundleVersion` against the incremented build number before testing and includes that number in the Swift coverage reports.

Tests use a loopback-only service at `127.0.0.1:8768`. Pages, downloads and model responses are synthetic; actual HTTP, WebKit and file operations test the integration. Synthetic responses do not establish external model quality. The runner starts and stops only its own fixture process, or reuses an existing matching service.

For a manual demonstration, run `python3 apps/ios/scripts/simulator-fixture-server.py --port 8768`, browse to `http://127.0.0.1:8768/article`, and configure the compatible API at `http://127.0.0.1:8768/v1` with model `aegis-simulator-fixture`.

## Ver 2.2 additions

- Bundled EasyList and EasyPrivacy filters, manual updates, network blocking, element hiding, an overall switch, and website exceptions. Unsupported syntax is counted and skipped; this is not full compatibility with every advanced rule.
- Up to 16 download mirrors with sequential fallback, Metalink import and confirmation, SHA-256/SHA-512 and size verification, and paused download recovery.
- Encrypted task goals and source URLs, explicit resume with renewed page reading and consent, and optional encrypted research reports.
- Workspace rename, removal, JSON import preview, and export.

See the [verification record](../../docs/audit/ios-feature-parity-2026-10-01.zh-CN.md). Filter data retains upstream attribution and licensing.

## Boundaries

Unreadable download or workspace records are preserved, with a visible error and further writes blocked. Workspaces are limited to 100 entries and manifests to 2 MB; rejected saves preserve existing data. A failed save during download recovery retains the previous state and resume data. A failed manifest write after file completion is also reported. See the [storage reliability report](../../docs/audit/ios-stability-2026-10-04.zh-CN.md).

Pages are limited to 24,000 characters with an explicit truncation notice. Cross-origin frames, input values, passwords and cookies are excluded. Detected sensitive forms or secrets stop model submission. Models return text or proposed steps and cannot directly invoke tools, purchase or sign in. The browser executes only the limited operations that the user separately confirms. Citation numbers are range-checked; conclusions still need source review.

Assistant tasks stop when closed or backgrounded and require fresh reading/confirmation to run again. Download scheduling is controlled by iOS; force quit, termination, connectivity and server behavior can prevent continuation. Downloads do not reuse website login cookies. The app checks initial/final download URLs; intermediate background redirects are controlled by iOS.

BT/magnet links, multi-connection acceleration, cross-device sync, automatic whole-web research, Chromium-specific protection and arbitrary website automation remain unimplemented. Safari host handoff, live external model quality, long-running background/restart scenarios and full VoiceOver flows need separate qualification.

See the [previous 2026-09-30 simulator report](../../docs/audit/ios-simulator-implementation-2026-09-30.zh-CN.md). Historical simulator evidence applies only to its original build.

See the [tab groups, windows and iPad layout report](../../docs/audit/ios-windows-and-tab-groups-2026-10-01.zh-CN.md).

## Release

The [iOS 2.2.0 prerelease](https://github.com/gcsagroup/aegis-browser/releases/tag/ios-v2.2.0-preview.1) provides source and a validation summary. No signed IPA is available for installation or App Store submission. See the [changelog](../../CHANGELOG.md). Set `AEGIS_IOS_DERIVED_DATA` to reuse the fixed build directory from an isolated worktree. Tests also export Swift coverage and input stability records.

### Development signing verification

Dispatch **iOS Development Signing Verification** from the organization repository's `main` after its push quality checks pass. Set `AEGIS_IOS_DEVELOPMENT_VERIFICATION_GROUP` and `AEGIS_IOS_DEVELOPMENT_VERIFICATION_LABEL` to an organization runner group and label dedicated to this workflow. Restrict the group on GitHub to `gcsagroup/aegis-browser/.github/workflows/ios-development-verification.yml@refs/heads/main`. Use a separate macOS account that never runs PR jobs or Distribution signing, including when it shares hardware with another runner. Configure the `aegis-ios-development-verification` environment for `main` without Distribution or App Store Connect secrets. Enroll that account's runner in [iOS CI storage](../../docs/ci-storage.md).

The dispatch names the exact source commit and SHA-256 of the release runner's owner-only `~/.config/gcsa-aegis-signing/development-archive.json`. Use a local test version and build. Install the Development certificate, three configured profiles and a locked dedicated keychain with its unlock file in that account. Store its Dev Firebase registration as `development-verification-firebase.plist` in the same owner-only configuration directory with mode `0600`. Startup diagnostics are retained there; the enrolled volume holds the build outputs and build diagnostics. Temporary build data is cleared after the build session is confirmed stopped.

The `verify` job opens the Development keychain automatically, builds the archive, then exports a manually pinned Development IPA. It verifies the app, Safari extension and share extension against the three installed profiles and restores and locks the keychain after signing. GitHub records the result only. The archive, IPA and diagnostics stay in the owner-only job directory on the enrolled runner. The workflow does not use Distribution or App Store Connect credentials and does not upload a package. A successful `verify` job establishes Development signing on that runner; device install and store delivery have separate acceptance.

### Current-account entitlement

The app's foreground scene queries `GET /v1/me/entitlement` when an Access account session is bound. Set the signed build setting `AEGIS_ACCOUNT_SERVICE_ORIGIN` to the controlled HTTPS service origin. The app-owned session binds an operator-issued account ID and bearer to that exact endpoint in a device-only Keychain item. The ID verifies the reply. The HTTP request carries only the bearer. Call `bind(accountID:token:)` on a trusted native session change and `signOut()` on removal.

For an isolated Debug simulator, use `simctl launch` child environment variables to provision the same app entry. Set `SIMCTL_CHILD_AEGIS_ACCOUNT_SIM_ORIGIN` to a numeric loopback service origin, `SIMCTL_CHILD_AEGIS_ACCOUNT_SIM_ACTION=bind`, and `SIMCTL_CHILD_AEGIS_ACCOUNT_SIM_ID` and `SIMCTL_CHILD_AEGIS_ACCOUNT_SIM_TOKEN` from the controlled operator session. Use `clear` to remove it. Keep the bearer out of launch arguments and logs. The loopback override is compiled only for Debug simulators.

To run the native integration test, prefix the usual simulator `xcodebuild test -only-testing:AegisTests/AccessAccountSessionTests` invocation with `python3 apps/ios/scripts/account-entitlement-fixture.py`. It starts the real service with temporary A/B sessions and a separate redirect fixture.
