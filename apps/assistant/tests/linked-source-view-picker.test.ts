import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {createLinkedSourcePicker} from '../src/client/linked-source-picker.ts';
import type {BrowserSurfaceState} from '../src/client/browser-context.ts';

const stamp='12345678-1234-1234-1234-123456789abc';
const reference={windowId:'other',tabId:'reference-A',documentId:'doc-A',title:'Reference for A',url:'https://example.test/a',targetStamp:'target-A',targetRevision:1};
const state=(sid='page-B',key='key-B')=>({canReadLinkedSources:true,canUseCurrentSource:true,sessionId:sid,selectionKey:key,
  materialView:{sessionId:'chat-A',stamp},sharedTabs:[]} as unknown as BrowserSurfaceState);
function setup(choices:readonly typeof reference[]=[reference]){
  const dom=new JSDOM('<div id="list"></div><p id="status"></p><div id="preview"></div>');
  const document=dom.window.document,calls:{sid:string;key:string;stamp?:string}[]=[];
  const picker=createLinkedSourcePicker({list:document.getElementById('list')!,status:document.getElementById('status')!,
    preview:document.getElementById('preview')!,focusEditor(){},changed(){},async fetch(sid,key,_signal,viewStamp?:string){calls.push({sid,key,stamp:viewStamp});return choices;}});
  return {dom,document,calls,picker};
}
test('cross-window reference picker uses Native selected chat A while the active page belongs to B',async()=>{
  const h=setup();try{h.picker.update(state());await h.picker.open();assert.equal(h.calls[0]?.sid,'chat-A');assert.equal(h.calls[0]?.stamp,stamp);}
  finally{h.picker.close();h.dom.window.close();}
});
test('ordinary page switches do not discard the selected chat cross-window references',async()=>{
  const h=setup();try{h.picker.update(state());await h.picker.open();h.document.querySelector<HTMLInputElement>('input')!.click();
    assert.equal(h.picker.count(),1);h.picker.update(state('page-C','key-C'));assert.equal(h.picker.count(),1);}
  finally{h.picker.close();h.dom.window.close();}
});

function directoryState(count:number):BrowserSurfaceState{
  const sharedTabs=Array.from({length:count},(_,i)=>{
    const document={profileId:'profile-A',windowId:'here',tabId:`local-${i}`,documentId:`local-doc-${i}`,
      title:`Local ${i}`,url:`https://example.test/local/${i}`};
    return {tabId:document.tabId,title:document.title,url:document.url,shared:true,document};
  });
  return {...state(),conversationLifecycleVersion:1,sharedDirectoryVersion:1,sharedDirectoryLimit:32,sharedTabs};
}
const remoteChoices=Array.from({length:11},(_,i)=>({...reference,tabId:`reference-${i}`,documentId:`remote-doc-${i}`,
  title:`Reference ${i}`,url:`https://example.test/remote/${i}`,targetStamp:`remote-stamp-${i}`}));

test('directory32 permits sending with eleven local members and no remote selection',async()=>{
  const h=setup();try{
    h.picker.update(directoryState(11));
    assert.equal(h.picker.count(),0);
    assert.equal(h.picker.full(),false,'There is room for an explicitly selected remote reference');
    assert.equal(h.picker.overLimit(),false,'The composer admission guard must not retain the old ten-member limit');
  }finally{h.picker.close();h.dom.window.close();}
});

test('directory32 permits thirty-one local members plus one actual remote checkbox selection',async()=>{
  const h=setup(remoteChoices);try{
    h.picker.update(directoryState(31));await h.picker.open();
    const boxes=[...h.document.querySelectorAll<HTMLInputElement>('input')];
    assert.equal(boxes.length,11);assert.equal(boxes[0]!.disabled,false);
    boxes[0]!.click();
    assert.equal(h.picker.count(),1);assert.equal(h.picker.references()[0]!.tabId,'reference-0');
    assert.equal(h.picker.full(),true,'The accepted local plus remote collection is exactly thirty-two');
    assert.equal(boxes[1]!.disabled,true,'A second remote reference would exceed the total directory capacity');
    assert.equal(h.picker.overLimit(),false,'Exactly thirty-two members must remain sendable');
    boxes[1]!.click();assert.equal(h.picker.count(),1,'A disabled over-capacity checkbox cannot add another source');
  }finally{h.picker.close();h.dom.window.close();}
});

test('directory32 still prevents an eleventh remote selection through the mounted checkbox handlers',async()=>{
  const h=setup(remoteChoices);try{
    h.picker.update(directoryState(0));await h.picker.open();
    const boxes=[...h.document.querySelectorAll<HTMLInputElement>('input')];assert.equal(boxes.length,11);
    for(let i=0;i<10;i++){assert.equal(boxes[i]!.disabled,false);boxes[i]!.click();}
    assert.equal(h.picker.count(),10);assert.equal(h.picker.references().length,10);
    assert.equal(h.picker.full(),true);assert.equal(h.picker.overLimit(),false,'The tenth remote reference is allowed');
    assert.equal(h.picker.directoryFull(),false,'Ten remote references do not block adding a local page under the separate directory capacity');
    assert.equal(boxes[10]!.disabled,true);boxes[10]!.click();
    assert.equal(h.picker.count(),10,'Directory capacity must not raise the separate ten-remote selection limit');
  }finally{h.picker.close();h.dom.window.close();}
});

test('directory32 blocks a retained selection after native local growth makes the combined total thirty-three',async()=>{
  const h=setup(remoteChoices);try{
    h.picker.update(directoryState(22));await h.picker.open();
    const boxes=[...h.document.querySelectorAll<HTMLInputElement>('input')];
    for(let i=0;i<10;i++)boxes[i]!.click();
    assert.equal(h.picker.count(),10);
    assert.equal(h.picker.overLimit(),false,'The original twenty-two plus ten collection is within the limit');
    h.picker.update(directoryState(23));
    assert.equal(h.picker.count(),10,'A new local member must not silently discard the user-selected references');
    assert.equal(h.picker.overLimit(),true,'The retained collection is now thirty-three, so submission must wait');
    boxes[0]!.click();
    assert.equal(h.picker.count(),9);assert.equal(h.picker.overLimit(),false,'Removing one reference restores a legal thirty-two');
  }finally{h.picker.close();h.dom.window.close();}
});
