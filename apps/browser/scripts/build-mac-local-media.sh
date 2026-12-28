#!/usr/bin/env bash
# 复用本机已经验证的 Mac 构建参数，单独生成可对比的媒体测试包。
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

cd "$CHROMIUM_ROOT/src"
base_args=out/AegisRelease/args.gn
if [[ "$(uname -s)" != Darwin || ! -f "$base_args" ]]; then
  echo "需要在 macOS 上准备好 Chromium 源码和 out/AegisRelease/args.gn。" >&2
  exit 1
fi

out=out/AegisMediaLocal
if [[ -L "$out" || -L "$out/$AEGIS_MAC_APP_BUNDLE_NAME" ]]; then
  echo "本地媒体输出必须是独立目录。" >&2
  exit 1
fi
mkdir -p "$out"
if [[ "${1:-}" != --locked ]]; then
  exec /usr/bin/lockf -t 0 "$out/.local-media-build.lock" /bin/bash \
    "$ROOT_DIR/scripts/build-mac-local-media.sh" --locked
fi

python3 -B "$ROOT_DIR/scripts/verify-build-source.py" --source "$PWD"

# 从正式输出克隆对象文件时，保留旧清单供回查，移出正式身份所在位置。
if [[ -e "$out/.aegis" || -L "$out/.aegis" ]]; then
  archive="$(mktemp -d "$out/.cloned-release-inputs.XXXXXX")"
  mv "$out/.aegis" "$archive/release-identity"
fi

ensure_depot_tools_on_path
media_args="$ROOT_DIR/args/aegis-mac-local-media.gn"
jobs="${AEGIS_MAC_LOCAL_MEDIA_JOBS:-10}"
if [[ ! "$jobs" =~ ^[1-9][0-9]*$ ]]; then
  echo "AEGIS_MAC_LOCAL_MEDIA_JOBS 必须是正整数。" >&2
  exit 1
fi
buildtools/mac/gn gen "$out" --args="$(cat "$base_args" "$media_args")"
third_party/ninja/ninja -C "$out" -j "$jobs" chrome
python3 -B "$ROOT_DIR/scripts/verify-file-viewer-resources.py" --product --src "$PWD" --out "$out" "$out/$AEGIS_MAC_APP_BUNDLE_NAME"

python3 - "$out/$AEGIS_MAC_APP_BUNDLE_NAME" "$REPO_ROOT" <<'PY'
import plistlib
from pathlib import Path
import runpy
import sys

app = Path(sys.argv[1]).resolve()
repo = Path(sys.argv[2])
header = Path('chrome/browser/ui/webui/help/aegis_github_update.h')
read_version = runpy.run_path('chrome/tools/build/aegis_product_plist.py')['product_version']
expected = read_version((repo / 'apps/browser/overlay' / header).read_text())
info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
actual = (info.get('AegisProductVersion'), info.get('AegisProductVersionLabel'))
if read_version(header.read_text()) != expected or actual != expected:
    raise SystemExit(f'版本不匹配，产品仓库为 {expected}，编译产物为 {actual}')
print(f'{actual[1]} 版本验证通过：{app}')
PY
bash "$ROOT_DIR/scripts/sign-chromium-app.sh" "$out/$AEGIS_MAC_APP_BUNDLE_NAME" "$out"
