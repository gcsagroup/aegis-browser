"""Create-only recovery for the protected, manually signed internal TestFlight Beta."""
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets

from product_delivery import allocation

SCHEMA = 'ios-internal-beta-v1'
UPLOAD_STEP = 'Upload private Beta inside the store environment'
WORKFLOWS = {'.github/workflows/ios-delivery.yml', '.github/workflows/ios-delivery-full.yml'}
PRIMARY = 'Package and upload'
RECOVERY = '恢复内测 Beta'
TRANSFER_JOBS = {'store', 'upload-new', 'private-alpha', 'private-alpha-package', 'private-alpha-store'}


def job_name(job):
    return job['name'].rsplit(' / ', 1)[-1]


def never_uploaded(jobs, *, sealed=False):
    """The caller has already verified a complete terminal job inventory."""
    for job in jobs:
        steps = job['steps']
        name = job_name(job)
        if name in TRANSFER_JOBS and (job['conclusion'] != 'skipped' or steps):
            return False
        if name == 'private-beta-store':
            if job['conclusion'] == 'skipped' and not steps:
                continue
            transfer = [step['conclusion'] for step in steps if step['name'] == UPLOAD_STEP]
            # Enrolled sealed uploads write intent before transport. For those
            # attempts the caller also verifies the permanent journal is empty.
            if transfer != ['skipped'] and not (sealed and transfer in (['failure'], ['cancelled'])):
                return False
        if name == 'ios-package' and any(step['name'] == 'Upload private Beta directly to TestFlight'
                                         and step['conclusion'] != 'skipped' for step in steps):
            return False
    return True


def private(path, *, file=False, confined=False):
    if path.resolve() != path or not (path.is_file() if file else path.is_dir()):
        raise ValueError('Private Beta path unavailable on the original signing Mac')
    info = path.stat()
    if info.st_uid != os.getuid() or (not confined and info.st_mode & 0o077):
        raise ValueError('Private Beta path must be owner-only')
    return path


def exists(path):
    return path.exists() or path.is_symlink()


