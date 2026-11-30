#!/usr/bin/env python3
"""为签名前的 macOS App 装配已固定摘要的 Sparkle；正式和回环测试使用独立身份。"""
import argparse
import base64
import hashlib
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
from urllib.parse import urlsplit


VERSION = '2.10.1'
ARCHIVE = f'Sparkle-{VERSION}.tar.xz'
SHA256 = '1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27'
URL = f'https://github.com/sparkle-project/Sparkle/releases/download/{VERSION}/{ARCHIVE}'
FEED = 'https://raw.githubusercontent.com/gcsagroup/aegis-browser/macos-stable/appcast.xml'
APP_ID = 'app.gcsa.aegis'
TEST_ID = APP_ID + '.updatertest'
TEST_PROFILE = 'GCSA Aegis Update Acceptance'
FRAMEWORK = Path('Contents/Frameworks/Sparkle.framework')


def require(value, message):
    if not value:
        raise ValueError(message)


def bundle_version(product):
    require(re.fullmatch(r'(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){3}', product),
            '产品版本必须是规范的四段数字')
    build = int(product.split('.')[-1])
    require(0 < build < 10_000_000, '产品构建序号必须在 1 至 9999999 内')
    # Mac 外层构建号保持 Apple 的 4/2/2 长度，按 Aegis 构建序号单调递增。
    return f'{9000 + build // 10000}.{build // 100 % 100}.{build % 100}'


def package_options(public_key, test_feed):
    try:
        key = base64.b64decode(public_key, validate=True)
    except ValueError as exc:
        raise ValueError('更新公钥不是规范的 Base64') from exc
    require(len(key) == 32 and base64.b64encode(key).decode() == public_key,
            '更新公钥必须是 32 字节的 Ed25519 公钥')
    if test_feed is not None:
        url = urlsplit(test_feed)
        require(url.scheme == 'http' and url.hostname == '127.0.0.1' and url.port
                and url.username is None and url.password is None and not url.query
                and not url.fragment and url.path == '/appcast.xml',
                '隔离测试只接受显式端口的 127.0.0.1/appcast.xml')
    return {'SUFeedURL': test_feed or FEED, 'SUPublicEDKey': public_key,
            'SUEnableAutomaticChecks': True, 'SUAutomaticallyUpdate': True,
            'SURequireSignedFeed': True, 'SUVerifyUpdateBeforeExtraction': True, 'SUScheduledCheckInterval': 21600,
            'SUSendsSystemProfile': False}


def verify_archive(path):
    require(path.is_file() and not path.is_symlink(), '缺少固定的 Sparkle 发行包')
    require(hashlib.sha256(path.read_bytes()).hexdigest() == SHA256, 'Sparkle 发行包 SHA-256 不匹配')


def fetch(destination):
    destination.mkdir(parents=True, exist_ok=True)
    archive = destination / ARCHIVE
    if not archive.exists():
        with tempfile.NamedTemporaryFile(dir=destination) as download:
            subprocess.run(['/usr/bin/curl', '--fail', '--location', '--silent', '--show-error',
                            '--proto', '=https', '--proto-redir', '=https', '--retry', '2',
                            '--output', download.name, URL], check=True)
            verify_archive(Path(download.name))
            # 硬链接仅在同卷、文件完整后可见，绝不覆盖已有输入。
            try:
                os.link(download.name, archive)
            except FileExistsError:
                pass
    verify_archive(archive)
    # 每次从固定发行包重建工具。发布任务应传入自己的临时目录。
    subprocess.run(['/usr/bin/tar', '-xJf', str(archive.resolve()), '-C', str(destination),
                    './bin', './LICENSE'], check=True)


def read_app(app):
    path = app / 'Contents/Info.plist'
    with path.open('rb') as info:
        return plistlib.load(info)


