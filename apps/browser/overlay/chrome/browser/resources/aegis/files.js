// Copyright 2026 GCSA
import {sendWithPromise} from 'chrome://resources/js/cr.js';

import '/strings.m.js';
import {loadTimeData} from 'chrome://resources/js/load_time_data.js';
import './enhancements_shared/i18n.js';

const locale = loadTimeData.getString('aegisLocale');
globalThis.AegisI18n.setLocale(locale);
globalThis.AegisI18n.translate(document);
document.documentElement.lang = locale;
const $ = id => document.getElementById(id);
const frame = $('reader');
const viewerOrigin = 'chrome-untrusted://aegis-files';
const maxBytes = 20 * 1024 * 1024;
const nativeTypes = new Map([
  ['pdf', 'application/pdf'], ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'], ['webp', 'image/webp'], ['bmp', 'image/bmp'], ['avif', 'image/avif'],
]);
let generation = 0, ready = false, pending = null, blobUrl = '', localFile = null, hasNativeFile = false;
const say = text => { $('notice').textContent = globalThis.AegisI18n.t(text); };
function reset() {
  ++generation; pending = null; localFile = null; hasNativeFile = false;
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  blobUrl = '';
  for (const id of ['external', 'original', 'native']) {
    $(id).hidden = true; $(id).removeAttribute('href');
  }
  frame.hidden = true; say('');
  return generation;
}
function deliver() {
  if (!ready || !pending) return;
  const {name, bytes} = pending;
  pending = null; frame.hidden = false;
  frame.contentWindow.postMessage({type: 'aegis-file-open', name, bytes, locale}, viewerOrigin, [bytes]);
}
function setFile(name, bytes) { pending = {name, bytes}; say(''); deliver(); }
addEventListener('message', event => {
  if (event.origin !== viewerOrigin || event.source !== frame.contentWindow) return;
  if (event.data?.type === 'aegis-file-ready') {
    ready = true;
    frame.contentWindow.postMessage({type: 'aegis-file-locale', locale}, viewerOrigin);
    deliver();
  }
});
function requestReady() { frame.contentWindow.postMessage({type: 'aegis-file-ready-request'}, viewerOrigin); }
frame.addEventListener('load', requestReady);
requestReady();

async function choose(file) {
  if (!file) return;
  const ticket = reset();
  // 清除旧原件的交接凭证，确保当前文件的按钮只作用于本次选择。
  if (location.hash) history.replaceState(null, '', location.pathname);
  localFile = file;
  const ext = file.name.toLowerCase().split('.').pop();
  const mime = nativeTypes.get(ext) ?? 'application/octet-stream';
  blobUrl = URL.createObjectURL(file.slice(0, file.size, mime));
  const original = $('original');
  original.href = blobUrl; original.download = file.name; original.hidden = false;
  $('external').hidden = !navigator.canShare?.({files: [file]});
  if (mime !== 'application/octet-stream') {
    const open = $('native'); open.href = blobUrl; open.hidden = false;
    say(file.name); return;
  }
  if (file.size > maxBytes) { say('文件超过 20 MiB，可保存原件或使用系统应用打开。'); return; }
  try {
    const bytes = await file.arrayBuffer();
    if (generation === ticket) setFile(file.name, bytes);
  } catch { if (generation === ticket) say('无法读取所选文件。'); }
}
const platform = navigator.userAgentData?.platform || navigator.userAgent;
const desktop = /mac|win/i.test(platform);
if (desktop || /android/i.test(platform)) {
  $('system-picker').hidden = false; $('local-picker').hidden = true;
  $('system-picker').onclick = async () => {
    try { if (await sendWithPromise('aegisPickPreviewFile')) return; } catch {}
    $('system-picker').hidden = true; $('local-picker').hidden = false;
    say('请点击“打开文件”重新选择。');
  };
}
$('picker').addEventListener('change', event => { choose(event.target.files[0]); event.target.value = ''; });
// 桌面交给 Chromium 的原生拖放，以便用户随后能用系统应用打开同一原件。
addEventListener('dragover', event => { if (!desktop && event.dataTransfer.types.includes('Files')) event.preventDefault(); });
addEventListener('drop', event => {
  if (desktop || !event.dataTransfer.types.includes('Files')) return;
  event.preventDefault(); choose(event.dataTransfer.files[0]);
});
async function takeFile() {
  const ticket = reset();
  if (!location.hash) { frame.hidden = false; return; }
  say('正在读取…');
  try {
    const doc = await sendWithPromise('aegisTakePreviewFile');
    if (ticket !== generation) return;
    hasNativeFile = Boolean(doc?.canOpenExternally);
    $('external').hidden = !hasNativeFile;
    if (doc?.error) {
      const errors = {expired: '文件授权已失效，请重新打开文件。', 'too-large': '文件超过 20 MiB，请使用其他应用打开。', unreadable: '无法读取原文件。'};
      say(Object.hasOwn(errors, doc.error) ? errors[doc.error] : '无法读取文件，请重新打开。'); return;
    }
    if (!doc || typeof doc.name !== 'string' || typeof doc.base64 !== 'string' ||
        doc.base64.length > 4 * Math.ceil(maxBytes / 3)) throw new Error();
    const bytes = Uint8Array.from(atob(doc.base64), ch => ch.charCodeAt(0));
    if (bytes.length > maxBytes) throw new Error();
    setFile(doc.name, bytes.buffer);
  } catch { if (ticket === generation) say('文件授权已失效，请重新打开文件。'); }
}
$('external').onclick = async () => {
  try {
    if (hasNativeFile) {
      if (!await sendWithPromise('aegisOpenPreviewExternally')) say('系统无法打开此文件。');
    } else if (localFile) await navigator.share({files: [localFile]});
  } catch (error) { if (error.name !== 'AbortError') say('系统无法打开此文件。'); }
};
addEventListener('hashchange', takeFile);
addEventListener('pagehide', () => { if (blobUrl) URL.revokeObjectURL(blobUrl); });
takeFile();
