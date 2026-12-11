#!/usr/bin/env python3
"""只在已核实的正式构建副本中嵌入更新器，签名、公证并生成稳定渠道资产。"""
import argparse
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import posixpath
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
REPOSITORY = 'gcsagroup/aegis-browser'
NAMESPACE = 'http://www.andymatuschak.org/xml-namespaces/sparkle'
ET.register_namespace('sparkle', NAMESPACE)


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


packager = load_module('macos_dmg', Path(__file__).with_name('macos-dmg.py'))
matrix = load_module('macos_stable_matrix', Path(__file__).with_name('macos-stable-matrix.py'))
sparkle = load_module('macos_sparkle', ROOT / 'apps/browser/scripts/macos_sparkle.py')


def require(value, message):
    if not value:
        raise ValueError(message)


def run(*args, input_data=None):
    # Sparkle 在格式错误时可能打印输入，仅在成功时读取输出。
    command = list(map(str, args))
    result = subprocess.run(command, input=input_data, capture_output=True)
    require(result.returncode == 0, f'{Path(command[0]).name} 操作失败（退出码 {result.returncode}）')
    return result.stdout.decode().strip()


def product_identity():
    header = ROOT / 'apps/browser/overlay' / sparkle.PRODUCT_HEADER
    product, serial = sparkle.read_product(header.read_text())
    sparkle.require_stable_product(product)
    require(not sparkle.reset_train(sparkle.product_parts(product)) or serial is not None,
            '0.8 系列必须使用独立的 Mac 安装序号')
    return product, serial


def verify_checkout():
    require(run('git', '-C', ROOT, 'rev-parse', 'HEAD') == os.environ['GITHUB_SHA'] and
            not run('git', '-C', ROOT, 'status', '--porcelain', '--untracked-files=normal'),
            '签名或打包任务必须使用与输入来源一致的干净 checkout')


def check_settings():
    origin = urlsplit(os.environ.get('AEGIS_LINK_PRODUCTION_PORTAL', ''))
    host = origin.hostname or ''
    require(origin.scheme == 'https' and origin.netloc and origin.path in ('', '/') and
            origin.username is None and origin.password is None and not origin.query and not origin.fragment and
            '.' in host and not re.fullmatch(r'[0-9.]+', host) and
            not host.endswith(('.localhost', '.local', '.test', '.invalid', '.example')),
            '正式 Aegis Link 需要可访问的 HTTPS 域名来源')


def record_submission(environment, name, submission_id, method):
    require(re.fullmatch(r'[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}', str(submission_id)),
            '公证提交 ID 无效')
    summary = environment.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary, 'a', encoding='utf-8') as handle:
            handle.write(f'公证已接受 {name}（{method}，提交 {submission_id}）\n')


def notarize(path, ticket_target, environment=None):
    environment = dict(os.environ if environment is None else environment)
    selection = matrix.notary_selection(environment)
    key_path = None
    try:
        auth = list(selection['arguments'])
        if selection['method'] == 'api-key':
            root = Path(environment.get('RUNNER_TEMP', ''))
            require(root.is_dir() and not root.is_symlink(), 'API key 公证需要本次作业的 RUNNER_TEMP')
            key_path = root / 'aegis-notary-api-key.p8'
            require(not key_path.exists(), '公证 API 私钥路径已被占用')
            key_path.write_text(selection['material'], encoding='utf-8')
            os.chmod(key_path, 0o600)
            auth = ['--key', str(key_path), *auth]
        result = json.loads(run('xcrun', 'notarytool', 'submit', path, *auth, '--wait', '--output-format', 'json'))
        require(result.get('status') == 'Accepted', 'Apple 公证未接受 ' + path.name + '，提交 ID ' + str(result.get('id')))
        record_submission(environment, path.name, result.get('id'), selection['method'])
        run('xcrun', 'stapler', 'staple', ticket_target)
        run('xcrun', 'stapler', 'validate', ticket_target)
    finally:
        if key_path is not None and key_path.exists():
            key_path.unlink()


