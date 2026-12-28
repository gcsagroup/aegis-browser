import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { startAssistantHost } from '../src/host/host.ts';
import { editQuestion, editedMaterial } from '../src/host/edit-question.ts';
import { editOrigin } from '../src/edit-question.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { selectionPrompt } from '../src/browser/selection.ts';
import { imageBelongsToSession } from '../src/server/image-attachments.ts';
import { crc32, deflateSync } from 'node:zlib';

test('inline edit forks before the original admission, preserves the original chat and recovers a lost receipt', { timeout: 30_000 }, async t => {
  const root = fileURLToPath(new URL('../.artifacts/edit-tests/', import.meta.url)); await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'profile-')), model = new FixtureModel(); let reads = 0;
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    browserContext: { async prepare() { reads++; return { status: 'ready', sources: [{ id: 'A', documentId: 'doc-A', title: '历史页面', url: 'https://example.test/a',
      text: 'ORIGINAL-PAGE-MATERIAL', capturedAt: new Date().toISOString(), truncated: false }] }; } },
    prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
  const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token); let lost = false;
  const copied: string[] = [];
  const page = await openAppTestPage({ origin: app.origin, token,
    initializeWindow(window) { Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText(text: string) { copied.push(text); } } }); },
    async beforeRequest(request) {
      if (!lost && new URL(request.url).pathname === '/bridge/question/edit') {
        lost = true; const headers = new Headers(request.headers); headers.set('origin', app.origin);
        const result = await fetch(request, { headers }); assert.equal(result.status, 200); await result.text();
        return Response.json({ error: 'controlled lost receipt' }, { status: 503 });
      }
    } });
  t.after(async () => { await page.close(); await app.dispose(); await host.fiber.dispose(); assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep)); await rm(dataRoot, { recursive: true, force: true }); });
  await page.wait(() => !!page.sessionId && !page.button('new').disabled, 'startup');
  for (const [index, question] of ['第一问', '原第二问', '第三问'].entries()) {
    page.edit(question); await page.wait(() => !page.button('send').disabled, 'original question ready to send'); page.button('send').click();
    await page.wait(() => page.rows('assistant').includes(`fixture-answer-${index + 1}`) && page.button('stop').hidden, 'answer');
  }
  const originalId = page.sessionId as SessionId;
  using original = await host.sessionQuery.observeSession(originalId, { projectionMode: 'none' });
  const question = original.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user')[1]!;
  assert.equal(question.type, 'user/message');
  const messageId = question.type === 'user/message' ? question.data.id : '';
  const material = editedMaterial(original.events, { actionId: 'check', messageId, text: '新第二问' });
  assert.ok(material.cut < Number(question.seq) - 1, 'cut must exclude the earlier inbox insertion');
  page.edit('保留底部草稿');
  const wrapper = page.element('messages').querySelectorAll<HTMLElement>('.user-message')[1]!;
  wrapper.querySelector<HTMLButtonElement>('.copy-question')!.click();
  await page.wait(() => copied.length === 1, 'copy question'); assert.equal(copied[0], '原第二问');
  wrapper.querySelector<HTMLButtonElement>('.edit-question')!.click();
  const editor = wrapper.querySelector<HTMLTextAreaElement>('.message-editor')!;
  const change = (text: string) => { editor.value = text; editor.dispatchEvent(new page.dom.window.Event('input', { bubbles: true })); };
  assert.equal(wrapper.querySelector<HTMLButtonElement>('.update-question')!.disabled, true);
  change('先取消'); editor.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(wrapper.querySelector('.message-editor'), null); assert.equal(page.input.value, '保留底部草稿');
  wrapper.querySelector<HTMLButtonElement>('.edit-question')!.click(); change('新第二问');
  wrapper.querySelector<HTMLButtonElement>('.update-question')!.click();
  await page.wait(() => !wrapper.querySelector<HTMLElement>('.message-editor-notice')!.hidden, 'lost receipt leaves edit text', true);
  assert.equal(editor.value, '新第二问'); assert.equal(page.sessionId, originalId);
  wrapper.querySelector<HTMLButtonElement>('.update-question')!.click();
  await page.wait(() => page.sessionId !== originalId && page.rows('assistant').includes('fixture-answer-4'), 'recovered child', true);
  assert.deepEqual(page.rows('user'), ['第一问', '新第二问']);
  assert.deepEqual(page.rows('assistant'), ['fixture-answer-1', 'fixture-answer-4']);
  assert.equal(model.calls.length, 4); assert.equal(reads, 3, 'editing uses durable historical material');
  assert.ok(JSON.stringify(model.calls[3]).includes('ORIGINAL-PAGE-MATERIAL'));
  using child = await host.sessionQuery.observeSession(page.sessionId as SessionId, { projectionMode: 'none' });
  const edited = child.events.find(event => event.type === 'user/message' && editOrigin(event.data.source));
  assert.ok(edited?.type === 'user/message'); assert.equal(editOrigin(edited.data.source)?.cut, material.cut);
  using unchanged = await host.sessionQuery.observeSession(originalId, { projectionMode: 'none' });
  assert.deepEqual(unchanged.events, original.events, 'the complete old branch remains unchanged');
  page.showHistoryContext();
  t.diagnostic(JSON.stringify({stage:'before-copy-conversation',selected:page.sessionId,expected:child.header.id,
    disabled:page.button('copy-conversation').disabled,menuHidden:page.element('history-context').hidden,
    running:page.element('jump-latest').dataset.running,stopHidden:page.button('stop').hidden}));
  await page.wait(()=>page.sessionId===child.header.id&&!page.element('history-context').hidden&&!page.button('copy-conversation').disabled,
    'selected branch copy control is available',true);
  page.button('copy-conversation').click();
  await page.wait(() => copied.length === 2, 'copy complete selected conversation', true);
  assert.match(copied[1]!, /第一问[\s\S]*fixture-answer-1[\s\S]*新第二问[\s\S]*fixture-answer-4/);
  assert.doesNotMatch(copied[1]!, /原第二问|第三问|aegisEdit|runtime-context|ORIGINAL-PAGE-MATERIAL/);
  page.openHistory(originalId); await page.wait(() => page.sessionId === originalId && page.rows('user').length === 3, 'old branch opens', true);
  assert.equal(page.input.value, '保留底部草稿');
  const duplicate = await editQuestion(host, originalId, { actionId: editOrigin(edited.data.source)!.actionId, messageId, text: '新第二问' }, new AbortController().signal);
  assert.equal(duplicate, child.header.id); assert.equal(model.calls.length, 4);
});

