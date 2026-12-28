"""把桌面品牌 PNG 封装成独立 SVG，供原生启动流程和 WebUI 共用。"""

import base64
from pathlib import Path
import sys


def write_icons(png: Path, static: Path, animated: Path) -> None:
    """内嵌原始 PNG，让作为 img 或背景加载的 SVG 无需访问外部文件。"""
    payload = base64.b64encode(png.read_bytes()).decode("ascii")
    fade = '<animate attributeName="opacity" from="0" to="1" dur="0.45s" fill="freeze"/>'
    for output, effect in ((static, ""), (animated, fade)):
        output.write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">\n'
            f'  <image width="256" height="256" href="data:image/png;base64,{payload}">'
            f'{effect}</image>\n</svg>\n',
            encoding="utf-8", newline="\n",
        )


if __name__ == "__main__":
    write_icons(*(Path(arg) for arg in sys.argv[1:]))
