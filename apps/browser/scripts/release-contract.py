"""将当前功能清单绑定到产品提交和真实验收；不生成任何通过结果。"""
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import shutil
import tempfile
import subprocess  # nosec B404 - 只读 Git 参数数组，不启用 shell。

PLATFORMS = {'mac-arm64', 'win-x64', 'android-arm64'}
spec = importlib.util.spec_from_file_location('macos_sparkle', Path(__file__).with_name('macos_sparkle.py'))
sparkle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sparkle)

android_version_spec = importlib.util.spec_from_file_location(
    'android_version', Path(__file__).with_name('android_version.py'))
android_version_policy = importlib.util.module_from_spec(android_version_spec)
android_version_spec.loader.exec_module(android_version_policy)


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def validate_evolution(current, previous):
    current_features = {row['id']: set(row['platforms']) for row in current['features']}
    for row in previous['features']:
        if not set(row['platforms']) <= current_features.get(row['id'], set()):
            raise ValueError('既有功能或适用平台被移除：' + row['id'])


def load(browser, enforce_history=False):
    path = Path(browser) / 'release-feature-contract.json'
    contract = json.loads(path.read_text())
    if contract.get('schemaVersion') != 1 or not contract.get('features'):
        raise ValueError('缺少有效的发行功能清单')
    ids = set()
    for feature in contract['features']:
        name = feature.get('id', '')
        platforms = feature.get('platforms', [])
        if (not re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]*', name) or name in ids
                or not platforms or len(platforms) != len(set(platforms))
                or not set(platforms) <= PLATFORMS):
            raise ValueError('功能ID重复或平台范围无效')
        ids.add(name)
        selections = feature.get('testFiltersByPlatform', {})
        if not isinstance(selections, dict) or not set(selections) <= set(platforms):
            raise ValueError('功能测试选择的平台范围无效：' + name)
        for filters in [feature.get('testFilters', []), *selections.values()]:
            if (not isinstance(filters, list) or any(not isinstance(value, str)
                    or not re.fullmatch(r'[A-Za-z0-9_.*?/]+', value) for value in filters)):
                raise ValueError('功能测试过滤器无效：' + name)
        if any(not filters for filters in selections.values()):
            raise ValueError('功能测试选择不能为空：' + name)
        targets = feature.get('nativeTargets', [])
        if (not isinstance(targets, list) or
                not all(isinstance(t, str) and re.fullmatch(r'[A-Za-z][A-Za-z0-9_]*', t) for t in targets)
                or len(set(targets)) != len(targets)):
            raise ValueError('原生构建目标无效：' + name)
        scripts = feature.get('regressionScripts', [])
        if not isinstance(scripts, list):
            raise ValueError('功能回归脚本清单无效：' + name)
        for relative in scripts:
            if not isinstance(relative, str) or not relative or Path(relative).is_absolute():
                raise ValueError('功能回归脚本路径无效：' + name)
            script = (Path(browser) / relative).resolve()
            if not script.is_relative_to(Path(browser).resolve()) or not script.is_file():
                raise ValueError('缺少产品目录内的功能回归脚本：' + name)
    header = Path(browser) / 'overlay/chrome/common/aegis/features.h'
    declared = set(re.findall(r'BASE_DECLARE_FEATURE\((\w+)\)', header.read_text()))
    if not declared or not declared <= ids:
        raise ValueError('新增功能开关尚未纳入发行验收清单：' + ', '.join(sorted(declared - ids)))
    if enforce_history:
        root = Path(browser).resolve().parents[1]
        relative = path.resolve().relative_to(root).as_posix()
        executable = shutil.which('git')
        if not executable:
            raise ValueError('缺少用于核对功能历史的 Git')
        executable = str(Path(executable).resolve(strict=True))
        # 固定 log/show 子命令；路径独立传参，历史修订只来自 Git 自身。
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
        revisions = subprocess.check_output(  # nosec B603 - 可执行文件已解析，参数数组不经 shell。
            [executable, '-C', str(root), 'log', '-2', '--format=%H', '--', relative],
            text=True, timeout=30, shell=False).splitlines()
        if len(revisions) == 2:
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
            previous = subprocess.check_output(  # nosec B603 - 可执行文件已解析，参数数组不经 shell。
                [executable, '-C', str(root), 'show', revisions[1] + ':' + relative],
                text=True, timeout=30, shell=False)
            validate_evolution(contract, json.loads(previous))
    return contract, digest(path)


