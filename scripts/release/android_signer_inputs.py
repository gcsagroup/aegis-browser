"""Inputs shared between the Linux Android builder and the private CI signer."""
import os
from pathlib import Path
import platform
import re
import shutil
import stat
import subprocess
import sys

SIGNER_USER = 'quinn'
SIGNER_HOME = Path('/home') / SIGNER_USER


def require(condition, message):
    if not condition:
        raise ValueError(message)


def spool_directory(run_id):
    root = Path(os.environ['AEGIS_ANDROID_HANDOFF_ROOT'])
    require(root.is_absolute() and root.resolve(strict=True) == root and root.is_dir(),
            'Android handoff requires a physical shared directory')
    require(re.fullmatch(r'[1-9][0-9]{0,15}', str(run_id)) is not None,
            'Invalid Android handoff run ID')
    return root / f'{run_id}-1'


def create_spool(run_id):
    directory = spool_directory(run_id)
    directory.mkdir(mode=0o750)
    # Restore read/traverse access masked by umask while keeping group inheritance.
    inherited = directory.stat().st_mode & stat.S_ISGID
    directory.chmod(0o750 | inherited)
    return directory


def require_handoff_mount(root, *, readonly):
    result = subprocess.run(['/usr/bin/findmnt', '--mountpoint', str(root), '--noheadings', '--raw',
                             '--output', 'FSTYPE,VFS-OPTIONS'], text=True, capture_output=True, timeout=10)
    fields = result.stdout.split()
    required = {'ro', 'nodev', 'nosuid', 'noexec'} if readonly else {'rw'}
    access = 'read-only' if readonly else 'writable'
    require(result.returncode == 0 and len(fields) == 2 and fields[0] == 'virtiofs'
            and required.issubset(fields[1].split(',')),
            f'Android handoff requires a dedicated {access} virtiofs mount')


def copy_spooled_file(directory, name, destination, limit):
    require(name in {'unsigned.aab', 'symbols.zip'}, 'Unknown Android handoff filename')
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    root = os.open(directory.parent, flags)
    try:
        slot = os.open(directory.name, flags, dir_fd=root)
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=slot)
            with os.fdopen(fd, 'rb') as source:
                details = os.fstat(source.fileno())
                require(stat.S_ISREG(details.st_mode) and 0 < details.st_size <= limit,
                        'Android handoff is not a bounded regular file')
                remaining = limit
                with destination.open('xb') as output:
                    while block := source.read(1024 * 1024):
                        remaining -= len(block)
                        require(remaining >= 0, 'Android handoff exceeded the file size limit')
                        output.write(block)
        finally:
            os.close(slot)
    finally:
        os.close(root)


def private_home(workspace):
    import grp
    import pwd

    require(sys.platform == 'linux' and platform.machine() == 'aarch64',
            'Android signing requires the admitted Linux ARM64 VM')
    uid = os.geteuid()
    account = pwd.getpwuid(uid)
    home = SIGNER_HOME
    workspace = workspace.resolve(strict=True)
    require(uid != 0 and account.pw_name == SIGNER_USER and Path(account.pw_dir) == home
            and Path.home() == home and home.resolve(strict=True) == home and workspace.is_relative_to(home),
            'Android signing requires the admitted private CI account and workspace')
    details = home.stat()
    require(stat.S_ISDIR(details.st_mode) and details.st_uid == uid and details.st_mode & 0o077 == 0
            and details.st_dev == Path('/').stat().st_dev == workspace.stat().st_dev,
            'Android signer account and workspace must be private on the VM root filesystem')
    groups = {os.getegid(), *os.getgroups()}
    elevated = {'root', 'sudo', 'wheel', 'disk', 'docker', 'lxd', 'incus', 'libvirt'}
    require(not any(group.gr_name in elevated and group.gr_gid in groups for group in grp.getgrall()),
            'Android signer must use a non-privileged VM account')
    for name in ('python3', 'node', 'java', 'jarsigner', 'gh'):
        executable = shutil.which(name)
        require(executable is not None, 'Android signer tools are incomplete')
        path = Path(executable).resolve(strict=True)
        require((path.is_relative_to(home) or path.is_relative_to('/usr/bin') or path.is_relative_to('/usr/lib/jvm'))
                and path.stat().st_dev == details.st_dev,
                'Android signer tools must come from the guest root filesystem')
    return home


def private_file(home, path, *, secret=False):
    path = Path(path)
    require(path.is_absolute() and path.resolve(strict=True) == path and path.is_relative_to(home),
            'Android signer asset must be a physical file in its private account')
    details = path.stat()
    forbidden_mode = 0o077 if secret else 0o022
    require(stat.S_ISREG(details.st_mode) and details.st_uid == os.geteuid() and details.st_nlink == 1
            and details.st_dev == home.stat().st_dev
            and details.st_mode & forbidden_mode == 0 and details.st_size > 0,
            'Android signer asset ownership or permissions are invalid')
    return path
