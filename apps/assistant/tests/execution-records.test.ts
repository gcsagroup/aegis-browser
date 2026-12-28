import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {ToolCallId, type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import {defineTool} from '@deepseek-ai/dsh-tools';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import {projectExecutionFacts, projectExecutionRecords, type ExecutionRecord, type ExecutionState} from '../src/client/execution-records.ts';
import {answerVersions, projectTranscript, type TranscriptEvent, type TranscriptRow} from '../src/client/transcript.ts';
import {conversationText} from '../src/client/conversation-export.ts';
import {createTurnEvidence} from '../src/client/turn-evidence.ts';
import {toolProgressCategory} from '../src/client/task-progress.ts';
import {startAssistantHost} from '../src/host/host.ts';
import {listenAssistantApp} from '../src/server/app.ts';
import {FixtureModel} from './support/runtime.ts';
import {openAppTestPage} from './support/app-page.ts';

const workspace = 'mcp__playwright-mcp__';
const scrape = 'mcp__firecrawl-public__firecrawl_scrape';
const privateValue = 'PRIVATE_EXECUTION_CANARY';
type TurnRow = Extract<TranscriptRow, {kind: 'turn'}>;
interface ResultOptions {
  body?: unknown;
  content?: readonly unknown[];
  meta?: unknown;
  isError?: boolean;
  error?: {code: string; name?: string; message?: string};
}

/** Minimal formal event fixtures, not a replacement executor or model. */
function timeline() {
  const events: TranscriptEvent[] = [];
  let seq = 0;
  const add = (type: TranscriptEvent['type'], data: unknown): TranscriptEvent => {
    const event = {type, data, seq: ++seq, time: 1_790_000_000_000 + seq} as TranscriptEvent;
    events.push(event);
    return event;
  };
  return {
    events, add,
    start(turn = 1) {return add('turn/start', {turn});},
    step(turn: number, step: number) {return add('step/start', {turn, step});},
    call(turn: number, step: number, callId: string, name: string, args: unknown = {}) {
      return add('tool/call', {turn, step, callId, name, arguments: typeof args === 'string' ? args : JSON.stringify(args)});
    },
    result(turn: number, step: number, callId: string, options: ResultOptions = {}) {
      const content = options.content ?? (options.body === undefined ? [] : [{type: 'text', text: JSON.stringify(options.body)}]);
      return add('tool/result', {turn, step, message: {toolCallId: callId, isError: options.isError ?? false, content},
        ...(options.meta === undefined ? {} : {meta: options.meta}), ...(options.error === undefined ? {} : {error: options.error})});
    },
    answer(turn: number, step: number, text: string) {
      return add('assistant/message', {turn, step, message: {role: 'assistant', content: [{type: 'text', text}]}});
    },
    end(turn = 1, kind: 'completed' | 'aborted' | 'error' = 'completed') {
      return add('turn/end', {turn, reason: kind === 'aborted' ? {kind, reason: {kind: 'user'}}
        : kind === 'error' ? {kind, error: {code: 'CONTROLLED_FAILURE', message: privateValue}} : {kind}});
    },
  };
}
const question = (id: string, text: string) => ({id, role: 'user', source: {kind: 'user', rpcId: 'rpc-' + id}, content: [{type: 'text', text}]});

test('only the immediately preceding verified read can qualify a live model wait',()=>{
  const h=timeline();
  const live=()=>projectTranscript(h.events,{live:true,includeOperationHistory:false});
  h.start();h.step(1,1);
  const generic=live().progressText;
  h.call(1,1,'s','web_search',{query:privateValue});
  h.result(1,1,'s',{meta:{sources:[{url:'https://source.test/item',title:privateValue}],truncated:false}});
  h.step(1,2);
  assert.match(live().progressText,/收到搜索结果/);
  assert.equal(live().progressPhase,'model');
  assert.doesNotMatch(live().progressText,/成功|完成|PRIVATE|正在搜索/);
  h.add('user/message',question('next','换一个问题'));
  assert.equal(live().progressText,generic);
  h.end();
  assert.equal(live().progressText,'');
});
test('missing, empty, failed or mixed receipts and stale samples never masquerade as progress',()=>{
  for(const mode of ['unknown','empty','failed','mixed','skipped','steer-before-reply'] as const){
    const h=timeline(),live=()=>projectTranscript(h.events,{live:true}).progressText;
    h.start();h.step(1,1);const generic=live();
    h.call(1,1,'s','web_search');
    if(mode==='steer-before-reply')h.add('user/message',question('next','换一个'));
    if(mode==='mixed'){h.call(1,1,'f','web_search');h.result(1,1,'f',{isError:true});}
    h.result(1,1,'s',{isError:mode==='failed',meta:mode==='unknown'?{}:{
      sources:mode==='empty'?[]:[{url:'https://source.test/item',title:'Source'}],truncated:false}});
    h.step(1,mode==='skipped'?3:2);
    assert.equal(live(),generic,mode);
  }
});

test('workspace download projection preserves actual file state and never reopens an old preview target',()=>{
  for(const operation of ['download','download_status'])for(const [status,state] of [
    ['in-progress','succeeded'],['complete','succeeded'],['requires-user','not-approved'],['interrupted','failed'],['cancelled','failed'],
  ]){
    const h=timeline();h.start();h.step(1,1);h.call(1,1,'file','browser_workspace_download',operation==='download'
      ?{operation,target_id:'work',target_stamp:'stamp'}:{operation,guid:'download-guid'});
    h.result(1,1,'file',{body:{operation,download:{kind:'aegis-browser-download',sourceId:'work',status,guid:'download-guid',
      fileName:'original.txt',mimeType:'text/plain',receivedBytes:12,totalBytes:12}}});h.end();
    const row=records(h.events)[0]!;assert.equal(row.state,state);assert.equal(row.icon,'download');
    assert.equal(row.text.includes('文件下载完成'),status==='complete');
  }
  const h=timeline();h.start();h.step(1,1);h.call(1,1,'file','browser_workspace_download',{operation:'download',target_id:'work',target_stamp:'stamp'});
  h.result(1,1,'file',{body:{operation:'download',download:{status:'unknown'}}});h.end();
  assert.equal(records(h.events)[0]!.state,'unknown');
});

test('a matching native navigation failure keeps unknown effects but names the failed navigation',()=>{
 for(const [failureCode,text] of [['kNavigationNotCommitted','本次跳转未完成'],['kNavigationErrorPage','网页加载失败']])for(const inputStopped of [false,true]){
  const h=timeline();h.start();h.step(1,1);h.call(1,1,'nav','browser_workspace_action',{operation:'click',target_id:'work',target_stamp:'stamp',ref:'ref',node_id:3});
  h.result(1,1,'nav',{body:{operation:'action',targetId:'work',targetStamp:'stamp',documentId:'document',
   action:{sourceId:'work',documentId:'document',status:'unknown',inputStopped,failureCode}}});h.end();
  const row=records(h.events)[0]!;assert.equal(row.state,'unknown');assert.equal(row.text,text);assert.notEqual(row.resolved,true);
 }
 const h=timeline();h.start();h.step(1,1);h.call(1,1,'nav','browser_workspace_action',{operation:'click',target_id:'work',target_stamp:'stamp',ref:'ref',node_id:3});
 h.result(1,1,'nav',{body:{operation:'action',targetId:'foreign',targetStamp:'stamp',documentId:'document',
  action:{sourceId:'foreign',documentId:'document',status:'unknown',inputStopped:false,failureCode:'kNavigationErrorPage'}}});h.end();
 assert.doesNotMatch(records(h.events)[0]!.text,/网页加载失败/);
});

test('workspace open argument rejection is undispatched and only its matching successful correction resolves the notice',()=>{
 const opened=(url:string)=>({version:1,operation:'open',createdTabId:'work',targetId:'work',targetStamp:'stamp',selectionStamp:'selection',
  dispatch:'dispatched',navigation:{status:'committed',url},presentation:{status:'background'}});
 for(const scenario of ['corrected','different-url','unknown-effect','new-human-input','download'] as const){
  const h=timeline();h.start();h.step(1,1);
  h.call(1,1,'bad','browser_workspace',{operation:'open',url:'https://example.test',query:{}});
  h.result(1,1,'bad',{isError:true,error:scenario==='unknown-effect'?{name:'Error',code:'TIMEOUT'}:{name:'ToolArgsError',code:'INVALID_ARGS'}});
  if(scenario==='new-human-input')h.add('user/message',question('steering','Different request'));
  h.step(1,2);const url=scenario==='different-url'?'https://other.test/':'https://example.test/';
  const receipt = opened(url);
  if (scenario === 'download') receipt.navigation.status = 'download';
  h.call(1,2,'good','browser_workspace',{operation:'open',url});h.result(1,2,'good',{body:receipt});h.end();
  const rows=records(h.events);assert.equal(rows[0]!.state,scenario==='unknown-effect'?'unknown':'not-dispatched');
  assert.equal(rows[1]!.state,'succeeded');assert.equal(rows[0]!.resolved===true,scenario==='corrected',scenario);
 }
});

test('dedicated workspace observation stays read-only and produces the same preview target on replay',()=>{
  const h=timeline();h.start();h.add('user/message',question('observe-user','随便点一下'));h.step(1,1);
  h.call(1,1,'observe-entry','browser_workspace_observe',{target_id:'work',target_stamp:'stamp'});
  h.result(1,1,'observe-entry',{body:{operation:'action',targetId:'work',targetStamp:'stamp',documentId:'doc-A',actorGeneration:'generation',
    page:{targetId:'work',targetStamp:'stamp',url:'https://example.test/',title:'Work',documentId:'doc-A'},
    action:{status:'observed',sourceId:'work',documentId:'doc-A',url:'https://example.test/',inputStopped:true,ref:'ref',nodes:[]}}});
  h.end();
  const record=records(h.events)[0]!;
  assert.equal(record?.state,'succeeded');assert.equal(record.readOnly,true);assert.equal(record.label,'查看网页');
  const turn=projectTranscript(h.events).rows.find((row):row is TurnRow=>row.kind==='turn');
  assert.deepEqual(turn?.workspaceTargets,['work']);
  assert.equal(turn?.actionNotice,undefined);
});

test('invalid dedicated observation arguments cannot borrow a successful observation receipt on replay',()=>{
  for(const extra of [{operation:'click'},{ref:'invented'},{node_id:1},{text:'not an observation argument'}]){
    const h=timeline();h.start();h.step(1,1);
    h.call(1,1,'bad-observation','browser_workspace_observe',{target_id:'work',target_stamp:'stamp',...extra});
    h.result(1,1,'bad-observation',{body:{operation:'action',targetId:'work',targetStamp:'stamp',documentId:'doc-A',actorGeneration:'generation',
      page:{targetId:'work',targetStamp:'stamp',url:'https://example.test/',title:'Work',documentId:'doc-A'},
      action:{status:'observed',sourceId:'work',documentId:'doc-A',url:'https://example.test/',inputStopped:true,ref:'ref',nodes:[]}}});
    h.end();assert.equal(records(h.events)[0]?.state,'unknown','a result cannot certify an invocation the entry point does not accept');
  }
});

test('fresh post-action observation never promotes an unknown input to success on replay',()=>{
  const h=timeline();h.start();h.step(1,1);
  h.call(1,1,'input','browser_workspace_action',{operation:'click',target_id:'work',target_stamp:'before',ref:'before-ref',node_id:2});
  h.result(1,1,'input',{body:{operation:'action',targetId:'work',targetStamp:'before',actorGeneration:'generation',documentId:'before-doc',
    action:{status:'unknown',sourceId:'work',documentId:'before-doc',url:'https://example.test/before',inputStopped:false,ref:null,nodes:[]},
    nextObservation:{operation:'action',targetId:'work',targetStamp:'after',actorGeneration:'new-generation',documentId:'after-doc',
      page:{targetId:'work',targetStamp:'after',url:'https://example.test/after',title:'After',documentId:'after-doc'},
      action:{status:'observed',sourceId:'work',documentId:'after-doc',url:'https://example.test/after',inputStopped:true,ref:'after-ref',nodes:[]}}}});
  h.end();assert.equal(records(h.events)[0]?.state,'unknown');
  assert.deepEqual(projectExecutionRecords(structuredClone(h.events)),projectExecutionRecords(h.events));
});

test('only a later matching real workspace input resolves an expired-reference warning without changing the refused attempt',()=>{
  for(const variant of ['matching','other-node','other-page','unknown','observe-only','new-question']){
    const h=timeline();h.start();h.add('user/message',question('request','随便点一下'));h.step(1,1);
    const args={operation:'click',target_id:'work',target_stamp:'stamp',ref:'expired-ref',node_id:2};
    h.call(1,1,'expired','browser_workspace_action',args);
    h.result(1,1,'expired',{isError:true,error:{name:'HarnessError',code:'observation-required'},content:[{type:'text',text:'网页观察已失效，本次输入未派发。'}]});
    if(variant==='new-question')h.add('user/message',question('another-request','换个目标'));
    h.step(1,2);const target=variant==='other-page'?'other-work':'work';
    const nextArgs=variant==='observe-only'?{target_id:target,target_stamp:'stamp'}:{...args,target_id:target,ref:'current-ref',node_id:variant==='other-node'?3:2};
    h.call(1,2,'corrected',variant==='observe-only'?'browser_workspace_observe':'browser_workspace_action',nextArgs);
    h.result(1,2,'corrected',{body:{operation:'action',targetId:target,targetStamp:'stamp',documentId:'doc',actorGeneration:'generation',
      action:{sourceId:target,documentId:'doc',url:'https://example.test/',inputStopped:true,
        status:variant==='unknown'?'unknown':variant==='observe-only'?'observed':'applied',ref:variant==='observe-only'?'current-ref':null,nodes:[]}}});h.end();
    const result=records(h.events);assert.equal(result[0]?.state,'not-dispatched','history never claims the old input executed');
    assert.equal(result[0]?.resolved===true,variant==='matching',`unrelated/unknown/observation results must not clear the refusal: ${variant}`);
    if(variant==='unknown')assert.equal(result[1]?.state,'unknown');
  }
});

test('correcting rejected extra input fields resolves only the same complete executed command',()=>{
  for(const variant of ['matching','missing-node','other-node','unknown','new-question']){
    const h=timeline();h.start();h.add('user/message',question('request','随便点一下'));h.step(1,1);
    const args={operation:'click',target_id:'work',target_stamp:'stamp',ref:'ref',node_id:2};
    h.call(1,1,'bad','browser_workspace_action',{...args,...variant==='missing-node'?{node_id:undefined}:{},text:'unexpected extra field'});
    h.result(1,1,'bad',{isError:true,error:{name:'ToolArgsError',code:'INVALID_ARGS'},content:[{type:'text',text:'本次输入未派发。click 不接受 text。'}]});
    if(variant==='new-question')h.add('user/message',question('another','不要做刚才那个'));
    h.step(1,2);h.call(1,2,'fixed','browser_workspace_action',{...args,ref:'fresh',node_id:variant==='other-node'?3:2});
    h.result(1,2,'fixed',{body:{operation:'action',targetId:'work',targetStamp:'stamp',documentId:'doc',actorGeneration:'generation',
      action:{sourceId:'work',documentId:'doc',url:'https://example.test/',inputStopped:true,status:variant==='unknown'?'unknown':'applied',ref:null,nodes:[]}}});h.end();
    const result=records(h.events);assert.equal(result[0]?.state,'not-dispatched');assert.equal(result[0]?.resolved===true,variant==='matching',variant);
    assert.deepEqual(projectExecutionRecords(structuredClone(h.events)),projectExecutionRecords(h.events));
  }
});

test('preflight refusal with recovery facts stays unexecuted on client replay',()=>{
  const h=timeline();h.start();h.step(1,1);
  h.call(1,1,'preflight','browser_workspace_action',{operation:'click',target_id:'work',target_stamp:'before',ref:'old-ref',node_id:2});
  const body={version:1,operation:'action',dispatch:'not-dispatched',failureCode:'stale-document',targetId:'work',targetStamp:'before',
    requestedOperation:'click',feedback:'本次输入未派发；已取得当前观察。',nextObservation:{operation:'action',targetId:'work',targetStamp:'after',
      actorGeneration:'generation',documentId:'doc',action:{status:'observed',inputStopped:true,sourceId:'work',documentId:'doc',ref:'new-ref',nodes:[]}}};
  h.result(1,1,'preflight',{body});h.end();assert.equal(records(h.events)[0]?.state,'not-dispatched');
  const forged=timeline();forged.start();forged.step(1,1);
  forged.call(1,1,'preflight','browser_workspace_action',{operation:'click',target_id:'work',target_stamp:'before',ref:'old-ref',node_id:2});
  forged.result(1,1,'preflight',{body:{...body,action:{status:'unknown',inputStopped:false,sourceId:'work',documentId:'doc'}}});forged.end();
  assert.equal(records(forged.events)[0]?.state,'unknown','an actual effect cannot be stripped to borrow the no-dispatch verdict');
});

test('workspace action replay distinguishes observation, effects, unknown and user-required outcomes',()=>{
  for(const [operation,status,expected,icon] of [
    ['observe','observed','succeeded','page'],['click','applied','succeeded','click'],
    ['fill','unknown','unknown','edit'],['scroll','not-applied','failed','page'],
    ['click','requires-user','not-approved','click'],['click','document-changed','succeeded','click'],
  ] as const) {
    const h=timeline();h.start();h.step(1,1);h.call(1,1,'owned','browser_workspace_action',{operation,target_id:'work',target_stamp:'stamp'});
    const body={operation:'action',targetId:'work',targetStamp:'stamp',documentId:'doc-A',actorGeneration:'generation',
      action:{status,sourceId:'work',documentId:'doc-A',inputStopped:true,
        ...status==='observed'?{ref:'ref',nodes:[]}:status==='document-changed'?{changeKind:'new-document'}:{}}};
    h.result(1,1,'owned',{body});h.end();
    assert.equal(records(h.events)[0]?.state,expected);assert.equal(records(h.events)[0]?.icon,icon);
    const unknown=timeline();unknown.start();unknown.step(1,1);unknown.call(1,1,'owned','browser_workspace_action',{operation,target_id:'work',target_stamp:'stamp'});
    unknown.result(1,1,'owned',{body:{...body,action:{...body.action,inputStopped:false}}});unknown.end();
    assert.equal(records(unknown.events)[0]?.state,'unknown');
  }
});

test('workspace receipts distinguish background completion, explicit presentation and unknown effects on history replay',()=>{
  for(const operation of ['open','navigate','show'] as const) {
    const args=operation==='open'?{operation,url:'https://example.test/'}:operation==='navigate'
      ?{operation,url:'https://example.test/',target_id:'work',target_stamp:'old'}:{operation,target_id:'work',target_stamp:'new'};
    const body={version:1,operation,selectionStamp:'selection',dispatch:'dispatched',targetId:'work',targetStamp:'new',
      ...operation==='open'?{createdTabId:'work'}:{},navigation:operation==='show'?{status:'not-requested'}:{status:'committed',url:'https://example.test/'},
      presentation:{status:operation==='show'?'shown':'background'}};
    const h=timeline();h.start();h.step(1,1);h.call(1,1,'workspace','browser_workspace',args);h.result(1,1,'workspace',{body});h.end();
    const record=records(h.events)[0]!;assert.equal(record.state,'succeeded');assert.equal(record.icon,'page');
    const turn=projectTranscript(h.events).rows.find((row):row is TurnRow=>row.kind==='turn');assert.equal(turn?.actionNotice,undefined);
    const unknown=timeline();unknown.start();unknown.step(1,1);unknown.call(1,1,'workspace','browser_workspace',args);
    unknown.result(1,1,'workspace',{body:{...body,navigation:{status:'unknown'},presentation:{status:'unknown'}}});unknown.end();
    assert.equal(records(unknown.events)[0]!.state,'unknown','a completed RPC alone must not become a successful effect');
  }
  const h=timeline();h.start();h.step(1,1);h.call(1,1,'list','browser_workspace',{operation:'list'});
  h.result(1,1,'list',{body:{version:1,operation:'list',selectionStamp:'selection',pages:[]}});h.end();
  assert.equal(records(h.events)[0]!.readOnly,true);assert.equal(records(h.events)[0]!.state,'succeeded');
});
const records = (events: readonly TranscriptEvent[], turn = 1, liveTurn?: number) => projectExecutionRecords(events, liveTurn).get(turn) ?? [];

test('a denied new tab has a precise visible reason without claiming the click never ran or succeeded',()=>{
 const h=timeline();h.start();h.step(1,1);
 h.call(1,1,'blocked-link','browser_workspace_action',{operation:'click',target_id:'work',target_stamp:'stamp',ref:'real-ref',node_id:16});
 h.result(1,1,'blocked-link',{body:{operation:'action',targetId:'work',targetStamp:'stamp',documentId:'document',actorGeneration:'generation',
  action:{sourceId:'work',documentId:'document',status:'unknown',inputStopped:true,failureCode:'kNewTabDeniedByScope'}}});
 h.end();const row=records(h.events)[0]!;assert.equal(row.state,'unknown');assert.equal(row.text,'新标签页未打开');
 assert.notEqual(row.resolved,true);assert.doesNotMatch(row.text,/成功|未执行|结果未确认/);
});

test('recovered navigation labels earlier unknown attempts as operation history without rewriting their effects', () => {
  const h=timeline();h.start();
  h.call(1,1,'old-navigation','browser_workspace',{operation:'navigate',target_id:'old',target_stamp:'old-stamp',url:'https://github.com/astral-sh/ruff'});
  h.result(1,1,'old-navigation',{isError:true,content:[{type:'text',text:'Error: Native browser channel: stale-document'}]});
  h.call(1,2,'opened','browser_workspace',{operation:'open',url:'https://github.com/astral-sh/ruff'});
  h.result(1,2,'opened',{body:{version:1,operation:'open',selectionStamp:'selected',dispatch:'dispatched',createdTabId:'new',targetId:'new',targetStamp:'before',
    navigation:{status:'committed',url:'https://github.com/astral-sh/ruff'},presentation:{status:'background'}}});
  h.call(1,3,'old-show','browser_workspace',{operation:'show',target_id:'new',target_stamp:'before'});
  h.result(1,3,'old-show',{isError:true,content:[{type:'text',text:'Error: Native browser channel: stale-document'}]});
  h.call(1,4,'shown','browser_workspace',{operation:'show',target_id:'new',target_stamp:'after'});
  h.result(1,4,'shown',{body:{version:1,operation:'show',selectionStamp:'selected',dispatch:'dispatched',targetId:'new',targetStamp:'after',navigation:{status:'not-requested'},presentation:{status:'shown'}}});
  h.answer(1,5,'已打开对应文件。');h.end();
  assert.deepEqual(records(h.events).map(record=>record.state),['unknown','succeeded','unknown','succeeded']);
  const expected='操作记录：打开 github.com 网页结果未确认';
  assert.equal(turns(h.events)[0]!.actionNotice,expected);
  assert.equal(records(h.events)[2]!.resolved,true,'a later verified presentation resolves only the old display notice');
  assert.equal(turns(structuredClone(h.events))[0]!.actionNotice,expected,'cold replay must not duplicate the history label');
  h.start(2);h.add('user/message',question('next','先不看这个了，17乘6是多少？'));h.answer(2,1,'102');h.end(2);
  assert.equal(turns(h.events)[0]!.actionNotice,expected);assert.equal(turns(h.events)[1]!.actionNotice,undefined);
});

for (const recovered of [false, true]) test(`steered operation notices belong to their own question segment; later recovered=${recovered}`, () => {
  const h = timeline(); h.start(); h.add('user/message', question('first', '让我看看攻略'));
  h.step(1, 1); h.call(1, 1, 'first-show', 'browser_workspace', {operation:'show',target_id:'first-page',target_stamp:'old'});
  h.result(1, 1, 'first-show', {isError:true,content:[{type:'text',text:'Error: Native browser channel: stale-document'}]});
  h.answer(1, 1, 'FIRST SEGMENT');
  h.add('user/message', question('second', '最好有图文'));
  h.step(1, 2); h.call(1, 2, 'second-show', 'browser_workspace', {operation:'show',target_id:'second-page',target_stamp:'old'});
  h.result(1, 2, 'second-show', {isError:true,content:[{type:'text',text:'Error: Native browser channel: stale-document'}]});
  if (recovered) {
    h.step(1, 3); h.call(1, 3, 'shown', 'browser_workspace', {operation:'show',target_id:'second-page',target_stamp:'fresh'});
    h.result(1, 3, 'shown', {body:{version:1,operation:'show',selectionStamp:'selected',dispatch:'dispatched',
      targetId:'second-page',targetStamp:'fresh',navigation:{status:'not-requested'},presentation:{status:'shown'}}});
  }
  h.answer(1, recovered ? 3 : 2, 'SECOND SEGMENT'); h.end();
  const rows = projectTranscript(h.events).rows.filter((row): row is TurnRow => row.kind === 'turn');
  const first = rows.find(row => row.questionId === 'first'), second = rows.find(row => row.questionId === 'second');
  assert.ok(first); assert.ok(second);
  assert.match(first.actionNotice ?? '', /切换标签页结果未确认/);
  assert.equal(!!second.actionNotice, !recovered);
  assert.equal(first.operations?.find(row => row.key.endsWith(':first-show'))?.state, 'unknown');
  const later = second.operations?.find(row => row.key.endsWith(':second-show'));
  assert.equal(later?.state, 'unknown'); assert.equal(later?.resolved === true, recovered);
});

test('shown presentation cannot consume a newer unknown, another target, new input or an unconfirmed receipt', () => {
  const shown=(target='work',stamp='fresh')=>({version:1,operation:'show',selectionStamp:'selection',dispatch:'dispatched',targetId:target,targetStamp:stamp,
    navigation:{status:'not-requested'},presentation:{status:'shown'}});
  for(const scenario of ['late-success','other-target','wrong-stamp','is-error','malformed','unknown','read','new-input','input-during-show','next-turn','missing-result']) {
    const h=timeline();h.start();
    if(scenario==='late-success') h.call(1,1,'late','browser_workspace',{operation:'show',target_id:'work',target_stamp:'fresh'});
    h.call(1,2,'old','browser_workspace',{operation:'show',target_id:'work',target_stamp:'old'});
    if(scenario!=='missing-result') h.result(1,2,'old',{isError:true});
    if(scenario==='new-input') h.add('user/message',question('changed','先等等'));
    if(scenario==='next-turn'){h.end();h.start(2);}
    const turn=scenario==='next-turn'?2:1;
    const id=scenario==='late-success'?'late':'fresh',step=scenario==='late-success'?1:3;
    if(scenario!=='late-success') h.call(turn,step,id,'browser_workspace',{operation:scenario==='read'?'read':'show',target_id:scenario==='other-target'?'other':'work',target_stamp:'fresh'});
    if(scenario==='input-during-show') h.add('user/message',question('changed-during-show','先等等'));
    h.result(turn,step,id,scenario==='is-error'?{isError:true,body:shown()}
      :{body:scenario==='malformed'?{operation:'show'}:scenario==='unknown'?{...shown(),presentation:{status:'unknown'}}
        :shown(scenario==='other-target'?'other':'work',scenario==='wrong-stamp'?'wrong':'fresh')});
    h.end(turn);
    const old=records(h.events).find(record=>record.key.endsWith(':old'))!;
    assert.equal(old.state,'unknown',scenario);assert.notEqual(old.resolved,true,scenario);
    if(!['new-input','input-during-show'].includes(scenario)) assert.match(turns(h.events).map(row=>row.actionNotice??'').join(' '),/切换标签页结果未确认/,scenario);
    assert.deepEqual(projectExecutionRecords(structuredClone(h.events)),projectExecutionRecords(h.events),scenario+' cold replay');
  }
});

test('operation history does not relabel an explicit submit refusal or replace a user Stop', () => {
  const h=timeline();h.start();h.call(1,1,'refused','browser_action',{source_id:'user-page',operation:'click'});
  h.result(1,1,'refused',{body:{status:'requires-user',policyReason:'submit-control',inputStopped:true}});
  h.call(1,2,'uncertain','browser_workspace',{operation:'show',target_id:'work',target_stamp:'stamp'});
  h.result(1,2,'uncertain',{isError:true});h.end(1,'aborted');
  const row=turns(h.events)[0]!;
  assert.equal(row.actionNotice,'提交按钮需你操作，助手未代为提交。 操作记录：切换标签页结果未确认');
  assert.equal(row.notice,'本轮已停止。');
  assert.equal(records(h.events).at(-1)!.state,'unknown');
});

test('workspace read receipts in the browser distinguish text, empty finds and bad byte ranges', () => {
  const check=(query:unknown,view:Record<string,unknown>)=>{
    const h=timeline();h.start();h.step(1,1);
    h.call(1,1,'read','browser_workspace',{operation:'read',target_id:'tab-2',target_stamp:'stamp',query});
    h.result(1,1,'read',{body:{operation:'read',sourceId:'tab-2',documentId:'doc',url:'https://example.test/',
      capturedAt:'2026-12-18T12:00:00Z',view:{contentVersion:'a'.repeat(64),scanTruncated:false,totalBytes:7,
        offset:0,endOffset:7,nextOffset:null,nextSectionIndex:null,status:'complete',sections:[],matches:[],matchCount:0,...view}}});
    h.step(1,2);
    const facts=projectExecutionFacts(h.events,1,undefined,2);
    return [facts.records.get(1)?.[0]?.state,facts.received];
  };
  // The sidebar does not provide Node globals. Only mask Buffer during synchronous projection.
  const saved=Object.getOwnPropertyDescriptor(globalThis,'Buffer')!;
  try {
    Object.defineProperty(globalThis,'Buffer',{value:undefined,configurable:true});
    const received=['succeeded','progress.receivedPage'];
    assert.deepEqual(check(undefined,{text:'页🌍'}),received);
    assert.deepEqual(check(undefined,{text:'页🌍',endOffset:6}),['unknown',undefined]);
    assert.deepEqual(check(undefined,{text:'\ud800🌍'}),['unknown',undefined]);
    assert.deepEqual(check({kind:'outline'},{text:''}),['empty',undefined]);
    assert.deepEqual(check({kind:'invalid'},{text:''}),['unknown',undefined]);
    const find={kind:'find',text:'页'};
    const empty={text:'',headingPreviews:[],headingPreviewsTruncated:false};
    assert.deepEqual(check({...find,offset:0},empty),['empty',undefined]);
    const found={...empty,matches:[{offset:0,text:'页',heading:false}],matchCount:1};
    assert.deepEqual(check(find,found),received);
    assert.deepEqual(check({...find,offset:3},found),['unknown',undefined]);
  } finally {Object.defineProperty(globalThis,'Buffer',saved);}
});

test('workspace navigation accepts committed background and already-visible presentation without inventing success for unknown navigation', () => {
  const h=timeline();h.start();
  const cases=[['background','committed','succeeded'],['shown','committed','succeeded'],['shown','unknown','unknown']] as const;
  for(const [index,[presentation,navigation]] of cases.entries()) {
    const id='workspace-navigation-'+index;h.call(1,index+1,id,'browser_workspace',
      {operation:'navigate',target_id:'work-A',target_stamp:'old-stamp',url:'https://example.test/next'});
    h.result(1,index+1,id,{body:{version:1,operation:'navigate',selectionStamp:'selection',dispatch:'dispatched',
      targetId:'work-A',targetStamp:'new-stamp',navigation:{status:navigation,...navigation==='committed'?{url:'https://example.test/next'}:{}},
      presentation:{status:presentation}}});
  }
  h.end();assert.deepEqual(records(h.events).map(record=>record.state),cases.map(item=>item[2]));
});

test('workspace display canceled before dispatch is known unexecuted and produces no unknown footer', () => {
  const h=timeline();h.start();h.call(1,1,'show-not-sent','browser_workspace',
    {operation:'show',target_id:'work-A',target_stamp:'stamp'});
  h.result(1,1,'show-not-sent',{isError:true,content:[{type:'text',text:'Error: tool call aborted before dispatch'}],
    error:{code:'ABORTED_BEFORE_DISPATCH'}});h.answer(1,2,'已有页面内容仍可继续回答。');h.end();
  assert.equal(records(h.events)[0]?.state,'not-dispatched');
  const row=projectTranscript(h.events).rows.find((row):row is TurnRow=>row.kind==='turn');
  assert.doesNotMatch(row?.actionNotice ?? '', /结果未确认|结果未知/);
});

test('workspace previews follow their real tool step and stay with the matching claimed question', () => {
  const h=timeline(); h.start();h.add('user/message',question('first','先看第一个'));h.step(1,1);
  const opened=(step:number,id:string)=>{
    h.call(1,step,id,'browser_workspace',{operation:'open',url:`https://example.test/${id}`});
    h.result(1,step,id,{body:{version:1,operation:'open',selectionStamp:'selection',dispatch:'dispatched',
      createdTabId:id,targetId:id,targetStamp:`stamp-${id}`,navigation:{status:'committed',url:`https://example.test/${id}`},
      presentation:{status:'background'}}});
  };
  h.answer(1,1,'第一段说明');opened(1,'work-first');h.step(1,2);h.answer(1,2,'第一个结果');
  const next=question('second','再看另一个');
  h.add('agent/inbox/spliced',{target:'next-step',start:0,removedCount:0,inserted:[next]});
  h.add('agent/inbox/spliced',{target:'next-step',start:0,removedCount:1,inserted:[]});
  h.step(1,3);h.add('user/message',next);h.answer(1,3,'第二段说明');opened(3,'work-second');
  h.step(1,4);h.answer(1,4,'第二个结果');h.end();
  const rows=projectTranscript(h.events).rows.filter((row):row is TurnRow=>row.kind==='turn');
  assert.deepEqual(rows.map(row=>({question:row.questionId,targets:row.workspaceTargets,step:row.workspacePreviewStep,
    answers:row.answers.map(answer=>answer.step)})),[
    {question:'first',targets:['work-first'],step:1,answers:[1,2]},
    {question:'second',targets:['work-second'],step:3,answers:[3,4]},
  ]);
});
function one(events: readonly TranscriptEvent[], turn = 1, liveTurn?: number): ExecutionRecord {
  const result = records(events, turn, liveTurn);
  assert.equal(result.length, 1);
  return result[0]!;
}

test('Native tab catalog with empty arguments is read-only and leaves no unconfirmed action on cold restore',()=>{
  for(const tabs of [[],[{sourceId:'A',title:'Current page',displayUrl:'https://example.test/',active:true,closeCandidate:false}]]) {
    const h=timeline();h.start();h.step(1,1);h.call(1,1,'tab-catalog','browser_tabs',{});
    h.result(1,1,'tab-catalog',{body:tabs});h.answer(1,2,'已查看当前标签页。');h.end();
    const record=one(h.events);
    assert.equal(record.readOnly,true);
    assert.equal(record.state,'succeeded');
    const cold=projectTranscript(h.events).rows.find((row):row is TurnRow=>row.kind==='turn');
    assert.ok(cold);assert.equal(cold.actionNotice,undefined);
    h.start(2);h.answer(2,1,'你好。');h.end(2);
    const restored=projectTranscript(h.events).rows.filter((row):row is TurnRow=>row.kind==='turn');
    assert.ok(restored.every(row=>!row.actionNotice),'history replay and a new turn cannot invent a write-outcome warning');
  }
});

test('Native tab catalog errors and absent receipts retain their evidence without a mutation-uncertainty warning',()=>{
  for(const result of [undefined,{isError:true,error:{code:'UNAVAILABLE'}},{isError:true,error:{code:'UNAVAILABLE'},body:[]},{body:{unexpected:true}},
    {body:[{sourceId:'A',title:'Page',displayUrl:'https://example.test/',active:true}]},
    {body:[{sourceId:'A',title:'Page',displayUrl:'https://example.test/',active:'true',closeCandidate:false}]}]) {
    const h=timeline();h.start();h.step(1,1);h.call(1,1,'tab-catalog','browser_tabs',{});
    if(result)h.result(1,1,'tab-catalog',result);
    h.end();
    assert.equal(one(h.events).readOnly,true);
    assert.equal(one(h.events).state,result?.isError?'failed':'unknown');
    const row=projectTranscript(h.events).rows.find((row):row is TurnRow=>row.kind==='turn');
    assert.ok(row);assert.equal(row.actionNotice,undefined);
  }
});

test('a read-only Native tab catalog cannot hide a real unknown write in the same restored turn',()=>{
  const h=timeline();h.start();h.step(1,1);h.call(1,1,'tabs','browser_tabs',{});h.result(1,1,'tabs',{body:[]});
  h.call(1,2,'actual-click','browser_action',{source_id:'A',operation:'click',node_id:7,ref:'ref'});h.end();
  const row=projectTranscript(h.events).rows.find((row):row is TurnRow=>row.kind==='turn');
  assert.ok(row?.actionNotice?.includes('点击网页控件结果未确认'));
  assert.equal(row?.actionNotice?.includes('查看标签页'),false);
});

test('legacy workspace tab creation and closure still retain genuine unknown-mutation warnings',()=>{
  for(const action of ['new','close']) {
    const h=timeline();h.start();h.step(1,1);h.call(1,1,'legacy-tab',workspace+'browser_tabs',{action});h.end();
    assert.equal(one(h.events).readOnly,false);
    assert.equal(one(h.events).state,'unknown');
    const row=projectTranscript(h.events).rows.find((row):row is TurnRow=>row.kind==='turn');
    assert.ok(row?.actionNotice?.includes('结果未确认'));
  }
});
const liveRecords = (events: readonly TranscriptEvent[], turn = 1) => records(events, turn, turn);
const oneLive = (events: readonly TranscriptEvent[], turn = 1) => one(events, turn, turn);
const turns = (events: readonly TranscriptEvent[]) => projectTranscript(events).rows.filter((row): row is TurnRow => row.kind === 'turn');
const native = (extra: Record<string, unknown> = {}) => ({sourceId: 'A', inputStopped: true, status: 'applied', ...extra});

test('historical image reading has one read-only progress line and no unknown-write footer',()=>{
  const h=timeline();h.start();h.step(1,1);h.call(1,1,'image','read_image',{operation:'observe',image_id:privateValue,question:privateValue});
  const running=oneLive(h.events);assert.equal(running.readOnly,true);assert.equal(running.icon,'page');
  assert.equal(running.text,'正在查看图片');assert.equal(toolProgressCategory('read_image'),'read');assert.ok(!running.text.includes(privateValue));
  h.result(1,1,'image',{body:{status:'observed',observation:privateValue}});h.answer(1,1,'图片说明。');h.end();
  assert.equal(turns(h.events)[0]!.actionNotice,undefined);
  const failure=timeline();failure.start();failure.step(1,1);failure.call(1,1,'image-fail','read_image',{operation:'observe'});
  failure.result(1,1,'image-fail',{isError:true});failure.end();assert.equal(one(failure.events).state,'failed');
  assert.equal(turns(failure.events)[0]!.actionNotice,undefined);
});

test('viewport screenshot is a read-only observation without a false unknown-write footer', () => {
  const h = timeline(); h.start(); h.step(1, 1);
  h.call(1, 1, 'screenshot', 'browser_screenshot', {source_id: 'A'});
  const running = oneLive(h.events);
  assert.equal(running.readOnly, true);
  assert.equal(running.icon, 'page');
  assert.equal(running.text, '正在查看网页画面');
  assert.equal(toolProgressCategory('browser_screenshot'), 'read');
  // The official tool persists render content; presentation meta is optional.
  h.result(1, 1, 'screenshot', {content: [
    {type: 'text', text: JSON.stringify({sourceId: 'A', documentId: 'doc-A', url: 'https://example.test/',
      capturedAt: '2026-12-02T02:55:31.302Z', image: {width: 1036, height: 840}})},
    {type: 'image', attachment: {attachmentId: 'sha256:' + 'a'.repeat(64), mediaType: 'image/png', width: 1036, height: 840, bytes: 10000}},
  ]});
  h.answer(1, 1, '上半部分有3个红色圆形。'); h.end();
  assert.equal(turns(h.events)[0]!.actionNotice, undefined);
  assert.notEqual(one(h.events).state, 'succeeded', 'display classification must not invent verified business completion');

  const failed = timeline(); failed.start(); failed.step(1, 1);
  failed.call(1, 1, 'failed-capture', 'browser_screenshot', {source_id: 'A'});
  failed.result(1, 1, 'failed-capture', {isError: true, error: {code: 'CAPTURE_FAILED'}}); failed.end();
  assert.equal(one(failed.events).state, 'failed', 'a capture failure remains a failed read');
});

test('screenshot classification cannot hide an unknown write in the same turn', () => {
  const h = timeline(); h.start(); h.step(1, 1);
  h.call(1, 1, 'screenshot', 'browser_screenshot', {source_id: 'A'});
  h.result(1, 1, 'screenshot');
  h.call(1, 1, 'click', 'browser_action', {source_id: 'A', operation: 'click', ref: 'observation', node_id: 7});
  h.result(1, 1, 'click', {body: {sourceId: 'A', inputStopped: true, status: 'unknown'}});
  h.answer(1, 1, '当前页面需要确认。'); h.end();
  assert.match(turns(h.events)[0]!.actionNotice ?? '', /点击网页控件结果未确认/);
  assert.doesNotMatch(turns(h.events)[0]!.actionNotice ?? '', /执行操作|查看网页画面/);
  assert.equal(records(h.events)[1]!.readOnly, false);
  assert.equal(records(h.events)[1]!.state, 'unknown');
});

test('settled reload and history receipts remove the false unknown notice without claiming the destination task',()=>{
  const h=timeline();h.start();
  const cases=[
    {name:'browser_reload_tab',args:{source_id:'A'},changeKind:'new-document',text:'网页已刷新'},
    {name:'browser_traverse_history',args:{source_id:'A',delta:-1},changeKind:'new-document',text:'页面已变化'},
    {name:'browser_traverse_history',args:{source_id:'A',delta:1},changeKind:'same-document',text:'页面已变化'},
  ];
  for(const [index,item]of cases.entries()){
    h.step(1,index+1);h.call(1,index+1,'history-'+index,item.name,item.args);
    h.result(1,index+1,'history-'+index,{body:native({status:'document-changed',changeKind:item.changeKind,
      documentId:'old-document',url:'https://example.test/article',ref:null,nodes:[],view:null,truncated:false,
      operationPermission:'session',documentObservationRequired:true})});
  }
  h.answer(1,3,'页面已变化。');h.end();
  assert.deepEqual(records(h.events).map(row=>({state:row.state,text:row.text})),cases.map(item=>({state:'succeeded',text:item.text})));
  assert.equal(turns(h.events)[0]!.actionNotice,undefined,'a settled page-change receipt must not produce the user-reported unknown footer');
  assert.ok(records(h.events).every(row=>row.resolved!==true));
});

test('reload and history page-change projection keeps uncertain malformed and mismatched receipts unknown',()=>{
  const base=native({status:'document-changed',changeKind:'new-document',documentId:'old-document',
    url:'https://example.test/article',ref:null,nodes:[],view:null,truncated:false});
  const cases:[string,Record<string,unknown>,Record<string,unknown>][]=[
    ...[
      {sourceId:'B'},{inputStopped:false},{documentId:''},{url:'file:///private'},
      {changeKind:['new-document']},{changeKind:'unknown'},{truncated:true},{nodes:[{node_id:1}]},
      {ref:'old-reference'},{view:{active:true}},{operationOutcome:'unknown'},{failureCode:'kUnknown'},
      {policyReason:'submit-control'},{submissionDispatch:'attempted'},{createdTabId:'B'},
      {status:'applied'},{changeKind:'same-document'},
    ].map(change=>['browser_reload_tab',{source_id:'A'},change] as [string,Record<string,unknown>,Record<string,unknown>]),
    ...[0,1.5,2147483648,-2147483649,'1'].map(delta=>['browser_traverse_history',{source_id:'A',delta},{}] as [string,Record<string,unknown>,Record<string,unknown>]),
  ];
  for(const [name,args,change]of cases){
    const h=timeline();h.start();h.step(1,1);h.call(1,1,'history',name,args);h.result(1,1,'history',{body:{...base,...change}});h.end();
    assert.equal(one(h.events).state,'unknown',JSON.stringify({name,args,change}));
    assert.doesNotMatch(one(h.events).text,/已刷新|已变化|已完成/);
  }
});

test('a settled history page change cannot resolve an earlier dispatch refusal or a differently paired call',()=>{
  for(const name of ['browser_reload_tab','browser_traverse_history']){
    const args={source_id:'A',...name==='browser_traverse_history'?{delta:-1}:{}};
    const body=native({status:'document-changed',changeKind:'new-document',documentId:'old-document',
      url:'https://example.test/article',ref:null,nodes:[],view:null,truncated:false});
    const h=timeline();h.start();h.step(1,1);h.call(1,1,'history',name,args);
    h.result(1,1,'history',{body:{sourceId:'A',status:'observation-required',operationDispatched:false}});
    h.step(1,2);h.call(1,2,'history',name,args);h.result(1,1,'wrong-call',{body});
    assert.equal(records(h.events,1,1)[1]!.state,'running');
    h.result(1,2,'history',{body});h.end();
    assert.equal(records(h.events)[0]!.state,'not-dispatched');
    assert.notEqual(records(h.events)[0]!.resolved,true,'page-change evidence is not a general resolution of earlier preconditions');
    assert.equal(records(h.events)[1]!.state,'succeeded');
  }
});

test('an asynchronous close request is displayed as requested rather than closed or failed',()=>{
  const h=timeline();h.start();h.step(1,1);
  h.call(1,1,'close','browser_close_tabs',{source_ids:['A']});
  h.result(1,1,'close',{body:{kind:'aegis-browser-tabs',operation:'close',results:[{sourceId:'A',status:'close-requested'}]}});
  const record=one(h.events);assert.equal(record.state,'succeeded');assert.equal(record.text,'已请求关闭标签页');
  assert.notEqual(record.resolved,true,'a requested close is not domain confirmation of a completed close');
});

test('a text-fill dispatch cannot be displayed as completed without actual matching field evidence', () => {
  for (const [verification, expected] of [
    [undefined, 'unknown'],
    [{status: 'mismatched', node_id: 7, actualValue: ''}, 'failed'],
    [{status: 'matched', node_id: 7, actualValue: 'MX Master 3S'}, 'succeeded'],
    [{status: 'matched', node_id: 7, actualValue: ''}, 'unknown'],
  ] as const) {
    const h = timeline(); h.start(); h.step(1, 1);
    h.call(1, 1, 'fill', 'browser_action', {source_id: 'A', operation: 'fill', node_id: 7, text: 'MX Master 3S'});
    h.result(1, 1, 'fill', {body: native({documentId: 'doc-A', url: 'https://example.test/form',
      ...(verification ? {fillVerification: verification} : {})})});
    assert.equal(one(h.events).state, expected);
  }
});
const pageMeta = (extra: Record<string, unknown> = {}) => ({
  kind: 'aegis-page-read.v1', operation: 'read', sourceId: 'A', documentId: 'doc-A', title: 'Controlled page',
  url: 'https://example.test/article', capturedAt: '2026-11-27T00:00:00Z', contentVersion: 'a'.repeat(64),
  offset: 0, endOffset: 20, scanTruncated: true, snippet: 'A bounded excerpt', matchCount: 0, ...extra,
});

test('only formal calls create safe records; deltas, orphan results and raw payloads do not become display text', () => {
  const h = timeline(); h.start(); h.step(1, 1);
  h.add('assistant/live-chunk', {turn: 1, step: 1, attemptId: 'draft', chunk: {
    type: 'tool-call-delta', index: 0, id: 'draft-call', name: 'browser_action', argumentsDelta: '{"text":"' + privateValue}});
  h.answer(1, 1, 'A model may describe an action without dispatching it.');
  h.result(1, 1, 'missing-call', {body: native()});
  assert.equal(projectExecutionRecords(h.events).size, 0);
  h.call(1, 1, 'fill', 'browser_action', {source_id: 'A', operation: 'fill', text: privateValue, ref: privateValue});
  h.result(1, 1, 'fill', {content: [{type: 'text', text: privateValue}]});
  h.call(1, 1, 'unknown', 'untrusted-' + privateValue, {url: 'https://user:password@example.test/' + privateValue});
  const projected = liveRecords(h.events);
  assert.equal(projected.length, 2);
  assert.equal(projected[0]!.state, 'unknown');
  assert.equal(projected[1]!.state, 'running');
  assert.doesNotMatch(JSON.stringify(projected), /PRIVATE_EXECUTION_CANARY|password|draft-call/);
  assert.ok(projected.every(record => record.label && record.text && !/[\u0000-\u001f]/.test(record.text)));
  { // A loaded pending approval is historical unless live ownership is supplied.
    const h = timeline(); h.start(); h.step(1, 1); h.call(1, 1, 'pending', workspace + 'browser_click');
    h.add('approval/asked', {id: 'pending-approval', callId: 'pending', toolName: workspace + 'browser_click'});
    assert.equal(one(h.events).state, 'unknown');
    assert.doesNotMatch(one(h.events).text, /正在|等待你确认/);
    assert.equal(oneLive(h.events).state, 'approval');
    assert.equal(one(h.events, 1, 99).state, 'unknown', 'an unrelated live session/turn cannot make history look active');
    const cold = turns(h.events).find(row => row.turn === 1)!;
    assert.equal(cold.operations![0]!.state, 'unknown');
    const live = projectTranscript(h.events, {live: true}).rows.find((row): row is TurnRow => row.kind === 'turn')!;
    assert.equal(live.operations![0]!.state, 'approval');
  }
});

test('result ownership uses turn, step and call ID; a repeated ID in another step or turn remains independent', () => {
  const h = timeline(); h.start(); h.step(1, 1);
  h.call(1, 1, 'same', 'web_search', {query: 'first query'});
  h.step(1, 2); h.call(1, 2, 'same', 'web_search', {query: 'second query'});
  h.result(1, 99, 'same', {meta: {sources: [], truncated: false}});
  h.result(9, 1, 'same', {meta: {sources: [], truncated: false}});
  h.result(1, 1, 'different', {meta: {sources: [], truncated: false}});
  assert.deepEqual(liveRecords(h.events).map(record => record.state), ['running', 'running']);
  h.result(1, 1, 'same', {meta: {sources: [], truncated: false}});
  h.result(1, 2, 'same', {isError: true, error: {code: 'AEGIS_SEARCH_RATE_LIMIT', message: privateValue}});
  assert.deepEqual(records(h.events).map(record => record.state), ['empty', 'failed']);
  assert.notEqual(records(h.events)[0]!.key, records(h.events)[1]!.key);
  h.end(); h.start(2); h.step(2, 1); h.call(2, 1, 'same', 'web_search', {query: 'third query'});
  assert.equal(oneLive(h.events, 2).state, 'running');
  assert.notEqual(one(h.events, 2).key, records(h.events)[0]!.key);
  { // A new formal turn also fences a previous call whose ending is absent.
    const h = timeline(); h.start(); h.step(1, 1); h.call(1, 1, 'shared', 'web_search', {query: 'old query'});
    h.start(2); h.step(2, 1); h.call(2, 1, 'shared', 'web_search', {query: 'new query'});
    assert.equal(one(h.events, 1, 2).state, 'unknown');
    assert.equal(oneLive(h.events, 2).state, 'running');
    assert.equal(one(h.events, 1, 1).state, 'unknown', 'old live evidence is insufficient once a later formal turn has started');
    assert.equal(one(h.events, 2).state, 'unknown');
  }
});

test('formal endings freeze missing results: normal completion stays unknown, interrupted reads stop, and effects remain unknown', () => {
  for (const kind of ['completed', 'aborted', 'error'] as const) {
    const h = timeline(); h.start(); h.step(1, 1);
    h.call(1, 1, 'read', 'read_page', {source_id: 'A'});
    h.call(1, 1, 'effect', 'browser_action', {source_id: 'A', operation: 'fill'});
    h.end(1, kind);
    const before = structuredClone(records(h.events));
    assert.deepEqual(before.map(record => record.state), [kind === 'completed' ? 'unknown' : 'stopped', 'unknown']);
    assert.ok(before.every(record => !/正在|等待你确认|成功/.test(record.text)));
    h.result(1, 1, 'read', {meta: pageMeta()});
    h.result(1, 1, 'effect', {body: native()});
    h.call(1, 2, 'late-call', 'web_search', {query: 'late'});
    assert.deepEqual(records(h.events), before, 'late publications cannot rewrite an already ended record');
    h.start(2); h.step(2, 1); h.call(2, 1, 'effect', 'browser_action', {source_id: 'A'});
    assert.equal(oneLive(h.events, 2).state, 'running');
  }
});

test('a download aborted during confirmation keeps its decision, never inferring it after approval', () => {
  for (const outcome of ['cancelled', 'rejected', 'allowed-once', undefined] as const) {
    for (const error of [undefined, {name: 'AbortError', code: 'ABORTED'}]) {
      const h = timeline();
      h.start(); h.step(1, 1);
      h.call(1, 1, 'file', 'browser_workspace_download', {operation:'download', target_id:'work', target_stamp:'stamp'});
      h.add('approval/asked', {id:'ask', callId:'file', toolName:'browser_workspace_download'});
      if (outcome) h.add('approval/decided', {id:'ask', outcome});
      h.result(1, 1, 'file', {isError:true, error});
      const expected = outcome === 'rejected' || outcome === 'cancelled' ? 'not-approved' : 'unknown';
      assert.equal(records(h.events, 1, 1)[0]!.state, expected);
      assert.equal(records(h.events, 1, 1)[0]!.settled, true);
      h.end(1, 'aborted');
      assert.equal(records(h.events)[0]!.state, expected);
    }
  }
});

test('approval follows its formal ID, and an old decision cannot approve a new turn that reuses a call ID', () => {
  const h = timeline(); h.start(); h.step(1, 1); h.call(1, 1, 'click', workspace + 'browser_click');
  h.add('approval/asked', {id: 'old-approval', callId: 'click', toolName: workspace + 'browser_click'});
  assert.equal(oneLive(h.events).state, 'approval');
  h.add('approval/decided', {id: 'unrelated', outcome: 'allowed-once'});
  assert.equal(oneLive(h.events).state, 'approval');
  h.end(1, 'aborted'); h.start(2); h.step(2, 1); h.call(2, 1, 'click', workspace + 'browser_click');
  h.add('approval/asked', {id: 'current-approval', callId: 'click', toolName: workspace + 'browser_click'});
  h.add('approval/decided', {id: 'old-approval', outcome: 'allowed-once'});
  assert.equal(one(h.events).state, 'unknown');
  assert.equal(oneLive(h.events, 2).state, 'approval');
  h.add('approval/decided', {id: 'current-approval', outcome: 'allowed-once'});
  assert.equal(oneLive(h.events, 2).state, 'running');
  assert.doesNotMatch(oneLive(h.events, 2).text, /已执行|成功/);
  h.step(2, 2); h.call(2, 2, 'refused', workspace + 'browser_click');
  h.add('approval/asked', {id: 'refusal', callId: 'refused', toolName: workspace + 'browser_click'});
  h.add('approval/decided', {id: 'refusal', outcome: 'rejected'});
  assert.equal(liveRecords(h.events, 2).at(-1)!.state, 'not-approved');
  h.end(2, 'aborted');
  assert.equal(liveRecords(h.events, 2).at(-1)!.state, 'not-approved');
});

test('approval without step ownership never guesses between pending same-ID same-tool calls', () => {
  const h = timeline(); h.start(); h.step(1, 1); h.call(1, 1, 'shared', workspace + 'browser_click');
  h.step(1, 2); h.call(1, 2, 'shared', workspace + 'browser_click');
  h.add('approval/asked', {id: 'ambiguous', callId: 'shared', toolName: workspace + 'browser_click'});
  h.add('approval/decided', {id: 'ambiguous', outcome: 'allowed-once'});
  assert.deepEqual(liveRecords(h.events).map(record => record.state), ['running', 'running']);
  h.result(1, 1, 'shared', {body: {status: 'completed'}});
  h.add('approval/asked', {id: 'unique', callId: 'shared', toolName: workspace + 'browser_click'});
  assert.deepEqual(liveRecords(h.events).map(record => record.state), ['unknown', 'approval']);
});

test('search and page results require existing validated metadata; empty, partial and failed receipts remain distinct', () => {
  const h = timeline(); h.start();
  const cases: {name: string; meta?: unknown; isError?: boolean; expected: ExecutionState}[] = [
    {name: 'web_search', meta: {sources: [{url: 'https://source.test/item', title: 'Source'}], truncated: false}, expected: 'succeeded'},
    {name: 'web_search', meta: {sources: [], truncated: true}, expected: 'empty'},
    {name: 'web_search', meta: {sources: 'invented', truncated: false}, expected: 'unknown'},
    {name: 'read_page', meta: pageMeta(), expected: 'succeeded'},
    {name: 'find_in_page', meta: pageMeta({operation: 'find', matchCount: 0}), expected: 'empty'},
    {name: 'read_page', meta: pageMeta({offset: -1}), expected: 'unknown'},
    {name: 'read_page', meta: pageMeta(), isError: true, expected: 'failed'},
  ];
  for (const [index, item] of cases.entries()) {
    const id = 'read-' + index; h.call(1, index + 1, id, item.name, {source_id: 'A'});
    h.result(1, index + 1, id, {meta: item.meta, isError: item.isError, body: {status: 'success', message: privateValue}});
  }
  assert.deepEqual(records(h.events).map(record => record.state), cases.map(item => item.expected));
  assert.ok(records(h.events).every(record => !/全文|完整读取|PRIVATE_EXECUTION_CANARY/.test(record.text)));
});

test('Firecrawl retains document-level blocked, unknown and empty facts without inspecting JSON inside page prose', () => {
  const h = timeline(); h.start();
  const cases: {content: readonly unknown[]; expected: ExecutionState}[] = [
    {content: [{type: 'text', text: '{"blocked":true,"markdown":"blocked"}'}], expected: 'failed'},
    {content: [{type: 'text', text: '{"blocked":null,"markdown":"prefix","truncated":true}'}], expected: 'unknown'},
    {content: [{type: 'text', text: '{"markdown":"{\\"blocked\\":true}","truncated":true}'}], expected: 'succeeded'},
    {content: [{type: 'text', text: '{"markdown":"old cut'}], expected: 'unknown'},
    {content: [{type: 'text', text: '   '}], expected: 'empty'},
    {content: [{type: 'text', text: 'x'.repeat(1_048_577)}], expected: 'unknown'},
  ];
  for (const [index, item] of cases.entries()) {
    h.call(1, index + 1, 'scrape-' + index, scrape, {url: 'https://example.test/article'});
    h.result(1, index + 1, 'scrape-' + index, {content: item.content});
  }
  assert.deepEqual(records(h.events).map(record => record.state), cases.map(item => item.expected));
  assert.match(records(h.events)[2]!.text, /资料.*返回/);
  assert.doesNotMatch(records(h.events)[2]!.text, /全文|完整|成功/);
});

test('file preparation needs a validated durable attachment, not text promising a local file or download', () => {
  const h = timeline(); h.start();
  const file = {attachmentId: 'sha256:' + 'b'.repeat(64), name: 'note.txt', bytes: 12};
  h.call(1, 1, 'created', 'create_file');
  h.result(1, 1, 'created', {meta: {kind: 'aegis-generated-file.v1', file, format: 'txt', warnings: []}});
  h.call(1, 2, 'promise', 'create_file');
  h.result(1, 2, 'promise', {content: [{type: 'text', text: 'Saved C:\\private\\note.txt and downloaded successfully'}]});
  h.call(1, 3, 'download', workspace + 'browser_save_link');
  h.result(1, 3, 'download', {content: [{type: 'file', attachment: file}]});
  h.call(1, 4, 'failed-download', workspace + 'browser_save_link');
  h.result(1, 4, 'failed-download', {content: [{type: 'file', attachment: file}], isError: true, error: {code: 'TOOL_OUTCOME_UNKNOWN'}});
  assert.deepEqual(records(h.events).map(record => record.state), ['succeeded', 'unknown', 'succeeded', 'unknown']);
  assert.ok(records(h.events).every(record => !/已下载|下载成功|C:\\private/.test(record.text)));
});

test('Native click dispatch and tab creation do not turn same-URL document changes into verified navigation', () => {
  const h = timeline(); h.start();
  h.call(1, 1, 'click', 'browser_action', {source_id: 'A', operation: 'click'});
  h.result(1, 1, 'click', {body: native()});
  h.call(1, 2, 'submit', 'browser_action', {source_id: 'A', operation: 'click'});
  h.result(1, 2, 'submit', {body: native({submissionDispatch: 'attempted'})});
  h.call(1, 3, 'tab', 'browser_open_tab', {source_id: 'A', url: 'https://example.test/destination'});
  h.result(1, 3, 'tab', {body: native({createdTabId: 'B', createdTabUrl: 'https://example.test/destination'})});
  h.call(1, 4, 'navigate', 'browser_navigate', {source_id: 'A', url: 'https://example.test/destination'});
  h.result(1, 4, 'navigate', {body: native({status: 'document-changed', url: 'https://example.test/destination'})});
  assert.deepEqual(records(h.events).map(record => record.state), ['succeeded', 'unknown', 'succeeded', 'unknown']);
  assert.match(records(h.events)[0]!.text, /点击.*已执行/);
  assert.match(records(h.events)[1]!.text, /尝试.*未确认/);
  assert.equal(records(h.events)[2]!.text, '新标签页已创建');
  assert.doesNotMatch(records(h.events)[2]!.text, /打开.*成功|加载.*成功/);
  assert.doesNotMatch(records(h.events)[3]!.text, /成功|已打开|已到达/);
  h.step(1, 5);
  assert.equal(projectTranscript(h.events).progressText, '正在等待模型响应…');
  assert.doesNotMatch(projectTranscript(h.events).progressText, /正在操作|正在点击/);
});

test('owned invalid-target recovery errors mean no dispatch, without reclassifying unproven Native or unrelated errors', () => {
  const h=timeline();h.start();
  for(const [index,item] of [
    {name:'browser_workspace_action',errorName:'HarnessError',expected:'not-dispatched'},
    {name:'browser_workspace_hover',errorName:'HarnessError',expected:'not-dispatched'},
    {name:'browser_workspace_action',errorName:'NativeChannelError',expected:'unknown'},
    {name:'browser_action',errorName:'HarnessError',expected:'unknown'},
  ].entries()){
    h.call(1,index+1,'invalid-'+index,item.name,{operation:'click',target_id:'work',target_stamp:'stamp',ref:'old-ref',node_id:777});
    h.result(1,index+1,'invalid-'+index,{isError:true,error:{name:item.errorName,code:'invalid-target'}});
    const record=records(h.events).at(-1)!;assert.equal(record.state,item.expected);
    assert.doesNotMatch(record.text,/成功|已执行/);
  }
});

test('Native failure and refusal receipts require their existing identity and dispatch contracts', () => {
  const h = timeline(); h.start();
  const cases: {body: Record<string, unknown>; expected: ExecutionState}[] = [
    {body: native({sourceId: 'B'}), expected: 'unknown'},
    {body: native({inputStopped: false}), expected: 'unknown'},
    {body: native({operationOutcome: 'unknown'}), expected: 'unknown'},
    {body: native({sourceId: 'B', status: 'not-applied'}), expected: 'unknown'},
    {body: native({status: 'not-applied'}), expected: 'failed'},
    {body: {operationDispatched: false}, expected: 'unknown'},
    {body: {status: 'observation-required', operationDispatched: false}, expected: 'not-dispatched'},
    {body: {status: 'foreground-required', operationDispatched: false}, expected: 'not-dispatched'},
    {body: {status: 'foreground-required'}, expected: 'unknown'},
    {body: {status: 'enter-not-sent', operationDispatched: false, approvalOutcome: 'rejected'}, expected: 'not-approved'},
    {body: native({status: 'submission-rejected', submissionDispatch: 'not-sent', approvalOutcome: 'rejected'}), expected: 'not-approved'},
    {body: native({status: 'requires-user'}), expected: 'not-approved'},
  ];
  for (const [index, item] of cases.entries()) {
    h.call(1, index + 1, 'native-' + index, 'browser_action', {source_id: 'A', operation: 'fill'});
    h.result(1, index + 1, 'native-' + index, {body: item.body});
  }
  assert.deepEqual(records(h.events).map(record => record.state), cases.map(item => item.expected));
  assert.match(records(h.events).at(-1)!.text, /需由你/);
  assert.doesNotMatch(records(h.events).at(-1)!.text, /拒绝|已执行|成功/);
});

test('an MCP RPC result or cancellation never proves a webpage effect or navigation succeeded', () => {
  const h = timeline(); h.start();
  h.call(1, 1, 'navigate', workspace + 'browser_navigate', {url: 'https://example.test'});
  h.result(1, 1, 'navigate', {body: {status: 'success', text: 'Page opened successfully'}});
  for (const [index, code] of ['ABORTED', 'TOOL_OUTCOME_UNKNOWN', 'ABORTED_BEFORE_DISPATCH'].entries()) {
    h.call(1, index + 2, code, workspace + 'browser_click');
    h.result(1, index + 2, code, {isError: true, error: {code, message: privateValue}});
  }
  h.call(1, 5, 'read-cancel', workspace + 'browser_snapshot');
  h.result(1, 5, 'read-cancel', {isError: true, error: {code: 'ABORTED'}});
  assert.deepEqual(records(h.events).map(record => record.state), ['unknown', 'unknown', 'unknown', 'not-dispatched', 'stopped']);
  assert.ok(records(h.events).every(record => !/打开.*成功|PRIVATE_EXECUTION_CANARY/.test(record.text)));
  assert.ok(records(h.events).filter(record => record.state === 'unknown')
    .every(record => !/未执行|没有执行/.test(record.text)), 'unknown dispatch must not claim that the operation never ran');
  h.call(1, 6, 'legacy-without-content', 'browser_action', {source_id: 'A'});
  h.add('tool/result', {turn: 1, step: 6, message: {toolCallId: 'legacy-without-content', isError: false}});
  assert.doesNotThrow(() => projectExecutionRecords(h.events));
  assert.equal(records(h.events).at(-1)!.state, 'unknown', 'a missing legacy result body cannot crash projection or prove success');
});

test('claimed interjections keep operation-only earlier steps with their original question and never duplicate a turn process', () => {
  const h = timeline(); h.start();
  h.add('user/message', question('original', 'Original question')); h.step(1, 1);
  h.call(1, 1, 'early', 'browser_action', {source_id: 'A', operation: 'fill'}); h.result(1, 1, 'early', {body: native()});
  const interjection = question('interjection', 'Additional question');
  h.add('agent/inbox/spliced', {target: 'next-step', start: 0, removedCount: 0, inserted: [interjection]});
  h.add('agent/inbox/spliced', {target: 'next-step', start: 0, removedCount: 1, inserted: []});
  h.step(1, 2); h.add('user/message', interjection);
  h.call(1, 2, 'later', 'browser_action', {source_id: 'A', operation: 'scroll'}); h.result(1, 2, 'later', {body: native()});
  h.answer(1, 2, 'The final answer'); h.end();
  const rows = turns(h.events);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.questionId), ['original', 'interjection']);
  assert.deepEqual(rows.map(row => row.operations?.map(record => record.step)), [[1], [2]]);
  assert.equal(rows[0]!.answers.length, 0, 'an operation is visible even when its step produced no assistant prose');
  assert.deepEqual(rows[1]!.answers.map(answer => answer.text), ['The final answer']);
  assert.equal(new Set(rows.flatMap(row => row.operations?.map(record => record.key) ?? [])).size, 2);
  assert.ok(rows.every(row => row.endKind === 'completed'));
});

