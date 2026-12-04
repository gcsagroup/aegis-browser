import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {parse} from 'yaml';

const legacyWorkflowPath = '.github/workflows/ios-geosite-refresh.yml';
const workflowPath = '.github/workflows/ios-geosite-refresh-upstream.yml';
const workflow = parse(readFileSync(workflowPath, 'utf8'));
const publisher = resolve('scripts/release/ios-geosite-publish.sh');
const upstream = 'gcsagroup/aegis-browser';
const fork = 'quinn521/aegis-browser';
const tag = '20261204000000';
const branch = 'feat/upstream-geosite-refresh-' + tag;
const ref = 'refs/heads/' + branch;
const expression = text => '$' + '{{ ' + text + ' }}';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'geosite-workflow-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  return root;
}

test('the fork weekly workflow is byte-identical to the pre-cutover workflow', () => {
  const bytes = readFileSync(legacyWorkflowPath);
  // Pin the develop version immediately before the upstream workflow was added.
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    'a8ef4e2786d80e3b55290decca160d4e4c578ddad7b246a37a2c309d583483f1');
  const legacy = parse(bytes.toString('utf8'));
  assert.deepEqual(legacy.on.schedule, [{cron: '23 4 * * 1'}]);
  assert.notEqual(workflow.name, legacy.name);
  assert.notEqual(workflow.concurrency.group, legacy.concurrency.group);
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
  assert.notEqual(workflowPath, legacyWorkflowPath);
});

test('upstream main refreshes by manual dispatch or every Monday at 00:30 UTC after cutover', t => {
  const {cutover, refresh} = workflow.jobs;
  assert.equal(cutover.if, expression("github.repository == 'gcsagroup/aegis-browser' && github.ref == 'refs/heads/main'"));
  assert.deepEqual(workflow.on, {schedule: [{cron: '30 0 * * 1'}], workflow_dispatch: null});
  assert.deepEqual(workflow.permissions, {});
  assert.equal(cutover.permissions, undefined);
  assert.deepEqual(cutover.outputs, {ready: expression('steps.cutover.outputs.ready')});
  assert.equal(refresh.needs, 'cutover');
  assert.equal(refresh.if, expression("needs.cutover.outputs.ready == 'true'"));
  assert.deepEqual(refresh.permissions, {contents: 'read', 'pull-requests': 'read'});
  assert.equal(refresh.steps[0].with['persist-credentials'], false);
  assert.match(refresh.steps.find(step => step.id === 'refresh').run,
    /ios-refresh-geosite\.py[\s\S]*git diff --quiet[\s\S]*test_ios_geosite_release\.py[\s\S]*third_party_notices\.py check/u);

  const root = workspace(t);
  writeFileSync(join(root, 'curl'), [
    '#!/bin/sh',
    'printf "%s\\n" "$*" >> "$LEGACY_CALLS"',
    '[ "$*" = "--disable --fail --silent --show-error --max-time 20 https://api.github.com/repos/quinn521/aegis-browser/actions/workflows/ios-geosite-refresh.yml" ] || exit 1',
    'cat "$LEGACY_RESPONSE"',
    'exit "$LEGACY_API_STATUS"',
    '',
  ].join('\n'), {mode: 0o755});
  const output = join(root, 'output');
  const legacyResponse = join(root, 'legacy.json');
  const legacyCalls = join(root, 'legacy-calls');
  const evaluate = ({event = 'schedule', legacy = {path: legacyWorkflowPath, state: 'disabled_manually'},
    legacyApiStatus = 0} = {}) => {
    writeFileSync(output, '');
    writeFileSync(legacyResponse, JSON.stringify(legacy));
    writeFileSync(legacyCalls, '');
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', cutover.steps[0].run], {
      encoding: 'utf8',
      env: {PATH: root + ':' + process.env.PATH, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output,
        LEGACY_RESPONSE: legacyResponse, LEGACY_CALLS: legacyCalls, LEGACY_API_STATUS: String(legacyApiStatus)},
    });
    return {...result, output: readFileSync(output, 'utf8'), legacyCalls: readFileSync(legacyCalls, 'utf8')};
  };

  const dispatch = evaluate({event: 'workflow_dispatch', legacy: {path: legacyWorkflowPath, state: 'active'},
    legacyApiStatus: 1});
  assert.equal(dispatch.status, 0, dispatch.stderr);
  assert.equal(dispatch.output, 'ready=true\n');
  assert.equal(dispatch.legacyCalls, '');

  const unexpectedEvent = evaluate({event: 'push'});
  assert.equal(unexpectedEvent.status, 1);
  assert.equal(unexpectedEvent.output, '');
  assert.equal(unexpectedEvent.legacyCalls, '');

  const ready = evaluate();
  assert.equal(ready.status, 0, ready.stderr);
  assert.equal(ready.output, 'ready=true\n');
  assert.notEqual(ready.legacyCalls, '');

  for (const state of ['active', 'disabled_inactivity', 'disabled_fork']) {
    const paused = evaluate({legacy: {path: legacyWorkflowPath, state}});
    assert.equal(paused.status, 0, paused.stderr);
    assert.equal(paused.output, '');
    assert.notEqual(paused.legacyCalls, '');
    assert.match(paused.stdout, /after manual PR validation/u);
  }
  const unavailable = evaluate({legacyApiStatus: 1});
  assert.equal(unavailable.status, 1, unavailable.stdout);
  assert.equal(unavailable.output, '');
  assert.match(unavailable.stdout, /Could not verify the fork weekly GeoSite workflow state/u);
  for (const legacy of [{path: workflowPath, state: 'disabled_manually'}, {path: legacyWorkflowPath, state: 'unknown'}]) {
    const rejected = evaluate({legacy});
    assert.equal(rejected.status, 1, rejected.stdout);
    assert.equal(rejected.output, '');
  }
});

