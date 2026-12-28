import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,resolve,sep} from 'node:path';
import {crc32,deflateSync} from 'node:zlib';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {startAssistantHost} from '../src/host/host.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';
import {capturedBrowserContext} from '../src/host/browser-context-retention.ts';
import {snapshotContext} from '../src/host/browser-context.ts';

const png=(()=>{
  const chunk=(type:string,data:Buffer)=>{const payload=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);
    head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(payload));return Buffer.concat([head,payload,tail]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(5))),chunk('IEND',Buffer.alloc(0))]);
})();
const document={profileId:'P',windowId:'W',tabId:'T',documentId:'D',url:'https://example.test/canvas',title:'Canvas'};

for(const absent of ['scope-changed','not-shared'] as const)test(
  'screenshot receipt rejects an absent source and a fresh request can capture: '+absent,{timeout:20_000},async t=>{
    let withSource=false,captures=0,releases=0;
    const requests:string[]=[];
    class Model extends FixtureModel{
      override async listModels(provider:string){return [{provider,id:'fixture',name:'CONTROLLED VISION',inputModalities:['text','image'] as const}];}
      override async resolveModel(provider:string,id:string){return {...(await this.listModels(provider))[0]!,id};}
      override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
        this.calls.push(options);
        if(this.calls.length===1||this.calls.length===3){
          assert.ok(options.tools?.some(tool=>tool.name==='browser_screenshot'),'the official pre-preparation catalog exposes Native eligibility, not a per-source grant');
          yield {type:'block-start',index:0,blockType:'tool-call'};
          yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(this.calls.length===1?'unadmitted-source-image':'fresh-source-image'),name:'browser_screenshot',arguments:'{"source_id":"T"}'}};
          yield {type:'finish',reason:{kind:'tool-calls'}};return;
        }
        yield {type:'block-start',index:0,blockType:'text'};
        yield {type:'block-end',index:0,block:{type:'text',text:'受控边界检查完成'}};
        yield {type:'finish',reason:{kind:'stop'}};
      }
    }
    const source={id:'T',documentId:'D',url:document.url,title:document.title,text:'Controlled current source',capturedAt:new Date().toISOString(),truncated:false};
    const provider={
      async prepare(request:BrowserContextPreparation){
        requests.push(request.requestId);
        if(withSource)return {status:'ready' as const,sources:[source]};
        return absent==='scope-changed'?{status:'unavailable' as const,preparationError:'scope-changed' as const,sources:[]}
          :{status:'not-shared' as const,sources:[]};
      },
      screenshotAvailable(){return true;}, // Native directory eligibility alone is intentionally insufficient.
      async screenshot(request:BrowserContextPreparation&{sourceId:string;documentId:string}){
        assert.equal(withSource,true);assert.equal(request.sourceId,'T');assert.equal(request.documentId,'D');
        assert.equal(requests.length,2);assert.notEqual(requests[0],requests[1]);assert.equal(request.requestId,requests[1],'capture must belong only to the fresh accepted request');captures++;
        return {manifest:{captureId:'C',sessionId:request.sessionId,requestId:request.requestId,revision:1,document,
          source:'browser-viewport' as const,mimeType:'image/png' as const,width:1,height:1,byteLength:png.length,
          sha256:createHash('sha256').update(png).digest('hex'),capturedAt:new Date().toISOString(),viewport:{widthDip:1,heightDip:1,deviceScaleFactor:1}},
          data:png,async validate(){request.signal.throwIfAborted();},async release(){releases++;}};
      },
    };
    const base=fileURLToPath(new URL('../.artifacts/native-screenshot-host/',import.meta.url));await mkdir(base,{recursive:true});
    const home=await mkdtemp(join(base,'identity-')),model=new Model();
    const host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,browserContext:provider,
      model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
    const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
    let release:(()=>void)|undefined;
    t.after(async()=>{release?.();await client.dispose();await carrier.dispose();await host.fiber.dispose();assert.ok(resolve(home).startsWith(resolve(base)+sep));await rm(home,{recursive:true,force:true});});
    await waitFor(client.connection.generation,value=>value!==undefined);
    const id=await client.sessions.create(),ref=client.sessions.retain(id,{source:'assistantView'});release=()=>ref.release();
    const binding=await ref.ready;
    const prompt=async(text:string,ends:number)=>{
      const submission=binding.session.beginSubmission({mode:'queue',text,attachments:[]});
      assert.equal((await binding.session.prompt([{type:'text',text}],'queue',undefined,submission.requestId)).ok,true);
      await waitFor(binding.eventSource,state=>state.entries.filter(row=>row.event.type==='turn/end').length===ends);
      await waitFor(binding.session,state=>!state.running);
      return binding.eventSource.getSnapshot().entries.map(row=>row.event);
    };
    const first=await prompt('看看这个网页',1);
    assert.equal(first.findLast(event=>event.type==='turn/end')?.data.reason.kind,'completed');
    const receipt=first.flatMap(event=>event.type==='user/message'?[capturedBrowserContext(event.data.source,snapshotContext)]:[]).filter(value=>value!==undefined).at(-1);
    assert.equal(receipt?.capabilities.screenshot,false,'the durable fact must not claim a current screenshot target without a captured source');
    const denied=first.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='unadmitted-source-image');
    assert.ok(denied?.type==='tool/result');assert.equal(denied.data.message.isError,true,'a guessed source is not authorized by its early catalog entry');
    assert.equal(denied.data.message.content.some(block=>block.type==='image'),false);
    assert.equal(captures,0);
    withSource=true;const second=await prompt('再看看现在的页面',2);
    assert.equal(second.findLast(event=>event.type==='turn/end')?.data.reason.kind,'completed');
    assert.equal(captures,1);assert.equal(releases,1);
    const result=second.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='fresh-source-image');
    assert.ok(result?.type==='tool/result');assert.notEqual(result.data.message.isError,true);
    assert.equal(result.data.message.content.filter(block=>block.type==='image').length,1);
    assert.equal(model.calls.length,4);
  });