test('history replay and regeneration preserve old facts without copying earlier actions into a new answer version or export', () => {
  const h = timeline(); h.start(); h.add('user/message', question('original', 'Original question')); h.step(1, 1);
  h.call(1, 1, 'history-search', 'web_search', {query: 'EXECUTION_QUERY_ONLY'});
  h.result(1, 1, 'history-search', {isError: true, error: {code: 'AEGIS_SEARCH_RATE_LIMIT'}});
  h.answer(1, 1, 'ORIGINAL_ANSWER'); const end = h.end();
  const old = structuredClone(records(h.events));
  h.start(2); h.add('user/message', {id: 'regeneration', role: 'user', source: {
    kind: 'aegis-regeneration', actionId: 'regenerate', commandId: 'regen-command', rootTurn: 1, parentTurn: 1,
    parentEndSeq: Number(end.seq), originalMessageId: 'original'}, content: [{type: 'text', text: 'Regenerate'}]});
  h.step(2, 1); h.answer(2, 1, 'REGENERATED_ANSWER'); h.end(2);
  h.start(3); h.add('user/message', question('next-question', 'Next question')); h.step(3, 1); h.answer(3, 1, 'NEXT_ANSWER'); h.end(3);
  assert.deepEqual(records(h.events), old);
  assert.equal(records(h.events, 2).length, 0); assert.equal(records(h.events, 3).length, 0);
  const projected = projectTranscript(h.events), replayed = projectTranscript(structuredClone(h.events));
  assert.deepEqual(replayed.rows, projected.rows);
  const regenerated = turns(h.events).find(row => row.turn === 2)!;
  assert.equal(regenerated.evidence.searches.length, 1, 'historical evidence may be reused without pretending to re-execute its tool');
  assert.equal(regenerated.operations?.length ?? 0, 0);
  const visible = answerVersions(projected.rows, new Map()).rows.filter((row): row is TurnRow => row.kind === 'turn');
  assert.equal(visible.find(row => row.rootTurn === 1)!.operations?.length ?? 0, 0);
  const exported = conversationText(h.events);
  assert.match(exported, /REGENERATED_ANSWER/); assert.match(exported, /NEXT_ANSWER/);
  assert.doesNotMatch(exported, /ORIGINAL_ANSWER|EXECUTION_QUERY_ONLY|等待你确认|搜索.*未成功/);
});

