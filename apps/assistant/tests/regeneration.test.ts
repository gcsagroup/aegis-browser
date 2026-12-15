import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm';
import { setTimeout as delay } from 'node:timers/promises';
import { startAssistantHost } from '../src/host/host.ts';
import { executeRegeneration } from '../src/host/regeneration.ts';
import { regenerationInputs, regenerationSource } from '../src/regeneration.ts';
import { projectTranscript, answerVersions, type TranscriptEvent } from '../src/client/transcript.ts';
import { FixtureModel } from './support/runtime.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { openAppTestPage } from './support/app-page.ts';

test('official regeneration preserves one question, historical context, answer versions and idempotency', { timeout: 30_000 }, async t => {
  const root = fileURLToPath(new URL('../.artifacts/regeneration-tests/', import.meta.url)); await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-')); const model = new FixtureModel(); let reads = 0;
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    browserContext: { async prepare() { reads++; return { status: 'ready', sources: [{ id: 'A', documentId: 'doc-A', title: '原始页面', url: 'https://example.test/original',
      text: 'ORIGINAL-MATERIAL-ONLY', capturedAt: new Date().toISOString(), truncated: false }] }; } },
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => { try { await page?.close(); } finally { await app.dispose(); await host.fiber.dispose(); assert.ok(resolve(dataRoot).startsWith(resolve(root)+sep)); await rm(dataRoot, { recursive:true, force:true }); } });
  const retryArrived = Promise.withResolvers<void>(), releaseRetry = Promise.withResolvers<void>();
  t.after(() => releaseRetry.resolve());
  let loseReply = true;
  page = await openAppTestPage({ origin: app.origin, token, async beforeRequest(request) {
    if (!loseReply || new URL(request.url).pathname !== '/bridge/answer/retry') return;
    loseReply = false;
    retryArrived.resolve(); await releaseRetry.promise;
    const headers = new Headers(request.headers); headers.set('origin',app.origin);
    const real = await fetch(request, { headers }); assert.equal(real.status,200); await real.text();
    for (let i=0;i<100 && !page?.rows('assistant').includes('fixture-answer-2');i++) await delay(20);
    return Response.json({ kind:'error', text:'模拟响应丢失' },{status:503});
  } });
  await page.wait(() => !!page!.sessionId && page!.element('loading-state').hidden && !page!.button('new').disabled, 'official startup');
  page.edit('比较这个网页的两项信息'); await page.wait(() => !page.button('send').disabled, 'original question ready'); page.button('send').click();
  await page.wait(() => page!.rows('assistant').includes('fixture-answer-1') && page!.button('stop').hidden, 'first answer');
  const resolved = await host.sessionController.resolveAgent(page.sessionId as Parameters<typeof host.sessionController.resolveAgent>[0]); assert.ok('agent' in resolved);
  await resolved.agent.whenIdle();
  await delay(100); assert.equal(page.element('status').textContent,'', 'late carrier failure cannot override formal acceptance');
  using before = await host.sessionQuery.observeSession(resolved.agent.id, { projectionMode: 'none' });
  const end = before.events.findLast(e => e.type === 'turn/end'); assert.equal(end?.type,'turn/end');
  const originalIntent = { actionId: 'retry-action-1', endedTurn: end!.type === 'turn/end' ? end!.data.turn : -1, endSeq: Number(end!.seq) };
  page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();
  await retryArrived.promise;
  const originalAnswer = page.element('messages').querySelector<HTMLElement>('.assistant-turn')!;
  assert.equal(originalAnswer.querySelector<HTMLElement>('.turn-answers')!.hidden, true, 'old version is hidden before network admission');
  assert.match(originalAnswer.querySelector('.turn-progress')?.textContent ?? '', /准备重新回答/);
  assert.equal(originalAnswer.querySelector<HTMLElement>('.answer-actions')!.hidden, true);
  assert.equal(page.rows('user').length, 1);
  releaseRetry.resolve();
  await page.wait(() => page!.rows('assistant').includes('fixture-answer-2') && page!.button('stop').hidden, 'regenerated answer');
  await resolved.agent.whenIdle();
  using after = await host.sessionQuery.observeSession(resolved.agent.id, { projectionMode: 'none' });
  const retries = after.events.flatMap(e => e.type === 'user/message' && regenerationSource(e.data.source) ? [e.data] : []);
  assert.equal(retries.length,1); assert.equal(reads,1, 'regeneration must not acquire another live page');
  assert.ok(JSON.stringify(model.calls[1]?.messages).includes('ORIGINAL-MATERIAL-ONLY'));
  assert.equal(page.rows('user').length,1); assert.equal(page.rows('assistant').length,1);
  assert.equal(page.element('messages').querySelector('.answer-versions span')?.textContent, '2 / 2');
  page.element('messages').querySelector<HTMLButtonElement>('[aria-label="上一版回答"]')!.click();
  assert.deepEqual(page.rows('assistant'), ['fixture-answer-1']);
  page.element('messages').querySelector<HTMLButtonElement>('[aria-label="下一版回答"]')!.click();
  assert.deepEqual(page.rows('assistant'), ['fixture-answer-2']);
  const source = regenerationSource(retries[0]!.source)!;
  const duplicate = await executeRegeneration(host, resolved.agent.id, { ...originalIntent, actionId: source.actionId }, new AbortController().signal);
  assert.equal(duplicate.kind,'success'); await resolved.agent.whenIdle(); assert.equal(model.calls.length,2);
  const stale = await executeRegeneration(host, resolved.agent.id, originalIntent, new AbortController().signal);
  assert.equal(stale.kind,'error'); assert.equal(model.calls.length,2);
  const projected = projectTranscript(after.events as readonly TranscriptEvent[]), versions = answerVersions(projected.rows,new Map());
  assert.equal(versions.groups.size,1); assert.equal(versions.groups.values().next().value?.length,2);
  assert.match(versions.rows.find(r=>r.kind==='turn')?.kind === 'turn' ? (versions.rows.find(r=>r.kind==='turn') as Extract<typeof projected.rows[number],{kind:'turn'}>).evidence.browser?.scopeNote ?? '' : '', /未重新读取/);
});

