/** Explicit developer check only: real model I/O, never part of the default test suite. */
import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import * as LlmPiAi from '@deepseek-ai/dsh-llm-pi-ai';
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import { startAssistantHost } from '../../src/host/host.ts';
import { createBrowserTestClient } from '../support/browser.ts';
import type { Observable } from '../support/runtime.ts';

const [configPath] = process.argv.slice(2).filter(value => value !== '--');
if (!configPath) throw new Error('Usage: pnpm run check:model -- <trusted-no-auth-config.json>');
const config = JSON.parse(await readFile(resolve(configPath), 'utf8')) as {
  baseURL: string; model: string; contextWindow: number; maxTokens: number; authentication: 'none';
};
const endpoint = new URL(config.baseURL);
assert.ok(['http:', 'https:'].includes(endpoint.protocol) && !endpoint.username && !endpoint.password
  && !endpoint.search && !endpoint.hash, 'Use an HTTP(S) base URL without credentials, query or fragment');
assert.equal(config.authentication, 'none', 'This developer check supports explicitly unauthenticated services only');
assert.ok(typeof config.model === 'string' && config.model.trim().length > 0);
assert.ok(Number.isSafeInteger(config.contextWindow) && config.contextWindow > 0);
assert.ok(Number.isSafeInteger(config.maxTokens) && config.maxTokens >= 256 && config.maxTokens < config.contextWindow);

async function until<T>(source: Observable<T>, predicate: (value: T) => boolean, label: string): Promise<T> {
  if (predicate(source.getSnapshot())) return source.getSnapshot();
  return new Promise((accept, reject) => {
    const timer = setTimeout(() => { release(); reject(new Error(`Timed out: ${label}`)); }, 30_000);
    const release = source.subscribe(() => {
      const state = source.getSnapshot();
      if (predicate(state)) { clearTimeout(timer); release(); accept(state); }
    });
  });
}

// Observe the SDK's actual request signal in this single-process developer check.
// Do not record request headers/bodies, and do not install this hook in product code.
const originalFetch = globalThis.fetch;
const requests: {
  signal?: AbortSignal | null; aborted: boolean;
  messages: { role: string; content: unknown }[]; tools: number;
}[] = [];
const observedFetch: typeof globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin === endpoint.origin && url.pathname === `${endpoint.pathname.replace(/\/$/, '')}/chat/completions`) {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const raw = typeof init?.body === 'string' ? init.body : input instanceof Request ? await input.clone().text() : '';
    const body = JSON.parse(raw) as { messages: { role: string; content: unknown }[]; tools?: unknown[] };
    const record = { signal, aborted: signal?.aborted === true, messages: body.messages, tools: body.tools?.length ?? 0 };
    signal?.addEventListener('abort', () => { record.aborted = true; }, { once: true });
    requests.push(record);
  }
  return originalFetch(input, init);
};

