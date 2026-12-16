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
# 只以固定绝对路径和参数数组调用系统 curl、tar。
import subprocess  # nosec B404
import tempfile
from urllib.parse import urlsplit


VERSION = '2.10.1'
ARCHIVE = f'Sparkle-{VERSION}.tar.xz'
ARCHIVE_SIZE = 16_346_336
SHA256 = '1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27'
# 同一官方 tar.xz 的 ./bin/sign_update；提取后仍要核对此工具，再向其交付签名种子。
SIGNER_SHA256 = '43c249771bafc3aa581228abae00731a012d324691b8292860896635050be76b'
URL = f'https://github.com/sparkle-project/Sparkle/releases/download/{VERSION}/{ARCHIVE}'
FEED = 'https://raw.githubusercontent.com/gcsagroup/aegis-browser/macos-stable/appcast.xml'
APP_ID = 'app.gcsa.aegis'
TEST_ID = APP_ID + '.updatertest'
TEST_PROFILE = 'GCSA Aegis Update Acceptance'
FRAMEWORK = Path('Contents/Frameworks/Sparkle.framework')
# Chromium 内核版本的独立键；补丁 0682 让升级检测读取它，而不是短版本。
CHROMIUM_KEY = 'AegisChromiumVersion'
FOUR_PART = r'(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){3}'
BRIDGE_PRODUCT = '10.1.0.395'
FIRST_RESET_PRODUCT = '0.8.0.1'
LEGACY_CLIENT = (7, 5, 0, 348)
MAX_INSTALL_SERIAL = 9_999_999
PRODUCT_HEADER = Path('chrome/browser/ui/webui/help/aegis_github_update.h')
SERIAL_KEY = 'AegisMacInstallSerial'


def require(value, message):
    if not value:
        raise ValueError(message)


def product_parts(product):
    require(isinstance(product, str) and re.fullmatch(FOUR_PART, product),
            '产品版本必须是规范的四段数字')
    parts = product.split('.')
    require(all(len(part) <= 10 and int(part) <= 0xffffffff for part in parts)
            and parts[-1] != '0', '产品版本须在 uint32 范围内且构建号须大于零')
    return tuple(map(int, parts))


def product_label(product, *, legacy=False):
    major, minor, patch, number = product_parts(product)
    train = f'{major}.{minor}' if legacy else f'{major}.{minor}.{patch}'
    return f'Ver {train} ({number:03d})'


def reset_train(parts):
    return (0, 8, 0) <= parts[:3] < LEGACY_CLIENT[:3]


def product_goes_forward(product, previous):
    current, old = product_parts(product), product_parts(previous)
    if reset_train(current) != reset_train(old):
        return product == FIRST_RESET_PRODUCT and previous == BRIDGE_PRODUCT
    return current > old


def require_stable_product(product):
    parts = product_parts(product)
    if reset_train(parts):
        require(parts[-1] <= MAX_INSTALL_SERIAL, 'Mac 产品构建号须在七位内')
    else:
        require(parts > LEGACY_CLIENT, '产品版本必须高于旧客户端 7.5.0.348')


def install_serial(product, serial=None):
    number = product_parts(product)[-1]
    serial = number if serial is None else serial
    require(type(serial) is int and 0 < serial <= MAX_INSTALL_SERIAL, 'Mac 安装序号必须在 1 至 9999999 内')
    cutover_serial = {BRIDGE_PRODUCT: 395, FIRST_RESET_PRODUCT: 396}.get(product)
    require(cutover_serial is None or serial == cutover_serial, '切换版本的 Mac 安装序号与源码不符')
    return serial


