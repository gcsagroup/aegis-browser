import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types';
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm';
import {crc32,deflateSync} from 'node:zlib';
import {imageFacilities} from './support/image-facilities.ts';
import { startAssistantHost } from '../src/host/host.ts';
import {settleModelWrites} from '../src/host/model-selection.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';

async function setup(t: TestContext, alternativeImages = true, alternativeCapacity = true, levels?: string[]) {
  const base = fileURLToPath(new URL('../.artifacts/model-picker/', import.meta.url)); await mkdir(base, { recursive: true });
  const dataRoot = await mkdtemp(join(base, 'profile-')); const fixture = new FixtureModel();
  fixture.listModels = async provider => [{ provider, id: provider === 'fixture-only' ? 'fixture' : 'alternative', name: provider === 'fixture-only' ? '主模型' : '备选模型', inputModalities: provider === 'fixture-only' || alternativeImages ? ['text', 'image'] : ['text'],
    reasoning: { efforts: (provider === 'fixture-only' && levels ? levels : ['off', 'medium']).map(id => ({id: ReasoningEffortId(id), name: id})),
      defaultEffort: ReasoningEffortId(provider === 'fixture-only' && levels ? levels[0]! : 'off') } }];
  // These picker routes are controlled models with a declared test capacity.
  // The negative case deliberately leaves only the alternative route unknown.
  fixture.resolveModel = async (provider, model) => ({ ...(await fixture.listModels(provider)).find(value => value.id === model)!,
    ...(provider === 'fixture-only' || alternativeCapacity ? { context: { contextWindow: 32768 } } : {}) });
  const createHost = () => startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only', 'fixture-alternative'], fixture)); } });
  let host = await createHost();
  const token = randomBytes(32).toString('hex'); let app = await listenAssistantApp(host, token);
  const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
  t.after(async () => { try { for (const page of pages) await page.close(); } finally { await app.dispose(); await settleModelWrites(host); await host.fiber.dispose(); assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, { recursive: true, force: true }); } });
  const open = async (extra: Partial<Parameters<typeof openAppTestPage>[0]> = {}, modelName = '主模型') => {
    const page = await openAppTestPage({ origin: app.origin, token, ...extra }); pages.push(page);
    await page.wait(() => !!page.sessionId && !page.button('new').disabled && page.element('model-toggle').textContent?.includes(modelName) === true, 'model catalog and official session ready');
    return page;
  };
  const call = async (viewId: string, method: string, args: object) => fetch(app.origin + '/bridge/api/' + method, {
    method: 'POST', headers: { origin: app.origin, authorization: `Bearer ${token}`, 'x-aegis-view': viewId, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'model-rpc-' + randomBytes(6).toString('hex'), method, payload: { args } }),
  });
  return { fixture, get host() { return host; }, open, get app() { return app; }, token, call,
    async restart() { for (const page of pages) await page.close(); await app.dispose(); await settleModelWrites(host); await host.fiber.dispose(); host = await createHost(); app = await listenAssistantApp(host, token); },
  };
}
function choose(page: Awaited<ReturnType<typeof openAppTestPage>>, provider: string) {
  if (page.element('model-picker').hidden) page.button('model-toggle').click();
  if (!page.element('model-details').hidden) page.button('model-select').click();
  const option = [...page.element('model-picker').querySelectorAll<HTMLButtonElement>('[role=menuitemradio]')].find(row => row.dataset.modelKey?.startsWith(provider + '/'));
  assert.ok(option); option.click();
}
const effort = (page: Awaited<ReturnType<typeof openAppTestPage>>) => page.element('model-effort').textContent?.trim();
const assertBinarySummary = (page: Awaited<ReturnType<typeof openAppTestPage>>, name: string) => {
  assert.equal(page.element('model-effort').hidden, true);
  assert.equal(effort(page), '');
  assert.equal(page.element('model-toggle').textContent?.trim(), name);
};
const thinkingChoice = (page: Awaited<ReturnType<typeof openAppTestPage>>) => {
  const choice = page.element('model-details').querySelector<HTMLButtonElement>('button[data-effort="medium"]');
  assert.ok(choice, 'the binary model uses its actual thinking endpoint in the shared range control'); return choice;
};
const setThinking = (page: Awaited<ReturnType<typeof openAppTestPage>>, enabled: boolean) => {
  const choice = page.element('model-details').querySelector<HTMLButtonElement>(`button[data-effort="${enabled ? 'medium' : 'off'}"]`);
  assert.ok(choice); choice.click();
};

for (const metadata of ['unknown', 'single'] as const)
test(`${metadata} reasoning metadata never shows a fabricated strength slider or an empty details card`, {timeout: 30000}, async t => {
  const h = await setup(t), list = h.fixture.listModels.bind(h.fixture);
  h.fixture.listModels = async provider => (await list(provider)).map(model => ({...model,
    reasoning: metadata === 'unknown' ? undefined : {efforts: [{id: ReasoningEffortId('low'), name: 'Low'}], defaultEffort: ReasoningEffortId('low')},
  }));
  const page = await h.open();
  for (const provider of ['fixture-only', 'fixture-alternative']) {
    if (provider === 'fixture-alternative') choose(page, provider);
    if (page.element('model-picker').hidden) page.button('model-toggle').click();
    assert.equal(page.element('model-details').hidden, true);
    assert.equal(page.element('model-picker').dataset.view, 'models');
    assert.equal(page.element('model-details').querySelector('input[type=range]'), null);
    if (metadata === 'unknown') assert.equal(page.element('model-effort').hidden, true);
    assert.ok(page.element('model-picker').querySelectorAll('[role=menuitemradio]').length >= 2);
    page.button('model-toggle').click();
  }
  assert.equal(h.fixture.calls.length, 0, 'inspection and staging cannot request generation');
});
async function clickSend(page: Awaited<ReturnType<typeof openAppTestPage>>, allowError=false){await page.wait(()=>!page.button('send').disabled,'send control accepts this user action',allowError);page.button('send').click();}
function pastePicture(page: Awaited<ReturnType<typeof openAppTestPage>>) {
  const chunk=(kind:string,data:Buffer)=>{const payload=Buffer.concat([Buffer.from(kind),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(payload));return Buffer.concat([head,payload,tail]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(2);header.writeUInt32BE(2,4);header[8]=8;header[9]=6;
  const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(18))),chunk('IEND',Buffer.alloc(0))]);
  const paste=new page.dom.window.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(paste,'clipboardData',{value:{items:[{kind:'file',type:'image/png',getAsFile:()=>new File([bytes],'capability.png',{type:'image/png'})}]}});page.input.dispatchEvent(paste);
}

for(const action of ['edit','retry'] as const)
test(`${action} stopped while model confirmation is held cannot dispatch after its late acknowledgement`,{timeout:30000},async t=>{
  const h=await setup(t),release=Promise.withResolvers<void>();
  let mutations=0,cancelAccepted=false,selectionHeld=false;
  const page=await h.open({async beforeRequest(request){
    const path=new URL(request.url).pathname;
    if(path==='/bridge/api/session/selectModel'){
      const headers=new Headers(request.headers);headers.set('origin',h.app.origin);
      const actual=await fetch(request,{headers});selectionHeld=true;await release.promise;return actual;
    }
    if(path==='/bridge/question/edit'||path==='/bridge/answer/retry')++mutations;
  },async afterResponse(request,response){
    if(new URL(request.url).pathname==='/bridge/api/session/cancel'){
      const frame=await response.clone().json() as {result?:{ok?:boolean}};
      cancelAccepted=response.ok&&frame.result?.ok===true;
    }
  }});
  try{
    page.edit('original question');await clickSend(page);
    await page.wait(()=>h.fixture.calls.length===1&&page.button('stop').hidden,'original answer finished');
    const sid=page.sessionId;
    page.edit('keep composer draft');choose(page,'fixture-alternative');
    if(action==='edit'){
      await page.wait(()=>page.element('messages').querySelector<HTMLButtonElement>('.edit-question')?.disabled===false,'sent question is editable after local selection');
      page.element('messages').querySelector<HTMLButtonElement>('.edit-question')!.click();
      const editor=page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')!;
      editor.value='keep edited question';editor.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));
      page.element('messages').querySelector<HTMLButtonElement>('.update-question')!.click();
    }else {
      await page.wait(()=>{const retry=page.element('messages').querySelector<HTMLButtonElement>('.retry-answer');return !!retry&&!retry.hidden&&!retry.disabled;},'retry control is ready');
      page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();
    }
    await page.wait(()=>selectionHeld,'model confirmation reached the held actual response',true);
    assert.equal(page.button('stop').hidden,false);assert.equal(page.button('stop').disabled,false);
    page.button('stop').click();await page.wait(()=>cancelAccepted,'official cancel RPC acknowledged',true);
    assert.equal(cancelAccepted,true,'the official cancel RPC must be accepted before releasing model confirmation');release.resolve();
    await page.wait(()=>mutations>0||!page.button('model-toggle').disabled,'stopped preparation or illegal late dispatch observed',true);
    assert.equal(mutations,0,'Stop before acknowledgement must fence the subsequent edit/retry command');
    assert.equal(h.fixture.calls.length,1);assert.equal(page.sessionId,sid);assert.equal(page.input.value,'keep composer draft');
    if(action==='edit')assert.equal(page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')?.value,'keep edited question');
    if(action==='edit')page.element('messages').querySelector<HTMLButtonElement>('.update-question')!.click();
    else {await page.wait(()=>{const retry=page.element('messages').querySelector<HTMLButtonElement>('.retry-answer');return !!retry&&!retry.hidden&&!retry.disabled;},'retry control ready after Stop');page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();}
    await page.wait(()=>h.fixture.calls.length===2&&page.button('stop').hidden,'an explicit new attempt still completes');
    assert.equal(mutations,1,'only the explicit attempt after Stop can submit once');
    assert.equal(h.fixture.calls[1]!.provider,'fixture-alternative','the real late model selection remains authoritative');
  }finally{release.resolve();}
});

