import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeBrowserObservations } from '../src/host/browser-observation-payload.ts';

const observation = {
  status: 'observed', inputStopped: true, sourceId: 'tab-1', url: 'https://example.test/',
  observationScope: 'viewport-with-unknown-geometry-and-ancestors', truncated: true,
  ref: '00000000-0000-0000-0000-000000000002', documentId: '00000000-0000-0000-0000-000000000001',
  nodes: Array.from({ length: 30 }, (_, index) => ({
    node_id: index + 1, in_viewport: true, is_disabled: false,
    ...index === 0 ? {} : { drag_endpoint_candidate: index !== 1 },
  })),
};
const call = (name: string) =>
  ({ role: 'assistant', tool_calls: [{ id: 'one', type: 'function', function: { name } }] });
const reply = (body: unknown) => ({ role: 'tool', tool_call_id: 'one', content: JSON.stringify(body) });

test('nested observation encoding keeps receipt facts, live identity and flags', () => {
  const receipt = { status: 'applied', submissionDispatch: 'attempted',
    submissionResult: 'not-established-by-enter', approvalOutcome: 'allowed-once', inputStopped: true };
  const body = { ...receipt, nextObservation: observation };
  const originalReply = reply(body);
  const assistant = call('browser_press_enter');
  const original = { messages: [assistant, originalReply] };
  const encoded = encodeBrowserObservations(original) as typeof original;
  const { nextObservation, ...facts } = JSON.parse((encoded.messages[1] as typeof originalReply).content);
  assert.deepEqual(facts, receipt);
  assert.equal(nextObservation.sourceId, observation.sourceId);
  assert.equal(nextObservation.documentId, observation.documentId);
  assert.equal(nextObservation.ref, observation.ref);
  assert.equal(nextObservation.nodeDefaults.drag_endpoint_candidate, true);
  assert.equal(nextObservation.nodes[0].drag_endpoint_candidate, null);
  assert.equal(nextObservation.nodes[1].drag_endpoint_candidate, false);
  assert.equal(Object.hasOwn(nextObservation.nodes[2], 'drag_endpoint_candidate'), false);
  assert.strictEqual(encoded.messages[0], assistant);
  assert.deepEqual(JSON.parse(originalReply.content), body);
  const rejected = { status: 'invalid-target', operationDispatched: false, nextObservation: observation };
  const correction = encodeBrowserObservations({ messages: [call('browser_action'), reply(rejected)] }) as typeof original;
  const correctionBody = JSON.parse((correction.messages[1] as typeof originalReply).content);
  assert.equal(correctionBody.operationDispatched, false);
  assert.equal(correctionBody.nextObservation.nodeDefaults.in_viewport, true);
});

test('unknown dispatches and ambiguous or non-CU replies keep their original wire body', () => {
  const observe = call('browser_observe'), result = reply(observation);
  for (const messages of [
    [result, observe], [result], [observe, observe, result], [observe, result, result],
    [observe, { role: 'user', content: 'different turn' }, result],
    [call('read_page'), result],
    [observe, reply({ ...observation, nodes: observation.nodes.slice(0, 3) })],
    [call('browser_press_enter'), reply({ status: 'unknown', inputStopped: true, nextObservation: observation })],
    [call('browser_press_enter'), reply({ status: 'applied', inputStopped: false, nextObservation: observation })],
    [call('browser_press_enter'), reply({ status: 'applied', inputStopped: true, approvalOutcome: 'rejected',
      nextObservation: observation })],
    [call('browser_action'), reply({ status: 'invalid-target', operationDispatched: false,
      inputStopped: 'not-confirmed-by-this-result', nextObservation: observation })],
    [call('browser_press_enter'), reply({ status: 'enter-not-sent', approvalOutcome: 'rejected',
      operationDispatched: false, nextObservation: observation })],
  ]) {
    const input = { messages };
    assert.strictEqual(encodeBrowserObservations(input), input);
  }
  const levels = 20_000;
  const deep = `[${'['.repeat(levels)}0${']'.repeat(levels)}]`;
  const oversizedDepth = { messages: [observe, { ...result,
    content: result.content.replace(/}$/, `,"extra":${deep}}`) }] };
  assert.strictEqual(encodeBrowserObservations(oversizedDepth), oversizedDepth);
});


test('observation encoding preserves exact-link true, false and absent facts without defaulting them', () => {
  const snapshot = { ...observation, nodes: observation.nodes.map((node, index) => index > 2 ? node : {
    ...node, kind: 22, click_target_node_id: node.node_id, text: 'https://example.test/reading',
    ...index === 0 ? { link_url_complete: true } : index === 1 ? { link_url_complete: false } : {},
  }) };
  const encoded = encodeBrowserObservations({ messages: [call('browser_observe'), reply(snapshot)] }) as { messages: { content?: string }[] };
  const actual = JSON.parse(encoded.messages[1]!.content!);
  assert.equal(actual.nodes[0].link_url_complete, true);
  assert.equal(actual.nodes[1].link_url_complete, false);
  assert.equal(Object.hasOwn(actual.nodes[2], 'link_url_complete'), false);
  assert.equal(Object.hasOwn(actual.nodeDefaults, 'link_url_complete'), false, 'missing facts must never inherit a completeness default');
});
