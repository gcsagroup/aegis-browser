// 只为新建的 Aegis 开发资料固定两个回环站点的公开叶证书。没有私钥输入，不更新现有资料或系统信任。
import { X509Certificate } from "node:crypto";
import { openSync, readSync, closeSync, mkdirSync, mkdtempSync, lstatSync, realpathSync, fstatSync } from "node:fs";
import { request } from "node:https";
import { basename, join, resolve } from "node:path";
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

// 阻止将资料、证书或 DLL 路径重定向到别的目录。调用方还须检查最终文件类型。
function checkedPath(path, directory) {
  const absolute = resolve(path);
  if (realpathSync.native(absolute) !== absolute) throw new Error("拒绝链接或非规范路径");
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- 核对解析后的绝对路径，不跟随末级链接。
  const stat = lstatSync(absolute);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error("无效的开发文件类型");
  return absolute;
}

// 写入固定名称的资料子目录前检查父目录，只有外层测试目录可以已存在。
function createDirectory(parent, name, existing = false) {
  if (!["AegisBrowserTest", "A", "B", "Default"].includes(name)) throw new Error("非法资料目录");
  const path = join(checkedPath(parent, true), name);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- 只在已验证父目录下创建固定名称，独立资料不复用。
  mkdirSync(path, { recursive: existing, mode: 0o700 });
  return checkedPath(path, true);
}

/** 只接收两张经过验证的公开证书。两套 Chromium 资料互不拷贝 Cookie、登录数据或设备种子。 */
export function makeProfiles(parent, portal, form) {
  const leaves = [validateLeaf(portal, "localhost"), validateLeaf(form, "fill.example.test")];
  if (leaves[0].publicKey.equals(leaves[1].publicKey)) throw new Error("开发站点必须使用不同密钥");
  const root = mkdtempSync(join(checkedPath(parent, true), "LinkSync-"));
  return ["A", "B"].map(label => {
    const dir = createDirectory(root, label);
    const profile = createDirectory(dir, "Default");
    const db = new DatabaseSync(join(profile, "ServerCertificate"));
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
  const markers = new Set([
    Buffer.from("https://localhost:15276"),
    Buffer.from("/login/browser#aegis-sync"),
    Buffer.from("aegis.link.signin.v1", "utf16le"),
    Buffer.from("/api/v1/me/password-vault/step"),
  ]);
  if (basename(dll) !== "chrome.dll") throw new Error("请选择开发构建的 chrome.dll");
  const file = checkedPath(dll, false);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- 只读已核对名称和类型的本机开发库。
  const fd = openSync(file, "r");
  const buf = Buffer.alloc(1024 * 1024 + 128);
  try {
    if (!fstatSync(fd).isFile()) throw new Error("开发库必须是普通文件");
    let offset = 0;
    while (markers.size) {
      const count = readSync(fd, buf, offset, buf.length - offset, null);
      if (!count) throw new Error("请选择启用了 HTTPS 密码库的浏览器构建");
      const block = buf.subarray(0, offset + count);
      for (const marker of markers) {
        if (block.includes(marker)) markers.delete(marker);
      }
      offset = Math.min(128, block.length);
      block.copy(buf, 0, block.length - offset);
    }
  } finally {
    closeSync(fd);
  }
}

/** 仅接受两个固定的公开叶证书文件，拒绝目录链接、私钥文件及异常尺寸。 */
export function readDevelopmentCerts(directory) {
  const folder = checkedPath(directory, true);
  return ["portal.der", "form.der"].map(name => {
    const path = checkedPath(join(folder, name), false);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- 仅限已验证目录内的两个公开 DER 文件。
    const fd = openSync(path, "r");
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size < 1 || stat.size > 65536) throw new Error("证书大小异常");
      const bytes = Buffer.alloc(stat.size);
      if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) throw new Error("证书读取不完整");
      return bytes;
    } finally {
      closeSync(fd);
    }
  });
}

// 证书只从本地开发仓库读取；启动前两个站点必须均已就绪。
async function prepare(link) {
  const tls = join(resolve(link), ".cache", "control-dev", "browser-https", "sites");
  const [portal, form] = readDevelopmentCerts(tls);
  await probe(validateLeaf(portal, "localhost"), "localhost", 15276, "/login/browser", "portal-v1");
  await probe(validateLeaf(form, "fill.example.test"), "fill.example.test", 15277, "/", "form-v1");
  const parent = createDirectory(process.env.LOCALAPPDATA, "AegisBrowserTest", true);
  console.log(JSON.stringify(makeProfiles(parent, portal, form)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkBrowser(process.argv[3]);
  await prepare(process.argv[2]);
}
