import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseWorkspaceCurrentSource, validWorkspaceCurrentSourceSelector} from '../src/browser/workspace.ts';
import {conversationNative} from './support/conversation-native.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

const selector={sourceId:'original-A',sourceStamp:'stamp-A',expectedSelectionStamp:'selection-A'};
const page={targetId:selector.sourceId,targetStamp:selector.sourceStamp,url:'https://example.test/original',title:'Original',documentId:'document-A'};
const unavailableIdentity={status:'unavailable',reason:'unsupported-page',page:{...page,documentId:null}} as const;
const request:BrowserContextPreparation={sessionId:'current-source-chat' as BrowserContextPreparation['sessionId'],
  requestId:'current-source-rid' as BrowserContextPreparation['requestId'],signal:new AbortController().signal};

test('current-source witness accepts only exact metadata and cannot carry page material or broaden its selector',()=>{
  assert.equal(validWorkspaceCurrentSourceSelector(selector),true);
  assert.equal(validWorkspaceCurrentSourceSelector({...selector,url:page.url}),false);
  assert.equal(validWorkspaceCurrentSourceSelector({...selector,sourceId:''}),false);
  assert.deepEqual(parseWorkspaceCurrentSource({status:'ready',page}),{status:'ready',page});
  for(const value of [{status:'ready',page:{...page,text:'private body'}},{status:'ready',page:{...page,documentId:null}},
    {status:'ready',page,text:'private body'},{status:'unavailable',reason:'all-tabs'},
    ...['','javascript:alert(1)','https://user:password@example.test/'].map(url=>({status:'ready',page:{...page,url}}))])
    assert.equal(parseWorkspaceCurrentSource(value),undefined);
});

test('an unreadable current HTTP page keeps exact identity without supplying document authority',()=>{
  assert.deepEqual(parseWorkspaceCurrentSource(unavailableIdentity),unavailableIdentity);
  assert.deepEqual(parseWorkspaceCurrentSource({...unavailableIdentity,reason:'page-loading'}),{...unavailableIdentity,reason:'page-loading'});
  for(const fact of [{...unavailableIdentity,reason:'scope-mismatch'},{...unavailableIdentity,reason:'stale-document'},
    {...unavailableIdentity,page},{...unavailableIdentity,page:{...unavailableIdentity.page,text:'body'}},
    ...['chrome://settings/','https://name:secret@example.test/'].map(url=>({...unavailableIdentity,page:{...unavailableIdentity.page,url}}))])
    assert.equal(parseWorkspaceCurrentSource(fact),undefined,'unavailable identity cannot contain a usable document, internal URL, body or foreign scope');
});

test('a same-tab document change retires the current-source gesture without changing the legacy chat gesture',async t=>{
  const n=conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceCurrentSourceVersion:1});
  t.after(()=>n.native.close());
  n.native.browser.configureSessions({async createSession(){return 'source-chat';},async verifySession(){}});
  n.native.addTab({tabId:'original-A',bindingSessionId:'source-chat',documentId:'document-A',url:page.url,activate:true,sharedSessionIds:[]});
  const surface=await n.native.open('source-gesture');
  const before=await n.native.browser.watch(surface.id,0,request.signal);
  assert.equal(typeof before.currentSourceKey,'string');
  const original=n.native.browser.currentSourceForGesture(surface.id,before.currentSourceKey!);
  assert.equal(original?.sourceId,'original-A');
  n.native.navigate('original-A',{documentId:'document-B',url:page.url});
  const after=await n.native.browser.watch(surface.id,before.version,request.signal);
  assert.equal(after.selectionKey,before.selectionKey,'legacy tab/chat intent remains stable');
  assert.notEqual(after.currentSourceKey,before.currentSourceKey,'the document-specific send selector must rotate');
  assert.equal(n.native.browser.currentSourceForGesture(surface.id,before.currentSourceKey!),undefined,'an old send cannot select the new document');
  assert.notEqual(n.native.browser.currentSourceForGesture(surface.id,after.currentSourceKey!)?.sourceStamp,original?.sourceStamp);
  assert.equal(n.native.requests.some(row=>['context/read','context/action','context/pins'].includes(row.method)),false);
});

