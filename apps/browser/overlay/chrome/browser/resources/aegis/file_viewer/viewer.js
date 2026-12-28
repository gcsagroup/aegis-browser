// Copyright 2026 GCSA
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const chromiumOrigin = 'chrome://aegis';
  const maxBytes = 20 * 1024 * 1024;
  const rowCount = 80, columnCount = 16, pageSize = 32768;
  let file = null, result = null, job = null, timer = null, blobWorker = null;
  let rowPage = 0, colPage = 0, source = false, match = null, lastQuery = '';
  // 只翻译阅读器控件及已知状态，文件名、表格和正文均按原文显示。
  const labels = {
    '文件预览': ['File preview', '檔案預覽'],
    '查找内容': ['Find text', '尋找內容'],
    '查找下一个': ['Find next', '尋找下一個'],
    '编码': ['Encoding', '編碼'],
    '自动': ['Auto', '自動'],
    '本机预览 · 只读': ['On device · Read-only', '本機預覽 · 唯讀'],
    '复制文本': ['Copy text', '複製文字'],
    '查看原文': ['View source', '檢視原文'],
    '查看排版': ['View formatted', '檢視排版'],
    '取消读取': ['Cancel', '取消讀取'],
    '请选择要查看的文件。': ['Choose a file to preview.', '請選擇要檢視的檔案。'],
    '工作表': ['Sheet', '工作表'],
    '预览分页': ['Preview pages', '預覽分頁'],
    '上一页': ['Previous', '上一頁'],
    '下一页': ['Next', '下一頁'],
    '上一组列': ['Previous columns', '上一組欄'],
    '下一组列': ['Next columns', '下一組欄'],
    '行': ['Row', '列'],
    '（文件未保存计算结果）': ['(No saved result)', '（檔案未儲存計算結果）'],
    '此工作表为空。': ['This sheet is empty.', '此工作表是空的。'],
    '正在读取…': ['Reading…', '正在讀取…'],
    '文件内容无法显示。': ['Cannot display the file contents.', '無法顯示檔案內容。'],
    '文件读取组件未能启动。': ['The file reader could not start.', '無法啟動檔案閱讀器。'],
    '读取时间过长，请使用其他应用打开。': ['Reading timed out. Open the file in another app.', '讀取逾時，請使用其他 App 開啟。'],
    '无效的文件名。': ['Invalid filename.', '檔案名稱無效。'],
    '文件超过 20 MiB，请使用其他应用打开。': ['File exceeds 20 MiB. Open it in another app.', '檔案超過 20 MiB，請使用其他 App 開啟。'],
    '文件超过 20 MiB。': ['File exceeds 20 MiB.', '檔案超過 20 MiB。'],
    '无法读取文件内容。': ['Cannot read file contents.', '無法讀取檔案內容。'],
    '未找到匹配内容。': ['No matches.', '找不到相符內容。'],
    '已复制文本。': ['Text copied.', '已複製文字。'],
    '已选中本页内容，可使用系统复制。': ['Page selected. Use the system copy command.', '已選取本頁內容，可使用系統複製。'],
    '已取消读取。': ['Reading cancelled.', '已取消讀取。'],
    'CSV 的引号未闭合。': ['Unclosed quote in CSV.', 'CSV 的引號未閉合。'],
    'Markdown 文件超过 2 MiB。': ['Markdown file exceeds 2 MiB.', 'Markdown 檔案超過 2 MiB。'],
    '不支持所选编码。': ['Unsupported encoding.', '不支援所選編碼。'],
    '工作簿中没有可显示的工作表。': ['No sheets to display.', '活頁簿中沒有可顯示的工作表。'],
    '工作簿文本过多，请使用其他应用打开。': ['Too much workbook text. Open it in another app.', '活頁簿文字過多，請使用其他 App 開啟。'],
    '工作簿超过 15 万个有内容的单元格，请使用其他应用打开。': ['Workbook exceeds 150,000 populated cells. Open it in another app.', '活頁簿超過 15 萬個非空白儲存格，請使用其他 App 開啟。'],
    '文件展开后过大，请使用其他应用打开。': ['Expanded file is too large. Open it in another app.', '檔案解壓縮後過大，請使用其他 App 開啟。'],
    '文件结构损坏或与扩展名不符。': ['File is damaged or does not match its extension.', '檔案結構損毀或與副檔名不符。'],
    '文件结构过大或不受支持。': ['File structure is too large or unsupported.', '檔案結構過大或不受支援。'],
    '文档内容过大，请使用其他应用打开。': ['Document is too large. Open it in another app.', '文件內容過大，請使用其他 App 開啟。'],
    '无效的阅读组件。': ['Invalid file reader.', '閱讀元件無效。'],
    '无法按所选编码读取，请切换文本编码。': ['Cannot read this encoding. Select a different one.', '無法以所選編碼讀取，請切換文字編碼。'],
    '无法读取此文件，请检查文件是否损坏或使用其他应用打开。': ['Cannot read this file. Check for damage or open it in another app.', '無法讀取此檔案，請檢查檔案是否損毀或使用其他 App 開啟。'],
    '检测到二进制数据，请核对文件或切换文本编码。': ['Binary data detected. Check the file or change the encoding.', '偵測到二進位資料，請確認檔案或切換文字編碼。'],
    '此文件使用了不支持的压缩方式。': ['Unsupported compression method.', '此檔案使用了不支援的壓縮方式。'],
    '此文件已加密，请使用其他应用打开。': ['This file is encrypted. Open it in another app.', '此檔案已加密，請使用其他 App 開啟。'],
    '此格式请使用其他应用打开。': ['Open this format in another app.', '請使用其他 App 開啟此格式。'],
    '表格超过 15 万个有内容的单元格，请使用其他应用打开。': ['Table exceeds 150,000 populated cells. Open it in another app.', '表格超過 15 萬個非空白儲存格，請使用其他 App 開啟。'],
  };
  let language = 'zh-CN';
  const translations = new Map(Object.entries(labels));
  function text(key) {
    const entry = translations.get(key);
    if (language === 'zh-CN' || !entry) return key;
    return language === 'en' ? entry[0] : entry[1];
  }
  function setLocale(locale) {
    if (typeof locale !== 'string') return;
    language = /^zh[-_](TW|HK|MO|Hant)/i.test(locale) ? 'zh-TW' : /^zh/i.test(locale) ? 'zh-CN' : 'en';
    document.documentElement.lang = language;
    document.title = text('文件预览');
    if (!file) $('filename').textContent = document.title;
    $('read-only').textContent = text('本机预览 · 只读');
    $('query').placeholder = text('查找内容');
    $('query').setAttribute('aria-label', text('查找内容'));
    $('find').querySelector('button').textContent = text('查找下一个');
    $('encoding-label').firstChild.nodeValue = text('编码') + ' ';
    $('sheet-tools').querySelector('label').firstChild.nodeValue = text('工作表') + ' ';
    $('sheet-tools').setAttribute('aria-label', text('工作表'));
    $('pages').setAttribute('aria-label', text('预览分页'));
    for (const [id, key] of Object.entries({copy: '复制文本', source: '查看原文', cancel: '取消读取',
        previous: '上一页', next: '下一页', left: '上一组列', right: '下一组列'})) {
      $(id).textContent = text(key);
    }
    if (!file) notify('请选择要查看的文件。');
  }
  const notify = value => { $('status').textContent = text(value); };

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
    $('position').textContent = (current + 1) + ' / ' + total + (horizontal ? (language === 'en' ? ' · Column ' : language === 'zh-TW' ? ' · 欄 ' : ' · 列 ') + columnName(column * columnCount) : '');
  }
  function showGrid() {
    const sheet = sheets(), start = rowPage * rowCount, left = colPage * columnCount;
    const table = element('table'); table.className = 'grid';
    const header = table.createTHead().insertRow();
    header.append(element('th', text('行')));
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
      if (missing) td.append(element('small', text('（文件未保存计算结果）')));
      if (match === cell) td.className = 'match';
    }
    $('page').replaceChildren(sheet.cells.length ? table : element('p', text('此工作表为空。')));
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
    $('source').textContent = text('查看原文');
    if (result.encoding && $('encoding').value === 'auto') $('encoding').options[0].textContent = text('自动') + ' (' + result.encoding.toUpperCase() + ')';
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
    reset(); file = null; $('encoding').value = 'auto'; $('encoding').options[0].textContent = text('自动');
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
  $('source').onclick = () => {
    // 排版和原文高度不同，以文档比例保留进度。长文本按实际分页换算。
    const scroller = document.scrollingElement;
    const progress = scroller ? scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight) : 0;
    const count = Math.max(1, Math.ceil(result.text.length / pageSize));
    const ratio = source ? (rowPage + progress) / count : progress;
    source = !source;
    match = null;
    rowPage = source ? Math.min(count - 1, Math.floor(ratio * count)) : 0;
    $('source').textContent = text(source ? '查看排版' : '查看原文');
    draw();
    if (scroller) {
      const local = source ? ratio * count - rowPage : ratio;
      scroller.scrollTop = local * Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    }
  };
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(result.text); notify('已复制文本。'); }
    catch { const range = document.createRange(); range.selectNodeContents($('page')); getSelection().removeAllRanges(); getSelection().addRange(range); notify('已选中本页内容，可使用系统复制。'); }
  };
  $('cancel').onclick = () => { stop(); notify('已取消读取。'); };
  $('previous').onclick = () => { rowPage--; draw(); };
  $('next').onclick = () => { rowPage++; draw(); };
  $('left').onclick = () => { colPage--; draw(); };
  $('right').onclick = () => { colPage++; draw(); };
  globalThis.AegisFiles = {setLocale, openBytes, openBase64, installWorkerSource};
  if (parent !== window) {
    addEventListener('message', event => {
      if (event.origin !== chromiumOrigin || event.source !== parent) return;
      const data = event.data;
      if (data?.type === 'aegis-file-locale' && !file) setLocale(data.locale);
      if (data?.type === 'aegis-file-open' && data.bytes instanceof ArrayBuffer) {
        setLocale(data.locale);
        openBytes(data.name, data.bytes);
      }
      if (data?.type === 'aegis-file-ready-request') parent.postMessage({type: 'aegis-file-ready'}, chromiumOrigin);
    });
    parent.postMessage({type: 'aegis-file-ready'}, chromiumOrigin);
  }
  addEventListener('pagehide', () => { stop(); if (blobWorker) URL.revokeObjectURL(blobWorker); });
})();
