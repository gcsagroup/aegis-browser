// 取消后旧 Worker 的排队消息不能影响下一次任务和超时回收。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const ts = createRequire(new URL('../../../packages/core/package.json', import.meta.url))('typescript');
const source = readFileSync(new URL('../overlay/chrome/browser/resources/aegis_agent/local_ai_client.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS}}).outputText;
const workers = [], timers = new Map();
let serial = 0;
const durations = [];
class Worker {
  constructor(url, options) {
    assert.equal(url, './local_ai/worker.js'); assert.equal(options.type, 'module');
    workers.push(this);
  }
  terminate() { this.terminated = true; }
  postMessage(request) { this.request = request; }
}
const cancellations = [];
const exports = {};
vm.runInNewContext(compiled, {exports, Worker, crypto: {randomUUID: () => '00000000-0000-4000-a000-000000000001'}, fetch: async url => {cancellations.push(url);}, window: {
  setTimeout: (callback, ms) => { durations.push(ms); const id = ++serial; timers.set(id, callback); return id; },
  clearTimeout: id => timers.delete(id),
}, require: () => ({getTrustedScriptURL: strings => strings[0]})});
const client = new exports.LocalAiClient();
const first = client.run({op: 'download'}, () => {});
assert.equal(durations.at(-1), 90 * 60 * 1000, '下载整包上限允许慢速网络');
client.cancel();
await assert.rejects(first, /cancelled/);
assert.equal(workers[0].terminated, true);
assert.deepEqual(cancellations, ['./local_ai/cancel/00000000-0000-4000-a000-000000000001']);
assert.equal(workers[0].request.downloadJob, '00000000-0000-4000-a000-000000000001');
assert.equal(timers.size, 0);
const progress = [];
const second = client.run({op: 'status'}, text => progress.push(text));
workers[0].onmessage({data: {result: {ready: true}}});
assert.equal(timers.size, 1, '旧消息不能清理新任务的超时');
workers[1].onmessage({data: {progress: 'download:50'}});
assert.deepEqual(progress, ['download:50']);
workers[1].onmessage({data: {result: {ready: false}}});
assert.equal((await second).ready, false);
assert.equal(timers.size, 0);
assert.equal(workers[1].terminated, true);
const third = client.run({op: 'translate'}, () => {});
assert.equal(durations.at(-1), 180000, '普通翻译不延长时限');
timers.values().next().value();
await assert.rejects(third, /runtime_timeout/);
assert.equal(workers[2].terminated, true);
assert.equal(timers.size, 0);
console.log('本机 Worker 回归通过：主动取消、旧消息隔离、正常回收与超时终止。');
