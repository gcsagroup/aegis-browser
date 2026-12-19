import {workspacePopupIndex} from '../src/host/workspace-link.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observeAfterWorkspaceAction} from '../src/host/workspace-action-feedback.ts';
import {workspaceOpenFeedback} from '../src/host/workspace-open-feedback.ts';
import type {WorkspaceActionResult} from '../src/browser/workspace.ts';
import type {BrowserContextPreparation} from '../src/host/browser-context.ts';

const request={signal:new AbortController().signal} as BrowserContextPreparation;
const source='https://www.example.org/';
const destination='http://news.example.org/';
const link={node_id:2,kind:22,click_target_node_id:2,in_viewport:true,link_target_blank:true,link_url_complete:true,text:destination};
const text={node_id:3,kind:20,click_target_node_id:2,in_viewport:true,text:'新闻'};
function observe(nodes:WorkspaceActionResult['action']['nodes'],active?:boolean){
  const result:WorkspaceActionResult={operation:'action',targetId:'parent',targetStamp:'stamp',actorGeneration:'one',documentId:'doc',
    action:{sourceId:'parent',documentId:'doc',url:source,status:'observed',inputStopped:true,ref:'ref',truncated:false,view:active===undefined?null:{active,rootScroller:null},nodes}};
  return observeAfterWorkspaceAction({async prepare(){throw Error('no dispatch');}},request,{operation:'observe'},result,()=>true);
}
test('visible complete cross-origin link allows reuse or opening separately without clicking',async()=>{
  const result=await observe([link,text]);
  assert.ok('action' in result);
  const view=JSON.parse(JSON.stringify(result.action));
  assert.deepEqual(view.newTabLinks[0].openDestination,{tool:'browser_workspace',arguments:{operation:'open',url:destination}});
  assert.deepEqual(view.newTabLinks[0].navigateDestination,{tool:'browser_workspace',
    arguments:{operation:'navigate',target_id:'parent',target_stamp:'stamp',url:destination}});
  assert.equal(view.newTabLinks[0].node_id,2);
  assert.equal(view.ref,'ref');
});
test('no open shortcut on incomplete, ambiguous, nonpublic or disabled targets',async()=>{
  for(const nodes of [[link,link,text], [link],...[{link_url_complete:false},{link_target_blank:false},{in_viewport:false},
    {is_sensitive_control:true},{is_disabled:true},{text:source},{text:'http://localhost/'},{text:'http://127.0.0.1/'},
    {text:'https://u:p@example.org/'},{text:'https://a.example.org:8080/'},{text:'javascript:void(0)'}].map(delta=>[{...link,...delta},text])]){
    assert.doesNotMatch(JSON.stringify(await observe(nodes)),/openDestination|navigateDestination/);
  }
});
test('navigation feedback compares only a native commit and keeps receipt intact',()=>{
  for(const status of ['committed','unknown','error'] as const){
    const url='https://news.example.org/';
    const receipt={version:1,operation:'open',selectionStamp:'s',dispatch:'dispatched',targetId:'child',targetStamp:'t',
      createdTabId:'child',navigation:status==='committed'?{status,url}:{status},presentation:{status:'background'}};
    const msg=workspaceOpenFeedback(JSON.stringify(receipt),destination);
    assert.deepEqual(JSON.parse(msg.split('\n').at(-1)!),receipt);
    if(status==='committed')assert.match(msg,/仅由 HTTP 变为 HTTPS/);
    else assert.doesNotMatch(msg,/变为 HTTPS/);
  }
});
test('denied popup stays denied even if a new observation of the parent succeeds',async()=>{
  const action={sourceId:'parent',documentId:'doc',url:source,inputStopped:true,truncated:false,view:null};
  const page={targetId:'parent',targetStamp:'stamp',documentId:'doc',url:source,title:'source'};
  const receipt:WorkspaceActionResult={operation:'action',...page,page,actorGeneration:'gen',
    action:{...action,status:'unknown',failureCode:'kNewTabDeniedByScope',nodes:[],ref:null}};
  const calls:string[]=[];
  const result=await observeAfterWorkspaceAction({async prepare(){throw Error('unexpected');},async workspace(_,q){
    calls.push(q.operation);
    return {...receipt,action:{...action,status:'observed',nodes:[link,text],ref:'fresh'}};
  }},request,{operation:'click',ref:'ref',nodeId:2},receipt,()=>true);
  assert.deepEqual(calls,['action']);
  assert.ok('action' in result);
  assert.equal(result.action.status,'unknown');
  assert.equal(result.nextObservation?.targetId,'parent');
  assert.deepEqual(result.childNavigation,{status:'denied',requestedUrl:null,observedUrl:null});
});
test('cross-origin anchors and their text present one destination without advertising a doomed click',async()=>{
  const other={...link,node_id:7,click_target_node_id:7,text:source+'more'};
  const caption={...text,node_id:8,click_target_node_id:7};
  const nodes=[link,text,other,caption];
  const result=await observe(nodes);
  assert.ok('action' in result);
  const view=JSON.parse(JSON.stringify(result.action));
  assert.equal(view.newTabLinks[0].clickPopup,'denied-cross-origin');
  assert.equal(view.nodes[1].openTarget,view.newTabLinks[0].node_id);
  assert.equal(view.nodes[0].click_target_node_id,undefined);
  assert.equal(view.nodes[1].click_target_node_id,undefined);
  assert.equal(view.nodes[0].node_id,2); // hover can still address the anchor
  assert.equal(view.nodes[1].text,'新闻');
  assert.equal(view.nodes[2].click_target_node_id,7);
  assert.equal(view.nodes[3].click_target_node_id,7);
  const index=workspacePopupIndex(),turn={};
  index.remember(turn,'session','epoch',result);
  const hit=(id:number)=>index.matches(turn,'session','epoch','parent','stamp','ref',id);
  assert.ok(hit(2)&&hit(3));
  assert.ok(!hit(7)&&!hit(8));
  for(const args of [[{},'session','epoch','parent','stamp','ref'],[turn,'other','epoch','parent','stamp','ref'],
    [turn,'session','new-epoch','parent','stamp','ref'],[turn,'session','epoch','child','stamp','ref'],
    [turn,'session','epoch','parent','new-stamp','ref'],[turn,'session','epoch','parent','stamp','fresh']] as const){
    const [scope,sid,epoch,target,stamp,ref]=args;
    assert.equal(index.matches(scope,sid,epoch,target,stamp,ref,2),false);
  }
  index.remember(turn,'session','epoch',{...result,action:{...result.action,nodes:[]}});
  assert.equal(hit(2),false);
  assert.equal(link.click_target_node_id,2);
  assert.equal(text.click_target_node_id,2);
});
test('later cross-site results have a bounded route even behind six local links',async()=>{
  const header=Array.from({length:6},(_,i)=>[
    {...link,node_id:10+i,click_target_node_id:10+i,text:source+i},
    {...text,node_id:20+i,click_target_node_id:10+i}]).flat();
  const result=await observe([...header,link,text]);
  assert.ok('action' in result);
  const view=JSON.parse(JSON.stringify(result.action));
  assert.ok(view.newTabLinks.some((x:{openDestination?:{arguments:{url:string}}})=>x.openDestination?.arguments.url===destination));
  assert.equal(view.nodes[0].click_target_node_id,10);
});

