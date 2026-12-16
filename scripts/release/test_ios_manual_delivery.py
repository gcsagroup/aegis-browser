"""Offline fixture for the real archive claim, private handoff and durable upload gate."""
import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, redirect_stdout
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
import zipfile

from product_delivery import Records
from test_ios_action import action
from test_product_delivery import FakeGitHub

beta, durable = action.recovery, action.durable
SOURCE = dict(sha='a' * 40, tree='b' * 40)
CATALOGUE = 'c' * 64
VERSION = '1.1.0'
TEAM = 'TEST1234AA'
CERTIFICATE = '0' * 40
PROFILES = {app: 'Fixture ' + app for app in beta.PROFILE_APPS}
SIGNING_SHA = beta.signing_identity_digest(TEAM, CERTIFICATE, PROFILES)
FIREBASE_IDENTITIES = json.loads((action.ROOT / 'apps/ios/Firebase/identities.json').read_text())


def firebase_fixture(tier, **overrides):
    identity = FIREBASE_IDENTITIES[tier]
    return plistlib.dumps(dict(BUNDLE_ID='com.gcsa.aegis', PROJECT_ID=identity['project'],
                               GOOGLE_APP_ID=identity['app'], GCM_SENDER_ID=identity['app'].split(':')[1],
                               API_KEY='offline-release-fixture') | overrides)


FIREBASE_ENV = {f'AEGIS_IOS_FIREBASE_{tier.upper()}_PLIST_BASE64': base64.b64encode(firebase_fixture(tier)).decode('ascii')
                for tier in FIREBASE_IDENTITIES}
ARCHIVE_ENV = dict(FIREBASE_ENV, AEGIS_LINK_PRODUCTION_PORTAL='https://link.example.com')
ARCHIVE_SETTINGS_SHA = {profile: beta.archive_settings_digest(profile, ARCHIVE_ENV) for profile in ('alpha', 'beta', 'release')}


class WorkflowApi(FakeGitHub):
    def __init__(self):
        super().__init__()
        self.runs = {}
        self.jobs = {}
        self.artifacts = {}
        self.attempt_runs = {}
        self.attempt_jobs = {}

    def request(self, path, payload=None, missing=False):
        if path == '':
            return {'id': durable.REPOSITORY_ID}
        if path.startswith('actions/workflows/'):
            return {'workflow_runs': list(self.runs.values()) if 'ios-delivery.yml' in path else []}
        if path.startswith('actions/runs/'):
            parts = path.split('/')
            run_id = int(parts[2])
            coordinate = (run_id, int(parts[4])) if len(parts) > 4 and parts[3] == 'attempts' else None
            if '/jobs?' in path:
                rows = self.attempt_jobs.get(coordinate, self.jobs[run_id])
                return deepcopy(dict(total_count=len(rows), jobs=rows))
            if '/artifacts?' in path:
                rows = self.artifacts.get(run_id, [])
                return deepcopy(dict(total_count=len(rows), artifacts=rows))
            return deepcopy(self.attempt_runs.get(coordinate, self.runs[run_id]))
        return super().request(path, payload, missing)


class LocalTransferProofTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name).resolve()
        home = patch.object(Path, 'home', return_value=self.home)
        home.start()
        self.addCleanup(home.stop)
        self.root = self.home / '.local/share/aegis-ios-manual-delivery'
        self.root.mkdir(parents=True, mode=0o700)
        marker = self.root / 'host-id'
        marker.write_text('a' * 64)
        marker.chmod(0o600)
        self.host = beta.signing_marker_digest(self.root)
        self.attempt = self.root / VERSION / '37' / '20261205T000000Z-run3701-1'
        self.directory = self.attempt.parent

    def check(self, **options):
        return beta.check_local_transfer(self.host, str(self.attempt.relative_to(self.root)), **options)

    def test_requires_existing_physical_version_and_build_directory(self):
        with self.assertRaises(FileNotFoundError):
            self.check()
        self.directory.parent.mkdir()
        with self.assertRaises(FileNotFoundError):
            self.check()
        self.directory.touch()
        with self.assertRaises(NotADirectoryError):
            self.check()
        self.directory.unlink()
        target = self.home / 'aliased-version'
        (target / self.directory.name).mkdir(parents=True, mode=0o700)
        self.directory.symlink_to(target / self.directory.name, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, 'aliased'):
            self.check()
        self.directory.unlink()
        self.directory.parent.rmdir()
        self.directory.parent.symlink_to(target, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, 'aliased'):
            self.check()

    def test_requires_owner_only_readable_build_directory(self):
        self.directory.mkdir(parents=True, mode=0o700)
        for mode, error in ((0o755, ValueError), (0o300, (PermissionError, ValueError)), (0o600, (PermissionError, ValueError))):
            with self.subTest(mode=oct(mode)):
                self.directory.chmod(mode)
                try:
                    with self.assertRaises(error):
                        self.check()
                finally:
                    self.directory.chmod(0o700)
        acl_entries = beta.acl_entries
        with patch.object(beta, 'acl_entries', side_effect=lambda path: ['fixture ACL'] if path == self.directory else acl_entries(path)):
            with self.assertRaisesRegex(ValueError, 'owner-only'):
                self.check()

    def test_distinguishes_missing_entries_from_inspection_errors(self):
        self.directory.mkdir(parents=True, mode=0o700)
        identity = self.check()
        self.assertEqual(self.check(expected_directory=identity), identity)
        original_stat = os.stat

        def blocked(path, *args, **options):
            if path == self.attempt.name and options.get('dir_fd') is not None:
                raise PermissionError('fixture entry inspection failed')
            return original_stat(path, *args, **options)

        with patch.object(os, 'stat', side_effect=blocked), self.assertRaisesRegex(PermissionError, 'entry inspection failed'):
            self.check(expected_directory=identity)

    def test_rejects_directory_replaced_during_inspection(self):
        self.directory.mkdir(parents=True, mode=0o700)
        real_stat = os.stat

        def replace(path, *args, **options):
            if path == self.attempt.name and options.get('dir_fd') is not None:
                self.directory.rename(self.directory.with_name('moved-build'))
                self.directory.mkdir(mode=0o700)
            return real_stat(path, *args, **options)

        with patch.object(os, 'stat', side_effect=replace), self.assertRaisesRegex(ValueError, 'changed during transfer inspection'):
            self.check()

    def test_local_transfer_cli_rejects_directory_replaced_after_authorization(self):
        self.directory.mkdir(parents=True, mode=0o700)
        proof = json.dumps(dict(host_sha256=self.host, original_archive=str(self.attempt.relative_to(self.root)),
                                original_directory=self.check()))
        self.directory.rename(self.directory.with_name('moved-build'))
        self.directory.mkdir(mode=0o700)
        with (patch.object(sys, 'argv', ['ios-durable.py', 'upload-check-local', '--local-proof', proof]),
              self.assertRaisesRegex(ValueError, 'replaced before transfer')):
            durable.main()

    def test_late_final_and_pending_exports_fail_local_proof(self):
        self.directory.mkdir(parents=True, mode=0o700)
        identity = self.check()
        self.attempt.symlink_to(self.home / 'missing-attempt', target_is_directory=True)
        with self.assertRaisesRegex(ValueError, 'original export appeared'):
            self.check(expected_directory=identity)
        self.attempt.unlink()
        pending = self.attempt.with_suffix('.pending')
        pending.mkdir(mode=0o700)
        self.assertEqual(self.check(expected_directory=identity), identity)
        export = pending / 'export'
        export.mkdir(mode=0o700)
        (export / 'late.ipa').touch()
        with self.assertRaisesRegex(ValueError, 'original export appeared'):
            self.check(expected_directory=identity)


