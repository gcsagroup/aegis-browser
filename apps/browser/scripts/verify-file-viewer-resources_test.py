"""覆盖 Android 图标回退、旧资源包、压缩资源、编号漂移和内核不匹配。"""

import gzip
import importlib.util
import json
import plistlib
import re
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "resources", Path(__file__).with_name("verify-file-viewer-resources.py"))
resources = importlib.util.module_from_spec(spec)
spec.loader.exec_module(resources)


class ProductResourceTests(unittest.TestCase):
    def setUp(self):
        viewer = resources.VIEWER
        paths = [p for p in sorted(viewer.rglob("*")) if p.is_file()]
        paths.extend(viewer.parent / name for name in resources.DESKTOP_SCRIPTS)
        self.ids = {}
        self.payload = {}
        self.header = ""
        for number, path in enumerate(paths, start=810):
            name = path.relative_to(viewer.parent).as_posix()
            self.ids[name] = number
            key = re.sub("[^A-Z0-9]", "_", name.upper())
            self.header += f"#define IDR_AEGIS_ENHANCEMENT_{key} {number}\n"
            raw = path.read_bytes()
            self.payload[number] = gzip.compress(raw) if name.endswith(".js") else raw

    def test_read_by_generated_id(self):
        resources.verify(self.header, self.payload, product=True)

    def test_checkout_line_endings_do_not_mask_package_changes(self):
        # 允许还原检出时的换行。包内多出的 CR、过期脚本和二进制差异仍然失败。
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "account_settings.js"
            path.write_bytes(b"new\r\n")
            self.assertTrue(resources._matches_source(path, b"new\n"))
            self.assertFalse(resources._matches_source(path, b"old\n"))
            self.assertFalse(resources._matches_source(path, b""))
            binary = path.with_suffix(".wasm")
            binary.write_bytes(path.read_bytes())
            self.assertFalse(resources._matches_source(binary, b"new\n"))
            path.write_bytes(b"new\n")
            self.assertFalse(resources._matches_source(path, b"new\r\n"))

    def test_old_package_reports_all_differences(self):
        # 设置合并由独立脚本执行，缺失时不能让只有新版开关的包通过检查。
        del self.payload[self.ids["account_bookmarks.js"]]
        del self.payload[self.ids["account_settings.js"]]
        for name in ("account_sync.js", "markdown.js", "enhancements.js"):
            self.payload[self.ids[name]] = b"old"
        with self.assertRaises(SystemExit) as error:
            resources.verify(self.header, self.payload, product=True)
        for name in ("account_bookmarks.js", "account_sync.js", "account_settings.js", "markdown.js", "enhancements.js"):
            self.assertIn(name, str(error.exception))

    def test_downloads_requires_handler_and_route(self):
        header = "#define IDR_SETTINGS_SHARED_ROLLUP_JS 47\n#define IDR_SETTINGS_LAZY_LOAD_ROLLUP_JS 98"
        old = {47: b'"/aegisDownloads" aegisDownloadsDescription', 99: b"onDownloadEnhancementsClick_"}
        with self.assertRaises(SystemExit):
            resources.verify_downloads(header, old)
        resources.verify_downloads(header, {**old, 98: gzip.compress(b"onDownloadEnhancementsClick_")})

    def test_android_rejects_stale_diagnostics_from_an_older_package(self):
        # 直接从补丁队列取真实文件，旧诊断脚本和新同步脚本混装也要失败。
        for offset, (name, path) in enumerate(resources.android_resources(product=True), 1500):
            key = re.sub("[^A-Z0-9]", "_", name.upper())
            self.ids[name] = offset
            self.header += f"#define IDR_AEGIS_ACCOUNT_QUOTA_{key} {offset}\n"
            self.payload[offset] = gzip.compress(path.read_bytes())
        resources.verify(self.header, self.payload, android=True, product=True)
        for name in ("account_proxy.js", "account_settings.js"):
            self.payload[self.ids[name]] = gzip.compress(b"old")
        with self.assertRaises(SystemExit) as error:
            resources.verify(self.header, self.payload, android=True, product=True)
        self.assertIn("account_proxy.js", str(error.exception))
        self.assertIn("account_settings.js", str(error.exception))

    def test_android_xml_rejects_doctype_and_invalid_input(self):
        # Android 构建资源无需 DTD，不能通过不同编码、实体或过大输入绕过校验。
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "icon.xml"
            doc = '<!DOCTYPE icon [<!ENTITY image "old">]><icon>&image;</icon>'
            for data in (doc.encode(), doc.encode("utf-16"), b"<icon>", b"x" * (1024 * 1024 + 1)):
                with self.subTest(size=len(data)):
                    path.write_bytes(data)
                    with self.assertRaises(SystemExit):
                        resources.android_xml(path)

    def test_android_launcher_variants_and_first_frame(self):
        # 仅看应用列表会漏掉圆形桌面、恢复标签和欢迎页动效。各入口须能独立阻止回退。
        with tempfile.TemporaryDirectory() as directory:
            src = Path(directory)
            java = src / "chrome/android/java"
            ns = 'xmlns:android="http://schemas.android.com/apk/res/android"'
            icon = (f'<adaptive-icon {ns}>'
                    '<background android:drawable="@mipmap/layered_app_icon_background"/>'
                    '<foreground android:drawable="@mipmap/layered_app_icon_foreground"/>'
                    '<monochrome android:drawable="@drawable/themed_app_icon"/></adaptive-icon>')
            normal = java / "res_base/drawable/ic_launcher.xml"
            circle = normal.with_name("ic_launcher_round.xml")
            foreground = java / "res_chromium_base/mipmap-nodpi/layered_app_icon_foreground.xml"
            themes = java / "res/values/styles.xml"
            motion = src / "components/browser_ui/styles/android/java/res_chromium/raw/signin_spin.json"
            styles = "".join(
                f'<style name="{name}"><item name="android:windowSplashScreenAnimatedIcon">'
                '@drawable/ic_launcher</item></style>'
                for name in ("LauncherTheme", "Base.Theme.Chromium.TabbedMode"))
            files = {
                normal: icon, circle: icon,
                foreground: f'<inset {ns} android:drawable="@mipmap/layered_app_icon" android:inset="14%"/>',
                themes: f'<resources>{styles}</resources>',
                motion: json.dumps({"layers": [{"ks": {"o": {"k": [{"s": [0]}]}}}]}),
            }
            for file, content in files.items():
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(content)
            resources.verify_android_icons(src)
            for file, wrong in (
                (normal, icon.replace("themed_app_icon", "old_mask")),
                (circle, icon.replace("layered_app_icon_foreground", "legacy")),
                (foreground, files[foreground].replace("14%", "0%")),
                (themes, files[themes].replace("Base.Theme.Chromium.TabbedMode", "OldTheme")),
                (motion, files[motion].replace("[0]", "[100]")),
            ):
                with self.subTest(file=file):
                    file.write_text(wrong)
                    with self.assertRaises(SystemExit):
                        resources.verify_android_icons(src)
                    file.write_text(files[file])

    def test_android_torrent_library_and_notices(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "AegisAndroid"
            inputs = out.parent / ".aegis-torrent-input" / out.name
            inputs.mkdir(parents=True)
            for suffix, prefix in (("apk", ""), ("aab", "base/")):
                package = out.parent / ("sample." + suffix)
                with resources.ZipFile(package, "w") as archive:
                    for name in ("lib/arm64-v8a/libaegis_torrent.so", "assets/AegisTorrentNotices.txt"):
                        archive.writestr(prefix + name, name.encode())
                        (inputs / Path(name).name).write_bytes(name.encode())
                resources.verify_android_torrent(package, out)
                for name in ("libaegis_torrent.so", "AegisTorrentNotices.txt"):
                    path = inputs / name
                    original = path.read_bytes()
                    path.write_bytes(b"old")
                    with self.assertRaisesRegex(SystemExit, name):
                        resources.verify_android_torrent(package, out)
                    path.write_bytes(original)

    def test_android_archive_paths_and_ambiguous_modules(self):
        with tempfile.TemporaryDirectory() as directory:
            apk, bundle = (Path(directory) / name for name in ("app.apk", "app.aab"))
            for file, prefix in ((apk, ""), (bundle, "base/")):
                with resources.ZipFile(file, "w") as output:
                    output.writestr(prefix + "assets/resources.pak+123+", b"payload")
                self.assertEqual(resources.android_pak(file), b"payload")
            with resources.ZipFile(bundle, "a") as output:
                output.writestr("extra/assets/resources.pak", b"other")
            with self.assertRaisesRegex(SystemExit, "唯一"):
                resources.android_pak(bundle)

    def test_apk_identity_is_read_from_the_manifest(self):
        data = "package: name='com.gcsa.aegis' versionCode='421' versionName='Ver 11.0 (421)'"
        expected = {"versionCode": 421, "versionName": "Ver 11.0 (421)"}
        resources.verify_apk_version(data, expected)
        for old in ("com.gcsa.aegis", "versionCode='421'", "Ver 11.0"):
            with self.assertRaisesRegex(SystemExit, "安装版本"):
                resources.verify_apk_version(data.replace(old, "stale"), expected)

    def test_mac_rejects_mixed_frameworks_and_old_build_numbers(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "Aegis Browser.app"
            versions = bundle / "Contents/Frameworks/Aegis Browser Framework.framework/Versions"
            pin = "158.0.8127.108"
            pak = versions / pin / "Resources/resources.pak"
            pak.parent.mkdir(parents=True)
            pak.write_bytes(b"test")
            current = versions / "Current"
            current.symlink_to(pin)
            header = (resources.BROWSER / "overlay/chrome/browser/ui/webui/help/aegis_github_update.h").read_text()
            info = {"CFBundleShortVersionString": pin}
            for field in ("ProductVersion", "ProductVersionLabel"):
                info["Aegis" + field] = re.search(r'k' + field + r'\[\] = "([^"]+)";', header)[1]
            plist = bundle / "Contents/Info.plist"
            plist.write_bytes(plistlib.dumps(info))
            self.assertEqual(resources.mac_resources(bundle, pin), pak)
            old = versions / "158.0.8127.89"
            old.mkdir()
            with self.assertRaisesRegex(SystemExit, "框架"):
                resources.mac_resources(bundle, pin)
            old.rmdir()
            current.unlink()
            current.symlink_to(old.name)
            with self.assertRaisesRegex(SystemExit, "框架"):
                resources.mac_resources(bundle, pin)
            info["AegisProductVersion"] = "stale"
            plist.write_bytes(plistlib.dumps(info))
            with self.assertRaisesRegex(SystemExit, "产品版本"):
                resources.mac_resources(bundle, pin)

    def test_stale_kernel(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp)
            (src / "chrome").mkdir()
            (src / "chrome/VERSION").write_text("MAJOR=158\nMINOR=0\nBUILD=8127\nPATCH=89\n")
            with self.assertRaises(SystemExit):
                resources.verify_source(src, False)


if __name__ == "__main__":
    unittest.main()
