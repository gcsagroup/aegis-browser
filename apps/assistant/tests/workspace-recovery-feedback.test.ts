import assert from 'node:assert/strict';
import {test} from 'node:test';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import {workspaceFailureFeedback,workspaceArgumentFeedback} from '../src/host/workspace-recovery-feedback.ts';

test('recovery names the workspace tool and its list operation instead of suggesting a nonexistent list tool',()=>{
  for(const code of ['stale-document','scope-mismatch','unsupported-page','page-loading']){
    const result=workspaceFailureFeedback(new NativeChannelError(code,'refused'),'read');
    assert.ok(result instanceof NativeChannelError);
    assert.ok(result.message.includes('browser_workspace'));
    assert.ok(result.message.includes('{"operation":"list"}'));
    assert.doesNotMatch(result.message,/先 list/);
  }
  const result=workspaceArgumentFeedback({arguments:{operation:'read'}},
    {isError:true,error:{message:'bad fields',info:{name:'ToolArgsError',code:'INVALID_ARGS'}},content:[]});
  assert.ok(result?.some(block=>block.type==='text'&&block.text.includes('browser_workspace')&&block.text.includes('{"operation":"list"}')));
});

test('recovery hints retain Native delivery facts and never change the original exception for another consumer',()=>{
  for(const delivery of [undefined,'refused','not-dispatched'] as const){
    const original=new NativeChannelError('stale-document',delivery),message=original.message;
    const result=workspaceFailureFeedback(original,'navigate');assert.ok(result instanceof NativeChannelError);
    assert.equal(result.code,'stale-document');assert.equal(result.delivery,delivery);assert.equal(result.cause,original);
    // The same refusal occurs for a current candidate that was never bound.
    assert.doesNotMatch(result.message,/目标文档或身份已变化/);
    assert.match(result.message,/list.*target_id.*target_stamp/);assert.match(result.message,/不要重放/);
    assert.equal(original.message,message);assert.equal(original.cause,undefined);
  }
});
test('an unavailable document suggests checking its current identity, without declaring all browser tools disabled',()=>{
  const error=new NativeChannelError('unsupported-page','refused');
  const result=workspaceFailureFeedback(error,'read');assert.ok(result instanceof NativeChannelError);
  assert.equal(result.code,error.code);assert.equal(result.delivery,'refused');
  assert.match(result.message,/documentId/);assert.match(result.message,/不代表其他工具关闭/);
  assert.equal(workspaceFailureFeedback(error,'open'),error,'do not project a read-specific conclusion onto an open failure');
});
test('unknown errors and timeouts preserve their original object rather than acquire a safe-to-replay conclusion',()=>{
  for(const error of [new NativeChannelError('timeout'),new Error('private failure'),new NativeChannelError('control-changed','refused')])
    assert.equal(workspaceFailureFeedback(error,'navigate'),error);
});
test('argument feedback preserves policy and abort messages, and handles non-object schema failures without throwing',()=>{
  const content=[{type:'text' as const,text:'AUTHORITATIVE POLICY OR STOP MESSAGE'}];
  for(const code of ['BLOCKED','ABORTED','ABORTED_BEFORE_DISPATCH','INVALID_TOOL_OUTPUT']){
    const result={isError:true as const,error:{message:'formal failure',info:{name:'Error',code}},content};
    assert.equal(workspaceArgumentFeedback({arguments:{operation:'open'}},result),undefined);
    assert.deepEqual(result.content,content);
  }
  for(const args of [null,0,'invalid',[],{}])assert.equal(workspaceArgumentFeedback({arguments:args},
    {isError:true,error:{message:'bad shape',info:{name:'ToolArgsError',code:'INVALID_ARGS'}},content}),undefined);
});
test('argument recovery does not suggest action parameters on the workspace catalog tool',()=>{
  const result={isError:true as const,error:{message:'bad operation',info:{name:'ToolArgsError',code:'INVALID_ARGS'}},content:[]};
  const wrongTool={name:'browser_workspace',arguments:{operation:'click',text:''}};
  assert.equal(workspaceArgumentFeedback(wrongTool,result),undefined);
  const action={...wrongTool,name:'browser_workspace_action'};
  const corrected=workspaceArgumentFeedback(action,result);assert.ok(corrected);
  assert.match(JSON.stringify(corrected),/不接受参数：text/);assert.deepEqual(result.content,[]);
});
test('invalid operation names preserve the original SDK error without throwing in its feedback',()=>{
  const result={isError:true as const,error:{message:'invalid operation',info:{name:'ToolArgsError',code:'INVALID_ARGS'}},content:[]};
  for(const name of ['browser_workspace','browser_workspace_action'])for(const operation of ['constructor','__proto__','toString','unknown']){
    assert.equal(workspaceArgumentFeedback({name,arguments:{operation}},result),undefined);
  }
  assert.deepEqual(result.content,[]);assert.equal(result.error.info.code,'INVALID_ARGS');
});
import {staleReadFeedback} from '../src/host/workspace-recovery-feedback.ts';
import type {BrowserContextPreparation,BrowserContextProvider} from '../src/host/browser-context.ts';

