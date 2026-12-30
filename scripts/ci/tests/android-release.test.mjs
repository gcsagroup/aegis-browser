import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parse} from 'yaml';

const sha = 'a'.repeat(40);
const repository = 'gcsagroup/aegis-browser';

test('public Android release keeps write permission on the publisher only', () => {
  const doc = parse(readFileSync('.github/workflows/android-github-release.yml', 'utf8'));
  assert.deepEqual(Object.keys(doc.on), ['workflow_dispatch']);
  assert.deepEqual(doc.permissions, {actions: 'read', contents: 'read'});
  assert.deepEqual(doc.jobs.preview.permissions, {actions: 'read', contents: 'read'});
  assert.deepEqual(doc.jobs.publish.permissions, {actions: 'read', contents: 'write'});
  assert.deepEqual(doc.jobs.publish.needs, ['preview', 'stable-approval']);
  assert(doc.jobs.publish.if.includes("inputs.operation == 'Publish prerelease'"));
  assert(doc.jobs.publish.if.includes("inputs.operation == 'Promote stable'"));
  assert(doc.jobs.publish.if.includes("needs.stable-approval.result == 'skipped'"));
  assert(doc.jobs.publish.if.includes("needs.stable-approval.result == 'success'"));
  assert.equal(doc.jobs.publish.environment, undefined);
  assert.equal(doc.jobs['stable-approval'].environment, 'aegis-android-github-production');
  assert.deepEqual(doc.jobs['stable-approval'].permissions, {});
  assert.equal(doc.jobs.publish.concurrency.queue, 'max');
  const controller = parse(readFileSync('.github/workflows/android-delivery-bot.yml', 'utf8'));
  assert.match(controller.concurrency.group, /Preview GitHub release.*release-preview/u);
  assert.equal(controller.jobs.controller.environment, 'aegis-android-bot');
  for (const job of [doc.jobs.preview, doc.jobs.publish]) {
    assert.equal(job.steps.filter(step => step.uses?.startsWith('actions/download-artifact@')).length, 0);
    const download = job.steps.find(step => step.run?.includes('android-github-release.py download-package'));
    assert.equal(download.env.PACKAGE_ARTIFACT_ID, '${{ steps.locate.outputs.package_artifact_id }}');
    assert(!download.run.includes('${{'));
    const plan = job.steps.find(step => /android-github-release\.py (?:preview|publish) /u.test(step.run));
    assert.equal(plan.env.STATUS_ARTIFACT_ID, '${{ steps.locate.outputs.status_artifact_id }}');
    assert(!plan.run.includes('${{'));
  }
});

test('管理员验证失败后不解析空计划，缺少计划时也不能进入源码预检', () => {
  const {steps} = parse(readFileSync('.github/workflows/android-delivery-backend.yml', 'utf8')).jobs.admission;
  const source = steps.find(step => step.id === 'source');
  const runner = steps.find(step => step.id === 'runner');
  for (const value of [source.env.RELEASE_DESTINATION, source.env.RELEASE_TAG,
    runner.env.ANDROID_SIGNING_ROUTE, runner.env.ANDROID_PACKAGE_SOURCE_SHA]) {
    assert(value.startsWith('${{ steps.plan.outputs.plan && fromJSON(steps.plan.outputs.plan).'));
  }
  assert(source.run.startsWith('test -n "$ANDROID_DELIVERY_PLAN"\n'));
  assert.equal(spawnSync('bash', ['-e', '-c', source.run], {env: {ANDROID_DELIVERY_PLAN: ''}}).status, 1);
});

