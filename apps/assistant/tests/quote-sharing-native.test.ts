import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {createNativeFixture} from './support/native.ts';
import {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';

// Real Node Client and framed transport, controlled Native intent facts.
// Chromium Capture / lifetime / commit behavior is covered separately in Native.
async function setup(t: TestContext, options: Parameters<typeof createNativeFixture>[0] = {}) {
  const native = createNativeFixture({...options, quoteSharingVersion: 1});
  t.after(() => native.close());
  native.browser.configureSessions({async createSession() {return 'quote-chat';}, async verifySession() {}});
  const surface = await native.open('quote-sharing-v1');
  const state = await native.browser.state(surface.id);
  const {sessionId, selectionKey, activeTabId} = state;
  assert.ok(sessionId && selectionKey && activeTabId);
  const capture = () => {
    native.selectText(activeTabId, '我只是想问这段话');
    return native.offerSelection(activeTabId);
  };
  return {native, surface, state, sessionId, selectionKey, activeTabId, capture};
}

test('v1 native denial before the first Node read keeps text and never restores sharing', async t => {
  const h = await setup(t), id = h.capture();
  assert.equal(h.native.requests.some(row=>row.method === 'context/selection'), false);
  const denied = await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,false,h.selectionKey);
  assert.equal(denied.enabled,false);
  const result = await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,true,h.selectionKey,undefined,id);
  assert.equal(result.enabled,false);
  assert.equal(result.sharedTabs.length,0);
  const pins = h.native.requests.filter(row=>row.method === 'context/pins');
  assert.equal(pins.at(-2)!.payload.sharingIntent.kind,'manual');
  assert.equal(pins.at(-1)!.payload.sharingIntent.intentId,id);
  const quote = await h.native.browser.captureSelection(h.surface.id,h.sessionId,h.selectionKey,undefined,id);
  assert.equal(quote.text,'我只是想问这段话');
  await h.native.browser.acknowledgeSelection(h.surface.id,h.sessionId,h.selectionKey,id);
  assert.deepEqual((await h.native.browser.state(h.surface.id)).pendingSelectionIds,[]);
});

test('v1 same-set manual denial and a new capture have separate gesture lifetimes', async t => {
  const h = await setup(t);
  await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,false,h.selectionKey);
  const old = h.capture();
  await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,false,h.selectionKey);
  assert.equal((await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,true,h.selectionKey,undefined,old)).enabled,false);
  const fresh = h.capture();
  assert.equal((await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,true,h.selectionKey,undefined,fresh)).enabled,true);
});

test('v1 consumes the Native quote even when its source is already shared', async t => {
  const h = await setup(t), id = h.capture();
  const before = h.native.requests.filter(row=>row.method === 'context/pins').length;
  assert.equal((await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,true,h.selectionKey,undefined,id)).enabled,true);
  const pins = h.native.requests.filter(row=>row.method === 'context/pins');
  assert.equal(pins.length,before+1);
  assert.equal(pins.at(-1)!.payload.sharingIntent.intentId,id);
  assert.equal(h.native.contexts.get(h.surface.windowId)!.tabs.get(h.activeTabId)!.quotes!.get(id)!.sharingSpent,true);
  // The static selection is still usable after consumption.
  assert.equal((await h.native.browser.captureSelection(h.surface.id,h.sessionId,h.selectionKey,undefined,id)).selectionId,id);
});

test('v1 retry of an unconfirmed manual cancellation preserves its Native purpose', async t => {
  const h = await setup(t), id = h.capture();
  h.native.failNextPins();
  await assert.rejects(h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,false,h.selectionKey),/stale-document/);
  const result = await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,true,h.selectionKey,undefined,id);
  assert.equal(result.enabled,false);
  const pins = h.native.requests.filter(row=>row.method === 'context/pins' && row.payload.sharingIntent);
  assert.deepEqual(pins.map(row=>row.payload.sharingIntent.kind),['manual','manual','quote']);
});

test('v1 preserves exact stale-document errors instead of treating them as retired sharing', async t => {
  const h = await setup(t);
  await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,false,h.selectionKey);
  const id = h.capture(), gate = h.native.pauseNextShare();
  const sharing = h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,true,h.selectionKey,undefined,id);
  const rejected = assert.rejects(sharing,/stale-document/);
  await gate.entered;
  h.native.navigate(h.activeTabId,{url:'https://example.test/new-document'});
  gate.resume(); await rejected;
  assert.equal((await h.native.browser.state(h.surface.id)).enabled,false);
});

test('a committed cancellation retry cannot deny a newer Native capture after its lost acknowledgement', async t => {
  const h=await setup(t);h.capture();
  let newer='';
  h.native.failNextPinsAck(()=>{
    assert.equal(h.native.contexts.get(h.surface.windowId)!.tabs.get(h.activeTabId)!.record.sharedSessionIds.includes(h.sessionId),false);
    newer=h.capture();
    assert.equal(h.native.contexts.get(h.surface.windowId)!.tabs.get(h.activeTabId)!.quotes!.get(newer)!.sharingDenied,false);
  });
  await assert.rejects(h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,false,h.selectionKey),/timeout/);
  assert.ok(newer,'the new gesture is captured after Native cancellation committed');
  const result=await h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,true,h.selectionKey,undefined,newer);
  assert.equal(result.enabled,true,'replaying the same cancellation must not deny a later capture');
});

