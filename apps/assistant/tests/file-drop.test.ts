import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {createFileDrop} from '../src/client/file-drop.ts';

function setup() {
  const dom = new JSDOM('<header><span>助手</span></header><main>对话</main><form><textarea></textarea><button>发送</button></form>');
  const document = dom.window.document, batches: File[][] = [], errors: string[] = []; let available = true;
  const drop = createFileDrop(document, {available: () => available, files: files => batches.push([...files]), error: error => errors.push(error)});
  const hint = () => document.querySelector<HTMLElement>('.file-drop-overlay')!;
  const file = new dom.window.File(['drop bytes'], 'notes.txt', {type: 'text/plain'});
  const transfer = () => ({types: ['Files'], items: [{kind: 'file', webkitGetAsEntry: () => null}], files: [file], dropEffect: 'none'});
  const event = (type: string, target: EventTarget = document.querySelector('textarea')!, data: object = transfer(), relatedTarget?: EventTarget) => {
    const e = new dom.window.Event(type, {bubbles: true, cancelable: true});
    Object.defineProperties(e, {dataTransfer: {value: data}, relatedTarget: {value: relatedTarget ?? null}});
    target.dispatchEvent(e); return e;
  };
  return {dom, document, batches, errors, drop, hint, file, event, transfer, available(value: boolean) {available = value; drop.refresh();},
    close() {drop.dispose(); dom.window.close();}};
}

test('files can be dropped anywhere in the assistant, not just the composer; each drop is admitted once', () => {
  const h = setup();
  try {
    for (const selector of ['header span', 'main', 'textarea', 'button', 'body']) {
      const target = h.document.querySelector(selector)!, data = h.transfer();
      assert.equal(h.event('dragenter', target, data).defaultPrevented, true);
      assert.equal(h.event('dragover', target, data).defaultPrevented, true);
      assert.equal(data.dropEffect, 'copy'); assert.equal(h.hint().hidden, false);
      assert.equal(h.hint().textContent, '松开以添加文件');
      assert.equal(h.event('drop', target, data).defaultPrevented, true); assert.equal(h.hint().hidden, true);
    }
    assert.equal(h.batches.length, 5); assert.ok(h.batches.every(batch => batch.length === 1 && batch[0] === h.file));
    assert.deepEqual(h.errors, []);
  } finally {h.close();}
});

test('dragover does not read protected file data; drop snapshots it synchronously', () => {
  const h = setup();
  try {
    const protectedData = {types: ['Files'], dropEffect: 'none', get files(): never {throw Error('protected store');}, get items(): never {throw Error('protected store');}};
    h.event('dragover', h.document.body, protectedData); assert.equal(protectedData.dropEffect, 'copy'); assert.deepEqual(h.errors, []);
    const data = h.transfer(); h.event('drop', h.document.body, data); data.files.length = 0;
    assert.equal(h.batches[0]!.length, 1); assert.equal(h.batches[0]![0], h.file);
  } finally {h.close();}
});

test('ordinary text, links and HTML drags keep their default behavior and never become files', () => {
  const h = setup();
  try {
    for (const type of ['text/plain', 'text/uri-list', 'text/html']) {
      const data = {types: [type], get files(): never {throw Error('not file data');}};
      assert.equal(h.event('dragover', h.document.body, data).defaultPrevented, false);
      assert.equal(h.event('drop', h.document.body, data).defaultPrevented, false);
    }
    assert.equal(h.hint().hidden, true); assert.deepEqual(h.batches, []); assert.deepEqual(h.errors, []);
  } finally {h.close();}
});

test('directories and unreadable drops are rejected before any file is added', () => {
  const h = setup();
  try {
    const folder = {...h.transfer(), items: [{kind: 'file', webkitGetAsEntry: () => ({isDirectory: true})}]};
    h.event('drop', h.document.body, folder); assert.match(h.errors.at(-1)!, /文件夹/);
    const unreadable = {...h.transfer(), items: [{kind: 'file', webkitGetAsEntry(): never {throw Error('unreadable');}}]};
    h.event('drop', h.document.body, unreadable); assert.match(h.errors.at(-1)!, /未能读取/);
    h.event('drop', h.document.body, {...h.transfer(), files: []}); assert.match(h.errors.at(-1)!, /未能读取/);
    assert.deepEqual(h.batches, []);
  } finally {h.close();}
});

test('availability is checked again on drop, with no upload callback while unavailable', () => {
  const h = setup();
  try {
    h.event('dragover'); h.available(false); assert.match(h.hint().textContent!, /暂时无法/);
    const data = h.transfer(); h.event('dragover', h.document.body, data); assert.equal(data.dropEffect, 'none');
    assert.equal(h.event('drop').defaultPrevented, true); assert.deepEqual(h.batches, []); assert.equal(h.errors.length, 1);
    h.available(true); h.event('drop'); assert.equal(h.batches.length, 1);
  } finally {h.close();}
});

test('nested dragleave preserves the hint; leaving the window and canceling clear it without consuming Escape', () => {
  const h = setup();
  try {
    h.event('dragenter'); h.event('dragleave', h.document.querySelector('textarea')!, h.transfer(), h.document.querySelector('main')!);
    assert.equal(h.hint().hidden, false);
    h.event('dragleave'); assert.equal(h.hint().hidden, true);
    for (const type of ['blur', 'dragend', 'pagehide']) {h.event('dragenter'); h.dom.window.dispatchEvent(new h.dom.window.Event(type)); assert.equal(h.hint().hidden, true);}
    h.event('dragenter'); const key = new h.dom.window.KeyboardEvent('keydown', {key: 'Escape', cancelable: true}); h.dom.window.dispatchEvent(key);
    assert.equal(h.hint().hidden, true); assert.equal(key.defaultPrevented, false);
  } finally {h.close();}
});

test('disposing removes the overlay and its event handlers', () => {
  const h = setup();
  try {
    h.drop.dispose(); assert.equal(h.document.querySelector('.file-drop-overlay'), null);
    assert.equal(h.event('drop').defaultPrevented, false); assert.deepEqual(h.batches, []);
  } finally {h.close();}
});