test('rejected retry restores the original answer and controls without losing its formal version', { timeout: 20_000 }, async t => {
  const root = fileURLToPath(new URL('../.artifacts/regeneration-tests/', import.meta.url)); await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'reject-')), model = new FixtureModel();
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' }, prepare(ctx) {
    ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));
  } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => { await page?.close(); await app.dispose(); await host.fiber.dispose(); assert.ok(resolve(dataRoot).startsWith(resolve(root)+sep)); await rm(dataRoot,{recursive:true,force:true}); });
  page = await openAppTestPage({ origin: app.origin, token, async beforeRequest(request) {
    if (new URL(request.url).pathname === '/bridge/answer/retry') return Response.json({ kind: 'error', text: '受控拒绝' }, { status: 409 });
  } });
  await page.wait(() => !!page!.sessionId && !page!.button('new').disabled, 'startup');
  page.edit('original'); await page.wait(() => !page.button('send').disabled, 'original input ready'); page.button('send').click();
  await page.wait(() => page!.rows('assistant').includes('fixture-answer-1') && page!.button('stop').hidden, 'answer');
  page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();
  await page.wait(() => page!.element('status').textContent === '重新回答未能开始，请重试。', 'rejection', true);
  assert.ok(!page.dom.window.document.body.textContent?.includes('受控拒绝'), '不直接展示未登记的服务端错误');
  assert.equal(page.element('messages').querySelector<HTMLElement>('.turn-answers')!.hidden, false);
  assert.equal(page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.disabled, false);
  assert.deepEqual(page.rows('assistant'), ['fixture-answer-1']); assert.equal(model.calls.length, 1);
});

