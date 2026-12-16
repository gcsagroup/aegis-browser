import importlib.util
from pathlib import Path
import unittest


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


plan = load('android_delivery_plan', 'android-delivery-plan.py')
receipt = load('android_delivery_receipt', 'android-delivery-receipt.py')
SHA = 'a' * 40


class PlanTests(unittest.TestCase):
    def test_four_part_product_mapping_preserves_upgrade_order_and_legacy_tags(self):
        mapping = receipt.android_version.coordinates
        self.assertEqual(mapping('12.0.0.453'), ('12.0.0.453', 2008000453))
        self.assertLess(mapping('12.0.0.9999')[1], mapping('12.0.1.1')[1])
        self.assertLess(mapping('12.9.9.9999')[1], mapping('13.0.0.1')[1])
        self.assertIsNone(receipt.android_version.product_from_coordinates('12.0.0.453', '2008010453'))
        self.assertLess(mapping('99.9.9.9999')[1], receipt.MAX_CODE)
        self.assertEqual(receipt.require_version_code('12.0.0.452', '2007000452'), 2007000452)
        with self.assertRaises(ValueError):
            receipt.require_version_code('12.0.0.453', '2007000453')
        self.assertEqual(plan.candidate_tag('12.0.0.453', 'alpha', '2008000453'),
                         'candidate/android/v12.0.0.453-alpha')
        self.assertEqual(plan.candidate_tag('7.2.0.339', 'release', '2007000339'),
                         'candidate/android/7.2.0.339-release.2007000339')

    def simple(self, **inputs):
        base = {'operation': '查询状态 / Status', 'product': 'Alpha · 仅内测 / Internal only',
                'version': '7.2.0.339', 'build': '2007000339'}
        base.update(inputs)
        return plan.normalize('workflow_dispatch', 'refs/heads/main', base, source_sha=SHA)

    def test_labels_and_version_binding(self):
        status = self.simple()
        self.assertEqual(status['operation'], 'status-query')
        self.assertEqual(status['destination'], 'play-internal')
        self.assertEqual(self.simple(operation='发布核对 / Release Wait')['operation'], 'status-release-wait')
        self.assertEqual(self.simple(operation='Release Wait', product='Release')['operation'], 'status-release-wait')
        uploaded = self.simple(operation='打包并上传 / Package and upload', product='Release · 通用 / Universal')
        self.assertEqual((uploaded['destination'], uploaded['track']), ('play-draft', 'internal'))
        older = self.simple(version='6.1.0.266', build='2006000266', operation='仅打包 / Package')
        self.assertEqual(older['destination'], 'artifacts')
        self.assertEqual(receipt.require_version_code('6.1.0.266', '2006000266'), 2006000266)

    def test_operator_vm_requires_pinned_simple_alpha_package(self):
        inputs = dict(operation='Package', version='0.8.0', build='1', expected_source_sha=SHA,
                      signing_route='operator-vm')
        self.assertEqual(self.simple(**inputs)['signing_route'], 'operator-vm')
        for changes in ({'product': 'Beta'}, {'product': 'Release'}, {'operation': 'Status'},
                        {'operation': 'Package and upload'}, {'expected_source_sha': ''}, {'approved_source_sha': SHA}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.simple(**{**inputs, **changes})

    def test_rejections(self):
        with self.assertRaises(ValueError):
            self.simple(operation='打包并上传 / Package and upload', product='Release', build='2007000340')
        with self.assertRaises(ValueError):
            plan.normalize('workflow_dispatch', 'refs/heads/main',
                           {'operation': '仅打包 / Package', 'product': '自动 / Auto', 'target': '7.2.0.339(2007000339)',
                            'advanced': '{}'}, mode='full', source_sha=SHA)
        with self.assertRaises(ValueError):
            plan.normalize('workflow_dispatch', 'refs/heads/main',
                           {'operation': '完整模式 / Full', 'product': 'Release', 'target': '7.2.0.339(2007000339)',
                            'advanced': '{"operation":"package-upload"}'}, mode='full', source_sha=SHA)
        with self.assertRaises(ValueError):
            plan.normalize('workflow_dispatch', 'refs/heads/main',
                           {'operation': '打包并上传 / Package and upload', 'product': 'Release',
                            'version': '7.2.0.339', 'build': '2007000339'}, attempt='2')
        with self.assertRaises(ValueError):
            self.simple(approved_source_sha='b' * 40)
        with self.assertRaises(ValueError):
            plan.normalize('workflow_dispatch', 'refs/heads/main',
                           {'operation': '完整模式 / Full', 'product': 'Release',
                            'target': receipt.encode('release', '7.2.0.339', '2007000339', 9, 9, 1, 'ab' * 32),
                            'advanced': '{"operation":"distribute","track":"internal","userFraction":"0.10"}'},
                           mode='full', source_sha=SHA)
        distributed = plan.normalize('workflow_dispatch', 'refs/heads/main',
                                     {'operation': '完整模式 / Full', 'product': 'Auto',
                                      'target': receipt.encode('beta', '7.2.0.339', '2007000339', 9, 8, 1, 'ab' * 32),
                                      'advanced': '{"operation":"distribute","track":"beta","userFraction":"0.1"}'},
                                     mode='full', source_sha=SHA)
        self.assertEqual(distributed['user_fraction'], '0.1')
        self.assertEqual(distributed['destination'], 'play-beta')

    def test_only_manual_simple_package_can_pin_its_dispatch_source(self):
        inputs = {'operation': 'Package', 'version': '0.8.0', 'build': '1',
                  'expected_source_sha': SHA}
        self.assertEqual(self.simple(**inputs)['package_source_sha'], SHA)
        for changes in ({'operation': 'Package and upload'}, {'operation': 'Status'},
                        {'expected_source_sha': 'b' * 40}, {'expected_source_sha': SHA[:8]},
                        {'approved_source_sha': SHA}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.simple(**{**inputs, **changes})
        with self.assertRaises(ValueError):
            plan.normalize('workflow_dispatch', 'refs/heads/main',
                           {'operation': 'Package', 'product': 'Alpha', 'target': '0.8.0(1)',
                            'expected_source_sha': SHA}, mode='full', source_sha=SHA)


if __name__ == '__main__':
    unittest.main()