def validate_features(receipt, contract, contract_hash, platform, evidence_root):
    applicable = [f for f in contract['features'] if platform in f['platforms']]
    if platform not in PLATFORMS or not applicable:
        raise ValueError('发行平台未定义功能验收，禁止零项通过')
    if receipt.get('featureContractSha256') != contract_hash:
        raise ValueError('功能清单已变化，不能复用旧验收')
    checks = receipt.get('featureChecks', {})
    root = Path(evidence_root).resolve()
    for feature in applicable:
        check = checks.get(feature['id'], {})
        count = check.get('executed')
        if check.get('status') != 'passed' or type(count) is not int or count <= 0:
            raise ValueError(platform + '/' + feature['id'] + '缺少实际执行的功能回归')
        relative = check.get('file', '')
        if not isinstance(relative, str) or not relative or Path(relative).is_absolute():
            raise ValueError('功能验收日志路径无效')
        path = root / relative
        if (path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root)
                or not path.stat().st_size or check.get('sha256') != digest(path)):
            raise ValueError('功能验收日志缺失或摘要不一致')


VERSION_HEADER = Path('chrome/browser/ui/webui/help/aegis_github_update.h')


def android_version_header(browser, patches=None):
    """仅重放真正编入 Android 的版本头，以支持平台独立递增。"""
    if patches is None:
        patches = browser / 'patches-android'
    names = [name.strip() for name in (patches / 'series').read_text().splitlines()
             if name.strip() and not name.lstrip().startswith('#')]
    if not names or not all(re.fullmatch(r'[0-9]{4,}-[\w.-]+\.patch', name) for name in names):
        raise ValueError('Android 活动补丁名称无效')
    target = VERSION_HEADER.as_posix()
    selected = []
    for name in names:
        change = (patches / name).read_bytes().replace(b'\r\n', b'\n')
        if f'diff --git a/{target} b/{target}\n'.encode() in change:
            selected.append(change)
    git = shutil.which('git')
    if not git or not selected:
        raise ValueError('缺少 Git 或 Android 版本头补丁')
    with tempfile.TemporaryDirectory() as scratch:
        # 固定 Git 操作只允许写入临时目录中的单一版本头。
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
        subprocess.run([str(Path(git).resolve(strict=True)), '--work-tree', scratch, 'apply',  # nosec B603
                        '--whitespace=nowarn', '--include=' + target, '-'], cwd=scratch,
                       input=b'\n'.join(selected), check=True, timeout=30, shell=False)
        path = Path(scratch) / VERSION_HEADER
        if path.is_symlink() or not path.is_file():
            raise ValueError('Android 活动补丁必须生成普通版本头文件')
        return path.read_text()


def read_version(text, *, android=False):
    version, serial = sparkle.read_product(text)
    parts = sparkle.product_parts(version)
    number = parts[-1]
    labels = re.findall(r'^inline constexpr char kProductVersionLabel\[\] = "([^"]+)";$', text, re.M)
    label = sparkle.product_label(version, legacy=android)
    if not android and serial is None and labels != [label]:
        label = sparkle.product_label(version, legacy=True)
    maximum_build = sparkle.MAX_INSTALL_SERIAL if not android and sparkle.reset_train(parts) else 9999
    if (labels != [label] or number > maximum_build or
            (android and (serial is not None or max(parts) > 0x7fffffff)) or
            (not android and max(parts[:3]) > 65535)):
        raise ValueError('产品版本元数据不一致')
    return version, number, label


