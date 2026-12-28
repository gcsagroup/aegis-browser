import type {UiLocale} from '../ui-locale.ts';
import type {Context} from '@deepseek-ai/cordis';
import {defineDomain,domainTable,type Domain} from '@deepseek-ai/dsh-storage-domain';
import type {ImageAttachmentRef} from '@deepseek-ai/dsh-attachment';
import {z} from 'zod';
import {LocalVisionAssets,LocalVisionError,type AssetInternals,type VisionErrorCode} from './local-vision-assets.ts';
import {LocalVisionRuntime,type VisionRuntime,type RuntimeInternals} from './local-vision-runtime.ts';
import {waitForAbort} from '../abort.ts';
import type {ModelRequestObserver} from './model-request-diagnostics.ts';
export {LocalVisionError} from './local-vision-assets.ts';
export type {VisionErrorCode} from './local-vision-assets.ts';

export interface VisionState{
  kind:'aegis-local-vision-state';revision:number;enabled:boolean;installed:boolean;
  package:{id:string;name:string;downloadBytes:number};
  phase:'not-installed'|'checking'|'downloading'|'verifying'|'cancelling'|'installed'|'loading'|'ready'|'busy'|'error';
  jobId?:string;progress?:{receivedBytes:number;totalBytes:number};error?:{code:VisionErrorCode;message:string};
}
export type VisionSettingsRequest={op:'vision-state'|'vision-download'}|{op:'vision-cancel';jobId:string}|{op:'vision-enable';enabled:boolean;revision:number;downloadIfMissing?:true};
export interface LocalVisualObservation{kind:'local-visual-observation';text:string;packageId:string;elapsedMs:number;validate():void}
const spec=defineDomain({name:'aegis_local_vision',version:1,layout:'per-record',tables:{
  settings:domainTable(z.object({enabled:z.boolean(),revision:z.number().int().nonnegative(),packageId:z.string().optional()}).strict()),
}});
export interface LocalVisionInternals{
  assets?:AssetInternals;runtime?:RuntimeInternals;
  createRuntime?:(assets:LocalVisionAssets)=>VisionRuntime;
}
export interface LocalVisionOptions{dataRoot:string;uiLocale?:UiLocale;onModelRequestFact?:ModelRequestObserver}
declare module '@deepseek-ai/cordis'{interface Context{localVision:LocalVisionService}}

/** Profile-owned opt-in and resource lifetime. Official storage owns durability;
 * the official one-shot LLM service owns inference. Neither owns browser input. */
