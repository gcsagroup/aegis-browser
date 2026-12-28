import type { openAppTestPage } from './app-page.ts';
type Window = Awaited<ReturnType<typeof openAppTestPage>>['dom']['window'];

/** Minimal IDB/bitmap scheduling seam, NOT evidence about Chromium IDB, decoding or durability. */
export function imageFacilities() {
  const rows = new Map<string, Record<string, unknown>>();
  const state = { failNextDelete: false, writes: 0, reads: 0 };
  const key = (sessionId: unknown, id: unknown) => `${String(sessionId)}:${String(id)}`;
  const initializeWindow = (window: Window) => {
    const database = {
      close() {}, createObjectStore() { return { createIndex() {} }; },
      transaction(_name: string, mode: string) {
        let ended = false; const next = new Map(rows);
        const tx = { error: null, oncomplete: undefined as (() => void) | undefined, onabort: undefined as (() => void) | undefined,
          onerror: undefined as (() => void) | undefined,
          abort() { if (ended) return; ended = true; queueMicrotask(() => tx.onabort?.()); },
          objectStore() {
            return {
              get(sessionId: string) {
                const request = { result: undefined as Record<string, unknown> | undefined, onsuccess: undefined as (() => void) | undefined };
                queueMicrotask(() => {
                  if (ended) return; request.result = next.get(key(sessionId, 'document')); request.onsuccess?.();
                  queueMicrotask(() => { if (ended) return; ended = true; if (mode === 'readwrite') { rows.clear(); for (const [id, row] of next) rows.set(id, row); } tx.oncomplete?.(); });
                }); return request;
              },
              put(row: Record<string, unknown>) { next.set(key(row.sessionId, 'document'), row); },
              index() { return { getAll(sessionId: string) {
                ++state.reads;
                const request = { result: [] as Record<string, unknown>[], onsuccess: undefined as (() => void) | undefined, onerror: undefined };
                queueMicrotask(() => {
                  if (ended) return;
                  request.result = [...next.values()].filter(row => row.sessionId === sessionId);
                  request.onsuccess?.();
                  queueMicrotask(() => {
                    if (ended) return; ended = true;
                    if (mode === 'readwrite') { rows.clear(); for (const [id, row] of next) rows.set(id, row); ++state.writes; }
                    tx.oncomplete?.();
                  });
                });
                return request;
              } }; },
              add(row: Record<string, unknown>) { next.set(key(row.sessionId, row.id), row); },
              delete(ids: [string, string]) {
                if (state.failNextDelete) { state.failNextDelete = false; throw new window.DOMException('controlled cleanup failure', 'QuotaExceededError'); }
                next.delete(key(...ids));
              },
            };
          },
        };
        return tx;
      },
    };
    const factory = { open() {
      const request = { result: database, onupgradeneeded: undefined as (() => void) | undefined, onsuccess: undefined as (() => void) | undefined,
        onerror: undefined, onblocked: undefined };
      queueMicrotask(() => { request.onupgradeneeded?.(); request.onsuccess?.(); }); return request;
    } };
    Object.assign(window, { Blob, File, indexedDB: factory,
      createImageBitmap: async () => ({ width: 2, height: 2, close() {} }) });
    let sequence = 0;
    Object.assign(window.URL, { createObjectURL: () => `blob:${window.location.origin}/controlled-${++sequence}`, revokeObjectURL() {} });
  };
  return { rows, state, initializeWindow };
}
