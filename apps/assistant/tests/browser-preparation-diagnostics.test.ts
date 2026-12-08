import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdir, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createNativeFixture} from './support/native.ts';
import {NATIVE_CONTAINER_SCROLL_VERSION} from '../src/browser/actions.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';
import type {BrowserPreparationFact, BrowserPreparationObserver} from '../src/browser/preparation-diagnostics.ts';
import {createBrowserPreparationSink, BROWSER_DIAGNOSTICS_MAX_BYTES} from '../src/server/preparation-diagnostics.ts';

async function setup(t: TestContext, observer?: BrowserPreparationObserver, twice = false, text = 'PRIVATE_BODY_CANARY') {
  let failures = 0;
  const native = createNativeFixture({actionsVersion: NATIVE_CONTAINER_SCROLL_VERSION,
    actionReply: () => {assert.fail('a preparation probe must never dispatch input');},
    onPreparationFact: observer,
    onReadFailure() {if (twice && ++failures === 1) native.failNextRead('stale-document');},
  });
  t.after(() => native.close());
  const sessionId = `session-${randomUUID()}`, requestId = randomUUID();
  native.addTab({tabId: 'A', documentId: 'document-A', url: 'https://example.test/current', title: 'PRIVATE_TITLE_CANARY',
    text, bindingSessionId: sessionId, sharedSessionIds: [sessionId], activate: true});
  native.browser.configureSessions({async createSession() {assert.fail('reuse the exact test chat');}, async verifySession() {}});
  const surface = await native.open('preparation-diagnostics'), state = await native.browser.state(surface.id);
  assert.ok(state.selectionKey);assert.equal(state.sessionId, sessionId);
  const request = {sessionId, requestId, signal: AbortSignal.timeout(5_000)} as BrowserContextPreparation;
  await native.browser.bindPrompt(surface.id, sessionId, requestId, state.selectionKey, false, {id: 'test-origin', signal: request.signal});
  return {native, request, surface};
}

for (const kind of ['stable', 'single-stale', 'two-stale'] as const) test(
  'preparation observations describe existing attempts without adding reads: ' + kind, async t => {
    const facts: BrowserPreparationFact[] = [];
    const h = await setup(t, fact => {assert.ok(Object.isFrozen(fact));facts.push(fact);}, kind === 'two-stale');
    if (kind !== 'stable') h.native.failNextRead('stale-document');
    const context = await h.native.browser.prepare(h.request);
    const reads = h.native.requests.filter(row => row.method === 'context/read');
    assert.equal(reads.length, kind === 'stable' ? 1 : 2);
    assert.equal(h.native.requests.some(row => row.method === 'context/action'), false);
    assert.ok(reads.every(row => row.payload.revision === reads[0]!.payload.revision), 'the diagnostic never refreshes the original grant');
    assert.equal(context.status, kind === 'two-stale' ? 'unavailable' : 'ready');
    if (kind === 'two-stale') {
      assert.equal(context.preparationError, 'read-interrupted');
      assert.deepEqual(context.sources, []);
      assert.deepEqual(context.observationSources, [{id: 'A', documentId: 'document-A', url: 'https://example.test/current', title: 'PRIVATE_TITLE_CANARY'}]);
    }
    else assert.equal(context.sources[0]!.text, 'PRIVATE_BODY_CANARY');
    assert.deepEqual(facts.map(fact => [fact.attempt, fact.stage, fact.outcome, fact.code]), kind === 'stable'
      ? [[0, 'complete', 'ready', undefined]]
      : [[0, 'native-read', 'error', 'stale-document'], kind === 'single-stale'
        ? [1, 'complete', 'ready', undefined] : [1, 'native-read', 'error', 'stale-document']]);
    assert.ok(facts.every(fact => fact.sessionId === h.request.sessionId && fact.requestId === h.request.requestId
      && fact.initialRecovery && fact.sharedPages === 1 && fact.sourceRevision === fact.currentSourceRevision && fact.grantRevision !== undefined));
    assert.doesNotMatch(JSON.stringify(facts), /PRIVATE_|example\.test|document-A/);
  });

