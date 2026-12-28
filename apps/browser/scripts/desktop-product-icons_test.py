"""核对桌面品牌入口。原生矢量和 WebUI 蒙版使用同一图形，彩色入口取应用资源。"""

import base64
import re
import runpy
import tempfile
import unittest
from pathlib import Path
from xml.etree import ElementTree  # nosec B405：仅解析仓库图稿。


OVERLAY = Path(__file__).resolve().parents[1] / "overlay"
MASTER = "components/vector_icons/gcsa_aegis/product.icon"
OMNIBOX = "components/omnibox/browser/vector_icons/"
APP = "chrome/app/vector_icons/"
WEB = "chrome/browser/resources/"
SEARCH = "ui/webui/resources/cr_components/searchbox/icons/"


def read(path):
    """读取补丁覆盖目录内的图稿或调用方源码。"""
    return (OVERLAY / path).read_text(encoding="utf-8")


def drawings(path):
    """按画布拆分 Chromium 矢量指令，保留路径顺序和原始坐标。"""
    sizes = {}
    for line in read(path).splitlines():
        line = line.partition("//")[0].strip().rstrip(",")
        if not line:
            continue
        command, *values = [token.strip() for token in line.split(",")]
        if command == "CANVAS_DIMENSIONS":
            size = int(values[0])
            if size in sizes:
                raise ValueError(f"{path} 有重复的 {size} 像素画布")
            sizes[size] = []
        else:
            sizes[size].append((command, tuple(map(float, values))))
    return sizes


