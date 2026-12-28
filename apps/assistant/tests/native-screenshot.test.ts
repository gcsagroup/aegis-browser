import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {createHash} from 'node:crypto';
import type {SessionId} from '@deepseek-ai/dsh-session/types';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller/types';
import {parseScreenshotManifest,type BrowserScreenshotManifest} from '../src/browser/screenshot.ts';
import {createNativeFixture} from './support/native.ts';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=','base64');
async function setup(t:TestContext,version:number|null=1,change?:(manifest:BrowserScreenshotManifest)=>unknown,interrupted=false){
  let manifest:BrowserScreenshotManifest|undefined;
  let failures=0;
  const ref='11111111-1111-4111-8111-111111111111';
  const native=createNativeFixture({screenshotVersion:version??undefined,preauthorizedActions:true,pageReply:()=>{throw Error('no queried text read expected');},
    onReadFailure(){if(interrupted&&++failures===1)native.failNextRead('stale-document');},
    actionReply:(method,p)=>method==='context/action-begin'?{accepted:true}:method==='context/action-end'?{inputStopped:false}:{
      sourceId:'T',documentId:p.document.documentId,url:p.document.url,status:p.query.operation==='observe'?'observed':'unknown',
      ref:p.query.operation==='observe'?ref:null,nodes:p.query.operation==='observe'?[{node_id:7,form_control_type:8,in_viewport:true,field_value:''}]:[],
      truncated:false,inputStopped:p.query.operation==='observe',view:p.query.operation==='observe'?{active:true,rootScroller:null}:null},
    screenshotReply(method,p){
      if(method==='context/screenshot-begin'){
        manifest={captureId:'C',sessionId:p.sessionId,requestId:p.requestId,revision:p.revision,document:p.document,capturedAt:'2026-12-01T00:00:00Z',
          source:'browser-viewport',mimeType:'image/png',width:1,height:1,byteLength:png.length,sha256:createHash('sha256').update(png).digest('hex'),viewport:{widthDip:1,heightDip:1,deviceScaleFactor:1}};
        return {captureId:'C'};
      }
      if(method==='context/screenshot-status')return {captureId:'C',state:'ready',manifest:change?.(manifest!)??manifest};
      if(method==='context/screenshot-read')return {captureId:'C',offset:p.offset,data:png.toString('base64'),done:true};
      if(method==='context/screenshot-release')return {released:true};
      throw Error('unexpected screenshot method');
    }});
  t.after(()=>native.close());
  const sid='shot-session' as SessionId,rid='shot-request' as SessionRequestId,origin=new AbortController();
  native.addTab({tabId:'T',bindingSessionId:sid,sharedSessionIds:[sid]});
  native.browser.configureSessions({async createSession(){return sid;},async verifySession(){}});
  const surface=await native.open(),state=await native.browser.state(surface.id);
  await native.browser.bindPrompt(surface.id,sid,rid,state.selectionKey!,false,{id:'shot-origin',signal:origin.signal});
  const request={sessionId:sid,requestId:rid,sourceId:'T',documentId:'document-T',signal:origin.signal};
  if(interrupted)native.failNextRead('stale-document');
  const prepared=await native.browser.prepare(request);
  if(interrupted){assert.equal(prepared.preparationError,'read-interrupted');assert.deepEqual(prepared.sources,[]);assert.equal(prepared.observationSources?.[0]?.id,'T');}
  return {native,surface,request,origin,ref};
}

test('strictly verified unread ordinary identity can capture exact Native bytes without opening CU',async t=>{
  const h=await setup(t,1,undefined,true),capture=await h.native.browser.screenshot(h.request);
  assert.deepEqual(capture.data,png);await capture.validate();await capture.release();await capture.validate();
  assert.equal(h.native.requests.filter(p=>p.method==='context/read').length,2);
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-release').length,1);
  assert.equal(h.native.requests.some(p=>p.method.startsWith('context/action')),false);
});

test('negotiated Native screenshot returns exact bytes and keeps same-RID reads after internal stop without ACK',async t=>{
  const h=await setup(t),b=h.native.browser;
  assert.equal(b.screenshotAvailable(h.request),true);
  await b.authorizeActions(h.request,async()=>{throw Error('preauthorized');});
  await b.action({...h.request,query:{operation:'observe'}});
  await assert.rejects(b.action({...h.request,query:{operation:'fill',ref:h.ref,nodeId:7,text:'probe'}}));
  assert.equal(b.actionExecutionEnded(h.request.sessionId,h.request.requestId),true);
  const capture=await b.screenshot(h.request);assert.deepEqual(capture.data,png);await capture.validate();
  await assert.rejects(b.action({...h.request,query:{operation:'observe'}}));
  assert.deepEqual(h.native.requests.filter(p=>p.method==='context/action').map(p=>p.payload.query.operation),['observe','fill']);
  await capture.release();await capture.release();
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-release').length,1);
  const statuses=h.native.requests.filter(p=>p.method==='context/screenshot-status').length;
  await capture.validate();
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-status').length,statuses,'publication recheck never reads the released handle');
});