for (const behavior of ['absent', 'sync-throw', 'async-reject'] as const) test(
  'optional preparation observer cannot change successful reads or cancellation: ' + behavior, async t => {
    const observer: BrowserPreparationObserver | undefined = behavior === 'absent' ? undefined
      : behavior === 'sync-throw' ? () => {throw Error('PRIVATE_OBSERVER_ERROR');} : async () => {throw Error('PRIVATE_OBSERVER_ERROR');};
    const h = await setup(t, observer);
    h.native.failNextRead('stale-document');
    assert.equal((await h.native.browser.prepare(h.request)).status, 'ready');
    assert.equal(h.native.requests.filter(row => row.method === 'context/read').length, 2);
    const read = h.native.pauseNextRead('A');t.after(() => read.resume());
    const stop = new AbortController(), reason = Error('PRIVATE_USER_STOP_REASON');
    const pending = h.native.browser.prepare({...h.request, signal: stop.signal});
    const rejected = assert.rejects(pending, error => error === reason);
    await read.entered;stop.abort(reason);read.resume();await rejected;
    assert.equal(h.native.requests.some(row => row.method === 'context/action'), false);
  });

test('preparation cancellation keeps the original reason and records only a fixed code', async t => {
  const facts: BrowserPreparationFact[] = [], h = await setup(t, fact => {facts.push(fact);});
  const read = h.native.pauseNextRead('A');t.after(() => read.resume());
  const stop = new AbortController(), reason = Error('PRIVATE_CANCEL_BODY_AND_KEY');
  const pending = h.native.browser.prepare({...h.request, signal: stop.signal});
  const rejected = assert.rejects(pending, error => error === reason);
  await read.entered;stop.abort(reason);read.resume();await rejected;
  assert.equal(facts.length, 1);assert.equal(facts[0]!.outcome, 'error');assert.equal(facts[0]!.code, 'canceled');
  assert.equal(facts[0]!.stage, 'native-read');assert.doesNotMatch(JSON.stringify(facts), /PRIVATE_|example\.test/);
});

test('a source change during a held read is distinct from an unchanged Native stale reply', async t => {
  const facts: BrowserPreparationFact[] = [], h = await setup(t, fact => {facts.push(fact);});
  const read = h.native.pauseNextRead('A');t.after(() => read.resume());
  const pending = h.native.browser.prepare(h.request);
  await read.entered;
  h.native.navigate('A', {documentId: 'different-document', text: 'PRIVATE_REPLACEMENT_BODY'});
  await h.native.browser.state(h.surface.id);
  const result = await pending;read.resume();
  assert.equal(result.preparationError, 'scope-changed');assert.deepEqual(result.sources, []);
  assert.equal(facts.length, 1);assert.equal(facts[0]!.code, 'source-changed');
  assert.equal(facts[0]!.stage, 'native-read');assert.ok(facts[0]!.currentSourceRevision > facts[0]!.sourceRevision);
  assert.equal(h.native.packets.filter(row => row.kind === 'request' && row.method === 'context/read').length, 1,
    'the framed read was sent once before the gate; a different source is not retried under the old request');
  assert.doesNotMatch(JSON.stringify(facts), /PRIVATE_|different-document/);
});

test('preparation diagnostics distinguish a rejected read response from Native RPC failure', async t => {
  const facts: BrowserPreparationFact[] = [];
  const h = await setup(t, fact => {facts.push(fact);}, false, 'x'.repeat(48_001));
  await assert.rejects(h.native.browser.prepare(h.request), {code: 'protocol-error'});
  assert.deepEqual(facts.map(({stage, code, attempt}) => ({stage, code, attempt})),
    [{stage: 'read-response-validate', code: 'protocol-error', attempt: 0}]);
  assert.equal(h.native.packets.filter(row => row.kind === 'request' && row.method === 'context/read').length, 1);
  assert.equal(h.native.packets.some(row => row.method === 'context/action'), false);
});

