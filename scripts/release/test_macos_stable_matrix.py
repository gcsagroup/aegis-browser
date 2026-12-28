#!/usr/bin/env python3
"""四段 stable 的公证、证书和调度矩阵。"""
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


matrix = load('macos-stable-matrix')
pkg = load('macos-stable-package')
signing = load('macos-developer-id')
ROOT = Path(__file__).resolve().parents[2]
BEGIN = '-----' + 'BEGIN PRIVATE KEY' + '-----'
END = '-----' + 'END PRIVATE KEY' + '-----'
PEM = BEGIN + '\n' + 'abc\n' + END + '\n'
KEY = 'ABCD123456'
ISSUER = '11111111-2222-3333-4444-555555555555'
SUBMISSION = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'


def expected_route(event, operation, enabled):
    if event == 'push':
        if enabled == 'true':
            return 'candidate', ('plan', 'build', 'package', 'acceptance')
        return None
    if event != 'workflow_dispatch':
        return None
    if operation == 'ad-hoc':
        return 'ad-hoc', ('plan', 'build', 'package-ad-hoc')
    if operation == 'runner-check':
        return 'runner-check', ('plan', 'build')
    if operation == 'stage' and enabled in ('true', 'stage-only'):
        return 'stage', ('plan', 'build', 'package', 'acceptance')
    if enabled != 'true':
        return None
    jobs = {
        'candidate': ('plan', 'build', 'package', 'acceptance'),
        'release': ('plan', 'build', 'package', 'acceptance', 'publish'),
        'promote': ('plan', 'promote'),
    }
    if operation not in jobs:
        return None
    return operation, jobs[operation]


