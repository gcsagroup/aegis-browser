// 只为新建的 Aegis 开发资料固定两个回环站点的公开叶证书。没有私钥输入，不更新现有资料或系统信任。
import { X509Certificate } from "node:crypto";
import { openSync, readSync, closeSync, mkdirSync, mkdtempSync, readFileSync, lstatSync } from "node:fs";
import { request } from "node:https";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

/** 固定本机服务身份。即使证书目录被错误配置，也不能把 CA 或多域证书写入开发资料。 */
export function validateLeaf(raw, host, now = Date.now()) {
  const cert = new X509Certificate(raw);
  const expected = host === "localhost" ? "DNS:localhost" : "DNS:fill.example.test";
  if (!["localhost", "fill.example.test"].includes(host) || cert.ca ||
      cert.subjectAltName !== expected || !cert.verify(cert.publicKey) ||
      cert.validFromDate.getTime() > now || cert.validToDate.getTime() <= now ||
      cert.validToDate - cert.validFromDate > 31 * 86400000 ||
      !cert.keyUsage?.includes("1.3.6.1.5.5.7.3.1")) {
    throw new Error("需要未过期、单一主机的本机开发叶证书");
  }
  return cert;
}

// 不使用代理、Cookie 或重定向。验证 TLS 主机名、原始 DER 和预期站点，防止错连到另一个测试实例。
function probe(cert, hostname, port, path, expected) {
  return new Promise((resolveProbe, reject) => {
    const req = request({
      hostname, port, path, family: 4, agent: false, ca: cert.toString(),
      // 保留的测试域名只用于当前两份开发资料；只将两个固定站点连接到本地回环，保留 TLS 名称校验。
      lookup: (_host, _options, callback) => callback(null, "127.0.0.1", 4),
      minVersion: "TLSv1.3", rejectUnauthorized: true, timeout: 8000,
    }, response => {
      const peer = response.socket.getPeerCertificate();
      const valid = response.statusCode === 200 && response.socket.authorized &&
        peer.raw?.equals(cert.raw) && response.headers["x-aegis-development"] === expected;
      response.resume();
      if (valid) resolveProbe();
      else reject(new Error("开发站点或证书不匹配"));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("开发站点超时")));
    req.end();
  });
}

/** 只接收两张经过验证的公开证书。两套 Chromium 资料互不拷贝 Cookie、登录数据或设备种子。 */
export function makeProfiles(parent, portal, form) {
  const leaves = [validateLeaf(portal, "localhost"), validateLeaf(form, "fill.example.test")];
  if (leaves[0].publicKey.equals(leaves[1].publicKey)) throw new Error("开发站点必须使用不同密钥");
  const root = mkdtempSync(join(parent, "LinkSync-"));
  return ["A", "B"].map(label => {
    const dir = join(root, label);
    mkdirSync(dir);
    mkdirSync(join(dir, "Default"));
    const db = new DatabaseSync(join(dir, "Default", "ServerCertificate"));
    try {
      // Chromium 158 ServerCertificateDatabase 的 CertificateMetadata.trust=TRUSTED。
      // 对于带 SAN、CA=false 的叶证书，Chromium 只按叶证书信任。版本变化时必须重新核对协议。
      db.exec("CREATE TABLE certificates(sha256hash_hex TEXT PRIMARY KEY,der_cert BLOB NOT NULL,trust_settings BLOB NOT NULL)");
      const insert = db.prepare("INSERT INTO certificates VALUES(?,?,?)");
      for (const cert of leaves) {
        insert.run(cert.fingerprint256.replaceAll(":", ""), cert.raw, Buffer.from("0a020803", "hex"));
      }
    } finally {
      db.close();
    }
    return dir;
  });
}

// 仅读取 Chromium 编译常量，拒绝普通登录包。分段读取，避免把整个 DLL 加载到内存。
function checkBrowser(dll) {
  const markers = [
    Buffer.from("https://localhost:15276"),
    Buffer.from("/login/browser#aegis-sync"),
    Buffer.from("aegis.link.signin.v1", "utf16le"),
    Buffer.from("/api/v1/me/password-vault/step"),
  ];
  const fd = openSync(dll, "r");
  const buf = Buffer.alloc(1024 * 1024 + 128);
  try {
    let offset = 0;
    while (markers.length) {
      const count = readSync(fd, buf, offset, buf.length - offset, null);
      if (!count) throw new Error("请选择启用了 HTTPS 密码库的浏览器构建");
      const block = buf.subarray(0, offset + count);
      for (let i = markers.length - 1; i >= 0; i--) {
        if (block.includes(markers[i])) markers.splice(i, 1);
      }
      offset = Math.min(128, block.length);
      block.copy(buf, 0, block.length - offset);
    }
  } finally {
    closeSync(fd);
  }
}

// 证书只从本地开发仓库读取；启动前两个站点必须均已就绪。
async function prepare(link) {
  const tls = join(resolve(link), ".cache", "control-dev", "browser-https", "sites");
  if (lstatSync(tls).isSymbolicLink()) throw new Error("开发证书目录不能使用链接");
  const portal = readFileSync(join(tls, "portal.der"));
  const form = readFileSync(join(tls, "form.der"));
  await probe(validateLeaf(portal, "localhost"), "localhost", 15276, "/login/browser", "portal-v1");
  await probe(validateLeaf(form, "fill.example.test"), "fill.example.test", 15277, "/", "form-v1");
  const parent = join(process.env.LOCALAPPDATA, "AegisBrowserTest");
  mkdirSync(parent, { recursive: true });
  if (lstatSync(parent).isSymbolicLink()) throw new Error("开发资料目录不能使用链接");
  console.log(JSON.stringify(makeProfiles(parent, portal, form)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkBrowser(process.argv[3]);
  await prepare(process.argv[2]);
}
