import fcntl
import importlib.util
import json
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch


def load(filename, name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


cloud = load('cloud-signing-poc.py', 'session_cloud')
archive = load('cloud-archive.py', 'session_archive')


class NativeSessionTests(unittest.TestCase):
    def invoke(self, name, output, action, *, version='1.0.2', build='16'):
        argv = ['command', '--version', version, '--build', build, '--team', 'ABCDEFGHIJ', '--profile', 'beta']
        if name == 'cloud':
            argv += ['--signing-mode', 'cloud', '--run-id', 'session-test']
            with patch.object(cloud, 'experiment', side_effect=action), patch.object(sys, 'argv', argv):
                cloud.main()
        else:
            argv += ['--output', str(output)]
            with patch.object(archive, 'engine', return_value=cloud), \
                    patch.object(archive, 'create', side_effect=action), patch.object(sys, 'argv', argv):
                archive.main()

    def test_both_cli_entries_reject_a_different_project_identity_before_locking(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            project = root / 'apps/ios/project.yml'
            project.parent.mkdir(parents=True)
            project.write_text('MARKETING_VERSION: "1.1.0"\nCURRENT_PROJECT_VERSION: 48\n')
            for entry in ['cloud', 'archive']:
                with self.subTest(entry=entry), patch.object(cloud, 'ROOT', root), \
                        patch.object(cloud, 'native_session') as native_session, \
                        self.assertRaisesRegex(ValueError, r'Packaging requires 1\.1\.0 \(48\)'):
                    self.invoke(entry, root / 'output', Mock(), version='1.1.0', build='49')
                native_session.assert_not_called()

    def test_both_cli_entries_stop_before_payload_when_the_host_lock_is_owned(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            cache = root / 'Library/Caches'
            cache.mkdir(parents=True)
            with (cache / 'aegis-cloud-signing-poc.lock').open('a') as held:
                fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
                for name in ['cloud', 'archive']:
                    action = Mock()
                    with patch.object(cloud, 'require_project_identity'), patch.object(Path, 'home', return_value=root), \
                            patch.object(cloud, 'run', return_value=b''), self.assertRaises(BlockingIOError):
                        self.invoke(name, root / 'output', action)
                    action.assert_not_called()

    def test_both_cli_entries_refuse_a_native_process_that_stays_active(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / 'Library/Caches').mkdir(parents=True)
            cases = [
                (b'10 501 quinn /usr/bin/xcodebuild\n', 'quinn /usr/bin/xcodebuild'),
                (b'11 501 quinn /usr/bin/codesign\n', 'quinn /usr/bin/codesign'),
            ]
            for name in ['cloud', 'archive']:
                for listing, detail in cases:
                    action = Mock()
                    with patch.object(cloud, 'require_project_identity'), patch.object(Path, 'home', return_value=root), \
                            patch.object(cloud.os, 'getuid', return_value=501), \
                            patch.object(cloud, 'NATIVE_IDLE_TIMEOUT', 0), \
                            patch.object(cloud, 'run', return_value=listing), \
                            self.assertRaisesRegex(ValueError, detail):
                        self.invoke(name, root / 'output', action)
                    action.assert_not_called()

    def test_another_accounts_native_process_does_not_block_the_session(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / 'Library/Caches').mkdir(parents=True)
            for name in ['cloud', 'archive']:
                action = Mock()
                with patch.object(cloud, 'require_project_identity'), patch.object(Path, 'home', return_value=root), \
                        patch.object(cloud.os, 'getuid', return_value=501), \
                        patch.object(cloud, 'NATIVE_IDLE_TIMEOUT', 0), \
                        patch.object(cloud, 'run', return_value=b'10 0 root /usr/bin/xcodebuild\n'):
                    self.invoke(name, root / 'output', action)
                action.assert_called_once()

    def test_same_account_native_process_is_waited_out_after_it_exits(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / 'Library/Caches').mkdir(parents=True)
            for name in ['cloud', 'archive']:
                listing = iter([b'10 501 quinn /usr/bin/xcodebuild\n', b''])
                sleeps = []
                action = Mock()
                with patch.object(cloud, 'require_project_identity'), patch.object(Path, 'home', return_value=root), \
                        patch.object(cloud.os, 'getuid', return_value=501), \
                        patch.object(cloud, 'NATIVE_IDLE_TIMEOUT', 100), \
                        patch.object(cloud, 'NATIVE_IDLE_POLL', 15), \
                        patch.object(cloud, 'run', side_effect=lambda *_args, **_kwargs: next(listing)), \
                        patch.object(cloud.time, 'sleep', side_effect=sleeps.append):
                    self.invoke(name, root / 'output', action)
                self.assertEqual(sleeps, [15])
                action.assert_called_once()

    def test_term_and_hup_unwind_keychain_state_and_restore_handlers_in_both_entries(self):
        # Signals target an isolated fixture process, with every native command replaced.
        script = r'''
import json, os, signal, sys
from pathlib import Path
from unittest.mock import patch
from test_native_signing_session import NativeSessionTests, cloud
root, entry, signum = Path(sys.argv[1]), sys.argv[2], int(sys.argv[3])
(root / 'Library/Caches').mkdir(parents=True)
state = dict(search=['/original/keychain'], default='/original/default', deleted=False)
previous = {sig: signal.getsignal(sig) for sig in (signal.SIGTERM, signal.SIGHUP)}
def native(*args, **kwargs):
    if args[0] == 'ps':
        return b''
    if args[1] == 'list-keychains':
        if '-s' in args:
            state['search'] = list(args[args.index('-s') + 1:])
        return b''
    if args[1] == 'default-keychain':
        if '-s' in args:
            state['default'] = args[-1]
        return ('"' + state['default'] + '"').encode()
    if args[1] == 'delete-keychain':
        state['deleted'] = True
    return b''
def payload(*args):
    evidence = {}
    with cloud.isolated_keychain(root, evidence):
        os.kill(os.getpid(), signum)
with patch.object(cloud, 'require_project_identity'), patch.object(Path, 'home', return_value=root), patch.object(cloud, 'run', side_effect=native), patch.object(cloud, 'keychains', side_effect=lambda: state['search']):
    try:
        NativeSessionTests().invoke(entry, root / 'output', payload)
    except SystemExit as error:
        state['exit'] = error.code
state['handlersRestored'] = all(signal.getsignal(sig) == handler for sig, handler in previous.items())
print(json.dumps(state))
'''
        for entry in ['cloud', 'archive']:
            for sig in [signal.SIGTERM, signal.SIGHUP]:
                with self.subTest(entry=entry, signal=sig), tempfile.TemporaryDirectory() as temporary:
                    result = subprocess.run([sys.executable, '-c', script, temporary, entry, str(int(sig))],
                                            cwd=Path(__file__).parent, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    state = json.loads(result.stdout)
                    self.assertEqual(state['search'], ['/original/keychain'])
                    self.assertEqual(state['default'], '/original/default')
                    self.assertTrue(state['deleted'])
                    self.assertTrue(state['handlersRestored'])
                    self.assertEqual(state['exit'], 128 + sig)


if __name__ == '__main__':
    unittest.main()
