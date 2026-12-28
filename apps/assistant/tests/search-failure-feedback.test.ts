import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {JSDOM} from 'jsdom';
import {createTurnEvidence,hasViewableEvidence} from '../src/client/turn-evidence.ts';
import type {TurnEvidence} from '../src/client/transcript.ts';
import {installDialogSupport} from './support/dialog.ts';

const failed=(code='AEGIS_SEARCH_NETWORK')=>({key:'1:1:failed',display:{sources:[],truncated:false,completedAt:1790000000000,error:code}});
const empty={key:'1:2:empty',display:{sources:[],truncated:false,completedAt:1790000000001}};
const actual={key:'1:3:actual',display:{sources:[{url:'https://example.org/real',title:'实际资料'}],truncated:false,completedAt:1790000000002}};
function setup(t:TestContext){
  const dom=new JSDOM('<!doctype html><body></body>');installDialogSupport(dom.window);
  const opened:string[]=[];const view=createTurnEvidence(dom.window.document,url=>opened.push(url));dom.window.document.body.append(view.element);
  t.after(()=>{view.dispose();dom.window.close();});
  return {dom,view,opened,button:()=>view.element.querySelector<HTMLButtonElement>('.source-toggle')!,status:()=>view.element.querySelector<HTMLElement>('.search-status')};
}

test('completed answers suppress only the standalone retrieval warning, including across version switches', t=>{
  const {view,status,button}=setup(t);
  for(const evidence of [{searches:[failed()]},{searches:[],pageReadFailed:true}]){
    view.update(evidence,false,undefined,true);
    assert.equal(view.element.hidden,true);assert.equal(status()!.textContent,'');
    view.update(evidence);assert.equal(status()!.hidden,false);assert.ok(status()!.textContent);
    view.update({searches:[failed(),actual]},false,undefined,true);
    assert.equal(button().hidden,false);assert.equal(view.element.querySelectorAll('a').length,1);
  }
});

test('a search failure with no material is visible without offering an empty sources dialog',t=>{
  const {view,button,status,opened}=setup(t),evidence={searches:[failed()]};view.update(evidence);
  assert.equal(hasViewableEvidence(evidence),false);assert.equal(view.element.hidden,false);
  assert.ok(status());assert.equal(status()!.hidden,false);assert.equal(status()!.textContent,'搜索遇到问题');assert.equal(status()!.getAttribute('role'),'status');
  assert.equal(button().hidden,true);button().click();assert.equal(view.element.querySelector('dialog')!.open,false);assert.deepEqual(opened,[]);
});

test('a failure followed by a successful empty result remains distinct from successful source material',t=>{
  const {dom,view,button,status}=setup(t);view.update({searches:[failed(),empty]});assert.equal(view.element.hidden,false);assert.equal(status()?.hidden,false);
  view.update({searches:[failed(),actual]});assert.equal(hasViewableEvidence({searches:[failed(),actual]}),true);assert.equal(status()!.hidden,true);assert.equal(button().hidden,false);
  button().click();const dialog=view.element.querySelector('dialog')!;assert.equal(dialog.open,true);
  const link=view.element.querySelector<HTMLAnchorElement>('a')!;link.focus();assert.equal(view.element.querySelectorAll('a').length,1);
  assert.equal(view.element.querySelectorAll('.search-sources').length,2,'the earlier failure remains in the sources record');
  view.update({searches:[failed()]});assert.equal(dialog.open,false);assert.equal(button().hidden,true);assert.notEqual(dom.window.document.activeElement,button(),'closing an empty version cannot focus its hidden source button');assert.equal(status()!.hidden,false);
});

for(const code of ['search-interrupted','AEGIS_SEARCH_CANCELED','ABORTED','ABORTED_BEFORE_DISPATCH'])test(`cancellation marker ${code} is not relabeled a search service failure`,t=>{
  const {view,status}=setup(t);view.update({searches:[failed(code)]});assert.equal(view.element.hidden,true);assert.equal(status()?.hidden??true,true);
  view.update({searches:[failed(code),failed('AEGIS_SEARCH_TIMEOUT')]});assert.equal(view.element.hidden,false);assert.equal(status()?.textContent,'搜索遇到问题');
});

test('empty success, truncation, page read gaps and fresh turns do not manufacture search failures',t=>{
  const {view,status}=setup(t);
  const cases:TurnEvidence[]=[{searches:[]},{searches:[empty]},{searches:[{...empty,display:{...empty.display,truncated:true}}]},
    {searches:[],pageReadUnknown:true},{searches:[],browser:{label:'未读',details:'',unavailable:true}}];
  for(const evidence of cases){view.update({searches:[failed()]});view.update(evidence);assert.equal(view.element.hidden,true);assert.equal(status()?.hidden??true,true);}
});

test('the short status does not expose failure text and repeated projections keep its node stable',t=>{
  const {view,status}=setup(t),evidence={searches:[failed('PRIVATE_QUERY https://bad.test/?token=PRIVATE_SECRET')]};view.update(evidence);
  assert.ok(status());assert.equal(status()!.textContent,'搜索遇到问题');assert.doesNotMatch(view.element.textContent!,/PRIVATE|bad.test|token=/);
  const node=status()!;view.update(evidence);assert.equal(status(),node);assert.equal(node.textContent,'搜索遇到问题');
});