import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer, get, type IncomingMessage} from 'node:http';
import {once} from 'node:events';
import {fetchPublicImage, publicImageAddress, PublicImageError, type ImageNetwork} from '../src/images/public-image-fetch.ts';
import {IMAGE_INPUT_LIMITS} from '../src/images/policy.ts';

test('image network blocks private/reserved IPv4, mapped IPv6 and DNS mixtures before connection', async () => {
  for (const ip of ['127.0.0.1','10.2.3.4','169.254.169.254','100.64.0.1','192.168.1.1','0.0.0.0','224.0.0.1','::1','::ffff:127.0.0.1','fc00::1','fe80::1','2001:db8::1','2002:7f00:1::1']) assert.equal(publicImageAddress(ip), false, ip);
  assert.equal(publicImageAddress('8.8.8.8'), true); assert.equal(publicImageAddress('2606:4700::1111'), true);
  let connections = 0;
  const transport: ImageNetwork = {proxied: () => false, resolve: async () => [{address:'8.8.8.8',family:4},{address:'127.0.0.1',family:4}], open: async () => {connections++; throw Error('must not connect');}};
  await assert.rejects(fetchPublicImage('https://cdn.example/p.png', AbortSignal.timeout(1000), transport), (e: unknown) => e instanceof PublicImageError && e.code === 'unsafe-address');
  assert.equal(connections, 0);
});

test('proxy is refused without a direct fallback or credential-bearing error', async () => {
  let lookups = 0;
  await assert.rejects(fetchPublicImage('https://cdn.example/p.png', AbortSignal.timeout(1000), {
    proxied: () => true, resolve: async () => {lookups++; return [];}, open: async () => {throw Error('must not connect');},
  }), (e: unknown) => e instanceof PublicImageError && e.code === 'proxy-unavailable' && !e.message.includes('cdn'));
  assert.equal(lookups, 0);
});

test('real HTTP image bodies are bounded, redirects are rechecked, MIME and cancellation are enforced', {timeout: 10000}, async t => {
  const server = createServer((req,res) => {
    const status = /^\/http-(403|404|503)$/.exec(req.url ?? '');
    if (status) {res.writeHead(Number(status[1])); res.end('private upstream error body'); return;}
    if (req.url === '/redirect') {res.writeHead(302,{location:'http://127.0.0.1/private'}); res.end(); return;}
    if (req.url === '/html') {res.setHeader('content-type','text/html'); res.end('<script>private</script>'); return;}
    res.setHeader('content-type','image/png');
    if (req.url === '/declared') {res.setHeader('content-length', String(IMAGE_INPUT_LIMITS.maxImageBytes+1)); res.flushHeaders(); return;}
    if (req.url === '/stream') {res.end(Buffer.alloc(IMAGE_INPUT_LIMITS.maxImageBytes+1)); return;}
    if (req.url === '/slow') {res.flushHeaders(); return;}
    res.end(Buffer.from([137,80,78,71]));
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening'); t.after(() => {server.closeAllConnections(); server.close();});
  const port = (server.address() as {port:number}).port;
  const pins: string[] = [];
  const transport: ImageNetwork = {proxied: () => false, resolve: async () => [{address:'8.8.8.8',family:4}],
    // A trusted test carrier maps only the checked candidate to this local HTTP fixture.
    // This exercises real response streams, not a claim of an actual public DNS connection.
    open: (url,pin,signal) => {pins.push(pin.address); return new Promise<IncomingMessage>((resolve,reject) => {
      get('http://127.0.0.1:'+port+url.pathname,{signal},resolve).once('error',reject);
    });},
  };
  const found = await fetchPublicImage('https://cdn.example/image', AbortSignal.timeout(1000), transport);
  assert.equal(found.mediaType,'image/png'); assert.deepEqual([...found.data],[137,80,78,71]);
  for (const [path,code] of [['redirect','unsafe-address'],['html','format'],['declared','too-large'],['stream','too-large']] as const)
    await assert.rejects(fetchPublicImage('https://cdn.example/'+path,AbortSignal.timeout(2000),transport), (e: unknown) => e instanceof PublicImageError && e.code===code);
  await assert.rejects(fetchPublicImage('https://cdn.example/slow',AbortSignal.timeout(25),transport), {name:'TimeoutError'});
  assert.ok(pins.every(pin => pin==='8.8.8.8'));
  for (const status of [403,404,503]) await assert.rejects(fetchPublicImage(`https://cdn.example/http-${status}`,AbortSignal.timeout(1000),transport),
    (error: unknown) => error instanceof PublicImageError && error.code === 'http'
      && (error as PublicImageError & {httpStatus?:number}).httpStatus === status && !error.message.includes('private'));
});

test('a stalled DNS answer is canceled before any later connection can start', async () => {
  let opened=0;
  const pending=Promise.withResolvers<readonly {address:string;family:4}[]>();
  const task=fetchPublicImage('https://cdn.example/p.png',AbortSignal.timeout(15),{
    proxied:()=>false,resolve:()=>pending.promise,open:async()=>{opened++;throw Error('must not connect');},
  });
  const hold=setInterval(()=>{},1000);
  try {await assert.rejects(task,{name:'TimeoutError'}); pending.resolve([{address:'8.8.8.8',family:4}]); await Promise.resolve(); assert.equal(opened,0);}
  finally {clearInterval(hold);}
});
