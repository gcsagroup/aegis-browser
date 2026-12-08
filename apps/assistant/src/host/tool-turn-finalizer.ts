import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { createUserMessage, LlmError } from '@deepseek-ai/dsh-llm';
import type { ResolvedToolSet, ToolExecutor } from '@deepseek-ai/dsh-tools';
import { BROWSER_FINAL_TOOL_CALL } from '../browser/actions.ts';
import { DEFAULT_TOOL_STEP_BUDGET, type ToolBudgetSource } from '../tool-budget.ts';

export interface ToolTurnClosing {
  readonly turn: number;
  readonly step: number;
  readonly requestId?: string;
  readonly reason: 'budget' | 'stopped' | 'retired';
  readonly cause?: 'steps' | 'context';
}

interface FinalizerOptions {
  readonly limit?: number;
  readonly requestId: () => string | undefined;
  readonly closingSignal?: (requestId: string | undefined) => AbortSignal | undefined;
}

const noTools: ResolvedToolSet = { view: () => new Map(), dispose() {} };

/** Product policy around the official executor; DSH still owns the loop and its terminal events. */
export class ToolTurnFinalizer {
  readonly limit: number;
  private readonly steps = new Map<number, Set<number>>();
  private readonly recorded = new Set<number>();
  private latestTurn: number | undefined;
  private final: ToolTurnClosing | undefined;
  private releaseAbort: (() => void) | undefined;
  private preExecuteInstalled = false;
  private disposed = false;

  constructor(private readonly ctx: Context, private readonly agent: Agent, private readonly options: FinalizerOptions) {
    this.limit = options.limit ?? DEFAULT_TOOL_STEP_BUDGET;
    if (!Number.isSafeInteger(this.limit) || this.limit < 1) throw new Error('Invalid tool step budget');

    ctx.systemPrompt.context({ name: 'aegis.tool-turn-closing', order: 218, required: true, interpolate: false,
      text: () => {
        const final = this.final;
        if (!final) return '';
        const fact = final.reason === 'budget'
          ? final.cause === 'context' ? '本轮工具操作的上下文余量已不足。' : '本轮工具操作预算已用完。'
          : final.reason === 'stopped' ? '本轮工具操作已停止。' : '本轮工具执行已结束。';
        return fact + '请根据已有证据直接总结进度，说明仍未核实或未完成的部分，不再调用工具。';
      },
    });
    ctx.on('agent/inbox/inserted', ({ agent: owner, message }) => {
      if (owner === agent && this.final && message.source.kind === 'user') this.handOffSteering();
    });
    ctx.on('agent/pre-step', (step, next) => {
      const final = this.final;
      if (step.agent !== agent || !final || step.turn !== final.turn) return next();
      const users = step.messages.filter(message => message.source.kind === 'user');
      if (!users.length && step.step === final.step
        && (final.requestId === undefined || options.requestId() === final.requestId)) return next();
      // The official loop already claimed these messages before pre-step.
      for (const message of users) agent.send(message, 'next-turn', true);
      return Promise.resolve({ kind: 'reject' });
    }, { prepend: true });
    // Normal completion retires backend lifetimes before the official turn/end.
    ctx.on('agent/turn-stopping', ({ agent: owner, turn }) => {
      if (owner === agent && turn === this.final?.turn) this.detachAbort();
    }, { prepend: true });
    ctx.on('session/event', (session, event) => {
      if (session !== agent.session || event.type !== 'turn/end') return;
      const { turn } = event.data;
      this.steps.delete(turn);
      this.recorded.delete(turn);
      if (this.latestTurn === turn) this.latestTurn = undefined;
      if (this.final?.turn === turn) {
        this.detachAbort();
        this.final = undefined;
      }
    });
    ctx.effect(() => () => {
      this.disposed = true;
      this.detachAbort();
      this.final = undefined;
      this.steps.clear();
      this.recorded.clear();
      this.latestTurn = undefined;
    });
  }

  get closing(): ToolTurnClosing | undefined { return this.final; }

  getUsed(turn = this.latestTurn): number { return turn === undefined ? 0 : this.steps.get(turn)?.size ?? 0; }

