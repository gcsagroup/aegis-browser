#!/usr/bin/env python3
"""选择发布机的 Developer ID，或将既有 P12 导入作业专用钥匙串。"""
import base64
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys


class SigningError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise SigningError(message)


def check_host(environment):
    require(environment.get('GITHUB_ACTIONS') == 'true', 'Developer ID import only runs in Actions')
    hosted_stable = (environment.get('RUNNER_ENVIRONMENT') == 'github-hosted' and
                     environment.get('GITHUB_WORKFLOW_REF') ==
                     'gcsagroup/aegis-browser/.github/workflows/macos-stable.yml@refs/heads/main' and
                     environment.get('GITHUB_REF_PROTECTED') == 'true' and
                     environment.get('GITHUB_EVENT_NAME') in ('push', 'workflow_dispatch'))
    require(environment.get('RUNNER_ENVIRONMENT') == 'self-hosted' or hosted_stable,
            'Developer ID import requires an admitted self-hosted Mac or the protected stable signing job')
    require(environment.get('RUNNER_OS') == 'macOS', 'Developer ID import only runs on macOS')


def decode_p12(value):
    try:
        decoded = base64.b64decode(value.encode(), validate=True)
    except (ValueError, AttributeError) as error:
        raise SigningError('Developer ID P12 is not valid base64') from error
    require(decoded.startswith(b'0\x82') or decoded[:1] == b'\x30', 'Developer ID P12 payload is not a PKCS#12 object')
    return decoded


def developer_id(text, team):
    # security 的有效身份列表有时仍列出吊销项，错误标记出现在引号后面。
    rows = re.findall(r'^\s*\d+\) ([0-9a-fA-F]{40}) "(Developer ID Application: [^"\r\n]+)"[ \t]*$', text, re.M)
    require(len(rows) == 1, 'Expected exactly one valid Developer ID Application identity')
    fingerprint, identity = rows[0]
    subject_team = re.search(r' \(([A-Z0-9]{10})\)$', identity)
    require(subject_team is not None, 'Invalid Developer ID team')
    if team:
        require(subject_team[1] == team, 'Developer ID identity is not for the configured team')
    return fingerprint, identity


def _run(args):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise SigningError(Path(args[0]).name + ' failed')
    return result.stdout


def keychain_identity(keychain, environment, runner):
    require(keychain.is_absolute() and keychain.is_file() and not keychain.is_symlink()
            and not any(c in str(keychain) for c in '\r\n'),
            '需要本次 Developer ID 签名作业的钥匙串')
    found = runner(['security', 'find-identity', '-v', '-p', 'codesigning', str(keychain)]).decode()
    fingerprint, identity = developer_id(found, environment.get('AEGIS_APPLE_TEAM_ID', ''))
    if environment.get('GITHUB_REPOSITORY') == 'gcsagroup/aegis-browser':
        require(identity.endswith(' (R3JK7R29AC)'), '上游正式包需要 GCSA 团队的 Developer ID')
    return fingerprint, identity


def build_fingerprint(environment, runner=_run):
    keychain = Path(environment.get('AEGIS_MACOS_SIGNING_KEYCHAIN', ''))
    fingerprint, identity = keychain_identity(keychain, environment, runner)
    require(identity == environment.get('AEGIS_MACOS_DEVELOPER_ID'), 'Developer ID 与本次作业选定的身份不符')
    expected = environment.get('AEGIS_MACOS_DEVELOPER_ID_FINGERPRINT')
    require(not expected or expected == fingerprint, 'Developer ID 指纹在作业期间发生变化')
    return fingerprint



def parse_not_after(text):
    match = re.search(r'^notAfter=(.+)$', text.strip(), re.M)
    require(match is not None, '证书没有到期时间')
    normalized = re.sub(r'\s+', ' ', match.group(1).strip())
    try:
        parsed = datetime.strptime(normalized, '%b %d %H:%M:%S %Y GMT')
    except ValueError as error:
        raise SigningError('证书到期时间无法解析') from error
    return parsed.replace(tzinfo=timezone.utc)


def certificate_status(not_after, now):
    require(not_after.tzinfo is not None and now.tzinfo is not None, '证书时间需要时区')
    remaining = not_after - now
    if remaining < timedelta(days=7):
        return 'refuse'
    if remaining < timedelta(days=30):
        return 'warn'
    return 'ok'