for (const action of ['edit', 'retry'] as const) for (const state of ['pending', 'archived'] as const)
test(`${action} waiting for a model selection cannot cross a later ${state} archive check`, {timeout: 30000}, async t => {
  const h = await setup(t), selection = Promise.withResolvers<void>(), releaseSelection = Promise.withResolvers<void>();
  const archive = Promise.withResolvers<void>(), releaseArchive = Promise.withResolvers<void>();
  let checkArchive = false, mutations = 0;
  const page = await h.open({async beforeRequest(request) {
    const path = new URL(request.url).pathname;
    if (path === '/bridge/api/session/selectModel') {
      const headers = new Headers(request.headers); headers.set('origin', h.app.origin);
      const response = await fetch(request, {headers});
      selection.resolve(); await releaseSelection.promise; return response;
    }
    if (path === '/bridge/session/archived' && checkArchive) {
      archive.resolve(); if (state === 'pending') await releaseArchive.promise;
    }
    if (path === '/bridge/question/edit' || path === '/bridge/answer/retry') ++mutations;
  }});
  try {
    page.edit('original question'); await clickSend(page);
    await page.wait(() => h.fixture.calls.length === 1 && page.button('stop').hidden, 'original answer completed');
    const sid = page.sessionId as SessionId;
    page.edit('keep original composer draft'); choose(page, 'fixture-alternative');
    if (action === 'edit') {
      await page.wait(() => page.element('messages').querySelector<HTMLButtonElement>('.edit-question')?.disabled === false, 'sent question is editable');
      page.element('messages').querySelector<HTMLButtonElement>('.edit-question')!.click();
      const editor = page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')!;
      editor.value = 'keep edited question draft'; editor.dispatchEvent(new page.dom.window.Event('input', {bubbles: true}));
      page.element('messages').querySelector<HTMLButtonElement>('.update-question')!.click();
    } else {
      await page.wait(() => page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')?.disabled === false, 'completed answer is retryable');
      page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();
    }
    await selection.promise; await h.host.sessionPersistence.flush();
    await h.host.workspaceRegistry.archiveSession(sid);
    checkArchive = true; page.showHistory(); await archive.promise;
    if (state === 'archived') await page.wait(() => page.element('status').textContent?.includes('已归档') === true, 'archive is known before the model choice finishes');
    releaseSelection.resolve();
    await page.wait(() => action === 'edit'
      ? page.element('messages').querySelector<HTMLButtonElement>('.update-question')?.getAttribute('aria-busy') === 'false'
      : !page.button('model-toggle').disabled, 'the waiting action settled', true);
    await delay(80);
    assert.equal(mutations, 0, 'neither edit nor retry may be dispatched after its write scope changes');
    assert.equal(h.fixture.calls.length, 1, 'archive validation must not create a new generation');
    assert.equal(page.sessionId, sid); assert.equal(page.input.value, 'keep original composer draft');
    if (action === 'edit') assert.equal(page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')?.value, 'keep edited question draft');
  } finally {releaseSelection.resolve(); releaseArchive.resolve();}
});

test('a streaming text model can hand off a new original image to vision at Send, bypassing disabled fallback',{timeout:30000},async t=>{
  const h=await setup(t,false),facilities=imageFacilities();let observations=0;
  h.host.localVision.observe=async()=>{++observations;throw Error('disabled fallback cannot be called');};
  const page=await h.open({initializeWindow:facilities.initializeWindow});choose(page,'fixture-alternative');page.edit('hold-for-stop');await clickSend(page);
  await page.wait(()=>h.fixture.calls.length===1&&!page.button('stop').hidden,'text model is actually streaming');assert.equal(h.fixture.calls[0]!.provider,'fixture-alternative');
  pastePicture(page);page.edit('这是什么');await page.wait(()=>page.element('image-items').querySelectorAll('.draft-image').length===1&&!page.button('model-toggle').disabled,'new picture ingested');
  const drop=new page.dom.window.Event('drop',{bubbles:true,cancelable:true}),file=new File(['附件内容：蓝鲸，金额3820。'],'handoff.txt',{type:'text/plain'});
  Object.defineProperty(drop,'dataTransfer',{value:{types:['Files'],files:[file],items:[{kind:'file',type:file.type,webkitGetAsEntry:()=>({isDirectory:false})}]}});page.element('messages').dispatchEvent(drop);assert.equal(drop.defaultPrevented,true);
  await page.wait(()=>page.element('document-preview').textContent?.includes('handoff.txt')===true&&!page.button('model-toggle').disabled,'new document stays in the same send');
  choose(page,'fixture-only');await clickSend(page);await page.wait(()=>h.fixture.calls.length===2&&page.button('stop').hidden,'vision handoff completed');
  assert.equal(h.fixture.cancellations,1);assert.equal(h.fixture.calls[1]!.provider,'fixture-only');assert.equal(observations,0);
  assert.ok(h.fixture.calls[1]!.messages.some(m=>m.source?.kind==='user'&&m.content.some(b=>b.type==='image')),'actual new vision request receives the original ImageBlock');
  const material=await h.host.sessionQuery.readSession(page.sessionId as SessionId),users=material.events.filter(e=>e.type==='user/message'&&e.data.source.kind==='user');
  assert.equal(users.length,2);const last=users.at(-1);assert.ok(last?.type==='user/message');assert.equal(last.data.content.filter(b=>b.type==='file').length,1,'the same accepted user message retains the uploaded document');
  assert.equal(page.element('image-items').children.length,0);assert.doesNotMatch(page.element('status').textContent??'',/不支持图片/);
});

for(const action of ['stop','guide'] as const)test('running choices stay local; '+action+' commits the send-time model only after the old turn stops',{timeout:30000},async t=>{
  const h=await setup(t,true,true,['low','high']);let selections=0,handoffs=0;
  const page=await h.open({async beforeRequest(request){
    if(new URL(request.url).pathname==='/bridge/api/session/selectModel')++selections;
    if(new URL(request.url).pathname==='/bridge/api/session/prompt'&&(await request.clone().json() as {promptModel?:unknown}).promptModel)++handoffs;
  }});
  page.edit('hold-for-stop');await page.wait(()=>!page.button('send').disabled,'initial question ready');page.button('send').click();
  await page.wait(()=>h.fixture.calls.length===1&&!page.button('stop').hidden,'initial model is streaming');
  const id=page.sessionId as SessionId,initial=(await h.host.sessionQuery.readSession(id)).events.filter(e=>e.type==='model/selection').length;
  await page.wait(()=>!page.button('model-toggle').disabled,'streaming must not disable next-send choices');
  choose(page,'fixture-alternative');await page.wait(()=>page.element('model-toggle').textContent?.includes('备选模型')===true,'next model staged');
  page.button('model-toggle').click();setThinking(page,true);assertBinarySummary(page,'备选模型');
  assert.equal(selections,0);assert.equal(h.fixture.calls.length,1);
  assert.equal((await h.host.sessionQuery.readSession(id)).events.filter(e=>e.type==='model/selection').length,initial,'staging cannot change the active Agent even between its model steps');
  if(action==='stop'){page.button('model-toggle').click();page.button('stop').click();await page.wait(()=>page.button('stop').hidden,'stopped');}
  else{page.button('model-toggle').click();page.edit('换个说法');page.button('send').click();await page.wait(()=>h.fixture.calls.length===2&&page.button('stop').hidden,'new message completes after interrupting the old turn');assert.equal(h.fixture.calls[1]!.provider,'fixture-alternative');assert.equal(h.fixture.calls[1]!.reasoningEffort,'medium');
    const events=(await h.host.sessionQuery.readSession(id)).events;
    const oldEnd=events.find(e=>e.type==='turn/end'&&e.data.turn===1),choice=events.findLast(e=>e.type==='model/selection');
    assert.ok(oldEnd?.type==='turn/end');assert.equal(oldEnd.data.reason.kind,'aborted');assert.ok(choice&&choice.seq>oldEnd.seq,'official selection must follow actual old-turn settlement');assert.equal(handoffs,1);
  }
  assert.equal(selections,0);assertBinarySummary(page,'备选模型');const count=h.fixture.calls.length;
  page.edit('13加8是多少');await page.wait(()=>!page.button('send').disabled,'independent question ready');page.button('send').click();
  await page.wait(()=>h.fixture.calls.length===count+1&&page.button('stop').hidden,'next independent request completed');
  assert.equal(selections,action==='stop'?1:0);assert.equal(h.fixture.calls.at(-1)!.provider,'fixture-alternative');assert.equal(h.fixture.calls.at(-1)!.reasoningEffort,'medium');assert.equal(page.sessionId,id);
});

test('a regenerating answer permits local next-model edits without changing the regeneration request',{timeout:30000},async t=>{
  const h=await setup(t),release=Promise.withResolvers<void>(),entered=Promise.withResolvers<void>();let selections=0;
  const stream=h.fixture.stream.bind(h.fixture);h.fixture.stream=async function*(options){
    if(h.fixture.calls.length!==1){yield*stream(options);return;}
    h.fixture.calls.push(options);yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'regenerating'};entered.resolve();await release.promise;
    yield {type:'block-end',index:0,block:{type:'text',text:'regenerated'}};yield {type:'finish',reason:{kind:'stop'}};
  };
  const page=await h.open({async beforeRequest(request){if(new URL(request.url).pathname==='/bridge/api/session/selectModel')++selections;}});
  try{
    page.edit('original question');await clickSend(page);await page.wait(()=>h.fixture.calls.length===1&&page.button('stop').hidden,'original answer complete');
    page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();await entered.promise;
    await page.wait(()=>!page.button('model-toggle').disabled&&!page.button('stop').hidden,'next choices available while retry streams');
    choose(page,'fixture-alternative');assert.equal(selections,0);assert.equal(h.fixture.calls[1]!.provider,'fixture-only');
    release.resolve();await page.wait(()=>page.button('stop').hidden,'regeneration complete');page.edit('next independent question');await clickSend(page);
    await page.wait(()=>h.fixture.calls.length===3&&page.button('stop').hidden,'next model used only on independent send');assert.equal(selections,1);assert.equal(h.fixture.calls[2]!.provider,'fixture-alternative');
  }finally{release.resolve();}
});

test('a late pre-selection directory cannot hide the selected model reasoning metadata',{timeout:30000},async t=>{
  const h=await setup(t),list=h.fixture.listModels.bind(h.fixture);let enriched=false,hold=false;
  h.fixture.listModels=async provider=>(await list(provider)).map(model=>provider==='fixture-alternative'&&!enriched?{...model,reasoning:undefined}:model);
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let catalogs=0;
  const page=await h.open({async beforeRequest(request){
    const path=new URL(request.url).pathname;
    if(path==='/bridge/api/session/selectModel')enriched=true;
    if(path!=='/bridge/api/models/catalog')return;
    ++catalogs;if(!hold)return;hold=false;
    const headers=new Headers(request.headers);headers.set('origin',h.app.origin);const old=await fetch(request,{headers});entered.resolve();await release.promise;return old;
  }});
  try{
    hold=true;page.button('model-toggle').click();await entered.promise;
    choose(page,'fixture-alternative');
    assert.equal(page.element('model-effort').hidden, true, 'unknown capability cannot inherit the previous model strength');
    page.button('model-toggle').click();
    assert.equal(page.element('model-details').hidden, true); assert.equal(page.element('model-picker').dataset.view, 'models');
    page.button('model-toggle').click();
    page.edit('use the staged model');await clickSend(page);await page.wait(()=>page.element('model-toggle').textContent?.includes('备选模型')===true&&!page.button('model-toggle').disabled,'selection officially committed');
    await page.wait(()=>catalogs>=3,'selection refreshes the directory before another menu click');
    assert.ok(catalogs>=3,'selection causes a fresh catalog even with an earlier refresh in flight');
    page.button('model-toggle').click();
    await page.wait(()=>!page.element('model-details').hidden||!page.element('model-back').hidden,'post-selection directory restores reasoning');
    if(page.element('model-details').hidden)page.button('model-back').click();
    const labels=()=>[...page.element('model-details').querySelectorAll('[data-effort]')].map(row=>row.textContent);
    assert.deepEqual(labels(),['Off','On']);assertBinarySummary(page,'备选模型');
    release.resolve();await delay(40);
    assert.equal(page.element('model-details').hidden,false,'late old response cannot remove reasoning');assert.deepEqual(labels(),['Off','On']);assertBinarySummary(page,'备选模型');await page.wait(()=>h.fixture.calls.length===1&&page.button('stop').hidden,'only the explicit send generates');
  }finally{release.resolve();}
});

test('catalog reasoning stays local until send, reaches generation and survives reopen without leaking to a binary model', {timeout: 45_000}, async t => {
  const h = await setup(t, true, true, ['low', 'medium', 'high']); let selections = 0;
  const page = await h.open({beforeRequest: async request => {if(new URL(request.url).pathname === '/bridge/api/session/selectModel') ++selections;}});
  const trigger = page.button('model-toggle'); assert.equal(trigger.hidden, false); assert.equal(effort(page), '低');
  page.edit('草稿保留'); trigger.click();
  const menu = page.element('model-details'); assert.equal(menu.hidden, false);
  const rows = [...menu.querySelectorAll<HTMLElement>('[data-effort]')];
  assert.deepEqual(rows.map(row => row.textContent?.trim()), ['低', '中', '高']);
  assert.equal(rows[0]!.dataset.active, 'true');
  const slider = menu.querySelector<HTMLInputElement>('input[type=range]')!;
  slider.value = '2'; slider.dispatchEvent(new page.dom.window.Event('input', {bubbles: true}));
  assert.equal(effort(page), '低', 'drag preview is not a saved selection');
  slider.dispatchEvent(new page.dom.window.Event('change', {bubbles: true}));
  await page.wait(() => !trigger.disabled && effort(page) === '高', 'high effort staged');
  assert.equal(selections, 0, 'moving or releasing the slider does not save settings');
  assert.equal(h.fixture.calls.length, 0, 'staging never invokes generation');
  assert.match(trigger.getAttribute('aria-label')!, /下次发送/);
  assert.equal(menu.hidden, false, 'release keeps the one popup open'); assert.equal(page.input.value, '草稿保留');
  await page.wait(() => !page.button('send').disabled, 'selected effort ready to send');
  await clickSend(page);
  await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden, 'high effort answer');
  assert.equal(h.fixture.calls[0]!.reasoningEffort, 'high');
  assert.equal(selections, 1, 'the selected tier is applied once for this send');
  const sid = page.sessionId!; const reopened = await h.open({storage: {'aegis.selected': sid}});
  assert.equal(effort(reopened), '高');
  reopened.button('model-toggle').click();
  const restoredSlider = reopened.element('model-details').querySelector<HTMLInputElement>('input[type=range]')!;
  restoredSlider.value = '0'; restoredSlider.dispatchEvent(new reopened.dom.window.Event('input', {bubbles: true}));
  restoredSlider.dispatchEvent(new reopened.dom.window.Event('change', {bubbles: true}));
  await reopened.wait(() => effort(reopened) === '低' && !reopened.button('model-toggle').disabled, 'low confirmed');
  choose(reopened, 'fixture-alternative');
  await reopened.wait(() => !reopened.button('model-toggle').disabled && reopened.element('model-toggle').textContent?.includes('备选模型') === true, 'binary model confirmed');
  assertBinarySummary(reopened, '备选模型');
  assert.equal(reopened.element('model-details').hidden, true);
  reopened.button('model-toggle').click(); assert.equal(thinkingChoice(reopened).getAttribute('aria-pressed'), 'false');
  reopened.button('model-toggle').click(); reopened.edit('普通聊天');
  await reopened.wait(() => !reopened.button('send').disabled, 'binary route ready to send'); reopened.button('send').click();
  await reopened.wait(() => reopened.rows('assistant').length === 2 && reopened.button('stop').hidden, 'binary answer');
  assert.equal(h.fixture.calls.at(-1)!.reasoningEffort, 'off');
});

