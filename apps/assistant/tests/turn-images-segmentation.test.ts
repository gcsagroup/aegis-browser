import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {AttachmentId} from '@deepseek-ai/dsh-attachment';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {createTurnImages} from '../src/client/turn-images.ts';
import {PUBLIC_IMAGES_KIND, type TurnImage} from '../src/images/public-images.ts';
import {installDialogSupport} from './support/dialog.ts';

const image=(letter:string,callId:string,step:number):TurnImage=>({attachment:{attachmentId:AttachmentId('sha256:'+letter.repeat(64)),mediaType:'image/png',bytes:30,width:1,height:1},sourceUrl:'https://publisher.example/'+letter,title:'Picture '+letter,callId,step});
const a=image('a','pictures-a',1),b=image('b','pictures-b',2);
const event=(type:string,data:unknown):TranscriptEvent=>({type,data,seq:0,time:1000} as TranscriptEvent);
const user=(id:string,label:string)=>event('user/message',{id,role:'user',source:{kind:'user',rpcId:'rpc-'+id},content:[{type:'text',text:label}]});
const call=(picture:TurnImage)=>event('tool/call',{turn:1,step:picture.step,callId:picture.callId,name:'find_images',arguments:'{"query":"public test topic"}'});
const result=(picture:TurnImage)=>event('tool/result',{turn:1,step:picture.step,meta:{kind:PUBLIC_IMAGES_KIND,provider:'exa-mcp',retrievedAt:'2026-11-28T00:00:00.000Z',images:[{attachment:picture.attachment,sourceUrl:picture.sourceUrl,title:picture.title}],skipped:0},message:{toolCallId:picture.callId,role:'tool',content:[{type:'text',text:'Actual image metadata'}],isError:false}});
const answer=(step:number,label:string)=>event('assistant/message',{turn:1,step,message:{id:'answer-'+step,role:'assistant',content:[{type:'text',text:label}]}});
const sequence=(events:TranscriptEvent[])=>events.map((e,n)=>({...e,seq:n+1,time:1000+n} as TranscriptEvent));
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));

test('public images follow the actual step across same-turn steering, including late earlier results',()=>{
  const start=[event('turn/start',{turn:1}),user('q1','FIRST'),event('step/start',{turn:1,step:1}),call(a)];
  const second=[answer(1,'OLD'),user('q2','SECOND'),event('step/start',{turn:1,step:2}),call(b),result(b)];
  for(const late of[false,true]){
    const events=sequence([...start,...late?[]:[result(a)],...second,...late?[result(a)]:[],answer(2,'NEW'),event('turn/end',{turn:1,reason:{kind:'completed'}})]);
    const rows=projectTranscript(events).rows.filter(row=>row.kind==='turn');
    assert.deepEqual(rows.map(row=>({question:row.questionId,answers:row.answers.map(answer=>answer.text),images:row.images?.map(image=>({callId:image.callId,step:image.step,id:image.attachment.attachmentId}))??[]})),[
      {question:'q1',answers:['OLD'],images:[{callId:a.callId,step:1,id:a.attachment.attachmentId}]},
      {question:'q2',answers:['NEW'],images:[{callId:b.callId,step:2,id:b.attachment.attachmentId}]},
    ],late?'late step1 result must not migrate to step2 input':'each input owns only its formal step images');
  }
});

