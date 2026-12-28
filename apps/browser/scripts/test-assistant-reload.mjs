// Explicit fake-provider integration for the real Native sidebar. No CDP,
// production service, existing Profile, desktop control or model benchmarks.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, writeFile, mkdir, readdir, realpath } from 'node:fs/promises';
import { finished } from 'node:stream/promises';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
// Use the explicitly selected test runtime, or the Node running this controller.
const hostNode = resolve(process.env.AEGIS_TEST_NODE ?? process.execPath);
const scenario = process.argv[3] ?? 'reload';
assert.ok(['reload', 'startup'].includes(scenario), 'Scenario must be reload or startup');
const testName = scenario === 'startup' ? 'MANUAL_LoadingStaysVisibleUntilDocumentReady' : 'MANUAL_ReloadKeepsHostChatAndDraft';
const receiptPath = resolve(process.argv[2] ?? '');
assert.ok(process.argv[2], 'Pass an assistant-dev build receipt');
const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
assert.equal(receipt.status, 'built');
const output = resolve(receipt.outputDirectory);
const exe = join(output, 'assistant_action_browsertests.exe');
async function sha(path) {
  const hash = createHash('sha256');
  for await (const block of createReadStream(path)) hash.update(block);
  return hash.digest('hex');
}
const expected = receipt.verificationArtifacts.find(row => row.target === 'assistant_action_browsertests');
const identities = [{ path: exe, sha256: expected?.sha256.toLowerCase() }];
for (const name of ['chrome.exe', 'chrome.dll']) {
  const row = receipt.artifacts.find(value => value.path === name);
  assert.ok(row, 'Browser artifact is required in the receipt');
  identities.push({ path: join(output, name), sha256: row.sha256.toLowerCase() });
}
async function verifyArtifacts() {
  for (const row of identities)
    assert.equal(await sha(row.path), row.sha256, 'Loaded Native artifacts must match the same build receipt');
}
await verifyArtifacts();
const evidence = join(root, '.artifacts', `${scenario}-regression-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`);
await mkdir(evidence); // No reuse of a previous Profile or evidence directory.
await writeFile(join(evidence, 'host-node.json'), JSON.stringify({ path: hostNode, sha256: await sha(hostNode) }, null, 2));
const profile = join(evidence, 'profile'), calls = [];
const server = createServer(async (request, response) => {
  try {
    let bytes = '';
    for await (const block of request) {
      bytes += block;
      assert.ok(bytes.length < 2_000_000, 'Fixture request bound');
    }
    if (request.url === '/tokenize') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ count: 1000, max_model_len: 65536 })); return;
    }
    if (request.url !== '/v1/chat/completions') { response.writeHead(404).end(); return; }
    const body = JSON.parse(bytes);
    assert.equal(body.model, 'AEGIS-RECOVERY-FIXTURE');
    const userText = (body.messages ?? []).filter(row => row.role === 'user').map(row =>
      typeof row.content === 'string' ? row.content : row.content.filter(part => part.type === 'text').map(part => part.text).join('')).at(-1) ?? '';
    // Record only fixed fixture markers and protocol facts, never request bodies.
    calls.push({ at: Date.now(), marker: /^RECOVERY-(FIRST|SECOND)$/.test(userText) ? userText : 'background', stream: body.stream === true });
    const content = 'fixture recovery answer';
    if (!body.stream) {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ id: 'fixture', object: 'chat.completion', model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1000, completion_tokens: 5, total_tokens: 1005 } })); return;
    }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const chunk = (delta, finish_reason = null) => response.write('data: ' + JSON.stringify({
      id: 'fixture', object: 'chat.completion.chunk', model: body.model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n');
    chunk({ role: 'assistant', content }); chunk({}, 'stop'); response.end('data: [DONE]\n\n');
  } catch {
    if (!response.headersSent) response.writeHead(500);
    response.end('Fake provider protocol failure');
  }
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
let child;
try {
  const config = join(evidence, 'fake-model.json');
  await writeFile(config, JSON.stringify({ baseURL: `http://127.0.0.1:${server.address().port}/v1`,
    model: 'AEGIS-RECOVERY-FIXTURE', contextWindow: 65536, authentication: 'none',
    name: 'ISOLATED RECOVERY TEST ONLY', inputModalities: ['text'] }));
  const args = [`--gtest_filter=AssistantRecoveryBrowserTest.${testName}`,
    '--run-manual', '--single-process-tests', '--headless', '--aegis-test-isolate-uia',
    '--no-first-run', '--disable-background-networking', `--user-data-dir=${profile}`,
    `--gtest_output=xml:${join(evidence, 'native-result.xml')}`,
    '--aegis-assistant-native-channel=stdio-v2', `--aegis-assistant-runtime=${join(root, 'apps/assistant')}`,
    `--aegis-assistant-node=${hostNode}`,
    `--aegis-assistant-model-config=${config}`];
  const stdout = createWriteStream(join(evidence, 'stdout.log')), stderr = createWriteStream(join(evidence, 'stderr.log'));
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_OPTIONS'].includes(key.toUpperCase())) delete env[key];
  child = spawn(exe, args, { cwd: output, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(stdout); child.stderr.pipe(stderr);
  const result = await new Promise((ok, fail) => { child.once('error', fail); child.once('close', (code, signal) => ok({ code, signal })); });
  await Promise.all([finished(stdout), finished(stderr)]);
  await writeFile(join(evidence, 'fake-http.json'), JSON.stringify(calls, null, 2));
  assert.equal(result.code, 0, 'Native reload test must execute and pass');
  const xml = await readFile(join(evidence, 'native-result.xml'), 'utf8');
  assert.ok(xml.includes(`name="${testName}"`));
  assert.doesNotMatch(xml, /<skipped|<failure|<error/);
  // Examine only this run's official Host journals; not a second chat store.
  const files = await readdir(profile, { recursive: true, withFileTypes: true });
  const users = [];
  const canonicalProfile = await realpath(profile);
  for (const entry of files.filter(row => row.isFile() && row.name === 'session.v4.jsonl')) {
    const path = await realpath(join(entry.parentPath, entry.name));
    const rel = relative(canonicalProfile, path);
    assert.ok(rel && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel));
    const events = (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    for (const event of events.filter(e => e.type === 'user/message' && e.data?.source?.kind === 'user'))
      users.push({ session: events[0].id, id: event.data.id, rpcId: event.data.source.rpcId,
        text: event.data.content.filter(part => part.type === 'text').map(part => part.text).join('') });
  }
  if (scenario === 'reload') {
    assert.equal(users.length, 2, 'Reload must not replay either official user message');
    assert.deepEqual(users.map(row => row.text), ['RECOVERY-FIRST', 'RECOVERY-SECOND']);
    assert.equal(new Set(users.map(row => row.session)).size, 1, 'Continue the same actual journal');
    assert.equal(new Set(users.map(row => row.id)).size, 2, 'Each intentional send has one formal identity');
    assert.ok(users.every(row => typeof row.rpcId === 'string'));
    assert.equal(new Set(users.map(row => row.rpcId)).size, 2, 'Exactly two intentional requests, without replay');
  } else {
    assert.equal(users.length, 0, 'Startup must not submit a question');
    assert.equal(calls.length, 0, 'Startup must not request model generation');
  }
  await verifyArtifacts();
  const report = { status: 'PASS', fakeProvider: true, realModel: false, realNativeSidebar: true, interactiveAcceptance: false,
    receiptPath, artifactsVerifiedBeforeAndAfter: identities, profile, scenario, reloads: scenario === 'reload' ? 2 : 0, officialUserMessages: users.length,
    singleJournal: scenario === 'reload', result, notTested: ['Reload during in-flight CU', 'Host/browser restart draft persistence'] };
  await writeFile(join(evidence, 'summary.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: 'PASS', evidence }));
} catch (error) {
  await writeFile(join(evidence, 'failure.json'), JSON.stringify({ status: 'FAIL', message: error.message, calls }, null, 2));
  console.error('Reload regression failed. Private evidence:', evidence); process.exitCode = 1;
} finally {
  server.closeAllConnections(); await new Promise(ok => server.close(ok));
}
