import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliverPlaywrightObservation, pinPlaywrightObservationRoot } from '../src/host/playwright-observation.ts';
import { boundedBrowserContent } from '../src/host/playwright-workspace.ts';
import {parsePlaywrightSnapshot} from '../src/host/playwright-snapshot.ts';

test('an action delivers its saved observation, without reading a later page', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'aegis-pw-observation-'));
  t.after(() => rm(directory, { recursive:true, force:true }));
  await mkdir(join(directory, '.playwright-mcp'));
  const root = await pinPlaywrightObservationRoot(directory);
  const startedAt = Date.now() - 100;
  const name = 'page-' + new Date().toISOString().replace(/[:.]/g, '-') + '.yml';
  const snapshot = '- iframe [active] [ref=e35]:\n  - generic [active] [ref=f3e1]\n- link "Click Here" [ref=e97]\n';
  await writeFile(join(directory, '.playwright-mcp', name), snapshot);
  const content = [{ type:'text' as const, text:'### Page\n- Page URL: https://example.test/windows\n### Snapshot\n- [Snapshot](.playwright-mcp\\' + name + ')\n### Events\n- no new page' }];
  const delivered = await deliverPlaywrightObservation(content, root, startedAt, AbortSignal.timeout(1000));
  assert.equal(delivered?.length, 1);
  assert.ok(delivered?.[0]?.type === 'text');
  assert.ok(delivered[0].text.includes('```yaml\n' + snapshot + '```'));
  assert.ok(delivered[0].text.endsWith('### Events\n- no new page'));
  assert.ok(content[0]!.text.includes('[Snapshot]('));
});

test('snapshot delivery cannot follow stale, ambiguous or out-of-workspace declarations', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'aegis-pw-boundary-'));
  t.after(() => rm(directory, { recursive:true, force:true }));
  await mkdir(join(directory, '.playwright-mcp'));
  const root = await pinPlaywrightObservationRoot(directory);
  const startedAt = Date.now();
  const name = 'page-' + new Date().toISOString().replace(/[:.]/g, '-') + '.yml';
  await writeFile(join(directory, '.playwright-mcp', name), 'PRIVATE_SNAPSHOT_SENTINEL');
  const section = '### Snapshot\n- [Snapshot](.playwright-mcp/' + name + ')';
  for (const text of [section + '\n' + section, section.replace('.playwright-mcp/', '../.playwright-mcp/'),
    section.replace('.playwright-mcp/', 'file:///'), section.replace(name, 'page-2000-01-01T00-00-00-000Z.yml')]) {
    const delivered = await deliverPlaywrightObservation([{ type:'text', text }], root, startedAt, AbortSignal.timeout(1000));
    assert.ok(delivered?.some(block => block.type === 'text' && block.text.includes('快照未能交付')));
    assert.ok(!JSON.stringify(delivered).includes('PRIVATE_SNAPSHOT_SENTINEL'));
  }
  const canceled = new AbortController(); canceled.abort();
  const recentButPrior = await deliverPlaywrightObservation([{ type:'text', text:section }], root, Date.now() + 1, AbortSignal.timeout(1000));
  assert.ok(recentButPrior?.some(block => block.type === 'text' && block.text.includes('快照未能交付')));
  assert.equal(await deliverPlaywrightObservation([{ type:'text', text:section }], root, startedAt, canceled.signal), undefined);
  assert.equal(await deliverPlaywrightObservation([{ type:'text', text:'### Snapshot\n```yaml\n- heading "Inline"\n```' }],
    root, startedAt, AbortSignal.timeout(1000)), undefined);
});

test('snapshot delivery rejects a directory junction into a different workspace', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'aegis-pw-junction-'));
  t.after(() => rm(directory, { recursive:true, force:true }));
  const other = join(directory, 'other');
  const launch = join(directory, 'launch');
  await mkdir(other); await mkdir(launch);
  const root = await pinPlaywrightObservationRoot(launch);
  const name = 'page-' + new Date().toISOString().replace(/[:.]/g, '-') + '.yml';
  await writeFile(join(other, name), 'OTHER_WORKSPACE_SENTINEL');
  await symlink(other, join(launch, '.playwright-mcp'), 'junction');
  const delivered = await deliverPlaywrightObservation([{ type:'text', text:'### Snapshot\n- [Snapshot](.playwright-mcp/' + name + ')' }],
    root, Date.now() - 1000, AbortSignal.timeout(1000));
  assert.ok(delivered?.some(block => block.type === 'text' && block.text.includes('快照未能交付')));
  assert.ok(!JSON.stringify(delivered).includes('OTHER_WORKSPACE_SENTINEL'));
  await rename(launch, join(directory, 'moved-launch'));
  await symlink(other, launch, 'junction');
  const replaced = await deliverPlaywrightObservation([{ type:'text', text:'### Snapshot\n- [Snapshot](.playwright-mcp/' + name + ')' }],
    root, Date.now() - 1000, AbortSignal.timeout(1000));
  assert.ok(replaced?.some(block => block.type === 'text' && block.text.includes('快照未能交付')));
  assert.ok(!JSON.stringify(replaced).includes('OTHER_WORKSPACE_SENTINEL'));
});

test('long action observations preserve tab identity, real omitted refs and events', () => {
  const text = '### Open tabs\n- 0: (current) [Source](https://example.test/windows)\n- 1: [Target](https://example.test/windows/new)\n'
    + '### Snapshot\n```yaml\n- main [ref=e1]:\n' + '  - paragraph: Long introduction\n'.repeat(600)
    + '  - button "Decoy [ref=e999]"\n  - strong: Decoy body [ref=e998]\n'
    + '  - heading "Actual controls" [level=2] [ref=e90]\n  - link "Click Here" [ref=e97] [cursor=pointer]\n```\n'
    + '### Events\n- Target page opened\n';
  const projected = boundedBrowserContent([{ type:'text', text }], true);
  assert.ok(projected);
  const wire = projected.filter(block => block.type === 'text').map(block => block.text).join('\n');
  assert.ok(Buffer.byteLength(wire) <= 12000);
  assert.ok(wire.includes('https://example.test/windows/new'));
  assert.ok(wire.includes('link "Click Here" [ref=e97]'));
  assert.ok(wire.includes('### Events\n- Target page opened'));
  const yaml=wire.match(/### Snapshot\n```yaml\n([\s\S]*?)\n```/)?.[1];
  const refs=parsePlaywrightSnapshot(yaml??'')?.nodes.map(node=>node.ref);
  assert.ok(refs&&!refs.includes('e999')&&!refs.includes('e998'),'literal ref-looking text never becomes a node reference');
});
