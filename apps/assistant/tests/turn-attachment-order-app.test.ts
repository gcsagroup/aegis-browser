import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AttachmentId} from '@deepseek-ai/dsh-attachment';
import {ToolCallId, createToolResultMessage, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';
import {PUBLIC_IMAGES_KIND} from '../src/images/public-images.ts';

test('tool pictures and generated files wait below the completed streamed answer, without moving its text node', {timeout: 30_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-turn-attachments-'));
  const finish = Promise.withResolvers<void>();
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => {finish.resolve(); try {await page?.close();} finally {try {await app?.dispose();} finally {
    try {await host?.fiber.dispose();} finally {await rm(root, {recursive: true, force: true});}
  }}});
  const model = new class extends FixtureModel {override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'text-delta', index: 0, text: '正文正在输出'};
    await finish.promise;
    yield {type: 'text-delta', index: 0, text: '，现在结束。'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: '正文正在输出，现在结束。'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }}();
  host = await startAssistantHost({dataRoot: root, skills: false, contextualTitles: false,
    model: {provider: 'fixture-only', model: 'fixture'}, prepare(ctx) {ctx.inject(['llm'], child => child.llm.registerAdapter(['fixture-only'], model));}});
  app = await listenAssistantApp(host, '6'.repeat(64));
  page = await openAppTestPage({origin: app.origin, token: '6'.repeat(64)}); const ui = page;
  await ui.wait(() => !!ui.sessionId && !ui.button('model-toggle').disabled, 'initial UI');
  ui.edit('给我一段说明，附图和脚本'); await ui.wait(() => !ui.button('send').disabled, 'ordinary send'); ui.button('send').click();
  await ui.wait(() => ui.rows('assistant').includes('正文正在输出'), 'actual live delta');
  const textNode = ui.element('messages').querySelector('.message.assistant')!;
  const session = host.sessions.list().find(row => row.id === ui.sessionId); assert.ok(session);
  // Trusted controlled receipts exercise presentation; no external tools or cloud model.
  const imageCall = ToolCallId('ordered-image'), fileCall = ToolCallId('ordered-file');
  const imageEvent = session.append('tool/call', {turn: 1, step: 1, callId: imageCall, name: 'find_images', arguments: '{"query":"test"}'});
  session.append('tool/result', {turn: 1, step: 1,
    message: createToolResultMessage({callId: imageCall, isError: false, content: [{type: 'text', text: '图片已取得'}]}),
    meta: {kind: PUBLIC_IMAGES_KIND, provider: 'exa-mcp', retrievedAt: new Date().toISOString(), skipped: 0,
      images: [{attachment: {attachmentId: AttachmentId('sha256:' + 'a'.repeat(64)), bytes: 10, mediaType: 'image/png', width: 1, height: 1}, title: '图片', sourceUrl: 'https://example.test/picture'}]}},
    {surfaceOp: 'append', sourceEventSeqs: [imageEvent.seq]});
  const fileEvent = session.append('tool/call', {turn: 1, step: 1, callId: fileCall, name: 'create_file', arguments: '{"name":"demo.py"}'});
  session.append('tool/result', {turn: 1, step: 1, message: createToolResultMessage({callId: fileCall, isError: false,
    content: [{type: 'file', attachment: {attachmentId: AttachmentId('sha256:' + 'b'.repeat(64)), name: 'demo.py', bytes: 5}}]})},
    {surfaceOp: 'append', sourceEventSeqs: [fileEvent.seq]});
  await ui.wait(() => ui.element('messages').textContent?.includes('demo.py') === true, 'formal receipts reached rendered UI');
  const gallery = ui.element('messages').querySelector<HTMLElement>('.public-images')!;
  const files = ui.element('messages').querySelector<HTMLElement>('.generated-files')!;
  assert.equal(gallery.hidden, true, 'pictures cannot move the viewport away from live answer text');
  assert.equal(files.hidden, true, 'file delivery uses the same completed-answer boundary');
  finish.resolve();
  await ui.wait(() => ui.rows('assistant').includes('正文正在输出，现在结束。') && ui.button('stop').hidden && !gallery.hidden && !files.hidden, 'answer ended before attachments appear');
  assert.equal(ui.element('messages').querySelector('.message.assistant'), textNode, 'stream settlement keeps its text node');
  assert.equal(textNode.compareDocumentPosition(gallery) & ui.dom.window.Node.DOCUMENT_POSITION_FOLLOWING, ui.dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(textNode.compareDocumentPosition(files) & ui.dom.window.Node.DOCUMENT_POSITION_FOLLOWING, ui.dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
});
