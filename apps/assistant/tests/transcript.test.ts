import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { installDialogSupport } from './support/dialog.ts';
import { presentTurnProgress, projectTranscript, type TranscriptEvent } from '../src/client/transcript.ts';
import { createTurnEvidence } from '../src/client/turn-evidence.ts';
import { BROWSER_TURN_SCHEMA, BROWSER_TURN_SECTION } from '../src/browser/turn-context.ts';
import { conversationText } from '../src/client/conversation-export.ts';
import {publicReadOutcome} from '../src/public-read.ts';

const event = (type: TranscriptEvent['type'], data: unknown, seq = 1): TranscriptEvent => ({ type, data, seq, time: 1_790_000_000_000 } as TranscriptEvent);

test('streamed file arguments show content preparation before any tool dispatch, then clear on cancellation',()=>{
  const start=event('turn/start',{turn:1}),step=event('step/start',{turn:1,step:1});
  const live=(chunk:unknown)=>event('assistant/live-chunk',{turn:1,step:1,attemptId:'file-attempt',chunk});
  const pending=[start,step,live({type:'block-start',index:0,blockType:'tool-call'}),
    live({type:'tool-call-delta',index:0,id:'file-draft',name:'create_file',argumentsDelta:'{"content":"PRIVATE-UNFINISHED-CONTENT'})];
  const facts=projectTranscript(pending);
  assert.equal(facts.progressText,'正在准备文件内容…');assert.equal(facts.writingInProgress,false);
  assert.equal(presentTurnProgress(pending.map(event=>({event})),facts,{running:true,connected:true}).hidden,false);
  assert.doesNotMatch(facts.progressText,/PRIVATE|可下载|已生成/);assert.equal(facts.rows.some(row=>row.kind==='turn'&&row.files?.length),false);
  const stopped=projectTranscript([...pending,event('turn/end',{turn:1,reason:{kind:'aborted',reason:{kind:'user'}}})]);
  assert.equal(stopped.progressText,'');
  const next=projectTranscript([...pending,event('turn/start',{turn:2}),live({type:'tool-call-delta',index:0,id:'file-draft',name:'create_file',argumentsDelta:'LATE'})]);
  assert.doesNotMatch(next.progressText,/文件/);
});

test('tool argument preparation follows the active step and yields to actual dispatch or visible text',()=>{
  const start=event('turn/start',{turn:1}),step=event('step/start',{turn:1,step:2});
  const live=(n:number,chunk:unknown)=>event('assistant/live-chunk',{turn:1,step:n,attemptId:'attempt-'+n,chunk});
  const draft=live(2,{type:'tool-call-delta',index:0,id:'search-draft',name:'web_search',argumentsDelta:'{"query":"PRIVATE'});
  const pending=[start,step,draft];assert.equal(projectTranscript(pending).progressText,'正在准备搜索请求…');
  assert.equal(projectTranscript([...pending,live(1,{type:'tool-call-delta',index:0,id:'old',name:'create_file',argumentsDelta:'OLD'})]).progressText,'正在准备搜索请求…');
  const dispatched=projectTranscript([...pending,event('tool/call',{turn:1,step:2,callId:'search-draft',name:'web_search',arguments:'{"query":"public query"}'})]);
  assert.equal(dispatched.progressText,'正在搜索「public query」…');
  const text=projectTranscript([...pending,live(2,{type:'block-end',index:0,block:{type:'tool-call',id:'search-draft',name:'web_search',arguments:'{}'}}),
    live(2,{type:'text-delta',index:1,text:'解释内容'})]);assert.equal(text.writingInProgress,true);
  const nextStep=projectTranscript([...pending,event('step/start',{turn:1,step:3})]);assert.doesNotMatch(nextStep.progressText,/准备搜索/);
  const retry=event('llm/retry',{turn:1,step:2,retryId:'retry-next',retry:1,maxRetries:1,mode:'normal',failure:{code:'TIMEOUT'}});
  const newDraft=event('assistant/live-chunk',{turn:1,step:2,attemptId:'retry-attempt',chunk:{type:'tool-call-delta',index:0,id:'file',name:'create_file',argumentsDelta:'PRIVATE'}});
  const retried=projectTranscript([...pending,retry,newDraft,draft]);
  assert.equal(retried.progressText,'正在准备文件内容…','late chunks of the previous attempt cannot change the retry phase');
});

test('only a structured blocked receipt changes read availability; page text cannot imitate that metadata', () => {
  const message = (value: unknown) => ({content: [{type: 'text', text: JSON.stringify(value)}]});
  assert.equal(publicReadOutcome(message({blocked: true, markdown: 'verification'})), 'failed');
  assert.equal(publicReadOutcome(message({blocked: false, markdown: '{"blocked":true}'})), 'returned');
  assert.equal(publicReadOutcome(message({markdown: '验证码 is the subject of this legitimate article'})), 'returned');
});

test('official model retry shows safe wait and request phases, fences identity, and clears at new output or a new turn', () => {
  const start = event('turn/start', {turn: 3}, 40), step = event('step/start', {turn: 3, step: 7}, 41);
  const retry = event('llm/retry', {turn: 3, step: 7, retryId: 'retry-a', retry: 1, maxRetries: 1, mode: 'normal',
    provider: 'PRIVATE-PROVIDER', policyKey: 'PRIVATE-POLICY', delayMs: 500,
    failure: {code: 'TIMEOUT', message: 'PRIVATE-ERROR-KEY'}}, 42);
  const waiting = [start, step, retry];
  assert.match(projectTranscript(waiting).progressText, /模型.*超时.*等待.*重试.*1\/1/);
  assert.doesNotMatch(projectTranscript(waiting).progressText, /PRIVATE|500|剩余|已完成/);
  const wrong = event('llm/retry-started', {turn: 3, step: 7, retryId: 'retry-other', retry: 1}, 43);
  assert.match(projectTranscript([...waiting, wrong]).progressText, /等待.*重试/);
  const started = event('llm/retry-started', {turn: 3, step: 7, retryId: 'retry-a', retry: 1}, 44);
  assert.match(projectTranscript([...waiting, started]).progressText, /重新请求模型.*1\/1/);
  const output = event('assistant/live-chunk', {turn: 3, step: 7, attemptId: 'new-attempt',
    chunk: {type: 'text-delta', index: 0, text: 'New response'}}, 45);
  assert.doesNotMatch(projectTranscript([...waiting, started, output]).progressText, /重试|重新请求/);
  assert.doesNotMatch(projectTranscript([...waiting, event('step/start', {turn: 3, step: 8}, 46), retry]).progressText, /重试/);
  const newer = [...waiting, event('step/start', {turn: 3, step: 8}, 46), event('llm/retry', {...retry.data, step: 8, retryId: 'retry-b'}, 47)];
  assert.match(projectTranscript([...newer, event('step/start', {turn: 3, step: 7}, 48), answer(3, 7, 'Late old answer')]).progressText, /等待.*重试/);
  const ended = [...waiting, event('turn/end', {turn: 3, reason: {kind: 'aborted', reason: {kind: 'user'}}}, 47)];
  assert.equal(projectTranscript(ended).progressText, '');
  assert.doesNotMatch(projectTranscript([...ended, event('turn/start', {turn: 4}, 48), retry, started]).progressText, /重试|超时/);
});

test('a formal first model step is visible as model waiting before any search or output', () => {
  const start = event('turn/start', {turn: 1}, 1);
  assert.equal(projectTranscript([start]).progressText, '正在准备本轮请求…');
  assert.equal(projectTranscript([start, event('step/start', {turn: 1, step: 1}, 2)]).progressText, '正在等待模型响应…');
});
const call = (turn: number, step: number, name = 'web_search') => event('tool/call', { turn, step, callId: 'call-0', name, arguments: '{}' });

test('public MCP reads expose the actual target while pending and the progress clock never claims completion', () => {
  const events = [event('turn/start', { turn: 3 }, 38), event('step/start', { turn: 3, step: 2 }, 47),
    event('tool/call', { turn: 3, step: 2, callId: 'scrape-1', name: 'mcp__firecrawl-public__firecrawl_scrape',
      arguments: JSON.stringify({ url: 'https://github.com/skills/resolve-merge-conflicts' }) }, 49)];
  const facts = projectTranscript(events);
  assert.match(facts.progressText, /读取.*github\.com.*正文/);
  assert.equal(facts.pageReadingInProgress, true);
  const progress = presentTurnProgress(events.map(event => ({ event })), facts, { running: true, connected: true }, events[0]!.time + 20_000);
  assert.match(progress.text, /20秒/);
  assert.doesNotMatch(progress.text, /Esc|停止/);
  assert.doesNotMatch(progress.text, /已完成|还剩/);
  const finished = projectTranscript([...events, event('tool/result', { turn: 3, step: 2,
    message: { toolCallId: 'scrape-1', content: [{ type: 'text', text: 'Error: Request timed out' }], isError: true } }, 50)]);
  assert.equal(finished.pageReadingInProgress, false);
  assert.doesNotMatch(finished.progressText, /正在读取/);
});
const result = (turn: number, step: number, url: string, failed = false) => event('tool/result', {
  turn, step, message: { toolCallId: 'call-0', isError: failed }, meta: { sources: [{ url, title: url }], truncated: false },
});
const answer = (turn: number, step: number, text: string) => event('assistant/message', { turn, step, message: { content: [{ type: 'text', text }] } });
const context = (turn: number, shared: boolean) => event('user/message', { id: `context-${turn}`, content: [], source: {
  kind: 'runtime-context', form: 'snapshot', sections: [{ name: BROWSER_TURN_SECTION, text: JSON.stringify({
    schema: BROWSER_TURN_SCHEMA, status: shared ? 'ready' : 'not-shared', capabilities: { webpage: true },
    sources: shared ? [{ id: 'A', documentId: `doc-${turn}`, title: '当时的网页', url: `https://example.test/v${turn}`, text: 'PRIVATE-BODY', capturedAt: new Date().toISOString(), truncated: false }] : [],
  }) }],
} });
const turnRows = (events: TranscriptEvent[]) => projectTranscript(events).rows.filter(row => row.kind === 'turn');