test('Android delivery runs on canonical main and records the sealed package before Play', () => {
  const simple = parse(readFileSync('.github/workflows/android-delivery.yml', 'utf8'));
  const full = parse(readFileSync('.github/workflows/android-delivery-full.yml', 'utf8'));
  const backend = parse(readFileSync('.github/workflows/android-delivery-backend.yml', 'utf8'));
  assert(simple.jobs.delivery.if.includes("github.ref == 'refs/heads/main'"));
  assert(simple.jobs.delivery.if.includes("github.repository == 'gcsagroup/aegis-browser'"));
  assert(!simple.jobs.delivery.if.includes('android-release-acceptance'));
  assert.deepEqual(simple.on.push.branches, [
    'codex/android-release-handoff',
    'codex/android-delivery-modes',
    'codex/android-github-public-release-20261119',
  ]);
  assert.equal(simple.jobs.contracts.if, "${{ github.repository == 'gcsagroup/aegis-browser' && github.event_name == 'push' }}");
  assert(full.jobs.delivery.if.includes("github.ref == 'refs/heads/main'"));
  assert(full.jobs.delivery.if.includes("github.repository == 'gcsagroup/aegis-browser'"));
  assert(simple.on.workflow_dispatch.inputs.operation.options.includes('发布核对 / Release Wait'));
  assert(backend.jobs.admission.steps.some(step => step.run?.includes('runner.rb') && step.if.includes("operation == 'package-upload'")));
  assert(backend.jobs.compile.if.includes("operation == 'package-upload'"));
  assert(backend.jobs.compile.if.includes("operation == 'draft'"));
  assert.deepEqual(backend.jobs.package.needs, ['admission', 'compile']);
  assert(backend.jobs.package.if.includes("needs.compile.result == 'success'"));
  const setupJava = backend.jobs.package.steps.findIndex(step => step.uses?.startsWith('actions/setup-java@'));
  const packageStep = backend.jobs.package.steps.findIndex(step => step.run === 'python3 scripts/release/android-delivery.py package');
  assert(setupJava >= 0 && packageStep > setupJava);
  assert.equal(backend.jobs.package.steps[setupJava].with['java-version'], '17');
  const importStep = backend.jobs.store.steps.findIndex(step => step.run === 'python3 scripts/release/android-delivery.py import');
  const playStep = backend.jobs.store.steps.findIndex(step => step.env?.AEGIS_PLAY_JSON_KEY_DATA);
  assert(importStep >= 0 && playStep > importStep);
  const upload = backend.jobs.package.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(upload.with.name, 'android-package-${{ github.run_id }}-${{ github.run_attempt }}');
  assert.equal(upload.with.path, '.artifacts/android-delivery/package.zip');
  assert.equal(upload.with['include-hidden-files'], true);
  assert.equal(backend.jobs.package.outputs.artifact_id, '${{ steps.seal.outputs.artifact-id }}');
  assert.equal(backend.jobs.package.outputs.artifact_digest, '${{ steps.seal.outputs.artifact-digest }}');
  const record = backend.jobs.record.steps.find(step => step.run === 'python3 scripts/release/android-delivery.py record-package');
  assert.equal(record.env.AEGIS_ANDROID_PACKAGE_ARTIFACT_ID, '${{ needs.package.outputs.artifact_id }}');
  assert.equal(record.env.AEGIS_ANDROID_PACKAGE_ARTIFACT_DIGEST, '${{ needs.package.outputs.artifact_digest }}');
  assert(!backend.jobs.package.steps.some(step => step.run?.includes('record-package')));
  assert.deepEqual(backend.jobs.record.needs, ['admission', 'package']);
  assert(backend.jobs.record.if.includes("needs.package.result == 'success'"));
  assert.deepEqual(backend.jobs.store.needs, ['admission', 'record']);
  assert(backend.jobs.store.if.includes('package-upload'));
  assert(backend.jobs.query.if.includes('status-release-wait'));
  assert(backend.jobs.query.env.RELEASE_QUERY_MODE.includes('release-wait'));
  assert(backend.jobs.admission.if.includes('workflow_call'));
  assert(!JSON.stringify(backend.jobs.admission).includes('AEGIS_PLAY_JSON_KEY'));
  assert(backend.jobs.store.steps.some(step => step.env?.AEGIS_PLAY_JSON_KEY_DATA?.includes('secrets.AEGIS_PLAY_JSON_KEY_DATA')));
  assert.equal(backend.jobs.query.steps.find(step => step.run?.includes('android-status.rb')).env.AEGIS_PLAY_JSON_KEY_DATA,
    '${{ secrets.AEGIS_PLAY_JSON_KEY_DATA }}');
  const releaseWorkflow = parse(readFileSync('.github/workflows/android-github-release.yml', 'utf8'));
  assert(!JSON.stringify(releaseWorkflow.jobs).includes('secrets.'));
  assert(!simple.on.workflow_dispatch.inputs.operation.options.includes('Promote to stable'));
  assert(!full.on.workflow_dispatch.inputs.operation.options.some(option => option.includes('package-upload')));
});

