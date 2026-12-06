"""Stage protected Beta inputs and require their exact presence in the exported IPA."""
import argparse
import base64
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import re
# Runs only this checked-in helper with the current Python interpreter and fixed argv.
import subprocess  # nosec B404
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

QUOTA_TIMEOUT_SECONDS = 20
SHARED_PRESETS_FILE = 'test-presets.sealed'
SHARED_PRESETS_PIN = Path(__file__).with_name('ios-test-presets.sha256')
IOS_SCRIPTS = Path(__file__).resolve().parents[2] / 'apps/ios/scripts'
sys.path.insert(0, str(IOS_SCRIPTS))
import private_beta_nodes as catalogue
import external_beta_nodes
import private_test_subscription


def run_live_quota(configuration):
    # A separate process bounds DNS, TLS, response headers and slow-drip bodies together.
    # Values travel only over stdin; child output and exception details remain private.
    try:
        subprocess.run(  # nosec B603
            [sys.executable, str(Path(__file__).resolve()), 'quota'],
            input=json.dumps(configuration).encode(), stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, timeout=QUOTA_TIMEOUT_SECONDS, check=True, env={})
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
        raise ValueError('Live quota verification failed') from None


def unique_object(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError('Duplicate quota field')
        value[key] = item
    return value


def invalid_constant(_value):
    raise ValueError('Nonstandard JSON constant')


def module(name):
    path = IOS_SCRIPTS / (name + '.py')
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError('Quota redirects are not allowed')


def check_live_quota(configuration):
    url = configuration['subscriptionInfoURL']
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != 'https':
        raise ValueError('Quota requires HTTPS')
    # Default HTTPSHandler verifies certificates; never follow a redirect with a private URL.
    opener = urllib.request.build_opener(NoRedirect())
    # Match AccessSubscriptionClient's request headers, including the product user agent.
    request = urllib.request.Request(url, headers={
        'Accept': 'application/json', 'User-Agent': 'Aegis-Alpha/1.0'})
    with opener.open(request, timeout=20) as response:
        if (response.status != 200 or response.geturl() != url
                or response.headers.get_content_type() != 'application/json'):
            raise ValueError('Invalid quota response')
        # Require explicit framing: http.client accepts a truncated chunk trailer as EOF.
        lengths = response.headers.get_all('Content-Length', [])
        if len(lengths) != 1 or response.headers.get('Transfer-Encoding') is not None:
            raise ValueError('Quota requires one explicit response length')
        value = lengths[0].strip()
        if not value.isascii() or not value.isdecimal() or len(value) > 5:
            raise ValueError('Invalid quota response length')
        length = int(value)
        if length > 65536:
            raise ValueError('Invalid quota response framing')
        raw = response.read(65537)
    if len(raw) != length:
        raise ValueError('Incomplete quota response')
    usage = json.loads(raw, object_pairs_hook=unique_object, parse_constant=invalid_constant)
    if not isinstance(usage, dict):
        raise ValueError('Invalid quota payload')
    maximum = (1 << 64) - 1
    for key in ('uploadByte', 'downloadByte', 'totalByte', 'expire'):
        if type(usage[key]) is not int or not 0 <= usage[key] <= maximum:
            raise ValueError('Invalid quota number')
    used = usage['uploadByte'] + usage['downloadByte']
    if (usage['sId'] != urllib.parse.unquote(parts.path.rsplit('/', 1)[-1])
            or usage['emails'] != [configuration['allowedTestClient']]
            or usage['totalByte'] != configuration['expectedQuotaBytes']
            or usage['enabled'] is not True or used >= usage['totalByte']
            or usage['expire'] > 253_402_300_799
            or (usage['expire'] != 0 and usage['expire'] <= time.time())):
        raise ValueError('Quota identity, availability or allowance mismatch')


def private_input_root():
    return Path.home() / '.config/aegis-browser/private-access'


def prepare_internal(raw):
    if not 0 < len(raw) <= 150_000:
        raise ValueError('Invalid internal Beta configuration size')
    record = json.loads(raw, object_pairs_hook=unique_object, parse_constant=invalid_constant)
    if not isinstance(record, dict) or not isinstance(record.get('routes'), list):
        raise ValueError('Expected an internal Beta route catalogue')
    if record.get('subscription') is None:
        if record.keys() - {'anchor', 'routes', 'subscription', 'quota'} or record.get('quota', 'unknown') != 'unknown':
            raise ValueError('Unexpected internal Beta metadata')
        connections = []
        for row in record['routes']:
            if not isinstance(row, dict) or 'uri' not in row or row.keys() - {'uri', 'source', 'quotaBytes'}:
                raise ValueError('Unexpected internal Beta route')
            connections.append({key: row[key] for key in ('uri', 'quotaBytes') if key in row})
        routes = json.loads(external_beta_nodes.rotate_test_default(json.dumps(connections).encode()))
        replacement, _ = catalogue.validated_route(routes[0]['uri'])
        for row in routes:
            identity, _ = catalogue.validated_route(row['uri'])
            if identity == replacement:
                row.pop('quotaBytes', None)
        return json.dumps(dict(routes=routes, quota='unknown'), separators=(',', ':')).encode()
    if record.keys() != {'anchor', 'routes', 'subscription'}:
        raise ValueError('Unexpected private quota metadata')
    anchor = record['anchor']
    if (not isinstance(anchor, str) or anchor != anchor.strip()
            or not (urllib.parse.urlsplit(anchor).hostname or '').startswith('test.')):
        raise ValueError('Internal Beta requires the replacement test relay')
    routes = catalogue.canonicalize(json.dumps(record['routes']).encode(), anchor)
    descriptor = private_test_subscription.bound_descriptor(json.dumps(record['subscription']).encode(), anchor.encode())
    if record['subscription'].get('nodeSHA256') != descriptor['nodeSHA256']:
        raise ValueError('The new quota descriptor must bind the replacement relay')
    return json.dumps(dict(anchor=anchor, routes=json.loads(routes), subscription=descriptor),
                      separators=(',', ':'), ensure_ascii=False).encode()


def verify_published_anchor(configuration, anchor):
    parts = urllib.parse.urlsplit(configuration['subscriptionInfoURL'])
    url = parts._replace(query='').geturl()
    request = urllib.request.Request(url, headers={'Accept': 'text/plain', 'User-Agent': 'Aegis-Alpha/1.0'})
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=QUOTA_TIMEOUT_SECONDS) as response:
        if response.status != 200 or response.geturl() != url:
            raise ValueError('Subscription publication unavailable')
        raw = response.read(65537)
    if len(raw) > 65536:
        raise ValueError('Oversized subscription publication')
    try:
        raw = base64.b64decode(b''.join(raw.split()), validate=True)
    except ValueError:
        pass
    lines = raw.decode().splitlines()
    if len(lines) > 128:
        raise ValueError('Oversized subscription publication')
    _, expected = catalogue.validated_route(anchor, anchor=True)
    for line in lines:
        try:
            _, route = catalogue.validated_route(line.strip(), anchor=True)
        except (TypeError, KeyError, ValueError):
            continue
        # The subscription may rotate SNI and short ID. Bind the transport,
        # address, port, client UUID and REALITY public key as the iOS client does.
        if route[:5] == expected[:5] and route[7] == expected[7]:
            return
    raise ValueError('The new account does not publish the configured relay')


