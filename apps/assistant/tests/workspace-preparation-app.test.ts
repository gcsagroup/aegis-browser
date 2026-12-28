import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {openAppTestPage} from './support/app-page.ts';
import {conversationNative} from './support/conversation-native.ts';
import {FixtureModel} from './support/runtime.ts';

for(const failure of ['changed','unavailable','invalid'] as const)
test(`pure-text preparation ${failure} preserves draft, reports the connection stage and allows a user retry`,{timeout:25000},async t=>{
  const dataRoot=await mkdtemp(join(tmpdir(),'aegis-preparation-ui-'));
  const native=conversationNative({conversationLifecycleVersion:1,workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    bindReply(reply,payload){return {...reply,...payload.currentSource?{currentSource:{status:'unavailable',reason:'unsupported-page'}}:{}};},
    workspaceReply(p){assert.equal(p.operation,'control');return {version:1,operation:'control',epoch:'test-control',phase:'assistant'};}});
  const model=new FixtureModel();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  native.native.browser.configureSessions({async createSession(){return (await host.sessionController.create({})).sessionId;},
    async verifySession(sid){await host.sessionController.page({address:{kind:'session',sessionId:sid as SessionId},maxMessages:1},AbortSignal.timeout(5000));}});
  const surface=await native.native.open('preparation-test'),app=await listenAssistantApp(host,'c'.repeat(64),{browser:native.native.browser});
  let attempts=0,block=true;
  const page=await openAppTestPage({origin:app.origin,token:surface.token,beforeRequest:async request=>{
    if(new URL(request.url).pathname!=='/bridge/browser/workspace-request/prepare')return;
    attempts++;if(!block)return;
    return failure==='invalid'?Response.json({prepared:false,error:'PRIVATE_DIAGNOSTIC'}):Response.json({error:'PRIVATE_DIAGNOSTIC'},{status:failure==='changed'?409:503});
  }});
  t.after(async()=>{try{await page.close();}finally{await app.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});}});
  await page.wait(()=>!!page.sessionId&&!page.button('model-toggle').disabled&&!page.sharingPending,'real built composer ready');
  const sid=page.sessionId;page.edit('第一个结果是啥，点进去');await page.wait(()=>!page.button('send').disabled,'plain text ready');page.button('send').click();
  await page.wait(()=>page.element('status').classList.contains('error')&&!page.button('send').disabled,'preparation refusal visible',true);
  assert.equal(page.input.value,'第一个结果是啥，点进去');assert.equal(page.sessionId,sid);assert.equal(model.calls.length,0);assert.equal(attempts,1);
  const notice = page.element('status').textContent!;
  assert.match(notice, /草稿已保留/);
  assert.match(notice, failure === 'changed' ? /页面连接已变化/ :
    failure === 'unavailable' ? /网页连接暂时不可用/ : /工作页请求尚未确认/);
  assert.doesNotMatch(page.element('status').textContent!,/附件|引用|PRIVATE_DIAGNOSTIC/);
  block=false;page.button('send').click();
  await page.wait(()=>page.rows('assistant').includes('fixture-answer-1')&&page.button('stop').hidden,'explicit retry reaches actual Host once',true);
  assert.equal(attempts,2);assert.equal(model.calls.length,1);assert.equal(page.input.value,'');
  assert.equal(page.element('status').classList.contains('error'),false);assert.deepEqual(page.errors,[]);
});