def appcast(version, bundle, filename, size, signature):
    require(len(base64.b64decode(signature, validate=True)) == 64, 'Sparkle 签名长度错误')
    feed = ET.Element('rss', version='2.0')
    channel = ET.SubElement(feed, 'channel')
    ET.SubElement(channel, 'title').text = 'GCSA Aegis macOS arm64'
    item = ET.SubElement(channel, 'item')
    ET.SubElement(item, 'title').text = 'GCSA Aegis ' + version
    ET.SubElement(item, f'{{{NAMESPACE}}}version').text = bundle
    ET.SubElement(item, f'{{{NAMESPACE}}}shortVersionString').text = version
    ET.SubElement(item, 'enclosure', {
        'url': f'https://github.com/{REPOSITORY}/releases/download/v{version}/{filename}',
        'length': str(size), 'type': 'application/octet-stream',
        f'{{{NAMESPACE}}}edSignature': signature,
    })
    return ET.tostring(feed, encoding='utf-8', xml_declaration=True) + b'\n'


def hash_file(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def export_unsigned(app, directory, version, serial=None):
    directory.mkdir(mode=0o700)
    archive = directory / 'unsigned.zip'
    environment = dict(os.environ, MACOS_EXPECTED_SOURCE_SHA=os.environ['GITHUB_SHA'], MACOS_PRODUCT_CHECKOUT=str(ROOT))
    with packager.app_build_lock(app, environment):
        identity = packager.verify_app_identity(app, environment)
        sparkle.verify_product(sparkle.read_app(app), version, serial)
        run('ditto', '-c', '-k', '--norsrc', '--keepParent', app, archive)
        require(packager.verify_app_identity(app, environment) == identity, '封存期间构建身份发生变化')
        with packager.signing_entitlements(app, identity, directory, True) as entitlements:
            for role, source in entitlements.items():
                shutil.copyfile(source, directory / f'{role}.plist')
    files = {path.name: hash_file(path) for path in directory.iterdir()}
    receipt = directory / 'input.json'
    data = {'version': version, 'source': os.environ['GITHUB_SHA'], 'files': files}
    if serial is not None:
        data['macInstallSerial'] = serial
    receipt.write_text(json.dumps(data, sort_keys=True) + '\n')
    with open(os.environ['GITHUB_OUTPUT'], 'a') as stream:
        stream.write(f'input_sha256={hash_file(receipt)}\n')


def check_inputs(directory, version, serial=None):
    receipt = directory / 'input.json'
    require(hash_file(receipt) == os.environ['AEGIS_UNSIGNED_INPUT_SHA256'], '签名输入清单摘要不匹配')
    data = json.loads(receipt.read_text())
    require(data['source'] == os.environ['GITHUB_SHA'] and data['version'] == version, '签名输入不是此次编译的版本')
    require(data.get('macInstallSerial') == serial and type(data.get('macInstallSerial')) is type(serial),
            '签名输入的 Mac 安装序号与源码不符')
    files = data['files']
    require(set(files) == {'unsigned.zip', 'app.plist', 'renderer.plist', 'gpu.plist'}, '签名输入不完整')
    for name, digest in files.items():
        require(hash_file(directory / name) == digest, '签名输入摘要不一致：' + name)
    for role in ('app', 'renderer', 'gpu'):
        plist = plistlib.loads((directory / f'{role}.plist').read_bytes())
        require(isinstance(plist, dict) and not plist.get('com.apple.security.get-task-allow'), '正式权限不能允许调试')
    archive = directory / 'unsigned.zip'
    with zipfile.ZipFile(archive) as entries:
        names = set()
        links = set()
        for row in entries.infolist():
            name = row.filename.rstrip('/')
            kind = stat.S_IFMT(row.external_attr >> 16)
            require(name.split('/')[0] == 'Aegis Browser.app' and posixpath.normpath(name) == name and
                    name not in names and kind in (0, stat.S_IFDIR, stat.S_IFREG, stat.S_IFLNK),
                    '无效的应用包路径或文件类型')
            names.add(name)
            if kind == stat.S_IFLNK:
                require(0 < row.file_size <= 4096, '应用包包含无效软链接')
                target = entries.read(row).decode()
                resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), target))
                require(not target.startswith('/') and resolved.startswith('Aegis Browser.app/'),
                        '应用包软链接指向包外')
                links.add(name)
        require(all(not any(parent.as_posix() in links for parent in Path(name).parents) for name in names),
                '应用包包含穿过软链接的归档条目')
    return archive


