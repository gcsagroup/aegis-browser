#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEST_ROOT="$(mktemp -d)"
trap 'rm -rf "$TEST_ROOT"' EXIT

# 所有外部命令均使用隔离件，既不读登录钥匙串也不访问真实 Chromium 树。
export HOME="$TEST_ROOT/home" CHROMIUM_ROOT="$TEST_ROOT/chromium" PATH="$TEST_ROOT:$PATH"
export PIN=78FD90DBAFC406C4DDB41A9BBD9F7DC86D542A2A
export COMMIT="$(<"$SCRIPT_DIR/../CHROMIUM_COMMIT")"
unset AEGIS_MACOS_LOCAL_ACCEPTANCE AEGIS_MACOS_PACKAGE_AFTER_BUILD AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT
unset AEGIS_APPLE_TEAM_ID MACOS_SIGNING_MODE FAKE_SIGNING_IDENTITY FAKE_SIGNING_TEAM AEGIS_MACOS_SIGNING_KEYCHAIN
mkdir -p "$HOME/Library/Keychains" "$CHROMIUM_ROOT/src/out"
touch "$HOME/Library/Keychains/login.keychain-db"
cat > "$TEST_ROOT/security" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1 $2 $3 $4" == "find-identity -v -p codesigning" ]]
[[ "$5" == "${AEGIS_MACOS_SIGNING_KEYCHAIN:-$HOME/Library/Keychains/login.keychain-db}" ]]
printf '  1) %s "Developer ID Application: GCSA (R3JK7R29AC)"\n' AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
printf '  2) %s "Developer ID Application: GCSA (R3JK7R29AC)"%s\n' "$PIN" "${CERT_ERROR:-}"
EOF
cat > "$TEST_ROOT/git" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1" == -C && "$2" == "$CHROMIUM_ROOT/src" && "$3" == show && "$4" == "$COMMIT:chrome/app/"* ]]
case "$4" in
  */app-entitlements.plist) echo '<plist version="1.0"><dict/></plist>' ;;
  */helper-*-entitlements.plist)
    echo '<plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/></dict></plist>' ;;
  *) exit 3 ;;
esac
EOF
chmod +x "$TEST_ROOT/security" "$TEST_ROOT/git"
FAKE_CODESIGN="$TEST_ROOT/codesign"
cat > "$FAKE_CODESIGN" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_CODESIGN_LOG"
expected_identity="${FAKE_SIGNING_IDENTITY:-$PIN}"
expected_team="${FAKE_SIGNING_TEAM:-R3JK7R29AC}"
if [[ "$1" == --display ]]; then
  if [[ "$FAKE_CODESIGN_MODE" != stale_runtime || -e "$FAKE_SIBLING_SIGNED.app" ]]; then
    echo 'CodeDirectory v=20500 size=250 flags=0x10000(runtime)' >&2
    echo 'Timestamp=2026-12-15' >&2
  fi
  if [[ "$*" == *"Helper ("* && ( "$FAKE_CODESIGN_MODE" != missing_jit || -e "$FAKE_SIBLING_SIGNED.app" ) ]]; then
    echo '<plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/></dict></plist>'
  else
    echo '<plist version="1.0"><dict/></plist>'
  fi
  exit 0
fi
if [[ "$1" == --force && "$*" != *" Helper "* && "$*" == *.app ]]; then
  touch "$FAKE_SIBLING_SIGNED.app"
fi
if [[ " $* " == *" --force "* && " $* " == *" --sign $expected_identity "* && \
      "$*" == *"Helper Sibling.app"* ]]; then
  touch "$FAKE_SIBLING_SIGNED"
fi
if [[ " $* " == *" --force "* && "$FAKE_CODESIGN_MODE" == sign_failed ]]; then
  exit 41