for(const mode of ['changed','same','missing','closed','held','moved','cancelled','expired','offline'] as const)
test('stale read lists only the original target under the live lease: '+mode,async()=>{
  const abort=new AbortController(),seen:string[]=[];
  const request={sessionId:'session',requestId:'rid',workspaceControlEpoch:'epoch',signal:abort.signal} as BrowserContextPreparation;
  const page={targetId:'tab-1',targetStamp:mode==='same'?'old':'new',documentId:mode==='closed'?null:'doc',url:'https://example.org/',title:'private title'};
  let live=true;
  const provider:Pick<BrowserContextProvider,'workspaceControl'|'workspace'>={
    async workspaceControl(){return {version:1,operation:'control',epoch:mode==='moved'&&seen.length?'other':'epoch',phase:mode==='held'?'human':'assistant'};},
    async workspace(_,q){
      seen.push(q.operation);
      if(mode==='cancelled')abort.abort();
      if(mode==='expired')live=false;
      if(mode==='offline')throw new Error('offline');
      return {version:1,operation:'list',selectionStamp:'selected',pages:[{...page,targetId:'tab-2',url:'https://private.example/'},...mode==='missing'?[]:[page]]};
    }
  };
  const error=new NativeChannelError('stale-document','refused');
  const result=await staleReadFeedback(error,provider,request,{operation:'read',targetId:'tab-1',targetStamp:'old',query:{kind:'read',offset:0}},()=>live);
  assert.deepEqual(seen,mode==='held'?[]:['list']);
  assert.equal(result.cause,error);assert.equal(result.delivery,'refused');assert.equal(result.code,error.code);
  assert.doesNotMatch(result.message,/private|tab-2/);
  if(mode==='changed')assert.match(result.message,/"target_id":"tab-1","target_stamp":"new"/);
  else assert.doesNotMatch(result.message,/"target_stamp":"new"/);
});

for(const code of ['stale-document','no-current-page'] as const)
for(const mode of ['error','forbidden','ambiguous','loading','other','held','later','expired','cancelled'] as const)
test('failed read preserves native error and reports only a confirmed same-target browser error page: '+code+'/'+mode,async()=>{
  const abort=new AbortController(), seen:string[]=[];
  const request={sessionId:'session',requestId:'rid',workspaceControlEpoch:'epoch',signal:abort.signal} as BrowserContextPreparation;
  const target={targetId:'tab-1',targetStamp:code==='stale-document'?'new':'old',documentId:null,
    title:'private title',url:'https://example.org/?private-value',
    ...mode==='loading'?{}:{browserErrorPage:true as const},...mode==='forbidden'?{httpStatus:403}:{}};
  let live=true;
  const provider:Pick<BrowserContextProvider,'workspaceControl'|'workspace'>={
    async workspaceControl(){return {version:1,operation:'control',epoch:mode==='later'&&seen.length?'switched':'epoch',phase:mode==='held'?'human':'assistant'};},
    async workspace(_,q){
      seen.push(q.operation);
      if(mode==='expired')live=false;
      if(mode==='cancelled')abort.abort();
      return {version:1,operation:'list',selectionStamp:'s',pages:[
        {...target,targetId:'tab-2',browserErrorPage:true,httpStatus:502},
        ...mode==='other'?[]:mode==='ambiguous'?[target,target]:[target]]};
    }
  };
  const error=new NativeChannelError(code,'refused');
  const result=await staleReadFeedback(error,provider,request,{operation:'read',targetId:'tab-1',targetStamp:'old',query:{kind:'read',offset:0}},()=>live);
  assert.equal(result.code,code);
  assert.equal(result.cause,error);
  assert.equal(result.delivery,'refused');
  assert.doesNotMatch(result.message,/private|tab-2|502|登录|权限不足/);
  if(mode==='error'||mode==='forbidden'){
    assert.match(result.message,/浏览器错误页/);
    assert.match(result.message,/"browserErrorPage":true/);
    assert.doesNotMatch(result.message,/先调用|正文为空/);
    assert.equal(result.message.includes('"httpStatus":403'),mode==='forbidden');
    assert.deepEqual(seen,['list']);
  }else assert.doesNotMatch(result.message,/浏览器错误页|browserErrorPage|httpStatus/);
  assert.ok(seen.length<=1 && seen.every(x=>x==='list'));
});

