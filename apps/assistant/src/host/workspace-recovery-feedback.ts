import type {BrowserContextPreparation,BrowserContextProvider} from './browser-context.ts';
import {sectionReadQuery} from './workspace-read-feedback.ts';
import type {BrowserPageQuery} from '../browser/page-read.ts';
import {validWorkspaceQuery,type WorkspaceQuery,type WorkspaceCurrentSource} from '../browser/workspace.ts';
import {NativeChannelError} from '../browser/native-channel.ts';
import type {ToolExecution,ToolExecutionResult} from '@deepseek-ai/dsh-tools';
import type {ContentBlock} from '@deepseek-ai/dsh-llm';

const listCall='browser_workspace（参数 {"operation":"list"}）';
const actionFields:Readonly<Record<string,{required:readonly string[];optional?:readonly string[]}>>={
  observe:{required:['operation','target_id','target_stamp']},
  click:{required:['operation','target_id','target_stamp','ref','node_id'],optional:['button','click_count']},
  drag:{required:['operation','target_id','target_stamp','ref','node_id','to_node_id']},
  fill:{required:['operation','target_id','target_stamp','ref','node_id','text']},
  scroll:{required:['operation','target_id','target_stamp','ref','direction','amount']},
};
/** Diagnostics only. The existing strict Native query validator still decides
 * admission; no field is stripped, repaired or dispatched by this helper. */
export function workspaceActionArguments(args:unknown):string|undefined{
  if(!args||typeof args!=='object'||Array.isArray(args)||!('operation'in args)||typeof args.operation!=='string')return;
  if(!Object.hasOwn(actionFields,args.operation))return;
  const visual=(args.operation==='click'||args.operation==='fill')&&('image_ref'in args||'x'in args||'y'in args);
  const spec=visual?{required:['operation','target_id','target_stamp','image_ref','x','y',...args.operation==='fill'?['text']:[]],optional:[]}:actionFields[args.operation];
  if(!spec)return;
  const record=args as Record<string,unknown>,allowed=[...spec.required,...spec.optional??[]];
  const missing=spec.required.filter(key=>record[key]===undefined);
  const extra=Object.keys(record).filter(key=>record[key]!==undefined&&!allowed.includes(key));
  return `${args.operation}${missing.length?` 缺少参数：${missing.join('、')}。`:''}${extra.length?` 不接受参数：${extra.slice(0,8).map(key=>key.slice(0,64)).join('、')}。`:''}`
    +`只接受 ${allowed.join('、')}。身份和 ref 使用真实回执；修正参数后可再次调用，不改变权限。`
    +(args.operation==='scroll'?'direction 为 up/down/left/right，amount 为 1–2000 的整数 DIP。':'');
}
const parameterHelp:Readonly<Record<string,string>>={
  open:'open 只接受 operation、url；url 使用完整 HTTP(S) 地址，不传 query、target_id 或 target_stamp。',
  list:`list 是 browser_workspace 的 operation 值，不是独立工具；调用 ${listCall}，不传 url、目标或 query。`,
  adopt_current:'adopt_current 只接受 operation；候选由本轮 Native 冻结，不自行传目标或网址。',
  read:`read 需要 operation、target_id、target_stamp，可选 query；query 使用 kind 和 offset，仅 find 需要 text、可带 headingsOnly；read 和 outline 可带 sectionIndex，outline 的 offset 为 0。contentVersion 取回执中的完整版本。目标身份取真实回执或通过 ${listCall} 获取。`,
  navigate:`navigate 需要 operation、target_id、target_stamp、完整 HTTP(S) url，不传 query。目标身份取真实回执或通过 ${listCall} 获取。`,
  show:'show 需要 operation、target_id、target_stamp，不传 url 或 query；只用于用户明确要求切到该标签时。',
};
/** This also covers SDK schema failures before execute. Append only field
 * guidance; the original error, policy text, flags and metadata remain SDK-owned. */
