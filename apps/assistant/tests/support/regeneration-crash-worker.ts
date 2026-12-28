/** Synthetic crash fixture only. Its parent terminates this owned process after flush. */
import assert from 'node:assert/strict';
import { isAbsolute } from 'node:path';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../../src/host/host.ts';
import { FixtureModel } from './runtime.ts';

const dataRoot = process.argv[2]; assert.ok(dataRoot && isAbsolute(dataRoot));
process.on('disconnect', () => process.exit(0));
const model = new FixtureModel();
const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' }, prepare(ctx) {
  ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));
} });
const { sessionId } = await host.sessionController.create({});
const resolved = await host.sessionController.resolveAgent(sessionId); assert.ok('agent' in resolved);
resolved.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'CRASH-ORIGINAL' }] }));
await resolved.agent.whenIdle();
const observed = await host.sessionQuery.observeSession(sessionId, { projectionMode: 'none' });
const end = observed.events.findLast(event => event.type === 'turn/end'); assert.ok(end?.type === 'turn/end');
const original = observed.events.find(event => event.type === 'user/message' && event.data.source.kind === 'user'); assert.ok(original?.type === 'user/message');
observed[Symbol.dispose]();
const intent = { actionId: 'durable-crash-pending-retry', endedTurn: end.data.turn, endSeq: Number(end.seq) };
const pending = createUserMessage({ source: { kind: 'aegis-regeneration', actionId: intent.actionId, commandId: 'test-crash-command',
  rootTurn: end.data.turn, parentTurn: end.data.turn, parentEndSeq: Number(end.seq), originalMessageId: original.data.id },
  content: [{ type: 'text', text: 'CRASH-ORIGINAL' }] });
resolved.agent.send(pending, 'next-turn', false);
await host.sessionPersistence.flush();
assert.equal(resolved.agent.inbox.nextTurn.length, 1); assert.equal(model.calls.length, 1);
assert.ok(process.send, 'the crash worker must be started by its test-owned IPC parent');
await new Promise<void>((resolve, reject) => process.send!({ kind: 'pending-flushed', sessionId, intent, pendingId: pending.id,
  inboxCount: resolved.agent.inbox.nextTurn.length, calls: model.calls.length }, undefined, undefined, error => error ? reject(error) : resolve()));
// Intentionally no graceful disposal: the parent kills only this disposable process.
setInterval(() => {}, 1000);