def validate(app, public_key, test_feed):
    info = read_app(app)
    expected = package_options(public_key, test_feed)
    for k, v in expected.items():
        require(info.get(k) == v and type(info[k]) is type(v), f'更新配置不符：{k}')
    require(info['CFBundleIdentifier'] == (TEST_ID if test_feed else APP_ID), 'App 渠道身份不符')
    if test_feed:
        require(info.get('CrProductDirName') == TEST_PROFILE, '测试渠道必须使用独立 Chromium 用户目录')
    else:
        require(info.get('CrProductDirName') != TEST_PROFILE, '正式渠道混入测试用户目录')
    require(info['CFBundleVersion'] == bundle_version(info['AegisProductVersion']), 'App 构建序号不符')
    framework = app / FRAMEWORK
    with (framework / 'Resources/Info.plist').open('rb') as file:
        expected_version = plistlib.load(file)['CFBundleShortVersionString']
    require(expected_version == VERSION, '更新框架版本不符')
    for f in ['Sparkle', 'Autoupdate', 'Updater.app/Contents/MacOS/Updater']:
        require((framework / f).is_file(), f'缺少更新组件：{f}')
    require(not (framework / 'Versions/B/XPCServices').exists(), '浏览器主程序不需要沙箱 XPC 服务')


def embed(app, distribution, public_key, test_feed):
    options = package_options(public_key, test_feed)
    info = read_app(app)
    require(info.get('CFBundleIdentifier') in ([APP_ID, TEST_ID] if test_feed else [APP_ID]),
            '目标不是相应渠道的 Aegis App')
    version = bundle_version(info['AegisProductVersion'])
    archive = distribution / ARCHIVE
    verify_archive(archive)
    destination = app / FRAMEWORK
    require(not destination.exists() and not destination.is_symlink(), '暂存 App 已含更新框架，请使用全新副本')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as directory:
        staging = Path(directory)
        subprocess.run(['/usr/bin/tar', '-xJf', str(archive.resolve()), '-C', directory,
                        './Sparkle.framework', './LICENSE'], check=True)
        framework = staging / 'Sparkle.framework'
        (framework / 'XPCServices').unlink()
        shutil.rmtree(framework / 'Versions/B/XPCServices')
        shutil.copy2(staging / 'LICENSE', framework / 'Resources/Aegis-Sparkle-LICENSE.txt')
        info.update(options, CFBundleVersion=version)
        if test_feed:
            info['CFBundleIdentifier'] = TEST_ID
            info['CrProductDirName'] = TEST_PROFILE
            # 此配置只进入独立身份的回环验收包。
            info['NSAppTransportSecurity'] = {
                **info.get('NSAppTransportSecurity', {}), 'NSAllowsLocalNetworking': True}
        plist = app / 'Contents/Info.plist'
        new_plist = staging / 'Info.plist'
        new_plist.write_bytes(plistlib.dumps(info))
        previous = staging / 'Info.plist.original'
        shutil.copy2(plist, previous)
        framework.rename(destination)
        try:
            os.replace(new_plist, plist)
            validate(app, public_key, test_feed)
        except BaseException:
            # 目标是当前任务的新暂存副本。失败后还原，使相同输入可直接重试。
            os.replace(previous, plist)
            destination.rename(framework)
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='operation', required=True)
    sub.add_parser('bundle-version').add_argument('product')
    sub.add_parser('fetch').add_argument('--dest', required=True, type=Path)
    for operation in ('embed', 'verify'):
        command = sub.add_parser(operation)
        command.add_argument('--app', required=True, type=Path)
        command.add_argument('--public-key', required=True)
        command.add_argument('--test-feed', help='只用于独立身份的本机回环验收包')
        if operation == 'embed':
            command.add_argument('--distribution', required=True, type=Path)
    args = parser.parse_args()
    if args.operation == 'bundle-version':
        print(bundle_version(args.product))
    elif args.operation == 'fetch':
        fetch(args.dest)
    elif args.operation == 'embed':
        embed(args.app, args.distribution, args.public_key, args.test_feed)
    else:
        validate(args.app, args.public_key, args.test_feed)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
