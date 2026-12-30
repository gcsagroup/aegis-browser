import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chmodSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import YAML from 'yaml';
import {parseLcov} from '../validate-coverage.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const scripts = join(root, 'scripts/ci');
mkdirSync(join(root, '.artifacts'), {recursive: true});

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd ?? root,
    env: {...process.env, ...(options.env ?? {})},
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    input: options.input,
  });
}

function git(cwd, ...args) {
  const result = run('git', args, {cwd});
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function initRepo(directory = mkdtempSync(join(tmpdir(), 'aegis-ci-test-'))) {
  mkdirSync(directory, {recursive: true});
  git(directory, 'init', '-b', 'main');
  git(directory, 'config', 'user.name', 'CI Test');
  git(directory, 'config', 'user.email', 'ci@example.invalid');
  return directory;
}

function commitAll(cwd, message) {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD');
}

function coverageRecord(path) {
  return `TN:\nSF:${path}\nFNF:1\nFNH:1\nDA:1,1\nLF:1\nLH:1\nBRF:0\nBRH:0\nend_of_record\n`;
}

function createCoverageFixture() {
  const directory = mkdtempSync(join(root, '.artifacts', 'coverage-validator-'));
  const sourceDirectory = join(directory, 'source');
  const coverageDirectory = join(directory, 'coverage');
  mkdirSync(sourceDirectory, {recursive: true});
  mkdirSync(coverageDirectory, {recursive: true});
  writeFileSync(join(sourceDirectory, 'covered.ts'), 'export const covered = true;\n');
  writeFileSync(join(sourceDirectory, 'uncovered.ts'), 'export const uncovered = true;\n');
  const sourcePaths = ['covered.ts', 'uncovered.ts'].map((name) => relative(root, join(sourceDirectory, name)).split(sep).join('/'));
  writeFileSync(join(coverageDirectory, 'lcov.info'), sourcePaths.map(coverageRecord).join(''));
  writeFileSync(join(coverageDirectory, 'coverage-summary.json'), `${JSON.stringify({
    total: Object.fromEntries(['lines', 'statements', 'functions', 'branches'].map((name) => [
      name,
      name === 'branches' ? {total: 0, covered: 0, pct: 100} : {total: 2, covered: 2, pct: 100},
    ])),
  })}\n`);
  return {directory, sourceDirectory, coverageDirectory, sourcePaths};
}

test('required result gate fails closed for every non-success state', () => {
  for (const state of ['failure', 'cancelled', 'skipped', '', 'timed_out']) {
    const result = run(process.execPath, [join(scripts, 'check-required-results.mjs')], {
      env: {REQUIRED_RESULTS: JSON.stringify({quality: state})},
    });
    assert.notEqual(result.status, 0, `state ${state || 'missing'} unexpectedly passed`);
  }
  for (const results of [{}, {other: 'success'}, {quality: 'success', extra: 'success'}]) {
    assert.notEqual(run(process.execPath, [join(scripts, 'check-required-results.mjs')], {env: {REQUIRED_RESULTS: JSON.stringify(results)}}).status, 0);
  }
  const absent = run(process.execPath, [join(scripts, 'check-required-results.mjs')], {
    env: {REQUIRED_RESULTS: ''},
  });
  assert.notEqual(absent.status, 0);
  const success = run(process.execPath, [join(scripts, 'check-required-results.mjs')], {
    env: {REQUIRED_RESULTS: JSON.stringify({quality: 'success'})},
  });
  assert.equal(success.status, 0, success.stderr);
});

test('fixed ripgrep installer selects pinned releases and rejects unknown platforms', () => {
  const result = run('bash', ['-n', join(scripts, 'install-ripgrep.sh')]);
  assert.equal(result.status, 0, result.stderr);

  for (const [operatingSystem, architecture, expected] of [
    ['Darwin', 'arm64', 'aarch64-apple-darwin 3750b2e93f37e0c692657da574d7019a101c0084da05a790c83fd335bad973e4'],
    ['Darwin', 'x86_64', 'x86_64-apple-darwin af7825fcc69a2afc7a7aea55fc9af90e26421d8f20fe59df32e233c0b8a231c1'],
    ['Linux', 'x86_64', 'x86_64-unknown-linux-musl 33e15bcf1624b25cdd2a55813a47a2f95dbe126268203e76aa6a585d1e7b149c'],
  ]) {
    const selected = run('bash', ['-c', 'source "$1"; select_ripgrep_release "$2" "$3"', 'bash', join(scripts, 'install-ripgrep.sh'), operatingSystem, architecture]);
    assert.equal(selected.status, 0, selected.stderr);
    assert.equal(selected.stdout.trim(), expected);
  }

  const unsupported = run('bash', ['-c', 'source "$1"; select_ripgrep_release "$2" "$3"', 'bash', join(scripts, 'install-ripgrep.sh'), 'Linux', 'riscv64']);
  assert.notEqual(unsupported.status, 0);
  assert.match(unsupported.stderr, /Unsupported ripgrep platform: Linux\/riscv64/u);
});

test('source snapshot detects tracked and untracked source changes but excludes ignored evidence', () => {
  const cwd = initRepo();
  writeFileSync(join(cwd, '.gitignore'), '.artifacts/\n');
  writeFileSync(join(cwd, 'tracked.txt'), 'one\n');
  commitAll(cwd, 'base');
  writeFileSync(join(cwd, 'untracked.txt'), 'two\n');
  mkdirSync(join(cwd, '.artifacts'), {recursive: true});
  const snapshot = join(cwd, '.artifacts', 'snapshot.json');
  let result = run(process.execPath, [join(scripts, 'source-snapshot.mjs'), '--repo', cwd, '--write', snapshot], {cwd});
  assert.equal(result.status, 0, result.stderr);
  writeFileSync(join(cwd, '.artifacts', 'evidence.json'), '{}\n');
  result = run(process.execPath, [join(scripts, 'source-snapshot.mjs'), '--repo', cwd, '--verify', snapshot], {cwd});
  assert.equal(result.status, 0, result.stderr);
  writeFileSync(join(cwd, 'tracked.txt'), 'changed\n');
  result = run(process.execPath, [join(scripts, 'source-snapshot.mjs'), '--repo', cwd, '--verify', snapshot], {cwd});
  assert.notEqual(result.status, 0);
});

test('source snapshot binds dangling symlink target bytes', () => {
  const cwd = initRepo();
  writeFileSync(join(cwd, '.gitignore'), '.artifacts/\n');
  commitAll(cwd, 'base');
  symlinkSync('missing-first', join(cwd, 'dangling-link'));
  let result = run(process.execPath, [join(scripts, 'source-snapshot.mjs'), '--repo', cwd], {cwd});
  assert.equal(result.status, 0, result.stderr);
  const first = JSON.parse(result.stdout);
  unlinkSync(join(cwd, 'dangling-link'));
  symlinkSync('missing-second', join(cwd, 'dangling-link'));
  result = run(process.execPath, [join(scripts, 'source-snapshot.mjs'), '--repo', cwd], {cwd});
  assert.equal(result.status, 0, result.stderr);
  const second = JSON.parse(result.stdout);
  assert.notEqual(first.digest, second.digest);
});

test('freeze gate uses the trusted base and rejects file or self-consistent manifest mutation', () => {
  const cwd = initRepo();
  const directory = join(cwd, 'docs/plans/access-service-v1.0');
  mkdirSync(directory, {recursive: true});
  const specification = Buffer.from('frozen specification\n');
  writeFileSync(join(directory, 'spec.zh-CN.md'), specification);
  const manifest = {
    specVersion: 'V1.0',
    specRevision: 5,
    specificationStatus: 'FROZEN',
    authority: 'spec.zh-CN.md',
    counts: {functionalAndDeliveryCases: 118, performanceMetrics: 13, deliveryGates: 4},
    documentChecks: {previewScenarioCount: 13, previewScript: 'verify-preview.cjs'},
    files: {
      'spec.zh-CN.md': {
        sha256: createHash('sha256').update(specification).digest('hex'),
        bytes: specification.length,
      },
    },
  };
  writeFileSync(join(directory, 'freeze.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const base = commitAll(cwd, 'frozen base');
  let result = run(process.execPath, [join(scripts, 'check-access-freeze.mjs'), '--base', base, '--repo', cwd]);
  assert.equal(result.status, 0, result.stderr);

  writeFileSync(join(directory, 'spec.zh-CN.md'), 'mutated\n');
  result = run(process.execPath, [join(scripts, 'check-access-freeze.mjs'), '--base', base, '--repo', cwd]);
  assert.notEqual(result.status, 0);

  const mutated = Buffer.from('mutated\n');
  manifest.files['spec.zh-CN.md'] = {
    sha256: createHash('sha256').update(mutated).digest('hex'),
    bytes: mutated.length,
  };
  writeFileSync(join(directory, 'freeze.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  result = run(process.execPath, [join(scripts, 'check-access-freeze.mjs'), '--base', base, '--repo', cwd]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /freeze\.json differs from trusted baseline/u);
});

const revision4Commit = 'd60b5952b40e511d6f98f3f33be926dbe7ab1eb7';
const revision5Commit = '8c403d26b93c2c8b96678fa7bb8475566738a186';
const freezeDirectory = 'docs/plans/access-service-v1.0';

function readFrozenFile(name, commit) {
  const path = `${freezeDirectory}/${name}`;
  if (commit) {
    const result = spawnSync('git', ['show', `${commit}:${path}`], {cwd: root, maxBuffer: 16 * 1024 * 1024});
    assert.equal(result.status, 0, String(result.stderr));
    return result.stdout;
  }
  return readFileSync(join(root, path));
}

function installFreeze(directory, commit) {
  const manifest = readFrozenFile('freeze.json', commit);
  writeFileSync(join(directory, 'freeze.json'), manifest);
  for (const name of Object.keys(JSON.parse(manifest.toString('utf8')).files)) {
    writeFileSync(join(directory, name), readFrozenFile(name, commit));
  }
}

for (const [from, fromCommit, toCommit] of [[4, revision4Commit, revision5Commit], [5, revision5Commit]]) {
  const to = from + 1;
  const hasHistory = [fromCommit, toCommit].filter(Boolean).every(
    commit => spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {cwd: root}).status === 0,
  );
  test(`freeze gate admits only the pinned revision ${from} to ${to} migration`, {
    skip: hasHistory ? false : 'a frozen revision commit is absent from this shallow checkout',
  }, () => {
    const cwd = initRepo();
    const directory = join(cwd, freezeDirectory);
    mkdirSync(directory, {recursive: true});
    installFreeze(directory, fromCommit);
    const base = commitAll(cwd, `revision ${from} freeze`);
    const check = () => run(process.execPath, [join(scripts, 'check-access-freeze.mjs'), '--base', base, '--repo', cwd]);
    const appendByte = (name) => writeFileSync(join(directory, name), Buffer.concat([readFileSync(join(directory, name)), Buffer.from('\n')]));

    installFreeze(directory, toCommit);
    let result = check();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).migration, `${from}->${to}`);

    appendByte('interaction-example.html');
    result = check();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /interaction-example\.html differs from trusted baseline/u);

    installFreeze(directory, toCommit);
    appendByte('spec.zh-CN.md');
    result = check();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /spec\.zh-CN\.md/u);

    installFreeze(directory, toCommit);
    const altered = JSON.parse(readFileSync(join(directory, 'freeze.json'), 'utf8'));
    altered.recordedAt = '2000-01-01T00:00:00+00:00';
    writeFileSync(join(directory, 'freeze.json'), `${JSON.stringify(altered, null, 2)}\n`);
    result = check();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /freeze\.json differs from trusted baseline/u);

    if (from === 4) {
      installFreeze(directory);
      result = check();
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /freeze\.json differs from trusted baseline/u);
    }
  });
}

