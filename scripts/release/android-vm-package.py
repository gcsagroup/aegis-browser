#!/usr/bin/env python3
"""Record an unsigned Actions build, or seal it inside the operator's signing VM."""
import argparse
import fcntl
import getpass
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile

spec = importlib.util.spec_from_file_location('delivery', Path(__file__).with_name('android-delivery.py'))
delivery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delivery)
archive, api, inputs = delivery.archive, delivery.release, delivery.signer_inputs
require = delivery.require
SIMPLE = '.github/workflows/android-delivery.yml'


def digest_record(value):
    return hashlib.sha256(delivery.records.canonical(value).encode()).hexdigest()


def handoff_record(plan, identity, candidate, handoff, run_id, builder):
    require(plan.get('signing_route') == 'operator-vm' and plan['operation'] == 'package'
            and plan['profile'] == 'alpha' and plan['destination'] == 'artifacts'
            and plan['package_source_sha'] == identity['sha']
            and (plan['version'], plan['build']) == (identity['version'], identity['build']),
            'Expected a pinned Alpha package-only VM handoff')
    require(api.is_id(builder.get('runner_id')) and builder['runner_name'] == os.environ['AEGIS_ANDROID_RELEASE_RUNNER_NAME'],
            'Unexpected Android compiler runner')
    trees, digests = handoff['trees'], handoff['sha256']
    require(set(trees) == {'chromium', 'v8'} and all(api.is_sha(tree) for tree in trees.values())
            and set(digests) == {'unsigned.aab'} and api.is_sha(digests['unsigned.aab'], 64),
            'Invalid Android VM handoff tree or digest')
    require(handoff == {'repository': archive.REPOSITORY, 'runId': str(run_id), 'attempt': '1',
                        'runner': builder['runner_name'], 'source': identity, 'operation': 'package',
                        'profile': 'alpha', 'trees': trees, 'sha256': digests},
            'Unsigned Android handoff belongs to another source, product or run')
    return {'schema': 'aegis-android-vm-handoff-v1', 'version': identity['version'], 'build': identity['build'],
            'admission': candidate, 'plan': plan, 'producer': handoff, 'builderJobId': builder['id'],
            'builderRunnerId': builder['runner_id']}


def allocation(identity):
    return delivery.records.allocation(archive.APPLICATION_ID, identity['version'], identity['build'])


def record_handoff():
    plan = delivery.plan_from_env()
    identity = delivery.source_identity()
    candidate = delivery.package_admission(plan, identity)
    run_id = int(os.environ['GITHUB_RUN_ID'])
    builder = api._successful_job({'id': run_id, 'head_sha': identity['sha'], 'jobs': api._get_jobs(run_id)},
                                  'delivery / compile')
    record = handoff_record(plan, identity, candidate, json.loads(os.environ['AEGIS_ANDROID_COMPILE_HANDOFF']),
                            run_id, builder)
    store = api._store()
    delivery.require_absent(plan['version'], plan['build'], store, ('package', 'upload-start', 'upload-result'))
    store.require_newer_package_build(plan['version'], plan['build'])
    store.create('vm-handoff', allocation(identity), record,
                 authorize_create=lambda: delivery.authorize_package_source(identity, candidate))
    with Path('vm-handoff.sha256').open('x') as output:
        print(digest_record(record), file=output)


def verify_handoff_artifact(run_id, record):
    name = f'android-vm-handoff-{run_id}-1'
    rows = api._api_items(f'actions/runs/{run_id}/artifacts?per_page=100', 'artifacts')
    matches = [row for row in rows if row['name'] == name]
    require(len(matches) == 1, 'Missing or ambiguous VM handoff artifact')
    row = matches[0]
    require(api._exact_artifact(row, row['id'], name, row['digest']) and 0 < row['size_in_bytes'] <= 4096,
            'Invalid VM handoff artifact identity or size')
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / 'handoff.zip'
        api._download_actions_artifact_zip(row['id'], path)
        require(path.stat().st_size <= 4096 and 'sha256:' + archive.sha256(path) == row['digest'],
                'VM handoff artifact digest differs')
        with zipfile.ZipFile(path) as zipped:
            items = zipped.infolist()
            require(len(items) == 1 and items[0].filename == 'vm-handoff.sha256' and items[0].file_size == 65
                    and zipped.read(items[0]) == (digest_record(record) + '\n').encode(),
                    'Actions handoff and VM allocation differ')


