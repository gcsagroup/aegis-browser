import assert from 'node:assert/strict';
import test from 'node:test';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import {workspaceFailureFeedback} from '../src/host/workspace-recovery-feedback.ts';
import {parseWorkspacePage,parseWorkspaceReceipt,validWorkspaceActionQuery} from '../src/browser/workspace.ts';
import {workspaceOpenFeedback} from '../src/host/workspace-open-feedback.ts';

test('workspace double click is a single left-button action with a current reference',()=>{
  const click={operation:'click',ref:'one',nodeId:1};
  assert.ok(validWorkspaceActionQuery(click));
  assert.ok(validWorkspaceActionQuery({...click,button:'right'}));
  const double={...click,clickCount:2};
  assert.ok(validWorkspaceActionQuery(double));
  assert.ok(validWorkspaceActionQuery({...double,button:'left'}));
  for(const extra of [{button:'right'},{ref:''},{nodeId:0},{operation:'hover'},{operation:'fill',text:'a'},
    ...[1,0,3,'2',null].map(clickCount=>({clickCount}))]){
    assert.equal(validWorkspaceActionQuery({...double,...extra}),false);
  }
});

test('browser error evidence survives only on failed navigation or an unreadable page',()=>{
  const target={targetId:'tab-1',targetStamp:'stamp'};
  const page={...target,url:'https://example.org/status/404',title:'example.org',documentId:null};
  const input={...target,version:1,operation:'open',selectionStamp:'s',dispatch:'dispatched',createdTabId:'tab-1',
    presentation:{status:'background'},navigation:{status:'error'}};
  const error={browserErrorPage:true,httpStatus:404};
  const receipt={...input,navigation:{...input.navigation,...error}};
  assert.deepEqual(parseWorkspacePage({...page,...error}),{...page,...error});
  assert.deepEqual(parseWorkspaceReceipt(receipt,'open'),receipt);
  assert.equal(parseWorkspacePage({...page,...error,documentId:'d'}),undefined);
  assert.equal(parseWorkspaceReceipt({...input,navigation:{status:'committed',url:page.url,...error}},'open'),undefined);
  for(const bad of [{httpStatus:404},{...error,httpStatus:200},{...error,httpStatus:600},{...error,httpStatus:'404'},{...error,browserErrorPage:false}]){
    assert.equal(parseWorkspacePage({...page,...bad}),undefined);
    assert.equal(parseWorkspaceReceipt({...input,navigation:{status:'error',...bad}},'open'),undefined);
  }
  assert.match(workspaceOpenFeedback(JSON.stringify(receipt)),/浏览器显示错误页.*HTTP 404.*是否为空未知/);
  assert.doesNotMatch(workspaceOpenFeedback(JSON.stringify(input),page.url),/HTTP 404|空白页/);
});

test('missing document conveys no measurement, preserving refusal and input semantics',()=>{
  const error=new NativeChannelError('no-current-page','refused');
  for(const op of ['observe','read']){
    const result=workspaceFailureFeedback(error,op);
    assert.ok(result instanceof NativeChannelError);
    assert.equal(result.cause,error);
    assert.equal(result.delivery,error.delivery);
    assert.equal(result.code,error.code);
    assert.match(result.message,/长度均未知/);
  }
  assert.equal(workspaceFailureFeedback(error,'click'),error);
});

test('a failed redirect reports only the verified browser address and never becomes a committed URL',()=>{
  const error={status:'error',browserErrorPage:true,httpStatus:404,errorPageUrl:'https://example.org/last',
    netError:'ERR_HTTP_RESPONSE_CODE_FAILURE'};
  const input={version:1,operation:'open',selectionStamp:'s',dispatch:'dispatched',createdTabId:'t',
    targetId:'t',targetStamp:'stamp',presentation:{status:'background'},navigation:error};
  const result=parseWorkspaceReceipt(input,'open');
  assert.deepEqual(result,input);
  assert.equal(result?.navigation.url,undefined);
  const text=workspaceOpenFeedback(JSON.stringify(input),'https://example.org/start?dest=other');
  assert.match(text,/错误页地址栏显示 "https:\/\/example.org\/last"/);
  assert.doesNotMatch(text,/导航已提交|dest=other|正文为空/);
  for(const invalid of [{status:'unknown'},{status:'committed',url:error.errorPageUrl},
    {browserErrorPage:undefined},{errorPageUrl:undefined},{errorPageUrl:'chrome://settings'},
    {errorPageUrl:'https://user:pass@example.org/'},{errorPageUrl:'https://x.org/'+ 'a'.repeat(4096)},
    {netError:'ERR_TEST\nextra'},{netError:5},{url:error.errorPageUrl}]){
    assert.equal(parseWorkspaceReceipt({...input,navigation:{...error,...invalid}},'open'),undefined);
  }
  assert.equal(parseWorkspaceReceipt({...input,navigation:{status:'error',errorPageUrl:error.errorPageUrl}},'open'),undefined);
});
