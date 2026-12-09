import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {setTimeout as startDeadline, clearTimeout as clearDeadline} from 'node:timers';
import {dirname, join, resolve} from 'node:path';
import type {DshWindow} from '@deepseek-ai/dsh-client-modules/client';
import type {ISessions} from '@deepseek-ai/dsh-api-session-controller/client';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {createNativeFixture} from './support/native.ts';
import {openAppTestPage} from './support/app-page.ts';

type Page = Awaited<ReturnType<typeof openAppTestPage>>;
type Mode = 'joined-pull' | 'refresh-failure' | 'switch' | 'close' | 'retain-throw';
const gate = () => ({entered: Promise.withResolvers<void>(), release: Promise.withResolvers<void>()});
const finishContinuations = () => new Promise<void>(resolve => setImmediate(resolve));
async function bounded<T>(pending: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof startDeadline> | undefined;
  try {
    return await Promise.race([pending, new Promise<never>((_, reject) => {
      timer = startDeadline(() => reject(new Error('controlled gate timed out: ' + label)), 5000);
      timer.unref();
    })]);
  } finally { if (timer) clearDeadline(timer); }
}

/** Observe the real public service before the product obtains it. No catalog,
 * binding, ready value, or transport state is supplied by this observer. */
function observeSessions(window: Page['dom']['window'], observe: (sessions: ISessions) => void) {
  type Facade = NonNullable<DshWindow['__ModuleLoader__']>;
  let facade: Facade | undefined;
  Object.defineProperty(window, '__ModuleLoader__', {
    configurable: true,
    get: () => facade,
    set(value: Facade) {
      facade = new Proxy(value, {get(target, property) {
        if (property !== 'create') {
          const member: unknown = Reflect.get(target, property, target);
          return typeof member === 'function' ? member.bind(target) : member;
        }
        const create = target.create;
        return (...args: Parameters<typeof create>) => {
          const modules = create.apply(target, args), entries = modules.entries, start = entries.start;
          entries.start = (...startArgs: Parameters<typeof start>) => {
            startArgs[0].ctx.inject(['sessions'], context => {
              const sessions = context.get('sessions') as ISessions | undefined;
              if (sessions) observe(sessions);
            });
            return start.apply(entries, startArgs);
          };
          return modules;
        };
      }});
    },
  });
}