test('reasoning selection rejects malformed or unoffered levels without changing the selected model', {timeout: 30_000}, async t => {
  const h = await setup(t, true, true, ['low', 'high']); const page = await h.open();
  const opened = await fetch(h.app.origin + '/bridge/view/open', {method: 'POST', headers: {authorization: `Bearer ${h.token}`, origin: h.app.origin, 'content-type': 'application/json'}, body: '{}'});
  const {viewId} = await opened.json() as {viewId: string}; await h.call(viewId, 'session/list', {_request: {}});
  for (const effort of ['not-offered', '', 'x'.repeat(81), 'low\n', {}, 1]) {
    const response = await h.call(viewId, 'session/selectModel', {request: {sessionId: page.sessionId, provider: 'fixture-only', model: 'fixture', reasoningEffort: effort}});
    if (effort === 'not-offered') {
      assert.equal(response.status, 200); const frame = await response.json() as {result: {ok: boolean; error: {code: string}}};
      assert.equal(frame.result.ok, false); assert.equal(frame.result.error.code, 'session/model-unavailable');
    } else assert.equal(response.status, 400, 'malformed carrier must fail before official dispatch');
  }
  assert.equal(effort(page), '低'); assert.equal(h.fixture.calls.length, 0);
});

function stageTier(page: Awaited<ReturnType<typeof openAppTestPage>>, effort: string) {
  if (page.element('model-picker').hidden) page.button('model-toggle').click();
  const tier = [...page.element('model-details').querySelectorAll<HTMLButtonElement>('[data-effort]')].find(button => button.dataset.effort === effort);
  assert.ok(tier); tier.click();
}

test('repeated effort edits apply only the last tier and keep drafts isolated by conversation and model', {timeout: 45_000}, async t => {
  const h = await setup(t, true, true, ['low', 'medium', 'high']); let saves = 0;
  const page = await h.open({beforeRequest: async request => {if(new URL(request.url).pathname === '/bridge/api/session/selectModel') ++saves;}});
  const a = page.sessionId!;
  page.edit('first answer'); await page.wait(() => !page.button('send').disabled, 'A ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden, 'A has a real history entry');
  for (const effort of ['high', 'medium', 'low', 'high']) stageTier(page, effort);
  assert.equal(saves, 0); assert.equal(h.fixture.calls.length, 1);
  page.button('new').click(); await page.wait(() => page.sessionId !== a && !page.button('model-toggle').disabled, 'B ready');
  assert.equal(effort(page), '低', 'B does not inherit the unsent A tier');
  page.openHistory(a); await page.wait(() => page.sessionId === a && !page.button('model-toggle').disabled, 'A restored');
  assert.equal(effort(page), '高');
  choose(page, 'fixture-alternative'); await page.wait(() => !page.button('model-toggle').disabled && page.element('model-toggle').textContent?.includes('备选模型') === true, 'different route');
  choose(page, 'fixture-only'); await page.wait(() => !page.button('model-toggle').disabled && page.element('model-toggle').textContent?.includes('主模型') === true, 'original route');
  assert.equal(effort(page), '低', 'a route change retires its old unsent tier');
  saves = 0;
  for (const effort of ['high', 'medium', 'low', 'medium']) stageTier(page, effort);
  assert.equal(saves, 0); page.edit('use the final choice'); page.button('send').click();
  await page.wait(() => page.rows('assistant').length === 2 && page.button('stop').hidden, 'one final-choice answer');
  assert.equal(saves, 1); assert.equal(h.fixture.calls.length, 2); assert.equal(h.fixture.calls[1]!.reasoningEffort, 'medium');
});

test('a refused deferred effort preserves the unsent question and tier and a deliberate retry sends once', {timeout: 30_000}, async t => {
  const h = await setup(t, true, true, ['low', 'medium', 'high']); let fail = true, saves = 0;
  const page = await h.open({beforeRequest: async request => {
    if(new URL(request.url).pathname !== '/bridge/api/session/selectModel') return;
    ++saves; if(!fail) return;
    const frame = await request.clone().json() as {rpcId: string};
    return new Response(JSON.stringify({type:'server-response',rpcId:frame.rpcId,result:{ok:false,error:{code:'session/model-unavailable',message:'PRIVATE_CANARY',details:{}}}}),{headers:{'content-type':'application/json'}});
  }});
  stageTier(page, 'high'); page.edit('keep my question'); await page.wait(() => !page.button('send').disabled, 'failed-apply question ready'); page.button('send').click();
  await page.wait(() => page.element('status').textContent?.includes('思考强度未能应用') === true && !page.button('model-toggle').disabled, 'specific preparation failure', true);
  assert.equal(h.fixture.calls.length, 0);
  await page.wait(() => page.rows('user').length === 0, 'refusal removes the pending echo', true);
  assert.equal(h.fixture.calls.length, 0); assert.equal(page.rows('user').length, 0); assert.equal(page.input.value, 'keep my question');
  assert.equal(effort(page), '高'); assert.equal(saves, 1);
  assert.doesNotMatch(page.element('status').textContent!, /PRIVATE_CANARY|附件或引用/);
  fail = false; await page.wait(() => !page.button('send').disabled, 'deliberate retry allowed', true); page.button('send').click();
  await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden, 'retry answered');
  assert.equal(saves, 2); assert.equal(h.fixture.calls.length, 1); assert.equal(h.fixture.calls[0]!.reasoningEffort, 'high');
  assert.equal(page.rows('user').length, 1);
});

