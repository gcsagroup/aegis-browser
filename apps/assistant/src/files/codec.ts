import { Worker } from 'node:worker_threads';
import { FILE_LIMITS, type FileFormat, type ExtractedFile } from './formats.ts';
type FileCodecResult = ExtractedFile | { data: Uint8Array; warnings: string[] };
let activeWorkers = 0;

/** Expensive/untrusted parsing cannot block the Host or survive cancellation. */
export async function fileCodec(request: { operation: 'parse' | 'source'; name: string; data: Uint8Array } | { operation: 'generate'; format: FileFormat; content: string; inputFormat?: 'markdown' | 'html' }, signal: AbortSignal): Promise<FileCodecResult> {
  signal.throwIfAborted();
  if (request.operation === 'generate' && request.inputFormat !== undefined
    && (request.format !== 'html' || !['markdown','html'].includes(request.inputFormat))) throw new Error('输入格式仅用于生成HTML文件。');
  const [major, minor, patch] = process.versions.node.split('.').map(Number);
  if (!(major === 22 && (minor! > 23 || minor === 23 && patch! >= 4) || major === 24 && (minor! > 22 || minor === 22 && patch! >= 1) || major! > 26 || major === 26 && (minor! > 12 || minor === 12 && patch! >= 1))) {
    throw new Error('文件解析与生成需要更新助手的 Node 运行时（24.22.1 或更高的受支持版本）。');
  }
  if (request.operation !== 'generate' && request.data.byteLength > FILE_LIMITS.bytes
    || request.operation === 'generate' && request.content.length > FILE_LIMITS.generatedCharacters) throw new Error('文件内容超出处理上限，请分成较小文件。');
  if (activeWorkers >= FILE_LIMITS.processingSlots) throw new Error('当前文件处理任务较多，请稍后重试。');
  activeWorkers++;
  let worker: Worker;
  try { worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: request, resourceLimits: { maxOldGenerationSizeMb: 384 } }); }
  catch (error) { activeWorkers--; throw error; }
  const limit = AbortSignal.timeout(45_000), combined = AbortSignal.any([signal, limit]);
  return new Promise<FileCodecResult>((resolve, reject) => {
      const abort = () => reject(new Error(signal.aborted ? '文件操作已取消。' : '文件处理超时，请缩小文件后重试。'));
      combined.addEventListener('abort', abort, { once: true });
      const cleanup = () => combined.removeEventListener('abort', abort);
      worker.once('message', value => { cleanup(); if (value.ok) resolve(value.value); else reject(new Error('文件无法解析或生成。可能是格式损坏、加密、内容过大或包含不支持的元素。')); });
      worker.once('error', () => { cleanup(); reject(new Error('文件处理失败或超出内存上限，请缩小文件后重试。')); });
      worker.once('exit', () => { cleanup(); reject(new Error('文件处理进程已停止。')); });
      if (combined.aborted) abort();
    }).finally(async () => { try { await worker.terminate(); } finally { activeWorkers--; } });
}
