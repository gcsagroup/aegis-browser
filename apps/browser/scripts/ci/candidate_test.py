"""验证版本、补丁、平台隔离和产物验收约束。"""
import importlib.util
import inspect
import json
import re
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import runpy
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('candidate', Path(__file__).with_name('candidate.py'))
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)


class CandidateTests(unittest.TestCase):
    def test_torrent_needs_safety_and_transfer_without_retries(self):
        safety = 'AegisTorrentSafetyTest.RejectsSymlinkEntry'
        transfer = 'AegisTorrentTransferTest.DownloadsIdenticalPayloadFromTwoLocalSeeds'

        def summary(*cases):
            return {'all_tests': list(cases), 'per_iteration_data': [
                {case: [{'status': 'SUCCESS'}] for case in cases}]}

        self.assertEqual(ci.torrent_cases(summary(safety, transfer)), [safety, transfer])
        for invalid in [summary(), summary(safety), summary(transfer)]:
            with self.assertRaises(ValueError):
                ci.torrent_cases(invalid)
        for attempts in [[], [{'status': 'SKIPPED'}], [{'status': 'FAILURE'}, {'status': 'SUCCESS'}]]:
            invalid = summary(safety, transfer)
            invalid['per_iteration_data'][0][transfer] = attempts
            with self.assertRaises(ValueError):
                ci.torrent_cases(invalid)

    def test_windows_number_only_cache_still_rejects_reuse_with_mac_serial(self):
        header = ('inline constexpr char kProductVersion[] = "9.2.0.378";\n'
                  'inline constexpr char kProductVersionLabel[] = "Ver 9.2.0 (378)";\n'
                  'inline constexpr unsigned kMacInstallSerial = 379;\n')
        version, number, _ = ci.contract.read_version(header)
        floor = ci.build_version_floor('windows', {'number': 378})
        with self.assertRaisesRegex(ValueError, '递增'):
            ci.contract.require_forward(version, number, floor)
        ci.contract.require_forward('9.2.0.379', 379, floor)
        ci.contract.require_forward('9.2.1.1', 1, ci.build_version_floor('windows', {'number': 378, 'version': version}))

    def test_mac_install_history_handles_legacy_cache_and_existing_app(self):
        cached = {'version': '9.2.0.378', 'number': 378}
        app = {'AegisProductVersion': '9.2.0.378', 'CFBundleShortVersionString': '0.8.0',
               'CFBundleVersion': '9000.3.78'}
        self.assertEqual(ci.check_mac_install_history(('9.2.1.1', 379), cached, app), 379)
        self.assertEqual(ci.check_mac_install_history(('9.2.1.1', 379), {'number': 378}, {}), 379)
        for bad in (None, 377, 378):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, '安装序号'):
                ci.check_mac_install_history(('9.2.1.1', bad), cached, app)
        new = {'version': '9.2.1.1', 'number': 1, 'macInstallSerial': 379}
        self.assertEqual(ci.check_mac_install_history(('9.2.1.2', 380), new, {}), 380)
        with self.assertRaisesRegex(ValueError, '安装序号'):
            ci.check_mac_install_history(('9.2.1.2', 379), new, {})
        with self.assertRaisesRegex(ValueError, '安装序号'):
            ci.check_mac_install_history(('9.2.1.2', 380), cached, dict(app, CFBundleVersion='9000.0.1'))

    def test_native_targets_follow_platform_and_deduplicate_shared_binaries(self):
        features = ci.contract.load(ci.BROWSER)[0]['features']
        mac, win, android = (ci.build_targets(name, features) for name in ('mac', 'windows', 'android'))
        for desktop in (mac, win):
            self.assertIn('aegis_gesture_unittests', desktop)
            self.assertEqual(desktop.count('aegis_browser_unittests'), 1)
            self.assertEqual(desktop.count('aegis_torrent_unittests'), 1)
            self.assertEqual(desktop.count('interactive_ui_tests'), 1)
        self.assertNotIn('aegis_gesture_unittests', android)
        self.assertNotIn('aegis_browser_unittests', android)
        self.assertNotIn('aegis_torrent_unittests', android)
        self.assertIn('aegis_uninstall_view_unittests', win)
        self.assertNotIn('aegis_uninstall_view_unittests', mac)
        self.assertIn('access_internal_test_core_mac_unittests', mac)
        self.assertNotIn('access_internal_test_core_mac_unittests', win)
        future = [{'id': 'next', 'platforms': ['android-arm64'], 'nativeTargets': ['new_unittests']}]
        self.assertIn('new_unittests', ci.build_targets('android', future))

    def test_workspace_requires_all_listed_colors_on_both_desktops(self):
        rows = {f['id']: f for f in ci.contract.load(ci.BROWSER)[0]['features']}
        feature = rows['kAegisAgentBrowserTools']
        self.assertEqual(set(feature['testFiltersByPlatform']), {'mac-arm64', 'win-x64'})
        self.assertIn('tests/enhancements/android-interface.test.mjs', rows['kAegisAgent']['regressionScripts'])
        self.assertIn('tests/enhancements/android-assistant-layout.test.mjs', rows['kAegisAgent']['regressionScripts'])
        self.assertIn('scripts/assistant-questions_test.mjs', rows['kAegisAgent']['regressionScripts'])
        prefix = 'AllGroupColors/AegisWorkspaceHandlerTest.WorkspaceRoundTripUsesSharedTabInterface/'
        cases = [prefix + '0', prefix + '1']
        results = {case: [{'status': 'SUCCESS'}] for case in cases}

        def emit(argv, cwd, log, source, minimum):
            self.assertEqual(Path(argv[0]).stem, 'aegis_browser_unittests')
            self.assertIn('--gtest_filter=' + prefix + '*', argv)
            self.assertIn('--test-launcher-retry-limit=0', argv)
            path = next(a.split('=', 1)[1] for a in argv if str(a).startswith('--test-launcher-summary-output='))
            Path(path).write_text(json.dumps({'all_tests': cases, 'per_iteration_data': [results]}))

        with tempfile.TemporaryDirectory() as tmp, patch.object(ci, 'run', side_effect=emit):
            root = Path(tmp)
            for name in ('mac', 'windows'):
                report = ci.run_workspace_tests(feature, name, root, root, root, 0)
                self.assertEqual(report['cases'], cases)
            results.pop(cases[1])
            with self.assertRaisesRegex(ValueError, '不完整'):
                ci.run_workspace_tests(feature, 'windows', root, root, root, 0)
            cases.clear()
            results.clear()
            with self.assertRaisesRegex(ValueError, '清单为空'):
                ci.run_workspace_tests(feature, 'mac', root, root, root, 0)

    def test_android_link_requires_separate_account_and_vault_evidence(self):
        features = ci.contract.load(ci.BROWSER)[0]['features']
        rows = {row['id']: row for row in features}
        self.assertIn('android-link-account-sync', rows)
        mobile = rows['android-link-account-sync']
        self.assertEqual(mobile['platforms'], ['android-arm64'])
        self.assertNotIn('android-arm64', rows['aegis-link-desktop-sync']['platforms'])
        for suite in ('auto', 'bookmarks', 'password-store', 'portal', 'session'):
            self.assertIn(f'tests/enhancements/android-link-{suite}.test.mjs', mobile['regressionScripts'])
        self.assertIn('tests/enhancements/android-interface.test.mjs', mobile['regressionScripts'])

    def test_link_requires_history_and_both_account_cases(self):
        feature = next(f for f in ci.contract.load(ci.BROWSER)[0]['features'] if f['id'] == 'aegis-link-desktop-sync')
        cases = {
            'components_unittests': ['HistoryQueryResult.RangeCompletionRequiresExplicitFinalPage'],
            'aegis_browser_unittests': ['AegisUIHandlerTest.LinkStorageBelongsToTheNativeAccountView',
                                        'AegisUIHandlerTest.SettingsSignInRequiresAnActionAndKeepsTheDetailPage'],
        }
        self.assertEqual(set(feature['nativeTargets']), set(cases))
        for tests in cases.values():
            self.assertTrue(set(tests) <= set(feature['testFilters']))

        def emit(argv, cwd, log, source, minimum):
            tests = cases[Path(argv[0]).stem]
            path = Path(next(a.split('=', 1)[1] for a in argv if str(a).startswith('--test-launcher-summary-output=')))
            path.write_text(json.dumps({'all_tests': tests, 'per_iteration_data': [
                {case: [{'status': 'SUCCESS'}] for case in tests}]}), encoding='utf-8')

        with tempfile.TemporaryDirectory() as directory, patch.object(ci, 'run', side_effect=emit):
            root = Path(directory)
            def verify(platform):
                return ci.run_filtered_tests(feature, platform, root, root, root, 0, prefix='link-', suite='账号同步')

            self.assertEqual(verify('windows')['executed'], 3)
            cases['aegis_browser_unittests'].pop()
            with self.assertRaisesRegex(ValueError, '未命中'):
                verify('mac')
            cases['components_unittests'].clear()
            with self.assertRaisesRegex(ValueError, '清单为空'):
                verify('windows')

    def test_desktop_assistant_requires_conversation_and_capture(self):
        feature = next(f for f in ci.contract.load(ci.BROWSER)[0]['features']
                       if f['id'] == 'desktop-assistant-workpage')
        self.assertEqual(set(feature['platforms']), {'mac-arm64', 'win-x64'})
        self.assertEqual(feature['nativeTargets'], ['unit_tests'])
        cases = ['AssistantConversationTest.Session', 'AssistantCaptureTest.Navigation']

        def emit(argv, cwd, log, source, minimum):
            self.assertIn('--test-launcher-retry-limit=0', argv)
            path = next(arg.split('=', 1)[1] for arg in argv if str(arg).startswith('--test-launcher-summary-output='))
            Path(path).write_text(json.dumps({'all_tests': cases, 'per_iteration_data': [
                {case: [{'status': 'SUCCESS'}] for case in cases}]}), encoding='utf-8')

        with tempfile.TemporaryDirectory() as directory, patch.object(ci, 'run', side_effect=emit):
            root = Path(directory)
            for platform in ('mac', 'windows'):
                report = ci.run_filtered_tests(feature, platform, root, root, root, 0, prefix='assistant-', suite='助手工作页')
                self.assertEqual(report['cases'], sorted(cases))
            cases.pop()
            with self.assertRaisesRegex(ValueError, '未命中'):
                ci.run_filtered_tests(feature, 'mac', root, root, root, 0, prefix='assistant-', suite='助手工作页')

    def test_gesture_summary_requires_all_selected_cases_once(self):
        case = 'AegisGestureSettingsTest.Practice'
        for attempts in ([], [{'status': 'SKIPPED'}], [{'status': 'FAILURE'}, {'status': 'SUCCESS'}]):
            with self.subTest(attempts=attempts), self.assertRaises(ValueError):
                ci.gesture_cases({'all_tests': [case], 'per_iteration_data': [{case: attempts}]}, ['*'])
        with self.assertRaisesRegex(ValueError, '执行不完整'):
            ci.gesture_cases({'all_tests': [case], 'per_iteration_data': [{}]}, ['*'])

    def test_chromium_setup_skip_is_not_a_pass(self):
        case = 'AccessSiteProxyProductTest.OnOffOnUsesRealCoreAndCommittedRevision'
        attempt = {'status': 'SUCCESS'}
        summary = {'all_tests': [case], 'per_iteration_data': [{case: [attempt]}]}
        for parts in ([{'type': 'success'}, {'type': 'skip'}], [{'type': 'fatal_failure'}],
                      [None], [{}], None, {}):
            attempt['result_parts'] = parts
            with self.subTest(parts=parts), self.assertRaises(ValueError):
                ci.checked_cases(summary, ['AccessSiteProxyProductTest.*'], '站点代理')
        attempt['result_parts'] = [{'type': 'success'}]
        self.assertEqual(ci.checked_cases(summary, ['*'], '站点代理'), {case})
        for tag in ('EARLY_SUMMARY', 'CAUGHT_TERMINATION_SIGNAL', 'BROKEN_TEST_EARLY_EXIT'):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                ci.checked_cases(dict(summary, global_tags=[tag]), ['*'], '站点代理')

    def test_mac_inputs_required_outside_build_and_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            src, evidence = root / 'src', root / 'evidence'
            inputs = root / 'test inputs'
            for directory in (src, evidence, inputs):
                directory.mkdir()
            for value in (None, 'relative', str(src), str(evidence), str(inputs)):
                with self.subTest(value=value), self.assertRaises(ValueError):
                    ci.mac_access_inputs({'macAccessTestDir': value}, src, evidence)
            for directory in (src, evidence, inputs):
                for filename in ('core-manifest.json', 'node.json'):
                    (directory / filename).write_text('{}')
            for directory in (src, evidence):
                with self.assertRaises(ValueError):
                    ci.mac_access_inputs({'macAccessTestDir': str(directory)}, src, evidence)
            config = {'macAccessTestDir': str(inputs)}
            self.assertEqual(ci.mac_access_inputs(config, src, evidence), inputs)
            dev = src / ci.MAC_ACCESS_OUT
            for upload in (src, src / 'out', src / 'OUT', dev, dev / 'nested'):
                with self.subTest(upload=upload), self.assertRaises(ValueError):
                    ci.mac_access_inputs(config, src, upload)
            (inputs / 'node.json').write_text('')
            with self.assertRaises(ValueError):
                ci.mac_access_inputs(config, src, evidence)

    def test_mac_coordinator_rejects_input_changes_during_execution(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            src, inputs = root / 'src', root / 'inputs'
            dev = src / ci.MAC_ACCESS_OUT
            dev.mkdir(parents=True)
            inputs.mkdir()
            (dev / 'args.gn').write_text('dev')
            (dev / ci.MAC_COORDINATOR).write_bytes(b'test')
            public = root / 'summary.json'
            case = 'AccessSiteProxyProductTest.Enable'

            def change(argv, cwd, log, source, minimum):
                (inputs / filename).write_text('changed')
                raw = Path(argv[-1].split('=', 1)[1])
                raw.write_text(json.dumps({'all_tests': [case], 'per_iteration_data': [
                    {case: [{'status': 'SUCCESS', 'result_parts': []}]}]}))

            for filename in ('node.json', 'core-manifest.json'):
                for name in ('core-manifest.json', 'node.json'):
                    (inputs / name).write_text('initial')
                with self.subTest(filename=filename), patch.object(ci, 'run', side_effect=change):
                    with self.assertRaisesRegex(ValueError, '输入发生变化'):
                        ci.run_mac_coordinator(src, inputs, [], public, [case], '代理', 0)
                    self.assertFalse(public.exists())
                    self.assertFalse(list(dev.rglob(filename)))

    def test_mac_coordinator_build_uses_separate_dev_output(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(ci, 'run') as run:
            root = Path(tmp).resolve()
            src = root / 'src'
            release = src / 'out/AegisRelease'
            release.mkdir(parents=True)
            official = (ci.BROWSER / 'args/aegis-release.gn').read_bytes()
            (release / 'args.gn').write_bytes(official)
            ci.build_mac_coordinator(src, 'gn', 'ninja', 3, root, 30)
            gen, build = (call.args[0] for call in run.call_args_list)
            dev = src / 'out/AegisCandidateAccessTests'
            self.assertEqual(gen[:3], ['gn', 'gen', dev])
            self.assertIn('--check', gen)
            args = next(arg for arg in gen if str(arg).startswith('--args='))
            self.assertIn('is_official_build = false', args)
            self.assertIn('aegis_access_product_channel = "debug"', args)
            self.assertNotIn('node.json', args)
            self.assertEqual(build, ['ninja', '-C', dev, '-j', '3', 'access_service_coordinator_unittests'])
            self.assertEqual((release / 'args.gn').read_bytes(), official)
            (dev / '.aegis').mkdir(parents=True)
            (dev / '.aegis/build.lock').touch()
            with self.assertRaises(ValueError):
                ci.build_mac_coordinator(src, 'gn', 'ninja', 3, root, 30)
            self.assertEqual(run.call_count, 2)

    def test_mac_transport_and_site_proxy_targets_are_platform_specific(self):
        features = ci.contract.load(ci.BROWSER)[0]['features']
        dedicated = {'p01_transport_unittests', 'access_site_proxy_session_unittests',
                     'access_site_proxy_bubble_unittests'}
        mac = ci.build_targets('mac', features)
        self.assertTrue(dedicated <= set(mac))
        self.assertEqual(mac.count('access_service_coordinator_unittests'), 1)
        for platform in ('windows', 'android'):
            self.assertTrue(dedicated.isdisjoint(ci.build_targets(platform, features)))

    def test_translation_and_platform_entries_require_each_native_suite(self):
        features = ci.contract.load(ci.BROWSER)[0]['features']
        by_id = {row['id']: row for row in features}
        mobile = by_id['android-page-translation']
        self.assertEqual(mobile['platforms'], ['android-arm64'])
        self.assertIn('tests/enhancements/android-interface.test.mjs', mobile['regressionScripts'])
        self.assertIn('tests/enhancements/android-page-translation.test.mjs', mobile['regressionScripts'])
        self.assertIn('scripts/reading-workspace_test.mjs', by_id['desktop-page-translation']['regressionScripts'])
        self.assertNotIn('browser_tests', ci.build_targets('android', features))
        browser = ['AegisReadingTranslationTest.ParsesOnlyCompleteBatches',
                   'AegisAgentBrowserTest.ReadingPageTranslationRequiresConfiguredModel',
                   'AegisAgentBrowserTest.ReadingPageTranslationStaysInDocument']
        for test in ('ReadingTranslationOpensForSourceTab', 'PageContextMenuOffersOneTranslationEntry',
                     'InternalPageHasNoPageTranslationCommand'):
            browser.extend(f'ActionsAndLegacy/WebpageCaptureCommandBrowserTest.{test}/{i}' for i in (0, 1))
        setup = ['AegisInstallUiTest.Show', 'AegisOverallProgressTest.Step', 'AegisInstallProgressTest.Step',
                 'AegisLaunchPolicyTest.Start', 'MiniInstallerConfigurationTest.HasInvalidSwitch',
                 'MiniInstallerTest.WorkDirTemp', 'SetupUnpackArchiveTest.Unpack',
                 'MiniInstallerConfigurationTest.AegisInteractiveInstall']
        phishing = ['PhishScoreTest.LanLoginKeepsOtherRiskSignals',
                    'PhishScoreTest.LanIpStillChecksPasswordFields',
                    'PhishScoreTest.NonLanIpLoginStillBlocks',
                    'PhishScoreTest.BlocksCrossSitePasswordSubmission']
        for platform, label in ci.RELEASE_PLATFORM.items():
            self.assertIn(label, by_id['kAegisPhishInterstitial']['platforms'])
            self.assertIn('aegis_unittests', ci.build_targets(platform, features))
        cases = {'browser_tests': browser, 'setup_unittests': setup, 'aegis_unittests': phishing,
                 'p01_transport_unittests': ['CoreTlsTest.InvalidSocketCannotStartHandshake'],
                 'access_service_coordinator_unittests': ['AccessSiteProxyProductTest.Enable',
                                                         'AccessRetryNavigationProductTest.Retry'],
                 'access_site_proxy_session_unittests': ['AccessSiteProxySessionTest.Disable'],
                 'access_site_proxy_bubble_unittests': ['AccessSiteProxyBubbleModelTest.Show'],
                 'installer_util_unittests': ['LzmaUtilTest.OpenArchiveTest', 'WorkItemListTest.ExecutionSuccess']}

        def emit(argv, cwd, log, source, minimum):
            self.assertIn('--test-launcher-jobs=1', argv)
            self.assertIn('--test-launcher-retry-limit=0', argv)
            self.assertIn('--test-launcher-test-part-results-limit=-1', argv)
            tests = cases[Path(argv[0]).stem]
            path = Path(next(arg.split('=', 1)[1] for arg in argv if str(arg).startswith('--test-launcher-summary-output=')))
            private = Path(argv[0]).stem == ci.MAC_COORDINATOR
            inputs_args = [arg for arg in argv if str(arg).startswith('--aegis-access-dev-')]
            if private:
                self.assertEqual(argv[0], dev / ci.MAC_COORDINATOR)
                snapshot = Path(inputs_args[0].split('=', 1)[1]).parent
                self.assertTrue(snapshot.is_relative_to(log.parent))
                self.assertEqual(inputs_args, ['--aegis-access-dev-core-manifest=' + str(snapshot / 'core-manifest.json'),
                                               '--aegis-access-dev-node-config=' + str(snapshot / 'node.json')])
                for filename in ('core-manifest.json', 'node.json'):
                    self.assertEqual((snapshot / filename).read_bytes(), (inputs / filename).read_bytes())
                self.assertTrue(log.is_relative_to(dev) and path.is_relative_to(dev))
            else:
                self.assertEqual(argv[0].parent, release)
                self.assertEqual(inputs_args, [])
            attempt = {'status': 'SUCCESS'}
            if private:
                attempt.update(output_snippet='local-only', result_parts=[{'type': verdict, 'message': 'local-only'}])
            path.write_text(json.dumps({'all_tests': tests, 'per_iteration_data': [
                {test: [attempt] for test in tests}]}), encoding='utf-8')

        with tempfile.TemporaryDirectory() as tmp, patch.object(ci, 'run', side_effect=emit):
            root = Path(tmp).resolve()
            src, inputs = root / 'src', root / 'test inputs'
            release = src / 'out/AegisRelease'
            dev = src / ci.MAC_ACCESS_OUT
            dev.mkdir(parents=True)
            (dev / 'args.gn').write_text('is_official_build = false')
            (dev / ci.MAC_COORDINATOR).write_bytes(b'test-only')
            evidence = root / 'evidence'
            evidence.mkdir()

            inputs.mkdir()
            for filename in ('core-manifest.json', 'node.json'):
                (inputs / filename).write_text('local-only')

            def run_mac():
                return ci.run_desktop_entry_tests(features, 'mac', src, release, evidence, 0, mac_inputs=inputs)

            with self.assertRaisesRegex(ValueError, '禁止回退'):
                ci.run_desktop_entry_tests(features, 'mac', src, release, evidence, 0)
            verdict = 'skip'
            with self.assertRaisesRegex(ValueError, '跳过'):
                run_mac()
            verdict = 'success'
            report = run_mac()
            receipt = report['mac-access-site-proxy-session']['summaries'][ci.MAC_COORDINATOR]
            path = evidence / receipt['file']
            self.assertEqual(receipt['sha256'], ci.sha256(path))
            self.assertEqual(json.loads(path.read_text())['binarySha256'], ci.sha256(dev / ci.MAC_COORDINATOR))
            self.assertNotIn('local-only', path.read_text())
            binding = json.loads(path.read_text())['privateReceiptSha256']
            self.assertIn(binding, [ci.sha256(p) for p in dev.glob('receipt-*/inputs.json')])
            self.assertFalse(list(dev.rglob('node.json')))
            self.assertEqual(set(report), {'desktop-page-translation', 'kAegisPhishInterstitial', 'p01-two-hop-tls',
                                           'mac-access-site-proxy-session'})
            self.assertEqual(report['desktop-page-translation']['cases'], sorted(browser))
            self.assertEqual(report['kAegisPhishInterstitial']['cases'], sorted(phishing))
            # 即使其他评分用例通过，缺少任一局域网边界也必须阻断。
            for case in list(phishing):
                phishing.remove(case)
                with self.assertRaisesRegex(ValueError, '未命中'):
                    run_mac()
                phishing.append(case)
            self.assertEqual(report['p01-two-hop-tls']['executed'], 1)
            self.assertEqual(report['mac-access-site-proxy-session']['executed'], 4)
            # 会话和弹窗都有结果，也不能漏掉失败后的重试导航。
            coordinator = cases['access_service_coordinator_unittests']
            retry = coordinator.pop()
            with self.assertRaisesRegex(ValueError, '未命中'):
                run_mac()
            coordinator.append(retry)
            # 缺少一种菜单模式时，其余用例通过也不够。
            missing = browser.pop()
            with self.assertRaisesRegex(ValueError, '未命中'):
                run_mac()
            browser.extend([missing, 'AegisBrowserOnlyEntryTest.NoTaskPanelWithoutRuntime'])
            report = ci.run_desktop_entry_tests(features, 'windows', src, release, evidence, 0)
            self.assertEqual(report['kAegisPhishInterstitial']['cases'], sorted(phishing))
            self.assertNotIn('p01-two-hop-tls', report)
            self.assertNotIn('mac-access-site-proxy-session', report)
            self.assertEqual(report['kAegisLegacyTaskPanel']['cases'], browser[-1:])
            self.assertIn(setup[-1], report['windows-installer-progress']['cases'])
            # 另一个配置测试仍命中通配符，不能替代目录配置用例。
            setup.pop()
            with self.assertRaisesRegex(ValueError, '未命中'):
                ci.run_desktop_entry_tests(features, 'windows', src, release, evidence, 0)

    def test_gesture_invocation_needs_fresh_output_and_both_pdf_modes(self):
        feature = next(f for f in ci.contract.load(ci.BROWSER)[0]['features'] if f['id'] == 'MouseGestures')
        unit = ['AegisGestureRecognizerTest.Click', 'AegisGestureSettingsTest.Practice']
        ui = ['AegisGestureBrowserTest.Menu', 'AllPdfModes/AegisGesturePdfTest.Pages/0']
        def emit(argv, cwd, log, source, minimum):
            self.assertIn('--test-launcher-jobs=1', argv)
            self.assertIn('--test-launcher-retry-limit=0', argv)
            tests = unit if Path(argv[0]).stem == 'aegis_gesture_unittests' else ui
            path = Path(next(a.split('=', 1)[1] for a in argv if str(a).startswith('--test-launcher-summary-output=')))
            path.write_text(json.dumps({'all_tests': tests, 'per_iteration_data': [
                {case: [{'status': 'SUCCESS'}] for case in tests}]}), encoding='utf-8')
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(ci, 'run', side_effect=emit):
                with self.assertRaisesRegex(ValueError, 'GuestView 或 OOPIF'):
                    ci.run_gesture_tests(feature, 'windows', root, root, root, 0)
                ui.append('AllPdfModes/AegisGesturePdfTest.Pages/1')
                verified = ci.run_gesture_tests(feature, 'mac', root, root, root, 0)
                self.assertEqual(verified['executed'], 5)
                for row in verified['summaries'].values():
                    self.assertEqual(row['sha256'], ci.sha256(root / row['file']))
            with patch.object(ci, 'run'), self.assertRaises(FileNotFoundError):
                ci.run_gesture_tests(feature, 'mac', root, root, root, 0)

    def test_candidate_workflow_routes_to_supported_host_architectures(self):
        env = {'GITHUB_REPOSITORY': 'gcsagroup/aegis-browser', 'AEGIS_BUILD_RUNNERS_READY': 'true',
               'AEGIS_WINDOWS_CANDIDATE_RUNNER': 'windows-builder', 'AEGIS_ANDROID_CANDIDATE_RUNNER': 'linux-builder'}
        routes = {row['platform']: row['labels'] for row in ci.candidate_matrix(env)}
        self.assertEqual(set(routes), set(ci.PLATFORMS))
        self.assertEqual(routes['mac'], ['self-hosted', 'macOS', 'ARM64', 'aegis-upstream'])
        self.assertEqual(routes['windows'], ['self-hosted', 'Windows', 'X64', 'aegis-upstream', 'windows-builder'])
        self.assertEqual(routes['android'], ['self-hosted', 'Linux', 'X64', 'aegis-upstream', 'linux-builder'])
        label_architectures = {'X64': {'amd64', 'x86_64'}, 'ARM64': {'arm64', 'aarch64'}}
        for platform, labels in routes.items():
            self.assertTrue(any(architectures & ci.PLATFORMS[platform][2]
                                for label, architectures in label_architectures.items()
                                if label in labels), labels)

    def test_candidate_routes_skip_missing_lanes_and_reject_malformed_labels(self):
        env = {'GITHUB_REPOSITORY': 'gcsagroup/aegis-browser'}
        self.assertEqual(ci.candidate_matrix(env), [])
        env['AEGIS_BUILD_RUNNERS_READY'] = 'true'
        self.assertEqual(ci.candidate_matrix(dict(env, GITHUB_REPOSITORY='other/fork')), [])
        self.assertEqual([row['platform'] for row in ci.candidate_matrix(env)], ['mac'])
        for platform in ('windows', 'android'):
            key = 'AEGIS_' + platform.upper() + '_CANDIDATE_RUNNER'
            configured = {**env, key: 'builder-01'}
            self.assertEqual([row['platform'] for row in ci.candidate_matrix(configured)], ['mac', platform])
            self.assertEqual(ci.candidate_matrix(dict(configured, AEGIS_BUILD_RUNNERS_READY='false')), [])
            for invalid in ('aegis-upstream', 'self-hosted', 'linux', 'windows', 'macos', 'x64', 'x86',
                            'arm64', 'arm', 'builder\nenabled=true', 'mac,linux'):
                with self.subTest(platform=platform, label=invalid), self.assertRaises(ValueError):
                    ci.candidate_matrix({**env, key: invalid})

    def test_workflow_output_is_not_mistaken_for_dirty_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def git(*args):
                return ci.git(root, *args)
            git('init', '-q'); git('config', 'user.name', 'test')
            git('config', 'user.email', 'test@example.invalid')
            (root / 'source.txt').write_text('产品输入')
            git('add', 'source.txt'); git('commit', '-qm', '初始输入')
            (root / 'ci-evidence').mkdir()
            (root / 'ci-evidence/result.json').write_text('{}')
            self.assertEqual(ci.product_status(root), '')
            (root / 'new-feature.txt').write_text('新增功能')
            self.assertIn('new-feature.txt', ci.product_status(root))
            git('add', 'ci-evidence/result.json')
            with self.assertRaisesRegex(ValueError, '已跟踪'):
                ci.product_status(root)

    def test_receipt_rejects_other_artifact_or_run(self):
        value = {'artifactSha256': 'aaa', 'runId': '1',
                 'checks': dict.fromkeys(ci.REQUIRED_CHECKS, 'passed'), 'evidenceFiles': ['ui.log']}
        ci.validate_receipt(value, 'aaa', '1')
        for artifact, run in [('bbb', '1'), ('aaa', '2')]:
            with self.assertRaises(ValueError):
                ci.validate_receipt(value, artifact, run)

    def test_receipt_rejects_missing_runtime_or_cve_checks(self):
        for key in ci.REQUIRED_CHECKS:
            value = {'artifactSha256': 'aaa', 'runId': '1',
                     'checks': dict.fromkeys(ci.REQUIRED_CHECKS, 'passed'), 'evidenceFiles': ['ui.log']}
            value['checks'][key] = 'skipped'
            with self.assertRaises(ValueError):
                ci.validate_receipt(value, 'aaa', '1')

    def test_android_gn_contract_handles_comments_without_ignoring_duplicates(self):
        checker = Path(__file__).resolve().parents[4] / 'scripts/ci/check-android-platform-inputs.py'
        verify = runpy.run_path(str(checker))['verify_gn_settings']
        expected = {'target_cpu': 'arm64'}
        verify('target_cpu = "arm64" # Android ABI', expected)
        with self.assertRaisesRegex(ValueError, 'target_cpu'):
            verify('target_cpu = "arm64"\ntarget_cpu = "x64" # duplicate', expected)

    def test_required_android_pin_cannot_fall_back(self):
        with tempfile.TemporaryDirectory() as directory:
            browser = Path(directory)
            (browser / 'CHROMIUM_VERSION').write_text('158.0.8127.37', encoding='ascii')
            (browser / 'CHROMIUM_COMMIT').write_text('a' * 40, encoding='ascii')
            with self.assertRaisesRegex(ValueError, '缺少独立平台 pin'):
                ci.read_candidate_pin('android', browser, require_override=True)
            self.assertEqual(ci.read_candidate_pin('windows', browser)[0]['version'], '158.0.8127.37')

    def test_platform_pin_does_not_borrow_desktop_version(self):
        with tempfile.TemporaryDirectory() as directory:
            browser = Path(directory)
            (browser / 'CHROMIUM_VERSION').write_text('153.0.8010.37')
            (browser / 'CHROMIUM_COMMIT').write_text('a' * 40)
            report = {'status': 'checked', 'errors': [], 'candidates': {
                'Mac': {'version': '153.0.8010.37', 'commit': 'a' * 40},
                'Android': {'version': '153.0.8010.36', 'commit': 'b' * 40}}}
            ci.candidate_pin('mac', report, browser)
            with self.assertRaises(ValueError):
                ci.candidate_pin('android', report, browser)
            (browser / 'ci-pins').mkdir()
            (browser / 'ci-pins/android.json').write_text(json.dumps({
                'version': '153.0.8010.36', 'commit': 'b' * 40, 'patchDirectory': 'patches/android'}))
            self.assertEqual(ci.candidate_pin('android', report, browser)[0]['commit'], 'b' * 40)
            report['errors'] = ['network failed']
            with self.assertRaises(ValueError):
                ci.candidate_pin('mac', report, browser)

    def test_acceptance_command_requires_absolute_executable(self):
        with tempfile.TemporaryDirectory() as directory:
            executable = Path(directory) / 'acceptance'
            executable.write_text('#!/bin/sh\nexit 0\n')
            executable.chmod(0o755)
            self.assertEqual(ci.command_argv([str(executable), '--fixture'], allow_path_lookup=False),
                             [str(executable.resolve()), '--fixture'])
            with self.assertRaisesRegex(ValueError, '绝对可执行文件路径'):
                ci.command_argv(['python3', 'acceptance.py'], allow_path_lookup=False)

    def test_system_tool_resolution_is_absolute(self):
        resolved = Path(ci.system_tool('git'))
        self.assertTrue(resolved.is_absolute())
        self.assertTrue(resolved.is_file())

    def test_git_keeps_literal_arguments_and_isolated_environment_without_shell(self):
        # argv 和隔离环境原样传入；命令中的元字符不能被包装成 shell 文本。
        executable = ci.git_executable()
        environment = {'GIT_NO_LAZY_FETCH': '1'}
        with patch.object(ci.subprocess, 'check_output', return_value='value\n') as output:
            self.assertEqual(ci.git('repo & data', 'rev-parse', 'HEAD^{tree}', env=environment, timeout=30), 'value')
        output.assert_called_once_with(
            [executable, '-C', 'repo & data', 'rev-parse', 'HEAD^{tree}'],
            env=environment, text=True, shell=False, timeout=30)

    @unittest.skipUnless(ci.os.name == 'nt', 'Windows 原生 Git 入口契约')
    def test_windows_git_rejects_resolved_batch_entry(self):
        # 即使名为 git.exe 的入口解析到了批处理，也必须拒绝进入命令解释器。
        with patch.object(ci, 'system_tool', return_value='C:/tools/git.cmd'):
            with self.assertRaisesRegex(ValueError, '原生 EXE'):
                ci.git_executable()

    @unittest.skipUnless(ci.os.name == 'nt', 'Windows 原生 Git 入口契约')
    def test_windows_git_preserves_tree_expression_with_batch_shadowing(self):
        # depot_tools 可将 git.bat 放在 PATH 前端；对象表达式必须按原样交给原生 Git。
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, wrapper = root / 'source & literal', root / 'wrapper'
            wrapper.mkdir()
            (wrapper / 'git.bat').write_text('@echo off\nexit /b 87\n', encoding='ascii')
            native_git = ci.system_tool('git.exe')
            # 以下三个进程只建立本测试的临时仓库；原生绝对入口与固定子命令均不经 shell。
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
            subprocess.run([native_git, 'init', '-q', str(source)], check=True, shell=False)  # nosec B603
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
            subprocess.run([native_git, '-C', str(source), '-c', 'user.name=CI test',  # nosec B603
                            '-c', 'user.email=ci@example.invalid', 'commit',
                            '--allow-empty', '-qm', 'base'], check=True, shell=False)
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
            expected = subprocess.check_output(  # nosec B603
                [native_git, '-C', str(source), 'rev-parse', 'HEAD^{tree}'], text=True, shell=False).strip()
            with patch.dict(ci.os.environ, {'PATH': str(wrapper) + ci.os.pathsep + ci.os.environ['PATH']}):
                self.assertEqual(Path(ci.system_tool('git')).suffix.lower(), '.bat')
                self.assertEqual(ci.git(source, 'rev-parse', 'HEAD^{tree}'), expected)
                literal = 'literal & caret ^ value'
                ci.git(source, 'config', 'fixture.literal', literal)
                self.assertEqual(ci.git(source, 'config', '--get', 'fixture.literal'), literal)

    def test_windows_system_tool_uses_system_root(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(
                ci.os.environ, {'SystemRoot': directory}, clear=False):
            system32 = Path(directory) / 'System32'
            system32.mkdir()
            taskkill = system32 / 'taskkill.exe'
            taskkill.write_text('fixture')
            self.assertEqual(ci.windows_system_executable('taskkill.exe'),
                             str(taskkill.resolve()))

    def test_pinned_browser_input_bytes_survive_autocrlf_checkout(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src, checkout = root / 'export', root / 'checkout'
            src.mkdir()
            def git(*args):
                return ci.git(src, *args)
            git('init', '-q'); git('config', 'user.name', 'CI test')
            git('config', 'user.email', 'ci@example.invalid')
            git('config', 'core.autocrlf', 'false')
            (src / 'value').write_bytes(b'base\n')
            git('add', 'value'); git('commit', '-qm', 'base')
            (src / 'value').write_bytes(b'fixed\n')
            git('commit', '-qam', 'fix')
            mail = subprocess.check_output(
                [ci.git_executable(), '-C', str(src), 'format-patch', '-1', '--stdout'])
            (src / '.gitattributes').write_bytes((ci.ROOT / '.gitattributes').read_bytes())
            asset = 'apps/browser/overlay/components/webui/version/resources/aegis_product_logo.svg'
            inputs = {'apps/browser/patches/fix.patch': mail,
                      'apps/browser/patches/v8/fix.patch': mail,
                      asset: (ci.ROOT / asset).read_bytes()}
            for name, data in inputs.items():
                destination = src / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(data)
            git('add', '.gitattributes', *inputs); git('commit', '-qm', 'export pinned browser inputs')
            # Reproduce the Windows host setting at initial checkout, before any
            # consumer can normalize or interpret the exported patch stream.
            subprocess.run([ci.git_executable(), '-c', 'core.autocrlf=true', 'clone',
                            '-q', str(src), str(checkout)], check=True, shell=False)
            for name, data in inputs.items():
                with self.subTest(path=name):
                    self.assertEqual((checkout / name).read_bytes(), data)

    def test_real_git_replay_detects_wrong_tree_and_preserves_worktree(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src, patches = root / 'src', root / 'patches'
            src.mkdir(); patches.mkdir()
            def git(*args):
                return subprocess.check_output(['git', '-C', str(src), *args], text=True).strip()
            git('init', '-q'); git('config', 'user.name', 'CI test'); git('config', 'user.email', 'ci@example.invalid')
            git('config', 'core.autocrlf', 'false')
            (src / 'code.txt').write_text('base\n', newline='\n')
            git('add', 'code.txt'); git('commit', '-qm', 'base')
            base = git('rev-parse', 'HEAD')
            (src / 'code.txt').write_text('fixed\n', newline='\n')
            git('commit', '-qam', 'fix')
            # 补丁是 Git 输出的字节流，不能经平台换行转换后再重放。
            (patches / 'fix.patch').write_bytes(subprocess.check_output(
                ['git', '-C', str(src), 'format-patch', '-1', '--stdout']))
            (patches / 'series').write_text('fix.patch\n')
            fresh = root / 'fresh'
            # 克隆首次检出就必须固定 LF；之后再关闭 autocrlf 会把已检出的 CRLF 视为脏文件。
            # 模拟宿主启用自动换行，验证夹具不借用用户的 Git 配置才能通过。
            with patch.dict(ci.os.environ, {'GIT_CONFIG_COUNT': '1',
                    'GIT_CONFIG_KEY_0': 'core.autocrlf', 'GIT_CONFIG_VALUE_0': 'true'}):
                # 克隆源与目的地均为本测试创建的临时目录；使用已解析的原生 Git，禁用 shell。
                # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
                subprocess.run([ci.git_executable(), '-c', 'core.autocrlf=false', 'clone', '-q',  # nosec B603
                                str(src), str(fresh)], check=True, shell=False)
            subprocess.run(['git', '-C', str(fresh), 'config', 'core.autocrlf', 'false'], check=True)
            subprocess.run(['git', '-C', str(fresh), 'checkout', '-q', '--detach', base], check=True)
            ci.apply_if_base(fresh, base, patches, root / 'apply.log')
            ci.verify_tree(fresh, base, patches)
            self.assertEqual((fresh / 'code.txt').read_text(), 'fixed\n')
            before = git('rev-parse', 'HEAD')
            ci.verify_tree(src, base, patches)
            self.assertEqual(git('rev-parse', 'HEAD'), before)
            self.assertEqual((src / 'code.txt').read_text(), 'fixed\n')
            (src / 'code.txt').write_text('unrelated\n')
            with self.assertRaises(ValueError):
                ci.verify_tree(src, base, patches)
            git('commit', '-qam', 'unrelated')
            with self.assertRaises(ValueError):
                ci.verify_tree(src, base, patches)
            self.assertEqual((src / 'code.txt').read_text(), 'unrelated\n')

    def test_replay_keeps_intermediate_objects_out_of_shared_repository(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src, patches = root / 'source with spaces', root / 'patches'
            src.mkdir(); patches.mkdir()
            def git(*args):
                return ci.git(src, *args)
            git('init', '-q'); git('config', 'user.name', 'CI test')
            git('config', 'user.email', 'ci@example.invalid')
            git('config', 'core.autocrlf', 'false')
            (src / 'value').write_text('base\n', newline='\n')
            git('add', 'value'); git('commit', '-qm', '基线')
            base = git('rev-parse', 'HEAD')
            for name in ('intermediate', 'final'):
                (src / 'value').write_text(name + '\n', newline='\n')
                git('commit', '-qam', name)
                (patches / (name + '.patch')).write_bytes(subprocess.check_output(
                    [ci.system_tool('git'), '-C', str(src), 'format-patch', '-1', '--stdout']))
            (patches / 'series').write_text('intermediate.patch\nfinal.patch\n')
            linked = root / 'linked worktree'
            git('worktree', 'add', '-q', '--detach', str(linked), 'HEAD')
            objects = src / '.git/objects'
            intermediate = git('rev-parse', 'HEAD^:value')
            missing_object = objects / intermediate[:2] / intermediate[2:]
            # 最终树与基线仍完整，只有重放过程需要的中间对象不存在。
            # Windows 的 Git 松散对象带只读属性；仅解除本测试创建的目标对象再模拟缺失。
            missing_object.chmod(0o600)
            missing_object.unlink()
            before = {p.relative_to(objects): p.read_bytes() for p in objects.rglob('*') if p.is_file()}
            expected_tree = git('rev-parse', 'HEAD^{tree}')
            real_git = ci.git

            def offline_git(source, *args, env=None):
                # 缺失对象不能让校验阶段自动联网；临时共享路径必须使用 LF，兼容 Windows Git。
                self.assertIsNotNone(env)
                self.assertEqual(env.get('GIT_NO_LAZY_FETCH'), '1')
                if 'GIT_OBJECT_DIRECTORY' in env:
                    alternate = Path(env['GIT_OBJECT_DIRECTORY']) / 'info/alternates'
                    self.assertEqual(alternate.read_bytes(), (objects.resolve().as_posix() + '\n').encode())
                return real_git(source, *args, env=env)

            for checkout in (src, linked):
                with self.subTest(checkout=checkout.name):
                    with patch.dict(ci.os.environ, {'GIT_NO_LAZY_FETCH': '0'}), patch.object(ci, 'git', offline_git):
                        self.assertEqual(ci.verify_tree(checkout, base, patches), expected_tree)
                    self.assertFalse(missing_object.exists())
                    self.assertEqual(
                        {p.relative_to(objects): p.read_bytes() for p in objects.rglob('*') if p.is_file()}, before)

    def test_series_rejects_traversal(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            (path / 'series').write_text('../external.patch\n')
            with self.assertRaises(ValueError):
                ci.series(path)

    def test_missing_machine_config_emits_failed_evidence(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(ci.os.environ, {}, clear=True):
            evidence = Path(directory)
            with self.assertRaisesRegex(ValueError, 'AEGIS_CI_CONFIG'):
                ci.build('windows', evidence)
            result = json.loads((evidence / 'result.json').read_text())
            self.assertEqual(result['status'], 'failed')
            self.assertFalse(result['releaseReady'])
            self.assertEqual(result['runtimeAcceptance'], 'pending')

    def test_summary_keeps_missing_installation_explicit(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(ci.os.environ, {}, clear=True):
            path = Path(directory)
            ci.write_json(path / 'result.json', {'platform': 'android', 'status': 'failed', 'runtimeAcceptance': 'pending', 'error': 'device missing'})
            ci.summary(path)
            self.assertIn('device missing', (path / 'summary.md').read_text())
            self.assertIn('未执行', (path / 'summary.md').read_text())

    def test_upstream_monitor_avoids_stale_branch_and_evidence_cache_growth(self):
        workflow = (ci.ROOT / '.github/workflows/chromium-upstream.yml').read_text()
        self.assertIn('branches: [main]', workflow)
        self.assertNotIn('codex/ci/chromium-three-platform', workflow)
        self.assertIn('group: chromium-upstream-monitor\n  cancel-in-progress: false', workflow)
        self.assertIn("github.event_name != 'schedule' || github.repository == 'gcsagroup/aegis-browser'", workflow)
        self.assertIn('ci-evidence/upstream/latest.json', workflow)
        self.assertIn('ci-evidence/upstream/last-success.json', workflow)
        self.assertIn('ci-evidence/upstream/state.json', workflow)
        self.assertNotIn('path: ci-evidence/upstream\n', workflow)
        self.assertIn('chromium-upstream-state-', workflow)
        self.assertIn('chromium-upstream-', workflow)
        self.assertIn('rm -rf ci-evidence/upstream/runs ci-evidence/upstream/sources', workflow)

    def test_patch_conflict_is_preserved_for_manual_review(self):
        source = inspect.getsource(ci.apply_if_base)
        self.assertIn("raise RuntimeError('补丁冲突已保留：' + name)", source)
        self.assertNotIn("'am', '--abort'", source)

    def test_candidate_workflow_is_manual_until_dedicated_runners_are_ready(self):
        workflow = (ci.ROOT / '.github/workflows/chromium-candidate.yml').read_text()
        trigger = workflow.split('permissions:', 1)[0]
        self.assertIn('workflow_dispatch:', trigger)
        self.assertNotIn('\n  push:', trigger)


class RuntimeAcceptanceTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.artifact = self.root / 'candidate.zip'
        self.artifact.write_bytes(b'package fixture')
        self.result = {'runId': 'local-1', 'artifactSha256': ci.sha256(self.artifact)}
        self.baseline = {
            'productCommit': 'product', 'productVersion': '1.0.0.1',
            'sourceTree': 'chromium', 'v8Tree': 'v8', 'featureContractSha256': 'contract',
            'platform': 'mac-arm64',
        }
        self.features = {'features': [{'id': 'example', 'platforms': list(ci.RELEASE_PLATFORM.values())}]}
        self.receipt = {**self.baseline, **self.result, 'checks': dict.fromkeys(ci.REQUIRED_CHECKS, 'passed'),
                        'evidenceFiles': ['runtime.log']}
        self.command = [sys.executable, str(self.root / 'wrapper.py')]

    def invoke(self):
        ci.write_json(self.root / 'feature-baseline.json', self.baseline)
        return ci.collect_runtime_receipt(self.command, self.artifact, self.root, self.root,
                                          self.root, 0, self.result, self.baseline, self.features)

    def emit(self, argv, *_args, **_kwargs):
        directory = Path(argv[argv.index('--evidence') + 1])
        log = directory / 'runtime.log'
        log.write_text('fixture executed')
        output = {**self.receipt, 'featureChecks': {'example': {
            'file': log.name, 'sha256': ci.sha256(log), 'status': 'passed', 'executed': 1}}}
        ci.write_json(Path(argv[argv.index('--receipt') + 1]), output)

    def test_fresh_evidence_and_preserved_raw_receipt_for_each_platform(self):
        for platform in ci.RELEASE_PLATFORM.values():
            with self.subTest(platform=platform), patch.object(ci, 'run', side_effect=self.emit):
                self.baseline['platform'] = platform
                summary = self.invoke()
                path = self.root / self.result['runtimeReceipt']['file']
                self.assertEqual(ci.sha256(path), self.result['runtimeReceipt']['sha256'])
                self.assertEqual(json.loads(path.read_text())['evidenceFiles'], ['runtime.log'])
                ci.contract.validate_features(summary, self.features, 'contract', platform, self.root)
                self.assertEqual(self.root / summary['evidenceFiles'][0], path.parent / 'runtime.log')
                ci.write_json(self.root / 'acceptance.json', summary)
        self.assertEqual(len(list(self.root.glob('acceptance-*/runtime/acceptance.json'))), 3)

    def test_wrapper_exiting_success_without_receipt_preserves_previous_and_fails(self):
        # 以真正的空操作子进程重试相同 runId 和产物，不能读取顶层旧收据。
        with patch.object(ci, 'run', side_effect=self.emit):
            previous = self.invoke()
        ci.write_json(self.root / 'acceptance.json', previous)
        (self.root / 'wrapper.py').write_text('pass')
        with self.assertRaisesRegex(ValueError, '未生成收据'):
            self.invoke()
        self.assertFalse((self.root / 'acceptance.json').exists())
        archived, = self.root.glob('acceptance-*/previous-acceptance.json')
        self.assertEqual(json.loads(archived.read_text()), previous)

    def test_changed_package_or_baseline_after_runtime_is_rejected(self):
        for name in ['candidate.zip', 'feature-baseline.json']:
            with self.subTest(file=name):
                def replace_input(argv, *args, **kw):
                    self.emit(argv, *args, **kw)
                    (self.root / name).write_text('{}')
                self.artifact.write_bytes(b'package fixture')
                with patch.object(ci, 'run', side_effect=replace_input):
                    with self.assertRaisesRegex(ValueError, '候选包或功能基线发生变化'):
                        self.invoke()

    def test_prior_runtime_log_does_not_qualify_current_receipt(self):
        (self.root / 'old.log').write_text('previous')
        self.receipt['evidenceFiles'] = ['../../old.log']
        with patch.object(ci, 'run', side_effect=self.emit), self.assertRaisesRegex(ValueError, '超出'):
            self.invoke()


if __name__ == '__main__':
    unittest.main()
