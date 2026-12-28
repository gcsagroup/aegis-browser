import {selectSourceImages} from '../src/images/source-images.ts';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { startAssistantHost } from '../src/host/host.ts';
import { parseCompanyModelConfig } from '../src/host/company-model.ts';
import { parseFirecrawlMcpConfig } from '../src/host/firecrawl.ts';
import {publicMapSchema} from '../src/host/firecrawl-contract.ts';
import { FixtureModel, inProcessCarrier, publishedClientModules, waitFor } from './support/runtime.ts';
import { createTestClient } from './support/client.ts';
import {projectTranscript} from '../src/client/transcript.ts';
import {publicReadOutcome} from '../src/public-read.ts';
import {normalizeSearchSources} from '../src/search/types.ts';

const prefix = 'mcp__firecrawl-public__';

test('a successful MCP reply containing a blocked page is a failed target read, with separate actual search receipts', {timeout: 30_000}, async t => {
  const h = await run(t, [{name: prefix + 'firecrawl_scrape', args: {url: 'https://public.example.test/challenged?token=SECRET'}},
    {name: 'web_search', args: {query: 'controlled independent source'}}], {search: true});
  const facts = (call: GenerateOptions) => call.messages.flatMap(message => {
    const source = message.source as {kind?: string; sections?: {name: string; text: string}[]} | undefined;
    return source?.kind === 'runtime-context' ? (source.sections ?? []).filter(s => s.name === 'aegis.public-read-receipts').map(s => s.text) : [];
  }).at(-1) ?? '';
  assert.match(facts(h.model.calls[1]!), /"outcome":"failed"/);
  assert.match(facts(h.model.calls[1]!), /"searchAttempts":\[\]/);
  assert.doesNotMatch(facts(h.model.calls[1]!), /SECRET|PRIVATE|VERIFICATION WALL/);
  assert.match(facts(h.model.calls[2]!), /"searchAttempts":\[\{[^\]]*"outcome":"returned"/);
  const raw = h.events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'research-1');
  assert.ok(raw?.type === 'tool/result' && !raw.data.message.isError, 'MCP success stays an RPC fact, not proof of usable body');
  const row = projectTranscript(h.events).rows.find(row => row.kind === 'turn');
  assert.ok(row?.kind === 'turn' && row.evidence.pageReadFailed);
  assert.deepEqual(row.evidence.failedReadHosts, ['public.example.test']);
  assert.equal(row.notice, '', 'the read failure fact does not add a duplicate notice banner');
  assert.doesNotMatch(JSON.stringify({notice: row.notice, hosts: row.evidence.failedReadHosts}), /SECRET|PRIVATE|VERIFICATION WALL/);
});

for(const [path,outcome] of [['empty-markdown','empty'],['blank-markdown','empty'],
  ['empty-with-large-warning','empty'],['usable-with-render-warning','returned']] as const)
  test(`public read receipts distinguish ${path} through the official MCP and next model request`, {timeout:30_000}, async t=>{
    const h=await run(t,[{name:prefix+'firecrawl_scrape',args:{url:'https://public.example.test/'+path}}]);
    const raw=h.events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='research-1');
    assert.ok(raw?.type==='tool/result'&&raw.data.message.isError===false,'empty body must not rewrite successful MCP transport');
    assert.equal(publicReadOutcome(raw.data.message),outcome);
    const section=h.model.calls[1]!.messages.flatMap(message=>{
      const source=message.source as {kind?:string;sections?:{name:string;text:string}[]}|undefined;
      return source?.kind==='runtime-context'?(source.sections??[]).filter(part=>part.name==='aegis.public-read-receipts'):[];
    }).at(-1);
    assert.ok(section,'the real next model request must receive the current read receipt');
    assert.match(section.text,new RegExp('"outcome":"'+outcome+'"'));
    assert.match(section.text,/"searchAttempts":\[\]/);
    const row=projectTranscript(h.events).rows.find(item=>item.kind==='turn');
    assert.ok(row?.kind==='turn');
    assert.deepEqual(row.operations?.filter(item=>item.category==='read').map(item=>item.state),[outcome==='empty'?'empty':'succeeded']);
    assert.equal(row.evidence.pageReadFailed,undefined,'empty body is not an explicit blocked-site fact');
    assert.equal(row.evidence.failedReadHosts,undefined);
    if(path==='empty-with-large-warning'){
      const body=raw.data.message.content.flatMap(block=>block.type==='text'?[block.text]:[]).join('\n');
      assert.ok(Buffer.byteLength(body)<=120000);
      const document=JSON.parse(body) as {markdown:string;truncated:boolean};
      assert.equal(document.markdown,'');
      assert.equal(document.truncated,true,'an oversized envelope still goes through the actual bounded projection');
    }
    const terminal=h.events.findLast(event=>event.type==='turn/end');
    assert.ok(terminal?.type==='turn/end'&&terminal.data.reason.kind==='completed','a returned empty body leaves the model a normal next step');
    assert.deepEqual(h.remote.map(call=>call.name),['firecrawl_scrape'],'the Host must not invent retries or a second acquisition route');
  });

