import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

test('real Node child boots with framed stdout, acknowledges a native surface and exits on parent EOF', { timeout: 40_000 }, async t => {
  const base = fileURLToPath(new URL('../.artifacts/native-process-tests/', import.meta.url));
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'profile-'));
  const runtime = join(root, 'runtime'); await mkdir(runtime);
  const ready = join(runtime, 'ready.json');
  const configuration = join(root, 'company.json');
  await writeFile(configuration, JSON.stringify({ baseURL: 'http://127.0.0.1:1/v1', model: 'bootstrap-no-model-calls', contextWindow: 65536, maxTokens: 1024, authentication: 'none' }));
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) if (['node_options', 'node_path', 'aegis_assistant_native_channel', 'aegis_assistant_bootstrap_token'].includes(key.toLowerCase())) delete environment[key];
  environment.AEGIS_ASSISTANT_BOOTSTRAP_TOKEN = randomBytes(32).toString('hex');
  environment.AEGIS_ASSISTANT_NATIVE_CHANNEL = 'stdio-v2';
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server/main.js', import.meta.url)),
    '--data-root', root, '--model-config', configuration, '--ready-file', ready, '--parent-pid', String(process.pid)],
  { env: environment, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let exited = false;
  const exit = new Promise<number | null>((accept, reject) => {
    child.once('error', reject); child.once('exit', code => { exited = true; accept(code); });
  });
  // Drain package diagnostics without copying them into test output.
  child.stderr.resume();
  let buffered = Buffer.alloc(0);
  let corrupt = false;
  const acknowledgement = Promise.withResolvers<Record<string, unknown>>();
  child.stdout.on('data', (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk]);
    try {
      while (buffered.length >= 4) {
        const length = buffered.readUInt32LE();
        assert.ok(length > 0 && length <= 1_048_576, 'runtime diagnostics must not corrupt framed stdout');
        if (buffered.length < 4 + length) break;
        const packet = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffered.subarray(4, length + 4))) as Record<string, unknown>;
        buffered = buffered.subarray(4 + length);
        acknowledgement.resolve(packet);
      }
    } catch { corrupt = true; acknowledgement.resolve({ kind: 'corrupt' }); }
  });
  t.after(async () => {
    if (!exited) { child.kill(); await Promise.race([exit, delay(5000, undefined, { ref: false })]); }
    assert.equal(exited, true, 'never remove a Profile still owned by a child');
    assert.equal(dirname(resolve(root)), resolve(base));
    await rm(root, { recursive: true, force: true });
  });
  const deadline = AbortSignal.timeout(25_000);
  let receipt: { pid: number; port: number } | undefined;
  while (!receipt) {
    deadline.throwIfAborted();
    assert.equal(exited, false, 'the native Host must not exit during bootstrap');
    assert.equal(corrupt, false, 'stdout is exclusively the native wire');
    receipt = await readFile(ready, 'utf8').then(value => JSON.parse(value) as { pid: number; port: number }, () => undefined);
    if (!receipt) await delay(20, undefined, { signal: deadline });
  }
  assert.equal(receipt.pid, child.pid);
  assert.ok(receipt.port > 0);
  const request = Buffer.from(JSON.stringify({ version: 2, kind: 'request', id: 'parent-surface-open', method: 'surface/open', payload: {
    surfaceId: 'process-surface', capability: randomBytes(32).toString('hex'), contextId: 'process-context', scope: { profileId: 'process-profile', windowId: 'process-window' },
  } }));
  const frame = Buffer.alloc(request.length + 4); frame.writeUInt32LE(request.length); request.copy(frame, 4);
  child.stdin.write(frame);
  const response = await Promise.race([acknowledgement.promise, delay(5000, undefined, { ref: false }).then(() => { throw new Error('native surface handshake timed out'); })]);
  assert.deepEqual(response, { version: 2, kind: 'response', id: 'parent-surface-open', ok: true, result: { accepted: true } });
  assert.equal(corrupt, false);
  child.stdin.end();
  const exitCode = await Promise.race([exit, delay(8000, undefined, { ref: false }).then(() => { throw new Error('Host did not dispose after parent EOF'); })]);
  assert.equal(exitCode, 1, 'unexpected parent-channel loss is a failed service, not successful chat');
  assert.equal(buffered.length, 0, 'no truncated protocol output on shutdown');
  assert.equal(await readFile(ready).then(() => true, () => false), false, 'shutdown must remove ready identity');
});
