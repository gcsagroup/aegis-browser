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

    def test_only_the_exact_mount_with_the_required_access_is_accepted(self):
        root = Path('/Volumes/CI/handoff')
        cases = [(0, 'virtiofs ro,nosuid,nodev,noexec\n', True, True),
                 (0, 'virtiofs rw,nosuid,nodev,noexec\n', True, False),
                 (0, 'virtiofs ro,nosuid,nodev\n', True, False),
                 (0, 'ext4 ro,nosuid,nodev,noexec\n', True, False),
                 (1, '', False, False),
                 (0, 'virtiofs ro,nosuid,nodev,noexec\n', False, False),
                 (0, 'virtiofs rw,relatime\n', False, True)]
        for status, output, readonly, allowed in cases:
            with (self.subTest(output=output, readonly=readonly),
                  patch.object(signer.subprocess, 'run',
                               return_value=SimpleNamespace(returncode=status, stdout=output)) as run):
                if allowed:
                    signer.require_handoff_mount(root, readonly=readonly)
                else:
                    with self.assertRaisesRegex(ValueError, 'dedicated .*virtiofs mount'):
                        signer.require_handoff_mount(root, readonly=readonly)
                self.assertEqual(run.call_args.args[0][:3], ['/usr/bin/findmnt', '--mountpoint', str(root)])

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
            original_stat = Path.stat

            def same_root_device(path, *args, **kwargs):
                return original_stat(home if path == Path('/') else path, *args, **kwargs)

            with (patch.object(signer, 'SIGNER_HOME', home), patch('pwd.getpwuid', return_value=account),
                  patch.dict(os.environ, {'HOME': str(home)}),
                  patch.object(signer.sys, 'platform', 'linux'),
                  patch.object(signer.platform, 'machine', return_value='aarch64'),
                  patch.object(Path, 'stat', same_root_device), patch('grp.getgrall', return_value=[]),
                  patch.object(signer.shutil, 'which', return_value=str(tool))):
                self.assertEqual(signer.private_home(workspace), home)
                self.assertEqual(signer.private_file(home, key, secret=True), key)
                with patch.object(signer.sys, 'platform', 'darwin'):
                    with self.assertRaisesRegex(ValueError, 'Linux ARM64 VM'):
                        signer.private_home(workspace)
                with patch('grp.getgrall', return_value=[SimpleNamespace(gr_name='sudo', gr_gid=os.getegid())]):
                    with self.assertRaisesRegex(ValueError, 'non-privileged VM account'):
                        signer.private_home(workspace)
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
