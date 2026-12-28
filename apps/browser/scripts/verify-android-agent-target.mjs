// 真机任务的只读前置检查；不安装、不启动 App，不读取浏览资料正文或修改系统设置。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const PACKAGE = 'com.gcsa.aegis';
const PROFILE_DIRECTORY_PREFIX = `/data/user/0/${PACKAGE}/`;
const repository = fileURLToPath(new URL('../../../', import.meta.url));
const HASH = /^[a-f0-9]{64}$/;
const fail = message => { throw new Error(message); };
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const relativeSourcePath = value => typeof value === 'string' && !path.isAbsolute(value) &&
  !value.split('/').some(part => !part || part === '.' || part === '..') && !value.includes('\0');

export function packageApkPath(output) {
  const lines = output.trim().split(/\r?\n/);
  if (lines.length !== 1 || !/^package:\/data\/app\/[A-Za-z0-9_+=~./-]+\/base\.apk$/.test(lines[0])) {
    fail('安装路径不是单一、可核验的 APK');
  }
  const value = lines[0].slice('package:'.length);
  if (value.split('/').some(part => part === '.' || part === '..') ||
      !value.split('/').some(part => part.startsWith(PACKAGE + '-'))) {
    fail('安装路径不属于指定 Aegis 包');
  }
  return value;
}

