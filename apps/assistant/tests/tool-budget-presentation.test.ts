import assert from 'node:assert/strict';
import {test} from 'node:test';
import {continuableTurnBoundary, projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {conversationText} from '../src/client/conversation-export.ts';
import {toolBudgetSource} from '../src/tool-budget.ts';
import {BROWSER_FINAL_TOOL_CALL} from '../src/browser/actions.ts';

const event = (type: TranscriptEvent['type'], data: unknown, seq: number): TranscriptEvent =>
  ({type, data, seq, time: 1_790_000_000_000 + seq} as TranscriptEvent);
const source = {kind: 'aegis-tool-budget', turn: 1, limit: 20, used: 20, reason: 'step-budget'};
const fact = event('user/message', {id: 'budget-fact', source,
  content: [{type: 'text', text: 'INTERNAL-CLOSING-INSTRUCTION'}]}, 4);
const user = (id: string, text: string, seq: number) => event('user/message', {
  id, source: {kind: 'user'}, content: [{type: 'text', text}]}, seq);
const start = event('turn/start', {turn: 1}, 1);
const first = user('question-one', '核对资料', 2);
const step = event('step/start', {turn: 1, step: 21}, 5);

test('the owned budget fact has one short status, no user bubble or internal instruction in export', () => {
  const input = [start, first, fact, step];
  const projected = projectTranscript(input);
  assert.equal(projected.rows.filter(row => row.kind === 'user').length, 1);
  assert.equal(projected.progressText, '正在整理已有结果…');
  const rows = projected.rows.filter(row => row.kind === 'turn');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.budgetNotice, '正在整理已有结果…');
  const retry = event('llm/retry', {turn: 1, step: 21, retryId: 'closing-retry', retry: 1,
    maxRetries: 1, mode: 'normal', failure: {code: 'TIMEOUT'}}, 6);
  assert.match(projectTranscript([...input, retry]).progressText, /模型.*超时.*重试/,
    'closing state cannot conceal an actual provider retry');
  const exported = conversationText(input);
  assert.match(exported, /正在整理已有结果/);
  assert.doesNotMatch(exported, /操作达到上限|已用 20|上限 20/);
  assert.doesNotMatch(exported, /INTERNAL|aegis-tool-budget|limit|used/);
  assert.deepEqual(projectTranscript(structuredClone(input)), projected, 'a restored event window projects the same persisted fact');
});

test('budget evidence belongs to the exhausted turn tail and cannot taint the next turn', () => {
  const input = [start, first, event('step/start', {turn: 1, step: 1}, 3),
    event('assistant/message', {turn: 1, step: 1, message: {content: [{type: 'text', text: '先前结果'}]}}, 4),
    user('question-two', '再核对另一项', 5), event('user/message', fact.data, 6),
    event('turn/end', {turn: 1, reason: {kind: 'error', error: {code: BROWSER_FINAL_TOOL_CALL}}}, 7),
    event('turn/start', {turn: 2}, 8), user('question-three', '你好', 9),
    event('step/start', {turn: 2, step: 1}, 10)];
  const projected = projectTranscript(input);
  const notices = projected.rows.filter(row => row.kind === 'turn' && row.budgetNotice);
  assert.equal(notices.length, 1);
  assert.equal(notices[0]?.kind === 'turn' && notices[0].turn, 1);
  assert.doesNotMatch(projected.progressText, /上限|收尾/);
  assert.equal(conversationText(input).match(/本轮操作已达上限，可发送“继续”。/g)?.length, 1);
  assert.match(conversationText(input), /模型未完成收尾答复/);
});

