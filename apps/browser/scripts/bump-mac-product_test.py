"""验证独立桌面版本可重放，发布协议不随 Android 或内核版本移动。"""
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("bump", Path(__file__).with_name("bump-mac-product.py"))
bump = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bump)


class MacProductTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name)
        bump.git(self.repo, "init", "-q")
        self.browser = self.repo / "apps/browser"
        self.header = self.browser / "overlay" / bump.HEADER
        self.package = self.browser / "scripts/package.sh"
        self.series = self.browser / "patches/series"
        for path in (self.header, self.package, self.series):
            path.parent.mkdir(parents=True, exist_ok=True)
        self.header.write_text('kProductVersion[] = "7.5.0.348";\n"Ver 7.5 (348)"\n')
        self.package.write_text('v="${AEGIS_PACKAGE_VERSION:-7.5.0.348}"\n')
        self.series.write_text("0604-previous.patch\n")
        self.android = self.browser / "args/aegis-android.gn"
        self.android.parent.mkdir()
        self.android.write_text('android_override_version_name = "Ver 7.5 (348)"\n')

    def test_two_releases_replay_in_order(self):
        chromium = self.repo / "chromium"
        target = chromium / bump.HEADER
        target.parent.mkdir(parents=True)
        shutil.copyfile(self.header, target)
        bump.git(chromium, "init", "-q")
        bump.git(chromium, "add", ".")
        bump.git(chromium, "commit", "-qm", "测试旧版本")
        self.assertEqual(bump.advance(self.browser, "7.6.0.349"), "7.6.0.349")
        self.assertEqual(bump.advance(self.browser), "7.6.0.350")
        for name in self.series.read_text().splitlines()[1:]:
            bump.git(chromium, "am", str(self.series.parent / name))
        self.assertEqual(target.read_bytes(), self.header.read_bytes())
        self.assertIn("7.6.0.350", self.package.read_text())
        self.assertIn("Ver 7.5 (348)", self.android.read_text())

    def test_refuses_duplicate_lower_or_inconsistent_inputs(self):
        original = self.header.read_bytes()
        for requested in ["7.5.0.348", "7.4.0.349", "8.0.0.01", "8.0.0.347"]:
            with self.assertRaises(ValueError):
                bump.advance(self.browser, requested)
        self.package.write_text("版本已被并行修改\n")
        with self.assertRaises(ValueError):
            bump.advance(self.browser)
        self.assertEqual(self.header.read_bytes(), original)
        self.assertEqual(self.series.read_text(), "0604-previous.patch\n")

    def test_joint_version_replays_both_platforms_and_preserves_atomicity(self):
        from ci.candidate import contract
        patches = self.browser / "patches-android"
        patches.mkdir()
        pin = self.browser / "ci-pins/android.json"
        pin.parent.mkdir()
        pin.write_text(json.dumps({"patchDirectory": patches.name}))
        scratch = self.repo / "android-source"
        target = scratch / bump.HEADER
        target.parent.mkdir(parents=True)
        target.write_text('kProductVersion[] = "7.4.0.350";\n"Ver 7.4 (350)"\n')
        bump.git(scratch, "init", "-q")
        bump.git(scratch, "add", ".")
        bump.git(scratch, "commit", "-qm", "初始 Android 版本")
        (patches / "0001-version.patch").write_bytes(
            bump.git(scratch, "format-patch", "--root", "-1", "--stdout", "--full-index", "--no-signature"))
        (patches / "series").write_text("0001-version.patch\n")
        self.android.write_text('android_override_version_name = "Ver 7.4 (350)"\n'
                                'android_override_version_code = "2007000350"\n')
        desktop_before = self.header.read_bytes()
        with self.assertRaises(ValueError):
            bump.advance(self.browser, "7.5.0.349", include_android=True)
        self.assertEqual(self.header.read_bytes(), desktop_before)
        self.assertEqual(self.series.read_text(), "0604-previous.patch\n")
        self.assertEqual((patches / "series").read_text(), "0001-version.patch\n")
        self.assertEqual(bump.advance(self.browser, include_android=True), "7.5.0.351")
        android = contract.android_version_header(self.browser)
        self.assertEqual(contract.read_version(android), contract.read_version(self.header.read_text()))
        self.assertEqual(contract.android_install_version(self.browser, android)[-1], 2007000351)
        self.assertIn("7.5.0.351", self.package.read_text())


if __name__ == "__main__":
    unittest.main()
