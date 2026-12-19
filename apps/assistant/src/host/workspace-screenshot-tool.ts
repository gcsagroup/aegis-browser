import { registerConditionalTool } from './tool-step.ts';
import type {Context} from '@deepseek-ai/cordis';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {AttachmentId} from '@deepseek-ai/dsh-attachment';
import type {BrowserTurnPayload} from '../browser/turn-context.ts';
import type {BrowserContextProvider,BrowserContextPreparation} from './browser-context.ts';
import {workspaceScreenshotIdentity} from '../browser/workspace-screenshot.ts';
import {NativeChannelError} from '../browser/native-channel.ts';
import {staleReadFeedback} from './workspace-recovery-feedback.ts';
import {forget,remember,type Frame,type Source} from '../browser/workpage-cu.ts';
import {observeWorkspaceTarget} from './workspace-action-feedback.ts';
import {localObservation,publishScreenshot} from './screenshot-tool.ts';

/** Model pixels of one live owned page. No Actor control, activation or Source grant. */
export function installWorkspaceScreenshotTool(ctx:Context,provider:BrowserContextProvider,current:()=>BrowserTurnPayload,claimed:()=>string|undefined,
  controlEpoch:()=>string|undefined=()=>undefined):void{
  if(!provider.workspaceScreenshot||!provider.workspaceScreenshotAvailable)return;
  const available=(sid:string)=>{const rid=claimed();return !!rid&&provider.workspaceScreenshotAvailable!(sid,rid)===true;};
  registerConditionalTool(ctx, defineTool({name:'browser_workspace_screenshot',
    description:'查看本会话自有工作页当前视口的真实画面，可在后台截图，不切换用户标签，不获取网页输入控制。target_id和target_stamp使用本次真实list/read/observe回执。支持图片的当前主模型直接收到图片；只有用户已开启本地视觉辅助时才为文字模型提供辅助观察。画面只证明截图时可见内容，不证明菜单已出现、之前操作完成或任务成功，需要按图操作时传 for_input，若返回 imageRef 可按图点击、填写或移动指针。',
    parameters:{target_id:{type:'string',required:true},target_stamp:{type:'string',required:true},
      for_input:{type:'boolean',description:'需要看图点击时使用，尝试在同次截图中定位可见目标。'},
      question:{type:'string',description:'想核实的画面问题，可省略，最多2000字符。'}},
    output:{schema:{type:'object',additionalProperties:false,properties:{
      operation:{type:'string',enum:['screenshot'],required:true},targetId:{type:'string',required:true},targetStamp:{type:'string',required:true},
      sourceId:{type:'string',required:true},documentId:{type:'string',required:true},url:{type:'string',required:true},capturedAt:{type:'string',required:true},
      imageRef:{type:'string'},visualHints:{type:'array',items:{type:'object',additionalProperties:false,properties:{
        observedNodeId:{type:'number',required:true},boxPercentLTRB:{type:'array',items:{type:'number'},required:true}}}},
      kind:{type:'string',enum:['image','local-observation'],required:true},
      image:{type:'object',additionalProperties:false,properties:{attachmentId:{type:'string',required:true},
        mediaType:{type:'string',enum:['image/png','image/jpeg','image/webp','image/gif'],required:true},bytes:{type:'integer',required:true},
        width:{type:'integer',required:true},height:{type:'integer',required:true},name:{type:'string'},
        originalDimensions:{type:'object',additionalProperties:false,properties:{width:{type:'integer',required:true},height:{type:'integer',required:true}}}}},
      visualObservation:{type:'object',additionalProperties:false,properties:{text:{type:'string',required:true},packageId:{type:'string',required:true},
        elapsedMs:{type:'integer',required:true},screenshotAttachmentId:{type:'string',required:true},captureSha256:{type:'string',required:true}}},
    }},render:(args,value)=>{
      const base={operation:value.operation,targetId:value.targetId,targetStamp:value.targetStamp,sourceId:value.sourceId,
        documentId:value.documentId,url:value.url,capturedAt:value.capturedAt,kind:value.kind,...value.imageRef?{imageRef:value.imageRef}:
          args.for_input?{visualClick:'unavailable'}:{},...value.visualHints?{visualHints:value.visualHints}:{}};
      return value.kind==='local-observation'
        ?[{type:'text' as const,text:JSON.stringify({...base,interpretation:'本地视觉辅助描述可能有误，不是网页操作回执或可下载图片。',visualObservation:{text:localObservation(value).text}})}]
        :[{type:'text' as const,text:JSON.stringify({...base,image:{width:value.image!.width,height:value.image!.height,
          ...value.image!.originalDimensions?{originalDimensions:value.image!.originalDimensions}:{}}})},
          {type:'image' as const,attachment:{...value.image!,attachmentId:AttachmentId(value.image!.attachmentId)}}];
    },presentationMeta:(_args,value)=>value.kind==='local-observation'?{
      kind:'aegis-workspace-screenshot-result',version:1,receipt:{operation:value.operation,targetId:value.targetId,targetStamp:value.targetStamp,
        sourceId:value.sourceId,documentId:value.documentId,url:value.url,capturedAt:value.capturedAt,kind:value.kind,
        visualObservation:{...localObservation(value)}},
    }:null},isConcurrencySafe:()=>false,
    execute:async(args,exec)=>{
      const scope=current(),rid=claimed(),agent=exec.agent;exec.signal.throwIfAborted();
      if(!agent||!rid||scope.requestId!==rid||!available(agent.id))throw Error('当前工作页截图不可用。');
      if(Object.keys(args).some(key=>!['target_id','target_stamp','question','for_input'].includes(key)))
        throw Error('工作页截图仅接受 target_id、target_stamp 和可选 question、for_input；请移除其他字段。本次未申请截图，可修正参数后重试。');
      if(!workspaceScreenshotIdentity(args.target_id)||!workspaceScreenshotIdentity(args.target_stamp)
        ||args.question!==undefined&&(!args.question.trim()||args.question.length>2000))throw Error('工作页截图参数无效。');
      const epoch=controlEpoch();
      const request:BrowserContextPreparation={sessionId:agent.id,requestId:rid as BrowserContextPreparation['requestId'],signal:exec.signal};
      let hints:import('../browser/workspace-screenshot.ts').WorkspaceViewportCapture['visualHints'];
      forget(scope);
      let cuFrame:Frame|undefined,cuSource:Source|undefined;
      if(args.for_input&&epoch&&provider.workspaceActionsAvailable?.(agent.id,rid)){
        const active=()=>current()===scope&&claimed()===rid&&controlEpoch()===epoch&&available(agent.id);
        const {nextObservation:obs}=await observeWorkspaceTarget(provider,{...request,workspaceControlEpoch:epoch},args.target_id,active);
        if(obs?.targetStamp===args.target_stamp&&obs.action.ref&&active()){
          const ids=obs.action.nodes.filter(n=>n.in_viewport===true&&!n.is_disabled&&!n.is_sensitive_control&&
            Number.isSafeInteger(n.node_id)&&Number(n.node_id)>0&&n.openTarget===undefined&&n.clickPopup===undefined&&
            (n.form_control_type===1||n.click_target_node_id===n.node_id||(n.kind===9&&n.click_target_node_id===undefined))).sort((a,b)=>Number(b.form_control_type===1)-Number(a.form_control_type===1)).map(n=>Number(n.node_id));
          cuSource={ids:[...new Set(ids)].slice(0,64),ref:obs.action.ref,documentId:obs.action.documentId,url:obs.action.url};
        }
      }
      const result=await publishScreenshot(ctx,exec,{sourceId:args.target_id,question:args.question,name:'工作页视口.png',
        check:signal=>{signal.throwIfAborted();if(current()!==scope||claimed()!==rid||!available(agent.id))throw Error('工作页截图范围已变化。');},
        capture:async signal=>{
          const target={targetId:args.target_id,targetStamp:args.target_stamp};
          if(!provider.workspaceScreenshot)throw new NativeChannelError('unavailable','not-dispatched');
          try{const captured=await provider.workspaceScreenshot({...request,signal,...target,cuSource,workspaceControlEpoch:epoch});
            hints=captured.visualHints;cuFrame=captured.cuFrame;
            return captured;}
          catch(error){
            signal.throwIfAborted();
            if(!(error instanceof NativeChannelError))throw error;
            const feedback=await staleReadFeedback(error,provider,{...request,signal,workspaceControlEpoch:epoch},
              {operation:'screenshot',...target,...scope.workspaceCurrentSource?{currentSource:scope.workspaceCurrentSource}:{}},
              ()=>current()===scope&&claimed()===rid&&controlEpoch()===epoch&&available(agent.id));
            signal.throwIfAborted();
            throw feedback;
          }
        }});
      const imageRef=result.kind==='image'&&cuFrame&&cuSource&&epoch&&epoch===controlEpoch()&&current()===scope&&
        claimed()===rid&&result.documentId===cuSource.documentId?
        remember(scope,{rid,session:agent.id,epoch,target:args.target_id,stamp:args.target_stamp},cuFrame,cuSource.ref,cuSource):undefined;
      return {...result,...imageRef?{imageRef}:{},...hints?.length&&epoch&&epoch===controlEpoch()?{visualHints:hints}:{},operation:'screenshot' as const,targetId:args.target_id,targetStamp:args.target_stamp};
    },
  }),{when:({agent})=>available(agent.id)});
}
