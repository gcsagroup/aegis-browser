"""功能和版本门禁回归；临时文件仅模拟元数据及日志，不是实机验收。"""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import shutil
import subprocess  # nosec B404 - 临时测试仓库的固定 Git 参数，不启用 shell。
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location('contract', Path(__file__).with_name('release-contract.py'))
contract = importlib.util.module_from_spec(spec)
spec.loader.exec_module(contract)


class ContractTests(unittest.TestCase):
    def test_regular_mac_candidate_accepts_only_the_bridge_cutover(self):
        product = '0.8.0.1'
        header = ('inline constexpr char kProductVersion[] = "0.8.0.1";\n'
                  'inline constexpr char kProductVersionLabel[] = "Ver 0.8.0 (001)";\n'
                  'inline constexpr unsigned kMacInstallSerial = 396;\n')
        self.write(self.src / self.header, header)
        self.write(self.browser / 'overlay' / self.header, header)
        self.write(self.browser / 'scripts/package.sh', 'APP_VERSION="${AEGIS_PACKAGE_VERSION:-0.8.0.1}"')
        self.assertEqual(contract.validate_version(self.src, self.browser, '10.1.0.395', platform='mac'), (product, 1))
        for previous, platform in (('10.1.0.394', 'mac'), ('9.2.0.379', 'mac'), ('10.1.0.395', 'windows')):
            with self.subTest(previous=previous, platform=platform), self.assertRaises(ValueError):
                contract.validate_version(self.src, self.browser, previous, platform=platform)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.browser = self.root / 'browser'
        self.src = self.root / 'src'
        self.header = Path('chrome/browser/ui/webui/help/aegis_github_update.h')
        self.write(self.src / self.header, 'inline constexpr char kProductVersion[] = "2.1.0.126";\n'
                                          'inline constexpr char kProductVersionLabel[] = "Ver 2.1 (126)";')
        self.write(self.browser / 'overlay' / self.header, (self.src / self.header).read_text())
        self.write(self.browser / 'scripts/package.sh', 'APP_VERSION="${AEGIS_PACKAGE_VERSION:-2.1.0.126}"')
        self.write(self.browser / 'args/aegis-android.gn',
                   'android_override_version_name = "Ver 2.1 (126)"\nandroid_override_version_code = "2001000126"')
        self.android_patch = self.browser / 'patches-android/0001-version.patch'
        self.write(self.android_patch.parent / 'series', self.android_patch.name)
        target = self.header.as_posix()
        self.write(self.android_patch, f'diff --git a/{target} b/{target}\nnew file mode 100644\n'
                   f'--- /dev/null\n+++ b/{target}\n@@ -0,0 +1,2 @@\n+'
                   + (self.src / self.header).read_text().replace('\n', '\n+') + '\n')
        self.write(self.browser / 'overlay/chrome/common/aegis/features.h', 'BASE_DECLARE_FEATURE(kAegisEnabled);')
        self.features = {'schemaVersion': 1, 'features': [
            {'id': 'kAegisEnabled', 'platforms': sorted(contract.PLATFORMS)}]}
        self.save_features()
        self.write(self.root / 'native.log', '仅夹具：运行了一个测试。')

    @staticmethod
    def write(path, text):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def save_features(self):
        self.write(self.browser / 'release-feature-contract.json', json.dumps(self.features))

    def test_native_targets_require_distinct_build_target_names(self):
        for targets in ('unit_tests', ['-t'], ['../target'], ['x', 'x'], [None]):
            with self.subTest(targets=targets):
                self.features['features'][0]['nativeTargets'] = targets
                self.save_features()
                with self.assertRaisesRegex(ValueError, '原生构建目标'):
                    contract.load(self.browser)

    def receipt(self):
        _, sha = contract.load(self.browser)
        return {'featureContractSha256': sha, 'featureChecks': {
            'kAegisEnabled': {'status': 'passed', 'executed': 1, 'file': 'native.log',
                              'sha256': contract.digest(self.root / 'native.log')}}}

    def validate(self, receipt):
        features, sha = contract.load(self.browser)
        contract.validate_features(receipt, features, sha, 'mac-arm64', self.root)

    def test_complete_version_and_next_build(self):
        self.assertEqual(contract.validate_version(self.src, self.browser, 125), ('2.1.0.126', 126))
        with self.assertRaisesRegex(ValueError, '递增'):
            contract.validate_version(self.src, self.browser, 126)

    def test_repository_package_default_matches_product_version(self):
        # Read the actual product files, not a self-consistent synthetic version.
        browser = Path(__file__).resolve().parents[1]
        version, number = contract.validate_version(browser / 'overlay', browser)
        self.assertEqual(int(version.split('.')[-1]), number)

    def test_independent_android_candidate_uses_its_own_header(self):
        text = (self.src / self.header).read_text()
        android_src = self.root / 'android-src'
        self.write(android_src / self.header, text + '\n')
        desktop = ('inline constexpr char kProductVersion[] = "2.1.1.1";\n'
                   'inline constexpr unsigned kMacInstallSerial = 127;\n'
                   'inline constexpr char kProductVersionLabel[] = "Ver 2.1.1 (001)";')
        self.write(self.src / self.header, desktop)
        self.write(self.browser / 'overlay' / self.header, desktop)
        package = self.browser / 'scripts/package.sh'
        package.write_text(package.read_text().replace('2.1.0.126', '2.1.1.1'))
        self.assertEqual(contract.validate_version(self.src, self.browser, '2.1.0.126', platform='windows'), ('2.1.1.1', 1))
        for previous in ('2.1.1.1', '2.1.1.2', '2.2.0.1'):
            with self.assertRaisesRegex(ValueError, '递增'):
                contract.validate_version(self.src, self.browser, previous, platform='windows')
        self.assertEqual(contract.validate_version(android_src, self.browser, platform='android'), ('2.1.0.126', 126))
        with self.assertRaisesRegex(ValueError, '版本头不一致'):
            contract.validate_version(self.src, self.browser, platform='android')

    def test_current_major_uses_continuous_android_code(self):
        for path in [self.src / self.header, self.browser / 'overlay' / self.header,
                     self.browser / 'scripts/package.sh', self.browser / 'args/aegis-android.gn', self.android_patch]:
            text = path.read_text().replace('2.1.0.126', '5.0.0.208').replace(
                'Ver 2.1 (126)', 'Ver 5.0 (208)').replace('2001000126', '2005000208')
            path.write_text(text)
        self.assertEqual(contract.validate_version(self.src, self.browser, 207), ('5.0.0.208', 208))
        path = self.browser / 'args/aegis-android.gn'
        text = path.read_text()
        for code in ['0', '2100000001', '5000000208']:
            path.write_text(text.replace('2005000208', code))
            with self.assertRaisesRegex(ValueError, '超出发行范围'):
                contract.validate_version(self.src, self.browser)

    def test_android_history_rejects_equal_and_lower_code(self):
        repo = self.root / 'history-product'
        browser = repo / 'apps/browser'
        shutil.copytree(self.browser, browser)
        executable = str(Path(shutil.which('git')).resolve(strict=True))
        def git(*args):
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
            return subprocess.check_output([executable, '-C', str(repo), *args],  # nosec B603
                                           text=True, timeout=30, shell=False)
        git('init', '-q'); git('config', 'user.name', 'test')
        git('config', 'user.email', 'test@example.invalid')
        git('add', 'apps'); git('commit', '-qm', '保留既有 Android 版本')
        for code in [2001000126, 2001000125]:
            with self.assertRaisesRegex(ValueError, '必须高于'):
                contract.validate_android_history(browser, code, 'Ver 5.0 (208)')
        contract.validate_android_history(browser, 2005000208, 'Ver 5.0 (208)')
        # 已提交当前版本时必须继续找到前一不同版本，不能与自身比较。
        path = browser / 'args/aegis-android.gn'
        path.write_text(path.read_text().replace('2001000126', '2005000208').replace(
            'Ver 2.1 (126)', 'Ver 5.0 (208)'))
        git('add', 'apps'); git('commit', '-qm', '新版本')
        contract.validate_android_history(browser, 2005000208, 'Ver 5.0 (208)')
        shallow = self.root / 'shallow-product'
        git('clone', '--quiet', '--depth=1', repo.as_uri(), str(shallow))
        with self.assertRaisesRegex(ValueError, '浅克隆'):
            contract.validate_android_history(shallow / 'apps/browser', 2005000208,
                                              'Ver 5.0 (208)')

    def test_platform_test_selection_is_not_allowed_to_escape_scope(self):
        row = self.features['features'][0]
        row['platforms'] = ['mac-arm64']
        for selection in [{'win-x64': ['ExampleTest.*']}, {'mac-arm64': []},
                          {'mac-arm64': ['ExampleTest.*:-ImportantTest.*']}]:
            row['testFiltersByPlatform'] = selection
            self.save_features()
            with self.assertRaisesRegex(ValueError, '测试'):
                contract.load(self.browser)

    def test_latest_features_have_existing_desktop_regression_entries(self):
        browser = Path(__file__).resolve().parents[1]
        features, _ = contract.load(browser)
        by_id = {row['id']: row for row in features['features']}
        import fnmatch
        import re
        tests = set()
        for path in (browser / 'overlay').rglob('*test.cc'):
            for fixture, name in re.findall(
                    r'(?:IN_PROC_BROWSER_TEST_F|TEST_F|TEST)\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)',
                    path.read_text()):
                tests.add(fixture + '.' + name)
        for key in ['reading-library', 'reading-translation', 'pdf-text-notes',
                    'foreground-page-watch', 'kAegisWebsiteEnhancements',
                    'kAegisUserScripts', 'kAegisMarkdownReader',
                    'mac-site-content-language', 'mac-site-fingerprint-exceptions',
                    'mac-strict-site-proxy']:
            row = by_id[key]
            platforms = ['mac-arm64'] if key.startswith('mac-') else ['mac-arm64', 'win-x64']
            for platform in platforms:
                patterns = row['testFiltersByPlatform'][platform]
                self.assertTrue(patterns, key)
                for pattern in patterns:
                    self.assertTrue(any(fnmatch.fnmatchcase(name, pattern) for name in tests), pattern)
        self.assertNotIn('android-arm64', by_id['kAegisMarkdownReader']['platforms'])

    def test_site_language_and_privacy_regressions_use_their_own_platform(self):
        browser = Path(__file__).resolve().parents[1]
        features, _ = contract.load(browser)
        rows = {row['id']: row for row in features['features']}
        quality = (browser / 'scripts/run-script-quality-checks.sh').read_text()
        for key, script in [('mac-site-content-language', 'verify-site-language-runtime.mjs'),
                            ('mac-storage-partition', 'verify-storage-partition-runtime.mjs'),
                            ('mac-web-battery', 'verify-web-battery-runtime.mjs')]:
            self.assertEqual(rows[key]['platforms'], ['mac-arm64'])
            self.assertIn('scripts/' + script, rows[key]['regressionScripts'])
            self.assertIn('./scripts/' + script + ' --self-test', quality)
        row = rows['android-site-content-language']
        self.assertEqual(row['platforms'], ['android-arm64'])
        filters = row['testFiltersByPlatform']['android-arm64']
        self.assertIn('org.chromium.chrome.browser.page_info.PageInfoViewTest.'
                      'testSiteContentLanguageFromPageInfo', filters)
        self.assertIn('AegisServiceModelSettingsTest.'
                      'SiteContentLanguageIsolatesExactHostAndPrivateProfile', filters)

    def test_desktop_sync_and_mac_update_have_scheduled_regressions(self):
        browser = Path(__file__).resolve().parents[1]
        features, _ = contract.load(browser)
        rows = {row['id']: row for row in features['features']}
        quality = (browser / 'scripts/run-script-quality-checks.sh').read_text()
        for name, platforms in [('macos-sparkle-update', ['mac-arm64']),
                                ('aegis-link-desktop-sync', ['mac-arm64', 'win-x64'])]:
            self.assertEqual(rows[name]['platforms'], platforms)
            self.assertTrue(rows[name]['regressionScripts'])
            for script in rows[name]['regressionScripts']:
                self.assertIn('./' + script, quality)

    def test_desktop_routes_preserve_the_windows_only_subscription_menu(self):
        browser = Path(__file__).resolve().parents[1]
        features, _ = contract.load(browser)
        rows = {row['id']: row for row in features['features']}
        menu = rows['windows-subscription-route']
        self.assertEqual(menu['platforms'], ['win-x64'])
        self.assertIn('unit_tests', menu['nativeTargets'])
        self.assertIn('AegisProxyMenuTest.*', menu['testFilters'])
        self.assertEqual(rows['mac-strict-site-proxy']['platforms'], ['mac-arm64'])
        for name, native_case in [
                ('desktop-internal-address-branding', 'BrowserNavigatorTest.AegisWebUIBookmark'),
                ('desktop-shield-site-protection', 'AegisPrivacyProtectionBrowserTest.ShieldSeparatesActivityFromCurrentRisk'),
                ('aegis-link-desktop-sync', 'AegisUIHandlerTest.LinkStorageBelongsToTheNativeAccountView'),
                ('desktop-settings-navigation', 'AegisUIHandlerTest.SettingsSignInRequiresAnActionAndKeepsTheDetailPage')]:
            self.assertEqual(set(rows[name]['platforms']), {'mac-arm64', 'win-x64'})
            self.assertIn(native_case, rows[name]['testFilters'])

    def test_missing_regression_script_invalidates_the_baseline(self):
        self.features['features'][0]['regressionScripts'] = ['scripts/missing_test.py']
        self.save_features()
        with self.assertRaisesRegex(ValueError, '缺少.*回归脚本'):
            contract.load(self.browser)

    def test_single_header_bump_cannot_build(self):
        self.write(self.src / self.header, 'inline constexpr char kProductVersion[] = "2.1.0.127";\n'
                                          'inline constexpr char kProductVersionLabel[] = "Ver 2.1 (127)";')
        with self.assertRaisesRegex(ValueError, '版本头不一致'):
            contract.validate_version(self.src, self.browser)

    def test_android_and_package_metadata_must_match(self):
        for relative in ['args/aegis-android.gn', 'scripts/package.sh']:
            path = self.browser / relative
            old = path.read_text()
            path.write_text(old.replace('126', '125'))
            with self.assertRaisesRegex(ValueError, '元数据不一致'):
                contract.validate_version(self.src, self.browser)
            path.write_text(old)

    def test_new_feature_flag_requires_contract_entry(self):
        self.android_patch = self.browser / 'patches-android/0001-version.patch'
        self.write(self.android_patch.parent / 'series', self.android_patch.name)
        target = self.header.as_posix()
        self.write(self.android_patch, f'diff --git a/{target} b/{target}\nnew file mode 100644\n'
                   f'--- /dev/null\n+++ b/{target}\n@@ -0,0 +1 @@\n+'
                   + (self.src / self.header).read_text() + '\n')
        self.write(self.browser / 'overlay/chrome/common/aegis/features.h',
                   'BASE_DECLARE_FEATURE(kAegisEnabled);\nBASE_DECLARE_FEATURE(kAegisNew);')
        with self.assertRaisesRegex(ValueError, 'kAegisNew'):
            contract.load(self.browser)

    def test_new_feature_invalidates_old_receipt(self):
        receipt = self.receipt()
        self.features['features'].append({'id': 'new-function', 'platforms': ['mac-arm64']})
        self.save_features()
        with self.assertRaisesRegex(ValueError, '不能复用旧验收'):
            self.validate(receipt)
        receipt['featureContractSha256'] = contract.load(self.browser)[1]
        with self.assertRaisesRegex(ValueError, 'new-function'):
            self.validate(receipt)

    def test_passed_receipt_needs_nonzero_real_log(self):
        good = self.receipt()
        self.validate(good)
        for count in [0, -1, True, '1', None]:
            receipt = copy.deepcopy(good)
            receipt['featureChecks']['kAegisEnabled']['executed'] = count
            with self.assertRaisesRegex(ValueError, '实际执行'):
                self.validate(receipt)
        (self.root / 'native.log').write_text('日志已被修改')
        with self.assertRaisesRegex(ValueError, '摘要不一致'):
            self.validate(good)

    def test_duplicate_or_invalid_platform_rejected(self):
        self.features['features'].append(copy.deepcopy(self.features['features'][0]))
        self.save_features()
        with self.assertRaisesRegex(ValueError, '重复'):
            contract.load(self.browser)

    def test_unknown_or_uncovered_platform_cannot_pass_without_tests(self):
        receipt = self.receipt()
        features, sha = contract.load(self.browser)
        for platform in ['windows-x64', 'unsupported']:
            with self.assertRaisesRegex(ValueError, '禁止零项通过'):
                contract.validate_features(receipt, features, sha, platform, self.root)
        features['features'][0]['platforms'] = ['mac-arm64']
        with self.assertRaisesRegex(ValueError, '禁止零项通过'):
            contract.validate_features(receipt, features, sha, 'win-x64', self.root)

    def test_old_behavior_and_platforms_cannot_be_removed(self):
        previous = copy.deepcopy(self.features)
        contract.validate_evolution(self.features, previous)
        for change in ['remove-feature', 'remove-platform']:
            current = copy.deepcopy(self.features)
            if change == 'remove-feature':
                current['features'] = []
            else:
                current['features'][0]['platforms'] = ['mac-arm64']
            with self.assertRaisesRegex(ValueError, '被移除'):
                contract.validate_evolution(current, previous)

    def test_committed_history_prevents_silent_feature_removal(self):
        repo = self.root / 'product'
        browser = repo / 'apps/browser'
        shutil.copytree(self.browser, browser)
        def git(*args):
            executable = shutil.which('git')
            self.assertIsNotNone(executable)
            # 仅此测试定义的命令与临时路径，不接收外部命令文本。
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
            return subprocess.check_output([str(Path(executable).resolve(strict=True)),  # nosec B603 - 可执行文件已解析，参数数组不经 shell。
                '-C', str(repo), *args], text=True, timeout=30, shell=False)
        git('init', '-q')
        git('config', 'user.name', 'test')
        git('config', 'user.email', 'test@example.invalid')
        previous = copy.deepcopy(self.features)
        previous['features'].append({'id': 'existing-without-flag', 'platforms': ['mac-arm64']})
        self.write(browser / 'release-feature-contract.json', json.dumps(previous))
        git('add', 'apps'); git('commit', '-qm', '初始功能基线')
        self.write(browser / 'release-feature-contract.json', json.dumps(self.features))
        git('add', 'apps'); git('commit', '-qm', '模拟删除旧功能')
        with self.assertRaisesRegex(ValueError, 'existing-without-flag'):
            contract.load(browser, enforce_history=True)

    def test_feature_log_cannot_escape_evidence_directory(self):
        receipt = self.receipt()
        receipt['featureChecks']['kAegisEnabled']['file'] = str(self.root.parent / 'external.log')
        with self.assertRaisesRegex(ValueError, '路径无效'):
            self.validate(receipt)

    def test_history_requires_git_and_never_skips_missing_tool(self):
        with mock.patch.object(contract.shutil, 'which', return_value=None):
            with self.assertRaisesRegex(ValueError, '缺少.*Git'):
                contract.load(self.browser, enforce_history=True)


if __name__ == '__main__':
    unittest.main()
