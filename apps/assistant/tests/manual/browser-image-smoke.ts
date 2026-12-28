/** Explicit manual smoke: real headless Chrome + IndexedDB, controlled paste/pixels/model.
 * This is not OS clipboard, visible Aegis, native region-selection or real-model acceptance.
 * Run from apps/assistant: node --experimental-transform-types tests/manual/browser-image-smoke.ts
 * Requires an already built dist; never writes shared dist or installs software.
 */
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer, request as upstreamRequest, type Server } from 'node:http';
import { access, mkdir, mkdtemp, readFile, writeFile, realpath, rm, unlink } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { resolve, dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session/types';
import type * as AppModule from '../../src/server/app.ts';

const compiled = fileURLToPath(import.meta.url).includes(`${sep}dist${sep}tests${sep}manual${sep}`);
const appRoot = fileURLToPath(new URL(compiled ? '../../../' : '../../', import.meta.url));
const base = resolve(appRoot, '../../.artifacts/reviews/browser-image-smoke');
await mkdir(base, { recursive: true });
const runRoot = await mkdtemp(join(base, 'run-'));
const profile = join(runRoot, 'chrome-profile'), home = join(runRoot, 'fixture-host');
await mkdir(profile); await mkdir(home);
const token = randomBytes(32).toString('hex'), nonce = randomBytes(16).toString('hex');
const reportPath = `/__image-smoke-report-${nonce}`;
const stages: Record<string, unknown>[] = [];
const routes: {path:string;method:string|undefined;status?:number}[] = [];
let fixtureCount = () => 0;
const phaseOne = Promise.withResolvers<void>(), complete = Promise.withResolvers<void>();
let failure: Error | undefined;
let diagnostic: ReturnType<typeof setTimeout> | undefined;
let host: Context | undefined, app: Awaited<ReturnType<typeof AppModule.listenAssistantApp>> | undefined, proxy: Server | undefined;
let proxyOrigin = '', browser: Awaited<ReturnType<typeof launch>> | undefined;
const receipt: Record<string, unknown> = { scope: 'real Chrome UI/IndexedDB/decoder and official fixture Host/Client; synthetic ClipboardEvent; not OS clipboard/Aegis/native capture/real model',
  status: 'running', startedAt: new Date().toISOString(), stages, routes, browsers: [],
  scriptSha256: createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex'),
  productCommit: execFileSync('git',['rev-parse','HEAD'],{cwd:appRoot,encoding:'utf8',windowsHide:true}).trim(),
  sourceStatus: execFileSync('git',['status','--porcelain'],{cwd:appRoot,encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/).filter(Boolean) };

// An external same-origin test script is added by the proxy, with production CSP
// retained. No product server routes, UI globals, IDB backend or decoder are replaced.
function browserScript() {
  return `(() => {
    const token = location.hash.slice(1), reportPath = ${JSON.stringify(reportPath)};
    const key = ${JSON.stringify(`manual-image-smoke-${nonce}`)};
    const errors = [];
    document.documentElement.dataset.imageSmoke='script-started';
    addEventListener('error', e => errors.push(String(e.message)));
    addEventListener('unhandledrejection', e => errors.push(String(e.reason?.message || e.reason)));
    const report = async (stage, details = {}) => { await fetch(reportPath, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({stage,...details}) }); };
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    const wait = async (predicate, label, allowError = false) => {
      const end = Date.now() + 20000;
      while (!await predicate()) {
        if (errors.length) throw new Error(label + ': ' + errors.join('; '));
        if (!allowError && document.getElementById('status')?.classList.contains('error')) throw new Error(label + ': ' + document.getElementById('status').textContent);
        if (Date.now() > end) throw new Error('Timed out: ' + label);
        await new Promise(r => setTimeout(r, 40));
      }
    };
    const rows = async (sid) => new Promise((accept,reject) => {
      const open = indexedDB.open('aegis-assistant-image-drafts',1);
      open.onupgradeneeded = () => { open.transaction.abort(); reject(new Error('Product did not create its image database')); };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction('images','readonly'), req = tx.objectStore('images').index('session').getAll(sid);
        let data; req.onsuccess = () => data = req.result;
        tx.oncomplete = () => { db.close(); accept(data); }; tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    const decoded = async row => { check(row.blob instanceof Blob, 'IndexedDB did not restore a real Blob'); const bitmap = await createImageBitmap(row.blob); const dimensions={width:bitmap.width,height:bitmap.height};bitmap.close();return dimensions; };
    const paste = (...blobs) => {
      const data = new DataTransfer();
      blobs.forEach((blob,index) => data.items.add(new File([blob], 'synthetic-browser-image-'+index+'.'+blob.type.split('/')[1], {type:blob.type})));
      const event = new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data});
      check(!event.isTrusted, 'Fixture must remain a controlled synthetic paste'); document.getElementById('input').dispatchEvent(event);
    };
    const reload = () => { history.replaceState(null,'','/#' + token); location.reload(); };
    (async () => {
      await report('script-started',{userAgent:navigator.userAgent});
      await wait(() => document.getElementById('messages')?.dataset.sessionId && !document.getElementById('input').disabled
        && !document.getElementById('new').disabled && document.getElementById('status').textContent==='', 'official Client ready');
      const sid = document.getElementById('messages').dataset.sessionId;
      let state = JSON.parse(localStorage.getItem(key) || 'null');
      if (!state) {
        const canvas=document.createElement('canvas');canvas.width=64;canvas.height=32;
        const ctx=canvas.getContext('2d');ctx.fillStyle='#17a25c';ctx.fillRect(0,0,64,32);ctx.fillStyle='#fff';ctx.fillRect(4,4,12,12);
        const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));check(blob,'Canvas PNG failed');paste(blob);
        await wait(() => !document.getElementById('image-preview').hidden && !document.getElementById('send').disabled && document.querySelector('#image-items img')?.naturalWidth===64, 'real paste preview');
        const saved=await rows(sid);check(saved.length===1,'Paste must store exactly one image');
        const dim=await decoded(saved[0]);check(dim.width===64&&dim.height===32,'Real decoder/draft dimensions differ');
        await report('paste-persisted',{sid,width:dim.width,height:dim.height,controlledPaste:true});
        const broken=new Uint8Array(33);broken.set([137,80,78,71,13,10,26,10]);const view=new DataView(broken.buffer);view.setUint32(8,13);broken.set([73,72,68,82],12);view.setUint32(16,64);view.setUint32(20,32);broken[24]=8;broken[25]=6;
        paste(new Blob([broken],{type:'image/png'}));
        await wait(() => document.getElementById('status').classList.contains('error'), 'real decoder rejects corrupt PNG', true);
        check((await rows(sid)).length===1,'Corrupt image entered actual IndexedDB');
        await report('corrupt-png-rejected',{sid,retainedDrafts:1});
        localStorage.setItem(key,JSON.stringify({stage:'reload',sid,imageId:saved[0].id}));reload();return;
      }
      check(sid===state.sid,'Reload/reopen changed the official session');
      if (state.stage==='reload'||state.stage==='send') {
        await wait(() => !document.getElementById('image-preview').hidden && document.querySelector('#image-items img')?.naturalWidth===64, 'persistent draft after reload/reopen');
        const saved=await rows(sid);check(saved.length===1&&saved[0].id===state.imageId,'Draft identity did not persist');
        const dim=await decoded(saved[0]);check(dim.width===64&&dim.height===32,'Persisted Blob cannot be decoded');
        check(document.getElementById('input').value==='','Smoke must send image-only input');
        if(state.stage==='reload') {localStorage.setItem(key,JSON.stringify({...state,stage:'send'}));await report('idb-reloaded',{sid,...dim,blobBytes:saved[0].blob.size,controlledPaste:true,userAgent:navigator.userAgent});return;}
        const encoded=[];
        for (const type of ['image/jpeg','image/webp']) {
          const canvas=document.createElement('canvas');canvas.width=64;canvas.height=32;
          const ctx=canvas.getContext('2d');ctx.fillStyle=type==='image/jpeg'?'#d94432':'#275fc7';ctx.fillRect(0,0,64,32);
          const blob=await new Promise(r=>canvas.toBlob(r,type));check(blob&&blob.type===type,'Browser did not encode '+type);encoded.push(blob);
        }
        paste(...encoded);
        await wait(() => document.querySelectorAll('#image-items .draft-image').length===3 && !document.getElementById('send').disabled
          && [...document.querySelectorAll('#image-items img')].every(img=>img.naturalWidth===64&&img.naturalHeight===32),'three-format real multi-paste');
        const multiple=await rows(sid);check(multiple.length===3,'Batch paste did not persist three real Blobs');
        const types=multiple.map(row=>row.mediaType).sort();check(JSON.stringify(types)===JSON.stringify(['image/jpeg','image/png','image/webp']),'Draft MIME types differ');
        for(const row of multiple){const actual=await decoded(row);check(actual.width===64&&actual.height===32,'Real multi-format decode differs');}
        const jpeg=multiple.find(row=>row.mediaType==='image/jpeg');
        const jpegRow=[...document.querySelectorAll('#image-items .draft-image')].find(row=>row.dataset.imageId===jpeg.id);
        check(jpegRow,'JPEG preview missing');jpegRow.querySelector('button[data-remove-image]').click();
        await wait(async () => (await rows(sid)).length===2 && document.querySelectorAll('#image-items .draft-image').length===2,'remove one image retains the other two');
        check(!(await rows(sid)).some(row=>row.id===jpeg.id),'Removed JPEG resurrected');
        paste(encoded[0]);
        await wait(() => document.querySelectorAll('#image-items .draft-image').length===3 && !document.getElementById('send').disabled,'JPEG re-added beside existing images');
        await report('multi-format-ready',{sid,count:3,types,removedImageId:jpeg.id,readded:true,controlledPaste:true});
        await wait(() => !document.getElementById('send').disabled,'image-only send enabled');document.getElementById('send').click();
        await wait(() => document.querySelector('#messages .message.assistant')?.textContent.includes('fixture-answer-1') && document.getElementById('stop').hidden,'fixture official image turn');
        await wait(async () => (await rows(sid)).length===0,'accepted draft removed from IndexedDB');
        localStorage.setItem(key,JSON.stringify({...state,stage:'history'}));reload();return;
      }
      check(state.stage==='history','Unexpected smoke phase');
      await wait(() => document.querySelector('#messages .message.assistant')?.textContent.includes('fixture-answer-1'),'official history restored');
      await wait(() => document.querySelectorAll('#messages .message.user .image-thumbnail img').length===3
        && [...document.querySelectorAll('#messages .message.user .image-thumbnail img')].every(img=>img.naturalWidth===64&&img.naturalHeight===32),'three official attachment thumbnails decoded');
      const palettes=[];
      for(const img of document.querySelectorAll('#messages .message.user .image-thumbnail img')) {
        const canvas=document.createElement('canvas');canvas.width=64;canvas.height=32;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
        const rgb=[...ctx.getImageData(32,16,1,1).data].slice(0,3);palettes.push(rgb);
        const expected=img.alt.endsWith('.png')?[23,162,92]:img.alt.endsWith('.jpeg')?[217,68,50]:img.alt.endsWith('.webp')?[39,95,199]:null;
        check(expected&&rgb.every((value,index)=>Math.abs(value-expected[index])<=10),'Thumbnail pixels do not belong to the named image');
      }
      for(const thumb of document.querySelectorAll('#messages .message.user .image-thumbnail')) {
        thumb.click();
        await wait(() => document.querySelector('dialog.image-lightbox[open] img')?.naturalWidth===64,'history image lightbox');
        const dialog=document.querySelector('dialog.image-lightbox[open]');check(dialog.querySelector('img').naturalHeight===32,'Lightbox actual image height differs');
        check(dialog.querySelector('img').src===thumb.querySelector('img').src,'Lightbox opened a different image');
        dialog.querySelector('button').click();check(!dialog.open,'Lightbox did not close');
      }
      check((await rows(sid)).length===0,'Sent image reappeared as unsent draft');
      await report('complete',{sid,historyWidth:64,historyHeight:32,historyImages:3,palettes,lightbox:true,persistedDraftRemoved:true,errors});
    })().catch(error => report('error',{message:String(error?.message||error),errors}).catch(()=>{}));
  })();`;
}

async function launch(executable: string, url: string, number: number) {
  await unlink(join(profile, 'DevToolsActivePort')).catch(error => { if (error.code !== 'ENOENT') throw error; });
  const log = createWriteStream(join(runRoot, `chrome-${number}.stderr.log`));
  const child = spawn(executable, ['--headless', '--window-size=560,900', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, url],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr!.pipe(log);
  const exited = new Promise<{code:number|null;signal:NodeJS.Signals|null}>((accept,reject) => { child.once('error',reject);child.once('exit',(code,signal)=>accept({code,signal})); });
  const timed = Promise.withResolvers<never>(); let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    if (child.exitCode !== null || child.signalCode !== null) { await exited; return; }
    try {
      const [port,path] = (await readFile(join(profile,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/);
      assert.match(port!, /^\d{1,5}$/); assert.ok(Number(port)>0&&Number(port)<=65535); assert.match(path!, /^\/devtools\/browser\/[A-Za-z0-9-]+$/);
      await new Promise<void>((accept,reject) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);const timer=setTimeout(()=>{socket.close();reject(new Error('Owned browser close timeout'));},2000);
        socket.addEventListener('open',()=>socket.send(JSON.stringify({id:1,method:'Browser.close'})),{once:true});
        socket.addEventListener('close',()=>{clearTimeout(timer);accept();},{once:true});socket.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('Owned browser close failed'));},{once:true});
      });
      await Promise.race([exited,delay(2000).then(()=>{throw new Error('Owned browser did not exit');})]);
    } catch {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await Promise.race([exited,delay(2000).then(()=>{throw new Error('Own browser cleanup failed');})]);
    }
    log.end();
  })();
  const timer=setTimeout(()=>{timed.reject(new Error('Headless Chrome exceeded 60 seconds'));void close();},60000);
  return { child, exited, timed:timed.promise, async close(){clearTimeout(timer);await close();} };
}

