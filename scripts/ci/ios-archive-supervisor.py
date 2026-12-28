#!/usr/bin/env python3
"""Retain archive stage status and supervise unsigned archive stages in private sessions."""

from concurrent.futures import Future, wait
import ctypes
import errno
from functools import lru_cache
import os
from pathlib import Path
from queue import SimpleQueue
import select
import shutil
import signal
import stat
# Used for the fixed process census and its error types.
import subprocess  # nosec B404
import sys
import tempfile
from threading import Thread
import time


POLL_INTERVAL = 0.05
TERM_GRACE = 0.5
CENSUS_TIMEOUT = 4
CENSUS_START_ATTEMPTS = 3
# Escalation may need to find a separate-group helper, signal it, and then
# observe two empty snapshots. Keep the whole stop within the runner's grace.
STOP_CONFIRM_TIMEOUT = 6
# On normal exit allow a full census for the last helper and two for confirming its exit.
NORMAL_CONFIRM_TIMEOUT = 3 * (CENSUS_TIMEOUT + POLL_INTERVAL) + 1


def archive_environment():
    environment = {name: value for name, value in os.environ.items()
                   if not name.startswith("GIT_TRACE") and name != "GIT_CURL_VERBOSE"}
    # Override Trace2 destinations from system/global Git configuration as well.
    environment.update(GIT_TRACE2="0", GIT_TRACE2_EVENT="0", GIT_TRACE2_PERF="0")
    return environment


def darwin_process_states(session, timeout):
    # proc_bsdshortinfo from <sys/proc_info.h>. Only the process status is
    # needed. Keeping this census in-process avoids launching ps under load.
    class ProcessInfo(ctypes.Structure):
        _fields_ = [
            ("pid", ctypes.c_uint32),
            ("ppid", ctypes.c_uint32),
            ("pgid", ctypes.c_uint32),
            ("status", ctypes.c_uint32),
            ("comm", ctypes.c_char * 16),
            ("attributes", ctypes.c_uint32 * 8),
        ]

    deadline = time.monotonic() + timeout

    def check_deadline():
        if time.monotonic() >= deadline:
            raise subprocess.TimeoutExpired("Darwin process census", timeout)

    library = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
    list_pids = library.proc_listallpids
    list_pids.argtypes = (ctypes.c_void_p, ctypes.c_int)
    pid_info = library.proc_pidinfo
    pid_info.argtypes = (ctypes.c_int, ctypes.c_int, ctypes.c_uint64, ctypes.c_void_p, ctypes.c_int)
    get_session = library.getsid
    get_session.argtypes = (ctypes.c_int,)

    def contains(pid):
        ctypes.set_errno(0)
        actual = get_session(pid)
        error = ctypes.get_errno()
        if actual == -1 and error != errno.ESRCH:
            raise OSError(error or errno.EIO, "could not read Darwin process session")
        return actual == session

    check_deadline()
    capacity = list_pids(None, 0)
    if capacity <= 0:
        raise OSError(ctypes.get_errno() or errno.EIO, "could not size Darwin process census")
    while True:
        check_deadline()
        pids = (ctypes.c_int * capacity)()
        count = list_pids(pids, ctypes.sizeof(pids))
        if count <= 0:
            raise OSError(ctypes.get_errno() or errno.EIO, "could not read Darwin process census")
        if count < capacity:
            break
        # A full buffer can omit live workers when the process table grows.
        capacity *= 2

    states = []
    info = ProcessInfo()
    size = ctypes.sizeof(info)
    for pid in pids[:count]:
        check_deadline()
        if pid <= 0 or not contains(pid):
            continue
        # PROC_PIDT_SHORTBSDINFO with arg=1 includes unreaped zombies.
        ctypes.set_errno(0)
        if pid_info(pid, 13, 1, ctypes.byref(info), size) != size:
            error = ctypes.get_errno() or errno.EIO
            if error == errno.ESRCH and not contains(pid):
                continue
            raise OSError(error, "could not read Darwin process status")
        states.append((pid, "Z" if info.status == 5 else ""))  # SZOMB from <sys/proc.h>
    check_deadline()
    return states


