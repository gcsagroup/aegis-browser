> **2026-11-24 · 安全更新源码候选**　桌面 `158.0.8127.89`、Android `158.0.8127.92`。包含官方 Variations 输入校验修复 CVE-2026-134401；未标注已被利用。原 Ver 7.5 (344) 产物仍对应旧内核及原构建提交，不作为本候选验收。新版本编译、三平台签名和实机升级验收尚未完成；下次真实编译前递增产品构建号。

> **2026-11-21 · Chromium 158 原生回归候选**　准备 Ver 7.5 (344)，桌面 `158.0.8127.37`、Android `158.0.8127.42`。保留原补丁前缀，当前桌面558项、Android359项。修复预取工厂、Agent导航和原生测试前提，并保留升级前的Aegis菜单统计编号。补丁回放不代替原生验收，最终本地构建、回归、独立复查与CI仍须完成；Android本轮仅验证源码，Windows暂缓，未完成签名或发行。详见[验证记录](../../docs/audit/upstream-158-2026-11-20.zh-CN.md)。

> **2026-11-15 · 主线额度功能整合候选**　准备 Ver 7.1 (314)，桌面 `157.0.8103.79`、Android `157.0.8103.78`。保留既有功能，并纳入已合入主线的额度显示、刷新和代理开启后重载。当前只完成源码准备，完整构建、原生验收及正式发行仍待完成。详见[本轮说明](../../docs/audit/upstream-quota-integration-2026-11-15.zh-CN.md)。

> **2026-11-14 · 新主线整合候选**　桌面 `157.0.8103.79`、Android `157.0.8103.78`，产品准备为 Ver 7.0 (310)。已纳入主线账户、代理、诊断及Windows卸载文案，并保留既有功能；真实构建与发行尚未完成。详见[本轮说明](../../docs/audit/upstream-157-79-main-2026-11-14.zh-CN.md)。

[**English**](./README.md) | [简体中文](./README.zh-CN.md) | [繁體中文](./README.zh-TW.md)

# GCSA-aegis Browser

[![C++ Unit Tests](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml/badge.svg?branch=main)](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml)

GCSA-aegis Browser integrates privacy and security controls into Chromium and its engine.

Policy logic originates in `packages/core` and is integrated through generated rule snapshots, an embedded policy worker, Chromium browser services, and Blink/V8 hooks.

> **2026-11-11 · 安全更新源码候选**　桌面正式 Stable 为 `157.0.8103.51`，Android 为 `157.0.8103.50`。309 候选的 364 个桌面、334 个 Android 补丁已独立回放通过；源码准备完成，最终构建与三平台发行验收尚未完成。

> **2026-11-07 · 安全更新源码候选**　桌面正式 Stable 为 `157.0.8103.39`，Android 为 `157.0.8103.46`。桌面 358 个、Android 328 个 Chromium 补丁和两套各 3 个 V8 补丁均已回放。三平台构建、签名和实机验收待完成。[本轮证据](../../docs/audit/upstream-157-2026-11-07.zh-CN.md)

> **2026-11-01 · 安全更新源码候选：** 桌面更新至 `156.0.8078.80`，Android 更新至 `156.0.8078.79`。338 个桌面、325 个 Android 及两套各 3 个 V8 补丁回放通过。尚未编译或实机验收；原 303 构建失败证据保留，下次真实编译前递增产品版本。详见[本轮证据](../../docs/audit/upstream-156-80-2026-11-01.zh-CN.md)。

> **2026-10-14 · 安全更新源码候选：** 桌面更新至 `155.0.8059.80`，Android 更新至 `155.0.8059.79`，产品预备版本为 Ver 5.0 (208)。已完整回放补丁并扩展新功能验收清单；尚未编译、验收或正式发布，现有 App 不受本次源码准备影响。见[本轮证据](../../docs/audit/upstream-155-80-2026-10-14.zh-CN.md)。

