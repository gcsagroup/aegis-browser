// Copyright 2026 GCSA
// iOS 的文件源可由宿主从应用包预装相同的静态脚本。
const scriptPaths = ['parser.js', 'vendor/mammoth.min.js', 'vendor/xlsx.full.min.js', 'vendor/markdown-it.min.js'];
const workerScripts = self.trustedTypes?.createPolicy('aegis-file-scripts', {
  createScriptURL(path) {
    if (!scriptPaths.includes(path)) throw new Error('无效的阅读组件。');
    return path;
  },
});
const loadScript = path => importScripts(workerScripts ? workerScripts.createScriptURL(path) : path);
self.onmessage = async ({data}) => {
  try {
    if (!self.AegisFileParser) loadScript('parser.js');
    const ext = data.name.toLowerCase().split('.').pop();
    if (ext === 'docx' && !self.mammoth) loadScript('vendor/mammoth.min.js');
    if (['xlsx', 'xls'].includes(ext) && !self.XLSX) loadScript('vendor/xlsx.full.min.js');
    if (['md', 'markdown'].includes(ext) && !self.markdownit) loadScript('vendor/markdown-it.min.js');
    const result = await self.AegisFileParser.parse(data.name, data.bytes, data.encoding);
    const transfer = result.markupBytes ? [result.markupBytes.buffer] : [];
    self.postMessage({result}, transfer);
  } catch (error) {
    const detail = String(error?.message || '');
    const message = /password|encrypt/i.test(detail) ? '此文件已加密，请使用其他应用打开。'
      : /^[\u3400-\u9fff]/.test(detail) ? detail : '无法读取此文件，请检查文件是否损坏或使用其他应用打开。';
    self.postMessage({error: message});
  }
};
