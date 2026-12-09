import assert from 'node:assert/strict';
import { LlmAdapter, type GenerateOptions, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm';

/** Controlled model holds only its first request; neither input mode releases it. */
export class InterjectionModel extends LlmAdapter {
  readonly entered = Promise.withResolvers<void>();
  readonly release = Promise.withResolvers<void>();
  readonly secondEntered = Promise.withResolvers<void>();
  readonly secondRelease = Promise.withResolvers<void>();
  readonly calls: string[][] = [];
  cancelled = 0;
  constructor(readonly holdSecond = false) { super(); }
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return [{ provider, id: 'interjection', name: 'CONTROLLED INTERJECTION TEST' }];
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options.messages.filter(message => message.source?.kind === 'user')
      .map(message => message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('')));
    if (this.calls.length === 1 || this.holdSecond && this.calls.length === 2) {
      const entered = this.calls.length === 1 ? this.entered : this.secondEntered;
      const release = this.calls.length === 1 ? this.release : this.secondRelease;
      const signal = options.signal; assert.ok(signal);
      const interrupted = Promise.withResolvers<never>();
      const abort = () => { this.cancelled++; interrupted.reject(signal.reason); };
      signal.addEventListener('abort', abort, { once: true }); entered.resolve();
      try { signal.throwIfAborted(); await Promise.race([release.promise, interrupted.promise]); }
      finally { signal.removeEventListener('abort', abort); }
    }
    const text = `interjection answer ${this.calls.length}`;
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
