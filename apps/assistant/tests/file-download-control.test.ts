import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {JSDOM} from 'jsdom';
import type {FileAttachmentRef} from '@deepseek-ai/dsh-attachment/types';
import {createFileDownloadControl} from '../src/client/file-card.ts';

const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(t: TestContext, read: (signal: AbortSignal) => Promise<Blob>, save?: (blob: Blob, name: string) => void) {
  const dom = new JSDOM('<body></body>'), saved: {blob: Blob; name: string}[] = [];
  const file = {attachmentId: 'sha256:' + 'a'.repeat(64), name: '广州美食.csv', bytes: 12} as FileAttachmentRef;
  const control = createFileDownloadControl(dom.window.document, file, {
    read, downloads: {save: save ?? ((blob, name) => saved.push({blob, name})), dispose() {}},
  });
  dom.window.document.body.append(control.button, control.status);
  t.after(() => {control.dispose(); dom.window.close();});
  return {...control, saved};
}

test('one download click reads and saves once; pending clicks cannot duplicate it', async t => {
  const bytes = Promise.withResolvers<Blob>(); let reads = 0;
  const h = setup(t, async () => {reads++; return bytes.promise;});
  h.button.click(); h.button.click(); assert.equal(reads, 1); assert.equal(h.button.disabled, true);
  bytes.resolve(new Blob(['店名,评分\n小店,4.8\n'])); await tick();
  assert.equal(h.saved.length, 1, 'the initial click must save without another click');
  assert.equal(h.saved[0]!.name, '广州美食.csv'); assert.equal(await h.saved[0]!.blob.text(), '店名,评分\n小店,4.8\n');
  assert.equal(h.button.disabled, false); assert.equal(h.status.textContent, '已发起下载');
  h.button.click(); await tick(); assert.equal(h.saved.length, 2); assert.equal(reads, 1);
});

test('failed reads stay retryable; the next single click saves', async t => {
  let reads = 0;
  const h = setup(t, async () => {if (++reads === 1) throw Error('private path'); return new Blob(['retry']);});
  h.button.click(); await tick(); assert.equal(h.saved.length, 0); assert.equal(h.button.disabled, false);
  assert.equal(h.status.textContent, '文件未能完整读取，请重试');
  h.button.click(); await tick(); assert.equal(h.saved.length, 1); assert.equal(reads, 2);
});

test('save failure is distinct from a read error and retries the cached bytes', async t => {
  let reads = 0, saves = 0;
  const h = setup(t, async () => {reads++; return new Blob(['cached']);}, () => {if (++saves === 1) throw Error('private save detail');});
  h.button.click(); await tick(); assert.equal(h.status.textContent, '未能发起下载，请重试');
  assert.equal(h.button.disabled, false); h.button.click(); await tick();
  assert.equal(reads, 1); assert.equal(saves, 2); assert.equal(h.status.textContent, '已发起下载');
});

test('closing the owning view aborts a read and never saves a late result', async t => {
  const bytes = Promise.withResolvers<Blob>(); let signal: AbortSignal | undefined;
  const h = setup(t, async value => {signal = value; return bytes.promise;});
  h.button.click(); h.dispose(); assert.equal(signal?.aborted, true);
  bytes.resolve(new Blob(['late'])); await tick(); h.button.click(); assert.equal(h.saved.length, 0);
});