test('an empty read and later usable body keep separate same-turn facts and do not leak into the next turn', {timeout:30_000}, async t=>{
  const h=await run(t,[{name:prefix+'firecrawl_scrape',args:{url:'https://public.example.test/empty-markdown'}},
    {name:prefix+'firecrawl_scrape',args:{url:'https://public.example.test/docs'}}]);
  const facts=(call:GenerateOptions)=>call.messages.flatMap(message=>{
    const source=message.source as {kind?:string;sections?:{name:string;text:string}[]}|undefined;
    return source?.kind==='runtime-context'?(source.sections??[]).filter(section=>section.name==='aegis.public-read-receipts').map(section=>section.text):[];
  }).at(-1)!;
  const attempts=(call:GenerateOptions)=>JSON.parse(facts(call).split('\n')[1]!) as {attempts:{callId:string;outcome:string}[]};
  assert.deepEqual(attempts(h.model.calls[1]!).attempts.map(item=>[item.callId,item.outcome]),[['research-1','empty']]);
  assert.deepEqual(attempts(h.model.calls[2]!).attempts.map(item=>[item.callId,item.outcome]),[['research-1','empty'],['research-2','returned']]);
  const raw=h.events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='research-1');
  assert.ok(raw?.type==='tool/result'&&raw.data.message.isError===false);
  assert.match(JSON.stringify(raw.data.message.content),/Renderer resource unavailable/,'the original small warning is retained in the durable tool result');
  assert.doesNotMatch(facts(h.model.calls[2]!),/Renderer resource unavailable|TEST_ONLY_PUBLIC_BODY/,'receipt metadata must not copy tool prose');
  assert.equal((await h.binding.session.prompt([{type:'text',text:'ordinary follow-up'}],'queue')).ok,true);
  await waitFor(h.binding.eventSource,value=>value.entries.some(item=>item.event.type==='turn/end'&&item.event.data.turn===2));
  assert.deepEqual(attempts(h.model.calls.at(-1)!).attempts,[]);
  const terminal=h.binding.eventSource.getSnapshot().entries.map(item=>item.event).findLast(event=>event.type==='turn/end');
  assert.ok(terminal?.type==='turn/end'&&terminal.data.reason.kind==='completed');
});
type Call = { name: string; args: object };
class ResearchModel extends FixtureModel {
  constructor(private readonly plan: readonly Call[]) { super(); }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    const call = this.plan[this.calls.length - 1];
    if (call) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`research-${this.calls.length}`),
        name: call.name, arguments: JSON.stringify(call.args) } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return;
    }
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'TEST ONLY END' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