test('public export preserves existing upstream instructions and rejects case variants and hidden history', () => {
  const cwd = initRepo();
  mkdirSync(join(cwd, 'docs'), {recursive: true});
  writeFileSync(join(cwd, 'docs', 'AGENTS.md'), 'upstream-owned\n');
  writeFileSync(join(cwd, 'public.txt'), 'base\n');
  const base = commitAll(cwd, 'upstream base');
  writeFileSync(join(cwd, 'public.txt'), 'public change\n');
  const cleanHead = commitAll(cwd, 'public change');
  let result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', base, '--head', cleanHead, '--repo', cwd]);
  assert.equal(result.status, 0, result.stderr);

  writeFileSync(join(cwd, 'agent.MD'), 'personal\n');
  const leakHead = commitAll(cwd, 'personal leak');
  result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', base, '--head', leakHead, '--repo', cwd]);
  assert.notEqual(result.status, 0);

  const historyRepo = initRepo();
  writeFileSync(join(historyRepo, 'public.txt'), 'base\n');
  const historyBase = commitAll(historyRepo, 'base');
  writeFileSync(join(historyRepo, 'AGENT.md'), 'temporary personal file\n');
  commitAll(historyRepo, 'add personal file');
  git(historyRepo, 'rm', 'AGENT.md');
  const historyHead = commitAll(historyRepo, 'remove personal file');
  result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', historyBase, '--head', historyHead, '--repo', historyRepo]);
  assert.notEqual(result.status, 0, 'history-only personal file unexpectedly passed');
});

test('public export rejects external, personal, chained, and history-only symlink targets', () => {
  const cwd = initRepo();
  mkdirSync(join(cwd, 'docs'), {recursive: true});
  mkdirSync(join(cwd, 'links'), {recursive: true});
  writeFileSync(join(cwd, 'docs', 'guide.md'), 'guide\n');
  writeFileSync(join(cwd, 'AGENTS.md'), 'upstream personal file\n');
  symlinkSync('guide.md', join(cwd, 'docs', 'legal-link.md'));
  symlinkSync('../AGENTS.md', join(cwd, 'links', 'private-alias'));
  const base = commitAll(cwd, 'base with untouched links');
  writeFileSync(join(cwd, 'public.txt'), 'safe\n');
  const safeHead = commitAll(cwd, 'safe public change');
  let result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', base, '--head', safeHead, '--repo', cwd]);
  assert.equal(result.status, 0, result.stderr);

  symlinkSync('/definitely-missing/AGENTS.md', join(cwd, 'public-guide.md'));
  const absoluteHead = commitAll(cwd, 'absolute personal symlink');
  result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', base, '--head', absoluteHead, '--repo', cwd]);
  assert.notEqual(result.status, 0);

  const chainRepo = initRepo();
  mkdirSync(join(chainRepo, 'links'), {recursive: true});
  writeFileSync(join(chainRepo, 'AGENTS.md'), 'upstream personal file\n');
  symlinkSync('../AGENTS.md', join(chainRepo, 'links', 'private-alias'));
  const chainBase = commitAll(chainRepo, 'base alias');
  symlinkSync('links/private-alias', join(chainRepo, 'public-guide.md'));
  const chainHead = commitAll(chainRepo, 'chained alias');
  result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', chainBase, '--head', chainHead, '--repo', chainRepo]);
  assert.notEqual(result.status, 0);

  const escapeRepo = initRepo();
  writeFileSync(join(escapeRepo, 'base.txt'), 'base\n');
  const escapeBase = commitAll(escapeRepo, 'base');
  mkdirSync(join(escapeRepo, 'docs'), {recursive: true});
  symlinkSync('../../outside.txt', join(escapeRepo, 'docs', 'escape-link'));
  commitAll(escapeRepo, 'add escaping link');
  git(escapeRepo, 'rm', 'docs/escape-link');
  const escapeHead = commitAll(escapeRepo, 'remove escaping link');
  result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', escapeBase, '--head', escapeHead, '--repo', escapeRepo]);
  assert.notEqual(result.status, 0, 'history-only escaping symlink unexpectedly passed');

  const componentContainer = mkdtempSync(join(tmpdir(), 'aegis-rereview-'));
  const componentRepo = initRepo(join(componentContainer, 'repo'));
  mkdirSync(join(componentContainer, 'private', 'subdir'), {recursive: true});
  writeFileSync(join(componentContainer, 'private', 'secret.txt'), 'outside\n');
  writeFileSync(join(componentRepo, 'base.txt'), 'base\n');
  symlinkSync('../private/subdir', join(componentRepo, 'existing-link'));
  const componentBase = commitAll(componentRepo, 'base with external predecessor link');
  symlinkSync('existing-link/../secret.txt', join(componentRepo, 'public-guide.md'));
  const componentHead = commitAll(componentRepo, 'link through predecessor and parent');
  result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', componentBase, '--head', componentHead, '--repo', componentRepo]);
  assert.notEqual(result.status, 0, 'component-wise escape through an existing symlink unexpectedly passed');

  const internalRepo = initRepo();
  mkdirSync(join(internalRepo, 'docs'), {recursive: true});
  mkdirSync(join(internalRepo, 'links'), {recursive: true});
  writeFileSync(join(internalRepo, 'docs', 'guide.md'), 'guide\n');
  const internalBase = commitAll(internalRepo, 'base with internal target');
  symlinkSync('../docs/guide.md', join(internalRepo, 'links', 'public-guide.md'));
  const internalHead = commitAll(internalRepo, 'safe parent-relative link');
  result = run(process.execPath, [join(scripts, 'check-public-diff.mjs'), '--base', internalBase, '--head', internalHead, '--repo', internalRepo]);
  assert.equal(result.status, 0, result.stderr);
});

