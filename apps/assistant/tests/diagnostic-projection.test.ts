import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnosticLog } from '../src/host/diagnostic-export.ts';
import { createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm';
const secret = 'synthetic-private@example.test';
const session = 'session-12345678-1234-1234-1234-123456789abc';
function project(events: object[]) {
  return diagnosticLog([JSON.stringify({ type: 'session', version: 4, id: session, createdAt: 10, cwd: `C:\\Users\\${secret}\\case` }),
    ...events.map((data, index) => JSON.stringify({ seq: index, time: 100 + index, ...data }))].join('\n') + '\n');
}
test('diagnostic projection retains exact stream timing, typed failure/cancellation and every reported token counter', () => {
  const usage = { inputTokens: 123, outputTokens: 12, totalTokens: 162, cacheReadTokens: 20, cacheWriteTokens: 7, reasoningTokens: 3 };
  const text = project([
    { type: 'request/header', data: { reason: 'initial', header: { config: { provider: 'aegis-company', model: 'Gemma4-26B', maxTokens: 4096, presencePenalty: -1,
      apiKey: secret, baseURL: 'http://private-model.invalid/v1', headers: { Authorization: secret } }, tools: [{ name: 'browser_action', description: secret }] } } },
    { type: 'assistant/message', data: { turn: 1, step: 2, usage, message: { id: 'assistant-id', role: 'assistant', content: [{ type: 'text', text: secret }] },
      stream: [{ type: 'text-chunks', time0: 1000, index: 0, dt: [0, 20, 5000], texts: [secret, 'private middle', 'private end'] },
        { type: 'chunk', time: 6020, chunk: { type: 'usage', usage } }, { type: 'chunk', time: 6021, chunk: { type: 'provider-metadata', metadata: { replayState: secret } } }] } },
    { type: 'assistant/attempt', data: { turn: 1, step: 3, stream: [{ type: 'chunk', time: 7000, chunk: { type: 'error', error: { code: 'SERVER', status: 503,
      providerRetryAfterMs: 1234, requestId: 'private-provider-request', message: secret } } }] } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'hook', reason: 'aegis-browser-executor-retired' } } } },
  ]);
  assert.doesNotMatch(text, /synthetic-private|private-model|replayState|Authorization|C:\\\\Users|private-provider-request|private middle|private end/);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[0].restorable, false); assert.equal(rows[1].data.header.config.presencePenalty, -1);
  assert.match(rows[1].data.header.config.model, /^ref-/); assert.equal(rows[1].data.header.tools[0].name, 'browser_action');
  assert.deepEqual(rows[2].data.usage, usage); assert.deepEqual(rows[2].data.stream[0].dt, [0, 20, 5000]);
  assert.equal(rows[2].data.stream[0].time0, 1000); assert.deepEqual(rows[2].data.stream[1].chunk.usage, usage);
  assert.equal(rows[3].data.stream[0].chunk.error.status, 503); assert.equal(rows[3].data.stream[0].chunk.error.code, 'SERVER');
  assert.equal(rows[3].data.stream[0].chunk.error.providerRetryAfterMs, 1234);
  assert.equal(rows[4].data.reason.kind, 'aborted'); assert.equal(rows[4].data.reason.cause.kind, 'hook');
  assert.equal(rows[4].data.reason.cause.hook, 'aegis-browser-executor-retired');
});

test('tool pairing and actionable facts survive, while field values, invalid numeric payloads and unknown object keys cannot leak', () => {
  const text = project([
    { type: 'tool/call', data: { turn: 1, step: 1, callId: secret, name: 'browser_action',
      arguments: JSON.stringify({ action: 'fill', ref: secret, text: secret, value: 13800138000, amount: 13800138000, [secret]: 13800138000 }) } },
    { type: 'tool/result', data: { turn: 1, step: 1, message: createToolResultMessage({ callId: ToolCallId(secret), isError: false,
      content: [{ type: 'text', text: JSON.stringify({ status: 'document-changed', inputStopped: true, retired: true,
        nodes: [{ field_value: secret, [secret]: 13800138000 }], url: `https://example.test/private/${secret}` }) }] }), meta: { name: secret, type: secret, status: secret, id: secret, number: 13800138000 } } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: { message: secret, code: secret, requestId: secret, extra: { [secret]: secret } } } } },
    { type: 'private future event with ' + secret, data: { [secret]: secret, value: 13800138000 } },
  ]);
  assert.doesNotMatch(text, /synthetic-private|13800138000|example\.test|field_value/);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[1].data.callId, rows[2].data.message.toolCallId); assert.equal(rows[1].data.callId, rows[2].data.message.source.callId);
  assert.equal(rows[1].data.arguments.fields.action.value, 'fill'); assert.equal(rows[1].data.arguments.fields.text.characters, secret.length);
  assert.equal(rows[1].data.arguments.fields.amount.valueOmitted, true);
  assert.equal(rows[1].data.arguments.omittedKeys, 1);
  assert.deepEqual(rows[2].data.message.facts, [{ status: 'document-changed', inputStopped: true, retired: true, nodes: [{ fieldValueCharacters: secret.length }] }]);
  assert.equal(rows[3].data.reason.error.code, 'unknown'); assert.equal(rows[4].type, 'unknown/event');
});

