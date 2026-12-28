import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {createNativeFixture} from './support/native.ts';
import type {NativeBrowserClient} from '../src/browser/native-client.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';

const destination = 'https://second.example/paper?private=not-for-model#private-fragment';

test('same-tab document changes retain chat admission but bind a fresh navigation source', async t => {
  const h = await setup(t); await h.bind();
  const before = h.native.requests.find(row => row.method === 'context/navigation-bind')!.payload;
  await h.browser.endBrowserNavigation(h.sid, h.rid);
  h.native.navigate(h.state.activeTabId!, {url: 'https://example.test/next', documentId: 'next-document'});
  const after = await h.browser.state(h.surface.id);
  assert.equal(after.sessionId, h.sid);
  assert.equal(after.selectionKey, h.state.selectionKey, 'a changed document is not a changed conversation selection');
  const rid = 'after-navigation-request';
  await h.browser.bindPrompt(h.surface.id, h.sid, rid, h.state.selectionKey!, false,
    {id: 'navigation-view', signal: AbortSignal.timeout(5000)});
  const fresh = h.native.requests.filter(row => row.method === 'context/navigation-bind').at(-1)!.payload;
  assert.equal(fresh.sourceId, before.sourceId);
  assert.equal(fresh.expectedSelectionStamp, before.expectedSelectionStamp);
  assert.notEqual(fresh.sourceStamp, before.sourceStamp, 'new input binds the current source, not the retired document');
  assert.equal(h.native.requests.some(row => row.method.startsWith('context/read') || row.method.startsWith('context/action')), false);
});

async function setup(t: TestContext, override?: (method: string, payload: Record<string, any>) => unknown, navigationVersion=1) {
  const token = randomUUID();
  const native = createNativeFixture({navigationVersion, navigationReply(method, payload) {
    if (override) {const result = override(method, payload); if (result !== undefined) return result;}
    if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
    if (method === 'context/navigation-end') return {ended: true};
    assert.equal(payload.operation, 'navigate'); assert.equal(payload.sourceId, 'blank'); assert.equal(payload.token, token);
    return {operation: 'navigate', dispatch: 'dispatched', targetId: 'blank', targetStamp: randomUUID(),
      navigation: {status: 'committed', url: destination}, presentation: {status: 'shown'}};
  }});
  t.after(() => native.close()); native.addTab({tabId: 'blank', url: 'chrome://newtab/', documentId: null});
  native.browser.configureSessions({async createSession() {return 'navigation-session';}, async verifySession() {}});
  const surface = await native.open('navigation-view'), state = await native.browser.state(surface.id);
  assert.ok(state.sessionId && state.selectionKey); const sid = state.sessionId as SessionId, rid = 'navigation-request' as SessionRequestId, origin = new AbortController();
  const browser = native.browser;
  const bind = browser.bindPrompt as (surface: string, sid: string, rid: string, key: string, selectionOnly: boolean,
    origin: {id: string; signal: AbortSignal}, linked: never[], admissionSignal?: AbortSignal) => Promise<void>;
  return {native, browser, surface, state, sid, rid, origin, bind: (signal?: AbortSignal) => bind.call(browser,
    surface.id, sid, rid, state.selectionKey!, false, {id: 'navigation-origin', signal: origin.signal}, [], signal)};
}

test('Native browser navigation binds an unreadable source independently of CU and projects a safe public receipt', {timeout: 10_000}, async t => {
  const h = await setup(t); await h.bind(); assert.equal(h.browser.browserNavigationAvailable(h.sid, h.rid), true);
  const result = await h.browser.navigateBrowser({sessionId: h.sid, requestId: h.rid, signal: AbortSignal.timeout(5000), url: destination});
  assert.deepEqual(result, {kind: 'aegis-browser-navigation', operation: 'navigate', sourceId: 'blank', targetId: 'blank', dispatch: 'dispatched',
    navigation: {status: 'committed', displayUrl: 'https://second.example/paper'}, presentation: {status: 'shown'}});
  assert.equal(h.native.requests.some(row => row.method.startsWith('context/action') || row.method.startsWith('context/read')), false);
  const bind = h.native.requests.find(row => row.method === 'context/navigation-bind'); assert.ok(bind);
  assert.equal(typeof bind.payload.expectedSelectionStamp, 'string'); assert.equal(typeof bind.payload.sourceStamp, 'string');
  const run = h.native.requests.find(row => row.method === 'context/navigation'); assert.equal(run?.payload.target, 'current');
});

