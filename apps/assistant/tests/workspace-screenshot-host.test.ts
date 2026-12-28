import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import {crc32,deflateSync} from 'node:zlib';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
import type {WorkspaceScreenshotRequest} from '../src/browser/workspace-screenshot.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript,type TranscriptEvent} from '../src/client/transcript.ts';

const png=(()=>{
  const chunk=(type:string,data:Buffer)=>{const bytes=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);
    head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(bytes));return Buffer.concat([head,bytes,tail]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(5))),chunk('IEND',Buffer.alloc(0))]);
})();
const document={profileId:'P',windowId:'W',tabId:'owned-page',documentId:'owned-document',url:'https://example.test/work',title:'Work'};

for(const phase of ['image','view-only','text-disabled','local-enabled','revoked-during-storage','revoked-during-release','late-stop','legacy','page-changed'] as const)
test(`owned screenshot official image publication and recovery: ${phase}`,{timeout:30000},async t=>{
  const textOnly=phase==='text-disabled'||phase==='local-enabled';
  let valid=true,captures=0,releases=0,auxCalls=0,needCapture=true,toolId=0;
  const prepared:string[]=[],entered=Promise.withResolvers<void>(),aborted=Promise.withResolvers<void>(),late=Promise.withResolvers<void>();
  const provider={
    async prepare(request:BrowserContextPreparation){prepared.push(request.requestId);return {status:'not-shared' as const,sources:[]};},
    workspaceScreenshotAvailable(){return phase!=='legacy'&&valid;},
    workspaceAvailable(){return phase==='page-changed';},
    async workspaceControl(){return {version:1,operation:'control',epoch:'lease',phase:'assistant'} as const;},
    async workspace(request:BrowserContextPreparation,q:{operation:string}){
      assert.equal(q.operation,'list');assert.equal(request.requestId,prepared.at(-1));
      return {version:1,operation:'list',selectionStamp:'selected',pages:[{targetId:document.tabId,
        targetStamp:'replacement-stamp',documentId:document.documentId,url:'https://example.test/video/B',title:'B'}]} as const;
    },
    async workspaceScreenshot(request:WorkspaceScreenshotRequest){
      assert.equal(request.targetId,document.tabId);assert.equal(request.targetStamp,'owned-stamp');
      assert.equal(request.requestId,prepared.at(-1),'only the current formally prepared request owns these pixels');
      const ordinal=++captures;
      if(phase==='page-changed')throw new NativeChannelError('scope-mismatch','refused');
      if(phase==='late-stop'&&ordinal===1){
        request.signal.addEventListener('abort',()=>aborted.resolve(),{once:true});entered.resolve();
        await late.promise; // Deliberately late trusted capture result tests the publication gate.
      }
      return {manifest:{captureId:'owned-capture',sessionId:request.sessionId,requestId:request.requestId,
        targetId:request.targetId,targetStamp:request.targetStamp,document,source:'workspace-viewport' as const,mimeType:'image/png' as const,
        width:1,height:1,byteLength:png.length,sha256:createHash('sha256').update(png).digest('hex'),capturedAt:new Date().toISOString(),
        viewport:{widthDip:1,heightDip:1,deviceScaleFactor:1}},data:png,
        async validate(){request.signal.throwIfAborted();if(!valid)throw Error('original owned association revoked');},
        async release(){releases++;if(phase==='revoked-during-release'&&ordinal===1)valid=false;}};
    },
  };
  class Model extends FixtureModel{
    override async listModels(provider:string){return [{provider,id:'fixture',name:'CONTROLLED PRIMARY',inputModalities:textOnly?['text'] as const:['text','image'] as const}];}
    override async resolveModel(provider:string,id:string){return {...(await this.listModels(provider))[0]!,id};}
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(options);
      assert.equal(!!options.tools?.some(tool=>tool.name==='browser_workspace_screenshot'),phase!=='legacy'&&valid);
      assert.equal(options.tools?.some(tool=>tool.name==='browser_screenshot'),false,'owned pixel authority must not advertise Source screenshot');
      if(needCapture&&phase!=='legacy'){
        needCapture=false;toolId++;
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('owned-image-'+toolId),name:'browser_workspace_screenshot',
          arguments:JSON.stringify({target_id:document.tabId,target_stamp:'owned-stamp',question:'图中有什么？',...phase==='view-only'?{for_input:true}:{}})}};
        yield {type:'finish',reason:{kind:'tool-calls'}};return;
      }
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'block-end',index:0,block:{type:'text',text:'继续回答'}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  const base=fileURLToPath(new URL('../.artifacts/workspace-screenshot-host/',import.meta.url));await mkdir(base,{recursive:true});
  const dataRoot=await mkdtemp(join(base,'profile-')),model=new Model();
  const host=await startAssistantHost({dataRoot,skills:false,contextualTitles:false,browserContext:provider,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const saveImage=host.attachments.saveImage.bind(host.attachments);
  if(phase==='revoked-during-storage')host.attachments.saveImage=async input=>{const result=await saveImage(input);if(captures===1)valid=false;return result;};
  host.localVision.ready=async signal=>{signal.throwIfAborted();assert.equal(textOnly,true,'an image-capable primary must not consult local fallback');return phase==='local-enabled';};
  host.localVision.observe=async({image,signal})=>{auxCalls++;signal.throwIfAborted();assert.ok((await host.attachments.readImage(image)).data.length);
    return {kind:'local-visual-observation',text:'CONTROLLED OWNED VISUAL DESCRIPTION',packageId:'controlled-only',elapsedMs:1,validate(){assert.equal(valid,true);}};};
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{late.resolve();retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();
    assert.equal(dirname(resolve(dataRoot)),resolve(base));await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,v=>v!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  const send=async(text:string)=>{needCapture=true;const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);return input.requestId;};
  const finish=async(count:number)=>{await waitFor(binding.eventSource,s=>s.entries.filter(row=>row.event.type==='turn/end').length===count);
    await waitFor(binding.session,s=>!s.running);return binding.eventSource.getSnapshot().entries.map(row=>row.event);};
  const first=await send('看看工作页的画面');
  if(phase==='late-stop'){
    await entered.promise;const stop=binding.session.cancel();await aborted.promise;late.resolve();assert.equal((await stop).ok,true);
  }
  let events=await finish(1);
  const firstImages=events.flatMap(e=>e.type==='tool/result'?e.data.message.content.filter(b=>b.type==='image'):[]);
  const expectedImage=phase==='image'||phase==='view-only';assert.equal(firstImages.length,expectedImage?1:0);
  const lastInputImages=model.calls.at(-1)!.messages.flatMap(m=>m.content).filter(b=>b.type==='image');
  assert.equal(lastInputImages.length,expectedImage?1:0,'actual next official model input contains only admitted image parts');
  assert.equal(auxCalls,phase==='local-enabled'?1:0);
  assert.equal(captures,phase==='text-disabled'||phase==='legacy'?0:1);
  if(phase==='page-changed'){
    assert.equal(releases,0);
    const receipt=events.find(e=>e.type==='tool/result');
    assert.ok(receipt?.type==='tool/result'&&receipt.data.message.isError);
    const input=JSON.stringify(model.calls.at(-1)!.messages);
    assert.match(input,/scope-mismatch/);assert.match(input,/replacement-stamp/);assert.match(input,/example.test\/video\/B/);
  }else assert.equal(releases,captures);
  if(expectedImage){
    const receipt=events.find(e=>e.type==='tool/result');
    assert.ok(receipt?.type==='tool/result');
    const text=receipt.data.message.content.find(b=>b.type==='text');
    assert.ok(text?.type==='text');
    const payload=JSON.parse(text.text);
    assert.equal(payload.visualClick,phase==='view-only'?'unavailable':undefined);
    assert.equal(payload.imageRef,undefined);
    const ref=firstImages[0]!.attachment,stored=await host.attachments.readImage(ref);
    const bytes=await binding.session.readAttachment(ref);assert.ok(bytes.ok);
    assert.deepEqual([...bytes.value.data],[...stored.data],'the official Client reads the same normalized stored image');
    assert.deepEqual([...bytes.value.data.slice(0,8)],[137,80,78,71,13,10,26,10]);
    assert.equal(Buffer.from(bytes.value.data).readUInt32BE(16),ref.width);assert.equal(Buffer.from(bytes.value.data).readUInt32BE(20),ref.height);
    assert.equal(ref.width,1);assert.equal(ref.height,1);assert.equal(lastInputImages[0]!.attachment.attachmentId,ref.attachmentId);
    const records=projectExecutionRecords(events as readonly TranscriptEvent[]).get(1)!;assert.equal(records[0]!.readOnly,true);assert.equal(records[0]!.state,'succeeded');
    const row=projectTranscript(events as readonly TranscriptEvent[]).rows.find(row=>row.kind==='turn');assert.ok(row?.kind==='turn');
    assert.ok(row.workspaceTargets?.includes(document.tabId));assert.equal(row.actionNotice,undefined);
  }
  if(phase==='local-enabled'){
    const result=events.find(e=>e.type==='tool/result');assert.ok(result?.type==='tool/result');assert.notEqual(result.data.message.isError,true);
    assert.match(JSON.stringify(model.calls.at(-1)!.messages),/CONTROLLED OWNED VISUAL DESCRIPTION/);
    const inputText=model.calls.at(-1)!.messages.flatMap(message=>message.content).filter(block=>block.type==='text').map(block=>block.text).join('\n');
    assert.doesNotMatch(inputText,/screenshotAttachmentId|captureSha256|sha256:[a-f0-9]{64}/,'storage identities must not be advertised to the model as screenshot delivery');
    assert.equal(result.data.message.content.some(block=>block.type==='image'),false,'a description-only result does not publish an image attachment');
    const row=projectTranscript(events as readonly TranscriptEvent[]).rows.find(row=>row.kind==='turn');assert.ok(row?.kind==='turn');
    assert.ok(row.workspaceTargets?.includes(document.tabId),'the real result metadata must keep the workspace preview available');
    const reopened=projectTranscript(JSON.parse(JSON.stringify(events)) as readonly TranscriptEvent[]).rows.find(row=>row.kind==='turn');
    assert.ok(reopened?.kind==='turn'&&reopened.workspaceTargets?.includes(document.tabId),'a reopened transcript retains the same original screenshot display target');
  }
  if(['revoked-during-storage','revoked-during-release','late-stop'].includes(phase)){
    if(phase==='late-stop')assert.equal(events.findLast(e=>e.type==='turn/end')?.data.reason.kind,'aborted');
    else assert.equal(events.findLast(e=>e.type==='turn/end')?.data.reason.kind,'completed');
    valid=true;const next=await send('再看看工作页');assert.notEqual(first,next);events=await finish(2);
    assert.equal(events.findLast(e=>e.type==='turn/end')?.data.reason.kind,'completed');
    const result=events.find(e=>e.type==='tool/result'&&e.data.message.toolCallId==='owned-image-2');assert.ok(result?.type==='tool/result');
    assert.notEqual(result.data.message.isError,true);assert.equal(result.data.message.content.filter(b=>b.type==='image').length,1);
    assert.equal(model.calls.at(-1)!.messages.flatMap(m=>m.content).filter(b=>b.type==='image').length,1);
    assert.equal(releases,2);assert.equal(captures,2);
  }
});

test('owned screenshot rejects extra fields with actionable feedback before capture and accepts a corrected call',{timeout:30000},async t=>{
  let captures=0,releases=0;
  const provider={
    async prepare(){return {status:'not-shared' as const,sources:[]};},
    workspaceScreenshotAvailable(){return true;},
    async workspaceScreenshot(request:WorkspaceScreenshotRequest){
      assert.equal(request.targetId,document.tabId);assert.equal(request.targetStamp,'owned-stamp');captures++;
      return {manifest:{captureId:'corrected-capture',sessionId:request.sessionId,requestId:request.requestId,
        targetId:request.targetId,targetStamp:request.targetStamp,document,source:'workspace-viewport' as const,mimeType:'image/png' as const,
        width:1,height:1,byteLength:png.length,sha256:createHash('sha256').update(png).digest('hex'),capturedAt:new Date().toISOString(),
        viewport:{widthDip:1,heightDip:1,deviceScaleFactor:1}},data:png,
        async validate(){request.signal.throwIfAborted();},async release(){releases++;}};
    },
  };
  class Model extends FixtureModel{
    override async listModels(provider:string){return [{provider,id:'fixture',name:'CONTROLLED PRIMARY',inputModalities:['text','image'] as const}];}
    override async resolveModel(provider:string,id:string){return {...(await this.listModels(provider))[0]!,id};}
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      this.calls.push(options);const ordinal=this.calls.length;
      if(ordinal===2){
        const failure=options.messages.find(message=>message.role==='tool'&&message.toolCallId==='invalid-screenshot-arguments');
        assert.ok(failure?.role==='tool'&&failure.isError);
        const feedback=failure.content.filter(part=>part.type==='text').map(part=>part.text).join('\n');
        assert.match(feedback,/仅接受 target_id、target_stamp 和可选 question/);
        assert.match(feedback,/未申请截图/);
        assert.equal(captures,0,'rejected extra fields must not dispatch a capture');assert.equal(releases,0);
      }
      if(ordinal<=2){
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(ordinal===1?'invalid-screenshot-arguments':'corrected-screenshot-arguments'),name:'browser_workspace_screenshot',
          arguments:JSON.stringify({target_id:document.tabId,target_stamp:'owned-stamp',question:'画面里有什么？',...ordinal===1?{operation:'screenshot'}:{}})}};
        yield {type:'finish',reason:{kind:'tool-calls'}};return;
      }
      if(ordinal===3)assert.equal(options.messages.flatMap(message=>message.content).filter(part=>part.type==='image').length,1,'only the corrected call supplies actual pixels');
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'block-end',index:0,block:{type:'text',text:ordinal===3?'已取得画面':'81'}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  const base=fileURLToPath(new URL('../.artifacts/workspace-screenshot-host/',import.meta.url));await mkdir(base,{recursive:true});
  const dataRoot=await mkdtemp(join(base,'argument-recovery-')),model=new Model();
  const host=await startAssistantHost({dataRoot,skills:false,contextualTitles:false,browserContext:provider,
    model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());let retained:ReturnType<typeof client.sessions.retain>|undefined;
  t.after(async()=>{retained?.release();await client.dispose();await carrier.dispose();await host.fiber.dispose();
    assert.equal(dirname(resolve(dataRoot)),resolve(base));await rm(dataRoot,{recursive:true,force:true});});
  await waitFor(client.connection.generation,value=>value!==undefined);
  const sid=await client.sessions.create();retained=client.sessions.retain(sid,{source:'assistantView'});const binding=await retained.ready;
  for(const [index,text]of ['看看工作页画面','先不看了，9乘9是多少'].entries()){
    const input=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
    assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,input.requestId)).ok,true);
    await waitFor(binding.eventSource,state=>state.entries.filter(row=>row.event.type==='turn/end').length===index+1);
    await waitFor(binding.session,state=>!state.running);
  }
  const events=binding.eventSource.getSnapshot().entries.map(row=>row.event);
  const corrected=events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='corrected-screenshot-arguments');
  assert.ok(corrected?.type==='tool/result');assert.notEqual(corrected.data.message.isError,true);
  assert.equal(captures,1);assert.equal(releases,1);assert.equal(model.calls.length,4);
  assert.ok(events.filter(event=>event.type==='turn/end').every(event=>event.data.reason.kind==='completed'));
});
