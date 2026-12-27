# Aegis browser

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/final/svg/gcsa-aegis-logo-reversed.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/final/svg/gcsa-aegis-logo-color.svg">
    <img src="assets/brand/final/svg/gcsa-aegis-logo-color.svg" alt="Aegis logo" width="112">
  </picture>
</p>

**English** | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md)

[![CI](https://github.com/gcsagroup/aegis-browser/actions/workflows/quality.yml/badge.svg?branch=main&event=push)](https://github.com/gcsagroup/aegis-browser/actions/workflows/quality.yml) [![C++ Unit Tests](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml/badge.svg?branch=main&event=push)](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml) [![Codacy Grade](https://app.codacy.com/project/badge/Grade/7b3008e649154ca0a7d5906c514488cc?branch=main)](https://app.codacy.com/gh/gcsagroup/aegis-browser/dashboard?branch=main) [![License: Apache-2.0](assets/badges/license.svg)](LICENSE) [![App Store (US) 1.0.3](https://img.shields.io/badge/App_Store_US-1.0.3-007AFF?logo=apple&logoColor=white)](https://apps.apple.com/us/app/gcsa-aegis/id6827988433)

**A local-first privacy and security browser with a controllable AI Agent.**

[Getting started](#getting-started) · [Platform progress](#platform-progress) · [Roadmap](docs/roadmap.md) · [Documentation](docs/README.md)

Aegis Browser 1.0.3 is available for iPhone and iPad. This maintenance release updates the website, support and privacy policy links in Settings → About, where open source notices are also available offline. [Release notes](https://github.com/gcsagroup/aegis-browser/releases/tag/ios/1.0.3-release.20)

## Desktop account and sync

Signing in from the toolbar avatar, the shield menu, **Aegis Link**, or **Proxy settings** opens a separate tab in the same window. Your original page stays open. Selecting sign-in again brings the existing sign-in tab to the front without reloading the form.

In a regular Windows x64 window, the shield menu shows **Direct connection** when signed out. Select **Sign in to Aegis Link** to open the sign-in tab. Once signed in, the gear opens proxy settings.

On first launch, choose **Sign in to Aegis Link** or **Not now** in the welcome window. Signing in from the welcome window or the toolbar avatar opens the browser’s New Tab page. If an external link started the browser, it opens that link after the welcome window closes. Open the toolbar avatar to see your account name and email. **Manage your Aegis Link account** opens the portal account overview (`/account`) directly. Choose **Sign out of Aegis Browser** in the avatar menu or account settings to open the same confirmation dialog in the current tab. Extensions stay installed by default. You can review and choose to remove eligible account extensions and their data from this device. **Your account in Aegis Browser** lets you choose what to sync. Enabled items sync automatically after sign-in.

Sign in to the same account on each device with **Bookmarks** enabled. On a profile’s first sign-in, its bookmarks bar, other bookmarks, mobile bookmarks and subfolders merge automatically with the account. Other enabled categories also sync automatically on first sign-in. Entries kept private across account changes or upgrades stay on the device. Later edits, moves and deletions sync by bookmark. On upgrade, bookmarks in the original account folder move back to the bookmarks bar. If two devices make conflicting edits, choose **Resolve sync issues** on the account page. Older passphrase-encrypted copies require their original passphrase once.

All eight categories start on for a new account, including browsing history. History sync adds no date or visit-count limit and excludes open tabs. Browser retention policies and the 2 MiB encrypted collection limit still apply. Previously synced visits removed by a browser can also disappear from other devices. Switches take effect immediately and previously saved choices are preserved. After switching accounts or signing back in, older visits of uncertain ownership stay on this device. New visits follow the history switch.

For Windows and Android development, set `AEGIS_LINK_DEV_PORTAL` to the same LAN origin, such as `https://192.168.1.20:5276`. See the [local relay setup](docs/acceptance/android-link-sync.zh-CN.md). Packagers select `aegis_link_environment` and `aegis_link_portal` with GN. Testing and production require an explicit HTTPS domain. The Windows and macOS release presets read `AEGIS_LINK_PRODUCTION_PORTAL` when GN generates the build.

## Core capabilities

| Capability | What it does | Platform and current stage |
| --- | --- | --- |
| Privacy browsing | Reduces tracking and risky navigation through link, cookie, phishing and selected fingerprint protections; the native app isolates standard and private profiles. | macOS: in source, runtime acceptance pending. iOS/iPadOS: supports private browsing with separate session state and confirmation before saving content or sending it to a model. |
| Controllable Agent | Shows plans, keeps actions under browser policy and asks before sensitive operations. | macOS: in source, runtime acceptance pending. iOS/iPadOS: confirmed page-to-model requests and separately authorized organization of saved bookmarks. |
| Native downloads | Uses Chromium's browser download surfaces and bounded download paths. | macOS: in source, runtime acceptance pending. |
| Access policy | Routes selected traffic through native proxy components and fails closed when a required route is unavailable. | macOS: in source, integration and real-network acceptance pending. |

## Getting started

### Desktop account and sync

On first launch, choose **Sign in** or **Continue without signing in** in the welcome window. After signing in, open the toolbar avatar to see your account name and email. **Manage your Aegis Link account** opens the portal account overview directly. **Your account in Aegis Browser** lets you choose what to sync. Select **Sync now** to open your browser homepage and sync in the background.

Save bookmarks in the **Aegis Link · email** folder on the bookmarks bar. Font sync includes default and minimum sizes. Sign in to the same account on your other device. If both copies change, open your browser account and choose **Resolve sync issues** to select the copy to keep. Collections encrypted by an older release need the original passphrase once for migration.

### Prepare the development environment

Install Git, [mise](https://mise.jdx.dev/), ripgrep (`rg`) and a C++20 compiler (`clang++` by default). On macOS: `xcode-select --install` for Command Line Tools and `brew install ripgrep` if using Homebrew. Review [`.mise.toml`](.mise.toml) before trusting its pinned toolchain.

```bash
git clone https://github.com/gcsagroup/aegis-browser.git
cd aegis-browser
mise trust .mise.toml
mise install
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm run quality:fast
```

This runs shared workspace checks, without fetching Chromium or building either native app.

### Build the macOS browser from source

The [Browser guide](apps/browser/README.md) covers host dependencies, `depot_tools`, the separate Chromium checkout, patch replay, builds and verification.

### Configure Aegis Link for desktop builds

For Windows and Android development, set `AEGIS_LINK_DEV_PORTAL` to the same LAN origin, such as `https://192.168.1.20:5276`. See the [local relay setup](docs/acceptance/android-link-sync.zh-CN.md). Packagers select `aegis_link_environment` and `aegis_link_portal` with GN. Testing and production require an explicit HTTPS domain. The Windows and macOS release presets read `AEGIS_LINK_PRODUCTION_PORTAL` when GN generates the build.

### Open the iOS project

Open `apps/ios/Aegis.xcodeproj`; follow the [iOS guide](apps/ios/README.md) for Xcode and iPhone/iPad Simulator setup. XcodeGen is needed only to regenerate the project.

## Platform progress

| Platform | Stage | Status |
| --- | --- | --- |
| iOS / iPadOS | Shipped, in maintenance | GeoSite rule recovery and address bar fixes have landed on upstream main. [Source changes](https://github.com/gcsagroup/aegis-browser/pull/287) · [US App Store](https://apps.apple.com/us/app/gcsa-aegis/id6827988433) · [Hong Kong App Store](https://apps.apple.com/hk/app/gcsa-aegis/id6827988433) |
| macOS | Release qualification | The three-part Bot channel is retired. The old [0.8.0 ad-hoc.1](https://github.com/gcsagroup/aegis-browser/releases/tag/candidate/macos/0.8.0-ad-hoc.1) package remains downloadable only. The current rehearsal is the four-part `macos-stable` `ad-hoc` operation and does not import a Developer ID. Public signing, notarization and Sparkle publishing are still pending. [Stable updates](docs/development/macos-stable.zh-CN.md) |
| Windows | Colleague-owned | A colleague owns the Windows source port and native acceptance. Runner admission and native build, test, browser and installer acceptance remain paused under the recorded decision. This line does not block iOS or macOS. |
| Android | Packaging validation | The delivery workflow now separates Chromium compilation from signing. The Alpha 0.8.0 (build 1) packaging attempt [failed on December 1, 2026](https://github.com/gcsagroup/aegis-browser/actions/runs/46476949318). On December 2, a [retry failed](https://github.com/gcsagroup/aegis-browser/actions/runs/46828744951) and a [later attempt was cancelled](https://github.com/gcsagroup/aegis-browser/actions/runs/46881472053). As of December 4, no package for this build had been published upstream. [Delivery changes](https://github.com/gcsagroup/aegis-browser/pull/310) |
| Linux | Evaluation | Source and evaluation entry points are available. |

iOS maintenance and macOS release qualification proceed together. Windows stays with the colleague who owns that track. See the [roadmap](docs/roadmap.md) for the Access order and release criteria.

## Privacy and AI

Page summaries use a bounded snapshot that the browser validates and redacts; sensitive pages fall back to an on-device heuristic. A remote summary request can send bounded, redacted page content to a user-selected compatible model endpoint. Non-loopback use requires explicit destination selection and confirmation. Browser Agent actions remain under browser-owned policy, with separate confirmation for sensitive actions. The iOS page assistant can request user-configured models after redaction preview and destination confirmation. Synthetic-model tests do not establish external service quality; the model cannot invoke browser action tools. These controls do not establish a general data-loss-prevention boundary; see the [architecture and privacy boundaries](docs/architecture.md).

## Architecture

| Directory | Responsibility |
| --- | --- |
| [`packages/core`](packages/core) | Shared TypeScript policies, generated assets and Agent contracts. |
| [`apps/browser`](apps/browser) | Chromium fork, native services, builds and desktop packaging. |
| [`apps/ios`](apps/ios) | Native SwiftUI/WKWebView app and embedded extensions. |

## Contributing and documentation

### Contributing

Fork [`gcsagroup/aegis-browser`](https://github.com/gcsagroup/aegis-browser) and open a focused PR against upstream `main`, with validation results and known limitations.

### Documentation

[Documentation index](docs/README.md) · [Architecture](docs/architecture.md) · [Research](docs/research-map.md) · [Historical audits](docs/audit/README.md) · [Changelog](CHANGELOG.md)

### License and acknowledgements

GCSA-authored source uses [Apache-2.0](LICENSE). Third-party components retain their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md).

<details>
<summary>What the badges show</summary>

- **CI:** public `main` quality checks.
- **C++ Unit Tests:** standalone Access tests, Chromium GoogleTest wiring and patch checks.
- **Codacy Grade:** upstream `main` static analysis, not test coverage.
- **App Store:** the public iOS/iPadOS version.

The CI and analysis badges describe source checks.

</details>
