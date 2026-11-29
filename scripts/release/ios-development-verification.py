#!/usr/bin/env python3
"""Verify the installed Development identity on the release runner; keep evidence local."""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import sys
import tempfile
import traceback
import zipfile


ROOT = Path(__file__).resolve().parents[2]
CONFIG = Path.home() / '.config/gcsa-aegis-signing'
WORKFLOW_REF = 'gcsagroup/aegis-browser/.github/workflows/ios-development-verification.yml@refs/heads/main'
RESULT = 'Development signing verified: automatic unlock, three target signatures, archive and IPA.'


def load_module(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def export_ipa(archive, output, version, build, team, profile, evidence, native, environment):
    """Export through the already isolated Development keychain and verify the actual IPA."""
    signing = native.module('development_export_signing', 'development_signing.py')
    signing.validate_evidence(evidence)
    if evidence['style'] != 'manual':
        raise ValueError('Development export requires pinned signing')
    exported = output / 'export'
    options = output / 'development-export-options.plist'
    options.write_bytes(plistlib.dumps({
        'method': 'debugging',
        'destination': 'export',
        'teamID': team,
        'signingStyle': 'manual',
        'signingCertificate': evidence['certificateSha1'],
        'provisioningProfiles': {name: row['uuid'] for name, row in evidence['profiles'].items()},
        'manageAppVersionAndBuildNumber': False,
    }))
    native.run('/usr/bin/xcodebuild', '-exportArchive', '-archivePath', str(archive),
               '-exportPath', str(exported), '-exportOptionsPlist', str(options),
               env=environment, log=output / 'development-export.log', timeout=1200)
    native.no_distribution_identity()
    packages = list(exported.glob('*.ipa'))
    if len(packages) != 1 or packages[0].is_symlink() or not packages[0].is_file():
        raise ValueError('Expected exactly one locally exported Development IPA')
    ipa = packages[0]
    safety = native.module('development_ipa_safety', 'verify-signed-ios.py')
    with zipfile.ZipFile(ipa) as package, tempfile.TemporaryDirectory(dir=output) as temporary:
        safety.require_safe_ipa(package)
        native.module('development_ipa_structure', 'verify-ipa.py').verify(ipa, version, build, profile)
        package.extractall(temporary)
        app = Path(temporary) / 'Payload/Aegis.app'
        native.run('/usr/bin/codesign', '--verify', '--deep', '--strict', str(app))
        signing.verify_bundles(app, evidence, native.run, output, team=team)
    return native.module('development_ipa_digest', 'artifact-transport.py').digest(ipa)


def require_context(environment):
    if (environment.get('GITHUB_ACTIONS') != 'true'
            or environment.get('GITHUB_REPOSITORY_ID') != '1348409663'
            or environment.get('GITHUB_WORKFLOW_REF') != WORKFLOW_REF
            or environment.get('GITHUB_REF') != 'refs/heads/main'
            or environment.get('GITHUB_JOB') != 'verify'
            or environment.get('GITHUB_EVENT_NAME') != 'workflow_dispatch'
            or environment.get('GITHUB_RUN_ATTEMPT') != '1'
            or not re.fullmatch(r'[1-9][0-9]{0,15}', environment.get('GITHUB_RUN_ID', ''))
            or environment.get('RUNNER_ENVIRONMENT') != 'self-hosted'
            or environment.get('RUNNER_OS') != 'macOS'
            or environment.get('RUNNER_ARCH') != 'ARM64'
            or not re.fullmatch(r'[0-9a-f]{40}', environment.get('GITHUB_SHA', ''))
            or environment.get('APPROVED_SOURCE_SHA') != environment['GITHUB_SHA']
            or not re.fullmatch(r'[0-9a-f]{64}', environment.get('VERIFICATION_CONFIGURATION_SHA256', ''))):
        raise ValueError('Expected an exact first dispatch on the canonical macOS release workflow')


def clean_scratch(scratch, supervisor, native, root):
    if supervisor.directory_identity(scratch.path, private=True) != scratch.identity:
        raise ValueError('Verification scratch identity changed')
    module_cache = scratch.path / 'GoModuleCache'
    if module_cache.exists() or module_cache.is_symlink():
        if not module_cache.is_dir() or module_cache.is_symlink():
            raise ValueError('Verification module cache is not a physical directory')
        go = scratch.path / 'GoToolchain/go/bin/go'
        native.run(str(go), 'clean', '-modcache',
                   env={'GOMODCACHE': str(module_cache), 'GOENV': 'off', 'GOTOOLCHAIN': 'local', 'GOWORK': 'off'},
                   log=root / 'go-cache-cleanup.log', timeout=120, cancel_on_signal=False)
    if not scratch.clean():
        raise ValueError('Could not remove the confirmed inactive verification scratch')


def verify(root, environment, *, config_dir=CONFIG):
    source = root / 'Source'
    archive = load_module(source / 'scripts/release/cloud-archive.py')
    signing = load_module(source / 'scripts/release/development_signing.py')
    configuration = signing.read_regular(config_dir / 'development-archive.json', 8192, private=True)
    expected = environment['VERIFICATION_CONFIGURATION_SHA256']
    if hashlib.sha256(configuration).hexdigest() != expected:
        raise ValueError('Installed Development configuration does not match the dispatch')
    team = json.loads(configuration)['team']
    firebase = signing.read_regular(config_dir / 'development-verification-firebase.plist', 64 * 1024, private=True)
    # Only the build's operating environment and Dev Firebase registration cross
    # into child processes. Repository, Apple API and private-node credentials do not.
    allowed = ('PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'DEVELOPER_DIR',
               'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
               'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'GOPROXY', 'GOSUMDB',
               'RUNNER_TRACKING_ID')
    build_environment = {name: environment[name] for name in allowed if name in environment}
    supervisor = load_module(source / 'scripts/ci/ios-archive-supervisor.py')
    runtime = load_module(source / 'scripts/release/ios_development_runtime.py')
    scratch = supervisor.JobScratch(root)
    status = {'safe_to_clean': True}
    native = archive.engine()
    native.run = runtime.supervised_runner(native, supervisor, status)
    # The CLI uses Python isolated mode. Only admit sibling release modules
    # from the independently staged, exact source checkout.
    release_scripts = str(source / 'scripts/release')
    sys.path.insert(0, release_scripts)
    try:
        for name in ('SourcePackages', 'PackageCache', 'ModuleCache'):
            (root / name).rename(scratch.path / name)
        temporary = scratch.path / 'tmp'
        temporary.mkdir(mode=0o700)
        build_environment.update(TMPDIR=str(temporary), GOTMPDIR=str(temporary), GIT_TERMINAL_PROMPT='0',
                                 GOPATH=str(scratch.path / 'Go'),
                                 GOCACHE=str(scratch.path / 'GoCache'),
                                 GOMODCACHE=str(scratch.path / 'GoModuleCache'),
                                 CLANG_MODULE_CACHE_PATH=str(scratch.path / 'ModuleCache'),
                                 AEGIS_IOS_FIREBASE_DEV_PLIST_BASE64=base64.b64encode(firebase).decode('ascii'))
        with native.native_session():
            if native.source()['sha'] != environment['GITHUB_SHA']:
                raise ValueError('Development verification checked out a different commit')
            toolchain = scratch.path / 'GoToolchain'
            toolchain.mkdir(mode=0o700)
            native.run(sys.executable, '-I', '-B', str(source / 'scripts/ci/ios-archive-go.py'),
                       str(source / 'apps/ios/EmbeddedCore/embedded-core-lock.json'), str(toolchain),
                       env=build_environment, log=root / 'go-toolchain.log', timeout=400)
            build_environment['PATH'] = str(toolchain / 'go/bin') + os.pathsep + build_environment['PATH']
            archive.create(root / 'Development', environment['VERIFICATION_VERSION'], environment['VERIFICATION_BUILD'],
                           team, 'alpha', build_environment, verification_configuration=expected,
                           native=native, scratch=scratch.path)
    finally:
        sys.path.remove(release_scripts)
        with runtime.defer_signals():
            if status['safe_to_clean']:
                clean_scratch(scratch, supervisor, native, root)


def open_diagnostics(run_id):
    signing = load_module(ROOT / 'scripts/release/development_signing.py')
    directory = signing.open_physical_directory(CONFIG, private=True)
    try:
        info = os.fstat(directory)
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise ValueError('Development verification diagnostics require an owner-only directory')
        signing.require_no_acl(directory)
        return os.open(f'development-verification-{run_id}.log',
                       os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
    finally:
        os.close(directory)


def main():
    os.umask(0o077)
    failure = 'Development signing verification failed. Diagnostics remain on the runner.'
    try:
        require_context(os.environ)
        diagnostics = open_diagnostics(os.environ['GITHUB_RUN_ID'])
    except (OSError, ValueError):
        print('Development signing verification could not start on the admitted runner.', file=sys.stderr)
        return 1
    # Keep the public result stream non-inheritable. Redirect both process
    # descriptors before any storage or build subprocess can emit diagnostics.
    with os.fdopen(diagnostics, 'w') as private, os.fdopen(os.dup(sys.stdout.fileno()), 'w') as result:
        os.dup2(private.fileno(), sys.stdout.fileno())
        os.dup2(private.fileno(), sys.stderr.fileno())
        try:
            storage = load_module(ROOT / 'scripts/ci/ios-ci-storage.py')
            root = storage.prepare(os.environ, os.environ['RUNNER_ENVIRONMENT'], os.environ['RUNNER_NAME'])
            verify(root, os.environ)
        except Exception:
            traceback.print_exc()
            print(failure, file=result)
            return 1
        print(RESULT, file=result)
        return 0


if __name__ == '__main__':
    sys.exit(main())