export function workspaceArgumentFeedback(exec:Pick<Readonly<ToolExecution>,'arguments'>&Partial<Pick<Readonly<ToolExecution>,'name'>>,result:Readonly<ToolExecutionResult>):ContentBlock[]|undefined {
  if(!result.isError||result.error.info?.code!=='INVALID_ARGS')return;
  const args=exec.arguments;
  if(!args||typeof args!=='object'||Array.isArray(args)||!('operation' in args))return;
  const operation=args.operation;
  if(typeof operation!=='string')return;
  const help=exec.name==='browser_workspace_action'?workspaceActionArguments(args)
    :Object.hasOwn(parameterHelp,operation)?parameterHelp[operation]:undefined;if(!help)return;
  return [...result.content,{type:'text',text:'\n参数结构：'+help}];
}

/** Add bounded recovery guidance, preserving the Native error type, code and
 * delivery facts. No input is retried and no refused/unknown effect is inferred. */
export function workspaceFailureFeedback(error:unknown,operation:string,query?:Extract<WorkspaceQuery,{operation:'read'}>['query']):unknown {
  if(!(error instanceof NativeChannelError))return error;
  const hint=operation==='read' && query?.kind==='read' && query.sectionIndex!==undefined
      && error.code==='protocol-error' && error.delivery==='refused'
    ? `未读到章节 ${query.sectionIndex}，全文字节偏移 ${query.offset}。章节位置可能已变化，或参数不匹配。可用 find 或 outline 重新定位，核对标题后取该节最新的 readQuery。`
    :error.code==='no-current-page' && ['read','observe'].includes(operation)
    ? '没有可供本次观察的文档。页面内容和正文长度均未知。'
    // Native also rejects a never-bound candidate here. Only a comparison
    // with a fresh observation can establish that the document changed.
    :error.code==='stale-document'
    ? `先调用 ${listCall} 核对当前 target_id 和 target_stamp，再决定读取或重新观察；不要重放结果未知的网页输入。`
    :error.code==='scope-mismatch'
      ? `该目标不在本请求的可用范围。先调用 ${listCall} 核对本会话工作页，不改绑其他会话或拿另一个用户页面冒充目标。`
      :operation==='read'&&['unsupported-page','page-loading'].includes(error.code)
        ? `本次未取得可读正文。先调用 ${listCall} 核对网址和 documentId；状态未改变时不要反复读取同一不可用页。这不代表其他工具关闭，按本步目录和用户目标选择下一步。`
        :undefined;
  if(!hint)return error;
  const projected=new NativeChannelError(error.code,error.delivery);
  projected.message=error.message+'\n'+hint;projected.cause=error;
  return projected;
}

export function canInspectReadFailure(error: NativeChannelError): boolean {
  return error.code==='stale-document' || error.code==='no-current-page';
}

type WorkspaceInspector=Pick<BrowserContextProvider,'workspaceControl'|'workspace'>;

/** The frozen page supplies identity only. It is not evidence of pixels,
 * an active binding, or permission to act without a Native check. */
export function candidateViewport(source:WorkspaceCurrentSource|undefined){
  if(source?.status!=='ready'||!source.page.documentId||source.page.browserErrorPage)return;
  return {targetId:source.page.targetId,pixels:'not-included',
    entryIfUnbound:{tool:'browser_workspace',arguments:{operation:'adopt_current'}},
    captureAfterBinding:'browser_workspace_screenshot'} as const;
}

async function inspectCandidates(provider:WorkspaceInspector,request:BrowserContextPreparation,
  targetId:string,current:()=>boolean){
  const epoch=request.workspaceControlEpoch;
  if(!epoch||!provider.workspaceControl||!provider.workspace||request.signal.aborted||!current())return;
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(500)]);
  const bounded={...request,signal};
  const owns=async()=>{
    if(signal.aborted||!current())return false;
    const state=await provider.workspaceControl?.(bounded);
    return state?.phase==='assistant'&&state.epoch===epoch&&!signal.aborted&&current();
  };
  try{
    if(!await owns())return;
    const list=await provider.workspace(bounded,{operation:'list'});
    if(list.operation!=='list')return;
    const pages=list.pages.filter(page=>page.targetId===targetId);
    if(pages.length>1)return;
    return {page:pages[0],empty:list.pages.length===0,owns,bounded};
  }catch{return;}
}

