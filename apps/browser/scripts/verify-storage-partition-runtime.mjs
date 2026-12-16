#!/usr/bin/env node

import {dirname, join} from 'node:path';
import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer, request} from 'node:http';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {Script} from 'node:vm';
import {writeJsonExclusive} from '../../../packages/core/src/script-risk/evaluation/blind-protocol.mjs';

// 每一行都在全新顶层文档和 iframe 中运行。所有 iframe 使用同一来源和存储键。
const hosts = {T: 'storage-probe.localhost', A: 'alpha.localhost', B: 'beta.localhost'};
const stages = [
  ['T', 'write'], ['T', 'read'], ['A', 'read'], ['A', 'write'], ['A', 'read'],
  ['B', 'read'], ['B', 'write'], ['B', 'read'], ['A', 'read'],
];
const surfaces = ['cookie', 'partitionedCookie', 'cookieHTTP', 'partitionedCookieHTTP',
  'localStorage', 'indexedDB', 'cacheStorage'];
const completed = '已记录存储观测';

function classify(values) {
  if (values.every(v => v === 'missing')) return 'not-tested';
  const [firstWrite, firstRead, beforeA, writeA, readA, beforeB, writeB, readB, afterA] = values;
  // 任何外站标记都是直接证据，即使另一项能力或之后的步骤未完成。
  if ([beforeA, writeA, readA, afterA].some(v => ['T', 'B'].includes(v)) ||
      [beforeB, writeB, readB].some(v => ['T', 'A'].includes(v))) return 'shared';
  if (firstWrite !== 'T' || firstRead !== 'T') return 'first-party-unverified';
  if (values.includes('missing')) return 'incomplete';
  if ([writeA, readA, writeB, readB, afterA].every(v => v === 'empty' || v.startsWith('error:')) &&
      [beforeA, beforeB].every(v => v === 'empty' || v.startsWith('error:'))) return 'third-party-unavailable';
  if (beforeA === 'empty' && beforeB === 'empty' && writeA === 'A' && readA === 'A' &&
      writeB === 'B' && readB === 'B' && afterA === 'A') return 'partitioned';
  return 'incomplete';
}

function evaluate(rows, runnerPassed, existingCookieAllow = false) {
  const columns = rows.map(row => new Map(Object.entries(row)));
  const results = Object.fromEntries(surfaces.map(name => {
    const values = stages.map((_, step) => columns.at(step)?.get(name) ?? 'missing');
    return [name, {status: classify(values), values}];
  }));
  // 普通 Cookie 的拒绝必须有正对照：同一次运行内，第一方成功、两条观测路径
  // 在 A/B 全程都为空，且显式分区 Cookie 在 JS 与 HTTP 中均可读写。
  const plain = [results.cookie, results.cookieHTTP];
  if (existingCookieAllow) {
    // 两个观察面都必须完整证明同一条普通 Cookie 在 T、A、B 间共享。
    const sharedSequence = ['T', 'T', 'T', 'A', 'A', 'A', 'B', 'B', 'B'];
    for (const item of plain) {
      item.status = item.values.every((value, step) => value === sharedSequence.at(step))
        ? 'explicit-allow-observed' : 'explicit-allow-unverified';
    }
    const remaining = Object.entries(results).filter(([name]) => !['cookie', 'cookieHTTP'].includes(name)).map(([, item]) => item);
    if (remaining.some(item => item.status === 'shared')) return {status: 'shared', results};
    const verified = runnerPassed && plain.every(item => item.status === 'explicit-allow-observed') &&
      remaining.every(item => item.status === 'partitioned');
    return {status: verified ? 'verified' : 'incomplete', results};
  }
  const blocked = plain.every(({status, values}) =>
    status === 'third-party-unavailable' && values.slice(2).every(value => value === 'empty'));
  if (blocked && results.partitionedCookie.status === 'partitioned' &&
      results.partitionedCookieHTTP.status === 'partitioned') {
    for (const item of plain) item.status = 'blocked';
  }
  const statuses = Object.values(results).map(result => result.status);
  if (statuses.includes('shared')) return {status: 'shared', results};
  const verified = runnerPassed && statuses.every(value => value === 'partitioned' || value === 'blocked');
  return {status: verified ? 'verified' : 'incomplete', results};
}

