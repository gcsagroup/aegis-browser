import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAssistantHost} from '../src/host/host.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {FixtureModel, publishedClientModules, waitFor} from './support/runtime.ts';
import {createTestClient} from './support/client.ts';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {createNativeFixture} from './support/native.ts';

for (const fault of ['503', 'view-expired', 'terminal-not-found', '403'] as const)
test('official session follow distinguishes recoverable transport from a terminal failure: ' + fault, {timeout: 15_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-stream-recovery-')), fixture = new FixtureModel();
  // The title service provides a durable post-recovery event without a prompt.
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: true,
    model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], fixture));}});
  const bridge = createAssistantHttpBridge(host), opens = new Map<string, string>();
  let armed = false, fired = false, prompts = 0;
  const injected = Promise.withResolvers<void>();
  let carrier: Awaited<ReturnType<typeof createAssistantHttpTransport>> | undefined;
  let client: Awaited<ReturnType<typeof createTestClient>> | undefined;
  let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
  t.after(async () => {reference?.release(); await client?.dispose(); await carrier?.dispose(); await bridge.dispose(); await host.fiber.dispose(); await rm(root, {recursive: true, force: true});});
  carrier = await createAssistantHttpTransport({token: '6'.repeat(64), baseURL: 'http://127.0.0.1',
    fetch: async (input, init) => {
      const request = new Request(input, init), pathname = new URL(request.url).pathname;
      const body = await request.clone().json() as {id: string; endpoint: string; ids: string[]};
      if (pathname === '/bridge/stream/open') opens.set(body.id, body.endpoint);
      if (pathname === '/bridge/api/session/prompt') prompts++;
      if (pathname === '/bridge/stream/read' && armed && !fired && body.ids.some(id => opens.get(id) === 'session/follow')) {
        fired = true; injected.resolve();
        if (fault === '503' || fault === '403') return new Response('controlled HTTP fault', {status: Number(fault)});
        if (fault === 'view-expired') {
          const closed = await bridge.handle(new Request(new URL('/bridge/view/close', request.url), {method: 'POST', headers: request.headers, body: '{}'}));
          assert.equal(closed.status, 200, 'the test expires its own real View');
          return new Response('expired owned test view', {status: 410});
        }
        let code: string | undefined;
        try {await host.sessionController.page({address: {kind: 'session', sessionId: randomUUID() as SessionId}, maxMessages: 1}, AbortSignal.timeout(3000));}
        catch (error) {code = (error as {code?: string}).code;}
        assert.equal(code, 'session/not-found');
        return Response.json([{id: body.ids.find(id => opens.get(id) === 'session/follow'), type: 'error',
          error: {code, message: 'controlled propagation of actual missing session', details: {}}}]);
      }
      return bridge.handle(request);
    }});
  client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const sid = await client.sessions.create(); reference = client.sessions.retain(sid, {source: 'assistantView'});
  const binding = await reference.ready, initialGeneration = client.connection.generation.getSnapshot();
  armed = true; await injected.promise;
  if (fault === 'terminal-not-found' || fault === '403') {
    await waitFor(binding.session, value => value.openState === 'error');
    assert.ok(binding.session.getSnapshot().openError, 'terminal errors remain observable');
    if (fault === 'terminal-not-found') assert.equal(client.connection.generation.getSnapshot(), initialGeneration);
  } else {
    await waitFor(client.connection.generation, value => value !== undefined && value !== initialGeneration);
    await delay(100);
    assert.notEqual(binding.session.getSnapshot().openState, 'error', `a temporary carrier failure must not leave the Session permanently failed: ${binding.session.getSnapshot().openError?.message}`);
    await waitFor(binding.session, value => value.openState === 'open');
    assert.equal(client.connection.state.getSnapshot(), 'connected');
    await host.sessionController.page({address: {kind: 'session', sessionId: sid}, maxMessages: 1}, AbortSignal.timeout(3000));
    const renamed = await host.sessionController.rename({sessionId: sid, title: 'recovered follow ' + fault});
    await waitFor(binding.eventSource, state => state.entries.some(entry => entry.event.seq === renamed.seq && entry.event.type === 'session/title'));
    const received = binding.eventSource.getSnapshot().entries.filter(entry => entry.event.seq === renamed.seq);
    assert.equal(received.length, 1, 'the rebuilt follow delivers a new durable event exactly once');
    assert.equal(received[0]!.event.type, 'session/title');
  }
  assert.equal(prompts, 0, 'recovering read streams cannot replay a business request');
  assert.equal(fixture.calls.length, 0, 'this test performs no model requests');
});

