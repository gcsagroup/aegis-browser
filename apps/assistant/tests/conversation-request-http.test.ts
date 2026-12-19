import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {crc32, deflateSync} from 'node:zlib';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test, type TestContext} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {startAssistantHost} from '../src/host/host.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {FixtureModel, publishedClientModules, waitFor} from './support/runtime.ts';
import {createTestClient} from './support/client.ts';
import {conversationNative} from './support/conversation-native.ts';
import type {SessionId, SessionEvent} from '@deepseek-ai/dsh-session/types';
import type {FileUploadReceiptId} from '@deepseek-ai/dsh-client-file-upload/types';
import {selectionPrompt} from '../src/browser/selection.ts';

const userInputs = (events: readonly SessionEvent[]) =>
  events.filter(row => row.type === 'user/message' && row.data.source.kind === 'user');
const png = (() => {
  const chunk = (type: string, data: Buffer) => {
    const payload = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(payload)); return Buffer.concat([head, payload, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, 0, 128, 255, 255]))), chunk('IEND', Buffer.alloc(0))]);
})();

async function setup(t: TestContext, workspace = false, modern = false) {
  const root = fileURLToPath(new URL('../.artifacts/conversation-request-http/', import.meta.url));
  await mkdir(root, {recursive: true}); const dataRoot = await mkdtemp(join(root, 'profile-'));
  const n = conversationNative({...workspace ? {workspaceVersion:1,workspaceActionsVersion:2,workspaceControlVersion:1,workspaceCurrentSourceVersion:1,
    workspaceReply(payload) {assert.equal(payload.operation,'control'); return {version:1,operation:'control',epoch:'prepared-control',phase:'assistant'};}} : {},
    ...modern ? {conversationLifecycleVersion:1} : {}}), fixture = new FixtureModel();
  fixture.listModels = async provider => [{provider, id: 'fixture', name: 'CONTROLLED ONLY', inputModalities: ['text', 'image']}];
  const host = await startAssistantHost({dataRoot, model: {provider: 'fixture-only', model: 'fixture'}, browserContext: n.native.browser,
    prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], fixture);});}});
  n.native.browser.configureSessions({async createSession() {return (await host.sessionController.create({})).sessionId;},
    async verifySession(sid) {await host.sessionController.page({address: {kind: 'session', sessionId: sid as SessionId}, maxMessages: 1}, AbortSignal.timeout(5000));}});
  const other = (await host.sessionController.create({})).sessionId;
  n.native.addTab({tabId: 'user-B', documentId: 'doc-B', text: 'PRIVATE PAGE B MUST NOT ENTER CHAT A',
    bindingSessionId: other, sharedSessionIds: []});
  const surface = await n.native.open('official-conversation-request'), bridge = createAssistantHttpBridge(host, {browser: n.native.browser});
  const frames: {path: string; view: string; stamp: string | null; selection: string | null}[] = [];
  const carrier = await createAssistantHttpTransport({token: 'controlled-token-not-a-production-secret', baseURL: 'http://127.0.0.1',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      frames.push({path: new URL(request.url).pathname, view: request.headers.get('x-aegis-view') ?? '',
        stamp: request.headers.get('x-aegis-conversation-stamp'), selection: request.headers.get('x-aegis-selection')});
      return bridge.handle(request, surface.id);
    }});
  const client = await createTestClient(carrier.transport, publishedClientModules());
  const refs: ReturnType<typeof client.sessions.retain>[] = [];
  t.after(async () => {
    const evidence = resolve(root, 'evidence'); await mkdir(evidence, {recursive: true});
    await writeFile(join(evidence, Date.now() + '-' + t.name.replace(/[^A-Za-z0-9_-]/g, '_') + '.json'), JSON.stringify({test: t.name,
      sid, surface: surface.id, nativeRequests: n.native.requests, frames, leases: [...n.leases],
      events: (await host.sessionQuery.readSession(sid)).events, modelCalls: fixture.calls.map(call => ({messages: call.messages, tools: call.tools}))}, null, 2));
    for (const ref of refs) ref.release(); await client.dispose(); await carrier.dispose();
    await bridge.dispose(); await host.fiber.dispose(); await n.native.close();
    assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep)); await rm(dataRoot, {recursive: true, force: true});});
  await waitFor(client.connection.generation, v => v !== undefined);
  const sid = await client.sessions.create(), ref = client.sessions.retain(sid, {source: 'assistantView'}); refs.push(ref);
  const bound = await ref.ready, initial = await carrier.conversationView();
  const view = await carrier.selectConversation(sid, initial.stamp);
  const submit = (text: string, stamp = view.stamp) => {
    const request = bound.session.beginSubmission({mode: 'queue', text, attachments: []});
    carrier.rememberSubmissionConversation(request.requestId, stamp);
    return {requestId: request.requestId, reply: bound.session.prompt([{type: 'text', text}], 'queue', undefined, request.requestId)};
  };
  const settled = async (turns: number) => {
    await waitFor(bound.eventSource, state => state.entries.filter(row => row.event.type === 'turn/end').length >= turns);
    await waitFor(bound.session, state => !state.running);
  };
  const rawPrompt = (requestId: string, text: string, stamp = view.stamp, extraHeaders: Record<string, string> = {}) => {
    const httpView = frames.find(row => row.path === '/bridge/browser/conversation-view')!.view;
    return bridge.handle(new Request('http://127.0.0.1/bridge/api/session/prompt', {method: 'POST',
      headers: {'content-type': 'application/json', 'x-aegis-view': httpView, 'x-aegis-conversation-stamp': stamp, ...extraHeaders},
      body: JSON.stringify({type: 'client-request', rpcId: randomUUID(), method: 'session/prompt',
        payload: {args: {request: {sessionId: sid, requestId, mode: 'queue', content: [{type: 'text', text}]}}}})}), surface.id);
  };
  return {...n, host, fixture, bridge, carrier, client, bound, sid, other, surface, view, frames, submit, settled, rawPrompt};
}