test('long Android compilation passes the bundle receipt without signing credentials', () => {
  const {jobs} = parse(readFileSync('.github/workflows/android-delivery-backend.yml', 'utf8'));
  const compiler = jobs.compile;
  const signer = jobs.package;
  assert.deepEqual(compiler.permissions, {contents: 'read'});
  assert(compiler['timeout-minutes'] > 1440);
  assert(signer['timeout-minutes'] <= 60);
  assert.equal(compiler.env.GH_TOKEN, '');
  assert.equal(compiler.environment, undefined);
  assert.equal(signer.environment, 'aegis-release-android');
  assert.deepEqual(signer.permissions, {contents: 'read', actions: 'read'});
  assert(!JSON.stringify(compiler).includes('secrets.'));
  assert(!compiler.steps.some(step => step.uses?.startsWith('actions/upload-artifact@')));
  assert.equal(compiler['runs-on'], '${{ fromJSON(needs.admission.outputs.runner) }}');
  assert.equal(signer['runs-on'], '${{ fromJSON(needs.admission.outputs.signer) }}');
  assert.equal(jobs.record['runs-on'], signer['runs-on']);
  assert.equal(jobs.admission.outputs.runner_name, '${{ steps.runner.outputs.runner_name }}');
  assert.equal(jobs.admission.outputs.signer_group, '${{ steps.runner.outputs.signer_group }}');
  assert.equal(signer.env.AEGIS_ANDROID_SIGNER_RUNNER_GROUP, '${{ needs.admission.outputs.signer_group }}');
  assert.equal(jobs.record.env.AEGIS_ANDROID_SIGNER_RUNNER_GROUP, signer.env.AEGIS_ANDROID_SIGNER_RUNNER_GROUP);
  assert.equal(compiler.env.AEGIS_ANDROID_RELEASE_RUNNER_NAME, '${{ needs.admission.outputs.runner_name }}');
  assert.equal(signer.env.AEGIS_ANDROID_RELEASE_RUNNER_NAME, compiler.env.AEGIS_ANDROID_RELEASE_RUNNER_NAME);
  assert.equal(compiler.outputs.handoff, '${{ steps.build.outputs.handoff }}');
  const compile = compiler.steps.find(step => step.id === 'build');
  assert.equal(compile.run, 'python3 scripts/release/android-delivery.py compile');
  const sign = signer.steps.find(step => step.run === 'python3 scripts/release/android-delivery.py package');
  const preflight = signer.steps.find(step => step.run?.includes('node scripts/ci/release-preflight.mjs'));
  const isolation = signer.steps.find(step => step.run?.includes('android-delivery.py verify-signer'));
  assert(preflight && signer.steps.indexOf(preflight) < signer.steps.indexOf(sign));
  assert(isolation && signer.steps.indexOf(isolation) < signer.steps.indexOf(sign));
  assert.equal(sign.env.AEGIS_ANDROID_COMPILE_HANDOFF, '${{ needs.compile.outputs.handoff }}');
  assert.equal(sign.env.AEGIS_ANDROID_STORE_PASSWORD, '${{ secrets.AEGIS_ANDROID_STORE_PASSWORD }}');
  assert.equal(sign.env.AEGIS_ANDROID_KEY_PASSWORD, '${{ secrets.AEGIS_ANDROID_KEY_PASSWORD }}');
});

test('producer retirement follows independent registration and reports failure', () => {
  const {jobs} = parse(readFileSync('.github/workflows/android-delivery-backend.yml', 'utf8'));
  const registrar = jobs.record;
  assert.equal(registrar.environment, undefined);
  assert(!JSON.stringify(registrar).includes('secrets.'));
  assert(!JSON.stringify(registrar).includes('AEGIS_ANDROID_KEYSTORE'));
  assert.deepEqual(registrar.permissions, {contents: 'write', actions: 'read'});
  assert(!registrar.steps.some(step => step.run?.includes('android-delivery.py retire-producer-output')));
  assert.deepEqual(jobs.retire.needs, ['admission', 'record']);
  assert(jobs.retire.if.includes("needs.record.result == 'success'"));
  assert.equal(jobs.retire['runs-on'], jobs.compile['runs-on']);
  assert.deepEqual(jobs.retire.permissions, {contents: 'read'});
  const retirement = jobs.retire.steps.find(step => step.run?.includes('android-delivery.py retire-producer-output'));
  assert.match(retirement.name, /Retire/u);
  assert.equal(retirement.if, undefined);
  assert.equal(retirement.env.CHROMIUM_ROOT, '${{ vars.AEGIS_CHROMIUM_ROOT }}');
  assert.equal(registrar['continue-on-error'], undefined);
  assert.equal(jobs.retire['continue-on-error'], true);
  assert(jobs.draft.if.includes("needs.record.result == 'success'"));
  assert(jobs.store.if.includes("operation != 'package-upload' || needs.record.result == 'success'"));

  for (const status of [0, 1]) {
    const result = spawnSync('bash', ['-e', '-c', `python3() { return ${status}; }\n${retirement.run}`],
      {encoding: 'utf8'});
    assert.equal(result.status, status);
    if (status === 1) {
      assert.match(result.stdout, /::warning title=Android producer output retirement failed::/u);
    } else {
      assert.equal(result.stdout, '');
    }
  }
});