test('retiring an old pending cancellation projects an entirely cleared multi-page Native group', async t => {
  const h=await setup(t);
  h.native.addTab({tabId:'material-B',bindingSessionId:h.sessionId,sharedSessionIds:[h.sessionId]});
  assert.equal((await h.native.browser.state(h.surface.id)).sharedTabs.length,2);
  h.native.failNextPinsAck(()=>{
    const native=h.native.contexts.get(h.surface.windowId)!;
    const first=native.grants.get(h.sessionId)!;
    assert.deepEqual(first.tabIds,['material-B'],'M1 withdrew only A before its lost reply');
    // A newer valid Native full-set write cleared the remaining group. This
    // is controlled Native authority, not a second Node sharing authority.
    native.grants.set(h.sessionId,{revision:first.revision+1,tabIds:[],documents:[],referenceStamps:new Map()});
    native.manualVersions.set(h.sessionId,2);
    for(const tab of native.tabs.values()) tab.record={...tab.record,
      sharedSessionIds:tab.record.sharedSessionIds.filter(sid=>sid!==h.sessionId)};
    h.native.emitChanged();
  });
  await assert.rejects(h.native.browser.share(h.surface.id,h.sessionId,h.activeTabId,false,h.selectionKey),/timeout/);
  const current=await h.native.browser.state(h.surface.id);
  assert.deepEqual(current.sharedTabs,[],'retiring pending M1 must also publish the empty S group');
  await h.native.browser.bindPrompt(h.surface.id,h.sessionId,'after-newer-clear',h.selectionKey);
  const prepared=await h.native.browser.prepare({sessionId:SessionId(h.sessionId),
    requestId:'after-newer-clear' as SessionRequestId,signal:AbortSignal.timeout(5000)});
  assert.deepEqual(prepared.sources,[],'read preparation cannot resurrect ghost material B');
  assert.deepEqual(h.native.contexts.get(h.surface.windowId)!.grants.get(h.sessionId)!.tabIds,[]);
  await h.native.browser.endBrowserNavigation(h.sessionId,'after-newer-clear');
});

for (const retainsB of [false,true]) test(retainsB
  ? 'a valid Native member returns after retirement and a catalog interruption without restoring the withdrawn page'
  : 'a catalog failure after retiring M1 cannot lose the empty Native membership on the next refresh', async t => {
  let native: ReturnType<typeof createNativeFixture> | undefined, failed = false, cancelledVersion: number | undefined;
  const h=await setup(t,{catalogReply(_payload,fact) {
    // This catalog is issued only after Service awaited the repeated M1 reply.
    if (!failed && native && cancelledVersion!==undefined && native.requests.filter(row=>row.method==='context/pins'
      && row.payload.sharingIntent?.kind==='manual' && row.payload.sharingIntent.version===cancelledVersion).length>=2) {
      failed=true; throw new Error('timeout');
    }
    return fact;
  }});
  native=h.native;
  native.addTab({tabId:'material-B',bindingSessionId:h.sessionId,sharedSessionIds:[h.sessionId]});
  assert.equal((await native.browser.state(h.surface.id)).sharedTabs.length,2);
  native.failNextPinsAck(()=>{
    const context=native!.contexts.get(h.surface.windowId)!, first=context.grants.get(h.sessionId)!;
    cancelledVersion=context.manualVersions.get(h.sessionId)!;
    assert.ok(cancelledVersion>0);
    assert.deepEqual(first.tabIds,['material-B']);
    if (!retainsB) {
      context.grants.set(h.sessionId,{revision:first.revision+1,tabIds:[],documents:[],referenceStamps:new Map()});
      context.manualVersions.set(h.sessionId,cancelledVersion+1);
      for(const tab of context.tabs.values()) tab.record={...tab.record,
        sharedSessionIds:tab.record.sharedSessionIds.filter(sid=>sid!==h.sessionId)};
      native!.emitChanged();
    }
  });
  await assert.rejects(native.browser.share(h.surface.id,h.sessionId,h.activeTabId,false,h.selectionKey),/timeout/);
  // A Native changed event may start this refresh before the explicit state
  // call. The hook proves the post-retirement catalog failed either way.
  const current=await native.browser.state(h.surface.id);
  assert.equal(failed,true,'the interrupted refresh reached the post-retirement catalog: '+JSON.stringify({cancelledVersion,
    requests:native.requests.filter(row=>['context/catalog','context/pins'].includes(row.method)).map(row=>({method:row.method,intent:row.payload.sharingIntent}))}));
  assert.deepEqual(current.sharedTabs.map(tab=>tab.tabId),retainsB?['material-B']:[],
    'the recovered list must match Native, not the old desired list');
  await native.browser.bindPrompt(h.surface.id,h.sessionId,'after-retirement-interruption',h.selectionKey);
  const prepared=await native.browser.prepare({sessionId:SessionId(h.sessionId),
    requestId:'after-retirement-interruption' as SessionRequestId,signal:AbortSignal.timeout(5000)});
  assert.equal(prepared.sources.length,retainsB?1:0);
  assert.deepEqual(native.contexts.get(h.surface.windowId)!.grants.get(h.sessionId)!.tabIds,retainsB?['material-B']:[]);
  await native.browser.endBrowserNavigation(h.sessionId,'after-retirement-interruption');
});

test('unknown quote-sharing versions and mixed versions in one Native context fail closed', async t => {
  for(const quoteSharingVersion of [0,2]) {
    const native=createNativeFixture({quoteSharingVersion});
    try {
      await assert.rejects(native.open(),{message:'fixture registration refused'});
      assert.equal(native.packets.findLast(row=>row.kind === 'response')!.error,'protocol-error');
    } finally {await native.close();}
  }
  const caps:{quoteSharingVersion?:number}={quoteSharingVersion:1};
  const native=createNativeFixture(caps);t.after(()=>native.close());
  await native.open('version-one');
  delete caps.quoteSharingVersion;
  await assert.rejects(native.open('mixed-version'),{message:'fixture registration refused'});
  assert.equal(native.packets.findLast(row=>row.kind === 'response')!.error,'protocol-error');
});
