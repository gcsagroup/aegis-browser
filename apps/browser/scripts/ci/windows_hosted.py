#!/usr/bin/env python3
"""一次性 Windows 托管构建：固定基线、完整编译及原生测试，保留失败证据。"""
import argparse
import base64
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time

import candidate

ROOT = candidate.ROOT
BROWSER = candidate.BROWSER
DEPOT_COMMIT = '2fd34a8813b6f34336aad40976cc4223768177f8'
SDK_VERSION = json.loads(Path(__file__).with_name('windows_sdk.json').read_text())['version']
CHROMIUM_URL = 'https://chromium.googlesource.com/chromium/src.git'
# 稀疏检出也会读取根目录的属性文件，提前校验可避免检出时再向远端取对象。
PREFLIGHT_PATHS = ('.gitattributes', 'DEPS', 'build/toolchain/win/setup_toolchain.py',
                   'build/action_helpers.py', 'build/gn_helpers.py',
                   'chrome/installer/mini_installer/chrome.release')
TORRENT_TESTS = 'aegis_torrent_unittests'
TORRENT_BROWSER_CASES = frozenset(['AegisTorrentWinBrowserTest.SandboxedDownloads'])
ACCESS_CORE_TESTS = 'access_local_core_manager_unittests'
ACCESS_CORE_CASES = frozenset([
    'AccessCoreLogWindowsTest.KeepsPrivateAndRegularHistorySeparate',
    'AccessCoreLogWindowsTest.ClearFencesAlreadyQueuedPipeBytes',
    'AccessCoreLogWindowsTest.FirstExportFromCleanProfileCreatesArchive',
    'AccessLogExportDialogWindowsTest.KeepsDefaultsAndRegistersOverwriteEvents',
    'AccessLogExportDialogWindowsTest.RefusesExistingDestinationAndPreservesFile',
    'AccessLogExportDialogWindowsTest.FreshSelectionCanFinishAfterRefusedOverwrite',
    'AccessLocalCoreWinInputTest.BuildControlsLocalBinding',
    'AccessLocalCoreWinTest.WrongPinCannotLaunchOrPublish',
    # 验收必须包含真实套接字及父进程环境隔离，避免新增用例被执行清单遗漏。
    'AccessLocalCoreWinTest.NetworkEnvironmentRejectsParentSecretsAndOverrides',
    'AccessLocalCoreWinTest.StopCleansProcessTreeAndPrivateConfig',
    'AccessLocalCoreWinTest.SessionEndingCleansWithoutUiReplies',
])
ENHANCEMENT_CASES = frozenset('EnhancementBrowserTest.' + name for name in [
    'EarlyRulesIsolationStorageAndRevocation',
    'TrialDoesNotPersistAndPrivateProfileStartsEmpty',
    'CrossProcessFramesAreMatchedIndividually',
    # 阅读器源码响应是原生用例，托管试运行必须收到它的成功回执。
    'MarkdownReaderSourceResponses',
    'MarkdownFirstBrowserOpenRendersWithoutReload',
    'MarkdownFirstLocalLinkRendersWithoutReload',
    'MarkdownFirstFileDropRendersWithoutReload',
    'MarkdownUntrustedFrameRendersAndBlocksExecutableHTML',
    'LocalFilePreviewUsesUntrustedFrame',
    'LocalOfficeFileOpensViewerInsteadOfDownloading',
    'FilePreviewGrantRequiresOwningTabAndDocument',
    'FileDropFromWebsiteAndPreviewKeepsSystemOriginal',
])
ROUTING_CASES = {
    'access_service_coordinator_unittests':
        'AccessSiteProxyProductTest.DualSelectionReleasesPaidOnlyAfterCommittedLocalOff',
    'access_network_context_transport_unittests':
        'AccessPrivatePublicationTest.AccountSitesCoexistWithPrivateLocalSelection',
}
# These existing Native tests cover the migrated task/renderer boundary without
# cloud credentials or a model fixture. Missing/skipped cases must fail the gate.
ASSISTANT_NATIVE_CASES = frozenset([
    'AssistantWorkspaceUiLifecycleBrowserTest.QueuedStartCannotRestoreEndedControl',
    'AssistantWorkspaceUiLifecycleBrowserTest.QueuedMoveCannotRestoreEndedControl',
    'AssistantWorkspaceUiLifecycleBrowserTest.QueuedClickCannotRestoreEndedControl',
    'AssistantWorkspaceBrowserTest.WorkspaceHoverCannotDispatchAfterHumanTakeoverOrEnd',
    'AssistantWorkspaceBrowserTest.WorkspaceNoActorTakeoverCanEndWithoutRevivingLateDone',
    'AssistantWorkspaceBrowserTest.SettledHumanCompletionRetiresWithoutDoneAndRequiresFreshNextRequest',
    'AssistantWorkspaceBrowserTest.InFlightHistoryCommitThenGetRetainsExactActor',
    'AssistantWorkspaceBrowserTest.InFlightHistoryCommitCannotCarryActorAcrossOrigins',
    'AssistantDurationBrowserTest.BackgroundSearchUsesExactValueWithoutTakingFocus',
    'AssistantDurationBrowserTest.BackgroundTextDoesNotReplaceAChangedField',
    'AssistantAttributedPopupBrowserTest.ActorWindowOpenCreatesExactRendererChildDespiteSameUrlTab',
    'AssistantAttributedPopupBrowserTest.ActorWindowOpenChildLosesAuthorityOnCancelDuringInsertion',
])
ASSISTANT_CONTENT_TESTS = 'assistant_content_tests'
ASSISTANT_CONTENT_SOURCE = 'components/optimization_guide/content/browser/page_content_proto_util_unittest.cc'
TARGETS = ['chrome', 'mini_installer', 'aegis_browser_unittests',
           ACCESS_CORE_TESTS, TORRENT_TESTS, *ROUTING_CASES, 'browser_tests',
           'assistant_page_text_tests', 'assistant_action_browsertests', ASSISTANT_CONTENT_TESTS]