test('fully represented search failures suppress only the duplicate short status and never delete durable source facts', t => {
  const h = timeline(); h.start(); h.step(1, 1);
  h.call(1, 1, 'failed', 'web_search', {query: 'controlled query'});
  h.result(1, 1, 'failed', {isError: true, error: {code: 'AEGIS_SEARCH_RATE_LIMIT'}}); h.answer(1, 1, 'ANSWER'); h.end();
  const row = turns(h.events)[0]!, evidenceBefore = structuredClone(row.evidence);
  const dom = new JSDOM('<body/>'), view = createTurnEvidence(dom.window.document, () => {});
  dom.window.document.body.append(view.element); t.after(() => {view.dispose(); dom.window.close();});
  const status = view.element.querySelector<HTMLElement>('.search-status')!;
  view.update(row.evidence); assert.equal(status.hidden, false);
  const covered = new Set(row.operations!.filter(record => record.state === 'failed' || record.state === 'unknown').map(record => record.key));
  view.update(row.evidence, false, covered); assert.equal(status.hidden, true);
  assert.deepEqual(row.evidence, evidenceBefore);
  assert.equal(row.evidence.searches[0]!.display.error, 'AEGIS_SEARCH_RATE_LIMIT');
  view.update(row.evidence); assert.equal(status.hidden, false, 'the independent source component retains its original default behavior');
});