def check_certificate_lifetime(keychain, identity, runner, environment, now=None):
    pem = runner(['security', 'find-certificate', '-c', identity, '-p', str(keychain)])
    require(pem.count(b'-----BEGIN CERTIFICATE-----') == 1 and pem.strip().startswith(b'-----BEGIN CERTIFICATE-----'),
            '钥匙串中的 Developer ID 证书不是唯一一张')
    import tempfile
    fd, name = tempfile.mkstemp(prefix='aegis-developer-id-', suffix='.pem')
    os.close(fd)
    certificate = Path(name)
    try:
        certificate.write_bytes(pem)
        os.chmod(certificate, 0o600)
        text = runner(['openssl', 'x509', '-noout', '-enddate', '-in', str(certificate)]).decode()
    finally:
        certificate.unlink(missing_ok=True)
    not_after = parse_not_after(text)
    status = certificate_status(not_after, now or datetime.now(timezone.utc))
    if status == 'refuse':
        raise SigningError('Developer ID 证书剩余不足 7 天，拒绝签名')
    if status == 'warn':
        line = f'警告：Developer ID 证书将于 {not_after:%Y-%m-%d} 到期，剩余不足 30 天。\n'
        print(line, file=sys.stderr, end='')
        summary = environment.get('GITHUB_STEP_SUMMARY')
        if summary:
            with open(summary, 'a', encoding='utf-8') as handle:
                handle.write(line)
    return status


def select_identity(keychain, environment, runner):
    fingerprint, identity = keychain_identity(keychain, environment, runner)
    output = environment.get('GITHUB_OUTPUT')
    if output:
        with Path(output).open('a') as handle:
            handle.write(f'identity={identity}\nkeychain={keychain}\nfingerprint={fingerprint}\n')
    return {'identity': identity, 'keychain': str(keychain), 'fingerprint': fingerprint}


def setup(environment=None, runner=_run):
    environment = dict(os.environ if environment is None else environment)
    check_host(environment)
    installed = environment.get('AEGIS_MACOS_RELEASE_KEYCHAIN')
    if installed:
        require(environment.get('RUNNER_ENVIRONMENT') == 'self-hosted',
                '既有发行钥匙串仅允许在自托管 macOS 签名机上使用')
        selected = select_identity(Path(installed), environment, runner)
        check_certificate_lifetime(Path(installed), selected['identity'], runner, environment)
        return selected
    material = decode_p12(environment.get('AEGIS_MACOS_DEVELOPER_ID_P12_BASE64', ''))
    password = environment.get('AEGIS_MACOS_DEVELOPER_ID_P12_PASSWORD', '')
    require(password and '\n' not in password and '\x00' not in password, 'Missing Developer ID P12 password')
    lifetime = environment.get('AEGIS_MACOS_SIGNING_KEYCHAIN_TIMEOUT_SECONDS', '3600')
    require(re.fullmatch(r'[1-9][0-9]{3,4}', lifetime) is not None and 3600 <= int(lifetime) <= 24000,
            'Keychain timeout must fit the admitted 60 to 400 minute signing job')
    root = Path(environment.get('RUNNER_TEMP', '')) / 'aegis-macos-developer-id'
    require(root.is_absolute() and not root.exists(), 'RUNNER_TEMP already contains a Developer ID directory')
    root.mkdir(mode=0o700)
    keychain = root / 'developer-id.keychain-db'
    p12 = root / 'developer-id.p12'
    keychain_password = secrets.token_urlsafe(32)
    try:
        p12.write_bytes(material)
        os.chmod(p12, 0o600)
        runner(['security', 'create-keychain', '-p', keychain_password, str(keychain)])
        runner(['security', 'set-keychain-settings', '-lut', lifetime, str(keychain)])
        runner(['security', 'unlock-keychain', '-p', keychain_password, str(keychain)])
        runner(['security', 'import', str(p12), '-k', str(keychain), '-P', password, '-T', '/usr/bin/codesign'])
        p12.unlink()
        runner(['security', 'set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', keychain_password, str(keychain)])
        selected = select_identity(keychain, environment, runner)
        check_certificate_lifetime(keychain, selected['identity'], runner, environment)
        return selected
    except BaseException:
        cleanup(environment, runner)
        raise


def cleanup(environment=None, runner=_run):
    environment = os.environ if environment is None else environment
    if environment.get('AEGIS_MACOS_RELEASE_KEYCHAIN'):
        return
    root = Path(environment.get('RUNNER_TEMP', '')) / 'aegis-macos-developer-id'
    keychain = root / 'developer-id.keychain-db'
    if keychain.exists():
        runner(['security', 'delete-keychain', str(keychain)])
    if root.exists():
        for child in root.iterdir():
            child.unlink()
        root.rmdir()


def main(argv):
    try:
        if argv == ['build-fingerprint']:
            print(build_fingerprint(os.environ))
            return 0
        if argv == ['setup']:
            setup()
            return 0
        if argv == ['cleanup']:
            cleanup()
            return 0
        raise SigningError('Expected setup, build-fingerprint or cleanup')
    except (SigningError, OSError) as error:
        print(str(error), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
