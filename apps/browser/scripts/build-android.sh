#!/usr/bin/env bash
# 在 Linux 上编 chrome_public_apk。macOS 会立刻退出并说明原因。
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

SRC="$CHROMIUM_ROOT/src"
OUT="${OUT_DIR:-$SRC/out/AegisAndroid}"
ARGS_FILE="$ROOT_DIR/args/aegis-android.gn"

# 标准 APK 与 AAB 都是 arm64。只在验证过的输出目录构建，避免沿用外部或其他架构的旧库。
build_android_vault() {
  export AEGIS_LINK_ANDROID_VAULT_DIR="$OUT/aegis-link-vault"
  python3 -B "$ROOT_DIR/scripts/build-android-vault.py" arm64 "$AEGIS_LINK_ANDROID_VAULT_DIR"
}

bundle_profile=""
if [[ "$#" -ne 0 ]]; then
  if [[ "$#" != 2 || "$1" != --app-bundle || ! "$2" =~ ^(alpha|beta|release)$ ]]; then
    echo "Usage: build-android.sh [--app-bundle alpha|beta|release]" >&2
    exit 2
  fi
  bundle_profile="$2"
fi

need_gb="${AEGIS_ANDROID_MIN_FREE_GB:-80}"

fail_host() {
  cat <<EOF
无法在本机编 Android APK。

Chromium $VERSION_PIN 写明：Building the Android client on Windows or Mac is not supported.

这台 Mac 可以当工作机，编译需要使用现有受支持的 x86-64 Linux 环境。
磁盘建议至少空余 ${need_gb}GB（Android 依赖 + out/AegisAndroid）。

下一步见 apps/browser/docs/android.md
EOF
  exit 2
}

VERSION_PIN="$(read_pinned_value "$VERSION_FILE")"

if [[ "$(uname -s)" != "Linux" ]]; then
  fail_host
fi

host_arch="$(uname -m)"
if [[ "$host_arch" != x86_64 ]]; then
  if [[ "$host_arch" == aarch64 && "${AEGIS_ANDROID_ALLOW_ARM64_HOST:-}" == "1" ]]; then
    echo "Experimental Linux ARM64 host; pinned x86-64 tools require working emulation." >&2
  elif [[ -z "$bundle_profile" || ! "$host_arch" =~ ^(aarch64|arm64)$ || "${AEGIS_ANDROID_EXPERIMENTAL_ARM64:-}" != true ]]; then
    echo "Android 构建宿主必须为 x86-64 Linux；不自动改用旧版 QEMU 构建路径。" >&2
    echo "本地 ARM64（如 colima）需显式设置 AEGIS_ANDROID_ALLOW_ARM64_HOST=1。" >&2
    exit 2
  fi
fi

free_gb="$(df -Pk "$CHROMIUM_ROOT" 2>/dev/null | awk 'NR==2 {print int($4/1024/1024)}')"
if [[ -n "$free_gb" && "$free_gb" -lt "$need_gb" ]]; then
  echo "磁盘只剩 ${free_gb}GB，Android 构建需要约 ${need_gb}GB。先腾空间。"
  exit 2
fi

if [[ ! -d "$SRC" ]]; then
  echo "Chromium src missing — 在 Linux 上先跑 fetch，并给 .gclient 加上 target_os = ['android']"
  exit 1
fi

if ! grep -q "android" "$CHROMIUM_ROOT/.gclient" 2>/dev/null; then
  echo ".gclient 没有 target_os android。先："
  echo "  bash $ROOT_DIR/scripts/enable-android-gclient.sh"
  echo "  pnpm --filter @gcsa-aegis/browser sync"
  exit 1
fi

