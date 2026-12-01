#!/usr/bin/env python3
"""Seal an Android package and run one explicit Play or GitHub Draft stage."""
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


archive = module('android_package_archive', 'android_package_archive.py')
receipt = module('android_delivery_receipt', 'android-delivery-receipt.py')
records = module('android_product_delivery', 'android_product_delivery.py')
play = module('android_play', 'android-play.py')
signer_inputs = module('android_signer_inputs', 'android_signer_inputs.py')
verifier = module('verify_aab', 'verify-aab.py')
release = module('android_github_release', 'android-github-release.py')

ROOT = Path(__file__).resolve().parents[2]
REPOSITORY = archive.REPOSITORY
PACKAGE_OPERATIONS = frozenset({'package', 'package-upload', 'draft'})


def require(condition, message):
    if not condition:
        raise ValueError(message)


def plan_from_env():
    value = json.loads(os.environ['ANDROID_DELIVERY_PLAN'])
    require(isinstance(value, dict), 'Android delivery plan is invalid')
    return value


def git_output(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()


def source_identity(root=ROOT):
    require(git_output('status', '--porcelain', '--untracked-files=all') == '',
            'Android packaging requires a clean committed source')
    sha, tree = git_output('rev-parse', 'HEAD'), git_output('rev-parse', 'HEAD^{tree}')
    metadata = json.loads((root / 'apps/browser/args/android-delivery-version.json').read_text())
    require(isinstance(metadata, dict) and set(metadata) == {'versionName', 'versionCode'},
            'Committed Android version metadata is incomplete')
    version, code = metadata['versionName'], metadata['versionCode']
    receipt.require_version_code(version, code)
    require(len(version.split('.')) == 3, 'Android versionName must have three components')
    return {'sha': sha, 'tree': tree, 'version': version, 'build': code}


def zip_symbols(out_dir, destination):
    libraries = [path for path in Path(out_dir, 'lib.unstripped').rglob('*.so') if path.is_file() and not path.is_symlink()]
    require(libraries, 'The Android producer did not generate unstripped native libraries for Release')
    with zipfile.ZipFile(destination, 'x') as zipped:
        for path in libraries:
            zipped.write(path, path.relative_to(out_dir / 'lib.unstripped').as_posix())
    archive.assert_symbols(destination)


def producer_output(run_id):
    chromium = Path(os.environ['CHROMIUM_ROOT']).resolve(strict=True)
    output = chromium / 'src' / 'out' / f'AegisAndroidDelivery-{run_id}-1'
    require(output.resolve() == output, 'Android producer requires a physical Chromium source and output path')
    return chromium, output


def require_producer_output(output, run_id, sha):
    marker = output / '.aegis-producer'
    require(output.is_dir() and output.resolve() == output and marker.is_file() and not marker.is_symlink()
            and marker.read_text() == f'{run_id}\n{sha}\n', 'Cannot prove ownership of Android producer output')


def chromium_trees(chromium):
    return {
        name: subprocess.check_output(['git', '-C', str(path), 'rev-parse', 'HEAD^{tree}'], text=True).strip()
        for name, path in (('chromium', chromium / 'src'), ('v8', chromium / 'src/v8'))
    }


def signer_assets():
    name = os.environ.get('AEGIS_ANDROID_SIGNER_RUNNER_NAME')
    require(name and os.environ.get('RUNNER_NAME') == name,
            'Android signer job does not match the admitted runner')
    home = signer_inputs.private_home(ROOT)
    jar = signer_inputs.private_file(home, home / 'tools/bundletool.jar')
    digest = os.environ['AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256']
    require(release.is_sha(digest, 64) and archive.sha256(jar) == digest,
            'Private Android bundletool differs from its pinned SHA-256')
    return home, jar


def verify_bundle_manifest(chromium, aab, build, *, version_name=None):
    if os.environ.get('AEGIS_ANDROID_SIGNER_RUNNER_NAME'):
        _, jar = signer_assets()
    else:
        jar = chromium / 'src/third_party/android_build_tools/bundletool/cipd/bundletool.jar'
        require(jar.is_file(), 'The pinned Chromium bundletool is missing')
    verify_manifest_with_jar(jar, aab, build, version_name)


def verify_manifest_with_jar(jar, aab, build, version_name):
    output = subprocess.run(['java', '-jar', str(jar), 'dump', 'manifest',
                             '--bundle=' + str(aab), '--module=base'],
                            capture_output=True, timeout=120, check=True)
    manifest = ET.fromstring(output.stdout)
    android = '{http://schemas.android.com/apk/res/android}'
    application = manifest.find('application')
    require(manifest.tag == 'manifest' and manifest.get('package') == archive.APPLICATION_ID
            and manifest.get(android + 'versionCode') == build,
            'Generated Android bundle package or versionCode differs from the producer')
    if version_name is not None:
        require(manifest.get(android + 'versionName') == version_name,
                'Generated Android bundle versionName differs from the producer')
    require(application is not None and application.get(android + 'debuggable', 'false') == 'false',
            'Generated App Bundle is debuggable')


def retire_producer_output(plan):
    run_id = int(os.environ['GITHUB_RUN_ID'])
    source = source_identity()
    key = records.allocation(archive.APPLICATION_ID, plan['version'], plan['build'])
    record = release._store().read('package', key)
    origin = record.get('origin', {}) if record is not None else {}
    require(record is not None and all(record.get(field) == plan[field] for field in ('version', 'build', 'profile'))
            and origin.get('runId') == run_id and origin.get('attempt') == 1
            and origin.get('sourceSha') == source['sha'] == os.environ['GITHUB_SHA']
            and origin.get('sourceTree') == source['tree'],
            'Retain Android producer output until the sealed artifact is recorded')
    _, output = producer_output(run_id)
    paths = [output]
    if os.environ.get('AEGIS_ANDROID_HANDOFF_ROOT'):
        paths.append(signer_inputs.spool_directory(run_id))
    for path in paths:
        if path.exists() or path.is_symlink():
            require_producer_output(path, run_id, source['sha'])
            shutil.rmtree(path)


def producer_identity(plan, *, signer=False):
    require(plan['operation'] in PACKAGE_OPERATIONS, 'Android producer requires a packaging operation')
    identity = source_identity()
    require(identity['sha'] == os.environ['GITHUB_SHA'], 'Android producer checkout differs from workflow source')
    require((plan['version'], plan['build']) == (identity['version'], identity['build']),
            'Requested versionCode differs from the committed Android source')
    require(os.environ.get('GITHUB_RUN_ATTEMPT') == '1', 'Package attempt must stay on the first run')
    run_id = os.environ['GITHUB_RUN_ID']
    runner = os.environ.get('RUNNER_NAME')
    require(re.fullmatch(r'[1-9][0-9]{0,15}', run_id) is not None and runner,
            'Android producer requires an Actions run and runner identity')
    producer = os.environ.get('AEGIS_ANDROID_RELEASE_RUNNER_NAME')
    signer_name = os.environ.get('AEGIS_ANDROID_SIGNER_RUNNER_NAME') if signer else None
    require(runner == (signer_name or producer),
            'Android producer does not match the admitted runner')
    return {'repository': REPOSITORY, 'runId': run_id, 'attempt': '1', 'runner': producer,
            'source': identity, 'operation': plan['operation'], 'profile': plan['profile']}


def package_admission(plan, identity, *, recording=False):
    source_sha = plan.get('package_source_sha')
    raw = os.environ.get('AEGIS_ANDROID_PACKAGE_ADMISSION')
    if not source_sha:
        require(not raw, 'Unexpected admission for an unpinned Android package')
        return None
    admitted = json.loads(raw or 'null')
    require(isinstance(admitted, dict) and plan['operation'] == 'package'
            and plan['destination'] == 'artifacts' and source_sha == identity['sha']
            and admitted.get('source') == {'sha': identity['sha'], 'tree': identity['tree']}
            and str(admitted.get('runId')) == os.environ['GITHUB_RUN_ID']
            and admitted.get('attempt') == 1 and (recording or os.environ['GITHUB_RUN_ATTEMPT'] == '1')
            and admitted.get('profile') == plan['profile']
            and admitted.get('version') == plan['version'] == identity['version']
            and admitted.get('build') == plan['build'] == identity['build'],
            'Android package admission does not match the checked-out source, run or product')
    return admitted


def authorize_package_source(identity, admission, *, phase='signing'):
    if admission is None:
        release._assert_current_release_source({'source': {'sha': identity['sha'], 'tree': identity['tree']}})
        return
    env = os.environ.copy()
    for name in ('AEGIS_ANDROID_KEYSTORE', 'AEGIS_ANDROID_STORE_PASSWORD', 'AEGIS_ANDROID_KEY_PASSWORD',
                 'AEGIS_PLAY_JSON_KEY_DATA'):
        env.pop(name, None)
    subprocess.run(['node', str(ROOT / 'scripts/ci/release-preflight.mjs'), '--sha', identity['sha'],
                    '--package-phase', phase], env=env, check=True, timeout=180)


def producer_files(out, profile):
    files = {'unsigned.aab': out / 'apks/ChromePublic.aab'}
    if profile == 'release':
        files['symbols.zip'] = out / 'android-native-symbols.zip'
    return files


def require_producer_file(path):
    require(path.is_file() and path.resolve() == path and 0 < path.stat().st_size <= archive.MAX_MEMBER,
            'Android compile output is missing, aliased or outside the size limit')


def compile_bundle(plan):
    producer = producer_identity(plan)
    identity = producer['source']
    package_admission(plan, identity)
    chromium, out = producer_output(producer['runId'])
    spool = None
    if os.environ.get('AEGIS_ANDROID_HANDOFF_ROOT'):
        root = signer_inputs.spool_directory(producer['runId']).parent
        signer_inputs.require_handoff_mount(root, readonly=False)
        spool = signer_inputs.create_spool(producer['runId'])
    # The unsigned AAB and symbols must come from this run's empty GN output.
    env = {**os.environ, 'CHROMIUM_ROOT': str(chromium), 'OUT_DIR': str(out),
           'AEGIS_ANDROID_VERSION_NAME': identity['version'], 'AEGIS_ANDROID_VERSION_CODE': identity['build']}
    subprocess.run(['bash', str(ROOT / 'apps/browser/scripts/build-android.sh'), '--app-bundle', plan['profile']],
                   cwd=ROOT, env=env, check=True)
    require(source_identity() == identity, 'Android producer source changed during the build')
    require_producer_output(out, producer['runId'], identity['sha'])
    files = producer_files(out, plan['profile'])
    require_producer_file(files['unsigned.aab'])
    archive.assert_aab(files['unsigned.aab'])
    if 'symbols.zip' in files:
        zip_symbols(out, files['symbols.zip'])
        require_producer_file(files['symbols.zip'])
    digests = {name: archive.sha256(path) for name, path in files.items()}
    if spool is not None:
        for name, path in files.items():
            with path.open('rb') as source, (spool / name).open('xb') as output:
                shutil.copyfileobj(source, output)
            (spool / name).chmod(0o640)
        (spool / '.aegis-producer').write_text(f"{producer['runId']}\n{identity['sha']}\n")
    return {**producer, 'trees': chromium_trees(chromium), 'sha256': digests}


def require_signer_job(job):
    require(job.get('runner_name') == os.environ['AEGIS_ANDROID_SIGNER_RUNNER_NAME']
            and job.get('runner_group_name') == os.environ['AEGIS_ANDROID_SIGNER_RUNNER_GROUP']
            and release.is_id(job.get('runner_group_id')),
            'Android package job does not match the admitted signing VM and runner group')


def require_package_runner(run_id, sha):
    jobs = release._get_jobs(run_id)
    compile_job = release._successful_job({'id': run_id, 'head_sha': sha, 'jobs': jobs}, 'delivery / compile')
    matches = [job for job in jobs if job.get('name') == 'delivery / package']
    require(len(matches) == 1, 'Android package job is missing or ambiguous')
    package_job = matches[0]
    runner_id = compile_job.get('runner_id')
    package_runner_id = package_job.get('runner_id')
    require(release.is_id(package_job.get('id')) and package_job.get('run_id') == run_id
            and package_job.get('run_attempt') == 1 and package_job.get('head_sha') == sha
            and package_job.get('status') == 'in_progress'
            and release.is_id(runner_id) and release.is_id(package_runner_id),
            'Android compile and package job identities are incomplete')
    signer_name = os.environ.get('AEGIS_ANDROID_SIGNER_RUNNER_NAME')
    if signer_name:
        require(runner_id != package_runner_id
                and compile_job.get('runner_name') == os.environ['AEGIS_ANDROID_RELEASE_RUNNER_NAME'],
                'Android compile and package jobs require separate admitted runners')
        require_signer_job(package_job)
    else:
        require(package_runner_id == runner_id, 'Android compile and package jobs must use the same runner')
    return runner_id, package_runner_id


def sign_and_seal(plan, handoff):
    producer = producer_identity(plan, signer=True)
    identity = producer['source']
    admission = package_admission(plan, identity)
    run_id = producer['runId']
    isolated = bool(os.environ.get('AEGIS_ANDROID_SIGNER_RUNNER_NAME'))
    require(isinstance(handoff, dict), 'Invalid Android compile handoff')
    trees = handoff.get('trees')
    if isolated:
        home, _ = signer_assets()
        chromium, spool = None, signer_inputs.spool_directory(run_id)
        signer_inputs.require_handoff_mount(spool.parent, readonly=True)
        keystore = signer_inputs.private_file(home, os.environ['AEGIS_ANDROID_KEYSTORE'], secret=True)
        require(isinstance(trees, dict) and trees.keys() == {'chromium', 'v8'}
                and all(release.is_sha(tree) for tree in trees.values()),
                'Invalid Android compile source trees')
        files = {'unsigned.aab': spool / 'unsigned.aab'}
        if plan['profile'] == 'release':
            files['symbols.zip'] = spool / 'symbols.zip'
    else:
        keystore = Path(os.environ['AEGIS_ANDROID_KEYSTORE'])
        chromium, out = producer_output(run_id)
        trees = chromium_trees(chromium)
        files = producer_files(out, plan['profile'])
        require_producer_output(out, run_id, identity['sha'])
    expected = {**producer, 'trees': trees}
    require(isinstance(handoff, dict) and {key: value for key, value in handoff.items() if key != 'sha256'} == expected,
            'Android compile handoff does not match this run, runner or source')
    digests = handoff.get('sha256')
    require(isinstance(digests, dict) and digests.keys() == files.keys()
            and all(release.is_sha(digest, 64) for digest in digests.values()), 'Invalid Android compile asset digests')
    builder_id, signer_id = require_package_runner(int(run_id), identity['sha'])
    store = release._store()
    require_absent(plan['version'], plan['build'], store, ('vm-handoff', 'package', 'upload-start', 'upload-result'))
    if admission is not None:
        store.require_newer_package_build(plan['version'], plan['build'])
    certificate = verifier.normalize_certificate(os.environ['AEGIS_ANDROID_CERT_SHA256'])
    release_dir = ROOT / '.artifacts/android-delivery'
    release_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='producer-', dir=release_dir) as temp:
        for name, path in files.items():
            staged = Path(temp) / name
            if isolated:
                signer_inputs.copy_spooled_file(spool, name, staged, archive.MAX_MEMBER)
            else:
                require_producer_file(path)
                shutil.copyfile(path, staged)
            require(archive.sha256(staged) == digests[name], 'Android compile asset digest mismatch')
        unsigned = Path(temp) / 'unsigned.aab'
        archive.assert_aab(unsigned)
        verify_bundle_manifest(chromium, unsigned, identity['build'], version_name=identity['version'])
        symbols = Path(temp) / 'symbols.zip' if 'symbols.zip' in files else None
        if symbols is not None:
            archive.assert_symbols(symbols)
        signed = Path(temp) / 'signed.aab'
        authorize_package_source(identity, admission)
        sign_bundle(keystore, unsigned, signed, certificate, os.environ)
        require(source_identity() == identity, 'Android producer source changed before sealing')
        build_provenance = None
        if isolated:
            build_provenance = {'builderRunnerId': builder_id, 'signerRunnerId': signer_id,
                                'trees': trees, 'unsignedAssetSha256': digests}
        return seal_package(plan, identity, signed, symbols, certificate, int(run_id), build_provenance=build_provenance)


