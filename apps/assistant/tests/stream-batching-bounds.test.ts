import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join, resolve, sep} from 'node:path';
import {startAssistantHost} from '../src/host/host.ts';
import {createAssistantHttpBridge} from '../src/server/transport.ts';
import {STREAM_RESPONSE_BYTES} from '../src/stream-carrier.ts';

// Opaque controlled protocol values only. This tests the real authorized carrier,
// not a model, browser or an alternate implementation of its batching algorithm.
async function rawStreams(t: TestContext, values: (index: number) => AsyncIterable<unknown>) {
  const root = resolve('.artifacts/stream-batch-bounds-tests'); await mkdir(root, {recursive: true});
  const dataRoot = await mkdtemp(join(root, 'profile-'));
  const host = await startAssistantHost({dataRoot, skills: false, contextualTitles: false});
  let opened = 0;
  const scopedHost = new Proxy(host, {get(target, key, receiver) {
    if (key !== 'typertGateway') return Reflect.get(target, key, receiver);
    return {wireStream: {failure: target.typertGateway.wireStream.failure,
      async open() {return values(opened++);},
    }};
  }});
  const bridge = createAssistantHttpBridge(scopedHost);
  const post = (path: string, body: unknown, view?: string) => bridge.handle(new Request('http://127.0.0.1' + path, {
    method: 'POST', headers: {'content-type': 'application/json', authorization: 'Bearer ' + 'controlled-bounds-token'.padEnd(40, 'x'),
      ...view ? {'x-aegis-view': view} : {}}, body: JSON.stringify(body),
  }));
  t.after(async () => {
    try {await bridge.dispose();} finally {await host.fiber.dispose();}
    assert.ok(dataRoot.startsWith(root + sep)); await rm(dataRoot, {recursive: true, force: true});
  });
  const openedView = await post('/bridge/view/open', {}); assert.equal(openedView.status, 200);
  const view = (await openedView.json()).viewId as string;
  return {
    async open(id: string) {assert.equal((await post('/bridge/stream/open', {id, endpoint: '$events', payload: {args: {}}}, view)).status, 200);},
    async read(...ids: string[]) {
      const response = await post('/bridge/stream/read', {ids}, view); assert.equal(response.status, 200);
      const bytes = new Uint8Array(await response.arrayBuffer()); assert.ok(bytes.byteLength <= STREAM_RESPONSE_BYTES);
      return {bytes: bytes.byteLength, frames: JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)) as Array<{id: string; type: string; value?: unknown; values?: unknown[]}>};
    },
  };
}
function exactLargeValue(id: string) {
  const overhead = Buffer.byteLength(JSON.stringify({id, type: 'data', value: ''}));
  const bodyBytes = STREAM_RESPONSE_BYTES - 2 - overhead;
  // Multibyte content catches code-unit estimates that look safe with ASCII.
  return '汉'.repeat(Math.floor(bodyBytes / 3)) + 'x'.repeat(bodyBytes % 3);
}

test('the old maximum UTF-8 value stays intact when a batch wrapper would exceed the response limit', async t => {
  const id = 'largest', expected = exactLargeValue(id);
  let returned = false;
  const h = await rawStreams(t, async function* () {try {yield expected;} finally {returned = true;}});
  await h.open(id);
  const first = await h.read(id); assert.equal(first.bytes, STREAM_RESPONSE_BYTES);
  assert.deepEqual(first.frames, [{id, type: 'data', value: expected}], 'a valid maximum single frame must not be trimmed, rejected, or enlarged by batch syntax');
  assert.deepEqual((await h.read(id)).frames, [{id, type: 'end'}]);
  assert.equal(returned, true);
});

test('a continuously ready small stream cannot starve a tail stream whose valid frame needs the full response', async t => {
  const id = 'large-tail', expected = exactLargeValue(id);
  const h = await rawStreams(t, async function* (index) {
    if (index === 1) {yield expected; return;}
    for (let i = 0; ; i++) yield 'small-' + i;
  });
  await h.open('busy'); await h.open(id);
  let delivered = false;
  const seenSmall: string[] = [];
  for (let round = 0; round < 3; round++) {
    const read = await h.read('busy', id);
    for (const frame of read.frames) if (frame.type === 'data') {
      const values = frame.values ?? [frame.value];
      if (frame.id === id) {assert.deepEqual(values, [expected]); delivered = true;}
      else seenSmall.push(...values as string[]);
    }
    if (delivered) break;
  }
  assert.ok(delivered, 'a tail packet must get an empty response budget in a bounded number of reads');
  assert.deepEqual(seenSmall, seenSmall.map((_, index) => 'small-' + index), 'earlier small values remain ordered and unskipped');
});

test('an over-limit opaque value becomes an intact error rather than truncated JSON or an oversize response', async t => {
  const h = await rawStreams(t, async function* () {yield 'x'.repeat(STREAM_RESPONSE_BYTES);});
  await h.open('too-large');
  const read = await h.read('too-large');
  assert.equal(read.frames.length, 1); assert.equal(read.frames[0]!.type, 'error');
  assert.ok(read.bytes < STREAM_RESPONSE_BYTES);
});