# 旧实现会先覆盖 overlay，再直接复用旧 build.ninja，可能把 151 缓存
# 和 153 产品输入混在一起。构建只接受已完成迁移且可重放的干净源码。
python3 "$ROOT_DIR/scripts/verify-build-source.py" --source "$SRC" --platform android
if [[ -n "$bundle_profile" ]]; then
  if [[ ! "${GITHUB_RUN_ID:-}" =~ ^[1-9][0-9]{0,15}$ || "${GITHUB_RUN_ATTEMPT:-}" != 1 ||
        ! "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ||
        "$OUT" != "$SRC/out/AegisAndroidDelivery-$GITHUB_RUN_ID-1" ||
        -L "$SRC/out" || -e "$OUT" || -L "$OUT" ]]; then
    echo "Android App Bundle requires a new output directory for this producer run." >&2
    exit 1
  fi
  ensure_depot_tools_on_path
  cd "$SRC"
  mkdir -p out
  mkdir "$OUT"
  printf '%s\n%s\n' "$GITHUB_RUN_ID" "$GITHUB_SHA" > "$OUT/.aegis-producer"
  args="$(cat "$ARGS_FILE")"
  if [[ ! "${AEGIS_ANDROID_VERSION_NAME:-}" =~ ^(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2,3}$ ||
        ! "${AEGIS_ANDROID_VERSION_CODE:-}" =~ ^[1-9][0-9]*$ ]]; then
    echo "Android App Bundle requires committed versionName and versionCode." >&2
    exit 1
  fi
  case "$bundle_profile" in
    alpha) browser_channel=canary; product_channel=alpha ;;
    beta) browser_channel=beta; product_channel=beta ;;
    release) browser_channel=stable; product_channel=stable ;;
  esac
  args="$(sed -E "s/^android_override_version_name = .*/android_override_version_name = \"$AEGIS_ANDROID_VERSION_NAME\"/;
    s/^android_channel = .*/android_channel = \"$browser_channel\"/;
    s/^aegis_android_access_product_channel = .*/aegis_android_access_product_channel = \"$product_channel\"/;
    s/^android_override_version_code = .*/android_override_version_code = \"$AEGIS_ANDROID_VERSION_CODE\"/" <<< "$args")"
  if [[ "$bundle_profile" == release ]]; then
    args="$(sed -E 's/^symbol_level = [0-9]+$/symbol_level = 1/' <<< "$args")"
    if ! grep -qx 'symbol_level = 1' <<< "$args"; then
      echo "Android Release requires effective native symbol generation." >&2
      exit 1
    fi
  fi
  args="$(printf '%s\n%s' "$args" 'debuggable_apks = false')"
  if [[ "$host_arch" =~ ^(aarch64|arm64)$ && "${AEGIS_ANDROID_EXPERIMENTAL_ARM64:-}" == true ]]; then
    # The pinned Linux Rust and Clang host tools are x86-64 binaries. Keep
    # their generated host targets x86-64 while Android remains arm64.
    args="$(printf '%s\n%s' "$args" 'host_cpu = "x64"')"
  fi
  if [[ "$bundle_profile" != release ]]; then
    bash "$ROOT_DIR/scripts/build-android-access-core.sh" "$SRC" "$OUT"
  fi
  bash "$ROOT_DIR/scripts/build-android-torrent.sh" "$OUT"
  build_android_vault
  configure_delivery_ccache
  gn gen "$OUT" --args="$args" --fail-on-unused-args
  autoninja -C "$OUT" chrome_public_bundle
  python3 -B "$ROOT_DIR/scripts/verify-file-viewer-resources.py" --product --src "$SRC" --out "$OUT" "$OUT/apks/ChromePublic.aab"
  python3 "$ROOT_DIR/scripts/verify-build-source.py" --source "$SRC" --platform android
  exit 0
fi
if [[ "$OUT" != "$SRC/out/AegisAndroid" || -L "$SRC/out" || -L "$OUT" ]]; then
  echo "Android 只使用固定的实际输出目录：$SRC/out/AegisAndroid" >&2
  exit 1
fi
if [[ -f "$OUT/build.ninja" ]] && ! gn_args_match "$ARGS_FILE" "$OUT/args.gn"; then
  echo "已有 Android 构建参数与当前配置不同；请先核对并重新生成，禁止沿用旧构建图。" >&2
  exit 1
fi
ensure_depot_tools_on_path

cd "$SRC"
bash "$ROOT_DIR/scripts/build-android-torrent.sh" "$OUT"
bash "$ROOT_DIR/scripts/build-android-access-core.sh" "$SRC" "$OUT"
build_android_vault
# 门户与开发证书来自环境变量，args.gn 文本相同也需更新依赖图。
gn gen "$OUT" --args="$(cat "$ARGS_FILE")" --fail-on-unused-args

echo "Building chrome_public_apk at $OUT…"
autoninja -C "$OUT" chrome_public_apk
python3 "$ROOT_DIR/scripts/verify-file-viewer-resources.py" --product --src "$SRC" --out "$OUT" "$OUT/apks/ChromePublic.apk"
echo "APK: $OUT/apks/ChromePublic.apk"
ls -lh "$OUT/apks/ChromePublic.apk"
