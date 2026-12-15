import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / 'apps/ios/scripts/private_test_node.py'
URI = b'vless://550e8400-e29b-41d4-a716-446655440000@198.51.100.10:443?security=reality'


class PrivateNodePackagingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / 'operator input'
        self.source.write_bytes(URI + b'\n')
        self.output = Path(temp.name) / 'Aegis.app/AegisPrivateTestNode.vless'
        self.output.parent.mkdir()

    def stage(self, channel, source=None):
        env = dict(os.environ, AEGIS_ACCESS_RELEASE_CHANNEL=channel,
                   SCRIPT_INPUT_FILE_1=str(source or self.source), SCRIPT_OUTPUT_FILE_0=str(self.output))
        result = subprocess.run([sys.executable, '-B', str(SCRIPT)], env=env, capture_output=True)
        self.assertNotIn(URI, result.stdout + result.stderr)
        return result.returncode

    def test_channel_transitions_in_reused_product(self):
        for channel in ('dev', 'alpha'):
            self.assertEqual(self.stage(channel), 0)
            self.assertEqual(self.output.read_bytes(), URI)
        self.assertNotEqual(self.stage('beta'), 0)
        self.assertFalse(self.output.exists())
        self.assertEqual(self.stage('beta', '/dev/null'), 0)
        for channel in ('release', 'stable', '', 'unknown'):
            self.output.write_bytes(URI)
            self.assertEqual(self.stage(channel, self.source.with_name('missing')), 0)
            self.assertFalse(self.output.exists())
        self.assertEqual(self.stage('alpha'), 0)
        self.assertEqual(self.stage('alpha', '/dev/null'), 0)
        self.assertFalse(self.output.exists())

    def test_bad_or_missing_private_input_rejects_build_and_clears_output(self):
        for data in (None, URI + b'\n' + URI, b'invalid', b'vless://', b'x' * 8193):
            self.output.write_bytes(URI)
            if data is None:
                self.source.unlink()
            else:
                self.source.write_bytes(data)
            self.assertNotEqual(self.stage('alpha'), 0)
            self.assertFalse(self.output.exists())

    def test_private_signing_wrapper_keeps_uri_out_of_xcode_and_cleans_up(self):
        root = self.source.parent
        xcodebuild = root / 'xcodebuild'
        xcodebuild.write_text("""#!/usr/bin/env python3
import os, plistlib, sys
from pathlib import Path
args = sys.argv[1:]
assert 'AEGIS_ACCESS_TEST_NODE_URI' not in os.environ
assert all('vless://' not in arg for arg in args)
bt = Path(next(arg.split('=', 1)[1] for arg in args if arg.startswith('AEGIS_TORRENT_PRODUCTS=')))
assert (bt / 'iphoneos/libAegisTorrent.a').is_file()
assert (bt / 'aegis_torrent.h').is_file()
assert (bt / 'AegisTorrentNotices.txt').is_file()
channel = next(arg.split('=', 1)[1] for arg in args if arg.startswith('AEGIS_ACCESS_RELEASE_CHANNEL='))
path = Path(next(arg.split('=', 1)[1] for arg in args if arg.startswith('AEGIS_PRIVATE_TEST_NODE_FILE=')))
assert path.read_bytes() == Path(os.environ['EXPECTED_INPUT']).read_bytes()
assert path.stat().st_mode & 0o077 == 0
derived = Path(args[args.index('-derivedDataPath') + 1])
derived.mkdir()
(derived / 'cached-node').write_bytes(path.read_bytes())
app = Path(args[args.index('-archivePath') + 1]) / 'Products/Applications/Aegis.app'
app.mkdir(parents=True)
(app / 'AegisPrivateTestNode.vless').write_bytes(path.read_bytes().strip())
for name in ('app', 'SafariWebExtension.appex', 'ShareExtension.appex'):
    bundle = app if name == 'app' else app / 'PlugIns' / name
    bundle.mkdir(parents=True, exist_ok=True)
    info = {'AegisAccessReleaseChannel': os.environ['STAMP'], 'AegisReleaseProfile': channel}
    if os.environ.get('BAD_TARGET') == name:
        if os.environ['BAD_PROFILE']:
            info['AegisReleaseProfile'] = os.environ['BAD_PROFILE']
        else:
            del info['AegisReleaseProfile']
    (bundle / 'Info.plist').write_bytes(plistlib.dumps(info))
Path(os.environ['MARKER']).write_text(str(path))
sys.exit(int(os.environ['SIMULATED_EXIT']))
""")
        xcodebuild.chmod(0o700)
        marker = root / 'called'
        wrapper = root / 'scripts/release/ios-private-test-node-archive.sh'
        wrapper.parent.mkdir(parents=True)
        wrapper.write_bytes((SCRIPT.parents[3] / 'scripts/release/ios-private-test-node-archive.sh').read_bytes())
        torrent = root / 'apps/browser/mobile-torrent/build.py'
        torrent.parent.mkdir(parents=True)
        torrent.write_bytes((SCRIPT.parents[3] / 'scripts/ci/tests/ios-torrent-fixture.py').read_bytes())
        cases = [
                ('release', 'release', 0, 2), ('beta', 'beta', 0, 2), ('dev', 'dev', 0, 0),
                ('alpha', 'release', 0, 1), ('alpha', 'alpha', 7, 7), ('alpha', 'alpha', 0, 0)]
        cases = [(*case, '', '') for case in cases]
        cases.extend(('alpha', 'alpha', 0, 1, target, value)
                     for target in ('app', 'SafariWebExtension.appex', 'ShareExtension.appex')
                     for value in ('', 'beta'))
        for channel, stamp, upstream_exit, expected, target, value in cases:
            marker.unlink(missing_ok=True)
            env = dict(os.environ, PATH=str(root) + os.pathsep + os.environ['PATH'], RUNNER_TEMP=str(root),
                       EXPECTED_INPUT=str(self.source), MARKER=str(marker), STAMP=stamp, BAD_TARGET=target, BAD_PROFILE=value, SIMULATED_EXIT=str(upstream_exit),
                       AEGIS_ACCESS_TEST_NODE_URI=URI.decode())
            result = subprocess.run(['bash', str(wrapper), channel], env=env, capture_output=True)
            self.assertEqual(result.returncode, expected, result.stderr)
            self.assertNotIn(URI, result.stdout + result.stderr)
            if channel in ('release', 'beta'):
                self.assertFalse(marker.exists())
            else:
                input_path = Path(marker.read_text())
                self.assertFalse(input_path.exists())
                self.assertFalse((input_path.parent / 'DerivedData').exists())