async function startFixture() {
  const key = `aegis_${randomUUID()}`;
  const markers = new Map(Object.keys(hosts).map(label => [label, randomUUID()]));
  const labels = new Map([...markers].map(([label, value]) => [value, label]));
  const hostNames = new Map(Object.entries(hosts));
  const [framePage, topPage] = await Promise.all([
    readFile(join(dirname(fileURLToPath(import.meta.url)), '..', 'testdata', 'mac-privacy', 'storage-frame.html')),
    readFile(join(dirname(fileURLToPath(import.meta.url)), '..', 'testdata', 'mac-privacy', 'storage-page.html')),
  ]);
  const rows = [];
  const origin = label => `http://${hostNames.get(label)}:${server.address().port}`;
  const path = (role, step) => `/${key}/${role}/${step}`;
  const server = createServer(async (req, res) => {
    function send(status, type, data = '') {
      res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
      res.end(data);
    }
    try {
      const match = req.url?.match(/^\/([^/]+)\/(page|frame|scenario|cookies|seen)\/([0-8])$/);
      if (!match || match[1] !== key) return send(404, 'text/plain');
      const [, , role, number] = match;
      const step = Number(number);
      const [site, action] = stages.at(step);
      const expectedOrigin = origin(['frame', 'scenario', 'cookies'].includes(role) ? 'T' : site);
      if (`http://${req.headers.host}` !== expectedOrigin) return send(403, 'text/plain');
      if (req.method !== (role === 'seen' ? 'POST' : 'GET')) return send(405, 'text/plain');
      if (role === 'cookies') {
        const cookies = (req.headers.cookie ?? '').split(/;\s*/);
        const data = {};
        for (const name of ['cookie', 'partitionedCookie']) {
          const prefix = `${key}_${name}=`;
          data[`${name}HTTP`] = {value: cookies.find(item => item.startsWith(prefix))?.slice(prefix.length) ?? null};
        }
        return send(200, 'application/json', JSON.stringify(data));
      }
      if (role === 'scenario') {
        return send(200, 'application/json', JSON.stringify({key,
          marker: action === 'write' ? markers.get(site) : null,
          cookiePath: path('cookies', step), parentOrigin: origin(site)}));
      }
      if (role === 'frame') return send(200, 'text/html; charset=utf-8', framePage);
      if (role === 'page') return send(200, 'text/html; charset=utf-8', topPage);
      if (req.headers.origin !== expectedOrigin || step !== rows.length) return send(409, 'text/plain');
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8192) return send(413, 'text/plain');
      }
      const raw = new Map(Object.entries(JSON.parse(body)));
      const row = new Map();
      for (const name of surfaces) {
        const item = raw.get(name);
        if (typeof item?.error === 'string') row.set(name, `error:${item.error.slice(0, 80)}`);
        else if (item?.value === null) row.set(name, 'empty');
        else if (typeof item?.value === 'string') {
          row.set(name, labels.get(item.value) ?? 'unknown');
        } else return send(400, 'text/plain');
      }
      rows.push(Object.fromEntries(row));
      send(200, 'text/plain');
    } catch {
      send(400, 'text/plain');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {urls: stages.map(([site], step) => origin(site) + path('page', step)), rows,
    close: () => new Promise(done => {
      server.close(done);
      // 模拟器可能在最后一次回传后仍保留预连接。
      server.closeAllConnections();
    })};
}

async function requestStep(page, role, step, {headers = {}, body} = {}) {
  const key = page.pathname.split('/')[1];
  const response = await new Promise((accept, reject) => {
    const req = request({hostname: '127.0.0.1', port: page.port, path: `/${key}/${role}/${step}`,
      method: body ? 'POST' : 'GET', headers: {host: page.host, ...headers}}, accept);
    req.on('error', error => { reject(error); });
    req.end(body);
  });
  const parts = [];
  for await (const part of response) parts.push(part);
  return {status: response.statusCode, body: Buffer.concat(parts).toString()};
}

async function selfTest() {
  const isolated = ['T', 'T', 'empty', 'A', 'A', 'empty', 'B', 'B', 'A'];
  assert.equal(classify(isolated), 'partitioned');
  assert.equal(classify(isolated.with(5, 'A')), 'shared');
  assert.equal(classify(isolated.with(8, 'B')), 'shared');
  assert.equal(classify(isolated.with(2, 'T')), 'shared');
  assert.equal(classify(isolated.with(1, 'empty')), 'first-party-unverified');
  assert.equal(classify(isolated.with(3, 'error:SecurityError')), 'incomplete');
  assert.equal(classify(isolated.with(8, 'empty')), 'incomplete');
  assert.equal(classify(isolated.with(8, 'missing')), 'incomplete');
  assert.equal(classify(['T', 'T', ...Array(7).fill('error:SecurityError')]), 'third-party-unavailable');
  assert.equal(classify(['T', 'T', ...Array(7).fill('empty')]), 'third-party-unavailable');
  assert.equal(classify(Array(9).fill('missing')), 'not-tested');
  const rows = isolated.map((v, step) => Object.fromEntries(surfaces.map(name =>
    [name, step >= 2 && ['cookie', 'cookieHTTP'].includes(name) ? 'empty' : v])));
  assert.equal(evaluate(rows, true).results.cookieHTTP.status, 'blocked');
  assert.equal(evaluate(rows, true).status, 'verified');
  assert.equal(evaluate(rows, false).status, 'incomplete');
  // 单边看不到、第三方写入异常、第一方对照损坏、分区 Cookie 无法使用，都不能证明已阻止。
  for (const [step, name, value] of [[3, 'cookie', 'error:SecurityError'], [1, 'cookieHTTP', 'empty'],
    [8, 'partitionedCookieHTTP', 'empty'], [4, 'cookieHTTP', 'A']]) {
    const provisional = rows.with(step, {...rows.at(step), [name]: value});
    const checked = evaluate(provisional, true);
    assert.equal(checked.status, 'incomplete');
    assert.notEqual(checked.results.cookie.status, 'blocked');
  }
  assert.equal(evaluate(rows.with(5, {...rows[5], cookieHTTP: 'A'}), true).status, 'shared');
  const sharedSequence = ['T', 'T', 'T', 'A', 'A', 'A', 'B', 'B', 'B'];
  const allowRows = rows.map((row, step) => ({...row, cookie: sharedSequence.at(step), cookieHTTP: sharedSequence.at(step)}));
  assert.equal(evaluate(allowRows, true).status, 'shared');
  assert.equal(evaluate(allowRows, true, true).status, 'verified');
  assert.equal(evaluate(allowRows, false, true).status, 'incomplete');
  assert.equal(evaluate(rows, true, true).status, 'incomplete');
  assert.equal(evaluate(allowRows.with(2, {...allowRows[2], cookieHTTP: 'empty'}), true, true).status, 'incomplete');
  assert.equal(evaluate(allowRows.with(2, {...allowRows[2], indexedDB: 'T'}), true, true).status, 'shared');
  const fixture = await startFixture();
  try {
    const page = new URL(fixture.urls[0]);
    const key = page.pathname.split('/')[1];
    const hit = (role, step, options) => requestStep(page, role, step, options);
    for (const role of ['page', 'frame']) {
      const reply = await hit(role, 0);
      assert.equal(reply.status, 200);
      // 浏览器内联脚本不能因模板转义出错而仍然通过 Node 文件语法检查。
      new Script(reply.body.match(/<script>([\s\S]+)<\/script>/)[1]);
    }
    assert.equal((await hit('frame', 1, {headers: {host: 'wrong.localhost'}})).status, 403);
    const cookieReply = await hit('cookies', 0, {headers: {cookie: `${key}_cookie=one; ${key}_partitionedCookie=two`}});
    assert.deepEqual(JSON.parse(cookieReply.body), {cookieHTTP: {value: 'one'}, partitionedCookieHTTP: {value: 'two'}});
    const post = {headers: {origin: page.origin},
      body: JSON.stringify(Object.fromEntries(surfaces.map(name => [name, {value: null}])))};
    assert.equal((await hit('seen', 1, post)).status, 409);
    assert.equal((await hit('seen', 0, {...post, body: '{}'})).status, 400);
    assert.equal((await hit('seen', 0, post)).status, 200);
    assert.equal(fixture.rows.length, 1);
    assert.equal(fixture.rows[0].localStorage, 'empty');
    assert.equal((await hit('seen', 0, post)).status, 409);
  } catch (error) {
    throw new Error('存储回环服务自测未完成，' + error.message, {cause: error});
  } finally {
    await fixture.close();
  }
  process.stdout.write('存储隔离自测通过，覆盖隔离、泄漏、无能力、页面脚本及回环 HTTP 顺序校验。\n');
}

// 复用同一组页面和判断条件。每一步等到页面回传数据后才导航。
async function runEmulator(serial, fixture, timeout) {
  if (!/^emulator-\d+$/.test(serial)) throw new Error('请指定 Android 测试模拟器的序列号');
  const adb = (...args) => promisify(execFile)('adb', ['-s', serial, ...args], {timeout});
  const port = 'tcp:' + new URL(fixture.urls[0]).port;
  await adb('reverse', '--no-rebind', port, port);
  try {
    for (const [index, url] of fixture.urls.entries()) {
      await adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW',
        '--es', 'com.android.browser.application_id', 'org.gcsa.aegis.storageprobe',
        '-d', url, 'com.gcsa.aegis');
      const end = Date.now() + timeout;
      while (fixture.rows.length === index && Date.now() < end) await delay(100);
      if (fixture.rows.length !== index + 1) return [2, null];
    }
    return [0, null];
  } catch (error) {
    throw new Error('模拟器存储隔离检查失败，' + error.message, {cause: error});
  } finally {
    await adb('reverse', '--remove', port);
  }
}

