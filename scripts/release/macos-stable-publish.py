#!/usr/bin/env python3
"""在正式发行回读通过后，原子更新 macOS 渠道的 appcast.xml。"""
import argparse
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
from datetime import datetime
import re
import runpy
import subprocess
import time
import urllib.request
from xml.etree import ElementTree as ET

REPO = 'gcsagroup/aegis-browser'
BRANCH = 'macos-stable'
NS = '{http://www.andymatuschak.org/xml-namespaces/sparkle}'
MAX_BYTES = 2 * 1024**3
BROWSER = Path(__file__).resolve().parents[2] / 'apps/browser'
spec = importlib.util.spec_from_file_location('macos_sparkle', BROWSER / 'scripts/macos_sparkle.py')
sparkle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sparkle)
HEADER = 'apps/browser/overlay/' + sparkle.PRODUCT_HEADER.as_posix()

# #309 首次引入 stable。到 #373 的基线为止，主线正式打包用第四段 N 生成安装版本。
LEGACY_STABLE_MAIN = '7c6f1134850a07963ffdf7a71bc7788452044ece^..9ef752d65a9aac6f0f0817bda7ef3ddf7b732021'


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


def digest_file(path):
    with path.open('rb') as stream:
        sha = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            sha.update(block)
        return sha.hexdigest()


def parse_feed(data, expected_bundle=None):
    require(len(data) < 65536, 'appcast 大小异常')
    try:
        items = ET.fromstring(data).findall('./channel/item')
    except ET.ParseError as exc:
        raise ValueError('appcast.xml 格式无效') from exc
    require(len(items) == 1, '稳定清单应恰好有一个更新版本')
    versions = items[0].findall(NS + 'shortVersionString')
    builds = items[0].findall(NS + 'version')
    require(len(versions) == len(builds) == 1, '清单须记录唯一的产品版本和安装版本')
    version, bundle = versions[0].text, builds[0].text
    sparkle.product_parts(version)
    sparkle.bundle_serial(bundle)
    require(expected_bundle is None or bundle == expected_bundle, '清单 Mac 安装版本与源码不符')
    enc = items[0].findall('enclosure')
    filename = f'GCSA-aegis-{version}-mac-arm64.dmg'
    url = f'https://github.com/{REPO}/releases/download/v{version}/{filename}'
    require(len(enc) == 1 and enc[0].get('url') == url and
            len(base64.b64decode(enc[0].get(NS + 'edSignature', ''), validate=True)) == 64,
            '清单中的安装地址或签名无效')
    size = int(enc[0].get('length', '0'))
    require(0 < size <= MAX_BYTES, '安装包大小不受支持')
    return version, filename, size, bundle


def tagged_release(tag):
    # 按 tag 查询特定草稿在部分 GitHub API 上会返回 404，再从有权访问的发行列表定位。
    release = api('releases/tags/' + tag, optional=True)
    if release is not None:
        return release
    pages = json.loads(command('api', f'repos/{REPO}/releases?per_page=100', '--paginate', '--slurp'))
    matches = [r for page in pages for r in page if r['tag_name'] == tag]
    require(len(matches) <= 1, '同一个标签存在多个发行')
    return matches[0] if matches else None


def ensure_forward(version, bundle, current, current_bundle):
    serial, old_serial = sparkle.bundle_serial(bundle), sparkle.bundle_serial(current_bundle)
    require(version == current or sparkle.product_goes_forward(version, current), '拒绝回退产品版本')
    if version == current:
        require(serial == old_serial, '同一产品版本的 Mac 安装序号必须一致')
    else:
        require(serial > old_serial, '拒绝回退或重用 Mac 安装序号')


def read_channel():
    response = api('contents/appcast.xml?ref=' + BRANCH, optional=True)
    if response is None:
        return None, None
    require(response.get('type') == 'file' and response.get('encoding') == 'base64', '渠道清单不是普通文件')
    return response['sha'], base64.b64decode(response['content'])