async function run(t: TestContext, plan: readonly Call[], config: { search?: true; indexUrls?: string[]; tools?: readonly string[]; stopPending?: true } = {}) {
  await mkdir(fileURLToPath(new URL('../.artifacts/', import.meta.url)), {recursive: true});
  const dataRoot = await mkdtemp(fileURLToPath(new URL('../.artifacts/firecrawl-host-', import.meta.url)));
  const callsFile = join(dataRoot, 'remote-calls.jsonl');
  const receiptsFile = join(dataRoot, 'peer-receipts.txt');
  const model = new ResearchModel(plan); let searches = 0;
  const host = await startAssistantHost({ dataRoot, model: { provider: 'fixture-only', model: 'fixture' },
    firecrawlMcp: parseFirecrawlMcpConfig({ command: process.execPath,
      args: [fileURLToPath(new URL('./support/firecrawl-server.js', import.meta.url))],
      env: { AEGIS_TEST_FIRECRAWL_CALLS: callsFile, ...config.stopPending ? { AEGIS_TEST_FIRECRAWL_RECEIPTS: receiptsFile } : {} },
      ...config.tools ? { tools: config.tools } : {} }),
    ...config.search ? { search: { id: 'exa-mcp' as const, async search(request: { query: string }) {
      searches++; return { provider: 'exa-mcp' as const, query: request.query, retrievedAt: new Date().toISOString(),
          ...config.indexUrls ? normalizeSearchSources('exa-mcp',{results:config.indexUrls.map((url,i)=>({
            url,highlights:['x'.repeat(860)+' INDEX-ONLY-'+i+' '+ 'y'.repeat(3000)+' OUTSIDE-BUDGET']
          }))},5) : {truncated:false,sources: [{ url: 'https://public.example.test/docs', title: 'Test-only source', snippet: 'index only' }]} };
    } } } : {},
    prepare(ctx) { ctx.inject(['llm'], child => { child.llm.registerAdapter(['fixture-only'], model); }); },
  });
  let cleanup = () => host.fiber.dispose(); t.after(() => cleanup());
  const carrier = inProcessCarrier(host);
  const client = await createTestClient(carrier.transport, publishedClientModules());
  cleanup = async () => { await client.dispose(); await carrier.dispose(); await host.fiber.dispose(); };
  await waitFor(client.connection.generation, value => value !== undefined);
  const sid = await client.sessions.create(); const ref = client.sessions.retain(sid, { source: 'assistantView' }); t.after(() => ref.release());
  const binding = await ref.ready;
  const submission = binding.session.beginSubmission({ mode: 'queue', text: 'test public research', attachments: [] });
  assert.equal((await binding.session.prompt([{ type: 'text', text: 'test public research' }], 'queue', undefined, submission.requestId)).ok, true);
  if (config.stopPending) {
    const limit = AbortSignal.timeout(5000);
    while (!(await readFile(callsFile, 'utf8').catch(() => '')).includes('late-after-stop')) await delay(10, undefined, { signal: limit });
    assert.equal((await binding.session.cancel()).ok, true);
  }
  await waitFor(binding.eventSource, state => state.entries.some(row => row.event.type === 'turn/end'), 'research settles');
  const events = binding.eventSource.getSnapshot().entries.map(row => row.event);
  const remote = await readFile(callsFile, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
  return { host, sid, model, searches, events, binding, receiptsFile, remote: remote.trim() ? remote.trim().split('\n').map(line => JSON.parse(line) as { name: string }) : [] };
}

test('Stop retires a live MCP scrape and a late peer response cannot resume it or pollute the next question', { timeout: 30_000 }, async t => {
  const h = await run(t, [{ name: prefix + 'firecrawl_scrape', args: { url: 'https://public.example.test/late-after-stop' } }], { stopPending: true });
  const terminal = h.events.findLast(event => event.type === 'turn/end');
  assert.ok(terminal?.type === 'turn/end' && terminal.data.reason.kind === 'aborted');
  assert.equal(h.model.calls.length, 1, 'the aborted public read must not ask the model to continue');
  assert.equal((await h.binding.session.prompt([{ type: 'text', text: 'ordinary follow-up' }], 'queue')).ok, true);
  await waitFor(h.binding.eventSource, value => value.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === 2));
  const limit = AbortSignal.timeout(5000);
  while (!(await readFile(h.receiptsFile, 'utf8').catch(() => '')).includes('late-reply-sent')) await delay(10, undefined, { signal: limit });
  assert.match(await readFile(h.receiptsFile, 'utf8'), /cancel-ignored/);
  assert.equal(h.model.calls.length, 2);
  const events = (await h.host.sessionQuery.readSession(h.sid)).events;
  const last = events.findLast(event => event.type === 'turn/end');
  assert.ok(last?.type === 'turn/end' && last.data.turn === 2 && last.data.reason.kind === 'completed');
  assert.ok(!JSON.stringify(events).includes('TEST_ONLY_PUBLIC_BODY'), 'a retired RPC reply must not enter the durable journal');
  assert.equal((await h.binding.session.prompt([{ type: 'text', text: 'question after late reply' }], 'queue')).ok, true);
  await waitFor(h.binding.eventSource, value => value.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === 3));
  assert.equal(h.model.calls.length, 3);
  assert.ok(!h.model.calls[2]!.messages.some(message => JSON.stringify(message).includes('TEST_ONLY_PUBLIC_BODY')),
    'a question started after the actual late write must not receive its body');
});

