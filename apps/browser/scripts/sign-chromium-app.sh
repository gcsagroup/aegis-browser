#!/usr/bin/env bash
# 默认构建沿用固定 GCSA 证书。正式打包使用构建入口核验过的 Developer ID。
set -euo pipefail

CS="${CODESIGN:-/usr/bin/codesign}"
SIGNING_IDENTITY="7C33B517942161311A087CE893D2F1CE9B204B44"
SIGNING_TEAM="R3JK7R29AC"
SIGNING_LABEL="固定 GCSA 证书"
# 仅限用户明确授权的独立本地验收，不改变默认团队签名身份。
LOCAL_ACCEPTANCE="${AEGIS_MACOS_LOCAL_ACCEPTANCE:-0}"
case "$LOCAL_ACCEPTANCE" in
  0) ;;
  1)
    SIGNING_IDENTITY="${AEGIS_MACOS_LOCAL_SIGNING_IDENTITY:-}"
    SIGNING_TEAM="${AEGIS_MACOS_LOCAL_SIGNING_TEAM:-}"
    if [[ ! "$SIGNING_IDENTITY" =~ ^[0-9A-Fa-f]{40}$ || ! "$SIGNING_TEAM" =~ ^[A-Z0-9]{10}$ ]]; then
      echo "本地验收需设置 AEGIS_MACOS_LOCAL_SIGNING_IDENTITY（40 位指纹）和 AEGIS_MACOS_LOCAL_SIGNING_TEAM（10 位 Team ID）" >&2
      exit 1
    fi
    SIGNING_LABEL="本机开发证书（仅独立本地验收）"
    ;;
  *) echo "AEGIS_MACOS_LOCAL_ACCEPTANCE 仅支持 0 或 1" >&2; exit 1 ;;
esac
signing_keychain=""
distribution_fingerprint="${3:-}"
if [[ "${AEGIS_MACOS_PACKAGE_AFTER_BUILD:-0}" == 1 && "${MACOS_SIGNING_MODE:-}" == developer-id ]]; then
  team_suffix=' \(([A-Z0-9]{10})\)$'
  if [[ "$LOCAL_ACCEPTANCE" != 0 || ! "$distribution_fingerprint" =~ ^[0-9A-Fa-f]{40}$ ||
        "${AEGIS_MACOS_DEVELOPER_ID:-}" != 'Developer ID Application: '* || ! "$AEGIS_MACOS_DEVELOPER_ID" =~ $team_suffix ]]; then
    echo "Developer ID 构建签名参数不匹配" >&2
    exit 2
  fi
  SIGNING_TEAM="${BASH_REMATCH[1]}"
  SIGNING_IDENTITY="$distribution_fingerprint"
  signing_keychain="${AEGIS_MACOS_SIGNING_KEYCHAIN:?需要发行作业钥匙串}"
  SIGNING_LABEL="Developer ID 构建证书"
elif [[ -n "$distribution_fingerprint" ]]; then
  echo "仅正式打包可指定 Developer ID 指纹" >&2
  exit 2
fi
SIGNING_REQUIREMENT="=anchor apple generic and certificate leaf = H\"$SIGNING_IDENTITY\" and certificate leaf[subject.OU] = \"$SIGNING_TEAM\""
if [[ -n "$signing_keychain" ]]; then
  SIGNING_REQUIREMENT+=' and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
fi
APP="${1:-}"
OUT_DIR="${2:-}"

if [[ -z "$APP" || ! -d "$APP" ]]; then
  echo "用法：$0 App路径 [Helper所在目录 [已核验的Developer ID指纹]]"
  exit 1
fi

PARENT="${OUT_DIR:-$(cd "$(dirname "$APP")" && pwd)}"
if [[ "$LOCAL_ACCEPTANCE" == 1 ]] && \
    ! grep -Eq '^is_official_build[[:space:]]*=[[:space:]]*false[[:space:]]*$' "$PARENT/args.gn"; then
  echo "本机开发证书仅允许用于明确关闭 official build 的本地验收目录" >&2
  exit 1
fi
APP_EXECUTABLE_NAME="$(basename "$APP" .app)"
INFO_PLIST="$APP/Contents/Info.plist"
if [[ -f "$INFO_PLIST" && -x /usr/libexec/PlistBuddy ]]; then
  configured_name="$(/usr/libexec/PlistBuddy \
    -c 'Print :CFBundleExecutable' "$INFO_PLIST" 2>/dev/null || true)"
  if [[ -n "$configured_name" ]]; then
    APP_EXECUTABLE_NAME="$configured_name"
  fi
