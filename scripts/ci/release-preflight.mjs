import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {githubApi} from './promotion-github.mjs';
import {readGreenQuality} from './promotion-quality.mjs';
import {requireAndroidAdministrator, validAndroidCoordinate} from './android-operator.mjs';
import {releaseLines} from './android-release-lines.mjs';

const REPOSITORY = 'gcsagroup/aegis-browser';
const REPOSITORY_ID = '1348409663';
const DESTINATIONS = new Set(['artifacts', 'play-draft', 'play-internal', 'play-beta', 'play-production', 'github-draft']);
const SHA = /^[0-9a-f]{40}$/u;
// The v-prefixed fields use the same bounds as android_version.py's Play versionCode allocation.
const PRODUCT_TAG_VERSION = /^v(?:1[2-9]|[2-9][0-9])\.[0-9]\.[0-9]\.[1-9][0-9]{0,3}$/u;
const SIMPLE_WORKFLOW = '.github/workflows/android-delivery.yml';
const REVOCATIONS = 'scripts/ci/android-package-revocations.json';
const CANDIDATE_MAX_AGE_MS = 96 * 60 * 60 * 1000;

async function readPackageRevocations(sha, packagePhase, read) {
  const branch = await read('/branches/main');
  const tip = branch?.commit?.sha;
  if (branch?.protected !== true || !SHA.test(tip ?? '')) {
    throw new Error('Unable to verify the protected main branch for Android Package');
  }
  if (packagePhase === 'admission' && tip !== sha) {
    throw new Error('Source must equal the admitted Android release line tip');
  }
  if (tip !== sha) {
    const comparison = await read(`/compare/${sha}...${tip}?per_page=1`);
    if (comparison?.status !== 'ahead' || comparison.base_commit?.sha !== sha ||
        comparison.merge_base_commit?.sha !== sha) {
      throw new Error('Admitted Android package source must remain an ancestor of protected main');
    }
  }
  const file = await read(`/contents/${REVOCATIONS}?ref=${tip}`);
  if (file?.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string' ||
      file.content.length > 128 * 1024) {
    throw new Error('Android package revocation policy is unavailable');
  }
  const revoked = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
  if (!Array.isArray(revoked) || revoked.some(entry => typeof entry !== 'string' || !SHA.test(entry))) {
    throw new Error('Android package revocation policy is invalid');
  }
  return revoked;
}

async function checkPackageCandidate({sha, plan, authorization, authorizationContext, packagePhase,
  environment, read, checks, now}) {
  const recording = packagePhase === 'recording';
  const principalCount = authorization?.principals?.length;
  if (authorizationContext !== 'delivery' || environment.ANDROID_DELIVERY_MODE !== 'simple' ||
      environment.RELEASE_DESTINATION !== 'artifacts' || plan.destination !== 'artifacts' ||
      plan.operation !== 'package' || plan.package_source_sha !== sha || environment.GITHUB_ACTIONS !== 'true' ||
      environment.GITHUB_WORKFLOW_SHA !== sha || authorization?.authorized !== true ||
      authorization.workflowPath !== SIMPLE_WORKFLOW || (!recording && authorization.attempt !== 1) ||
      (principalCount !== 1 && !(recording && principalCount === 2)) || !['alpha', 'beta', 'release'].includes(plan.profile) ||
      !validAndroidCoordinate(plan.version, plan.build) || (plan.version.split('.').length !== 3 && !PRODUCT_TAG_VERSION.test('v' + plan.version))) {
    throw new Error('Pinned Android source is only allowed for an authorized Simple Package dispatch');
  }
  const commit = await read('/git/commits/' + sha);
  if (commit?.sha !== sha || !SHA.test(commit.tree?.sha ?? '')) {
    throw new Error('Unable to verify the Android package source tree');
  }
  for (const check of [checks.quality, checks.secretScanning]) {
    if (!Number.isSafeInteger(check?.runId) || check.runId < 1 ||
        !Number.isSafeInteger(check.attempt) || check.attempt < 1) {
      throw new Error('Exact Android package quality evidence is incomplete');
    }
  }
  const admitted = packagePhase === 'admission' ? null : JSON.parse(environment.AEGIS_ANDROID_PACKAGE_ADMISSION || 'null');
  const checkedAt = now();
  if (packagePhase !== 'admission' && !admitted) throw new Error('Android package admission is missing');
  const admittedAt = admitted ? admitted.admittedAt : checkedAt;
  if (!Number.isSafeInteger(admittedAt) || admittedAt < 0 ||
      checkedAt < admittedAt || checkedAt - admittedAt >= CANDIDATE_MAX_AGE_MS) {
    throw new Error('Android package admission has expired or has an invalid timestamp');
  }
  const candidate = {repositoryId: REPOSITORY_ID, workflowPath: authorization.workflowPath, workflowSha: sha,
    runId: authorization.runId, attempt: 1, principal: authorization.principals[0],
    source: {sha, tree: commit.tree.sha}, version: plan.version, build: plan.build, profile: plan.profile, admittedAt, checks};
  if (admitted && !isDeepStrictEqual(admitted, candidate)) throw new Error('Android package admission differs from this candidate');
  const revoked = await readPackageRevocations(sha, packagePhase, read);
  if (revoked.includes(sha)) throw new Error('Android package source has been revoked');
  return candidate;
}

