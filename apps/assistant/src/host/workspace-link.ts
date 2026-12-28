import {createHash} from 'node:crypto';
import type {WorkspaceActionQuery,WorkspaceActionResult,WorkspaceResult} from '../browser/workspace.ts';
import {isIP} from 'node:net';
import {APC_ANCHOR,type BrowserActionResult} from '../browser/actions.ts';
import {describeViewport} from './action-tools.ts';
import {isPublicFirecrawlUrl} from './firecrawl.ts';

// Alternatives only. Neither path carries a grant, replays the click or
// decides whether the current document can be replaced.
function destinations(page: Pick<WorkspaceActionResult,'targetId'|'targetStamp'>, url:string) {
  return {
    navigateDestination:{tool:'browser_workspace',arguments:{
      operation:'navigate',target_id:page.targetId,target_stamp:page.targetStamp,url}},
    openDestination:{tool:'browser_workspace',arguments:{operation:'open',url}},
  };
}

// Use the same public link checks as redirect recovery. Never replay a
// popup (it may be a form), or infer ownership from a URL.
export function requestedDestination(page: WorkspaceActionResult,url:string){
  if(url===page.action.url||Buffer.byteLength(url)>2048||!isPublicFirecrawlUrl(url))return;
  const link=new URL(url);
  if(link.protocol!=='https:'||link.href!==url||link.port||link.username||link.password||
      url.includes('?')||url.includes('#')||isIP(link.hostname)||!link.hostname.includes('.')||
      link.hostname.endsWith('.'))return;
  return destinations(page,url).navigateDestination;
}

export function workspaceViewport<T extends BrowserActionResult>(result:T, page:WorkspaceActionResult){
  const view=describeViewport(result,32);
  const source=URL.parse(result.url);
  if(!source||!view.newTabLinks?.length||!result.inputStopped||
      !result.ref||result.sourceId!==page.targetId||result.documentId!==page.documentId)return view;
  const openTargets=new Set<number>();
  let remaining=2048;
  const newTabLinks=view.newTabLinks.map(link=>{
    const matches=view.nodes.filter(node=>node.node_id===link.node_id);
    const node=matches.at(0);
    if(typeof link.node_id!=='number'||matches.length!==1||!node||node.kind!==APC_ANCHOR||node.link_url_complete!==true
      ||node.is_disabled===true||!isPublicFirecrawlUrl(node.text))return link;
    const target=new URL(node.text);
    if(target.origin===source.origin||target.href!==node.text||target.port||isIP(target.hostname)
      ||!target.hostname.includes('.')||target.hostname.endsWith('.'))return link;
    const size=Buffer.byteLength(node.text);
    if(size>remaining)return link;
    remaining-=size;
    openTargets.add(link.node_id);
    return {...link,clickPopup:'denied-cross-origin',...destinations(page,node.text)};
  });
  // Chromium cannot claim a cross-origin popup. Keep native IDs for hover,
  // but do not advertise a second click route via the anchor or its caption.
  const nodes=view.nodes.map(node=>{
    if(typeof node.click_target_node_id!=='number'||!openTargets.has(node.click_target_node_id))return node;
    const {click_target_node_id:target,...rest}=node;
    return {...rest,openTarget:target,clickPopup:'denied-cross-origin'};
  });
  return {...view,nodes,newTabLinks:newTabLinks.filter((link,i)=>i<6||'openDestination' in link)};
}

// Only a complete, visible anchor is eligible. A fresh observation supplies
// the URL. A fingerprint from the prior view guards against recycled IDs.
function anchor(node:Record<string,unknown>){
  if(node.kind!==APC_ANCHOR||node.link_url_complete!==true||node.in_viewport!==true||
    node.is_disabled===true||node.is_sensitive_control===true||node.node_id!==node.click_target_node_id||
    typeof node.text!=='string'||node.text.length>2048)return;
  return createHash('sha256').update(node.text).digest('hex');
}

