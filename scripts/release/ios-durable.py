#!/usr/bin/env python3
"""Aegis adapter for permanent allocation, package and upload records."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess

from product_delivery import GitHub, Records, allocation

REPOSITORY = 'gcsagroup/aegis-browser'
REPOSITORY_ID = 1348409663
APPLICATION = '6827988433'


def records():
    return Records(GitHub(REPOSITORY), REPOSITORY_ID, APPLICATION)


def key(version, build):
    return allocation(APPLICATION, version, build)


def source():
    return {name: subprocess.check_output(['git', 'rev-parse', ref], text=True).strip()
            for name, ref in [('sha', 'HEAD'), ('tree', 'HEAD^{tree}')]}


def jobs(api, run_id, attempt):
    result = []
    for page in range(1, 101):
        rows = api.request(f'actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100&page={page}')
        result.extend(rows['jobs'])
        if len(rows['jobs']) < 100:
            if len(result) != rows['total_count']:
                raise ValueError('Incomplete job inventory')
            return result
    raise ValueError('Job inventory exceeds limit')


def producer(api, run_id, attempt, sha):
    run = api.request(f'actions/runs/{run_id}/attempts/{attempt}')
    if (run['id'] != run_id or run['run_attempt'] != attempt or run['head_sha'] != sha
            or run['repository']['id'] != REPOSITORY_ID or run['head_repository']['id'] != REPOSITORY_ID
            or run['path'] not in {'.github/workflows/ios-delivery.yml', '.github/workflows/ios-delivery-full.yml'}
            or run['event'] not in {'workflow_dispatch', 'push'}):
        raise ValueError('Package producer run differs')
    matches = [row for row in jobs(api, run_id, attempt)
               if row['name'] == 'ios-package' or row['name'].endswith(' / ios-package')]
    if (len(matches) != 1 or matches[0]['status'] != 'completed' or matches[0]['conclusion'] != 'success'
            or matches[0]['head_sha'] != sha or matches[0]['run_id'] != run_id
            or matches[0]['run_attempt'] != attempt or type(matches[0]['id']) is not int):
        raise ValueError('Original package job was not successful')
    return matches[0]


def seal(directory, environment):
    manifest = json.loads((directory / 'ios-manifest.json').read_text())
    origin = json.loads((directory / 'package-origin.json').read_text())
    spec = importlib.util.spec_from_file_location('seal_transport', Path(__file__).with_name('artifact-transport.py'))
    transport = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(transport)
    transport.verify_package(directory, origin['sourceSha'], origin['sourceTree'], origin['manifestSha256'])
    if (origin.get('repository') != REPOSITORY or
            source() != dict(sha=origin['sourceSha'], tree=origin['sourceTree'])):
        raise ValueError('Sealing source differs from the exact package source')
    store = records()
    original = producer(store.api, origin['runId'], origin['attempt'], origin['sourceSha'])
    artifacts = store.api.request(f"actions/runs/{origin['runId']}/artifacts?per_page=100")
    names = {f"ios-delivery-{origin['runId']}-{origin['attempt']}",
             f"ios-package-{origin['runId']}-{origin['attempt']}"}
    rows = [row for row in artifacts['artifacts'] if row['name'] in names and not row['expired']]
    if (artifacts['total_count'] > 100 or len(rows) != 1
            or type(rows[0].get('id')) is not int or rows[0]['id'] <= 0
            or re.fullmatch(r'sha256:[0-9a-f]{64}', rows[0].get('digest', '')) is None):
        raise ValueError('Exact immutable package artifact unavailable')
    payload = dict(origin=origin, package_job_id=original['id'], artifact_id=rows[0]['id'],
                   artifact_digest=rows[0]['digest'], artifact_name=rows[0]['name'],
                   version=manifest['version'], build=manifest['build'], profile=manifest['profile'])
    budget = key(manifest['version'], manifest['build'])
    if environment.get('GITHUB_ACTIONS') == 'true':
        expected = {'version': environment['RELEASE_VERSION'], 'build': environment['RELEASE_BUILD'],
                    'profile': environment['RELEASE_PROFILE']}
        if (any(manifest[name] != value for name, value in expected.items())
                or origin['runId'] != int(environment['GITHUB_RUN_ID'])
                or origin['attempt'] != int(environment['GITHUB_RUN_ATTEMPT'])
                or origin['manifestSha256'] != environment['RELEASE_MANIFEST_SHA256']):
            raise ValueError('Sealing request differs from this workflow allocation')
    from ios_manual_delivery import SCHEMA, seal_key
    start = store.read('export-start', budget)
    if start is not None and start.get('schema') == SCHEMA:
        owner = store.read('archive-recovery', budget) or start
        manual = store.read('manual-sealed', seal_key(budget, owner['run_id'], owner['attempt']))
        if (owner.get('kind') != 'standard' or manual is None or manual.get('archive') != owner
                or manual.get('manifestSha256') != origin['manifestSha256']):
            raise ValueError('Public artifact differs from the original manual delivery seal')
        start = owner
    if (start is None or start['source'] != dict(sha=origin['sourceSha'], tree=origin['sourceTree'])
            or start['profile'] != manifest['profile'] or start['run_id'] != str(origin['runId'])
            or start['attempt'] != str(origin['attempt'])):
        raise ValueError('Package has no matching export allocation')
    store.create('package', budget, payload)


def private_upload_snapshot(path, delivery, sealed, recovery):
    if path is None:
        raise ValueError('Enrolled upload result requires the private uploaded IPA snapshot')
    runner_temp = recovery.private(Path(os.environ['RUNNER_TEMP']).resolve(strict=True), confined=True)
    name = f'Aegis-{delivery.profile}-{delivery.version}-{delivery.build}-ios.ipa'
    prefix = f"aegis-ios-asc-{os.environ['RELEASE_RUN_ID']}-"
    if (runner_temp.stat().st_mode & 0o022 or path.parent.parent != runner_temp
            or re.fullmatch(re.escape(prefix) + r'[a-z0-9_-]+', path.parent.name) is None
            or path.name != name or sealed['ipa']['name'] != name):
        raise ValueError("Uploaded IPA must be the formal snapshot in this job's private temporary directory")
    recovery.private(path.parent)
    snapshot = recovery.private(path, file=True)
    if snapshot.stat().st_nlink != 1:
        raise ValueError('Uploaded IPA snapshot must be a private copy')
    return snapshot


def manual_delivery_writer(store, budget, directory, intent, *, operation, uploaded_ipa, action=None):
    from ios_manual_delivery import SCHEMA, RECOVERY, PRIMARY
    enrolled = (store.read('export-start', budget) or {}).get('schema') == SCHEMA
    enabled = os.environ.get('RELEASE_RECOVERABLE') == 'true'
    if enabled != enrolled:
        raise ValueError('Use Recover delivery for this manual package; reconcile existing upload state')
    if not enabled:
        if uploaded_ipa is not None:
            raise ValueError('An uploaded IPA snapshot is only used for enrolled upload results')
        return None
    if action is None:
        spec = importlib.util.spec_from_file_location('ios_beta_action', Path(__file__).with_name('ios-action.py'))
        action = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(action)
    delivery = action.recoverable_delivery(store)
    _, owner = delivery.owners()
    recovering = bool(delivery.original_run)
    delivery.workflow(delivery.run_id, RECOVERY if recovering else PRIMARY, 'in_progress')
    params = action.manual_upload_parameters(delivery, unstarted=False)
    sealed = delivery.sealed(owner)
    if (directory != action.directory() or delivery.key != budget or intent.get('parameters') != params
            or sealed is None or sealed.get('archive') != owner or intent['manifestSha256'] != sealed['manifestSha256']):
        raise ValueError('Manual delivery upload does not identify the sealed package and current writer')
    if operation == 'upload-result':
        ipa = private_upload_snapshot(uploaded_ipa, delivery, sealed, action.recovery)
    else:
        ipa = action.recovery.private(directory / sealed['ipa']['name'], file=True)
    expected_digest = sealed['ipa']['sha256']
    if intent['parameters']['ipaSha256'] != expected_digest or action.transport.digest(ipa) != expected_digest:
        raise ValueError('Manual delivery upload IPA differs from the sealed digest')
    return delivery, owner, sealed, action


def main(*, action=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['export-start', 'seal', 'upload-start', 'upload-authorize',
                                               'upload-check-local', 'upload-result', 'upload-check'])
    parser.add_argument('--directory', type=Path)
    parser.add_argument('--version')
    parser.add_argument('--build')
    parser.add_argument('--profile')
    parser.add_argument('--local-proof')
    parser.add_argument('--uploaded-ipa', type=Path)
    args = parser.parse_args()
    if args.uploaded_ipa is not None and args.operation != 'upload-result':
        parser.error('--uploaded-ipa is only valid for upload-result')
    if args.operation == 'upload-check-local':
        from ios_manual_delivery import check_local_transfer
        proof = json.loads(args.local_proof or '{}')
        if (not isinstance(proof, dict) or set(proof) != {'host_sha256', 'original_archive', 'original_directory'}
                or (proof['original_archive'] is None) != (proof['original_directory'] is None)):
            raise ValueError('Missing final local transfer proof')
        check_local_transfer(proof['host_sha256'], proof['original_archive'], expected_directory=proof['original_directory'])
        return
    if args.operation == 'seal':
        seal(args.directory, os.environ)
        return
    store = records()
    if args.operation == 'export-start':
        store.create('export-start', key(args.version, args.build),
                     dict(source=source(), profile=args.profile, run_id=os.environ.get('GITHUB_RUN_ID'),
                          attempt=os.environ.get('GITHUB_RUN_ATTEMPT')))
        return
    manifest = json.loads((args.directory / 'ios-manifest.json').read_text())
    budget = key(manifest['version'], manifest['build'])
    started = args.operation in {'upload-start', 'upload-authorize'}
    filename = 'apple-upload-started.json' if started else 'apple-upload-result.json'
    value = json.loads((args.directory / filename).read_text())
    if started:
        value = {name: item for name, item in value.items() if name not in {'startedAt', 'outcome'}}
    if args.operation in {'upload-result', 'upload-check'}:
        if store.read('upload-start', budget) != value['intent']:
            raise ValueError('Upload terminal differs from permanent intent')
    intent = value['intent'] if args.operation in {'upload-result', 'upload-check'} else value
    if (intent.get('manifestSha256') != hashlib.sha256((args.directory / 'ios-manifest.json').read_bytes()).hexdigest()
            or any(intent.get(name) != manifest.get(name)
                   for name in ['platform', 'applicationId', 'version', 'build', 'profile', 'format'])):
        raise ValueError('Upload record does not identify this package')
    if args.operation == 'upload-check':
        if store.read('upload-result', budget) != value:
            raise ValueError('Permanent upload terminal unavailable; reconcile read-only')
        return
    if args.operation == 'upload-authorize' and (
            store.read('upload-start', budget) != intent or store.read('upload-result', budget) is not None):
        raise ValueError('No unresolved permanent intent for this transfer')
    writer = manual_delivery_writer(store, budget, args.directory, intent, operation=args.operation,
                                    uploaded_ipa=args.uploaded_ipa, action=action)
    if args.operation == 'upload-authorize':
        if writer is None:
            raise ValueError('Final transfer authorization requires an enrolled manual package')
        delivery, owner, sealed, action = writer
        action.require_manual_package_locator(delivery, owner, sealed)
        original, current = delivery.owners()
        if current != owner:
            raise ValueError('Manual delivery owner changed before transfer')
        delivery.check_replaced_export(original, owner)
        relative = str(delivery.attempt(original).relative_to(delivery.root)) if original != owner else None
        from ios_manual_delivery import check_local_transfer
        identity = check_local_transfer(owner['host_sha256'], relative) if relative is not None else None
        print(json.dumps(dict(host_sha256=owner['host_sha256'], original_archive=relative, original_directory=identity)))
    elif writer and args.operation == 'upload-start':
        delivery, owner, sealed, action = writer
        recovering = bool(delivery.original_run)

        def require_upload_start():
            action.require_manual_package_locator(delivery, owner, sealed)
            delivery.assert_current(owner, recovering=recovering)

        require_upload_start()
        store.create(args.operation, budget, value, before_ref=require_upload_start)
        from ios_manual_delivery import RECOVERY, PRIMARY
        delivery.workflow(delivery.run_id, RECOVERY if recovering else PRIMARY, 'in_progress')
        original, current = delivery.owners()
        if current != owner:
            raise ValueError('Manual delivery owner changed after intent; reconcile without sending')
        delivery.check_replaced_export(original, owner)
    else:
        store.create(args.operation, budget, value)


if __name__ == '__main__':
    main()
