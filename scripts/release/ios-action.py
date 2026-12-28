#!/usr/bin/env python3
"""GitHub Actions adapter. All inputs enter through environment, never shell interpolation."""
import hashlib
import importlib.util
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

import ios_manual_delivery as recovery
import private_alpha_inputs as alpha

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('artifact_transport', Path(__file__).with_name('artifact-transport.py'))
transport = importlib.util.module_from_spec(spec)
spec.loader.exec_module(transport)
receipt_spec = importlib.util.spec_from_file_location('ios_delivery_receipt', Path(__file__).with_name('ios-delivery-receipt.py'))
receipt_codec = importlib.util.module_from_spec(receipt_spec)
receipt_spec.loader.exec_module(receipt_codec)
durable_spec = importlib.util.spec_from_file_location('ios_durable', Path(__file__).with_name('ios-durable.py'))
durable = importlib.util.module_from_spec(durable_spec)
durable_spec.loader.exec_module(durable)


def run(*args, capture=False, environment=None):
    result = subprocess.run(list(map(str, args)), cwd=ROOT, text=True, capture_output=capture, env=environment)
    if result.returncode:
        raise ValueError('Delivery command failed; no success is inferred')
    return result.stdout.strip() if capture else None


def api(path):
    return json.loads(run('gh', 'api', '-H', 'Accept: application/vnd.github+json', 'repos/'+os.environ['GITHUB_REPOSITORY']+'/'+path, capture=True))


def identity():
    args = ['--profile', os.environ['RELEASE_PROFILE'], '--version', os.environ['RELEASE_VERSION'], '--build', os.environ['RELEASE_BUILD'], '--run-id', os.environ['RELEASE_RUN_ID']]
    return args


def output(name, value):
    if '\n' in str(value):
        raise ValueError('Invalid multiline output')
    with open(os.environ['GITHUB_OUTPUT'], 'a') as f:
        f.write(f'{name}={value}\n')


def source():
    return run('git', 'rev-parse', 'HEAD', capture=True), run('git', 'rev-parse', 'HEAD^{tree}', capture=True)


def directory():
    name = os.environ['RELEASE_RUN_ID']
    if not name or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-' for c in name) or '..' in name:
        raise ValueError('Unsafe package run ID')
    return ROOT/'.artifacts/release/ios'/name


def export(package_root=None):
    package_root = directory() if package_root is None else package_root
    sha, tree = source()
    digest = transport.digest(package_root/'ios-manifest.json')
    output_dir = ROOT/'.artifacts/ios-delivery'
    output_dir.mkdir(parents=True, exist_ok=True)
    target = output_dir/'package.zip'
    run('python3', Path(__file__).with_name('artifact-transport.py'), 'export', '--directory', package_root, '--zip', target,
        '--sha', sha, '--tree', tree, '--manifest-sha256', digest)
    output('manifest_sha256', digest)
    output('run_id', os.environ['RELEASE_RUN_ID'])


def package():
    private_beta = os.environ.get('AEGIS_IOS_BETA_TEST_NODE_ENABLED') == 'true'
    if private_beta and not manual_delivery():
        require_private_beta_upload()
    if os.environ.get('RELEASE_PACKAGE_ENTRYPOINT', 'actions') not in {'actions', 'fastlane'}:
        raise ValueError('Unsupported package entrypoint')
    args = identity()+['--destination', os.environ.get('RELEASE_DESTINATION', 'artifacts'),
                       '--signing-mode', os.environ.get('RELEASE_SIGNING_MODE', 'cloud')]
    if os.environ.get('RELEASE_DESTINATION') == 'github-draft':
        args += ['--tag', os.environ['RELEASE_TAG'], '--repository', os.environ['GITHUB_REPOSITORY']]
    command = [ROOT/'release', 'ios', 'package', *args]
    if os.environ.get('RELEASE_PACKAGE_ENTRYPOINT', 'actions') == 'fastlane':
        names = {'--profile': 'profile', '--version': 'version', '--build': 'build', '--run-id': 'run_id',
                 '--destination': 'destination', '--signing-mode': 'signing_mode', '--tag': 'tag', '--repository': 'repository'}
        pairs = [names[args[i]] + ':' + args[i+1] for i in range(0, len(args), 2)]
        command = ['bundle', 'exec', 'fastlane', 'ios', 'package', *pairs]
    if manual_delivery():
        delivery = recoverable_delivery()
        root, sealed = package_manual_delivery(delivery, lambda env: run(*command, environment=env))
        if delivery.kind == 'standard':
            export(root)
            receipt(root)
        output('manifest_sha256', sealed['manifestSha256'])
        output('private_beta', str(delivery.kind == 'external-beta').lower())
        return
    run(*command)
    sha, tree = source()
    origin = dict(repository=os.environ['GITHUB_REPOSITORY'], runId=int(os.environ['GITHUB_RUN_ID']),
                  attempt=int(os.environ['GITHUB_RUN_ATTEMPT']), sourceSha=sha, sourceTree=tree,
                  runIdLocal=os.environ['RELEASE_RUN_ID'], manifestSha256=transport.digest(directory()/'ios-manifest.json'))
    with (directory()/'package-origin.json').open('x') as f:
        json.dump(origin, f, indent=2)
    if private_beta:
        private_beta_manifest(origin['manifestSha256'])
        output('manifest_sha256', origin['manifestSha256'])
    else:
        export()
    output('private_beta', str(private_beta).lower())


def require_private_beta_upload():
    if (os.environ.get('GITHUB_REPOSITORY') != durable.REPOSITORY
            or os.environ.get('RELEASE_OPERATION') != 'package-upload'
            or os.environ.get('RELEASE_DESTINATION') != 'testflight'
            or os.environ.get('RELEASE_PROFILE') != 'beta'
            or os.environ.get('RELEASE_SIGNING_MODE') != 'manual'
            or os.environ.get('GITHUB_RUN_ATTEMPT') != '1'
            or os.environ.get('RELEASE_RUN_ID') != f"ios-gh-{os.environ.get('GITHUB_RUN_ID')}-1"):
        raise ValueError('Private Beta requires a first-attempt manual Package and upload to TestFlight')


def protected_beta_audience_matches(details):
    if os.environ.get('AEGIS_IOS_EXTERNAL_BETA') == 'true':
        return details.get('externalBetaNodes') is True and details.get('testFlightInternalTestingOnly') is False
    state = details.get('privateBetaQuotaState')
    quota_matches = ((details.get('privateBetaQuota') is True and state in (None, 'verified'))
                    or (details.get('privateBetaQuota') is False and state == 'unavailable'
                        and details.get('privateBetaTestCatalogue') is True))
    return not details.get('externalBetaNodes') and quota_matches and details.get('testFlightInternalTestingOnly') is True


def private_beta_manifest(digest, root=None):
    root = directory() if root is None else root
    sha, tree = source()
    path = root/'ios-manifest.json'
    manifest = json.loads(path.read_text())
    if (re.fullmatch(r'[0-9a-f]{64}', digest) is None or transport.digest(path) != digest
            or manifest.get('source') != dict(sha=sha, tree=tree, dirty=False)
            or manifest.get('repository') != durable.REPOSITORY or manifest.get('platform') != 'ios'
            or any(manifest.get(k) != os.environ['RELEASE_'+k.upper()] for k in ('profile', 'version', 'build'))
            or manifest['details'].get('privateBetaTestNode') is not True
            or not protected_beta_audience_matches(manifest['details'])):
        raise ValueError('Private Beta manifest identity differs')
    return manifest


def manual_delivery():
    return os.environ.get('RELEASE_RECOVERABLE') == 'true'


def recoverable_delivery(store=None):
    if (not manual_delivery() or os.environ.get('GITHUB_REPOSITORY') != durable.REPOSITORY
            or os.environ.get('RELEASE_DESTINATION') != 'testflight' or os.environ.get('RELEASE_SIGNING_MODE') != 'manual'
            or os.environ.get('GITHUB_REF') != 'refs/heads/main'
            or os.environ.get('GITHUB_EVENT_NAME') != 'workflow_dispatch'
            or os.environ.get('RUNNER_ENVIRONMENT') != 'self-hosted' or os.environ.get('RUNNER_OS') != 'macOS'
            or os.environ.get('GITHUB_RUN_ATTEMPT') != '1' or not os.environ.get('RUNNER_NAME')
            or os.environ.get('RUNNER_NAME') != os.environ.get('RELEASE_SIGNING_RUNNER_NAME')
            or os.environ.get('RELEASE_RUN_ID') != f"ios-gh-{os.environ.get('GITHUB_RUN_ID')}-1"):
        raise ValueError('Manual delivery recovery requires the protected main workflow on the signing Mac')
    operation = os.environ['RELEASE_OPERATION']
    original = os.environ.get('RELEASE_ORIGINAL_RUN_ID') or None
    kind = os.environ['RELEASE_RECOVERY_KIND']
    if operation not in {'package-upload', 'recover-delivery'} or (operation == 'recover-delivery') != bool(original):
        raise ValueError('Recovery requires the original allocation run')
    if kind in recovery.ALPHA_KINDS:
        alpha.require_route(os.environ)
    sha, tree = source()
    return recovery.Delivery(store if store is not None else durable.records(), os.environ['RELEASE_VERSION'],
                             os.environ['RELEASE_BUILD'], dict(sha=sha, tree=tree), os.environ['GITHUB_RUN_ID'],
                             os.environ['RUNNER_NAME'], Path.home() / '.local/share/aegis-ios-manual-delivery',
                             original, profile=os.environ['RELEASE_PROFILE'], kind=kind)

