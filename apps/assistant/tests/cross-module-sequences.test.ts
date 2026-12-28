import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes,createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {IDBFactory} from 'fake-indexeddb';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {SearchProviderError} from '../src/search/types.ts';
import {sessionFiles} from '../src/files/references.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

const marker='SOURCE-RECEIPT-MARKER-687',sourceURL='https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/429';
class ReportModel extends FixtureModel {
  readonly steps=new Map<string,number>();
  override async listModels(provider:string){return [{provider,id:'fixture',name:provider==='fixture-only'?'MAIN':'ALTERNATE',inputModalities:['text'] as const}];}
  override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    const human=options.messages.findLast(message=>message.source?.kind==='user');
    const question=human?.content.filter(part=>part.type==='text').map(part=>part.text).join('')??'';
    let name:string|undefined,args:unknown,text='PLAIN B ANSWER';
    if(question.startsWith('A-SOURCE-REPORT')){
      const key=String(options.sessionId)+':'+human!.id,step=this.steps.get(key)??0;this.steps.set(key,step+1);
      if(step===0){name='web_search';args={query:'controlled HTTP 429 source'};}
      else if(step===1){
        const tool=options.messages.findLast(message=>message.role==='tool');
        if(tool?.role==='tool'&&tool.isError)text='SOURCE SEARCH FAILED; NO VERIFIED REPORT CREATED';
        else {name='create_file';args={name:'source-report.txt',format:'txt',content:JSON.stringify(tool?.content)};}
      }else text='SOURCE REPORT READY';
    }
    if(name){yield {type:'block-start',index:0,blockType:'tool-call'};yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('cross-'+this.calls.length),name,arguments:JSON.stringify(args)}};yield {type:'finish',reason:{kind:'tool-calls'}};return;}
    yield {type:'block-start',index:0,blockType:'text'};yield {type:'block-end',index:0,block:{type:'text',text}};yield {type:'finish',reason:{kind:'stop'}};
  }
}