def sign_bundle(keystore, unsigned, signed, certificate, signing_env):
    signing = subprocess.run([
        'jarsigner', '-keystore', str(keystore.resolve(strict=True)),
        '-storepass:env', 'AEGIS_ANDROID_STORE_PASSWORD', '-keypass:env', 'AEGIS_ANDROID_KEY_PASSWORD',
        '-signedjar', str(signed), str(unsigned), os.environ['AEGIS_ANDROID_KEY_ALIAS'],
    ], env=signing_env, capture_output=True, timeout=120)
    require(signing.returncode == 0, 'Could not sign the current producer App Bundle with the Android upload key')
    require(verifier.certificate_sha256(signed) == certificate,
            'App Bundle certificate differs from the pinned upload key')


def seal_package(plan, identity, aab, symbols, certificate, run_id, *, build_provenance=None, output=None):
    version, build = plan['version'], plan['build']
    require((version, build) == (identity['version'], identity['build']),
            'Requested versionCode differs from the committed Android source')
    aab_name, symbols_name = archive.asset_names(version, build)
    files = {aab_name: aab}
    if symbols is not None:
        files[symbols_name] = symbols
    require(plan['profile'] != 'release' or symbols is not None, 'A Release package requires native symbols')
    manifest = {'schema': 'aegis-android-manifest-v1', 'repository': REPOSITORY, 'platform': 'android',
                'applicationId': archive.APPLICATION_ID, 'profile': plan['profile'], 'version': version, 'build': build,
                'source': {'sha': identity['sha'], 'tree': identity['tree'], 'dirty': False},
                'details': {'certificateSha256': certificate},
                'assets': []}
    if build_provenance:
        manifest['details']['build'] = build_provenance
    for name, path in files.items():
        manifest['assets'].append({'name': name, 'size': Path(path).stat().st_size, 'sha256': archive.sha256(path)})
    manifest['assets'].sort(key=lambda row: row['name'])
    signature = {'schema': 'aegis-android-signature-v1', 'certificateSha256': certificate,
                 'artifactSha256': next(row['sha256'] for row in manifest['assets'] if row['name'].endswith('.aab'))}
    origin = {'repository': REPOSITORY, 'runId': run_id, 'attempt': 1, 'sourceSha': identity['sha'],
              'sourceTree': identity['tree'], 'runIdLocal': f'android-gh-{run_id}-1'}
    output = output or ROOT / '.artifacts/android-delivery'
    directory = output / 'unpacked'
    digest, origin = archive.seal(directory, manifest, origin, signature, files)
    archive.zip_flat(directory, output / 'package.zip')
    return {'origin': origin, 'profile': plan['profile'], 'version': version, 'build': build,
            'manifestSha256': digest}