test('first-question branch retains original images and quotes and is idempotent after a cold restart', { timeout: 25_000 }, async t => {
  const root = fileURLToPath(new URL('../.artifacts/edit-tests/', import.meta.url)); await mkdir(root, { recursive: true });
  const dataRoot = await mkdtemp(join(root, 'cold-')); const models: FixtureModel[] = [];
  const start = async () => {
    const model = new FixtureModel(); models.push(model);
    model.listModels = async provider => [{ provider, id: 'fixture', name: 'TEST ONLY', inputModalities: ['text', 'image'] }];
    model.resolveModel = async (provider, id) => ({ provider, id, name: 'TEST ONLY', inputModalities: ['text', 'image'] });
    return startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
      prepare(ctx) { ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model)); } });
  };
  let host = await start();
  t.after(async () => { await host.fiber.dispose(); assert.ok(resolve(dataRoot).startsWith(resolve(root) + sep)); await rm(dataRoot, { recursive: true, force: true }); });
  const parentId = (await host.sessionController.create({})).sessionId;
  const resolved = await host.sessionController.resolveAgent(parentId); assert.ok('agent' in resolved);
  const chunk = (name: string, data: Buffer) => { const bytes = Buffer.concat([Buffer.from(name), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(bytes)); return Buffer.concat([head, bytes, tail]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(2); header.writeUInt32BE(2, 4); header[8] = 8; header[9] = 6;
  const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.alloc(18))), chunk('IEND', Buffer.alloc(0))]);
  const image = await host.attachments.saveImage({ data: png, mediaType: 'image/png', name: '原图.png' });
  const quote = { selectionId: 'quote-1', sessionId: parentId, document: { profileId: 'p', windowId: 'w', tabId: 't', documentId: 'd', url: 'https://example.test/q', title: '引文来源' },
    capturedAt: new Date().toISOString(), text: '引用保持原样' };
  const original = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: selectionPrompt('原问题', [quote]) }, { type: 'image', attachment: image }] });
  resolved.agent.followup(original); await resolved.agent.whenIdle();
  const intent = { actionId: 'cold-image-edit', messageId: original.id, text: '修改后的问题' };
  const childId = await editQuestion(host, parentId, intent, new AbortController().signal);
  const target = await host.sessionController.resolveAgent(childId); assert.ok('agent' in target); await target.agent.whenIdle();
  assert.equal(models[0]!.calls.length, 2);
  using before = await host.sessionQuery.observeSession(childId, { projectionMode: 'none' });
  assert.equal(imageBelongsToSession(before.events, image), true);
  const own = before.events.find(event => event.type === 'user/message' && editOrigin(event.data.source)); assert.ok(own?.type === 'user/message');
  assert.match(JSON.stringify(own.data.content), /修改后的问题/); assert.match(JSON.stringify(own.data.content), /引用保持原样/);
  assert.deepEqual(own.data.content.find(block => block.type === 'image')?.attachment, image);
  await host.sessionPersistence.flush(); await host.fiber.dispose(); host = await start();
  assert.equal(await editQuestion(host, parentId, intent, new AbortController().signal), childId);
  assert.equal(models[1]!.calls.length, 0, 'recovery must not start another model answer');
  using after = await host.sessionQuery.observeSession(childId, { projectionMode: 'none' });
  assert.equal(imageBelongsToSession(after.events, image), true);
  const restored = after.events.find(event => event.type === 'user/message' && editOrigin(event.data.source)); assert.ok(restored?.type === 'user/message');
  assert.deepEqual(restored.data.source, own.data.source, 'durable branch provenance survives JSONL restore');
  await assert.rejects(editQuestion(host, parentId, { ...intent, text: '同 action 被篡改' }, new AbortController().signal));
});
