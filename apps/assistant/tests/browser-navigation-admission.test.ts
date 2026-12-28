import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {RemoteError} from '@deepseek-ai/dsh-typert-protocol';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {GenerateOptions, StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, publishedClientModules, waitFor} from './support/runtime.ts';

test('a transient outer resolve error cannot retire navigation after the official prompt was accepted', {timeout: 20_000}, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const base = fileURLToPath(new URL('../.artifacts/navigation-admission/', import.meta.url)); await mkdir(base, {recursive: true});
  const dataRoot = await mkdtemp(join(base, 'profile-')), token = randomUUID();
  const native = createNativeFixture({navigationVersion: 1, navigationReply(method, payload) {
    if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
    assert.equal(method, 'context/navigation-end'); return {ended: true};
  }});
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined, app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  let http: Awaited<ReturnType<typeof createAssistantHttpTransport>> | undefined, client: Awaited<ReturnType<typeof createTestClient>> | undefined;
  let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined, restore: (() => void) | undefined;
  t.after(async () => {release.resolve(); restore?.(); reference?.release(); try {await client?.dispose();} finally {try {await http?.dispose();}
    finally {try {await app?.dispose();} finally {try {await host?.fiber.dispose();} finally {await native.close(); await rm(dataRoot, {recursive: true, force: true});}}}}});
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); entered.resolve(); await release.promise; options.signal?.throwIfAborted();
    yield {type: 'block-start', index: 0, blockType: 'text'}; yield {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED ANSWER'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }}();
  host = await startAssistantHost({dataRoot, contextualTitles: false, skills: false, browserContext: native.browser,
    model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
  const controller = host.sessionController, sid = (await controller.create({})).sessionId;
  native.addTab({tabId: 'blank', url: 'chrome://newtab/', documentId: null, bindingSessionId: sid});
  native.browser.configureSessions({async createSession() {return sid;}, async verifySession(id) {
    await controller.page({address: {kind: 'session', sessionId: id as SessionId}, maxMessages: 1}, AbortSignal.timeout(5000));
  }});
  const surface = await native.open('admission-view'), state = await native.browser.state(surface.id); assert.ok(state.selectionKey);
  app = await listenAssistantApp(host, randomBytes(32).toString('hex'), {browser: native.browser}); const origin = app.origin;
  http = await createAssistantHttpTransport({baseURL: origin, token: surface.token, async fetch(input, init) {
    const req = new Request(input, init), headers = new Headers(req.headers); headers.set('origin', origin); return fetch(req, {headers});
  }});
  client = await createTestClient(http.transport, publishedClientModules()); await waitFor(client.connection.generation, value => value !== undefined);
  await client.sessions.refresh(); reference = client.sessions.retain(sid, {source: 'assistantView'}); const binding = await reference.ready;
  const original = controller.resolveAgent; let injected = false;
  controller.resolveAgent = async id => {if (!injected && id === sid) {injected = true; return {error: new RemoteError('gateway/internal', 'CONTROLLED transient admission lookup', {})};}
    return original.call(controller, id);}; restore = () => {controller.resolveAgent = original;};
  const submission = binding.session.beginSubmission({mode: 'queue', text: '普通问题', attachments: []});
  http.rememberSubmissionSelection(submission.requestId, state.selectionKey);
  assert.equal((await binding.session.prompt([{type: 'text', text: '普通问题'}], 'queue', undefined, submission.requestId)).ok, true);
  await Promise.race([entered.promise, delay(5000, undefined, {ref: false}).then(() => {throw new Error('Controlled model did not start');})]);
  t.diagnostic(JSON.stringify({injected, modelCalls: model.calls.length, nativeBinds: native.requests.filter(row => row.method === 'context/navigation-bind').length,
    endsBeforeAnswer: native.requests.filter(row => row.method === 'context/navigation-end').length,
    navigationAvailable: native.browser.browserNavigationAvailable(sid, submission.requestId)}));
  assert.equal(injected, true); assert.equal(model.calls.length, 1);
  assert.equal(native.requests.filter(row => row.method === 'context/navigation-end').length, 0, 'HTTP outer lookup error is not a user stop after durable acceptance');
  assert.equal(native.browser.browserNavigationAvailable(sid, submission.requestId), true);
  release.resolve(); await waitFor(binding.eventSource, () => binding.eventSource.getSnapshot().entries.some(row => row.event.type === 'turn/end'));
  await waitFor(binding.session, value => !value.running);
  assert.equal(native.browser.browserNavigationAvailable(sid, submission.requestId), false, 'the real formal turn end still retires it');
});