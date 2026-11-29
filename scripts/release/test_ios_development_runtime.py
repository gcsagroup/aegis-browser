from contextlib import contextmanager
import errno
import importlib.util
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import ios_development_runtime as runtime


class DevelopmentRuntimeTests(unittest.TestCase):
    def test_deferred_signal_runs_only_after_cleanup(self):
        events = []
        previous = signal.signal(signal.SIGINT, lambda *_: events.append('cancelled'))
        try:
            with runtime.defer_signals():
                signal.raise_signal(signal.SIGINT)
                self.assertEqual(events, [])
                events.append('keychain restored and locked')
        finally:
            signal.signal(signal.SIGINT, previous)
        self.assertEqual(events, ['keychain restored and locked', 'cancelled'])

    def test_bounded_cleanup_finishes_before_relaying_cancellation(self):
        events = []
        previous = signal.signal(signal.SIGINT, lambda *_: events.append('cancelled'))

        def wait(_pid, should_stop):
            signal.raise_signal(signal.SIGINT)
            self.assertFalse(should_stop())
            events.append('go cache cleaned')

        supervisor = SimpleNamespace(worker_signaler=Mock(), process_states=Mock(), wait_until_exit=wait,
                                     stop_and_reap=Mock(return_value=0))
        native = SimpleNamespace(ROOT=Path.cwd(), run=Mock())
        try:
            with tempfile.TemporaryDirectory() as directory, patch.object(
                    runtime.subprocess, 'Popen', return_value=SimpleNamespace(pid=100)):
                with runtime.defer_signals():
                    runtime.supervised_runner(native, supervisor, {'safe_to_clean': True})(
                        'cleanup', log=Path(directory) / 'cleanup.log', cancel_on_signal=False)
                    events.append('scratch removed')
        finally:
            signal.signal(signal.SIGINT, previous)
        self.assertEqual(events, ['go cache cleaned', 'scratch removed', 'cancelled'])

    def test_cleanup_starts_when_cancellation_arrives_before_spawn(self):
        previous = signal.signal(signal.SIGINT, lambda *_: None)
        original_defer = runtime.defer_signals

        @contextmanager
        def cancel_on_entry():
            with original_defer() as request:
                signal.raise_signal(signal.SIGINT)
                self.assertTrue(request)
                yield request

        supervisor = SimpleNamespace(worker_signaler=Mock(), process_states=Mock(),
                                     wait_until_exit=Mock(), stop_and_reap=Mock(return_value=0))
        native = SimpleNamespace(ROOT=Path.cwd(), run=Mock())
        try:
            with tempfile.TemporaryDirectory() as directory, patch.object(
                    runtime, 'defer_signals', cancel_on_entry), patch.object(
                    runtime.subprocess, 'Popen', return_value=SimpleNamespace(pid=100)) as spawn:
                runtime.supervised_runner(native, supervisor, {'safe_to_clean': True})(
                    'cleanup', log=Path(directory) / 'cleanup.log', cancel_on_signal=False)
                spawn.assert_called_once()
                supervisor.stop_and_reap.assert_called_once()
        finally:
            signal.signal(signal.SIGINT, previous)

    def test_unconfirmed_session_marks_scratch_for_retention(self):
        supervisor = SimpleNamespace(
            worker_signaler=Mock(), process_states=Mock(), wait_until_exit=Mock(),
            stop_and_reap=Mock(side_effect=OSError(errno.EBUSY, 'unknown worker state')))
        native = SimpleNamespace(ROOT=Path.cwd(), run=Mock())
        status = {'safe_to_clean': True}
        with tempfile.TemporaryDirectory() as directory, patch.object(
                runtime.subprocess, 'Popen', return_value=SimpleNamespace(pid=100)):
            with self.assertRaises(OSError):
                runtime.supervised_runner(native, supervisor, status)('worker', log=Path(directory) / 'worker.log')
        self.assertFalse(status['safe_to_clean'])

    @unittest.skipUnless(sys.platform == 'darwin' or hasattr(os, 'pidfd_open'), 'requires native CI session inspection')
    def test_worker_leader_exit_stops_the_remaining_helper_before_return(self):
        path = Path(__file__).resolve().parents[1] / 'ci/ios-archive-supervisor.py'
        spec = importlib.util.spec_from_file_location('runtime_supervisor_fixture', path)
        supervisor = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(supervisor)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            pidfile = root / 'helper.pid'
            fixture = """
import os, pathlib, signal, sys, time
pidfile = pathlib.Path(sys.argv[1])
pid = os.fork()
if pid == 0:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    pidfile.write_text(str(os.getpid()))
    time.sleep(30)
else:
    while not pidfile.is_file():
        time.sleep(0.01)
"""
            native = SimpleNamespace(ROOT=root, run=Mock())
            status = {'safe_to_clean': True}
            runtime.supervised_runner(native, supervisor, status)(
                sys.executable, '-c', fixture, str(pidfile), log=root / 'process.log', timeout=10)
            pid = pidfile.read_text()
            remaining = subprocess.run(['/bin/ps', '-p', pid, '-o', 'stat='], capture_output=True,
                                       text=True, timeout=5).stdout.strip()
            self.assertTrue(not remaining or remaining.startswith('Z'))
            self.assertTrue(status['safe_to_clean'])
