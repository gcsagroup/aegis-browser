import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer,get,type IncomingMessage} from 'node:http';
import {once} from 'node:events';
import {fetchPublicImage,PublicImageError,type ImageNetwork} from '../src/images/public-image-fetch.ts';
const fake = [{address:'198.18.1.2',family:4 as const}];
function body(url: URL): Record<string,unknown> {
  const type=Number(url.searchParams.get('type')),name=url.searchParams.get('name')!;
  return {Status:0,TC:false,Question:[{name:name+'.',type}],Answer:type===1?[
    {name:name+'.',type:5,TTL:30,data:'images.cdn.example.'},
    {name:'images.cdn.example.',type:1,TTL:30,data:'8.8.8.8'},
  ]:[]};
}
const json = (value:unknown,headers:Record<string,string>={}) => new Response(JSON.stringify(value),{headers:{'content-type':'application/dns-json',...headers}});
function deniedCarrier(resolve: ImageNetwork['resolve'] = async()=>fake) {
  const facts={opened:0}; const carrier:ImageNetwork={proxied:()=>false,resolve,open:async()=>{facts.opened++;throw Error('unexpected open');}};
  return {facts,carrier};
}
const unsafe = (error:unknown) => error instanceof PublicImageError && error.code==='unsafe-address';

test('all benchmark DNS answers use one fixed DoH endpoint, validate CNAME and pin public image bytes', async t => {
  const server=createServer((_request,response)=>{response.setHeader('content-type','image/png');response.end(Buffer.from([137,80,78,71]));});
  server.listen(0,'127.0.0.1'); await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
  const port=(server.address() as {port:number}).port,calls:Array<{url:URL,init:RequestInit}>=[],pins:string[]=[];
  t.mock.method(globalThis,'fetch',async(input:string|URL|Request,init:RequestInit)=>{const url=new URL(String(input));calls.push({url,init});return json(body(url));});
  const signal=AbortSignal.timeout(2000);
  const result=await fetchPublicImage('https://cdn.example/image?private-query=not-dns',signal,{
    proxied:()=>false,resolve:async()=>fake,open:(url,address,active)=>{pins.push(address.address);assert.equal(url.hostname,'cdn.example');return new Promise<IncomingMessage>((accept,reject)=>get('http://127.0.0.1:'+port,{signal:active},accept).once('error',reject));},
  });
  assert.deepEqual([...result.data],[137,80,78,71]);assert.deepEqual(pins,['8.8.8.8']);assert.equal(calls.length,2);
  for(const call of calls){assert.equal(call.url.origin+call.url.pathname,'https://cloudflare-dns.com/dns-query');assert.equal(call.url.searchParams.get('name'),'cdn.example');assert.deepEqual([...call.url.searchParams.keys()].sort(),['name','type']);assert.equal(call.init.redirect,'error');assert.equal(call.init.credentials,'omit');assert.ok(call.init.signal instanceof AbortSignal);assert.deepEqual(call.init.headers,{accept:'application/dns-json'});}
});

test('public DNS, private or mixed DNS, literal benchmark addresses and lookup errors never use DoH', async t => {
  let queries=0;t.mock.method(globalThis,'fetch',async()=>{queries++;throw Error('must not fetch DNS');});
  for(const addresses of [[],[{address:'127.0.0.1',family:4 as const}],[...fake,{address:'8.8.8.8',family:4 as const}],[...fake,{address:'10.0.0.1',family:4 as const}],[{address:'::ffff:198.18.1.2',family:6 as const}]]){
    const {facts,carrier}=deniedCarrier(async()=>addresses);await assert.rejects(fetchPublicImage('https://cdn.example/a',AbortSignal.timeout(1000),carrier),unsafe);assert.equal(facts.opened,0);
  }
  const direct=deniedCarrier(async()=>[{address:'8.8.8.8',family:4}]);await assert.rejects(fetchPublicImage('https://cdn.example/a',AbortSignal.timeout(1000),direct.carrier));assert.equal(direct.facts.opened,1);
  const literal=deniedCarrier();await assert.rejects(fetchPublicImage('https://198.18.1.2/a',AbortSignal.timeout(1000),literal.carrier),unsafe);assert.equal(literal.facts.opened,0);
  const rejected=deniedCarrier(async()=>{throw Error('lookup failed');});await assert.rejects(fetchPublicImage('https://cdn.example/a',AbortSignal.timeout(1000),rejected.carrier));assert.equal(rejected.facts.opened,0);assert.equal(queries,0);
});