def stage_package(inputs, output, distribution, public_key, version, serial=None):
    require(not output.exists(), '正式输出目录已被占用')
    require(re.fullmatch('[A-Z0-9]{10}', os.environ['AEGIS_APPLE_TEAM_ID']), '缺少有效的 Apple Team ID')
    require(len(base64.b64decode(public_key, validate=True)) == 32, '无效的 Sparkle 公钥')
    archive = check_inputs(inputs, version, serial)
    verify_checkout()
    output.mkdir(mode=0o700, parents=True)
    with tempfile.TemporaryDirectory(dir=output) as temporary:
        scratch = Path(temporary)
        stage = scratch / 'disk'
        stage.mkdir()
        staged = stage / 'Aegis Browser.app'
        run('ditto', '-x', '-k', archive, stage)
        sparkle.verify_product(sparkle.read_app(staged), version, serial)
        packager.install_macos(staged, ROOT)
        sparkle.embed(staged, distribution, public_key, None)
        info = sparkle.read_app(staged)
        bundle = sparkle.verify_product(info, version, serial, stamped=True)
        require(sparkle.is_chromium_version(info.get(sparkle.CHROMIUM_KEY)) and
                info.get('SUPublicEDKey') == public_key and
                info.get('SURequireSignedFeed') is True and info.get('SUVerifyUpdateBeforeExtraction') is True,
                '正式更新公钥、短版本、构建序号或验签设置不一致')
        identity_name = os.environ['AEGIS_MACOS_DEVELOPER_ID']
        keychain = os.environ['AEGIS_MACOS_SIGNING_KEYCHAIN']
        entitlements = {role: str(inputs / f'{role}.plist') for role in ('app', 'renderer', 'gpu')}
        fingerprint = os.environ.get('AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT')
        with packager.touch_id_entitlements(staged, entitlements, os.environ, scratch) as signed_entitlements:
            for command in packager.sign_plan(staged, identity_name, keychain, True, signed_entitlements, fingerprint):
                run(*command)
        team = os.environ['AEGIS_APPLE_TEAM_ID']
        requirement = f'=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "{team}"'
        run('codesign', '--verify', '--deep', '--strict', '--test-requirement', requirement, staged)
        archive = scratch / 'app.zip'
        run('ditto', '-c', '-k', '--keepParent', staged, archive)
        notarize(archive, staged)
        run('spctl', '--assess', '--type', 'execute', staged)
        (stage / 'Applications').symlink_to('/Applications')
        dmg = output / f'GCSA-aegis-{version}-mac-arm64.dmg'
        run(*packager.dmg_plan(stage, dmg))
        run('codesign', '--force', '--timestamp', '--sign', identity_name, '--keychain', keychain, dmg)
        notarize(dmg, dmg)
        run('codesign', '--verify', '--strict', '--test-requirement', requirement, dmg)
        run('spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', dmg)
    return dmg, bundle


def stage_ad_hoc(inputs, output, version, serial=None):
    """打包可运行的 ad-hoc DMG。不读取 Developer ID、公证或 Sparkle 私钥。"""
    require(not output.exists(), '输出目录已被占用')
    for name in ('AEGIS_MACOS_DEVELOPER_ID', 'AEGIS_MACOS_DEVELOPER_ID_P12_BASE64', 'AEGIS_MACOS_SIGNING_KEYCHAIN'):
        require(not os.environ.get(name), 'ad-hoc 路径不能带 Developer ID 证书或钥匙串')
    archive = check_inputs(inputs, version, serial)
    verify_checkout()
    output.mkdir(mode=0o700, parents=True)
    with tempfile.TemporaryDirectory(dir=output) as temporary:
        stage = Path(temporary) / 'disk'
        stage.mkdir()
        staged = stage / 'Aegis Browser.app'
        run('ditto', '-x', '-k', archive, stage)
        sparkle.verify_product(sparkle.read_app(staged), version, serial)
        packager.install_macos(staged, ROOT)
        sparkle.stamp_app(staged)
        info = sparkle.read_app(staged)
        bundle = sparkle.verify_product(info, version, serial, stamped=True)
        require(sparkle.is_chromium_version(info.get(sparkle.CHROMIUM_KEY)) and
                'SUPublicEDKey' not in info,
                'ad-hoc 包的短版本、构建序号或 Chromium 版本不一致')
        commands = packager.sign_plan(staged, '-', '', False, None)
        require(all(command[command.index('--sign') + 1] == '-' for command in commands if '--sign' in command),
                'ad-hoc 签名计划混入了证书身份')
        for command in commands:
            run(*command)
        run('codesign', '--verify', '--strict', staged)
        (stage / 'Applications').symlink_to('/Applications')
        dmg = output / f'GCSA-aegis-{version}-mac-arm64-ad-hoc.dmg'
        run(*packager.dmg_plan(stage, dmg))
    receipt = {'schema': 'aegis-macos-ad-hoc-v1', 'developerId': False, 'notarized': False,
               'identity': '-', 'version': version, 'bundleVersion': bundle, 'source': os.environ['GITHUB_SHA']}
    (output / 'ad-hoc.json').write_text(json.dumps(receipt, sort_keys=True) + '\n')
    return dmg