export function inspectProfileDescriptors(fdListing) {
  const entries = fdListing.split('\0');
  if (entries.pop() !== '' || entries.pop() !== 'end' || entries.length % 2 !== 0) {
    fail('文件描述符清单不完整');
  }
  const roots = new Set();
  let profileFileOpen = false;
  for (let index = 0; index < entries.length; index += 2) {
    const [mode, link] = entries.slice(index, index + 2);
    if (!/^[0-9a-f]{1,4}$/iu.test(mode) || !link) fail('文件描述符记录无效');
    const file = link.replace(/^\/data\/data\//u, '/data/user/0/');
    if (!file.startsWith(PROFILE_DIRECTORY_PREFIX)) continue;
    const deleted = file.endsWith(' (deleted)');
    const target = deleted ? file.slice(0, -' (deleted)'.length) : file;
    if (target.slice(PROFILE_DIRECTORY_PREFIX.length).split('/').some(part => !part || part === '..' || part === '.')) {
      fail('文件描述符目标路径无效');
    }
    const profile = /\/(?:Default|Profile [0-9]+)(?:\/|$)/u.exec(target);
    if (!profile) continue;
    const root = target.slice(0, profile.index);
    roots.add(root);
    const regularFile = (Number.parseInt(mode, 16) & 0xf000) === 0x8000;
    if (regularFile && !deleted && profile[0].endsWith('/') && profile.index + profile[0].length < target.length) {
      profileFileOpen = true;
    }
  }
  return {profileRoots: [...roots].sort(), profileFileOpen};
}

export function parseKeyguard(policy) {
  const delegate = policy.split('KeyguardServiceDelegate')[1];
  const showing = delegate?.match(/\bshowing=(true|false)\b/);
  // Current Android releases dump the integer constant; older releases used its symbolic name.
  const screen = delegate?.match(/\bscreenState=(SCREEN_STATE_\w+|\d+)\b/);
  return {known: !!showing && !!screen, unlocked: showing?.[1] === 'false',
    screenOn: screen?.[1] === 'SCREEN_STATE_ON' || screen?.[1] === '2'};
}

export function verifyTarget(report, expectedHash, expectedProfile) {
  if (!HASH.test(expectedHash)) fail('候选 APK 摘要无效');
  if (typeof expectedProfile !== 'string' || !expectedProfile.startsWith(PROFILE_DIRECTORY_PREFIX) ||
      !/^aegis-test-user-data-[a-z0-9-]+$/.test(expectedProfile.slice(PROFILE_DIRECTORY_PREFIX.length))) {
    fail('必须指定 Aegis 独立测试资料目录');
  }
  if (report.package !== PACKAGE || report.androidUser !== '0') fail('包或 Android 用户不匹配');
  if (report.installedSha256 !== expectedHash) fail('手机安装的 APK 不是本次候选');
  if (!report.keyguard.known || !report.keyguard.unlocked || !report.keyguard.screenOn) {
    fail('真机尚未确认解锁并亮屏');
  }
  if (!report.processStable || report.profileFileOpen !== true ||
      report.profileRoots.length !== 1 || report.profileRoots[0] !== expectedProfile) {
    fail('运行中的独立 Profile 尚未证实；不得在默认资料中继续验收');
  }
  return {targetVerified: true, uiTested: false, runtimeTested: false,
    releaseEligible: false, qualification: 'target-only'};
}

function command(program, args, options = {}) {
  const result = spawnSync(program, args, {encoding: 'utf8', timeout: 15000, maxBuffer: 2 * 1024 * 1024, ...options});
  if (result.status !== 0 || result.error || result.signal) {
    // 不输出远端原始 stdout/stderr，避免将路径、界面或资料内容写入诊断错误。
    fail('只读命令失败：' + path.basename(program));
  }
  return result.stdout;
}

export function committedProfileReader(run = command, revision = 'HEAD') {
  if (revision !== 'HEAD' && !/^[0-9a-f]{40}$/u.test(revision)) fail('描述符脚本提交无效');
  return run('git', ['-C', repository, 'show', revision + ':apps/browser/scripts/android-ui-driver/assets/read-profile-fds.sh']);
}

function installedPackage(shell) {
  const apk = packageApkPath(shell('pm', 'path', PACKAGE));
  const checksum = shell('sha256sum', apk).trim();
  const installedSha256 = checksum.split(/\s+/)[0];
  if (!HASH.test(installedSha256) || !checksum.endsWith('  ' + apk)) fail('无法确认安装 APK 的实际摘要');
  const metadata = shell('dumpsys', 'package', PACKAGE);
  return {apk, installedSha256, versionName: metadata.match(/^\s*versionName=([^\r\n]+)/mu)?.[1].trim() ?? null,
    versionCode: metadata.match(/\bversionCode=(\d+)/u)?.[1] ?? null};
}

async function browserIdentity(port) {
  const response = await fetch('http://127.0.0.1:' + port + '/json/version',
    {redirect: 'error', signal: AbortSignal.timeout(10000)});
  if (!response.ok) fail('浏览器版本端点返回 HTTP ' + response.status);
  return response.json();
}

export async function inspectEmulatorRuntime({adb, serial}, expected, apkHash, run = command, readVersion = browserIdentity) {
  if (!/^emulator-\d+$/u.test(serial) || !HASH.test(apkHash)) fail('需要明确的模拟器和候选 APK 摘要');
  const device = (...args) => run(adb, ['-s', serial, ...args]).trim();
  const shell = (...args) => device('shell', ...args);
  if (shell('getprop', 'ro.kernel.qemu') !== '1') fail('指定设备不是 Android 模拟器');
  const user = shell('am', 'get-current-user');
  const pid = shell('pidof', PACKAGE);
  if (!/^\d+$/u.test(pid) || !/^\d+$/u.test(user)) fail('无法绑定运行中的 Aegis 进程或用户');
  const installed = installedPackage(shell);
  const port = device('forward', 'tcp:0', 'localabstract:chrome_devtools_remote');
  if (!/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65535) fail('ADB 没有返回有效的临时端口');
  let identity;
  try {
    identity = await readVersion(port);
  } catch (error) {
    // JSON 解析异常可能包含端点原文，诊断只保留错误类型。
    if (error instanceof SyntaxError) fail('模拟器版本端点返回了无效的 JSON');
    throw error;
  } finally {
    device('forward', '--remove', 'tcp:' + port);
  }
  const checks = {
    package: identity['Android-Package'] === PACKAGE,
    engine: identity.Browser === 'Chrome/' + expected.chromiumVersion,
    versionName: installed.versionName === expected.versionName,
    versionCode: installed.versionCode === String(expected.versionCode),
    apk: installed.installedSha256 === apkHash,
    sameProcess: shell('pidof', PACKAGE) === pid && shell('am', 'get-current-user') === user &&
      packageApkPath(shell('pm', 'path', PACKAGE)) === installed.apk,
  };
  return {serial, expected, apkSha256: apkHash, installedSha256: installed.installedSha256,
    versionName: installed.versionName, versionCode: installed.versionCode,
    runningPackage: identity['Android-Package'], runningEngine: identity.Browser,
    checks, runtimeIdentityVerified: Object.values(checks).every(Boolean),
    uiTested: false, releaseEligible: false, checkedAt: new Date().toISOString()};
}

export function inspectDevice({serial, adb, driverHead}, run = command) {
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(serial ?? '')) fail('需要明确的 USB 真机序列号');
  const device = run(adb, ['devices']).split(/\r?\n/)
    .some(line => line.trim() === serial + '\tdevice');
  if (!device) fail('指定真机不在线或未授权');
  const shell = (...args) => run(adb, ['-s', serial, 'shell', ...args]);
  const androidUser = shell('am', 'get-current-user').trim();
  if (androidUser !== '0') fail('当前不是预期的 Android 用户，未自动切换');
  const {apk, installedSha256, versionName, versionCode} = installedPackage(shell);
  const pid = shell('pidof', PACKAGE).trim();
  if (!/^\d+$/.test(pid)) fail('未找到唯一浏览器进程，未自动启动 App');
  const input = committedProfileReader(run, driverHead);
  const descriptors = run(adb, ['-s', serial, 'shell', '-T', 'run-as', PACKAGE, 'sh', '-s', '--', pid], {input});
  const keyguard = parseKeyguard(shell('dumpsys', 'window', 'policy'));
  const endPid = shell('pidof', PACKAGE).trim();
  const endApk = packageApkPath(shell('pm', 'path', PACKAGE));
  const endUser = shell('am', 'get-current-user').trim();
  return {package: PACKAGE, serial, androidUser, installedSha256,
    versionName, versionCode,
    ...inspectProfileDescriptors(descriptors), keyguard,
    processStable: pid === endPid && apk === endApk && androidUser === endUser,
    targetVerified: false, uiTested: false, runtimeTested: false, releaseEligible: false,
    checkedAt: new Date().toISOString()};
}