class Runner:
    def __init__(self, evidence, volume, minutes=210, minimum_gib=60):
        self.evidence = evidence
        self.volume = volume
        self.deadline = time.monotonic() + minutes * 60
        self.minimum = minimum_gib * 1024**3

    def run(self, label, command, cwd, env=None):
        if time.monotonic() >= self.deadline:
            raise TimeoutError('本次构建时限已到')
        if shutil.disk_usage(self.volume).free < self.minimum:
            raise RuntimeError('剩余空间不足，保留现场并停止')
        print(f'阶段：{label}', flush=True)
        with (self.evidence / (label + '.log')).open('w', encoding='utf-8') as log:
            options = ({'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP}
                       if os.name == 'nt' else {'start_new_session': True})
            # 只有构建机原生 Git 允许按名称定位。工具链及产物均使用调用方选定的绝对路径，
            # 不从源码工作目录查找程序。参数来自固定构建步骤，独立传递，不接受外部命令文本。
            if command and command[0] == 'git':
                command = [candidate.git_executable(), *command[1:]]
            argv = candidate.command_argv(command, allow_path_lookup=False)
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
            process = subprocess.Popen(argv, cwd=cwd, env=env, shell=False,  # nosec B603
                                       stdout=log, stderr=subprocess.STDOUT, **options)
            last_progress = time.monotonic()
            try:
                while process.poll() is None:
                    if time.monotonic() >= self.deadline:
                        raise TimeoutError('本次构建时限已到')
                    if shutil.disk_usage(self.volume).free < self.minimum:
                        raise RuntimeError('剩余空间不足，保留现场并停止')
                    if time.monotonic() - last_progress >= 30:
                        candidate.write_json(self.evidence / 'heartbeat.json', {
                            'stage': label, 'pid': process.pid, 'checkedAt': candidate.now(),
                            'freeBytes': shutil.disk_usage(self.volume).free})
                        with (self.evidence / (label + '.log')).open('rb') as tail:
                            tail.seek(max(0, tail.seek(0, 2) - 1024))
                            lines = tail.read().decode('utf-8', errors='replace').splitlines()
                            print(f'{label}：' + (lines[-1] if lines else '执行中'), flush=True)
                        last_progress = time.monotonic()
                    time.sleep(0.2)
            finally:
                if process.poll() is None:
                    original_error = sys.exception()
                    try:
                        try:
                            if os.name == 'nt':
                                subprocess.run([candidate.windows_system_executable('taskkill.exe'),
                                                '/PID', str(process.pid), '/T', '/F'],
                                               check=True, timeout=10)
                            else:
                                os.killpg(process.pid, signal.SIGKILL)
                        finally:
                            # 进程树清理失败时仍回收主进程，避免无限等待。
                            if process.poll() is None:
                                process.kill()
                            process.wait(timeout=10)
                    except Exception as cleanup_error:
                        if original_error is None:
                            raise
                        # 清理错误只作附注，保留先发生的超时或磁盘错误。
                        original_error.add_note(f'{label} 清理异常：{cleanup_error}')
            if process.returncode:
                tail = (self.evidence / (label + '.log')).read_text(errors='replace')[-5000:]
                print(tail, flush=True)
                raise RuntimeError(f'{label} 退出码 {process.returncode}，详见日志')


def patch_checkout(runner, source, base, patches, label):
    if candidate.git(source, 'rev-parse', 'HEAD') != base:
        raise ValueError('源码不是固定基线，拒绝覆盖')
    if candidate.git(source, 'status', '--porcelain', '--ignore-submodules=all'):
        raise ValueError('源码有改动，拒绝覆盖')
    for index, name in enumerate(candidate.series(patches)):
        runner.run(f'{label}-{index:03d}', ['git', '-C', source, 'apply', '--index',
                   '--whitespace=nowarn', patches / name], source)
    runner.run(label + '-commit', ['git', '-C', source, '-c', 'user.name=Aegis CI',
               '-c', 'user.email=aegis-ci@users.noreply.github.com', 'commit',
               '-m', '应用本次审核分支的完整补丁'], source)
    return candidate.verify_tree(source, base, patches)


def declared_gtest_cases(path):
    source = path.read_text(encoding='utf-8')
    cases = {suite + '.' + name for suite, name in re.findall(
        r'TEST(?:_F)?\(\s*(\w+)\s*,\s*(\w+)\s*\)', source)}
    if not cases:
        raise ValueError('测试清单为空，不能标记通过')
    return cases


def assistant_content_cases(path):
    source = path.read_text(encoding='utf-8')
    parameters = {
        'PageContentProtoUtilTestIframeSilentFail': 2,
        'PageContentProtoUtilAutofillRedactionTest': 4,
    }
    declared = re.findall(r'^\s*TEST_P\(\s*(\w+)\s*,\s*(\w+)\s*\)', source, re.MULTILINE)
    instances = re.findall(r'^\s*INSTANTIATE_TEST_SUITE_P\(\s*(\w+)\s*,\s*(\w+)\s*,',
                           source, re.MULTILINE)
    # Both suites use the pinned All prefix and GoogleTest's numbered suffix.
    # Changes to the parameter values or suite wiring must also update this gate.
    if ({suite for suite, _ in declared} != parameters.keys()
            or sorted(instances) != sorted(('All', suite) for suite in parameters)):
        raise ValueError('Content 参数化测试声明与验收清单不匹配')
    return declared_gtest_cases(path) | {
        f'All/{suite}.{name}/{index}'
        for suite, name in declared
        for index in range(parameters[suite])
    }


def check_test_summary(path, expected=None):
    data = json.loads(path.read_text(encoding='utf-8'))
    tests = data.get('per_iteration_data', [])
    if not tests or any(not iteration for iteration in tests):
        raise ValueError('测试摘要为空，不能标记通过')
    for iteration in tests:
        if expected is not None and iteration.keys() != expected:
            raise ValueError('实际测试清单不匹配')
        if any(not runs or any(run.get('status') != 'SUCCESS' for run in runs)
               for runs in iteration.values()):
            raise ValueError('测试包含失败或跳过项')
    return len(tests[0])


def check_plain_gtest_summary(path, expected):
    """Reuse the repository's strict validator for GoogleTest's native JSON."""
    if not expected:
        raise ValueError('测试清单为空，不能标记通过')
    spec = importlib.util.spec_from_file_location(
        'windows_installer_fixture', BROWSER / 'scripts/windows-installer-fixture.py')
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    fixture.validate_results(json.loads(path.read_text(encoding='utf-8')), expected)
    return len(expected)


def prepare_depot(runner, work):
    """全新机器先初始化固定版本的工具，再验证 gclient 实际使用的入口。"""
    depot = work / 'depot_tools'
    env = dict(os.environ, DEPOT_TOOLS_UPDATE='0', DEPOT_TOOLS_WIN_TOOLCHAIN='0',
               PYTHONUTF8='1', PYTHONIOENCODING='utf-8')
    env['PATH'] = str(depot) + os.pathsep + env['PATH']
    for key, value in [('core.autocrlf', 'false'), ('core.longpaths', 'true')]:
        runner.run('git-' + key, ['git', 'config', '--global', key, value], work, env)
    runner.run('depot-init', ['git', 'init', depot], work, env)
    runner.run('depot-fetch', ['git', '-C', depot, 'fetch', '--depth=1',
               'https://chromium.googlesource.com/chromium/tools/depot_tools.git', DEPOT_COMMIT], work, env)
    runner.run('depot-checkout', ['git', '-C', depot, 'checkout', '--detach', 'FETCH_HEAD'], work, env)
    cmd = [candidate.windows_system_executable('cmd.exe'), '/d', '/c']
    # 禁止自动升级不等于跳过首次初始化；此官方入口生成 git.bat / python3.bat。
    runner.run('depot-bootstrap', [*cmd, depot / 'bootstrap/win_tools.bat'], work, env)
    if candidate.git(depot, 'rev-parse', 'HEAD') != DEPOT_COMMIT:
        raise ValueError('初始化改变了 depot_tools 固定提交')
    require_depot_wrappers(depot)
    runner.run('depot-python', [*cmd, depot / 'python3.bat', '--version'], work, env)
    # 与 gclient.py 同目录，确保 vpython 加载官方 vpython.toml，避免默认旧 Python。
    probe = depot / 'aegis_probe_entry.py'
    probe.write_text(
        'import subprocess, sys\n'
        'print(sys.version, flush=True)\n'
        'import git_cache\n'
        'assert git_cache.Mirror.git_exe == "git.bat"\n'
        'subprocess.run([git_cache.Mirror.git_exe, "--version"], check=True)\n'
        'result = subprocess.run([git_cache.Mirror.git_exe, "config", "--type", '
        '"path", "cache.cachepath"])\n'
        'assert result.returncode in (0, 1), result.returncode\n'
        'print("gclient Git subprocess entry passed", flush=True)\n', encoding='utf-8')
    runner.run('depot-git-entry', [*cmd, depot / 'vpython3.bat', probe], work, env)
    runner.run('depot-gclient', [*cmd, depot / 'gclient.bat', '--version'], work, env)
    return depot, env


def require_depot_wrappers(depot):
    for name in ['git.bat', 'python3.bat', 'vpython3.bat', 'gclient.bat']:
        if not (depot / name).is_file():
            raise ValueError('depot_tools 初始化缺少入口：' + name)


def sdk_files():
    files = [f'Include/{SDK_VERSION}/{name}' for name in
             ['um/windows.h', 'um/dcomp.h', 'shared/sdkddkver.h', 'ucrt/stdio.h', 'winrt/windows.foundation.h']]
    for cpu in ['x64', 'x86']:
        files.extend([f'Lib/{SDK_VERSION}/um/{cpu}/kernel32.lib',
                      f'Lib/{SDK_VERSION}/ucrt/{cpu}/ucrt.lib',
                      f'bin/{SDK_VERSION}/{cpu}/rc.exe', f'bin/{SDK_VERSION}/{cpu}/midl.exe'])
    return files


def require_sdk(sdk):
    missing = [name for name in sdk_files() if not (sdk / name).is_file()]
    if missing:
        raise ValueError('指定 Windows SDK 不完整：' + ', '.join(missing))


def check_cpp_entry(runner, work, env):
    sdk = Path(os.environ['ProgramFiles(x86)']) / 'Windows Kits/10'
    require_sdk(sdk)
    vswhere = Path(os.environ['ProgramFiles(x86)']) / 'Microsoft Visual Studio/Installer/vswhere.exe'
    vs = env.get('GYP_MSVS_OVERRIDE_PATH') or subprocess.check_output([
        str(vswhere), '-latest', '-products', '*', '-version', '[18.0,19.0)',
        '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        'Microsoft.VisualStudio.Component.VC.ATLMFC', '-property', 'installationPath'], text=True).strip()
    if not vs:
        raise ValueError('缺少 VS2026 C++ 与 ATL/MFC 工具链')
    env.update(GYP_MSVS_OVERRIDE_PATH=vs, vs2026_install=vs)
    (work / 'probe.cpp').write_text('#include <windows.h>\n#include <atlbase.h>\n'
                                  'static_assert(sizeof(void*) * 8 == PROBE_BITS, "架构不匹配");\n'
                                  'int main() { return GetCurrentProcessId() == 0; }\n', encoding='utf-8')
    for cpu, target in [('x64', 'amd64'), ('x86', 'amd64_x86')]:
        command = work / ('probe_cpp_' + cpu + '.cmd')
        command.write_text('@echo off\r\ncall "' + vs +
                           '\\VC\\Auxiliary\\Build\\vcvarsall.bat" ' + target + ' ' + SDK_VERSION + '\r\n'
                           'if errorlevel 1 exit /b %errorlevel%\r\n'
                           'if not "%WindowsSDKVersion%"=="' + SDK_VERSION + '\\" exit /b 2\r\n'
                           'echo WindowsSDKVersion=%WindowsSDKVersion%\r\n'
                           'cl.exe /nologo /EHsc /utf-8 /DPROBE_BITS=' + ('64' if cpu == 'x64' else '32') + ' probe.cpp /Fo:probe-' + cpu + '.obj /Fe:probe-' + cpu + '.exe\r\n'
                           'if errorlevel 1 exit /b %errorlevel%\r\nprobe-' + cpu + '.exe\r\n',
                           encoding='utf-8', newline='')
        runner.run('cpp-toolchain-' + cpu, [candidate.windows_system_executable('cmd.exe'),
                   '/d', '/c', command], work, env)
    candidate.write_json(runner.evidence / 'sdk-result.json', {
        'status': 'passed', 'sdkVersion': SDK_VERSION, 'architectures': ['x64', 'x86'],
        'checkedFiles': sdk_files(), 'visualStudio': vs})


def check_chromium_toolchain(runner, source, work, env):
    script = source / 'build/toolchain/win/setup_toolchain.py'
    actual = re.search(r"SDK_VERSION = ['\"]([^'\"]+)", script.read_text()).group(1)
    if actual != SDK_VERSION:
        raise ValueError('安装 SDK 与固定 Chromium 源码要求不一致')
    sdk = Path(os.environ['ProgramFiles(x86)']) / 'Windows Kits/10'
    runtime = str(Path(os.environ['SystemRoot']) / 'System32')
    for cpu in ['x64', 'x86']:
        block = runner.evidence / ('environment.' + cpu)
        runner.run('chromium-toolchain-' + cpu, [sys.executable, script,
                   env['GYP_MSVS_OVERRIDE_PATH'], sdk, runtime, 'win', cpu, block], work, env)
        data = block.read_text(encoding='utf-8')
        if SDK_VERSION not in data or 'INCLUDE=' not in data or 'LIB=' not in data:
            raise ValueError('Chromium 工具链环境缺少指定 SDK 或编译链接变量')
    candidate.write_json(runner.evidence / 'chromium-toolchain-result.json', {
        'status': 'passed', 'sdkVersion': SDK_VERSION, 'architectures': ['x64', 'x86'],
        'scriptSha256': candidate.sha256(script)})


def preload_preflight_blobs(source, base, env, evidence):
    """Gitiles 与 Git 使用同一官方源码，先按提交的对象 ID 校验，再交给 Git 正常检出。"""
    if not re.fullmatch('[0-9a-f]{40}', base) or candidate.git(
            source, 'rev-parse', 'FETCH_HEAD^{commit}', env=env) != base:
        raise ValueError('预检获取的源码标签与固定提交不一致')
    inputs = {}
    with tempfile.TemporaryDirectory(dir=source.parent) as tmp:
        blob = Path(tmp) / 'blob'
        for path in PREFLIGHT_PATHS:
            expected = candidate.git(source, 'rev-parse', f'{base}:{path}', env=env)
            conn = http.client.HTTPSConnection('chromium.googlesource.com', timeout=15)
            try:
                conn.request('GET', f'/chromium/src/+/{base}/{path}?format=TEXT')
                response = conn.getresponse()
                if response.status != 200:
                    inputs[path] = {'gitFallback': True, 'httpStatus': response.status}
                    continue
                encoded = response.read(4 * 1024**2 + 1)
            except (OSError, http.client.HTTPException) as error:
                inputs[path] = {'gitFallback': True, 'networkError': type(error).__name__}
                continue
            finally:
                conn.close()
            if len(encoded) > 4 * 1024**2:
                raise ValueError('官方预检文件超出读取上限：' + path)
            data = base64.b64decode(b''.join(encoded.split()), validate=True)
            blob.write_bytes(data)
            if candidate.git(source, 'hash-object', '--no-filters', blob, env=env) != expected:
                raise ValueError('官方预检文件与固定 Git 对象不匹配：' + path)
            stored = candidate.git(source, 'hash-object', '-w', '--no-filters', blob, env=env)
            if stored != expected:
                raise ValueError('Git 预检对象写入校验失败：' + path)
            inputs[path] = {'blob': stored, 'sha256': hashlib.sha256(data).hexdigest()}
    candidate.write_json(evidence / 'source-prefetch.json', {'commit': base, 'inputs': inputs})


def checkout_source(runner, work, env, url, revision, base, sparse=False):
    """保留固定版本和 origin，让随后 gclient 接管已有源码仓库。"""
    source = work / 'src'
    runner.run('source-init', ['git', 'init', source], work, env)
    runner.run('source-origin', ['git', '-C', source, 'remote', 'add', 'origin', url], work, env)
    fetch_options = ['--filter=blob:none'] if sparse else []
    runner.run('source-fetch', ['git', '-C', source, 'fetch', '--depth=1',
               *fetch_options, 'origin', revision], work, env)
    if sparse:
        # 免费机器检出真实 DEPS 和工具链入口；完整依赖由付费机器验证。
        runner.run('source-sparse', ['git', '-C', source, 'sparse-checkout', 'set',
                   '--no-cone', *('/' + path for path in PREFLIGHT_PATHS)], work, env)
        if url == CHROMIUM_URL:
            preload_preflight_blobs(source, base, env, runner.evidence)
    runner.run('source-checkout', ['git', '-C', source, 'checkout', '--detach', base], work, env)
    verify_source_identity(source, url, base)
    return source


def verify_source_identity(source, url, base):
    if candidate.git(source, 'remote', 'get-url', 'origin') != url:
        raise ValueError('源码 origin 与指定上游不一致')
    if candidate.git(source, 'rev-parse', 'HEAD') != base:
        raise ValueError('源码提交与固定基线不一致')


def sync_source(runner, work, depot, env, url, base, *, dependencies=True):
    (work / '.gclient').write_text('solutions = ' + repr([{
        'name': 'src', 'url': url, 'managed': False, 'custom_deps': {}, 'custom_vars': {}}])
        + "\ntarget_os = ['win']\n", encoding='utf-8')
    command = [candidate.windows_system_executable('cmd.exe'), '/d', '/c', depot / 'gclient.bat']
    # 接管检查解析真实 DEPS，但不下载三类依赖或执行 pre-DEPS hook。
    scope = [] if dependencies else ['--noprehooks', '--ignore-dep-type=git',
                                     '--ignore-dep-type=cipd', '--ignore-dep-type=gcs']
    runner.run('dependencies' if dependencies else 'source-handoff', [*command, 'sync',
               '--no-history', '--nohooks', *scope,
               '--revision', 'src@' + base, '-j', '16'], work, env)
    verify_source_identity(work / 'src', url, base)
    return command


def check_link_installer_inputs(runner, source, env):
    """用固定 Chromium 清单验证订阅核心的在线和离线打包输入。"""
    template = source / 'chrome/installer/mini_installer/chrome.release'
    prepare = BROWSER / 'overlay/chrome/browser/aegis/access/prepare_link_installer.py'
    staging = source.parent / 'link-installer-inputs'
    common = [sys.executable, prepare, '--template', template]
    runner.run('link-installer-tests', [sys.executable, BROWSER / 'scripts/windows-link-installer_test.py', '-v'],
               ROOT, env)
    snapshots = {}
    for mode in ('online', 'offline'):
        assets = staging / mode / 'AegisLink'
        manifest = staging / mode / 'chrome.release'
        command = [*common, '--manifest', manifest, '--assets', assets]
        if mode == 'offline':
            command.extend(['--offline', staging / 'online' / 'AegisLink'])
        runner.run('link-installer-' + mode, command, ROOT, env)
        members = (manifest, assets / 'xray.exe', assets / 'LICENSE')
        snapshots[mode] = {p.name: candidate.sha256(p) for p in members}
    if snapshots['online'] != snapshots['offline']:
        raise ValueError('订阅核心的在线和离线安装输入不一致')
    candidate.write_json(runner.evidence / 'windows-link-installer-inputs.json', {
        'productCommit': candidate.git(ROOT, 'rev-parse', 'HEAD'),
        'chromiumCommit': candidate.git(source, 'rev-parse', 'HEAD'),
        'templateSha256': candidate.sha256(template),
        'packagingInputs': snapshots,
    })


def check_source_handoff(runner, work, depot, env):
    """真实 Chromium 接管和完整小仓库同步分开验收，明确资源边界。"""
    version = (BROWSER / 'CHROMIUM_VERSION').read_text().strip()
    base = (BROWSER / 'CHROMIUM_COMMIT').read_text().strip()
    chromium = work / 'chromium-probe'
    chromium.mkdir()
    checkout_source(runner, chromium, env, CHROMIUM_URL, 'refs/tags/' + version, base, sparse=True)
    sync_source(runner, chromium, depot, env, CHROMIUM_URL, base, dependencies=False)
    check_chromium_toolchain(runner, chromium / 'src', chromium, env)
    check_link_installer_inputs(runner, chromium / 'src', env)
    candidate.write_json(runner.evidence / 'chromium-handoff.json', {
        'status': 'passed', 'commit': base, 'origin': CHROMIUM_URL,
        'scope': '真实固定版本稀疏检出与 gclient 接管；未下载完整 Chromium 依赖'})

    # 独立日志目录，防止小仓库的 source-* 覆盖真实 Chromium 证据。
    logs = runner.evidence / 'fixture'
    logs.mkdir()
    fixture_runner = Runner(logs, work, minimum_gib=5)
    fixture_runner.deadline = runner.deadline
    upstream = work / 'fixture-upstream'
    dependency = work / 'fixture-dependency'
    for repo in [dependency, upstream]:
        repo.mkdir()
        subprocess.run(['git', 'init', str(repo)], check=True, capture_output=True, env=env)
    (dependency / 'marker.txt').write_text('fixed dependency\n', encoding='utf-8')

    def commit(repo):
        subprocess.run(['git', '-C', str(repo), 'add', '.'], check=True, env=env)
        subprocess.run(['git', '-C', str(repo), '-c', 'user.name=Aegis CI', '-c',
                        'user.email=aegis-ci@users.noreply.github.com', 'commit', '-m',
                        '固定同步验收输入'], check=True, capture_output=True, env=env)
        return candidate.git(repo, 'rev-parse', 'HEAD')

    dep_base = commit(dependency)
    (upstream / 'DEPS').write_text('deps = ' + repr({
        'src/dependency': dependency.as_uri() + '@' + dep_base}) + '\nhooks = ' + repr([{
        'name': 'verify-fixed-dependency', 'pattern': '.',
        'action': ['python3', 'src/verify_hook.py']}]) + '\n', encoding='utf-8')
    (upstream / 'verify_hook.py').write_text(
        'from pathlib import Path\n'
        'assert Path("src/dependency/marker.txt").read_text() == "fixed dependency\\n"\n'
        'Path("hook-passed.txt").write_text("dependency and hook passed\\n")\n', encoding='utf-8')
    root_base = commit(upstream)
    checkout = work / 'fixture-checkout'
    checkout.mkdir()
    source = checkout_source(fixture_runner, checkout, env, upstream.as_uri(), root_base, root_base)
    command = sync_source(fixture_runner, checkout, depot, env, upstream.as_uri(), root_base)
    fixture_runner.run('hooks', [*command, 'runhooks'], checkout, env)
    if candidate.git(source / 'dependency', 'rev-parse', 'HEAD') != dep_base:
        raise ValueError('验收依赖没有固定到指定提交')
    if (checkout / 'hook-passed.txt').read_text() != 'dependency and hook passed\n':
        raise ValueError('验收 hook 未完成')
    candidate.write_json(logs / 'result.json', {
        'status': 'passed', 'sourceCommit': root_base, 'dependencyCommit': dep_base,
        'scope': '完整小仓库：源码拉取、gclient 接管、固定依赖同步和 hook 实际执行'})


def preflight(work, evidence):
    evidence.mkdir(parents=True, exist_ok=False)
    result = {'status': 'failed', 'depotCommit': DEPOT_COMMIT}
    try:
        if sys.platform != 'win32' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
            raise ValueError('入口验收仅允许 GitHub 托管 Windows runner')
        work.mkdir(exist_ok=False)
        runner = Runner(evidence, work, minutes=25, minimum_gib=5)
        depot, env = prepare_depot(runner, work)
        check_cpp_entry(runner, work, env)
        check_source_handoff(runner, work, depot, env)
        result['status'] = 'passed'
    except Exception as error:
        result['error'] = str(error)
        result['errorNotes'] = getattr(error, '__notes__', [])
        raise
    finally:
        candidate.write_json(evidence / 'toolchain-result.json', result)


def build(work, evidence):
    evidence.mkdir(parents=True, exist_ok=False)
    result = {'status': 'preflight', 'productCommit': os.environ.get('GITHUB_SHA'),
              'startedAt': candidate.now(), 'uiAcceptance': 'pending', 'released': False}
    try:
        if sys.platform != 'win32' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
            raise ValueError('仅允许一次性 GitHub 托管 Windows runner')
        if os.environ.get('GITHUB_RUN_ATTEMPT') != '1':
            raise ValueError('付费试跑禁止直接重试，需先核对预算和新候选版本')
        if (os.cpu_count() or 0) != 32:
            raise ValueError('本轮仅授权 32 核机器')
        if candidate.git(ROOT, 'rev-parse', 'HEAD') != result['productCommit']:
            raise ValueError('产品提交与工作流不一致')
        version = (BROWSER / 'CHROMIUM_VERSION').read_text().strip()
        base = (BROWSER / 'CHROMIUM_COMMIT').read_text().strip()
        if not re.fullmatch(r'\d+\.\d+\.\d+\.\d+', version) or not re.fullmatch('[0-9a-f]{40}', base):
            raise ValueError('固定版本无效')
        if work.exists():
            raise ValueError('拒绝复用或覆盖已有构建目录')
        if shutil.disk_usage(work.anchor).free < 300 * 1024**3:
            raise ValueError('首次完整构建至少需要 300 GiB 可用空间')
        work.mkdir()
        runner = Runner(evidence, work)
        depot, env = prepare_depot(runner, work)
        check_cpp_entry(runner, work, env)
        source = checkout_source(runner, work, env, CHROMIUM_URL, 'refs/tags/' + version, base)
        command = sync_source(runner, work, depot, env, CHROMIUM_URL, base)
        runner.run('hooks', [*command, 'runhooks'], work, env)
        check_chromium_toolchain(runner, source, work, env)
        v8_base = candidate.git(source, 'rev-parse', base + ':v8')
        if candidate.git(source / 'v8', 'rev-parse', 'HEAD') != v8_base:
            raise ValueError('V8 依赖与 Chromium 固定基线不一致')
        result.update(chromiumVersion=version, chromiumCommit=base, depotCommit=DEPOT_COMMIT,
                      sourceTree=patch_checkout(runner, source, base, BROWSER / 'patches', 'patch'),
                      v8Tree=patch_checkout(runner, source / 'v8', v8_base,
                                            BROWSER / 'patches/v8', 'v8-patch'))
        header = Path('chrome/browser/ui/webui/help/aegis_github_update.h')
        if (source / header).read_bytes() != (BROWSER / 'overlay' / header).read_bytes():
            raise ValueError('编译版本头与提交内容不一致')
        result['productVersion'] = re.search(r'kProductVersion\[\] = "([\d.]+)"',
                                             (source / header).read_text()).group(1)
        out = source / 'out/AegisRelease'
        out.mkdir(parents=True)
        shutil.copy2(BROWSER / 'args/aegis-windows.gn', out / 'args.gn')
        result['status'] = 'building'
        candidate.write_json(evidence / 'result.json', result)
        runner.run('torrent-dependencies', [sys.executable, '-B',
                   BROWSER / 'scripts/bootstrap-torrent-deps.py',
                   '--root', source / 'third_party/aegis_libtorrent'], source, env)
        runner.run('gn', [source / 'buildtools/win/gn.exe', 'gen', out, '--check'], source, env)
        runner.run('build', [source / 'third_party/ninja/ninja.exe', '-C', out, '-j', '28', *TARGETS], source, env)
        runner.run('product-resources', [sys.executable, '-B', BROWSER / 'scripts/verify-file-viewer-resources.py',
                   '--product', '--src', source, '--out', out, out / 'resources.pak'], source, env)
        result['build'] = 'passed'
        suites = [
            ('aegis_browser_unittests', None, []),
            (ACCESS_CORE_TESTS, ACCESS_CORE_CASES, []),
            (TORRENT_TESTS, None, []),
            ('browser_tests', ENHANCEMENT_CASES | TORRENT_BROWSER_CASES,
             ['--gtest_filter=EnhancementBrowserTest.*:AegisTorrentWinBrowserTest.*']),
            ('assistant_page_text_tests', None, []),
            (ASSISTANT_CONTENT_TESTS, assistant_content_cases(source / ASSISTANT_CONTENT_SOURCE), []),
            ('assistant_action_browsertests', ASSISTANT_NATIVE_CASES,
             ['--gtest_filter=' + ':'.join(sorted(ASSISTANT_NATIVE_CASES))]),
        ]
        for target, case in ROUTING_CASES.items():
            suites.append((target, {case}, ['--gtest_filter=' + case]))
        for target, expected_cases, extra in suites:
            if target == 'assistant_page_text_tests':
                # This target has its own InitGoogleTest/RUN_ALL_TESTS main, not
                # Chromium's multiprocess launcher. Keep its native report ABI.
                declared = declared_gtest_cases(
                    BROWSER / 'overlay/chrome/browser/ui/webui/aegis_agent/assistant_page_text_unittest.cc')
                summary = evidence / (target + '.gtest.json')
                runner.run(target, [out / (target + '.exe'),
                           '--gtest_output=json:' + str(summary)], source, env)
                result[target] = {'passed': check_plain_gtest_summary(summary, declared)}
                continue
            summary = evidence / (target + '.json')
            runner.run(target, [out / (target + '.exe'), '--test-launcher-jobs=4',
                       '--test-launcher-retry-limit=0', '--test-launcher-print-test-stdio=always',
                       '--test-launcher-summary-output=' + str(summary), *extra], source, env)
            result[target] = {'passed': check_test_summary(summary, expected_cases)}
        runner.run('assistant-package', [sys.executable, '-B',
                   source / 'chrome/tools/build/win/aegis_assistant.py', out], source, env)
        result.update(packageKind='browser-with-assistant', assistantRuntimeIncluded=True)
        installer = evidence / 'mini_installer.exe'
        shutil.copy2(out / installer.name, installer)
        result.update(status='build_and_native_tests_passed', installerSha256=candidate.sha256(installer))
    except Exception as error:
        result.update(status='failed', error=str(error))
        result['errorNotes'] = getattr(error, '__notes__', [])
        raise
    finally:
        result['finishedAt'] = candidate.now()
        candidate.write_json(evidence / 'result.json', result)
        summary = '\n'.join(['# Windows 托管试跑', '',
                             '```json',
                             json.dumps(result, ensure_ascii=False, indent=2), '```',
                             '原生测试与完整编译单独记录；交互界面验收、签名和发布未执行。', ''])
        (evidence / 'summary.md').write_text(summary, encoding='utf-8')
        if os.environ.get('GITHUB_STEP_SUMMARY'):
            with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as stream:
                stream.write(summary)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--work', type=Path, required=True)
    parser.add_argument('--evidence', type=Path, required=True)
    parser.add_argument('--preflight-only', action='store_true', help='仅验证全新 Windows 工具入口')
    args = parser.parse_args()
    (preflight if args.preflight_only else build)(args.work.resolve(), args.evidence.resolve())