test('a same-session A to B to A selection changes the accepted key before navigation binding', {timeout: 10_000}, async t => {
  const h = await setup(t); h.native.addTab({tabId: 'B', bindingSessionId: h.sid});
  h.native.activate('B'); h.native.activate('blank');
  const after = await h.browser.state(h.surface.id); assert.equal(after.activeTabId, h.state.activeTabId);
  assert.notEqual(after.selectionKey, h.state.selectionKey, 'Native selection epoch cannot collapse into the final active value');
  await assert.rejects(h.bind(), {code: 'stale-document'});
  assert.equal(h.native.requests.some(row => row.method === 'context/navigation-bind' || row.method === 'context/navigation'), false);
});

test('an admission canceled after Native bind commit cannot install a usable late token', {timeout: 10_000}, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); t.after(() => release.resolve());
  const h = await setup(t, (method, payload) => {if (method === 'context/navigation-bind') {
    entered.resolve(); return release.promise.then(() => ({token: randomUUID(), sourceId: payload.sourceId, sourceStamp: payload.sourceStamp}));}});
  const abort = new AbortController(), pending = h.bind(abort.signal);
  assert.equal(await Promise.race([entered.promise.then(() => true), pending.then(() => false, () => false)]), true,
    'the real bind must reach Native before cancellation');
  abort.abort(new Error('controlled admission cancelled'));
  const rejected = assert.rejects(pending, /controlled admission cancelled/); release.resolve(); await rejected;
  assert.equal(h.browser.browserNavigationAvailable(h.sid, h.rid), false);
  await h.browser.endBrowserNavigation(h.sid, h.rid);
  assert.equal(h.native.requests.some(row => row.method === 'context/navigation'), false);
});

test('navigation uses the frozen source and cannot silently retarget another tab', {timeout: 10_000}, async t => {
  const h = await setup(t); await h.bind();
  await assert.rejects(h.browser.navigateBrowser({sessionId: h.sid, requestId: h.rid, signal: AbortSignal.timeout(5000),
    sourceId: 'another-tab', url: destination}), {code: 'scope-mismatch'});
  assert.equal(h.native.requests.some(row => row.method === 'context/navigation'), false);
});

test('ending navigation is per request and idempotent without manufacturing a CU stop', {timeout: 10_000}, async t => {
  const h = await setup(t); await h.bind(); await Promise.all([h.browser.endBrowserNavigation(h.sid, h.rid), h.browser.endBrowserNavigation(h.sid, h.rid)]);
  await h.browser.endBrowserNavigation(h.sid, h.rid); assert.equal(h.browser.browserNavigationAvailable(h.sid, h.rid), false);
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-end').length, 1);
  assert.equal(h.native.requests.some(row => row.method.startsWith('context/action')), false);
});

test('v3 exact download handoff is distinct from a committed page and retains only navigation capability',async t=>{
  const h=await setup(t,(method)=>method==='context/navigation'?{operation:'navigate',dispatch:'dispatched',targetId:'blank',targetStamp:randomUUID(),navigation:{status:'download',url:destination},presentation:{status:'not-shown'}}:undefined,3);
  await h.bind();
  const result=await h.browser.navigateBrowser({sessionId:h.sid,requestId:h.rid,signal:AbortSignal.timeout(5000),url:destination});
  assert.equal(result.navigation.status,'download');assert.equal(result.presentation.status,'not-shown');
  assert.equal(h.browser.browserNavigationAvailable(h.sid,h.rid),true);
  assert.equal(h.native.requests.some(p=>p.method==='context/action-begin'||p.method==='context/navigation-end'),false);
  assert.equal('guid' in result,false,'a handoff never invents DownloadItem ownership or completion');
  h.origin.abort();await h.browser.endBrowserNavigation(h.sid,h.rid);assert.equal(h.browser.browserNavigationAvailable(h.sid,h.rid),false);
});

test('legacy Native cannot invent the v3 download handoff fact',async t=>{
  const h=await setup(t,(method)=>method==='context/navigation'?{operation:'navigate',dispatch:'dispatched',targetId:'blank',targetStamp:randomUUID(),navigation:{status:'download',url:destination},presentation:{status:'not-shown'}}:undefined,2);
  await h.bind();await assert.rejects(h.browser.navigateBrowser({sessionId:h.sid,requestId:h.rid,signal:AbortSignal.timeout(5000),url:destination}),{code:'protocol-error'});
  assert.equal(h.browser.browserNavigationAvailable(h.sid,h.rid),false);
});
