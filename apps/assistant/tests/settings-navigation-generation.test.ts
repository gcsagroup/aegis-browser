import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import type {ActionPermissionState} from '../src/browser/action-permission.ts';
import {createSettingsMenu} from '../src/client/conversation-settings.ts';

interface Pending<T> {
  promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
}
const granted = (revision: number): ActionPermissionState => ({allowed: true, revision, scope: 'session'});
const denied = (revision: number): ActionPermissionState => ({allowed: false, revision, scope: 'none'});

function fixture(t: TestContext, hidden = false) {
  const dom = new JSDOM('<body><section><button id="configure">设置</button><button id="revoke">撤销</button><p></p></section></body>');
  const document = dom.window.document, panel = document.querySelector('section')!;
  const configure = document.querySelector<HTMLButtonElement>('#configure')!;
  const revoke = document.querySelector<HTMLButtonElement>('#revoke')!, status = document.querySelector('p')!;
  panel.hidden = hidden;
  let sid = 'A', closed = 0;
  const errors: string[] = [], navigations: Pending<void>[] = [];
  const reads: (Pending<ActionPermissionState> & {sid: string})[] = [];
  const revokes: (Pending<ActionPermissionState> & {sid: string})[] = [];
  const menu = createSettingsMenu(document, {panel, configure, revoke, status,
    openSettings() {const reply = Promise.withResolvers<void>(); navigations.push(reply); return reply.promise;},
    close() {closed++; panel.hidden = true;},
    error(message) {errors.push(message);},
    actions: {
      sessionId: () => sid,
      state(owner) {const reply = {...Promise.withResolvers<ActionPermissionState>(), sid: owner}; reads.push(reply); return reply.promise;},
      revoke(owner) {const reply = {...Promise.withResolvers<ActionPermissionState>(), sid: owner}; revokes.push(reply); return reply.promise;},
    },
  });
  t.after(() => {menu.dispose(); dom.window.close();});
  return {menu, panel, configure, revoke, status, errors, navigations, reads, revokes,
    select(next: string) {sid = next; menu.changed();}, get closed() {return closed;}};
}

test('Profile settings navigation survives same-SID permission refreshes without closing a menu on success', async t => {
  const h = fixture(t), pending = h.menu.openSettings();
  void h.menu.openSettings(); h.configure.click();
  assert.equal(h.navigations.length, 1, 'the common Profile destination coalesces outstanding requests');
  h.menu.refresh(); h.menu.changed();
  assert.equal(h.reads.length, 2);
  h.reads[1]!.resolve(denied(2)); h.reads[0]!.resolve(granted(1));
  await tick();
  assert.equal(h.revoke.hidden, true, 'an old permission grant cannot overwrite the current refusal');
  assert.equal(h.configure.disabled, true, 'permission reads cannot settle a navigation');
  h.navigations[0]!.resolve(); await pending;
  assert.equal(h.closed, 0, 'an asynchronous success never chooses which menu to close');
  assert.equal(h.panel.hidden, false); assert.equal(h.configure.disabled, false);
  assert.deepEqual(h.errors, []);
});

test('activating the history settings action consumes its original menu before the Profile reply', async t => {
  const h = fixture(t);
  h.configure.click(); h.configure.click();
  assert.equal(h.closed, 1, 'the explicit menu action closes synchronously');
  assert.equal(h.panel.hidden, true); assert.equal(h.navigations.length, 1);
  h.panel.hidden = false; h.menu.refresh();
  h.navigations[0]!.resolve(); await tick();
  assert.equal(h.panel.hidden, false, 'the old success cannot close a newly opened menu');
  assert.equal(h.closed, 1); assert.deepEqual(h.errors, []);
});

