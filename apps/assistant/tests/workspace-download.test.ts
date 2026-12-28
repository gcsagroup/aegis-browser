import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {conversationNative} from './support/conversation-native.ts';
import {validWorkspaceQuery, type WorkspaceQuery} from '../src/browser/workspace.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

const target={targetId:'work-page',targetStamp:'stamp-A'};
const download={kind:'aegis-browser-download',sourceId:target.targetId,status:'complete',guid:'download-guid',
  fileName:'source.pdf',mimeType:'application/pdf',receivedBytes:48,totalBytes:48};
const query={operation:'download',...target} as unknown as WorkspaceQuery;
async function setup(t:TestContext,version:number|undefined,reply:(p:Record<string,any>)=>unknown){
  const h=conversationNative({workspaceVersion:1,workspaceControlVersion:1,workspaceDownloadsVersion:version,
    workspaceReply:p=>p.operation==='list'?{version:1,operation:'list',selectionStamp:'selection',
      pages:[{...target,url:'https://example.test/source.pdf',title:'PDF',documentId:null}]}:reply(p)});
  t.after(()=>h.native.close());
  h.native.browser.configureSessions({async createSession(){throw Error('Unexpected creation');},async verifySession(){}});
  const surface=await h.native.open('download-surface');
  const view=await h.native.browser.selectConversationView(surface.id,'download-chat',(await h.native.browser.readConversationView(surface.id)).stamp);
  await h.native.browser.bindConversationRequest(surface.id,'download-chat','download-request',view.stamp,'download-owner');
  const request={sessionId:'download-chat',requestId:'download-request',workspaceControlEpoch:'epoch-A',signal:AbortSignal.timeout(5000)} as BrowserContextPreparation;
  const approved:BrowserContextPreparation={...request,confirmDownload:(_signal,ask)=>ask()};
  const questions:string[]=[];
  h.native.browser.setActionApprovalResponder(async(_origin,_surface,prompt)=>{
    questions.push(prompt.workspaceAction!.detail);
    return {outcome:'allowed-once'};
  });
  return {...h,surface,request,questions,work:h.native.browser.workspace.bind(h.native.browser,approved)};
}
test('workspace downloads accept only bounded targets or guid-only status',()=>{
  assert.ok(validWorkspaceQuery(query));
  assert.ok(validWorkspaceQuery({operation:'download_status',guid:'download-guid'}));
  for(const extra of [{token:'forged'},{sessionId:'elsewhere'},{guid:'unrelated'}])assert.equal(validWorkspaceQuery({...query,...extra}),false);
  for(const url of ['file:///C:/secret','https://user:password@example.test','https://example.test/\nfoo'])assert.equal(validWorkspaceQuery({...query,url}),false);
  assert.equal(validWorkspaceQuery({operation:'download_status',guid:'download-guid',...target}),false);
});
test('negotiated View download sends frozen owner and reuses strict actual item receipt',async t=>{
  const h=await setup(t,1,p=>({version:1,operation:p.operation,download}));
  const result=await h.work(query);assert.equal(result.operation,'download');assert.deepEqual((result as any).download,download);
  const wire=h.native.requests.findLast(r=>r.method==='context/workspace')!.payload;
  assert.equal(wire.sessionId,'download-chat');assert.equal(wire.requestId,'download-request');
  assert.equal(wire.token,h.leases.get('download-request')!.token);assert.equal(wire.controlEpoch,'epoch-A');
  assert.equal(h.native.requests.some(r=>['context/action','context/read','context/share','context/tab-command'].includes(r.method)),false);
  await h.work({operation:'download_status',guid:download.guid} as unknown as WorkspaceQuery);
  assert.deepEqual(h.questions,['https://example.test/source.pdf']);
});
test('download needs an answer for this exact call and a live request when it returns',async t=>{
  const h=await setup(t,1,()=>{throw Error('must not save');});
  const run=(r:BrowserContextPreparation)=>h.native.browser.workspace(r,query);
  await assert.rejects(run(h.request),{delivery:'not-dispatched'});
  await assert.rejects(run({...h.request,confirmDownload:async()=>({outcome:'allowed-once'})}),{delivery:'not-dispatched'});
  await assert.rejects(run({...h.request,confirmDownload:async(_,ask)=>{await ask();return {outcome:'allowed-once',grantScope:'session'};}}),{delivery:'not-dispatched'});
  const stop=new AbortController();
  await assert.rejects(run({...h.request,signal:stop.signal,confirmDownload:async(_,ask)=>{const answer=await ask();stop.abort();return answer;}}),{name:'AbortError'});
  assert.equal(h.native.requests.filter(r=>r.method==='context/workspace'&&r.payload.operation==='download').length,0);
});
test('old or unknown download capability rejects without any download dispatch',async t=>{
  for(const version of [undefined,2]){
    const h=await setup(t,version,()=>{throw Error('Must not dispatch');});
    await assert.rejects(h.work(query),{code:'unavailable'});
    assert.equal(h.native.requests.filter(r=>r.method==='context/workspace').length,0);
  }
});
test('wrong target, mismatched guid and malformed item are rejected without ending later work',async t=>{
  let item:Record<string,unknown>={...download,sourceId:'wrong-page'};
  const h=await setup(t,1,p=>p.operation==='list'?{version:1,operation:'list',selectionStamp:'selection',pages:[]}:{version:1,operation:p.operation,download:item});
  await assert.rejects(h.work(query),{code:'protocol-error'});
  await assert.rejects(h.work({operation:'download_status',guid:'wrong-guid'} as unknown as WorkspaceQuery),{code:'protocol-error'});
  item={...download,receivedBytes:-1};await assert.rejects(h.work(query));
  await h.work({operation:'list'});assert.equal(h.leases.get('download-request')!.ended,false);
});
test('Stop while download receipt is delayed rejects late output and never replays',async t=>{
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  const h=await setup(t,1,async p=>{entered.resolve();await release.promise;return {version:1,operation:p.operation,download};});
  const pending=h.work(query),rejected=assert.rejects(pending);await entered.promise;
  await h.native.browser.endBrowserNavigation('download-chat','download-request');release.resolve();await rejected;
  assert.equal(h.native.requests.filter(r=>r.method==='context/workspace'&&r.payload.operation==='download').length,1);
  assert.equal(h.leases.get('download-request')!.ended,true);
});