test('another view streaming task is interrupted only at Send and the captured tier owns the new question', {timeout: 45_000}, async t => {
  const h = await setup(t, true, true, ['low', 'medium', 'high']); let saves = 0;
  const a = await h.open({beforeRequest: async request => {if(new URL(request.url).pathname === '/bridge/api/session/selectModel') ++saves;}});
  stageTier(a, 'high');
  const b = await h.open({storage:{'aegis.selected':a.sessionId}});
  b.edit('hold-for-stop'); await b.wait(() => !b.button('send').disabled, 'initial task ready'); b.button('send').click();
  await a.wait(() => !a.button('stop').hidden && h.fixture.calls.length === 1, 'same task reached the controlled model in A');
  await a.wait(()=>!a.button('model-toggle').disabled,'next-send choices remain available during the other view task');
  const originalEffort = h.fixture.calls[0]!.reasoningEffort;
  a.edit('new instruction'); await a.wait(() => !a.button('send').disabled, 'guidance ready'); a.button('send').click();
  await a.wait(() => h.fixture.calls.length >= 2 && a.button('stop').hidden, 'guidance finished', true);
  if (a.element('status').classList.contains('error')) assert.match(a.element('status').textContent!, /文字草稿已在另一侧栏更新/);
  assert.equal(saves, 0, 'guidance does not hit the busy model-selection endpoint');
  assert.equal(originalEffort,'low');assert.equal(h.fixture.calls[1]!.reasoningEffort, 'high', 'the new question uses its send-time preference');
  assert.equal(h.fixture.cancellations,1);assert.equal(effort(a), '高');
  a.edit('fresh question'); await a.wait(() => !a.button('send').disabled, 'idle question ready', true); a.button('send').click();
  await a.wait(() => h.fixture.calls.length === 3 && a.button('stop').hidden, 'fresh task finished', true);
  if (a.element('status').classList.contains('error')) assert.match(a.element('status').textContent!, /文字草稿已在另一侧栏更新/);
  assert.equal(saves, 0, 'the acknowledged handoff is not selected again on the next send'); assert.equal(h.fixture.calls[2]!.reasoningEffort, 'high');
});

test('a timed-out deferred apply never auto-sends after late confirmation and a deliberate send uses the confirmed tier', {timeout: 50_000}, async t => {
  const h = await setup(t, true, true, ['low', 'medium', 'high']), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); let saves = 0;
  const page = await h.open({beforeRequest: async request => {
    if(new URL(request.url).pathname !== '/bridge/api/session/selectModel') return;
    ++saves; entered.resolve(); const abort = () => release.resolve(); request.signal.addEventListener('abort', abort, {once:true});
    try {await release.promise;} finally {request.signal.removeEventListener('abort', abort);}
  }});
  try {
    stageTier(page, 'high'); page.edit('do not send until confirmed'); await page.wait(() => !page.button('send').disabled, 'slow-apply question ready'); page.button('send').click(); await entered.promise;
    await delay(10_200);
    assert.equal(page.element('status').classList.contains('error'),false);
    assert.match(page.element('status').textContent!,/正在确认模型设置/);
    assert.equal(h.fixture.calls.length,0);
    assert.deepEqual(page.rows('user'), ['do not send until confirmed']);
    assert.equal(page.element('messages').querySelectorAll('.user-message:not([aria-busy="true"])').length, 0, 'no accepted question during preparation');
    assert.ok(page.element('messages').querySelector('.user-message[aria-busy="true"][data-message-key^="sending:"]'));
    await delay(20_000);
    assert.match(page.element('status').textContent!, /思考强度未能应用/);
    await page.wait(() => page.rows('user').length === 0, 'timeout removes the pending echo', true);
    assert.equal(page.input.value, 'do not send until confirmed'); assert.equal(page.rows('user').length, 0); assert.equal(h.fixture.calls.length, 0);
    release.resolve(); await page.wait(() => !page.button('model-toggle').disabled, 'late selection resolved', true);
    assert.equal(h.fixture.calls.length, 0, 'late configuration acknowledgement does not resume a failed send');
    assert.equal(page.input.value, 'do not send until confirmed'); assert.equal(saves, 1);
    page.button('send').click(); await page.wait(() => h.fixture.calls.length === 1 && page.button('stop').hidden, 'explicit send completed');
    assert.equal(saves, 1); assert.equal(h.fixture.calls[0]!.reasoningEffort, 'high'); assert.equal(page.rows('user').length, 1);
  } finally {release.resolve();}
});

test('editing and resending applies the staged tier before the new branch inherits its model', {timeout: 30_000}, async t => {
  const h = await setup(t, true, true, ['low', 'medium', 'high']), page = await h.open();
  page.edit('original question'); await page.wait(() => !page.button('send').disabled, 'original ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden, 'original completed');
  const parent = page.sessionId; stageTier(page, 'high');
  const edit = page.element('messages').querySelector<HTMLButtonElement>('.edit-question')!;
  await page.wait(() => !edit.disabled, 'edited question waits for the official Inbox to synchronize'); edit.click();
  const editor = page.element('messages').querySelector<HTMLTextAreaElement>('.message-editor')!;
  editor.value = 'edited question'; editor.dispatchEvent(new page.dom.window.Event('input', {bubbles:true}));
  page.element('messages').querySelector<HTMLButtonElement>('.update-question')!.click();
  await page.wait(() => page.sessionId !== parent && page.rows('assistant').length === 1 && page.button('stop').hidden, 'edited branch completed');
  assert.equal(h.fixture.calls.length, 2); assert.equal(h.fixture.calls[1]!.reasoningEffort, 'high');
  await page.wait(()=>effort(page)==='高'&&!page.button('model-toggle').disabled, 'edited branch model catalog and effort display ready');
  assert.equal(effort(page), '高');
  assert.deepEqual(page.rows('user'), ['edited question']);
});

test('a refused model setting hides private diagnostics and ordinary chat remains usable', { timeout: 30_000 }, async t => {
  const h = await setup(t); let settings = 0;
  const page = await h.open({ async beforeRequest(request) {
    if (new URL(request.url).pathname !== '/bridge/api/session/selectModel') return;
    settings++; const frame = await request.clone().json() as { rpcId: string };
    return new Response(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: false, error: {
      code: 'session/model-unavailable', message: 'Bearer SYNTHETIC_PRIVATE_CANARY https://company.invalid C:\\private\\company.json', details: {},
    } } }), { headers: { 'content-type': 'application/json' } });
  } });
  page.edit('a normal question after a refused setting'); choose(page, 'fixture-alternative');
  await clickSend(page);
  await page.wait(() => page.element('status').classList.contains('error') && !page.button('model-toggle').disabled, 'safe model refusal', true);
  const text = page.element('status').textContent!;
  assert.doesNotMatch(text, /SYNTHETIC_|company\.invalid|Bearer|C:\\private/); assert.match(text, /未被接受/);
  assert.match(text, /MODEL_SELECTION_REJECTED/);
  assert.equal(page.element('model-toggle').textContent?.includes('备选模型'), true,'refused application preserves the requested draft choice'); assert.equal(settings, 1); assert.equal(h.fixture.calls.length, 0);
  choose(page,'fixture-only');
  await page.wait(() => !page.button('send').disabled, 'ordinary send remains available', true); page.button('send').click();
  await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden, 'ordinary reply after refused setting', true);
  assert.doesNotMatch(page.element('status').textContent??'',/MODEL_SELECTION_REJECTED/,'official acceptance on the retained model retires the earlier selection failure');
  assert.equal(h.fixture.calls.length, 1); assert.equal(h.fixture.calls[0]!.provider, 'fixture-only');
  assert.equal(page.rows('user').length, 1);
});

test('a definitive model refusal releases selection for another model, return switching and a later send', {timeout:30000}, async t => {
  const h=await setup(t);let refuse=true;const selections:{provider:string;model:string}[]=[];
  const page=await h.open({async beforeRequest(request){
    if(new URL(request.url).pathname!=='/bridge/api/session/selectModel')return;
    const frame=await request.clone().json() as {rpcId:string;payload:{args:{request:{provider:string;model:string}}}};
    selections.push(frame.payload.args.request);
    if(!refuse)return;
    return new Response(JSON.stringify({type:'server-response',rpcId:frame.rpcId,result:{ok:false,error:{code:'session/model-unavailable',message:'controlled pre-write refusal',details:{}}}}),{headers:{'content-type':'application/json'}});
  }});
  const sid=page.sessionId;page.edit('KEEP-MODEL-FAILURE-DRAFT');choose(page,'fixture-alternative');
  assert.equal(selections.length,0,'choosing is local');await clickSend(page);
  await page.wait(()=>page.element('status').textContent?.includes('MODEL_SELECTION_REJECTED')===true&&!page.button('model-toggle').disabled,'definitive refusal unlocks picker',true);
  assert.equal(page.element('model-toggle').getAttribute('aria-busy'),'false');assert.equal(page.input.value,'KEEP-MODEL-FAILURE-DRAFT');assert.equal(h.fixture.calls.length,0);
  page.button('model-toggle').click();assert.match(page.element('status').textContent??'',/MODEL_SELECTION_REJECTED/,'merely opening the picker does not pretend recovery');
  choose(page,'fixture-only');assert.match(page.element('model-toggle').textContent??'',/主模型/);
  assert.equal(selections.length,1,'retaining the current model does not issue another selection RPC');assert.equal(page.input.value,'KEEP-MODEL-FAILURE-DRAFT');
  choose(page,'fixture-alternative');await clickSend(page,true);await page.wait(()=>selections.length===2&&page.element('status').textContent?.includes('MODEL_SELECTION_REJECTED')===true&&!page.button('model-toggle').disabled,'a subsequent refusal is still reported',true);
  refuse=false;await clickSend(page,true);
  await page.wait(()=>h.fixture.calls.length===1&&page.button('stop').hidden&&!page.button('model-toggle').disabled,'another send after refusal is confirmed',true);
  assert.doesNotMatch(page.element('status').textContent??'',/MODEL_SELECTION_REJECTED/,'a confirmed replacement retires the earlier selection error');
  assert.equal(selections.length,3);assert.equal(page.input.value,'');assert.equal(h.fixture.calls.length,1);
  choose(page,'fixture-only');await page.wait(()=>page.element('model-toggle').textContent?.includes('主模型')===true&&!page.button('model-toggle').disabled,'return selection remains usable');
  choose(page,'fixture-alternative');await page.wait(()=>page.element('model-toggle').textContent?.includes('备选模型')===true&&!page.button('model-toggle').disabled,'subsequent selection remains usable');
  assert.equal(selections.length,3,'later local choices do not make extra requests');assert.equal(page.input.value,'');assert.equal(page.sessionId,sid);
  page.edit('another question');page.button('send').click();await page.wait(()=>page.rows('assistant').includes('fixture-answer-2')&&page.button('stop').hidden,'later send uses confirmed model');
  assert.equal(h.fixture.calls.length,2);assert.equal(h.fixture.calls[0]!.provider,'fixture-alternative');assert.deepEqual(page.rows('user'),['KEEP-MODEL-FAILURE-DRAFT','another question']);
});

