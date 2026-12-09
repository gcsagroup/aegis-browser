import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import type {GenerateOptions, StreamChunk, LlmResolvedModelInfo} from '@deepseek-ai/dsh-llm';
import {ReasoningEffortId} from '@deepseek-ai/dsh-llm';
import type {ModelSelection} from '@deepseek-ai/dsh-api-session-controller/types';
import type {} from '@deepseek-ai/dsh-token-meter';
import {setTimeout as delay} from 'node:timers/promises';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {createAssistantHttpTransport} from '../src/client/http-transport.ts';
import {createTestClient} from './support/client.ts';
import {publishedClientModules, waitFor} from './support/runtime.ts';
import {InterjectionModel} from './support/interjection-model.ts';
import {INTERJECTION_CANCELLED, INTERJECTION_STALE, INTERJECTION_UNCONFIRMED, type InterruptionTarget} from '../src/interruption.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {stoppedHistoryPublication, publicationMatchesKnownOrigins, STOPPED_HISTORY_PREFIX} from '../src/stopped-history.ts';
import {verifiedStoppedHistoryInputs} from '../src/host/stopped-history.ts';
import {conversationText} from '../src/client/conversation-export.ts';
import {settleModelWrites} from '../src/host/model-selection.ts';

async function setup(t: TestContext, options: {holdStop?: boolean; loseReceipt?: boolean; holdPreparation?: boolean; handoff?: boolean} = {}) {
  const base = fileURLToPath(new URL('../.artifacts/interruption-host/', import.meta.url)); await mkdir(base, {recursive: true});
  const root = await mkdtemp(join(base, 'home-'));
  const model = new class extends InterjectionModel {
    readonly requests: GenerateOptions[] = [];
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.requests.push(options); yield* super.stream(options);
    }
  };
  if (options.handoff) {
    const models = model.listModels.bind(model);
    const declared = (value: Awaited<ReturnType<typeof models>>[number]): LlmResolvedModelInfo => ({...value,
      context: {contextWindow: 32768},
      reasoning: {efforts: ['low', 'high'].map(id => ({id: ReasoningEffortId(id), name: id})), defaultEffort: ReasoningEffortId('low')}});
    model.listModels = async provider => (await models(provider)).map(declared);
    // listModels is advisory; the official base resolveModel deliberately does
    // not consult it. The exact test route must declare its real capabilities.
    model.resolveModel = async (provider, id, signal) => {
      signal?.throwIfAborted(); const value = (await models(provider)).find(value => value.id === id);
      signal?.throwIfAborted(); assert.ok(value, 'only the registered controlled model may resolve'); return declared(value);
    };
  }
  const stopping = Promise.withResolvers<void>(), releaseStop = Promise.withResolvers<void>();
  const preparing = Promise.withResolvers<void>(), releasePreparation = Promise.withResolvers<void>();
  const host = await startAssistantHost({dataRoot: root, skills: false, model: {provider: 'interruption-test', model: 'interjection'},
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['interruption-test'], model));
      if (options.holdPreparation) ctx.on('agent/created', ({agent}) => {
        agent.ctx.on('agent/pre-step', async (step, next) => {
          if (step.turn === 1 && step.step === 2) {
            const stopped = Promise.withResolvers<never>(), abort = () => stopped.reject(step.signal.reason);
            step.signal.addEventListener('abort', abort, {once: true}); preparing.resolve();
            try {step.signal.throwIfAborted(); await Promise.race([releasePreparation.promise, stopped.promise]);}
            finally {step.signal.removeEventListener('abort', abort);}
          }
          return next();
        });
        return undefined;
      });
      if (options.holdStop) ctx.on('agent/created', ({agent}) => {
        // Fault injection on this test Agent only: withhold its public idle
        // receipt. The real cancel, journal and HTTP admission still run.
        const whenIdle = agent.whenIdle.bind(agent);
        agent.whenIdle = async () => {stopping.resolve(); await releaseStop.promise; await whenIdle();};
        return undefined;
      });}});
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
  let lose = options.loseReceipt === true;
  const makeClient = async () => {
    const http = await createAssistantHttpTransport({token, baseURL: app.origin, async fetch(input, init) {
      const request = new Request(input, init), headers = new Headers(request.headers); headers.set('origin', app.origin);
      const body = new URL(request.url).pathname.endsWith('/session/prompt') ? await request.clone().json() as {interruption?: unknown} : undefined;
      const response = await fetch(request, {headers});
      if (lose && body?.interruption) {
        const actual = await response.clone().json() as {result?: {ok?: boolean; error?: {code?: string; message?: string}}};
        assert.equal(actual.result?.ok, true, 'lost-receipt injection requires a genuinely accepted prompt: '+JSON.stringify(actual.result?.error));
        lose = false; await response.text(); return Response.json({error: 'controlled lost receipt'}, {status: 503});
      }
      return response;
    }});
    const client = await createTestClient(http.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
    return {http, client};
  };
  const connections = [await makeClient()], first = connections[0]!;
  const sid = await first.client.sessions.create(), references: {release(): void}[] = [];
  const retain = async (connection: typeof first) => {const reference = connection.client.sessions.retain(sid, {source: 'assistantView'});
    references.push(reference); return reference.ready;};
  const binding = await retain(first);
  t.after(async () => {model.release.resolve(); releaseStop.resolve(); releasePreparation.resolve(); for (const ref of references) ref.release();
    for (const connection of connections) {await connection.client.dispose(); await connection.http.dispose();}
    await app.dispose(); await host.fiber.dispose(); assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, {recursive: true, force: true});});
  const events = () => structuredClone(binding.eventSource.getSnapshot().entries.map(entry => entry.event));
  const send = async (text: string, mode: 'queue'|'steer' = 'queue', target?: InterruptionTarget, selection?: ModelSelection) => {
    const submission = binding.session.beginSubmission({mode, text, attachments: []});
    if (target) first.http.rememberSubmissionInterruption(submission.requestId, target, selection);
    const content = [{type: 'text' as const, text}];
    const result = await binding.session.prompt(content, mode, undefined, submission.requestId);
    return {result, repeat: () => binding.session.prompt(content, mode, undefined, submission.requestId), requestId: submission.requestId};
  };
  await send('first task'); await model.entered.promise;
  await waitFor(binding.eventSource, () => events().some(e => e.type === 'turn/start'));
  const start = events().find(e => e.type === 'turn/start')!;
  assert.equal(start.type, 'turn/start');
  const target = {turn: start.data.turn, startSeq: Number(start.seq)};
  return {host, sid, binding, model, send, events, target, stopping, releaseStop, preparing, http: first.http,
    async secondView() {const next = await makeClient(); connections.push(next); await next.client.sessions.refresh(); return retain(next);}};
}

