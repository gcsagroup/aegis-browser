import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { LlmError, IMAGE_OFFLOAD_REQUIRED_CODE, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types';
import type {} from '@deepseek-ai/dsh-compaction-image-offload/projection';
import { assistantHostEntries, startAssistantHost } from '../src/host/host.ts';
import { createTestClient } from './support/client.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

/** Deliberately small request budget at the official adapter boundary, without network I/O. */
class ImageBudgetFixture extends FixtureModel {
  override async listModels(provider: string) {
    return [{ provider, id: 'fixture', name: 'TEST ONLY image offload', inputModalities: ['text', 'image'] as const }];
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const retained = options.messages.flatMap(message => message.content)
      .filter(block => block.type === 'image' && block.offloaded !== true);
    if (retained.length > 1) throw new LlmError('TEST ONLY request image budget', IMAGE_OFFLOAD_REQUIRED_CODE,
      { offloadImages: retained.length - 1 });
    const text = `budget-answer-${this.calls.length}`;
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text };
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

/** Two different valid public synthetic 1px PNGs; no user image fixtures. */
function png(red: number) {
  const chunk = (type: string, data: Uint8Array) => {
    const payload = Buffer.concat([Buffer.from(type), data]);
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(payload));
    return Buffer.concat([head, payload, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, red, 0, 255 - red, 255]))), chunk('IEND', Buffer.alloc(0))]);
}

async function start(dataRoot: string) {
  const fixture = new ImageBudgetFixture();
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], fixture); }); } });
  const carrier = inProcessCarrier(host);
  const client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const references: { release(): void }[] = [];
  let closed = false;
  return { host, fixture, client,
    async retain(id: SessionId) {
      const ref = client.sessions.retain(id, { source: 'assistantView' }); references.push(ref); return ref.ready;
    },
    async close() {
      if (closed) return; closed = true;
      for (const ref of references) ref.release();
      await carrier.dispose(); await client.dispose(); await host.fiber.dispose();
    },
  };
}

test('official image-offload records the oldest occurrence, retries and survives cold continuation without deleting history',
  { timeout: 40_000 }, async t => {
    const base = fileURLToPath(new URL('../.artifacts/image-offload-tests/', import.meta.url));
    await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'profile-'));
    let h = await start(root);
    t.after(async () => { try { await h.close(); } finally {
      assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true });
    } });
    const entries = assistantHostEntries({ dataRoot: root, model: { provider: 'fixture-only', model: 'fixture' } });
    assert.equal(entries.filter(entry => entry.name === '@deepseek-ai/dsh-compaction-image-offload').length, 1);
    assert.equal(entries.some(entry => entry.name === '@deepseek-ai/dsh-compaction-basic'), false);
    const id = await h.client.sessions.create(); let binding = await h.retain(id);
    const submit = binding.session.beginSubmission({ mode: 'queue', text: 'compare the images', attachments: [
      { type: 'image', value: { previewUrl: 'blob:test-only-red' } },
      { type: 'image', value: { previewUrl: 'blob:test-only-blue' } },
    ] });
    // Official in-process admission seam: product HTTP separately forbids inline image JSON
    // and tests its upload/receipt path. This test targets the official recovery waterfall.
    const content = [{ type: 'text' as const, text: 'compare the images' }, ...[255, 0].map(red => ({
      type: 'image' as const, mediaType: 'image/png' as const, data: png(red).toString('base64'),
    }))];
    assert.equal((await binding.session.prompt(content, 'queue', undefined, submit.requestId)).ok, true);
    await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'offload completed');
    await waitFor(binding.session, state => !state.running, 'offload idle');
    const initial = binding.eventSource.getSnapshot().entries.map(row => row.event);
    const terminal = initial.findLast(event => event.type === 'turn/end');
    assert.equal(terminal?.type === 'turn/end' ? terminal.data.reason.kind : undefined, 'completed');
    const user = initial.find(event => event.type === 'user/message'); assert.equal(user?.type, 'user/message');
    if (user?.type !== 'user/message') throw new Error('No formal user message');
    const refs = user.data.content.flatMap(block => block.type === 'image' ? [block.attachment] : []);
    assert.equal(refs.length, 2); assert.notEqual(refs[0]!.attachmentId, refs[1]!.attachmentId);
    const offloads = initial.filter(event => event.type === 'image/offload');
    assert.equal(offloads.length, 1);
    assert.deepEqual(offloads[0]!.data, { targets: [{ seq: user.seq, imageIndexes: [0] }] });
    assert.equal(h.fixture.calls.length, 2, 'the official request-error listener retries once in the original turn');
    assert.equal(initial.filter(event => event.type === 'turn/start').length, 1);
    assert.deepEqual(h.fixture.calls.map(call => call.messages.flatMap(message => message.content)
      .flatMap(block => block.type === 'image' ? [block.offloaded === true] : [])), [[false, false], [true, false]]);
    for (const call of h.fixture.calls) assert.deepEqual(call.tools?.map(tool => tool.name), ['create_file', 'read_image', 'skill']);
    const readImages = async (images: readonly ImageAttachmentRef[]) => {
      for (const ref of images) {
        const result = await binding.session.readAttachment(ref); assert.equal(result.ok, true);
        if (result.ok) assert.deepEqual(Buffer.from(result.value.data), Buffer.from((await h.host.attachments.readImage(ref)).data));
      }
    };
    await readImages(refs);
    const follow = binding.session.beginSubmission({ mode: 'queue', text: 'continue', attachments: [] });
    assert.equal((await binding.session.prompt([{ type: 'text', text: 'continue' }], 'queue', undefined, follow.requestId)).ok, true);
    await waitFor(binding.session, state => !state.running && h.fixture.calls.length === 3, 'post offload followup');
    assert.equal(binding.eventSource.getSnapshot().entries.filter(row => row.event.type === 'image/offload').length, 1);
    await h.host.sessionPersistence.flush(); await h.close(); h = await start(root);
    await h.client.sessions.refresh(); binding = await h.retain(id);
    assert.equal(h.fixture.calls.length, 0, 'cold history does not call the provider');
    const restored = binding.eventSource.getSnapshot().entries.map(row => row.event);
    // Each official Client factory has its own VM realm. Compare serialized durable
    // facts, rather than requiring objects from two Client realms to share prototypes.
    assert.equal(JSON.stringify(restored.filter(event => event.type === 'image/offload')), JSON.stringify(offloads));
    assert.equal(JSON.stringify(restored.find(event => event.type === 'user/message')), JSON.stringify(user), 'official historical refs are unchanged');
    await readImages(refs);
    const cold = binding.session.beginSubmission({ mode: 'queue', text: 'after restart', attachments: [] });
    assert.equal((await binding.session.prompt([{ type: 'text', text: 'after restart' }], 'queue', undefined, cold.requestId)).ok, true);
    await waitFor(binding.session, state => !state.running && h.fixture.calls.length === 1, 'cold continuation');
    assert.deepEqual(h.fixture.calls[0]!.messages.flatMap(message => message.content)
      .flatMap(block => block.type === 'image' ? [block.offloaded === true] : []), [true, false]);
    const final = binding.eventSource.getSnapshot().entries.map(row => row.event);
    assert.equal(final.filter(event => event.type === 'image/offload').length, 1, 'cold replay preserves, rather than duplicates, the decision');
    const end = final.findLast(event => event.type === 'turn/end');
    assert.equal(end?.type === 'turn/end' ? end.data.reason.kind : undefined, 'completed');
  });
