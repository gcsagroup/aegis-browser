import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {NativeChannel,NativeChannelError} from './native-channel.ts';
import type {BrowserDocument,BrowserScope} from './context.ts';
import type {BrowserPixelManifest} from './capture.ts';
import {parseScreenshotManifest,type BrowserScreenshotRequest,type BrowserViewportCapture} from './screenshot.ts';
import {parseWorkspaceScreenshotManifest,type WorkspaceScreenshotMethod,type WorkspaceScreenshotRequest,type WorkspaceViewportCapture} from './workspace-screenshot.ts';

const object=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const exact=(value:Record<string,unknown>,keys:readonly string[])=>Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const invalid=()=>new NativeChannelError('protocol-error');

/** Both capture protocols use the same bounded, authenticated PNG transfer. */
export async function readCaptureBytes(channel:Pick<NativeChannel,'request'>,method:'context/capture-read'|'context/screenshot-read'|'context/workspace-screenshot-read',owner:Record<string,string>,
  manifest:BrowserPixelManifest<'browser-region'|'browser-viewport'|'workspace-viewport'>,signal:AbortSignal):Promise<Buffer>{
  const data=Buffer.alloc(manifest.byteLength);
  for(let offset=0;offset<data.length;){
    const raw=await channel.request(method,{...owner,offset},signal);
    if(!object(raw)||!exact(raw,['captureId','offset','data','done'])||raw.captureId!==manifest.captureId||raw.offset!==offset
      ||typeof raw.data!=='string'||raw.data.length>180_000||typeof raw.done!=='boolean')throw invalid();
    const chunk=Buffer.from(raw.data,'base64');
    if(chunk.toString('base64')!==raw.data||chunk.length!==Math.min(128*1024,data.length-offset)
      ||raw.done!==(offset+chunk.length===data.length))throw invalid();
    chunk.copy(data,offset);offset+=chunk.length;
  }
  if(createHash('sha256').update(data).digest('hex')!==manifest.sha256
    ||!data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    ||data.readUInt32BE(16)!==manifest.width||data.readUInt32BE(20)!==manifest.height)throw invalid();
  return data;
}

/** Independent owned-workspace authority; only byte/PNG validation is shared. */
export async function captureWorkspaceViewport(transport:(method:WorkspaceScreenshotMethod,query:Readonly<Record<string,unknown>>,signal:AbortSignal)=>Promise<unknown>,
  request:WorkspaceScreenshotRequest,scope:BrowserScope,checkCurrent:()=>void):Promise<WorkspaceViewportCapture>{
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(15_000)]);
  const target={targetId:request.targetId,targetStamp:request.targetStamp};
  let captureId:string|undefined,released=false,releasePromise:Promise<void>|undefined;
  const release=()=>releasePromise??=(async()=>{
    released=true;
    if(captureId)await transport('context/workspace-screenshot-release',{...target,captureId},AbortSignal.timeout(2000)).catch(()=>{});
  })();
  const status=async(active:AbortSignal)=>{
    active.throwIfAborted();checkCurrent();
    const raw=await transport('context/workspace-screenshot-status',{...target,captureId},active);
    active.throwIfAborted();checkCurrent();
    if(!object(raw)||raw.captureId!==captureId)throw invalid();
    if(raw.state===(released?'released':'ready')&&exact(raw,['captureId','state','manifest']))
      return parseWorkspaceScreenshotManifest(raw.manifest,captureId!,request,scope);
    if(!released&&raw.state==='pending'&&exact(raw,['captureId','state']))return;
    if(raw.state==='canceled'&&exact(raw,['captureId','state','reason'])&&typeof raw.reason==='string')throw new NativeChannelError(raw.reason);
    throw invalid();
  };
  try{
    checkCurrent();signal.throwIfAborted();
    // UI previews and model pixels share Native's bounded capture slots. An
    // explicit refusal of begin allocated no pixel lease, so this read may
    // wait for that slot. Never retry an admitted capture, an unknown delivery,
    // a changed owner, or any input. All waits share the original deadline.
    let raw:unknown;
    for(let attempt=0;;attempt++){
      checkCurrent();signal.throwIfAborted();
      try{raw=await transport('context/workspace-screenshot-begin',target,signal);break;}
      catch(error){
        if(!(error instanceof NativeChannelError)||error.code!=='unavailable'||error.delivery!=='refused'||attempt>=5)throw error;
        await delay(100*2**attempt,undefined,{signal});
      }
    }
    // A recognizable identity is cleanup evidence, not a valid admission ACK.
    if(object(raw)&&typeof raw.captureId==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(raw.captureId))captureId=raw.captureId;
    if(!object(raw)||!exact(raw,['captureId'])||!captureId)throw invalid();
    let manifest=await status(signal);
    while(!manifest){await delay(100,undefined,{signal});manifest=await status(signal);}
    const frozen=manifest;
    const data=await readCaptureBytes({request:async(method,payload,caller)=>{
      if(method!=='context/workspace-screenshot-read'||!object(payload))throw invalid();
      return transport(method,payload,caller??signal);
    }},'context/workspace-screenshot-read',{...target,captureId},manifest,signal);
    const validate=async(active:AbortSignal)=>{
      const current=await status(active);
      if(!current||JSON.stringify(current)!==JSON.stringify(frozen))throw new NativeChannelError('stale-document');
      active.throwIfAborted();checkCurrent();
    };
    await validate(signal);
    return {manifest:frozen,data,validate:()=>validate(request.signal),release};
  }catch(error){await release();throw error;}
}

