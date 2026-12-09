import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type {GenerateOptions,StreamChunk} from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { InterjectionModel } from './support/interjection-model.ts';
import { openAppTestPage } from './support/app-page.ts';

for(const stopBeforeClaim of [false,true])test(`a local immediate guide does not become a temporary queue card while sampler cleanup waits: stop=${stopBeforeClaim}`,{timeout:30000},async t=>{
  const cleanupEntered=Promise.withResolvers<void>(),cleanupRelease=Promise.withResolvers<void>();
  class CleanupModel extends InterjectionModel {
    override async *stream(options:GenerateOptions):AsyncIterable<StreamChunk>{
      try{yield* super.stream(options);}finally{
        if(this.calls.length===1&&options.signal?.aborted){cleanupEntered.resolve();await cleanupRelease.promise;}
      }
    }
  }
  const base=fileURLToPath(new URL('../../.artifacts/steering-dock-20261207/',import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'home-')),model=new CleanupModel();
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,
    model:{provider:'steering-dock',model:'interjection'},prepare(ctx){ctx.inject(['llm'],child=>{child.llm.registerAdapter(['steering-dock'],model);});}});
  let cancelAccepted=false;
  const token=randomBytes(32).toString('hex'),app=await listenAssistantApp(host,token),page=await openAppTestPage({origin:app.origin,token,
    async afterResponse(request,response){
      if(new URL(request.url).pathname==='/bridge/api/session/cancel'){
        const frame=await response.clone().json()as{result?:{ok?:boolean}};cancelAccepted=response.ok&&frame.result?.ok===true;
      }
    }});
  t.after(async()=>{cleanupRelease.resolve();model.release.resolve();await page.close();await app.dispose();await host.fiber.dispose();
    assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await page.wait(()=>!!page.sessionId&&!page.button('new').disabled,'steering initial conversation');
  const sid=page.sessionId as SessionId,text='不对，改成一句话。';
  page.edit('先给我讲讲这个');await page.wait(()=>!page.button('send').disabled,'first send');page.button('send').click();await model.entered.promise;
  await page.wait(()=>page.input.value===''&&!page.button('stop').hidden,'first accepted');
  const frames:string[]=[];
  const observer=new page.dom.window.MutationObserver(()=>{
    const section=page.element('input-delivery');if(!section.hidden)for(const row of section.querySelectorAll('.input-pending-row'))
      if(row.textContent?.includes(text))frames.push(row.textContent);
  });
  observer.observe(page.element('input-delivery'),{attributes:true,childList:true,subtree:true});t.after(()=>observer.disconnect());
  page.edit(text);await page.wait(()=>!page.button('send').disabled,'guide send');page.button('send').click();await cleanupEntered.promise;
  await page.wait(()=>page.input.value==='','guide accepted before old sampler cleanup');
  const agent=await host.sessionController.resolveAgent(sid);assert.ok('agent'in agent);
  assert.ok(agent.agent.inbox.nextStep.some(item=>item.content.some(part=>part.type==='text'&&part.text===text)),'the guide is still genuinely pending, not already claimed');
  await new Promise<void>(resolve=>page.dom.window.requestAnimationFrame(()=>page.dom.window.requestAnimationFrame(()=>resolve())));
  t.diagnostic(`guideInFormalTranscriptBeforeClaim=${page.rows('user').includes(text)}`);
  assert.equal(page.element('input-delivery').hidden,true,'an accepted immediate guide must not flash as a queue card');
  assert.deepEqual(frames,[],'no rendered pending-card frame may precede the immediate guide claim');
  if(stopBeforeClaim){
    page.button('stop').click();
    await page.wait(()=>cancelAccepted,'official Stop accepted before releasing sampler cleanup');
  }
  cleanupRelease.resolve();
  if(stopBeforeClaim){
    await page.wait(()=>page.button('stop').hidden&&page.element('input-delivery').textContent!.includes(text),'Stop exposes the still-pending accepted guide');
    assert.equal(page.element('input-delivery').hidden,false);
    assert.match(page.element('input-delivery').textContent!,/等待继续/);
  }else{
    await page.wait(()=>page.rows('assistant').some(row=>row?.includes('interjection answer 2'))&&page.button('stop').hidden,'guide answer finishes');
    assert.equal(page.rows('user').filter(row=>row===text).length,1);
    assert.equal(page.element('input-delivery').hidden,true);
    assert.deepEqual(frames,[],'late projection notifications must not flash the accepted guide before claim');
  }
});