for (const mode of ['shift','unchanged','unversioned','other-tab','other-doc','new-stamp','taken','cancel','expired','missing','unavailable','unknown'] as const)
test('versioned stale read: only fresh same-document evidence under live control — '+mode, async()=>{
  const abort=new AbortController(),seen:unknown[]=[];
  const request={sessionId:'session',requestId:'rid',workspaceControlEpoch:'epoch',signal:abort.signal} as BrowserContextPreparation;
  const page={targetId:'tab-3',targetStamp:mode==='new-stamp'?'moved':'stamp',documentId:'doc',url:'https://example.org/',title:'private title'};
  const old='a'.repeat(64),fresh='b'.repeat(64);
  let live=true;
  const provider:Pick<BrowserContextProvider,'workspaceControl'|'workspace'>={
    async workspaceControl(){return {version:1,operation:'control',epoch:'epoch',phase:mode==='taken'&&seen.length===2?'human':'assistant'};},
    async workspace(_,q){
      seen.push(q);
      if(q.operation==='list')return {version:1,operation:'list',selectionStamp:'s',pages:mode==='missing'?[]:[page]};
      if(mode==='cancel')abort.abort();
      if(mode==='expired')live=false;
      if(mode==='unavailable')throw new Error('offline');
      return {operation:'read',sourceId:mode==='other-tab'?'tab-4':'tab-3',documentId:mode==='other-doc'?'other':'doc',
        url:page.url,title:page.title,capturedAt:new Date().toISOString(),
        view:{contentVersion:mode==='unchanged'?old:fresh,totalBytes:121241,scanTruncated:false,
          offset:0,endOffset:0,nextOffset:null,text:'',matchCount:1,matches:[],nextSectionIndex:null,status:'complete',
          sections:[{index:7,start:15625,end:20794,availableEnd:20794,level:2,title:'Foraging',titleTruncated:false,boundary:'next-heading',anchor:null}]}};
    }
  };
  const e=new NativeChannelError('stale-document',mode==='unknown'?undefined:'refused');
  const r=await staleReadFeedback(e,provider,request,{operation:'read',targetId:'tab-3',targetStamp:'stamp',
    query:{kind:'read',offset:15550,...mode==='unversioned'?{}:{contentVersion:old}}},()=>live);
  assert.equal(r.code,e.code);assert.equal(r.delivery,e.delivery);assert.equal(r.cause,e);
  assert.doesNotMatch(r.message,/private title|tab-4/);
  if(['missing','unversioned','new-stamp','unknown'].includes(mode))assert.deepEqual(seen,[{operation:'list'}]);
  else assert.deepEqual(seen,[{operation:'list'},{operation:'read',targetId:'tab-3',targetStamp:'stamp',query:{kind:'outline',offset:0}}]);
  if(mode==='shift'){
    const info=JSON.parse(r.message.split('\n').at(-1)!);
    assert.equal(info.contentVersionMatched,false);
    assert.equal(info.target_id,'tab-3');assert.equal(info.documentId,'doc');
    assert.equal(info.sections[0].title,'Foraging');
    assert.deepEqual(info.sections[0].readQuery,{kind:'read',offset:15625,sectionIndex:7,contentVersion:fresh});
    assert.doesNotMatch(r.message,/先调用|已读到正文/);
  }else assert.doesNotMatch(r.message,/contentVersionMatched|Foraging|15625/);
});

