import type {AssistantDiscoveredModel} from '../model-settings.ts';
import {ollamaThinking} from './ollama-thinking.ts';

export interface CapacityDiscovery {models: AssistantDiscoveredModel[]; unconfirmed: number; imageCapabilitiesConfirmed?: readonly string[]}

const MAX_DETAILS = 32, CONCURRENCY = 4, MAX_BYTES = 256 * 1024;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const capacity = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 256 && Number(value) <= 2_000_000;

async function json(response: Response): Promise<unknown> {
  if (!response.ok || Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel(); throw new Error('Model metadata unavailable');
  }
  if (!response.body) throw new Error('Model metadata unavailable');
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const item = await reader.read(); if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_BYTES) throw new Error('Model metadata too large');
      chunks.push(item.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {await reader.cancel().catch(() => {}); throw error;}
  finally {reader.releaseLock();}
}

/** Explicit metadata refresh for the exact official cloud endpoint. Never a model-name lookup.
 * Ollama Cloud runs the maximum context by default; a local/proxy server can
 * configure a smaller window, so its architectural maximum is not sufficient.
 * Sources: https://docs.ollama.com/context-length
 * https://docs.ollama.com/api-reference/show-model-details
 */
export async function discoverCloudCapacities(models: readonly AssistantDiscoveredModel[], baseURL: string,
  apiKey: string | undefined, signal: AbortSignal): Promise<CapacityDiscovery> {
  signal.throwIfAborted();
  const url = new URL(baseURL);
  if (url.origin !== 'https://ollama.com' || url.pathname.replace(/\/$/, '') !== '/v1' || url.username || url.password || url.search || url.hash)
    return {models: [...models], unconfirmed: 0};
  const result = models.map(model => ({...model})), imageCapabilitiesConfirmed: string[] = [];
  // These callers explicitly fetch/save a directory. An earlier declaration
  // can become stale, so populated metadata must not suppress this refresh.
  const queued = result.map((_, index) => index).slice(0, MAX_DETAILS); let next = 0;
  await Promise.all(Array.from({length: Math.min(CONCURRENCY, queued.length)}, async () => {
    while (next < queued.length) {
      signal.throwIfAborted();
      const index = queued[next++]!, model = result[index]!;
      try {
        const response = await fetch('https://ollama.com/api/show', {method: 'POST', redirect: 'error', signal,
          headers: {'Content-Type': 'application/json', ...apiKey ? {Authorization: 'Bearer ' + apiKey} : {}},
          body: JSON.stringify({model: model.id})});
        const body = await json(response);
        const thinking = object(body) ? ollamaThinking(body.thinking) : undefined;
        if (thinking) result[index] = {...result[index]!, thinking};
        const info = object(body) && object(body.model_info) ? body.model_info : undefined;
        const architecture = info && Object.hasOwn(info, 'general.architecture') ? info['general.architecture'] : undefined;
        // The provider's architecture is an opaque JSON key, not an identifier or URL.
        const key = typeof architecture === 'string' && architecture.length > 0 && architecture.length <= 80
          ? architecture + '.context_length' : undefined;
        const value = info && key && Object.hasOwn(info, key) ? info[key] : undefined;
        // This exact cloud endpoint runs its advertised window. The directory
        // refresh must replace stale UI defaults, not treat them as a manual
        // server limit. Local/proxy endpoints remain excluded above.
        if (capacity(value)) result[index] = {...result[index]!, contextWindow: value};
        const features = object(body) && Object.hasOwn(body, 'capabilities') ? body.capabilities : undefined;
        // Missing/invalid metadata is not an explicit text-only declaration.
        // Capabilities are independent of the architecture/context fields.
        if (Array.isArray(features) && features.length > 0 && features.length <= 32
          && features.every(feature => typeof feature === 'string' && feature.length > 0 && feature.length <= 80 && !/[\x00-\x20]/.test(feature))) {
          result[index] = {...result[index]!, inputModalities: features.includes('vision') ? ['text', 'image'] : ['text']};
          imageCapabilitiesConfirmed.push(model.id);
        }
      } catch {
        // The official /models list remains useful when optional details fail.
        // The caller distinguishes its deadline from user cancellation.
        signal.throwIfAborted();
      }
    }
  }));
  signal.throwIfAborted();
  return {models: result, unconfirmed: result.filter(model => !capacity(model.contextWindow)).length,
    ...imageCapabilitiesConfirmed.length ? {imageCapabilitiesConfirmed} : {}};
}
