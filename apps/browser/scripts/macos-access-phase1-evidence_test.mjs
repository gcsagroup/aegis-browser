import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {cp, mkdir, rm, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {openAsBlob} from 'node:fs';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {writeJsonExclusive} from '../../../packages/core/src/script-risk/evaluation/blind-protocol.mjs';
import {reportNetworkObservations} from './access-network-observations.mjs';
import {
  assertOverlayFixturePresent,
  isValidCorrelationId,
  validatePhase1EvidencePack,
} from './macos-access-phase1-evidence.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '../../..');
const packRoot = resolve(repoRoot,
    'docs/audit/evidence/macos-access-product-phase1');
const fixtureRoot = resolve(scriptDir, '.tmp-mac-p1-evidence');

const digest = value => createHash('sha256').update(value).digest('hex');

const withCopy = async action => {
  await rm(fixtureRoot, {recursive: true, force: true});
  await mkdir(fixtureRoot, {recursive: true});
  await cp(packRoot, fixtureRoot, {recursive: true});
  try {
    await action();
  } finally {
    await rm(fixtureRoot, {recursive: true, force: true});
  }
};

test('correlation ID accepts only aegis-mac-p1 convention', () => {
  assert.equal(isValidCorrelationId('aegis-mac-p1/8ba3848a/run-1/on'), true);
  assert.equal(isValidCorrelationId('aegis-mac-p1/8ba3848a/run-1/load'), true);
  assert.equal(isValidCorrelationId('aegis-mac-p1/8BA3848A/run-1/on'), false);
  assert.equal(isValidCorrelationId('aegis-mac-p1/8ba3848a/run-1/healthy'), false);
  assert.equal(isValidCorrelationId('other/8ba3848a/run-1/on'), false);
});

test('checked-in pack scaffold stays NOT_RUN and excludes pmac4', async () => {
  const result = await validatePhase1EvidencePack(packRoot);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'NOT_RUN');
  assert.equal(result.manifestPresent, false);
  assert.equal(result.networkPathStatus, 'UNVERIFIED');
  assert.deepEqual(Object.keys(result.networkPaths), ['http', 'https', 'dns', 'ipv6', 'webrtc']);
  assert.ok(Object.values(result.networkPaths).every(row => row.status === 'UNVERIFIED'));
  assert.deepEqual(result.excludedFromExitClaim, ['pmac4']);
  assert.ok(result.exitCriteria.includes('pmac5'));
  assert.ok(result.exitCriteria.includes('pmac6'));
  await assertOverlayFixturePresent(repoRoot);
});

test('PASS without native artifacts is rejected', async () => {
  await withCopy(async () => {
    const sourceSha = 'a'.repeat(40);
    const runId = 'synthetic-pass';
    const steps = ['on', 'load', 'fault', 'recovery', 'off'].map((name, index) => ({
      id: `B2-${index + 1}`,
      name,
      correlationId: `aegis-mac-p1/${sourceSha.slice(0, 8)}/${runId}/${name}`,
      verdict: 'PASS',
      artifacts: [],
    }));
    await writeFile(resolve(fixtureRoot, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      kind: 'macos-access-product-phase1-evidence',
      status: 'PASS',
      candidate: {sourceSha, chromium: 'test', channel: 'DEV'},
      runId,
      exitCriteria: {
        pmac1: 'required', pmac2: 'required', pmac3: 'required',
        pmac4: 'excluded-while-open', pmac5: 'required', pmac6: 'required',
      },
      rules: {
        forbidDirectAsAccessSuccess: true,
        sameCandidateOnly: true,
        nativeBuildRequired: true,
        unitTestsAloneNotPass: true,
      },
      steps,
      uiEvidence: {onCapture: null, offCapture: null},
    }, null, 2));
    await assert.rejects(() => validatePhase1EvidencePack(fixtureRoot),
        /artifacts for B2-1|onCapture UI evidence/);
  });
});

