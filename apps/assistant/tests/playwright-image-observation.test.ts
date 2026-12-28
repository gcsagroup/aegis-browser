import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {boundedBrowserContent} from '../src/host/playwright-workspace.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel,inProcessCarrier,publishedClientModules,waitFor} from './support/runtime.ts';

const prefix='mcp__playwright-mcp__browser_';

/** A fixed model checks plumbing only; the page and screenshot are real Chromium. */
class ScreenshotFixture extends FixtureModel {
  constructor(readonly url:string,readonly vision:boolean,readonly beforeCapture?:()=>void){super();}
  override async listModels(provider:string){
    return [{provider,id:'fixture',name:'TEST ONLY screenshot pipeline',
      inputModalities:this.vision?['text','image'] as const:['text'] as const}];
  }
  override async resolveModel(provider:string,model:string){
    return {...(await this.listModels(provider))[0]!,id:model};
  }
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    const step=this.calls.length;
    if(step<=2){
      const name=prefix+(step===1?'navigate':'take_screenshot');
      if(step===1){
        assert.ok(options.tools?.some(tool=>tool.name===prefix+'take_screenshot'),
          'the official screenshot tool must reach the authorized model catalog');
        for(const tool of options.tools??[])if(tool.name.startsWith(prefix)){
          const properties=tool.parameters.properties;
          assert.ok(!properties||typeof properties!=='object'||!Object.hasOwn(properties,'filename'),
            'the catalog must not advertise rejected local output paths');
        }
      }
      if(step===2)this.beforeCapture?.();
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('screenshot-'+step),name,
        arguments:JSON.stringify(step===1?{url:this.url}:{})}};
      yield {type:'finish',reason:{kind:'tool-calls'}};
      return;
    }
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text:'Controlled pipeline check complete.'}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
}

