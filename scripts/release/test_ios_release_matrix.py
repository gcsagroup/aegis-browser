"""iOS 1.1.0 Cartesian delivery matrix: Simple/Full plan, manual recovery, Apple reconcile, Bot, and GitHub Release."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import itertools
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock
import zipfile

from product_delivery import Records, allocation
from test_product_delivery import FakeGitHub


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


plan = load('ios_delivery_plan_matrix', 'ios-delivery-plan.py')
receipt = load('ios_delivery_receipt_matrix', 'ios-delivery-receipt.py')
action = load('ios_action_matrix', 'ios-action.py')
durable = action.durable
recovery = action.recovery
transport = action.transport
release = load('ios_github_release_matrix', 'ios-github-release.py')

SHA = 'a' * 40
TREE = 'b' * 40
VERSION = '1.1.0'
BUILD = '39'
TEAM = 'TEST1234AA'
CERT = '0' * 40
PROFILES = {app: f'Fixture {app}' for app in sorted(recovery.PROFILE_APPS)}
SIGNING_SHA = recovery.signing_identity_digest(TEAM, CERT, PROFILES)
SETTINGS_SHA = 'd' * 64
INPUT_SHA = 'c' * 64

ADMITTED_MANUAL_PAIRS = {
    ('alpha', 'standard'),
    ('alpha', 'private-alpha'),
    ('alpha', 'private-alpha-presets'),
    ('beta', 'standard'),
    ('beta', 'external-beta'),
    ('release', 'standard'),
}


class MatrixWorkflowApi(FakeGitHub):
    """In-memory GitHub REST + git-ref backend for offline iOS delivery and recovery tests."""

    def __init__(self):
        super().__init__()
        self.runs = {}
        self.jobs = {}
        self.artifacts = {}

    def request(self, path, payload=None, missing=False):
        if path == '':
            return {'id': durable.REPOSITORY_ID}
        if path.startswith('actions/workflows/'):
            workflow = path.split('/')[2]
            rows = [row for row in self.runs.values() if row.get('path', '').endswith('/' + workflow)]
            return {'workflow_runs': deepcopy(rows)}
        if path.startswith('actions/runs/'):
            parts = path.split('/')
            run_id = int(parts[2])
            if '/jobs?' in path:
                rows = self.jobs.get(run_id, [])
                return deepcopy({'total_count': len(rows), 'jobs': rows})
            if '/artifacts?' in path:
                rows = self.artifacts.get(run_id, [])
                return deepcopy({'total_count': len(rows), 'artifacts': rows})
            return deepcopy(self.runs[run_id])
        return super().request(path, payload, missing)


def workflow_run(run_id, title, *, path='.github/workflows/ios-delivery.yml', status='completed',
                 conclusion='success', sha=SHA, attempt=1):
    return {
        'id': run_id,
        'run_number': run_id,
        'run_attempt': attempt,
        'display_title': title,
        'head_sha': sha,
        'head_branch': 'main',
        'status': status,
        'conclusion': conclusion,
        'event': 'workflow_dispatch',
        'path': path,
        'repository': {'id': durable.REPOSITORY_ID, 'full_name': durable.REPOSITORY},
        'head_repository': {'id': durable.REPOSITORY_ID, 'full_name': durable.REPOSITORY},
    }


def workflow_job(job_id, run_id, name, *, conclusion='success', runner_name='aegis-mac-arm64', steps=None):
    return {
        'id': job_id,
        'run_id': run_id,
        'run_attempt': 1,
        'head_sha': SHA,
        'name': name,
        'status': 'completed',
        'conclusion': conclusion,
        'runner_id': 21 if runner_name else 0,
        'runner_name': runner_name,
        'steps': [] if steps is None else steps,
    }


class SimplePlanCartesianMatrix(unittest.TestCase):
    """Exhaustive Cartesian-product verification of iOS Delivery Simple normalization and runner routing."""

    @mock.patch.object(plan, 'admitted_line_refs', return_value={'refs/heads/main', 'refs/heads/releases/ios/1.0'})
    def test_simple_dispatch_full_cartesian_product(self, _registered_lines):
        operations = ('Package', 'Package and upload', '恢复交付', 'Status', 'Wait', 'Release Wait')
        products = ('Alpha', 'Beta', 'Release')
        signing_modes = ('cloud', 'manual')
        archive_signings = ('development', 'ad-hoc', 'unsigned')
        private_alphas = ('no', 'yes', 'presets')
        private_betas = ('no', 'yes', 'external')
        refs = ('refs/heads/main', 'refs/heads/releases/ios/1.0', 'refs/heads/feature/untrusted')

        evaluated = 0
        admitted_count = 0
        for op, prod, sig, arch, p_alpha, p_beta, ref in itertools.product(
            operations, products, signing_modes, archive_signings, private_alphas, private_betas, refs
        ):
            evaluated += 1
            inputs = {
                'operation': op,
                'product': prod,
                'version': VERSION,
                'build': BUILD,
                'signing_mode': sig,
                'archive_signing': arch,
                'private_alpha': p_alpha,
                'private_beta': p_beta,
            }
            if op == '恢复交付':
                inputs['original_run_id'] = '3901'

            admitted_ref = ref in {'refs/heads/main', 'refs/heads/releases/ios/1.0'}
            if op == '恢复交付':
                expected_valid = (ref == 'refs/heads/main')
            else:
                release_wait_ok = (op != 'Release Wait') or (ref == 'refs/heads/main')
                p_beta_choice_ok = p_beta in {'no', 'external'}
                p_beta_line_ok = (p_beta != 'external') or (ref == 'refs/heads/main')
                p_beta_route_ok = (p_beta == 'no') or (
                    op == 'Package and upload' and sig == 'manual' and prod == 'Beta'
                )
                p_alpha_route_ok = (p_alpha == 'no') or (
                    ref == 'refs/heads/main'
                    and op == 'Package and upload'
                    and sig == 'manual'
                    and p_beta == 'no'
                    and prod == 'Alpha'
                )
                arch_ok = (sig == 'cloud') or (arch == 'development')
                expected_valid = (
                    admitted_ref
                    and release_wait_ok
                    and p_beta_choice_ok
                    and p_beta_line_ok
                    and p_beta_route_ok
                    and p_alpha_route_ok
                    and arch_ok
                )

            if not expected_valid:
                with self.assertRaises(ValueError, msg=f'Expected rejection for {inputs} on {ref}'):
                    plan.normalize('workflow_dispatch', ref, inputs, mode='simple', source_sha=SHA)
                continue

            admitted_count += 1
            normalized = plan.normalize('workflow_dispatch', ref, inputs, mode='simple', source_sha=SHA)
            self.assertEqual(set(normalized), plan.FIELDS)
            self.assertTrue(all('\n' not in val and '\r' not in val for val in normalized.values()))

            if op == '恢复交付':
                self.assertEqual(
                    (normalized['operation'], normalized['signing_mode'], normalized['destination'],
                     normalized['recoverable'], normalized['original_run_id']),
                    ('recover-delivery', 'manual', 'testflight', 'true', '3901'),
                )
            elif op in {'Status', 'Wait', 'Release Wait'}:
                expected_op = (
                    'status-release-wait' if op == 'Release Wait'
                    else 'status-wait' if op == 'Wait'
                    else 'status-query'
                )
                self.assertEqual(
                    (normalized['operation'], normalized['profile'], normalized['destination'],
                     normalized['signing_mode'], normalized['recoverable']),
                    (expected_op, '', 'testflight', '', ''),
                )
            else:
                expected_op = 'package-upload' if op == 'Package and upload' else 'package'
                expected_dest = 'testflight' if expected_op == 'package-upload' else 'artifacts'
                expected_rec = expected_op == 'package-upload' and sig == 'manual' and ref == 'refs/heads/main'
                expected_kind = (
                    'private-alpha-presets' if p_alpha == 'presets'
                    else 'private-alpha' if p_alpha == 'yes'
                    else 'external-beta' if p_beta == 'external'
                    else 'standard'
                ) if expected_rec else ''
                self.assertEqual(normalized['operation'], expected_op)
                self.assertEqual(normalized['profile'], prod.lower())
                self.assertEqual(normalized['destination'], expected_dest)
                self.assertEqual(normalized['signing_mode'], sig)
                self.assertEqual(normalized['archive_signing'], arch if sig == 'cloud' else '')
                self.assertEqual(normalized['private_alpha'], 'true' if p_alpha != 'no' else 'false')
                self.assertEqual(normalized['alpha_presets'], 'true' if p_alpha == 'presets' else 'false')
                self.assertEqual(normalized['private_beta'], 'true' if p_beta != 'no' else 'false')
                self.assertEqual(normalized['external_beta'], 'true' if p_beta == 'external' else 'false')
                self.assertEqual(normalized['recoverable'], str(expected_rec).lower())
                self.assertEqual(normalized['recovery_kind'], expected_kind)

        self.assertEqual(evaluated, 2916)
        self.assertGreater(admitted_count, 100)

    @mock.patch.object(plan, 'admitted_line_refs', return_value={'refs/heads/main', 'refs/heads/releases/ios/1.0'})
    def test_runner_affinity_cartesian_matrix(self, _registered_lines):
        env = {
            'SHARED_IOS_LABEL': 'aegis-ios-upstream-migration',
            'SHARED_IOS_RUNNER_NAME': 'aegis-mac-arm64',
            'PRIVATE_ALPHA_LABEL': 'homeguard-release',
            'PRIVATE_ALPHA_RUNNER_NAME': 'quentin-local-homeguard-release-01',
        }
        shared_pin = recovery.signing_runner_label('aegis-mac-arm64')
        alpha_pin = recovery.signing_runner_label('quentin-local-homeguard-release-01')

        cases = [
            (dict(operation='Package and upload', product='Alpha', signing_mode='manual', private_alpha='presets'),
             'refs/heads/main', 'aegis-mac-arm64',
             ['self-hosted', 'macOS', 'ARM64', 'aegis-ios-upstream-migration', shared_pin]),
            (dict(operation='Package and upload', product='Alpha', signing_mode='manual', private_alpha='yes'),
             'refs/heads/main', 'quentin-local-homeguard-release-01',
             ['self-hosted', 'macOS', 'ARM64', 'homeguard-release', alpha_pin]),
            (dict(operation='Package and upload', product='Beta', signing_mode='manual', private_beta='external'),
             'refs/heads/main', 'aegis-mac-arm64',
             ['self-hosted', 'macOS', 'ARM64', 'aegis-ios-upstream-migration', shared_pin]),
            (dict(operation='Package and upload', product='Release', signing_mode='manual'),
             'refs/heads/main', 'aegis-mac-arm64',
             ['self-hosted', 'macOS', 'ARM64', 'aegis-ios-upstream-migration', shared_pin]),
            (dict(operation='Package', product='Release', signing_mode='manual'),
             'refs/heads/main', None,
             ['self-hosted', 'macOS', 'ARM64', 'aegis-ios-upstream-migration']),
            (dict(operation='Package and upload', product='Release', signing_mode='manual'),
             'refs/heads/releases/ios/1.0', None,
             ['self-hosted', 'macOS', 'ARM64', 'aegis-ios-upstream-migration']),
            (dict(operation='Package and upload', product='Release', signing_mode='cloud'),
             'refs/heads/main', None,
             ['self-hosted', 'macOS', 'ARM64', 'aegis-ios-upstream-migration']),
        ]
        for extra, ref, expected_name, expected_labels in cases:
            with self.subTest(extra=extra, ref=ref):
                values = plan.normalize(
                    'workflow_dispatch', ref, {'version': VERSION, 'build': BUILD, **extra}, source_sha=SHA
                )
                plan.signing_runner(values, env)
                self.assertEqual(values.get('signing_runner_name'), expected_name)
                self.assertEqual(json.loads(values['signing_runner_labels']), expected_labels)

        # Missing runner name on recoverable routes fails closed instead of scheduling unpinned jobs.
        for p_alpha, missing_key in (('presets', 'SHARED_IOS_RUNNER_NAME'), ('yes', 'PRIVATE_ALPHA_RUNNER_NAME')):
            values = plan.normalize(
                'workflow_dispatch', 'refs/heads/main',
                {'operation': 'Package and upload', 'product': 'Alpha', 'version': VERSION, 'build': BUILD,
                 'signing_mode': 'manual', 'private_alpha': p_alpha},
                source_sha=SHA,
            )
            broken_env = {k: v for k, v in env.items() if k != missing_key}
            with self.assertRaises(ValueError):
                plan.signing_runner(values, broken_env)

    def test_candidate_tag_push_cartesian_matrix(self):
        for profile in ('alpha', 'beta', 'release'):
            tag = f'candidate/ios/{VERSION}-{profile}.{BUILD}'
            ref = f'refs/tags/{tag}'
            normalized = plan.normalize('push', ref, {}, mode='simple', source_sha=SHA)
            self.assertEqual(
                (normalized['operation'], normalized['profile'], normalized['destination'],
                 normalized['tag'], normalized['signing_mode'], normalized['recoverable']),
                ('package', profile, 'github-draft', tag, 'cloud', ''),
            )
            with self.assertRaises(ValueError):
                plan.normalize('push', ref, {'product': 'Release'}, mode='simple', source_sha=SHA)
            with self.assertRaises(ValueError):
                plan.normalize('push', ref, {}, mode='full', source_sha=SHA)

            for signing_mode in ('cloud', 'manual'):
                msg = 'aegis-ios-signing-v1\n' + json.dumps({'signingMode': signing_mode, 'sourceSha': SHA})
                api = lambda p, m=msg: (
                    {'object': {'type': 'tag', 'sha': '1' * 40}} if p.startswith('git/ref/')
                    else {'object': {'type': 'commit', 'sha': SHA}, 'message': m}
                )
                self.assertEqual(plan.tag_signing_mode(durable.REPOSITORY, tag, SHA, api), signing_mode)


class FullPlanAndReceiptCartesianMatrix(unittest.TestCase):
    """Cartesian-product verification of iOS Delivery Full stages, receipts, and enrolled manual guards."""

    def test_full_operation_product_entrypoint_and_receipt_cartesian_product(self):
        operations = tuple(receipt.OPERATION_LABELS)
        products = ('Auto', 'Alpha', 'Beta', 'Release')
        entrypoints = ('actions', 'fastlane')
        receipt_states = ('none', 'unsealed_v1', 'same_run_uploaded_v2', 'separate_upload_v1')

        evaluated = 0
        for op, prod, ep, r_state in itertools.product(operations, products, entrypoints, receipt_states):
            for rec_profile in (('alpha',) if r_state == 'none' else ('alpha', 'beta', 'release')):
                evaluated += 1
                digest = 'ab' * 32
                source_token = ''
                has_uploaded_receipt = False
                if r_state == 'unsealed_v1':
                    source_token = receipt.encode(rec_profile, VERSION, BUILD, 41, 41, 1, digest, uploaded=False)
                elif r_state == 'same_run_uploaded_v2':
                    source_token = receipt.encode(rec_profile, VERSION, BUILD, 41, 41, 1, digest, uploaded=True)
                    has_uploaded_receipt = True
                elif r_state == 'separate_upload_v1':
                    source_token = receipt.encode(rec_profile, VERSION, BUILD, 41, 43, 1, digest, uploaded=False)
                    has_uploaded_receipt = True

                inputs = {'operation': receipt.OPERATION_LABELS[op][1], 'product': prod, 'package_entrypoint': ep}
                if op in {'package', 'package-upload', 'draft', 'status'} or (op == 'wait' and not source_token):
                    inputs.update(version=VERSION, build=BUILD)
                if source_token:
                    inputs['source'] = source_token
                if op in {'distribute-internal', 'distribute-external'}:
                    inputs['groups'] = 'Core Testers, QA'
                if op in {'metadata', 'compliance'}:
                    inputs['stage_input'] = '{"whatsNew":"1.1.0 Cartesian test"}'

                new_pkg = op in {'package', 'package-upload', 'draft'}
                ep_ok = (ep == 'actions') or new_pkg
                if op == 'status':
                    valid = ep_ok and not source_token
                elif new_pkg:
                    valid = ep_ok and not source_token
                elif op == 'wait':
                    valid = ep_ok and (
                        not source_token or prod in {'Auto', rec_profile.title()}
                    )
                elif op == 'upload':
                    valid = ep_ok and bool(source_token) and prod in {'Auto', rec_profile.title()}
                elif op in {'metadata', 'compliance', 'distribute-internal'}:
                    valid = (
                        ep_ok and bool(source_token) and has_uploaded_receipt
                        and prod in {'Auto', rec_profile.title()}
                    )
                elif op == 'distribute-external':
                    valid = (
                        ep_ok and bool(source_token) and has_uploaded_receipt
                        and rec_profile != 'alpha'
                        and prod in {'Auto', rec_profile.title()}
                    )
                else:
                    valid = False

                if not valid:
                    with self.assertRaises(ValueError, msg=f'Expected rejection: {op=} {prod=} {ep=} {r_state=} {rec_profile=}'):
                        plan.normalize('workflow_dispatch', 'refs/heads/main', inputs, mode='full', source_sha=SHA)
                    continue

                normalized = plan.normalize('workflow_dispatch', 'refs/heads/main', inputs, mode='full', source_sha=SHA)
                if op == 'status':
                    self.assertEqual(normalized['operation'], 'status-query')
                elif op == 'wait' and not source_token:
                    self.assertEqual(normalized['operation'], 'status-wait')
                elif op == 'draft':
                    expected_prof = 'alpha' if prod == 'Auto' else prod.lower()
                    self.assertEqual(
                        (normalized['operation'], normalized['destination'], normalized['tag']),
                        ('package', 'github-draft', f'candidate/ios/v{VERSION}.{BUILD}-{expected_prof}'),
                    )
                elif op in {'distribute-internal', 'distribute-external'}:
                    suffix = op.removeprefix('distribute-')
                    self.assertEqual(
                        (normalized['operation'], normalized['destination'], normalized['groups']),
                        ('distribute', f'testflight-{suffix}', 'Core Testers,QA'),
                    )
                elif new_pkg:
                    expected_prof = 'alpha' if prod == 'Auto' else prod.lower()
                    self.assertEqual(normalized['profile'], expected_prof)
                    self.assertEqual(normalized['package_entrypoint'], ep)
                else:
                    self.assertEqual(normalized['profile'], rec_profile)
                    self.assertEqual(normalized['signing_mode'], '')

        self.assertEqual(evaluated, 800)

    def test_enrolled_manual_package_blocks_full_upload_and_requires_recover_delivery(self):
        api = MatrixWorkflowApi()
        store = Records(api, durable.REPOSITORY_ID, durable.APPLICATION)
        budget = durable.key(VERSION, BUILD)
        store.create('export-start', budget, {'schema': recovery.SCHEMA, 'run_id': '3901'})
        env = {
            'GITHUB_REPOSITORY': durable.REPOSITORY,
            'RELEASE_STAGE': 'upload',
            'RELEASE_VERSION': VERSION,
            'RELEASE_BUILD': BUILD,
            'RELEASE_PROFILE': 'release',
            'PACKAGE_RUN_ID': '3901',
            'SOURCE_ATTEMPT': '1',
            'RELEASE_MANIFEST_SHA256': 'ab' * 32,
        }
        with (mock.patch.dict('os.environ', env, clear=False),
              mock.patch.object(action, 'source', return_value=(SHA, TREE)),
              mock.patch.object(durable, 'records', return_value=store)):
            with self.assertRaisesRegex(ValueError, 'Use Recover delivery for this enrolled manual package'):
                action.import_package()


class ManualRecoveryAndReconcileCartesianMatrix(unittest.TestCase):
    """Cartesian-product verification of manual iOS recovery kinds, routes, preflight, and Apple reconciliation."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        home_patch = mock.patch.object(Path, 'home', return_value=self.home)
        home_patch.start()
        self.addCleanup(home_patch.stop)
        acl_patch = mock.patch.object(recovery, 'acl_entries', return_value=[])
        acl_patch.start()
        self.addCleanup(acl_patch.stop)
        alpha_acl = mock.patch.object(action.alpha, 'acl_entries', return_value=[])
        alpha_acl.start()
        self.addCleanup(alpha_acl.stop)
        self.root = self.home / '.local/share/aegis-ios-manual-delivery'

    def _delivery(self, store, *, profile='alpha', kind='standard', run_id='3902', original_run='3901',
                  runner='aegis-mac-arm64', build=BUILD, source_sha=SHA):
        return recovery.Delivery(
            store, VERSION, build, {'sha': source_sha, 'tree': TREE},
            run_id, runner, self.root, original_run, profile=profile, kind=kind,
        )

    def _seed_allocation(self, api, store, *, profile, kind, run_id='3901', runner='aegis-mac-arm64', build=BUILD):
        host_sha = self._delivery(store, profile=profile, kind=kind, run_id=run_id,
                                  original_run=None, runner=runner, build=build).host_digest(initialize=True)
        record = {
            'schema': recovery.SCHEMA,
            'version': VERSION,
            'build': build,
            'profile': profile,
            'kind': kind,
            'audience': 'INTERNAL_ONLY' if profile == 'alpha' else 'APP_STORE_ELIGIBLE',
            'source': {'sha': SHA, 'tree': TREE},
            'input_sha256': None if kind == 'standard' else INPUT_SHA,
            'signing_sha256': SIGNING_SHA,
            'archive_settings_sha256': SETTINGS_SHA,
            'run_id': run_id,
            'attempt': '1',
            'runner': runner,
            'host_sha256': host_sha,
            'archive_utc': '20261206T000000Z',
        }
        store.create('export-start', allocation(durable.APPLICATION, VERSION, build), record)
        api.runs[int(run_id)] = workflow_run(int(run_id), f'iOS Delivery Package and upload {VERSION}({build})',
                                             conclusion='failure')
        return record

    def _write_sealed_package(self, delivery, owner):
        attempt_dir = delivery.attempt(owner)
        pkg_dir = attempt_dir / 'package'
        pkg_dir.mkdir(parents=True, mode=0o700)
        for cur in (self.root, self.root / delivery.version, attempt_dir.parent, attempt_dir, pkg_dir):
            cur.chmod(0o700)
        stem = f'Aegis-{delivery.profile}-{delivery.version}-{delivery.build}-ios'
        ipa_name, dsym_name = f'{stem}.ipa', f'{stem}.app.dSYM.zip'
        ipa_bytes = f'ipa-{delivery.profile}-{delivery.kind}-{delivery.build}'.encode()
        dsym_bytes = f'dsym-{delivery.profile}-{delivery.kind}-{delivery.build}'.encode()
        (pkg_dir / ipa_name).write_bytes(ipa_bytes)
        (pkg_dir / dsym_name).write_bytes(dsym_bytes)
        manifest = {
            'schemaVersion': 1,
            'repository': durable.REPOSITORY,
            'platform': 'ios',
            'applicationId': 'com.gcsa.aegis',
            'profile': delivery.profile,
            'version': delivery.version,
            'build': delivery.build,
            'format': 'ipa',
            'releaseReady': False,
            'source': {'sha': SHA, 'tree': TREE, 'dirty': False},
            'details': {
                'signingMode': 'manual',
                'signing': 'app-store-export',
                'appleTeamId': TEAM,
                'certificateSha1': CERT,
                'provisioningProfiles': PROFILES,
                'testFlightInternalTestingOnly': delivery.profile == 'alpha',
                'privateAlphaNodes': delivery.kind in recovery.ALPHA_KINDS,
                'privateAlphaPresets': delivery.kind == 'private-alpha-presets',
                'privateBetaTestNode': delivery.kind == 'external-beta',
                'externalBetaNodes': delivery.kind == 'external-beta',
                'recoveryInputSha256': owner['input_sha256'],
            },
            'assets': [
                {'name': ipa_name, 'size': len(ipa_bytes), 'sha256': hashlib.sha256(ipa_bytes).hexdigest()},
                {'name': dsym_name, 'size': len(dsym_bytes), 'sha256': hashlib.sha256(dsym_bytes).hexdigest()},
            ],
        }
        raw_manifest = (json.dumps(manifest, sort_keys=True, indent=2) + '\n').encode()
        manifest_sha = hashlib.sha256(raw_manifest).hexdigest()
        (pkg_dir / 'ios-manifest.json').write_bytes(raw_manifest)
        (pkg_dir / 'ios-manifest.json.sha256').write_text(f'{manifest_sha}  ios-manifest.json\n')
        origin = {
            'repository': durable.REPOSITORY,
            'runId': int(owner['run_id']),
            'attempt': 1,
            'sourceSha': SHA,
            'sourceTree': TREE,
            'runIdLocal': f"ios-gh-{owner['run_id']}-1",
            'manifestSha256': manifest_sha,
        }
        (pkg_dir / 'package-origin.json').write_text(json.dumps(origin))
        for member in pkg_dir.iterdir():
            member.chmod(0o600)
        sealed = action.manual_package_receipt(delivery, owner, pkg_dir, verify_binary=False)
        delivery.store.create('manual-sealed', delivery.seal_key(owner), sealed)
        return sealed

    def test_profile_and_recovery_kind_cartesian_product(self):
        profiles = ('alpha', 'beta', 'release')
        kinds = ('standard', 'private-alpha', 'private-alpha-presets', 'external-beta')
        for idx, (profile, kind) in enumerate(itertools.product(profiles, kinds), start=50):
            api = MatrixWorkflowApi()
            store = Records(api, durable.REPOSITORY_ID, durable.APPLICATION)
            build = str(idx)
            runner = 'quentin-local-homeguard-release-01' if kind == 'private-alpha' else 'aegis-mac-arm64'
            if (profile, kind) not in ADMITTED_MANUAL_PAIRS:
                with self.assertRaises(ValueError):
                    self._delivery(store, profile=profile, kind=kind, build=build, runner=runner)
                store.create('export-start', allocation(durable.APPLICATION, VERSION, build), {
                    'schema': recovery.SCHEMA, 'run_id': '3901', 'version': VERSION,
                    'build': build, 'kind': kind, 'profile': profile, 'runner': runner,
                })
                planned = plan.normalize(
                    'workflow_dispatch', 'refs/heads/main',
                    {'operation': '恢复交付', 'version': VERSION, 'build': build, 'original_run_id': '3901'},
                    source_sha=SHA,
                )
                with self.assertRaises(ValueError):
                    plan.resolve_recovery(planned, store)
                continue

            self._seed_allocation(api, store, profile=profile, kind=kind, runner=runner, build=build)
            planned = plan.normalize(
                'workflow_dispatch', 'refs/heads/main',
                {'operation': '恢复交付', 'version': VERSION, 'build': build, 'original_run_id': '3901'},
                source_sha=SHA,
            )
            plan.resolve_recovery(planned, store)
            plan.signing_runner(planned, {
                'SHARED_IOS_LABEL': 'aegis-ios-upstream-migration',
                'PRIVATE_ALPHA_LABEL': 'homeguard-release',
            })
            self.assertEqual(planned['profile'], profile)
            self.assertEqual(planned['recovery_kind'], kind)
            self.assertEqual(planned['private_alpha'], str(kind in recovery.ALPHA_KINDS).lower())
            self.assertEqual(planned['alpha_presets'], str(kind == 'private-alpha-presets').lower())
            self.assertEqual(planned['external_beta'], str(kind == 'external-beta').lower())
            self.assertEqual(planned['signing_runner_name'], runner)
            labels = json.loads(planned['signing_runner_labels'])
            expected_pool = 'homeguard-release' if kind == 'private-alpha' else 'aegis-ios-upstream-migration'
            self.assertEqual(labels, ['self-hosted', 'macOS', 'ARM64', expected_pool, recovery.signing_runner_label(runner)])

    def test_recovery_route_state_machine_across_all_admitted_kinds(self):
        fresh_absent = {
            'appId': durable.APPLICATION,
            'version': VERSION,
            'build': BUILD,
            'buildId': None,
            'processingState': 'NOT_FOUND',
            'uploads': [],
            'observedAt': datetime.now(timezone.utc).isoformat(),
        }
        for idx, (profile, kind) in enumerate(sorted(ADMITTED_MANUAL_PAIRS), start=70):
            for target_route in ('rebuild', 'repair', 'upload', 'reconcile'):
                with self.subTest(profile=profile, kind=kind, target_route=target_route):
                    api = MatrixWorkflowApi()
                    store = Records(api, durable.REPOSITORY_ID, durable.APPLICATION)
                    build = f'{idx}{("rebuild", "repair", "upload", "reconcile").index(target_route) + 1}'
                    runner = 'quentin-local-homeguard-release-01' if kind == 'private-alpha' else 'aegis-mac-arm64'
                    owner = self._seed_allocation(api, store, profile=profile, kind=kind, runner=runner, build=build)
                    producer_name = recovery.PRODUCERS[kind]
                    archive_step = recovery.ARCHIVE_STEPS[kind]
                    store_name = recovery.STORES[kind]
                    api.jobs[3901] = [
                        workflow_job(101, 3901, producer_name, conclusion='failure', runner_name=runner,
                                     steps=[{'name': archive_step, 'started_at': '2026-12-06T00:00:01Z', 'conclusion': 'failure'}]),
                        workflow_job(102, 3901, store_name, conclusion='skipped', runner_name='', steps=[]),
                    ]
                    delivery = self._delivery(store, profile=profile, kind=kind, build=build, runner=runner)

                    if target_route == 'repair':
                        pending = delivery.pending(owner)
                        (pending / 'export').mkdir(parents=True, mode=0o700)
                        for cur in (self.root / VERSION, pending.parent, pending, pending / 'export'):
                            cur.chmod(0o700)
                        (pending / 'export' / 'partial.ipa').write_bytes(b'interrupted')
                        self.assertEqual(delivery.recovery_route(owner, owner, durable.jobs, True), 'repair')
                    elif target_route == 'upload':
                        sealed = self._write_sealed_package(delivery, owner)
                        self.assertEqual(delivery.recovery_route(owner, owner, durable.jobs, True), 'upload')
                        # Verify standard vs private public-locator contract!
                        if kind == 'standard':
                            with self.assertRaisesRegex(ValueError, 'permanent original public package locator'):
                                action.require_manual_package_locator(delivery, owner, sealed)
                            future = (datetime.now(timezone.utc) + timedelta(days=20)).isoformat()
                            digest = 'sha256:' + '11' * 32
                            store.create('package', delivery.key, {
                                'origin': {
                                    'repository': durable.REPOSITORY, 'runId': 3901, 'attempt': 1,
                                    'runIdLocal': 'ios-gh-3901-1', 'sourceSha': SHA, 'sourceTree': TREE,
                                    'manifestSha256': sealed['manifestSha256'],
                                },
                                'package_job_id': 101, 'artifact_id': 900,
                                'artifact_name': 'ios-package-3901-1', 'artifact_digest': digest,
                                'version': VERSION, 'build': build, 'profile': profile,
                            })
                            api.jobs[3901] = [
                                workflow_job(101, 3901, 'ios-package', conclusion='success', runner_name=runner,
                                             steps=[{'name': archive_step, 'started_at': '2026-12-06T00:00:01Z', 'conclusion': 'success'}]),
                                workflow_job(103, 3901, 'seal-package', conclusion='success', runner_name='ubuntu'),
                                workflow_job(102, 3901, store_name, conclusion='cancelled', runner_name='', steps=[]),
                            ]
                            api.artifacts[3901] = [{
                                'id': 900, 'name': 'ios-package-3901-1', 'expired': False,
                                'digest': digest, 'expires_at': future,
                            }]
                            action.require_manual_package_locator(delivery, owner, sealed)
                        else:
                            action.require_manual_package_locator(delivery, owner, sealed)
                            store.create('package', delivery.key, {'unexpected': True})
                            with self.assertRaisesRegex(ValueError, 'Public package locator contradicts'):
                                action.require_manual_package_locator(delivery, owner, sealed)
                    elif target_route == 'reconcile':
                        self.assertEqual(delivery.recovery_route(owner, owner, durable.jobs, False), 'reconcile')
                    else:
                        self.assertEqual(delivery.recovery_route(owner, owner, durable.jobs, True), 'rebuild')
                        api.runs[3902] = workflow_run(3902, f'iOS Delivery 恢复交付 {VERSION}({build})', status='in_progress', conclusion=None)
                        apple_for_build = {**fresh_absent, 'build': build}
                        reserved = delivery.reserve(
                            owner['input_sha256'], durable.jobs, lambda _owners: None, apple_for_build,
                            signing_sha256=SIGNING_SHA, archive_settings_sha256=SETTINGS_SHA,
                        )
                        self.assertEqual(reserved['original_run'], '3901')
                        # Second rebuild on the same build must be rejected!
                        api.runs[3902] = workflow_run(3902, f'iOS Delivery 恢复交付 {VERSION}({build})', conclusion='failure')
                        api.jobs[3902] = [
                            workflow_job(201, 3902, producer_name, conclusion='failure', runner_name=runner,
                                         steps=[{'name': archive_step, 'started_at': '2026-12-06T00:05:00Z', 'conclusion': 'failure'}]),
                            workflow_job(202, 3902, store_name, conclusion='skipped', runner_name='', steps=[]),
                        ]
                        second = self._delivery(store, profile=profile, kind=kind, run_id='3903', build=build, runner=runner)
                        with self.assertRaisesRegex(ValueError, 'already allocated'):
                            second.recovery_route(owner, reserved, durable.jobs, True)

    def test_apple_reconciliation_outcome_cartesian_matrix(self):
        sealed = {'ipa': {'sha256': 'ee' * 32}}
        intent = {'operation': 'apple-upload'}
        done = {'intent': intent, 'result': {'status': 'uploaded_processing_unverified'}}

        # 1. Incomplete read / absent build matrix
        self.assertEqual(
            recovery.reconcile({'waitReadIncomplete': True}, sealed, intent, None, 'INTERNAL_ONLY')['state'],
            'upload_outcome_unknown',
        )
        absent = {'buildId': None, 'processingState': 'NOT_FOUND', 'uploads': []}
        self.assertEqual(recovery.reconcile(absent, sealed, None, None, 'INTERNAL_ONLY')['state'], 'not_found')
        self.assertEqual(recovery.reconcile(absent, sealed, intent, None, 'INTERNAL_ONLY')['state'], 'upload_outcome_unknown')

        # 2. Pre-build upload states (buildId is None)
        for upload_state, journal, expected in (
            ('FAILED', (None, None), 'apple_failed_use_new_build'),
            ('FAILED', (intent, None), 'upload_outcome_unknown'),
            ('AWAITING_UPLOAD', (intent, done), 'apple_reservation_unverified'),
            ('PROCESSING', (intent, done), 'apple_upload_in_progress'),
        ):
            apple = {'buildId': None, 'processingState': 'PROCESSING', 'uploads': [{'id': 'u1', 'state': upload_state}]}
            report = recovery.reconcile(apple, sealed, journal[0], journal[1], 'APP_STORE_ELIGIBLE')
            self.assertEqual(report['state'], expected)

        # 3. Cartesian sweep over linked Apple builds: audience x processingState x internalState x expired x checksum
        for req_audience, build_audience, proc_state, internal_state, expired, sha_match in itertools.product(
            ('INTERNAL_ONLY', 'APP_STORE_ELIGIBLE'),
            ('INTERNAL_ONLY', 'APP_STORE_ELIGIBLE'),
            ('VALID', 'PROCESSING', 'INVALID'),
            ('READY_FOR_BETA_TESTING', 'PROCESSING_EXCEPTION'),
            (False, True),
            (True, False),
        ):
            apple = {
                'buildId': 'b1',
                'processingState': proc_state,
                'expired': expired,
                'buildAudienceType': build_audience,
                'internalState': internal_state,
                'uploads': [{'id': 'u1', 'buildId': 'b1', 'state': 'COMPLETE',
                             'ipaSha256': 'ee' * 32 if sha_match else 'ff' * 32}],
            }
            report = recovery.reconcile(apple, sealed, intent, done, req_audience)
            if proc_state == 'INVALID':
                expected = 'apple_failed_use_new_build'
            elif not sha_match:
                expected = 'apple_build_conflict_or_provenance_unverified'
            elif (proc_state == 'VALID' and not expired and build_audience == req_audience
                  and internal_state == 'READY_FOR_BETA_TESTING'):
                expected = 'testflight_build_available'
            else:
                expected = 'apple_build_not_ready'
            self.assertEqual(report['state'], expected)

        # 4. Cartesian sweep over altool MD5 + file metadata provenance combinations
        sealed_full = {'ipa': {'name': 'Aegis-beta-1.1.0-41-ios.ipa', 'sha256': 'ee' * 32, 'size': 39757888}}
        expected_md5 = '39228c1170b6f4db52dd6352f0e3c9b0'
        for sha_state, md5_state, name_state, size_state, local_md5 in itertools.product(
            ('none', 'match', 'mismatch'),
            ('none', 'match', 'mismatch'),
            ('none', 'match', 'mismatch'),
            ('none', 'match', 'mismatch'),
            (expected_md5, None),
        ):
            row = {
                'id': 'u-altool',
                'buildId': 'b1',
                'state': 'COMPLETE',
                'ipaSha256': None if sha_state == 'none' else ('ee' * 32 if sha_state == 'match' else 'ff' * 32),
            }
            if md5_state != 'none':
                row['ipaMd5'] = expected_md5 if md5_state == 'match' else '00' * 16
            if name_state != 'none':
                row['ipaFileName'] = sealed_full['ipa']['name'] if name_state == 'match' else 'wrong.ipa'
            if size_state != 'none':
                row['ipaFileSize'] = sealed_full['ipa']['size'] if size_state == 'match' else 12345
            apple = {
                'buildId': 'b1',
                'processingState': 'VALID',
                'expired': False,
                'buildAudienceType': 'APP_STORE_ELIGIBLE',
                'internalState': 'READY_FOR_BETA_TESTING',
                'uploads': [row],
            }
            report = recovery.reconcile(apple, sealed_full, intent, done, 'APP_STORE_ELIGIBLE', ipa_md5=local_md5)
            provenance_ok = (
                name_state != 'mismatch'
                and size_state != 'mismatch'
                and sha_state != 'mismatch'
                and (md5_state == 'none' or (md5_state == 'match' and local_md5 == expected_md5))
                and (sha_state == 'match' or (md5_state == 'match' and local_md5 == expected_md5))
            )
            self.assertEqual(
                report['state'],
                'testflight_build_available' if provenance_ok else 'apple_build_conflict_or_provenance_unverified',
            )

    def test_manual_preflight_quota_vs_preset_and_standard_matrix(self):
        for idx, (profile, kind) in enumerate(sorted(ADMITTED_MANUAL_PAIRS), start=90):
            with self.subTest(profile=profile, kind=kind):
                api = MatrixWorkflowApi()
                store = Records(api, durable.REPOSITORY_ID, durable.APPLICATION)
                build = str(idx)
                runner = 'quentin-local-homeguard-release-01' if kind == 'private-alpha' else 'aegis-mac-arm64'
                owner = self._seed_allocation(api, store, profile=profile, kind=kind, runner=runner, build=build)
                api.runs[3901] = workflow_run(3901, f'iOS Delivery Package and upload {VERSION}({build})',
                                              status='in_progress', conclusion=None)
                producer_name = recovery.PRODUCERS[kind]
                archive_step = recovery.ARCHIVE_STEPS[kind]
                api.jobs[3901] = [
                    workflow_job(101, 3901, producer_name, conclusion='success', runner_name=runner,
                                 steps=[{'name': archive_step, 'started_at': '2026-12-06T00:00:01Z', 'conclusion': 'success'}]),
                ]
                if kind == 'standard':
                    api.jobs[3901].append(workflow_job(103, 3901, 'seal-package', conclusion='success', runner_name='ubuntu'))
                delivery = self._delivery(store, profile=profile, kind=kind, run_id='3901',
                                          original_run=None, build=build, runner=runner)
                sealed = self._write_sealed_package(delivery, owner)
                if kind == 'standard':
                    future = (datetime.now(timezone.utc) + timedelta(days=20)).isoformat()
                    digest = 'sha256:' + '22' * 32
                    store.create('package', delivery.key, {
                        'origin': {
                            'repository': durable.REPOSITORY, 'runId': 3901, 'attempt': 1,
                            'runIdLocal': 'ios-gh-3901-1', 'sourceSha': SHA, 'sourceTree': TREE,
                            'manifestSha256': sealed['manifestSha256'],
                        },
                        'package_job_id': 101, 'artifact_id': 901,
                        'artifact_name': 'ios-package-3901-1', 'artifact_digest': digest,
                        'version': VERSION, 'build': build, 'profile': profile,
                    })
                    api.artifacts[3901] = [{
                        'id': 901, 'name': 'ios-package-3901-1', 'expired': False,
                        'digest': digest, 'expires_at': future,
                    }]
                restored_dir = self.home / f'restored-{build}'
                shutil.copytree(delivery.attempt(owner) / 'package', restored_dir)
                for member in restored_dir.iterdir():
                    member.chmod(0o600)
                restored_dir.chmod(0o700)
                out_file = self.home / f'out-{build}.txt'
                out_file.write_text('')
                runner_temp = self.home / f'temp-{build}'
                runner_temp.mkdir(mode=0o700)
                env = {
                    'GITHUB_ACTIONS': 'true',
                    'GITHUB_REPOSITORY': durable.REPOSITORY,
                    'GITHUB_EVENT_NAME': 'workflow_dispatch',
                    'GITHUB_REF': 'refs/heads/main',
                    'GITHUB_WORKFLOW_REF': 'gcsagroup/aegis-browser/.github/workflows/ios-delivery.yml@refs/heads/main',
                    'GITHUB_RUN_ID': '3901',
                    'GITHUB_RUN_ATTEMPT': '1',
                    'DELIVERY_MODE': 'simple',
                    'RUNNER_ENVIRONMENT': 'self-hosted',
                    'RUNNER_OS': 'macOS',
                    'RUNNER_NAME': runner,
                    'RUNNER_TEMP': str(runner_temp),
                    'RELEASE_SIGNING_RUNNER_NAME': runner,
                    'RELEASE_RECOVERABLE': 'true',
                    'RELEASE_RECOVERY_KIND': kind,
                    'RELEASE_OPERATION': 'package-upload',
                    'RELEASE_DESTINATION': 'testflight',
                    'RELEASE_SIGNING_MODE': 'manual',
                    'RELEASE_PROFILE': profile,
                    'RELEASE_VERSION': VERSION,
                    'RELEASE_BUILD': build,
                    'RELEASE_RUN_ID': 'ios-gh-3901-1',
                    'RELEASE_MANIFEST_SHA256': sealed['manifestSha256'],
                    'AEGIS_IOS_ALPHA_NODES_ENABLED': str(kind in recovery.ALPHA_KINDS).lower(),
                    'AEGIS_IOS_ALPHA_PRESETS_ENABLED': str(kind == 'private-alpha-presets').lower(),
                    'GITHUB_OUTPUT': str(out_file),
                }
                quota_descriptor = {'endpoint': 'https://quota.example.test'} if kind == 'private-alpha' else None
                live_quota = mock.Mock()
                fake_legacy = mock.Mock(run_live_quota=live_quota)
                with (mock.patch.dict('os.environ', env, clear=True),
                      mock.patch.object(action, 'source', return_value=(SHA, TREE)),
                      mock.patch.object(durable, 'records', return_value=store),
                      mock.patch.object(action, 'directory', return_value=restored_dir),
                      mock.patch.object(action, 'manual_package_receipt', return_value=sealed),
                      mock.patch.object(action.alpha, 'checked_inputs', return_value=({}, quota_descriptor)),
                      mock.patch.object(action.alpha, 'legacy', return_value=fake_legacy)):
                    with mock.patch.dict('os.environ', {'AEGIS_ASC_KEY_ID': 'LEAKED'}):
                        with self.assertRaisesRegex(ValueError, 'without ASC credentials'):
                            action.manual_preflight()
                    action.manual_preflight()
                self.assertIn(f"manifest_sha256={sealed['manifestSha256']}", out_file.read_text())
                self.assertEqual(live_quota.call_count, 1 if kind == 'private-alpha' else 0)


