import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import {conversationNative} from './support/conversation-native.ts';
import {parseWorkspacePreview, validWorkspacePreviewQuery, type WorkspacePreviewQuery} from '../src/browser/workspace-preview.ts';
import {createWorkspacePreview} from '../src/client/workspace-preview.ts';
import {workspaceResultTargets} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';

// Controlled protocol and DOM tests, not evidence of real Native pixels.
const page = {targetId: 'work-2', targetStamp: 'stamp-2', url: 'https://example.test/same', title: 'Real page', documentId: 'doc-2'};
const listing = {version: 1 as const, operation: 'list' as const, selectionStamp: 'selection', pages: [page]};
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
const captured = {version: 1 as const, targetId: page.targetId, targetStamp: page.targetStamp,
  width: 512, height: 320, mimeType: 'image/jpeg' as const, data: jpeg};
const capture = {operation: 'capture', targetId: page.targetId, targetStamp: page.targetStamp} as const;
const scope = {sessionId: 'workspace-chat', stamp: 'view-stamp', targetIds: [page.targetId]};

test('card target follows the last real read or show, rather than always the last created page', () => {
  const events: TranscriptEvent[] = [];
  const event = (type: string, data: unknown) => events.push({type, data, seq: events.length + 1, time: 1} as TranscriptEvent);
  event('turn/start', {turn: 1});
  const result = (id: string, value: unknown) => {
    event('tool/call', {turn: 1, step: 1, callId: id, name: 'browser_workspace', arguments: '{}'});
    event('tool/result', {turn: 1, step: 1, message: {toolCallId: id, content: [{type: 'text', text: JSON.stringify(value)}]}});
  };
  result('list', {...listing, pages: [{...page, targetId: 'work-1'}, page]});
  result('read', {operation: 'read', sourceId: 'work-1', documentId: 'doc-1', view: {}});
  let row = projectTranscript(events).rows.find(row => row.kind === 'turn');
  assert.equal(row?.kind === 'turn' && row.workspaceTargets?.at(-1), 'work-1');
  result('show', {version: 1, operation: 'show', selectionStamp: 'selection', dispatch: 'dispatched',
    targetId: page.targetId, targetStamp: page.targetStamp, navigation: {status: 'not-requested'}, presentation: {status: 'shown'}});
  row = projectTranscript(events).rows.find(row => row.kind === 'turn');
  assert.equal(row?.kind === 'turn' && row.workspaceTargets?.at(-1), page.targetId);
});

test('preview wire rejects oversized bytes, unrelated identity and unexpected input capabilities', () => {
  assert.ok(parseWorkspacePreview(captured, capture));
  for (const change of [{targetId: 'other'}, {targetStamp: 'old'}, {width: 513}, {height: 0}, {data: Buffer.from('not JPEG').toString('base64')},
    {data: Buffer.alloc(256 * 1024 + 1).toString('base64')}, {token: 'forged'}, {mimeType: 'text/html'}])
    assert.equal(parseWorkspacePreview({...captured, ...change}, capture), undefined);
  assert.equal(validWorkspacePreviewQuery({operation: 'capture', ...page}), false);
  for (const operation of ['click', 'fill', 'navigate', 'open']) assert.equal(validWorkspacePreviewQuery({operation}), false);
  assert.deepEqual(parseWorkspacePreview({targetId: page.targetId, targetStamp: page.targetStamp}, {...capture, operation: 'show'}),
    {targetId: page.targetId, targetStamp: page.targetStamp});
  assert.deepEqual(workspaceResultTargets([{type: 'text', text: JSON.stringify(listing)}]), [page.targetId]);
  assert.deepEqual(workspaceResultTargets([{type: 'text', text: 'I opened a page work-2'}]), []);
});

