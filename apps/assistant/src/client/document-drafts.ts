import {uiText} from '../ui-locale.ts';
import { FILE_LIMITS, fileFormat, safeFileName } from '../files/formats.ts';
export interface DocumentDraft { id: string; name: string; blob: Blob }

/** Unsent bytes stay browser-local; only a deliberate send starts uploading. */
export class DocumentDrafts {
  private database?: Promise<IDBDatabase>;
  private tail = Promise.resolve();
  private disposed = false;
  private async store(sessionId: string, change?: (files: DocumentDraft[]) => DocumentDraft[]): Promise<DocumentDraft[]> {
    if (this.disposed) throw new Error(uiText('文件草稿已关闭。'));
    if (!globalThis.indexedDB) { if (!change) return []; throw new Error(uiText('当前环境无法保存文件草稿，请在浏览器中重试。')); }
    const db = await (this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('aegis-assistant-documents', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'sessionId' });
      request.onsuccess = () => resolve(request.result); request.onerror = request.onblocked = () => reject(new Error(uiText('文件草稿存储不可用。')));
    }));
    if (this.disposed) throw new Error(uiText('文件草稿已关闭。'));
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('documents', change ? 'readwrite' : 'readonly'), table = transaction.objectStore('documents');
      const request = table.get(`documents:${sessionId}`); let files: DocumentDraft[] = [];
      request.onsuccess = () => { try { files = request.result?.files ?? []; if (change) { files = change(files); table.put({ sessionId: `documents:${sessionId}`, files }); } }
        catch (error) { transaction.abort(); reject(error); } };
      transaction.oncomplete = () => resolve(files); transaction.onerror = transaction.onabort = () => reject(new Error(uiText('文件草稿未能保存，请重试。')));
    });
  }
  list(sessionId: string) { return this.tail.then(() => this.store(sessionId)); }
  change(sessionId: string, change: (files: DocumentDraft[]) => DocumentDraft[]) {
    const result = this.tail.then(() => this.store(sessionId, change)); this.tail = result.then(() => {}, () => {}); return result;
  }
  add(sessionId: string, files: readonly File[]) {
    return this.change(sessionId, previous => {
      if (previous.length + files.length > FILE_LIMITS.count) throw new Error(uiText('每次最多添加{0}个文档。', {'0': FILE_LIMITS.count}));
      const next = files.map(file => {
        const name = safeFileName(file.name);
        if (!fileFormat(name)) throw new Error(uiText('暂不支持此格式，请使用PDF、DOCX、PPTX、XLSX或常见文本格式。旧版DOC/PPT/XLS请先转换。'));
        if (!file.size || file.size > FILE_LIMITS.bytes) throw new Error(uiText('单个文件需大于0字节且不超过20 MiB。'));
        return { id: crypto.randomUUID(), name, blob: file };
      });
      return [...previous, ...next];
    });
  }
  dispose() { this.disposed = true; void this.database?.then(db => db.close(), () => {}); }
}
