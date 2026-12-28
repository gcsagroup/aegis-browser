import {randomUUID} from 'node:crypto';
import type {ConnectOverCDPTransport} from 'playwright-core';

// Only the private View lease carries these frames. There is no public socket,
// model-facing protocol command or shared CDP session between actions.
export function workpagePipe(lease:{workspace(query:Readonly<Record<string,unknown>>,signal:AbortSignal):Promise<unknown>},
    targetId:string,targetStamp:string,controlEpoch:string,signal:AbortSignal,
    onWindowRequest?:(url:string|undefined)=>void):ConnectOverCDPTransport {
  // This transport is private to one input. A window request is not a tab,
  // a successful navigation, or permission to attach to another target.
  let mouseSession:string|undefined, release:number|undefined;
  const scope={operation:'workpage-pipe',targetId,targetStamp,controlEpoch};
  const id=randomUUID();
  const queue:object[]=[];
  let closed=false,begin=true,busy=false,timer:NodeJS.Timeout|undefined;
  const isClosed=()=>closed;
  const close=()=>{
    if(isClosed())return;
    closed=true;
    signal.removeEventListener('abort',close);
    clearTimeout(timer);
    queue.length=0;
    if(!begin)void lease.workspace({...scope,query:{id,end:true,batch:[]}},AbortSignal.timeout(500)).catch(()=>{});
    pipe.onclose?.();
  };
  const pump=async()=>{
    if(busy||closed)return;
    busy=true;
    try{
      // Keep the shared IPC envelope shallow even for nested Playwright arguments.
      const batch=queue.splice(0,32);
      // A queued click must not claim events from an earlier pending poll.
      if(onWindowRequest)for(const message of batch){
        if('method' in message && message.method==='Input.dispatchMouseEvent'
            && 'sessionId' in message && typeof message.sessionId==='string' && 'params' in message
            && message.params && typeof message.params==='object' && 'type' in message.params){
          if(message.params.type==='mousePressed')mouseSession=message.sessionId;
          if(message.params.type==='mouseReleased' && mouseSession===message.sessionId
              && 'id' in message && typeof message.id==='number')release=message.id;
        }
      }
      const query={id,begin,batch:batch.map(message=>JSON.stringify(message))};
      if(Buffer.byteLength(JSON.stringify(query))>384*1024)throw Error('Oversized input');
      begin=false;
      const reply=await lease.workspace({...scope,query},signal);
      if(isClosed())return;
      if(!reply||typeof reply!=='object'||!('batch' in reply)||!Array.isArray(reply.batch))throw Error('Missing CDP reply');
      // Let frame initialization complete before delivering the next CDP
      // event, exactly as independent transport messages would arrive.
      for(const message of reply.batch){
        if(isClosed())break;
        if(mouseSession && message?.sessionId===mouseSession){
          if(message.method==='Page.windowOpen'){
            const params=message.params;
            onWindowRequest?.(params?.userGesture===true && typeof params.url==='string' ? params.url : undefined);
          }
          if(release!==undefined && message.id===release)mouseSession=undefined;
        }
        pipe.onmessage?.(message);
        await new Promise<void>(done=>setImmediate(done));
      }
    }catch{close();}
    finally{
      busy=false;
      if(!isClosed())timer=setTimeout(()=>void pump(),queue.length?0:12);
    }
  };
  const pipe:ConnectOverCDPTransport={
    send(message){
      if(isClosed())return;
      if(queue.length>=128){close();return;}
      queue.push(message);
      clearTimeout(timer);
      void pump();
    },close,
  };
  signal.addEventListener('abort',close,{once:true});
  return pipe;
}
