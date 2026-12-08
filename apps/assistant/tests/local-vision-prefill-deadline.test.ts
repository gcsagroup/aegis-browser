import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createServer, type ServerResponse} from 'node:http';
import type {ChildProcess, spawn} from 'node:child_process';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, sep} from 'node:path';
import {setImmediate as nextIO} from 'node:timers/promises';
import {crc32, deflateSync} from 'node:zlib';
import type {Context} from '@deepseek-ai/cordis';
import {startAssistantHost} from '../src/host/host.ts';
import {LocalVisionRuntime} from '../src/host/local-vision-runtime.ts';
import {LocalVisionError} from '../src/host/local-vision-assets.ts';
import {LocalVisionService} from '../src/host/local-vision.ts';

// Controlled HTTP/SSE only: the official adapter, its semantic-idle timer,
// attachment conversion, cancellation and runtime cleanup remain real.
const png = (() => {
  const chunk = (type: string, data: Buffer) => {
    const raw = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(raw)); return Buffer.concat([head, raw, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc(5))), chunk('IEND', Buffer.alloc(0))]);
})();

for (const mode of ['complete', 'stop'] as const) test(
  `local visual prefill remains usable beyond 60 seconds: ${mode}`, {timeout: 15000}, async t => {
    const root = await mkdtemp(join(tmpdir(), 'aegis-vision-prefill-'));
    const host = await startAssistantHost({dataRoot: join(root, 'profile'), skills: false, contextualTitles: false});
    const received = Promise.withResolvers<ServerResponse>();
    let server: ReturnType<typeof createServer>, key: string, closed = false;
    const runtime = new LocalVisionRuntime(async () => ({directory: root, executable: join(root, 'controlled.exe'),
      model: join(root, 'unused.gguf'), projector: join(root, 'unused-projector.gguf')}), host.attachments, {
      spawn: ((_file, args) => {
        assert.ok(Array.isArray(args));
        const child = Object.assign(new EventEmitter(), {pid: 51001, stdout: new PassThrough(), stderr: new PassThrough(),
          kill() {closed = true; server.closeAllConnections(); server.close(); child.emit('exit', 0, null); return true;}});
        server = createServer((request, response) => {
          assert.equal(request.headers.authorization, 'Bearer ' + key); request.resume();
          if (request.url === '/v1/models') {
            response.writeHead(200, {'content-type': 'application/json'})
              .end(JSON.stringify({data: [{id: 'aegis-local-vision-qwen3vl-2b'}]})); return;
          }
          assert.equal(request.url, '/v1/chat/completions');
          response.writeHead(200, {'content-type': 'text/event-stream'}); response.flushHeaders(); received.resolve(response);
        });
        void readFile(args[args.indexOf('--api-key-file') + 1]!, 'utf8').then(value => {
          key = value.trim(); server.listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1', () =>
            child.stderr.write('listening on http://127.0.0.1:' + args[args.indexOf('--port') + 1]));
        }).catch(error => child.emit('error', error));
        return child as unknown as ChildProcess;
      }) as typeof spawn,
    });
    const service = new LocalVisionService(host, {dataRoot: join(root, 'subject')}, {createRuntime: () => runtime});
    // Only installation admission is controlled; the real Service owns the
    // outer deadline, cancellation classification and late-result fence.
    t.mock.method(service, 'ready', async () => true); t.mock.method(service, 'available', () => true);
    t.after(async () => {
      t.mock.timers.reset(); await service.dispose(); await host.fiber.dispose();
      assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep)); await rm(root, {recursive: true, force: true});
    });
    const subject = runtime as unknown as {mount(endpoint: unknown, signal: AbortSignal): Promise<Context>};
    const mount = subject.mount.bind(runtime);
    t.mock.method(subject, 'mount', async (endpoint: unknown, signal: AbortSignal) => {
      const context = await mount(endpoint, signal); t.mock.timers.enable({apis: ['setTimeout']}); return context;
    });
    const image = await host.attachments.saveImage({data: png, mediaType: 'image/png'}), caller = new AbortController();
    let settled = false;
    const observation = service.observe({image, goal: '图片上有什么？', signal: caller.signal}).finally(() => {settled = true;});
    // Observe rejection promptly without treating it as an accepted result.
    void observation.catch(() => {});
    const response = await received.promise;
    t.mock.timers.tick(61000); for (let i = 0; i < 5; i++) await nextIO();
    assert.equal(settled, false, 'the old 60s semantic-idle timer must not kill prefill within the 90s caller budget');
    if (mode === 'stop') {
      caller.abort();
      await assert.rejects(observation, error => error instanceof LocalVisionError && error.code === 'CANCELLED');
      assert.equal(closed, true, 'Stop still retires the owned child');
    } else {
      response.end('data: ' + JSON.stringify({id: 'controlled', object: 'chat.completion.chunk',
        model: 'aegis-local-vision-qwen3vl-2b', choices: [{index: 0, delta: {content: 'CONTROLLED OBSERVATION'}, finish_reason: 'stop'}]})
        + '\n\ndata: [DONE]\n\n');
      const result = await observation; assert.equal(result.text, 'CONTROLLED OBSERVATION'); result.validate();
      assert.equal(caller.signal.aborted, false); await runtime.stop();
    }
    assert.equal((await readdir(root)).filter(name => name.startsWith('.runtime-')).length, 0);
  });