def require_absent(version, build, store, kinds):
    key = records.allocation(archive.APPLICATION_ID, version, build)
    for kind in kinds:
        require(store.read(kind, key) is None, 'This versionCode is already recorded; reconcile instead of replaying')


def record_package(pending, artifact, job_id, store, *, plan=None):
    key = records.allocation(archive.APPLICATION_ID, pending['version'], pending['build'])
    payload = {'origin': pending['origin'], 'package_job_id': job_id, 'artifact_id': artifact['id'],
               'artifact_digest': artifact['digest'], 'artifact_name': artifact['name'],
               'version': pending['version'], 'build': pending['build'], 'profile': pending['profile']}
    origin = pending['origin']
    identity = {'sha': origin['sourceSha'], 'tree': origin['sourceTree'],
                'version': pending['version'], 'build': pending['build']}
    admission = package_admission(plan or {}, identity, recording=True)
    if admission is not None:
        require(pending['profile'] == admission['profile'], 'Recorded package profile differs from its admission')
        payload['package_admission'] = admission
    existing = store.read('package', key)
    if existing is not None:
        require(existing == payload, 'Existing package record does not match this sealed artifact')
        return existing
    def authorize_create():
        require(store.read('vm-handoff', key) is None, 'VersionCode is reserved for VM signing')
        authorize_package_source(identity, admission, phase='recording')

    return store.create('package', key, payload, authorize_create=authorize_create)