test('preflight stays closed until Android release is enabled on current main', async () => {
  const {androidReleasePreflight} = await import('../release-preflight.mjs');
  const environment = {GH_TOKEN: 'fixture', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_SHA: sha, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
    AEGIS_ANDROID_RELEASE_ENABLED: 'true', RELEASE_DESTINATION: 'artifacts'};
  const api = async (_repo, path) => {
    if (path === '') return {id: '1348409663', default_branch: 'main'};
    if (path === '/git/ref/heads/main') return {object: {sha}};
    if (path.startsWith('/commits/')) return {sha};
    throw new Error(path);
  };
  const options = {environment, api, authorize: async () => ({authorized: true}), quality: async () => true};
  assert.equal((await androidReleasePreflight(sha, options)).line, 'main');
  await assert.rejects(androidReleasePreflight(sha, {...options, environment: {...environment, AEGIS_ANDROID_RELEASE_ENABLED: 'false'}}), /enabled/iu);
  await assert.rejects(androidReleasePreflight(sha, {...options, quality: async () => false}), /quality/iu);
  await assert.rejects(androidReleasePreflight(sha, {...options, environment: {...environment, GITHUB_REPOSITORY: 'quinn521/aegis-browser'}}), /canonical upstream/iu);
  const draft = (suffix, read = api) => androidReleasePreflight(sha, {...options, api: read,
    environment: {...environment, RELEASE_DESTINATION: 'github-draft', RELEASE_TAG: 'candidate/android/' + suffix}});
  for (const suffix of ['7.2.0.339-release.2007000339', '0.8.0-alpha.1',
    'v12.0.0.453-alpha', 'v12.0.1.1-beta', 'v99.9.9.9999-release']) {
    assert.equal((await draft(suffix)).releaseReady, false, suffix);
  }
  for (const suffix of ['7.2.0.339-release.1', '0.8.0.1-alpha', 'v0.8.0-alpha', 'v12.0.0.453-alpha.2007800001',
    'v11.0.0.1-alpha', 'v12.10.0.1-beta', 'v12.0.10.1-beta', 'v12.08.0.1-alpha', 'v12.0.0.01-alpha',
    'v12.0.0.0-release', 'v12.0.0.10000-release', 'v0.8.0.1-stable']) {
    await assert.rejects(draft(suffix), /Exact Android candidate tag/u, suffix);
  }
  const movedTag = (repo, path) => path.startsWith('/commits/') ? {sha: 'b'.repeat(40)} : api(repo, path);
  await assert.rejects(draft('v12.0.0.453-alpha', movedTag), /points to another source/u);
});

test('Android 四段版本兼容已有安装码并拒绝错配', async () => {
  const {validAndroidCoordinate} = await import('../android-operator.mjs');
  assert.ok(validAndroidCoordinate('12.0.0.452', '2007000452'));
  assert.ok(validAndroidCoordinate('12.0.0.453', '2008000453'));
  assert.ok(validAndroidCoordinate('12.0.1.1', '2008010001'));
  assert.ok(validAndroidCoordinate('13.0.0.1', '2009000001'));
  assert.equal(validAndroidCoordinate('12.0.0.453', '2007000453'), false);
  assert.equal(validAndroidCoordinate('12.0.0.453', '2008010453'), false);
});

