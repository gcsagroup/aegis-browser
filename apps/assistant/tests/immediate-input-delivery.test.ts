import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {createInputDelivery} from '../src/client/input-delivery.ts';

test('a busy ordinary draft uses immediate steering by default, without a hidden modifier mode', t => {
  const dom = new JSDOM(); t.after(() => dom.window.close());
  const view = createInputDelivery(dom.window.document, () => {}); t.after(() => view.dispose());
  view.update({running: true, hasDraft: true, enabled: true});
  assert.equal(view.mode(), 'steer');
  assert.equal(view.element.hidden, true, 'an unsent draft is not an accepted Inbox message');
});

test('idle input remains an ordinary queued prompt and does not imply an interrupt', t => {
  const dom = new JSDOM(); t.after(() => dom.window.close());
  const view = createInputDelivery(dom.window.document, () => {}); t.after(() => view.dispose());
  view.update({running: false, hasDraft: true, enabled: true}); assert.equal(view.mode(), 'queue');
});

test('the real linked-source queue restriction is explicit and disappears when that selection is removed', t => {
  const dom = new JSDOM(); t.after(() => dom.window.close());
  const view = createInputDelivery(dom.window.document, () => {}); t.after(() => view.dispose());
  view.update({running: true, hasDraft: true, enabled: true, queueOnly: true}); assert.equal(view.mode(), 'queue');
  view.update({running: true, hasDraft: true, enabled: true, queueOnly: false}); assert.equal(view.mode(), 'steer');
});
