import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createUserMessage} from '@deepseek-ai/dsh-llm';

import {startAssistantHost} from '../src/host/host.ts';
import {createModelSettings} from '../src/host/model-settings.ts';

test('DSH SSE completion releases the connection without delaying cancellation or parsing post-DONE data', {timeout: 30000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/model-stream-transport/', import.meta.url)); await mkdir(base, {recursive: true});
  const dataRoot = await mkdtemp(join(base, 'profile-'));
  const host = await startAssistantHost({dataRoot, skills: false, contextualTitles: false});
  t.after(async () => {await host.fiber.dispose(); await rm(dataRoot, {recursive: true, force: true});});
  const settings = createModelSettings(host), initial = await settings.handle({op: 'state'}); assert.ok(initial.ok && initial.state);
  const saved = await settings.handle({op: 'save', revision: initial.state.revision, draft: {name: '官方目录测试', api: 'openai-completions', baseURL: 'https://api.deepseek.com',
    auth: 'key', apiKey: 'TEST_ONLY_REASONING_KEY', models: [{id: 'deepseek-flash', contextWindow: 1048576, maxTokens: 4096, images: true}]}});
  assert.ok(saved.ok && saved.state);
  const provider = saved.state.providers[0]!.id; assert.match(provider, /^aegis-user-/);
  const encoder=new TextEncoder();
  let mode='close',cancels=0,requests=0;
  t.mock.method(globalThis,'fetch',async (url:unknown)=>{
    assert.equal(String(url),'https://api.deepseek.com/chat/completions');
    requests++;
    let timer:ReturnType<typeof setTimeout>;
    const body=new ReadableStream<Uint8Array>({
      start(controller){
        const event={id:'test',object:'chat.completion.chunk',model:'deepseek-flash',
          choices:[{index:0,delta:{role:'assistant',content:'OK'},finish_reason:mode==='abort'?null:'stop'}]};
        controller.enqueue(encoder.encode('data: '+JSON.stringify(event)+'\n\n'+(mode==='abort'?'':'data: [DONE]\n\n')));
        if(mode==='close')timer=setTimeout(()=>controller.close(),8);
        if(mode==='extra')timer=setTimeout(()=>controller.enqueue(encoder.encode('data: invalid\n\n')),5);
      },
      cancel(){clearTimeout(timer);cancels++;}
    });
    return new Response(body,{headers:{'content-type':'text/event-stream'}});
  });
  for(const scenario of ['close','stuck','extra','abort','close']){
    mode=scenario;cancels=0;
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(2500)]);
    const call=await host.llm.prepareCall({provider,model:'deepseek-flash',maxTokens:64},signal);
    let finish='',answer='';
    for await(const chunk of call.stream({...call.config,signal,messages:[createUserMessage({source:{kind:'user'},content:[{type:'text',text:'OK'}]})]})){
      if(mode==='abort'&&!signal.aborted)controller.abort();
      if(chunk.type==='block-end'&&chunk.block.type==='text')answer+=chunk.block.text;
      if(chunk.type==='finish')finish=chunk.reason.kind;
    }
    assert.equal(finish,mode==='abort'?'aborted':'stop',mode);
    if(mode!=='abort')assert.equal(answer,'OK');
    assert.equal(cancels,mode==='close'?0:1,mode);
  }
  assert.equal(requests,5);
});
