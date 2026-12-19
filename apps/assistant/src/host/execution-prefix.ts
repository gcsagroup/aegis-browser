// Request-only projection. DSH owns the canonical header, replay and receipts.
// Never infer a boundary from prose in a page, model answer or tool result.
const row = (x:unknown):x is Record<string,unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
function beforeLastGroup(messages:unknown[]) {
  let i = messages.length - 1;
  const replies = new Set<string>();
  for (; i > 0; --i) {
    const m = messages.at(i);
    if (!row(m)) return;
    if (m.role === 'user' && !replies.size) return i;
    if (m.role === 'assistant' && replies.size && Array.isArray(m.tool_calls)
      && m.tool_calls.length === replies.size && m.tool_calls.every(c=>row(c) && typeof c.id==='string' && replies.delete(c.id))) return i;
    if (m.role !== 'tool' || typeof m.tool_call_id !== 'string' || !m.tool_call_id || replies.has(m.tool_call_id)) return;
    replies.add(m.tool_call_id);
  }
}

export function positionExecutionEvidence(route:unknown,header:unknown,payload:unknown):unknown {
  // Mid-conversation system messages require an endpoint that actually reads them.
  if (!row(route) || route.api !== 'openai-completions' || route.baseUrl !== 'https://ollama.com/v1'
    || (route.id !== 'deepseek-v4.1-flash:1017' && route.id !== 'deepseek-v4.1-flash:1214')
    || !row(header) || header.role !== 'system'
    || !row(header.source) || header.source.kind !== 'system-prompt' || !Array.isArray(header.source.sections)
    || !Array.isArray(header.content) || !row(payload) || !Array.isArray(payload.messages)) return payload;
  const sections = header.source.sections.filter(s=>row(s) && s.name === 'aegis.workspace-open-evidence' && s.state === 'active');
  const index = sections[0]?.contentIndex;
  if (sections.length !== 1 || !Number.isSafeInteger(index) || index < 0) return payload;
  const blocks = header.content;
  const messages:unknown[] = payload.messages;
  const first = messages[0], at = beforeLastGroup(messages);
  if (!at || at < 2 || !row(first) || first.role !== 'system' || !blocks.every(b=>row(b) && b.type === 'text' && typeof b.text === 'string')
    || messages.slice(1).some(m=>row(m) && (m.role==='system' || m.role==='developer'))) return payload;
  const parts:string[] = blocks.map(b=>b.text);
  const evidence = parts.at(index);
  const stable = parts.filter((_,i)=>i!==index).join('\n\n').trim();
  if (!stable || !evidence || first.content !== parts.join('\n\n').trim()) return payload;
  // Keep the original role and a single snapshot. Never split a tool batch or
  // append an extra speaker after the latest receipt / human intervention.
  return {...payload,messages:[{...first,content:stable},...messages.slice(1,at),
    {role:'system',content:evidence},...messages.slice(at)]};
}
