import { registerConditionalTool } from './tool-step.ts';
import type {Context} from '@deepseek-ai/cordis';
import {defineTool,type ToolRunContext} from '@deepseek-ai/dsh-tools';
import {AttachmentId,type ImageAttachmentRef} from '@deepseek-ai/dsh-attachment';
import {browserSourceReferences,type BrowserTurnPayload} from '../browser/turn-context.ts';
import type {BrowserContextPreparation,BrowserContextProvider} from './browser-context.ts';
import type {BrowserDocument} from '../browser/context.ts';

interface CapturedScreenshot {
  readonly manifest:{readonly document:BrowserDocument;readonly capturedAt:string;readonly sha256:string};
  readonly data:Uint8Array;validate():Promise<void>;release():Promise<void>;
}
type ScreenshotPublication={sourceId:string;documentId:string;url:string;capturedAt:string}&(
  {kind:'image';image:ImageAttachmentRef}|{kind:'local-observation';visualObservation:{text:string;packageId:string;elapsedMs:number;screenshotAttachmentId:string;captureSha256:string}});

// DSH's output schema represents variant fields as optional. Never project
// an incomplete local observation into a tool result or a durable receipt.
export function localObservation(value: {visualObservation?: Extract<ScreenshotPublication,{kind:'local-observation'}>['visualObservation']}) {
  if (!value.visualObservation) throw Error('Missing local observation');
  return value.visualObservation;
}

/** Shared image publication only. Callers retain their independent Native authority. */
export async function publishScreenshot(ctx:Context,exec:Pick<ToolRunContext,'agent'|'signal'>,options:{
  sourceId:string;documentId?:string;question?:string;name?:string;
  check(signal:AbortSignal):void;capture(signal:AbortSignal):Promise<CapturedScreenshot>;
}):Promise<ScreenshotPublication>{
  const agent=exec.agent;if(!agent)throw Error('当前模型图片服务不可用。');
  let active=exec.signal;
  const check=()=>{active.throwIfAborted();options.check(active);};check();
  // Route follows the accepted official header, never the current UI menu.
  const route=agent.session.requestHeader()?.config;
  const model=route?.model??agent.options.model,modelProvider=route?.provider??agent.options.provider;
  const attachments=ctx.get('attachments'),llm=ctx.get('llm');
  if(!attachments||!llm||!model||!modelProvider)throw Error('当前模型图片服务不可用。');
  const info=await llm.resolveModelInfo(modelProvider,model,exec.signal);check();
  const acceptsImage=info.inputModalities?.includes('image')===true,local=ctx.get('localVision');
  if(!acceptsImage)active=AbortSignal.any([exec.signal,AbortSignal.timeout(90_000)]);
  if(!acceptsImage&&!(await local?.ready(active)))throw Error('当前模型不支持图片输入，且本地视觉辅助尚未开启或可用；尚未截取网页画面，可以使用已有网页文字继续判断。');
  check();
  const capture=await options.capture(active);
  let validateAux=()=>{};
  const result = await (async (): Promise<ScreenshotPublication> => {
    check();await capture.validate();
    const image=await attachments.saveImage({data:capture.data,mediaType:'image/png',name:options.name??'网页视口.png'});
    check();await capture.validate();check();
    const provenance={sourceId:options.sourceId,documentId:options.documentId??capture.manifest.document.documentId,
      url:capture.manifest.document.url,capturedAt:capture.manifest.capturedAt};
    if(acceptsImage)return {...provenance,kind:'image',image};
    const observation=await local!.observe({image,goal:options.question??'描述当前网页中可见的主要内容和遮挡情况。',signal:active});
    validateAux=observation.validate;validateAux();check();await capture.validate();check();
    return {...provenance,kind:'local-observation',visualObservation:{text:observation.text,packageId:observation.packageId,
      elapsedMs:observation.elapsedMs,screenshotAttachmentId:image.attachmentId,captureSha256:capture.manifest.sha256}};
  })().finally(() => capture.release());
  // Cleanup is asynchronous; no result may publish across a scope/auxiliary change.
  await capture.validate();check();validateAux();
  return result;
}

