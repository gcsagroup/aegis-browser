#!/usr/bin/env node

import {execFileSync} from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, extname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

import {checkPlatformFeatures} from './check-platform-features.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const browserRoot = join(repoRoot, 'apps/browser');
const iosRoot = join(repoRoot, 'apps/ios');
const failures = [];

function fail(message) {
  failures.push(message);
}

function read(path) {
  return readFileSync(path, 'utf8');
}

function walkMarkdown(root) {
  const files = [];
  if (!existsSync(root)) {
    return files;
  }
  for (const name of readdirSync(root).sort()) {
    const path = join(root, name);
    const entry = statSync(path);
    if (entry.isDirectory()) {
      files.push(...walkMarkdown(path));
    } else if (entry.isFile() && extname(path) === '.md') {
      files.push(path);
    }
  }
  return files;
}

function topLevelKeysInYamlSection(source, sectionName) {
  const lines = source.split(/\r?\n/gu);
  const headerIndex = lines.findIndex((line) => line === `${sectionName}:`);
  if (headerIndex === -1) {
    return [];
  }

  const keys = [];
  for (const line of lines.slice(headerIndex + 1)) {
    if (/^\S/u.test(line)) {
      break;
    }
    const match = /^ {2}([A-Za-z0-9-]+):\s*$/u.exec(line);
    if (match) {
      keys.push(match[1]);
    }
  }
  return keys;
}

function checkProductTopology() {
  const workspace = read(join(repoRoot, 'pnpm-workspace.yaml'));
  const packages = [...workspace.matchAll(/^\s*-\s+"([^"]+)"\s*$/gmu)].map(
    (match) => match[1],
  );
  const expected = ['apps/browser', 'packages/core'];
  if (JSON.stringify(packages) !== JSON.stringify(expected)) {
    fail(`Workspace 产品边界漂移：${packages.join(', ')}`);
  }
  if (!existsSync(browserRoot)) {
    fail('产品拓扑失败：apps/browser 缺失');
  }

  const iosProjectPath = join(iosRoot, 'project.yml');
  if (!existsSync(iosProjectPath)) {
    fail('产品拓扑失败：apps/ios/project.yml 缺失');
  } else {
    const iosProject = read(iosProjectPath);
    const targets = topLevelKeysInYamlSection(iosProject, 'targets');
    for (const target of [
      'Aegis',
      'BrowserKit',
      'AegisPolicyKit',
      'AccessKit',
      'AgentKit',
      'SafariWebExtension',
      'ShareExtension',
      'AegisTests',
      'AegisUITests',
    ]) {
      if (!targets.includes(target)) {
        fail(`iOS 产品拓扑失败：target ${target} 缺失`);
      }
    }

    const schemes = topLevelKeysInYamlSection(iosProject, 'schemes');
    for (const scheme of ['Aegis', 'Aegis-Debug', 'Aegis-Release']) {
      if (!schemes.includes(scheme)) {
        fail(`iOS 产品拓扑失败：Scheme ${scheme} 缺失`);
      }
    }
  }
  if (existsSync(join(repoRoot, 'apps/extension'))) {
    fail('产品拓扑失败：apps/extension 独立产品重新出现');
  }
  const rootPackage = read(join(repoRoot, 'package.json'));
  if (rootPackage.includes('@gcsa-aegis/extension')) {
    fail('产品拓扑失败：根 package.json 引用独立 Extension');
  }
}

function checkPatchSeries() {
  const seriesPath = join(browserRoot, 'patches/series');
  const entries = read(seriesPath)
    .split(/\r?\n/gu)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  if (entries.length < 30) {
    fail(`补丁序列异常缩短：${entries.length} < 30`);
  }
  const seen = new Set();
  entries.forEach((name, index) => {
    const expectedPrefix = `${String(index + 1).padStart(4, '0')}-`;
    if (!name.startsWith(expectedPrefix) || name.includes('/') || name.includes('..')) {
      fail(`补丁 ${index + 1} 名称或路径不安全：${name}`);
    }
    if (seen.has(name)) {
      fail(`补丁序列重复：${name}`);
    }
    seen.add(name);
    const path = join(browserRoot, 'patches', name);
    if (!existsSync(path)) {
      fail(`补丁文件缺失：${name}`);
      return;
    }
    if (!/^From [0-9a-f]{40} /u.test(read(path).split(/\r?\n/u)[0])) {
      fail(`补丁缺少 format-patch 身份：${name}`);
    }
  });

  const patchFiles = readdirSync(join(browserRoot, 'patches'))
    .filter((name) => name.endsWith('.patch'))
    .sort();
  for (const name of patchFiles) {
    if (!seen.has(name)) {
      fail(`补丁文件未列入 series：${name}`);
    }
  }
}

function checkPinnedVersion() {
  const version = read(join(browserRoot, 'CHROMIUM_VERSION')).trim();
  const commit = read(join(browserRoot, 'CHROMIUM_COMMIT')).trim();
  if (!/^\d+\.\d+\.\d+\.\d+$/u.test(version)) {
    fail(`Chromium 版本格式无效：${version}`);
  }
  if (!/^[0-9a-f]{40}$/u.test(commit)) {
    fail(`Chromium commit 格式无效：${commit}`);
  }
  for (const path of [
    join(browserRoot, 'README.md'),
    join(browserRoot, 'docs/android.md'),
  ]) {
    if (!read(path).includes(version)) {
      fail(`${relative(repoRoot, path)} 未引用当前 Chromium 版本 ${version}`);
    }
  }
}

