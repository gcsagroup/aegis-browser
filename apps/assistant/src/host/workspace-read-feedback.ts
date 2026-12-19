import {pageReadMeta,type BrowserPageQuery,type BrowserPageSection} from '../browser/page-read.ts';
import type {WorkspaceReadResult} from '../browser/workspace.ts';

export function workspaceReadMeta(value:string,target:string|undefined,kind?:string) {
  if (!target || (kind !== undefined && kind !== 'read')) return null;
  try {
    const page:WorkspaceReadResult = JSON.parse(value);
    if (page.operation !== 'read' || page.sourceId !== target || !page.view.text.trim()) return null;
    return pageReadMeta(page,'read');
  } catch { return null; }
}

export function sectionReadQuery(section:BrowserPageSection,contentVersion:string):BrowserPageQuery {
  return {kind:'read',sectionIndex:section.index,offset:section.start,contentVersion};
}

/** Model-only projection of native-client's validated snapshot. A section
 * locator cannot grant access or advance the target to another document. */
export function workspaceReadFeedback(value:string,kind?:string,target?:{target_id?:string;target_stamp?:string}):string {
  let page:WorkspaceReadResult;
  try { page=JSON.parse(value); } catch { return value; }
  if(page?.operation!=='read' || !Array.isArray(page.view?.sections))return value;
  // A successful read attests the requested snapshot, never a previous tab's controls.
  if(target?.target_id && target.target_id===page.sourceId && target.target_stamp){
    const observeQuery={target_id:page.sourceId,target_stamp:page.refreshedTargetStamp ?? target.target_stamp};
    page=Object.assign({},page,{observeQuery});
    value=JSON.stringify(page);
  }
  const {sections,contentVersion}=page.view;
  if(kind===undefined || kind==='read'){
    // A complete extraction describes the text snapshot, not visual readiness.
    const v=page.view;
    if(sections.length || v.status!=='complete' || v.scanTruncated!==false || v.offset!==0 ||
        v.nextOffset!==null || v.endOffset!==v.totalBytes || typeof v.text!=='string' ||
        Buffer.byteLength(v.text)!==v.totalBytes || !/^[\p{P}\s]*$/u.test(v.text))return value;
    const extractedText={scope:'snapshot',kind:v.text.trim()?'punctuation-only':'empty'};
    return JSON.stringify({...page,extractedText});
  }
  if(kind!=='find' && kind!=='outline')return value;
  if(!/^[a-f0-9]{64}$/.test(contentVersion) || !sections.some(s=>s.start<s.availableEnd))return value;
  return JSON.stringify({...page,view:{...page.view,sections:sections.map(section=>{
    if(section.start>=section.availableEnd)return section;
    return {...section,readQuery:sectionReadQuery(section,contentVersion)};
  })}});
}
