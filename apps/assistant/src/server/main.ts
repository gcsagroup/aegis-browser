import { readFile, mkdir, writeFile, rename, rm, appendFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Console } from 'node:console';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { NativeBrowserClient } from '../browser/native-client.ts';
import type { AssistantHostOptions } from '../host/host.ts';
import { normalizeUiLocale } from '../ui-locale.ts';
import { startupDiagnostic, type StartupPhase } from '../host/startup-diagnostic.ts';

const values = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  const value = process.argv[i + 1];
  if (!key || !value || values.has(key) || !['--data-root', '--model-config', '--ready-file', '--parent-pid'].includes(key)) {
    throw new Error('Invalid native assistant launch arguments');
  }
  values.set(key, value);
}
const dataRoot = values.get('--data-root') ?? '';
const configPath = values.get('--model-config') ?? '';
const readyFile = values.get('--ready-file') ?? '';
const parentPid = Number(values.get('--parent-pid'));
const token = process.env.AEGIS_ASSISTANT_BOOTSTRAP_TOKEN ?? '';
delete process.env.AEGIS_ASSISTANT_BOOTSTRAP_TOKEN;
// 界面和回答共用规范化后的语言。清除原始环境值，避免传递给子进程。
const uiLocale = normalizeUiLocale(process.env.AEGIS_ASSISTANT_UI_LOCALE);
delete process.env.AEGIS_ASSISTANT_UI_LOCALE;
if (![dataRoot, readyFile].every(isAbsolute) || configPath && !isAbsolute(configPath) || !/^[a-f0-9]{64}$/.test(token)
  || !Number.isSafeInteger(parentPid) || parentPid < 1 || parentPid === process.pid
  || resolve(dirname(readyFile)) !== resolve(join(dataRoot, 'runtime'))) {
  throw new Error('Assistant launch requires a private Profile, trusted model config and native startup capability');
}
const nativeMode = process.env.AEGIS_ASSISTANT_NATIVE_CHANNEL;
delete process.env.AEGIS_ASSISTANT_NATIVE_CHANNEL;
const playwrightEndpoint = process.env.AEGIS_ASSISTANT_PLAYWRIGHT_CDP_ENDPOINT?.trim() || undefined;
delete process.env.AEGIS_ASSISTANT_PLAYWRIGHT_CDP_ENDPOINT;
if (playwrightEndpoint !== undefined && !/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/.test(playwrightEndpoint)) {
  throw new Error('Invalid trusted Aegis Playwright endpoint');
}
const modelDiagnosticRoot = process.env.AEGIS_ASSISTANT_MODEL_DIAGNOSTICS_ROOT;
delete process.env.AEGIS_ASSISTANT_MODEL_DIAGNOSTICS_ROOT;
const budgetDiagnosticRoot = process.env.AEGIS_ASSISTANT_BUDGET_DIAGNOSTICS_ROOT;
delete process.env.AEGIS_ASSISTANT_BUDGET_DIAGNOSTICS_ROOT;
const browserDiagnosticRoot = process.env.AEGIS_ASSISTANT_BROWSER_DIAGNOSTICS_ROOT;
delete process.env.AEGIS_ASSISTANT_BROWSER_DIAGNOSTICS_ROOT;
if (nativeMode !== undefined && nativeMode !== 'stdio-v2') throw new Error('Invalid native browser channel mode');
// Only this explicit native launch dedicates stdout to the framed pipe.
// Official runtime diagnostics use stderr through the console, never that pipe.
if (nativeMode === 'stdio-v2') globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
let modelRequestSink: import('../host/model-request-diagnostics.ts').ModelRequestDiagnosticSink | undefined;
let browserPreparationSink: import('./preparation-diagnostics.ts').BrowserPreparationSink | undefined;
let host: Context | undefined;
let app: Awaited<ReturnType<typeof import('./app.ts')['listenAssistantApp']>> | undefined;
let native: NativeBrowserClient | undefined;
let stopping = false;
let booting = true;
let stopRequested = false;
let stopTask: Promise<void> | undefined;
let parentWatch: ReturnType<typeof setInterval> | undefined;
const temporary = `${readyFile}.tmp-${process.pid}`;
let startupPhase: StartupPhase = 'entry';
const timing: { stage: string; time: number; pid: number; uptimeMs: number; failure?: ReturnType<typeof startupDiagnostic> }[] = [];
const mark = (stage: string, failure?: ReturnType<typeof startupDiagnostic>) => timing.push({ stage, time: Date.now(), pid: process.pid,
  uptimeMs: Math.round(process.uptime() * 1000), ...failure ? { failure } : {} });