function exactCandidateTag(tag) {
  if (typeof tag !== 'string' || tag.length > 160) return false;
  const parts = tag.split('/');
  if (parts.length !== 3 || parts[0] !== 'candidate' || parts[1] !== 'android') return false;
  const dash = parts[2].lastIndexOf('-');
  if (dash <= 0 || dash >= parts[2].length - 1) return false;
  const version = parts[2].slice(0, dash);
  const audience = parts[2].slice(dash + 1).split('.');
  if (!['alpha', 'beta', 'release'].includes(audience[0])) return false;
  if (audience.length === 1) return PRODUCT_TAG_VERSION.test(version);
  return audience.length === 2 && validAndroidCoordinate(version, audience[1]);
}

export async function androidReleasePreflight(sha, {environment = process.env, api = githubApi, quality = readGreenQuality,
  authorize = requireAndroidAdministrator, authorizationContext = 'delivery', lines = releaseLines(),
  packagePhase = '', now = Date.now} = {}) {
  if (!SHA.test(sha ?? '')) throw new Error('Full source SHA required');
  const token = environment.GH_TOKEN || environment.GITHUB_TOKEN;
  if (!token || environment.AEGIS_ANDROID_RELEASE_ENABLED !== 'true') throw new Error('Android release must be explicitly enabled with an admission token');
  const repository = environment.GITHUB_REPOSITORY || '';
  if (repository !== REPOSITORY) throw new Error('Privileged Android delivery requires canonical upstream');
  if (!DESTINATIONS.has(environment.RELEASE_DESTINATION || '')) throw new Error('Unknown Android release destination');
  const authorization = await authorize({environment, context: authorizationContext});
  if (environment.GITHUB_ACTIONS === 'true' && (environment.GITHUB_SHA !== sha || !['workflow_dispatch', 'workflow_call'].includes(environment.GITHUB_EVENT_NAME))) {
    throw new Error('Android release requires exact-source dispatch');
  }
  const read = path => api(repository, path, {token});
  const repo = await read('');
  if (String(repo?.id) !== REPOSITORY_ID || repo?.default_branch !== 'main' || environment.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('Upstream identity/default main/dispatch changed');
  }
  const plan = packagePhase ? JSON.parse(environment.ANDROID_DELIVERY_PLAN) : null;
  const pinned = Boolean(plan?.package_source_sha);
  if (['signing', 'recording'].includes(packagePhase) && !pinned && environment.AEGIS_ANDROID_PACKAGE_ADMISSION) {
    throw new Error('Unexpected admission for an unpinned Android package');
  }
  const line = lines.find(item => item.ref === environment.GITHUB_REF);
  if (!line || (!pinned && (await read(`/git/ref/heads/${line.name}`))?.object?.sha !== sha)) {
    throw new Error('Source must equal the admitted Android release line tip');
  }
  if (environment.RELEASE_DESTINATION === 'github-draft') {
    const tag = environment.RELEASE_TAG;
    if (!exactCandidateTag(tag)) throw new Error('Exact Android candidate tag required');
    const tagged = await read(`/commits/${encodeURIComponent(tag)}`);
    if (tagged?.sha !== sha) throw new Error('Candidate tag changed or points to another source');
  } else if (environment.RELEASE_TAG) throw new Error('Android release tag is only valid for a GitHub Draft');
  const checks = await quality(repository, line.name, sha, token, api);
  if (!checks) throw new Error('Latest exact-source upstream quality has not passed');
  const result = {repository, sha, line: line.name, admission: 'upstream_quality_verified', releaseReady: false};
  if (pinned) {
    result.candidate = await checkPackageCandidate({sha, plan, authorization, authorizationContext, packagePhase,
      environment, read, checks, now});
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , shaFlag, source, flag, value, extra] = process.argv;
    if (shaFlag !== '--sha' || extra !== undefined ||
        (flag !== undefined && !((flag === '--context' && ['delivery', 'github-release'].includes(value)) ||
          (flag === '--package-phase' && ['admission', 'signing', 'recording'].includes(value))))) {
      throw new Error('Usage: release-preflight.mjs --sha SHA [--context delivery|github-release | --package-phase admission|signing|recording]');
    }
    const authorizationContext = flag === '--context' ? value : 'delivery';
    const packagePhase = flag === '--package-phase' ? value : '';
    console.log(JSON.stringify(await androidReleasePreflight(source, {authorizationContext, packagePhase})));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
