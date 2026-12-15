// Copyright 2026 GCSA
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
import {patchedResources} from './patch-resources.mjs';

const download = 'chrome/android/java/src/org/chromium/chrome/browser/download/';
const activity = download + 'AegisTorrentActivity.java';
const resource = 'chrome/browser/resources/aegis/mobile_settings.ts';
const patch = '0434-android-torrent-downloads.patch';
const current = patchedResources('patches-android', [activity, resource],
    '-unify-mobile-settings-and-handle-unloaded-tabs-252.patch');
const manager = current.get(activity);
const added = readFileSync(new URL('../../patches-android/' + patch, import.meta.url), 'utf8')
    .split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).join('\n');

test('Android 的 BT 二级入口随设置语言变化，返回时保留下载面板，浏览不会打开或运行任务', t => {
  const code = ts.transpileModule(current.get(resource), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
  }).outputText;
  for (const [lang, label] of [['zh-CN', 'BT 与磁力下载'], ['zh-TW', 'BT 與磁力下載'],
    ['en-US', 'BT & magnet downloads']]) {
    const dom = new JSDOM(`<html lang="${lang}"><main><header class="page-header"><h1></h1>
      <p class="subtitle"></p></header><section class="downloads"><p class="meta"></p>
      <aegis-download-panel></aegis-download-panel></section></main></html>`,
    {url: 'https://aegis.test/#downloads', runScripts: 'outside-only'});
    const w = dom.window;
    t.after(() => w.close());
    w.scrollTo = () => {};
    w.exports = {};
    w.eval(code);
    const calls = [];
    w.exports.initializeMobileSettings(async action => calls.push(action));
    const panel = w.document.querySelector('aegis-download-panel');
    const link = w.document.querySelector('#mobile-downloads a[href="#torrent"]');
    assert.equal(link.textContent, label);
    for (const hash of ['#torrent', '#downloads', '#home', '#downloads']) {
      w.location.hash = hash;
      w.dispatchEvent(new w.HashChangeEvent('hashchange'));
      assert.equal(w.document.querySelector('#mobile-downloads').hidden, hash === '#home');
      assert.equal(w.document.querySelector('aegis-download-panel'), panel);
    }
    assert.deepEqual(calls, []);
  }
});

test('Android 仅允许普通窗口的前台主框架点击进入磁力预览，自动打开不分发种子', () => {
  assert.match(added, /AegisTorrentActivity"[\s\S]*android:exported="false"/);
  assert.match(added, /!params\.isMainFrame\(\).*params\.isRedirect\(\).*params\.isIncognito\(\)/);
  assert.match(added, /!params\.hasUserGesture\(\).*params\.isBackgroundTabNavigation\(\)/);
  assert.match(added, /browser\.getActivityTab\(\) != tab/);
  assert.match(added, /DownloadOpenSource\.AUTO_OPEN[\s\S]*isOffTheRecord\(req\.mOtrProfileId\)/);
  assert.match(added, /handle\.isSameDocument\(\).*handle\.hasUserGesture\(\)[\s\S]*!mProfile\.isOffTheRecord\(\)/);
  assert.match(manager, /!DownloadUtils\.isDownloadRestrictedByPolicy\(profile\)/);
  assert.match(manager, /setPositiveButton\(t\("同意并下载"[\s\S]*start\(selected\.toString\(\), dht, pex/);
  assert.match(manager, /void onPause\(\)[\s\S]*mForeground = false;[\s\S]*WORKER\.execute\(AegisTorrentActivity::pauseCurrentTask\)/);
});

test('Android 只导出经引擎完成和路径复核的文件，删除不跟随符号链接', () => {
  assert.match(manager, /if \(finished\) \{[\s\S]*writeReceipt\(id, status\)/);
  assert.match(manager, /getNoBackupFilesDir\(\)/);
  assert.match(manager, /!file\.equals\(file\.getCanonicalFile\(\)\)/);
  assert.match(manager, /file\.length\(\) != item\.size/);
  assert.match(manager, /new FileInputStream\(checkedFile\(item\)\)/);
  assert.match(manager, /!Files\.isSymbolicLink\(file\.toPath\(\)\) && file\.isDirectory\(\)/);
  assert.match(manager, /!id\.equals\(sActive\)[\s\S]*AegisTorrentEngine\.task\(id, "remove"\)/);
});

test('Android 重选文件清除上一组文件的超限提示，再次确认仍复核选中总量', () => {
  assert.match(manager, /if \(!java\.util\.Arrays\.equals\(mSelected, selection\)\) notice\(""\);\s*mSelected = selection;\s*showSelection\(\);/);
  assert.match(manager, /if \(!mSelected\[i\]\) continue;[\s\S]*?total \+= files\.optJSONObject\(i\)\.optLong\("size"\);[\s\S]*?if \(cap > 0 && total > cap \* 1048576L\)/);
});
