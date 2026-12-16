"""针对真实动态库，测试离线预览、下载控制、回环传输与内容校验。"""
from ctypes import CDLL, c_bool, c_char_p, c_int32, c_size_t, c_uint64, c_void_p, string_at
from pathlib import Path
import json
import sys
import tempfile
import time
import unittest

from loopback import BODY, INFO, MAGNET, NAME, SEED, encode

library = CDLL(str(Path(sys.argv.pop(1)).resolve(strict=True)))
library.aegis_bt_free.argtypes = [c_void_p]
library.aegis_bt_free.restype = None


def api(name, *types):
    func = getattr(library, 'aegis_bt_' + name)
    func.argtypes, func.restype = types, c_void_p

    def run(*args):
        value = func(*(v.encode() if isinstance(v, str) else v for v in args))
        if not value:
            raise RuntimeError('下载库返回空数据')
        try:
            return json.loads(string_at(value))
        finally:
            library.aegis_bt_free(value)
    return run


preview = api('preview', c_char_p, c_size_t, c_char_p)
start = api('start', c_char_p, c_size_t, c_char_p, c_char_p, c_char_p, c_bool,
            c_bool, c_int32, c_int32, c_uint64)
task = api('task', c_char_p, c_char_p)


class Transfer(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = root.name

    def launch(self, seed, link, selected='', limit=0):
        value = start(seed, len(seed), link, self.root, selected, False, False, 0, 0, limit)
        if value['ok']:
            self.addCleanup(task, value['id'], 'remove')
        return value

    def test_preview(self):
        self.assertEqual(preview(SEED, len(SEED), '')['totalBytes'], len(BODY))
        self.assertEqual(preview(b'', 0, MAGNET)['trackerCount'], 1)
        self.assertFalse(preview(SEED, len(SEED), MAGNET)['ok'])
        self.assertFalse(preview(SEED, 5, '')['ok'])
        self.assertFalse(preview(b'', 0, 'magnet:?xt=invalid')['ok'])
        self.assertFalse(preview(b'', 0, 'magnet:?' + ('a' * 16384))['ok'])
        self.assertFalse(preview(b'', 4194305, '')['ok'])
        self.assertFalse(any(Path(self.root).iterdir()))

    def test_paths_and_quota(self):
        for unsafe in [b'..', b'/abs', b'bad\\dir', b'./escape', b'bad\0dir']:
            data = encode({b'info': {**INFO, b'name': unsafe}})
            self.assertFalse(preview(data, len(data), '')['ok'], unsafe)
        for selected in ['-1', '1', '0,', '0,0', '1,0', 'abc']:
            self.assertFalse(self.launch(SEED, '', selected)['ok'])
        self.assertEqual(self.launch(SEED, '', limit=1)['error'], 'size_limit')
        self.assertFalse(any(Path(self.root).iterdir()))

    def test_multiple_files(self):
        info = INFO.copy()
        del info[b'length']
        info[b'files'] = [{b'length': len(BODY)//2, b'path': [item]} for item in [b'a', b'b']]
        data = encode({b'info': info})
        self.assertEqual(len(preview(data, len(data), '')['files']), 2)
        job = self.launch(data, '', '1', len(BODY)//2)
        self.assertTrue(job['ok'], job)
        self.assertEqual(task(job['id'], 'status')['totalBytes'], len(BODY)//2)

    def transfer(self, link, limit=0):
        job = self.launch(b'' if link else SEED, link, limit=limit)
        self.assertTrue(job['ok'], job)
        key = job['id']
        self.assertTrue(task(key, 'pause')['paused'])
        self.assertFalse(task(key, 'resume')['paused'])
        for _ in range(180):
            status = task(key, 'status')
            if status['state'] in ('finished', 'error'):
                break
            time.sleep(0.2)
        file = Path(self.root) / key / NAME.decode()
        if limit:
            self.assertEqual(status['error'], 'size_limit', status)
            self.assertFalse(file.exists() and file.stat().st_size > 0)
        else:
            self.assertTrue(status['finished'], status)
            self.assertEqual(status['completedBytes'], len(BODY))
            self.assertEqual(status['uploadRate'], 0)
            self.assertEqual(file.read_bytes(), BODY)
        self.assertTrue(task(key, 'remove')['ok'])
        self.assertFalse(task(key, 'status')['ok'])

    def test_seed(self):
        self.transfer('')

    def test_magnet(self):
        self.transfer(MAGNET)

    def test_magnet_quota(self):
        self.transfer(MAGNET, 1024)


if __name__ == '__main__':
    unittest.main(verbosity=2)