// 两条补丁序列可独立发版。Android 安装参数必须匹配真正编入其浏览器的版本头。
function checkProductVersionParity() {
  const target = 'chrome/browser/ui/webui/help/aegis_github_update.h';
  const desktopHeader = read(join(browserRoot, 'overlay', target));
  const versionPattern = /kProductVersion\[\] = "(\d+\.\d+\.\d+\.\d+)"/u;
  const desktopVersion = versionPattern.exec(desktopHeader)?.[1];
  const packageScript = read(join(browserRoot, 'scripts/package.sh'));
  if (!desktopVersion || !packageScript.includes('${AEGIS_PACKAGE_VERSION:-' + desktopVersion + '}')) {
    fail('桌面打包版本与桌面产品头不一致');
  }

  const patches = join(browserRoot, 'patches-android');
  const names = read(join(patches, 'series')).split(/\r?\n/u)
    .map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  if (!names.every((name) => /^\d{4,}-[\w.-]+\.patch$/u.test(name))) {
    fail('Android 活动补丁名称无效');
    return;
  }
  const temporary = mkdtempSync(join(tmpdir(), 'aegis-android-version-'));
  try {
    const patchText = names.map((name) => read(join(patches, name)).replaceAll('\r\n', '\n'))
      .filter((patch) => patch.includes(`diff --git a/${target} b/${target}\n`)).join('\n');
    execFileSync('git', ['--work-tree', temporary, 'apply', '--whitespace=nowarn', `--include=${target}`, '-'],
      {cwd: temporary, input: patchText, timeout: 30000, stdio: ['pipe', 'ignore', 'pipe']});
    const applied = join(temporary, target);
    if (!lstatSync(applied).isFile()) {
      fail('Android 活动补丁必须生成普通版本头文件');
      return;
    }
    const header = read(applied);
    const args = read(join(browserRoot, 'args/aegis-android.gn'));
    const version = versionPattern.exec(header)?.[1];
    const label = /kProductVersionLabel\[\] = "([^"]+)"/u.exec(header)?.[1];
    const androidLabel = /android_override_version_name = "([^"]+)"/u.exec(args)?.[1];
    const androidCode = /android_override_version_code = "(\d+)"/u.exec(args)?.[1];
    if (!label || label !== androidLabel) {
      fail('Android 安装版本名称必须与 Android 活动补丁的产品标签一致');
    }
    if (!androidCode || Number(androidCode) % 100000 !== Number(version?.split('.')[3])) {
      fail('Android 安装版本码的构建号必须与 Android 活动补丁一致');
    }
  } catch (error) {
    fail(`Android 产品版本头重放失败：${error.message}`);
  } finally {
    rmSync(temporary, {recursive: true, force: true});
  }
}

function checkMarkdownLinks() {
  const files = [
    join(repoRoot, 'README.md'),
    join(browserRoot, 'README.md'),
    ...walkMarkdown(join(repoRoot, 'docs')),
    ...walkMarkdown(join(browserRoot, 'docs')),
    join(browserRoot, 'patches/README.md'),
  ];
  const uniqueFiles = [...new Set(files)];
  const linkPattern = /!?\[[^\]]*\]\(([^)]+)\)/gu;
  for (const file of uniqueFiles) {
    const content = read(file);
    for (const match of content.matchAll(linkPattern)) {
      let target = match[1].trim();
      if (target.startsWith('<') && target.endsWith('>')) {
        target = target.slice(1, -1);
      }
      target = target.split(/\s+["']/u)[0].split('#')[0];
      if (!target || /^(?:https?:|mailto:|data:)/iu.test(target)) {
        continue;
      }
      let decoded;
      try {
        decoded = decodeURIComponent(target);
      } catch {
        fail(`${relative(repoRoot, file)} 含无法解码的链接：${target}`);
        continue;
      }
      const resolved = decoded.startsWith('/')
        ? resolve(repoRoot, `.${decoded}`)
        : resolve(dirname(file), decoded);
      if (!existsSync(resolved)) {
        fail(
          `${relative(repoRoot, file)} 内部链接不存在：${target}`,
        );
      }
    }
  }
}

function checkDocumentedCommands() {
  const rootPackage = JSON.parse(read(join(repoRoot, 'package.json')));
  const browserPackage = JSON.parse(read(join(browserRoot, 'package.json')));
  const documents = [
    read(join(repoRoot, 'README.md')),
    read(join(browserRoot, 'README.md')),
  ].join('\n');

  for (const match of documents.matchAll(/pnpm run ([a-z0-9:_-]+)/giu)) {
    if (!rootPackage.scripts?.[match[1]]) {
      fail(`README 引用了不存在的根命令：pnpm run ${match[1]}`);
    }
  }
  for (const match of documents.matchAll(
    /pnpm --filter @gcsa-aegis\/browser ([a-z0-9:_-]+)/giu,
  )) {
    if (!browserPackage.scripts?.[match[1]]) {
      fail(`README 引用了不存在的 Browser 命令：${match[1]}`);
    }
  }
}

failures.push(...checkPlatformFeatures());
checkProductTopology();
checkPatchSeries();
checkPinnedVersion();
checkProductVersionParity();
checkMarkdownLinks();
checkDocumentedCommands();

if (failures.length > 0) {
  for (const message of failures) {
    process.stderr.write(`仓库合同失败：${message}\n`);
  }
  process.exit(1);
}

process.stdout.write('仓库合同通过：产品拓扑、补丁、版本、链接和命令一致。\n');
