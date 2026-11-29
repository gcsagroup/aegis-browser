"""Development verification keeps cancellation and child sessions off the public log."""
from contextlib import contextmanager
import os
from pathlib import Path
import signal
import subprocess  # nosec B404 - private, argument-list commands from the admitted workflow.
import time


@contextmanager
def defer_signals():
    request = []
    signals = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
    previous = {sig: signal.getsignal(sig) for sig in signals}

    def remember(signum, _frame):
        if not request:
            request.append((signum, time.monotonic()))

    try:
        for sig in signals:
            signal.signal(sig, remember)
        yield request
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
        if request:
            signal.raise_signal(request[0][0])


def supervised_runner(native, supervisor, status):
    old_run = native.run
    signal_worker = supervisor.worker_signaler()

    def run(*args, env=None, log=None, timeout=120, cancel_on_signal=True):
        if log is None:
            return old_run(*args, env=env, timeout=timeout)
        deadline = time.monotonic() + timeout
        supervisor.process_states()
        with open(log, 'xb', opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
            with defer_signals() as request:
                if cancel_on_signal and request:
                    return
                # Hold the child identity without reaping its leader until its
                # entire session is confirmed stopped by the CI supervisor.
                # nosemgrep: dangerous-subprocess-use-audit, dangerous-subprocess-use-tainted-env-args
                child = subprocess.Popen(args, cwd=native.ROOT, env=env, stdout=output,  # nosec B603
                                         stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    supervisor.wait_until_exit(child.pid, lambda: (cancel_on_signal and request)
                                               or time.monotonic() >= deadline)
                    timed_out = time.monotonic() >= deadline
                finally:
                    try:
                        raw_status = supervisor.stop_and_reap(
                            child.pid, signal_worker, lambda: request[0][1] if cancel_on_signal and request else None)
                        child.returncode = os.waitstatus_to_exitcode(raw_status)
                    except BaseException:
                        status['safe_to_clean'] = False
                        raise
        if timed_out:
            raise TimeoutError(f'{Path(args[0]).name} exceeded its verification time limit')
        if child.returncode:
            raise ValueError(f'{Path(args[0]).name} failed (exit {child.returncode}); see retained diagnostics')
        return b''

    return run
