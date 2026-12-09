import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionEvent} from '@deepseek-ai/dsh-session';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {snapshotContext} from '../src/host/browser-context.ts';
import {resolveBrowserSnapshot} from '../src/host/browser-context-retention.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

// Actual official Host/Client plus NativeBrowserClient and framed channel;
// controlled Native facts and test model, not Chromium or real-model acceptance.
const formURL = 'https://example.test/form';
const guideBody = 'CONTROLLED GUIDE BODY: update the name to GUIDE-CONTINUED.';
const initialRef = '12345678-1234-1234-1234-123456789abc';
const freshRef = '12345678-1234-1234-1234-123456789abd';
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const call = (name: string, args: object, index: number): StreamChunk[] => [
  {type: 'block-start', index: 0, blockType: 'tool-call'},
  {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('continuation-host-' + index), name, arguments: JSON.stringify(args)}},
  {type: 'finish', reason: {kind: 'tool-calls'}},
];
const answer = (): StreamChunk[] => [{type: 'block-start', index: 0, blockType: 'text'},
  {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED HOST TURN FINISHED'}}, {type: 'finish', reason: {kind: 'stop'}}];
function observationRef(options: GenerateOptions): string | undefined {
  const last = options.messages.findLast(row => row.role === 'tool');
  if (!last) return;
  try {
    const value: unknown = JSON.parse(last.content.filter(part => part.type === 'text').map(part => part.text).join(''));
    if (!object(value)) return;
    if (value.status === 'observed' && typeof value.ref === 'string') return value.ref;
    if (object(value.nextObservation) && typeof value.nextObservation.ref === 'string') return value.nextObservation.ref;
  } catch { /* A missing observation becomes a terminal business assertion, not an adapter exception. */ }
}

for (const mode of ['same-origin-proof', 'cross-origin', 'no-proof'] as const) {
  test('official Host retains only a verified v2 CU continuation: ' + mode, {timeout: 30_000}, async t => {
    const url = mode === 'cross-origin' ? 'https://other.test/guide' : 'https://example.test/guide';
    const token = randomUUID(), origin = new AbortController();
    let field = '', currentRef: string | undefined, grantEpoch = 0, nativeNavigations = 0;
    let ownedSid: SessionId | undefined, ownedRid: string | undefined;
    const fills: {value: string; documentId: string; requestId: string; permissionRevision: number}[] = [];
    const choices: {sessionId: string; requestId: string}[] = [];
    let officialEvents: () => readonly SessionEvent[] = () => [];
    type AfterNavigation = {requestId: unknown; status: unknown; pageActions: unknown; sourceDocument: unknown;
      sourceURL: unknown; guideBodyInModelRequest: boolean; toolNames: string[]; freshRef?: string};
    let afterNavigation: AfterNavigation | undefined;
    const native = createNativeFixture({navigationVersion: 2,
      permissionReply(payload, state) {if (payload.operation === 'grant') grantEpoch = state.revision; return state;},
      navigationReply(method, payload) {
        if (method === 'context/navigation-bind') return {token, sourceId: payload.sourceId, sourceStamp: payload.sourceStamp};
        if (method === 'context/navigation-end') return {ended: true};
        assert.equal(method, 'context/navigation'); assert.equal(payload.operation, 'navigate');
        assert.equal(payload.sourceId, 'A'); assert.equal(payload.target, 'current'); assert.equal(payload.url, url);
        assert.equal(payload.sessionId, ownedSid); assert.equal(payload.requestId, ownedRid);
        assert.equal(field, '小明', 'the old document was really filled before navigation');
        const oldDocumentId = source.tab.record.documentId;
        native.navigate('A', {url, documentId: 'document-guide', text: guideBody});
        currentRef = undefined; ++nativeNavigations;
        return {operation: 'navigate', dispatch: 'dispatched', targetId: 'A', targetStamp: source.tab.linkedStamp,
          navigation: {status: 'committed', url}, presentation: {status: 'shown'},
          ...(mode === 'same-origin-proof' ? {cuContinuation: {changeKind: 'new-document', oldDocumentId,
            newDocumentId: 'document-guide', permissionRevision: grantEpoch}} : {})};
      },
      actionReply(method, payload) {
        assert.ok(typeof payload.requestId === 'string' && payload.requestId.length > 0);
        assert.equal(payload.sessionId, ownedSid); assert.equal(payload.requestId, ownedRid);
        if (method === 'context/action-begin') return {accepted: true};
        if (method === 'context/action-end') {currentRef = undefined; return {inputStopped: true};}
        assert.equal(method, 'context/action'); assert.equal(payload.document.tabId, 'A');
        const identity = {sourceId: 'A', documentId: payload.document.documentId, url: payload.document.url,
          truncated: false, inputStopped: true};
        if (payload.query.operation === 'observe') {
          currentRef = payload.document.documentId === 'document-A' ? initialRef : freshRef;
          return {...identity, status: 'observed', ref: currentRef,
            nodes: [{node_id: 7, form_control_type: 10, click_target_node_id: 7, in_viewport: true, label: '姓名', field_value: field}],
            view: {active: true, rootScroller: null}};
        }
        assert.equal(payload.query.operation, 'fill'); assert.equal(payload.query.nodeId, 7);
        assert.equal(payload.query.ref, currentRef, 'each input uses the actually returned fresh observation');
        field = payload.query.text; currentRef = undefined;
        fills.push({value: field, documentId: payload.document.documentId, requestId: payload.requestId,
          permissionRevision: payload.permissionRevision});
        return {...identity, status: 'applied', ref: null, nodes: [], view: null};
      },
    });
    const source = native.addTab({tabId: 'A', url: formURL, documentId: 'document-A', text: 'CONTROLLED ORIGINAL FORM BODY'});
    const removeApproval = native.browser.setActionApprovalResponder(async (_originId, _surfaceId, request) => {
      assert.equal(request.sessionId, ownedSid); assert.equal(request.requestId, ownedRid);
      assert.equal(request.submissionPreview, undefined); assert.equal(request.tabClose, undefined);
      choices.push({sessionId: request.sessionId, requestId: request.requestId});
      return {outcome: 'allowed-once', grantScope: 'task'};
    });
    const model = new class extends FixtureModel {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        this.calls.push(options); const index = this.calls.length;
        if (index === 1) {yield* call('browser_observe', {source_id: 'A'}, index); return;}
        if (index === 2) {
          const ref = observationRef(options);
          if (ref && options.tools?.some(tool => tool.name === 'browser_action')) {
            yield* call('browser_action', {source_id: 'A', operation: 'fill', node_id: 7, ref, text: '小明'}, index); return;
          }
        }
        if (index === 3 && options.tools?.some(tool => tool.name === 'browser_navigate')) {
          yield* call('browser_navigate', {url, target: 'current'}, index); return;
        }
        if (index === 4) {
          const rows = officialEvents(), bySeq = new Map(rows.map(event => [Number(event.seq), event]));
          const snapshot = rows.flatMap(event => {const value = resolveBrowserSnapshot(event, bySeq, snapshotContext); return value ? [value] : [];}).at(-1);
          const value = snapshot?.payload, capability = value?.capabilities;
          const page = value?.sources.find(row => row.id === 'A');
          let controls: unknown;
          const section = snapshot?.sections.find(row => row.name === 'aegis.browser-navigation-controls');
          if (section) {try {controls = JSON.parse(section.text.slice(section.text.lastIndexOf('\n') + 1));} catch { /* Recorded below. */ }}
          const ref = object(controls) && controls.sourceId === 'A' && controls.documentId === 'document-guide'
            && typeof controls.ref === 'string' ? controls.ref : undefined;
          afterNavigation = {requestId: value?.requestId, status: value?.status,
            pageActions: object(capability) ? capability.pageActions : undefined, sourceDocument: page?.documentId,
            sourceURL: page?.url, guideBodyInModelRequest: JSON.stringify({system: options.system, messages: options.messages}).includes(guideBody),
            toolNames: options.tools?.map(tool => tool.name) ?? [], ...(ref ? {freshRef: ref} : {})};
          // Missing scope is deliberately handled as a normal final answer so
          // the red is the final field/context oracle, not a model exception.
          if (afterNavigation.pageActions === true && afterNavigation.guideBodyInModelRequest && ref
            && options.tools?.some(tool => tool.name === 'browser_action')) {
            yield* call('browser_action', {source_id: 'A', operation: 'fill', node_id: 7, ref, text: 'GUIDE-CONTINUED'}, index); return;
          }
        }
        yield* answer();
      }
    }();
    let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
    let carrier: ReturnType<typeof inProcessCarrier> | undefined;
    let client: Awaited<ReturnType<typeof createTestClient>> | undefined;
    let reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
    const base = fileURLToPath(new URL('../.artifacts/browser-navigation-continuation-host/', import.meta.url));
    await mkdir(base, {recursive: true}); const root = await mkdtemp(join(base, 'profile-'));
    t.after(async () => {reference?.release(); removeApproval(); try {await client?.dispose();} finally {try {await carrier?.dispose();}
      finally {try {await host?.fiber.dispose();} finally {await native.close(); await rm(root, {recursive: true, force: true});}}}});
    host = await startAssistantHost({dataRoot: root, browserContext: native.browser, skills: false, contextualTitles: false,
      model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
    carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
    const officialHost = host, currentClient = client;
    native.browser.configureSessions({createSession: async () => {ownedSid = await currentClient.sessions.create(); return ownedSid;},
      async verifySession(id) {await officialHost.sessionController.page({address: {kind: 'session', sessionId: id as SessionId}, maxMessages: 1}, AbortSignal.timeout(5_000));}});
    const surface = await native.open(), state = await native.browser.state(surface.id);
    assert.ok(ownedSid); assert.equal(state.sessionId, ownedSid); assert.ok(state.selectionKey);
    const sid = ownedSid; await client.sessions.refresh(); reference = client.sessions.retain(sid, {source: 'assistantView'});
    const binding = await reference.ready; officialEvents = () => officialHost.agents.get(sid)!.session.snapshotEvents();
    const text = '先填写姓名，再在当前标签查看指南并按说明改好。';
    const submission = binding.session.beginSubmission({mode: 'queue', text, attachments: []}); ownedRid = submission.requestId;
    await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey, false,
      {id: 'official-continuation-host-view', signal: origin.signal});
    assert.equal((await binding.session.prompt([{type: 'text', text}], 'queue', undefined, submission.requestId)).ok, true);
    await waitFor(binding.eventSource, () => officialEvents().some(event => event.type === 'turn/end' && event.data.turn === 1));
    await waitFor(binding.session, value => !value.running);
    const rows = officialEvents(), end = rows.find(event => event.type === 'turn/end' && event.data.turn === 1);
    const safeRequests = native.requests.map(row => ({method: row.method, sessionId: row.payload.sessionId, requestId: row.payload.requestId,
      permissionRevision: row.payload.permissionRevision, operation: row.payload.query?.operation ?? row.payload.operation,
      documentId: row.payload.document?.documentId, scope: row.payload.scope}));
    const traces = process.env.AEGIS_TEST_CONTINUATION_HOST_TRACE_DIR ?? join(base, 'traces'); await mkdir(traces, {recursive: true});
    await writeFile(join(traces, `${mode}-${process.pid}-${Date.now()}.json`), JSON.stringify({mode, sid, requestId: ownedRid,
      field, fills, afterNavigation, choices, nativeNavigations, safeRequests,
      events: rows.filter(event => event.type === 'tool/call' || event.type === 'tool/result' || event.type === 'approval/asked'
        || event.type === 'approval/decided' || event.type === 'turn/start' || event.type === 'turn/end'),
    }, null, 2));
    assert.equal(end?.type === 'turn/end' && end.data.reason.kind, 'completed');
    assert.equal(nativeNavigations, 1); assert.equal(choices.length, 1);
    assert.deepEqual(fills[0], {value: '小明', documentId: 'document-A', requestId: ownedRid, permissionRevision: 1});
    const grants = native.requests.filter(row => row.method === 'context/action-permission' && row.payload.operation === 'grant');
    assert.equal(grants.length, 1); assert.equal(grants[0]!.payload.scope, 'task'); assert.equal(grants[0]!.payload.requestId, ownedRid);
    assert.equal(rows.filter(event => event.type === 'approval/asked').length, 1);
    assert.equal(rows.filter(event => event.type === 'approval/decided').length, 1);
    assert.ok(afterNavigation, 'the actual next model request completed rather than throwing a missing-tool assertion');
    assert.equal(afterNavigation.requestId, ownedRid);
    if (mode === 'same-origin-proof') {
      assert.equal(field, 'GUIDE-CONTINUED', 'the verified live continuation survives Host pre-step and really fills the new document');
      assert.equal(afterNavigation.status, 'ready'); assert.equal(afterNavigation.pageActions, true);
      assert.equal(afterNavigation.sourceDocument, 'document-guide'); assert.equal(afterNavigation.sourceURL, url);
      assert.equal(afterNavigation.guideBodyInModelRequest, true); assert.equal(afterNavigation.freshRef, freshRef);
      assert.deepEqual(fills[1], {value: 'GUIDE-CONTINUED', documentId: 'document-guide', requestId: ownedRid, permissionRevision: 1});
      assert.equal(fills.length, 2);
      assert.deepEqual(native.requests.filter(row => row.method === 'context/action-begin').map(row => row.payload.permissionRevision), [1, 1]);
    } else {
      assert.equal(field, '小明'); assert.equal(fills.length, 1);
      assert.equal(afterNavigation.status, 'unavailable'); assert.equal(afterNavigation.pageActions, false);
      assert.equal(afterNavigation.guideBodyInModelRequest, false); assert.equal(afterNavigation.freshRef, undefined);
      assert.equal(native.requests.filter(row => row.method === 'context/action-begin').length, 1);
    }
  });
}
