#!/usr/bin/env node
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import YAML from 'yaml';
import {qualityBranchNames} from './ios-release-lines.mjs';

const expectedActions = new Set([
  'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  'actions/setup-node@820762786026740c76f36085b0efc47a31fe5020',
  'actions/setup-python@5fda3b95a4ea91299a34e894583c3862153e4b97',
  'actions/setup-go@40f1582b2485089dde7abd97c1529aa768e1baff',
  'actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a',
  'actions/setup-node@2028fbc5c25fe9cf00d9f06a71cc4710d4507903',
  'actions/setup-java@0f481fcb613427c0f801b606911222b5b6f3083a',
  'actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f',
  'pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413',
  'actions/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd',
]);

function fail(message) {
  throw new Error(message);
}

function array(value) {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

const forkCiRoute = "github.repository != 'quinn521/aegis-browser' || github.event_name == 'workflow_dispatch' || github.base_ref == 'develop' || (github.event_name == 'push' && github.ref == 'refs/heads/develop')";
const forkPrRoute = "github.repository != 'quinn521/aegis-browser' || github.base_ref == 'develop'";

function validateSyncMergeMethod(workflow) {
  const expected = {
    name: 'Sync PR Merge Method',
    on: {pull_request_target: {branches: ['develop', 'main'], types: ['auto_merge_enabled']}},
    permissions: {contents: 'read', 'pull-requests': 'write'},
    concurrency: {
      group: '${{ github.workflow }}-pr-${{ github.event.pull_request.number }}',
      'cancel-in-progress': false,
    },
    jobs: {
      'enforce-merge-method': {
        name: 'enforce-sync-merge-method',
        if: '${{ (github.event.pull_request.head.repo.id == github.event.repository.id) && (' + forkPrRoute + ') }}',
        'runs-on': 'ubuntu-24.04',
        'timeout-minutes': 5,
        steps: [
          ...['develop', 'main'].map((branch) => ({
            name: `Check out trusted ${branch}`,
            if: "${{ github.base_ref == '" + branch + "' }}",
            uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
            with: {ref: `refs/heads/${branch}`, 'persist-credentials': false, 'fetch-depth': 1},
          })),
          {
            name: 'Reject incorrect sync PR auto-merge',
            uses: 'actions/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd',
            with: {
              'github-token': '${{ github.token }}',
              script: "const {pathToFileURL} = require('node:url');\n" +
                'const moduleUrl = pathToFileURL(`${process.env.GITHUB_WORKSPACE}/scripts/ci/sync-merge-method-hook.mjs`).href;\n' +
                'const hook = await import(moduleUrl);\n' +
                'await hook.run({github, context, core});\n',
            },
          },
        ],
      },
    },
  };
  if (!isDeepStrictEqual(workflow, expected)) fail('Sync merge method workflow must use the pinned trusted-base metadata contract');
}

try {
  if (process.argv.length > 8) fail('Unexpected workflow path argument');
  validateSyncMergeMethod(YAML.parse(readFileSync('.github/workflows/sync-merge-method.yml', 'utf8')));
  const path = resolve(process.argv[2] ?? '.github/workflows/quality.yml');
  const cppPath = resolve(process.argv[7] ?? '.github/workflows/cpp-unit-tests.yml');
  const cppSource = readFileSync(cppPath, 'utf8');
  const cppWorkflow = YAML.parse(cppSource);
  const iosValidationWorkflow = YAML.parse(readFileSync('.github/workflows/ios-release-validation.yml', 'utf8'));
  const iosPath = resolve(process.argv[3] ?? '.github/workflows/ios-coverage.yml');
  const otherPath = resolve(process.argv[4] ?? '.github/workflows/other-platform-coverage.yml');
  const androidPath = resolve(process.argv[5] ?? '.github/workflows/android-java-coverage.yml');
  const prTitlePath = resolve(process.argv[6] ?? '.github/workflows/pr-title.yml');
  const prTitleSource = readFileSync(prTitlePath, 'utf8');
  const prTitleWorkflow = YAML.parse(prTitleSource);
  const otherSource = readFileSync(otherPath, 'utf8');
  const androidSource = readFileSync(androidPath, 'utf8');
  const otherWorkflow = YAML.parse(otherSource);
  const androidWorkflow = YAML.parse(androidSource);
  const source = readFileSync(path, 'utf8');
  const iosSource = readFileSync(iosPath, 'utf8');
  const workflow = YAML.parse(source);
  const iosWorkflow = YAML.parse(iosSource);
  if (!workflow || typeof workflow !== 'object') fail('Workflow must be a YAML object');
  if (!iosWorkflow || typeof iosWorkflow !== 'object') fail('iOS workflow must be a YAML object');
  if (!prTitleWorkflow || typeof prTitleWorkflow !== 'object') fail('PR title workflow must be a YAML object');
  const ready = "github.event_name != 'pull_request' || toJSON(github.event.pull_request.draft) == 'false'";
  const readyCondition = '${{ ' + ready + ' }}';
  const androidCoverageCondition = "${{ needs.impact.outputs.run == 'true' && (" + ready + ') }}';
  const summaryCondition = '${{ always() && (' + ready + ') }}';
  const summaryName = '${{ (' + forkCiRoute + ') && (' + ready + ") && 'quality-gate' || 'quality-deferred-draft-or-missing-metadata' }}";
  const integrationBranches = ['develop', 'main'];
  const automaticEvents = ['pull_request', 'push'];
  const prTypes = ['opened', 'reopened', 'synchronize', 'ready_for_review', 'converted_to_draft'].sort();
  const expectedConcurrency = "${{ github.workflow }}-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || github.event_name == 'push' && format('push-{0}-{1}', github.ref, github.sha) || format('dispatch-{0}', github.run_id) }}";
  const otherConcurrency = expectedConcurrency.replace(
    '${{ github.workflow }}-', "other-platform-coverage-${{ inputs.lane || 'reporting' }}-");
  const cancelStalePR = "${{ github.event_name == 'pull_request' }}";
  const reportingWorkflows = [
    ['Other platform coverage', otherWorkflow], ['Android coverage', androidWorkflow],
  ];
  for (const [label, automatic] of [
    ['Quality', workflow], ['C++', cppWorkflow], ['iOS validation', iosValidationWorkflow], ...reportingWorkflows,
  ]) {
    if (JSON.stringify(array(automatic?.on?.pull_request?.types).sort()) !== JSON.stringify(prTypes)) {
      fail(`${label} PR event types must be exactly opened, reopened, synchronize, ready_for_review and converted_to_draft`);
    }
    for (const [id, job] of Object.entries(automatic.jobs ?? {})) {
      if (id === 'quality-gate' || job.name === 'quality-gate') {
        fail(`${label}/${id} may not use the required check name or ID for a skipped Draft job`);
      }
      const cloudExercise = automatic === iosValidationWorkflow && id === 'cloud-poc';
      const androidCoverage = automatic === androidWorkflow && id === 'android-java-coverage';
      const iosImpact = automatic === iosValidationWorkflow && id === 'impact';
      const iosContracts = automatic === iosValidationWorkflow && id === 'contracts';
      const iosArchive = automatic === iosValidationWorkflow && id === 'ios-archive';
      const otherPlatforms = automatic === workflow && id === 'other-platforms';
      const otherCoverage = automatic === otherWorkflow;
      const coverageLane = id === 'shell-coverage' ? 'linux' : 'windows';
      const coverageCallCondition = "${{ (inputs.lane == '' || inputs.lane == '" + coverageLane + "') && (" + ready + ') }}';
      const expectedCondition = cloudExercise
        ? "${{ github.event_name == 'workflow_dispatch' && inputs.exercise == 'cloud-poc' && github.repository == 'gcsagroup/aegis-browser' }}"
        : iosImpact ? "${{ inputs.exercise != 'cloud-poc' && (" + ready + ") && (github.event_name == 'workflow_dispatch' || github.repository == 'gcsagroup/aegis-browser') }}"
          : iosContracts ? '${{ inputs.exercise != \'cloud-poc\' && (' + ready + ') && needs.impact.result == \'success\' && (github.event_name == \'workflow_dispatch\' || (needs.impact.outputs.ios == \'true\' && needs.impact.outputs.integrate == \'true\')) }}'
            : iosArchive ? '${{ inputs.exercise != \'cloud-poc\' && (' + ready + ') && needs.impact.result == \'success\' && needs.contracts.result == \'success\' && (github.event_name == \'workflow_dispatch\' || needs.impact.outputs.deep == \'true\') }}'
              : otherPlatforms ? '${{ (' + ready + ') && needs.quality.result == \'success\' && needs.impact.result == \'success\' && (needs.impact.outputs.android == \'true\' || needs.impact.outputs.windows == \'true\' || needs.impact.outputs.linux == \'true\') && needs.impact.outputs.integrate == \'true\' }}'
                : automatic === workflow && id === 'quality-summary' ? summaryCondition
                  : androidCoverage ? androidCoverageCondition
                    : otherCoverage ? id === 'lane-result' ? "${{ always() && inputs.lane != '' }}" : coverageCallCondition
                      : readyCondition;
      const routesFork = (id === 'impact' && !iosImpact) || id === 'quality-summary' ||
        automatic === cppWorkflow || otherCoverage;
      const admitted = routesFork
        ? '${{ (' + expectedCondition.slice(4, -3) + ') && (' + forkCiRoute + ') }}'
        : expectedCondition;
      if (job.if !== admitted) {
        fail(`${label}/${id} must require explicit Ready PR metadata, preserve non-PR execution and summary always()`);
      }
    }
  }
  if (JSON.stringify(array(iosValidationWorkflow.jobs['ios-archive'].needs)) !== JSON.stringify(['impact', 'contracts'])) {
    fail('iOS archive must wait for routing and Linux contracts');
  }
  if (iosValidationWorkflow.jobs.contracts?.needs !== 'impact') fail('iOS contracts must wait for routing');
  const triggers = workflow.on ?? {};
  const triggerNames = Object.keys(triggers).sort();
  if (JSON.stringify(triggerNames) !== JSON.stringify(['pull_request', 'push', 'workflow_dispatch'])) {
    fail(`Unexpected workflow triggers: ${triggerNames.join(', ')}`);
  }
  for (const event of automaticEvents) {
    const config = triggers[event] ?? {};
    const expectedBranches = event === 'push' ? qualityBranchNames().sort() : integrationBranches;
    if (JSON.stringify(array(config.branches).sort()) !== JSON.stringify(expectedBranches)) fail(`${event} must target exactly its admitted quality branches`);
    if ('branches-ignore' in config) fail(`${event} may not exclude branches`);
    if ('paths' in config || 'paths-ignore' in config) fail(`${event} may not filter paths`);
  }
  for (const [label, report] of reportingWorkflows) {
    const callEvent = report === otherWorkflow ? ['workflow_call'] : [];
    if (JSON.stringify(Object.keys(report?.on ?? {}).sort()) !== JSON.stringify([...automaticEvents, ...callEvent, 'workflow_dispatch'])) {
      fail(`${label} must support PRs, integration pushes and manual dispatch`);
    }
    for (const [event, config] of [
      ['pull_request', report.on.pull_request ?? {}],
      ['push', report.on.push ?? {}],
    ]) {
      const expectedKeys = event === 'pull_request' ? ['branches', 'types'] : ['branches'];
      if (
        JSON.stringify(Object.keys(config).sort()) !== JSON.stringify(expectedKeys) ||
        JSON.stringify(array(config.branches).sort()) !== JSON.stringify(integrationBranches)
      ) fail(`${label} ${event} must cover exactly the admitted branches without event-level path filters`);
    }
    if (report.permissions?.contents !== 'read' || Object.values(report.permissions ?? {}).includes('write')) {
      fail(`${label} workflow permissions must be read-only`);
    }
    const reportConcurrency = report === otherWorkflow ? otherConcurrency : expectedConcurrency;
    if (report.concurrency?.group !== reportConcurrency || report.concurrency?.['cancel-in-progress'] !== cancelStalePR) {
      fail(`${label} must isolate each target SHA and dispatch, and cancel only stale PR runs`);
    }
  }
  if (JSON.stringify(Object.keys(iosWorkflow.on ?? {})) !== JSON.stringify(['workflow_dispatch'])) {
    fail('iOS coverage must remain manual-only');
  }
  if (iosWorkflow.permissions?.contents !== 'read' || Object.values(iosWorkflow.permissions ?? {}).includes('write')) {
    fail('iOS coverage workflow permissions must be read-only');
  }
  if (iosWorkflow.concurrency?.['cancel-in-progress'] == null) fail('iOS coverage must define concurrency and cancellation');
  const prTitleTriggers = prTitleWorkflow.on ?? {};
  if (JSON.stringify(Object.keys(prTitleTriggers)) !== JSON.stringify(['pull_request_target'])) {
    fail('PR title workflow must use only pull_request_target');
  }
  const prTitleTrigger = prTitleTriggers.pull_request_target ?? {};
  if (JSON.stringify(array(prTitleTrigger.branches).sort()) !== JSON.stringify(['develop', 'main'])) {
    fail('PR title workflow must target exactly main and develop');
  }
  if (JSON.stringify(array(prTitleTrigger.types).sort()) !== JSON.stringify(['edited', 'opened', 'reopened', 'synchronize'])) {
    fail('PR title workflow event types must be exactly opened, reopened, synchronize and edited');
  }
  if (
    prTitleWorkflow.permissions?.contents !== 'read' ||
    prTitleWorkflow.permissions?.['pull-requests'] !== 'write' ||
    Object.keys(prTitleWorkflow.permissions ?? {}).sort().join(',') !== 'contents,pull-requests'
  ) fail('PR title workflow permissions must be contents: read and pull-requests: write only');
  if (
    prTitleWorkflow.concurrency?.group !== "${{ github.workflow }}-pr-${{ github.event.pull_request.number }}" ||
    prTitleWorkflow.concurrency?.['cancel-in-progress'] !== true
  ) fail('PR title workflow concurrency must isolate and cancel stale runs for the same PR');
  const prTitleJobs = prTitleWorkflow.jobs ?? {};
  if (JSON.stringify(Object.keys(prTitleJobs)) !== JSON.stringify(['normalize-title'])) {
    fail('PR title workflow job set must be exactly normalize-title');
  }
  const prTitleJob = prTitleJobs['normalize-title'];
  if (prTitleJob?.name !== 'normalize-pr-title' || prTitleJob?.['runs-on'] !== 'ubuntu-24.04' || prTitleJob?.['timeout-minutes'] !== 5) {
    fail('PR title job identity, runner, or timeout changed');
  }
  if (prTitleJob?.permissions || 'continue-on-error' in (prTitleJob ?? {}) || prTitleJob?.if !== '${{ ' + forkPrRoute + ' }}') {
    fail('PR title job may not override permissions, suppress failures, or change fork PR routing');
  }
  const prTitleSteps = array(prTitleJob?.steps);
  if (prTitleSteps.length !== 2 || prTitleSteps.some((step) => 'continue-on-error' in step || 'run' in step)) {
    fail('PR title workflow must contain exactly two action-only steps');
  }
  const prTitleCheckout = prTitleSteps[0];
  if (
    prTitleCheckout?.uses !== 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1' ||
    prTitleCheckout.with?.ref !== '${{ github.event.pull_request.base.sha }}' ||
    prTitleCheckout.with?.['persist-credentials'] !== false ||
    prTitleCheckout.with?.['fetch-depth'] !== 1
  ) fail('PR title workflow must checkout only the trusted base SHA without credentials');
  const prTitleScript = prTitleSteps[1];
  if (
    prTitleScript?.uses !== 'actions/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd' ||
    prTitleScript.with?.['github-token'] !== '${{ github.token }}' ||
    !String(prTitleScript.with?.script ?? '').includes('scripts/ci/pr-title-hook.mjs')
  ) fail('PR title workflow must use the pinned metadata updater with github.token');
  if (/secrets\.|pull_request\.head|head\.sha/u.test(prTitleSource)) {
    fail('PR title workflow may not consume secrets or PR head code');
  }

  const dispatchInputs = triggers.workflow_dispatch?.inputs ?? {};
  for (const input of ['base_sha', 'target_sha']) {
    if (dispatchInputs[input]?.required !== true) fail(`workflow_dispatch input ${input} must be required`);
  }

  if (workflow.permissions?.contents !== 'read') fail('Workflow contents permission must be read-only');
  for (const [name, permission] of Object.entries(workflow.permissions ?? {})) {
    if (permission === 'write') fail(`Workflow permission ${name} may not be write`);
  }
  if (iosWorkflow.permissions?.contents !== 'read') fail('iOS workflow contents permission must be read-only');
  for (const [name, permission] of Object.entries(iosWorkflow.permissions ?? {})) {
    if (permission === 'write') fail(`iOS workflow permission ${name} may not be write`);
  }
  if (workflow.concurrency?.group !== expectedConcurrency || workflow.concurrency?.['cancel-in-progress'] !== cancelStalePR) {
    fail('Workflow concurrency must isolate branch pushes, PRs and diagnostic runs; cancel only stale PR runs');
  }
  if (!iosWorkflow.concurrency || iosWorkflow.concurrency['cancel-in-progress'] == null) {
    fail('iOS workflow must define concurrency and cancellation policy');
  }

  const jobs = workflow.jobs ?? {};
  const iosJobs = iosWorkflow.jobs ?? {};
  const quality = jobs.quality;
  const iosCoverage = iosJobs['ios-coverage'];
  const shellCoverage = otherWorkflow.jobs?.['shell-coverage'];
  const powershellCoverage = otherWorkflow.jobs?.['powershell-coverage'];
  const androidCoverage = androidWorkflow.jobs?.['android-java-coverage'];
  const gate = jobs['quality-summary'];
  const expectedJobs = ['impact', 'other-platforms', 'quality', 'quality-summary'];
  if (JSON.stringify(Object.keys(otherWorkflow.jobs ?? {}).sort()) !== JSON.stringify(['lane-result', 'powershell-coverage', 'shell-coverage'])) {
    fail('Other platform coverage must report its two lanes and validate reusable calls');
  }
  const coverageResult = otherWorkflow.jobs['lane-result'];
  if (JSON.stringify(array(coverageResult.needs).sort()) !== JSON.stringify(['powershell-coverage', 'shell-coverage']) ||
      coverageResult['runs-on'] !== 'ubuntu-24.04' || coverageResult['timeout-minutes'] !== 5 ||
      'continue-on-error' in coverageResult || 'permissions' in coverageResult) {
    fail('A reusable coverage call must check both job outcomes');
  }
  if (JSON.stringify(Object.keys(androidWorkflow.jobs ?? {}).sort()) !== JSON.stringify(['android-java-coverage', 'impact'])) {
    fail('Android job set must be exactly impact and android-java-coverage');
  }
  const androidSteps = array(androidCoverage.steps);
  if (androidSteps.filter((step) => step.run === 'bash apps/browser/scripts/run-android-java-coverage-emulator.sh').length !== 1) {
    fail('Android coverage must run the owned AVD launcher exactly once');
  }
  if (JSON.stringify(Object.keys(jobs).sort()) !== JSON.stringify(expectedJobs)) {
    fail(`Workflow job set must be exactly: ${expectedJobs.join(', ')}`);
  }
  if (JSON.stringify(Object.keys(iosJobs)) !== JSON.stringify(['ios-coverage'])) {
    fail('iOS workflow job set must be exactly ios-coverage');
  }
  if ('if' in iosCoverage) fail('iOS report job may not be conditional within its manual workflow');
  const androidImpact = androidWorkflow.jobs.impact;
  const route = array(androidImpact.steps).find((step) => step.id === 'route');
  if (
    androidCoverage.needs !== 'impact' || androidImpact['runs-on'] !== 'ubuntu-24.04' ||
    androidImpact['timeout-minutes'] !== 5 || androidImpact.outputs?.run !== '${{ steps.route.outputs.run }}' ||
    !route?.run || route.shell !== 'bash' || 'if' in route ||
    route.env?.EVENT_PR_BASE !== '${{ github.event.pull_request.base.sha }}' ||
    route.env?.EVENT_PR_HEAD !== '${{ github.event.pull_request.head.sha }}' ||
    route.env?.EVENT_PUSH_BEFORE !== '${{ github.event.before }}' ||
    !route.run.includes('git merge-base --is-ancestor "$EVENT_PR_BASE" "$pr_base"') ||
    !route.run.includes('git show "$pr_base:$router"') ||
    !route.run.includes('[[ "$decision" == \'run=true\' || "$decision" == \'run=false\' ]]')
  ) fail('Android coverage must wait for the Git identity and base-owned routing decision');
  const {pr_base: baseOutput, pr_head: headOutput} = androidImpact.outputs ?? {};
  const {AEGIS_PR_BASE_SHA: baseEnv, AEGIS_PR_HEAD_SHA: headEnv} = androidCoverage.env ?? {};
  for (const [field, output, env] of [['pr_base', baseOutput, baseEnv], ['pr_head', headOutput, headEnv]]) {
    if (
      output !== '${{ steps.route.outputs.' + field + ' }}' ||
      env !== '${{ needs.impact.outputs.' + field + ' }}'
    ) fail(`Android coverage evidence must use the verified ${field}`);
  }
  if (quality.name !== 'quality') fail('Quality job check name must be quality');
  const testRunner = "${{ github.repository != 'gcsagroup/aegis-browser' && vars.AEGIS_SELF_HOSTED_TEST_REPOSITORY != '' && github.repository == vars.AEGIS_SELF_HOSTED_TEST_REPOSITORY && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && fromJSON('[\"self-hosted\", \"macOS\", \"ARM64\", \"aegis-test\"]') || 'macos-15' }}";
  const qualityRunner = testRunner.replace(" && fromJSON", " && (github.event_name == 'pull_request' || github.ref == 'refs/heads/main' || github.ref == 'refs/heads/develop') && fromJSON");
  const routedRunner = qualityRunner.replace('${{ ', "${{ needs.impact.outputs.docs == 'true' && 'ubuntu-24.04' || (github.run_attempt == '1' && ").replace("|| 'macos-15' }}", "|| 'macos-15') }}");
  if (quality['runs-on'] !== routedRunner) fail('Quality job must use the trusted macOS test route with hosted maintenance branches');
  const pnpmSetup = array(quality.steps).find((step) => String(step.uses ?? '').startsWith('pnpm/action-setup@'));
  if (pnpmSetup?.with?.dest !== '${{ runner.temp }}/setup-pnpm') {
    fail('pnpm setup must use the per-job runner temporary directory');
  }
  if (quality['timeout-minutes'] !== 55) fail('完整质量检查的任务时限须为 55 分钟');
  const windowsPrRunner = [
    "vars.AEGIS_WINDOWS_PR_RUNNER == 'aegis-windows-32'",
    "github.repository == 'gcsagroup/aegis-browser'",
    "github.event_name == 'pull_request'",
    "toJSON(github.event.pull_request.draft) == 'false'",
    'github.event.pull_request.head.repo.full_name == github.repository',
    "inputs.lane == 'windows'",
    "github.workflow_ref == format('gcsagroup/aegis-browser/.github/workflows/platform-gate.yml@{0}', github.ref)",
    "'aegis-windows-32' || 'windows-2025'",
  ].join(' && ');
  for (const [id, job, runner, timeout] of [
    ['android-java-coverage', androidCoverage, 'ubuntu-24.04', 35],
    ['ios-coverage', iosCoverage, 'macos-26', 360],
    ['shell-coverage', shellCoverage, 'ubuntu-24.04', 30],
    ['powershell-coverage', powershellCoverage, '${{ ' + windowsPrRunner + ' }}', 20],
  ]) {
    if (job?.name !== id) fail(`${id} job check name must be ${id}`);
    if (job?.['runs-on'] !== runner) fail(`${id} job must use ${runner}`);
    if (job?.['timeout-minutes'] !== timeout) fail(`${id} timeout must be ${timeout} minutes`);
  }
  if (gate.name !== summaryName) fail('Required summary check name must be quality-gate only for non-PR or explicit Ready PR; otherwise use the deferred label');
  const expectedNeeds = ['quality'];
  if (JSON.stringify(array(gate.needs).sort()) !== JSON.stringify(expectedNeeds)) {
    fail(`quality-gate needs must be exactly: ${expectedNeeds.join(', ')}`);
  }
  if (gate['timeout-minutes'] !== 5) fail('quality-gate timeout must be 5 minutes');

  if (gate['runs-on'] !== 'ubuntu-24.04') fail('quality-gate must use ordinary Linux');
  if (jobs.impact?.['runs-on'] !== 'ubuntu-24.04' || quality.needs !== 'impact') fail('Quality must wait for Linux impact planning');
  if (JSON.stringify(Object.keys(cppWorkflow?.jobs ?? {})) !== JSON.stringify(['cpp-unit-tests'])) {
    fail('C++ workflow job set must be exactly cpp-unit-tests');
  }
  const cppRunner = testRunner.replace('${{ ', "${{ github.run_attempt == '1' && ");
  if (cppWorkflow?.jobs?.['cpp-unit-tests']?.['runs-on'] !== cppRunner) {
    fail('C++ tests must use the trusted macOS test route');
  }
  if (cppWorkflow.permissions?.contents !== 'read' || Object.values(cppWorkflow.permissions ?? {}).includes('write')) {
    fail('C++ workflow permissions must be read-only');
  }
  const selfHostedPythonCheck = "python3 -c 'import sys; assert sys.version_info[:3] == (3, 11, 9), sys.version; print(sys.version)'";
  for (const [id, job] of [['quality', quality], ['cpp-unit-tests', cppWorkflow.jobs['cpp-unit-tests']]]) {
    const pythonSetup = array(job.steps).find((step) => String(step.uses ?? '').startsWith('actions/setup-python@'));
    const pythonCheck = array(job.steps).find((step) => step.name === 'Verify preinstalled Python on self-hosted runner');
    const docsGuard = id === 'quality' ? "needs.impact.outputs.docs != 'true' && " : '';
    if (pythonSetup?.if !== '${{ ' + docsGuard + "runner.environment != 'self-hosted' }}" || String(pythonSetup?.with?.['python-version']) !== '3.11.9') {
      fail(`${id} must install pinned Python only on hosted runners`);
    }
    if (pythonCheck?.if !== '${{ ' + docsGuard + "runner.environment == 'self-hosted' }}" || pythonCheck?.run !== selfHostedPythonCheck || 'continue-on-error' in pythonCheck) {
      fail(`${id} must verify pinned preinstalled Python on self-hosted runners`);
    }
  }
  const allJobs = {
    ...jobs, 'shell-coverage': shellCoverage, 'powershell-coverage': powershellCoverage,
    'android-report/impact': androidWorkflow.jobs.impact, 'android-report/android-java-coverage': androidCoverage,
    'ios-report/ios-coverage': iosCoverage,
  };
  for (const [id, job] of Object.entries(allJobs)) {
    if (id === 'other-platforms') {
      if (job['continue-on-error'] !== true) fail('other-platforms must be advisory at the job level');
    } else if ('continue-on-error' in job) fail(`${id} may not suppress failures`);
    if (job.permissions && (job.permissions === 'write-all' || Object.values(job.permissions).some((value) => value !== 'read' && value !== 'none'))) fail(`${id} permissions must be read-only`);
  }
  const allSteps = Object.values(allJobs).flatMap((job) => array(job.steps));
  for (const step of allSteps) {
    if ('continue-on-error' in step) fail(`Step may not suppress failures: ${step.name ?? 'unnamed step'}`);
    if (step.uses) {
      if (String(step.uses).startsWith('./')) continue;
      if (!/@[0-9a-f]{40}$/u.test(step.uses)) fail(`Action is not pinned to a full commit: ${step.uses}`);
      if (!expectedActions.has(step.uses)) fail(`Action pin is not approved: ${step.uses}`);
    }
    if (step.run && String(step.run).includes('${{')) {
      fail(`Expressions must enter shell steps through env, not run text: ${step.name ?? 'unnamed step'}`);
    }
  }
  const checkoutSteps = allSteps.filter((step) => String(step.uses ?? '').startsWith('actions/checkout@'));
  if (checkoutSteps.length !== Object.keys(allJobs).length) fail('Every job must use the approved checkout action exactly once');
  for (const step of checkoutSteps) {
    if (step.with?.['persist-credentials'] !== false) fail('Checkout must disable persisted credentials');
    if (step.with?.['fetch-depth'] !== 0) fail('Checkout must fetch history for identity validation');
  }
  for (const [id, job] of Object.entries(allJobs)) {
    const count = array(job.steps).filter((step) => String(step.uses ?? '').startsWith('actions/checkout@')).length;
    if (count !== 1) fail(`${id} must use the approved checkout action exactly once`);
  }
  const qualityRun = array(quality.steps).find((step) => String(step.run ?? '').includes('run-quality.mjs'));
  if (!qualityRun) fail('Quality job must call the shared run-quality entrypoint');
  for (const name of ['CI_BASE_SHA', 'CI_HEAD_SHA', 'CI_TESTED_SHA', 'CI_EVENT', 'CI_REF', 'REPORT_DIR']) {
    if (!qualityRun.env?.[name]) fail(`Quality entrypoint environment is missing ${name}`);
  }
  const docsCondition = "${{ needs.impact.outputs.docs == 'true' }}";
  const fullCondition = "${{ needs.impact.outputs.docs != 'true' }}";
  const docsRun = array(quality.steps).find(step => step.name === 'Run documentation quality gate');
  if (docsRun?.if !== docsCondition || !String(docsRun.run).includes('node scripts/check-repo-contracts.mjs')) {
    fail('Documentation quality must execute its consumers only on an admitted route');
  }
  for (const step of array(quality.steps).filter(step => ['Install pnpm', 'Install fixed ripgrep', 'Run full quality gate'].includes(step.name))) {
    if (step.if !== fullCondition) fail('Heavy quality steps must remain mandatory outside the docs route');
  }
  if (qualityRun.if !== fullCondition) fail('Full quality must run on every non-docs route');
  const summaryCheckout = array(gate.steps).find(step => String(step.uses ?? '').startsWith('actions/checkout@'));
  if (summaryCheckout?.with?.ref !== "${{ github.event_name == 'pull_request' && github.event.pull_request.base.sha || github.sha }}") {
    fail('PR summary must check out trusted target branch code');
  }
  const mergeBase = array(quality.steps).find((step) => step.id === 'merge_base');
  if (
    mergeBase?.if !== "${{ github.event_name == 'pull_request' }}" ||
    !String(mergeBase?.run ?? '').includes('git rev-list --parents -n 1 HEAD') ||
    !String(qualityRun.env.CI_BASE_SHA).includes('steps.merge_base.outputs.sha')
  ) {
    fail('Quality PR base must resolve from the merge commit first parent, not a possibly stale pull_request.base.sha');
  }
  const archiveSteps = array(iosValidationWorkflow.jobs?.['ios-archive']?.steps);
  const archiveStorage = archiveSteps.findIndex(step => step.id === 'storage');
  const archivePrepare = archiveSteps.findIndex(step =>
    String(step.run ?? '').includes('--prepare-embedded-core')
    && String(step.run ?? '').includes('ios-archive-supervisor.py'));
  const archiveCompile = archiveSteps.findIndex(step => String(step.run ?? '').includes('run-ios-unsigned-archive.sh'));
  if (
    archiveStorage < 0 || archivePrepare <= archiveStorage || archiveCompile <= archivePrepare ||
    archiveSteps.some(step => String(step.uses ?? '').startsWith('actions/setup-go@'))
  ) {
    fail('ios-archive must install locked Go inside supervised EmbeddedCore preparation after storage and before compilation');
  }
  const ripgrepInstall = array(quality.steps).find((step) => String(step.run ?? '') === 'bash scripts/ci/install-ripgrep.sh');
  if (!ripgrepInstall || ripgrepInstall['timeout-minutes'] !== 5) {
    fail('Quality job must install the fixed ripgrep tool before preflight');
  }
  const iosRun = array(iosCoverage.steps).find((step) => String(step.run ?? '').includes('run-simulator-tests.sh'));
  const iosNode = array(iosCoverage.steps).find((step) => String(step.uses ?? '').startsWith('actions/setup-node@'));
  if (
    !iosRun || !String(iosRun.run).includes('--execute') || !String(iosRun.run).includes('$IOS_REPORT_DIR') ||
    iosRun.env?.DEVELOPER_DIR !== '/Applications/Xcode.app/Contents/Developer' ||
    !String(iosCoverage.env?.IOS_REPORT_DIR ?? '').startsWith('/tmp/aegis-ios-') ||
    iosNode?.with?.['node-version'] !== '22.23.1'
  ) fail('ios-coverage must use the frozen simulator coverage interface with Xcode 27.2');
  const iosUpload = array(iosCoverage.steps).find((step) => String(step.uses ?? '').startsWith('actions/upload-artifact@'));
  if (
    String(iosUpload?.with?.path ?? '').includes('DerivedData') ||
    !String(iosUpload?.with?.path ?? '').includes('*.xcresult') ||
    !String(iosUpload?.with?.path ?? '').includes('*-xcodebuild.log') ||
    !String(iosUpload?.with?.path ?? '').includes('*-coverage.json') ||
    !String(iosUpload?.with?.path ?? '').includes('run-metadata.txt')
  ) fail('ios-coverage must upload compact test, coverage, and diagnostic evidence without DerivedData');
  const shellRun = array(shellCoverage.steps).find((step) => String(step.run ?? '').includes('run-shell-coverage.sh'));
  if (!shellRun || !String(shellRun.run).includes('--tested-sha "$GITHUB_SHA"') || !shellRun.env?.REPORT_DIR) {
    fail('shell-coverage must bind the coverage report to GITHUB_SHA');
  }
  const powershellRun = array(powershellCoverage.steps).find((step) => String(step.run ?? '').includes('run-powershell-coverage.ps1'));
  if (
    !powershellRun || !String(powershellRun.run).includes('-TestedSha $env:GITHUB_SHA') ||
    !String(powershellRun.run).includes('-PesterModulePath $module') || !powershellRun.env?.REPORT_DIR
  ) fail('powershell-coverage must bind Pester coverage to GITHUB_SHA and the verified module');
  const gateRun = array(gate.steps).find((step) => String(step.run ?? '').includes('check-required-results.mjs'));
  if (!gateRun || !gateRun.env?.REQUIRED_RESULTS) fail('quality-gate must fail closed through check-required-results.mjs');
  const requiredResults = JSON.parse(gateRun.env.REQUIRED_RESULTS);
  if (JSON.stringify(requiredResults) !== JSON.stringify({quality: '${{ needs.quality.result }}'})) {
    fail('quality-gate required results must be exactly the quality result expression');
  }
  if (gateRun.run !== 'node scripts/ci/check-required-results.mjs' || 'if' in gateRun) {
    fail('quality-gate must execute the fail-closed checker unconditionally');
  }
  for (const [id, job] of [
    ['quality', quality],
    ['ios-coverage', iosCoverage],
    ['shell-coverage', shellCoverage],
    ['powershell-coverage', powershellCoverage],
  ]) {
    const uploads = array(job.steps).filter((step) => String(step.uses ?? '').startsWith('actions/upload-artifact@'));
    if (
      uploads.length !== 1 || !String(uploads[0].if).includes('always()') ||
      uploads[0].with?.['retention-days'] !== 14
    ) fail(`${id} evidence upload must run always and retain artifacts for 14 days`);
  }
  const hostedOnlySource = [iosSource, otherSource, androidSource].join('\n');
  if (/pull_request_target|workflow_run/u.test(`${source}\n${cppSource}\n${hostedOnlySource}`) || /self-hosted/u.test(hostedOnlySource)) {
    fail('Untrusted or self-hosted execution trigger detected');
  }
  console.log(JSON.stringify({status: 'PASS', path, iosPath, prTitlePath, jobs: Object.keys(jobs), iosJobs: Object.keys(iosJobs), prTitleJobs: Object.keys(prTitleJobs)}));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