def historical_tag_source(tag):
    ref = api('git/ref/tags/' + tag, optional=True)
    obj = (ref or {}).get('object', {})
    sha = obj.get('sha', '')
    require(re.fullmatch('[0-9a-f]{40}', sha), '旧 Mac 发行缺少精确源码标签')
    if obj.get('type') == 'tag':
        annotated = api('git/tags/' + sha)
        require(annotated.get('tag') == tag and annotated.get('sha') == sha, '旧 Mac 发行的注解标签不符')
        obj = annotated.get('object', {})
        sha = obj.get('sha', '')
    require(obj.get('type') == 'commit' and re.fullmatch('[0-9a-f]{40}', sha), '旧 Mac 发行标签未绑定源码')
    return sha


def in_legacy_stable_main(source):
    # 本地 first-parent 历史证明源码身份，无需读取或运行历史脚本。
    history = subprocess.run(['git', '--no-replace-objects', '-c', 'protocol.allow=never',
                              '-C', str(BROWSER.parents[1]), 'rev-list', '--first-parent', LEGACY_STABLE_MAIN],
                             capture_output=True, text=True)
    require(history.returncode == 0, '无法读取旧 stable 主线历史以核实 Mac 安装序号')
    return source in history.stdout.splitlines()


def valid_mac_dmg_asset(asset, tag):
    size, digest = asset.get('size'), asset.get('digest')
    url = f'https://github.com/{REPO}/releases/download/{tag}/{asset["name"]}'
    return (asset.get('state') == 'uploaded' and type(size) is int and 0 < size <= MAX_BYTES and
            asset.get('browser_download_url') == url and isinstance(digest, str) and
            re.fullmatch(r'sha256:[a-f0-9]{64}', digest) is not None)


def historical_mac_bundle(asset, tag, version):
    require(valid_mac_dmg_asset(asset, tag), '旧 Mac 安装包缺少有效的公开地址、大小或摘要')
    source = historical_tag_source(tag)
    serial = source_serial(version, source)
    if serial is None:
        require(in_legacy_stable_main(source), '旧 Mac 发行源码不在已核实的 stable 主线范围，无法确定安装序号')
    return sparkle.bundle_version(version, serial)


def verify_bridge_acceptance(latest, version, dmg, feed, bundle, head):
    require(latest.get('draft') is False and latest.get('prerelease') is False, '桥接包 Latest 必须是正式发行')
    require(isinstance(head, str) and re.fullmatch('[0-9a-f]{40}', head),
            '核对桥接包验收记录需要 macos-stable.yml 的精确 main 提交')
    source = original_source(version, head, require_tag=True)
    serial = source_serial(version, source)
    require(serial is not None and bundle == sparkle.bundle_version(version, serial),
            '桥接包清单的 Mac 安装序号与源码不符')
    files = release_files(latest, version, source, serial)
    size, digest = files[dmg['name']]
    require(dmg['size'] == size and dmg['digest'] == 'sha256:' + digest,
            '桥接包 Mac ARM64 安装包的大小或 SHA-256 摘要与正式验收记录不符')
    require(files['appcast.xml'] == [len(feed), hashlib.sha256(feed).hexdigest()],
            '桥接包清单的大小或 SHA-256 摘要与正式发行记录不符')


def latest_mac_bundle(latest, version, *, bridge_feed=None, head=None):
    tag = latest['tag_name']
    assets = latest.get('assets', [])
    if bridge_feed is not None:
        require(isinstance(assets, list) and all(isinstance(asset, dict) and
                isinstance(asset.get('name'), str) and asset['name'] for asset in assets),
                '桥接包 Latest 的 Mac 资产清单格式不符')
    dmgs = [asset for asset in assets if asset['name'].lower().endswith('.dmg')]
    feeds = [asset for asset in assets if asset['name'].lower().endswith('.xml') and
             re.search(r'appcast|sparkle|(?:macos|mac[-_.]).*feed', asset['name'], re.I)]
    if version is None:
        require(not feeds and not dmgs and not re.match(r'(?:candidate/)?mac(?:os)?(?:-stable)?/', tag, re.I),
                '无法绑定 latest 的旧 Mac 发行来源')
        return None
    arm = f'GCSA-aegis-{version}-mac-arm64.dmg'
    intel = f'GCSA-aegis-{version}-mac-x64.dmg'
    require(all(asset['name'] in (arm, intel) for asset in dmgs), 'latest 包含无法识别的 Mac 安装包')
    matches = [asset for asset in dmgs if asset['name'] == arm]
    require(len(matches) <= 1, 'latest 有多个同名 Mac ARM64 安装包')
    if bridge_feed is not None:
        require(matches and feeds, '桥接包 Latest 缺少 Mac ARM64 安装包或更新清单')
    if feeds:
        require(len(feeds) == 1 and feeds[0]['name'] == 'appcast.xml', 'latest 有多个或无法识别的更新清单')
        appcast = feeds[0]
        if bridge_feed is not None:
            appcast_size = appcast.get('size')
            require(type(appcast_size) is int and appcast_size == len(bridge_feed),
                    '桥接包发行清单与稳定渠道清单的大小不符')
        feed = read_release_feed(appcast)
        actual, _, size, bundle = parse_feed(feed)
        require(actual == version, 'latest 的清单产品版本不符')
        if bridge_feed is not None:
            asset = matches[0]
            require(valid_mac_dmg_asset(asset, tag) and asset['size'] == size,
                    '桥接包 Mac ARM64 安装包的地址、大小、SHA-256 摘要或上传状态不符')
            require(feed == bridge_feed, '桥接包的发行清单与稳定渠道清单不一致')
            verify_bridge_acceptance(latest, version, asset, feed, bundle, head)
        return bundle
    if matches:
        return historical_mac_bundle(matches[0], tag, version)
    return None