test('publication can push with the fork weekly active and hand off or open a PR without duplicates', t => {
  const {steps} = workflow.jobs.refresh;
  assert.equal(steps.find(step => step.id === 'publication').env.GH_TOKEN, expression('github.token'));
  assert.equal(steps.find(step => step.run?.endsWith('.sh push')).env.GH_TOKEN, expression('secrets.AEGIS_GEOSITE_FORK_TOKEN'));
  assert.equal(steps.find(step => step.run?.endsWith('.sh open')).env.GH_TOKEN, expression('secrets.AEGIS_GEOSITE_PR_TOKEN'));

  const root = workspace(t);
  const source = join(root, 'source');
  const upstreamGit = join(root, 'upstream');
  const forkGit = join(root, 'fork');
  const output = join(root, 'output');
  const summary = join(root, 'summary');
  const response = join(root, 'prs.json');
  const created = join(root, 'created.json');
  const env = {GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_TERMINAL_PROMPT: '0', PATH: root + ':' + process.env.PATH};
  const git = (cwd, ...args) => {
    const result = spawnSync('git', args, {cwd, env, encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const commit = (cwd, message) =>
    git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', message);
  git(root, 'init', '-b', 'main', source);
  mkdirSync(join(source, '.github/workflows'), {recursive: true});
  copyFileSync(workflowPath, join(source, workflowPath));
  writeFileSync(join(source, 'pins'), 'previous');
  git(source, 'add', '.');
  commit(source, 'base');
  const originalBase = git(source, 'rev-parse', 'HEAD');
  git(root, 'clone', '--bare', source, upstreamGit);
  git(root, 'clone', '--bare', source, forkGit);
  git(forkGit, 'update-ref', 'refs/heads/develop', originalBase);
  const legacyRef = 'refs/heads/feat/ios-geosite-refresh-' + tag;
  git(forkGit, 'update-ref', legacyRef, originalBase);
  writeFileSync(response, '[[]]');
  writeFileSync(join(root, 'curl'), [
    '#!/bin/sh',
    'printf \'{"state":"active"}\\n\'',
    'printf "%s\\n" "$*" >> "$LEGACY_CALLS"',
    '',
  ].join('\n'), {mode: 0o755});
  const legacyCalls = join(root, 'legacy-calls');
  writeFileSync(legacyCalls, '');
  writeFileSync(join(root, 'gh'), [
    '#!/usr/bin/env python3',
    'import json, os, sys',
    'from pathlib import Path',
    'args = sys.argv[1:]',
    'assert args[:3] == ["api", "--hostname", "github.com"]',
    'args = args[3:]',
    'upstream, fork, branch = [os.environ[key] for key in ("UPSTREAM", "FORK", "BRANCH")]',
    'repo = dict(id=1, full_name=upstream)',
    'token = os.environ["GH_TOKEN"]',
    'if args[0] == "repos/" + fork:',
    '    assert token == "read-fixture"',
    '    parent = dict(repo, id=5) if os.getenv("BAD_FORK") else repo',
    '    print(json.dumps(dict(id=2, full_name=fork, owner=dict(login="quinn521"), fork=True, parent=parent, source=repo)))',
    'elif "GET" in args:',
    '    assert token == "read-fixture"',
    '    assert args == ["--method", "GET", "--paginate", "--slurp", "repos/" + upstream + "/pulls",',
    '                    "-f", "base=main", "-f", "head=quinn521:" + branch, "-f", "state=all"]',
    '    print(Path(os.environ["PR_RESPONSE"]).read_text())',
    'else:',
    '    assert token == "pr-fixture"',
    '    assert args[:7] == ["--method", "POST", "repos/" + upstream + "/pulls",',
    '                        "-f", "base=main", "-f", "head=quinn521:" + branch]',
    '    assert "draft=false" in args and "maintainer_can_modify=false" in args',
    '    print(Path(os.environ["CREATED"]).read_text())',
    '',
  ].join('\n'), {mode: 0o755});

  function fresh(name) {
    const dir = join(root, name);
    git(root, 'clone', '--depth', '1', pathToFileURL(upstreamGit).href, dir);
    for (const [repo, local] of [[upstream, upstreamGit], [fork, forkGit]]) {
      git(dir, 'config', 'url.' + pathToFileURL(local).href + '.insteadOf', 'https://github.com/' + repo + '.git');
    }
    writeFileSync(join(dir, 'pins'), 'verified');
    return dir;
  }

  function run(cwd, operation, settings = {}) {
    writeFileSync(output, '');
    writeFileSync(summary, '');
    return spawnSync('bash', [publisher, operation], {cwd, encoding: 'utf8', env: {...env,
      GITHUB_REPOSITORY: upstream, GITHUB_REPOSITORY_ID: '1', GITHUB_REF: 'refs/heads/main',
      GITHUB_SHA: originalBase, TAG: tag, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary,
      PR_RESPONSE: response, CREATED: created,
      UPSTREAM: upstream, FORK: fork, BRANCH: branch,
      GITHUB_EVENT_NAME: 'workflow_dispatch', LEGACY_CALLS: legacyCalls, GH_TOKEN: 'read-fixture', ...settings}});
  }

  const foreign = fresh('foreign');
  assert.match(run(foreign, 'prepare', {GITHUB_REPOSITORY: fork}).stderr, /restricted/u);
  assert.match(run(foreign, 'prepare', {BAD_FORK: 'true'}).stderr, /expected upstream fork/u);
  assert.equal(readFileSync(output, 'utf8'), '');

  const first = fresh('first');
  const prepared = run(first, 'prepare');
  assert.equal(prepared.status, 0, prepared.stderr);
  const head = git(first, 'rev-parse', 'HEAD');
  assert.equal(readFileSync(output, 'utf8'), 'push=true\nopen=true\nhead=' + head + '\nfork_id=2\n');
  const pushEnv = {CANDIDATE: head, GH_TOKEN: 'fork-fixture'};
  assert.match(run(first, 'push', {...pushEnv, GH_TOKEN: ''}).stderr, /AEGIS_GEOSITE_FORK_TOKEN/u);
  assert.equal(git(forkGit, 'for-each-ref', '--format=%(refname)').includes(ref), false);
  git(forkGit, 'update-ref', ref, originalBase);
  const raced = run(first, 'push', pushEnv);
  assert.notEqual(raced.status, 0);
  assert.equal(git(forkGit, 'rev-parse', ref), originalBase);
  git(forkGit, 'update-ref', '-d', ref);
  const pushed = run(first, 'push', pushEnv);
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.equal(git(forkGit, 'rev-parse', legacyRef), originalBase);
  assert.equal(git(upstreamGit, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main');
  for (const name of ['main', 'develop']) {
    assert.equal(git(forkGit, 'rev-parse', 'refs/heads/' + name), originalBase);
  }

  // Recover from a successful push followed by a failed PR creation and an unrelated main change.
  git(source, 'remote', 'add', 'local-upstream', upstreamGit);
  writeFileSync(join(source, 'unrelated'), 'upstream');
  git(source, 'add', 'unrelated');
  commit(source, 'advance main');
  const newBase = git(source, 'rev-parse', 'HEAD');
  git(source, 'push', 'local-upstream', 'main');
  assert.match(run(first, 'push', pushEnv).stderr, /main advanced/u);
  const retry = fresh('retry');
  const retried = run(retry, 'prepare', {GITHUB_SHA: newBase});
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'open=true\nhead=' + head + '\nfork_id=2\n');

  const url = 'https://github.com/' + upstream + '/pull/123';
  const pr = {html_url: url, state: 'open', draft: false, merged_at: null,
    head: {sha: head, ref: branch, label: 'quinn521:' + branch, repo: {id: 2, full_name: fork, owner: {login: 'quinn521'}}},
    base: {ref: 'main', sha: newBase, repo: {id: 1, full_name: upstream}}};
  writeFileSync(created, JSON.stringify(pr));
  const openEnv = {GITHUB_SHA: newBase, CANDIDATE: head, FORK_ID: '2', GH_TOKEN: 'pr-fixture'};
  const manualEnv = {...openEnv, GH_TOKEN: ''};
  const manual = run(retry, 'open', manualEnv);
  assert.equal(manual.status, 0, manual.stderr);
  const handoff = readFileSync(summary, 'utf8');
  assert(handoff.includes(newBase));
  assert(handoff.includes(head));
  assert(handoff.includes('https://github.com/' + upstream + '/compare/main...quinn521:' + branch + '?expand=1'));
  assert.match(run(retry, 'open', {...manualEnv, CANDIDATE: newBase}).stderr, /branch changed/u);
  assert.equal(readFileSync(summary, 'utf8'), '');
  assert.match(run(retry, 'open', {...manualEnv, GITHUB_SHA: originalBase}).stderr, /main advanced/u);
  assert.equal(readFileSync(summary, 'utf8'), '');
  const opened = run(retry, 'open', openEnv);
  assert.equal(opened.status, 0, opened.stderr);
  assert.equal(opened.stdout.trim(), url);
  assert.equal(readFileSync(summary, 'utf8'), '');
  assert.equal(readFileSync(legacyCalls, 'utf8'), '');

  // The upstream ref passed the preflight, then GitHub opened the PR against a newer base.
  const drifted = {...pr, base: {...pr.base, sha: 'c'.repeat(40)}};
  writeFileSync(created, JSON.stringify(drifted));
  const createdWithDrift = run(retry, 'open', openEnv);
  assert.equal(createdWithDrift.status, 1, createdWithDrift.stdout);
  assert.equal(createdWithDrift.stdout, '');
  assert(createdWithDrift.stderr.includes(url));
  assert.match(createdWithDrift.stderr, /Dispatch a fresh GeoSite check on upstream main to reverify/u);

  for (const [name, changed, expected] of [
    ['open', pr, /already has a verified PR/u],
    ['merged', {...drifted, state: 'closed', merged_at: '2026-12-04'}, /already merged/u],
    ['closed', {...pr, state: 'closed'}, /Reopen/u],
    ['wrong-repo', {...pr, head: {...pr.head, repo: {...pr.head.repo, id: 3}}}, /expected repositories/u],
    ['wrong-base-sha', drifted, /Dispatch a fresh GeoSite check on upstream main to reverify/u],
    ['wrong-sha', {...pr, head: {...pr.head, sha: newBase}}, /no longer matches/u],
  ]) {
    writeFileSync(response, JSON.stringify([[changed]]));
    const result = run(fresh(name), 'prepare', {GITHUB_SHA: newBase});
    assert.match(result.stdout + result.stderr, expected);
    if (name === 'wrong-base-sha') {
      assert.doesNotMatch(result.stdout, /already has a verified PR/u);
      assert(result.stderr.includes(url));
    }
    assert.equal(result.status, ['open', 'merged'].includes(name) ? 0 : 1);
    assert.equal(readFileSync(output, 'utf8'), '');
  }

  writeFileSync(response, '[[]]');
  git(forkGit, 'fetch', upstreamGit, 'refs/heads/main');
  git(forkGit, 'update-ref', ref, newBase);
  const mismatch = run(fresh('wrong-tree'), 'prepare', {GITHUB_SHA: newBase});
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /would not produce the verified tree/u);
  assert.equal(readFileSync(output, 'utf8'), '');
});