test('appending another image keeps the first thumbnail, URL, read count and open lightbox',async t=>{
  const dom=new JSDOM('<body></body>',{url:'http://127.0.0.1'});installDialogSupport(dom.window);t.after(()=>dom.window.close());
  let created=0;const revoked:string[]=[],reads=new Map<string,number>();
  t.mock.method(URL,'createObjectURL',()=> 'blob:public-append-'+(++created));t.mock.method(URL,'revokeObjectURL',(url:string)=>revoked.push(url));
  const view=createTurnImages(dom.window.document,async attachment=>{reads.set(attachment.attachmentId,(reads.get(attachment.attachmentId)??0)+1);return new Blob(['TEST ONLY'],{type:'image/png'});},()=>{});t.after(()=>view.dispose());
  dom.window.document.body.append(view.element);view.update([a]);await tick();
  const first=view.element.querySelector<HTMLButtonElement>('.image-thumbnail')!,picture=first.querySelector<HTMLImageElement>('img')!,firstURL=picture.src;
  first.click();const dialog=dom.window.document.querySelector<HTMLDialogElement>('.image-lightbox')!;assert.equal(dialog.open,true);
  view.update([a,b]);await tick();
  t.diagnostic(JSON.stringify({readA:reads.get(a.attachment.attachmentId),readB:reads.get(b.attachment.attachmentId),sameThumbnail:view.element.querySelector('.image-thumbnail')===first,sameURL:picture.src===firstURL,dialogStillOpen:dialog.isConnected&&dialog.open,revokedPrior:revoked.includes(firstURL)}));
  assert.equal(reads.get(a.attachment.attachmentId),1,'settled image A must not be fetched again when B arrives');
  assert.equal(reads.get(b.attachment.attachmentId),1);assert.equal(view.element.querySelector('.image-thumbnail'),first,'existing A remains the same DOM node');
  assert.equal(picture.src,firstURL);assert.equal(revoked.includes(firstURL),false,'A remains live until actually removed');
  assert.equal(dom.window.document.querySelector('.image-lightbox'),dialog);assert.equal(dialog.open,true,'streaming B must not interrupt viewing A');
  const second=view.element.querySelectorAll<HTMLButtonElement>('.image-thumbnail')[1]!,secondURL=second.querySelector<HTMLImageElement>('img')!.src;
  view.update([b]);await tick();
  assert.equal(view.element.querySelector('.image-thumbnail'),second,'only removed A is disposed; B keeps its actual node');
  assert.equal(second.querySelector<HTMLImageElement>('img')!.src,secondURL);assert.equal(reads.get(b.attachment.attachmentId),1);
  assert.equal(revoked.filter(url=>url===firstURL).length,1,'A URL is revoked once only when A is removed');assert.equal(revoked.includes(secondURL),false);
  assert.equal(dom.window.document.querySelector('.image-lightbox'),null,'removing A closes only its own open lightbox');
});

test('an unchanged single image avoids rereads and disposal closes its lightbox and revokes its URL once',async t=>{
  const dom=new JSDOM('<body></body>',{url:'http://127.0.0.1'});installDialogSupport(dom.window);t.after(()=>dom.window.close());let reads=0,revoked=0;
  t.mock.method(URL,'createObjectURL',()=> 'blob:public-stable');t.mock.method(URL,'revokeObjectURL',()=>{revoked++;});
  const view=createTurnImages(dom.window.document,async()=>{reads++;return new Blob(['TEST ONLY'],{type:'image/png'});},()=>{});dom.window.document.body.append(view.element);
  view.update([a]);await tick();const first=view.element.querySelector<HTMLButtonElement>('.image-thumbnail')!;view.update([{...a}]);await tick();assert.equal(reads,1);assert.equal(view.element.querySelector('.image-thumbnail'),first);
  first.click();assert.equal(dom.window.document.querySelector<HTMLDialogElement>('dialog')?.open,true);view.dispose();view.dispose();assert.equal(dom.window.document.querySelector('dialog'),null);assert.equal(revoked,1);assert.equal(view.element.hidden,true);
});

test('a disposed view never publishes a late attachment URL or recreates removed DOM',async t=>{
  const dom=new JSDOM('<body></body>',{url:'http://127.0.0.1'});installDialogSupport(dom.window);t.after(()=>dom.window.close());let resolveRead!:(blob:Blob)=>void,created=0;
  t.mock.method(URL,'createObjectURL',()=>{created++;return 'blob:should-not-be-published';});
  const view=createTurnImages(dom.window.document,()=>new Promise<Blob>(resolve=>{resolveRead=resolve;}),()=>{});dom.window.document.body.append(view.element);view.update([a]);view.dispose();resolveRead(new Blob(['TEST ONLY'],{type:'image/png'}));await tick();
  assert.equal(created,0);assert.equal(view.element.children.length,0);assert.equal(view.element.hidden,true);assert.equal(dom.window.document.querySelector('dialog'),null);
});
