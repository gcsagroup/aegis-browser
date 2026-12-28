#!/usr/bin/env python3
"""为本机 Chromium 构建及受控发行构建选择同一张 GCSA Developer ID。"""
import argparse
import os
from pathlib import Path
import plistlib
import re
import runpy
import subprocess
import sys
import tempfile

BROWSER = Path(__file__).resolve().parents[1]
RELEASE = BROWSER.parents[1] / 'scripts/release'
DMG = runpy.run_path(str(RELEASE / 'macos-dmg.py'))
CERT = DMG['SIGNING']
CODESIGN = os.environ.get('CODESIGN') or '/usr/bin/codesign'


def developer_id(fingerprint):
    if os.environ.get('AEGIS_MACOS_PACKAGE_AFTER_BUILD') == '1':
        if os.environ.get('MACOS_SIGNING_MODE', 'developer-id') != 'developer-id' or not fingerprint:
            raise ValueError('发行构建需要已核验的 Developer ID 指纹')
        if fingerprint != CERT['build_fingerprint'](os.environ):
            raise ValueError('Developer ID 与发行作业的签名指纹不符')
        return Path(os.environ['AEGIS_MACOS_SIGNING_KEYCHAIN']), os.environ['AEGIS_MACOS_DEVELOPER_ID'], fingerprint
    if fingerprint:
        raise ValueError('仅正式打包可指定 Developer ID 指纹')
    keychain = Path.home() / 'Library/Keychains/login.keychain-db'
    fingerprint, identity = CERT['keychain_identity'](keychain, os.environ, subprocess.check_output)
    return keychain, identity, fingerprint


def verify(path, requirement, runtime=True, entitlements=None):
    result = subprocess.run([CODESIGN, '--verify', '--deep', '--strict', '--test-requirement',
                             requirement, str(path)], capture_output=True)
    if result.returncode or not runtime:
        return result.returncode == 0
    # 严格验签本身无法区分临时时间、受信时间戳或启用 JIT 的辅助进程。
    details = subprocess.run([CODESIGN, '--display', '--verbose=4', str(path)], capture_output=True)
    if (details.returncode or not re.search(rb'flags=0x[0-9a-fA-F]+\([^)]*\bruntime\b', details.stderr)
            or not re.search(rb'^Timestamp=.+', details.stderr, re.M)):
        return False
    if entitlements:
        expected = plistlib.loads(Path(entitlements).read_bytes())
        if not expected:
            return True
        signed = subprocess.run([CODESIGN, '--display', '--entitlements', '-', '--xml', str(path)],
                                capture_output=True)
        if signed.returncode:
            return False
        try:
            actual = plistlib.loads(signed.stdout)
        except ValueError:
            return False
        if not isinstance(actual, dict) or any(actual.get(k) != v for k, v in expected.items()):
            return False
    return True


def sign_isolated(app, parent, siblings, args_gn, fingerprint):
    identity = os.environ.get('AEGIS_MACOS_LOCAL_SIGNING_IDENTITY', '')
    team = os.environ.get('AEGIS_MACOS_LOCAL_SIGNING_TEAM', '')
    if (os.environ.get('AEGIS_MACOS_PACKAGE_AFTER_BUILD') == '1' or fingerprint or app.parent != parent
            or not re.fullmatch('[0-9a-fA-F]{40}', identity) or not re.fullmatch('[A-Z0-9]{10}', team)
            or re.findall(r'^\s*is_official_build\s*=\s*(\w+)\s*$', args_gn, re.M) != ['false']):
        raise ValueError('独立验收需要明确的开发证书、团队和关闭 official build 的本机输出目录')
    requirement = f'=anchor apple generic and certificate leaf = H"{identity}" and certificate leaf[subject.OU] = "{team}"'
    for path in [*siblings, app]:
        if not verify(path, requirement, runtime=False):
            subprocess.run([CODESIGN, '--force', '--sign', identity, '--timestamp=none', '--deep', str(path)],
                           check=True)
            if not verify(path, requirement, runtime=False):
                raise ValueError(f'独立验收签名校验失败：{path}')