test('public search and Firecrawl acquisition can coexist in trusted deployment config', () => {
  const config = parseCompanyModelConfig({ baseURL: 'http://127.0.0.1:8001/v1', model: 'fixture', authentication: 'none',
    contextWindow: 65536, search: { provider: 'exa-mcp' }, firecrawlMcp: { command: 'firecrawl-local',
      args: ['mcp', '--public-only'], env: { FIRECRAWL_CLOUD: 'off' }, tools: ['firecrawl_scrape', 'firecrawl_map'] } });
  assert.equal(config.search?.provider, 'exa-mcp');
  assert.ok(config.firecrawlMcp);
});

test('official Host runs search then public acquisition without duplicate search tools or browser approval', { timeout: 30_000 }, async t => {
  const h = await run(t, [{ name: 'web_search', args: { query: 'public task' } },
    { name: prefix + 'firecrawl_scrape', args: { url: 'https://public.example.test/docs', formats: ['markdown'] } },
    { name: prefix + 'firecrawl_map', args: { url: 'https://public.example.test', limit: 5 } }],
  { search: true });
  const names = h.model.calls[0]!.tools!.map(tool => tool.name);
  assert.ok(names.includes('web_search')); assert.ok(names.includes(prefix + 'firecrawl_scrape'));
  assert.ok(names.includes('find_images'), 'public body acquisition enables source-backed image selection');
  assert.ok(names.includes(prefix + 'firecrawl_map'));
  assert.ok(!names.includes(prefix + 'firecrawl_search')); assert.ok(!names.includes(prefix + 'firecrawl_interact'));
  assert.equal(h.searches, 1); assert.deepEqual(h.remote.map(call => call.name), ['firecrawl_scrape', 'firecrawl_map']);
  assert.equal(h.events.filter(event => event.type === 'approval/asked').length, 0);
  assert.equal(h.events.filter(event => event.type === 'tool/result' && event.data.message.isError).length, 0);
  assert.ok(h.model.calls.some(call => JSON.stringify(call.messages).includes('TEST_ONLY_PUBLIC_BODY')));
});

test('Firecrawl can own search without Exa when the deployment provides cloud search', { timeout: 30_000 }, async t => {
  const h = await run(t, [{ name: prefix + 'firecrawl_search', args: { query: 'public query' } }], { tools: ['firecrawl_search'] });
  const names = h.model.calls[0]!.tools!.map(tool => tool.name);
  assert.ok(names.includes(prefix + 'firecrawl_search')); assert.ok(!names.includes('web_search'));
  assert.ok(!names.includes('find_images'), 'search without scrape cannot supply source-backed image material');
  assert.deepEqual(h.remote.map(call => call.name), ['firecrawl_search']);
  assert.equal(h.events.filter(event => event.type === 'tool/result' && event.data.message.isError).length, 0);
});