def register_uploaded_package(plan, store):
    require(plan['operation'] in PACKAGE_OPERATIONS, 'Android receipt requires a packaging operation')
    source = source_identity()
    require(source['sha'] == os.environ['GITHUB_SHA']
            and (source['version'], source['build']) == (plan['version'], plan['build']),
            'Android receipt must match the checked-out producer source and version')
    run_id = int(os.environ['GITHUB_RUN_ID'])
    run = release._get_run(run_id)
    run['jobs'] = release._get_jobs(run_id)
    first_attempt = os.environ['GITHUB_RUN_ATTEMPT'] == '1'
    job = release._package_job(run, run_id, source['sha'], same_run=first_attempt)
    isolated = bool(os.environ.get('AEGIS_ANDROID_SIGNER_RUNNER_NAME'))
    if isolated:
        signer_assets()
        require_signer_job(job)
    artifact_id = int(os.environ['AEGIS_ANDROID_PACKAGE_ARTIFACT_ID'])
    digest = os.environ['AEGIS_ANDROID_PACKAGE_ARTIFACT_DIGEST']
    require(release.is_id(artifact_id) and release.is_sha(digest, 64), 'Missing Android signer artifact evidence')
    name = f'android-package-{run_id}-1'
    artifact = {'id': artifact_id, 'name': name, 'digest': 'sha256:' + digest}
    certificate = verifier.normalize_certificate(os.environ['AEGIS_ANDROID_CERT_SHA256'])
    chromium = None if isolated else Path(os.environ['CHROMIUM_ROOT']).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix='aegis-android-record-', dir=ROOT if isolated else None) as temp:
        bundle = Path(temp) / 'package.zip'
        directory = Path(temp) / 'package'
        release.download_package_artifact(run_id, artifact['id'], bundle, expected_digest=artifact['digest'])
        archive.extract_flat(bundle, directory)
        origin = json.loads((directory / 'package-origin.json').read_bytes())
        require(isinstance(origin, dict) and release.is_sha(origin.get('manifestSha256'), 64)
                and origin == {'repository': REPOSITORY, 'runId': run_id, 'attempt': 1,
                               'sourceSha': source['sha'], 'sourceTree': source['tree'],
                               'runIdLocal': f'android-gh-{run_id}-1', 'manifestSha256': origin['manifestSha256']},
                'Downloaded Android package does not belong to the original producer')
        manifest = archive.verify_package(directory, source['sha'], source['tree'], origin['manifestSha256'])
        require(all(manifest.get(field) == plan[field] for field in ('version', 'build', 'profile')),
                'Downloaded Android package differs from the admitted product')
        aab = directory / archive.asset_names(plan['version'], plan['build'])[0]
        require(verifier.certificate_sha256(aab) == manifest['details']['certificateSha256'] == certificate,
                'Downloaded App Bundle certificate differs from the pinned upload key')
        verify_bundle_manifest(chromium, aab, plan['build'], version_name=plan['version'])
    pending = {'origin': origin, 'profile': manifest['profile'], 'version': manifest['version'], 'build': manifest['build']}
    return record_package(pending, artifact, job['id'], store, plan=plan)


