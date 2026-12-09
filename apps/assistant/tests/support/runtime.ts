import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as Cordis from '@deepseek-ai/cordis';
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client';
import * as Store from '@deepseek-ai/dsh-client-store';
import type { AssistantClientModules } from './client.ts';
import type { Context } from '@deepseek-ai/cordis';
import { LlmAdapter, type GenerateOptions, type StreamChunk, type LlmModelInfo } from '@deepseek-ai/dsh-llm';
import type { ClientTransportHooks } from '@deepseek-ai/dsh-client-connection/client';
import type {} from '@deepseek-ai/dsh-client-connection';
import type {} from '@deepseek-ai/dsh-api-gateway';
import type { FileUploadFetch } from '@deepseek-ai/dsh-client-file-upload/types';

/**
 * Published /client files register CJS factories, not ESM exports. Evaluate the
 * actual locked factories with their real externals for this Node boundary test.
 * This does not simulate a DOM, UI or the browser's official ModuleLoader boot.
 */
export function publishedClientModules(options: { fileUploadFetch?: FileUploadFetch } = {}): AssistantClientModules {
  const require = createRequire(import.meta.url);
  const externals: Readonly<Record<string, unknown>> = {
    '@deepseek-ai/cordis': Cordis,
    '@deepseek-ai/dsh-api-gateway/client': Gateway,
    '@deepseek-ai/dsh-client-store': Store,
  };
  const load = <T>(name: string): T => {
    let exports: T | undefined;
    const target = { load(registration: { id: string; factory: (require: (id: string) => unknown) => T }) {
      if (registration.id !== name || exports !== undefined) throw new Error('Unexpected official bundle registration');
      exports = registration.factory(id => {
        if (!(id in externals)) throw new Error(`Unresolved official Client external: ${id}`);
        return externals[id];
      });
    } };
    const filename = require.resolve(`${name}/client`);
    runInNewContext(readFileSync(filename, 'utf8'), {
      window: { __ModuleLoader__: target }, console, AbortController, AbortSignal,
      Blob, Headers, URL, URLSearchParams, Request, Response, ReadableStream, Uint8Array, atob, btoa,
      ...options.fileUploadFetch ? { __DSH_FILE_UPLOAD__: { fetch: options.fileUploadFetch } } : {},
      setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
      crypto: globalThis.crypto, performance, structuredClone,
    }, { filename });
    if (exports === undefined) throw new Error('Official bundle did not register');
    return exports;
  };
  return {
    fileUpload: load('@deepseek-ai/dsh-client-file-upload'),
    sessionController: load('@deepseek-ai/dsh-api-session-controller'),
  };
}

/** Controlled provider only. It never claims a real cloud-model acceptance result. */
export class FixtureModel extends LlmAdapter {
  calls: GenerateOptions[] = [];
  cancellations = 0;

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return [{ provider, id: 'fixture', name: 'TEST ONLY' }];
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const answer = `fixture-answer-${this.calls.length}`;
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text: answer };
    // Host runtime-context is also a user-role message. A stop fixture must
    // follow the real submitted question, never whichever context was appended.
    const last = options.messages.findLast(message => message.source?.kind === 'user');
    if (last?.content.some(block => block.type === 'text' && block.text === 'hold-for-stop')) {
      try { await delay(60_000, undefined, { signal: options.signal }); }
      catch (error) { this.cancellations++; throw error; }
    }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

/** No sockets: real official Fetch envelope + logical stream, inside the test process. */
export interface TestCarrier {
  readonly transport: ClientTransportHooks;
  readonly signal: AbortSignal;
  dispose(): Promise<void>;
}

export function inProcessCarrier(host: Context): TestCarrier {
  const peer = host.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'answer' });
  const http = host.connection.createSharedFetchHandler('/api');
  return {
    signal: peer.signal,
    dispose: () => peer.dispose(),
    transport: {
      fetch: (input, init) => http.fetch(new Request(new URL(input, 'http://127.0.0.1/'), init), peer),
      async *openStream(endpoint, payload, signal, uplink) {
        const empty = (async function* () {})();
        yield * await host.typertGateway.wireStream.open(endpoint, payload, uplink ?? empty, peer, signal);
      },
    },
  };
}

export interface Observable<T> { getSnapshot(): T; subscribe(listener: () => void): () => void }

export async function waitFor<T>(source: Observable<T>, predicate: (value: T) => boolean, label = 'official state', timeoutMs = 5000): Promise<T> {
  if (predicate(source.getSnapshot())) return source.getSnapshot();
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      release();
      reject(new Error(`Timed out waiting for ${label}: ${JSON.stringify(source.getSnapshot())}`));
    }, timeoutMs);
    const check = () => {
      const value = source.getSnapshot();
      if (predicate(value)) { clearTimeout(timeout); release(); resolve(value); }
    };
    const release = source.subscribe(check);
    check();
  });
}