test('a verified redirect alternative uses the fresh stamp and never dispatches a second input',async()=>{
  const index=workspacePopupIndex(),turn={};
  const url='https://news.example.org/article';
  const before=await observe([{...link,link_target_blank:false,text:url},text]);
  assert.ok(before.operation==='action' && 'action' in before && before.action.status==='observed');
  index.remember(turn,'sid','epoch',before);
  const nextObservation={...before,targetStamp:'fresh',action:{...before.action,ref:'new-ref'}};
  const receipt={...before,action:{sourceId:'parent',documentId:'doc',url:source,inputStopped:true,truncated:false,view:null,status:'unknown' as const,
    failureCode:'kServerRedirectNotCommitted' as const,ref:null,nodes:[]},nextObservation};
  const click={operation:'click' as const,nodeId:2,ref:'ref'};
  const recover=(epoch:string,live:boolean)=>index.recovery(turn,'sid',epoch,click,receipt,live);
  assert.equal(recover('changed',true),undefined);
  assert.equal(recover('epoch',false),undefined);
  const suggestion=recover('epoch',true);
  assert.equal(suggestion?.dispatch,'not-dispatched');
  assert.deepEqual(suggestion?.navigateDestination.arguments,
    {operation:'navigate',target_id:'parent',target_stamp:'fresh',url});
  assert.deepEqual(suggestion?.openDestination.arguments,{operation:'open',url});
  assert.equal(receipt.action.status,'unknown');
});

for(const active of [true,false])test('link options retain foreground state without an implicit tab change: '+active,async()=>{
  const observed=await observe([link,text],active);
  assert.ok('action' in observed);
  const view=JSON.parse(JSON.stringify(observed.action));
  assert.equal(view.view.active,active);
  assert.equal(view.newTabLinks[0].navigateDestination.arguments.target_id,'parent');
  assert.equal(view.newTabLinks[0].openDestination.arguments.url,destination);
});

test('a takeover and return during click readback retires both routes, preserving the unknown click',async()=>{
  const fresh=await observe([link,text]);
  assert.ok('action' in fresh);
  const held={...request,workspaceControlEpoch:'old'};
  const clicked:WorkspaceActionResult={...fresh,page:{targetId:'parent',targetStamp:'stamp',documentId:'doc',url:source,title:'site'},
    action:{sourceId:'parent',documentId:'doc',url:source,inputStopped:true,truncated:false,view:null,status:'unknown',ref:null,nodes:[]}};
  let epoch='old';
  const result=await observeAfterWorkspaceAction({
    async prepare(){throw Error('no prepare');},
    async workspaceControl(){return {operation:'control',version:1,phase:'assistant',epoch};},
    async workspace(_,query){assert.ok(query.operation==='action'&&query.query.operation==='observe');epoch='new';return fresh;},
  },held,{operation:'click',nodeId:1,ref:'previous'},clicked,()=>true);
  assert.ok('action' in result);
  assert.equal(result.action.status,'unknown');
  assert.equal(result.observationError?.code,'control-changed');
  assert.equal(result.nextObservation,undefined);
  assert.doesNotMatch(JSON.stringify(result),/openDestination|navigateDestination/);
});
