import hashlib
import importlib.util
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import zipfile
from contextlib import nullcontext


spec = importlib.util.spec_from_file_location(
    'development_verification', Path(__file__).with_name('ios-development-verification.py'))
verification = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verification)


class DevelopmentVerificationTests(unittest.TestCase):
    def test_context_requires_first_exact_canonical_release_runner_dispatch(self):
        source = 'a' * 40
        env = dict(GITHUB_ACTIONS='true', GITHUB_REPOSITORY_ID='1348409663',
                   GITHUB_WORKFLOW_REF=verification.WORKFLOW_REF, GITHUB_REF='refs/heads/main',
                   GITHUB_JOB='verify', GITHUB_EVENT_NAME='workflow_dispatch', GITHUB_RUN_ATTEMPT='1', GITHUB_RUN_ID='100',
                   RUNNER_ENVIRONMENT='self-hosted', RUNNER_OS='macOS', RUNNER_ARCH='ARM64',
                   GITHUB_SHA=source, APPROVED_SOURCE_SHA=source, VERIFICATION_CONFIGURATION_SHA256='b' * 64)
        verification.require_context(env)
        for key, value in {
            'GITHUB_REPOSITORY_ID': '1', 'GITHUB_WORKFLOW_REF': 'another workflow',
            'GITHUB_REF': 'refs/heads/develop', 'GITHUB_JOB': 'other',
            'GITHUB_EVENT_NAME': 'pull_request', 'GITHUB_RUN_ATTEMPT': '2', 'GITHUB_RUN_ID': '../file',
            'RUNNER_ENVIRONMENT': 'github-hosted', 'RUNNER_OS': 'Linux', 'RUNNER_ARCH': 'X64',
            'APPROVED_SOURCE_SHA': 'c' * 40, 'VERIFICATION_CONFIGURATION_SHA256': 'bad',
        }.items():
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'first dispatch'):
                verification.require_context(dict(env, **{key: value}))

    def test_runner_passes_only_development_inputs_and_rejects_configuration_drift(self):
        source = 'a' * 40
        configuration = json.dumps({'team': 'ABCDEFGHIJ'}).encode()
        digest = hashlib.sha256(configuration).hexdigest()
        env = dict(GITHUB_SHA=source, VERIFICATION_CONFIGURATION_SHA256=digest,
                   VERIFICATION_VERSION='1.1.0', VERIFICATION_BUILD='16', PATH='/test/bin',
                   RUNNER_TRACKING_ID='job', https_proxy='https://private-proxy.invalid',
                   GITHUB_TOKEN='example', AEGIS_ASC_KEY_BASE64='example',
                   AEGIS_IOS_DISTRIBUTION_P12_BASE64='example', AEGIS_IOS_ALPHA_NODES_BASE64='example')
        native = SimpleNamespace(source=lambda: {'sha': source}, native_session=nullcontext, run=Mock())
        archive = SimpleNamespace(engine=lambda: native, create=Mock())
        signing = SimpleNamespace(read_regular=Mock(side_effect=[configuration, b'firebase']))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            scratch = root / 'scratch'
            scratch.mkdir()
            for name in ('SourcePackages', 'PackageCache', 'ModuleCache'):
                (root / name).mkdir()
            job = SimpleNamespace(path=scratch, identity=(1, 2), clean=Mock(return_value=True))
            supervisor = SimpleNamespace(JobScratch=Mock(return_value=job),
                                         directory_identity=Mock(return_value=job.identity))
            runtime = SimpleNamespace(supervised_runner=lambda *_: native.run, defer_signals=nullcontext)
            with patch.object(verification, 'load_module', side_effect=[archive, signing, supervisor, runtime, archive, signing]):
                verification.verify(root, env, config_dir=root)
                args, kwargs = archive.create.call_args
                self.assertEqual(args[:5], (root / 'Development', '1.1.0', '16', 'ABCDEFGHIJ', 'alpha'))
                self.assertEqual(kwargs, {'verification_configuration': digest, 'native': native, 'scratch': scratch})
                self.assertEqual(args[5], dict(PATH=str(scratch / 'GoToolchain/go/bin') + ':/test/bin',
                                              TMPDIR=str(scratch / 'tmp'), GOTMPDIR=str(scratch / 'tmp'), GIT_TERMINAL_PROMPT='0',
                                              GOPATH=str(scratch / 'Go'), GOCACHE=str(scratch / 'GoCache'),
                                              GOMODCACHE=str(scratch / 'GoModuleCache'),
                                              CLANG_MODULE_CACHE_PATH=str(scratch / 'ModuleCache'), RUNNER_TRACKING_ID='job',
                                              https_proxy='https://private-proxy.invalid',
                                              AEGIS_IOS_FIREBASE_DEV_PLIST_BASE64='ZmlyZWJhc2U='))
                self.assertEqual(native.run.call_args.args[-2:],
                                 (str(root / 'Source/apps/ios/EmbeddedCore/embedded-core-lock.json'),
                                  str(scratch / 'GoToolchain')))
                self.assertTrue((scratch / 'PackageCache').is_dir())
                job.clean.assert_called_once_with()
                signing.read_regular.side_effect = [configuration]
                with self.assertRaisesRegex(ValueError, 'configuration does not match'):
                    verification.verify(root, dict(env, VERIFICATION_CONFIGURATION_SHA256='b' * 64), config_dir=root)
                self.assertEqual(archive.create.call_count, 1)

    def test_cleanup_targets_only_the_verified_job_module_cache(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            scratch = root / 'scratch'
            scratch.mkdir()
            modules = scratch / 'GoModuleCache'
            modules.mkdir()
            job = SimpleNamespace(path=scratch, identity=(1, 2), clean=Mock(return_value=True))
            supervisor = SimpleNamespace(directory_identity=Mock(return_value=job.identity))
            native = SimpleNamespace(run=Mock())
            verification.clean_scratch(job, supervisor, native, root)
            self.assertEqual(native.run.call_args.args, (str(scratch / 'GoToolchain/go/bin/go'), 'clean', '-modcache'))
            self.assertEqual(native.run.call_args.kwargs['env']['GOMODCACHE'], str(modules))
            self.assertFalse(native.run.call_args.kwargs['cancel_on_signal'])
            job.clean.assert_called_once_with()
            supervisor.directory_identity.return_value = (1, 3)
            with self.assertRaisesRegex(ValueError, 'scratch identity changed'):
                verification.clean_scratch(job, supervisor, native, root)
            job.clean.assert_called_once_with()

    def test_bootstrap_subprocess_and_preallocation_failure_details_stay_local(self):
        with tempfile.TemporaryDirectory() as directory:
            log = Path(directory) / 'startup.log'
            fixture = '''
import importlib.util
import os
from pathlib import Path
import sys
spec = importlib.util.spec_from_file_location('isolated_driver', sys.argv[1])
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
os.environ['GITHUB_RUN_ID'] = '100'
driver.require_context = lambda _environment: None
driver.open_diagnostics = lambda _run: os.open(sys.argv[2], os.O_CREAT | os.O_WRONLY, 0o600)
def broken(_path):
    os.write(2, b'private storage helper diagnosis')
    raise ValueError('private storage admission failure')
driver.load_module = broken
sys.exit(driver.main())
'''
            result = subprocess.run([sys.executable, '-I', '-B', '-c', fixture, str(Path(verification.__file__)), str(log)],
                                    capture_output=True, text=True, timeout=10)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stderr, '')
            self.assertEqual(result.stdout.strip(),
                             'Development signing verification failed. Diagnostics remain on the runner.')
            self.assertIn('private storage helper diagnosis', log.read_text())
            self.assertIn('ValueError: private storage admission failure', log.read_text())

    def test_export_pins_development_signing_without_provisioning_or_upload(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            evidence = {'style': 'manual', 'certificateSha1': 'A' * 40, 'profiles': {
                'com.gcsa.aegis': {'uuid': 'app'},
                'com.gcsa.aegis.safari': {'uuid': 'safari'},
                'com.gcsa.aegis.share': {'uuid': 'share'},
            }}
            exported = root / 'export' / 'Aegis.ipa'
            def run(*arguments, **_options):
                if arguments[0] == '/usr/bin/xcodebuild':
                    exported.parent.mkdir()
                    with zipfile.ZipFile(exported, 'x') as archive:
                        archive.writestr('Payload/Aegis.app/fake', 'data')
            signing = SimpleNamespace(validate_evidence=Mock(), verify_bundles=Mock())
            structure = SimpleNamespace(verify=Mock())
            safety = SimpleNamespace(require_safe_ipa=Mock())
            hash_reader = SimpleNamespace(digest=lambda _ipa: 'local-sha256')
            native = SimpleNamespace(run=Mock(side_effect=run), no_distribution_identity=Mock(),
                                     module=Mock(side_effect=[signing, safety, structure, hash_reader]))
            ipa_digest = verification.export_ipa(root / 'Archive', root, '1.1.0', '16', 'ABCDEFGHIJ', 'alpha',
                                                 evidence, native, {})
            self.assertEqual(ipa_digest, 'local-sha256')
            options = plistlib.loads((root / 'development-export-options.plist').read_bytes())
            self.assertEqual(options['method'], 'debugging')
            self.assertEqual(options['destination'], 'export')
            self.assertEqual(options['signingStyle'], 'manual')
            self.assertEqual(options['signingCertificate'], 'A' * 40)
            self.assertEqual(options['provisioningProfiles'], {
                'com.gcsa.aegis': 'app', 'com.gcsa.aegis.safari': 'safari', 'com.gcsa.aegis.share': 'share'})
            self.assertEqual(native.run.call_args_list[0].args, (
                '/usr/bin/xcodebuild', '-exportArchive', '-archivePath', str(root / 'Archive'),
                '-exportPath', str(root / 'export'), '-exportOptionsPlist', str(root / 'development-export-options.plist')))
            self.assertEqual(native.run.call_args_list[1].args[:4],
                             ('/usr/bin/codesign', '--verify', '--deep', '--strict'))
            native.no_distribution_identity.assert_called_once_with()
            structure.verify.assert_called_once_with(exported, '1.1.0', '16', 'alpha')
            signing.verify_bundles.assert_called_once()
