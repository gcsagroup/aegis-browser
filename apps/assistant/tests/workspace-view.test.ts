import assert from 'node:assert/strict';
import {test} from 'node:test';
import {confirmWorkspaceView} from '../src/client/workspace-view.ts';

test('workspace selection uses Native confirmed SID/stamp and reads back an unknown acknowledgement without retry', async()=>{
  let selected=0,read=0;
  const actual={sessionId:'workspace-A',stamp:'confirmed-stamp'};
  assert.equal(await confirmWorkspaceView({async selectConversation(id,stamp){
    selected++;assert.equal(id,actual.sessionId);assert.equal(stamp,'old-stamp');throw Error('Lost acknowledgement');
  },async conversationView(){read++;return actual;}},actual.sessionId,'old-stamp'),actual);
  assert.equal(selected,1);assert.equal(read,1);
});

test('workspace selection cannot hide an actual different Native selection or manufacture a client-ready receipt', async()=>{
  let selected=0;
  await assert.rejects(confirmWorkspaceView({async selectConversation(){selected++;throw Error('Refused');},
    async conversationView(){return {sessionId:'other-chat',stamp:'other-stamp'};}},'workspace-A','old-stamp'),/Refused/);
  assert.equal(selected,1);
  const actual={sessionId:'workspace-A',stamp:'new-stamp'};
  assert.equal(await confirmWorkspaceView({async selectConversation(){return actual;},
    async conversationView(){assert.fail('Known ACK needs no readback');}},'workspace-A','old-stamp'),actual);
  assert.equal('inputStopped' in actual,false);
});