test('Exa recovery preserves failure and empty receipts and only supplements matching reads', {timeout:30_000}, async t=>{
  const url='https://public.example.test/retry-body?a=1', empty='https://public.example.test/empty-markdown';
  const scrape=(url:string)=>({name:prefix+'firecrawl_scrape',args:{url}});
  const h=await run(t,[{name:'web_search',args:{query:'sample'}},scrape(url),scrape(url),scrape(empty+'?other'),scrape(empty),scrape(empty)],
    {search:true,indexUrls:[url,empty]});
  const messages=h.events.flatMap(e=>e.type==='tool/result'?[e.data.message]:[]);
  assert.equal(h.searches,1);
  assert.equal(h.remote.length,5);
  assert.deepEqual(Array.from(messages.slice(1),publicReadOutcome),['failed','returned','empty','empty','empty']);
  assert.equal(messages[1]!.isError,true);
  assert.doesNotMatch(JSON.stringify(h.model.calls[1]!.messages),/INDEX-ONLY/);
  assert.match(JSON.stringify(messages[1]!.content),/INDEX-ONLY-0/);
  assert.match(JSON.stringify(messages[4]!.content),/INDEX-ONLY-1/);
  assert.doesNotMatch(JSON.stringify([messages[2],messages[3],messages[5]]),/INDEX-ONLY/);
  assert.doesNotMatch(JSON.stringify(messages),/OUTSIDE-BUDGET/);
  const next=h.model.calls[2]!.messages.filter(m=>m.role==='tool');
  assert.match(JSON.stringify(next),/INDEX-ONLY-0/);
  assert.doesNotMatch(JSON.stringify(next),/INDEX-ONLY-1/);
});

test('Exa recovery checks original body, blocked state, error budget and unused excerpts across turns', {timeout:30000}, async t=>{
  const urls=['/bom-empty','/challenged','/padded','/large-error','/empty-markdown'].map(path=>'https://public.example.test'+path);
  const plan:Call[]=[{name:'web_search',args:{query:'sample'}},...urls.slice(0,4).map(url=>({name:prefix+'firecrawl_scrape',args:{url}}))];
  const h=await run(t,plan,{search:true,indexUrls:urls});
  const messages=h.events.flatMap(e=>e.type==='tool/result'?[e.data.message]:[]);
  assert.equal(publicReadOutcome(messages[1]!), 'empty');
  assert.match(JSON.stringify(messages[1]!.content),/INDEX-ONLY-0/);
  assert.equal(publicReadOutcome(messages[2]!), 'failed');
  assert.match(JSON.stringify(messages[2]!.content),/INDEX-ONLY-1/);
  assert.equal(messages[3]!.isError,false);
  assert.equal(messages[4]!.isError,true);
  assert.doesNotMatch(JSON.stringify([messages[3],messages[4]]),/INDEX-ONLY/);
  plan[h.model.calls.length]={name:prefix+'firecrawl_scrape',args:{url:urls[4]}};
  assert.equal((await h.binding.session.prompt([{type:'text',text:'next question'}],'queue')).ok,true);
  await waitFor(h.binding.eventSource,value=>value.entries.some(item=>item.event.type==='turn/end'&&item.event.data.turn===2));
  const last=h.binding.eventSource.getSnapshot().entries.map(x=>x.event).findLast(e=>e.type==='tool/result');
  assert.ok(last?.type==='tool/result'&&last.data.turn===2);
  assert.equal(publicReadOutcome(last.data.message),'empty');
  assert.doesNotMatch(JSON.stringify(last.data.message),/INDEX-ONLY/);
});

