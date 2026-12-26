// Android 模拟器联调入口。仅在指定网卡接收本机模拟器的连接，绝不开放给局域网其他主机。
// 静态文件来自 Aegis Link 门户正式构建目录，身份和同步仍由正在运行的本机开发门户处理。
import {createReadStream, realpathSync, statSync} from 'node:fs';
import {createServer, request} from 'node:http';
import {isIPv4} from 'node:net';
import {extname, join} from 'node:path';
import {pipeline} from 'node:stream';
import {pathToFileURL} from 'node:url';

const upstream = 'http://127.0.0.1:5276';
const types = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.svg', 'image/svg+xml'], ['.wasm', 'application/wasm'],
  ['.webp', 'image/webp'], ['.woff2', 'font/woff2'], ['.png', 'image/png'],
]);

// 浏览器与原生请求均需匹配配置的 Host。写入必须有唯一的同源 Origin，
// 校验通过后才能映射到上游开发站，不能转发任意代理头、跨站请求或用户选择的目标。
export function acceptsPortalRequest(req, ip) {
  const host = ip + ':5276';
  const origins = req.headersDistinct.origin ?? [];
  const read = req.method === 'GET' || req.method === 'HEAD';
  return req.socket.remoteAddress === ip && req.headersDistinct.host?.length === 1 &&
      req.headers.host === host && req.url.startsWith('/') && !req.url.startsWith('//') &&
      !req.url.includes('\\') && (read || ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) &&
      ((read && !origins.length) || (origins.length === 1 && origins[0] === 'http://' + host));
}

function forwardApi(req, res) {
  const headers = {};
  for (const key of ['accept', 'accept-language', 'content-type', 'content-length', 'cookie',
    'x-csrf-token', 'x-aegis-browser-account', 'if-none-match']) {
    if (req.headers[key] !== undefined) headers[key] = req.headers[key];
  }
  if (req.headers.origin) headers.origin = upstream;
  // 仅流式转发，不写入 Cookie、表单或回执日志。取消登录同时中断上游请求。
  const call = request(upstream, {method: req.method, path: req.url, headers}, response => {
    const returned = {...response.headers};
    delete returned['access-control-allow-origin'];
    delete returned['access-control-allow-credentials'];
    delete returned.connection;
    if (returned.location?.startsWith(upstream + '/')) {
      returned.location = returned.location.slice(upstream.length);
    }
    res.writeHead(response.statusCode, returned);
    pipeline(response, res, () => {});
  });
  call.setTimeout(30000, () => call.destroy(new Error('开发门户超时')));
  call.on('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  res.on('close', () => call.destroy());
  req.pipe(call);
}

// 限定门户的单层静态资源和页面导航，禁止目录遍历、源码映射和符号链接。
function servePage(req, res, root, path) {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  const asset = /^\/assets\/[a-zA-Z0-9._-]+$/.test(path) ||
      ['/brand-mark.svg', '/aegis-link.svg'].includes(path);
  if (!asset && !req.headers.accept?.includes('text/html')) return res.writeHead(404).end();
  const file = join(root, asset ? path : 'index.html');
  const type = types.get(extname(file));
  try {
    if (!type || realpathSync(file) !== file || !statSync(file).isFile()) {
      return res.writeHead(404).end();
    }
  } catch {
    return res.writeHead(404).end();
  }
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', asset ? 'private, max-age=3600' : 'no-store');
  if (req.method === 'HEAD') return res.end();
  pipeline(createReadStream(file), res, () => {});
}

/** 启动模拟器专用入口，IP 必须属于当前主机，IPv4 地址由操作系统在监听时核实。 */
export function startPortal(ip, directory) {
  if (!isIPv4(ip) || !/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(ip)) {
    throw Error('请传入有线或无线网卡的局域网 IPv4 地址');
  }
  const root = realpathSync(directory);
  if (!statSync(join(root, 'index.html')).isFile()) throw Error('未找到门户构建产物');
  return createServer((req, res) => {
    if (!acceptsPortalRequest(req, ip)) return res.writeHead(403).end();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const path = req.url.split('?')[0];
    // 本机联调只记录入口及异常状态，不记录 URL 参数、账号、请求体或会话头。
    res.once('finish', () => {
      if (path === '/login/browser' || res.statusCode >= 400) {
        const kind = path.startsWith('/api/') ? 'API' : path.startsWith('/assets/') ? 'asset' : 'page';
        console.log(kind, req.method, res.statusCode);
      }
    });
    if (path.startsWith('/api/')) return forwardApi(req, res);
    return servePage(req, res, root, path);
  }).listen(5276, ip, () => console.log('Android Aegis Link http://' + ip + ':5276'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startPortal(process.argv[2], process.argv[3]);
}
