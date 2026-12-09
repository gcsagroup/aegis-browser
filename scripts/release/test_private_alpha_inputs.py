"""Synthetic fixtures only: exercise the build hook, staging, and IPA byte boundary."""
import base64
from contextlib import redirect_stderr
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import private_alpha_inputs as alpha
import test_verify_ipa

RELEASE = Path(__file__).resolve().parent
HOOK = RELEASE.parents[1] / 'apps/ios/scripts/private_alpha_nodes.py'
HELPER = RELEASE / 'private_alpha_inputs.py'
NODE = 'AegisPrivateTestNode.vless'
QUOTA = 'AegisPrivateTestSubscription.json'
NODES = 'AegisAlphaTestNodes.json'
UID = 'aa000000-0000-4000-8000-000000000001'
REALITY_KEY = base64.urlsafe_b64encode(bytes(range(32))).decode().rstrip('=')
ANCHOR = (f'vless://{UID}@anchor.invalid:443?security=reality&sni=cert.invalid'
          f'&pbk={REALITY_KEY}&sid=')
LIST = [
    f'vless://{UID}@tcp.invalid:443?type=tcp&security=tls&flow=xtls-rprx-vision&sni=cert.invalid'
    '&fp=chrome&headerType=none&host=hint.invalid#样例1',
    f'vless://{UID}@ws.invalid:443?type=ws&security=tls&host=inside.invalid%3A8443&sni=cert.invalid'
    '&path=%2Fapp%3Fv%3D2&alpn=http%2F1.1&fp=safari#样例2',
    f'vless://{UID}@reality.invalid:443?type=tcp&security=reality&flow=xtls-rprx-vision'
    f'&serverName=cert.invalid&publicKey={REALITY_KEY}&shortId=abcd1234#样例3',
    f'vless://{UID}@[2001:db8::30]:8443?type=grpc&security=reality&sni=cert.invalid'
    f'&pbk={REALITY_KEY}&sid=aabb&serviceName=%2Fservice%2FTun&path=/service/Tun#样例4',
]
DESCRIPTOR = dict(subscriptionInfoURL='https://quota.invalid/fixture-token?format=info',
                  allowedTestClient='fixture-client', expectedQuotaBytes=100, trafficReset='daily')
ROUTE = dict(GITHUB_ACTIONS='true', GITHUB_EVENT_NAME='workflow_dispatch', GITHUB_REF='refs/heads/main',
             GITHUB_WORKFLOW_REF='gcsagroup/aegis-browser/.github/workflows/ios-delivery.yml@refs/heads/main',
             GITHUB_REPOSITORY='gcsagroup/aegis-browser', GITHUB_RUN_ID='456', GITHUB_RUN_ATTEMPT='1',
             RUNNER_OS='macOS', RUNNER_ENVIRONMENT='self-hosted', DELIVERY_MODE='simple', RELEASE_OPERATION='package-upload',
             RELEASE_PROFILE='alpha', RELEASE_SIGNING_MODE='manual', RELEASE_DESTINATION='testflight',
             AEGIS_IOS_ALPHA_NODES_ENABLED='true', RELEASE_VERSION='3.2', RELEASE_BUILD='70',
             RELEASE_RUN_ID='ios-gh-456-1')


def encode(value):
    return base64.b64encode(value if isinstance(value, bytes) else json.dumps(value).encode()).decode()


def secrets(nodes=LIST, anchor=ANCHOR, descriptor=DESCRIPTOR):
    return dict(AEGIS_IOS_ALPHA_NODES_BASE64=encode(nodes),
                AEGIS_IOS_TEST_NODE_BASE64=encode(anchor.encode()),
                AEGIS_IOS_TEST_SUBSCRIPTION_BASE64=encode(descriptor))


class PrivateAlphaInputsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.output = self.root / 'output'
        self.home = self.root / 'home'
        self.home.mkdir()
        self.env = dict(ROUTE, RUNNER_TEMP=str(self.root), GITHUB_OUTPUT=str(self.output),
                        RUNNER_NAME='fixture-mac', HOME=str(self.home), PATH=os.defpath)

    def cli(self, command, env):
        return subprocess.run([sys.executable, '-B', str(command[0]), *command[1:]],
                              env=env, capture_output=True, text=True)

    def hook(self, channel, source, output):
        return self.cli([HOOK], dict(AEGIS_ACCESS_RELEASE_CHANNEL=channel, SCRIPT_INPUT_FILE_1=str(source),
                                     SCRIPT_OUTPUT_FILE_0=str(output)))

    def stage(self, **overrides):
        result = self.cli([HELPER, 'stage'], dict(self.env, **(secrets() | overrides)))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn(UID, result.stdout + result.stderr + self.output.read_text())
        return Path(self.output.read_text().strip().removeprefix('directory='))

    def test_opt_in_preset_stages_and_verifies_the_shared_catalogue_without_subscription(self):
        directory = self.home / '.config/aegis-browser/private-access'
        directory.mkdir(mode=0o700, parents=True)
        beta = alpha.legacy()
        source = directory / beta.SHARED_PRESETS_FILE
        catalogue = beta.external_beta_nodes.READY_HEADER + b'fixture' * 12
        alpha.alpha_nodes().write_private(source, catalogue)
        pin = self.root / 'ios-test-presets.sha256'
        digest = hashlib.sha256(catalogue).hexdigest()
        pin.write_text(digest + '\n')
        env = dict(self.env, AEGIS_IOS_ALPHA_PRESETS_ENABLED='true',
                   AEGIS_IOS_ALPHA_PRESET_CATALOGUE_SHA256=digest)
        beta_stage = self.root / 'beta-stage'
        beta_stage.mkdir(mode=0o700)
        with patch.dict(os.environ, env, clear=True), patch.object(alpha, 'legacy', return_value=beta), \
             patch.object(beta, 'SHARED_PRESETS_PIN', pin):
            with self.assertRaisesRegex(ValueError, 'approved by the operator'):
                beta.stage_sealed(beta_stage, internal=False)
            with patch.dict(os.environ, {'AEGIS_IOS_BETA_APPROVED_CATALOGUES': json.dumps({'external_presets': digest})}):
                with self.assertRaisesRegex(ValueError, 'approved Alpha digest'):
                    alpha.stage(dict(env, AEGIS_IOS_ALPHA_PRESET_CATALOGUE_SHA256=''))
                with self.assertRaisesRegex(ValueError, 'cannot include subscription inputs'):
                    alpha.stage(dict(env, **secrets()))
                pin.write_text('0' * 64)
                with self.assertRaisesRegex(ValueError, 'shared iOS test presets'):
                    alpha.stage(env)
                with self.assertRaisesRegex(ValueError, 'shared iOS test presets'):
                    beta.stage_sealed(beta_stage, internal=False)

                pin.write_text(digest + '\n')
                self.output.write_text('')
                alpha.stage(env)
                staged = Path(self.output.read_text().strip().removeprefix('directory=')) / 'inputs'
                self.assertEqual([p.name for p in staged.iterdir()], [alpha.PRESET])
                beta.stage_sealed(beta_stage, internal=False)
                inputs, subscription = alpha.checked_inputs(staged)
                self.assertEqual(inputs, {alpha.PRESET: (beta_stage / 'nodes.sealed').read_bytes()})
                self.assertIsNone(subscription)
            plist = dict(AegisAccessReleaseChannel='alpha', AegisReleaseProfile='alpha',
                         TFInternalTestingOnly=True)
            for extra, internal in ((None, True), (QUOTA, True), (None, False)):
                with tempfile.TemporaryFile() as archive_file:
                    with zipfile.ZipFile(archive_file, 'w') as archive:
                        archive.writestr('Payload/Aegis.app/' + alpha.PRESET, catalogue)
                        if extra:
                            archive.writestr('Payload/Aegis.app/' + extra, b'fixture')
                    with zipfile.ZipFile(archive_file) as archive:
                        info = dict(plist, TFInternalTestingOnly=internal)
                        if extra or not internal:
                            with self.assertRaises(ValueError):
                                alpha.verify_resources(archive, 'Payload/Aegis.app/', info, staged)
                        else:
                            alpha.verify_resources(archive, 'Payload/Aegis.app/', info, staged)
                            pin.write_text('0' * 64)
                            with self.assertRaisesRegex(ValueError, 'shared iOS test presets'):
                                alpha.verify_resources(archive, 'Payload/Aegis.app/', info, staged)
                            pin.write_text(digest + '\n')

    def test_hook_preserves_order_and_bytes_then_removes_stale_output(self):
        source = self.root / 'input'
        source.write_bytes(json.dumps(LIST, ensure_ascii=False).encode())
        source.chmod(0o600)
        target = self.root / NODES
        for channel in ('dev', 'alpha'):
            result = self.hook(channel, source, target)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(target.read_bytes()), LIST)
        for channel in ('alpha', 'dev', 'beta', 'release'):
            target.write_text('stale')
            self.assertEqual(self.hook(channel, '/dev/null', target).returncode, 0)
            self.assertFalse(target.exists())
        for channel in ('beta', 'release'):
            target.write_text('stale')
            self.assertNotEqual(self.hook(channel, source, target).returncode, 0)
            self.assertFalse(target.exists())

    def test_stage_admits_mixed_tls_routes_and_rejects_cross_account_password(self):
        def vmess(network, cipher='auto'):
            fields = dict(v='2', add='relay.invalid', port='443', id=UID, aid='0', net=network,
                          type='none', host='relay.invalid', path='/entry', tls='tls', scy=cipher)
            return 'vmess://' + encode(fields)

        routes = LIST + [
            f'trojan://{UID}@relay.invalid:443?sni=relay.invalid&alpn=http%2F1.1',
            vmess('ws'), vmess('httpupgrade'),
            f'hysteria2://{UID}@relay.invalid:443?sni=relay.invalid&insecure=0&alpn=h3',
        ]
        directory = self.stage(AEGIS_IOS_ALPHA_NODES_BASE64=encode(routes))
        self.assertEqual(json.loads((directory / 'inputs' / NODES).read_bytes()), routes)
        for invalid in (vmess('ws', 'none'), routes[-1].replace('insecure=0', 'insecure=1'),
                        routes[-1].replace(UID, 'aa000000-0000-4000-8000-000000000002')):
            with self.subTest(protocol=invalid.partition('://')[0]):
                result = self.cli([HELPER, 'stage'], dict(self.env, **secrets(nodes=[invalid])))
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(UID, result.stdout + result.stderr)

    def test_hook_rejects_mixed_tls_labels_that_hide_the_fragment_delimiter(self):
        source = self.root / 'input'
        source.touch(mode=0o600)
        target = self.root / NODES
        payload = encode(dict(add='relay.invalid', port=443, id=UID, net='ws', tls='tls'))
        for uri in (f'vmess://{payload}',
                    f'trojan://{UID}@relay.invalid:443',
                    f'hy2://{UID}@relay.invalid:443'):
            with self.subTest(scheme=uri.partition(':')[0]):
                source.write_text(json.dumps([*LIST, uri + '#́Example']))
                result = self.hook('alpha', source, target)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(target.exists())

    def test_stage_admits_mixed_tls_routes_and_rejects_cross_account_password(self):
        def vmess(network, cipher='auto'):
            fields = dict(v='2', add='relay.invalid', port='443', id=UID, aid='0', net=network,
                          type='none', host='relay.invalid', path='/entry', tls='tls', scy=cipher)
            return 'vmess://' + encode(fields)

        routes = LIST + [
            f'trojan://{UID}@relay.invalid:443?sni=relay.invalid&alpn=http%2F1.1',
            vmess('ws'), vmess('httpupgrade'),
            f'hysteria2://{UID}@relay.invalid:443?sni=relay.invalid&insecure=0&alpn=h3',
        ]
        directory = self.stage(AEGIS_IOS_ALPHA_NODES_BASE64=encode(routes))
        self.assertEqual(json.loads((directory / 'inputs' / NODES).read_bytes()), routes)
        for invalid in (vmess('ws', 'none'), routes[-1].replace('insecure=0', 'insecure=1'),
                        routes[-1].replace(UID, 'aa000000-0000-4000-8000-000000000002')):
            with self.subTest(protocol=invalid.partition('://')[0]):
                result = self.cli([HELPER, 'stage'], dict(self.env, **secrets(nodes=[invalid])))
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(UID, result.stdout + result.stderr)

    def test_hook_uses_utf8_limit_and_refuses_unsafe_input(self):
        source = self.root / 'input'
        target = self.root / NODES
        prefix = LIST[1].split('#', 1)[0] + '#'
        remaining = 8192 - len(prefix) - 2
        label = 'é' * (remaining // 2) + 'a' * (remaining % 2)
        edge = [prefix.replace(':443?', f':{443 + index}?') + label + f'{index:02d}' for index in range(16)]
        source.write_text(json.dumps(edge))
        source.chmod(0o600)
        self.assertEqual(self.hook('alpha', source, target).returncode, 0)
        self.assertEqual(json.loads(target.read_bytes()), edge)
        for nodes in ([], edge + [LIST[0]], [edge[0] + 'é'], [4], ['vless://no-host'],
                      [prefix + chr(92) + 'suffix'], [' https://invalid.example'], [prefix + chr(0)],
                      # Label starts Swift merges with '#' into one Character.
                      [prefix + '\u0301test'], [prefix + '\u0e33test'], [prefix + '\u0eb3test'],
                      [prefix + '\u0897test'], [prefix + '\uff9etest'], [prefix + '\U0001f3fbtest']):
            with self.subTest(case=type(nodes).__name__, count=len(nodes)):
                source.write_text(json.dumps(nodes))
                result = self.hook('alpha', source, target)
                self.assertIn('Cannot package the private node list', result.stderr)
                self.assertNotIn(UID, result.stderr + result.stdout)
                self.assertFalse(target.exists())
        source.write_text(json.dumps(LIST))
        alias = self.root / 'alias'
        alias.symlink_to(source)
        self.assertNotEqual(self.hook('alpha', alias, target).returncode, 0)
        source.chmod(0o644)
        self.assertNotEqual(self.hook('alpha', source, target).returncode, 0)
        self.assertFalse(target.exists())

    def test_hook_and_protected_stage_reject_ambiguous_routes(self):
        tcp, ws, reality, grpc = (item.split('#', 1)[0] for item in LIST)
        bad = {
            'duplicated resource entry': [LIST[0], LIST[0]],
            'distinct labels for one route': [tcp + '#one', tcp + '#two'],
            'equivalent WS query encoding': [ws, ws.replace('%2Fapp', '/app')],
            'equivalent TCP defaults and hint': [tcp, tcp.replace('&fp=chrome&headerType=none&host=hint.invalid', '')],
            'equivalent TCP fingerprint case': [tcp, tcp.replace('fp=chrome', 'fp=Chrome')],
            'equivalent WS relay encoding': [ws, ws.replace('@ws.invalid', '@w%73.invalid')],
            'equivalent REALITY aliases': [reality, reality.replace('serverName=', 'sni=')
                                           .replace('publicKey=', 'pbk=').replace('shortId=abcd1234', 'sid=ABCD1234')],
            'equivalent gRPC service alias': [grpc, grpc.replace('&path=/service/Tun', '')],
            'unicode equivalent entry': [tcp + '#é', tcp + '#é'],
            'duplicated key': [tcp + '&type=tcp'],
            'percent encoded duplicate key': [tcp + '&%66low=xtls-rprx-vision'],
            'bare query key': [tcp + '&encryption'],
            'missing vision': [tcp.replace('&flow=xtls-rprx-vision', '')],
            'wrong header': [tcp.replace('headerType=none', 'headerType=http')],
            'unexpected query option': [tcp + '&allowInsecure=1'],
            'wrong fingerprint': [tcp.replace('fp=chrome', 'fp=unsafe-synthetic')],
            'transport/security mismatch': [ws.replace('security=tls', 'security=reality')],
            'ws must not have a flow': [ws + '&flow=xtls-rprx-vision'],
            'unsafe ws target': [ws.replace('path=%2Fapp%3Fv%3D2', 'path=%2Finside%3F%2565d%3D1')],
            'nested proxy share': [ws.replace('path=%2Fapp%3Fv%3D2', 'path=%2Fvless%3A%2F%2Fopaque')],
            'wrong ws ALPN': [ws.replace('alpn=http%2F1.1', 'alpn=h2')],
            'conflicting aliases': [reality + '&sni=cert.invalid'],
            'invalid reality key': [reality.replace(REALITY_KEY, 'synthetic-invalid')],
            'odd short ID': [reality.replace('shortId=abcd1234', 'shortId=abc')],
            'conflicting gRPC service': [grpc.replace('path=/service/Tun', 'path=/different/Tun')],
            'wrong gRPC service': [grpc.replace('/service/Tun', '/../Tun').replace('%2Fservice%2FTun', '%2F..%2FTun')],
            'unknown gRPC mode': [grpc + '&mode=multi'],
        }
        source = self.root / 'input'
        target = self.root / NODES
        source.touch(mode=0o600)
        for label, links in bad.items():
            with self.subTest(label=label):
                source.write_text(json.dumps(links))
                target.write_bytes(b'stale')
                result = self.hook('alpha', source, target)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(UID, result.stdout + result.stderr)
                self.assertFalse(target.exists())
        for label in ('duplicated resource entry', 'distinct labels for one route',
                      'percent encoded duplicate key', 'conflicting gRPC service'):
            with self.subTest(stage=label):
                result = self.cli([HELPER, 'stage'], dict(self.env, **secrets(bad[label])))
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(UID, result.stdout + result.stderr)
                self.assertEqual(list(self.root.glob('aegis-private-alpha-*')), [])

    def test_hook_accepts_single_encoded_relay(self):
        source = self.root / 'input'
        target = self.root / NODES
        encoded = LIST[1].replace('@ws.invalid', '@w%73.invalid')
        source.write_text(json.dumps([encoded]))
        source.chmod(0o600)
        self.assertEqual(self.hook('alpha', source, target).returncode, 0)
        self.assertEqual(json.loads(target.read_bytes()), [encoded])

    def test_hook_accepts_a_label_relay_and_rejects_non_ascii_hosts(self):
        for index, relay in enumerate(('@xn--bcher-kva.invalid',)):
            source = self.root / f'input-{index}'
            target = self.root / f'idna-{index}' / NODES
            target.parent.mkdir()
            share = LIST[1].replace('@ws.invalid', relay)
            source.write_text(json.dumps([share]))
            source.chmod(0o600)
            self.assertEqual(self.hook('alpha', source, target).returncode, 0, relay)
            self.assertEqual(json.loads(target.read_bytes()), [share])
        # Literal or percent-encoded non-ASCII hosts are rejected: the app's
        # strict parser and Foundation IDNA may not load them.
        for index, relay in enumerate(('@stra%C3%9Fe.invalid', '@%E2%80%8Bws.invalid', '@b\u00fccher.invalid',
                                       '@b%C3%BCcher.invalid', '@ab--%C3%A9.invalid')):
            source = self.root / f'rejected-input-{index}'
            target = self.root / f'rejected-{index}' / NODES
            target.parent.mkdir()
            source.write_text(json.dumps([LIST[1].replace('@ws.invalid', relay)]))
            source.chmod(0o600)
            result = self.hook('alpha', source, target)
            self.assertNotEqual(result.returncode, 0, relay)
            self.assertFalse(target.exists(), relay)

    def test_canonical_resource_size_has_the_same_bound_as_the_app(self):
        prefix = LIST[0].split('#', 1)[0] + '#'
        def links_at(extra):
            links = [prefix.replace(':443?', f':{443 + index}?') + f'{index:02}' + 'a' * (8192 - len(prefix) - 2)
                     for index in range(16)]
            links[0] = links[0][:-extra] + '"' * extra
            return links
        source = self.root / 'input'
        source.touch(mode=0o600)
        target = self.root / NODES
        source.write_text(json.dumps(links_at(379)))
        self.assertEqual(self.hook('alpha', source, target).returncode, 0)
        self.assertEqual(len(target.read_bytes()), 131500)
        source.write_text(json.dumps(links_at(380)))
        self.assertNotEqual(self.hook('alpha', source, target).returncode, 0)
        self.assertFalse(target.exists())

    def test_stage_and_cleanup_confine_private_data_to_runner_temp(self):
        root = self.stage()
        self.assertEqual(root.parent, self.root)
        for directory in (root, root / 'inputs'):
            self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o700)
        inputs = root / 'inputs'
        for resource in (NODES, NODE, QUOTA):
            self.assertEqual(stat.S_IMODE((inputs / resource).stat().st_mode), 0o600)
        self.assertEqual(json.loads((inputs / NODES).read_bytes()), LIST)
        self.assertEqual((inputs / NODE).read_text(), ANCHOR)
        quota = json.loads((inputs / QUOTA).read_bytes())
        self.assertEqual(quota['allowedTestClient'], DESCRIPTOR['allowedTestClient'])
        self.assertEqual(quota['nodeSHA256'], hashlib.sha256(ANCHOR.encode()).hexdigest())
        keep = self.root / 'unrelated'
        keep.mkdir()
        result = self.cli([HELPER, 'cleanup'], dict(self.env, AEGIS_PRIVATE_ALPHA_DIRECTORY=str(keep)))
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(keep.is_dir())
        cleanup = self.cli([HELPER, 'cleanup'], dict(self.env, AEGIS_PRIVATE_ALPHA_DIRECTORY=str(root)))
        self.assertEqual(cleanup.returncode, 0, cleanup.stderr)
        self.assertFalse(root.exists())

    def test_stage_preserves_quota_anchor_with_combining_mark_fragment(self):
        anchor = ANCHOR + '#\u0301quota'
        digest = hashlib.sha256(anchor.encode()).hexdigest()
        root = self.stage(**secrets(anchor=anchor, descriptor=dict(DESCRIPTOR, nodeSHA256=digest)))
        inputs = root / 'inputs'
        self.assertEqual((inputs / NODE).read_text(), anchor)
        self.assertEqual(json.loads((inputs / QUOTA).read_bytes())['nodeSHA256'], digest)

    def test_stage_fails_closed_without_leaving_private_bytes(self):
        cases = [{key: ''} for key in secrets()]
        cases += [dict(AEGIS_IOS_ALPHA_NODES_BASE64='not base64'),
                  secrets([LIST[0].replace(UID, 'bb000000-0000-4000-8000-000000000002')]),
                  secrets(anchor=LIST[1]),
                  secrets(descriptor=dict(DESCRIPTOR, nodeSHA256='0' * 64)),
                  secrets(descriptor=dict(DESCRIPTOR, expectedQuotaBytes=-1))]
        for bad in cases:
            with self.subTest(keys=sorted(bad)):
                result = self.cli([HELPER, 'stage'], dict(self.env, **(secrets() | bad)))
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Private Alpha', result.stderr)
                self.assertNotIn(UID, result.stdout + result.stderr)
                self.assertEqual(list(self.root.glob('aegis-private-alpha-*')), [])
        result = self.cli([HELPER, 'stage'], dict(self.env | dict(RELEASE_PROFILE='beta'), **secrets()))
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(list(self.root.glob('aegis-private-alpha-*')), [])

    @unittest.skipUnless(os.uname().sysname == 'Darwin', 'native ACL fixture')
    def test_stage_rejects_an_inherited_runner_temp_acl_before_private_bytes(self):
        subprocess.run(['/bin/chmod', '+a', 'user:nobody allow list,search,file_inherit,directory_inherit',
                        str(self.root)], check=True)
        self.addCleanup(subprocess.run, ['/bin/chmod', '-RN', str(self.root)], check=True)
        result = self.cli([HELPER, 'stage'], dict(self.env, **secrets()))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Private Alpha', result.stderr)
        self.assertNotIn(UID, result.stdout + result.stderr)
        self.assertEqual(list(self.root.glob('aegis-private-alpha-*')), [])

    @unittest.skipUnless(os.uname().sysname == 'Darwin', 'native ACL fixture')
    def test_private_directory_check_rejects_any_acl(self):
        private = self.root / 'private'
        private.mkdir(mode=0o700)
        alpha.require_private_dir(private)
        subprocess.run(['/bin/chmod', '+a', 'user:nobody allow list', str(private)], check=True)
        self.addCleanup(subprocess.run, ['/bin/chmod', '-N', str(private)], check=True)
        self.assertTrue(alpha.acl_entries(private))
        with self.assertRaisesRegex(ValueError, 'owner-only'):
            alpha.require_private_dir(private)

    def test_exact_ipa_rejects_missing_mismatch_copy_and_noninternal_audience(self):
        root = self.stage()
        directory = root / 'inputs'
        path = self.root / 'app.ipa'
        resources = {name: (directory / name).read_bytes() for name in (NODES, NODE, QUOTA)}
        for case in ('correct', 'missing-list', 'missing-anchor', 'missing-quota', 'changed-order',
                     'changed-quota', 'copy-in-extension', 'symlink', 'wrong-channel', 'not-internal'):
            with self.subTest(case=case):
                test_verify_ipa.VerifyIPATests().fixture(path, channel='beta' if case == 'wrong-channel' else 'alpha',
                                       internal_only=case != 'not-internal')
                with zipfile.ZipFile(path, 'a') as archive:
                    app = 'Payload/Aegis.app/'
                    for name, data in resources.items():
                        if (case, name) in (('missing-list', NODES), ('missing-anchor', NODE), ('missing-quota', QUOTA)):
                            continue
                        if name == NODES and case == 'changed-order':
                            data = json.dumps(LIST[::-1], ensure_ascii=False, separators=(',', ':')).encode()
                        if name == QUOTA and case == 'changed-quota':
                            data = data.replace(b'fixture-client', b'fixture-wrong!')
                        entry = app + name
                        if name == NODES and case == 'symlink':
                            entry = zipfile.ZipInfo(entry)
                            entry.create_system = 3
                            entry.external_attr = (stat.S_IFLNK | 0o600) << 16
                        archive.writestr(entry, data)
                    if case == 'copy-in-extension':
                        archive.writestr(app + 'PlugIns/Share.appex/' + NODES, resources[NODES])
                if case == 'correct':
                    self.assertTrue(test_verify_ipa.ipa.verify(path, '3.2', '70', 'alpha', private_alpha_directory=directory))
                else:
                    with self.assertRaises(ValueError):
                        test_verify_ipa.ipa.verify(path, '3.2', '70', 'alpha', private_alpha_directory=directory)

    def signed_fixture(self):
        directory = self.stage()
        source = alpha.load('ios_action', RELEASE / 'ios-action.py')
        sha, tree = source.source()
        package = directory / 'package'
        package.mkdir(mode=0o700)
        path = package / 'app.ipa'
        test_verify_ipa.VerifyIPATests().fixture(path, channel='alpha', internal_only=True)
        with zipfile.ZipFile(path, 'a') as archive:
            for name in (NODES, NODE, QUOTA):
                archive.write(directory / 'inputs' / name, 'Payload/Aegis.app/' + name)
        raw = json.dumps(dict(schemaVersion=1, releaseReady=False, applicationId='com.gcsa.aegis',
                              repository=ROUTE['GITHUB_REPOSITORY'], platform='ios', format='ipa',
                              version='3.2', build='70', profile='alpha', source=dict(sha=sha, tree=tree, dirty=False),
                              details=dict(privateAlphaNodes=True, signingMode='manual', testFlightInternalTestingOnly=True),
                              assets=[dict(name=path.name, size=path.stat().st_size,
                                           sha256=hashlib.sha256(path.read_bytes()).hexdigest())])).encode()
        (package / 'ios-manifest.json').write_bytes(raw)
        digest = hashlib.sha256(raw).hexdigest()
        (package / 'ios-manifest.json.sha256').write_text(f'{digest}  ios-manifest.json\n')
        env = dict(self.env, GITHUB_SHA=sha, RELEASE_MANIFEST_SHA256=digest)
        return directory, path.name, source, env

    def retain_fixture(self):
        directory, ipa, source, env = self.signed_fixture()
        staging_env = dict(env, AEGIS_PRIVATE_ALPHA_DIRECTORY=str(directory))
        (directory / 'work').mkdir()
        (directory / 'work' / 'build.log').touch()
        self.output.unlink()
        result = self.cli([HELPER, 'retain'], staging_env)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.output.read_text(), f"manifest_sha256={env['RELEASE_MANIFEST_SHA256']}\n")
        retained = self.home / '.local/share/aegis-private-alpha/ios-gh-456-1'
        cleanup = self.cli([HELPER, 'cleanup'], staging_env)
        self.assertEqual(cleanup.returncode, 0, cleanup.stderr)
        self.assertFalse(directory.exists())
        return retained, retained / 'package' / ipa, source, env

    def test_handoff_is_owner_only_and_rejects_wrong_binding_before_cleanup(self):
        directory, ipa, _, env = self.retain_fixture()
        self.assertEqual(set(entry.name for entry in directory.iterdir()), {'inputs', 'package', 'handoff.json'})
        self.assertEqual(set(entry.name for entry in ipa.parent.iterdir()),
                         {ipa.name, 'ios-manifest.json', 'ios-manifest.json.sha256'})
        for entry in (directory, *directory.rglob('*')):
            self.assertEqual(stat.S_IMODE(entry.stat().st_mode), 0o700 if entry.is_dir() else 0o600)
        for changes in (dict(RUNNER_NAME='different-mac'), dict(GITHUB_RUN_ID='457', RELEASE_RUN_ID='ios-gh-457-1'),
                        dict(GITHUB_RUN_ATTEMPT='2'), dict(GITHUB_SHA='0' * 40),
                        dict(RELEASE_MANIFEST_SHA256='0' * 64)):
            with self.subTest(changes=changes):
                result = self.cli([HELPER, 'cleanup-handoff'], dict(env, **changes))
                # A different run can only clean its own path, which is absent here.
                if 'GITHUB_RUN_ID' not in changes:
                    self.assertNotEqual(result.returncode, 0)
                self.assertTrue(ipa.exists())
        marker = directory / 'handoff.json'
        identity = json.loads(marker.read_bytes())
        self.assertEqual(identity['sourceTree'], subprocess.check_output(
            ['git', 'rev-parse', 'HEAD^{tree}'], text=True).strip())
        marker.write_text(json.dumps(dict(identity, sourceTree='0' * 40)))
        self.assertNotEqual(self.cli([HELPER, 'cleanup-handoff'], env).returncode, 0)
        self.assertTrue(ipa.exists())
        marker.write_text(json.dumps(identity))
        with ipa.open('ab') as output:
            output.write(b'corrupt after retain')
        outside = self.root / 'unrelated'
        outside.touch()
        (directory / 'foreign').symlink_to(outside)
        cleanup = self.cli([HELPER, 'cleanup-handoff'], env)
        self.assertEqual(cleanup.returncode, 0, cleanup.stderr)
        self.assertFalse(directory.exists())
        self.assertTrue(outside.exists())

    def test_store_preflight_publishes_digest_only_after_credential_free_quota_check(self):
        self.addCleanup(os.umask, os.umask(0o077))
        _, _, source, env = self.retain_fixture()
        self.output.unlink()
        digest = env['RELEASE_MANIFEST_SHA256']
        quota = alpha.legacy()
        load = alpha.load
        with (patch.dict(os.environ, env, clear=True),
              patch.object(sys, 'argv', [str(HELPER), 'preflight']),
              patch.object(alpha, 'load', side_effect=lambda name, path: source if name == 'ios_action' else load(name, path)),
              patch.object(alpha, 'legacy', return_value=quota),
              patch.object(source, 'check_new_upload_runs'),
              patch.object(quota, 'run_live_quota', side_effect=ValueError('Fixture quota refused')) as live,
              redirect_stderr(io.StringIO())):
            for bypass in (dict(AEGIS_ASC_KEY_ID='fixture-key'), dict(RUNNER_NAME='different-mac')):
                with patch.dict(os.environ, bypass), self.assertRaises(SystemExit):
                    alpha.main()
            live.assert_not_called()
            with self.assertRaises(SystemExit):
                alpha.main()
            self.assertFalse(self.output.exists())
            live.side_effect = None
            with patch('sys.stdout', new=io.StringIO()):
                alpha.main()
            self.assertEqual(self.output.read_text(), f'manifest_sha256={digest}\n')
            self.assertEqual(live.call_args.args[0]['allowedTestClient'], DESCRIPTOR['allowedTestClient'])
            sys.argv[-1] = 'require-preflight'
            with self.assertRaises(SystemExit):
                alpha.main()
            os.environ['AEGIS_PRIVATE_ALPHA_VERIFIED_MANIFEST_SHA256'] = digest
            alpha.main()

    def test_upload_refuses_unverified_or_mutated_package_before_transport(self):
        self.addCleanup(os.umask, os.umask(0o077))
        directory, path, source, env = self.retain_fixture()
        digest = env['RELEASE_MANIFEST_SHA256']
        credentials = dict(AEGIS_ASC_KEY_ID='synthetic', AEGIS_ASC_ISSUER_ID='synthetic',
                           AEGIS_ASC_KEY_BASE64='synthetic')
        # Only stub the two external operations. The workspace, manifest, IPA
        # verification and digest checks are the real implementations.
        load = alpha.load
        with (patch.dict(os.environ, env | credentials, clear=True), patch.object(sys, 'argv', [str(HELPER), 'upload']),
              patch.object(alpha, 'run_private') as upload,
              patch.object(source, 'check_new_upload_runs') as inventory,
              patch.object(alpha, 'load', side_effect=lambda name, path: source if name == 'ios_action' else load(name, path)),
              redirect_stderr(io.StringIO())):
            with self.assertRaises(SystemExit):
                alpha.main()
            upload.assert_not_called()
            inventory.assert_not_called()
            os.environ['AEGIS_PRIVATE_ALPHA_VERIFIED_MANIFEST_SHA256'] = digest
            with patch('sys.stdout', new=io.StringIO()):
                alpha.main()
            upload.assert_called_once_with('upload', directory)
            inventory.assert_called_once()
            upload.reset_mock()
            with path.open('ab') as output:
                output.write(b'changed after verification')
            with self.assertRaises(SystemExit):
                alpha.main()
            upload.assert_not_called()