def guard_versions(version, bundle, *, head=None):
    sparkle.install_serial(version, sparkle.bundle_serial(bundle))
    old_sha, old_feed = read_channel()
    old_version = None
    if old_feed is not None:
        old_version, _, _, old_bundle = parse_feed(old_feed)
        ensure_forward(version, bundle, old_version, old_bundle)
    latest = api('releases/latest', optional=True)
    previous = None
    previous_bundle = None
    if latest:
        tag = latest['tag_name']
        previous = tag[1:] if re.fullmatch('v' + sparkle.FOUR_PART, tag) else None
        if previous is not None:
            require(version == previous or sparkle.product_goes_forward(version, previous), '拒绝回退产品版本')
        bridge_feed = old_feed if (version == sparkle.FIRST_RESET_PRODUCT and
                                   previous == old_version == sparkle.BRIDGE_PRODUCT) else None
        previous_bundle = latest_mac_bundle(latest, previous, bridge_feed=bridge_feed, head=head)
        if previous_bundle is not None:
            ensure_forward(version, bundle, previous, previous_bundle)
    if version == sparkle.FIRST_RESET_PRODUCT:
        require(old_version in {sparkle.BRIDGE_PRODUCT, version} and previous in {old_version, version} and
                previous is not None and previous_bundle is not None,
                '切换 Mac 产品版本前需要桥接包成为 Latest 并发布稳定更新清单')
    elif sparkle.reset_train(sparkle.product_parts(version)):
        require(any(candidate and sparkle.reset_train(sparkle.product_parts(candidate))
                    for candidate in (old_version, previous if previous_bundle is not None else None)),
                '切换 Mac 产品版本前需要桥接包成为 Latest 并发布稳定更新清单')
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
    assets = release.get('assets')
    require(isinstance(assets, list) and all(isinstance(asset, dict) for asset in assets), '发行资产清单格式不符')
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


def clear_interrupted_uploads(release, files):
    # GitHub 在 502 或连接中断后可能保留空 starter；CLI 重传会因重名返回 422。
    if not release['draft']:
        return release
    endpoint = 'releases/' + str(release['id'])
    for entry in release['assets']:
        if entry.get('state') != 'starter':
            continue
        fresh = api(endpoint)
        require(fresh['draft'] is True and fresh['id'] == release['id'] and fresh['body'] == release['body'] and
                fresh['tag_name'] == release['tag_name'], '草稿身份发生变化')
        same = [a for a in fresh['assets'] if a.get('name') == entry.get('name')]
        require(len(same) == 1 and entry['name'] in files and same[0] == entry and
                type(entry.get('id')) is int and entry['id'] > 0 and entry.get('size') == 0 and not entry.get('digest'),
                '未完成的上传不符合可恢复条件')
        api('releases/assets/' + str(entry['id']), 'DELETE')
        release = api(endpoint)
    return release


def accepted_metadata(directory, version, source, serial=None):
    acceptance = runpy.run_path(str(Path(__file__).with_name('macos-stable-acceptance.py')))
    return acceptance['accepted_metadata'](directory, version, source, serial)