test('send-time model handoff stops once, commits after settlement and lost-receipt replay cannot reselect or execute twice',{timeout:25000},async t=>{
  const h=await setup(t,{handoff:true,loseReceipt:true});
  const choice={provider:'interruption-test',model:'interjection',reasoningEffort:ReasoningEffortId('high')};
  const sent=await h.send('换个问题','queue',h.target,choice);assert.equal(sent.result.ok,false,'only the receipt was lost');
  await waitFor(h.binding.eventSource,()=>h.events().some(e=>e.type==='turn/end'&&e.data.turn===2));
  assert.equal((await sent.repeat()).ok,true);assert.equal(h.model.cancelled,1);assert.equal(h.model.requests.length,2);
  assert.equal(h.model.requests[1]!.reasoningEffort,'high');
  const events=h.events(),choices=events.filter(e=>e.type==='model/selection'),end=events.find(e=>e.type==='turn/end'&&e.data.turn===1);
  assert.ok(end?.type==='turn/end');assert.equal(end.data.reason.kind,'aborted');assert.equal(choices.length,1);assert.ok(choices[0]!.seq>end.seq);
  assert.equal(events.filter(e=>e.type==='user/message'&&e.data.source.kind==='user'&&'rpcId'in e.data.source&&e.data.source.rpcId===sent.requestId).length,1);
});

test('Stop during a model handoff preserves the unaccepted message and cannot later apply its choice or prompt',{timeout:25000},async t=>{
  const h=await setup(t,{handoff:true,holdStop:true}),other=await h.secondView();
  const choice={provider:'interruption-test',model:'interjection',reasoningEffort:ReasoningEffortId('high')};
  const pending=h.send('不要迟发','queue',h.target,choice);await h.stopping.promise;assert.equal((await other.session.cancel()).ok,true);
  const sent=await pending;assert.equal(sent.result.ok,false);h.releaseStop.resolve();await delay(50);
  assert.equal(h.model.requests.length,1);assert.equal(h.events().filter(e=>e.type==='model/selection').length,0);
  assert.equal(h.events().some(e=>e.type==='user/message'&&e.data.source.kind==='user'&&'rpcId'in e.data.source&&e.data.source.rpcId===sent.requestId),false);
});

