import {pathToFileURL} from 'node:url';
import {githubApi} from './promotion-github.mjs';
import {requireGreenQuality} from './promotion-quality.mjs';
import {requireIosAdministrator} from './ios-operator.mjs';
import {releaseLines} from './ios-release-lines.mjs';

export {releaseLines};

export const IOS_REPOSITORY = 'gcsagroup/aegis-browser';
export const IOS_REPOSITORY_ID = '1348409663';
function exactCandidateTag(tag) {
  if (typeof tag !== 'string' || tag.length > 100) return false;
  const parts = tag.split('/');
  if (parts.length !== 3 || parts[0] !== 'candidate' || parts[1] !== 'ios') return false;
  const identity = parts[2].split('-');
  if (identity.length !== 2) return false;
  const decimal = value => value.length >= 1 && value.length <= 10 && !/[^0-9]/u.test(value);
  if (identity[0].startsWith('v')) {
    const product = identity[0].slice(1).split('.');
    return product.length === 4 && product.every(decimal) && product[3][0] !== '0' &&
      ['alpha', 'beta', 'release'].includes(identity[1]);
  }
  const version = identity[0].split('.');
  const audience = identity[1].split('.');
  return [2, 3].includes(version.length) && version.every(decimal) && audience.length === 2 &&
    ['alpha', 'beta', 'release'].includes(audience[0]) && decimal(audience[1]) && audience[1][0] !== '0';
}
async function lineTip(api, repository, name, token) {
  const ref = await api(repository, `/git/ref/heads/${name}`, {token});
  const tip = ref?.object?.sha;
  if (!/^[0-9a-f]{40}$/u.test(tip ?? '')) throw new Error('Admitted release line tip is missing');
  return tip;
}
export async function iosReleasePreflight(sha, {environment = process.env, api = githubApi, quality = requireGreenQuality, authorize = requireIosAdministrator, authorizationContext = 'delivery', lines = releaseLines()} = {}) {
  if (!/^[0-9a-f]{40}$/u.test(sha ?? '')) throw new Error('Full source SHA required');
  const token = environment.GH_TOKEN || environment.GITHUB_TOKEN;
  if (!token || environment.AEGIS_IOS_RELEASE_ENABLED !== 'true') throw new Error('iOS release must be explicitly enabled with an admission token');
  const repository = environment.GITHUB_REPOSITORY || IOS_REPOSITORY;
  if (repository !== IOS_REPOSITORY) throw new Error('Privileged iOS delivery requires canonical upstream');
  await authorize({environment, context: authorizationContext});
  const candidate = environment.GITHUB_EVENT_NAME === 'push' && environment.GITHUB_REF === `refs/tags/${environment.RELEASE_TAG}` && environment.RELEASE_DESTINATION === 'github-draft';
  const dispatchLine = lines.find(line => line.ref === environment.GITHUB_REF);
  if (environment.GITHUB_ACTIONS === 'true' && (environment.GITHUB_SHA !== sha || (!candidate && environment.GITHUB_EVENT_NAME !== 'workflow_dispatch'))) {
    throw new Error('iOS release requires exact-source dispatch or candidate tag');
  }
  const repo = await api(repository, '', {token});
  const assertTag = async () => {
    if (environment.RELEASE_DESTINATION !== 'github-draft') return;
    const tag = environment.RELEASE_TAG;
    if (!exactCandidateTag(tag)) throw new Error('Exact iOS candidate tag required');
    const tagged = await api(repository, `/commits/${encodeURIComponent(tag)}`, {token});
    if (tagged?.sha !== sha) throw new Error('Candidate tag changed or points to another source');
  };
  if (String(repo?.id) !== IOS_REPOSITORY_ID || repo?.default_branch !== 'main' ||
      (environment.GITHUB_ACTIONS === 'true' && (environment.GITHUB_REPOSITORY_ID !== IOS_REPOSITORY_ID || (!candidate && !dispatchLine)))) {
    throw new Error('Upstream identity/default main/dispatch changed');
  }
  const assertLine = async () => {
    if (!candidate && dispatchLine) {
      if (await lineTip(api, repository, dispatchLine.name, token) !== sha) throw new Error('Source must equal the admitted release line tip');
      return dispatchLine;
    }
    const matched = [];
    for (const line of lines) {
      if (await lineTip(api, repository, line.name, token) === sha) matched.push(line);
    }
    if (matched.length !== 1) throw new Error('Source must equal exactly one admitted release line tip');
    return matched[0];
  };
  const line = await assertLine();
  await assertTag();
  if (!await quality(repository, line.name, sha, token, api)) throw new Error('Latest exact-source upstream quality has not passed');
  if (environment.RELEASE_REQUIRE_ACTIVE_UPLOAD === 'true') {
    const runId = environment.GITHUB_RUN_ID;
    if (!/^[1-9][0-9]{0,19}$/u.test(runId ?? '') || environment.GITHUB_ACTIONS !== 'true') {
      throw new Error('Final upload admission requires a protected GitHub run');
    }
    const run = await api(repository, `/actions/runs/${runId}`, {token});
    if (String(run?.id) !== runId || run?.run_attempt !== 1 || run.status !== 'in_progress'
        || run.head_sha !== sha || run.head_branch !== line.name || run.event !== 'workflow_dispatch') {
      throw new Error('The admitted upload run is no longer active');
    }
  }
  if ((await assertLine()).name !== line.name) throw new Error('Source must equal the admitted release line tip');
  await assertTag();
  return {repository, sha, line: line.name, admission: 'upstream_quality_verified', releaseReady: false};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (![4, 6].includes(process.argv.length) || process.argv[2] !== '--sha' ||
        (process.argv.length === 6 && process.argv[4] !== '--context')) throw new Error('Usage: ios-release-preflight.mjs --sha SHA [--context delivery|github-release|development-verification]');
    const context = process.argv[5] || 'delivery';
    if (!['delivery', 'github-release', 'development-verification'].includes(context)) throw new Error('Unknown iOS release authorization context');
    console.log(JSON.stringify(await iosReleasePreflight(process.argv[3], {authorizationContext: context})));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
