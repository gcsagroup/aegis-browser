import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateCatalog, checkPlatformFeatures, renderCatalog} from './check-platform-features.mjs';
const catalog = JSON.parse(readFileSync(new URL('../docs/platform-features.json', import.meta.url)));
const contract = JSON.parse(readFileSync(new URL('../apps/browser/release-feature-contract.json', import.meta.url)));

test('实际四端目录及三语页面保持同步', () => assert.deepEqual(checkPlatformFeatures(), []));
test('发布合同新增功能必须登记四端', () => {
  const expanded = {...contract, features: [...contract.features, {id: 'future-feature'}]};
  assert.ok(validateCatalog(catalog, expanded).some((message) => message.includes('future-feature')));
});
test('缺端、重复 ID、缺译文和失效源码路径均失败', () => {
  const broken = structuredClone(catalog);
  delete broken.features[0].platforms.iOS;
  broken.features[1].id = broken.features[0].id;
  delete broken.features[2].platforms.Windows.reason.en;
  broken.features[3].platforms.macOS.source = ['missing-source.cc'];
  assert.equal(validateCatalog(broken, contract).filter((message) => /缺少|重复|不存在/.test(message)).length, 4);
});
test('不能把无依据或模拟器结果当作桌面验收', () => {
  const broken = structuredClone(catalog);
  broken.features[0].platforms.iOS.validation = 'native';
  broken.features[1].platforms.Windows.validation = 'simulator';
  assert.ok(validateCatalog(broken, contract).some((message) => message.includes('没有依据')));
  assert.ok(validateCatalog(broken, contract).some((message) => message.includes('不能引用')));
});
test('Android 模拟器回执只属于 Android', () => {
  const copy = structuredClone(catalog);
  const row = copy.features[0].platforms;
  row.Android.validation = 'emulator';
  row.Android.evidence = row.Android.source;
  assert.deepEqual(validateCatalog(copy, contract), []);
  row.iOS.validation = 'emulator';
  assert.ok(validateCatalog(copy, contract).some((message) => message.includes('不能引用 Android 模拟器')));
});
test('跨会话发现的独立功能需要单列，不能由相邻功能代替', () => {
  const ids = new Set(catalog.features.map(feature => feature.id));
  for (const id of [
    'offline-document-viewer', 'file-open-and-handoff', 'site-user-agent',
    'platform-media-decoders', 'protected-media-drm', 'browser-passkeys',
    'web-app-home-screen', 'scheduled-site-monitors', 'ocr-service-choice',
    'model-provider-formats', 'private-profile-isolation',
  ]) {
    assert.ok(ids.has(id), `缺少独立功能 ${id}`);
  }
});


test('每项功能的四端实现、源码与验证记录均可在三语页面查阅', () => {
  for (const lang of catalog.languages) {
    const page = renderCatalog(catalog, lang);
    const blocks = page.split('<a id="item-').slice(1);
    assert.equal(blocks.length, catalog.features.length);
    for (const [index, feature] of catalog.features.entries()) {
      const block = blocks[index];
      assert.ok(block.startsWith(feature.id + '"'));
      assert.ok(page.includes(`](#item-${feature.id})`));
      for (const platform of catalog.platforms) {
        const row = block.split('\n').find(line => line.startsWith(`| ${platform} |`));
        const item = feature.platforms[platform];
        assert.ok(row?.includes(item.reason[lang].replaceAll('|', '\\|').replaceAll('\n', ' ')));
        for (const path of [...item.source, ...item.evidence]) assert.ok(row.includes(`](../${path})`));
      }
    }
  }
});

test('平台专属项不能作为其他平台的运行证据', () => {
  const copy = structuredClone(catalog);
  const item = copy.features.find(feature => feature.id === 'windows-uninstall-localization').platforms.iOS;
  assert.equal(item.status, 'not-applicable');
  item.validation = 'simulator';
  item.evidence = item.source;
  assert.ok(validateCatalog(copy, contract).some(message => message.includes('不适用项')));
});

test('三语汇总逐端统计实现与运行记录，运行记录不重复计入实现总数', () => {
  for (const lang of catalog.languages) {
    const lines = renderCatalog(catalog, lang).split('<a id="item-')[0].split('\n');
    for (const platform of catalog.platforms) {
      const items = catalog.features.map(feature => feature.platforms[platform]);
      const counts = ['source', 'partial', 'not-ported', 'system', 'not-applicable']
          .map(status => items.filter(item => item.status === status).length);
      assert.equal(counts.reduce((a, b) => a + b, 0), catalog.features.length);
      const records = items.filter(item => item.validation !== 'not-run').length;
      assert.ok(lines.includes(`| ${platform} | ${counts.join(' | ')} | ${records} |`));
    }
    for (const [index, feature] of catalog.features.entries()) {
      assert.ok(lines.some(line => line.startsWith(`| ${index + 1} | [`) && line.includes(`](#item-${feature.id})`)));
    }
  }
});

test('三语页面将单独组件的结果与原生整包运行分开', () => {
  const copy = structuredClone(catalog);
  const item = copy.features[0].platforms.Windows;
  item.validation = 'component';
  item.evidence = [];
  assert.ok(validateCatalog(copy, contract).some(message => message.includes('没有依据')));
  item.evidence = [item.source[0]];
  for (const [language, marker] of [['zh-CN', '独立组件记录'], ['zh-TW', '獨立元件紀錄'], ['en', 'Component only']]) {
    const block = renderCatalog(copy, language).split('<a id="item-')[1];
    assert.ok(block.split('\n').some(line => line.startsWith('| Windows |') && line.includes(marker)));
  }
});