class PairedProbeReceiptRecoveryTests(unittest.TestCase):
    def test_receipts_use_the_selected_host_container_for_every_node_source(self):
        probes = RELEASE.parents[1] / 'apps/ios/scripts/paired-probe'
        # Run each entry point in a fresh interpreter and replace only the
        # pinned Apple tools. A PATH lookup must fail this harness.
        harness = '''
from pathlib import Path
import os
import runpy
import subprocess
import sys
from unittest.mock import patch

fixture_tools = Path(os.environ["PROBE_FIXTURE_TOOLS"])
launch = subprocess.Popen

def launch_fixture(command, *args, **kwargs):
    executable = command[0]
    if executable not in ("/usr/bin/xcodebuild", "/usr/bin/xcrun"):
        raise AssertionError(command)
    return launch([str(fixture_tools / Path(executable).name), *command[1:]], *args, **kwargs)

sys.argv = sys.argv[1:]
sys.path.insert(0, str(Path(sys.argv[0]).parent))
with patch.object(subprocess, "Popen", side_effect=launch_fixture):
    runpy.run_path(sys.argv[0], run_name="__main__")
'''
        cases = [
            ('dev', 'com.gcsa.aegis', '--bundled-test-node', '--search-only', 'webkit', 'bundled'),
            ('alpha', 'com.gcsa.aegis', '--bundled-test-node', '--search-only', 'webkit', 'bundled'),
            ('alpha', 'com.gcsa.aegis.alpha.internal', '--bundled-alpha-node', '--search-only', 'webkit', 'bundled'),
            ('alpha', 'com.gcsa.aegis.alpha.internal', '--bundled-test-node', '--tls-only', 'tls', 'bundled'),
            ('dev', 'com.gcsa.aegis', None, '--search-only', 'webkit', 'file'),
            ('alpha', 'com.gcsa.aegis.alpha.internal', None, '--tls-only', 'tls', 'file'),
            ('alpha', 'com.gcsa.aegis.alpha.internal', None, '--tls-only', 'tls', 'comparison'),
            ('alpha', 'com.gcsa.aegis.alpha.internal', None, '--tls-only', 'tls', 'comparison-traversal'),
            ('alpha', 'com.gcsa.aegis.alpha.internal', None, '--tls-only', 'tls', 'comparison-symlink'),
            ('alpha', 'com.gcsa.aegis.alpha.internal', None, None, None, 'paired'),
            ('alpha', 'com.gcsa.aegis.alpha.internal', None, None, None, 'invalid-device'),
            ('alpha', 'com.example.unexpected', None, '--tls-only', 'tls', 'reject'),
        ]
        for channel, bundle_id, flag, mode, result_name, source in cases:
            with self.subTest(channel=channel, bundle_id=bundle_id, flag=flag, mode=mode, source=source), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                products = root / 'products'
                app = products / 'Aegis.app'
                app.mkdir(parents=True)
                (app / 'Info.plist').write_bytes(plistlib.dumps({
                    'AegisAccessReleaseChannel': channel,
                    'AegisReleaseProfile': channel,
                    'CFBundleIdentifier': bundle_id,
                }))
                (app / NODES).write_text(json.dumps([LIST[2]]))
                template = products / 'Aegis.xctestrun'
                template.write_bytes(plistlib.dumps({'AegisTests': {'TestHostPath': '__TESTROOT__/Aegis.app'}}))
                node_file = root / 'node.txt'
                node_file.write_text(LIST[2] + '\n')

                certificate = root / 'leaf.der'
                no_san_certificate = root / 'no-san.der'
                directory_certificate = root / 'directory-san.der'
                if source == 'comparison':
                    config = root / 'fixture.cnf'
                    certificate_config = (
                        '[req]\nprompt = no\ndistinguished_name = dn\n{x509_extensions}'
                        '[dn]\nCN = DNS:unrelated.example\n'
                        '[mixed_ext]\nsubjectAltName = @san\n'
                        '[directory_ext]\nsubjectAltName = dirName:directory\n'
                        '[san]\nDNS.1 = fixture.example\nDNS.2 = *.fixture.example\nIP.1 = 192.0.2.1\n'
                        'URI.1 = "https://fixture.example/, DNS:unrelated.example"\n'
                        '[directory]\nO = fixture directory\n'
                    )
                    for cert_path, extensions in (
                        (certificate, 'x509_extensions = mixed_ext\n'),
                        (no_san_certificate, ''),
                        (directory_certificate, 'x509_extensions = directory_ext\n'),
                    ):
                        config.write_text(certificate_config.format(x509_extensions=extensions))
                        subprocess.run(
                            ['/usr/bin/openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                             '-config', str(config), '-outform', 'DER', '-out', str(cert_path), '-keyout', os.devnull],
                            check=True, capture_output=True, timeout=10,
                        )

                bin_dir = root / 'bin'
                bin_dir.mkdir()
                xcodebuild = bin_dir / 'xcodebuild'
                xcodebuild.write_text(
                    "#!/bin/sh\n"
                    "if [ \"$5\" != 'id=fixture-device' ]; then exit 1; fi\n"
                    "printf '%s\\n' \"Test Case '-[AegisTests.AccessEmbeddedCoreLiveTests testPhoneWiFiBlockedCNPaired]' started\"\n"
                )
                xcodebuild.chmod(0o755)
                xcrun = bin_dir / 'xcrun'
                xcrun.write_text('''#!/usr/bin/env python3
import base64
import json
import os
from pathlib import Path
import sys

arguments = sys.argv[1:]
if not arguments or arguments[0] != 'devicectl' or '--device=fixture-device' not in arguments:
    raise SystemExit(1)
bundle_id = arguments[arguments.index('--domain-identifier') + 1]
Path(os.environ['PROBE_COPY_RECORD']).write_text(bundle_id)
if bundle_id != os.environ['PROBE_EXPECTED_BUNDLE_ID']:
    raise SystemExit(1)
payload = []
if os.environ.get('PROBE_COMPARISON'):
    certificate = Path(os.environ['PROBE_CERTIFICATE']).read_bytes()
    no_san = Path(os.environ['PROBE_NO_SAN_CERTIFICATE']).read_bytes()
    directory = Path(os.environ['PROBE_DIRECTORY_CERTIFICATE']).read_bytes()
    malformed_dns = certificate.replace(b"\\x82\\x0ffixture.example", b"\\x82\\xfffixture.example", 1)
    malformed_directory = directory.replace(b"\\x11fixture directory", b"\\xfffixture directory", 1)
    if malformed_dns == certificate or malformed_directory == directory:
        raise AssertionError("Expected SAN values to corrupt")
    samples = []
    for leaf in (certificate, no_san, directory, malformed_dns, malformed_directory):
        trust = {"leafDER": base64.b64encode(leaf).decode("ascii")}
        samples.append({"proxy": {"serverTrust": trust}})
    payload = {"samples": samples, "preflight": {}}
Path(arguments[arguments.index('--destination') + 1]).write_text(json.dumps(payload))
''')
                xcrun.chmod(0o755)
                copy_record = root / 'copy-record'
                env = {
                    'PATH': os.pathsep.join((str(Path(sys.executable).parent), os.defpath)),
                    'HOME': str(root),
                    'AEGIS_PROBE_OUTPUT': str(root / 'output'),
                    'AEGIS_PROBE_XCTESTRUN': str(template),
                    'AEGIS_PROBE_DEVICE': 'fixture-device',
                    'AEGIS_PROBE_NODE_FILE': str(node_file),
                    'PROBE_COPY_RECORD': str(copy_record),
                    'PROBE_EXPECTED_BUNDLE_ID': bundle_id,
                    'PROBE_FIXTURE_TOOLS': str(bin_dir),
                }
                if source.startswith('comparison'):
                    output = root / 'output'
                    output.mkdir()
                    outside = root / 'outside'
                    outside.mkdir()
                    comparison_run = 'comparison-fixture'
                    if source == 'comparison-traversal':
                        comparison_run = '../outside'
                    elif source == 'comparison-symlink':
                        (output / comparison_run).symlink_to(outside, target_is_directory=True)
                    else:
                        (output / comparison_run).mkdir()
                    env.update(AEGIS_COMPARISON_NODE_FILE=str(node_file), AEGIS_COMPARISON_RUN=comparison_run,
                               AEGIS_COMPARISON_PROXY_COUNTRY='US', PROBE_COMPARISON='1',
                               PROBE_CERTIFICATE=str(certificate), PROBE_NO_SAN_CERTIFICATE=str(no_san_certificate),
                               PROBE_DIRECTORY_CERTIFICATE=str(directory_certificate))
                if source == 'invalid-device':
                    env['AEGIS_PROBE_DEVICE'] = 'fixture-device,platform=iOS Simulator'
                probe = probes / ('run-device.py' if source in {'paired', 'invalid-device'} else 'run-targeted.py')
                arguments = [sys.executable, '-B', '-c', harness, str(probe)]
                if mode:
                    arguments.append(mode)
                if flag:
                    arguments.append(flag)
                result = subprocess.run(arguments, env=env, capture_output=True, text=True, timeout=20)
                rejections = {
                    'reject': 'valid Aegis app test host',
                    'invalid-device': 'must be a paired device identifier',
                    'comparison-traversal': 'Invalid comparison relay run name',
                    'comparison-symlink': 'Expected a fresh comparison relay run directory',
                }
                if source in rejections:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(rejections[source], result.stderr)
                    self.assertFalse(copy_record.exists())
                    if source.startswith('comparison'):
                        self.assertEqual(list(outside.iterdir()), [])
                    continue
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual(copy_record.read_text(), bundle_id)
                summary = json.loads(next(line for line in result.stdout.splitlines() if line.startswith('{')))
                if source == 'paired':
                    self.assertEqual(set(summary['recoveredCounts'].values()), {0})
                elif source == 'comparison':
                    self.assertEqual(summary[result_name], 5)
                    receipt = json.loads((output / comparison_run / 'tls.json').read_text())
                    self.assertEqual([sample['proxy']['serverTrust'] for sample in receipt['samples']], [
                        {'dnsSANs': ['fixture.example', '*.fixture.example'], 'certificateParsed': True},
                        {'dnsSANs': [], 'certificateParsed': True},
                        {'dnsSANs': [], 'certificateParsed': True},
                        {'dnsSANs': [], 'certificateParsed': False},
                        {'dnsSANs': [], 'certificateParsed': False},
                    ])
                else:
                    self.assertEqual(summary[result_name], 0)