for (const gesture of ['button', 'enter'] as const) test(`default busy ${gesture} admits the correction and interrupts only the old sampler`, { timeout: 25000 }, async t => {
  const base = fileURLToPath(new URL('../../.artifacts/interjection-repair-20261125/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'home-')), model = new InterjectionModel(true);
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'interjection-now', model: 'interjection'},
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['interjection-now'], model));}});
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  const page = await openAppTestPage({origin: app.origin, token});
  t.after(async () => {model.release.resolve(); model.secondRelease.resolve(); await page.close(); await app.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'initial conversation');
  const sid = page.sessionId as SessionId;
  page.edit('first task'); await page.wait(() => !page.button('send').disabled, 'first task ready'); page.button('send').click(); await model.entered.promise;
  await page.wait(() => !page.button('stop').hidden && page.input.value === '', 'held model request');
  page.edit('corrected direction'); await page.wait(() => !page.button('send').disabled, 'correction ready');
  assert.equal(page.element('input-delivery-mode'),null);
  assert.equal(page.button('stop').hidden, true, 'a draft uses Send as the primary action');
  assert.equal(page.element('input-delivery').querySelector('.input-pending-row'), null, 'drafts are not accepted messages');
  assert.doesNotMatch(page.element('input-delivery').textContent!, /停止|撤回/);
  assert.equal(page.button('send').ariaLabel, '立即引导');
  if (gesture === 'button') page.button('send').click();
  else page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
  await page.wait(() => page.input.value === '' && page.rows('user').includes('corrected direction') && model.calls.length === 2, 'official correction claimed by the new sampler');
  assert.equal(model.cancelled, 1, 'the admitted guide interrupts sampling, not the whole turn');
  assert.equal(page.button('stop').hidden, false, 'the new held sampler still belongs to the running task');
  model.secondRelease.resolve();
  await page.wait(() => page.rows('assistant').includes('interjection answer 2') && page.button('stop').hidden, 'guided answer completes');
  assert.deepEqual(page.rows('assistant'), ['interjection answer 2'], 'the old sampler produced no visible prefix, so no answer may be invented');
  assert.equal(page.input.value, ''); assert.equal(model.calls.length, 2);
  const events = (await host.sessionQuery.readSession(sid)).events;
  const corrections = events.filter(e => e.type === 'user/message' && e.data.source.kind === 'user'
    && e.data.content.some(part => part.type === 'text' && part.text === 'corrected direction'));
  assert.equal(corrections.length, 1);
  const acceptedRPCs = events.flatMap(e => e.type === 'user/message' && e.data.source.kind === 'user' && 'rpcId' in e.data.source ? [e.data.source.rpcId] : []);
  assert.equal(acceptedRPCs.length, 2); assert.equal(new Set(acceptedRPCs).size, 2);
  assert.deepEqual(events.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind), ['completed']);
  assert.deepEqual(events.filter(e => e.type === 'step/start').map(e => e.data.turn), [1, 1]);
});

