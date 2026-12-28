import {uiText} from './ui-locale.ts';

// Older generated task commands remain recognizable in persisted history; display only.
const LEGACY_TASK_CONTINUATION_PROMPT = '继续刚才未完成的任务，请先核对当前状态再继续。';

/** The visible button command is durable model input, not a second executor. */
export function continuationPrompt(intent:'pending'|'task',cause:'user-stop'|'error'|'ended'):string{
  if(intent==='task')return '继续刚才未完成的任务。';
  const previous=cause==='user-stop'?'上一轮已由我停止。':cause==='error'?'上一轮因错误结束。':'上一轮已经结束。';
  return '继续处理已接收的待处理消息。'+previous
    +'本次只处理这些消息，不自动续做上一轮未完成的任务。只有新消息明确要求时才继续旧任务；新消息需要的新操作可以正常执行。'
    +'若新消息依赖尚未取得的旧结果，先说明缺失或询问，不自行补做。请先核对当前状态，已有操作不要重复执行；结果未知时先核实。';
}

/** Display a known explicit command without exposing its model-facing guidance.
 * Exact generated values only: ordinary user prose is never prefix-filtered. */
export function continuationLabel(text: string): string|undefined {
  if (text === LEGACY_TASK_CONTINUATION_PROMPT) return uiText('continuation.task');
  for (const intent of ['pending', 'task'] as const) for (const cause of ['user-stop', 'error', 'ended'] as const) {
    if (text === continuationPrompt(intent, cause)) return uiText(intent === 'pending' ? 'continuation.pending' : 'continuation.task');
  }
  return undefined;
}
