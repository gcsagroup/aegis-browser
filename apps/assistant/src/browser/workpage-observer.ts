import {openAsBlob} from 'node:fs';
import {join} from 'node:path';
import type {Browser, Page} from 'playwright-core';
import type {BrowserActionResult} from './actions.ts';

// Only a native, already authorized observation can supply candidates. The page
// can never mint a node id, target, input grant or completion receipt here.
export function checkTextGeometry(body: HTMLElement, candidates: string[]) {
  const normalize = (s:string) => s.trim().replace(/\s+/g,' ');
  const matches = new Map<string,Text|null>(candidates.map(text=>[normalize(text),null]));
  const seen = new Set<string>();
  const walker = document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
  for (let n=walker.nextNode(), count=0; n; n=walker.nextNode()) {
    if (++count>15000) return [];
    const key=normalize(n.nodeValue??'');
    if (!matches.has(key)) continue;
    matches.set(key,seen.has(key)?null:n as Text);
    seen.add(key);
  }
  return candidates.map(text=>{
    const n=matches.get(normalize(text));
    if (!n?.parentElement) return null;
    const range=document.createRange();
    range.selectNodeContents(n);
    const boxes=[...range.getClientRects()].filter(r=>r.width>0 && r.height>0);
    if (!boxes.length) return null;
    const clear=boxes.every(r=>{
      const x=r.left+r.width/2, y=r.top+r.height/2;
      if (r.top<0 || r.bottom>innerHeight || x<0 || x>=innerWidth) return false;
      const hit=document.elementFromPoint(x,y);
      return hit===n.parentElement;
    });
    return clear?'visible':boxes[0].top<0?'above-or-covered':'clipped-or-covered';
  });
}

export class WorkpageObserver {
  private pending?:Promise<Browser>;
  private ids=new WeakMap<Page,string>();
  constructor(private readonly endpoint:string,private readonly profileRoot:string, private readonly transport?: import('playwright-core').ConnectOverCDPTransport){}
  async input(target:string,url:string,signal:AbortSignal){
    const connection=new WorkpageObserver(this.endpoint,this.profileRoot,this.transport);
    const close=()=>connection.pending?.then(browser=>browser.close()).catch(()=>{});
    const onAbort=()=>{void close();};
    signal.addEventListener('abort',onAbort,{once:true});
    const dispose=()=>{signal.removeEventListener('abort',onAbort);return close()};
    try {
      const page=await connection.boundPage(target,url,signal);
      const browser=page?.context().browser();
      if(!page||!browser)throw Error('No bound workpage');
      const root=await browser.newBrowserCDPSession();
      const {sessionId}=await root.send('Target.attachToTarget',{targetId:target,flatten:true});
      signal.throwIfAborted();
      return {page,sessionId,dispose};
    } catch(error) {void dispose();throw error}
  }
  async boundPage(target:string,url:string,signal:AbortSignal){
    signal.throwIfAborted();
    const canceled=Promise.withResolvers<undefined>();
    const stop=()=>{canceled.resolve(undefined);};
    signal.addEventListener('abort',stop,{once:true});
    try{return await Promise.race([this.resolveTarget(target,url,signal),canceled.promise]);}
    finally{signal.removeEventListener('abort',stop);}
  }
  private async resolveTarget(target:string,url:string,signal:AbortSignal){
    const browser=await (this.pending??=this.connect().catch(error=>{this.pending=undefined;throw error;}));
    signal.throwIfAborted();
    const context=browser.contexts().at(0);
    if(!context)return;
    for(const page of context.pages()){
      signal.throwIfAborted();
      if(page.url()!==url)continue;
      let id=this.ids.get(page);
      if(!id){
        const session=await context.newCDPSession(page);
        try{id=(await session.send('Target.getTargetInfo')).targetInfo.targetId;this.ids.set(page,id);}
        finally{await session.detach();}
      }
      if(id!==target)continue;
      signal.throwIfAborted();
      return !page.isClosed() && page.url()===url ? page : undefined;
    }
  }
  private async connect(){
    const {chromium}=await import('playwright-core');
    if(this.transport){
      const browser=await chromium.connectOverCDP(this.transport,{noDefaults:true,timeout:4500});
      for(const context of browser.contexts())context.on('dialog',()=>{});
      return browser;
    }
    // Only the startup profile owns this file. A rewrite during the read
    // invalidates the file-backed Blob rather than mixing two endpoints.
    const identity=await openAsBlob(join(this.profileRoot,'DevToolsActivePort'));
    if(identity.size>=256)throw Error('Oversized local browser identity');
    const [port,path]=Buffer.from(await identity.arrayBuffer()).toString('utf8').trim().split(/\r?\n/);
    if(!/^[1-9]\d{0,4}$/.test(port)||!/^\/devtools\/browser\/[a-f0-9-]{36}$/i.test(path))throw Error('Invalid local browser identity');
    const local=new URL(this.endpoint);
    if(!['127.0.0.1','[::1]'].includes(local.hostname)||local.protocol!=='http:'||local.port!==port)
      throw Error('Mismatched browser endpoint');
    const browser=await chromium.connectOverCDP('ws://'+local.host+path,{noDefaults:true,timeout:2500});
    // This connection only observes Aegis. Without a listener Playwright
    // answers dialogs on its own, including beforeunload on unrelated tabs.
    for (const context of browser.contexts()) context.on('dialog', () => {
      // The browser and the user retain the decision.
    });
    browser.once('disconnected',()=>{this.pending=undefined;});
    return browser;
  }
  async measure(target:string,action:BrowserActionResult,signal:AbortSignal){
    signal.throwIfAborted();
    const canceled=Promise.withResolvers<undefined>();
    const stop=()=>{canceled.resolve(undefined);};
    signal.addEventListener('abort',stop,{once:true});
    try{return await Promise.race([this.inspect(target,action,signal),canceled.promise]);}
    finally{signal.removeEventListener('abort',stop);}
  }
  private async inspect(target:string,action:BrowserActionResult,signal:AbortSignal){
    const nodes=action.nodes.filter(n=>n.kind===20 && n.in_viewport===true && n.is_sensitive_control!==true
      && typeof n.text==='string' && n.text.trim() && n.text.length<=2048).slice(0,128);
    if(!nodes.length)return;
    const page=await this.resolveTarget(target,action.url,signal);
    if(!page)return;
    const states=await page.locator('body').evaluate(checkTextGeometry,nodes.map(n=>String(n.text)),{timeout:700});
    if(page.url()!==action.url||states.length!==nodes.length||signal.aborted)return;
    const visibility=new Map(nodes.map((n,i)=>[n,states.at(i)]));
    if(!states.some(Boolean)||states.some(s=>s!==null && !['visible','above-or-covered','clipped-or-covered'].includes(s)))return;
    return action.nodes.map(n=>{
      const state=visibility.get(n);
      return state?{...n,visualCheck:state,...state==='visible'?{}:{in_viewport:false}}:n;
    });
  }
}