test('a pinned Package continues after a protected main fast-forward', async () => {
  const {androidReleasePreflight} = await import('../release-preflight.mjs');
  const tree = 'c'.repeat(40);
  const successor = 'b'.repeat(40);
  const environment = {GH_TOKEN: 'fixture', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_SHA: sha, GITHUB_WORKFLOW_SHA: sha, GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch', ANDROID_DELIVERY_MODE: 'simple',
    AEGIS_ANDROID_RELEASE_ENABLED: 'true', RELEASE_DESTINATION: 'artifacts',
    ANDROID_DELIVERY_PLAN: JSON.stringify({operation: 'package', profile: 'alpha', version: '12.0.0.453', build: '2008000453',
      destination: 'artifacts', package_source_sha: sha})};
  const authorized = {authorized: true, runId: 41, attempt: 1, workflowPath: '.github/workflows/android-delivery.yml',
    principals: [{id: 9001, login: 'admin'}]};
  const checks = {quality: {runId: 11, attempt: 1}, secretScanning: {runId: 12, attempt: 1}};
  let tip = sha;
  let protectedBranch = true;
  let descends = true;
  let revoked = [];
  let commitTree = tree;
  const api = async (_repo, path) => {
    if (path === '') return {id: '1348409663', default_branch: 'main'};
    if (path === '/git/ref/heads/main') return {object: {sha: tip}};
    if (path === '/branches/main') return {protected: protectedBranch, commit: {sha: tip}};
    if (path === '/git/commits/' + sha) return {sha, tree: {sha: commitTree}};
    if (path.startsWith('/compare/' + sha + '...' + successor + '?')) {
      return {status: descends ? 'ahead' : 'diverged', base_commit: {sha},
        merge_base_commit: {sha: descends ? sha : 'd'.repeat(40)}};
    }
    if (path === '/contents/scripts/ci/android-package-revocations.json?ref=' + tip) {
      return {type: 'file', encoding: 'base64', content: Buffer.from(JSON.stringify(revoked)).toString('base64')};
    }
    throw new Error('Unexpected API request ' + path);
  };
  const options = {environment, api, authorize: async () => authorized, quality: async (...args) => {
    assert.deepEqual(args.slice(0, 3), [repository, 'main', sha]);
    return checks;
  }, now: () => 1_800_000_000_000};
  const admitted = await androidReleasePreflight(sha, {...options, packagePhase: 'admission'});
  assert.deepEqual(admitted.candidate.source, {sha, tree});
  assert.deepEqual(admitted.candidate.checks, checks);
  const signing = {...options, packagePhase: 'signing', environment: {...environment,
    AEGIS_ANDROID_PACKAGE_ADMISSION: JSON.stringify(admitted.candidate)}};
  tip = successor;
  assert.deepEqual((await androidReleasePreflight(sha, signing)).candidate, admitted.candidate);
  const rerun = {...signing, authorize: async () => ({...authorized, attempt: 2,
    principals: [...authorized.principals, {id: 9002, login: 'second-admin'}]})};
  assert.deepEqual((await androidReleasePreflight(sha, {...rerun, packagePhase: 'recording'})).candidate, admitted.candidate);
  await assert.rejects(androidReleasePreflight(sha, rerun), /only/iu);
  await assert.rejects(androidReleasePreflight(sha, {...options, packagePhase: 'admission'}), /release line tip/iu);
  await assert.rejects(androidReleasePreflight(sha, options), /release line tip/iu);
  await assert.rejects(androidReleasePreflight(sha, {...signing, authorizationContext: 'github-release'}), /only/iu);
  await assert.rejects(androidReleasePreflight(sha, {...signing, quality: async () => false}), /quality/iu);
  await assert.rejects(androidReleasePreflight(sha, {...signing, authorize: async () => { throw new Error('Admin access lost'); }}),
    /Admin access lost/u);
  await assert.rejects(androidReleasePreflight(sha, {...signing, authorize: async () => ({...authorized, runId: 42})}), /admission/iu);
  await assert.rejects(androidReleasePreflight(sha, {...signing, now: () => options.now() + 97 * 3600000}), /expired/iu);
  commitTree = 'e'.repeat(40);
  await assert.rejects(androidReleasePreflight(sha, signing), /admission/iu);
  commitTree = tree;
  revoked = [sha];
  await assert.rejects(androidReleasePreflight(sha, signing), /revoked/iu);
  revoked = [];
  descends = false;
  await assert.rejects(androidReleasePreflight(sha, signing), /ancestor/iu);
  protectedBranch = false;
  await assert.rejects(androidReleasePreflight(sha, signing), /protected/iu);
});