fi
if [[ " $* " == *" --verify "* ]]; then
  [[ " $* " == *" --test-requirement "* && "$*" == *"certificate leaf = H\"$expected_identity\""* && "$*" == *"$expected_team"* ]] || exit 42
  count=0
  [[ ! -f "$FAKE_CODESIGN_COUNT" ]] || count="$(<"$FAKE_CODESIGN_COUNT")"
  count=$((count + 1))
  printf '%s\n' "$count" > "$FAKE_CODESIGN_COUNT"
  case "$FAKE_CODESIGN_MODE" in
    already|stale_runtime|missing_jit) exit 0 ;;
    component)
      grep -F -- '--force --sign' "$FAKE_CODESIGN_LOG" | grep -Fq -- "${!#}" || exit 1
      exit 0
      ;;
    sign_then_valid)
      if [[ "$count" -gt 1 ]]; then exit 0; else exit 1; fi
      ;;
    sibling_sign_then_valid)
      if [[ "$*" == *"Helper Sibling.app"* ]]; then
        # macOS Bash 3.2 不保证分支内的条件失败会触发 errexit。
        [[ -f "$FAKE_SIBLING_SIGNED" ]] || exit 1
        exit 0
      elif [[ -e "$FAKE_SIBLING_SIGNED.app" ]]; then
        exit 0
      else
        exit 1
      fi
      ;;
    sibling_invalid)
      if [[ "$*" == *"Helper Sibling.app"* ]]; then exit 1; else exit 0; fi
      ;;
    never_valid|sign_failed) exit 1 ;;
    *) exit 2 ;;
  esac
fi
exit 0
EOF
chmod +x "$FAKE_CODESIGN"

make_app() {
  local root="$1"
  local app="$root/Chromium.app"
  local frame="$app/Contents/Frameworks/Chromium Framework.framework/Versions/Current"
  local role
  for role in 'GPU' 'Renderer' 'Aperitif GPU' 'Aperitif Renderer' 'Alerts'; do
    mkdir -p "$frame/Helpers/Chromium Helper ($role).app"
  done
  printf '\xcf\xfa\xed\xfe' > "$frame/Chromium Framework"
  printf '%s\n' "$app"
}

run_case() {
  local mode="$1"
  local case_root="$TEST_ROOT/$mode"
  local app
  mkdir -p "$case_root"
  app="$(make_app "$case_root")"
  if [[ "$mode" == sibling_* ]]; then
    mkdir -p "$case_root/Chromium Helper Sibling.app"
  fi
  export FAKE_CODESIGN_MODE="$mode"
  export FAKE_CODESIGN_LOG="$case_root/calls.log"
  export FAKE_CODESIGN_COUNT="$case_root/count"
  export FAKE_SIBLING_SIGNED="$case_root/sibling-signed"
  CODESIGN="$FAKE_CODESIGN" bash "$SCRIPT_DIR/sign-chromium-app.sh" \
    "$app" "$case_root"
}

# 正式构建的辅助程序和主 App 都必须使用作业私钥，并核对 Developer ID 用途。
(
  release_root="$TEST_ROOT/developer-id"
  app="$(make_app "$release_root")"
  mkdir -p "$release_root/Chromium Helper Sibling.app"
  export FAKE_SIGNING_IDENTITY="$PIN" FAKE_SIGNING_TEAM=R3JK7R29AC
  export AEGIS_MACOS_PACKAGE_AFTER_BUILD=1 MACOS_SIGNING_MODE=developer-id
  export AEGIS_MACOS_DEVELOPER_ID='Developer ID Application: GCSA (R3JK7R29AC)'
  export AEGIS_MACOS_SIGNING_KEYCHAIN="$release_root/job.keychain-db"
  export FAKE_CODESIGN_MODE=sibling_sign_then_valid FAKE_CODESIGN_LOG="$release_root/calls"
  export FAKE_CODESIGN_COUNT="$release_root/count" FAKE_SIBLING_SIGNED="$release_root/sibling"
  touch "$AEGIS_MACOS_SIGNING_KEYCHAIN"
  if CODESIGN="$FAKE_CODESIGN" bash "$SCRIPT_DIR/sign-chromium-app.sh" "$app" "$release_root"; then
    echo "缺少正式指纹时签名入口仍然运行" >&2
    exit 1
  fi
  [[ ! -e "$FAKE_CODESIGN_LOG" ]]
  if CODESIGN="$FAKE_CODESIGN" bash "$SCRIPT_DIR/sign-chromium-app.sh" "$app" "$release_root" \
       AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA; then
    echo "正式构建接受了同团队的其他证书" >&2
    exit 1
  fi
  [[ ! -e "$FAKE_CODESIGN_LOG" ]]
  CODESIGN="$FAKE_CODESIGN" bash "$SCRIPT_DIR/sign-chromium-app.sh" "$app" "$release_root" "$FAKE_SIGNING_IDENTITY"
  rg -q -- "--force --sign $FAKE_SIGNING_IDENTITY --keychain .+Chromium.app$" "$FAKE_CODESIGN_LOG"
  if rg -- '--force' "$FAKE_CODESIGN_LOG" | rg -v -- "--keychain $AEGIS_MACOS_SIGNING_KEYCHAIN "; then
    echo "有签名调用未使用本次作业钥匙串" >&2
    exit 1
  fi
  rg -Fq 'certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$FAKE_CODESIGN_LOG"
)

