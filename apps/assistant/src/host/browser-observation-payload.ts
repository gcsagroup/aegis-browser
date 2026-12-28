const observationTools = new Set(['browser_observe', 'browser_action', 'browser_press_enter',
  'browser_drag_and_drop', 'browser_set_checked', 'browser_select_option']);
const commonFlags = { in_viewport: true, is_disabled: false, drag_endpoint_candidate: true };
const observationReference = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f-]{36}$/u.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function encodeSnapshot(snapshot: unknown) {
  if (!record(snapshot) || snapshot.status !== 'observed' || snapshot.inputStopped !== true
    || snapshot.observationScope !== 'viewport-with-unknown-geometry-and-ancestors'
    || !observationReference(snapshot.ref) || !observationReference(snapshot.documentId)
    || typeof snapshot.sourceId !== 'string' || typeof snapshot.url !== 'string'
    || Object.hasOwn(snapshot, 'nodeDefaults') || Object.hasOwn(snapshot, 'nodeDefaultsNote')
    || !Array.isArray(snapshot.nodes) || snapshot.nodes.length < 16 || snapshot.nodes.length > 512) return;
  const nodes: unknown[] = snapshot.nodes;
  if (!nodes.every(record) || !nodes.every(node => Number.isSafeInteger(node.node_id) && Number(node.node_id) > 0)) return;

  const defaults = Object.entries(commonFlags).filter(([key, value]) =>
    nodes.every(node => !Object.hasOwn(node, key) || typeof node[key] === 'boolean')
    && nodes.filter(node => node[key] === value).length * 3 > nodes.length * 2);
  if (!defaults.length) return;
  const { nodes: _nodes, ...metadata } = snapshot;
  return { ...metadata, nodeDefaults: Object.fromEntries(defaults),
    nodeDefaultsNote: '只对 nodeDefaults 列出的节点属性，省略取默认值，显式 null 表示原观察未提供。显式 true 或 false 沿用原义。其他属性不受影响。',
    nodes: nodes.map(node => {
      const encoded = { ...node };
      for (const [key, value] of defaults) {
        if (!Object.hasOwn(node, key)) encoded[key] = null;
        else if (node[key] === value) delete encoded[key];
      }
      return encoded;
    }) };
}

function encodeResult(content: string): string | undefined {
  if (content.length > 256_000) return;
  let result: unknown;
  try { result = JSON.parse(content); } catch { return; }
  if (!record(result)) return;
  if (Object.hasOwn(result, 'approvalOutcome') && result.approvalOutcome !== 'allowed-once'
    || Object.hasOwn(result, 'submissionDispatch') && result.submissionDispatch !== 'attempted') return;
  const nested = Object.hasOwn(result, 'nextObservation');
  if (nested) {
    const settled = result.inputStopped === true && (result.status === 'applied' || result.status === 'not-applied');
    const stopCompatible = !Object.hasOwn(result, 'inputStopped') || result.inputStopped === true;
    const rejectedBeforeDispatch = stopCompatible && result.operationDispatched === false
      && (result.status === 'invalid-target' || result.status === 'observation-required');
    if (!settled && !rejectedBeforeDispatch) return;
  }
  const snapshot = encodeSnapshot(nested ? result.nextObservation : result);
  if (!snapshot) return;
  try {
    const encoded = JSON.stringify(nested ? { ...result, nextObservation: snapshot } : snapshot);
    if (Buffer.byteLength(encoded) < Buffer.byteLength(content)) return encoded;
  } catch {
    // Preserve the original wire string when the optional encoding cannot represent it safely.
  }
}

/** Lossless representation of trusted CU replies at the official company request boundary.
 * The caller, DSH session and Native continue to use their original events. */
export function encodeBrowserObservations(payload: unknown): unknown {
  if (!record(payload) || !Array.isArray(payload.messages)) return payload;
  const messages: unknown[] = payload.messages;
  const calls = new Map<string, string | null>();
  const replies = new Map<string, Record<string, unknown> | null>();
  const activeCalls = new Set<string>();
  for (const row of messages) {
    if (record(row) && row.role === 'tool') {
      const id = row.tool_call_id;
      if (typeof id === 'string' && id) {
        replies.set(id, !replies.has(id) && activeCalls.has(id) ? row : null);
      }
      continue;
    }
    activeCalls.clear();
    if (!record(row) || row.role !== 'assistant' || !Array.isArray(row.tool_calls)) continue;
    for (const call of row.tool_calls as unknown[]) {
      if (!record(call) || typeof call.id !== 'string' || !call.id) continue;
      const name = call.type === 'function' && record(call.function) && typeof call.function.name === 'string'
        ? call.function.name : null;
      calls.set(call.id, calls.has(call.id) ? null : name);
      activeCalls.add(call.id);
    }
  }

  let encodedMessages: unknown[] | undefined;
  for (const [index, row] of messages.entries()) {
    if (!record(row) || row.role !== 'tool' || typeof row.tool_call_id !== 'string'
      || replies.get(row.tool_call_id) !== row || typeof row.content !== 'string') continue;
    const name = calls.get(row.tool_call_id);
    if (!name || !observationTools.has(name)) continue;
    const content = encodeResult(row.content);
    if (content !== undefined) (encodedMessages ??= messages.slice())[index] = { ...row, content };
  }
  return encodedMessages ? { ...payload, messages: encodedMessages } : payload;
}
