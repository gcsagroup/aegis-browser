"""Freeze only the verified Windows runtime from the accepted #401 payload."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile
import zipfile

INVENTORY = '7bf9278bfc40fb730e0ffaa074b3798a0f65b4fea0a78b149f5496afefe4c04e'


def freeze(payload, inventory, output):
    files = {k: v for k, v in json.loads(inventory.read_text()).items()
             if k.startswith(('assistant/', 'tools/', 'services/'))
             or k == 'deployment.template.json'}
    canonical = json.dumps(files, sort_keys=True, separators=(',', ':')).encode()
    if hashlib.sha256(canonical).hexdigest() != INVENTORY:
        raise ValueError('Incorrect assistant inventory. Expected #401 / 405.')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        temp = Path(tmp) / output.name
        with zipfile.ZipFile(temp, 'x') as package:
            for name, expected in sorted(files.items()):
                data = (payload / name).read_bytes()
                if hashlib.sha256(data).hexdigest() != expected:
                    raise ValueError(f'Incorrect assistant file: {name}')
                item = zipfile.ZipInfo(name)
                item.create_system = 0
                package.writestr(item, data)
        temp.replace(output)
    print(output, len(files), output.stat().st_size)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('payload', type=Path)
    parser.add_argument('inventory', type=Path)
    parser.add_argument('--output', type=Path, default=Path(os.environ['LOCALAPPDATA'])
                        / 'AegisBuild' / 'assistant-401-x64.zip')
    args = parser.parse_args()
    freeze(args.payload, args.inventory, args.output)
