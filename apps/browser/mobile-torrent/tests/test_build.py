"""验证移动端打包入口，只模拟编译器和依赖下载。"""
import hashlib
import io
import os
from pathlib import Path
import runpy
import socket
import ssl
import sys
import tarfile
import tempfile
import unittest
import urllib.error
from unittest.mock import Mock, patch

SOURCE = Path(__file__).resolve().parents[1]
BUILD = runpy.run_path(str(SOURCE / 'build.py'))


class MobileBuildTests(unittest.TestCase):
    def test_archive_rejects_unverified_cmake_before_install(self):
        bootstrap = runpy.run_path(str(SOURCE.parent / 'scripts/bootstrap-torrent-deps.py'))
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory)
            tools = cache / 'cmake'
            tools.mkdir()
            with self.assertRaises(FileNotFoundError):
                BUILD['archive_cmake'](bootstrap, cache, True)
            (tools / 'cmake-4.1.2-macos-universal.tar.gz').write_bytes(b'wrong package')
            with self.assertRaisesRegex(ValueError, '校验失败'):
                BUILD['archive_cmake'](bootstrap, cache, True)
            self.assertFalse((tools / 'cli').exists())

    @unittest.skipUnless(os.name == 'posix', 'iOS 归档使用 POSIX 构建机')
    def test_archive_uses_private_cli_and_system_make(self):
        bootstrap = runpy.run_path(str(SOURCE.parent / 'scripts/bootstrap-torrent-deps.py'))
        def package(path, url, sha256, offline):
            self.assertTrue(offline)
            self.assertTrue(url.endswith('/v4.1.2/' + path.name))
            self.assertRegex(sha256, r'^[a-f0-9]{64}$')
            prefix = 'cmake-4.1.2-macos-universal/CMake.app/Contents/'
            with tarfile.open(path, 'w:gz') as output:
                for item in ('bin/cmake', 'share/cmake-4.1/Modules/CMake.cmake', 'bin/unused'):
                    entry = tarfile.TarInfo(prefix + item)
                    entry.size = 1
                    output.addfile(entry, io.BytesIO(b'x'))
                gui = tarfile.TarInfo(prefix + 'bin/cmake-gui')
                gui.type = tarfile.SYMTYPE
                gui.linkname = '../MacOS/CMake'
                output.addfile(gui)

        bootstrap.update(prepare=Mock(), archive=package)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            cache = root / 'mobile-torrent'
            cache.mkdir()
            executable = cache / 'cmake/cli/bin/cmake'
            argv = ['build.py', 'iphoneos', str(root / 'out'), '--cache', str(cache), '--offline']
            env = {'PATH': '', 'NINJA': 'invalid', 'IOS_CI_SCRATCH': str(root)}
            with patch.dict(os.environ, env), patch.object(sys, 'argv', argv), \
                    patch.object(runpy, 'run_path', return_value=bootstrap), \
                    patch.object(BUILD['subprocess'], 'run', side_effect=InterruptedError) as configure, \
                    self.assertRaises(InterruptedError):
                BUILD['main']()
            self.assertTrue(os.access(executable, os.X_OK))
            self.assertEqual(list(executable.parent.iterdir()), [executable])
            self.assertTrue((cache / 'cmake/cli/share/cmake-4.1/Modules/CMake.cmake').is_file())
            args = configure.call_args.args[0]
            self.assertEqual(args[0], str(executable))
            self.assertIn('Unix Makefiles', args)
            self.assertIn('-DCMAKE_MAKE_PROGRAM=/usr/bin/make', args)

    def test_private_dependency_errors(self):
        for error, code in [
                (urllib.error.HTTPError('private', 403, 'private', {}, None), 'http-403'),
                (urllib.error.HTTPError('private', 503, 'private', {}, None), 'http'),
                (urllib.error.URLError(ssl.SSLError('private')), 'tls'),
                (urllib.error.URLError(socket.gaierror('private')), 'dns'),
                (socket.timeout('private'), 'timeout'),
                (ValueError('private'), 'validation'),
                (OSError('private'), 'io')]:
            with self.subTest(code=code), tempfile.TemporaryDirectory() as directory:
                cache = Path(directory).resolve() / 'mobile-torrent'
                cache.mkdir()
                argv = ['build.py', 'iphoneos', str(cache / 'out'), '--cache', str(cache)]
                with patch.dict(os.environ, {'IOS_CI_SCRATCH': str(cache.parent)}), patch.object(sys, 'argv', argv), \
                        patch.object(runpy, 'run_path', return_value={'prepare': Mock(side_effect=error)}), \
                        self.assertRaises(type(error)) as raised:
                    BUILD['main']()
                self.assertIs(raised.exception, error)
                self.assertEqual(list(cache.iterdir()), [cache / ('failure-' + code)])

    def test_archive_digest_with_system_python(self):
        digest = runpy.run_path(str(SOURCE.parent / 'scripts/bootstrap-torrent-deps.py'))['digest']
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'source.tar'
            with patch.object(hashlib, 'file_digest', side_effect=AssertionError, create=True):
                for data in (b'', b'x' * (1024 * 1024) + b'last'):
                    path.write_bytes(data)
                    self.assertEqual(digest(path), hashlib.sha256(data).hexdigest())

    def test_installed_files_and_offline_arguments(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve() / 'tool chain'
            root.mkdir()
            cmake = root / ('cmake.exe' if os.name == 'nt' else 'cmake')
            ninja = root / ('ninja.exe' if os.name == 'nt' else 'ninja')
            for tool in (cmake, ninja):
                tool.touch(mode=0o700)
            toolchain = root / 'ndk/build/cmake/android.toolchain.cmake'
            toolchain.parent.mkdir(parents=True)
            toolchain.touch()
            prepare = Mock()

            def compile_target(argv, *, check, shell):
                self.assertTrue(check)
                self.assertFalse(shell)
                self.assertEqual(argv[0], str(cmake))
                if argv[1] == '-S':
                    self.assertEqual(argv[2], SOURCE)
                    self.assertIn('-DDEPS=' + str(root / 'deps'), argv)
                    self.assertIn('-DCMAKE_MAKE_PROGRAM=' + str(ninja), argv)
                    if argv[4].name == 'android':
                        self.assertIn('-DCMAKE_TOOLCHAIN_FILE=' + str(toolchain), argv)
                    return
                self.assertEqual(argv[1], '--build')
                self.assertEqual(argv[3:], ['--parallel', '2', '--', '-k', '0'])
                build_dir = argv[2]
                build_dir.mkdir(parents=True)
                library = 'libaegis_torrent.so' if build_dir.name == 'android' else 'libAegisTorrent.a'
                (build_dir / library).write_bytes(build_dir.name.encode())

            env = {'PATH': str(root), 'ANDROID_NDK_HOME': str(root / 'ndk'), 'NINJA': str(ninja)}
            with patch.dict(os.environ, env), patch.object(runpy, 'run_path', return_value={'prepare': prepare}), \
                    patch.object(BUILD['subprocess'], 'run', side_effect=compile_target):
                for target in ('android', 'ios'):
                    out = root / target
                    argv = ['build.py', target, str(out), '--cache', str(root), '--offline', '--jobs', '2']
                    with patch.object(sys, 'argv', argv):
                        BUILD['main']()
                    prepare.assert_called_with(root / 'deps', offline=True)
                    self.assertEqual((out / 'aegis_torrent.h').read_bytes(), (SOURCE / 'aegis_torrent.h').read_bytes())
                    self.assertIn(b'libtorrent-rasterbar', (out / 'AegisTorrentNotices.txt').read_bytes())
            self.assertEqual((root / 'android/libaegis_torrent.so').read_bytes(), b'android')
            for sdk in ('iphoneos', 'iphonesimulator'):
                self.assertEqual((root / 'ios' / sdk / 'libAegisTorrent.a').read_bytes(), sdk.encode())

    def test_invalid_paths_are_not_commands_or_cmake_lists(self):
        for configured in ('./ninja', sys.executable, 'ninja --version'):
            with self.subTest(configured=configured), self.assertRaises(SystemExit):
                BUILD['build_tool']('ninja', configured)
        with self.assertRaises(SystemExit):
            BUILD['cmake_path'](SOURCE / 'cache;-DOTHER=ON')


if __name__ == '__main__':
    unittest.main()
