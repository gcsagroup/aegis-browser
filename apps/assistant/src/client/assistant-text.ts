/** Display parts of one official message. Ordinals count empty blocks too. */
export interface AssistantText {
  key: string; text: string; step?: number; part?: number; textIndex?: number; messageKey?: string;
}
export function assistantTextParts(blocks: readonly {type: string; text?: string}[], key: string, step: number,
  knownPositions = true): AssistantText[] {
  let textIndex = 0;
  return blocks.flatMap((block, part) => {
    if (block.type !== 'text') return [];
    const ordinal = textIndex++;
    return block.text ? [{key: ordinal ? `${key}:text:${ordinal}` : key, text: block.text, step,
      textIndex: ordinal, messageKey: key, ...knownPositions ? {part} : {}}] : [];
  });
}
/** Preserve the old plain-text copy/export contract: concatenate within a
 * message, blank lines only between different messages. */
export function assistantText(answers: readonly AssistantText[]): string {
  const messages: {key: string; text: string}[] = [];
  for (const answer of answers) {
    const key = answer.messageKey ?? answer.key, last = messages.at(-1);
    if (last?.key === key) last.text += answer.text;
    else messages.push({key, text: answer.text});
  }
  return messages.filter(message => message.text.trim()).map(message => message.text).join('\n\n');
}
