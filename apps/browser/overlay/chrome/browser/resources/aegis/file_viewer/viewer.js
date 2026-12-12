// Copyright 2026 GCSA
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const chromiumOrigin = 'chrome://aegis';
  const maxBytes = 20 * 1024 * 1024;
  const rowCount = 80, columnCount = 16, pageSize = 32768;
  let file = null, result = null, job = null, timer = null, blobWorker = null;
  let rowPage = 0, colPage = 0, source = false, match = null, lastQuery = '';
  const notify = value => { $('status').textContent = value; };

  // 仅允许此应用静态 Worker；文档提供的字符串永远不进入脚本 URL。
  const workerPolicy = globalThis.trustedTypes?.createPolicy('aegis-file-scripts', {
    createScriptURL(value) {
      if (value !== 'worker.js' && (!blobWorker || value !== blobWorker)) throw new Error();
      return value;
    },
  });
  const sheets = () => result.sheets[Number($('sheet').value || 0)];
  const plain = () => result.kind === 'text' || (result.kind === 'markdown' && source);
  const setHidden = (id, hide) => { $(id).hidden = hide; };
  const element = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  function stop() {
    if (job) job.terminate();
    job = null; clearTimeout(timer); setHidden('cancel', true);
  }
  function reset() {
    stop(); result = null; rowPage = 0; colPage = 0; source = false; match = null; lastQuery = '';
    for (const id of ['find', 'copy', 'source', 'pages', 'sheet-tools', 'encoding-label']) setHidden(id, true);
    $('page').replaceChildren(); $('sheet').replaceChildren(); $('query').value = '';
  }
  function fail(message) {
    stop(); notify(message);
    if (window.parent !== window) window.parent.postMessage({type: 'aegis-file-error'}, chromiumOrigin);
  }
  function columnName(index) {
    let name = '';
    for (index++; index > 0; index = Math.floor((index - 1) / 26))
      name = String.fromCharCode(65 + (index - 1) % 26) + name;
    return name;
  }
  function pages(current, total, column, columns) {
    const horizontal = columns > 1;
    setHidden('pages', total < 2 && !horizontal);
    $('previous').disabled = current === 0; $('next').disabled = current + 1 >= total;
    for (const id of ['left', 'right']) setHidden(id, !horizontal);
    $('left').disabled = column === 0; $('right').disabled = column + 1 >= columns;
    $('position').textContent = (current + 1) + ' / ' + total + (horizontal ? ' · 列 ' + columnName(column * columnCount) + ' 起' : '');
  }
  function showGrid() {
    const sheet = sheets(), start = rowPage * rowCount, left = colPage * columnCount;
    const table = element('table'); table.className = 'grid';
    const header = table.createTHead().insertRow();
    header.append(element('th', '行'));
    for (let col = left; col < Math.min(left + columnCount, sheet.columns); col++) header.append(element('th', columnName(col)));
    const body = table.createTBody(), rows = new Map();
    for (let row = start; row < Math.min(start + rowCount, sheet.rows); row++) {
      const line = body.insertRow();
      const heading = element('th', String(row + 1)); heading.scope = 'row'; line.append(heading);
      for (let col = left; col < Math.min(left + columnCount, sheet.columns); col++) line.insertCell();
      rows.set(row, line);
    }
    for (const cell of sheet.cells) {
      const [row, col, value, missing] = cell;
      if (row < start || !rows.has(row) || col < left || col >= left + columnCount) continue;
      const td = rows.get(row).cells[col - left + 1];
      td.textContent = value;
      if (missing) td.append(element('small', '（文件未保存计算结果）'));
      if (match === cell) td.className = 'match';
    }
    $('page').replaceChildren(sheet.cells.length ? table : element('p', '此工作表为空。'));
    pages(rowPage, Math.max(1, Math.ceil(sheet.rows / rowCount)), colPage, Math.max(1, Math.ceil(sheet.columns / columnCount)));
  }
  function showText() {
    const text = result.text;
    let start = rowPage * pageSize, end = Math.min(text.length, start + pageSize);
    if (start && /[\uDC00-\uDFFF]/.test(text.charAt(start))) start++;
    if (end < text.length && /[\uDC00-\uDFFF]/.test(text.charAt(end))) end++;
    const pre = element('pre');
    if (typeof match === 'number' && match >= start && match < end) {
      const length = $('query').value.length;
      pre.append(text.slice(start, match), element('mark', text.slice(match, match + length)), text.slice(match + length, end));
    } else pre.textContent = text.slice(start, end);
    $('page').replaceChildren(pre);
    pages(rowPage, Math.max(1, Math.ceil(text.length / pageSize)), 0, 1);
  }
  const allowedTags = ['p', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li',
    'table', 'tbody', 'thead', 'tr', 'td', 'th', 'strong', 'em', 'b', 'i', 'u', 's', 'del', 'sup', 'sub',
    'blockquote', 'br', 'hr', 'pre', 'code', 'img'];
  globalThis.DOMPurify.addHook('uponSanitizeAttribute', (node, attr) => {
    if (attr.attrName === 'src' && (node.nodeName !== 'IMG' ||
        !/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(attr.attrValue))) attr.keepAttr = false;
    if (['colspan', 'rowspan'].includes(attr.attrName) && !/^[1-9]\d{0,2}$/.test(attr.attrValue)) attr.keepAttr = false;
  });
  function draw() {
    if (!result) return;
    if (result.kind === 'sheet') return showGrid();
    if (plain()) return showText();
    const article = element('article'); article.append(result.fragment.cloneNode(true)); $('page').replaceChildren(article);
    setHidden('pages', true);
  }
  function receive(value) {
    stop();
    if (value.kind === 'markdown' || value.kind === 'word') {
      const {markupBytes, ...metadata} = value;
      // 文档排版只在接收时清理一次。查找和切换原文只使用已清理的节点。
      const fragment = globalThis.DOMPurify.sanitize(new TextDecoder().decode(markupBytes), {
        ALLOWED_TAGS: allowedTags, ALLOWED_ATTR: ['src', 'alt', 'colspan', 'rowspan'],
        ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, RETURN_DOM_FRAGMENT: true,
      });
      result = {...metadata, fragment};
    } else {
      result = value;
    }
    notify('');
    setHidden('find', false);
    setHidden('copy', !['text', 'markdown'].includes(result.kind));
    setHidden('source', result.kind !== 'markdown');
    $('source').textContent = '查看原文';
    if (result.encoding && $('encoding').value === 'auto') $('encoding').options[0].textContent = '自动（' + result.encoding.toUpperCase() + '）';
    if (result.kind === 'sheet') {
      result.sheets.forEach((sheet, i) => { const option = element('option', sheet.name); option.value = i; $('sheet').append(option); });
      setHidden('sheet-tools', false);
    }
    draw();
  }
  function load() {
    const encoding = $('encoding').value;
    reset(); $('filename').textContent = file.name;
    setHidden('encoding-label', !/\.(txt|log|json|csv|md|markdown)$/i.test(file.name));
    notify('正在读取…'); setHidden('cancel', false);
    try {
      const url = blobWorker || 'worker.js';
      const current = new Worker(workerPolicy ? workerPolicy.createScriptURL(url) : url);
      job = current;
      // 回调与本次任务绑定；取消或切换文件后丢弃旧回复。
      current.onmessage = ({data}) => {
        if (current !== job) return;
        if (data.error) fail(data.error);
        else { try { receive(data.result); } catch { fail('文件内容无法显示。'); } }
      };
      current.onerror = () => { if (current === job) fail('文件读取组件未能启动。'); };
      timer = setTimeout(() => { if (current === job) fail('读取时间过长，请使用其他应用打开。'); }, 30000);
      current.postMessage({name: file.name, bytes: file.bytes, encoding});
    } catch { fail('文件读取组件未能启动。'); }
  }
  function openBytes(name, value) {
    reset(); file = null; $('encoding').value = 'auto'; $('encoding').options[0].textContent = '自动';
    if (typeof name !== 'string') return fail('无效的文件名。');
    $('filename').textContent = name;
    const bytes = new Uint8Array(value);
    if (bytes.byteLength > maxBytes) return fail('文件超过 20 MiB，请使用其他应用打开。');
    file = {name, bytes: bytes.buffer}; load();
  }
  function openBase64(name, value) {
    if (typeof value !== 'string' || value.length > 4 * Math.ceil(maxBytes / 3)) { reset(); file = null; return fail('文件超过 20 MiB。'); }
    try { openBytes(name, Uint8Array.from(atob(value), char => char.charCodeAt(0))); }
    catch { reset(); file = null; fail('无法读取文件内容。'); }
  }
  function installWorkerSource(sourceCode) {
    if (location.protocol !== 'file:' || typeof sourceCode !== 'string') return;
    if (blobWorker) URL.revokeObjectURL(blobWorker);
    blobWorker = URL.createObjectURL(new Blob([sourceCode], {type: 'text/javascript'}));
  }
  function findNext() {
    const query = $('query').value;
    if (!query || !result) return;
    if (query !== lastQuery) { match = null; lastQuery = query; }
    let found = false;
    if (result.kind === 'sheet') {
      const cells = sheets().cells;
      const index = match ? cells.indexOf(match) : -1;
      for (let offset = 1; offset <= cells.length; offset++) {
        const cell = cells[(index + offset) % cells.length];
        if (!cell[2].includes(query)) continue;
        match = cell; rowPage = Math.floor(cell[0] / rowCount); colPage = Math.floor(cell[1] / columnCount);
        showGrid(); found = true; break;
      }
    } else if (plain()) {
      let index = result.text.indexOf(query, typeof match === 'number' ? match + 1 : 0);
      if (index < 0) index = result.text.indexOf(query);
      if (index >= 0) { match = index; rowPage = Math.floor(index / pageSize); showText(); found = true; }
    } else {
      draw();
      const walker = document.createTreeWalker($('page'), NodeFilter.SHOW_TEXT);
      let count = 0, first = null, chosen = null;
      for (let node; (node = walker.nextNode()) && !chosen;) {
        for (let pos = node.data.indexOf(query); pos >= 0; pos = node.data.indexOf(query, pos + query.length)) {
          const hit = {node, pos, count: count++};
          if (!first) first = hit;
          if (typeof match !== 'number' || hit.count > match) { chosen = hit; break; }
        }
      }
      const hit = chosen || first;
      if (hit) {
        const range = document.createRange();
        range.setStart(hit.node, hit.pos); range.setEnd(hit.node, hit.pos + query.length);
        range.surroundContents(element('mark')); match = hit.count; found = true;
      }
    }
    if (found) $('page').querySelector('mark, .match')?.scrollIntoView({block: 'nearest', inline: 'nearest'});
    notify(found ? '' : '未找到匹配内容。');
  }
  $('find').onsubmit = event => { event.preventDefault(); findNext(); };
  $('encoding').onchange = load;
  $('sheet').onchange = () => { rowPage = 0; colPage = 0; match = null; notify(''); draw(); };
  $('source').onclick = () => { source = !source; match = null; rowPage = 0; $('source').textContent = source ? '查看排版' : '查看原文'; draw(); };
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(result.text); notify('已复制文本。'); }
    catch { const range = document.createRange(); range.selectNodeContents($('page')); getSelection().removeAllRanges(); getSelection().addRange(range); notify('已选中本页内容，可使用系统复制。'); }
  };
  $('cancel').onclick = () => { stop(); notify('已取消读取。'); };
  $('previous').onclick = () => { rowPage--; draw(); };
  $('next').onclick = () => { rowPage++; draw(); };
  $('left').onclick = () => { colPage--; draw(); };
  $('right').onclick = () => { colPage++; draw(); };
  globalThis.AegisFiles = {openBytes, openBase64, installWorkerSource};
  if (parent !== window) {
    addEventListener('message', event => {
      if (event.origin !== chromiumOrigin || event.source !== parent) return;
      const data = event.data;
      if (data?.type === 'aegis-file-open' && data.bytes instanceof ArrayBuffer) openBytes(data.name, data.bytes);
      if (data?.type === 'aegis-file-ready-request') parent.postMessage({type: 'aegis-file-ready'}, chromiumOrigin);
    });
    parent.postMessage({type: 'aegis-file-ready'}, chromiumOrigin);
  }
  addEventListener('pagehide', () => { stop(); if (blobWorker) URL.revokeObjectURL(blobWorker); });
})();
