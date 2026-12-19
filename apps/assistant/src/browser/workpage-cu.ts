import type {Page} from 'playwright-core';
import {randomUUID,createHash} from 'node:crypto';
import {createCuaApi,type CuaDispatch} from '@deepseek-ai/dsh-cua/api';

export type Source={ref:string;documentId:string;url:string;ids:number[]};
export type Box={id:number;rect:number[];points:number[];digest:string};
export type View={origin:number;w:number;h:number;x:number;y:number;dpr:number;step:number};
export type Frame={view:View;boxes:Box[]};
export type Click={view:View;box:Box;x:number;y:number;target:string};
type Scope={session:string;rid:string;epoch:string;target:string;stamp:string};
type Binding={key:string;scope:Scope;frame:Frame;ref:string;source?:Source};
const bindings=new WeakMap<object,Binding>();
export function remember(owner:object,scope:Scope,frame:Frame,ref:string,source?:Source){
  const key=randomUUID();
  bindings.set(owner,{key,scope,frame,ref,source});
  return key;
}
export function forget(owner:object){bindings.delete(owner);}
type VisualMatch = {ref:string;click:Click} | {
  reason:'no-visual-binding'|'visual-scope-mismatch'|'image-ref-mismatch'|'invalid-visual-coordinates'|'visual-hit-unverified';
};
export function consume(owner:object,scope:Scope,key:string,x:number,y:number):VisualMatch{
  const slot=bindings.get(owner);
  if(!slot)return {reason:'no-visual-binding'};
  if(!scope.epoch||slot.scope.session!==scope.session||slot.scope.rid!==scope.rid||
    slot.scope.epoch!==scope.epoch||slot.scope.target!==scope.target||slot.scope.stamp!==scope.stamp)return {reason:'visual-scope-mismatch'};
  if(slot.key!==key)return {reason:'image-ref-mismatch'};
  bindings.delete(owner);
  if(![x,y].every(v=>Number.isInteger(v)&&v>=0&&v<=999))return {reason:'invalid-visual-coordinates'};
  const {boxes,view}=slot.frame;
  const snap=(fraction:number,size:number)=>Math.round((size-1)*fraction/999/view.step)*view.step;
  const px=snap(x,view.w),py=snap(y,view.h);
  const at=(u:number,v:number)=>boxes.filter(({rect:[l,t,r,b]})=>u>l&&u<r&&v>t&&v<b);
  const hits=at((view.w-1)*x/999,(view.h-1)*y/999),sampled=at(px,py);
  if(hits.length!==1||sampled.length!==1||sampled[0]!==hits[0]||!hits[0].points.includes(py*view.w+px))return {reason:'visual-hit-unverified'};
  return {ref:slot.ref,click:{view,box:hits[0],x:px,y:py,target:scope.target}};
}
export async function sampleFrame(page:Page,source:Source,signal:AbortSignal,point?:{x:number;y:number}):Promise<Frame|undefined>{
  const current=()=>!signal.aborted&&page.url()===source.url;
  if(!current())return;
  const session=await page.context().newCDPSession(page);
  const readFrame=async ():Promise<Frame|undefined>=>{
    const {frameTree:{frame}}=await session.send('Page.getFrameTree');
    const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId:frame.id});
    const handles=await Promise.all(source.ids.map(async id=>{
      const resolved=await session.send('DOM.resolveNode',{backendNodeId:id,executionContextId}).catch(()=>undefined);
      return resolved?.object.objectId;
    }));
    if(!current())return;
    const {result}=await session.send('Runtime.callFunctionOn',{executionContextId,returnByValue:true,
      arguments:[{value:point??null},...handles.map(objectId=>objectId?{objectId}:{value:null})],
      functionDeclaration:String(function(only:{x:number;y:number}|null,...els:(HTMLElement|null)[]){
        if(window.visualViewport?.scale!==1)return;
        const step=Math.max(5,Math.ceil(Math.sqrt(innerWidth*innerHeight/44000)));
        const cache=new Map<number,Element|null>();
        const view={step,origin:performance.timeOrigin,w:innerWidth,h:innerHeight,x:scrollX,y:scrollY,dpr:devicePixelRatio};
        return {view,rows:els.map(el=>{
          if(!el||!el.isConnected||el.getRootNode({composed:true})!==document||
            !(el.matches('a[href],button[type=button],input[type=text],input[type=search],textarea,[contenteditable],img')||
              (el instanceof HTMLButtonElement&&!el.form&&!el.hasAttribute('type')))||
            !el.checkVisibility({opacityProperty:true,visibilityProperty:true})||el.closest('[inert],:disabled,[aria-disabled=true]'))return null;
          const a=el instanceof HTMLAnchorElement?el:null;
          if(a&&(!/^https?:$/.test(a.protocol)||a.hasAttribute('download')))return null;
          const image=el instanceof HTMLImageElement?el:null;
          if(image&&(!image.complete||!image.currentSrc||!image.naturalWidth||image.useMap||image.isMap||
            image.closest('a,button,form,[contenteditable],label,[role=button],[role=link]')||
            getComputedStyle(image).cursor!=='pointer'||!image.parentElement))return null;
          const label=(image?.parentElement?.innerText??el.innerText).trim(),aria=el.getAttribute('aria-label'),title=el.title;
          if(!a&&!label&&!aria&&!title&&!image?.alt&&!el.isContentEditable&&!(el instanceof HTMLTextAreaElement||el instanceof HTMLInputElement))return null;
          for(let cur:Element|null=el;cur;){
            if(cur.closest('[inert],:disabled,[aria-disabled=true],input[type=password],input[type=file]'))return null;
            const root:Node=cur.getRootNode();
            if(root instanceof ShadowRoot&&root.mode!=='open')return null;
            cur=root instanceof ShadowRoot?root.host:null;
          }
          if(image&&label.length>200)return null;
          const identity=JSON.stringify([el.tagName,a?.href,a?.target,a?.rel,el.getAttribute('type'),label,aria,title,
            el.getAttribute('role'),el.getAttribute('aria-expanded'),el.getAttribute('aria-pressed'),el.getAttribute('name'),
            (image??el.querySelector('img'))?.alt,(image??el.querySelector('img'))?.currentSrc]);
          if(identity.length>(image?65536:4096))return null;
          const {left,top,right,bottom}=el.getBoundingClientRect();
          // A screenshot is a set of visible hit points, not permission for the rectangle behind an overlay.
          const points:number[]=[];
          const visit=(x:number,y:number)=>{
            if(x<=left||x>=right||y<=top||y>=bottom||x<0||x>=innerWidth||y<0||y>=innerHeight)return;
            const key=y*innerWidth+x;
            if(!cache.has(key)){
              let hit=document.elementFromPoint(x,y);
              while(hit?.shadowRoot){
                const child:Element|null=hit.shadowRoot.elementFromPoint(x,y);
                if(!child||child===hit)break;
                hit=child;
              }
              const boundary='a,button,input,select,textarea,[role=button],[contenteditable],iframe,label,[inert],[tabindex]';
              let owner=hit?.closest(boundary);
              while(hit&&!owner){
                const root:Node=hit.getRootNode();
                if(!(root instanceof ShadowRoot)||root.mode!=='open')break;
                hit=root.host;
                owner=hit.closest(boundary);
              }
              cache.set(key,owner??(hit instanceof HTMLImageElement?hit:null));
            }
            if(cache.get(key)===el)points.push(key);
          };
          if(only)visit(only.x,only.y);
          else for(let y=step*Math.ceil(Math.max(0,top)/step);y<Math.min(innerHeight,bottom);y+=step)
            for(let x=step*Math.ceil(Math.max(0,left)/step);x<Math.min(innerWidth,right);x+=step)visit(x,y);
          return points.length?{rect:[left,top,right,bottom],identity,points}:null;
        })};
      })});
    if(!result.value)return;
    const {view,rows}=result.value as {view?:View;rows:({rect:number[],identity:string,points:number[]}|null)[]};
    if(!view||!Object.values(view).every(Number.isFinite)||view.w<=0||view.h<=0||view.dpr<=0||rows.length!==source.ids.length)return;
    const boxes=rows.flatMap((row,i)=>{
      const id=source.ids.at(i);
      return id!==undefined&&row&&row.rect.every(Number.isFinite)?
      [{id,rect:row.rect,points:row.points,digest:createHash('sha256').update(row.identity).digest('hex')}]:[];
    });
    if(current())return {view,boxes};
  };
  return readFrame().finally(()=>session.detach().catch(()=>{}));
}
export function paired(a:Frame|undefined,b:Frame|undefined,width:number,height:number){
  if(!a||!b||JSON.stringify(a.view)!==JSON.stringify(b.view)||Math.abs(a.view.w*a.view.dpr-width)>2||
    Math.abs(a.view.h*a.view.dpr-height)>2)return;
  const boxes=a.boxes.flatMap(left=>{
    const right=b.boxes.find(r=>r.id===left.id&&r.digest===left.digest&&JSON.stringify(left.rect)===JSON.stringify(r.rect));
    if(!right)return [];
    const seen=new Set(right.points);
    const points=left.points.filter(p=>seen.has(p));
    return points.length?[{...left,points}]:[];
  });
  if(boxes.length||(!a.boxes.length&&!b.boxes.length))return {view:a.view,boxes};
}
export async function currentPoint(page:Page,c:Click,signal:AbortSignal){
  if(!c.box.points.includes(c.y*c.view.w+c.x))return false;
  const frame=await sampleFrame(page,{ids:[c.box.id],ref:'',documentId:'',url:page.url()},signal,{x:c.x,y:c.y});
  return frame?.boxes.length===1&&frame.boxes[0].digest===c.box.digest&&
    JSON.stringify(frame.view)===JSON.stringify(c.view)&&JSON.stringify(frame.boxes[0].rect)===JSON.stringify(c.box.rect);
}