export function verifyBuildRecords(started, status, manifestHash, apkHash) {
  if (!HASH.test(apkHash) || !HASH.test(manifestHash) ||
      status.code !== 0 || status.signal !== null || status.source_unchanged !== true ||
      status.apk_sha256 !== apkHash || started.manifest_sha256 !== manifestHash) {
    fail('缺少同一候选的成功构建和 APK 证据，不能使用旧安装包');
  }
}

function preservedDeletions(sourceBeforeFile, started, manifestHash) {
  if (!sourceBeforeFile) return [];
  const beforePath = fs.realpathSync(sourceBeforeFile);
  const inputs = (Array.isArray(started.script_inputs) ? started.script_inputs : []).filter(input =>
    typeof input?.file === 'string' && path.isAbsolute(input.file) && fs.existsSync(input.file) &&
    fs.realpathSync(input.file) === beforePath);
  if (inputs.length !== 1 || inputs[0].sha256 !== sha256(beforePath)) {
    fail('原有删除记录未绑定本次构建开始时的摘要');
  }
  const before = JSON.parse(fs.readFileSync(beforePath, 'utf8'));
  const deleted = before.original_deletions_preserved;
  if (before.manifest_sha256 !== manifestHash || !Array.isArray(deleted) ||
      deleted.length !== started.original_deletions_preserved ||
      deleted.some(file => !relativeSourcePath(file)) || new Set(deleted).size !== deleted.length) {
    fail('原有删除清单与本次候选不匹配');
  }
  return deleted;
}

// 单独复核源码，不会把进行中的构建提升为成功，也不访问手机。
export function verifySourceTree({sourceRoot, manifestFile, started, sourceBeforeFile}, run = command) {
  const source = fs.realpathSync(sourceRoot);
  const manifestHash = sha256(manifestFile);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  if (started.manifest_sha256 !== manifestHash) fail('构建开始记录与源码清单不匹配');
  if (run('git', ['-C', source, 'rev-parse', 'HEAD']).trim() !== manifest.baseline ||
      started.baseline !== manifest.baseline || !Array.isArray(manifest.files) || !manifest.files.length) {
    fail('候选源码基线不匹配');
  }
  const seen = new Set();
  if (manifest.chromium_files !== undefined && !Array.isArray(manifest.chromium_files)) {
    fail('Chromium 补充源码清单无效');
  }
  // 启动恢复等上游补丁与 overlay 使用同一摘要、路径和 Git 改动边界。
  for (const file of [...manifest.files, ...(manifest.chromium_files ?? [])]) {
    if (!relativeSourcePath(file.path) ||
        seen.has(file.path) || !HASH.test(file.after_sha256)) fail('候选源码清单无效');
    seen.add(file.path);
    const real = fs.realpathSync(path.join(source, file.path));
    if (!real.startsWith(source + path.sep) || sha256(real) !== file.after_sha256) {
      fail('候选源文件已改变');
    }
  }
  const allowedDeleted = preservedDeletions(sourceBeforeFile, started, manifestHash);
  if (allowedDeleted.some(file => seen.has(file))) fail('原有删除不能覆盖候选源文件');
  const names = args => run('git', ['-C', source, ...args]).split('\0').filter(Boolean);
  // 相对 HEAD 比较同时覆盖暂存区和工作树；禁用改名折叠，两个路径都必须核对。
  const changed = names(['diff', 'HEAD', '--name-only', '--no-renames', '-z']);
  const deleted = names(['diff', 'HEAD', '--name-only', '--no-renames', '--diff-filter=D', '-z']);
  const untracked = names(['ls-files', '--others', '--exclude-standard', '-z']);
  if (JSON.stringify([...deleted].sort()) !== JSON.stringify([...allowedDeleted].sort())) {
    fail('源码删除与构建前保留清单不匹配');
  }
  if (changed.some(file => !seen.has(file) && !allowedDeleted.includes(file)) ||
      untracked.some(file => !seen.has(file))) fail('候选清单外还有源码改动或新增文件');
  return {sourceVerified: true, candidateFiles: seen.size, preservedDeletions: deleted.length,
    buildVerified: false, runtimeTested: false, releaseEligible: false};
}