test('the real composer guides immediately while explicit official queueing preserves Stop, animations and cold history', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../../.artifacts/restart-recovery-20261115/interjection-ui/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'home-')), model = new InterjectionModel(true);
  const host = await startAssistantHost({ dataRoot: root, skills: false, contextualTitles: false,
    model: { provider: 'interjection-ui', model: 'interjection' },
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['interjection-ui'], model)); } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  const arrivals: string[] = [];
  const page = await openAppTestPage({ origin: app.origin, token, initializeWindow(window) {
    Object.defineProperty(window, 'matchMedia', { value: () => ({ matches: false }) });
    Object.defineProperty(window.HTMLElement.prototype, 'animate', { value(this: HTMLElement) { arrivals.push(this.textContent ?? ''); } });
  } });
  const pages = [page];
  t.after(async () => { model.release.resolve(); model.secondRelease.resolve(); for (const opened of pages) await opened.close(); await app.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
  await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'initial conversation');
  const sid = page.sessionId as SessionId;
  const pendingFrames: string[] = [];
  const deliveryObserver = new page.dom.window.MutationObserver(() => {
    const section = page.element('input-delivery');
    if (!section.hidden) for (const row of section.querySelectorAll('.input-pending-row')) pendingFrames.push(row.textContent ?? '');
  });
  deliveryObserver.observe(page.element('input-delivery'), { attributes: true, childList: true, subtree: true });
  t.after(() => deliveryObserver.disconnect());
  assert.equal(page.element('input-delivery').hidden, true);
  page.edit('first task'); await page.wait(() => !page.button('send').disabled, 'first input'); page.button('send').click();
  await model.entered.promise; await page.wait(() => !page.button('stop').hidden && page.input.value === ''
    && page.element('input-delivery').hidden && page.rows('user').includes('first task'), 'active first task and visible official question');
  assert.equal(page.element('input-delivery').hidden, true);
  assert.ok(!pendingFrames.some(text => text.includes('first task')),
    'an ordinary send must not flash above the composer as a next-turn interjection');
  assert.deepEqual(arrivals, ['first task'], 'a new accepted question gets a single entrance');
  page.edit('supplement this task'); await page.wait(() => !page.button('send').hidden && !page.button('send').disabled, 'step composer');
  assert.equal(page.element('input-delivery-mode'),null,'busy drafts use one immediate guide action');
  assert.equal(page.element('input-delivery').querySelector('#input-delivery-hint'), null, 'no execution notice while editing a draft');
  assert.equal(page.button('stop').hidden, true);
  assert.equal(page.button('send').ariaLabel, '立即引导');page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));
  await page.wait(() => page.input.value === '' && page.rows('user').includes('supplement this task') && model.calls.length === 2, 'official guide claimed before held second sampling');
  assert.equal(model.cancelled, 1); assert.equal(page.button('stop').hidden, false);
  // Queue remains an official API capability, not a hidden modifier on Send.
  await host.sessionController.prompt({sessionId: sid, requestId: randomUUID() as SessionRequestId, mode: 'queue',
    content: [{type: 'text', text: 'a separate next task'}]}, AbortSignal.timeout(5000));
  await page.wait(() => page.element('input-delivery').textContent!.includes('a separate next task'), 'explicit official next-turn receipt');
  assert.equal(model.cancelled, 1); assert.equal(model.calls.length, 2);
  assert.deepEqual(page.rows('user'), ['first task', 'supplement this task'], 'a queued API message is not a claimed user before the current turn ends');
  model.secondRelease.resolve();
  await page.wait(() => page.rows('assistant').some(text => text?.includes('interjection answer 3')) && page.button('stop').hidden, 'both delivery windows complete');
  assert.equal(page.element('input-delivery').hidden, true);
  assert.equal(model.calls.length, 3); assert.equal(model.cancelled, 1);
  assert.deepEqual(page.rows('user'), ['first task', 'supplement this task', 'a separate next task']);
  assert.deepEqual(arrivals, ['first task', 'supplement this task', 'a separate next task'],
    'stream updates and final receipts must not replay existing question animations');
  const storage = page.storage(); await page.close();
  const reopenedArrivals: string[] = [];
  const restored = await openAppTestPage({ origin: app.origin, token, storage, initializeWindow(window) {
    Object.defineProperty(window, 'matchMedia', { value: () => ({ matches: false }) });
    Object.defineProperty(window.HTMLElement.prototype, 'animate', { value(this: HTMLElement) { reopenedArrivals.push(this.textContent ?? ''); } });
  } });
  pages.push(restored);
  await restored.wait(() => restored.rows('user').length === 3, 'durable history restored without entrance');
  assert.deepEqual(reopenedArrivals, [], 'loading historical questions must not replay send feedback');
  const events = (await host.sessionQuery.readSession(sid)).events;
  const rpcs = events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user' && 'rpcId' in event.data.source ? [event.data.source.rpcId] : []);
  assert.equal(rpcs.length, 3); assert.equal(new Set(rpcs).size, 3);
  assert.deepEqual(events.filter(event => event.type === 'step/start').map(event => event.data.turn), [1, 1, 2]);
});

