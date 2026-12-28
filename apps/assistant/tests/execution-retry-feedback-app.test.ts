import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

test('a held real retry admission visibly replaces the ended duration with the preparation activity in the same slot', {timeout: 30_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-retry-slot-')), arrived = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined, app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => {release.resolve(); try {await page?.close();} finally {try {await app?.dispose();} finally {try {await host?.fiber.dispose();} finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.match(basename(root), /^aegis-retry-slot-/); await rm(root, {recursive: true, force: true});
  }}}});
  const model = new class extends FixtureModel {
    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      this.calls.push(options);
      if (this.calls.length === 1) {
        yield {type: 'block-start', index: 0, blockType: 'tool-call'};
        yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('retry-slot-search'), name: 'web_search', arguments: '{"query":"retry slot fixture"}'}};
        yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
      }
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'block-end', index: 0, block: {type: 'text', text: this.calls.length === 2 ? 'ORIGINAL_DONE' : 'RETRY_DONE'}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    }
  }();
  host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false, model: {provider: 'fixture-only', model: 'fixture'},
    search: {id: 'exa-mcp', async search(request, signal) {signal?.throwIfAborted(); return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false, sources: []};}},
    prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));}});
  app = await listenAssistantApp(host, '5'.repeat(64));
  page = await openAppTestPage({origin: app.origin, token: '5'.repeat(64), async beforeRequest(request) {
    if (new URL(request.url).pathname === '/bridge/answer/retry') {arrived.resolve(); await release.promise;}
  }});
  const ui = page;
  await ui.wait(() => !!ui.sessionId && !ui.button('model-toggle').disabled, 'retry-slot ready');
  ui.edit('Run the controlled search'); await ui.wait(() => !ui.button('send').disabled, 'original sendable'); ui.button('send').click();
  await ui.wait(() => ui.rows('assistant').includes('ORIGINAL_DONE') && ui.element('jump-latest').dataset.running === 'false'
    && ui.element('messages').querySelector<HTMLButtonElement>('.retry-answer')?.disabled === false
    && ui.element('messages').querySelector<HTMLButtonElement>('.retry-answer')?.hidden === false, 'original formal end');
  const session = host.sessions.list().find(item => item.id === ui.sessionId); assert.ok(session);
  const turn = ui.element('messages').querySelector<HTMLElement>('.assistant-turn')!, slot = turn.querySelector<HTMLElement>('.execution-header')!;
  assert.equal(slot.hidden, true); assert.equal(slot.querySelector('.execution-title'), null);
  turn.querySelector<HTMLButtonElement>('.retry-answer')!.click(); await arrived.promise;
  const progress = turn.querySelector<HTMLElement>('.turn-progress')!; assert.ok(progress); assert.equal(progress.textContent, '正在准备重新回答…');
  assert.equal(session.snapshotEvents().filter(event => event.type === 'turn/start').length, 1, 'held request has not admitted a new execution turn');
  assert.equal(model.calls.length, 2); assert.equal(turn.querySelector<HTMLElement>('.turn-answers')!.hidden, true);
  const hiddenAncestors: string[] = [];
  for (let node: HTMLElement | null = progress; node && node !== turn.parentElement; node = node.parentElement) if (node.hidden) hiddenAncestors.push(node.className);
  t.diagnostic(JSON.stringify({hiddenAncestors, slotHidden: slot.hidden, activity: slot.dataset.activity, titleHidden: slot.querySelector<HTMLElement>('.execution-title')?.hidden}));
  assert.deepEqual(hiddenAncestors, [], 'preparation text must actually be visible, not merely present under a hidden ancestor');
  assert.equal(progress.closest('.execution-header'), slot); assert.equal(turn.firstElementChild, slot);
  assert.equal(slot.querySelector('.execution-title'), null, 'an old completed heading cannot replace new retry preparation');
  assert.equal(ui.dom.window.document.querySelectorAll('.turn-progress[role=status]').length, 1);
  release.resolve();
  await ui.wait(() => ui.rows('assistant').includes('RETRY_DONE') && ui.element('jump-latest').dataset.running === 'false', 'real retry completes normally');
  assert.equal(ui.rows('user').length, 1); assert.equal(ui.rows('assistant').length, 1); assert.equal(model.calls.length, 3); assert.deepEqual(ui.errors, []);
});