export class LocalVisionService{
  private readonly assets:LocalVisionAssets;private readonly runtime:VisionRuntime;
  private readonly lifetime=new AbortController();private readonly initialized:Promise<void>;private domain?:Domain<typeof spec>;
  private verification?:Promise<unknown>;
  private enabled=false;private revision=0;private generation=0;private disposed=false;private configurationError=false;
  private tail=Promise.resolve();private lastError?:LocalVisionError;private call?:AbortController;
  constructor(private readonly ctx:Context,options:LocalVisionOptions,internals:LocalVisionInternals={}){
    const assets=new LocalVisionAssets(options.dataRoot,internals.assets);this.assets=assets;
    this.runtime=internals.createRuntime?.(this.assets)??new LocalVisionRuntime(async signal=>{
      await this.assets.verifyInstalled(signal);
      return this.assets.paths();
    },ctx.attachments,internals.runtime,options.onModelRequestFact,options.uiLocale);
    this.initialized=(async()=>{try{
      this.domain=await ctx.storageDomain.open(spec);const saved=this.domain.table('settings').get('preferences');
      if(saved){this.enabled=saved.enabled&&saved.packageId===assets.package.id;this.revision=saved.revision;}
      if(!this.disposed)this.verification=assets.verifyInstalled(this.lifetime.signal).catch(()=>{});
    }catch{this.configurationError=true;this.lastError=new LocalVisionError('STORAGE');}})();
  }
  state():VisionState{
    const assets=this.assets.snapshot();const error=this.lastError??(assets.error?new LocalVisionError(assets.error.code):undefined);
    return {kind:'aegis-local-vision-state',revision:this.revision,enabled:this.enabled,package:this.assets.packageInfo(),
      ...assets,phase:error?'error':assets.installed?this.runtime.phase:assets.phase,...error?{error:{code:error.code,message:error.message}}:{}};
  }
  available(){return !this.disposed&&!this.configurationError&&this.enabled&&this.assets.snapshot().installed;}
  /** First use can await the existing startup check without blocking ordinary
   * chat/settings readiness or starting a second verification or download. */
  async ready(signal:AbortSignal){
    await waitForAbort(this.initialized,signal);signal.throwIfAborted();
    if(this.configurationError)throw new LocalVisionError('STORAGE');
    if(this.disposed||!this.enabled)return false;
    const generation=this.generation;
    if(this.verification)await waitForAbort(this.verification,signal);
    signal.throwIfAborted();
    if(this.disposed||!this.enabled)return false;
    if(generation!==this.generation)throw new LocalVisionError('CANCELLED');
    if(!this.assets.snapshot().installed)throw new LocalVisionError('NOT_INSTALLED');
    return this.available();
  }
  async handleSettings(value:unknown,signal?:AbortSignal):Promise<VisionState>{
    signal?.throwIfAborted();await this.initialized;signal?.throwIfAborted();
    if(this.disposed)throw new LocalVisionError('CANCELLED');
    if(!value||typeof value!=='object'||Array.isArray(value)||!('op'in value))throw new LocalVisionError('INVALID_REQUEST');
    const input=value as Record<string,unknown>,exact=(names:readonly string[])=>Object.keys(input).every(key=>names.includes(key));
    if(input.op==='vision-state'&&exact(['op']))return this.state();
    if(input.op==='vision-download'&&exact(['op'])){
      const pending=this.tail.then(async()=>{
        if(this.assets.snapshot().jobId)throw new LocalVisionError('BUSY');
        if(this.assets.snapshot().installed)return;
        // Download is installation, not consent. In particular, restoring a
        // missing formerly-enabled package cannot silently re-enable vision.
        await this.configure(false,this.revision,signal);this.assets.start();
      });this.tail=pending.catch(()=>{});await pending;return this.state();
    }
    if(input.op==='vision-cancel'&&exact(['op','jobId'])&&typeof input.jobId==='string'){
      const jobId=input.jobId;
      const pending=this.tail.then(async()=>{
        signal?.throwIfAborted();if(this.disposed)throw new LocalVisionError('CANCELLED');
        if(this.assets.snapshot().jobId!==jobId)throw new LocalVisionError('CONFLICT');
        if(this.enabled)await this.configure(false,this.revision,signal);
        else this.assets.cancel(jobId);
        this.lastError=undefined;
      });this.tail=pending.catch(()=>{});await pending;return this.state();
    }
    if(input.op!=='vision-enable'||!exact(['op','enabled','revision','downloadIfMissing'])||typeof input.enabled!=='boolean'
      ||'downloadIfMissing'in input&&(input.downloadIfMissing!==true||input.enabled!==true)
      ||!Number.isSafeInteger(input.revision)||Number(input.revision)<0)throw new LocalVisionError('INVALID_REQUEST');
    const enabled=input.enabled,revision=input.revision,downloadIfMissing=input.downloadIfMissing===true;
    const pending=this.tail.then(async()=>{
      if(downloadIfMissing){
        if(this.verification)await waitForAbort(this.verification,signal??this.lifetime.signal);
        signal?.throwIfAborted();
        if(this.assets.snapshot().jobId)throw new LocalVisionError('BUSY');
      }
      await this.configure(enabled,Number(revision),signal,downloadIfMissing);
      // The durable explicit opt-in is distinct from readiness: installed is
      // still required by available()/ready(), and no inference starts here.
      if(downloadIfMissing&&!this.assets.snapshot().installed)this.assets.start();
    });this.tail=pending.catch(()=>{});await pending;return this.state();
  }
  private async configure(enabled:boolean,revision:number,signal?:AbortSignal,downloadIfMissing=false){
      signal?.throwIfAborted();if(this.disposed)throw new LocalVisionError('CANCELLED');
      if(this.configurationError||!this.domain)throw new LocalVisionError('STORAGE');
      if(revision!==this.revision)throw new LocalVisionError('CONFLICT');
      if(enabled&&!this.assets.snapshot().installed&&!downloadIfMissing)throw new LocalVisionError('NOT_INSTALLED');
      // Disable seals late publication before any asynchronous persistence or
      // child shutdown; re-enable cannot make this generation valid again.
      ++this.generation;this.call?.abort(new LocalVisionError('CANCELLED'));
      let stopping:Promise<unknown>|undefined;
      if(!enabled){this.enabled=false;const job=this.assets.snapshot().jobId;if(job)this.assets.cancel(job);
        stopping=this.runtime.stop().then(()=>undefined,error=>error);}
      const next={enabled,revision:this.revision+1,packageId:this.assets.package.id};
      try{await this.domain.table('settings').put('preferences',next);}
      catch{this.enabled=false;this.configurationError=true;this.lastError=new LocalVisionError('STORAGE');await stopping;throw this.lastError;}
      if(this.disposed)throw new LocalVisionError('CANCELLED');
      this.enabled=enabled;this.revision=next.revision;this.lastError=undefined;
      if(await stopping){this.lastError=new LocalVisionError('RUNTIME_FAILED');throw this.lastError;}
  }
  async observe(input:{image:ImageAttachmentRef;goal:string;signal:AbortSignal}):Promise<LocalVisualObservation>{
    const started=performance.now();input.signal.throwIfAborted();await this.initialized;input.signal.throwIfAborted();
    const ready=await this.ready(input.signal);
    // Admission stays synchronous after the readiness await, so two cold
    // callers cannot both acquire the one observation slot.
    if(this.call)throw new LocalVisionError('BUSY');
    if(!ready||!this.available())throw new LocalVisionError(this.enabled?'NOT_INSTALLED':'CANCELLED');
    if(typeof input.goal!=='string'||!input.goal.trim()||input.goal.length>2000)throw new LocalVisionError('INVALID_REQUEST');
    const generation=this.generation,controller=new AbortController();this.call=controller;this.lastError=undefined;
    const deadline=AbortSignal.timeout(90000),signal=AbortSignal.any([input.signal,controller.signal,this.lifetime.signal,deadline]);
    const validate=()=>{signal.throwIfAborted();if(generation!==this.generation||!this.available())throw new LocalVisionError('CANCELLED');};
    try{validate();const text=await this.runtime.observe(input.image,input.goal,signal);validate();
      return {kind:'local-visual-observation',text,packageId:this.assets.package.id,elapsedMs:Math.round(performance.now()-started),validate};
    }catch(error){
      // A failed physical shutdown remains an error even if cancellation caused
      // it. The first combined abort reason also preserves the outer capture
      // deadline instead of misreporting it as an ordinary user Stop.
      const timedOut=signal.aborted&&signal.reason instanceof Error&&signal.reason.name==='TimeoutError';
      const failure=error instanceof LocalVisionError&&error.code==='RUNTIME_FAILED'?error
        :timedOut?new LocalVisionError('TIMEOUT'):signal.aborted?new LocalVisionError('CANCELLED')
        :error instanceof LocalVisionError?error:new LocalVisionError('RUNTIME_FAILED');
      if(generation===this.generation&&!this.disposed&&!(input.signal.aborted&&failure.code==='CANCELLED'))this.lastError=failure;throw failure;
    }finally{if(this.call===controller)this.call=undefined;}
  }
  async dispose(){if(this.disposed)return;this.disposed=true;++this.generation;this.lifetime.abort(new LocalVisionError('CANCELLED'));
    this.call?.abort(new LocalVisionError('CANCELLED'));let failure:unknown;
    for(const cleanup of [()=>this.runtime.dispose(),()=>this.assets.dispose(),()=>this.initialized,()=>this.verification,()=>this.tail,()=>this.domain?.close()]){
      try{await cleanup();}catch(error){failure??=error;}
    }
    if(failure)throw failure;
  }
}
export function installLocalVision(ctx:Context,options:LocalVisionOptions){
  // Host installs after boot has activated its required attachment/storage
  // services and before publishing boot-ready to any carrier.
  const service=new LocalVisionService(ctx,options);ctx.provide('localVision',service);ctx.effect(()=>()=>service.dispose());return service;
}