def beta_apple():
    return recovery.unpack_apple(os.environ['RELEASE_RECOVERY_APPLE'], os.environ['RELEASE_VERSION'], os.environ['RELEASE_BUILD'])


def beta_verifier(*arguments, **options):
    env = {key: os.environ[key] for key in ('SSH_AUTH_SOCK', 'AEGIS_IOS_BETA_APPROVED_CATALOGUES')
           if key in os.environ}
    return run(sys.executable, Path(__file__).with_name('private-beta-inputs.py'), *arguments,
               environment=env, **options)


def current_signing_identity():
    return recovery.signing_identity_digest(os.environ.get('AEGIS_APPLE_TEAM_ID'), os.environ.get('AEGIS_IOS_CERT_SHA1'),
                                            json.loads(os.environ.get('AEGIS_IOS_PROFILES') or 'null'))


def check_manual_archive():
    delivery = recoverable_delivery()
    original, owner = delivery.owners()
    delivery.assert_current(owner, recovering=bool(delivery.original_run), producer=True)
    if (Path(os.environ['AEGIS_IOS_MANUAL_ARCHIVE_DIR']) != recovery.private(delivery.pending(owner)) / 'export'
            or os.environ['AEGIS_IOS_MANUAL_INPUT_SHA256'] != (owner['input_sha256'] or '')
            or current_signing_identity() != owner['signing_sha256']
            or recovery.archive_settings_digest(delivery.profile, os.environ) != owner['archive_settings_sha256']
            or delivery.sealed(owner) is not None):
        raise ValueError('Archive path or input differs from the approved run allocation')

    if original != owner and (delivery.sealed(original) is not None or recovery.exists(delivery.attempt(original))
                              or delivery.has_export_evidence(original)):
        raise ValueError('An original export appeared after recovery took ownership')


def package_manual_delivery(delivery, compile_package, *, alpha_inputs=None):
    firebase = alpha.load('ios_delivery_firebase', ROOT / 'apps/ios/scripts/firebase_config.py')
    firebase.configured_registration(ROOT / 'apps/ios/Firebase', delivery.profile)
    if delivery.kind in recovery.ALPHA_KINDS:
        inputs, _ = alpha.checked_inputs(alpha_inputs)
        digest = alpha.input_digest(inputs)
    elif delivery.kind == 'external-beta':
        digest = beta_verifier('digest-external', capture=True)
    else:
        digest = None
    run('node', ROOT/'scripts/ci/ios-release-preflight.mjs', '--sha', delivery.source['sha'])
    owner = delivery.reserve(digest, durable.jobs, lambda ignored: check_new_upload_runs(ignored, delivery=delivery),
                             beta_apple() if delivery.original_run else None,
                             signing_sha256=current_signing_identity(),
                             archive_settings_sha256=recovery.archive_settings_digest(delivery.profile, os.environ))
    pending = delivery.pending(owner)
    temp = pending / 'tmp'
    temp.mkdir(mode=0o700)
    recovery.private(temp)
    if delivery.kind in recovery.ALPHA_KINDS:
        stage_alpha_inputs(inputs, pending / 'inputs')
    compile_package(dict(os.environ, TMPDIR=str(temp), AEGIS_IOS_MANUAL_ARCHIVE_DIR=str(pending / 'export'),
                         AEGIS_IOS_MANUAL_INPUT_SHA256=digest or ''))
    sealed = seal_manual_delivery(delivery, owner)
    return delivery.attempt(owner) / 'package', sealed


def stage_alpha_inputs(inputs, path):
    path.mkdir(mode=0o700)
    alpha.require_private_dir(path)
    nodes = alpha.alpha_nodes()
    for name, content in inputs.items():
        nodes.write_private(path / name, content)
        with (path / name).open('rb') as handle:
            os.fsync(handle.fileno())
    sync_directory(path)


@contextmanager
def runner_job_scratch(prefix):
    runner_temp = recovery.private(Path(os.environ['RUNNER_TEMP']).resolve(), confined=True)
    if runner_temp.stat().st_mode & 0o022:
        raise ValueError('iOS delivery requires runner-owned temporary storage')
    # The runner cleans this location at job boundaries after forced termination.
    with tempfile.TemporaryDirectory(prefix=prefix, dir=runner_temp) as scratch:
        yield recovery.private(Path(scratch))


def manual_package_receipt(delivery, owner, package, *, verify_binary=False):
    recovery.private(package)
    for item in package.iterdir():
        recovery.private(item, file=True)
    digest = transport.digest(package / 'ios-manifest.json')
    manifest = transport.verify_package(package, owner['source']['sha'], owner['source']['tree'], digest)
    details = manifest['details']
    private_alpha = delivery.kind in recovery.ALPHA_KINDS
    alpha_presets = delivery.kind == 'private-alpha-presets'
    external_beta = delivery.kind == 'external-beta'
    if (manifest.get('applicationId') != 'com.gcsa.aegis' or manifest.get('format') != 'ipa'
            or manifest.get('profile') != delivery.profile or manifest.get('version') != delivery.version
            or manifest.get('build') != delivery.build or details.get('signingMode') != 'manual'
            or details.get('signing') != 'app-store-export'
            or details.get('testFlightInternalTestingOnly') is not (delivery.profile == 'alpha')
            or bool(details.get('privateAlphaNodes')) != private_alpha
            or details.get('privateAlphaPresets', False) is not alpha_presets
            or bool(details.get('privateBetaTestNode')) != external_beta
            or bool(details.get('externalBetaNodes')) != external_beta
            or details.get('recoveryInputSha256') != owner['input_sha256']):
        raise ValueError('Package differs from the signed delivery allocation')
    if recovery.signing_identity_digest(details.get('appleTeamId'), details.get('certificateSha1'),
                                        details.get('provisioningProfiles')) != owner['signing_sha256']:
        raise ValueError('Package signing identity differs from the original allocation')
    stem = f"Aegis-{delivery.profile}-{delivery.version}-{delivery.build}-ios"
    assets = {item['name']: item for item in manifest['assets']}
    ipa, symbols = stem + '.ipa', stem + '.app.dSYM.zip'
    if set(assets) != {ipa, symbols}:
        raise ValueError('Original IPA or dSYM is missing or misnamed')
    producer = dict(repository=durable.REPOSITORY, runId=int(owner['run_id']), attempt=1,
                    sourceSha=owner['source']['sha'], sourceTree=owner['source']['tree'],
                    runIdLocal=f"ios-gh-{owner['run_id']}-1", manifestSha256=digest)
    if json.loads((package / 'package-origin.json').read_text()) != producer:
        raise ValueError('Package origin differs from its producer')
    if verify_binary:
        scripts = Path(__file__).parent
        identity_args = (package / ipa, delivery.version, delivery.build)
        firebase = alpha.load('ios_delivery_firebase', ROOT / 'apps/ios/scripts/firebase_config.py')
        info, registration = firebase.ipa_registration(package / ipa, delivery.profile)
        url = info.get('AegisGeoSitePolicyURL', '')
        key = info.get('AegisGeoSitePolicyPublicKey', '')
        if url == '$(AEGIS_GEOSITE_POLICY_URL)':
            url = ''
        if key == '$(AEGIS_GEOSITE_POLICY_PUBLIC_KEY)':
            key = ''
        if recovery.bundle_settings_digest(url, key, registration, info.get('AegisLinkPortal')) != owner['archive_settings_sha256']:
            raise ValueError('IPA archive settings differ from the original allocation')
        audience_args = []
        if private_alpha:
            inputs, _ = alpha.checked_inputs(package.parent / 'inputs')
            if alpha.input_digest(inputs) != owner['input_sha256']:
                raise ValueError('Private Alpha inputs differ from the allocation')
            audience_args = ['--private-alpha-directory', package.parent / 'inputs']
        if external_beta:
            audience_args = ['--external-beta']
        with runner_job_scratch('aegis-ios-verify-') as scratch:
            environment = dict(os.environ, TMPDIR=str(scratch))
            run(sys.executable, scripts / 'verify-signed-ios.py', *identity_args, delivery.profile, *audience_args,
                '--team', details['appleTeamId'], '--certificate-sha1', details['certificateSha1'],
                '--profiles-json', json.dumps(details['provisioningProfiles']), '--source-root', ROOT, environment=environment)
            run(sys.executable, scripts / 'verify-ios-dsyms.py', *identity_args, '--delivered-symbols', package / symbols,
                environment=environment)
        if external_beta:
            beta_verifier('verify-external', '--ipa', package / ipa, '--expected-sha256', owner['input_sha256'])
    return dict(archive=owner, manifestSha256=digest, ipa=assets[ipa], dsym=assets[symbols],
                privateDirectory=str(delivery.attempt(owner).relative_to(delivery.root)))