test('preparation diagnostics distinguish metadata refresh after a valid read response', async t => {
  const facts: BrowserPreparationFact[] = [], h = await setup(t, fact => {facts.push(fact);});
  const read = h.native.pauseNextRead('A');t.after(() => read.resume());
  const pending = h.native.browser.prepare(h.request);
  await read.entered;h.native.failNextCatalog(3);read.resume();
  const result = await pending;
  assert.deepEqual(facts.map(({stage, code, outcome, attempt}) => ({stage, code, outcome, attempt})),
    [{stage: 'post-read-metadata-refresh', code: 'stale-document', outcome: 'error', attempt: 0},
      {stage: 'complete', code: undefined, outcome: 'ready', attempt: 1}]);
  assert.equal(result.status, 'ready');
  assert.equal(result.sources[0]!.text, 'PRIVATE_BODY_CANARY');
  const reads = h.native.requests.filter(row => row.method === 'context/read');
  assert.equal(reads.length, 2);
  assert.equal(reads[0]!.payload.revision, reads[1]!.payload.revision);
  assert.equal(h.native.packets.some(row => row.method === 'context/action'), false);
});

async function freshRoot(t: TestContext) {
  const base = fileURLToPath(new URL('../.artifacts/browser-preparation-diagnostics/', import.meta.url));
  await mkdir(base, {recursive: true});const root = await mkdtemp(join(base, 'profile-'));
  t.after(async () => {assert.equal(dirname(resolve(root)), resolve(base));await rm(root, {recursive: true, force: true});});
  return root;
}
const fact = (): BrowserPreparationFact => ({sessionId: `session-${randomUUID()}`, requestId: randomUUID(),
  time: Date.now(), elapsedMs: 3, attempt: 0, stage: 'read-and-refresh', outcome: 'error', code: 'stale-document',
  sourceRevision: 1, currentSourceRevision: 1, grantRevision: 2, sharedPages: 1, initialRecovery: true});

