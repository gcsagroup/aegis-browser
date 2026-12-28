import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {conversationNative} from './support/conversation-native.ts';

for(const preview of [false,true])test(`official workspace presentation capability is durable without disabling explicit show: ${preview}`,{timeout:30000},async t=>{
  const root=fileURLToPath(new URL('../.artifacts/workspace-presentation-host/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const page={targetId:'work-preview',targetStamp:'preview-stamp',url:'https://example.test/preview',title:'Preview',documentId:'preview-document'};
  const native=conversationNative({workspaceVersion:1,...preview?{workspacePreviewVersion:1}:{},workspaceReply(p){
    if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'selected-origin',pages:[page]};
    assert.equal(p.operation,'show');return {version:1,operation:'show',selectionStamp:'selected-origin',targetId:page.targetId,targetStamp:page.targetStamp,
      dispatch:'dispatched',navigation:{status:'not-requested'},presentation:{status:'shown'}};
  }});
  let factLine:string|undefined;
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    const context=options.messages.filter(m=>String(m.source?.kind)==='runtime-context').flatMap(m=>m.content.filter(b=>b.type==='text').flatMap(b=>b.text.split('\n')));
    const modelText=[options.system??'',...options.messages.flatMap(message=>message.content.filter(block=>block.type==='text').map(block=>block.text))].join('\n');
    const catalog=modelText.split('\n').findLast(line=>line.startsWith('{"kind":"aegis-offered-tools.v1"'));
    assert.ok(catalog,'model must receive the actual post-filter catalog rather than infer it from source permissions');
    assert.deepEqual(JSON.parse(catalog).tools,(options.tools??[]).map(tool=>tool.name).sort(),'catalog must match tools actually sent to the model');
    factLine=context.findLast(line=>line.startsWith('{"kind":"aegis-workspace-presentation"'));
    assert.equal(!!factLine,preview,'an old/absent preview handshake must not promise a card');
    assert.ok(options.tools?.some(tool=>tool.name==='browser_workspace'));
    if(step===0){
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('explicit-show'),name:'browser_workspace',arguments:JSON.stringify({operation:'show',target_id:page.targetId,target_stamp:page.targetStamp})}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'SHOWN'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  const surface=await native.native.open('presentation-host');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const text='切到那个标签，我自己看看。';const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
  await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'http-owner');
  assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);
  await waitFor(binding.eventSource,s=>s.entries.some(row=>row.event.type==='turn/end'));await waitFor(binding.session,s=>!s.running);
  const events=(await host.sessionQuery.readSession(sid)).events;
  const ended=events.findLast(row=>row.type==='turn/end');
  assert.equal(ended?.data.reason.kind,'completed',JSON.stringify(ended));
  const shown=events.find(row=>row.type==='tool/result');
  assert.ok(shown?.type==='tool/result'&&!shown.data.message.isError);
  assert.equal(shown.data.meta,null,'non-open operations must return valid JSON metadata without altering their text');
  assert.equal(native.native.requests.filter(row=>row.method==='context/workspace'&&row.payload.operation==='show').length,1);
  if(preview){
    const fact=JSON.parse(factLine!);assert.equal(fact.requestId,input.requestId);assert.equal(fact.userPreviewAvailable,true);
    assert.ok(events.some(row=>row.type==='user/message'&&String(row.data.source.kind)==='runtime-context'&&row.data.content.some(b=>b.type==='text'&&b.text.includes(factLine!))));
  }
  assert.equal(native.native.requests.some(row=>['context/share','context/pins','context/action','context/read'].includes(row.method)),false);
});

