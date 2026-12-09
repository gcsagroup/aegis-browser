import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

test('runtime pin validation finds the named package, not an exported module-format package.json', async () => {
  const path: string = new URL('../../scripts/package-metadata.mjs', import.meta.url).href;
  const { installedPackageMetadata } = await import(path);
  const require = createRequire(new URL('../../package.json', import.meta.url));
  const name = '@modelcontextprotocol/sdk';
  const nested = JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8'));
  assert.equal(nested.version, undefined, 'the regression must exercise the real nested-format export');
  const installed = installedPackageMetadata(require, name);
  assert.equal(installed.name, name); assert.equal(installed.version, '1.32.2');
  const ordinary = installedPackageMetadata(require, 'marked');
  assert.equal(ordinary.name, 'marked'); assert.equal(ordinary.version, '18.1.3');
  assert.throws(() => require.resolve('@earendil-works/pi-ai'), /exports/, 'the real PiAI package is ESM-only');
  assert.equal(installedPackageMetadata(require, '@earendil-works/pi-ai').version, '1.5.0');
  assert.throws(() => installedPackageMetadata(require, '@aegis/no-such-package'));
});
