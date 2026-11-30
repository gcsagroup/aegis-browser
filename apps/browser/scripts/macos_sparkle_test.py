#!/usr/bin/env python3
"""覆盖同内核升级、旧版本迁移、渠道隔离以及 Sparkle 分发输入。"""
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import threading
import uuid
import unittest

import macos_sparkle as client


class MacUpdatesTest(unittest.TestCase):
    key = base64.b64encode(bytes(range(32))).decode()
    test_url = 'http://127.0.0.1:18342/appcast.xml'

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
                self.assertEqual(client.read_app(app)['CFBundleShortVersionString'], '158.0.8127.89')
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
            root = Path(directory)
            app = root / 'Update Test.app'
            exe = app / 'Contents/MacOS/UpdateTest'
            exe.parent.mkdir(parents=True)
            subprocess.run(['xcrun', 'clang++', '-std=c++23', '-fobjc-arc', '-I', str(overlay),
                            str(script_dir / 'testdata/macos-updater/host.mm'),
                            str(overlay / 'chrome/browser/mac/aegis_update/sparkle_updater.mm'),
                            '-framework', 'AppKit', '-o', str(exe)], check=True)
            plist = app / 'Contents/Info.plist'
            plist.write_bytes(plistlib.dumps({'CFBundleIdentifier': client.APP_ID, 'CFBundlePackageType': 'APPL',
                                               'CFBundleName': 'Update Test', 'CFBundleExecutable': 'UpdateTest',
                                               'CFBundleShortVersionString': '158.0.8127.89',
                                               'AegisProductVersion': '7.6.0.349', 'LSUIElement': True}))
            # 临时测试种子仅存在于此测试进程与私有目录；不写系统钥匙串。
            keys = subprocess.check_output(['/usr/bin/swift', '-'], text=True, input="""
import CryptoKit
import Foundation
let key = Curve25519.Signing.PrivateKey()
print(key.rawRepresentation.base64EncodedString())
print(key.publicKey.rawRepresentation.base64EncodedString())
""").splitlines()
            seed = root / 'test.seed'
            seed.write_text(keys[0])
            feed_url = f'http://127.0.0.1:{server.server_port}/appcast.xml'
            client.embed(app, distribution, keys[1], feed_url)
            archive = root / 'appcast.xml'
            archive.write_text('<?xml version="1.0"?><rss version="2.0" '
                               'xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">'
                               '<channel><title>Aegis</title><item><title>Current</title>'
                               '<sparkle:version>9000.3.49</sparkle:version><enclosure '
                               'url="http://127.0.0.1/unused.zip" type="application/octet-stream" length="42"/>'
                               '</item></channel></rss>')
            subprocess.run([str(distribution / 'bin/sign_update'), '--ed-key-file', str(seed), str(archive)],
                           stdout=subprocess.DEVNULL, check=True)
            signed = archive.read_bytes()
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            self.addCleanup(thread.join, 5)
            self.addCleanup(server.shutdown)
            framework = app / client.FRAMEWORK
            for part in [framework / 'Versions/B/Autoupdate', framework / 'Versions/B/Updater.app', framework]:
                subprocess.run(['/usr/bin/codesign', '-fs', '-', '--timestamp=none', str(part)], check=True,
                               capture_output=True)
            for tamper in (False, True):
                with self.subTest(tamper=tamper):
                    # 专用小宿主每次取得全新检查周期，避免与真实浏览器共用偏好设置。
                    info = client.read_app(app)
                    info['CFBundleIdentifier'] = client.TEST_ID + '.smoke.' + uuid.uuid4().hex
                    plist.write_bytes(plistlib.dumps(info))
                    subprocess.run(['/usr/bin/codesign', '-fs', '-', '--timestamp=none', str(app)],
                                   check=True, capture_output=True)
                    feed_bytes = signed.replace(b'<title>Current</title>', b'<title>Tampered</title>') if tamper else signed
                    requested.clear()
                    result = subprocess.run([str(exe)], capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 2 if tamper else 0, (result.stdout, result.stderr))
                    self.assertIn('failed:' if tamper else 'current', result.stdout)
                    self.assertEqual(requested, ['/appcast.xml'])


if __name__ == '__main__':
    unittest.main()