def approved_package(plan, store):
    operation = plan['operation']
    pinned = operation in {'upload', 'distribute', 'submit'}
    if pinned:
        require(plan.get('package_run_id') and plan.get('source_attempt') == '1'
                and release.is_sha(plan.get('manifest_sha256'), 64),
                'An exact first-attempt Android delivery receipt is required')
        run_id = int(plan['package_run_id'])
    else:
        require(operation in {'package-upload', 'draft'} and os.environ.get('GITHUB_RUN_ATTEMPT') == '1',
                'Same-run bundle import requires the original producer attempt')
        run_id = int(os.environ['GITHUB_RUN_ID'])
    key = records.allocation(archive.APPLICATION_ID, plan['version'], plan['build'])
    record = store.read('package', key)
    require(isinstance(record, dict) and all(record.get(field) == plan[field] for field in ('version', 'build', 'profile')),
            'Approved Android package identity is absent or differs from the delivery plan')
    origin = record.get('origin', {})
    require(isinstance(origin, dict) and origin.get('repository') == REPOSITORY
            and origin.get('runId') == run_id and type(origin.get('attempt')) is int and origin['attempt'] == 1
            and origin.get('runIdLocal') == f'android-gh-{run_id}-1'
            and release.is_sha(origin.get('sourceSha')) and release.is_sha(origin.get('sourceTree'))
            and release.is_sha(origin.get('manifestSha256'), 64)
            and release.is_id(record.get('package_job_id')) and release.is_id(record.get('artifact_id'))
            and record.get('artifact_name') == f'android-package-{run_id}-1'
            and isinstance(record.get('artifact_digest'), str)
            and re.fullmatch(r'sha256:[0-9a-f]{64}', record['artifact_digest']) is not None,
            'Android package record does not bind an exact producer and artifact')
    require(origin['sourceSha'] == os.environ['GITHUB_SHA'], 'Package source differs from the admitted workflow source')
    if pinned:
        require(origin['manifestSha256'] == plan['manifest_sha256'], 'Approved Android receipt manifest digest differs')
    return record


