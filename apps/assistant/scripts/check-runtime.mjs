import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installedPackageMetadata } from './package-metadata.mjs';
import { assertAssistantRuntimeIntegrity } from '../src/host/runtime-integrity.ts';

const app = new URL('../', import.meta.url);
const readJson = url => JSON.parse(readFileSync(url, 'utf8'));
const pin = readJson(new URL('runtime-version.json', app));
const manifest = readJson(new URL('package.json', app));
assertAssistantRuntimeIntegrity(new URL('package.json', app), 'build');
const require = createRequire(new URL('package.json', app));
const fail = message => { throw new Error(`Assistant runtime check: ${message}`); };
const versionParts = value => value.split('.').map(Number);
const minimum = versionParts(pin.nodeMinimum);
const actual = versionParts(process.versions.node);
if (actual[0] < minimum[0] || actual[0] === minimum[0] && (actual[1] < minimum[1] || actual[1] === minimum[1] && actual[2] < minimum[2])
  || actual[0] === 25 || actual[0] === 26 && (actual[1] < 12 || actual[1] === 12 && actual[2] < 1)) {
  fail(`Node >= ${pin.nodeMinimum} is required; found ${process.versions.node}`);
}
if (!/^[0-9a-f]{40}$/.test(pin.sourceCommit)) fail('Missing exact source commit');
if (manifest.dependencies[pin.distribution.name] !== pin.distribution.version) fail('Distribution pin differs from package.json');

const checked = [];
for (const [name, expected] of Object.entries(manifest.dependencies)) {
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(expected)) fail(`${name} must use an exact version`);
  const installed = installedPackageMetadata(require, name);
  if (installed.version !== expected) fail(`${name}: expected ${expected}, found ${installed.version}`);
  checked.push({ name, version: installed.version });
}

// pnpm checks tarball bytes against these integrities during frozen installation.
// Check the selected distribution's package resolution, not an importer specifier.
const lockUrl = new URL('pnpm-lock.yaml', app);
const lock = readFileSync(lockUrl, 'utf8');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const key = `${pin.distribution.name}@${pin.distribution.version}`;
const resolution = new RegExp(`^  '${escape(key)}':\\r?\\n    resolution: \\{integrity: ([^ }]+)`, 'm').exec(lock);
if (resolution?.[1] !== pin.distribution.integrity) fail('Distribution integrity differs from the recorded official release');
console.log(JSON.stringify({ release: pin.release, sourceCommit: pin.sourceCommit,
  node: process.versions.node, lockfile: fileURLToPath(lockUrl), packages: checked }, null, 2));