run_case already
if rg -q -- '--force' "$TEST_ROOT/already/calls.log"; then
  echo "strict/deep-valid App was signed again" >&2
  exit 1
fi

run_case sign_then_valid
log="$TEST_ROOT/sign_then_valid/calls.log"
rg -Fq -- "--force --sign $PIN --keychain $HOME/Library/Keychains/login.keychain-db --timestamp --options runtime" "$log"
[[ "$(rg -c -- '--force .+helper-renderer-entitlements.plist .+Renderer\).app$' "$log")" -eq 2 ]]
[[ "$(rg -c -- '--force .+helper-gpu-entitlements.plist .+GPU\).app$' "$log")" -eq 2 ]]
rg -q -- '--force .+app-entitlements.plist .+Chromium.app$' "$log"
if rg -q -- '--force .+--deep|--force .+--entitlements .+Alerts\).app$|--timestamp=none' "$log"; then
  echo '正式签名使用了不允许的参数' >&2
  exit 1
fi
for mode in stale_runtime missing_jit; do
  run_case "$mode"
  rg -Fq -- "--force --sign $PIN" "$TEST_ROOT/$mode/calls.log"
done
if CERT_ERROR=' (CSSMERR_TP_CERT_REVOKED)' run_case revoked; then
  echo '错误地接受了已吊销的身份' >&2
  exit 1
fi
[[ ! -e "$TEST_ROOT/revoked/calls.log" ]]

run_case sibling_sign_then_valid
rg -q -- "--force --sign $PIN .*Chromium Helper Sibling.app" \
  "$TEST_ROOT/sibling_sign_then_valid/calls.log"

brand_root="$TEST_ROOT/branded"
brand_app="$brand_root/Aegis Browser.app"
mkdir -p "$brand_app/Contents/Frameworks/Aegis Browser Framework.framework/Versions/Current/Helpers"
printf '\xcf\xfa\xed\xfe' > "$brand_app/Contents/Frameworks/Aegis Browser Framework.framework/Versions/Current/Aegis Browser Framework"
cat > "$brand_app/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Aegis Browser</string>
</dict></plist>
EOF
mkdir -p "$brand_root/Aegis Browser Helper Sibling.app"
export FAKE_CODESIGN_MODE=sibling_sign_then_valid
export FAKE_CODESIGN_LOG="$brand_root/calls.log"
export FAKE_CODESIGN_COUNT="$brand_root/count"
export FAKE_SIBLING_SIGNED="$brand_root/sibling-signed"
CODESIGN="$FAKE_CODESIGN" bash "$SCRIPT_DIR/sign-chromium-app.sh" \
  "$brand_app" "$brand_root"
rg -q -- "--force --sign $PIN .*Aegis Browser Framework.framework/Versions/Current/Aegis Browser Framework" \
  "$brand_root/calls.log"
rg -q -- "--force --sign $PIN .*Aegis Browser Helper Sibling.app" \
  "$brand_root/calls.log"

# 组件构建需签署同级动态库和辅助程序，不能追随指向构建目录以外的链接。
(
  component="$CHROMIUM_ROOT/src/out/AegisLocalDev"
  app="$(make_app "$component")"
  echo 'is_component_build = true' > "$component/args.gn"
  mkdir -p "$component/Chromium Helper (Renderer).app"
  printf '\xcf\xfa\xed\xfe' > "$component/libbrowser.dylib"
  ln -s "$component/libbrowser.dylib" "$component/skip.dylib"
  export FAKE_CODESIGN_MODE=component FAKE_CODESIGN_LOG="$component/calls.log"
  export FAKE_CODESIGN_COUNT="$component/count" FAKE_SIBLING_SIGNED="$component/sibling"
  CODESIGN="$FAKE_CODESIGN" bash "$SCRIPT_DIR/sign-chromium-app.sh" "$app"
  rg -q -- '--force .+helper-renderer-entitlements.plist .+/AegisLocalDev/Chromium Helper \(Renderer\).app$' "$FAKE_CODESIGN_LOG"
  rg -q -- '--force .+--timestamp --options runtime .+/libbrowser.dylib$' "$FAKE_CODESIGN_LOG"
  if rg -q -- 'skip.dylib' "$FAKE_CODESIGN_LOG"; then exit 1; fi
)

