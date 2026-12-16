#!/usr/bin/env node
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve, relative, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const platforms = ['macOS', 'Windows', 'Android', 'iOS'];
const languages = ['zh-CN', 'en', 'zh-TW'];
const statuses = ['source', 'partial', 'not-ported', 'system', 'not-applicable'];
const validationStates = ['not-run', 'simulator', 'emulator', 'native', 'component'];

export function validateCatalog(catalog, contract, fileExists = (path) => existsSync(resolve(root, path))) {
  const errors = [];
  const translated = (value) => languages.every((lang) => typeof value?.[lang] === 'string' && value[lang].trim());
  const safePath = (path) => typeof path === 'string' && path.length > 0 && !isAbsolute(path) && !relative(root, resolve(root, path)).startsWith('..') && fileExists(path);
  if (catalog.schemaVersion !== 1 || JSON.stringify(catalog.platforms) !== JSON.stringify(platforms)) errors.push('四端目录结构或平台不完整');
  if (!Array.isArray(catalog.features) || catalog.features.length === 0) return [...errors, '功能目录为空'];
  const ids = new Set();
  for (const feature of catalog.features) {
    if (typeof feature.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(feature.id) || ids.has(feature.id)) errors.push(`功能 ID 缺失或重复：${feature.id}`);
    ids.add(feature.id);
    if (!translated(feature.name)) errors.push(`${feature.id} 缺少三语名称`);
    for (const platform of platforms) {
      const item = feature.platforms?.[platform];
      if (!item || !statuses.includes(item.status) || !translated(item.reason)) {
        errors.push(`${feature.id}/${platform} 缺少状态或三语说明`); continue;
      }
      if (!Array.isArray(item.source) || item.source.length === 0 || !item.source.every(safePath)) errors.push(`${feature.id}/${platform} 源码依据不存在或路径无效`);
      if (!validationStates.includes(item.validation) || !Array.isArray(item.evidence) || !item.evidence.every(safePath)) errors.push(`${feature.id}/${platform} 验证依据无效`);
      if (item.validation !== 'not-run' && item.evidence?.length === 0) errors.push(`${feature.id}/${platform} 不能在没有依据时声称验收`);
      if (item.status === 'not-applicable' && (item.validation !== 'not-run' || item.evidence?.length)) errors.push(`${feature.id}/${platform} 不适用项不能计入运行验证`);
      if (item.validation === 'simulator' && platform !== 'iOS') errors.push(`${feature.id}/${platform} 不能引用 iOS 模拟器作为本端验收`);
      if (item.validation === 'emulator' && platform !== 'Android') errors.push(`${feature.id}/${platform} 不能引用 Android 模拟器作为本端验收`);
    }
  }
  for (const feature of contract.features ?? []) if (!ids.has(feature.id)) errors.push(`发布合同新增功能尚未登记四端状态：${feature.id}`);
  return errors;
}