const {values: options} = parseArgs({options: {chromium: {type: 'string'}, headless: {type: 'boolean'},
  'android-emulator': {type: 'string'},
  report: {type: 'string'}, 'timeout-ms': {type: 'string'}, 'existing-cookie-allow': {type: 'boolean'},
  'self-test': {type: 'boolean'}, help: {type: 'boolean'}}});
if (options.help) {
  console.log('Android 使用 --android-emulator emulator-端口号，在测试模拟器的普通窗口打开本机测试页。');
  console.log('用法：node apps/browser/scripts/verify-storage-partition-runtime.mjs [--chromium App路径] [--headless] [--timeout-ms 毫秒] [--report JSON路径] [--existing-cookie-allow] [--self-test]');
} else if (options['self-test']) {
  await selfTest();
} else {
  const fixture = await startFixture();
  try {
    const runner = fileURLToPath(new URL('verify-multisite-runtime.mjs', import.meta.url));
    const args = [runner, '--background-quiet', '--settle-ms', '0', '--expect-text', completed];
    if (options.chromium) args.push('--chromium', options.chromium);
    if (options.headless) args.push('--headless');
    if (options['existing-cookie-allow']) args.push('--existing-cookie-allow');
    if (options['timeout-ms']) args.push('--timeout-ms', options['timeout-ms']);
    for (const url of fixture.urls) args.push('--url', url);
    const serial = options['android-emulator'];
    if (serial !== undefined && (options.chromium || options.headless || !serial)) {
      throw new Error('请单独指定有效的 Android 测试模拟器');
    }
    const [code, signal] = serial
      ? await runEmulator(serial, fixture, Number(options['timeout-ms'] ?? 15000))
      : await once(spawn(process.execPath, args, {stdio: 'inherit'}), 'exit');
    const existingCookieAllow = options['existing-cookie-allow'] === true;
    const {results, status} = evaluate(fixture.rows, code === 0, existingCookieAllow);
    const report = {kind: 'aegis-storage-partition-runtime', status, finishedAt: new Date().toISOString(),
      chromium: serial ? 'com.gcsa.aegis@' + serial : options.chromium ?? process.env.AEGIS_CHROMIUM_BIN ?? null,
      runnerExit: {code, signal},
      cookiePolicy: existingCookieAllow ? 'existing-user-allow' : 'product-default',
      completedStages: fixture.rows.length, stages, hosts, results};
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (options.report) writeJsonExclusive(options.report, report);
    process.exitCode = status === 'verified' ? 0 : status === 'shared' ? 1 : 2;
  } catch (error) {
    throw new Error('候选浏览器的存储检查未完成，' + error.message, {cause: error});
  } finally {
    await fixture.close();
  }
}
