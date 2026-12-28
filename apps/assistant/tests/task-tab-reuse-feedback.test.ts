import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {NATIVE_CREATED_TAB_READY_READ_VERSION} from '../src/browser/actions.ts';
import {projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {createNativeFixture} from './support/native.ts';
import {createTestClient} from './support/client.ts';
import {FixtureModel, inProcessCarrier, publishedClientModules, waitFor} from './support/runtime.ts';

const source = 'source', child = 'read-child', start = 'https://example.test/', target = start + 'guide?part=1';
function replay(body: unknown, options: {name?: string; isError?: boolean; url?: string; sourceId?: string} = {}) {
  const events: TranscriptEvent[] = []; let seq = 0;
  const add = (type: TranscriptEvent['type'], data: unknown) => events.push({seq: ++seq, time: 1000 + seq, type, data} as TranscriptEvent);
  add('turn/start', {turn: 1}); add('step/start', {turn: 1, step: 1});
  add('tool/call', {turn: 1, step: 1, callId: 'reuse', name: options.name ?? 'browser_open_tab', arguments: JSON.stringify({source_id: options.sourceId ?? source, url: options.url ?? target})});
  add('tool/result', {turn: 1, step: 1, message: {toolCallId: 'reuse', isError: options.isError ?? false, content: [{type: 'text', text: JSON.stringify(body)}]}});
  add('turn/end', {turn: 1, reason: {kind: 'completed'}});
  return {events, record: projectExecutionRecords(events).get(1)![0]!, row: projectTranscript(events).rows.find(r => r.kind === 'turn')!};
}
const reused = {status: 'existing-task-tab', createdTabId: child, url: target};

test('the exact Host reuse receipt is a known reuse, not a newly dispatched/created/shown action', () => {
  const p = replay(reused); assert.equal(p.record.state, 'succeeded'); assert.match(p.record.text, /复用/);
  assert.doesNotMatch(p.record.text, /已创建|已展示|新建/); assert.equal(p.row.kind === 'turn' && p.row.actionNotice, undefined);
});
for (const [label, body, options] of [
  ['empty child', {...reused, createdTabId: ''}, {}], ['source as child', {...reused, createdTabId: source}, {}],
  ['wrong destination', {...reused, url: start + 'other'}, {}], ['unsupported scheme', {...reused, url: 'javascript:bad()'}, {url: 'javascript:bad()'}],
  ['URL credentials', {...reused, url: 'https://user:pass@example.test/guide'}, {url: 'https://user:pass@example.test/guide'}],
  ['contradictory unknown', {...reused, operationOutcome: 'unknown'}, {}], ['additional field', {...reused, inputStopped: true}, {}],
  ['empty source argument', reused, {sourceId: ''}], ['different tool', reused, {name: 'browser_action'}],
  ['MCP lookalike tool', reused, {name: 'mcp__playwright-mcp__browser_open_tab'}], ['error body lookalike', reused, {isError: true}],
] as const) test('reuse cannot declassify unknown: ' + label, () => {assert.equal(replay(body, options).record.state, 'unknown');});

test('actual official Host explicit open and verified read yields a precise reusable receipt without search navigating implicitly', {timeout: 30_000}, async t => {
  const home = await mkdtemp(join(tmpdir(), 'aegis-reuse-feedback-'));
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined, client: Awaited<ReturnType<typeof createTestClient>> | undefined;
  let carrier: ReturnType<typeof inProcessCarrier> | undefined, reference: ReturnType<Awaited<ReturnType<typeof createTestClient>>['sessions']['retain']> | undefined;
  const body = 'Official controlled guide body, verified through the created-document read.';
  let opens = 0;
  const native = createNativeFixture({actionsVersion: NATIVE_CREATED_TAB_READY_READ_VERSION, preauthorizedActions: true,
    actionReply(method, payload) {
      if (method === 'context/action-begin') return {accepted: true};
      if (method === 'context/action-end') return {inputStopped: true};
      assert.equal(method, 'context/action'); assert.equal(payload.document.tabId, source);
      const receipt = {sourceId: source, documentId: payload.document.documentId, url: start, nodes: [], truncated: false, inputStopped: true, ref: null, view: null};
      if (payload.query.operation === 'observe') return {...receipt, status: 'observed', ref: '12345678-1234-1234-1234-123456789abc', view: {active: true, rootScroller: null}};
      assert.equal(payload.query.operation, 'open-tab'); assert.equal(payload.query.url, target); opens++;
      native.addTab({tabId: child, url: target, documentId: 'verified-child-document', creation: {kind: 'assistant-task', userInitiated: false, sourceTabId: source, sourceSessionId: payload.sessionId}});
      return {...receipt, status: 'applied', createdTabId: child};
    }, pageReply(payload) {
      assert.equal(payload.document.tabId, child); assert.equal(payload.document.documentId, 'verified-child-document');
      if (payload.query.kind === 'find') return {text: '', truncated: false, page: {
        contentVersion: 'a'.repeat(64), totalBytes: Buffer.byteLength(body), scanTruncated: false,
        offset: 0, endOffset: Buffer.byteLength(body), nextOffset: null, nextSectionIndex: null,
        status: 'complete', text: '', matchCount: 1, matches: [{offset: 9, text: 'controlled guide', heading: false}],
        sections: [], headingPreviews: [], headingPreviewsTruncated: false,
      }};
      assert.equal(payload.query.kind, 'read'); assert.equal(payload.query.contentVersion, 'a'.repeat(64)); assert.equal(payload.query.offset, 0);
      return {text: body, truncated: false, page: {contentVersion: 'a'.repeat(64), totalBytes: Buffer.byteLength(body), scanTruncated: false, offset: 0, endOffset: Buffer.byteLength(body), nextOffset: null, nextSectionIndex: null, status: 'complete', text: body, matchCount: 0, matches: [], sections: []}};
    }});
  t.after(async () => {reference?.release(); try {await client?.dispose();} finally {try {await carrier?.dispose();} finally {try {await host?.fiber.dispose();} finally {await native.close(); assert.equal(dirname(resolve(home)), resolve(tmpdir())); await rm(home, {recursive: true, force: true});}}}});
  native.addTab({tabId: source, url: start});
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options); const index = this.calls.length;
      const steps: {name: string; args: Record<string, unknown>}[] = [
        {name: 'web_search', args: {query: 'controlled guide'}},
        {name: 'browser_observe', args: {source_id: source}},
        {name: 'browser_open_tab', args: {source_id: source, url: target}},
        {name: 'find_in_page', args: {source_id: child, query: 'controlled guide'}},
        {name: 'read_page', args: {source_id: child}},
        {name: 'browser_observe', args: {source_id: source}},
        {name: 'browser_open_tab', args: {source_id: source, url: target}},
      ];
      const step = steps[index - 1];
      if (step) {
        if (index === 2) assert.equal(opens, 0, 'search results alone must not open or read a browser tab');
        if (index === 5) {
          const found = options.messages.findLast(message => message.role === 'tool' && message.toolCallId === 'reuse-4');
          assert.ok(found?.role === 'tool'); assert.equal(found.isError, false);
          const value = JSON.parse(found.content.flatMap(part => part.type === 'text' ? [part.text] : []).join(''));
          assert.deepEqual(value.pageRef, {documentId: 'verified-child-document', contentVersion: 'a'.repeat(64), offset: 0});
          step.args.ref = value.pageRef;
        }
        assert.ok(options.tools?.some(tool => tool.name === step.name));
        yield {type: 'block-start', index: 0, blockType: 'tool-call'};
        yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('reuse-' + index), name: step.name, arguments: JSON.stringify(step.args)}};
        yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
      }
      yield {type: 'block-start', index: 0, blockType: 'text'}; yield {type: 'block-end', index: 0, block: {type: 'text', text: 'CONTROLLED REUSE COMPLETE'}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }();
  host = await startAssistantHost({dataRoot: home, skills: false, contextualTitles: false, browserContext: native.browser, model: {provider: 'fixture-only', model: 'fixture'},
    search: {id: 'exa-mcp', async search(request) {return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false, sources: [{url: target, title: 'Controlled guide', snippet: 'Index snippet only.'}]};}},
    prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
  carrier = inProcessCarrier(host); client = await createTestClient(carrier.transport, publishedClientModules());
  await waitFor(client.connection.generation, value => value !== undefined);
  native.browser.configureSessions({createSession: () => client!.sessions.create(), async verifySession() {}});
  const surface = await native.open(), state = await native.browser.state(surface.id); assert.ok(state.sessionId && state.selectionKey);
  const sid = state.sessionId as SessionId; reference = client.sessions.retain(sid, {source: 'assistantView'}); const binding = await reference.ready;
  const question = '从 Example 官网查找官方使用指南，打开并核对内容，重复打开时复用它。'; const submission = binding.session.beginSubmission({mode: 'queue', text: question, attachments: []});
  await native.browser.bindPrompt(surface.id, sid, submission.requestId, state.selectionKey, false, {id: 'controlled-reuse-owner', signal: new AbortController().signal});
  assert.equal((await binding.session.prompt([{type: 'text', text: question}], 'queue', undefined, submission.requestId)).ok, true);
  await waitFor(binding.eventSource, window => window.entries.some(e => e.event.type === 'turn/end'));
  await waitFor(binding.session, value => !value.running);
  const events = binding.eventSource.getSnapshot().entries.map(e => e.event);
  for (let index = 1; index <= 7; index++) {
    const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'reuse-' + index);
    assert.ok(result?.type === 'tool/result');
    assert.equal(result.data.message.isError, false, JSON.stringify({index, error: result.data.error, content: result.data.message.content}));
  }
  const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'reuse-7');
  assert.ok(result?.type === 'tool/result'); assert.equal(result.data.message.isError, false, JSON.stringify({error: result.data.error, content: result.data.message.content}));
  const value = JSON.parse(result.data.message.content.filter(b => b.type === 'text').map(b => b.text).join(''));
  assert.deepEqual(value, reused, 'the actual Host dedupe return is the narrow shared contract, not a synthetic Native dispatch');
  assert.equal(opens, 1, 'only the first acquisition physically opens a controlled Native tab');
  assert.equal(native.requests.filter(r => r.method === 'context/read-created').length, 2, 'the actual find and read use the same created document; only the full body read establishes reuse');
  assert.deepEqual(Array.from(events.filter(e => e.type === 'turn/end'), e => e.data.reason.kind), ['completed']);
  const projected = projectTranscript(events), row = projected.rows.find(r => r.kind === 'turn'); assert.ok(row?.kind === 'turn');
  const operation = row.operations?.find(r => r.key.endsWith(':reuse-7')); assert.ok(operation);
  assert.equal(operation.state, 'succeeded'); assert.match(operation.text, /复用/); assert.equal(row.actionNotice, undefined);
  const cold = projectTranscript(structuredClone(events)).rows.find(r => r.kind === 'turn'); assert.ok(cold?.kind === 'turn'); assert.deepEqual(cold.operations, row.operations);
});
