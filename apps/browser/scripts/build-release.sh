#!/usr/bin/env bash
# Build a self-contained (non-component) Aegis Browser.app for distribution.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

case "${1:-}" in
  "") ;;
  --stable-input)
    if [[ "${GITHUB_REPOSITORY:-}" != gcsagroup/aegis-browser || "${GITHUB_REF:-}" != refs/heads/main ||
          "${GITHUB_REF_PROTECTED:-}" != true || "${AEGIS_MACOS_PACKAGE_AFTER_BUILD:-0}" != 0 ]]; then
      echo "正式签名前的编译只允许在受保护的上游 main 运行" >&2
      exit 2
    fi
    ;;
  --ad-hoc-dmg)
    if [[ "${AEGIS_MACOS_PACKAGE_AFTER_BUILD:-0}" != 1 || "${MACOS_SIGNING_MODE:-ad-hoc}" != ad-hoc ]]; then
      printf 'The ad-hoc build output must be packaged by the ad-hoc DMG path.\n' >&2
      exit 2
    fi
    export MACOS_SIGNING_MODE=ad-hoc
    ;;
  *) printf 'Unknown release build option.\n' >&2; exit 2 ;;
esac

# 在占用构建目录前核对正式身份，后续验签使用同一张证书的指纹。
distribution_fingerprint=""
if [[ "${AEGIS_MACOS_PACKAGE_AFTER_BUILD:-0}" == 1 ]]; then
  export MACOS_SIGNING_MODE="${MACOS_SIGNING_MODE:-developer-id}"
fi
if [[ "${AEGIS_MACOS_PACKAGE_AFTER_BUILD:-0}" == 1 && "${MACOS_SIGNING_MODE:-}" == developer-id ]]; then
  if [[ "${AEGIS_MACOS_LOCAL_ACCEPTANCE:-0}" != 0 ]]; then
    echo "Developer ID 发行不能同时选择本地验收身份" >&2
    exit 2
  fi
  distribution_fingerprint="$(python3 "$ROOT_DIR/../../scripts/release/macos-developer-id.py" build-fingerprint)"
  export AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT="$distribution_fingerprint"
fi

ensure_depot_tools_on_path
detect_and_export_proxy >/dev/null 2>&1 || true

SRC="$CHROMIUM_ROOT/src"
OUT_REQUESTED="${OUT_DIR:-}"
ARGS_FILE="$ROOT_DIR/args/aegis-release.gn"

if [[ ! -d "$SRC" ]]; then
  echo "Chromium src missing — run fetch first."
  exit 1
fi

# 在任何 mkdir/mv/gn 写入前规范化并限定正式输出。build:release 只允许
# Chromium checkout 下唯一的 out/AegisRelease，不能借 OUT_DIR 写到别处。
SRC="$(cd "$SRC" && pwd -P)"
EXPECTED_OUT="$SRC/out/AegisRelease"
if [[ -z "$OUT_REQUESTED" ]]; then
  OUT_REQUESTED="$EXPECTED_OUT"
fi
if [[ "$OUT_REQUESTED" != "$EXPECTED_OUT" ]]; then
  echo "build:release OUT_DIR must be exactly: $EXPECTED_OUT" >&2
  echo "Refusing: $OUT_REQUESTED" >&2
  exit 1
fi
out_parent="$SRC/out"
if [[ -L "$out_parent" ]]; then
  echo "Release output parent must not be a symlink: $out_parent" >&2
  exit 1
fi
if [[ ! -e "$out_parent" ]]; then
  mkdir "$out_parent"
fi
if [[ ! -d "$out_parent" || "$(cd "$out_parent" && pwd -P)" != "$out_parent" ]]; then
  echo "Release output parent must be a real directory: $out_parent" >&2
  exit 1
fi
if [[ -L "$OUT_REQUESTED" ]]; then
  echo "Release OUT_DIR must not be a symlink: $OUT_REQUESTED" >&2
  exit 1
fi
OUT="$EXPECTED_OUT"
IDENTITY_DIR="$OUT/.aegis"
IDENTITY_HISTORY_DIR="$IDENTITY_DIR/history"
BUILD_INPUT="$IDENTITY_DIR/build-input.json"
BUILD_MANIFEST="$IDENTITY_DIR/build-manifest.json"
BUILD_LOCK="$IDENTITY_DIR/build.lock"
APP="$(desktop_app_path "$OUT")"
LEGACY_APP="$OUT/Chromium.app"

cd "$SRC"

# .aegis 及 history 是后续所有身份与归档写入的信任边界。先拒绝
# 预置 symlink，再规范化校验，避免在 identity begin 拒绝前已把旧产物
# 移到 OUT 之外。
if [[ -L "$IDENTITY_DIR" || -L "$IDENTITY_HISTORY_DIR" ]]; then
  echo "Release identity directories must not be symlinks: $IDENTITY_DIR" >&2
  exit 1
fi
mkdir -p "$IDENTITY_DIR"
if [[ "$(cd "$IDENTITY_DIR" && pwd -P)" != "$IDENTITY_DIR" ]]; then
  echo "Release identity directory resolves outside OUT: $IDENTITY_DIR" >&2
  exit 1
fi
for identity_file in \
  "$BUILD_INPUT" "$BUILD_INPUT.sha256" \
  "$BUILD_MANIFEST" "$BUILD_MANIFEST.sha256"; do
  if [[ -L "$identity_file" ]]; then
    echo "Release identity files must not be symlinks: $identity_file" >&2
    exit 1
  fi
done
if ! mkdir "$BUILD_LOCK" 2>/dev/null; then
  echo "Another build or package operation holds: $BUILD_LOCK" >&2
  exit 1
