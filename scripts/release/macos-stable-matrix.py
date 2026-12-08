#!/usr/bin/env python3
"""四段 stable 的公证凭据选择和调度准入。"""
import os
import re
import sys

API_NAMES = ('AEGIS_MACOS_NOTARY_KEY_ID', 'AEGIS_MACOS_NOTARY_ISSUER_ID', 'AEGIS_MACOS_NOTARY_KEY_P8')
JOBS = {
    'ad-hoc': ('plan', 'build', 'package-ad-hoc'),
    'candidate': ('plan', 'build', 'package', 'acceptance'),
    'release': ('plan', 'build', 'package', 'acceptance', 'publish'),
    'stage': ('plan', 'build', 'package', 'acceptance'),
    'runner-check': ('plan', 'build'),
    'promote': ('plan', 'promote'),
}


def _text(environment, name, allow_newlines=False):
    value = environment.get(name, '')
    if value is None:
        value = ''
    if not isinstance(value, str) or '\x00' in value or (not allow_newlines and '\n' in value):
        raise ValueError(name + ' 无效')
    return value


def _present(value):
    return bool(value.strip())


def notary_selection(environment):
    """返回公证方式。API key 的私钥只放在 material，不进入命令参数。"""
    api = [_present(_text(environment, name, allow_newlines=(name.endswith('_P8')))) for name in API_NAMES]
    if any(api):
        if not all(api):
            raise ValueError('App Store Connect API key 只配置了一部分')
        key_id = _text(environment, API_NAMES[0]).strip()
        issuer = _text(environment, API_NAMES[1]).strip()
        material = _text(environment, API_NAMES[2], allow_newlines=True).strip() + '\n'
        if re.fullmatch(r'[A-Z0-9]{10}', key_id) is None:
            raise ValueError('公证 Key ID 无效')
        if re.fullmatch(r'[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}', issuer) is None:
            raise ValueError('公证 Issuer ID 无效')
        if not material.startswith('-----BEGIN PRIVATE KEY-----\n') or not material.rstrip().endswith('-----END PRIVATE KEY-----'):
            raise ValueError('公证 API 私钥不是 PKCS#8 PEM')
        return {'method': 'api-key', 'material': material, 'arguments': ['--key-id', key_id, '--issuer', issuer]}
    profile = _text(environment, 'AEGIS_MACOS_NOTARY_PROFILE').strip()
    if profile:
        keychain = _text(environment, 'AEGIS_MACOS_RELEASE_KEYCHAIN').strip()
        if environment.get('RUNNER_ENVIRONMENT') != 'self-hosted' or not keychain.startswith('/') or '\n' in keychain:
            raise ValueError('notary profile 只能在配置了发布钥匙串的自托管签名机上使用')
        if re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}', profile) is None:
            raise ValueError('notary profile 名称无效')
        return {'method': 'profile', 'arguments': ['--keychain-profile', profile, '--keychain', keychain]}
    apple_id = _text(environment, 'AEGIS_MACOS_NOTARY_APPLE_ID').strip()
    password = _text(environment, 'AEGIS_MACOS_NOTARY_PASSWORD')
    filled = (bool(apple_id), bool(password))
    if not any(filled):
        raise ValueError('缺少公证凭据')
    if not all(filled):
        raise ValueError('Apple ID 公证只配置了一部分')
    team = _text(environment, 'AEGIS_APPLE_TEAM_ID').strip()
    if '@' not in apple_id or re.fullmatch(r'[A-Z0-9]{10}', team) is None:
        raise ValueError('公证 Apple ID 或团队 ID 无效')
    return {'method': 'apple-id', 'arguments': ['--apple-id', apple_id, '--team-id', team, '--password', password]}


def operation_route(event, operation, enabled):
    """push 只准入 candidate。release 才进入现有 publish。promote 仅计划，不在工作流按钮中。"""
    operation = operation or ''
    enabled = enabled or ''
    refused = {'admit': False, 'intent': '', 'jobs': ()}
    if event == 'push':
        if enabled == 'true':
            return {'admit': True, 'intent': 'candidate', 'jobs': JOBS['candidate']}
        return refused
    if event != 'workflow_dispatch':
        return refused
    if operation == 'ad-hoc':
        return {'admit': True, 'intent': 'ad-hoc', 'jobs': JOBS['ad-hoc']}
    if operation == 'runner-check':
        return {'admit': True, 'intent': 'runner-check', 'jobs': JOBS['runner-check']}
    if operation == 'stage' and enabled in ('true', 'stage-only'):
        return {'admit': True, 'intent': 'stage', 'jobs': JOBS['stage']}
    if enabled != 'true' or operation not in ('candidate', 'release', 'promote'):
        return refused
    return {'admit': True, 'intent': operation, 'jobs': JOBS[operation]}


def main(argv):
    if argv != ['route']:
        raise SystemExit('用法：macos-stable-matrix.py route')
    decision = operation_route(os.environ.get('GITHUB_EVENT_NAME', ''), os.environ.get('OPERATION', ''),
                               os.environ.get('AEGIS_MACOS_STABLE_RELEASE_ENABLED', ''))
    if not decision['admit']:
        print('这次 macOS stable 调度不在准入矩阵内', file=sys.stderr)
        return 1
    with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as stream:
        stream.write(f'intent={decision["intent"]}\n')
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary and decision['intent'] == 'candidate':
        with open(summary, 'a', encoding='utf-8') as stream:
            stream.write('本次只编译、签名、公证并保存验收产物，不发布正式版。正式发布请手动调度 release。\n')
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
