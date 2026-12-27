// 本机开发专用 HTTPS 中继。两端都使用宿主机的私网地址，上游固定为已有的密码库开发门户。
// 只读本机已生成的证书，使用 TLS 核验上下游。禁止回退到普通 HTTP 或记录请求内容。
import {readFileSync} from 'node:fs';
import {X509Certificate} from 'node:crypto';
import {createServer, request} from 'node:https';
import {isIPv4} from 'node:net';
import {join} from 'node:path';
import {pipeline} from 'node:stream';
import {pathToFileURL} from 'node:url';

const upstream = 'https://localhost:15276';

// Host 和所有写入的唯一 Origin 均须属于这个入口。拒绝跨主机、绝对地址、歧义路径和转发头。
export function acceptsPortalRequest(req, ip) {
  const host = ip + ':5276';
  const origins = req.headersDistinct.origin ?? [];
  const read = req.method === 'GET' || req.method === 'HEAD';
  return req.socket.encrypted === true && req.socket.remoteAddress === ip &&
      req.headersDistinct.host?.length === 1 && req.headers.host === host &&
      req.url.startsWith('/') && !req.url.startsWith('//') && !req.url.includes('\\') &&
      (read || ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) &&
      ((read && !origins.length) || (origins.length === 1 && origins[0] === 'https://' + host));
}

function forward(req, res, ca) {
  const headers = {};
  for (const key of ['accept', 'accept-language', 'content-type', 'content-length', 'cookie',
    'x-csrf-token', 'x-aegis-browser-account', 'if-none-match']) {
    if (req.headers[key] !== undefined) headers[key] = req.headers[key];
  }
  if (req.headers.origin) headers.origin = upstream;
  // 只允许已配置的 HTTPS 门户。保留门户生成的 CSP、Secure Cookie 和注册证明。
  const call = request(upstream, {
    method: req.method, path: req.url, headers, ca, family: 4, minVersion: 'TLSv1.3',
    lookup: (_, options, done) => options.all ?
        done(null, [{address: '127.0.0.1', family: 4}]) : done(null, '127.0.0.1', 4),
  }, response => {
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

// 对外只监听本机网卡。信任的上游公开证书来自现有开发库，保留原账号、授权和密钥。
export function startPortal(ip, linkDirectory) {
  if (!isIPv4(ip) || !/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(ip)) {
    throw Error('请传入本机网卡的局域网 IPv4 地址');
  }
  const dir = join(process.env.LOCALAPPDATA, 'AegisLinkDevelopment', ip);
  const cert = new X509Certificate(readFileSync(join(dir, 'site.der')));
  const portal = new X509Certificate(readFileSync(
      join(linkDirectory, '.cache/control-dev/browser-https/sites/portal.der')));
  if (cert.ca || !cert.checkIP(ip) || portal.ca || !portal.checkHost('localhost') ||
      Date.parse(cert.validTo) <= Date.now() || Date.parse(cert.validFrom) > Date.now()) {
    throw Error('开发门户证书无效或站点不匹配');
  }
  const options = {cert: cert.toString(), key: readFileSync(join(dir, 'site.key')),
    minVersion: 'TLSv1.3'};
  return createServer(options, (req, res) => {
    if (!acceptsPortalRequest(req, ip)) return res.writeHead(403).end();
    return forward(req, res, portal.toString());
  }).listen(5276, ip, () => console.log('Aegis Link https://' + ip + ':5276'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startPortal(process.argv[2], process.argv[3]);
}