export function verifyCandidateFiles({sourceRoot, manifestFile, buildDir, sourceBeforeFile}, run = command) {
  const source = fs.realpathSync(sourceRoot);
  const apk = path.join(source, 'out/AegisAndroid/apks/ChromePublic.apk');
  if ([manifestFile, path.join(buildDir, 'started.json'), path.join(buildDir, 'status.json'), apk]
    .some(file => !fs.existsSync(file))) {
    fail('候选构建尚未完成，或缺少源码清单、APK、构建记录');
  }
  const started = JSON.parse(fs.readFileSync(path.join(buildDir, 'started.json'), 'utf8'));
  const status = JSON.parse(fs.readFileSync(path.join(buildDir, 'status.json'), 'utf8'));
  const apkHash = sha256(apk);
  verifyBuildRecords(started, status, sha256(manifestFile), apkHash);
  verifySourceTree({sourceRoot: source, manifestFile, started, sourceBeforeFile}, run);
  return apkHash;
}

async function main(argv) {
  if (argv.length === 0 || argv.includes('--help')) {
    console.log('只读检查：inspect --adb PATH --serial SERIAL [--output FILE]\n' +
      '模拟器运行身份：emulator-runtime --adb PATH --serial SERIAL --apk FILE [--output FILE]\n' +
      '验收前置：verify --adb PATH --serial SERIAL --profile DIR --source-root DIR --manifest FILE --build-dir DIR [--source-before FILE] [--output FILE]\n' +
      '有原有删除时，source-before 必须是构建 started.json 已按摘要绑定的准备记录。\n' +
      'verify 只证明目标身份，不证明入口、模型流程或发布资格；不会安装、启动、清理资料或解锁。');
    return;
  }
  const mode = argv.shift();
  if (!['inspect', 'verify', 'emulator-runtime'].includes(mode)) fail('不支持的模式');
  const options = {};
  const allowed = new Set(['adb', 'serial', 'output', ...(mode === 'verify' ? ['profile', 'source-root', 'manifest', 'build-dir', 'source-before'] : [])]);
  if (mode === 'emulator-runtime') allowed.add('apk');
  while (argv.length) {
    const flag = argv.shift();
    if (!flag.startsWith('--')) fail('参数名必须以 -- 开头');
    const key = flag.slice(2);
    const value = argv.shift();
    if (!allowed.has(key) || options[key] !== undefined || !value || value.startsWith('--')) fail('参数无效或重复');
    options[key] = value;
  }
  if (!options.adb || !options.serial) fail('缺少 adb 或 serial');
  if (options.output && fs.existsSync(options.output)) fail('不覆盖已有验收报告');
  let expectedHash;
  if (mode === 'verify') {
    if (!options.profile || !options['source-root'] || !options.manifest || !options['build-dir']) fail('缺少候选或 Profile 参数');
    expectedHash = verifyCandidateFiles({sourceRoot: options['source-root'], manifestFile: options.manifest,
      buildDir: options['build-dir'], sourceBeforeFile: options['source-before']});
  }
  let report;
  if (mode === 'emulator-runtime') {
    if (!options.apk) fail('缺少本次构建的 APK 文件');
    const productCommit = command('git', ['-C', repository, 'rev-parse', 'HEAD']).trim();
    const expected = JSON.parse(command('python3', ['-B', path.join(repository,
      'apps/browser/scripts/verify-build-source.py'), '--android-package-inputs', 'json']));
    const pinInputs = ['apps/browser/ci-pins/android.json', 'apps/browser/' + expected.patchDirectory, 'apps/browser/args/aegis-android.gn'];
    const checkInputs = () => command('git', ['-C', repository, 'diff', '--quiet', productCommit, '--', ...pinInputs]);
    checkInputs();
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(options.apk)) hash.update(chunk);
    report = await inspectEmulatorRuntime(options, expected, hash.digest('hex'));
    checkInputs();
    if (command('git', ['-C', repository, 'rev-parse', 'HEAD']).trim() !== productCommit) fail('验收期间候选提交发生变化');
    report.productCommit = productCommit;
    if (!report.runtimeIdentityVerified) process.exitCode = 1;
  } else {
    report = inspectDevice(options);
    if (expectedHash) Object.assign(report, verifyTarget(report, expectedHash, options.profile));
  }
  const result = JSON.stringify(report, null, 2) + '\n';
  if (options.output) fs.writeFileSync(options.output, result, {flag: 'wx', mode: 0o600});
  console.log(result);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error('验收前置检查未通过：' + error.message); process.exitCode = 1; }
}