fi
release_build_lock() {
  if [[ -f "$BUILD_LOCK/package-owner" ]]; then
    rm "$BUILD_LOCK/package-owner"
  fi
  rmdir "$BUILD_LOCK" 2>/dev/null || true
}
trap release_build_lock EXIT

# 在归档旧应用之前核对编译输入，校验失败时保留上次可用的应用和清单。
python3 -B "$ROOT_DIR/scripts/verify-build-source.py" --source "$SRC"

# 一旦开始新构建，旧清单与旧 App 都不再代表“当前构建尝试”。在锁内
# 移到唯一 history 目录，确保 begin 阶段亲自观察到目标 App 不存在。
if [[ -f "$BUILD_INPUT" || -f "$BUILD_MANIFEST" || \
      -e "$APP" || -L "$APP" || \
      -e "$LEGACY_APP" || -L "$LEGACY_APP" ]]; then
  if [[ -L "$IDENTITY_HISTORY_DIR" ]]; then
    echo "Release identity history must not be a symlink: $IDENTITY_HISTORY_DIR" >&2
    exit 1
  fi
  mkdir -p "$IDENTITY_HISTORY_DIR"
  if [[ "$(cd "$IDENTITY_HISTORY_DIR" && pwd -P)" != "$IDENTITY_HISTORY_DIR" ]]; then
    echo "Release identity history resolves outside OUT: $IDENTITY_HISTORY_DIR" >&2
    exit 1
  fi
  history="$IDENTITY_HISTORY_DIR/$(date -u +%Y%m%dT%H%M%SZ)-$$"
  if [[ -e "$history" || -L "$history" ]] || ! mkdir "$history"; then
    echo "Refusing existing build history attempt: $history" >&2
    exit 1
  fi
  if [[ "$(cd "$history" && pwd -P)" != "$history" ]]; then
    echo "Build history attempt resolves outside OUT: $history" >&2
    exit 1
  fi
  for identity_file in \
    "$BUILD_INPUT" "$BUILD_INPUT.sha256" \
    "$BUILD_MANIFEST" "$BUILD_MANIFEST.sha256"; do
    if [[ -f "$identity_file" ]]; then
      mv "$identity_file" "$history/$(basename "$identity_file")"
    fi
  done
  if [[ -e "$APP" || -L "$APP" ]]; then
    mv "$APP" "$history/previous-$AEGIS_MAC_APP_BUNDLE_NAME"
  fi
  if [[ -e "$LEGACY_APP" || -L "$LEGACY_APP" ]]; then
    mv "$LEGACY_APP" "$history/legacy-Chromium.app"
  fi
fi
if [[ -e "$APP" || -L "$APP" ]]; then
  echo "Refusing to begin while the target App still exists: $APP" >&2
  exit 1
fi
if [[ -e "$LEGACY_APP" || -L "$LEGACY_APP" ]]; then
  echo "Refusing to begin while the legacy App still exists: $LEGACY_APP" >&2
  exit 1
fi

configure_delivery_ccache
gn_command=gn
ninja_command=autoninja
if [[ "${1:-}" == --ad-hoc-dmg || "${1:-}" == --stable-input ]]; then
  gn_command="$SRC/buildtools/mac/gn"
  ninja_command="$DEPOT_TOOLS_DIR/autoninja"
fi

echo "Generating $OUT with aegis-release.gn (is_component_build=false)…"
"$gn_command" gen "$OUT" --args="$(cat "$ARGS_FILE")"

identity_begin=(
  --phase begin
  --output "$BUILD_INPUT"
  --out-dir "$OUT"
  --lock "$BUILD_LOCK"
  --artifact "$APP"
)
if [[ "${AEGIS_ALLOW_DIRTY_IDENTITY:-0}" == "1" ]]; then
  identity_begin+=(--allow-dirty)
fi
echo "Freezing build inputs before compilation…"
node "$ROOT_DIR/scripts/write-build-identity.mjs" "${identity_begin[@]}"

echo "Building chrome at $OUT (this can take a long time)…"
"$ninja_command" -C "$OUT" chrome
python3 -B "$ROOT_DIR/scripts/verify-file-viewer-resources.py" --product --src "$SRC" --out "$OUT" "$APP"

# 固定证书签名会修改 App 内的 Mach-O 字节，必须发生在身份清单
# finalize 之前。启动流程不得再对已绑定产物做任何签名或修补。
if [[ "$(uname -s)" == Darwin && "${1:-}" != --ad-hoc-dmg && "${1:-}" != --stable-input ]]; then
  bash "$ROOT_DIR/scripts/sign-chromium-app.sh" "$APP" "$OUT" "$distribution_fingerprint"
fi

echo "Finalizing source-to-artifact identity…"
node "$ROOT_DIR/scripts/write-build-identity.mjs" \
  --phase finalize \
  --input "$BUILD_INPUT" \
  --output "$BUILD_MANIFEST" \
  --out-dir "$OUT" \
  --artifact "$APP" \
  --lock "$BUILD_LOCK"
echo "Build complete: $APP"
du -sh "$APP"
echo "Build identity: $BUILD_MANIFEST"

if [[ "${AEGIS_MACOS_PACKAGE_AFTER_BUILD:-0}" == "1" ]]; then
  printf '%s\n' "$$" > "$BUILD_LOCK/package-owner"
  export AEGIS_MACOS_BUILD_LOCK_PID="$$"
  export AEGIS_MACOS_APP_ROOT="$OUT"
  bash "$ROOT_DIR/../../scripts/release/macos-internal-dmg.sh" \
    "${MACOS_VERSION:?}" "${MACOS_ARCH:?}"
fi