for(const mode of ['changed','same','different-tab','ambiguous','handoff','cancel','unknown','wrong-code','missing-epoch'] as const)
test('screenshot refusal preserves failure and resolves only a changed stamp on the same owned page: '+mode,async()=>{
  const abort=new AbortController(),seen:string[]=[];
  const request={sessionId:'s',requestId:'rid',workspaceControlEpoch:mode==='missing-epoch'?undefined:'epoch',signal:abort.signal} as BrowserContextPreparation;
  const page={targetId:mode==='different-tab'?'tab-13':'tab-14',targetStamp:mode==='same'?'old':'new',
    documentId:'same-document',url:'https://example.org/video/B',title:'untrusted'};
  const provider:Pick<BrowserContextProvider,'workspaceControl'|'workspace'>={
    async workspaceControl(){return {version:1,operation:'control',epoch:mode==='handoff'&&seen.length?'other':'epoch',phase:'assistant'};},
    async workspace(_,q){
      seen.push(q.operation);
      if(mode==='cancel')abort.abort();
      return {version:1,operation:'list',selectionStamp:'selected',pages:mode==='ambiguous'?[page,page]:[page]};
    }
  };
  const error=new NativeChannelError(mode==='wrong-code'?'not-shared':'scope-mismatch',mode==='unknown'?undefined:'refused');
  const result=await staleReadFeedback(error,provider,request,{operation:'screenshot',targetId:'tab-14',targetStamp:'old'},()=>true);
  assert.deepEqual(seen,['unknown','wrong-code','missing-epoch'].includes(mode)?[]:['list']);
  if(mode!=='changed'){assert.equal(result,error);return;}
  assert.equal(result.cause,error);assert.equal(result.code,error.code);assert.equal(result.delivery,'refused');
  assert.deepEqual(JSON.parse(result.message.split('\n').at(-1)!),{screenshotCaptured:false,targetChanged:true,
    target_id:'tab-14',target_stamp:'new',documentId:'same-document',url:page.url});
});

for(const mode of ['owned','not-owned','changed','human','missing','no-document','invalid','cancel'] as const)
test('Source lookup can suggest a verified workspace lookup but cannot perform one: '+mode,async()=>{
  const {workspaceFindAlternative}=await import('../src/host/workspace-recovery-feedback.ts');
  const abort=new AbortController(),seen:string[]=[];
  const request={sessionId:'s',requestId:'rid',workspaceControlEpoch:'epoch',signal:abort.signal} as BrowserContextPreparation;
  const provider:Pick<BrowserContextProvider,'workspaceControl'|'workspace'|'workspaceAvailable'>={
    workspaceAvailable:(sid,rid)=>mode!=='missing'&&sid==='s'&&rid==='rid',
    async workspaceControl(){return {version:1,operation:'control',epoch:'epoch',phase:mode==='human'?'human':'assistant'};},
    async workspace(_,q){
      seen.push(q.operation);
      if(mode==='cancel')abort.abort();
      return {version:1,operation:'list',selectionStamp:'selected',pages:[{targetId:mode==='not-owned'?'tab-2':'tab-1',
        targetStamp:'current',documentId:mode==='no-document'?null:'doc',url:'https://example.test/private',title:'private'}]};
    }
  };
  const query={kind:'find' as const,text:mode==='invalid'?'a'.repeat(201):'Cart',offset:0,headingsOnly:false};
  const result=await workspaceFindAlternative(provider,request,'tab-1',query,()=>mode!=='changed'||!seen.length);
  assert.deepEqual(seen,['missing','human','invalid'].includes(mode)?[]:['list']);
  if(mode!=='owned'){assert.equal(result,undefined);return;}
  assert.deepEqual(result,{readCompleted:false,alternative:{tool:'browser_workspace',
    arguments:{operation:'read',target_id:'tab-1',target_stamp:'current',query}}});
});