(
  dmg="$TEST_ROOT/本地构建.dmg"
  touch "$dmg"
  export FAKE_CODESIGN_MODE=already FAKE_CODESIGN_LOG="$TEST_ROOT/dmg.log"
  export FAKE_CODESIGN_COUNT="$TEST_ROOT/dmg.count"
  CODESIGN="$FAKE_CODESIGN" bash "$SCRIPT_DIR/sign-chromium-app.sh" --dmg "$dmg"
  rg -Fq -- "--force --sign $PIN --keychain $HOME/Library/Keychains/login.keychain-db --timestamp $dmg" "$FAKE_CODESIGN_LOG"
  rg -Fq -- '--verify --strict --test-requirement' "$FAKE_CODESIGN_LOG"
)

set +e
run_case never_valid >/dev/null 2>&1
status=$?
set -e
[[ "$status" -eq 1 ]]

set +e
run_case sibling_invalid >/dev/null 2>&1
status=$?
set -e
[[ "$status" -eq 1 ]]

set +e
run_case sign_failed >/dev/null 2>&1
status=$?
set -e
[[ "$status" -eq 41 ]]
[[ "$(rg -c -- '--force' "$TEST_ROOT/sign_failed/calls.log")" -eq 1 ]]

# 本地验收必须同时使用指定开发身份和非 official 参数；正式参数禁止签名。
local_root="$TEST_ROOT/local_acceptance"
local_app="$(make_app "$local_root")"
export FAKE_CODESIGN_MODE=sign_then_valid
export FAKE_CODESIGN_LOG="$local_root/calls.log"
export FAKE_CODESIGN_COUNT="$local_root/count"
export FAKE_SIBLING_SIGNED="$local_root/sibling-signed"
export FAKE_SIGNING_IDENTITY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
export FAKE_SIGNING_TEAM=LOCALDEV01
export AEGIS_MACOS_LOCAL_SIGNING_IDENTITY="$FAKE_SIGNING_IDENTITY"
export AEGIS_MACOS_LOCAL_SIGNING_TEAM="$FAKE_SIGNING_TEAM"
printf '%s\n' 'is_official_build = true' > "$local_root/args.gn"
if AEGIS_MACOS_LOCAL_ACCEPTANCE=1 CODESIGN="$FAKE_CODESIGN" \
    bash "$SCRIPT_DIR/sign-chromium-app.sh" "$local_app" "$local_root"; then
  echo "正式构建误用了本地开发身份" >&2
  exit 1
fi
[[ ! -e "$FAKE_CODESIGN_LOG" ]]
printf '%s\n' 'is_official_build = false' > "$local_root/args.gn"
AEGIS_MACOS_LOCAL_ACCEPTANCE=1 CODESIGN="$FAKE_CODESIGN" \
  bash "$SCRIPT_DIR/sign-chromium-app.sh" "$local_app" "$local_root"
rg -q -- '--force --sign AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' "$FAKE_CODESIGN_LOG"
if rg -q -- "$PIN|R3JK7R29AC" "$FAKE_CODESIGN_LOG"; then
  echo "本地验收仍使用了旧签名身份" >&2
  exit 1
fi
unset FAKE_SIGNING_IDENTITY FAKE_SIGNING_TEAM AEGIS_MACOS_LOCAL_SIGNING_IDENTITY AEGIS_MACOS_LOCAL_SIGNING_TEAM

for log in "$TEST_ROOT"/*/calls.log; do
  while IFS= read -r call; do
    [[ " $call " != *" --sign - "* ]] || {
      echo "不得回退到临时签名" >&2
      exit 1
    }
    if [[ " $call " == *" --verify "* ]]; then
      [[ " $call " == *" --deep "* && " $call " == *" --strict "* ]] || {
        echo "verify call missing --deep/--strict: $call" >&2
        exit 1
      }
      [[ " $call " != *" --quiet "* ]] || {
        echo "verify call uses unsupported --quiet: $call" >&2
        exit 1
      }
    fi
  done < "$log"
done

echo "PASS: 固定 GCSA 证书、严格校验、失败关闭与 Helper 签名回归"
