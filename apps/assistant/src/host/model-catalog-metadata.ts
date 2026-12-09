import type {Context} from '@deepseek-ai/cordis';
import type {ModelCatalog,ModelCatalogModel} from '@deepseek-ai/dsh-api-session-controller/types';
import {ReasoningEffortId} from '@deepseek-ai/dsh-llm';
import type {PiAiProviderProfile} from '@deepseek-ai/dsh-llm-pi-ai';
import {credentialRef} from '@deepseek-ai/dsh-credentials';
import {discoverCloudCapacities} from './model-capacity.ts';
import {ollamaReasoning} from './ollama-thinking.ts';

const MAX_LOOKUPS=32,MAX_ENTRIES=4096,TTL_MS=300_000,UNKNOWN_TTL_MS=30_000;
interface Entry {fingerprint:string;expires:number;reasoning:ModelCatalogModel['reasoning']}
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

/** UI discovery only. Never changes an Agent, adapter, settings or default.
 * The actual send still validates its final selection through the Controller.
 * Cache ownership ends with the Profile's authenticated HTTP bridge. */
export function createModelCatalogMetadata(host:Context){
  const cache=new Map<string,Entry>();let disposed=false;
  return {
    dispose(){disposed=true;cache.clear();},
    async enrich(catalog:ModelCatalog,signal:AbortSignal):Promise<ModelCatalog>{
      signal.throwIfAborted();if(disposed)return catalog;
      const descriptor=host.settings.describe().find(row=>row.ns==='model-providers');
      if(!object(descriptor?.value)||!object(descriptor.value.providers))return catalog;
      const providers=descriptor.value.providers as Record<string,PiAiProviderProfile>,now=Date.now(),allowed=new Set<string>();
      const active=AbortSignal.any([signal,AbortSignal.timeout(15_000)]);
      for(const group of catalog.groups)for(const model of group.models)allowed.add(JSON.stringify([group.id,model.id]));
      for(const [key,row] of cache)if(!allowed.has(key)||row.expires<=now)cache.delete(key);
      const fingerprint=(route:PiAiProviderProfile,id:string)=>JSON.stringify([route.api,route.baseURL,route.apiKeyEnv,id,route.models?.find(model=>model.id===id)?.reasoningEfforts]);
      let remaining=MAX_LOOKUPS;
      for(const group of catalog.groups){
        signal.throwIfAborted();if(active.aborted)break;
        const route=providers[group.id];
        if(!route||route.api!=='openai-completions'||route.baseURL?.replace(/\/$/,'')!=='https://ollama.com/v1')continue;
        const missing=group.models.filter(model=>!model.reasoning&&route.models?.some(row=>row.id===model.id&&row.reasoningEfforts===undefined)
          &&cache.get(JSON.stringify([group.id,model.id]))?.fingerprint!==fingerprint(route,model.id)).slice(0,remaining);
        if(!missing.length)continue;remaining-=missing.length;
        try{
          const apiKey=route.apiKeyEnv?(await host.credentials.resolve(credentialRef(route.apiKeyEnv)))?.value:undefined;
          const result=await discoverCloudCapacities(missing.map(model=>({id:model.id})),route.baseURL,apiKey,active);
          signal.throwIfAborted();if(disposed)return catalog;
          // A later configuration wins; do not publish old provider facts under
          // its replacement's route or credentials.
          if(host.settings.describe().find(row=>row.ns==='model-providers')?.revision!==descriptor.revision)return await host.sessionController.modelCatalog();
          for(const model of missing){
            const detail=result.models.find(row=>row.id===model.id),mapped=detail?.thinking&&ollamaReasoning(detail.thinking);
            const reasoning=mapped&&mapped.reasoningEfforts?{efforts:Object.keys(mapped.reasoningEfforts).map(id=>({id:ReasoningEffortId(id),name:id})),
              ...mapped.defaultEffort?{defaultEffort:ReasoningEffortId(mapped.defaultEffort)}:{}}:undefined;
            const key=JSON.stringify([group.id,model.id]);cache.delete(key);
            cache.set(key,{fingerprint:fingerprint(route,model.id),expires:Date.now()+(detail?.thinking?TTL_MS:UNKNOWN_TTL_MS),reasoning});
            if(cache.size>MAX_ENTRIES)cache.delete(cache.keys().next().value!);
          }
        }catch{signal.throwIfAborted();} // Unknown metadata does not remove a saved model.
      }
      if(host.settings.describe().find(row=>row.ns==='model-providers')?.revision!==descriptor.revision)return await host.sessionController.modelCatalog();
      return {...catalog,groups:catalog.groups.map(group=>({...group,models:group.models.map(model=>{
        const route=providers[group.id];if(model.reasoning||!route||route.models?.find(row=>row.id===model.id)?.reasoningEfforts!==undefined)return model;
        const row=cache.get(JSON.stringify([group.id,model.id]));
        return row?.reasoning&&row.expires>Date.now()&&row.fingerprint===fingerprint(route,model.id)?{...model,reasoning:row.reasoning}:model;
      })}))};
    },
  };
}
