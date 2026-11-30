#!/usr/bin/env python3
"""在正式发行回读通过后，原子更新 macOS 渠道的 appcast.xml。"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
import urllib.error
import urllib.request
from xml.etree import ElementTree as ET

REPO = 'gcsagroup/aegis-browser'
BRANCH = 'macos-stable'
NS = '{http://www.andymatuschak.org/xml-namespaces/sparkle}'
VERSION = re.compile(r'(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){3}')
MAX_BYTES = 2 * 1024**3


def require(value, message):
    if not value:
        raise ValueError(message)


def command(*args, data=None, optional=False):
    proc = subprocess.run(['gh', *args], input=data, capture_output=True)
    if proc.returncode and optional and 'HTTP 404' in proc.stderr.decode(errors='replace'):
        return None
    require(proc.returncode == 0, 'GitHub 操作失败：' + proc.stderr.decode(errors='replace')[:240])
    return proc.stdout


def api(endpoint, method='GET', body=None, optional=False):
    args = ['api', '--method', method, f'repos/{REPO}/{endpoint}']
    if body is not None:
        args += ['--input', '-']
    raw = command(*args, data=json.dumps(body).encode() if body is not None else None, optional=optional)
    return json.loads(raw) if raw else None


def version_parts(text):
    require(VERSION.fullmatch(text), '无效的四段产品版本')
    return tuple(map(int, text.split('.')))


def digest_file(path):
    with path.open('rb') as stream:
        sha = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            sha.update(block)
        return sha.hexdigest()


def parse_feed(data):
    require(len(data) < 65536, 'appcast 大小异常')
    items = ET.fromstring(data).findall('./channel/item')
    require(len(items) == 1, '稳定清单应恰好有一个更新版本')
    version = items[0].findtext(NS + 'shortVersionString', '')
    parts = version_parts(version)
    build = parts[-1]
    bundle = f'{9000 + build // 10000}.{build // 100 % 100}.{build % 100}'
    require(items[0].findtext(NS + 'version') == bundle, '清单与安装包构建号不匹配')
    enc = items[0].findall('enclosure')
    filename = f'GCSA-aegis-{version}-mac-arm64.dmg'
    url = f'https://github.com/{REPO}/releases/download/v{version}/{filename}'
    require(len(enc) == 1 and enc[0].get('url') == url and
            len(base64.b64decode(enc[0].get(NS + 'edSignature', ''), validate=True)) == 64,
            '清单中的安装地址或签名无效')
    size = int(enc[0].get('length', '0'))
    require(0 < size <= MAX_BYTES, '安装包大小不受支持')
    return version, filename, size


def tagged_release(tag):
    # 按 tag 查询特定草稿在部分 GitHub API 上会返回 404，再从有权访问的发行列表定位。
    release = api('releases/tags/' + tag, optional=True)
    if release is not None:
        return release
    pages = json.loads(command('api', f'repos/{REPO}/releases?per_page=100', '--paginate', '--slurp'))
    matches = [r for page in pages for r in page if r['tag_name'] == tag]
    require(len(matches) <= 1, '同一个标签存在多个发行')
    return matches[0] if matches else None


def ensure_forward(version, current):
    if current:
        prev = version_parts(current)
        new = version_parts(version)
        require(new == prev or (new > prev and new[-1] > prev[-1]), '拒绝回退产品或 Sparkle 构建号')


def read_channel():
    response = api('contents/appcast.xml?ref=' + BRANCH, optional=True)
    if response is None:
        return None, None
    require(response.get('type') == 'file' and response.get('encoding') == 'base64', '渠道清单不是普通文件')
    return response['sha'], base64.b64decode(response['content'])


def guard_versions(version):
    old_sha, old_feed = read_channel()
    if old_feed:
        ensure_forward(version, parse_feed(old_feed)[0])
    latest = api('releases/latest', optional=True)
    if latest and latest['tag_name'].startswith('v') and VERSION.fullmatch(latest['tag_name'][1:]):
        ensure_forward(version, latest['tag_name'][1:])
    return old_sha, old_feed


def check_ref(tag, sha, create=False):
    ref = api('git/ref/tags/' + tag, optional=True)
    if ref is None and create:
        api('git/refs', 'POST', {'ref': 'refs/tags/' + tag, 'sha': sha})
        ref = api('git/ref/tags/' + tag)
    if ref:
        require(ref['object'].get('type') == 'commit' and ref['object'].get('sha') == sha, '标签指向其他源码')
    return ref


def inventory(release, files, complete):
    assets = release.get('assets', [])
    seen = set()
    for asset in assets:
        name = asset.get('name')
        require(name in files and name not in seen, '发行资产名称不匹配')
        size, digest = files[name]
        url = f'https://github.com/{REPO}/releases/download/{release["tag_name"]}/{name}'
        require(asset.get('size') == size and asset.get('digest') == 'sha256:' + digest and
                asset.get('state') == 'uploaded' and asset.get('browser_download_url') == url, '发行资产未通过回读')
        seen.add(name)
    require(not complete or seen == files.keys(), '发行缺少资产')
    return seen


def upload_files(version, sha, directory):
    tag = 'v' + version
    feed_file = directory / 'appcast.xml'
    feed = feed_file.read_bytes()
    actual, filename, size = parse_feed(feed)
    dmg = directory / filename
    require(actual == version and dmg.stat().st_size == size, '安装包与清单不匹配')
    files = {file.name: [file.stat().st_size, digest_file(file)] for file in (dmg, feed_file)}
    # 元数据在创建草稿时就绑定原始签名产物，失败重跑复用同一 Actions artifact。
    body = 'GCSA Aegis macOS arm64\n\n' + json.dumps({'source': sha, 'assets': files}, sort_keys=True)
    guard_versions(version)
    check_ref(tag, sha, create=True)
    release = tagged_release(tag)
    if not release:
        release = api('releases', 'POST', {'tag_name': tag, 'target_commitish': sha, 'name': 'GCSA Aegis ' + version,
                      'body': body, 'draft': True, 'prerelease': False, 'make_latest': 'false'})
    endpoint = 'releases/' + str(release['id'])
    require(release['body'] == body and release['tag_name'] == tag and release['prerelease'] is False,
            '发行已被其他产物占用；请重跑原工作流失败的发布任务')
    seen = inventory(release, files, not release['draft'])
    if release['draft']:
        for name in files.keys() - seen:
            command('release', 'upload', tag, str(directory / name), '--repo', REPO)
        release = api(endpoint)
        require(release['draft'] and release['body'] == body, '签名发行草稿发生变化')
        inventory(release, files, True)
        guard_versions(version)
        require(check_ref(tag, sha), '提交发行前源码标签消失')
        api(endpoint, 'PATCH', {'draft': False, 'prerelease': False, 'make_latest': 'true'})
    inventory(api(endpoint), files, True)


def sync_published(version, sha):
    tag = 'v' + version
    require(check_ref(tag, sha), '缺少正式源码标签')
    release = tagged_release(tag)
    require(release and release['draft'] is False and release['prerelease'] is False and
            release['tag_name'] == tag, '缺少正式发行')
    meta = json.loads(release['body'].split('\n\n', 1)[1])
    require(meta['source'] == sha, '已发布版本来源不一致')
    files = meta['assets']
    require(set(files) == {'appcast.xml', f'GCSA-aegis-{version}-mac-arm64.dmg'}, '发行资产清单不完整')
    inventory(release, files, True)
    asset = next(a for a in release['assets'] if a['name'] == 'appcast.xml')
    feed = command('api', '-H', 'Accept: application/octet-stream', f'repos/{REPO}/releases/assets/{asset["id"]}')
    actual, filename, size = parse_feed(feed)
    require(actual == version and size == files[filename][0] and hashlib.sha256(feed).hexdigest() == files['appcast.xml'][1],
            '公开清单与发行资产不符')
    old_sha, old_feed = guard_versions(version)
    latest = api('releases/latest', optional=True)
    if latest is None or latest['id'] != release['id']:
        api('releases/' + str(release['id']), 'PATCH', {'make_latest': 'true'})
    require(api('releases/latest')['id'] == release['id'], '旧版客户端的 latest 回读失败')
    if old_feed != feed:
        if old_feed is not None:
            require(parse_feed(old_feed)[0] != version, '拒绝覆盖同版本但内容不同的更新清单')
        if not api('git/ref/heads/' + BRANCH, optional=True):
            api('git/refs', 'POST', {'ref': 'refs/heads/' + BRANCH, 'sha': sha})
        payload = {'message': '发布 macOS ' + version, 'branch': BRANCH,
                   'content': base64.b64encode(feed).decode()}
        if old_sha:
            payload['sha'] = old_sha
        api('contents/appcast.xml', 'PUT', payload)
    require(read_channel()[1] == feed, 'macOS 更新源回读失败')
    return feed


def verify_public_channel(expected, read=urllib.request.urlopen, pause=time.sleep):
    # 验证旧客户端和新版 Sparkle 的实际匿名入口；原始内容 CDN 可以短暂保留旧缓存。
    feed_url = f'https://raw.githubusercontent.com/{REPO}/{BRANCH}/appcast.xml'
    latest_url = f'https://api.github.com/repos/{REPO}/releases/latest'
    version, filename, size = parse_feed(expected)
    for attempt in range(16):
        try:
            with read(feed_url, timeout=20) as response:
                body = response.read(65536)
            with read(latest_url, timeout=20) as response:
                latest = json.loads(response.read(2 * 1024 * 1024))
            matches = [row for row in latest.get('assets', []) if row.get('name') == filename]
            if (body == expected and latest.get('tag_name') == 'v' + version and
                    latest.get('draft') is False and latest.get('prerelease') is False and
                    len(matches) == 1 and matches[0].get('state') == 'uploaded' and matches[0].get('size') == size and
                    re.fullmatch(r'sha256:[a-f0-9]{64}', matches[0].get('digest') or '')):
                return
        except (OSError, ValueError, urllib.error.URLError):
            pass
        if attempt < 15:
            pause(25)
    raise ValueError('公开更新源仍未返回本次正式资产，请重试原发布任务')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['plan', 'publish', 'recover'])
    parser.add_argument('--version', required=True)
    parser.add_argument('--directory', type=Path)
    args = parser.parse_args()
    version = args.version
    require(version_parts(version) > (7, 5, 0, 348) and version_parts(version)[-1] > 348, '无法更新旧客户端')
    sha = os.environ['GITHUB_SHA']
    require(re.fullmatch('[0-9a-f]{40}', sha) and os.environ.get('GITHUB_REPOSITORY') == REPO and
            os.environ.get('GITHUB_REF') == 'refs/heads/main' and os.environ.get('GITHUB_REF_PROTECTED') == 'true',
            '稳定发布只允许受保护的上游 main')
    guard_versions(version)
    if args.operation == 'plan':
        release = tagged_release('v' + version)
        ref = check_ref('v' + version, sha)
        if release:
            require(ref, '已有发行缺少源码标签')
        print('recover' if release and not release['draft'] else 'build')
        return
    if args.operation == 'publish':
        upload_files(version, sha, args.directory)
    verify_public_channel(sync_published(version, sha))


if __name__ == '__main__':
    main()
