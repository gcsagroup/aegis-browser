#!/usr/bin/env bash
# 编译 Android arm64 代理核心，并按实际链接的 Go 模块生成随包许可。
set -euo pipefail

if [[ $# != 2 && ( $# != 4 || ${3:-} != --ndk ) ]]; then
  echo '用法：build-android-access-core.sh <Chromium src> <GN 输出目录> [--ndk <完整 Android NDK>]' >&2
  exit 2
fi
source_dir="$(cd -P -- "$1" && pwd)"
mkdir -p -- "$2"
build_dir="$(cd -P -- "$2" && pwd)"
product="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd -P)"
module="$product/apps/browser/access-android-core"
go_binary="$(type -P go)"
if [[ "$go_binary" != /* || ! -x "$go_binary" ]]; then
  echo '需要构建机绝对工具目录里的 Go 可执行文件。' >&2
  exit 1
fi

host=linux
if [[ $# == 4 ]]; then
  if [[ "$(uname -s)" == Darwin ]]; then host=darwin; fi
  ndk="$(cd -P -- "$4" && pwd)"
  compiler="$ndk/toolchains/llvm/prebuilt/$host-x86_64/bin/aarch64-linux-android29-clang"
  cc_args=("$compiler")
else
  compiler="$source_dir/third_party/llvm-build/Release+Asserts/bin/clang"
  sysroot="$source_dir/third_party/android_toolchain/ndk/toolchains/llvm/prebuilt/linux-x86_64/sysroot"
  # 裁剪版 NDK 未提供 libunwind。这个 Go/C 核心不使用 C++ 异常展开。
  cc_args=("$compiler" --target=aarch64-linux-android29 "--sysroot=$sysroot" -fuse-ld=lld --unwindlib=none -Qunused-arguments)
fi
if [[ ! -x "$compiler" ]]; then
  echo "找不到 Android 编译器 $compiler" >&2
  exit 1
fi
go_version="$(awk '$1 == "go" {print $2; exit}' "$module/go.mod")"
export GOWORK=off GOTOOLCHAIN="go$go_version" GOOS=android GOARCH=arm64 CGO_ENABLED=1
# Go 的 CC 是单个字符串。使用其支持的引号编码，保留含空格的工具和 sysroot 路径。
CC="$(python3 -c 'import shlex,sys; print(shlex.join(sys.argv[1:]))' "${cc_args[@]}")"
export CC

# GN 的 copy 目标以这个独立目录为输入，并在 APK 与 AAB 之间复用核心。
output="$(dirname -- "$build_dir")/.aegis-access-input/$(basename -- "$build_dir")"
mkdir -p -- "$output"
staging="$(mktemp -d "$output/.build.XXXXXXXX")"
trap 'rm -r -- "$staging"' EXIT
library=libaegis_android_access_core.so
cd -- "$module"
"$go_binary" build -mod=readonly -trimpath -buildvcs=false -buildmode=c-shared \
  '-ldflags=-s -w -extldflags=-Wl,-z,defs,-z,max-page-size=16384' -o "$staging/$library" .
"$go_binary" version -m -json "$staging/$library" > "$staging/modules.json"
python3 "$product/scripts/licenses/third_party_notices.py" android-runtime "$staging/modules.json" > "$staging/AegisAccessNotices.txt"
mv -f -- "$staging/AegisAccessNotices.txt" "$output/AegisAccessNotices.txt"
mv -f -- "$staging/$library" "$output/$library"