def read_handoff(run_id, identity):
    run = api._api(f'actions/runs/{run_id}')
    require(api._run_identity(run, run_id, identity['sha'], SIMPLE)
            and run['actor']['type'] == 'User' and run['triggering_actor']['id'] == run['actor']['id'],
            'Expected a successful first-attempt upstream Simple dispatch by the original operator')
    run['jobs'] = api._get_jobs(run_id)
    builder = api._successful_job(run, 'delivery / compile')
    api._successful_job(run, 'delivery / vm-handoff')
    store = api._store()
    record = store.read('vm-handoff', allocation(identity))
    require(isinstance(record, dict) and record == handoff_record(record['plan'], identity, record['admission'],
            record['producer'], run_id, builder), 'VM handoff allocation does not match the compiled source')
    verify_handoff_artifact(run_id, record)
    delivery.require_absent(identity['version'], identity['build'], store, ('package', 'upload-start', 'upload-result'))
    return run, record


def authorize_vm(run, record, identity):
    # Reconstruct the original dispatch context from authenticated API data. The
    # preflight reads the live run, admin grant, checks, protected main and revocations again.
    env = {'GITHUB_REPOSITORY': archive.REPOSITORY, 'GITHUB_REPOSITORY_ID': str(api.REPOSITORY_ID),
           'GITHUB_ACTIONS': 'true', 'GITHUB_EVENT_NAME': run['event'], 'GITHUB_SHA': run['head_sha'],
           'GITHUB_WORKFLOW_SHA': run['head_sha'], 'GITHUB_REF': 'refs/heads/' + run['head_branch'],
           'GITHUB_RUN_ATTEMPT': str(run['run_attempt']), 'GITHUB_RUN_ID': str(run['id']),
           'GITHUB_ACTOR': run['actor']['login'], 'GITHUB_ACTOR_ID': str(run['actor']['id']),
           'GITHUB_TRIGGERING_ACTOR': run['triggering_actor']['login'], 'ANDROID_DELIVERY_MODE': 'simple',
           'ANDROID_DELIVERY_PLAN': json.dumps(record['plan']), 'RELEASE_DESTINATION': 'artifacts',
           'AEGIS_ANDROID_PACKAGE_ADMISSION': json.dumps(record['admission']),
           'AEGIS_ANDROID_RELEASE_ENABLED': api._api('actions/variables/AEGIS_ANDROID_RELEASE_ENABLED')['value']}
    # This CLI runs a single operation in a dedicated process.
    os.environ.update(env)
    delivery.package_admission(record['plan'], identity)
    delivery.authorize_package_source(identity, record['admission'])


def verify_sealed(directory, identity, record, certificate, jar):
    receipt = json.loads((directory / 'receipt.json').read_text())
    package = directory / 'package.zip'
    require(receipt.get('schema') == 'aegis-android-vm-receipt-v1'
            and (receipt.get('version'), receipt.get('build'), receipt.get('profile')) ==
                (identity['version'], identity['build'], 'alpha')
            and receipt.get('packageSha256') == archive.sha256(package)
            and receipt.get('handoff') == record and receipt.get('handoffSha256') == digest_record(record), 'Sealed VM receipt or package differs')
    with tempfile.TemporaryDirectory(dir=directory.parent) as temp:
        unpacked = Path(temp) / 'unpacked'
        archive.extract_flat(package, unpacked)
        manifest = archive.verify_package(unpacked, identity['sha'], identity['tree'], receipt['manifestSha256'])
        aab_name, _ = archive.asset_names(identity['version'], identity['build'])
        aab = unpacked / aab_name
        require(manifest['profile'] == 'alpha' and manifest['version'] == identity['version']
                and manifest['build'] == identity['build'] and manifest['details']['build'] == record
                and receipt['artifactSha256'] == archive.sha256(aab)
                and manifest['details']['certificateSha256'] == receipt['certificateSha256'] == certificate
                and delivery.verifier.certificate_sha256(aab) == certificate,
                'Sealed VM package identity, signature or provenance differs')
        origin = json.loads((unpacked / 'package-origin.json').read_text())
        expected_origin = {'repository': archive.REPOSITORY, 'sourceSha': identity['sha'],
                           'sourceTree': identity['tree'], 'runId': record['admission']['runId'],
                           'attempt': 1, 'manifestSha256': receipt['manifestSha256'],
                           'runIdLocal': f"android-gh-{record['admission']['runId']}-1"}
        require(origin == expected_origin and receipt['origin'] == origin, 'VM package origin differs')
        delivery.verify_manifest_with_jar(jar, aab, identity['build'], identity['version'])
    return receipt