test('a Profile navigation failure remains reportable after a SID change while permissions stay with the new SID', async t => {
  const h = fixture(t);
  h.menu.refresh(); const pending = h.menu.openSettings(); h.select('B');
  assert.deepEqual(h.reads.map(read => read.sid), ['A', 'B']);
  h.reads[1]!.resolve(granted(2)); h.reads[0]!.resolve(denied(1));
  h.navigations[0]!.reject(Error('PRIVATE_NAVIGATION_DETAIL')); await pending;
  assert.equal(h.closed, 0); assert.equal(h.panel.hidden, false);
  assert.equal(h.errors.length, 1); assert.match(h.errors[0]!, /设置页.*未能确认/);
  assert.doesNotMatch(h.errors[0]!, /PRIVATE/);
  assert.equal(h.revoke.hidden, false);
  h.revoke.click(); assert.deepEqual(h.revokes.map(reply => reply.sid), ['B']);
});

test('a settings action launched outside the hidden history menu survives hidden permission binding changes', async t => {
  const h = fixture(t, true);
  const pending = h.menu.openSettings();
  assert.equal(h.navigations.length, 1);
  h.select('B'); h.menu.refresh();
  assert.equal(h.reads.length, 0, 'a hidden menu does not read a session permission merely for Profile navigation');
  h.navigations[0]!.reject(Error('PRIVATE_HIDDEN_MENU_DETAIL')); await pending;
  assert.equal(h.errors.length, 1); assert.match(h.errors[0]!, /设置页.*未能确认/);
  assert.doesNotMatch(h.errors[0]!, /PRIVATE/); assert.equal(h.closed, 0);
});

for (const late of ['success', 'failure'] as const)
test(`a late Profile navigation ${late} cannot close a reopened menu`, async t => {
  const h = fixture(t), old = h.menu.openSettings();
  h.panel.hidden = true; h.menu.closed();
  h.panel.hidden = false; h.menu.refresh();
  if (late === 'success') h.navigations[0]!.resolve();
  else h.navigations[0]!.reject(Error('PRIVATE_OLD_PROFILE_NAVIGATION'));
  await old;
  assert.equal(h.panel.hidden, false); assert.equal(h.closed, 0);
  assert.equal(h.errors.length, late === 'failure' ? 1 : 0,
    'a still-live Profile command reports failure even if its initiating menu was closed');
  assert.doesNotMatch(h.errors.join(''), /PRIVATE/);
  assert.equal(h.configure.disabled, false);
  const current = h.menu.openSettings(); assert.equal(h.navigations.length, 2);
  h.navigations[1]!.resolve(); await current; assert.equal(h.closed, 0);
});

for (const late of ['success', 'failure'] as const)
test(`disposing the menu retires navigation ${late} even after permission refreshes`, async t => {
  const h = fixture(t), pending = h.menu.openSettings();
  h.menu.refresh(); h.menu.dispose();
  if (late === 'success') h.navigations[0]!.resolve();
  else h.navigations[0]!.reject(Error('PRIVATE_DISPOSED_NAVIGATION'));
  await pending; assert.equal(h.closed, 0); assert.deepEqual(h.errors, []);
});

test('a late revoke remains on A while an independent Profile navigation survives the switch to B', async t => {
  const h = fixture(t);
  h.menu.refresh(); h.reads[0]!.resolve(granted(1)); await tick();
  h.revoke.click(); assert.deepEqual(h.revokes.map(reply => reply.sid), ['A']);
  const navigation = h.menu.openSettings(); h.select('B');
  h.reads[1]!.resolve(granted(3)); h.revokes[0]!.resolve(denied(2)); await tick();
  assert.equal(h.revoke.hidden, false); assert.equal(h.status.textContent, '');
  h.navigations[0]!.resolve(); await navigation;
  assert.equal(h.closed, 0); assert.equal(h.panel.hidden, false); assert.deepEqual(h.errors, []);
  assert.deepEqual(h.revokes.map(reply => reply.sid), ['A'], 'navigation and rebinding cannot replay a permission mutation');
});
