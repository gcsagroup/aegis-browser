import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import test from 'node:test';
import {observeLoopback} from './observe-access-loopback.mjs';

const base = {correlationId: 'aegis-mac-p1/8ba3848a/sample/off', endpoint: 'local'};

test('缺少预期来源的保护探针及不适用的阶段在监听前被拒绝', async () => {
  await assert.rejects(observeLoopback({...base, correlationId: base.correlationId.replace('/off', '/load')}), /预期出口/u);
  await assert.rejects(observeLoopback({...base, correlationId: base.correlationId.replace('/off', '/fault')}), /关联 ID/u);
});

test('只接收本次同源随机路径，来源取自实际套接字', async () => {
  const nonce = randomBytes(16).toString('hex');
  const receipts = await observeLoopback({...base, timeoutMs: 5000}, async url => {
    const {origin} = new URL(url);
    const target = url + '/' + nonce;
    const page = await fetch(url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /crypto\.getRandomValues/u);
    assert.equal((await fetch(origin + '/')).status, 404);
    assert.equal((await fetch(target, {method: 'POST'})).status, 404);
    assert.equal((await fetch(target, {method: 'POST', headers: {Origin: 'https://other.invalid'}})).status, 404);
    await fetch(target, {method: 'POST', headers: {Origin: origin, 'X-Forwarded-For': '192.0.2.4'}});
  });
  assert.deepEqual(receipts.map(item => item.source), ['browser', 'origin']);
  assert.ok(receipts.every(item => item.records[0].nonce === nonce));
  assert.equal(receipts[1].records[0].peer, '127.0.0.1');
});

test('没有收到原生探针时超时退出', async () => {
  await assert.rejects(observeLoopback({...base, timeoutMs: 60}, () => {}), /探针超时/u);
});