test('real page/file result field locations and anonymous control state remain useful without copying values', () => {
  const call = (name: string, body: unknown) => [
    { type: 'tool/call', data: { turn: 1, step: 1, name, callId: name, arguments: '{}' } },
    { type: 'tool/result', data: { turn: 1, step: 1, message: createToolResultMessage({ callId: ToolCallId(name), isError: false,
      content: [{ type: 'text', text: JSON.stringify(body) }] }) } },
  ];
  const text = project([
    ...call('read_page', { sourceId: 'A', title: secret, url: secret, view: { status: 'partial', totalBytes: 99999, offset: 10,
      endOffset: 12000, nextOffset: 12000, scanTruncated: true, text: secret } }),
    ...call('read_document', { name: secret, extractionStatus: 'partial', total_characters: 54321, offset: 0, end_offset: 12000, next_offset: 12000, text: secret }),
    ...call('browser_observe', { status: 'observed', inputStopped: true, truncated: false, view: { active: true }, nodes: [
      { node_id: 42, field_value: secret, is_checked: true, is_disabled: false },
      { node_id: 43, is_sensitive_control: true, field_value: secret },
    ] }),
  ]);
  assert.doesNotMatch(text, /synthetic-private|field_value|title|url/);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[2].data.message.facts[0].view.status, 'partial'); assert.equal(rows[2].data.message.facts[0].view.nextOffset, 12000);
  assert.equal(rows[4].data.message.facts[0].total_characters, 54321); assert.equal(rows[4].data.message.facts[0].next_offset, 12000);
  assert.equal(rows[6].data.message.facts[0].nodes[0].node_id, 42); assert.equal(rows[6].data.message.facts[0].nodes[0].fieldValueCharacters, secret.length);
  assert.equal(rows[6].data.message.facts[0].nodes[0].is_checked, true); assert.equal(rows[6].data.message.facts[0].nodes[1].fieldValueCharacters, undefined);
});

test('route aliases, unknown tool payloads and bounded known facts do not expose address-shaped IDs or numeric private data', () => {
  const result = (callId: string) => createToolResultMessage({ callId: ToolCallId(callId), isError: false,
    content: [{ type: 'text', text: JSON.stringify({ bytes: 13800138000, offset: 987654321, totalLength: 13800138000, status: 'ready' }) }] });
  const text = project([
    { type: 'request/context', data: { provider: 'internal-proxy.corp.private', model: 'llm.corp.private:8001', contextWindow: 65536 } },
    { type: 'request/header', data: { reason: 'change', header: { config: { provider: 'internal-proxy.corp.private', model: 'llm.corp.private:8001', maxTokens: 8192 } } } },
    { type: 'tool/call', data: { turn: 1, step: 1, callId: 'unknown-call', name: secret, arguments: '{}' } }, { type: 'tool/result', data: { turn: 1, step: 1, message: result('unknown-call') } },
    { type: 'tool/call', data: { turn: 1, step: 1, callId: 'known-call', name: 'read_page', arguments: '{}' } }, { type: 'tool/result', data: { turn: 1, step: 1, message: result('known-call') } },
  ]);
  assert.doesNotMatch(text, /corp\.private|13800138000|987654321|synthetic-private/);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[1].data.model, rows[2].data.header.config.model); assert.equal(rows[1].data.contextWindow, 65536);
  assert.deepEqual(rows[4].data.message.facts, []); assert.deepEqual(rows[6].data.message.facts, [{ status: 'ready' }]);
});