test('model picker uses official selection events, retains history and isolates new conversations', { timeout: 45_000 }, async t => {
  const h = await setup(t); const page = await h.open(); const a = page.sessionId;
  assert.deepEqual((await h.host.llm.resolveModelInfo('fixture-only', 'fixture')).context, {contextWindow: 32768});
  assert.deepEqual((await h.host.llm.resolveModelInfo('fixture-alternative', 'alternative')).context, {contextWindow: 32768});
  page.edit('first on main'); await page.wait(() => !page.button('send').disabled, 'main ready to send'); page.button('send').click();
  await page.wait(() => h.fixture.calls.length === 1 && page.button('stop').hidden && !page.button('model-toggle').disabled && page.rows('assistant').length > 0, 'main turn completed');
  choose(page, 'fixture-alternative');
  await page.wait(() => page.element('model-toggle').textContent?.includes('备选模型') === true && !page.button('model-toggle').disabled, 'official alternative selected');
  assert.equal(page.sessionId, a); assert.equal(page.rows('user').length, 1);
  page.edit('continue on alternative'); await page.wait(() => !page.button('send').disabled, 'alternative ready to send'); page.button('send').click();
  await page.wait(() => h.fixture.calls.length === 2 && page.button('stop').hidden && !page.button('model-toggle').disabled && page.rows('assistant').length === 2, 'alternative turn completed');
  assert.equal(h.fixture.calls[0]!.provider, 'fixture-only'); assert.equal(h.fixture.calls[1]!.provider, 'fixture-alternative');
  assert.ok(JSON.stringify(h.fixture.calls[1]!.messages).includes('first on main'));
  const journal = await h.host.sessionController.page({ address: { kind: 'session', sessionId: a as SessionId }, maxMessages: 200 }, AbortSignal.timeout(5000));
  assert.ok(journal.records.some(row => row.type === 'event' && row.event.type === 'model/selection'
    && row.event.data !== null && typeof row.event.data === 'object' && !Array.isArray(row.event.data) && row.event.data.provider === 'fixture-alternative'));
  assert.equal(!!h.host.get('configEditor'), true, 'official default selection now has a persistent configuration owner');
  await page.wait(() => h.host.agentDefaultModel.currentSelection().provider === 'fixture-alternative', 'official background default save completed');
  page.button('new').click();
  await page.wait(() => page.sessionId !== a && page.element('model-toggle').textContent?.includes('备选模型') === true, 'B uses the successfully saved official default');
  page.openHistory(a);
  await page.wait(() => page.sessionId === a && page.element('model-toggle').textContent?.includes('备选模型') === true, 'A projection restored');
  assert.equal(Object.keys(page.storage()).some(key => /selectedModel|modelSelection/.test(key)), false);
});

test('unknown target capacity formally refuses a model switch before generation and selecting the prior model recovers', { timeout: 45_000 }, async t => {
  const h = await setup(t, true, false), page = await h.open(), id = page.sessionId as SessionId;
  assert.equal((await h.host.llm.resolveModelInfo('fixture-alternative', 'alternative')).context, undefined);
  const events = () => h.host.sessions.get(id)!.snapshotEvents();
  const end = (turn: number) => events().findLast((event): event is Extract<SessionEvent, {type: 'turn/end'}> => event.type === 'turn/end' && event.data.turn === turn);
  page.edit('first on main'); await page.wait(() => !page.button('send').disabled, 'known-capacity main ready'); page.button('send').click();
  await page.wait(() => end(1)?.data.reason.kind === 'completed' && h.fixture.calls.length === 1
    && page.button('stop').hidden && !page.button('model-toggle').disabled && page.rows('assistant').includes('fixture-answer-1'), 'known-capacity first turn completed');
  choose(page, 'fixture-alternative');
  await page.wait(() => page.element('model-toggle').textContent?.includes('备选模型') === true && !page.button('model-toggle').disabled, 'unknown-capacity selection accepted');
  page.edit('continue on the unknown-capacity model'); await page.wait(() => !page.button('send').disabled, 'unknown-capacity question ready'); page.button('send').click();
  await page.wait(() => end(2)?.data.reason.kind === 'error' && page.button('stop').hidden
    && page.button('jump-latest').dataset.running === 'false' && !page.button('model-toggle').disabled
    && page.element('status').classList.contains('error'), 'official unknown-capacity failure reaches idle UI', true);
  const rejected = end(2); assert.ok(rejected?.type === 'turn/end' && rejected.data.reason.kind === 'error');
  assert.equal(rejected.data.reason.error.code, 'MODEL_SWITCH_COMPACTION_FAILED');
  assert.equal(h.fixture.calls.length, 1, 'a selection receipt does not authorize an unpriced second generation');
  assert.equal(events().some(event => event.type === 'assistant/message' && event.data.turn === 2), false);
  assert.equal(events().some(event => event.type === 'request/header' && event.data.header.config.provider === 'fixture-alternative'), false);
  assert.equal(page.sessionId, id);

  choose(page, 'fixture-only');
  await page.wait(() => page.element('model-toggle').textContent?.includes('主模型') === true && !page.button('model-toggle').disabled, 'prior model selection recovers the route', true);
  assert.equal(h.fixture.calls.length, 1, 'selecting a route alone does not generate or retry');
  page.edit('new question after selecting main'); await page.wait(() => !page.button('send').disabled, 'recovery question ready', true); page.button('send').click();
  await page.wait(() => end(3)?.data.reason.kind === 'completed' && h.fixture.calls.length === 2 && page.button('stop').hidden
    && page.button('jump-latest').dataset.running === 'false' && page.rows('assistant').includes('fixture-answer-2')
    && !page.element('status').classList.contains('error'), 'explicit new question completes after recovery', true);
  assert.equal(page.sessionId, id); assert.equal(h.fixture.calls[1]!.provider, 'fixture-only');
  const recovered = events().filter(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && event.data.content.some(block => block.type === 'text' && block.text === 'new question after selecting main'));
  assert.equal(recovered.length, 1);
  assert.deepEqual(events().flatMap(event => event.type === 'turn/end' ? [event.data.reason.kind] : []), ['completed', 'error', 'completed']);
});

test('running turn permits local selection while Host refuses a formal bypass without changing the route', { timeout: 30_000 }, async t => {
  const h = await setup(t); const page = await h.open(); page.edit('hold-for-stop'); await page.wait(() => !page.button('send').disabled, 'ready to stream'); page.button('send').click();
  await page.wait(() => !page.button('stop').hidden&&!page.button('model-toggle').disabled, 'running with local selector available');
  const agent = h.host.agents.get(page.sessionId as SessionId); assert.ok(agent);
  const before = agent.model.current();
  // Bind a separate official view and authorize the known CID through list.
  const opened = await fetch(h.app.origin + '/bridge/view/open', { method: 'POST', headers: { authorization: `Bearer ${h.token}`, origin: h.app.origin, 'content-type': 'application/json' }, body: '{}' });
  const { viewId } = await opened.json() as { viewId: string };
  await h.call(viewId, 'session/list', { _request: {} });
  const response = await h.call(viewId, 'session/selectModel', { request: { sessionId: page.sessionId, provider: 'fixture-alternative', model: 'alternative' } });
  const result = await response.json() as { result: { ok: boolean; error?: { code: string } } };
  assert.equal(result.result.ok, false); assert.equal(result.result.error?.code, 'session/agent-busy');
  assert.deepEqual(agent.model.current(), before);
  page.button('stop').click(); await page.wait(() => page.button('stop').hidden && !page.button('model-toggle').disabled, 'stopped turn unlocks model choice');
});

