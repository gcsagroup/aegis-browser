#!/usr/bin/env node

import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {access, cp, mkdtemp, readFile, rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createServer, get} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs, promisify} from 'node:util';

const exec = promisify(execFile);
const profileFixture = new URL('../testdata/site-language/profile/', import.meta.url);
const pages = [
  ['default.test', '/baseline'],
  ['shop.alpha.test', '/first'],
  ['beta.test', '/second'],
  ['news.alpha.test', '/third'],
  ['follow.alpha.test', '/browser-default'],
  ['help.shop.alpha.test', '/site-default'],
  ['us.alpha.test', '/english-us'],
  ['uk.alpha.test', '/english-uk'],
  ['default.test', '/finish'],
];
const marker = 'site-language-fixture-complete';
const contentHost = 'shop.alpha.test';
const frameHost = 'frame.default.test';
const configuredFrameHost = 'beta.test';

function timezoneSample(query) {
  return ['zone', 'winter', 'summer', 'utc'].map(key => query.get(key));
}

async function startFixture() {
  const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'testdata', 'site-language', 'pages');
  const [baselinePage, scopePage, configuredPage] = await Promise.all([
    readFile(join(fixtureDir, 'baseline.html')),
    readFile(join(fixtureDir, 'scope.html')),
    readFile(join(fixtureDir, 'configured-frame.html')),
  ]);
  const observations = [];
  const embedded = {};
  const routes = pages.map(([host, path], index) => ({host, path, index}));
  const hosts = [...new Set([...routes.map(route => route.host), frameHost])];
  const documentHeaders = Object.freeze({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  const server = createServer((request, response) => {
    const port = server.address().port;
    const host = hosts.find(name => request.headers.host === name + ':' + port);
    if (!host || !request.url?.startsWith('/')) {
      response.writeHead(404).end();
      return;
    }
    // 客户端传回的值只用于断言，返回的网页始终是固定文件。
    const target = new URL('http://127.0.0.1' + request.url);
    const language = request.headers['accept-language'] ?? null;
    if (host === contentHost && target.pathname === '/scope') {
      embedded.document = language;
      response.writeHead(200, documentHeaders).end(scopePage);
      return;
    }
    if (host === contentHost && target.pathname === '/pixel') {
      embedded.imageRequest = language;
      embedded.documentTimezone = timezoneSample(target.searchParams);
      embedded.navigatorLanguage = target.searchParams.get('ui');
      try { embedded.navigatorLanguages = JSON.parse(target.searchParams.get('list')); }
      catch { embedded.navigatorLanguages = null; }
      response.writeHead(204).end();
      return;
    }
    if (host === frameHost && target.pathname === '/embed') {
      embedded.frameRequest = language;
      response.writeHead(200, documentHeaders).end(baselinePage);
      return;
    }
    if (host === configuredFrameHost && target.pathname === '/configured-frame') {
      embedded.configuredFrameRequest = language;
      response.writeHead(200, documentHeaders).end(configuredPage);
      return;
    }
    if (host === configuredFrameHost && target.pathname === '/configured-read') {
      embedded.frameTimezone = timezoneSample(target.searchParams);
      embedded.configuredFrameLanguage = target.searchParams.get('ui');
      try { embedded.configuredFrameLanguages = JSON.parse(target.searchParams.get('list')); }
      catch { embedded.configuredFrameLanguages = null; }
      response.writeHead(204).end();
      return;
    }
    const route = routes.find(entry => entry.host === host && entry.path === request.url);
    if (!route) {
      response.writeHead(404).end();
      return;
    }
    observations.push({host, path: route.path, language});
    if (route.index > 0 && route.index < routes.length - 1) {
      response.writeHead(302, {Location: url(route.index + 1), 'Cache-Control': 'no-store'}).end();
    } else {
      response.writeHead(200, documentHeaders).end(baselinePage);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  function url(index) {
    const route = routes.at(index);
    return 'http://' + route.host + ':' + server.address().port + route.path;
  }
  return {observations, embedded, url, scope: 'http://' + contentHost + ':' + server.address().port + '/scope',
    close: () => new Promise(resolveClose => {
      server.close(resolveClose);
      server.closeAllConnections();
    })};
}

function verifyContentScope(values, baseline) {
  assert.deepEqual(values.documentTimezone, ['Europe/Berlin', '-60', '-120', 'UTC'],
    '父页面必须使用柏林的冬夏时差，并保留调用方明确指定的 UTC');
  assert.deepEqual(values.frameTimezone, ['Asia/Tokyo', '-540', '-540', 'UTC'],
    '跨站子文档必须使用东京时区，显式 UTC 与父页设置均独立');
  assert.equal(values.document, 'fr-FR', '本站主文档的法语偏好必须包含地区');
  assert.equal(values.navigatorLanguage, 'fr-FR', '本页脚本应读到完整的法语地区码');
  assert.deepEqual(values.navigatorLanguages, ['fr-FR'], '本页语言列表只包含所选地区的法语');
  assert.equal(values.configuredFrameRequest, 'de-DE', '跨站子文档的请求应采用自己的德语地区码');
  assert.equal(values.configuredFrameLanguage, 'de-DE', '跨站子文档的脚本应读取自己的德语地区码');
  assert.deepEqual(values.configuredFrameLanguages, ['de-DE'], '跨站子文档只使用自己的语言列表');
  assert.equal(values.imageRequest, baseline, '图片请求应保留对照请求完整的浏览器语言列表');
  assert.equal(values.frameRequest, baseline, '未配置的跨站子文档请求应保留浏览器语言列表');
}

function verify(observations) {
  assert.deepEqual(observations.map(({host, path}) => [host, path]), pages,
    '服务端必须按顺序收到直接导航和全部跳转');
  const [baseline, shop, otherSite, news, follow, help, us, uk, final] = observations.map(row => row.language);
  assert.match(baseline ?? '', /^en-US(?:,|$)/i, '继承对照必须读到临时资料的英语偏好');
  assert.equal(shop, 'fr-FR', '精确主机的选择优先于主域设置');
  assert.equal(otherSite, 'de-DE', '跨站重定向必须改用目标站点的偏好');
  assert.equal(news, 'ja', '继承旧主域的手动选择时保留短码，不自动补地区');
  assert.equal(follow, baseline, '子域显式跟随浏览器时必须跳过主域语言');
  assert.equal(help, 'ja', '精确主机的选择只作用于该主机');
  assert.equal(us, 'en-US', '美国英语必须保留美国地区码');
  assert.equal(uk, 'en-GB', '同为英语的跳转也必须切换到目标主机的英国地区码');
  assert.equal(final, baseline, '跳转到未设置的站点必须恢复浏览器语言');
}

async function runBrowser(fixture, executable) {
  const binary = resolve(executable);
  await access(binary, constants.X_OK);
  const profile = await mkdtemp(join(tmpdir(), 'aegis-language-test-'));
  try {
    // 每份浏览器资料由仓库的合成样本复制到新建的私有临时目录。
    await cp(profileFixture, profile, {recursive: true});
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
  const preferences = JSON.parse(await readFile(new URL('Default/Preferences', profileFixture), 'utf8'));
  const rules = preferences.aegis.site_content_languages;
  assert.equal(rules['follow.alpha.test'], '', '样本应包含显式跟随浏览器的空值');
  const values = [english, rules[contentHost], rules[configuredFrameHost], rules['alpha.test'],
    english, rules['alpha.test'], rules['us.alpha.test'], rules['uk.alpha.test'], english];
  const localPort = new URL(fixture.scope).port;
  for (const host of ['other.test:' + localPort, contentHost + ':0']) {
    const request = get({hostname: '127.0.0.1', port: localPort, path: '/scope', headers: {Host: host}});
    const [response] = await once(request, 'response');
    response.resume();
    assert.equal(response.statusCode, 404, '服务只接受已知主机与实际监听端口');
  }
  let target = fixture.url(0);
  for (const [index, language] of values.entries()) {
    if (index === 1) target = fixture.url(1);
    const url = new URL(target);
    const request = get({hostname: '127.0.0.1', port: url.port, path: url.pathname,
      headers: {Host: url.host, 'Accept-Language': language}});
    const [response] = await once(request, 'response');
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
    document: 'fr-FR', imageRequest: english, frameRequest: english,
    documentTimezone: ['Europe/Berlin', '-60', '-120', 'UTC'],
    frameTimezone: ['Asia/Tokyo', '-540', '-540', 'UTC'],
    navigatorLanguage: 'fr-FR', navigatorLanguages: ['fr-FR'],
    configuredFrameRequest: 'de-DE', configuredFrameLanguage: 'de-DE', configuredFrameLanguages: ['de-DE'],
  };
  verifyContentScope(scope, english);
  const wrongDefault = 'en-US,fr;q=0.9';
  for (const wrong of [
    {document: 'de'}, {imageRequest: wrongDefault}, {frameRequest: wrongDefault},
    {documentTimezone: ['Europe/Berlin', '-60', '-60', 'UTC']},
    {frameTimezone: scope.documentTimezone},
    {frameTimezone: ['Asia/Tokyo', '-540', '-540', 'Asia/Tokyo']},
    {navigatorLanguage: 'de'}, {navigatorLanguages: ['fr', 'en-US']},
    {configuredFrameRequest: 'fr'}, {configuredFrameLanguage: 'fr'},
    {configuredFrameLanguages: ['de', 'en-US']},
    {document: 'fr'},
    {navigatorLanguage: 'fr'}, {navigatorLanguages: ['fr']}, {navigatorLanguages: ['fr-FR', 'en-US']},
    {configuredFrameRequest: 'de'}, {configuredFrameLanguage: 'de'},
    {configuredFrameLanguages: ['de']}, {configuredFrameLanguages: ['de-DE', 'en-US']},
  ]) {
    assert.throws(() => verifyContentScope({...scope, ...wrong}, english), assert.AssertionError);
  }
  for (const [index, wrong] of [[0, null], [1, 'fr'], [2, 'de'], [3, 'ja-JP'],
    [4, 'ja'], [5, 'fr-FR'], [6, 'en'], [7, 'en-US'], [8, 'en-GB']]) {
    const rows = fixture.observations.map((row, position) =>
      position === index ? {...row, language: wrong} : row);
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
    process.stdout.write(JSON.stringify({
      mode: values['self-test'] ? 'fixture-self-test' : 'browser-network',
      passed: true, observations: fixture.observations,
      ...(values.executable ? {contentScope: fixture.embedded} : {}),
    }, null, 2) + '\n');
  } catch (error) {
    console.error(JSON.stringify({passed: false, observations: fixture.observations, contentScope: fixture.embedded}, null, 2));
    throw error;
  } finally {
    await fixture.close();
  }
}

main().catch(error => {
  process.stderr.write(JSON.stringify({error: error.message}) + '\n');
  process.exitCode = 1;
});