async function setup(t: TestContext, mode: Mode) {
  const control = gate(), catalog = gate(), refreshSettled = Promise.withResolvers<void>();
  const firstCreated = Promise.withResolvers<SessionId>();
  let home: string | undefined, host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined, page: Page | undefined;
  let native: ReturnType<typeof createNativeFixture> | undefined, sessions: ISessions | undefined;
  let firstSid: SessionId | undefined;
  const catalogStreams = new Set<string>(), listOrdinals = new WeakMap<Request, number>();
  const listReplies: {request: number; ids: string[]}[] = [];
  let listRequests = 0, refreshCalls = 0, syncThrows = 0, startedBackgroundPull = false;
  const retains: {sid: string; listRequests: number; known: boolean}[] = [];
  const model = new FixtureModel();
  // Register before the first acquired resource; release every gate even when
  // setup/assertion fails, and close independent owners through nested finally.
  t.after(async () => {
    control.release.resolve(); catalog.release.resolve();
    try { await page?.close(); } finally {
      try { await app?.dispose(); } finally {
        try { await host?.fiber.dispose(); } finally {
          try { await native?.close(); } finally {
            if (home) {
              assert.equal(dirname(resolve(home)), resolve(tmpdir()));
              await rm(home, {recursive: true, force: true});
            }
          }
        }
      }
    }
  });
  home = await mkdtemp(join(tmpdir(), 'aegis-native-catalog-'));
  native = createNativeFixture();
  host = await startAssistantHost({dataRoot: home, skills: false, contextualTitles: false,
    browserContext: native.browser, model: {provider: 'native-catalog-controlled', model: 'fixture'},
    prepare(context) {context.inject(['llm'], child => child.llm.registerAdapter(['native-catalog-controlled'], model));}});
  const officialHost = host, fixture = native;
  // Exactly the production Native factory contract; the SID is created only
  // when the real browser/state preparation asks for it, after initial list.
  fixture.browser.configureSessions({
    async createSession() {
      const sid = (await officialHost.sessionController.create({})).sessionId;
      if (!firstSid) {firstSid = sid; firstCreated.resolve(sid);}
      return sid;
    },
    async verifySession(sid) {
      await officialHost.sessionController.page({address: {kind: 'session', sessionId: sid as SessionId}, maxMessages: 1}, AbortSignal.timeout(5000));
    },
  });
  app = await listenAssistantApp(officialHost, '8'.repeat(64), {browser: fixture.browser});
  const scope = await fixture.open('catalog-initial');
  const observed = new WeakSet<ISessions>();
  page = await openAppTestPage({origin: app.origin, token: scope.token,
    initializeWindow(window) {
      observeSessions(window, service => {
        if (observed.has(service)) return;
        observed.add(service); sessions = service;
        const retain = service.retain, refresh = service.refresh;
        service.retain = function (...args: Parameters<ISessions['retain']>) {
          const sid = typeof args[0] === 'string' ? args[0] : args[0].childSessionId;
          retains.push({sid, listRequests, known: !!service.list.getSnapshot().byId[sid]});
          if (mode === 'retain-throw' && sid === firstSid && syncThrows === 0) {
            syncThrows++;
            throw new Error('controlled synchronous retain failure');
          }
          return retain.apply(this, args);
        };
        service.refresh = function () {
          refreshCalls++;
          const pending = refresh.call(this);
          if (refreshCalls >= 2) void pending.then(() => refreshSettled.resolve(), () => refreshSettled.resolve());
          return pending;
        };
      });
    },
    async beforeRequest(request) {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/bridge/stream/open') {
        const value: unknown = await request.clone().json();
        if (value && typeof value === 'object' && 'endpoint' in value
          && (value.endpoint === 'session/control' || value.endpoint === '$events')
          && 'id' in value && typeof value.id === 'string') catalogStreams.add(value.id);
      }
      if (pathname === '/bridge/api/session/list') {
        listRequests++; listOrdinals.set(request, listRequests);
        if (mode === 'refresh-failure' && listRequests >= 2) {
          return new Response(JSON.stringify({error: 'controlled catalog failure'}), {status: 503,
            headers: {'content-type': 'application/json'}});
        }
      }
      return undefined;
    },
    async afterResponse(request, response) {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/bridge/stream/read' && firstSid) {
        const frames: unknown = await response.clone().json();
        // Both official catalog paths may publish A. Hold every matching real
        // response, including later packets, until the fresh list has landed.
        if (Array.isArray(frames) && frames.some((frame: unknown) => frame && typeof frame === 'object'
          && 'id' in frame && typeof frame.id === 'string' && catalogStreams.has(frame.id)
          && JSON.stringify(frame).includes(firstSid!))) {
          control.entered.resolve(); await control.release.promise;
        }
      }
      if (pathname === '/bridge/api/session/list') {
        const body: unknown = await response.clone().json();
        assert.ok(body && typeof body === 'object' && 'result' in body);
        const result = body.result;
        assert.ok(result && typeof result === 'object' && 'ok' in result && result.ok === true && 'value' in result);
        const value = result.value;
        assert.ok(value && typeof value === 'object' && 'items' in value && Array.isArray(value.items));
        const ids = value.items.map((row: unknown) => {
          assert.ok(row && typeof row === 'object' && 'sessionId' in row && typeof row.sessionId === 'string');
          return row.sessionId;
        });
        const ordinal = listOrdinals.get(request); assert.ok(ordinal);
        listReplies.push({request: ordinal, ids});
        if (ordinal === 2 && mode !== 'refresh-failure' && mode !== 'retain-throw') {
          catalog.entered.resolve(); await catalog.release.promise;
        }
      }
      if (pathname === '/bridge/session/archived' && mode === 'joined-pull' && !startedBackgroundPull) {
        startedBackgroundPull = true;
        assert.ok(sessions);
        // Real public background pull snapshots the empty Host corpus. Its
        // response is held while Native creates A; select must join it first.
        void sessions.refresh().catch(() => {});
        await bounded(catalog.entered.promise, 'background catalog response');
      }
    },
  });
  const ui = page;
  return {ui, host: officialHost, native: fixture, scope, model, firstCreated: firstCreated.promise,
    control, catalog, refreshSettled: refreshSettled.promise,
    get sessions() {assert.ok(sessions); return sessions;},
    get listRequests() {return listRequests;}, get refreshCalls() {return refreshCalls;},
    get retains() {return retains;}, get listReplies() {return listReplies;}, get syncThrows() {return syncThrows;}};
}

async function ready(ui: Page, sid: SessionId) {
  await ui.wait(() => ui.sessionId === sid && ui.element('loading-state').hidden
    && !ui.button('new').disabled && !ui.sharingPending, 'Native catalog binding ready');
  ui.edit('检查发送门');
  await ui.wait(() => !ui.button('send').disabled, 'bound Native session can send');
  ui.edit('');
}

