import type {Context} from '@deepseek-ai/cordis';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {AttachmentId} from '@deepseek-ai/dsh-attachment';
import type {BrowserTurnPayload} from '../browser/turn-context.ts';
import type {BrowserContextProvider,BrowserContextPreparation} from './browser-context.ts';
import {workspaceScreenshotIdentity} from '../browser/workspace-screenshot.ts';
import {publishScreenshot} from './screenshot-tool.ts';

/** Model pixels of one live owned page. No Actor control, activation or Source grant. */
export function installWorkspaceScreenshotTool(ctx:Context,provider:BrowserContextProvider,current:()=>BrowserTurnPayload,claimed:()=>string|undefined):void{
  if(!provider.workspaceScreenshot||!provider.workspaceScreenshotAvailable)return;
  const available=(sid:string)=>{const rid=claimed();return !!rid&&provider.workspaceScreenshotAvailable!(sid,rid)===true;};
  ctx.tools.register(defineTool({name:'browser_workspace_screenshot',
    description:'查看本会话自有工作页当前视口的真实画面，可在后台截图，不切换用户标签，不获取网页输入控制。target_id和target_stamp使用本次真实list/read/observe回执。支持图片的当前主模型直接收到图片；只有用户已开启本地视觉辅助时才为文字模型提供辅助观察。画面只证明截图时可见内容，不证明菜单已出现、之前操作完成或任务成功，也不产生可点击节点；后续输入仍需重新observe。',
    parameters:{target_id:{type:'string',required:true},target_stamp:{type:'string',required:true},
      question:{type:'string',description:'想核实的画面问题，可省略，最多2000字符。'}},
    output:{schema:{type:'object',additionalProperties:false,properties:{
      operation:{type:'string',enum:['screenshot'],required:true},targetId:{type:'string',required:true},targetStamp:{type:'string',required:true},
      sourceId:{type:'string',required:true},documentId:{type:'string',required:true},url:{type:'string',required:true},capturedAt:{type:'string',required:true},
      kind:{type:'string',enum:['image','local-observation'],required:true},
      image:{type:'object',additionalProperties:false,properties:{attachmentId:{type:'string',required:true},
        mediaType:{type:'string',enum:['image/png','image/jpeg','image/webp','image/gif'],required:true},bytes:{type:'integer',required:true},
        width:{type:'integer',required:true},height:{type:'integer',required:true},name:{type:'string'},
        originalDimensions:{type:'object',additionalProperties:false,properties:{width:{type:'integer',required:true},height:{type:'integer',required:true}}}}},
      visualObservation:{type:'object',additionalProperties:false,properties:{text:{type:'string',required:true},packageId:{type:'string',required:true},
        elapsedMs:{type:'integer',required:true},screenshotAttachmentId:{type:'string',required:true},captureSha256:{type:'string',required:true}}},
    }},render:(_args,value)=>{
      const base={operation:value.operation,targetId:value.targetId,targetStamp:value.targetStamp,sourceId:value.sourceId,
        documentId:value.documentId,url:value.url,capturedAt:value.capturedAt,kind:value.kind};
      return value.kind==='local-observation'
        ?[{type:'text' as const,text:JSON.stringify({...base,interpretation:'本地视觉辅助描述可能有误，不是网页操作回执。',visualObservation:value.visualObservation})}]
        :[{type:'text' as const,text:JSON.stringify({...base,image:{width:value.image!.width,height:value.image!.height,
          ...value.image!.originalDimensions?{originalDimensions:value.image!.originalDimensions}:{}}})},
          {type:'image' as const,attachment:{...value.image!,attachmentId:AttachmentId(value.image!.attachmentId)}}];
    }},isConcurrencySafe:()=>false,
    execute:async(args,exec)=>{
      const scope=current(),rid=claimed(),agent=exec.agent;exec.signal.throwIfAborted();
      if(!agent||!rid||scope.requestId!==rid||!available(agent.id))throw Error('当前工作页截图不可用。');
      if(Object.keys(args).some(key=>!['target_id','target_stamp','question'].includes(key))
        ||!workspaceScreenshotIdentity(args.target_id)||!workspaceScreenshotIdentity(args.target_stamp)
        ||args.question!==undefined&&(!args.question.trim()||args.question.length>2000))throw Error('工作页截图参数无效。');
      const request:BrowserContextPreparation={sessionId:agent.id,requestId:rid as BrowserContextPreparation['requestId'],signal:exec.signal};
      const result=await publishScreenshot(ctx,exec,{sourceId:args.target_id,question:args.question,name:'工作页视口.png',
        check:signal=>{signal.throwIfAborted();if(current()!==scope||claimed()!==rid||!available(agent.id))throw Error('工作页截图范围已变化。');},
        capture:signal=>provider.workspaceScreenshot!({...request,signal,targetId:args.target_id,targetStamp:args.target_stamp})});
      return {...result,operation:'screenshot' as const,targetId:args.target_id,targetStamp:args.target_stamp};
    },
  }),{when:({agent})=>available(agent.id)});
}