def prepare_internal_ready(raw):
    record = json.loads(prepare_internal(raw))
    if record.get('quota') != 'unknown' or len(record['routes']) != 7:
        raise ValueError('Preset Beta requires seven independent test routes')
    profiles = []
    for row in record['routes']:
        if set(row) != {'uri'}:
            raise ValueError('Preset Beta routes have no quota metadata')
        route = catalogue.validated_route(row['uri'])[1]
        if route[0] in ('hysteria2', 'trojan'):
            profile, host = (route[0],), route[1]
        else:
            profile, host = route[:2], route[2]
        if host.lower() != 'test.webbash.eu.org':
            raise ValueError('Preset Beta host differs')
        profiles.append(profile)
    if profiles != [('tcp', 'reality'), ('tcp', 'tls'), ('ws', 'tls'), ('vmess', 'ws'),
                    ('trojan',), ('hysteria2',), ('grpc', 'reality')]:
        raise ValueError('Preset Beta must use the verified transport list in order')
    return json.dumps(record, separators=(',', ':')).encode()


def quota_unavailable(sealed):
    return sealed.startswith((external_beta_nodes.UNKNOWN_QUOTA_HEADER, external_beta_nodes.READY_HEADER))


def require_live_authority(sealed):
    digest = hashlib.sha256(sealed).hexdigest().encode('ascii')
    result = subprocess.run(  # nosec B603 — fixed forced-command alias, digest only on stdin
        ['/usr/bin/ssh', '-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oForwardAgent=no',
         '-oClearAllForwardings=yes', '-oConnectTimeout=5', 'aegis-ios-beta-quota'],
        input=digest + b'\n', capture_output=True, timeout=35, check=False,
        env={key: os.environ[key] for key in ('SSH_AUTH_SOCK',) if key in os.environ})
    if result.returncode or result.stdout != b'quota-valid ' + digest + b'\n':
        raise ValueError('Fresh verification of the new quota account is required')


