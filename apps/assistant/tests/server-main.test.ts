import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { startupDiagnostic } from '../src/host/startup-diagnostic.js';

test('compiled native main consumes Profile-bound browser diagnostics and drains its observer at shutdown', {timeout:30_000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-browser-diagnostic-main-')), profile = join(root, 'profile');
  const config = join(root, 'services.json'), ready = join(profile, 'runtime/ready.json'), token = randomBytes(32).toString('hex');
  await writeFile(config, JSON.stringify({mode: 'services-only', search: {provider: 'exa-mcp'}}));
  const entry = fileURLToPath(new URL('../src/server/main.js', import.meta.url));
  const nativeModule = new URL('../src/browser/native-client.js', import.meta.url).href;
  // Controlled lifecycle hook verifies the compiled main's observer wiring;
  // no Native surface, browser, page read or model is created in this child.
  const wrapper = `
    import assert from 'node:assert/strict';
    const [entry,nativeModule,...args]=process.argv.slice(1);
    const {NativeBrowserClient}=await import(nativeModule),original=NativeBrowserClient.prototype.configureSessions;
    let configured=false;
    NativeBrowserClient.prototype.configureSessions=function(factory){
      original.call(this,factory);configured=true;
      assert.equal(process.env.AEGIS_ASSISTANT_BROWSER_DIAGNOSTICS_ROOT,undefined);
      assert.equal(typeof this.onPreparationFact,'function');
      this.onPreparationFact({sessionId:'session-12345678-1234-1234-1234-123456789abc',requestId:'12345678-1234-1234-1234-123456789abc',
        time:1,elapsedMs:0,attempt:0,stage:'complete',outcome:'ready',sourceRevision:1,currentSourceRevision:1,grantRevision:1,sharedPages:1,initialRecovery:true,
        message:'PRIVATE_DIAGNOSTIC_BODY'});
    };
    globalThis.fetch=async()=>{throw Error('No model or external network in this startup test');};
    process.argv=[process.execPath,entry,...args];
    await import((await import('node:url')).pathToFileURL(entry).href);
    assert.equal(configured,true);
    process.emit('SIGTERM');process.stdin.destroy();
  `;
  const env = {...process.env, AEGIS_ASSISTANT_BOOTSTRAP_TOKEN: token, AEGIS_ASSISTANT_NATIVE_CHANNEL: 'stdio-v2',
    AEGIS_ASSISTANT_BROWSER_DIAGNOSTICS_ROOT: profile};
  for (const name of Object.keys(env)) if (/API_?KEY|ACCESS_KEY|TOKEN|SECRET|PASSWORD/.test(name) && name !== 'AEGIS_ASSISTANT_BOOTSTRAP_TOKEN') delete (env as Record<string, string | undefined>)[name];
  delete (env as Record<string, string | undefined>).NODE_OPTIONS;delete (env as Record<string, string | undefined>).NODE_PATH;
  const child = spawn(process.execPath, ['--input-type=module', '-e', wrapper, entry, nativeModule, '--data-root', profile,
    '--model-config', config, '--ready-file', ready, '--parent-pid', String(process.pid)], {env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
  let errors = '', output = '';child.stderr.on('data', bytes => {errors += String(bytes).replaceAll(token, '[capability]');});child.stdout.on('data', bytes => {output += String(bytes);});
  t.after(async () => {if (child.exitCode === null) child.kill();assert.equal(dirname(resolve(root)), resolve(tmpdir()));await rm(root, {recursive: true, force: true});});
  const code = await new Promise((accept, reject) => {child.once('exit', accept);child.once('error', reject);});
  assert.equal(code, 0, errors);assert.equal(output, '', 'diagnostics must not corrupt the Native stdout pipe');
  const text = await readFile(join(profile, 'runtime/browser-preparation-facts.jsonl'), 'utf8');
  assert.ok(!text.includes(token));assert.doesNotMatch(text, /PRIVATE_DIAGNOSTIC_BODY/);
  const rows = text.trim().split('\n').map(line => JSON.parse(line));assert.equal(rows.length, 1);
  assert.equal(rows[0].schema, 'aegis.browser-preparation-fact.v1');assert.equal(rows[0].stage, 'complete');
  await assert.rejects(readFile(ready), {code: 'ENOENT'});
});

for (const [deniedParentProbe, servicesOnly] of [[false, false], [true, false], [false, true]] as const) test(`the compiled native main starts without network, records phases and shuts down${servicesOnly ? ' with explicit services and no model seed' : ''}${deniedParentProbe ? ' despite an EPERM parent probe' : ''}`, { timeout: 30_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-main-startup-')), config = join(root, 'model.json'), token = randomBytes(32).toString('hex');
  const ready = join(root, 'profile', 'runtime', 'ready.json'), entry = fileURLToPath(new URL('../src/server/main.js', import.meta.url));
  await writeFile(config, JSON.stringify(servicesOnly ? {mode: 'services-only', search: {provider: 'exa-mcp'}}
    : {baseURL: 'http://127.0.0.1:9/v1', model: 'startup-only', contextWindow: 65536, authentication: 'none'}));
  const wrapper = `${deniedParentProbe ? `const kill=process.kill.bind(process);process.kill=(pid,signal)=>{
      if(pid===process.ppid&&signal===0)throw Object.assign(new Error('controlled parent probe denied'),{code:'EPERM'});
      return kill(pid,signal);};` : ''}
    globalThis.fetch=async()=>{throw Error('Startup must not make model/search network requests')};
    const args=process.argv.slice(1);process.argv=[process.execPath,args[0],...args.slice(1)];
    await import((await import('node:url')).pathToFileURL(args[0]).href);
    ${deniedParentProbe ? `await new Promise(resolve=>setTimeout(resolve,2300));
      if(!await (await import('node:fs/promises')).readFile(process.argv[process.argv.indexOf('--ready-file')+1]).then(()=>true,()=>false))throw Error('Parent watchdog retired a live Host');` : ''}
    process.emit('SIGTERM');`;
  const env = { ...process.env, AEGIS_ASSISTANT_BOOTSTRAP_TOKEN: token }; delete (env as Record<string, string | undefined>).AEGIS_ASSISTANT_NATIVE_CHANNEL;
  const child = spawn(process.execPath, ['--input-type=module', '-e', wrapper, entry, '--data-root', join(root, 'profile'),
    '--model-config', config, '--ready-file', ready, '--parent-pid', String(process.pid)], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = ''; child.stderr.on('data', bytes => { stderr += String(bytes).replaceAll(token, '[capability]'); }); child.stdout.resume();
  t.after(async () => { if (child.exitCode === null) child.kill(); assert.ok(resolve(root).startsWith(resolve(tmpdir()) + '\\') || resolve(root).startsWith(resolve(tmpdir()) + '/')); await rm(root, { recursive: true, force: true }); });
  const code = await new Promise((accept, reject) => { child.once('exit', accept); child.once('error', reject); }); assert.equal(code, 0, stderr);
  const log = await readFile(join(root, 'profile', 'runtime', 'startup-host.jsonl'), 'utf8'); assert.ok(!log.includes(token));
  const rows = log.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.stage), ['entry', 'module-load/start', 'module-load/end', 'config-ready',
    'host/profile-ready', 'host/resolution-ready', 'host/boot-start', 'host/boot-ready', 'host/model-ready', 'listen/start', 'listen/end', 'ready-written']);
  assert.ok(rows.every(row => Object.keys(row).sort().join(',') === 'pid,stage,time,uptimeMs'));
  await assert.rejects(readFile(ready), { code: 'ENOENT' });
});

test('failed native startup keeps a specific safe phase/code without recording configuration contents or paths', { timeout: 30000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'aegis-main-failed-'));
  t.after(async () => { assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true }); });
  const entry = fileURLToPath(new URL('../src/server/main.js', import.meta.url));
  const secret = 'synthetic-startup-person@example.test';
  for (const [kind, expected] of [['missing', 'MODEL_CONFIG_NOT_FOUND'], ['invalid', 'MODEL_CONFIG_INVALID'],
    ['unknown-mode', 'MODEL_CONFIG_INVALID'], ['mixed-mode', 'MODEL_CONFIG_INVALID'],
    ['ready-conflict', 'STARTUP_RECEIPT_UNAVAILABLE']] as const) {
    const data = join(root, kind), config = join(root, `${kind}-${secret}.json`), ready = join(data, 'runtime', 'ready.json');
    if (kind === 'invalid') await writeFile(config, `{"apiKey":"${secret}","baseURL":"http://internal-model.invalid/v1",`);
    if (kind === 'unknown-mode') await writeFile(config, JSON.stringify({mode: secret}));
    if (kind === 'mixed-mode') await writeFile(config, JSON.stringify({mode: 'services-only', apiKey: secret, model: secret}));
    if (kind === 'ready-conflict') {
      await writeFile(config, JSON.stringify({ baseURL: 'http://127.0.0.1:9/v1', model: 'startup-only', contextWindow: 65536, authentication: 'none' }));
      await mkdir(ready, { recursive: true }); // A directory cannot be the published ready-file receipt.
      await writeFile(join(ready, 'keep.txt'), 'keep-existing-directory');
    }
    const token = randomBytes(32).toString('hex');
    const env = { ...process.env, AEGIS_ASSISTANT_BOOTSTRAP_TOKEN: token }; delete (env as Record<string, string | undefined>).AEGIS_ASSISTANT_NATIVE_CHANNEL;
    const child = spawn(process.execPath, [entry, '--data-root', data, '--model-config', config, '--ready-file', ready, '--parent-pid', String(process.pid)],
      { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; child.stdout.on('data', chunk => { output += String(chunk); }); child.stderr.on('data', chunk => { output += String(chunk); });
    const code = await new Promise((ok, fail) => { child.once('error', fail); child.once('exit', ok); });
    assert.equal(code, 1);
    const text = await readFile(join(data, 'runtime', 'startup-host.jsonl'), 'utf8');
    assert.equal((text + output).includes(token), false); assert.equal((text + output).includes(secret), false);
    assert.equal((text + output).includes('internal-model.invalid'), false); assert.equal((text + output).includes(config), false);
    assert.equal((text + output).includes(ready), false); assert.equal((text + output).includes(data), false);
    const failure = text.trim().split('\n').map(line => JSON.parse(line)).find(row => row.stage === 'startup/failed');
    assert.equal(failure.failure.phase, kind === 'ready-conflict' ? 'readiness' : 'configuration'); assert.equal(failure.failure.code, expected);
    if (kind === 'ready-conflict') {
      await assert.rejects(readFile(ready));
      assert.equal(await readFile(join(ready, 'keep.txt'), 'utf8'), 'keep-existing-directory');
      await assert.rejects(readFile(`${ready}.tmp-${child.pid}`), { code: 'ENOENT' });
    } else await assert.rejects(readFile(ready), { code: 'ENOENT' });
  }
});

test('startup diagnostics snapshot an exception code once before validating it', () => {
  let reads = 0;
  const error = { get code() { return ++reads === 1 ? 'EACCES' : 'synthetic-private-path'; } };
  assert.deepEqual(startupDiagnostic('configuration', error), { phase: 'configuration', code: 'MODEL_CONFIG_ACCESS_DENIED', systemCode: 'EACCES' });
  assert.equal(reads, 1);
});