def seal_manual_delivery(delivery, owner):
    delivery.assert_current(owner, recovering=bool(delivery.original_run))
    final = delivery.attempt(owner)
    pending = delivery.pending(owner)
    if not recovery.exists(final):
        export_dir = recovery.private(pending / 'export')
        names = [p.name for p in export_dir.iterdir()
                 if p.name.endswith(('.ipa', '.dSYM.zip')) or p.name in {'ios-manifest.json', 'ios-manifest.json.sha256'}]
        digest = transport.digest(recovery.private(export_dir / 'ios-manifest.json', file=True, confined=True))
        origin = dict(repository=durable.REPOSITORY, runId=int(owner['run_id']), attempt=1,
                      sourceSha=owner['source']['sha'], sourceTree=owner['source']['tree'],
                      runIdLocal=f"ios-gh-{owner['run_id']}-1", manifestSha256=digest)
        with tempfile.TemporaryDirectory(prefix='.seal-', dir=pending) as temp:
            stage = recovery.private(Path(temp)) / 'sealed'
            package = stage / 'package'
            package.mkdir(mode=0o700, parents=True)
            stage.chmod(0o700)
            recovery.private(stage)
            recovery.private(package)
            if delivery.kind in recovery.ALPHA_KINDS:
                inputs, _ = alpha.checked_inputs(pending / 'inputs')
                stage_alpha_inputs(inputs, stage / 'inputs')
            for name in names:
                shutil.copyfile(recovery.private(export_dir / name, file=True, confined=True), package / name)
            (package / 'package-origin.json').write_text(json.dumps(origin))
            for item in package.iterdir():
                item.chmod(0o600)
                with item.open('rb') as handle:
                    os.fsync(handle.fileno())
            receipt = manual_package_receipt(delivery, owner, package, verify_binary=True)
            delivery.assert_current(owner, recovering=bool(delivery.original_run))
            sync_directory(package)
            sync_directory(stage)
            stage.rename(final)
            sync_directory(final.parent)
    else:
        receipt = manual_package_receipt(delivery, owner, recovery.private(final) / 'package', verify_binary=True)
    delivery.assert_current(owner, recovering=bool(delivery.original_run))
    recorded = delivery.sealed(owner)
    if recorded is None:
        delivery.store.create('manual-sealed', delivery.seal_key(owner), receipt,
                              before_ref=lambda: delivery.assert_current(owner, recovering=bool(delivery.original_run)))
    elif recorded != receipt:
        raise ValueError('Sealed package does not match its permanent receipt')
    finish_sealed_archive_cleanup(delivery, owner)
    return receipt


def finish_sealed_archive_cleanup(delivery, owner):
    delivery.assert_current(owner, recovering=bool(delivery.original_run))
    pending = delivery.pending(owner)
    original, _ = delivery.owners()
    if original != owner:
        cleanup_replaced_archive_scratch(delivery, original, owner)
    if recovery.exists(pending):
        check_retained_alpha_inputs(delivery, owner)
        shutil.rmtree(recovery.private(pending))


def check_retained_alpha_inputs(delivery, owner):
    if delivery.kind not in recovery.ALPHA_KINDS:
        return
    inputs, _ = alpha.checked_inputs(delivery.attempt(owner) / 'inputs')
    if alpha.input_digest(inputs) != owner['input_sha256']:
        raise ValueError('Retained private Alpha inputs differ from the allocation; preserve original scratch')


def cleanup_replaced_archive_scratch(delivery, original, owner):
    pending = delivery.pending(original)
    optional_errors = (OSError, ValueError, subprocess.SubprocessError)
    inconclusive = False
    try:
        has_scratch = recovery.exists(pending)
    except optional_errors:
        has_scratch = False
        inconclusive = True
    if has_scratch:
        check_retained_alpha_inputs(delivery, owner)

    probes = (lambda: delivery.sealed(original) is not None,
              lambda: recovery.exists(delivery.attempt(original)),
              lambda: delivery.has_export_evidence(original))
    for probe in probes:
        try:
            original_export = probe()
        except optional_errors:
            inconclusive = True
            continue
        if original_export:
            raise ValueError('The original export appeared before scratch cleanup; preserve both attempts')
    if inconclusive:
        print('::warning::The original archive scratch could not be inspected')
        return
    if not has_scratch:
        return
    try:
        work = pending / 'export' / 'work'
        if recovery.exists(work):
            shutil.rmtree(recovery.private(work, confined=True))
        temp = pending / 'tmp'
        if recovery.exists(temp):
            for path in recovery.private(temp).iterdir():
                if path.name.startswith('aegis-core-'):
                    shutil.rmtree(recovery.private(path))
    except optional_errors:
        print('::warning::The original archive scratch could not be reclaimed')


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def require_manual_package_locator(delivery, owner, receipt):
    locator = delivery.store.read('package', delivery.key)
    if delivery.kind != 'standard':
        if locator is not None:
            raise ValueError('Public package locator contradicts the private signed package')
        return
    run_id = int(owner['run_id'])
    name = f'ios-package-{run_id}-1'
    origin = dict(repository=durable.REPOSITORY, runId=run_id, attempt=1, runIdLocal=f'ios-gh-{run_id}-1',
                  sourceSha=owner['source']['sha'], sourceTree=owner['source']['tree'],
                  manifestSha256=receipt['manifestSha256'])
    expected = dict(origin=origin, artifact_name=name, version=delivery.version, build=delivery.build,
                    profile=delivery.profile)
    if (not isinstance(locator, dict) or any(locator.get(key) != value for key, value in expected.items())
            or type(locator.get('artifact_id')) is not int or locator['artifact_id'] <= 0
            or not isinstance(locator.get('artifact_digest'), str)
            or re.fullmatch(r'sha256:[0-9a-f]{64}', locator['artifact_digest']) is None):
        raise ValueError('Standard delivery requires the permanent original public package locator')
    jobs = delivery.job_inventory(run_id, durable.jobs, terminal=False)
    for required in ('ios-package', 'seal-package'):
        matches = [job for job in jobs if recovery.job_name(job) == required]
        if (len(matches) != 1 or matches[0]['status'] != 'completed' or matches[0]['conclusion'] != 'success'
                or (required == 'ios-package' and matches[0]['id'] != locator.get('package_job_id'))):
            raise ValueError('Standard delivery requires successful original package and seal jobs')
    artifacts = delivery.store.api.request(f'actions/runs/{run_id}/artifacts?per_page=100')
    matches = [row for row in artifacts['artifacts'] if row.get('name') == name]
    expires_at = matches[0].get('expires_at') if len(matches) == 1 else None
    try:
        expiry = datetime.fromisoformat(expires_at.replace('Z', '+00:00')) if isinstance(expires_at, str) else None
    except ValueError:
        expiry = None
    if (artifacts['total_count'] != len(artifacts['artifacts']) or len(matches) != 1
            or matches[0].get('id') != locator['artifact_id'] or matches[0].get('expired') is not False
            or matches[0].get('digest') != locator['artifact_digest']
            or expiry is None or expiry.tzinfo is None or expiry <= datetime.now(timezone.utc)):
        raise ValueError('Original public package artifact is missing, expired, or differs from its immutable locator')


def manual_handoff(delivery):
    original, owner = delivery.owners()
    delivery.assert_current(owner, recovering=bool(delivery.original_run))
    delivery.producer_jobs(owner, original, durable.jobs, terminal=(owner['run_id'] != delivery.run_id))
    root = recovery.private(delivery.attempt(owner))
    receipt = manual_package_receipt(delivery, owner, root / 'package')
    if receipt != delivery.sealed(owner) or receipt['manifestSha256'] != os.environ['RELEASE_MANIFEST_SHA256']:
        raise ValueError('Original signed handoff differs from its permanent seal or requested manifest')
    require_manual_package_locator(delivery, owner, receipt)
    return root, receipt


