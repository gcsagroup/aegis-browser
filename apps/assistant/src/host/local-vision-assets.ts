import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,open,lstat,rename,rm,writeFile,readFile} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {LOCAL_VISION_LICENSES} from './local-vision-licenses.ts';

export type VisionErrorCode='INVALID_REQUEST'|'CONFLICT'|'NOT_INSTALLED'|'BUSY'|'CANCELLED'|'DOWNLOAD_FAILED'|'INTEGRITY'|'UNSUPPORTED'|'RUNTIME_FAILED'|'DEPENDENCY_MISSING'|'TIMEOUT'|'STORAGE'|'EMPTY_RESPONSE';
const messages:Record<VisionErrorCode,string>={INVALID_REQUEST:'本地视觉请求无效。',CONFLICT:'设置或下载已变化，请刷新后重试。',NOT_INSTALLED:'请先下载并校验本地视觉模型。',BUSY:'本地视觉正在处理另一项观察。',CANCELLED:'本地视觉已取消。',DOWNLOAD_FAILED:'本地视觉下载失败，可以重试。',INTEGRITY:'本地视觉文件校验失败，请重新下载。',UNSUPPORTED:'此系统暂不支持本地视觉运行器。',DEPENDENCY_MISSING:'本地视觉运行组件不完整，请更新 Aegis；已下载的模型可保留。',RUNTIME_FAILED:'本地视觉未能运行，主模型仍可使用其他工具。',TIMEOUT:'本地视觉观察超时，未取得本次结果。',STORAGE:'本地视觉文件或设置无法保存。',EMPTY_RESPONSE:'本地视觉未返回有效观察。'};
export class LocalVisionError extends Error{constructor(readonly code:VisionErrorCode){super(messages[code]);this.name='LocalVisionError';}}
export interface VisionAsset {name:string;url:string;bytes:number;sha256:string}
export interface VisionPackage {id:string;name:string;runtime:VisionAsset;model:VisionAsset;projector:VisionAsset}
const revision='52d6c8ffea26cc873ac5ad116f8631268d7eb503';
const modelURL=(name:string)=>`https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/resolve/${revision}/${name}`;
export const LOCAL_VISION_PACKAGE:Readonly<VisionPackage>=Object.freeze({id:'qwen3vl-2b-q4-q8-b12445-v1',name:'Qwen3-VL 2B 本地视觉',
  runtime:{name:'runtime.zip',url:'https://github.com/ggml-org/llama.cpp/releases/download/b12445/llama-b12445-bin-win-cpu-x64.zip',bytes:25219081,sha256:'2a224215f248cd32eab5f79a0478ed36492dfeb0c05ac85a82884d6afb386ffc'},
  model:{name:'Qwen3VL-2B-Instruct-Q4_K_M.gguf',url:modelURL('Qwen3VL-2B-Instruct-Q4_K_M.gguf'),bytes:1107409952,sha256:'089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae'},
  projector:{name:'mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf',url:modelURL('mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf'),bytes:445053216,sha256:'f9a68fabba69c3b81e153367b2c7521030b0fa8bb0de400c9599c8e6725f9c82'}});
