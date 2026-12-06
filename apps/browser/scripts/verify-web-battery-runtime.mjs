#!/usr/bin/env node

import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {cp, mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {parseArgs, promisify} from 'node:util';

const exec = promisify(execFile);
const top = 'battery-page.localhost';
const third = 'battery-embed.localhost';

async function measure(binary, protectedByDefault) {
  const page = await readFile(join(dirname(fileURLToPath(import.meta.url)), '..', 'testdata', 'mac-privacy', 'battery.html'));
  const results = {};
  const profile = await mkdtemp(join(tmpdir(), 'aegis-web-battery-'));
  let hold;
  let crossSiteFrame = false;
  const server = createServer((request, response) => {
    const port = server.address().port;
    const host = request.headers.host;
    const isTop = host === top + ':' + port;
    if (!isTop && host !== third + ':' + port) return response.writeHead(403).end();
    const path = request.url;
    if (request.method === 'POST' && path.startsWith('/result/') &&
        request.headers.origin === 'http://' + host) {
      results[isTop ? 'top' : 'thirdParty'] = path.slice('/result/'.length);
      response.writeHead(204).end();
      if (results.top && results.thirdParty) hold?.end();
      return;
    }
    // 等两页都真实调用过 API 后才放行页面加载，避免无头浏览器在异步回执前退出。
    if (isTop && path === '/hold') {
      hold = response;
      if (results.top && results.thirdParty) hold.end();
      return;
    }
    if (request.method !== 'GET' || path !== '/') return response.writeHead(404).end();
    if (!isTop) crossSiteFrame = request.headers['sec-fetch-site'] === 'cross-site' &&
      request.headers['sec-fetch-dest'] === 'iframe';
    response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
    response.end(page);
  });
  try {
    if (!protectedByDefault) {
      await cp(new URL('../testdata/mac-privacy/battery-off/', import.meta.url), profile, {recursive: true});
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await exec(binary, [
      '--user-data-dir=' + profile, '--headless=new', '--dump-dom',
      '--no-first-run', '--no-default-browser-check', '--use-mock-keychain',
      '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--no-proxy-server', '--no-pings',
      '--host-resolver-rules=MAP *.localhost 127.0.0.1, MAP * ~NOTFOUND',
      'http://' + top + ':' + server.address().port + '/',
    ], {timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024});
    return {...results, crossSiteFrame};
  } catch (error) {
    const mode = protectedByDefault ? '默认保护' : '关闭保护';
    throw new Error(mode + '下的网页电池验收失败，' + error.message, {cause: error});
  } finally {
    if (server.listening) await new Promise(done => {
      server.close(done);
      server.closeAllConnections();
    });
    await rm(profile, {recursive: true, force: true, maxRetries: 3, retryDelay: 100});
  }
}

function verify({defaultProtection, protectionOff}) {
  assert.deepEqual(defaultProtection, {top: 'denied', thirdParty: 'denied', crossSiteFrame: true},
    '默认保护下，顶层和跨站嵌入页都必须收到 NotAllowedError');
  assert.deepEqual(protectionOff, {top: 'readable', thirdParty: 'readable', crossSiteFrame: true},
    '用户关闭保护后，两处应能读取有效电池状态');
}

async function main() {
  const {values} = parseArgs({options: {executable: {type: 'string'}, 'self-test': {type: 'boolean'}}});
  assert.notEqual(Boolean(values.executable), Boolean(values['self-test']),
    '请指定 --executable <浏览器可执行文件> 或 --self-test');
  if (values['self-test']) {
    const cases = {
      defaultProtection: {top: 'denied', thirdParty: 'denied', crossSiteFrame: true},
      protectionOff: {top: 'readable', thirdParty: 'readable', crossSiteFrame: true},
    };
    verify(cases);
    for (const [mode, field, wrong] of [
      ['defaultProtection', 'top', 'readable'], ['defaultProtection', 'thirdParty', 'missing'],
      ['defaultProtection', 'top', 'insecure'], ['defaultProtection', 'thirdParty', undefined],
      ['defaultProtection', 'crossSiteFrame', false], ['protectionOff', 'top', 'denied'],
      ['protectionOff', 'thirdParty', 'unexpected-error'],
    ]) {
      const sample = structuredClone(cases);
      Object.assign(mode === 'protectionOff' ? sample.protectionOff : sample.defaultProtection, {[field]: wrong});
      assert.throws(() => verify(sample), assert.AssertionError);
    }
    console.log('网页电池隐私验收断言自测通过。');
    return;
  }
  const binary = resolve(values.executable);
  const observations = {
    defaultProtection: await measure(binary, true),
    protectionOff: await measure(binary, false),
  };
  process.stdout.write(JSON.stringify(observations, null, 2) + '\n');
  verify(observations);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
