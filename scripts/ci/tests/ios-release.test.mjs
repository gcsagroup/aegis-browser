import assert from 'node:assert/strict';
import test from 'node:test';
import {copyFileSync, existsSync, readFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {execFileSync, spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parse} from 'yaml';
import {runInNewContext} from 'node:vm';

const sha = 'a'.repeat(40);
const repository = 'gcsagroup/aegis-browser';
const environment = {GH_TOKEN: 'fixture', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
  GITHUB_REPOSITORY_ID: '1348409663', GITHUB_SHA: sha, GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch', AEGIS_IOS_RELEASE_ENABLED: 'true', RELEASE_DESTINATION: 'artifacts'};
const load = async () => {
  const {iosReleasePreflight: preflight} = await import('../ios-release-preflight.mjs');
  return {iosReleasePreflight: (source, options) => preflight(source, {authorize: async () => true, ...options})};
};

test('Beta signing and upload keep relay inputs outside GitHub', () => {
  const workflow = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  for (const id of ['ios-package', 'private-beta-store']) {
    const job = workflow.jobs[id];
    assert.equal(job.environment, id === 'ios-package' ? 'aegis-ios-signing' : 'aegis-ios-store');
    for (const name of ['AEGIS_IOS_TEST_NODE_BASE64', 'AEGIS_IOS_TEST_SUBSCRIPTION_BASE64',
      'AEGIS_IOS_BETA_CATALOGUE_BASE64', 'AEGIS_IOS_EXTERNAL_BETA_NODES_BASE64']) {
      assert(!JSON.stringify(job).includes(name));
    }
  }
});

test('private Alpha hands off to the protected store without publishing artifacts', context => {
  const simple = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const full = parse(readFileSync('.github/workflows/ios-delivery-full.yml', 'utf8'));
  assert.equal(simple.on.workflow_dispatch.inputs.private_alpha.default, 'no');
  assert.equal(full.on.workflow_dispatch.inputs.private_alpha, undefined);
  const {jobs} = simple;
  const job = jobs['private-alpha'];
  const store = jobs['private-alpha-store'];
  assert.equal(job.environment, 'aegis-ios-signing');
  const admittedLabels = '${{ fromJSON(needs.admission.outputs.signing_runner_labels) }}';
  const alphaRunner = '${{ fromJSON(needs.admission.outputs.private_alpha_runner) }}';
  for (const name of ['private-alpha', 'private-alpha-store', 'private-alpha-recovery']) {
    assert.equal(jobs[name]['runs-on'], alphaRunner, name);
  }
  for (const name of ['ios-package', 'delivery-recovery', 'upload-new', 'private-beta-store']) {
    assert.equal(jobs[name]['runs-on'], admittedLabels, name);
  }
  for (const name of ['ios-package', 'delivery-recovery', 'private-alpha-recovery', 'upload-new', 'private-beta-store', 'private-alpha', 'private-alpha-store']) {
    assert.equal(jobs[name].env.RELEASE_SIGNING_RUNNER_NAME, '${{ needs.admission.outputs.signing_runner_name }}', name);
    assert.equal(jobs[name].steps[0].name, 'Require the admitted signing runner', name);
    assert.equal(jobs[name].steps[0].if, "${{ env.RELEASE_RECOVERABLE == 'true' }}", name);
  }
  const runnerGuard = job.steps[0].run;
  const checkRunner = (name, attempt = '1') => spawnSync('bash', ['-c', runnerGuard],
    {env: {...process.env, GITHUB_RUN_ATTEMPT: attempt, RUNNER_NAME: name, RELEASE_SIGNING_RUNNER_NAME: 'fixture-mac'}});
  assert.equal(checkRunner('fixture-mac').status, 0);
  assert.equal(checkRunner('Fixture-Mac').status, 1);
  assert.equal(checkRunner('fixture-mac', '2').status, 1);
  const runnerAdmission = jobs.admission.steps.find(step => step.id === 'private-alpha-runner');
  assert.equal(runnerAdmission.env.ALPHA_PRESETS, '${{ steps.plan.outputs.alpha_presets }}');
  assert.equal(runnerAdmission.env.SIGNING_RUNNER_LABELS, '${{ steps.plan.outputs.signing_runner_labels }}');
  assert(runnerAdmission.if.includes("steps.plan.outputs.private_alpha == 'true'"));
  const sharedAdmission = jobs.admission.steps.find(step => step.id === 'shared-runner');
  assert.equal(sharedAdmission.if, "${{ !startsWith(steps.plan.outputs.operation, 'status-') }}",
    'every route that can schedule macOS work validates the shared selector; hosted status queries do not');
  assert.equal(jobs['status-query']['runs-on'], 'ubuntu-24.04');
  const admissionIds = jobs.admission.steps.map(step => step.id);
  assert(admissionIds.indexOf('plan') < admissionIds.indexOf('shared-runner'));
  assert(admissionIds.indexOf('shared-runner') < admissionIds.indexOf('private-alpha-runner'));
  assert.equal(sharedAdmission.env.SHARED_IOS_LABEL, '${{ vars.AEGIS_IOS_RUNNER_LABEL }}');
  assert.equal(sharedAdmission.env.PRIVATE_ALPHA_LABEL, '${{ vars.AEGIS_IOS_PRIVATE_ALPHA_RUNNER_LABEL }}');
  // Jobs outside manual recovery retain their exact shared selector.
  const sharedJobs = Object.entries(jobs).filter(([, value]) => JSON.stringify(value['runs-on'] ?? '').includes('AEGIS_IOS_RUNNER_LABEL'));
  assert.deepEqual(sharedJobs.map(([name]) => name), ['ios-archive', 'store']);
  for (const [name, value] of sharedJobs) {
    assert.deepEqual(value['runs-on'], ['self-hosted', 'macOS', 'ARM64', '${{ vars.AEGIS_IOS_RUNNER_LABEL }}'], name);
  }
  assert(!readFileSync('.github/workflows/ios-delivery.yml', 'utf8').includes('fromJSON(format('),
    'delivery runner selectors must be serialized from structured values');
  assert.equal(jobs.admission.outputs.private_alpha_runner, '${{ steps.private-alpha-runner.outputs.runner }}');
  assert.equal(jobs.admission.outputs.signing_runner_labels, '${{ steps.plan.outputs.signing_runner_labels }}');
  const planner = jobs.admission.steps.find(step => step.id === 'plan');
  assert.equal(planner.env.SHARED_IOS_LABEL, sharedAdmission.env.SHARED_IOS_LABEL);
  assert.equal(planner.env.PRIVATE_ALPHA_LABEL, runnerAdmission.env.PRIVATE_ALPHA_LABEL);
  const directory = mkdtempSync(join(tmpdir(), 'private-alpha-runner-'));
  context.after(() => rmSync(directory, {recursive: true, force: true}));
  const output = join(directory, 'output');
  const dedicatedLabels = ['self-hosted', 'macOS', 'ARM64', 'Private-Runner', 'aegis-ios-delivery-fixture'];
  const sharedLabels = ['self-hosted', 'macOS', 'ARM64', 'shared', 'aegis-ios-delivery-shared'];
  const dedicated = {ALPHA_PRESETS: 'false', PRIVATE_ALPHA_GROUP: 'Private Group', PRIVATE_ALPHA_LABEL: 'Private-Runner',
    SHARED_IOS_LABEL: 'shared', SIGNING_RUNNER_LABELS: JSON.stringify(dedicatedLabels)};
  const utf8Locale = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  // Hosted Ubuntu runs a modern Bash; stock macOS /bin/bash is 3.2.
  for (const shell of ['bash', ...(existsSync('/bin/bash') ? ['/bin/bash'] : [])]) {
    // Ordinary delivery: no private_alpha condition, with and without a configured private label.
    const admitShared = env => spawnSync(shell, ['-c', sharedAdmission.run],
      {env: {...process.env, PRIVATE_ALPHA_LABEL: '', SHARED_IOS_LABEL: 'shared', ...env}});
    for (const valid of [{}, {PRIVATE_ALPHA_LABEL: 'Private-Runner'}, {SHARED_IOS_LABEL: 'aegis-ios-upstream'},
      {SHARED_IOS_LABEL: 'aegis.ios_upstream-1'}]) {
      assert.equal(admitShared(valid).status, 0, `${shell}: ${JSON.stringify(valid)}`);
    }
    for (const invalid of [
      {SHARED_IOS_LABEL: ''}, {SHARED_IOS_LABEL: '   '}, {SHARED_IOS_LABEL: ' shared'}, {SHARED_IOS_LABEL: 'shared\nx'},
      ...['ARM64', 'arm64', 'macOS', 'SELF-hosted', 'x64', 'Linux'].map(label => ({SHARED_IOS_LABEL: label})),
      ...['ARM64', 'MacOS'].map(label => ({SHARED_IOS_LABEL: label, PRIVATE_ALPHA_LABEL: 'Private-Runner'})),
      {SHARED_IOS_LABEL: 'Private-Runner', PRIVATE_ALPHA_LABEL: 'private-runner'},
      // Non-ASCII case pairs collide on GitHub but not under tr.
      {SHARED_IOS_LABEL: 'build-\u00e9', PRIVATE_ALPHA_LABEL: 'build-\u00c9'},
      {SHARED_IOS_LABEL: 'build-\u00e9'}, {SHARED_IOS_LABEL: 'shared', PRIVATE_ALPHA_LABEL: 'build-\u00c9'},
      {SHARED_IOS_LABEL: 'shared/x'},
    ]) {
      assert.equal(admitShared(invalid).status, 1, `${shell}: ${JSON.stringify(invalid)}`);
    }
    const admitRunner = env => {
      writeFileSync(output, '');
      return spawnSync(shell, ['-c', runnerAdmission.run],
        {env: {...process.env, LC_ALL: utf8Locale, ...dedicated, ...env, GITHUB_OUTPUT: output}});
    };
    assert.equal(admitRunner({}).status, 0, shell);
    const selector = () => JSON.parse(readFileSync(output, 'utf8').trim().replace(/^runner=/, ''));
    assert.deepEqual(selector(), {group: 'Private Group', labels: dedicatedLabels});
    assert.equal(admitRunner({ALPHA_PRESETS: 'true', PRIVATE_ALPHA_GROUP: '', PRIVATE_ALPHA_LABEL: '',
      SIGNING_RUNNER_LABELS: JSON.stringify(sharedLabels)}).status, 0);
    assert.deepEqual(selector(), sharedLabels);
    for (const badLabels of ['', 'not-json', '{}', '["self-hosted","macOS","ARM64"]']) {
      assert.notEqual(admitRunner({SIGNING_RUNNER_LABELS: badLabels}).status, 0);
      assert.equal(readFileSync(output, 'utf8'), '');
      assert.notEqual(admitRunner({ALPHA_PRESETS: 'true', SIGNING_RUNNER_LABELS: badLabels}).status, 0);
      assert.equal(readFileSync(output, 'utf8'), '');
    }
    for (const invalid of [
      {PRIVATE_ALPHA_GROUP: ''}, {PRIVATE_ALPHA_GROUP: 'DeFaUlT'}, {PRIVATE_ALPHA_GROUP: 'private\nlabel=shared'},
      {PRIVATE_ALPHA_GROUP: '\u2003'}, {PRIVATE_ALPHA_GROUP: '\u2003Private'}, {PRIVATE_ALPHA_GROUP: 'Private\u2003'},
      {PRIVATE_ALPHA_LABEL: ''}, {SHARED_IOS_LABEL: ''}, {SHARED_IOS_LABEL: '   '},
      ...['SHARED', 'self-HOSTED', 'macOS', 'ARM64', ' shared '].map(label => ({PRIVATE_ALPHA_LABEL: label})),
      ...['SELF-hosted', 'MacOS', 'arm64'].map(label => ({SHARED_IOS_LABEL: label})),
      {PRIVATE_ALPHA_LABEL: 'build-\u00c9', SHARED_IOS_LABEL: 'build-\u00e9'},
      {PRIVATE_ALPHA_LABEL: 'Private-Runner', SHARED_IOS_LABEL: 'build-\u00e9'},
    ]) {
      assert.equal(admitRunner(invalid).status, 1, `${shell}: ${JSON.stringify(invalid)}`);
      assert.equal(readFileSync(output, 'utf8'), '');
    }
  }
  assert.deepEqual(job.needs, ['admission', 'check-unused', 'private-alpha-recovery']);
  for (const condition of ["private_alpha == 'true'", "private_beta == 'false'", "profile == 'alpha'",
    "signing_mode == 'manual'", "operation == 'package-upload'", "destination == 'testflight'",
    "github.ref == 'refs/heads/main'", "github.event_name == 'workflow_dispatch'", 'github.run_attempt == 1']) {
    assert(job.if.includes(condition), condition);
  }
  for (const id of ['archive-settings', 'ios-archive', 'ios-package']) {
    assert(jobs[id].if.includes("needs.admission.outputs.private_alpha == 'false'"));
  }
  for (const id of ['ios-draft', 'seal-package', 'upload-new']) {
    assert(jobs[id].if.includes("needs.ios-package.result == 'success'"));
  }
  const steps = job.steps;
  const inputs = steps.find(step => step.id === 'inputs');
  const names = ['AEGIS_IOS_ALPHA_NODES_BASE64', 'AEGIS_IOS_TEST_NODE_BASE64', 'AEGIS_IOS_TEST_SUBSCRIPTION_BASE64'];
  assert.deepEqual(Object.keys(inputs.env), names);
  for (const name of names) {
    assert.equal(inputs.env[name], "${{ needs.admission.outputs.alpha_presets == 'false' && secrets." + name + " || '' }}");
  }
  assert(simple.on.workflow_dispatch.inputs.private_alpha.options.includes('presets'));
  assert.equal(job.env.AEGIS_IOS_ALPHA_PRESETS_ENABLED, '${{ needs.admission.outputs.alpha_presets }}');
  assert.equal(jobs['private-alpha-recovery'].env.AEGIS_IOS_ALPHA_PRESETS_ENABLED, job.env.AEGIS_IOS_ALPHA_PRESETS_ENABLED);
  assert.equal(jobs['private-alpha-recovery'].env.AEGIS_IOS_ALPHA_PRESET_CATALOGUE_SHA256, job.env.AEGIS_IOS_ALPHA_PRESET_CATALOGUE_SHA256);
  assert.equal(store.env.AEGIS_IOS_ALPHA_PRESET_CATALOGUE_SHA256, job.env.AEGIS_IOS_ALPHA_PRESET_CATALOGUE_SHA256);
  assert(!JSON.stringify({...job, steps: steps.filter(step => step !== inputs)}).includes('AEGIS_IOS_ALPHA_NODES_BASE64'));
  assert(!JSON.stringify(full).includes('AEGIS_IOS_ALPHA_NODES_BASE64'));
  assert(!JSON.stringify(job).includes('AEGIS_ASC_'));
  const removeSigning = steps.findIndex(step => step.run?.endsWith('hosted-signing.py cleanup'));
  const pack = steps.findIndex(step => step.run?.endsWith('private_alpha_inputs.py package'));
  assert(pack >= 0 && removeSigning > pack);
  assert.equal(job.outputs.manifest_sha256, '${{ steps.package.outputs.manifest_sha256 }}');
  assert.equal(store.environment, 'aegis-ios-store');
  assert.equal(job.name, 'private-alpha-package');
  assert.deepEqual(store['runs-on'], job['runs-on']);
  assert.deepEqual(jobs['private-alpha-recovery']['runs-on'], job['runs-on']);
  assert.deepEqual(store.needs, ['admission', 'private-alpha', 'private-alpha-recovery']);
  assert(store.if.includes("needs.private-alpha.result == 'success'"));
  assert.equal(store.env.RELEASE_MANIFEST_SHA256, '${{ needs.private-alpha.outputs.manifest_sha256 || needs.private-alpha-recovery.outputs.manifest_sha256 }}');
  assert(!names.some(name => JSON.stringify(store).includes(name)));
  assert(!JSON.stringify(store).includes('DISTRIBUTION'));
  const quota = store.steps.find(step => step.id === 'quota');
  const upload = store.steps.find(step => step.run?.endsWith('ios-action.py manual-upload'));
  assert(store.steps.indexOf(quota) < store.steps.indexOf(upload));
  assert(upload.if.includes('steps.quota.outputs.manifest_sha256 == env.RELEASE_MANIFEST_SHA256'));
  assert.equal(upload.env.AEGIS_IOS_VERIFIED_MANIFEST_SHA256, '${{ steps.quota.outputs.manifest_sha256 }}');
  assert.equal(upload.env.AEGIS_ASC_KEY_BASE64, '${{ secrets.AEGIS_ASC_KEY_BASE64 }}');
  assert(!JSON.stringify({...store, steps: store.steps.filter(step => step !== upload)}).includes('AEGIS_ASC_'));
  assert(!steps.some(step => /(?:upload|download)-artifact/u.test(step.uses || '')));
  for (const step of store.steps.filter(step => step.uses?.includes('upload-artifact'))) {
    const evidence = store.steps.find(candidate => candidate.id === 'private-evidence');
    assert(step.if.includes("steps.private-evidence.outcome == 'success'"));
    assert(evidence.if.includes("env.RELEASE_RECOVERY_KIND == 'external-beta'"));
  }
  assert(jobs['check-unused'].steps.find(step => step.uses?.startsWith('actions/upload-artifact@'))
    .if.includes("needs.admission.outputs.private_alpha == 'false'"));
  const cleanup = steps.find(step => step.run?.endsWith('private_alpha_inputs.py cleanup'));
  assert(cleanup.if.includes('always()'));
  assert.equal(cleanup.env.AEGIS_PRIVATE_ALPHA_DIRECTORY, '${{ steps.inputs.outputs.directory }}');
  const cleanupHandoff = store.steps.find(step => step.run?.endsWith('ios-action.py cleanup-manual-restore'));
  assert(cleanupHandoff.if.includes("steps.checkout.outcome == 'success'"));

});

test('archive gets only non-secret settings from the existing environment', () => {
  const {jobs} = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const archive = jobs['ios-archive'];
  assert.equal(archive.environment, undefined);
  assert.equal(archive.env.DEVELOPER_DIR, '/Applications/Xcode.app/Contents/Developer');
  assert(!JSON.stringify(archive).includes('secrets.'));
  assert(archive.needs.includes('archive-settings'));
  assert.equal(archive.outputs.manifest_sha256, '${{ steps.archive.outputs.manifest_sha256 }}');
  const build = archive.steps.find(step => step.id === 'archive');
  assert(build.run.includes('--github-output "$GITHUB_OUTPUT"'));
  for (const step of [build, ...['ios-package', 'private-alpha'].map(id => jobs[id].steps.find(s => s.id === 'package'))]) {
    assert.equal(step.env.AEGIS_LINK_PRODUCTION_PORTAL, '${{ vars.AEGIS_LINK_PRODUCTION_PORTAL }}');
  }
  assert.equal(jobs['ios-package'].steps.find(step => step.id === 'package').env.AEGIS_CLOUD_ARCHIVE_MANIFEST_SHA256,
    '${{ needs.ios-archive.outputs.manifest_sha256 }}');
  const settings = jobs['archive-settings'];
  assert.equal(settings.environment, 'aegis-ios-signing');
  assert(!JSON.stringify(settings).includes('actions/checkout'));
  assert(!JSON.stringify(settings).includes('secrets.'));
  const code = settings.steps[0].run.replace(/^python3 - <<'PY'\n/u, '').replace(/\nPY\n?$/u, '');
  const temp = mkdtempSync(join(tmpdir(), 'aegis-settings-'));
  try {
    const output = join(temp, 'settings');
    const env = {...process.env, TEAM: 'ABCDEFGHIJ', FIREBASE_DEV: 'YWJj', FIREBASE_PROD: '', GITHUB_OUTPUT: output};
    execFileSync('python3', ['-c', code], {env});
    assert.equal(readFileSync(output, 'utf8'), 'team=ABCDEFGHIJ\nfirebase_dev=YWJj\nfirebase_prod=\n');
    assert.throws(() => execFileSync('python3', ['-c', code], {env: {...env, FIREBASE_DEV: 'YWJj\nrogue=secret'}, stdio: 'pipe'}));
    assert(!readFileSync(output, 'utf8').includes('rogue'));
  } finally {
    rmSync(temp, {recursive: true, force: true});
  }
});
function apiFixture({moved = false, parent = repository, pending = false} = {}) {
  let reads = 0;
  return async (repo, path) => {
    if (path === '') return repo === repository ? {id: 1348409663, default_branch: 'main'} : {id: 1363949860, fork: true, parent: {full_name: parent}};
    if (path.startsWith('/git/ref/heads/')) {
      const name = path.slice('/git/ref/heads/'.length);
      if (name === 'main') return {object: {sha: moved && ++reads > 1 ? 'b'.repeat(40) : sha}};
      return {object: {sha: 'c'.repeat(40)}};
    }
    if (path.startsWith('/commits/')) return {sha: moved ? 'b'.repeat(40) : sha};
    const run = {id: 12, run_attempt: 2, head_sha: sha, head_branch: 'codex/ios-release-upstream-20261030',
      repository: {full_name: repo}, event: 'push', path: '.github/workflows/ios-release-validation.yml', status: pending ? 'in_progress' : 'completed', conclusion: pending ? null : 'success'};
    if (path.includes('/workflows/')) return {workflow_runs: [run, {...run, id: 11, run_attempt: 1, status: 'completed', conclusion: 'success'}]};
    if (path.endsWith('/jobs?per_page=100')) return {total_count: 2, jobs: ['contracts', 'ios-archive'].map(name => ({name, run_id: 12, run_attempt: 2, head_sha: sha, status: 'completed', conclusion: 'success'}))};
    if (path === '/actions/runs/12') return run;
    throw new Error(`Unexpected fixture endpoint ${path}`);
  };
}
test('upstream admission rechecks main after quality and rejects moving main or tag', async () => {
  const {iosReleasePreflight} = await load();
  assert.equal((await iosReleasePreflight(sha, {environment, api: apiFixture(), quality: async () => true})).admission, 'upstream_quality_verified');
  await assert.rejects(iosReleasePreflight(sha, {environment, api: apiFixture({moved: true}), quality: async () => true}), /release line|changed/u);
  await assert.rejects(iosReleasePreflight(sha, {environment: {...environment, RELEASE_DESTINATION: 'github-draft', RELEASE_TAG: 'candidate/ios/1.0.0-alpha.6'}, api: apiFixture({moved: true}), quality: async () => true}), /tag|main/u);
});
test('disabled path and wrong repository identity cannot reach quality', async () => {
  const {iosReleasePreflight} = await load();
  for (const changes of [{AEGIS_IOS_RELEASE_ENABLED: 'false'}, {GITHUB_REPOSITORY_ID: '123'}, {GITHUB_EVENT_NAME: 'pull_request'}]) {
    await assert.rejects(iosReleasePreflight(sha, {environment: {...environment, ...changes}, api: apiFixture(), quality: async () => {throw new Error('credential boundary crossed');}}), /enabled|identity|dispatch/u);
  }
});
test('retired fork cannot regain privileged delivery through old opt-in flags', async () => {
  const {iosReleasePreflight} = await load();
  const fork = {...environment, GITHUB_REPOSITORY: 'quinn521/aegis-browser', GITHUB_REPOSITORY_ID: '1363949860',
    GITHUB_REF: 'refs/heads/codex/ios-release-upstream-20261030', AEGIS_IOS_FORK_REPOSITORY_ID: '1363949860',
    AEGIS_IOS_FORK_REF: 'refs/heads/codex/ios-release-upstream-20261030', AEGIS_IOS_FORK_REHEARSAL: 'true'};
  await assert.rejects(iosReleasePreflight(sha, {environment: fork, api: apiFixture()}), /canonical|upstream/iu);
});
test('operator denial stops source admission before source and quality APIs', async () => {
  const {iosReleasePreflight} = await load();
  let sourceReads = 0;
  await assert.rejects(iosReleasePreflight(sha, {environment, authorize: async () => {throw new Error('Admin required');},
    api: async () => {sourceReads++; return {};}, quality: async () => {sourceReads++; return true;}}), /Admin required/u);
  assert.equal(sourceReads, 0);
});
test('iOS workflow credentials and permissions stay in their protected stage', () => {
  const workflow = name => parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'));
  const validation = workflow('ios-release-validation');
  assert.deepEqual(validation.permissions, {contents: 'read', actions: 'read'});
  for (const id of ['impact', 'contracts', 'ios-archive']) assert(!JSON.stringify(validation.jobs[id]).includes('secrets.'));
  const poc = validation.jobs['cloud-poc'];
  assert.equal(poc.environment, 'aegis-ios-cloud-poc');
  const exportStep = poc.steps.find(step => step.run?.includes('cloud-signing-poc.py'));
  assert.equal(exportStep.env.AEGIS_LINK_PRODUCTION_PORTAL, '${{ vars.AEGIS_LINK_PRODUCTION_PORTAL }}');
  assert(poc.if.includes("github.event_name == 'workflow_dispatch'"));
  assert(poc.steps.find(s => s.run === 'node scripts/ci/ios-cloud-poc-admission.mjs'));
  assert(!JSON.stringify(poc).includes('DISTRIBUTION_P12'));
  const release = workflow('ios-delivery');
  assert.equal(release.jobs['ios-package'].environment, 'aegis-ios-signing');
  assert.equal(release.jobs['ios-draft'].environment, 'aegis-ios-draft');
  assert.equal(release.jobs['ios-draft'].permissions.contents, 'write');
  const packageStep = release.jobs['ios-package'].steps.find(s => s.id === 'package');
  for (const name of ['AEGIS_ASC_KEY_ID', 'AEGIS_ASC_ISSUER_ID', 'AEGIS_ASC_KEY_BASE64']) {
    assert(packageStep.env[name].includes("outputs.signing_mode == 'cloud'"));
    assert(!Object.hasOwn(release.jobs['ios-package'].env, name));
  }
  assert(!JSON.stringify(release.jobs.admission).includes('secrets.'));
  const store = release;
  assert.equal(store.jobs.store.environment, 'aegis-ios-store');
  assert(!JSON.stringify(store.jobs.import).includes('secrets.'));
  assert(!JSON.stringify(store).includes('contents:write'));
  for (const doc of [release, store]) {
    assert(!JSON.stringify(doc).includes('secrets:inherit'));
    assert(!JSON.stringify(doc).includes('pull_request_target'));
  }
});

test('final upload admission checks run liveness before checking the current main tip', async () => {
  const {iosReleasePreflight} = await load();
  const env = {...environment, GITHUB_RUN_ID: '7', RELEASE_REQUIRE_ACTIVE_UPLOAD: 'true', RELEASE_DESTINATION: 'testflight'};
  const calls = [];
  const api = status => {
    const fixture = apiFixture();
    return async (repo, path, options) => {
      calls.push(path);
      if (path === '/actions/runs/7') return {id: 7, run_attempt: 1, status, head_sha: sha, head_branch: 'main', event: 'workflow_dispatch'};
      return fixture(repo, path, options);
    };
  };
  await assert.rejects(iosReleasePreflight(sha, {environment: env, api: api('completed'), quality: async () => true}), /no longer active/u);
  assert.equal(calls.at(-1), '/actions/runs/7');
  calls.length = 0;
  await iosReleasePreflight(sha, {environment: env, api: api('in_progress'), quality: async () => true});
  assert.deepEqual(calls.slice(-2), ['/actions/runs/7', '/git/ref/heads/main']);
});

test('unsigned archive isolates fork PRs and tolerates missing runner labels', () => {
  const workflow = parse(readFileSync('.github/workflows/ios-release-validation.yml', 'utf8'));
  const route = workflow.jobs['ios-archive']['runs-on'];
  const configured = route.indexOf("vars.AEGIS_IOS_RUNNER_LABEL != ''");
  const trusted = route.indexOf("github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository");
  const selfHosted = route.indexOf('fromJSON(');
  assert(route.startsWith("${{ github.run_attempt == '1' && "), '无签名归档重试应使用新托管 Mac');
  assert(!workflow.jobs['cloud-poc']['runs-on'].includes('run_attempt'), '签名任务不能更改重试路由');
  assert(configured >= 0 && configured < selfHosted, 'empty labels must select the hosted fallback');
  assert(trusted >= 0 && trusted < selfHosted, 'fork PRs must select the hosted fallback');
  assert(route.endsWith("|| 'xcode-27' }}"), '托管机须提供支持当前 SDK 的 Xcode');
  const selection = workflow.jobs['ios-archive'].steps.find(s => s.name === 'Select hosted Xcode for unsigned archive');
  const sdk = JSON.parse(readFileSync('apps/ios/EmbeddedCore/embedded-core-lock.json', 'utf8')).toolchain.sdkVersions.iphoneos;
  assert.equal(selection?.if, "runner.environment == 'github-hosted'");
  assert(selection.run.includes(`export DEVELOPER_DIR=/Applications/Xcode_${sdk}.app/Contents/Developer`));
  assert(!workflow.jobs['ios-archive'].environment, 'unsigned validation must not require a protected signing environment');
  assert(!workflow.jobs['ios-archive'].steps.some(s => String(s.uses ?? '').startsWith('actions/setup-go@')),
    'unsigned archive must keep Go setup inside the supervisor');
  const prepare = workflow.jobs['ios-archive'].steps.find(s => s.name === 'Prepare locked EmbeddedCore XCFramework');
  assert.match(prepare?.run ?? '', /--prepare-embedded-core/u, 'prepare must run behind the iOS archive supervisor');
  assert.equal(prepare?.env?.IOS_CI_SOURCE, '${{ steps.storage.outputs.source }}');
});

test('archive EmbeddedCore preparation uses the private script, bridge root and Git HEAD', () => {
  const workflow = parse(readFileSync('.github/workflows/ios-release-validation.yml', 'utf8'));
  const prepare = workflow.jobs['ios-archive'].steps.find(step => step.name === 'Prepare locked EmbeddedCore XCFramework');
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'embedded-core-source-'));
  const shared = join(root, 'shared checkout');
  const source = join(root, 'Source');
  const bin = join(root, 'bin');
  const receipt = join(root, 'fixture-receipt.txt');
  const lock = 'apps/ios/EmbeddedCore/embedded-core-lock.json';
  const gitEnv = {HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file', PATH: process.env.PATH};
  const identities = new Map();
  try {
    for (const [checkout, marker] of [[shared, 'shared'], [source, 'private']]) {
      const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false',
        '-c', 'user.name=EmbeddedCore Fixture', '-c', 'user.email=embedded-core@example.invalid', ...args], {
        cwd: checkout, encoding: 'utf8', env: {...gitEnv,
          GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z'},
      }).trim();
      mkdirSync(join(checkout, 'scripts/release'), {recursive: true});
      mkdirSync(join(checkout, 'apps/ios/EmbeddedCore/bridge'), {recursive: true});
      mkdirSync(join(checkout, 'apps/browser/mobile-torrent'), {recursive: true});
      copyFileSync('scripts/ci/tests/ios-torrent-fixture.py', join(checkout, 'apps/browser/mobile-torrent/build.py'));
      writeFileSync(join(checkout, lock), '{}\n');
      writeFileSync(join(checkout, 'apps/ios/EmbeddedCore/bridge/origin'), marker);
      writeFileSync(join(checkout, 'scripts/release/prepare-ios-access-core.sh'), `#!/bin/bash
set -euo pipefail
source_sha="$(git rev-parse HEAD)"
source_tree="$(git rev-parse 'HEAD^{tree}')"
git diff-index --cached --quiet HEAD --
printf '%s\\n' '${marker}' "$(cat apps/ios/EmbeddedCore/bridge/origin)" "$source_sha" "$source_tree" \
  "$PWD" "$1" "$AEGIS_EMBEDDED_CORE_DIGEST_MODE" > "$EMBEDDED_TEST_RECEIPT"
mkdir -p "$2/AegisEmbeddedCore.xcframework"
`);
      git('init', '--quiet', '--template=');
      git('add', '--', 'apps', 'scripts');
      git('commit', '--quiet', '--no-gpg-sign', '-m', `${marker} fixture`);
      identities.set(marker, git('rev-parse', 'HEAD', 'HEAD^{tree}').split('\n'));
    }
    mkdirSync(join(source, 'scripts/ci'));
    for (const file of ['ios-archive-supervisor.py', 'run-ios-embedded-core-prepare.sh']) {
      copyFileSync(`scripts/ci/${file}`, join(source, 'scripts/ci', file));
    }
    mkdirSync(bin);
    writeFileSync(join(source, 'scripts/ci/ios-archive-go.py'), `import sys\nfrom pathlib import Path\n`
      + `root = Path(sys.argv[2]) / "go/bin"\nroot.mkdir(parents=True)\n`);
    writeFileSync(join(bin, 'gomobile'), '#!/bin/bash\nexit 2\n', {mode: 0o755});
    const run = privateSource => spawnSync('bash', ['-e', '-o', 'pipefail', '-c', prepare.run], {
      cwd: shared, encoding: 'utf8', env: {...gitEnv, PATH: `${bin}:${process.env.PATH}`,
        GIT_DIR: join(shared, '.git'), GIT_WORK_TREE: shared, GIT_COMMON_DIR: join(shared, '.git'),
        GIT_OBJECT_DIRECTORY: join(shared, '.git', 'objects'), GIT_INDEX_FILE: join(shared, '.git', 'index'),
        IOS_CI_ROOT: root, IOS_CI_SOURCE: privateSource, EMBEDDED_TEST_RECEIPT: receipt},
    });
    const prepared = run(source);
    assert.equal(prepared.status, 0, prepared.stderr);
    assert.deepEqual(readFileSync(receipt, 'utf8').trim().split('\n'),
      ['private', 'private', ...identities.get('private'), source, join(source, lock), 'ci-rebuild']);
    rmSync(receipt);
    const missing = run(join(root, 'missing'));
    assert.equal(missing.status, 1, missing.stderr);
    assert.throws(() => readFileSync(receipt), {code: 'ENOENT'});
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
test('every protected delivery route depends on Admin admission and normalized operation', () => {
  const workflow = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  for (const id of ['ios-package', 'ios-draft', 'import', 'store']) {
    const job = workflow.jobs[id];
    assert([job.needs].flat().includes('admission'), id+' must await Admin admission');
    assert(job.if.includes('needs.admission.outputs.operation'), id+' must select normalized operation');
    assert(!JSON.stringify(job).includes('inputs.'), id+' must not consume unverified raw inputs');
  }
  assert(workflow.jobs['ios-package'].if.includes("== 'package'"));
  assert(workflow.jobs.store.if.includes("!= 'package'"));
  assert(!JSON.stringify(workflow.on).includes('branches'));
  for (const name of ['ios-release-validation', 'ios-coverage']) {
    const quality = parse(readFileSync('.github/workflows/'+name+'.yml', 'utf8'));
    for (const job of Object.values(quality.jobs)) {
      const guard = job.steps.findIndex(s => s.run?.includes('ios-operator.mjs --context') || s.run?.includes('ios-cloud-poc-admission.mjs'));
      assert(guard >= 0, name+' requires manual Admin guard');
      if (name === 'ios-release-validation' && job.environment !== 'aegis-ios-cloud-poc') assert.equal(job.steps[guard].if, "${{ github.event_name == 'workflow_dispatch' }}");
      const expensive = job.steps.findIndex(s => s.run?.includes('bundle exec') || s.run?.includes('xcodebuild ') ||
        s.run?.includes('run-ios-unsigned-archive.sh') || s.run?.includes('run-simulator-tests.sh'));
      if (expensive >= 0) assert(guard < expensive, name+' must authorize before expensive work');
    }
  }
});

test('candidate Draft survives its skipped upload-only ancestor while requiring successful admission and package', () => {
  const {jobs} = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  assert(jobs['ios-package'].needs.includes('check-unused'));
  assert(jobs['check-unused'].if.includes("== 'package-upload'"));
  const draft = jobs['ios-draft'];
  assert.deepEqual(draft.needs, ['admission', 'ios-package']);
  assert(draft.if.includes('!cancelled()'), 'override implicit success() for the skipped ancestor');
  for (const dependency of draft.needs) assert(draft.if.includes(`needs.${dependency}.result == 'success'`));
  assert(draft.if.includes("outputs.destination == 'github-draft'"));
});

test('Bot controller keeps App key access behind canonical main and administrator admission', () => {
  const doc = parse(readFileSync('.github/workflows/ios-delivery-bot.yml', 'utf8'));
  assert.deepEqual(Object.keys(doc.on), ['workflow_dispatch']);
  assert.deepEqual(doc.permissions, {contents: 'read', actions: 'read'});
  const job = doc.jobs.controller;
  assert.equal(job.environment, 'aegis-ios-bot');
  for (const condition of ["github.repository == 'gcsagroup/aegis-browser'", "github.ref == 'refs/heads/main'",
    "github.event_name == 'workflow_dispatch'", 'github.run_attempt == 1']) assert(job.if.includes(condition));
  const guard = job.steps.findIndex(step => step.run === 'node scripts/ci/ios-operator.mjs --context controller');
  const keyStep = job.steps.findIndex(step => step.env?.AEGIS_IOS_BOT_PRIVATE_KEY);
  assert(guard >= 0 && keyStep > guard);
  assert.equal(job.steps[keyStep].run, 'bash scripts/ci/run-ios-delivery-bot.sh');
  assert.equal(job.steps[keyStep].env.BOT_INPUTS, '${{ toJSON(inputs) }}');
  assert(!JSON.stringify(doc).includes('AEGIS_ASC_'));
  assert.equal(doc.on.workflow_dispatch.inputs.operation.default, 'Status');
  assert.deepEqual(doc.on.workflow_dispatch.inputs.operation.options, [
    'Status', 'Wait', 'Package', 'Package and upload', 'Draft',
    'Preview GitHub release', 'Publish prerelease', 'Promote to stable',
  ]);
});

test('Bot summary confinement and failure receipts execute through the real shell adapter', () => {
  execFileSync('python3', ['-B', '-m', 'unittest', 'discover', '-s', 'scripts/release', '-p', 'test_ios_delivery_bot_summary.py'], {stdio: 'pipe'});
});

test('Simple and Full expose bounded forms and share the same exact-source engine', () => {
  const workflow = name => parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'));
  const simple = workflow('ios-delivery');
  const full = workflow('ios-delivery-full');
  const inputs = simple.on.workflow_dispatch.inputs;
  assert.deepEqual(Object.keys(inputs), ['operation', 'version', 'build', 'product', 'signing_mode', 'archive_signing',
    'private_alpha', 'private_beta', 'original_run_id', 'approved_source_sha']);
  assert.equal(inputs.signing_mode.default, 'cloud');
  assert.deepEqual(inputs.signing_mode.options, ['cloud', 'manual']);
  assert.equal(inputs.archive_signing.default, 'development');
  assert.deepEqual(inputs.archive_signing.options, ['development', 'ad-hoc', 'unsigned']);
  assert.equal(simple.name, 'iOS Delivery · Simple');
  assert.equal(full.name, 'iOS Delivery · Full');
  assert.deepEqual(inputs.operation.options, ['Package', 'Package and upload', '恢复交付', 'Status', 'Wait', 'Release Wait']);
  assert.deepEqual(inputs.product.options, ['Alpha', 'Beta', 'Release']);
  assert.equal(inputs.product.default, 'Alpha');
  const fullInputs = full.on.workflow_dispatch.inputs;
  assert.equal(fullInputs.signing_mode.default, 'cloud');
  assert.deepEqual(fullInputs.signing_mode.options, ['cloud', 'manual']);
  assert.deepEqual(fullInputs.archive_signing.options, ['development', 'ad-hoc', 'unsigned']);
  assert.deepEqual(fullInputs.operation.options, [
    'Package', 'Package and upload', 'Draft', 'Upload', 'Wait', 'Status',
    'Metadata', 'Compliance', 'Distribute internal', 'Distribute external',
  ]);
  assert.deepEqual(fullInputs.product.options, ['Auto', ...inputs.product.options]);
  assert.equal(fullInputs.product.default, 'Auto');
  assert.equal(inputs.version.required, true);
  assert.equal(inputs.build.required, true);
  assert(!inputs.source && !inputs.advanced);
  assert.deepEqual(Object.keys(full.on.workflow_dispatch.inputs), ['operation', 'version', 'build', 'product', 'source', 'signing_mode', 'archive_signing', 'package_entrypoint', 'groups', 'stage_input', 'approved_source_sha']);
  assert.deepEqual(Object.keys(full.jobs), ['delivery']);
  assert.equal(full.jobs.delivery.uses, './.github/workflows/ios-delivery.yml');
  assert.equal(full.jobs.delivery.with.delivery_mode, 'full');
  assert.equal(full.jobs.delivery.with.delivery_inputs, '${{ toJSON(inputs) }}');
  assert(!full.on.push && !full.on.workflow_call);
  assert.equal(full.permissions.contents, 'write', 'caller must allow the protected Draft job; inner jobs reduce permissions');
  for (const doc of [simple, full]) {
    assert.equal(doc.on.workflow_dispatch.inputs.operation.default, 'Status');
    const form = JSON.stringify(doc.on.workflow_dispatch.inputs);
    assert.doesNotMatch(form.replace('"恢复交付",', ''), /\p{Script=Han}/u);
    assert(!JSON.stringify(doc).includes('secrets:inherit'));
    assert(!JSON.stringify(doc.on).includes('submit'));
  }
  for (const id of ['ios-package', 'store']) {
    const steps = simple.jobs[id].steps;
    const emit = steps.findIndex(s => s.run === 'python3 scripts/release/ios-action.py receipt');
    assert(emit > 0);
    assert.equal(steps[emit].if, id === 'ios-package'
      ? "${{ steps.package.outputs.private_beta == 'false' && env.RELEASE_RECOVERABLE != 'true' }}" : undefined);
  }
});

test('version/build-only status has no artifact, signing or mutation route', () => {
  const doc = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const query = doc.jobs['status-query'];
  assert.equal(query.needs, 'admission');
  assert(query.if.includes("== 'status-query'") && query.if.includes("== 'status-wait'"));
  assert.equal(query.environment, 'aegis-ios-store');
  const serialized = JSON.stringify(query);
  for (const forbidden of ['download-artifact', 'ios-action.py', 'RELEASE_MANIFEST_SHA256', 'PACKAGE_RUN_ID', 'AEGIS_IOS_CERT', 'inputs.']) assert(!serialized.includes(forbidden));
  const auth = query.steps.findIndex(s => s.run?.includes('ios-release-preflight.mjs'));
  const read = query.steps.findIndex(s => s.run === 'bundle exec ruby scripts/release/ios-status.rb');
  assert(auth >= 0 && read > auth);
  assert(query.steps[read].env.AEGIS_ASC_KEY_BASE64.includes('secrets.'));
  assert.equal(query['timeout-minutes'], 40, 'allow the 30-minute wait plus setup and report upload');
  assert(!query['continue-on-error'] && !query.steps[read]['continue-on-error'], 'timeout must remain a failure');
  const report = query.steps.find(s => s.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(report.if, "${{ !cancelled() && hashFiles('.artifacts/ios-status/status.json') != '' }}");
  assert.equal(report.with.path, '.artifacts/ios-status/status.json');
  assert.equal(report.with['if-no-files-found'], 'error');
  for (const id of ['import', 'store']) assert(doc.jobs[id].if.includes("!= 'status-query'"));
});

test('当前 iOS 交付线只允许 main', async () => {
  const lines = JSON.parse(readFileSync('scripts/ci/ios-release-lines.json', 'utf8')).lines;
  const pushed = parse(readFileSync('.github/workflows/quality.yml', 'utf8')).on.push.branches;
  assert.deepEqual(lines, [{name: 'main', ref: 'refs/heads/main'}]);
  assert.ok(pushed.includes('main'));
  assert.ok(!pushed.includes('releases/ios/1.0'));
  const {iosReleasePreflight} = await load();
  await assert.rejects(iosReleasePreflight(sha, {
    environment: {...environment, GITHUB_REF: 'refs/heads/releases/ios/1.0'},
    api: apiFixture(), quality: async () => true,
  }), /dispatch/u);
});

test('maintenance release lines package from their own tip, not current main', async () => {
  const lines = [
    {name: 'main', ref: 'refs/heads/main'},
    {name: 'releases/ios/1.0', ref: 'refs/heads/releases/ios/1.0'},
  ];
  const patchSha = 'd'.repeat(40);
  const {iosReleasePreflight} = await load();
  let qualityBranch;
  const api = async (repo, path) => {
    if (path === '') return {id: 1348409663, default_branch: 'main'};
    if (path === '/git/ref/heads/main') return {object: {sha}};
    if (path === '/git/ref/heads/releases/ios/1.0') return {object: {sha: patchSha}};
    throw new Error(`Unexpected fixture endpoint ${path}`);
  };
  const admitted = await iosReleasePreflight(patchSha, {
    environment: {...environment, GITHUB_SHA: patchSha, GITHUB_REF: 'refs/heads/releases/ios/1.0'},
    lines, api, quality: async (_repo, branch) => { qualityBranch = branch; return true; },
  });
  assert.equal(admitted.line, 'releases/ios/1.0');
  assert.equal(qualityBranch, 'releases/ios/1.0');
  await assert.rejects(iosReleasePreflight(sha, {
    environment: {...environment, GITHUB_REF: 'refs/heads/releases/ios/1.0'},
    lines, api, quality: async () => true,
  }), /release line/u);
  await assert.rejects(iosReleasePreflight(patchSha, {
    environment: {...environment, GITHUB_SHA: patchSha, GITHUB_REF: 'refs/heads/foreign'},
    lines, api, quality: async () => { throw new Error('credential boundary crossed'); },
  }), /dispatch/u);
});

test('candidate admission bounds version components and rejects trailing data before tag lookup', async () => {
  const {iosReleasePreflight} = await load();
  const run = async tag => iosReleasePreflight(sha, {environment: {...environment, RELEASE_DESTINATION: 'github-draft', RELEASE_TAG: tag}, api: apiFixture(), quality: async () => true});
  for (const tag of ['candidate/ios/1.0-alpha.6', 'candidate/ios/1.0.0-beta.7', 'candidate/ios/1.0.0-release.8',
    'candidate/ios/v1.1.0.48-beta']) {
    assert.equal((await run(tag)).admission, 'upstream_quality_verified');
  }
  for (const tag of [`candidate/ios/${'1'.repeat(128)}.0.0-alpha.6`, 'candidate/ios/1.0.0-release.8\n',
    'candidate/ios/1.0.0.0-alpha.6', 'candidate/ios/1.0.0-alpha.0', 'candidate/ios/v1.1.0.0-beta',
    'candidate/ios/v1.1.0.48-beta\n', 'candidate/ios/v1.1.48-beta']) {
    await assert.rejects(run(tag), /candidate tag/iu);
  }
});

test('public package upload is bound to the successful same-run producer', () => {
  const doc = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const packageJob = doc.jobs['ios-package'];
  assert(packageJob.needs.includes('check-unused'));
  assert(packageJob.if.includes("needs.check-unused.result == 'success'"));
  assert.equal(packageJob.env.RELEASE_STAGE, 'package');
  assert(!JSON.stringify(packageJob.env).includes('AEGIS_ASC'));
  assert(packageJob.steps.find(s => s.name === 'Install signing material on the ephemeral runner').if.includes("== 'manual'"));
  const fresh = doc.jobs['check-unused'];
  assert.equal(fresh.env.RELEASE_QUERY_MODE, "${{ needs.admission.outputs.recoverable == 'true' && 'manual-precheck' || 'unused' }}");
  assert.equal(fresh.environment, 'aegis-ios-store');
  const upload = doc.jobs['upload-new'];
  assert.deepEqual(upload.needs, ['admission', 'ios-package', 'seal-package', 'delivery-recovery']);
  assert(upload.if.includes("needs.admission.outputs.operation == 'package-upload'"));
  assert.equal(upload.env.RELEASE_MANIFEST_SHA256, '${{ needs.ios-package.outputs.manifest_sha256 || needs.delivery-recovery.outputs.manifest_sha256 }}');
  assert.equal(upload.env.PACKAGE_RUN_ID, '${{ needs.delivery-recovery.outputs.producer_run_id || github.run_id }}');
  assert.equal(upload.env.IMPORT_KIND, 'new-upload');
  assert.equal(upload.env.RELEASE_STAGE, 'upload');
  assert(upload.steps.find(s => s.run?.includes('ios-restore.py')));
  assert(upload.steps.find(s => s.run === 'python3 scripts/release/ios-action.py export').if.includes('always()'));
  assert.equal(upload.steps.find(s => s.run === 'python3 scripts/release/ios-action.py receipt').if, undefined);
  const packageName = packageJob.steps.find(step => step.with?.path === '.artifacts/ios-delivery/package.zip').with.name;
  const sealName = doc.jobs['seal-package'].steps.find(step => step.uses?.startsWith('actions/download-artifact@')).with.name;
  const uploadState = upload.steps.find(step => step.uses?.startsWith('actions/upload-artifact@')).with.name;
  assert.equal(packageName, sealName);
  for (const [operation, expected] of [['package', 'ios-delivery-37-1'], ['package-upload', 'ios-package-37-1'],
    ['recover-delivery', 'ios-package-37-1']]) {
    const resolved = runInNewContext(packageName.slice(3, -2), {needs: {admission: {outputs: {operation}}},
      github: {run_id: 37, run_attempt: 1}, format: (pattern, ...args) => pattern.replace(/\{(\d)\}/gu, (_match, index) => args[index])});
    assert.equal(resolved, expected);
  }
  assert.equal(uploadState, 'ios-delivery-${{ github.run_id }}-${{ github.run_attempt }}');
});

test('GeoSite freshness gates new archives and same-build rebuilds, while original-byte routes bypass it', () => {
  const {jobs} = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const script = 'bash scripts/ci/ios-verify-delivery-geosite.sh';
  const admission = jobs.admission.steps.find(step => step.run === script);
  assert.equal(admission.if, "${{ steps.plan.outputs.operation == 'package' || steps.plan.outputs.operation == 'package-upload' }}");
  for (const name of ['ios-package', 'private-alpha']) {
    const freshness = jobs[name].steps.findIndex(step => step.run === script);
    const signing = jobs[name].steps.findIndex(step => step.name === 'Install signing material on the ephemeral runner' || step.id === 'inputs');
    assert(freshness >= 0 && freshness < signing, name);
    assert.equal(jobs[name].steps[freshness].if, "${{ env.RELEASE_OPERATION == 'recover-delivery' }}");
  }
  for (const name of ['delivery-recovery', 'private-alpha-recovery', 'upload-new', 'private-beta-store', 'private-alpha-store']) {
    assert(!jobs[name].steps.some(step => step.run === script), name);
  }
});

test('new upload survives an optional skipped ancestor but rejects failed prerequisites and cancellation', () => {
  const {jobs} = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const expression = jobs['upload-new'].if.trim().slice(3, -2).replace(/needs\.([a-z-]+)/gu, 'needs["$1"]');
  const eligible = (patch = {}, cancelled = false) => {
    const needs = {admission: {result: 'success', outputs: {operation: 'package-upload', private_alpha: 'false', private_beta: 'false'}},
      'ios-package': {result: 'success', outputs: {private_beta: 'false'}},
      'seal-package': {result: 'success'}, 'delivery-recovery': {result: 'skipped'}, ...patch};
    // GitHub adds success() unless the condition explicitly uses a status function.
    const implicitSuccess = !/\b(?:always|cancelled|failure|success)\(/u.test(expression);
    return !implicitSuccess && runInNewContext(expression, {needs, cancelled: () => cancelled});
  };
  assert.equal(eligible(), true, 'manual signing skips cloud archive ancestors');
  assert.equal(eligible({}, true), false);
  for (const name of jobs['upload-new'].needs.filter(name => name !== 'delivery-recovery')) {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      const outputs = name === 'admission' ? {operation: 'package-upload'} : {private_beta: 'false'};
      assert.equal(eligible({[name]: {result, outputs}}), false, `${name}: ${result}`);
    }
  }
  assert.equal(eligible({admission: {result: 'success', outputs: {operation: 'package', private_alpha: 'false', private_beta: 'false'}}}), false);
  assert.equal(eligible({'ios-package': {result: 'success', outputs: {private_beta: 'true'}}}), false);
});

test('external Beta crosses the protected store gate without publishing signed bytes', () => {
  const {jobs} = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const steps = jobs['ios-package'].steps;
  assert(!steps.some(s => s.run === 'python3 scripts/release/ios-action.py manual-upload'));
  const store = jobs['private-beta-store'];
  assert.equal(store.environment, 'aegis-ios-store');
  assert(store.needs.includes('ios-package'));
  assert(store.if.includes("needs.ios-package.result == 'success'"));
  assert(store.if.includes("needs.ios-package.outputs.private_beta == 'true'"));
  assert.equal(store.env.RELEASE_MANIFEST_SHA256, '${{ needs.ios-package.outputs.manifest_sha256 || needs.delivery-recovery.outputs.manifest_sha256 }}');
  const restore = store.steps.findIndex(s => s.run?.endsWith('ios-action.py restore-manual-package'));
  const quota = store.steps.findIndex(s => s.run?.endsWith('ios-action.py manual-preflight'));
  const upload = store.steps.findIndex(s => s.run?.endsWith('ios-action.py manual-upload'));
  assert(restore >= 0 && restore < quota && quota < upload);
  assert.equal(store.steps[quota].env, undefined);
  assert(store.steps[upload].if.includes('steps.quota.outputs.manifest_sha256 == env.RELEASE_MANIFEST_SHA256'));
  assert.equal(store.steps[upload].env.AEGIS_IOS_VERIFIED_MANIFEST_SHA256, '${{ steps.quota.outputs.manifest_sha256 }}');
  assert.equal(store.steps[upload].env.AEGIS_ASC_KEY_BASE64, '${{ secrets.AEGIS_ASC_KEY_BASE64 }}');
  assert(!Object.keys(store.steps[upload].env).some(key => key.includes('TEST_NODE') || key.includes('DISTRIBUTION')));
  const archive = steps.find(s => s.with?.path === '.artifacts/ios-delivery/package.zip');
  assert.equal(archive.if, "${{ steps.package.outputs.private_beta == 'false' }}");
  const uploads = store.steps.filter(s => s.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].with.path, '${{ steps.private-evidence.outputs.receipt_path }}');
  const cleanup = store.steps.find(s => s.run?.endsWith('ios-action.py cleanup-manual-restore'));
  assert(cleanup.if.includes("steps.checkout.outcome == 'success'"));
  for (const job of ['seal-package', 'upload-new', 'ios-draft']) {
    assert(jobs[job].if.includes("needs.ios-package.outputs.private_beta == 'false'"));
  }
});

test('manual recovery routes each product to its admitted archive and Store jobs', () => {
  const workflow = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const {jobs} = workflow;
  const {inputs} = workflow.on.workflow_dispatch;
  assert(inputs.operation.options.includes('恢复交付'));
  assert.deepEqual(inputs.private_beta.options, ['no', 'external']);
  assert(!workflow.concurrency.group.includes('恢复交付'));
  assert(jobs.import.if.includes("!= 'recover-delivery'"));
  assert(jobs.store.if.includes("!= 'recover-delivery'"));
  const eligible = (job, needs, cancelled = false) => {
    const condition = jobs[job].if.trim().slice(3, -2).replace(/needs\.([a-z-]+)/gu, 'needs["$1"]');
    const github = {event_name: 'workflow_dispatch', ref: 'refs/heads/main', run_attempt: 1,
      workflow_ref: 'gcsagroup/aegis-browser/.github/workflows/ios-delivery.yml@refs/heads/main'};
    return runInNewContext(condition, {needs, github, cancelled: () => cancelled}, {
      contextCodeGeneration: {strings: false, wasm: false},
      timeout: 1000,
    });
  };
  for (const [profile, kind, store, pack] of [
    ['alpha', 'standard', 'upload-new', 'ios-package'], ['beta', 'standard', 'upload-new', 'ios-package'],
    ['release', 'standard', 'upload-new', 'ios-package'], ['beta', 'external-beta', 'private-beta-store', 'ios-package'],
    ['alpha', 'private-alpha', 'private-alpha-store', 'private-alpha'],
    ['alpha', 'private-alpha-presets', 'private-alpha-store', 'private-alpha'],
  ]) {
    for (const route of ['rebuild', 'upload', 'reconcile']) {
      const privateAlpha = kind === 'private-alpha' || kind === 'private-alpha-presets';
      const needs = {
        admission: {result: 'success', outputs: {operation: 'recover-delivery', destination: 'testflight',
          profile, private_alpha: String(privateAlpha), alpha_presets: String(kind === 'private-alpha-presets'),
          private_beta: String(kind === 'external-beta'), signing_mode: 'manual'}},
        'delivery-recovery': privateAlpha ? {result: 'skipped'} : {result: 'success', outputs: {route}},
        'private-alpha-recovery': privateAlpha ? {result: 'success', outputs: {route}} : {result: 'skipped'},
        'check-unused': {result: 'skipped'}, 'ios-archive': {result: 'skipped'}, 'ios-package': {result: 'skipped'},
        'seal-package': {result: 'skipped'}, 'private-alpha': {result: 'skipped'},
      };
      assert.equal(eligible(pack, needs), route === 'rebuild', `${profile} ${kind} ${route}`);
      assert.equal(eligible(store, needs), route === 'upload', `${profile} ${kind} ${route}`);
      if (route === 'rebuild') {
        needs[pack] = {result: 'success', outputs: {private_beta: String(kind === 'external-beta'), manifest_sha256: sha}};
        needs['seal-package'] = {result: 'success'};
        assert(eligible(store, needs));
        assert(!eligible(store, needs, true));
      }
    }
  }
});

test('Full explicitly forwards named secrets while protected jobs resolve environment values', () => {
  const simple = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const full = parse(readFileSync('.github/workflows/ios-delivery-full.yml', 'utf8'));
  const expected = ['AEGIS_ASC_KEY_ID', 'AEGIS_ASC_ISSUER_ID', 'AEGIS_ASC_KEY_BASE64'];
  const signing = ['AEGIS_IOS_DISTRIBUTION_P12_BASE64', 'AEGIS_IOS_DISTRIBUTION_P12_PASSWORD',
    'AEGIS_IOS_APP_PROFILE_BASE64', 'AEGIS_IOS_SAFARI_PROFILE_BASE64', 'AEGIS_IOS_SHARE_PROFILE_BASE64'];
  const alphaAnchor = ['AEGIS_IOS_TEST_NODE_BASE64', 'AEGIS_IOS_TEST_SUBSCRIPTION_BASE64'];
  assert.deepEqual(Object.keys(simple.on.workflow_call.secrets),
    ['AEGIS_IOS_ALPHA_NODES_BASE64', ...alphaAnchor, ...expected, ...signing]);
  assert(!JSON.stringify(simple).includes('AEGIS_IOS_EXTERNAL_BETA_NODES_BASE64'));
  assert.equal(simple.on.workflow_call.secrets.AEGIS_IOS_ALPHA_NODES_BASE64.required, false);
  for (const name of alphaAnchor) assert.equal(simple.on.workflow_call.secrets[name].required, false);
  assert.deepEqual(Object.keys(full.jobs.delivery.secrets), [...expected, ...signing]);
  for (const name of expected) {
    assert.equal(simple.on.workflow_call.secrets[name].required, true);
    assert.equal(full.jobs.delivery.secrets[name], '${{ secrets.'+name+' }}');
  }
  assert.notEqual(full.jobs.delivery.secrets, 'inherit');
  for (const id of ['status-query', 'check-unused', 'store', 'upload-new']) assert.equal(simple.jobs[id].environment, 'aegis-ios-store');
  assert(!JSON.stringify(simple.jobs.admission).includes('secrets.'));
  assert(!JSON.stringify(simple.jobs['ios-package'].env).includes('AEGIS_ASC'));
  for (const name of signing) {
    assert.equal(simple.on.workflow_call.secrets[name].required, false);
    assert.equal(full.jobs.delivery.secrets[name], '${{ secrets.'+name+' }}');
  }
});

test('hosted signing loads only environment secrets after source admission and cleans up before artifact upload', () => {
  const doc = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const job = doc.jobs['ios-package'];
  assert.equal(job['runs-on'], '${{ fromJSON(needs.admission.outputs.signing_runner_labels) }}');
  assert.equal(job.environment, 'aegis-ios-signing');
  assert.equal(job.env.DEVELOPER_DIR, '/Applications/Xcode.app/Contents/Developer');
  const ruby = job.steps.findIndex(s => s.uses === './.github/actions/ensure-ios-ruby');
  assert(ruby >= 0);
  assert(!job.steps.some(s => s.uses?.startsWith('ruby/setup-ruby@')),
    'ios-package must not call ruby/setup-ruby directly; it hard-codes /Users/runner on macOS');
  const setup = job.steps.findIndex(s => s.run === 'python3 scripts/release/hosted-signing.py setup');
  const source = job.steps.findIndex(s => s.run?.includes('ios-release-preflight.mjs'));
  const pack = job.steps.findIndex(s => s.run === 'python3 scripts/release/ios-action.py package');
  const cleanup = job.steps.findIndex(s => s.run === 'python3 scripts/release/hosted-signing.py cleanup');
  const upload = job.steps.findIndex(s => s.uses?.startsWith('actions/upload-artifact@'));
  assert(ruby < source && source >= 0 && source < setup && setup < pack && pack < cleanup && cleanup < upload);
  assert(job.steps[cleanup].if.includes("steps.checkout.outcome == 'success'"));
  assert(job.steps[cleanup].if.includes("steps.signing.outcome == 'failure'"));
  assert.equal(Object.keys(job.steps[setup].env).length, 5);
  assert(Object.values(job.steps[setup].env).every(v => v.startsWith('${{ secrets.AEGIS_IOS_')));
  assert(!JSON.stringify(doc.jobs.admission).includes('secrets.'));
});

test('rejected signing runner cannot export stale state or run cleanup from an old checkout', () => {
  const {jobs} = parse(readFileSync('.github/workflows/ios-delivery.yml', 'utf8'));
  const job = jobs['upload-new'];
  const evaluate = (step, outcomes) => runInNewContext(step.if.slice(3, -2).replace(/steps\.([\w-]+)\.outcome/gu, 'outcomes["$1"]'),
    {always: () => true, outcomes, env: {RELEASE_RECOVERABLE: 'true'}});
  const exportStep = job.steps.find(step => step.id === 'export');
  const artifact = job.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'));
  const cleanup = job.steps.find(step => step.run?.endsWith('cleanup-manual-restore'));
  for (const step of [exportStep, artifact, cleanup]) {
    assert.equal(evaluate(step, {checkout: 'skipped', 'manual-restore': 'success', export: 'success'}), false);
  }
  assert.equal(evaluate(exportStep, {checkout: 'success', 'manual-restore': 'failure'}), false);
  assert.equal(evaluate(exportStep, {checkout: 'success', 'manual-restore': 'success'}), true);
  assert.equal(evaluate(artifact, {checkout: 'success', export: 'failure'}), false);
  assert.equal(evaluate(artifact, {checkout: 'success', export: 'success'}), true);
  assert.equal(evaluate(cleanup, {checkout: 'success', 'manual-restore': 'failure'}), true);
});

test('public release workflow limits write permission to the serialized publisher', () => {
  const doc = parse(readFileSync('.github/workflows/ios-github-release.yml', 'utf8'));
  assert.deepEqual(Object.keys(doc.on), ['workflow_dispatch']);
  assert.deepEqual(doc.permissions, {actions: 'read', contents: 'read'});
  assert.deepEqual(doc.jobs.preview.permissions, {actions: 'read', contents: 'read'});
  assert.deepEqual(doc.jobs.publish.permissions, {actions: 'read', contents: 'write'});
  assert.deepEqual(doc.jobs.publish.needs, ['preview', 'stable-approval']);
  assert(doc.jobs.publish.if.includes("inputs.operation == 'Publish prerelease'"));
  assert(doc.jobs.publish.if.includes("inputs.operation == 'Promote stable'"));
  assert(doc.jobs['stable-approval'].if.includes("inputs.operation == 'Promote stable'"));
  assert(!doc.jobs.publish.if.includes('Publish Beta'));
  assert(!doc.jobs.publish.if.includes('Publish stable'));
  assert(doc.jobs.publish.if.includes("needs.stable-approval.result == 'skipped'"));
  assert(doc.jobs.publish.if.includes("needs.stable-approval.result == 'success'"));
  assert(doc.jobs.publish.if.includes("vars.AEGIS_IOS_GITHUB_RELEASE_ENABLED == 'true'"));
  assert.equal(doc.jobs.publish.environment, undefined);
  assert.equal(doc.jobs['stable-approval'].environment, 'aegis-ios-github-production');
  assert.deepEqual(doc.jobs['stable-approval'].permissions, {});
  assert.equal(doc.jobs['stable-approval'].concurrency, undefined);
  assert.equal(doc.concurrency, undefined);
  assert.equal(doc.jobs.preview.concurrency, undefined);
  assert.equal(doc.jobs.publish.concurrency.queue, 'max');
  assert.equal(doc.jobs.publish.concurrency['cancel-in-progress'], undefined);
  const controller = parse(readFileSync('.github/workflows/ios-delivery-bot.yml', 'utf8'));
  assert.match(controller.concurrency.group, /Preview GitHub release.*release-preview/u);
  assert(!JSON.stringify(doc).includes('administration:'));
  for (const job of Object.values(doc.jobs)) assert(!JSON.stringify(job).includes('secrets.'));
  assert.equal(doc.jobs.preview.env.AEGIS_IOS_GITHUB_RELEASE_ADMIN_IDS, '${{ vars.AEGIS_IOS_GITHUB_RELEASE_ADMIN_IDS }}');
  for (const job of [doc.jobs.preview, doc.jobs.publish]) {
    const artifactDownloads = job.steps.filter(step => step.uses?.startsWith('actions/download-artifact@'));
    assert.equal(artifactDownloads.length, 0, 'artifact bytes are checked before extracting their payload');
    const packageDownload = job.steps.find(step => step.run?.includes('ios-github-release.py download-package'));
    assert.equal(packageDownload.env.PACKAGE_ARTIFACT_ID, '${{ steps.locate.outputs.package_artifact_id }}');
    assert(packageDownload.run.includes('--package-artifact-id "$PACKAGE_ARTIFACT_ID"'));
    assert(!packageDownload.run.includes('${{'));
    const extract = job.steps.find(step => step.run?.includes('ios-github-release.py extract'));
    assert(extract?.run.includes('--status-run-id "$STATUS_RUN_ID"'));
    const planStep = job.steps.find(step => /ios-github-release\.py (?:preview|publish) /u.test(step.run));
    assert.equal(planStep.env.STATUS_ARTIFACT_ID, '${{ steps.locate.outputs.status_artifact_id }}');
    assert(planStep.run.includes('--status-artifact-id "$STATUS_ARTIFACT_ID"'));
    assert(!planStep.run.includes('${{'));
  }
});

test('Development signing verification has its own dispatch and retains no remote package or diagnostics', () => {
  const workflow = parse(readFileSync('.github/workflows/ios-development-verification.yml', 'utf8'));
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.match(workflow.concurrency.group, /^ios-development-verification-/u);
  assert.deepEqual(workflow.permissions, {contents: 'read', actions: 'read'});
  assert.match(workflow.jobs.admission.if, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(workflow.jobs.admission.if, /github\.run_attempt == 1/u);
  assert.equal(workflow.jobs.verify.needs, 'admission');
  assert.match(workflow.jobs.verify['runs-on'].group, /needs\.admission\.outputs\.runner_group/u);
  assert.deepEqual(workflow.jobs.verify['runs-on'].labels.slice(0, 3), ['self-hosted', 'macOS', 'ARM64']);
  assert.equal(workflow.jobs.verify.environment, 'aegis-ios-development-verification');
  const steps = workflow.jobs.verify.steps;
  const verify = steps.findIndex(step => step.run?.includes('ios-development-verification.py'));
  const preflight = steps.findIndex(step => step.run?.includes('--context development-verification'));
  assert(preflight >= 0 && verify > preflight);
  assert.match(steps[verify].run, /^exec python3 -I -B .* < \/dev\/null$/u);
  const serialized = JSON.stringify(workflow);
  assert.doesNotMatch(serialized, /upload-artifact|download-artifact|setup-go|secrets\.|ASC_|P12|testflight|fastlane|allowProvisioningUpdates/iu);
});
