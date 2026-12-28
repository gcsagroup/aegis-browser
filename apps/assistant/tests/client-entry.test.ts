import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';

test('product Client plugin loads under browser package conditions', async () => {
  const entry = new URL('../src/client/client.js', import.meta.url).href;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      return next(specifier, { ...context, conditions: [
        ...context.conditions.filter(condition => condition !== 'node'), 'browser',
      ] });
    } });
    const plugin = await import(process.argv[1]);
    if (typeof plugin.apply !== 'function') throw new Error('No product Client plugin');
    console.log('browser-entry-loaded');
  `, entry], { windowsHide: true });
  assert.equal(stdout.trim(), 'browser-entry-loaded');
});