test('queued input enters ordinary history at official claim, survives pre-step failure, and commits once', () => {
  const message = { id: 'queued-question', role: 'user', source: { kind: 'user', rpcId: 'queued-rpc' }, content: [{ type: 'text', text: 'then submit' }] };
  const received = [event('turn/start', { turn: 1 }, 1), event('agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 0, inserted: [message] }, 2)];
  const users = (rows: TranscriptEvent[]) => projectTranscript(rows).rows.filter(row => row.kind === 'user');
  assert.equal(users(received).length, 0);
  const claimed = [...received, event('turn/end', { turn: 1, reason: { kind: 'completed' } }, 3), event('turn/start', { turn: 2 }, 4),
    event('agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }, 5)];
  assert.equal(users(claimed).length, 1);
  assert.equal(users([...claimed, event('turn/end', { turn: 2, reason: { kind: 'error' } }, 6)]).length, 1);
  assert.equal(users([...claimed, event('user/message', message, 6)]).length, 1);
  const canceled = [...received, event('agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' }, 3)];
  assert.equal(users(canceled).length, 0);
});

test('requeued claims stay pending and a later claim uses its actual turn; committed history remains', () => {
  const message = { id: 'requeue-question', role: 'user', source: { kind: 'user', rpcId: 'requeue-rpc' }, content: [{ type: 'text', text: 'then submit' }] };
  const spliced = (seq: number, inserted: unknown[], removedCount = 0, outcome?: string) =>
    event('agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount, inserted, ...outcome ? { outcome } : {} }, seq);
  const users = (events: TranscriptEvent[]) => projectTranscript(events).rows.filter(row => row.kind === 'user');
  const claimed = [event('turn/start', { turn: 1 }, 1), spliced(2, [message]), spliced(3, [], 1)];
  assert.equal(users(claimed).length, 1);
  const returned = [...claimed, spliced(4, [message])];
  assert.equal(users(returned).length, 0, 'returned item belongs only in pending cards');
  assert.equal(users([...returned, spliced(5, [], 1, 'canceled')]).length, 0);
  const again = [...returned, event('turn/end', { turn: 1, reason: { kind: 'error' } }, 5),
    event('turn/start', { turn: 2 }, 6), spliced(7, [], 1), answer(2, 1, 'OK')];
  const rows = projectTranscript(again).rows;
  assert.equal(users(again).length, 1);
  assert.ok(rows.findIndex(row => row.kind === 'user') > rows.findIndex(row => row.kind === 'turn' && row.turn === 1));
  assert.equal(users([...claimed, event('user/message', message, 4), spliced(5, [message]), spliced(6, [], 1, 'canceled')]).length, 1,
    'formal user/message stays durable regardless of later queue events');
  const edited = { ...message, content: [{ type: 'text', text: 'edited' }] };
  const replacement = [event('turn/start', { turn: 1 }, 1), spliced(2, [message]), spliced(3, [edited], 1, 'canceled'), spliced(4, [], 1),
    event('turn/end', { turn: 1, reason: { kind: 'error' } }, 5)];
  assert.equal(users(replacement)[0]?.text, 'edited', 'same-id replace and pre-step failure retain the current admitted text');
});

test('Native submit refusal remains visible and exportable even if the model claims success', () => {
  const outcome = event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'call-0', isError: false,
    content: [{ type: 'text', text: JSON.stringify({ status: 'requires-user', policyReason: 'submit-control', inputStopped: true }) }] } }, 3);
  const events = [event('turn/start', { turn: 1 }, 1), call(1, 1, 'browser_action'), outcome,
    answer(1, 2, '提交成功'), event('turn/end', { turn: 1, reason: { kind: 'completed' } }, 5)];
  assert.equal(turnRows(events)[0]!.actionNotice, '提交按钮需你操作，助手未代为提交。');
  assert.match(conversationText(events), /助手未代为提交/);
  const beforeAnswer = events.slice(0, 3);
  assert.equal(turnRows(beforeAnswer)[0]?.actionNotice, '提交按钮需你操作，助手未代为提交。',
    'an authoritative refusal must be visible before the model writes any answer');
  const chat = [event('turn/start', { turn: 1 }, 1), call(1, 1, 'web_search'), outcome, answer(1, 2, '普通回答')];
  assert.equal(turnRows(chat)[0]!.actionNotice, undefined, 'Other tool prose is not a Native action result');
});

test('the submission decision shows a durable rejection even before any model answer', () => {
  const approval = { inputStopped: true, approvalOutcome: 'rejected', submissionDispatch: 'not-sent' };
  for (const result of [{ status: 'submission-rejected' }, { status: 'requires-user', policyReason: 'submit-control' }]) {
    const outcome = event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'call-0', isError: false,
      content: [{ type: 'text', text: JSON.stringify({ ...result, ...approval }) }] } }, 3);
    const beforeAnswer = [event('turn/start', { turn: 1 }, 1), call(1, 1, 'browser_action'), outcome];
    assert.equal(turnRows(beforeAnswer)[0]?.actionNotice, '这次提交已被拒绝，助手未提交表单。');
    const completed = [...beforeAnswer, answer(1, 2, '仍在等待确认'),
      event('turn/end', { turn: 1, reason: { kind: 'completed' } }, 5)];
    assert.match(conversationText(completed), /这次提交已被拒绝，助手未提交表单/);
    assert.equal(turnRows([beforeAnswer[0]!, call(1, 1, 'web_search'), outcome])[0]?.actionNotice, undefined);
  }
});

test('Native executor retirement is not displayed as business completion or a user stop', () => {
  const events = [event('turn/start', { turn: 1 }), event('turn/end', { turn: 1, reason: {
    kind: 'aborted', reason: { kind: 'hook', reason: 'aegis-browser-executor-retired' },
  } }, 2)];
  assert.match(turnRows(events)[0]!.notice!, /任务尚未确认完成/);
  assert.equal(projectTranscript(events).finals.size, 0);
  assert.equal(turnRows([event('turn/start', { turn: 1 }), event('turn/end', { turn: 1, reason: {
    kind: 'aborted', reason: { kind: 'hook', reason: 'some-other-hook' },
  } }, 2)])[0]!.notice, '本轮已停止。');
});

test('page lookup zero matches, partial scans and failures remain honest in source cards and exports', () => {
  const start = event('turn/start', { turn: 1 });
  const finding = event('tool/call', { turn: 1, step: 1, callId: 'page-1', name: 'find_in_page', arguments: '{"source_id":"A","query":"missing"}' });
  const meta = { kind: 'aegis-page-read.v1', operation: 'find', matchCount: 0, sourceId: 'A', documentId: 'doc-1',
    title: '原页', url: 'https://example.test/v1', capturedAt: '2026-11-10T00:00:00Z', offset: 0, endOffset: 100,
    contentVersion: 'a'.repeat(64), scanTruncated: true, snippet: '' };
  const completed = event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'page-1', isError: false }, meta });
  const list = [start, context(1, true), finding, completed, answer(1, 2, '已查找')];
  const dom = new JSDOM('<body/>'); installDialogSupport(dom.window); const view = createTurnEvidence(dom.window.document, () => {});
  dom.window.document.body.append(view.element); view.update(turnRows(list)[0]!.evidence);
  assert.match(view.element.textContent!, /未命中/); assert.match(view.element.textContent!, /未覆盖全文/);
  assert.doesNotMatch(view.element.textContent!, /已取得.*原文/); assert.match(view.element.querySelector('.source-toggle')!.getAttribute('aria-label')!, /查看来源，1项/);
  const failed = event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'page-1', isError: true } });
  const failure = [start, finding, failed, answer(1, 2, '部分结论')]; view.update(turnRows(failure)[0]!.evidence);
  assert.doesNotMatch(view.element.querySelector('.source-list')!.textContent!, /读取有失败记录|换个来源重试/);
  assert.doesNotMatch(conversationText(failure), /读取有失败记录|换个来源重试/);
  view.dispose(); dom.window.close();
});

test('page read progress follows formal calls and clears on cancellation despite an older narrated answer', () => {
  const start = event('turn/start', { turn: 1 }), text = answer(1, 1, '先核实原文');
  const reading = event('tool/call', { turn: 1, step: 1, callId: 'page-1', name: 'read_page', arguments: '{}' });
  const events = [start, text, reading], projection = projectTranscript(events);
  assert.equal(projection.pageReadingInProgress, true); assert.equal(projection.searchInProgress, false);
  assert.equal(presentTurnProgress(events.map(event => ({ event })), projection, { running: true, connected: true }).hidden, false);
  assert.equal(projection.progressText, '正在查阅网页资料…');
  events.push(event('turn/end', { turn: 1, reason: { kind: 'aborted' } }, 5));
  const stopped = projectTranscript(events); assert.equal(stopped.pageReadingInProgress, false);
  assert.equal(presentTurnProgress(events.map(event => ({ event })), stopped, { running: true, connected: true }).hidden, true);
});

test('public read failures remain in evidence without appending boilerplate to completed answers', () => {
  const start = event('turn/start', { turn: 1 });
  const read = event('tool/call', { turn: 1, step: 1, callId: 'public-read', name: 'mcp__firecrawl-public__firecrawl_scrape',
    arguments: JSON.stringify({ url: 'https://public.example.test/docs' }) });
  const failed = event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'public-read', isError: true,
    content: [{ type: 'text', text: 'PRIVATE-PROVIDER-ERROR' }] } });
  const events = [start, read, failed, answer(1, 2, '这是基于现有资料的部分结论。'),
    event('turn/end', { turn: 1, reason: { kind: 'completed' } })];
  const row = turnRows(events)[0]!;
  assert.equal(row.evidence.pageReadFailed, true);
  assert.equal(row.notice, '');
  assert.match(conversationText(events), /部分结论/);
  assert.doesNotMatch(conversationText(events), /PRIVATE-PROVIDER-ERROR/);
  const timedOut = turnRows([...events.slice(0,-1), event('turn/end', { turn: 1,
    reason: { kind: 'aborted', reason: { kind: 'hook', reason: 'aegis-public-research-timeout' } } })])[0]!;
  assert.match(timedOut.notice, /1 分钟上限.*停止/);
  const recovered = [...events.slice(0, 3),
    event('tool/call', { turn: 1, step: 2, callId: 'corrected-read', name: 'mcp__firecrawl-public__firecrawl_scrape',
      arguments: JSON.stringify({ url: 'https://public.example.test/correct' }) }),
    event('tool/result', { turn: 1, step: 2, message: { toolCallId: 'corrected-read', isError: false,
      content: [{ type: 'text', text: 'Official corrected material' }] } }),
    answer(1, 3, '已经从正确来源核实。'), event('turn/end', { turn: 1, reason: { kind: 'completed' } })];
  assert.equal(turnRows(recovered)[0]!.notice, '');
  assert.doesNotMatch(turnRows(recovered)[0]!.notice, /未.*核实|不完整/,
    'A failed attempt cannot determine the final answer completeness after another source succeeds');
});

