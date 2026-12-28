import json
import os
from pathlib import Path
import plistlib
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

ACCEPT = runpy.run_path(str(Path(__file__).with_name("macos-stable-acceptance.py")))
RUNNER = runpy.run_path(str(Path(__file__).with_name("macos-stable-runner.py")))


class StableAcceptanceTests(unittest.TestCase):
    def test_smoke_verifies_pinned_dmg_before_mount_and_pinned_app_before_launch(self):
        version, serial = ACCEPT["product_identity"]()
        sparkle = ACCEPT["sparkle"]
        bundle = sparkle.bundle_version(version, serial)
        chromium = (ACCEPT["BROWSER"] / "CHROMIUM_VERSION").read_text().strip()
        requirement = runpy.run_path(str(Path(__file__).with_name("macos-developer-id.py")))["DEVELOPER_ID_REQUIREMENT"]
        checks = []

        def system(tool, *args, **kwargs):
            if tool == "codesign":
                self.assertIn("--verify", args)
                self.assertIn("--strict", args)
                self.assertEqual(args[args.index("--test-requirement") + 1], requirement)
                checks.append(args[-1].suffix)
            if tool == "hdiutil" and args[0] == "attach":
                self.assertEqual(checks, [".dmg"])
                contents = args[args.index("-mountpoint") + 1] / ACCEPT["APP"] / "Contents"
                contents.mkdir(parents=True)
                (contents / "Info.plist").write_bytes(plistlib.dumps(
                    {"AegisProductVersion": version, "CFBundleExecutable": "Aegis Browser",
                     "CFBundleVersion": bundle, "CFBundleShortVersionString": sparkle.short_version(version),
                     sparkle.CHROMIUM_KEY: chromium,
                     **({sparkle.SERIAL_KEY: serial} if serial is not None else {})}))

        def launch(*args):
            self.assertEqual(checks, [".dmg", ".app"])
            return "Aegis"

        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, GITHUB_SHA="a" * 40), \
                patch.dict(ACCEPT["smoke"].__globals__, system=system, app_code=lambda _: {}, launch_with_profile=launch):
            root = Path(folder)
            dmg = root / f"GCSA-aegis-{version}-mac-arm64.dmg"
            dmg.write_bytes(b"unit-test-dmg")
            ACCEPT["smoke"](dmg, root / "smoke.json")
            self.assertEqual(json.loads((root / "smoke.json").read_text())["bundleVersion"], bundle)
            self.assertEqual(checks, [".dmg", ".app"])

    def test_receipts_must_bind_exact_source_native_code_and_final_dmg(self):
        source = "a" * 40
        version = "7.6.0.349"
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            dmg = root / f"GCSA-aegis-{version}-mac-arm64.dmg"
            dmg.write_bytes(b"unit-test-dmg")
            common = dict(source=source, version=version, chromiumVersion="158.0.8127.89",
                          code={"framework": "b" * 64, "launcher": "c" * 64})
            native = dict(common, schema="aegis-macos-native-v1", tests={
                name: {"passed": 7, "summarySha256": "d" * 64, "binarySha256": "e" * 64}
                for name in ACCEPT["SUITES"]})
            smoke = dict(common, schema="aegis-macos-smoke-v1", browserReported="Aegis 158.0.8127.89",
                         rendered=True, dmgSha256=ACCEPT["digest"](dmg))
            def write(first, final):
                (root / "native.json").write_text(json.dumps(first))
                (root / "smoke.json").write_text(json.dumps(final))
            write(native, smoke)
            result = ACCEPT["accepted_metadata"](root, version, source)
            self.assertEqual(result["schema"], "aegis-macos-stable-acceptance-v1")
            self.assertEqual(result["nativeSha256"], ACCEPT["digest"](root / "native.json"))
            for key, changed in (("version", "7.6.0.350"), ("source", "f" * 40), ("rendered", False),
                                 ("code", {"framework": "f" * 64, "launcher": "c" * 64})):
                with self.subTest(key=key):
                    write(native, dict(smoke, **{key: changed}))
                    with self.assertRaises(ValueError):
                        ACCEPT["accepted_metadata"](root, version, source)
            write(dict(native, tests={}), smoke)
            with self.assertRaises(ValueError):
                ACCEPT["accepted_metadata"](root, version, source)
            write(native, smoke)
            dmg.write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "安装包"):
                ACCEPT["accepted_metadata"](root, version, source)

    def test_runner_readiness_exposes_only_booleans(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            config = root / "config.json"
            env = {"AEGIS_CI_CONFIG": str(config)}
            self.assertFalse(any(RUNNER["acceptance_readiness"](root, env).values()))
            config.write_text("invalid")
            self.assertEqual(RUNNER["acceptance_readiness"](root, env), {
                "configExists": True, "sourceRootMatches": False, "acceptanceCommandExecutable": False})
            config.write_text(json.dumps({"sourceRoot": str(root / "src"),
                                         "acceptanceCommand": [sys.executable, "private-option"]}))
            self.assertEqual(set(RUNNER["acceptance_readiness"](root, env).values()), {True})
            config.write_text(json.dumps({"sourceRoot": str(root), "acceptanceCommand": ["relative"]}))
            self.assertFalse(RUNNER["acceptance_readiness"](root, env)["acceptanceCommandExecutable"])


if __name__ == "__main__":
    unittest.main()