def read_product(header):
    versions = re.findall(r'^inline constexpr char kProductVersion\[\] = "([^"]+)";$', header, re.M)
    require(len(versions) == 1, '无法读取唯一的四段产品版本')
    serial = None
    mentions = re.findall(r'\bkMacInstallSerial\b', header)
    if mentions:
        assignments = re.findall(r'^inline constexpr unsigned kMacInstallSerial = ([1-9][0-9]{0,6});$', header, re.M)
        require(len(assignments) == len(mentions) == 1, 'Mac 安装序号定义无效')
        serial = int(assignments[0])
    install_serial(versions[0], serial)
    return versions[0], serial


def bundle_version(product, serial=None):
    serial = install_serial(product, serial)
    return f'{9000 + serial // 10000}.{serial // 100 % 100}.{serial % 100}'


def bundle_serial(bundle):
    require(isinstance(bundle, str) and re.fullmatch(r'9[0-9]{3}(?:\.(?:0|[1-9][0-9]?)){2}', bundle),
            'Mac 安装版本不符合 Apple 4/2/2 编码')
    major, minor, patch = map(int, bundle.split('.'))
    serial = (major - 9000) * 10000 + minor * 100 + patch
    require(serial > 0, 'Mac 安装序号必须大于零')
    return serial


def app_bundle_version(info):
    serial = info.get(SERIAL_KEY)
    require(SERIAL_KEY not in info or type(serial) is int, 'App 的 Mac 安装序号无效')
    return bundle_version(info.get('AegisProductVersion'), serial)


def verify_product(info, product, serial, *, stamped=False):
    require(info.get('AegisProductVersion') == product, 'App 产品版本与源码不符')
    actual = info.get(SERIAL_KEY)
    require(actual == serial and type(actual) is type(serial) and (serial is not None or SERIAL_KEY not in info),
            'App Mac 安装序号与源码不符')
    bundle = bundle_version(product, serial)
    if stamped:
        require(info.get('CFBundleVersion') == bundle and
                info.get('CFBundleShortVersionString') == short_version(product),
                'App 安装版本或短版本与源码不符')
    return bundle


# 桥接版和先前预览版沿用已经展示给用户的 Finder 短版本。
LEGACY_PREVIEW_SHORT_VERSION = '0.8.0'


def short_version(product):
    parts = product_parts(product)
    if reset_train(parts):
        return '.'.join(map(str, parts[:3]))
    return LEGACY_PREVIEW_SHORT_VERSION


def is_chromium_version(value):
    if not isinstance(value, str) or not re.fullmatch(FOUR_PART, value):
        return False
    parts = value.split('.')
    # 与原生更新器使用相同的四段 uint32 范围及最低 Chromium 主版本。
    return (all(len(part) <= 10 and int(part) <= 0xffffffff for part in parts)
            and int(parts[0]) >= 100)


def installed_chromium_version(info):
    version = info.get(CHROMIUM_KEY)
    if not isinstance(version, str):
        version = info.get('CFBundleShortVersionString')
    return version if is_chromium_version(version) else None


def apply_product_versions(info):
    """把外层短版本改成预览版 0.8.0，并把原来的内核版本留在独立键。"""
    product = info.get('AegisProductVersion')
    chromium = installed_chromium_version(info)
    require(chromium, '暂存 App 缺少有效的 Chromium 四段版本')
    info[CHROMIUM_KEY] = chromium
    info['CFBundleShortVersionString'] = short_version(product)
    info['CFBundleVersion'] = app_bundle_version(info)
    return info


def stamp_app(app):
    plist = app / 'Contents/Info.plist'
    info = read_app(app)
    apply_product_versions(info)
    temporary = plist.with_name('Info.plist.stamp')
    temporary.write_bytes(plistlib.dumps(info))
    os.replace(temporary, plist)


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
    with path.open('rb') as archive:
        data = archive.read(ARCHIVE_SIZE + 1)
    require(len(data) == ARCHIVE_SIZE and hashlib.sha256(data).hexdigest() == SHA256,
            'Sparkle 发行包大小或 SHA-256 不匹配')