test('partial process coverage and regeneration without new operations retain the short failure feedback', t => {
  const h = timeline(); h.start(); h.add('user/message', question('original', 'Original question')); h.step(1, 1);
  for (const id of ['failed-a', 'failed-b']) {
    h.call(1, 1, id, 'web_search', {query: id});
    h.result(1, 1, id, {isError: true, error: {code: 'AEGIS_SEARCH_TIMEOUT'}});
  }
  h.answer(1, 1, 'ORIGINAL'); const end = h.end();
  const row = turns(h.events)[0]!;
  const dom = new JSDOM('<body/>'), view = createTurnEvidence(dom.window.document, () => {});
  dom.window.document.body.append(view.element); t.after(() => {view.dispose(); dom.window.close();});
  const status = view.element.querySelector<HTMLElement>('.search-status')!;
  view.update(row.evidence, false, new Set([row.operations![0]!.key])); assert.equal(status.hidden, false);
  h.start(2); h.add('user/message', {id: 'regen-feedback', role: 'user', source: {kind: 'aegis-regeneration',
    actionId: 'again', commandId: 'again-command', rootTurn: 1, parentTurn: 1, parentEndSeq: Number(end.seq), originalMessageId: 'original'},
    content: [{type: 'text', text: 'Regenerate'}]});
  h.step(2, 1); h.answer(2, 1, 'REGENERATED'); h.end(2);
  const regenerated = turns(h.events).find(item => item.turn === 2)!;
  assert.equal(regenerated.evidence.searches.length, 2); assert.equal(regenerated.operations?.length ?? 0, 0);
  view.update(regenerated.evidence, false, new Set()); assert.equal(status.hidden, false);
});