const artifactRoot = fileURLToPath(new URL('../../.artifacts/manual-model/', import.meta.url));
await mkdir(artifactRoot, { recursive: true });
const dataRoot = await mkdtemp(join(artifactRoot, 'profile-'));
let host: Context | undefined;
let browser: Awaited<ReturnType<typeof createBrowserTestClient>> | undefined;
let reference: SessionReference | undefined;
let unsubscribe: (() => void) | undefined;
globalThis.fetch = observedFetch;
try {
  host = await startAssistantHost({
    dataRoot, model: { provider: 'aegis-company', model: config.model },
    async prepare(ctx) {
      await ctx.plugin(LlmPiAi, {
        providers: {
          'aegis-company': {
            api: 'openai-completions', baseURL: endpoint.href.replace(/\/$/, ''),
            // Nonsecret SDK placeholder for an explicitly unauthenticated endpoint.
            // Custom route: no catalog provider and no ambient key discovery.
            headers: { Authorization: 'Bearer local-no-auth' },
            models: [{ id: config.model, input: ['text'], contextWindow: config.contextWindow, maxTokens: config.maxTokens }],
            compat: { maxTokensField: 'max_tokens', supportsDeveloperRole: false },
            retryPolicy: { mode: 'normal', maxRetries: 0 },
            timeoutMs: 30_000, streamIdleTimeoutMs: 30_000,
          },
        },
      });
    },
  });
  browser = await createBrowserTestClient(host);
  await until(browser.services.connection.generation, value => value !== undefined, 'Client connection');
  const id = await browser.services.sessions.create();
  reference = browser.services.sessions.retain(id, { source: 'assistantView' });
  const binding = await reference.ready;
  const textDeltas = new Map<number, Set<object>>();
  unsubscribe = binding.eventSource.subscribe(() => {
    for (const { event } of binding.eventSource.getSnapshot().entries) {
      if (event.type === 'assistant/live-chunk' && event.data.chunk.type === 'text-delta') {
        const observed = textDeltas.get(event.data.turn) ?? new Set<object>();
        observed.add(event);
        textDeltas.set(event.data.turn, observed);
      }
    }
  });
  const events = () => binding.eventSource.getSnapshot().entries.map(entry => entry.event);
  const terminal = (turn: number) => events().findLast(event => event.type === 'turn/end' && event.data.turn === turn);
  const answer = (turn: number) => events().flatMap(event => event.type === 'assistant/message' && event.data.turn === turn
    ? event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []).join('');
  const send = async (text: string) => {
    assert.equal(binding.session.getSnapshot().running, false, 'Never queue a second active turn in this check');
    const submission = binding.session.beginSubmission({ mode: 'queue', text, attachments: [] });
    const result = await binding.session.prompt([{ type: 'text', text }], 'queue', undefined, submission.requestId);
    assert.equal(result.ok, true, 'Host must accept the prompt');
  };
  const completed = async (turn: number) => {
    await until(binding.eventSource, () => terminal(turn) !== undefined, `durable turn ${turn}`);
    const end = terminal(turn);
    assert.equal(end?.type === 'turn/end' ? end.data.reason.kind : undefined, 'completed');
    await until(binding.session, state => !state.running, `idle turn ${turn}`);
    assert.equal(binding.session.getSnapshot().lastAgentError ?? null, null);
    return answer(turn);
  };
  const started = performance.now();
  await send('记住本次测试代号 BROWSER_BRIDGE_7429。只回复“已记住”，不要解释。');
  const first = await completed(1);
  assert.ok(first.length > 0);
  await send('刚才我让你记住的测试代号是什么？只输出代号。');
  const second = await completed(2);
  assert.ok(second.includes('BROWSER_BRIDGE_7429'), 'Follow-up must use this actual session history');
  const priorWireMessages = requests[1]!.messages.slice(0, -1);
  assert.ok(priorWireMessages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('BROWSER_BRIDGE_7429')));
  assert.ok(priorWireMessages.some(message => message.role === 'assistant' && JSON.stringify(message.content).includes(first)));
  assert.ok((textDeltas.get(1)?.size ?? 0) > 0 && (textDeltas.get(2)?.size ?? 0) > 0, 'Client must observe live text before durable settlement');
  const shortTurnsMs = Math.round(performance.now() - started);

  await send('请从数字1开始依次输出到10000，每行一个数字，不要省略，不要解释。');
  await until(binding.eventSource, () => (textDeltas.get(3)?.size ?? 0) > 0, 'active third-turn text');
  const stopTargetWasRunning = binding.session.getSnapshot().running;
  assert.equal(stopTargetWasRunning, true, 'Stop must target an active generation');
  assert.equal(requests.length, 3, 'Exactly one SDK request per turn; no hidden retries');
  const stopRequest = requests.at(-1)!;
  const sdkSignalAbortedBeforeStop = stopRequest.signal?.aborted;
  assert.equal(sdkSignalAbortedBeforeStop, false);
  const stopStarted = performance.now();
  assert.equal((await binding.session.cancel()).ok, true);
  await until(binding.eventSource, () => terminal(3) !== undefined, 'durable stopped turn');
  await until(binding.session, state => !state.running, 'stopped Client state');
  const stopped = terminal(3);
  assert.equal(stopped?.type === 'turn/end' ? stopped.data.reason.kind : undefined, 'aborted');
  assert.equal(stopRequest.aborted, true, 'Cancellation must reach the actual SDK HTTP request signal');
  assert.ok(answer(3).length > 0, 'Stopping must preserve delivered text in official history');
  const stoppedText = answer(3);
  const stoppedDeltaCount = textDeltas.get(3)?.size;
  const stopMs = Math.round(performance.now() - stopStarted);
  await send('再确认一次本次测试代号。只输出代号。');
  const fourth = await completed(4);
  assert.ok(fourth.includes('BROWSER_BRIDGE_7429'));
  assert.equal(answer(3), stoppedText, 'Stopped turn must not gain late durable text');
  assert.equal(textDeltas.get(3)?.size, stoppedDeltaCount, 'Stopped turn must not gain late live text');
  assert.equal(requests.length, 4);
  assert.ok(requests.every(request => request.tools === 0), 'No model tools in this product combination');
  assert.deepEqual(browser.browserErrors, []);
  console.log(JSON.stringify({
    status: 'passed', model: config.model, sessionId: id, sdkRequests: requests.length,
    firstReply: first, followup: second, afterStop: fourth, outgoingHistoryVerified: true, modelTools: 0,
    liveTextChunks: Object.fromEntries([...textDeltas].map(([turn, chunks]) => [turn, chunks.size])),
    shortTurnsMs, stopMs, stoppedTerminal: 'aborted', sdkRequestAborted: stopRequest.aborted,
    stopTargetWasRunning, sdkSignalAbortedBeforeStop, stoppedTurnUnchangedAfterNextTurn: true,
    limits: ['jsdom and in-process carrier', 'no actual sidebar', 'no proof of server GPU cancellation', 'no tool or quality evaluation'],
  }, null, 2));
} finally {
  globalThis.fetch = originalFetch;
  unsubscribe?.();
  reference?.release();
  try { await browser?.dispose(); }
  finally {
    try { await host?.fiber.dispose(); }
    finally {
      assert.ok(resolve(dataRoot).startsWith(resolve(artifactRoot) + sep));
      await rm(dataRoot, { recursive: true, force: true });
    }
  }
}
