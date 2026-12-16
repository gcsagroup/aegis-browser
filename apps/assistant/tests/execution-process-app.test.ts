import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {openAppTestPage} from './support/app-page.ts';
import {FixtureModel} from './support/runtime.ts';

class HeaderModel extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    if (this.calls.length === 1) {
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('header-search'), name: 'web_search', arguments: '{"query":"header fixture"}'}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
    }
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: 'HEADER_DONE'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

test('actual app keeps one activity line above the answer and hides it at formal completion', {timeout: 30_000}, async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'aegis-process-header-'));
  let release!: () => void; const held = new Promise<void>(resolve => {release = resolve;});
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => {release(); try {await page?.close();} finally {try {await app?.dispose();} finally {try {await host?.fiber.dispose();} finally {assert.equal(dirname(resolve(dataRoot)), resolve(tmpdir())); assert.match(basename(dataRoot), /^aegis-process-header-/); await rm(dataRoot, {recursive: true, force: true});}}}});
  const model = new HeaderModel();
  host = await startAssistantHost({dataRoot, model: {provider: 'fixture-only', model: 'fixture'}, skills: false, contextualTitles: false,
    search: {id: 'exa-mcp', async search(request, signal) {await held; signal?.throwIfAborted(); return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false, sources: []};}},
    prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
  app = await listenAssistantApp(host, '7'.repeat(64)); page = await openAppTestPage({origin: app.origin, token: '7'.repeat(64)});
  const ui = page;
  await ui.wait(() => !!ui.sessionId && !ui.button('model-toggle').disabled, 'process header fixture ready');
  ui.edit('Run the controlled search'); await ui.wait(() => !ui.button('send').disabled, 'header sendable'); ui.button('send').click();
  await ui.wait(() => !!ui.element('messages').querySelector('.execution-header .turn-progress:not([hidden])'), 'formal tool progress belongs to the top header');
  const turn = ui.element('messages').querySelector<HTMLElement>('.assistant-turn')!;
  const header = turn.querySelector<HTMLElement>('.execution-process.execution-header')!;
  const progress = header.querySelector<HTMLElement>('.turn-progress')!;
  assert.equal(turn.firstElementChild, header, 'the live header must share the full turn boundary, including its streamed body');
  assert.equal(header.nextElementSibling?.className, 'turn-answers');
  assert.equal(ui.dom.window.document.querySelectorAll('.turn-progress').length, 1);
  assert.equal(ui.dom.window.document.querySelectorAll('.turn-progress[role=status]').length, 1);
  assert.equal(header.dataset.activity, 'true');
  assert.equal(progress.querySelectorAll('.progress-wave i').length, 3); assert.doesNotMatch(progress.textContent!, /总用时/);
  assert.equal(header.querySelector('button,[aria-expanded],.execution-viewport,.execution-item'), null);
  release();
  await ui.wait(() => header.hidden && header.querySelector('.execution-title') === null && header.dataset.activity === 'false' && ui.element('messages').textContent!.includes('HEADER_DONE'), 'formal end hides the same activity slot and renders its answer');
  assert.match(ui.element('messages').textContent!, /HEADER_DONE/); assert.equal(header.dataset.activity, 'false'); assert.equal(header.querySelector('.execution-activity')?.hasAttribute('hidden'), true);
  assert.equal(header.querySelector('button,[aria-expanded],.execution-viewport,.execution-item'), null);
  assert.deepEqual(ui.errors, []);
});