/** Controlled model/provider drive the real official Host tool loop and existing UI copy path. */
class ExecutionCopyModel extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    if (this.calls.length === 1) {
      yield {type: 'block-start', index: 0, blockType: 'tool-call'};
      yield {type: 'block-end', index: 0, block: {type: 'tool-call', id: ToolCallId('copy-search'), name: 'web_search', arguments: '{"query":"EXECUTION_COPY_QUERY"}'}};
      yield {type: 'finish', reason: {kind: 'tool-calls'}}; return;
    }
    yield {type: 'block-start', index: 0, blockType: 'text'};
    yield {type: 'block-end', index: 0, block: {type: 'text', text: 'ANSWER_ONLY'}};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }
}

test('actual answer copy and conversation export exclude the single-line execution feedback', {timeout: 30000}, async t => {
  const base = fileURLToPath(new URL('../.artifacts/execution-records/', import.meta.url));
  await mkdir(base, {recursive: true}); const dataRoot = await mkdtemp(join(base, 'profile-'));
  let host: Awaited<ReturnType<typeof startAssistantHost>> | undefined;
  let app: Awaited<ReturnType<typeof listenAssistantApp>> | undefined;
  let page: Awaited<ReturnType<typeof openAppTestPage>> | undefined;
  t.after(async () => {
    try {await page?.close();} finally {
      try {await app?.dispose();} finally {
        try {await host?.fiber.dispose();} finally {
          assert.equal(dirname(resolve(dataRoot)), resolve(base)); await rm(dataRoot, {recursive: true, force: true});
        }
      }
    }
  });
  const model = new ExecutionCopyModel(); let searches = 0;
  host = await startAssistantHost({dataRoot, model: {provider: 'fixture-only', model: 'fixture'}, skills: false, contextualTitles: false,
    search: {id: 'exa-mcp', async search(request, signal) {
      signal?.throwIfAborted(); searches++;
      return {provider: 'exa-mcp', query: request.query, retrievedAt: new Date().toISOString(), truncated: false, sources: []};
    }}, prepare(ctx) {ctx.inject(['llm'], child => {child.llm.registerAdapter(['fixture-only'], model);});}});
  app = await listenAssistantApp(host, '8'.repeat(64)); page = await openAppTestPage({origin: app.origin, token: '8'.repeat(64)});
  const ui = page, activeHost = host;
  await ui.wait(() => !!ui.sessionId && !ui.button('model-toggle').disabled, 'execution copy fixture ready');
  ui.edit('Run the controlled search'); await ui.wait(() => !ui.button('send').disabled, 'controlled search sendable'); ui.button('send').click();
  const events = () => activeHost.sessions.get(ui.sessionId as SessionId)!.snapshotEvents().map(event => event as TranscriptEvent);
  await ui.wait(() => events().some(event => event.type === 'turn/end' && event.data.reason.kind === 'completed')
    && ui.element('messages').querySelector<HTMLButtonElement>('.copy-answer')?.hidden === false, 'official answer and copy ready');
  const record = one(events()); assert.equal(record.state, 'empty');
  const process = ui.element('messages').querySelector<HTMLElement>('.execution-header')!;
  assert.equal(process.hidden, true);
  assert.equal(process.querySelector('.execution-title'), null,
    'the terminal activity slot stays hidden and is excluded by answer copy');
  assert.equal(process.querySelector('button,[aria-expanded],.execution-viewport,.execution-list,.execution-item'), null,
    'the current one-line design has no retained disclosure or historical tool list');
  const writes: string[] = [];
  Object.defineProperty(ui.dom.window.navigator, 'clipboard', {value: {async writeText(text: string) {writes.push(text);}}});
  ui.element('messages').querySelector<HTMLButtonElement>('.copy-answer')!.click();
  await ui.wait(() => writes.length === 1, 'answer-only copy'); assert.deepEqual(writes, ['ANSWER_ONLY']);
  const exported = conversationText(events()); assert.match(exported, /ANSWER_ONLY/);
  assert.doesNotMatch(exported, /EXECUTION_COPY_QUERY|未返回匹配内容|执行过程/);
  assert.equal(searches, 1); assert.equal(model.calls.length, 2); assert.deepEqual(ui.errors, []);
});