test('search failures remain in formal evidence without boilerplate on a completed answer', () => {
  const failed = event('tool/result', {turn: 1, step: 1, message: {toolCallId: 'call-0', isError: true,
    content: [{type: 'text', text: 'PRIVATE_SEARCH_BODY'}]}, error: {code: 'AEGIS_SEARCH_NETWORK'}});
  const base = [event('turn/start', {turn: 1}), call(1, 1), failed];
  const done = (events: TranscriptEvent[]) => [...events, answer(1, 3, '普通说明，并没有声称本次搜索成功。'),
    event('turn/end', {turn: 1, reason: {kind: 'completed'}})];
  const row = turnRows(done(base))[0]!;
  assert.equal(row.notice, '');
  assert.doesNotMatch(row.notice, /PRIVATE|AEGIS|答案.*不完整|没有资料/);
  const recovered = done([...base, event('tool/call', {turn: 1, step: 2, callId: 'search-next', name: 'web_search', arguments: '{}'}),
    event('tool/result', {turn: 1, step: 2, message: {toolCallId: 'search-next', isError: false, content: [{type: 'text', text: 'actual excerpt'}]},
      meta: {sources: [{url: 'https://example.org/actual', snippet: 'actual excerpt'}], truncated: false}})]);
  assert.equal(turnRows(recovered)[0]!.evidence.searches[1]!.display.sources.length, 1);
  assert.equal(turnRows(recovered)[0]!.notice, '');
  assert.doesNotMatch(turnRows(recovered)[0]!.notice, /全部.*失败|未.*核实|不完整/);
  const next = [...done(base), event('turn/start', {turn: 2}), answer(2, 1, '下一轮普通回答'),
    event('turn/end', {turn: 2, reason: {kind: 'completed'}})];
  assert.equal(turnRows(next)[1]!.notice, '');
  assert.doesNotMatch(conversationText(done(base)), /联网搜索.*失败记录/);
  assert.doesNotMatch(conversationText(done(base)), /PRIVATE_SEARCH_BODY/);
  const retry = [...done([base[0]!, event('user/message', {id: 'search-original', source: {kind: 'user'},
    content: [{type: 'text', text: '核对公开信息'}]}), ...base.slice(1)]),
    event('turn/start', {turn: 2}), event('user/message', {id: 'search-regenerated', source: {
      kind: 'aegis-regeneration', actionId: 'search-retry', commandId: 'search-retry-command', rootTurn: 1, parentTurn: 1,
      parentEndSeq: 6, originalMessageId: 'search-original'}, content: [{type: 'text', text: '重新回答'}]}),
    answer(2, 1, '沿用原资料，没有重新搜索。'), event('turn/end', {turn: 2, reason: {kind: 'completed'}}),
  ].map((entry, index) => event(entry.type, entry.data, index + 1));
  assert.equal(turnRows(retry)[1]!.evidence.searches.length, 1);
  assert.equal(turnRows(retry)[1]!.notice, '');
  assert.doesNotMatch(turnRows(retry)[1]!.notice, /本轮|未完成|仍未|不完整/);
});

test('failed public read sites stay in formal evidence without redundant notices', () => {
  const calls = ['https://developer.mozilla.org/en-US/docs/Web?token=PRIVATE-QUERY', 'https://example.com/missing',
    'https://developer.mozilla.org/another', 'https://user:PRIVATE-KEY@private.test/page'];
  const events = [event('turn/start', {turn: 1}), ...calls.flatMap((url, index) => [
    event('tool/call', {turn: 1, step: 1, callId: 'read-'+index, name: 'mcp__firecrawl-public__firecrawl_scrape', arguments: JSON.stringify({url})}),
    event('tool/result', {turn: 1, step: 1, message: {toolCallId: 'read-'+index, isError: true, content: [{type: 'text', text: 'PRIVATE-ERROR'}]}}),
  ]), answer(1, 2, '模型叙述不能代替读取回执。'), event('turn/end', {turn: 1, reason: {kind: 'completed'}})];
  const row = turnRows(events)[0]!;
  assert.equal(row.notice, '');
  assert.deepEqual(row.evidence.failedReadHosts, ['developer.mozilla.org', 'example.com']);
  const dom = new JSDOM('<body/>'); installDialogSupport(dom.window); const view = createTurnEvidence(dom.window.document, () => {});
  view.update(row.evidence);
  assert.equal(view.element.querySelector('.source-notice'), null);
  const exported = conversationText(events);
  assert.doesNotMatch(exported, /网页读取有失败记录/);
  assert.doesNotMatch(row.notice+view.element.textContent+exported, /PRIVATE|private\.test/);
  view.dispose(); dom.window.close();
});

test('failed reads remain historical attempts after success and regeneration across notices, visible sources and exports', t => {
  const scrape = (turn: number, step: number, callId: string) => event('tool/call', {
    turn, step, callId, name: 'mcp__firecrawl-public__firecrawl_scrape',
    arguments: JSON.stringify({url: 'https://public.example.test/docs?token=PRIVATE-QUERY'}),
  });
  const scrapeResult = (turn: number, step: number, toolCallId: string, isError: boolean) => event('tool/result', {
    turn, step, message: {toolCallId, isError, content: [{type: 'text', text: isError ? 'PRIVATE-ERROR' : 'Verified public material'}]},
  });
  const events = [event('turn/start', {turn: 1}),
    event('user/message', {id: 'original-question', source: {kind: 'user'}, content: [{type: 'text', text: '核对公开资料。'}]}),
    call(1, 1), result(1, 1, 'https://public.example.test/docs'),
    scrape(1, 2, 'failed-read'), scrapeResult(1, 2, 'failed-read', true),
    scrape(1, 3, 'successful-read'), scrapeResult(1, 3, 'successful-read', false),
    answer(1, 4, '已经从成功读取的资料核实。'), event('turn/end', {turn: 1, reason: {kind: 'completed'}}),
    event('turn/start', {turn: 2}), event('user/message', {id: 'regenerated-question', source: {
      kind: 'aegis-regeneration', actionId: 'retry-action', commandId: 'retry-command', rootTurn: 1, parentTurn: 1,
      parentEndSeq: 10, originalMessageId: 'original-question',
    }, content: [{type: 'text', text: '重新回答'}]}),
    answer(2, 1, '沿用已经取得的资料，未重新抓取。'), event('turn/end', {turn: 2, reason: {kind: 'completed'}}),
  ].map((entry, index) => event(entry.type, entry.data, index + 1));
  const dom = new JSDOM('<body/>'); installDialogSupport(dom.window);
  const view = createTurnEvidence(dom.window.document, () => {}); t.after(() => { view.dispose(); dom.window.close(); });
  dom.window.document.body.append(view.element);
  for (const row of turnRows(events)) {
    assert.deepEqual(row.evidence.failedReadHosts, ['public.example.test']);
    assert.equal(row.notice, '');
    assert.doesNotMatch(row.notice, /本轮|未完成|仍未|不完整/,
      'A historical failed attempt cannot claim a failed current retry or an incomplete final result');
    view.update(row.evidence); assert.equal(view.element.hidden, false, 'Successful source material keeps the evidence dialog available');
    view.element.querySelector<HTMLButtonElement>('.source-toggle')!.click();
    assert.equal(view.element.querySelector('dialog')!.open, true);
    const displayed = view.element.textContent + view.element.querySelector('button')!.title;
    assert.match(displayed, /public\.example\.test/);
    assert.doesNotMatch(displayed, /补读未完成|网页补读未完成|本轮部分网页读取失败|仍未读取|答案.*不完整|PRIVATE/);
    view.element.querySelector<HTMLButtonElement>('.icon-button')!.click();
  }
  for (const [version, expected] of [[1, '已经从成功读取的资料核实。'], [2, '沿用已经取得的资料，未重新抓取。']] as const) {
    const exported = conversationText(events, new Map([[1, version]]));
    assert.ok(exported.includes(expected)); assert.match(exported, /public\.example\.test/);
    assert.doesNotMatch(exported, /补读未完成|网页补读未完成|本轮部分网页读取失败|仍未读取|答案.*不完整|PRIVATE/);
  }
  const next = [...events, event('turn/start', {turn: 3}), scrapeResult(1, 2, 'failed-read', true),
    answer(3, 1, '普通新问题。'), event('turn/end', {turn: 3, reason: {kind: 'completed'}})]
    .map((entry, index) => event(entry.type, entry.data, index + 1));
  const ordinary = turnRows(next).find(row => row.turn === 3)!;
  assert.equal(ordinary.notice, ''); assert.equal(ordinary.evidence.failedReadHosts, undefined,
    'An old late failure cannot contaminate an unrelated next turn');
});

test('official image offload is disclosed without deleting history or replacing a later terminal notice', () => {
  const original = event('user/message', { id: 'image-message', source: { kind: 'user' }, content: [
    { type: 'image', attachment: { attachmentId: 'sha256:' + 'a'.repeat(64), mediaType: 'image/png', bytes: 32, width: 2, height: 2 } },
  ] }, 1);
  const events = [original, event('turn/start', { turn: 1 }, 2), event('image/offload', { targets: [{ seq: 1, imageIndexes: [0] }] }, 3)];
  assert.match(turnRows(events)[0]!.imageNotice!, /不再发送给模型/);
  const done = [...events, answer(1, 2, '已收到'), event('turn/end', { turn: 1, reason: { kind: 'aborted' } }, 5)];
  const projection = projectTranscript(done);
  assert.equal(projection.rows.find(row => row.kind === 'user')?.images?.length, 1, 'history still offers the original image');
  const row = turnRows(done)[0]!;
  assert.equal(row.notice, '本轮已停止。'); assert.match(row.imageNotice!, /历史图片仍可查看/);
  assert.equal(projectTranscript(done).rows.filter(row => row.kind === 'turn' && row.imageNotice).length, 1, 'history replay reconstructs the notice');
});