// A rejected navigation may target the frozen tab before it has ever been
// associated. Check membership under the same lease without replaying any input.
export async function navigationFailureFeedback(error:NativeChannelError,
  provider:WorkspaceInspector&Pick<BrowserContextProvider,'workspaceAvailable'>,request:BrowserContextPreparation,
  query:Extract<WorkspaceQuery,{operation:'navigate'}>,source:WorkspaceCurrentSource|undefined,current:()=>boolean){
  const fallback=()=>workspaceFailureFeedback(error,query.operation) as NativeChannelError;
  if(error.code!=='stale-document'||error.delivery!=='refused'||source?.status!=='ready'||
      source.page.targetStamp!==query.targetStamp)return fallback();
  const route=candidateViewport(source);
  if(!route||route.targetId!==query.targetId)return fallback();
  const active=()=>current()&&provider.workspaceAvailable?.(request.sessionId,request.requestId)===true;
  const target=await inspectCandidates(provider,request,query.targetId,active);
  if(!target?.empty||!await target.owns().catch(()=>false))return fallback();
  const result=new NativeChannelError(error.code,error.delivery);
  result.cause=error;
  result.message=error.message+'\n'+JSON.stringify({operation:query.operation,outcome:'unknown',
    workspaceList:{pages:[],currentCandidate:{targetId:route.targetId,entryIfUnbound:route.entryIfUnbound}}});
  return result;
}

export async function inspectTarget(provider:WorkspaceInspector,request:BrowserContextPreparation,
  targetId:string,current:()=>boolean){
  const inspected=await inspectCandidates(provider,request,targetId,current);
  if(inspected?.page)return {...inspected,page:inspected.page};
}

/** Keep Source denial intact. Only offer an independent, still-authorized lookup.
 * Never send the search text to the browser or return another tab's metadata. */
export async function workspaceFindAlternative(provider:WorkspaceInspector&Pick<BrowserContextProvider,'workspaceAvailable'>,
  request:BrowserContextPreparation,targetId:string,query:BrowserPageQuery,current:()=>boolean){
  if(query.kind!=='find'||query.offset!==0||query.contentVersion!==undefined||!query.text?.trim()
      ||Buffer.byteLength(query.text,'utf8')>200)return;
  const active=()=>current()&&provider.workspaceAvailable?.(request.sessionId,request.requestId)===true;
  try{
    const target=await inspectTarget(provider,request,targetId,active);
    if(!target?.page.documentId||target.page.browserErrorPage||!await target.owns())return;
    const targetStamp=target.page.targetStamp;
    if(!validWorkspaceQuery({operation:'read',targetId,targetStamp,query}))return;
    return {readCompleted:false,alternative:{tool:'browser_workspace',
      arguments:{operation:'read',target_id:targetId,target_stamp:targetStamp,query}}};
  }catch{return;}
}