test('model RPC receipt cannot unlock Send before its official projection arrives', { timeout: 30_000 }, async t => {
  const h = await setup(t); const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), receipt = Promise.withResolvers<void>();
  let withholding = false;
  const page = await h.open({ async beforeRequest(request) {
    const path = new URL(request.url).pathname;
    if (path !== '/bridge/stream/read' && path !== '/bridge/api/session/selectModel') return;
    const headers = new Headers(request.headers); headers.set('origin', h.app.origin);
    const actual = await fetch(request, { headers });
    if (path.endsWith('/selectModel')) { receipt.resolve(); return actual; }
    const text = await actual.text();
    if (withholding && text.includes('modelSelection') && text.includes('fixture-alternative')) {
      entered.resolve(); const abort = () => release.resolve(); request.signal.addEventListener('abort', abort, {once: true});
      try { await release.promise; } finally { request.signal.removeEventListener('abort', abort); }
    }
    return new Response(text, {status: actual.status, headers: actual.headers});
  } });
  try {
    page.edit('prime a ready projection cache'); await page.wait(() => !page.button('send').disabled, 'prime ready'); page.button('send').click();
    await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden && !page.button('model-toggle').disabled, 'ready cached projection');
    page.edit('keep this unsent draft'); withholding = true; choose(page, 'fixture-alternative');await clickSend(page);
    await Promise.all([entered.promise, receipt.promise]); await delay(60);
    assert.equal(page.button('model-toggle').disabled, true); assert.equal(page.button('send').disabled, true);
    assert.equal(page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.disabled, true, 'retry visibly follows the same pending-selection guard');
    assert.equal(page.element('model-toggle').getAttribute('aria-busy'), 'true');
    assert.equal(page.element('model-toggle').textContent?.includes('备选模型'), true, 'pending keeps the requested selection label stable');
    page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.equal(h.fixture.calls.length, 1);
    release.resolve();
    await page.wait(() => !page.button('model-toggle').disabled && page.element('model-toggle').textContent?.includes('备选模型') === true, 'authoritative projection releases the selection transaction');
    await page.wait(()=>h.fixture.calls.length===2&&page.button('stop').hidden,'the confirmed selection submits the requested question once');assert.equal(page.input.value,'');
  } finally { release.resolve(); }
});

for (const knownArchive of [false, true])
test(`a captured A send survives unrelated archive refresh but respects known archive=${knownArchive}`, {timeout: 30000}, async t => {
  const h = await setup(t), selected = Promise.withResolvers<void>(), releaseSelection = Promise.withResolvers<void>();
  const checking = Promise.withResolvers<void>(), releaseArchive = Promise.withResolvers<void>(); let holdArchive = false;
  const page = await h.open({async beforeRequest(request) {
    const path = new URL(request.url).pathname;
    if (path === '/bridge/api/session/selectModel') {
      const headers = new Headers(request.headers); headers.set('origin', h.app.origin);
      const response = await fetch(request, {headers}); selected.resolve(); await releaseSelection.promise; return response;
    }
    if (path === '/bridge/session/archived' && holdArchive) {checking.resolve(); await releaseArchive.promise;}
  }});
  try {
    page.edit('A original'); await clickSend(page);
    await page.wait(() => h.fixture.calls.length === 1 && page.button('stop').hidden, 'A answer complete');
    const a = page.sessionId as SessionId;
    choose(page, 'fixture-alternative'); page.edit('A captured question'); await clickSend(page); await selected.promise;
    page.button('new').click(); await page.wait(() => page.sessionId !== a && !page.button('model-toggle').disabled, 'B opened');
    const b = page.sessionId!;
    page.edit('B original'); await clickSend(page);
    await page.wait(() => h.fixture.calls.length === 2 && page.button('stop').hidden, 'B has a real history entry');
    page.edit('B untouched draft');
    if (knownArchive) {await h.host.sessionPersistence.flush(); await h.host.workspaceRegistry.archiveSession(a);}
    holdArchive = true; page.openHistory(a); await checking.promise;
    await page.wait(() => page.sessionId === a && page.rows('assistant').includes('fixture-answer-1'), 'A history visible before metadata');
    if (knownArchive) {
      releaseArchive.resolve(); await page.wait(() => page.element('status').textContent?.includes('已归档') === true, 'known archived A');
    }
    releaseSelection.resolve();
    await page.wait(() => h.fixture.calls.length === 3 || page.element('status').classList.contains('error'), 'captured action reaches its actual result', true);
    assert.doesNotMatch(page.element('status').textContent ?? '', /会话同步已中断/, 'a metadata query is never a broken official Session');
    assert.equal(h.fixture.calls.length, knownArchive ? 2 : 3);
    if (knownArchive) assert.equal(page.input.value, 'A captured question');
    releaseArchive.resolve();
    if (!knownArchive) await page.wait(() => page.button('stop').hidden && page.rows('assistant').includes('fixture-answer-3'), 'one captured A answer');
    page.openHistory(b); await page.wait(() => page.sessionId === b && page.input.value === 'B untouched draft', 'B draft remains independent');
  } finally {releaseSelection.resolve(); releaseArchive.resolve();}
});

test('late A model selection remains on A while B uses its own default and draft', { timeout: 30_000 }, async t => {
  const h = await setup(t); const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const trace: unknown[] = [];
  const tracedRequests = new WeakMap<Request, {id?: string; endpoint?: string; payload?: {args?: {request?: {address?: {sessionId?: string}}}}}>();
  t.after(() => t.diagnostic(JSON.stringify({scope: 'passive carrier metadata only', trace})));
  const page = await h.open({ async beforeRequest(request) {
    if (new URL(request.url).pathname.startsWith('/bridge/stream/') || new URL(request.url).pathname === '/bridge/api/session/selectModel')
      tracedRequests.set(request, await request.clone().json());
    if (new URL(request.url).pathname === '/bridge/api/session/selectModel') { entered.resolve(); await release.promise; }
  }, async afterResponse(request, response) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/bridge/stream/') && path !== '/bridge/api/session/selectModel') return;
    const sent = tracedRequests.get(request) ?? {}, received = await response.clone().json();
    if (path === '/bridge/stream/read') {
      for (const frame of Array.isArray(received) ? received : []) if (frame.type === 'error' || frame.type === 'end')
        trace.push({path, status: response.status, id: frame.id, type: frame.type, error: frame.error});
    } else trace.push({path, status: response.status, id: received.id ?? sent.id,
      endpoint: sent.endpoint, sid: sent.payload?.args?.request?.address?.sessionId,
      error: received.result?.ok === false ? received.result.error : undefined});
  } });
  try {
    const a = page.sessionId; page.edit('A history'); await page.wait(() => !page.button('send').disabled, 'A ready'); page.button('send').click();
    await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden && !page.button('model-toggle').disabled, 'A done');
    choose(page, 'fixture-alternative');page.edit('A selected question');await clickSend(page);await entered.promise;
    page.button('new').click();
    await page.wait(() => page.sessionId !== a && !page.button('model-toggle').disabled, 'B selected'); const b = page.sessionId;
    page.edit('B separate draft'); release.resolve(); await delay(100);
    assert.equal(page.sessionId, b); assert.equal(page.element('model-toggle').textContent?.includes('主模型'), true);
    assert.equal(page.input.value, 'B separate draft');
    page.openHistory(a);
    await page.wait(() => page.sessionId === a && !page.button('model-toggle').disabled && page.element('model-toggle').textContent?.includes('备选模型') === true, 'A keeps late model selection');
  } finally { release.resolve(); }
});

test('selected model and successfully saved official default survive a cold Host restart', { timeout: 30_000 }, async t => {
  const h = await setup(t); const page = await h.open(); const id = page.sessionId;
  page.edit('durable model test'); await page.wait(() => !page.button('send').disabled, 'ready'); page.button('send').click();
  await page.wait(() => page.rows('assistant').length === 1 && page.button('stop').hidden && !page.button('model-toggle').disabled, 'answered');
  choose(page, 'fixture-alternative');
  await page.wait(() => !page.button('model-toggle').disabled && page.element('model-toggle').textContent?.includes('备选模型') === true, 'selection persisted');
  page.edit('use the durable model');await page.wait(()=>!page.button('send').disabled,'durable independent question ready');page.button('send').click();await page.wait(()=>h.fixture.calls.length===2&&page.button('stop').hidden,'selection committed by a real send');assert.equal(h.fixture.calls[1]!.provider,'fixture-alternative');
  await page.wait(() => h.host.agentDefaultModel.currentSelection().provider === 'fixture-alternative', 'default persisted before restart');
  const storage = page.storage(); await h.host.sessionPersistence.flush(); await h.restart();
  const restored = await h.open({ storage }, '备选模型'); assert.equal(restored.sessionId, id);
  assert.equal(restored.rows('user').length, 2);
  restored.button('new').click();
  await restored.wait(() => restored.sessionId !== id && restored.element('model-toggle').textContent?.includes('备选模型') === true, 'new chat uses saved default');
});

test('two views subscribe to one official model selection and preserve separate drafts', { timeout: 30_000 }, async t => {
  const h = await setup(t); const a = await h.open(); const b = await h.open({ storage: { 'aegis.selected': a.sessionId } });
  assert.equal(a.sessionId, b.sessionId);
  a.edit('draft in view one'); b.edit('draft in view two'); choose(a, 'fixture-alternative');
  await a.wait(() => !a.button('model-toggle').disabled && a.element('model-toggle').textContent?.includes('备选模型') === true, 'first view changed', true);
  assert.equal(b.element('model-toggle').textContent?.includes('主模型'),true,'one view staged choice does not reconfigure another view');
  a.button('send').click();await a.wait(()=>h.fixture.calls.length===1&&a.button('stop').hidden,'the first view explicitly sends',true);
  await b.wait(() => b.element('model-toggle').textContent?.includes('备选模型') === true, 'other view receives official projection', true);
  for (const view of [a, b]) if (view.element('status').classList.contains('error')) assert.match(view.element('status').textContent!, /文字草稿已在另一侧栏更新/);
  assert.equal(a.input.value, ''); assert.equal(b.input.value, 'draft in view two');assert.deepEqual(a.rows('user'),['draft in view one']);
});

