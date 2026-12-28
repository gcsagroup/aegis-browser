import importlib.util
import json
from pathlib import Path
import unittest
from unittest import mock

FILE = Path(__file__).with_name('ios-delivery-plan.py')
spec = importlib.util.spec_from_file_location('ios_delivery_plan', FILE)
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)


class DeliveryPlanTests(unittest.TestCase):
    def test_approved_bot_source_is_bound_before_any_package_or_read_route(self):
        inputs = dict(operation='Package and upload', version='1.1.0', build='4', product='Beta', approved_source_sha='a'*40)
        for mode in ['simple', 'full']:
            value = planner.normalize('workflow_dispatch', 'refs/heads/main', inputs, mode, source_sha='a'*40)
            self.assertEqual((value['profile'], value['destination']), ('beta', 'testflight'))
            for bad in ['b'*40, '', None]:
                with self.assertRaises(ValueError):
                    planner.normalize('workflow_dispatch', 'refs/heads/main', inputs, mode, source_sha=bad)

    def test_tags_default_to_cloud_and_explicit_modes_cannot_change_source(self):
        sha = 'a' * 40
        def fixture(message, target=sha):
            return lambda path: ({'object': {'type': 'tag', 'sha': 'b' * 40}} if path.startswith('git/ref/') else
                                 {'object': {'type': 'commit', 'sha': target}, 'message': message})
        tag = 'candidate/ios/0.8.0-beta.501'
        for mode in ['cloud', 'manual']:
            message = 'aegis-ios-signing-v1\n' + json.dumps({'signingMode': mode, 'sourceSha': sha})
            self.assertEqual(planner.tag_signing_mode('gcsagroup/aegis-browser', tag, sha, fixture(message)), mode)
            with self.assertRaises(ValueError):
                planner.tag_signing_mode('gcsagroup/aegis-browser', tag, sha, fixture(message, 'c'*40))
            with self.assertRaises(ValueError):
                planner.tag_signing_mode('gcsagroup/aegis-browser', tag, sha, fixture(message.replace(sha, 'c'*40)))
        self.assertEqual(planner.tag_signing_mode('gcsagroup/aegis-browser', tag, sha, fixture('ordinary candidate')), 'cloud')
        lightweight = lambda _path: {'object': {'type': 'commit', 'sha': sha}}
        self.assertEqual(planner.tag_signing_mode('gcsagroup/aegis-browser', tag, sha, lightweight), 'cloud')
        with self.assertRaises(ValueError):
            planner.tag_signing_mode('gcsagroup/aegis-browser', tag, 'c'*40, lightweight)

    def test_malformed_manual_override_stops_instead_of_using_cloud_default(self):
        sha = 'a'*40
        messages = ['aegis-ios-signing-v1\r\n{}', 'aegis-ios-signing-v2\n{}',
                    'aegis-ios-signing-v1\n{}',
                    'aegis-ios-signing-v1\n'+json.dumps({'signingMode': 'fallback', 'sourceSha': sha}),
                    'aegis-ios-signing-v1\n'+json.dumps({'signingMode': 'manual', 'sourceSha': sha, 'extra': True}),
                    'aegis-ios-signing-v1\n'+f'{{"signingMode":"cloud","signingMode":"manual","sourceSha":"{sha}"}}']
        for message in messages:
            def api(path):
                return ({'object': {'type': 'tag', 'sha': 'b'*40}} if path.startswith('git/ref/') else
                        {'object': {'type': 'commit', 'sha': sha}, 'message': message})
            with self.subTest(message=message), self.assertRaises(ValueError):
                planner.tag_signing_mode('gcsagroup/aegis-browser', 'candidate/ios/1.0.2-beta.12', sha, api)

    def test_full_fastlane_entrypoint_does_not_change_package_destination(self):
        value = planner.normalize('workflow_dispatch', 'refs/heads/main',
                                  dict(operation='Package', version='0.8.0', build='501', product='Beta',
                                       package_entrypoint='fastlane'), 'full')
        self.assertEqual((value['package_entrypoint'], value['destination'], value['signing_mode']), ('fastlane', 'artifacts', 'cloud'))

    def test_new_packages_default_to_cloud_with_explicit_manual_fallback(self):
        base = {'version': '0.8.0', 'build': '101', 'operation': 'Package'}
        for form in ['simple', 'full']:
            for profile in ['Alpha', 'Beta', 'Release']:
                for operation in ['Package', 'Package and upload', *(['Draft'] if form == 'full' else [])]:
                    values = dict(base, product=profile, operation=operation)
                    normalized = planner.normalize('workflow_dispatch', 'refs/heads/main', values, form)
                    self.assertEqual(normalized['signing_mode'], 'cloud')
                    self.assertEqual(normalized['archive_signing'], 'development')
                    self.assertEqual(planner.normalize('workflow_dispatch', 'refs/heads/main', dict(values, archive_signing='ad-hoc'), form)['archive_signing'], 'ad-hoc')
                    self.assertEqual(planner.normalize('workflow_dispatch', 'refs/heads/main', dict(values, archive_signing='unsigned'), form)['archive_signing'], 'unsigned')
                    self.assertEqual(planner.normalize('workflow_dispatch', 'refs/heads/main', dict(values, signing_mode='manual'), form)['signing_mode'], 'manual')
        for operation in ['Status', 'Package']:
            with self.assertRaises(ValueError):
                planner.normalize('workflow_dispatch', 'refs/heads/main', dict(base, operation=operation, signing_mode='fallback'))

    def test_external_beta_requires_simple_manual_testflight_and_internal_beta_is_rejected(self):
        inputs = dict(operation='Package and upload', product='Beta', signing_mode='manual',
                      version='1.0.3', build='13', private_beta='external')
        plan = planner.normalize('workflow_dispatch', 'refs/heads/main', inputs)
        self.assertEqual((plan['external_beta'], plan['destination'], plan['recovery_kind']),
                         ('true', 'testflight', 'external-beta'))
        with self.assertRaises(ValueError):
            planner.normalize('workflow_dispatch', 'refs/heads/main', inputs, 'full')
        for invalid in (dict(signing_mode='cloud'), dict(product='Release'), dict(operation='Package'),
                        dict(operation='Status'), dict(private_beta='yes')):
            with self.assertRaises(ValueError):
                planner.normalize('workflow_dispatch', 'refs/heads/main', inputs | invalid)

    def test_recovery_infers_product_and_runner_from_the_original_allocation(self):
        from product_delivery import Records
        from test_product_delivery import FakeGitHub
        inputs = dict(operation='恢复交付', version='1.1.0', build='37', original_run_id='3701')
        planned = planner.normalize('workflow_dispatch', 'refs/heads/main', inputs)
        self.assertEqual((planned['operation'], planned['signing_mode'], planned['destination'], planned['recoverable']),
                         ('recover-delivery', 'manual', 'testflight', 'true'))
        for change in (dict(original_run_id=''), dict(original_run_id='37/1'), dict(build='037')):
            with self.subTest(change=change), self.assertRaises(ValueError):
                planner.normalize('workflow_dispatch', 'refs/heads/main', inputs | change)
        with self.assertRaises(ValueError):
            planner.normalize('workflow_dispatch', 'refs/heads/main', inputs, 'full')
        runner_env = dict(SHARED_IOS_LABEL='shared-signing', PRIVATE_ALPHA_LABEL='private-signing',
                          SHARED_IOS_RUNNER_NAME='new shared runner', PRIVATE_ALPHA_RUNNER_NAME='new alpha runner')
        for profile, kind in (('alpha', 'standard'), ('beta', 'standard'), ('release', 'standard'),
                              ('alpha', 'private-alpha'), ('alpha', 'private-alpha-presets'),
                              ('beta', 'external-beta')):
            store = Records(FakeGitHub(), 123, '456')
            store.create('export-start', planner.allocation('456', '1.1.0', '37'),
                         dict(schema=planner.recovery.SCHEMA, version='1.1.0', build='37', run_id='3701',
                              kind=kind, profile=profile, runner='original runner'))
            resolved = dict(planned)
            planner.resolve_recovery(resolved, store)
            self.assertEqual((resolved['profile'], resolved['recovery_kind'], resolved['alpha_presets']),
                             (profile, kind, str(kind == 'private-alpha-presets').lower()))
            alpha_choice = ('presets' if kind == 'private-alpha-presets' else
                            'yes' if kind == 'private-alpha' else 'no')
            normal = dict(operation='Package and upload', product=profile.title(), signing_mode='manual',
                          version='1.1.0', build='37', private_alpha=alpha_choice,
                          private_beta='external' if kind == 'external-beta' else 'no')
            request = planner.normalize('workflow_dispatch', 'refs/heads/main', normal)
            self.assertEqual((request['recoverable'], request['recovery_kind']), ('true', kind))
            dedicated_alpha = kind == 'private-alpha'
            base_labels = ['self-hosted', 'macOS', 'ARM64', 'private-signing' if dedicated_alpha else 'shared-signing']
            planner.signing_runner(resolved, runner_env)
            self.assertEqual(resolved['signing_runner_name'], 'original runner')
            self.assertEqual(json.loads(resolved['signing_runner_labels']),
                             base_labels + [planner.recovery.signing_runner_label('original runner')])
            planner.signing_runner(request, runner_env)
            selected = 'new alpha runner' if dedicated_alpha else 'new shared runner'
            self.assertEqual(request['signing_runner_name'], selected)
            self.assertEqual(json.loads(request['signing_runner_labels']),
                             base_labels + [planner.recovery.signing_runner_label(selected)])

    def test_runner_affinity_is_required_only_for_enrolled_packages(self):
        normal = dict(operation='Package and upload', signing_mode='manual', version='1.1.0', build='37')
        for name in ('', 'mac\nforged=value', ' mac'):
            request = planner.normalize('workflow_dispatch', 'refs/heads/main', normal)
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'exact GitHub Actions signing runner name'):
                planner.signing_runner(request, {'SHARED_IOS_RUNNER_NAME': name})
        request = planner.normalize('workflow_dispatch', 'refs/heads/main', normal | {'signing_mode': 'cloud'})
        planner.signing_runner(request, {'SHARED_IOS_LABEL': 'shared-signing'})
        self.assertEqual(json.loads(request['signing_runner_labels']), ['self-hosted', 'macOS', 'ARM64', 'shared-signing'])
        self.assertFalse(request.get('signing_runner_name'))

    def test_private_alpha_requires_explicit_manual_simple_upload_from_main(self):
        inputs = dict(operation='Package and upload', product='Alpha', signing_mode='manual',
                      version='1.0.3', build='13', private_alpha='yes')
        plan = planner.normalize('workflow_dispatch', 'refs/heads/main', inputs)
        self.assertEqual((plan['private_alpha'], plan['private_beta'], plan['destination']),
                         ('true', 'false', 'testflight'))
        preset = dict(inputs, private_alpha='presets')
        ready_plan = planner.normalize('workflow_dispatch', 'refs/heads/main', preset)
        self.assertEqual((ready_plan['private_alpha'], ready_plan['alpha_presets']), ('true', 'true'))
        self.assertEqual(plan['alpha_presets'], 'false')
        self.assertEqual(planner.normalize('workflow_dispatch', 'refs/heads/main',
                                           dict(inputs, private_alpha='no'))['private_alpha'], 'false')
        self.assertEqual(planner.normalize('push', 'refs/tags/candidate/ios/1.0.3-alpha.13', {})['private_alpha'], 'false')
        for invalid in (dict(product='Beta'), dict(product='Release'), dict(product='Auto'),
                        dict(operation='Package'), dict(signing_mode='cloud'), dict(private_beta='yes'),
                        dict(private_alpha=''), dict(private_alpha='maybe')):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                planner.normalize('workflow_dispatch', 'refs/heads/main', dict(inputs, **invalid))
        for invalid in (dict(product='Beta'), dict(operation='Package'), dict(signing_mode='cloud')):
            with self.subTest(preset=invalid), self.assertRaises(ValueError):
                planner.normalize('workflow_dispatch', 'refs/heads/main', dict(preset, **invalid))
        for mode, ref in (('full', 'refs/heads/main'), ('simple', 'refs/heads/releases/ios/1.0')):
            with self.subTest(mode=mode, ref=ref), self.assertRaises(ValueError):
                planner.normalize('workflow_dispatch', ref, inputs, mode)
            with self.subTest(preset_mode=mode, ref=ref), self.assertRaises(ValueError):
                planner.normalize('workflow_dispatch', ref, preset, mode)

    def test_cloud_form_default_cannot_block_reads_or_reinterpret_existing_package_stages(self):
        for form in ['simple', 'full']:
            for operation in ['Status', 'Wait']:
                value = planner.normalize('workflow_dispatch', 'refs/heads/main',
                                          dict(operation=operation, version='1.0.2', build='10', signing_mode='cloud'), form)
                self.assertEqual(value['signing_mode'], '')
                self.assertEqual(value['manifest_sha256'], '')
        token = self.token(profile='beta', state='101')
        for operation in ['Upload', 'Wait', 'Metadata', 'Compliance', 'Distribute internal', 'Distribute external']:
            values = dict(operation=operation, source=token, signing_mode='cloud')
            if operation.startswith('Distribute'):
                values['groups'] = 'Existing group'
            plan = planner.normalize('workflow_dispatch', 'refs/heads/main', values, 'full')
            self.assertEqual(plan['signing_mode'], '')
            self.assertEqual(plan['manifest_sha256'], 'a'*64)

    def plan(self, inputs=None, event='workflow_dispatch', ref='refs/heads/main'):
        return planner._normalize_stage(event, ref, inputs if inputs is not None else dict(version='1.0.0(33)'))

    def token(self, profile='alpha', state='100', attempt='1', digest='a'*64):
        return planner.receipt.encode(profile, '1.0.0', '33', '100', state, attempt, digest)

    def store(self, **changes):
        return dict(operation='upload', source=self.token()) | changes

    def test_default_package_needs_one_combined_version_and_never_uploads(self):
        plan = self.plan()
        self.assertEqual([plan[k] for k in ['operation', 'profile', 'destination', 'tag']],
                         ['package', 'alpha', 'artifacts', ''])
        self.assertFalse(any(plan[k] for k in ['package_run_id', 'upload_run_id', 'source_attempt', 'manifest_sha256']))

    def test_package_draft_and_store_routes_for_each_audience(self):
        for profile in ['alpha', 'beta', 'release']:
            for operation in ['package', 'draft']:
                plan = self.plan(dict(operation=operation, version='1.0.0(33)', product=profile))
                self.assertEqual(plan['operation'], 'package')
                self.assertEqual(plan['destination'], 'github-draft' if operation == 'draft' else 'artifacts')
                self.assertEqual(plan['tag'], f'candidate/ios/v1.0.0.33-{profile}' if operation == 'draft' else '')
            for stage in ['upload', 'wait', 'status', 'metadata', 'compliance']:
                plan = self.plan(dict(operation=stage, source=self.token(profile, state='101')))
                self.assertEqual([plan[k] for k in ['profile', 'version', 'build', 'destination']],
                                 [profile, '1.0.0', '33', 'testflight'])
            for route in ['internal', 'external']:
                inputs = dict(operation='distribute-'+route, source=self.token(profile, state='101'), groups='Aegis Early access')
                if profile == 'alpha' and route == 'external':
                    with self.assertRaises(ValueError):
                        self.plan(inputs)
                else:
                    plan = self.plan(inputs)
                    self.assertEqual([plan[k] for k in ['operation', 'destination', 'groups']],
                                     ['distribute', 'testflight-'+route, 'Aegis Early access'])

    def test_receipt_keeps_independent_digest_original_run_and_exact_state_attempt(self):
        plan = self.plan(self.store(source=self.token('beta', state='123', attempt='3'), product='auto'))
        self.assertEqual([plan[k] for k in ['package_run_id', 'upload_run_id', 'source_attempt', 'manifest_sha256']],
                         ['100', '123', '3', 'a'*64])
        self.assertEqual(self.plan(self.store())['upload_run_id'], '')
        self.assertEqual(self.plan(self.store(product='alpha', version='1.0.0(33)'))['profile'], 'alpha')
        for changes in [dict(product='beta'), dict(version='2.0.0(33)'), dict(version='1.0.0(34)')]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.plan(self.store(**changes))

    def test_display_labels_and_operation_ids_have_identical_guards(self):
        for product, labels in planner.receipt.PRODUCT_LABELS.items():
            expected = 'alpha' if product == 'auto' else product
            for label in labels:
                self.assertEqual(self.plan(dict(version='1.0.0(33)', product=label))['profile'], expected)
        for operation, labels in planner.receipt.OPERATION_LABELS.items():
            inputs = dict(version='1.0.0(33)') if operation in {'package', 'draft'} else dict(source=self.token('beta', state='101'))
            if operation.startswith('distribute-'):
                inputs['groups'] = 'Aegis Early access'
            for label in labels:
                self.assertEqual(self.plan(dict(inputs, operation=label)), self.plan(dict(inputs, operation=operation)))
        for label in planner.receipt.OPERATION_LABELS['distribute-external']:
            with self.assertRaises(ValueError):
                self.plan(dict(operation=label, source=self.token(state='101'), groups='group'))

    def test_tag_derives_identity_and_only_packages_private_draft(self):
        current = self.plan({}, event='push', ref='refs/tags/candidate/ios/v1.1.0.48-beta')
        self.assertEqual([current[key] for key in ['version', 'build', 'profile', 'destination']],
                         ['1.1.0', '48', 'beta', 'github-draft'])
        for profile in ['alpha', 'beta', 'release']:
            plan = self.plan({}, event='push', ref='refs/tags/candidate/ios/1.0.0-'+profile+'.33')
            self.assertEqual([plan[k] for k in ['operation', 'profile', 'version', 'build', 'destination']],
                             ['package', profile, '1.0.0', '33', 'github-draft'])
            self.assertEqual(plan['signing_mode'], 'cloud')
        for ref in ['refs/heads/main', 'refs/tags/v1.0.0', 'refs/tags/candidate/ios/1.0.0-release.0',
                    'refs/tags/candidate/ios/1.0.0-release.33\n', 'refs/tags/candidate/ios/'+('1'*100)+'.0-alpha.33']:
            with self.assertRaises(ValueError):
                self.plan({}, event='push', ref=ref)
        with self.assertRaises(ValueError):
            self.plan({'profile': 'beta'}, event='push', ref='refs/tags/candidate/ios/1.0.0-alpha.33')

    def test_malformed_receipts_and_legacy_partial_fields_fail_before_protected_jobs(self):
        token = self.token()
        cases = ['', token+'\n', token+' ', token.upper(), token.replace(':100:', ':0:', 1),
                 token.replace(':100:', ':01:', 1), token.replace(':1:', ':0:', 1), token[:-1],
                 token.replace('aegis-ios-v1', 'aegis-ios-v2'), 'x'*257, token+':extra',
                 token.replace(':alpha:', ':unknown:'), token.replace(':1.0.0:', ':1.0.0.0:')]
        for source in cases:
            with self.subTest(source=source), self.assertRaises(ValueError):
                self.plan(self.store(source=source))
        for name in ['destination', 'tag', 'package_run_id', 'upload_run_id', 'source_attempt', 'manifest_sha256', 'profile', 'build', 'unknown']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.plan(self.store(**{name: 'x'}))

    def test_cross_route_inputs_and_unuploaded_later_mutations_are_rejected(self):
        cases = [dict(version='1.0.0(0)'), dict(version='1.0.0(33)\n'),
                 dict(version='1.0.0'), dict(version='1.0.0(33) ', operation='package'),
                 dict(version='1.0.0(33)', operation='submit'),
                 dict(version='1.0.0(33)', product='unknown'),
                 dict(version='1.0.0(33)', source=self.token()),
                 dict(version='1.0.0(33)', groups='group'),
                 self.store(groups='group'), self.store(stage_input='{"x":true}')]
        for stage in ['metadata', 'compliance', 'distribute-internal']:
            cases.append(self.store(operation=stage))
        for inputs in cases:
            with self.subTest(inputs=inputs), self.assertRaises(ValueError):
                self.plan(inputs)
        for groups in ['', 'group,group', 'group\nx', 'x'*101]:
            with self.assertRaises(ValueError):
                self.plan(dict(operation='distribute-internal', source=self.token(state='101'), groups=groups))

    def test_metadata_json_is_bounded_object_and_cannot_inject_outputs(self):
        inputs = self.store(operation='metadata', source=self.token(state='101'), stage_input='{"text":"line1\\nline2"}')
        self.assertNotIn('\n', self.plan(inputs)['stage_input'])
        for value in ['[]', 'null', '{', '{"text":"'+('x'*64001)+'"}']:
            inputs['stage_input'] = value
            with self.assertRaises(ValueError):
                self.plan(inputs)
        with self.assertRaises(ValueError):
            self.plan(event='pull_request')
        with self.assertRaises(ValueError):
            self.plan(ref='refs/heads/foreign')