def manual_upload_parameters(delivery=None, *, unstarted=True):
    delivery = recoverable_delivery() if delivery is None else delivery
    _, owner = delivery.owners()
    sealed = delivery.sealed(owner)
    if sealed is None or sealed['archive'] != owner or sealed['manifestSha256'] != os.environ['RELEASE_MANIFEST_SHA256']:
        raise ValueError('Manual upload requires the original sealed manifest')
    if unstarted:
        delivery.assert_current(owner, recovering=bool(delivery.original_run))
        restored = manual_package_receipt(delivery, owner, directory())
        if restored != sealed:
            raise ValueError('Restored package differs from the sealed original')
    return dict(manualDeliverySchema=recovery.SCHEMA, producerRun=owner['run_id'], producerAttempt=owner['attempt'],
                uploadRun=delivery.run_id, uploadAttempt='1', ipaSha256=sealed['ipa']['sha256'],
                inputSha256=owner['input_sha256'])


def check_manual_upload_runs():
    delivery = recoverable_delivery()
    original, owner = delivery.owners()
    for prior in (original, owner) if original != owner else (owner,):
        if prior['run_id'] != delivery.run_id:
            delivery.producer_jobs(prior, original, durable.jobs, terminal=True)
    check_new_upload_runs(tuple(record['run_id'] for record in (original, owner)), delivery=delivery)


def manual_delivery_reconciliation(delivery, owner):
    sealed = delivery.sealed(owner)
    intent, result = delivery.journal()
    if intent is not None:
        expected = dict(operation='apple-upload', platform='ios', applicationId='com.gcsa.aegis', format='ipa',
                        profile=delivery.profile, version=delivery.version, build=delivery.build)
        parameters = intent.get('parameters', {})
        if (sealed is None or sealed.get('archive') != owner or intent.get('manifestSha256') != sealed['manifestSha256']
                or any(intent.get(name) != value for name, value in expected.items())
                or parameters.get('manualDeliverySchema') != recovery.SCHEMA
                or parameters.get('producerRun') != owner['run_id'] or parameters.get('producerAttempt') != owner['attempt']
                or parameters.get('ipaSha256') != sealed['ipa']['sha256']
                or parameters.get('inputSha256') != owner['input_sha256']
                or parameters.get('uploadAttempt') != '1' or not re.fullmatch('[1-9][0-9]{0,19}', parameters.get('uploadRun', ''))):
            raise ValueError('Permanent upload intent differs from the current sealed package')
    if result is not None and result.get('result', {}).get('status') != 'uploaded_processing_unverified':
        raise ValueError('Permanent upload result is invalid')
    return sealed, intent, result


def read_manual_delivery_intent():
    delivery = recoverable_delivery()
    _, owner = delivery.owners()
    _, intent, _ = manual_delivery_reconciliation(delivery, owner)
    output('started', str(intent is not None).lower())


def sealed_ipa_md5(delivery, owner, sealed):
    if sealed is None:
        return None
    ipa_meta = sealed.get('ipa', {})
    expected_name = f"Aegis-{owner['profile']}-{owner['version']}-{owner['build']}-ios.ipa"
    if ipa_meta.get('name') != expected_name:
        return None
    attempt = delivery.attempt(owner)
    if not recovery.exists(attempt):
        return None
    package = recovery.private(attempt) / 'package'
    if not recovery.exists(package):
        return None
    ipa_path = recovery.private(package) / expected_name
    if not recovery.exists(ipa_path):
        return None
    private_ipa = recovery.private(ipa_path, file=True, confined=True)
    if private_ipa.stat().st_size != ipa_meta.get('size'):
        raise ValueError('Retained sealed IPA differs from its permanent seal')
    sha256 = hashlib.sha256()
    md5 = hashlib.md5()
    with private_ipa.open('rb') as handle:
        while chunk := handle.read(1024 * 1024):
            sha256.update(chunk)
            md5.update(chunk)
    if sha256.hexdigest() != ipa_meta.get('sha256'):
        raise ValueError('Retained sealed IPA differs from its permanent seal')
    return md5.hexdigest()


def recover_manual_delivery():
    delivery = recoverable_delivery()
    original, owner = delivery.owners()
    apple = beta_apple()
    route = delivery.recovery_route(original, owner, durable.jobs, recovery.apple_absent(apple))
    if route == 'reconcile':
        sealed, intent, result = manual_delivery_reconciliation(delivery, owner)
        report = recovery.reconcile(apple, sealed, intent, result, owner['audience'],
                                    ipa_md5=sealed_ipa_md5(delivery, owner, sealed))
        print(json.dumps(report))
        write_recovery_summary(report['state'], original, owner, apple)
        if report['state'] in {'apple_failed_use_new_build', 'apple_build_conflict_or_provenance_unverified'}:
            raise ValueError(report['state'])
        output('route', route)
        return
    check_manual_upload_runs()
    if route in {'repair', 'upload'}:
        receipt = delivery.sealed(owner)
        if receipt is None:
            receipt = seal_manual_delivery(delivery, owner)
        elif (recovery.exists(delivery.pending(owner))
              or (original != owner and recovery.exists(delivery.pending(original)))):
            package = recovery.private(delivery.attempt(owner)) / 'package'
            if manual_package_receipt(delivery, owner, package) != receipt:
                raise ValueError('Retained package differs from the permanent seal; preserve original scratch')
            finish_sealed_archive_cleanup(delivery, owner)
        if receipt is None or receipt.get('archive') != owner:
            raise ValueError('Sealed package owner differs')
        output('manifest_sha256', receipt['manifestSha256'])
        output('producer_run_id', owner['run_id'])
        route = 'upload'
    output('route', route)
    write_recovery_summary(route, original, owner, apple)


def write_recovery_summary(state, original, owner, apple):
    message = (f"{owner['profile'].title()} {owner['version']} ({owner['build']}), original run {original['run_id']}, "
               f"archive owner {owner['run_id']}, recovery run {os.environ['GITHUB_RUN_ID']}: {state}.")
    if apple.get('observedAt'):
        message += f" Apple last observed at {apple['observedAt']}."
    if apple.get('waitReadIncomplete') is True:
        message += f" The latest Apple inventory read did not complete within the {apple['waitTimeoutSeconds']}-second wait."
    elif apple.get('waitOutcome') == 'timed_out':
        message += f" No Apple upload became visible after {apple['waitTimeoutSeconds']} seconds."
    print(message)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            summary.write(message + '\n')


def private_beta_handoff(digest):
    require_private_beta_upload()
    if (os.environ.get('RUNNER_ENVIRONMENT') != 'self-hosted' or os.environ.get('RUNNER_OS') != 'macOS'
            or not os.environ.get('RUNNER_NAME') or re.fullmatch(r'[0-9a-f]{64}', digest) is None):
        raise ValueError('Private Beta handoff requires the admitted macOS runner')
    base = Path.home() / '.local/share/aegis-private-beta'
    if base.resolve() != base:
        raise ValueError('Aliased private Beta handoff root')
    base.mkdir(mode=0o700, parents=True, exist_ok=True)
    if base.stat().st_uid != os.getuid() or base.stat().st_mode & 0o077:
        raise ValueError('Private Beta handoff root must be owner-only')
    sha, tree = source()
    identity = dict(repository=durable.REPOSITORY, runId=os.environ['GITHUB_RUN_ID'], attempt='1',
                    runner=os.environ['RUNNER_NAME'], sourceSha=sha, sourceTree=tree,
                    manifestSha256=digest)
    return base / os.environ['RELEASE_RUN_ID'], identity


def retain_private_beta():
    digest = os.environ['RELEASE_MANIFEST_SHA256']
    manifest = private_beta_manifest(digest)
    retained, identity = private_beta_handoff(digest)
    retained.mkdir(mode=0o700)
    try:
        package = retained / 'package'
        package.mkdir(mode=0o700)
        names = [asset['name'] for asset in manifest['assets']]
        names += ['ios-manifest.json', 'ios-manifest.json.sha256', 'package-origin.json']
        for name in names:
            original = directory() / name
            if not transport.allowed_name(name) or original.is_symlink() or not original.is_file():
                raise ValueError('Invalid private Beta inventory')
            shutil.copyfile(original, package / name)
            (package / name).chmod(0o600)
        transport.verify_package(package, identity['sourceSha'], identity['sourceTree'], digest)
        with (retained / 'handoff.json').open('x') as output_file:
            json.dump(identity, output_file)
        (retained / 'handoff.json').chmod(0o600)
    except Exception:
        shutil.rmtree(retained)
        raise


