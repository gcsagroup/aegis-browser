"""验证开发包默认来源，以及测试、正式包对空地址和非 HTTPS 来源的拒绝。"""
import importlib.util
from pathlib import Path
import unittest

config = Path(__file__).resolve().parents[1] / "overlay/chrome/browser/ui/webui/aegis/link_environment.py"
spec = importlib.util.spec_from_file_location("link_environment", config)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PortalBuildTest(unittest.TestCase):
    def test_development(self):
        # 默认使用门户开发服务，指定其他回环端口的独立测试仍须生效。
        self.assertEqual(module.portal_origin("development", ""), "http://localhost:5276")
        self.assertEqual(module.portal_origin("development", "http://127.0.0.1:8081"),
                         "http://127.0.0.1:8081")
        with self.assertRaises(ValueError):
            module.portal_origin("development", "https://portal.example.test")

    def test_local_relay(self):
        # LAN 例外只允许规范私有 IPv4 和固定中继端口，不能带入发行环境。
        for ip in ("10.2.3.4", "172.16.1.2", "172.31.2.3", "192.168.1.4"):
            address = f"https://{ip}:5276"
            self.assertEqual(module.portal_origin("development", address), address)
            with self.assertRaises(ValueError):
                module.portal_origin("production", address)
        for invalid in ("http://192.168.1.4:5276", "https://172.32.1.1:5276", "http://192.168.1.4", "http://010.0.0.1:5276",
                        "http://192.168.1.4:80", "http://169.254.1.1:5276", "http://10.1.1.1:5276/a"):
            with self.assertRaises(ValueError):
                module.portal_origin("development", invalid)

    def test_leaf_scope(self):
        # 签发给开发站的公开证书不可进入正式包、回环服务或普通 HTTP 门户。
        for env, url in (("production", "https://example.com"),
                         ("development", "https://localhost:15276"),
                         ("development", "http://192.168.1.4:5276")):
            with self.assertRaises(ValueError):
                module.dev_leaf(env, url, Path("site.der"))

    def test_distributable_packages(self):
        for environment in ("testing", "production"):
            origin = "https://portal.example.test:443"
            self.assertEqual(module.portal_origin(environment, origin), origin)
            for bad in ("", "http://portal.example.test", "https://localhost",
                        "https://127.0.0.1", "https://127.1", origin + "/login",
                        "https://name@portal.example.test", origin + "#account"):
                with self.subTest(environment=environment, address=bad), self.assertRaises(ValueError):
                    module.portal_origin(environment, bad)


if __name__ == "__main__":
    unittest.main()