test('Native UI preview uses actual View epoch without a model RID, including after request end', async t => {
  const n = conversationNative({workspaceVersion: 1, workspacePreviewVersion: 1,
    workspacePreviewReply(payload) {return payload.operation === 'list' ? listing : payload.operation === 'show'
      ? {targetId: payload.targetId, targetStamp: payload.targetStamp} : {...captured, targetId: payload.targetId, targetStamp: payload.targetStamp};}});
  t.after(() => n.native.close());
  n.native.browser.configureSessions({async createSession() {throw Error('Unexpected create');}, async verifySession() {}});
  n.native.addTab({tabId: 'user-tab', bindingSessionId: 'user-chat', sharedSessionIds: []});
  const surface = await n.native.open('preview-surface');
  const current = await n.native.browser.readConversationView(surface.id);
  const view = await n.native.browser.selectConversationView(surface.id, scope.sessionId, current.stamp);
  await n.native.browser.bindConversationRequest(surface.id, scope.sessionId, 'preview-rid', view.stamp, 'preview-http');
  await n.native.browser.endBrowserNavigation(scope.sessionId, 'preview-rid');
  assert.deepEqual(await n.native.browser.workspacePreview(surface.id, scope.sessionId, view.stamp, capture), captured);
  const wire = n.native.requests.findLast(row => row.method === 'context/workspace-preview')!;
  assert.equal(wire.payload.viewStamp, view.stamp); assert.equal(wire.payload.requestId, undefined); assert.equal(wire.payload.token, undefined);
  assert.equal(n.native.requests.some(row => ['context/share', 'context/pins', 'context/action-begin'].includes(row.method)), false);
  await n.native.browser.selectConversationView(surface.id, 'other-chat', view.stamp);
  const count = n.native.requests.filter(row => row.method === 'context/workspace-preview').length;
  await assert.rejects(n.native.browser.workspacePreview(surface.id, scope.sessionId, view.stamp, capture), {code: 'stale-document'});
  assert.equal(n.native.requests.filter(row => row.method === 'context/workspace-preview').length, count);
});

test('UI selects an exact Native page, keeps viewing separate from takeover and releases image URLs', async t => {
  const dom = new JSDOM('<!doctype html><body></body>', {pretendToBeVisual: true});
  const calls: WorkspacePreviewQuery[] = [], urls: string[] = [];
  const originalRevoke = URL.revokeObjectURL; URL.revokeObjectURL = value => {urls.push(value); originalRevoke(value);};
  t.after(() => {URL.revokeObjectURL = originalRevoke; dom.window.close();});
  const card = createWorkspacePreview(dom.window.document, {async request(_owner, query) {
    calls.push(query); return query.operation === 'list' ? listing : query.operation === 'show'
      ? {targetId: query.targetId, targetStamp: query.targetStamp} : captured;
  }});
  t.after(() => card.dispose()); dom.window.document.body.append(card.element);
  card.update(scope, true, false); await delay(20);
  assert.equal(card.element.hidden, false); assert.equal(card.element.querySelector('img')!.hidden, false);
  assert.deepEqual(calls[1], capture);
  const beforeClick = calls.length;
  (card.element.querySelector('.workspace-preview-open') as HTMLButtonElement).click(); await delay(20);
  assert.equal(calls.length, beforeClick + 1, 'a click must not relist and choose another page');
  assert.deepEqual(calls.find(row => row.operation === 'show'), {...capture, operation: 'show'});
  assert.equal(calls.some(row => !['list', 'capture', 'show'].includes(row.operation)), false);
  card.update(undefined, false, false);
  assert.equal(card.element.hidden, true); assert.equal(card.element.querySelector('img')!.hasAttribute('src'), false);
  assert.equal(urls.length, 1);
});

test('same View target change clears old pixels before the next page responds', async t => {
  const dom = new JSDOM('<body></body>', {pretendToBeVisual: true}); t.after(() => dom.window.close());
  const held = Promise.withResolvers<typeof listing>(); let hold = false;
  const card = createWorkspacePreview(dom.window.document, {async request(_owner, query) {
    return query.operation === 'list' ? hold ? held.promise : listing : captured;
  }}); t.after(() => card.dispose());
  card.update(scope, true, false); await delay(10);
  assert.equal(card.element.querySelector('img')!.hidden, false);
  hold = true; card.update({...scope, targetIds: ['new-target']}, true, false);
  assert.equal(card.element.querySelector('img')!.hasAttribute('src'), false);
  assert.equal((card.element.querySelector('.workspace-preview-open') as HTMLButtonElement).disabled, true);
  held.resolve({...listing, pages: []}); await delay(10);
  assert.equal(card.element.hidden, false, 'a missing target retains a visible refresh entry');
  assert.equal(card.element.querySelector<HTMLButtonElement>('.workspace-preview-open')!.disabled, true);
});