class StableMatrixTests(unittest.TestCase):
    def test_operation_matrix_covers_every_event_operation_and_switch(self):
        events = ('push', 'workflow_dispatch', 'pull_request')
        operations = ('', 'release', 'candidate', 'promote', 'stage', 'runner-check', 'ad-hoc', 'other')
        switches = ('true', 'stage-only', '', 'false')
        seen = set()
        for event in events:
            for operation in operations:
                for enabled in switches:
                    with self.subTest(event=event, operation=operation, enabled=enabled):
                        decision = matrix.operation_route(event, operation, enabled)
                        expect = expected_route(event, operation, enabled)
                        if expect is None:
                            self.assertFalse(decision['admit'])
                            self.assertEqual(decision['jobs'], ())
                        else:
                            intent, jobs = expect
                            self.assertEqual((decision['intent'], decision['jobs']), (intent, jobs))
                            seen.add(intent)
        self.assertEqual(seen, {'ad-hoc', 'candidate', 'release', 'promote', 'stage', 'runner-check'})

    def test_push_stays_a_candidate_even_if_an_operation_is_present(self):
        decision = matrix.operation_route('push', 'release', 'true')
        self.assertEqual(decision['intent'], 'candidate')
        self.assertNotIn('publish', decision['jobs'])

    def test_route_command_records_candidate_intent_and_rejects_a_closed_switch(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory, 'output')
            summary = Path(directory, 'summary')
            env = {'GITHUB_EVENT_NAME': 'push', 'OPERATION': '', 'AEGIS_MACOS_STABLE_RELEASE_ENABLED': 'true',
                   'GITHUB_OUTPUT': str(output), 'GITHUB_STEP_SUMMARY': str(summary)}
            with patch.dict(os.environ, env, clear=False):
                self.assertEqual(matrix.main(['route']), 0)
            self.assertEqual(output.read_text(), 'intent=candidate\n')
            self.assertIn('不发布正式版', summary.read_text())
            env['AEGIS_MACOS_STABLE_RELEASE_ENABLED'] = ''
            with patch.dict(os.environ, env, clear=False):
                self.assertEqual(matrix.main(['route']), 1)

    def test_notary_matrix_selects_one_complete_method_and_rejects_partial_configuration(self):
        apple = {'AEGIS_MACOS_NOTARY_APPLE_ID': 'release@example.com', 'AEGIS_MACOS_NOTARY_PASSWORD': 'app-password',
                 'AEGIS_APPLE_TEAM_ID': 'R3JK7R29AC'}
        api = {'AEGIS_MACOS_NOTARY_KEY_ID': KEY, 'AEGIS_MACOS_NOTARY_ISSUER_ID': ISSUER, 'AEGIS_MACOS_NOTARY_KEY_P8': PEM}
        profile = {'AEGIS_MACOS_NOTARY_PROFILE': 'GCSA Notary', 'AEGIS_MACOS_RELEASE_KEYCHAIN': '/Library/Keychains/release.keychain-db',
                   'RUNNER_ENVIRONMENT': 'self-hosted'}
        selected = matrix.notary_selection({**apple, **api, **profile})
        self.assertEqual(selected['method'], 'api-key')
        self.assertNotIn(PEM, selected['arguments'])
        self.assertEqual(matrix.notary_selection(profile)['arguments'][:2], ['--keychain-profile', 'GCSA Notary'])
        self.assertEqual(matrix.notary_selection(apple)['method'], 'apple-id')
        for incomplete in (
            {'AEGIS_MACOS_NOTARY_KEY_ID': KEY, **apple},
            {**profile, 'RUNNER_ENVIRONMENT': 'github-hosted', **apple},
            {'AEGIS_MACOS_NOTARY_APPLE_ID': apple['AEGIS_MACOS_NOTARY_APPLE_ID'], 'AEGIS_APPLE_TEAM_ID': 'R3JK7R29AC'},
            {},
            {**profile, 'AEGIS_MACOS_NOTARY_PROFILE': '-sneaky'},
        ):
            with self.subTest(incomplete=sorted(incomplete)):
                with self.assertRaises(ValueError):
                    matrix.notary_selection(incomplete)

    def test_api_key_is_removed_after_notarization(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            summary = root / 'summary'
            env = {'RUNNER_TEMP': str(root), 'GITHUB_STEP_SUMMARY': str(summary),
                   'AEGIS_MACOS_NOTARY_KEY_ID': KEY, 'AEGIS_MACOS_NOTARY_ISSUER_ID': ISSUER,
                   'AEGIS_MACOS_NOTARY_KEY_P8': PEM}
            archive = root / 'App.zip'
            archive.write_bytes(b'zip')

            def fake_run(*args, input_data=None):
                if args[1] == 'notarytool':
                    key = Path(args[args.index('--key') + 1])
                    self.assertTrue(key.read_text().startswith(BEGIN))
                    self.assertEqual(key.stat().st_mode & 0o777, 0o600)
                    joined = ' '.join(map(str, args))
                    self.assertNotIn('abc', joined)
                    return '{"status": "Accepted", "id": "%s"}' % SUBMISSION
                return ''

            with patch.object(pkg, 'run', fake_run):
                pkg.notarize(archive, archive, env)
            self.assertFalse((root / 'aegis-notary-api-key.p8').exists())
            self.assertIn(SUBMISSION, summary.read_text())

    @patch.object(signing, 'DEVELOPER_ID_SHA1', hashlib.sha1(b'\x30\x82\x01').hexdigest().upper())
    def test_certificate_lifetime_matrix(self):
        now = datetime(2026, 12, 1, tzinfo=timezone.utc)
        self.assertEqual(signing.certificate_status(now + timedelta(days=30), now), 'ok')
        self.assertEqual(signing.certificate_status(now + timedelta(days=29, hours=23), now), 'warn')
        self.assertEqual(signing.certificate_status(now + timedelta(days=7), now), 'warn')
        self.assertEqual(signing.certificate_status(now + timedelta(days=6, hours=23), now), 'refuse')
        with tempfile.TemporaryDirectory() as directory:
            keychain = Path(directory, 'release.keychain-db')
            summary = Path(directory, 'summary')
            warned = now + timedelta(days=10)

            def runner(args):
                if args[1:4] == ['find-certificate', '-a', '-c']:
                    return b'-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'
                if args[0] == 'openssl':
                    return f'notAfter={warned:%b} {warned.day} {warned:%H:%M:%S} {warned.year} GMT\n'.encode()
                raise AssertionError(args)

            status = signing.check_certificate_lifetime(keychain, 'Developer ID Application: GCSA (R3JK7R29AC)', runner,
                                                         {'GITHUB_STEP_SUMMARY': str(summary)}, now)
            self.assertEqual(status, 'warn')
            self.assertIn('不足 30 天', summary.read_text())

            def expired(args):
                if args[1:4] == ['find-certificate', '-a', '-c']:
                    return b'-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'
                return b'notAfter=Jan  1 00:00:00 2020 GMT\n'

            with self.assertRaisesRegex(signing.SigningError, '7'):
                signing.check_certificate_lifetime(keychain, 'identity', expired, {}, now)
            with self.assertRaisesRegex(signing.SigningError, '唯一'):
                signing.check_certificate_lifetime(keychain, 'identity', lambda args: b'-----BEGIN CERTIFICATE-----\n-----BEGIN CERTIFICATE-----\n', {}, now)

    def test_stable_workflow_follows_the_matrix(self):
        workflow = (ROOT / '.github/workflows/macos-stable.yml').read_text()
        self.assertIn('macos-stable-matrix.py route', workflow)
        self.assertIn("needs.plan.outputs.intent == 'release'", workflow)
        self.assertIn('candidate', workflow)
        self.assertEqual(workflow.count('contents: write'), 1)
        self.assertIn('macos-validated-stable-', workflow)
        self.assertIn("inputs.operation != 'stage'", workflow)
        ad_hoc = workflow.split('  package-ad-hoc:', 1)[1].split('  acceptance:', 1)[0]
        self.assertNotIn('AEGIS_MACOS_DEVELOPER_ID', ad_hoc)
        self.assertNotIn('environment:', ad_hoc)
        self.assertNotIn('notary', ad_hoc)
        self.assertIn("inputs.operation == 'ad-hoc'", workflow)

    def test_ad_hoc_sign_plan_uses_no_certificate(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory) / 'Aegis Browser.app'
            (app / 'Contents').mkdir(parents=True)
            commands = pkg.packager.sign_plan(app, '-', '', False, None)
            signed = [command for command in commands if '--sign' in command]
            self.assertTrue(signed)
            self.assertTrue(all(command[command.index('--sign') + 1] == '-' for command in signed))
            self.assertNotIn('Developer ID', '\n'.join(' '.join(command) for command in commands))