def seal(dmg, distribution, public_key, version, bundle, expected_digest):
    require(dmg.is_file() and not dmg.is_symlink() and dmg.name == f'GCSA-aegis-{version}-mac-arm64.dmg',
            '封存 DMG 的产品版本或文件类型不符')
    size = dmg.stat().st_size
    require(0 < size <= 2 * 1024**3, 'DMG 超出旧版更新器支持范围')
    require(hash_file(dmg) == expected_digest, 'DMG 与签名和公证任务交付的摘要不符')
    sparkle.bundle_serial(bundle)
    # 在读取签名种子之前验证工具真实内容，整个封存过程只调用这份固定、任务私有的副本。
    with tempfile.TemporaryDirectory(prefix='seal-', dir=dmg.parent) as temporary:
        scratch = Path(temporary)
        signer = sparkle.copy_verified_signer(distribution, scratch)
        source = os.environ.get('GITHUB_SHA', '')
        require(re.fullmatch('[0-9a-f]{40}', source), '缺少封存产品提交')
        private_key = (os.environ.pop('AEGIS_SPARKLE_PRIVATE_KEY') + '\n').encode()
        signature = run(signer, '--ed-key-file', '-', '-p', dmg, input_data=private_key)
        run('/usr/bin/swift', Path(__file__).with_name('verify-sparkle-signature.swift'), dmg, public_key, signature)
        feed = scratch / 'appcast.xml'
        feed.write_bytes(appcast(version, bundle, dmg.name, size, signature))
        run(signer, '--ed-key-file', '-', '-p', feed, input_data=private_key)
        run(signer, '--ed-key-file', '-', '--verify', feed, input_data=private_key)
        require(hash_file(dmg) == expected_digest, 'DMG 在封存期间发生变化')
        # 下游发布机只接收经过验签的字节和摘要，无需持有签名种子。
        record = {'schema': 'aegis-sparkle-seal-v1', 'source': source, 'version': version,
                  'dmgSha256': expected_digest, 'appcastSha256': hash_file(feed)}
        receipt = scratch / 'sparkle-seal.json'
        receipt.write_text(json.dumps(record, sort_keys=True) + '\n')
        os.replace(feed, dmg.parent / 'appcast.xml')
        os.replace(receipt, dmg.parent / receipt.name)



if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=('version', 'check-settings', 'export', 'package', 'package-ad-hoc', 'seal'))
    parser.add_argument('--app', type=Path)
    parser.add_argument('--inputs', type=Path)
    parser.add_argument('--directory', type=Path)
    parser.add_argument('--distribution', type=Path)
    args = parser.parse_args()
    ver, serial = product_identity()
    if args.operation == 'version':
        print(ver)
    elif args.operation == 'check-settings':
        check_settings()
    elif args.operation == 'export':
        export_unsigned(args.app, args.directory, ver, serial)
    elif args.operation == 'package':
        dmg, _ = stage_package(args.inputs, args.directory, args.distribution,
                               os.environ['AEGIS_SPARKLE_PUBLIC_KEY'], ver, serial)
        with open(os.environ['GITHUB_OUTPUT'], 'a') as stream:
            print(f'dmg_sha256={hash_file(dmg)}', file=stream)
    elif args.operation == 'package-ad-hoc':
        stage_ad_hoc(args.inputs, args.directory, ver, serial)
    else:
        verify_checkout()
        seal(args.directory / f'GCSA-aegis-{ver}-mac-arm64.dmg', args.distribution,
             os.environ['AEGIS_SPARKLE_PUBLIC_KEY'], ver, sparkle.bundle_version(ver, serial),
             os.environ['AEGIS_SIGNED_DMG_SHA256'])
