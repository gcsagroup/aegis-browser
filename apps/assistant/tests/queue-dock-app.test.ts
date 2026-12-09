import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {InterjectionModel} from './support/interjection-model.ts';
import {openAppTestPage} from './support/app-page.ts';
import type {DshWindow} from '@deepseek-ai/dsh-client-modules/client';
import type {ISessions, SessionBinding} from '@deepseek-ai/dsh-api-session-controller/client';

/** Observe the actual page service, not another Client or view. */
function observeSessions(window: Awaited<ReturnType<typeof openAppTestPage>>['dom']['window'], observe: (sessions: ISessions) => void) {
  type Facade = NonNullable<DshWindow['__ModuleLoader__']>;
  let facade: Facade | undefined;
  Object.defineProperty(window, '__ModuleLoader__', {configurable: true, get: () => facade, set(value: Facade) {
    facade = new Proxy(value, {get(target, property) {
      if (property !== 'create') {const member: unknown = Reflect.get(target, property, target); return typeof member === 'function' ? member.bind(target) : member;}
      const create = target.create;
      return (...args: Parameters<typeof create>) => {
        const modules = create.apply(target, args), entries = modules.entries, start = entries.start;
        entries.start = (...startArgs: Parameters<typeof start>) => {
          startArgs[0].ctx.inject(['sessions'], context => {const service = context.get('sessions') as ISessions | undefined; if (service) observe(service);});
          return start.apply(entries, startArgs);
        };
        return modules;
      };
    }});
  }});
}
async function queue(owner: SessionBinding, text: string) {
  const submission = owner.session.beginSubmission({mode: 'queue', text, attachments: []});
  assert.equal((await owner.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
  return submission.requestId;
}

test('DSH queue edits and removes leave sampling live, while explicit steering interrupts only sampling in the same turn', {timeout:30_000},async t=>{
  const base=fileURLToPath(new URL('../../.artifacts/queue-dock-20261125/',import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'profile-')),model=new InterjectionModel(true);
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'queue-dock',model:'interjection'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['queue-dock'],model));}});
  let sessions: ISessions | undefined, reference: ReturnType<ISessions['retain']> | undefined;
  const token=randomBytes(32).toString('hex'),app=await listenAssistantApp(host,token),page=await openAppTestPage({origin:app.origin,token,
    initializeWindow(window){observeSessions(window,value=>{sessions=value;});}});
  t.after(async()=>{model.release.resolve();model.secondRelease.resolve();reference?.release();await page.close();await app.dispose();await host.fiber.dispose();
    assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await page.wait(()=>!!page.sessionId&&!page.input.disabled,'queue dock ready');const sid=page.sessionId as SessionId;
  const send=async(text:string)=>{page.edit(text);await page.wait(()=>!page.button('send').disabled,'draft ready');page.button('send').click();await page.wait(()=>page.input.value==='','accepted');};
  await send('first task');await model.entered.promise;
  assert.ok(sessions);await page.wait(()=>!!sessions?.list.getSnapshot().byId[sid],'same queue page knows the Session');
  reference=sessions.retain(sid,{source:'assistantView'});const owner=await reference.ready;
  page.edit('draft only');assert.equal(page.element('input-delivery').hidden,true,'a draft alone never creates a pending-message panel');
  assert.equal(page.button('stop').hidden,true);assert.equal(page.button('send').hidden,false);
  page.edit('');
  const requestIds=[];for(const text of ['queued original','queued remove','queued last'])requestIds.push(await queue(owner,text));
  const eventsBefore=(await host.sessionQuery.readSession(sid)).events;
  const pendingIds=requestIds.map(requestId=>{
    const item=eventsBefore.flatMap(event=>event.type==='agent/inbox/spliced'&&event.data.target==='next-turn'?event.data.inserted:[])
      .find(message=>message.source.kind==='user'&&'rpcId'in message.source&&message.source.rpcId===requestId);assert.ok(item);
    assert.equal(eventsBefore.some(event=>event.type==='user/message'&&event.data.id===item.id),false);return item.id;
  });
  const dock=page.element('input-delivery');
  const row=(text:string)=>[...dock.querySelectorAll<HTMLElement>('.input-pending-row')].find(n=>n.textContent?.includes(text));
  await page.wait(()=>!!row('queued last'),'three official pending entries');assert.equal(model.calls.length,1);
  assert.deepEqual(page.rows('user'),['first task']);assert.equal(page.button('stop').hidden,false);
  row('queued original')!.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();
  const editor=row('queued original')!.querySelector<HTMLTextAreaElement>('.input-pending-editor')!;
  assert.ok(editor);editor.value='queued edited';editor.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));
  row('queued original')!.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.click();
  await page.wait(()=>!!row('queued edited')&&!row('queued original'),'official edit projection');
  row('queued remove')!.querySelector<HTMLButtonElement>('[aria-label="移除排队消息"]')!.click();
  await page.wait(()=>!row('queued remove'),'official remove projection');
  row('queued last')!.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();
  const cancelling=row('queued last')!.querySelector<HTMLTextAreaElement>('.input-pending-editor')!;
  cancelling.value='unsaved replacement';cancelling.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));
  row('queued last')!.querySelector<HTMLButtonElement>('[aria-label="取消编辑"]')!.click();assert.ok(row('queued last'));assert.equal(row('unsaved replacement'),undefined);
  assert.equal(model.cancelled,0,'enqueue, edit, remove and cancelled editing do not interrupt sampling');assert.equal(model.calls.length,1);
  row('queued edited')!.querySelector<HTMLButtonElement>('[aria-label="下一步处理这条消息"]')!.click();
  await model.secondEntered.promise;
  await page.wait(()=>page.rows('user').includes('queued edited'),'official per-row steer is claimed');
  assert.equal(model.cancelled,1);assert.equal(model.calls.length,2);assert.equal(page.button('stop').hidden,false);
  page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));
  await page.wait(()=>page.rows('assistant').includes('interjection answer 3')&&page.button('stop').hidden,'empty composer chord guides the held second sampler');
  assert.equal(model.cancelled,2);assert.deepEqual(page.rows('assistant'),['interjection answer 3'],'interrupted samplers without text do not invent completed answers');
  // The whole Inbox projection can arrive after the completed body/Stop state.
  // Wait for that independent official fact, then commit its synchronous dock render.
  await page.wait(()=>{
    const value=owner.session.projections.faceOf('inbox').getSnapshot();
    if(!value||typeof value!=='object'||Array.isArray(value)||!('next-step'in value)||!('next-turn'in value))return false;
    const step=value['next-step'],turn=value['next-turn'];
    return Array.isArray(step)&&Array.isArray(turn)&&step.length===0&&turn.length===0;
  },'the complete official Inbox has consumed all queued occurrences');
  await new Promise<void>(resolve=>page.dom.window.requestAnimationFrame(()=>resolve()));
  assert.deepEqual(page.rows('user'),['first task','queued edited','queued last']);assert.equal(dock.hidden,true);
  const events=(await host.sessionQuery.readSession(sid)).events;
  assert.deepEqual(events.filter(e=>e.type==='turn/end').map(e=>e.data.reason.kind),['completed']);
  for(const id of [pendingIds[0]!,pendingIds[2]!])assert.equal(events.filter(event=>event.type==='user/message'&&event.data.id===id).length,1);
  assert.equal(events.some(event=>event.type==='user/message'&&event.data.id===pendingIds[1]),false,'the removed occurrence is never consumed');
  assert.equal(model.calls.length,3);assert.equal(model.cancelled,2);assert.deepEqual(page.errors,[]);
});

