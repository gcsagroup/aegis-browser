import {uiText} from '../ui-locale.ts';
import { createCompactTextInput, createTextBlock, isLargeText } from './compact-text.ts';
import {continuationLabel} from '../continuation.ts';
import type {SessionBinding} from '@deepseek-ai/dsh-api-session-controller/client';
import {quotedQuestion,selectionPrompt} from '../browser/selection.ts';
import {icon} from './icons.ts';

type Action=Parameters<SessionBinding['session']['updateQueue']>[1];
type ItemId=Parameters<SessionBinding['session']['updateQueue']>[0];
export interface PendingInput {id:string;kind:'next-step'|'next-turn';content:readonly {type:string;text?:string}[];}

/** One editable view of an official Inbox occurrence. Never sends/replays a prompt. */
export function createPendingInput(document:Document,owner:SessionBinding,initial:PendingInput,changed:()=>void){
  const element=document.createElement('div');element.className='input-pending-row';element.dataset.itemId=initial.id;
  const body=document.createElement('div');body.className='input-pending-body';
  const badge=document.createElement('span');badge.className='input-pending-kind';
  const preview=document.createElement('span');preview.className='input-pending-preview';
  const editor=document.createElement('textarea');editor.className='input-pending-editor';editor.rows=1;editor.setAttribute('aria-label',uiText('排队消息内容'));editor.hidden=true;
  const compactEditor=createCompactTextInput(editor),editorBox=document.createElement('div');editorBox.append(compactEditor.element,editor);
  let previewText:string|undefined,previewBlock:ReturnType<typeof createTextBlock>|undefined;
  const actions=document.createElement('div');actions.className='input-pending-actions';
  const button=(label:string,glyph:Parameters<typeof icon>[1])=>{const b=document.createElement('button');b.type='button';b.className='action-icon';b.title=label;b.setAttribute('aria-label',label);b.append(icon(document,glyph));return b;};
  const edit=button(uiText('编辑排队消息'),'edit'),remove=button(uiText('移除排队消息'),'delete'),steer=button(uiText('下一步处理这条消息'),'up');
  const save=button(uiText('保存修改'),'check'),cancel=button(uiText('取消编辑'),'close');
  const notice=document.createElement('span');notice.className='input-pending-notice';notice.setAttribute('role','status');notice.hidden=true;
  body.append(badge,preview,editorBox,notice);actions.append(edit,remove,steer,save,cancel);element.append(body,actions);
  let item:PendingInput|undefined=initial,editing=false,inFlight=false,waiting:Action|undefined;
  let enabled=false,running=false,paused=false,unavailable=false,noticeText='';
  const raw=()=>item?.content.filter(b=>b.type==='text').map(b=>b.text??'').join('\n')??'';
  const question=()=>continuationLabel(raw())??quotedQuestion(raw()).question;
  const settled=()=>waiting?.kind==='remove'?!item:waiting?.kind==='steer'?!item||item.kind==='next-step'
    :waiting?.kind==='edit'&&(!item||raw()===waiting.content.map(b=>b.text).join('\n'));
  function render(){
    if(waiting&&settled()){if(waiting.kind==='edit')editing=false;waiting=undefined;noticeText='';}
    const busy=inFlight||!!waiting,exists=!!item&&!unavailable;
    badge.textContent=!exists?uiText('原消息已开始处理；修改未发送'):paused?uiText('已接收，等待继续'):item!.kind==='next-step'?uiText('下一步处理'):uiText('本轮结束后处理');
    const text=question();if(text!==previewText){previewBlock?.dispose();previewText=text;
      if(isLargeText(text)){previewBlock=createTextBlock(document,text);preview.replaceChildren(previewBlock.element);}else{previewBlock=undefined;preview.textContent=text||uiText('附件消息');}}
    preview.title=isLargeText(text)?'':text;preview.hidden=editing;editor.hidden=!editing;editorBox.hidden=!editing;
    edit.hidden=remove.hidden=steer.hidden=editing;save.hidden=cancel.hidden=!editing;
    steer.hidden ||= !running||item?.kind!=='next-turn';
    edit.disabled=!!continuationLabel(raw())||busy||!enabled||!exists||!item?.content.every(b=>b.type==='text');
    edit.title=edit.disabled&&item?.content.some(b=>b.type!=='text')?uiText('含附件的消息可移除或提前处理；修改需重新发送'):uiText('编辑排队消息');
    remove.disabled=steer.disabled=busy||!enabled||!exists;
    save.disabled=!compactEditor.valid||busy||!enabled||!exists||!compactEditor.value.trim()||compactEditor.value===question();cancel.disabled=inFlight;editor.disabled=busy;compactEditor.refresh();
    notice.textContent=waiting?uiText('操作已接收，正在同步…'):noticeText;notice.hidden=!notice.textContent;
  }
  const close=()=>{if(inFlight)return;editing=false;noticeText='';render();changed();};
  async function mutate(action:Action){
    if(inFlight||waiting||!enabled||!item||unavailable)return;
    const requestOwner=owner;
    inFlight=true;noticeText='';render();
    try{
      const result=await requestOwner.session.updateQueue(initial.id as ItemId,action);
      if(!result.ok){
        if(result.error.code==='session/queue-item-not-found'){
          unavailable=true;if(action.kind==='edit')noticeText=uiText('消息已开始处理，修改未发送。');return;
        }
        if(action.kind==='steer'&&result.error.code==='session/steer-unavailable')return;
        noticeText=uiText('操作未能确认，内容已保留，请重试。');return;
      }
      waiting=action;
    }catch{noticeText=uiText('操作未能确认，内容已保留，请重试。');}
    finally{inFlight=false;render();changed();}
  }
  edit.onclick=()=>{if(edit.disabled)return;editing=true;compactEditor.value=question();render();editor.focus();compactEditor.setSelectionRange(compactEditor.value.length,compactEditor.value.length);};
  cancel.onclick=close;remove.onclick=()=>{if(!remove.disabled)void mutate({kind:'remove'});};steer.onclick=()=>{if(!steer.disabled)void mutate({kind:'steer'});};
  const submit=()=>{if(!editing||save.disabled)return;try{void mutate({kind:'edit',content:[{type:'text',text:selectionPrompt(compactEditor.value,quotedQuestion(raw()).selections)}]});}
    catch{noticeText=uiText('问题过长，修改未发送。');render();}};
  save.onclick=submit;editor.oninput=render;
  editor.onkeydown=event=>{if(event.isComposing)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
    else if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();event.stopPropagation();submit();}};
  render();
  return {element,dispose(){compactEditor.dispose();previewBlock?.dispose();},suspend(){compactEditor.closePreview();previewBlock?.close();},get owner(){return owner;},get retained(){return editing||inFlight||!!waiting;},
    rebind(next:SessionBinding){if(next.sessionId!==owner.sessionId)throw new Error('Queued input cannot change sessions');owner=next;},
    set(next:PendingInput|undefined){item=next;if(!next&&editing&&!waiting)noticeText=uiText('原消息已开始处理，修改未发送。');render();},
    update(state:{enabled:boolean;running:boolean;paused:boolean}){({enabled,running,paused}=state);render();}};
}
