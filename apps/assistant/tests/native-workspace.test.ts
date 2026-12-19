import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {conversationNative} from './support/conversation-native.ts';
import {workspaceReadFeedback} from '../src/host/workspace-read-feedback.ts';
import {parseWorkspaceList, parseWorkspaceReceipt, validWorkspaceQuery} from '../src/browser/workspace.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

const page = {targetId: 'work-page', targetStamp: 'stamp-A', url: 'https://example.test/work', title: 'Work', documentId: 'document-A'};
const listing = () => ({version: 1, operation: 'list', selectionStamp: 'selection-B', pages: [{...page}]});
const receipt = (operation: 'open' | 'navigate' | 'show' = 'open') => ({version: 1, operation, selectionStamp: 'selection-B',
  dispatch: 'dispatched', targetId: page.targetId, targetStamp: page.targetStamp,
  ...operation === 'open' ? {createdTabId: page.targetId} : {},
  navigation: operation === 'show' ? {status: 'not-requested'} : {status: 'committed', url: page.url},
  presentation: {status: operation === 'show' ? 'shown' : 'background'}});

async function setup(t: TestContext, reply: (payload: Record<string, any>) => unknown, version = 1,previewVersion?:number, controlVersion?:number, close = false) {
  const h = conversationNative({tabCommandReply: close ? () => assert.fail("source command") : undefined, workspaceVersion: version,workspacePreviewVersion:previewVersion, workspaceReply: reply,workspaceControlVersion:controlVersion});
  t.after(() => h.native.close());
  h.native.browser.configureSessions({async createSession() {throw Error('Unexpected session creation');}, async verifySession() {}});
  h.native.addTab({tabId: 'user-page', documentId: 'user-document', bindingSessionId: 'user-chat', sharedSessionIds: []});
  const surface = await h.native.open('workspace-surface');
  const state = await h.native.browser.readConversationView(surface.id);
  const view = await h.native.browser.selectConversationView(surface.id, 'work-chat', state.stamp);
  const signal = await h.native.browser.bindConversationRequest(surface.id, 'work-chat', 'work-request', view.stamp, 'http-owner');
  const request = {sessionId: 'work-chat', requestId: 'work-request', signal: AbortSignal.timeout(5000)} as BrowserContextPreparation;
  return {...h, surface, signal, request, work: h.native.browser.workspace.bind(h.native.browser, request)};
}

for (const mode of ['same', 'normal', 'wrong-tab', 'wrong-request', 'same-stamp', 'moved', 'reloaded',
    'expired-again', 'no-epoch', 'offset', 'version', 'unready', 'unknown', 'wrong-reason', 'extra']) {
  test('initial workspace read refresh / ' + mode, async t => {
    const sent: Record<string, any>[] = [];
    const next = {...page, targetStamp: 'stamp-B'};
    const h = await setup(t, payload => {
      sent.push(payload);
      if (mode !== 'normal' && (sent.length === 1 || mode === 'expired-again')) {
        return {version:1, operation:'read', dispatch:mode === 'unknown' ? 'unknown' : 'not-dispatched',
          failureCode:mode === 'wrong-reason' ? 'scope-mismatch' : 'stale-document',
          targetStamp:mode === 'wrong-request' ? 'bad' : payload.targetStamp,
          ...mode === 'extra' ? {text:'unverified'} : {},
          page:{...next, ...mode === 'wrong-tab' ? {targetId:'different'} : {},
            ...mode === 'same-stamp' ? {targetStamp:page.targetStamp} : {},
            ...mode === 'unready' ? {documentId:null} : {}}};
      }
      const text = 'Live';
      return {version:1, sessionId:payload.sessionId, tabId:page.targetId, profileId:'fixture-profile',
        windowId:'fixture-window', url:mode === 'moved' ? 'https://example.test/changed' : page.url,
        title:page.title, documentId:mode === 'reloaded' ? 'document-B' : page.documentId,
        capturedAt:new Date().toISOString(), text, truncated:false,
        page:{contentVersion:'a'.repeat(64), totalBytes:4, scanTruncated:false, offset:0, endOffset:4,
          nextOffset:null, nextSectionIndex:null, text, matchCount:0, matches:[], sections:[], status:'complete'}};
    }, 1, undefined, mode === 'no-epoch' ? undefined : 1);
    const request = {...h.request, workspaceControlEpoch:mode === 'no-epoch' ? undefined : 'epoch-A'};
    const args = {operation:'read', targetId:page.targetId, targetStamp:page.targetStamp,
      query:{kind:'read', offset:mode === 'offset' ? 1 : 0,
        ...mode === 'version' ? {contentVersion:'a'.repeat(64)} : {}}} as const;
    const result = h.native.browser.workspace(request, args);
    if (mode === 'same' || mode === 'normal') {
      const data = await result;
      assert.equal(data.operation,'read');
      const projected = JSON.parse(workspaceReadFeedback(JSON.stringify(data), 'read',
        {target_id:page.targetId, target_stamp:page.targetStamp}));
      assert.equal(projected.view.text,'Live');
      assert.equal(projected.observeQuery.target_stamp,mode === 'normal' ? page.targetStamp : next.targetStamp);
    } else await assert.rejects(result);
    const stamps = ['same','moved','reloaded','expired-again'].includes(mode) ? ['stamp-A','stamp-B'] : ['stamp-A'];
    assert.deepEqual(sent.map(x=>x.targetStamp), stamps);
    for (const msg of sent) {
      assert.equal(msg.controlEpoch,request.workspaceControlEpoch);
      assert.equal(msg.targetId,page.targetId);
      assert.deepEqual(msg.query,args.query);
      assert.equal(msg.token,sent[0].token);
    }
  });
}

