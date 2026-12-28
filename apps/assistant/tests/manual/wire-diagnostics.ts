/** Opt-in, synthetic acceptance traffic only. Never captures auth headers. */
import {createHash} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {StreamChunk} from '@deepseek-ai/dsh-llm';

export function wireDiagnostics(endpoint: URL, output: string, secrets: readonly string[], fetcher: typeof fetch) {
  const wires: Record<string, unknown>[] = [];
  const modelEvents: Record<string, unknown>[] = [];
  return {wires, modelEvents,
    stream(request: {model: string; sessionId?: unknown}, next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk> {
      const started = performance.now(), upstream = next();
      const row: Record<string, unknown> = {at: Date.now(), model: request.model, sessionId: request.sessionId, chunks: 0}; modelEvents.push(row);
      return (async function* () {
        try {for await (const chunk of upstream) {row.firstChunkMs ??= Math.round(performance.now()-started); row.lastChunkMs = Math.round(performance.now()-started);
          row.chunks = Number(row.chunks)+1; row.chunkTypes = [...new Set([...(row.chunkTypes as string[] ?? []), chunk.type])]; yield chunk;}
        } catch (error) {row.errorType = error instanceof Error ? error.name : 'UNKNOWN'; throw error;}
        finally {row.finishedMs = Math.round(performance.now()-started);}
      })();
    },
    async fetch(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== endpoint.origin || !/\/(?:chat\/completions|tokenize)$/.test(url.pathname)) return fetcher(input, init);
    const started = performance.now(), row: Record<string, unknown> = {id: wires.length+1, path: url.pathname, at: Date.now(), rawBytes: 0, sseEvents: 0};
    wires.push(row);
    const elapsed = () => Math.round(performance.now()-started);
    const raw = typeof init?.body === 'string' ? init.body : input instanceof Request ? await input.clone().text() : '';
    if (url.pathname.endsWith('/chat/completions') && raw) {
      const body = JSON.parse(raw);
      row.bodyBytes = Buffer.byteLength(raw); row.messages = body.messages?.length; row.toolCount = body.tools?.length ?? 0;
      row.messageChars = JSON.stringify(body.messages ?? []).length; row.toolChars = JSON.stringify(body.tools ?? []).length;
      row.maxTokens = body.max_tokens; row.thinking = body.chat_template_kwargs?.enable_thinking; row.payloadHash = createHash('sha256').update(raw).digest('hex');
      // Replay only if the exact synthetic payload contains no configured key.
      row.payloadRedacted = secrets.some(secret => raw.includes(secret));
      if (!row.payloadRedacted) {
        await mkdir(join(output, 'wire-private'), {recursive: true});
        row.payloadFile = `wire-private/request-${row.id}.json`;
        await writeFile(join(output, String(row.payloadFile)), raw);
      }
    }
    try {
      const response = await fetcher(input, init); row.headersMs = elapsed(); row.status = response.status;
      row.contentType = response.headers.get('content-type');
      const id = response.headers.get('x-request-id'); if (id && /^[a-z0-9-]{1,160}$/i.test(id)) row.serverRequestId = id;
      if (!response.body) return response;
      const decoder = new TextDecoder(); let pending = '';
      const observe = (bytes: Uint8Array) => {
        row.firstByteMs ??= elapsed(); row.rawBytes = Number(row.rawBytes)+bytes.byteLength;
        if (!String(row.contentType).includes('text/event-stream')) return;
        pending += decoder.decode(bytes, {stream: true});
        const lines = pending.split('\n'); pending = lines.pop()!;
        if (pending.length > 262144) {pending = ''; row.oversizedFrame = true;}
        for (const line of lines) if (line.startsWith('data:')) {
          row.sseEvents = Number(row.sseEvents)+1; row.firstSseMs ??= elapsed();
          const text = line.slice(5).trim(); if (text === '[DONE]') {row.doneMs = elapsed(); continue;}
          try {
            const value = JSON.parse(text); const choice = value.choices?.[0], delta = choice?.delta;
            if (typeof value.id === 'string' && /^[a-z0-9-]{1,160}$/i.test(value.id)) row.completionId ??= value.id;
            if (choice?.finish_reason) {row.finishReason = choice.finish_reason; row.finishMs = elapsed();}
            if (value.usage) row.usage = value.usage;
            if (delta) {
              const keys = Object.keys(delta); row.deltaKeys = [...new Set([...(row.deltaKeys as string[] ?? []), ...keys])];
              const content = typeof delta.content === 'string' ? delta.content.length : 0;
              const reasoning = typeof delta.reasoning_content === 'string' ? delta.reasoning_content.length : 0;
              const tools = Array.isArray(delta.tool_calls) ? delta.tool_calls.length : 0;
              if (content || reasoning || tools) row.firstNonemptyDeltaMs ??= elapsed();
              if (content) row.contentChars = Number(row.contentChars ?? 0)+content;
              if (reasoning) row.reasoningChars = Number(row.reasoningChars ?? 0)+reasoning;
              if (tools) row.toolDeltaCount = Number(row.toolDeltaCount ?? 0)+tools;
            }
          } catch {row.unparsedFrames = Number(row.unparsedFrames ?? 0)+1;}
        }
      };
      return new Response(response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {observe(chunk); controller.enqueue(chunk);},
        flush() {row.eofMs = elapsed();},
      })), {status: response.status, statusText: response.statusText, headers: response.headers});
    } catch (error) {row.errorMs = elapsed(); row.errorType = error instanceof Error ? error.name : 'UNKNOWN'; throw error;}
  }};
}