def checked_private_beta_handoff():
    digest = os.environ['RELEASE_MANIFEST_SHA256']
    retained, expected = private_beta_handoff(digest)
    if (retained.is_symlink() or retained.resolve() != retained or not retained.is_dir()
            or retained.stat().st_uid != os.getuid() or retained.stat().st_mode & 0o077):
        raise ValueError('Invalid retained private Beta directory')
    for entry in retained.rglob('*'):
        if entry.is_symlink() or entry.stat().st_uid != os.getuid() or entry.stat().st_mode & 0o077:
            raise ValueError('Invalid retained private Beta member')
    if json.loads((retained / 'handoff.json').read_text()) != expected:
        raise ValueError('Private Beta producer or runner differs')
    package = retained / 'package'
    private_beta_manifest(digest, root=package)
    transport.verify_package(package, expected['sourceSha'], expected['sourceTree'], digest)
    return retained


def private_beta_restore_staging():
    root = directory()
    if root.parent.resolve() != root.parent:
        raise ValueError('Aliased private Beta workspace')
    if manual_delivery():
        run_id, attempt = os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT']
        digest = os.environ['RELEASE_MANIFEST_SHA256']
        if (attempt != '1' or not re.fullmatch('[1-9][0-9]{0,19}', run_id)
                or os.environ['RELEASE_RUN_ID'] != f'ios-gh-{run_id}-{attempt}'
                or not re.fullmatch('[a-f0-9]{64}', digest)):
            raise ValueError('Private restore requires the local upload run and manifest')
        identity = dict(uploadRun=run_id, attempt=attempt, manifestSha256=digest)
    else:
        _, identity = private_beta_handoff(os.environ['RELEASE_MANIFEST_SHA256'])
    return root.parent / ('.private-beta-restore-' + os.environ['RELEASE_RUN_ID']), identity


def cleanup_private_beta_restore():
    staging, expected = private_beta_restore_staging()
    if not staging.exists() and not staging.is_symlink():
        return
    marker = staging / 'owner.json'
    if (staging.is_symlink() or not staging.is_dir() or staging.stat().st_uid != os.getuid()
            or staging.stat().st_mode & 0o077 or marker.is_symlink() or not marker.is_file()
            or marker.stat().st_uid != os.getuid() or marker.stat().st_mode & 0o077):
        raise ValueError('Private Beta restore ownership differs')
    owner = json.loads(marker.read_text())
    if (set(owner) != {'identity', 'device', 'inode'} or owner['identity'] != expected
            or any(type(owner[key]) is not int or owner[key] < 0 for key in ('device', 'inode'))
            or any(path.name not in {'owner.json', 'package'} for path in staging.iterdir())):
        raise ValueError('Private Beta restore ownership differs')
    copies = [path for path in (staging / 'package', directory()) if path.is_symlink() or path.exists()]
    conflict = False
    for path in copies:
        if (path.is_symlink() or not path.is_dir() or path.stat().st_uid != os.getuid()
                or path.stat().st_mode & 0o077
                or (path.stat().st_dev, path.stat().st_ino) != (owner['device'], owner['inode'])):
            conflict = True
            continue
        shutil.rmtree(path)
    # The directory identity survives rename and partial deletion. Keep the marker
    # until every private copy is gone, so interrupted cleanup can safely resume.
    if conflict:
        raise ValueError('Private Beta restore copy differs; foreign paths preserved')
    marker.unlink()
    staging.rmdir()


def restore_private_beta():
    retained = manual_handoff(recoverable_delivery())[0] if manual_delivery() else checked_private_beta_handoff()
    root = directory()
    if root.exists() or root.is_symlink() or root.resolve() != root:
        raise ValueError('Refuse to overwrite or alias a private Beta workspace')
    root.parent.mkdir(parents=True, exist_ok=True)
    recovery.private(root.parent, confined=True)
    staging, identity = private_beta_restore_staging()
    staging.mkdir(mode=0o700)
    pending = staging / 'package'
    try:
        recovery.private(staging)
        pending.mkdir(mode=0o700)
        try:
            recovery.private(pending)
        except Exception:
            pending.rmdir()
            raise
    except Exception:
        staging.rmdir()
        raise
    owner = dict(identity=identity, device=pending.stat().st_dev, inode=pending.stat().st_ino)
    marker = staging / 'owner.json'
    with marker.open('x') as output_file:
        json.dump(owner, output_file)
    marker.chmod(0o600)
    try:
        shutil.copytree(retained / 'package', pending, dirs_exist_ok=True)
        digest = os.environ['RELEASE_MANIFEST_SHA256']
        if manual_delivery():
            delivery = recoverable_delivery()
            _, owner = delivery.owners()
            if manual_package_receipt(delivery, owner, pending) != delivery.sealed(owner):
                raise ValueError('Restored package differs from its permanent seal')
        else:
            private_beta_manifest(digest, root=pending)
            sha, tree = source()
            transport.verify_package(pending, sha, tree, digest)
        if root.exists() or root.is_symlink():
            raise ValueError('Private Beta workspace appeared during restoration')
        pending.rename(root)
        recovery.private(root)
    except Exception:
        cleanup_private_beta_restore()
        raise
    # Retain the marker through upload. The workflow's always() cleanup also owns
    # the renamed directory if cancellation prevented a successful step result.


def cleanup_private_beta_handoff():
    retained, _ = private_beta_handoff(os.environ['RELEASE_MANIFEST_SHA256'])
    if retained.exists() or retained.is_symlink():
        shutil.rmtree(checked_private_beta_handoff())


def manual_preflight():
    if any(os.environ.get(key) for key in alpha.ASC):
        raise ValueError('Manual package verification must run without ASC credentials')
    delivery = recoverable_delivery()
    root, receipt = manual_handoff(delivery)
    manual_package_receipt(delivery, receipt['archive'], root / 'package', verify_binary=True)
    manual_upload_parameters(delivery)
    if delivery.kind in recovery.ALPHA_KINDS:
        _, quota = alpha.checked_inputs(root / 'inputs')
        if delivery.kind == 'private-alpha-presets':
            if quota is not None:
                raise ValueError('Preset Alpha must not retain a subscription quota descriptor')
        else:
            if quota is None:
                raise ValueError('Private Alpha requires a verified subscription quota descriptor')
            alpha.legacy().run_live_quota(quota)
    output('manifest_sha256', receipt['manifestSha256'])


def manual_upload():
    delivery = recoverable_delivery()
    if (os.environ.get('RELEASE_STAGE') != 'upload'
            or os.environ['RELEASE_MANIFEST_SHA256'] != os.environ.get('AEGIS_IOS_VERIFIED_MANIFEST_SHA256')):
        raise ValueError('Manual upload needs the matching credential-free preflight')
    check_manual_upload_runs()
    manual_upload_parameters(delivery)
    _, owner = delivery.owners()
    require_manual_package_locator(delivery, owner, delivery.sealed(owner))
    stage()


def private_beta_preflight():
    if any(os.environ.get(key) for key in ('AEGIS_ASC_KEY_ID', 'AEGIS_ASC_ISSUER_ID', 'AEGIS_ASC_KEY_BASE64', 'AEGIS_ASC_KEY_PATH')):
        raise ValueError('Private Beta quota preflight must not receive ASC credentials')
    require_private_beta_upload()
    digest = os.environ['RELEASE_MANIFEST_SHA256']
    manifest = private_beta_manifest(digest)
    sha, tree = source()
    transport.verify_package(directory(), sha, tree, digest)
    if manual_delivery():
        check_manual_upload_runs()
    else:
        check_new_upload_runs()
    if os.environ.get('RELEASE_STAGE') != 'upload':
        raise ValueError('Private Beta can only run the Apple upload stage')
    ipa = next(asset['name'] for asset in manifest['assets'] if asset['name'].endswith('.ipa'))
    verify_args = []
    operation = 'verify-external' if manifest['details'].get('externalBetaNodes') else 'verify-internal'
    if operation == 'verify-internal':
        verify_args = ['--expected-quota', manifest['details'].get('privateBetaQuotaState', 'verified')]
        if manual_delivery():
            params = manual_upload_parameters()
            verify_args += ['--expected-sha256', params['inputSha256']]
    beta_verifier(operation, '--ipa', directory() / ipa, *verify_args)
    output('manifest_sha256', digest)


def require_private_beta_preflight():
    require_private_beta_upload()
    digest = os.environ['RELEASE_MANIFEST_SHA256']
    if (re.fullmatch(r'[0-9a-f]{64}', digest) is None
            or os.environ.get('AEGIS_PRIVATE_BETA_VERIFIED_MANIFEST_SHA256') != digest):
        raise ValueError('Private Beta requires a successful credential-free quota preflight')


def private_beta_upload():
    require_private_beta_preflight()
    digest = os.environ['RELEASE_MANIFEST_SHA256']
    private_beta_manifest(digest)
    sha, tree = source()
    transport.verify_package(directory(), sha, tree, digest)
    if manual_delivery():
        check_manual_upload_runs()
    else:
        check_new_upload_runs()
    if os.environ.get('RELEASE_STAGE') != 'upload':
        raise ValueError('Private Beta can only run the Apple upload stage')
    stage()


