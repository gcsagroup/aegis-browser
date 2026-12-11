#!/usr/bin/env python3
"""用产品固定的 Go 依赖与 Android 工具链为 arm64 APK/AAB 编译代理核心。"""
import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess  # nosec B404 -- 本文件仅调用下方解析的 Go 工具链
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='已同步依赖的 Chromium src')
    parser.add_argument('output', type=Path, help='GN 输出目录')
    parser.add_argument('--ndk', type=Path, help='本地交叉验证时使用完整的 Android NDK')
    args = parser.parse_args()

    source = args.source.resolve()
    if args.ndk:
        host = 'darwin' if os.uname().sysname == 'Darwin' else 'linux'
        compiler = args.ndk.resolve() / 'toolchains/llvm/prebuilt' / f'{host}-x86_64/bin/aarch64-linux-android29-clang'
        cc = [str(compiler)]
    else:
        compiler = source / 'third_party/llvm-build/Release+Asserts/bin/clang'
        sysroot = source / 'third_party/android_toolchain/ndk/toolchains/llvm/prebuilt/linux-x86_64/sysroot'
        # Chromium 的裁剪版 NDK 没有 libunwind；这个 Go/C 核心不用 C++ 异常展开。
        cc = [str(compiler), '--target=aarch64-linux-android29', f'--sysroot={sysroot}',
              '-fuse-ld=lld', '--unwindlib=none', '-Qunused-arguments']
    if not compiler.is_file():
        parser.error(f'找不到 Android 编译器 {compiler}')

    # 只在构建机的绝对工具目录内解析 Go，禁止从当前目录搜索可执行文件。
    tool_dirs = [entry for entry in os.get_exec_path() if Path(entry).is_absolute()]
    go = shutil.which('go', path=os.pathsep.join(tool_dirs))
    if not go:
        parser.error('在构建机工具目录中找不到 Go')
    go = str(Path(go).resolve(strict=True))
    module = Path(__file__).resolve().parents[1] / 'access-android-core'
    go_version = next(line.split()[1] for line in (module / 'go.mod').read_text().splitlines()
                      if line.startswith('go '))
    env = {**os.environ, 'GOWORK': 'off', 'GOTOOLCHAIN': f'go{go_version}',
           'GOOS': 'android', 'GOARCH': 'arm64', 'CGO_ENABLED': '1', 'CC': shlex.join(cc)}
    # 放在当前 GN 输出目录之外，使 APK/AAB 的 copy 目标有一个独立的 Ninja 输入。
    build_dir = args.output.resolve()
    output = build_dir.parent / '.aegis-access-input' / build_dir.name
    output.mkdir(parents=True, exist_ok=True)
    library = 'libaegis_android_access_core.so'
    with tempfile.TemporaryDirectory(dir=output) as temp:
        built = Path(temp) / library
        subprocess.run([go, 'build', '-mod=readonly', '-trimpath', '-buildvcs=false',  # nosec B603 -- 固定工具、参数数组
                        '-buildmode=c-shared', '-ldflags=-s -w -extldflags=-Wl,-z,defs,-z,max-page-size=16384',
                        '-o', str(built), '.'], cwd=module, env=env, shell=False, check=True)
        build_info = json.loads(subprocess.check_output([go, 'version', '-m', '-json', str(built)],  # nosec B603 -- 只读取临时目录中的刚生成库
                                                        cwd=module, env=env, shell=False))
        sys.path.insert(0, str(module.parents[2] / 'scripts/licenses'))
        from third_party_notices import render_access_runtime
        notices = Path(temp) / 'AegisAccessNotices.txt'
        notices.write_text(render_access_runtime("android", build_info=build_info), encoding='utf-8')
        notices.replace(output / notices.name)
        built.replace(output / library)


if __name__ == '__main__':
    main()
