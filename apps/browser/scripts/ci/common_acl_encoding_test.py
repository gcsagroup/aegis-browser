"""Windows ACL command boundary tests, without changing any filesystem ACL."""
import ast
import logging
import os
from pathlib import Path
import subprocess
import sys
import types
import unittest

COMMON_SOURCE = Path(__file__).resolve().parents[2] / 'overlay/testing/scripts/common.py'
REQUIRED = 'APPLICATION PACKAGE AUTHORITY\\ALL RESTRICTED APPLICATION PACKAGES:(OI)(CI)(RX)'
INHERITED = 'APPLICATION PACKAGE AUTHORITY\\ALL RESTRICTED APPLICATION PACKAGES:(I)(OI)(CI)(RX)'


class CommonAclEncodingTest(unittest.TestCase):
    def run_boundary(self, output, *, list_error=0, grant_error=0, build=26100):
        calls = []

        def command(args, **kwargs):
            self.assertEqual(args[:2], ['icacls', 'controlled-dir'])
            grant = len(args) > 2
            if grant:
                self.assertEqual(args[2:], ['/grant', '*S-1-15-2-2:(OI)(CI)(RX)'])
            calls.append(args)
            code = grant_error if grant else list_error
            data = b'controlled grant result' if grant else output
            if code:
                raise subprocess.CalledProcessError(code, args, output=data)
            # Model Python's documented text-mode behavior under UTF8 mode;
            # binary mode preserves the localized native command output.
            if kwargs.get('universal_newlines') or kwargs.get('text') or kwargs.get('encoding'):
                return data.decode(kwargs.get('encoding') or 'utf-8')
            return data

        tree = ast.parse(COMMON_SOURCE.read_text(encoding='utf-8'))
        selected = [node for node in tree.body if
                    isinstance(node, ast.FunctionDef) and node.name == 'set_lpac_acls' or
                    isinstance(node, ast.Assign) and any(isinstance(target, ast.Name) and target.id == 'CORRECT_ACL_VARIANTS' for target in node.targets)]
        self.assertEqual(len(selected), 2)
        namespace = {
            'os': os, 'logging': logging,
            'sys': types.SimpleNamespace(getwindowsversion=lambda: types.SimpleNamespace(build=build), exit=sys.exit),
            'subprocess': types.SimpleNamespace(check_output=command, STDOUT=subprocess.STDOUT, CalledProcessError=subprocess.CalledProcessError),
        }
        exec(compile(ast.Module(body=selected, type_ignores=[]), str(COMMON_SOURCE), 'exec'), namespace)
        try:
            namespace['set_lpac_acls']('controlled-dir')
        except BaseException as error:
            error.boundary_calls = calls
            raise
        return calls

    def test_existing_acl_needs_no_grant(self):
        self.assertEqual(len(self.run_boundary(REQUIRED.encode('ascii'))), 1)

    def test_existing_inherited_acl_needs_no_grant(self):
        self.assertEqual(len(self.run_boundary(INHERITED.encode('ascii'))), 1)

    def test_utf8_localized_output_keeps_existing_acl(self):
        self.assertEqual(len(self.run_boundary('权限信息\r\n'.encode('utf-8') + REQUIRED.encode('ascii'))), 1)

    def test_gbk_localized_output_keeps_existing_acl(self):
        self.assertEqual(len(self.run_boundary('权限信息\r\n'.encode('gbk') + REQUIRED.encode('ascii'))), 1)

    def test_missing_acl_uses_original_exact_read_execute_grant(self):
        self.assertEqual(len(self.run_boundary('其他权限'.encode('gbk'))), 2)

    def test_other_package_authority_does_not_satisfy_required_acl(self):
        other = b'APPLICATION PACKAGE AUTHORITY\\ALL APPLICATION PACKAGES:(OI)(CI)(RX)'
        self.assertEqual(len(self.run_boundary(other)), 2)

    def test_list_failure_keeps_original_exit_code_and_does_not_grant(self):
        with self.assertRaises(SystemExit) as caught:
            self.run_boundary(b'denied', list_error=5)
        self.assertEqual(caught.exception.code, 5)
        self.assertEqual(len(caught.exception.boundary_calls), 1)

    def test_grant_failure_keeps_original_exit_code_and_does_not_retry(self):
        with self.assertRaises(SystemExit) as caught:
            self.run_boundary(b'other ACL', grant_error=5)
        self.assertEqual(caught.exception.code, 5)
        self.assertEqual(len(caught.exception.boundary_calls), 2)

    def test_old_windows_does_not_invoke_native_command(self):
        self.assertEqual(self.run_boundary(b'anything', build=18362), [])


if __name__ == '__main__':
    if len(sys.argv) > 1 and not sys.argv[1].startswith('-'):
        COMMON_SOURCE = Path(sys.argv.pop(1)).resolve()
    unittest.main()
