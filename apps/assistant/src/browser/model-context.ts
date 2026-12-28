import {BROWSER_TURN_SCHEMA,type BrowserTurnPayload} from './turn-context.ts';

export const BROWSER_MODEL_CONTEXT_SCHEMA='aegis.browser-model-context.v2';
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

/** Model-only scope names. Native wire/capture receipts and authorization stay unchanged. */
export function projectBrowserModelContext<T extends Pick<BrowserTurnPayload,'schema'|'status'|'capabilities'>>(value:T) {
  const {schema:_schema,status,capabilities,...material}=value;
  const {webSearch,...sourceAccess}=capabilities;
  return {schema:BROWSER_MODEL_CONTEXT_SCHEMA,...material,sourceScope:{status,capabilities:sourceAccess},searchConfigured:webSearch};
}

/** Decode presentation for existing bounded consumers, never for live grants.
 * A new malformed format cannot fall back to conflicting legacy global flags. */
export function decodeBrowserModelContext(value:unknown):Record<string,unknown>|undefined {
  if(!object(value))return;
  if(value.schema===BROWSER_TURN_SCHEMA)return value;
  if(value.schema!==BROWSER_MODEL_CONTEXT_SCHEMA||'status' in value||'capabilities' in value
    ||typeof value.searchConfigured!=='boolean'||!object(value.sourceScope))return;
  const scope=value.sourceScope,access=scope.capabilities;
  if(Object.keys(scope).length!==2||!['ready','not-shared','unavailable'].includes(String(scope.status))||!object(access)
    ||![access.webpage,access.selection,access.screenshot,access.pageActions].every(flag=>typeof flag==='boolean')
    ||Object.entries(access).some(([key,flag])=>!['webpage','selection','screenshot','pageActions','pageRead','linkedActions'].includes(key)||typeof flag!=='boolean'))return;
  const {schema:_schema,sourceScope:_scope,searchConfigured,...material}=value;
  return {schema:BROWSER_TURN_SCHEMA,...material,status:scope.status,capabilities:{...access,webSearch:searchConfigured}};
}