def verify_approved_package(plan, package_dir, approved):
    origin = approved['origin']
    directory = Path(package_dir)
    require(json.loads((directory / 'package-origin.json').read_text()) == origin,
            'Extracted Android package origin differs from the approved producer')
    manifest = archive.verify_package(directory, origin['sourceSha'], origin['sourceTree'], origin['manifestSha256'])
    require(all(manifest.get(field) == plan[field] for field in ('version', 'build', 'profile')),
            'Extracted Android package identity differs from the delivery plan')
    return manifest


def import_package(plan, store, destination):
    approved = approved_package(plan, store)
    origin = approved['origin']
    run_id = origin['runId']
    run = release._get_run(run_id)
    same_run = str(run_id) == os.environ['GITHUB_RUN_ID']
    run['jobs'] = release._get_jobs(run_id)
    job = release._package_job(run, run_id, origin['sourceSha'], same_run=same_run)
    require(job['id'] == approved['package_job_id'], 'Android package job differs from the approved producer')
    commit = release._api(f"git/commits/{origin['sourceSha']}")
    require(commit.get('sha') == origin['sourceSha'] and commit.get('tree', {}).get('sha') == origin['sourceTree'],
            'Approved Android producer tree differs from GitHub')
    destination = Path(destination)
    bundle = destination.parent / 'imported.zip'
    release.download_package_artifact(run_id, approved['artifact_id'], bundle, expected_digest=approved['artifact_digest'])
    archive.extract_flat(bundle, destination)
    return verify_approved_package(plan, destination, approved)


