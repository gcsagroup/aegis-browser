"""为 Windows x64 安装包准备用户订阅所需的公开 Xray 核心、许可证和归档清单。"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import urlsplit
import urllib.request
import zipfile


RELEASE = "https://github.com/XTLS/Xray-core/releases/download/v26.11.9/Xray-windows-64.zip"
# 发布者 .dgst 和 GitHub 发行资产记录共同确认的 ZIP 摘要。
ARCHIVE_SHA256 = "1262522266337b824f07beb8e1375786b437683b3890105469088f8e17e0a69d"

def read_pins(path):
    """只接受两个发行文件的 SHA-256 清单；清单不能增加安装路径。"""
    pins = {}
    for line in path.read_text(encoding="ascii").splitlines():
        match = re.fullmatch(r"([0-9a-f]{64})  (xray\.exe|LICENSE)", line)
        if not match or match[2] in pins:
            raise ValueError("无效或重复的安装资源摘要")
        pins[match[2]] = match[1]
    if pins.keys() != {"xray.exe", "LICENSE"}:
        raise ValueError("缺少安装资源摘要")
    return pins


PINS = read_pins(Path(__file__).with_name("windows_link_core.sha256"))


class ReleaseRedirect(urllib.request.HTTPRedirectHandler):
    """GitHub 可将固定发行地址重定向到资产 CDN；每一跳都校验 HTTPS 和主机。"""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        """拒绝降级、用户信息和非 GitHub 发行主机，最终文件仍须通过摘要校验。"""
        target = urlsplit(newurl)
        if (target.scheme != "https" or target.username is not None or
                target.port not in (None, 443) or target.hostname not in
                {"github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"}):
            raise ValueError("发行资源重定向地址不受信任")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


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
            opener = urllib.request.build_opener(ReleaseRedirect())
            digest = hashlib.sha256()
            with opener.open(RELEASE, timeout=90) as source, archive.open("wb") as dest:
                while chunk := source.read(1024 * 1024):
                    digest.update(chunk)
                    dest.write(chunk)
            if digest.hexdigest() != ARCHIVE_SHA256:
                raise ValueError("官方发行归档摘要不匹配")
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
