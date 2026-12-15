#!/usr/bin/env python3
"""以固定源文件清单生成移动端独立下载组件。"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

SOURCE = Path(__file__).resolve().parent
BROWSER = SOURCE.parent
DEFAULT = BROWSER.parents[1] / '.artifacts/mobile-torrent'


def publish(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as staging:
        staged = Path(staging) / destination.name
        shutil.copyfile(source, staged)
        staged.replace(destination)


def build(target, deps, build_dir, destination, jobs):
    build_dir = build_dir / target
    args = ['-DCMAKE_BUILD_TYPE=MinSizeRel', '-DDEPS=' + str(deps)]
    ninja = os.environ.get('NINJA') or shutil.which('ninja')
    if ninja:
        args.extend(['-G', 'Ninja', '-DCMAKE_MAKE_PROGRAM=' + ninja])
    if target == 'android':
        ndk = os.environ.get('ANDROID_NDK_HOME') or os.environ.get('ANDROID_NDK_ROOT')
        if not ndk:
            raise SystemExit('请设置 ANDROID_NDK_HOME 为完整 Android NDK 的绝对路径')
        toolchain = Path(ndk).resolve(strict=True) / 'build/cmake/android.toolchain.cmake'
        args.extend(['-DCMAKE_TOOLCHAIN_FILE=' + str(toolchain.resolve(strict=True)),
                     '-DANDROID_ABI=arm64-v8a', '-DANDROID_STL=c++_static', '-DANDROID_PLATFORM=android-29'])
        name = 'libaegis_torrent.so'
    elif target.startswith('iphone'):
        args.extend(['-DCMAKE_SYSTEM_NAME=iOS', '-DCMAKE_OSX_DEPLOYMENT_TARGET=18.4',
                     '-DCMAKE_OSX_SYSROOT=' + target, '-DCMAKE_OSX_ARCHITECTURES=arm64'])
        name = 'libAegisTorrent.a'
        destination = destination / target
    else:
        name = 'libAegisTorrent.dylib' if sys.platform == 'darwin' else 'libAegisTorrent.so'
    subprocess.run(['cmake', '-S', SOURCE, '-B', build_dir, *args], check=True)
    subprocess.run(['cmake', '--build', build_dir, '--parallel', str(jobs), *(['--', '-k', '0'] if ninja else [])], check=True)
    publish(build_dir / name, destination / name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('platform', choices=['android', 'ios', 'iphoneos', 'iphonesimulator', 'host'])
    parser.add_argument('output', type=Path)
    parser.add_argument('--cache', type=Path, default=DEFAULT)
    parser.add_argument('--jobs', type=int, default=min(8, os.cpu_count() or 2))
    parser.add_argument('--offline', action='store_true')
    args = parser.parse_args()
    deps = args.cache.absolute() / 'deps'
    if args.jobs < 1:
        parser.error('并发数至少为 1')
    subprocess.run([sys.executable, '-B', BROWSER / 'scripts/bootstrap-torrent-deps.py',
                    '--root', deps, *(['--offline'] if args.offline else [])], check=True)
    targets = ['iphoneos', 'iphonesimulator'] if args.platform == 'ios' else [args.platform]
    for target in targets:
        build(target, deps, args.cache.absolute() / 'build', args.output, args.jobs)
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
