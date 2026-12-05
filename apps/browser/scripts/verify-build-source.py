"""构建前按平台只读核对完整 Chromium/V8 补丁树，禁止覆盖旧工作区。"""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess  # nosec B404 - 只调用 Android SDK 的只读工具。
import sys

from ci.candidate import BROWSER, contract, git, read_candidate_pin, verify_tree


def android_package_inputs(browser=BROWSER):
    """打包名称和身份记录共同使用 Android 的实际补丁序列与独立 pin。"""
    pin, patches = read_candidate_pin('android', browser, require_override=True)
    if (not re.fullmatch(r'(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){3}', pin['version'])
            or not re.fullmatch(r'[0-9a-f]{40}', pin['commit'])):
        raise ValueError('Android 的 Chromium 版本或提交无效')
    header = contract.android_version_header(browser, patches)
    version, _, label, code = contract.android_install_version(browser, header)
    return {'chromiumVersion': pin['version'], 'chromiumBase': pin['commit'],
            'patchDirectory': patches.relative_to(browser.resolve()).as_posix(),
            'productVersion': version, 'versionName': label, 'versionCode': code}


def inspect_android_apk(apk, aapt2=None):
    """从暂存的实际 APK 读取安装清单及 ABI，不修改设备或签名。"""
    tool = aapt2 or shutil.which('aapt2')
    if not tool:
        raise ValueError('找不到 Android SDK 的 aapt2')
    # 固定参数和绝对路径，aapt2 只读取暂存文件。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    badging = subprocess.check_output([str(Path(tool).resolve(strict=True)), 'dump', 'badging',  # nosec B603
                                       str(apk.resolve(strict=True))], text=True, timeout=60, shell=False)
    return android_apk_metadata(badging, android_package_inputs())


def android_apk_metadata(badging, inputs):
    packages = re.findall(r'^package: (.+)$', badging, re.M)
    native = re.findall(r"^native-code:\s*(.+)$", badging, re.M)
    if len(packages) != 1 or len(native) != 1 or native[0].strip() != "'arm64-v8a'":
        raise ValueError('APK 必须含有唯一包清单及 ARM64 原生库')
    fields = dict(re.findall(r"(\w+)='([^']*)'", packages[0]))
    if (fields.get('name') != 'com.gcsa.aegis' or fields.get('versionName') != inputs['versionName']
            or fields.get('versionCode') != str(inputs['versionCode'])):
        raise ValueError('APK 内的包名、版本名称或 versionCode 与候选不一致')
    return {'applicationId': fields['name'], 'versionName': fields['versionName'],
            'versionCode': int(fields['versionCode']), 'abi': 'arm64-v8a'}


def verify_source(source, browser=BROWSER, platform='desktop'):
    source = Path(source).resolve(strict=True)
    browser = Path(browser).resolve(strict=True)
    for repository in (source, source / 'v8'):
        if Path(git(repository, 'rev-parse', '--show-toplevel')).resolve() != repository:
            raise ValueError('构建依赖缺少独立 Git 来源，不能借用父仓库身份：' + str(repository))
    if platform == 'android':
        pin, patches = read_candidate_pin('android', browser, require_override=True)
        base = pin['commit']
    elif platform == 'desktop':
        base = (browser / 'CHROMIUM_COMMIT').read_text().strip()
        patches = browser / 'patches'
    else:
        raise ValueError('不支持的源码平台：' + platform)
    chromium_tree = verify_tree(source, base, patches)
    v8_base = git(source, 'rev-parse', base + ':v8')
    v8_tree = verify_tree(source / 'v8', v8_base, patches / 'v8')
    checked = 0
    # Android 的独立补丁序列已经参与完整树比对；桌面 overlay 并非其构建输入。
    overlay = sorted((browser / 'overlay').rglob('*')) if platform == 'desktop' else []
    for item in overlay:
        if not item.is_file():
            continue
        relative = item.relative_to(browser / 'overlay')
        if '.DS_Store' in relative.parts:
            continue
        target = source / relative
        if not target.is_file() or item.read_bytes() != target.read_bytes():
            raise ValueError('overlay 与构建源码不一致：' + relative.as_posix())
        checked += 1
    if platform == 'desktop' and not checked:
        raise ValueError('overlay 为空，不能建立构建来源')
    return {'platform': platform, 'chromiumBase': base,
            'patchDirectory': patches.relative_to(browser).as_posix(),
            'sourceHead': git(source, 'rev-parse', 'HEAD'),
            'chromiumTree': chromium_tree, 'v8Tree': v8_tree,
            'overlayFilesChecked': checked, 'sourceVerified': True,
            'built': False, 'runtimeTested': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--source', type=Path)
    action.add_argument('--android-package-inputs', choices=['json', 'versions'],
                        help='读取独立 Android 打包输入。versions 依次输出内核与产品版本')
    action.add_argument('--inspect-android-apk', type=Path, help='核对 APK 内的实际安装元数据')
    parser.add_argument('--aapt2', type=Path, help='Chromium 固定的 aapt2，默认使用 SDK 路径中的工具')
    parser.add_argument('--platform', choices=['desktop', 'android'], default='desktop')
    args = parser.parse_args()
    try:
        if args.android_package_inputs:
            inputs = android_package_inputs()
            if args.android_package_inputs == 'versions':
                print(inputs['chromiumVersion'], inputs['productVersion'])
            else:
                print(json.dumps(inputs, ensure_ascii=False))
        elif args.inspect_android_apk:
            print(json.dumps(inspect_android_apk(args.inspect_android_apk, args.aapt2), ensure_ascii=False))
        else:
            print(json.dumps(verify_source(args.source, platform=args.platform), ensure_ascii=False, indent=2))
    except Exception as error:
        print('构建前源码核对未通过：' + str(error), file=sys.stderr)
        sys.exit(1)
