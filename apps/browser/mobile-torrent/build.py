#!/usr/bin/env python3
"""以固定源文件清单生成移动端独立下载组件。"""
import argparse
from contextlib import suppress
import os
from pathlib import Path
import runpy
import shutil
import socket
import ssl
import subprocess  # nosec B404 - 只运行已解析的 CMake，参数数组不经过 shell。
import sys
import tempfile
import urllib.error

SOURCE = Path(__file__).resolve().parent
BROWSER = SOURCE.parent
DEFAULT = BROWSER.parents[1] / '.artifacts/mobile-torrent'


def cmake_path(path):
    # CMake 将分号解析为列表分隔符，不能让目录名变成多个参数。
    if not path.is_absolute() or any(c in str(path) for c in ';\r\n'):
        raise SystemExit(f'CMake 需要不含分号和换行的绝对路径：{path}')
    return str(path)


def build_tool(name, configured=None):
    # 构建机提供 PATH，允许 NINJA 指定同名工具的绝对路径。Windows 不执行批处理入口。
    filename = name + '.exe' if os.name == 'nt' else name
    found = shutil.which(filename) if configured in (None, '', name, filename) else configured
    if not found and name == 'cmake' and sys.platform == 'darwin' and not configured:
        # 归档任务可能只带系统 PATH，不改动其它构建工具的搜索顺序。
        for path in ('/opt/homebrew/bin/cmake', '/usr/local/bin/cmake', '/Applications/CMake.app/Contents/bin/cmake'):
            if os.access(path, os.X_OK):
                found = path
                break
    if not found and name == 'ninja' and not configured:
        return None
    if not found or not Path(found).is_absolute() or Path(found).name.lower() != filename:
        raise SystemExit(f'找不到有效的构建工具 {filename}')
    tool = Path(found).resolve(strict=True)
    if not tool.is_file() or not os.access(tool, os.X_OK) or (os.name == 'nt' and tool.suffix.lower() != '.exe'):
        raise SystemExit(f'无效的构建工具：{tool}')
    return cmake_path(tool)


