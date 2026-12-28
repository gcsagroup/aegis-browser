#!/usr/bin/env python3
"""覆盖同内核升级、旧版本迁移、渠道隔离以及 Sparkle 分发输入。"""
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import plistlib
# 仅运行固定系统工具、已核验的签名器和本测试编译的宿主。
import subprocess  # nosec B404
import tempfile
import threading
import uuid
import unittest

import macos_sparkle as client


class MacUpdatesTest(unittest.TestCase):
    key = base64.b64encode(bytes(range(32))).decode()
    test_url = 'http://127.0.0.1:18342/appcast.xml'

    def test_product_short_version_keeps_chromium_build(self):
        self.assertEqual(client.short_version('10.1.0.395'), '0.8.0')
        self.assertEqual(client.short_version('0.8.1.1'), '0.8.1')
        self.assertEqual(client.short_version('8.0.0.362'), '0.8.0')
        self.assertEqual(client.short_version('7.6.0.349'), '0.8.0')
        self.assertEqual(client.bundle_version('8.0.0.362'), '9000.3.62')
        self.assertFalse(client.is_chromium_version('8.0.0.362'))
        self.assertFalse(client.is_chromium_version('8.0.0'))
        self.assertTrue(client.is_chromium_version('158.0.8127.89'))
        for invalid in ('8.0.1000.362', '99.0.8127.89', '4294967296.0.0.0', '158.0.4294967296.0', 158):
            with self.subTest(invalid=invalid):
                self.assertFalse(client.is_chromium_version(invalid))
                self.assertIsNone(client.installed_chromium_version(
                    {client.CHROMIUM_KEY: invalid, 'CFBundleShortVersionString': '0.8.0'}))
        self.assertEqual(client.installed_chromium_version({'CFBundleShortVersionString': '158.0.8127.89'}),
                         '158.0.8127.89')
        self.assertIsNone(client.installed_chromium_version(
            {client.CHROMIUM_KEY: '8.0.1000.362', 'CFBundleShortVersionString': '158.0.8127.89'}))
        info = {'AegisProductVersion': '8.0.0.362', 'CFBundleShortVersionString': '158.0.8127.89',
                'CFBundleVersion': '8127.89'}
        client.apply_product_versions(info)
        self.assertEqual((info['CFBundleShortVersionString'], info['CFBundleVersion'], info[client.CHROMIUM_KEY]),
                         ('0.8.0', '9000.3.62', '158.0.8127.89'))
        client.apply_product_versions(info)
        self.assertEqual(info[client.CHROMIUM_KEY], '158.0.8127.89')
        with self.assertRaisesRegex(ValueError, 'Chromium'):
            client.apply_product_versions({'AegisProductVersion': '8.0.0.362', 'CFBundleShortVersionString': '8.0.0'})
        with tempfile.TemporaryDirectory() as temp:
            app = Path(temp) / 'Aegis Browser.app'
            (app / 'Contents').mkdir(parents=True)
            (app / 'Contents/Info.plist').write_bytes(plistlib.dumps({
                'AegisProductVersion': '7.6.0.349', 'CFBundleShortVersionString': '158.0.8127.89'}))
            client.stamp_app(app)
            stamped = client.read_app(app)
            self.assertEqual(stamped['CFBundleShortVersionString'], '0.8.0')
            self.assertEqual(stamped['CFBundleVersion'], '9000.3.49')
            self.assertEqual(stamped[client.CHROMIUM_KEY], '158.0.8127.89')
            self.assertFalse((app / 'Contents/Info.plist.stamp').exists())

    def test_same_engine_and_build_boundaries(self):
        products = (1, 348, 349, 350, 9999, 10000, 9999999)
        builds = [client.bundle_version(f'7.6.0.{n}') for n in products]
        numeric = [tuple(map(int, b.split('.'))) for b in builds]
        self.assertEqual(numeric, sorted(set(numeric)))
        self.assertGreater(numeric[0], (8127, 89))
        self.assertEqual(builds[2:4], ['9000.3.49', '9000.3.50'])
        for invalid in ('7.5.0', 'v7.5.0.349', '7.5.0.0349', '7.5.0.0', '7.5.0.10000000'):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                client.bundle_version(invalid)

    def test_product_train_uses_independent_install_serial(self):
        self.assertEqual(client.bundle_version('9.2.0.378'), '9000.3.78')
        for product, serial, expected in (('9.2.1.1', 379, '9000.3.79'),
                                           ('9.2.1.2', 380, '9000.3.80'),
                                           ('9.3.0.1', 381, '9000.3.81'),
                                           ('9.3.0.4294967295', 9_999_999, '9999.99.99')):
            with self.subTest(product=product):
                info = {'AegisProductVersion': product, client.SERIAL_KEY: serial,
                        'CFBundleShortVersionString': '158.0.8127.89'}
                client.apply_product_versions(info)
                self.assertEqual(client.verify_product(info, product, serial, stamped=True), expected)
                self.assertEqual(client.bundle_serial(expected), serial)
                with self.assertRaises(ValueError):
                    client.verify_product(info, product, serial - 1, stamped=True)
        for invalid in ('9000.0.0', '10000.0.0', '9000.1.100', '9000.03.79', '8999.99.99'):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                client.bundle_serial(invalid)

    def test_channel_and_key(self):
        self.assertEqual(client.package_options(self.key, None)['SUFeedURL'], client.FEED)
        self.assertTrue(client.package_options(self.key, self.test_url)['SURequireSignedFeed'])
        for invalid in ('http://localhost/appcast.xml', 'http://127.0.0.1/appcast.xml',
                        'http://127.0.0.1.example:82/appcast.xml', self.test_url + '?test=1',
                        'https://cdn.example/appcast.xml', 'http://name@127.0.0.1:82/appcast.xml'):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                client.package_options(self.key, invalid)
        for key in ('', 'example', self.key + '\n'):
            with self.subTest(key=key), self.assertRaises(ValueError):
                client.package_options(key, None)

    def test_changed_archive_fails_before_extraction(self):
        with tempfile.TemporaryDirectory() as temp:
            archive = Path(temp) / client.ARCHIVE
            archive.write_bytes(b'modified archive')
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                client.fetch(Path(temp))
            self.assertFalse((Path(temp) / 'bin').exists())

    def test_modified_or_linked_signer_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            tools = root / 'distribution/bin'
            tools.mkdir(parents=True)
            signer = tools / 'sign_update'
            signer.write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                client.copy_verified_signer(tools.parent, root)
            signer.rename(root / 'elsewhere')
            signer.symlink_to(root / 'elsewhere')
            with self.assertRaisesRegex(ValueError, '普通文件'):
                client.copy_verified_signer(tools.parent, root)
            self.assertFalse((root / 'sign_update').exists())

    @unittest.skipUnless(os.environ.get('AEGIS_SPARKLE_TEST_DISTRIBUTION'),
                         '真实框架验收需指定已下载的 Sparkle 发行包')
    def test_real_staging_and_production_verification(self):
        distribution = Path(os.environ['AEGIS_SPARKLE_TEST_DISTRIBUTION'])
        for feed in (self.test_url, None):
            with self.subTest(feed=feed), tempfile.TemporaryDirectory() as temp:
                app = Path(temp) / 'Aegis Browser.app'
                (app / 'Contents').mkdir(parents=True)
                info = {'CFBundleIdentifier': client.APP_ID, 'CFBundleVersion': '8127.89',
                        'CFBundleShortVersionString': '158.0.8127.89', 'AegisProductVersion': '7.6.0.349'}
                (app / 'Contents/Info.plist').write_bytes(plistlib.dumps(info))
                client.embed(app, distribution, self.key, feed)
                client.validate(app, self.key, feed)
                staged = client.read_app(app)
                self.assertEqual(staged['CFBundleShortVersionString'], '0.8.0')
                self.assertEqual(staged[client.CHROMIUM_KEY], '158.0.8127.89')
                self.assertEqual(staged['CFBundleVersion'], '9000.3.49')
                with self.assertRaises(ValueError):
                    client.validate(app, self.key, None if feed else self.test_url)
                with self.assertRaises(ValueError):
                    client.embed(app, distribution, self.key, feed)
                with self.assertRaises(ValueError):
                    client.validate(app, base64.b64encode(b'b' * 32).decode(), feed)


    @unittest.skipUnless(os.environ.get('AEGIS_SPARKLE_TEST_DISTRIBUTION'),
                         '真实后台检查需指定带官方签名工具的 Sparkle 发行包')
    def test_framework_accepts_signed_feed_and_rejects_tampering(self):
        distribution = Path(os.environ['AEGIS_SPARKLE_TEST_DISTRIBUTION'])
        script_dir = Path(__file__).resolve().parent
        overlay = script_dir.parent / 'overlay'
        requested = []
        feed_bytes = b''

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                requested.append(self.path)
                self.send_response(200)
                self.send_header('Content-Type', 'application/rss+xml')
                self.end_headers()
                self.wfile.write(feed_bytes)

            def log_message(self, *args):
                pass

        with tempfile.TemporaryDirectory() as directory, ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
            root = Path(directory).resolve(strict=True)
            app = root / 'Update Test.app'
            exe = app / 'Contents/MacOS/UpdateTest'
            exe.parent.mkdir(parents=True)
            plist = app / 'Contents/Info.plist'
            plist.write_bytes(plistlib.dumps({'CFBundleIdentifier': client.APP_ID, 'CFBundlePackageType': 'APPL',
                                               'CFBundleName': 'Update Test', 'CFBundleExecutable': 'UpdateTest',
                                               'CFBundleShortVersionString': '158.0.8127.89',
                                               'AegisProductVersion': '9.2.0.378', 'LSUIElement': True}))
            # 临时测试种子仅存在于此测试进程与私有目录；不写系统钥匙串。
            key_script = """
import CryptoKit
import Foundation
let key = Curve25519.Signing.PrivateKey()
print(key.rawRepresentation.base64EncodedString())
print(key.publicKey.rawRepresentation.base64EncodedString())
"""
            keys = subprocess.check_output(['/usr/bin/swift', '-'], shell=False, timeout=180,  # nosec B603
                                           text=True, input=key_script).splitlines()
            seed = root / 'test.seed'
            seed.write_text(keys[0])
            feed_url = f'http://127.0.0.1:{server.server_port}/appcast.xml'
            client.embed(app, distribution, keys[1], feed_url)
            # 用锁定的 Sparkle 头文件和实际框架验证原生回调，并保留 Chromium 的独立版本。
            framework = app / client.FRAMEWORK
            subprocess.run(['/usr/bin/xcrun', 'clang++', '-std=c++23', '-Werror', '-fobjc-arc',  # nosec B603
                            '-I', str(overlay), '-F', str(framework.parent),
                            str(script_dir / 'testdata/macos-updater/host.mm'),
                            str(overlay / 'chrome/browser/mac/aegis_update/sparkle_updater.mm'),
                            '-framework', 'AppKit', '-framework', 'Sparkle',
                            '-Wl,-rpath,@executable_path/../Frameworks', '-o', str(exe)],
                           check=True, shell=False, timeout=180)
            self.assertEqual(exe.resolve(strict=True), exe)
            self.assertTrue(exe.is_file() and os.access(exe, os.X_OK))
            archive = root / 'appcast.xml'
            archive.write_text('<?xml version="1.0"?><rss version="2.0" '
                               'xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">'
                               '<channel><title>Aegis</title><item><title>Current</title>'
                               '<sparkle:version>9000.3.79</sparkle:version>'
                               '<sparkle:shortVersionString>9.2.1.1</sparkle:shortVersionString>'
                               '<sparkle:minimumSystemVersion>99.0</sparkle:minimumSystemVersion><enclosure '
                               'url="http://127.0.0.1/unused.zip" type="application/octet-stream" length="42"/>'
                               '</item></channel></rss>')
            signer = client.copy_verified_signer(distribution, root)
            # 运行从固定官方摘要生成的私有副本；环境变量不能选择可执行内容。
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
            subprocess.run([str(signer), '--ed-key-file', str(seed), str(archive)],  # nosec B603
                           stdout=subprocess.DEVNULL, check=True, shell=False, timeout=30)
            signed = archive.read_bytes()
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            self.addCleanup(thread.join, 5)
            self.addCleanup(server.shutdown)
            for part in [framework / 'Versions/B/Autoupdate', framework / 'Versions/B/Updater.app', framework]:
                # 固定签名程序和私有 App 内的固定组件，只生成临时签名。
                subprocess.run(['/usr/bin/codesign', '-fs', '-', '--timestamp=none', str(part)],  # nosec B603
                               check=True, shell=False, capture_output=True, timeout=60)
            for tamper in (False, True):
                with self.subTest(tamper=tamper):
                    # 专用小宿主每次取得全新检查周期，避免与真实浏览器共用偏好设置。
                    info = client.read_app(app)
                    info['CFBundleIdentifier'] = client.TEST_ID + '.smoke.' + uuid.uuid4().hex
                    plist.write_bytes(plistlib.dumps(info))
                    subprocess.run(['/usr/bin/codesign', '-fs', '-', '--timestamp=none', str(app)],  # nosec B603
                                   check=True, shell=False, capture_output=True, timeout=60)
                    feed_bytes = signed.replace(b'<title>Current</title>', b'<title>Tampered</title>') if tamper else signed
                    requested.clear()
                    # exe 是上述固定编译器在此私有目录中生成、逐次签名的实体文件。
                    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
                    result = subprocess.run([str(exe)], shell=False, capture_output=True,  # nosec B603
                                            text=True, timeout=30)
                    self.assertEqual(result.returncode, 2 if tamper else 0, (result.stdout, result.stderr))
                    self.assertIn('failed:' if tamper else 'current', result.stdout)
                    if not tamper:
                        self.assertIn('versions 9.2.0.378 9.2.1.1 9.2.0.378', result.stdout)
                    self.assertEqual(requested, ['/appcast.xml'])


if __name__ == '__main__':
    unittest.main()
