import assert from 'node:assert/strict';
import test from 'node:test';

const repository = 'gcsagroup/aegis-browser';
const fork = 'quinn521/aegis-browser';
const sha = 'a'.repeat(40);
const original = {id: 7, login: 'original', type: 'User'};
const bot = {id: 50, login: 'aegis-delivery[bot]', type: 'Bot'};
const policy = {actorId: 50, appId: 40, slug: 'aegis-delivery'};
const digest = 'sha256:'+'a'.repeat(64);
const environment = {GH_TOKEN: 'fixture-token', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
  GITHUB_REPOSITORY_ID: '1348409663', GITHUB_RUN_ID: '200', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: sha,
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_ACTOR: original.login,
  GITHUB_ACTOR_ID: String(original.id), GITHUB_TRIGGERING_ACTOR: original.login};
const inputs = {operation: 'Rebuild DMG', version: '1.1.0', signing_mode: 'ad-hoc', arch: 'arm64', app_path: '',
  product_checkout: '', product_sha: '', approved_source_sha: sha, controller_run_id: '300',
  controller_actor_id: String(original.id), controller_actor_login: original.login};
const load = () => import('../macos-operator.mjs');
const admin = user => ({...user, permissions: {admin: true}});

function deliveryFixture({repo = repository, repoId = 1348409663, actor = original, trigger = original, runChanges = {}, ref = 'refs/heads/main', branch = 'main'} = {}) {
  const env = {...environment, GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_ID: String(repoId), GITHUB_REF: ref,
    GITHUB_ACTOR: actor.login, GITHUB_ACTOR_ID: String(actor.id), GITHUB_TRIGGERING_ACTOR: trigger.login};
  const run = {id: 200, run_attempt: 1, head_sha: sha, head_branch: branch, event: 'workflow_dispatch',
    path: '.github/workflows/macos-delivery.yml', repository: {full_name: repo, id: repoId}, actor, triggering_actor: trigger, ...runChanges};
  const api = async (name, path) => {
    assert.equal(name, repo);
    if (path === '') return {id: repoId, full_name: repo};
    if (path === '/actions/runs/200') return run;
    if (path.startsWith('/collaborators?')) return [admin(original)];
    throw new Error('Unexpected '+path);
  };
  return {environment: env, api};
}

test('manual delivery still accepts an Admin on the fork or upstream, including a non-main branch', async () => {
  const {requireMacosAdministrator} = await load();
  assert.equal((await requireMacosAdministrator(deliveryFixture())).authorized, true);
  assert.equal((await requireMacosAdministrator(deliveryFixture({repo: fork, repoId: 1363949860}))).authorized, true);
  assert.equal((await requireMacosAdministrator(deliveryFixture({ref: 'refs/heads/develop', branch: 'develop'}))).authorized, true);
});

test('manual delivery rejects a Bot actor, another workflow, and a non-admin', async () => {
  const {requireMacosAdministrator} = await load();
  await assert.rejects(requireMacosAdministrator(deliveryFixture({actor: bot, trigger: bot})), /Admin|grant/u);
  await assert.rejects(requireMacosAdministrator(deliveryFixture({runChanges: {path: '.github/workflows/macos-delivery-bot.yml'}})), /workflow|context/u);
  await assert.rejects(requireMacosAdministrator({...deliveryFixture(), api: async (name, path) => path.startsWith('/collaborators?') ? [] : deliveryFixture().api(name, path)}), /Admin|grant/u);
});