test('a queue editor retains unsaved text if the Host claims the message while it is being edited', {timeout:25_000},async t=>{
  const base=fileURLToPath(new URL('../../.artifacts/queue-dock-20261125/',import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base,{recursive:true});const root=await mkdtemp(join(base,'profile-')),model=new InterjectionModel(true);
  const host=await startAssistantHost({dataRoot:root,skills:false,contextualTitles:false,model:{provider:'queue-edit-race',model:'interjection'},
    prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['queue-edit-race'],model));}});
  let sessions: ISessions | undefined, reference: ReturnType<ISessions['retain']> | undefined;
  const token=randomBytes(32).toString('hex'),app=await listenAssistantApp(host,token),page=await openAppTestPage({origin:app.origin,token,
    initializeWindow(window){observeSessions(window,value=>{sessions=value;});}});
  t.after(async()=>{model.release.resolve();model.secondRelease.resolve();reference?.release();await page.close();await app.dispose();await host.fiber.dispose();
    assert.equal(dirname(resolve(root)),resolve(base));await rm(root,{recursive:true,force:true});});
  await page.wait(()=>!!page.sessionId&&!page.input.disabled,'queue race ready');
  const send=async(text:string)=>{page.edit(text);await page.wait(()=>!page.button('send').disabled,'queue race draft');page.button('send').click();await page.wait(()=>page.input.value==='','queue race accepted');};
  await send('first task');await model.entered.promise;
  const sid=page.sessionId as SessionId;assert.ok(sessions);await page.wait(()=>!!sessions?.list.getSnapshot().byId[sid],'same editor page knows the Session');
  reference=sessions.retain(sid,{source:'assistantView'});const owner=await reference.ready;
  const requestId=await queue(owner,'original pending');
  const before=(await host.sessionQuery.readSession(sid)).events;
  const pending=before.flatMap(event=>event.type==='agent/inbox/spliced'&&event.data.target==='next-turn'?event.data.inserted:[])
    .find(message=>message.source.kind==='user'&&'rpcId'in message.source&&message.source.rpcId===requestId);assert.ok(pending);
  assert.equal(before.some(event=>event.type==='user/message'&&event.data.id===pending.id),false);assert.equal(model.cancelled,0);
  const dock=page.element('input-delivery');await page.wait(()=>dock.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')?.disabled===false,'queue edit available');
  dock.querySelector<HTMLButtonElement>('[aria-label="编辑排队消息"]')!.click();
  const editor=dock.querySelector<HTMLTextAreaElement>('.input-pending-editor')!;editor.value='unsaved text must survive';editor.dispatchEvent(new page.dom.window.Event('input',{bubbles:true}));
  assert.equal(editor.hidden,false,'the queue editor is open before the original request can complete');
  model.release.resolve();await model.secondEntered.promise;
  await page.wait(()=>dock.textContent!.includes('修改未发送'),'claim is explicit while edit remains local');
  assert.equal(dock.querySelector<HTMLTextAreaElement>('.input-pending-editor')!.value,'unsaved text must survive');
  assert.equal(dock.querySelector<HTMLButtonElement>('[aria-label="保存修改"]')!.disabled,true);
  await page.wait(()=>page.rows('user').includes('original pending'),'the claimed user message becomes visible after the inbox projection');
  assert.equal(page.input.value,'');assert.deepEqual(page.rows('user'),['first task','original pending']);
  dock.querySelector<HTMLButtonElement>('[aria-label="取消编辑"]')!.click();assert.equal(dock.hidden,true);
  model.secondRelease.resolve();await page.wait(()=>page.rows('assistant').length===2&&page.button('stop').hidden,'claimed original finishes');
  const events=(await host.sessionQuery.readSession(sid)).events;assert.equal(events.filter(event=>event.type==='user/message'&&event.data.id===pending.id).length,1);
  assert.equal(model.calls.length,2);assert.equal(model.cancelled,0);
});