// Attach only the same target's current state under the same lease. Neither the original
// query nor any browser input is retried. Preserve the original read failure.
export async function staleReadFeedback(error:NativeChannelError,
  provider:WorkspaceInspector&Pick<BrowserContextProvider,'workspaceAvailable'>,request:BrowserContextPreparation,
  query:Extract<WorkspaceQuery,{operation:'read'}>|{operation:'screenshot';targetId:string;targetStamp:string;
    currentSource?:WorkspaceCurrentSource},current:()=>boolean):Promise<NativeChannelError>{
  const fallback=()=>query.operation==='screenshot'?error:workspaceFailureFeedback(error,'read') as NativeChannelError;
  const inspect=query.operation==='screenshot'
    ? error.delivery==='refused' && (error.code==='stale-document'||error.code==='scope-mismatch')
    : canInspectReadFailure(error);
  if(!inspect||!provider.workspace)return fallback();
  const target=await inspectCandidates(provider,request,query.targetId,current);
  if(!target)return fallback();
  const {page,owns,bounded}=target;
  try{
    // A frozen candidate is not a workspace binding. Only report the available
    // transition. Native still validates the original document on explicit adoption.
    if(!page){
      if(query.operation!=='screenshot'||error.code!=='scope-mismatch'||query.currentSource?.status!=='ready')return fallback();
      const route=candidateViewport(query.currentSource);
      if(!route||route.targetId!==query.targetId||query.currentSource.page.targetStamp!==query.targetStamp||
        !await owns()||
        !provider.workspaceAvailable?.(request.sessionId,request.requestId))return fallback();
      const result=new NativeChannelError(error.code,error.delivery);
      result.cause=error;
      result.message=error.message+'\n'+JSON.stringify({screenshotCaptured:false,visibleContent:'unknown',
        targetScope:'current-candidate',alternative:route.entryIfUnbound});
      return result;
    }
    if(query.operation==='screenshot'){
      // A single-page app may replace a video without replacing its document.
      // A refusal alone does not prove a move. Never retry or transfer refs.
      if(page.targetStamp===query.targetStamp||!page.documentId||page.browserErrorPage||!await owns())return fallback();
      const result=new NativeChannelError(error.code,error.delivery);
      result.cause=error;
      result.message=error.message+'\n'+JSON.stringify({screenshotCaptured:false,targetChanged:true,
        target_id:page.targetId,target_stamp:page.targetStamp,documentId:page.documentId,url:page.url});
      return result;
    }
    // Chromium error documents have no readable documentId. Preserve the
    // refusal, never include redirect parameters or invent an HTTP failure.
    const failed=page.browserErrorPage===true && page.documentId===null;
    const changed=error.code==='stale-document' && page.documentId && page.targetStamp!==query.targetStamp;
    // The tab stamp identifies a target, not the bytes a cursor refers to.
    // Compare a fresh outline under the same lease and the original deadline.
    const cursor=query.query;
    if(error.code==='stale-document' && error.delivery==='refused' && cursor.kind==='read' &&
        cursor.contentVersion && page.documentId && page.targetStamp===query.targetStamp && !page.browserErrorPage){
      if(!await owns())return fallback();
      const first=cursor.sectionIndex===undefined ? undefined : Math.max(0,cursor.sectionIndex-1);
      const outline=await provider.workspace(bounded,{operation:'read',targetId:query.targetId,targetStamp:query.targetStamp,
        query:{kind:'outline',offset:0,...(first ? {sectionIndex:first} : {})}});
      if(outline.operation!=='read'||outline.sourceId!==query.targetId||outline.documentId!==page.documentId||
          !await owns())return fallback();
      const {contentVersion,sections}=outline.view;
      if(contentVersion===cursor.contentVersion||!/^[a-f0-9]{64}$/.test(contentVersion))return fallback();
      const distance=(section:typeof sections[number])=>Math.abs(section.start-cursor.offset);
      const nearby=sections.filter(s=>s.start<s.availableEnd)
        .sort((a,b)=>distance(a)-distance(b)).slice(0,3)
        .map(s=>({title:s.title,titleTruncated:s.titleTruncated,readQuery:sectionReadQuery(s,contentVersion)}));
      const result=new NativeChannelError(error.code,error.delivery);
      result.cause=error;
      result.message=error.message+'\n'+JSON.stringify({readCompleted:false,locatorStatus:'stale',
        target_id:page.targetId,target_stamp:page.targetStamp,documentId:page.documentId,
        contentVersionMatched:false,sections:nearby});
      return result;
    }
    if((!failed&&!changed)||!await owns())return fallback();
    const result=new NativeChannelError(error.code,error.delivery);
    result.cause=error;
    if(failed){
      result.message=error.message+'\nlist 已核对原工作页，当前为浏览器错误页，无可读文档。未取得网站正文，长度未知。\n'+JSON.stringify({
        target_id:page.targetId,target_stamp:page.targetStamp,documentId:null,browserErrorPage:true,
        ...(page.httpStatus===undefined?{}:{httpStatus:page.httpStatus})});
      return result;
    }
    result.message=error.message+'\n本次未读到正文。list 已核对原工作页，当前身份为 '+JSON.stringify({
      target_id:page.targetId,target_stamp:page.targetStamp,documentId:page.documentId,url:page.url});
    return result;
  }catch{return fallback();}
}