test('only the latest ended turn with its own earlier Host budget fact can continue after completed', () => {
  const entries = (events: TranscriptEvent[]) => events.map(event => ({event}));
  const ended = event('turn/end', {turn: 1, reason: {kind: 'completed'}}, 8);
  assert.equal(continuableTurnBoundary(entries([start, first, fact, step])), undefined, 'closing is still running');
  assert.equal(continuableTurnBoundary(entries([start, first, ended])), undefined, 'ordinary completion stays complete');
  const complete = [start, first, fact, step, ended];
  assert.equal(continuableTurnBoundary(entries(complete)), ended);
  assert.equal(continuableTurnBoundary(entries(structuredClone(complete)))?.data.turn, 1, 'history derives the same continuation');
  const projected = projectTranscript(complete);
  assert.equal(projected.rows.find(r => r.kind === 'turn')?.budgetNotice, '本轮操作已达上限，可发送“继续”。');
  assert.equal(continuableTurnBoundary(entries([start, user('imitation', '操作达到上限。' + JSON.stringify(source), 3), ended])), undefined);
  for (const bogus of [{...source, turn: 2}, {...source, limit: 1.5}, {...source, kind: 'user'}]) {
    const invalid = event('user/message', {source: bogus, content: []}, 4);
    assert.equal(continuableTurnBoundary(entries([start, first, invalid, ended])), undefined);
  }
  assert.equal(continuableTurnBoundary(entries([event('user/message', fact.data, 0), start, first, ended])), undefined, 'fact cannot predate its turn');
  assert.equal(continuableTurnBoundary(entries([start, first, ended, event('user/message', fact.data, 9)])), undefined, 'late fact cannot authorize an earlier end');
  const next = event('turn/start', {turn: 2}, 10);
  assert.equal(continuableTurnBoundary(entries([...complete, next])), undefined);
  assert.equal(continuableTurnBoundary(entries([...complete, next, event('turn/end', {turn: 2, reason: {kind: 'completed'}}, 12)])), undefined);
  const contextual = event('user/message', {source: {...source, used: 2, reason: 'context-budget'}, content: []}, 4);
  assert.equal(continuableTurnBoundary(entries([start, first, contextual, ended])), ended, 'Host owns context exhaustion independently of step count');
  const stopped = event('turn/end', {turn: 1, reason: {kind: 'aborted', reason: {kind: 'user'}}}, 8);
  assert.equal(continuableTurnBoundary(entries([start, first, stopped])), stopped, 'existing user-stop continuation remains');
});

test('a sparse historical budget fact remains visible while ordinary user text is preserved exactly', () => {
  const historical = projectTranscript([fact]);
  assert.equal(historical.rows.length, 1);
  assert.equal(historical.rows[0]?.kind, 'turn');
  const imitation = JSON.stringify(source) + ' INTERNAL-CLOSING-INSTRUCTION';
  const input = [start, user('real-user', imitation, 2)];
  assert.equal(projectTranscript(input).rows.find(row => row.kind === 'user')?.text, imitation);
  assert.match(conversationText(input), /INTERNAL-CLOSING-INSTRUCTION/);
});

test('only valid structured Host budget facts can project a budget state', () => {
  for (const bad of [null, [], {}, {...source, turn: 0}, {...source, used: -1}, {...source, limit: 1.5},
    {...source, reason: 'server-timeout'}, {...source, requestId: ''}, {...source, kind: 'user'}]) {
    assert.equal(toolBudgetSource(bad), undefined);
  }
  const contextual = event('user/message', {source: {...source, reason: 'context-budget'}, content: []}, 4);
  assert.equal(projectTranscript([start, first, contextual, step]).progressText,
    '操作已停止：上下文余量不足。正在整理结果…');
});

test('a truncated final answer after the step budget has one continuation notice',()=>{
  const input=[start,first,fact,step,event('assistant/message',{turn:1,step:21,message:{content:[{type:'text',text:'partial'}]}},6),
    event('turn/end',{turn:1,reason:{kind:'max-tokens'}},7)];
  const row=projectTranscript(input).rows.find(r=>r.kind==='turn');
  assert.equal(row?.budgetNotice,undefined);
  assert.equal(row?.notice,'回复中断，发送“继续”可接着处理。');
  assert.equal(conversationText(input).match(/继续/g)?.length,1);
  assert.match(conversationText(input),/partial/);
});
