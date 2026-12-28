import assert from 'node:assert/strict';
import test from 'node:test';
import {validWorkspaceQuery} from '../src/browser/workspace.ts';
import {parseBrowserPageView} from '../src/browser/page-read.ts';
import {workspaceReadFeedback} from '../src/host/workspace-read-feedback.ts';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import {workspaceFailureFeedback} from '../src/host/workspace-recovery-feedback.ts';

const section={index:20,start:41814,end:41820,availableEnd:41820,title:'食物',titleTruncated:false,
  boundary:'loaded-end',level:2,anchor:null};
const view={contentVersion:'b'.repeat(64),totalBytes:41820,scanTruncated:false,offset:0,endOffset:41820,
  nextOffset:null,text:'',matchCount:0,matches:[],sections:[section],nextSectionIndex:null,status:'complete'};
const receipt=(v:unknown)=>JSON.stringify({operation:'read',sourceId:'tab-3',documentId:'d',view:v});

for(const kind of ['find','outline'] as const)test(kind+' supplies a directly usable, version-bound section query without changing the snapshot',()=>{
  const result=JSON.parse(workspaceReadFeedback(receipt(view),kind));
  const {readQuery,...original}=result.view.sections[0];
  assert.deepEqual(original,section);
  assert.ok(validWorkspaceQuery({operation:'read',targetId:'tab-3',targetStamp:'s',query:readQuery}));
  assert.equal(readQuery.kind,'read');
  assert.equal(readQuery.sectionIndex,20);
  assert.equal(readQuery.contentVersion,view.contentVersion);
  const returned={...view,offset:41814,text:'食物'};
  assert.equal(parseBrowserPageView(returned,readQuery).text,'食物');
  assert.throws(()=>parseBrowserPageView({...returned,contentVersion:'c'.repeat(64)},readQuery));
  assert.throws(()=>parseBrowserPageView(returned,{...readQuery,offset:0}));
});

test('empty sections have no read cursor and ordinary reads are unchanged',()=>{
  const empty=receipt({...view,sections:[{...section,start:41820}]});
  assert.equal(workspaceReadFeedback(empty,'outline'),empty);
  assert.equal(workspaceReadFeedback(receipt(view),'read'),receipt(view));
  assert.equal(workspaceReadFeedback('bad','find'),'bad');
});
test('only a complete, whole text extraction can report punctuation alone or no text',()=>{
  const sample=(text:string,patch:object={})=>receipt({...view,sections:[],totalBytes:Buffer.byteLength(text),
    endOffset:Buffer.byteLength(text),text,...patch});
  for(const [text,expected] of [['.','punctuation-only'],['…','punctuation-only'],['','empty'],['  ','empty']]){
    const raw=sample(text!);
    const {extractedText,...original}=JSON.parse(workspaceReadFeedback(raw,'read'));
    assert.equal(extractedText?.kind,expected);
    assert.equal(extractedText?.scope,'snapshot');
    assert.deepEqual(original,JSON.parse(raw));
  }
  for(const raw of [sample('0'),sample('好'),sample('✓'),sample('🍕'),sample('C++'),sample('3.14'),
    sample('.', {status:'partial'}),sample('.',{sections:[section]}),sample('.',{scanTruncated:true}),
    sample('.',{offset:1}),sample('.',{nextOffset:1}),sample('.',{totalBytes:12})]){
    assert.equal(workspaceReadFeedback(raw,'read'),raw);
  }
  for(const kind of ['find','outline'])assert.equal(workspaceReadFeedback(sample(''),kind),sample(''));
});


test('a rejected section read explains the cursor contract and never claims the page changed',()=>{
  const error=new NativeChannelError('protocol-error','refused');
  const query={kind:'read' as const,offset:22300,sectionIndex:9};
  const out=workspaceFailureFeedback(error,'read',query);
  assert.ok(out instanceof NativeChannelError);
  assert.equal(out.cause,error);
  assert.equal(out.code,error.code);
  assert.equal(out.delivery,error.delivery);
  assert.match(out.message,/22300/);
  assert.match(out.message,/find.*outline.*readQuery/);
  assert.doesNotMatch(out.message,/页面已变|已重试|没有权限/);
  assert.equal(workspaceFailureFeedback(error,'read'),error);
  assert.equal(workspaceFailureFeedback(error,'read',{...query,kind:'outline'}),error);
  assert.equal(workspaceFailureFeedback(error,'click',query),error);
  const unknown=new NativeChannelError('protocol-error');
  assert.equal(workspaceFailureFeedback(unknown,'read',query),unknown);
});

test('read and find carry only the validated read target into the next observation',()=>{
  const target={target_id:'tab-3',target_stamp:'stamp',url:'https://other.invalid/',ref:'old'};
  for(const kind of ['read','outline','find']){
    const raw=receipt(view);
    const page=JSON.parse(workspaceReadFeedback(raw,kind,target));
    assert.deepEqual(page.observeQuery,{target_id:'tab-3',target_stamp:'stamp'});
    assert.equal(page.ref,undefined);
    assert.equal(JSON.parse(workspaceReadFeedback(raw,kind,{...target,target_id:'tab-2'})).observeQuery,undefined);
  }
});