for(const previewVersion of [undefined,1,2])test(`workspace preview capability uses only its live View handshake: ${previewVersion??'absent'}`,async t=>{
  const h=await setup(t,()=>{throw Error('Capability inspection must not send a workspace RPC');},1,previewVersion);
  const before=h.native.requests.length;
  assert.equal(h.native.browser.workspacePreviewAvailable('work-chat','work-request'),previewVersion===1);
  assert.equal(h.native.browser.workspacePreviewAvailable('other-chat','work-request'),false);
  assert.equal(h.native.browser.workspacePreviewAvailable('work-chat','other-request'),false);
  assert.equal(h.native.requests.length,before,'Presentation metadata grants no read or input and makes no Native call');
  await h.native.browser.endBrowserNavigation('work-chat','work-request');
  assert.equal(h.native.browser.workspacePreviewAvailable('work-chat','work-request'),false);
  await h.native.close();
  assert.equal(h.native.browser.workspacePreviewAvailable('work-chat','work-request'),false);
});

test('a Source-bound navigation request does not inherit the View preview capability',async t=>{
  const h=await setup(t,()=>{throw Error('Capability inspection must not send a workspace RPC');},1,1);
  const state=await h.native.browser.state(h.surface.id);
  assert.ok(state.sessionId&&state.selectionKey);
  await h.native.browser.bindPrompt(h.surface.id,state.sessionId,'source-request',state.selectionKey);
  assert.equal(h.leases.get('source-request')?.purpose,'source-bound');
  const before=h.native.requests.length;
  assert.equal(h.native.browser.browserNavigationAvailable(state.sessionId,'source-request'),true);
  assert.equal(h.native.browser.workspacePreviewAvailable(state.sessionId,'source-request'),false);
  assert.equal(h.native.browser.workspaceAvailable(state.sessionId,'source-request'),false);
  assert.equal(h.native.browser.workspacePreviewAvailable('work-chat','work-request'),true);
  assert.equal(h.native.requests.length,before,'Inspecting the other role does not dispatch a page operation');
});

test('workspace query is an exact operation union and cannot carry a forged owner or executable URL', () => {
  assert.equal(validWorkspaceQuery({operation: 'open', url: page.url}), true);
  for (const url of ['javascript:alert(1)', 'file:///C:/secret', 'https://name:secret@example.test', 'https://example.test/\nfoo'])
    assert.equal(validWorkspaceQuery({operation: 'open', url}), false);
  for (const extra of [{token: 'forged'}, {sessionId: 'other'}, {expectedSelectionStamp: 'guess'}, {targetId: page.targetId}])
    assert.equal(validWorkspaceQuery({operation: 'open', url: page.url, ...extra}), false);
  assert.equal(validWorkspaceQuery({operation: 'read', targetId: page.targetId, targetStamp: page.targetStamp, query: {kind: 'find', offset: 0}}), false);
});

