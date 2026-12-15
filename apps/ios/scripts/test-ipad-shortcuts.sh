#!/bin/bash
# 复用已有验收包。仅在每次 XCTest 启动后连接模拟器虚拟键盘，不输入字符或重试按键。
# 用法：bash test-ipad-shortcuts.sh <专用 iPad UDID> <文件.xctestrun> <新证据目录> <serve-sim 包目录或 --control>
# 已验证 serve-sim 0.1.50，传入本地 node_modules/serve-sim；--control 保留原键盘配置。
set -euo pipefail
[[ $# == 4 ]] || { echo "请指定专用 iPad、xctestrun、证据目录和键盘配置" >&2; exit 2; }
udid=$1
plan=$2
out=$3
keyboard=$4
scripts=$(cd "$(dirname "$0")" && pwd)
[[ -f "$plan" && "$plan" == *.xctestrun && ! -e "$out" ]] || { echo "请使用有效测试计划和全新的证据目录" >&2; exit 2; }
xcrun simctl list devices available -j | python3 -c '
import json, sys
devices = [d for group in json.load(sys.stdin)["devices"].values() for d in group if d["udid"] == sys.argv[1]]
if len(devices) != 1 or devices[0]["state"] != "Shutdown" or not devices[0]["name"].startswith(("Aegis QA ", "Aegis CI ")) or ".iPad-" not in devices[0]["deviceTypeIdentifier"]:
    sys.exit("仅允许已关机的 Aegis QA / CI 专用 iPad 模拟器")
' "$udid"
if [[ "$keyboard" != --control ]]; then
  keyboard=$(cd "$keyboard" && pwd)
  [[ -f "$keyboard/dist/native/serve-sim-native.node" ]] || { echo "缺少 serve-sim 原生键盘模块" >&2; exit 2; }
fi
mkdir "$out"
booted=''
site=''
cleanup() {
  if [[ -n "$site" ]]; then kill "$site" 2>/dev/null || true; wait "$site" || true; fi
  if [[ -n "$booted" ]]; then xcrun simctl shutdown "$udid"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
python3 -B -u "$scripts/simulator-fixture-server.py" --port 8768 > "$out/fixture.log" 2>&1 &
site=$!
xcrun simctl boot "$udid"
booted=yes
xcrun simctl bootstatus "$udid" > "$out/boot.log"
kill -0 "$site" || { echo "本机验收服务未启动，请检查 8768 端口" >&2; exit 1; }
curl --noproxy '*' --max-time 5 -fsS http://127.0.0.1:8768/article | grep -q '城市绿地观察'

tests=(
  -only-testing:AegisTests/AppLanguageTests
  -only-testing:AegisUITests/AegisUITests/testIPadFirstShortcutAfterRepeatedRelaunch
  -only-testing:AegisUITests/AegisUITests/testIPadFirstCloseShortcutAfterOpeningTabsFromMenu
  -only-testing:AegisUITests/AegisUITests/testIPadFirstCloseShortcutHoldingCommandAfterOpeningTabsFromMenu
  -only-testing:AegisUITests/AegisUITests/testIPadFirstShortcutHoldingCommandAfterRepeatedRelaunch
  -only-testing:AegisUITests/AegisUITests/testIPadKeyboardShortcutsNavigateAndManageTabs
)
status=0
xcodebuild test-without-building -xctestrun "$plan" -destination "platform=iOS Simulator,id=$udid" \
  -parallel-testing-enabled NO -collect-test-diagnostics never -resultBundlePath "$out/iPad.xcresult" \
  "${tests[@]}" 2>&1 | tee "$out/xcodebuild.log" | node -e '
  const [mode, udid] = process.argv.slice(1);
  const lines = require("node:readline").createInterface({input: process.stdin});
  async function observe() {
    const hid = mode === "--control" ? null : new (require(mode + "/dist/native/serve-sim-native.node").SimHID)(udid, "");
    let launches = 0;
    for await (const line of lines) {
      if (!/\bSetting up automation session\s*$/.test(line)) continue;
      if (hid && !await hid.hardwareKeyboard(true)) throw Error("连接虚拟键盘失败");
      console.log(new Date().toISOString(), ++launches, hid ? "已连接虚拟键盘" : "保留原配置");
    }
    if (launches !== 9) throw Error("五项快捷键测试需要完整执行九次启动");
  }
  observe().then(() => process.exit(0), error => {console.error(error); process.exit(1)});
' -- "$keyboard" "$udid" > "$out/keyboard.log" || status=$?
xcrun xcresulttool get test-results summary --path "$out/iPad.xcresult" > "$out/summary.json"
for test in "${tests[@]:1}"; do
  grep -Fq " ${test##*/}]' passed (" "$out/xcodebuild.log" || status=1
done
cat "$out/keyboard.log"
exit "$status"
