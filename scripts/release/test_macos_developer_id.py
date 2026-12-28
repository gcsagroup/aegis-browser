#!/usr/bin/env python3
import importlib.util
import base64
import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('macos_developer_id', Path(__file__).with_name('macos-developer-id.py'))
signing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(signing)

FIXTURE_SHA1 = hashlib.sha1(base64.b64decode('MIIB')).hexdigest().upper()


class DeveloperIdTests(unittest.TestCase):
    @patch.object(signing, 'DEVELOPER_ID_SHA1', FIXTURE_SHA1)
    def test_keychain_unlock_lifetime_covers_the_admitted_build_and_cleanup_stays_local(self):
        for seconds in ('3600', '21600', '24000'):
            with self.subTest(seconds=seconds), tempfile.TemporaryDirectory() as directory:
                root = Path(directory).resolve()
                env = {'GITHUB_ACTIONS': 'true', 'RUNNER_ENVIRONMENT': 'self-hosted', 'RUNNER_OS': 'macOS',
                       'RUNNER_TEMP': str(root), 'AEGIS_MACOS_SIGNING_KEYCHAIN_TIMEOUT_SECONDS': seconds,
                       'AEGIS_MACOS_DEVELOPER_ID_P12_BASE64': base64.b64encode(b'\x30\x82fixture').decode(),
                       'AEGIS_MACOS_DEVELOPER_ID_P12_PASSWORD': 'fixture-password'}
                calls = []

                def runner(args):
                    calls.append(args)
                    if args[1] == 'create-keychain':
                        Path(args[-1]).touch()
                    if args[1] == 'delete-keychain':
                        Path(args[-1]).unlink()
                    if args[1] == 'find-identity':
                        return f'1) {FIXTURE_SHA1} "Developer ID Application: GCSA (R3JK7R29AC)"\n'.encode()
                    if args[1] == 'find-certificate':
                        return b'-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'
                    if args[0] == 'openssl':
                        return b'notAfter=Jan  1 00:00:00 2099 GMT\n'
                    return b''

                signing.setup(env, runner)
                settings = next(args for args in calls if args[1] == 'set-keychain-settings')
                self.assertEqual(settings[2:4], ['-lut', seconds])
                self.assertFalse(any('list-keychains' in args for args in calls))
                self.assertFalse((root / 'aegis-macos-developer-id/developer-id.p12').exists())
                signing.cleanup(env, runner)
                self.assertFalse((root / 'aegis-macos-developer-id').exists())
                for invalid in ('0', '3599', '24001', 'infinite'):
                    env['AEGIS_MACOS_SIGNING_KEYCHAIN_TIMEOUT_SECONDS'] = invalid
                    with self.assertRaisesRegex(signing.SigningError, 'timeout'):
                        signing.setup(env, runner)
                    self.assertFalse((root / 'aegis-macos-developer-id').exists())

    def test_host_must_be_self_hosted_macos_actions(self):
        signing.check_host({'GITHUB_ACTIONS': 'true', 'RUNNER_ENVIRONMENT': 'self-hosted', 'RUNNER_OS': 'macOS'})
        with self.assertRaises(signing.SigningError):
            signing.check_host({'GITHUB_ACTIONS': 'true', 'RUNNER_ENVIRONMENT': 'github-hosted', 'RUNNER_OS': 'macOS'})

    def test_only_pinned_developer_id_is_selected_even_with_same_team_and_name(self):
        name = f'Developer ID Application: GCSA ({signing.DEVELOPER_ID_TEAM})'
        text = f'1) {signing.DEVELOPER_ID_SHA1.lower()} "{name}"\n'
        other = f'2) {"A" * 40} "{name}"\n'
        for listing in (text, text + other, other + text):
            self.assertEqual(signing.developer_id(listing, signing.DEVELOPER_ID_TEAM),
                             (signing.DEVELOPER_ID_SHA1, name))
        for listing, team in ((other, ''), (text + text, ''), (text, 'AAAAAAAAAA'),
                              (text.replace(signing.DEVELOPER_ID_TEAM, 'AAAAAAAAAA'), '')):
            with self.subTest(listing=listing, team=team), self.assertRaises(signing.SigningError):
                signing.developer_id(listing, team)

    def test_protected_hosted_job_uses_job_scoped_keychain(self):
        env = {'GITHUB_ACTIONS': 'true', 'RUNNER_ENVIRONMENT': 'github-hosted', 'RUNNER_OS': 'macOS',
               'GITHUB_WORKFLOW_REF': 'gcsagroup/aegis-browser/.github/workflows/macos-stable.yml@refs/heads/main',
               'GITHUB_REF_PROTECTED': 'true', 'GITHUB_EVENT_NAME': 'push'}
        signing.check_host(env)
        with self.assertRaisesRegex(signing.SigningError, '自托管'):
            signing.setup(dict(env, AEGIS_MACOS_RELEASE_KEYCHAIN='/tmp/release.keychain-db'),
                          lambda _: self.fail('不应访问任何钥匙串'))

    def test_build_uses_the_admitted_identity_and_rejects_revocation_and_wrong_team(self):
        with tempfile.TemporaryDirectory() as directory:
            keychain = Path(directory, 'release.keychain-db')
            keychain.touch()
            name = 'Developer ID Application: GCSA (R3JK7R29AC)'
            fingerprint = signing.DEVELOPER_ID_SHA1
            env = {'AEGIS_MACOS_DEVELOPER_ID': name, 'AEGIS_MACOS_SIGNING_KEYCHAIN': str(keychain),
                   'GITHUB_REPOSITORY': 'gcsagroup/aegis-browser'}

            def listing(subject, status=''):
                def runner(args):
                    self.assertEqual(args[-1], str(keychain))
                    return f'  1) {fingerprint} "{subject}"{status}\n'.encode()
                return runner

            self.assertEqual(signing.build_fingerprint(env, listing(name)), fingerprint)
            with self.assertRaises(signing.SigningError):
                signing.build_fingerprint(env, listing(name, ' (CSSMERR_TP_CERT_REVOKED)'))
            other = name.replace('R3JK7R29AC', 'AAAAAAAAAA')
            with self.assertRaises(signing.SigningError):
                signing.build_fingerprint(dict(env, AEGIS_MACOS_DEVELOPER_ID=other), listing(other))
            with self.assertRaises(signing.SigningError):
                signing.build_fingerprint(env, listing(name.replace('GCSA', 'Different')))

    def test_rejects_non_pkcs12_payload(self):
        with self.assertRaises(signing.SigningError):
            signing.decode_p12('bm90LWEjZXJ0')

    @patch.object(signing, 'DEVELOPER_ID_SHA1', FIXTURE_SHA1)
    def test_preconfigured_release_keychain_is_only_queried_and_survives_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            keychain = root / 'GCSA Release.keychain-db'
            keychain.write_bytes(b'fixture')
            env = {'GITHUB_ACTIONS': 'true', 'RUNNER_ENVIRONMENT': 'self-hosted', 'RUNNER_OS': 'macOS',
                   'RUNNER_TEMP': str(root / 'job'), 'GITHUB_OUTPUT': str(root / 'output'),
                   'GITHUB_REPOSITORY': 'gcsagroup/aegis-browser', 'AEGIS_MACOS_RELEASE_KEYCHAIN': str(keychain)}
            name = 'Developer ID Application: GCSA (R3JK7R29AC)'
            fingerprint = signing.DEVELOPER_ID_SHA1
            def runner(args):
                if args[0] == 'openssl':
                    self.assertEqual(Path(args[-1]).read_bytes(), b'-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n')
                    return b'notAfter=Jan  1 00:00:00 2099 GMT\n'
                if args[1] == 'find-certificate':
                    self.assertIn('-a', args)
                    return (b'-----BEGIN CERTIFICATE-----\nMIIC\n-----END CERTIFICATE-----\n'
                            b'-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n')
                self.assertEqual(args, ['security', 'find-identity', '-v', '-p', 'codesigning', str(keychain)])
                return f'  1) {fingerprint} "{name}"\n'.encode()

            self.assertEqual(signing.setup(env, runner), {'identity': name, 'keychain': str(keychain), 'fingerprint': fingerprint})
            self.assertIn(f'fingerprint={fingerprint}\n', (root / 'output').read_text())
            signing.cleanup(env, runner)
            self.assertEqual(keychain.read_bytes(), b'fixture')
            self.assertFalse((root / 'job').exists())
            env.update(AEGIS_MACOS_DEVELOPER_ID=name, AEGIS_MACOS_SIGNING_KEYCHAIN=str(keychain),
                       AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT='B' * 40)
            with self.assertRaisesRegex(signing.SigningError, '指纹'):
                signing.build_fingerprint(env, runner)
            env['AEGIS_MACOS_RELEASE_KEYCHAIN'] = str(root / 'missing.keychain-db')
            with self.assertRaisesRegex(signing.SigningError, '钥匙串'):
                signing.setup(env, runner)


if __name__ == '__main__':
    unittest.main()