async function ownPageCommand(method: string, params: object) {
  const [port]=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/);assert.match(port!,/^\d{1,5}$/);
  const pages=await(await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(2000)})).json() as {type:string;url:string;webSocketDebuggerUrl:string}[];
  const page=pages.find(row=>row.type==='page'&&row.url.startsWith(proxyOrigin+'/'));
  assert.ok(page,'Owned headless process has no test-origin page');
  const endpoint=new URL(page.webSocketDebuggerUrl);assert.equal(endpoint.hostname,'127.0.0.1');assert.equal(endpoint.port,port);
  return new Promise<any>((accept,reject)=>{
    const socket=new WebSocket(endpoint);const timer=setTimeout(()=>{socket.close();reject(new Error('Test-page diagnostic timeout'));},3000);
    const end=(error?:Error,result?:unknown)=>{clearTimeout(timer);socket.close();if(error)reject(error);else accept(result);};
    socket.addEventListener('open',()=>socket.send(JSON.stringify({id:1,method,params})),{once:true});
    socket.addEventListener('message',event=>{const packet=JSON.parse(String(event.data));if(packet.id===1)end(packet.error?new Error(packet.error.message):undefined,packet.result);});
    socket.addEventListener('error',()=>end(new Error('Test-page diagnostic connection failed')),{once:true});
  });
}
async function screenshot(name: string) {
  const result=await ownPageCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  await writeFile(join(runRoot,name),Buffer.from(result.data,'base64'));
}

