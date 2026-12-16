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
        self.header.write_text('inline constexpr char kProductVersion[] = "9.2.0.378";\n'
                               'inline constexpr char kProductVersionLabel[] = "Ver 9.2 (378)";\n')
        self.package.write_text('v="${AEGIS_PACKAGE_VERSION:-9.2.0.378}"\n')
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
        for requested, expected, serial in (("9.2.1.1", "9.2.1.1", 379),
                                              (None, "9.2.1.2", 380),
                                              ("9.3.0.1", "9.3.0.1", 381)):
            self.assertEqual(bump.advance(self.browser, requested), expected)
            self.assertEqual(bump.read_product(self.header.read_text()), (expected, serial))
            self.assertIn(bump.product_label(expected), self.header.read_text())
        for name in self.series.read_text().splitlines()[1:]:
            bump.git(chromium, "am", str(self.series.parent / name))
        self.assertEqual(target.read_bytes(), self.header.read_bytes())
        self.assertIn("9.3.0.1", self.package.read_text())
        self.assertIn("Ver 7.5 (348)", self.android.read_text())

    def test_refuses_duplicate_lower_or_inconsistent_inputs(self):
        original = self.header.read_bytes()
        for requested in ["9.2.0.378", "9.2.0.377", "9.1.9.500", "9.2.1.01", "9.2.1.379",
                          "9.2.1.0", "65536.0.0.1", "9.2.65536.1", "9.2.0.10000", "4294967296.0.0.1"]:
            with self.assertRaises(ValueError):
                bump.advance(self.browser, requested)
        for serial in (378, 377, 10_000_000):
            with self.assertRaises(ValueError):
                bump.advance(self.browser, "9.2.1.1", mac_install_serial=serial)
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
        target.write_text('inline constexpr char kProductVersion[] = "9.1.0.380";\n'
                          'inline constexpr char kProductVersionLabel[] = "Ver 9.1 (380)";\n')
        bump.git(scratch, "init", "-q")
        bump.git(scratch, "add", ".")
        bump.git(scratch, "commit", "-qm", "初始 Android 版本")
        (patches / "0001-version.patch").write_bytes(
            bump.git(scratch, "format-patch", "--root", "-1", "--stdout", "--full-index", "--no-signature"))
        (patches / "series").write_text("0001-version.patch\n")
        self.android.write_text('android_override_version_name = "Ver 9.1 (380)"\n'
                                'android_override_version_code = "2007000380"\n')
        desktop_before = self.header.read_bytes()
        for requested in ("9.2.1.1", "9.2.0.379", "9.2.0.10000"):
            with self.assertRaisesRegex(ValueError, 'Android'):
                bump.advance(self.browser, requested, include_android=True)
        self.assertEqual(self.header.read_bytes(), desktop_before)
        self.assertEqual(self.series.read_text(), "0604-previous.patch\n")
        self.assertEqual((patches / "series").read_text(), "0001-version.patch\n")
        self.assertEqual(bump.advance(self.browser, include_android=True), "9.2.0.381")
        android = contract.android_version_header(self.browser)
        self.assertEqual(contract.read_version(android, android=True), ("9.2.0.381", 381, "Ver 9.2 (381)"))
        self.assertEqual(contract.read_version(self.header.read_text()), ("9.2.0.381", 381, "Ver 9.2.0 (381)"))
        self.assertEqual(contract.android_install_version(self.browser, android)[-1], 2007000381)
        self.assertIn("9.2.0.381", self.package.read_text())
        self.assertEqual(bump.advance(self.browser, "9.2.1.1"), "9.2.1.1")
        with self.assertRaisesRegex(ValueError, 'Android.*修订号'):
            bump.advance(self.browser, include_android=True)
        self.assertEqual(bump.read_product(self.header.read_text())[0], "9.2.1.1")
        self.assertEqual(contract.android_version_header(self.browser), android)


if __name__ == "__main__":
    unittest.main()