class DarwinProcessCensus:
    def __init__(self):
        self.requests = SimpleQueue()
        self.pending = None
        # Start once during the startup census, before launching any stage.
        # A blocked, read-only kernel call must not hold up signal escalation.
        Thread(target=self.collect, daemon=True).start()

    def collect(self):
        while True:
            session, deadline, result = self.requests.get()
            try:
                result.set_result(darwin_process_states(session, deadline - time.monotonic()))
            except Exception as error:
                result.set_exception(error)

    def states(self, session, timeout):
        deadline = time.monotonic() + timeout

        def await_result(request):
            complete, _ = wait([request], timeout=max(0, deadline - time.monotonic()))
            if not complete or time.monotonic() >= deadline:
                raise subprocess.TimeoutExpired("Darwin process census", timeout)

        if self.pending is not None and not self.pending.done():
            # Wait for the one outstanding reader, but discard its old snapshot.
            await_result(self.pending)
        if time.monotonic() >= deadline:
            raise subprocess.TimeoutExpired("Darwin process census", timeout)
        self.pending = Future()
        self.requests.put((session, deadline, self.pending))
        await_result(self.pending)
        return self.pending.result()


@lru_cache(maxsize=1)
def darwin_census():
    return DarwinProcessCensus()


def process_states(timeout=CENSUS_TIMEOUT, *, session=None):
    if sys.platform == "darwin":
        if session is not None:
            return darwin_census().states(session, timeout)
        states = darwin_census().states(os.getsid(0), timeout)
        if not any(pid == os.getpid() for pid, _ in states):
            raise OSError(errno.EIO, "Darwin process census did not find the supervisor")
        return states
    rows = subprocess.check_output(  # nosec B603 - fixed ps invocation without command lines.
        ["/bin/ps", "-ax", "-o", "pid=", "-o", "stat="], text=True, timeout=timeout)
    return [(int(pid), state) for pid, state in map(str.split, rows.splitlines())]


def in_session(pid, session):
    try:
        return os.getsid(pid) == session
    except ProcessLookupError:
        return False


def session_workers(session, timeout):
    # Reparented zombies may be visible until their new parent reaps them.
    active = [pid for pid, state in process_states(timeout, session=session)
              if not state.startswith("Z")]
    # The bounded Darwin reader already filtered for session membership.
    if sys.platform == "darwin":
        return active
    return [pid for pid in active if in_session(pid, session)]


def darwin_worker_signaler():
    word = ctypes.c_uint32
    audit_token = word * 8
    library = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
    own_task = word.in_dll(library, "mach_task_self_")
    task_name = library.task_name_for_pid
    task_name.argtypes = (word, ctypes.c_int, ctypes.POINTER(word))
    task_info = library.task_info
    task_info.argtypes = (word, ctypes.c_int, ctypes.POINTER(word), ctypes.POINTER(word))
    deallocate = library.mach_port_deallocate
    deallocate.argtypes = (word, word)
    send_signal = library.proc_signal_with_audittoken
    send_signal.argtypes = (ctypes.POINTER(audit_token), ctypes.c_int)

    def signal_worker(pid, session, signum):
        port = word()
        result = task_name(own_task, pid, ctypes.byref(port))
        if result:
            raise OSError(errno.EIO, f"task_name_for_pid({pid}) returned Mach error {result}")
        token = audit_token()
        count = word(len(token))
        try:
            result = task_info(port, 15, token, ctypes.byref(count))  # TASK_AUDIT_TOKEN
            if result:
                raise OSError(errno.EIO, f"task_info({pid}) returned Mach error {result}")
        finally:
            result = deallocate(own_task, port)
            if result:
                raise OSError(errno.EIO, f"mach_port_deallocate({pid}) returned Mach error {result}")
        if count.value != len(token) or token[5] != pid:  # audit_token_to_pid()
            raise OSError(errno.EIO, f"invalid audit token for helper {pid}")
        if in_session(pid, session):
            ctypes.set_errno(0)
            if send_signal(ctypes.byref(token), signum):
                error = ctypes.get_errno() or errno.EIO
                raise OSError(error, f"could not signal helper {pid}: {os.strerror(error)}")

    return signal_worker


