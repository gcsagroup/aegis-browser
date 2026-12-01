from pathlib import Path
from types import SimpleNamespace
import os
import stat
import tempfile
import unittest
from unittest.mock import patch

import android_signer_inputs as signer


class SignerInputTests(unittest.TestCase):
    def test_private_umask_preserves_signer_traversal_and_inherited_setgid(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            root.chmod(0o2750)
            with patch.dict(os.environ, {'AEGIS_ANDROID_HANDOFF_ROOT': str(root)}):
                old_umask = os.umask(0o077)
                try:
                    reference = root / 'reference'
                    reference.mkdir(mode=0o750)
                    directory = signer.create_spool(42)
                finally:
                    os.umask(old_umask)
            self.assertEqual(stat.S_IMODE(directory.stat().st_mode),
                             0o750 | (reference.stat().st_mode & stat.S_ISGID))

    def test_copy_only_reads_bounded_regular_files_from_the_exact_slot(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            slot = root / '42-1'
            slot.mkdir()
            asset = slot / 'unsigned.aab'
            asset.write_bytes(b'bundle')
            signer.copy_spooled_file(slot, 'unsigned.aab', root / 'private.aab', 6)
            self.assertEqual((root / 'private.aab').read_bytes(), b'bundle')
            with self.assertRaisesRegex(ValueError, 'bounded regular file'):
                signer.copy_spooled_file(slot, 'unsigned.aab', root / 'too-large.aab', 5)
            asset.unlink()
            asset.symlink_to(root / 'private.aab')
            with self.assertRaises(OSError):
                signer.copy_spooled_file(slot, 'unsigned.aab', root / 'linked.aab', 6)
            alias = root / '43-1'
            alias.symlink_to(slot, target_is_directory=True)
            with self.assertRaises(OSError):
                signer.copy_spooled_file(alias, 'unsigned.aab', root / 'aliased.aab', 6)

    def test_signer_workspace_and_key_must_belong_to_the_private_account(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp).resolve()
            home.chmod(0o700)
            workspace = home / 'work'
            workspace.mkdir()
            tool = home / 'tool'
            tool.write_bytes(b'program')
            key = home / 'key'
            key.write_bytes(b'fixture')
            key.chmod(0o600)
            account = SimpleNamespace(pw_name=signer.SIGNER_USER, pw_dir=str(home))
            with (patch.object(signer, 'SIGNER_HOME', home), patch('pwd.getpwuid', return_value=account),
                  patch.object(signer.os, 'getgroups', return_value=[20]),
                  patch.object(signer.shutil, 'which', return_value=str(tool))):
                self.assertEqual(signer.private_home(workspace), home)
                self.assertEqual(signer.private_file(home, key, secret=True), key)
                key.chmod(0o644)
                with self.assertRaisesRegex(ValueError, 'permissions'):
                    signer.private_file(home, key, secret=True)
                key.chmod(0o600)
                os.link(key, home / 'duplicate')
                with self.assertRaisesRegex(ValueError, 'permissions'):
                    signer.private_file(home, key, secret=True)
                with self.assertRaisesRegex(ValueError, 'private CI account'):
                    signer.private_home(home.parent)
                home.chmod(0o750)
                with self.assertRaisesRegex(ValueError, 'must be private'):
                    signer.private_home(workspace)