test('public read facts are required model context after upstream failure and policy denial, and retain later success', {timeout: 30_000}, async t => {
  const url = 'https://public.example.test/retry-body?token=PRIVATE-QUERY';
  const h = await run(t, [{name: prefix+'firecrawl_scrape', args: {url}},
    {name: prefix+'firecrawl_scrape', args: {url: 'https://blocked.example.test/docs', actions: [{type: 'click'}]}},
    {name: prefix+'firecrawl_scrape', args: {url}}]);
  const facts = (call: GenerateOptions) => call.messages.flatMap(message => {
    const source = message.source as {kind?: string; sections?: {name: string; text: string}[]} | undefined;
    return source?.kind === 'runtime-context' ? (source.sections ?? []).filter(s => s.name === 'aegis.public-read-receipts').map(s => s.text) : [];
  }).at(-1) ?? '';
  assert.ok(facts(h.model.calls[1]!), 'The request following an error must carry Host-owned read facts, without requiring skill loading');
  assert.match(facts(h.model.calls[1]!), /"outcome":"failed"/);
  assert.match(facts(h.model.calls[2]!), /blocked\.example\.test/);
  assert.match(facts(h.model.calls[3]!), /"outcome":"returned"/);
  assert.doesNotMatch(facts(h.model.calls[3]!), /PRIVATE|actions|TEST_ONLY_PUBLIC_BODY/);
  assert.equal(h.events.filter(e => e.type === 'tool/result' && e.data.message.isError).length, 2);
  assert.equal(h.remote.length, 2, 'The policy refusal must not reach MCP');
  assert.equal((await h.binding.session.prompt([{type: 'text', text: 'ordinary follow-up'}], 'queue')).ok, true);
  await waitFor(h.binding.eventSource, value => value.entries.some(row => row.event.type === 'turn/end' && row.event.data.turn === 2));
  assert.match(facts(h.model.calls.at(-1)!), /"turn":2,"attempts":\[\]/,
    'Historical failed attempts cannot become current-turn read facts');
});

test('Firecrawl public policy rejects interaction and persistent profiles before the official MCP peer receives them', { timeout: 30_000 }, async t => {
  const url = 'https://public.example.test/docs';
  const h = await run(t, [
    { name: prefix + 'firecrawl_scrape', args: { url, actions: [{ type: 'write', text: 'unexpected input' }] } },
    { name: prefix + 'firecrawl_scrape', args: { url, profile: { name: 'saved-login' } } },
    { name: prefix + 'firecrawl_scrape', args: { url, alexandria: { provider: 'other', capability: 'execute' } } },
    { name: prefix + 'firecrawl_search', args: { query: 'public', scrapeOptions: { actions: [{ type: 'click', selector: 'button' }] } } },
    { name: prefix + 'firecrawl_search', args: { query: 'public', scrapeOptions: { profile: { name: 'saved-login' } } } },
    { name: prefix + 'firecrawl_map', args: { url: 'http://127.0.0.1/private' } },
    { name: prefix + 'firecrawl_scrape', args: { url, formats: ['markdown'] } },
  ]);
  assert.deepEqual(h.remote.map(call => call.name), ['firecrawl_scrape'], 'only the final ordinary public read may leave the Host');
  assert.equal(h.events.filter(event => event.type === 'tool/result' && event.data.message.isError).length, 6);
});

test('catalog projection preserves stricter peer bounds, extra options and unrelated definitions',()=>{
  const properties={url:{type:'string',maxLength:512,pattern:'^https://'},search:{type:'string'},
    limit:{type:'integer',minimum:2,maximum:20}};
  const schema={name:prefix+'firecrawl_map',description:'peer',parameters:{properties,required:['url','search']}};
  const before=structuredClone(schema);
  assert.deepEqual(publicMapSchema(schema).parameters,schema.parameters);
  assert.deepEqual(schema,before);
  const unrelated={...schema,name:'another__firecrawl_map'};
  assert.equal(publicMapSchema(unrelated),unrelated);
});