// Controlled user-supplied static metadata. It is deliberately not a Native
// quote/permission proof; these cases exercise the admission refusal boundary.
const staticQuote = (sid:string) => selectionPrompt('解释这段话', [{selectionId:randomUUID(),sessionId:sid,
  document:{profileId:'fixture-profile',windowId:'fixture-window',tabId:'quoted-tab',documentId:'quoted-document',
    url:'https://example.test/quote',title:'Static quote'},capturedAt:new Date().toISOString(),text:'Only a static excerpt'}]);

for (const modern of [false,true]) test(`quoted View admission refuses ${modern?'foreign SID':'legacy workspace'} and leaves the next turn usable`, {timeout:30000}, async t=>{
  const h=await setup(t,true,modern), before=h.native.requests.length;
  const rejected=await h.rawPrompt(randomUUID(),staticQuote(modern?h.other:h.sid));
  assert.equal(rejected.status,400);
  assert.equal(h.fixture.calls.length,0);assert.equal(userInputs((await h.host.sessionQuery.readSession(h.sid)).events).length,0);
  assert.equal(h.native.requests.slice(before).some(row=>row.method==='context/navigation-bind'),false,'invalid static material creates no Native lease');
  if(modern) {
    const state=await h.native.browser.state(h.surface.id);
    await assert.rejects(h.native.browser.bindPrompt(h.surface.id,h.sid,randomUUID(),state.selectionKey!),{code:'scope-mismatch'});
  }
  const next=h.submit('那先说个简单的笑话吧。');assert.equal((await next.reply).ok,true);await h.settled(1);
  assert.equal(h.fixture.calls.length,1);
});

test('a modern quote with an old View stamp cannot be admitted after switching chats and a later valid turn still works', {timeout:30000}, async t=>{
  const h=await setup(t,true,true), selected=await h.carrier.selectConversation(h.other,h.view.stamp);
  const rejected=await h.rawPrompt(randomUUID(),staticQuote(h.sid));
  assert.equal((await rejected.json()).result.ok,false);
  assert.equal(h.fixture.calls.length,0);assert.equal(userInputs((await h.host.sessionQuery.readSession(h.sid)).events).length,0);
  const restored=await h.carrier.selectConversation(h.sid,selected.stamp);
  const next=h.submit('回来后还能聊天吗？',restored.stamp);assert.equal((await next.reply).ok,true);await h.settled(1);
  assert.equal(h.fixture.calls.length,1);
});

