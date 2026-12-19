import {currentPoint} from './workpage-cu.ts';
import type {Page,ElementHandle} from 'playwright-core';
import type {WorkspaceActionQuery,WorkspaceDialog} from './workspace.ts';
import {NativeChannelError,WorkpageInputRefusal} from './native-channel.ts';
function sampledPoint(value:unknown){return !!value && typeof value==='object';}
function invalid():never {throw new NativeChannelError('invalid-target','not-dispatched')}

// Resolve in a private world. The selector is only a lookup hint. Compare the
// actual ElementHandle's backend identity before giving Playwright the input.
async function resolve(page:Page,node:number){
  const session=await page.context().newCDPSession(page);
  try {
    const {frameTree:{frame}}=await session.send('Page.getFrameTree');
    const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId:frame.id});
    const {object}=await session.send('DOM.resolveNode',{backendNodeId:node,executionContextId});
    if(!object.objectId)invalid();
    const {result}=await session.send('Runtime.callFunctionOn',{objectId:object.objectId,returnByValue:true,
      functionDeclaration:String(function(this:Element){
        if(!(this instanceof Element)||!this.isConnected)return;
        const path:number[]=[];
        for(let el:Element=this;;){
          let i=0;
          for(let prev=el.previousElementSibling;prev;prev=prev.previousElementSibling)i++;
          path.unshift(i);
          if(el.parentElement){el=el.parentElement;continue;}
          const root:Node=el.getRootNode();
          if(root===document)return path;
          if(!(root instanceof ShadowRoot)||root.mode!=='open')return;
          path.unshift(-1);
          el=root.host;
        }
      })});
    if(!Array.isArray(result.value))invalid();
    const handle=await page.evaluateHandle((path:number[])=>{
      let root:ParentNode|null=document as ParentNode;
      for(const i of path){
        if(!root)return null;
        root=i===-1?(root instanceof Element?root.shadowRoot:null):root.children.item(i);
      }
      return root instanceof Element?root:null;
    },result.value);
    const target=handle.asElement();
    if(!target)invalid();
    type Connection={toImpl(h:ElementHandle):{_objectId:string;_context:{delegate:{_client:typeof session}}}};
    const impl=(target as unknown as {_connection:Connection})._connection.toImpl(target);
    const {node:actual}=await impl._context.delegate._client.send('DOM.describeNode',{objectId:impl._objectId,depth:0});
    if(actual.backendNodeId!==node)throw new WorkpageInputRefusal('identity-mismatch');
    return target;
  } catch(error) {
    if(error instanceof NativeChannelError || error instanceof WorkpageInputRefusal)throw error;
    throw new Error('Cannot resolve workpage target',{cause:error});
  } finally {await session.detach().catch(()=>{});}
}
export async function performInput(page:Page,q:WorkspaceActionQuery,ticket:Record<string,unknown>,signal:AbortSignal,live:()=>Promise<boolean>,finish:()=>Promise<{inputStopped:boolean;acknowledged:boolean;pageAlerts?:readonly WorkspaceDialog[]}>,cu?:import("./workpage-cu.ts").Click,workpageId=cu?.target??"workpage"){
  let inputStarted=false,completed=false;
  const hasStarted=()=>inputStarted;
  const interrupted=Promise.withResolvers<undefined>();
  const dialog=()=>{interrupted.resolve(undefined);};
  page.on('dialog',dialog);
  const timer=setTimeout(dialog,5500);
  const guard=async<T>(op:Promise<T>)=>Promise.race([op,interrupted.promise.then(()=>{throw Error('Input interrupted')})]);
  const done=async()=>{
    let ack=await finish();
    for(let poll=0;!ack.inputStopped&&poll<6;poll++){
      await new Promise(resolve=>setTimeout(resolve,60));
      ack=await finish();
    }
    return ack;
  };
  try {
    const node=Number(ticket.playwrightNode);
    if(cu&&(cu.box.id!==node||(q.operation!=='click'&&q.operation!=='fill')||q.button||q.clickCount||q.nodeId!==node))invalid();
    const target=await resolve(page,node);
    const point=async(subject=target)=>{
      if(cu){
        if(!await currentPoint(page,cu,signal))throw new WorkpageInputRefusal('identity-mismatch');
        return {x:cu.x,y:cu.y,reason:undefined,blocker:undefined};
      }
      const sampled=await subject.evaluate(el=>{
      const {left,top,right,bottom}=el.getBoundingClientRect();
      const x=(Math.max(0,left)+Math.min(innerWidth,right))/2;
      const y=(Math.max(0,top)+Math.min(innerHeight,bottom))/2;
      let hit=document.elementFromPoint(x,y);
      while(hit?.shadowRoot){
        const child:Element|null=hit.shadowRoot.elementFromPoint(x,y);
        if(!child||child===hit)break;
        hit=child;
      }
      if(!el.isConnected)return {reason:'detached' as const};
      if(!hit||right<=0||bottom<=0||left>=innerWidth||top>=innerHeight)return {reason:'no-visible-point' as const};
      // Retarget only decorative descendants through open shadow hosts.
      // An independent control or a sibling covering the target is still a blocker.
      let owned=hit;
      while(!el.contains(owned)){
        const root:Node=owned.getRootNode();
        if(!(root instanceof ShadowRoot)||root.mode!=='open'||
          owned.closest('a,button,input,textarea,select,iframe,[role=button],[contenteditable],[inert],label,[tabindex]'))break;
        owned=root.host;
      }
      if(!el.contains(owned)){
        // Report the interception only. Never use the blocker as an input target.
        // Avoid arbitrary page text, ids, classes, input values or HTML.
        const semantic='dialog,[role=dialog],[role=alertdialog],[role=listbox],[role=menu],[role=option],ul,ol';
        const known=['dialog','alertdialog','listbox','menu','option','ul','ol','button','a','input','span','div','iframe','label'];
        const kind=(e:Element)=>{
          const role=e.getAttribute('role')?.toLowerCase();
          return role&&known.includes(role)?role:known.includes(e.localName)?e.localName:'other';
        };
        let layer=hit.closest(semantic)??hit;
        if(layer===hit&&!hit.matches(semantic)){
          let parent:Element|null=hit;
          for(let depth=0;parent&&depth<8;depth++,parent=parent.parentElement){
            if(['absolute','fixed','sticky'].includes(getComputedStyle(parent).position)){layer=parent;break;}
          }
        }
        const r=layer.getBoundingClientRect();
        return {reason:'center-obscured' as const,blocker:{hit:kind(hit),layer:kind(layer),
          position:getComputedStyle(layer).position,bounds:[r.x,r.y,r.width,r.height].map(Math.round),point:[x,y].map(Math.round)}};
      }
      if(hit.closest('button[type=submit],input[type=submit],input[type=image],:disabled,[aria-disabled=true],label[for],input[type=password],input[type=file]'))return {reason:'restricted-target' as const};
      const button=hit.closest('button');
      if(button?.form&&button.type==='submit')return {reason:'restricted-target' as const};
      return {x,y};
    });
      if(!sampledPoint(sampled))invalid();
      return sampled;
    };
    const initial=q.operation==='click'||q.operation==='drag'?await point():undefined;
    if(q.operation==='click'||q.operation==='drag'){
      if(!initial)invalid();
      if(initial.reason)throw new WorkpageInputRefusal(initial.reason,initial.blocker);
      if(!await live())throw new NativeChannelError('control-changed');
      const {cuaMove,movePointer}=await import('./workpage-cu.ts');
      await cuaMove(workpageId,initial.x,initial.y,async(x,y)=>{
        signal.throwIfAborted();
        inputStarted=true;await guard(movePointer(page,x,y,signal));
      });
    }
    const valid=await target.evaluate((el,expected)=>{
      if(!el.isConnected)return false;
      for(let parent:Element|null=el;parent;){
        if(parent.closest('[inert],[aria-disabled=true],:disabled,input[type=password],input[type=file],button[type=submit],input[type=submit],input[type=image],label[for]'))return false;
        const button=parent.closest('button');
        if(button?.form&&button.type==='submit')return false;
        const root:Node=parent.getRootNode();
        parent=root instanceof ShadowRoot?root.host:null;
      }
      if(expected!==undefined){
        if(el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement)return !el.readOnly&&el.value===expected;
        return el instanceof HTMLElement&&el.isContentEditable&&el.hasAttribute('contenteditable')&&
          !el.parentElement?.isContentEditable&&el!==document.body&&el!==document.documentElement&&
          !el.querySelector('img,video,[contenteditable=false]')&&el.textContent===expected;
      }
      return true;
    },ticket.expectedValue);
    if(!valid)throw new WorkpageInputRefusal('input-state-changed');
    if(!await live())throw new NativeChannelError('control-changed');
    signal.throwIfAborted();
    if(q.operation==='fill' && typeof ticket.expectedValue==='string' && typeof q.text==='string'){
      const {cuaType}=await import('./workpage-cu.ts');
      if(cu&&!await currentPoint(page,cu,signal))throw new WorkpageInputRefusal('identity-mismatch');
      await guard(target.focus());
      await guard(target.selectText({timeout:3000}));
      await cuaType(workpageId,q.text,async text=>{
        if(!await live())throw new NativeChannelError('control-changed');
        const selected=await guard(target.evaluate((el,expected)=>{
          const root=el.getRootNode();
          if(!(root instanceof Document||root instanceof ShadowRoot)||root.activeElement!==el||
            !el.isConnected||el.closest('[inert],:disabled,[aria-disabled=true],input[type=password],input[type=file]'))return false;
          if(el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement)
            return !el.readOnly&&el.value===expected&&
              (el.selectionStart===null?el.type==='email':el.selectionStart===0&&el.selectionEnd===el.value.length);
          const selection=(root as Document | (ShadowRoot & {getSelection?:()=>Selection|null})).getSelection?.()??window.getSelection();
          return el instanceof HTMLElement&&el.isContentEditable&&el.textContent===expected&&
            !el.querySelector('img,video,[contenteditable=false]')&&selection?.toString()===expected;
        },ticket.expectedValue));
        if(!selected)throw new WorkpageInputRefusal('input-state-changed');
        signal.throwIfAborted();
        inputStarted=true;
        await guard(page.keyboard.insertText(text));
      });
      const actual=await guard(target.evaluate(el=>el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement?el.value:el.textContent));
      if(actual!==q.text)throw Error('Value mismatch');
    } else if(q.operation==='drag'){
      const dest=ticket.playwrightDestination;
      if(!initial||initial.reason||q.nodeId!==node||typeof dest!=='number'||dest!==q.toNodeId||dest===node)invalid();
      const end=await resolve(page,dest);
      const to=await point(end);
      if(to.reason)throw new WorkpageInputRefusal(to.reason,to.blocker);
      const {cuaDrag}=await import('./workpage-cu.ts');
      await cuaDrag({target:workpageId,x:initial.x,y:initial.y},to,async()=>{
        if(!await live())throw new NativeChannelError('control-changed');
        const [a,b]=await guard(Promise.all([point(),point(end)]));
        if(a.reason||b.reason||a.x!==initial.x||a.y!==initial.y||b.x!==to.x||b.y!==to.y)invalid();
        signal.throwIfAborted();
        inputStarted=true;
        // The browser stages the complete sequence before delivering the press.
        // Playwright mouse.move probes drag interception asynchronously; mouse.up
        // can overtake that probe. Queue the triplet on one Playwright session.
        const channel=await guard(page.context().newCDPSession(page));
        try{
          signal.throwIfAborted();
          await guard(Promise.all([
            channel.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:a.x,y:a.y}),
            channel.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:b.x,y:b.y}),
            channel.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:b.x,y:b.y}),
          ]));
        }finally{await channel.detach().catch(()=>{});}
      });
    } else if(q.operation==='click') {
      const final=await point();
      if(!initial||initial.reason||final.reason||final.x!==initial.x||final.y!==initial.y)invalid();
      signal.throwIfAborted();
      if(!q.button&&!q.clickCount){
        const {cuaClick}=await import('./workpage-cu.ts');
        await cuaClick(cu??{target:workpageId,x:final.x,y:final.y},async(x,y)=>{
          if(!await live())throw new NativeChannelError('control-changed');
          const livePoint=await guard(point());
          if(livePoint.reason||x!==livePoint.x||y!==livePoint.y)invalid();
          signal.throwIfAborted();
          inputStarted=true;
          await guard(Promise.all([page.mouse.down({button:'left'}),page.mouse.up({button:'left'})]));
        });
      }else{
      inputStarted=true;
      const button=q.button??'left';
      for(let count=1;count<=(q.clickCount??1);count++){
        if(count>1){
          if(!await live())throw Error('Control changed');
          const hit=await guard(point());
          if(hit.reason||hit.x!==final.x||hit.y!==final.y)throw Error('Target changed');
        }
        await guard(Promise.all([
          page.mouse.down({button,clickCount:count}),
          page.mouse.up({button,clickCount:count}),
        ]));
      }
      }
    } else invalid();
    if(!await live())throw new NativeChannelError('control-changed');
    completed=true;
  } catch(e) {
    if(!hasStarted()){
      const ack=await done();
      signal.throwIfAborted();
      if(e instanceof NativeChannelError && e.code==='control-changed')throw e;
      if(ack.pageAlerts?.some(a=>a.disposition==='requires-user')){
        return {status:'unknown' as const,inputStopped:ack.inputStopped,pageAlerts:ack.pageAlerts};
      }
      if(e instanceof WorkpageInputRefusal && ack.inputStopped && !ack.acknowledged){
        throw e;
      }
      invalid();
    }
  } finally {clearTimeout(timer);page.off('dialog',dialog);}
  const receipt=await done().catch(()=>({inputStopped:false,acknowledged:false}));
  signal.throwIfAborted();
  return {pageAlerts:'pageAlerts'in receipt?receipt.pageAlerts:undefined,status:completed&&receipt.inputStopped&&receipt.acknowledged?'applied' as const:'unknown' as const,inputStopped:receipt.inputStopped};
}