test('quality push base uses the fork point only for a newly created iOS release line', (t) => {
  const repo = initRepo();
  t.after(() => rmSync(repo, {recursive: true, force: true}));
  const commit = (message) => git(repo, 'commit', '--allow-empty', '-m', message);
  commit('fork point');
  const fork = git(repo, 'rev-parse', 'HEAD');
  commit('main advanced');
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(repo, 'checkout', '-b', 'releases/ios/1.0', fork);
  commit('previous release tip');
  const previous = git(repo, 'rev-parse', 'HEAD');
  commit('current release tip');

  const workflow = YAML.parse(readFileSync(join(root, '.github/workflows/quality.yml'), 'utf8'));
  const step = workflow.jobs.quality.steps.find((item) => item.id === 'push_base');
  assert.ok(step, 'quality needs a push base resolver');
  const output = join(repo, 'output');
  const resolveBase = (before, ref) => {
    writeFileSync(output, '');
    return run('bash', ['-e', '-c', step.run], {cwd: repo, env: {PUSH_BEFORE: before, GITHUB_REF: ref, GITHUB_OUTPUT: output}});
  };
  for (const [before, want] of [['0'.repeat(40), fork], [previous, previous]]) {
    const result = resolveBase(before, 'refs/heads/releases/ios/1.0');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, 'utf8').trim(), 'sha=' + want);
  }
  assert.notEqual(resolveBase('0'.repeat(40), 'refs/heads/main').status, 0);
});

test('CI identity binds a pull request to the exact B/H/M graph', () => {
  for (const branch of ['main', 'develop']) {
    const cwd = initRepo();
    if (branch === 'develop') git(cwd, 'checkout', '-b', branch);
    writeFileSync(join(cwd, 'file.txt'), 'base\n');
    const base = commitAll(cwd, 'base');
    git(cwd, 'checkout', '-b', 'feature');
    writeFileSync(join(cwd, 'file.txt'), 'head\n');
    const head = commitAll(cwd, 'head');
    git(cwd, 'checkout', branch);
    git(cwd, 'merge', '--no-ff', 'feature', '-m', 'merge candidate');
    const tested = git(cwd, 'rev-parse', 'HEAD');
    let result = run(process.execPath, [
      join(scripts, 'verify-ci-identity.mjs'), '--event', 'pull_request',
      '--base', base, '--head', head, '--tested', tested, '--repo', cwd,
    ]);
    assert.equal(result.status, 0, result.stderr);
    result = run(process.execPath, [
      join(scripts, 'verify-ci-identity.mjs'), '--event', 'pull_request',
      '--base', base, '--head', base, '--tested', tested, '--repo', cwd,
    ]);
    assert.notEqual(result.status, 0);
  }
});

test('push and dispatch identity admit configured maintenance lines while rejecting other refs and SHA drift', () => {
  const cwd = initRepo();
  writeFileSync(join(cwd, 'file.txt'), 'base\n');
  const base = commitAll(cwd, 'base');
  writeFileSync(join(cwd, 'file.txt'), 'head\n');
  const head = commitAll(cwd, 'head');
  git(cwd, 'branch', 'develop');
  git(cwd, 'branch', 'releases/ios/1.0');
  git(cwd, 'tag', 'diagnostic-target');
  const verify = (event, ref, b = base, h = head, tested = head) => run(process.execPath, [
    join(scripts, 'verify-ci-identity.mjs'), '--event', event, '--base', b,
    '--head', h, '--tested', tested, '--ref', ref, '--repo', cwd,
  ]);
  for (const event of ['push', 'workflow_dispatch']) {
    for (const branch of ['main', 'develop']) {
      git(cwd, 'checkout', branch);
      const result = verify(event, `refs/heads/${branch}`);
      assert.equal(result.status, 0, result.stderr);
      assert.notEqual(verify(event, `refs/heads/${branch}`, base, base).status, 0, 'target must match tested SHA');
      assert.notEqual(verify(event, `refs/heads/${branch}`, base, head, base).status, 0, 'checkout must match tested SHA');
    }
    for (const mutable of ['HEAD', 'HEAD~1', head.slice(0, 8), 'diagnostic-target']) {
      assert.notEqual(verify(event, 'refs/heads/develop', mutable).status, 0, 'base must be a full SHA');
      assert.notEqual(verify(event, 'refs/heads/develop', base, mutable).status, 0, 'head must be a full SHA');
      assert.notEqual(verify(event, 'refs/heads/develop', base, head, mutable).status, 0, 'tested must be a full SHA');
    }
    for (const ref of ['refs/heads/feature', 'refs/tags/main', 'refs/heads/develop-extra',
      'refs/heads/releases/ios/1.0', 'refs/heads/releases/ios/1.1', 'refs/heads/releases/ios/1.0-extra',
      'refs/tags/releases/ios/1.0', 'refs/heads/patch/ios/1.0.2', '']) {
      assert.notEqual(verify(event, ref).status, 0, `${event} accepted ${ref}`);
    }
  }
  git(cwd, 'checkout', '--orphan', 'unrelated');
  const unrelated = commitAll(cwd, 'unrelated root');
  git(cwd, 'checkout', 'develop');
  for (const event of ['push', 'workflow_dispatch']) assert.notEqual(verify(event, 'refs/heads/develop', unrelated).status, 0, 'unrelated base must fail');
});

test('the sync merge guard selects only the corresponding trusted integration branch', () => {
  const path = join(root, '.github/workflows/sync-merge-method.yml');
  const workflow = YAML.parse(readFileSync(path, 'utf8'));
  const checkouts = workflow.jobs['enforce-merge-method'].steps
    .filter((step) => step.uses.startsWith('actions/checkout@'));
  assert.deepEqual(checkouts.map((step) => [step.if, step.with.ref]), [
    ["${{ github.base_ref == 'develop' }}", 'refs/heads/develop'],
    ["${{ github.base_ref == 'main' }}", 'refs/heads/main'],
  ]);
});