test('filled same-candidate pack with UI captures validates', async () => {
  await withCopy(async () => {
    const sourceSha = 'b'.repeat(40);
    const runId = 'mac-run-1';
    const bytes = 'synthetic-log-line aegis-mac-p1\n';
    await writeFile(resolve(fixtureRoot, 'artifacts/on.log'), bytes);
    await writeFile(resolve(fixtureRoot, 'artifacts/off.png'), 'png-bytes');
    await writeFile(resolve(fixtureRoot, 'artifacts/ui-on.png'), 'on-ui');
    await writeFile(resolve(fixtureRoot, 'artifacts/ui-off.png'), 'off-ui');
    const logDigest = digest(bytes);
    const steps = ['on', 'load', 'fault', 'recovery', 'off'].map((name, index) => ({
      id: `B2-${index + 1}`,
      name,
      correlationId: `aegis-mac-p1/${sourceSha.slice(0, 8)}/${runId}/${name}`,
      verdict: 'PASS',
      artifacts: [{path: 'artifacts/on.log', sha256: logDigest}],
    }));
    for (const {step, receipt} of networkReceipts('https')) {
      const target = steps.find(item => item.name === step.name);
      const data = {...receipt, correlationId: target.correlationId};
      const bytes = JSON.stringify(data, null, 2) + '\n';
      const path = `artifacts/${step.name}-${receipt.source}.json`;
      writeJsonExclusive(resolve(fixtureRoot, path), data);
      target.artifacts.push({path, sha256: digest(bytes), kind: 'network-observation'});
    }
    await writeFile(resolve(fixtureRoot, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      kind: 'macos-access-product-phase1-evidence',
      status: 'PASS',
      candidate: {sourceSha, chromium: '155', channel: 'DEV'},
      runId,
      exitCriteria: {
        pmac1: 'required', pmac2: 'required', pmac3: 'required',
        pmac4: 'excluded-while-open', pmac5: 'required', pmac6: 'required',
      },
      rules: {
        forbidDirectAsAccessSuccess: true,
        sameCandidateOnly: true,
        nativeBuildRequired: true,
        unitTestsAloneNotPass: true,
      },
      steps,
      uiEvidence: {onCapture: 'artifacts/ui-on.png', offCapture: 'artifacts/ui-off.png'},
    }, null, 2));
    const result = await validatePhase1EvidencePack(fixtureRoot);
    assert.equal(result.manifestStatus, 'PASS');
    assert.equal(result.networkPaths.https.status, 'EXPECTED_PATH_OBSERVED');
    assert.equal(result.networkPaths.http.status, 'UNVERIFIED');
    assert.equal(result.networkPathStatus, 'UNVERIFIED');

    const manifestPath = resolve(fixtureRoot, 'manifest.json');
    const manifest = JSON.parse(await (await openAsBlob(manifestPath)).text());
    for (const step of manifest.steps.filter(item => ['load', 'off'].includes(item.name))) {
      const ref = step.artifacts.find(item => item.path.endsWith('-origin.json'));
      const path = resolve(fixtureRoot, ref.path);
      const receipt = JSON.parse(await (await openAsBlob(path)).text());
      const peer = step.name === 'load' ? '198.51.100.2' : '192.0.2.1';
      receipt.records.push({...receipt.records[0], peer});
      const mixedPath = `artifacts/${step.name}-mixed-origin.json`;
      writeJsonExclusive(resolve(fixtureRoot, mixedPath), receipt);
      ref.path = mixedPath;
      ref.sha256 = digest(JSON.stringify(receipt, null, 2) + '\n');
    }
    await writeFile(manifestPath, JSON.stringify(manifest));
    const cli = spawnSync(process.execPath, [resolve(scriptDir, 'macos-access-phase1-evidence.mjs'),
      '--check', fixtureRoot], {encoding: 'utf8'});
    assert.equal(cli.status, 1);
    const mixed = JSON.parse(cli.stdout);
    assert.equal(mixed.manifestStatus, 'PASS');
    assert.equal(mixed.networkPathStatus, 'DIRECT_CONTROL_MATCH');
    assert.equal(mixed.networkPaths.https.status, 'DIRECT_CONTROL_MATCH');
    assert.equal(mixed.ok, false);
    await writeFile(resolve(fixtureRoot, 'artifacts/load-mixed-origin.json'), '{}');
    await assert.rejects(() => validatePhase1EvidencePack(fixtureRoot), /artifact digest mismatch/u);
  });
});

