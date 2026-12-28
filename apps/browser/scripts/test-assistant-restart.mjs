// Two real browser processes, one fresh private Profile. No desktop/CDP,
// production accounts, copied page storage, replay queue or real model.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { finished } from 'node:stream/promises';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
// Use the explicitly selected test runtime, or the Node running this controller.
const hostNode = resolve(process.env.AEGIS_TEST_NODE ?? process.execPath);
assert.ok(process.argv[2], 'Pass a built assistant-dev receipt');
const receiptPath = resolve(process.argv[2]);
const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
assert.equal(receipt.status, 'built');
const output = receipt.outputDirectory, exe = join(output, 'assistant_action_browsertests.exe');
async function sha(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
const binaries = ['chrome.exe', 'chrome.dll'].map(path => ({ path: join(output, path),
  sha256: receipt.artifacts.find(row => row.path === path)?.sha256.toLowerCase() }));
binaries.push({ path: exe, sha256: receipt.verificationArtifacts.find(row => row.target === 'assistant_action_browsertests')?.sha256.toLowerCase() });
async function verify() { for (const row of binaries) assert.equal(await sha(row.path), row.sha256, 'Native artifact identity'); }
async function runtimeIdentity() {
  const app = join(root, 'apps/assistant'), entries = [];
  for (const path of ['dist/src', 'dist/browser', 'dist/vendor', 'dist/skills', 'skills'])
    for (const entry of await readdir(join(app, path), { recursive: true, withFileTypes: true }))
      if (entry.isFile()) entries.push({ path: relative(app, join(entry.parentPath, entry.name)).replaceAll('\\', '/'),
        sha256: await sha(join(entry.parentPath, entry.name)) });
  for (const path of ['dist/client.js', 'package.json', 'pnpm-lock.yaml', 'runtime-version.json']) entries.push({ path, sha256: await sha(join(app, path)) });
  const manifest = JSON.parse(await readFile(join(app, 'package.json'), 'utf8'));
  for (const name of Object.keys(manifest.dependencies).filter(name => name.startsWith('@deepseek-ai/') || name === '@earendil-works/pi-ai')) {
    const pkg = join(app, 'node_modules', name), code = name === '@earendil-works/pi-ai' ? 'dist' : 'lib';
    entries.push({ path: `SDK/${name}/package.json`, sha256: await sha(join(pkg, 'package.json')) });
    for (const entry of await readdir(join(pkg, code), { recursive: true, withFileTypes: true }))
      if (entry.isFile()) entries.push({ path: `SDK/${name}/${code}/` + relative(join(pkg, code), join(entry.parentPath, entry.name)).replaceAll('\\', '/'),
        sha256: await sha(join(entry.parentPath, entry.name)) });
  }
  entries.push({ path: 'host-node.exe', sha256: await sha(hostNode) });
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}
await verify();
const identity = await runtimeIdentity();
const evidence = join(root, '.artifacts/restart-recovery-20261115', `native-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`);
await mkdir(evidence, { recursive: true });
await writeFile(join(evidence, 'host-node.json'), JSON.stringify({ path: hostNode, sha256: await sha(hostNode) }, null, 2));
await writeFile(join(evidence, 'runtime-before.json'), JSON.stringify(identity, null, 2));
const profile = join(evidence, 'profile'), calls = [], protocolErrors = [], runs = [];
let phase = 'setup';
const server = createServer(async (request, response) => {
  try {
    let bytes = '';
    for await (const block of request) { bytes += block; assert.ok(bytes.length < 2_000_000); }
    if (request.url === '/tokenize') { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ count: 1000, max_model_len: 65536 })); return; }
    assert.equal(request.url, '/v1/chat/completions');
    const body = JSON.parse(bytes); assert.equal(body.model, 'AEGIS-RESTART-FIXTURE');
    // Agent requests carry the available tool definitions; title requests do
    // not. Verify original user text separately from the official journal;
    // the last wire user message can be turn context rather than the question.
    const main = Array.isArray(body.tools) && body.tools.length > 0;
    calls.push({ phase, main, stream: body.stream === true });
    if (!body.stream) {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ id: 'fixture', object: 'chat.completion', model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'restart fixture answer' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1000, completion_tokens: 4, total_tokens: 1004 } })); return;
    }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    if (main && phase === 'seed' && calls.filter(row => row.phase === 'seed' && row.main).length === 2) {
      response.write('data: ' + JSON.stringify({ id: 'fixture-pending', object: 'chat.completion.chunk', model: body.model,
        choices: [{ index: 0, delta: { role: 'assistant', content: 'controlled pending text' }, finish_reason: null }] }) + '\n\n');
      return; // The actual browser/Host lifecycle must close this request.
    }
    for (const [delta, finish_reason] of [[{ role: 'assistant', content: 'restart fixture answer' }, null], [{}, 'stop']])
      response.write('data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
    response.end('data: [DONE]\n\n');
  } catch { protocolErrors.push({ phase, code: 'FIXTURE_PROTOCOL' }); if (!response.headersSent) response.writeHead(500); response.end(); }
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
try {
  const config = join(evidence, 'fixture.json');
  await writeFile(config, JSON.stringify({ baseURL: `http://127.0.0.1:${server.address().port}/v1`,
    model: 'AEGIS-RESTART-FIXTURE', contextWindow: 65536, authentication: 'none', inputModalities: ['text'] }));
  for (phase of ['seed', 'recover']) {
    const stdout = createWriteStream(join(evidence, `${phase}-stdout.log`)), stderr = createWriteStream(join(evidence, `${phase}-stderr.log`));
    const args = ['--gtest_filter=AssistantColdRestartBrowserTest.MANUAL_RestartHistoryAndDraft', '--run-manual', '--single-process-tests',
      '--headless', '--aegis-test-isolate-uia', '--no-first-run', '--disable-background-networking', `--user-data-dir=${profile}`,
      `--gtest_output=xml:${join(evidence, `${phase}.xml`)}`, `--aegis-restart-test-phase=${phase}`,
      '--aegis-assistant-native-channel=stdio-v2', `--aegis-assistant-runtime=${join(root, 'apps/assistant')}`,
      `--aegis-assistant-node=${hostNode}`, `--aegis-assistant-model-config=${config}`];
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_OPTIONS'].includes(key.toUpperCase())) delete env[key];
    const child = spawn(exe, args, { cwd: output, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(stdout); child.stderr.pipe(stderr);
    const result = await new Promise((ok, fail) => { child.once('error', fail); child.once('close', (code, signal) => ok({ code, signal })); });
    await Promise.all([finished(stdout), finished(stderr)]);
    runs.push({ phase, browserPid: child.pid, ...result });
  }
  assert.notEqual(runs[0].browserPid, runs[1].browserPid, 'Distinct browser processes');
  const allFiles = await readdir(profile, { recursive: true, withFileTypes: true });
  const markers = allFiles.filter(entry => entry.isFile() && entry.name === 'assistant-restart-test.json');
  assert.equal(markers.length, 1);
  const state = JSON.parse(await readFile(join(markers[0].parentPath, markers[0].name), 'utf8'));
  const journals = [];
  for (const file of allFiles.filter(entry => entry.isFile() && entry.name === 'session.v4.jsonl')) {
    const rows = (await readFile(join(file.parentPath, file.name), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    if (rows[0].id === state.sessionId) journals.push(rows);
  }
  assert.equal(journals.length, 1, 'The original durable session remains the target');
  const users = journals[0].filter(row => row.type === 'user/message' && row.data.source.kind === 'user');
  const texts = users.map(row => row.data.content.filter(part => part.type === 'text').map(part => part.text).join(''));
  assert.deepEqual(texts, ['RESTART-FIRST', 'RESTART-PENDING', 'RESTART-SECOND']);
  assert.equal(new Set(users.map(row => row.data.source.rpcId)).size, 3);
  assert.equal(calls.filter(row => row.phase === 'seed' && row.main).length, 2, 'Only the completed and explicit pending requests before exit');
  assert.equal(calls.filter(row => row.phase === 'recover' && row.main).length, 1, 'Only the explicit follow-up after browser restart');
  const ends = journals[0].filter(row => row.type === 'turn/end').map(row => row.data.reason);
  assert.equal(ends.length, 3); assert.equal(ends[0].kind, 'completed'); assert.equal(ends[2].kind, 'completed');
  assert.ok(['aborted', 'interrupted'].includes(ends[1].kind), 'An in-flight exit is not a completed task');
  assert.deepEqual(protocolErrors, []);
  await verify(); const after = await runtimeIdentity();
  await writeFile(join(evidence, 'runtime-after.json'), JSON.stringify(after, null, 2));
  assert.deepEqual(after, identity);
  const cases = [];
  for (const run of runs) {
    const xml = await readFile(join(evidence, `${run.phase}.xml`), 'utf8');
    cases.push({ phase: run.phase,
      actuallyRan: xml.includes('name="MANUAL_RestartHistoryAndDraft"') && xml.includes('status="run" result="completed"') && !xml.includes('<skipped'),
      passed: !/<failure|<error/.test(xml) });
  }
  const report = { status: runs.every(run => run.code === 0) && cases.every(row => row.actuallyRan && row.passed) ? 'PASS' : 'FAIL', receiptPath, fakeProvider: true,
    realNative: true, realModel: false, desktopAcceptance: false, runs, cases, calls, originalSessionId: state.sessionId,
    originalUsers: users.length, pendingExitReason: ends[1], replayed: false, runtimeIdentityScope: 'Built app/assets/skills, manifest/lock, direct SDK/Pi units and fixed Node; not transitive supply-chain proof',
    notTested: ['Automatic browser tab SessionRestore', 'Abrupt browser kill during physical CU', 'Unsent attachment drafts'] };
  await writeFile(join(evidence, 'summary.json'), JSON.stringify(report, null, 2));
  assert.equal(report.status, 'PASS');
  console.log(JSON.stringify({ status: 'PASS', evidence }));
} catch {
  await writeFile(join(evidence, 'failure.json'), JSON.stringify({ status: 'FAIL', code: 'RESTART_TEST_FAILED', runs, calls, protocolErrors }, null, 2));
  console.error('Restart test failed; private evidence:', evidence); process.exitCode = 1;
} finally { server.closeAllConnections(); await new Promise(ok => server.close(ok)); }
