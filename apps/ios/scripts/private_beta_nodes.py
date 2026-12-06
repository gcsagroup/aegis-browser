"""Install the internal Beta node catalogue, anchored to the signed 3X-UI subscription."""

import json
import os
from pathlib import Path
import sys

from private_alpha_nodes import (MAX_NODES, MAX_RESOURCE_BYTES, distinct_json_fields,
                                 read_private, validated_route)

MAX_INPUT_BYTES = 6 * MAX_RESOURCE_BYTES


def canonicalize(raw, anchor):
    if not 0 < len(raw) <= MAX_INPUT_BYTES:
        raise ValueError('Invalid private Beta catalogue size')
    rows = json.loads(raw, object_pairs_hook=distinct_json_fields)
    if not isinstance(rows, list) or not 1 <= len(rows) <= MAX_NODES:
        raise ValueError('Expected a nonempty bounded Beta catalogue')
    _, anchor_route = validated_route(anchor.strip(), anchor=True)
    routes = set()
    result = []
    for row in rows:
        if (not isinstance(row, dict) or row.keys() != {'source', 'uri'}
                or row['source'] not in ('3x-ui', 'downloads') or not isinstance(row['uri'], str)):
            raise ValueError('Invalid private Beta catalogue entry')
        _, route = validated_route(row['uri'])
        if not routes and (row['source'] != '3x-ui' or route != anchor_route):
            raise ValueError('The first Beta route must be the signed quota anchor')
        if route in routes:
            raise ValueError('Duplicate private Beta route')
        routes.add(route)
        result.append({'source': row['source'], 'uri': row['uri']})
    output = json.dumps(result, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if len(output) > MAX_RESOURCE_BYTES:
        raise ValueError('Private Beta catalogue exceeds the app limit')
    return output


def install_sealed_inputs(environment):
    import external_beta_nodes

    # Remove resources left in a reused product directory, including the two
    # legacy plaintext names.
    for index in range(5):
        if path := environment.get(f'SCRIPT_OUTPUT_FILE_{index}'):
            Path(path).unlink(missing_ok=True)
    if environment['SCRIPT_INPUT_FILE_2'] != '/dev/null':
        raise ValueError('Beta catalogues must be encrypted')
    internal = environment.get('SCRIPT_INPUT_FILE_7', '/dev/null')
    external = environment.get('SCRIPT_INPUT_FILE_6', '/dev/null')
    alpha = environment.get('SCRIPT_INPUT_FILE_8', '/dev/null')
    if alpha != '/dev/null':
        if (environment.get('AEGIS_ACCESS_RELEASE_CHANNEL') != 'alpha'
                or environment.get('PRODUCT_BUNDLE_IDENTIFIER') != 'com.gcsa.aegis'
                or internal != '/dev/null' or external != '/dev/null'
                or environment.get('SCRIPT_INPUT_FILE_9', '/dev/null') != '/dev/null'
                or any(environment[f'SCRIPT_INPUT_FILE_{index}'] != '/dev/null' for index in (3, 4))):
            raise ValueError('Invalid signed Alpha test configuration')
        data = external_beta_nodes.preset_envelope(read_private(alpha, external_beta_nodes.MAX_READY_BYTES))
        Path(environment['SCRIPT_OUTPUT_FILE_4']).write_bytes(data)
        return
    if internal == external == '/dev/null':
        return
    if (environment.get('AEGIS_ACCESS_RELEASE_CHANNEL') != 'beta'
            or (internal != '/dev/null' and external != '/dev/null')
            or any(environment[f'SCRIPT_INPUT_FILE_{index}'] != '/dev/null' for index in (3, 4))):
        raise ValueError('Invalid sealed Beta configuration')
    is_internal = internal != '/dev/null'
    maximum = external_beta_nodes.MAX_INTERNAL_BYTES if is_internal else external_beta_nodes.MAX_EXTERNAL_BYTES
    data = read_private(internal if is_internal else external, maximum)
    output = Path(environment['SCRIPT_OUTPUT_FILE_3' if is_internal else 'SCRIPT_OUTPUT_FILE_1'])
    output.write_bytes(external_beta_nodes.envelope(data, internal=is_internal))


if __name__ == '__main__':
    try:
        install_sealed_inputs(os.environ)
    except (KeyError, OSError, ValueError, TypeError, RecursionError):
        sys.exit('Cannot package the private Beta catalogue. Check the channel and private inputs.')