test('runner selection requires a dedicated host and explicit ARM64 enablement', () => {
  const base = {...process.env, ANDROID_RUNNERS_READY: 'true', AEGIS_ANDROID_RUNNER_ARCH: 'x64',
    AEGIS_ANDROID_EXPERIMENTAL_ARM64: '', AEGIS_ANDROID_RELEASE_RUNNER_NAME: 'android-builder-01',
    AEGIS_ANDROID_SIGNER_RUNNER_NAME: '', AEGIS_ANDROID_SIGNER_RUNNER_GROUP: '', ANDROID_PACKAGE_SOURCE_SHA: ''};
  const ready = execFileSync('ruby', ['scripts/release/runner.rb'], {env: base, encoding: 'utf8'});
  assert.match(ready, /^runner=\["self-hosted","Linux","X64","aegis-android-linux-x64","aegis-android-host-android-builder-01"\]\nrunner_name=android-builder-01\n/u);
  assert.match(ready, /signer=\["self-hosted","Linux","X64","aegis-android-linux-x64","aegis-android-host-android-builder-01"\]\nsigner_name=\nsigner_group=\n/u);
  for (const name of ['', 'android builder', 'builder\nrunner_name=other']) {
    assert.throws(() => execFileSync('ruby', ['scripts/release/runner.rb'], {
      env: {...base, AEGIS_ANDROID_RELEASE_RUNNER_NAME: name}, stdio: 'pipe',
    }));
  }
  assert.throws(() => execFileSync('ruby', ['scripts/release/runner.rb'], {env: {...base, AEGIS_ANDROID_RUNNER_ARCH: 'arm64'}, stdio: 'pipe'}));
  const arm = execFileSync('ruby', ['scripts/release/runner.rb'], {env: {...base, AEGIS_ANDROID_RUNNER_ARCH: 'arm64', AEGIS_ANDROID_EXPERIMENTAL_ARM64: 'true'}, encoding: 'utf8'});
  assert.match(arm, /^runner=\["self-hosted","Linux","ARM64","aegis-android-linux-arm64","aegis-android-host-android-builder-01"\]\nrunner_name=android-builder-01\n/u);
  const isolated = {...base, ANDROID_PACKAGE_SOURCE_SHA: sha, AEGIS_ANDROID_SIGNER_RUNNER_NAME: 'android-signer',
    AEGIS_ANDROID_SIGNER_RUNNER_GROUP: 'android-signing',
    AEGIS_ANDROID_HANDOFF_ROOT: '/Volumes/CI/aegis-android-sign-handoff', AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256: 'd'.repeat(64)};
  const signer = execFileSync('ruby', ['scripts/release/runner.rb'], {env: isolated, encoding: 'utf8'});
  const selection = Object.fromEntries(signer.trimEnd().split('\n').map(line => line.split('=')));
  assert.deepEqual(JSON.parse(selection.signer), {group: 'android-signing',
    labels: ['self-hosted', 'Linux', 'ARM64', 'aegis-android-signer', 'aegis-android-signer-host-android-signer']});
  assert.equal(selection.signer_name, 'android-signer');
  assert.equal(selection.signer_group, 'android-signing');
  for (const rejected of [{AEGIS_ANDROID_SIGNER_RUNNER_NAME: ''}, {AEGIS_ANDROID_SIGNER_RUNNER_NAME: 'android-builder-01'},
    {AEGIS_ANDROID_SIGNER_RUNNER_GROUP: ''}, {AEGIS_ANDROID_SIGNER_RUNNER_GROUP: 'Default'},
    {AEGIS_ANDROID_SIGNER_RUNNER_GROUP: 'android\nsigner_group=default'},
    {AEGIS_ANDROID_HANDOFF_ROOT: '/Users/quinn/transfer'}, {AEGIS_ANDROID_SIGNER_BUNDLETOOL_SHA256: ''}]) {
    assert.throws(() => execFileSync('ruby', ['scripts/release/runner.rb'], {env: {...isolated, ...rejected}, stdio: 'pipe'}));
  }
});