def verify_acceptance(record, version, source, dmg_sha, serial=None):
    require(isinstance(record, dict) and record.get('schema') == 'aegis-macos-stable-acceptance-v1' and
            record.get('source') == source and record.get('version') == version and
            record.get('dmgSha256') == dmg_sha and
            all(isinstance(record.get(key), str) and re.fullmatch('[a-f0-9]{64}', record[key])
                for key in ('dmgSha256', 'nativeSha256', 'smokeSha256')),
            '正式验收资料缺失，或与源码、版本、磁盘映像摘要不符')
    if serial is not None or 'bundleVersion' in record:
        require(record.get('bundleVersion') == sparkle.bundle_version(version, serial),
                '正式验收资料的 Mac 安装版本与源码不符')


def release_files(release, version, source, serial=None):
    prefix = 'GCSA Aegis macOS arm64\n\n'
    body = release.get('body')
    require(isinstance(body, str) and body.startswith(prefix), '缺少正式发行记录')
    meta = json.loads(body[len(prefix):])
    require(isinstance(meta, dict) and meta.get('source') == source, '已发布版本来源不一致')
    filename = f'GCSA-aegis-{version}-mac-arm64.dmg'
    files = meta.get('assets')
    require(isinstance(files, dict) and set(files) == {'appcast.xml', filename}, '发行资产清单不完整')
    for row in files.values():
        require(isinstance(row, list) and len(row) == 2 and type(row[0]) is int and 0 < row[0] <= MAX_BYTES and
                isinstance(row[1], str) and re.fullmatch('[a-f0-9]{64}', row[1]), '发行资产大小或摘要无效')
    verify_acceptance(meta.get('acceptance'), version, source, files[filename][1], serial)
    return files


def validated_files(directory, version, source, serial):
    filename = f'GCSA-aegis-{version}-mac-arm64.dmg'
    for name in (filename, 'appcast.xml', 'sparkle-seal.json', 'native.json', 'smoke.json'):
        path = directory / name
        require(path.is_file() and not path.is_symlink(), 'Mac 受验收件缺失或类型错误：' + name)
    feed_file = directory / 'appcast.xml'
    with feed_file.open('rb') as stream:
        feed = stream.read(65536)
    actual, _, size, _ = parse_feed(feed, sparkle.bundle_version(version, serial))
    dmg = directory / filename
    require(actual == version and dmg.stat().st_size == size, '安装包与清单不匹配')
    files = {filename: [size, digest_file(dmg)], 'appcast.xml': [len(feed), hashlib.sha256(feed).hexdigest()]}
    require(json.loads((directory / 'sparkle-seal.json').read_text()) ==
            {'schema': 'aegis-sparkle-seal-v1', 'source': source, 'version': version,
             'dmgSha256': files[filename][1], 'appcastSha256': files['appcast.xml'][1]},
            '已验签的更新清单或磁盘映像与本次发行不一致')
    acceptance = accepted_metadata(directory, version, source, serial)
    verify_acceptance(acceptance, version, source, files[filename][1], serial)
    return files, acceptance, feed


def upload_files(version, sha, directory, serial=None, *, head=None):
    tag = 'v' + version
    files, acceptance, feed = validated_files(directory, version, sha, serial)
    # 元数据在创建草稿时就绑定原始签名产物，失败重跑复用同一 Actions artifact。
    body = 'GCSA Aegis macOS arm64\n\n' + json.dumps({'source': sha, 'assets': files, 'acceptance': acceptance}, sort_keys=True)
    channel_preflight(version, feed, head=head)
    check_ref(tag, sha, create=True)
    release = tagged_release(tag)
    if not release:
        release = api('releases', 'POST', {'tag_name': tag, 'target_commitish': sha, 'name': 'GCSA Aegis ' + version,
                      'body': body, 'draft': True, 'prerelease': False, 'make_latest': 'false'})
    endpoint = 'releases/' + str(release['id'])
    require(release['body'] == body and release['tag_name'] == tag and release['prerelease'] is False,
            '发行已被其他产物占用；请重跑原工作流失败的发布任务')
    release = clear_interrupted_uploads(release, files)
    seen = inventory(release, files, not release['draft'])
    if release['draft']:
        for name in files.keys() - seen:
            command('release', 'upload', tag, str(directory / name), '--repo', REPO)
        release = api(endpoint)
        require(release['draft'] and release['body'] == body, '签名发行草稿发生变化')
        inventory(release, files, True)
        channel_preflight(version, feed, head=head)
        require(check_ref(tag, sha), '提交发行前源码标签消失')
        api(endpoint, 'PATCH', {'draft': False, 'prerelease': False, 'make_latest': 'true'})
    inventory(api(endpoint), files, True)