def ios_release_evidence(release_type='stable', signing_mode='manual', delivery_path='manual_same_run',
                         version=VERSION, build='41'):
    profile = 'beta' if release_type == 'beta' else 'release'
    if signing_mode == 'cloud':
        ipa_name = f'Aegis-cloud-poc-{version}-{build}.ipa'
        dsym_name = f'Aegis-cloud-poc-{version}-{build}.dSYM.zip'
        extra_assets = [{'name': name, 'size': 2, 'sha256': 'aa' * 32} for name in sorted(transport.CLOUD_EVIDENCE)]
    else:
        ipa_name = f'Aegis-{profile}-{version}-{build}-ios.ipa'
        dsym_name = f'Aegis-{profile}-{version}-{build}-ios.app.dSYM.zip'
        extra_assets = []
    ipa_sha = '12' * 32
    dsym_sha = '34' * 32
    manifest_sha = '56' * 32
    manifest = {
        'repository': release.REPOSITORY,
        'platform': 'ios',
        'applicationId': release.APPLICATION_ID,
        'profile': profile,
        'version': version,
        'build': build,
        'source': {'sha': SHA, 'tree': TREE, 'dirty': False},
        'details': {'signingMode': signing_mode},
        'assets': [
            {'name': ipa_name, 'size': 4, 'sha256': ipa_sha},
            {'name': dsym_name, 'size': 4, 'sha256': dsym_sha},
            *extra_assets,
        ],
    }
    origin = {
        'repository': release.REPOSITORY,
        'runId': 4100,
        'attempt': 1,
        'sourceSha': SHA,
        'sourceTree': TREE,
        'runIdLocal': 'ios-gh-4100-1',
        'manifestSha256': manifest_sha,
    }
    separate = delivery_path == 'manual_recovered_separate_run'
    parameters = {}
    if delivery_path != 'legacy_upload':
        upload_run_id = '4105' if separate else '4100'
        parameters = {
            'manualDeliverySchema': recovery.SCHEMA,
            'producerRun': '4100',
            'producerAttempt': '1',
            'uploadRun': upload_run_id,
            'uploadAttempt': '1',
            'ipaSha256': ipa_sha,
            'inputSha256': None,
        }
    intent = {
        'operation': 'apple-upload',
        'platform': 'ios',
        'applicationId': release.APPLICATION_ID,
        'version': version,
        'build': build,
        'profile': profile,
        'format': 'ipa',
        'manifestSha256': manifest_sha,
        'parameters': parameters,
    }

    def job(job_id, run_id, name):
        return {
            'id': job_id, 'name': name, 'run_id': run_id, 'run_attempt': 1,
            'head_sha': SHA, 'status': 'completed', 'conclusion': 'success',
        }

    pkg_jobs = [job(11, 4100, 'ios-package'), job(12, 4100, 'seal-package')]
    if not separate:
        pkg_jobs.append(job(13, 4100, 'upload-new'))
    pkg_run = {
        **workflow_run(4100, f'iOS Delivery Package and upload {version}({build})',
                       conclusion='failure' if separate else 'success'),
        'jobs': pkg_jobs,
    }
    status_run = {
        **workflow_run(4109, f'iOS Delivery Release Wait {version}({build})'),
        'jobs': [job(21, 4109, 'status-query')],
    }
    payload = {
        'version': version,
        'build': build,
        'repository': {'id': release.REPOSITORY_ID, 'full_name': release.REPOSITORY, 'default_branch': 'main'},
        'current_sha': SHA,
        'current_tree': TREE,
        'package_run': pkg_run,
        'package_record': {
            'origin': origin, 'profile': profile, 'version': version, 'build': build,
            'package_job_id': 11, 'artifact_id': 700, 'artifact_name': 'ios-package-4100-1',
            'artifact_digest': 'sha256:' + '77' * 32,
        },
        'package_artifact': {
            'id': 700, 'name': 'ios-package-4100-1', 'expired': False, 'digest': 'sha256:' + '77' * 32,
        },
        'manifest': manifest,
        'manifest_sha256': manifest_sha,
        'upload_start': intent,
        'upload_result': {
            'intent': intent,
            'result': {'status': 'uploaded_processing_unverified', 'appId': release.APPLICATION},
        },
        'status_run': status_run,
        'status_artifact': {
            'id': 800, 'name': 'ios-release-status-4109-1', 'expired': False,
            'digest': 'sha256:' + '88' * 32, 'run_id': 4109,
        },
        'status': {
            'platform': 'ios',
            'applicationId': release.APPLICATION_ID,
            'version': version,
            'build': build,
            'queryMode': 'release-wait',
            'readOnly': True,
            'packageProvenanceVerified': False,
            'querySource': {'sha': SHA, 'tree': TREE, 'dirty': False},
            'remote': {
                'appId': release.APPLICATION,
                'processingState': 'VALID',
                'expired': False,
                'uploadState': 'COMPLETE',
                'buildIdentitySha256': '99' * 32,
                'observedAt': datetime.now(timezone.utc).isoformat(),
            },
        },
    }
    if separate:
        payload['upload_run'] = {
            **workflow_run(4105, f'iOS Delivery 恢复交付 {version}({build})'),
            'jobs': [job(15, 4105, 'upload-new')],
        }
    return payload


