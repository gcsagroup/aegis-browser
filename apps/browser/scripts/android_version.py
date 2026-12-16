import json
from pathlib import Path
import re


CODE_BASE = 2_007_000_000
PRODUCT_PATTERN = r'(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){3}'


def coordinates(product):
    if not isinstance(product, str) or len(product) > 11 or not re.fullmatch(PRODUCT_PATTERN, product):
        raise ValueError('Expected a four-part Android product version')
    major, minor, patch, build = map(int, product.split('.'))
    if not (major <= 8 and minor <= 99 and patch <= 99 and 1 <= build <= 999):
        raise ValueError('Android product version exceeds the versionCode allocation')
    code = CODE_BASE + major * 10_000_000 + minor * 100_000 + patch * 1000 + build
    return f'{major}.{minor}.{patch}', code


def read_product(browser):
    path = Path(browser) / 'args/android-delivery-version.json'
    metadata = json.loads(path.read_text())
    if not isinstance(metadata, dict) or set(metadata) != {'productVersion'}:
        raise ValueError('Expected productVersion in android-delivery-version.json')
    product = metadata['productVersion']
    coordinates(product)
    return product


def product_from_coordinates(version, code):
    if len(version.split('.')) != 3:
        return None
    product = f'{version}.{int(code) % 1000}'
    try:
        return product if coordinates(product) == (version, int(code)) else None
    except ValueError:
        return None