test('affirmative workspace effects require exact target proof; list rejects duplicates and excess pages', () => {
  assert.ok(parseWorkspaceReceipt(receipt(), 'open'));
  for (const operation of ['open', 'navigate', 'show'] as const) {
    const missing = {...receipt(operation)} as Record<string, unknown>;
    delete missing.targetId; delete missing.targetStamp; delete missing.createdTabId;
    assert.equal(parseWorkspaceReceipt(missing, operation), undefined);
  }
  const missingCreation = {...receipt()}; delete missingCreation.createdTabId;
  assert.equal(parseWorkspaceReceipt(missingCreation, 'open'), undefined);
  assert.equal(parseWorkspaceReceipt({...receipt(), createdTabId: 'unrelated-page'}, 'open'), undefined);
  assert.equal(parseWorkspaceReceipt({...receipt('show'), navigation: {status: 'committed', url: page.url}}, 'show'), undefined);
  assert.ok(parseWorkspaceReceipt({version: 1, operation: 'open', selectionStamp: 'selection-B', dispatch: 'dispatched',
    navigation: {status: 'unknown'}, presentation: {status: 'unknown'}}, 'open'));
  assert.equal(parseWorkspaceList({...listing(), pages: [{...page}, {...page}]}), undefined);
  assert.equal(parseWorkspaceList({...listing(), pages: Array.from({length: 11}, (_, n) => ({...page, targetId: `p-${n}`}))}), undefined);
});

test('formal view owner reaches workspace with frozen wire scope, without admitting the user page', async t => {
  const h = await setup(t, p => p.operation === 'list' ? listing() : receipt('open'));
  assert.equal(h.native.browser.workspaceAvailable('work-chat', 'work-request'), true);
  assert.equal(h.native.browser.workspaceAvailable('other-chat', 'work-request'), false);
  const opened = await h.work({operation: 'open', url: page.url});
  assert.equal(opened.operation, 'open');
  const wire = h.native.requests.findLast(r => r.method === 'context/workspace')!.payload;
  assert.equal(wire.sessionId, 'work-chat'); assert.equal(wire.requestId, 'work-request');
  assert.equal(wire.surfaceId, h.surface.id); assert.equal(wire.token, h.leases.get('work-request')!.token);
  assert.equal(h.native.requests.some(r => ['context/share', 'context/pins', 'context/read', 'context/action'].includes(r.method)), false);
  const data = await h.work({operation: 'list'}); assert.deepEqual(data, listing());
  assert.equal(h.signal.aborted, false);
});

test('unknown, native refusal and bad success receipt do not end the request or prevent its next operation', async t => {
  let mode = 'unknown';
  const h = await setup(t, p => {
    if (p.operation === 'list') return listing();
    if (mode === 'refused') throw Error('stale-document');
    if (mode === 'bad') return {...receipt('navigate'), targetId: 'wrong-target'};
    return {version: 1, operation: 'navigate', selectionStamp: 'selection-B', dispatch: 'dispatched',
      navigation: {status: 'unknown'}, presentation: {status: 'unknown'}};
  });
  const query = {operation: 'navigate', targetId: page.targetId, targetStamp: page.targetStamp, url: page.url} as const;
  assert.equal((await h.work(query)).operation, 'navigate');
  mode = 'refused'; await assert.rejects(h.work(query), {code: 'stale-document'});
  mode = 'bad'; await assert.rejects(h.work(query), {code: 'protocol-error'});
  assert.deepEqual(await h.work({operation: 'list'}), listing());
  assert.equal(h.signal.aborted, false);
  assert.equal(h.native.requests.some(r => r.method === 'context/navigation-end'), false);
});