test('Escape leaves a busy answer running; the stop button retains the unsent draft', { timeout: 25000 }, async t => {
  const base = fileURLToPath(new URL('../../.artifacts/composer-feedback-20261125/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'stop-home-')), model = new InterjectionModel();
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'interjection-stop', model: 'interjection'},
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['interjection-stop'], model));}});
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token), page = await openAppTestPage({origin: app.origin, token});
  t.after(async () => {model.release.resolve(); await page.close(); await app.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'stop initial conversation');
  const sid = page.sessionId as SessionId;
  page.edit('first task'); await page.wait(() => !page.button('send').disabled, 'stop task ready'); page.button('send').click(); await model.entered.promise;
  await page.wait(() => page.input.value === '' && !page.button('stop').hidden, 'stop task admitted');
  page.edit('unsent correction');
  const escape = () => page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  escape(); assert.equal(model.cancelled, 0, 'one Escape does not accidentally stop a task');
  escape(); await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(model.cancelled, 0, 'Escape does not issue a stop command');
  page.button('more').click();
  assert.equal(page.button('stop-current-task').hidden, false);
  page.button('stop-current-task').click(); await page.wait(() => model.cancelled === 1 && page.button('stop').hidden, 'stop button stops');
  assert.equal(page.input.value, 'unsent correction'); assert.equal(model.calls.length, 1);
  const events = (await host.sessionQuery.readSession(sid)).events;
  assert.equal(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 1);
  assert.deepEqual(events.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind), ['aborted']);
});

test('an Escape from the previous turn cannot stop a queued turn after automatic handoff', { timeout: 25000 }, async t => {
  const base = fileURLToPath(new URL('../../.artifacts/composer-feedback-20261125/', import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'handoff-home-')), model = new InterjectionModel(true);
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'interjection-handoff', model: 'interjection'},
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['interjection-handoff'], model));}});
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token), page = await openAppTestPage({origin: app.origin, token});
  t.after(async () => {model.release.resolve(); model.secondRelease.resolve(); await page.close(); await app.dispose(); await host.fiber.dispose();
    assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'handoff initial conversation');
  page.edit('first task'); await page.wait(() => !page.button('send').disabled, 'handoff first ready'); page.button('send').click(); await model.entered.promise;
  await page.wait(() => page.input.value === '' && !page.button('stop').hidden, 'handoff first admitted');
  // The new composer has no queue modifier; this control exercises the unchanged public queue API.
  await host.sessionController.prompt({sessionId: page.sessionId as SessionId, requestId: randomUUID() as SessionRequestId, mode: 'queue',
    content: [{type: 'text', text: 'queued task'}]}, AbortSignal.timeout(5000));
  await page.wait(() => page.input.value === '' && page.element('input-delivery').textContent!.includes('queued task'), 'handoff official queue admitted');
  assert.equal(page.input.placeholder, 'Ctrl+Enter 立即引导待处理消息');
  assert.doesNotMatch(page.input.placeholder, /将排队消息交给下一步处理/, 'the hint must not promise the retired step-boundary behavior');
  // Pin only the UI gesture clock: scheduling of the official queued turn
  // must not make the cross-turn race pass merely by taking over a second.
  const gestureAt = page.dom.window.Date.now(); page.dom.window.Date.now = () => gestureAt;
  const escape = () => page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  escape(); model.release.resolve(); await model.secondEntered.promise;
  await page.wait(() => page.rows('user').includes('queued task') && !page.button('stop').hidden && !page.button('stop').disabled, 'next turn started');
  escape();
  // Cancellation is an HTTP command; allow it to reach the held provider
  // before releasing that provider (which would otherwise hide a late stop).
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(model.cancelled, 0, 'the earlier turn must not arm a stop for this turn');
  model.secondRelease.resolve();
  await page.wait(() => page.button('stop').hidden, 'handoff second ends');
  assert.equal(model.cancelled, 0, 'two Escapes on different official turns are not one stop gesture');
  assert.deepEqual(page.rows('assistant'), ['interjection answer 1', 'interjection answer 2']);
});