test('workflow validator enforces automatic platform reporting and its execution boundaries', () => {
  const paths = ['quality.yml', 'ios-coverage.yml', 'other-platform-coverage.yml', 'android-java-coverage.yml', 'pr-title.yml', 'cpp-unit-tests.yml', 'ios-release-validation.yml', 'sync-merge-method.yml']
    .map((name) => join(root, '.github/workflows', name));
  const originals = paths.map((path) => YAML.parse(readFileSync(path, 'utf8')));
  const validate = (args, cwd) => run(process.execPath, [join(scripts, 'validate-workflow.mjs'), ...args], {cwd});
  const fixedPaths = paths.slice(0, 6);
  const result = validate(fixedPaths);
  assert.equal(result.status, 0, result.stderr);
  assert.notEqual(validate(paths.slice(0, 7)).status, 0, 'the iOS workflow path cannot be overridden');
  const directory = mkdtempSync(join(tmpdir(), 'aegis-workflow-test-'));
  const prTypes = ['opened', 'reopened', 'synchronize', 'ready_for_review', 'converted_to_draft'];
  const reportingJobs = [
    [2, 'shell-coverage'], [2, 'powershell-coverage'],
    [3, 'impact'], [3, 'android-java-coverage'],
  ];
  const automaticJobs = [
    [0, 'impact'], [0, 'quality'], [0, 'quality-summary'], [0, 'other-platforms'], ...reportingJobs,
    [5, 'cpp-unit-tests'], [6, 'impact'], [6, 'contracts'], [6, 'ios-archive'],
  ];
  const mutations = [
    ...[0, 2, 3, 5, 6].flatMap((index) => [
      [index, (w) => { delete w.on.pull_request.types; }, 'missing PR event selection'],
      ...prTypes.map((type) => [index, (w) => {
        w.on.pull_request.types = prTypes.filter((value) => value !== type);
      }, `missing PR event ${type}`]),
      [index, (w) => { w.on.pull_request.types = [...prTypes, 'edited']; }, 'unexpected PR event'],
    ]),
    ...automaticJobs.flatMap(([index, job]) => [
      [index, (w) => { delete w.jobs[job].if; }, `${job} missing readiness guard`],
      ...[
        '${{ true }}',
        '${{ !github.event.pull_request.draft }}',
        "${{ github.event_name != 'pull_request' || github.event.pull_request.draft == false }}",
        "${{ github.event_name != 'pull_request' || toJSON(github.event.pull_request.draft) != 'true' }}",
        "${{ github.event_name != 'pull_request' || toJSON(github.event.pull_request.draft) == 'true' }}",
        "${{ toJSON(github.event.pull_request.draft) == 'false' }}",
      ].map((condition) => [index, (w) => {
        w.jobs[job].if = job === 'quality-summary'
          ? condition.replace('${{ ', '${{ always() && (').replace(' }}', ') }}')
          : condition;
      }, `${job} unsafe readiness guard: ${condition}`]),
    ]),
    [6, (w) => {
      w.jobs.impact.if = w.jobs.impact.if.replace(" && (github.event_name == 'workflow_dispatch' || github.repository == 'gcsagroup/aegis-browser')", '');
    }, 'iOS delivery validation must skip automatic fork runs'],
    [0, (w) => { w.jobs['quality-summary'].if = "${{ github.event_name != 'pull_request' || toJSON(github.event.pull_request.draft) == 'false' }}"; }, 'summary missing always()'],
    [0, (w) => { w.jobs['quality-summary'].if = '${{ always() }}'; }, 'summary ignores readiness'],
    [0, (w) => { w.jobs['quality-gate'] = w.jobs['quality-summary']; delete w.jobs['quality-summary']; }, 'skipped summary uses required check ID'],
    [0, (w) => { delete w.jobs['quality-summary'].name; }, 'summary missing conditional check name'],
    ...[
      'quality-gate',
      "${{ (github.event_name != 'pull_request' || toJSON(github.event.pull_request.draft) == 'false') && 'quality-gate' || 'quality-gate' }}",
      "${{ (github.event_name != 'pull_request' || github.event.pull_request.draft == false) && 'quality-gate' || 'quality-deferred-draft-or-missing-metadata' }}",
      "${{ !github.event.pull_request.draft && 'quality-gate' || 'quality-deferred-draft-or-missing-metadata' }}",
      "${{ (github.event_name != 'pull_request' || toJSON(github.event.pull_request.draft) == 'false') && 'quality-renamed' || 'quality-deferred-draft-or-missing-metadata' }}",
    ].map((name) => [0, (w) => { w.jobs['quality-summary'].name = name; }, 'unsafe required check name']),
    ...automaticJobs.filter(([, job]) => job !== 'quality-summary').map(([index, job]) =>
      [index, (w) => { w.jobs[job].name = 'quality-gate'; }, `${job} impersonates required check`]),
    ...['pull_request', 'push'].flatMap((event) => [
      [0, (w) => { w.on[event].branches = ['main']; }],
      [0, (w) => { w.on[event].branches = ['develop']; }],
      [0, (w) => { w.on[event].branches.push('feature'); }],
      [0, (w) => { w.on[event]['branches-ignore'] = ['develop']; }],
    ]),
    [0, (w) => { w.on.push.branches.push('releases/ios/1.0'); }, 'retired maintenance push'],
    [0, (w) => { w.on.push.branches.push('releases/ios/*'); }, 'wildcard maintenance admission'],
    [0, (w) => { w.on.pull_request.branches.push('releases/ios/1.0'); }, 'maintenance PR admission'],
    ...[
      "vars.AEGIS_WINDOWS_PR_RUNNER == 'aegis-windows-32'",
      "github.repository == 'gcsagroup/aegis-browser'",
      "github.event_name == 'pull_request'",
      "toJSON(github.event.pull_request.draft) == 'false'",
      'github.event.pull_request.head.repo.full_name == github.repository',
      "inputs.lane == 'windows'",
      "github.workflow_ref == format('gcsagroup/aegis-browser/.github/workflows/platform-gate.yml@{0}', github.ref)",
    ].map((guard) => [2, (w) => {
      const job = w.jobs['powershell-coverage'];
      job['runs-on'] = job['runs-on'].replace(guard + ' && ', '');
    }, `paid Windows route lacks ${guard}`]),
    [0, (w) => { w.concurrency.group = 'main'; }],
    [0, (w) => { w.concurrency['cancel-in-progress'] = true; }],
    [0, (w) => { w.jobs.quality.steps[0].uses = 'actions/checkout@v7'; }],
    [0, (w) => { w.jobs['quality-summary'].if = '${{ success() }}'; }],
    [0, (w) => { w.jobs['quality-summary'].needs = []; }],
    [0, (w) => { w.jobs['quality-summary'].needs.push('shell-coverage'); }],
    [0, (w) => { w.jobs.quality['runs-on'] = 'ubuntu-24.04'; }],
    ...[[0, 'quality'], [5, 'cpp-unit-tests']].flatMap(([index, job]) => [
      [index, (w) => { w.jobs[job]['runs-on'] = w.jobs[job]['runs-on'].replace("github.run_attempt == '1' && ", ''); }],
      [index, (w) => { w.jobs[job]['runs-on'] = w.jobs[job]['runs-on'].replace("github.repository != 'gcsagroup/aegis-browser' && ", ''); }],
      [index, (w) => { w.jobs[job]['runs-on'] = ['self-hosted', 'macOS', 'ARM64', 'aegis-test']; }],
      [index, (w) => { w.jobs[job]['runs-on'] = w.jobs[job]['runs-on'].replace("github.event.pull_request.head.repo.full_name == github.repository", 'true'); }],
      [index, (w) => { w.jobs[job]['runs-on'] = w.jobs[job]['runs-on'].replace("github.repository == vars.AEGIS_SELF_HOSTED_TEST_REPOSITORY", 'true'); }],
      [index, (w) => { w.jobs[job]['runs-on'] = w.jobs[job]['runs-on'].replace('aegis-test', 'aegis-upstream'); }],
    ]),
    ...['quality'].map(job => [0, (w) => {
      w.jobs[job]['runs-on'] = w.jobs[job]['runs-on'].replace(" && (github.event_name == 'pull_request' || github.ref == 'refs/heads/main' || github.ref == 'refs/heads/develop')", '');
    }, 'maintenance branch may not enter the private test runner']),
    ...[[0, 'quality'], [5, 'cpp-unit-tests']].flatMap(([index, job]) => [
      [index, (w) => { delete w.jobs[job].steps.find((step) => step.uses?.startsWith('actions/setup-python@')).if; }],
      [index, (w) => { w.jobs[job].steps.find((step) => step.name === 'Verify preinstalled Python on self-hosted runner').run = 'python3 --version'; }],
      [index, (w) => { w.jobs[job].steps.find((step) => step.name === 'Verify preinstalled Python on self-hosted runner')['continue-on-error'] = true; }],
      [index, (w) => { w.jobs[job].steps = w.jobs[job].steps.filter((step) => step.name !== 'Verify preinstalled Python on self-hosted runner'); }],
    ]),
    [0, (w) => { w.jobs.quality.if = '${{ false }}'; }],
    ...['${{ true }}', "${{ inputs.exercise == 'cloud-poc' }}", "${{ github.event_name != 'pull_request' }}"].map((condition) =>
      [6, (w) => { w.jobs['cloud-poc'].if = condition; }, 'cloud credentials require explicit canonical manual exercise']),
    [0, (w) => { w.jobs.quality.steps.find((step) => step.uses?.startsWith('pnpm/action-setup@')).with.dest = '~/setup-pnpm'; }],
    [5, (w) => { w.jobs.extra = structuredClone(w.jobs['cpp-unit-tests']); }],
    [0, (w) => { w.jobs.extra = structuredClone(w.jobs.quality); }],
    [0, (w) => { w.on.pull_request.paths = ['apps/browser/**']; }],
    ...['{}', '{"replacement":"success"}', '{"quality":"success"}', '{"quality":"${{ needs.quality.result }}","extra":"success"}'].map((value) =>
      [0, (w) => { w.jobs['quality-summary'].steps[1].env.REQUIRED_RESULTS = value; }]),
    [0, (w) => { w.jobs['quality-summary'].steps[1].run += ' || true'; }],
    [0, (w) => { w.jobs['quality-summary'].steps[1].if = '${{ false }}'; }],
    [0, (w) => { delete w.jobs['other-platforms']['continue-on-error']; }, 'advisory job can fail the workflow'],
    [0, (w) => { w.jobs['other-platforms'].steps.at(-1)['continue-on-error'] = true; }, 'advisory step must retain its failure'],
    ...['impact', 'quality', 'quality-summary'].map(job =>
      [0, (w) => { w.jobs[job]['continue-on-error'] = true; }, `${job} ignores failure`]),
    ...[2, 3].flatMap((index) => [
      [index, (w) => { delete w.on.push; }, 'reporting loses post-merge coverage'],
      [index, (w) => { delete w.on.workflow_dispatch; }, 'reporting loses manual diagnostics'],
      [index, (w) => { w.on.push.branches = ['main']; }, 'reporting misses develop pushes'],
      [index, (w) => { w.on.pull_request.branches.push('feature'); }, 'reporting admits unrelated PR base'],
      [index, (w) => { w.on.push['tags-ignore'] = ['**']; }, 'reporting must specify only branch pushes'],
      [index, (w) => { w.concurrency.group = 'report'; }, 'reporting loses SHA-specific concurrency'],
      [index, (w) => { w.concurrency['cancel-in-progress'] = true; }, 'an automatic push must not cancel another push'],
    ]),
    ...[1, 2, 3].map(index => [index, (w) => {
      w.permissions.contents = 'write';
    }, 'coverage workflow must have read-only permissions']),
    ...[[1, 'ios-coverage'], ...reportingJobs].flatMap(([index, job]) => [
      [index, (w) => { w.jobs[job]['continue-on-error'] = true; }, `${job} ignores failure`],
      [index, (w) => { w.jobs[job].permissions = {contents: 'write'}; }, `${job} gains write permissions`],
      [index, (w) => {
        const checkout = w.jobs[job].steps.find(step => step.uses?.startsWith('actions/checkout@'));
        checkout.with['persist-credentials'] = true;
      }, `${job} retains checkout credentials`],
      [index, (w) => {
        const checkout = w.jobs[job].steps.find(step => step.uses?.startsWith('actions/checkout@'));
        checkout.uses = 'actions/checkout@v7';
      }, `${job} uses an unpinned action`],
    ]),
    ...reportingJobs.map(([index, job]) => [index, (w) => {
      w.jobs[job]['runs-on'] = ['self-hosted', 'macOS', 'ARM64', 'aegis-test'];
    }, `${job} must run on the declared hosted platform`]),
    [1, (w) => { w.on.push = {branches: ['main']}; }, 'iOS coverage remains manual'],
    [2, (w) => { w.on.push.paths = ['apps/browser/**']; }, 'desktop reports must also cover shared changes'],
    [3, (w) => { w.on.push.paths = ['apps/browser/**']; }, 'Android routing must inspect the complete push diff'],
    [3, (w) => { delete w.jobs['android-java-coverage'].needs; }, 'emulator allocation must wait for routing'],
    [3, (w) => { w.jobs.impact.outputs.pr_base = '${{ github.event.pull_request.base.sha }}'; }, 'router must emit the exact merge base'],
    [3, (w) => { w.jobs['android-java-coverage'].env.AEGIS_PR_HEAD_SHA = '${{ github.event.pull_request.head.sha }}'; }, 'report must use the verified second parent'],
    [3, (w) => {
      const step = w.jobs['android-java-coverage'].steps.find((entry) => entry.name === 'Run six fixtures and collect real Java coverage');
      delete step.run;
      step.uses = 'reactivecircus/android-emulator-runner@a421e43855164a8197daf9d8d40fe71c6996bb0d';
    }, 'old emulator action injects a key before AVD admission'],
    ...[60, 180].map((minutes) => [1, (w) => { w.jobs['ios-coverage']['timeout-minutes'] = minutes; }]),
    [1, (w) => { w.jobs['ios-coverage'].steps[1].with['node-version'] = '22.23.0'; }],
    [4, (w) => { w.on.pull_request_target.branches = ['main']; }],
    [4, (w) => { w.on.pull_request = {}; }],
    [4, (w) => { w.permissions.contents = 'write'; }],
    [4, (w) => { w.permissions['pull-requests'] = 'read'; }],
    [4, (w) => { w.jobs['normalize-title'].steps[0].with.ref = '${{ github.event.pull_request.head.sha }}'; }],
    [4, (w) => { w.jobs['normalize-title'].steps[0].with['persist-credentials'] = true; }],
    [4, (w) => { w.jobs['normalize-title'].steps[1].uses = 'actions/github-script@v8'; }],
    [4, (w) => { w.jobs['normalize-title'].steps[1].with['github-token'] = '${{ secrets.GITHUB_TOKEN }}'; }],
    [4, (w) => { w.jobs['normalize-title'].steps.push({name: 'unsafe', run: 'node candidate.mjs'}); }],
    [7, (w) => { w.on.pull_request_target.types.push('synchronize'); }, 'only auto-merge enablement is admitted'],
    [7, (w) => { w.on.pull_request_target.branches = ['main']; }, 'must cover both integration branches'],
    [7, (w) => { w.permissions.contents = 'write'; }, 'contents must stay read-only'],
    [7, (w) => { w.concurrency['cancel-in-progress'] = true; }, 'a mutation must complete before the next run'],
    [7, (w) => { delete w.jobs['enforce-merge-method'].if; }, 'do not allocate a runner for cross-repository PRs'],
    [7, (w) => { w.jobs['enforce-merge-method'].steps[0].with.ref = '${{ github.event.pull_request.head.sha }}'; }, 'only the trusted base can execute'],
    [7, (w) => { w.jobs['enforce-merge-method'].steps[1].with.ref = 'refs/pull/1/merge'; }, 'main cannot execute a PR merge ref'],
    [7, (w) => { delete w.jobs['enforce-merge-method'].steps[0].if; }, 'checkout must match the PR target'],
    [7, (w) => { w.jobs['enforce-merge-method'].steps[0].with['persist-credentials'] = true; }, 'checkout may not persist credentials'],
    [7, (w) => { w.jobs['enforce-merge-method'].steps.at(-1).uses = 'actions/github-script@v8'; }, 'pin the metadata action'],
    [7, (w) => { w.jobs['enforce-merge-method'].steps.at(-1).with['github-token'] = '${{ secrets.APP_TOKEN }}'; }, 'do not expose repository secrets'],
    [7, (w) => { w.jobs['enforce-merge-method'].steps.at(-1).with.script += 'process.exit(0);'; }, 'only invoke the trusted guard'],
  ];
  try {
    const fixtures = paths.map((path, index) => index < fixedPaths.length ? null :
      join(directory, '.github/workflows', basename(path)));
    mkdirSync(dirname(fixtures[6]), {recursive: true});
    for (const [index, path] of fixtures.entries()) {
      if (path) writeFileSync(path, readFileSync(paths[index]));
    }
    const control = validate(fixedPaths, directory);
    assert.equal(control.status, 0, control.stderr);
    for (const [number, [index, mutate, reason]] of mutations.entries()) {
      const copy = structuredClone(originals[index]);
      mutate(copy);
      const fixture = fixtures[index];
      const path = fixture ?? join(directory, `mutation-${number}.yml`);
      writeFileSync(path, YAML.stringify(copy));
      const args = [...fixedPaths];
      if (!fixture) args[index] = path;
      assert.notEqual(validate(args, fixture ? directory : root).status, 0, `workflow mutation ${number} (${paths[index]}: ${reason ?? 'existing contract'}) unexpectedly passed`);
      if (fixture) writeFileSync(path, readFileSync(paths[index]));
    }
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});

test('Mac quality chain retains shared tests and isolates platform-specific execution', () => {
  const rootScripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;
  const browserScripts = JSON.parse(readFileSync(join(root, 'apps/browser/package.json'), 'utf8')).scripts;
  const fullQuality = readFileSync(join(scripts, 'run-quality.mjs'), 'utf8');
  const browserScriptQualityChecks = readFileSync(
    join(root, 'apps/browser/scripts/run-script-quality-checks.sh'),
    'utf8',
  );
  assert.doesNotMatch(rootScripts['quality:fast'], /test:android|test:model-relay|test:winrm/u);
  assert.match(fullQuality, /await command\('android-release-python-tests', 'python3', \['-B', 'scripts\/ci\/run-android-release-tests\.py'\]\)/u);
  assert.match(fullQuality, /await command\('ci-tests', 'corepack', \['pnpm', 'run', 'ci:test'\]/u);
  assert.match(rootScripts['ci:test'], /scripts\/ci\/tests\/\*\.test\.mjs/u);
  for (const name of ['test:scripts', 'test:agent-ui', 'test:local-model']) assert.ok(rootScripts['quality:fast'].includes(name));
  assert.match(browserScripts['test:local-model'], /verify-agent-local-model_test/u);
  assert.equal(browserScripts['test:scripts'], 'bash ./scripts/run-script-quality-checks.sh');
  assert.doesNotMatch(browserScriptQualityChecks, /package-android|winrm-model-relay/u);
  for (const name of ['patch-series-format-regression_test.sh', 'test-aegis-access-native.sh', 'sign-chromium-app_test.sh', 'fetch-toolchain_test.sh', 'verify-agent-local-model.mjs']) assert.ok(browserScriptQualityChecks.includes(name));
  assert.match(browserScriptQualityChecks, /run_check 'patch series regression fixtures'/u);
  assert.equal(rootScripts['quality:other-platforms'], 'corepack pnpm run quality:android && corepack pnpm run quality:windows');
  for (const name of ['test:android-target', 'test:android-ui', 'test:scripts:android']) assert.ok(rootScripts['quality:android'].includes(name));
  assert.doesNotMatch(rootScripts['quality:android'], /winrm/u);
  assert.equal(rootScripts['quality:windows'], 'corepack pnpm --filter @gcsa-aegis/browser test:winrm-model-relay');
  assert.doesNotMatch(rootScripts['ci:test'], /platform-tests|quality:linux/u);
  assert.equal(rootScripts['quality:linux'], 'node --test scripts/ci/platform-tests/kcov-fixture.test.mjs scripts/ci/tests/shell-coverage.test.mjs');
});

test('required Android Python runner requires suite success and a complete Android case', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'aegis-android-release-tests-'));
  const release = join(cwd, 'scripts/release');
  const fixture = 'test_android_fixture.py';
  const runner = join(scripts, 'run-android-release-tests.py');
  const execute = () => run('python3', ['-B', runner], {cwd});
  const syncCase = `import unittest

class AndroidReleaseTest(unittest.TestCase):`;
  const passing = `${syncCase}
    def test_release(self):
        self.assertTrue(True)
`;
  const skippedSubtest = `        with self.subTest(case="skipped"):
            self.skipTest("fixture skip")`;
  const partialBody = `        with self.subTest(case="passed"):
            self.assertTrue(True)
${skippedSubtest}`;
  const asyncCase = `import asyncio
import unittest

class AndroidReleaseTest(unittest.IsolatedAsyncioTestCase):`;
  const noCompleteCase = /No complete Android release tests passed/u;
  try {
    const nested = join(release, 'non_package');
    mkdirSync(nested, {recursive: true});
    writeFileSync(join(nested, fixture), passing);
    writeFileSync(join(release, 'test_ios_fixture.py'), passing.replace('AndroidReleaseTest', 'IOSReleaseTest'));
    const empty = execute();
    assert.equal(empty.status, 1, empty.stderr);
    assert.match(empty.stderr, /No Android release tests discovered/u);

    for (const [name, source, exitCode, output] of [
      ['complete case', passing, 0, /Ran 1 test\b/u],
      ['failure alongside a complete case', `${passing}
    def test_failure(self):
        self.fail("fixture test failed")
`, 1, /AssertionError: fixture test failed/u],
      ['load error', 'raise ImportError("fixture suite could not load")\n', 1, /ImportError: fixture suite could not load/u],
      ['whole case skipped', passing.replace('self.assertTrue(True)', 'self.skipTest("fixture skip")'), 1, noCompleteCase],
      ['expected failure only', `${syncCase}
    @unittest.expectedFailure
    def test_release(self):
        self.fail("fixture expected failure")
`, 1, noCompleteCase],
      ['partial body', passing.replace('        self.assertTrue(True)', partialBody), 1, noCompleteCase],
      ['complete case with partial and skipped siblings', `${passing}
    def test_partial(self):
${partialBody}

    def test_skipped(self):
        self.skipTest("fixture skip")
`, 0, /OK \(skipped=2\)/u],
      ['partial body in a fresh context', `from contextvars import Context
${syncCase}
    def test_release(self):
        Context().run(self.check_subtests)

    def check_subtests(self):
${partialBody}
`, 1, noCompleteCase],
      ['complete async case in a fresh context', `from contextvars import Context
${asyncCase}
    async def test_release(self):
        await asyncio.sleep(0)
        Context().run(self.check_subtest)

    def check_subtest(self):
        with self.subTest(case="passed"):
            self.assertTrue(True)
`, 0, /Ran 1 test\b/u],
      ['setup subtest before whole case skip', `${syncCase}
    def setUp(self):
        with self.subTest(case="setup"):
            self.assertTrue(True)
        self.skipTest("fixture skip")

    def test_release(self):
        self.fail("fixture body must not run")
`, 1, noCompleteCase],
      ['partial setup', `${syncCase}
    def setUp(self):
        with self.subTest(case="setup"):
            self.assertTrue(True)
        with self.subTest(case="setup-skipped"):
            self.skipTest("fixture skip")

    def test_release(self):
        self.fail("fixture body must not run")
`, 1, noCompleteCase],
      ['teardown subtest using the body’s asyncio runner', `import asyncio
${syncCase}
    def test_release(self):
        self.runner = asyncio.Runner()
        self.addCleanup(self.runner.close)
        self.runner.run(asyncio.sleep(0))
${skippedSubtest}

    def tearDown(self):
        self.runner.run(self.report_subtest())

    async def report_subtest(self):
        with self.subTest(case="teardown"):
            self.assertTrue(True)
`, 1, noCompleteCase],
      ['background subtest from async setup', `${asyncCase}
    async def asyncSetUp(self):
        async def report_subtest():
            await asyncio.sleep(0)
            with self.subTest(case="setup-task"):
                self.assertTrue(True)

        self.setup_task = asyncio.create_task(report_subtest())

    async def test_release(self):
        await self.setup_task
${skippedSubtest}
`, 1, noCompleteCase],
      ['background subtest from async body', `${asyncCase}
    async def test_release(self):
        async def report_subtest():
            with self.subTest(case="child-task"):
                self.assertTrue(True)

        await asyncio.create_task(report_subtest())
${skippedSubtest}
`, 1, noCompleteCase],
    ]) {
      writeFileSync(join(release, fixture), source);
      const result = execute();
      assert.equal(result.status, exitCode, `${name}\n${result.stderr}`);
      assert.match(result.stderr, output, `${name}\n${result.stderr}`);
    }
  } finally {
    rmSync(cwd, {recursive: true, force: true});
  }
});

