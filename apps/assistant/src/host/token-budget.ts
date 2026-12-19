import { LlmError } from '@deepseek-ai/dsh-llm';

// Retain the fixed SDK's existing reserve; this is space, not an output cap.
const CONTEXT_RESERVE = 4096;
const failure = () => LlmError.fromFailure({message: '无法核对完整输入的 Token 数，本次未发送生成请求，请稍后重试。', code: 'TOKEN_COUNT_UNAVAILABLE'});
const integer = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;

export const BUDGET_STAGES = ['payload', 'before-counter', 'fetch', 'status', 'decode', 'validate', 'post-count', 'budget'] as const;
export const BUDGET_OUTCOMES = ['allowed', 'blocked', 'failed', 'aborted'] as const;
export interface BudgetFact {
  readonly outcome: typeof BUDGET_OUTCOMES[number];
  readonly stage: typeof BUDGET_STAGES[number];
  readonly time: number;
  readonly elapsedMs: number;
  readonly counterMs: number | null;
  readonly count: number | null;
  readonly serverMax: number | null;
  readonly routeWindow: number | null;
  readonly effectiveWindow: number | null;
  readonly ceiling: number | null;
  readonly reserve: number;
  readonly room: number | null;
  readonly requestedMaxTokens: number | null;
  readonly allowedMaxTokens: number | null;
  readonly httpStatus: number | null;
  readonly externalAborted: boolean;
  readonly counterAborted: boolean;
}
export type BudgetObserver = (fact: Readonly<BudgetFact>) => void | Promise<void>;

function notify(observer: BudgetObserver, fact: BudgetFact): void {
  try {
    const pending = observer(Object.freeze(fact));
    if (pending) void Promise.resolve(pending).catch(() => {});
  } catch { /* Optional diagnostics cannot participate in execution. */ }
}

export function remainingOutput(window: number, input: number, ceiling: number, reserve = CONTEXT_RESERVE): number {
  if (![window, input, ceiling, reserve].every(integer) || window < 1 || ceiling < 1) throw failure();
  const room = window - input - reserve;
  // Pi's public onPayload boundary retains the message, not custom error properties.
  // Keep the SDK's recognized code in the message so its normal overflow handling survives.
  if (room < 1) throw new LlmError('CONTEXT_WINDOW_EXCEEDED: 当前对话已没有足够的生成空间，请缩短输入或发起新对话。', 'CONTEXT_WINDOW_EXCEEDED');
  return Math.min(ceiling, room);
}

