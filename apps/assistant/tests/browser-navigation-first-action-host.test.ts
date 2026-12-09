import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionEvent} from '@deepseek-ai/dsh-session';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {snapshotContext} from '../src/host/browser-context.ts';
import {resolveBrowserSnapshot} from '../src/host/browser-context-retention.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

// Real official Host/Client + NativeClient/framed channel; controlled model and
// Native facts. This is not Chromium, sidebar approval or real-LLM acceptance.
const rulesURL = 'https://example.test/rules', formURL = 'https://example.test/form';
const oldDocument = 'document-rules', newDocument = 'document-form';
const rulesBody = 'CONTROLLED RULES: the name on the returned form must be FIRST-CU-NAME.';
const formBody = 'CONTROLLED NEW FORM BODY: editable name field; do not submit.';
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const tool = (name: string, args: object, step: number): StreamChunk[] => [
  {type: 'block-start', index: 0, blockType: 'tool-call'},
  {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('first-action-host-' + step), name, arguments: JSON.stringify(args)}},
  {type: 'finish', reason: {kind: 'tool-calls'}},
];
const done = (): StreamChunk[] => [{type: 'block-start', index: 0, blockType: 'text'},
  {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED FIRST ACTION TURN FINISHED'}},
  {type: 'finish', reason: {kind: 'stop'}}];
function actualObservationRef(options: GenerateOptions): string | undefined {
  const result = options.messages.findLast(message => message.role === 'tool');
  if (!result) return;
  try {
    const value: unknown = JSON.parse(result.content.filter(block => block.type === 'text').map(block => block.text).join(''));
    if (!object(value)) return;
    if (value.status === 'observed' && typeof value.ref === 'string') return value.ref;
    if (object(value.nextObservation) && typeof value.nextObservation.ref === 'string') return value.nextObservation.ref;
  } catch { /* Final scope/field assertions expose a missing observation. */ }
}

for (const order of ['navigate-first', 'observe-first'] as const) {
  test('official Host preserves first CU entry and fresh document after ' + order, {timeout: 30_000}, async t => {
    const token = randomUUID(), origin = new AbortController();
    let sid: SessionId | undefined, rid: string | undefined, field = '', currentRef: string | undefined;
    let navigations = 0, permissionRevision = 0;
    const choices: {sessionId: string; requestId: string}[] = [];
    const grants: {readRevision: number; documentId: string; requestId: string; permissionRevision: number}[] = [];
    const begins: {readRevision: number; documentId: string; requestId: string; permissionRevision: number}[] = [];
    const observes: {documentId: string; ref: string}[] = [];
    const fills: {documentId: string; requestId: string; value: string; permissionRevision: number}[] = [];
    let officialEvents: () => readonly SessionEvent[] = () => [];
    type ScopeAtNextRequest = {requestId: unknown; status: unknown; documentId: string | undefined;
      url: unknown; pageActions: unknown; bodyInRequest: boolean; toolNames: string[]; actionsBeforeRequest: number};
    let next: ScopeAtNextRequest | undefined;
    const native = createNativeFixture({navigationVersion: 2,
      permissionReply(payload, state) {
        if (payload.operation === 'grant') {
          assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, rid); assert.equal(payload.scope, 'task');
          assert.ok(typeof payload.requestId === 'string');
          const read = source.context.grants.get(String(sid));
          assert.ok(read); assert.equal(payload.readRevision, read.revision);
          const document = read.documents.find(row => row.tabId === 'A'); assert.ok(document);
          assert.equal(document.documentId, navigations ? newDocument : oldDocument, 'approval uses the actual current read document');
          permissionRevision = state.revision;
          grants.push({readRevision: read.revision, documentId: document.documentId, requestId: payload.requestId, permissionRevision});
        }
        return state;
      },
      navigationReply(method, payload) {
        if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
        if (method === 'context/navigation-end') return {ended: true};
        assert.equal(method, 'context/navigation'); assert.equal(payload.operation, 'navigate');
        assert.equal(payload.target, 'current'); assert.equal(payload.sourceId, 'A'); assert.equal(payload.url, formURL);
        assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, rid);
        assert.equal(fills.length, 0);
        if (order === 'navigate-first') {
          assert.equal(choices.length, 0); assert.equal(grants.length, 0); assert.equal(begins.length, 0); assert.equal(observes.length, 0);
        } else {
          assert.equal(choices.length, 1); assert.equal(grants.length, 1); assert.equal(begins.length, 1);
          assert.equal(observes[0]?.documentId, oldDocument);
        }
        native.navigate('A', {url: formURL, documentId: newDocument, text: formBody});
        for (const grant of source.context.grants.values()) grant.documents = grant.documents.filter(document => document.tabId !== 'A');
        currentRef = undefined; navigations++;
        return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp: source.tab.linkedStamp,
          navigation: {status: 'committed', url: formURL}, presentation: {status: 'shown'},
          ...(order === 'observe-first' ? {cuContinuation: {changeKind: 'new-document', oldDocumentId: oldDocument,
            newDocumentId: newDocument, permissionRevision}} : {})};
      },
      actionReply(method, payload) {
        assert.equal(payload.sessionId, sid); assert.equal(payload.requestId, rid);
        assert.ok(typeof payload.requestId === 'string');
        if (method === 'context/action-end') {currentRef = undefined; return {inputStopped: true};}
        const read = source.context.grants.get(String(sid)); assert.ok(read);
        const document = read.documents.find(row => row.tabId === 'A'); assert.ok(document);
        assert.equal(payload.permissionRevision, permissionRevision);
        if (method === 'context/action-begin') {
          assert.equal(payload.revision, read.revision);
          begins.push({readRevision: read.revision, documentId: document.documentId, requestId: payload.requestId, permissionRevision});
          return {accepted: true};
        }
        assert.equal(method, 'context/action'); assert.equal(payload.document.tabId, 'A');
        assert.equal(payload.document.documentId, document.documentId); assert.equal(payload.revision, read.revision);
        const identity = {sourceId: 'A', documentId: document.documentId, url: document.url, truncated: false, inputStopped: true};
        if (payload.query.operation === 'observe') {
          currentRef = randomUUID(); observes.push({documentId: document.documentId, ref: currentRef});
          return {...identity, status: 'observed', ref: currentRef,
            nodes: [{node_id: 7, form_control_type: 10, click_target_node_id: 7, in_viewport: true, label: '姓名', field_value: field}],
            view: {active: true, rootScroller: null}};
        }
        assert.equal(payload.query.operation, 'fill'); assert.equal(payload.query.nodeId, 7);
        assert.equal(document.documentId, newDocument); assert.ok(currentRef); assert.equal(payload.query.ref, currentRef);
        field = payload.query.text; currentRef = undefined;
        fills.push({documentId: document.documentId, requestId: payload.requestId, value: field, permissionRevision});
        return {...identity, status: 'applied', ref: null, nodes: [], view: null};
      },
    });
    const source = native.addTab({tabId: 'A', url: rulesURL, documentId: oldDocument, text: rulesBody});
    const removeApproval = native.browser.setActionApprovalResponder(async (_context, _surface, request) => {
      assert.equal(request.sessionId, sid); assert.equal(request.requestId, rid);
      assert.equal(request.submissionPreview, undefined); assert.equal(request.tabClose, undefined);
      choices.push({sessionId: request.sessionId, requestId: request.requestId});
      return {outcome: 'allowed-once', grantScope: 'task'};
    });
    const navigationStep = order === 'navigate-first' ? 1 : 2;
    const model = new class extends FixtureModel {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        this.calls.push(options); const step = this.calls.length;
        if (order === 'observe-first' && step === 1) {yield* tool('browser_observe', {source_id: 'A'}, step); return;}
        if (step === navigationStep) {yield* tool('browser_navigate', {url: formURL, target: 'current'}, step); return;}
        if (step === navigationStep + 1) {
          const events = officialEvents(), bySeq = new Map(events.map(event => [Number(event.seq), event]));
          const snapshot = events.flatMap(event => {const value = resolveBrowserSnapshot(event, bySeq, snapshotContext); return value ? [value] : [];}).at(-1)?.payload;
          const page = snapshot?.sources.find(row => row.id === 'A');
          const capability = snapshot?.capabilities;
          next = {requestId: snapshot?.requestId, status: snapshot?.status, documentId: page?.documentId, url: page?.url,
            pageActions: object(capability) ? capability.pageActions : undefined, bodyInRequest: JSON.stringify({system: options.system, messages: options.messages}).includes(formBody),
            toolNames: options.tools?.map(tool => tool.name) ?? [], actionsBeforeRequest: native.requests.filter(row => row.method === 'context/action').length};
          // A missing capability produces a normal answer, so final business
          // assertions, rather than a model fixture exception, are the red.
          if (options.tools?.some(tool => tool.name === 'browser_observe')) {yield* tool('browser_observe', {source_id: 'A'}, step); return;}
        }
        if (step === navigationStep + 2) {
          const ref = actualObservationRef(options);
          if (ref && options.tools?.some(tool => tool.name === 'browser_action')) {
            yield* tool('browser_action', {source_id: 'A', operation: 'fill', node_id: 7, ref, text: 'FIRST-CU-NAME'}, step); return;
          }
        }
        yield* done();
      }
    }();
    const root = await mkdtemp(join(tmpdir(), 'aegis-first-action-host-'));
    let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
    let carrier: ReturnType<typeof inProcessCarrier> | undefined;
    let client: Awaited<ReturnType<typeof createTestClient>> | undefined;
    let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
    t.after(async () => {reference?.release(); removeApproval(); try {await client?.dispose();} finally {try {await carrier?.dispose();}
      finally {try {await host?.fiber.dispose();} finally {await native.close(); await rm(root, {recursive: true, force: true});}}}});
    host = await startAssistantHost({dataRoot: root, browserContext: native.browser, skills: false, contextualTitles: false,
      model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
    carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
    const actualHost = host, actualClient = client;
    native.browser.configureSessions({createSession: async () => {sid = await actualClient.sessions.create(); return sid;},
      async verifySession(id) {await actualHost.sessionController.page({address: {kind: 'session', sessionId: id as SessionId}, maxMessages: 1}, AbortSignal.timeout(5_000));}});
    const surface = await native.open(), state = await native.browser.state(surface.id);
    assert.ok(sid); assert.equal(state.sessionId, sid); assert.ok(state.selectionKey);
    await client.sessions.refresh(); reference = client.sessions.retain(sid, {source: 'assistantView'});
    const binding = await reference.ready; officialEvents = () => actualHost.agents.get(sid!)!.session.snapshotEvents();
    const question = '回到登记表，按刚才的新规改好，先别提交。';
    const submission = binding.session.beginSubmission({mode: 'queue', text: question, attachments: []}); rid = submission.requestId;
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey, false, {id: 'first-action-host-view', signal: origin.signal});
    assert.equal((await binding.session.prompt([{type: 'text', text: question}], 'queue', undefined, submission.requestId)).ok, true);
    await waitFor(binding.eventSource, () => officialEvents().some(event => event.type === 'turn/end' && event.data.turn === 1));
    await waitFor(binding.session, value => !value.running);
    const events = officialEvents(), end = events.find(event => event.type === 'turn/end' && event.data.turn === 1);
    t.diagnostic(JSON.stringify({order,field,next,choices,grants,begins,observes,fills,navigations,
      tools: events.filter(e => e.type === 'tool/call').map(e => e.data.name),
      errors: events.filter(e => e.type === 'tool/result').filter(e => e.data.message.isError).map(e => ({callId: e.data.message.toolCallId,code:e.data.error?.code}))}));
    assert.ok(next, 'the actual next model request must complete'); assert.equal(next.requestId, rid);
    assert.equal(next.documentId, newDocument, 'Host cannot keep its pre-navigation source document when Node accepts the new one');
    assert.equal(next.url, formURL); assert.equal(next.bodyInRequest, true);
    assert.equal(next.pageActions, true, 'first CU entry stays available but remains subject to real approval');
    assert.ok(next.toolNames.includes('browser_observe')); assert.ok(next.toolNames.includes('browser_action'));
    if (order === 'navigate-first') assert.equal(next.actionsBeforeRequest, 0, 'scope refresh must not automatically Begin/observe without consent');
    assert.equal(field, 'FIRST-CU-NAME'); assert.equal(fills.length, 1); assert.equal(fills[0]?.documentId, newDocument); assert.equal(fills[0]?.requestId, rid);
    assert.equal(choices.length, 1); assert.equal(grants.length, 1); assert.equal(navigations, 1);
    const asks = events.filter(e => e.type === 'approval/asked'); assert.equal(asks.length, 1); assert.equal(asks[0]!.data.toolName, 'aegis.browser-control');
    assert.equal(events.filter(e => e.type === 'approval/decided').length, 1);
    assert.equal(events.filter(e => e.type === 'tool/result' && e.data.message.isError).length, 0);
    assert.equal(end?.type === 'turn/end' && end.data.reason.kind, 'completed');
    assert.equal(events.filter(e => e.type === 'turn/start').length, 1);
    assert.equal(events.filter(e => e.type === 'user/message' && e.data.source.kind === 'user' && 'rpcId' in e.data.source && e.data.source.rpcId === rid).length, 1);
    assert.equal(native.requests.some(row => row.payload.query?.operation === 'press-enter' || row.method === 'context/action-submit'), false);
    assert.ok(begins.some(begin => begin.documentId === newDocument && begin.requestId === rid));
    if (order === 'navigate-first') assert.equal(begins.length, 1, 'the first fresh action opens exactly one executor after approval');
  });
}
