// Windows 原生头像菜单回归。传入 HTTPS 构建目录，可选同一构建的 chrome.exe，所有请求均限于本机。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

assert.ok(process.argv[2], "请指定 Chromium 输出目录");
const out = resolve(process.argv[2]);
const executable = process.argv[3] ? resolve(process.argv[3]) : join(out, "chrome.exe");
const header = await readFile(join(out, "gen/chrome/browser/ui/webui/aegis/link_portal_origin.h"), "utf8");
const portal = new URL(header.match(/#define AEGIS_LINK_PORTAL_ORIGIN "([^"]+)"/)[1]);
assert.equal(portal.protocol, "https:");
const pem = await readFile(resolve(out, "../../net/data/ssl/certificates/ok_cert.pem"), "utf8");
const cert = pem.slice(pem.indexOf("-----BEGIN CERTIFICATE-----"));
const key = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
const pin = createHash("sha256").update(key).digest("base64");
const helper = fileURLToPath(new URL("./portal-account-menu.ps1", import.meta.url));

// 首个页面写入测试会话。内部账号桥的预检始终失败，能到达门户即证明入口不依赖旧中转页。
async function checkMenu(expired) {
  const profile = await mkdtemp(join(tmpdir(), "aegis-portal-menu-"));
  const requests = [];
  const server = createServer({ key: pem, cert }, (req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (req.url === "/start") {
      res.setHeader("Set-Cookie", "menu_session=fixture; Path=/; Secure; HttpOnly");
      res.end("<title>Menu fixture</title>");
    } else if (req.url === "/account") {
      requests.push(req.headers.cookie);
      if (expired) res.writeHead(302, { Location: "/login" });
      res.end("<title>Account overview fixture</title>");
    } else if (req.url === "/login") {
      res.end("<title>Portal login fixture</title>");
    } else {
      res.writeHead(503);
      res.end();
    }
  });
  let browser;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    await mkdir(join(profile, "Default"));
    await writeFile(join(profile, "Default/Preferences"), JSON.stringify({
      aegis: { link: { welcome_seen: true, email: "menu@example.test" } },
    }));
    browser = spawn(executable, [
      "--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--disable-background-networking",
      "--no-proxy-server", "--force-renderer-accessibility=complete", "--user-data-dir=" + profile,
      "--ignore-certificate-errors-spki-list=" + pin,
      `--host-resolver-rules=MAP ${portal.hostname} 127.0.0.1:${server.address().port}, MAP * ~NOTFOUND`,
      portal.origin + "/start",
    ], { stdio: "ignore" });
    // 已登录时重复点击须复用概览，过期时则以门户实际返回的登录页为准。
    for (let click = 0; click < (expired ? 1 : 2); ++click) {
      const driver = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass",
        "-File", helper, "-BrowserId", String(browser.pid),
        "-ExpectedTitle", expired ? "Portal login fixture" : "Account overview fixture",
      ], { windowsHide: true, stdio: "inherit" });
      assert.equal((await once(driver, "exit"))[0], 0, "原生菜单点击失败");
    }
    assert.deepEqual(requests, ["menu_session=fixture"]);
  } finally {
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      const exited = once(browser, "exit");
      browser.kill();
      await exited;
    }
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

await checkMenu(false);
await checkMenu(true);
console.log("PASS 头像菜单直达账号概览，重复点击复用标签，过期会话进入门户登录页");