for(const version of [null,2])test('unnegotiated screenshot version '+String(version)+' sends no screenshot RPC',async t=>{
  const h=await setup(t,version);assert.equal(h.native.browser.screenshotAvailable(h.request),false);
  await assert.rejects(h.native.browser.screenshot(h.request));assert.equal(h.native.requests.some(p=>p.method.startsWith('context/screenshot-')),false);
});

for(const boundary of ['document','unshare','abort'] as const)test('screenshot lease rejects '+boundary+' before image publication',async t=>{
  const h=await setup(t),capture=await h.native.browser.screenshot(h.request);
  if(boundary==='document')h.native.navigate('T',{});
  else if(boundary==='abort')h.origin.abort();
  else {const state=await h.native.browser.state(h.surface.id);await h.native.browser.share(h.surface.id,h.request.sessionId,'T',false,state.selectionKey!);}
  if(boundary!=='abort')await h.native.browser.state(h.surface.id);
  const reads=h.native.requests.filter(p=>p.method==='context/screenshot-read').length;
  await assert.rejects(capture.validate());await capture.release();
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-read').length,reads);
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-release').length,1);
});

test('wrong-RID screenshot manifest is refused and exact capture is released',async t=>{
  const h=await setup(t,1,manifest=>({...manifest,requestId:'other'}));
  await assert.rejects(h.native.browser.screenshot(h.request));
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-read').length,0);
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-release').length,1);
});

for(const boundary of ['document','unshare','abort'] as const)test('publication scope after pixel release rejects '+boundary+' without reopening capture',async t=>{
  const h=await setup(t),capture=await h.native.browser.screenshot(h.request);await capture.release();
  const calls=h.native.requests.filter(p=>p.method.startsWith('context/screenshot-')).length;
  if(boundary==='document')h.native.navigate('T',{});
  else if(boundary==='abort')h.origin.abort();
  else{const state=await h.native.browser.state(h.surface.id);await h.native.browser.share(h.surface.id,h.request.sessionId,'T',false,state.selectionKey!);}
  if(boundary!=='abort')await h.native.browser.state(h.surface.id);
  if(boundary==='document')assert.equal(h.native.browser.screenshotAvailable(h.request),true,'cheap catalog eligibility alone is not exact publication permission');
  await assert.rejects(capture.validate());
  assert.equal(h.native.requests.filter(p=>p.method.startsWith('context/screenshot-')).length,calls,'no released-handle reads or fresh capture for publication checks');
});

test('viewport manifest does not inherit manual capture internal-page permission',()=>{
  const document={profileId:'P',windowId:'W',tabId:'T',documentId:'D',url:'chrome://newtab/',title:''};
  const request={sessionId:'S' as SessionId,requestId:'R' as SessionRequestId,sourceId:'T',documentId:'D',signal:new AbortController().signal};
  assert.throws(()=>parseScreenshotManifest({captureId:'C',sessionId:'S',requestId:'R',revision:1,document,capturedAt:new Date().toISOString(),source:'browser-viewport',mimeType:'image/png',width:1,height:1,byteLength:png.length,sha256:'a'.repeat(64),viewport:{widthDip:1,heightDip:1,deviceScaleFactor:1}},'C',request,1,document));
});

test('a completed screenshot transfer deadline does not expire the held publication lease',async t=>{
  const transfer=new AbortController(),timeout=AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal,'timeout',(ms:number)=>ms===15_000?transfer.signal:timeout(ms));
  const h=await setup(t),capture=await h.native.browser.screenshot(h.request);
  // Reproduce a local visual observation finishing after the pixel-transfer
  // budget. The caller and the Native document/read grant are still current.
  transfer.abort(new DOMException('Screenshot transfer deadline elapsed','TimeoutError'));
  await capture.validate();
  h.origin.abort();
  await assert.rejects(capture.validate(),'the caller still owns the observation lifetime');
  await capture.release();
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-release').length,1);
});

test('the screenshot transfer deadline still aborts pixel acquisition and releases its handle',async t=>{
  const transfer=new AbortController(),timeout=AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal,'timeout',(ms:number)=>ms===15_000?transfer.signal:timeout(ms));
  const h=await setup(t,1,manifest=>{
    transfer.abort(new DOMException('Screenshot transfer deadline elapsed','TimeoutError'));
    return manifest;
  });
  await assert.rejects(h.native.browser.screenshot(h.request),{name:'TimeoutError'});
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-read').length,0);
  assert.equal(h.native.requests.filter(p=>p.method==='context/screenshot-release').length,1);
});
