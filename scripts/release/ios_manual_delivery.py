"""Create-only recovery for protected, manually signed iOS TestFlight delivery."""
import base64
from contextlib import ExitStack
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat

from ios_link_portal import production_portal
from product_delivery import allocation, canonical
from private_alpha_inputs import acl_entries

SCHEMA = 'ios-manual-delivery-v1'
ALPHA_KINDS = {'private-alpha', 'private-alpha-presets'}
UPLOAD_STEPS = {'private-beta-store': 'Upload sealed private package to TestFlight',
                'private-alpha-store': 'Upload sealed private package to TestFlight',
                'upload-new': 'Execute only the selected stage with protected ASC credentials'}
PRODUCERS = {'standard': 'ios-package', 'external-beta': 'ios-package',
             'private-alpha': 'private-alpha-package', 'private-alpha-presets': 'private-alpha-package'}
ARCHIVE_STEPS = {'standard': 'Package iOS delivery', 'external-beta': 'Package iOS delivery',
                 'private-alpha': 'Build and verify the exact signed internal-only Alpha IPA',
                 'private-alpha-presets': 'Build and verify the exact signed internal-only Alpha IPA'}
STORES = {'standard': 'upload-new', 'external-beta': 'private-beta-store',
          'private-alpha': 'private-alpha-store', 'private-alpha-presets': 'private-alpha-store'}
WORKFLOWS = {'.github/workflows/ios-delivery.yml', '.github/workflows/ios-delivery-full.yml'}
PRIMARY = 'Package and upload'
RECOVERY = '恢复交付'
TRANSFER_JOBS = {'store', 'upload-new', 'private-beta-store', 'private-alpha-store'}
COORDINATE = re.compile(r'([0-9]{1,10}\.[0-9]{1,10}(?:\.[0-9]{1,10})?)\(([1-9][0-9]{0,9})\)')
PROFILE_APPS = {'com.gcsa.aegis', 'com.gcsa.aegis.safari', 'com.gcsa.aegis.share'}


def seal_key(budget, run, attempt):
    return hashlib.sha256(f"{budget}:{run}:{attempt}".encode()).hexdigest()


def job_name(job):
    return job['name'].rsplit(' / ', 1)[-1]


def stopped_in_admission(run, jobs):
    executed = [job for job in jobs if job['conclusion'] != 'skipped']
    if not executed:
        return run.get('conclusion') == 'cancelled'
    return (len(executed) == 1 and job_name(executed[0]) == 'admission'
            and executed[0]['conclusion'] in {'failure', 'cancelled'})


def guarded_delivery_rerun(job, kind):
    name = job_name(job)
    if name == PRODUCERS[kind]:
        guarded_step = ARCHIVE_STEPS[kind]
    elif name in {'delivery-recovery', 'private-alpha-recovery'}:
        guarded_step = 'Inspect original producer and choose a recovery route'
    else:
        return False
    steps = job['steps']
    guard = [step.get('conclusion') for step in steps if step['name'] == 'Require the admitted signing runner']
    blocked = [step.get('conclusion') for step in steps if step['name'] == guarded_step]
    return job['conclusion'] == 'failure' and guard == ['failure'] and blocked == ['skipped']


def signing_runner_label(name):
    if not isinstance(name, str) or not re.fullmatch(r'[ -~]{1,64}', name) or name != name.strip():
        raise ValueError('Configure the exact GitHub Actions signing runner name')
    return 'aegis-ios-delivery-' + hashlib.sha256(name.encode()).hexdigest()[:32]


def signing_identity_digest(team, certificate, profiles):
    if (not isinstance(team, str) or not re.fullmatch('[A-Z0-9]{10}', team)
            or not isinstance(certificate, str) or not re.fullmatch('[a-fA-F0-9]{40}', certificate)
            or not isinstance(profiles, dict) or set(profiles) != PROFILE_APPS
            or any(not isinstance(profile, str) or not profile.strip() for profile in profiles.values())):
        raise ValueError('Expected the protected Apple team, certificate and three App Store signing profiles')
    return hashlib.sha256(canonical([team, certificate.upper(), profiles]).encode()).hexdigest()


