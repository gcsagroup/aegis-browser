import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {JSDOM} from 'jsdom';
import {createExecutionProcess} from '../src/client/execution-process.ts';
import {compactExecutionGroups, executionGroupText, projectExecutionRecords} from '../src/client/execution-records.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';

function trace() {
 const events: TranscriptEvent[]=[];
 const add=(type:TranscriptEvent['type'],data:unknown,time=1000)=>events.push({type,data,time,seq:events.length+1} as TranscriptEvent);
 const call=(id:string,name:string,args:unknown={},step=1)=>add('tool/call',{turn:1,step,callId:id,name,arguments:JSON.stringify(args)});
 const result=(id:string,error=false,step=1)=>add('tool/result',{turn:1,step,message:{toolCallId:id,content:[],isError:error},...(error?{error:{code:'CONTROLLED_READ_FAILURE'}}:{})});
 add('turn/start',{turn:1});add('step/start',{turn:1,step:1});
 return {events,add,call,result};
}
function mount(t:TestContext) {
 const dom=new JSDOM('<body></body>'),view=createExecutionProcess(dom.window.document);dom.window.document.body.append(view.element);t.after(()=>dom.window.close());const progress=dom.window.document.createElement('p');progress.className='turn-progress';progress.setAttribute('role','status');return {dom,view,progress};
}

test('adjacent same-phase searches merge short names and preserve the step boundary',t=>{
 const s=trace();for(const id of ['A','B','C','D'])s.call(id,'web_search',{query:id});
 const {view,progress}=mount(t);view.update(projectExecutionRecords(s.events,1).get(1)!,false);
 const initial=projectTranscript(s.events,{live:true});assert.equal(initial.progressText,'正在搜索A、B、C等');progress.textContent=initial.progressText;view.activity(progress);
 assert.equal(view.element.textContent,'正在搜索A、B、C等');assert.equal(view.element.querySelector('button,.execution-list,.execution-item'),null);
 for(const id of ['A','B','C','D'])s.result(id,true);
 s.call('next','web_search',{query:'下一阶段'},2);
 view.update(projectExecutionRecords(s.events,1).get(1)!,false);
 const groups=compactExecutionGroups(projectExecutionRecords(s.events,1).get(1)!);assert.deepEqual(groups.map(executionGroupText),['搜索A、B、C等已完成','正在搜索「下一阶段」']);
 progress.textContent=projectTranscript(s.events,{live:true}).progressText;view.activity(progress);assert.equal(view.element.textContent,'正在搜索「下一阶段」…');assert.equal(view.element.querySelectorAll('[role=status]').length,1);
 assert.doesNotMatch(view.element.textContent ?? '',/成功|未成功|网页资料已返回/);
});

test('reading groups use safe hostnames and stop at another action',t=>{
 const s=trace();s.call('a','mcp__firecrawl-public__firecrawl_scrape',{url:'https://a.test/private'});s.call('b','mcp__firecrawl-public__firecrawl_scrape',{url:'https://b.test/secret'});
 s.call('open','browser_open_tab',{url:'https://opened.test'});s.call('c','mcp__firecrawl-public__firecrawl_scrape',{url:'https://c.test'});
 const records=projectExecutionRecords(s.events,1).get(1)!,groups=compactExecutionGroups(records);assert.equal(groups.length,3);assert.match(executionGroupText(groups[0]!),/正在读取a.test、b.test/);
 const {view,progress}=mount(t);view.update(records,false);progress.textContent=projectTranscript(s.events,{live:true}).progressText;view.activity(progress);assert.equal(view.element.textContent,progress.textContent);assert.equal(view.element.querySelector('.execution-list,.execution-item'),null);
 assert.doesNotMatch(view.element.textContent ?? '',/private|secret/);
});

test('unknown side effects remain a separate notice and cannot be called completed',t=>{
 const s=trace();s.call('click','browser_action',{source_id:'A',operation:'click'});s.result('click',true);s.add('turn/end',{turn:1,reason:{kind:'completed'}},9000);
 const facts=projectTranscript(s.events),row=facts.rows.find(r=>r.kind==='turn');assert.ok(row?.kind==='turn');assert.match(row.actionNotice ?? '',/结果未确认/);
 const {view}=mount(t);view.update(row.operations!,true,'completed',row.elapsedMs);assert.equal(row.operations![0]!.state,'unknown');assert.equal(view.element.hidden,true);assert.equal(view.element.querySelector('.execution-title'),null);assert.doesNotMatch(view.element.textContent ?? '',/已完成/);assert.equal(view.element.querySelector('button,.execution-list,.execution-item'),null);
});

test('normal presentation omits attempt history without resolving or rewriting unknown effects',()=>{
 const s=trace();s.call('click','browser_action',{source_id:'A',operation:'click'});s.result('click',true);
 s.add('assistant/message',{turn:1,step:2,message:{role:'assistant',content:[{type:'text',text:'我换了一个办法。'}]}});
 s.add('turn/end',{turn:1,reason:{kind:'completed'}});
 const diagnostic=projectTranscript(s.events).rows.find(r=>r.kind==='turn');
 const visible=projectTranscript(s.events,{includeOperationHistory:false}).rows.find(r=>r.kind==='turn');
 assert.ok(diagnostic?.kind==='turn'&&visible?.kind==='turn');
 assert.match(diagnostic.actionNotice??'',/结果未确认/);
 assert.equal(visible.actionNotice,undefined);
 assert.deepEqual(visible.operations,diagnostic.operations,'presentation must retain every original effect fact');
 assert.equal(visible.operations?.[0]?.state,'unknown');
 assert.equal(visible.operations?.[0]?.resolved,undefined,'an answer is not proof that an earlier input resolved');
});

test('thinking requires a nonempty actual reasoning delta and never exposes its body',()=>{
 const s=trace();const live=(chunk:unknown)=>s.add('assistant/live-chunk',{turn:1,step:1,attemptId:'one',chunk});
 assert.equal(projectTranscript(s.events).progressText,'正在等待模型响应…');
 live({type:'block-start',index:0,blockType:'reasoning'});assert.equal(projectTranscript(s.events).progressText,'正在等待模型响应…');
 live({type:'reasoning-delta',index:0,text:''});assert.equal(projectTranscript(s.events).thinkingInProgress,false);
 live({type:'reasoning-delta',index:0,text:'PRIVATE_REASONING_CANARY'});const thinking=projectTranscript(s.events);assert.equal(thinking.progressText,'正在思考…');assert.doesNotMatch(JSON.stringify(thinking.rows),/PRIVATE_REASONING_CANARY/);
});

test('formal search phase is projection data rather than matching its Chinese wording',()=>{
 const s=trace();s.call('query','web_search',{query:'正在读取不是阶段'});const facts=projectTranscript(s.events) as ReturnType<typeof projectTranscript>&{progressPhase?:string};assert.equal(facts.progressPhase,'search');
 s.result('query',true);const after=projectTranscript(s.events) as ReturnType<typeof projectTranscript>&{progressPhase?:string};assert.notEqual(after.progressPhase,'search');
});
