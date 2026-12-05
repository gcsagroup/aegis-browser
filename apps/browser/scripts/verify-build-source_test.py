"""真实小型 Git 仓库验证源码门禁，不启动 Chromium 编译。"""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess  # nosec B404 - 使用参数数组且不启用 shell。
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('verify_source', Path(__file__).with_name('verify-build-source.py'))
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


class SourceTests(unittest.TestCase):
    def test_apk_manifest_rejects_other_package_version_or_architecture(self):
        inputs = {'versionName': 'Ver 7.5 (346)', 'versionCode': 2007000346}
        valid = ("package: name='com.gcsa.aegis' versionCode='2007000346' versionName='Ver 7.5 (346)'\n"
                 "native-code: 'arm64-v8a'\n")
        self.assertEqual(check.android_apk_metadata(valid, inputs)['applicationId'], 'com.gcsa.aegis')
        for before, after in [('com.gcsa.aegis', 'com.example.other'), ('2007000346', '2007000345'),
                              ('(346)', '(345)'), ("'arm64-v8a'", "'x86_64'"),
                              ("'arm64-v8a'", "'arm64-v8a' 'x86_64'"), ('native-code:', 'unused:')]:
            with self.subTest(after=after), self.assertRaises(ValueError):
                check.android_apk_metadata(valid.replace(before, after), inputs)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.src = root / 'src'
        self.browser = root / 'browser'
        self.src.mkdir()
        (self.browser / 'patches/v8').mkdir(parents=True)
        (self.browser / 'overlay').mkdir()
        self.init(self.src)
        v8 = self.src / 'v8'
        v8.mkdir()
        self.init(v8)
        (v8 / 'value').write_text('original\n')
        self.commit(v8, 'base')
        self.git(self.src, 'add', 'v8')
        (self.src / 'value').write_text('original\n')
        self.commit(self.src, 'base')
        (self.browser / 'CHROMIUM_COMMIT').write_text(self.git(self.src, 'rev-parse', 'HEAD'))
        for src, directory in [(self.src, self.browser / 'patches'), (v8, self.browser / 'patches/v8')]:
            (src / 'value').write_text('current\n')
            self.commit(src, 'patch')
            (directory / 'one.patch').write_text(self.git(src, 'format-patch', '-1', '--stdout') + '\n')
            (directory / 'series').write_text('one.patch\n')
        (self.browser / 'overlay/value').write_text('current\n')

    def git(self, src, *args):
        executable = shutil.which('git')
        if not executable:
            self.fail('Git 测试需要 git 可执行文件')
        # 已审计：固定工具或测试解释器的 argv；无 shell，无外部命令文本。
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
        return subprocess.check_output([executable, '-C', str(src), *args], text=True, stderr=subprocess.DEVNULL).strip()  # nosec B603

    def init(self, src):
        self.git(src, 'init', '-q')
        self.git(src, 'config', 'user.name', 'Fixture')
        self.git(src, 'config', 'user.email', 'fixture@example.invalid')

    def commit(self, src, message):
        self.git(src, 'add', 'value')
        self.git(src, 'commit', '-qm', message)

    def test_current_source_and_overlay_pass_without_build_claim(self):
        result = check.verify_source(self.src, self.browser)
        self.assertTrue(result['sourceVerified'])
        self.assertFalse(result['built'])
        self.assertFalse(result['runtimeTested'])

    def prepare_android(self):
        (self.browser / 'ci-pins').mkdir()
        shutil.copytree(self.browser / 'patches', self.browser / 'patches-android')
        (self.browser / 'ci-pins/android.json').write_text(json.dumps({
            'commit': (self.browser / 'CHROMIUM_COMMIT').read_text(),
            'patchDirectory': 'patches-android',
        }))

    def test_android_uses_its_pin_and_complete_patch_tree(self):
        self.prepare_android()
        (self.browser / 'CHROMIUM_COMMIT').write_text('desktop-only-pin')
        (self.browser / 'overlay/value').write_text('desktop-only-layout\n')
        result = check.verify_source(self.src, self.browser, platform='android')
        self.assertTrue(result['sourceVerified'])
        self.assertEqual(result['platform'], 'android')
        self.assertEqual(result['patchDirectory'], 'patches-android')
        self.assertEqual(result['overlayFilesChecked'], 0)
        self.assertFalse(result['built'])

    def test_android_rejects_unrelated_source_and_preserves_it(self):
        self.prepare_android()
        (self.src / 'value').write_text('unrelated Android source\n')
        self.commit(self.src, 'unrelated')
        with self.assertRaisesRegex(ValueError, '源码与本次候选补丁不一致'):
            check.verify_source(self.src, self.browser, platform='android')
        self.assertEqual((self.src / 'value').read_text(), 'unrelated Android source\n')

    def test_android_rejects_wrong_v8(self):
        self.prepare_android()
        (self.src / 'v8/value').write_text('unrelated V8 source\n')
        self.commit(self.src / 'v8', 'unrelated')
        with self.assertRaisesRegex(ValueError, '源码与本次候选补丁不一致'):
            check.verify_source(self.src, self.browser, platform='android')

    def test_android_rejects_patch_directory_outside_browser(self):
        self.prepare_android()
        (self.browser / 'ci-pins/android.json').write_text(json.dumps({
            'commit': (self.browser / 'CHROMIUM_COMMIT').read_text(),
            'patchDirectory': '../src',
        }))
        with self.assertRaisesRegex(ValueError, '补丁目录必须位于'):
            check.verify_source(self.src, self.browser, platform='android')

    def test_unsaved_work_is_preserved(self):
        (self.src / 'value').write_text('do not overwrite\n')
        with self.assertRaisesRegex(ValueError, '未保存'):
            check.verify_source(self.src, self.browser)
        self.assertEqual((self.src / 'value').read_text(), 'do not overwrite\n')

    def test_stale_committed_tree_is_rejected(self):
        (self.src / 'value').write_text('old source\n')
        self.commit(self.src, 'unrelated')
        with self.assertRaisesRegex(ValueError, '源码与本次候选补丁不一致'):
            check.verify_source(self.src, self.browser)

    def test_wrong_v8_is_rejected(self):
        (self.src / 'v8/value').write_text('old v8\n')
        self.commit(self.src / 'v8', 'unrelated')
        with self.assertRaises(ValueError):
            check.verify_source(self.src, self.browser)

    def test_copied_v8_without_git_cannot_borrow_parent_identity(self):
        (self.src / 'v8/.git').rename(Path(self.temp.name) / 'saved-v8-git')
        with self.assertRaisesRegex(ValueError, '独立 Git 来源'):
            check.verify_source(self.src, self.browser)

    def test_overlay_mismatch_and_missing_file_are_rejected(self):
        (self.browser / 'overlay/value').write_text('unpublished\n')
        with self.assertRaisesRegex(ValueError, 'overlay'):
            check.verify_source(self.src, self.browser)
        (self.browser / 'overlay/value').unlink()
        (self.browser / 'overlay/missing').write_text('missing\n')
        with self.assertRaisesRegex(ValueError, 'overlay'):
            check.verify_source(self.src, self.browser)


if __name__ == '__main__':
    unittest.main()