def linux_signal_worker(pid, session, signum):
    descriptor = os.pidfd_open(pid)
    try:
        if in_session(pid, session):
            signal.pidfd_send_signal(descriptor, signum)
    finally:
        os.close(descriptor)


def worker_signaler():
    try:
        if sys.platform == "darwin":
            return darwin_worker_signaler()
        if sys.platform == "linux" and hasattr(os, "pidfd_open") and hasattr(signal, "pidfd_send_signal"):
            return linux_signal_worker
    except (AttributeError, ValueError) as error:
        raise OSError(errno.ENOSYS, "lifetime-bound helper signalling is unavailable") from error
    raise OSError(errno.ENOSYS, "lifetime-bound helper signalling is unavailable")


def signal_separate_workers(workers, session, signum, signal_worker):
    problem = None
    for pid in workers:
        try:
            # Check membership before acquiring a handle and again after.
            if pid != session and os.getpgid(pid) != session and in_session(pid, session):
                signal_worker(pid, session, signum)
        except ProcessLookupError:
            pass
        except OSError as error:
            problem = error
    return problem


def signal_primary_group(pid, signum):
    try:
        os.killpg(pid, signum)
    except ProcessLookupError:
        pass
    except PermissionError as error:
        # Darwin can deny signalling a reserved group containing only a zombie.
        return error
    return None


def stop_and_reap(pid, signal_worker, cancelled_at=lambda: None):
    # Keep the leader unreaped to reserve both the primary PGID and session ID.
    primary_problem = signal_primary_group(pid, signal.SIGTERM)
    escalate_at = time.monotonic() + TERM_GRACE
    confirm_by = escalate_at + NORMAL_CONFIRM_TIMEOUT
    sent_helper_term = False
    empty = False
    problem = None
    while True:
        now = time.monotonic()
        requested = cancelled_at()
        if requested is not None:
            confirm_by = min(confirm_by, max(escalate_at, requested + TERM_GRACE) + STOP_CONFIRM_TIMEOUT)
        force = now >= escalate_at
        if force:
            primary_problem = signal_primary_group(pid, signal.SIGKILL) or primary_problem
        if now >= confirm_by:
            os.waitpid(pid, os.WNOHANG)
            failure = problem or primary_problem
            detail = f": {failure}" if failure else ""
            raise OSError(errno.EBUSY, f"could not confirm unsigned archive session {pid} stopped{detail}")

        boundary = confirm_by if force else escalate_at
        try:
            # A slow ps must leave time for the primary group's escalation.
            workers = session_workers(pid, min(CENSUS_TIMEOUT, boundary - now))
        except (OSError, subprocess.SubprocessError) as error:
            problem = error
            empty = False
        else:
            if not workers and empty:
                reaped, status = os.waitpid(pid, os.WNOHANG)
                if reaped:
                    return status
            # Rescan after an empty snapshot in case an exiting worker forked
            # while ps was collecting the process table.
            empty = not workers
            if force or (workers and not sent_helper_term and time.monotonic() < escalate_at):
                error = signal_separate_workers(workers, pid, signal.SIGKILL if force else signal.SIGTERM, signal_worker)
                problem = error or problem
                sent_helper_term = True
        time.sleep(min(POLL_INTERVAL, max(0, boundary - time.monotonic())))


def write_all(descriptor, data):
    pending = memoryview(data)
    while pending:
        size = os.write(descriptor, pending)
        if size == 0:
            raise OSError(errno.EIO, "empty write")
        pending = pending[size:]


def write_console(data, stream=sys.stdout):
    # A stopped Actions reader must neither backpressure the child nor prevent
    # session cleanup. Drop console bytes that cannot be written immediately.
    if stream is None:
        return
    try:
        descriptor = stream.fileno()
        blocking = os.get_blocking(descriptor)
        if blocking:
            os.set_blocking(descriptor, False)
        try:
            os.write(descriptor, data)
        finally:
            if blocking:
                os.set_blocking(descriptor, True)
    except (OSError, ValueError):
        pass