test('browser preparation file diagnostics require explicit same-Profile opt-in and discard caller extras', async t => {
  const root = await freshRoot(t);
  assert.equal(createBrowserPreparationSink(root, undefined), undefined);
  assert.equal(createBrowserPreparationSink(root, 'relative-path'), undefined);
  assert.equal(createBrowserPreparationSink(root, join(root, 'different-profile')), undefined);
  assert.equal(await stat(join(root, 'runtime')).then(() => true, () => false), false);
  const sink = createBrowserPreparationSink(root, root);assert.ok(sink);
  sink({...fact(), sessionId: 'PRIVATE_SESSION', requestId: 'PRIVATE_REQUEST', code: 'PRIVATE_ERROR',
    message: 'PRIVATE_BODY', url: 'PRIVATE_URL', key: 'PRIVATE_KEY', stack: 'PRIVATE_STACK'} as unknown as BrowserPreparationFact);
  await sink.flush();
  const text = await readFile(join(root, 'runtime/browser-preparation-facts.jsonl'), 'utf8'), value = JSON.parse(text.trim());
  assert.doesNotMatch(text, /PRIVATE_/);
  assert.deepEqual(Object.keys(value).sort(), ['schema', 'pid', 'stage', 'outcome', 'attempt', 'time', 'elapsedMs',
    'sourceRevision', 'currentSourceRevision', 'grantRevision', 'sharedPages', 'initialRecovery'].sort());
  const valid = fact();sink(valid);await sink.flush();
  const rows = (await readFile(join(root, 'runtime/browser-preparation-facts.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[1].sessionId, valid.sessionId);assert.equal(rows[1].requestId, valid.requestId);assert.equal(rows[1].code, 'stale-document');
});

test('browser preparation diagnostics bound both queued bytes and an existing log; failed writes cannot throw', async t => {
  const root = await freshRoot(t), sink = createBrowserPreparationSink(root, root);assert.ok(sink);
  const item = fact();for (let index = 0; index < 2_000; index++) sink(item);
  await sink.flush();const path = join(root, 'runtime/browser-preparation-facts.jsonl');
  assert.ok((await stat(path)).size <= BROWSER_DIAGNOSTICS_MAX_BYTES);
  // Use another owned directory: a deadline is not proof that an already
  // started filesystem operation in the first sink has finished.
  const resumedRoot = await freshRoot(t), resumedPath = join(resumedRoot, 'runtime/browser-preparation-facts.jsonl');
  await mkdir(join(resumedRoot, 'runtime'));
  const sentinel = ' '.repeat(BROWSER_DIAGNOSTICS_MAX_BYTES);
  await writeFile(resumedPath, sentinel);
  const resumed = createBrowserPreparationSink(resumedRoot, resumedRoot);assert.ok(resumed);resumed(item);await resumed.flush();
  assert.equal(await readFile(resumedPath, 'utf8'), sentinel);
  const failedRoot = await freshRoot(t);await writeFile(join(failedRoot, 'runtime'), 'owned non-directory test file');
  const failed = createBrowserPreparationSink(failedRoot, failedRoot);assert.ok(failed);assert.doesNotThrow(() => failed(item));
  await assert.doesNotReject(failed.flush());
});

test('diagnostic close has a deadline, rejects new facts and drops queued writes after a held filesystem call', {timeout:10_000}, async t => {
  const root = await freshRoot(t), moduleUrl = new URL('../src/server/preparation-diagnostics.js', import.meta.url).href;
  // Isolated child: Node's documented syncBuiltinESMExports keeps this narrow
  // fs test hook out of other tests and the product process.
  const script = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs/promises';
    import {syncBuiltinESMExports} from 'node:module';
    import {join} from 'node:path';
    const [moduleUrl,root] = process.argv.slice(1);
    const original=fs.appendFile.bind(fs),entered=Promise.withResolvers(),gate=Promise.withResolvers();
    let appends=0;
    fs.appendFile=async(...args)=>{appends++;entered.resolve();await gate.promise;return original(...args);};
    syncBuiltinESMExports();
    const {createBrowserPreparationSink}=await import(moduleUrl),sink=createBrowserPreparationSink(root,root);
    const item={sessionId:'session-12345678-1234-1234-1234-123456789abc',requestId:'12345678-1234-1234-1234-123456789abc',
      time:1,elapsedMs:0,attempt:0,stage:'complete',outcome:'ready',sourceRevision:1,currentSourceRevision:1,grantRevision:1,sharedPages:1,initialRecovery:true};
    sink(item);sink(item);await entered.promise;
    const keepAlive=setInterval(()=>{},1000);
    try{
      const start=performance.now(),closing=sink.close();assert.equal(sink.close(),closing);
      await closing;assert.ok(performance.now()-start<2000,'shutdown cannot await a held filesystem promise');
      sink(item);assert.equal(appends,1);
      gate.resolve();await sink.flush();assert.equal(appends,1,'neither the pending second line nor a new line can start');
      const lines=(await fs.readFile(join(root,'runtime/browser-preparation-facts.jsonl'),'utf8')).trim().split('\\n');
      assert.equal(lines.length,1);
      console.log(JSON.stringify({closeReturnedWhileFilesystemHeld:true,appends,lines:lines.length}));
    }finally{gate.resolve();clearInterval(keepAlive);}
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, moduleUrl, root], {windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
  let output = '', errors = '';child.stdout.on('data', bytes => {output += String(bytes);});child.stderr.on('data', bytes => {errors += String(bytes);});
  t.after(() => {if (child.exitCode === null) child.kill();});
  const code = await new Promise((accept, reject) => {child.once('exit', accept);child.once('error', reject);});
  assert.equal(code, 0, errors);assert.deepEqual(JSON.parse(output.trim()), {closeReturnedWhileFilesystemHeld: true, appends: 1, lines: 1});
});