test('Stop during an official unabortable select permits its real commit but never admits or resumes the new prompt', {timeout: 25_000}, async t => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  t.after(() => {release.resolve();});
  const h = await setup(t, {handoff: true}), other = await h.secondView();
  const owner = h.host.agents.get(h.sid); assert.ok(owner);
  const choice = {provider: 'interruption-test', model: 'interjection', reasoningEffort: ReasoningEffortId('high')};
  const originalSelect = h.host.sessionController.selectModel.bind(h.host.sessionController);
  const originalResolve = h.host.llm.resolveCallConfig.bind(h.host.llm);
  let selecting = false, selections = 0, accepted = 0;
  t.mock.method(h.host.sessionController, 'selectModel', async (request: Parameters<typeof originalSelect>[0]) => {
    assert.deepEqual(request, {sessionId: h.sid, ...choice}); ++selections; selecting = true;
    try {return await originalSelect(request);} finally {selecting = false;}
  });
  // The real Controller has entered its private admission lock. Hold its real
  // configuration resolution before model/selection; do not fake a commit or
  // return value. rc.1 does not pass this call a cancellation signal.
  t.mock.method(h.host.llm, 'resolveCallConfig', async (...args: Parameters<typeof originalResolve>) => {
    const [config, signal] = args;
    if (selecting && config.provider === choice.provider && config.model === choice.model && config.reasoningEffort === choice.reasoningEffort) {
      assert.equal(signal, undefined); entered.resolve(); await release.promise;
    }
    return originalResolve(...args);
  });
  const text = 'THIS MESSAGE MUST REMAIN UNACCEPTED';
  const submission = h.binding.session.beginSubmission({mode: 'queue', text, attachments: [], onAccept: () => {++accepted;}});
  h.http.rememberSubmissionInterruption(submission.requestId, h.target, choice);
  const pending = h.binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId);
  try {
    await entered.promise;
    const beforeStop = owner.session.snapshotEvents(), start = beforeStop.find(event => event.type === 'turn/start');
    assert.ok(start?.type === 'turn/start');
    assert.deepEqual({turn: start.data.turn, startSeq: Number(start.seq)}, h.target);
    const ended = beforeStop.filter(event => event.type === 'turn/end' && event.data.turn === h.target.turn);
    assert.equal(ended.length, 1); const ending = ended[0]; assert.ok(ending?.type === 'turn/end');
    assert.equal(ending.data.reason.kind, 'aborted');
    assert.equal(beforeStop.filter(event => event.type === 'model/selection').length, 0);
    assert.equal((await other.session.cancel()).ok, true, 'another view can Stop while the official selection is outstanding');
    const stopSeq = Number(owner.session.snapshotEvents().at(-1)!.seq);
    release.resolve();
    const result = await pending; assert.equal(result.ok, false);
    await owner.whenIdle(); await settleModelWrites(h.host);
    const events = (await h.host.sessionQuery.readSession(h.sid)).events;
    const committed = events.filter(event => event.type === 'model/selection');
    assert.equal(committed.length, 1, 'the official, non-cancellable setting really committed');
    assert.ok(committed[0]!.seq > stopSeq, 'the commit was released only after Stop acknowledged');
    assert.deepEqual(committed[0]!.data, choice); assert.deepEqual(owner.model.current(), choice);
    assert.equal(h.host.agents.get(h.sid), owner); assert.equal(selections, 1);
    assert.equal(accepted, 0, 'the official Client never calls the draft acceptance callback');
    assert.equal(events.some(event => event.type === 'agent/inbox/spliced' && event.data.inserted.some(message =>
      message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === submission.requestId)), false);
    assert.equal(events.some(event => event.type === 'user/message' && event.data.source.kind === 'user'
      && 'rpcId' in event.data.source && event.data.source.rpcId === submission.requestId), false);
    assert.equal(events.filter(event => event.type === 'turn/start').length, 1);
    assert.equal(events.filter(event => event.type === 'request/header').length, 1);
    assert.equal(h.model.requests.length, 1); assert.equal(h.model.cancelled, 1);
    assert.equal(owner.inbox.nextStep.length, 0); assert.equal(owner.inbox.nextTurn.length, 0);
  } finally {release.resolve(); await pending.catch(() => {});}
});