test('DoH refuses wrong questions, truncated/error replies, unrelated records and any nonpublic answer', async t => {
  let mutate:(value:Record<string,unknown>)=>unknown=value=>value;
  t.mock.method(globalThis,'fetch',async(input:string|URL|Request)=>json(mutate(body(new URL(String(input))))));
  const changes:Array<(value:Record<string,unknown>)=>unknown>=[
    value=>({...value,Status:3}),value=>({...value,TC:true}),value=>({...value,CD:true}),
    value=>({...value,Question:[{name:'wrong.example.',type:1}]}),value=>({...value,Question:[{name:'cdn.example.',type:16}]}),
    value=>({...value,Answer:[{name:'cdn.example.',type:1,TTL:30,data:'127.0.0.1'}]}),
    value=>({...value,Answer:[{name:'cdn.example.',type:1,TTL:30,data:'8.8.8.8'},{name:'cdn.example.',type:1,TTL:30,data:'198.18.1.2'}]}),
    value=>({...value,Answer:[{name:'unrelated.example.',type:1,TTL:30,data:'8.8.8.8'}]}),
    value=>({...value,Answer:[{name:'cdn.example.',type:5,TTL:30,data:'other.example.'},{name:'other.example.',type:5,TTL:30,data:'cdn.example.'}]}),
    value=>({...value,Answer:[{name:'cdn.example.',type:1,TTL:30,data:'2606:4700::1111'}]}),
    value=>({...value,Answer:Array.from({length:65},()=>({name:'cdn.example.',type:1,TTL:30,data:'8.8.8.8'}))}),
    value=>({...value,Answer:[]}),
  ];
  for(const change of changes){mutate=change;const {facts,carrier}=deniedCarrier();await assert.rejects(fetchPublicImage('https://cdn.example/a',AbortSignal.timeout(1000),carrier),unsafe);assert.equal(facts.opened,0);}
});

test('DoH transport errors and malformed or oversized JSON are bounded before image dispatch', async t => {
  let response:()=>Response=()=>json({});t.mock.method(globalThis,'fetch',async()=>response());
  const variants=[()=>new Response('{}',{status:302,headers:{location:'http://127.0.0.1/','content-type':'application/dns-json'}}),()=>new Response('{}',{status:500}),()=>new Response('{}',{headers:{'content-type':'text/html'}}),()=>new Response('{bad',{headers:{'content-type':'application/dns-json'}}),()=>json({}, {'content-length':'65537'}),()=>new Response(' '.repeat(65537),{headers:{'content-type':'application/dns-json'}})];
  for(const variant of variants){response=variant;const {facts,carrier}=deniedCarrier();await assert.rejects(fetchPublicImage('https://cdn.example/a',AbortSignal.timeout(1000),carrier),unsafe);assert.equal(facts.opened,0);}
});

test('caller abort before late OS DNS prevents any subsequent DoH or image request', async t => {
  let queries=0;t.mock.method(globalThis,'fetch',async()=>{queries++;throw Error('must not fetch');});
  const controller=new AbortController(),lookup=Promise.withResolvers<readonly {address:string,family:4}[]>(),{facts,carrier}=deniedCarrier(()=>lookup.promise);
  const task=fetchPublicImage('https://cdn.example/a',controller.signal,carrier);controller.abort();await assert.rejects(task,{name:'AbortError'});lookup.resolve(fake);await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(queries,0);assert.equal(facts.opened,0);
});

test('caller abort cancels DoH body readers and refuses an ignored-signal late response', async t => {
  const controller=new AbortController(),started=Promise.withResolvers<void>();let canceled=0,reads=0;
  t.mock.method(globalThis,'fetch',async()=>new Response(new ReadableStream<Uint8Array>({start(){if(++reads===2)started.resolve();},cancel(){canceled++;}}),{headers:{'content-type':'application/dns-json'}}));
  const {facts,carrier}=deniedCarrier(),task=fetchPublicImage('https://cdn.example/a',controller.signal,carrier);await started.promise;controller.abort();await assert.rejects(task,{name:'AbortError'});await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(canceled,2);assert.equal(facts.opened,0);
  const late=Promise.withResolvers<Response>(),entered=Promise.withResolvers<void>(),next=new AbortController();
  t.mock.method(globalThis,'fetch',async()=>{entered.resolve();return late.promise;});
  const second=deniedCarrier(),lateTask=fetchPublicImage('https://cdn.example/a',next.signal,second.carrier);await entered.promise;next.abort();await assert.rejects(lateTask,{name:'AbortError'});late.resolve(json(body(new URL('https://cloudflare-dns.com/dns-query?name=cdn.example&type=1'))));await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(second.facts.opened,0);
});


test('a failed A reply retires and settles the held AAAA reader before image retrieval rejects', async t => {
  let canceled=0,heldSignal:AbortSignal|undefined;
  t.mock.method(globalThis,'fetch',async(input:string|URL|Request,init:RequestInit)=>{
    const url=new URL(String(input));
    if(url.searchParams.get('type')==='1')return json({...body(url),Question:[{name:'wrong.example.',type:1}]});
    assert.ok(init.signal instanceof AbortSignal);heldSignal=init.signal;
    return new Response(new ReadableStream<Uint8Array>({cancel(){canceled++;}}),{headers:{'content-type':'application/dns-json'}});
  });
  const {facts,carrier}=deniedCarrier();await assert.rejects(fetchPublicImage('https://cdn.example/a',AbortSignal.timeout(1000),carrier),unsafe);
  assert.equal(canceled,1);assert.equal(heldSignal?.aborted,true);assert.equal(facts.opened,0);
});
