import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PassThrough } from 'node:stream';
import { setImmediate as tick } from 'node:timers/promises';
import { NativeChannel, NativeChannelError } from '../src/browser/native-channel.ts';

const frame = (value: unknown) => {
  const body = Buffer.from(JSON.stringify(value)), data = Buffer.alloc(body.length + 4);
  data.writeUInt32LE(body.length); body.copy(data, 4); return data;
};

test('click and approved submit can receive navigation replies after the ordinary RPC deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const input = new PassThrough(), output = new PassThrough();
  const packets: { kind: string; id: string; method: string; payload: { id?: string } }[] = [];
  output.on('data', data => packets.push(JSON.parse(data.subarray(4).toString('utf8'))));
  const channel = new NativeChannel({ input, output, onRequest: () => ({}), onEvent: () => {} });
  t.after(() => channel.close());

  const click = channel.request('context/action', { query: { operation: 'click' } });
  void click.catch(() => {});
  const submit = channel.request('context/action', { query: { operation: 'approved-submit' } });
  void submit.catch(() => {});
  const prepare = channel.request('context/action', { query: { operation: 'prepare-submit' } });
  const prepareDeadline = assert.rejects(prepare, error => error instanceof NativeChannelError && error.code === 'timeout');
  await tick();
  const [clickPacket, submitPacket, preparePacket] = packets.filter(packet => packet.kind === 'request');
  assert.ok(clickPacket && submitPacket && preparePacket);
  t.mock.timers.tick(10_050);
  await prepareDeadline;
  await tick();
  assert.deepEqual(packets.filter(packet => packet.method === 'request/cancel').map(packet => packet.payload.id), [preparePacket.id]);

  const result = { status: 'document-changed', inputStopped: true };
  input.write(frame({ version: 2, kind: 'response', id: clickPacket.id, ok: true, result }));
  input.write(frame({ version: 2, kind: 'response', id: submitPacket.id, ok: true, result }));
  assert.deepEqual(await click, result);
  assert.deepEqual(await submit, result);
  assert.equal(packets.filter(packet => packet.kind === 'request').length, 3);
});

test('workspace action has reply slack after runner stop without extending read and list',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const input=new PassThrough(),output=new PassThrough();
  const packets:{id:string;kind:string;method:string;payload:{id:string}}[]=[];
  output.on('data',data=>packets.push(JSON.parse(data.subarray(4).toString('utf8'))));
  const channel=new NativeChannel({input,output,onRequest:()=>({}),onEvent:()=>{}});
  t.after(()=>channel.close());
  const send=(operation:string)=>channel.request('context/workspace',{operation,query:{operation:'click'}});
  const click=send('action'),read=assert.rejects(send('read'),{code:'timeout'});
  await tick();t.mock.timers.tick(10001);await read;
  t.mock.timers.tick(6100);await tick();
  assert.deepEqual(packets.filter(p=>p.method==='request/cancel').map(p=>p.payload.id),[packets[1].id]);
  input.write(frame({version:2,kind:'response',id:packets[0].id,ok:true,result:{status:'unknown'}}));
  assert.deepEqual(await click,{status:'unknown'});
  const next=assert.rejects(send('read'),{code:'page-dialog-open'});
  await tick();input.write(frame({version:2,kind:'response',id:packets.at(-1)!.id,ok:false,error:'page-dialog-open'}));
  await next;assert.equal(channel.available,true);
});

for (const cause of ['timeout', 'canceled'] as const) {
  test(`an approved submit with ${cause} cancels once without replay and ignores a late reply`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const input = new PassThrough(), output = new PassThrough();
    const packets: { kind: string; id: string; method: string; payload: { id?: string } }[] = [];
    output.on('data', data => packets.push(JSON.parse(data.subarray(4).toString('utf8'))));
    const channel = new NativeChannel({ input, output, onRequest: () => ({}), onEvent: () => {} });
    t.after(() => channel.close());

    const controller = new AbortController();
    const submit = channel.request('context/action', { query: { operation: 'approved-submit' } }, controller.signal);
    const stopped = assert.rejects(submit, error => error instanceof NativeChannelError && error.code === cause);
    await tick();
    const original = packets[0];
    assert.ok(original);
    if (cause === 'timeout') {
      t.mock.timers.tick(15_999);
      await tick();
      assert.equal(packets.some(packet => packet.method === 'request/cancel'), false);
      t.mock.timers.tick(1);
    } else {
      controller.abort(new NativeChannelError('canceled'));
    }
    await stopped;
    const result = { status: 'document-changed', inputStopped: true };
    input.write(frame({ version: 2, kind: 'response', id: original.id, ok: true, result }));
    t.mock.timers.tick(16_000);
    await tick();
    assert.deepEqual(packets.filter(packet => packet.method === 'request/cancel').map(packet => packet.payload.id), [original.id]);
    assert.equal(channel.available, true);
    assert.equal(packets.filter(packet => packet.kind === 'request').length, 1);
  });
}

for (const error of ['submission-expired', 'submission-unavailable', 'not-found', 'unknown-submission-error']) {
  test(`framed ${error} response ${error.startsWith('unknown') ? 'closes the channel' : 'rejects only its request and permits the next request'}`, async t => {
    const input = new PassThrough(), output = new PassThrough(); const packets: any[] = [];
    output.on('data', data => packets.push(JSON.parse(data.subarray(4).toString('utf8'))));
    const channel = new NativeChannel({ input, output, onRequest: () => ({}), onEvent: () => {} }); t.after(() => channel.close());
    const request = error === 'not-found'
      ? channel.request('context/open-link', {url: 'https://example.test/login'})
      : channel.request('context/action', { query: { operation: 'approved-submit' } });
    const rejected = assert.rejects(request, value => value instanceof NativeChannelError
      && value.code === (error.startsWith('unknown') ? 'service-lost' : error));
    await tick(); const first = packets[0];
    input.write(frame({ version: 2, kind: 'response', id: first.id, ok: false, error })); await rejected;
    assert.equal(channel.available, !error.startsWith('unknown'));
    if (!channel.available) return;
    const next = channel.request('context/catalog', {}); await tick(); const packet = packets.at(-1);
    input.write(frame({ version: 2, kind: 'response', id: packet.id, ok: true, result: { controlled: 'next ordinary browser request' } }));
    assert.deepEqual(await next, { controlled: 'next ordinary browser request' });
  });
}
