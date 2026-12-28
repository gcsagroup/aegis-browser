import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { OfficeParser, type OfficeParserAST, type OfficeContentNode } from 'officeparser';
import { fileFormat, FILE_LIMITS, isCodeTextFormat, supportsTextPreview, type ExtractedFile } from './formats.ts';

// No OCR, headless browser, remote assets or document-directed fetches. Inputs
// are bytes, never a model-supplied path. The parent owns time/memory/lifetime.
globalThis.fetch = async () => { throw new Error('Document network access is disabled'); };
const config = { ocr: false, extractAttachments: false, includeRawContent: false, allowRemoteAssets: false,
  pdfParserConfig: { separateProcess: false }, decompressionLimits: { maxUncompressedBytes: 64 * 1024 * 1024, maxZipEntries: 5000,
    maxXmlElements: 300_000, maxTableCells: 100_000, maxRepeatedContent: 4_000_000 } };
const warnings = (ast: OfficeParserAST) => [...new Set((ast.warnings ?? []).map(item => item.code))];
function decode(data: Uint8Array): { text: string; warnings: string[] } {
  if (data[0] === 0xff && data[1] === 0xfe) return { text: new TextDecoder('utf-16le', { fatal: true }).decode(data), warnings: [] };
  if (data[0] === 0xfe && data[1] === 0xff) return { text: new TextDecoder('utf-16be', { fatal: true }).decode(data), warnings: [] };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), warnings: [] }; }
  catch { return { text: new TextDecoder('gb18030', { fatal: true }).decode(data), warnings: ['按GB18030兼容编码读取，请核对字符。'] }; }
}

async function run() {
  const request = workerData;
  if (request.operation === 'parse' || request.operation === 'source') {
    const format = fileFormat(request.name); if (!format) throw new Error('unsupported');
    if (request.operation === 'source' && !supportsTextPreview(request.name)) throw new Error('unsupported source');
    const decoded = isCodeTextFormat(format) || ['txt', 'json', 'csv', 'md', 'html'].includes(format) ? decode(request.data) : undefined;
    if (decoded && decoded.text.includes('\0')) throw new Error('binary text');
    // Markdown source carries task state, destinations and literal code. The
    // model reads that syntax directly; flattening it to text loses evidence.
    if (isCodeTextFormat(format) || format === 'txt' || format === 'json' || format === 'md' || request.operation === 'source') {
      const text = decoded!.text;
      if (format === 'json' && request.operation === 'parse') JSON.parse(text);
      if (text.length > FILE_LIMITS.extractedCharacters) throw new Error('too large');
      return { name: request.name, format, text, sections: [{ label: '正文', start: 0, end: text.length }], warnings: decoded!.warnings, status: text.trim() ? decoded!.warnings.length ? 'partial' : 'extracted' : 'no-text' } satisfies ExtractedFile;
    }
    const ast = await OfficeParser.parseOffice(decoded ? Buffer.from(decoded.text) : Buffer.from(request.data), { ...config, fileType: format });
    let text = '', actualText = ''; const sections: ExtractedFile['sections'] = [];
    for (const [index, node] of ast.content.entries()) {
      const part = (await ast.to.call({ ...ast, content: [node] }, 'text')).value as string;
      actualText += part.trim().slice(0, 100);
      const meta = node.metadata as { pageNumber?: number; slideNumber?: number; sheetName?: string } | undefined;
      const label = node.type === 'page' ? `第 ${meta?.pageNumber ?? index + 1} 页` : node.type === 'slide' ? `幻灯片 ${meta?.slideNumber ?? index + 1}`
        : node.type === 'sheet' ? `工作表 ${meta?.sheetName ?? index + 1}` : `段落 ${index + 1}`;
      const start = text.length; text += `[${label}]\n${part}\n\n`; sections.push({ label, start, end: text.length });
      if (text.length > FILE_LIMITS.extractedCharacters) throw new Error('too large');
    }
    const notices = [...warnings(ast), ...decoded?.warnings ?? []];
    return { name: request.name, format, text, sections, warnings: notices,
      status: !actualText ? 'no-text' : notices.length ? 'partial' : 'extracted' } satisfies ExtractedFile;
  }
  const format = request.format, content = request.content as string;
  if (isCodeTextFormat(format) || ['txt', 'md', 'json'].includes(format) || format === 'html' && request.inputFormat === 'html') {
    if (format === 'json') JSON.parse(content);
    return { data: new TextEncoder().encode(content), warnings: [] };
  }
  // Tables are explicit CSV input; other documents are authored in Markdown.
  const ast = await OfficeParser.parseOffice(Buffer.from(content), { ...config, fileType: format === 'csv' || format === 'xlsx' || format === 'ods' ? 'csv' : 'md' });
  let changedCells = 0, removedMedia = false;
  const clean = (nodes: OfficeContentNode[]): OfficeContentNode[] => nodes.flatMap(node => {
    if (['image', 'embed', 'chart', 'drawing'].includes(node.type)) { removedMedia = true; return []; }
    if (node.children) node.children = clean(node.children);
    if (format === 'csv' && node.type === 'cell' && node.text && /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(node.text)) {
      node.text = "'" + node.text; node.children = [{ type: 'text', text: node.text }]; changedCells++;
    }
    return [node];
  });
  ast.content = clean(ast.content);
  let pdfConfig;
  if (format === 'pdf') {
    const font = await readFile(new URL('../../../assets/fonts/NotoSansSC-Regular.ttf', import.meta.url));
    // The bundled CJK font loses glyph outlines in the native subsetter.
    // Embed the complete font; the existing output byte limit still applies.
    pdfConfig = { engine: 'native' as const, subsetFonts: false, fonts: { regular: font, mono: font } };
  }
  const converted = await ast.to(format, { ...pdfConfig ? { pdfConfig } : {} });
  const data = typeof converted.value === 'string' ? new TextEncoder().encode(converted.value) : new Uint8Array(converted.value as Uint8Array);
  if (data.byteLength > FILE_LIMITS.bytes) throw new Error('too large');
  return { data, warnings: [...new Set([
    ...(warnings(ast).length || converted.messages.length ? ['部分内容或样式可能未完整保留，请核对下载文件。'] : []),
    ...removedMedia ? ['本次生成仅包含文字和表格，未嵌入图片、图表或外部资源。'] : [],
    ...changedCells ? [`为降低公式执行风险，CSV中${changedCells}个单元格已前加单引号，可能影响原值显示。`] : [],
  ])] };
}
void run().then(value => parentPort!.postMessage({ ok: true, value }), () => parentPort!.postMessage({ ok: false }));