def report(message):
    write_console(f"{message}\n".encode(errors="backslashreplace"), sys.stderr)


def cancellation_notice(status):
    return f"unsigned archive wrapper cancelled with status {status}"


class ArchiveOutput:
    def __init__(self, path):
        self.log = None
        self.failed = False
        try:
            self.log = open(path, "wb", buffering=0)
        except OSError as error:
            self.log_error(error)

    def log_error(self, error):
        self.failed = True
        report(f"failed to retain xcodebuild.log (errno {error.errno})")

    def notice(self, message):
        data = f"{message}\n".encode("ascii")
        if self.log is not None:
            try:
                write_all(self.log.fileno(), data)
            except OSError as error:
                self.log_error(error)
                self.close()
        write_console(data)

    def close(self):
        if self.log is not None:
            try:
                self.log.close()
            except OSError as error:
                self.log_error(error)
            finally:
                self.log = None


def wait_until_exit(pid, cancelled):
    # macOS Python 3.9 lacks waitid. Both observers leave the child unreaped.
    queue = None
    changes = []
    try:
        if not hasattr(os, "waitid"):
            queue = select.kqueue()
            changes = [select.kevent(pid, filter=select.KQ_FILTER_PROC, flags=select.KQ_EV_ADD,
                                     fflags=select.KQ_NOTE_EXIT)]
        while not cancelled():
            if queue is None:
                if os.waitid(os.P_PID, pid, os.WEXITED | os.WNOWAIT | os.WNOHANG) is not None:
                    return
            else:
                try:
                    events = queue.control(changes, 1, 0)
                except ProcessLookupError:
                    return
                changes = []
                if events:
                    event = events[0]
                    if event.flags & select.KQ_EV_ERROR and event.data != errno.ESRCH:
                        raise OSError(event.data, os.strerror(event.data))
                    return
            time.sleep(POLL_INTERVAL)
    finally:
        if queue is not None:
            queue.close()


def run_stage(command, environment, cancelled, signal_worker):
    if cancelled():
        return None
    executable = command[0]
    if not os.path.isabs(executable):
        raise OSError(errno.EINVAL, "archive stage executable must be absolute")
    # Verify process enumeration is available before starting anything that
    # might leave a helper in a second process group.
    for attempt in range(CENSUS_START_ATTEMPTS):
        try:
            process_states()
            break
        except subprocess.TimeoutExpired:
            if cancelled():
                return None
            if attempt == CENSUS_START_ATTEMPTS - 1:
                raise
    if cancelled():
        return None
    # Transport configuration can change between fetches. Discard child output
    # at spawn so no stage bytes can reach the console or retained status log.
    # Keep the direct parent, atomic session creation and runner tracking env.
    # The admitted CI entrypoints supply the executable and stage-specific argv.
    # nosemgrep: dangerous-spawn-process-audit, dangerous-spawn-process-tainted-env-args
    pid = os.posix_spawn(executable, command, environment, setsid=True, setsigmask=(),
                         setsigdef=(signal.SIGINT, signal.SIGTERM, signal.SIGPIPE),
                         file_actions=[
                             (os.POSIX_SPAWN_OPEN, 1, os.devnull, os.O_WRONLY, 0),
                             (os.POSIX_SPAWN_DUP2, 1, 2),
                         ])
    try:
        wait_until_exit(pid, cancelled)
    finally:
        status = stop_and_reap(pid, signal_worker, cancelled)
    code = os.waitstatus_to_exitcode(status)
    if code < 0:
        return 128 - code
    return code


def directory_identity(path, *, private):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or path.resolve(strict=True) != path:
        raise OSError(errno.EINVAL, "scratch directory is not canonical")
    if private:
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise OSError(errno.EPERM, "scratch directory is not private")
    elif info.st_uid not in (os.getuid(), 0) or (info.st_mode & 0o022 and not info.st_mode & stat.S_ISVTX):
        raise OSError(errno.EPERM, "scratch parent is unsafe")
    return info.st_dev, info.st_ino


