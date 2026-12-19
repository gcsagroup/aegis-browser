import type { Context } from '@deepseek-ai/cordis';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Config, PiAiAdapter, type ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai';
import { LlmError,isAgentLoopRequest, resolveImageAttachmentAccess, resolveRetryPolicy,type LlmFailure } from '@deepseek-ai/dsh-llm';
import { InMemoryCredentialStore, type Model, type Provider, type StreamOptions } from '@earendil-works/pi-ai';
import { stream, streamSimple } from '@earendil-works/pi-ai/api/openai-completions';
import type { CompanyModelRoute } from './company-model.ts';
import { encodeBrowserObservations } from './browser-observation-payload.ts';
import { withModelRequestPhase } from './model-request-diagnostics.ts';
import { budgetPayload, type BudgetObserver } from './token-budget.ts';
import { installWorkspaceWireBudget } from './workspace-wire-budget.ts';

/** Fixed unauthenticated company routes. Official adapter still owns conversion and stream parsing. */
export function installCompanyProviders(ctx: Context, routes: readonly (CompanyModelRoute & { provider: string })[],
  onBudgetFact?: BudgetObserver, watchWorkspaceBudget = false) {
  const budgetScope = new AsyncLocalStorage<{observer?:BudgetObserver;failure?:LlmFailure}>();
    ctx.inject(watchWorkspaceBudget?['llm', 'agents', 'tokenMeter']:['llm'], child => {
      child.on('llm/stream', (request, next) => {
        if(!routes.some(route=>route.provider===request.provider))return next();
        const observer = watchWorkspaceBudget&&isAgentLoopRequest(request) ? installWorkspaceWireBudget(child, request) : undefined;
        const source = next();
        return {async *[Symbol.asyncIterator](){
          const scope:{observer?:BudgetObserver;failure?:LlmFailure}={observer},iterator=source[Symbol.asyncIterator]();let done=false;
          try{while(true){
            const item=await budgetScope.run(scope,()=>iterator.next());if(item.done){done=true;return;}
            const chunk=item.value;
            // Pi stringifies onPayload errors. Restore only this invocation's
            // owned preflight failure; DSH still owns recovery and cancellation.
            if(chunk.type==='finish'&&chunk.reason.kind==='error'&&scope.failure&&!request.signal?.aborted)
              yield {...chunk,reason:{kind:'error' as const,failure:scope.failure}};
            else yield chunk;
          }}finally{if(!done)await budgetScope.run(scope,()=>iterator.return?.());}
        }};
      });
    });
  const profiles = new Map<string, ResolvedPiAiProviderProfile>();
  for (const route of routes) {
    const defaults = Config({ providers: { [route.provider]: { streamIdleTimeoutMs: 60_000, timeoutMs: 120_000 } } }).providers.get()[route.provider]!;
    const model: Model<'openai-completions'> = { id: route.model, name: route.name ?? route.model, provider: route.provider,
      api: 'openai-completions', baseUrl: route.baseURL, contextWindow: route.contextWindow, maxTokens: route.contextWindow,
      input: [...route.inputModalities ?? ['text', 'image']], reasoning: !!route.thinking,
      ...route.thinking ? { thinkingLevelMap: { medium: 'medium', minimal: null, low: null, high: null, xhigh: null, max: null } } : {},
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { maxTokensField: 'max_tokens', supportsDeveloperRole: false,
        ...route.thinking ? { supportsReasoningEffort: false, thinkingFormat: 'chat-template',
          chatTemplateKwargs: { enable_thinking: { $var: 'thinking.enabled' } } } : {} } };
    const counted = <T extends StreamOptions>(options: T): T => {
      const scope=budgetScope.getStore();if(scope)scope.failure=undefined;
      const workspaceObserver = scope?.observer;
      const observe = workspaceObserver && onBudgetFact ? (fact: Parameters<BudgetObserver>[0]) => {
        try { workspaceObserver(fact); } catch { /* A sizing hint cannot prevent the exact check. */ }
        return onBudgetFact(fact);
      } : workspaceObserver ?? onBudgetFact;
      return { ...options,onPayload: async (payload, current) => {
        const finalPayload=encodeBrowserObservations(await options?.onPayload?.(payload, current) ?? payload);
        try{return await withModelRequestPhase('token-count',()=>budgetPayload(finalPayload,route,Math.min(options?.maxTokens ?? model.maxTokens,model.maxTokens),options?.signal,observe));}
        catch(error){if(scope&&error instanceof LlmError)scope.failure=error.failure;throw error;}
      }};
    };
    const provider: Provider<'openai-completions'> = { id: route.provider, name: route.name ?? route.provider,
      auth: { apiKey: { name: 'Company endpoint', async resolve() { return { auth: { apiKey: 'local-no-auth' } }; } } },
      getModels: () => [model],
      stream: (model, context, options) => stream(model, context, counted(options ?? {})),
      streamSimple: (model, context, options) => streamSimple(model, context, counted(options ?? {})) };
    profiles.set(route.provider, { provider: route.provider, displayName: route.name ?? route.provider, baseURL: route.baseURL,
      timeoutMs: defaults.timeoutMs,
      streamIdleTimeoutMs: defaults.streamIdleTimeoutMs!, maxRequestImageBytes: defaults.maxRequestImageBytes!,
      maxRequestImages: defaults.maxRequestImages!, imageOffloadCountQuantum: Math.min(10, defaults.maxRequestImages!),
      requestImagePixelBudget: defaults.requestImagePixelBudget!, requestImageBudgetCount: defaults.requestImageBudgetCount ?? 20,
      ...defaults.requestImageMaxBytes === undefined ? {} : {maxImageBytes: defaults.requestImageMaxBytes},
      ...route.thinking ? { reasoning: 'off' } : {},
      headers: { Authorization: 'Bearer local-no-auth' },
      retryPolicy: resolveRetryPolicy({ mode: 'normal', maxRetries: 1 }, 'company-provider'),
      configuredMaxTokens: new Map(route.maxTokens === undefined ? [] : [[route.model, route.maxTokens]]), modelErrors: new Map(), piProvider: provider });
  }
  const adapter = new PiAiAdapter({ profiles: () => profiles, resolveApiKey: async () => 'local-no-auth',
    auth: { credentials: new InMemoryCredentialStore(), authContext: { async env() { return undefined; }, async fileExists() { return false; } } },
    prepareHeaders: (request, headers) => ctx.waterfall('llm-pi-ai/request-headers', request, headers, () => headers),
    resolveAttachments: () => ctx.get('attachments'),
    resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(attachments, path => ctx.get('fs')?.processPathFromHostPath(path), ref) });
  ctx.inject(['llm'], child => {
    child.effect(() => child.llm.registerAdapter(routes.map(route => route.provider), adapter));
  });
}
