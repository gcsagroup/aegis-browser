#!/usr/bin/env python3
"""专用构建机的三平台候选流程；失败保留源码、产物及日志。"""
import argparse
import datetime as dt
import fnmatch
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[4]
BROWSER = ROOT / 'apps/browser'
PLATFORMS = {
    'mac': ('Mac', 'Darwin', {'arm64'}, 'aegis-release.gn', 'AegisRelease'),
    'windows': ('Windows', 'Windows', {'amd64', 'x86_64'}, 'aegis-windows.gn', 'AegisRelease'),
    'android': ('Android', 'Linux', {'amd64', 'x86_64'}, 'aegis-android.gn', 'AegisAndroid'),
}
MAC_COORDINATOR = 'access_service_coordinator_unittests'
MAC_ACCESS_OUT = 'out/AegisCandidateAccessTests'
MAC_ACCESS_FILES = ('core-manifest.json', 'node.json')
REQUIRED_CHECKS = {'native_tests', 'browser_smoke', 'actor_permissions', 'v8_security_regressions'}
RELEASE_PLATFORM = {'mac': 'mac-arm64', 'windows': 'win-x64', 'android': 'android-arm64'}

spec = importlib.util.spec_from_file_location('release_contract', BROWSER / 'scripts/release-contract.py')
contract = importlib.util.module_from_spec(spec)
spec.loader.exec_module(contract)


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(path)


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def system_tool(name):
    found = shutil.which(name)
    if not found:
        raise ValueError(f'缺少所需工具：{name}')
    return str(Path(found).resolve(strict=True))


def git_executable():
    """从构建机可信 PATH 解析原生 Git；Windows 拒绝批处理入口及指向批处理的链接。"""
    executable = system_tool('git.exe' if os.name == 'nt' else 'git')
    if os.name == 'nt' and Path(executable).suffix.lower() != '.exe':
        raise ValueError('Windows Git 必须是原生 EXE，不能经过批处理解释器')
    return executable


def git(src, *args, env=None, timeout=None):
    """执行脚本选定的 Git 操作；参数保持独立字面值，不接受远端提供的命令或工具。"""
    # 可执行文件来自构建机可信 PATH 并解析为绝对路径；调用方固定 Git 操作，环境仅承载隔离设置。
    # 路径和对象表达式必须保持原值，不能 shell 引号转义；真实进程回归覆盖空格、& 和 ^。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
    return subprocess.check_output([git_executable(), '-C', str(src), *args],  # nosec B603
                                   env=env, text=True, shell=False, timeout=timeout).strip()


def product_status(root):
    # 工作流先下载当次证据；只排除此固定输出目录，不能排除构建输入。
    if git(root, 'ls-files', '--', 'ci-evidence'):
        raise ValueError('ci-evidence不得包含已跟踪的产品文件')
    return git(root, 'status', '--porcelain', '--', '.', ':(exclude)ci-evidence')


def series(directory):
    names = [s.strip() for s in (directory / 'series').read_text().splitlines()
             if s.strip() and not s.lstrip().startswith('#')]
    if not names or len(names) != len(set(names)):
        raise ValueError('补丁列表为空或重复')
    for name in names:
        if Path(name).name != name or '..' in name or '\\' in name:
            raise ValueError('不安全的补丁路径：' + name)
        if not (directory / name).is_file():
            raise ValueError('补丁不存在：' + name)
    return names


def apply_if_base(src, base, patches, log):
    """只在干净官方基线上首次应用补丁；冲突保留 git am 现场。"""
    if git(src, 'status', '--porcelain', '--ignore-submodules=all'):
        raise ValueError('源码不干净，禁止覆盖补丁冲突现场')
    if git(src, 'rev-parse', 'HEAD') != base:
        return  # 已迁移的源码随后必须通过完整树比对。
    with log.open('w', encoding='utf-8') as output:
        for name in series(patches):
            output.write('正在应用：' + name + '\n')
            output.flush()
            # 固定 am 子命令；series 已拒绝目录穿越，补丁来自本次已审查的产品输入。
            # 构建机 PATH 与源码配置属于本机信任边界，不能借此执行远端提供的工具或 shell 文本。
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
            result = subprocess.run([git_executable(), '-C', str(src), '-c', 'user.name=Aegis CI',  # nosec B603
                '-c', 'user.email=aegis-ci@users.noreply.github.com', 'am', '--3way', str(patches / name)],
                stdout=output, stderr=subprocess.STDOUT, shell=False)
            if result.returncode:
                raise RuntimeError('补丁冲突已保留：' + name)


