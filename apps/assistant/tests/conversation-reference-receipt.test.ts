import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { startAssistantHost } from '../src/host/host.ts';
import { createTestClient, type TestAssistantClient } from './support/client.ts';
import { conversationNative } from './support/conversation-native.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';

test('real Host and official Client persist a conversation reference receipt without turning its metadata into Native permission', { timeout: 30_000 }, async t => {
  // Synthetic Native facts and a controlled provider; this exercises the real
  // Host/official Client admission and journal, not Chromium or a cloud model.
  const n = conversationNative({ workspaceVersion: 1, workspaceActionsVersion: 1,
    workspaceControlVersion: 1, workspaceCurrentSourceVersion: 1,
    linkedReadSupported: true, linkedViewReadVersion: 1,
    workspaceReply(payload) {
      assert.equal(payload.operation, 'control');
      return { version: 1, operation: 'control', epoch: 'reference-receipt-control', phase: 'assistant' };
    },
    bindReply(reply, payload) {
      return payload.currentSource ? { ...reply, currentSource: { status: 'ready', page: {
        targetId: payload.currentSource.sourceId, targetStamp: payload.currentSource.sourceStamp,
        url: 'https://reference.test/current', title: 'Current B', documentId: 'document-B',
      } } } : reply;
    },
  });
  const artifactRoot = fileURLToPath(new URL('../.artifacts/conversation-reference-receipt/', import.meta.url));
  await mkdir(artifactRoot, { recursive: true });
  const dataRoot = await mkdtemp(join(artifactRoot, 'profile-'));
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let carrier: ReturnType<typeof inProcessCarrier> | undefined;
  let client: TestAssistantClient | undefined;
  let reference: ReturnType<TestAssistantClient['sessions']['retain']> | undefined;
  t.after(async () => {
    reference?.release();
    try { await client?.dispose(); await carrier?.dispose(); }
    finally {
      try { await host?.fiber.dispose(); }
      finally {
        await n.native.close();
        assert.equal(dirname(resolve(dataRoot)), resolve(artifactRoot));
        await rm(dataRoot, { recursive: true, force: true });
      }
    }
  });
  const fixture = new FixtureModel();
  host = await startAssistantHost({ dataRoot, skills: false, contextualTitles: false,
    model: { provider: 'fixture-only', model: 'fixture' }, browserContext: n.native.browser,
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], fixture)); },
  });
  const activeHost = host;
  n.native.browser.configureSessions({
    async createSession() { throw new Error('Page identity must not create another conversation'); },
    async verifySession(sessionId) {
      await activeHost.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 1 }, AbortSignal.timeout(5000));
    },
  });
  carrier = inProcessCarrier(host);
  client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  const chatA = await client.sessions.create(), pageB = await client.sessions.create();
  n.native.addTab({ tabId: 'current-B', windowId: 'origin', bindingSessionId: pageB, sharedSessionIds: [],
    documentId: 'document-B', title: 'Current B', url: 'https://reference.test/current', activate: true });
  n.native.addTab({ tabId: 'remote-R', windowId: 'target', bindingSessionId: pageB, sharedSessionIds: [chatA],
    documentId: 'document-R', title: 'Selected remote reference', url: 'https://reference.test/remote', activate: true });
  const origin = await n.native.open('origin-view', 'origin'), target = await n.native.open('target-view', 'target');
  await n.native.browser.state(target.id);
  const initial = await n.native.browser.readConversationView(origin.id);
  const view = await n.native.browser.selectConversationView(origin.id, chatA, initial.stamp);
  const state = await n.native.browser.state(origin.id);
  assert.equal(state.canUseCurrentSource, true);
  assert.notEqual(state.sessionId, chatA, 'the current page retains its independent identity');
  const choices = await n.native.browser.linkedReadChoices(origin.id, chatA, undefined, AbortSignal.timeout(5000), view.stamp);
  assert.equal(choices.length, 1);
  const { title: _title, ...selected } = choices[0]!;
  reference = client.sessions.retain(chatA, { source: 'assistantView' });
  const binding = await reference.ready;
  const text = 'controlled conversation reference receipt';
  const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
  const selector = n.native.browser.currentSourceForGesture(origin.id, state.currentSourceKey!);
  assert.ok(selector);
  await n.native.browser.bindConversationRequest(origin.id, chatA, submission.requestId, view.stamp,
    'controlled-client-view', AbortSignal.timeout(5000), selector, [selected]);
  assert.equal((await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId)).ok, true);
  const events = () => binding.eventSource.getSnapshot().entries.map(entry => entry.event);
  await waitFor(binding.eventSource, window => window.entries.some(entry => entry.event.type === 'turn/end'), 'official terminal');
  await waitFor(binding.session, snapshot => !snapshot.running, 'official idle');
  const terminal = events().findLast(event => event.type === 'turn/end');
  assert.equal(terminal?.type === 'turn/end' ? terminal.data.reason.kind : undefined, 'completed',
    'reference metadata must survive the Host receipt path before model generation');
  assert.equal(fixture.calls.length, 1);
  const prompt = events().find(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && 'rpcId' in event.data.source && event.data.source.rpcId === submission.requestId);
  assert.equal(prompt?.type, 'user/message');
  assert.ok(prompt && prompt.type === 'user/message');
  const source = prompt.data.source;
  assert.ok('aegisBrowserReceipt' in source);
  const snapshot = source.aegisBrowserReceipt.snapshot;
  assert.deepEqual(snapshot.linkedSources, [{ id: 'remote-R', documentId: 'document-R',
    url: 'https://reference.test/remote', title: 'Selected remote reference' }]);
  assert.equal(snapshot.workspaceCurrentSource?.status, 'ready');
  for (const key of ['linkedProof', 'grants', 'lease', 'token', 'linkedSelections'])
    assert.equal(Object.hasOwn(snapshot, key), false, `receipt cannot persist live permission field ${key}`);
  assert.equal(n.native.requests.some(row => row.method === 'context/reference-read'), false, 'metadata admission does not prefetch a body');
});