/** Called on the final, official SDK payload, after history/images/tools/template conversion. */
export async function budgetPayload(payload: unknown, route: { baseURL: string; model: string; contextWindow: number },
  ceiling: number, signal?: AbortSignal, observe?: BudgetObserver): Promise<unknown> {
  // No diagnostic fact/state or clock reads on the default path.
  const diagnostic = observe ? { started: performance.now(), counterStarted: null as number | null,
    stage: 'payload' as BudgetFact['stage'], count: null as number | null, serverMax: null as number | null,
    effectiveWindow: null as number | null, requestedMaxTokens: null as number | null, httpStatus: null as number | null } : undefined;
  let active: AbortSignal | undefined;
  const report = (outcome: BudgetFact['outcome'], allowedMaxTokens: number | null = null) => {
    if (!observe || !diagnostic) return;
    const now = performance.now();
    notify(observe, { outcome, stage: diagnostic.stage, time: Date.now(), elapsedMs: Math.round(now - diagnostic.started),
      counterMs: diagnostic.counterStarted === null ? null : Math.round(now - diagnostic.counterStarted),
      count: diagnostic.count, serverMax: diagnostic.serverMax, routeWindow: integer(route.contextWindow) ? route.contextWindow : null,
      effectiveWindow: diagnostic.effectiveWindow, ceiling: integer(ceiling) ? ceiling : null, reserve: CONTEXT_RESERVE,
      room: diagnostic.effectiveWindow === null || diagnostic.count === null ? null : diagnostic.effectiveWindow - diagnostic.count - CONTEXT_RESERVE,
      requestedMaxTokens: diagnostic.requestedMaxTokens, allowedMaxTokens, httpStatus: diagnostic.httpStatus,
      externalAborted: signal?.aborted === true, counterAborted: active?.aborted === true });
  };
  try {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw failure();
    let body = payload as Record<string, unknown>;
    if (body.model !== route.model || !Array.isArray(body.messages)) throw failure();
    // The SDK can emit an empty catalog after tool history. The company gateway
    // requires omission, and the counter must see the same catalog as generation.
    if (Array.isArray(body.tools) && body.tools.length === 0) {
      body = { ...body };
      delete body.tools;
      delete body.tool_choice;
      delete body.parallel_tool_calls;
    }
    if (diagnostic) { diagnostic.requestedMaxTokens = integer(body.max_tokens) ? body.max_tokens : null; diagnostic.stage = 'before-counter'; }
    active = AbortSignal.any([AbortSignal.timeout(15_000), ...signal ? [signal] : []]);
    active.throwIfAborted();
    let count: number, window: number;
    try {
      if (diagnostic) { diagnostic.stage = 'fetch'; diagnostic.counterStarted = performance.now(); }
      // vLLM's counter is beside its /v1 API. A reverse proxy may prefix both;
      // origin-root resolution would silently discard that deployment prefix.
      // Non-/v1 legacy routes keep their existing origin-root counter contract.
      const counter = new URL(route.baseURL);
      counter.pathname = /\/v1\/*$/.test(counter.pathname) ? counter.pathname.replace(/\/v1\/*$/, '/tokenize') : '/tokenize';
      counter.search = ''; counter.hash = '';
      const response = await fetch(counter, { method: 'POST', redirect: 'manual', signal: active,
        headers: { 'content-type': 'application/json', authorization: 'Bearer local-no-auth' },
        body: JSON.stringify({ model: body.model, messages: body.messages, ...body.tools !== undefined ? { tools: body.tools } : {},
          ...body.chat_template_kwargs !== undefined ? { chat_template_kwargs: body.chat_template_kwargs } : {},
          add_generation_prompt: true, add_special_tokens: false }) });
      if (diagnostic) { diagnostic.stage = 'status'; diagnostic.httpStatus = response.status; }
      if (!response.ok) {
        await response.body?.cancel();
        const code=response.status===401||response.status===403?'AUTH':response.status===429?'RATE_LIMIT':response.status>=500?'SERVER':'TOKEN_COUNT_UNAVAILABLE';
        const retryAfter=response.headers.get('retry-after');
        const delay=retryAfter&&/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:retryAfter?Date.parse(retryAfter)-Date.now():NaN;
        throw LlmError.fromFailure({message:code==='AUTH'?'输入计数服务拒绝了访问，本次未发送生成请求，请检查服务配置。'
          :code==='RATE_LIMIT'?'输入计数服务暂时限流，本次未发送生成请求。'
          :code==='SERVER'?'输入计数服务暂时不可用，本次未发送生成请求。'
          :'无法核对完整输入的 Token 数，本次未发送生成请求，请检查计数服务。',code,
          status:response.status,...Number.isSafeInteger(delay)&&delay>0?{providerRetryAfterMs:delay}:{}});
      }
      if (diagnostic) diagnostic.stage = 'decode';
      const value: unknown = await response.json();
      if (diagnostic) diagnostic.stage = 'validate';
      if (!value || typeof value !== 'object' || !('count' in value) || !integer(value.count)
        || !('max_model_len' in value) || !integer(value.max_model_len) || value.max_model_len < 1) throw failure();
      count = value.count; window = Math.min(route.contextWindow, value.max_model_len);
      if (diagnostic) { diagnostic.count = count; diagnostic.serverMax = value.max_model_len; diagnostic.effectiveWindow = integer(window) ? window : null; }
    } catch (error) {
      signal?.throwIfAborted();
      if(active.aborted)throw new LlmError('核对输入 Token 数超时，本次未发送生成请求。','TIMEOUT');
      if(error instanceof LlmError)throw error;
      if(error instanceof SyntaxError)throw failure();
      throw new LlmError('输入计数服务连接中断，本次未发送生成请求。','TRANSPORT');
    }
    if (diagnostic) diagnostic.stage = 'post-count';
    active.throwIfAborted();
    if (diagnostic) diagnostic.stage = 'budget';
    const allowed = remainingOutput(window, count, ceiling);
    report('allowed', allowed);
    return { ...body, max_tokens: allowed };
  } catch (error) {
    report(signal?.aborted || active?.aborted ? 'aborted'
      : error instanceof LlmError && error.failure.code === 'CONTEXT_WINDOW_EXCEEDED' ? 'blocked' : 'failed');
    throw error;
  }
}
