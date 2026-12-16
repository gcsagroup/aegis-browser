"""封闭回环传输样例。仅提供本文件产生的 96 KiB 文本和元数据。"""
from hashlib import sha1
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import html
import re
import socketserver
import struct
import threading
from urllib.parse import quote, urlsplit


def encode(value):
    if isinstance(value, int):
        return b'i%d' % value + b'e'
    if isinstance(value, bytes):
        return b'%d:' % len(value) + value
    if isinstance(value, list):
        return b'l' + b''.join(map(encode, value)) + b'e'
    return b'd' + b''.join(encode(k) + encode(v) for k, v in sorted(value.items())) + b'e'


def v1_digest(data):
    # BT v1 分片和 info 字典按协议使用 SHA-1。仅标识本机固定样本，不用于身份认证。
    # nosemgrep: python.lang.security.insecure-hash-algorithms.insecure-hash-algorithm-sha1
    return sha1(data, usedforsecurity=False).digest()


BODY = b'Aegis BT loopback test.\n' * 4096
NAME = b'aegis-test.txt'
BLOCK = 16384
INFO = {b'name': NAME, b'piece length': BLOCK, b'length': len(BODY),
        b'pieces': b''.join(v1_digest(BODY[n:n + BLOCK]) for n in range(0, len(BODY), BLOCK))}
HASH = v1_digest(encode(INFO))
TRACKER = b'http://127.0.0.1:18765/announce'
SEED = encode({b'announce': TRACKER, b'info': INFO})
MAGNET = 'magnet:?xt=urn:btih:' + HASH.hex() + '&dn=' + NAME.decode() + '&tr=' + quote(TRACKER, safe='')
HEADER = b'\x13BitTorrent protocol'
INDEX = ('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width">'
         '<title>BT 下载验证</title><h1>本机测试</h1><p>96 KiB · aegis-test.txt</p>'
         '<p><a href="' + html.escape(MAGNET) + '">下载磁力样例</a></p>'
         '<p><a href="/aegis-test.torrent">下载种子文件</a></p>').encode()


class Tracker(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/announce':
            data = encode({b'interval': 300, b'complete': 1, b'incomplete': 0,
                           b'peers': struct.pack('!IH', 0x7F000001, 18766)})
            mime = 'application/octet-stream'
        elif path == '/aegis-test.torrent':
            data, mime = SEED, 'application/x-bittorrent'
        elif path == '/':
            data, mime = INDEX, 'text/html; charset=utf-8'
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    # 与 BaseHTTPRequestHandler 的关键字参数名保持一致，只记录去掉查询串的路径。
    def log_message(self, format, *args):  # pylint: disable=redefined-builtin
        print(self.log_date_time_string(), self.path.partition('?')[0], flush=True)


class Peer(socketserver.StreamRequestHandler):
    timeout = 15

    def send(self, payload):
        self.wfile.write(struct.pack('!I', len(payload)) + payload)

    def handle(self):
        try:
            self.exchange()
        except (ConnectionError, TimeoutError):
            pass

    def exchange(self):
        request = self.rfile.read(68)
        if len(request) != 68 or not request.startswith(HEADER) or request[28:48] != HASH:
            return
        print('收到指定任务的握手', flush=True)
        self.wfile.write(HEADER + bytes.fromhex('0000000000100000') + HASH + b'-QA1100-aegisfixture')
        self.send(b'\x05\xfc')
        self.send(b'\x14\x00' + encode({b'm': {b'ut_metadata': 3}, b'metadata_size': len(encode(INFO))}))
        self.send(b'\x01')
        remote = None
        while len(prefix := self.rfile.read(4)) == 4:
            length, = struct.unpack('!I', prefix)
            if length > 65536:
                return
            packet = self.rfile.read(length)
            if packet.startswith(b'\x14\x00'):
                match = re.search(rb'11:ut_metadatai([0-9]{1,3})e', packet)
                if match and 0 < int(match[1]) < 256:
                    remote = int(match[1])
            if packet.startswith(b'\x14\x03') and remote:
                print('发送磁力元数据', flush=True)
                self.send(bytes([20, remote]) + encode({b'msg_type': 1, b'piece': 0,
                                                        b'total_size': len(encode(INFO))}) + encode(INFO))
            if len(packet) == 13 and packet[0] == 6:
                piece, offset, size = struct.unpack('!III', packet[1:])
                start = piece * BLOCK + offset
                if size > BLOCK or start + size > len(BODY):
                    return
                self.send(b'\x07' + packet[1:9] + BODY[start:start + size])
                print('发送分片', piece, size, flush=True)


class LocalPeer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == '__main__':
    with LocalPeer(('127.0.0.1', 18766), Peer) as peer, ThreadingHTTPServer(('127.0.0.1', 18765), Tracker) as tracker:
        threading.Thread(target=peer.serve_forever, daemon=True).start()
        print('已启动本机受控下载样例', flush=True)
        tracker.serve_forever()
