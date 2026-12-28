import {test} from 'node:test';
import assert from 'node:assert/strict';
import {positionExecutionEvidence} from '../src/host/execution-prefix.ts';

const route={api:'openai-completions',baseUrl:'https://ollama.com/v1',id:'deepseek-v4.1-flash:1017'};
const staticText='policy\n\ntools';
const note='Recorded browser execution evidence, not a new task or live permission:\n{"kind":"aegis.workspace-open-evidence.v1","value":"unknown"}';
const header={role:'system',source:{kind:'system-prompt',sections:[{name:'aegis.workspace-open-evidence',state:'active',contentIndex:1}]},
  content:['policy',note,'tools'].map(text=>({type:'text',text}))};
const call={role:'assistant',tool_calls:[{id:'1'},{id:'2'}]};
const history=[{role:'user',content:'before'},{role:'assistant',content:'reply'},{role:'user',content:'now'}];
const tail=[call,...['1','2'].map(tool_call_id=>({role:'tool',tool_call_id,content:'{"status":"unknown"}'}))];
const body={messages:[{role:'system',content:header.content.map(x=>x.text).join('\n\n')},...history,...tail]};
const project=(b=body,h=header,r=route)=>positionExecutionEvidence(r,h,b) as typeof body;
test('changing execution facts keeps policy and old history cacheable without breaking parallel call/results',()=>{
  const before=structuredClone(body);
  const out=project();
  assert.deepEqual(out.messages,[{role:'system',content:staticText},...history,{role:'system',content:note},...tail]);
  assert.deepEqual(body,before);
  assert.equal(out.messages.at(-1),tail.at(-1));
  const follow={messages:[...body.messages,{role:'user',content:'next'}]};
  assert.deepEqual(project(follow).messages.slice(-2),[{role:'system',content:note},follow.messages.at(-1)]);
});
test('unknown routes, malformed groups, missing provenance and modified headers pass through untouched',()=>{
  for(const change of [{api:'other'},{baseUrl:'https://ollama.com.other/v1'},{id:'other'}])
    assert.equal(project(body,header,{...route,...change}),body);
  assert.equal(project(body,{...header,source:{kind:'user',sections:header.source.sections}}),body);
  for(const messages of [body.messages.slice(0,-1),[...body.messages,tail[1]!],body.messages.slice(1),[body.messages[0]!,...tail],
    [{role:'system',content:'policy'},...history,...tail]]){
    const request={messages}; assert.equal(project(request),request);
  }
});

test('Flash 1214 preserves history and final user or tool groups when execution evidence changes',()=>{
  const endpoint={...route,id:'deepseek-v4.1-flash:1214'};
  for(const suffix of [tail,[{role:'user',content:'stop'}]]){
    const input={messages:[body.messages[0]!,...history,...suffix]};
    const updated=structuredClone(header);
    updated.content[1]!.text=note.replace('unknown','failed');
    const edited={messages:[{role:'system',content:updated.content.map(x=>x.text).join('\n\n')},...input.messages.slice(1)]};
    const original=project(input,header,endpoint);
    const next=project(edited,updated,endpoint);
    assert.deepEqual(original.messages.slice(0,history.length+1),next.messages.slice(0,history.length+1));
    assert.deepEqual(next.messages,[{role:'system',content:staticText},...history,{role:'system',content:updated.content[1]!.text},...suffix]);
    assert.equal(project(input,header,{...endpoint,baseUrl:'https://other.test/v1'}),input);
    assert.equal(project(input,header,{...endpoint,id:endpoint.id+'-other'}),input);
  }
});