test('show freezes fresh selection internally and refuses stale target or changed returned stamp', async t => {
  let old = false, bad = false;
  const h = await setup(t, p => {
    if (p.operation === 'list') return {...listing(), pages: [{...page, targetStamp: old ? 'changed-stamp' : page.targetStamp}]};
    assert.equal(p.operation, 'show'); assert.equal(p.expectedSelectionStamp, 'selection-B');
    return {...receipt('show'), targetStamp: bad ? 'changed-after-show' : page.targetStamp};
  });
  const query = {operation: 'show', targetId: page.targetId, targetStamp: page.targetStamp} as const;
  await h.work(query);
  const baseline = h.native.requests.filter(r => r.method === 'context/workspace' && r.payload.operation === 'show').length;
  old = true; await assert.rejects(h.work(query), {code: 'stale-document'});
  assert.equal(h.native.requests.filter(r => r.method === 'context/workspace' && r.payload.operation === 'show').length, baseline);
  old = false; bad = true; await assert.rejects(h.work(query), {code: 'protocol-error'});
  assert.equal(h.signal.aborted, false);
});

test('unknown workspace version stays unavailable and formal End rejects late workspace output', async t => {
  const unsupported = await setup(t, () => listing(), 2);
  assert.equal(unsupported.native.browser.workspaceAvailable('work-chat', 'work-request'), false);
  await assert.rejects(unsupported.work({operation: 'list'}), {code: 'unavailable'});
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const h = await setup(t, async () => {entered.resolve(); await release.promise; return listing();});
  const pending = h.work({operation: 'list'}); const rejected = assert.rejects(pending);
  await entered.promise;
  await h.native.browser.endBrowserNavigation('work-chat', 'work-request');
  release.resolve(); await rejected;
  assert.equal(h.signal.aborted, true);
  assert.equal(h.native.browser.workspaceAvailable('work-chat', 'work-request'), false);
});

for (const direct of [false,true]) for (const mode of ['closed','close-requested','reject','missing','changed','cancel'] as const) {
  if (direct && mode==='reject') continue;
  test('workspace close / '+(direct?'assistant-owned / ':'')+mode, async t => {
    const calls: string[] = [];
    const cancel = new AbortController();
    const h = await setup(t, p => {
      calls.push(p.operation);
      if (p.operation === 'list') return listing();
      if (p.operation === 'prepare-workspace-close') {
        if(direct && mode==='cancel')cancel.abort();
        assert.deepEqual(p.targets,[{sourceId: page.targetId, stamp: page.targetStamp}]);
        return {challenge:'12345678-1234-1234-1234-123456789abc',
          targets: mode === 'changed' ? [{sourceId:page.targetId, stamp:'replacement'}] : p.targets,
          preview:{tabs:[{title:'Work',origin:'https://example.test'}]}};
      }
      if (p.operation === 'discard-workspace-close') return {discarded:true};
      assert.equal(p.operation,'workspace-close');
      return {kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:page.targetId,status:mode}]};
    },1,undefined,undefined,true);
    const browser=h.native.browser;
    browser.setActionApprovalResponder(async (origin,surface,request) => {
      assert.equal(direct,false,'owned tabs must not prompt');
      assert.equal(origin,'http-owner');
      assert.equal(surface,h.surface.id);
      assert.equal(request.browserTabsClose?.targets[0]?.sourceId,page.targetId);
      if(mode==='cancel')cancel.abort();
      return {outcome:mode==='reject'?'rejected':'allowed-once'};
    });
    const result=browser.closeWorkspaceTabs({...h.request,signal:cancel.signal},
      [mode==='missing'?'user-page':page.targetId],'call-1',direct?'assistant-owned':(_,answer)=>answer());
    if(mode==='missing'||mode==='changed'||mode==='cancel') await assert.rejects(result);
    else if(mode==='reject')assert.equal((await result as {status:string}).status,'not-dispatched');
    else assert.deepEqual(await result,{kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:page.targetId,status:mode}]});
    assert.deepEqual(calls,mode==='missing'?['list']:['list','prepare-workspace-close',
      mode==='closed'||mode==='close-requested'?'workspace-close':'discard-workspace-close']);
  });
}
