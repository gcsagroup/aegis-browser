import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build, type BuildOptions } from 'esbuild';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

test('browser build rejects Node imports outside the pinned Loader', async () => {
  const script: string = new URL('../../scripts/browser-build.mjs', import.meta.url).href;
  const { browserBuildOptions } = await import(script) as { browserBuildOptions(): BuildOptions };
  await assert.rejects(build({
    ...browserBuildOptions(), write: false, logLevel: 'silent',
    stdin: { contents: 'import fs from "node:fs"; console.log(fs);', sourcefile: 'untrusted-client-entry.js' },
  }), /Review browser Node dependency: node:fs/);
});

test('browser Loader restriction rejects artifact drift and nonunique expression fragments', async () => {
  const script: string = new URL('../../scripts/browser-build.mjs', import.meta.url).href;
  const { restrictBrowserLoader } = await import(script) as { restrictBrowserLoader(source: string): string };
  const require = createRequire(import.meta.url);
  const original = await readFile(require.resolve('@deepseek-ai/cordis-plugin-loader'), 'utf8');
  assert.throws(() => restrictBrowserLoader(original + '\n// artifact drift'), /SHA-256 drift/);
  assert.throws(() => restrictBrowserLoader(original + original), /exactly one source fragment/);
  assert.throws(() => restrictBrowserLoader(original.replace('const evaluate = new Function', 'const evaluate = Function')), /exactly one source fragment/);
});

test('browser Loader explicitly refuses __jsExpr with VM string code generation disabled', async () => {
  const script: string = new URL('../../scripts/browser-build.mjs', import.meta.url).href;
  const { browserBuildOptions } = await import(script) as { browserBuildOptions(): BuildOptions };
  const result = await build({
    ...browserBuildOptions(), write: false, logLevel: 'silent',
    stdin: {
      contents: 'import {interpolate} from "@deepseek-ai/cordis-plugin-loader"; globalThis.readConfig=(config)=>interpolate({},config);',
      sourcefile: 'loader-policy-probe.js', resolveDir: fileURLToPath(new URL('../..', import.meta.url)),
    },
  });
  const context = createContext({}, { codeGeneration: { strings: false, wasm: false } });
  runInContext(result.outputFiles[0]!.text, context);
  const readConfig = context.readConfig as (value: unknown) => unknown;
  assert.equal(readConfig('ordinary literal'), 'ordinary literal');
  assert.throws(() => runInContext('readConfig({ __jsExpr: "globalThis.unwanted=true" })', context), /__jsExpr configuration is not supported/);
  assert.equal(context.unwanted, undefined);
});