def private_beta_evidence():
    if not manual_delivery():
        require_private_beta_upload()
    elif recoverable_delivery().kind != 'external-beta':
        raise ValueError('External Beta receipt requires the external Beta Store route')
    digest = os.environ['RELEASE_MANIFEST_SHA256']
    manifest = private_beta_manifest(digest)
    store = durable.records()
    allocation = durable.key(manifest['version'], manifest['build'])
    started = store.read('upload-start', allocation)
    finished = store.read('upload-result', allocation)
    if started is not None and (started.get('operation') != 'apple-upload'
            or started.get('manifestSha256') != digest or any(started.get(k) != manifest.get(k)
                for k in ('platform', 'applicationId', 'profile', 'version', 'build', 'format'))):
        raise ValueError('Private Beta upload intent differs')
    if finished is not None and (started is None or finished.get('intent') != started
            or finished.get('result', {}).get('status') != 'uploaded_processing_unverified'):
        raise ValueError('Private Beta upload result differs')
    record = dict(source=manifest['source'], manifestSha256=digest, profile='beta',
                  version=manifest['version'], build=manifest['build'],
                  runId=int(os.environ['GITHUB_RUN_ID']), attempt=int(os.environ['GITHUB_RUN_ATTEMPT']),
                  uploadState=('uploaded_processing_unverified' if finished is not None else
                               'unknown_reconcile_with_apple' if started is not None else 'not_started'))
    path = Path(os.environ['RUNNER_TEMP'])/f"aegis-private-beta-{record['runId']}-{record['attempt']}.json"
    if manual_delivery():
        delivery = recoverable_delivery(store)
        _, owner = delivery.owners()
        record.update(archive=owner, seal=delivery.sealed(owner), uploadIntent=started, uploadResult=finished)
    with path.open('x') as out:
        json.dump(record, out, indent=2)
    output('receipt_path', path)
    print(json.dumps(record))


def cleanup_private_beta():
    require_private_beta_upload()
    root = directory()
    if root.is_symlink() or root.resolve() != root:
        raise ValueError('Refuse to clean an aliased private Beta directory')
    if root.exists():
        shutil.rmtree(root)


def receipt(package_root=None):
    package_root = directory() if package_root is None else package_root
    sha, tree = source()
    digest = transport.digest(package_root/'ios-manifest.json')
    expected = os.environ.get('RELEASE_MANIFEST_SHA256') or digest
    # Export already validates deliverable files; work/archive directories are not delivery members.
    manifest = json.loads((package_root/'ios-manifest.json').read_text())
    origin = json.loads((package_root/'package-origin.json').read_text())
    if (digest != expected or manifest.get('source') != dict(sha=sha, tree=tree, dirty=False) or
            manifest.get('repository') != 'gcsagroup/aegis-browser' or manifest.get('platform') != 'ios' or
            any(manifest.get(key) != os.environ['RELEASE_'+key.upper()] for key in ['profile', 'version', 'build']) or
            origin.get('repository') != os.environ['GITHUB_REPOSITORY'] or origin.get('sourceSha') != sha or
            origin.get('sourceTree') != tree or origin.get('manifestSha256') != digest or
            origin.get('runIdLocal') != (f'ios-gh-{origin.get("runId")}-{origin.get("attempt")}'
                                             if manual_delivery() else os.environ['RELEASE_RUN_ID'])):
        raise ValueError('Cannot issue a receipt for mismatched package identity')
    package_run = str(origin['runId'])
    current, attempt = os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT']
    if os.environ['RELEASE_STAGE'] == 'package':
        if package_run != current or origin.get('attempt') != int(attempt):
            raise ValueError('Package receipt differs from this producer attempt')
    elif package_run != os.environ['PACKAGE_RUN_ID']:
        raise ValueError('Store receipt differs from original package producer')
    value = receipt_codec.encode(manifest['profile'], manifest['version'], manifest['build'], package_run, current, attempt, digest, uploaded=(package_root/'apple-upload-result.json').is_file())
    output('delivery_receipt', value)
    with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
        summary.write(f'### iOS Delivery receipt\n\n{manifest["version"]} ({manifest["build"]}) · {manifest["profile"]}\n\n'
                      'After the package and seal-package jobs succeed, retain this original receipt. The Full workflow verifies the sealed producer before recovery. Keep **Product** on **Auto**.\n\n'
                      f'```text\n{value}\n```\n\n'
                      'Keep the original receipt and use the latest successful receipt for each next step. Upload, processing, metadata/compliance and distribution remain explicit operations.\n\n'
                      'This receipt pins package identity. Admin, source, integrity and replay checks run separately.\n')
    print(value)  # Same non-secret pin in job logs for CLI operators and evidence readback.


def matches_stage_title(title, stage, digest):
    prefix = 'iOS Delivery '
    if title == f'{prefix}{stage} {digest}':
        return True  # Legacy run names remain part of the replay inventory.
    if not isinstance(title, str) or not title.startswith(prefix):
        return False
    operation, separator, token = title[len(prefix):].rpartition(' ')
    if not separator:
        return False
    try:
        operation = receipt_codec.canonical(operation, receipt_codec.OPERATION_LABELS)
        selected = 'distribute' if operation in {'distribute-internal', 'distribute-external'} else operation
        if selected != stage:
            return False
        return receipt_codec.decode(token)['manifest_sha256'] == digest
    except ValueError:
        return False


def validate_mutation_attempt(stage, attempt, directory=None):
    if stage not in {'upload', 'metadata', 'compliance', 'distribute'} or attempt == 1:
        return
    receipt = 'apple-upload' if stage == 'upload' else 'ios-'+stage
    if directory is None or not (directory/(receipt+'-result.json')).is_file():
        raise ValueError('Mutation rerun requires recovered completed journal; reconcile prior attempt first')


def check_prior_stage_runs(stage, state_run):
    # A lost job/transport response is not permission to replay the mutation in another run.
    validate_mutation_attempt(stage, int(os.environ.get('GITHUB_RUN_ATTEMPT', '1')))
    current = int(os.environ['GITHUB_RUN_ID'])
    digest = os.environ['RELEASE_MANIFEST_SHA256']
    for workflow in ['ios-delivery.yml', 'ios-delivery-full.yml']:
        for page in range(1, 21):
            rows = api(f'actions/workflows/{workflow}/runs?per_page=100&page={page}')['workflow_runs']
            for row in rows:
                if row['id'] == current or not matches_stage_title(row.get('display_title'), stage, digest):
                    continue
                if row['id'] != state_run and not unstarted_store_run(row):
                    raise ValueError('Earlier identical stage run exists outside imported state; read back and reconcile before retry')
            if len(rows) < 100:
                break
        else:
            raise ValueError('Cannot prove complete prior-stage inventory')


def check_new_upload_runs(manual_delivery_owners=(), *, delivery=None):
    current = int(os.environ['GITHUB_RUN_ID'])
    if int(os.environ['GITHUB_RUN_ATTEMPT']) != 1:
        raise ValueError('New-package upload cannot be rerun; reconcile the original run')
    version, build = os.environ['RELEASE_VERSION'], os.environ['RELEASE_BUILD']
    source_sha = delivery.source['sha'] if delivery else os.environ.get('GITHUB_SHA')
    operation_title = recovery.RECOVERY if delivery and delivery.original_run else recovery.PRIMARY
    for workflow in ['ios-delivery.yml', 'ios-delivery-full.yml']:
        for page in range(1, 21):
            rows = api(f'actions/workflows/{workflow}/runs?per_page=100&page={page}')['workflow_runs']
            for row in rows:
                if row['id'] == current or str(row['id']) in manual_delivery_owners:
                    continue
                title = row.get('display_title')
                if not isinstance(title, str) or not title.startswith('iOS Delivery '):
                    continue
                operation, _, identity = title[len('iOS Delivery '):].rpartition(' ')
                try:
                    selected = 'package-upload' if operation == recovery.RECOVERY else receipt_codec.canonical(
                        operation, receipt_codec.OPERATION_LABELS)
                    if selected == 'package-upload':
                        match = recovery.COORDINATE.fullmatch(identity)
                        matches = bool(match and durable.key(*match.groups()) == durable.key(version, build))
                    elif selected == 'upload':
                        pinned = receipt_codec.decode(identity)
                        matches = durable.key(pinned['version'], pinned['build']) == durable.key(version, build)
                    else:
                        matches = False
                except ValueError:
                    matches = False
                if not matches:
                    continue
                if (source_sha and operation == recovery.RECOVERY and workflow == 'ios-delivery.yml'
                        and row.get('head_branch') == 'main' and row.get('head_sha') == source_sha):
                    if delivery and row.get('status') == 'completed':
                        delivery.prior_recovery_stopped(row['id'], durable.jobs)
                        continue
                    if recovery_queued_behind_writer(row, current, source_sha, f'iOS Delivery {operation_title} {version}({build})'):
                        continue
                if not unstarted_store_run(row):
                    raise ValueError('Earlier upload for this version/build may have executed; reconcile it before rebuilding')
            if len(rows) < 100:
                break
        else:
            raise ValueError('Cannot prove complete new-package upload inventory')