class SimpleFullFormTests(unittest.TestCase):
    def token(self, profile='alpha', state='100', attempt='1', digest='a'*64):
        return planner.receipt.encode(profile, '1.0.0', '33', '100', state, attempt, digest)

    def form(self, mode='simple', **inputs):
        return planner.normalize('workflow_dispatch', 'refs/heads/main', inputs, mode)

    def test_status_uses_exact_version_build_without_any_package_provenance(self):
        for mode in ['simple', 'full']:
            for profile in ['Auto', 'Alpha', 'Beta', 'Release']:
                value = self.form(mode, operation='Status', version='1.0.0', build='35', product=profile)
                self.assertEqual((value['operation'], value['version'], value['build']), ('status-query', '1.0.0', '35'))
                for field in ['profile', 'package_run_id', 'upload_run_id', 'source_attempt', 'manifest_sha256']:
                    self.assertEqual(value[field], '', 'Status cannot invent package provenance')

    def test_simple_package_remains_package_only_with_explicit_product(self):
        for profile in ['alpha', 'beta', 'release']:
            value = self.form(operation='package', product=profile, version='1.0.0', build='36')
            self.assertEqual((value['operation'], value['profile'], value['destination']), ('package', profile, 'artifacts'))

    def test_new_package_upload_has_no_external_source_and_wait_is_read_only(self):
        for mode in ['simple', 'full']:
            value = self.form(mode, operation='package-upload', version='1.0.0', build='36', product='beta')
            self.assertEqual((value['operation'], value['profile'], value['destination']), ('package-upload', 'beta', 'testflight'))
            self.assertFalse(value['package_run_id'] or value['manifest_sha256'])
            wait = self.form(mode, operation='wait', version='1.0.0', build='35')
            self.assertEqual(wait['operation'], 'status-wait')
            for extra in [dict(source=self.token()), dict(groups='group'), dict(stage_input='{"x":1}')]:
                with self.assertRaises(ValueError):
                    self.form('full', operation='package-upload', version='1.0.0', build='36', **extra)

    def test_same_run_uploaded_receipt_keeps_completed_state_distinct_from_package_only(self):
        before = planner.receipt.encode('alpha', '1.0.0', '36', 100, 100, 1, 'a'*64)
        after = planner.receipt.encode('alpha', '1.0.0', '36', 100, 100, 1, 'a'*64, uploaded=True)
        self.assertEqual(planner.receipt.decode(before)['upload_run_id'], '')
        self.assertEqual(planner.receipt.decode(after)['upload_run_id'], '100')
        value = self.form('full', operation='metadata', source=after)
        self.assertEqual((value['package_run_id'], value['upload_run_id'], value['manifest_sha256']), ('100', '100', 'a'*64))
        for bad in [after.replace(':uploaded', ':unknown'), after.replace(':100:100:', ':100:101:'), after.replace(':uploaded', '')]:
            with self.assertRaises(ValueError):
                planner.receipt.decode(bad)

    def test_missing_or_malicious_identity_is_rejected_before_credentials(self):
        for changes in [dict(version=''), dict(build=''), dict(version='1.0.0(35)'), dict(version='1.0.0\n'),
                        dict(build='01'), dict(build='0'), dict(build='1;uname'), dict(version='$(id)'), dict(build='1'*11)]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.form(**(dict(operation='status', version='1.0.0', build='35') | changes))

    def test_version_build_never_authorizes_upload_or_later_mutation(self):
        for mode in ['simple', 'full']:
            for op in ['upload', 'metadata', 'compliance', 'distribute-internal', 'distribute-external']:
                with self.subTest(mode=mode, op=op), self.assertRaises(ValueError):
                    self.form(mode, operation=op, version='1.0.0', build='35')

    def test_full_mode_pins_original_package_and_state_for_all_mutations(self):
        for operation in ['upload', 'wait', 'metadata', 'compliance', 'distribute-internal', 'distribute-external']:
            fields = dict(operation=operation, source=self.token('beta', state='123', attempt='3'))
            if operation.startswith('distribute-'):
                fields['groups'] = 'Existing group'
            if operation in ['metadata', 'compliance']:
                fields['stage_input'] = '{"authorization":"reviewed"}'
            value = self.form('full', **fields)
            self.assertEqual([value[x] for x in ['package_run_id', 'upload_run_id', 'source_attempt', 'manifest_sha256']],
                             ['100', '123', '3', 'a'*64])
            with self.assertRaises(ValueError):
                self.form('full', **(fields | dict(build='34', version='1.0.0')))
        with self.assertRaises(ValueError):
            self.form('full', operation='distribute-external', source=self.token('alpha', state='123'), groups='group')

    def test_status_cannot_smuggle_state_or_stage_configuration(self):
        for extra in [dict(source=self.token()), dict(groups='group'), dict(stage_input='{"usesNonExemptEncryption":false}')]:
            with self.assertRaises(ValueError):
                self.form('full', operation='status', version='1.0.0', build='35', **extra)

    def test_full_json_and_both_entrypoint_boundaries_are_strict(self):
        for raw in ['[]', 'null', '{', '{"x":1,"x":2}', '{"x":NaN}', ' '*64001]:
            with self.assertRaises(ValueError):
                self.form('full', operation='metadata', source=self.token(state='123'), stage_input=raw)
        for mode in ['unknown', 'Simple']:
            with self.assertRaises(ValueError):
                self.form(mode, version='1.0.0', build='35')
        for event, ref in [('pull_request', 'refs/heads/main'), ('workflow_dispatch', 'refs/heads/foreign')]:
            with self.assertRaises(ValueError):
                planner.normalize(event, ref, dict(version='1.0.0', build='35'))
        retired_ref = 'refs/heads/releases/ios/1.0'
        package_inputs = dict(version='1.0.2', build='18', product='Release', operation='Package and upload')
        self.assertEqual(planner.admitted_line_refs(), {'refs/heads/main'})
        with self.assertRaisesRegex(ValueError, 'admitted release line'):
            planner.normalize('workflow_dispatch', retired_ref, package_inputs)
        with mock.patch.object(planner, 'admitted_line_refs', return_value={'refs/heads/main', retired_ref}):
            maintenance = planner.normalize('workflow_dispatch', retired_ref, package_inputs)
        self.assertEqual(maintenance['operation'], 'package-upload')
        self.assertEqual(maintenance['profile'], 'release')
        for profile in ['alpha', 'beta', 'release']:
            value = planner.normalize('push', f'refs/tags/candidate/ios/1.0.0-{profile}.36', {})
            self.assertEqual((value['operation'], value['profile'], value['destination']), ('package', profile, 'github-draft'))
        with self.assertRaises(ValueError):
            planner.normalize('push', 'refs/tags/candidate/ios/1.0.0-alpha.36', {}, 'full')


if __name__ == '__main__':
    unittest.main()
