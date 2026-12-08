/** Opt-in real-model regression for the sidebar's compiled UI/Host/Client.
 * Uses an isolated Profile. JSDOM is not native window/Chromium acceptance. */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {startAssistantHost} from '../../src/host/host.ts';
import {companyHostOptions, parseCompanyModelConfig} from '../../src/host/company-model.ts';
import {listenAssistantApp} from '../../src/server/app.ts';
import {openAppTestPage} from '../support/app-page.ts';

const configPath = process.argv[2]; if (!configPath) throw Error('Pass this project’s trusted model configuration path.');
const original = parseCompanyModelConfig(JSON.parse(await readFile(resolve(configPath), 'utf8')));
const variant = process.argv[3];
if (variant !== undefined && !['cu-on', 'cu-off'].includes(variant)) throw Error('Unknown controlled variant.');
const config = variant === 'cu-off' ? {...original, playwrightExecutable: undefined, playwrightStepBudget: undefined} : original;
const root = resolve(dirname(fileURLToPath(import.meta.resolve('@gcsa-aegis/assistant/package.json'))), '../..');
const output = join(root, '.artifacts/composer-feedback-20261125', `live-${Date.now()}`); await mkdir(output, {recursive: true});
const dataRoot = await mkdtemp(join(output, 'isolated-profile-'));
const log = (value: unknown) => process.stdout.write(JSON.stringify(value)+'\n');
const wait = async (predicate: () => boolean, label: string, ms = 180_000) => {
  const until = Date.now()+ms;
  while (!predicate()) {if (Date.now() >= until) throw Error(label); await delay(50);}
};
const results: Record<string, unknown>[] = [];
const budgetFacts: unknown[] = [], wireFacts: unknown[] = [];
const originalFetch = globalThis.fetch, modelOrigin = new URL(config.baseURL).origin;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const tracked = url.origin === modelOrigin && /\/(?:tokenize|chat\/completions)$/.test(url.pathname);
  if (!tracked) return originalFetch(input, init);
  const start = Date.now(), body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  const fact = {kind: url.pathname.endsWith('/tokenize') ? 'tokenize' : 'generation', started: start,
    bytes: typeof init?.body === 'string' ? Buffer.byteLength(init.body) : 0, messageCount: body?.messages?.length,
    tools: body?.tools?.map((tool: {function?: {name?: string}}) => tool.function?.name).filter(Boolean),
    status: undefined as number|undefined, elapsedMs: 0, error: undefined as string|undefined};
  wireFacts.push(fact);
  try {const response = await originalFetch(input, init); fact.status = response.status; return response;}
  catch (error) {fact.error = error instanceof Error ? error.name : 'unknown'; throw error;}
  finally {fact.elapsedMs = Date.now()-start;}
};
const host = await startAssistantHost({...companyHostOptions(dataRoot, config), contextualTitles: true, onBudgetFact: fact => {budgetFacts.push(fact);}});
const token = randomBytes(32).toString('hex'), server = await listenAssistantApp(host, token);
const pages: Awaited<ReturnType<typeof openAppTestPage>>[] = [];
const summarize = (page: typeof pages[number]) => {
  const session = host.sessions.get(page.sessionId as SessionId)!;
  const events = session.snapshotEvents();
  return {sessionId: session.id, seeded: session.header.isSeeded, title: page.element('conversation-title').textContent,
    answers: page.rows('assistant'), userMessages: page.rows('user'),
    turns: events.flatMap(event => event.type === 'turn/end' ? [{turn: event.data.turn, reason: event.data.reason.kind}] : []),
    titleCallsAccepted: events.filter(event => event.type === 'session/title' && event.data.source.kind === 'provider').length,
    failures: events.flatMap(event => event.type === 'turn/end' && event.data.reason.kind === 'error' ? [event.data.reason.error.code] : []),
    uiErrors: page.errors.length, statusError: page.element('status').classList.contains('error')};
};
try {
  log({phase: 'start', variant: variant ?? 'full', model: config.model, output, environment: 'compiled UI in JSDOM + official Host/Client + real configured model'});
  for (const mode of (variant ? ['queue'] as const : ['queue', 'steer'] as const)) {
    const page = await openAppTestPage({origin: server.origin, token}); pages.push(page);
    await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'live conversation ready');
    const previous = page.sessionId; page.button('add-pages').click(); page.button('new').click();
    await page.wait(() => page.sessionId !== previous && !page.button('new').disabled, 'isolated new conversation per delivery mode');
    const started = Date.now();
    page.edit('用三点解释浏览器缓存'); await page.wait(() => !page.button('send').disabled, 'first real prompt ready'); page.button('send').click();
    await wait(() => !page.button('stop').hidden && page.input.value === '', 'FIRST_REQUEST_NOT_ADMITTED', 10_000);
    await wait(() => page.element('conversation-title').textContent === '用三点解释浏览器缓存', 'FIRST_FALLBACK_NOT_SHOWN', 5000);
    page.edit('把第二点改成面向小学生的说法');
    assert.equal(page.button('stop').hidden, true);
    assert.equal(page.element('input-delivery').querySelector('.input-pending-row'), null);
    await page.wait(() => !page.button('send').disabled, 'follow-up ready');
    if(mode==='steer')page.input.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}));else page.button('send').click();
    await wait(() => page.input.value === '', 'FOLLOWUP_NOT_ADMITTED', 10_000);
    const admittedMs = Date.now()-started; log({phase: 'accepted', mode, admittedMs});
    await wait(() => {
      if (summarize(page).failures.length) throw Error('FORMAL_REQUEST_FAILED');
      return page.rows('user').length === 2 && page.rows('assistant').length >= 2 && page.button('stop').hidden;
    }, 'ANSWERS_NOT_COMPLETED');
    await wait(() => {const title = host.sessionTitle.get(host.sessions.get(page.sessionId as SessionId)!);
      return title?.source.kind === 'provider' && page.element('conversation-title').textContent === title.title;}, 'FIRST_SUMMARY_NOT_GENERATED', 25_000);
    const result = {mode, admittedMs, completedMs: Date.now()-started, ...summarize(page)};
    assert.ok(result.turns.every(turn => turn.reason === 'completed')); assert.equal(result.uiErrors, 0); assert.equal(result.statusError, false);
    assert.equal(result.turns.length, mode === 'queue' ? 2 : 1);
    results.push(result); log({phase: 'passed', mode, completedMs: result.completedMs, title: result.title, turns: result.turns});
    if (mode === 'queue' && !variant) {
      const parentId = page.sessionId, branchAt = Date.now();
      const wrapper = page.element('messages').querySelector<HTMLElement>('.user-message')!;
      wrapper.querySelector<HTMLButtonElement>('.edit-question')!.click();
      const editor = wrapper.querySelector<HTMLTextAreaElement>('.message-editor')!;
      editor.value = '用三点解释浏览器缓存，每点一句话'; editor.dispatchEvent(new page.dom.window.Event('input', {bubbles: true}));
      wrapper.querySelector<HTMLButtonElement>('.update-question')!.click();
      await wait(() => page.sessionId !== parentId && page.rows('assistant').length >= 1 && page.button('stop').hidden, 'EDITED_FIRST_ANSWER_NOT_COMPLETED');
      await wait(() => {const title = host.sessionTitle.get(host.sessions.get(page.sessionId as SessionId)!);
        return title?.source.kind === 'provider' && page.element('conversation-title').textContent === title.title;}, 'SEEDED_FIRST_SUMMARY_NOT_GENERATED', 25_000);
      const branch = {mode: 'edited-first-question', completedMs: Date.now()-branchAt, ...summarize(page)};
      assert.equal(branch.seeded, true); assert.equal(branch.turns.length, 1); assert.equal(branch.userMessages.length, 1); assert.equal(branch.titleCallsAccepted, 1);
      results.push(branch); log({phase: 'passed', mode: branch.mode, completedMs: branch.completedMs, title: branch.title});
    }
    await page.close(); pages.pop();
  }
} catch (error) {
  results.push({failure: error instanceof assert.AssertionError ? 'ASSERTION_FAILED' : error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'LIVE_PROBE_FAILED',
    ...pages.length ? summarize(pages.at(-1)!) : {}});
  process.exitCode = 1; log({phase: 'failed', reason: results.at(-1)?.failure});
} finally {
  await writeFile(join(output, 'results.json'), JSON.stringify({model: config.model, variant: variant ?? 'full', results, budgetFacts, wireFacts}, null, 2));
  for (const page of pages) {if (!page.button('stop').hidden && !page.button('stop').disabled) page.button('stop').click(); await page.close();}
  await server.dispose(); await host.fiber.dispose();
  globalThis.fetch = originalFetch;
  assert.equal(dirname(resolve(dataRoot)), resolve(output)); await rm(dataRoot, {recursive: true, force: true});
}