for(const [vision,phase] of [[true,'none'],[false,'none'],[true,'before-capture'],[true,'storing']] as const)test(
  phase==='storing'?'revocation while official image storage is pending cannot publish success'
    :phase==='before-capture'?'revoking this workspace before capture never admits an image'
    :vision?'official screenshot reaches durable history, model input and Client attachment reads'
    :'a text-only route gets the official diagnostic, without a fabricated image',
  {skip:!process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE,timeout:40_000},async t=>{
    const server=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html'}).end(
      '<title>Canvas observation fixture</title><canvas width="240" height="120"></canvas>'
      +'<script>const c=document.querySelector("canvas").getContext("2d");'
      +'c.fillStyle="#2457e0";c.fillRect(20,20,80,80);c.fillStyle="#e03131";'
      +'c.beginPath();c.arc(160,60,35,0,Math.PI*2);c.fill();</script>'));
    await once(server.listen(0,'127.0.0.1'),'listening');
    t.after(async()=>{server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));});
    const url='http://127.0.0.1:'+(server.address() as {port:number}).port;
    const base=fileURLToPath(new URL('../.artifacts/playwright-image-tests/',import.meta.url));
    await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'profile-'));
    const revoked=phase!=='none';
    const authority=new AbortController(),model=new ScreenshotFixture(url,vision,phase==='before-capture'?()=>authority.abort():undefined);let approvals=0,authorizedRequest:string|undefined;
    const host=await startAssistantHost({dataRoot:root,model:{provider:'fixture-only',model:'fixture'},skills:false,
      playwrightExecutable:process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE,
      browserContext:{async prepare(){return {status:'not-shared',sources:[]};},
        workspaceActionSignal(_session,request){return request===authorizedRequest?authority.signal:undefined;},
        async requestActionApproval(){approvals++;return {outcome:'allowed-once'};}},
      prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});}});
    if(phase==='storing'){
      const save=host.attachments.saveImages.bind(host.attachments);
      host.attachments.saveImages=async images=>{authority.abort();return save(images);};
    }
    const carrier=inProcessCarrier(host),client=await createTestClient(carrier.transport,publishedClientModules());
    let release:(()=>void)|undefined;
    t.after(async()=>{release?.();await client.dispose();await carrier.dispose();await host.fiber.dispose();
      assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
    await waitFor(client.connection.generation,value=>value!==undefined);
    const id=await client.sessions.create(),ref=client.sessions.retain(id,{source:'assistantView'});release=()=>ref.release();
    const binding=await ref.ready;
    const submission=binding.session.beginSubmission({mode:'queue',text:'Observe this canvas',attachments:[]});
    authorizedRequest=submission.requestId;
    assert.equal((await binding.session.prompt([{type:'text',text:'Observe this canvas'}],
      'queue',undefined,submission.requestId)).ok,true);
    await waitFor(binding.eventSource,state=>state.entries.some(row=>row.event.type==='turn/end'),'screenshot turn end');
    await waitFor(binding.session,state=>!state.running,'screenshot idle');
    const events=binding.eventSource.getSnapshot().entries.map(row=>row.event);
    assert.ok(model.calls[0]?.tools?.some(tool=>tool.name===prefix+'take_screenshot'),
      'the official screenshot tool must reach the authorized model catalog; '+JSON.stringify({
        calls:model.calls.length,end:events.findLast(event=>event.type==='turn/end')?.data.reason}));
    const call=events.find(event=>event.type==='tool/call'&&event.data.name===prefix+'take_screenshot');
    assert.equal(call?.type,'tool/call');if(call?.type!=='tool/call')throw Error('Screenshot not called');
    const result=events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId===call.data.callId);
    assert.equal(result?.type,'tool/result');if(result?.type!=='tool/result')throw Error('No durable screenshot result');
    assert.equal(result.data.message.isError??false,revoked);
    const images=result.data.message.content.filter(block=>block.type==='image');
    assert.equal(images.length,vision&&!revoked?1:0,result.data.message.content
      .filter(block=>block.type==='text').map(block=>block.text).join('\n').slice(-1200));
    const afterScreenshot=model.calls.find(options=>options.messages.some(message=>message.role==='tool'&&message.toolCallId===call.data.callId));
    assert.ok(afterScreenshot,'the next model generation must actually receive this screenshot result');
    const modelImages=afterScreenshot.messages.flatMap(message=>message.content).filter(block=>block.type==='image');
    assert.equal(modelImages.length,vision&&!revoked?1:0);
    assert.equal(approvals,1,'navigation is approved once; a screenshot is a read');
    if(revoked)return;
    if(!vision){assert.match(JSON.stringify(result.data.message.content),/does not declare image input/);return;}
    const image=images[0]!;
    const read=await binding.session.readAttachment(image.attachment);assert.equal(read.ok,true);
    if(!read.ok)throw Error('Cannot retrieve the actual screenshot');
    assert.ok(read.value.data.length>100);
    assert.deepEqual([...read.value.data.slice(0,8)],[137,80,78,71,13,10,26,10]);
    const bounded=boundedBrowserContent([{type:'text',text:'large preceding text\n'.repeat(1500)},image],false);
    assert.ok(bounded?.includes(image),'text truncation must not drop a later admitted screenshot');
    const followup=binding.session.beginSubmission({mode:'queue',text:'普通聊天',attachments:[]});
    const callsBeforeFollowup=model.calls.length;
    assert.equal((await binding.session.prompt([{type:'text',text:'普通聊天'}],'queue',undefined,followup.requestId)).ok,true);
    await waitFor(binding.eventSource,state=>state.entries.filter(row=>row.event.type==='turn/end').length===2);
    await waitFor(binding.session,state=>!state.running);
    assert.equal(model.calls.length,callsBeforeFollowup+1,'the unbound followup must actually enter the model');
    assert.ok(!model.calls.at(-1)!.tools?.some(tool=>tool.name===prefix+'take_screenshot'),
      'a later request without its own Native binding does not inherit browser tool authority');
  });