function checkParent() {
  try { process.kill(parentPid, 0); }
  catch (error) {
    // Permission denial is not evidence of exit. Windows libuv requests
    // PROCESS_TERMINATE even for signal 0; Native EOF still owns channel loss.
    // https://github.com/nodejs/node/blob/v24.22.1/deps/uv/src/win/process.c#L1295
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EPERM') return;
    throw error;
  }
}
mark('entry');
async function stop() {
  stopRequested = true;
  if (booting) return;
  if (stopTask) return stopTask;
  stopping = true;
  stopTask = (async () => {
    if (parentWatch) clearInterval(parentWatch);
    try { await app?.dispose(); } finally {
      try { if (host) { await (await import('../host/model-selection.js')).settleModelWrites(host); await host.fiber.dispose(); } } finally {
        await modelRequestSink?.flush();
        try { await native?.close(); } finally {
          try { await browserPreparationSink?.close(); } finally {
            try { await rm(readyFile, { force: true }); } finally { await rm(temporary, { force: true }); }
          }
        }
      }
    }
  })();
  return stopTask;
}
const shutdownFailed = () => { process.exitCode = 1; console.error('Assistant shutdown failed'); };
const requestStop = () => { void stop().catch(shutdownFailed); };
process.on('SIGTERM', requestStop);
process.on('SIGINT', requestStop);
try {
  checkParent();
  startupPhase = 'modules';
  mark('module-load/start');
  const [{ startAssistantHost }, { deploymentHostOptions, parseDeploymentConfig }, { NativeBrowserClient }, { listenAssistantApp }, { createBudgetDiagnosticSink }, { createModelRequestDiagnosticSink }, { createBrowserPreparationSink }] = await Promise.all([
    import('../host/host.js'), import('../host/deployment-config.js'), import('../browser/native-client.js'), import('./app.js'), import('../host/budget-diagnostics.js'), import('../host/model-request-diagnostics.js'), import('./preparation-diagnostics.js'),
  ]);
  mark('module-load/end');
  browserPreparationSink = createBrowserPreparationSink(dataRoot, browserDiagnosticRoot);
  native = nativeMode === 'stdio-v2' ? new NativeBrowserClient({ input: process.stdin, output: process.stdout,
    ...playwrightEndpoint ? {
      observer:new (await import('../browser/workpage-observer.ts')).WorkpageObserver(playwrightEndpoint,resolve(dataRoot,'../../DevToolsActivePort'))
    } : {},
    onPreparationFact: browserPreparationSink,
    onClose: () => { if (!stopping) { process.exitCode = 1; requestStop(); } } }) : undefined;
  startupPhase = 'configuration';
  const config = configPath ? parseDeploymentConfig(JSON.parse(await readFile(configPath, 'utf8'))) : undefined;
  mark('config-ready');
  startupPhase = 'host';
  modelRequestSink = createModelRequestDiagnosticSink(dataRoot, modelDiagnosticRoot);
  let hostOptions: AssistantHostOptions = {dataRoot};
  if (!stopRequested) {
    hostOptions = {...config ? deploymentHostOptions(dataRoot, config) : {dataRoot},
      ...native || playwrightEndpoint === undefined ? {} : {playwrightEndpoint}};
    host = await startAssistantHost({ ...hostOptions, uiLocale, browserContext: native,
      onBudgetFact: createBudgetDiagnosticSink(dataRoot, budgetDiagnosticRoot),
      onModelRequestFact: modelRequestSink,
      onStartupPhase: phase => mark(`host/${phase}`) });
  }
  if (!stopRequested && host && native) {
    const officialHost = host;
    native.configureSessions({
      async createSession(candidateId) {
        return (await officialHost.sessionController.create(candidateId ? {sessionId:candidateId as SessionId} : {})).sessionId;
      },
      async verifySession(sessionId) { await officialHost.sessionController.page({ address: { kind: 'session', sessionId: sessionId as SessionId }, maxMessages: 1 }, AbortSignal.timeout(10_000)); },
    });
  }
  if (!stopRequested && host) { startupPhase = 'listener'; mark('listen/start'); app = await listenAssistantApp(host, token,
    { browser: native, uiLocale, playwrightWorkspace: !!hostOptions.playwrightExecutable || hostOptions.playwrightEndpoint !== undefined }); mark('listen/end'); }
  if (!stopRequested && app) {
    startupPhase = 'readiness';
    await mkdir(dirname(readyFile), { recursive: true });
    if (!stopRequested) {
      await writeFile(temporary, JSON.stringify({ version: 1, pid: process.pid, port: app.port,
        tokenDigest: createHash('sha256').update(token).digest('hex') }));
      if (!stopRequested) { await rename(temporary, readyFile); mark('ready-written'); }
    }
  }
} catch (error) {
  mark('startup/failed', startupDiagnostic(startupPhase, error));
  process.exitCode = 1; stopRequested = true;
  console.error('Assistant startup failed');
} finally {
  booting = false;
  // Fixed diagnostic fields only: no token, URLs, configuration or message text.
  try { await mkdir(dirname(readyFile), { recursive: true }); await appendFile(join(dirname(readyFile), 'startup-host.jsonl'), timing.map(row => JSON.stringify(row)).join('\n') + '\n'); }
  catch { console.error('Assistant startup timing log unavailable'); }
}
if (stopRequested) await stop().catch(shutdownFailed);
else parentWatch = setInterval(() => {
  try { checkParent(); } catch { requestStop(); }
}, 2000);