def recovery_queued_behind_writer(row, current, source_sha, writer_title):
    if (row.get('status') not in {'queued', 'pending'} or row.get('run_attempt') != 1
            or row.get('event') != 'workflow_dispatch'
            or row.get('path') != '.github/workflows/ios-delivery.yml'
            or any(row.get(field, {}).get('id') != durable.REPOSITORY_ID for field in ('head_repository', 'repository'))):
        return False
    writer = api(f'actions/runs/{current}')
    if (writer.get('id') != current or writer.get('head_sha') != source_sha or writer.get('display_title') != writer_title
            or writer.get('run_attempt') != 1 or writer.get('status') != 'in_progress'
            or writer.get('head_branch') != 'main' or writer.get('event') != 'workflow_dispatch'
            or writer.get('path') not in recovery.WORKFLOWS
            or any(writer.get(field, {}).get('id') != durable.REPOSITORY_ID for field in ('head_repository', 'repository'))):
        return False
    if writer['path'] == row['path']:
        older, newer = writer.get('run_number'), row.get('run_number')
        return type(older) is int and type(newer) is int and older < newer
    # The Full caller and Simple share the same protected delivery concurrency group.
    dates = writer.get('run_started_at'), row.get('created_at')
    return (all(isinstance(value, str) and re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z', value)
                for value in dates) and dates[0] < dates[1])


def private_beta_stopped_before_upload(record, job, attempt):
    """Reconcile a failed canonical store job against its receipt and immutable journal."""
    if (record.get('repository', {}).get('id') != durable.REPOSITORY_ID
            or record.get('head_repository', {}).get('id') != durable.REPOSITORY_ID
            or record.get('event') != 'workflow_dispatch' or record.get('head_branch') != 'main'
            or record.get('path') != '.github/workflows/ios-delivery.yml'
            or job.get('name') != 'private-beta-store' or job.get('status') != 'completed'
            or job.get('conclusion') != 'failure'):
        return False
    steps = {step.get('name'): step.get('conclusion') for step in job.get('steps', [])}
    if (steps.get('Read permanent upload state for private Beta') != 'success'
            or steps.get('Preserve private Beta upload receipt') != 'success'):
        return False
    run_id = record['id']
    version, build = os.environ['RELEASE_VERSION'], os.environ['RELEASE_BUILD']
    with tempfile.TemporaryDirectory() as tmp:
        run('gh', 'run', 'download', str(run_id), '--repo', durable.REPOSITORY,
            '--name', f'ios-private-beta-receipt-{run_id}-{attempt}', '--dir', tmp)
        path = Path(tmp) / f'aegis-private-beta-{run_id}-{attempt}.json'
        if not path.is_file() or path.is_symlink() or path.stat().st_size > 4096:
            return False
        receipt = json.loads(path.read_bytes())
    if (receipt.get('uploadState') != 'not_started' or receipt.get('profile') != 'beta'
            or receipt.get('version') != version or receipt.get('build') != build
            or receipt.get('runId') != run_id or receipt.get('attempt') != attempt
            or receipt.get('source', {}).get('sha') != record['head_sha']
            or receipt.get('source', {}).get('dirty') is not False
            or not re.fullmatch(r'[0-9a-f]{64}', str(receipt.get('manifestSha256')))):
        return False
    store = durable.records()
    allocation = durable.key(version, build)
    return all(store.read(kind, allocation) is None for kind in ('upload-start', 'upload-result'))


def external_beta_export_start():
    require_private_beta_upload()
    if os.environ.get('AEGIS_IOS_EXTERNAL_BETA') != 'true':
        raise ValueError('External Beta export is not enabled')
    store = durable.records()
    key = durable.key(os.environ['RELEASE_VERSION'], os.environ['RELEASE_BUILD'])
    payload = dict(source=durable.source(), profile='beta', run_id=os.environ['GITHUB_RUN_ID'], attempt='1')
    original = store.read('export-start', key)
    if original is not None:
        if original.get('schema') == recovery.SCHEMA:
            raise ValueError('An enrolled manual allocation cannot change its product or input kind')
        prior_id = int(original['run_id'])
        record = api(f'actions/runs/{prior_id}')
        if (prior_id == int(payload['run_id']) or original['profile'] != 'beta' or original['attempt'] != '1'
                or record['id'] != prior_id or record['status'] != 'completed' or record['run_attempt'] != 1
                or record['head_sha'] != original['source']['sha'] or store.read('package', key) is not None):
            raise ValueError('Original export allocation cannot be reused')
        jobs = durable.jobs(store.api, prior_id, 1)
        matching = [job for job in jobs if job['name'] == 'private-beta-store' and job['run_id'] == prior_id
                    and job['head_sha'] == record['head_sha'] and job['run_attempt'] == 1]
        if len(matching) != 1 or not private_beta_stopped_before_upload(record, matching[0], 1):
            raise ValueError('Prior private Beta export has no confirmed pre-upload failure')
        check_new_upload_runs()
        payload['originalExport'] = original
        # Exactly one atomic replacement reservation per original allocation, across runs and source changes.
        key = hashlib.sha256(('external-beta-replacement:' + key).encode()).hexdigest()
    store.create('export-start', key, payload)


def unstarted_store_run(row):
    """Require proof that Apple transport never started in any prior attempt."""
    record = api(f'actions/runs/{row["id"]}')
    attempts = record.get('run_attempt')
    if (record.get('id') != row['id'] or record.get('path') not in {'.github/workflows/ios-delivery.yml', '.github/workflows/ios-delivery-full.yml'} or
            not isinstance(record.get('head_sha'), str) or len(record['head_sha']) != 40 or record.get('status') != 'completed' or
            type(attempts) is not int or not 1 <= attempts <= 20):
        return False
    for attempt in range(1, attempts+1):
        inventory = api(f'actions/runs/{row["id"]}/attempts/{attempt}/jobs?per_page=100')
        jobs = inventory.get('jobs')
        if not isinstance(jobs, list) or inventory.get('total_count') != len(jobs) or len(jobs) > 100:
            return False
        for job in jobs:
            if job.get('run_id') != record['id'] or job.get('run_attempt') != attempt or job.get('head_sha') != record['head_sha']:
                return False
            name = str(job.get('name', '')).rsplit(' / ', 1)[-1]
            if name == 'private-alpha-package' and private_alpha_stopped_before_allocation(record, job):
                continue
            if name in {'store', 'upload-new', 'private-beta-store', 'private-alpha',
                        'private-alpha-package', 'private-alpha-store'}:
                if name == 'private-beta-store' and private_beta_stopped_before_upload(record, job, attempt):
                    continue
                cancelled_upload = name in {'store', 'upload-new'} and job.get('conclusion') == 'cancelled'
                if job.get('status') != 'completed' or job.get('steps') != [] or not (job.get('conclusion') == 'skipped' or cancelled_upload):
                    return False
            if name == 'ios-package' and any(step.get('name') == 'Upload private Beta directly to TestFlight'
                    and step.get('conclusion') != 'skipped' for step in job.get('steps', [])):
                return False
    final = api(f'actions/runs/{row["id"]}')
    return final.get('run_attempt') == attempts and final.get('status') == 'completed' and final.get('head_sha') == record['head_sha']


def private_alpha_stopped_before_allocation(record, job):
    if (job.get('status') != 'completed' or job.get('conclusion') != 'failure'
            or record.get('path') != '.github/workflows/ios-delivery.yml' or record.get('head_branch') != 'main'
            or record.get('event') != 'workflow_dispatch' or record.get('head_sha') != os.environ.get('GITHUB_SHA')
            or any(record.get(key, {}).get('id') != durable.REPOSITORY_ID for key in ('repository', 'head_repository'))):
        return False
    budget = durable.key(os.environ['RELEASE_VERSION'], os.environ['RELEASE_BUILD'])
    owner = durable.records().read('export-start', budget)
    return (owner is None or (owner.get('schema') == recovery.SCHEMA and
                              owner.get('run_id') != str(record['id'])))


