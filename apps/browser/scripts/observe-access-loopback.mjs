import {createHash, randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {isIP} from 'node:net';
import {mkdtemp, readFile} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {writeJsonExclusive} from '../../../packages/core/src/script-risk/evaluation/blind-protocol.mjs';
import {isValidCorrelationId} from './macos-access-phase1-evidence.mjs';

export async function observeLoopback(options, onReady) {
  const {correlationId, endpoint, expectedPeers = [], ipv6 = false, port = 0, timeoutMs = 60000} = options;
  if (!isValidCorrelationId(correlationId) || !/\/(load|off)$/u.test(correlationId) ||
      typeof endpoint !== 'string' || !/^[\w.-]{1,128}$/u.test(endpoint)) {
    throw new Error('请提供 load 或 off 步骤的完整关联 ID 和受控端点名称');
  }
  if (expectedPeers.some(ip => !isIP(ip) || ip.includes('%')) ||
      (correlationId.endsWith('/load') && !expectedPeers.length)) {
    throw new Error('load 步骤需要事先指定有效的预期出口 IP');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535 ||
      !Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 300000) {
    throw new Error('端口或观测时限无效');
  }

  const channel = ipv6 ? 'ipv6' : 'http';
  const path = '/' + randomBytes(24).toString('hex');
  const page = await readFile(join(dirname(fileURLToPath(import.meta.url)), '..', 'testdata', 'mac-privacy', 'loopback.html'));
  let origin;
  let timer;
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.on('error', error => { reject(error); });
    server.on('request', (request, response) => {
      const finish = (code, body = '') => {
        response.writeHead(code, {'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8',
          'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"});
        response.end(body);
      };
      if (request.headers.host !== origin.host) return finish(404);
      if (request.method === 'GET' && request.url === path) return finish(200, page);
      const nonce = request.url.slice(path.length + 1);
      if (request.method !== 'POST' || request.headers.origin !== origin.origin ||
          !request.url.startsWith(path + '/') || !/^[a-f0-9]{32}$/u.test(nonce)) return finish(404);
      const probe = {channel, endpoint, nonce};
      const browserRow = correlationId.endsWith('/load') ? {...probe, expectedPeers} : probe;
      const receipts = [
        {source: 'browser', correlationId, records: [browserRow]},
        {source: 'origin', correlationId, records: [{...probe, peer: request.socket.remoteAddress}]},
      ];
      response.on('finish', () => resolve(receipts));
      finish(200, '已接收');
    });
    timer = setTimeout(() => reject(new Error('等待原生浏览器探针超时')), timeoutMs);
    server.listen(port, ipv6 ? '::1' : '127.0.0.1', () => {
      origin = new URL(`http://${ipv6 ? '[::1]' : '127.0.0.1'}:${server.address().port}`);
      Promise.resolve().then(() => onReady(origin.origin + path)).catch(reject);
    });
  }).finally(async () => {
    clearTimeout(timer);
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  });
}

async function main() {
  const {values} = parseArgs({options: {
    pack: {type: 'string'}, correlation: {type: 'string'}, endpoint: {type: 'string'},
    'expected-peer': {type: 'string', multiple: true}, ipv6: {type: 'boolean'},
    port: {type: 'string'}, 'timeout-ms': {type: 'string'},
  }});
  if (!values.pack) throw new Error('需要 --pack 指向已有验收包目录');
  const receipts = await observeLoopback({
    correlationId: values.correlation, endpoint: values.endpoint, expectedPeers: values['expected-peer'],
    ipv6: values.ipv6, port: Number(values.port ?? 0), timeoutMs: Number(values['timeout-ms'] ?? 60000),
  }, url => console.error(`请在本次验收浏览器中打开 ${url}`));
  const directory = await mkdtemp(join(values.pack, 'artifacts', 'loopback-'));
  const artifacts = [];
  for (const receipt of receipts) {
    const bytes = JSON.stringify(receipt, null, 2) + '\n';
    const file = receipt.source + '.json';
    writeJsonExclusive(join(directory, file), receipt);
    artifacts.push({kind: 'network-observation', path: `artifacts/${basename(directory)}/${file}`,
      sha256: createHash('sha256').update(bytes).digest('hex')});
  }
  process.stdout.write(JSON.stringify(artifacts, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