class JobScratch:
    def __init__(self, root):
        # Storage admission has already checked the job hierarchy and ACLs.
        # Keep sensitive diagnostics outside the retained job root, on its volume.
        root_device, _ = directory_identity(root, private=True)
        self.parent_identity = directory_identity(root.parent, private=False)
        if root_device != self.parent_identity[0] or not shutil.rmtree.avoids_symlink_attacks:
            raise OSError(errno.EPERM, "scratch lacks a same-volume parent or safe removal")
        self.path = Path(tempfile.mkdtemp(prefix=".aegis-ios-scratch-", dir=root.parent))
        self.identity = directory_identity(self.path, private=True)

    def environment(self, environment, *, for_archive=False):
        temporary = self.path / "tmp"
        temporary.mkdir(mode=0o700)
        device, inode = self.identity
        result = dict(environment, TMPDIR=str(temporary), GOTMPDIR=str(temporary), IOS_CI_SCRATCH=str(self.path),
                      IOS_CI_SCRATCH_ID=f"{device}:{inode}")
        if for_archive:
            derived = self.path / "DerivedData"
            derived.mkdir(mode=0o700)
            derived_device, derived_inode = directory_identity(derived, private=True)
            result["IOS_CI_DERIVED_ID"] = f"{derived_device}:{derived_inode}"
        return result

    def clean(self):
        try:
            if (directory_identity(self.path.parent, private=False) != self.parent_identity
                    or directory_identity(self.path, private=True) != self.identity):
                raise OSError(errno.EPERM, "scratch directory identity changed")
            shutil.rmtree(self.path)
        except OSError as error:
            report(f"failed to remove private iOS job scratch (errno {error.errno})")
            return False
        return True


def preparation_phase(environment):
    # 只检查本次作业专用目录中的固定产物。工具输出、路径、下载地址和环境变量不进入日志。
    root = Path(environment["IOS_CI_ROOT"])
    scratch = Path(environment["IOS_CI_SCRATCH"])
    bt = scratch / "mobile-torrent"
    deps = bt / "deps"
    build = bt / "build/iphoneos"
    for marker, phase in (
        (root / "AegisTorrent", "BT 产物复制与检查"),
        (build / "build.ninja", "BT Ninja 编译"),
        (build / "Makefile", "BT Make 编译"),
        (build, "BT CMake 配置"),
        (bt / "cmake/cli/bin/cmake", "BT 归档工具启动"),
        (bt / "cmake", "BT 归档工具下载、校验与解包"),
        (deps / "boost_1_89_0/boost", "BT 工具链检查与配置"),
        (deps / "dist/boost_1_89_0.tar.bz2", "Boost 解包"),
        (deps / "source", "Boost 下载与校验"),
        (deps / "dist/libtorrent-rasterbar-2.1.1.tar.gz", "libtorrent 解包"),
        (bt, "libtorrent 下载与校验"),
        (root / "EmbeddedCore/build-manifest.json", "EmbeddedCore 校验与 BT 启动"),
        (scratch / "ios-stage-timeout", "Go 绑定工具超时"),
        (scratch / "ios-stage-record", "EmbeddedCore 构建回执"),
        (scratch / "ios-stage-slices", "EmbeddedCore 切片校验"),
        (scratch / "ios-stage-bind", "gomobile bind"),
        (scratch / "ios-stage-tools", "Go 绑定工具安装与验证"),
        (scratch / "ios-stage-notices", "Go 模块声明校验"),
        (scratch / "ios-stage-modules", "Go 模块准备"),
    ):
        if os.path.lexists(marker):
            for reason in ("http-403", "http-404", "http-429", "http", "tls", "dns", "timeout", "validation", "io"):
                if os.path.lexists(bt / ("failure-" + reason)):
                    return f"{phase} ({reason})"
            return phase
    return "EmbeddedCore 初始化与工具链检查"