const copy = {
  'zh-CN': {
    title: '四端功能对照清单', feature: '功能', details: '四端实现与验证', source: '源码', evidence: '验收依据',
    intro: '本清单记录当前工作区的实现范围，不代表正式发行资格。各功能的本轮验证范围分别记录，具体测试与未验收项见对应报告。源码存在、模拟器通过和真机验收分别记录。',
    legend: '源码接入表示有实现或合同依据。部分表示只能覆盖部分流程或交付包存在差异。未移植表示没有对应实现。系统表示依赖系统能力。不适用表示该项专属其他平台或界面。',
    summary: '平台', hasEvidence: '有运行记录',
    scope: '运行记录包括旧版、模拟器、独立组件和部分流程，可能包含失败结果。此列与实现状态重叠，不能相加或作为通过率。',
    maintenance: '维护方式：修改 JSON 后运行 `node scripts/check-platform-features.mjs --write` 生成三语页面，再运行 `node scripts/check-platform-features.mjs` 检查。现有发布合同新增功能时，缺少任意一端的说明会使仓库检查失败。',
    status: {'source':'源码接入','partial':'部分','not-ported':'未移植','system':'系统','not-applicable':'不适用'},
    validation: {'not-run':'未登记运行记录','simulator':'iOS 模拟器证据','emulator':'Android 模拟器证据','native':'本端原生证据','component':'独立组件记录，未验整包'},
  },
  en: {
    title: 'Feature comparison across four platforms', feature: 'Feature', details: 'Implementation and verification by platform', source: 'Source', evidence: 'Validation evidence',
    intro: 'This catalog describes the current working tree and does not establish release eligibility. Validation scope is recorded per feature; consult its linked report for exact tests and unverified items. Source integration, Simulator results and physical-device acceptance are recorded separately.',
    legend: 'Source indicates code or contract coverage. Partial indicates a subset or a build discrepancy. Not ported indicates a missing implementation. System means platform-managed. N/A identifies an item specific to another platform or interface.',
    summary: 'Platform', hasEvidence: 'Runtime records',
    scope: 'Runtime records may cover older builds, simulators, isolated components, individual steps or failures. They overlap with implementation counts and do not measure a pass rate.',
    maintenance: 'Maintenance: edit the JSON, run `node scripts/check-platform-features.mjs --write` to generate all three pages, then run `node scripts/check-platform-features.mjs`. A new release-contract feature fails repository checks until every platform has a recorded status and explanation.',
    status: {'source':'Source','partial':'Partial','not-ported':'Not ported','system':'System','not-applicable':'N/A'},
    validation: {'not-run':'No runtime record listed','simulator':'iOS Simulator evidence','emulator':'Android Emulator evidence','native':'Native platform evidence','component':'Component only, full package unverified'},
  },
  'zh-TW': {
    title: '四端功能對照清單', feature: '功能', details: '四端實作與驗證', source: '原始碼', evidence: '驗收依據',
    intro: '本清單記錄目前工作區的實作範圍，不代表正式發行資格。各功能的本輪驗證範圍分別記錄，具體測試與未驗收項見對應報告。原始碼存在、模擬器通過和實機驗收分別記錄。',
    legend: '原始碼接入表示有實作或合約依據。部分表示僅涵蓋部分流程或交付套件有差異。未移植表示沒有相應實作。系統表示依賴系統能力。不適用表示該項專屬其他平台或介面。',
    summary: '平台', hasEvidence: '有執行紀錄',
    scope: '執行紀錄包括舊版、模擬器、獨立元件及部分流程，可能包含失敗結果。此欄與實作狀態重疊，不能相加或作為通過率。',
    maintenance: '維護方式：修改 JSON 後執行 `node scripts/check-platform-features.mjs --write` 產生三語頁面，再執行 `node scripts/check-platform-features.mjs` 檢查。現有發行合同新增功能時，缺少任意一端的說明會使儲存庫檢查失敗。',
    status: {'source':'原始碼接入','partial':'部分','not-ported':'未移植','system':'系統','not-applicable':'不適用'},
    validation: {'not-run':'未登記執行紀錄','simulator':'iOS 模擬器證據','emulator':'Android 模擬器證據','native':'本端原生證據','component':'獨立元件紀錄，未驗完整套件'},
  },
};
export function renderCatalog(catalog, language) {
  const text = copy[language];
  const links = (paths) => paths.map((path) => `[${path.split('/').at(-1)}](../${path})`).join(' · ');
  const escape = (value) => value.replaceAll('|', '\\|').replaceAll('\n', ' ');
  const lines = [`# ${text.title}`, '', '[简体中文](platform-features.zh-CN.md) · [繁體中文](platform-features.zh-TW.md) · [English](platform-features.en.md) · [JSON](platform-features.json)', '', text.intro, '', text.legend, '',
    `| ${text.summary} | ${statuses.map(status => text.status[status]).join(' | ')} | ${text.hasEvidence} |`,
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'];
  for (const platform of platforms) {
    const items = catalog.features.map(feature => feature.platforms[platform]);
    const counts = statuses.map(status => items.filter(item => item.status === status).length);
    const evidenceCount = items.filter(item => item.validation !== 'not-run').length;
    lines.push(`| ${platform} | ${counts.join(' | ')} | ${evidenceCount} |`);
  }
  lines.push('', text.scope, '', `| # | ${text.feature} | macOS | Windows | Android | iOS |`, '| ---: | --- | --- | --- | --- | --- |');
  for (const [index, feature] of catalog.features.entries()) {
    lines.push(`| ${index + 1} | [${escape(feature.name[language])}](#item-${feature.id}) | ${platforms.map(platform => text.status[feature.platforms[platform].status]).join(' | ')} |`);
  }
  lines.push('', `## ${text.details}`, '');
  for (const feature of catalog.features) {
    lines.push(`<a id="item-${feature.id}"></a>`, '', `### ${feature.name[language]}`, '',
      `| \`${feature.id}\` | ${text.details} | ${text.source} | ${text.evidence} |`,
      '| --- | --- | --- | --- |');
    for (const platform of platforms) {
      const item = feature.platforms[platform];
      const evidence = item.status === 'not-applicable' ? '—' :
        [text.validation[item.validation], links(item.evidence)].filter(Boolean).join(' · ');
      lines.push(`| ${platform} | **${text.status[item.status]}** · ${escape(item.reason[language])} | ${links(item.source)} | ${evidence} |`);
    }
    lines.push('');
  }
  lines.push(text.maintenance, '');
  return lines.join('\n');
}

export function checkPlatformFeatures({write = false} = {}) {
  const catalog = JSON.parse(readFileSync(resolve(root, 'docs/platform-features.json'), 'utf8'));
  const contract = JSON.parse(readFileSync(resolve(root, 'apps/browser/release-feature-contract.json'), 'utf8'));
  const errors = validateCatalog(catalog, contract);
  if (errors.length) return errors;
  for (const lang of languages) {
    const output = resolve(root, `docs/platform-features.${lang}.md`);
    const expected = renderCatalog(catalog, lang);
    if (write) writeFileSync(output, expected);
    else if (!existsSync(output) || readFileSync(output, 'utf8') !== expected) errors.push(`四端清单三语页面未同步：${lang}`);
  }
  return errors;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkPlatformFeatures({write: process.argv.includes('--write')});
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
  else console.log('四端功能清单通过：功能覆盖、三语说明、源码依据和页面同步。');
}