class RecoveryFixture(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name).resolve()
        self.runner_temp = self.home / 'runner-temp'
        self.runner_temp.mkdir(mode=0o700)
        self.host_store = self.home / '.local/share/aegis-ios-manual-delivery'
        self.profile, self.kind = 'alpha', 'standard'
        self.api = WorkflowApi()
        self.records = Records(self.api, durable.REPOSITORY_ID, durable.APPLICATION)
        self.compile_calls = []
        self.transport_calls = []
        self.verifier_calls = []
        self.verifier_scratch = []
        self.output_path = self.home / 'outputs'

    def add_run(self, run_id, *, recovery=False, completed=False, build='37'):
        repo = {'id': durable.REPOSITORY_ID}
        operation = beta.RECOVERY if recovery else beta.PRIMARY
        self.api.runs[run_id] = dict(id=run_id, run_attempt=1, run_number=run_id, head_sha=SOURCE['sha'],
                                     repository=repo, head_repository=repo, head_branch='main',
                                     path='.github/workflows/ios-delivery.yml', event='workflow_dispatch',
                                     display_title=f'iOS Delivery {operation} {VERSION}({build})',
                                     status='completed' if completed else 'in_progress')
        common = dict(run_id=run_id, run_attempt=1, head_sha=SOURCE['sha'], status='completed')
        self.api.jobs[run_id] = [
            dict(common, id=run_id * 10 + 1, name=beta.PRODUCERS[self.kind], runner_name='fixture-mac',
                 conclusion='failure', steps=[dict(name=beta.ARCHIVE_STEPS[self.kind], started_at='2026-12-05T00:00:00Z')]),
            dict(common, id=run_id * 10 + 2, name=beta.STORES[self.kind], conclusion='skipped', steps=[]),
        ]

    def apple(self, build, **changes):
        return dict(version=VERSION, build=build, appId=durable.APPLICATION, buildId=None,
                    processingState='NOT_FOUND', uploads=[], observedAt=datetime.now(timezone.utc).isoformat(),
                    expired=None, buildAudienceType=None, internalState=None) | changes

    def delivery(self, run_id, *, origin=None, build='37'):
        return beta.Delivery(self.records, VERSION, build, SOURCE, str(run_id), 'fixture-mac',
                             self.host_store, str(origin) if origin else None, profile=self.profile, kind=self.kind)

    @contextmanager
    def context(self, run_id, *, build='37', origin=None, apple=None, manifest='', stage='package'):
        run = f'ios-gh-{run_id}-1'
        env = dict(GITHUB_REPOSITORY=durable.REPOSITORY, GITHUB_RUN_ID=str(run_id), GITHUB_RUN_ATTEMPT='1',
                   GITHUB_SHA=SOURCE['sha'],
                   GITHUB_REF='refs/heads/main', GITHUB_EVENT_NAME='workflow_dispatch',
                   RELEASE_RUN_ID=run, RUNNER_ENVIRONMENT='self-hosted', RUNNER_OS='macOS', RUNNER_NAME='fixture-mac',
                   RUNNER_TEMP=str(self.runner_temp),
                   RELEASE_SIGNING_RUNNER_NAME='fixture-mac',
                   RELEASE_RECOVERABLE='true', RELEASE_RECOVERY_KIND=self.kind, RELEASE_SIGNING_MODE='manual',
                   AEGIS_APPLE_TEAM_ID=TEAM, AEGIS_IOS_CERT_SHA1=CERTIFICATE, AEGIS_IOS_PROFILES=json.dumps(PROFILES),
                   **ARCHIVE_ENV,
                   AEGIS_IOS_BETA_TEST_NODE_ENABLED=str(self.kind == 'external-beta').lower(),
                   AEGIS_IOS_EXTERNAL_BETA=str(self.kind == 'external-beta').lower(),
                   AEGIS_IOS_ALPHA_NODES_ENABLED=str(self.kind in beta.ALPHA_KINDS).lower(),
                   AEGIS_IOS_ALPHA_PRESETS_ENABLED=str(self.kind == 'private-alpha-presets').lower(),
                   GITHUB_ACTIONS='true', GITHUB_WORKFLOW_REF='gcsagroup/aegis-browser/.github/workflows/ios-delivery.yml@refs/heads/main',
                   DELIVERY_MODE='simple', RELEASE_PROFILE=self.profile, RELEASE_VERSION=VERSION,
                   RELEASE_BUILD=build, RELEASE_DESTINATION='testflight',
                   RELEASE_OPERATION='recover-delivery' if origin else 'package-upload',
                   RELEASE_ORIGINAL_RUN_ID=str(origin or ''), RELEASE_MANIFEST_SHA256=manifest,
                   RELEASE_RECOVERY_APPLE=json.dumps(apple or self.apple(build)), RELEASE_STAGE=stage,
                   GITHUB_OUTPUT=str(self.output_path))
        workspace = self.home / 'workspace' / run
        self.output_path.write_text('')
        with (patch.dict(os.environ, env, clear=True), patch.object(action.Path, 'home', return_value=self.home),
              patch.object(action, 'directory', return_value=workspace),
              patch.object(action, 'source', return_value=tuple(SOURCE.values())),
              patch.object(durable, 'records', return_value=self.records),
              patch.object(action, 'api', side_effect=self.api.request),
              patch.object(action, 'run', side_effect=self.fixture_command),
              patch.object(action, 'export'), patch.object(action, 'receipt')):
            yield workspace

    def fixture_command(self, *command, **options):
        parts = list(map(str, command))
        if parts[0].endswith('/release'):
            self.assertEqual(parts[1:3], ['ios', 'package'])
            self.assertIn(os.environ['RELEASE_BUILD'], parts)
            self.compile_calls.append(parts)
            export = Path(options['environment']['AEGIS_IOS_MANUAL_ARCHIVE_DIR'])
            self.assertEqual(Path(options['environment']['TMPDIR']), export.parent / 'tmp')
            self.write_export(export, os.environ['RELEASE_BUILD'])
            return
        if 'digest-external' in parts:
            return CATALOGUE
        if parts[0] == 'node':
            self.assertEqual(parts[2:], ['--sha', SOURCE['sha']])
            return
        self.assertTrue(any(Path(part).name in {'verify-signed-ios.py', 'verify-ios-dsyms.py', 'private-beta-inputs.py'}
                            for part in parts), parts)
        if Path(parts[1]).name in {'verify-signed-ios.py', 'verify-ios-dsyms.py'}:
            scratch = Path(options['environment']['TMPDIR'])
            self.assertEqual(scratch.parent, self.runner_temp)
            self.assertEqual(scratch.stat().st_mode & 0o777, 0o700)
            self.verifier_scratch.append(scratch)
        self.verifier_calls.append(parts)

    def write_export(self, path, build, *, app_settings=None, registration=None):
        path.mkdir(mode=0o700)
        stem = f'Aegis-{self.profile}-{VERSION}-{build}-ios'
        assets = []
        signed = io.BytesIO()
        app = dict(CFBundleIdentifier='com.gcsa.aegis', AegisReleaseProfile=self.profile, AegisFirebaseChannel=self.profile,
                   AegisLinkPortal=ARCHIVE_ENV['AEGIS_LINK_PRODUCTION_PORTAL'])
        with zipfile.ZipFile(signed, 'w') as archive:
            archive.writestr('Payload/Aegis.app/Info.plist', plistlib.dumps(app | (app_settings or {})))
            tier = 'prod' if self.profile == 'release' else 'dev'
            archive.writestr('Payload/Aegis.app/AegisFirebase.plist', firebase_fixture(tier) if registration is None else registration)
        for name, raw in ((stem + '.ipa', signed.getvalue()), (stem + '.app.dSYM.zip', b'fixture dSYM')):
            asset = path / name
            asset.write_bytes(raw)
            assets.append(dict(name=name, sha256=action.transport.digest(asset), size=len(raw)))
        manifest = dict(repository=durable.REPOSITORY, applicationId='com.gcsa.aegis', platform='ios', format='ipa',
                        profile=self.profile, version=VERSION, build=build, source=dict(SOURCE, dirty=False), assets=assets,
                        details=dict(signing='app-store-export', signingMode='manual',
                                     privateBetaTestNode=self.kind == 'external-beta', externalBetaNodes=self.kind == 'external-beta',
                                     privateAlphaNodes=self.kind in beta.ALPHA_KINDS,
                                     privateAlphaPresets=self.kind == 'private-alpha-presets',
                                     testFlightInternalTestingOnly=self.profile == 'alpha',
                                     recoveryInputSha256=self.input_digest, appleTeamId=TEAM,
                                     certificateSha1=CERTIFICATE, provisioningProfiles=PROFILES))
        target = path / 'ios-manifest.json'
        target.write_text(json.dumps(manifest))
        (path / 'ios-manifest.json.sha256').write_text(action.transport.digest(target) + '  ios-manifest.json\n')

    def durable_cli(self, operation, *arguments):
        with patch.object(sys, 'argv', ['ios-durable.py', operation, *arguments]):
            durable.main(action=action)

    def publish_fixture(self, root, *, lose_receipt=False, before_local_check=None, after_transport=None, before_result=None):
        """Use the real durable CLI on both sides of the fake Apple send."""
        params = action.manual_upload_parameters()
        manifest_path = root / 'ios-manifest.json'
        manifest = json.loads(manifest_path.read_text())
        intent = {key: manifest[key] for key in ('platform', 'applicationId', 'version', 'build', 'profile', 'format')}
        intent.update(operation='apple-upload', manifestSha256=action.transport.digest(manifest_path), parameters=params)
        (root / 'apple-upload-started.json').write_text(json.dumps(dict(intent, startedAt='fixture', outcome='unknown')))
        self.durable_cli('upload-start', '--directory', str(root))
        local_check = io.StringIO()
        with redirect_stdout(local_check):
            self.durable_cli('upload-authorize', '--directory', str(root))
        proof = local_check.getvalue().strip()
        if before_local_check is not None:
            before_local_check()
        self.durable_cli('upload-check-local', '--local-proof', proof)
        ipa = next(root.glob('*.ipa'))
        with tempfile.TemporaryDirectory(prefix=f"aegis-ios-asc-{os.environ['RELEASE_RUN_ID']}-", dir=self.runner_temp) as temp:
            snapshot = Path(temp) / ipa.name
            snapshot.write_bytes(ipa.read_bytes())
            snapshot.chmod(0o400)
            self.transport_calls.append((os.environ['GITHUB_RUN_ID'], action.transport.digest(snapshot), snapshot.read_bytes()))
            if after_transport is not None:
                after_transport()
            if lose_receipt:
                raise ConnectionError('transport response lost')
            result = dict(intent=intent, result=dict(status='uploaded_processing_unverified'), completedAt='fixture')
            (root / 'apple-upload-result.json').write_text(json.dumps(result))
            if before_result is not None:
                before_result(snapshot)
            self.durable_cli('upload-result', '--directory', str(root), '--uploaded-ipa', str(snapshot))

    @property
    def input_digest(self):
        return None if self.kind == 'standard' else CATALOGUE

    def scenario_archive_failure_two_recovery_claims_compile_same_build_once(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.reserve(original, self.input_digest)  # Xcode failed before creating an export.
        self.api.jobs[3701][1].update(conclusion='cancelled', runner_id=None, runner_name=None)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)
        self.add_run(3703, recovery=True)
        barrier = threading.Barrier(2)

        def claim(run_id):
            delivery = self.delivery(run_id, origin=3701)
            try:
                value = self.reserve(delivery, self.input_digest, lambda _: barrier.wait(timeout=5))
            except ValueError:
                return None
            self.compile_calls.append(value)
            self.write_export(delivery.pending(value) / 'export', value['build'])
            return value

        with ThreadPoolExecutor(max_workers=2) as pool:
            winners = [owner for owner in pool.map(claim, (3702, 3703)) if owner]
        self.assertEqual(len(winners), 1)
        self.assertEqual(len(self.compile_calls), 1)
        self.assertEqual(winners[0]['build'], '37')
        self.assertEqual(self.records.read('archive-recovery', original.key), winners[0])
        self.assertEqual(self.records.read('export-start', original.key)['run_id'], '3701')
        self.assertRegex(original.attempt(winners[0]).name, r'^\d{8}T\d{6}Z-run370[23]-1$')
        self.api.runs[3701]['status'] = 'in_progress'  # A delayed old task still cannot write.
        with self.assertRaisesRegex(ValueError, 'ownership'):
            original.assert_current(self.records.read('export-start', original.key), recovering=False, producer=True)
        self.assertEqual(self.transport_calls, [])

    def seal_public_artifact(self, delivery, owner):
        run_id = int(owner['run_id'])
        package_job = self.api.jobs[run_id][0]
        package_job['conclusion'] = 'success'
        self.api.jobs[run_id].append(dict(package_job, id=run_id * 10 + 3, name='seal-package', steps=[]))
        self.api.artifacts[run_id] = [dict(id=run_id * 10 + 4, name=f'ios-package-{run_id}-1', expired=False,
                                           expires_at=(datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
                                           digest='sha256:' + 'd' * 64)]
        with (patch.object(durable, 'records', return_value=self.records),
              patch.object(durable, 'source', return_value=SOURCE)):
            durable.seal(delivery.attempt(owner) / 'package', {})

    def packaged(self, build):
        self.add_run(3801, build=build)
        with self.context(3801, build=build):
            action.package()
        self.api.jobs[3801][0]['conclusion'] = 'success'
        self.api.runs[3801]['status'] = 'completed'
        delivery = self.delivery(3801, build=build)
        _, owner = delivery.owners()
        if self.kind == 'standard':
            self.seal_public_artifact(delivery, owner)
        return delivery, owner, delivery.sealed(owner)

    def recover(self, run_id, build, manifest, *, lose_receipt=False):
        self.add_run(run_id, build=build, recovery=True)
        with self.context(run_id, build=build, origin=3801, manifest=manifest, stage='upload') as workspace:
            action.recover_manual_delivery()
            self.assertIn('route=upload', self.output_path.read_text())
            action.restore_private_beta()
            action.manual_preflight()
            os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = manifest
            with patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(workspace, lose_receipt=lose_receipt)):
                action.manual_upload()
            action.cleanup_private_beta_restore()
            self.assertFalse(workspace.exists())

    def scenario_new_run_uploads_original_mac_ipa_without_compiling(self):
        delivery, owner, sealed = self.packaged('38')
        package = delivery.attempt(owner) / 'package'
        ipa = package / sealed['ipa']['name']
        original_bytes = ipa.read_bytes()
        self.recover(3802, '38', sealed['manifestSha256'])
        self.assertEqual(len(self.compile_calls), 1)
        self.assertEqual(self.transport_calls, [('3802', sealed['ipa']['sha256'], original_bytes)])
        intent, result = delivery.journal()
        self.assertEqual(intent['parameters']['producerRun'], '3801')
        self.assertEqual(intent['parameters']['uploadRun'], '3802')
        self.assertEqual(result['intent'], intent)
        self.assertEqual(ipa.read_bytes(), original_bytes)
        self.assertTrue(any('verify-signed-ios.py' in Path(args[1]).name for args in self.verifier_calls))

    def scenario_lost_receipt_reconciles_unlinked_failure_then_valid_without_another_send(self):
        delivery, _, sealed = self.packaged('38')
        with self.assertRaisesRegex(ConnectionError, 'transport response lost'):
            self.recover(3802, '38', sealed['manifestSha256'], lose_receipt=True)
        intent, terminal = delivery.journal()
        self.assertIsNone(terminal)
        refs = deepcopy(self.api.refs)
        commits = deepcopy(self.api.commits)
        failed = dict(id='unrelated-upload', state='FAILED', buildId=None, ipaSha256=None,
                      errors=[dict(code='FIXTURE_REJECTED', title='Unlinked upload failed')])
        valid = self.apple('38', buildId='exact-build', processingState='VALID', expired=False,
                           buildAudienceType='INTERNAL_ONLY' if self.profile == 'alpha' else 'APP_STORE_ELIGIBLE',
                           internalState='IN_BETA_TESTING',
                           uploads=[dict(id='apple-upload', state='PROCESSING', buildId='exact-build',
                                         ipaSha256=sealed['ipa']['sha256']),
                                    failed])
        for number, inventory, expected in ((3803, self.apple('38'), 'upload_outcome_unknown'),
                                             (3804, self.apple('38', uploads=[failed]), 'upload_outcome_unknown'),
                                             (3805, valid, 'testflight_build_available')):
            self.add_run(number, build='38', recovery=True)
            with self.context(number, build='38', origin=3801, apple=inventory):
                with redirect_stdout(io.StringIO()) as report:
                    action.recover_manual_delivery()
                receipt = json.loads(report.getvalue().splitlines()[0])
                self.assertEqual(receipt['state'], expected)
                self.assertEqual(receipt['apple'], inventory)
                if expected == 'testflight_build_available':
                    self.assertEqual(receipt['unrelatedFailedUploadIds'], ['unrelated-upload'])
                self.assertIn('route=reconcile', self.output_path.read_text())
        self.assertEqual(delivery.journal(), (intent, None))
        self.assertEqual(self.api.refs, refs)
        self.assertEqual(self.api.commits, commits)
        self.assertEqual(len(self.transport_calls), 1)
        self.assertEqual(len(self.compile_calls), 1)

    def exercise_products(self, scenario):
        for profile in ('alpha', 'beta', 'release'):
            with self.subTest(profile=profile):
                self.setUp()
                self.profile = profile
                scenario()

    def test_same_build_archive_has_one_winner_for_each_product(self):
        self.exercise_products(self.scenario_archive_failure_two_recovery_claims_compile_same_build_once)

    def test_original_signed_bytes_are_used_for_each_product(self):
        self.exercise_products(self.scenario_new_run_uploads_original_mac_ipa_without_compiling)

    def test_lost_receipt_stays_read_only_for_each_product(self):
        self.exercise_products(self.scenario_lost_receipt_reconciles_unlinked_failure_then_valid_without_another_send)

    def scenario_altool_md5_upload_reconciles_against_sha256_verified_local_seal(self):
        delivery, owner, sealed = self.packaged('38')
        self.recover(3802, '38', sealed['manifestSha256'])
        ipa_path = delivery.attempt(owner) / 'package' / sealed['ipa']['name']
        expected_md5 = hashlib.md5(ipa_path.read_bytes()).hexdigest()
        audience = 'INTERNAL_ONLY' if self.profile == 'alpha' else 'APP_STORE_ELIGIBLE'
        valid_altool = self.apple(
            '38', buildId='exact-build', processingState='VALID', expired=False,
            buildAudienceType=audience, internalState='READY_FOR_BETA_TESTING',
            uploads=[dict(id='exact-build', state='COMPLETE', buildId='exact-build',
                          ipaSha256=None, ipaMd5=expected_md5,
                          ipaFileName=sealed['ipa']['name'], ipaFileSize=sealed['ipa']['size'])])
        self.add_run(3803, build='38', recovery=True)
        with self.context(3803, build='38', origin=3801, apple=valid_altool), redirect_stdout(io.StringIO()) as report:
            action.recover_manual_delivery()
        receipt = json.loads(report.getvalue().splitlines()[0])
        self.assertEqual(receipt['state'], 'testflight_build_available')
        self.assertEqual(receipt['appleUploadId'], 'exact-build')

        for bad_row in (
            dict(valid_altool['uploads'][0], ipaMd5='0' * 32),
            dict(valid_altool['uploads'][0], ipaFileName='other.ipa'),
            dict(valid_altool['uploads'][0], ipaFileSize=sealed['ipa']['size'] + 1),
            dict(valid_altool['uploads'][0], ipaMd5=None),
        ):
            conflict = dict(valid_altool, uploads=[bad_row])
            self.add_run(3804, build='38', recovery=True)
            with self.context(3804, build='38', origin=3801, apple=conflict):
                with self.assertRaisesRegex(ValueError, 'apple_build_conflict_or_provenance_unverified'):
                    action.recover_manual_delivery()

        ipa_path.chmod(0o600)
        ipa_path.write_bytes(b'corrupted-local-ipa-bytes')
        self.add_run(3805, build='38', recovery=True)
        with self.context(3805, build='38', origin=3801, apple=valid_altool):
            with self.assertRaisesRegex(ValueError, 'Retained sealed IPA differs from its permanent seal'):
                action.recover_manual_delivery()

    def test_altool_md5_provenance_reconciles_for_each_product(self):
        self.exercise_products(self.scenario_altool_md5_upload_reconciles_against_sha256_verified_local_seal)

    def test_outstanding_intent_requires_linkage_and_checksum_for_apple_failure(self):
        sha = 'a' * 64
        sealed = dict(ipa=dict(sha256=sha))
        intent = dict(operation='apple-upload')
        row = dict(id='apple-upload', state='COMPLETE', buildId='exact-build', ipaSha256=sha)
        for processing in ('FAILED', 'INVALID'):
            for upload in (dict(row, buildId=None), dict(row, buildId='wrong-build'), dict(row, ipaSha256='b' * 64), row):
                with self.subTest(processing=processing, upload=upload):
                    inventory = self.apple('38', buildId='exact-build', processingState=processing, uploads=[upload])
                    receipt = beta.reconcile(inventory, sealed, intent, None, 'INTERNAL_ONLY')
                    expected = 'apple_failed_use_new_build' if upload == row else 'upload_outcome_unknown'
                    self.assertEqual(receipt['state'], expected)
                    self.assertEqual(receipt['apple'], inventory)
        inventory = self.apple('38', buildId='exact-build', processingState='PROCESSING', uploads=[dict(row, state='FAILED')])
        self.assertEqual(beta.reconcile(inventory, sealed, intent, None, 'INTERNAL_ONLY')['state'], 'apple_failed_use_new_build')
        unlinked = self.apple('38', uploads=[dict(row, state='FAILED', buildId=None, ipaSha256=None)])
        for previous_intent, result in ((None, None), (intent, dict(status='uploaded_processing_unverified'))):
            with self.subTest(intent=previous_intent, result=result):
                self.assertEqual(beta.reconcile(unlinked, sealed, previous_intent, result, 'INTERNAL_ONLY')['state'],
                                 'apple_failed_use_new_build')

    def test_incomplete_apple_read_preserves_unknown_and_last_completed_evidence(self):
        self.add_run(3701)
        delivery = self.delivery(3701)
        self.reserve(delivery, None)
        self.add_run(3702, recovery=True)
        timeout = dict(version=VERSION, build='37', waitOutcome='timed_out', waitTimeoutSeconds=120, waitReadIncomplete=True)
        for inventory in (timeout, self.apple('37') | timeout):
            with self.subTest(observed=inventory.get('observedAt')), self.context(3702, origin=3701, apple=inventory):
                self.assertFalse(beta.recent_apple_absence(inventory))
                with redirect_stdout(io.StringIO()) as report:
                    action.recover_manual_delivery()
                receipt, summary = report.getvalue().splitlines()
                self.assertEqual(json.loads(receipt)['apple'], inventory)
                self.assertIn('upload_outcome_unknown', summary)
                self.assertIn('latest Apple inventory read did not complete', summary)
                self.assertEqual('Apple last observed at' in summary, 'observedAt' in inventory)
                self.assertIn('route=reconcile', self.output_path.read_text())
        self.assertEqual(self.transport_calls, [])

    def test_cancelled_store_must_be_unassigned_to_allow_rebuild(self):
        self.add_run(3701)
        original = self.delivery(3701)
        owner = self.reserve(original, None)
        self.api.runs[3701]['status'] = 'completed'
        store = self.api.jobs[3701][1]
        for conclusion in ('cancelled', 'failure'):
            for assignment in ({}, dict(runner_id=8, runner_name='fixture-mac'), dict(runner_id=None)):
                with self.subTest(conclusion=conclusion, assignment=assignment):
                    self.api.jobs[3701][1] = dict(store, conclusion=conclusion, **assignment)
                    with self.assertRaisesRegex(ValueError, 'terminated before upload'):
                        original.recovery_route(owner, owner, durable.jobs, True)
            self.api.jobs[3701][1] = dict(store, conclusion=conclusion, runner_id=None, runner_name=None)
            self.assertEqual(original.recovery_route(owner, owner, durable.jobs, True), 'rebuild')
        self.assertEqual(self.transport_calls, [])

    def test_external_beta_interrupted_input_staging_does_not_count_as_an_export(self):
        self.profile, self.kind = 'beta', 'external-beta'
        self.add_run(3701)
        original = self.delivery(3701)
        owner = self.reserve(original, CATALOGUE)
        pending = original.pending(owner)
        (pending / 'private-beta-interrupted').mkdir(mode=0o700)
        (pending / 'export').mkdir(mode=0o700)
        self.api.runs[3701]['status'] = 'completed'
        self.assertEqual(original.recovery_route(owner, owner, durable.jobs, True), 'rebuild')
        (pending / 'export' / 'partial.ipa').touch()
        self.assertEqual(original.recovery_route(owner, owner, durable.jobs, True), 'repair')

    def test_wrong_scheduled_runner_cannot_allocate_a_build(self):
        self.add_run(3701)
        delivery = self.delivery(3701)
        with self.context(3701):
            os.environ['RUNNER_NAME'] = 'other-mac'
            with self.assertRaisesRegex(ValueError, 'protected main workflow on the signing Mac'):
                action.package()
        self.assertIsNone(self.records.read('export-start', delivery.key))
        self.assertEqual(self.compile_calls, [])

    def test_standard_handoff_blocks_missing_or_invalid_public_provenance_before_transport(self):
        self.profile = 'release'
        delivery, owner, sealed = self.packaged('38')
        self.add_run(3802, build='38', recovery=True)
        original_read = self.records.read
        with self.context(3802, build='38', origin=3801, manifest=sealed['manifestSha256'], stage='upload') as workspace:
            for record in (None, {**original_read('package', delivery.key), 'artifact_name': 'ios-delivery-3801-1'}):
                with (patch.object(self.records, 'read', side_effect=lambda kind, key: record if kind == 'package' else original_read(kind, key)),
                      self.assertRaisesRegex(ValueError, 'permanent original public package locator')):
                    action.restore_private_beta()
            artifact = self.api.artifacts[3801][0]
            artifact['expired'] = True
            with self.assertRaisesRegex(ValueError, 'missing, expired'):
                action.restore_private_beta()
            artifact['expired'] = False
            expires_at = artifact.pop('expires_at')
            with self.assertRaisesRegex(ValueError, 'missing, expired'):
                action.restore_private_beta()
            artifact['expires_at'] = '2000-01-01T00:00:00Z'
            with self.assertRaisesRegex(ValueError, 'missing, expired'):
                action.restore_private_beta()
            artifact['expires_at'] = expires_at
            self.api.jobs[3801][-1]['conclusion'] = 'failure'
            with self.assertRaisesRegex(ValueError, 'successful original package and seal'):
                action.restore_private_beta()
            self.assertFalse(workspace.exists())
        self.assertTrue((delivery.attempt(owner) / 'package' / sealed['ipa']['name']).is_file())
        self.assertEqual(delivery.journal(), (None, None))
        self.assertEqual(self.transport_calls, [])

    def test_restore_rejects_staging_acl_before_copying_ipa(self):
        delivery, owner, sealed = self.packaged('38')
        self.add_run(3802, build='38', recovery=True)
        with self.context(3802, build='38', origin=3801, manifest=sealed['manifestSha256']) as workspace:
            def acl(path):
                return ['inherited allow read'] if path.parent.name == '.private-beta-restore-ios-gh-3802-1' else []

            with (patch.object(beta, 'acl_entries', side_effect=acl),
                  patch.object(action.shutil, 'copytree') as copy, self.assertRaisesRegex(ValueError, 'owner-only')):
                action.restore_private_beta()
            copy.assert_not_called()
            self.assertFalse(workspace.exists())
            self.assertEqual(list(workspace.parent.iterdir()), [])
        self.assertTrue((delivery.attempt(owner) / 'package' / sealed['ipa']['name']).is_file())

    def test_restore_cleanup_removes_only_its_copy_without_git_hub(self):
        self.profile, self.kind = 'beta', 'external-beta'
        delivery, owner, sealed = self.packaged('38')
        self.add_run(3802, build='38', recovery=True)
        with self.context(3802, build='38', origin=3801, manifest=sealed['manifestSha256']) as workspace:
            action.restore_private_beta()
            self.assertTrue(workspace.is_dir())
            with patch.object(self.records, 'read', side_effect=ConnectionError('GitHub unavailable')) as read:
                action.cleanup_private_beta_restore()
                read.assert_not_called()
            self.assertFalse(workspace.exists())
        self.assertTrue((delivery.attempt(owner) / 'package' / sealed['ipa']['name']).is_file())

    def test_external_beta_rechecks_the_allocated_catalogue(self):
        self.profile, self.kind = 'beta', 'external-beta'
        self.scenario_new_run_uploads_original_mac_ipa_without_compiling()
        self.assertTrue(any('--expected-sha256' in args for args in self.verifier_calls))

    def test_private_alpha_keeps_inputs_on_its_signing_mac_and_rechecks_quota(self):
        self.profile, self.kind = 'alpha', 'private-alpha'
        self.add_run(3801, build='38')
        source_inputs = self.home / 'staged-inputs'
        source_inputs.mkdir(mode=0o700)
        payload = {'fixture-alpha-input': b'private alpha fixture'}
        (source_inputs / 'fixture-alpha-input').write_bytes(payload['fixture-alpha-input'])
        quota = {'fixture': True}

        def checked(path):
            return ({name: (path / name).read_bytes() for name in payload}, quota)

        with (patch.object(action.alpha, 'checked_inputs', side_effect=checked),
              patch.object(action.alpha, 'input_digest', return_value=CATALOGUE),
              patch.object(action.alpha, 'legacy') as authority):
            with self.context(3801, build='38'):
                delivery = self.delivery(3801, build='38')
                path, sealed = action.package_manual_delivery(
                    delivery, lambda env: self.fixture_command(action.ROOT/'release', 'ios', 'package', '38', environment=env),
                    alpha_inputs=source_inputs)
            self.api.jobs[3801][0]['conclusion'] = 'success'
            self.api.runs[3801]['status'] = 'completed'
            self.recover(3802, '38', sealed['manifestSha256'])
            authority.return_value.run_live_quota.assert_called_once_with(quota)
        self.assertEqual(len(self.compile_calls), 1)
        self.assertEqual(self.transport_calls[0][1], sealed['ipa']['sha256'])
        self.assertEqual(len(self.verifier_scratch), 4)
        self.assertTrue(all(not path.exists() for path in self.verifier_scratch))
        self.assertNotIn('fixture-alpha-input', {item.name for item in path.iterdir()})
        self.assertEqual((path.parent / 'inputs' / 'fixture-alpha-input').read_bytes(), payload['fixture-alpha-input'])

    def test_preset_alpha_recovers_on_signing_mac_without_live_quota_query(self):
        self.profile, self.kind = 'alpha', 'private-alpha-presets'
        self.add_run(3801, build='38')
        source_inputs = self.home / 'staged-preset-inputs'
        source_inputs.mkdir(mode=0o700)
        payload = {action.alpha.PRESET: b'preset alpha fixture'}
        (source_inputs / action.alpha.PRESET).write_bytes(payload[action.alpha.PRESET])

        def checked(path):
            return ({name: (path / name).read_bytes() for name in payload}, None)

        with (patch.object(action.alpha, 'checked_inputs', side_effect=checked),
              patch.object(action.alpha, 'input_digest', return_value=CATALOGUE),
              patch.object(action.alpha, 'legacy') as authority):
            with self.context(3801, build='38'):
                with patch.dict(os.environ, {'AEGIS_IOS_ALPHA_PRESETS_ENABLED': 'false'}), \
                     self.assertRaisesRegex(ValueError, 'Private Alpha route refused'):
                    action.recoverable_delivery()
                delivery = self.delivery(3801, build='38')
                path, sealed = action.package_manual_delivery(
                    delivery, lambda env: self.fixture_command(action.ROOT/'release', 'ios', 'package', '38', environment=env),
                    alpha_inputs=source_inputs)
            self.api.jobs[3801][0]['conclusion'] = 'success'
            self.api.runs[3801]['status'] = 'completed'
            self.recover(3802, '38', sealed['manifestSha256'])
            authority.return_value.run_live_quota.assert_not_called()
        self.assertEqual(len(self.compile_calls), 1)
        self.assertEqual(self.transport_calls[0][1], sealed['ipa']['sha256'])
        self.assertNotIn(action.alpha.PRESET, {item.name for item in path.iterdir()})
        self.assertEqual((path.parent / 'inputs' / action.alpha.PRESET).read_bytes(), payload[action.alpha.PRESET])

    def test_sealed_package_survives_apple_failure_before_intent_in_a_recovery_run(self):
        self.profile = 'release'
        delivery, _, sealed = self.packaged('38')
        self.add_run(3802, build='38', recovery=True, completed=True)
        prior_store = self.api.jobs[3802][1]
        prior_store.update(conclusion='failure', steps=[dict(name=beta.UPLOAD_STEPS['upload-new'], conclusion='failure')])
        self.assertEqual(delivery.journal(), (None, None))
        self.recover(3803, '38', sealed['manifestSha256'])
        self.assertEqual(len(self.compile_calls), 1)
        self.assertEqual(self.transport_calls[0][0:2], ('3803', sealed['ipa']['sha256']))

    def test_delayed_signing_approval_requires_fresh_apple_absence(self):
        self.add_run(3701)
        delivery = self.delivery(3701)
        self.reserve(delivery, None)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)
        stale = self.apple('37', observedAt='2000-01-01T00:00:00Z')
        with self.context(3702, origin=3701, apple=stale):
            with self.assertRaisesRegex(ValueError, 'observation expired'):
                action.package()
        self.assertIsNone(self.records.read('archive-recovery', delivery.key))
        self.assertEqual(self.compile_calls, [])

    def test_fastlane_staged_partial_ipa_blocks_rebuild_for_each_product(self):
        for profile, kind in (('alpha', 'private-alpha'), ('alpha', 'private-alpha-presets'),
                              ('beta', 'external-beta'), ('release', 'standard')):
            with self.subTest(profile=profile, kind=kind):
                self.setUp()
                self.profile, self.kind = profile, kind
                self.add_run(3701)
                self.add_run(3702, recovery=True)
                original = self.delivery(3701)
                owner = self.reserve(original, self.input_digest)
                temp = original.pending(owner) / 'tmp'
                temp.mkdir(mode=0o700)
                gym = temp / 'gym_output-fixture'
                gym.mkdir(mode=0o700)
                self.api.runs[3701]['status'] = 'completed'
                self.assertEqual(original.recovery_route(owner, owner, durable.jobs, True), 'rebuild')
                staged = gym / 'partial.ipa'
                staged.touch()
                recovery = self.delivery(3702, origin=3701)
                with self.assertRaisesRegex(ValueError, 'no longer qualifies'):
                    self.reserve(recovery, self.input_digest)
                self.assertTrue(staged.exists())
                self.assertIsNone(self.records.read('archive-recovery', original.key))

    def test_unreadable_gym_inventory_cannot_authorize_a_rebuild(self):
        self.add_run(3701)
        self.add_run(3702, recovery=True)
        original = self.delivery(3701)
        owner = self.reserve(original, None)
        self.api.runs[3701]['status'] = 'completed'
        temp = original.pending(owner) / 'tmp'
        temp.mkdir(mode=0o700)
        iterdir = Path.iterdir

        def unreadable(path):
            if path == temp:
                raise PermissionError('export inventory unavailable')
            return iterdir(path)

        with patch.object(Path, 'iterdir', unreadable), self.assertRaisesRegex(PermissionError, 'inventory unavailable'):
            self.reserve(self.delivery(3702, origin=3701), None, self.fail)
        self.assertIsNone(self.records.read('archive-recovery', original.key))

    def test_private_alpha_rebuild_reuses_recovery_history_after_stale_approval(self):
        self.kind = 'private-alpha'
        self.add_run(3701)
        original = self.delivery(3701)
        self.reserve(original, CATALOGUE)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)
        self.add_run(3703, recovery=True)
        private_inputs = self.home / 'private-inputs'
        stale = self.apple('37', observedAt='2000-01-01T00:00:00Z')
        with (patch.object(action.alpha, 'checked_inputs', return_value=({}, None)),
              patch.object(action.alpha, 'input_digest', return_value=CATALOGUE)):
            with self.context(3702, origin=3701, apple=stale):
                with self.assertRaisesRegex(ValueError, 'observation expired'):
                    action.package_manual_delivery(self.delivery(3702, origin=3701), self.fail, alpha_inputs=private_inputs)
            self.api.runs[3702]['status'] = 'completed'
            self.assertIsNone(self.records.read('archive-recovery', original.key))
            with self.context(3703, origin=3701):
                action.package_manual_delivery(self.delivery(3703, origin=3701),
                                               lambda env: self.fixture_command(action.ROOT/'release', 'ios', 'package', '37', environment=env),
                                               alpha_inputs=private_inputs)
        self.assertEqual(self.records.read('archive-recovery', original.key)['run_id'], '3703')
        self.assertEqual(len(self.compile_calls), 1)
        self.assertEqual(self.transport_calls, [])

    def test_equivalent_failed_recovery_title_does_not_block_the_exact_retry(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.reserve(original, None)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True, completed=True)
        self.add_run(3703, recovery=True)
        prior = self.api.runs[3702]
        prior['display_title'] = f'iOS Delivery {beta.RECOVERY} 1.1(37)'
        admission = dict(self.api.jobs[3702][0], name='admission', conclusion='success', steps=[])
        self.api.jobs[3702] = [admission]
        recovery = self.delivery(3703, origin=3701)
        with self.assertRaisesRegex(ValueError, 'terminated before upload'):
            recovery.prior_recovery_stopped(3702, durable.jobs)
        admission['conclusion'] = 'failure'
        prior['display_title'] = f'iOS Delivery {beta.RECOVERY} 1.2(37)'
        with self.assertRaisesRegex(ValueError, 'missing, changed, or still active'):
            recovery.prior_recovery_stopped(3702, durable.jobs)
        prior['display_title'] = f'iOS Delivery {beta.RECOVERY} 1.1(37)'
        with self.context(3703, origin=3701):
            action.package()
        self.assertEqual(self.records.read('archive-recovery', original.key)['run_id'], '3703')
        self.assertEqual(len(self.compile_calls), 1)
        self.assertEqual(self.transport_calls, [])

    def test_rejected_off_main_recovery_must_prove_store_did_not_run(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.reserve(original, None)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True, completed=True)
        self.api.runs[3702]['head_branch'] = 'other-branch'
        self.add_run(3703, recovery=True)
        prior = self.api.jobs[3702]
        with self.context(3703, origin=3701):
            prior[1].update(conclusion='failure', steps=[dict(name=beta.UPLOAD_STEPS['upload-new'], conclusion='failure')])
            with self.assertRaisesRegex(ValueError, 'Earlier upload for this version/build'):
                action.package()
            self.assertIsNone(self.records.read('archive-recovery', original.key))
            self.api.jobs[3702] = [dict(prior[0], name='admission', steps=[])]
            action.package()
        self.assertEqual(self.records.read('archive-recovery', original.key)['run_id'], '3703')
        self.assertEqual(len(self.compile_calls), 1)

    def test_cancelled_recovery_with_no_jobs_requires_terminal_cancellation(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.claim_original(original, None)
        self.add_run(3702, recovery=True, completed=True)
        self.api.jobs[3702] = []
        self.add_run(3703, recovery=True)
        with self.context(3703, origin=3701):
            with self.assertRaisesRegex(ValueError, 'terminated before upload'):
                action.package()
            self.assertIsNone(self.records.read('archive-recovery', original.key))
            self.api.runs[3702]['conclusion'] = 'cancelled'
            action.package()
        self.assertEqual(len(self.compile_calls), 1)

    def test_later_queued_recovery_does_not_interrupt_the_current_store(self):
        delivery, _, sealed = self.packaged('38')
        self.api.runs[3801]['status'] = 'in_progress'
        self.add_run(3802, build='38', recovery=True)
        self.api.jobs[3802] = []
        digest = sealed['manifestSha256']
        with self.context(3801, build='38', manifest=digest, stage='upload') as workspace:
            action.restore_private_beta()
            action.manual_preflight()
            os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = digest
            with patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(workspace)):
                with self.assertRaisesRegex(ValueError, 'Earlier upload for this version/build'):
                    action.manual_upload()
                self.assertEqual(delivery.journal(), (None, None))
                self.api.runs[3802]['status'] = 'pending'
                action.manual_upload()
        self.assertEqual(len(self.transport_calls), 1)

    def test_admission_accepts_only_a_proven_later_queued_recovery(self):
        self.add_run(3701)
        self.add_run(3702, recovery=True)
        row = self.api.runs[3702]
        with self.context(3701):
            row.update(status='queued', run_number=3700)
            with self.assertRaisesRegex(ValueError, 'Earlier upload'):
                action.check_new_upload_runs()
            row.update(run_number=3702)
            action.check_new_upload_runs()
        self.assertEqual(self.transport_calls, [])

    def test_rejected_rerun_does_not_replace_original_attempt_evidence(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.claim_original(original, None)
        first = deepcopy(self.api.runs[3701])
        self.api.attempt_runs[(3701, 1)] = first
        self.api.runs[3701].update(run_attempt=2, conclusion='failure')
        row = dict(self.api.jobs[3701][0], run_attempt=2, id=999, conclusion='failure')
        self.api.attempt_jobs[(3701, 2)] = [row]
        self.add_run(3702, recovery=True)
        with self.context(3702, origin=3701):
            with self.assertRaisesRegex(ValueError, 'later attempt'):
                action.package()
            self.assertIsNone(self.records.read('archive-recovery', original.key))
            row.update(name='admission', steps=[])
            action.package()
        self.assertEqual(len(self.compile_calls), 1)

    def test_assigned_archive_rerun_requires_the_guard_to_stop_archiving(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.claim_original(original, None)
        self.api.attempt_runs[(3701, 1)] = deepcopy(self.api.runs[3701])
        self.api.runs[3701].update(run_attempt=2, conclusion='failure')
        guard = dict(name='Require the admitted signing runner', conclusion='failure')
        archive = dict(name=beta.ARCHIVE_STEPS['standard'], conclusion='failure')
        row = dict(self.api.jobs[3701][0], run_attempt=2, id=999, steps=[guard, archive])
        self.api.attempt_jobs[(3701, 2)] = [row]
        self.add_run(3702, recovery=True)
        with self.context(3702, origin=3701):
            with self.assertRaisesRegex(ValueError, 'later attempt'):
                action.package()
            self.assertIsNone(self.records.read('archive-recovery', original.key))
            archive['conclusion'] = 'skipped'
            action.package()
        self.assertEqual(len(self.compile_calls), 1)

    def test_cancelled_unassigned_producer_rerun_requires_complete_unstarted_store_evidence(self):
        for profile, kind in (('release', 'standard'), ('beta', 'external-beta'), ('alpha', 'private-alpha')):
            with self.subTest(kind=kind):
                self.setUp()
                self.profile, self.kind = profile, kind
                self.add_run(3701)
                original = self.delivery(3701)
                owner = self.reserve(original, self.input_digest)
                self.api.runs[3701]['status'] = 'completed'
                self.api.attempt_runs[(3701, 1)] = deepcopy(self.api.runs[3701])
                self.api.runs[3701].update(run_attempt=2, conclusion='cancelled')
                producer, store = [dict(job, id=job['id'] + 100, run_attempt=2) for job in self.api.jobs[3701]]
                producer.pop('runner_name')
                producer.update(conclusion='cancelled', steps=[])
                rerun = self.api.attempt_jobs
                for assignment in ({}, dict(runner_id=None), dict(runner_name=''),
                                   dict(runner_id=8, runner_name=''), dict(runner_id=0, runner_name='fixture-mac')):
                    with self.subTest(assignment=assignment):
                        rerun[(3701, 2)] = [dict(producer, **assignment), store]
                        with self.assertRaisesRegex(ValueError, 'later attempt'):
                            original.recovery_route(owner, owner, durable.jobs, True)
                for runner_id, runner_name in ((None, None), (0, '')):
                    unassigned = dict(producer, runner_id=runner_id, runner_name=runner_name)
                    rerun[(3701, 2)] = [unassigned]
                    with self.assertRaisesRegex(ValueError, 'later attempt'):
                        original.recovery_route(owner, owner, durable.jobs, True)
                    rerun[(3701, 2)].append(dict(store, conclusion='cancelled', runner_id=8, runner_name='fixture-mac'))
                    with self.assertRaisesRegex(ValueError, 'later attempt'):
                        original.recovery_route(owner, owner, durable.jobs, True)
                    rerun[(3701, 2)][1] = store
                    self.assertEqual(original.recovery_route(owner, owner, durable.jobs, True), 'rebuild')

                request = self.api.request

                def incomplete_jobs(path, payload=None, missing=False):
                    response = request(path, payload, missing)
                    if '/attempts/2/jobs?' in path:
                        response['total_count'] += 1
                    return response

                with (patch.object(self.api, 'request', side_effect=incomplete_jobs),
                      self.assertRaisesRegex(ValueError, 'Incomplete job inventory')):
                    original.recovery_route(owner, owner, durable.jobs, True)
                self.add_run(3702, recovery=True)
                replacement = self.delivery(3702, origin=3701)
                self.assertEqual(self.reserve(replacement, self.input_digest)['run_id'], '3702')

    def reserve(self, delivery, catalogue, check_prior=lambda _: None):
        return delivery.reserve(catalogue, durable.jobs, check_prior, self.apple(delivery.build), signing_sha256=SIGNING_SHA,
                                archive_settings_sha256=ARCHIVE_SETTINGS_SHA[self.profile])

    def claim_original(self, original, catalogue):
        self.reserve(original, catalogue)
        self.api.runs[int(original.run_id)]['status'] = 'completed'

    def test_portal_geosite_and_effective_firebase_settings_are_pinned_for_standard_rebuild(self):
        self.profile = 'release'
        self.add_run(3701)
        original = self.delivery(3701)
        self.claim_original(original, None)
        self.add_run(3702, recovery=True)
        for key in ('AEGIS_LINK_PRODUCTION_PORTAL', 'AEGIS_GEOSITE_POLICY_URL', 'AEGIS_GEOSITE_POLICY_PUBLIC_KEY',
                    'AEGIS_IOS_FIREBASE_PROD_PLIST_BASE64'):
            with self.subTest(key=key), self.context(3702, origin=3701):
                os.environ[key] = (base64.b64encode(firebase_fixture('prod', IS_ANALYTICS_ENABLED=True)).decode('ascii')
                                   if 'FIREBASE' in key else 'https://other.example.com')
                with self.assertRaisesRegex(ValueError, 'archive settings changed'):
                    action.package()
                self.assertIsNone(self.records.read('archive-recovery', original.key))
        with self.context(3702, origin=3701):
            os.environ['AEGIS_IOS_FIREBASE_DEV_PLIST_BASE64'] = 'different-but-unused'
            action.package()
        self.assertEqual(len(self.compile_calls), 1)

    def test_rerun_of_failed_store_job_can_prove_transport_step_was_skipped(self):
        delivery, _, sealed = self.packaged('38')
        first = deepcopy(self.api.runs[3801])
        self.api.attempt_runs[(3801, 1)] = first
        self.api.runs[3801].update(run_attempt=2, conclusion='failure')
        step = dict(name=beta.UPLOAD_STEPS['upload-new'], conclusion='failure')
        row = dict(self.api.jobs[3801][1], run_attempt=2, id=999, conclusion='failure', steps=[step])
        self.api.attempt_jobs[(3801, 2)] = [row]
        with self.assertRaisesRegex(ValueError, 'later attempt'):
            self.recover(3802, '38', sealed['manifestSha256'])
        self.assertEqual(delivery.journal(), (None, None))
        self.api.runs[3802]['status'] = 'completed'
        step['conclusion'] = 'skipped'
        self.recover(3803, '38', sealed['manifestSha256'])
        self.assertEqual(len(self.transport_calls), 1)

    def test_apple_observation_expiring_before_atomic_ref_does_not_consume_claim(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.claim_original(original, None)
        self.add_run(3702, recovery=True)
        observation = self.apple('37')

        request = self.api.request

        def delay_immutable_record(path, payload=None, missing=False):
            response = request(path, payload, missing)
            if path == 'git/commits':
                observation['observedAt'] = '2000-01-01T00:00:00Z'
            return response

        delivery = self.delivery(3702, origin=3701)
        with (patch.object(self.api, 'request', side_effect=delay_immutable_record),
              self.assertRaisesRegex(ValueError, 'observation expired')):
            delivery.reserve(None, durable.jobs, self.assertTrue, observation, signing_sha256=SIGNING_SHA,
                             archive_settings_sha256=ARCHIVE_SETTINGS_SHA[self.profile])
        self.assertIsNone(self.records.read('archive-recovery', original.key))

    def test_recovery_cancelled_during_prior_check_leaves_archive_claim_available(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.claim_original(original, None)
        self.add_run(3702, recovery=True)

        def cancel(ignored):
            self.assertEqual(ignored, ('3701',))
            self.api.runs[3702].update(status='completed', conclusion='cancelled')

        with self.assertRaisesRegex(ValueError, 'GitHub run 3702'):
            self.reserve(self.delivery(3702, origin=3701), None, cancel)
        self.assertIsNone(self.records.read('archive-recovery', original.key))
        self.assertEqual(self.api.runs[3702]['status'], 'completed')
        self.add_run(3703, recovery=True)
        self.assertEqual(self.reserve(self.delivery(3703, origin=3701), None)['run_id'], '3703')

    def test_original_export_appearing_during_claim_preparation_preserves_the_slot(self):
        self.add_run(3701)
        original = self.delivery(3701)
        owner = self.reserve(original, None)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)
        replacement = self.delivery(3702, origin=3701)
        export = original.pending(owner) / 'export'
        ipa = export / 'original.ipa'
        request = self.api.request

        def expose_export(path, payload=None, missing=False):
            response = request(path, payload, missing)
            if path == 'git/commits' and json.loads(payload['message'])['kind'] == 'archive-recovery':
                export.mkdir(mode=0o700)
                ipa.write_bytes(b'original IPA evidence')
            return response

        with (patch.object(self.api, 'request', side_effect=expose_export),
              self.assertRaisesRegex(ValueError, 'no longer qualifies')):
            self.reserve(replacement, None)
        self.assertIsNone(self.records.read('archive-recovery', original.key))
        self.assertEqual(original.recovery_route(owner, owner, durable.jobs, True), 'repair')
        self.assertEqual(ipa.read_bytes(), b'original IPA evidence')
        ipa.unlink()  # Withdraw the injected fixture to exercise an eligible retry.
        self.assertEqual(self.reserve(replacement, None)['run_id'], '3702')

    def test_reservation_without_build_is_reported_separately_and_never_sends(self):
        delivery, _, _ = self.packaged('38')
        self.add_run(3802, build='38', recovery=True)
        apple = self.apple('38', uploads=[dict(id='reservation', state='AWAITING_UPLOAD', buildId=None, ipaSha256=None)])
        with self.context(3802, build='38', origin=3801, apple=apple), redirect_stdout(io.StringIO()) as report:
            action.recover_manual_delivery()
        self.assertIn('apple_reservation_unverified', report.getvalue())
        self.assertIn('route=reconcile', self.output_path.read_text())
        self.assertEqual(delivery.journal(), (None, None))
        self.assertEqual(self.transport_calls, [])

    def test_host_marker_is_local_and_public_digest_cannot_replace_it(self):
        self.add_run(3701)
        delivery = self.delivery(3701)
        self.claim_original(delivery, None)
        owner, _ = delivery.owners()
        token = (delivery.root / 'host-id').read_text()
        self.assertNotIn(token, json.dumps(owner))
        other = self.home / 'other'
        other.mkdir(mode=0o700)
        marker = other / 'host-id'
        marker.write_text(owner['host_sha256'])
        marker.chmod(0o600)
        delivery.root = other
        with self.assertRaisesRegex(ValueError, 'original signing Mac'):
            delivery.owners()

    def test_repair_rejects_different_embedded_portal_geosite_or_firebase_settings(self):
        for settings, registration in (({'AegisLinkPortal': 'https://other.example.com'}, None),
                                       ({'AegisGeoSitePolicyPublicKey': 'replacement-key'}, None),
                                       ({}, b'replacement Firebase registration')):
            with self.subTest(settings=settings, registration=registration):
                self.setUp()
                self.profile, self.kind = 'beta', 'external-beta'
                self.add_run(3801, build='38')
                original = self.delivery(3801, build='38')
                owner = self.reserve(original, CATALOGUE)
                self.write_export(original.pending(owner) / 'export', '38', app_settings=settings, registration=registration)
                self.api.runs[3801]['status'] = 'completed'
                self.add_run(3802, build='38', recovery=True)
                with self.context(3802, build='38', origin=3801):
                    with self.assertRaisesRegex(ValueError, 'IPA archive settings differ from the original allocation'):
                        action.recover_manual_delivery()
                self.assertIsNone(original.sealed(owner))
                self.assertEqual(self.transport_calls, [])

    def test_private_alpha_upload_keeps_reverification_in_runner_scratch(self):
        self.kind = 'private-alpha'
        self.add_run(3801, build='38')
        delivery = self.delivery(3801, build='38')
        owner = self.reserve(delivery, CATALOGUE)
        inputs = delivery.attempt(owner) / 'inputs'
        scratch_paths = []

        def capture(*command, environment):
            self.assertIn('upload', command)
            scratch = Path(environment['TMPDIR'])
            self.assertEqual(scratch.parent, self.runner_temp)
            self.assertEqual(scratch.stat().st_mode & 0o777, 0o700)
            self.assertEqual(environment['AEGIS_IOS_MANUAL_ALPHA_INPUTS'], str(inputs))
            scratch_paths.append(scratch)

        with self.context(3801, build='38', manifest='a' * 64, stage='upload'), patch.object(action, 'run', side_effect=capture):
            action.stage()
        self.assertEqual(len(scratch_paths), 1)
        self.assertFalse(scratch_paths[0].exists())

    def test_first_attempt_guard_can_prove_the_recovery_rerun_stopped(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.claim_original(original, None)
        self.add_run(3702, recovery=True, completed=True)
        self.api.attempt_runs[(3702, 1)] = deepcopy(self.api.runs[3702])
        self.api.runs[3702].update(run_attempt=2, conclusion='failure')
        guard = dict(name='Require the admitted signing runner', conclusion='failure')
        inspection = dict(name='Inspect original producer and choose a recovery route', conclusion='failure')
        row = dict(self.api.jobs[3702][0], name='delivery-recovery', run_attempt=2, id=999, steps=[guard, inspection])
        self.api.attempt_jobs[(3702, 2)] = [row]
        self.add_run(3703, recovery=True)
        with self.context(3703, origin=3701):
            with self.assertRaisesRegex(ValueError, 'later attempt'):
                action.package()
            self.assertIsNone(self.records.read('archive-recovery', original.key))
            inspection['conclusion'] = 'skipped'
            action.package()
        self.assertEqual(len(self.compile_calls), 1)

    def test_repair_requires_the_signer_and_profiles_bound_before_compile(self):
        self.profile, self.kind = 'beta', 'external-beta'
        self.add_run(3801, build='38')
        original = self.delivery(3801, build='38')
        owner = self.reserve(original, CATALOGUE)
        pending = original.pending(owner) / 'export'
        self.write_export(pending, '38')
        self.api.runs[3801]['status'] = 'completed'
        self.add_run(3802, build='38', recovery=True)
        manifest = pending / 'ios-manifest.json'
        payload = json.loads(manifest.read_text())
        for changed in (dict(appleTeamId='BADT1234AA'), dict(certificateSha1='e' * 40),
                        dict(provisioningProfiles={app: 'Unexpected ' + app for app in PROFILES})):
            with self.subTest(changed=changed), self.context(3802, build='38', origin=3801):
                manifest.write_text(json.dumps(dict(payload, details=payload['details'] | changed)))
                (pending / 'ios-manifest.json.sha256').write_text(action.transport.digest(manifest) + '  ios-manifest.json\n')
                with self.assertRaisesRegex(ValueError, 'signing identity differs from the original allocation'):
                    action.recover_manual_delivery()
                self.assertIsNone(original.sealed(owner))
        self.assertEqual(self.verifier_calls, [])
        self.assertEqual(self.transport_calls, [])

    def test_rebuilt_release_is_the_only_new_producer(self):
        self.profile = 'release'
        self.add_run(3701)
        original = self.delivery(3701)
        old_owner = self.reserve(original, None)
        old_work = original.pending(old_owner) / 'export' / 'work'
        old_work.parent.mkdir(mode=0o700)
        old_work.mkdir(mode=0o700)
        (old_work / 'DerivedData').mkdir()
        abandoned_build = original.pending(old_owner) / 'tmp' / 'aegis-core-fixture'
        abandoned_build.parent.mkdir(mode=0o700)
        abandoned_build.mkdir(mode=0o700)
        diagnostic = original.pending(old_owner) / 'diagnostic.txt'
        diagnostic.write_text('Original archive failed before export')
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)
        with self.context(3702, origin=3701):
            action.recover_manual_delivery()
            self.assertIn('route=rebuild', self.output_path.read_text())
            action.package()
        self.api.jobs[3702][0]['conclusion'] = 'success'
        delivery = self.delivery(3702, origin=3701)
        _, owner = delivery.owners()
        sealed = delivery.sealed(owner)
        self.seal_public_artifact(delivery, owner)
        self.assertFalse(old_work.exists())
        old_work.mkdir(mode=0o700)
        self.assertFalse(delivery.pending(owner).exists())
        self.api.runs[3702]['status'] = 'completed'
        self.add_run(3703, recovery=True)
        with self.context(3703, origin=3701, manifest=sealed['manifestSha256'], stage='upload') as workspace:
            action.recover_manual_delivery()
            self.assertFalse(old_work.exists())
            action.restore_private_beta()
            action.manual_preflight()
            os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = sealed['manifestSha256']
            with patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(workspace)):
                action.manual_upload()
        params = delivery.journal()[0]['parameters']
        self.assertEqual((params['producerRun'], params['uploadRun']), ('3702', '3703'))
        self.assertEqual(len(self.compile_calls), 1)
        self.assertEqual(self.transport_calls[0][1], sealed['ipa']['sha256'])
        self.assertFalse(old_work.exists())
        self.assertFalse(abandoned_build.exists())
        self.assertTrue(diagnostic.is_file())
        self.assertEqual(self.records.read('export-start', original.key), old_owner)

    def test_sealed_standard_replacement_exports_when_original_scratch_inspection_fails(self):
        cleanup = action.cleanup_replaced_archive_scratch
        exists = beta.exists
        ls = ['/bin/ls', '-lde']
        for failing_probe in ('attempt', 'export evidence', 'seal timeout', 'export ACL', 'deletion ACL'):
            with self.subTest(probe=failing_probe):
                self.setUp()
                self.profile = 'release'
                self.add_run(3701)
                original = self.delivery(3701)
                old_owner = self.reserve(original, None)
                work = original.pending(old_owner) / 'export' / 'work'
                work.parent.mkdir(mode=0o700)
                work.mkdir(mode=0o700)
                original_bytes = work / 'original-build'
                original_bytes.write_bytes(b'original archive scratch fixture')
                self.api.runs[3701]['status'] = 'completed'
                self.add_run(3702, recovery=True)

                def check_attempt(path):
                    if path == original.attempt(old_owner):
                        raise ValueError('fixture attempt inspection failed')
                    return exists(path)

                def cleanup_with_fault(delivery, prior, owner):
                    self.assertIsNotNone(delivery.sealed(owner))
                    if failing_probe == 'attempt':
                        probe = patch.object(beta, 'exists', side_effect=check_attempt)
                    elif failing_probe == 'export evidence':
                        probe = patch.object(delivery, 'has_export_evidence', side_effect=OSError('fixture scan failed'))
                    elif failing_probe == 'seal timeout':
                        probe = patch.object(delivery, 'sealed', side_effect=subprocess.TimeoutExpired(['gh', 'api'], 60))
                    else:
                        acl = beta.acl_entries
                        target = work if failing_probe == 'deletion ACL' else work.parent

                        def read_acl(path):
                            if path == target:
                                if failing_probe == 'deletion ACL':
                                    raise subprocess.CalledProcessError(1, ls)
                                raise subprocess.TimeoutExpired(ls, 10)
                            return acl(path)

                        probe = patch.object(beta, 'acl_entries', side_effect=read_acl)
                    with probe:
                        cleanup(delivery, prior, owner)

                log = io.StringIO()
                delivery = self.delivery(3702, origin=3701)
                with (self.context(3702, origin=3701), redirect_stdout(log),
                      patch.object(action, 'cleanup_replaced_archive_scratch', side_effect=cleanup_with_fault)):
                    action.package()
                    _, owner = delivery.owners()
                    sealed = delivery.sealed(owner)
                    package = delivery.attempt(owner) / 'package'
                    action.export.assert_called_once_with(package)
                    action.receipt.assert_called_once_with(package)
                warning = 'reclaimed' if failing_probe == 'deletion ACL' else 'inspected'
                self.assertIn(f'::warning::The original archive scratch could not be {warning}', log.getvalue())
                self.assertEqual(original_bytes.read_bytes(), b'original archive scratch fixture')
                self.assertFalse(delivery.pending(owner).exists())
                self.assertIn(f"manifest_sha256={sealed['manifestSha256']}", self.output_path.read_text())
                self.assertEqual(action.transport.digest(package / sealed['ipa']['name']), sealed['ipa']['sha256'])
                self.seal_public_artifact(delivery, owner)
                action.require_manual_package_locator(delivery, owner, sealed)

    def test_scratch_cleanup_blocks_confirmed_original_export_despite_an_unreadable_probe(self):
        self.profile = 'release'
        self.add_run(3701)
        original = self.delivery(3701)
        old_owner = self.reserve(original, None)
        old_export = original.pending(old_owner) / 'export'
        work = old_export / 'work'
        work.mkdir(mode=0o700, parents=True)
        old_export.chmod(0o700)
        ipa = old_export / 'late.ipa'
        ipa.write_bytes(b'late original')
        replacement = dict(old_owner, run_id='3702')
        final = original.attempt(replacement) / 'package'
        final.mkdir(parents=True)
        replacement_ipa = final / 'replacement.ipa'
        replacement_ipa.write_bytes(b'replacement')
        exists = beta.exists

        def unreadable_final(path):
            if path == original.attempt(old_owner):
                raise OSError('fixture final archive inspection failed')
            return exists(path)

        for failing_probe in ('final path', 'seal'):
            with self.subTest(probe=failing_probe):
                probe = (patch.object(beta, 'exists', side_effect=unreadable_final) if failing_probe == 'final path' else
                         patch.object(original, 'sealed', side_effect=subprocess.TimeoutExpired(['gh', 'api'], 60)))
                with probe, self.assertRaisesRegex(ValueError, 'original export appeared before scratch cleanup'):
                    action.cleanup_replaced_archive_scratch(original, old_owner, replacement)
                self.assertEqual(ipa.read_bytes(), b'late original')
                self.assertEqual(replacement_ipa.read_bytes(), b'replacement')
                self.assertTrue(work.is_dir())

        ipa.unlink()
        with (patch.object(original, 'sealed', return_value={'archive': old_owner}),
              self.assertRaisesRegex(ValueError, 'original export appeared before scratch cleanup')):
            action.cleanup_replaced_archive_scratch(original, old_owner, replacement)
        self.assertEqual(replacement_ipa.read_bytes(), b'replacement')
        self.assertTrue(work.is_dir())

    def test_late_original_export_blocks_replacement_seal_and_preserves_both_attempts(self):
        self.profile = 'release'
        self.add_run(3701)
        original = self.delivery(3701)
        old_owner = self.reserve(original, None)
        old_export = original.pending(old_owner) / 'export'
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)

        def late_export(*command, **options):
            result = self.fixture_command(*command, **options)
            if str(command[0]).endswith('/release'):
                self.write_export(old_export, '37')
            return result

        with self.context(3702, origin=3701), patch.object(action, 'run', side_effect=late_export):
            with self.assertRaisesRegex(ValueError, 'original export appeared'):
                action.package()
        replacement = self.records.read('archive-recovery', original.key)
        self.assertIsNone(original.sealed(replacement))
        self.assertTrue(any(old_export.glob('*.ipa')))
        self.assertTrue(any((original.pending(replacement) / 'export').glob('*.ipa')))
        self.assertEqual(self.transport_calls, [])

    def test_late_original_export_blocks_the_upload_start_ref(self):
        self.profile, self.kind = 'beta', 'external-beta'
        self.add_run(3701)
        original = self.delivery(3701)
        old_owner = self.reserve(original, CATALOGUE)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)
        with self.context(3702, origin=3701):
            action.package()
        self.api.jobs[3702][0]['conclusion'] = 'success'
        _, owner = self.delivery(3702, origin=3701).owners()
        receipt = original.sealed(owner)
        request = self.api.request

        def late_export(path, payload=None, missing=False):
            result = request(path, payload, missing)
            if path == 'git/commits' and json.loads(payload['message'])['kind'] == 'upload-start':
                self.write_export(original.pending(old_owner) / 'export', '37')
            return result

        with self.context(3702, origin=3701, stage='upload', manifest=receipt['manifestSha256']) as workspace:
            action.restore_private_beta()
            action.manual_preflight()
            os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = receipt['manifestSha256']
            with (patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(workspace)),
                  patch.object(self.api, 'request', side_effect=late_export),
                  self.assertRaisesRegex(ValueError, 'original export appeared')):
                action.manual_upload()
        self.assertEqual(original.journal(), (None, None))
        self.assertEqual(self.transport_calls, [])
        self.assertTrue((original.attempt(owner) / 'package' / receipt['ipa']['name']).exists())

    def test_disappearing_public_artifact_blocks_durable_start_or_transfer(self):
        for boundary in ('commit object', 'start ref'):
            with self.subTest(boundary=boundary):
                self.setUp()
                delivery, _, sealed = self.packaged('38')
                self.add_run(3802, recovery=True, build='38')
                request = self.api.request
                start_ref = 'refs/' + self.records.path('upload-start', delivery.key)

                def remove_artifact(path, payload=None, missing=False):
                    response = request(path, payload, missing)
                    if ((boundary == 'commit object' and path == 'git/commits'
                         and json.loads(payload['message'])['kind'] == 'upload-start')
                            or (boundary == 'start ref' and path == 'git/refs' and payload['ref'] == start_ref)):
                        self.api.artifacts[3801].clear()
                    return response

                manifest = sealed['manifestSha256']
                with self.context(3802, origin=3801, build='38', manifest=manifest, stage='upload') as workspace:
                    action.restore_private_beta()
                    action.manual_preflight()
                    os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = manifest
                    with (patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(workspace)),
                          patch.object(self.api, 'request', side_effect=remove_artifact),
                          self.assertRaisesRegex(ValueError, 'Original public package artifact is missing')):
                        action.manual_upload()
                intent, result = delivery.journal()
                self.assertEqual(self.api.artifacts[3801], [])
                self.assertIsNone(result)
                self.assertEqual(self.transport_calls, [])
                if boundary == 'commit object':
                    self.assertIsNone(intent)
                else:
                    self.assertEqual(intent['manifestSha256'], manifest)
                    self.api.runs[3802]['status'] = 'completed'
                    self.add_run(3803, recovery=True, build='38')
                    with self.context(3803, origin=3801, build='38'), redirect_stdout(io.StringIO()) as report:
                        action.recover_manual_delivery()
                    self.assertIn('route=reconcile', self.output_path.read_text())
                    self.assertIn('upload_outcome_unknown', report.getvalue())
                    self.assertEqual(delivery.journal(), (intent, None))
                    self.assertEqual(self.transport_calls, [])

    def test_upload_terminal_can_be_recorded_and_checked_after_public_artifact_disappears(self):
        delivery, _, sealed = self.packaged('38')
        self.add_run(3802, recovery=True, build='38')
        manifest = sealed['manifestSha256']
        with self.context(3802, origin=3801, build='38', manifest=manifest, stage='upload') as workspace:
            action.restore_private_beta()
            action.manual_preflight()
            os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = manifest
            ipa = workspace / sealed['ipa']['name']
            original_bytes = ipa.read_bytes()

            def after_transport():
                self.api.artifacts[3801].clear()
                ipa.write_bytes(b'changed during altool')

            with patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(
                    workspace, after_transport=after_transport)):
                action.manual_upload()
            self.durable_cli('upload-check', '--directory', str(workspace))
            self.assertNotEqual(action.transport.digest(ipa), sealed['ipa']['sha256'])
        intent, result = delivery.journal()
        self.assertEqual(result['intent'], intent)
        self.assertEqual(intent['parameters']['ipaSha256'], sealed['ipa']['sha256'])
        self.assertEqual(self.transport_calls, [('3802', sealed['ipa']['sha256'], original_bytes)])
        self.assertNotIn(str(self.runner_temp), json.dumps(result))

    def test_upload_terminal_rejects_missing_unrelated_or_changed_snapshots(self):
        delivery, _, sealed = self.packaged('38')
        self.add_run(3802, recovery=True, build='38')
        with self.context(3802, origin=3801, build='38', manifest=sealed['manifestSha256'], stage='upload') as workspace:
            action.restore_private_beta()

            def rejected_snapshots(snapshot):
                arguments = ('--directory', str(workspace))
                original = workspace / snapshot.name
                raw = snapshot.read_bytes()
                other_job = self.runner_temp / 'aegis-ios-asc-ios-gh-3801-1-other'
                other_job.mkdir(mode=0o700)
                unrelated = other_job / snapshot.name
                unrelated.write_bytes(raw)
                unrelated.chmod(0o400)
                alias = self.runner_temp / 'aegis-ios-asc-ios-gh-3802-1-alias'
                alias.symlink_to(snapshot.parent, target_is_directory=True)
                for path, message in ((None, 'requires the private uploaded IPA'),
                                      (original, 'this job'), (unrelated, 'this job'),
                                      (alias / snapshot.name, 'path unavailable')):
                    with self.subTest(path=path), self.assertRaisesRegex(ValueError, message):
                        options = () if path is None else ('--uploaded-ipa', str(path))
                        self.durable_cli('upload-result', *arguments, *options)
                    self.assertIsNone(delivery.journal()[1])

                snapshot.chmod(0o600)
                snapshot.write_bytes(b'substituted SHA')
                snapshot.chmod(0o400)
                with self.assertRaisesRegex(ValueError, 'differs from the sealed digest'):
                    self.durable_cli('upload-result', *arguments, '--uploaded-ipa', str(snapshot))
                self.assertIsNone(delivery.journal()[1])
                snapshot.chmod(0o600)
                snapshot.write_bytes(raw)
                snapshot.chmod(0o400)

            self.publish_fixture(workspace, before_result=rejected_snapshots)
        self.assertEqual(delivery.journal()[1]['intent']['parameters']['ipaSha256'], sealed['ipa']['sha256'])

    def test_late_original_export_after_remote_authorization_blocks_transport(self):
        self.profile, self.kind = 'beta', 'external-beta'
        self.add_run(3701)
        original = self.delivery(3701)
        old_owner = self.reserve(original, CATALOGUE)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)
        with self.context(3702, origin=3701):
            action.package()
        self.api.jobs[3702][0]['conclusion'] = 'success'
        _, owner = self.delivery(3702, origin=3701).owners()
        receipt = original.sealed(owner)
        with self.context(3702, origin=3701, stage='upload', manifest=receipt['manifestSha256']) as workspace:
            action.restore_private_beta()
            action.manual_preflight()
            os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = receipt['manifestSha256']
            with (patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(
                    workspace, before_local_check=lambda: self.write_export(original.pending(old_owner) / 'export', '37'))),
                  self.assertRaisesRegex(ValueError, 'original export appeared')):
                action.manual_upload()
        self.assertIsNotNone(original.journal()[0])
        self.assertIsNone(original.journal()[1])
        self.assertEqual(self.transport_calls, [])

    def test_swapped_signing_storage_after_remote_authorization_blocks_transport(self):
        delivery, _, sealed = self.packaged('38')
        self.add_run(3802, recovery=True, build='38')

        def swap_marker():
            marker = delivery.root / 'host-id'
            marker.write_text('0' * 64)

        with self.context(3802, origin=3801, build='38', stage='upload', manifest=sealed['manifestSha256']) as workspace:
            action.restore_private_beta()
            action.manual_preflight()
            os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = sealed['manifestSha256']
            with (patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(workspace, before_local_check=swap_marker)),
                  self.assertRaisesRegex(ValueError, 'authorized signing storage changed')):
                action.manual_upload()
        self.assertEqual(self.transport_calls, [])
        self.assertIsNotNone(delivery.journal()[0])

    def test_missing_or_wrong_firebase_registration_does_not_reserve_build(self):
        self.add_run(3701)
        delivery = self.delivery(3701)
        key = next(name for name in FIREBASE_ENV if '_DEV_' in name)
        for raw in (b'', firebase_fixture('prod')):
            with self.subTest(received=bool(raw)), self.context(3701):
                os.environ[key] = base64.b64encode(raw).decode('ascii')
                with self.assertRaisesRegex(ValueError, 'Firebase registration|AEGIS_IOS_FIREBASE'):
                    action.package()
        self.assertIsNone(self.records.read('export-start', delivery.key))
        self.assertEqual(self.compile_calls, [])

    def test_private_alpha_can_redispatch_after_preallocation_firebase_failure(self):
        self.kind = 'private-alpha'
        self.add_run(3701)
        key = next(name for name in FIREBASE_ENV if '_DEV_' in name)
        with self.context(3701):
            os.environ[key] = ''
            with self.assertRaisesRegex(ValueError, 'Missing or oversized'):
                action.package_manual_delivery(self.delivery(3701), self.fail)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702)
        with (self.context(3702), patch.object(action.alpha, 'checked_inputs', return_value=({}, None)),
              patch.object(action.alpha, 'input_digest', return_value=CATALOGUE)):
            action.check_new_upload_runs()
            action.package_manual_delivery(self.delivery(3702),
                                           lambda env: self.fixture_command(action.ROOT/'release', 'ios', 'package', '37', environment=env))
        delivery = self.delivery(3702)
        owner, _ = delivery.owners()
        self.assertEqual(owner['run_id'], '3702')
        self.api.jobs[3702][0]['conclusion'] = 'success'
        expected = delivery.sealed(owner)['manifestSha256']
        with (self.context(3702, stage='upload', manifest=expected) as workspace,
              patch.object(action.alpha, 'checked_inputs', return_value=({}, {})),
              patch.object(action.alpha, 'input_digest', return_value=CATALOGUE),
              patch.object(action.alpha, 'legacy'), patch.object(action, 'stage', side_effect=lambda: self.publish_fixture(workspace))):
            action.restore_private_beta()
            action.manual_preflight()
            os.environ['AEGIS_IOS_VERIFIED_MANIFEST_SHA256'] = expected
            action.manual_upload()
        self.assertEqual(len(self.transport_calls), 1)
        self.assertEqual(len(self.compile_calls), 1)

    def test_cleanup_keeps_pending_private_alpha_inputs_when_the_retained_copy_is_damaged(self):
        self.kind = 'private-alpha'
        self.add_run(3801, build='38')
        original = self.delivery(3801, build='38')
        inputs = {'fixture-node': b'original private fixture'}

        def read_inputs(path):
            return ({name: (path / name).read_bytes() for name in inputs}, None)

        with (self.context(3801, build='38'), patch.object(action.alpha, 'checked_inputs', return_value=(inputs, None)),
              patch.object(action.alpha, 'input_digest', return_value=CATALOGUE)):
            action.package_manual_delivery(original, lambda env: self.fixture_command(
                action.ROOT/'release', 'ios', 'package', '38', environment=env))
        owner, _ = original.owners()
        original.pending(owner).mkdir(mode=0o700)
        pending_inputs = original.pending(owner) / 'inputs'
        pending_inputs.mkdir(mode=0o700)
        (pending_inputs / 'fixture-node').write_bytes(inputs['fixture-node'])
        (original.attempt(owner) / 'inputs' / 'fixture-node').write_bytes(b'wrong')
        self.api.runs[3801]['status'] = 'completed'
        self.add_run(3802, build='38', recovery=True)
        with (self.context(3802, build='38', origin=3801), patch.object(action.alpha, 'checked_inputs', side_effect=read_inputs),
              patch.object(action.alpha, 'input_digest', return_value='d' * 64),
              self.assertRaisesRegex(ValueError, 'preserve original scratch')):
            action.recover_manual_delivery()
        self.assertEqual((pending_inputs / 'fixture-node').read_bytes(), inputs['fixture-node'])

    def test_lost_seal_acknowledgement_resumes_verified_local_cleanup(self):
        self.profile, self.kind = 'beta', 'external-beta'
        self.add_run(3801, build='38')
        request = self.api.request

        def lose_seal_ack(path, payload=None, missing=False):
            result = request(path, payload, missing)
            if path == 'git/refs' and '/manual-sealed/' in payload['ref']:
                raise ValueError('lost seal acknowledgement')
            return result

        with self.context(3801, build='38'), patch.object(self.api, 'request', side_effect=lose_seal_ack):
            with self.assertRaisesRegex(ValueError, 'lost seal acknowledgement'):
                action.package()
        delivery = self.delivery(3801, build='38')
        _, owner = delivery.owners()
        self.assertTrue(delivery.pending(owner).is_dir())
        self.assertIsNotNone(delivery.sealed(owner))
        self.api.runs[3801]['status'] = 'completed'
        self.add_run(3802, build='38', recovery=True)
        with self.context(3802, build='38', origin=3801):
            action.recover_manual_delivery()
        self.assertFalse(delivery.pending(owner).exists())
        self.assertTrue((delivery.attempt(owner) / 'package').is_dir())
        self.assertEqual(self.transport_calls, [])

    def test_full_upload_rejects_enrolled_package_before_import_or_store(self):
        self.add_run(3701)
        original = self.delivery(3701)
        self.claim_original(original, None)
        with (self.context(3702, stage='upload'), patch.object(action, 'api') as api,
              self.assertRaisesRegex(ValueError, 'Use Recover delivery')):
            action.import_package()
        api.assert_not_called()
        self.assertEqual(original.journal(), (None, None))

    def test_recovery_preserves_original_scratch_if_replacement_alpha_inputs_are_damaged(self):
        self.kind = 'private-alpha'
        self.add_run(3801, build='38')
        original = self.delivery(3801, build='38')
        old_owner = self.reserve(original, CATALOGUE)
        self.api.runs[3801]['status'] = 'completed'
        self.add_run(3802, build='38', recovery=True)
        replacement = self.delivery(3802, origin=3801, build='38')
        with (self.context(3802, build='38', origin=3801),
              patch.object(action.alpha, 'checked_inputs', return_value=({}, None)),
              patch.object(action.alpha, 'input_digest', return_value=CATALOGUE)):
            action.package_manual_delivery(replacement, lambda env: self.fixture_command(
                action.ROOT/'release', 'ios', 'package', '38', environment=env))
        _, owner = replacement.owners()
        self.assertFalse(replacement.pending(owner).exists())
        original_work = original.pending(old_owner) / 'export' / 'work'
        original_work.parent.mkdir(mode=0o700)
        original_work.mkdir(mode=0o700)
        self.api.runs[3802]['status'] = 'completed'
        self.add_run(3803, build='38', recovery=True)
        with (self.context(3803, build='38', origin=3801),
              patch.object(action.alpha, 'checked_inputs', return_value=({}, None)),
              patch.object(action.alpha, 'input_digest', return_value='d' * 64),
              self.assertRaisesRegex(ValueError, 'preserve original scratch')):
            action.recover_manual_delivery()
        self.assertTrue(original_work.is_dir())

    def test_replaced_archive_cleanup_keeps_work_if_original_export_appears_while_reading_alpha_inputs(self):
        self.kind = 'private-alpha'
        self.add_run(3701)
        original = self.delivery(3701)
        old_owner = self.reserve(original, CATALOGUE)
        work = original.pending(old_owner) / 'export' / 'work'
        work.parent.mkdir(mode=0o700)
        work.mkdir(mode=0o700)
        replacement = dict(old_owner, run_id='3702')

        def late_export(_inputs):
            (work.parent / 'partial.ipa').touch()
            return {}, None

        with (patch.object(action.alpha, 'checked_inputs', side_effect=late_export),
              patch.object(action.alpha, 'input_digest', return_value=CATALOGUE),
              self.assertRaisesRegex(ValueError, 'original export appeared before scratch cleanup')):
            action.cleanup_replaced_archive_scratch(original, old_owner, replacement)
        self.assertTrue(work.is_dir())
        self.assertTrue((work.parent / 'partial.ipa').is_file())

    def test_unsealed_signed_export_is_repaired_and_tampering_never_falls_back_to_rebuild(self):
        self.add_run(3801, build='38')
        delivery = self.delivery(3801, build='38')
        owner = self.reserve(delivery, self.input_digest)
        self.write_export(delivery.pending(owner) / 'export', '38')
        self.api.runs[3801]['status'] = 'completed'
        self.add_run(3802, build='38', recovery=True)
        with self.context(3802, build='38', origin=3801):
            action.recover_manual_delivery()
            self.assertIn('route=upload', self.output_path.read_text())
        sealed = delivery.sealed(owner)
        self.assertIsNotNone(sealed)
        self.assertEqual(len(self.compile_calls), 0)
        self.assertEqual(len(self.transport_calls), 0)
        ipa = delivery.attempt(owner) / 'package' / sealed['ipa']['name']
        ipa.write_bytes(b'changed')
        self.add_run(3803, build='38', recovery=True)
        self.api.runs[3802]['status'] = 'completed'
        with self.context(3803, build='38', origin=3801, manifest=sealed['manifestSha256']):
            with self.assertRaisesRegex(ValueError, 'Artifact content mismatch'):
                action.restore_private_beta()
        self.assertEqual(len(self.transport_calls), 0)
        self.assertIsNone(self.records.read('archive-recovery', delivery.key))

    def test_legacy_34_never_grants_recovery_and_lost_claim_ack_never_compiles(self):
        self.add_run(3401, build='34', completed=True)
        self.add_run(3402, build='34', recovery=True)
        with self.context(3402, build='34', origin=3401):
            delivery = self.delivery(3402, origin=3401, build='34')
            self.records.create('export-start', delivery.key, dict(source=SOURCE, profile='beta', run_id='3401', attempt='1'))
            with self.assertRaisesRegex(ValueError, 'enrolled manual iOS delivery'):
                action.recover_manual_delivery()
        self.add_run(3701)
        origin = self.delivery(3701)
        self.reserve(origin, self.input_digest)
        self.api.runs[3701]['status'] = 'completed'
        self.add_run(3702, recovery=True)
        self.api.lose_ack = True
        with self.context(3702, origin=3701):
            with self.assertRaisesRegex(ValueError, 'lost acknowledgement'):
                action.package()
        self.assertEqual(self.records.read('archive-recovery', origin.key)['run_id'], '3702')
        self.assertEqual(self.compile_calls, [])


if __name__ == '__main__':
    unittest.main()
