import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { SessionBinding, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { createAssistantHttpTransport, type AssistantHttpTransport } from '../src/client/http-transport.ts';
import { createTestClient, type TestAssistantClient } from './support/client.ts';
import { publishedClientModules, waitFor } from './support/runtime.ts';

type Notice = { type: string; origin?: string; token?: string; pid?: number; request?: string };
const textOf = (blocks: readonly { type: string; text?: string }[]) => blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('');
async function startChild(root: string) {
  const worker = fileURLToPath(new URL('./support/restart-host-child.js', import.meta.url));
  const child = spawn(process.execPath, [worker, root], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const notices: Notice[] = [], listeners = new Set<() => void>();
  let diagnostics = ''; child.stdout!.on('data', () => {}); child.stderr!.on('data', chunk => { diagnostics += String(chunk); });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  child.on('message', message => { notices.push(message as Notice); for (const listener of [...listeners]) listener(); });
  const notice = (type: string, request?: string) => new Promise<Notice>((resolve, reject) => {
    const timeout = setTimeout(() => { listeners.delete(check); reject(new Error(`Isolated fixture did not reach ${type}`)); }, 15000);
    const matches = (row: Notice) => row.type === type && (request === undefined || row.request === request);
    const check = () => { const found = notices.find(matches); if (found) { clearTimeout(timeout); listeners.delete(check); resolve(found); } };
    listeners.add(check); check();
    void exited.then(() => { if (!notices.some(matches)) { clearTimeout(timeout); listeners.delete(check); reject(new Error('Isolated fixture exited before ready')); } },
      error => { clearTimeout(timeout); listeners.delete(check); reject(error); });
  });
  let reference: SessionReference | undefined;
  let transport!: AssistantHttpTransport, client!: TestAssistantClient;
  try {
    const ready = await notice('ready'); assert.equal(ready.pid, child.pid); assert.ok(ready.origin && ready.token);
    transport = await createAssistantHttpTransport({ token: ready.token, baseURL: ready.origin,
      // Node fetch does not supply Chromium's Origin metadata. This controlled
      // carrier adds exactly that fact without changing the server's policy.
      fetch: async (input, init) => {
        const incoming = new Request(input, init), headers = new Headers(incoming.headers);
        assert.equal(new URL(incoming.url).origin, ready.origin);
        headers.set('origin', ready.origin!); return fetch(incoming, { headers });
      } });
    client = await createTestClient(transport.transport, publishedClientModules());
    await waitFor(client.connection.generation, value => value !== undefined);
  } catch (error) {
    await client?.dispose(); await transport?.dispose();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited; throw error;
  }
  let disconnected: Promise<void> | undefined;
  const disconnect = () => disconnected ??= (async () => { reference?.release(); await client.dispose(); await transport.dispose(); })();
  let checkpoints = 0;
  return { child, exited, notice, client, transport, async bind(id: SessionId) {
    reference?.release(); reference = client.sessions.retain(id, { source: 'assistantView' }); return reference.ready;
  }, async checkpoint(id: SessionId) {
    const request = `controlled-cut-${++checkpoints}`;
    child.send({ type: 'checkpoint', sessionId: id, request }); await notice('checkpointed', request);
  }, async crash() { assert.equal(child.exitCode, null); assert.equal(child.kill('SIGKILL'), true); await exited; },
  disconnect,
  async close() {
    if (child.exitCode === null && child.signalCode === null) child.send({ type: 'shutdown' });
    const outcome = await exited; await disconnect();
    return { ...outcome, diagnostics };
  } };
}
async function journal(root: string) {
  const files = await readdir(join(root, 'sessions'), { recursive: true, withFileTypes: true });
  const rows = files.filter(row => row.isFile() && row.name === 'session.v4.jsonl');
  assert.equal(rows.length, 1, 'Only the original isolated session may exist');
  return (await readFile(join(rows[0]!.parentPath, rows[0]!.name), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
}
async function send(binding: SessionBinding, question: string) {
  const submission = binding.session.beginSubmission({ mode: 'queue', text: question, attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text: question }], 'queue', undefined, submission.requestId)).ok, true);
  return submission.requestId;
}
const eventsOf = (binding: SessionBinding) => binding.eventSource.getSnapshot().entries.map(row => row.event);
const usersOf = (events: any[]) => events.filter(row => row.type === 'user/message' && row.data.source.kind === 'user');
const traces = async (root: string) => (await readFile(join(root, 'fixture-generations.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));

test('an acknowledged text draft survives abrupt Host process exit without generating or submitting a request', { timeout: 30000 }, async t => {
  const base = fileURLToPath(new URL('../../.artifacts/restart-recovery-20261115/host-process-tests/',
    import.meta.resolve('@gcsa-aegis/assistant/package.json')));
  await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, 'draft-ack-crash-'));
  const hosts: Awaited<ReturnType<typeof startChild>>[] = [];
  t.after(async () => { for (const host of hosts) await host.close(); });
  const first = await startChild(root); hosts.push(first);
  const id = await first.client.sessions.create(); await first.bind(id);
  const initial = await first.transport.readEditorDraft(id), text = 'UNSENT-DRAFT-AFTER-ACK';
  const imageIds = [randomUUID(), randomUUID()], documentIds = [randomUUID()], revision = randomUUID();
  const saved = await first.transport.writeEditorDraft({ sessionId: id, version: initial.version, revision, text,
    imageIds, documentIds, hasSelections: true });
  assert.equal(saved.text, text); assert.equal(saved.revision, revision); assert.notEqual(saved.version, initial.version);
  assert.deepEqual(saved.imageIds, imageIds); assert.deepEqual(saved.documentIds, documentIds);
  // The real HTTP save ACK is the only storage barrier. No forced draft or
  // Session checkpoint, graceful Host teardown, copied state or fake journal.
  await first.crash(); await first.disconnect();
  const second = await startChild(root); hosts.push(second); assert.notEqual(second.child.pid, first.child.pid);
  await second.client.sessions.refresh(); const binding = await second.bind(id);
  const restored = await second.transport.readEditorDraft(id);
  assert.equal(binding.sessionId, id); assert.deepEqual(restored, saved);
  assert.equal(restored.hasSelections, true, 'a marker cannot restore selection authority');
  assert.deepEqual(usersOf(await journal(root)), [], 'restoring editor state cannot submit its text');
  await assert.rejects(readFile(join(root, 'fixture-generations.jsonl')), { code: 'ENOENT' });
  await assert.rejects(readFile(join(root, 'fixture-effects.json')), { code: 'ENOENT' });
  await writeFile(join(root, 'draft-evidence.json'), JSON.stringify({ kind: 'text-draft-ack-abrupt-host-exit', sessionId: id,
    originalPid: first.child.pid, resumedPid: second.child.pid, restoredSameVersion: restored.version === saved.version,
    restoredSameRevision: restored.revision === revision, restoredTextCharacters: restored.text.length,
    imageMarkers: restored.imageIds, documentMarkers: restored.documentIds, hasSelections: restored.hasSelections,
    officialUserMessages: 0, modelGenerations: 0, toolEffects: 0, realHostProcesses: true, realDraftHttp: true,
    nativeBrowser: false, attachmentBytesRestored: false, powerLossTest: false, rawArtifactsPrivate: true }, null, 2));
});

for (const mode of ['model-default', 'tool-default', 'tool-checkpoint'] as const) {
  test(`real Host subprocess crash and cold resume: ${mode}`, { timeout: 45000 }, async t => {
    const base = fileURLToPath(new URL('../../.artifacts/restart-recovery-20261115/host-process-tests/',
      import.meta.resolve('@gcsa-aegis/assistant/package.json')));
    await mkdir(base, { recursive: true }); const root = await mkdtemp(join(base, `${mode}-`));
    const hosts: Awaited<ReturnType<typeof startChild>>[] = [];
    t.after(async () => { for (const host of hosts) await host.close(); });
    const first = await startChild(root); hosts.push(first);
    const id = await first.client.sessions.create(); let binding = await first.bind(id);
    const settledRpc = await send(binding, 'BEFORE-CRASH');
    await waitFor(binding.eventSource, () => eventsOf(binding).some(row => row.type === 'turn/end' && row.data.turn === 1));
    // Establish a named completed-history baseline using the same official
    // barrier as exports. The open-turn default cut below never calls it.
    await first.checkpoint(id);
    const question = mode === 'model-default' ? 'CRASH-MODEL' : 'CRASH-TOOL';
    const interruptedRpc = await send(binding, question);
    await first.notice(mode === 'model-default' ? 'model-waiting' : 'effect-waiting');
    if (mode === 'tool-checkpoint') await first.checkpoint(id);
    // No fake journal, forced default flush or wait for the model to end.
    const before = await journal(root);
    const durableOpenUser = usersOf(before).some(row => row.data.source.rpcId === interruptedRpc);
    const durableOpenCall = before.some(row => row.type === 'tool/call' && row.data.callId === 'crash-effect-1');
    await first.crash(); await first.disconnect();
    const second = await startChild(root); hosts.push(second); assert.notEqual(first.child.pid, second.child.pid);
    const beforeReadGenerations = (await traces(root)).length;
    await second.client.sessions.refresh(); binding = await second.bind(id);
    await waitFor(binding.session, state => !state.running);
    const recovered = eventsOf(binding), recoveredBeforeExplicitSend = (await traces(root)).length;
    const recoveredUsers = usersOf(recovered);
    const interrupted = recovered.filter(row => row.type === 'turn/end').find(row => row.data.turn === 2);
    const unknown = recovered.filter(row => row.type === 'tool/result').find(row => row.data.message.toolCallId === 'crash-effect-1');
    const countBeforeFollowup = mode === 'model-default' ? 0 : JSON.parse(await readFile(join(root, 'fixture-effects.json'), 'utf8')).count;
    const nextRpc = await send(binding, 'AFTER-RESTART');
    await waitFor(binding.eventSource, () => eventsOf(binding).some(row => row.type === 'assistant/message'
      && textOf(row.data.message.content) === 'restart answer: AFTER-RESTART'));
    await waitFor(binding.session, state => !state.running); await second.checkpoint(id);
    const final = await journal(root), generated = await traces(root);
    const evidence = { mode, sessionId: id, originalPid: first.child.pid, resumedPid: second.child.pid,
      settledRpc, interruptedRpc, nextRpc, checkpointedOpenTurn: mode === 'tool-checkpoint', durableOpenUser, durableOpenCall,
      generationsBeforeRead: beforeReadGenerations, generationsAfterRead: recoveredBeforeExplicitSend, generationsFinal: generated.length,
      countBeforeFollowup, countFinal: mode === 'model-default' ? 0 : JSON.parse(await readFile(join(root, 'fixture-effects.json'), 'utf8')).count,
      recoveredUserRpcs: recoveredUsers.map(row => row.data.source.rpcId), recoveredTurn2: interrupted?.data.reason,
      recoveredToolError: unknown?.data.error?.code, finalUserRpcs: usersOf(final).map(row => row.data.source.rpcId),
      fixtureOnly: true, realProcesses: true, nativeBrowser: false, rawArtifactsPrivate: true };
    await writeFile(join(root, 'evidence.json'), JSON.stringify(evidence, null, 2));
    assert.equal(binding.sessionId, id);
    assert.equal(beforeReadGenerations, 2, 'Opening the new Host cannot automatically generate');
    assert.equal(recoveredBeforeExplicitSend, beforeReadGenerations, 'Reading the cold session cannot replay the previous request');
    assert.ok(recoveredUsers.some(row => row.data.source.rpcId === settledRpc));
    assert.equal(evidence.countFinal, mode === 'model-default' ? 0 : 1, 'The real recorded side effect cannot run twice');
    assert.equal(generated.length, 3, 'Only the explicit follow-up can add a generation');
    assert.equal(usersOf(final).filter(row => row.data.source.rpcId === nextRpc).length, 1);
    if (durableOpenUser) assert.equal(interrupted?.data.reason.kind, 'interrupted');
    if (durableOpenCall) assert.equal(unknown?.data.error?.code, 'TOOL_OUTCOME_UNKNOWN');
    if (mode === 'tool-checkpoint') { assert.equal(durableOpenUser, true); assert.equal(durableOpenCall, true); }
    else assert.equal(durableOpenUser, true, 'An accepted in-flight question was absent from the default durable cut; do not call this complete recovery');
  });
}