test('the advertised map contract agrees with actual public MCP dispatch', {timeout:30_000},async t=>{
  const name=prefix+'firecrawl_map', url='https://public.example.test/catalog';
  const h=await run(t,[
    {name,args:{url:'example.com/path'}},
    {name,args:{url,limit:101}},
    {name,args:{url:'https://user:pass@public.example.test'}},
    {name,args:{url,limit:100}},
    {name,args:{url:'http://public.example.test/',limit:1}},
  ],{tools:['firecrawl_map']});
  assert.deepEqual(h.remote.map(c=>c.name),['firecrawl_map','firecrawl_map']);
  assert.deepEqual([...h.events].flatMap(e=>e.type==='tool/result'?[!!e.data.message.isError]:[]),[true,true,true,false,false]);
  assert.ok(h.model.calls.length>=6);
  for(const request of h.model.calls){
    const map=request.tools!.find(tool=>tool.name===name)!;
    assert.doesNotMatch(map.description,/may omit|firecrawl_crawl/);
    const fields=map.parameters.properties as Record<string,Record<string,unknown>>;
    assert.ok((map.parameters.required as string[]).includes('url'));
    const pattern=/^[Hh][Tt][Tt][Pp][Ss]?:[/][/]/;
    assert.equal(fields.url?.pattern, '^[Hh][Tt][Tt][Pp][Ss]?://');
    assert.ok(pattern.test(url)&&pattern.test('http://example.com')&&!pattern.test('example.com/path'));
    assert.equal(fields.limit!.type,'integer');
    assert.equal(fields.limit!.minimum,1);
    assert.equal(fields.limit!.maximum,100);
    assert.equal(fields.actions,undefined);
    assert.equal(fields.profile,undefined);
  }
});

test('a late official MCP tool-list update cannot advertise capabilities disabled for this deployment', { timeout: 30_000 }, async t => {
  const h = await run(t, [{ name: prefix + 'firecrawl_map', args: { url: 'https://public.example.test/late-tools' } }],
    { tools: ['firecrawl_map'] });
  assert.ok(!h.model.calls[0]!.tools!.some(tool => tool.name === 'find_images'), 'map without scrape cannot enable source-backed image selection');
  const deadline = Date.now() + 5000;
  while (!h.host.tools.get(prefix + 'firecrawl_late_action') && Date.now() < deadline) await delay(20);
  assert.ok(h.host.tools.get(prefix + 'firecrawl_late_action'), 'the real bridge must have synchronized the new tool');
  const resolved = await h.host.sessionController.resolveAgent(h.sid); assert.ok('agent' in resolved);
  const { agent } = resolved;
  assert.ok(!agent.ctx.tools.getAll(agent).some(tool => tool.name === prefix + 'firecrawl_late_action'));
  const submission=h.binding.session.beginSubmission({mode:'queue',text:'check refreshed catalog',attachments:[]});
  assert.ok((await h.binding.session.prompt([{type:'text',text:'check refreshed catalog'}],'queue',undefined,submission.requestId)).ok);
  await waitFor(h.binding.eventSource,s=>s.entries.filter(e=>e.event.type==='turn/end').length===2);
  const tools=h.model.calls.at(-1)!.tools!;
  const map=tools.find(tool=>tool.name===prefix+'firecrawl_map')!;
  assert.ok(map);
  assert.doesNotMatch(map.description,/may omit|firecrawl_crawl/);
  assert.ok(!tools.some(tool=>tool.name===prefix+'firecrawl_late_action'));
});