def sync_published(version, sha, serial=None, *, head=None):
    tag = 'v' + version
    require(check_ref(tag, sha), '缺少正式源码标签')
    release = tagged_release(tag)
    require(release and release['draft'] is False and release['prerelease'] is False and
            release['tag_name'] == tag, '缺少正式发行')
    files = release_files(release, version, sha, serial)
    inventory(release, files, True)
    return sync_release_channel(release, files, version, sha, serial, make_latest=True, head=head)


def channel_preflight(version, feed, *, head=None):
    actual, _, _, bundle = parse_feed(feed)
    require(actual == version, '发布的产品版本与清单不符')
    old_sha, old_feed = guard_versions(version, bundle, head=head)
    if old_feed is not None and old_feed != feed:
        require(parse_feed(old_feed)[0] != version, '拒绝覆盖同版本但内容不同的更新清单')
    return old_sha, old_feed


def read_release_feed(asset):
    data = command('api', '-H', 'Accept: application/octet-stream', f'repos/{REPO}/releases/assets/{asset["id"]}')
    require(len(data) < 65536 and asset.get('digest') == 'sha256:' + hashlib.sha256(data).hexdigest(),
            '公开清单与发行摘要不符')
    return data


def sync_release_channel(release, files, version, sha, serial=None, *, make_latest=False, head=None):
    """用公开资产中的原始签名清单推进渠道，重试时复用同一发行。"""
    asset = next(a for a in release['assets'] if a['name'] == 'appcast.xml')
    feed = read_release_feed(asset)
    actual, filename, size, _ = parse_feed(feed, sparkle.bundle_version(version, serial))
    require(actual == version and filename in files and size == files[filename][0] and
            hashlib.sha256(feed).hexdigest() == files['appcast.xml'][1],
            '公开清单与发行资产不符')
    old_sha, old_feed = channel_preflight(version, feed, head=head)
    latest = api('releases/latest', optional=True)
    if make_latest and (latest is None or latest['id'] != release['id']):
        api('releases/' + str(release['id']), 'PATCH', {'make_latest': 'true'})
    require(api('releases/latest')['id'] == release['id'], '旧版客户端的 latest 回读失败')
    if old_feed != feed:
        if not api('git/ref/heads/' + BRANCH, optional=True):
            api('git/refs', 'POST', {'ref': 'refs/heads/' + BRANCH, 'sha': sha})
        payload = {'message': '发布 macOS ' + version, 'branch': BRANCH,
                   'content': base64.b64encode(feed).decode()}
        if old_sha:
            payload['sha'] = old_sha
        api('contents/appcast.xml', 'PUT', payload)
    require(read_channel()[1] == feed, 'macOS 更新源回读失败')
    return feed, files


def verify_public_channel(expected, files, read=urllib.request.urlopen, pause=time.sleep, *, release_id=None):
    # 验证旧客户端和新版 Sparkle 的实际匿名入口；原始内容 CDN 可以短暂保留旧缓存。
    feed_url = f'https://raw.githubusercontent.com/{REPO}/{BRANCH}/appcast.xml'
    latest_url = f'https://api.github.com/repos/{REPO}/releases/latest'
    version, _, _, _ = parse_feed(expected)
    for attempt in range(16):
        try:
            with read(feed_url, timeout=20) as response:
                body = response.read(65536)
            with read(latest_url, timeout=20) as response:
                latest = json.loads(response.read(2 * 1024 * 1024))
            require(body == expected, '匿名渠道清单仍与签名副本不同')
            require(isinstance(latest, dict) and latest.get('tag_name') == 'v' + version and
                    latest.get('draft') is False and latest.get('prerelease') is False, '匿名 latest 版本不符')
            # 与签名产物的完整清单对照。348 在下载前还要求安装包有精确的固定 URL。
            inventory(latest, files, True)
            if release_id is not None:
                require(latest.get('id') == release_id, '匿名 latest 发行身份不符')
                page = f'https://github.com/{REPO}/releases/tag/v{version}'
                with read(page, timeout=20) as response:
                    require(response.status == 200 and response.geturl() == page, '公开发行页面回读失败')
            return
        except (OSError, ValueError) as error:
            if attempt == 15:
                raise ValueError('公开更新源仍未返回本次正式资产，请重试原发布任务') from error
            pause(25)