> **2026-10-09 · Chromium 155 与 Quinn 改动整合：** 本次源码更新统一纳入原生鼠标手势、Quinn 的 W2 双节点租约/双 relay 与 SM-00 离线预检、Agent 修复及 iOS 下载恢复修复。Mac 候选为 Ver 2.2 (144)，桌面基线 `155.0.8059.40`；整合范围、验收和保留边界见[整合记录](../../docs/audit/main-quinn-integration-2026-10-09.zh-CN.md)，合入路径为 [#32](https://github.com/gcsagroup/aegis-browser/pull/32)。网络计量仍是本地原型，正式跨平台发行尚未完成。

> **Historical evidence (2026-09-22):** The macOS Ver 2.0 (061) results, including 539 native regressions, belong only to the candidate identified in the [audit record](../../docs/audit/p1-p2-followup-2026-09-22.zh-CN.md). They do not establish acceptance of the current source.

macOS is the current focus; runtime, real-network and distribution validation remain open. Other platforms follow the [roadmap](../../docs/roadmap.md).

The [2026-09-10 audit](../../docs/audit/main-consolidation-2026-09-10.md) records historical replay and test results, not qualification of the current source.

## Pinned Chromium base

| File | Meaning |
|---|---|
| [CHROMIUM_VERSION](./CHROMIUM_VERSION) | 当前桌面源码使用的 Chromium 版本 |
| [CHROMIUM_COMMIT](./CHROMIUM_COMMIT) | Exact Chromium commit used as the patch base |

The pin is a fixed snapshot. It does not track newer Stable releases automatically.

## Documentation

- [Fork architecture](./docs/fork-architecture.md)
- [Android build and acceptance status](./docs/android.md)
- [Play Store readiness draft](./docs/play-store.md)

- [Overlay synchronization rules](./docs/overlay.md)
- [Chromium tree layout](./docs/tree-layout.md)
- [Patch maintenance notes](./patches/README.md)

## Repository layout

```text
apps/browser/
  args/                 GN configurations
  overlay/              expected integration source
  patches/series        ordered Chromium patch list
  patches/v8/series     ordered nested V8 patch list
  scripts/              fetch, replay, build, run, verify, and package tools
  docs/                 public and development documentation
```

Chromium source is kept outside this repository. A typical local setup is:

```bash
export REPO_ROOT="$HOME/Projects/GCSA-aegis"
export CHROMIUM_ROOT="$HOME/Projects/GCSA-aegis-build/macos"
```

The Chromium root may also be recorded in `apps/browser/.chromium-root`, which is ignored by Git.

Keep platform workspaces under one sibling `GCSA-aegis-build` directory: `macos`, `android`, and `shared/chromium` for an existing shared checkout. The commands below describe initial setup; an existing linked Mac workspace without its own `.gclient` must not be fetched again. Select `shared/chromium` explicitly for shared dependency updates, and `android` for Android work. Preserve the fixed acceptance App path and historical evidence; moving source directories is not a rebuild or a new release.

## Local workflow

Complete the [workspace setup](../../README.md#getting-started) first. Run commands from the repository root with the mise toolchain active (`mise exec -- <command>` if needed). Bootstrap, fetch, sync and dependency downloads use the network.

```bash
# Prepare depot_tools.
pnpm --filter @gcsa-aegis/browser bootstrap

# Fetch the pinned Chromium source. This requires tens of gigabytes.
pnpm --filter @gcsa-aegis/browser run fetch

# Replay the ordered Chromium and nested V8 patch series.
pnpm --filter @gcsa-aegis/browser apply-patches

# Prepare the pinned libtorrent source used by local BT builds.
pnpm --filter @gcsa-aegis/browser bootstrap:libtorrent

# Build and run the component development app.
pnpm --filter @gcsa-aegis/browser build
pnpm run browser:run

# Produce a non-component Release build-tree input.
pnpm --filter @gcsa-aegis/browser build:release
pnpm --filter @gcsa-aegis/browser run:release

# Inspect checkout, patch, overlay, and output state.
pnpm --filter @gcsa-aegis/browser status

# Run repository and browser-script gates.
pnpm run quality:fast
pnpm --filter @gcsa-aegis/browser test:scripts

# Optional: verify a keyless local model's native Agent tool-call contract.
node apps/browser/scripts/verify-agent-local-model.mjs \
  --base-url http://127.0.0.1:8000/v1 --model MODEL --rounds 2
```

The local-model preflight stores neither full prompts nor raw responses. It
checks model discovery plus repeated route, plan, and execution calls; it does
not replace an end-to-end run in the actual browser.

Use the shared [Windows UI acceptance script](./scripts/windows-agent-ui-acceptance.ps1), not independently maintained server copies.
First run its [script self-test](./scripts/windows-agent-ui-acceptance_test.ps1) with a Windows Node `-NodePath` and a new `-EvidenceDir`.
This validates process arguments and compiles the window helper; it does not establish UI acceptance. Actual interaction requires an unlocked desktop and must not automatically approve another application's firewall prompt.

The common output locations are:

- `$CHROMIUM_ROOT/src/out/AegisLocalDev`: component development output.
- `$CHROMIUM_ROOT/src/out/AegisRelease`: non-component Release build-tree input.
- `apps/browser/dist`: packaging output, only after identity and release gates pass.

Build success alone does not promote an output to RC or release status.

The Windows, macOS and Android Chromium builds enable H.264 video and AAC audio for MP4 playback, including Media Source Extensions. Before reusing a macOS component or Android APK build directory created with the old codec settings, regenerate its GN arguments from the [macOS development profile](./args/aegis.gn) or [Android profile](./args/aegis-android.gn). The macOS release build regenerates its arguments on each build. The iOS app uses the system WebKit media stack.

## Patch and overlay model

`overlay/` holds the expected integration source. Export changes into the ordered [Chromium](./patches/series) and [V8](./patches/v8/series) patch lists, then replay them on the pinned bases. Those lists define the current inventory; historical counts and tree hashes belong in [audit records](../../docs/audit/README.md).

A listed patch is not proof of successful replay, build or runtime validation.

## Product boundaries

The current desktop source includes:

- tracker, link, cookie, bounce, and phishing protections;
- Blink fingerprint farbling for selected Canvas, Audio, WebGL, and WebGPU surfaces;
- native HTTP(S), Metalink, Torrent, and Magnet download integration;
- local heuristic summaries and user-configured OpenAI-, Claude (Anthropic)-, or Gemini-compatible APIs;
- Browser Agent v2 with model-first goal routing, visible planning, a browser-owned execute/observe/verify loop, common-task shortcuts, scheduled automation, scoped bookmark/URL/page/download tools, exact approvals, and mandatory user takeover before final purchase;
- observe-only MinerGuard signals; and
- an opt-in, disabled-by-default V8 bytecode-shadow research path.

These boundaries matter:

- MinerGuard observes and reports; it does not stop scripts, workers, or network traffic.
- Fingerprint farbling reduces selected stable surfaces; it does not make a browser unidentifiable.
- Remote summary requests require user confirmation and browser-side redaction. HTTPS endpoints are allowed; plain HTTP is restricted to numeric loopback addresses.
- API keys are optional, stored through operating-system encryption for the current browser profile, and are not shown back in plaintext.
- Android page capture and current-page binding exist in v2 source; their runtime qualification depends on the current APK's physical-device acceptance.

Downloads appear in Chromium's native `chrome://downloads` and `chrome://settings/downloads` surfaces. Video extraction, media conversion, a standalone FFmpeg command-line tool, and a bundled download extension are outside the product scope.

## Release boundary

Before any desktop publication, the same candidate must have:

1. a clean replay from the pinned base;
2. a manifest that binds the repository commit, Chromium commit, both patch-series identities, GN arguments, and artifact hashes;
3. passing affected native, script, and runtime tests;
4. product identity, signing, notarization, and packaging;
5. fresh-install and upgrade acceptance on representative systems; and
6. an explicit release decision.

## Android

Android shares the pinned Chromium base and is built from a clean x86-64 Linux checkout. A build becomes accepted only after the exact APK identity and physical-device runtime record are complete; macOS and Windows are not supported Chromium Android build hosts.

See [Android build and acceptance status](./docs/android.md) and [Play Store readiness draft](./docs/play-store.md). These commands are build entry points, not acceptance evidence by themselves:

```bash
pnpm --filter @gcsa-aegis/browser build:android
pnpm --filter @gcsa-aegis/browser package:android
```

## Network boundary

Local inspection, patch replay, and most repository tests can run without GitHub. Bootstrap, fetch, sync, EasyList updates, and missing Chromium dependencies may access external services. A running Chromium build may also generate network traffic independently of Git operations.

The Chromium fetch helper applies direct Git proxy overrides while retaining protocol and credential settings. GitHub CLI and CI downloads bypass proxies for GitHub hosts and preserve existing `no_proxy`/`NO_PROXY` exclusions. Environment and system proxies remain available to other dependency hosts, including PyPI and Chromium tooling.

Always review the exact command and candidate identity before using network, signing, packaging, or publication credentials.

### Browser updates

The Windows x64 production build pins the release public keys and uses the [native Chromium Updater](../../docs/windows-native-updater.zh-CN.md). Builds using GitHub Releases still require manual installation after the download is verified. See [update behavior](../../docs/github-browser-updates.zh-CN.md) and [Ver 1.1 (018) local acceptance](../../docs/ui-copy-acceptance.zh-CN.md).