test('native classification is NUL-safe, rename-safe, and conservative for unknown production paths', () => {
  const cwd = initRepo();
  writeFileSync(join(cwd, 'README.md'), 'base\n');
  const base = commitAll(cwd, 'base');
  mkdirSync(join(cwd, 'docs'), {recursive: true});
  writeFileSync(join(cwd, 'docs', 'guide.md'), 'docs\n');
  const docsHead = commitAll(cwd, 'docs');
  let result = run(process.execPath, [join(scripts, 'classify-native-changes.mjs'), '--base', base, '--head', docsHead, '--repo', cwd]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'NOT_APPLICABLE');
  mkdirSync(join(cwd, 'apps/browser/overlay/components/aegis'), {recursive: true});
  writeFileSync(join(cwd, 'apps/browser/overlay/components/aegis/change.cc'), 'native\n');
  const nativeHead = commitAll(cwd, 'native');
  result = run(process.execPath, [join(scripts, 'classify-native-changes.mjs'), '--base', base, '--head', nativeHead, '--repo', cwd]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'REQUIRED');

  const unicodeRepo = initRepo();
  writeFileSync(join(unicodeRepo, 'README.md'), 'base\n');
  const unicodeBase = commitAll(unicodeRepo, 'base');
  mkdirSync(join(unicodeRepo, 'apps/browser/overlay/components/aegis'), {recursive: true});
  writeFileSync(join(unicodeRepo, 'apps/browser/overlay/components/aegis/中文.cc'), 'native\n');
  result = run(process.execPath, [join(scripts, 'classify-native-changes.mjs'), '--base', unicodeBase, '--head', 'HEAD', '--repo', unicodeRepo, '--include-worktree'], {cwd: unicodeRepo});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'REQUIRED');

  const renameRepo = initRepo();
  mkdirSync(join(renameRepo, 'apps/browser/overlay/components/aegis'), {recursive: true});
  writeFileSync(join(renameRepo, 'apps/browser/overlay/components/aegis/original.cc'), 'native\n');
  const renameBase = commitAll(renameRepo, 'base native file');
  mkdirSync(join(renameRepo, 'docs'), {recursive: true});
  git(renameRepo, 'mv', 'apps/browser/overlay/components/aegis/original.cc', 'docs/guide.md');
  const renameHead = commitAll(renameRepo, 'rename native into docs');
  result = run(process.execPath, [join(scripts, 'classify-native-changes.mjs'), '--base', renameBase, '--head', renameHead, '--repo', renameRepo]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'REQUIRED');

  const iosRepo = initRepo();
  writeFileSync(join(iosRepo, 'README.md'), 'base\n');
  const iosBase = commitAll(iosRepo, 'base');
  mkdirSync(join(iosRepo, 'apps/ios/AgentKit'), {recursive: true});
  writeFileSync(join(iosRepo, 'apps/ios/AgentKit/AgentBroker.swift'), 'production\n');
  const iosHead = commitAll(iosRepo, 'ios production');
  result = run(process.execPath, [join(scripts, 'classify-native-changes.mjs'), '--base', iosBase, '--head', iosHead, '--repo', iosRepo]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'REVIEW_REQUIRED');
});