for(const variant of ['valid','unavailable','unavailable-identity','identity-foreign-id','identity-foreign-stamp','identity-extra-body',
  'foreign-id','foreign-stamp','extra-body','missing-ack','future-capability'] as const)
  test(`Native current-source binding ACK: ${variant}`,async t=>{
    const n=conversationNative({workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,
      workspaceCurrentSourceVersion:variant==='future-capability'?2:1,
      bindReply(reply,payload){
        assert.deepEqual(payload.currentSource,selector);
        if(variant==='missing-ack')return reply;
        const currentSource=variant==='unavailable'?{status:'unavailable',reason:'stale-document'}:
          variant==='unavailable-identity'||variant.startsWith('identity-')?{...unavailableIdentity,page:{...unavailableIdentity.page,
            ...variant==='identity-foreign-id'?{targetId:'other-tab'}:{},
            ...variant==='identity-foreign-stamp'?{targetStamp:'other-stamp'}:{},
            ...variant==='identity-extra-body'?{text:'private body'}:{}}}:
          {status:'ready',page:{...page,...variant==='foreign-id'?{targetId:'other-tab'}:{},
            ...variant==='foreign-stamp'?{targetStamp:'other-stamp'}:{},...variant==='extra-body'?{text:'must not cross'}:{}}};
        return {...reply,currentSource};
      }});
    t.after(()=>n.native.close());
    const browser=n.native.browser;
    browser.configureSessions({async createSession(){return request.sessionId;},async verifySession(sid){assert.equal(sid,request.sessionId);}});
    const surface=await n.native.open('current-source-ack');
    const view=await browser.selectConversationView(surface.id,request.sessionId,(await browser.readConversationView(surface.id)).stamp);
    const bind=()=>browser.bindConversationRequest(surface.id,request.sessionId,request.requestId,view.stamp,'current-source-http',request.signal,selector);
    if(variant!=='valid'&&variant!=='unavailable'&&variant!=='unavailable-identity') {
      await assert.rejects(bind());
      assert.equal(browser.workspaceCurrentSource(request),undefined);
      assert.equal(variant==='future-capability'?n.leases.size:n.leases.get(request.requestId)?.ended,
        variant==='future-capability'?0:true,'bad ACKs retire Native tokens; unsupported capabilities never bind');
      return;
    }
    await bind();
    const expected=variant==='valid'?{status:'ready',page}:variant==='unavailable-identity'?unavailableIdentity:{status:'unavailable',reason:'stale-document'};
    assert.deepEqual(browser.workspaceCurrentSource(request),expected);
    assert.equal((await browser.prepare(request)).status,'unavailable','identity alone supplies no Source body or permission');
    const calls=n.native.requests.filter(row=>row.method==='context/navigation-bind').length;
    await bind();assert.equal(n.native.requests.filter(row=>row.method==='context/navigation-bind').length,calls);
    await browser.bindConversationRequest(surface.id,request.sessionId,request.requestId,view.stamp,'current-source-http',request.signal);
    assert.deepEqual(browser.workspaceCurrentSource(request),expected,
      'formal prompt binding after preparation keeps the original frozen witness');
    await assert.rejects(browser.bindConversationRequest(surface.id,request.sessionId,request.requestId,view.stamp,'current-source-http',request.signal,
      {...selector,sourceId:'different-physical-tab'}));
    assert.equal(n.leases.get(request.requestId)?.ended,false,'a conflicting rebind must not retire the original lease');
    assert.equal(n.native.requests.some(row=>['context/read','context/action','context/pins'].includes(row.method)),false);
    await browser.endActionRequest('current-source-http',surface.id,request.sessionId,request.requestId);
    assert.equal(n.leases.get(request.requestId)?.ended,true);
  });
