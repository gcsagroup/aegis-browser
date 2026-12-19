import type {Page} from 'playwright-core';
import type {BrowserActionResult} from './actions.ts';
import type {WorkspaceScreenshotManifest} from './workspace-screenshot.ts';

type Candidate={id:number;kind:string;href?:string};
export function candidates(action:BrowserActionResult){
  const rows:Candidate[]=[];
  for(const n of action.nodes){
    if(n.in_viewport!==true||n.is_disabled!==false||n.is_sensitive_control||!Number.isSafeInteger(n.node_id))continue;
    const id=Number(n.node_id);
    if(n.kind===22&&n.link_url_complete===true&&typeof n.text==='string'&&n.text.length<1024&&/^https?:/.test(n.text))
      rows.push({id,kind:'a',href:n.text});
    if(n.kind===24&&(n.form_control_type===8||n.form_control_type===10))
      rows.push({id,kind:n.form_control_type===8?'search':'text'});
  }
  return rows.filter(n=>rows.filter(o=>o.kind===n.kind&&o.href===n.href).length===1).slice(0,32);
}

// Runs in the work page. Only ordinal positions and geometry are returned.
export function geometry(body:HTMLElement,rows:Candidate[]){
  const els=body.querySelectorAll('a[href],input');
  if(els.length>3000||window.visualViewport?.scale!==1)return null;
  const boxes=rows.map(row=>{
    const matches=Array.from(els).filter(e=>row.kind==='a'?e instanceof HTMLAnchorElement&&e.href===row.href:
      e instanceof HTMLInputElement&&e.type===row.kind);
    if(matches.length!==1)return null;
    const el=matches[0];
    if(el.matches(':disabled,[aria-disabled=true]')||!el.checkVisibility({opacityProperty:true,visibilityProperty:true}))return null;
    const r=el.getBoundingClientRect();
    const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    if(!hit||!el.contains(hit)||r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight||r.width<1||r.height<1)return null;
    return [r.left,r.top,r.right,r.bottom];
  });
  return {origin:performance.timeOrigin,x:scrollX,y:scrollY,w:innerWidth,h:innerHeight,dpr:devicePixelRatio,boxes};
}
type Frame=ReturnType<typeof geometry>;
export function align(rows:Candidate[],a:Frame,b:Frame,m:WorkspaceScreenshotManifest){
  if(!a||!b||![a.origin,a.x,a.y,a.w,a.h,a.dpr].every(Number.isFinite)||a.w<=0||a.h<=0||a.dpr<=0||
    Math.abs(a.w*a.dpr-m.width)>2||Math.abs(a.h*a.dpr-m.height)>2||
    !Array.isArray(a.boxes)||a.boxes.length!==rows.length||JSON.stringify(a)!==JSON.stringify(b))return [];
  return rows.flatMap((r,i)=>{
    const box=a.boxes.at(i);
    if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite))return [];
    const [l,t,x,y]=box;
    if(l<0||t<0||x>a.w||y>a.h||l>=x||t>=y)return [];
    const pct=[l/a.w,t/a.h,x/a.w,y/a.h].map(n=>Math.round(n*1000)/10);
    return [{observedNodeId:r.id,boxPercentLTRB:pct}];
  });
}
// APC and Blink expose the same DOM node ID. A selector match at the
// same coordinates is not identity when a page replaces a control.
function samePage(page:Page,url:string,signal:AbortSignal){return !signal.aborted && page.url()===url;}
async function matchHits(page:Page,rows:Candidate[],url:string,frame:NonNullable<Frame>,signal:AbortSignal){
  const session=await page.context().newCDPSession(page).catch(()=>null);
  if(!session)return null;
  try{
    if(!samePage(page,url,signal))return null;
    const boxes=await Promise.all(frame.boxes.map(async (box,i)=>{
      if(!box)return null;
      const [l,t,r,b]=box;
      const hit=await session.send('DOM.getNodeForLocation',{
        // Blink InspectorDOMAgent converts a document point to a frame
        // point. Keep screenshot boxes viewport-relative and unscaled.
        x:Math.floor(frame.x+(l+r)/2),y:Math.floor(frame.y+(t+b)/2),
      }).catch(()=>null);
      return hit&&hit.backendNodeId===rows.at(i)?.id?box:null;
    }));
    return !samePage(page,url,signal)?null:{...frame,boxes};
  }catch{return null;}finally{await session.detach().catch(()=>{});}
}
export async function sample(page:Page,rows:Candidate[],url:string,signal:AbortSignal){
  if(!rows.length||rows.length>32||!samePage(page,url,signal))return null;
  const frame=await page.locator('body').evaluate(geometry,rows,{timeout:300}).catch(()=>null);
  if(!frame||!samePage(page,url,signal)||frame.boxes.length!==rows.length)return null;
  const budget=AbortSignal.any([signal,AbortSignal.timeout(150)]);
  const pending=Promise.withResolvers<null>();
  const stop=()=>{pending.resolve(null);};
  budget.addEventListener('abort',stop,{once:true});
  try{return await Promise.race([matchHits(page,rows,url,frame,budget).catch(()=>null),pending.promise]);}
  finally{budget.removeEventListener('abort',stop);}
}