def serve_quota():
    if os.environ.get('GITHUB_ACTIONS') or sys.stdin.isatty():
        raise ValueError('Private quota authority required')
    digest = sys.stdin.buffer.readline(66)
    if not re.fullmatch(rb'[0-9a-f]{64}\n', digest):
        raise ValueError('Invalid catalogue digest')
    sealed = external_beta_nodes.envelope(catalogue.read_private(
        private_input_root() / 'internal-beta.sealed', external_beta_nodes.MAX_INTERNAL_BYTES), internal=True)
    if hashlib.sha256(sealed).hexdigest().encode() + b'\n' != digest:
        raise ValueError('Unknown catalogue')
    if quota_unavailable(sealed):
        raise ValueError('This catalogue has no quota descriptor')
    vault = Path.home() / 'Library/Application Support/Aegis/PrivateAccess/bin/catalogue-delivery'
    checked = subprocess.run(  # nosec B603 — locally installed operator binary, protected pipes
        [str(vault), 'open-internal'], input=sealed, capture_output=True, timeout=10, check=True)
    record = json.loads(prepare_internal(checked.stdout))
    run_live_quota(dict(record['subscription'], requiredPublishedAnchor=record['anchor']))
    sys.stdout.buffer.write(b'quota-valid ' + digest)


def require_shared_presets(raw):
    digest = hashlib.sha256(external_beta_nodes.preset_envelope(raw)).hexdigest()
    if digest != SHARED_PRESETS_PIN.read_text(encoding='ascii').strip():
        raise ValueError('Catalogue differs from the shared iOS test presets')
    return digest


def require_approved_catalogue(raw, internal):
    digest = hashlib.sha256(raw).hexdigest() if internal else require_shared_presets(raw)
    pins = json.loads(os.environ.get('AEGIS_IOS_BETA_APPROVED_CATALOGUES', '{}'), object_pairs_hook=unique_object)
    audience = 'internal' if internal else 'external_presets'
    if not isinstance(pins, dict) or pins.get(audience) != digest:
        raise ValueError('This Beta catalogue has not been authenticated and approved by the operator')


def approved_digest(raw, internal):
    if os.environ.get('GITHUB_ACTIONS') or sys.stdin.isatty():
        raise ValueError('Catalogue approval requires a private operator pipe')
    sealed = external_beta_nodes.envelope(raw, internal)
    vault = Path.home() / 'Library/Application Support/Aegis/PrivateAccess/bin/catalogue-delivery'
    operation = 'open-internal' if internal else 'open-external'
    clear = subprocess.run(  # nosec B603 — operator Keychain access, private pipes only
        [str(vault), operation], input=sealed, capture_output=True, timeout=10, check=True).stdout
    if sealed.startswith(external_beta_nodes.READY_HEADER):
        canonical = prepare_internal_ready(clear)
    else:
        canonical = prepare_internal(clear) if internal else external_beta_nodes.rotate_test_default(clear)
    if clear != canonical:
        raise ValueError('Decrypted catalogue is not the approved canonical format')
    return hashlib.sha256(sealed).hexdigest()


def approved_sealed(internal):
    filename = 'internal-beta.sealed' if internal else SHARED_PRESETS_FILE
    limit = external_beta_nodes.MAX_INTERNAL_BYTES if internal else external_beta_nodes.MAX_READY_BYTES
    raw = external_beta_nodes.envelope(catalogue.read_private(private_input_root() / filename, limit), internal)
    require_approved_catalogue(raw, internal)
    return raw


