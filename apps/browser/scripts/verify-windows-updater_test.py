"""Windows 原生更新的发布前检查不能接受私钥、不同算法或不一致的编译输出。"""
import base64
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    "verify_updater", Path(__file__).with_name("verify-windows-updater.py"))
verify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify)


class WindowsUpdaterTest(unittest.TestCase):
    def setUp(self):
        self.pins = {
            "crx": base64.b64encode(b"C" * 32).decode(),
            "cup": base64.b64encode(verify.MLDSA44_SPKI + b"K" * 1312).decode(),
        }

    def test_public_input_only(self):
        # 不得把其他配置、损坏的 DER 或空白信任锚带入发行包。
        self.assertEqual(verify.read_pins(json.dumps(self.pins).encode()), self.pins)
        for change in ({"private": "secret"}, {"crx": None}, {"cup": "!"},
                       {"cup": base64.b64encode(bytes(1334)).decode()},
                       {"crx": base64.b64encode(bytes(32)).decode()}):
            with self.assertRaises(ValueError):
                verify.read_pins(json.dumps(self.pins | change).encode())

    def test_registration_and_installer(self):
        # GN 生成后，即使某一个产物仍来自旧配置也必须终止发布准备。
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp)
            branding = verify.IDENTITY | {"CRX_PKHASH": self.pins["crx"]}
            files = {
                "gen/chrome/updater/updater_branding.h":
                    "".join(f'#define {k} "{v}"\n' for k, v in branding.items()),
                "obj/components/update_client/update_client.ninja":
                    f'AEGIS_CUP_SPKI=\\"{self.pins["cup"]}\\"',
                "gen/chrome/installer/mini_installer/aegis_native_chrome.release":
                    "UpdaterSetup.exe: %(VersionDir)s\\",
                "gen/chrome/aegis_product.ver": "AEGIS_PRODUCT_VERSION=12.0.0.548",
                "obj/chrome/installer/setup/setup.ninja":
                    'AEGIS_REGISTER_VERSION=\\"12.0.0.548\\"',
            }
            for name, data in files.items():
                (out / name).parent.mkdir(exist_ok=True, parents=True)
                (out / name).write_text(data)
            self.assertEqual(verify.check_output(out, self.pins), "12.0.0.548")
            for name, data in files.items():
                (out / name).write_text("stale")
                with self.assertRaises(ValueError):
                    verify.check_output(out, self.pins)
                (out / name).write_text(data)


if __name__ == "__main__":
    unittest.main()
