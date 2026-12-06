#!/usr/bin/env node

import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {access, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createServer, get} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {parseArgs, promisify} from 'node:util';

const exec = promisify(execFile);
const pages = [
  ['default.test', '/baseline'],
  ['shop.alpha.test', '/first'],
  ['beta.test', '/second'],
  ['news.alpha.test', '/third'],
  ['follow.alpha.test', '/browser-default'],
  ['help.shop.alpha.test', '/site-default'],
  ['default.test', '/finish'],
];
const marker = 'site-language-fixture-complete';
const contentHost = 'shop.alpha.test';
const frameHost = 'frame.default.test';
const configuredFrameHost = 'beta.test';

async function startFixture() {
  const observations = [];
  const embedded = {};
  const hosts = [...new Set([...pages.map(([host]) => host), frameHost])];
  const server = createServer((request, response) => {
    const port = server.address().port;
    const host = hosts.find(name => request.headers.host === name + ':' + port);
    if (!host || !request.url?.startsWith('/')) {
      response.writeHead(404).end();
      return;
    }
    // 请求仅用于匹配已知路由，响应中的地址全部来自本地测试服务。
    const target = new URL('http://127.0.0.1' + request.url);
    const language = request.headers['accept-language'] ?? null;
    if (host === contentHost && target.pathname === '/scope') {
      embedded.document = language;
      response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}).end(
        '<!doctype html><title>' + marker + '</title><img id="sample">' +
        '<script>document.getElementById("sample").src="/pixel?ui="+encodeURIComponent(navigator.language)+'+
        '"&list="+encodeURIComponent(JSON.stringify(navigator.languages))</script>' +
        '<iframe src="http://' + frameHost + ':' + port + '/embed"></iframe>' +
        '<iframe src="http://' + configuredFrameHost + ':' + port + '/configured-frame"></iframe>');
      return;
    }
    if (host === contentHost && target.pathname === '/pixel') {
      embedded.imageRequest = language;
      embedded.navigatorLanguage = target.searchParams.get('ui');
      const list = target.searchParams.get('list');
      try { embedded.navigatorLanguages = JSON.parse(list); } catch { embedded.navigatorLanguages = null; }
      response.writeHead(200, {'Content-Type': 'image/svg+xml'}).end('<svg xmlns="http://www.w3.org/2000/svg"/>');
      return;
    }
    if (host === frameHost && target.pathname === '/embed') {
      embedded.frameRequest = language;
      response.writeHead(200, {'Content-Type': 'text/html'}).end('<title>embedded</title>');
      return;
    }
    if (host === configuredFrameHost && target.pathname === '/configured-frame') {
      embedded.configuredFrameRequest = language;
      response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(
        '<!doctype html><img id="sample"><script>document.getElementById("sample").src=' +
        '"/configured-read?ui="+encodeURIComponent(navigator.language)+' +
        '"&list="+encodeURIComponent(JSON.stringify(navigator.languages))</script>');
      return;
    }
    if (host === configuredFrameHost && target.pathname === '/configured-read') {
      embedded.configuredFrameLanguage = target.searchParams.get('ui');
      try { embedded.configuredFrameLanguages = JSON.parse(target.searchParams.get('list')); }
      catch { embedded.configuredFrameLanguages = null; }
      response.writeHead(200, {'Content-Type': 'image/svg+xml'}).end('<svg xmlns="http://www.w3.org/2000/svg"/>');
      return;
    }
    const index = pages.findIndex(([name, path]) => name === host && request.url === path);
    if (index < 0) {
      response.writeHead(404).end();
      return;
    }
    observations.push({host, path: pages[index][1], language});
    response.setHeader('Cache-Control', 'no-store');
    if (index > 0 && index < pages.length - 1) {
      response.writeHead(302, {Location: url(index + 1)}).end();
    } else {
      response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(
        '<!doctype html><title>' + marker + '</title><p>' + marker + '</p>');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  function url(index) {
    const [host, path] = pages[index];
    return 'http://' + host + ':' + server.address().port + path;
  }
  return {observations, embedded, url, scope: 'http://' + contentHost + ':' + server.address().port + '/scope',
    close: () => new Promise(resolveClose => {
    server.close(resolveClose);
    server.closeAllConnections();
  })};
}

function verifyContentScope(values, baseline) {
  assert.equal(values.document, 'fr', '本站主文档必须采用手选的法语');
  assert.equal(values.navigatorLanguage, 'fr', '本页脚本必须读到手选的首选内容语言');
  assert.deepEqual(values.navigatorLanguages, ['fr'], '本页脚本必须读到对应的完整内容语言列表');
  assert.equal(values.configuredFrameRequest, 'de', '已设置跨站子文档的请求必须采用该站点自己的德语');
  assert.equal(values.configuredFrameLanguage, 'de', '已设置跨站子文档的脚本必须读取自己的德语');
  assert.deepEqual(values.configuredFrameLanguages, ['de'], '已设置跨站子文档必须使用自己的语言列表');
  for (const field of ['imageRequest', 'frameRequest']) {
    assert.equal(values[field], baseline, field + ' 应保留对照请求完整的浏览器语言列表');
  }
}

function verify(observations) {
  assert.deepEqual(observations.map(({host, path}) => [host, path]), pages,
    '服务端必须按顺序收到直接导航和全部跳转');
  const [baseline, shop, otherSite, news, follow, help, final] = observations.map(row => row.language);
  assert.match(baseline ?? '', /^en-US(?:,|$)/i, '继承对照必须读到临时资料的英语偏好');
  assert.equal(shop, 'fr', '精确主机的选择优先于主域设置');
  assert.equal(otherSite, 'de', '跨站重定向必须改用目标站点的偏好');
  assert.equal(news, 'ja', '同一主域下未配置的子域继承原有主域偏好');
  assert.equal(follow, baseline, '子域显式跟随浏览器时必须跳过主域语言');
  assert.equal(help, 'ja', '精确主机的选择只作用于该主机');
  assert.equal(final, baseline, '跳转到未设置的站点必须恢复浏览器语言');
}

async function runBrowser(fixture, executable) {
  const binary = resolve(executable);
  await access(binary, constants.X_OK);
  const profile = await mkdtemp(join(tmpdir(), 'aegis-language-test-'));
  try {
    // 每次运行分配新的私有目录，仅写合成站点，保留浏览器原有协商特性开关。
    await mkdir(join(profile, 'Default'));
    await writeFile(join(profile, 'First Run'), '');
    await writeFile(join(profile, 'Default/Preferences'), JSON.stringify({
      intl: {accept_languages: 'en-US,en', selected_languages: 'en-US,en'},
      aegis: {site_content_languages: {
        'alpha.test': 'ja', 'beta.test': 'de', 'shop.alpha.test': 'fr', 'follow.alpha.test': '',
      }},
    }));
    for (const url of [fixture.url(0), fixture.url(1), fixture.scope]) {
      const {stdout} = await exec(binary, [
        '--user-data-dir=' + profile, '--headless=new', '--dump-dom',
        '--no-first-run', '--no-default-browser-check', '--use-mock-keychain',
        '--disable-background-networking', '--disable-component-update',
        '--disable-sync', '--no-proxy-server', '--no-pings',
        '--host-resolver-rules=MAP *.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost',
        url,
      ], {timeout: 40000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024});
      assert.ok(stdout.includes(marker), '浏览器必须成功加载本机测试页');
    }
    verifyContentScope(fixture.embedded, fixture.observations[0]?.language);
  } catch (error) {
    throw new Error('独立浏览器的语言检查失败：' + error.message, {cause: error});
  } finally {
    await rm(profile, {recursive: true, force: true, maxRetries: 3, retryDelay: 100});
  }
}

// 自测以手动指定的请求头驱动 HTTP 服务，验证 302 链、断言与失败对照。
async function selfTest(fixture) {
  const english = 'en-US,en;q=0.9';
  const values = [english, 'fr', 'de', 'ja', english, 'ja', english];
  const localPort = new URL(fixture.scope).port;
  for (const host of ['other.test:' + localPort, contentHost + ':0']) {
    const status = await new Promise((done, fail) =>
      get({hostname: '127.0.0.1', port: localPort, path: '/scope', headers: {Host: host}},
        response => { response.resume(); done(response.statusCode); }).on('error', error => { fail(error); }));
    assert.equal(status, 404, '服务只接受已知主机与实际监听端口');
  }
  let target = fixture.url(0);
  for (const [index, language] of values.entries()) {
    if (index === 1) target = fixture.url(1);
    const url = new URL(target);
    const response = await new Promise((success, failure) =>
      get({hostname: '127.0.0.1', port: url.port, path: url.pathname,
        headers: {Host: url.host, 'Accept-Language': language}}, success).on('error', error => { failure(error); }));
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    if (index > 0 && index < pages.length - 1) {
      assert.equal(response.statusCode, 302);
      target = response.headers.location;
      assert.equal(target, fixture.url(index + 1));
    } else {
      assert.equal(response.statusCode, 200);
      assert.ok(Buffer.concat(chunks).toString().includes(marker));
    }
  }
  verify(fixture.observations);
  // 手工输入只校验断言。浏览器模式另外记录父页、两个独立子文档和图片的请求。
  const scope = {
    document: 'fr', imageRequest: english, frameRequest: english,
    navigatorLanguage: 'fr', navigatorLanguages: ['fr'],
    configuredFrameRequest: 'de', configuredFrameLanguage: 'de', configuredFrameLanguages: ['de'],
  };
  verifyContentScope(scope, english);
  for (const field of Object.keys(scope)) {
    const wrong = Array.isArray(scope[field]) ? [...scope[field], 'en-US'] :
      scope[field] === english ? 'en-US,fr;q=0.9' : scope[field] === 'fr' ? 'de' : 'fr';
    assert.throws(() => verifyContentScope({...scope, [field]: wrong}, english), assert.AssertionError);
  }
  for (const [index, wrong] of [[0, null], [1, 'ja'], [2, 'ja'], [3, 'fr'],
    [4, 'ja'], [5, 'fr'], [6, 'ja']]) {
    const rows = structuredClone(fixture.observations);
    rows[index].language = wrong;
    assert.throws(() => verify(rows), assert.AssertionError);
  }
}

async function main() {
  const {values} = parseArgs({options: {
    executable: {type: 'string'}, 'self-test': {type: 'boolean'},
  }});
  assert.ok(Boolean(values['self-test']) !== Boolean(values.executable),
    '用法：--self-test 或 --executable <Chromium 可执行文件绝对路径>');
  const fixture = await startFixture();
  try {
    if (values['self-test']) await selfTest(fixture);
    else await runBrowser(fixture, values.executable);
    verify(fixture.observations);
    console.log(JSON.stringify({
      mode: values['self-test'] ? 'fixture-self-test' : 'browser-network',
      passed: true, observations: fixture.observations,
      ...(values.executable ? {contentScope: fixture.embedded} : {}),
    }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({passed: false, observations: fixture.observations, contentScope: fixture.embedded}, null, 2));
    throw error;
  } finally {
    await fixture.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
