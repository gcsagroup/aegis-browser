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

ACCESS = Path(__file__).resolve().parents[1] / "overlay/chrome/browser/aegis/access"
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
            archive.seek(0)
            with patch.object(installer.urllib.request, "build_opener") as opener:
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
