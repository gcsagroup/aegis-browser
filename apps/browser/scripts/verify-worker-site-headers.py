"""在指定 Android 测试模拟器对比主文档、三类 Worker 与跨站后的请求头。"""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import re
import subprocess
import threading

# 每次使用临时端口，Worker 仅用于本次检查。服务工作线程完成后立即注销。
PAGE = b"""<!doctype html><meta charset=utf-8><title>Aegis Worker QA</title>
<p id="result">Checking...</p>
<script>
function readWorker(worker) {
  return new Promise((resolve, reject) => {
    const port = worker.port || worker;
    port.onmessage = e => resolve(e.data);
    worker.onerror = reject;
  });
}
(async () => {
  const expected = navigator.language + ' / ' + navigator.userAgent;
  const workers = await Promise.all([readWorker(new Worker('/dedicated.js')),
    readWorker(new SharedWorker('/shared.js')), readWorker(new Worker('/redirect.js'))]);
  const registration = await navigator.serviceWorker.register('/service.js');
  try {
    await navigator.serviceWorker.ready;
    if (workers.some(value => value !== expected)) throw Error('worker mismatch');
  } finally { await registration.unregister(); }
  result.textContent = navigator.language + ' / OK';
  await fetch('/done');
  if (location.pathname === '/start') location.replace('/next');
})().catch(e => result.textContent = String(e));
</script>"""


def verify(device, site, language, user_agent):
    def adb(*args):
        subprocess.run(["adb", "-s", device, *args], check=True, timeout=25,
                       stdout=subprocess.DEVNULL)

    baseline = "aegis-control.localhost"
    paths = {"/dedicated.js", "/shared.js", "/service.js", "/redirect.js", "/final.js", "/done"}
    seen = {site: {}, baseline: {}}
    complete = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            host = self.headers.get("Host", "").removesuffix(f":{server.server_port}")
            if host not in seen or self.path not in paths | {"/start", "/next", "/control"}:
                self.send_error(404)
                return
            pair = (self.headers.get("Accept-Language"), self.headers.get("User-Agent"))
            seen[host].setdefault(self.path, set()).add(pair)
            if self.path in {"/redirect.js", "/next"}:
                self.send_response(302)
                self.send_header("Location", "/final.js" if self.path == "/redirect.js" else
                                 f"http://{baseline}:{server.server_port}/control")
                self.end_headers()
                return
            script = self.path.endswith(".js")
            body = PAGE
            if script:
                value = b"navigator.language + ' / ' + navigator.userAgent"
                if self.path == "/service.js":
                    body = b"self.addEventListener('install', () => self.skipWaiting());"
                elif self.path == "/shared.js":
                    body = b"onconnect = e => e.ports[0].postMessage(" + value + b");"
                else:
                    body = b"postMessage(" + value + b");"
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript" if script else "text/html")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body if self.path != "/done" else b"ok")
            if host == baseline and self.path == "/done":
                complete.set()

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        port = f"tcp:{server.server_port}"
        adb("reverse", "--no-rebind", port, port)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW",
                "-d", f"http://{site}:{server.server_port}/start", "com.gcsa.aegis")
            if not complete.wait(30):
                raise RuntimeError("未完成脚本读取或跨站检查")
        finally:
            server.shutdown()
            adb("reverse", "--remove", port)
    control = seen[baseline].get("/control", set())
    if len(control) != 1 or any(not lang or not ua or lang == language or ua == user_agent for lang, ua in control):
        raise AssertionError("对照站点需使用与测试站点不同的设备默认语言及标识")
    for host, expected, extra in [(site, {(language, user_agent)}, {"/start", "/next"}),
                                  (baseline, control, {"/control"})]:
        for path in sorted(paths | extra):
            if seen[host].get(path) != expected:
                raise AssertionError(f"{host}{path} 的语言或浏览器标识与预期不符")
    print("通过：主文档、专用和共享 Worker、Service Worker、同站脚本重定向、跨站恢复。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, epilog="请先在测试站点设置与设备不同的语言和 User Agent。")
    parser.add_argument("--device", required=True)
    parser.add_argument("--site", default="aegis-worker.localhost")
    parser.add_argument("--language", required=True)
    parser.add_argument("--user-agent", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-[0-9]+", args.device) or not re.fullmatch(r"[a-z0-9-]+\.localhost", args.site):
        parser.error("请指定测试模拟器及本机 .localhost 站点")
    verify(args.device, args.site, args.language, args.user_agent)
