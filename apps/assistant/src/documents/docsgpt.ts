import { setTimeout as delay } from 'node:timers/promises';

export interface DocsGPTAttachment {
  name: string;
  data: Uint8Array;
}

export interface DocsGPTResearchInput {
  question: string;
  files: readonly DocsGPTAttachment[];
  modelId: string;
  agentId: string;
}

export interface DocsGPTAttachmentReceipt {
  name: string;
  status: 'uploading' | 'processing' | 'ready' | 'failed';
  taskId?: string;
  attachmentId?: string;
}

export type DocsGPTCancellation = 'not-attempted' | 'requested' | 'unknown';

interface DocsGPTResearchReceipt {
  messageId?: string;
  conversationId?: string;
  attachments: DocsGPTAttachmentReceipt[];
  attachmentManifest?: unknown[];
  cancellation: DocsGPTCancellation;
}

export type DocsGPTResearchResult = DocsGPTResearchReceipt & (
  | { status: 'completed'; answer: string; sources: unknown[] }
  | { status: 'stopped' | 'pending' | 'failed'; reason: string }
);

type JsonObject = Record<string, unknown>;

class DocsGPTError extends Error {}

const CELERY_PENDING = new Set(['PENDING', 'RECEIVED', 'STARTED', 'RETRY', 'PROGRESS']);
const TOOL_PENDING = new Set(['pending', 'running', 'started', 'in_progress']);
const JSON_TIMEOUT_MS = 30_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/;
const ID_PATTERN = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined;
}

function id(value: unknown): string | undefined {
  return typeof value === 'string' && ID_PATTERN.test(value) ? value : undefined;
}

function normalizeOrigin(endpoint: string): URL {
  let origin: URL;
  try {
    origin = new URL(endpoint);
  } catch {
    throw new DocsGPTError('DocsGPT requires a valid loopback origin.');
  }
  if (!['http:', 'https:'].includes(origin.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new DocsGPTError('DocsGPT requires a valid loopback origin.');
  }
  return origin;
}

function requireModelId(modelId: string): void {
  if (!modelId.trim() || modelId.length > 256 || /[\x00-\x1f\x7f]/.test(modelId)) {
    throw new DocsGPTError('DocsGPT requires a valid model route.');
  }
}

// DocsGPT emits JSON in SSE data fields. A blank line commits the event.
async function* events(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<JsonObject> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  await using readerLifetime = {
    async [Symbol.asyncDispose]() {
      signal.removeEventListener('abort', abort);
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    },
  };
  while (true) {
    signal.throwIfAborted();
    const chunk = await reader.read();
    signal.throwIfAborted();
    buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });

    let lineEnd: number;
    while ((lineEnd = buffer.search(/[\r\n]/)) >= 0) {
      if (!chunk.done && buffer[lineEnd] === '\r' && lineEnd === buffer.length - 1) break;
      const line = buffer.slice(0, lineEnd);
      const crlf = buffer[lineEnd] === '\r' && buffer[lineEnd + 1] === '\n';
      buffer = buffer.slice(lineEnd + (crlf ? 2 : 1));
      if (!line && data.length) {
        let packet: JsonObject | undefined;
        try {
          packet = object(JSON.parse(data.join('\n')));
        } catch {
          throw new DocsGPTError('DocsGPT returned invalid stream data.');
        }
        data = [];
        if (!packet) throw new DocsGPTError('DocsGPT returned invalid stream data.');
        yield packet;
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
    }

    if (chunk.done) return;
  }
}

export class DocsGPTClient {
  readonly #origin: URL;
  readonly #ownerToken: string | undefined;

  constructor(endpoint: string, ownerToken?: string) {
    this.#origin = normalizeOrigin(endpoint);
    if (ownerToken !== undefined && !TOKEN_PATTERN.test(ownerToken)) {
      throw new DocsGPTError('DocsGPT requires a valid owner session token.');
    }
    this.#ownerToken = ownerToken;
  }

  async createOwner(signal?: AbortSignal): Promise<string> {
    const body = await this.#json('/api/generate_token', { signal }, false);
    if (typeof body.token !== 'string' || !TOKEN_PATTERN.test(body.token)) {
      throw new DocsGPTError('DocsGPT did not issue an owner session token.');
    }
    return body.token;
  }