type Point=Pick<Click,'x'|'y'|'target'>;
export const navigationKeys=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'] as const;
export type Gesture=({operation:'move';x:number;y:number}|{operation:'wheel';x:number;y:number;dx:number;dy:number}|
  {operation:'key';key:typeof navigationKeys[number]})&{view:View;documentId:string;url:string};
export function consumeGesture(owner:object,scope:Scope,args:{operation:string;image_ref:string;x?:number;y?:number;dx?:number;dy?:number;key?:string}):Gesture|undefined{
  const slot=bindings.get(owner);
  if(!slot?.source||slot.key!==args.image_ref||!scope.epoch||slot.scope.epoch!==scope.epoch||
    slot.scope.session!==scope.session||slot.scope.rid!==scope.rid||slot.scope.stamp!==scope.stamp||slot.scope.target!==scope.target)return;
  bindings.delete(owner);
  const view=slot.frame.view;
  const common={view,documentId:slot.source.documentId,url:slot.source.url};
  if(args.operation==='key'){
    const key=navigationKeys.find(k=>k===args.key);
    if(key&&args.x===undefined&&args.y===undefined&&args.dx===undefined&&args.dy===undefined)return {...common,operation:'key',key};
    return;
  }
  const coordinate=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=999;
  if(args.key!==undefined||!coordinate(args.x)||!coordinate(args.y))return;
  const x=Math.round((view.w-1)*args.x/999),y=Math.round((view.h-1)*args.y/999);
  if(args.operation==='move'&&args.dx===undefined&&args.dy===undefined)return {...common,operation:'move',x,y};
  const dx=args.dx??0,dy=args.dy??0;
  if(args.operation==='wheel'&&(dx||dy)&&[dx,dy].every(v=>Number.isInteger(v)&&Math.abs(v)<=100))
    return {...common,operation:'wheel',x,y,dx,dy};
}
type Input=({method:'drag';toX:number;toY:number}&Point)|{method:'pressKey';target:string;key:string}|({method:'scroll';dx:number;dy:number}&Point)|{method:'typeText';target:string;text:string}|({method:'mouseMove'|'click'}&Point);
function confirmedDispatch(ack:unknown){return !!ack && typeof ack==='object' && 'dispatched' in ack && ack.dispatched===true;}
async function scopedInput(input:Input,send:()=>Promise<void>){
  let used=false;
  const wasUsed=()=>used;
  const api=createCuaApi(async(op):ReturnType<CuaDispatch>=>{
    if(op.method==='getCapabilities')return {platform:'aegis-workpage',permissions:{accessibility:false,screenRecording:false},
      appLevelAccessibility:false,systemInput:false,keyboard:['window'],sessionLocked:null,methods:[input.method],coordinateSpace:'screenshot-pixels',browser:false};
    if(op.method==='getApp'&&op.params.selector==='Aegis')return {appHandle:'workpage',name:'Aegis',running:true};
    if(wasUsed()||op.method!==input.method||op.params.appHandle!=='workpage'||op.params.windowId!==input.target)throw Error('Unexpected CU target');
    switch(op.method){
      case 'drag':
        if(input.method!=='drag'||!('fromX'in op.params)||op.params.fromX!==input.x||op.params.fromY!==input.y||
          op.params.toX!==input.toX||op.params.toY!==input.toY||op.params.modifiers||op.params.relative)throw Error('Unexpected drag');
        break;
      case 'pressKey':
        if(input.method!=='pressKey'||op.params.key!==input.key||op.params.modifiers?.length)throw Error('Unexpected key');
        break;
      case 'typeText':
        if(input.method!=='typeText'||op.params.text!==input.text)throw Error('Unexpected text');
        break;
      default:
        if(!('x'in input)||!('x'in op.params)||op.params.relative||op.params.x!==input.x||op.params.y!==input.y)throw Error('Unexpected CU point');
        if(op.method==='scroll'&&(input.method!=='scroll'||op.params.deltaLinesX!==input.dx||op.params.deltaLinesY!==input.dy))throw Error('Unexpected CU wheel');
        if(op.method==='click'&&(op.params.mouseButton!=='left'||op.params.clickCount!==1||op.params.modifiers||op.params.holdMs!==undefined))throw Error('Unexpected CU click');
    }
    used=true;
    await send();
    return {dispatched:true,...input.method==='mouseMove'?{hoverRoute:'window-message',systemPointerMoved:false}:{}};
  });
  const win=await (await api.getApp('Aegis')).getWindow(input.target);
  const ack=input.method==='drag'?await win.drag([input.x,input.y],[input.toX,input.toY]):
    input.method==='pressKey'?await win.pressKey(input.key):
    input.method==='scroll'?await win.scroll({x:input.x,y:input.y,deltaLinesX:input.dx,deltaLinesY:input.dy}):
    input.method==='typeText'?await win.typeText(input.text):input.method==='click'?await win.click([input.x,input.y]):await win.mouseMove([input.x,input.y]);
  if(wasUsed() && confirmedDispatch(ack))return;
  throw new Error('No CU dispatch');
}
export function cuaType(target:string,text:string,send:(text:string)=>Promise<void>){
  return scopedInput({method:'typeText',target,text},()=>send(text));
}
export function cuaMove(target:string,x:number,y:number,send:(x:number,y:number)=>Promise<void>){
  return scopedInput({method:'mouseMove',target,x,y},()=>send(x,y));
}
export function cuaClick(c:Point,send:(x:number,y:number)=>Promise<void>){
  return scopedInput({...c,method:'click'},()=>send(c.x,c.y));
}