test('a ready View has only its official catalog snapshot, and concurrent opens keep the existing limit', {timeout: 15_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-view-ready-'));
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false});
  const bridge = createAssistantHttpBridge(host);
  t.after(async () => {await bridge.dispose(); await host.fiber.dispose(); await rm(root, {recursive: true, force: true});});
  const post = (pathname: string, body: object, viewId?: string) => bridge.handle(new Request('http://127.0.0.1' + pathname,
    {method: 'POST', headers: {'content-type': 'application/json', ...viewId ? {'x-aegis-view': viewId} : {}}, body: JSON.stringify(body)}));
  const prior = (await host.sessionController.create({})).sessionId;
  const opened = await post('/bridge/view/open', {}); assert.equal(opened.status, 200);
  const {viewId} = await opened.json() as {viewId: string};
  const rpc = (sid: string) => post('/bridge/api/session/page', {type: 'client-request', rpcId: randomUUID(), method: 'session/page',
    payload: {args: {request: {address: {kind: 'session', sessionId: sid}, maxMessages: 1}}}}, viewId);
  assert.equal((await rpc(prior)).status, 200, 'published readiness includes the existing official owner catalog');
  const later = (await host.sessionController.create({})).sessionId;
  assert.equal((await rpc(later)).status, 400, 'readiness cannot grant future undiscovered sessions');
  const cancel = await post('/bridge/api/session/cancel', {type: 'client-request', rpcId: randomUUID(), method: 'session/cancel',
    payload: {args: {request: {sessionId: later}}}}, viewId);
  assert.equal(cancel.status, 400, 'a later foreign session cannot be changed before its explicit discovery');
  const replies = await Promise.all(Array.from({length: 35}, () => post('/bridge/view/open', {})));
  assert.equal(replies.filter(response => response.status === 200).length, 31);
  assert.equal(replies.filter(response => response.status === 429).length, 4, 'the catalog await cannot race past the 32-View limit');
});

test('closing the Native surface during catalog initialization cannot publish a new Peer or View', {timeout: 15_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-view-surface-')), native = createNativeFixture();
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false});
  const bridge = createAssistantHttpBridge(host, {browser: native.browser});
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  t.after(async () => {release.resolve(); await bridge.dispose(); await host.fiber.dispose(); await native.close(); await rm(root, {recursive: true, force: true});});
  native.addTab({tabId: 'source'}); const surface = await native.open('view-ready-surface');
  const list = host.sessionController.list.bind(host.sessionController);
  t.mock.method(host.sessionController, 'list', async (...args: Parameters<typeof list>) => {entered.resolve(); await release.promise; return list(...args);});
  const peer = host.connection.createPeer.bind(host.connection); let peers = 0;
  t.mock.method(host.connection, 'createPeer', (...args: Parameters<typeof peer>) => {peers++; return peer(...args);});
  const opening = bridge.handle(new Request('http://127.0.0.1/bridge/view/open', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'}), surface.id);
  await entered.promise; native.closeSurface(surface.id); await delay(0);
  assert.equal(native.browser.hasSurface(surface.id), false);
  release.resolve(); assert.equal((await opening).status, 410);
  assert.equal(peers, 0, 'no partly initialized Peer survives withdrawal');
});

test('closing the bridge during catalog initialization cannot publish a new Peer or View', {timeout: 15_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-view-closed-'));
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false});
  const bridge = createAssistantHttpBridge(host), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  t.after(async () => {release.resolve(); await bridge.dispose(); await host.fiber.dispose(); await rm(root, {recursive: true, force: true});});
  const list = host.sessionController.list.bind(host.sessionController);
  t.mock.method(host.sessionController, 'list', async (...args: Parameters<typeof list>) => {entered.resolve(); await release.promise; return list(...args);});
  const peer = host.connection.createPeer.bind(host.connection); let peers = 0;
  t.mock.method(host.connection, 'createPeer', (...args: Parameters<typeof peer>) => {peers++; return peer(...args);});
  const opening = bridge.handle(new Request('http://127.0.0.1/bridge/view/open',
    {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'}));
  await entered.promise; await bridge.dispose(); release.resolve();
  assert.equal((await opening).status, 503);
  assert.equal(peers, 0, 'a closed bridge cannot allocate a late Peer');
});