def original_source(version, head, untagged_source=None, *, require_tag=False):
    ref = api('git/ref/tags/v' + version, optional=True)
    if ref is None:
        require(not require_tag, '缺少正式源码标签')
        if untagged_source and untagged_source != head:
            serial = source_serial(version, head)
            require(untagged_source in main_release_history(head, version, serial), '原始验收源码不在本版本的主线历史')
            return untagged_source
        return head
    obj = ref.get('object', {})
    source = obj.get('sha', '')
    require(obj.get('type') == 'commit' and re.fullmatch('[0-9a-f]{40}', source), '正式源码标签异常')
    if source == head:
        return head
    comparison = api(f'compare/{source}...{head}')
    require(comparison.get('status') == 'ahead' and comparison.get('merge_base_commit', {}).get('sha') == source,
            '原始发行提交不在当前主线')
    return source


def source_serial(version, source, read=None):
    require(re.fullmatch('[0-9a-f]{40}', source), '发行源码需要精确提交')
    row = (read or api)(f'contents/{HEADER}?ref={source}')
    require(isinstance(row, dict) and row.get('type') == 'file' and row.get('encoding') == 'base64',
            '无法读取发行源码版本头')
    product, serial = sparkle.read_product(base64.b64decode(row['content']).decode())
    require(product == version, '原始发行提交产品版本不匹配')
    return serial


def main_release_history(head, version, serial):
    """核对主线前一版，并返回本版本期间的精确提交（从旧到新）。"""
    require(re.fullmatch('[0-9a-f]{40}', head), '缺少精确主线提交')

    def git(*args):
        return subprocess.check_output(['git', '-C', str(BROWSER.parents[1]), *args], text=True).strip()

    require(git('rev-parse', '--is-shallow-repository') == 'false', '需要完整主线历史核对 Mac 安装序号')
    bundle = sparkle.bundle_version(version, serial)
    require(sparkle.read_product(git('show', f'{head}:{HEADER}')) == (version, serial), '主线版本与精确源码不符')
    start = head
    for change in git('log', '--first-parent', '--format=%H', head, '--', HEADER).splitlines():
        old, old_serial = sparkle.read_product(git('show', f'{change}:{HEADER}'))
        old_bundle = sparkle.bundle_version(old, old_serial)
        if (old, old_bundle) == (version, bundle):
            start = change
            continue
        ensure_forward(version, bundle, old, old_bundle)
        product, last = sparkle.product_parts(version), sparkle.product_parts(old)
        if product[:3] != last[:3] and product[-1] != 1:
            require(in_legacy_stable_main(start), '新产品系列首个构建号必须是 1')
        break
    return [start, *git('rev-list', '--first-parent', '--reverse', f'{start}..{head}').splitlines()]