export interface VisionPaths {directory:string;executable:string;model:string;projector:string}
export interface AssetState {phase:'not-installed'|'checking'|'downloading'|'verifying'|'cancelling'|'installed'|'error';installed:boolean;jobId?:string;progress?:{receivedBytes:number;totalBytes:number};error?:{code:VisionErrorCode;message:string}}
export interface AssetInternals {package?:VisionPackage;fetch?:typeof fetch;extract?:(archive:string,destination:string,signal:AbortSignal)=>Promise<void>}
const run=promisify(execFile);
// Platform ZIP library, not a second archive implementation. Both passes verify
// entry containment/reparse bits and compare extracted bytes to the trusted ZIP.
const zipScript=String.raw`param([string]$Archive,[string]$Destination,[string]$Mode)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=[IO.Path]::GetFullPath($Destination).TrimEnd('\')+'\'
$zip=[IO.Compression.ZipFile]::OpenRead($Archive)
try {
  $total=0L
  $expected=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  if($Mode -eq 'verify' -and ((Get-Item -LiteralPath $Destination).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'directory link'}
  foreach($e in $zip.Entries){
    $target=[IO.Path]::GetFullPath([IO.Path]::Combine($root,$e.FullName))
    if(!$target.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){throw 'entry path'}
    if((($e.ExternalAttributes -shr 16) -band 61440) -eq 40960){throw 'entry link'}
    $total+=$e.Length;if($total -gt 536870912){throw 'archive size'}
    if($Mode -eq 'verify' -and !$e.FullName.EndsWith('/')){
      if(!$expected.Add($target)){throw 'duplicate file'}
      if(!(Test-Path -LiteralPath $target -PathType Leaf)){throw 'missing file'}
      if((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'file link'}
      $stream=$e.Open();try{$h=[Security.Cryptography.SHA256]::Create();try{$a=[BitConverter]::ToString($h.ComputeHash($stream))}finally{$h.Dispose()}}finally{$stream.Dispose()}
      $stream=[IO.File]::OpenRead($target);try{$h=[Security.Cryptography.SHA256]::Create();try{$b=[BitConverter]::ToString($h.ComputeHash($stream))}finally{$h.Dispose()}}finally{$stream.Dispose()}
      if($a -ne $b){throw 'file digest'}
    }
  }
  if($Mode -eq 'verify'){
    $pending=[Collections.Generic.Queue[string]]::new();$pending.Enqueue($Destination)
    while($pending.Count){foreach($item in Get-ChildItem -LiteralPath $pending.Dequeue() -Force){
      if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'entry link'}
      if($item.PSIsContainer){$pending.Enqueue($item.FullName)}elseif(!$expected.Contains($item.FullName)){throw 'extra file'}
    }}
  }
} finally {$zip.Dispose()}
if($Mode -eq 'extract'){[IO.Compression.ZipFile]::ExtractToDirectory($Archive,$Destination)}
`;
async function zipOperation(archive:string,destination:string,signal:AbortSignal,mode:'extract'|'verify'){
  if(process.platform!=='win32')throw new LocalVisionError('UNSUPPORTED');
  const script=join(resolve(destination,'..'),`.extract-${randomUUID()}.ps1`);
  await writeFile(script,zipScript,{flag:'wx',mode:0o600});
  return (async () => {await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,archive,destination,mode],
    {windowsHide:true,signal,maxBuffer:1024*32,timeout:60000});})().finally(() => rm(script,{force:true}));
}
export async function visionFileMatches(path:string,asset:VisionAsset,signal:AbortSignal){
  signal.throwIfAborted();const info=await lstat(path).catch(()=>undefined);
  if(!info?.isFile()||info.isSymbolicLink()||info.size!==asset.bytes)return false;
  const hash=createHash('sha256');for await(const chunk of createReadStream(path,{signal})){hash.update(chunk);}
  signal.throwIfAborted();return hash.digest('hex')===asset.sha256;
}
const publicAssetURL=(url:URL)=>url.protocol==='https:'&&!url.username&&!url.password&&
  (['github.com','huggingface.co'].includes(url.hostname)||['.githubusercontent.com','.huggingface.co','.hf.co'].some(suffix=>url.hostname.endsWith(suffix)));

