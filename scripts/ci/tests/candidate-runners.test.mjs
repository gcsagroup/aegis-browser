import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {parse} from 'yaml';

const {jobs} = parse(readFileSync('.github/workflows/chromium-candidate.yml', 'utf8'));

test('candidate preflight only supplies configured, platform-constrained lanes to the matrix', t => {
  const route = jobs.preflight.steps.find(step => step.id === 'routes');
  assert.equal(jobs.preflight['runs-on'], 'ubuntu-latest');
  for (const key of ['AEGIS_BUILD_RUNNERS_READY', 'AEGIS_WINDOWS_CANDIDATE_RUNNER', 'AEGIS_ANDROID_CANDIDATE_RUNNER']) {
    assert.equal(route.env[key], '${{ vars.' + key + ' }}');
  }
  assert.equal(jobs.build.if, "${{ needs.preflight.outputs.enabled == 'true' }}");
  assert.equal(jobs.build.strategy.matrix, '${{ fromJSON(needs.preflight.outputs.matrix) }}');
  assert.equal(jobs.build['runs-on'], '${{ matrix.labels }}');
  const dir = mkdtempSync(join(tmpdir(), 'aegis-matrix-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const run = (name, vars) => {
    const env = {PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1', GITHUB_OUTPUT: join(dir, name),
      GITHUB_REPOSITORY: 'gcsagroup/aegis-browser', ...vars};
    execFileSync('bash', ['-e', '-c', route.run], {env});
    const values = Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('\n').map(line => line.split('=')));
    return [values.enabled, JSON.parse(values.matrix).include.map(row => row.platform), values.skipped];
  };
  assert.deepEqual(run('off', {}), ['false', [], 'android, mac, windows']);
  const ready = {AEGIS_BUILD_RUNNERS_READY: 'true', AEGIS_WINDOWS_CANDIDATE_RUNNER: 'win-01'};
  assert.deepEqual(run('some', ready), ['true', ['mac', 'windows'], 'android']);
  assert.deepEqual(run('all', {...ready, AEGIS_ANDROID_CANDIDATE_RUNNER: 'linux-01'}),
    ['true', ['mac', 'windows', 'android'], '']);
  const summary = (enabled, builds, preflight = 'success') => spawnSync('bash', ['-e', '-c', jobs.summary.steps[0].run], {
    env: {ENABLED: enabled, BUILDS: builds, PREFLIGHT: preflight, SKIPPED: 'android', GITHUB_STEP_SUMMARY: join(dir, 'summary')},
  }).status;
  assert.equal(summary('false', 'skipped'), 0);
  assert.match(readFileSync(join(dir, 'summary'), 'utf8'), /三平台验收未完成/u);
  assert.equal(summary('true', 'success'), 0);
  assert.notEqual(summary('true', 'skipped'), 0);
  assert.notEqual(summary('true', 'failure'), 0);
  assert.notEqual(summary('false', 'skipped', 'failure'), 0);
});

test('hosted upstream evidence is independent of dedicated runner availability', () => {
  const {steps} = jobs.preflight;
  const check = steps.find(step => step.run?.includes('check-chromium-upstream.py'));
  const upload = steps.find(step => step.with?.name === 'candidate-upstream');
  assert.equal(check.if, undefined);
  assert.equal(upload.if, 'always()');
  assert.equal(upload.with.path, 'ci-evidence/upstream');
  assert.equal(upload.with['if-no-files-found'], 'error');
  assert(steps.indexOf(check) < steps.indexOf(upload));
  const route = steps.find(step => step.id === 'routes');
  assert(steps.indexOf(upload) < steps.indexOf(route));
  assert.equal(route['continue-on-error'], undefined);
});

test('Windows assistant checks use the runner default shell and fail independently', () => {
  const {steps} = jobs.build;
  const checks = steps.filter(step => step.run?.match(/(?:assistant_package_test|aegis_assistant)\.py/u));
  assert.equal(checks.length, 2);
  assert.match(checks[0].run, /assistant_package_test\.py$/u);
  assert.match(checks[1].run, /aegis_assistant\.py$/u);
  for (const check of checks) {
    assert.equal(check.if, "matrix.platform == 'windows'");
    assert.equal(check.shell, undefined);
    assert.equal(check['continue-on-error'], undefined);
  }
});

test('paid Windows trial needs a configured runner, an explicit request and the original first-attempt budget', () => {
  const trial = jobs['windows-hosted-trial'];
  assert.equal(jobs['windows-trial-preflight']['runs-on'], 'windows-2025');
  assert.equal(trial.needs, 'windows-trial-preflight');
  assert.equal(trial['runs-on'], 'aegis-windows-32');
  assert.equal(trial['timeout-minutes'], 240);
  assert.equal(trial.if, "${{ inputs.windows_hosted_trial && !inputs.windows_preflight_only && github.repository == 'gcsagroup/aegis-browser' && github.run_attempt == 1 && vars.AEGIS_WINDOWS_TRIAL_RUNNER == 'aegis-windows-32' }}");
});
