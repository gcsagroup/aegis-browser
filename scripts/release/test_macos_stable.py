"""旧版兼容、签名输入、幂等发行和独立渠道的回归场景。"""
import base64
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest
from unittest.mock import call, patch
import zipfile


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


pkg = load('macos-stable-package')
pub = load('macos-stable-publish')
sign = load('macos-developer-id')
VERSION = '7.6.0.349'
SOURCE = 'a' * 40
TAG = 'v' + VERSION
DMG = 'GCSA-aegis-7.6.0.349-mac-arm64.dmg'


def acceptance_record():
    return {'schema': 'aegis-macos-stable-acceptance-v1', 'source': SOURCE, 'version': VERSION,
            'dmgSha256': hashlib.sha256(b'dmg').hexdigest(), 'nativeSha256': '1' * 64, 'smokeSha256': '2' * 64}


def source_header(version, serial=None):
    header = f'inline constexpr char kProductVersion[] = "{version}";\n'
    if serial is not None:
        header += f'inline constexpr unsigned kMacInstallSerial = {serial};\n'
    return source_file(header.encode())


def source_file(content):
    return {'type': 'file', 'encoding': 'base64', 'content': base64.b64encode(content).decode()}


def old_release(tag, *names):
    return {'id': 2, 'tag_name': tag, 'draft': False, 'prerelease': False,
            'assets': [{'name': name, 'size': 3, 'state': 'uploaded', 'digest': 'sha256:' + 'd' * 64,
                        'browser_download_url': f'https://github.com/{pub.REPO}/releases/download/{tag}/{name}'}
                       for name in names]}


def write_stage(path, feed, version=VERSION, bundle=None, *, source=SOURCE):
    name = f'GCSA-aegis-{version}-mac-arm64.dmg'
    (path / name).write_bytes(b'dmg')
    (path / 'appcast.xml').write_bytes(feed)
    seal = {'schema': 'aegis-sparkle-seal-v1', 'source': source, 'version': version,
            'dmgSha256': hashlib.sha256(b'dmg').hexdigest(), 'appcastSha256': hashlib.sha256(feed).hexdigest()}
    (path / 'sparkle-seal.json').write_text(json.dumps(seal))
    common = {'source': source, 'version': version, 'chromiumVersion': '158.0.8127.89',
              'code': {'launcher': 'b' * 64, 'framework': 'c' * 64}}
    if bundle is not None:
        common['bundleVersion'] = bundle
    tests = {name: {'passed': 1, 'summarySha256': 'd' * 64, 'binarySha256': 'e' * 64}
             for name in ('aegis_agent_core_unittests', 'aegis_github_update_unittests')}
    (path / 'native.json').write_text(json.dumps(dict(common, schema='aegis-macos-native-v1', tests=tests)))
    (path / 'smoke.json').write_text(json.dumps(dict(common, schema='aegis-macos-smoke-v1',
        browserReported='Aegis 158.0.8127.89', rendered=True, dmgSha256=seal['dmgSha256'])))


class Repository:
    def __init__(self, version=VERSION, serial=None):
        self.version, self.serial = version, serial
        self.source = SOURCE
        self.reads = {}
        self.ref = None
        self.release = None
        self.latest = {'id': 2, 'tag_name': 'ios/1.3.0-release.12'}
        self.branch = None
        self.feed = None
        self.bytes = {}
        self.writes = 0
        self.fail_channel_once = False

    def api(self, endpoint, method='GET', body=None, optional=False):
        if method != 'GET':
            self.writes += 1
        elif endpoint in self.reads:
            return self.reads[endpoint]
        if endpoint == 'git/ref/tags/v' + self.version:
            return self.ref
        if endpoint.startswith('contents/apps/browser/') and endpoint.endswith('?ref=' + self.source):
            return source_header(self.version, self.serial)
        if endpoint == 'git/ref/heads/macos-stable':
            return self.branch
        if endpoint == 'git/refs':
            if body['ref'].startswith('refs/tags/'):
                self.ref = {'object': {'type': 'commit', 'sha': body['sha']}}
                return self.ref
            self.branch = {'object': {'sha': body['sha']}}
            return self.branch
        if endpoint == 'releases/latest':
            return self.latest
        if endpoint.startswith('actions/workflows/'):
            return {'workflow_runs': []}
        if endpoint.startswith('releases/tags/'):
            return self.release
        if endpoint == 'releases':
            self.release = dict(body, id=5, assets=[])
            return self.release
        if endpoint.startswith('releases/assets/') and method == 'DELETE':
            self.release['assets'] = [x for x in self.release['assets'] if x['id'] != int(endpoint.split('/')[-1])]
            return None
        if endpoint == 'releases/5':
            if method == 'PATCH':
                self.release.update(body)
                if body['make_latest'] == 'true':
                    self.latest = self.release
            return self.release
        if endpoint.startswith('contents/appcast.xml?'):
            return self.feed
        if endpoint == 'contents/appcast.xml':
            if self.fail_channel_once:
                self.fail_channel_once = False
                raise ValueError('模拟写入中断')
            if self.feed:
                assert body['sha'] == self.feed['sha']
            self.feed = {'sha': 'new-blob', 'content': body['content'], 'type': 'file', 'encoding': 'base64'}
            return self.feed
        raise AssertionError(endpoint)

    def command(self, *args, **kwargs):
        if '--slurp' in args:
            return b'[[]]'
        if args[:2] == ('release', 'upload'):
            file = Path(args[3])
            data = file.read_bytes()
            asset_id = len(self.bytes) + 1
            self.bytes[asset_id] = data
            self.release['assets'].append({'id': asset_id, 'name': file.name, 'size': len(data),
                    'state': 'uploaded', 'digest': 'sha256:' + hashlib.sha256(data).hexdigest(),
                    'browser_download_url': f'https://github.com/{pub.REPO}/releases/download/v{self.version}/{file.name}'})
            return b''
        if 'application/octet-stream' in ' '.join(args):
            return self.bytes[int(args[-1].split('/')[-1])]
        raise AssertionError(args)


def accepted_bridge():
    bridge, first = pub.sparkle.BRIDGE_PRODUCT, pub.sparkle.FIRST_RESET_PRODUCT
    bridge_source, bundle = 'b' * 40, '9000.3.95'
    state = Repository(first, 396)
    filename = f'GCSA-aegis-{bridge}-mac-arm64.dmg'
    feed = pkg.appcast(bridge, bundle, filename, 3, base64.b64encode(bytes(64)).decode())
    state.feed = dict(source_file(feed), sha='bridge-blob')
    state.latest = old_release('v' + bridge, 'appcast.xml', filename)
    appcast, dmg = state.latest['assets']
    feed_sha = hashlib.sha256(feed).hexdigest()
    dmg_sha = hashlib.sha256(b'dmg').hexdigest()
    appcast.update(id=1, size=len(feed), digest='sha256:' + feed_sha)
    dmg.update(id=2, digest='sha256:' + dmg_sha)
    state.bytes[1] = feed
    meta = {'source': bridge_source, 'assets': {'appcast.xml': [len(feed), feed_sha], filename: [3, dmg_sha]},
            'acceptance': dict(acceptance_record(), source=bridge_source, version=bridge, bundleVersion=bundle)}
    state.latest['body'] = 'GCSA Aegis macOS arm64\n\n' + json.dumps(meta)
    state.reads = {
        'git/ref/tags/v' + bridge: {'object': {'type': 'commit', 'sha': bridge_source}},
        f'compare/{bridge_source}...{SOURCE}': {'status': 'ahead', 'merge_base_commit': {'sha': bridge_source}},
        f'contents/{pub.HEADER}?ref={bridge_source}': source_header(bridge, 395),
    }
    return state, feed