def stage_sealed(directory, internal):
    if not directory or directory.is_symlink() or not directory.is_dir() or directory.stat().st_mode & 0o077:
        raise ValueError('Private directory required')
    raw = approved_sealed(internal)
    if internal:
        mode = 'unavailable' if quota_unavailable(raw) else 'verified'
        if mode == 'verified':
            require_live_authority(raw)
    nodes = directory / 'nodes.sealed'
    with os.fdopen(os.open(nodes, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as out:
        try:
            out.write(raw)
            out.flush()
            if internal:
                with (directory / 'quota-state').open('x') as state:
                    state.write(mode)
        except OSError:
            nodes.unlink()
            raise


def verify_sealed(ipa, directory, internal, expected_quota=None, expected_sha256=None):
    root = 'Payload/Aegis.app/'
    with zipfile.ZipFile(ipa) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)) or archive.getinfo(root + 'Info.plist').file_size > 1024 * 1024:
            raise ValueError('Ambiguous or oversized Beta archive')
        info = plistlib.loads(archive.read(root + 'Info.plist'))
        if (info.get('AegisAccessReleaseChannel') != 'beta' or info.get('AegisReleaseProfile') != 'beta'
                or info.get('TFInternalTestingOnly', False) is not internal):
            raise ValueError('Incorrect Beta audience')
        data = external_beta_nodes.verify_archive(archive, root, not internal, internal=internal)
    require_approved_catalogue(data, internal)
    if expected_sha256 is not None and hashlib.sha256(data).hexdigest() != expected_sha256:
        raise ValueError('Signed Beta catalogue differs from the archive allocation')
    if directory and data != (directory / 'nodes.sealed').read_bytes():
        raise ValueError('Beta catalogue differs from signing input')
    if internal:
        mode = 'unavailable' if quota_unavailable(data) else 'verified'
        if expected_quota and mode != expected_quota:
            raise ValueError('Internal Beta quota state differs from signed handoff')
        if mode == 'verified':
            require_live_authority(data)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=('quota', 'stage-external', 'verify-external',
                                              'rotate-external', 'prepare-internal', 'prepare-internal-ready', 'stage-internal',
                                              'verify-internal', 'digest-internal', 'digest-external', 'serve-quota', 'approve-internal', 'approve-external'))
    parser.add_argument('--directory', type=Path)
    parser.add_argument('--ipa', type=Path)
    parser.add_argument('--expected-quota', choices=('verified', 'unavailable'))
    parser.add_argument('--expected-sha256')
    args = parser.parse_args()
    try:
        if args.operation in ('rotate-external', 'prepare-internal', 'prepare-internal-ready'):
            if sys.stdin.isatty() or sys.stdout.isatty() or 'GITHUB_ACTIONS' in os.environ:
                raise ValueError('Private operator pipes required')
            if args.operation != 'rotate-external':
                prepare = prepare_internal_ready if args.operation == 'prepare-internal-ready' else prepare_internal
                sys.stdout.buffer.write(prepare(sys.stdin.buffer.read(150_001)))
            else:
                sys.stdout.buffer.write(external_beta_nodes.rotate_test_default(sys.stdin.buffer.read(catalogue.MAX_RESOURCE_BYTES + 1)))
        elif args.operation in ('approve-internal', 'approve-external'):
            print(approved_digest(sys.stdin.buffer.read(external_beta_nodes.MAX_INTERNAL_BYTES + 1),
                                  args.operation == 'approve-internal'))
        elif args.operation in ('stage-external', 'stage-internal'):
            stage_sealed(args.directory, args.operation == 'stage-internal')
        elif args.operation in ('verify-external', 'verify-internal'):
            if args.ipa is None:
                raise ValueError('IPA required')
            verify_sealed(args.ipa, args.directory, args.operation == 'verify-internal', args.expected_quota,
                          args.expected_sha256)
        elif args.operation in ('digest-internal', 'digest-external'):
            print(hashlib.sha256(approved_sealed(args.operation == 'digest-internal')).hexdigest())
        elif args.operation == 'serve-quota':
            serve_quota()
        elif args.operation == 'quota':
            raw = sys.stdin.buffer.read(32769)
            if len(raw) > 32768:
                raise ValueError('Oversized quota configuration')
            configuration = json.loads(raw)
            check_live_quota(configuration)
            if 'requiredPublishedAnchor' in configuration:
                verify_published_anchor(configuration, configuration['requiredPublishedAnchor'])
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError, subprocess.SubprocessError, zipfile.BadZipFile,
            urllib.error.URLError, http.client.HTTPException):
        sys.exit('Private Beta input validation failed; no private values are logged.')