class IosPublisher:
    """In-memory GitHub Release + ruleset + environment approval state machine for iOS publication matrix."""

    def __init__(self, release_plan):
        self.plan = release_plan
        self.tag = None
        self.release = None
        self.mutations = []
        desired = json.loads((Path(__file__).resolve().parents[2] / release.TAG_RULESET).read_text())
        self.ruleset = {k: v for k, v in desired.items() if k != 'bypass_actors'}
        self.ruleset.update(id=7, name=desired['name'])
        self.environment = {
            'id': 901,
            'can_admins_bypass': False,
            'deployment_branch_policy': {'protected_branches': True},
            'protection_rules': [{
                'type': 'required_reviewers',
                'reviewers': [{'type': 'User', 'reviewer': {'id': 287940781, 'login': 'quinn521'}}],
            }],
        }
        self.approval = {
            'state': 'approved',
            'comment': 'publish ' + release_plan['planSha256'],
            'environments': [{'id': 901, 'name': release.PRODUCTION_ENVIRONMENT}],
            'user': {'id': 287940781, 'login': 'quinn521'},
        }

    def api(self, path, payload=None, method=None):
        if path.startswith('rulesets?') and payload is None:
            return [{'id': 7, 'name': self.ruleset['name']}]
        if path == 'rulesets/7':
            return self.ruleset
        if path.startswith('releases/tags/'):
            if self.release is None or self.release.get('draft') is True:
                raise release.NotFoundError(path)
            return self.release
        if path.startswith('releases?'):
            return [self.release] if self.release and self.release.get('draft') is True else []
        if path == 'releases' and payload is not None:
            self.mutations.append((path, payload))
            self.release = {'id': 600, 'assets': [], **payload}
            return self.release
        if path == 'releases/600' and method == 'PATCH':
            self.mutations.append((path, payload))
            self.release.update(payload)
            return self.release
        if path == 'releases/600':
            return self.release
        if path.startswith('git/ref/tags/'):
            if self.tag is None:
                raise release.NotFoundError(path)
            return {'object': {'type': 'tag', 'sha': self.tag['tag_sha']}}
        if path.startswith('git/tags/'):
            return {'message': self.tag['message'], 'object': {'sha': self.tag['target_sha'], 'type': 'commit'}}
        if path.startswith('environments/'):
            return self.environment
        if path.startswith('collaborators?'):
            return [{'id': 287940781, 'login': 'quinn521', 'permissions': {'admin': True}}]
        if path == 'actions/runs/555/approvals':
            return [self.approval]
        raise AssertionError(path)

    def github(self, path, payload=None, missing=False):
        del missing
        if path == 'git/tags':
            self.mutations.append((path, payload))
            self.tag = {'tag_sha': 'e' * 40, 'target_sha': payload['object'], 'message': payload['message']}
            return {'sha': 'e' * 40}
        if path == 'git/refs':
            self.mutations.append((path, payload))
            return {'ref': payload['ref'], 'object': {'sha': payload['sha']}}
        raise AssertionError(path)


