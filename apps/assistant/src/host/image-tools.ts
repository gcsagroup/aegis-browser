import { registerConditionalTool } from './tool-step.ts';
import type {Context} from '@deepseek-ai/cordis';
import type {ImageAttachmentRef} from '@deepseek-ai/dsh-attachment';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {imageAdmissionObservations,imageKey,prepareImageAdmission,retainedSessionImages} from './image-admission.ts';

/** Explicit, read-only access to images already retained by this session.
 * DSH owns tool calls/results, Stop and retries; this adds no execution loop. */
export function installImageTools(ctx:Context){
  ctx.on('agent/created',({agent})=>{
    let proposed:{turn:number;hasImages:boolean}|undefined;
    agent.ctx.on('agent/inbox/claimed',({message,turn})=>{
      if(proposed?.turn!==turn)proposed={turn,hasImages:false};
      proposed.hasImages ||= message.content.some(block=>block.type==='image'&&(!('offloaded'in block)||block.offloaded!==true));
    });
    const available=()=>{
      if(retainedSessionImages(agent).size)return true;
      const boundary=agent.session.snapshotEvents().findLast(event=>event.type==='turn/start'||event.type==='turn/end');
      return proposed?.hasImages===true&&boundary?.type==='turn/start'&&boundary.data.turn===proposed.turn;
    };
    registerConditionalTool(agent.ctx, defineTool({name:'read_image',
      description:'按需查看本会话已经提供的图片或历史截图。list列出当前仍保留的图片完整image_id和尺寸，不做视觉推理；占位文字的短hash不是完整ID。observe使用list中的精确image_id和question回答图片细节；不读取其他会话、文件路径或URL。主模型支持图片时返回原图，否则仅在用户已开启本地视觉辅助时返回有损观察，可能较慢或有误。历史截图不是当前网页的新观察，不表示已点击或完成网页操作。',
      parameters:{operation:{type:'string',enum:['list','observe'],required:true},image_id:{type:'string'},question:{type:'string'},offset:{type:'integer'}},
      output:{schema:{type:'object',additionalProperties:false,properties:{result:{type:'string',required:true},image:{type:'object',additionalProperties:false,properties:{
        attachmentId:{type:'string',required:true},mediaType:{type:'string',enum:['image/png','image/jpeg','image/webp','image/gif'],required:true},
        bytes:{type:'integer',required:true},width:{type:'integer',required:true},height:{type:'integer',required:true},
      }}}},render:(_args,value)=>{
        const output=value as {result:string;image?:ImageAttachmentRef};
        return [{type:'text',text:output.result},...output.image?[{type:'image' as const,attachment:output.image}]:[]];
      }},
      execute:async(args,exec)=>{
        exec.signal.throwIfAborted();
        if(args.operation==='list'){
          const all=[...retainedSessionImages(agent).values()],offset=args.offset??0;
          if(args.image_id!==undefined||args.question!==undefined||!Number.isSafeInteger(offset)||offset<0||offset>all.length)throw Error('图片列表参数无效。');
          return {result:JSON.stringify({status:'listed',images:all.slice(offset,offset+20).map(image=>({image_id:image.attachmentId,mediaType:image.mediaType,width:image.width,height:image.height})),next_offset:offset+20<all.length?offset+20:null})};
        }
        if(args.offset!==undefined||typeof args.image_id!=='string'||!args.image_id||args.image_id.length>256
          ||typeof args.question!=='string'||!args.question.trim()||args.question.length>2000)throw Error('请使用完整的图片ID和不超过2000字的观察问题。');
        // A full digest identifies the same attachment. Only the live session grants access.
        const id=/^[a-f0-9]{64}$/.test(args.image_id)?'sha256:'+args.image_id:args.image_id;
        const image=retainedSessionImages(agent).get(id);
        if(!image)throw Error('这张图片不在当前会话仍可读取的材料中。');
        const expected=imageKey(image),validateLive=()=>{
          exec.signal.throwIfAborted();const current=retainedSessionImages(agent).get(id);
          if(!current||imageKey(current)!==expected)throw Error('图片已不在当前会话可读取的材料中，请重新确认。');
        };
        const selection=agent.model.current();if(!selection)throw Error('当前没有可用的模型。');
        const decision=await prepareImageAdmission(ctx,{agent,model:selection,content:[{type:'text',text:args.question},{type:'image',attachment:image}],signal:exec.signal});
        decision.validate?.();validateLive();
        if(decision.sourceMetadata!==undefined){
          const observation=imageAdmissionObservations(decision)?.find(row=>imageKey(row.image)===expected);
          if(!observation)throw Error('图片观察结果无效。');
          return {result:JSON.stringify({status:'observed',image_id:image.attachmentId,question:observation.goal,observation:observation.text,packageId:observation.packageId,scope:'historical-image',lossy:true})};
        }
        await ctx.attachments.readImage(image,exec.signal);decision.validate?.();validateLive();
        const {attachmentId,mediaType,bytes,width,height}=image;
        return {result:JSON.stringify({status:'ready',image_id:attachmentId,scope:'historical-image'}),image:{attachmentId,mediaType,bytes,width,height}};
      },
    }),{when:available});
    return undefined;
  });
}