test('workspace preparation: release ends only an unaccepted exact request', {timeout:30_000}, async t => {
  const h=await setup(t,true);
  const pending=h.bound.session.beginSubmission({mode:'queue',text:'尚未发送',attachments:[]});
  await h.carrier.prepareWorkspaceRequest(h.sid,pending.requestId,h.view.stamp,null,AbortSignal.timeout(5000));
  assert.equal(h.leases.get(pending.requestId)?.ended,false);
  assert.equal(userInputs((await h.host.sessionQuery.readSession(h.sid)).events).length,0);
  await h.carrier.releaseWorkspacePreparation(h.sid,pending.requestId);pending.abandon();
  assert.equal(h.leases.get(pending.requestId)?.ended,true);
  const running=h.submit('hold-for-stop');assert.equal((await running.reply).ok,true);
  await waitFor(h.bound.eventSource, () => h.bound.session.getSnapshot().running && h.fixture.calls.length===1);
  await h.carrier.releaseWorkspacePreparation(h.sid,running.requestId);
  assert.equal(h.leases.get(running.requestId)?.ended,false,'official admission keeps the real background task alive');
  assert.equal((await h.bound.session.cancel()).ok,true);await h.settled(1);
});

test('workspace preparation: closing the HTTP view retires an unsent lease without a hidden user message', {timeout:30_000}, async t => {
  const h=await setup(t,true);
  const pending=h.bound.session.beginSubmission({mode:'queue',text:'准备期间关闭',attachments:[]});
  await h.carrier.prepareWorkspaceRequest(h.sid,pending.requestId,h.view.stamp,null,AbortSignal.timeout(5000));
  assert.equal(h.leases.get(pending.requestId)?.ended,false);
  await h.carrier.dispose();pending.abandon();
  assert.equal(h.leases.get(pending.requestId)?.ended,true);
  assert.equal(userInputs((await h.host.sessionQuery.readSession(h.sid)).events).length,0);
  assert.equal(h.fixture.calls.length,0);
});

test('conversation request HTTP: official Client multi-turn, user browsing, stop and continue keep the selected SID', {timeout: 30_000}, async t => {
  const h = await setup(t);
  const first = h.submit('周末想出去走走，有什么建议？'); assert.equal((await first.reply).ok, true); await h.settled(1);
  h.native.addTab({tabId: 'user-C', documentId: 'doc-C', bindingSessionId: h.other, sharedSessionIds: []});
  h.native.activate('user-C'); h.native.navigate('user-B', {documentId: 'doc-B2', text: 'PRIVATE PAGE B MUST NOT ENTER CHAT A'});
  h.native.closeTab('user-B'); await delay(10);
  const next = h.submit('如果下雨呢？'); assert.equal((await next.reply).ok, true); await h.settled(2);
  const hold = h.submit('hold-for-stop'); assert.equal((await hold.reply).ok, true);
  await waitFor(h.bound.eventSource, () => h.bound.session.getSnapshot().running && h.fixture.calls.length === 3);
  assert.equal((await h.bound.session.cancel()).ok, true); await h.settled(3);
  const last = h.submit('换个话题，解释一下彩虹。'); assert.equal((await last.reply).ok, true); await h.settled(4);
  const events = (await h.host.sessionQuery.readSession(h.sid)).events;
  assert.deepEqual(userInputs(events).map(row => row.type === 'user/message' && 'rpcId' in row.data.source ? row.data.source.rpcId : null),
    [first.requestId, next.requestId, hold.requestId, last.requestId]);
  assert.equal(events.filter(row => row.type === 'turn/end').length, 4);
  assert.equal((await h.host.sessionQuery.readSession(h.other)).events.some(row => row.type === 'user/message'), false);
  assert.equal(JSON.stringify(h.fixture.calls.map(call => call.messages)).includes('PRIVATE PAGE B'), false);
  assert.equal(h.native.requests.some(row => ['context/read', 'context/action', 'context/screenshot-begin'].includes(row.method)), false);
  for (const rid of [first.requestId, next.requestId, hold.requestId, last.requestId]) assert.equal(h.leases.get(rid)?.ended, true);
  for (const row of h.frames.filter(row => row.path === '/bridge/api/session/prompt')) {
    assert.equal(row.stamp, h.view.stamp); assert.equal(row.selection, null);
  }
  // An accepted ACK replay stays accepted after its lease ended and a later CAS.
  await h.carrier.selectConversation(h.other, h.view.stamp);
  const bindCount = h.native.requests.filter(row => row.method === 'context/navigation-bind').length;
  const replay = await h.rawPrompt(first.requestId, '同一个已经接收的请求');
  assert.equal((await replay.json()).result.value.accepted, true);
  assert.equal(h.native.requests.filter(row => row.method === 'context/navigation-bind').length, bindCount);
  assert.equal(h.fixture.calls.length, 4);
});