test('thinking switch follows official CID projection across model changes, views and cold restore', { timeout: 45_000 }, async t => {
  const h = await setup(t), a = await h.open(); const id = a.sessionId;
  const switchTo = async (page: typeof a, enabled: boolean) => {
    page.button('model-toggle').click(); assert.equal(thinkingChoice(page).getAttribute('aria-pressed'), String(!enabled));
    setThinking(page, enabled);
    await page.wait(() => !page.button('model-toggle').disabled, 'thinking projection acknowledged');
    assert.equal(page.element('model-picker').hidden, false, 'thinking toggles in place');
    assert.equal(thinkingChoice(page).getAttribute('aria-pressed'), String(enabled));
    page.button('model-toggle').click();
  };
  a.edit('draft retained'); await switchTo(a, true); assert.equal(a.input.value, 'draft retained');
  await a.wait(() => !a.button('send').disabled, 'thinking input ready'); a.button('send').click(); await a.wait(() => h.fixture.calls.length === 1 && a.button('stop').hidden, 'thinking answer completed');
  assert.equal(h.fixture.calls[0]!.reasoningEffort, 'medium');
  const b = await h.open({ storage: { 'aegis.selected': id } }); b.button('model-toggle').click();
  assert.equal(thinkingChoice(b).getAttribute('aria-pressed'), 'true'); b.button('model-toggle').click();
  choose(a, 'fixture-alternative'); await a.wait(() => !a.button('model-toggle').disabled && a.element('model-toggle').textContent?.includes('备选模型') === true, 'alternative selected');
  a.button('model-toggle').click(); assert.equal(thinkingChoice(a).getAttribute('aria-pressed'), 'false', 'the alternative uses its own default, not the previous model switch state'); a.button('model-toggle').click();
  a.edit('use the alternative default');a.button('send').click();await a.wait(()=>h.fixture.calls.length===2&&a.button('stop').hidden,'explicit send commits the alternative default');
  const stored = a.storage(); await h.host.sessionPersistence.flush(); await h.restart();
  const restored = await h.open({ storage: stored }, '备选模型'); assert.equal(restored.sessionId, id);
  restored.button('model-toggle').click(); assert.equal(thinkingChoice(restored).getAttribute('aria-pressed'), 'false'); restored.button('model-toggle').click();
  await switchTo(restored, true);
  assert.equal(h.host.agentDefaultModel.currentSelection().reasoningEffort, undefined, 'an unsent preference does not replace the saved service default with an explicit choice');
  await switchTo(restored, false);
  restored.edit('apply off on the next question'); await restored.wait(() => !restored.button('send').disabled, 'off draft ready'); restored.button('send').click();
  await restored.wait(() => restored.button('stop').hidden && restored.rows('assistant').length === 3, 'off question completed');
  await restored.wait(() => h.host.agentDefaultModel.currentSelection().reasoningEffort === 'off', 'new chat default effort saved');
  assert.equal(h.fixture.calls[2]!.reasoningEffort, 'off', 'the final staged switch value reaches the actual request');
  restored.button('new').click(); await restored.wait(() => restored.sessionId !== id && !restored.button('model-toggle').disabled, 'fresh chat');
  restored.button('model-toggle').click(); assert.equal(thinkingChoice(restored).getAttribute('aria-pressed'), 'false');
});

test('same-model thinking receipt waits for matching effort projection rather than matching only the route', { timeout: 30_000 }, async t => {
  const h = await setup(t); const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let delayed = false;
  const page = await h.open({ async beforeRequest(request) {
    if (new URL(request.url).pathname !== '/bridge/stream/read') return;
    const headers = new Headers(request.headers); headers.set('origin', h.app.origin);
    const actual = await fetch(request, {headers}), text = await actual.text();
    if (delayed && text.includes('modelSelection') && text.includes('medium')) {
      entered.resolve(); const abort = () => release.resolve(); request.signal.addEventListener('abort', abort, {once: true});
      try {await release.promise;} finally {request.signal.removeEventListener('abort', abort);}
    }
    return new Response(text, {status: actual.status, headers: actual.headers});
  } });
  try {
    delayed = true; page.edit('unsent'); page.button('model-toggle').click();
    assert.equal(page.element('model-picker').querySelector('#thinking-toggle'), null, 'the obsolete toggle card is removed');
    const toggle = thinkingChoice(page), track = page.element('model-details').querySelector('.reasoning-track');
    let detached = false;
    const observer = new page.dom.window.MutationObserver(records => {
      if (records.some(record => [...record.removedNodes].some(node => node === toggle || node.contains(toggle)))) detached = true;
    });
    observer.observe(page.element('model-picker'), { childList: true, subtree: true });
    t.after(() => observer.disconnect());
    toggle.click();
    assert.equal(toggle.getAttribute('aria-pressed'), 'true', 'the endpoint shows the next-send preference');
    assert.equal(h.fixture.calls.length, 0);
    await page.wait(() => !page.button('send').disabled, 'draft persistence ready before clicking Send');
    page.button('send').click();
    await entered.promise; await delay(60);
    assert.equal(page.button('model-toggle').disabled, true); assert.equal(page.button('send').disabled, true);
    assert.equal(thinkingChoice(page), toggle); assert.equal(page.element('model-details').querySelector('.reasoning-track'), track);
    assert.equal(h.fixture.calls.length, 0, 'a selection receipt alone cannot dispatch the question');
    assert.deepEqual(page.rows('user'), ['unsent']);
    assert.equal(page.element('messages').querySelectorAll('.user-message:not([aria-busy="true"])').length, 0, 'no accepted question during preparation');
    assert.ok(page.element('messages').querySelector('.user-message[aria-busy="true"][data-message-key^="sending:"]'));
    release.resolve(); await page.wait(() => !page.button('model-toggle').disabled && page.button('stop').hidden && page.rows('assistant').length === 1, 'effort synchronized and question answered');
    assert.equal(h.fixture.calls[0]!.reasoningEffort, 'medium');
    assert.equal(page.element('model-picker').hidden, true);
    assert.equal(thinkingChoice(page), toggle); assert.equal(page.element('model-details').querySelector('.reasoning-track'), track);
    assert.equal(toggle.getAttribute('aria-pressed'), 'true'); assert.equal(detached, false, 'projection updates must preserve the endpoint and rail');
  } finally { release.resolve(); }
});


test('image admission preserves drafts while history allows vision to text to vision switching without losing originals',{timeout:30000},async t=>{
  const h=await setup(t,false),facilities=imageFacilities(),refusals:unknown[]=[];
  const page=await h.open({initializeWindow:facilities.initializeWindow,async afterResponse(request,response){
    if(new URL(request.url).pathname==='/bridge/api/session/prompt'){
      const frame=await response.clone().json() as {result?:{ok:boolean;error?:unknown}};if(frame.result&&!frame.result.ok)refusals.push(frame.result.error);
    }
  }});
  pastePicture(page);
  page.edit('KEEP-IMAGE-DRAFT');await page.wait(()=>page.element('image-items').querySelectorAll('.draft-image').length===1&&!page.button('send').disabled,'staged image ready');
  choose(page,'fixture-alternative');await page.wait(()=>page.element('model-toggle').textContent?.includes('备选模型')===true&&!page.button('model-toggle').disabled,'text-only route selected');
  page.button('send').click();await page.wait(()=>page.element('status').classList.contains('error')&&!page.button('model-toggle').disabled,'unsupported picture is formally refused',true);
  const notice=page.element('status').textContent??'';assert.equal(page.input.value,'KEEP-IMAGE-DRAFT');assert.equal(page.element('image-items').querySelectorAll('.draft-image').length,1);assert.equal(h.fixture.calls.length,0);
  const before=await h.host.sessionQuery.readSession(page.sessionId as SessionId);assert.equal(before.events.some(e=>e.type==='user/message'&&e.data.source.kind==='user'),false,'a refused upload receipt is not an accepted question');
  await writeFile(fileURLToPath(new URL('../.artifacts/model-picker/capability-refusal.json',import.meta.url)),JSON.stringify({notice,refusals,adapterCalls:h.fixture.calls.length,formalUserCount:0,draft:page.input.value,imageCount:1},null,2));
  page.button('model-toggle').click();setThinking(page,true);
  await page.wait(()=>thinkingChoice(page).getAttribute('aria-pressed')==='true'&&!page.button('model-toggle').disabled,'same text-only route thinking change confirmed',true);
  assert.match(page.element('status').textContent??'',/当前模型不支持图片/,'changing reasoning on the same model does not invalidate its capability refusal');
  assert.equal(page.input.value,'KEEP-IMAGE-DRAFT');assert.equal(page.element('image-items').querySelectorAll('.draft-image').length,1);
  page.button('model-toggle').click();
  page.button('model-toggle').click();page.button('model-toggle').click();
  assert.match(page.element('status').textContent??'',/当前模型不支持图片/,'opening and closing a menu does not clear the current route refusal');
  choose(page,'fixture-only');await page.wait(()=>page.element('model-toggle').textContent?.includes('主模型')===true&&!page.button('send').disabled,'compatible route restored',true);
  assert.equal(page.element('status').textContent?.includes('当前模型不支持图片'), false, 'a next-send route change retires the old route notice without claiming new image support');
  assert.equal(h.fixture.calls.length,0,'staging a new route does not call a model');
  assert.equal(page.input.value,'KEEP-IMAGE-DRAFT');assert.equal(page.element('image-items').querySelectorAll('.draft-image').length,1);
  choose(page,'fixture-alternative');await page.wait(()=>page.element('model-toggle').textContent?.includes('备选模型')===true,'return to the text-only draft');
  assert.doesNotMatch(page.element('status').textContent??'',/当前模型不支持图片/,'returning to A does not resurrect its dismissed old error');
  assert.equal(h.fixture.calls.length,0);choose(page,'fixture-only');
  await page.wait(()=>page.element('model-toggle').textContent?.includes('主模型')===true&&!page.button('send').disabled,'vision draft reselected');
  page.button('send').click();
  await page.wait(()=>h.fixture.calls.length===1&&page.element('jump-latest').dataset.running==='false'&&page.rows('assistant').includes('fixture-answer-1'),'picture accepted once on compatible model',true);
  assert.equal(page.element('status').textContent?.includes('当前模型不支持图片'),false,'formal application and native image admission retire the old refusal');
  assert.equal(h.fixture.calls[0]!.provider,'fixture-only');assert.equal(h.fixture.calls[0]!.messages.flatMap(m=>m.content).filter(part=>part.type==='image').length,1);assert.equal(page.element('image-items').querySelectorAll('.draft-image').length,0);
  assert.match(notice,/图片|图像/,'a deterministic image capability refusal must tell the user which material/model is incompatible');assert.doesNotMatch(notice,/无法确认|恢复连接/,'a known refusal is not an uncertain network submission');
  const sid=page.sessionId as SessionId;
  const original=(await h.host.sessionQuery.readSession(sid)).events.find(e=>e.type==='user/message'&&e.data.source.kind==='user');
  assert.ok(original&&original.type==='user/message');
  const originals=original.data.content.filter(block=>block.type==='image');assert.equal(originals.length,1);
  let localObservations=0;h.host.localVision.observe=async()=>{++localObservations;throw new Error('local vision must remain unused while disabled');};
  assert.equal(h.host.localVision.state().enabled,false);
  choose(page,'fixture-alternative');
  await page.wait(()=>!page.button('model-toggle').disabled&&(page.element('model-toggle').textContent?.includes('备选模型')===true||page.element('status').classList.contains('error')),'historical-image model selection settled',true);
  assert.match(page.element('model-toggle').textContent??'',/备选模型/,'historical images must not reject selection of a text-only model');
  assert.doesNotMatch(page.element('status').textContent??'',/MODEL_SELECTION_REJECTED/);
  assert.equal(h.fixture.calls.length,1,'model selection does not start a model call');assert.equal(localObservations,0);
  page.edit('13加8是多少');await page.wait(()=>!page.button('send').disabled,'ordinary text followup ready');page.button('send').click();
  await page.wait(()=>h.fixture.calls.length===2&&page.rows('assistant').includes('fixture-answer-2')&&page.button('stop').hidden,'ordinary text after an image completes');
  assert.equal(h.fixture.calls[1]!.provider,'fixture-alternative');
  assert.equal(h.fixture.calls[1]!.messages.flatMap(m=>m.content).filter(part=>part.type==='image').length,0,'text model request excludes original pixels');
  const retained=(await h.host.sessionQuery.readSession(sid)).events.find(e=>e.type==='user/message'&&e.seq===original.seq);
  assert.ok(retained&&retained.type==='user/message');assert.deepEqual(retained.data.content.filter(block=>block.type==='image'),originals,'text projection never edits durable image history');
  choose(page,'fixture-only');await page.wait(()=>!page.button('model-toggle').disabled&&page.element('model-toggle').textContent?.includes('主模型')===true,'vision model selected again');
  assert.equal(h.fixture.calls.length,2,'returning to vision also does not generate');
  page.edit('刚才那张图片里有什么');await page.wait(()=>!page.button('send').disabled,'historical-image question ready');page.button('send').click();
  await page.wait(()=>h.fixture.calls.length===3&&page.rows('assistant').includes('fixture-answer-3')&&page.button('stop').hidden,'original image available after returning to vision');
  assert.equal(h.fixture.calls[2]!.provider,'fixture-only');assert.equal(h.fixture.calls[2]!.messages.flatMap(m=>m.content).filter(part=>part.type==='image').length,1);
  assert.equal(page.sessionId,sid);assert.equal(page.element('messages').querySelectorAll('.user-message .image-thumbnail').length,1);assert.equal(localObservations,0);
});