def sync_path(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def package_vm(run_id):
    require(not os.environ.get('GITHUB_ACTIONS'), 'Start VM signing from the operator session')
    os.umask(0o077)
    home = inputs.private_home(delivery.ROOT)
    jar = inputs.private_file(home, home / 'tools/bundletool.jar')
    require(archive.sha256(jar) == os.environ['AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256'], 'VM bundletool digest differs')
    certificate = delivery.verifier.normalize_certificate(os.environ['AEGIS_ANDROID_CERT_SHA256'])
    identity = delivery.source_identity()
    vault = home / 'sealed-alpha'
    vault.mkdir(mode=0o700, exist_ok=True)
    require(vault.resolve(strict=True) == vault and vault.stat().st_dev == home.stat().st_dev
            and vault.stat().st_uid == os.geteuid() and vault.stat().st_mode & 0o077 == 0,
            'Alpha vault must be private guest storage')
    final = vault / identity['build']
    with (vault / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        require(not final.is_symlink(), 'Invalid VM vault entry')
        if final.exists():
            # Re-read the local seal even after Actions artifact expiry; this branch never signs.
            retained = json.loads((final / 'receipt.json').read_text())['handoff']
            require(retained['admission']['runId'] == run_id and retained['producer']['source'] == identity,
                    'Sealed VM allocation belongs to another run or checkout')
            return verify_sealed(final, identity, retained, certificate, jar)
        run, record = read_handoff(run_id, identity)
        spool = inputs.spool_directory(run_id)
        inputs.require_handoff_mount(spool.parent, readonly=True)
        with tempfile.TemporaryDirectory(dir=vault) as temp:
            work = Path(temp)
            unsigned = work / 'unsigned.aab'
            inputs.copy_spooled_file(spool, 'unsigned.aab', unsigned, archive.MAX_MEMBER)
            require(archive.sha256(unsigned) == record['producer']['sha256']['unsigned.aab'], 'Unsigned AAB digest differs')
            archive.assert_aab(unsigned)
            with zipfile.ZipFile(unsigned) as bundle:
                require(not any(re.fullmatch(r'META-INF/(?:[^/]+\.(?:SF|RSA|DSA|EC)|SIG-[^/]+)', name, re.I)
                                for name in bundle.namelist()), 'Expected an unsigned producer AAB')
            delivery.verify_manifest_with_jar(jar, unsigned, identity['build'], identity['version'])
            key = inputs.private_file(home, os.environ['AEGIS_ANDROID_KEYSTORE'], secret=True)
            require(sys.stdin.isatty(), 'Enter key passwords in the private VM terminal')
            passwords = {name: getpass.getpass(prompt) for name, prompt in
                         [('AEGIS_ANDROID_STORE_PASSWORD', 'Keystore password: '),
                          ('AEGIS_ANDROID_KEY_PASSWORD', 'Key password: ')]}
            authorize_vm(run, record, identity)
            signed = work / 'signed.aab'
            signing_env = {k: os.environ[k] for k in ('PATH', 'HOME', 'JAVA_HOME') if k in os.environ}
            delivery.sign_bundle(key, unsigned, signed, certificate, {**signing_env, **passwords})
            sealed = delivery.seal_package(record['plan'], identity, signed, None, certificate, run_id,
                                           build_provenance=record, output=work)
            staged = work / 'sealed'
            staged.mkdir()
            package = (work / 'package.zip').rename(staged / 'package.zip')
            receipt = {**sealed, 'handoff': record, 'schema': 'aegis-android-vm-receipt-v1', 'handoffSha256': digest_record(record),
                       'packageSha256': archive.sha256(package), 'artifactSha256': archive.sha256(signed),
                       'certificateSha256': certificate}
            (staged / 'receipt.json').write_text(json.dumps(receipt, sort_keys=True, indent=2) + '\n')
            verify_sealed(staged, identity, record, certificate, jar)
            require(delivery.source_identity() == identity, 'Signer checkout changed during packaging')
            authorize_vm(run, record, identity)
            for entry in (package, staged / 'receipt.json', staged):
                sync_path(entry)
            staged.rename(final)
            sync_path(vault)
            return receipt


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('handoff')
    commands.add_parser('seal').add_argument('--run-id', type=int, required=True)
    args = parser.parse_args()
    try:
        if args.command == 'handoff':
            record_handoff()
        else:
            require(api.is_id(args.run_id), 'Invalid Actions run ID')
            print(json.dumps(package_vm(args.run_id), sort_keys=True))
    except (KeyError, ValueError, OSError, zipfile.BadZipFile) as error:
        raise SystemExit(str(error)) from error
