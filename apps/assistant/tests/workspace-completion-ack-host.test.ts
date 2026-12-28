import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import type {GenerateOptions, StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {createTestClient} from './support/client.ts';
import {conversationNative} from './support/conversation-native.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

// This checks official Host/Client completion against the Native protocol ACK.
// The fixture has no real Actor, so its lease flag is not input-stop evidence.
for (const validAck of [true, false]) test(`formal completion waits for a strict conditional Native End ACK: ${validAck ? 'confirmed' : 'malformed'}`,
  {timeout: 20000}, async t => {
    const root = fileURLToPath(new URL('../.artifacts/workspace-completion-ack/', import.meta.url));
    await mkdir(root, {recursive: true});
    const dataRoot = await mkdtemp(join(root, 'profile-'));
    assert.ok(dataRoot.startsWith(join(root, 'profile-')));
    const epoch = randomUUID();
    const received = Promise.withResolvers<void>(), ack = Promise.withResolvers<unknown>();
    const ends: Record<string, any>[] = [];
    let cleanup = false;
    const native = conversationNative({workspaceVersion: 1, workspaceControlVersion: 1,
      workspaceReply(payload) {
        assert.equal(payload.operation, 'control');
        return {version: 1, operation: 'control', phase: 'assistant', epoch};
      },
      beforeEnd(payload) {ends.push(payload); received.resolve();},
      endReply() {return cleanup ? {ended: true} : ack.promise;},
    });
    const model = new class extends FixtureModel {
      override async *stream(options: GenerateOptions) {
        this.calls.push(options);
        yield {type: 'block-start', index: 0, blockType: 'text'} as StreamChunk;
        yield {type: 'block-end', index: 0, block: {type: 'text', text: 'ANSWER BEFORE NATIVE ACK'}} as StreamChunk;
        yield {type: 'finish', reason: {kind: 'stop'}} as StreamChunk;
      }
    }();
    const host = await startAssistantHost({dataRoot, browserContext: native.native.browser,
      skills: false, contextualTitles: false, model: {provider: 'fixture-only', model: 'fixture'},
      prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});},
    });
    const carrier = inProcessCarrier(host), client = await createTestClient(carrier.transport, publishedClientModules());
    let retained: ReturnType<typeof client.sessions.retain> | undefined;
    t.after(async () => {
      cleanup = true; ack.resolve({ended: true});
      retained?.release(); await client.dispose(); await carrier.dispose();
      await host.fiber.dispose(); await native.native.close();
      await rm(dataRoot, {recursive: true, force: true});
    });
    await waitFor(client.connection.generation, value => value !== undefined);
    const sid = await client.sessions.create();
    retained = client.sessions.retain(sid, {source: 'assistantView'});
    const binding = await retained.ready;
    native.native.browser.configureSessions({async createSession() {return sid;}, async verifySession(id) {assert.equal(id, sid);}});
    const surface = await native.native.open('completion-ack-host');
    const view = await native.native.browser.selectConversationView(surface.id, sid,
      (await native.native.browser.readConversationView(surface.id)).stamp);
    const input = binding.session.beginSubmission({mode: 'queue', text: '告诉我榴莲英文怎么说', attachments: []});
    await native.native.browser.bindConversationRequest(surface.id, sid, input.requestId, view.stamp, 'http-owner');
    assert.equal((await binding.session.prompt([{type: 'text', text: '告诉我榴莲英文怎么说'}], 'queue', undefined, input.requestId)).ok, true);
    await received.promise;
    assert.equal(ends.length, 1);
    assert.equal(ends[0]!.sessionId, sid); assert.equal(ends[0]!.requestId, input.requestId);
    assert.equal(ends[0]!.token, native.leases.get(input.requestId)!.token);
    assert.equal(ends[0]!.expectedControlEpoch, epoch);
    assert.equal(model.calls.length, 1);
    const durable = async () => (await host.sessionQuery.readSession(sid)).events;
    const beforeAck = await durable();
    assert.ok(beforeAck.some(event => event.type === 'assistant/message'
      && event.data.message.content.some(block => block.type === 'text' && block.text === 'ANSWER BEFORE NATIVE ACK')));
    await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'assistant/message'
      && row.event.data.message.content.some(block => block.type === 'text' && block.text === 'ANSWER BEFORE NATIVE ACK')));
    assert.equal(beforeAck.some(event => event.type === 'turn/end'), false);
    assert.equal(host.agents.get(sid)?.status, 'running');
    await waitFor(binding.session, state => state.running);
    // Let stream delivery and queued callbacks run while the explicit ACK gate
    // remains closed. A premature completion must fail before releasing it.
    await delay(100);
    assert.equal((await durable()).some(event => event.type === 'turn/end'), false);
    assert.equal(binding.eventSource.getSnapshot().entries.some(row => row.event.type === 'turn/end'), false);
    assert.equal(binding.session.getSnapshot().running, true);
    ack.resolve(validAck ? {ended: true} : {ended: false});
    await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'));
    await waitFor(binding.session, state => !state.running);
    const completed = (await durable()).filter(event => event.type === 'turn/end');
    assert.equal(completed.length, 1);
    assert.equal(completed[0]!.data.reason.kind, validAck ? 'completed' : 'error');
    assert.equal(ends.length, 1, 'before cleanup, a bad conditional ACK cannot trigger an unconditional End');
  });