class DurableAndGitHubReleaseCartesianMatrix(unittest.TestCase):
    """Cartesian-product verification of iOS GitHub Release evidence, recovered uploads, publication, and Bot admission."""

    def test_github_release_evidence_cartesian_matrix(self):
        for r_type, sig, d_path, pub in itertools.product(
            ('alpha', 'beta', 'stable'),
            ('cloud', 'manual'),
            ('legacy_upload', 'manual_same_run', 'manual_recovered_separate_run'),
            ('prerelease', 'stable'),
        ):
            with self.subTest(r_type=r_type, sig=sig, d_path=d_path, pub=pub):
                if r_type == 'alpha':
                    with self.assertRaisesRegex(ValueError, 'Unknown public release channel'):
                        release.validate_delivery_evidence({}, r_type)
                    continue

                ev = ios_release_evidence(r_type, sig, d_path)
                # Manual delivery schema requires manual signing mode!
                if sig == 'cloud' and d_path != 'legacy_upload':
                    with self.assertRaisesRegex(ValueError, 'Manual delivery must identify the sealed IPA hash'):
                        release.validate_delivery_evidence(ev, r_type)
                    continue

                candidate = release.validate_delivery_evidence(ev, r_type)
                self.assertEqual((candidate['channel'], candidate['packageRunId']), (r_type, 4100))
                if r_type == 'beta' and pub == 'stable':
                    with self.assertRaisesRegex(ValueError, 'Beta package cannot become the stable release'):
                        release.build_release_plan(candidate, pub)
                else:
                    built = release.build_release_plan(candidate, pub)
                    expected_tag = f'ios/{VERSION}-beta.41' if r_type == 'beta' else f'ios/{VERSION}-release.41'
                    self.assertEqual((built['tag'], built['prerelease'], built['makeLatest']),
                                     (expected_tag, pub == 'prerelease', False))

        # Separate recovery upload run tamper checks
        recovered = ios_release_evidence('stable', 'manual', 'manual_recovered_separate_run')
        recovered['upload_run']['display_title'] = f'iOS Delivery Package and upload {VERSION}(41)'
        with self.assertRaisesRegex(ValueError, 'admitted recovery workflow'):
            release.validate_delivery_evidence(recovered, 'stable')

        # Observation freshness window (-120s .. +1800s)
        now = datetime.now(timezone.utc)
        for delta, valid in ((-115, True), (1790, True), (-130, False), (1810, False)):
            ev = ios_release_evidence('stable', 'manual', 'manual_same_run')
            ev['status']['remote']['observedAt'] = (now - timedelta(seconds=delta)).isoformat()
            if valid:
                release.validate_delivery_evidence(ev, 'stable')
            else:
                with self.assertRaisesRegex(ValueError, 'stale'):
                    release.validate_delivery_evidence(ev, 'stable')

    def test_github_release_prerelease_then_promote_stable_and_preview_only_guard(self):
        ev = ios_release_evidence('stable', 'manual', 'manual_recovered_separate_run')
        candidate = release.validate_delivery_evidence(ev, 'stable')
        prerelease = release.build_release_plan(candidate, 'prerelease')
        stable = release.build_release_plan(candidate, 'stable')
        self.assertEqual(prerelease['releaseIdentitySha256'], stable['releaseIdentitySha256'])
        self.assertNotEqual(prerelease['planSha256'], stable['planSha256'])

        state = IosPublisher(stable)
        assets = [{'name': name, 'size': 4, 'sha256': digest, 'path': f'/tmp/{name}'}
                  for name, digest in prerelease['assets'].items()]

        class BoundGitHub:
            def __init__(self, repository):
                if repository != release.REPOSITORY:
                    raise AssertionError(repository)

            def request(self, path, payload=None, missing=False):
                return state.github(path, payload, missing)

        def upload(release_id, asset):
            self.assertEqual(release_id, 600)
            self.assertTrue(state.release['draft'])
            state.release['assets'].append({
                'name': asset['name'], 'state': 'uploaded', 'digest': 'sha256:' + asset['sha256'],
            })

        with (mock.patch.object(release, '_api', side_effect=state.api),
              mock.patch.object(release, 'GitHub', BoundGitHub),
              mock.patch.object(release, '_assert_current_release_source', return_value=None),
              mock.patch.object(release, '_upload_asset_once', side_effect=upload)):
            # Cannot promote stable before prerelease exists
            with mock.patch.dict('os.environ', {
                'EXPECTED_PLAN_SHA256': stable['planSha256'],
                'GITHUB_RUN_ID': '555',
                'AEGIS_IOS_GITHUB_RELEASE_ADMIN_IDS': '287940781',
            }):
                with self.assertRaisesRegex(ValueError, 'prerelease'):
                    release.publish_release(stable, assets)

            # Publish prerelease idempotently
            with mock.patch.dict('os.environ', {'EXPECTED_PLAN_SHA256': prerelease['planSha256'], 'GITHUB_RUN_ID': '555'}):
                release.publish_release(prerelease, assets)
                release.publish_release(prerelease, assets)
            self.assertFalse(state.release['draft'])
            self.assertTrue(state.release['prerelease'])

            # Preview and promote to stable with exact planSha256 approval
            with mock.patch.dict('os.environ', {
                'EXPECTED_PLAN_SHA256': stable['planSha256'],
                'GITHUB_RUN_ID': '555',
                'AEGIS_IOS_GITHUB_RELEASE_ADMIN_IDS': '287940781',
            }):
                obs = release.preview_release(stable)
                self.assertTrue(obs['existingRelease'])
                self.assertTrue(obs['productionEnvironmentVerified'])
                release.publish_release(stable, assets)
            self.assertFalse(state.release['prerelease'])

            # Preview-only 1.1.0(8) package is always blocked from publication
            preview_only = {**prerelease, 'version': '1.1.0', 'build': '8'}
            with mock.patch.dict('os.environ', {'EXPECTED_PLAN_SHA256': preview_only['planSha256']}):
                with self.assertRaisesRegex(ValueError, 'preview-only'):
                    release.publish_release(preview_only, assets)

    def test_extract_package_same_run_vs_recovered_separate_upload(self):
        for delivery_path in ('manual_same_run', 'manual_recovered_separate_run'):
            with self.subTest(delivery_path=delivery_path), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                ev = ios_release_evidence('stable', 'manual', delivery_path)
                ipa_bytes = b'ipa-public'
                dsym_bytes = b'dsym-public'
                ev['manifest']['assets'][0] = {
                    'name': f'Aegis-release-{VERSION}-41-ios.ipa',
                    'size': len(ipa_bytes),
                    'sha256': hashlib.sha256(ipa_bytes).hexdigest(),
                }
                ev['manifest']['assets'][1] = {
                    'name': f'Aegis-release-{VERSION}-41-ios.app.dSYM.zip',
                    'size': len(dsym_bytes),
                    'sha256': hashlib.sha256(dsym_bytes).hexdigest(),
                }
                raw_manifest = (json.dumps(ev['manifest'], sort_keys=True, indent=2) + '\n').encode()
                manifest_sha = hashlib.sha256(raw_manifest).hexdigest()
                ev['package_record']['origin']['manifestSha256'] = manifest_sha
                ev['upload_start']['manifestSha256'] = manifest_sha
                ev['upload_start']['parameters']['ipaSha256'] = ev['manifest']['assets'][0]['sha256']

                archive_zip = root / 'package.zip'
                with zipfile.ZipFile(archive_zip, 'w') as zipped:
                    zipped.writestr(ev['manifest']['assets'][0]['name'], ipa_bytes)
                    zipped.writestr(ev['manifest']['assets'][1]['name'], dsym_bytes)
                    zipped.writestr('ios-manifest.json', raw_manifest)
                    zipped.writestr('ios-manifest.json.sha256', f'{manifest_sha}  ios-manifest.json\n')
                    zipped.writestr('package-origin.json', json.dumps(ev['package_record']['origin']))

                api = MatrixWorkflowApi()
                store = Records(api, release.REPOSITORY_ID, release.APPLICATION)
                key = allocation(release.APPLICATION, VERSION, '41')
                store.create('package', key, ev['package_record'])
                store.create('upload-start', key, ev['upload_start'])

                runs = {4100: ev['package_run']}
                if 'upload_run' in ev:
                    runs[4105] = ev['upload_run']

                class BoundGitHub:
                    def __init__(self, repository):
                        if repository != release.REPOSITORY:
                            raise AssertionError(repository)

                    def request(self, path, payload=None, missing=False):
                        return api.request(path, payload, missing)

                with (mock.patch.object(release, '_current_repository',
                                        return_value=(ev['repository'], SHA, TREE)),
                      mock.patch.object(release, 'GitHub', BoundGitHub),
                      mock.patch.object(release, '_get_artifact', return_value=ev['package_artifact']),
                      mock.patch.object(release, '_get_run', side_effect=lambda rid: deepcopy(runs[rid])),
                      mock.patch.object(release, '_get_jobs', side_effect=lambda rid: deepcopy(runs[rid]['jobs'])),
                      mock.patch.object(release.transport, 'reject_private_resources') as reject_private):
                    dest = root / 'extracted'
                    release.extract_package(VERSION, '41', 'stable', archive_zip, dest)
                    self.assertTrue((dest / 'ios-manifest.json').is_file())
                    reject_private.assert_called_once()

    def test_bot_controller_admission_cartesian_matrix(self):
        bot_script = Path(__file__).resolve().parents[1] / 'ci' / 'ios-delivery-bot.mjs'
        harness = f"""
import {{driveDelivery}} from {json.dumps(bot_script.as_uri())};
const cases = JSON.parse(process.env.MATRIX_CASES);
const sha = {'"a"'.replace('"', "'")}.repeat(40);
const baseEnv = {{
  GITHUB_REPOSITORY: 'gcsagroup/aegis-browser',
  GITHUB_SHA: sha,
  GITHUB_RUN_ID: '7001',
  GITHUB_ACTOR_ID: '287940781',
  GITHUB_ACTOR: 'quinn521',
  AEGIS_IOS_DELIVERY_BOT: JSON.stringify({{appId: 5802318, slug: 'gcsa-delivery-bot', actorId: 357894670}}),
  AEGIS_IOS_RELEASE_ENABLED: 'true',
  AEGIS_IOS_GITHUB_RELEASE_ENABLED: 'true',
}};
const api = async (path, options = {{}}) => {{
  if (path === '/repos/gcsagroup/aegis-browser') return {{id: 1348409663, full_name: 'gcsagroup/aegis-browser', default_branch: 'main'}};
  if (path.endsWith('/git/ref/heads/main')) return {{object: {{sha}}}};
  if (options.method === 'POST' && path.endsWith('/dispatches')) return {{workflow_run_id: 8001}};
  if (path.endsWith('/actions/runs/8001')) {{
    const wf = globalThis.lastWorkflow || 'ios-delivery';
    return {{
      id: 8001, run_attempt: 1, head_sha: sha, head_branch: 'main', status: 'completed', conclusion: 'success',
      path: '.github/workflows/' + wf + '.yml', event: 'workflow_dispatch',
      repository: {{id: 1348409663, full_name: 'gcsagroup/aegis-browser'}},
      head_repository: {{id: 1348409663, full_name: 'gcsagroup/aegis-browser'}},
      actor: {{type: 'Bot', id: 357894670, login: 'gcsa-delivery-bot[bot]'}},
      triggering_actor: {{type: 'Bot', id: 357894670, login: 'gcsa-delivery-bot[bot]'}},
    }};
  }}
  if (path.includes('/jobs?')) {{
    const job = (id, name) => ({{id, name, run_id: 8001, run_attempt: 1, head_sha: sha, status: 'completed', conclusion: 'success'}});
    return {{total_count: 4, jobs: [job(1, 'ios-package'), job(2, 'seal-package'), job(3, 'upload-new'), job(4, 'status-query')]}};
  }}
  throw new Error('Unexpected path: ' + path);
}};
const wrappedApi = async (path, options = {{}}) => {{
  if (options.method === 'POST' && path.includes('/actions/workflows/')) {{
    globalThis.lastWorkflow = path.split('/workflows/')[1].split('.yml')[0];
  }}
  return api(path, options);
}};
const results = [];
for (const item of cases) {{
  try {{
    const out = await driveDelivery({{environment: {{...baseEnv, BOT_INPUTS: JSON.stringify(item)}}, api: wrappedApi, quality: async () => true, sleep: async () => {{}}}});
    results.push({{ok: true, runs: out.runs.map(r => r.operation)}});
  }} catch (err) {{
    results.push({{ok: false, error: err.message}});
  }}
}}
console.log(JSON.stringify(results));
"""
        cases = []
        expected = []
        for op, prod, sig, arch in itertools.product(
            ('Status', 'Package', 'Package and upload', 'Draft', 'Preview GitHub release', 'Publish prerelease', '恢复交付'),
            ('Alpha', 'Beta', 'Release'),
            ('cloud', 'manual'),
            ('development', 'ad-hoc'),
        ):
            cases.append({
                'operation': op, 'version': VERSION, 'build': '41',
                'product': prod, 'signing_mode': sig, 'archive_signing': arch,
            })
            op_ok = op != '恢复交付'
            arch_ok = (sig == 'cloud') or (arch == 'development')
            rel_ok = (op not in {'Preview GitHub release', 'Publish prerelease'}) or (prod == 'Release')
            expected.append(op_ok and arch_ok and rel_ok)

        # Also verify 1.1.0(8) preview-only Bot guard
        cases.append({'operation': 'Preview GitHub release', 'version': '1.1.0', 'build': '8', 'product': 'Release'})
        expected.append(True)
        cases.append({'operation': 'Publish prerelease', 'version': '1.1.0', 'build': '8', 'product': 'Release'})
        expected.append(False)

        completed = subprocess.run(  # nosec B603 B607
            ['node', '--input-type=module', '-e', harness],
            env={**os.environ, 'MATRIX_CASES': json.dumps(cases)},
            check=True,
            capture_output=True,
            text=True,
        )
        outcomes = json.loads(completed.stdout)
        self.assertEqual(len(outcomes), len(expected))
        for item, outcome, exp in zip(cases, outcomes, expected):
            with self.subTest(item=item):
                self.assertEqual(outcome['ok'], exp, msg=f'{item} -> {outcome}')
                if exp and item['operation'] == 'Package and upload':
                    self.assertEqual(outcome['runs'], ['Package and upload', 'Wait'])
                elif exp and item['operation'] == 'Preview GitHub release':
                    self.assertEqual(outcome['runs'], ['Release Wait', 'Preview'])


if __name__ == '__main__':
    unittest.main()
