#!/usr/bin/env bash
# 与 GN 的 arm64 下载库打包目标共用同一路径。
set -euo pipefail
browser="$(cd "$(dirname "$0")/.." && pwd -P)"
out="${1:?缺少 GN 输出目录}"
mkdir -p "$out"
out="$(cd "$out" && pwd -P)"
if [[ -z "${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}" && -n "${ANDROID_SDK_ROOT:-}" ]]; then
  ANDROID_NDK_HOME="$ANDROID_SDK_ROOT/ndk/30.0.16248370"
  export ANDROID_NDK_HOME
fi
python3 -B "$browser/mobile-torrent/build.py" android \
  "$(dirname "$out")/.aegis-torrent-input/$(basename "$out")"