for(const outcome of ['success','error'] as const)test('search '+outcome+' keeps an accepted route and source-file ownership while default changes and another conversation runs',{timeout:35000},async t=>{
  const base=fileURLToPath(new URL('../.artifacts/cross-module/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'profile-'));
  const model=new ReportModel(),release=Promise.withResolvers<void>();let entered=false,searchCalls=0,fail=outcome==='error';
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'fixture-only',model:'fixture'},
    search:{id:'exa-mcp',async search(request,signal){
      searchCalls++;entered=true;const stopped=Promise.withResolvers<never>(),abort=()=>stopped.reject(signal?.reason);signal?.addEventListener('abort',abort,{once:true});
      try{signal?.throwIfAborted();await Promise.race([release.promise,stopped.promise]);}finally{signal?.removeEventListener('abort',abort);}
      if(fail)throw new SearchProviderError('network');
      return {provider:'exa-mcp',query:request.query,retrievedAt:new Date().toISOString(),sources:[{url:sourceURL,title:'MDN HTTP 429',snippet:marker}],truncated:false};
    }},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only','fixture-alternative'],model));}});
  const token=randomBytes(32).toString('hex'),app=await listenAssistantApp(host,token),objects=new Map<string,Blob>(),saved:{name:string;blob:Blob}[]=[];
  const page=await openAppTestPage({origin:app.origin,token,initializeWindow(window){
    Object.assign(window,{indexedDB:new IDBFactory(),Blob,File});Object.assign(window.URL,{createObjectURL(blob:Blob){const key='blob:cross-'+objects.size;objects.set(key,blob);return key;},revokeObjectURL(key:string){objects.delete(key);}});
    window.HTMLAnchorElement.prototype.click=function(){const blob=objects.get(this.href);assert.ok(blob);saved.push({name:this.download,blob});};
  }});
  t.after(async()=>{release.resolve();await page.close();await app.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  const send=async(text:string)=>{page.edit(text);await page.wait(()=>!page.button('send').disabled,'cross-module send available',true);page.button('send').click();await page.wait(()=>page.input.value==='','official question accepted',true);};
  await page.wait(()=>!!page.sessionId&&!page.input.disabled,'cross-module ready');const a=page.sessionId as SessionId;
  await send('A-SOURCE-REPORT');await page.wait(()=>entered,'A real search entered');
  await host.agentDefaultModel.saveSelection({provider:'fixture-alternative',model:'fixture'});
  page.button('new').click();await page.wait(()=>page.sessionId!==a&&page.element('model-toggle').textContent?.includes('ALTERNATE')===true,'B selects the new default');const b=page.sessionId as SessionId;
  await send('B-NORMAL-ONLY');await page.wait(()=>page.rows('user').includes('B-NORMAL-ONLY')&&page.rows('assistant').includes('PLAIN B ANSWER')&&page.element('jump-latest').dataset.running==='false','B own terminal');
  release.resolve();let settled=false;void host.agents.get(a)!.whenIdle().then(()=>{settled=true;});await page.wait(()=>settled,'background A terminal');
  const material=await host.sessionQuery.readSession(a),end=material.events.findLast(e=>e.type==='turn/end');assert.ok(end?.type==='turn/end');assert.equal(end.data.reason.kind,'completed');
  const aCalls=model.calls.filter(call=>String(call.sessionId)===a),bCalls=model.calls.filter(call=>String(call.sessionId)===b);assert.ok(aCalls.length>=2);assert.ok(aCalls.every(call=>call.provider==='fixture-only'),'changing a default cannot retarget an accepted request');assert.equal(bCalls.length,1);assert.ok(bCalls.every(call=>call.provider==='fixture-alternative'));
  for(const call of aCalls)assert.doesNotMatch(JSON.stringify(call.messages),/B-NORMAL-ONLY/);for(const call of bCalls)assert.doesNotMatch(JSON.stringify(call.messages),/SOURCE-RECEIPT-MARKER|A-SOURCE-REPORT/);
  const files=sessionFiles(material.events);assert.equal(files.length,outcome==='success'?1:0);assert.equal(sessionFiles((await host.sessionQuery.readSession(b)).events).length,0);assert.equal(page.element('messages').querySelectorAll('.generated-files .file-card').length,0);assert.equal(saved.length,0);
  const searchCall=material.events.find(e=>e.type==='tool/call'&&e.data.name==='web_search');assert.ok(searchCall?.type==='tool/call');
  const searchResult=material.events.find(e=>e.type==='tool/result'&&e.data.turn===searchCall.data.turn&&e.data.step===searchCall.data.step&&e.data.message.toolCallId===searchCall.data.callId);assert.ok(searchResult?.type==='tool/result');assert.equal(searchResult.data.message.isError,outcome==='error');
  if(outcome==='error'){
    assert.equal(searchResult.data.error?.code,'AEGIS_SEARCH_NETWORK');
    fail=false;page.showHistory();await page.wait(()=>page.historyItems.some(row=>row.dataset.sessionId===a),'A history available');page.openHistory(a);await page.wait(()=>page.sessionId===a&&!page.input.disabled,'A selected after failure');
    await send('A-SOURCE-REPORT-RECOVER');await page.wait(()=>page.rows('assistant').includes('SOURCE REPORT READY')&&page.element('jump-latest').dataset.running==='false','explicit recovery creates a report',true);
  }else{page.showHistory();await page.wait(()=>page.historyItems.some(row=>row.dataset.sessionId===a),'A history available');page.openHistory(a);}
  await page.wait(()=>page.sessionId===a&&page.element('messages').querySelectorAll('.generated-files .file-card').length===1,'only A owns the generated file',true);
  const allACalls=model.calls.filter(call=>String(call.sessionId)===a);assert.equal(allACalls.length,outcome==='success'?3:5);assert.ok(allACalls.every(call=>call.provider==='fixture-only'),'explicit recovery also stays on A route');
  const latest=sessionFiles((await host.sessionQuery.readSession(a)).events);assert.equal(latest.length,1);const file=latest[0]!,path=host.attachments.fileHostPath(file);assert.ok(path);const bytes=await readFile(path);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.attachmentId.slice(7));assert.match(bytes.toString(),new RegExp(marker));assert.ok(bytes.toString().includes(sourceURL));assert.doesNotMatch(bytes.toString(),/B-NORMAL-ONLY/);
  const card=page.element('messages').querySelector<HTMLElement>('.generated-files .file-card')!;card.querySelector('button')!.click();await page.wait(()=>card.textContent!.includes('已发起下载'),'report bytes prepared',true);assert.equal(saved.length,1);assert.equal(saved[0]!.name,'source-report.txt');assert.equal(await saved[0]!.blob.text(),bytes.toString());assert.equal(searchCalls,outcome==='success'?1:2);assert.deepEqual(page.errors,[]);
});
