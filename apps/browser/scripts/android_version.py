"""Android 12 系列起保留四段版本，供已安装的更新器直接校验。"""
import json
from pathlib import Path
import re


CODE_BASE = 2_008_000_000
PRODUCT_PATTERN = r'(1[2-9]|[2-9][0-9])\.([0-9])\.([0-9])\.([1-9][0-9]{0,3})'


def coordinates(product):
    match = re.fullmatch(PRODUCT_PATTERN, product) if isinstance(product, str) else None
    if not match:
        raise ValueError('Android product version exceeds the versionCode allocation')
    major, minor, patch, build = map(int, match.groups())
    # 末四位兼容既有回执，版本每前进一步都能将构建号重置为 1。
    code = CODE_BASE + (major - 12) * 1_000_000 + minor * 100_000 + patch * 10_000 + build
    return product, code


def read_product(browser):
    path = Path(browser) / 'args/android-delivery-version.json'
    metadata = json.loads(path.read_text())
    if not isinstance(metadata, dict) or set(metadata) != {'productVersion'}:
        raise ValueError('Expected productVersion in android-delivery-version.json')
    product = metadata['productVersion']
    coordinates(product)
    return product


def product_from_coordinates(version, code):
    try:
        return version if str(coordinates(version)[1]) == str(code) else None
    except (TypeError, ValueError):
        return None
