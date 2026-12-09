import {AttachmentId} from '@deepseek-ai/dsh-attachment';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PUBLIC_IMAGES_KIND, readPublicImages, toolPublicImages} from '../src/images/public-images.ts';
import {imageBelongsToSession} from '../src/server/image-attachments.ts';
import {projectTranscript, type TranscriptEvent} from '../src/client/transcript.ts';
import {JSDOM} from 'jsdom';
import {createTurnImages} from '../src/client/turn-images.ts';
import {installDialogSupport} from './support/dialog.ts';

const image={attachmentId:AttachmentId('sha256:'+'a'.repeat(64)),mediaType:'image/png',bytes:30,width:1,height:1} as const;
const meta={kind:PUBLIC_IMAGES_KIND,provider:'exa-mcp',retrievedAt:'2026-11-28T00:00:00.000Z',images:[{attachment:image,sourceUrl:'https://publisher.example/page',title:'公开图片'}],skipped:0};
const result={turn:1,step:1,meta,message:{toolCallId:'pictures',content:[{type:'text',text:'已取得图片'}]}};
const call={turn:1,step:1,callId:'pictures',name:'find_images',arguments:'{"query":"公开主题"}'};
const event=(type:TranscriptEvent['type'],data:unknown,seq:number)=>({type,data,seq,time:1000+seq} as TranscriptEvent);

test('only the paired successful image tool receipt authorizes durable same-session image reads',()=>{
  const events=[event('tool/call',call,1),event('tool/result',result,2)];
  assert.equal(imageBelongsToSession(events,image),true);
  assert.equal(imageBelongsToSession([],image),false,'another authorized session still cannot read this image');
  assert.equal(imageBelongsToSession([event('tool/call',{...call,name:'other'},1),events[1]!],image),false);
  assert.equal(imageBelongsToSession([events[0]!,event('tool/result',{...result,step:2},2)],image),false);
  assert.equal(imageBelongsToSession([events[0]!,event('tool/result',{...result,message:{...result.message,isError:true}},2)],image),false);
  assert.equal(imageBelongsToSession(events,{...image,width:2}),false,'a digest is not sufficient authorization for a forged reference');
});

test('receipt reader refuses model-text, unknown fields, malformed references and unsafe source links',()=>{
  assert.equal(readPublicImages(JSON.stringify(meta)),undefined);
  assert.equal(readPublicImages({...meta,token:'not accepted'}),undefined);
  assert.equal(readPublicImages({...meta,provider:['exa']}),undefined,'enum values are exact strings, never String-coerced');
  assert.equal(readPublicImages({...meta,images:[{...meta.images[0],sourceUrl:'javascript:bad()'}]}),undefined);
  assert.equal(readPublicImages({...meta,images:[{...meta.images[0],attachment:{...image,attachmentId:'guessed'}}]}),undefined);
  assert.deepEqual(toolPublicImages(result,'find_images'),meta.images);
  assert.deepEqual(toolPublicImages({...result,meta:undefined,message:{...result.message,content:[{type:'text',text:JSON.stringify(meta)}]}},'find_images'),[]);
});

test('new source-page receipts and historical Exa receipts share the exact existing attachment contract',()=>{
  for(const provider of ['firecrawl','exa','exa-mcp'])assert.equal(readPublicImages({...meta,provider})?.images[0]?.attachment.attachmentId,image.attachmentId);
  assert.equal(readPublicImages({...meta,provider:['firecrawl']}),undefined);
});

test('turn projection carries source-backed images through completion without putting image blocks into the answer',()=>{
  const events=[event('turn/start',{turn:1},1),event('tool/call',call,2),event('tool/result',result,3),event('turn/end',{turn:1,reason:{kind:'completed'}},4)];
  const row=projectTranscript(events).rows.find(row=>row.kind==='turn');assert.ok(row?.kind==='turn');
  assert.equal(row.images?.length,1);assert.equal(row.images[0]!.callId,'pictures');assert.equal(row.images[0]!.sourceUrl,'https://publisher.example/page');
  assert.deepEqual(row.answers,[]);assert.equal(row.ended,true);
  const next=projectTranscript([...events,event('turn/start',{turn:2},5)]).rows.find(row=>row.kind==='turn'&&row.turn===2);
  assert.equal(next?.kind==='turn' ? next.images : undefined,undefined,'new turns do not inherit old picture presentation');
});

test('the existing image viewer enlarges a fetched Blob, keeps its source, and revokes URLs on disposal',async t=>{
  const dom=new JSDOM('<body></body>',{url:'http://127.0.0.1'});installDialogSupport(dom.window);t.after(()=>dom.window.close());
  let revoked=0; t.mock.method(URL,'createObjectURL',()=> 'blob:public-picture-test'); t.mock.method(URL,'revokeObjectURL',()=>{revoked++;});
  const sources:string[]=[];const view=createTurnImages(dom.window.document,async()=>new Blob(['TEST_IMAGE'],{type:'image/png'}),url=>sources.push(url));
  dom.window.document.body.append(view.element);view.update([{...meta.images[0]!,callId:'pictures',step:1}]);
  await new Promise(resolve=>setImmediate(resolve));
  const thumbnail=view.element.querySelector<HTMLButtonElement>('.image-thumbnail')!;thumbnail.click();
  assert.equal(dom.window.document.querySelector<HTMLDialogElement>('dialog')?.open,true);
  view.element.querySelector<HTMLAnchorElement>('a')!.click();assert.deepEqual(sources,['https://publisher.example/page']);
  view.dispose();assert.equal(dom.window.document.querySelector('dialog'),null);assert.equal(revoked,1);
});