test('a Native-created SID waits for a fresh public catalog pull after joining an older pull', {timeout: 25_000}, async t => {
  const h = await setup(t, 'joined-pull'), sid = await bounded(h.firstCreated, 'Native-created SID');
  await h.ui.wait(() => h.refreshCalls >= 3, 'unknown SID joins the in-flight public pull');
  assert.equal(h.listRequests, 2, 'the select pull initially joins the existing real request');
  assert.equal(h.retains.some(row => row.sid === sid), false, 'unknown SID is not retained before discovery');
  assert.deepEqual(h.listReplies.find(row => row.request === 2)!.ids, [], 'the joined real reply predates A');
  h.catalog.release.resolve();
  await h.ui.wait(() => h.retains.some(row => row.sid === sid), 'fresh public list discovers A before retain');
  assert.ok(h.listReplies.find(row => row.request === 3)!.ids.includes(sid), 'one fresh real reply contains A');
  const retained = h.retains.find(row => row.sid === sid)!;
  assert.ok(retained.listRequests >= 3);
  assert.equal(retained.known, true, 'retain receives an identity supplied by the public catalog');
  h.control.release.resolve();
  await ready(h.ui, sid);
  assert.equal(h.model.calls.length, 0, 'initialization does not run a model');
});

for (const mode of ['refresh-failure', 'retain-throw'] as const)
test(`Native binding reports ${mode} for its current owner instead of staying in startup`, {timeout: 25_000}, async t => {
  const h = await setup(t, mode), sid = await h.firstCreated;
  await h.ui.wait(() => h.ui.element('loading-state').classList.contains('failed'), 'current binding failure becomes visible', true);
  assert.equal(h.ui.sessionId, sid);
  assert.equal(h.ui.button('send').disabled, true);
  if (mode === 'refresh-failure') {
    assert.equal(h.retains.filter(row => row.sid === sid).length, 1, 'the bounded catalog attempts end at the real retain error');
  } else assert.equal(h.syncThrows, 1, 'the public retain seam actually threw synchronously');
  assert.equal(h.model.calls.length, 0);
});

test('a late A catalog response cannot replace the Native B binding or its owned reference', {timeout: 30_000}, async t => {
  const h = await setup(t, 'switch'), a = await bounded(h.firstCreated, 'Native-created A');
  await bounded(h.catalog.entered.promise, 'held catalog response'); h.control.release.resolve();
  // Create B only after the original unknown-A race is held. The public
  // Client create result supplies its real placeholder; no catalog is fabricated.
  const b = await h.sessions.create();
  assert.notEqual(b, a);
  assert.ok(h.sessions.list.getSnapshot().byId[b]);
  const state = await h.native.browser.state(h.scope.id);
  assert.equal(state.sessionId, a); assert.ok(state.selectionKey);
  await h.native.browser.openHistory(h.scope.id, b, state.selectionKey);
  await h.ui.wait(() => h.ui.sessionId === b && h.ui.element('loading-state').hidden, 'known B binds while A pull is held');
  await ready(h.ui, b);
  h.catalog.release.resolve(); await bounded(h.refreshSettled, 'shared refresh settlement'); await finishContinuations();
  assert.equal(h.retains.some(row => row.sid === a), false, 'retired A does not acquire a late reference');
  assert.equal(h.ui.sessionId, b);
  h.ui.edit('只发送到当前B');
  await h.ui.wait(() => !h.ui.button('send').disabled, 'B remains sendable after late A'); h.ui.button('send').click();
  await h.ui.wait(() => h.ui.rows('assistant').includes('fixture-answer-1') && h.ui.button('stop').hidden, 'B answer reaches its own view');
  assert.equal(h.host.sessions.get(a)!.snapshotEvents().some(e => e.type === 'user/message'), false);
  assert.equal(h.host.sessions.get(b)!.snapshotEvents().findLast(e => e.type === 'turn/end')?.data.reason.kind, 'completed');
});

test('closing the Native view while catalog refresh waits prevents late retain', {timeout: 25_000}, async t => {
  const h = await setup(t, 'close'), sid = await h.firstCreated;
  await bounded(h.catalog.entered.promise, 'held catalog response'); h.control.release.resolve();
  await h.ui.close();
  h.catalog.release.resolve(); await bounded(h.refreshSettled, 'shared refresh settlement'); await finishContinuations();
  assert.equal(h.retains.some(row => row.sid === sid), false, 'a closed view cannot retain after its catalog wait');
  assert.equal(h.model.calls.length, 0);
});
