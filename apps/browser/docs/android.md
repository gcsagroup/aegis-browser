> **2026-11-24 · 安全更新源码候选**　桌面 `158.0.8127.89`、Android `158.0.8127.92`。包含官方 Variations 输入校验修复 CVE-2026-134401；未标注已被利用。原 Ver 7.5 (344) 产物仍对应旧内核及原构建提交，不作为本候选验收。新版本编译、三平台签名和实机升级验收尚未完成；下次真实编译前递增产品构建号。

> **2026-11-21 · Chromium 158 原生回归候选**　准备 Ver 7.5 (344)，桌面 `158.0.8127.37`、Android `158.0.8127.42`。保留原补丁前缀，当前桌面542项、Android359项。修复预取工厂、Agent导航和原生测试前提，并保留升级前的Aegis菜单统计编号。补丁回放不代替原生验收，最终本地构建、回归、独立复查与CI仍须完成；Android本轮仅验证源码，Windows暂缓，未完成签名或发行。详见[验证记录](../../../docs/audit/upstream-158-2026-11-20.zh-CN.md)。

> **2026-11-14**：本轮Android源码为正式 Stable `157.0.8103.78`，桌面为 `157.0.8103.79`；使用独立335项补丁，含310产品版本准备。原主线新增账户、本地核心及诊断功能按既定Mac平台设计验证，不宣称Android已实现。APK、原签名及真机验收仍待完成。

[**English**](./android.md) | [简体中文](./android.zh-CN.md) | [繁體中文](./android.zh-TW.md)

# Android status: No-Go

Android 当前的 Chromium 版本与提交记录在[平台版本文件](../ci-pins/android.json)。

This document covers the Android browser target only. iOS and a WebView wrapper are outside the current product scope.

## Current evidence boundary

- 2026-11-11 Android 源码候选为正式 Stable `157.0.8103.50`，桌面为 `157.0.8103.51`。334 个 Android 补丁已独立回放通过；APK 构建、原签名和真实设备验收仍未完成。
- 2026-11-07 Android 正式 Stable 为 `157.0.8103.46`，桌面为 `157.0.8103.39`。Android 独立回放通过 328 个 Chromium 补丁和 3 个 V8 补丁。APK 构建、发行签名和实机验收待完成。
- 2026-11-01 Android 源码候选使用正式 Stable `156.0.8078.79`；桌面为 `156.0.8078.80`。Android 保留独立 pin 与补丁目录，325 个 Chromium 和 3 个 V8 补丁回放通过。尚未编译 APK、签名或实机验收；真实构建前递增产品版本，不能使用历史产物冒充本版本验收。
- The reserved application ID is `com.gcsa.aegis`; reservation does not establish a valid package or Play identity.
- The 2026-10-09 source candidate is Ver 2.2 (144), versionCode `2002000144`, with 276 Chromium patches and 3 V8 patches. Full Chromium replay passed; its tree differs from the verified desktop source only in official `chrome/VERSION`. This preserves the shared Agent fixes and desktop-only gesture guards; it does not enable desktop gestures on Android. APK build, signing, package identity and physical-device acceptance remain pending.
- There is no current identity-bound APK or AAB. A historical file such as `$HOME/Desktop/GCSA-aegis.apk` cannot be mapped to the current source and is not an RC.
- v2 source resolves the public page behind the full-page Agent tab and binds current-page tasks to that document. Page capture, redaction, navigation invalidation, and results still require physical-device acceptance.
- v2 source places the process-wide remote-debugging latch in front of Android DevTools HTTP/socket startup, including deferred startup. Once an Incognito Profile trips the latch, pending and later starts are rejected for the rest of the process; physical-device validation remains open.

Android remains **No-Go** until a current-source build and device acceptance are complete.

## Supported build environment

The Android package check uses a hardened XML parser for launcher icons and themes. In the build's Python virtual environment, run `python3 -m pip install -r apps/browser/scripts/grit-test-requirements.txt` from the repository root. CI uses the same dependency pin.

Chromium Android clients cannot be built directly on macOS or Windows. This project requires a separate, supported **x86-64 Linux** checkout with:

- at least 200 GB of available disk space;
- enough memory for a Chromium build;
- the pinned Chromium base and exact patch inputs; and
- no reuse of the macOS checkout as an Android build tree.

Historical ARM64 Linux and QEMU experiments are not the current reproducible build gate.

## Future build entry point

The following commands fetch or synchronize network content. Run them only in an approved Linux environment and only after the exact source identity is fixed.

```bash
export PATH="$HOME/depot_tools:$PATH"

pnpm --filter @gcsa-aegis/browser fetch
bash apps/browser/scripts/enable-android-gclient.sh
pnpm --filter @gcsa-aegis/browser apply-patches
pnpm --filter @gcsa-aegis/browser sync
pnpm --filter @gcsa-aegis/browser build:android
pnpm --filter @gcsa-aegis/browser package:android
```

Expected candidate paths, which **do not currently exist as accepted outputs**, are:

- `$CHROMIUM_ROOT/src/out/AegisAndroid/apks/ChromePublic.apk`
- `apps/browser/dist/GCSA-aegis.apk`
- application ID: `com.gcsa.aegis`
- launcher name: `GCSA-aegis`

An AAB path and Play signing identity must be defined and verified before store work.

## Acceptance criteria

1. In a clean x86-64 Linux checkout, replay all 276 Chromium patches and 3 V8 patches from the independent Android pin, then verify the complete source tree and product version.
2. Build successfully and create a manifest that binds the repository commit, Chromium commit, both patch-series identities, GN arguments, and APK/AAB SHA-256.
3. Verify final package ID, version, launcher name, icons, permissions, native libraries, and signing structure.
4. 在专用实机保留旧版资料，以原包名和签名安装升级包，核对资料兼容、正常网页、`chrome://aegis`与核心保护。首次安装另用隔离设备验证，不通过卸载旧版规避升级兼容问题。
5. Verify page capture, document binding, redaction, confirmation, navigation invalidation, and result handling on device.
6. Run startup, background/foreground, crash, storage, update, and network acceptance without residual processes or unexplained outbound traffic, and verify that delayed DevTools startup cannot bypass the Incognito process latch.
7. Treat a passing internal candidate as separate from Play publication readiness.

## Play Store boundary

See [Play Store readiness](./play-store.md). The project currently has no production upload key, Play Console application, uploaded artifact, or approved Data Safety declaration.

## Deliberately out of scope

- iOS or a WebView shell
- CDP as an Android product feature
- a local model sidecar as an Android promise
- building Android in the existing macOS checkout

Related public documents: [Browser README](../README.md) and [fork architecture](./fork-architecture.md).
