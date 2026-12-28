"""从 Windows 成品资源包核对安装器、资料选择页及其他产品入口的图标。"""

import argparse
import base64
import gzip
from pathlib import Path
import re
import struct
import sys
from xml.etree import ElementTree  # nosec B405：仅解析本地构建产物。


def read_installer_png(icon_path: Path) -> bytes:
    """读取仓库 ICO 的 256px PNG 图层；格式或范围错误必须显式失败。"""
    data = icon_path.read_bytes()
    reserved, kind, count = struct.unpack_from("<HHH", data)
    if reserved != 0 or kind != 1:
        raise AssertionError("安装器资源不是有效 ICO")
    for index in range(count):
        width, height, _, _, _, _, size, offset = struct.unpack_from(
            "<BBBBHHII", data, 6 + 16 * index
        )
        if width == 0 and height == 0:
            if offset < 6 + count * 16 or offset + size > len(data):
                raise AssertionError("安装器 256px 图层超出 ICO 数据范围")
            png = data[offset:offset + size]
            if not png.startswith(b"\x89PNG\r\n\x1a\n"):
                raise AssertionError("安装器 256px 图层必须为 PNG")
            return png
    raise AssertionError("安装器 ICO 缺少 256px 图层")


def packed_resource(out, resources, header, symbol):
    """从同次构建的头文件解析资源编号，缺少声明或打包条目均报错。"""
    declarations = (out / "gen" / header).read_text("utf-8")
    match = re.search(rf"^#define {symbol} (\d+)$", declarations, re.MULTILINE)
    if match is None or int(match[1]) not in resources:
        raise AssertionError(f"成品缺少图标资源 {symbol}")
    raw = resources[int(match[1])]
    return gzip.decompress(raw) if raw.startswith(b"\x1f\x8b") else raw


def check_product_svg(raw, expected, animated):
    """普通页和欢迎动画必须内嵌同一原图，动画仅用于首次启动。"""
    svg = ElementTree.fromstring(raw)  # nosec B314：输入为本次构建的本地 PAK。
    tag = "{http://www.w3.org/2000/svg}"
    image, = svg.findall(tag + "image")
    prefix = "data:image/png;base64,"
    href = image.get("href", "")
    if not href.startswith(prefix) or base64.b64decode(href[len(prefix):], validate=True) != expected:
        raise AssertionError("页面图标与安装器 256px 图层不一致")
    if (image.find(tag + "animate") is not None) != animated:
        raise AssertionError("静态图标与首次启动动画混用")


def main():
    """检查主 PAK 和两套倍率 PAK，覆盖按渠道取图与同源 SVG 两条路径。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("src", type=Path, help="Chromium src 目录")
    parser.add_argument("out", type=Path, help="包含 gen 与 resources.pak 的构建目录")
    args = parser.parse_args()
    sys.path.insert(0, str(args.src / "tools/grit"))
    from grit.format.data_pack import ReadDataPack

    resources = ReadDataPack(args.out / "resources.pak").resources
    expected = read_installer_png(args.src / "chrome/app/theme/gcsa_aegis/win/chromium.ico")
    for header_name, symbol in (
        ("chrome_unscaled_resources.h", "IDR_AEGIS_WINDOWS_APP_ICON"),
        ("aegis_resources.h", "IDR_AEGIS_ACCOUNT_ICON"),
    ):
        if packed_resource(args.out, resources, "chrome/grit/" + header_name, symbol) != expected:
            raise AssertionError(f"{symbol} 缺失或与安装器 ICO 的 256px 图层不一致")

    for header, symbol in (
        ("chrome/grit/chrome_unscaled_resources.h", "IDR_PRODUCT_LOGO_SVG"),
        ("chrome/grit/chrome_unscaled_resources.h", "IDR_PRODUCT_LOGO_ANIMATION_SVG"),
        ("chrome/grit/aegis_resources.h", "IDR_AEGIS_PRODUCT_LOGO_SVG"),
        ("chrome/grit/aegis_agent_resources.h", "IDR_AEGIS_AGENT_PRODUCT_LOGO_SVG"),
        ("components/grit/version_ui_resources.h", "IDR_VERSION_UI_PRODUCT_LOGO_SVG"),
    ):
        check_product_svg(packed_resource(args.out, resources, header, symbol),
                          expected, symbol == "IDR_PRODUCT_LOGO_ANIMATION_SVG")

    icons = args.src / "chrome/app/theme/gcsa_aegis/mac/Assets.xcassets/AppIcon.appiconset"
    for scale in (1, 2):
        scaled = ReadDataPack(args.out / f"chrome_{scale}00_percent.pak").resources
        for header, symbol, size in (
            ("chrome/grit/theme_resources.h", "IDR_PRODUCT_LOGO_16", 16),
            ("chrome/grit/theme_resources.h", "IDR_PRODUCT_LOGO_32", 32),
            ("components/grit/components_scaled_resources.h", "IDR_PRODUCT_FAVICON", 16),
        ):
            raw = packed_resource(args.out, scaled, header, symbol)
            if raw != (icons / f"appicon_{size * scale}.png").read_bytes():
                raise AssertionError(f"{symbol} 在 {scale}x 下未使用对应尺寸的应用图标")
    print("Windows 安装器、原生产品页、WebUI 与 1x/2x 主题图标核对通过。")


if __name__ == "__main__":
    main()
