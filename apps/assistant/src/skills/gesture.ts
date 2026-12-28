import type { UserMessage } from '@deepseek-ai/dsh-llm';
import { quotedQuestion } from '../browser/selection.ts';

/** Only a leading command in the actual question expresses a user invocation. */
export function invokedSkillNames(messages: readonly UserMessage[]): string[] {
  return [...new Set(messages.flatMap(message => {
    if (message.source.kind !== 'user') return [];
    const text = message.content.find(block => block.type === 'text');
    if (text?.type !== 'text') return [];
    const match = /^\s*\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/.exec(quotedQuestion(text.text).question);
    return match ? [match[1]!] : [];
  }))];
}
