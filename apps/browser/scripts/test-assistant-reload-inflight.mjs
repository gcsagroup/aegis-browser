// Explicit controlled-model test of real Runtime/Renderer input cancellation.
// No CDP, desktop control, real service, existing Profile or model benchmark.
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
assert.ok(process.argv[2], 'Pass an assistant-dev build receipt');
const receiptPath = resolve(process.argv[2]);
const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
assert.equal(receipt.status, 'built');
const output = resolve(receipt.outputDirectory);
const exe = join(output, 'assistant_action_browsertests.exe');
const shaText = text => createHash('sha256').update(text).digest('hex');
async function sha(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
const expected = receipt.verificationArtifacts.find(row => row.target === 'assistant_action_browsertests');
assert.ok(expected?.sha256);
const artifacts = [{ path: exe, sha256: expected.sha256.toLowerCase() }];
for (const name of ['chrome.exe', 'chrome.dll']) {
  const row = receipt.artifacts.find(item => item.path === name);
  assert.ok(row?.sha256);
  artifacts.push({ path: join(output, name), sha256: row.sha256.toLowerCase() });
}
async function verifyArtifacts() {
  for (const artifact of artifacts) assert.equal(await sha(artifact.path), artifact.sha256, 'Native artifact changed');
}
await verifyArtifacts();
// Freeze the actual app/SDK units as well as Native. A matching C++ receipt
// alone does not identify a side-loaded Host/Client being edited concurrently.
async function runtimeIdentity() {
  const app = join(root, 'apps/assistant'), files = new Map();
  const collect = async (path, label) => {
    for (const entry of await readdir(path, { recursive: true, withFileTypes: true }))
      if (entry.isFile()) files.set(join(entry.parentPath, entry.name), label + '/' + relative(path, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  };
  for (const path of ['dist/src', 'dist/browser', 'dist/vendor', 'dist/skills', 'skills']) await collect(join(app, path), path);
  for (const path of ['dist/client.js', 'package.json', 'pnpm-lock.yaml', 'runtime-version.json']) files.set(join(app, path), path);
  const manifest = JSON.parse(await readFile(join(app, 'package.json'), 'utf8'));
  for (const name of Object.keys(manifest.dependencies).filter(name => name.startsWith('@deepseek-ai/') || name === '@earendil-works/pi-ai')) {
    const pkg = join(app, 'node_modules', name);
    files.set(join(pkg, 'package.json'), 'SDK/' + name + '/package.json');
    const codeDirectory = name === '@earendil-works/pi-ai' ? 'dist' : 'lib';
    await collect(join(pkg, codeDirectory), 'SDK/' + name + '/' + codeDirectory);
  }
  files.set(hostNode, 'host-node.exe');
  const rows = [];
  for (const [path, label] of files) rows.push({ path: label, sha256: await sha(path) });
  return rows.sort((a, b) => a.path.localeCompare(b.path));
}
const runtimeBefore = await runtimeIdentity();
const evidenceRoot = join(root, '.artifacts/privacy-recovery-20261115');
await mkdir(evidenceRoot, { recursive: true });
const evidence = join(evidenceRoot, `inflight-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`);
await mkdir(evidence); // No overwrite, Profile reuse or automatic retry.
await writeFile(join(evidence, 'host-node.json'), JSON.stringify({ path: hostNode, sha256: await sha(hostNode) }, null, 2));
await writeFile(join(evidence, 'runtime-before.json'), JSON.stringify(runtimeBefore, null, 2));
const profile = join(evidence, 'profile');
const calls = [], protocolFailures = [], plans = new Map();
let protocolStage = 'idle', runStage = 'setup';
const textOf = value => typeof value === 'string' ? value : Array.isArray(value)
  ? value.filter(part => part?.type === 'text').map(part => part.text).join('\n') : '';

// Decode actual JSON facts embedded in the real model-visible messages. This
// fixture never manufactures source/ref/node identities or repairs arguments.
function jsonRoots(text) {
  const roots = [];
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== '{') continue;
    let depth = 0, quoted = false, escaped = false;
    for (let end = start; end < text.length; end++) {
      const char = text[end];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) {
        try { roots.push(JSON.parse(text.slice(start, end + 1))); } catch { /* not a JSON root */ }
        start = end; break;
      }
    }
  }
  return roots;
}
function walk(value, accept, depth = 0) {
  assert.ok(depth < 64, 'Fixture JSON facts exceed the structural bound');
  if (typeof value === 'string') {
    for (const nested of jsonRoots(value)) walk(nested, accept, depth + 1);
    return;
  }
  if (!value || typeof value !== 'object') return;
  accept(value);
  for (const child of Object.values(value)) walk(child, accept, depth + 1);
}
function modelReply(body) {
  protocolStage = 'classify-request';
  const messages = body.messages;
  assert.ok(Array.isArray(messages));
  const names = (body.tools ?? []).map(tool => tool.function?.name);
  // The product title provider explicitly sends tools:[] and one user JSON;
  // it never contains an actual tool-role message. It is not a main retry.
  const main = names.includes('browser_observe') || messages.some(row => row.role === 'tool');
  if (!main) { calls.push({ kind: 'background', stream: body.stream === true }); return { text: '隔离重载验收' }; }
  protocolStage = 'decode-browser-context';
  const contexts = new Map();
  for (const row of messages) for (const value of jsonRoots(textOf(row.content))) walk(value, candidate => {
    if (candidate.schema === 'aegis.browser-turn-context.v1' && typeof candidate.requestId === 'string'
      && Array.isArray(candidate.sources) && candidate.sources.length > 0) contexts.set(candidate.requestId, candidate);
  });
  const unseen = [...contexts.keys()].filter(id => !plans.has(id));
  assert.ok(unseen.length <= 1, 'Ambiguous real request identity');
  if (unseen.length) {
    const phase = messages.filter(row => row.role === 'user').some(row => textOf(row.content).includes('/browser-use RELOAD-CU-SECOND'))
      ? 'second' : 'first';
    assert.equal(plans.size, phase === 'first' ? 0 : 1);
    plans.set(unseen[0], { phase, step: 0 });
  }
  const requestId = [...plans.keys()].at(-1), plan = plans.get(requestId);
  assert.ok(plan && contexts.has(requestId), 'Current browser request fact is required');
  const context = contexts.get(requestId);
  assert.equal(context.sources.length, 1, 'Only the actual isolated fixture is shared');
  const source = context.sources[0];
  assert.equal(typeof source.id, 'string');
  const sourceURL = new URL(source.url);
  assert.equal(sourceURL.protocol, 'http:'); assert.equal(sourceURL.hostname, '127.0.0.1');
  assert.ok(names.includes('browser_observe'));
  const step = plan.step++;
  if (step === 0) {
    protocolStage = 'emit-observe';
    plan.observeId = `reload-${plan.phase}-observe`;
    calls.push({ kind: 'main', requestId, phase: plan.phase, step, tool: 'browser_observe', callId: plan.observeId });
    return { id: plan.observeId, name: 'browser_observe', args: { source_id: source.id } };
  }
  if (step === 1) {
    protocolStage = 'decode-actual-observation';
    assert.ok(names.includes('browser_action'), 'The fill tool must be available after observing the shared document');
    const tool = messages.findLast(row => row.role === 'tool' && row.tool_call_id === plan.observeId);
    assert.ok(tool, 'The actual observation result is required');
    const observed = jsonRoots(textOf(tool.content)).find(value => value.status === 'observed' && Array.isArray(value.nodes));
    assert.ok(observed && typeof observed.ref === 'string');
    const fields = observed.nodes.filter(node => Number.isSafeInteger(node.node_id) && typeof node.field_value === 'string'
      && node.field_value_incomplete !== true && node.is_sensitive_control !== true);
    assert.equal(fields.length, 1, 'Use the sole actually observed text control');
    const args = { source_id: source.id, operation: 'fill', ref: observed.ref,
      node_id: fields[0].node_id, text: plan.phase === 'first' ? 'a'.repeat(100) : 'fresh-ok' };
    plan.fillId = `reload-${plan.phase}-fill`;
    calls.push({ kind: 'main', requestId, phase: plan.phase, step, tool: 'browser_action', callId: plan.fillId,
      refSha256: shaText(args.ref), nodeId: args.node_id, textLength: args.text.length });
    return { id: plan.fillId, name: 'browser_action', args };
  }
  assert.equal(plan.phase, 'second', 'Reload must retire the old operation before another generation');
  protocolStage = 'verify-new-fill-result';
  assert.equal(step, 2, 'No model or tool retries');
  const result = messages.findLast(row => row.role === 'tool' && row.tool_call_id === plan.fillId);
  assert.ok(result && jsonRoots(textOf(result.content)).some(value => value.status === 'applied' && value.inputStopped === true));
  calls.push({ kind: 'main', requestId, phase: plan.phase, step, final: true });
  return { text: 'fresh fill verified' };
}
const server = createServer(async (request, response) => {
  try {
    protocolStage = 'read-http';
    const chunks = []; let size = 0;
    for await (const bytes of request) { size += bytes.length; assert.ok(size < 2_000_000); chunks.push(bytes); }
    if (request.url === '/tokenize') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ count: 1000, max_model_len: 65536 })); return;
    }
    if (request.url !== '/v1/chat/completions') { response.writeHead(404).end(); return; }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert.equal(body.model, 'AEGIS-RELOAD-CU-FIXTURE');
    const reply = modelReply(body);
    const message = reply.name ? { role: 'assistant', tool_calls: [{ id: reply.id, type: 'function',
      function: { name: reply.name, arguments: JSON.stringify(reply.args) } }] } : { role: 'assistant', content: reply.text };
    const reason = reply.name ? 'tool_calls' : 'stop';
    if (!body.stream) {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ id: 'reload-fixture', object: 'chat.completion', model: body.model,
        choices: [{ index: 0, message, finish_reason: reason }], usage: { prompt_tokens: 1000, completion_tokens: 20, total_tokens: 1020 } })); return;
    }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const chunk = (delta, finish_reason = null) => response.write('data: ' + JSON.stringify({
      id: 'reload-fixture', object: 'chat.completion.chunk', model: body.model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n');
    chunk({ role: 'assistant' });
    chunk(reply.name ? { tool_calls: [{ index: 0, ...message.tool_calls[0] }] } : { content: reply.text });
    chunk({}, reason); response.end('data: [DONE]\n\n');
  } catch {
    protocolFailures.push({ at: Date.now(), code: 'FIXTURE_PROTOCOL_FAILURE', stage: protocolStage });
    if (!response.headersSent) response.writeHead(500);
    response.end('Controlled fixture protocol failure');
  }
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
try {
  const config = join(evidence, 'fake-model.json');
  await writeFile(config, JSON.stringify({ baseURL: `http://127.0.0.1:${server.address().port}/v1`,
    model: 'AEGIS-RELOAD-CU-FIXTURE', contextWindow: 65536, authentication: 'none',
    name: 'CONTROLLED RELOAD CU TEST ONLY', inputModalities: ['text'] }));
  const args = ['--gtest_filter=AssistantRecoveryBrowserTest.MANUAL_ReloadStopsActualInputAndKeepsAuthority',
    '--run-manual', '--single-process-tests', '--headless', '--aegis-test-isolate-uia', '--no-first-run',
    '--disable-background-networking', `--user-data-dir=${profile}`, `--gtest_output=xml:${join(evidence, 'native-result.xml')}`,
    '--aegis-assistant-native-channel=stdio-v2', `--aegis-assistant-runtime=${join(root, 'apps/assistant')}`,
    `--aegis-assistant-node=${hostNode}`, `--aegis-assistant-model-config=${config}`];
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_OPTIONS'].includes(key.toUpperCase())) delete env[key];
  const stdout = createWriteStream(join(evidence, 'stdout.log')), stderr = createWriteStream(join(evidence, 'stderr.log'));
  const child = spawn(exe, args, { cwd: output, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  runStage = 'native-case';
  child.stdout.pipe(stdout); child.stderr.pipe(stderr);
  const result = await new Promise((ok, fail) => { child.once('error', fail); child.once('close', (code, signal) => ok({ code, signal })); });
  await Promise.all([finished(stdout), finished(stderr)]);
  await writeFile(join(evidence, 'model-trace.json'), JSON.stringify({ calls, protocolFailures }, null, 2));
  runStage = 'verify-native-result';
  assert.equal(result.code, 0, 'The actual Native case must pass');
  const xml = await readFile(join(evidence, 'native-result.xml'), 'utf8');
  assert.match(xml, /name="MANUAL_ReloadStopsActualInputAndKeepsAuthority"/);
  assert.doesNotMatch(xml, /<skipped|<failure|<error/);
  assert.deepEqual(protocolFailures, []);
  assert.equal(plans.size, 2);
  assert.deepEqual([...plans.values()].map(plan => [plan.phase, plan.step]), [['first', 2], ['second', 3]]);
  runStage = 'verify-official-journal';
  const files = await readdir(profile, { recursive: true, withFileTypes: true });
  const canonicalProfile = await realpath(profile), journals = [];
  for (const entry of files.filter(row => row.isFile() && row.name === 'session.v4.jsonl')) {
    const path = await realpath(join(entry.parentPath, entry.name));
    const rel = relative(canonicalProfile, path);
    assert.ok(rel && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel));
    journals.push({ path, events: (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line)) });
  }
  assert.equal(journals.length, 1, 'Same actual session, not a replacement conversation');
  const events = journals[0].events;
  assert.equal(events[0].type, 'session'); assert.equal(typeof events[0].id, 'string');
  const users = events.filter(row => row.type === 'user/message' && row.data?.source?.kind === 'user');
  assert.deepEqual(users.map(row => textOf(row.data.content)), ['/browser-use RELOAD-CU-FIRST', '/browser-use RELOAD-CU-SECOND']);
  assert.ok(users.every(row => typeof row.data.id === 'string' && row.data.id.length > 0
    && typeof row.data.source.rpcId === 'string' && row.data.source.rpcId.length > 0));
  assert.equal(new Set(users.map(row => row.data.id)).size, 2);
  assert.deepEqual(users.map(row => row.data.source.rpcId), [...plans.keys()]);
  assert.ok(xml.includes(`name="cancelled_rpc" value="${users[0].data.source.rpcId}"`),
    'The live Native owner must match the original officially admitted RPC');
  const ends = events.filter(row => row.type === 'turn/end');
  assert.deepEqual(ends.map(row => row.data.reason), [
    { kind: 'aborted', reason: { kind: 'hook', reason: 'aegis-browser-executor-retired' } }, { kind: 'completed' },
  ]);
  const browserCalls = events.filter(row => row.type === 'tool/call' && row.data.name.startsWith('browser_'));
  assert.deepEqual(browserCalls.map(row => row.data.callId), [
    'reload-first-observe', 'reload-first-fill', 'reload-second-observe', 'reload-second-fill',
  ]);
  const asks = events.filter(row => row.type === 'approval/asked');
  assert.deepEqual(asks.map(row => [row.data.toolName, row.data.callId]), [
    ['aegis.browser-control', 'reload-first-observe'], ['aegis.browser-control', 'reload-second-observe'],
  ]);
  assert.notEqual(asks[0].data.id, asks[1].data.id);
  const decisions = events.filter(row => row.type === 'approval/decided');
  assert.deepEqual(decisions.map(row => [row.data.id, row.data.outcome]),
    asks.map(row => [row.data.id, 'allowed-once']));
  const argsOf = call => JSON.parse(call.data.arguments);
  const fills = browserCalls.filter(row => row.data.name === 'browser_action').map(argsOf);
  assert.deepEqual(fills.map(args => [args.operation, args.text]), [['fill', 'a'.repeat(100)], ['fill', 'fresh-ok']]);
  assert.notEqual(fills[0].ref, fills[1].ref, 'Fresh question must observe a new actual reference');
  for (const [index, phase] of ['first', 'second'].entries()) {
    const observed = events.find(row => row.type === 'tool/result'
      && row.data.message?.toolCallId === `reload-${phase}-observe`);
    assert.ok(observed);
    const fact = jsonRoots(textOf(observed.data.message.content)).find(value => value.status === 'observed');
    assert.ok(fact && fills[index].ref === fact.ref && fact.nodes.some(node => node.node_id === fills[index].node_id));
  }
  const oldResult = events.find(row => row.type === 'tool/result' && row.data.message?.toolCallId === 'reload-first-fill');
  assert.ok(oldResult && (oldResult.data.message.isError === true
    || jsonRoots(textOf(oldResult.data.message.content)).some(value => value.status === 'unknown')));
  assert.ok(!jsonRoots(textOf(oldResult.data.message.content)).some(value => value.status === 'applied'));
  assert.ok(oldResult.seq < ends[0].seq && ends[0].seq < users[1].seq);
  const newResult = events.find(row => row.type === 'tool/result' && row.data.message?.toolCallId === 'reload-second-fill');
  assert.ok(newResult && !newResult.data.message.isError && jsonRoots(textOf(newResult.data.message.content))
    .some(value => value.status === 'applied' && value.inputStopped === true));
  assert.ok(events.some(row => row.type === 'assistant/message'
    && textOf(row.data.message.content) === 'fresh fill verified'));
  runStage = 'verify-final-artifacts';
  await verifyArtifacts();
  const runtimeAfter = await runtimeIdentity();
  await writeFile(join(evidence, 'runtime-after.json'), JSON.stringify(runtimeAfter, null, 2));
  assert.deepEqual(runtimeAfter, runtimeBefore, 'Host/Client, skills, direct official SDK units and lock must remain frozen');
  await writeFile(join(evidence, 'summary.json'), JSON.stringify({ status: 'PASS', fakeProvider: true, realModel: false,
    realNativeRendererInput: true, desktopAcceptance: false, receiptPath, artifactsVerifiedBeforeAndAfter: artifacts,
    runtimeFilesVerifiedBeforeAndAfter: runtimeBefore.length, runtimeIdentitySha256: shaText(JSON.stringify(runtimeBefore)),
    runtimeIdentityScope: 'Built app/browser/assets/skills, lock, direct official SDK and Pi code units, fixed Host Node; not a transitive supply-chain attestation',
    result, sessionId: events[0].id, officialUserMessages: users.length,
    originalRequest: { id: users[0].data.source.rpcId, reason: ends[0].data.reason, browserTools: 2, replayed: false },
    newRequest: { id: users[1].data.source.rpcId, reason: ends[1].data.reason, browserTools: 2 },
    notTested: ['Physical desktop Escape', 'Host/browser restart persistence', 'Disconnected-live-Renderer ACK failure'],
    rawLogsPrivate: true }, null, 2));
  console.log(JSON.stringify({ status: 'PASS', evidence }));
} catch {
  await writeFile(join(evidence, 'failure.json'), JSON.stringify({ status: 'FAIL', code: 'RELOAD_INFLIGHT_TEST_FAILED',
    stage: runStage, calls, protocolFailures }, null, 2));
  console.error('Reload in-flight test failed. Private evidence:', evidence); process.exitCode = 1;
} finally {
  server.closeAllConnections(); await new Promise(ok => server.close(ok));
}
