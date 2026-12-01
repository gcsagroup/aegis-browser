import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile


spec = importlib.util.spec_from_file_location('vm', Path(__file__).with_name('android-vm-package.py'))
vm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vm)


class VmHandoffTests(unittest.TestCase):
    def setUp(self):
        self.identity = {'version': '0.8.0', 'build': '1', 'sha': 'a' * 40, 'tree': 'b' * 40}
        self.plan = {'operation': 'package', 'version': '0.8.0', 'build': '1', 'profile': 'alpha',
                     'signing_route': 'operator-vm', 'destination': 'artifacts', 'package_source_sha': 'a' * 40}
        self.builder = {'id': 20, 'runner_id': 37, 'runner_name': 'builder'}
        self.producer = {'repository': vm.archive.REPOSITORY, 'runId': '42', 'attempt': '1',
                         'runner': 'builder', 'source': self.identity, 'operation': 'package', 'profile': 'alpha',
                         'trees': {'v8': 'c' * 40, 'chromium': 'd' * 40}, 'sha256': {'unsigned.aab': '1' * 64}}

    def test_only_the_exact_unsigned_alpha_producer_is_admitted(self):
        with patch.dict(os.environ, {'AEGIS_ANDROID_RELEASE_RUNNER_NAME': 'builder'}):
            record = vm.handoff_record(self.plan, self.identity, {}, self.producer, 42, self.builder)
            self.assertEqual(record['builderRunnerId'], 37)
            self.assertEqual(record['producer']['sha256'], self.producer['sha256'])
            for change in ({'runId': '41'}, {'attempt': '2'}, {'profile': 'beta'}, {'runner': 'other'},
                           {'trees': {}}, {'source': {**self.identity, 'tree': 'f' * 40}}, {'sha256': {}}):
                with self.subTest(change=change), self.assertRaises(ValueError):
                    vm.handoff_record(self.plan, self.identity, {}, {**self.producer, **change}, 42, self.builder)

    def test_replay_takes_no_key_and_does_not_depend_on_an_unexpired_artifact(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp).resolve()
            jar = home / 'tools/bundletool.jar'
            jar.parent.mkdir()
            jar.write_bytes(b'fixture-tool')
            final = home / 'sealed-alpha/1'
            final.mkdir(parents=True, mode=0o700)
            final.parent.chmod(0o700)
            record = {'admission': {'runId': 42}, 'producer': self.producer}
            (final / 'receipt.json').write_text(json.dumps({'handoff': record}))
            env = {'GITHUB_ACTIONS': '', 'AEGIS_ANDROID_CERT_SHA256': 'c' * 64,
                   'AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256': vm.archive.sha256(jar)}
            with (patch.dict(os.environ, env), patch.object(vm.inputs, 'private_home', return_value=home),
                  patch.object(vm.delivery, 'source_identity', return_value=self.identity),
                  patch.object(vm, 'read_handoff', side_effect=AssertionError('unexpected API lookup')),
                  patch.object(vm.getpass, 'getpass', side_effect=AssertionError('unexpected key access')),
                  patch.object(vm, 'verify_sealed', return_value='verified') as verify,
                  patch.object(os, 'umask')):
                self.assertEqual(vm.package_vm(42), 'verified')
                verify.assert_called_once_with(final, self.identity, record, 'c' * 64, jar)
                with self.assertRaisesRegex(ValueError, 'another run'):
                    vm.package_vm(43)

    def test_attestation_binds_the_run_artifact_bytes_and_allocation(self):
        record = {'producer': self.producer}
        body = io.BytesIO()
        with zipfile.ZipFile(body, 'w') as zipped:
            zipped.writestr('vm-handoff.sha256', vm.digest_record(record) + '\n')
        data = body.getvalue()
        row = {'name': 'android-vm-handoff-42-1', 'id': 99, 'size_in_bytes': len(data), 'expired': False,
               'digest': 'sha256:' + hashlib.sha256(data).hexdigest()}
        with (patch.object(vm.api, '_api_items', return_value=[row]),
              patch.object(vm.api, '_download_actions_artifact_zip', side_effect=lambda _, path: path.write_bytes(data))):
            vm.verify_handoff_artifact(42, record)
            altered = copy.deepcopy(record)
            altered['producer']['sha256']['unsigned.aab'] = '2' * 64
            with self.assertRaisesRegex(ValueError, 'allocation differ'):
                vm.verify_handoff_artifact(42, altered)
            with self.assertRaisesRegex(ValueError, 'Missing or ambiguous'):
                vm.verify_handoff_artifact(43, record)
            row['digest'] = 'sha256:' + '0' * 64
            with self.assertRaisesRegex(ValueError, 'digest differs'):
                vm.verify_handoff_artifact(42, record)


if __name__ == '__main__':
    unittest.main()