test('a stale target cannot cancel, select or admit a send-time model handoff', {timeout: 25_000}, async t => {
  const h = await setup(t, {handoff: true});
  const choice = {provider: 'interruption-test', model: 'interjection', reasoningEffort: ReasoningEffortId('high')};
  const sent = await h.send('STALE MODEL HANDOFF', 'queue', {...h.target, startSeq: h.target.startSeq + 1}, choice);
  assert.equal(sent.result.ok, false); if (!sent.result.ok) assert.equal(sent.result.error.message, INTERJECTION_STALE);
  const events = (await h.host.sessionQuery.readSession(h.sid)).events;
  assert.equal(h.model.cancelled, 0); assert.equal(h.model.requests.length, 1);
  assert.equal(events.filter(event => event.type === 'model/selection').length, 0);
  assert.equal(events.some(event => event.type === 'agent/inbox/spliced' && event.data.inserted.some(message =>
    message.source.kind === 'user' && 'rpcId' in message.source && message.source.rpcId === sent.requestId)), false);
  assert.equal(events.some(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && 'rpcId' in event.data.source && event.data.source.rpcId === sent.requestId), false);
});

test('older pending input refuses a cross-model handoff before cancellation and keeps its original owner',{timeout:25000},async t=>{
  const h=await setup(t,{handoff:true});await h.send('older queued task');
  const choice={provider:'interruption-test',model:'interjection',reasoningEffort:ReasoningEffortId('high')};
  const sent=await h.send('新的问题','queue',h.target,choice);assert.equal(sent.result.ok,false);assert.equal(h.model.cancelled,0);
  assert.equal(h.events().filter(e=>e.type==='model/selection').length,0);assert.equal(h.model.requests.length,1);
});

test('interrupt preserves official pending order and a lost receipt retry does not cancel or duplicate the correction', {timeout: 25000}, async t => {
  const h = await setup(t, {loseReceipt: true});
  await h.send('older step', 'steer'); await h.send('older turn');
  const correction = await h.send('corrected direction', 'queue', h.target);
  assert.equal(correction.result.ok, false, 'Only the HTTP receipt was lost');
  await waitFor(h.binding.eventSource, () => h.events().some(e => e.type === 'turn/end' && e.data.turn === 3));
  assert.equal((await correction.repeat()).ok, true);
  assert.equal(h.model.cancelled, 1); assert.equal(h.model.calls.length, 3);
  const userTexts = projectTranscript(h.events()).rows.flatMap(row => row.kind === 'user' ? [row.text] : []);
  assert.deepEqual(userTexts, ['first task', 'older step', 'older turn', 'corrected direction']);
  assert.equal(h.events().filter(e => e.type === 'user/message' && 'rpcId' in e.data.source && e.data.source.rpcId === correction.requestId).length, 1);
});

