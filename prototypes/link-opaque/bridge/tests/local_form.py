"""Windows 本机密码管理器测试页。只接受本轮回环请求，不记录或处理账号密码。"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import secrets
import sys


# 与 Link 双站点验收使用相同的无 name 输入项和 CSS 判定。
# 表单不会序列化字段值，页面也不需要通过脚本访问用户输入。
FORM = b"""<!doctype html><html lang=en><title>Local acceptance</title>
<style>#filled{display:none}form:has(#user:autofill):has(#secret:autofill) #filled{display:block}</style>
<form method=post action=done>
<label>Test username<input id=user autocomplete=username required></label>
<label>Test password<input id=secret type=password autocomplete=current-password required></label>
<strong id=filled>Both fields autofilled</strong>
<button>Submit local fixture</button></form></html>"""


class LocalForm(BaseHTTPRequestHandler):
    """独立随机路径和固定 Host 防止其他测试或非本机页面误用。"""

    prefix = "/" + secrets.token_hex(16)

    def log_message(self, *args):
        # 不记录请求路径、标头或字段。
        pass

    def _serve(self, path, html):
        if (self.headers.get("Host") != f"localhost:{self.server.server_port}"
                or self.path != self.prefix + path):
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; style-src 'unsafe-inline'; "
                         "form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(html)

    def do_GET(self):
        """每次访问都返回空表单，禁止由服务端回填。"""
        self._serve("/login", FORM)

    def do_POST(self):
        """仅空提交可返回成功页，再次访问必须由测试点击链接。"""
        if self.headers.get("Content-Length") != "0" or "Transfer-Encoding" in self.headers:
            self.send_error(400)
            return
        self._serve("/done", b"<title>Complete</title><a href=login>Revisit test login</a>")


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalForm) as site:
        # 调用方提供新建目录，拒绝覆盖已有文件。
        with Path(sys.argv[1]).open("x", encoding="ascii") as output:
            output.write(f"http://localhost:{site.server_port}{LocalForm.prefix}/login")
        site.serve_forever()