function networkReceipts(channel) {
  const source = channel === 'dns' ? 'resolver' : channel === 'webrtc' ? 'stun' : 'origin';
  const isV6 = channel === 'ipv6';
  const protectedIp = isV6 ? '2001:db8::1' : '192.0.2.1';
  const directIp = isV6 ? '2001:db8::2' : '198.51.100.2';
  return ['load', 'off'].flatMap((name, index) => {
    const step = {name, correlationId: `aegis-mac-p1/bbbbbbbb/mac-run-1/${name}`};
    const row = {channel, endpoint: 'controlled-a', nonce: digest(channel + name).slice(0, 32)};
    const wrap = (source, fields) => ({step, receipt: {
      correlationId: step.correlationId, source, records: [{...row, ...fields}],
    }});
    return [
      wrap('browser', index === 0 ? {expectedPeers: [protectedIp]} : {}),
      wrap(source, {peer: index === 0 ? protectedIp : directIp}),
    ];
  });
}

test('五个通道使用各自的对端观测和直连对照', () => {
  const cases = ['http', 'https', 'dns', 'ipv6', 'webrtc'].flatMap(networkReceipts);
  const reports = reportNetworkObservations(cases);
  assert.ok(Object.values(reports).every(row => row.status === 'EXPECTED_PATH_OBSERVED'));
  const protectedStun = cases.find(({step, receipt}) => step.name === 'load' && receipt.source === 'stun');
  protectedStun.receipt.records.push({...protectedStun.receipt.records[0], peer: '::ffff:198.51.100.2'});
  assert.equal(reportNetworkObservations(cases).webrtc.status, 'DIRECT_CONTROL_MATCH');
  assert.equal(reportNetworkObservations(cases).https.status, 'EXPECTED_PATH_OBSERVED');
});

test('共享出口不能掩盖同一探针明确看到的非预期直连来源', () => {
  const cases = networkReceipts('dns');
  const on = cases[1].receipt.records;
  const off = cases[3].receipt.records;
  off.push({...off[0], peer: on[0].peer});
  assert.equal(reportNetworkObservations(cases).dns.status, 'UNVERIFIED');
  on.push({...on[0], peer: off[0].peer});
  assert.equal(reportNetworkObservations(cases).dns.status, 'DIRECT_CONTROL_MATCH');
  cases[0].receipt.records[0].expectedPeers.push(off[0].peer);
  assert.equal(reportNetworkObservations(cases).dns.status, 'UNVERIFIED');
});

test('缺少独立记录、重合出口、错误随机值与未知来源均无法判定', () => {
  const cases = networkReceipts('dns');
  const verdict = rows => reportNetworkObservations(rows).dns.status;
  assert.equal(verdict(cases.filter(item => item.receipt.source === 'browser')), 'UNVERIFIED');
  assert.equal(verdict(cases.filter(item => item.step.name === 'load')), 'UNVERIFIED');
  const observed = cases[1].receipt.records[0];
  observed.peer = '203.0.113.3';
  assert.equal(verdict(cases), 'UNVERIFIED');
  observed.peer = '198.51.100.2';
  observed.nonce = '0'.repeat(32);
  assert.equal(verdict(cases), 'UNVERIFIED');
  observed.nonce = cases[0].receipt.records[0].nonce;
  observed.endpoint = 'different-endpoint';
  assert.equal(verdict(cases), 'UNVERIFIED');
  observed.endpoint = 'controlled-a';
  cases[0].receipt.records[0].expectedPeers = [observed.peer];
  assert.equal(verdict(cases), 'UNVERIFIED');
});

test('IPv4 映射地址无法充当 IPv6 观测，跨运行和伪标来源附件被拒绝', () => {
  const cases = networkReceipts('ipv6');
  cases[1].receipt.records[0].peer = '::ffff:c000:0201';
  assert.equal(reportNetworkObservations(cases).ipv6.status, 'UNVERIFIED');
  cases[1].receipt.records.push({...cases[1].receipt.records[0], peer: '2001:db8::2'});
  assert.equal(reportNetworkObservations(cases).ipv6.status, 'DIRECT_CONTROL_MATCH');
  cases[1].receipt.source = 'resolver';
  assert.throws(() => reportNetworkObservations(cases), /观测端与探针通道/u);
  cases[1].receipt.source = 'origin';
  cases[1].receipt.correlationId = 'aegis-mac-p1/bbbbbbbb/old/load';
  assert.throws(() => reportNetworkObservations(cases), /关联 ID/u);
});

test('template forbids claiming pmac4 as required exit', async () => {
  const templatePath = resolve(packRoot, 'manifest.template.json');
  const template = JSON.parse(await (await openAsBlob(templatePath)).text());
  assert.equal(template.exitCriteria.pmac4, 'excluded-while-open');
  assert.equal(template.rules.unitTestsAloneNotPass, true);
});