test('formal completion unlocks a held retry carrier and its late receipt cannot unlock the next action', { timeout: 25_000 }, async t => {
  const root=fileURLToPath(new URL('../.artifacts/regeneration-tests/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'held-receipt-')), model=new FixtureModel();
  const host=await startAssistantHost({dataRoot,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){
    ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));
  }});
  const token=randomBytes(32).toString('hex'),app=await listenAssistantApp(host,token);
  const firstAccepted=Promise.withResolvers<void>(), releaseFirstReceipt=Promise.withResolvers<void>();
  const firstReturned=Promise.withResolvers<void>(), secondArrived=Promise.withResolvers<void>(), releaseSecondAdmission=Promise.withResolvers<void>();
  let page:Awaited<ReturnType<typeof openAppTestPage>>|undefined, requests=0;
  t.after(async()=>{
    releaseFirstReceipt.resolve();releaseSecondAdmission.resolve();
    await page?.close();await app.dispose();await host.fiber.dispose();
    assert.ok(resolve(dataRoot).startsWith(resolve(root)+sep));await rm(dataRoot,{recursive:true,force:true});
  });
  page=await openAppTestPage({origin:app.origin,token,async beforeRequest(request){
    if(new URL(request.url).pathname!=='/bridge/answer/retry')return;
    const sequence=++requests;
    if(sequence===2){secondArrived.resolve();await releaseSecondAdmission.promise;}
    const headers=new Headers(request.headers);headers.set('origin',app.origin);
    const actual=await fetch(request,{headers}),body=await actual.text();assert.equal(actual.status,200);
    if(sequence===1){firstAccepted.resolve();await releaseFirstReceipt.promise;firstReturned.resolve();}
    return new Response(body,{status:actual.status,headers:actual.headers});
  }});
  await page.wait(()=>!!page!.sessionId&&!page!.button('new').disabled,'startup');
  page.edit('held receipt original');await page.wait(()=>!page.button('send').disabled,'held receipt input ready');page.button('send').click();
  await page.wait(()=>page!.rows('assistant').includes('fixture-answer-1')&&page!.button('stop').hidden,'first answer');
  page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();await firstAccepted.promise;
  await page.wait(()=>page!.rows('assistant').includes('fixture-answer-2')&&page!.button('stop').hidden,'formal retry completed while HTTP receipt stays held');
  page.edit('keep this draft');
  await page.wait(()=>!page!.button('send').disabled&&!page!.button('model-toggle').disabled,'formal facts release the first carrier wait');
  const retry=page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!;assert.equal(retry.disabled,false);
  retry.click();await secondArrived.promise;
  assert.equal(page.button('send').disabled,true);assert.equal(page.button('model-toggle').disabled,true);
  assert.equal(page.element('messages').querySelector<HTMLElement>('.turn-answers')!.hidden,true);
  releaseFirstReceipt.resolve();await firstReturned.promise;await delay(60);
  assert.equal(page.button('send').disabled,true,'an older carrier finally cannot release the newer pending action');
  assert.equal(page.button('model-toggle').disabled,true);
  assert.equal(page.input.value,'keep this draft');assert.equal(model.calls.length,2,'the second action has not reached Host admission');
  releaseSecondAdmission.resolve();
  await page.wait(()=>page!.rows('assistant').includes('fixture-answer-3')&&page!.button('stop').hidden&&!page!.button('send').disabled,'second retry completes normally');
  assert.equal(page.rows('user').length,1);assert.equal(page.rows('assistant').length,1);assert.equal(model.calls.length,3);
  assert.equal(page.element('messages').querySelector('.answer-versions span')?.textContent,'3 / 3');
});

