"""正式归档只接受 iOS 能直接使用的生产 HTTPS 来源。"""
import argparse
import os
from pathlib import Path
import plistlib
import re


def production_portal(environment):
    value = environment.get('AEGIS_LINK_PRODUCTION_PORTAL', '')
    # 与 LinkBookmarkPortal.portal 一致，要求小写域名、规范端口且没有路径。
    match = re.fullmatch(r'https://((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})(?::([1-9][0-9]{0,4}))?', value)
    if (not match or len(match[1]) > 253 or int(match[2] or 443) > 65535
            or match[1].endswith(('.localhost', '.local', '.test', '.invalid', '.example'))):
        raise ValueError('请将 AEGIS_LINK_PRODUCTION_PORTAL 配置为正式 HTTPS 域名来源，不能包含路径或凭据')
    return value


def verify_archive(archive, expected):
    path = archive / 'Products/Applications/Aegis.app/Info.plist'
    with path.open('rb') as stream:
        info = plistlib.load(stream)
    if info.get('AegisLinkPortal') != expected:
        raise ValueError('归档内的 AegisLinkPortal 与正式门户配置不一致')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path)
    args = parser.parse_args()
    portal = production_portal(os.environ)
    if args.archive:
        verify_archive(args.archive, portal)