  close(input: ToolTurnClosing & { readonly signal?: AbortSignal }): void {
    if (this.disposed || this.final && this.final.turn !== input.turn) return;
    // A simultaneous backend retirement must not erase an exhausted-budget fact.
    if (input.reason === 'budget' && !this.recorded.has(input.turn)) {
      const source: ToolBudgetSource = { kind: 'aegis-tool-budget', turn: input.turn,
        limit: this.limit, used: this.getUsed(input.turn),
        reason: input.cause === 'context' ? 'context-budget' : 'step-budget',
        ...input.requestId === undefined ? {} : { requestId: input.requestId } };
      const text = source.reason === 'context-budget' ? '本轮工具操作的上下文余量已不足。'
        : `本轮工具操作已达到步骤上限（已用 ${source.used}，上限 ${source.limit}）。`;
      this.agent.session.append('user/message', createUserMessage({ source,
        content: [{ type: 'text', text: text + '请根据已有证据直接总结进度，说明仍未核实或未完成的部分，不再调用工具。' }] }), { surfaceOp: 'append' });
      this.recorded.add(input.turn);
    }
    if (this.final) return;
    this.final = Object.freeze({ turn: input.turn, step: input.step, reason: input.reason,
      ...input.requestId === undefined ? {} : { requestId: input.requestId },
      ...input.cause === undefined ? {} : { cause: input.cause } });
    // The SDK batch signal belongs to the whole turn, not a single settled step.
    // Only budget closure also follows an owner's live workspace authority;
    // Native retirement deliberately keeps its independent readback available.
    const lifetime = input.reason === 'budget' ? this.options.closingSignal?.(input.requestId) : undefined;
    const signal = input.signal && lifetime ? AbortSignal.any([input.signal, lifetime]) : input.signal ?? lifetime;
    if (signal) {
      const revoke = () => this.agent.cancel({ kind: 'hook', reason: 'aegis-browser-final-answer-revoked' }, { keepInbox: true });
      if (signal.aborted) revoke();
      else {
        signal.addEventListener('abort', revoke, { once: true });
        this.releaseAbort = () => signal.removeEventListener('abort', revoke);
      }
    }
    // Steering may have arrived while the final tool batch was still in flight.
    this.handOffSteering();
  }

  wrap(delegate: ToolExecutor, rawExecutor: ToolExecutor): ToolExecutor {
    if (!this.preExecuteInstalled) {
      this.preExecuteInstalled = true;
      // Install after backend hooks; no frozen tool may reach probing or approval.
      this.ctx.on('tools/pre-execute', (exec, next) => {
        if (exec.agent === this.agent && this.final) return Promise.resolve({
          kind: 'deny' as const, reason: '本轮工具操作正在收尾，不能继续调用工具。',
        });
        return next();
      }, { prepend: true });
    }
    return {
      sections: delegate.sections,
      describe: tools => {
        // Native's description also captures eligibility for its one retired readback.
        const described = delegate.describe(tools);
        return this.final ? rawExecutor.describe([]) : described;
      },
      execute: async input => {
        const owned = input.agent === this.agent;
        if (owned && this.final && input.calls.length) {
          await rawExecutor.execute({ ...input, toolSet: noTools });
          throw new LlmError('模型在本轮工具操作收尾时仍请求了工具，未执行这些操作。', BROWSER_FINAL_TOOL_CALL);
        }
        const position = owned && input.calls.length ? input.log : undefined;
        if (position) {
          const counted = this.steps.get(position.turn) ?? new Set<number>();
          counted.add(position.step);
          this.steps.set(position.turn, counted);
          this.latestTurn = position.turn;
        }
        const settled = await delegate.execute(input);
        if (position && !this.disposed && !input.signal.aborted && !settled.concluded && this.getUsed(position.turn) >= this.limit) {
          this.close({ turn: position.turn, step: position.step + 1,
            requestId: this.options.requestId(), reason: 'budget', cause: 'steps', signal: input.signal });
        }
        return settled;
      },
    };
  }

  private detachAbort(): void {
    this.releaseAbort?.();
    this.releaseAbort = undefined;
  }

  private handOffSteering(): void {
    if (!this.final) return;
    const pending = this.agent.inbox.nextStep.filter(message => message.source.kind === 'user');
    if (!pending.length) return;
    this.agent.cancel({ kind: 'hook', reason: 'aegis-browser-final-answer-steered' }, { keepInbox: true });
    const moved = pending.filter(message => this.agent.inbox.remove(message.id));
    for (const message of moved) this.agent.send(message, 'next-turn', true);
  }
}
