"""付费编排的失败边界；用真实子进程和临时 Git 仓库验证。"""
import base64
import hashlib
import json
from pathlib import Path, PureWindowsPath
import re
import runpy
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch

import windows_hosted as hosted


class HostedTrialTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.logs = self.root / 'evidence'
        self.logs.mkdir()
        self.runner = hosted.Runner(self.logs, self.root, minutes=1, minimum_gib=0)

    def test_real_process_output_is_retained(self):
        self.runner.run('success', [sys.executable, '-c', 'print("representative input")'], self.root)
        self.assertIn('representative input', (self.logs / 'success.log').read_text())

    def test_installed_torrent_headers_keep_source_clean(self):
        source = self.root / 'src'
        deps = source / 'third_party/aegis_libtorrent'
        deps.mkdir(parents=True)
        ignore = hosted.BROWSER / 'overlay/third_party/aegis_libtorrent/.gitignore'
        (deps / '.gitignore').write_bytes(ignore.read_bytes())
        hosted.candidate.git(source, 'init', '-q')
        hosted.candidate.git(source, 'add', 'third_party/aegis_libtorrent/.gitignore')
        hosted.candidate.git(source, '-c', 'user.name=测试', '-c',
                             'user.email=test@example.invalid', 'commit', '-qm', '固定输入')
        packages = runpy.run_path(str(hosted.BROWSER / 'scripts/bootstrap-torrent-deps.py'))
        for filename, _, _, _, destination in packages['PACKAGES']:
            for path in (deps / 'dist' / filename, deps / destination / 'test.hpp'):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
        self.assertFalse(hosted.candidate.git(source, 'status', '--porcelain'))
        # 依赖树之外的文件仍然需要触发源码变更检查。
        (deps / packages['BOOST'] / 'unrelated.hpp').touch()
        self.assertIn('unrelated.hpp', hosted.candidate.git(
            source, 'status', '--porcelain', '--untracked-files=all'))

    def test_reuse_torrent_headers_with_windows_paths(self):
        install = runpy.run_path(str(hosted.BROWSER / 'scripts/bootstrap-torrent-deps.py'))['install']
        package = self.root / 'headers.tar'
        original = self.root / 'a.hpp'
        original.write_bytes(b'original')
        with tarfile.open(package, 'w') as archive:
            archive.add(original, 'pkg/include/a.hpp')
        destination = self.root / 'installed'
        install(package, 'pkg', destination)
        relative = Path.relative_to

        # 让非 Windows 主机也实际比较两种路径类型。
        def windows_relative(item, *args, **kwargs):
            result = relative(item, *args, **kwargs)
            return PureWindowsPath(result) if args == (destination,) else result

        with patch.object(Path, 'relative_to', windows_relative):
            install(package, 'pkg', destination)
            header = destination / 'include/a.hpp'
            header.write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, '现有源码与固定版本不同'):
                install(package, 'pkg', destination)
            self.assertEqual(header.read_bytes(), b'changed')
            header.write_bytes(b'original')
            (destination / 'extra.hpp').touch()
            with self.assertRaisesRegex(ValueError, '现有源码与固定版本不同'):
                install(package, 'pkg', destination)

    def test_fixed_source_has_origin_before_gclient_takeover(self):
        upstream = self.root / 'upstream'
        upstream.mkdir()
        def git(path, *args):
            return subprocess.check_output(['git', '-C', str(path), *args], text=True).strip()
        git(upstream, 'init', '-q')
        git(upstream, 'config', 'user.name', '测试')
        git(upstream, 'config', 'user.email', 'test@example.invalid')
        (upstream / 'DEPS').write_text('deps = {}\n', newline='\n')
        git(upstream, 'add', 'DEPS')
        git(upstream, 'commit', '-qm', '固定输入')
        git(upstream, 'tag', 'test-pin')
        base = git(upstream, 'rev-parse', 'HEAD')
        work = self.root / 'checkout'
        work.mkdir()
        source = hosted.checkout_source(self.runner, work, None, upstream.as_uri(),
                                        'refs/tags/test-pin', base)
        self.assertEqual(git(source, 'remote', 'get-url', 'origin'), upstream.as_uri())
        # 重放上次 gclient 真正失败的命令，确认无需凭空创建或猜测远端。
        git(source, 'remote', 'set-url', 'origin', upstream.as_uri())
        hosted.verify_source_identity(source, upstream.as_uri(), base)
        git(source, 'remote', 'set-url', 'origin', 'https://example.invalid/wrong.git')
        with self.assertRaisesRegex(ValueError, 'origin'):
            hosted.verify_source_identity(source, upstream.as_uri(), base)

    def preflight_repository(self):
        source = self.root / 'chromium'
        source.mkdir()
        git = hosted.candidate.git
        git(source, 'init', '-q')
        data = b'fixed sparse input'
        for path in hosted.PREFLIGHT_PATHS:
            entry = source / path
            entry.parent.mkdir(parents=True, exist_ok=True)
            entry.write_bytes(data)
        git(source, 'add', '.')
        git(source, '-c', 'user.name=CI', '-c', 'user.email=test@example.invalid',
            '-c', 'commit.gpgSign=false', 'commit', '-qm', '固定预检清单')
        base = git(source, 'rev-parse', 'HEAD')
        git(source, 'fetch', '-q', '.', base)
        return source, base, data

    def test_preload_restores_verified_blobs_for_git_checkout(self):
        source, base, data = self.preflight_repository()
        blob = hosted.candidate.git(source, 'rev-parse', base + ':DEPS')
        # 测试文件共享一个对象，从临时仓库删除它，以检验真实的对象恢复。
        loose = source / '.git/objects' / blob[:2] / blob[2:]
        loose.chmod(0o600)
        loose.unlink()
        with patch.object(hosted.http.client, 'HTTPSConnection') as connection:
            response = connection.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = base64.b64encode(data)
            hosted.preload_preflight_blobs(source, base, None, self.logs)
        receipt = json.loads((self.logs / 'source-prefetch.json').read_bytes())
        self.assertIn('.gitattributes', receipt['inputs'])
        self.assertEqual(receipt, {'commit': base, 'inputs': {
            path: {'blob': blob, 'sha256': hashlib.sha256(data).hexdigest()}
            for path in hosted.PREFLIGHT_PATHS}})
        self.assertEqual(hosted.candidate.git(source, 'cat-file', 'blob', blob), data.decode())

    def test_preload_rejects_wrong_commit_and_corrupt_blob(self):
        source, base, _ = self.preflight_repository()
        with patch.object(hosted.http.client, 'HTTPSConnection') as connection:
            with self.assertRaisesRegex(ValueError, '固定提交'):
                hosted.preload_preflight_blobs(source, '0' * 40, None, self.logs)
            connection.assert_not_called()
            response = connection.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = base64.b64encode(b'wrong content')
            with self.assertRaisesRegex(ValueError, 'Git 对象不匹配'):
                hosted.preload_preflight_blobs(source, base, None, self.logs)
        self.assertFalse((self.logs / 'source-prefetch.json').exists())

    def test_preload_records_fallback_on_upstream_http_failure(self):
        source, base, _ = self.preflight_repository()
        with patch.object(hosted.http.client, 'HTTPSConnection') as connection:
            connection.return_value.getresponse.return_value.status = 502
            hosted.preload_preflight_blobs(source, base, None, self.logs)
        receipt = json.loads((self.logs / 'source-prefetch.json').read_bytes())
        self.assertEqual(receipt['inputs'], {
            path: {'gitFallback': True, 'httpStatus': 502} for path in hosted.PREFLIGHT_PATHS})

    def test_nonzero_exit_preserves_log_and_fails(self):
        with self.assertRaisesRegex(RuntimeError, '退出码 3'):
            self.runner.run('failure', [sys.executable, '-c', 'print("failed");exit(3)'], self.root)
        self.assertIn('failed', (self.logs / 'failure.log').read_text())

    def test_elapsed_budget_never_launches(self):
        self.runner.deadline = 0
        with self.assertRaises(TimeoutError):
            self.runner.run('expired', [sys.executable, '-c', 'exit(0)'], self.root)
        self.assertFalse((self.logs / 'expired.log').exists())

    def test_running_process_is_stopped_at_deadline(self):
        self.runner.deadline = hosted.time.monotonic() + 0.5
        with self.assertRaises(TimeoutError):
            self.runner.run('timeout', [sys.executable, '-c', 'import time;time.sleep(30)'], self.root)

    def test_runner_rejects_tool_names_from_working_directory(self):
        # 同名程序即使在 checkout 内存在，也不能被当作托管机工具启动。
        (self.root / 'compiler').write_text('fixture')
        with patch.object(hosted.subprocess, 'Popen') as launch:
            with self.assertRaisesRegex(ValueError, '绝对'):
                self.runner.run('unexpected', ['compiler'], self.root)
            launch.assert_not_called()

    def test_windows_cleanup_error_preserves_original_timeout(self):
        # 重现远端 taskkill 返回 255，以及清理命令本身无法启动两种情形。
        for cleanup_error in [subprocess.CalledProcessError(255, ['taskkill']),
                              FileNotFoundError('taskkill missing')]:
            with self.subTest(cleanup_error=cleanup_error):
                process = Mock(pid=123, returncode=None)
                process.poll.return_value = None
                self.runner.deadline = 1
                with patch.object(hosted.os, 'name', 'nt'), \
                     patch.object(hosted.candidate, 'command_argv', return_value=['compiler']), \
                     patch.object(hosted.subprocess, 'CREATE_NEW_PROCESS_GROUP', 512, create=True), \
                     patch.object(hosted.subprocess, 'Popen', return_value=process), \
                     patch.object(hosted.time, 'monotonic', side_effect=[0, 0, 2]), \
                     patch.object(hosted.candidate, 'windows_system_executable', return_value='taskkill'), \
                     patch.object(hosted.subprocess, 'run', side_effect=cleanup_error):
                    with self.assertRaisesRegex(TimeoutError, '本次构建时限已到') as caught:
                        self.runner.run('timeout', ['compiler'], self.root)
                self.assertIn(str(cleanup_error), caught.exception.__notes__[0])
                process.kill.assert_called_once()
                process.wait.assert_called_once_with(timeout=10)

    def test_real_process_is_reaped_when_tree_cleanup_fails(self):
        self.runner.deadline = hosted.time.monotonic() + 0.5
        real_popen = subprocess.Popen
        processes = []
        def start(*args, **kwargs):
            process = real_popen(*args, **kwargs)
            processes.append(process)
            self.addCleanup(lambda: process.kill() if process.poll() is None else None)
            return process
        cleanup = (patch.object(hosted.subprocess, 'run',
                                side_effect=subprocess.CalledProcessError(255, ['taskkill']))
                   if hosted.os.name == 'nt' else
                   patch.object(hosted.os, 'killpg', side_effect=ProcessLookupError('清理竞争')))
        with patch.object(hosted.subprocess, 'Popen', side_effect=start), cleanup:
            with self.assertRaisesRegex(TimeoutError, '本次构建时限已到') as caught:
                self.runner.run('timeout-cleanup',
                                [sys.executable, '-c', 'import time;time.sleep(30)'], self.root)
        self.assertIn('清理异常', caught.exception.__notes__[0])
        self.assertIsNotNone(processes[0].poll())

    def test_failure_receipts_keep_original_error_and_cleanup_note(self):
        error = TimeoutError('本次构建时限已到')
        error.add_note('build 清理异常：taskkill exit 255')
        def environment(key, default=None):
            if key == 'RUNNER_ENVIRONMENT':
                raise error
            return default
        # 两个入口的结果文件均须保留主错误及附注。
        for entry, filename in [(hosted.preflight, 'toolchain-result.json'),
                                (hosted.build, 'result.json')]:
            with self.subTest(entry=entry.__name__):
                evidence = self.root / entry.__name__
                with patch.object(hosted.sys, 'platform', 'win32'), \
                     patch.object(hosted.os.environ, 'get', side_effect=environment):
                    with self.assertRaises(TimeoutError):
                        entry(self.root / 'unused', evidence)
                result = json.loads((evidence / filename).read_text())
                self.assertEqual(result['error'], '本次构建时限已到')
                self.assertEqual(result['errorNotes'], ['build 清理异常：taskkill exit 255'])

    def test_low_space_never_launches(self):
        self.runner.minimum = 10**30
        with self.assertRaisesRegex(RuntimeError, '空间不足'):
            self.runner.run('space', [sys.executable, '-c', 'exit(0)'], self.root)
        self.assertFalse((self.logs / 'space.log').exists())

    def test_test_receipt_rejects_empty_failed_and_wrong_cases(self):
        receipt = self.root / 'tests.json'
        for data in [{}, {'per_iteration_data': [{}]},
                     {'per_iteration_data': [{'A': [{'status': 'FAILURE'}]}]},
                     {'per_iteration_data': [{'A': [{'status': 'SKIPPED'}]}]}]:
            receipt.write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                hosted.check_test_summary(receipt)
        receipt.write_text(json.dumps({'per_iteration_data': [{'A': [{'status': 'SUCCESS'}]}]}))
        self.assertEqual(hosted.check_test_summary(receipt, {'A'}), 1)
        with self.assertRaisesRegex(ValueError, '清单'):
            hosted.check_test_summary(receipt, {'B'})

    def test_windows_trial_test_names_match_native_sources(self):
        source = hosted.BROWSER / 'overlay/chrome/browser/aegis'
        enhancements = (source / 'enhancements/enhancement_browsertest.cc').read_text()
        access = '\n'.join((source / 'access' / file).read_text() for file in (
            'access_core_log_disk_win_unittest.cc',
            'access_log_export_dialog_win_unittest.cc',
            'access_local_core_win_unittest.cc',
        ))
        self.assertEqual(hosted.ENHANCEMENT_CASES, {
            'EnhancementBrowserTest.' + name for name in re.findall(
                r'IN_PROC_BROWSER_TEST_F\(EnhancementBrowserTest,\s*(\w+)\)', enhancements)
        })
        self.assertEqual(hosted.ACCESS_CORE_CASES, {
            suite + '.' + name for suite, name in re.findall(
                r'TEST(?:_F)?\((\w+),\s*(\w+)\)', access)
        })
        self.assertIn(hosted.ACCESS_CORE_TESTS, hosted.TARGETS)
        self.assertIn(hosted.TORRENT_TESTS, hosted.TARGETS)
        windows_bt = (source / 'aegis_torrent_win_browsertest.cc').read_text(encoding='utf-8')
        self.assertEqual(hosted.TORRENT_BROWSER_CASES, {
            'AegisTorrentWinBrowserTest.' + name for name in re.findall(
                r'IN_PROC_BROWSER_TEST_F\(AegisTorrentWinBrowserTest,\s*(\w+)\)', windows_bt)
        })

    def test_selected_assistant_gate_cases_exist_in_the_actual_native_sources(self):
        source = hosted.BROWSER / 'overlay/chrome/browser/ui/webui/aegis_agent'
        text = '\n'.join((source / name).read_text(encoding='utf-8') for name in (
            'assistant_page_actions_browsertest.cc', 'assistant_workspace_browsertest.cc'))
        actual = {suite + '.' + name for suite, name in re.findall(
            r'IN_PROC_BROWSER_TEST_F\(\s*(\w+)\s*,\s*(\w+)\s*\)', text)}
        self.assertTrue(hosted.ASSISTANT_NATIVE_CASES <= actual,
                        hosted.ASSISTANT_NATIVE_CASES - actual)
        self.assertIn('assistant_action_browsertests', hosted.TARGETS)
        self.assertIn('assistant_page_text_tests', hosted.TARGETS)
        self.assertIn(hosted.ASSISTANT_CONTENT_TESTS, hosted.TARGETS)
        content_cases = hosted.assistant_content_cases(hosted.BROWSER / 'overlay' / hosted.ASSISTANT_CONTENT_SOURCE)
        self.assertIn('FindNodeAtPointTest.TargetInMainDocumentBasic', content_cases)
        self.assertIn('PageContentProtoUtilTestWithWebContents.ConvertPopup', content_cases)

    def test_content_receipt_requires_each_parameterized_case(self):
        cases = hosted.assistant_content_cases(hosted.BROWSER / 'overlay' / hosted.ASSISTANT_CONTENT_SOURCE)
        first_suite_case = 'All/PageContentProtoUtilTestIframeSilentFail.IframeDestroyed/1'
        second_suite_case = ('All/PageContentProtoUtilAutofillRedactionTest.'
                             'ConvertFormControlDataWithAutofill_RedactsOtpFields/3')
        self.assertEqual(sum(name.startswith('All/') for name in cases), 42)
        self.assertIn(first_suite_case, cases)
        self.assertIn(second_suite_case, cases)
        receipt = self.root / 'assistant_content_tests.json'
        for missing in (None, first_suite_case, second_suite_case):
            iteration = {name: [{'status': 'SUCCESS'}] for name in cases if name != missing}
            receipt.write_text(json.dumps({'per_iteration_data': [iteration]}))
            if missing is None:
                self.assertEqual(hosted.check_test_summary(receipt, cases), len(cases))
            else:
                with self.assertRaisesRegex(ValueError, '清单'):
                    hosted.check_test_summary(receipt, cases)

    def test_incremental_assistant_build_includes_native_settings_dependencies(self):
        script = (hosted.BROWSER / 'scripts/assistant-dev.ps1').read_text(encoding='utf-8')
        native_files = script.split('$nativeFiles = @(', 1)[1].split('\n)', 1)[0]
        for name in ('chrome/browser/ui/webui/settings/settings_ui.cc',
                     'chrome/browser/ui/webui/settings/BUILD.gn',
                     'chrome/browser/resources/aegis/enhancements_shared/i18n.js'):
            self.assertIn(f"'{name}'", native_files)
            self.assertTrue((hosted.BROWSER / 'overlay' / name).is_file())

    def test_plain_gtest_receipt_rejects_missing_partial_duplicate_and_skipped_cases(self):
        expected = {'Text.A', 'Text.B'}
        receipt = self.root / 'gtest.json'
        def report(names, **changes):
            value = {'tests': len(names), 'failures': 0, 'disabled': 0, 'errors': 0,
                     'testsuites': [{'name': 'Text', 'testsuite': [
                         {'name': name, 'status': 'RUN', 'result': 'COMPLETED'} for name in names]}]}
            value.update(changes)
            return value
        good = report(['A', 'B'])
        receipt.write_text(json.dumps(good))
        self.assertEqual(hosted.check_plain_gtest_summary(receipt, expected), 2)
        skipped = report(['A', 'B']); skipped['testsuites'][0]['testsuite'][1]['status'] = 'NOTRUN'
        late_error = report(['A', 'B']); late_error['testsuites'][0]['testsuite'][1]['failures'] = [{'failure': 'error'}]
        for value in [report([]), report(['A']), report(['A', 'B', 'B']),
                      report(['A', 'B'], tests=3), report(['A', 'B'], disabled=1),
                      report(['A', 'B'], errors=1), skipped, late_error]:
            receipt.write_text(json.dumps(value))
            with self.assertRaises(RuntimeError):
                hosted.check_plain_gtest_summary(receipt, expected)
        with self.assertRaises(ValueError):
            hosted.check_plain_gtest_summary(receipt, set())
        receipt.unlink()
        with self.assertRaises(FileNotFoundError):
            hosted.check_plain_gtest_summary(receipt, expected)

    def test_windows_routing_regressions_are_in_the_execution_plan(self):
        source = hosted.BROWSER / 'overlay/chrome/browser/aegis/access'
        files = {
            'access_service_coordinator_unittests': 'access_site_proxy_product_unittest.cc',
            'access_network_context_transport_unittests': 'access_private_publication_unittest.cc',
        }
        for target, filename in files.items():
            case = re.search(r'#if BUILDFLAG\(IS_MAC\) \|\| BUILDFLAG\(IS_WIN\)\s+'
                             r'TEST_F\((\w+),\s*(\w+)\)', (source / filename).read_text())
            self.assertIsNotNone(case, filename)
            self.assertEqual(hosted.ROUTING_CASES[target], '.'.join(case.groups()))
            self.assertIn(target, hosted.TARGETS)

    def test_patch_replay_and_dirty_source_boundary(self):
        source = self.root / 'src'
        source.mkdir()
        def git(*args):
            return subprocess.check_output(['git', '-C', str(source), *args], text=True).strip()
        git('init')
        git('config', 'user.name', '测试')
        git('config', 'user.email', 'test@example.invalid')
        git('config', 'core.autocrlf', 'false')
        (source / 'sample.txt').write_text('before\n')
        git('add', 'sample.txt')
        git('commit', '-m', 'base')
        base = git('rev-parse', 'HEAD')
        (source / 'sample.txt').write_text('after\n')
        diff = git('diff') + '\n'
        git('restore', 'sample.txt')
        patches = self.root / 'patches'
        patches.mkdir()
        (patches / 'series').write_text('sample.patch\n')
        (patches / 'sample.patch').write_text(diff)
        (source / 'unrelated.txt').write_text('保留')
        with self.assertRaisesRegex(ValueError, '有改动'):
            hosted.patch_checkout(self.runner, source, base, patches, 'dirty')
        self.assertEqual((source / 'unrelated.txt').read_text(), '保留')
        (source / 'unrelated.txt').unlink()
        tree = hosted.patch_checkout(self.runner, source, base, patches, 'patch')
        self.assertEqual(tree, git('rev-parse', 'HEAD^{tree}'))
        self.assertEqual((source / 'sample.txt').read_text(), 'after\n')

    def test_non_windows_produces_failed_receipt_without_work_directory(self):
        evidence = self.root / 'guard-evidence'
        work = self.root / 'work'
        with patch.object(hosted.sys, 'platform', 'darwin'), patch.dict(hosted.os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, '托管 Windows'):
                hosted.build(work, evidence)
        self.assertFalse(work.exists())
        result = json.loads((evidence / 'result.json').read_text())
        self.assertEqual(result['status'], 'failed')
        self.assertEqual(result['uiAcceptance'], 'pending')

    def test_missing_git_wrapper_stops_before_dependency_sync(self):
        depot = self.root / 'depot'
        depot.mkdir()
        for name in ['python3.bat', 'vpython3.bat', 'gclient.bat']:
            (depot / name).write_text('@echo off')
        with self.assertRaisesRegex(ValueError, 'git.bat'):
            hosted.require_depot_wrappers(depot)
        (depot / 'git.bat').write_text('@echo off')
        hosted.require_depot_wrappers(depot)

    def test_older_sdk_does_not_satisfy_chromium_requirement(self):
        old = self.root / 'Include/10.0.26100.0/um'
        old.mkdir(parents=True)
        (old / 'windows.h').write_text('old SDK')
        with self.assertRaisesRegex(ValueError, '10.0.28000.0'):
            hosted.require_sdk(self.root)

    def test_sdk_without_x86_link_library_is_rejected(self):
        for name in hosted.sdk_files():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b'fixture')
        hosted.require_sdk(self.root)
        (self.root / f'Lib/{hosted.SDK_VERSION}/um/x86/kernel32.lib').unlink()
        with self.assertRaisesRegex(ValueError, 'um/x86/kernel32.lib'):
            hosted.require_sdk(self.root)

    def test_chromium_sdk_version_drift_is_rejected(self):
        source = self.root / 'src'
        script = source / 'build/toolchain/win/setup_toolchain.py'
        script.parent.mkdir(parents=True)
        script.write_text("SDK_VERSION = '10.0.99999.0'\n")
        with self.assertRaisesRegex(ValueError, '源码要求不一致'):
            hosted.check_chromium_toolchain(self.runner, source, self.root, {})

    def test_preflight_rejects_non_windows_with_failure_receipt(self):
        evidence = self.root / 'toolchain-evidence'
        work = self.root / 'toolchain-work'
        with patch.object(hosted.sys, 'platform', 'darwin'):
            with self.assertRaisesRegex(ValueError, '托管 Windows'):
                hosted.preflight(work, evidence)
        self.assertFalse(work.exists())
        self.assertEqual(json.loads((evidence / 'toolchain-result.json').read_text())['status'], 'failed')


if __name__ == '__main__':
    unittest.main()
