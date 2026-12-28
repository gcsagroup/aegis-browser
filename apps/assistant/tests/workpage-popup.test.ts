import assert from 'node:assert/strict';
import {test} from 'node:test';
import {workpagePipe} from '../src/browser/workpage-pipe.ts';

test('only a request inside the mouse session is reported, without selecting another target',async()=>{
  const hint=(sessionId:string,url:string,userGesture=true)=>({sessionId,method:'Page.windowOpen',params:{url,userGesture}});
  const events=[hint('other','https://other.example/'),hint('source','https://a.example/'),
    {sessionId:'source',id:2,result:{}},hint('source','https://late.example/')];
  const seen:unknown[]=[],forwarded:object[]=[];
  const complete=Promise.withResolvers<void>();
  let batch=0;
  const pipe=workpagePipe({async workspace(req){
    const query=req.query as {end?:boolean};
    if(query.end)return {};
    return {batch:batch++===0?events.slice(0,2):events.slice(2)};
  }},'work','stamp','epoch',new AbortController().signal,url=>seen.push(url));
  pipe.onmessage=msg=>{forwarded.push(msg);if(forwarded.length===events.length)complete.resolve();};
  try{
    for(const [id,type] of [[1,'mousePressed'],[2,'mouseReleased']]){
      pipe.send({id,method:'Input.dispatchMouseEvent',params:{type},sessionId:'source'});
    }
    await complete.promise;
    assert.deepEqual(seen,['https://a.example/']);
    assert.deepEqual(forwarded,events);
  }finally{pipe.close();}
});

test('a queued click cannot take a window event from an older poll',async()=>{
  const pending=Promise.withResolvers<{batch:object[]}>();
  const done=Promise.withResolvers<void>();
  let n=0;
  const seen:unknown[]=[];
  const pipe=workpagePipe({async workspace(){
    if(n++===0)return pending.promise;
    return {batch:[{id:3,sessionId:'source'}]};
  }},'work','stamp','epoch',new AbortController().signal,url=>seen.push(url));
  pipe.onmessage=msg=>{if('id' in msg&&msg.id===3)done.resolve();};
  try{
    pipe.send({id:1,method:'Page.enable',sessionId:'source'});
    pipe.send({id:2,method:'Input.dispatchMouseEvent',sessionId:'source',params:{type:'mousePressed'}});
    pipe.send({id:3,method:'Input.dispatchMouseEvent',sessionId:'source',params:{type:'mouseReleased'}});
    pending.resolve({batch:[{sessionId:'source',method:'Page.windowOpen',params:{userGesture:true,url:'https://unrelated.example/'}}]});
    await done.promise;
    assert.deepEqual(seen,[]);
  }finally{pipe.close();}
});