test('conversation request HTTP: model/attachment preparation and Native CAS cannot overlap', {timeout: 30_000}, async t => {
  const h = await setup(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const original = h.host.attachments.admitPromptContent.bind(h.host.attachments);
  let gated = true;
  h.host.attachments.admitPromptContent = async (...args) => {
    if (gated) {entered.resolve(); await release.promise;}
    return original(...args);
  };
  t.after(() => {release.resolve();});
  const pending = h.submit('说一个简短的笑话。');
  await entered.promise;
  const selects = () => h.native.requests.filter(row => row.method === 'context/conversation-view' && row.payload.operation === 'select').length;
  const before = selects();
  await assert.rejects(h.carrier.selectConversation(h.other, h.view.stamp), /消息正在发送/);
  assert.equal(selects(), before, 'pending official admission must prevent any CAS dispatch');
  assert.equal(h.leases.get(pending.requestId)?.ended, false);
  gated = false; release.resolve(); assert.equal((await pending.reply).ok, true); await h.settled(1);
  const gate = h.native.pauseNextConversationViewReply(); t.after(() => gate.resume());
  const selecting = h.carrier.selectConversation(h.other, h.view.stamp);
  await gate.entered;
  const replay = await h.rawPrompt(pending.requestId, '只核实原接收回执');
  assert.equal((await replay.json()).result.value.accepted, true);
  const denied = h.submit('现在换一个。'); assert.equal((await denied.reply).ok, false);
  assert.equal(h.fixture.calls.length, 1); assert.equal(h.leases.has(denied.requestId), false);
  gate.resume(); assert.equal((await selecting).sessionId, h.other);
  assert.deepEqual(userInputs((await h.host.sessionQuery.readSession(h.sid)).events).map(row => row.type === 'user/message' && 'rpcId' in row.data.source ? row.data.source.rpcId : null), [pending.requestId]);
});

test('conversation request HTTP: lease cancellation reaches the official final admission check after attachment await', {timeout: 30_000}, async t => {
  const h = await setup(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const original = h.host.attachments.admitPromptContent.bind(h.host.attachments);
  let gated = true;
  h.host.attachments.admitPromptContent = async (...args) => {if (gated) {entered.resolve(); await release.promise;} return original(...args);};
  t.after(() => release.resolve());
  const pending = h.submit('帮我想个标题。');
  await entered.promise;
  await h.carrier.endActionRequest(h.sid, pending.requestId);
  assert.equal(h.leases.get(pending.requestId)?.ended, true);
  gated = false; release.resolve(); assert.equal((await pending.reply).ok, false);
  assert.equal(h.fixture.calls.length, 0);
  assert.equal((await h.host.sessionQuery.readSession(h.sid)).events.some(row => row.type === 'user/message'), false);
  const next = h.submit('再想一个标题。'); assert.equal((await next.reply).ok, true); await h.settled(1);
});

test('conversation request HTTP: source ambiguity and carrier purpose changes are refused before Native bind', {timeout: 30_000}, async t => {
  const h = await setup(t), rid = randomUUID(), nativeBefore = h.native.requests.length;
  h.carrier.rememberSubmissionConversation(rid, h.view.stamp);
  assert.throws(() => h.carrier.rememberSubmissionSelection(rid, 'source-selection'), /cannot change/);
  const sourceRid = randomUUID(); h.carrier.rememberSubmissionSelection(sourceRid, 'source-selection');
  assert.throws(() => h.carrier.rememberSubmissionConversation(sourceRid, h.view.stamp), /cannot change/);
  const response = await h.rawPrompt(randomUUID(), '看看这个', h.view.stamp, {'x-aegis-selection': 'source-selection'});
  assert.equal(response.status, 400);
  assert.equal(h.native.requests.length, nativeBefore);
  assert.equal(h.fixture.calls.length, 0);
});

test('conversation request HTTP: closing a physical HTTP view does not cancel an already accepted Host run', {timeout: 30_000}, async t => {
  const h = await setup(t), pending = h.submit('hold-for-stop');
  assert.equal((await pending.reply).ok, true);
  await waitFor(h.bound.eventSource, () => h.bound.session.getSnapshot().running && h.fixture.calls.length === 1);
  await h.client.dispose(); await h.carrier.dispose();
  assert.equal(h.fixture.calls[0]?.signal?.aborted, false);
  assert.equal(h.leases.get(pending.requestId)?.ended, false);
  assert.equal(h.host.sessionController.cancel({sessionId: h.sid}).accepted, true);
  const deadline = Date.now() + 3000;
  while (!h.leases.get(pending.requestId)?.ended && Date.now() < deadline) await delay(10);
  assert.equal(h.leases.get(pending.requestId)?.ended, true);
  assert.equal(h.fixture.cancellations, 1);
});

for (const cancel of [false, true]) test(`conversation request HTTP: uploaded image model-info await ${cancel ? 'cancels without consuming receipt' : 'preserves exact image and file SID'}`,
  {timeout: 30_000}, async t => {
  const h = await setup(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  async function upload(name: string, data: Blob, mediaType?: string) {
    const query = new URLSearchParams({sessionId: h.sid, name, ...mediaType ? {mediaType} : {}});
    const response = await h.carrier.fileUploadFetch(`/api/session/uploadFileBinary?${query}`, {method: 'POST', body: data});
    assert.equal(response.status, 200);
    const result = await response.json() as {ok: boolean; value: {receiptId: FileUploadReceiptId}};
    assert.equal(result.ok, true, JSON.stringify(result)); return result.value.receiptId;
  }
  const image = await upload('example.png', new Blob([png], {type: 'image/png'}), 'image/png');
  const file = await upload('notes.txt', new Blob(['费用由小王负责。'], {type: 'text/plain'}));
  const original = h.host.llm.resolveModelInfo.bind(h.host.llm);
  let gated = true;
  h.host.llm.resolveModelInfo = async (...args) => {if (gated) {entered.resolve(); await release.promise;} return original(...args);};
  t.after(() => release.resolve());
  const send = () => {
    const request = h.bound.session.beginSubmission({mode: 'queue', text: '看看图和这个文件。', attachments: []});
    h.carrier.rememberSubmissionConversation(request.requestId, h.view.stamp);
    return {requestId: request.requestId, reply: h.bound.session.prompt([{type: 'text', text: '看看图和这个文件。'},
      {type: 'file', receiptId: image}, {type: 'file', receiptId: file}], 'queue', undefined, request.requestId)};
  };
  const first = send(); await entered.promise;
  if (cancel) await h.carrier.endActionRequest(h.sid, first.requestId);
  else await assert.rejects(h.carrier.selectConversation(h.other, h.view.stamp), /消息正在发送/);
  gated = false; release.resolve(); const response = await first.reply;
  assert.equal(response.ok, !cancel);
  if (cancel) {
    assert.equal(userInputs((await h.host.sessionQuery.readSession(h.sid)).events).length, 0);
    assert.equal(h.fixture.calls.length, 0);
    assert.equal((await send().reply).ok, true);
  }
  await h.settled(1);
  const inputs = userInputs((await h.host.sessionQuery.readSession(h.sid)).events);
  assert.equal(inputs.length, 1);
  const message = inputs[0]!; assert.equal(message.type, 'user/message');
  if (message.type === 'user/message') {
    assert.equal(message.data.content.some(block => block.type === 'image'), true);
    assert.equal(message.data.content.some(block => block.type === 'file' && block.attachment.name === 'notes.txt'), true);
  }
  assert.equal(userInputs((await h.host.sessionQuery.readSession(h.other)).events).length, 0);
  assert.equal(JSON.stringify(h.fixture.calls.map(call => call.messages)).includes('PRIVATE PAGE B'), false);
});