test('search call IDs reused across steps keep both sources and cannot adopt a different tool result', t => {
  const rows = turnRows([event('turn/start', { turn: 1 }), call(1, 1), result(1, 1, 'https://one.test/'),
    call(1, 2), result(1, 2, 'https://two.test/'), call(1, 3, 'other_tool'), result(1, 3, 'https://forged.test/'), answer(1, 4, '结论')]);
  assert.equal(rows.length, 1); assert.equal(rows[0]!.evidence.searches.length, 2);
  const dom = new JSDOM('<!doctype html><body></body>'); t.after(() => dom.window.close());
  const view = createTurnEvidence(dom.window.document, () => assert.fail('rendering must not navigate')); dom.window.document.body.append(view.element);
  view.update(rows[0]!.evidence);
  assert.deepEqual([...view.element.querySelectorAll('a')].map(a => a.href), ['https://one.test/', 'https://two.test/']);
  assert.equal(view.element.querySelector('.source-toggle')?.getAttribute('aria-label'), '查看来源，2项');
});

test('per-turn evidence survives a later model error, does not become a live grant, and leaves pure chat empty', () => {
  const rows = turnRows([event('turn/start', { turn: 1 }), context(1, true), call(1, 1), result(1, 1, 'https://found.test/'),
    event('turn/end', { turn: 1, reason: { kind: 'error' } }), event('turn/start', { turn: 2 }), context(2, false),
    answer(2, 1, '普通聊天'), event('turn/end', { turn: 2, reason: { kind: 'completed' } })]);
  assert.equal(rows.length, 2); assert.equal(rows[0]!.answers.length, 0, 'retrieved sources remain available without a final answer');
  assert.equal(rows[0]!.evidence.browser?.pages?.[0]?.url, 'https://example.test/v1');
  assert.equal(rows[0]!.evidence.searches[0]!.display.error, undefined, 'a subsequent model error cannot rewrite successful retrieval');
  assert.deepEqual(rows[1]!.evidence, { searches: [] }, 'a new unshared turn must not inherit previous sources');
  assert.equal(rows[0]!.evidence.browser?.pages?.[0]?.snippet, 'PRIVATE-BODY', 'source sheet exposes a bounded actual excerpt, not a fabricated quote');
});

test('unavailable shared-page material is disclosed separately from a model failure and survives replay', t => {
  const unsupported = event('user/message', { source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: BROWSER_TURN_SECTION,
    text: JSON.stringify({ schema: BROWSER_TURN_SCHEMA, status: 'not-shared', sources: [], capabilities: { webpage: true },
      messagePage: { tabId: 'file-tab', shared: true, readable: false } }) }] }, content: [] });
  const list = [event('turn/start', { turn: 1 }), unsupported, event('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'PI_AI_ERROR' } } })];
  const row = turnRows(list)[0]!; assert.equal(row.evidence.browser?.unavailable, true);
  assert.match(row.notice, /模型请求未正常完成/); assert.equal(row.evidence.browser?.pages, undefined);
  const dom = new JSDOM('<body/>'); t.after(() => dom.window.close());
  const view = createTurnEvidence(dom.window.document, () => assert.fail('No unsupported link is made clickable')); dom.window.document.body.append(view.element);
  view.update(row.evidence); assert.equal(view.element.hidden, true);
  assert.equal(view.element.querySelectorAll('a').length, 0); assert.deepEqual(turnRows(structuredClone(list)), [row]);
  assert.doesNotMatch(conversationText(list), /本轮未向模型提供该页正文|可稍后再试/);
});

test('three supplied webpages remain material records, never claimed answer citations', t => {
  const supplied = event('user/message', { content: [], source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: BROWSER_TURN_SECTION,
    text: JSON.stringify({ schema: BROWSER_TURN_SCHEMA, status: 'ready', capabilities: { webpage: true },
      sources: [1, 2, 3].map(n => ({ id: `page-${n}`, documentId: `document-${n}`, title: `页面${n}`, url: `https://example.test/${n}`,
        capturedAt: '2026-11-12T00:00:00Z', text: '本轮材料', truncated: false })) }) }] } });
  const row = turnRows([event('turn/start', { turn: 1 }), supplied, answer(1, 1, '只回答页面2的事实')])[0]!;
  const dom = new JSDOM('<body/>'); t.after(() => dom.window.close()); const view = createTurnEvidence(dom.window.document, () => {}); dom.window.document.body.append(view.element);
  view.update(row.evidence); assert.equal(view.element.querySelector('.source-toggle')?.getAttribute('aria-label'), '查看来源，3项');
  assert.doesNotMatch(view.element.querySelector('.source-toggle')!.textContent!, /引用|本轮资料/); assert.equal(view.element.querySelectorAll('a').length, 3);
  assert.match(conversationText([event('turn/start', { turn: 1 }), supplied, answer(1, 1, '只回答页面2的事实')]), /本轮资料（不表示答案逐项引用）/);
});

test('multi-step live/final updates preserve a disclosure and focused links while partial search failures stay distinct', t => {
  const dom = new JSDOM('<!doctype html><body></body>'); t.after(() => dom.window.close());
  const opened: string[] = []; const view = createTurnEvidence(dom.window.document, url => opened.push(url)); dom.window.document.body.append(view.element);
  const events = [event('turn/start', { turn: 1 }), context(1, true), call(1, 1), result(1, 1, 'https://found.test/')];
  view.update(turnRows(events)[0]!.evidence); installDialogSupport(dom.window);
  (view.element.querySelector('.source-toggle') as HTMLButtonElement).click();
  const link = view.element.querySelector<HTMLAnchorElement>('.search-sources a')!; link.focus();
  events.push(event('assistant/live-chunk', { turn: 1, step: 2, attemptId: 'attempt', chunk: { type: 'text-delta', text: '答' } }),
    answer(1, 2, '答案'), call(1, 3), result(1, 3, 'https://unused.test/', true), event('turn/end', { turn: 1, reason: { kind: 'aborted' } }));
  view.update(turnRows(events)[0]!.evidence);
  const finalLink = view.element.querySelector<HTMLAnchorElement>('.search-sources a')!; finalLink.focus();
  view.update(turnRows(events)[0]!.evidence);
  assert.equal(view.element.querySelector('dialog')!.open, true); assert.equal(view.element.querySelector('.search-sources a'), finalLink);
  assert.equal(dom.window.document.activeElement, finalLink); assert.equal(view.element.querySelectorAll('.search-sources').length, 2);
  assert.equal(view.element.querySelectorAll('a').length, 2, 'one page snapshot and one successful search, no failed-result URL');
  assert.ok(view.element.querySelector('.source-toggle')?.getAttribute('aria-label')?.includes('检索未完成')); finalLink.click(); assert.deepEqual(opened, ['https://found.test/']);
});

test('completion announcements follow a completed official turn, never an intermediate tool step or aborted turn', () => {
  const events = [event('turn/start', { turn: 1 }), answer(1, 1, ''), call(1, 1), result(1, 1, 'https://found.test/'), answer(1, 2, '结论')];
  assert.equal(projectTranscript(events).finals.size, 0);
  assert.equal(projectTranscript([...events, event('turn/end', { turn: 1, reason: { kind: 'aborted' } })]).finals.size, 0);
  assert.deepEqual([...projectTranscript([...events, event('turn/end', { turn: 1, reason: { kind: 'completed' } })]).finals], ['turn:1']);
});

test('stopped search without page context, text or a tool result still ends its evidence-only row', () => {
  const rows = turnRows([event('turn/start', { turn: 1 }), call(1, 1), event('turn/end', { turn: 1, reason: { kind: 'aborted' } })]);
  assert.equal(rows.length, 1); assert.equal(rows[0]!.ended, true); assert.equal(rows[0]!.answers.length, 0);
  assert.equal(rows[0]!.evidence.searches[0]!.display.error, 'search-interrupted');
});

test('official non-success endings stay visible without inventing text, sources or completion', () => {
  for (const kind of ['error', 'aborted', 'max-tokens', 'blocked', 'interrupted'] as const) {
    const events = [event('turn/start', { turn: 1 }), event('turn/end', { turn: 1, reason: { kind } })];
    const projection = projectTranscript(events); const rows = projection.rows.filter(row => row.kind === 'turn');
    assert.equal(rows.length, 1, `${kind} must not vanish from history`); assert.equal(rows[0]!.ended, true);
    assert.ok(rows[0]!.notice); assert.deepEqual(rows[0]!.answers, []); assert.deepEqual(rows[0]!.evidence, { searches: [] });
    assert.equal(projection.finals.size, 0, `${kind} must not announce successful completion`);
  }
});

test('cold recovery explains the unknown result of the exact approved workspace action', () => {
  const action = 'mcp__playwright-mcp__browser_navigate';
  const opened = [event('turn/start', { turn: 1 }), event('step/start', { turn: 1, step: 1 }), call(1, 1, action)];
  const asked = event('approval/asked', { id: 'approval', toolName: action, callId: 'call-0' });
  const approved = event('approval/decided', { id: 'approval', outcome: 'allowed-once' });
  const recovered = event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'call-0', isError: true },
    error: { code: 'TOOL_OUTCOME_UNKNOWN', message: 'PRIVATE RESULT' } });
  const ended = event('turn/end', { turn: 1, reason: { kind: 'interrupted' } });
  const next = [event('turn/start', { turn: 2 }), answer(2, 1, '新一轮正常回答'),
    event('turn/end', { turn: 2, reason: { kind: 'completed' } })];
  const history = [...opened, asked, approved, recovered, ended, ...next];
  const rows = turnRows(history);
  assert.match(rows[0]!.notice, /已批准的网页操作结果未知.*核对页面状态/);
  assert.equal(rows[1]!.notice, '');
  assert.doesNotMatch(conversationText(history), /PRIVATE RESULT/);
  assert.deepEqual(turnRows(structuredClone(history)), rows);
  const rejected = event('approval/decided', { id: 'approval', outcome: 'rejected' });
  const differentCall = event('approval/asked', { id: 'approval', toolName: action, callId: 'another-call' });
  for (const unverified of [[asked, rejected], [differentCall, approved], []]) {
    assert.equal(turnRows([...opened, ...unverified, recovered, ended])[0]!.notice, '这轮回答已中断，可以重新提问。');
  }
});