def reusable_artifact(source, required=True):
    # 只复用同次 attempt 中通过原生测试和最终 DMG 启动验收的官方归档。
    result = api(f'actions/workflows/macos-stable.yml/runs?branch=main&head_sha={source}&per_page=100')
    seen_archive = False
    for run in sorted(result['workflow_runs'], key=lambda row: row['id']):
        if (run.get('head_sha') != source or run.get('head_branch') != 'main' or
                run.get('path') != '.github/workflows/macos-stable.yml' or
                run.get('event') not in ('push', 'workflow_dispatch') or
                run.get('head_repository', {}).get('full_name') != REPO):
            continue
        run_id = run['id']
        rows = api(f'actions/runs/{run_id}/artifacts?per_page=100')['artifacts']
        if not required and run.get('status') == 'completed' and not seen_archive:
            # 归档过期删除后，成功的验收作业仍能证明该提交已经完成编译。
            past_jobs = api(f'actions/runs/{run_id}/jobs?filter=all&per_page=100')['jobs']
            seen_archive = any(j.get('name') == 'acceptance' and j.get('head_sha') == source
                               and j.get('conclusion') == 'success' and j.get('labels') == ['macos-15']
                               for j in past_jobs)
        for artifact in rows:
            name = re.fullmatch(f'macos-validated-stable-{run_id}-([1-9][0-9]*)', artifact.get('name', ''))
            if name:
                seen_archive = True
            if not name or artifact.get('expired') is not False or not re.fullmatch(r'sha256:[a-f0-9]{64}', artifact.get('digest') or ''):
                continue
            attempt = int(name[1])
            jobs = api(f'actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100')['jobs']
            accepted = [j for j in jobs if j.get('name') == 'acceptance' and j.get('head_sha') == source and
                        j.get('conclusion') == 'success' and j.get('labels') == ['macos-15']]
            if len(accepted) == 1:
                job = accepted[0]
                # GitHub 的 artifact API 提供 run 身份和生成时间，核对同一次验收的执行窗口。
                recorded = [artifact.get('created_at'), job.get('started_at'), job.get('completed_at')]
                if all(isinstance(value, str) for value in recorded):
                    created, start, end = [datetime.fromisoformat(value.replace('Z', '+00:00')) for value in recorded]
                    if start <= created <= end:
                        return run_id, artifact['id']
    if required or seen_archive:
        raise ValueError('已分配此版本但缺少可核实的原始验收资产，请重跑原工作流的失败作业')
    return None


def plan_release(version, head, stage_only=False):
    source = original_source(version, head)
    serial = source_serial(version, source)
    guard_versions(version, sparkle.bundle_version(version, serial), head=head)
    tag = 'v' + version
    release = tagged_release(tag)
    ref = check_ref(tag, source)
    if release:
        require(ref, '已有发行缺少源码标签')
    if release and not stage_only:
        files = release_files(release, version, source, serial)
        if not release['draft']:
            inventory(release, files, True)
            return {'mode': 'recover', 'source': source}
    sources = [source] if ref else main_release_history(head, version, serial)
    untagged_stage = stage_only and not ref
    if untagged_stage:
        sources = [head, *sources[:-1]]
    for accepted_source in sources:
        archive = reusable_artifact(accepted_source, required=bool(ref))
        if archive:
            require(not untagged_stage or accepted_source == head,
                    f'联合首发要求当前 main（{head}）的验收归档。本版本已在 {accepted_source} 验收。'
                    '可用 macOS-only 发布复用原归档，或分配新的产品版本和 Mac 安装序号后重跑 stage。')
            run_id, artifact_id = archive
            return {'mode': 'reuse', 'source': accepted_source, 'signed_run': run_id, 'signed_artifact': artifact_id}
    return {'mode': 'build', 'source': source}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['plan', 'plan-stage', 'publish', 'recover'])
    parser.add_argument('--version', required=True)
    parser.add_argument('--directory', type=Path)
    parser.add_argument('--expected-source')
    args = parser.parse_args()
    version = args.version
    sparkle.require_stable_product(version)
    head = os.environ['GITHUB_SHA']
    require(re.fullmatch('[0-9a-f]{40}', head) and os.environ.get('GITHUB_REPOSITORY') == REPO and
            os.environ.get('GITHUB_REF') == 'refs/heads/main' and os.environ.get('GITHUB_REF_PROTECTED') == 'true',
            '稳定发布只允许受保护的上游 main')
    if args.operation in ('plan', 'plan-stage'):
        values = plan_release(version, head, stage_only=args.operation == 'plan-stage')
        with open(os.environ['GITHUB_OUTPUT'], 'a') as stream:
            for key, value in values.items():
                stream.write(f'{key}={value}\n')
        if args.operation == 'plan-stage' and 'signed_artifact' in values and os.environ.get('GITHUB_STEP_SUMMARY'):
            with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
                summary.write(f"已验收的 macOS 归档来自运行 {values['signed_run']}，资产编号 {values['signed_artifact']}。\n")
        return
    require(args.expected_source and re.fullmatch('[0-9a-f]{40}', args.expected_source), '缺少计划选定的精确源码')
    sha = original_source(version, head, args.expected_source if args.operation == 'publish' else None)
    require(sha == args.expected_source, '计划后源码标签身份发生变化')
    serial = source_serial(version, sha)
    if args.operation == 'publish':
        upload_files(version, sha, args.directory, serial, head=head)
    verify_public_channel(*sync_published(version, sha, serial, head=head))


if __name__ == '__main__':
    main()
