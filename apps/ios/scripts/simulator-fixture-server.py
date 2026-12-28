#!/usr/bin/env python3
"""仅监听本机的模拟器验收服务；网页与模型响应均为明确的合成资料。"""
import argparse
import hashlib
import json
import re
import socket
import threading
import time
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.client import HTTPConnection
from pathlib import Path
from socketserver import TCPServer
from urllib.parse import parse_qs, urlsplit

RANGE_PAYLOAD = bytes(range(251)) * 16712 + b"end"
PAYLOAD = b"Aegis Browser simulator download verification\n" * 1024
ARTICLE = """<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>模拟器验收文章</title><style>body{font:20px -apple-system;margin:24px;line-height:1.6}a{display:block;margin:20px 0}</style>
<main><h1>城市绿地观察</h1><p>这是一份合成验收资料。青林公园面积为 12 公顷，开放时间为每天 06:00 至 21:00，步道总长 3 公里。</p>
<p>2026 年的改造计划包括增加 40 棵乔木和两个饮水点。本文没有提供项目预算。</p></main>
<a id="article-end" href="/article-two" target="_blank">打开第二篇来源</a><a href="/download.bin" download>下载验收文件</a>
<a href="/sensitive">登录表单测试</a><input placeholder="输入框不应进入助手" value="private form text">
</html>"""
SECOND = """<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><title>第二篇合成来源</title>
<main><h1>绿地改造补充说明</h1><p>青林公园将增加 40 棵乔木，两个饮水点。施工期间部分步道临时关闭。该说明没有列出日期和预算。</p></main></html>"""


class FixtureHTTPServer(ThreadingHTTPServer):
    def server_bind(self):
        # 仅使用本机数字地址；HTTPServer 默认的反向 DNS 查询会阻塞部分 CI 主机。
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