class StableChannelTests(unittest.TestCase):
    def test_stable_app_contains_product_notices_before_signing(self):
        public_key = base64.b64encode(bytes(32)).decode()
        version, serial = '9.2.1.1', 379
        info = {'AegisProductVersion': version, 'AegisMacInstallSerial': serial, 'CFBundleVersion': '9000.3.79',
                'CFBundleShortVersionString': pkg.sparkle.short_version(version),
                'AegisChromiumVersion': '158.0.8127.89',
                'SUPublicEDKey': public_key, 'SURequireSignedFeed': True, 'SUVerifyUpdateBeforeExtraction': True}
        team = pkg.packager.SIGNING['DEVELOPER_ID_TEAM']
        fingerprint = pkg.packager.SIGNING['DEVELOPER_ID_SHA1']
        env = {'GITHUB_SHA': SOURCE, 'AEGIS_APPLE_TEAM_ID': team,
               'AEGIS_MACOS_DEVELOPER_ID': f'Developer ID Application: GCSA ({team})',
               'AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT': fingerprint, 'AEGIS_MACOS_SIGNING_KEYCHAIN': 'fixture keychain'}
        checkout_head = SOURCE
        checkout_status = ''

        def command(*args):
            if args[:4] == ('git', '-C', pkg.ROOT, 'rev-parse'):
                return checkout_head
            if args[:4] == ('git', '-C', pkg.ROOT, 'status'):
                return checkout_status
            if args[:4] == ('ditto', '-x', '-k', archive):
                app_contents = args[4] / 'Aegis Browser.app/Contents'
                app_contents.mkdir(parents=True)
                (app_contents / 'Info.plist').write_bytes(plistlib.dumps(info))
            if Path(args[0]).name == 'hdiutil':
                Path(args[-1]).write_bytes(b'dmg')
            return ''

        def sign_plan(app, *_):
            resources = app / 'Contents/Resources'
            for staged, original in (
                ('AegisThirdPartyNotices.txt', 'apps/browser/MACOS_THIRD_PARTY_NOTICES.txt'),
                ('AegisLibtorrentRouteSource.txt', 'apps/browser/overlay/third_party/aegis_libtorrent/UPSTREAM_ROUTE_H.txt'),
            ):
                self.assertEqual((resources / staged).read_bytes(), (pkg.ROOT / original).read_bytes())
            return []

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            archive = root / 'unsigned.zip'
            with (patch.dict(os.environ, env), patch.object(pkg, 'check_inputs', return_value=archive),
                  patch.object(pkg, 'run', side_effect=command) as run, patch.object(pkg.sparkle, 'embed'),
                  patch.object(pkg, 'notarize'), patch.object(pkg.packager, 'sign_plan', side_effect=sign_plan) as sign):
                dmg, bundle = pkg.stage_package(root, root / 'output', root, public_key, version, serial)
                self.assertEqual(dmg.read_bytes(), b'dmg')
                self.assertEqual(bundle, '9000.3.79')
                sign.assert_called_once()
                self.assertEqual(sign.call_args.args[-1], fingerprint)
                run.assert_any_call('codesign', '--force', '--timestamp', '--sign', fingerprint,
                                    '--keychain', env['AEGIS_MACOS_SIGNING_KEYCHAIN'], dmg)
                checks = [call.args for call in run.call_args_list if '--test-requirement' in call.args]
                self.assertEqual([args[-1].suffix for args in checks], ['.app', '.dmg'])
                for args in checks:
                    self.assertIn(f'certificate leaf = H"{fingerprint}"', args[args.index('--test-requirement') + 1])
                for key, value in (('AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT', ''),
                                   ('AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT', 'B' * 40),
                                   ('AEGIS_APPLE_TEAM_ID', 'A' * 10)):
                    with self.subTest(key=key, value=value), patch.dict(os.environ, {key: value}), self.assertRaises(ValueError):
                        pkg.stage_package(root, root / 'untrusted', root, public_key, VERSION)
                    self.assertFalse((root / 'untrusted').exists())
                for label, checkout_head, checkout_status in (
                    ('wrong-source', 'b' * 40, ''),
                    ('dirty-source', SOURCE, ' M apps/browser/MACOS_THIRD_PARTY_NOTICES.txt'),
                ):
                    with self.subTest(checkout=label), self.assertRaisesRegex(ValueError, '与输入来源一致'):
                        pkg.stage_package(root, root / label, root, public_key, version, serial)
                    self.assertFalse((root / label).exists())
                checkout_head, checkout_status = SOURCE, ''
                for key, value in (('AegisProductVersion', '9.2.1.2'), ('AegisMacInstallSerial', 378),
                                   ('CFBundleVersion', '9000.0.1')):
                    with self.subTest(key=key), patch.dict(info, {key: value}), self.assertRaisesRegex(ValueError, '源码不符'):
                        pkg.stage_package(root, root / key, root, public_key, version, serial)
                sign.assert_called_once()

    def test_ad_hoc_stamps_marketing_version_before_signing(self):
        info = {'AegisProductVersion': VERSION, 'CFBundleShortVersionString': '158.0.8127.89',
                'CFBundleVersion': '8127.89'}
        env = {'GITHUB_SHA': SOURCE, 'AEGIS_MACOS_DEVELOPER_ID': '',
               'AEGIS_MACOS_DEVELOPER_ID_P12_BASE64': '', 'AEGIS_MACOS_SIGNING_KEYCHAIN': ''}

        def command(*args):
            if args[:4] == ('git', '-C', pkg.ROOT, 'rev-parse'):
                return SOURCE
            if args[:4] == ('git', '-C', pkg.ROOT, 'status'):
                return ''
            if args[:4] == ('ditto', '-x', '-k', archive):
                app_contents = args[4] / 'Aegis Browser.app/Contents'
                app_contents.mkdir(parents=True)
                (app_contents / 'Info.plist').write_bytes(plistlib.dumps(info))
            if Path(args[0]).name == 'hdiutil':
                Path(args[-1]).write_bytes(b'ad-hoc')
            return ''

        def sign_plan(app, identity, *_):
            self.assertEqual(identity, '-')
            stamped = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
            self.assertEqual(stamped['CFBundleShortVersionString'], '0.8.0')
            self.assertEqual(stamped['CFBundleVersion'], pkg.sparkle.bundle_version(VERSION))
            self.assertEqual(stamped['AegisChromiumVersion'], '158.0.8127.89')
            self.assertNotIn('SUPublicEDKey', stamped)
            return []

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            archive = root / 'unsigned.zip'
            with (patch.dict(os.environ, env), patch.object(pkg, 'check_inputs', return_value=archive),
                  patch.object(pkg, 'run', side_effect=command),
                  patch.object(pkg.packager, 'sign_plan', side_effect=sign_plan)):
                dmg = pkg.stage_ad_hoc(root, root / 'output', VERSION)
            self.assertEqual(dmg.read_bytes(), b'ad-hoc')
            receipt = json.loads((root / 'output/ad-hoc.json').read_text())
            self.assertEqual(receipt['identity'], '-')
            self.assertFalse(receipt['developerId'])

    @patch.object(pub, 'accepted_metadata', side_effect=lambda *_: acceptance_record())
    def test_publish_then_resume_interrupted_channel_without_resigning(self, accepted):
        state = Repository()
        signature = base64.b64encode(bytes(range(64))).decode()
        feed = pkg.appcast(VERSION, '9000.3.49', DMG, 3, signature)
        with tempfile.TemporaryDirectory() as temporary, patch.object(pub, 'api', state.api), patch.object(pub, 'command', state.command):
            path = Path(temporary)
            write_stage(path, feed)
            pub.upload_files(VERSION, SOURCE, path)
            self.assertEqual(state.latest['tag_name'], TAG)
            self.assertFalse(state.latest['draft'])
            accepted.assert_called_once_with(path, VERSION, SOURCE, None)
            self.assertEqual(json.loads(state.latest['body'].split('\n\n')[1])['acceptance'], acceptance_record())
            state.fail_channel_once = True
            with self.assertRaisesRegex(ValueError, '模拟写入中断'):
                pub.sync_published(VERSION, SOURCE)
            pub.sync_published(VERSION, SOURCE)
            self.assertEqual(pub.read_channel()[1], feed)
            count = state.writes
            pub.upload_files(VERSION, SOURCE, path)
            pub.sync_published(VERSION, SOURCE)
            self.assertEqual(state.writes, count)
            (path / DMG).write_bytes(b'bad')
            with self.assertRaisesRegex(ValueError, '已验签'):
                pub.upload_files(VERSION, SOURCE, path)
            with self.assertRaisesRegex(ValueError, '其他源码'):
                pub.sync_published(VERSION, 'b' * 40)
            broken = copy.deepcopy(state.latest)
            broken['assets'][0]['size'] += 1
            with self.assertRaisesRegex(ValueError, '回读'):
                pub.inventory(broken, json.loads(broken['body'].split('\n\n')[1])['assets'], True)

    @patch.object(pub, 'accepted_metadata', side_effect=lambda *_: acceptance_record())
    def test_partial_draft_recovers_only_an_empty_interrupted_upload(self, accepted):
        state = Repository()
        feed = pkg.appcast(VERSION, '9000.3.49', DMG, 3, base64.b64encode(bytes(64)).decode())

        def interrupt(*args, **kwargs):
            if args[:2] == ('release', 'upload'):
                state.release['assets'].append({'id': 50, 'name': Path(args[3]).name, 'state': 'starter',
                                                'size': 0, 'digest': None})
                raise ValueError('上传中断')
            return state.command(*args, **kwargs)

        with tempfile.TemporaryDirectory() as temporary, patch.object(pub, 'api', state.api):
            path = Path(temporary)
            write_stage(path, feed)
            with patch.object(pub, 'command', interrupt), self.assertRaisesRegex(ValueError, '上传中断'):
                pub.upload_files(VERSION, SOURCE, path)
            with patch.object(pub, 'command', state.command):
                state.release['assets'][0]['size'] = 1
                with self.assertRaisesRegex(ValueError, '恢复条件'):
                    pub.upload_files(VERSION, SOURCE, path)
                state.release['assets'][0]['size'] = 0
                pub.upload_files(VERSION, SOURCE, path)
                self.assertEqual(state.latest['tag_name'], TAG)

    def test_failed_acceptance_writes_nothing_and_unqualified_release_cannot_restore_latest(self):
        state = Repository()
        feed = pkg.appcast(VERSION, '9000.3.49', DMG, 3, base64.b64encode(bytes(64)).decode())
        with tempfile.TemporaryDirectory() as temporary, patch.object(pub, 'api', state.api), patch.object(pub, 'command', state.command):
            path = Path(temporary)
            write_stage(path, feed)
            with patch.object(pub, 'accepted_metadata', side_effect=ValueError('缺少 smoke.json')):
                with self.assertRaisesRegex(ValueError, 'smoke'):
                    pub.upload_files(VERSION, SOURCE, path)
            self.assertEqual(state.writes, 0)
            with patch.object(pub, 'accepted_metadata', return_value=acceptance_record()):
                pub.upload_files(VERSION, SOURCE, path)
            baseline = json.loads(state.release['body'].split('\n\n', 1)[1])
            state.latest = {'id': 99, 'tag_name': 'ios/other'}
            for wrong in (None, {'dmgSha256': 'f' * 64}, {'schema': 'legacy'},
                          {'source': 'c' * 40}, {'version': '7.6.0.351'}, {'smokeSha256': ''}, {'nativeSha256': ''}):
                with self.subTest(wrong=wrong):
                    meta = copy.deepcopy(baseline)
                    if wrong is None:
                        del meta['acceptance']
                    else:
                        meta['acceptance'].update(wrong)
                    state.release['body'] = 'GCSA Aegis macOS arm64\n\n' + json.dumps(meta)
                    before = state.writes
                    with self.assertRaisesRegex(ValueError, '正式验收资料'):
                        pub.plan_release(VERSION, SOURCE)
                    with self.assertRaisesRegex(ValueError, '正式验收资料'):
                        pub.sync_published(VERSION, SOURCE)
                    self.assertEqual(state.writes, before)
                    self.assertEqual(state.latest['id'], 99)

    def test_stage_plans_build_or_reuses_an_untagged_validated_archive_without_publishing(self):
        state = Repository()
        run = {'id': 19, 'head_sha': SOURCE, 'head_branch': 'main', 'path': '.github/workflows/macos-stable.yml',
               'event': 'workflow_dispatch', 'head_repository': {'full_name': pub.REPO}}
        archive = {'id': 85, 'name': 'macos-validated-stable-19-1', 'digest': 'sha256:' + 'a' * 64,
                   'expired': False, 'created_at': '2026-11-30T01:08:00Z'}
        archives = [archive]
        runs = []
        def read(endpoint, method='GET', body=None, optional=False):
            self.assertEqual(method, 'GET')
            if endpoint.startswith('actions/workflows/'):
                return {'workflow_runs': runs}
            if endpoint.startswith('actions/runs/19/artifacts'):
                return {'artifacts': archives}
            if endpoint.startswith(('actions/runs/19/attempts/', 'actions/runs/19/jobs?')):
                return {'jobs': [{'name': 'acceptance', 'head_sha': SOURCE, 'conclusion': 'success',
                                  'labels': ['macos-15'], 'started_at': '2026-11-30T01:00:00Z',
                                  'completed_at': '2026-11-30T01:10:00Z'}]}
            return state.api(endpoint, method, body, optional)
        with patch.object(pub, 'api', read), patch.object(pub, 'command', state.command), \
             patch.object(pub, 'main_release_history', return_value=[SOURCE]):
            self.assertEqual(pub.plan_release(VERSION, SOURCE, stage_only=True), {'mode': 'build', 'source': SOURCE})
            runs.append(run)
            for stage_only in (True, False):
                self.assertEqual(pub.plan_release(VERSION, SOURCE, stage_only=stage_only),
                                 {'mode': 'reuse', 'source': SOURCE, 'signed_run': 19, 'signed_artifact': 85})
            archive['expired'] = True
            with self.assertRaisesRegex(ValueError, '缺少可核实'):
                pub.plan_release(VERSION, SOURCE, stage_only=True)
            archives.clear()
            run['status'] = 'completed'
            with self.assertRaisesRegex(ValueError, '缺少可核实'):
                pub.plan_release(VERSION, SOURCE, stage_only=True)
        self.assertEqual(state.writes, 0)

    def test_protected_history_limits_reuse_and_stage_requires_current_source(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            header = root / pub.HEADER
            header.parent.mkdir(parents=True)

            def git(*args):
                return subprocess.check_output(['git', '-C', temporary, *args], text=True).strip()

            def commit(version, serial, message):
                header.write_bytes(base64.b64decode(source_header(version, serial)['content']))
                (root / 'notes.txt').write_text(message + '\n')
                git('add', pub.HEADER, 'notes.txt')
                git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', message)
                return git('rev-parse', 'HEAD')

            git('init', '-q')
            commit('8.0.0.362', None, 'Previous product train')
            previous = commit('9.2.0.378', None, 'Previous build')
            explicit = commit('9.2.0.378', 378, 'Record the legacy serial explicitly')
            previous_tail = commit('9.2.0.378', 378, 'Advance main on the previous version')
            version = '9.2.1.1'
            accepted = commit(version, 379, 'New product train')
            head = commit(version, 379, 'Advance main without a version change')
            archives = {previous_tail: (18, 84), accepted: (19, 85), head: (20, 86)}

            def read(endpoint, method='GET', body=None, optional=False):
                self.assertEqual(method, 'GET')
                if endpoint.startswith('contents/apps/browser/'):
                    return source_file(git('show', endpoint.split('ref=')[1] + ':' + pub.HEADER).encode())
                return None

            with patch.object(pub, 'BROWSER', root / 'apps/browser'), patch.object(pub, 'api', read), \
                 patch.object(pub, 'LEGACY_STABLE_MAIN', previous), \
                 patch.object(pub, 'tagged_release', return_value=None), \
                 patch.object(pub, 'reusable_artifact', side_effect=lambda source, required: archives.get(source)) as reuse:
                self.assertEqual(pub.main_release_history(previous_tail, '9.2.0.378', 378),
                                 [previous, explicit, previous_tail])
                self.assertEqual(pub.main_release_history(head, version, 379), [accepted, head])
                self.assertEqual(pub.plan_release(version, head, stage_only=True),
                                 {'mode': 'reuse', 'source': head, 'signed_run': 20, 'signed_artifact': 86})
                reuse.assert_called_once_with(head, required=False)

                del archives[head]
                reuse.reset_mock()
                with self.assertRaisesRegex(ValueError, '联合首发要求当前 main.*新的产品版本'):
                    pub.plan_release(version, head, stage_only=True)
                self.assertEqual(reuse.call_args_list, [call(head, required=False), call(accepted, required=False)])
                self.assertEqual(pub.plan_release(version, head),
                                 {'mode': 'reuse', 'source': accepted, 'signed_run': 19, 'signed_artifact': 85})

                del archives[accepted]
                for stage_only in (True, False):
                    with self.subTest(stage_only=stage_only):
                        self.assertEqual(pub.plan_release(version, head, stage_only=stage_only),
                                         {'mode': 'build', 'source': head})
                self.assertEqual(pub.original_source(version, head, accepted), accepted)
                with self.assertRaisesRegex(ValueError, '不在本版本'):
                    pub.original_source(version, head, previous_tail)
                with patch.object(pub, 'reusable_artifact', side_effect=ValueError('请重跑原工作流的失败作业')), \
                     self.assertRaisesRegex(ValueError, '重跑'):
                    pub.plan_release(version, head)

                for new, serial, error in [('9.3.0.1', None, '回退或重用'),
                                           ('9.3.0.1', 378, '回退或重用'),
                                           ('9.3.0.2', 379, '首个构建号'),
                                           ('9.3.0.379', None, '首个构建号')]:
                    git('reset', '--hard', previous_tail)
                    rejected = commit(new, serial, 'Stale version allocation')
                    for stage_only in (True, False):
                        with self.subTest(new=new, serial=serial, stage_only=stage_only), \
                             self.assertRaisesRegex(ValueError, error):
                            pub.plan_release(new, rejected, stage_only=stage_only)

    def test_retry_finds_only_the_hosted_acceptance_job_and_its_validated_archive(self):
        head = 'b' * 40
        signed_job = {'name': 'acceptance', 'head_sha': SOURCE, 'conclusion': 'success', 'labels': ['macos-15'],
                      'started_at': '2026-11-30T01:00:00Z', 'completed_at': '2026-11-30T01:10:00Z'}
        artifact = {'id': 85, 'name': 'macos-validated-stable-19-1', 'digest': 'sha256:' + SOURCE + '0' * 24,
                    'expired': False, 'created_at': '2026-11-30T01:08:00Z'}
        run = {'id': 19, 'head_sha': SOURCE, 'head_branch': 'main', 'path': '.github/workflows/macos-stable.yml',
               'event': 'push', 'head_repository': {'full_name': pub.REPO}}

        def api(endpoint, *args, **kwargs):
            if endpoint.startswith('git/ref/tags/'):
                return {'object': {'type': 'commit', 'sha': SOURCE}}
            if endpoint.startswith('compare/'):
                return {'status': 'ahead', 'merge_base_commit': {'sha': SOURCE}}
            if endpoint.startswith('contents/apps/browser/'):
                self.assertTrue(endpoint.endswith('?ref=' + SOURCE))
                return source_header(VERSION)
            if endpoint.startswith(('contents/appcast.xml?', 'releases/latest')):
                return None
            if endpoint.startswith('actions/workflows/'):
                return {'workflow_runs': [run]}
            if endpoint.startswith('actions/runs/19/artifacts'):
                return {'artifacts': [artifact]}
            return {'jobs': [signed_job]}

        with patch.object(pub, 'api', api), patch.object(pub, 'tagged_release', return_value=None):
            for stage_only in (True, False):
                planned = pub.plan_release(VERSION, head, stage_only=stage_only)
                self.assertEqual(planned, {'mode': 'reuse', 'source': SOURCE, 'signed_run': 19, 'signed_artifact': 85})
            artifact['created_at'] = '2026-11-30T00:50:00Z'
            with self.assertRaisesRegex(ValueError, '缺少可核实'):
                pub.plan_release(VERSION, head)
            artifact['created_at'] = '2026-11-30T01:08:00Z'
            signed_job['name'] = 'package'
            with self.assertRaisesRegex(ValueError, '缺少可核实'):
                pub.plan_release(VERSION, head)
            signed_job['name'] = 'acceptance'
            artifact['name'] = 'macos-stable-19-1'
            with self.assertRaisesRegex(ValueError, '缺少可核实'):
                pub.plan_release(VERSION, head)
            artifact['name'] = 'macos-validated-stable-19-1'
            signed_job['labels'] = ['self-hosted']
            with self.assertRaisesRegex(ValueError, '缺少可核实'):
                pub.plan_release(VERSION, head)
            run['head_repository']['full_name'] = 'other/repo'
            signed_job['labels'] = ['macos-15']
            with self.assertRaisesRegex(ValueError, '缺少可核实'):
                pub.plan_release(VERSION, head)

    def test_anonymous_readback_waits_for_cached_feed(self):
        feed = pkg.appcast(VERSION, '9000.3.49', DMG, 3, base64.b64encode(bytes(64)).decode())
        files = {DMG: [3, 'a' * 64], 'appcast.xml': [len(feed), hashlib.sha256(feed).hexdigest()]}
        assets = [{'name': name, 'size': size, 'state': 'uploaded', 'digest': 'sha256:' + digest,
                   'browser_download_url': f'https://github.com/{pub.REPO}/releases/download/{TAG}/{name}'}
                  for name, (size, digest) in files.items()]
        latest = {'tag_name': TAG, 'draft': False, 'prerelease': False, 'assets': assets}
        snapshot = json.dumps(latest).encode()
        responses = iter([b'old', snapshot, feed, snapshot])
        waits = []
        pub.verify_public_channel(feed, files, lambda url, timeout: io.BytesIO(next(responses)), waits.append)
        self.assertEqual(waits, [25])
        for change in ({'browser_download_url': None}, {'browser_download_url': 'https://example.invalid/wrong.dmg'},
                       {'digest': 'sha256:' + 'b' * 64}):
            with self.subTest(change=change):
                wrong = copy.deepcopy(latest)
                wrong['assets'][0].update(change)
                if wrong['assets'][0]['browser_download_url'] is None:
                    del wrong['assets'][0]['browser_download_url']
                responses = iter([feed, json.dumps(wrong).encode()] * 16)
                with self.assertRaisesRegex(ValueError, '公开更新源'):
                    pub.verify_public_channel(feed, files, lambda url, timeout: io.BytesIO(next(responses)),
                                              lambda _: None)

    def test_multiplatform_channel_preserves_latest_and_checks_anonymous_release_page(self):
        feed = pkg.appcast(VERSION, '9000.3.49', DMG, 3, base64.b64encode(bytes(64)).decode())
        payloads = {DMG: b'dmg', 'windows.exe': b'win', 'android.apk': b'apk', 'appcast.xml': feed}
        files = {name: (len(data), hashlib.sha256(data).hexdigest()) for name, data in payloads.items()}
        base = f'https://github.com/{pub.REPO}/releases'
        state = Repository()
        release = {'id': 19, 'tag_name': TAG, 'draft': False, 'prerelease': False, 'assets': []}
        for aid, (name, (size, digest)) in enumerate(files.items(), 1):
            state.bytes[aid] = payloads[name]
            release['assets'].append({'id': aid, 'name': name, 'state': 'uploaded', 'size': size,
                'digest': 'sha256:' + digest, 'browser_download_url': f'{base}/download/{TAG}/{name}'})
        with patch.object(pub, 'api', state.api), patch.object(pub, 'command', state.command):
            with self.assertRaisesRegex(ValueError, 'latest'):
                pub.sync_release_channel(release, files, VERSION, SOURCE)
            self.assertEqual(state.writes, 0)
            state.latest = release
            pub.sync_release_channel(release, files, VERSION, SOURCE)
            self.assertEqual(pub.read_channel()[1], feed)
            writes = state.writes
            pub.sync_release_channel(release, files, VERSION, SOURCE)
            self.assertEqual(state.writes, writes)
        urls = []
        def fetch(url, timeout):
            urls.append(url)
            response = io.BytesIO(feed if url.endswith('.xml') else json.dumps(release).encode())
            response.status = 200
            response.geturl = lambda: url
            return response
        pub.verify_public_channel(feed, files, fetch, lambda _: None, release_id=19)
        self.assertEqual(urls[-1], f'{base}/tag/{TAG}')
        with self.assertRaisesRegex(ValueError, '公开更新源'):
            pub.verify_public_channel(feed, files, fetch, lambda _: None, release_id=20)

    def test_rejects_product_and_independent_sparkle_downgrades(self):
        chain = [('9.2.0.378', '9000.3.78'), ('9.2.1.1', '9000.3.79'),
                 ('9.2.1.2', '9000.3.80'), ('9.3.0.1', '9000.3.81')]
        for i, (old, new) in enumerate(zip(chain, chain[1:])):
            pub.ensure_forward(*new, *old)
            pub.ensure_forward(*new, *new)
            with self.assertRaisesRegex(ValueError, '回退'):
                pub.ensure_forward(old[0], '9000.3.99', *new)
            with self.assertRaisesRegex(ValueError, '回退或重用'):
                pub.ensure_forward(new[0], old[1], *old)
            with self.assertRaisesRegex(ValueError, '同一产品'):
                pub.ensure_forward(new[0], chain[i][1], *new)

    def test_mac_product_cutover_requires_the_bridge_and_monotonic_install_serial(self):
        before = ('10.1.0.394', '9000.3.94')
        bridge = ('10.1.0.395', '9000.3.95')
        first = ('0.8.0.1', '9000.3.96')
        next_patch = ('0.8.1.1', '9000.3.97')
        for old_client in ('7.5.0.348', before[0]):
            self.assertGreater(pub.sparkle.product_parts(bridge[0]), pub.sparkle.product_parts(old_client))
        for product, serial in ((bridge[0], 394), (first[0], 395), (first[0], 397)):
            with self.subTest(product=product, serial=serial), self.assertRaisesRegex(ValueError, '安装序号'):
                pub.sparkle.bundle_version(product, serial)
        pub.ensure_forward(*bridge, *before)
        pub.ensure_forward(*first, *bridge)
        pub.ensure_forward(*next_patch, *first)
        for attempted, current in (
                (first, before), (next_patch, bridge),
                (('0.8.0.1', bridge[1]), bridge), (('10.1.0.395', '9000.3.99'), first)):
            with self.subTest(attempted=attempted, current=current), self.assertRaises(ValueError):
                pub.ensure_forward(*attempted, *current)
        with patch.object(pub, 'read_channel', return_value=(None, None)), patch.object(pub, 'api', return_value=None):
            with self.assertRaisesRegex(ValueError, '桥接包'):
                pub.guard_versions(*first)
        pub.sparkle.require_stable_product('0.8.0.9999999')
        with self.assertRaisesRegex(ValueError, '七位'):
            pub.sparkle.require_stable_product('0.8.0.10000000')

    def test_first_reset_requires_uploaded_bridge_dmg_matching_both_appcasts(self):
        bridge, first = pub.sparkle.BRIDGE_PRODUCT, pub.sparkle.FIRST_RESET_PRODUCT
        signature = base64.b64encode(bytes(64)).decode()
        state, feed = accepted_bridge()
        appcast, dmg = state.latest['assets']
        filename = dmg['name']

        with (patch.object(pub, 'api', state.api),
              patch.object(pub, 'command', side_effect=state.command) as command,
              patch.object(pub, 'main_release_history', return_value=[SOURCE])):
            for label, assets in (
                    ('missing DMG', [appcast]),
                    ('missing appcast', [dmg]),
                    ('ambiguous DMG', [appcast, dmg, dmg]),
                    ('ambiguous appcast', [appcast, appcast, dmg]),
                    ('oversized appcast', [dict(appcast, size=65536), dmg]),
                    ('Intel DMG', [appcast, dict(dmg, name=filename.replace('arm64', 'x64'))]),
                    ('wrong version', [appcast, dict(dmg, name=filename.replace(bridge, first))]),
                    ('unfinished upload', [appcast, dict(dmg, state='starter')]),
                    ('missing size', [appcast, {key: value for key, value in dmg.items() if key != 'size'}]),
                    ('zero size', [appcast, dict(dmg, size=0)]),
                    ('noninteger size', [appcast, dict(dmg, size=3.0)]),
                    ('wrong size', [appcast, dict(dmg, size=4)]),
                    ('wrong URL', [appcast, dict(dmg, browser_download_url=appcast['browser_download_url'])]),
                    ('missing digest', [appcast, {key: value for key, value in dmg.items() if key != 'digest'}]),
                    ('null digest', [appcast, dict(dmg, digest=None)]),
                    ('malformed digest', [appcast, dict(dmg, digest='sha256:bad')]),
                    ('uppercase digest', [appcast, dict(dmg, digest='sha256:' + 'D' * 64)]),
                    ('non-string digest', [appcast, dict(dmg, digest=123)]),
            ):
                with self.subTest(label=label), self.assertRaisesRegex(ValueError, 'Mac|清单'):
                    state.latest['assets'] = assets
                    pub.plan_release(first, SOURCE, stage_only=True)
            state.latest['assets'] = [appcast, dmg]
            other_signature = base64.b64encode(b's' * 64).decode()
            other_feed = pkg.appcast(bridge, '9000.3.95', filename, 3, other_signature)
            for label, channel in (
                    ('different enclosure size', pkg.appcast(bridge, '9000.3.95', filename, 4, signature)),
                    ('different bundle', pkg.appcast(bridge, '9000.3.94', filename, 3, signature)),
                    ('different signature', other_feed),
                    ('different bytes', feed + b'\n'),
            ):
                with self.subTest(label=label), self.assertRaisesRegex(ValueError, '清单'):
                    state.feed = dict(source_file(channel), sha='bridge-blob')
                    pub.plan_release(first, SOURCE, stage_only=True)
            state.feed = dict(source_file(feed), sha='bridge-blob')
            replacement_digest = 'sha256:' + hashlib.sha256(b'bad').hexdigest()
            with (patch.dict(dmg, digest=replacement_digest),
                  self.assertRaisesRegex(ValueError, 'ARM64.*SHA-256.*验收记录')):
                pub.plan_release(first, SOURCE, stage_only=True)
            self.assertEqual(len(other_feed), len(feed))
            with (patch.dict(state.bytes, {appcast['id']: other_feed}),
                  patch.dict(state.feed, source_file(other_feed)),
                  patch.dict(appcast, digest='sha256:' + hashlib.sha256(other_feed).hexdigest()),
                  self.assertRaisesRegex(ValueError, '清单.*SHA-256.*正式发行记录')):
                pub.plan_release(first, SOURCE, stage_only=True)
            for stage_only in (False, True):
                command.reset_mock()
                self.assertEqual(pub.plan_release(first, SOURCE, stage_only=stage_only), {'mode': 'build', 'source': SOURCE})
                downloads = [request for request in command.call_args_list if 'Accept: application/octet-stream' in request.args]
                self.assertEqual(downloads, [call('api', '-H', 'Accept: application/octet-stream',
                                                 f'repos/{pub.REPO}/releases/assets/{appcast["id"]}')])
        self.assertEqual(state.writes, 0)

    def test_first_reset_requires_the_mac_receipt_and_exact_main_tag_source(self):
        bridge, first = pub.sparkle.BRIDGE_PRODUCT, pub.sparkle.FIRST_RESET_PRODUCT
        state, _ = accepted_bridge()
        prefix, meta = state.latest['body'].split('\n\n', 1)
        meta = json.loads(meta)
        bridge_source = meta['source']
        ref = 'git/ref/tags/v' + bridge
        compare = f'compare/{bridge_source}...{SOURCE}'
        header = f'contents/{pub.HEADER}?ref={bridge_source}'
        with patch.object(pub, 'api', state.api), patch.object(pub, 'command', state.command):
            with self.assertRaisesRegex(ValueError, r'macos-stable\.yml'):
                pub.guard_versions(first, '9000.3.96')
            for endpoint, bad, error in (
                    (ref, None, '缺少正式源码标签'),
                    (compare, {'status': 'diverged', 'merge_base_commit': {'sha': SOURCE}}, '不在当前主线'),
                    (header, source_header(bridge), '安装序号与源码不符'),
                    (header, source_header(bridge, 394), '安装序号与源码不符'),
            ):
                with self.subTest(endpoint=endpoint), patch.dict(state.reads, {endpoint: bad}):
                    with self.assertRaisesRegex(ValueError, error):
                        pub.plan_release(first, SOURCE)
            bad_bundle = dict(meta['acceptance'], bundleVersion='9000.3.94')
            with patch.dict(state.latest, body='联合发行说明'), self.assertRaisesRegex(ValueError, '缺少正式发行记录'):
                pub.plan_release(first, SOURCE)
            for changes, error in (
                    ({'source': SOURCE}, '已发布版本来源不一致'),
                    ({'acceptance': None}, '正式验收资料缺失'),
                    ({'acceptance': bad_bundle}, '正式验收资料的 Mac 安装版本与源码不符'),
            ):
                body = prefix + '\n\n' + json.dumps(dict(meta, **changes))
                with self.subTest(error=error), patch.dict(state.latest, body=body):
                    with self.assertRaisesRegex(ValueError, error):
                        pub.plan_release(first, SOURCE)
        self.assertEqual(state.writes, 0)

    def test_first_reset_waits_for_bridge_channel_recovery_and_can_resume(self):
        bridge, first = pub.sparkle.BRIDGE_PRODUCT, pub.sparkle.FIRST_RESET_PRODUCT
        bridge_source = 'b' * 40
        signature = base64.b64encode(bytes(64)).decode()
        state = Repository()
        with tempfile.TemporaryDirectory() as temporary, patch.object(pub, 'api', state.api), \
             patch.object(pub, 'command', state.command):
            path = Path(temporary)
            for version, serial, source in ((bridge, 395, bridge_source), (first, 396, SOURCE)):
                with self.subTest(version=version):
                    state.version, state.serial, state.source = version, serial, source
                    state.ref = state.release = None
                    bundle = pub.sparkle.bundle_version(version, serial)
                    filename = f'GCSA-aegis-{version}-mac-arm64.dmg'
                    feed = pkg.appcast(version, bundle, filename, 3, signature)
                    write_stage(path, feed, version, bundle, source=source)
                    previous_feed = pub.read_channel()[1]
                    pub.upload_files(version, source, path, serial, head=source)
                    self.assertEqual(state.latest['tag_name'], 'v' + version)
                    if version == first:
                        state.reads.clear()
                    state.fail_channel_once = True
                    with self.assertRaisesRegex(ValueError, '模拟写入中断'):
                        pub.sync_published(version, source, serial, head=source)
                    self.assertEqual(pub.read_channel()[1], previous_feed)
                    if version == bridge:
                        with self.assertRaisesRegex(ValueError, '桥接包'):
                            pub.guard_versions(first, '9000.3.96', head=SOURCE)
                        state.reads = {
                            'git/ref/tags/v' + bridge: state.ref,
                            f'compare/{source}...{SOURCE}': {'status': 'ahead', 'merge_base_commit': {'sha': source}},
                            f'contents/{pub.HEADER}?ref={source}': source_header(bridge, serial),
                        }
                    else:
                        self.assertEqual(pub.plan_release(first, SOURCE), {'mode': 'recover', 'source': SOURCE})
                    self.assertEqual(pub.sync_published(version, source, serial, head=source)[0], feed)
                    self.assertEqual(pub.read_channel()[1], feed)
                    writes = state.writes
                    pub.sync_published(version, source, serial, head=source)
                    self.assertEqual(state.writes, writes)

    def test_latest_without_feed_requires_tag_asset_and_proven_install_version(self):
        version, bundle = '9.2.1.1', '9000.3.79'
        old, tag, old_source = '9.2.0.378', 'v9.2.0.378', 'b' * 40
        state = Repository(version, 379)
        latest = old_release(tag, f'GCSA-aegis-{old}-mac-arm64.dmg')
        header = f'contents/{pub.HEADER}?ref={old_source}'
        responses = {'releases/latest': latest, 'git/ref/tags/' + tag: {'object': {'type': 'tag', 'sha': 'c' * 40}},
                     'git/tags/' + 'c' * 40: {'tag': tag, 'sha': 'c' * 40, 'object': {'type': 'commit', 'sha': old_source}},
                     header: source_header(old)}

        def read(endpoint, method='GET', body=None, optional=False):
            if method == 'GET' and endpoint in responses:
                return responses[endpoint]
            return state.api(endpoint, method, body, optional)

        with patch.object(pub, 'api', read), patch.object(pub.subprocess, 'run') as git:
            git.return_value = subprocess.CompletedProcess([], 0, old_source + '\n')
            pub.guard_versions(version, bundle)
            self.assertEqual(git.call_args.args[0][-3:], ['rev-list', '--first-parent', pub.LEGACY_STABLE_MAIN])
            for lower in ('9000.3.77', '9000.3.78'):
                with self.subTest(lower=lower), self.assertRaisesRegex(ValueError, '回退或重用'):
                    pub.guard_versions(version, lower)
            git.reset_mock()
            responses[header] = source_header(old, 379)
            with self.assertRaisesRegex(ValueError, '回退或重用'):
                pub.guard_versions(version, bundle)
            responses[header] = source_header(old, 378)
            pub.guard_versions(version, bundle)
            for endpoint, invalid, error in [
                ('git/ref/tags/' + tag, None, '缺少精确源码标签'),
                (header, source_header('9.2.0.377'), '产品版本不匹配'),
                ('releases/latest', {**latest, 'assets': [{**latest['assets'][0], 'digest': None}]}, '大小或摘要'),
            ]:
                with self.subTest(endpoint=endpoint), patch.dict(responses, {endpoint: invalid}):
                    with self.assertRaisesRegex(ValueError, error):
                        pub.guard_versions(version, bundle)
            git.assert_not_called()
            responses[header] = source_header(old)
            git.return_value = subprocess.CompletedProcess([], 0, 'd' * 40 + '\n')
            with self.assertRaisesRegex(ValueError, '不在已核实的 stable 主线范围'):
                pub.guard_versions(version, bundle)
            git.return_value = subprocess.CompletedProcess([], 128, '')
            with self.assertRaisesRegex(ValueError, '无法读取旧 stable 主线历史'):
                pub.guard_versions(version, bundle)
        self.assertEqual(state.writes, 0)

    def test_windows_only_and_android_only_latest_keep_the_shared_product_floor(self):
        state = Repository()
        with patch.object(pub, 'api', side_effect=state.api) as read:
            for name in ('GCSA-aegis-9.2.0.381-win-x64.exe',
                         'GCSA-aegis-9.2.0.381-chromium-158.0.8127.89-android-arm64.apk'):
                with self.subTest(name=name):
                    state.latest = old_release('v9.2.0.381', name)
                    pub.guard_versions('9.2.1.1', '9000.3.79')
                    with self.assertRaisesRegex(ValueError, '回退产品版本'):
                        pub.guard_versions('9.2.0.380', '9000.3.82')
            self.assertTrue(all(call.args[0] in ('contents/appcast.xml?ref=macos-stable', 'releases/latest')
                                for call in read.call_args_list))

    def test_latest_with_multiple_dmgs_uses_only_the_expected_arm64_name(self):
        old, sha = '9.2.0.378', 'b' * 40
        tag = 'v' + old
        arm, intel = (f'GCSA-aegis-{old}-mac-{arch}.dmg' for arch in ('arm64', 'x64'))
        state = Repository()
        state.latest = old_release(tag, intel, arm)

        def read(endpoint, method='GET', body=None, optional=False):
            if endpoint == 'git/ref/tags/' + tag:
                return {'object': {'type': 'commit', 'sha': sha}}
            if endpoint == f'contents/{pub.HEADER}?ref={sha}':
                return source_header(old, 378)
            return state.api(endpoint, method, body, optional)

        with patch.object(pub, 'api', read):
            state.latest['assets'][0]['digest'] = None
            pub.guard_versions('9.2.1.1', '9000.3.79')
            with self.assertRaisesRegex(ValueError, '回退或重用'):
                pub.guard_versions('9.2.1.1', '9000.3.78')
            state.latest['assets'].append(state.latest['assets'][1])
            with self.assertRaisesRegex(ValueError, '多个同名 Mac ARM64'):
                pub.guard_versions('9.2.1.1', '9000.3.79')

    def test_latest_rejects_unrecognized_mac_assets_and_accepts_mobile_tags(self):
        state = Repository()
        version, bundle = '9.2.1.1', '9000.3.79'
        with patch.object(pub, 'api', state.api):
            for tag, name, error in [
                ('v9.2.0.378', 'Aegis-mac-universal.dmg', '无法识别的 Mac 安装包'),
                ('v9.2.0.378', 'macos-appcast.xml', '无法识别的更新清单'),
                ('macos/0.8.0-release.23', 'notes.txt', '旧 Mac 发行来源'),
                ('other/stable', 'Aegis.dmg', '旧 Mac 发行来源'),
                ('other/stable', 'appcast.xml', '旧 Mac 发行来源'),
            ]:
                with self.subTest(tag=tag, name=name), self.assertRaisesRegex(ValueError, error):
                    state.latest = old_release(tag, name)
                    pub.guard_versions(version, bundle)
            for tag, name in [('ios/1.0.3-release.20', 'Aegis.ipa'), ('android/0.8.0-release.1', 'Aegis.apk')]:
                state.latest = old_release(tag, name)
                pub.guard_versions(version, bundle)

    def test_recovery_keeps_latest_when_legacy_dmg_uses_same_install_serial(self):
        version, serial = '9.2.1.1', 379
        state = Repository(version, serial)
        name = f'GCSA-aegis-{version}-mac-arm64.dmg'
        feed = pkg.appcast(version, '9000.3.79', name, 3, base64.b64encode(bytes(64)).decode())
        old, sha = '9.2.0.378', 'b' * 40
        legacy = old_release('v' + old, f'GCSA-aegis-{old}-mac-arm64.dmg')

        def read(endpoint, method='GET', body=None, optional=False):
            if endpoint == 'git/ref/tags/v' + old:
                return {'object': {'type': 'commit', 'sha': sha}}
            if endpoint == f'contents/{pub.HEADER}?ref={sha}':
                return source_header(old, serial)
            return state.api(endpoint, method, body, optional)

        with tempfile.TemporaryDirectory() as temporary, patch.object(pub, 'api', read), \
             patch.object(pub, 'command', state.command):
            path = Path(temporary)
            write_stage(path, feed, version, '9000.3.79')
            pub.upload_files(version, SOURCE, path, serial)
            state.latest = legacy
            before = state.writes
            with self.assertRaisesRegex(ValueError, '回退或重用'):
                pub.sync_published(version, SOURCE, serial)
            self.assertEqual(state.writes, before)
            self.assertIs(state.latest, legacy)
            self.assertIsNone(state.feed)

    def test_new_train_publish_binds_source_receipts_and_seal_before_writes(self):
        version, bundle, serial = '9.2.1.1', '9000.3.79', 379
        state = Repository(version, serial)
        sig = base64.b64encode(bytes(64)).decode()
        name = f'GCSA-aegis-{version}-mac-arm64.dmg'
        valid = pkg.appcast(version, bundle, name, 3, sig)
        legacy_version = '9.2.0.378'
        legacy = pkg.appcast(legacy_version, '9000.3.78', f'GCSA-aegis-{legacy_version}-mac-arm64.dmg', 3, sig)
        state.feed = {'sha': 'old-blob', 'content': base64.b64encode(legacy).decode(), 'type': 'file', 'encoding': 'base64'}
        with tempfile.TemporaryDirectory() as temporary, patch.object(pub, 'api', state.api), \
             patch.object(pub, 'command', state.command), patch.object(pub, 'main_release_history', return_value=[SOURCE]):
            path = Path(temporary)
            self.assertEqual(pub.plan_release(version, SOURCE), {'mode': 'build', 'source': SOURCE})
            self.assertEqual(pub.source_serial(version, SOURCE), serial)
            for bad_feed, receipt_bundle, error in (
                (valid.replace(b'9000.3.79', b'9000.3.78'), bundle, '清单 Mac 安装版本'),
                (valid, '9000.3.78', '验收回执'),
                (valid, None, '验收回执'),
            ):
                write_stage(path, bad_feed, version, receipt_bundle)
                with self.assertRaisesRegex(ValueError, error):
                    pub.upload_files(version, SOURCE, path, serial)
                self.assertEqual(state.writes, 0)
            write_stage(path, valid, version, bundle)
            pub.upload_files(version, SOURCE, path, serial)
            self.assertEqual(pub.sync_published(version, SOURCE, serial)[0], valid)
            before = state.writes
            pub.upload_files(version, SOURCE, path, serial)
            pub.sync_published(version, SOURCE, serial)
            self.assertEqual(state.writes, before)
            with self.assertRaisesRegex(ValueError, '同版本'):
                pub.channel_preflight(version, valid + b' ')

    def test_wrong_feed_url_is_rejected(self):
        feed = pkg.appcast(VERSION, '9000.3.49', DMG, 3, base64.b64encode(bytes(64)).decode())
        for replacement in [(b'github.com/', b'other.com/'), (b'9000.3.49', b'349')]:
            with self.assertRaises(ValueError):
                pub.parse_feed(feed.replace(*replacement))

    def test_unsigned_input_binding(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary)
            with zipfile.ZipFile(path / 'unsigned.zip', 'w') as archive:
                archive.writestr('Aegis Browser.app/Contents/Info.plist', plistlib.dumps({}))
            for role in ('app', 'renderer', 'gpu'):
                (path / f'{role}.plist').write_bytes(plistlib.dumps({}))
            files = {item.name: pkg.hash_file(item) for item in path.iterdir()}
            receipt = path / 'input.json'
            receipt.write_text(json.dumps({'source': SOURCE, 'version': VERSION, 'files': files}))
            with patch.dict(os.environ, {'GITHUB_SHA': SOURCE, 'AEGIS_UNSIGNED_INPUT_SHA256': pkg.hash_file(receipt)}):
                self.assertEqual(pkg.check_inputs(path, VERSION), path / 'unsigned.zip')
                with self.assertRaisesRegex(ValueError, '安装序号'):
                    pkg.check_inputs(path, VERSION, 379)
                (path / 'gpu.plist').write_bytes(b'changed')
                with self.assertRaisesRegex(ValueError, '摘要'):
                    pkg.check_inputs(path, VERSION)

    def test_replaced_signer_is_refused_before_the_key_is_read(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'bin').mkdir()
            (root / 'bin/sign_update').write_bytes(b'changed')
            image = root / DMG
            image.write_bytes(b'unsigned-test-input')
            with patch.dict(os.environ, clear=True), self.assertRaisesRegex(ValueError, '签名工具 SHA-256'):
                pkg.seal(image, root, '', VERSION, pkg.sparkle.bundle_version(VERSION), pkg.hash_file(image))
            self.assertFalse((root / 'appcast.xml').exists())

    @unittest.skipUnless(os.environ.get('AEGIS_SPARKLE_TEST_DISTRIBUTION'), '需要 macOS 和固定 Sparkle SDK')
    def test_seal_real_dmg_and_appcast_with_ephemeral_key(self):
        distribution = Path(os.environ['AEGIS_SPARKLE_TEST_DISTRIBUTION'])
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            contents = root / 'contents'
            contents.mkdir()
            (contents / '说明.txt').write_text('用于验证真实 DMG 封存；使用一次性测试密钥。')
            image = root / DMG
            pkg.run('/usr/bin/hdiutil', 'create', '-quiet', '-srcfolder', contents, '-format', 'UDZO', image)
            pkg.run('/usr/bin/hdiutil', 'verify', '-quiet', image)
            key_script = b"""
import CryptoKit
import Foundation
let key = Curve25519.Signing.PrivateKey()
print(key.rawRepresentation.base64EncodedString())
print(key.publicKey.rawRepresentation.base64EncodedString())
"""
            seed, public = pkg.run('/usr/bin/swift', '-', input_data=key_script).splitlines()
            with patch.dict(os.environ, {'AEGIS_SPARKLE_PRIVATE_KEY': seed, 'GITHUB_SHA': SOURCE}):
                dmg_hash = pkg.hash_file(image)
                with self.assertRaisesRegex(ValueError, '交付的摘要'):
                    pkg.seal(image, distribution, public, VERSION, pkg.sparkle.bundle_version(VERSION), '0' * 64)
                bundle = pkg.sparkle.bundle_version(VERSION)
                pkg.seal(image, distribution, public, VERSION, bundle, dmg_hash)
                self.assertNotIn('AEGIS_SPARKLE_PRIVATE_KEY', os.environ)
            feed = root / 'appcast.xml'
            self.assertEqual(json.loads((root / 'sparkle-seal.json').read_text()),
                             {'schema': 'aegis-sparkle-seal-v1', 'source': SOURCE, 'version': VERSION,
                              'dmgSha256': pkg.hash_file(image), 'appcastSha256': pkg.hash_file(feed)})
            self.assertEqual(pub.parse_feed(feed.read_bytes()), (VERSION, DMG, image.stat().st_size, bundle))
            # 对封存后的字节独立执行官方验签，随后修改 XML 必须被同一签名器拒绝。
            signer = pkg.sparkle.copy_verified_signer(distribution, root)
            pkg.run(signer, '--ed-key-file', '-', '--verify', feed, input_data=(seed + '\n').encode())
            feed.write_bytes(feed.read_bytes().replace(VERSION.encode(), b'7.6.0.000'))
            with self.assertRaises(ValueError):
                pkg.run(signer, '--ed-key-file', '-', '--verify', feed, input_data=(seed + '\n').encode())

    def test_github_hosted_identity_is_limited_to_stable_main(self):
        env = {'GITHUB_ACTIONS': 'true', 'RUNNER_OS': 'macOS', 'RUNNER_ENVIRONMENT': 'github-hosted',
               'GITHUB_WORKFLOW_REF': 'gcsagroup/aegis-browser/.github/workflows/macos-stable.yml@refs/heads/main',
               'GITHUB_REF_PROTECTED': 'true', 'GITHUB_EVENT_NAME': 'push'}
        sign.check_host(env)
        for key in ('GITHUB_WORKFLOW_REF', 'GITHUB_REF_PROTECTED', 'GITHUB_EVENT_NAME'):
            with self.assertRaises(ValueError):
                sign.check_host(dict(env, **{key: 'invalid'}))


if __name__ == '__main__':
    unittest.main()
