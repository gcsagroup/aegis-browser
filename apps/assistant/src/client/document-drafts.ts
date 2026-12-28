import {uiText} from '../ui-locale.ts';
import { FILE_LIMITS, fileFormat, safeFileName } from '../files/formats.ts';
export interface DocumentDraft { id: string; name: string; blob: Blob }

/** Unsent bytes stay browser-local; only a deliberate send starts uploading. */
export class DocumentDrafts {
  private database?: Promise<IDBDatabase>;
  private tail = Promise.resolve();
  private disposed = false;
  private async store(sessionId: string, change?: (files: DocumentDraft[]) => DocumentDraft[]): Promise<DocumentDraft[]> {
    if (this.disposed) throw new Error(uiText('file.draftClosed'));
    if (!globalThis.indexedDB) { if (!change) return []; throw new Error(uiText('file.storageUnsupported')); }
    const db = await (this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('aegis-assistant-documents', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'sessionId' });
      request.onsuccess = () => resolve(request.result); request.onerror = request.onblocked = () => reject(new Error(uiText('file.storageUnavailable')));
    }));
    if (this.disposed) throw new Error(uiText('file.draftClosed'));
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('documents', change ? 'readwrite' : 'readonly'), table = transaction.objectStore('documents');
      const request = table.get(`documents:${sessionId}`); let files: DocumentDraft[] = [];
      request.onsuccess = () => { try { files = request.result?.files ?? []; if (change) { files = change(files); table.put({ sessionId: `documents:${sessionId}`, files }); } }
        catch (error) { transaction.abort(); reject(error); } };
      transaction.oncomplete = () => resolve(files); transaction.onerror = transaction.onabort = () => reject(new Error(uiText('file.saveDraftFailed')));
    });
  }
  list(sessionId: string) { return this.tail.then(() => this.store(sessionId)); }
  change(sessionId: string, change: (files: DocumentDraft[]) => DocumentDraft[]) {
    const result = this.tail.then(() => this.store(sessionId, change)); this.tail = result.then(() => {}, () => {}); return result;
  }
  add(sessionId: string, files: readonly File[]) {
    return this.change(sessionId, previous => {
      if (previous.length + files.length > FILE_LIMITS.count) throw new Error(uiText('file.countLimit', {'0': FILE_LIMITS.count}));
      const next = files.map(file => {
        const name = safeFileName(file.name);
        if (!fileFormat(name)) throw new Error(uiText('file.unsupportedFormat'));
        if (!file.size || file.size > FILE_LIMITS.bytes) throw new Error(uiText('file.byteLimit'));
        return { id: crypto.randomUUID(), name, blob: file };
      });
      return [...previous, ...next];
    });
  }
  dispose() { this.disposed = true; void this.database?.then(db => db.close(), () => {}); }
}
