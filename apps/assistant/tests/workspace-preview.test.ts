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

test('only the preview card opens the exact live page and stops after removal', async t => {
  const dom = new JSDOM('<!doctype html><body><main></main></body>', {pretendToBeVisual: true});
  const root = dom.window.document.querySelector('main')!;
  const shown: WorkspacePreviewQuery[] = [];
  const card = createWorkspacePreview(dom.window.document, {async request(_owner, query) {
    if (query.operation === 'list') return listing;
    if (query.operation === 'capture') return captured;
    shown.push(query); return {targetId: query.targetId, targetStamp: query.targetStamp};
  }});
  t.after(() => {card.dispose(); dom.window.close();});
  root.append(card.element);
  card.update(scope, true, false); await delay(20);
  const open = root.querySelector<HTMLButtonElement>('.workspace-preview-open')!;
  open.click();
  assert.deepEqual(shown, [{operation:'show',targetId:page.targetId,targetStamp:page.targetStamp}]);
  card.tabsRemoved(new Set([page.targetId]));
  open.click();
  assert.equal(open.disabled,true);
  assert.equal(shown.length, 1);
});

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

test('closing the displayed tab retires its preview without substituting a sibling, including replay', () => {
  const events: TranscriptEvent[] = [];
  const push = (type: string, data: unknown) => events.push({type, data, seq: events.length + 1, time: 1} as TranscriptEvent);
  const result = (turn: number, args: unknown, value: unknown, name = 'browser_workspace') => {
    const callId = String(events.length), step = events.length;
    push('tool/call', {turn, step, callId, name, arguments: JSON.stringify(args)});
    push('tool/result', {turn, step, message: {toolCallId: callId, content: [{type: 'text', text: JSON.stringify(value)}]}});
  };
  const cards = () => projectTranscript(JSON.parse(JSON.stringify(events)), {includeOperationHistory: false})
    .rows.flatMap(row => row.kind === 'turn' && row.workspaceTargets?.length ? [row.workspaceTargets.at(-1)] : []);
  const close = (sourceId: string, status: string, requested = sourceId) => result(2, {target_ids: [requested]},
    {kind: 'aegis-browser-tabs', operation: 'close', results: [{sourceId, status}]}, 'browser_workspace_close');
  const other = {...page, targetId: 'work-1'};
  push('turn/start', {turn: 1});
  result(1, {operation: 'read'}, {operation: 'read', sourceId: page.targetId, documentId: page.documentId, view: {}});
  push('turn/start', {turn: 2});
  result(2, {operation: 'list'}, {...listing, pages: [other, page]});
  assert.deepEqual(cards(), [page.targetId, page.targetId]);
  for (const status of ['unknown', 'not-closed', 'close-requested']) close(page.targetId, status);
  close(page.targetId, 'closed', other.targetId);
  assert.deepEqual(cards(), [page.targetId, page.targetId]);
  close(page.targetId, 'closed');
  close(page.targetId, 'unknown');
  result(2, {operation: 'list'}, {...listing, pages: [other]});
  assert.deepEqual(cards(), []);
  result(2, {operation: 'read'}, {operation: 'read', sourceId: other.targetId, documentId: other.documentId, view: {}});
  assert.deepEqual(cards(), [other.targetId]);
});

test('a requested close retires only a missing live preview, never an available tab or a failed lookup', async t => {
  const events: TranscriptEvent[] = [];
  const push = (type: string, data: unknown) => events.push({type, data, seq: events.length + 1, time: 1} as TranscriptEvent);
  push('turn/start', {turn: 1});
  push('tool/call', {turn: 1, step: 1, callId: 'list', name: 'browser_workspace', arguments: '{"operation":"list"}'});
  push('tool/result', {turn: 1, step: 1, message: {toolCallId: 'list', content: [{type: 'text', text: JSON.stringify(listing)}]}});
  const other = {...page, targetId: 'other'};
  push('tool/call', {turn: 1, step: 2, callId: 'close', name: 'browser_workspace_close',
    arguments: JSON.stringify({target_ids: [page.targetId, other.targetId]})});
  push('tool/result', {turn: 1, step: 2, message: {toolCallId: 'close', content: [{type: 'text', text: JSON.stringify({
    kind: 'aegis-browser-tabs', operation: 'close',
    results: [{sourceId: page.targetId, status: 'close-requested'}, {sourceId: other.targetId, status: 'not-closed'}],
  })}]}});
  const row = projectTranscript(events).rows.find(r => r.kind === 'turn');
  assert.ok(row?.kind === 'turn' && row.workspaceTargets?.at(-1) === page.targetId);
  const view = {...scope, closeRequested: row.workspaceCloseRequested};
  const dom = new JSDOM('<body></body>', {pretendToBeVisual: true});
  t.after(() => dom.window.close());
  let state = 'present';
  const card = createWorkspacePreview(dom.window.document, {async request(_owner, query) {
    if (query.operation !== 'list') {assert.equal(query.targetId, page.targetId); return captured;}
    if (state === 'error') throw Error('temporarily unavailable');
    return state === 'present' ? listing : {...listing, pages: [other]};
  }});
  t.after(() => card.dispose());
  card.update(view, true, false); await delay(15);
  assert.equal(card.element.hidden, false);
  assert.equal(card.element.querySelector('img')!.hidden, false);
  state = 'error'; card.update({...view, stamp: 'two'}, true, false); await delay(15);
  assert.equal(card.element.hidden, false);
  state = 'missing'; card.update({...view, stamp: 'three'}, true, false); await delay(15);
  assert.equal(card.element.hidden, true);
  state = 'present'; card.update({...view, stamp: 'four'}, true, false); await delay(15);
  assert.equal(card.element.querySelector('img')!.hidden, false);
  assert.equal(card.element.hidden, false);
  card.tabsRemoved(new Set([page.targetId]));
  assert.equal(card.element.hidden, true);
});

