import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes, createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { checkedDownloadLocation } from '../src/host/playwright-save-link.ts';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory } from 'fake-indexeddb';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { listenAssistantApp } from '../src/server/app.ts';
import { sessionFiles } from '../src/files/references.ts';
import { FixtureModel } from './support/runtime.ts';
import { openAppTestPage } from './support/app-page.ts';
import { fileCodec } from '../src/files/codec.ts';
import { normalizeUiLocale, uiText } from '../src/ui-locale.ts';

const prefix = 'mcp__playwright-mcp__browser_';
class DownloadFixture extends FixtureModel {
  ordinaryNext = false;
  target = '';
  constructor(readonly url: string) { super(); }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options); const step = this.calls.length;
    if (this.ordinaryNext) {
      this.ordinaryNext = false;
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('ordinary-next-download'), name: prefix + 'click', arguments: JSON.stringify({ target: this.target }) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    if (step <= 2) {
      assert.ok(options.tools?.some(tool => tool.name === prefix + 'save_link'), 'the original-file intent must be in the authorized catalog');
      const text = options.messages.filter(message => message.role === 'tool').flatMap(message => message.content).filter(block => block.type === 'text').map(block => block.text).join('\n');
      const target = /(?:link|button) "Original" \[ref=((?:f\d+)?e\d+)\]/.exec(text)?.[1];
      if (step === 2) assert.ok(target, 'use the actual fresh snapshot ref');
      if (target) this.target = target;
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('download-' + step),
        name: prefix + (step === 1 ? 'navigate' : 'save_link'), arguments: JSON.stringify(step === 1 ? { url: this.url } : { target }) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CONTROLLED DOWNLOAD FINAL' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('浏览器下载可使用系统临时目录，拒绝文件及中间目录改向', async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-download-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, 'files');
  await mkdir(folder);
  const path = join(folder, 'original.pdf');
  await writeFile(path, '本地样本');
  const canonical = await realpath(path);
  assert.equal((await checkedDownloadLocation(canonical)).canonical, canonical);
  for (const invalid of [undefined, 42, 'original.pdf', canonical + '\0', canonical + 'a'.repeat(2001),
    [dirname(canonical), '..', 'files', 'original.pdf'].join(sep)]) {
    await assert.rejects(checkedDownloadLocation(invalid), /未确认原文件下载完成/);
  }
  await assert.rejects(checkedDownloadLocation(dirname(canonical)), /下载文件位置已变化/);
  if (process.platform === 'darwin') {
    assert.equal((await checkedDownloadLocation(canonical.replace(/^\/private\/(var|tmp)\//, '/$1/'))).canonical, canonical);
  }
  await symlink(folder, join(root, 'alias'), 'junction');
  await assert.rejects(checkedDownloadLocation(join(root, 'alias', 'original.pdf')), /下载文件位置已变化/);
  if (process.platform !== 'win32') {
    const alias = join(folder, 'alias.pdf');
    await symlink(path, alias);
    await assert.rejects(checkedDownloadLocation(alias), /下载文件位置已变化/);
  }
});

for (const kind of ['attachment', 'cold-attachment', 'inline', 'button', 'stopping-click', 'stopping-download', 'storing'] as const) test(
  `official original-file delivery: ${kind}`, { skip: !process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE, timeout: 45_000 }, async t => {
    const fixture = await fileCodec({ operation: 'generate', format: 'pdf', content: '# Original fixture\nUnmodified downloaded source bytes.' }, AbortSignal.timeout(10_000));
    if (!('data' in fixture)) throw Error('Invalid PDF fixture');
    const payload = fixture.data; // Only the test server makes this fixture; the download tool must preserve its exact bytes.
    const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    const expected = hash(payload); let navigations = 0, downloads = 0, buttonClicks = 0;
    const attachment = kind === 'attachment' || kind === 'cold-attachment';
    const server = createServer((req, res) => {
      if (req.url === '/') navigations++;
      if (req.url === '/original.pdf') { downloads++; res.writeHead(200, { 'content-type': 'application/pdf',
        'content-length': payload.length, 'content-disposition': `${attachment || kind === 'stopping-click' || kind === 'stopping-download' ? 'attachment' : 'inline'}; filename="original.pdf"` });
        if (kind === 'stopping-download' && downloads === 1) res.write(payload.subarray(0, 256));
        else res.end(payload);
        return; }
      if (req.url === '/clicked') { buttonClicks++; res.end('ok'); return; }
      res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Original file fixture</title>'
        + (kind === 'button' ? '<button onclick="fetch(\'/clicked\')">Original</button>'
          : '<a href="/original.pdf" target="_blank"' + (kind === 'stopping-click' ? ' style="position:absolute;animation:move 3s linear"' : '') + '>Original</a>')
        + '<style>@keyframes move{from{left:0}to{left:300px}}</style>');
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    t.after(async () => { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); });
    const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
    const base = fileURLToPath(new URL('../.artifacts/playwright-file-tests/', import.meta.url));
    await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'profile-'));
    const model = new DownloadFixture(url); let authority = new AbortController(), clickEntered = 0, collectEntered = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const approvals: {requestId: string; navigations: number; downloads: number}[] = [];
    let sentAt = 0;
    const host = await startAssistantHost({ dataRoot: root, skills: false, model: { provider: 'fixture-only', model: 'fixture' },
      playwrightExecutable: process.env.AEGIS_TEST_PLAYWRIGHT_EXECUTABLE,
      browserContext: { async prepare() { return { status: 'not-shared', sources: [] }; }, workspaceActionSignal() { return authority.signal; },
        async requestActionApproval({requestId, workspaceAction, signal}) {
          assert.ok(workspaceAction, '必须收到独立浏览器操作授权');
          // 冷启动曾用去 6.67 秒才进入首次授权。只补足这段等待，保留真实的浏览器启动、导航和下载。
          if (kind === 'cold-attachment' && !approvals.length) {
            const remaining = sentAt + 7_000 - performance.now();
            if (remaining > 0) await delay(remaining, undefined, {signal});
          }
          approvals.push({requestId, navigations, downloads});
          return { outcome: 'allowed-once' };
        } },
      prepare(ctx) {
        ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); });
        if (kind === 'stopping-click' || kind === 'stopping-download') ctx.inject(['tools'], child => {
          child.on('tools/execute', async (exec, next) => {
            if (exec.name === prefix + 'save_link' && kind === 'stopping-click') {
              const click = child.tools.get(prefix + 'click', exec.agent)!;
              const original = click.execute;
              click.execute = async (args, actual) => {
                click.execute = original; clickEntered++;
                timer = setTimeout(() => authority.abort(), 150);
                return original(args, actual);
              };
            }
            if (exec.name === prefix + 'save_link' && kind === 'stopping-download') {
              const backend = child.tools.get(prefix + 'run_code_unsafe', exec.agent)!;
              const original = backend.execute;
              backend.execute = async (args, actual) => {
                const value = await original(args, actual);
                if ((args as { code?: string }).code?.includes('return record.result')) {
                  backend.execute = original; collectEntered++;
                  assert.match(JSON.stringify(value), /pending/);
                  timer = setTimeout(() => authority.abort(), 150);
                }
                return value;
              };
            }
            return next();
          });
        });
      } });
    let storageCalls = 0;
    if (kind === 'storing') {
      const save = host.attachments.saveFileStream.bind(host.attachments);
      host.attachments.saveFileStream = async input => { storageCalls++; const saved = await save(input); authority.abort(); return saved; };
    }
    const token = randomBytes(32).toString('hex'), app = await listenAssistantApp(host, token);
    // This View must precede the UI-created Session, so its initial official
    // owner catalog cannot already grant the later file's Session.
    const foreign = await fetch(app.origin + '/bridge/view/open', { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: app.origin, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(foreign.status, 200);
    const foreignView = await foreign.json() as { viewId: string };
    let view: string | undefined; const objects = new Map<string, Blob>(), saved: { name: string; blob: Blob }[] = [];
    const page = await openAppTestPage({ origin: app.origin, token,
      beforeRequest: async request => { view = request.headers.get('x-aegis-view') ?? view; },
      initializeWindow(window) {
        Object.assign(window, { indexedDB: new IDBFactory(), Blob, File });
        Object.assign(window.URL, { createObjectURL(blob: Blob) { const key = 'blob:' + objects.size; objects.set(key, blob); return key; }, revokeObjectURL(key: string) { objects.delete(key); } });
        window.HTMLAnchorElement.prototype.click = function () { const blob = objects.get(this.href); assert.ok(blob); saved.push({ name: this.download, blob }); };
      } });
    t.after(async () => { clearTimeout(timer); await page.close(); await app.dispose(); await host.fiber.dispose();
      assert.equal(dirname(resolve(root)), resolve(base)); await rm(root, { recursive: true, force: true }); });
    await page.wait(() => !!page.sessionId && !page.input.disabled, 'download app ready');
    page.edit('/browser-use Save the original file'); await page.wait(() => !page.button('send').disabled, 'send ready');
    sentAt = performance.now(); page.button('send').click();
    // 首次授权前 Playwright 才启动浏览器。按实际进展分别验收，任何一步停滞仍受原来的 10 秒限制。
    await page.wait(() => approvals.length >= 1, 'browser startup and navigation approval');
    const first = approvals.at(0);
    assert.ok(first?.requestId);
    assert.deepEqual(first, {requestId: first.requestId, navigations: 0, downloads: 0});
    await page.wait(() => approvals.length >= 2, 'navigation, live snapshot and original-file approval');
    assert.deepEqual(approvals[1], {requestId: first.requestId, navigations: 1, downloads: 0});
    assert.ok(model.target, '下载授权必须使用本次导航取得的快照引用');
    await page.wait(async () => {
      if (!page.button('stop').hidden) return false;
      const material = await host.sessionQuery.readSession(page.sessionId as Parameters<typeof host.sessionQuery.readSession>[0]);
      return material.events.some(event => event.type === 'turn/end');
    }, 'download final');
    const material = await host.sessionQuery.readSession(page.sessionId as Parameters<typeof host.sessionQuery.readSession>[0]);
    // 审批预览只有展示文案，直接核对落盘的工具标识与参数，不依赖界面语言。
    const calls = material.events.flatMap(event => event.type === 'tool/call'
      ? [{name: event.data.name, args: JSON.parse(event.data.arguments)}] : []);
    assert.deepEqual(calls, [
      {name: prefix + 'navigate', args: {url}},
      {name: prefix + 'save_link', args: {target: model.target}},
    ]);
    const result = material.events.findLast(event => event.type === 'tool/result'); assert.equal(result?.type, 'tool/result');
    if (result?.type !== 'tool/result') throw Error('No actual durable tool result');
    const files = sessionFiles(material.events), cards = page.element('messages').querySelectorAll<HTMLElement>('.generated-files .file-card');
    const successful = attachment || kind === 'inline';
    assert.equal(result.data.message.isError ?? false, !successful, JSON.stringify(result.data.message.content));
    assert.equal(files.length, successful ? 1 : 0); assert.equal(cards.length, successful ? 1 : 0);
    assert.equal(approvals.length, 2, 'both navigation and original download use real action approval');
    if (!successful) {
      if (kind === 'storing') assert.equal(storageCalls, 1, 'revocation must actually follow official durable storage');
      if (kind === 'stopping-click') assert.equal(clickEntered, 1, 'stop must follow actual delegated click entry, not the preparation IPC');
      if (kind === 'stopping-download') assert.equal(collectEntered, 1, 'stop must follow a real pending Download completion query');
      if (kind === 'stopping-click') await new Promise(done => setTimeout(done, 3400));
      assert.equal(downloads, kind === 'storing' || kind === 'stopping-download' ? 1 : 0, 'a stopped waiting click must never be dispatched later');
      assert.equal(buttonClicks, 0, 'save-link must not submit an ordinary button');
      if (kind === 'stopping-click' || kind === 'stopping-download') {
        authority = new AbortController(); model.ordinaryNext = true;
        page.edit('/browser-use Use the link again'); await page.wait(() => !page.button('send').disabled, 'next send ready'); page.button('send').click();
        await page.wait(async () => {
          if (!page.button('stop').hidden) return false;
          const material = await host.sessionQuery.readSession(page.sessionId as Parameters<typeof host.sessionQuery.readSession>[0]);
          return material.events.filter(event => event.type === 'turn/end').length === 2;
        }, 'next ordinary click final');
        assert.equal(downloads, kind === 'stopping-download' ? 2 : 1, 'cleanup must not capture or cancel a later ordinary click download');
        const next = await host.sessionQuery.readSession(page.sessionId as Parameters<typeof host.sessionQuery.readSession>[0]);
        const result = next.events.findLast(event => event.type === 'tool/result');
        assert.equal(result?.type === 'tool/result' && (result.data.message.isError ?? false), false);
      }
      return;
    }
    assert.equal(downloads, 1); const card = cards[0]; assert.ok(card);
    const downloadButton = card.querySelector('button'); assert.ok(downloadButton);
    const started = uiText('download.started', {}, normalizeUiLocale(card.ownerDocument.documentElement.lang));
    downloadButton.click();
    await page.wait(() => card.querySelector('.file-download-status')?.textContent === started, 'actual file bytes ready');
    assert.equal(saved.length, 1); assert.equal(saved[0]!.name, 'original.pdf'); assert.equal(hash(new Uint8Array(await saved[0]!.blob.arrayBuffer())), expected);
    assert.equal(files[0]!.attachmentId, 'sha256:' + expected);
    const denied = await fetch(app.origin + '/bridge/session/file', { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: app.origin, 'content-type': 'application/json', 'x-aegis-view': foreignView.viewId },
      body: JSON.stringify({ sessionId: page.sessionId, attachmentId: files[0]!.attachmentId, name: files[0]!.name }) });
    assert.equal(denied.status, 400); assert.ok(view);
    const known = await fetch(app.origin + '/bridge/view/open', { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: app.origin, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(known.status, 200);
    const knownView = await known.json() as { viewId: string };
    const allowed = await fetch(app.origin + '/bridge/session/file', { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: app.origin, 'content-type': 'application/json', 'x-aegis-view': knownView.viewId },
      body: JSON.stringify({ sessionId: page.sessionId, attachmentId: files[0]!.attachmentId, name: files[0]!.name }) });
    assert.equal(allowed.status, 200, 'a new owner View discovers the Session of the already delivered file');
  });