test('UI aborts a stale capture when mode or View changes and never accepts its late frame', async t => {
  const dom = new JSDOM('<body></body>', {pretendToBeVisual: true}); t.after(() => dom.window.close());
  const late = Promise.withResolvers<typeof captured>(); let captureSignal: AbortSignal | undefined;
  const card = createWorkspacePreview(dom.window.document, {async request(_owner, query, signal) {
    if (query.operation === 'list') return listing;
    captureSignal = signal; return late.promise;
  }}); t.after(() => card.dispose());
  card.update(scope, true, true); await delay(5); assert.ok(captureSignal);
  card.update(undefined, false, false); assert.equal(captureSignal.aborted, true);
  late.resolve(captured); await delay(10);
  assert.equal(card.element.hidden, true); assert.equal(card.element.querySelector('img')!.hasAttribute('src'), false);
});

test('settled preview recovers from a transient failure with a bounded retry and no permanent polling', async t => {
  const dom = new JSDOM('<body></body>', {pretendToBeVisual: true}); t.after(() => dom.window.close());
  let attempts = 0;
  const card = createWorkspacePreview(dom.window.document, {async request(_owner, query) {
    if (query.operation === 'list') return listing;
    if (++attempts === 1) throw new Error('transient capture unavailable');
    return captured;
  }}); t.after(() => card.dispose());
  card.update(scope, true, false); await delay(1250);
  assert.equal(attempts, 2, 'one retry recovers the ended task without an unrelated View change');
  assert.equal(card.element.querySelector('img')!.hidden, false);
  await delay(600); assert.equal(attempts, 2, 'settled success does not keep polling');
});

test('settled invalid frames exhaust a finite budget and explicit refresh retries the same View', async t => {
  const dom = new JSDOM('<body></body>', {pretendToBeVisual: true}); t.after(() => dom.window.close());
  let captures = 0, valid = false; const calls: WorkspacePreviewQuery[] = [];
  const card = createWorkspacePreview(dom.window.document, {async request(owner, query) {
    assert.deepEqual(owner, scope); calls.push(query);
    if (query.operation === 'list') return listing;
    captures++; return valid ? captured : {...captured, targetStamp:'wrong'};
  }}); t.after(() => card.dispose());
  card.update(scope, true, false); await delay(1750);
  assert.equal(captures, 3); await delay(600); assert.equal(captures, 3, 'invalid frames cannot create an endless retry loop');
  const refresh = card.element.querySelector<HTMLButtonElement>('.workspace-preview-refresh'); assert.ok(refresh);
  valid = true; refresh.click(); await delay(30);
  assert.equal(captures, 4); assert.equal(card.element.querySelector('img')!.hidden, false);
  assert.equal(calls.some(query => query.operation === 'show'), false, 'refresh never brings a page forward');
});

test('list failures retain a discoverable refresh without enabling show or claiming a page exists', async t => {
  for (const failure of ['throw','invalid','empty'] as const) await t.test(failure, async t => {
    const dom = new JSDOM('<body></body>', {pretendToBeVisual:true}); t.after(()=>dom.window.close());
    let valid = false; const calls: WorkspacePreviewQuery[] = [];
    const card = createWorkspacePreview(dom.window.document, {async request(_owner, query) {
      calls.push(query);
      if (query.operation !== 'list') return captured;
      if (valid) return listing;
      if (failure === 'throw') throw Error('transient listing');
      return failure === 'empty' ? {...listing,pages:[]} : {version:1} as never;
    }}); t.after(()=>card.dispose());
    card.update(scope,true,false); await delay(20);
    assert.equal(card.element.hidden,false);
    assert.equal(card.element.querySelector<HTMLButtonElement>('.workspace-preview-open')!.disabled,true);
    const refresh = card.element.querySelector<HTMLButtonElement>('.workspace-preview-refresh')!;
    assert.equal(refresh.disabled,false); valid = true; refresh.click(); await delay(20);
    assert.equal(card.element.querySelector('img')!.hidden,false);
    assert.equal(calls.some(query=>query.operation==='show'),false);
  });
});