test('close intent cannot clear a live historical frame, even if removal and receipt arrive out of order', async t => {
  const dom = new JSDOM('<body></body>', {pretendToBeVisual: true});
  t.after(() => dom.window.close());
  for (const removedFirst of [true, false]) {
    const card = createWorkspacePreview(dom.window.document, {async request(_owner, query) {
      return query.operation === 'list' ? listing : captured;
    }});
    t.after(() => card.dispose());
    card.update(scope, true, false); await delay(20);
    card.update(scope, false, false);
    const img = card.element.querySelector('img')!;
    const frame = img.src;
    assert.ok(frame);
    if (removedFirst) card.tabsRemoved(new Set([page.targetId]));
    card.update({...scope, closeRequested: true}, false, false);
    if (!removedFirst) {
      assert.equal(card.element.hidden, false);
      assert.equal(img.src, frame);
      card.tabsRemoved(new Set([page.targetId]));
    }
    assert.equal(card.element.hidden, true);
    assert.equal(img.hasAttribute('src'), false);
  }
});

test('return preview requires the refused tool and an independently observed matching target',()=>{
  const preview=(id:string,code:string,documentId:string)=>{
    const events:TranscriptEvent[]=[];
    const event=(type:string,data:unknown)=>events.push({type,data,seq:events.length+1,time:1} as TranscriptEvent);
    event('turn/start',{turn:1});
    event('tool/call',{turn:1,step:1,callId:'a',name:'browser_workspace_action',
      arguments:JSON.stringify({operation:'scroll',target_id:id})});
    const nextObservation={operation:'action',...page,page,actorGeneration:'gen',
      action:{sourceId:page.targetId,documentId,url:page.url,status:'observed',inputStopped:true,ref:'new-ref',nodes:[]}};
    event('tool/result',{turn:1,step:1,error:{name:'WorkspaceControlDenied',code},message:{toolCallId:'a',isError:true,
      content:[{type:'text',text:'Error: '+JSON.stringify({dispatch:'not-dispatched',control:'returned',phase:'assistant',nextObservation})}]}});
    const row=projectTranscript(events).rows.find(row=>row.kind==='turn');
    return row?.kind==='turn'?row.workspaceTargets:undefined;
  };
  assert.deepEqual(preview(page.targetId,'control-changed',page.documentId),[page.targetId]);
  assert.equal(preview('other','control-changed',page.documentId),undefined);
  assert.equal(preview(page.targetId,'timeout',page.documentId),undefined);
  assert.equal(preview(page.targetId,'control-changed','stale'),undefined);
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

test('a result card never substitutes another workspace page for a closed result', async t => {
  const dom = new JSDOM('<body></body>', {pretendToBeVisual: true}); t.after(() => dom.window.close());
  const calls: WorkspacePreviewQuery[] = [];
  const parent = {...page, targetId: 'source', targetStamp:'original'};
  const card = createWorkspacePreview(dom.window.document, {async request(_owner, query) {
    calls.push(query);
    if (query.operation === 'list') return {...listing, pages:[parent]};
    return {...captured, targetId:parent.targetId, targetStamp:parent.targetStamp};
  }});
  t.after(() => card.dispose());
  card.update({...scope, targetIds: [parent.targetId, page.targetId]}, true, false);
  await delay(15);
  assert.deepEqual(calls.map(c=>c.operation), ['list']);
  assert.equal(card.element.querySelector<HTMLButtonElement>('.workspace-preview-open')!.disabled,true);
});

test('removing a displayed tab invalidates its card even while a previous refresh is pending', async t => {
  const dom = new JSDOM('<body></body>', {pretendToBeVisual: true}); t.after(() => dom.window.close());
  const held = Promise.withResolvers<typeof captured>();
  let pending = false, shows = 0, signal: AbortSignal | undefined;
  const card = createWorkspacePreview(dom.window.document, {async request(_owner, query, lifetime) {
    if (query.operation === 'list') return listing;
    if (query.operation === 'show') { shows++; return {targetId:page.targetId,targetStamp:page.targetStamp}; }
    signal = lifetime;
    return pending ? held.promise : captured;
  }});
  t.after(() => card.dispose());
  card.update(scope, true, false); await delay(15);
  const open = card.element.querySelector<HTMLButtonElement>('.workspace-preview-open')!;
  const img = card.element.querySelector('img')!;
  assert.equal(open.disabled,false);
  card.tabsRemoved(new Set(['unrelated']));
  assert.equal(img.hidden,false);
  pending = true;
  card.element.querySelector<HTMLButtonElement>('.workspace-preview-refresh')!.click();
  await delay(10);
  card.tabsRemoved(new Set([page.targetId]));
  assert.equal(signal?.aborted,true);
  held.resolve(captured); await delay(10);
  assert.equal(open.disabled,true);
  assert.equal(img.hasAttribute('src'),false);
  assert.equal(open.hidden,true);
  assert.equal(card.element.querySelector<HTMLButtonElement>('.workspace-preview-refresh')!.disabled,false);
  open.click(); assert.equal(shows,0);
  pending = false;
  card.element.querySelector<HTMLButtonElement>('.workspace-preview-refresh')!.click();
  await delay(10); assert.equal(open.disabled,false); assert.equal(open.hidden,false);
});

for (const mode of ['ready', 'canceled', 'navigated', 'failed-preview', 'single-canceled', 'model-canceled'] as const) {
  test('concurrent screenshot requests during preview: ' + mode, async t => {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<typeof captured>();
    const n = conversationNative({
      workspaceVersion: 1, workspacePreviewVersion: 1, workspaceActionsVersion: 2,
      workspaceControlVersion: 1, workspaceCurrentSourceVersion: 1,
      workspaceScreenshotVersion: 1,
      workspaceScreenshotReply() { throw Error('scope-mismatch'); },
      workspacePreviewReply(payload) {
        if (payload.operation === 'list') return listing;
        started.resolve();
        return finish.promise;
      },
      captureReply(method, payload) {
        if (method === 'context/capture-release') return {released: true, removedRegionIds: []};
        assert.equal(method, 'context/capture-begin');
        assert.equal(payload.document.documentId, 'original');
        return {captureId:'picker'};
      },
    });
    t.after(() => n.native.close());
    const browser = n.native.browser;
    browser.configureSessions({async createSession(){return 'chat-A';},async verifySession(){}});
    n.native.addTab({tabId:'A',url:'https://example.test/a',documentId:'original',
      bindingSessionId:'chat-A',sharedSessionIds:['chat-A'],activate:true});
    const surface = await n.native.open('view');
    await browser.state(surface.id);
    const view = await browser.selectConversationView(surface.id,'chat-A',(await browser.readConversationView(surface.id)).stamp);
    const state = await browser.state(surface.id);
    const preview = browser.workspacePreview(surface.id,'chat-A',view.stamp,capture);
    const settled = mode === 'failed-preview' ? assert.rejects(preview) : preview;
    await started.promise;
    const cancel = new AbortController();
    const gesture = {viewStamp: view.stamp, currentSourceKey: state.currentSourceKey!};
    const invalid = mode.endsWith('canceled') || mode === 'navigated';
    if (mode === 'model-canceled') {
      await browser.bindConversationRequest(surface.id, 'chat-A', 'shot-rid', view.stamp, 'shot-owner');
    }
    const pending = mode === 'model-canceled'
      ? browser.workspaceScreenshot({sessionId: 'chat-A', requestId: 'shot-rid', signal: cancel.signal,
          targetId: page.targetId, targetStamp: page.targetStamp} as import('../src/browser/workspace-screenshot.ts').WorkspaceScreenshotRequest).then(shot => shot.release())
      : mode === 'single-canceled'
        ? browser.captureRegion(surface.id, 'chat-A', state.selectionKey!, cancel.signal, gesture).then(() => {})
        : browser.beginRegions(surface.id, 'chat-A', state.selectionKey!, 2, cancel.signal, gesture)
            .then(picker => picker.dispose());
    const outcome = pending.then(() => 'ok', error => error.code === 'stale-document' ? error.code : error.name);
    const list = await browser.workspacePreview(surface.id, 'chat-A', view.stamp, {operation: 'list'});
    assert.deepEqual(list, listing);
    await delay(15);
    const begins = () => n.native.requests.filter(r => r.method === 'context/capture-begin'
      || r.method === 'context/workspace-screenshot-begin').length;
    const premature = begins();
    if (mode.endsWith('canceled')) {
      cancel.abort();
      assert.equal(await outcome, 'AbortError');
    }
    if (mode === 'navigated') n.native.navigate('A',{documentId:'replacement',url:'https://example.test/change'});
    if (mode === 'failed-preview') finish.reject(Error('unavailable'));
    else finish.resolve(captured);
    await settled;

    assert.equal(await outcome, mode === 'navigated' ? 'stale-document' : invalid ? 'AbortError' : 'ok');
    assert.equal(premature, 0);
    assert.equal(begins(), invalid ? 0 : 1);
  });
}
