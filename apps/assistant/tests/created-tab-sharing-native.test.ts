import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createNativeFixture} from './support/native.ts';

// Real Node client + framed bytes; Native facts controlled, no browser/Host E2E.
const modern = {conversationViewVersion:1,conversationLifecycleVersion:1,quoteSharingVersion:1,
  requestOwnerVersion:1,navigationVersion:3,workspaceVersion:1,workspaceCurrentSourceVersion:1,
  workspaceActionsVersion:1,workspaceControlVersion:1};

test('created sharing requires the exact version and the existing lifecycle/manual-denial contracts',async t=>{
  for(const options of [{createdTabSharingVersion:2},{createdTabSharingVersion:1},
    {...modern,quoteSharingVersion:undefined,createdTabSharingVersion:1}]){
    const native=createNativeFixture(options);t.after(()=>native.close());
    await assert.rejects(native.open('unsupported-created-sharing'),/registration refused/);
  }
  const native=createNativeFixture({...modern,createdTabSharingVersion:1});t.after(()=>native.close());
  const surface=await native.open('created-sharing-v1');assert.ok(surface.id);
});

test('a creation offer without negotiated support or on a script/existing page is a protocol error',async t=>{
  for(const kind of ['existing','script','independent'] as const){
    const native=createNativeFixture({...modern,...kind==='independent'?{}:{createdTabSharingVersion:1},
      catalogReply(_payload,fact){return {...fact,tabs:(fact.tabs as Record<string,unknown>[]).map(row=>
        ({...row,creation:{kind,userInitiated:kind==='independent'},createdSharingSessionId:'chat-A'}))};}});
    t.after(()=>native.close());
    native.browser.configureSessions({async createSession(){return 'chat-A';},async verifySession(){}});
    const surface=await native.open('invalid-created-'+kind);
    await assert.rejects(native.browser.state(surface.id),/protocol-error/);
    assert.equal(native.requests.some(row=>row.method==='context/pins'),false);
  }
});

test('a well-formed framed creation offer cannot bypass official receiver verification',async t=>{
  const native=createNativeFixture({...modern,createdTabSharingVersion:1,
    catalogReply(_payload,fact){return {...fact,tabs:(fact.tabs as Record<string,unknown>[]).map(row=>
      ({...row,creation:{kind:'independent',userInitiated:true},createdSharingSessionId:'missing-receiver'}))};}});
  t.after(()=>native.close());let creates=0;
  native.browser.configureSessions({async createSession(){++creates;return 'actual-chat';},
    async verifySession(sid){if(sid!=='actual-chat')throw Error('missing official receiver');}});
  const surface=await native.open('unverified-created');const state=await native.browser.state(surface.id);
  assert.equal(state.materialView?.sessionId,'actual-chat');assert.equal(creates,1,'only the normal first window seed');
  assert.equal(native.requests.some(row=>row.method==='context/pins'&&row.payload.sharingIntent?.kind==='created'),false);
  assert.equal(native.requests.some(row=>row.method==='context/rebind'||row.method==='context/open-session'),false);
});