test('unknown workspace action outcome survives a stop or a reply after revocation', () => {
  const action = 'mcp__playwright-mcp__browser_click';
  const opened = [event('turn/start', { turn: 1 }), event('step/start', { turn: 1, step: 1 }), call(1, 1, action),
    event('approval/asked', { id: 'approval', toolName: action, callId: 'call-0' }),
    event('approval/decided', { id: 'approval', outcome: 'allowed-once' })];
  const result = (code: string) => event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'call-0', isError: true },
    error: { code, name: 'AbortError' } });
  const stopped = event('turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } });
  const replied = [event('step/start', { turn: 1, step: 2 }), answer(1, 2, '需要核对。'),
    event('turn/end', { turn: 1, reason: { kind: 'completed' } })];
  for (const ending of [[stopped], replied])
    assert.match(turnRows([...opened, result('TOOL_OUTCOME_UNKNOWN'), ...ending])[0]!.notice, /已批准的网页操作结果未知/);
  assert.equal(turnRows([...opened, result('ABORTED_BEFORE_DISPATCH'), stopped])[0]!.notice, '本轮已停止。');
  const invalidFinal = event('turn/end', { turn: 1, reason: { kind: 'error',
    error: { code: 'AEGIS_BROWSER_FINAL_TOOL_CALL', message: 'PRIVATE DETAIL' } } });
  const history = [...opened, result('TOOL_OUTCOME_UNKNOWN'), ...replied.slice(0, -1), invalidFinal,
    event('turn/start', { turn: 2 }), answer(2, 1, '普通聊天'), event('turn/end', { turn: 2, reason: { kind: 'completed' } })];
  const rows = turnRows(history);
  assert.match(rows[0]!.notice, /已批准的网页操作结果未知.*额外操作未执行/);
  assert.deepEqual(rows[0]!.answers.map(answer => answer.text), ['需要核对。']);
  assert.equal(rows[1]!.notice, '');
  assert.deepEqual([...projectTranscript(history).finals], ['turn:2']);
  assert.doesNotMatch(conversationText(history), /PRIVATE DETAIL/);
});