def verify_tree(src, base, patches):
    """从已同步的官方基线离线重放补丁，要求完整源码树一致，不自动补取缺失对象。"""
    offline_env = dict(os.environ, GIT_NO_LAZY_FETCH='1')
    if git(src, 'status', '--porcelain', '--ignore-submodules=all', env=offline_env):
        raise ValueError('源码有未保存的改动或冲突，保留现场后停止：' + str(src))
    original_objects = git(src, 'rev-parse', '--path-format=absolute', '--git-path', 'objects', env=offline_env)
    with tempfile.TemporaryDirectory(prefix='aegis-ci-verify-') as directory:
        temporary = Path(directory)
        objects = temporary / 'objects'
        (objects / 'info').mkdir(parents=True)
        # 共享对象库保持只读；路径文件固定 LF，避免 Windows 的 CR 被 Git 当作路径的一部分。
        # 缺失对象应使校验失败，不能通过自动联网掩盖不完整输入；中间对象只写入临时目录。
        (objects / 'info/alternates').write_text(
            Path(original_objects).as_posix() + '\n', encoding='utf-8', newline='\n')
        env = dict(offline_env, GIT_INDEX_FILE=str(temporary / 'index'),
                   GIT_OBJECT_DIRECTORY=str(objects))
        git(src, 'read-tree', base, env=env)
        # 按顺序分批重放，避免为每个补丁重写整个 Chromium 索引，也限制 Windows 命令行长度。
        files = [str(patches / name) for name in series(patches)]
        for start in range(0, len(files), 32):
            git(src, 'apply', '--cached', '--whitespace=nowarn', *files[start:start + 32], env=env)
        expected = git(src, 'write-tree', env=env)
        actual = git(src, 'rev-parse', 'HEAD^{tree}', env=offline_env)
        if expected != actual:
            raise ValueError('构建机源码与本次候选补丁不一致，禁止编译旧源码')
        return actual


def read_candidate_pin(name, browser=BROWSER, *, require_override=False):
    # 不同平台发布补丁号可能不同；可在审核后的候选分支提供独立 pin 与补丁目录。
    override = browser / 'ci-pins' / (name + '.json')
    if override.exists():
        pin = json.loads(override.read_text())
        patch_dir = (browser / pin['patchDirectory']).resolve()
        if not patch_dir.is_relative_to(browser.resolve()):
            raise ValueError('补丁目录必须位于 apps/browser 内')
    elif require_override:
        raise ValueError('缺少独立平台 pin：' + name)
    else:
        pin = {'version': (browser / 'CHROMIUM_VERSION').read_text().strip(),
               'commit': (browser / 'CHROMIUM_COMMIT').read_text().strip()}
        patch_dir = browser / 'patches'
    return pin, patch_dir


def candidate_pin(name, report, browser=BROWSER):
    pin, patch_dir = read_candidate_pin(name, browser)
    if report.get('errors') or report.get('status') != 'checked':
        raise ValueError('官方核查不完整，禁止解释为无更新')
    official = report['candidates'][PLATFORMS[name][0]]
    if any(pin[k] != official[k] for k in ('version', 'commit')):
        raise ValueError(f"{name} 候选尚未适配官方 {official['version']}，不能拿 {pin['version']} 冒充升级")
    if not re.fullmatch('[0-9a-f]{40}', pin['commit']):
        raise ValueError('无效的 Chromium 提交')
    return pin, patch_dir


def validate_receipt(receipt, artifact_hash, run_id):
    if receipt.get('runId') != run_id or receipt.get('artifactSha256') != artifact_hash:
        raise ValueError('验收记录不是本次产物')
    checks = receipt.get('checks', {})
    if any(checks.get(key) != 'passed' for key in REQUIRED_CHECKS):
        raise ValueError('原生、浏览器运行、Actor 或漏洞回归尚未全部通过')
    if not isinstance(receipt.get('evidenceFiles'), list) or not receipt['evidenceFiles']:
        raise ValueError('验收记录缺少实际日志文件')


def collect_runtime_receipt(command, artifact, src, out, evidence, minimum, result, baseline, features):
    """保留每次真实验收的原始收据和日志，仅向顶层汇总已核验的相对路径。"""
    if not isinstance(command, list) or not command or not all(isinstance(x, str) for x in command):
        raise ValueError('候选包已生成，但未配置真实运行验收命令，不能标记通过')
    command = command_argv(command, allow_path_lookup=False)
    attempt = Path(tempfile.mkdtemp(prefix='acceptance-', dir=evidence))
    runtime = attempt / 'runtime'
    runtime.mkdir()
    previous = evidence / 'acceptance.json'
    if previous.exists():
        previous.replace(attempt / 'previous-acceptance.json')
    receipt = runtime / 'acceptance.json'
    baseline_path = evidence / 'feature-baseline.json'
    run([*command, '--artifact', artifact, '--source', src, '--out', out, '--evidence', runtime,
         '--receipt', receipt, '--run-id', result['runId'], '--baseline', baseline_path],
        src, attempt / 'acceptance.log', src, minimum, allow_path_lookup=False)
    if receipt.is_symlink() or not receipt.is_file():
        raise ValueError('本次平台验收未生成收据')
    if sha256(artifact) != result['artifactSha256'] or json.loads(baseline_path.read_bytes()) != baseline:
        raise ValueError('验收期间候选包或功能基线发生变化')
    accepted = json.loads(receipt.read_bytes())
    validate_receipt(accepted, result['artifactSha256'], result['runId'])
    for key in ('productCommit', 'productVersion', 'sourceTree', 'v8Tree'):
        if accepted.get(key) != baseline[key]:
            raise ValueError('验收记录的源码或产品基线不一致：' + key)
    contract.validate_features(accepted, features, baseline['featureContractSha256'], baseline['platform'], runtime)

    def evidence_file(relative):
        if not isinstance(relative, str) or not relative or Path(relative).is_absolute():
            raise ValueError('验收日志路径必须是本次证据目录内的相对路径')
        file = (runtime / relative).resolve()
        if not file.is_relative_to(runtime) or file == receipt or not file.is_file() or not file.stat().st_size:
            raise ValueError('验收日志缺失或超出本次证据目录')
        return file.relative_to(evidence).as_posix()

    accepted['evidenceFiles'] = [evidence_file(item) for item in accepted['evidenceFiles']]
    for check in accepted['featureChecks'].values():
        if 'file' in check:
            check['file'] = evidence_file(check['file'])
    result['runtimeReceipt'] = {'file': receipt.relative_to(evidence).as_posix(), 'sha256': sha256(receipt)}
    return accepted