test('DSH-style picker groups and searches models without losing the live search control', {timeout:30000}, async t=>{
  const h=await setup(t),page=await h.open();page.button('model-toggle').click();
  page.button('model-select').click();
  const panel=page.element('model-picker'),search=panel.querySelector<HTMLInputElement>('input[type=search]')!;
  assert.ok(search);assert.equal(panel.querySelectorAll('.model-group').length,2);assert.equal(panel.querySelectorAll('[aria-checked=true][role=menuitemradio]').length,1);
  search.value='备选';search.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));
  assert.equal(panel.querySelectorAll('[role=menuitemradio]').length,1);assert.match(panel.querySelector('.model-choice')!.textContent!,/备选/);
  assert.equal(panel.querySelector('input[type=search]'),search);assert.equal(panel.querySelectorAll('.model-group-name').length,1);
  search.value='no-such-model';search.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));assert.match(panel.textContent!,/没有匹配/);
  search.value='';search.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));assert.equal(panel.querySelectorAll('.model-group').length,2);
  search.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,isComposing:true}));assert.equal(panel.hidden,false,'IME Escape belongs to the active composition');
  search.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(panel.hidden,true);
});


test('an image send waits through a model confirmation within the existing metadata budget before reporting its actual image refusal', {timeout: 30000}, async t => {
  const h=await setup(t,false),facilities=imageFacilities();
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  let selections=0,prompts=0;
  let refusal: {code?:string;details?:{reason?:string}}|undefined;
  const page=await h.open({initializeWindow:facilities.initializeWindow,async beforeRequest(request){
    const path=new URL(request.url).pathname;
    if(path==='/bridge/api/session/selectModel'){++selections;entered.resolve();await release.promise;}
    if(path==='/bridge/api/session/prompt')++prompts;
  },async afterResponse(request,response){
    if(new URL(request.url).pathname==='/bridge/api/session/prompt'){
      const frame=await response.clone().json() as {result?:{ok:boolean;error?:typeof refusal}};
      if(frame.result&&!frame.result.ok)refusal=frame.result.error;
    }
  }});
  try {
    pastePicture(page);page.edit('这三个武器是必刷的吗');
    await page.wait(()=>page.element('image-items').querySelectorAll('.draft-image').length===1&&!page.button('send').disabled,'image draft ready');
    choose(page,'fixture-alternative');await clickSend(page);await entered.promise;
    // The real Host permits its selected-model metadata lookup to take 15s.
    // Control the HTTP delay, not the product error or admission response.
    await delay(10_200);release.resolve();
    await page.wait(()=>!page.button('model-toggle').disabled,'actual official model confirmation arrives',true);
    await page.wait(()=>page.element('status').classList.contains('error'),'image refusal is visible',true);
    assert.match(page.element('status').textContent??'',/当前模型不支持图片/);
    assert.doesNotMatch(page.element('status').textContent??'',/MODEL_SELECTION_UNCONFIRMED/);
    assert.equal(selections,1);assert.equal(prompts,1);assert.equal(h.fixture.calls.length,0);
    assert.equal(refusal?.code,'session/attachment-invalid');assert.equal(refusal?.details?.reason,'LOCAL_VISION_DISABLED');
    const events=(await h.host.sessionQuery.readSession(page.sessionId as SessionId)).events;
    assert.equal(events.filter(event=>event.type==='user/message'&&event.data.source.kind==='user').length,0);
    assert.equal(events.filter(event=>event.type==='turn/start').length,0,'a refused image cannot start a real turn');
    assert.equal(page.input.value,'这三个武器是必刷的吗');
    assert.equal(page.element('image-items').querySelectorAll('.draft-image').length,1);
  } finally {release.resolve();}
});

for(const withImage of [false,true]) test('a stalled model RPC explains the wait before its receipt, never retries or claims selection; image='+withImage, {timeout: 50000}, async t => {
  const h = await setup(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); let requests = 0;
  const facilities=imageFacilities();
  const page = await h.open({...(withImage?{initializeWindow:facilities.initializeWindow}:{}),async beforeRequest(request) {
    if (new URL(request.url).pathname !== '/bridge/api/session/selectModel') return;
    requests++; entered.resolve(); await release.promise;
  }});
  try {
    if(withImage){pastePicture(page);await page.wait(()=>page.element('image-items').querySelectorAll('.draft-image').length===1,'hard-timeout image staged');}
    page.edit('KEEP-PENDING-DRAFT'); choose(page, 'fixture-alternative');await clickSend(page); await entered.promise;
    await delay(10200);
    assert.equal(page.element('status').classList.contains('error'),false);
    assert.match(page.element('status').textContent!,/正在确认模型设置/);
    assert.equal(h.fixture.calls.length,0);
    await delay(20_000);
    assert.match(page.element('status').textContent!, /MODEL_SELECTION_UNCONFIRMED/);
    assert.equal(page.element('status').classList.contains('error'),true,'the hard failure is not covered by soft waiting feedback');
    assert.doesNotMatch(page.element('status').textContent!,/正在确认模型设置/);
    assert.equal(requests, 1); assert.equal(page.button('send').disabled, true);
    assert.ok(page.element('model-toggle').textContent!.includes('备选模型'));
    assert.equal(page.input.value, 'KEEP-PENDING-DRAFT');
    if(withImage)assert.equal(page.element('image-items').querySelectorAll('.draft-image').length,1);
    release.resolve(); await page.wait(() => !page.button('model-toggle').disabled && page.element('model-toggle').textContent!.includes('备选模型'), 'official selection eventually confirmed', true);
    assert.equal(requests, 1);assert.equal(h.fixture.calls.length,0,'late selection confirmation never revives the failed send');assert.equal(page.input.value,'KEEP-PENDING-DRAFT');
    page.button('send').click();await page.wait(()=>h.fixture.calls.length===1&&page.button('stop').hidden,'explicit retry sends once');assert.equal(requests,1);
    assert.equal(h.fixture.calls[0]!.messages.flatMap(m=>m.content).filter(part=>part.type==='image').length,withImage?1:0);
  } finally {release.resolve();}
});

test('an ordinary model switch still reports a late refusal after its pending notice', {timeout: 50000}, async t => {
  const h = await setup(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const page = await h.open({beforeRequest: async request => {
    if(new URL(request.url).pathname !== '/bridge/api/session/selectModel') return;
    entered.resolve(); await release.promise;
    const frame = await request.clone().json() as {rpcId:string};
    return new Response(JSON.stringify({type:'server-response',rpcId:frame.rpcId,result:{ok:false,error:{code:'session/model-unavailable',message:'PRIVATE_LATE_REFUSAL',details:{}}}}),{headers:{'content-type':'application/json'}});
  }});
  try {
    choose(page, 'fixture-alternative');page.edit('KEEP-LATE-REFUSAL-DRAFT');await clickSend(page); await entered.promise; await delay(10_200);
    assert.equal(page.element('status').classList.contains('error'),false);
    assert.match(page.element('status').textContent!,/正在确认模型设置/);
    await delay(20_000);
    assert.match(page.element('status').textContent!, /MODEL_SELECTION_UNCONFIRMED/);
    release.resolve(); await page.wait(() => !page.button('model-toggle').disabled, 'late refusal retires the pending transaction', true);
    assert.match(page.element('status').textContent!,/MODEL_SELECTION_UNCONFIRMED/,'a timed-out failed send keeps its own error rather than auto-retrying');
    assert.match(page.element('model-toggle').textContent!, /备选模型/); assert.equal(h.fixture.calls.length, 0);assert.equal(page.input.value,'KEEP-LATE-REFUSAL-DRAFT');
    assert.doesNotMatch(page.element('status').textContent!, /PRIVATE_LATE_REFUSAL/);
  } finally {release.resolve();}
});
