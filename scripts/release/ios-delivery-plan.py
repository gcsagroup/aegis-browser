#!/usr/bin/env python3
"""Normalize simple iOS delivery inputs before scheduling protected jobs."""
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess

import ios_manual_delivery as recovery
from product_delivery import GitHub, Records, allocation

spec = importlib.util.spec_from_file_location('ios_delivery_receipt', Path(__file__).with_name('ios-delivery-receipt.py'))
receipt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(receipt)

STAGE_INPUTS = {'operation', 'product', 'version', 'source', 'groups', 'stage_input'}
FIELDS = {'operation', 'profile', 'version', 'build', 'destination', 'tag', 'package_run_id',
          'upload_run_id', 'source_attempt', 'manifest_sha256', 'groups', 'stage_input', 'signing_mode',
          'archive_signing', 'package_entrypoint', 'private_alpha', 'alpha_presets', 'private_beta', 'external_beta',
          'recoverable', 'recovery_kind', 'original_run_id'}
ARCHIVE_SIGNING = {'development', 'ad-hoc', 'unsigned'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def admitted_line_refs():
    path = Path(__file__).resolve().parents[1] / 'ci' / 'ios-release-lines.json'
    lines = json.loads(path.read_text())['lines']
    refs = [line['ref'] for line in lines]
    require(refs and len(refs) == len(set(refs)) and 'refs/heads/main' in refs, 'iOS release lines are invalid')
    return set(refs)


def require_admitted_dispatch(event, ref):
    require(event == 'workflow_dispatch' and ref in admitted_line_refs(),
            'Delivery requires an admitted release line or exact candidate tag')


def unique_object(pairs):
    value = {}
    for key, item in pairs:
        require(key not in value, 'Duplicate Full option key')
        value[key] = item
    return value


def reject_constant(_value):
    raise ValueError('Non-finite Full JSON is not allowed')


def normalize(event, ref, inputs, mode='simple', source_sha=None):
    allowed = {'operation', 'product', 'version', 'build', 'signing_mode', 'archive_signing', 'private_beta', 'approved_source_sha'}
    if mode == 'simple':
        allowed.update({'private_alpha', 'original_run_id'})
    if mode == 'full':
        allowed |= {'source', 'groups', 'stage_input', 'package_entrypoint'}
    require(mode in {'simple', 'full'}, 'Unknown delivery mode')
    require(isinstance(inputs, dict) and not inputs.keys()-allowed and all(isinstance(v, str) for v in inputs.values()),
            'Unknown or invalid delivery inputs')
    approved = inputs.get('approved_source_sha', '')
    if approved:
        require(re.fullmatch(r'[0-9a-f]{40}', approved) is not None and approved == source_sha,
                'Approved source differs from this workflow source')
    if event == 'push':
        require(mode == 'simple', 'Only the canonical entrypoint accepts candidate tags')
        return _normalize_stage(event, ref, inputs)
    require_admitted_dispatch(event, ref)
    release_wait = inputs.get('operation') == 'Release Wait'
    require(not release_wait or (mode == 'simple' and ref == 'refs/heads/main'),
            'Release Wait is limited to Simple on canonical main')
    original_run = inputs.get('original_run_id', '')
    if inputs.get('operation') == '恢复交付':
        version, build = inputs.get('version', ''), inputs.get('build', '')
        require(mode == 'simple' and ref == 'refs/heads/main' and not approved,
                'Recover delivery requires a direct Simple dispatch on main')
        require(re.fullmatch(r'[1-9][0-9]{0,19}', original_run) is not None
                and re.fullmatch(r'[0-9]{1,10}\.[0-9]{1,10}(?:\.[0-9]{1,10})?', version) is not None
                and re.fullmatch(r'[1-9][0-9]{0,9}', build) is not None,
                'Recovery requires version, build and original GitHub run ID')
        values = dict.fromkeys(FIELDS, '')
        values.update(operation='recover-delivery', version=version, build=build, signing_mode='manual',
                      destination='testflight', recoverable='true', original_run_id=original_run,
                      package_entrypoint='actions')
        return values
    require(not original_run, 'Original run ID applies only to Recover delivery')
    operation = 'wait' if release_wait else receipt.canonical(inputs.get('operation') or 'status', receipt.OPERATION_LABELS)
    new_package = operation in {'package', 'package-upload', 'draft'}
    signing_mode = inputs.get('signing_mode') or 'cloud'
    archive_signing = inputs.get('archive_signing') or 'development'
    private_beta = inputs.get('private_beta') or 'no'
    require(private_beta in {'no', 'external'}, 'Internal-only delivery uses Alpha; Beta may select the external catalogue')
    require(private_beta != 'external' or (mode == 'simple' and ref == 'refs/heads/main'),
            'External Beta catalogue requires Simple on main')
    require(private_beta == 'no' or (operation == 'package-upload' and signing_mode == 'manual'
            and receipt.canonical(inputs.get('product') or 'auto', receipt.PRODUCT_LABELS) == 'beta'),
            'Private Beta requires Beta, manual signing, and Package and upload')
    private_alpha = inputs.get('private_alpha', 'no')
    require(private_alpha in {'no', 'yes', 'presets'}, 'Invalid private Alpha selection')
    require(private_alpha == 'no' or (mode == 'simple' and ref == 'refs/heads/main'
            and operation == 'package-upload' and signing_mode == 'manual' and private_beta == 'no'
            and receipt.canonical(inputs.get('product') or 'auto', receipt.PRODUCT_LABELS) == 'alpha'),
            'Private Alpha requires Simple on main, Alpha, manual signing, and Package and upload')
    entrypoint = inputs.get('package_entrypoint') or 'actions'
    require(entrypoint in {'actions', 'fastlane'}, 'Unknown package entrypoint')
    require(entrypoint == 'actions' or operation in {'package', 'package-upload', 'draft'}, 'Entrypoint applies only to a new package')
    require(signing_mode in {'manual', 'cloud'}, 'Signing mode must be manual or cloud')
    require(archive_signing in ARCHIVE_SIGNING, 'Archive signing must be development, ad-hoc, or unsigned')
    require(signing_mode == 'cloud' or archive_signing == 'development',
            'Manual signing does not select an archive identity')
    require(mode == 'full' or operation in {'package', 'package-upload', 'status', 'wait'}, 'Use the Full workflow for upload and later stages')
    version, build = inputs.get('version', ''), inputs.get('build', '')
    if version or build or operation in {'package', 'package-upload', 'draft', 'status'} or (operation == 'wait' and not inputs.get('source')):
        require(re.fullmatch(r'[0-9]{1,10}\.[0-9]{1,10}(?:\.[0-9]{1,10})?', version) is not None and
                re.fullmatch(r'[1-9][0-9]{0,9}', build) is not None,
                'Enter version and build, for example 1.0.0 and 35')
    raw_input = inputs.get('stage_input') or '{}'
    require(len(raw_input.encode()) <= 64000, 'Stage input exceeds bound')
    try:
        stage_input = json.loads(raw_input, object_pairs_hook=unique_object, parse_constant=reject_constant)
    except (ValueError, RecursionError) as error:
        raise ValueError('Invalid stage JSON') from error
    require(isinstance(stage_input, dict), 'Stage input must be an object')
    receipt.canonical(inputs.get('product') or 'auto', receipt.PRODUCT_LABELS)
    if operation in {'status', 'wait'} and not inputs.get('source'):
        require(not inputs.get('source') and not inputs.get('groups') and not stage_input,
                'Status only needs version and build')
        values = {key: '' for key in FIELDS}
        values.update(operation='status-wait' if operation == 'wait' else 'status-query', version=version, build=build, destination='testflight', stage_input='{}', signing_mode='', package_entrypoint='actions')
        if release_wait:
            values['operation'] = 'status-release-wait'
        return values  # Read-only Apple lookup: no inferred package identity or mutation receipt.
    require(operation != 'status', 'Status only needs version and build')
    package_upload = operation == 'package-upload'
    if package_upload:
        require(not inputs.get('source') and not inputs.get('groups') and not stage_input, 'New package upload cannot import or distribute existing state')
        operation = 'package'
    normalized = dict(operation=operation, product=inputs.get('product', ''),
                      groups=inputs.get('groups', ''), stage_input=json.dumps(stage_input, ensure_ascii=True))
    if version:
        normalized['version'] = f'{version}({build})'
    if inputs.get('source'):
        normalized['source'] = inputs['source']
    values = _normalize_stage(event, ref, normalized)
    # Workflow defaults accompany every operation. Existing packages select their
    # actual signing verifier from the retained manifest, not this new-package input.
    values['signing_mode'] = signing_mode if new_package else ''
    values['archive_signing'] = archive_signing if new_package and signing_mode == 'cloud' else ''
    values['package_entrypoint'] = entrypoint
    values['private_alpha'] = 'true' if private_alpha != 'no' else 'false'
    values['alpha_presets'] = 'true' if private_alpha == 'presets' else 'false'
    values['private_beta'] = 'true' if private_beta != 'no' else 'false'
    values['external_beta'] = 'true' if private_beta == 'external' else 'false'
    if package_upload:
        values.update(operation='package-upload', destination='testflight')
    eligible = package_upload and signing_mode == 'manual' and ref == 'refs/heads/main'
    kind = ('private-alpha-presets' if private_alpha == 'presets' else
            'private-alpha' if private_alpha == 'yes' else
            'external-beta' if private_beta == 'external' else 'standard')
    values.update(recoverable=str(eligible).lower(), recovery_kind=kind if eligible else '')
    return values


def _normalize_stage(event, ref, inputs):
    require(isinstance(inputs, dict) and not inputs.keys()-STAGE_INPUTS and all(isinstance(v, str) for v in inputs.values()), 'Unknown or invalid stage inputs')
    values = {key: inputs.get(key, '') for key in FIELDS}
    if event == 'push':
        require(not inputs, 'Tag delivery cannot accept manual overrides')
        require(isinstance(ref, str) and len(ref) < 130, 'Invalid candidate tag')
        current = re.fullmatch(r'refs/tags/(candidate/ios/v([0-9]{1,10}(?:\.[0-9]{1,10}){2})\.([1-9][0-9]{0,9})-(alpha|beta|release))', ref)
        if current:
            tag, version, build, profile = current.groups()
        else:
            legacy = re.fullmatch(r'refs/tags/(candidate/ios/([0-9]{1,10}\.[0-9]{1,10}(?:\.[0-9]{1,10})?)-(alpha|beta|release)\.([1-9][0-9]{0,9}))', ref)
            require(legacy is not None, 'Invalid exact iOS candidate tag')
            tag, version, profile, build = legacy.groups()
        values.update(operation='package', profile=profile, version=version, build=build, destination='github-draft', tag=tag)
        values['signing_mode'] = 'cloud'
        values['archive_signing'] = 'development'
        values['package_entrypoint'] = 'actions'
        values['private_alpha'] = 'false'
        values['alpha_presets'] = 'false'
        values['private_beta'] = 'false'
    else:
        require_admitted_dispatch(event, ref)
        operation = receipt.canonical(values['operation'] or 'package', receipt.OPERATION_LABELS)
        profile = receipt.canonical(inputs.get('product') or 'auto', receipt.PRODUCT_LABELS)
        identity = values['version']
        if identity:
            match = re.fullmatch(r'([0-9]{1,10}\.[0-9]{1,10}(?:\.[0-9]{1,10})?)\(([1-9][0-9]{0,9})\)', identity)
            require(match is not None, 'Use version(build), for example 1.0.0(33)')
            values['version'], values['build'] = match.groups()
        source = inputs.get('source', '')
        if operation in {'package', 'draft'}:
            require(not source, 'Package cannot import existing state')
            values.update(operation='package', profile='alpha' if profile == 'auto' else profile,
                          destination='github-draft' if operation == 'draft' else 'artifacts')
            if operation == 'draft':
                version, build, profile = values['version'], values['build'], values['profile']
                if version.count('.') == 2:
                    values['tag'] = f'candidate/ios/v{version}.{build}-{profile}'
                else:
                    values['tag'] = f'candidate/ios/{version}-{profile}.{build}'
        else:
            pinned = receipt.decode(source)
            require(profile == 'auto' or profile == pinned['profile'], 'Profile differs from delivery receipt')
            require(all(not values[key] or values[key] == pinned[key] for key in ['version', 'build']), 'Version/build differs from delivery receipt')
            values.update(pinned)
            values['operation'] = 'distribute' if operation.startswith('distribute-') else operation
            values['destination'] = 'testflight-'+operation.removeprefix('distribute-') if operation.startswith('distribute-') else 'testflight'
    operation, profile, destination = (values[key] for key in ['operation', 'profile', 'destination'])
    require(re.fullmatch(r'[0-9]{1,10}\.[0-9]{1,10}(?:\.[0-9]{1,10})?', values['version']) is not None and
            re.fullmatch(r'[1-9][0-9]{0,9}', values['build']) is not None, 'Package requires valid version and unused build number')
    raw_input = values['stage_input'] or '{}'
    require(len(raw_input.encode()) <= 64000, 'Stage input exceeds bound')
    try:
        stage_input = json.loads(raw_input)
    except (ValueError, RecursionError) as error:
        raise ValueError('Invalid stage JSON') from error
    require(isinstance(stage_input, dict), 'Stage input must be an object')
    values['stage_input'] = json.dumps(stage_input, separators=(',', ':'), ensure_ascii=True)
    require(operation in {'metadata', 'compliance'} or not stage_input, 'Input is only for metadata/compliance')
    if operation == 'package':
        require(not values['groups'], 'Groups are only for distribution')
    else:
        require(profile != 'alpha' or destination != 'testflight-external', 'Alpha is internal testing only')
        require(operation not in {'metadata', 'compliance', 'distribute'} or values['upload_run_id'], 'Later mutation requires completed uploaded state receipt')
        if operation == 'distribute':
            groups = [group.strip() for group in values['groups'].split(',')]
            require(len(groups) <= 100 and len(set(groups)) == len(groups) and
                    all(group and len(group) <= 100 and not any(ord(c) < 32 or ord(c) == 127 for c in group) for group in groups),
                    'Distribution requires existing unique groups')
            values['groups'] = ','.join(groups)
        else:
            require(not values['groups'], 'Groups are only for distribute')
    require(all('\n' not in value and '\r' not in value for value in values.values()), 'Invalid multiline workflow output')
    return values


def resolve_recovery(values, store):
    key = allocation(store.application, values['version'], values['build'])
    record = store.read('export-start', key) or {}
    kind, profile = record.get('kind'), record.get('profile')
    require(record.get('schema') == recovery.SCHEMA and record.get('run_id') == values['original_run_id']
            and (record.get('version'), record.get('build')) == (values['version'], values['build'])
            and (kind, profile) in {('standard', 'alpha'), ('standard', 'beta'), ('standard', 'release'),
                                    ('private-alpha', 'alpha'), ('private-alpha-presets', 'alpha'),
                                    ('external-beta', 'beta')},
            'Original run did not reserve this version/build in the manual recovery workflow')
    private_alpha = kind in recovery.ALPHA_KINDS
    alpha_presets = kind == 'private-alpha-presets'
    external_beta = kind == 'external-beta'
    values.update(profile=profile, recovery_kind=kind, private_alpha=str(private_alpha).lower(),
                  alpha_presets=str(alpha_presets).lower(),
                  private_beta=str(external_beta).lower(), external_beta=str(external_beta).lower(),
                  signing_runner_name=record.get('runner'))


def signing_runner(values, environment):
    dedicated_alpha = values.get('private_alpha') == 'true' and values.get('alpha_presets') != 'true'
    label_variable = 'PRIVATE_ALPHA_LABEL' if dedicated_alpha else 'SHARED_IOS_LABEL'
    labels = ['self-hosted', 'macOS', 'ARM64', environment.get(label_variable, '')]
    if values.get('recoverable') == 'true':
        if values['operation'] == 'recover-delivery':
            name = values['signing_runner_name']
        else:
            name_variable = 'PRIVATE_ALPHA_RUNNER_NAME' if dedicated_alpha else 'SHARED_IOS_RUNNER_NAME'
            name = environment.get(name_variable)
        labels.append(recovery.signing_runner_label(name))
        values['signing_runner_name'] = name
    values['signing_runner_labels'] = json.dumps(labels)


def tag_signing_mode(repository, tag, sha, api):
    require(repository == 'gcsagroup/aegis-browser' and re.fullmatch(r'[0-9a-f]{40}', sha) is not None,
            'Canonical tag/source required')
    ref = api('git/ref/tags/' + tag)
    item = ref['object']
    if item['type'] == 'commit':
        require(item['sha'] == sha, 'Candidate commit differs')
        return 'cloud'
    require(item['type'] == 'tag' and re.fullmatch(r'[0-9a-f]{40}', item['sha']) is not None, 'Unsupported candidate object')
    annotation = api('git/tags/' + item['sha'])
    require(annotation.get('object', {}).get('type') == 'commit' and annotation['object'].get('sha') == sha,
            'Annotated candidate points to another source')
    message = annotation.get('message', '')
    require(isinstance(message, str), 'Invalid candidate signing annotation')
    marker = 'aegis-ios-signing-v1\n'
    if not message.startswith(marker):
        require(not message.startswith('aegis-ios-signing-'), 'Unsupported candidate signing annotation')
        return 'cloud'
    options = json.loads(message[len(marker):], object_pairs_hook=unique_object, parse_constant=reject_constant)
    require(isinstance(options, dict) and set(options) == {'signingMode', 'sourceSha'} and
            options['sourceSha'] == sha and options['signingMode'] in {'manual', 'cloud'}, 'Invalid candidate signing annotation')
    return options['signingMode']


if __name__ == '__main__':
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    raw = os.environ.get('DELIVERY_INPUTS')
    require(raw is None or len(raw.encode()) <= 131072, 'Delivery inputs exceed bound')
    inputs = json.loads(raw, object_pairs_hook=unique_object, parse_constant=reject_constant) if raw else event.get('inputs') or {}
    values = normalize(os.environ['GITHUB_EVENT_NAME'], os.environ['GITHUB_REF'], inputs,
                       os.environ.get('DELIVERY_MODE', 'simple'), source_sha=os.environ.get('GITHUB_SHA'))
    if os.environ['GITHUB_EVENT_NAME'] == 'push':
        def github(path):
            result = subprocess.run(['gh', 'api', 'repos/' + os.environ['GITHUB_REPOSITORY'] + '/' + path], capture_output=True)
            require(result.returncode == 0, 'Cannot read candidate signing annotation')
            return json.loads(result.stdout)
        values['signing_mode'] = tag_signing_mode(os.environ['GITHUB_REPOSITORY'], values['tag'], os.environ['GITHUB_SHA'], github)
    require(values['operation'] not in {'package-upload', 'recover-delivery'} or os.environ.get('GITHUB_RUN_ATTEMPT', '1') == '1',
            'New package upload cannot be rerun; reconcile the original run before selecting a new build')
    if values['operation'] == 'recover-delivery':
        resolve_recovery(values, Records(GitHub('gcsagroup/aegis-browser'), 1348409663, '6827988433'))
    signing_runner(values, os.environ)
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        for key, value in sorted(values.items()):
            output.write(key+'='+value+'\n')
