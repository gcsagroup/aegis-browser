import {Context} from '@deepseek-ai/cordis';
import Data from '@deepseek-ai/dsh-session-data-persisted';
import Registry from '@deepseek-ai/dsh-session-projection';
import Prompt from '@deepseek-ai/dsh-system-prompt';
import Tools,{defineTool} from '@deepseek-ai/dsh-tools';
import * as Native from '@deepseek-ai/dsh-tool-registry-native';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import Llm,{createUserMessage} from '@deepseek-ai/dsh-llm';
import Agent from '@deepseek-ai/dsh-agent';
import Store from '@deepseek-ai/dsh-session-store';
import Loop from '@deepseek-ai/dsh-agent-loop';
import {FixtureModel} from './support/runtime.ts';
import {SessionId} from '@deepseek-ai/dsh-session';
import {ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm';

class EchoRequest extends FixtureModel {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (this.calls.length) return yield* super.stream(options);
    this.calls.push(options);
    yield {type:'block-start',index:0,blockType:'tool-call'};
    yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('one'),name:'echo',arguments:JSON.stringify({text:'old'})}};
    yield {type:'finish',reason:{kind:'tool-calls'}};
  }
}
const msg=(text:string)=>createUserMessage({content:[{type:'text',text}],source:{kind:'user'}});
import {registerConditionalTool,installToolPolicy} from '../src/host/tool-step.ts';
for(const phase of ['granted','hidden','retired','replaced','withdrawn','missing','other-agent']){
test("tool admission: "+phase,{timeout:5000},async t=>{
 const ctx=new Context();t.after(()=>ctx.fiber.dispose());
 for(const plugin of [Llm,Store,Data,Registry,Prompt,Tools,Native,Agent,Loop])await ctx.plugin(plugin,{});
 const adapter=new EchoRequest();
 ctx.llm.registerAdapter(['mock'],adapter);
 const agent=await ctx.agentLoop.create(SessionId('sample-'+phase),{provider:'mock',model:'fixture'});
 const errors:unknown[]=[],sent:string[]=[];ctx.on('agent/error',e=>{errors.push(e.error)});
 const echo=()=>defineTool({name:'echo',description:'echo',parameters:{text:{type:'string'}},
 output:{schema:{type:'string'},render:(_,v)=>[{type:'text',text:v}]},
 async execute(args){assert.ok(args.text);sent.push(args.text);return 'receipt-ok'}});
 const revoke=registerConditionalTool(ctx,echo(),{when:async input=>{
  await Promise.resolve();assert.equal(input.modelSelection.provider,'mock');
  return phase!=='hidden' && input.agent===agent;
 }});
 const owner=phase==='other-agent'?await ctx.agentLoop.create(SessionId('other'),{provider:'mock',model:'fixture'}):agent;
 if(phase!=='missing')installToolPolicy(owner,{select:tools=>phase==='retired'?[]:tools,
 project:s=>({...s,description:'test',name:'forbidden'}),
 async execute(input,next){
 if(phase==='withdrawn'||phase==='replaced'){revoke();if(phase==='replaced')ctx.tools.register(echo())}
 return next();
 }});
 agent.followup(msg('start'));await agent.whenIdle();
 assert.deepEqual(errors,[]);
 const visible=['granted','withdrawn','replaced'].includes(phase);
 assert.deepEqual(adapter.calls[0].tools?.map(t=>[t.name,t.description])??[],visible?[['echo','test']]:[]);
 assert.deepEqual(sent,phase==='granted'?['old']:[]);
 assert.equal(adapter.calls.length,2);
 assert.match(JSON.stringify(adapter.calls[1].messages),phase==='granted'?/receipt-ok/:/unknown.tool|not found|not available/i);
})}
for(const phase of ['user','hook','invalid-page','normal'] as const)test("claimed input: "+phase,{timeout:5000},async t=>{
 const ctx=new Context();t.after(()=>ctx.fiber.dispose());
 for(const plugin of [Llm,Store,Data,Registry,Prompt,Tools,Native,Agent,Loop])await ctx.plugin(plugin,{});
 const adapter=new FixtureModel();
 ctx.llm.registerAdapter(['mock'],adapter);
 const agent=await ctx.agentLoop.create(SessionId('sample-'+phase),{provider:'mock',model:'fixture'});
 installToolPolicy(agent,{select:tools=>tools,execute:(_,next)=>next()});
 let first=true;
 ctx.on('agent/pre-step',async(e,next)=>{
 if(first){first=false;
 agent.followup(msg('queued'));
 if(phase==='invalid-page')throw Error('page no longer eligible');
 if(phase!=='normal')agent.cancel({kind:phase,reason:'test'},{keepInbox:true});
 }
 return next();
 });
 agent.followup(msg('canceled'));await agent.whenIdle();
 agent.followup(msg('after'));await agent.whenIdle();
 const events=agent.session.snapshotEvents();
 const delivered=events.flatMap(e=>e.type==='user/message'&&e.data.source.kind==='user'?e.data.content.flatMap(b=>b.type==='text'?[b.text]:[]):[]);

 assert.deepEqual(delivered,phase==='normal'?['canceled','queued','after']:['queued','after']);
 assert.equal(adapter.calls.length,delivered.length);
 if(phase!=='normal')for(const request of adapter.calls)assert.doesNotMatch(JSON.stringify(request.messages),/canceled/);
});