test('official Host logs workspace effects and continues after user browsing and a refused operation', {timeout:30000}, async t=>{
  const root=fileURLToPath(new URL('../.artifacts/native-workspace-host/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'profile-'));
  const page={targetId:'owned-work',targetStamp:'work-stamp',url:'https://example.test/work',title:'Work',documentId:'work-document'};
  const openReply={version:1,operation:'open',selectionStamp:'selected-user-C',dispatch:'dispatched',createdTabId:page.targetId,
    targetId:page.targetId,targetStamp:page.targetStamp,navigation:{status:'committed',url:page.url},presentation:{status:'background'}};
  let opened=false;
  const native=conversationNative({workspaceVersion:1,workspaceReply(p){
    if(p.operation==='list')return {version:1,operation:'list',selectionStamp:'selected-user-C',pages:opened?[page]:[]};
    if(p.operation==='navigate')throw Error('stale-document');
    assert.equal(p.operation,'open');opened=true;
    native.native.addTab({tabId:'user-C',documentId:'doc-C',bindingSessionId:'other-chat',sharedSessionIds:[]});
    native.native.activate('user-C');native.native.closeTab('user-B');
    return openReply;
  }});
  const model=new class extends FixtureModel {override async *stream(options:GenerateOptions){
    const step=this.calls.push(options)-1;
    if(step<4){
      assert.ok(options.tools?.some(tool=>tool.name==='browser_workspace'),'workspace must be present in the actual official request');
      const args=step===0?{operation:'open',url:page.url}:step===2?{operation:'navigate',target_id:page.targetId,target_stamp:page.targetStamp,url:page.url}:{operation:'list'};
      yield {type:'block-start',index:0,blockType:'tool-call'} as StreamChunk;
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(`work-${step}`),name:'browser_workspace',arguments:JSON.stringify(args)}} as StreamChunk;
      yield {type:'finish',reason:{kind:'tool-calls'}} as StreamChunk;return;
    }
    yield {type:'block-start',index:0,blockType:'text'} as StreamChunk;
    yield {type:'block-end',index:0,block:{type:'text',text:'CONTROLLED WORKSPACE COMPLETE'}} as StreamChunk;
    yield {type:'finish',reason:{kind:'stop'}} as StreamChunk;
  }}();
  const host=await startAssistantHost({dataRoot,browserContext:native.native.browser,skills:false,contextualTitles:false,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
  let ref:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{ref?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();await native.native.close();await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();ref=client.sessions.retain(sid,{source:'assistantView'});const binding=await ref.ready;
  native.native.browser.configureSessions({async createSession(){return sid;},async verifySession(id){assert.equal(id,sid);}});
  native.native.addTab({tabId:'user-B',documentId:'doc-B',bindingSessionId:'other-chat',sharedSessionIds:[]});
  const surface=await native.native.open('workspace-host');
  const view=await native.native.browser.selectConversationView(surface.id,sid,(await native.native.browser.readConversationView(surface.id)).stamp);
  const ids:string[]=[];
  for(const [index,text]of ['帮我查下这个网站写了什么','换个话题，讲讲彩虹'].entries()){
    const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});ids.push(input.requestId);
    await native.native.browser.bindConversationRequest(surface.id,sid,input.requestId,view.stamp,'workspace-host-http');
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);
    await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===index+1);
    await waitFor(binding.session,s=>!s.running);
  }
  const events=(await host.sessionQuery.readSession(sid)).events;
  const calls=events.filter(row=>row.type==='tool/call'),results=events.filter(row=>row.type==='tool/result');
  assert.equal(calls.length,4);assert.equal(results.length,4);
  const opening=results.find(row=>row.data.message.toolCallId==='work-0')!;
  const openedText=opening.data.message.content.find(block=>block.type==='text');
  assert.ok(openedText?.type==='text');
  assert.deepEqual(opening.data.meta,{kind:'aegis-workspace-open-result',version:1,receipt:openReply});
  assert.match(openedText.text,/^导航已提交/);assert.ok(openedText.text.includes(JSON.stringify(openReply)));
  const delivered=model.calls.flatMap(call=>call.messages).find(message=>message.role==='tool'&&message.toolCallId==='work-0');
  assert.deepEqual(delivered?.content,opening.data.message.content,'the official loop delivers the rendered feedback intact');
  for(const id of ['work-1','work-3'])assert.equal(results.find(row=>row.data.message.toolCallId===id)?.data.meta,null);
  assert.equal(results.find(row=>row.data.message.toolCallId==='work-2')?.data.meta,undefined,'SDK failures cannot resurrect a receipt');
  assert.ok(JSON.stringify(results).includes('stale-document'));
  const refusal=results.find(row=>row.data.message.toolCallId==='work-2')!;
  const refusalText=refusal.data.message.content.filter(block=>block.type==='text').map(block=>block.text).join('');
  assert.match(refusalText,/list/);assert.match(refusalText,/target_stamp/);
  assert.equal(events.filter(row=>row.type==='turn/end').every(row=>row.data.reason.kind==='completed'),true);
  for(const id of ids)assert.equal(native.leases.get(id)?.ended,true);
  assert.equal(native.native.requests.some(row=>['context/action','context/read','context/share'].includes(row.method)),false);
  await writeFile(join(root,'formal-host-evidence.json'),JSON.stringify({ids,events,native:native.native.requests,
    modelTools:model.calls.map(call=>call.tools?.map(tool=>tool.name)),controlled:true,realBrowser:false,realModel:false},null,2));
});
