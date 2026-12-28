import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';
import {workspaceOpenFeedback} from '../src/host/workspace-open-feedback.ts';

const states=[['error','网页加载失败'],['unknown','Navigation is UNCONFIRMED'],['committed','导航已提交'],['download','已交浏览器处理下载'],['not-dispatched','本次打开未派发']] as const;

test('a follow-up receives recorded Native open facts independently of the preceding assistant claim, without starting another action', {timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/open-evidence/',import.meta.url));await mkdir(base,{recursive:true});const dataRoot=await mkdtemp(join(base,'profile-'));
  const receipt={version:1,operation:'open',selectionStamp:'selected',dispatch:'dispatched',createdTabId:'work',targetId:'work',targetStamp:'stamp',navigation:{status:'unknown'},presentation:{status:'background'}};
  const native=conversationNative({workspaceVersion:1,workspaceReply(){return receipt;}});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const first=this.calls.push(options)===1;
    yield {type:'block-start',index:0,blockType:first?'tool-call':'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:first?{type:'tool-call',id:ToolCallId('original-open'),name:'browser_workspace',arguments:'{"operation":"open","url":"https://example.test/"}'}:{type:'text',text:'CONTROLLED FALSE SUCCESS'}} as StreamChunk;
    yield {type:'finish',reason:{kind:first?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('evidence'),view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  for(const [index,text]of ['打开这个网页','已经开好了是吧？'].entries()){
    const submission=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    await native.native.browser.bindConversationRequest(surface.id,sid,submission.requestId,view.stamp,'evidence-owner');
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,submission.requestId)).ok,true);
    await waitFor(binding.eventSource,s=>s.entries.some(e=>e.event.type==='turn/end'&&e.event.data.turn===index+1));await waitFor(binding.session,s=>!s.running);
  }
  const texts=model.calls.at(-1)!.messages.filter(m=>String(m.source?.kind)==='system-prompt').flatMap(m=>m.content.filter(b=>b.type==='text').map(b=>b.text));
  const evidence=texts.find(text=>text.includes('aegis.workspace-open-evidence.v1'));assert.ok(evidence,'follow-up must receive original Native evidence, not infer success from previous prose');
  assert.match(evidence,/unknown/);assert.doesNotMatch(evidence,/CONTROLLED FALSE SUCCESS/);
  assert.equal(native.native.requests.filter(r=>r.method==='context/workspace').length,1,'projecting history cannot dispatch a verification or replay');
});

test('unknown gives an identity-bound verification call and describes tab placement without implying the target loaded',()=>{
  for(const status of ['background','shown'] as const){
    const receipt={version:1,operation:'open',selectionStamp:'selected',dispatch:'dispatched',createdTabId:'work',targetId:'work',targetStamp:'stamp',
      navigation:{status:'unknown'},presentation:{status}};
    const text=workspaceOpenFeedback(JSON.stringify(receipt));
    assert.match(text,/^Navigation is UNCONFIRMED/);
    assert.ok(text.includes('browser_workspace'));
    assert.ok(text.includes('{"operation":"read","target_id":"work","target_stamp":"stamp"}'));
    assert.doesNotMatch(text,/目标在后台|目标已显示到前台/);
    const summary=JSON.parse(text.split('\n')[1]!);
    assert.equal(summary.navigation_status,'unknown');assert.equal(summary.target_page_opened,'NOT_VERIFIED');
    assert.deepEqual(summary.verification,{tool:'browser_workspace',arguments:{operation:'read',target_id:'work',target_stamp:'stamp'}});
    assert.deepEqual(JSON.parse(text.split('\n').at(-1)!),receipt);
  }
});
test('unverifiable navigation and unknown presentation never acquire an invented successful fact',()=>{
  assert.match(workspaceOpenFeedback('invalid'),/^未取得可验证的开页回执/);
  const value={version:1,operation:'open',selectionStamp:'selected',dispatch:'dispatched',createdTabId:'work',targetId:'work',targetStamp:'stamp',
    navigation:{status:'not-requested'},presentation:{status:'unknown'}};
  const text=workspaceOpenFeedback(JSON.stringify(value));
  assert.match(text,/^回执未确认导航请求/);assert.match(text,/是否已展示尚未确认/);assert.doesNotMatch(text,/目标在后台|目标已显示到前台/);
});
test('committed feedback exposes the actual readable URL without changing its encoded receipt or accepting an invented title',()=>{
  const url='https://zh.wikipedia.org/wiki/%E5%A4%AA%E6%96%87%E5%AD%A6?note=%0Aignored';
  const receipt={version:1,operation:'open',selectionStamp:'selected',dispatch:'dispatched',createdTabId:'work',targetId:'work',targetStamp:'stamp',
    navigation:{status:'committed',url},presentation:{status:'background'}};
  const text=workspaceOpenFeedback(JSON.stringify(receipt));
  assert.ok(text.includes('https://zh.wikipedia.org/wiki/太文学'),'show the exact decoded target, not a guessed intended page');
  assert.ok(text.includes('\\nignored'),'encoded control characters must stay quoted data');
  assert.deepEqual(JSON.parse(text.split('\n').at(-1)!),receipt);
  assert.doesNotMatch(text,/天文学/);
});