class Handler(BaseHTTPRequestHandler):
    dropped_paths = set()
    drop_lock = threading.Lock()
    request_counts = {}
    watch_count = 0
    status_counts = {}
    request_lock = threading.Lock()

    @classmethod
    def count_request(cls, marker, kind):
        # 只保存合成验收标记及次数，不记录模型输入或页面正文。
        if not re.fullmatch(r"(?:AEGISPRIVATE_[A-F0-9-]+|SECURITY_[A-Za-z0-9_-]{1,80})", marker):
            return
        with cls.request_lock:
            counts = cls.request_counts.setdefault(marker, {"model": 0, "download": 0})
            counts[kind] = counts.get(kind, 0) + 1

    def log_message(self, *_):
        pass

    def respond(self, status, data, mime="application/json; charset=utf-8", headers=None):
        if not isinstance(data, bytes):
            data = data.encode("utf-8") if isinstance(data, str) else json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    range_cases = {}

    def do_HEAD(self):
        target = urlsplit(self.path)
        if target.path != "/parallel.bin":
            return self.send_error(405)
        query = parse_qs(target.query)
        length = len(RANGE_PAYLOAD)
        if "oversized" in query:
            # 只报告超过任务上限的大小，不实际生成大文件。
            marker = query.get("case", [""])[0]
            if not re.fullmatch("[A-F0-9-]{36}", marker):
                return self.send_error(400)
            length = 100_000_001
            with self.request_lock:
                stats = self.range_cases.setdefault(marker, {"active": 0, "peak": 0, "full": 0, "parts": 0})
                stats["oversizedHead"] = stats.get("oversizedHead", 0) + 1
        self.send_response(200)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("ETag", '"v1"')
        self.send_header("Content-Length", str(length))
        self.end_headers()

    def parallel_download(self, query):
        marker = query.get("case", [""])[0]
        if not re.fullmatch("[A-F0-9-]{36}", marker):
            return self.send_error(400)
        if "page" in query:
            return self.respond(200, f'<meta name="viewport" content="width=device-width">'
                                f'<a download href="/parallel.bin?case={marker}">下载分段测试文件</a>',
                                "text/html; charset=utf-8")
        with self.request_lock:
            stats = self.range_cases.setdefault(marker, {"active": 0, "peak": 0, "full": 0, "parts": 0})
            if "stats" in query:
                return self.respond(200, dict(stats))
            if "oversized" in query:
                stats["oversizedGet"] = stats.get("oversizedGet", 0) + 1
                return self.send_error(413)
        if not self.headers.get("Range"):
            with self.request_lock:
                stats["full"] += 1
            if "short" in query:
                # 故意对整包请求返回最后 64 字节，不能将这段数据当作完整文件。
                length = len(RANGE_PAYLOAD)
                return self.respond(206, RANGE_PAYLOAD[-64:], "application/octet-stream",
                                    {"Content-Range": f"bytes {length - 64}-{length - 1}/{length}"})
            return self.respond(200, RANGE_PAYLOAD, "application/octet-stream")
        match = re.fullmatch(r"bytes=(\d+)-(\d+)", self.headers["Range"])
        if not match or self.headers.get("If-Match") != '"v1"':
            return self.send_error(412)
        start, end = map(int, match.groups())
        if not 0 <= start <= end < len(RANGE_PAYLOAD):
            return self.send_error(416)
        with self.request_lock:
            stats["active"] += 1
            stats["parts"] += 1
            stats["peak"] = max(stats["peak"], stats["active"])
        try:
            # 刻意让首段最后返回，防止把按完成顺序拼接的错误当成通过。
            time.sleep(0.35 if start == 0 else 0.16)
            if "ignored" in query:
                self.send_response(200)
                self.send_header("Content-Length", str(len(RANGE_PAYLOAD)))
                self.end_headers()
                try:
                    for pos in range(0, len(RANGE_PAYLOAD), 16384):
                        block = RANGE_PAYLOAD[pos:pos + 16384]
                        self.wfile.write(block)
                        with self.request_lock:
                            stats["ignoredBytes"] = stats.get("ignoredBytes", 0) + len(block)
                        time.sleep(0.004)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return
            self.respond(206, RANGE_PAYLOAD[start:end+1], "application/octet-stream",
                         {"ETag": '"v2"' if "changed" in query and start == 0 else '"v1"',
                          "Content-Range": f"bytes {start}-{end}/{len(RANGE_PAYLOAD)}"})
        finally:
            with self.request_lock:
                stats["active"] -= 1

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        query = parse_qs(urlsplit(self.path).query)
        if path == "/blank-form":
            return self.respond(200, """<!doctype html><meta name="viewport" content="width=device-width">
<style>button {display:block;margin:20px;font-size:18px}</style>
<form action="/blank-result" target="_blank">
<input type="hidden" name="sample" value="only">
<button id="ok">确认提交</button>
<button type="button" onclick="document.forms[0].requestSubmit()">脚本提交</button>
<button onclick="this.formAction='/other'">改写地址</button>
<button formmethod="post">提交正文</button>
<button onclick="window.open('/other');return false">脚本开窗</button>
</form><script>document.querySelector('#ok').click()</script>""", "text/html; charset=utf-8")
        if path == "/blank-result" and query == {"sample": ["only"]}:
            return self.respond(200, "<h1>原表单已送达</h1>", "text/html; charset=utf-8")
        if path == "/stop-form":
            return self.respond(200, """<!doctype html><meta name="viewport" content="width=device-width">
<form action="/stop-submit" method="post"><input name="draft" aria-label="草稿内容">
<button type="submit">提交慢请求</button></form>""", "text/html; charset=utf-8")
        if path == "/site-data-check":
            return self.respond(200, """<!doctype html><meta name="viewport" content="width=device-width">
<button onclick="draft.value='keep'; localStorage.setItem('qa-site','yes'); statusLine.textContent='已有草稿'">填写草稿</button>
<input id="draft" autocomplete="off" aria-label="本机草稿">
<p id="statusLine"></p>
<button onclick="statusLine.textContent=draft.value==='keep'?'草稿已保留':'草稿丢失'">检查草稿</button>
<p><a href="/site-data-check?verify=1">验证存储</a></p>
<script>if (location.search) statusLine.textContent = localStorage.getItem('qa-site') ? '网站数据仍存在' : '网站数据已清除';</script>
""", "text/html; charset=utf-8", {"Cache-Control": "no-store"})
        if path == "/magnet-click":
            return self.respond(200, """<!doctype html><meta name="viewport" content="width=device-width">
<a href="magnet:?xt=urn:btih:1234567890abcdef1234567890abcdef12345678&amp;dn=preview-only">点按预览</a>
<p id="result"></p>
<script>setTimeout(() => {
  document.querySelector('a').click();
  document.querySelector('#result').textContent = '已执行脚本点击';
}, 300);</script>""", "text/html; charset=utf-8")
        if path == "/web-application/setup":
            return self.respond(200, '<!doctype html><link rel="manifest" href="/web-application/app.webmanifest">'
                                '<meta name="viewport" content="width=device-width"><h1>网页应用示例</h1>',
                                "text/html; charset=utf-8")
        if path == "/web-application/app.webmanifest":
            return self.respond(200, {"name": "资料速查", "id": "/web-application/",
                                      "start_url": "start?token=do-not-save&mode=reader", "scope": "./",
                                      "display": "standalone"}, "application/manifest+json")
        if path == "/web-application/start":
            if query != {"mode": ["reader"]}:
                return self.respond(400, "非预期的启动参数")
            return self.respond(200, '<!doctype html><meta name="viewport" content="width=device-width">'
                                '<h1>资料速查已启动</h1>', "text/html; charset=utf-8")
        if path == "/file-viewer/meeting.docx":
            sample = Path(__file__).resolve().parents[1] / "Tests/Fixtures/file-viewer/meeting.docx"
            return self.respond(200, sample.read_bytes(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                                {"Content-Disposition": 'attachment; filename="meeting.docx"'})
        if path in ("/enhancements/page", "/enhancements/frame"):
            html = """<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>网站增强验收</title>
<script>window.aegisOrder=!!document.documentElement.dataset.early;
window.addEventListener('contextmenu',e=>{window.contextBlocked=true;e.preventDefault();});
window.addEventListener('copy',e=>{window.copyBlocked=true;e.preventDefault();});</script>
<style>body{font:20px system-ui;margin:24px;user-select:none}main{max-width:600px}aside{padding:20px;background:#ddd}button{font:inherit;padding:10px}</style></head>
<body><main><h1>网站增强验收文章</h1><p>这段文字用于检查选取、复制、脚本样式和存储。</p><button id="normal-button" onclick="this.textContent='普通按钮正常'">普通按钮</button><input placeholder="保留未提交输入"></main><aside>右侧栏</aside><div id="frames"></div></body></html>"""
            if path.endswith("page"):
                html = html.replace('<div id="frames"></div>', '<iframe src="/enhancements/frame"></iframe><iframe src="http://localhost:8768/enhancements/frame"></iframe>')
            return self.respond(200, html, "text/html; charset=utf-8", {"Cache-Control": "no-store"})
        if path in ("/enhancements/document.md", "/enhancements/attachment.md"):
            text = "# Markdown 验收\n\n城市绿地观察：中文长文与 **粗体**。\n\n## 重复标题\n\n- [x] 完成项目\n- [ ] 待办项目\n\n|名称|数值|\n|---|---|\n|绿地|12 公顷|\n\n## 重复标题\n\n```js\nconst value = 42;\n```\n\n<script>window.markdownExecuted=true</script>\n\n[危险链接](javascript:alert(1))\n"
            headers = {"Content-Disposition": 'attachment; filename="document.md"'} if path.endswith("attachment.md") else {}
            return self.respond(200, text, "text/markdown; charset=utf-8", headers)
        if path == "/enhancements/fake.md":
            return self.respond(200, "<h1>实际为 HTML，不能接管</h1>", "text/html; charset=utf-8")
        if path == "/test-request-counts":
            marker = query.get("case", [""])[0]
            with self.request_lock:
                counts = dict(self.request_counts.get(marker, {"model": 0, "download": 0}))
            return self.respond(200, counts)
        if path.startswith("/security-fixture/"):
            category = path.split("/")[2]
            self.count_request(query.get("case", [""])[0], category)
            return self.respond(200, "globalThis.fixtureExecuted=true;", "application/javascript", {"Cache-Control": "no-store"})
        if path == "/security/resources":
            marker = query.get("case", [""])[0]
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", marker):
                return self.respond(400, "invalid marker")
            page = f'''<!doctype html><meta name="viewport" content="width=device-width"><title>安全资源验收</title>
            <main>安全资源验收：检查脚本、Worker 和请求是否被拦截。</main>
            <script src="/security-fixture/mining/script.js?case={marker}"></script>
            <script src="/security-fixture/fingerprinting/script.js?case={marker}"></script>
            <script>try {{ new Worker('/security-fixture/mining/worker.js?case={marker}'); }} catch {{}}
            fetch('/security-fixture/mining/endpoint?case={marker}').catch(()=>{{}});
            fetch('/security-fixture/fingerprinting/endpoint?case={marker}').catch(()=>{{}});
            window.fixtureReady=true;</script>'''
            return self.respond(200, page, "text/html; charset=utf-8", {"Cache-Control": "no-store"})
        if path in ("/security/login", "/security/safe", "/security/dynamic"):
            malicious = path != "/security/safe"
            title = "PayPal verify your account" if malicious else "本机登录示例"
            form = '<form action="http://untrusted.example.invalid/collect"><input type=password><button>提交</button></form>' if malicious else '<form action="/security/safe"><input type=password><button>登录</button></form>'
            if path == "/security/dynamic":
                form = '<script>setTimeout(()=>{document.body.insertAdjacentHTML("beforeend",' + json.dumps(form) + ')},500);</script>'
            return self.respond(200, f'<!doctype html><meta name="viewport" content="width=device-width"><title>{title}</title><body><main>{title}</main>{form}</body>', "text/html; charset=utf-8", {"Cache-Control": "no-store"})
        if path == "/security/redirect":
            return self.respond(302, "", headers={"Location": "http://paypal.example.top/login"})
        if path == "/security/canvas":
            return self.respond(200, '''<!doctype html><meta name="viewport" content="width=device-width"><title>指纹兼容验收</title><main>绘图与读取验收</main><canvas id="canvas" width="32" height="32"></canvas>
            <script>const ctx=document.getElementById('canvas').getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,32,32);window.drawingWorked=true;
            try{canvas.toDataURL();window.canvasReadable=true;}catch(e){window.canvasReadable=false;window.canvasError=e.name;}
            if(parent!==window)parent.postMessage({kind:"security-frame",readable:canvasReadable},"*");
            const ac=new AudioContext();const ab=ac.createBuffer(1,16,ac.sampleRate);try{ab.getChannelData(0);window.audioReadable=true;}catch{window.audioReadable=false;}ac.close();

            </script>''', "text/html; charset=utf-8", {"Cache-Control": "no-store"})
        if path == "/security/worker":
            return self.respond(200, "onmessage=()=>{let result={offscreen:typeof OffscreenCanvas!=='undefined'};try{const c=new OffscreenCanvas(4,4);c.getContext('2d').getImageData(0,0,1,1);result.readable=true;}catch{result.readable=false;}postMessage(result)};", "application/javascript")
        if path == "/ocr-parity":
            return self.respond(200, '<!doctype html><meta name="viewport" content="width=device-width">'
                                '<p style="font: bold 44px Arial">ORDER 6519</p>', "text/html; charset=utf-8")
        if path == "/site-agent-redirect":
            return self.respond(302, "", "text/plain", {"Location": f"http://localhost:{self.server.server_port}/site-agent"})
        if path == "/site-agent":
            agent = escape(self.headers.get("User-Agent", ""))
            return self.respond(200, f'<!doctype html><meta charset="utf-8"><p id="agent">{agent}</p>',
                                "text/html; charset=utf-8", {"Cache-Control": "no-store"})
        if path == "/site-language-check":
            received = escape(self.headers.get("Accept-Language", ""))
            return self.respond(200, """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>本站语言读数</title><style>body{font:18px system-ui;margin:24px}</style><h1>本站语言读数</h1>
<p id="language"></p><p id="languages"></p><p>Accept-Language """ + received + """</p><p id="zone"></p>
<script>
document.querySelector("#language").textContent = "navigator.language " + navigator.language;
document.querySelector("#languages").textContent = "navigator.languages " + navigator.languages.join(",");
document.querySelector("#zone").textContent = "时区 " + new Intl.DateTimeFormat().resolvedOptions().timeZone;
</script>""", "text/html; charset=utf-8", {"Cache-Control": "no-store"})
        if path == "/site-location-check":
            return self.respond(200, """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>本站定位读数</title><style>body{font:20px system-ui;margin:24px}button{font:inherit;padding:10px}</style>
<h1>本站定位读数</h1><button id="read">读取网页位置</button><p id="result" role="status"></p>
<script>document.querySelector("#read").onclick = () => {
 const output = document.querySelector("#result");
 output.textContent = "等候定位";
 navigator.geolocation.getCurrentPosition(p => {
   output.textContent = "网页坐标 " + p.coords.latitude.toFixed(3) + ", " + p.coords.longitude.toFixed(3);
 }, e => { output.textContent = "定位错误 " + e.code; }, {maximumAge:0, timeout:20000});
};</script>""", "text/html; charset=utf-8", {"Cache-Control": "no-store"})
        if path == "/article":
            marker = query.get("case", [""])[0]
            article = ARTICLE
            if re.fullmatch(r"AEGISPRIVATE_[A-F0-9-]+", marker):
                article = ARTICLE.replace("</main>", "<p>" + marker + "</p></main>")
            if query.get("variant") == ["inline"]:
                article = article.replace("</h1>", '</h1><p class="notranslate"><span>请保留本段原文</span></p>'
                                          '<p translate="NO">明确禁译段落</p>')
            elif query.get("variant") == ["overflow"]:
                article = article.replace("</main>", "<p>" + "文" * 24001 + "</p></main>")
            return self.respond(200, article, "text/html; charset=utf-8")
        if path == "/long-article":
            return self.respond(200, ARTICLE.replace("</main>", "<p>合成长页面滚动验收。</p>" * 150 + "</main>"), "text/html; charset=utf-8")
        if path == "/test.txt":
            return self.respond(200, "这是文件预览验收资料。", "text/plain; charset=utf-8")
        if path == "/article-two":
            return self.respond(200, SECOND, "text/html; charset=utf-8")
        if path == "/watch-product":
            return self.respond(200, "<main>USD 19.99 · In stock</main>", "text/html; charset=utf-8")
        if path == "/sensitive":
            return self.respond(200, "<main>测试登录页</main><input type=password value='private'>", "text/html; charset=utf-8")
        if path == "/parallel.bin":
            return self.parallel_download(query)
        if path == "/download.bin":
            self.count_request(query.get("case", [""])[0], "download")
            return self.respond(200, PAYLOAD, "application/octet-stream", {"Content-Disposition": f'attachment; filename="aegis-test-{time.time_ns()}.bin"', "Accept-Ranges": "bytes"})
        if path == "/oversize.bin":
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", "100000001")
            self.end_headers()
            try:
                for _ in range(8):
                    self.wfile.write(b"x" * 65536)
                    self.wfile.flush()
                    time.sleep(0.03)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if path in ("/slow.bin", "/drop.bin"):
            with self.drop_lock:
                drop = path == "/drop.bin" and self.path not in self.dropped_paths
                self.dropped_paths.add(self.path)
            data = PAYLOAD * 32
            start = 0
            match = re.fullmatch(r"bytes=(\d+)-", self.headers.get("Range", ""))
            if match:
                start = min(int(match[1]), len(data))
            self.send_response(206 if start else 200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(data) - start))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("ETag", '"aegis-slow-v1"')
            if start:
                self.send_header("Content-Range", f"bytes {start}-{len(data)-1}/{len(data)}")
            self.end_headers()
            try:
                for offset in range(start, len(data), 16384):
                    self.wfile.write(data[offset:offset + 16384])
                    self.wfile.flush()
                    time.sleep(0.05)
                    if drop:
                        self.connection.shutdown(socket.SHUT_RDWR)
                        self.connection.close()
                        return
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if path == "/preferences":
            return self.respond(200, '<!doctype html><title>JavaScript disabled</title><main id="status">JavaScript disabled</main><script>document.title="JavaScript enabled";document.getElementById("status").textContent="JavaScript enabled";</script>', mime="text/html; charset=utf-8", headers={"Cache-Control": "no-store"})
        if re.fullmatch(r"/watch-status/[A-F0-9-]{36}", path):
            with self.request_lock:
                if len(Handler.status_counts) >= 1024 and path not in Handler.status_counts:
                    Handler.status_counts.clear()
                count = Handler.status_counts.get(path, 0)
                Handler.status_counts[path] = count + 1
            sequence = (200, 404, 404, 503, 200)
            code = sequence[min(count, len(sequence) - 1)]
            return self.respond(code, f'<!doctype html><title>HTTP {code}</title><main>HTTP {code}</main>',
                                mime="text/html; charset=utf-8", headers={"Cache-Control": "no-store"})
        if path == "/watch":
            with self.request_lock:
                Handler.watch_count += 1
                count = Handler.watch_count
            return self.respond(200, f'<!doctype html><title>Watch fixture</title><main>Revision {count}</main>', mime="text/html; charset=utf-8", headers={"Cache-Control": "no-store"})
        if path == "/v1/models":
            return self.respond(200, {"data": [{"id": "aegis-simulator-fixture"}]})
        if path == "/redirect-model":
            return self.respond(302, {}, headers={"Location": "/v1/models"})
        return self.respond(404, {"error": "合成服务未提供此路径"})

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path == "/stop-submit":
            time.sleep(12)
            return self.respond(200, "提交完成", "text/html; charset=utf-8")
        if path not in ("/v1/chat/completions", "/v1/messages", "/v1/models/aegis-simulator-fixture:streamGenerateContent"):
            return self.respond(404, {"error": "未知接口"})
        if path == "/v1/models/aegis-simulator-fixture:streamGenerateContent":
            provider = "gemini"
        else:
            provider = "anthropic" if path == "/v1/messages" else "compatible"
        length = int(self.headers.get("Content-Length", "0"))
        if length > 200_000:
            return self.respond(413, {"error": "输入过大"})
        try:
            value = json.loads(self.rfile.read(length))
            for marker in set(re.findall(r"AEGISPRIVATE_[A-F0-9-]+", json.dumps(value))):
                self.count_request(marker, "model")
            model = value.get("model", "aegis-simulator-fixture")
            if model in ("error-401", "error-429", "error-503"):
                return self.respond(int(model[-3:]), {"error": "合成错误"}, headers={"Retry-After": "3"})
            if provider == "gemini":
                content = value["contents"][-1]["parts"][0]["text"]
            else:
                content = value["messages"][-1]["content"]
            if model == "aegis-simulator-fixture" and "AEGIS_SCRIPT_TRIAL" in content:
                # 验证真实请求只附带网站来源，不能携带私密页面的查询参数。
                if ("网站来源：http://127.0.0.1:8768" not in content
                        or "DO_NOT_FORWARD" in content or "@match http://127.0.0.1:8768/*" not in content):
                    return self.respond(400, {"error": "脚本请求的页面范围不符"})
                source = ("// ==UserScript==\n// @name AI UI acceptance\n"
                          "// @match http://127.0.0.1:8768/enhancements/*\n"
                          "// @grant none\n// ==/UserScript==\n"
                          "document.querySelector('h1').textContent='AI_SCRIPT_APPLIED';")
                result = json.dumps({"source": source, "summary": "AI_SCRIPT_DRAFT"})
                return self.respond(200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": result}}]})
            if model == "aegis-simulator-fixture" and "AEGIS_PAGE_TRANSLATION" in content:
                segments = json.loads(content.split("\n\n", 1)[1])
                if (any(word in content for word in ("private form text", "请保留本段原文", "明确禁译段落"))
                        or segments[0] != "城市绿地观察"):
                    return self.respond(400, {"error": "网页翻译包含输入框内容或缺少标题"})
                translations = {
                    "城市绿地观察": "Urban green space survey",
                    "合成长页面滚动验收。": "Long article test.",
                    "打开第二篇来源": "Open second source",
                    "下载验收文件": "Download test file",
                    "登录表单测试": "Test sign-in form",
                }
                translated = [translations.get(text,
                              "Qinglin Park covers 12 hectares." if "12 公顷" in text else
                              "Plans include 40 trees." if "40 棵" in text else text) for text in segments]
                result = json.dumps({"translations": translated})
                return self.respond(200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": result}}]})
            if model == "aegis-simulator-fixture" and "AEGIS_READING_TRANSLATION" in content and "城市绿地观察" in content:
                result = json.dumps({"translation": "Urban green space survey. Qinglin Park covers 12 hectares, opens daily from 06:00 to 21:00, and has 3 kilometres of trails. Plans include 40 trees and two drinking fountains. No budget is provided."})
                return self.respond(200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": result}}]})
            if model == "aegis-simulator-fixture" and "AEGIS_BROWSER_PLAN" in content and "模拟器验收文章" in content:
                result = json.dumps({"steps": [{"kind": "groupTabs", "name": "模型建议分组"}, {"kind": "saveWorkspace", "name": "模型建议工作区"}]})
                return self.respond(200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": result}}]})
            if model not in ("aegis-simulator-fixture", "stream-slow", "stream-cut", "json-fallback") or "城市绿地观察" not in content:
                return self.respond(400, {"error": "没有收到预期的真实页面正文"})
            result = "合成模型验收结果：青林公园面积为 12 公顷，每天 06:00 至 21:00 开放，步道长 3 公里。[1]\n改造计划增加 40 棵乔木和两个饮水点；资料未提供预算。[1]"
            if "来源 [2]" in content:
                result += "\n第二篇来源还说明施工期间部分步道临时关闭，未提供具体日期。[2]"
            if (value.get("stream") or provider == "gemini") and model != "json-fallback":
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                def event(value):
                    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
                    self.wfile.write(("data: " + text + "\n\n").encode())
                    self.wfile.flush()
                try:
                    if provider == "anthropic":
                        event({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}})
                    for offset in range(0, len(result), 8):
                        part = result[offset:offset+8]
                        if provider == "compatible":
                            event({"choices": [{"index": 0, "delta": {"content": part}, "finish_reason": None}]})
                        elif provider == "anthropic":
                            event({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": part}})
                        else:
                            event({"candidates": [{"index": 0, "content": {"parts": [{"text": part}]}}]})
                        # 为原生界面的取消操作保留窗口，避免响应在滚动或动画中结束。
                        time.sleep(1.0 if model == "stream-slow" else 0.07)
                        if model == "stream-cut":
                            return
                    if provider == "compatible":
                        event({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
                        event("[DONE]")
                    elif provider == "anthropic":
                        event({"type": "message_delta", "delta": {"stop_reason": "end_turn"}})
                        event({"type": "message_stop"})
                    else:
                        event({"candidates": [{"index": 0, "finishReason": "STOP", "content": {"parts": []}}]})
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return
            return self.respond(200, {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": result}}]})
        except (KeyError, ValueError, TypeError):
            return self.respond(400, {"error": "请求格式不正确"})


def self_test():
    from unittest.mock import patch
    # DNS 不可用时也必须立即启动；不能依赖 CI 主机的反向解析配置。
    with patch("socket.getfqdn", side_effect=AssertionError("本机验收服务不得查询 DNS")):
        server = FixtureHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    # 仅连接刚启动的本机服务，不接受 URL，也不自动跟随重定向。
    def request(method, path, body=None, headers=None, expected=200):
        connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        try:
            connection.request(method, path, body=body, headers=headers or {"Content-Type": "application/json"})
            response = connection.getresponse()
            data = response.read()
            if response.status != expected:
                raise RuntimeError(f"验收请求失败：{path} HTTP {response.status}")
            return data
        finally:
            connection.close()

    try:
        if "城市绿地观察" not in request("GET", "/article").decode():
            raise RuntimeError("文章内容不匹配")
        if "Accept-Language en-GB" not in request("GET", "/site-language-check", headers={"Accept-Language": "en-GB"}).decode():
            raise RuntimeError("语言请求头不匹配")
        if request("GET", "/download.bin") != PAYLOAD:
            raise RuntimeError("下载内容不匹配")
        if json.loads(request("GET", "/v1/models"))["data"][0]["id"] != "aegis-simulator-fixture":
            raise RuntimeError("模型列表不匹配")
        payload = {"model": "aegis-simulator-fixture", "messages": [{"role": "user", "content": "城市绿地观察 来源 [2]"}]}
        result = json.loads(request("POST", "/v1/chat/completions", json.dumps(payload).encode()))
        if "[2]" not in result["choices"][0]["message"]["content"]:
            raise RuntimeError("模型响应缺少第二篇来源")
        payload["stream"] = True
        stream = request("POST", "/v1/chat/completions", json.dumps(payload).encode()).decode()
        if "[DONE]" not in stream or "delta" not in stream:
            raise RuntimeError("流式响应缺少结束标记")
        stream = request("POST", "/v1/messages", json.dumps(payload).encode()).decode()
        if "message_stop" not in stream:
            raise RuntimeError("Anthropic 流未结束")
        payload = {"contents": [{"parts": [{"text": "城市绿地观察"}]}]}
        stream = request("POST", "/v1/models/aegis-simulator-fixture:streamGenerateContent?alt=sse", json.dumps(payload).encode()).decode()
        if "STOP" not in stream:
            raise RuntimeError("Gemini 流未结束")
        marker = "AEGISPRIVATE_00000000-0000-4000-8000-000000000001"
        if json.loads(request("GET", "/test-request-counts?case=" + marker)) != {"model": 0, "download": 0}:
            raise RuntimeError("确认前计数不是零")
        payload = {"model": "aegis-simulator-fixture", "messages": [{"role": "user", "content": "城市绿地观察 " + marker}]}
        request("POST", "/v1/chat/completions", json.dumps(payload).encode())
        if json.loads(request("GET", "/test-request-counts?case=" + marker)) != {"model": 1, "download": 0}:
            raise RuntimeError("模型请求计数不匹配")
        request("GET", "/download.bin?case=" + marker)
        if json.loads(request("GET", "/test-request-counts?case=" + marker)) != {"model": 1, "download": 1}:
            raise RuntimeError("下载请求计数不匹配")
        for marker, body, field in [("AEGIS_READING_TRANSLATION", "城市绿地观察", "translation"), ("AEGIS_BROWSER_PLAN", "模拟器验收文章", "steps")]:
            payload = {"model": "aegis-simulator-fixture", "messages": [{"role": "user", "content": marker + " " + body}]}
            result = json.loads(request("POST", "/v1/chat/completions", json.dumps(payload).encode()))
            structured = json.loads(result["choices"][0]["message"]["content"])
            if field not in structured:
                raise AssertionError("结构化模型响应无效")
        if "JavaScript enabled" not in request("GET", "/preferences").decode():
            raise AssertionError("脚本设置网页缺失")
        for code in (200, 404, 404, 503, 200, 200):
            request("GET", "/watch-status/" + "A" * 36, expected=code)
        if request("GET", "/watch") == request("GET", "/watch"):
            raise AssertionError("网页更新样例未变化")
        if "fixtureReady" not in request("GET", "/security/resources?case=SECURITY_SELF_TEST").decode():
            raise AssertionError("安全资源样例缺失")
        request("GET", "/security-fixture/mining/script.js?case=SECURITY_SELF_TEST")
        if json.loads(request("GET", "/test-request-counts?case=SECURITY_SELF_TEST")).get("mining") != 1:
            raise AssertionError("安全资源真实请求计数无效")
        for route in ("login", "safe", "dynamic", "canvas"):
            if "<title>" not in request("GET", "/security/" + route).decode():
                raise AssertionError("安全页面样例缺失")
        print("SIMULATOR_FIXTURE_SELF_TEST=PASS cases=21")
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8768)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
    else:
        server = FixtureHTTPServer(("127.0.0.1", args.port), Handler)
        print(json.dumps({"base_url": f"http://127.0.0.1:{server.server_port}", "download_sha256": hashlib.sha256(PAYLOAD).hexdigest(), "model": "aegis-simulator-fixture"}), flush=True)
        server.serve_forever()