for (const [path, outcome] of [
  ['upstream-truncated-unknown','unknown'], ['small-blocked-after-truncated','failed'], ['small-blocked-before-truncated','failed'],
  ['large-blocked-first','failed'], ['large-blocked-last','failed'], ['large-normal','returned'],
  ['over-inspection-budget','unknown'], ['small-multiple-documents','failed'], ['large-unicode-escapes','returned'],
] as const) test(`public document projection preserves ${path} through the official MCP renderer`, {timeout:30000}, async t=>{
  const h=await run(t,[{name:prefix+'firecrawl_scrape',args:{url:'https://public.example.test/'+path+'?token=PRIVATE-PROJECTION-QUERY'}}]);
  const result=h.events.find(e=>e.type==='tool/result');assert.ok(result?.type==='tool/result');
  assert.equal(result.data.message.isError,false,'a document state does not rewrite successful MCP transport');
  assert.equal(publicReadOutcome(result.data.message),outcome);
  const body=result.data.message.content.flatMap(block=>block.type==='text'?[block.text]:[]).join('\n');
  assert.ok(Buffer.byteLength(body)<=120000,'the entire final JSON, including escaping and source metadata, is bounded');
  const document=JSON.parse(body) as {blocked?:boolean|null;markdown:string;truncated:boolean};
  assert.equal(typeof document.markdown,'string');
  assert.equal(document.blocked,outcome==='failed'?true:outcome==='unknown'?null:undefined);
  assert.equal(document.truncated,path!=='small-multiple-documents');
  if(path==='large-unicode-escapes'){
    assert.ok('汉字😀\\"\n'.repeat(18000).startsWith(document.markdown));
    assert.ok(!/[\uD800-\uDBFF]$/.test(document.markdown),'a prefix cannot end with half a surrogate pair');
  }
  const next=h.model.calls[1]!;
  const facts=next.messages.flatMap(m=>{const source=m.source as {kind?:string;sections?:{name:string;text:string}[]}|undefined;
    return source?.kind==='runtime-context'?(source.sections??[]).filter(s=>s.name==='aegis.public-read-receipts').map(s=>s.text):[];}).at(-1)!;
  assert.match(facts,new RegExp('"outcome":"'+outcome+'"'));
  assert.doesNotMatch(facts,/PRIVATE-PROJECTION-QUERY|verification|ordinary earlier document/);
  const row=projectTranscript(h.events).rows.find(r=>r.kind==='turn');assert.ok(row?.kind==='turn');
  assert.equal(!!row.evidence.pageReadFailed,outcome==='failed');
  assert.equal(!!Reflect.get(row.evidence,'pageReadUnknown'),outcome==='unknown');
});




for (const size of ['small', 'large'] as const) for (const metadata of ['matching', 'wrong', 'missing'] as const) test(
  `actual MCP policy preserves ${size} ${metadata} source metadata without inventing the request URL`, {timeout: 30000}, async t => {
    const url = `https://public.example.test/image-source-${size}-${metadata}`;
    const photo = 'https://cdn.example/source-body-photo.png';
    const h = await run(t, [{name: prefix + 'firecrawl_scrape', args: {url}}]);
    const result = h.events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === 'research-1');
    assert.ok(result?.type === 'tool/result' && result.data.message.isError === false, 'the real MCP/Host pipeline must complete successfully before testing document provenance');
    const call = h.events.find(e => e.type === 'tool/call' && e.data.callId === 'research-1');
    assert.ok(call?.type === 'tool/call' && call.data.name === prefix + 'firecrawl_scrape');
    assert.equal(result.data.message.content.length, 1);
    const block = result.data.message.content[0]; assert.ok(block?.type === 'text');
    const document = JSON.parse(block.text) as {markdown: string; truncated?: boolean; metadata?: {sourceURL?: string}};
    assert.ok(document.markdown.includes(`![Source body photo](${photo})`), 'the complete first image token must survive the actual bounded projection');
    assert.equal(document.truncated === true, size === 'large');
    assert.equal(document.metadata?.sourceURL, metadata === 'missing' ? undefined : url + (metadata === 'wrong' ? '?different=1' : ''));
    const selection = selectSourceImages(result.data.message, url, [photo]);
    if (metadata === 'matching') assert.equal(selection?.images[0]?.url, photo, 'a matching source with complete prefix token remains usable');
    else assert.equal(selection, undefined, 'missing/wrong provenance must not gain authority merely by passing through the large-output projection');
  });