test('actual UI keeps required user action without appending diagnostic history after reopening and on the next question', {timeout:30000}, async t => {
  const base=fileURLToPath(new URL('../.artifacts/execution-records/',import.meta.url));
  await mkdir(base,{recursive:true});const dataRoot=await mkdtemp(join(base,'notice-'));
  let host:Awaited<ReturnType<typeof startAssistantHost>>|undefined;
  let app:Awaited<ReturnType<typeof listenAssistantApp>>|undefined;
  let page:Awaited<ReturnType<typeof openAppTestPage>>|undefined;
  t.after(async()=>{try{await page?.close();}finally{try{await app?.dispose();}finally{try{await host?.fiber.dispose();}finally{
    assert.equal(dirname(resolve(dataRoot)),resolve(base));await rm(dataRoot,{recursive:true,force:true});}}}});
  const model=new FixtureModel();
  model.stream=async function*(options:GenerateOptions):AsyncIterable<StreamChunk>{
    this.calls.push(options);
    const name=this.calls.length===1?'browser_action':this.calls.length===2?'browser_workspace':undefined;
    if(name){
      yield {type:'block-start',index:0,blockType:'tool-call'};
      yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('controlled-notice-'+this.calls.length),name,
        arguments:JSON.stringify(name==='browser_action'?{source_id:'user-page',operation:'click'}:{operation:'show',target_id:'work',target_stamp:'old'})}};
      yield {type:'finish',reason:{kind:'tool-calls'}};return;
    }
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text:this.calls.length===3?'需要你处理提交。':'102'}};
    yield {type:'finish',reason:{kind:'stop'}};
  };
  host=await startAssistantHost({dataRoot,model:{provider:'fixture-only',model:'fixture'},skills:false,contextualTitles:false,
    prepare(ctx){
      ctx.inject(['llm'],child=>{child.llm.registerAdapter(['fixture-only'],model);});
      // Controlled domain receipts exercise the official loop/UI, not Native execution.
      ctx.inject(['tools'],child=>{
        for(const name of ['browser_action','browser_workspace'])child.tools.register(defineTool({name,description:'CONTROLLED NOTICE TEST ONLY',
          parameters:{operation:{type:'string'},source_id:{type:'string'},target_id:{type:'string'},target_stamp:{type:'string'}},
          output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
          execute:async()=>{if(name==='browser_workspace')throw Error('Controlled stale-document failure');
            return JSON.stringify({status:'requires-user',policyReason:'submit-control',inputStopped:true});}}));
      });
    }});
  app=await listenAssistantApp(host,'9'.repeat(64));
  page=await openAppTestPage({origin:app.origin,token:'9'.repeat(64)});
  await page.wait(()=>!!page!.sessionId&&!page!.button('model-toggle').disabled,'notice UI ready');
  const sid=page.sessionId;
  page.edit('帮我打开那个页面');await page.wait(()=>!page!.button('send').disabled,'notice question ready');page.button('send').click();
  const expected='提交按钮需你操作，助手未代为提交。';
  const notices=()=>[...page!.element('messages').querySelectorAll<HTMLElement>('.turn-notice')];
  await page.wait(()=>page!.button('stop').hidden&&model.calls.length===3&&!!notices()[0]?.textContent,'attributed actual UI notice');
  assert.equal(notices()[0]!.textContent,expected,'technical attempt history must not be appended to the required user action');
  const recorded=host.sessions.get(sid as SessionId)!.snapshotEvents().map(event=>event as TranscriptEvent);
  assert.equal(projectExecutionRecords(recorded).get(1)?.find(record=>record.label.includes('切换'))?.state,'unknown',
    'presentation cannot turn the unconfirmed operation into success');
  assert.match(conversationText(recorded),/操作记录：切换标签页结果未确认/,'the explicit export retains the original diagnostic history');
  assert.equal(notices()[0]!.hidden,false);assert.equal(model.calls.length,3);
  const storage=page.storage();await page.close();page=await openAppTestPage({origin:app.origin,token:'9'.repeat(64),storage});
  await page.wait(()=>page!.sessionId===sid&&notices()[0]?.textContent===expected,'cold notice replay');
  assert.equal(model.calls.length,3,'reopening must not execute tools again');
  page.edit('先不看这个了，17乘6是多少？');await page.wait(()=>!page!.button('send').disabled,'next question ready');page.button('send').click();
  await page.wait(()=>page!.button('stop').hidden&&page!.rows('assistant').includes('102'),'next question succeeds');
  assert.equal(page.sessionId,sid);assert.equal(notices()[0]!.textContent,expected);assert.equal(notices().at(-1)!.textContent,'');
  assert.deepEqual(page.errors,[]);
});