async function removeOwn(path: string) {
  assert.equal(dirname(resolve(path)),resolve(runRoot));
  assert.ok((await realpath(path)).startsWith((await realpath(runRoot))+sep));
  await rm(path,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}

try {
  const executable = (await Promise.all(['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe']
    .map(async path=>{try{await access(path);return path;}catch{return undefined;}}))).find(Boolean);
  assert.ok(executable,'An existing Google Chrome installation is required');
  const asset=await readFile(join(appRoot,'dist/browser/app.js'));
  assert.ok(asset.includes(Buffer.from('aegis-assistant-image-drafts')),'Build current image UI before running this explicit smoke');
  receipt.frontendSha256=createHash('sha256').update(asset).digest('hex');receipt.chromeExeSha256=createHash('sha256').update(await readFile(executable)).digest('hex');
  receipt.sourceAppSha256=createHash('sha256').update(await readFile(join(appRoot,'src/client/app.ts'))).digest('hex');
  receipt.sourceImageDraftSha256=createHash('sha256').update(await readFile(join(appRoot,'src/client/image-drafts.ts'))).digest('hex');
  // SDK const enums are erased by the standard build. Use those existing Host
  // artifacts rather than ask Node's optional TS transformer to interpret SDK sources.
  const {startAssistantHost}=await import(pathToFileURL(join(appRoot,'dist/src/host/host.js')).href) as typeof import('../../src/host/host.ts');
  const {listenAssistantApp}=await import(pathToFileURL(join(appRoot,'dist/src/server/app.js')).href) as typeof import('../../src/server/app.ts');
  const {FixtureModel}=await import(pathToFileURL(join(appRoot,'dist/tests/support/runtime.js')).href) as typeof import('../support/runtime.ts');
  const model = new FixtureModel();
  fixtureCount=()=>model.calls.length;
  host = await startAssistantHost({dataRoot:home,model:{provider:'fixture-only',model:'fixture'},prepare(ctx){ctx.inject(['llm'],child=>child.llm.registerAdapter(['fixture-only'],model));}});
  app = await listenAssistantApp(host,token);
  const upstream=app;
  proxy=createServer((incoming,outgoing)=>{
    const route={path:new URL(incoming.url??'/',upstream.origin).pathname,method:incoming.method};if(routes.length<160)routes.push(route);
    if(incoming.url==='/__browser-image-smoke.js') {outgoing.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});outgoing.end(browserScript());return;}
    if(incoming.url===reportPath&&incoming.method==='POST') {
      if(incoming.headers.origin!==proxyOrigin){outgoing.writeHead(403);outgoing.end();return;}
      const chunks:Buffer[]=[];let size=0;incoming.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>16384)incoming.destroy();else chunks.push(chunk);});
      incoming.on('end',()=>{try{const record=JSON.parse(Buffer.concat(chunks).toString()) as Record<string,unknown>;stages.push(record);if(record.stage==='error'){failure=new Error(String(record.message));phaseOne.reject(failure);complete.reject(failure);}if(record.stage==='idb-reloaded')phaseOne.resolve();if(record.stage==='complete')complete.resolve();outgoing.writeHead(200);outgoing.end('{}');}catch{outgoing.writeHead(400);outgoing.end();}});return;
    }
    const target=new URL(incoming.url??'/',upstream.origin);
    const headers={...incoming.headers,host:target.host,...incoming.headers.origin?{origin:upstream.origin}:{}};
    const request=upstreamRequest(target,{method:incoming.method,headers},response=>{
      const headers={...response.headers};delete headers['content-length'];delete headers['transfer-encoding'];
      if(target.pathname==='/'&&response.statusCode===200){const chunks:Buffer[]=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>{outgoing.writeHead(200,headers);outgoing.end(Buffer.concat(chunks).toString().replace('<head>','<head><script src="/__browser-image-smoke.js"></script>'));});}
      else {outgoing.writeHead(response.statusCode??500,headers);response.pipe(outgoing);}
    });request.on('error',()=>{if(!outgoing.headersSent)outgoing.writeHead(502);outgoing.end();});incoming.on('aborted',()=>request.destroy());incoming.pipe(request);
  });
  await new Promise<void>((accept,reject)=>{proxy!.once('error',reject);proxy!.listen(0,'127.0.0.1',()=>accept());});
  const address=proxy.address();assert.ok(address&&typeof address!=='string');proxyOrigin=`http://127.0.0.1:${address.port}`;
  // Catch later-stage rejection immediately too, rather than leave an unhandled promise during phase one.
  void phaseOne.promise.catch(()=>{});void complete.promise.catch(()=>{});
  browser=await launch(executable,`${proxyOrigin}/#${token}`,1);
  diagnostic=setTimeout(()=>{
    void ownPageCommand('Runtime.evaluate',{expression:'JSON.stringify({url:location.origin+location.pathname,ready:document.readyState,smoke:document.documentElement.dataset.imageSmoke,status:document.getElementById("status")?.textContent,body:document.body?.innerText.slice(0,600),scripts:[...document.scripts].map(s=>new URL(s.src,location.href).pathname)})',returnByValue:true})
      .then(value=>{receipt.diagnostic=value.result?.value;}).catch(error=>{receipt.diagnostic=String(error.message);});
  },12000);
  await Promise.race([phaseOne.promise,browser.timed,browser.exited.then(()=>{throw new Error('Chrome exited before IDB reload verification');})]);
  clearTimeout(diagnostic);await screenshot('persistent-draft.png');
  await browser.close();browser=undefined;
  browser=await launch(executable,`${proxyOrigin}/#${token}`,2);
  await Promise.race([complete.promise,browser.timed,browser.exited.then(()=>{throw new Error('Chrome exited before official image history verification');})]);
  await screenshot('official-image-history.png');
  await browser.close();browser=undefined;
  assert.equal(failure,undefined);assert.equal(model.calls.length,1);
  const completed=stages.find(row=>row.stage==='complete');assert.ok(completed&&typeof completed.sid==='string');
  const material=await host.sessionQuery.readSurface(completed.sid as SessionId);
  const journal=await host.sessionController.page({address:{kind:'session',sessionId:completed.sid as SessionId},maxMessages:200},AbortSignal.timeout(5000));
  assert.ok(journal.records.some(row=>row.type==='event'&&(row.event as SessionEvent).type==='turn/end'
    &&(row.event as Extract<SessionEvent,{type:'turn/end'}>).data.reason.kind==='completed'));
  const refs=material.events.flatMap(event=>event.type==='user/message'?event.data.content.filter(block=>block.type==='image'):[]);
  assert.equal(refs.length,3);assert.equal(model.calls[0]!.messages.flatMap(message=>message.content).filter(block=>block.type==='image').length,3);
  const historyIds=refs.map(block=>block.attachment.attachmentId).sort();
  assert.equal(new Set(historyIds).size,3,'Three unique images, not the same attachment repeated');
  assert.deepEqual(model.calls[0]!.messages.flatMap(message=>message.content).flatMap(block=>block.type==='image'?[block.attachment.attachmentId]:[]).sort(),historyIds);
  await host.sessionPersistence.flush();
  receipt.status='passed';receipt.officialImageReferences=refs.length;receipt.fixtureModelCalls=model.calls.length;receipt.browserProcesses=2;
} catch(error) {receipt.status='failed';receipt.error=String(error instanceof Error?error.message:error);process.exitCode=1;}
finally {
  clearTimeout(diagnostic);
  try {await browser?.close();} finally {
    try {if(proxy){proxy.closeAllConnections();await new Promise<void>(accept=>proxy!.close(()=>accept()));}}
    finally {try{await app?.dispose();}finally{await host?.fiber.dispose();}}
  }
  receipt.finishedAt=new Date().toISOString();
  receipt.fixtureModelCalls=fixtureCount();
  await writeFile(join(runRoot,'receipt.json'),JSON.stringify(receipt,null,2).split(token).join('[test capability]')+'\n');
  await removeOwn(profile);await removeOwn(home);
}
process.stdout.write(JSON.stringify({status:receipt.status,scope:receipt.scope,receipt:join(runRoot,'receipt.json')})+'\n');