test('ESLint flat configuration accepts valid CI code and rejects a correctness error', () => {
  const directory = mkdtempSync(join(scripts, 'lint-fixture-'));
  try {
    const valid = join(directory, 'valid.mjs');
    const invalid = join(directory, 'invalid.mjs');
    writeFileSync(valid, 'export const answer = 42;\n');
    writeFileSync(invalid, 'export const answer = missingIdentifier;\n');
    let result = run(join(root, 'node_modules/.bin/eslint'), ['--config', join(root, 'eslint.config.mjs'), valid]);
    assert.equal(result.status, 0, result.stderr);
    result = run(join(root, 'node_modules/.bin/eslint'), ['--config', join(root, 'eslint.config.mjs'), invalid]);
    assert.notEqual(result.status, 0, 'ESLint accepted an undefined identifier');
    assert.match(result.stdout, /no-undef/u);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});

test('coverage validator accepts current complete production LCOV', () => {
  const fixture = createCoverageFixture();
  try {
    const result = run(process.execPath, [
      join(scripts, 'validate-coverage.mjs'),
      '--coverage-dir', fixture.coverageDirectory,
      '--source-root', fixture.sourceDirectory,
    ]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.productionFiles, 2);
    assert.equal(report.reportedFiles, 2);
  } finally {
    rmSync(fixture.directory, {recursive: true, force: true});
  }
});

test('LLVM LCOV summary superset is opt-in and cannot hide uncovered lines', () => {
  const fixture = createCoverageFixture();
  try {
    const llvmLcov = coverageRecord(fixture.sourcePaths[0])
      .replace('LF:1\nLH:1', 'LF:2\nLH:2');
    assert.throws(
      () => parseLcov(llvmLcov, fixture.sourceDirectory),
      /line totals do not match DA data/u,
    );
    const parsed = parseLcov(
      llvmLcov,
      fixture.sourceDirectory,
      {allowLineSummarySuperset: true},
    );
    assert.deepEqual(parsed.totals.lines, {total: 2, covered: 2, pct: 100});

    const hiddenUncovered = llvmLcov.replace('LH:2', 'LH:1');
    assert.throws(
      () => parseLcov(
        hiddenUncovered,
        fixture.sourceDirectory,
        {allowLineSummarySuperset: true},
      ),
      /DA data exceeds line summary totals/u,
    );
  } finally {
    rmSync(fixture.directory, {recursive: true, force: true});
  }
});

test('Python 无函数文件可省略函数汇总，但残缺汇总或函数记录仍须拒绝', () => {
  const fixture = createCoverageFixture();
  try {
    const source = coverageRecord(fixture.sourcePaths[0]).replace('FNF:1\nFNH:1\n', '');
    const options = {allowEmptyFunctionSummary: true};
    assert.throws(() => parseLcov(source, fixture.sourceDirectory), /invalid functions totals/u);
    const parsed = parseLcov(source, fixture.sourceDirectory, options);
    assert.deepEqual(parsed.totals.functions, {total: 0, covered: 0, pct: 100});
    assert.deepEqual(parsed.totals.lines, {total: 1, covered: 1, pct: 100});
    for (const malformed of [
      source.replace('DA:1,1', 'FNF:1\nDA:1,1'),
      source.replace('DA:1,1', 'FNH:1\nDA:1,1'),
      ...['FN:1,main', 'FNDA:1,main', 'FNL:0,1,2', 'FNA:0,1,main'].map(
        (record) => source.replace('DA:1,1', `${record}\nDA:1,1`),
      ),
    ]) {
      assert.throws(() => parseLcov(malformed, fixture.sourceDirectory, options), /invalid functions totals/u);
    }
    assert.throws(
      () => parseLcov(source.replace('BRF:0\nBRH:0\n', ''), fixture.sourceDirectory, options),
      /invalid branches totals/u,
    );
  } finally {
    rmSync(fixture.directory, {recursive: true, force: true});
  }
});

test('coverage validator rejects missing, empty, corrupt, unsafe, stale, and incomplete reports', () => {
  const cases = [
    ['missing', (fixture) => unlinkSync(join(fixture.coverageDirectory, 'lcov.info'))],
    ['empty', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), '')],
    ['corrupt', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), 'not-lcov\n')],
    ['unterminated', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), fixture.sourcePaths.map(coverageRecord).join('').replace(/end_of_record\n$/u, ''))],
    ['duplicate DA', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), fixture.sourcePaths.map((path) => coverageRecord(path).replace('LF:1', 'DA:1,1\nLF:2')).join(''))],
    ['contradictory line totals', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), fixture.sourcePaths.map((path) => coverageRecord(path).replace('LH:1', 'LH:0')).join(''))],
    ['absolute source', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), coverageRecord(join(fixture.sourceDirectory, 'covered.ts')))],
    ['escaping source', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), coverageRecord('../outside.ts'))],
    ['nonexistent source', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), coverageRecord(`${relative(root, fixture.sourceDirectory).split(sep).join('/')}/missing.ts`))],
    ['missing untested production file', (fixture) => writeFileSync(join(fixture.coverageDirectory, 'lcov.info'), coverageRecord(fixture.sourcePaths[0]))],
    ['extra test source', (fixture) => {
      const testPath = join(fixture.sourceDirectory, 'covered.test.ts');
      writeFileSync(testPath, 'export const fixture = true;\n');
      writeFileSync(
        join(fixture.coverageDirectory, 'lcov.info'),
        `${fixture.sourcePaths.map(coverageRecord).join('')}${coverageRecord(relative(root, testPath).split(sep).join('/'))}`,
      );
    }],
    ['stale', (fixture) => {
      const old = new Date('2020-01-01T00:00:00Z');
      utimesSync(join(fixture.coverageDirectory, 'lcov.info'), old, old);
      utimesSync(join(fixture.coverageDirectory, 'coverage-summary.json'), old, old);
    }],
    ['impossible JSON totals', (fixture) => {
      const path = join(fixture.coverageDirectory, 'coverage-summary.json');
      const summary = JSON.parse(readFileSync(path, 'utf8'));
      summary.total.lines.covered = 3;
      writeFileSync(path, `${JSON.stringify(summary)}\n`);
    }],
    ['JSON and LCOV disagree', (fixture) => {
      const path = join(fixture.coverageDirectory, 'coverage-summary.json');
      const summary = JSON.parse(readFileSync(path, 'utf8'));
      summary.total.lines = {total: 3, covered: 2, pct: 66.66};
      writeFileSync(path, `${JSON.stringify(summary)}\n`);
    }],
  ];
  for (const [name, mutate] of cases) {
    const fixture = createCoverageFixture();
    try {
      mutate(fixture);
      const args = [
        join(scripts, 'validate-coverage.mjs'),
        '--coverage-dir', fixture.coverageDirectory,
        '--source-root', fixture.sourceDirectory,
      ];
      if (name === 'stale') args.push('--not-before', '2026-01-01T00:00:00Z');
      const result = run(process.execPath, args);
      assert.notEqual(result.status, 0, `${name} coverage unexpectedly passed`);
    } finally {
      rmSync(fixture.directory, {recursive: true, force: true});
    }
  }
});