def prepare_embedded_core(shell, worker, environment, cancelled, signal_worker):
    source = Path(environment["IOS_CI_SOURCE"])
    report("EmbeddedCore preparation starting (tool diagnostics withheld)")
    code = run_stage([sys.executable, "-I", "-B", str(source / "scripts/ci/ios-archive-go.py"),
                      str(source / "apps/ios/EmbeddedCore/embedded-core-lock.json"), environment["IOS_CI_SCRATCH"]],
                     environment, cancelled, signal_worker)
    if code is not None:
        report(f"locked Go setup exited with status {code}")
    if code == 0 and not cancelled():
        code = run_stage([shell, worker], environment, cancelled, signal_worker)
        if code and not cancelled():
            report(f"iOS 归档准备失败阶段为 {preparation_phase(environment)}")
    if code is not None:
        report(f"EmbeddedCore preparation exited with status {code}")
    return code


def archive(log, shell, wrapper, environment, cancelled, signal_worker, cancel_status):
    output = ArchiveOutput(log)
    try:
        output.notice("unsigned archive diagnostics withheld because transport settings can change during archive")
        code = run_stage([shell, wrapper, "--verify-embedded-core"], environment, cancelled, signal_worker)
        if code is not None:
            output.notice(f"pre-compile EmbeddedCore verification exited with status {code}")
        if code == 0 and not cancelled():
            if Path.cwd() != Path(environment["IOS_CI_SOURCE"]):
                output.notice("unsigned archive source became unavailable before compilation")
                return 1, False
            code = run_stage([shell, wrapper, "--compile-archive"], environment, cancelled, signal_worker)
            if code is not None:
                output.notice(f"unsigned archive compiler exited with status {code}")
        if cancelled():
            status = cancel_status()
            output.notice(cancellation_notice(status))
            return status, True
    finally:
        output.close()
    if cancelled() or code or output.failed:
        return code or os.EX_IOERR, False
    derived = Path(environment["IOS_CI_SCRATCH"]) / "DerivedData"
    device, inode = directory_identity(derived, private=True)
    if f"{device}:{inode}" != environment["IOS_CI_DERIVED_ID"]:
        raise OSError(errno.EPERM, "archive DerivedData identity changed")
    report("unsigned archive verification starting")
    code = run_stage([shell, wrapper, "--verify-archive"], environment, cancelled, signal_worker)
    if code is not None:
        report(f"unsigned archive verification exited with status {code}")
    return code, False


def main(*arguments):
    received = 0
    received_at = None

    def cancel(signum, _frame):
        nonlocal received, received_at
        if not received:
            received, received_at = signum, time.monotonic()

    signal.signal(signal.SIGINT, cancel)
    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGCHLD, signal.SIG_DFL)

    def cancelled():
        return received_at

    signal_worker = worker_signaler()
    environment = archive_environment()
    scratch = JobScratch(Path(environment["IOS_CI_ROOT"]))
    preparing = arguments[0] == "--prepare-embedded-core"
    session_stopped = True
    cancellation_reported = False
    try:
        environment = scratch.environment(environment, for_archive=not preparing)
        if preparing:
            code = prepare_embedded_core(*arguments[1:], environment, cancelled, signal_worker)
        else:
            code, cancellation_reported = archive(*arguments, environment, cancelled, signal_worker, lambda: 128 + received)
    except OSError as error:
        # Do not remove an active session's scratch if its stop could not be confirmed.
        session_stopped = error.errno != errno.EBUSY
        raise
    finally:
        cleaned = session_stopped and scratch.clean()
    if received:
        status = 128 + received
        if not cancellation_reported:
            report(f"EmbeddedCore preparation cancelled with status {status}" if preparing else cancellation_notice(status))
        return status
    return code or (0 if cleaned else os.EX_IOERR)


def cli(*arguments):
    try:
        return main(*arguments)
    except subprocess.TimeoutExpired:
        report("unsigned archive supervisor: process census timed out")
    except subprocess.SubprocessError:
        report("unsigned archive supervisor: process census failed")
    except OSError as error:
        if error.errno == errno.EBUSY:
            report("unsigned archive supervisor: could not confirm archive session stopped")
        else:
            report(f"unsigned archive supervisor: OS error {error.errno}")
    return 1


if __name__ == "__main__":
    sys.exit(cli(*sys.argv[1:]))