def publish(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as staging:
        staged = Path(staging) / destination.name
        shutil.copyfile(source, staged)
        staged.replace(destination)


def archive_cmake(bootstrap, cache, offline):
    # 无签名归档机不要求预装 Homebrew。只取与本机验收相同版本的命令行工具和模块。
    # https://github.com/Kitware/CMake/releases/download/v4.1.2/cmake-4.1.2-SHA-256.txt
    name = 'cmake-4.1.2-macos-universal'
    tools = cache / 'cmake'
    tools.mkdir(mode=0o700, exist_ok=True)
    package = tools / (name + '.tar.gz')
    bootstrap['archive'](package, 'https://github.com/Kitware/CMake/releases/download/v4.1.2/' + package.name,
                         '3be85f5b999e327b1ac7d804cbc9acd767059e9f603c42ec2765f6ab68fbd367', offline)
    bootstrap['install'](package, name + '/CMake.app/Contents', tools / 'cli',
                         include=('bin/cmake', 'share/cmake-4.1'))
    executable = tools / 'cli/bin/cmake'
    executable.chmod(0o700)
    return executable


def build(target, deps, build_dir, destination, jobs, *, archive_tool=None):
    build_dir = build_dir / target
    args = ['-DCMAKE_BUILD_TYPE=MinSizeRel', '-DDEPS=' + cmake_path(deps)]
    cmake = build_tool('cmake', archive_tool)
    ninja = None if archive_tool else build_tool('ninja', os.environ.get('NINJA'))
    if archive_tool:
        args.extend(['-G', 'Unix Makefiles', '-DCMAKE_MAKE_PROGRAM=/usr/bin/make'])
    if ninja:
        args.extend(['-G', 'Ninja', '-DCMAKE_MAKE_PROGRAM=' + ninja])
    if target == 'android':
        ndk = os.environ.get('ANDROID_NDK_HOME') or os.environ.get('ANDROID_NDK_ROOT')
        if not ndk or not Path(ndk).is_absolute():
            raise SystemExit('请设置 ANDROID_NDK_HOME 为完整 Android NDK 的绝对路径')
        root = Path(ndk).resolve(strict=True)
        toolchain = (root / 'build/cmake/android.toolchain.cmake').resolve(strict=True)
        if not toolchain.is_file() or not toolchain.is_relative_to(root):
            raise SystemExit('需要 NDK 自带的 Android 工具链文件')
        args.extend(['-DCMAKE_TOOLCHAIN_FILE=' + cmake_path(toolchain),
                     '-DANDROID_ABI=arm64-v8a', '-DANDROID_STL=c++_static', '-DANDROID_PLATFORM=android-29'])
        name = 'libaegis_torrent.so'
    elif target.startswith('iphone'):
        args.extend(['-DCMAKE_SYSTEM_NAME=iOS', '-DCMAKE_OSX_DEPLOYMENT_TARGET=18.4',
                     '-DCMAKE_OSX_SYSROOT=' + target, '-DCMAKE_OSX_ARCHITECTURES=arm64'])
        name = 'libAegisTorrent.a'
        destination = destination / target
    else:
        name = 'libAegisTorrent.dylib' if sys.platform == 'darwin' else 'libAegisTorrent.so'
    for arguments in (['-S', SOURCE, '-B', build_dir, *args],
                      ['--build', build_dir, '--parallel', str(jobs), *(['--', '-k', '0'] if ninja else [])]):
        # CMake 已按工具名解析为绝对路径。平台来自固定选项，并发数为正整数，每个路径单独传入。
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
        subprocess.run([cmake, *arguments], check=True, shell=False)  # nosec B603
    publish(build_dir / name, destination / name)


def dependency_failure(error):
    # 不传递 URL、代理认证、路径或异常内容。只区分能指导归档排查的固定类别。
    if isinstance(error, urllib.error.HTTPError):
        return 'http-' + str(error.code) if error.code in (403, 404, 429) else 'http'
    if isinstance(error, urllib.error.URLError):
        error = error.reason
    if isinstance(error, ssl.SSLError):
        return 'tls'
    if isinstance(error, (socket.timeout, TimeoutError)):
        return 'timeout'
    if isinstance(error, socket.gaierror):
        return 'dns'
    if isinstance(error, ValueError):
        return 'validation'
    return 'io'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('platform', choices=['android', 'ios', 'iphoneos', 'iphonesimulator', 'host'])
    parser.add_argument('output', type=Path)
    parser.add_argument('--cache', type=Path, default=DEFAULT)
    parser.add_argument('--jobs', type=int, default=min(8, os.cpu_count() or 2))
    parser.add_argument('--offline', action='store_true')
    args = parser.parse_args()
    cache = args.cache.resolve()
    cmake_path(cache)
    deps = cache / 'deps'
    if args.jobs < 1:
        parser.error('并发数至少为 1')
    bootstrap = runpy.run_path(str(BROWSER / 'scripts/bootstrap-torrent-deps.py'))
    scratch = os.environ.get('IOS_CI_SCRATCH')
    archive = args.platform == 'iphoneos' and scratch and cache == Path(scratch).resolve() / 'mobile-torrent'
    tool = None
    try:
        bootstrap['prepare'](deps, offline=args.offline)
        if archive:
            tool = archive_cmake(bootstrap, cache, args.offline)
    except (OSError, ValueError) as error:
        if archive:
            # 磁盘已满等故障可能阻止标记写入，仍应保留最初的错误。
            with suppress(OSError):
                (cache / ('failure-' + dependency_failure(error))).mkdir(mode=0o700, exist_ok=True)
        raise
    targets = ['iphoneos', 'iphonesimulator'] if args.platform == 'ios' else [args.platform]
    for target in targets:
        build(target, deps, cache / 'build', args.output, args.jobs, archive_tool=tool)
    publish_support(args.output)


def publish_support(output):
    publish(SOURCE / 'aegis_torrent.h', output / 'aegis_torrent.h')
    licenses = BROWSER / 'overlay/third_party/aegis_libtorrent'
    documents = ['LICENSE', 'UPSTREAM_LICENSE.txt', 'BOOST_LICENSE_1_0.txt', 'ED25519_LICENSE.txt',
                 'TRY_SIGNAL_LICENSE.txt', 'APSL-2.0.txt', 'SOURCE_OFFER.txt', 'UPSTREAM_ROUTE_H.txt']
    with tempfile.TemporaryDirectory() as tmp:
        notice = Path(tmp) / 'AegisTorrentNotices.txt'
        notice.write_bytes(b'libtorrent-rasterbar 2.1.1, Boost 1.89.0\n' + b''.join(
            b'\n' + name.encode() + b'\n' + (licenses / name).read_bytes() for name in documents))
        publish(notice, output / notice.name)


if __name__ == '__main__':
    main()