def validate_query(plan):
    require(plan.get('operation') in {'status-query', 'status-wait', 'status-release-wait'},
            'Query admission only accepts a read-only status operation')
    receipt.require_version_code(plan.get('version'), plan.get('build'))
    require(plan.get('destination') == 'play-internal' and not plan.get('track') and not plan.get('tag'),
            'Status cannot select a track, tag, or mutation')


def emit_receipt(record, upload_run_id=None):
    origin = record['origin']
    packaged = origin['runId']
    upload = upload_run_id is not None
    target = receipt.encode(record['profile'], record['version'], record['build'], packaged,
                            upload_run_id if upload else packaged, origin['attempt'], origin['manifestSha256'], draft=upload)
    path = os.environ.get('GITHUB_STEP_SUMMARY')
    if path:
        with Path(path).open('a') as output:
            output.write(f'\n### Android delivery receipt\n\n`{target}`\n')
    else:
        print(target)


def play_stage(plan, package_dir, client, store):
    version, build = plan['version'], plan['build']
    code = receipt.require_version_code(version, build)
    key = records.allocation(archive.APPLICATION_ID, version, build)
    approved = approved_package(plan, store)
    verify_approved_package(plan, package_dir, approved)
    origin = approved['origin']
    source = {'source': {'sha': origin['sourceSha'], 'tree': origin['sourceTree']}}

    def authorize_write():
        release._assert_current_release_source(source)

    if plan['operation'] in {'package-upload', 'upload'}:
        require(os.environ.get('GITHUB_RUN_ATTEMPT') == '1', 'Play upload requires the first workflow attempt')
        upload_run_id = int(os.environ['GITHUB_RUN_ID'])
        require_absent(version, build, store, ('upload-start', 'upload-result'))
        intent = play.draft_intent(version, build, plan['profile'], origin['manifestSha256'], plan['track'])
        client.check_test_track(code, plan['track'], authorize_write=authorize_write)
        store.create('upload-start', key, intent, authorize_create=authorize_write)
        result = client.upload_draft(Path(package_dir) / archive.asset_names(version, build)[0], code, plan['track'],
                                     authorize_write=authorize_write)
        store.create('upload-result', key, {'intent': intent, 'result': result,
                                          'uploadRunId': upload_run_id, 'uploadRunAttempt': 1})
        emit_receipt(approved, upload_run_id)
        return result
    require(plan['operation'] in {'distribute', 'submit'}, 'Unsupported Play stage')
    receipt_run = plan.get('upload_run_id')
    terminal = store.read('upload-result', key)
    require(isinstance(terminal, dict) and receipt_run and receipt_run == str(terminal.get('uploadRunId')),
            'Track changes require a receipt for the recorded Play upload')
    release.verify_play_upload(plan, origin, store.read('upload-start', key), terminal,
                               release.load_upload_run(terminal))
    if plan['operation'] == 'distribute':
        status = 'inProgress' if plan['user_fraction'] else 'completed'
        upload_result = terminal['result']
        snapshots = upload_result.get('trackVersionCodes')
        if snapshots is None:
            original = upload_result.get('retainedVersionCodes', [str(code)])
            snapshots = {upload_result['track']: [item for item in original if item != str(code)]}
        require(isinstance(snapshots, dict) and not set(snapshots) - {'internal', 'beta'},
                'Recorded Play test track snapshots are invalid')
        existing = snapshots.get(plan['track'], [])
        require(isinstance(existing, list) and all(isinstance(item, str) and receipt.CODE.fullmatch(item)
                and int(item) <= receipt.MAX_CODE for item in existing),
                'Recorded Play test track version codes are invalid')
        pending_codes = sorted(set(existing + [str(code)]), key=int)
        return client.update_track(code, plan['track'], status, plan['user_fraction'],
                                   authorize_write=authorize_write, pending_codes=pending_codes,
                                   expected_existing=existing, upload_track=upload_result['track'])
    return client.update_track(code, 'production', 'completed', '', authorize_write=authorize_write)