def sign_app(app, parent, fingerprint, isolated):
    if app.is_symlink() or not app.is_dir() or app.suffix != '.app' or not parent.is_dir():
        raise ValueError('需要有效的 App 包和 Helper 目录')
    app = app.resolve()
    parent = parent.resolve()
    info = app / 'Contents/Info.plist'
    name = plistlib.loads(info.read_bytes())['CFBundleExecutable'] if info.is_file() else app.stem
    if not isinstance(name, str) or name in ('', '.', '..') or '/' in name:
        raise ValueError('无效的 CFBundleExecutable')
    siblings = sorted(p for p in parent.iterdir() if p.name.startswith(name + ' Helper') and p.suffix == '.app')
    if any(p.is_symlink() or not p.is_dir() for p in siblings):
        raise ValueError('同级 Helper 必须为真实目录')
    args = parent / 'args.gn'
    args_gn = args.read_text() if args.is_file() else ''
    if isolated:
        sign_isolated(app, parent, siblings, args_gn, fingerprint)
        return

    keychain, identity, fingerprint = developer_id(fingerprint)
    requirement = DMG['developer_id_requirement'](identity, fingerprint)
    source = Path(os.environ['CHROMIUM_ROOT']) / 'src' if os.environ.get('CHROMIUM_ROOT') else app.parent.parent.parent
    commit = (BROWSER / 'CHROMIUM_COMMIT').read_text().strip()
    build = {'source': {'chromium': {'sha': commit}}}
    with tempfile.TemporaryDirectory() as tmp, DMG['signing_entitlements'](
            app, build, tmp, True, source=source) as permissions:
        # 组件构建的动态库位于 App 外，运行时的库验证也要求其团队一致。
        if (parent == app.parent and parent.parent == (source / 'out').resolve()
                and re.search(r'^is_component_build\s*=\s*true\s*$', args_gn, re.M)):
            siblings.extend(sorted(p for p in parent.glob('*.dylib') if DMG['is_macho'](p)))
        for path in siblings:
            entitlement = permissions.get(DMG['helper_role'](path))
            if verify(path, requirement, entitlements=entitlement):
                continue
            command = [CODESIGN, '--force', '--sign', fingerprint, '--keychain', str(keychain),
                       '--timestamp', '--options', 'runtime']
            if entitlement:
                command.extend(['--entitlements', entitlement])
            subprocess.run([*command, str(path)], check=True)
            if not verify(path, requirement, entitlements=entitlement):
                raise ValueError(f'同级组件签名校验失败：{path}')

        commands = DMG['sign_plan'](app, identity, str(keychain), True, permissions, fingerprint)
        # 先检查主包及嵌套组件，避免覆盖已公证且签名完整的 App。
        def invalid_signature():
            for command in reversed(commands[:-1]):
                path = Path(command[-1])
                role = 'app' if path == app else DMG['helper_role'](path)
                if not verify(path, requirement, entitlements=permissions.get(role)):
                    return path
            return None

        if invalid_signature():
            # 最后的校验由 invalid_signature() 对整包及嵌套组件逐一执行。
            for command in commands[:-1]:
                subprocess.run([CODESIGN, *command[1:]], check=True)
            failed = invalid_signature()
            if failed:
                raise ValueError(f'Developer ID 签名校验失败：{failed}')
    print(f'已验证 {identity}、安全时间戳及强化运行时：{app}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('path', type=Path)
    parser.add_argument('parent', type=Path, nargs='?')
    parser.add_argument('fingerprint', nargs='?', default='')
    parser.add_argument('--dmg', action='store_true')
    args = parser.parse_args()
    local = os.environ.get('AEGIS_MACOS_LOCAL_ACCEPTANCE', '0')
    if local not in ('0', '1'):
        raise ValueError('AEGIS_MACOS_LOCAL_ACCEPTANCE 仅支持 0 或 1')
    if args.dmg:
        if (local != '0' or args.parent or args.path.suffix != '.dmg' or args.path.is_symlink()
                or not args.path.is_file()):
            raise ValueError('需要本机打包生成的 DMG 文件')
        keychain, identity, fingerprint = developer_id('')
        subprocess.run([CODESIGN, '--force', '--sign', fingerprint, '--keychain', str(keychain),
                        '--timestamp', str(args.path)], check=True)
        subprocess.run([CODESIGN, '--verify', '--strict', '--test-requirement',
                        DMG['developer_id_requirement'](identity, fingerprint), str(args.path)], check=True)
        return
    sign_app(args.path, args.parent or args.path.parent, args.fingerprint, local == '1')


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
    except (ValueError, OSError, KeyError) as error:
        sys.exit(str(error))
