import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNativeFixture } from './support/native.ts';

for (const mode of ['reuse','different-tab','replaced','revoked','changed-view','already-shared','different-owner','different-url'] as const) {
  test('answer link sharing on workspace reuse: '+mode,async t=>{
    const sid='chat-A', url='https://example.test/details';
    const n=createNativeFixture({conversationViewVersion:1,conversationLifecycleVersion:1,quoteSharingVersion:1,
      createdTabSharingVersion:1,requestOwnerVersion:1,navigationVersion:3,workspaceVersion:1,
      workspaceCurrentSourceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,
      showWorkspaceLink(payload) {
        assert.equal(payload.sessionId,sid);assert.equal(payload.url,url);
        n.activate('work');return {tabId:'work'};
      }});
    t.after(()=>n.close());
    n.browser.configureSessions({async createSession(){return sid;},async verifySession(){}});
    n.addTab({tabId:'source',bindingSessionId:sid,sharedSessionIds:[sid],activate:true});
    n.addTab({tabId:'work',url:mode==='different-url'?url+'/other':url,documentId:'doc-work',
      bindingSessionId:sid,sharedSessionIds:mode==='already-shared'||mode==='revoked'?[sid]:[],activate:false,
      creation:{kind:'assistant-task',userInitiated:false,sourceKind:'browser-workspace',
        sourceSessionId:mode==='different-owner'?'chat-B':sid,sourceRequestId:'request-1'}});
    const {id}=await n.open('view');
    await n.browser.state(id);
    const view=await n.browser.selectConversationView(id,sid,(await n.browser.readConversationView(id)).stamp);
    const initial=await n.browser.state(id);
    const gate=n.pauseNextLinkReply();
    const open=n.browser.showWorkspaceLink(id,sid,view.stamp,url);
    await gate.entered;
    if(mode==='different-tab')n.activate('source');
    if(mode==='replaced')n.navigate('work',{documentId:'replacement',url});
    if(mode==='changed-view')n.chooseConversation(id,'chat-Y');
    if(mode==='revoked'){
      const now=await n.browser.state(id);
      await n.browser.share(id,sid,'work',false,now.selectionKey!,undefined,undefined,
        {viewStamp:view.stamp,currentSourceKey:now.currentSourceKey!});
    }
    gate.resume();
    await open;
    const state=await n.browser.state(id);
    assert.equal(n.requests.filter(p=>p.method==='context/open-link').length,1);
    assert.equal(state.tabs.length,initial.tabs.length);
    assert.equal(state.sharedTabs.some(tab=>tab.tabId==='work'),mode==='reuse'||mode==='already-shared');
    if(mode!=='changed-view')assert.ok(state.sharedTabs.some(tab=>tab.tabId==='source'));
    assert.equal(n.requests.filter(p=>p.method==='context/pins'&&p.payload.sharingIntent?.kind==='manual').length,
      mode==='reuse'||mode==='revoked'?1:0);
  });
}
