import {parseWorkspaceReceipt,type WorkspaceReceipt} from './workspace.ts';

const KIND='aegis-workspace-open-result';
type TextPart={readonly type:string;readonly text?:unknown};
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

export function isWorkspaceOpenCall(name:unknown,args:unknown):boolean {
  if(name!=='browser_workspace'||typeof args!=='string'||args.length>8192)return false;
  try {const value:unknown=JSON.parse(args);return object(value)&&value.operation==='open';}catch{return false;}
}

export function isWorkspaceOpenMeta(value:unknown):boolean {
  return object(value)&&value.kind===KIND;
}

/** Durable display facts only. Neither the envelope nor a historical stamp grants live access. */
export function readWorkspaceOpenResult(content:unknown,meta?:unknown):WorkspaceReceipt|undefined {
  if(meta!==undefined&&meta!==null){
    if(!object(meta)||Object.keys(meta).length!==3||meta.kind!==KIND||meta.version!==1)return;
    return parseWorkspaceReceipt(meta.receipt,'open');
  }
  if(!Array.isArray(content)||content.length>64)return;
  let text='';
  for(const block of content as TextPart[]){
    if(!object(block))return;
    if(block.type!=='text')continue;
    if(typeof block.text!=='string'||block.text.length>120_000-text.length)return;
    text+=block.text;
  }
  try{return parseWorkspaceReceipt(JSON.parse(text),'open');}catch{return;}
}

/** DSH output.presentationMeta must return JSON even for a multi-operation tool.
 * The SDK owns post-policy replacement/cancellation; never restore this from a cached result. */
export function workspaceOpenMeta(value:string){
  const receipt=readWorkspaceOpenResult([{type:'text',text:value}]);
  return {kind:KIND,version:1,receipt:receipt?{...receipt,navigation:{...receipt.navigation},presentation:{...receipt.presentation}}:null};
}