def import_package():
    sha, tree = source()
    repository = os.environ['GITHUB_REPOSITORY']
    if os.environ.get('RELEASE_STAGE') == 'upload':
        budget = durable.key(os.environ['RELEASE_VERSION'], os.environ['RELEASE_BUILD'])
        if (durable.records().read('export-start', budget) or {}).get('schema') == recovery.SCHEMA:
            raise ValueError('Use Recover delivery for this enrolled manual package')
    package_run = int(os.environ['PACKAGE_RUN_ID'])
    state_run = int(os.environ.get('UPLOAD_RUN_ID') or package_run)
    record = api(f'actions/runs/{state_run}')
    # Explicit attempt prevents a successful historical attempt masking a later rerun.
    attempt = int(os.environ['SOURCE_ATTEMPT'])
    sealed = verify_package_run(record, repository, sha, state_run, attempt) if state_run == package_run else None
    if state_run != package_run:
        transport.verify_run(record, repository, sha, state_run, attempt)
    if state_run == package_run and record['path'] not in transport.PACKAGE_WORKFLOWS:
        raise ValueError('Original package run is not an iOS package workflow')
    artifacts = api(f'actions/runs/{state_run}/artifacts?per_page=100')
    expected_name = f'ios-delivery-{state_run}-{attempt}'
    rows = [a for a in artifacts['artifacts'] if
            ((sealed is None and a['name'] == expected_name) or
             (sealed is not None and a['id'] == sealed['artifact_id']
              and a.get('digest') == sealed['artifact_digest'] and a['name'] == sealed['artifact_name']))
            and not a['expired']]
    if artifacts['total_count'] > 100 or len(rows) != 1:
        raise ValueError('Exact delivery artifact unavailable')
    with tempfile.TemporaryDirectory(prefix='ios-download-') as tmp:
        archive = Path(tmp)/'artifact.zip'
        # gh follows the authenticated Actions redirect; default JSON Accept is required.
        with archive.open('xb') as f:
            result = subprocess.run(['gh', 'api', '-H', 'Accept: application/vnd.github+json', f'repos/{repository}/actions/artifacts/{rows[0]["id"]}/zip'], stdout=f, stderr=subprocess.PIPE)
        if result.returncode:
            raise ValueError('Artifact download failed')
        if sealed is not None and 'sha256:' + transport.digest(archive) != sealed['artifact_digest']:
            raise ValueError('Sealed platform artifact bytes differ')
        # The Actions envelope must contain just our package.zip, not arbitrary files.
        import zipfile
        with zipfile.ZipFile(archive) as zipped:
            if zipped.namelist() != ['package.zip'] or zipped.getinfo('package.zip').file_size > 1024**3:
                raise ValueError('Unexpected Actions artifact envelope')
            payload = Path(tmp)/'package.zip'
            with zipped.open('package.zip') as content, payload.open('xb') as out:
                import shutil
                shutil.copyfileobj(content, out)
        staged = Path(tmp)/'staged'
        transport.extract_flat(payload, staged)
        digest = os.environ['RELEASE_MANIFEST_SHA256']
        manifest = transport.verify_package(staged, sha, tree, digest)
        if [manifest[k] for k in ['profile', 'version', 'build']] != [os.environ[k] for k in ['RELEASE_PROFILE', 'RELEASE_VERSION', 'RELEASE_BUILD']]:
            raise ValueError('Requested package identity mismatch')
        origin = json.loads((staged/'package-origin.json').read_text())
        original = api(f'actions/runs/{package_run}')
        verify_package_run(original, repository, sha, package_run, int(origin['attempt']))
        if original['path'] not in transport.PACKAGE_WORKFLOWS or origin['repository'] != repository or origin['runId'] != package_run or origin['sourceSha'] != sha or origin['sourceTree'] != tree or origin['manifestSha256'] != digest:
            raise ValueError('Original package run/source/manifest mismatch')
        if state_run == package_run and origin['attempt'] != attempt:
            raise ValueError('Original package attempt mismatch')
        os.environ['RELEASE_RUN_ID'] = origin['runIdLocal']
        target = directory()
        if target.exists():
            raise ValueError('Refuse to overwrite package state')
        target.parent.mkdir(parents=True, exist_ok=True)
        os.rename(staged, target)
        # Expose only validated identity. No credential is loaded by this operation.
        output('run_id', origin['runIdLocal'])
        output('manifest_sha256', digest)
        stage = os.environ.get('RELEASE_STAGE', '')
        validate_mutation_attempt(stage, int(os.environ['GITHUB_RUN_ATTEMPT']), target)
        if stage not in {'status', 'wait', 'draft', ''}:
            if stage != 'upload' and not (target/'apple-upload-result.json').is_file():
                raise ValueError('Later mutation requires exact completed upload receipt')
            receipt = 'apple-upload' if stage == 'upload' else 'ios-'+stage
            if not (target/(receipt+'-result.json')).is_file():
                check_prior_stage_runs(stage, state_run)


def verify_package_run(record, repository, sha, run_id, attempt):
    if record.get('conclusion') == 'success' and record.get('run_attempt') == attempt:
        transport.verify_run(record, repository, sha, run_id, attempt)
        return None
    store = durable.records()
    sealed = store.read('package', durable.key(os.environ['RELEASE_VERSION'], os.environ['RELEASE_BUILD']))
    if (sealed is None or repository != durable.REPOSITORY
            or sealed['origin']['runId'] != run_id or sealed['origin']['attempt'] != attempt
            or sealed['origin']['sourceSha'] != sha
            or sealed['origin']['manifestSha256'] != os.environ['RELEASE_MANIFEST_SHA256']
            or sealed['profile'] != os.environ['RELEASE_PROFILE']):
        raise ValueError('Unsuccessful run has no exact sealed package')
    job = durable.producer(store.api, run_id, attempt, sha)
    if job['id'] != sealed['package_job_id']:
        raise ValueError('Sealed package job differs')
    return sealed


def stage():
    if os.environ.get('IMPORT_KIND') == 'new-upload' and not manual_delivery():
        check_new_upload_runs()
    operation = os.environ['RELEASE_STAGE']
    validate_mutation_attempt(operation, int(os.environ['GITHUB_RUN_ATTEMPT']), directory())
    if operation not in {'upload', 'wait', 'status', 'metadata', 'compliance', 'distribute', 'draft'}:
        raise ValueError('Action stage is not allowed')
    args = identity()
    destination = 'github-draft' if operation == 'draft' else os.environ.get('RELEASE_DESTINATION', 'testflight')
    args += ['--destination', destination]
    if operation == 'draft':
        args += ['--tag', os.environ['RELEASE_TAG'], '--repository', os.environ['GITHUB_REPOSITORY']]
    if os.environ.get('RELEASE_GROUPS'):
        args += ['--groups', os.environ['RELEASE_GROUPS']]
    args += ['--manifest-sha256', os.environ['RELEASE_MANIFEST_SHA256']]
    if operation in {'metadata', 'compliance'}:
        input_file = ROOT/'.artifacts/stage-input.json'
        with input_file.open('x') as f:
            f.write(os.environ['RELEASE_INPUT'])
        args += ['--input', str(input_file)]
    if manual_delivery():
        with runner_job_scratch('aegis-ios-upload-') as scratch:
            environment = dict(os.environ, TMPDIR=str(scratch))
            if os.environ.get('RELEASE_RECOVERY_KIND') in recovery.ALPHA_KINDS:
                delivery = recoverable_delivery()
                _, owner = delivery.owners()
                environment['AEGIS_IOS_MANUAL_ALPHA_INPUTS'] = str(delivery.attempt(owner) / 'inputs')
            run(ROOT/'release', 'ios', operation, *args, environment=environment)
    else:
        run(ROOT/'release', 'ios', 'upload' if operation == 'draft' else operation, *args)


if __name__ == '__main__':
    {'package': package, 'export': export, 'import': import_package, 'stage': stage, 'receipt': receipt,
     'check-new-upload': check_new_upload_runs, 'private-beta-upload': private_beta_upload,
     'recover-delivery': recover_manual_delivery, 'check-manual-archive': check_manual_archive,
     'read-manual-upload-intent': read_manual_delivery_intent,
     'manual-upload-parameters': lambda: print(json.dumps(manual_upload_parameters())),
     'manual-preflight': manual_preflight, 'manual-upload': manual_upload,
     'restore-manual-package': restore_private_beta, 'cleanup-manual-restore': cleanup_private_beta_restore,
     'external-beta-export-start': external_beta_export_start, 'private-beta-preflight': private_beta_preflight,
     'require-private-beta-preflight': require_private_beta_preflight,
     'cleanup-private-beta-restore': cleanup_private_beta_restore,
     'private-beta-evidence': private_beta_evidence, 'cleanup-private-beta': cleanup_private_beta,
     'retain-private-beta': retain_private_beta, 'restore-private-beta': restore_private_beta,
     'cleanup-private-beta-handoff': cleanup_private_beta_handoff}[sys.argv[1]]()
