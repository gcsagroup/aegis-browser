"""Windows x64 assistant component for Aegis mini_installer."""
import hashlib
import mmap
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile
import zlib

SHA256 = '257697cf7bd0e63bf25dd2cb9d5981f190f579b576d29ad05cc85e8c2236a02f'


def check(stream):
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b''):
        digest.update(block)
    if digest.hexdigest() != SHA256:
        raise ValueError(f'Unexpected assistant component: {stream.name}')


def component():
    override = os.environ.get('AEGIS_BUILD_CACHE')
    cache = Path(override or Path(os.environ['LOCALAPPDATA']) / 'AegisBuild')
    archive = cache / 'assistant-401-x64.zip'
    if not archive.exists() and not override and shutil.which('gh'):
        cache.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            result = subprocess.run(
                ['gh', 'release', 'download', 'assistant-runtime-401-x64',
                 '--repo', 'gcsagroup/aegis-browser', '--pattern', archive.name,
                 '--dir', tmp], timeout=1800, stdin=subprocess.DEVNULL)
            if result.returncode == 0:
                candidate = Path(tmp) / archive.name
                with candidate.open('rb') as stream:
                    check(stream)
                candidate.replace(archive)
    if not archive.is_file():
        raise FileNotFoundError(f'Missing {archive}. Provision the pinned #401 '
                                f'component per docs/windows-installer.zh-CN.md '
                                f'(SHA-256 {SHA256}).')
    return archive


def staging_path(path):
    # 深层依赖可能超过 MAX_PATH。只扩展本地文件操作，不改 7z 的归档路径。
    if os.name != 'nt':
        return path
    absolute = os.path.abspath(path)
    if absolute.startswith(('\\\\?\\', '\\\\.\\')):
        return absolute
    if absolute.startswith('\\\\'):
        return '\\\\?\\UNC\\' + absolute[2:]
    return '\\\\?\\' + absolute


def stage(version_dir):
    target = Path(staging_path(version_dir)) / 'AegisAssistant'
    with component().open('rb') as stream:
        check(stream)
        target.mkdir()
        with zipfile.ZipFile(stream) as package:
            package.extractall(target)
            files = {item.filename: item.CRC for item in package.infolist()}
    bootstrap = target / 'bootstrap.mjs'
    shutil.copyfile(Path(__file__).with_name('aegis_bootstrap.mjs'), bootstrap)
    files[bootstrap.name] = zlib.crc32(bootstrap.read_bytes())
    return files


def verify(executable, archive, version, expected):
    prefix = f'Chrome-bin/{version}/AegisAssistant/'
    listing = subprocess.check_output(
        [executable, 'l', '-slt', '-ba', '-sccUTF-8', archive]).decode('utf-8')
    actual = {}
    for entry in listing.replace('\r', '').split('\n\n'):
        fields = dict(line.split(' = ', 1) for line in entry.splitlines()
                      if ' = ' in line)
        name = fields.get('Path', '').replace(chr(92), '/')
        if not name.startswith(prefix) or fields.get('Attributes', '').startswith('D'):
            continue
        # 7za writes an empty CRC for empty files, as well as directories.
        crc = fields.get('CRC') or ('0' if fields.get('Size') == '0' else '')
        actual[name[len(prefix):]] = int(crc, 16)
    if actual != expected:
        raise ValueError('Assistant runtime mismatch in chrome.7z')
    print(f'AegisAssistant #401 Windows x64 {SHA256} ({len(actual)} files)')


def verify_installer(out):
    from create_installer_archive import BuildVersion, GetLZMAExec
    executable = GetLZMAExec(str(out))
    packed = out / 'chrome.packed.7z'
    with (out / 'mini_installer.exe').open('rb') as exe, packed.open('rb') as src:
        with mmap.mmap(exe.fileno(), 0, access=mmap.ACCESS_READ) as image:
            block = src.read(65536)
            offset = image.find(block)
            if not block or offset < 0:
                raise ValueError('Missing embedded chrome.packed.7z')
            while block:
                if image[offset:offset + len(block)] != block:
                    raise ValueError('Installer does not contain the current archive')
                offset += len(block)
                block = src.read(1024 * 1024)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        nested = Path(tmp) / 'chrome.7z'
        with nested.open('wb') as dest:
            subprocess.run([executable, 'x', '-so', packed, 'chrome.7z'],
                           stdout=dest, check=True)
        with component().open('rb') as stream:
            check(stream)
            with zipfile.ZipFile(stream) as package:
                expected = {i.filename: i.CRC for i in package.infolist()}
        bootstrap = Path(__file__).with_name('aegis_bootstrap.mjs')
        expected['bootstrap.mjs'] = zlib.crc32(bootstrap.read_bytes())
        verify(executable, nested, BuildVersion(), expected)


if __name__ == '__main__':
    import sys
    if len(sys.argv) == 1:
        with component().open('rb') as stream:
            check(stream)
        print(SHA256)
    else:
        verify_installer(Path(sys.argv[1]))