// The index stores neither
// URLs nor grants. Even a matching reference never causes an implicit open.
export function workspacePopupIndex(){
  const latest=new WeakMap<object,{session:string;epoch?:string;target:string;stamp:string;doc:string;url:string;ref:string;links:Map<number,string>}>();
  const turns=new WeakMap<object,Map<string,{session:string;epoch:string|undefined;stamp:string;ref:string;ids:Set<number>}>>();
  function remember(turn:object,session:string,epoch:string|undefined,observation?:import('../browser/workspace.ts').WorkspaceActionResult){
    if(!observation)return;
    const {targetId,targetStamp,action}=observation;
    if(action.status!=='observed'||!action.ref)return;
    const pages=turns.get(turn)??new Map();
    const ids=new Set<number>();
    const links=new Map<number,string>();
    latest.delete(turn);
    if(action.inputStopped&&action.documentId===observation.documentId&&action.sourceId===targetId){
      for(const node of action.nodes){
        if(typeof node.node_id!=='number')continue;
        const hash=anchor(node);
        if(hash)links.set(node.node_id,links.has(node.node_id)?'':hash);
      }
      if(links.size)latest.set(turn,{session,epoch,target:targetId,stamp:targetStamp,doc:action.documentId,url:action.url,ref:action.ref,links});
    }
    for(const node of action.nodes){
      if('openTarget' in node&&typeof node.node_id==='number')ids.add(node.node_id);
    }
    pages.delete(targetId);
    if(ids.size){
      if(pages.size>=32){
      const oldest=pages.keys().next();
      if(!oldest.done)pages.delete(oldest.value);
    }
      pages.set(targetId,{session,epoch,stamp:targetStamp,ref:action.ref,ids});
      turns.set(turn,pages);
    }
  }
  function matches(turn:object,session:string,epoch:string|undefined,target:string,stamp:string,ref:string,id:number){
    const page=turns.get(turn)?.get(target);
    return !!page&&page.session===session&&page.epoch===epoch&&page.stamp===stamp&&page.ref===ref&&page.ids.has(id);
  }
  function recovery(turn:object,session:string,epoch:string|undefined,q:WorkspaceActionQuery,
    receipt:WorkspaceResult & {nextObservation?:WorkspaceActionResult},current:boolean){
    if(!current||!epoch||q.operation!=='click'||typeof q.nodeId!=='number'||q.button==='right'||q.clickCount||
      receipt.operation!=='action'||!('action' in receipt)||receipt.action.status!=='unknown'||
      receipt.action.failureCode!=='kServerRedirectNotCommitted')return;
    const prior=latest.get(turn),after=receipt.nextObservation;
    if(!prior||prior.session!==session||prior.epoch!==epoch||prior.ref!==q.ref||
      prior.target!==receipt.targetId||prior.stamp!==receipt.targetStamp||prior.doc!==receipt.documentId||
      receipt.action.sourceId!==prior.target||receipt.action.documentId!==prior.doc||receipt.action.url!==prior.url||
      !after||!after.targetStamp||!after.action.ref||after.action.url!==prior.url||after.targetId!==prior.target||after.documentId!==prior.doc||
      after.action.sourceId!==prior.target||after.action.documentId!==prior.doc||
      after.action.status!=='observed'||!after.action.inputStopped)return;
    const hash=prior.links.get(q.nodeId);
    const nodes=after.action.nodes.filter(n=>n.node_id===q.nodeId);
    const node=nodes.at(0);
    if(!hash||nodes.length!==1||!node||anchor(node)!==hash)return;
    const url=node.text;
    if(typeof url!=='string'||!requestedDestination(after,url))return;
    return {source:'reobserved-anchor',dispatchScope:'alternative-navigation',dispatch:'not-dispatched',
      ...destinations(after,url)};
  }
  return {remember,matches,recovery};
}

// Compare already authorized observations only. A changed URL alone cannot
// establish how a redirect happened or grant access to another document.
export function describeLocation(expected:string|undefined,actual:string):string{
  const source=expected&&URL.parse(expected),target=URL.parse(actual);
  if(!source||!target)return '请求目标地址无法比对。';
  if(source.href===target.href)return '页面当前地址与请求目标地址一致。';
  if(source.hostname!==target.hostname)return '页面与请求目标的站点不同，请核对实际落点。';
  if(source.protocol==='http:'&&target.protocol==='https:'&&!source.port&&!target.port){
    source.protocol='https:';
    if(source.href===target.href)return '页面地址仅由 HTTP 变为 HTTPS。';
  }
  return '页面当前地址与请求目标地址不同，请核对实际落点。';
}