def archive_settings_digest(profile, environment):
    tier = 'PROD' if profile == 'release' else 'DEV'
    raw = base64.b64decode(environment.get(f'AEGIS_IOS_FIREBASE_{tier}_PLIST_BASE64', ''), validate=True)
    return bundle_settings_digest(environment.get('AEGIS_GEOSITE_POLICY_URL', ''),
                                  environment.get('AEGIS_GEOSITE_POLICY_PUBLIC_KEY', ''), raw,
                                  production_portal(environment))


def bundle_settings_digest(url, key, firebase_registration, portal):
    settings = [url, key, hashlib.sha256(firebase_registration).hexdigest(), portal]
    return hashlib.sha256(canonical(settings).encode()).hexdigest()


def unassigned_job(job):
    runner_id = job.get('runner_id')
    return (not job['steps'] and 'runner_id' in job and (runner_id is None or type(runner_id) is int and runner_id == 0)
            and 'runner_name' in job and job['runner_name'] in (None, ''))


def never_uploaded(jobs, store, *, sealed=False):
    """Require skipped transport, or an empty permanent journal after enrolled sealed preflight."""
    for job in jobs:
        steps = job['steps']
        name = job_name(job)
        if name not in TRANSFER_JOBS:
            continue
        if job['conclusion'] == 'skipped' and not steps:
            continue
        if name != store:
            return False
        if job['status'] == 'completed' and job['conclusion'] in {'cancelled', 'failure'} and unassigned_job(job):
            continue
        transfer = [step['conclusion'] for step in steps if step['name'] == UPLOAD_STEPS[name]]
        if transfer != ['skipped'] and not (sealed and transfer in (['failure'], ['cancelled'])):
            return False
    return True


def private(path, *, file=False, confined=False):
    if path.resolve() != path or not (path.is_file() if file else path.is_dir()):
        raise ValueError('iOS delivery path unavailable on the original signing Mac')
    info = path.stat()
    if info.st_uid != os.getuid() or (not confined and info.st_mode & 0o077) or acl_entries(path):
        raise ValueError('iOS delivery path must be owner-only')
    return path


def exists(path):
    return path.exists() or path.is_symlink()


def export_evidence(pending, *, present=exists):
    if not present(pending):
        return False
    export = private(pending) / 'export'
    if present(export) and any(path.name != 'work' for path in private(export).iterdir()):
        return True
    # Gym places complete and partial exports here before moving them to output_directory.
    temp = pending / 'tmp'
    return present(temp) and any(any(private(path).iterdir()) for path in private(temp).iterdir()
                                 if path.name.startswith('gym_output'))


def signing_marker_digest(root):
    private(root)
    value = private(root / 'host-id', file=True).read_text()
    if not re.fullmatch('[a-f0-9]{64}', value):
        raise ValueError('Invalid signing host identity')
    return hashlib.sha256(bytes.fromhex(value)).hexdigest()


def local_entry_exists(path, *, dir_fd=None):
    try:
        os.stat(path, dir_fd=dir_fd, follow_symlinks=False)
    except FileNotFoundError:
        return False
    return True


