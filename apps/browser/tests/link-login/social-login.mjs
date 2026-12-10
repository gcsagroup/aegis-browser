// 使用已编译的 Windows 浏览器回归首启登录。参数为 Chromium 的输出目录，例如 out/AegisRelease。
// 两个 HTTPS 站点都解析到本机；每例独占临时资料，仅信任 Chromium 测试证书的公钥。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

assert.ok(process.argv[2], "请指定 Chromium 输出目录");
const out = resolve(process.argv[2]);
const header = await readFile(join(out, "gen/chrome/browser/ui/webui/aegis/link_portal_origin.h"), "utf8");
const portal = new URL(header.match(/#define AEGIS_LINK_PORTAL_ORIGIN "([^"]+)"/)[1]);
assert.equal(portal.protocol, "https:", "此回归使用带 HTTPS 门户配置的构建");
const pem = await readFile(resolve(out, "../../net/data/ssl/certificates/ok_cert.pem"), "utf8");
const cert = pem.slice(pem.indexOf("-----BEGIN CERTIFICATE-----"));
const spki = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
const pin = createHash("sha256").update(spki).digest("base64");
const provider = "https://provider.test";
const callback = "/api/user/social/github/callback";
const receipt = "/login/browser/success#aegis-complete";
const testEmail = "fixture@example.test";

// 出站请求声明回调地址，提供方的登录页有独立文档。门户收到回调后用 303 转到普通
// 回执，随后 SPA 切回专用地址。仅模拟网页与服务端，真正的会话核验和页面切换由浏览器完成。
function fixture(scenario, counts) {
  return (req, res) => {
    const path = new URL(req.url, portal).pathname;
    const html = (script) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<script>${script}</script>`);
    };
    const go = (url) => html(`setTimeout(() => location.assign(${JSON.stringify(url)}), 30)`);
    // Vue Router 整页返回时先初始化当前历史项，然后才由路由守卫转入浏览器专用回执。
    const initHistory = 'history.replaceState({ position: history.length - 1 }, "", location.href);';
    const redirect = (url) => {
      res.writeHead(303, { Location: url });
      res.end();
    };
    if (req.headers.host === new URL(provider).host) {
      if (path === "/authorize") {
        // 平台已有授权时整条链都是 HTTP 重定向，中途没有第三方文档提交。
        return redirect(scenario === "already-authorized" ? portal.origin + callback : "/consent");
      }
      if (path === "/consent") {
        counts.consent++;
        let target = callback;
        if (scenario === "direct-receipt") target = receipt;
        if (scenario === "wrong-provider") target = "/api/user/social/other/callback";
        return go(portal.origin + target);
      }
    } else if (req.headers.host === portal.host) {
      if (path === "/login/browser") {
        counts.entry++;
        if (scenario === "password") return go("/login/browser/success#aegis-native");
        return go(provider + "/authorize?redirect_uri=" + encodeURIComponent(portal.origin + callback));
      }
      if (path.startsWith("/api/user/social/")) {
        return redirect(scenario === "email" ? "/login/social" : "/login/success?next=%2Faccount");
      }
      if (path === "/login/social") {
        return html(initHistory + 'history.replaceState(null, "", "/login/browser/social#aegis-native");' +
                    'setTimeout(() => location.replace("/login/browser/success#aegis-native"), 30)');
      }
      if (path === "/login/success" || path === "/login/browser/success") {
        // 整页重载会换文档。即使地址相同，也不能继承回调对原落地文档的许可。
        if (path === "/login/success") counts.landing++;
        if (scenario === "reloaded-landing" && counts.landing === 1) {
          return html(initHistory + 'setTimeout(() => location.reload(), 30)');
        }
        return html(initHistory + 'history.replaceState(null, "", "/login/browser/success#aegis-native");' +
                    `setTimeout(() => { history.replaceState(null, "", "${receipt}"); fetch("/fixture/receipt", {keepalive: true}); }, 30);` +
                    'setTimeout(() => fetch("/fixture/still-here"), 1500)');
      }
      if (path === "/fixture/receipt") counts.receipt++;
      if (path === "/fixture/still-here") counts.stayed++;
      if (path === "/api/v1/auth/session") {
        // 首启页先看到匿名会话，让测试经过真实的登录按钮；只有离开门户完成认证后才签入。
        if (counts.entry) counts.verify++;
        else counts.anonymous++;
        res.writeHead(!counts.entry || scenario === "expired" ? 401 : 200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ data: { principal: { kind: "user", id: "fixture", email: testEmail }, csrf_token: "fixture" } }));
      }
    }
    res.writeHead(404);
    res.end();
  };
}

// 使用 Windows UI Automation 操作登录按钮或确认地址栏已出现，仅检查测试进程。
async function welcomeWindow(pid, ...options) {
  const helper = fileURLToPath(new URL("./welcome-window.ps1", import.meta.url));
  const driver = spawn("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", helper, "-BrowserId", String(pid), ...options,
  ], { windowsHide: true, stdio: ["ignore", "inherit", "inherit"] });
  assert.equal((await once(driver, "exit"))[0], 0, "首启窗口检查失败");
}

// 通过主窗口、首次核验后写入的资料偏好、恢复页发起的第二次请求及原网页的存活信号区分结果。
async function run(scenario) {
  const profile = await mkdtemp(join(tmpdir(), "aegis-login-"));
  const counts = { anonymous: 0, entry: 0, consent: 0, landing: 0, verify: 0, receipt: 0, stayed: 0 };
  const server = createServer({ key: pem, cert }, fixture(scenario, counts));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = "127.0.0.1:" + server.address().port;
  const browser = spawn(join(out, "chrome.exe"), [
    "--force-first-run", "--force-renderer-accessibility=complete", "--no-default-browser-check", "--disable-background-networking",
    "--no-proxy-server", "--user-data-dir=" + profile,
    "--ignore-certificate-errors-spki-list=" + pin,
    `--host-resolver-rules=MAP ${portal.hostname} ${endpoint}, MAP provider.test ${endpoint}, MAP * ~NOTFOUND`,
  ], { stdio: "ignore" });
  const exited = once(browser, "exit");
  try {
    await welcomeWindow(browser.pid);
    const rejected = ["direct-receipt", "wrong-provider", "reloaded-landing"].includes(scenario);
    let passed = false;
    const until = Date.now() + 18000;
    do {
      assert.equal(browser.exitCode, null, "浏览器提前退出");
      if (rejected) {
        passed = counts.stayed > 0 && counts.verify === 0;
      } else if (scenario === "expired") {
        passed = counts.verify >= 2;
      } else if (counts.verify) {
        try {
          const prefs = JSON.parse(await readFile(join(profile, "Default/Preferences"), "utf8"));
          passed = prefs.aegis?.link?.email === testEmail && prefs.aegis.link.welcome_seen;
        } catch (err) {
          if (err.code !== "ENOENT") throw err;
        }
      }
      if (passed && counts.receipt) break;
      await delay(100);
    } while (Date.now() < until);
    assert.ok(passed, JSON.stringify({ scenario, counts }));
    assert.equal(counts.consent, ["password", "already-authorized"].includes(scenario) ? 0 : 1);
    assert.ok(counts.receipt, "网页没有发出完成信号");
    if (!rejected && scenario !== "expired") {
      await welcomeWindow(browser.pid, "-WaitForMainWindow");
    }
    console.log("PASS", scenario);
  } finally {
    browser.kill();
    await exited;
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  }
}

for (const scenario of ["github", "already-authorized", "password", "email", "expired", "direct-receipt", "wrong-provider", "reloaded-landing"]) {
  await run(scenario);
}
