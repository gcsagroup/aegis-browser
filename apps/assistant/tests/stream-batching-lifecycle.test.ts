import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {resolve, join, sep} from 'node:path';
import {startAssistantHost} from '../src/host/host.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';

interface Frame {id: string; type: string; value?: unknown; values?: unknown[]}

/**
 * Controlled iterator interleaving, not a model/performance fixture.
 * A is collected first. B's second next proves the read is later awaiting B.
 * Retiring A at that point must invalidate the already collected A envelope.
 */
for (const replacement of [false, true]) test(
  'a collected sibling envelope cannot outlive its stream during another drain' + (replacement ? ' or alias its replacement' : ''),
  {timeout: 15_000},
  async t => {
    const root = resolve('.artifacts/stream-batching-lifecycle-tests'); await mkdir(root, {recursive: true});
    const dataRoot = await mkdtemp(join(root, 'profile-'));
    const host = await startAssistantHost({dataRoot, contextualTitles: false, skills: false});
    const bSecondEntered = Promise.withResolvers<void>(), releaseBSecond = Promise.withResolvers<IteratorResult<unknown>>();
    let opened = 0;
    const pulls: {name: string; active: number; maxActive: number; nextCalls: number; returned: boolean}[] = [];
    const hostile = new Proxy(host, {get(target, key, receiver) {
      if (key !== 'typertGateway') return Reflect.get(target, key, receiver);
      return {wireStream: {
        failure: target.typertGateway.wireStream.failure,
        async open(_endpoint: string, _payload: unknown, _uplink: AsyncIterable<unknown>, _peer: unknown, signal: AbortSignal) {
          const name = ['original-a', 'b', 'replacement-a'][opened++];
          assert.ok(name, 'only the controlled three physical iterators may open');
          const state = {name, active: 0, maxActive: 0, nextCalls: 0, returned: false}; pulls.push(state);
          return {[Symbol.asyncIterator]() {return {
            async next(): Promise<IteratorResult<unknown>> {
              state.active++; state.maxActive = Math.max(state.maxActive, state.active); const call = ++state.nextCalls;
              try {
                if (call === 1) return {done: false, value: name === 'b' ? 'b-first' : name};
                if (name === 'b' && call === 2) {
                  bSecondEntered.resolve();
                  const next = await releaseBSecond.promise;
                  if (signal.aborted) return {done: true, value: undefined};
                  return next;
                }
                return {done: true, value: undefined};
              } finally {state.active--;}
            },
            async return(): Promise<IteratorResult<unknown>> {state.returned = true; return {done: true, value: undefined};},
          };}};
        },
      }};
    }});
    const bridge = createAssistantHttpBridge(hostile);
    t.after(async () => {
      releaseBSecond.resolve({done: true, value: undefined});
      try {await bridge.dispose();} finally {
        await host.fiber.dispose();
        assert.ok(resolve(dataRoot).startsWith(root + sep));
        await rm(dataRoot, {recursive: true, force: true});
      }
    });
    const post = (path: string, value: unknown, view?: string) => bridge.handle(new Request('http://127.0.0.1' + path, {
      method: 'POST', headers: {'content-type': 'application/json', ...view ? {'x-aegis-view': view} : {}},
      body: JSON.stringify(value),
    }));
    const view = (await (await post('/bridge/view/open', {})).json() as {viewId: string}).viewId;
    const open = (id: string) => post('/bridge/stream/open', {id, endpoint: '$events', payload: {args: {}}}, view);
    const read = (...ids: string[]) => post('/bridge/stream/read', {ids}, view);
    // A unit-level clock seam keeps the drain budget from expiring during the explicit microtask barriers.
    // This test makes no wall-clock throughput assertion.
    const frozen = performance.now(); t.mock.method(performance, 'now', () => frozen);
    assert.equal((await open('a')).status, 200);
    assert.equal((await open('b')).status, 200);
    const reading = read('a', 'b');
    await bSecondEntered.promise;
    assert.equal(pulls[0].nextCalls, 2, 'A data and its subsequent terminal have been pulled before waiting on B');
    assert.equal((await post('/bridge/stream/cancel', {id: 'a'}, view)).status, 200);
    assert.equal(pulls[0].returned, true);
    if (replacement) assert.equal((await open('a')).status, 200, 'the same wire ID now names a different physical stream');
    releaseBSecond.resolve({done: false, value: 'b-second'});
    const response = await reading; assert.equal(response.status, 200);
    const frames = await response.json() as Frame[];
    t.diagnostic(JSON.stringify({replacement, frames, pulls}));
    assert.ok(frames.some(frame => frame.id === 'b'), 'the unaffected sibling still delivers its own data');
    assert.ok(!frames.some(frame => frame.id === 'a'), 'a retired physical stream cannot remain in a response assembled before a sibling await');
    assert.ok(pulls.every(state => state.maxActive === 1), 'each physical iterator has at most one pending next');
    if (replacement) {
      const later = await (await read('a')).json() as Frame[];
      assert.deepEqual(later.flatMap(frame => frame.values ?? ('value' in frame ? [frame.value] : [])), ['replacement-a'],
        'the old read must neither consume nor impersonate the replacement');
    }
  },
);