test('operator VM Alpha only emits unsigned handoff evidence from Actions', () => {
  const {jobs} = parse(readFileSync('.github/workflows/android-delivery-backend.yml', 'utf8'));
  const handoff = jobs['vm-handoff'];
  assert.deepEqual(handoff.needs, ['admission', 'compile']);
  assert(handoff.if.includes("signing_route == 'operator-vm'"));
  assert(jobs.package.if.includes("signing_route != 'operator-vm'"));
  assert(jobs.compile.env.AEGIS_ANDROID_HANDOFF_ROOT.includes("signing_route == 'operator-vm'"));
  assert.equal(handoff['runs-on'], 'ubuntu-24.04');
  assert.equal(handoff.environment, undefined);
  assert(!JSON.stringify(handoff).includes('secrets.'));
  assert.equal(handoff.steps.at(-1).with.path, 'vm-handoff.sha256');
  const selector = {ANDROID_RUNNERS_READY: 'true', AEGIS_ANDROID_RUNNER_ARCH: 'x64',
    AEGIS_ANDROID_RELEASE_RUNNER_NAME: 'builder', ANDROID_SIGNING_ROUTE: 'operator-vm',
    ANDROID_PACKAGE_SOURCE_SHA: 'a'.repeat(40), AEGIS_ANDROID_HANDOFF_ROOT: '/Volumes/CI/handoff'};
  const result = execFileSync('ruby', ['scripts/release/runner.rb'], {env: selector, encoding: 'utf8'});
  assert(result.includes('runner_name=builder'));
  assert.throws(() => execFileSync('ruby', ['scripts/release/runner.rb'], {
    env: {...selector, AEGIS_ANDROID_HANDOFF_ROOT: ''}, stdio: 'pipe',
  }));
});

test('unconfigured Android producers skip only new packages, never dispatch a fallback signer or store', t => {
  const {jobs} = parse(readFileSync('.github/workflows/android-delivery-backend.yml', 'utf8'));
  const {steps} = jobs.admission;
  const route = steps.find(step => step.id === 'runner');
  const unused = steps.find(step => step.run?.endsWith('check-new-package'));
  assert(steps.indexOf(route) > steps.findIndex(step => step.id === 'plan'));
  assert(steps.indexOf(route) < steps.indexOf(unused));
  assert.equal(unused.if, "${{ steps.runner.outputs.runner != '' }}");
  assert.equal(steps.find(step => step.id === 'source').if, "${{ steps.runner.outputs.skipped != 'true' }}");
  assert.deepEqual([...route.if.matchAll(/operation == '([^']+)'/gu)].map(match => match[1]), ['package', 'package-upload', 'draft']);
  assert(jobs.compile.if.includes("needs.admission.outputs.runner != '' && ("));
  for (const name of ['package', 'vm-handoff']) assert(jobs[name].if.includes("needs.compile.result == 'success'"));
  assert(jobs.draft.if.includes("needs.record.result == 'success'"));
  assert(jobs.store.if.includes("operation != 'package-upload' || needs.record.result == 'success'"));
  assert.equal(jobs.query['runs-on'], 'ubuntu-24.04');
  assert.deepEqual(jobs.query.needs, 'admission');
  const base = {PATH: process.env.PATH, ANDROID_RUNNERS_READY: 'true', AEGIS_ANDROID_RUNNER_ARCH: 'x64',
    AEGIS_ANDROID_RELEASE_RUNNER_NAME: 'android-builder-01'};
  function run(extra) {
    const dir = mkdtempSync(join(tmpdir(), 'aegis-route-'));
    t.after(() => rmSync(dir, {recursive: true, force: true}));
    const env = {...base, GITHUB_OUTPUT: join(dir, 'outputs'), GITHUB_STEP_SUMMARY: join(dir, 'summary'), ...extra};
    const result = spawnSync('bash', ['-e', '-c', route.run], {env, encoding: 'utf8'});
    return {result, env};
  }
  for (const disabled of [{ANDROID_RUNNERS_READY: 'false'}, {ANDROID_RUNNERS_READY: ''},
    {AEGIS_ANDROID_RELEASE_RUNNER_NAME: ''}, {AEGIS_ANDROID_RUNNER_ARCH: ''}, {AEGIS_ANDROID_RUNNER_ARCH: 'arm64'}]) {
    const {result, env} = run(disabled);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'skipped=true\n');
    assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /未生成新包/u);
  }
  const {result, env} = run({});
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), /aegis-android-host-android-builder-01/u);
  assert.notEqual(run({AEGIS_ANDROID_RELEASE_RUNNER_NAME: 'invalid name'}).result.status, 0);
  assert.notEqual(run({ANDROID_PACKAGE_SOURCE_SHA: sha}).result.status, 0);
});