test('failure before message admission can retry, and a duplicate during the claimed pre-step is accepted once', { timeout: 20_000 }, async t => {
  const root = fileURLToPath(new URL('../.artifacts/regeneration-tests/',import.meta.url)); await mkdir(root,{recursive:true});
  const dataRoot = await mkdtemp(join(root,'pre-step-')); const model=new FixtureModel();
  const entered=Promise.withResolvers<void>(), release=Promise.withResolvers<void>();
  const host=await startAssistantHost({dataRoot,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){
    ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));
    ctx.on('agent/created',({agent})=>{agent.ctx.on('agent/pre-step',async(step,next)=>{
      if(step.messages.some(message=>message.source.kind==='user')) throw new Error('controlled preparation failure');
      if(step.messages.some(message=>regenerationSource(message.source))){entered.resolve();await release.promise;}
      return next();
    });return undefined;});
  }});
  t.after(async()=>{release.resolve();await host.fiber.dispose();assert.ok(resolve(dataRoot).startsWith(resolve(root)+sep));await rm(dataRoot,{recursive:true,force:true});});
  const {sessionId}=await host.sessionController.create({}), resolved=await host.sessionController.resolveAgent(sessionId);assert.ok('agent'in resolved);
  resolved.agent.followup(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'ORIGINAL-FAILED-QUESTION'}]}));await resolved.agent.whenIdle();
  using before=await host.sessionQuery.observeSession(sessionId,{projectionMode:'none'});
  assert.equal(before.events.some(e=>e.type==='user/message'&&e.data.source.kind==='user'),false);
  const end=before.events.findLast(e=>e.type==='turn/end');assert.ok(end?.type==='turn/end');
  const intent={actionId:'pre-step-retry',endedTurn:end.data.turn,endSeq:Number(end.seq)};
  assert.equal((await executeRegeneration(host,sessionId,intent,new AbortController().signal)).kind,'success');
  await entered.promise;
  using claimed = await host.sessionQuery.observeSession(sessionId, { projectionMode: 'none' });
  assert.equal(claimed.events.some(event => event.type === 'user/message' && regenerationSource(event.data.source)), false,
    'the gate is before the regenerated message and first model token are admitted');
  assert.equal(model.calls.length, 0);
  const projected = projectTranscript(claimed.events as readonly TranscriptEvent[]);
  const versions = answerVersions(projected.rows, new Map());
  const placeholder = versions.rows.find(row => row.kind === 'turn' && row.rootTurn === intent.endedTurn);
  assert.ok(placeholder?.kind === 'turn');
  assert.notEqual(placeholder.turn, intent.endedTurn);
  assert.equal(placeholder.ended, false); assert.deepEqual(placeholder.answers, []);
  assert.equal(versions.groups.get(intent.endedTurn)?.length, 2, 'the empty new version replaces the displayed old version without deleting it');
  assert.equal(versions.rows.filter(row => row.kind === 'user').length, 1);
  assert.equal((await executeRegeneration(host,sessionId,intent,new AbortController().signal)).kind,'success');
  release.resolve();await resolved.agent.whenIdle();assert.equal(model.calls.length,1);
  assert.ok(JSON.stringify(model.calls[0]?.messages).includes('ORIGINAL-FAILED-QUESTION'));
});

test('graceful Host disposal durably cancels pending regeneration instead of silently resuming it', { timeout: 25_000 }, async t=>{
  const root=fileURLToPath(new URL('../.artifacts/regeneration-tests/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'cold-'));const models:FixtureModel[]=[];
  const start=async()=>{const model=new FixtureModel();models.push(model);return startAssistantHost({dataRoot,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});};
  let host=await start();
  t.after(async()=>{await host.fiber.dispose();assert.ok(resolve(dataRoot).startsWith(resolve(root)+sep));await rm(dataRoot,{recursive:true,force:true});});
  const {sessionId}=await host.sessionController.create({});let resolved=await host.sessionController.resolveAgent(sessionId);assert.ok('agent'in resolved);
  resolved.agent.followup(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'COLD-ORIGINAL'}]}));await resolved.agent.whenIdle();
  using before=await host.sessionQuery.observeSession(sessionId,{projectionMode:'none'});const end=before.events.findLast(e=>e.type==='turn/end');assert.ok(end?.type==='turn/end');
  const original=before.events.find(e=>e.type==='user/message'&&e.data.source.kind==='user');assert.ok(original?.type==='user/message');
  const intent={actionId:'durable-pending-retry',endedTurn:end.data.turn,endSeq:Number(end.seq)};
  const pending=createUserMessage({source:{kind:'aegis-regeneration',actionId:intent.actionId,commandId:'test-original-command',rootTurn:end.data.turn,
    parentTurn:end.data.turn,parentEndSeq:Number(end.seq),originalMessageId:original.data.id},content:[{type:'text',text:'COLD-ORIGINAL'}]});
  resolved.agent.send(pending,'next-turn',false);assert.equal(resolved.agent.inbox.nextTurn.length,1);
  await host.sessionPersistence.flush();await host.fiber.dispose();
  host=await start();resolved=await host.sessionController.resolveAgent(sessionId);assert.ok('agent'in resolved);
  assert.equal(resolved.agent.inbox.nextTurn.length,0);assert.equal(models[1]!.calls.length,0);
  using after=await host.sessionQuery.observeSession(sessionId,{projectionMode:'none'});
  assert.equal(regenerationInputs(after.events).canceled.has(pending.id),true,
    'normal published-Agent teardown records a canceled inbox splice after the earlier flush');
  assert.equal((await executeRegeneration(host,sessionId,intent,new AbortController().signal)).kind,'error');
  assert.equal(models[1]!.calls.length,0,'a formally canceled action must not be resurrected');
});

