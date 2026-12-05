import base64
from email.message import Message
import importlib.util
import io
import http.client
import hashlib
import json
import os
from pathlib import Path
import plistlib
import runpy
import sys
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch
import zipfile

spec = importlib.util.spec_from_file_location('private_beta', Path(__file__).with_name('private-beta-inputs.py'))
beta = importlib.util.module_from_spec(spec)
spec.loader.exec_module(beta)

NODE = b'vless://fixture@192.0.2.1:443?security=reality&type=tcp'
QUOTA = json.dumps({'subscriptionInfoURL': 'https://example.invalid/sub/test?format=info',
                    'allowedTestClient': 'fixture', 'expectedQuotaBytes': 10000000000,
                    'trafficReset': 'daily'}).encode()


class PrivateBetaTests(unittest.TestCase):
    def approval(self, box, audience='internal'):
        pins = {audience: hashlib.sha256(box).hexdigest()}
        return patch.dict(os.environ, {'AEGIS_IOS_BETA_APPROVED_CATALOGUES': json.dumps(pins)})

    def test_ready_catalogue_requires_exact_host_protocols_and_default(self):
        host = 'test.webbash.eu.org'
        user = '550e8400-e29b-41d4-a716-446655440001'
        reality = 'pbk=' + 'A' * 43 + '&sid=abcd'
        vless = f'vless://{user}@{host}:443?sni={host}&'
        def vmess(address, transport='ws'):
            wire = json.dumps(dict(add=address, port='443', id=user, tls='tls', net=transport,
                                   sni=host)).encode()
            return 'vmess://' + base64.b64encode(wire).decode()

        links = [
            vless + 'type=tcp&security=reality&flow=xtls-rprx-vision&' + reality,
            vless + 'type=tcp&security=tls&flow=xtls-rprx-vision',
            vless + 'type=ws&security=tls',
            vmess(host),
            f'trojan://{user}@{host}:443?sni={host}',
            f'hysteria2://{user}@{host}:443?sni={host}',
            vless + 'type=grpc&security=reality&serviceName=relay&' + reality,
        ]
        def record(rows):
            return json.dumps({'routes': [{'uri': uri} for uri in rows]}).encode()

        clear = beta.prepare_internal_ready(record(links))
        expected = [{'uri': beta.external_beta_nodes.connection_uri(uri)[0]} for uri in links]
        self.assertEqual(json.loads(clear)['routes'], expected)
        self.assertEqual(beta.prepare_internal_ready(clear), clear)
        invalid = (
            links[:-1], links + [links[-1]], [links[0], *links[2:], links[1]],
            [*links[:3], vmess(host + '.example'), *links[4:]],
            [*links[:3], vmess(host, 'httpupgrade'), *links[4:]],
            [*links[:5], links[5].replace('@' + host, '@other.example'), links[6]],
        )
        for rows in invalid:
            with self.assertRaises(ValueError):
                beta.prepare_internal_ready(record(rows))
        box = beta.external_beta_nodes.READY_HEADER + bytes(90)
        env = {key: value for key, value in os.environ.items() if key != 'GITHUB_ACTIONS'}
        with (patch.dict(os.environ, env, clear=True),
              patch.object(beta.sys.stdin, 'isatty', return_value=False),
              patch.object(beta.subprocess, 'run') as open_box):
            open_box.return_value.stdout = clear
            self.assertEqual(beta.approved_digest(box, True), hashlib.sha256(box).hexdigest())
            self.assertEqual(beta.approved_digest(box, False), hashlib.sha256(box).hexdigest())
            with patch.dict(os.environ, {'GITHUB_ACTIONS': 'true'}), self.assertRaises(ValueError):
                beta.approved_digest(box, True)
            open_box.return_value.stdout = record(invalid[3])
            with self.assertRaises(ValueError):
                beta.approved_digest(box, True)

    def test_external_preset_requires_external_approval_and_bundle_identity(self):
        box = beta.external_beta_nodes.READY_HEADER + bytes(90)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            inputs = root / beta.SHARED_PRESETS_FILE
            inputs.write_bytes(box)
            inputs.chmod(0o600)
            stage = root / 'stage'
            stage.mkdir(mode=0o700)
            ipa = root / 'Fixture.ipa'
            with zipfile.ZipFile(ipa, 'w') as archive:
                prefix = 'Payload/Aegis.app/'
                archive.writestr(prefix + 'Info.plist', plistlib.dumps({
                    'AegisAccessReleaseChannel': 'beta', 'AegisReleaseProfile': 'beta',
                    'TFInternalTestingOnly': False,
                }))
                archive.writestr(prefix + beta.external_beta_nodes.RESOURCE, box)
            pin = root / 'ios-test-presets.sha256'
            digest = hashlib.sha256(box).hexdigest()
            pin.write_text(digest + '\n')
            with patch.object(beta, 'private_input_root', return_value=root), \
                 patch.object(beta, 'SHARED_PRESETS_PIN', pin):
                for audience in ('internal', 'external'):
                    with self.approval(box, audience), self.assertRaisesRegex(ValueError, 'approved by the operator'):
                        beta.stage_sealed(stage, False)
                    self.assertFalse((stage / 'nodes.sealed').exists())
                with self.approval(box, audience='external_presets'):
                    beta.stage_sealed(stage, False)
                    beta.verify_sealed(ipa, stage, False)
                    with self.assertRaises(ValueError):
                        beta.verify_sealed(ipa, stage, True)
                    pin.write_text('0' * 64)
                    with self.assertRaisesRegex(ValueError, 'shared iOS test presets'):
                        beta.verify_sealed(ipa, stage, False)
                legacy_box = beta.external_beta_nodes.HEADER + bytes(90)
                inputs.write_bytes(legacy_box)
                pin.write_text(hashlib.sha256(legacy_box).hexdigest())
                with self.approval(legacy_box, audience='external_presets'), self.assertRaisesRegex(ValueError, 'test catalogue format'):
                    beta.stage_sealed(stage, False)

    def test_ready_catalogue_uses_internal_pinned_handoff_without_live_quota(self):
        box = beta.external_beta_nodes.READY_HEADER + bytes(90)
        with tempfile.TemporaryDirectory() as temp, self.approval(box):
            root = Path(temp)
            inputs = root / 'internal-beta.sealed'
            inputs.write_bytes(box)
            inputs.chmod(0o600)
            stage = root / 'stage'
            stage.mkdir(mode=0o700)
            ipa = root / 'Fixture.ipa'
            with zipfile.ZipFile(ipa, 'w') as archive:
                prefix = 'Payload/Aegis.app/'
                archive.writestr(prefix + 'Info.plist', plistlib.dumps({
                    'AegisAccessReleaseChannel': 'beta', 'AegisReleaseProfile': 'beta', 'TFInternalTestingOnly': True,
                }))
                archive.writestr(prefix + beta.external_beta_nodes.INTERNAL_RESOURCE, box)
            with patch.object(beta, 'private_input_root', return_value=root), patch.object(beta, 'require_live_authority') as live:
                beta.stage_sealed(stage, True)
                self.assertEqual((stage / 'quota-state').read_text(), 'unavailable')
                beta.verify_sealed(ipa, stage, True, expected_quota='unavailable')
                live.assert_not_called()
                with self.assertRaises(ValueError):
                    beta.verify_sealed(ipa, stage, False)
                with self.assertRaises(ValueError):
                    beta.verify_sealed(ipa, stage, True, expected_quota='verified')

    def test_internal_beta_without_quota_keeps_the_test_route_and_skips_live_quota(self):
        target = ('vless://550e8400-e29b-41d4-a716-446655440001@test.example:443?type=tcp'
                  '&security=reality&flow=xtls-rprx-vision&sni=test.example&sid=abcd&pbk=' + 'A' * 43)
        rows = [{'uri': target, 'source': 'downloads', 'quotaBytes': 999}]
        prepared = json.loads(beta.prepare_internal(json.dumps({'routes': rows}).encode()))
        self.assertEqual(prepared, {'routes': [{'uri': target}], 'quota': 'unknown'})
        for invalid in (0, -1, '999', True):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                beta.prepare_internal(json.dumps({'routes': [dict(rows[0], quotaBytes=invalid)]}).encode())
        other = {'uri': 'trojan://550e8400-e29b-41d4-a716-446655440002@test.example:443?sni=test.example',
                 'quotaBytes': 7000}
        prepared = json.loads(beta.prepare_internal(json.dumps({'routes': [*rows, other]}).encode()))
        self.assertEqual(prepared['routes'], [{'uri': target}, other])
        with self.assertRaises(ValueError):
            beta.prepare_internal(json.dumps({'routes': rows, 'subscription': {}}).encode())
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            out = root / 'stage'
            out.mkdir(mode=0o700)
            asset = root / 'internal-beta.sealed'
            asset.write_bytes(beta.external_beta_nodes.UNKNOWN_QUOTA_HEADER + bytes(range(78)))
            asset.chmod(0o600)
            with patch.object(beta, 'private_input_root', return_value=root), patch.object(beta, 'require_live_authority') as live:
                with self.approval(asset.read_bytes()):
                    beta.stage_sealed(out, True)
                live.assert_not_called()
                self.assertEqual((out / 'quota-state').read_text(), 'unavailable')
                self.assertEqual((out / 'nodes.sealed').read_bytes(), asset.read_bytes())
                (out / 'nodes.sealed').unlink()
                asset.write_bytes(beta.external_beta_nodes.INTERNAL_HEADER + bytes(range(78)))
                live.side_effect = ValueError('account exhausted')
                with self.approval(asset.read_bytes()), self.assertRaisesRegex(ValueError, 'account exhausted'):
                    beta.stage_sealed(out, True)
                self.assertFalse((out / 'nodes.sealed').exists())

    def test_wrong_operator_digest_rejects_a_well_formed_internal_envelope(self):
        raw = beta.external_beta_nodes.UNKNOWN_QUOTA_HEADER + bytes(range(80))
        with self.approval(raw):
            beta.require_approved_catalogue(raw, internal=True)
            with self.assertRaisesRegex(ValueError, 'approved by the operator'):
                beta.require_approved_catalogue(raw[:-1] + b'X', internal=True)

    def test_default_rotation_preserves_the_new_allowance_and_other_routes(self):
        def vision(host, identity):
            return ('vless://' + identity + '@' + host + ':443?type=tcp&security=reality'
                    '&flow=xtls-rprx-vision&sni=' + host + '&sid=abcd&pbk=' + 'A' * 43)

        old = {'uri': vision('old.example', '550e8400-e29b-41d4-a716-446655440000'), 'quotaBytes': 9000}
        target = {'uri': vision('test.example', '550e8400-e29b-41d4-a716-446655440001'), 'quotaBytes': 7000}
        other = {'uri': 'trojan://550e8400-e29b-41d4-a716-446655440002@test.example:443?sni=test.example'}
        external = beta.external_beta_nodes
        for replacement in (target, {'uri': target['uri']}):
            rotated = external.rotate_test_default(json.dumps([old, other, replacement]).encode())
            self.assertEqual(json.loads(rotated), [replacement, other])
            self.assertEqual(external.rotate_test_default(rotated), rotated)
        ambiguous = {'uri': target['uri'].replace('test.example', 'test.alternate.example')}
        for rows in ([old, other], [old, target, ambiguous], [other, target]):
            with self.assertRaises(ValueError):
                external.rotate_test_default(json.dumps(rows).encode())

    def test_vmess_label_is_removed_for_every_scheme_case(self):
        settings = dict(add='node.example', port='443', net='ws', tls='tls',
                        id='550e8400-e29b-41d4-a716-446655440001', ps='private label')
        payload = base64.b64encode(json.dumps(settings).encode()).decode()
        for scheme in ('vmess', 'VMESS', 'vMeSs'):
            raw = beta.external_beta_nodes.canonicalize(json.dumps([{'uri': scheme + '://' + payload}]).encode())
            uri = json.loads(raw)[0]['uri']
            self.assertTrue(uri.startswith('vmess://'))
            self.assertEqual(json.loads(base64.b64decode(uri[8:])), {k: v for k, v in settings.items() if k != 'ps'})

    def test_external_catalogue_keeps_each_known_quota_and_rejects_subscription_fields(self):
        node = 'trojan://550e8400-e29b-41d4-a716-446655440001@first.example:443?sni=first.example'
        rows = [{'uri': node + '#private-label'}, {'uri': node.replace('first', 'second'), 'quotaBytes': 4321}]
        external = beta.external_beta_nodes
        raw = external.canonicalize(json.dumps(rows).encode())
        self.assertEqual(json.loads(raw), [{'uri': node}, rows[1]])
        for key in ('allowedTestClient', 'subscriptionInfoURL'):
            with self.assertRaises(ValueError):
                external.canonicalize(json.dumps([dict(rows[0], **{key: 'private'})]).encode())
        with io.BytesIO() as file, zipfile.ZipFile(file, 'w') as archive:
            root = 'Payload/Aegis.app/'
            sealed = external.HEADER + bytes(range(80))
            archive.writestr(root + external.RESOURCE, sealed)
            self.assertEqual(external.verify_archive(archive, root, True), sealed)
            with self.assertRaises(ValueError):
                external.verify_archive(archive, root, False)
            archive.writestr(root + 'PlugIns/Share.appex/AegisPrivateTestSubscription.json', QUOTA)
            with self.assertRaises(ValueError):
                external.verify_archive(archive, root, True)
        with io.BytesIO() as file, zipfile.ZipFile(file, 'w') as archive:
            archive.writestr(root + external.LEGACY_RESOURCE, raw)
            for active in (False, True):
                with self.assertRaises(ValueError):
                    external.verify_archive(archive, root, active)
        with self.assertRaises(ValueError):
            external.envelope(raw)

    def test_known_quota_binds_the_replacement_account_and_first_route(self):
        anchor = ('vless://550e8400-e29b-41d4-a716-446655440000@test.example:443?'
                  'security=reality&type=tcp&flow=xtls-rprx-vision&sni=test.example'
                  '&sid=abcd&pbk=' + 'A' * 43)
        alternate = 'trojan://550e8400-e29b-41d4-a716-446655440001@second.example:443?sni=second.example'
        routes = [{'source': '3x-ui', 'uri': anchor}, {'source': 'downloads', 'uri': alternate}]
        descriptor = dict(json.loads(QUOTA), nodeSHA256=hashlib.sha256(anchor.encode()).hexdigest())
        record = dict(anchor=anchor, routes=routes, subscription=descriptor)
        self.assertEqual(json.loads(beta.prepare_internal(json.dumps(record).encode())), record)
        for change in (dict(routes=routes[::-1]), dict(routes=routes + routes), dict(subscription={}),
                       dict(subscription=dict(descriptor, nodeSHA256='0' * 64)), dict(anchor=alternate)):
            with self.assertRaises((KeyError, ValueError)):
                beta.prepare_internal(json.dumps(dict(record, **change)).encode())

        response = MagicMock()
        response.__enter__.return_value = response
        response.status = 200
        response.geturl.return_value = descriptor['subscriptionInfoURL'].partition('?')[0]
        with patch.object(beta.urllib.request, 'build_opener') as opener:
            opener.return_value.open.return_value = response
            response.read.return_value = base64.b64encode(anchor.encode())
            beta.verify_published_anchor(descriptor, anchor)
            response.read.return_value = anchor.replace('test.example:443', 'other.example:443').encode()
            with self.assertRaises(ValueError):
                beta.verify_published_anchor(descriptor, anchor)

    def quota_response(self, value=None):
        response = MagicMock()
        response.__enter__.return_value = response
        response.status = 200
        response.geturl.return_value = json.loads(QUOTA)['subscriptionInfoURL']
        response.headers = Message()
        response.headers['Content-Type'] = 'application/json'
        response.read.return_value = json.dumps(value or {
            'sId': 'test', 'emails': ['fixture'], 'uploadByte': 123, 'downloadByte': 456,
            'totalByte': 10000000000, 'expire': 0, 'enabled': True}).encode()
        response.headers['Content-Length'] = str(len(response.read.return_value))
        return response

    def test_live_quota_requires_identity_available_allowance_and_valid_transport(self):
        configuration = json.loads(QUOTA)
        valid = json.loads(self.quota_response().read.return_value)
        with patch.object(beta.urllib.request, 'build_opener') as factory:
            factory.return_value.open.return_value = self.quota_response()
            beta.check_live_quota(configuration)
            request = factory.return_value.open.call_args.args[0]
            self.assertEqual(request.full_url, configuration['subscriptionInfoURL'])
            self.assertEqual(request.get_header('User-agent'), 'Aegis-Alpha/1.0')
            self.assertEqual(factory.return_value.open.call_args.kwargs, {'timeout': 20})
            invalid = [dict(valid, **{key: value}) for key, value in (
                ('sId', 'other'), ('emails', ['fixture', 'other']), ('totalByte', 1),
                ('enabled', False), ('enabled', 1), ('uploadByte', -1),
                ('downloadByte', True), ('downloadByte', 1 << 64),
                ('downloadByte', 10000000000), ('expire', 1), ('expire', 253402300800))]
            for value in invalid:
                factory.return_value.open.return_value = self.quota_response(value)
                with self.subTest(value=value), self.assertRaises(ValueError):
                    beta.check_live_quota(configuration)
            for change in ('status', 'redirect', 'mime', 'oversized', 'malformed', 'array'):
                response = self.quota_response()
                if change == 'status': response.status = 403
                if change == 'redirect': response.geturl.return_value = 'https://other.invalid/'
                if change == 'mime': response.headers.replace_header('Content-Type', 'text/html')
                if change == 'oversized': response.read.return_value = b' ' * 65537
                if change == 'malformed': response.read.return_value = b'not json'
                if change == 'array': response.read.return_value = b'[]'
                factory.return_value.open.return_value = response
                with self.subTest(change=change), self.assertRaises(ValueError):
                    beta.check_live_quota(configuration)
            with self.assertRaises(ValueError):
                beta.check_live_quota(dict(configuration, subscriptionInfoURL='http://example.invalid/sub/test'))
        with self.assertRaises(ValueError):
            beta.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://other.invalid/')

    def test_signed_archive_requires_exact_bytes_audience_and_quota_mode(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            box = beta.external_beta_nodes.INTERNAL_HEADER + bytes(range(78))
            (directory / 'nodes.sealed').write_bytes(box)
            for change in ('valid', 'missing', 'extra', 'different', 'release', 'external', 'missing-audience', 'wrong-mode'):
                with self.subTest(change=change):
                    ipa = directory / 'test.ipa'
                    with zipfile.ZipFile(ipa, 'w') as archive:
                        root = 'Payload/Aegis.app/'
                        archive.writestr(root + 'Info.plist', plistlib.dumps({
                            'AegisAccessReleaseChannel': 'beta', 'AegisReleaseProfile': 'release' if change == 'release' else 'beta',
                            **({} if change == 'missing-audience' else {'TFInternalTestingOnly': change != 'external'})}))
                        if change != 'missing':
                            archive.writestr(root + beta.external_beta_nodes.INTERNAL_RESOURCE,
                                             box + b'X' if change == 'different' else box)
                        if change == 'extra':
                            archive.writestr(root + 'PlugIns/Test.appex/' + beta.external_beta_nodes.INTERNAL_RESOURCE, box)
                    with self.approval(box), patch.object(beta, 'require_live_authority') as check:
                        if change == 'valid':
                            beta.verify_sealed(ipa, directory, True, 'verified')
                            check.assert_called_once_with(box)
                        else:
                            with self.assertRaises((ValueError, KeyError)):
                                beta.verify_sealed(ipa, directory, True, 'unavailable' if change == 'wrong-mode' else 'verified')
                            check.assert_not_called()

    def test_missing_unencrypted_or_world_readable_input_fails_before_build(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            stage = root / 'stage'
            stage.mkdir(mode=0o700)
            asset = root / 'internal-beta.sealed'
            with patch.object(beta, 'private_input_root', return_value=root):
                for data, mode in [(None, 0o600), (NODE, 0o600),
                                   (beta.external_beta_nodes.UNKNOWN_QUOTA_HEADER + bytes(80), 0o644)]:
                    if data is not None:
                        asset.write_bytes(data)
                        asset.chmod(mode)
                    with self.assertRaises((OSError, ValueError)):
                        beta.stage_sealed(stage, True)
                    self.assertEqual(list(stage.iterdir()), [])

    def test_http_protocol_failures_do_not_expose_private_values_in_cli_errors(self):
        helper = str(Path(beta.__file__))
        source = MagicMock(buffer=io.BytesIO(QUOTA))
        with (patch.object(sys, 'argv', [helper, 'quota']), patch.object(sys, 'stdin', source),
              patch.object(beta.urllib.request, 'build_opener') as factory):
            factory.return_value.open.side_effect = beta.http.client.BadStatusLine('private-response-marker')
            with self.assertRaises(SystemExit) as failure:
                runpy.run_path(helper, run_name='__main__')
            self.assertEqual(str(failure.exception),
                             'Private Beta input validation failed; no private values are logged.')
            factory.return_value.open.assert_called_once()

    def test_worker_deadline_and_failures_stop_delivery_without_forwarding_output(self):
        with tempfile.TemporaryDirectory() as temp:
            for behavior in ('success', 'failure', 'timeout'):
                helper = Path(temp) / (behavior + '.py')
                helper.write_text(
                    'import json, sys, time\n'
                    'assert sys.argv[1:] == ["quota"]\n'
                    'assert json.load(sys.stdin)["allowedTestClient"] == "fixture"\n'
                    'print("private-response-marker", file=sys.stderr)\n' +
                    ('time.sleep(5)\n' if behavior == 'timeout' else '') +
                    ('sys.exit(1)\n' if behavior == 'failure' else ''))
                started = time.monotonic()
                with (patch.object(beta, '__file__', str(helper)),
                      patch.object(beta, 'QUOTA_TIMEOUT_SECONDS', 0.5)):
                    if behavior == 'success':
                        beta.run_live_quota(json.loads(QUOTA))
                    else:
                        with self.assertRaisesRegex(ValueError, '^Live quota verification failed$'):
                            beta.run_live_quota(json.loads(QUOTA))
                self.assertLess(time.monotonic() - started, 3)

    def test_truncated_framing_and_ambiguous_json_are_rejected(self):
        with patch.object(beta.urllib.request, 'build_opener') as factory:
            response = self.quota_response()
            raw = response.read.return_value
            response.headers.replace_header('Content-Length', str(len(raw)))
            factory.return_value.open.return_value = response
            beta.check_live_quota(json.loads(QUOTA))
            for length in (str(len(raw) + 1), '65537', '-1', 'garbage'):
                response.headers.replace_header('Content-Length', length)
                with self.subTest(length=length), self.assertRaises(ValueError):
                    beta.check_live_quota(json.loads(QUOTA))
            response.headers.replace_header('Content-Length', str(len(raw)))
            response.headers['Content-Length'] = str(len(raw))
            with self.assertRaises(ValueError):
                beta.check_live_quota(json.loads(QUOTA))
            for content in (raw.replace(b'"enabled": true', b'"enabled": false, "enabled": true'),
                            raw[:-1] + b', "ignored": NaN}', raw[:-1] + b', "ignored": Infinity}'):
                response = self.quota_response()
                response.read.return_value = content
                response.headers.replace_header('Content-Length', str(len(content)))
                factory.return_value.open.return_value = response
                with self.subTest(content=content), self.assertRaises(ValueError):
                    beta.check_live_quota(json.loads(QUOTA))

    def test_real_http_parser_requires_complete_explicit_length_framing(self):
        payload = self.quota_response().read.return_value
        class Socket:
            def __init__(self, wire): self.wire = wire
            def makefile(self, *_args): return io.BytesIO(self.wire)
        chunks = hex(len(payload))[2:].encode() + b'\r\n' + payload + b'\r\n0\r\n'
        for name, framing, body, valid in (
                ('length', b'Content-Length: ' + str(len(payload)).encode(), payload, True),
                ('truncated-length', b'Content-Length: ' + str(len(payload) + 1).encode(), payload, False),
                ('truncated-chunk-trailer', b'Transfer-Encoding: chunked', chunks, False),
                ('complete-chunked', b'Transfer-Encoding: chunked', chunks + b'\r\n', False),
                ('close-delimited', b'Connection: close', payload, False)):
            wire = b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n' + framing + b'\r\n\r\n' + body
            response = http.client.HTTPResponse(Socket(wire))
            response.begin()
            response.geturl = lambda: json.loads(QUOTA)['subscriptionInfoURL']
            with self.subTest(name=name), patch.object(beta.urllib.request, 'build_opener') as factory:
                factory.return_value.open.return_value = response
                if valid:
                    beta.check_live_quota(json.loads(QUOTA))
                else:
                    with self.assertRaises(ValueError): beta.check_live_quota(json.loads(QUOTA))

    def test_existing_input_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            asset = directory / 'internal-beta.sealed'
            asset.write_bytes(beta.external_beta_nodes.UNKNOWN_QUOTA_HEADER + bytes(range(78)))
            asset.chmod(0o600)
            (directory / 'nodes.sealed').write_bytes(b'preserve')
            (directory / 'quota-state').write_text('verified')
            with self.approval(asset.read_bytes()), patch.object(beta, 'private_input_root', return_value=directory), self.assertRaises(FileExistsError):
                beta.stage_sealed(directory, True)
            self.assertEqual((directory / 'nodes.sealed').read_bytes(), b'preserve')
            self.assertEqual((directory / 'quota-state').read_text(), 'verified')


if __name__ == '__main__':
    unittest.main()