test('context overflow uses official failure codes while preserving earlier text, evidence and later turns', () => {
  const events = [event('turn/start', { turn: 1 }), context(1, true), answer(1, 1, '已核实的部分'),
    event('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'PRIVATE PROVIDER DETAIL' } } }),
    event('turn/start', { turn: 2 }), answer(2, 1, '普通聊天'), event('turn/end', { turn: 2, reason: { kind: 'completed' } })];
  const projection = projectTranscript(events), rows = turnRows(events);
  assert.match(rows[0]!.notice, /上下文空间/); assert.match(rows[0]!.notice, /新建对话/);
  assert.deepEqual(rows[0]!.answers.map(answer => answer.text), ['已核实的部分']);
  assert.equal(rows[0]!.evidence.browser?.pages?.[0]?.url, 'https://example.test/v1');
  assert.equal(rows[1]!.notice, ''); assert.deepEqual([...projection.finals], ['turn:2']);
  assert.match(conversationText(events), /上下文空间/); assert.doesNotMatch(conversationText(events), /PRIVATE PROVIDER DETAIL/);
  assert.deepEqual(projectTranscript(structuredClone(events)).rows, projection.rows, 'replay does not retry, drop content or change the notice');
  for (const error of [undefined, { code: 'UNKNOWN', message: 'CONTEXT_WINDOW_EXCEEDED INVALID_CREDENTIAL MISSING_CREDENTIAL' }]) {
    assert.equal(turnRows([event('turn/start', { turn: 1 }), event('turn/end', { turn: 1, reason: { kind: 'error', error } })])[0]!.notice,
      '这轮回答未能完成，请重试。', 'legacy and unknown failures must not be reclassified from their message');
  }
});

test('network and service notices follow formal codes, preserve partial output, and do not leak provider prose', () => {
  const cases = [['INVALID_CREDENTIAL', /Key.*格式/], ['MISSING_CREDENTIAL', /Key|凭据/], ['AUTH', /访问权限/], ['RATE_LIMIT', /调用上限.*额度/], ['SERVER', /暂时不可用/],
    ['TRANSPORT', /网络或代理/], ['STREAM_CLOSED', /网络或代理/], ['EMPTY_RESPONSE', /正文/], ['PI_AI_ERROR', /服务配置/]] as const;
  for (const [code, expected] of cases) {
    const events = [event('turn/start', { turn: 1 }), answer(1, 1, '已收到的部分'),
      event('turn/end', { turn: 1, reason: { kind: 'error', error: { code, message: 'PRIVATE DETAIL CONTEXT_WINDOW_EXCEEDED TIMEOUT' } } }),
      event('turn/start', { turn: 2 }), answer(2, 1, '恢复后的回答'), event('turn/end', { turn: 2, reason: { kind: 'completed' } })];
    const rows = turnRows(events); assert.match(rows[0]!.notice, expected);
    assert.doesNotMatch(rows[0]!.notice, /上下文空间|PRIVATE DETAIL/);
    assert.deepEqual(rows[0]!.answers.map(value => value.text), ['已收到的部分']);
    assert.equal(rows[1]!.notice, ''); assert.deepEqual([...projectTranscript(events).finals], ['turn:2']);
    assert.doesNotMatch(conversationText(events), /PRIVATE DETAIL/);
  }
});

test('formal timeout keeps partial text, survives replay and does not poison the next turn', () => {
  const events = [event('turn/start', { turn: 1 }), answer(1, 1, '已收到的正文'),
    event('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'TIMEOUT', message: 'PRIVATE DETAIL' } } }),
    event('turn/start', { turn: 2 }), answer(2, 1, '后续正常回答'), event('turn/end', { turn: 2, reason: { kind: 'completed' } })];
  const rows = turnRows(events);
  assert.equal(rows[0]!.notice, '等待模型输出超时，请稍后重试。');
  assert.deepEqual(rows[0]!.answers.map(answer => answer.text), ['已收到的正文']);
  assert.equal(rows[1]!.notice, ''); assert.deepEqual([...projectTranscript(events).finals], ['turn:2']);
  assert.deepEqual(turnRows(structuredClone(events)), rows);
  assert.doesNotMatch(conversationText(events), /PRIVATE DETAIL/);
  const unrelated = [event('turn/start', { turn: 1 }), event('turn/end', { turn: 1,
    reason: { kind: 'error', error: { code: 'UNKNOWN', message: 'TIMEOUT' } } })];
  assert.equal(turnRows(unrelated)[0]!.notice, '这轮回答未能完成，请重试。');
});

test('failed official attempts retain only final-attempt display text without leaking reasoning or duplicating retries', () => {
  const attempt = (text: string, step = 1) => event('assistant/attempt', { turn: 1, step, stream: [
    { type: 'text-chunks', time0: 1, index: 0, dt: [1], texts: [text, '末段'] },
    { type: 'reasoning-chunks', time0: 1, index: 1, dt: [], texts: ['PRIVATE REASONING'] },
    { type: 'chunk', time: 2, chunk: { type: 'block-end', index: 2,
      block: { type: 'tool-call', id: 'not-executed', name: 'PRIVATE TOOL', arguments: '{}' } } },
  ] });
  const live = event('assistant/live-chunk', { turn: 1, step: 1, attemptId: 'old', chunk: { type: 'text-delta', index: 0, text: 'stale-live' } });
  const failed = event('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'TIMEOUT' } } });
  const events = [event('turn/start', { turn: 1 }), live, attempt('旧尝试'), attempt('部分正文'), failed];
  const rows = turnRows(events);
  assert.deepEqual(rows[0]!.answers.map(answer => answer.text), ['部分正文末段']);
  assert.deepEqual([...projectTranscript(events).finals], []);
  assert.match(conversationText(events), /部分正文末段/);
  assert.doesNotMatch(conversationText(events), /PRIVATE|旧尝试|stale-live/);
  assert.deepEqual(turnRows(structuredClone(events)), rows, 'cold log replay uses the same durable attempt');
  const completed = [...events.slice(0, -1), answer(1, 1, '重试成功'), event('turn/end', { turn: 1, reason: { kind: 'completed' } })];
  assert.deepEqual(turnRows(completed)[0]!.answers.map(answer => answer.text), ['重试成功']);
  assert.deepEqual(turnRows(events.slice(0, -1))[0]!.answers.map(answer => answer.text), ['stale-live'], 'an ongoing attempt must not be reintroduced as a completed answer');
});

test('length endings distinguish retained text from no visible answer without claiming the final step was truncated', () => {
  for (const text of ['已输出的部分', '', ' \n\t']) {
    const events = [event('turn/start', { turn: 1 }), answer(1, 1, text),
      event('turn/end', { turn: 1, reason: { kind: 'max-tokens' } })];
    const row = turnRows(events)[0]!;
    assert.equal(projectTranscript(events).finals.size, 0);
    if (text.trim()) {
      assert.match(row.notice, /有生成步骤达到长度限制/); assert.match(row.notice, /可能不完整/);
      assert.deepEqual(row.answers.map(answer => answer.text), [text], 'existing text remains copyable as original text');
    } else assert.match(row.notice, /未返回文字回答/);
  }
  const reasoningOnly = [event('turn/start', { turn: 1 }), event('assistant/message', { turn: 1, step: 1,
    message: { content: [{ type: 'reasoning', text: 'PRIVATE REASONING' }] } }),
    event('turn/end', { turn: 1, reason: { kind: 'max-tokens' } })];
  assert.match(turnRows(reasoningOnly)[0]!.notice, /未返回文字回答/);
  assert.doesNotMatch(conversationText(reasoningOnly), /PRIVATE REASONING/);
  const continued = [event('turn/start', { turn: 1 }), answer(1, 1, '先前步骤的文字'), answer(1, 2, '后续步骤正常结束的文字'),
    event('turn/end', { turn: 1, reason: { kind: 'max-tokens' } })];
  assert.match(turnRows(continued)[0]!.notice, /有生成步骤/);
  assert.deepEqual(turnRows(continued)[0]!.answers.map(answer => answer.text), ['先前步骤的文字', '后续步骤正常结束的文字']);
  assert.equal(projectTranscript(continued).finals.size, 0, 'a later answer cannot override the official capped-turn terminal');
});

test('whitespace is not a visible answer or a successful completion announcement', () => {
  const events = [event('turn/start', { turn: 1 }), answer(1, 1, ' \n\t')];
  assert.equal(projectTranscript(events).activeHasText, false);
  const completed = projectTranscript([...events, event('turn/end', { turn: 1, reason: { kind: 'completed' } })]);
  assert.equal(completed.finals.size, 0); assert.match(completed.rows.find(row => row.kind === 'turn')!.notice, /未返回文字回答/);
});

test('progress uses this turn actual search arguments and received material, never an older turn', () => {
  const events = [event('turn/start', { turn: 1 }), context(1, true)];
  assert.equal(projectTranscript(events).progressText, '正在等待模型响应…');
  const search = event('tool/call', { turn: 1, step: 1, callId: 'call-0', name: 'web_search',
    arguments: JSON.stringify({ queries: ['official sync pricing'] }) });
  assert.equal(projectTranscript([...events, search]).progressText, '正在搜索「official sync pricing」…');
  assert.equal(projectTranscript([...events, search, result(1, 1, 'https://found.test/')]).progressText, '正在等待模型响应…');
  assert.equal(projectTranscript([...events, search, event('turn/end', { turn: 1, reason: { kind: 'aborted' } }), search]).progressText, '');
  const next = [...events, search, event('turn/start', { turn: 2 }), context(2, false), search];
  assert.equal(projectTranscript(next).progressText, '正在等待模型响应…');
  assert.equal(projectTranscript(next).searchInProgress, false, 'late or unfinished old calls cannot mark the new turn busy');
});

test('search progress bounds external labels and malformed arguments fall back without rendering invented queries', () => {
  const pending = (args: unknown) => projectTranscript([event('turn/start', { turn: 1 }),
    event('tool/call', { turn: 1, step: 1, callId: 'call-0', name: 'web_search', arguments: args })]);
  assert.equal(pending(JSON.stringify({ query: 'single public query' })).progressText, '正在搜索「single public query」…');
  for (const args of ['invalid json', '{}', JSON.stringify({ queries: [] }), JSON.stringify({ queries: ['a', 'b'] }),
    JSON.stringify({ queries: [null] }), 'x'.repeat(4097)]) {
    assert.equal(pending(args).progressText, '正在搜索信息…');
  }
  const label = pending(JSON.stringify({ queries: ['\u202e\n  ' + '🧭'.repeat(70) + '\u0000'] })).progressText;
  assert.equal(label, `正在搜索「${'🧭'.repeat(40)}」…`);
  assert.doesNotMatch(label, /[\p{Cc}\p{Cf}]/u);
});

test('progress survives independent running/event delivery, while a terminal or newer turn fences stale captions', () => {
  const events = [event('turn/start', { turn: 1 }), event('tool/call', { turn: 1, step: 1, callId: 'call-0', name: 'web_search',
    arguments: JSON.stringify({ queries: ['official pricing'] }) })].map((value, index) => event(value.type, value.data, index + 1));
  const entries = events.map(event => ({ event }));
  const facts = projectTranscript(events);
  assert.equal(presentTurnProgress(entries, facts, { running: false, connected: true }).hidden, true);
  const visible = presentTurnProgress(entries, facts, { running: true, connected: true });
  assert.equal(visible.hidden, false); assert.equal(visible.text, '正在搜索「official pricing」…');
  const stopping = { running: true, connected: true, stop: { turn: 1, after: 2 } };
  assert.equal(presentTurnProgress(entries, facts, stopping).text, '正在停止…', 'an accepted cancel receipt is not a terminal event');
  assert.equal(presentTurnProgress(entries, facts, stopping).stopping, true);
  const end = event('turn/end', { turn: 1, reason: { kind: 'aborted' } }, 3);
  const ended = presentTurnProgress([...entries, { event: end }], facts, stopping);
  assert.equal(ended.hidden, true, 'terminal before running=false and before the next render frame wins immediately');
  assert.equal(ended.stopping, false);
  const next = event('turn/start', { turn: 2 }, 4);
  const switched = presentTurnProgress([...entries, { event: end }, { event: next }], facts, stopping);
  assert.equal(switched.text, '正在准备本轮请求…', 'a new turn cannot borrow the previous frame query or stop intent');
  assert.equal(switched.stopping, false);
  assert.equal(presentTurnProgress(entries, facts, { running: true, connected: false }).hidden, true);
});

test('thinking caption requires current live reasoning and clears on answer, settlement, search, stop and next turn', () => {
  const start = event('turn/start', { turn: 1 }, 1);
  const live = (turn: number, step: number, chunk: unknown) => event('assistant/live-chunk', { turn, step, attemptId: 'a', chunk }, 2);
  const thinking = live(1, 1, { type: 'reasoning-delta', index: 0, text: 'PRIVATE REASONING' });
  const projected = projectTranscript([start, thinking]);
  assert.equal(projected.progressText, '正在思考…'); assert.equal(projected.thinkingInProgress, true);
  assert.equal(JSON.stringify(projected.rows).includes('PRIVATE REASONING'), false);
  assert.equal(projectTranscript([start]).progressText, '正在准备本轮请求…', 'a selected switch is not live evidence');
  const text = live(1, 1, { type: 'text-delta', index: 1, text: 'answer' });
  const answered = projectTranscript([start, thinking, text]); assert.equal(answered.thinkingInProgress, false);
  assert.equal(presentTurnProgress([start, thinking, text].map(event => ({ event })), answered, { running: true, connected: true }).hidden, true);
  for (const ending of [event('assistant/message', { turn: 1, step: 1, message: { content: [{ type: 'reasoning', text: 'PRIVATE REASONING' }] } }),
    event('assistant/attempt', { turn: 1, step: 1, stream: [] }), live(1, 1, { type: 'finish', reason: { kind: 'stop' } }),
    event('turn/end', { turn: 1, reason: { kind: 'aborted' } }), event('step/start', { turn: 1, step: 2 }), event('turn/start', { turn: 2 })]) {
    assert.equal(projectTranscript([start, thinking, ending]).thinkingInProgress, false, ending.type);
  }
  assert.match(projectTranscript([start, thinking, call(1, 1)]).progressText, /正在搜索/);
  const laterStep = [start, text, event('step/start', { turn: 1, step: 2 }), live(1, 2, { type: 'reasoning-delta', index: 0, text: 'later' })];
  assert.equal(presentTurnProgress(laterStep.map(event => ({ event })), projectTranscript(laterStep), { running: true, connected: true }).hidden, false, 'reasoning after a tool step stays visible despite earlier text');
  assert.equal(projectTranscript([...laterStep, live(1, 1, { type: 'text-delta', index: 1, text: 'late old text' })]).thinkingInProgress, true);
  assert.equal(presentTurnProgress([start, thinking].map(event => ({ event })), projected, { running: true, connected: true, stop: { turn: 1, after: 2 } }).text, '正在停止…');
});

test('task progress exposes only delivered skills, distinct nonempty reads without a timer, never completion', () => {
 const start=event('turn/start',{turn:1});
 const loaded=event('user/message',{content:[],source:{kind:'skill-invocation',form:'instructions',name:'read-evidence'}});
 const read=(step:number,offset:number,text:string)=>[
  event('tool/call',{turn:1,step,callId:'r',name:'read_page',arguments:'{}'}),
  event('tool/result',{turn:1,step,message:{toolCallId:'r',isError:false},meta:{kind:'aegis-page-read.v1',operation:'read',sourceId:'A',documentId:'doc-1',
   title:'原页',url:'https://example.test/',capturedAt:'2026-11-13T00:00:00Z',contentVersion:'a'.repeat(64),offset,endOffset:offset+text.length,snippet:text,matchCount:0,scanTruncated:false}}),
 ];
 const events=[start,loaded,...read(1,10,'正文'),...read(2,10,'正文'),...read(3,12,'')];
 const projected=projectTranscript(events);assert.deepEqual(projected.loadedSkills,['网页取证']);assert.equal(projected.progressText,'正在等待模型响应…');assert.doesNotMatch(projected.progressText,/完成|全文/);
 const presented=presentTurnProgress(events.map(event=>({event})),projected,{running:true,connected:true});
 assert.match(presented.text,/网页取证/);assert.doesNotMatch(presented.text,/·|1分5秒/);assert.equal(presented.hidden,false);
 const next=projectTranscript([...events,event('turn/start',{turn:2})]);assert.deepEqual(next.loadedSkills,[]);assert.equal(next.progressText,'正在准备本轮请求…');
 const failed=[start,call(1,1,'skill'),event('tool/result',{turn:1,step:1,message:{toolCallId:'call-0',isError:true}})];assert.deepEqual(projectTranscript(failed).loadedSkills,[]);
});

test('progress names delivered current-turn sources and pending operations without exposing fill values or borrowing an old source', () => {
  const start = event('turn/start', { turn: 1 }), supplied = context(1, true);
  const ready = projectTranscript([start, supplied]);
  assert.equal(ready.progressText, '正在等待模型响应…');
  assert.doesNotMatch(ready.progressText, /PRIVATE-BODY|全文|已完成/);
  const pending = (name: string, args: unknown) => projectTranscript([start, supplied,
    event('tool/call', { turn: 1, step: 1, callId: 'pending', name, arguments: JSON.stringify(args) })]);
  assert.match(pending('read_page', { source_id: 'A' }).progressText, /查阅.*当时的网页/);
  const fill = pending('browser_action', { source_id: 'A', operation: 'fill', text: 'PRIVATE-FILL-VALUE', ref: 'PRIVATE-REF', node_id: 42 });
  assert.match(fill.progressText, /操作.*当时的网页/); assert.doesNotMatch(fill.progressText, /PRIVATE|42/);
  const preparing = projectTranscript([start, supplied,
    event('tool/call', { turn: 1, step: 1, callId: 'op', name: 'browser_action', arguments: '{"source_id":"A","operation":"fill"}' }),
    event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'op', isError: false } })]);
  assert.equal(preparing.progressText, '正在操作《当时的网页》网页…');
  assert.doesNotMatch(presentTurnProgress([start, supplied].map(event => ({ event })), preparing,
    { running: true, connected: true }).text, /·|秒|等待模型/);
  assert.match(pending('browser_select_option', { source_id: 'A', value: 'PRIVATE-OPTION' }).progressText, /操作.*当时的网页/);
  assert.match(pending('read_document', {}).progressText, /读取.*文档/);
  assert.match(pending('create_file', {}).progressText, /生成.*文件/);
  assert.doesNotMatch(pending('read_page', { source_id: 'unknown' }).progressText, /当时的网页/);
  const concurrent = projectTranscript([start, supplied,
    event('tool/call', { turn: 1, step: 1, callId: 'r1', name: 'read_page', arguments: '{"source_id":"A"}' }),
    event('tool/call', { turn: 1, step: 1, callId: 'r2', name: 'read_page', arguments: '{"source_id":"B"}' })]);
  assert.match(concurrent.progressText, /2 项工具调用/);
  const next = projectTranscript([start, supplied, event('turn/end', { turn: 1, reason: { kind: 'completed' } }), event('turn/start', { turn: 2 })]);
  assert.doesNotMatch(next.progressText, /当时的网页|PRIVATE/); assert.match(next.progressText, /准备.*请求/);
});