def copy_verified_signer(distribution, private_dir):
    directory = distribution.resolve(strict=True)
    source = directory / 'bin/sign_update'
    require(source.is_file() and source.resolve(strict=True) == source, '签名工具必须是发行目录中的普通文件')
    with source.open('rb') as file:
        binary = file.read(2 * 1024 * 1024 + 1)
    require(hashlib.sha256(binary).hexdigest() == SIGNER_SHA256, '签名工具 SHA-256 不匹配')
    destination = private_dir.resolve(strict=True)
    info = destination.stat()
    require(destination.is_dir() and info.st_uid == os.getuid() and info.st_mode & 0o077 == 0,
            '签名工具需要任务专用的私有目录')
    signer = destination / 'sign_update'
    # 仅运行这份逐字节校验过的副本，源目录即使被替换也不会改变执行内容。
    with signer.open('xb') as file:
        file.write(binary)
    signer.chmod(0o700)
    return signer


def fetch(destination):
    destination.mkdir(parents=True, exist_ok=True)
    require(destination.is_dir() and not destination.is_symlink(), '发行工具目标必须是实体目录')
    destination = destination.resolve(strict=True)
    archive = destination / ARCHIVE
    if not archive.exists():
        with tempfile.NamedTemporaryFile(dir=destination) as download:
            # URL 和 HTTPS 重定向协议固定，唯一的输出是当前任务创建的临时文件。
            subprocess.run(['/usr/bin/curl', '--disable', '--fail', '--location', '--silent', '--show-error',  # nosec B603
                            '--proto', '=https', '--proto-redir', '=https', '--retry', '2',
                            '--connect-timeout', '15', '--max-time', '120', '--max-filesize', str(ARCHIVE_SIZE),
                            '--output', download.name, URL],
                           check=True, shell=False, timeout=420)
            verify_archive(Path(download.name))
            # 硬链接仅在同卷、文件完整后可见，绝不覆盖已有输入。
            try:
                os.link(download.name, archive)
            except FileExistsError:
                pass
    verify_archive(archive)
    # 每次从固定发行包重建工具。发布任务应传入自己的临时目录。
    # 仅从刚刚校验完整摘要的归档提取发行工具与许可。
    subprocess.run(['/usr/bin/tar', '-xJf', str(archive), '-C', str(destination),  # nosec B603
                    './bin', './LICENSE'], check=True, shell=False, timeout=90)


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
    require(info['CFBundleVersion'] == app_bundle_version(info), 'App 构建序号不符')
    require(info.get('CFBundleShortVersionString') == short_version(info['AegisProductVersion']),
            'App 短版本必须是预览版 0.8.0')
    require(is_chromium_version(info.get(CHROMIUM_KEY)), 'App 缺少 Chromium 版本')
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
    require(CHROMIUM_KEY not in info, '暂存 App 已经写过 Chromium 版本')
    apply_product_versions(info)
    archive = distribution / ARCHIVE
    verify_archive(archive)
    destination = app / FRAMEWORK
    require(not destination.exists() and not destination.is_symlink(), '暂存 App 已含更新框架，请使用全新副本')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as directory:
        staging = Path(directory)
        # 成员名为常量，目标是刚刚创建的私有临时目录，归档已经过 SHA-256 校验。
        subprocess.run(['/usr/bin/tar', '-xJf', str(archive.resolve(strict=True)), '-C', directory,  # nosec B603
                        './Sparkle.framework', './LICENSE'], check=True, shell=False, timeout=90)
        framework = staging / 'Sparkle.framework'
        (framework / 'XPCServices').unlink()
        shutil.rmtree(framework / 'Versions/B/XPCServices')
        shutil.copy2(staging / 'LICENSE', framework / 'Resources/Aegis-Sparkle-LICENSE.txt')
        info.update(options)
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
    version = sub.add_parser('bundle-version')
    version.add_argument('product')
    version.add_argument('--install-serial', type=int)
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
        print(bundle_version(args.product, args.install_serial))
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
