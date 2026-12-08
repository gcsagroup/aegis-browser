import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createUserMessage, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {executePendingContinuation} from '../src/host/pending-continuation.ts';
import {pendingContinuationSource} from '../src/pending-continuation.ts';
import {continuationPrompt} from '../src/continuation.ts';
import {FixtureModel} from './support/runtime.ts';

test('an accepted pending control parked in an idle official Inbox wakes its original input once on retry', {timeout: 20_000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/pending-continuation-recovery/', import.meta.url));
  await mkdir(base, {recursive: true});
  const root = await mkdtemp(join(base, 'parked-control-'));
  const firstSampling = Promise.withResolvers<void>();
  const claims: {sessionId: string; messageId: string; turn: number}[] = [];
  class Model extends FixtureModel {
    override async *stream(input: GenerateOptions): AsyncIterable<StreamChunk> {
      if (this.calls.length === 0) firstSampling.resolve();
      yield* super.stream(input);
    }
  }
  const model = new Model();
  const host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'pending-recovery-only', model: 'fixture'}, prepare(context) {
      context.inject(['llm'], child => child.llm.registerAdapter(['pending-recovery-only'], model));
      // Official dispatch observation, not a fabricated persistent claimed event.
      context.on('agent/inbox/claimed', ({agent, message, turn}) => {
        claims.push({sessionId: agent.id, messageId: message.id, turn});
      });
    }});
  t.after(async () => {
    try {await host.fiber.dispose();}
    finally {
      assert.equal(dirname(resolve(root)), resolve(base));
      await rm(root, {recursive: true, force: true});
    }
  });
  const {sessionId} = await host.sessionController.create({});
  const resolved = await host.sessionController.resolveAgent(sessionId);
  assert.ok('agent' in resolved);
  const agent = resolved.agent;
  const events = () => agent.session.snapshotEvents();
  const pending = createUserMessage({source: {kind: 'user', rpcId: 'pending-recovery-original'},
    content: [{type: 'text', text: 'ORIGINAL-PARKED-PENDING-QUESTION'}]});
  agent.followup(createUserMessage({source: {kind: 'user', rpcId: 'pending-recovery-first'},
    content: [{type: 'text', text: 'hold-for-stop'}]}));
  await Promise.race([firstSampling.promise, delay(5000, undefined, {ref: false}).then((): never => {
    throw new Error('Controlled first sampling did not begin');
  })]);
  agent.send(pending, 'next-step', false);
  host.sessionController.cancel({sessionId});
  await agent.whenIdle();
  const end = events().findLast(event => event.type === 'turn/end');
  assert.ok(end?.type === 'turn/end');
  assert.equal(end.data.reason.kind, 'aborted');
  assert.equal(agent.status, 'idle');
  assert.equal(model.calls.length, 1);
  assert.deepEqual(agent.inbox.nextStep.map(message => message.id), [pending.id]);
  const intent = {actionId: 'pending-' + end.data.turn + '-' + Number(end.seq),
    endedTurn: end.data.turn, endSeq: Number(end.seq)};

  // Reproduce the durable accepted-but-not-driving state through public APIs.
  // This is warm idle recovery, not a claim that process-crash restore is tested.
  host.commands.register({name: 'test-park-pending-control', description: 'Controlled parked pending producer', recordInput: false,
    handler({agent: owner, commandId}) {
      assert.equal(owner, agent);
      owner.send(createUserMessage({source: {kind: 'aegis-pending-continuation', ownerSessionId: sessionId,
        actionId: intent.actionId, commandId, parentTurn: intent.endedTurn, parentEndSeq: intent.endSeq},
        content: [{type: 'text', text: continuationPrompt('pending', 'user-stop')}]}), 'next-step', false);
      return {kind: 'success'};
    }});
  const parked = await host.commands.execute(agent, '/test-park-pending-control', [], new AbortController().signal);
  assert.ok(parked);
  assert.equal(parked.result.kind, 'success');
  const control = agent.inbox.nextStep.find(message => pendingContinuationSource(message.source)?.actionId === intent.actionId);
  assert.ok(control);
  assert.equal(pendingContinuationSource(control.source)?.commandId, parked.commandId);
  assert.equal(agent.status, 'idle');
  assert.equal(model.calls.length, 1, 'a durable insertion without wakeup must not already drive the Agent');
  assert.deepEqual(agent.inbox.nextStep.map(message => message.id), [pending.id, control.id]);
  assert.equal(events().filter(event => event.type === 'agent/inbox/spliced' && agent.session.isOwnSeq(event.seq)
    && event.data.inserted.some(message => message.id === control.id)).length, 1);

  const resumed = await executePendingContinuation(host, sessionId, intent, new AbortController().signal);
  assert.equal(resumed.kind, 'success');
  await agent.whenIdle();
  assert.equal(model.calls.length, 2, 'acknowledgement alone must not strand an accepted control and its original input');
  const resumedEnd = events().findLast(event => event.type === 'turn/end');
  assert.ok(resumedEnd?.type === 'turn/end');
  assert.equal(resumedEnd.data.turn, end.data.turn + 1);
  assert.equal(resumedEnd.data.reason.kind, 'completed');
  assert.equal(model.calls[1]!.messages.findLast(message => message.source?.kind === 'user')?.id, pending.id);
  assert.equal(events().filter(event => event.type === 'user/message' && event.data.id === pending.id).length, 1);
  assert.equal(events().filter(event => event.type === 'user/message' && event.data.id === control.id).length, 1);
  assert.equal(claims.filter(claim => claim.sessionId === sessionId && claim.messageId === pending.id).length, 1);
  assert.equal(claims.filter(claim => claim.sessionId === sessionId && claim.messageId === control.id).length, 1);
  assert.equal(events().filter(event => event.type === 'turn/start').length, 2, 'no extra control-only turn');
  assert.deepEqual([...agent.inbox.nextStep, ...agent.inbox.nextTurn], []);
  // Public remove + steer may persist another splice for the same control.
  // Its identity and payload must survive; the original question is never reinserted.
  const controlInsertions = () => events().flatMap(event => event.type === 'agent/inbox/spliced'
    ? event.data.inserted.filter(message => pendingContinuationSource(message.source)?.actionId === intent.actionId) : []);
  const recoveredControls = controlInsertions();
  assert.deepEqual([...new Set(recoveredControls.map(message => message.id))], [control.id],
    'recover the existing control without creating another identity');
  for (const message of recoveredControls) {
    assert.deepEqual(message.source, control.source);
    assert.deepEqual(message.content, control.content);
  }
  assert.equal(events().filter(event => event.type === 'agent/inbox/spliced'
    && event.data.inserted.some(message => message.id === pending.id)).length, 1,
    'the original pending input is never removed and reinserted');
  const controlInsertionCount = recoveredControls.length;

  assert.equal((await executePendingContinuation(host, sessionId, intent, new AbortController().signal)).kind, 'success');
  await agent.whenIdle();
  assert.equal(model.calls.length, 2, 'a consumed retry must only acknowledge, never wake another turn');
  assert.equal(events().filter(event => event.type === 'turn/start').length, 2);
  assert.equal(claims.filter(claim => claim.messageId === pending.id).length, 1);
  assert.equal(controlInsertions().length, controlInsertionCount, 'a consumed retry must not reinsert its control');
});