import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {createHash} from 'node:crypto';
import {conversationNative} from './support/conversation-native.ts';
import {parseWorkspaceScreenshotManifest,type WorkspaceScreenshotManifest,type WorkspaceScreenshotRequest} from '../src/browser/workspace-screenshot.ts';
import {parseScreenshotManifest} from '../src/browser/screenshot.ts';
import {requiresWorkspaceControl} from '../src/host/workspace-control.ts';
import {taskProgress,taskProgressPhase,toolProgressCategory} from '../src/client/task-progress.ts';
import {NativeChannelError} from '../src/browser/native-channel.ts';
import {captureWorkspaceViewport} from '../src/browser/native-screenshot.ts';
import {setImmediate as nextTask} from 'node:timers/promises';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=','base64');
const target={targetId:'owned-shot-page',targetStamp:'shot-stamp'};
const document={profileId:'fixture-profile',windowId:'fixture-window',tabId:target.targetId,documentId:'shot-doc',url:'https://example.test/work',title:'Work'};

test('owned screenshot reports exact screenshot progress as a read, without taking input control',()=>{
  const facts={searches:[],reads:[],tools:[{name:'browser_workspace_screenshot'}],readCount:0,thinking:false,compacting:false,hasContext:true};
  assert.equal(taskProgress(facts),'正在查看网页画面…');
  assert.equal(taskProgress(facts),taskProgress({...facts,tools:[{name:'browser_screenshot'}]}));
  assert.equal(toolProgressCategory('browser_workspace_screenshot'),'read');
  assert.equal(taskProgressPhase(facts),'read');
  assert.equal(requiresWorkspaceControl('browser_workspace_screenshot',{}),false);
});
async function setup(t:TestContext,version:number|null=1){
  let manifest:WorkspaceScreenshotManifest|undefined,released=false,revoked=false,malformed=false,beginExtra=false,beginCount=0,corrupt=false,readyAfterRelease=false;
  let refusedBegins=0,beginFailure='unavailable',statusUnavailable=false;
  const n=conversationNative({workspaceVersion:1,workspaceScreenshotVersion:version??undefined,
    workspaceScreenshotReply(method,p){
      assert.equal(p.targetId,target.targetId);assert.equal(p.targetStamp,target.targetStamp);
      assert.equal(p.token,n.leases.get(p.requestId)?.token);
      if(method==='context/workspace-screenshot-begin'){
        beginCount++;
        if(refusedBegins-->0)throw Error(beginFailure);
        released=false;
        manifest={captureId:'owned-shot',sessionId:p.sessionId,requestId:p.requestId,...target,document,
          capturedAt:'2026-12-08T00:00:00Z',source:'workspace-viewport',mimeType:'image/png',width:1,height:1,byteLength:png.length,
          sha256:createHash('sha256').update(png).digest('hex'),viewport:{widthDip:1,heightDip:1,deviceScaleFactor:1}};
        return {captureId:manifest.captureId,...beginExtra?{unexpected:true}:{}};
      }
      if(method==='context/workspace-screenshot-release'){released=true;return {released:true};}
      if(revoked)throw Error('stale-document');
      if(method==='context/workspace-screenshot-status'&&statusUnavailable)throw Error('unavailable');
      if(method==='context/workspace-screenshot-status')return {captureId:'owned-shot',state:released&&!readyAfterRelease?'released':'ready',
        manifest:malformed?{...manifest,targetStamp:'different-stamp'}:manifest};
      assert.equal(method,'context/workspace-screenshot-read');assert.equal(released,false,'released scopes have no bytes');
      const data=Buffer.from(png);if(corrupt)data[data.length-1]^=1;
      return {captureId:'owned-shot',offset:p.offset,data:data.toString('base64'),done:true};
    }});
  t.after(()=>n.native.close());
  n.native.browser.configureSessions({async createSession(){throw Error('no new chat');},async verifySession(){}});
  const surface=await n.native.open('workspace-shot');
  const view=await n.native.browser.selectConversationView(surface.id,'shot-chat',(await n.native.browser.readConversationView(surface.id)).stamp);
  const lifetime=await n.native.browser.bindConversationRequest(surface.id,'shot-chat','shot-rid',view.stamp,'shot-owner');
  const request={sessionId:'shot-chat',requestId:'shot-rid',signal:AbortSignal.timeout(5000),...target} as WorkspaceScreenshotRequest;
  return {...n,surface,lifetime,request,get manifest(){return manifest!;},get beginCount(){return beginCount;},
    revoke(){revoked=true;},malform(value:boolean){malformed=value;},badBegin(value:boolean){beginExtra=value;},
    corrupt(value:boolean){corrupt=value;},readyAfterRelease(){readyAfterRelease=true;},
    busyBegins(count:number,code='unavailable'){refusedBegins=count;beginFailure=code;},unavailableStatus(){statusUnavailable=true;}};
}

