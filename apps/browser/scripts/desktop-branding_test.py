"""验证桌面品牌替换的范围，覆盖译文、占位符、上游署名和第三方服务。"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "overlay/tools/grit/grit"))
from aegis_brand import display_text


class DesktopBrandTest(unittest.TestCase):
    def test_product_labels_keep_substitutions_and_locale_suffixes(self):
        # 译者可在名称前放格式参数，或在名称后添加格尾和连字符。
        source = "Chromium can check this file"
        for given, expected in [("$1Chromium", "$1Aegis"), ("Chromium-Daten", "Aegis-Daten"),
                                ("Chromiumi", "Aegisi")]:
            self.assertEqual(display_text("IDS_DOWNLOAD_LABEL", source, given), expected)

    def test_credits_and_external_services(self):
        # 译者可以把上游署名放在产品主语之前；链接、作者和商店名称各有独立身份。
        link = '<a href="https://www.chromium.org/">Chromium</a>'
        original = f"{link} 开源项目为 Chromium 提供了支持"
        self.assertEqual(display_text("IDS_VERSION_UI_LICENSE", original, original),
                         f"{link} 开源项目为 Aegis 提供了支持")
        original = "Chromium recommends the Chrome Web Store. Visit chrome://extensions."
        self.assertEqual(display_text("IDS_DOWNLOAD_LABEL", original, original),
                         "Aegis recommends the Chrome Web Store. Visit chrome://extensions.")
        for key, name in [("IDS_ABOUT_VERSION_COMPANY_NAME", "The Chromium Authors"),
                          ("IDS_UNINSTALL_CHROME", "Uninstall Aegis Browser"),
                          ("IDS_HELPER_NAME", "Aegis Browser Helper"),
                          ("IDS_EXTERNAL_BROWSER", "Import from Google Chrome"),
                          ("IDS_WEBSTORE", "Chrome Web Store")]:
            self.assertEqual(display_text(key, name, name), name)


if __name__ == "__main__":
    unittest.main()