/** DSH persists the image and owns the next model step; Native only owns the read. */
export function installScreenshotTool(ctx:Context,provider:BrowserContextProvider,current:()=>BrowserTurnPayload,claimed:()=>string|undefined):void{
  if(!provider.screenshot||!provider.screenshotAvailable)return;
  registerConditionalTool(ctx, defineTool({
    name:'browser_screenshot',
    description:'查看已共享、当前可见网页的视口画面。主模型支持图片时返回真实图片；不支持时，仅在用户已开启本地视觉辅助后返回辅助模型的画面描述。正文或节点不能说明可见状态时可按需使用。只含网页可见像素（包括可见输入值），不含浏览器工具栏或其他标签；不会切页、点击，也不证明上一步操作完成。',
    parameters:{source_id:{type:'string',required:true,description:'当前共享网页的真实来源ID。'},
      question:{type:'string',description:'希望从当前画面确认的问题；可省略，最多2000个字符。'}},
    output:{schema:{type:'object',additionalProperties:false,properties:{
      sourceId:{type:'string',required:true},documentId:{type:'string',required:true},url:{type:'string',required:true},capturedAt:{type:'string',required:true},
      kind:{type:'string',enum:['image','local-observation'],required:true},
      image:{type:'object',additionalProperties:false,properties:{
        attachmentId:{type:'string',required:true},mediaType:{type:'string',enum:['image/png','image/jpeg','image/webp','image/gif'],required:true},
        bytes:{type:'integer',required:true},width:{type:'integer',required:true},height:{type:'integer',required:true},name:{type:'string'},
        originalDimensions:{type:'object',additionalProperties:false,properties:{width:{type:'integer',required:true},height:{type:'integer',required:true}}},
      }},
      visualObservation:{type:'object',additionalProperties:false,properties:{
        text:{type:'string',required:true},packageId:{type:'string',required:true},elapsedMs:{type:'integer',required:true},
        screenshotAttachmentId:{type:'string',required:true},captureSha256:{type:'string',required:true},
      }},
    }},render:(_args,value)=>value.kind==='local-observation'?[
      {type:'text' as const,text:JSON.stringify({sourceId:value.sourceId,documentId:value.documentId,url:value.url,capturedAt:value.capturedAt,
        kind:value.kind,interpretation:'本地视觉辅助模型的描述，可能有误，不是网页操作回执或可下载图片。',visualObservation:{text:localObservation(value).text}})},
    ]:[
      {type:'text' as const,text:JSON.stringify({sourceId:value.sourceId,documentId:value.documentId,url:value.url,capturedAt:value.capturedAt,
        image:{width:value.image!.width,height:value.image!.height,...value.image!.originalDimensions?{originalDimensions:value.image!.originalDimensions}:{}}})},
      {type:'image' as const,attachment:{...value.image!,attachmentId:AttachmentId(value.image!.attachmentId)}},
    ],presentationMeta:(_args,value)=>value.kind==='local-observation'?{
      kind:'aegis-source-screenshot-result',version:1,receipt:{sourceId:value.sourceId,documentId:value.documentId,
        url:value.url,capturedAt:value.capturedAt,kind:value.kind,visualObservation:{...localObservation(value)}},
    }:null},
    isConcurrencySafe:()=>false,
    execute:async(args,exec)=>{
      const scope=current(),id=claimed(),agent=exec.agent;
      if(args.question!==undefined&&(args.question.length>2000||!args.question.trim()))throw Error('请提供简短的画面问题，最多2000个字符。');
      exec.signal.throwIfAborted();
      const source=browserSourceReferences(scope).find(source=>source.id===args.source_id);
      if(!agent||!id||scope.requestId!==id||!source||!scope.capabilities.screenshot)throw Error('当前来源没有网页截图读取权限。');
      const request:BrowserContextPreparation={sessionId:agent.id,requestId:id as BrowserContextPreparation['requestId'],signal:exec.signal};
      return publishScreenshot(ctx,exec,{sourceId:source.id,documentId:source.documentId,question:args.question,
        check:signal=>{signal.throwIfAborted();if(current()!==scope||claimed()!==id||!provider.screenshotAvailable!(request))throw Error('网页截图读取范围已变化。');},
        capture:signal=>provider.screenshot!({...request,signal,sourceId:source.id,documentId:source.documentId})});
    },
  }),{when:({agent,signal})=>{const id=claimed();return !!id&&provider.screenshotAvailable!({sessionId:agent.id,requestId:id as BrowserContextPreparation['requestId'],signal});}});
}