def android_install_version(browser, header):
    args = (browser / 'args/aegis-android.gn').read_text()
    codes = re.findall(r'^android_override_version_code = "([0-9]+)"$', args, re.M)
    names = re.findall(r'^android_override_version_name = "([^"\n]+)"$', args, re.M)
    code = int(codes[0]) if len(codes) == 1 else 0
    if not 1 <= code <= 2100000000:
        raise ValueError('Android版本号超出发行范围，需保持升级连续性的版本迁移')
    metadata = browser / 'args/android-delivery-version.json'
    if metadata.exists() and 'productVersion' in json.loads(metadata.read_text()):
        version = android_version_policy.read_product(browser)
        _, expected_code = android_version_policy.coordinates(version)
        build = int(version.rsplit('.', 1)[-1])
        label = sparkle.product_label(version, legacy=version.split(".")[2] == "0")
        if (names != [version] or codes != [str(expected_code)] or
                f'kProductVersion[] = "{version}";' not in header or
                f'kProductVersionLabel[] = "{label}";' not in header):
            raise ValueError('Android 补丁或 GN 字段与产品版本来源不一致')
        return version, build, version, code
    version, number, label = read_version(header, android=True)
    if code % 10000 != number or names != [label] or str(code) != codes[0]:
        raise ValueError('产品版本与对应平台的打包元数据不一致')
    return version, number, label, code


def desktop_version(browser, header):
    version, number, _ = read_version(header)
    package = (browser / 'scripts/package.sh').read_text()
    if '${AEGIS_PACKAGE_VERSION:-' + version + '}' not in package:
        raise ValueError('产品版本与对应平台的打包元数据不一致')
    return version, number


def require_forward(version, number, previous, *, macos=False):
    if isinstance(previous, str):
        if macos:
            forward = sparkle.product_goes_forward(version, previous)
        else:
            forward = sparkle.product_parts(version) > sparkle.product_parts(previous)
    else:
        forward = number > previous
    if not forward:
        raise ValueError('本次真实编译前必须递增并提交完整产品版本')


def validate_version(src, browser, previous=0, enforce_history=False, platform='desktop'):
    """按目标平台验证源码、安装元数据及产品版本。"""
    browser = Path(browser)
    desktop = (browser / 'overlay' / VERSION_HEADER).read_text()
    android = android_version_header(browser)
    expected = android if platform == 'android' else desktop
    if (Path(src) / VERSION_HEADER).read_text() != expected:
        raise ValueError('源码与对应平台的版本头不一致')
    desktop_product = desktop_version(browser, desktop)
    android_version, android_number, android_label, code = android_install_version(browser, android)
    if enforce_history:
        validate_android_history(browser, code, android_label)
    version, number = (android_version, android_number) if platform == 'android' else desktop_product
    if platform == 'android' and android_version_policy.product_from_coordinates(android_label, code) is not None:
        # 沿用历史安装码基准，保证跨版本比较时构建序号递增。
        number = code - 2_007_000_000
    require_forward(version, number, previous, macos=platform == 'mac')
    return version, number


def validate_android_history(browser, code, label):
    """对照最近不同版本的已提交编号，禁止大版本变化造成 Android 降级。"""
    root = Path(browser).resolve().parents[1]
    relative = (Path(browser) / 'args/aegis-android.gn').resolve().relative_to(root).as_posix()
    executable = shutil.which('git')
    if not executable:
        raise ValueError('缺少用于核对Android版本历史的 Git')
    executable = str(Path(executable).resolve(strict=True))
    def git(*args):
        # 固定只读命令，修订来自 Git 自身，不经 shell。
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
        return subprocess.check_output([executable, '-C', str(root), *args],  # nosec B603
                                       text=True, timeout=30, shell=False)
    if git('rev-parse', '--is-shallow-repository').strip() != 'false':
        raise ValueError('Android版本历史不完整：浅克隆必须补齐历史后再构建')
    for revision in git('log', '--format=%H', '--', relative).splitlines():
        old = git('show', revision + ':' + relative)
        match = re.search(r'^android_override_version_code = "(\d+)"$', old, re.M)
        name = re.search(r'^android_override_version_name = "([^"\n]+)"$', old, re.M)
        if not match or not name:
            raise ValueError('既有Android版本历史不完整，禁止跳过升级连续性核对')
        old_code = int(match[1])
        if (old_code, name[1]) == (code, label):
            continue
        if code <= old_code:
            raise ValueError('Android versionCode 必须高于上一已提交版本')
        return


if __name__ == '__main__':
    browser = Path(__file__).resolve().parents[1]
    validate_version(browser / 'overlay', browser)