for (const mode of ['candidate','wrong-page','changed-stamp','ended','human','already-owned','unknown','unavailable','no-document','scope-lost'] as const)
test('refused viewport capture identifies only a still eligible unbound current candidate: '+mode,async()=>{
  const abort=new AbortController(),calls:string[]=[];
  const request={sessionId:'s',requestId:'rid',workspaceControlEpoch:'epoch',signal:abort.signal} as BrowserContextPreparation;
  const page={targetId:'tab-2',targetStamp:'stamp',documentId:mode==='no-document'?null:'doc',
    url:'https://example.test/private',title:'untrusted'};
  const provider:Pick<BrowserContextProvider,'workspace'|'workspaceControl'|'workspaceAvailable'>={
    workspaceAvailable:()=>mode!=='unavailable',
    async workspaceControl(){return {version:1,operation:'control',epoch:'epoch',phase:mode==='human'&&calls.length?'human':'assistant'};},
    async workspace(_,q){
      calls.push(q.operation);
      if(mode==='ended')abort.abort();
      return {version:1,operation:'list',selectionStamp:'selected',pages:mode==='already-owned'?[page]:[]};
    },
  };
  const error=new NativeChannelError('scope-mismatch',mode==='unknown'?undefined:'refused');
  const result=await staleReadFeedback(error,provider,request,{operation:'screenshot',
    targetId:mode==='wrong-page'?'tab-3':page.targetId,targetStamp:mode==='changed-stamp'?'old':page.targetStamp,
    currentSource:{status:'ready',page}},()=>mode!=='scope-lost'||calls.length===0);
  assert.ok(calls.length<=1&&calls.every(call=>call==='list'));
  if(mode!=='candidate'){assert.equal(result,error);return;}
  assert.equal(result.cause,error);assert.equal(result.delivery,'refused');
  assert.doesNotMatch(result.message,/private|untrusted|example\.test/);
  const facts=JSON.parse(result.message.split('\n').at(-1)!);
  assert.equal(facts.screenshotCaptured,false);
  assert.equal(facts.visibleContent,'unknown');
  assert.deepEqual(facts.alternative,{tool:'browser_workspace',arguments:{operation:'adopt_current'}});
});

for(const mode of ['candidate','wrong-page','changed-stamp','ended','human','already-owned','unknown','unavailable',
  'no-document','scope-lost','other-page','new-epoch','unrelated-failure'] as const)
test('rejected navigation may inspect an empty workspace but never replay or bind: '+mode,async()=>{
  const {navigationFailureFeedback}=await import('../src/host/workspace-recovery-feedback.ts');
  const abort=new AbortController(),calls:string[]=[];
  const request={sessionId:'s',requestId:'rid',workspaceControlEpoch:'epoch',signal:abort.signal} as BrowserContextPreparation;
  const page={targetId:'tab-2',targetStamp:'stamp',documentId:mode==='no-document'?null:'doc',
    url:'https://example.test/private',title:'untrusted'};
  const provider:Pick<BrowserContextProvider,'workspace'|'workspaceControl'|'workspaceAvailable'>={
    workspaceAvailable:()=>mode!=='unavailable',
    async workspaceControl(){return {version:1,operation:'control',epoch:mode==='new-epoch'&&calls.length?'later':'epoch',
      phase:mode==='human'&&calls.length?'human':'assistant'};},
    async workspace(_,q){
      calls.push(q.operation);
      if(mode==='ended')abort.abort();
      return {version:1,operation:'list',selectionStamp:'selected',
        pages:mode==='already-owned'?[page]:mode==='other-page'?[{...page,targetId:'tab-3'}]:[]};
    },
  };
  const error=new NativeChannelError(mode==='unrelated-failure'?'scope-mismatch':'stale-document',mode==='unknown'?undefined:'refused');
  const result=await navigationFailureFeedback(error,provider,request,{operation:'navigate',url:'https://example.test/private#item',
    targetId:mode==='wrong-page'?'tab-3':page.targetId,targetStamp:mode==='changed-stamp'?'old':page.targetStamp},
    {status:'ready',page},()=>mode!=='scope-lost'||calls.length===0);
  assert.ok(calls.length<=1&&calls.every(call=>call==='list'));
  assert.equal(result.delivery,error.delivery);assert.equal(result.code,error.code);
  assert.doesNotMatch(result.message,/private|untrusted|example.test/);
  if(mode!=='candidate'){
    assert.doesNotMatch(result.message,/adopt_current|workspaceList/);
    if(['wrong-page','changed-stamp','unknown','unavailable','no-document','unrelated-failure'].includes(mode))assert.deepEqual(calls,[]);
    return;
  }
  assert.deepEqual(calls,['list']);assert.equal(result.cause,error);
  assert.deepEqual(JSON.parse(result.message.split('\n').at(-1)!),{operation:'navigate',outcome:'unknown',
    workspaceList:{pages:[],currentCandidate:{targetId:'tab-2',entryIfUnbound:{tool:'browser_workspace',arguments:{operation:'adopt_current'}}}}});
});
