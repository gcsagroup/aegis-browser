import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSearchProvider} from '../src/search/providers.ts';
import {searchTails, type SearchExcerpt} from '../src/search/excerpt-recovery.ts';
import {matchesLocalAddressFailure, publicCopyForVirtualDns} from '../src/host/public-copy.ts';
import {parseDeploymentConfig} from '../src/host/deployment-config.ts';

test('only the public service deployment defaults to recovery and honors an explicit opt-out',()=>{
  const local = {command:'firecrawl-local',args:['mcp','--public-only']};
  const search = {provider:'exa-mcp'};
  const parse = (firecrawlMcp:unknown, options:object=search) =>
    parseDeploymentConfig({mode:'services-only',search:options,firecrawlMcp}).search;
  assert.deepEqual(parse(local),{...search,recoverPublicResults:true});
  assert.deepEqual(parse(local,{...search,recoverPublicResults:false}),{...search,recoverPublicResults:false});
  assert.deepEqual(parse({...local,tools:['firecrawl_map']}),search);
  assert.deepEqual(parse({...local,args:['mcp']}),search);
  assert.deepEqual(parse(undefined),search);
  assert.throws(()=>parse(local,{...search,recoverPublicResults:'true'}));
});

const url = 'https://docs.example.org/guide';
const text = 'A'.repeat(5999)+'😀end';
const remote = 'https://mcp.exa.ai/mcp?tools=web_fetch_exa';
const signal = new AbortController().signal;

test('only explicit Exa recovery binds a fixed, anonymous copy request to an eligible search result', async () => {
  for (const enabled of [false,true]) {
    const reads: unknown[] = [];
    let responseUrl = url;
    const fetch: typeof globalThis.fetch = async (input,init)=>{
      const endpoint = String(input);
      assert.equal(init?.redirect,'error');
      assert.equal(init?.credentials,'omit');
      if (init?.method === 'GET') return new Response(null,{status:405});
      const rpc = JSON.parse(String(init?.body));
      const reply = (result:unknown)=>Response.json({jsonrpc:'2.0',id:rpc.id,result});
      if (rpc.method === 'initialize') return reply({protocolVersion:rpc.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}});
      if (rpc.method.startsWith('notifications/')) return new Response(null,{status:202});
      if (endpoint === remote) {
        reads.push(rpc.params);
        return reply({content:[{type:'text',text:'# Article\nURL: '+responseUrl+'\n\n'+text}]});
      }
      assert.equal(endpoint,'https://mcp.exa.ai/mcp?tools=web_search_advanced_exa');
      const results = [url,url+'?id=1',url+'#page','http://docs.example.org/','https://127.0.0.1/']
        .map(url=>({url,highlights:['short excerpt']}));
      return reply({content:[{type:'text',text:JSON.stringify({results})}]});
    };
    const provider = createSearchProvider({provider:'exa-mcp',...enabled?{recoverPublicResults:true as const}:{}},{fetch});
    const tails = new Map<string,SearchExcerpt>();
    await searchTails.run(tails,()=>provider.search({query:'guide'}));
    assert.deepEqual(reads,[]);
    assert.deepEqual([...tails].filter(([,v])=>!!v.readPublicCopy).map(([u])=>u),enabled?[url]:[]);
    if (!enabled) continue;
    const read = tails.get(url)!.readPublicCopy!;
    assert.equal(await read(signal),'A'.repeat(5999));
    assert.deepEqual(reads,[{name:'web_fetch_exa',arguments:{urls:[url],maxCharacters:6000}}]);
    responseUrl = url+'-other';
    assert.equal(await read(signal),undefined);
  }
});

test('public copy needs exact failure and all addresses in virtual range, never reports a verified open',async()=>{
  const failure = 'docs.example.org does not resolve to an address Firecrawl Local may reach';
  assert.equal(matchesLocalAddressFailure(url,failure),true);
  assert.equal(matchesLocalAddressFailure(url,'timeout'),false);
  assert.equal(matchesLocalAddressFailure(url,'other.'+failure),false);
  let reads = 0;
  const read = async()=>{reads++;return 'partial text';};
  const resolver = (...ips:string[])=>async()=>ips.map(address=>({address,family:4}));
  for (const ips of [[],['127.0.0.1'],['198.18.0.1','192.168.0.1'],['198.20.0.1'],['1.1.1.1']])
    assert.equal(await publicCopyForVirtualDns(url,read,signal,resolver(...ips)),undefined);
  assert.equal(reads,0);
  const virtual = resolver('198.18.0.2','198.19.0.1');
  const value = await publicCopyForVirtualDns(url,read,signal,virtual);
  assert.equal(value?.local_read_receipt.firecrawl_scrape,'failed');
  assert.equal(value?.local_read_receipt.browser_open_confirmed,false);
  assert.equal(value?.supplemental_search_data.text,'partial text');
  const controller = new AbortController();
  assert.equal(await publicCopyForVirtualDns(url,async()=>{controller.abort();return 'late';},controller.signal,virtual),undefined);
  assert.equal(await publicCopyForVirtualDns(url,async()=>{throw Error('offline');},signal,virtual),undefined);
});