export async function gestureInput(page:Page,target:string,g:Gesture,signal:AbortSignal){
  const frame=await sampleFrame(page,{ids:[],ref:'',documentId:g.documentId,url:g.url},signal);
  if(!frame||JSON.stringify(frame.view)!==JSON.stringify(g.view))throw Error('stale-document');
  signal.throwIfAborted();
  if(g.operation==='key'){
    if(!navigationKeys.some(k=>k===g.key))throw Error('invalid-target');
    return scopedInput({method:'pressKey',target,key:g.key},()=>page.keyboard.press(g.key));
  }
  await cuaMove(target,g.x,g.y,async(x,y)=>{
    signal.throwIfAborted();
    await movePointer(page,x,y,signal);
  });
  if(g.operation==='wheel'){
    signal.throwIfAborted();
    await scopedInput({method:'scroll',target,x:g.x,y:g.y,dx:g.dx,dy:g.dy},()=>page.mouse.wheel(g.dx*40,g.dy*40));
  }
}

export function cuaDrag(from:Point,to:{x:number;y:number},send:()=>Promise<void>){
  return scopedInput({...from,method:'drag',toX:to.x,toY:to.y},send);
}

export async function movePointer(page:Page,x:number,y:number,signal:AbortSignal){
  signal.throwIfAborted();
  // A fresh Playwright lease does not know the previous pointer position.
  // Interpolating from (0, 0) can dismiss an already open hover menu.
  await page.mouse.move(x,y);
}
