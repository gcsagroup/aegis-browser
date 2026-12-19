/** Read-only diagnostic projection of an official committed log. Never a restore
 * format or a replacement store. Privacy follows semantic paths, not a regex
 * that treats every number, ID, URL or nested `name` as equally trustworthy.
 * References: https://opentelemetry.io/docs/security/handling-sensitive-data/
 * https://code.visualstudio.com/docs/agents/agent-troubleshooting/chat-debug-view
 */
import { FILE_LIMITS } from '../files/formats.ts';
import { NATIVE_ACTION_VERSION, BROWSER_ACTION_TOOLS } from '../browser/actions.ts';
import {isWorkspaceOpenCall,readWorkspaceOpenResult} from '../browser/workspace-open-result.ts';
type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as ObjectValue : {};
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const kinds = new Set(['completed', 'aborted', 'error', 'blocked', 'max-tokens', 'interrupted', 'forked',
  'user', 'hook', 'disposed', 'legacy', 'stop', 'length', 'tool-calls', 'timeout', 'initial', 'resume', 'change', 'series',
  'text', 'reasoning', 'tool-call', 'image', 'file', 'system', 'assistant', 'tool', 'developer',
  'skill-invocation', 'instructions', 'working-directory', 'aegis-browser-interruption', 'model', 'system-prompt']);
const codes = new Set(['AUTH', 'INVALID_CREDENTIAL', 'MISSING_CREDENTIAL', 'RATE_LIMIT', 'SERVER', 'TRANSPORT', 'TIMEOUT', 'ABORTED', 'UNKNOWN', 'NO_ADAPTER',
  'CONTEXT_WINDOW_EXCEEDED', 'OUTPUT_LIMIT_REACHED', 'IMAGE_OFFLOAD_REQUIRED', 'TOOL_ACTIVATION_FAILED',
  'TOOL_NOT_FOUND', 'INVALID_ARGUMENTS', 'INVALID_TOOL_ARGUMENTS', 'ENOENT', 'EACCES', 'EPERM', 'ENOSPC', 'ECONNRESET',
  'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNKNOWN_TOOL',
  ...['UNAVAILABLE', 'INVALID_REQUEST', 'CANCELED', 'TIMEOUT', 'AUTHENTICATION', 'RATE_LIMIT', 'QUOTA', 'NETWORK', 'HTTP',
    'INVALID_RESPONSE', 'RESPONSE_TOO_LARGE', 'FAILED'].map(code => `AEGIS_SEARCH_${code}`)]);
const hooks = new Set(['aegis-browser-executor-retired', 'aegis-browser-interruption']);
const tools = new Set(['skill', 'web_search', 'find_in_page', 'read_page', 'read_history_source', 'read_document', 'read_image', 'research_documents', 'create_file',
  'browser_workspace',...BROWSER_ACTION_TOOLS]);
const events = new Set(['turn/start', 'turn/end', 'step/start', 'step/end', 'user/message', 'developer/message', 'system/message',
  'assistant/message', 'assistant/attempt', 'tool/call', 'tool/result', 'request/header', 'request/context', 'model/selection',
  'working-directory/change', 'session/end-seed', 'image/offload', 'agent/inbox/spliced', 'llm/retry', 'llm/retry-started',
  'compaction/start', 'compaction/end', 'compaction/summary', 'compaction/prune']);
const tokenKeys = ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens'] as const;
const configNumbers = ['maxTokens', 'temperature', 'topP', 'topK', 'presencePenalty', 'frequencyPenalty', 'seed', 'contextWindow'] as const;
const argumentNames = new Set(['source_id', 'sourceId', 'ref', 'node_id', 'nodeId', 'action', 'operation', 'direction', 'amount', 'offset',
  'limit', 'start', 'end', 'anchor', 'section', 'query', 'question', 'text', 'value', 'name', 'format', 'content', 'file_handle', 'image_id', 'cursor', 'tab_id', 'checked']);