def build_targets(name, features):
    targets = (['chrome_public_apk', 'aegis_agent_core_unittests'] if name == 'android' else
               ['chrome', 'aegis_agent_core_unittests', 'aegis_github_update_unittests'])
    if name == 'windows':
        targets.append('mini_installer')
    if name in ('mac', 'windows'):
        targets.extend(['aegis_torrent_unittests', 'aegis_browser_unittests'])
    for feature in features:
        if RELEASE_PLATFORM[name] in feature['platforms']:
            targets.extend(feature.get('nativeTargets', []))
    return list(dict.fromkeys(targets))


def checked_cases(summary, filters, suite):
    """按测试程序列出的用例核对实际执行，任何遗漏、跳过或重试都保留为失败。"""
    def selected(name):
        return any(fnmatch.fnmatchcase(name, pattern) for pattern in filters)
    if set(summary.get('global_tags', [])) & {
            'EARLY_SUMMARY', 'CAUGHT_TERMINATION_SIGNAL', 'BROKEN_TEST_EARLY_EXIT'}:
        raise ValueError(suite + '测试摘要不完整')
    expected = {name for name in summary['all_tests'] if selected(name)}
    iterations = summary['per_iteration_data']
    if not expected or len(iterations) != 1 or {n for n in iterations[0] if selected(n)} != expected:
        raise ValueError(suite + '测试清单为空或实际执行不完整')
    for name in expected:
        attempts = iterations[0][name]
        if (not isinstance(attempts, list) or len(attempts) != 1 or not isinstance(attempts[0], dict)
                or attempts[0].get('status') != 'SUCCESS'):
            raise ValueError(suite + '用例失败、跳过或发生重试：' + name)
        # GTEST_SKIP() 可仅在 result_parts 中标记 skip，顶层仍是 SUCCESS。
        parts = attempts[0].get('result_parts', [])
        if not isinstance(parts, list) or any(
                not isinstance(part, dict) or part.get('type') != 'success' for part in parts):
            raise ValueError(suite + '用例失败、跳过或发生重试：' + name)
    return expected


def gesture_cases(summary, filters):
    return checked_cases(summary, filters, '手势')


def torrent_cases(summary):
    cases = checked_cases(summary, ['*'], 'BT')
    if ('AegisTorrentTransferTest.DownloadsIdenticalPayloadFromTwoLocalSeeds' not in cases or
            not any(case.startswith('AegisTorrentSafetyTest.') for case in cases)):
        raise ValueError('BT 缺少安全测试或本机双节点传输测试')
    return sorted(cases)


def mac_access_inputs(config, src, evidence):
    """仅接受构建机显式配置的测试输入，不从产品目录或上传目录取值。"""
    value = config.get('macAccessTestDir')
    if not isinstance(value, str) or not Path(value).is_absolute():
        raise ValueError('Mac 候选需要 macAccessTestDir 绝对路径')
    directory = Path(value).resolve()
    # macOS 常用卷不区分大小写，配置阶段输出目录可能还未创建。
    def canonical(path):
        return Path(str(path.resolve()).casefold())

    dev, upload = canonical(src / MAC_ACCESS_OUT), canonical(evidence)
    if dev.is_relative_to(upload) or upload.is_relative_to(dev):
        raise ValueError('Mac 代理私有测试输出与上传目录不能重叠')
    if any(canonical(directory).is_relative_to(canonical(root)) for root in (src, ROOT, evidence)):
        raise ValueError('macAccessTestDir 必须独立于源码、产物和上传目录')
    check_mac_input_files(directory)
    return directory


def check_mac_input_files(directory):
    for filename in MAC_ACCESS_FILES:
        path = directory / filename
        if path.is_symlink() or not path.is_file() or not os.access(path, os.R_OK) or not path.stat().st_size:
            raise ValueError('macAccessTestDir 缺少有效的 ' + filename)


def mac_input_hashes(directory):
    check_mac_input_files(directory)
    return {filename: sha256(directory / filename) for filename in MAC_ACCESS_FILES}