fi
if [[ -z "$APP_EXECUTABLE_NAME" || "$APP_EXECUTABLE_NAME" == . || \
      "$APP_EXECUTABLE_NAME" == .. || "$APP_EXECUTABLE_NAME" == */* ]]; then
  echo "Unsafe or missing CFBundleExecutable: $APP_EXECUTABLE_NAME" >&2
  exit 1
fi
FRAMEWORK_NAME="$APP_EXECUTABLE_NAME Framework"
SIBLING_HELPER_PREFIX="$APP_EXECUTABLE_NAME Helper"

verify_package() {
  "$CS" --verify --deep --strict --test-requirement "$SIGNING_REQUIREMENT" \
    "$APP" || return 1
  shopt -s nullglob
  local helper
  for helper in "$PARENT"/"$SIBLING_HELPER_PREFIX"*.app; do
    if ! "$CS" --verify --deep --strict --test-requirement "$SIGNING_REQUIREMENT" \
      "$helper"; then
      shopt -u nullglob
      return 1
    fi
  done
  shopt -u nullglob
}

sign_one() {
  local path="$1"
  # 证书缺失、私钥不可访问或签名失败时直接停止，不回退到临时签名。
  shift
  local args=(--force "$@" --sign "$SIGNING_IDENTITY")
  if [[ -n "$signing_keychain" ]]; then
    args+=(--keychain "$signing_keychain")
  fi
  "$CS" "${args[@]}" --timestamp=none "$path"
}

echo "使用${SIGNING_LABEL}签名 $APP …"

# 只有整包 strict/deep 验证通过时才允许跳过。Chromium 的 linker-signed
# 顶层经常能通过浅层 verify，但资源封装仍然无效。
if verify_package >/dev/null 2>&1; then
  echo "整包及固定证书验证通过，保留现有签名。"
  if [[ "$LOCAL_ACCEPTANCE" == 0 && -z "$signing_keychain" ]] && command -v xattr >/dev/null 2>&1; then
    xattr -cr "$APP" 2>/dev/null || true
  fi
  exit 0
fi

HELPERS="$APP/Contents/Frameworks/$FRAMEWORK_NAME.framework/Versions/Current/Helpers"
if [[ -d "$HELPERS" ]]; then
  shopt -s nullglob
  for h in "$HELPERS"/*.app; do
    sign_one "$h"
  done
  # crashpad / other Mach-O helpers
  for bin in "$HELPERS"/chrome_crashpad_handler "$HELPERS"/app_mode_loader \
             "$HELPERS"/web_app_shortcut_copier; do
    [[ -x "$bin" ]] && sign_one "$bin"
  done
  shopt -u nullglob
fi

FRAME_BIN="$APP/Contents/Frameworks/$FRAMEWORK_NAME.framework/Versions/Current/$FRAMEWORK_NAME"
[[ -f "$FRAME_BIN" ]] && sign_one "$FRAME_BIN"
FRAME="$APP/Contents/Frameworks/$FRAMEWORK_NAME.framework"
[[ -d "$FRAME" ]] && sign_one "$FRAME"

shopt -s nullglob
for h in "$PARENT"/"$SIBLING_HELPER_PREFIX"*.app; do
  sign_one "$h"
done
shopt -u nullglob

sign_one "$APP" --deep

if ! verify_package; then
  echo "${SIGNING_LABEL}签名后校验失败：$APP" >&2
  exit 1
fi
"$CS" --verify --deep --strict --test-requirement "$SIGNING_REQUIREMENT" \
  --verbose=2 "$APP"

# Drop quarantine so Finder double-click works for local builds.
if [[ "$LOCAL_ACCEPTANCE" == 0 && -z "$signing_keychain" ]] && command -v xattr >/dev/null 2>&1; then
  xattr -cr "$APP" 2>/dev/null || true
  shopt -s nullglob
  for h in "$PARENT"/"$SIBLING_HELPER_PREFIX"*.app; do
    xattr -cr "$h" 2>/dev/null || true
  done
  shopt -u nullglob
fi

echo "${SIGNING_LABEL}签名通过（${SIGNING_TEAM}，严格整包校验）。"
echo "构建产物已验签。发行包的签名和公证在打包流程中验证。"
