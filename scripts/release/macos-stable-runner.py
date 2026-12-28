#!/usr/bin/env python3
"""仅从在线 Mac 读取构建环境，输出可核查的 Actions 作业摘要。"""
import json
import os
from pathlib import Path
import platform
import plistlib
import shutil
# 仅执行 Mac 自带的固定只读诊断工具。
import subprocess  # nosec B404


def read(tool, *args):
    programs = {"df": "/bin/df", "du": "/usr/bin/du", "scutil": "/usr/sbin/scutil",
                "git": "/usr/bin/git", "xcrun": "/usr/bin/xcrun", "xcodebuild": "/usr/bin/xcodebuild"}
    # 工具来自固定系统路径，源码路径始终以单独参数传入。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    return subprocess.check_output([programs[tool], *args], shell=False, stderr=subprocess.PIPE).decode().strip()  # nosec B603


def acceptance_readiness(root, environment):
    config_path = environment.get("AEGIS_CI_CONFIG")
    result = {"configExists": False, "sourceRootMatches": False, "acceptanceCommandExecutable": False}
    if not config_path:
        return result
    try:
        path = Path(config_path)
        result["configExists"] = path.is_file()
        if not result["configExists"]:
            return result
        config = json.loads(path.read_text())
        result["sourceRootMatches"] = Path(config["sourceRoot"]).resolve() == (root / "src").resolve()
        cmd = config.get("acceptanceCommand")
        if isinstance(cmd, list) and cmd and all(isinstance(arg, str) and arg for arg in cmd):
            program = Path(cmd[0])
            result["acceptanceCommandExecutable"] = program.is_absolute() and program.is_file() and os.access(program, os.X_OK)
    except (OSError, ValueError, TypeError, KeyError):
        return result
    return result


def inspect(environment):
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        raise ValueError('需要 Apple Silicon Mac')
    root = Path(environment['CHROMIUM_ROOT'])
    depot = Path(environment['DEPOT_TOOLS_DIR'])
    if not root.is_absolute() or root != root.resolve() or not depot.is_absolute():
        raise ValueError('源码与 depot_tools 需要绝对路径，源码路径不能重定向')
    parent = next(item for item in [root, *root.parents] if item.exists())
    disk = read('df', '-P', str(parent)).splitlines()[-1].split()[0]
    if not disk.startswith("/dev/disk"):
        raise ValueError("无法识别构建卷")
    # disk 只能来自本机 df 的设备字段，未转交 shell。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    volume = plistlib.loads(subprocess.check_output(["/usr/sbin/diskutil", "info", "-plist", disk], shell=False))  # nosec B603
    report = {
        'upstreamAcceptance': acceptance_readiness(root, environment),
        'machine': read('scutil', '--get', 'ComputerName'),
        'runner': environment.get('RUNNER_NAME'),
        'sdk': read('xcrun', '--sdk', 'macosx', '--show-sdk-version'),
        'xcode': read('xcodebuild', '-version').splitlines()[0],
        'volume': volume.get('MountPoint'), 'filesystem': volume.get('FilesystemType'),
        'freeGiB': round(shutil.disk_usage(parent).free / 1024**3, 2),
        'source': str(root), 'existingParent': str(parent),
        'sourceState': ('new' if not root.exists() else
                        'managed' if (root / '.aegis-upstream.json').is_file() else
                        'empty' if root.is_dir() and not any(root.iterdir()) else 'unmanaged'),
        'depot': str(depot), 'gclient': os.access(depot / 'gclient', os.X_OK),
        'autoninja': os.access(depot / 'autoninja', os.X_OK),
    }
    reference = Path(environment.get('AEGIS_MACOS_REFERENCE_ROOT') or '/nonexistent')
    src = reference / 'src'
    if reference.is_absolute() and (src / '.git').exists():
        report['referenceSource'] = str(src)
        report['referenceHead'] = read('git', '-C', str(src), 'rev-parse', 'HEAD')
        report['referenceGiB'] = round(int(read('du', '-sk', str(src)).split()[0]) / 1024**2, 2)
        report['sameVolumeAsReference'] = src.stat().st_dev == parent.stat().st_dev
    return report


if __name__ == '__main__':
    result = inspect(os.environ)
    message = json.dumps(result, indent=2, ensure_ascii=False)
    print(message)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as stream:
            stream.write('## Mac 编译机\n\n```json\n' + message + '\n```\n')
    if not (result['gclient'] and result['autoninja'] and result['sourceState'] != 'unmanaged' and
            result['filesystem'] == 'apfs'):
        raise SystemExit('构建环境尚未就绪，详见作业摘要')