def check_local_transfer(host_sha256, relative, *, expected_directory=None):
    root = Path.home() / '.local/share/aegis-ios-manual-delivery'
    if signing_marker_digest(root) != host_sha256:
        raise ValueError('The authorized signing storage changed before transfer')
    if relative is None:
        return
    if not isinstance(relative, str):
        raise ValueError('Invalid local original archive identity')
    parts = Path(relative).parts
    if (len(parts) != 3 or relative != Path(*parts).as_posix()
            or COORDINATE.fullmatch(f'{parts[0]}({parts[1]})') is None
            or re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-run[1-9][0-9]{0,19}-1', parts[2]) is None):
        raise ValueError('Invalid local original archive identity')
    attempt = root.joinpath(*parts)
    directory = attempt.parent
    if directory.resolve(strict=True) != directory:
        raise ValueError('The original archive directory is aliased')
    before = directory.lstat()
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    with ExitStack() as opened:
        descriptor = os.open(root, flags)
        opened.callback(os.close, descriptor)
        for component in parts[:2]:
            descriptor = os.open(component, flags, dir_fd=descriptor)
            opened.callback(os.close, descriptor)
        info = os.fstat(descriptor)
        identity = [info.st_dev, info.st_ino, getattr(info, 'st_birthtime', None)]
        if (not os.path.samestat(before, info)
                or (expected_directory is not None and expected_directory != identity)):
            raise ValueError('The original archive directory was replaced before transfer')
        required = stat.S_IRUSR | stat.S_IXUSR
        if info.st_uid != os.getuid() or info.st_mode & 0o077 or acl_entries(directory):
            raise ValueError('The original archive directory must be owner-only')
        if info.st_mode & required != required:
            raise ValueError('The original archive directory must be readable and searchable')
        pending = attempt.with_suffix('.pending')
        if (local_entry_exists(attempt.name, dir_fd=descriptor)
                or (local_entry_exists(pending.name, dir_fd=descriptor)
                    and export_evidence(pending, present=local_entry_exists))):
            raise ValueError('The original export appeared after recovery took ownership; preserve both attempts')
        if (directory.resolve(strict=True) != directory or not os.path.samestat(directory.lstat(), info)
                or os.fstat(descriptor).st_ctime_ns != info.st_ctime_ns):
            raise ValueError('The original archive directory changed during transfer inspection')
        return identity


class Delivery:
    def __init__(self, store, version, build, source, run_id, runner, root, original_run=None, *, profile='alpha', kind='standard'):
        self.store, self.source, self.run_id, self.runner, self.root = store, source, run_id, runner, root
        self.key = allocation(store.application, version, build)
        allowed = {'alpha': {'standard'} | ALPHA_KINDS, 'beta': {'standard', 'external-beta'}, 'release': {'standard'}}
        if kind not in allowed.get(profile, ()):
            raise ValueError('Invalid manual iOS delivery product or input kind')
        self.version, self.build, self.original_run = version, build, original_run
        self.profile, self.kind = profile, kind
        self.audience = 'INTERNAL_ONLY' if profile == 'alpha' else 'APP_STORE_ELIGIBLE'

    def host_digest(self, initialize=False):
        marker = self.root / 'host-id'
        if self.root.resolve() != self.root:
            raise ValueError('iOS delivery storage path is aliased')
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
        return signing_marker_digest(self.root)

    def validate(self, record):
        expected = dict(schema=SCHEMA, profile=self.profile, kind=self.kind, version=self.version, build=self.build,
                        audience=self.audience, attempt='1')
        if (not isinstance(record, dict) or any(record.get(k) != v for k, v in expected.items())
                or set(record.get('source', {})) != {'sha', 'tree'}
                or any(not re.fullmatch('[a-f0-9]{40}', rev) for rev in record['source'].values())
                or not re.fullmatch('[1-9][0-9]{0,19}', record.get('run_id', ''))
                or not re.fullmatch('[0-9]{8}T[0-9]{6}Z', record.get('archive_utc', ''))
                or not re.fullmatch('[a-f0-9]{64}', record.get('signing_sha256', ''))
                or not re.fullmatch('[a-f0-9]{64}', record.get('archive_settings_sha256', ''))
                or (record.get('input_sha256') is not None if self.kind == 'standard' else
                    not re.fullmatch('[a-f0-9]{64}', record.get('input_sha256', '')))
                or record.get('runner') != self.runner or record.get('host_sha256') != self.host_digest()):
            raise ValueError('Requires an enrolled manual iOS delivery with the exact source and original signing Mac')
        return record

    def owners(self):
        original = self.validate(self.store.read('export-start', self.key))
        if original['run_id'] != (self.original_run or self.run_id):
            raise ValueError('Original delivery run ID differs from the export allocation')
        recovery = self.store.read('archive-recovery', self.key)
        if recovery is not None:
            self.validate(recovery)
            if (recovery.get('original_run') != original['run_id'] or recovery['run_id'] == original['run_id']
                    or recovery['source'] != original['source']
                    or recovery['signing_sha256'] != original['signing_sha256']
                    or recovery['archive_settings_sha256'] != original['archive_settings_sha256']
                    or recovery['input_sha256'] != original['input_sha256']):
                raise ValueError('Recovery owner contradicts the original export allocation')
        return original, recovery or original

    def attempt(self, owner):
        name = f"{owner['archive_utc']}-run{owner['run_id']}-{owner['attempt']}"
        return self.root / self.version / self.build / name

    def pending(self, owner):
        return self.attempt(owner).with_suffix('.pending')

    def has_export_evidence(self, owner):
        return export_evidence(self.pending(owner))

    def seal_key(self, owner):
        return seal_key(self.key, owner['run_id'], owner['attempt'])

    def sealed(self, owner):
        return self.store.read('manual-sealed', self.seal_key(owner))

    def journal(self):
        intent = self.store.read('upload-start', self.key)
        result = self.store.read('upload-result', self.key)
        if result is not None and (intent is None or result.get('intent') != intent):
            raise ValueError('Upload result contradicts its permanent intent')
        return intent, result

    def workflow(self, run_id, operation, status, *, attempt=None, prior_recovery=False):
        path = f'actions/runs/{run_id}'
        run = self.store.api.request(path if attempt is None else f'{path}/attempts/{attempt}')
        prefix = f'iOS Delivery {operation} '
        title = run.get('display_title')
        matches_title = title == f'{prefix}{self.version}({self.build})'
        if prior_recovery and isinstance(title, str) and title.startswith(prefix):
            match = COORDINATE.fullmatch(title[len(prefix):])
            matches_title = match is not None and allocation(self.store.application, *match.groups()) == self.key
        if (run.get('id') != int(run_id) or run.get('run_attempt') != (attempt or 1) or run.get('head_sha') != self.source['sha']
                or (status is not None and run.get('status') != status) or run.get('head_branch') != 'main'
                or run.get('event') != 'workflow_dispatch' or run.get('path') not in WORKFLOWS
                or not matches_title
                or any(run.get(k, {}).get('id') != self.store.repository_id for k in ('repository', 'head_repository'))):
            raise ValueError(f'GitHub run {run_id} is missing, changed, or still active')
        if operation == RECOVERY and run['path'] != '.github/workflows/ios-delivery.yml':
            raise ValueError('iOS delivery recovery requires the Simple workflow on main')
        return run

    def job_inventory(self, run_id, read_jobs, *, terminal, attempt=1, allow_empty=False):
        jobs = read_jobs(self.store.api, int(run_id), attempt)
        if ((not jobs and not allow_empty) or len({job['id'] for job in jobs}) != len(jobs)
                or any(job.get('run_id') != int(run_id) or job.get('run_attempt') != attempt
                       or job.get('head_sha') != self.source['sha'] or not isinstance(job.get('steps'), list)
                       or (terminal and job['status'] != 'completed') for job in jobs)):
            raise ValueError('Original delivery job inventory is incomplete')
        return jobs

    def producer_jobs(self, owner, origin, read_jobs, *, terminal):
        run_id = owner['run_id']
        operation = PRIMARY if owner == origin else RECOVERY
        status = 'completed' if terminal else None
        self.workflow(run_id, operation, status, attempt=1)
        jobs = self.job_inventory(run_id, read_jobs, terminal=terminal)
        matches = [job for job in jobs if job_name(job) == PRODUCERS[self.kind]]
        if (len(matches) != 1 or matches[0]['status'] != 'completed'
                or matches[0].get('runner_name') != owner['runner']
                or not any(step['name'] == ARCHIVE_STEPS[self.kind] and step.get('started_at') is not None
                           for step in matches[0]['steps'])):
            raise ValueError('No completed archive producer on the original signing Mac')
        if terminal:
            self.prove_no_transfer(run_id, operation, jobs, read_jobs, sealed=self.sealed(owner) is not None)
        return matches[0]

    def prove_no_transfer(self, run_id, operation, jobs, read_jobs, *, sealed, prior_recovery=False):
        first = self.workflow(run_id, operation, 'completed', attempt=1, prior_recovery=prior_recovery)
        stores = [job for job in jobs if job_name(job) == STORES[self.kind]]
        admission_rejected = prior_recovery and not stores and stopped_in_admission(first, jobs)
        if ((len(stores) != 1 and not admission_rejected) or not never_uploaded(jobs, STORES[self.kind], sealed=sealed)
                or self.journal() != (None, None)):
            raise ValueError('Cannot prove a prior delivery run terminated before upload')
        path = f'actions/runs/{run_id}'
        latest = self.store.api.request(path)
        attempt = latest.get('run_attempt')
        if (latest.get('id') != first['id'] or latest.get('head_sha') != first['head_sha']
                or latest.get('status') != 'completed' or type(attempt) is not int or not 1 <= attempt <= 20):
            raise ValueError('Current history of the original delivery run is unavailable or still active')
        for number in range(2, attempt + 1):
            attempt_run = self.workflow(run_id, operation, 'completed', attempt=number, prior_recovery=prior_recovery)
            attempt_jobs = self.job_inventory(run_id, read_jobs, terminal=True, attempt=number, allow_empty=True)
            executed = [job for job in attempt_jobs if job['conclusion'] != 'skipped']
            store = STORES[self.kind]
            store_present = sum(job_name(job) == store for job in attempt_jobs) == 1
            delivery_stopped = (bool(executed) and never_uploaded(attempt_jobs, store)
                                and all(guarded_delivery_rerun(job, self.kind)
                                        or (store_present and job_name(job) == PRODUCERS[self.kind]
                                            and job['conclusion'] == 'cancelled' and unassigned_job(job))
                                        or (job_name(job) == store and job['conclusion'] in {'failure', 'cancelled'})
                                        for job in executed))
            if not stopped_in_admission(attempt_run, attempt_jobs) and not delivery_stopped:
                raise ValueError('A later attempt of the original run was not rejected before delivery jobs')
        if attempt > 1:
            final = self.store.api.request(path)
            if any(final.get(key) != latest.get(key) for key in ('id', 'head_sha', 'status', 'run_attempt')):
                raise ValueError('Original delivery attempt changed while inspecting job history')

    def prior_recovery_stopped(self, run_id, read_jobs):
        run_id = str(run_id)
        jobs = self.job_inventory(run_id, read_jobs, terminal=True, allow_empty=True)
        _, owner = self.owners()
        self.prove_no_transfer(run_id, RECOVERY, jobs, read_jobs, sealed=self.sealed(owner) is not None, prior_recovery=True)

    def assert_current(self, owner, *, recovering, producer=False):
        self.workflow(self.run_id, RECOVERY if recovering else PRIMARY, 'in_progress')
        origin, current = self.owners()
        if (owner['source'] != self.source or current != owner or self.journal() != (None, None)
                or (producer and owner['run_id'] != self.run_id)):
            raise ValueError('iOS archive ownership or upload state changed; reconcile before writing')
        self.check_replaced_export(origin, owner)

    def check_replaced_export(self, origin, owner):
        if origin != owner and (self.sealed(origin) is not None or exists(self.attempt(origin)) or self.has_export_evidence(origin)):
            raise ValueError('The original export appeared after recovery took ownership; preserve both attempts')

    def reserve(self, input_digest, read_jobs, check_prior, apple_inventory, *, signing_sha256, archive_settings_sha256):
        recovering = self.original_run is not None
        if (input_digest is not None if self.kind == 'standard' else
                not re.fullmatch('[a-f0-9]{64}', input_digest or '')):
            raise ValueError('Invalid approved catalogue digest')
        if any(not re.fullmatch('[a-f0-9]{64}', item) for item in (signing_sha256, archive_settings_sha256)):
            raise ValueError('Invalid approved signing or archive settings digest')
        self.workflow(self.run_id, RECOVERY if recovering else PRIMARY, 'in_progress')
        value = dict(schema=SCHEMA, version=self.version, build=self.build, profile=self.profile, kind=self.kind,
                     audience=self.audience, source=self.source, input_sha256=input_digest, signing_sha256=signing_sha256,
                     archive_settings_sha256=archive_settings_sha256,
                     run_id=self.run_id, attempt='1', runner=self.runner, host_sha256=self.host_digest(initialize=not recovering),
                     archive_utc=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
        if recovering:
            original, owner = self.owners()
            if not apple_inventory or self.recovery_route(original, owner, read_jobs, recent_apple_absence(apple_inventory)) != 'rebuild':
                raise ValueError('iOS delivery recovery no longer qualifies for a new archive')
            if input_digest != original['input_sha256']:
                raise ValueError('Approved node catalogue changed; use a new build')
            if signing_sha256 != original['signing_sha256']:
                raise ValueError('Approved signing identity changed; use a new build')
            if archive_settings_sha256 != original['archive_settings_sha256']:
                raise ValueError('Approved archive settings changed; use a new build')
            check_prior((original['run_id'],))
            value['original_run'] = original['run_id']

            def require_rebuild():
                current_original, current_owner = self.owners()
                if current_original != original or current_owner != original:
                    raise ValueError('Original archive allocation or recovery ownership changed')
                if (self.recovery_route(current_original, current_owner, read_jobs, apple_absent(apple_inventory)) != 'rebuild'
                        or self.journal() != (None, None)):
                    raise ValueError('iOS delivery recovery no longer qualifies for a new archive')
                self.workflow(self.run_id, RECOVERY, 'in_progress')
                if not recent_apple_absence(apple_inventory):
                    raise ValueError('iOS delivery recovery requires fresh Apple build and upload absence')

            self.store.create('archive-recovery', self.key, value, before_ref=require_rebuild)
            self.assert_current(value, recovering=True, producer=True)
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
        private(pending)
        return value

    def recovery_route(self, origin, owner, read_jobs, apple_absent):
        if self.journal() != (None, None) or not apple_absent:
            return 'reconcile'
        if owner['source'] != self.source:
            raise ValueError('Current source or package allocation differs from the original delivery')
        job = self.producer_jobs(owner, origin, read_jobs, terminal=True)
        if self.sealed(owner) is not None or exists(self.attempt(owner)):
            return 'upload'
        if self.store.read('package', self.key) is not None:
            raise ValueError('A published package exists but the original signing Mac seal is missing')
        if self.has_export_evidence(owner):
            return 'repair'
        if job['conclusion'] == 'success':
            raise ValueError('Successful archive has missing or contradictory private package evidence')
        if owner != origin:
            raise ValueError('The one same-build recovery archive attempt is already allocated')
        return 'rebuild'


def unpack_apple(raw, version, build):
    value = json.loads(raw)
    if value.get('version') != version or value.get('build') != build:
        raise ValueError('No exact Apple build and upload inventory for this request')
    if value.get('waitReadIncomplete') is True:
        if value.get('waitOutcome') != 'timed_out':
            raise ValueError('Invalid Apple inventory timeout evidence')
        if set(value) == {'version', 'build', 'waitReadIncomplete', 'waitOutcome', 'waitTimeoutSeconds'}:
            return value
    if (value.get('appId') != '6827988433' or not isinstance(value.get('uploads'), list) or not value.get('observedAt')):
        raise ValueError('No exact Apple build and upload inventory for this request')
    return value


def apple_absent(value):
    return (value.get('waitReadIncomplete') is not True and value['buildId'] is None
            and value['processingState'] == 'NOT_FOUND' and value['uploads'] == [])


def recent_apple_absence(value):
    if not apple_absent(value):
        return False
    observed = datetime.fromisoformat(value['observedAt'].replace('Z', '+00:00'))
    age = (datetime.now(timezone.utc) - observed).total_seconds()
    if not -120 <= age <= 900:
        raise ValueError('Apple observation expired while awaiting signing; start recovery with fresh readback')
    return True


def upload_matches_sealed(row, build_id, sealed, ipa_md5):
    if row.get('buildId') != build_id:
        return False
    ipa = sealed['ipa']
    if 'name' in ipa and row.get('ipaFileName') is not None and row['ipaFileName'] != ipa['name']:
        return False
    if 'size' in ipa and row.get('ipaFileSize') is not None and row['ipaFileSize'] != ipa['size']:
        return False
    row_sha256 = row.get('ipaSha256')
    row_md5 = row.get('ipaMd5')
    if row_sha256 is not None and row_sha256 != ipa['sha256']:
        return False
    if row_md5 is not None and (ipa_md5 is None or row_md5 != ipa_md5):
        return False
    return row_sha256 == ipa['sha256'] or (ipa_md5 is not None and row_md5 == ipa_md5)


def reconcile(value, sealed, intent, result, audience, *, ipa_md5=None):
    # The build relationship + byte checksum, not version/build or timing, proves linkage.
    receipt = dict(apple=value, delivery=sealed, uploadIntent=intent, uploadResult=result)
    if value.get('waitReadIncomplete') is True:
        return dict(receipt, state='upload_outcome_unknown')
    if apple_absent(value):
        return dict(receipt, state='upload_outcome_unknown' if intent is not None else 'not_found')
    outstanding = intent is not None and result is None
    failed_build = value['processingState'] in ('FAILED', 'INVALID')
    if failed_build and not outstanding:
        return dict(receipt, state='apple_failed_use_new_build')
    if value['buildId'] is None:
        if failed_build or (value['uploads'] and all(row['state'] == 'FAILED' for row in value['uploads'])):
            return dict(receipt, state='upload_outcome_unknown' if outstanding else 'apple_failed_use_new_build')
        if value['uploads'] and all(row['state'] in {'AWAITING_UPLOAD', 'FAILED'} for row in value['uploads']):
            return dict(receipt, state='apple_reservation_unverified')
        return dict(receipt, state='apple_upload_in_progress')
    matches = [] if sealed is None else [
        row for row in value['uploads'] if upload_matches_sealed(row, value['buildId'], sealed, ipa_md5)]
    if intent is None or len(matches) != 1:
        return dict(receipt, state='upload_outcome_unknown' if outstanding and failed_build
                    else 'apple_build_conflict_or_provenance_unverified')
    matched = matches[0]
    if failed_build or matched['state'] == 'FAILED':
        return dict(receipt, state='apple_failed_use_new_build')
    unrelated_failures = [row['id'] for row in value['uploads'] if row['id'] != matched['id'] and row['state'] == 'FAILED']
    ready = (value['processingState'] == 'VALID' and value['expired'] is False
             and value['buildAudienceType'] == audience
             and value['internalState'] in ('READY_FOR_BETA_TESTING', 'IN_BETA_TESTING'))
    return dict(receipt, state='testflight_build_available' if ready else 'apple_build_not_ready',
                appleUploadId=matched['id'], unrelatedFailedUploadIds=unrelated_failures)
