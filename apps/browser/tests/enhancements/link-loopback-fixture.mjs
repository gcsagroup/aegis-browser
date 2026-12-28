// 仅用于合成账号。绑定 IPv4 回环，进程退出即丢弃全部会话与数据。
// iOS 联测时执行 node apps/browser/tests/enhancements/link-loopback-fixture.mjs。
import {randomBytes, randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {importAccountKey, seal, unseal} from '../../overlay/chrome/browser/resources/aegis/account_crypto.js';

export async function startLinkFixture(port = 0) {
  const sessions = new Map();
  let origin;
  const server = createServer(async (req, res) => {
    const reply = (status, data = {}) => {
      res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
      res.end(JSON.stringify({data}));
    };
    try {
      if (req.headers.host !== new URL(origin).host) return reply(403);
      const token = /^aegis_test_session=([a-f0-9-]{36})$/i.exec(req.headers.cookie || '')?.[1];
      if (!token) return reply(401);
      if (req.method === 'GET' && req.url === '/api/v1/auth/session' && !sessions.has(token)) {
        if (sessions.size >= 256) return reply(429);
        const id = 'test-' + randomUUID();
        sessions.set(token, {
          key: randomBytes(32).toString('base64'), rows: new Map(),
          identity: {principal: {id, email: id + '@example.invalid', kind: 'user'}, csrf_token: randomUUID()},
        });
      }
      const state = sessions.get(token);
      if (!state) return reply(401);
      const {identity, rows} = state;
      if (req.method === 'GET' && req.url === '/api/v1/auth/session') return reply(200, identity);
      const id = identity.principal.id;
      if (req.headers['x-aegis-browser-account'] !== id) return reply(403);
      if (req.method !== 'GET' &&
          (req.headers.origin !== origin || req.headers['x-csrf-token'] !== identity.csrf_token)) return reply(403);
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 3 * 1024 * 1024) return reply(413);
      }
      if (req.method === 'POST' && req.url === '/api/v1/auth/logout') {
        sessions.set(token, null);
        return reply(200);
      }
      if (req.method === 'POST' && req.url === '/api/v1/me/browser-sync/key')
        return reply(200, {key: state.key});
      const kind = /^\/api\/v1\/me\/browser-sync\/(bookmarks|bookmark_tree|history_tabs|reading_list|addresses|settings)$/.exec(req.url)?.[1];
      if (!kind) return reply(404);
      const before = rows.get(kind);
      if (req.method === 'GET') return reply(200, before ?? {version: 0});
      if (req.method !== 'PUT' || kind === 'bookmarks') return reply(405);
      const {expected_version: version, envelope} = JSON.parse(body);
      if (version !== (before?.version ?? 0)) return reply(409);
      // 在测试中模拟桌面接收者打开密文后重新加密，避免仅验证原样回显。
      const master = await importAccountKey(state.key);
      const binding = JSON.stringify(['aegis-link-v1', origin, id, kind]);
      const {value} = await unseal(envelope, master, binding);
      const next = {version: version + 1, envelope: await seal(value, master, binding)};
      if (state !== sessions.get(token)) return reply(401);
      if (rows.get(kind) !== before) return reply(409);
      rows.set(kind, next);
      return reply(200, next);
    } catch {
      return reply(400);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
  return {origin, close: () => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  })};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = await startLinkFixture(18768);
  console.log('本机 Aegis Link 合成账号服务已启动 ' + fixture.origin);
  process.once('SIGTERM', () => fixture.close());
  process.once('SIGINT', () => fixture.close());
}
