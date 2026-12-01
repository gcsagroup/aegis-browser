"""Inputs shared between the Linux Android builder and the private CI signer."""
import os
from pathlib import Path
import re
import shutil
import stat
import sys

SIGNER_USER = 'aegis-android-sign'
SIGNER_HOME = Path('/Users') / SIGNER_USER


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
    import pwd

    uid = os.geteuid()
    account = pwd.getpwuid(uid)
    home = SIGNER_HOME
    require(uid != 0 and account.pw_name == SIGNER_USER and Path(account.pw_dir) == home
            and home.resolve(strict=True) == home
            and workspace.resolve(strict=True).is_relative_to(home),
            'Android signing requires the admitted private CI account and workspace')
    mode = home.stat()
    require(mode.st_uid == uid and mode.st_mode & 0o077 == 0,
            'Android signer account directory must be private and separate from the shared handoff')
    if sys.platform == 'darwin':
        import grp

        require(grp.getgrnam('admin').gr_gid not in os.getgroups(),
                'Android signer must use a standard macOS account')
    for name in ('python3', 'node', 'java', 'jarsigner', 'gh'):
        executable = shutil.which(name)
        require(executable is not None, 'Android signer tools are incomplete')
        path = Path(executable).resolve(strict=True)
        require(path.is_relative_to(home) or path.is_relative_to('/usr/bin'),
                'Android signer tools must come from its private account or the system')
    return home


def private_file(home, path, *, secret=False):
    path = Path(path)
    require(path.is_absolute() and path.resolve(strict=True) == path and path.is_relative_to(home),
            'Android signer asset must be a physical file in its private account')
    details = path.stat()
    forbidden_mode = 0o077 if secret else 0o022
    require(stat.S_ISREG(details.st_mode) and details.st_uid == os.geteuid() and details.st_nlink == 1
            and details.st_mode & forbidden_mode == 0 and details.st_size > 0,
            'Android signer asset ownership or permissions are invalid')
    return path