export class LocalVisionAssets{
  readonly package:VisionPackage;readonly root:string;readonly directory:string;
  private current:AssetState={phase:'not-installed',installed:false};
  private job?:{id:string;controller:AbortController;done:Promise<void>};
  private generation=0;private disposed=false;
  constructor(dataRoot:string,private readonly internals:AssetInternals={}){
    this.package=internals.package??LOCAL_VISION_PACKAGE;this.root=resolve(dataRoot,'local-vision');this.directory=join(this.root,this.package.id);
  }
  snapshot():AssetState{return structuredClone(this.current);}
  packageInfo(){return {id:this.package.id,name:this.package.name,downloadBytes:this.total()};}
  private total(){return this.package.runtime.bytes+this.package.model.bytes+this.package.projector.bytes;}
  paths():VisionPaths{if(!this.current.installed)throw new LocalVisionError('NOT_INSTALLED');return {directory:this.directory,
    executable:join(this.directory,'runtime','llama-server.exe'),model:join(this.directory,this.package.model.name),projector:join(this.directory,this.package.projector.name)};}
  private async removeOwned(path:string){const target=resolve(path);if(!target.startsWith(this.root+sep))throw new LocalVisionError('STORAGE');await rm(target,{recursive:true,force:true});}
  private async safeRoot(){await mkdir(this.root,{recursive:true});if((await lstat(this.root)).isSymbolicLink())throw new LocalVisionError('STORAGE');}
  async verifyInstalled(signal:AbortSignal){
    if(this.disposed)throw new LocalVisionError('CANCELLED');if(this.job)return this.snapshot();
    const generation=this.generation,previous=this.current;this.current={phase:'checking',installed:false};
    try{await this.safeRoot();await this.verifyDirectory(this.directory,signal);signal.throwIfAborted();
      if(generation===this.generation&&!this.disposed)this.current={phase:'installed',installed:true};
    }catch{if(generation===this.generation&&!this.disposed)this.current=signal.aborted?previous:{phase:'not-installed',installed:false};
      if(signal.aborted)throw new LocalVisionError('CANCELLED');}
    return this.snapshot();
  }
  private async verifyDirectory(directory:string,signal:AbortSignal){
    if((await lstat(directory)).isSymbolicLink())throw new LocalVisionError('INTEGRITY');
    for(const asset of [this.package.runtime,this.package.model,this.package.projector])
      if(!await visionFileMatches(join(directory,asset.name),asset,signal))throw new LocalVisionError('INTEGRITY');
    for(const [name,text] of Object.entries(LOCAL_VISION_LICENSES))
      if(await readFile(join(directory,name),'utf8')!==text)throw new LocalVisionError('INTEGRITY');
    if(this.internals.extract){if(!await readFile(join(directory,'runtime','llama-server.exe')).catch(()=>undefined))throw new LocalVisionError('INTEGRITY');}
    else await zipOperation(join(directory,this.package.runtime.name),join(directory,'runtime'),signal,'verify');
  }
  start(){
    if(this.disposed)throw new LocalVisionError('CANCELLED');if(this.job)throw new LocalVisionError('BUSY');if(this.current.installed)return this.snapshot();
    const id=randomUUID(),controller=new AbortController(),generation=++this.generation;
    this.current={phase:'downloading',installed:false,jobId:id,progress:{receivedBytes:0,totalBytes:this.total()}};
    const job={id,controller,done:Promise.resolve()};this.job=job;
    job.done=this.install(id,generation,controller.signal).catch(error=>{
      if(generation===this.generation&&!this.disposed){const code=error instanceof LocalVisionError?error.code:controller.signal.aborted?'CANCELLED':'DOWNLOAD_FAILED';
        this.current={phase:code==='CANCELLED'?'not-installed':'error',installed:false,error:{code,message:messages[code]}};}
    }).finally(()=>{if(this.job===job){this.job=undefined;if(this.current.phase==='cancelling'&&this.current.jobId===id)this.current={phase:'not-installed',installed:false};}});
    return this.snapshot();
  }
  cancel(id:string){if(!this.job||this.job.id!==id)throw new LocalVisionError('CONFLICT');++this.generation;this.job.controller.abort(new LocalVisionError('CANCELLED'));
    this.current={phase:'cancelling',installed:false,jobId:id};return this.snapshot();}
  private async download(asset:VisionAsset,path:string,signal:AbortSignal,progress:(received:number)=>void){
    let url=new URL(asset.url),response:Response|undefined;
    for(let hop=0;hop<6;hop++){
      if(!publicAssetURL(url))throw new LocalVisionError('DOWNLOAD_FAILED');
      response=await (this.internals.fetch??fetch)(url,{signal,credentials:'omit',redirect:'manual'});
      if(response.status<300||response.status>=400)break;
      const location=response.headers.get('location');await response.body?.cancel();if(!location)throw new LocalVisionError('DOWNLOAD_FAILED');url=new URL(location,url);response=undefined;
    }
    if(!response?.ok||!response.body){await response?.body?.cancel().catch(()=>{});throw new LocalVisionError('DOWNLOAD_FAILED');}
    const size=response.headers.get('content-length');if(size!==null&&Number(size)!==asset.bytes){
      await response.body.cancel().catch(()=>{});throw new LocalVisionError('INTEGRITY');}
    const output=await open(path,'wx',0o600),hash=createHash('sha256');let received=0;
    try{for await(const chunk of response.body){signal.throwIfAborted();received+=chunk.byteLength;if(received>asset.bytes)throw new LocalVisionError('INTEGRITY');
      hash.update(chunk);await output.writeFile(chunk);progress(received);}await output.sync();}
    finally{await output.close();}
    if(received!==asset.bytes||hash.digest('hex')!==asset.sha256)throw new LocalVisionError('INTEGRITY');signal.throwIfAborted();
  }
  private async install(id:string,generation:number,signal:AbortSignal){
    await this.safeRoot();const staging=join(this.root,`.download-${id}`);await mkdir(staging);
    const current=()=>{signal.throwIfAborted();if(this.disposed||generation!==this.generation)throw new LocalVisionError('CANCELLED');};
    try{let before=0;
      for(const asset of [this.package.runtime,this.package.model,this.package.projector]){
        await this.download(asset,join(staging,asset.name),signal,received=>{if(generation===this.generation)this.current={phase:'downloading',installed:false,jobId:id,
          progress:{receivedBytes:before+received,totalBytes:this.total()}};});before+=asset.bytes;current();
      }
      for(const [name,text] of Object.entries(LOCAL_VISION_LICENSES))await writeFile(join(staging,name),text,{flag:'wx'});
      this.current={phase:'verifying',installed:false,jobId:id,progress:{receivedBytes:this.total(),totalBytes:this.total()}};
      await (this.internals.extract??((a,b,s)=>zipOperation(a,b,s,'extract')))(join(staging,this.package.runtime.name),join(staging,'runtime'),signal);
      await this.verifyDirectory(staging,signal);current();
      // The versioned destination is never used until all verified files exist.
      const backup=join(this.root,`.previous-${id}`);let moved=false,published=false;
      try{if(await lstat(this.directory).catch(()=>undefined)){await rename(this.directory,backup);moved=true;}current();
        await rename(staging,this.directory);published=true;current();this.current={phase:'installed',installed:true};
      }catch(error){if(published)await this.removeOwned(this.directory);if(moved&&!await lstat(this.directory).catch(()=>undefined))await rename(backup,this.directory);throw error;}
      finally{if(await lstat(backup).catch(()=>undefined))await this.removeOwned(backup);}
    }finally{await this.removeOwned(staging);}
  }
  async dispose(){this.disposed=true;++this.generation;this.job?.controller.abort(new LocalVisionError('CANCELLED'));await this.job?.done;}
}
