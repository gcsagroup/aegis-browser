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
  const editor=document.createElement('textarea');editor.className='input-pending-editor';editor.rows=1;editor.setAttribute('aria-label',uiText('queue.content'));editor.hidden=true;
  const compactEditor=createCompactTextInput(editor),editorBox=document.createElement('div');editorBox.append(compactEditor.element,editor);
  let previewText:string|undefined,previewBlock:ReturnType<typeof createTextBlock>|undefined;
  const actions=document.createElement('div');actions.className='input-pending-actions';
  const button=(label:string,glyph:Parameters<typeof icon>[1])=>{const b=document.createElement('button');b.type='button';b.className='action-icon';b.title=label;b.setAttribute('aria-label',label);b.append(icon(document,glyph));return b;};
  const edit=button(uiText('queue.edit'),'edit'),remove=button(uiText('queue.remove'),'delete'),steer=button(uiText('queue.steer'),'up');
  const save=button(uiText('queue.save'),'check'),cancel=button(uiText('queue.cancelEdit'),'close');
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
    badge.textContent=!exists?uiText('queue.originalStarted'):paused?uiText('queue.received'):item!.kind==='next-step'?uiText('queue.nextStep'):uiText('queue.nextTurn');
    const text=question();if(text!==previewText){previewBlock?.dispose();previewText=text;
      if(isLargeText(text)){previewBlock=createTextBlock(document,text);preview.replaceChildren(previewBlock.element);}else{previewBlock=undefined;preview.textContent=text||uiText('queue.attachment');}}
    preview.title=isLargeText(text)?'':text;preview.hidden=editing;editor.hidden=!editing;editorBox.hidden=!editing;
    edit.hidden=remove.hidden=steer.hidden=editing;save.hidden=cancel.hidden=!editing;
    steer.hidden ||= !running||item?.kind!=='next-turn';
    edit.disabled=!!continuationLabel(raw())||busy||!enabled||!exists||!item?.content.every(b=>b.type==='text');
    edit.title=edit.disabled&&item?.content.some(b=>b.type!=='text')?uiText('queue.attachmentHint'):uiText('queue.edit');
    remove.disabled=steer.disabled=busy||!enabled||!exists;
    save.disabled=!compactEditor.valid||busy||!enabled||!exists||!compactEditor.value.trim()||compactEditor.value===question();cancel.disabled=inFlight;editor.disabled=busy;compactEditor.refresh();
    notice.textContent=waiting?uiText('queue.syncing'):noticeText;notice.hidden=!notice.textContent;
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
          unavailable=true;if(action.kind==='edit')noticeText=uiText('queue.alreadyProcessing');return;
        }
        if(action.kind==='steer'&&result.error.code==='session/steer-unavailable')return;
        noticeText=uiText('queue.unconfirmed');return;
      }
      waiting=action;
    }catch{noticeText=uiText('queue.unconfirmed');}
    finally{inFlight=false;render();changed();}
  }
  edit.onclick=()=>{if(edit.disabled)return;editing=true;compactEditor.value=question();render();editor.focus();compactEditor.setSelectionRange(compactEditor.value.length,compactEditor.value.length);};
  cancel.onclick=close;remove.onclick=()=>{if(!remove.disabled)void mutate({kind:'remove'});};steer.onclick=()=>{if(!steer.disabled)void mutate({kind:'steer'});};
  const submit=()=>{if(!editing||save.disabled)return;try{void mutate({kind:'edit',content:[{type:'text',text:selectionPrompt(compactEditor.value,quotedQuestion(raw()).selections)}]});}
    catch{noticeText=uiText('queue.tooLong');render();}};
  save.onclick=submit;editor.oninput=render;
  editor.onkeydown=event=>{if(event.isComposing)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
    else if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();event.stopPropagation();submit();}};
  render();
  return {element,dispose(){compactEditor.dispose();previewBlock?.dispose();},suspend(){compactEditor.closePreview();previewBlock?.close();},get owner(){return owner;},get retained(){return editing||inFlight||!!waiting;},
    rebind(next:SessionBinding){if(next.sessionId!==owner.sessionId)throw new Error('Queued input cannot change sessions');owner=next;},
    set(next:PendingInput|undefined){item=next;if(!next&&editing&&!waiting)noticeText=uiText('queue.editTooLate');render();},
    update(state:{enabled:boolean;running:boolean;paused:boolean}){({enabled,running,paused}=state);render();}};
}