test('an interrupt during claimed preparation preserves the input once as proven history in the next real request', {timeout: 25000}, async t => {
  const h = await setup(t, {holdPreparation: true});
  const guide = await h.send('older step', 'steer'); assert.equal(guide.result.ok, true);
  await h.preparing.promise;
  assert.equal(h.model.requests.length, 1, 'the claimed guide must not have entered a model request');
  await h.send('older turn');
  assert.equal((await h.send('corrected direction', 'queue', h.target)).result.ok, true);
  await waitFor(h.binding.eventSource, () => h.events().some(e => e.type === 'turn/end' && e.data.turn === 3));
  const events = Array.from((await h.host.sessionQuery.readSession(h.sid)).events), last = h.model.requests.at(-1)!;
  const history = last.messages.filter(message => message.source?.kind === 'aegis-stopped-history'
    && message.content.some(block => block.type === 'text' && block.text === 'older step'));
  assert.equal(history.length, 1, 'actual adapter input must retain the claimed original exactly once, as history');
  assert.ok(history[0]!.content.some(block => block.type === 'text' && block.text === STOPPED_HISTORY_PREFIX));
  const publication = events.map(stoppedHistoryPublication).find(value => value?.source.originalInput.id === guide.requestId);
  assert.ok(publication?.source.claimSeq !== undefined, 'the proof must cite the exact insertion, claim and stopped boundary');
  assert.equal(publication.source.originalId, history[0]!.id);
  assert.equal(verifiedStoppedHistoryInputs(events).filter(message => message.id === history[0]!.id).length, 1);
  for (const sourceEventSeqs of [[], [publication.event.seq, publication.event.seq, publication.event.seq]]) {
    assert.equal(stoppedHistoryPublication({...publication.event, sourceEventSeqs}), undefined,
      'optional event-level citations, when present, must be complete and exact');
  }
  assert.deepEqual(projectTranscript(events).rows.flatMap(row => row.kind === 'user' ? [row.text] : []),
    ['first task', 'older step', 'older turn', 'corrected direction']);
  assert.equal(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user'
    && event.data.content.some(block => block.type === 'text' && block.text === 'older step')).length, 0,
    'historical recovery cannot masquerade as a newly executed old task');
  assert.equal(h.model.requests.length, 3); assert.equal(h.model.cancelled, 1);
  assert.equal(events.filter(event => event.type === 'tool/call').length, 0, 'history recovery must not replay a task or its tools');
  const exported = conversationText(events);
  assert.equal(exported.split('older step').length - 1, 1); assert.equal(exported.includes(STOPPED_HISTORY_PREFIX), false);
  for (const reason of ['aegis-user-interjection-extra', 'aegis-browser-executor-retired', 'budget-limit', 'disposed']) {
    const unrelated: typeof events = events.map(event => event.type === 'turn/end' && event.seq === publication.source.endSeq
      ? {...event, data: {...event.data, reason: {kind: 'aborted' as const, reason: {kind: 'hook' as const, reason}}}} : event);
    assert.equal(publicationMatchesKnownOrigins(publication, unrelated), false, 'similar or unrelated hook reasons must not authorize a publication');
    assert.equal(verifiedStoppedHistoryInputs(unrelated).some(message => message.id === history[0]!.id), false);
  }
});

test('a stale interruption target cannot stop a running request or admit the correction', {timeout: 20000}, async t => {
  const h = await setup(t);
  const sent = await h.send('stale correction', 'queue', {...h.target, startSeq: h.target.startSeq + 1});
  assert.equal(sent.result.ok, false); if (!sent.result.ok) assert.equal(sent.result.error.message, INTERJECTION_STALE);
  assert.equal(h.model.cancelled, 0); assert.equal(h.model.calls.length, 1);
});

test('Stop from a second view cancels the pending interrupt admission without a late automatic send', {timeout: 25000}, async t => {
  const h = await setup(t, {holdStop: true}), other = await h.secondView();
  const pending = h.send('must remain unsent', 'queue', h.target); await h.stopping.promise;
  assert.equal((await other.session.cancel()).ok, true);
  const sent = await pending; assert.equal(sent.result.ok, false);
  if (!sent.result.ok) assert.equal(sent.result.error.message, INTERJECTION_CANCELLED);
  h.releaseStop.resolve(); await waitFor(h.binding.session, value => !value.running); await delay(50);
  assert.equal(h.model.calls.length, 1);
  const resolved = await h.host.sessionController.resolveAgent(h.sid); assert.ok('agent' in resolved);
  assert.equal(resolved.agent.inbox.nextTurn.length, 0); assert.equal(resolved.agent.inbox.nextStep.length, 0);
});

test('an interrupt convergence timeout never dispatches the message after the original turn eventually settles', {timeout: 20000}, async t => {
  const h = await setup(t, {holdStop: true});
  const sent = await h.send('must not send after timeout', 'queue', h.target);
  assert.equal(sent.result.ok, false); if (!sent.result.ok) assert.equal(sent.result.error.message, INTERJECTION_UNCONFIRMED);
  h.releaseStop.resolve(); await waitFor(h.binding.session, value => !value.running); await delay(50);
  assert.equal(h.model.calls.length, 1);
});

test('closing the owning view while stopping prevents the unaccepted prompt from being sent later', {timeout: 20000}, async t => {
  const h = await setup(t, {holdStop: true});
  const pending = h.send('closed view correction', 'queue', h.target); await h.stopping.promise;
  await h.http.dispose(); await pending; h.releaseStop.resolve(); await delay(80);
  assert.equal(h.model.calls.length, 1);
});