/** No input, activation, Actor lease or model loop: just one Native pixel-read lease. */
export async function captureViewport(channel:NativeChannel,owner:{contextId:string;surfaceId:string;sessionId:string;requestId:string},
  request:BrowserScreenshotRequest,revision:number,document:BrowserDocument,checkCurrent:()=>Promise<void>):Promise<BrowserViewportCapture>{
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(15_000)]);
  let captureId:string|undefined,released=false;
  const release=async()=>{
    if(released)return;released=true;
    if(captureId&&channel.available)await channel.request('context/screenshot-release',{...owner,captureId},AbortSignal.timeout(2000)).catch(()=>{});
  };
  const status=async(active:AbortSignal)=>{
    if(released)throw new NativeChannelError('canceled');
    active.throwIfAborted();await checkCurrent();
    const raw=await channel.request('context/screenshot-status',{...owner,captureId},active);
    if(!object(raw)||raw.captureId!==captureId)throw invalid();
    if(raw.state==='ready'&&exact(raw,['captureId','state','manifest']))
      return parseScreenshotManifest(raw.manifest,captureId!,request,revision,document);
    if(raw.state==='pending'&&exact(raw,['captureId','state']))return;
    if(raw.state==='canceled'&&exact(raw,['captureId','state','reason'])&&typeof raw.reason==='string')throw new NativeChannelError(raw.reason);
    throw invalid();
  };
  try{
    await checkCurrent();signal.throwIfAborted();
    const raw=await channel.request('context/screenshot-begin',{...owner,revision,document},signal);
    if(!object(raw)||!exact(raw,['captureId'])||typeof raw.captureId!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(raw.captureId))throw invalid();
    captureId=raw.captureId;
    let manifest=await status(signal);
    while(!manifest){await delay(100,undefined,{signal});manifest=await status(signal);}
    const frozen=manifest;
    const data=await readCaptureBytes(channel,'context/screenshot-read',{...owner,captureId},manifest,signal);
    const validate=async(active:AbortSignal)=>{
      const current=await status(active);
      if(!current||JSON.stringify(current)!==JSON.stringify(frozen))throw new NativeChannelError('stale-document');
      active.throwIfAborted();
    };
    await validate(signal);
    // The pixel-transfer deadline ends here. A held observation keeps the
    // caller's lifetime plus Native's document, grant, geometry and TTL checks.
    return {manifest:frozen,data,validate:()=>validate(request.signal),release};
  }catch(error){await release();throw error;}
}