test('actual SDK retry, compaction and surface replacement facts remain distinguishable without their private contents', () => {
  const text = project([
    { type: 'llm/retry', data: { turn: 1, step: 1, retryId: 'retry-private', provider: 'private-host:8001', mode: 'normal', policyKey: secret,
      retry: 1, maxRetries: 2, delayMs: 1234, failure: { code: 'RATE_LIMIT', status: 429, message: secret } } },
    { type: 'llm/retry-started', data: { turn: 1, step: 1, retryId: 'retry-private', retry: 1 } },
    { type: 'compaction/start', data: { compactionId: secret, turn: null } },
    { type: 'compaction/summary', data: { compactionId: secret, shadowedRange: { start: 2, end: 8 }, shadowedSeqs: [2, 4, 8], shadowedTokenCount: 500,
      summary: [{ type: 'text', text: secret }], rawOutput: [{ type: 'reasoning', text: secret }], llmStreamCall: true, usage: { inputTokens: 501, outputTokens: 30, cacheReadTokens: 100 } } },
    { type: 'user/message', data: { role: 'user', id: 'summary', source: { kind: 'compaction' }, content: [{ type: 'text', text: secret }] },
      surfaceOp: { op: 'replace', startSeq: 2, endSeq: 8 }, sourceEventSeqs: [2, 4, 8] },
    { type: 'compaction/end', data: { compactionId: secret, turn: null, error: secret } },
    { type: 'compaction/prune', data: { shadowedRange: { start: 10, end: 12 }, shadowedSeqs: [10, 12], shadowedTokenCount: 200 } },
  ]);
  assert.doesNotMatch(text, /private-host|synthetic-private|retry-private/);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[1].type, 'llm/retry'); assert.equal(rows[1].data.failure.status, 429); assert.equal(rows[1].data.delayMs, 1234);
  assert.equal(rows[1].data.retryId, rows[2].data.retryId); assert.equal(rows[3].data.turn, null);
  assert.equal(rows[3].data.compactionId, rows[4].data.compactionId); assert.deepEqual(rows[4].data.shadowedSeqs, [2, 4, 8]);
  assert.equal(rows[4].data.usage.cacheReadTokens, 100); assert.deepEqual(rows[5].surfaceOp, { op: 'replace', startSeq: 2, endSeq: 8 });
  assert.equal(rows[6].data.errorPresent, true); assert.equal(rows[7].type, 'compaction/prune');
});

test('UUID-looking provider/tool identities remain private aliases while official message/RPC identities still correlate', () => {
  const privateId = '87654321-4321-4321-4321-123456789abc', rpcId = '12345678-1234-1234-1234-aaaaaaaaaaaa';
  const tool = createToolResultMessage({ callId: ToolCallId(privateId), content: [{ type: 'text', text: '{}' }], isError: false });
  const text = project([
    { type: 'user/message', data: { id: rpcId, role: 'user', source: { kind: 'user', rpcId }, content: [{ type: 'text', text: secret }] } },
    { type: 'tool/call', data: { turn: 1, step: 1, callId: privateId, name: 'browser_observe', arguments: '{}' } },
    { type: 'tool/result', data: { turn: 1, step: 1, message: tool } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: { code: 'SERVER', status: 13800138000,
      providerRetryAfterMs: 13800138000, offloadImages: 13800138000, requestId: privateId, message: secret } } } },
  ]);
  assert.equal(text.includes(privateId), false); assert.equal(text.includes(rpcId), true); assert.equal(text.includes('13800138000'), false);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[2].data.callId, rows[3].data.message.toolCallId); assert.equal(rows[2].data.callId, rows[4].data.reason.error.requestId);
});

test('a provider call ID reused by an unknown tool cannot inherit a previous known tool schema', () => {
  const result = createToolResultMessage({ callId: ToolCallId('reused-provider-call'), isError: false,
    content: [{ type: 'text', text: JSON.stringify({ bytes: 7654321, offset: 1234567, status: 'ready' }) }] });
  const text = project([
    { type: 'tool/call', data: { turn: 1, step: 1, callId: 'reused-provider-call', name: 'read_document', arguments: '{}' } },
    { type: 'tool/result', data: { turn: 1, step: 1, message: result } },
    { type: 'tool/call', data: { turn: 2, step: 1, callId: 'reused-provider-call', name: 'private-unknown-tool', arguments: '{}' } },
    { type: 'tool/result', data: { turn: 2, step: 1, message: result } },
    { type: 'tool/result', data: { turn: 1, step: 1, message: result } },
  ]);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[2].data.message.toolName, 'read_document'); assert.equal(rows[2].data.message.facts[0].bytes, 7654321);
  assert.equal(rows[4].data.message.toolName, undefined); assert.deepEqual(rows[4].data.message.facts, []);
  assert.equal(rows[5].data.message.toolName, undefined); assert.deepEqual(rows[5].data.message.facts, []);
});