const safeOperations = new Set(['open', 'observe', 'click', 'fill', 'press-enter', 'scroll', 'select', 'switch', 'list', 'read', 'find', 'structure',
  'up', 'down', 'left', 'right', 'txt', 'md', 'csv', 'json', 'html', 'pdf', 'docx', 'xlsx', 'pptx']);
const resultStates = new Set(['observed', 'applied', 'not-applied', 'unknown', 'document-changed', 'observation-required', 'invalid-target',
  'ready', 'partial', 'truncated', 'failed', 'unavailable', 'listed', 'ok', 'complete', 'not-found', 'empty', 'unsupported', 'extracted', 'no-text',
  'verified', 'state-mismatch', 'verification-unavailable', 'requires-user', 'enter-not-sent', 'submission-unavailable',
  'completed', 'pending', 'stopped']);

function numbers(value: unknown, keys: readonly string[]): ObjectValue {
  const row = object(value), out: ObjectValue = {};
  for (const key of keys) { const n = number(row[key]); if (n !== undefined) out[key] = n; }
  return out;
}
const choice = (value: unknown, allowed: ReadonlySet<string>) => typeof value === 'string' && allowed.has(value) ? value : 'unknown';

export function diagnosticLog(canonical: string): string {
  const rows = canonical.trim().split('\n').map(line => JSON.parse(line) as ObjectValue), header = rows.shift();
  if (header?.type !== 'session' || header.version !== 4) throw new Error('Unsupported diagnostic source format');
  const aliases = new Map<string, string>();
  const callTools = new Map<string, {name:string|undefined;open:boolean}>(); // Read-only scoped join, never execution state.
  const callKey = (scope: ObjectValue, callId: unknown) => typeof callId === 'string' && Number.isSafeInteger(scope.turn) && Number.isSafeInteger(scope.step)
    ? JSON.stringify([scope.turn, scope.step, callId]) : undefined;
  const id = (value: unknown, officialRandom = false): string | undefined => {
    if (typeof value !== 'string' || !value) return;
    // Official random IDs remain useful for cross-log correlation. Model or
    // provider supplied IDs have no such admission contract; alias those.
    if (officialRandom && /^(?:session-)?[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(value)) return value;
    let alias = aliases.get(value); if (!alias) { alias = `ref-${aliases.size + 1}`; aliases.set(value, alias); } return alias;
  };
  const failure = (value: unknown) => {
    const row = object(value);
    return { code: choice(row.code, codes),
      ...typeof row.code === 'string' && !codes.has(row.code) ? { codeAlias: id(row.code) } : {},
      ...typeof row.status === 'number' && Number.isInteger(row.status) && row.status >= 100 && row.status <= 599 ? { status: row.status } : {},
      ...typeof row.providerRetryAfterMs === 'number' && row.providerRetryAfterMs >= 0 && row.providerRetryAfterMs <= 86400000 ? { providerRetryAfterMs: row.providerRetryAfterMs } : {},
      ...typeof row.offloadImages === 'number' && Number.isInteger(row.offloadImages) && row.offloadImages >= 0 && row.offloadImages <= 1024 ? { offloadImages: row.offloadImages } : {},
      ...typeof row.requestId === 'string' ? { requestId: id(row.requestId) } : {}, messageOmitted: typeof row.message === 'string' };
  };
  const reason = (value: unknown): ObjectValue => {
    if (typeof value === 'string') return { kind: choice(value, kinds), hook: hooks.has(value) ? value : undefined };
    const row = object(value);
    return { kind: choice(row.kind, kinds), ...row.error === undefined ? {} : { error: failure(row.error) },
      ...row.reason === undefined ? {} : { cause: typeof row.reason === 'string'
        ? { hook: hooks.has(row.reason) ? row.reason : 'unknown' }
        : { kind: choice(object(row.reason).kind, kinds), hook: hooks.has(String(object(row.reason).reason)) ? object(row.reason).reason : undefined } } };
  };
  const blocks = (value: unknown) => Array.isArray(value) ? value.map(block => {
    const row = object(block), attachment = object(row.attachment);
    return { type: choice(row.type, kinds), ...typeof row.text === 'string' ? { characters: row.text.length } : {},
      ...row.type === 'tool-call' ? { id: id(row.id), name: tools.has(String(row.name)) ? row.name : id(row.name), argumentsOmitted: true } : {},
      ...['file', 'image'].includes(String(row.type)) ? { attachment: { ...numbers(attachment, ['bytes', 'width', 'height']), contentOmitted: true } } : {} };
  }) : [];
  const resultFacts = (content: unknown, toolName?: string) => {
    if (!Array.isArray(content) || !toolName || !tools.has(toolName) || toolName==='browser_workspace') return [];
    return content.flatMap(block => {
      const text = object(block).text; if (typeof text !== 'string' || text.length > 128000) return [];
      let result: ObjectValue; try { result = object(JSON.parse(text)); } catch { return []; }
      const out: ObjectValue = {};
      if (['read_page', 'find_in_page', 'read_document', 'read_history_source'].includes(toolName)) {
        for (const key of ['offset', 'endOffset', 'totalLength', 'totalMatches', 'nextOffset']) {
          const value = number(result[key]);
          if (value !== undefined && Number.isSafeInteger(value) && value >= 0 && value <= FILE_LIMITS.extractedCharacters) out[key] = value;
        }
      }
      if (['read_document', 'create_file'].includes(toolName)) {
        const bytes = number(result.bytes);
        if (bytes !== undefined && Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= FILE_LIMITS.bytes) out.bytes = bytes;
      }
      if (['read_page', 'find_in_page'].includes(toolName)) {
        const view = object(result.view), facts: ObjectValue = {};
        for (const key of ['totalBytes', 'offset', 'endOffset', 'nextOffset', 'nextSectionIndex', 'matchCount']) {
          const value = number(view[key]);
          if (value !== undefined && Number.isSafeInteger(value) && value >= 0 && value <= 4 * FILE_LIMITS.extractedCharacters) facts[key] = value;
          else if (view[key] === null) facts[key] = null;
        }
        if (view.status !== undefined) facts.status = choice(view.status, resultStates);
        for (const key of ['scanTruncated', 'headingPreviewsTruncated']) if (typeof view[key] === 'boolean') facts[key] = view[key];
        if (Object.keys(facts).length) out.view = facts;
      }
      if (toolName === 'read_document') {
        for (const key of ['total_characters', 'end_offset', 'next_offset']) {
          const value = number(result[key]);
          if (value !== undefined && Number.isSafeInteger(value) && value >= 0 && value <= FILE_LIMITS.extractedCharacters) out[key] = value;
          else if (result[key] === null) out[key] = null;
        }
        if (result.extractionStatus !== undefined) out.extractionStatus = choice(result.extractionStatus, resultStates);
        for (const key of ['files', 'sections', 'matches']) if (Array.isArray(result[key])) out[`${key}Count`] = (result[key] as unknown[]).length;
      }
      if (BROWSER_ACTION_TOOLS.has(toolName)) {
        if (Array.isArray(result.nodes)) out.nodes = result.nodes.map(node => {
          const n = object(node), facts: ObjectValue = {};
          for (const key of ['node_id', 'form_control_type']) {
            const value = number(n[key]); if (value !== undefined && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647) facts[key] = value;
          }
          for (const key of ['in_viewport', 'is_checked', 'is_disabled', 'is_sensitive_control', 'field_value_incomplete', 'options_incomplete'])
            if (typeof n[key] === 'boolean') facts[key] = n[key];
          if (n.is_sensitive_control !== true && typeof n.field_value === 'string') facts.fieldValueCharacters = n.field_value.length;
          if (Array.isArray(n.select_options)) facts.optionCount = n.select_options.length;
          return facts;
        });
        if (typeof object(result.view).active === 'boolean') out.viewActive = object(result.view).active;
      }
      if (toolName === 'browser_set_checked') {
        // Fixed control-state facts only. No labels, form values or source URL.
        const facts = result.checkedOperation === undefined ? result : object(result.checkedOperation);
        const node = number(facts.node_id);
        if (node !== undefined && Number.isSafeInteger(node) && node > 0 && node <= 2147483647) out.node_id = node;
        for (const key of ['desired_checked', 'before_checked', 'after_checked'])
          if (typeof facts[key] === 'boolean') out[key] = facts[key];
        if (facts.after_checked === null) out.after_checked = null;
        if (facts.action === 'none' || facts.action === 'clicked-once') out.action = facts.action;
        if (facts.verification === 'not-performed') out.verification = facts.verification;
      }
      if (result.status !== undefined) out.status = choice(result.status, resultStates);
      for (const key of ['truncated', 'inputStopped', 'retired', 'hasMore', 'complete']) if (typeof result[key] === 'boolean') out[key] = result[key];
      // Only fixed, protocol-owned result fields. Never copy nodes, field values,
      // selected option text, URLs, headers or arbitrary nested tool metadata.
      if (result.failureCode === 'kSelectNoSuchOption' || result.failureCode === 'kSelectOptionDisabled') out.failureCode = result.failureCode;
      else if (result.failureCode !== undefined) out.failureCode = 'other-native-failure';
      return Object.keys(out).length ? [out] : [];
    });
  };
  const message = (value: unknown, scope: ObjectValue = {}) => {
    const row = object(value), source = object(row.source);
    const key = row.role === 'tool' && source.kind === 'tool' && source.callId === row.toolCallId ? callKey(scope, row.toolCallId) : undefined;
    const call = key ? callTools.get(key) : undefined,toolName=call?.name;
    if (key) callTools.delete(key); // A later/reused provider ID cannot inherit this schema.
    let facts:ObjectValue[]=[];
    if(row.isError!==true){
      if(call?.open){
        const opened=readWorkspaceOpenResult(row.content,scope.meta);
        if(opened)facts=[{operation:'open',dispatch:opened.dispatch,
          navigationStatus:opened.navigation.status,presentationStatus:opened.presentation.status}];
      }else facts=resultFacts(row.content,toolName);
    }
    return { id: id(row.id, true), role: choice(row.role, kinds),
      ...row.source === undefined ? {} : { source: { kind: choice(source.kind, kinds), rpcId: id(source.rpcId, true), callId: id(source.callId),
        ...source.provider === undefined ? {} : { provider: id(source.provider) }, ...source.model === undefined ? {} : { model: id(source.model) } } },
      ...typeof row.isError === 'boolean' ? { isError: row.isError } : {},
      ...row.toolCallId === undefined ? {} : { toolCallId: id(row.toolCallId) },
      ...toolName ? { toolName } : {},
      content: blocks(row.content), ...row.role === 'tool' ? { facts,
        factsScope: row.isError === true ? 'tool-error-body-omitted' : !toolName ? 'unrecognized-tool' : Array.isArray(row.content) && row.content.some(part => typeof object(part).text === 'string' && String(object(part).text).length > 128000)
          ? 'partial-size-limit' : 'selected-protocol-fields' } : {} };
  };
  const stream = (value: unknown) => Array.isArray(value) ? value.map(record => {
    const row = object(record);
    const parts = row.texts ?? row.args;
    if (['text-chunks', 'reasoning-chunks', 'tool-call-chunks'].includes(String(row.type))) return {
      type: row.type, ...numbers(row, ['time0', 'index']),
      dt: Array.isArray(row.dt) ? row.dt.map(number) : [],
      characters: Array.isArray(parts) ? parts.map(text => typeof text === 'string' ? text.length : 0) : [],
      ...row.type === 'tool-call-chunks' ? { id: id(row.id), name: tools.has(String(row.name)) ? row.name : id(row.name) } : {} };
    const chunk = object(row.chunk), block = object(chunk.block);
    const type = ['block-start', 'block-end', 'finish', 'error', 'usage', 'provider-metadata'].includes(String(chunk.type)) ? chunk.type : 'unknown';
    return { type: 'chunk', ...numbers(row, ['time']), chunk: { type, ...numbers(chunk, ['index']),
      ...chunk.blockType === undefined ? {} : { blockType: choice(chunk.blockType, kinds) },
      ...chunk.block === undefined ? {} : { block: blocks([block])[0] },
      ...chunk.usage === undefined ? {} : { usage: numbers(chunk.usage, tokenKeys) },
      ...chunk.reason === undefined ? {} : { reason: reason(chunk.reason) },
      ...chunk.error === undefined ? {} : { error: failure(chunk.error) } } };
  }) : [];
  const argumentsShape = (value: unknown) => {
    if (typeof value !== 'string') return { validJson: false };
    let args: ObjectValue; try { args = object(JSON.parse(value)); } catch { return { validJson: false, characters: value.length }; }
    const fields: ObjectValue = {}; let omittedKeys = 0;
    for (const [key, val] of Object.entries(args)) {
      if (!argumentNames.has(key)) { omittedKeys++; continue; }
      fields[key] = typeof val === 'string' ? { type: 'string', characters: val.length,
        ...['action', 'operation', 'direction', 'format'].includes(key) ? { value: choice(val, safeOperations) } : {},
        ...['source_id', 'sourceId', 'ref', 'cursor', 'file_handle', 'image_id', 'tab_id'].includes(key) ? { reference: id(val) } : {} }
        : typeof val === 'number' && ['node_id', 'nodeId', 'amount', 'offset', 'limit', 'start', 'end'].includes(key)
          ? { type: 'number', ...Number.isSafeInteger(val) && val >= 0 && val <= (key === 'amount' ? 10000 : 2000000) ? { value: val } : { valueOmitted: true } }
          : { type: Array.isArray(val) ? 'array' : typeof val };
    }
    return { validJson: true, fields, omittedKeys };
  };
  // Route IDs can themselves be private addresses. Stable aliases preserve
  // route changes/grouping without guessing which identifier is confidential.
  const config = (value: unknown) => ({ ...numbers(value, configNumbers), provider: id(object(value).provider), model: id(object(value).model) });
  const data = (type: string, value: unknown): ObjectValue => {
    const row = object(value), base = numbers(row, ['turn', 'step', 'headerSeq']);
    switch (type) {
      case 'turn/start': case 'step/start': case 'step/end': return base;
      case 'turn/end': return { ...base, reason: reason(row.reason) };
      case 'user/message': return message(row);
      case 'system/message': case 'developer/message': return { ...base, message: message(row.message) };
      case 'assistant/message': case 'assistant/attempt': return { ...base, message: message(row.message), stream: stream(row.stream),
        ...row.usage === undefined ? {} : { usage: numbers(row.usage, tokenKeys) }, interrupted: row.interrupted === true };
      case 'tool/call': {
        const key = callKey(row, row.callId);
        if (key) callTools.set(key,{name:tools.has(String(row.name))?String(row.name):undefined,open:isWorkspaceOpenCall(row.name,row.arguments)});
        return { ...base, callId: id(row.callId), name: tools.has(String(row.name)) ? row.name : id(row.name), arguments: argumentsShape(row.arguments) };
      }
      case 'tool/result': return { ...base, message: message(row.message, row), ...row.error === undefined ? {} : { error: failure(row.error) } };
      case 'request/context': return { ...config(row), systemPromptUpdate: row.systemPromptUpdate === 'in-history' ? 'in-history' : 'out-of-band' };
      case 'model/selection': return config(row);
      case 'request/header': return { reason: choice(row.reason, kinds), startsSeries: row.startsSeries === true, header: {
        config: config(object(row.header).config), adapterDefaults: numbers(object(row.header).adapterDefaults, configNumbers),
        tools: Array.isArray(object(row.header).tools) ? (object(row.header).tools as unknown[]).map(tool => ({ name: tools.has(String(object(tool).name)) ? object(tool).name : id(object(tool).name) })) : [] } };
      case 'agent/inbox/spliced': return { ...numbers(row, ['start', 'deleteCount']), target: ['next-step', 'current-step'].includes(String(row.target)) ? row.target : 'unknown',
        inserted: Array.isArray(row.inserted) ? row.inserted.map(item => message(item)) : [] };
      case 'llm/retry': case 'llm/retry-started': return { ...base, ...numbers(row, ['retry', 'maxRetries', 'delayMs']), retryId: id(row.retryId),
        ...row.provider === undefined ? {} : { provider: id(row.provider) }, ...row.policyKey === undefined ? {} : { policyKey: id(row.policyKey) },
        ...row.mode === undefined ? {} : { mode: row.mode === 'normal' || row.mode === 'always' ? row.mode : 'unknown' },
        ...row.failure === undefined ? {} : { failure: failure(row.failure) } };
      case 'compaction/start': case 'compaction/end': case 'compaction/summary': case 'compaction/prune':
        return { ...base, ...row.turn === null ? { turn: null } : {}, compactionId: id(row.compactionId), sourceCommandId: id(row.sourceCommandId),
          ...row.shadowedRange === undefined ? {} : { shadowedRange: numbers(row.shadowedRange, ['start', 'end']) },
          ...Array.isArray(row.shadowedSeqs) ? { shadowedSeqs: row.shadowedSeqs.map(number) } : {},
          ...numbers(row, ['shadowedTokenCount', 'maxTokens']), ...row.usage === undefined ? {} : { usage: numbers(row.usage, tokenKeys) },
          ...row.provider === undefined ? {} : { provider: id(row.provider) }, ...row.model === undefined ? {} : { model: id(row.model) },
          ...row.llmStreamCall === undefined ? {} : { llmStreamCall: row.llmStreamCall === true },
          ...row.summary === undefined ? {} : { summary: blocks(row.summary) }, ...row.rawOutput === undefined ? {} : { rawOutput: blocks(row.rawOutput) },
          ...row.error === undefined ? {} : { errorPresent: true, errorOmitted: true } };
      default: return { omittedPayload: true, fieldCount: Object.keys(row).length };
    }
  };
  const output = [{ type: 'diagnostic/session', format: 'aegis-diagnostics.v1', sourceFormatVersion: header.version,
    id: id(header.id, true), createdAt: number(header.createdAt), restorable: false,
    runtime: { node: process.versions.node, nativeActions: NATIVE_ACTION_VERSION }, routeAliases: true,
    privacy: 'Technical timeline only; prompts, pages, field values, raw errors, credentials, endpoints and local paths omitted.' },
    ...rows.map(row => ({ type: events.has(String(row.type)) ? row.type : 'unknown/event',
      ...events.has(String(row.type)) ? {} : { eventTypeAlias: id(row.type) }, ...numbers(row, ['seq', 'time']),
      ...row.surfaceOp === 'append' ? { surfaceOp: 'append' } : object(row.surfaceOp).op === 'replace' ? { surfaceOp: { op: 'replace', ...numbers(row.surfaceOp, ['startSeq', 'endSeq']) } } : {},
      ...Array.isArray(row.sourceEventSeqs) ? { sourceEventSeqs: row.sourceEventSeqs.map(number) } : {},
      data: data(String(row.type), row.data) }))];
  return output.map(row => JSON.stringify(row)).join('\n') + '\n';
}