def build_mac_coordinator(src, gn, ninja, jobs, evidence, minimum):
    # 在同一源码锁内使用独立的 DEV 测试输出。正式包不能启用本地节点或读取 DEV 文件。
    dev = src / MAC_ACCESS_OUT
    if dev.resolve() != dev or (dev / '.aegis/build.lock').exists() or (dev / 'args.gn').is_symlink():
        raise ValueError('Mac 代理测试输出目录被重定向或正在使用')
    args = (BROWSER / 'args/aegis.gn').read_text(encoding='utf-8')
    args += '\naegis_access_product_channel = "debug"\nuse_siso = false\nv8_enable_memory_corruption_api = false\n'
    run([gn, 'gen', dev, '--args=' + args, '--check'], src, evidence / 'access-gn.log', src, minimum)
    run([ninja, '-C', dev, '-j', str(jobs), MAC_COORDINATOR], src, evidence / 'access-build.log', src, minimum)


def run_mac_coordinator(src, inputs, flags, path, filters, suite, minimum):
    if inputs is None:
        raise ValueError('缺少 Mac 代理原生测试输入，禁止回退到正式构建')
    dev = src / MAC_ACCESS_OUT
    binary = dev / MAC_COORDINATOR
    if binary.resolve() != binary:
        raise ValueError('Mac 代理测试程序不能重定向')
    binary_hash = sha256(binary)
    args_hash = sha256(dev / 'args.gn')
    # 日志、原始摘要可能带本机配置和命令行。只上传校验过的用例、状态和摘要哈希。
    private = Path(tempfile.mkdtemp(prefix='receipt-', dir=dev))
    raw = private / 'summary.json'
    # 核心启动时会重新读取配置。每次执行只使用本次的私有快照。
    hashes = mac_input_hashes(inputs)
    binding = private / 'inputs.json'
    with tempfile.TemporaryDirectory(dir=private) as tmp:
        snapshot = Path(tmp)
        for filename in MAC_ACCESS_FILES:
            target = snapshot / filename
            shutil.copyfile(inputs / filename, target)
            target.chmod(0o400)
        if mac_input_hashes(snapshot) != hashes:
            raise ValueError('准备 Mac 代理测试时输入发生变化')
        run([binary, *flags, '--aegis-access-dev-core-manifest=' + str(snapshot / 'core-manifest.json'),
             '--aegis-access-dev-node-config=' + str(snapshot / 'node.json'),
             '--test-launcher-summary-output=' + str(raw)], src, private / 'coordinator.log', src, minimum)
        if mac_input_hashes(snapshot) != hashes or mac_input_hashes(inputs) != hashes:
            raise ValueError('验收期间 Mac 代理测试输入发生变化')
    if sha256(binary) != binary_hash or sha256(dev / 'args.gn') != args_hash:
        raise ValueError('验收期间 Mac 代理测试程序或构建参数发生变化')
    summary = json.loads(raw.read_text(encoding='utf-8'))
    cases = checked_cases(summary, filters, suite)
    write_json(binding, {'nonce': os.urandom(16).hex(), 'sha256': hashes})
    results = {}
    for name in sorted(cases):
        attempt = summary['per_iteration_data'][0][name][0]
        results[name] = [{'status': attempt['status'], 'result_parts': [
            {'type': part['type']} for part in attempt.get('result_parts', [])]}]
    write_json(path, {'all_tests': sorted(cases), 'per_iteration_data': [results],
                      'build': MAC_ACCESS_OUT, 'binarySha256': binary_hash,
                      'argsSha256': args_hash, 'rawSummarySha256': sha256(raw),
                      'privateReceiptSha256': sha256(binding)})
    return cases


def run_filtered_tests(feature, name, src, out, evidence, minimum, *, prefix, suite, mac_inputs=None):
    filters = (feature['testFilters'] if 'testFilters' in feature
               else feature['testFiltersByPlatform'][RELEASE_PLATFORM[name]])
    directory = Path(tempfile.mkdtemp(prefix=prefix, dir=evidence))
    cases = set()
    summaries = {}
    flags = ['--gtest_filter=' + ':'.join(filters), '--no-proxy-server',
             '--test-launcher-jobs=1', '--test-launcher-retry-limit=0',
             '--test-launcher-test-part-results-limit=-1',
             '--test-launcher-total-shards=1', '--test-launcher-shard-index=0']
    for target in feature['nativeTargets']:
        path = directory / (target + '.json')
        if name == 'mac' and target == MAC_COORDINATOR:
            cases.update(run_mac_coordinator(src, mac_inputs, flags, path, filters, suite, minimum))
        else:
            binary = out / (target + ('.exe' if name == 'windows' else ''))
            run([binary, *flags, '--test-launcher-summary-output=' + str(path)],
                src, directory / (target + '.log'), src, minimum)
            cases.update(checked_cases(json.loads(path.read_text(encoding='utf-8')), filters, suite))
        summaries[target] = {'file': path.relative_to(evidence).as_posix(), 'sha256': sha256(path)}
    if any(not any(fnmatch.fnmatchcase(n, pattern) for n in cases) for pattern in filters):
        raise ValueError(suite + '功能清单中的测试过滤器未命中')
    return {'executed': len(cases), 'cases': sorted(cases), 'summaries': summaries}


def run_desktop_entry_tests(features, name, src, out, evidence, minimum, *, mac_inputs=None):
    by_id = {f['id']: f for f in features if RELEASE_PLATFORM[name] in f['platforms']}
    required = ['desktop-page-translation', 'kAegisPhishInterstitial']
    if name == 'mac':
        required.extend(['p01-two-hop-tls', 'mac-access-site-proxy-session'])
    elif name == 'windows':
        required.extend(['kAegisLegacyTaskPanel', 'windows-installer-progress'])
    return {
        key: run_filtered_tests(by_id[key], name, src, out, evidence, minimum,
                                prefix=key + '-', suite=by_id[key]['name'], mac_inputs=mac_inputs)
        for key in required
    }