test('actual app retains the same live header while a tool turn streams its answer, without adding one to ordinary chat', {timeout: 30_000}, async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'aegis-process-writing-'));
  const searchGate = Promise.withResolvers<void>(), answerGate = Promise.withResolvers<void>(), chatGate = Promise.withResolvers<void>();
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => {searchGate.resolve(); answerGate.resolve(); chatGate.resolve(); try {await page?.close();} finally {try {await app?.dispose();} finally {try {await host?.fiber.dispose();} finally {
    assert.equal(dirname(resolve(dataRoot)), resolve(tmpdir())); assert.match(basename(dataRoot), /^aegis-process-writing-/); await rm(dataRoot, {recursive: true, force: true});
  }}}});
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options);
      if (this.calls.length === 1) {
        yield {type: 'block-start', index: 0, blockType: 'tool-call'};
        yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('writing-search'), name: 'web_search', arguments: '{"query":"writing fixture"}'}};
        yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
      }
      const firstAnswer = this.calls.length === 2, text = firstAnswer ? 'HEADER_WRITING' : 'PLAIN_WRITING';
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'text-delta', index: 0, text};
      await (firstAnswer ? answerGate.promise : chatGate.promise); options.signal?.throwIfAborted();
      yield {type: 'text-delta', index: 0, text: ' FINAL'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: text + ' FINAL'}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }();
  host = await startAssistantHost({dataRoot, model: {provider: 'fixture-only', model: 'fixture'}, skills: false, contextualTitles: false,
    search: {id: 'exa-mcp', async search(request, signal) {await searchGate.promise; signal?.throwIfAborted(); return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false, sources: []};}},
    prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
  app = await listenAssistantApp(host, '8'.repeat(64)); page = await openAppTestPage({origin: app.origin, token: '8'.repeat(64)});
  const ui = page;
  await ui.wait(() => !!ui.sessionId && !ui.button('model-toggle').disabled, 'writing header fixture ready');
  ui.edit('Run the controlled search'); await ui.wait(() => !ui.button('send').disabled, 'writing header sendable'); ui.button('send').click();
  await ui.wait(() => !!ui.element('messages').querySelector('.execution-header .turn-progress:not([hidden])'), 'tool wait has its actual live header');
  const turn = ui.element('messages').querySelector<HTMLElement>('.assistant-turn')!;
  const header = turn.querySelector<HTMLElement>('.execution-process.execution-header')!;
  const progress = header.querySelector<HTMLElement>('.turn-progress')!, session = host.sessions.list().find(session => session.id === ui.sessionId);
  assert.ok(session); searchGate.resolve();
  await ui.wait(() => ui.rows('assistant').join('').includes('HEADER_WRITING'), 'real Client received the held text delta');
  const observations: {at: number; sameHeader: boolean; active: boolean; text: string; running: boolean}[] = [];
  // The controlled model deliberately remains inside this text-delta window.
  // Unlike a single first-call paint sample, this checks a sustained live phase.
  do {
    observations.push({at: Date.now(), sameHeader: turn.firstElementChild === header && progress.closest('.execution-header') === header,
      active: header.dataset.activity === 'true' && !progress.hidden, text: progress.textContent ?? '', running: ui.element('jump-latest').dataset.running === 'true'});
    if (observations.at(-1)!.at - observations[0]!.at >= 800) break;
    await delay(100);
  } while (true);
  assert.ok(observations.at(-1)!.at - observations[0]!.at >= 800, 'held answer was observed for at least 800ms');
  assert.equal(session.snapshotEvents().some(event => event.type === 'turn/end'), false, 'the model is still streaming before the formal end');
  assert.ok(observations.every(sample => sample.sameHeader && sample.running && sample.active), 'the same process must keep its live header while the formal turn streams an answer');
  assert.ok(observations.every(sample => sample.text === '正在生成回答…'), 'a real text delta is generation, not reasoning or a model wait');
  assert.equal(ui.dom.window.document.querySelectorAll('.turn-progress').length, 1);
  assert.equal(ui.dom.window.document.querySelectorAll('.turn-progress[role=status]').length, 1);
  assert.equal(progress.querySelectorAll('.progress-wave i').length, 3); assert.doesNotMatch(progress.textContent!, /总用时|用时\d/);
  answerGate.resolve();
  await ui.wait(() => session.snapshotEvents().some(event => event.type === 'turn/end') && header.dataset.activity === 'false' && header.hidden && header.querySelector('.execution-title') === null, 'the formal end hides the same activity slot');
  assert.equal(header.dataset.activity, 'false'); assert.equal(header.querySelector('button,[aria-expanded]'), null);
  ui.edit('Reply without using a tool'); await ui.wait(() => !ui.button('send').disabled, 'ordinary chat sendable'); ui.button('send').click();
  await ui.wait(() => ui.rows('assistant').join('').includes('PLAIN_WRITING'), 'ordinary chat text is held');
  const plain = [...ui.element('messages').querySelectorAll<HTMLElement>('.assistant-turn')].find(node => node !== turn && node.textContent?.includes('PLAIN_WRITING'))!;
  assert.ok(plain); assert.equal(plain.querySelector('.execution-header:not([hidden])'), null, 'ordinary chat must not gain an empty process');
  assert.equal(ui.dom.window.document.querySelector('.turn-progress:not([hidden])'), null, 'ordinary chat keeps its existing hide-during-answer behavior');
  assert.equal(header.hidden, true, 'later turns do not restore an old completed heading');
  assert.equal(header.querySelector('.execution-title'), null);
  chatGate.resolve();
  await ui.wait(() => session.snapshotEvents().filter(event => event.type === 'turn/end').length === 2 && ui.element('jump-latest').dataset.running === 'false', 'ordinary chat reaches its own formal end');
  const fullTextStarted = Date.now(), fullTextDeadline = fullTextStarted + 5000;
  while (!ui.rows('assistant').join('').includes('PLAIN_WRITING FINAL')) {
    assert.deepEqual(ui.errors, []);
    assert.ok(Date.now() < fullTextDeadline, 'the complete formal answer must actually render within 5s of the observed terminal');
    await delay(10);
  }
  const fullDOMAfterTerminalMs = Date.now() - fullTextStarted; assert.ok(fullDOMAfterTerminalMs <= 5000, 'full DOM gate remains at most 5s');
  t.diagnostic(JSON.stringify({fullDOMAfterTerminalMs}));
  assert.match(ui.rows('assistant').join(''), /HEADER_WRITING FINAL/); assert.match(ui.rows('assistant').join(''), /PLAIN_WRITING FINAL/);
  assert.equal(header.querySelector('button,[aria-expanded]'), null); assert.deepEqual(ui.errors, []);
});
