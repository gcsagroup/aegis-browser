"""为 Windows x64 安装包准备用户订阅所需的公开 Xray 核心、许可证和归档清单。"""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import tempfile
import urllib.request
import zipfile


RELEASE = "https://github.com/XTLS/Xray-core/releases/download/v26.11.9/Xray-windows-64.zip"
PINS = {
    "xray.exe": "b6ebf3076226c8670af6f37e93508fabe6582744facf4637946fc3b451f5b07e",
    "LICENSE": "2684de17300e0a434686f1ec7f8af6045207a4b457a3fe04b2b9ce655e7c5d50",
}


def prepare(template, manifest, assets, offline=None):
    """先验证完整输入再发布清单。离线目录与官方发布包遵循相同的字节级校验。"""
    original = template.read_text(encoding="utf-8")
    if original.count("[GENERAL]\n") != 1 or "AegisLink\\" in original:
        raise ValueError("不支持的安装包清单")
    assets.mkdir(parents=True, exist_ok=True)
    manifest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=assets) as temp:
        stage = Path(temp)
        if offline:
            for name in PINS:
                shutil.copyfile(offline / name, stage / name)
        else:
            archive = stage / "upstream.zip"
            # 固定官方发布 URL，只读取两个指定成员；不按压缩包内的路径解压。
            with urllib.request.urlopen(RELEASE, timeout=90) as source, archive.open("wb") as dest:
                shutil.copyfileobj(source, dest)
            with zipfile.ZipFile(archive) as source:
                for name in PINS:
                    with source.open(name) as entry, (stage / name).open("wb") as dest:
                        shutil.copyfileobj(entry, dest)
        for name, expected in PINS.items():
            if hashlib.sha256((stage / name).read_bytes()).hexdigest() != expected:
                raise ValueError(f"安装资源摘要不匹配：{name}")
        for name in PINS:
            os.replace(stage / name, assets / name)
    entries = "".join(f"AegisLink\\{name}: %(VersionDir)s\\AegisLink\\\n" for name in PINS)
    manifest.write_text(original.replace("[GENERAL]\n", "[GENERAL]\n" + entries), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("template", "manifest", "assets"):
        parser.add_argument("--" + option, type=Path, required=True)
    parser.add_argument("--offline", type=Path)
    args = parser.parse_args()
    prepare(args.template, args.manifest, args.assets, args.offline)