def run_workspace_tests(feature, name, src, out, evidence, minimum):
    # 工作区共用浏览器工具开关，参数化原生用例只在桌面端编译。
    selection = {'nativeTargets': ['aegis_browser_unittests'],
                 'testFilters': feature['testFiltersByPlatform'][RELEASE_PLATFORM[name]]}
    return run_filtered_tests(selection, name, src, out, evidence, minimum,
                              prefix='workspace-', suite='本地工作区')


def run_gesture_tests(feature, name, src, out, evidence, minimum):
    report = run_filtered_tests(feature, name, src, out, evidence, minimum, prefix='gestures-', suite='手势')
    cases = set(report['cases'])
    pdf = {n for n in cases if fnmatch.fnmatchcase(n, '*AegisGesturePdfTest.*')}
    for prefix in {n.rpartition('/')[0] for n in pdf}:
        if not {prefix + '/0', prefix + '/1'} <= pdf:
            raise ValueError('PDF 手势缺少 GuestView 或 OOPIF 模式')
    if not pdf:
        raise ValueError('缺少 PDF 手势用例')
    return report


def command_argv(command, *, allow_path_lookup=True):
    if not isinstance(command, (list, tuple)) or not command:
        raise ValueError('命令参数必须是非空数组')
    if not all(isinstance(item, (str, os.PathLike)) for item in command):
        raise ValueError('命令参数必须是路径或字符串')
    executable = Path(command[0])
    if executable.is_absolute():
        resolved = executable.resolve(strict=True)
    elif allow_path_lookup:
        resolved = Path(system_tool(str(executable)))
    else:
        raise ValueError('验收命令必须使用绝对可执行文件路径')
    if not resolved.is_file() or not os.access(resolved, os.X_OK):
        raise ValueError('命令首项不是可执行文件：' + str(resolved))
    return [str(resolved), *(str(item) for item in command[1:])]


def windows_system_executable(name):
    system_root = os.environ.get('SystemRoot')
    if not system_root:
        raise RuntimeError('Windows 缺少 SystemRoot，无法安全定位系统工具')
    executable = (Path(system_root) / 'System32' / name).resolve(strict=True)
    if not executable.is_file():
        raise RuntimeError('Windows 系统工具不存在：' + str(executable))
    return str(executable)