def main():
    command = sys_argv()
    value = plan_from_env()
    if command == 'check-new-package':
        require(value['operation'] in PACKAGE_OPERATIONS, 'Unused-version admission requires a new package')
        if value.get('package_source_sha'):
            identity = source_identity()
            require((identity['sha'], identity['version'], identity['build']) ==
                    (value['package_source_sha'], value['version'], value['build']),
                    'Pinned Android version and build must match the committed package metadata')
        store = release._store()
        require_absent(value['version'], value['build'], store, ('vm-handoff', 'package', 'upload-start', 'upload-result'))
        if value.get('package_source_sha'):
            store.require_newer_package_build(value['version'], value['build'])
        return
    if command == 'validate-query':
        validate_query(value)
        return
    if command == 'compile':
        handoff = compile_bundle(value)
        with Path(os.environ['GITHUB_OUTPUT']).open('a') as outputs:
            outputs.write('handoff=' + json.dumps(handoff, separators=(',', ':')) + '\n')
        return
    if command == 'verify-signer':
        home, _ = signer_assets()
        run_id = int(os.environ['GITHUB_RUN_ID'])
        require_package_runner(run_id, os.environ['GITHUB_SHA'])
        signer_inputs.require_handoff_mount(signer_inputs.spool_directory(run_id).parent, readonly=True)
        signer_inputs.private_file(home, os.environ['AEGIS_ANDROID_KEYSTORE'], secret=True)
        return
    if command == 'package':
        sign_and_seal(value, json.loads(os.environ['AEGIS_ANDROID_COMPILE_HANDOFF']))
        return
    if command == 'retire-producer-output':
        retire_producer_output(value)
        return
    if command == 'record-package':
        record = register_uploaded_package(value, release._store())
        emit_receipt(record)
        return
    if command == 'import':
        import_package(value, release._store(), ROOT / '.artifacts/android-delivery/unpacked')
        return
    if command == 'play-stage':
        key = json.loads(os.environ['AEGIS_PLAY_JSON_KEY_DATA'])
        token = play.access_token(key, play.urllib_transport, int(__import__('time').time()))
        client = play.Play(play.urllib_transport, token)
        play_stage(value, ROOT / '.artifacts/android-delivery/unpacked', client, release._store())
        return
    require(command == 'stage', 'Unknown Android delivery command')
    stage_draft(value, ROOT / '.artifacts/android-delivery/unpacked')


def stage_draft(plan, package_dir):
    require(plan.get('operation') == 'draft' and plan.get('destination') == 'github-draft',
            'Draft stage requires a GitHub Draft destination')
    approved = approved_package(plan, release._store())
    manifest = verify_approved_package(plan, package_dir, approved)
    assets = {row['name']: row['sha256'] for row in manifest['assets']}
    origin = approved['origin']
    source = {'source': {'sha': origin['sourceSha'], 'tree': origin['sourceTree']}}
    tag = plan['tag']
    head = git_output('rev-parse', 'HEAD')
    require(head == origin['sourceSha'], 'Candidate Draft checkout differs from the approved producer')
    release.require_candidate_tag_source(tag, head)
    existing = release._release_by_tag(tag)
    if existing is None:
        release._assert_current_release_source(source)
        release.require_candidate_tag_source(tag, head)
        existing = release._api('releases', {'tag_name': tag, 'target_commitish': head, 'name': tag,
                                            'body': 'Aegis Android candidate draft\n', 'draft': True,
                                            'prerelease': True, 'make_latest': 'false'})
    require(is_draft(existing, tag), 'Candidate release is no longer a draft for this tag')
    release_id = existing['id']

    def read_draft(*, complete=False):
        release.require_candidate_tag_source(tag, head)
        fresh = release._api(f'releases/{release_id}')
        require(is_draft(fresh, tag) and fresh['id'] == release_id,
                'Candidate release is no longer the same draft for this tag')
        release._verify_release_assets({'assets': assets}, fresh, complete=complete)
        return fresh

    for row in manifest['assets']:
        release._assert_current_release_source(source)
        current = read_draft()
        if row['name'] not in {item['name'] for item in current['assets']}:
            release._upload_asset_once(release_id, {**row, 'path': str(Path(package_dir) / row['name'])})
    read_draft(complete=True)
    proof_dir = ROOT / '.artifacts/release/android' / plan['build']
    proof_dir.mkdir(parents=True, exist_ok=True)
    proof = {'tag': tag, 'releaseId': release_id, 'draft': True, 'sha': head,
             'assets': assets}
    (proof_dir / 'github-draft.json').write_text(json.dumps(proof, indent=2, sort_keys=True) + '\n')



def is_draft(release_row, tag):
    return (isinstance(release_row, dict) and release_row.get('draft') is True
            and release_row.get('prerelease') is True and release_row.get('tag_name') == tag
            and release.is_id(release_row.get('id')))


def sys_argv():
    import sys
    require(len(sys.argv) == 2, 'Usage: android-delivery.py check-new-package|compile|verify-signer|package|record-package|retire-producer-output|import|play-stage|stage|validate-query')
    return sys.argv[1]


if __name__ == '__main__':
    try:
        main()
    except (KeyError, OSError, ValueError, subprocess.SubprocessError, ET.ParseError, json.JSONDecodeError) as error:
        raise SystemExit(str(error)) from error
