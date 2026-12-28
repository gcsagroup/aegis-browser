"""Prepare the connection-only node list for an externally distributed Beta."""
import base64
import json
from urllib.parse import parse_qs, urlsplit

from private_alpha_nodes import MAX_NODES, MAX_RESOURCE_BYTES, distinct_json_fields, validated_route

RESOURCE = 'AegisExternalBetaNodes.sealed'
INTERNAL_RESOURCE = 'AegisInternalBetaNodes.sealed'
ALPHA_PRESET_RESOURCE = 'AegisInternalAlphaNodes.sealed'
LEGACY_RESOURCE = 'AegisExternalBetaNodes.json'
HEADER = b'Aegis iOS Beta distribution\x00v1\x00'
INTERNAL_HEADER = b'Aegis iOS internal Beta distribution\x00v1\x00'
UNKNOWN_QUOTA_HEADER = b'Aegis iOS internal Beta unknown quota\x00v1\x00'
READY_HEADER = b'Aegis iOS internal Beta preset nodes\x00v1\x00'
# 32-byte release ID or preset key, 12-byte AES-GCM nonce and 16-byte authentication tag.
OVERHEAD = len(HEADER) + 32 + 12 + 16
MAX_SEALED_BYTES = OVERHEAD + MAX_RESOURCE_BYTES
MAX_INTERNAL_BYTES = 150_000 + max(map(len, (INTERNAL_HEADER, UNKNOWN_QUOTA_HEADER, READY_HEADER))) + 60
MAX_READY_BYTES = len(READY_HEADER) + 60 + 150_000
MAX_EXTERNAL_BYTES = max(MAX_SEALED_BYTES, MAX_READY_BYTES)
PRIVATE_RESOURCES = {'AegisPrivateTestNode.vless', 'AegisPrivateTestSubscription.json',
                     'AegisPrivateBetaTestNodes.json', 'AegisAlphaTestNodes.json'}


def connection_uri(uri):
    _, route = validated_route(uri)
    clean = uri.partition('#')[0]
    scheme, payload = clean.split('://', 1)
    if scheme.lower() == 'vmess':
        data = json.loads(base64.b64decode(payload + '=' * (-len(payload) % 4), altchars=b'-_', validate=True),
                          object_pairs_hook=distinct_json_fields)
        data.pop('ps', None)
        encoded = json.dumps(data, separators=(',', ':'), sort_keys=True).encode()
        clean = 'vmess://' + base64.b64encode(encoded).decode()
    if validated_route(clean)[1] != route:
        raise ValueError('Removing display metadata changed the connection')
    return clean, route


def canonicalize(raw):
    if not 0 < len(raw) <= MAX_RESOURCE_BYTES:
        raise ValueError('Invalid external Beta catalogue size')
    rows = json.loads(raw, object_pairs_hook=distinct_json_fields)
    if not isinstance(rows, list) or not 1 <= len(rows) <= MAX_NODES:
        raise ValueError('Expected a bounded list of external Beta nodes')
    nodes, routes = [], set()
    for row in rows:
        if not isinstance(row, dict) or set(row) not in ({'uri'}, {'uri', 'quotaBytes'}):
            raise ValueError('Unexpected external node field')
        clean, route = connection_uri(row['uri'])
        if route in routes:
            raise ValueError('Duplicate external Beta node')
        routes.add(route)
        node = {'uri': clean}
        if 'quotaBytes' in row:
            quota = row['quotaBytes']
            if type(quota) is not int or not 0 < quota <= 2**63 - 1:
                raise ValueError('Invalid node quota')
            node['quotaBytes'] = quota
        nodes.append(node)
    return json.dumps(nodes, separators=(',', ':'), ensure_ascii=False).encode()


def rotate_test_default(raw):
    """Replace the old default with the unique test-host VLESS TCP/REALITY Vision route."""
    rows = json.loads(canonicalize(raw))

    def vision_address(row):
        components = urlsplit(row['uri'])
        query = parse_qs(components.query)
        if (components.scheme.lower() == 'vless' and query.get('type') == ['tcp']
                and query.get('security') == ['reality'] and query.get('flow') == ['xtls-rprx-vision']):
            return components.hostname
        return None

    if not vision_address(rows[0]):
        raise ValueError('Unexpected default route protocol')
    matches = [index for index, row in enumerate(rows)
               if (vision_address(row) or '').startswith('test.')]
    if len(matches) != 1:
        raise ValueError('Expected exactly one matching test-host route')
    index = matches[0]
    if index:
        # Keep the replacement's own allowance and the order of the remaining routes.
        rows = [rows[index], *rows[1:index], *rows[index + 1:]]
    return canonicalize(json.dumps(rows).encode())


def envelope(data, internal=False):
    headers = (INTERNAL_HEADER, UNKNOWN_QUOTA_HEADER, READY_HEADER) if internal else (HEADER, READY_HEADER)
    header = next((candidate for candidate in headers if data.startswith(candidate)), None)
    maximum = (MAX_READY_BYTES if header == READY_HEADER
               else MAX_INTERNAL_BYTES if internal else MAX_SEALED_BYTES)
    if header is None or not len(header) + 60 < len(data) <= maximum:
        raise ValueError('Expected a sealed catalogue for this Beta audience')
    return data


def preset_envelope(data):
    if not len(READY_HEADER) + 60 < len(data) <= MAX_READY_BYTES or not data.startswith(READY_HEADER):
        raise ValueError('Expected the signed-package test catalogue format')
    return data


def verify_archive(archive, root, external, *, internal=False):
    names = archive.namelist()
    def basename(member):
        return member.replace('\\', '/').rstrip('/').rsplit('/', 1)[-1].casefold()

    if any(basename(n) == LEGACY_RESOURCE.casefold() for n in names):
        raise ValueError('Unencrypted external Beta catalogue in the archive')
    if external and internal:
        raise ValueError('Conflicting Beta audiences')
    wanted = INTERNAL_RESOURCE if internal else RESOURCE
    found = [n for n in names if basename(n) in (RESOURCE.casefold(), INTERNAL_RESOURCE.casefold())]
    if found != ([root + wanted] if external or internal else []):
        raise ValueError('Unexpected sealed Beta node catalogue placement')
    if external or internal:
        forbidden = {name.casefold() for name in PRIVATE_RESOURCES}
        if any(basename(n) in forbidden for n in names):
            raise ValueError('Beta archive contains a plaintext private resource')
        if archive.getinfo(found[0]).file_size > (MAX_INTERNAL_BYTES if internal else MAX_EXTERNAL_BYTES):
            raise ValueError('Sealed Beta catalogue too large')
        return envelope(archive.read(found[0]), internal)
