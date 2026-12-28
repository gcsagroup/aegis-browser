"""验证 Windows 订阅核心来自固定版本、许可证随包分发，且旧产物不能掩盖损坏的输入。"""
import configparser
import hashlib
import importlib.util
from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

REPO_ROOT = Path(__file__).resolve().parents[3]
ACCESS = REPO_ROOT / "apps/browser/overlay/chrome/browser/aegis/access"
spec = importlib.util.spec_from_file_location("link_installer", ACCESS / "prepare_link_installer.py")
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class InstallerTest(unittest.TestCase):
    def test_manifest_only_admits_expected_files_once(self):
        # 清单来自版本库，只能描述安装契约中的成员，缺项、路径和重复项均失败。
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "checksums"
            valid = (ACCESS / "windows_link_core.sha256").read_text().splitlines()
            for lines in (valid[:1], valid + valid, [valid[0].replace("xray.exe", "../xray.exe"), valid[1]]):
                path.write_text("\n".join(lines))
                with self.assertRaises(ValueError):
                    installer.read_pins(path)

    def test_only_https_release_redirects(self):
        # 在线打包允许官方资产 CDN，拒绝跨站、明文或 URL 内携带的凭据。
        request = installer.urllib.request.Request(installer.RELEASE)
        redirect = installer.ReleaseRedirect()
        def follow(target):
            return redirect.redirect_request(request, None, 302, "Found", {}, target)
        cdn = "https://release-assets.githubusercontent.com/example"
        self.assertEqual(follow(cdn).full_url, cdn)
        for target in ("file:///tmp/archive", "http://github.com/a", "https://github.com.evil.test/a",
                       "https://user@github.com/a", "https://github.com:444/a"):
            with self.subTest(target=target), self.assertRaises(ValueError):
                follow(target)

    def test_installer_pin_matches_browser(self):
        # 客户端二次校验安装的核心。构建侧与运行侧的摘要必须指向同一份程序。
        runtime = (ACCESS / "access_local_core_manager.cc").read_text(encoding="utf-8")
        self.assertIn('"' + installer.PINS["xray.exe"] + '"', runtime)

    def test_license_pin_matches_product_notice(self):
        """发行包须附带产品已登记的 MPL 许可证原文。"""
        notice = REPO_ROOT / "scripts/licenses/access-core/xray-core-LICENSE.txt"
        self.assertEqual(installer.PINS["LICENSE"], hashlib.sha256(notice.read_bytes()).hexdigest())

    def test_rejects_changed_archive_before_publishing(self):
        """相同成员所在的归档变化时保留已有安装清单。"""
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            template, manifest, assets = root / "chrome.release", root / "package.release", root / "assets"
            template.write_text("[GENERAL]\n")
            manifest.write_text("previous")
            archive = BytesIO()
            with ZipFile(archive, "w") as upstream:
                upstream.writestr("xray.exe", b"test")
                upstream.writestr("LICENSE", b"test")
            approved = hashlib.sha256(archive.getvalue()).hexdigest()
            with ZipFile(archive, "a") as changed:
                changed.writestr("unexpected", b"changed")
            pins = dict.fromkeys(("xray.exe", "LICENSE"), hashlib.sha256(b"test").hexdigest())
            archive.seek(0)
            with (patch.object(installer, "PINS", pins),
                  patch.object(installer, "ARCHIVE_SHA256", approved),
                  patch.object(installer.urllib.request, "build_opener") as opener):
                opener.return_value.open.return_value = archive
                with self.assertRaisesRegex(ValueError, "归档"):
                    installer.prepare(template, manifest, assets)
            self.assertEqual(manifest.read_text(), "previous")
            self.assertEqual(list(assets.iterdir()), [])

    def test_official_archive_and_offline_input(self):
        # 官方压缩包和离线目录共用相同的验证及布局，只发布白名单内的两个文件。
        files = {"xray.exe": b"test xray", "LICENSE": b"test license"}
        pins = {name: hashlib.sha256(value).hexdigest() for name, value in files.items()}
        with tempfile.TemporaryDirectory() as temp, patch.object(installer, "PINS", pins):
            root = Path(temp)
            template, manifest, assets = root / "chrome.release", root / "package.release", root / "assets"
            template.write_text("[GENERAL]\nchrome.exe: root\n")
            archive = BytesIO()
            with ZipFile(archive, "w") as upstream:
                for name, value in files.items():
                    upstream.writestr(name, value)
                upstream.writestr("config.json", b"excluded")
            archive_digest = hashlib.sha256(archive.getvalue()).hexdigest()
            archive.seek(0)
            with (patch.object(installer, "ARCHIVE_SHA256", archive_digest),
                  patch.object(installer.urllib.request, "build_opener") as opener):
                download = opener.return_value.open
                download.return_value = archive
                installer.prepare(template, manifest, assets)
            download.assert_called_once_with(installer.RELEASE, timeout=90)
            cfg = configparser.ConfigParser(defaults={"VersionDir": "Chrome-bin/version"})
            cfg.read(manifest)
            for name, value in files.items():
                self.assertEqual(cfg["GENERAL"]["AegisLink\\" + name], "Chrome-bin/version\\AegisLink\\")
                self.assertEqual((assets / name).read_bytes(), value)
                (root / name).write_bytes(value)
            self.assertFalse((assets / "config.json").exists())
            installer.prepare(template, manifest, assets, root)
            original = manifest.read_bytes()
            for name, value in files.items():
                (root / name).write_bytes(b"corrupt")
                with self.assertRaisesRegex(ValueError, name):
                    installer.prepare(template, manifest, assets, root)
                self.assertEqual(manifest.read_bytes(), original)
                self.assertEqual((assets / name).read_bytes(), value)
                (root / name).write_bytes(value)


if __name__ == "__main__":
    unittest.main()
