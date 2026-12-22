"""Regression checks for the Windows x64 assistant packaging boundary."""
import hashlib
import importlib.util
import ntpath
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

SOURCE = Path(__file__).resolve().parents[2] / 'overlay/chrome/tools/build/win/aegis_assistant.py'
spec = importlib.util.spec_from_file_location('aegis_assistant', SOURCE)
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)


class AssistantPackageTests(unittest.TestCase):
    def test_windows_staging_paths_keep_drive_and_network_roots(self):
        # 打包主机可能未启用系统长路径，不能截断依赖名或重复添加前缀。
        folder = 'node_modules\\' * 20 + 'runtime.js'
        with patch.object(package, 'os') as host:
            host.name = 'nt'
            host.path = ntpath
            for root, prefix in [(r'C:\build', r'\\?\C:\build'),
                                 (r'\\server\build', r'\\?\UNC\server\build')]:
                source = ntpath.join(root, folder)
                expected = ntpath.join(prefix, folder)
                self.assertGreater(len(source), 260)
                self.assertEqual(package.staging_path(source), expected)
                self.assertEqual(package.staging_path(expected), expected)
            host.name = 'posix'
            self.assertEqual(package.staging_path('out/build'), 'out/build')

    def test_offline_missing_or_damaged_component_fails_before_extraction(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(
                os.environ, AEGIS_BUILD_CACHE=directory):
            root = Path(directory)
            with self.assertRaises(FileNotFoundError):
                package.stage(root)
            archive = root / 'assistant-401-x64.zip'
            with zipfile.ZipFile(archive, 'w') as component:
                component.writestr('assistant/server.js', b'test')
            with self.assertRaises(ValueError):
                package.stage(root)
            self.assertFalse((root / 'AegisAssistant').exists())
            with patch.object(package, 'SHA256', hashlib.sha256(archive.read_bytes()).hexdigest()):
                files = package.stage(root)
            self.assertEqual(set(files), {'assistant/server.js', 'bootstrap.mjs'})
            self.assertEqual((root / 'AegisAssistant/assistant/server.js').read_bytes(), b'test')

    def test_empty_file_is_distinct_from_missing_or_directory(self):
        listing = (b'Path = Chrome-bin\\159\\AegisAssistant\\entry.js\r\n'
                   b'Size = 0\r\nAttributes = A\r\nCRC = \r\n\r\n')
        with patch.object(package.subprocess, 'check_output', return_value=listing):
            package.verify('7za', 'chrome.7z', '159', {'entry.js': 0})
            with self.assertRaises(ValueError):
                package.verify('7za', 'chrome.7z', '158', {'entry.js': 0})
            with self.assertRaises(ValueError):
                package.verify('7za', 'chrome.7z', '159', {'entry.js': 1})
        with patch.object(package.subprocess, 'check_output',
                          return_value=listing.replace(b'Attributes = A', b'Attributes = D')):
            with self.assertRaises(ValueError):
                package.verify('7za', 'chrome.7z', '159', {'entry.js': 0})


if __name__ == '__main__':
    unittest.main()
