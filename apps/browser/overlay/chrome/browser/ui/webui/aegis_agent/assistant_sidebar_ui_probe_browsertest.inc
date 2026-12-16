// Copyright 2026 GCSA
// Test driver only. Fixed application controls, no supplied selector or script.
std::string ProbeAssistantUi(content::WebContents* page, const std::string& raw) {
  const auto result = content::EvalJs(page, content::JsReplace(R"JS((()=>{
    const request=JSON.parse($1);
    if(!request||Object.keys(request).some(k=>!['op','key','value','index','surface'].includes(k)))throw Error('Invalid UI probe');
    const find=(selector,root=document)=>{const own=root.querySelector(selector);if(own)return own;
      for(const n of root.querySelectorAll('*'))if(n.shadowRoot){const r=find(selector,n.shadowRoot);if(r)return r;}return null;};
    const settings=request.surface==='settings';
    if(request.surface!==undefined&&!settings&&request.surface!=='sidebar')throw Error('Invalid UI surface');
    const root=settings?find('settings-aegis-page',find('#aegisAi')||document)?.shadowRoot:document;
    if(!root)throw Error('UI surface unavailable');
    const selectors={
      model:'#model-toggle',modelSelect:'#model-select',modelBack:'#model-back',modelSearch:'.model-search',modelChoice:'.model-choice',
      range:'#reasoning-range',effort:'[data-effort]',more:'#more',add:'#add-pages',pickerBack:'#picker-back',pickerMore:'#picker-more',
      pickerLinked:'#picker-linked',linkedChoice:'#linked-source-options input[type=checkbox]',linkedRemove:'.linked-source-chip button',
      browserMode:'#browser-mode',workspaceMode:'#workspace-mode',newChat:'#new',
      sharedSummary:'#shared-summary',sharedRemove:'.shared-row button',removeSingle:'#remove-single',jump:'#jump-latest',
      configure:'#conversation-settings-open',revoke:'#revoke-page-actions',historySearch:'#history-search',historyRow:'#history-search-results button[data-session-id]',
      historyCopy:'#copy-conversation',historyExport:'#download-conversation',historyArchive:'#archive-conversation',
      exportFormat:'#export-format',exportSave:'#export-save',dialogClose:'dialog[open] header button',archiveConfirm:'#archive-conversation-dialog .dialog-primary',
      image:'.image-thumbnail',imageRemove:'.remove-image',imageZoom:'.image-preview-dialog button',file:'.file-attachment-open',
      fileMode:'.file-preview-modes button',fileRemove:'#document-preview .document-draft button',quote:'.quote-card',quoteRemove:'[data-remove-quote]',
      sentQuote:'.sent-quote summary',quoteClose:'.quote-lightbox button',copyAnswer:'.copy-answer',copyQuestion:'.copy-question',retryAnswer:'.retry-answer',
      editQuestion:'.edit-question',editInput:'textarea.message-editor',editAction:'.message-editor-actions button',answerVersion:'.answer-versions button',
      sources:'.source-toggle',sourceFilter:'.source-filter',sourceLink:'.source-card a',sourceClose:'.sources-dialog button',
      previewOpen:'.workspace-preview-open',previewRefresh:'.workspace-preview-refresh',skill:'.skill-option',stats:'#session-statistics [data-stat]',input:'#input',
      upload:'#upload-documents',capture:'#capture-region',continueShared:'#continue-shared-conversation',
      providerNew:'#assistant-new',providerName:'#assistant-name',providerUrl:'#assistant-url',providerProtocol:'#assistant-protocol',providerKey:'#assistant-key',
      providerSave:'#assistant-save',providerCancel:'#assistant-close-editor',discover:'#assistant-discover',modelFilter:'#assistant-model-search',
      addModel:'#assistant-add-model',removeModel:'.assistant-model-remove',discoverySearch:'#assistant-discovery-search',discoveryToggle:'#assistant-discovery-toggle',
      discoveryApply:'#assistant-discovery-apply',discoveryCancel:'#assistant-discovery-cancel',discoveryClose:'#assistant-discovery-close',
      settingsStatus:'#assistant-status',discoveryError:'#assistant-discovery-error',
      providerEdit:'.assistant-connection [data-assistant-op=edit]',providerDefault:'.assistant-connection [data-assistant-op=default]',
      providerRemove:'.assistant-connection [data-assistant-op=remove]',vision:'#assistant-vision-enabled',visionDownload:'#assistant-vision-download',visionDismiss:'#assistant-vision-dismiss'
    };
    const visible=n=>!!n&&n.getClientRects().length>0&&!n.closest('[hidden]')&&n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
    const index=request.index??0;if(!Number.isInteger(index)||index<0||index>128)throw Error('Invalid UI index');
    const rows=key=>selectors[key]?[...root.querySelectorAll(selectors[key])].filter(visible):[];
    const summary=n=>({tag:n.tagName,id:n.id,type:n.getAttribute('type'),role:n.getAttribute('role'),label:n.getAttribute('aria-label'),
      text:(n.textContent||'').trim().slice(0,240),disabled:!!n.disabled,checked:'checked' in n?n.checked:undefined,
      title:n.getAttribute('title'),effort:n.dataset?.effort,modelKey:n.dataset?.modelKey,
      value:n.matches('select,input[type=range]')?n.value:undefined,
      options:n.matches('select')?[...n.options].map(o=>({value:o.value,text:o.textContent})):undefined});
    const snapshot=()=>({url:location.href,title:document.title,controls:Object.fromEntries(Object.keys(selectors).map(k=>[k,rows(k).map(summary)])),
      dialogs:[...root.querySelectorAll('dialog[open]')].map(n=>({label:n.getAttribute('aria-label'),text:n.innerText.slice(0,1600)})),
      text:(root.innerText||root.textContent||'').slice(0,4000)});
    if(request.op==='inspect')return JSON.stringify(snapshot());
    if(request.op==='escape')return JSON.stringify(snapshot());
    if(request.op==='scroll'){const target=root.querySelector('#messages');if(!target)throw Error('Transcript unavailable');
      target.scrollTop=request.value==='top'?0:target.scrollHeight;target.dispatchEvent(new Event('scroll'));return JSON.stringify(snapshot());}
    if(request.op==='drop'){
      if(settings||!['text','markdown','image','unsupported'].includes(request.key))throw Error('Invalid fixture');
      let file;
      if(request.key==='image'){const c=document.createElement('canvas');c.width=120;c.height=80;const x=c.getContext('2d');
        x.fillStyle='white';x.fillRect(0,0,120,80);x.fillStyle='#1749df';x.fillRect(15,20,30,30);x.fillRect(75,20,30,30);
        const bytes=Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0));file=new File([bytes],'ui-blue-squares.png',{type:'image/png'});
      }else if(request.key==='text')file=new File(['UI acceptance note: owner is Lin; due Friday.'],'ui-note.txt',{type:'text/plain'});
      else if(request.key==='markdown')file=new File(['# UI note\n\nOwner: Lin\n\n- [ ] Review\n- [x] Plan\n'],'ui-note.md',{type:'text/markdown'});
      else file=new File([new Uint8Array([0,255,1,254])],'ui-unsupported.bin',{type:'application/octet-stream'});
      const transfer=new DataTransfer();transfer.items.add(file);const target=root.querySelector('#messages');if(!target)throw Error('Drop surface unavailable');
      for(const type of ['dragenter','dragover','drop'])target.dispatchEvent(new DragEvent(type,{dataTransfer:transfer,bubbles:true,cancelable:true}));
      return JSON.stringify({...snapshot(),fixture:{name:file.name,bytes:file.size,method:'renderer File and drop handler; not OS drag'}});
    }
    const node=rows(request.key)[index];if(!node||node.disabled)throw Error('UI control unavailable: '+request.key);
    const modal=[...root.querySelectorAll('dialog[open]')].at(-1);
    if(modal&&!modal.contains(node))throw Error('UI control is behind an open dialog');
    if(request.op==='click'){
      // Return control before this known settings handler opens a synchronous
      // browser-owned confirm dialog. The test handles that dialog explicitly.
      if(settings&&request.key==='providerCancel'){
        setTimeout(()=>node.click(),0);return JSON.stringify({...snapshot(),dispatch:'scheduled'});
      }
      node.click();
    }
    else if(request.op==='context')node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:node.getBoundingClientRect().x+10,clientY:node.getBoundingClientRect().y+10}));
    else if(request.op==='fill'){if(typeof request.value!=='string'||request.value.length>16000||!node.matches('input,textarea'))throw Error('Invalid fill');
      node.focus();node.value=request.value;node.dispatchEvent(new Event('input',{bubbles:true}));}
    else if(request.op==='select'){if(!node.matches('select')||typeof request.value!=='string'||![...node.options].some(o=>o.value===request.value))throw Error('Invalid choice');
      node.value=request.value;node.dispatchEvent(new Event('change',{bubbles:true}));}
    else if(request.op==='focus'||request.op==='key')node.focus();
    else throw Error('Unknown fixed UI action');
    return JSON.stringify(snapshot());
  })())JS", raw));
  return result.is_string() ? result.ExtractString() : std::string();
}