test('checked-state calls and verified results keep current-page operation progress without claiming task completion', () => {
  for (const action of ['clicked-once', 'none'] as const) {
    const events = [event('turn/start', { turn: 1 }, 1), context(1, true), answer(1, 1, '先检查当前状态'),
      event('tool/call', { turn: 1, step: 2, callId: 'checked', name: 'browser_set_checked',
        arguments: JSON.stringify({ source_id: 'A', ref: 'PRIVATE-OBSERVATION-REF', node_id: 7, checked: true }) }, 4)];
    const pending = projectTranscript(events);
    assert.equal(pending.progressText, '正在操作《当时的网页》网页…', 'a delivered call is webpage operation activity');
    assert.equal(presentTurnProgress(events.map(event => ({ event })), pending, { running: true, connected: true }).hidden, false);
    events.push(event('tool/result', { turn: 1, step: 2, message: { toolCallId: 'checked', isError: false, content: [{ type: 'text',
      text: JSON.stringify({ sourceId: 'A', documentId: 'doc-1', node_id: 7, desired_checked: true, before_checked: action === 'none',
        status: 'verified', action, after_checked: true }) }] } }, 5));
    const verified = projectTranscript(events);
    assert.equal(verified.progressText, '正在操作《当时的网页》网页…', `${action} result retains the accepted CU activity owner`);
    assert.equal(verified.activeTurn, 1); assert.equal(verified.finals.size, 0);
    assert.equal(verified.rows.find(row => row.kind === 'turn')?.ended, false);
    assert.equal(presentTurnProgress(events.map(event => ({ event })), verified, { running: true, connected: true }).hidden, false);
    assert.doesNotMatch(verified.progressText, /PRIVATE|verified|完成|7/);
  }
});

test('checked-state progress clears on formal stop and next turn, ignores late old tools, and leaves ordinary chat unchanged', () => {
  const events = [event('turn/start', { turn: 1 }, 1), context(1, true),
    event('tool/call', { turn: 1, step: 1, callId: 'checked', name: 'browser_set_checked', arguments: '{"source_id":"A","checked":true}' }, 3),
    event('tool/result', { turn: 1, step: 1, message: { toolCallId: 'checked', isError: false, content: [{ type: 'text',
      text: JSON.stringify({ sourceId: 'A', documentId: 'doc-1', node_id: 7, desired_checked: true, before_checked: true,
        status: 'verified', action: 'none', after_checked: true }) }] } }, 4)];
  const facts = projectTranscript(events), stop = { turn: 1, after: 4 };
  assert.equal(facts.progressText, '正在操作《当时的网页》网页…');
  assert.equal(presentTurnProgress(events.map(event => ({ event })), facts, { running: true, connected: true, stop }).text, '正在停止…');
  events.push(event('turn/end', { turn: 1, reason: { kind: 'aborted' } }, 5));
  const stopped = projectTranscript(events);
  assert.equal(stopped.activeTurn, undefined); assert.equal(stopped.progressText, ''); assert.equal(stopped.finals.size, 0);
  const settled = presentTurnProgress(events.map(event => ({ event })), facts, { running: true, connected: true, stop });
  assert.equal(settled.hidden, true); assert.equal(settled.stopping, false);
  events.push(event('turn/start', { turn: 2 }, 6));
  events.push(event('tool/call', { turn: 1, step: 2, callId: 'late', name: 'browser_set_checked', arguments: '{"source_id":"A","checked":false}' }, 7),
    event('tool/result', { turn: 1, step: 2, message: { toolCallId: 'late', isError: false } }, 8));
  const next = projectTranscript(events);
  assert.equal(next.progressText, '正在准备本轮请求…'); assert.equal(next.activeTurn, 2);
  assert.equal(presentTurnProgress(events.map(event => ({ event })), facts, { running: true, connected: true, stop }).text, '正在准备本轮请求…');
  assert.doesNotMatch(next.progressText, /操作|当时的网页/);
  events.push(answer(2, 1, '普通聊天回答'), event('turn/end', { turn: 2, reason: { kind: 'completed' } }, 10));
  const chat = projectTranscript(events);
  assert.equal(chat.progressText, ''); assert.deepEqual([...chat.finals], ['turn:2']);
  const chatTurn = chat.rows.find(row => row.kind === 'turn' && row.turn === 2);
  assert.ok(chatTurn && chatTurn.kind === 'turn'); assert.equal(chatTurn.notice, '');
});

test('no material means no sources button, including an aborted page preparation; search results still appear', t=>{
 const dom=new JSDOM('<body/>');t.after(()=>dom.window.close());installDialogSupport(dom.window);
 const view=createTurnEvidence(dom.window.document,()=>{});dom.window.document.body.append(view.element);
 view.update({searches:[],browser:{label:'没有正文',details:'',unavailable:true}});assert.equal(view.element.hidden,true);
 view.update({searches:[],browser:{label:'只有元数据',details:'',pages:[{title:'空页',url:'https://example.test/',capturedAt:'2026-11-13T00:00:00Z',truncated:false,snippet:''}]}});assert.equal(view.element.hidden,true);
 view.update(turnRows([event('turn/start',{turn:1}),call(1,1),result(1,1,'https://result.test/')])[0]!.evidence);assert.equal(view.element.hidden,false);
 (view.element.querySelector('.source-toggle') as HTMLButtonElement).click();assert.equal(view.element.querySelector('dialog')!.open,true);
 view.update({searches:[],pageReadFailed:true});assert.equal(view.element.hidden,false);assert.equal(view.element.querySelector<HTMLButtonElement>('.source-toggle')!.hidden,true);assert.equal(view.element.querySelector('.search-status')!.textContent,'网页读取遇到问题');assert.equal(view.element.querySelector('dialog')!.open,false);
});

// Pending MCP tools own the visible phase until their official result arrives.
// This uses the minimal formal shape of paper-g41m1 seq85/86/87, with synthetic
// ids/arguments and no source body, URL token, download path or credential.
const mcpProgressKinds = [
  { kind: 'read', name: 'mcp__playwright-mcp__browser_snapshot', args: { depth: 2 } },
  { kind: 'write', name: 'mcp__playwright-mcp__browser_navigate', args: { url: 'https://example.test/next' } },
  { kind: 'download', name: 'mcp__playwright-mcp__browser_save_link', args: { target: 'e7' } },
] as const;
const mcpProgressResult = (turn: number, step: number, callId: string, seq: number) => event('tool/result', {
  turn, step, message: { toolCallId: callId, isError: false, content: [{ type: 'text', text: 'CONTROLLED TOOL RECEIPT' }] },
}, seq);
const expectMcpToolPhase = (events: readonly TranscriptEvent[]) => {
  const facts = projectTranscript(events);
  assert.ok(facts.progressText.trim(), 'a formal pending tool must expose an active phase');
  assert.doesNotMatch(facts.progressText, /等待模型|准备本轮请求|已完成|已保存|已下载|可下载/,
    'pending tool work is neither a model wait nor a completed business result');
  assert.match(facts.progressText, /工具|网页|页面|下载|文件|操作|快照|浏览器/,
    'progress must identify tool/browser work without prescribing a particular label');
  return facts;
};

for (const tool of mcpProgressKinds) test('a formal ' + tool.kind + ' MCP call owns progress until its matching official result', () => {
  const callId = 'progress-' + tool.kind;
  const pending = [event('turn/start', { turn: 3 }, 80), event('step/start', { turn: 3, step: 2 }, 83),
    event('tool/call', { turn: 3, step: 2, callId, name: tool.name, arguments: JSON.stringify(tool.args) }, 85)];
  const before = expectMcpToolPhase(pending);
  const visible = presentTurnProgress(pending.map(event => ({ event })), before,
    { running: true, connected: true }, pending[0]!.time + 20_000);
  assert.equal(visible.hidden, false); assert.match(visible.text, /20秒/);
  assert.doesNotMatch(visible.text, /等待模型|已完成|已保存|已下载|可下载/);
  assert.equal(projectTranscript([...pending, mcpProgressResult(3, 2, 'another-call', 86)]).progressText, before.progressText,
    'another call result cannot settle this pending tool');
  const returned = projectTranscript([...pending, mcpProgressResult(3, 2, callId, 87)]);
  assert.equal(returned.progressText, '正在等待模型响应…', 'only the matching official result hands progress back to the model');
});

