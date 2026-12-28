import type { Context } from '@deepseek-ai/cordis';
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain';
import { z } from 'zod';
import type { NativeRegionPicker } from '../browser/region-picker.ts';

// A deletion receipt, never pixels, chat history or an alternate capture state.
// Closing a native surface revokes its HTTP token before its old page can
// finish updating IDB. The next authorized view must still honor native ×.
const spec = defineDomain({ name: 'aegis_capture_draft_removals', version: 1,
  layout: 'per-record', tables: { removed: domainTable(z.object({ sessionId: z.string().min(1).max(160) }).strict()) } });
const instances = new WeakMap<Context, ReturnType<typeof create>>();
function create(host: Context) {
  let opened: Promise<Domain<typeof spec>> | undefined;
  const domain = () => opened ??= host.storageDomain.open(spec);
  const tails = new Map<string, Promise<void>>();
  function queue(sessionId: string, work: () => Promise<void>) {
    const next = (tails.get(sessionId) ?? Promise.resolve()).then(work);
    tails.set(sessionId, next); return next;
  }
  const store = async (sessionId: string, ids: readonly string[]) => {
    if (!ids.length) return;
    const table = (await domain()).table('removed');
    for (const id of new Set(ids)) {
      const old = table.get(id);
      if (old && old.sessionId !== sessionId) throw new Error('Capture deletion belongs to another session');
      if (!old) await table.put(id, { sessionId });
    }
  };
  return {
    record(sessionId: string, ids: readonly string[]) { return queue(sessionId, () => store(sessionId, ids)); },
    close(picker: NativeRegionPicker) {
      // Register the in-flight cleanup synchronously, before awaiting native
      // release, so reopening cannot race past the deletion receipt.
      const released = picker.dispose();
      void released.catch(() => {}); // Release still runs if an earlier durable write failed.
      return queue(picker.sessionId, async () => store(picker.sessionId, await released));
    },
    async removed(sessionId: string, ids: readonly string[]) {
      await tails.get(sessionId);
      const table = (await domain()).table('removed');
      return ids.filter(id => table.get(id)?.sessionId === sessionId);
    },
  };
}
export function captureDraftRemovals(host: Context) {
  let instance = instances.get(host);
  if (!instance) { instance = create(host); instances.set(host, instance); }
  return instance;
}