test('workspace screenshot waits for a refused capture slot without changing target or taking input',async t=>{
  const h=await setup(t);h.busyBegins(2);
  const capture=await h.native.browser.workspaceScreenshot(h.request);
  assert.deepEqual(capture.data,png);assert.equal(h.beginCount,3);
  assert.equal(h.native.requests.some(r=>['context/action','context/action-begin','context/workspace'].includes(r.method)),false);
  await capture.release();assert.equal(h.native.requests.filter(r=>r.method==='context/workspace-screenshot-release').length,1);
});

test('permanent screenshot begin unavailability stays bounded and never invents a capture', {timeout:8000},async t=>{
  const h=await setup(t);h.busyBegins(100);
  await assert.rejects(h.native.browser.workspaceScreenshot(h.request),{code:'unavailable'});
  assert.equal(h.beginCount,6);assert.equal(h.native.requests.some(r=>r.method!=='context/workspace-screenshot-begin'&&r.method.startsWith('context/workspace-screenshot-')),false);
});

for(const code of ['scope-mismatch','stale-document','canceled','timeout'])test('screenshot begin does not retry '+code,async t=>{
  const h=await setup(t);h.busyBegins(100,code);
  await assert.rejects(h.native.browser.workspaceScreenshot(h.request),{code});assert.equal(h.beginCount,1);
});

test('a failed capture status is not a refused begin and cannot restart capture',async t=>{
  const h=await setup(t);h.unavailableStatus();
  await assert.rejects(h.native.browser.workspaceScreenshot(h.request),{code:'unavailable'});
  assert.equal(h.beginCount,1);assert.equal(h.native.requests.filter(r=>r.method==='context/workspace-screenshot-release').length,1);
});

test('screenshot begin without an authoritative refusal is never retried',async t=>{
  const h=await setup(t);let calls=0;
  await assert.rejects(captureWorkspaceViewport(async()=>{calls++;throw new NativeChannelError('unavailable');},h.request,document,()=>{}),{code:'unavailable'});
  assert.equal(calls,1);
});

test('Stop during the refused screenshot wait cancels before another begin',async t=>{
  const h=await setup(t),stop=new AbortController();h.busyBegins(100);
  const result=h.native.browser.workspaceScreenshot({...h.request,signal:stop.signal}).then(capture=>({capture}),error=>({error}));
  while(h.beginCount<1)await nextTask();stop.abort();
  const outcome=await result;assert.ok('error'in outcome);assert.equal(outcome.error.name,'AbortError');
  assert.equal(h.beginCount,1);assert.equal(h.native.requests.some(r=>r.method==='context/workspace-screenshot-read'),false);
});

for(const version of [null,2])test(`workspace screenshot ${version??'absent'} does not inherit Source or preview capability`,async t=>{
  const h=await setup(t,version);
  assert.equal(h.native.browser.workspaceScreenshotAvailable('shot-chat','shot-rid'),false);
  await assert.rejects(h.native.browser.workspaceScreenshot(h.request),{code:'unavailable'});
  assert.equal(h.native.requests.some(r=>r.method.startsWith('context/workspace-screenshot-')),false);
});