test('a flushed pending regeneration survives abrupt process termination with one identity and execution', { timeout: 30_000 }, async t => {
  const root=fileURLToPath(new URL('../.artifacts/regeneration-tests/',import.meta.url));await mkdir(root,{recursive:true});
  const dataRoot=await mkdtemp(join(root,'crash-'));
  const worker = spawn(process.execPath, [fileURLToPath(new URL('./support/regeneration-crash-worker.js', import.meta.url)), dataRoot], {
    windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined, diagnostic = '';
  worker.stderr?.on('data', chunk => { diagnostic = (diagnostic + String(chunk)).slice(-8192); });
  t.after(async () => {
    if (worker.pid && worker.exitCode === null && worker.signalCode === null) {
      const exited = once(worker, 'exit', { signal: AbortSignal.timeout(5000) }); worker.kill('SIGKILL'); await exited;
    }
    await host?.fiber.dispose();
    assert.ok(resolve(dataRoot).startsWith(resolve(root)+sep)); await rm(dataRoot,{recursive:true,force:true});
  });
  type Ready = { kind: 'pending-flushed'; sessionId: string; pendingId: string;
    intent: { actionId: string; endedTurn: number; endSeq: number }; inboxCount: number; calls: number };
  const ready = await new Promise<Ready>((resolveReady, reject) => {
    const cleanup = () => { clearTimeout(timer); worker.off('message', message); worker.off('error', failed); worker.off('exit', exited); };
    const failed = (error: Error) => { cleanup(); reject(error); };
    const exited = (code: number | null) => failed(new Error(`Crash fixture exited before flush (${code}): ${diagnostic}`));
    const message = (value: unknown) => {
      if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'pending-flushed') return;
      cleanup(); resolveReady(value as Ready);
    };
    const timer = setTimeout(() => failed(new Error(`Crash fixture did not flush: ${diagnostic}`)), 12_000);
    worker.on('message', message); worker.once('error', failed); worker.once('exit', exited);
  });
  assert.equal(ready.inboxCount,1);assert.equal(ready.calls,1,'the original controlled answer completed before the pending action was flushed');
  const terminated = once(worker, 'exit', { signal: AbortSignal.timeout(5000) });
  assert.equal(worker.kill('SIGKILL'),true);await terminated;
  // No Host/fiber disposer ran in the worker, so the flushed queue has no canceled splice.
  const model=new FixtureModel();
  host=await startAssistantHost({dataRoot,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  const sessionId=ready.sessionId as Parameters<typeof host.sessionController.resolveAgent>[0];
  const resolved=await host.sessionController.resolveAgent(sessionId);assert.ok('agent'in resolved);
  assert.deepEqual(resolved.agent.inbox.nextTurn.map(message=>message.id),[ready.pendingId]);assert.equal(model.calls.length,0);
  assert.equal((await executeRegeneration(host,sessionId,ready.intent,new AbortController().signal)).kind,'success');await resolved.agent.whenIdle();
  assert.equal(model.calls.length,1);assert.equal(resolved.agent.inbox.nextTurn.length,0);
  using after=await host.sessionQuery.observeSession(sessionId,{projectionMode:'none'});
  assert.equal(after.events.filter(event=>event.type==='user/message'&&regenerationSource(event.data.source)?.actionId===ready.intent.actionId).length,1);
  assert.equal((await executeRegeneration(host,sessionId,ready.intent,new AbortController().signal)).kind,'success');assert.equal(model.calls.length,1);
});

test('regenerating after a steer during regeneration targets the new tail question',{timeout:30000},async t=>{
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  class Model extends FixtureModel{
    override async *stream(options:Parameters<FixtureModel['stream']>[0]):ReturnType<FixtureModel['stream']>{
      this.calls.push(options);
      if(this.calls.length===2){
        const stopped=Promise.withResolvers<never>(),abort=()=>stopped.reject(options.signal?.reason);options.signal?.addEventListener('abort',abort,{once:true});entered.resolve();
        try{options.signal?.throwIfAborted();await Promise.race([release.promise,stopped.promise]);}finally{options.signal?.removeEventListener('abort',abort);}
        yield {type:'block-start',index:0,blockType:'text'};yield {type:'block-end',index:0,block:{type:'text',text:'REGENERATED ORIGINAL'}};
        yield {type:'block-start',index:1,blockType:'tool-call'};yield {type:'block-end',index:1,block:{type:'tool-call',id:ToolCallId('owner-search'),name:'web_search',arguments:JSON.stringify({query:'public cache'})}};yield {type:'finish',reason:{kind:'tool-calls'}};return;
      }
      yield {type:'block-start',index:0,blockType:'text'};yield {type:'block-end',index:0,block:{type:'text',text:'OWNER-ANSWER-'+this.calls.length}};yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  const base=fileURLToPath(new URL('../.artifacts/regeneration-tests/',import.meta.url));await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'steer-')),model=new Model();
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'owner-only',model:'fixture'},search:{id:'exa-mcp',async search(request){return {provider:'exa-mcp',query:request.query,retrievedAt:new Date().toISOString(),sources:[],truncated:false};}},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['owner-only'],model));}});
  const app=await listenAssistantApp(host,'3'.repeat(64)),page=await openAppTestPage({origin:app.origin,token:'3'.repeat(64)});
  t.after(async()=>{release.resolve();await page.close();await app.dispose();await host.fiber.dispose();assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await page.wait(()=>!!page.sessionId&&!page.input.disabled,'owner ready');page.edit('原问题：缓存');await page.wait(()=>!page.button('send').disabled,'owner send');page.button('send').click();await page.wait(()=>page.rows('assistant').includes('OWNER-ANSWER-1')&&page.button('stop').hidden,'owner first answer');
  page.element('messages').querySelector<HTMLButtonElement>('.retry-answer')!.click();await entered.promise;
  page.edit('新问题：Cookie');await page.wait(()=>!page.button('send').disabled,'owner steer ready');page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));await page.wait(()=>page.input.value==='','owner steer accepted');release.resolve();
  await page.wait(()=>page.rows('assistant').includes('OWNER-ANSWER-3')&&page.button('stop').hidden,'owner tail answered');
  const id=page.sessionId as Parameters<typeof host.sessionController.resolveAgent>[0];using before=await host.sessionQuery.observeSession(id,{projectionMode:'none'});const question=before.events.find(event=>event.type==='user/message'&&event.data.source.kind==='user'&&event.data.content.some(block=>block.type==='text'&&block.text==='新问题：Cookie'));assert.ok(question?.type==='user/message');
  const retries=[...page.element('messages').querySelectorAll<HTMLButtonElement>('.retry-answer')].filter(button=>!button.hidden);assert.equal(retries.length,1);retries[0]!.click();await page.wait(()=>page.rows('assistant').includes('OWNER-ANSWER-4')&&page.button('stop').hidden,'owner tail regenerated');
  const requested=model.calls.at(-1)!.messages.findLast(message=>regenerationSource(message.source));assert.ok(requested);assert.equal(regenerationSource(requested.source)?.originalMessageId,question.data.id,'the backend must regenerate the new question, not the earlier regeneration root');assert.ok(requested.content.some(block=>block.type==='text'&&block.text==='新问题：Cookie'));
});
