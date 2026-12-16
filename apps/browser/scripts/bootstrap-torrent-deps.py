#!/usr/bin/env python3
"""为 Windows 和移动端准备与 macOS 同版的 BT 依赖，只读复用已验证的源码。"""

import argparse
import hashlib
from pathlib import Path, PurePosixPath
import shutil
import tarfile
import tempfile
import urllib.request

# 项目原有 bootstrap-libtorrent.sh 和 Boost 的官方归档摘要。
# https://archives.boost.io/release/1.89.0/source/boost_1_89_0.tar.bz2.json
LIBTORRENT = 'libtorrent-rasterbar-2.1.1'
BOOST = 'boost_1_89_0'
PACKAGES = (
    (LIBTORRENT + '.tar.gz', 'https://sourceforge.net/projects/libtorrent.mirror/files/'
     'v2.1.1/libtorrent-rasterbar-2.1.1.tar.gz/download',
     '0f163516ecef2e3331500266751de3098835a3c3ae0c2290448046c632bc0e93',
     LIBTORRENT, 'source'),
    (BOOST + '.tar.bz2', 'https://archives.boost.io/release/1.89.0/source/boost_1_89_0.tar.bz2',
     '85a33fa22621b4f314f8e85e1a5e2a9363d22e4f4992925d4bb3bc631b5a0c7a',
     BOOST + '/boost', BOOST + '/boost'),
)


class HttpsOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith('https://'):
            raise ValueError('拒绝非 HTTPS 的依赖跳转')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def digest(file):
    # Xcode 自带的 Python 3.9 尚未提供 hashlib.file_digest。
    checksum = hashlib.sha256()
    with file.open('rb') as data:
        while chunk := data.read(1024 * 1024):
            checksum.update(chunk)
    return checksum.hexdigest()


def archive(path, url, sha256, offline):
    if path.is_symlink():
        raise ValueError('不允许依赖存档为符号链接')
    if not path.exists():
        if offline:
            raise FileNotFoundError(path)
        opener = urllib.request.build_opener(HttpsOnly())
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            download = Path(tmp) / path.name
            with opener.open(url, timeout=120) as response, download.open('xb') as output:
                # 固定地址、仅 HTTPS、下载上限 256 MiB，写入完成后才校验并解包。
                while chunk := response.read(1024 * 1024):
                    if output.tell() + len(chunk) > 256 * 1024 * 1024:
                        raise ValueError('BT 依赖包超过大小上限')
                    output.write(chunk)
            if digest(download) != sha256:
                raise ValueError(f'{path.name} 下载内容与固定版本不符')
            if not path.exists():
                download.rename(path)
    if digest(path) != sha256:
        raise ValueError(f'{path.name} 校验失败，已保留旧文件')


def install(package, prefix, destination, *, include=()):
    if destination.is_symlink():
        raise ValueError(f'拒绝使用链接目录 {destination}')
    destination.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        tree = Path(tmp) / 'files'
        seen = set()
        with tarfile.open(package, 'r|*') as source:
            for member in source:
                path = PurePosixPath(member.name)
                if not path.is_relative_to(prefix) or member.isdir():
                    continue
                subpath = path.relative_to(prefix)
                if include and not any(subpath.is_relative_to(item) for item in include):
                    continue
                if (not member.isfile() or not subpath.parts or '..' in subpath.parts
                        or '\\' in member.name or ':' in member.name):
                    raise ValueError(f'非法归档条目 {member.name}')
                target = tree / subpath
                target.parent.mkdir(exist_ok=True, parents=True)
                with source.extractfile(member) as src, target.open('xb') as output:
                    shutil.copyfileobj(src, output)
                seen.add(subpath)
        if not seen:
            raise ValueError(f'{package.name} 中缺少 {prefix}')
        if not destination.exists():
            tree.rename(destination)
            return
        # 复用目录不覆盖原有源文件，也不接纳额外的头文件。
        present = set()
        for item in destination.rglob('*'):
            if item.is_symlink():
                raise ValueError(f'依赖目录中有符号链接 {item}')
            if item.is_file():
                # 归档使用 POSIX 路径。Windows 原生路径即使指向同一文件，集合比较也会失败。
                present.add(PurePosixPath(item.relative_to(destination).as_posix()))
        if present != seen or any(digest(tree / p) != digest(destination / p) for p in seen):
            raise ValueError(f'现有源码与固定版本不同，未修改 {destination}')


def prepare(root, offline=False):
    cache = root / 'dist'
    cache.mkdir(parents=True, exist_ok=True)
    for filename, url, sha256, prefix, destination in PACKAGES:
        package = cache / filename
        archive(package, url, sha256, offline)
        install(package, prefix, root / destination)
        print(f'{filename} 已确认，SHA-256 {sha256}', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('--offline', action='store_true')
    args = parser.parse_args()
    prepare(args.root, args.offline)
