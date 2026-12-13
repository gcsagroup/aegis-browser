// Copyright 2026 GCSA
// 解析仅在可终止的 Worker 中进行，返回普通文本、表格数据或待清理的排版内容。
(() => {
  'use strict';
  const MiB = 1024 * 1024;
  const maxFileBytes = 20 * MiB;
  const maxCells = 150000;
  const invalidFile = '文件结构损坏或与扩展名不符。';
  const encrypted = '此文件已加密，请使用其他应用打开。';
  const fail = message => { throw new Error(message); };
  const same = (a, b) => a.length === b.length && a.every((value, index) => value === b.at(index));

  // 同时核对目录、本地文件头和实际展开量，避免仅依赖压缩包自报的大小。
  async function readOfficeParts(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = index => view.getUint16(index, true);
    const u32 = index => view.getUint32(index, true);
    let end = bytes.length - 22;
    const lower = Math.max(0, end - 65535);
    while (end >= lower && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length)) end--;
    if (end < lower || u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10)) fail(invalidFile);
    const count = u16(end + 10);
    const directory = u32(end + 16);
    if (count > 4096 || directory + u32(end + 12) !== end) fail('文件结构过大或不受支持。');
    let pos = directory, expanded = 0;
    const parts = new Set();
    for (let i = 0; i < count; i++) {
      if (pos + 46 > end || u32(pos) !== 0x02014b50) fail(invalidFile);
      const method = u16(pos + 10), flags = u16(pos + 8);
      const packed = u32(pos + 20), size = u32(pos + 24);
      const nameSize = u16(pos + 28), local = u32(pos + 42);
      const next = pos + 46 + nameSize + u16(pos + 30) + u16(pos + 32);
      if (flags & 1) fail(encrypted);
      if (next > end || local + 30 > directory || u32(local) !== 0x04034b50 ||
          u16(local + 8) !== method || u16(local + 6) !== flags) fail(invalidFile);
      const rawName = bytes.subarray(pos + 46, pos + 46 + nameSize);
      const name = new TextDecoder().decode(rawName);
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      if (!same(rawName, bytes.subarray(local + 30, local + 30 + u16(local + 26))) ||
          start + packed > directory || parts.has(name) || name.includes('\\') ||
          name.startsWith('/') || name.split('/').includes('..')) fail(invalidFile);
      parts.add(name);
      expanded += size;
      if (size > 24 * MiB || expanded > 48 * MiB) fail('文件展开后过大，请使用其他应用打开。');
      if (!(flags & 8) && (u32(local + 18) !== packed || u32(local + 22) !== size)) fail(invalidFile);
      if (method === 0) {
        if (size !== packed) fail(invalidFile);
      } else if (method === 8) {
        // 从内存直接供给解压流，兼容 WebKit 的本地文件 Worker。
        const stream = new ReadableStream({start(controller) {
          controller.enqueue(bytes.subarray(start, start + packed)); controller.close();
        }})
          .pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        let actual = 0;
        try {
          for (;;) {
            const chunk = await stream.read();
            if (chunk.done) break;
            actual += chunk.value.byteLength;
            if (actual > size) {
              await stream.cancel();
              break;
            }
          }
        } catch (error) {
          throw new Error(invalidFile, {cause: error});
        } finally {
          stream.releaseLock();
        }
        if (actual !== size) fail(invalidFile);
      } else fail('此文件使用了不支持的压缩方式。');
      pos = next;
    }
    if (pos !== end) fail(invalidFile);
    return parts;
  }

  function decodeText(bytes, requested) {
    let encoding = requested;
    if (!encoding || encoding === 'auto') {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
      else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
      else {
        try { new TextDecoder('utf-8', {fatal: true}).decode(bytes); encoding = 'utf-8'; }
        catch { encoding = 'gb18030'; }
      }
    }
    if (!['utf-8', 'utf-16le', 'utf-16be', 'gb18030'].includes(encoding)) fail('不支持所选编码。');
    let text;
    try { text = new TextDecoder(encoding, {fatal: true}).decode(bytes); }
    catch { fail('无法按所选编码读取，请切换文本编码。'); }
    if (text.includes('\u0000')) fail('检测到二进制数据，请核对文件或切换文本编码。');
    return {text, encoding};
  }

  // CSV 不做格式猜测和类型转换。看似 HTML、日期或公式的字段仍是原文。
  function readCSV(text) {
    const cells = [];
    let pos = 0, row = 0, col = 0, rows = 0, columns = 0;
    const delimiter = /[,\r\n]/g;
    while (pos < text.length) {
      let value;
      if (text.charAt(pos) === '"') {
        const parts = [];
        pos++;
        for (;;) {
          const quote = text.indexOf('"', pos);
          if (quote < 0) fail('CSV 的引号未闭合。');
          parts.push(text.slice(pos, quote));
          pos = quote + 1;
          if (text.charAt(pos) !== '"') break;
          parts.push('"'); pos++;
        }
        value = parts.join('');
      } else {
        delimiter.lastIndex = pos;
        const end = delimiter.exec(text)?.index ?? text.length;
        value = text.slice(pos, end); pos = end;
      }
      if (value.length) {
        if (cells.length >= maxCells) fail('表格超过 15 万个有内容的单元格，请使用其他应用打开。');
        cells.push([row, col, value, false]);
      }
      rows = row + 1; columns = Math.max(columns, col + 1);
      if (pos === text.length) break;
      const next = text.charAt(pos++);
      if (next === ',') {
        col++; columns = Math.max(columns, col + 1);
      } else if (next === '\r' || next === '\n') {
        if (next === '\r' && text.charAt(pos) === '\n') pos++;
        row++; col = 0;
      } else fail('CSV 引号后的分隔符无效。');
    }
    return [{name: 'CSV', cells, rows, columns}];
  }

  function readWorkbook(bytes) {
    const XLSX = self.XLSX;
    const workbook = XLSX.read(bytes, {type: 'array', cellHTML: false, cellFormula: true, sheetStubs: true, cellNF: true});
    const sheets = [];
    let total = 0, characters = 0;
    workbook.SheetNames.forEach((name, index) => {
      const info = workbook.Workbook?.Sheets?.at(index);
      if (info?.Hidden || info?.type === 'macro') return;
      const sheet = Object.getOwnPropertyDescriptor(workbook.Sheets, name)?.value;
      if (!sheet || (sheet['!type'] && sheet['!type'] !== 'sheet')) return;
      const cells = [];
      let rows = 0, columns = 0;
      for (const [key, cell] of Object.entries(sheet)) {
        if (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(key)) continue;
        if (cell.v == null && !cell.f) continue;
        if (++total > maxCells) fail('工作簿超过 15 万个有内容的单元格，请使用其他应用打开。');
        const addr = XLSX.utils.decode_cell(key);
        const missing = Boolean(cell.f && (cell.v == null || cell.t === 'z'));
        const value = missing ? '=' + cell.f : (cell.w ?? XLSX.utils.format_cell(cell));
        characters += value.length;
        if (characters > 8 * MiB) fail('工作簿文本过多，请使用其他应用打开。');
        cells.push([addr.r, addr.c, value, missing]);
        rows = Math.max(rows, addr.r + 1);
        columns = Math.max(columns, addr.c + 1);
      }
      cells.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
      sheets.push({name, rows, columns, cells});
    });
    if (!sheets.length) fail('工作簿中没有可显示的工作表。');
    return sheets;
  }

  async function parse(name, buffer, encoding) {
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength > maxFileBytes) fail('文件超过 20 MiB，请使用其他应用打开。');
    const ext = name.toLowerCase().split('.').pop();
    if (['txt', 'log', 'json', 'csv', 'md', 'markdown'].includes(ext)) {
      const decoded = decodeText(bytes, encoding);
      if (ext === 'csv') return {kind: 'sheet', sheets: readCSV(decoded.text), encoding: decoded.encoding};
      if (ext === 'md' || ext === 'markdown') {
        if (bytes.length > 2 * MiB) fail('Markdown 文件超过 2 MiB。');
        const renderer = self.markdownit({html: false, linkify: false, maxNesting: 32});
        // 排版内容以 UTF-8 缓冲区交给界面线程，显示前仍需清理。
        return {kind: 'markdown', markupBytes: new TextEncoder().encode(renderer.render(decoded.text)), ...decoded};
      }
      return {kind: 'text', ...decoded};
    }
    const ole = same(bytes.subarray(0, 8), [208, 207, 17, 224, 161, 177, 26, 225]);
    if (ext === 'docx' || ext === 'xlsx') {
      if (ole) fail(encrypted);
      const parts = await readOfficeParts(bytes);
      if (!parts.has('[Content_Types].xml') ||
          !parts.has(ext === 'docx' ? 'word/document.xml' : 'xl/workbook.xml')) fail(invalidFile);
    } else if (ext === 'xls') {
      if (!ole) fail(invalidFile);
    } else fail('此格式请使用其他应用打开。');
    if (ext === 'docx') {
      const mammoth = self.mammoth;
      const result = await mammoth.convertToHtml({arrayBuffer: buffer}, {
        externalFileAccess: false, includeEmbeddedStyleMap: false,
        convertImage: mammoth.images.imgElement(async image => {
          if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(image.contentType)) return {alt: '图片格式不受支持'};
          return {src: 'data:' + image.contentType + ';base64,' + await image.read('base64')};
        }),
      });
      if (result.value.length > 16 * MiB) fail('文档内容过大，请使用其他应用打开。');
      return {kind: 'word', markupBytes: new TextEncoder().encode(result.value)};
    }
    return {kind: 'sheet', sheets: readWorkbook(bytes)};
  }
  self.AegisFileParser = {parse};
})();