test('V8 raw validator requires real production Node subprocess evidence', () => {
  const directory = mkdtempSync(join(root, '.artifacts', 'v8-raw-validator-'));
  try {
    const urls = [
      'apps/browser/scripts/verify-agent-runtime.mjs',
      'scripts/check-repo-contracts.mjs',
    ].map((path) => pathToFileURL(join(root, path)).href);
    writeFileSync(join(directory, 'coverage-valid.json'), `${JSON.stringify({result: urls.map((url) => ({url}))})}\n`);
    let result = run(process.execPath, [join(scripts, 'validate-v8-raw.mjs'), '--raw-dir', directory]);
    assert.equal(result.status, 0, result.stderr);
    const empty = join(directory, 'coverage-empty.json');
    writeFileSync(empty, '');
    result = run(process.execPath, [join(scripts, 'validate-v8-raw.mjs'), '--raw-dir', directory]);
    assert.notEqual(result.status, 0, 'An empty report alongside valid coverage unexpectedly passed');
    assert.match(result.stderr, /invalid JSON: coverage-empty\.json/u);
    assert.equal(readFileSync(empty).length, 0, 'Validation must preserve the invalid evidence');
    unlinkSync(empty);
    writeFileSync(join(directory, 'coverage-valid.json'), `${JSON.stringify({result: [{url: urls[0]}]})}\n`);
    result = run(process.execPath, [join(scripts, 'validate-v8-raw.mjs'), '--raw-dir', directory]);
    assert.notEqual(result.status, 0, 'V8 report missing an executed production subprocess unexpectedly passed');
    writeFileSync(join(directory, 'coverage-valid.json'), '{broken\n');
    result = run(process.execPath, [join(scripts, 'validate-v8-raw.mjs'), '--raw-dir', directory]);
    assert.notEqual(result.status, 0, 'Corrupt V8 raw coverage unexpectedly passed');
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});

test('quality entrypoint refuses existing or symlinked report paths without deleting sentinels', () => {
  const cwd = initRepo();
  mkdirSync(join(cwd, 'scripts/ci'), {recursive: true});
  cpSync(join(scripts, 'run-quality.mjs'), join(cwd, 'scripts/ci/run-quality.mjs'));
  cpSync(join(scripts, 'common.mjs'), join(cwd, 'scripts/ci/common.mjs'));
  writeFileSync(join(cwd, '.gitignore'), '.artifacts/\n');
  const base = commitAll(cwd, 'fixture');
  const existing = join(cwd, '.artifacts/ci/existing');
  mkdirSync(existing, {recursive: true});
  const existingSentinel = join(existing, 'sentinel.txt');
  writeFileSync(existingSentinel, 'preserve existing report\n');
  let result = run(process.execPath, [
    join(cwd, 'scripts/ci/run-quality.mjs'), '--scope', 'full', '--base', base,
    '--report-dir', '.artifacts/ci/existing',
  ], {cwd});
  assert.notEqual(result.status, 0, 'Existing report directory unexpectedly passed');
  assert.equal(readFileSync(existingSentinel, 'utf8'), 'preserve existing report\n');

  const outside = mkdtempSync(join(tmpdir(), 'aegis-report-outside-'));
  try {
    const outsideSentinel = join(outside, 'sentinel.txt');
    writeFileSync(outsideSentinel, 'preserve outside report\n');
    symlinkSync(outside, join(cwd, '.artifacts/ci/escape'));
    result = run(process.execPath, [
      join(cwd, 'scripts/ci/run-quality.mjs'), '--scope', 'full', '--base', base,
      '--report-dir', '.artifacts/ci/escape/new-report',
    ], {cwd});
    assert.notEqual(result.status, 0, 'Symlinked report ancestor unexpectedly passed');
    assert.equal(readFileSync(outsideSentinel, 'utf8'), 'preserve outside report\n');
    assert.equal(existsSync(join(outside, 'new-report')), false);
  } finally {
    rmSync(outside, {recursive: true, force: true});
  }
});

test('quality entrypoint returns nonzero and writes FAIL when the test command fails', () => {
  const cwd = initRepo();
  mkdirSync(join(cwd, 'scripts/ci'), {recursive: true});
  mkdirSync(join(cwd, 'fake-bin'), {recursive: true});
  mkdirSync(join(cwd, 'packages/core'), {recursive: true});
  mkdirSync(join(cwd, 'apps/browser'), {recursive: true});
  cpSync(join(scripts, 'run-quality.mjs'), join(cwd, 'scripts/ci/run-quality.mjs'));
  cpSync(join(scripts, 'common.mjs'), join(cwd, 'scripts/ci/common.mjs'));
  cpSync(join(scripts, 'check-license-metadata.mjs'), join(cwd, 'scripts/ci/check-license-metadata.mjs'));
  cpSync(join(root, 'LICENSE'), join(cwd, 'LICENSE'));
  cpSync(join(root, 'THIRD_PARTY_NOTICES.md'), join(cwd, 'THIRD_PARTY_NOTICES.md'));
  for (const name of ['CHROMIUM_VERSION', 'CHROMIUM_COMMIT']) {
    cpSync(join(root, 'apps/browser', name), join(cwd, 'apps/browser', name));
  }
  for (const path of ['package.json', 'packages/core/package.json', 'apps/browser/package.json']) {
    writeFileSync(join(cwd, path), '{"license":"Apache-2.0"}\n');
  }
  symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'));
  writeFileSync(join(cwd, '.gitignore'), '.artifacts/\n');
  const fake = (name, source) => {
    const path = join(cwd, 'fake-bin', name);
    writeFileSync(path, `#!/bin/sh\n${source}\n`);
    chmodSync(path, 0o755);
  };
  fake('pnpm', 'if [ "$1" = "--version" ]; then echo 9.15.0; exit 0; fi\nif [ "$1" = "install" ]; then exit 0; fi\nexit 0');
  fake('corepack', 'if [ "$1" = "pnpm" ] && [ "$2" = "--version" ]; then echo 9.15.0; exit 0; fi\nif [ "$1" = "pnpm" ] && [ "$2" = "run" ] && [ "$3" = "quality:fast" ]; then exit 23; fi\nexit 0');
  fake('python3', 'if [ "$1" = "--version" ]; then echo "Python 3.11.9"; exit 0; fi\nif [ "$1" = "-m" ] && [ "$2" = "venv" ]; then mkdir -p "$3/bin"; printf "#!/bin/sh\\nexit 0\\n" > "$3/bin/python"; printf "#!/bin/sh\\necho \\"Coverage.py, version 7.16.1\\"\\nexit 0\\n" > "$3/bin/coverage"; chmod +x "$3/bin/python" "$3/bin/coverage"; exit 0; fi\nexit 0');
  fake('rg', 'echo "ripgrep 14.1.1"');
  fake('clang++', 'echo "clang version 21.0.0"');
  const base = commitAll(cwd, 'fixture');
  const reportDirectory = join(cwd, '.artifacts/ci/failure');
  const result = run(process.execPath, [
    join(cwd, 'scripts/ci/run-quality.mjs'), '--scope', 'full', '--base', base,
    '--report-dir', '.artifacts/ci/failure',
  ], {cwd, env: {
    GITHUB_ACTIONS: 'false',
    PATH: `${join(cwd, 'fake-bin')}:${process.env.PATH}`,
  }});
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(join(reportDirectory, 'report.json')), true, `${result.stdout}\n${result.stderr}`);
  const report = JSON.parse(readFileSync(join(reportDirectory, 'report.json'), 'utf8'));
  assert.equal(report.result, 'FAIL');
  assert.equal(report.checks.find((check) => check.name === 'quality:fast')?.result, 'FAIL');
});