class DesktopProductIconsTest(unittest.TestCase):
    """核对产品图形、继承主题色的单色入口和 Windows 应用资源引用。"""

    def test_vector_sizes_preserve_master_geometry(self):
        master = drawings(MASTER)[24]
        for path, sizes in {
            OMNIBOX + "chrome_product.icon": [24],
            OMNIBOX + "product_chrome_refresh_old.icon": [15],
            OMNIBOX + "product_old.icon": [32, 16],
            APP + "chrome_product.icon": [16],
            APP + "browser_logo_old.icon": [16],
        }.items():
            with self.subTest(path=path):
                actual = drawings(path)
                self.assertEqual(list(actual), sizes)
                for size, commands in actual.items():
                    for (op, coords), (expected, original) in zip(commands, master, strict=True):
                        self.assertEqual(op, expected)
                        for value, source in zip(coords, original, strict=True):
                            self.assertAlmostEqual(value, source * size / 24, delta=0.000051)

    def test_webui_shapes_match_native_master(self):
        # 同时验证旧版和圆角工具栏；CSS 负责最终颜色，所有节点与折线都来自单色母版。
        master = drawings(MASTER)[24]
        points = [args for op, args in master if op == "CIRCLE"]
        stroke, = [args[0] for op, args in master if op == "STROKE"]
        svg_ops = {"MOVE_TO": "M", "V_LINE_TO": "V", "H_LINE_TO": "H", "CUBIC_TO": "C"}
        segments = [(svg_ops[op], args) for op, args in master if op in svg_ops]
        snippets = {}
        for name in ("chrome_product_cr23.svg", "chrome_product_cr23_old.svg"):
            snippets[name] = read(SEARCH + name)
        for file, group, count in [
            ("webui_browser/icons.html.ts", 'id="chrome-product"', 2),
            ("webui_toolbar/icons.ts", 'id="chrome_product"', 1),
            ("side_panel/customize_chrome/icons/mini_new_tab_page.svg",
             'transform="translate(48 12) scale(.666667)"', 1),
        ]:
            matches = re.findall(rf"<g {re.escape(group)}[^>]*>.*?</g>", read(WEB + file), re.S)
            self.assertEqual(len(matches), count, file)
            snippets.update({f"{file} [{i}]": svg for i, svg in enumerate(matches)})
        for name, svg in snippets.items():
            with self.subTest(name=name):
                root = ElementTree.fromstring(svg)  # nosec B314：仓库中的固定 SVG 片段。
                self.assertEqual(root.get("viewBox"), None if "mini_new_tab" in name else "0 0 24 24")
                circles = root.findall("{*}circle")
                self.assertEqual([tuple(float(c.attrib[k]) for k in ("cx", "cy", "r"))
                                  for c in circles], points)
                path, = root.findall("{*}path")
                self.assertEqual(path.get("fill"), "none")
                self.assertEqual(path.get("stroke"), "currentColor")
                self.assertEqual(float(path.attrib["stroke-width"]), stroke)
                actual = re.findall(r"([A-Za-z])([^A-Za-z]*)", path.attrib["d"])
                self.assertEqual([(op, tuple(map(float, args.split()))) for op, args in actual], segments)

    def test_color_surfaces_load_application_resources(self):
        setup = "chrome/installer/setup/setup.rc"
        icon, = re.findall(r'^IDI_SETUP\s+ICON\s+"([^"]+)"', read(setup), re.M)
        self.assertEqual((OVERLAY / setup).parent.joinpath(icon).resolve(),
                         OVERLAY / "chrome/app/theme/gcsa_aegis/win/chromium.ico")
        for path, size in [
            ("ui/startup/default_browser_prompt/default_browser_bubble_dialog.cc", 256),
            ("default_browser/default_browser_notification_observer.cc", 128),
        ]:
            self.assertIn(f"FromResourceId(IDR_PRODUCT_LOGO_{size})", read("chrome/browser/" + path))
        hub = read(WEB + "context_hub/app.html.ts")
        self.assertRegex(hub, r'srcset="chrome://theme/current-channel-logo@1x 1x,\s+'
                              r'chrome://theme/current-channel-logo@2x 2x"')

    def test_component_version_logo_keeps_resource_contract_and_installer_bytes(self):
        part = ElementTree.fromstring(read(
            "components/webui/version/resources/aegis_product_logo.grdp"))  # nosec B314
        resource, = part.findall("include")
        self.assertEqual(resource.get("name"), "IDR_VERSION_UI_PRODUCT_LOGO_SVG")
        self.assertEqual(resource.get("resource_path"), "product_logo.svg")
        self.assertEqual(resource.get("use_base_dir"), "false")
        self.assertEqual(resource.get("type"), "BINDATA")
        path = resource.attrib["file"]
        self.assertTrue(path.startswith("${root_src_dir}/components/"))
        actual = OVERLAY / path.removeprefix("${root_src_dir}/")
        # Keep the checked-in component resource identical to the existing
        # installer-image producer, so future branding changes cannot drift.
        theme = OVERLAY / "chrome/app/theme/gcsa_aegis"
        png = theme / "mac/Assets.xcassets/AppIcon.appiconset/appicon_256.png"
        svg = ElementTree.fromstring(actual.read_bytes())  # nosec B314
        image, = svg.findall("{*}image")
        uri = image.attrib["href"]
        self.assertTrue(uri.startswith("data:image/png;base64,"))
        self.assertEqual(base64.b64decode(uri.removeprefix("data:image/png;base64,"),
                                          validate=True), png.read_bytes())
        writer = runpy.run_path(str(OVERLAY / "components/resources/gcsa_aegis/desktop_icon.py"))["write_icons"]
        with tempfile.TemporaryDirectory() as directory:
            expected = Path(directory) / "product_logo.svg"
            writer(png, expected, Path(directory) / "product_logo_animation.svg")
            self.assertEqual(actual.read_bytes(), expected.read_bytes())

    def test_version_logo_has_a_component_target(self):
        # 版本页可被禁止依赖 //chrome 的组件打包，原生和 WebUI 仍应取同一套品牌图。
        page = read("components/webui/version/resources/BUILD.gn")
        config, = re.findall(r'import\("//([^"]+/desktop_icon\.gni)"\)', page)
        target, = re.findall(r'aegis_icon_target = "//([^"]+)"', read(config))
        self.assertTrue(target.startswith("components/"), target)
        self.assertIn('$aegis_icon_target:version_ui_logo', page)
        self.assertIn('"version_ui"', read(target + "/BUILD.gn"))
        source, = re.findall(r'inputs = \[ "//([^"]+\.png)" \]', read(target + "/BUILD.gn"))
        installer_icon = "chrome/app/theme/gcsa_aegis/mac/Assets.xcassets/AppIcon.appiconset/appicon_256.png"
        self.assertEqual((OVERLAY / source).read_bytes(), (OVERLAY / installer_icon).read_bytes())


if __name__ == "__main__":
    unittest.main()