class Delivery:
    def __init__(self, store, version, build, source, run_id, runner, root, original_run=None):
        self.store, self.source, self.run_id, self.runner, self.root = store, source, run_id, runner, root
        self.key = allocation(store.application, version, build)
        self.version, self.build, self.original_run = version, build, original_run

    def host(self, initialize=False):
        marker = self.root / 'host-id'
        if self.root.resolve() != self.root:
            raise ValueError('Private Beta storage path is aliased')
        if initialize:
            self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
            private(self.root)
            if not exists(marker):
                try:
                    with os.fdopen(os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as handle:
                        handle.write(secrets.token_hex(32))
                        handle.flush()
                        os.fsync(handle.fileno())
                except FileExistsError:
                    pass
        private(self.root)
        value = private(marker, file=True).read_text()
        if not re.fullmatch('[a-f0-9]{64}', value):
            raise ValueError('Invalid private Beta signing host identity')
        return value

    def validate(self, record):
        expected = dict(schema=SCHEMA, profile='beta', version=self.version, build=self.build,
                        audience='INTERNAL_ONLY', attempt='1')
        if (not isinstance(record, dict) or any(record.get(k) != v for k, v in expected.items())
                or set(record.get('source', {})) != {'sha', 'tree'}
                or any(not re.fullmatch('[a-f0-9]{40}', rev) for rev in record['source'].values())
                or not re.fullmatch('[1-9][0-9]{0,19}', record.get('run_id', ''))
                or not re.fullmatch('[0-9]{8}T[0-9]{6}Z', record.get('archive_utc', ''))
                or not re.fullmatch('[a-f0-9]{64}', record.get('catalogue_sha256', ''))
                or record.get('runner') != self.runner or record.get('host') != self.host()):
            raise ValueError('Requires an enrolled internal Beta with the exact source and original signing Mac')
        return record

    def owners(self):
        original = self.validate(self.store.read('export-start', self.key))
        if original['run_id'] != (self.original_run or self.run_id):
            raise ValueError('Original Beta run ID differs from the export allocation')
        recovery = self.store.read('beta-recovery', self.key)
        if recovery is not None:
            self.validate(recovery)
            if (recovery.get('original_run') != original['run_id'] or recovery['run_id'] == original['run_id']
                    or recovery['source'] != original['source']
                    or recovery['catalogue_sha256'] != original['catalogue_sha256']):
                raise ValueError('Recovery owner contradicts the original export allocation')
        return original, recovery or original

    def attempt(self, owner):
        name = f"{owner['archive_utc']}-run{owner['run_id']}-{owner['attempt']}"
        return self.root / self.version / self.build / name

    def pending(self, owner):
        return self.attempt(owner).with_suffix('.pending')

    def has_export_evidence(self, owner):
        pending = self.pending(owner)
        if not exists(pending):
            return False
        export = private(pending) / 'export'
        if not exists(export):
            return False
        return any(path.name != 'work' for path in private(export).iterdir())

    def seal_key(self, owner):
        return hashlib.sha256(f"{self.key}:{owner['run_id']}:{owner['attempt']}".encode()).hexdigest()

    def sealed(self, owner):
        return self.store.read('beta-sealed', self.seal_key(owner))

    def journal(self):
        intent = self.store.read('upload-start', self.key)
        result = self.store.read('upload-result', self.key)
        if result is not None and (intent is None or result.get('intent') != intent):
            raise ValueError('Internal Beta upload result contradicts its permanent intent')
        return intent, result

    def workflow(self, run_id, operation, status):
        run = self.store.api.request(f'actions/runs/{run_id}')
        title = f'iOS Delivery {operation} {self.version}({self.build})'
        if (run.get('id') != int(run_id) or run.get('run_attempt') != 1 or run.get('head_sha') != self.source['sha']
                or (status is not None and run.get('status') != status) or run.get('head_branch') != 'main'
                or run.get('event') != 'workflow_dispatch' or run.get('path') not in WORKFLOWS
                or run.get('display_title') != title
                or any(run.get(k, {}).get('id') != self.store.repository_id for k in ('repository', 'head_repository'))):
            raise ValueError(f'GitHub run {run_id} is missing, changed, or still active')
        if operation == RECOVERY and run['path'] != '.github/workflows/ios-delivery.yml':
            raise ValueError('Internal Beta recovery requires the Simple workflow on main')
        return run

    def producer_jobs(self, owner, origin, read_jobs, *, terminal):
        run_id = owner['run_id']
        operation = PRIMARY if owner == origin else RECOVERY
        status = 'completed' if terminal else None
        before = self.workflow(run_id, operation, status)
        jobs = read_jobs(self.store.api, int(run_id), 1)
        if (not jobs or len({job['id'] for job in jobs}) != len(jobs)
                or any(job.get('run_id') != int(run_id) or job.get('run_attempt') != 1
                       or job.get('head_sha') != self.source['sha'] or not isinstance(job.get('steps'), list)
                       or (terminal and job['status'] != 'completed') for job in jobs)):
            raise ValueError('Original Beta job inventory is incomplete')
        matches = [job for job in jobs if job_name(job) == 'ios-package']
        if (len(matches) != 1 or matches[0]['status'] != 'completed'
                or matches[0].get('runner_name') != owner['runner']
                or not any(step['name'] == 'Package iOS delivery' and step.get('started_at') is not None
                           for step in matches[0]['steps'])):
            raise ValueError('No completed archive producer on the original signing Mac')
        if terminal:
            stores = [job for job in jobs if job_name(job) == 'private-beta-store']
            if (len(stores) != 1 or before != self.workflow(run_id, operation, status)
                    or not never_uploaded(jobs, sealed=self.sealed(owner) is not None)
                    or self.journal() != (None, None)):
                raise ValueError('Cannot prove the original Beta terminated before upload')
        return matches[0]

    def assert_current(self, owner, *, recovering, producer=False):
        self.workflow(self.run_id, RECOVERY if recovering else PRIMARY, 'in_progress')
        if (owner['source'] != self.source or self.owners()[1] != owner or self.journal() != (None, None)
                or self.store.read('package', self.key) is not None
                or (producer and owner['run_id'] != self.run_id)):
            raise ValueError('Beta archive ownership or upload state changed; reconcile before writing')

    def reserve(self, catalogue, read_jobs, check_prior, apple_absent):
        recovering = self.original_run is not None
        if not re.fullmatch('[a-f0-9]{64}', catalogue):
            raise ValueError('Invalid approved catalogue digest')
        self.workflow(self.run_id, RECOVERY if recovering else PRIMARY, 'in_progress')
        value = dict(schema=SCHEMA, version=self.version, build=self.build, profile='beta',
                     audience='INTERNAL_ONLY', source=self.source, catalogue_sha256=catalogue,
                     run_id=self.run_id, attempt='1', runner=self.runner, host=self.host(initialize=not recovering),
                     archive_utc=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
        if recovering:
            original, owner = self.owners()
            if self.recovery_route(original, owner, read_jobs, apple_absent) != 'rebuild':
                raise ValueError('Beta recovery no longer qualifies for a new archive')
            if catalogue != original['catalogue_sha256']:
                raise ValueError('Approved node catalogue changed; use a new build')
            check_prior((original['run_id'],))
            value['original_run'] = original['run_id']
            self.store.create('beta-recovery', self.key, value)
            self.assert_current(value, recovering=True, producer=True)
            if self.sealed(original) is not None or exists(self.attempt(original)) or self.has_export_evidence(original):
                raise ValueError('The original package appeared while recovery was claiming the build')
        else:
            existing = self.store.read('export-start', self.key)
            if existing is not None:
                raise ValueError(f"Build is already allocated to original run {existing.get('run_id')}; reconcile that delivery")
            if any(self.store.read(kind, self.key) is not None for kind in ('package', 'upload-start', 'upload-result')):
                raise ValueError('Build is already occupied; inspect its original delivery')
            self.store.create('export-start', self.key, value)
            self.assert_current(value, recovering=False, producer=True)
        pending = self.pending(value)
        self.attempt(value).parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        private(self.attempt(value).parent)
        pending.mkdir(mode=0o700)
        return value

    def recovery_route(self, origin, owner, read_jobs, apple_absent):
        if self.journal() != (None, None) or not apple_absent:
            return 'reconcile'
        if owner['source'] != self.source or self.store.read('package', self.key) is not None:
            raise ValueError('Current source or package allocation differs from the original Beta')
        job = self.producer_jobs(owner, origin, read_jobs, terminal=True)
        if self.sealed(owner) is not None or exists(self.attempt(owner)):
            return 'upload'
        if self.has_export_evidence(owner):
            return 'repair'
        if job['conclusion'] == 'success':
            raise ValueError('Successful archive has missing or contradictory private package evidence')
        if owner != origin:
            raise ValueError('The one same-build recovery archive attempt is already allocated')
        return 'rebuild'


def unpack_apple(raw, version, build):
    value = json.loads(raw)
    if (value.get('version') != version or value.get('build') != build
            or value.get('appId') != '6827988433'
            or not isinstance(value.get('uploads'), list) or not value.get('observedAt')):
        raise ValueError('No exact Apple build and upload inventory for this request')
    return value


def apple_absent(value):
    return value['buildId'] is None and value['processingState'] == 'NOT_FOUND' and value['uploads'] == []


def reconcile(value, sealed, intent, result):
    # The build relationship + byte checksum, not version/build or timing, proves linkage.
    receipt = dict(apple=value, delivery=sealed, uploadIntent=intent, uploadResult=result)
    if apple_absent(value):
        return dict(receipt, state='upload_outcome_unknown' if intent is not None else 'not_found')
    if value['processingState'] in ('FAILED', 'INVALID') or any(row['state'] == 'FAILED' for row in value['uploads']):
        return dict(receipt, state='apple_failed_use_new_build')
    if value['buildId'] is None:
        return dict(receipt, state='apple_upload_in_progress')
    matches = [] if sealed is None else [
        row for row in value['uploads'] if row['buildId'] == value['buildId']
        and row['ipaSha256'] == sealed['ipa']['sha256']]
    if intent is None or len(matches) != 1:
        return dict(receipt, state='apple_build_conflict_or_provenance_unverified')
    ready = (value['processingState'] == 'VALID' and value['expired'] is False
             and value['buildAudienceType'] == 'INTERNAL_ONLY'
             and value['internalState'] in ('READY_FOR_BETA_TESTING', 'IN_BETA_TESTING'))
    return dict(receipt, state='internal_beta_available' if ready else 'apple_build_not_ready',
                appleUploadId=matches[0]['id'])
