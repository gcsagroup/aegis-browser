"""验证移动端打包入口，只模拟编译器和依赖下载。"""
import hashlib
import os
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

SOURCE = Path(__file__).resolve().parents[1]
BUILD = runpy.run_path(str(SOURCE / 'build.py'))


class MobileBuildTests(unittest.TestCase):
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