test('MCP download progress follows approval, result, stop and turn ownership without borrowing late decisions', () => {
  const name = 'mcp__playwright-mcp__browser_save_link', callId = 'progress-download-call', approvalId = 'progress-download-approval';
  const opened = [event('turn/start', { turn: 3 }, 80), event('step/start', { turn: 3, step: 2 }, 83),
    event('tool/call', { turn: 3, step: 2, callId, name, arguments: '{"target":"e7"}' }, 85)];
  const asked = event('approval/asked', { id: approvalId, toolName: name, callId }, 86);
  const approved = event('approval/decided', { id: approvalId, outcome: 'allowed-once' }, 87);
  const waiting = [...opened, asked], waitingFacts = projectTranscript(waiting);
  assert.match(waitingFacts.progressText, /等待.*(?:确认|批准)|请.*确认/,
    'an asked approval is waiting for the user rather than waiting for the model');
  assert.doesNotMatch(waitingFacts.progressText, /等待模型|已完成|已保存|已下载/);
  assert.equal(projectTranscript([...waiting, event('approval/decided', { id: 'unrelated-approval', outcome: 'allowed-once' }, 87)]).progressText,
    waitingFacts.progressText, 'an unrelated approval id does not advance the download');
  const refused = [...waiting, event('approval/decided', { id: approvalId, outcome: 'rejected' }, 87)];
  const refusedFacts = expectMcpToolPhase(refused);
  assert.doesNotMatch(refusedFacts.progressText, /等待.*(?:确认|批准)|请.*确认|正在(?:下载|保存)|下载中|保存中/,
    'a refusal waits for the tool to settle without claiming that the download began');
  const refusedResult = event('tool/result', { turn: 3, step: 2,
    message: { toolCallId: callId, isError: true, content: [{ type: 'text', text: 'CONTROLLED APPROVAL REFUSAL' }] } }, 88);
  assert.equal(projectTranscript([...refused, refusedResult]).progressText, '正在等待模型响应…');
  const executing = [...waiting, approved], executingFacts = expectMcpToolPhase(executing);
  assert.doesNotMatch(executingFacts.progressText, /等待.*(?:确认|批准)|请.*确认/,
    'approval advances to the pending tool phase, not back to a confirmation or model wait');
  assert.equal(projectTranscript([...executing, mcpProgressResult(3, 2, 'unrelated-call', 88)]).progressText,
    executingFacts.progressText);
  const result = mcpProgressResult(3, 2, callId, 88);
  assert.equal(projectTranscript([...executing, result]).progressText, '正在等待模型响应…');

  const stop = { turn: 3, after: 87 };
  assert.equal(presentTurnProgress(executing.map(event => ({ event })), executingFacts,
    { running: true, connected: true, stop }).text, '正在停止…');
  const stopped = [...executing, event('turn/end', { turn: 3, reason: { kind: 'aborted', reason: { kind: 'user' } } }, 89)];
  const stoppedFacts = projectTranscript(stopped);
  assert.equal(stoppedFacts.progressText, ''); assert.equal(stoppedFacts.activeTurn, undefined); assert.equal(stoppedFacts.finals.size, 0);
  assert.equal(presentTurnProgress(stopped.map(event => ({ event })), executingFacts,
    { running: true, connected: true, stop }).hidden, true, 'the formal stop fences even a stale pending progress snapshot');
  assert.equal(projectTranscript([...stopped, mcpProgressResult(3, 2, callId, 88)]).progressText, '',
    'late settled publications cannot restart a stopped progress indicator');

  // A separate delivery-order branch withholds the old decision/result/end.
  // Their seq87/88/89 keep their canonical ownership before the new seq92
  // turn. No second decision or late old approval/asked is invented.
  const beforeLateDecision = [...waiting];
  const nextModel = [...beforeLateDecision, event('turn/start', { turn: 4 }, 92), event('step/start', { turn: 4, step: 1 }, 93)];
  assert.equal(projectTranscript(nextModel).progressText, '正在等待模型响应…', 'a new turn starts with its own model phase');
  const nextTool = [...nextModel, event('tool/call', { turn: 4, step: 1, callId,
    name: 'mcp__playwright-mcp__browser_snapshot', arguments: '{}' }, 94)];
  const nextFacts = expectMcpToolPhase(nextTool);
  // Keep the original asked event in turn 3. Only its decision may arrive late;
  // approval/asked has no turn field, so inventing a later old ask is ambiguous.
  const late = [...nextTool, approved, mcpProgressResult(3, 2, callId, 88), stopped.at(-1)!];
  assert.equal(projectTranscript(late).progressText, nextFacts.progressText,
    'old turn/call ownership cannot clear or relabel the current read even when a call id is reused');
  assert.equal(projectTranscript([...late, mcpProgressResult(4, 1, callId, 98)]).progressText, '正在等待模型响应…');
});

test('an unclassified single pending tool uses the generic tool phase rather than a model wait', () => {
  const pending = [event('turn/start', { turn: 7 }, 1), event('step/start', { turn: 7, step: 1 }, 2),
    event('tool/call', { turn: 7, step: 1, callId: 'unclassified-tool',
      name: 'controlled_read_only_probe', arguments: '{}' }, 3)];
  const facts = expectMcpToolPhase(pending);
  assert.doesNotMatch(facts.progressText, /controlled_read_only_probe|等待模型/);
  assert.equal(projectTranscript([...pending, mcpProgressResult(7, 1, 'unclassified-tool', 4)]).progressText, '正在等待模型响应…');
});


test('activity owner can hide live elapsed without trimming query text or changing terminal duration', () => {
  const start = event('turn/start', {turn: 1}, 1);
  const call = event('tool/call', {turn: 1, step: 1, callId: 'clock-search', name: 'web_search', arguments: JSON.stringify({query: '60秒测速'})}, 2);
  const events = [start, event('step/start', {turn: 1, step: 1}, 2), call];
  const facts = projectTranscript(events), state = {running: true, connected: true, showElapsed: false};
  const presented = presentTurnProgress(events.map(event => ({event})), facts, state, start.time + 65_000);
  assert.equal(presented.text, facts.progressText, 'the owner selects elapsed presentation before string construction');
  assert.match(presented.text, /60秒测速/); assert.doesNotMatch(presented.text, /总用时/);
  const end = {...event('turn/end', {turn: 1, reason: {kind: 'completed'}}, 3), time: start.time + 65_000};
  const row = projectTranscript([...events, end]).rows.find(row => row.kind === 'turn');
  assert.ok(row?.kind === 'turn'); assert.equal(row.elapsedMs, 65_000);
});


test('a process may retain answer-generation activity without changing ordinary chat or terminal fences', () => {
  const start = event('turn/start', {turn: 1}, 1), step = event('step/start', {turn: 1, step: 2}, 2);
  const text = event('assistant/live-chunk', {turn: 1, step: 2, attemptId: 'writing', chunk: {type: 'text-delta', index: 0, text: 'controlled answer'}}, 3);
  const events = [start, step, text], facts = projectTranscript(events), entries = events.map(event => ({event}));
  const keep = {running: true, connected: true, showElapsed: false, keepWhileWriting: true};
  assert.equal(facts.writingInProgress, true); assert.equal(facts.progressPhase, 'model');
  assert.equal(presentTurnProgress(entries, facts, {running: true, connected: true}).hidden, true, 'ordinary chat default remains unchanged');
  const visible = presentTurnProgress(entries, facts, keep, start.time + 65_000);
  assert.equal(visible.hidden, false); assert.equal(visible.text, '正在生成回答…'); assert.doesNotMatch(visible.text, /思考|等待|用时/);
  assert.equal(presentTurnProgress(entries, facts, {...keep, connected: false}).hidden, true, 'disconnect still hides live activity');
  const stopping = presentTurnProgress(entries, facts, {...keep, stop: {turn: 1, after: 3}});
  assert.equal(stopping.text, '正在停止…'); assert.equal(stopping.stopping, true); assert.equal(stopping.hidden, false);
  for (const kind of ['completed', 'aborted', 'error'] as const) {
    const end = event('turn/end', {turn: 1, reason: {kind}}, 4), ended = [...events, end];
    assert.equal(presentTurnProgress(ended.map(event => ({event})), projectTranscript(ended), keep).hidden, true, kind + ' is a formal terminal even if live status is late');
  }
  assert.equal(presentTurnProgress(entries, facts, {...keep, running: false}).hidden, true);
});

test('retained writing activity does not replace a current approval, retry or tool phase with answer generation', () => {
  const start = event('turn/start', {turn: 1}, 1), step = event('step/start', {turn: 1, step: 2}, 2);
  const text = event('assistant/live-chunk', {turn: 1, step: 2, attemptId: 'writing', chunk: {type: 'text-delta', index: 0, text: 'controlled answer'}}, 3);
  const called = event('tool/call', {turn: 1, step: 2, callId: 'next-search', name: 'web_search', arguments: '{"query":"controlled query"}'}, 4);
  const keep = {running: true, connected: true, showElapsed: false, keepWhileWriting: true};
  const search = [start, step, text, called], searching = projectTranscript(search, {live: true});
  assert.equal(searching.progressPhase, 'search');
  assert.equal(presentTurnProgress(search.map(event => ({event})), searching, keep).text, searching.progressText);
  const approval = [...search, event('approval/asked', {id: 'native-question', toolName: 'aegis.browser-control', callId: 'next-search'}, 5)];
  const waiting = projectTranscript(approval, {live: true}); assert.equal(waiting.progressPhase, 'approval');
  assert.equal(presentTurnProgress(approval.map(event => ({event})), waiting, keep).text, '等待你确认网页操作…');
  const retry = [start, step, text, event('llm/retry', {turn: 1, step: 2, retryId: 'retry-writing', retry: 1, maxRetries: 1, mode: 'normal', failure: {code: 'TIMEOUT'}}, 5)];
  const retrying = projectTranscript(retry, {live: true}); assert.equal(retrying.progressPhase, 'retry');
  assert.equal(presentTurnProgress(retry.map(event => ({event})), retrying, keep).text, retrying.progressText);
});

test('Playwright navigation reports the per-turn request ordinal without URL details', () => {
  const visit = (turn: number, step: number) => event('tool/call', {turn, step, callId: String(step),
    name: 'mcp__playwright-mcp__browser_navigate', arguments: JSON.stringify({url: 'https://example.test/private?q=secret'})});
  const first = [event('turn/start', {turn: 1}), visit(1, 1)];
  const second = [...first, mcpProgressResult(1, 1, '1', 3), visit(1, 2)];
  assert.equal(projectTranscript(first).progressText, '第 1 次打开网页 · example.test…');
  assert.equal(projectTranscript(second).progressText, '第 2 次打开网页 · example.test…');
  assert.equal(projectTranscript([...second, event('turn/end', {turn: 1, reason: {kind: 'aborted'}}),
    event('turn/start', {turn: 2}), visit(2, 1)]).progressText, projectTranscript(first).progressText);
});
