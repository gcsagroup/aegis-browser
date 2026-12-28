import assert from 'node:assert/strict';
import {test} from 'node:test';
import {probeModel, ModelProbeError} from '../src/host/model-probe.ts';

// Real DSH encoder/parser, fixed in-process HTTP responses. No network or model
// generation: the official endpoint below is an identity input, never fetched.
for (const baseURL of ['https://api.deepseek.com', 'https://api.deepseek.com/', 'https://api.deepseek.com/v1', 'https://gateway.example.test/v1']) {
  test(`probe uses only the installed exact endpoint's reasoning metadata: ${baseURL}`, async t => {
    const calls: {url: string; body: Record<string, unknown>}[] = [];
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input); assert.equal(url, baseURL.replace(/\/$/, '') + '/chat/completions');
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>; calls.push({url, body});
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer TEST_ONLY_REASONING_PROBE');
      return new Response('data: ' + JSON.stringify({id: 'probe', object: 'chat.completion.chunk', model: 'deepseek-flash', choices: [{index: 0, delta: {role: 'assistant', content: 'OK'}, finish_reason: 'stop'}]}) + '\n\ndata: [DONE]\n\n', {headers: {'content-type': 'text/event-stream'}});
    });
    await probeModel({api: 'openai-completions', baseURL, model: 'deepseek-flash', apiKey: 'TEST_ONLY_REASONING_PROBE', contextWindow: 1048576});
    assert.equal(calls.length, 1);
    const body = calls[0]!.body;
    assert.equal(body.model, 'deepseek-flash');
    const budgetField = baseURL === 'https://gateway.example.test/v1' ? 'max_completion_tokens' : 'max_tokens';
    assert.deepEqual(['max_tokens', 'max_completion_tokens'].filter(field => field in body), [budgetField]);
    assert.equal(body[budgetField], 64);
    assert.deepEqual(body.messages, [{role: 'user', content: [{type: 'text', text: 'Reply with OK.'}]}]);
    if (baseURL.replace(/\/$/, '') === 'https://api.deepseek.com') {
      assert.deepEqual(body.thinking, {type: 'enabled'}); assert.equal(body.reasoning_effort, 'low');
    } else {
      assert.equal(body.thinking, undefined); assert.equal(body.reasoning_effort, undefined, 'a model name or URL prefix cannot grant catalog identity');
    }
  });
}

test('one connection validation never retries a transient model error', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return new Response('{"error":{"message":"TEST_ONLY_TRANSIENT_ERROR"}}', {status: 503, headers: {'content-type': 'application/json'}});
  });
  await assert.rejects(probeModel({api: 'openai-completions', baseURL: 'https://gateway.example.test/v1', model: 'fixture', apiKey: 'TEST_ONLY_REASONING_PROBE', contextWindow: 4096}), (error: unknown) => error instanceof ModelProbeError && error.code === 'SERVER');
  assert.equal(requests, 1);
});