  async ensureAgent(modelId: string, signal?: AbortSignal): Promise<string> {
    requireModelId(modelId);
    const created = await this.#json('/api/create_agent', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Aegis attachment reader',
        description: 'Read and analyze user-provided attachments.',
        agent_type: 'classic',
        status: 'draft',
        tools: [],
        sources: [],
        models: [modelId],
        default_model_id: modelId,
      }),
    });
    const agentId = id(created.id);
    if (!agentId) throw new DocsGPTError('DocsGPT did not return the attachment agent ID.');
    await this.#verifyAgent(agentId, modelId, signal);
    return agentId;
  }

  async research(input: DocsGPTResearchInput, signal?: AbortSignal): Promise<DocsGPTResearchResult> {
    requireModelId(input.modelId);
    if (!id(input.agentId) || !input.question.trim() || !input.files.length) {
      throw new DocsGPTError('DocsGPT requires an attachment agent, a question, and at least one file.');
    }
    for (const file of input.files) {
      if (!file.name.trim() || file.name === '.' || file.name === '..' || /[\\/\x00-\x1f\x7f]/.test(file.name)) {
        throw new DocsGPTError('DocsGPT requires attachment names without path components.');
      }
    }

    const receipt: DocsGPTResearchReceipt = { attachments: [], cancellation: 'not-attempted' };
    try {
      await this.#verifyModel(input.modelId, signal);
      await this.#verifyAgent(input.agentId, input.modelId, signal);
      for (const file of input.files) {
        signal?.throwIfAborted();
        const attachment: DocsGPTAttachmentReceipt = { name: file.name, status: 'uploading' };
        receipt.attachments.push(attachment);
        try {
          await this.#upload(file, attachment, signal);
        } catch (error) {
          if (!signal?.aborted) attachment.status = 'failed';
          throw error;
        }
      }

      return await this.#researchStream(input, receipt, signal);
    } catch (error) {
      if (signal?.aborted) {
        return {
          ...receipt, status: 'stopped',
          cancellation: receipt.attachments.length ? 'unknown' : 'not-attempted',
          reason: 'The local request stopped. Accepted attachments and processing tasks may remain in DocsGPT.',
        };
      }
      return {
        ...receipt, status: 'failed',
        reason: error instanceof DocsGPTError ? error.message : 'DocsGPT research failed.',
      };
    }
  }

  async #verifyModel(modelId: string, signal?: AbortSignal): Promise<void> {
    const catalog = await this.#json('/api/models', { signal });
    const matches = Array.isArray(catalog.models)
      ? catalog.models.map(object).filter(model => model?.id === modelId)
      : [];
    const model = matches[0];
    // Vision routes can enable DocsGPT's image fetch tool even on a Classic draft with tools: [].
    if (matches.length !== 1 || model?.enabled !== true || model.supports_tools !== true
      || !Array.isArray(model.supported_attachment_types) || model.supported_attachment_types.length !== 0) {
      throw new DocsGPTError('DocsGPT attachment research requires an enabled text-only model with tool support.');
    }
  }

  async #verifyAgent(agentId: string, modelId: string, signal?: AbortSignal): Promise<void> {
    const agent = await this.#json(`/api/get_agent?id=${agentId}`, { signal });
    if (id(agent.id) !== agentId || agent.agent_type !== 'classic' || agent.status !== 'draft'
      || !Array.isArray(agent.tools) || agent.tools.length
      || !Array.isArray(agent.sources) || agent.sources.length
      || agent.source || agent.workflow) {
      throw new DocsGPTError('The configured DocsGPT agent is not an attachment-only Classic agent.');
    }
    // In an agent-bound stream DocsGPT chooses this stored default ahead of the request body.
    if (agent.default_model_id !== modelId
      || !Array.isArray(agent.models) || agent.models.length !== 1 || agent.models[0] !== modelId) {
      throw new DocsGPTError('The stored DocsGPT agent does not match the configured model route.');
    }
  }

  async #upload(file: DocsGPTAttachment, receipt: DocsGPTAttachmentReceipt, signal?: AbortSignal): Promise<void> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.data)]), file.name);
    const upload = await this.#json('/api/store_attachment', { method: 'POST', body: form, signal });
    const taskId = id(upload.task_id);
    if (upload.success !== true || !taskId) {
      throw new DocsGPTError('DocsGPT did not accept the attachment for processing.');
    }
    receipt.status = 'processing';
    receipt.taskId = taskId;
    receipt.attachmentId = id(upload.attachment_id);
    while (true) {
      const status = await this.#json(`/api/task_status?task_id=${taskId}`, { signal });
      if (status.status === 'SUCCESS' && status.result != null) {
        const result = object(status.result);
        const attachmentId = id(result?.attachment_id);
        if (!attachmentId || result?.error || result?.success === false || result?.status === 'error' || result?.status === 'failed') {
          throw new DocsGPTError('DocsGPT did not return a processed attachment.');
        }
        receipt.attachmentId = attachmentId;
        receipt.status = 'ready';
        return;
      }
      if (status.status !== 'SUCCESS' && (typeof status.status !== 'string' || !CELERY_PENDING.has(status.status))) {
        throw new DocsGPTError('DocsGPT attachment processing did not complete.');
      }
      await delay(250, undefined, { signal });
    }
  }

  async #researchStream(
    input: DocsGPTResearchInput, receipt: DocsGPTResearchReceipt, signal?: AbortSignal,
  ): Promise<DocsGPTResearchResult> {
    const stream = new AbortController();
    let dispatched = false;
    let ended = false;
    let stop: Promise<void> | undefined;
    const stopStream = () => {
      return stop ??= (async () => {
        if (!ended && receipt.messageId) {
          receipt.cancellation = await this.#cancel(receipt.messageId);
        } else if (dispatched && !ended) {
          receipt.cancellation = 'unknown';
        }
        stream.abort();
      })();
    };
    const onAbort = () => { void stopStream(); };
    signal?.addEventListener('abort', onAbort, { once: true });

    const answer: string[] = [];
    let sources: unknown[] = [];
    let failed = false;
    let failureReason = 'DocsGPT did not report a successful native stream end.';
    let paused = false;
    const pendingCalls = new Set<string>();
    try {
      signal?.throwIfAborted();
      dispatched = true;
      const response = await this.#request('/stream', {
        method: 'POST', signal: stream.signal,
        headers: { accept: 'text/event-stream', 'content-type': 'application/json' },
        body: JSON.stringify({
          agent_id: input.agentId,
          model_id: input.modelId,
          question: input.question,
          attachments: receipt.attachments.map(attachment => attachment.attachmentId),
        }),
      });
      const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (!response.body || mediaType !== 'text/event-stream') {
        await response.body?.cancel().catch(() => {});
        throw new DocsGPTError('DocsGPT did not open a native event stream.');
      }

      for await (const packet of events(response.body, stream.signal)) {
        if (signal?.aborted) break;
        switch (packet.type) {
          case 'message_id':
            receipt.messageId ??= id(packet.message_id);
            receipt.conversationId ??= id(packet.conversation_id);
            break;
          case 'id':
            receipt.conversationId ??= id(packet.id);
            break;
          case 'answer':
            if (typeof packet.answer === 'string') answer.push(packet.answer);
            break;
          case 'source':
            if (Array.isArray(packet.source)) sources = packet.source;
            break;
          case 'tool_calls_pending':
            paused = true;
            break;
          case 'tool_call': {
            const call = object(packet.data);
            if (typeof call?.call_id === 'string' && typeof call.status === 'string') {
              if (TOOL_PENDING.has(call.status)) pendingCalls.add(call.call_id);
              else pendingCalls.delete(call.call_id);
            }
            break;
          }
          case 'error':
            failed = true;
            break;
          case 'end':
            ended = true;
            if (Array.isArray(packet.attachments)) receipt.attachmentManifest = packet.attachments;
            break;
        }
        if (ended) break;
      }
    } catch (error) {
      failed = true;
      if (error instanceof DocsGPTError) failureReason = error.message;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (stop || (dispatched && !ended)) await stopStream();
      stream.abort();
    }

    if (signal?.aborted) {
      return {
        ...receipt, status: 'stopped',
        reason: 'The local request stopped. DocsGPT may retain the uploaded attachments and a partial response.',
      };
    }
    if (failed || !ended) {
      return { ...receipt, status: 'failed', reason: failureReason };
    }
    if (paused || pendingCalls.size) {
      return { ...receipt, status: 'pending', reason: 'DocsGPT ended its stream with unfinished tool calls.' };
    }
    const text = answer.join('');
    if (!text.trim()) return { ...receipt, status: 'failed', reason: 'DocsGPT ended without an answer.' };
    return { ...receipt, status: 'completed', answer: text, sources };
  }

  async #cancel(messageId: string): Promise<DocsGPTCancellation> {
    try {
      // 202 confirms the stop flag was stored. The server may finish later.
      const response = await this.#request(`/api/messages/${messageId}/cancel`, {
        method: 'POST', signal: AbortSignal.timeout(5_000),
      });
      if (response.status !== 202) {
        await response.body?.cancel().catch(() => {});
        return 'unknown';
      }
      return object(await response.json())?.success === true ? 'requested' : 'unknown';
    } catch {
      return 'unknown';
    }
  }

  async #json(path: string, init: RequestInit, authenticated = true): Promise<JsonObject> {
    const deadline = AbortSignal.timeout(JSON_TIMEOUT_MS);
    const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
    try {
      const response = await this.#request(path, { ...init, signal }, authenticated);
      const body = object(await response.json());
      signal.throwIfAborted();
      if (body && body.success !== false) return body;
    } catch (error) {
      init.signal?.throwIfAborted();
      if (deadline.aborted) throw new DocsGPTError('DocsGPT JSON request timed out.');
      if (error instanceof DocsGPTError) throw error;
    }
    throw new DocsGPTError('DocsGPT rejected the request or returned invalid data.');
  }

  async #request(path: string, init: RequestInit, authenticated = true): Promise<Response> {
    init.signal?.throwIfAborted();
    if (authenticated && !this.#ownerToken) throw new DocsGPTError('DocsGPT owner session is required.');
    const headers = new Headers(init.headers);
    if (authenticated) headers.set('authorization', `Bearer ${this.#ownerToken}`);

    let response: Response;
    try {
      response = await fetch(new URL(path, this.#origin), { ...init, headers, redirect: 'error' });
    } catch {
      init.signal?.throwIfAborted();
      throw new DocsGPTError('Could not reach the configured DocsGPT service.');
    }
    if (init.signal?.aborted || !response.ok) {
      await response.body?.cancel().catch(() => {});
      init.signal?.throwIfAborted();
      throw new DocsGPTError(`DocsGPT returned HTTP ${response.status}.`);
    }
    return response;
  }
}