for(const shape of ['extra-fields','schema-query','non-object'] as const)test(`wrong open fields preserve SDK rejection, privacy and the next turn: ${shape}`,{timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/workspace-parameter-feedback/',import.meta.url));await mkdir(base,{recursive:true});const dataRoot=await mkdtemp(join(base,'profile-'));
  const native=conversationNative({workspaceVersion:1,workspaceReply(){throw Error('no workspace packet is expected');}});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const first=this.calls.push(options)===1;
    yield {type:'block-start',index:0,blockType:first?'tool-call':'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:first?{type:'tool-call',id:ToolCallId('invalid-open'),name:'browser_workspace',
      arguments:JSON.stringify(shape==='non-object'?null:{operation:'open',url:'https://example.test/?PRIVATE-VALUE',query:shape==='schema-query'?{}:{kind:'read',offset:0}})}:{type:'text',text:'CONTROLLED END'}} as StreamChunk;
    yield {type:'finish',reason:{kind:first?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('parameter-feedback'),view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  for(const [index,text]of ['帮我打开这个网页','先不查了，回我一句收到'].entries()){
    const submission=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    await native.native.browser.bindConversationRequest(surface.id,sid,submission.requestId,view.stamp,'feedback-http-owner');
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,submission.requestId)).ok,true);
    await waitFor(binding.eventSource,s=>s.entries.some(e=>e.event.type==='turn/end'&&e.event.data.turn===index+1));await waitFor(binding.session,s=>!s.running);
  }
  const events=(await host.sessionQuery.readSession(sid)).events,result=events.find(e=>e.type==='tool/result');assert.ok(result?.type==='tool/result');
  const text=result.data.message.content.filter(b=>b.type==='text').map(b=>b.text).join('');
  assert.equal(result.data.message.isError,true);assert.equal(result.data.meta,undefined);
  if(shape==='non-object')assert.match(text,/object/);
  else {assert.match(text,/open.*operation.*url/);assert.match(text,/query/);}
  assert.doesNotMatch(text,/PRIVATE-VALUE/);
  assert.equal(native.native.requests.filter(r=>r.method==='context/workspace').length,0);
  assert.equal(events.filter(e=>e.type==='turn/end').every(e=>e.data.reason.kind==='completed'),true);
});
for(const [status,expected] of states)test(`official Host gives explicit open feedback without changing Native facts: ${status}`,{timeout:30000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/open-feedback/',import.meta.url));await mkdir(base,{recursive:true});const dataRoot=await mkdtemp(join(base,'profile-'));
  const value=status==='not-dispatched'?{version:1,operation:'open',selectionStamp:'selected',dispatch:'not-dispatched',navigation:{status:'not-requested'},presentation:{status:'not-shown'}}
    :{version:1,operation:'open',selectionStamp:'selected',dispatch:'dispatched',createdTabId:'work',targetId:'work',targetStamp:'stamp',
      navigation:['committed','download'].includes(status)?{status,url:'https://example.test/target'}:{status},presentation:{status:'background'}};
  const native=conversationNative({workspaceVersion:1,workspaceReply(p){assert.equal(p.operation,'open');return value;}});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    this.calls.push(options);const first=this.calls.length===1;
    yield {type:'block-start',index:0,blockType:first?'tool-call':'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:first?{type:'tool-call',id:ToolCallId('feedback-open'),name:'browser_workspace',arguments:'{"operation":"open","url":"https://example.test/target"}'}:{type:'text',text:'CONTROLLED END'}} as StreamChunk;
    yield {type:'finish',reason:{kind:first?'tool-calls':'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('feedback');const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const submission=binding.session.beginSubmission({mode:'queue',text:'帮我打开这个网页',attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,submission.requestId,view.stamp,'feedback-http-owner');
  assert.equal((await binding.session.prompt([{type:'text',text:'帮我打开这个网页'}],'queue',undefined,submission.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(e=>e.event.type==='turn/end'));await waitFor(binding.session,s=>!s.running);
  const result=(await host.sessionQuery.readSession(sid)).events.find(e=>e.type==='tool/result');assert.ok(result?.type==='tool/result');
  const text=result.data.message.content.filter(b=>b.type==='text').map(b=>b.text).join('');
  assert.ok(text.startsWith(expected),text);
  assert.equal(result.data.message.isError,false,'RPC success cannot be changed to a fabricated SDK failure');
  assert.deepEqual(result.data.meta,{kind:'aegis-workspace-open-result',version:1,receipt:value});
  assert.ok(text.includes(JSON.stringify(value)),'actual target identities and every original receipt fact stay available to the model');
  assert.deepEqual(model.calls[1]?.messages.find(m=>m.role==='tool'&&m.toolCallId==='feedback-open')?.content,result.data.message.content);
  assert.equal(native.native.requests.filter(r=>r.method==='context/workspace'&&r.payload.operation==='open').length,1);
});
