import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const [html, bundle] = await Promise.all([
  readFile(new URL('../browser/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../browser/app.js', import.meta.url), 'utf8'),
]);

function open(fragment: string) {
  return new JSDOM(html, { url: `http://127.0.0.1:12345/${fragment}`, runScripts: 'outside-only' });
}

test('the initial HTML conceals default conversation content before JavaScript starts', t => {
  const dom = open(`#${'a'.repeat(64)}`); t.after(() => dom.window.close());
  assert.equal(dom.window.document.body.classList.contains('starting'), true);
  assert.equal(dom.window.document.getElementById('conversation-title')!.textContent, '');
  assert.equal(dom.window.document.getElementById('loading-state')!.hidden, false);
  assert.equal(dom.window.document.querySelector('.loading-brand'), null, 'native header already owns branding');
});

test('the standalone page preserves early input and visibly rejects a failed bootstrap', async t => {
  const dom = open(`#${'a'.repeat(64)}`);
  t.after(() => dom.window.close());
  const response = Promise.withResolvers<{ ok: false; status: number }>();
  Object.assign(dom.window, { fetch: () => response.promise });
  dom.window.eval(bundle);
  const input = dom.window.document.getElementById('input') as HTMLTextAreaElement;
  input.value = '连接过程中输入的问题';
  input.dispatchEvent(new dom.window.Event('input'));
  assert.equal((dom.window.document.getElementById('send') as HTMLButtonElement).disabled, true);
  assert.equal(dom.window.location.hash, '', 'the native bootstrap capability must leave the address immediately');
  response.resolve({ ok: false, status: 403 });
  for (let i = 0; i < 30; i++) await Promise.resolve();
  assert.ok(dom.window.document.getElementById('loading-state')!.classList.contains('failed'));
  assert.match(dom.window.document.getElementById('loading-label')!.textContent!, /连接已失效/);
  assert.match(dom.window.document.getElementById('loading-label')!.textContent!, /STARTUP_CONNECTION_EXPIRED/);
  assert.match(dom.window.document.getElementById('loading-label')!.textContent!, /HTTP 403/);
  assert.match(dom.window.document.getElementById('loading-hint')!.textContent!, /关闭并重新打开/);
  assert.equal(dom.window.document.getElementById('loading-hint')!.hidden, true, 'do not repeat recovery instructions already present in the main error');
  assert.equal((dom.window.document.getElementById('loading-retry') as HTMLButtonElement).hidden, true, 'reloading a scrubbed capability is not a valid retry');
  assert.equal(input.value, '连接过程中输入的问题');
  assert.equal(dom.window.document.getElementById('jump-latest')!.hidden, true);
  assert.equal((dom.window.document.getElementById('new') as HTMLButtonElement).disabled, true);
});

test('a public app URL without the native capability cannot start a Client or send requests', async t => {
  const dom = open('');
  t.after(() => dom.window.close());
  let requests = 0;
  Object.assign(dom.window, { fetch: async () => { requests++; return { ok: true }; } });
  dom.window.eval(bundle);
  for (let i = 0; i < 30; i++) await Promise.resolve();
  assert.equal(requests, 0);
  assert.ok(dom.window.document.getElementById('loading-state')!.classList.contains('failed'));
  assert.match(dom.window.document.getElementById('loading-label')!.textContent!, /从浏览器的助手侧栏打开/);
  assert.equal((dom.window.document.getElementById('send') as HTMLButtonElement).disabled, true);
});

for (const phase of ['request', 'response'] as const) test(`startup ${phase} diagnostics cannot expose private content in the built page`, async t => {
  const dom = open(`#${'a'.repeat(64)}`); t.after(() => dom.window.close());
  const privateText = 'SYNTHETIC_PRIVATE_CANARY https://company.invalid/private Bearer synthetic-only';
  let requests = 0;
  Object.assign(dom.window, { fetch: async () => {
    requests++;
    if (phase === 'request') throw new dom.window.TypeError(privateText);
    return { ok: true, status: 200, async json() { return dom.window.JSON.parse(privateText); } };
  } });
  dom.window.eval(bundle);
  for (let i = 0; i < 30; i++) await Promise.resolve();
  assert.equal(requests, 1);
  const label = dom.window.document.getElementById('loading-label')!.textContent!;
  assert.doesNotMatch(label, /SYNTHETIC_|company\.invalid|Bearer/); assert.match(label, /连接|读取|重新打开/);
  assert.match(label, phase === 'request' ? /STARTUP_BOOT_REQUEST_FAILED/ : /STARTUP_BOOT_RESPONSE_INVALID/);
  assert.ok(dom.window.document.getElementById('loading-state')!.classList.contains('failed'));
  assert.equal((dom.window.document.getElementById('send') as HTMLButtonElement).disabled, true);
  assert.equal(dom.window.location.hash, '');
});