def run(command, cwd, log, source, minimum, *, allow_path_lookup=True):
    argv = command_argv(command, allow_path_lookup=allow_path_lookup)
    with log.open('w', encoding='utf-8') as stream:
        options = {'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == 'nt' else {'start_new_session': True}
        process = subprocess.Popen(argv, cwd=cwd, stdout=stream, stderr=subprocess.STDOUT, shell=False, **options)
        started = time.monotonic()
        while process.poll() is None:
            if shutil.disk_usage(source).free < minimum * 1024**3 or time.monotonic() - started > 23 * 3600:
                if os.name == 'nt':
                    subprocess.run([windows_system_executable('taskkill.exe'), '/PID',
                                    str(process.pid), '/T', '/F'], check=False)
                else:
                    import signal
                    os.killpg(process.pid, signal.SIGTERM)
                    try:
                        process.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                process.wait()
                raise RuntimeError('空间不足或执行超时，已停止并保留全部文件')
            time.sleep(2)
        if process.returncode:
            raise RuntimeError(f'命令退出 {process.returncode}，见 {log.name}')


def mac_product_version(src, browser, previous=0):
    header = contract.sparkle.PRODUCT_HEADER
    current = (src / header).read_text()
    if current != (browser / "overlay" / header).read_text():
        raise ValueError("源码与产品 Mac 版本头不一致")
    version, number = contract.desktop_version(browser, current)
    contract.require_forward(version, number, previous, macos=True)
    return version, number


def build_version_floor(name, cached):
    number = cached.get('number', 0)
    if name == 'android':
        return number
    # 旧 Windows 计数器没有系列时，仍按原来的构建号下限核对。
    return cached.get('version', number if name == 'windows' else 0)


def check_mac_install_history(identity, cached, info):
    sparkle = contract.sparkle
    product, recorded = identity
    previous = cached.get('version')
    floor = (sparkle.install_serial(previous, cached.get('macInstallSerial')) if previous
             else cached.get('number', 0))
    built = info.get('AegisProductVersion')
    if built is not None:
        contract.require_forward(product, sparkle.product_parts(product)[-1], built, macos=True)
        built_bundle = sparkle.app_bundle_version(info)
        if info.get('CFBundleShortVersionString') == sparkle.short_version(built) and info.get('CFBundleVersion') != built_bundle:
            raise ValueError('现有 App 的 Mac 安装序号与 plist 不一致')
        floor = max(floor, sparkle.bundle_serial(built_bundle))
    serial = sparkle.install_serial(product, recorded)
    if serial <= floor:
        raise ValueError('本次 Mac 安装序号必须高于缓存和现有 App')
    return serial


def read_build_config(mac_upstream=False):
    config_path = os.environ.get('AEGIS_CI_CONFIG')
    if not config_path:
        raise ValueError('缺少构建机环境 AEGIS_CI_CONFIG，参见接入文档')
    config = json.loads(Path(config_path).read_text(encoding='utf-8'))
    if mac_upstream:
        root = os.environ.get('CHROMIUM_ROOT')
        if not root or Path(config['sourceRoot']).resolve() != (Path(root) / 'src').resolve():
            raise ValueError('Mac 验收配置的源码路径与本次上游准备目录不一致')
        command_argv(config.get('acceptanceCommand'), allow_path_lookup=False)
    return config


def build(name, evidence, *, mac_upstream=False):
    evidence.mkdir(parents=True, exist_ok=True)
    run_id = f"{os.environ.get('GITHUB_RUN_ID', 'local')}-{os.environ.get('GITHUB_RUN_ATTEMPT', '1')}"
    result = {'platform': name, 'runId': run_id, 'startedAt': now(), 'status': 'preflight',
              'productCommit': os.environ.get('GITHUB_SHA'), 'releaseReady': False, 'installed': False, 'runtimeAcceptance': 'pending'}
    state = evidence / 'result.json'
    write_json(state, result)
    try:
        if mac_upstream and name != 'mac':
            raise ValueError('独立 Mac 验收只接受 mac 平台')
        config = read_build_config(mac_upstream)
        if product_status(ROOT):
            raise ValueError('产品仓库存在未提交改动，不能绑定发行基线')
        product_commit = git(ROOT, 'rev-parse', 'HEAD')
        if os.environ.get('GITHUB_SHA', product_commit) != product_commit:
            raise ValueError('运行提交与产品仓库不一致')
        features, feature_hash = contract.load(BROWSER, enforce_history=True)
        result.update(productCommit=product_commit, featureContractSha256=feature_hash)
        _, host, arch, args_name, out_name = PLATFORMS[name]
        if platform.system() != host or platform.machine().lower() not in arch:
            raise ValueError(f'{name} 构建机系统或架构不匹配')
        src = Path(config['sourceRoot']).resolve(strict=True)
        mac_inputs = mac_access_inputs(config, src, evidence) if name == 'mac' else None
        if not (src / 'BUILD.gn').is_file() or not (src.parent / '.gclient').is_file():
            raise ValueError('需要独立、已同步依赖的 Chromium 候选源码')
        report = json.loads((evidence / ('mac/latest.json' if mac_upstream else 'upstream/latest.json')).read_text())
        pin, patches = candidate_pin(name, report)
        minimum = max(30, int(config.get('minFreeGiB', 100)))
        if shutil.disk_usage(src).free < minimum * 1024**3:
            raise ValueError('可用空间不足；不会自动清理源码、缓存或旧产物')
        if (src / 'out' / out_name / '.aegis/build.lock').exists():
            raise ValueError('本地构建仍占用固定输出目录，禁止并行编译')
        lock = src.parent / '.aegis-ci-lock'
        lock.mkdir()  # 已存在时停止，不删除其他运行留下的锁。
        try:
            apply_if_base(src, pin['commit'], patches, evidence / 'chromium-patches.log')
            source_tree = verify_tree(src, pin['commit'], patches)
            v8_base = git(src, 'rev-parse', pin['commit'] + ':v8')
            apply_if_base(src / 'v8', v8_base, patches / 'v8', evidence / 'v8-patches.log')
            v8_tree = verify_tree(src / 'v8', v8_base, patches / 'v8')
            out = src / 'out' / out_name
            out.mkdir(parents=True, exist_ok=True)
            tracking = out / '.aegis-ci'
            tracking.mkdir(exist_ok=True)
            counter = tracking / 'build-number.json'
            cached = json.loads(counter.read_text()) if counter.exists() else {}
            previous = build_version_floor(name, cached)
            app_info = out / 'Aegis Browser.app/Contents/Info.plist'
            if mac_upstream:
                version, number = mac_product_version(src, BROWSER, previous)
            else:
                version, number = contract.validate_version(src, BROWSER, previous, enforce_history=True, platform=name)
            record = {'number': number, 'version': version, 'runId': run_id}
            if name == 'mac':
                identity = contract.sparkle.read_product((src / contract.sparkle.PRODUCT_HEADER).read_text())
                info = plistlib.loads(app_info.read_bytes()) if app_info.exists() else {}
                record['macInstallSerial'] = check_mac_install_history(identity, cached, info)
            write_json(counter, record)
            result.update(chromium=pin, sourceHead=git(src, 'rev-parse', 'HEAD'), sourceTree=source_tree,
                          v8Tree=v8_tree, productVersion=version, status='building')
            write_json(state, result)
            baseline = {'productCommit': product_commit, 'productVersion': version,
                        'sourceTree': source_tree, 'v8Tree': v8_tree,
                        'platform': RELEASE_PLATFORM[name], 'nativeTargets': build_targets(name, features['features']),
                        'featureContractSha256': feature_hash, 'features': features['features']}
            write_json(evidence / 'feature-baseline.json', baseline)
            args_file = out / 'args.gn'
            old_args = args_file.read_bytes() if args_file.exists() else None
            try:
                gn_args = (BROWSER / 'args' / args_name).read_text()
                gn_args = re.sub(r'^use_siso\s*=.*$', '', gn_args, flags=re.M)
                args_file.write_text(gn_args + '\nuse_siso = false\nv8_enable_memory_corruption_api = false\n', encoding='utf-8')
                gn = src / 'buildtools' / {'mac': 'mac', 'windows': 'win', 'android': 'linux64'}[name] / ('gn.exe' if name == 'windows' else 'gn')
                ninja = src / 'third_party/ninja' / ('ninja.exe' if name == 'windows' else 'ninja')
                targets = baseline['nativeTargets']
                if name == 'windows':
                    run([sys.executable, '-B', BROWSER / 'scripts/bootstrap-torrent-deps.py',
                         '--root', src / 'third_party/aegis_libtorrent'],
                        src, evidence / 'torrent-dependencies.log', src, minimum)
                if name == 'android':
                    # 与 APK 构建共用固定架构和已锁定版本的原生库，GN 只消费本轮输出。
                    vault = out / 'aegis-link-vault'
                    os.environ['AEGIS_LINK_ANDROID_VAULT_DIR'] = str(vault)
                    run([sys.executable, '-B', BROWSER / 'scripts/build-android-vault.py', 'arm64', vault],
                        src, evidence / 'android-vault.log', src, minimum)
                    run(['/bin/bash', BROWSER / 'scripts/build-android-torrent.sh', out],
                        src, evidence / 'android-torrent.log', src, minimum)
                    run(['/bin/bash', BROWSER / 'scripts/build-android-access-core.sh', src, out],
                        src, evidence / 'android-access-core.log', src, minimum)
                run([gn, 'gen', out, '--check'], src, evidence / 'gn.log', src, minimum)
                jobs = max(1, int(config.get('jobs', 6)))
                run([ninja, '-C', out, '-j', str(jobs), *targets], src, evidence / 'build.log', src, minimum)
                if name == 'mac':
                    build_mac_coordinator(src, gn, ninja, jobs, evidence, minimum)
                result['build'] = 'passed'
                product = out / {'windows': 'resources.pak', 'mac': 'Aegis Browser.app',
                                 'android': 'apks/ChromePublic.apk'}[name]
                run([sys.executable, '-B', BROWSER / 'scripts/verify-file-viewer-resources.py',
                     '--product', '--src', src, '--out', out, product],
                    src, evidence / 'product-resources.log', src, minimum)
                if name != 'android':
                    for target in (*targets[1:3], 'aegis_torrent_unittests'):
                        binary = out / (target + ('.exe' if name == 'windows' else ''))
                        args = [binary, '--test-launcher-jobs=2', '--test-launcher-print-test-stdio=always']
                        if target == 'aegis_torrent_unittests':
                            report = Path(tempfile.mkdtemp(prefix='torrent-', dir=evidence)) / 'summary.json'
                            args += ['--test-launcher-retry-limit=0', '--test-launcher-summary-output=' + str(report)]
                        run(args, src, evidence / (target + '.log'), src, minimum)
                        if target == 'aegis_torrent_unittests':
                            result['torrentCases'] = torrent_cases(json.loads(report.read_text(encoding='utf-8')))
                    link = next(f for f in baseline['features'] if f['id'] == 'aegis-link-desktop-sync')
                    result['linkTests'] = run_filtered_tests(
                        link, name, src, out, evidence, minimum, prefix='link-', suite='账号同步')
                    workspace = next(f for f in baseline['features'] if f['id'] == 'kAegisAgentBrowserTools')
                    result['workspaceTests'] = run_workspace_tests(workspace, name, src, out, evidence, minimum)
                    assistant = next(f for f in baseline['features'] if f['id'] == 'desktop-assistant-workpage')
                    result['assistantTests'] = run_filtered_tests(
                        assistant, name, src, out, evidence, minimum, prefix='assistant-', suite='助手工作页')
                    result['desktopEntryTests'] = run_desktop_entry_tests(
                        baseline['features'], name, src, out, evidence, minimum, mac_inputs=mac_inputs)
                    gesture = next(f for f in baseline['features'] if f['id'] == 'MouseGestures')
                    result['gestureTests'] = run_gesture_tests(gesture, name, src, out, evidence, minimum)
                    result['nativeTests'] = 'passed'
                else:
                    result['nativeTests'] = 'pending_device_execution'
                artifact = evidence / ('candidate.zip' if name == 'mac' else 'candidate.exe' if name == 'windows' else 'candidate.apk')
                if name == 'mac':
                    app = out / 'Aegis Browser.app'
                    contract.sparkle.verify_product(plistlib.loads(app_info.read_bytes()), *identity)
                    if mac_upstream:
                        # 候选只做本地临时签名，正式签名在受保护发布任务进行。
                        spec = importlib.util.spec_from_file_location('macos_dmg', ROOT / 'scripts/release/macos-dmg.py')
                        dmg = importlib.util.module_from_spec(spec)
                        spec.loader.exec_module(dmg)
                        for index, command in enumerate(dmg.sign_plan(app, '-')):
                            run(command, src, evidence / f'candidate-sign-{index}.log', src, minimum)
                    else:
                        run(['bash', BROWSER / 'scripts/sign-chromium-app.sh', app, out], src, evidence / 'gcsa-sign.log', src, minimum)
                    run(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', app, artifact], src, evidence / 'package.log', src, minimum)
                else:
                    built = out / ('mini_installer.exe' if name == 'windows' else 'apks/ChromePublic.apk')
                    if name == 'windows':
                        run([sys.executable, '-B', src / 'chrome/tools/build/win/aegis_assistant.py', out],
                            src, evidence / 'assistant-package.log', src, minimum)
                        result.update(packageKind='browser-with-assistant', assistantRuntimeIncluded=True)
                    shutil.copy2(built, artifact)
                result.update(artifact=artifact.name, artifactSha256=sha256(artifact), status='runtime_pending')
                write_json(state, result)
                accepted = collect_runtime_receipt(config.get('acceptanceCommand'), artifact, src, out,
                                                   evidence, minimum, result, baseline, features)
                if git(ROOT, 'rev-parse', 'HEAD') != product_commit or product_status(ROOT):
                    raise ValueError('验收期间产品提交或文件发生变化')
                for checkout, expected in [(src, source_tree), (src / 'v8', v8_tree)]:
                    if (git(checkout, 'rev-parse', 'HEAD^{tree}') != expected
                            or git(checkout, 'status', '--porcelain', '--ignore-submodules=all')):
                        raise ValueError('验收期间Chromium或V8源码发生变化')
                write_json(evidence / 'acceptance.json', accepted)
                result.update(status='candidate_validated', nativeTests='passed', runtimeAcceptance='passed')
            finally:
                if old_args is None:
                    args_file.unlink(missing_ok=True)
                else:
                    args_file.write_bytes(old_args)
        finally:
            lock.rmdir()
    except Exception as error:
        result.update(status='failed', error=str(error))
        raise
    finally:
        result['finishedAt'] = now()
        write_json(state, result)


def summary(evidence):
    lines = ['# Chromium 候选证据', '']
    upstream = evidence / 'upstream/latest.json'
    if upstream.exists():
        report = json.loads(upstream.read_text())
        lines += [f"官方采集：{report.get('status')}；错误：{len(report.get('errors', []))}", '']
        for name, pin in report.get('candidates', {}).items():
            lines.append(f"- {name}：{pin['version']}（{pin['commit']}）")
        for entry in report.get('unresolvedExploited', []):
            lines.append('- 尚未验证安装修复：' + ', '.join(entry['cves']))
    state = evidence / 'result.json'
    if state.exists():
        result = json.loads(state.read_text())
        lines += ['', f"平台：{result['platform']}；阶段：{result['status']}",
                  f"实际运行验收：{result['runtimeAcceptance']}；正式发布：未执行。"]
        if result.get('error'):
            lines.append('失败原因：' + result['error'])
    text = '\n'.join(lines) + '\n'
    evidence.mkdir(parents=True, exist_ok=True)
    (evidence / 'summary.md').write_text(text, encoding='utf-8')
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as output:
            output.write(text)
    print(text)


def candidate_matrix(env):
    """Route dedicated builds by configuration, never by dispatch input."""
    if env.get('GITHUB_REPOSITORY') != 'gcsagroup/aegis-browser' or env.get('AEGIS_BUILD_RUNNERS_READY') != 'true':
        return []
    targets = [('mac', 'macOS', 'ARM64'), ('windows', 'Windows', 'X64'), ('android', 'Linux', 'X64')]
    reserved = {'self-hosted', 'aegis-upstream', 'linux', 'macos', 'windows', 'x86', 'x64', 'arm', 'arm64'}
    matrix = []
    for platform_name, system, arch in targets:
        labels = ['self-hosted', system, arch, 'aegis-upstream']
        if platform_name != 'mac':
            key = 'AEGIS_' + platform_name.upper() + '_CANDIDATE_RUNNER'
            label = env.get(key, '')
            if not label:
                continue
            if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', label) or label in reserved:
                raise ValueError('Invalid dedicated runner label in ' + key)
            labels.append(label)
        matrix.append({'platform': platform_name, 'labels': labels})
    return matrix


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['build', 'summary', 'check-mac-config', 'plan'])
    parser.add_argument('--platform', choices=PLATFORMS)
    parser.add_argument('--mac-upstream', action='store_true')
    parser.add_argument('--evidence', type=Path, required=True)
    options = parser.parse_args()
    if options.command == 'plan':
        include = candidate_matrix(os.environ)
        skipped = sorted(set(PLATFORMS) - {entry['platform'] for entry in include})
        print('matrix=' + json.dumps({'include': include}, separators=(',', ':')))
        print('enabled=' + str(bool(include)).lower())
        print('skipped=' + ', '.join(skipped))
    elif options.command == 'check-mac-config':
        config = read_build_config(mac_upstream=True)
        mac_access_inputs(config, Path(config['sourceRoot']), options.evidence)
    elif options.command == 'build':
        if not options.platform:
            parser.error('build 需要 --platform')
        build(options.platform, options.evidence.resolve(), mac_upstream=options.mac_upstream)
    else:
        summary(options.evidence.resolve())


if __name__ == '__main__':
    main()