test('owned screenshot transfers exact PNG with original RID token and no input/activation',async t=>{
  const h=await setup(t);
  assert.equal(requiresWorkspaceControl('browser_workspace_screenshot',{}),false);
  assert.equal(h.native.browser.workspaceScreenshotAvailable('other-chat','shot-rid'),false);
  assert.equal(h.native.browser.workspaceScreenshotAvailable('shot-chat','other-rid'),false);
  const capture=await h.native.browser.workspaceScreenshot(h.request);
  assert.deepEqual(capture.data,png);assert.equal(capture.manifest.document.documentId,document.documentId);
  await capture.validate();await capture.release();await capture.release();await capture.validate();
  assert.equal(h.native.requests.filter(r=>r.method==='context/workspace-screenshot-release').length,1);
  assert.equal(h.native.requests.some(r=>['context/action','context/action-begin','context/workspace','context/read','context/screenshot-begin'].includes(r.method)),false);
  assert.equal(h.lifetime.aborted,false);
});

test('malformed begin ACK retains only an exact cleanup identity and next capture can recover',async t=>{
  const h=await setup(t);h.badBegin(true);
  await assert.rejects(h.native.browser.workspaceScreenshot(h.request),{code:'protocol-error'});
  assert.equal(h.native.requests.filter(r=>r.method==='context/workspace-screenshot-release').length,1);
  assert.equal(h.native.requests.some(r=>r.method==='context/workspace-screenshot-read'),false);
  h.badBegin(false);const next=await h.native.browser.workspaceScreenshot(h.request);
  assert.equal(h.beginCount,2);assert.deepEqual(next.data,png);await next.release();await next.validate();
});

test('wrong manifest fails before pixels; released tombstone still rejects association revocation',async t=>{
  const h=await setup(t);h.malform(true);
  await assert.rejects(h.native.browser.workspaceScreenshot(h.request));
  assert.equal(h.native.requests.some(r=>r.method==='context/workspace-screenshot-read'),false);
  h.malform(false);const capture=await h.native.browser.workspaceScreenshot(h.request);
  await capture.release();h.revoke();await assert.rejects(capture.validate(),{code:'stale-document'});
});

test('formal End rejects even a released owned screenshot and cannot publish an old frame',async t=>{
  const h=await setup(t),capture=await h.native.browser.workspaceScreenshot(h.request);
  await capture.release();await h.native.browser.endBrowserNavigation('shot-chat','shot-rid');
  await assert.rejects(capture.validate());assert.equal(h.lifetime.aborted,true);
  assert.equal(h.native.browser.workspaceScreenshotAvailable('shot-chat','shot-rid'),false);
});

test('PNG checksum failure releases the exact capture and a fresh transfer can recover',async t=>{
  const h=await setup(t);h.corrupt(true);
  await assert.rejects(h.native.browser.workspaceScreenshot(h.request),{code:'protocol-error'});
  assert.equal(h.native.requests.filter(r=>r.method==='context/workspace-screenshot-release').length,1);
  h.corrupt(false);const capture=await h.native.browser.workspaceScreenshot(h.request);
  assert.deepEqual(capture.data,png);await capture.release();await capture.validate();
});

test('released publication cannot silently accept a still-ready byte lease',async t=>{
  const h=await setup(t),capture=await h.native.browser.workspaceScreenshot(h.request);
  await capture.release();h.readyAfterRelease();await assert.rejects(capture.validate(),{code:'protocol-error'});
});

test('workspace manifest has its own exact shape and cannot pass the Source screenshot parser',async t=>{
  const h=await setup(t),capture=await h.native.browser.workspaceScreenshot(h.request),manifest=capture.manifest;
  assert.equal(Object.keys(manifest).length,14);
  assert.ok(parseWorkspaceScreenshotManifest(manifest,manifest.captureId,h.request,document));
  for(const patch of [{requestId:'other-rid'},{targetId:'other-target'},{source:'browser-viewport'},
    {width:8193},{byteLength:6*1024*1024},{sha256:'bad'},{token:'unexpected'},
    {document:{...document,profileId:'other-profile'}}])
    assert.throws(()=>parseWorkspaceScreenshotManifest({...manifest,...patch},manifest.captureId,h.request,document));
  assert.throws(()=>parseScreenshotManifest(manifest,manifest.captureId,{...h.request,sourceId:document.tabId,documentId:document.documentId},1,document));
  await capture.release();
});