test('Host checked-state verification distinguishes confirmed state, mismatch and unavailable evidence without requiring a raw Native stop field', () => {
  const h = timeline(); h.start();
  const checked = {sourceId: 'A', documentId: 'doc-A', node_id: 7, desired_checked: true, before_checked: false, action: 'clicked-once'};
  const cases: {body: Record<string, unknown>; expected: ExecutionState}[] = [
    {body: {...checked, status: 'verified', after_checked: true}, expected: 'succeeded'},
    {body: {...checked, status: 'verified', before_checked: true, after_checked: true, action: 'none'}, expected: 'succeeded'},
    {body: {...checked, status: 'state-mismatch', after_checked: false}, expected: 'failed'},
    {body: {...checked, status: 'verification-unavailable', after_checked: null}, expected: 'unknown'},
    {body: {...checked, sourceId: 'B', status: 'verified', after_checked: true}, expected: 'unknown'},
    {body: {...checked, node_id: 8, status: 'verified', after_checked: true}, expected: 'unknown'},
    {body: {...checked, desired_checked: false, status: 'verified', after_checked: false}, expected: 'unknown'},
    {body: {...checked, status: 'verified', after_checked: false}, expected: 'unknown'},
    {body: {...checked, status: 'state-mismatch', after_checked: true}, expected: 'unknown'},
  ];
  for (const [index, item] of cases.entries()) {
    h.call(1, index + 1, 'checked-' + index, 'browser_set_checked', {source_id: 'A', ref: 'known-observation', node_id: 7, checked: true});
    h.result(1, index + 1, 'checked-' + index, {body: item.body});
  }
  assert.deepEqual(records(h.events).map(record => record.state), cases.map(item => item.expected));
  assert.doesNotMatch(records(h.events)[1]!.text, /点击已执行|已点击/, 'an already matching state must not invent a click');
  assert.ok(records(h.events).slice(3).every(record => !/成功|已验证|已符合/.test(record.text)), 'unknown or contradictory evidence must not be described as verified');
});

test('Native open-tab needs a nonempty distinct created-tab identity before it may claim a tab was created', () => {
  const h = timeline(); h.start();
  for (const [index, extra] of [{}, {createdTabId: ''}, {createdTabId: 'A'}].entries()) {
    h.call(1, index + 1, 'unproved-tab-' + index, 'browser_open_tab', {source_id: 'A', url: 'https://example.test/destination'});
    h.result(1, index + 1, 'unproved-tab-' + index, {body: native(extra)});
  }
  assert.deepEqual(records(h.events).map(record => record.state), ['unknown', 'unknown', 'unknown']);
  assert.ok(records(h.events).every(record => !/已创建|成功|已打开/.test(record.text)));
});