// Fixed model + trusted synthetic pixels test the official Host/attachment
// contract. Neither is a real browser or a real vision-model acceptance run.
for(const phase of ['image','empty-text-image','interrupted-image','interrupted-revoked-during-release','retired-input','text-only','revoked-during-storage','revoked-during-release','legacy',
  'local-observation','local-disabled-during-release','local-revoked-during-observation','local-disabled-during-observation',
  'local-model-failure','image-ignores-local'] as const)test(
  'Native screenshot official tool pipeline: '+phase,{timeout:20_000},async t=>{
    let valid=true,captures=0,releases=0,validations=0,retired=false,auxValid=true,auxCalls=0;
    const localPhase=phase.startsWith('local-'),admitsLocal=phase==='local-observation';
    const admitsImage=phase==='image'||phase==='empty-text-image'||phase==='interrupted-image'||phase==='retired-input'||phase==='image-ignores-local';
    class Model extends FixtureModel{
      override async listModels(provider:string){return [{provider,id:'fixture',name:'CONTROLLED SCREENSHOT',inputModalities:phase==='text-only'||localPhase?['text'] as const:['text','image'] as const}];}
      override async resolveModel(provider:string,id:string){return {...(await this.listModels(provider))[0]!,id};}
      override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
        this.calls.push(options);
        if(this.calls.length===1&&phase==='retired-input'){
          yield {type:'block-start',index:0,blockType:'tool-call'};
          yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('retire-check'),name:'fixture_retire_native',arguments:'{}'}};
          yield {type:'finish',reason:{kind:'tool-calls'}};return;
        }
        if(this.calls.length===(phase==='retired-input'?2:1)&&phase!=='legacy'){
          assert.ok(options.tools?.some(tool=>tool.name==='browser_screenshot'),'current Native screenshot capability must reach the first model catalog');
          yield {type:'block-start',index:0,blockType:'tool-call'};
          yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('screenshot-check'),name:'browser_screenshot',arguments:'{"source_id":"T"}'}};
          yield {type:'finish',reason:{kind:'tool-calls'}};return;
        }
        if(phase==='retired-input'&&this.calls.length===3){
          assert.ok(options.tools?.some(tool=>tool.name==='read_image'),'retirement keeps explicitly reviewed historical image reading');
          assert.ok(!options.tools?.some(tool=>tool.name==='fixture_retire_native'),'retirement must not allow an arbitrary non-CU tool');
          yield {type:'block-start',index:0,blockType:'tool-call'};
          yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('read-retired-image'),name:'read_image',arguments:'{"operation":"list"}'}};
          yield {type:'finish',reason:{kind:'tool-calls'}};return;
        }
        yield {type:'block-start',index:0,blockType:'text'};
        yield {type:'block-end',index:0,block:{type:'text',text:'管线检查完成'}};
        yield {type:'finish',reason:{kind:'stop'}};
      }
    }
    const provider={
      async prepare(){return phase.startsWith('interrupted-')
        ? {status:'unavailable' as const,sources:[],preparationError:'read-interrupted' as const,observationSources:[{id:'T',documentId:'D',url:document.url,title:document.title}]}
        : {status:'ready' as const,sources:[{id:'T',documentId:'D',url:document.url,title:document.title,text:phase==='empty-text-image'?'':'Canvas text',capturedAt:new Date().toISOString(),truncated:false}]};},
      readAvailable(){return true;},
      actionExecutionEnded(){return retired;},
      screenshotAvailable(request:BrowserContextPreparation){return phase!=='legacy'&&valid&&!request.signal.aborted;},
      async screenshot(request:BrowserContextPreparation&{sourceId:string;documentId:string}){
        request.signal.throwIfAborted();assert.equal(request.sourceId,'T');assert.equal(request.documentId,'D');captures++;
        const manifest={captureId:'C',sessionId:request.sessionId,requestId:request.requestId,revision:1,document,
          source:'browser-viewport' as const,mimeType:'image/png' as const,width:1,height:1,byteLength:png.length,
          sha256:createHash('sha256').update(png).digest('hex'),capturedAt:new Date().toISOString(),viewport:{widthDip:1,heightDip:1,deviceScaleFactor:1}};
        return {manifest,data:png,async validate(){validations++;request.signal.throwIfAborted();if(!valid)throw Error('read scope revoked');},async release(){releases++;if(phase==='revoked-during-release'||phase==='interrupted-revoked-during-release')valid=false;if(phase==='local-disabled-during-release')auxValid=false;}};
      },
    };
    const base=fileURLToPath(new URL('../.artifacts/native-screenshot-host/',import.meta.url));await mkdir(base,{recursive:true});
    const home=await mkdtemp(join(base,'profile-')),model=new Model();
    const host=await startAssistantHost({dataRoot:home,skills:false,contextualTitles:false,browserContext:provider,
      model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));
        if(phase==='retired-input')ctx.on('agent/created',({agent})=>{agent.ctx.tools.register(defineTool({name:'fixture_retire_native',description:'Controlled retirement fact only.',parameters:{},
          output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=>{retired=true;return 'Controlled Native input retired; read scope remains valid.';}}));return undefined;});}});
    const save=host.attachments.saveImage.bind(host.attachments);
    // Controlled auxiliary observation tests only the official tool/journal
    // admission. Real local model accuracy and Native pixels are separate runs.
    if(localPhase||phase==='image-ignores-local'){
      host.localVision.available=()=>true;
      host.localVision.ready=async signal=>{signal.throwIfAborted();return true;};
      host.localVision.observe=async({image,goal,signal})=>{
        auxCalls++;signal.throwIfAborted();assert.ok(goal.trim());assert.ok((await host.attachments.readImage(image)).data.length);
        if(phase==='image-ignores-local')throw Error('Primary vision must not call the auxiliary model');
        if(phase==='local-model-failure')throw Error('Controlled local model failure');
        if(phase==='local-revoked-during-observation')valid=false;
        if(phase==='local-disabled-during-observation')auxValid=false;
        return {kind:'local-visual-observation',text:'CONTROLLED VISUAL DESCRIPTION',packageId:'controlled-test-only',elapsedMs:1,
          validate(){if(!auxValid)throw Error('Auxiliary generation disabled');}};
      };
    }
    if(phase==='revoked-during-storage')host.attachments.saveImage=async input=>{const ref=await save(input);valid=false;return ref;};
    const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
    let release:(()=>void)|undefined;
    t.after(async()=>{release?.();await client.dispose();await carrier.dispose();await host.fiber.dispose();await rm(home,{recursive:true,force:true});});
    await waitFor(client.connection.generation,value=>value!==undefined);
    const id=await client.sessions.create(),ref=client.sessions.retain(id,{source:'assistantView'});release=()=>ref.release();
    const binding=await ref.ready,submission=binding.session.beginSubmission({mode:'queue',text:'看看这个网页',attachments:[]});
    assert.equal((await binding.session.prompt([{type:'text',text:'看看这个网页'}],'queue',undefined,submission.requestId)).ok,true);
    await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'));
    await waitFor(binding.session,state=>!state.running);
    const events=binding.eventSource.getSnapshot().entries.map(row=>row.event);
    assert.equal(events.findLast(event=>event.type==='turn/end')?.data.reason.kind,'completed','recoverable screenshot errors must reach a subsequent model decision');
    if(phase==='legacy'){
      assert.equal(model.calls.length,1);assert.ok(!model.calls[0]!.tools?.some(tool=>tool.name==='browser_screenshot'));assert.equal(captures,0);return;
    }
    assert.equal(model.calls.length,phase==='retired-input'?4:2,'the official loop must resume after retirement and explicit image reading');
    if(phase==='retired-input'){
      const read=events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='read-retired-image');
      assert.ok(read?.type==='tool/result');assert.notEqual(read.data.message.isError,true);
      const body=read.data.message.content.find(block=>block.type==='text');assert.ok(body?.type==='text');
      assert.equal(JSON.parse(body.text).images.length,1);assert.equal(retired,true,'a historical read does not restore Native input execution');
    }
    const result=events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='screenshot-check');
    assert.ok(result?.type==='tool/result');
    const images=result.data.message.content.filter(block=>block.type==='image');
    assert.equal(images.length,admitsImage?1:0,JSON.stringify(result.data.message.content));
    const received=model.calls.at(-1)!.messages.flatMap(message=>message.content).filter(block=>block.type==='image');
    assert.equal(received.length,admitsImage?1:0,'the next official generation receives exactly admitted tool images');
    assert.equal(result.data.message.isError??false,!admitsImage&&!admitsLocal);
    assert.equal(captures,phase==='text-only'?0:1,'image admission must precede Native pixel IO');
    assert.equal(releases,captures,'all acquired Native screenshot leases are released');
    assert.equal(auxCalls,localPhase?1:0,'an image-capable primary route never silently switches to local inference');
    if(admitsLocal){
      const body=JSON.parse(result.data.message.content.filter(block=>block.type==='text').map(block=>block.text).join(''));
      assert.equal(body.kind,'local-observation');assert.equal(body.visualObservation.text,'CONTROLLED VISUAL DESCRIPTION');
      const proof=JSON.parse(JSON.stringify(result.data.meta));
      assert.equal(proof.kind,'aegis-source-screenshot-result');assert.equal(proof.version,1);
      assert.equal(proof.receipt.visualObservation.captureSha256,createHash('sha256').update(png).digest('hex'));
      assert.equal(proof.receipt.documentId,'D');assert.ok(proof.receipt.visualObservation.screenshotAttachmentId);
      assert.equal(body.documentId,'D');assert.deepEqual(body.visualObservation,{text:'CONTROLLED VISUAL DESCRIPTION'});
      const inputText=model.calls.at(-1)!.messages.flatMap(message=>message.content).filter(block=>block.type==='text').map(block=>block.text).join('\n');
      assert.doesNotMatch(inputText,/screenshotAttachmentId|captureSha256|sha256:[a-f0-9]{64}/,'internal screenshot proof stays out of model-facing text');
      assert.match(body.interpretation,/可能有误/);
      assert.ok(model.calls.at(-1)!.messages.some(message=>message.role==='tool'&&message.content.some(block=>block.type==='text'&&block.text.includes('CONTROLLED VISUAL DESCRIPTION'))),
        'the admitted description reaches the next official generation through its durable tool result');
    }else if(localPhase){
      assert.ok(result.data.message.content.every(block=>block.type!=='text'||!block.text.includes('CONTROLLED VISUAL DESCRIPTION')),
        'revoked/disabled/failed auxiliary observations never become a successful or leaked tool result');
    }
    if(admitsImage){
      assert.ok(validations>=2,'validate before and after asynchronous durable storage');
      const read=await binding.session.readAttachment(images[0]!.attachment);assert.ok(read.ok);
      assert.deepEqual([...read.value.data.slice(0,8)],[137,80,78,71,13,10,26,10]);
      assert.equal(JSON.stringify(result.data.message.content).includes(png.toString('base64')),false,'formal output uses an attachment reference, never inline base64');
    }
  });
