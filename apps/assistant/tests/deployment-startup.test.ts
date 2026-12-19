import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

test('service-only startup does not load the unused company adapter or its OpenAI client', () => {
  // A fresh process prevents other tests' import caches from masking eager imports.
  const entry = new URL('../src/host/deployment-config.js', import.meta.url);
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {registerHooks} from 'node:module';
    registerHooks({
      resolve(specifier, context, next) {
        if (specifier === '@earendil-works/pi-ai/api/openai-completions' ||
            specifier.endsWith('/company-provider.js')) {
          throw new Error('unexpected provider import: ' + specifier);
        }
        return next(specifier, context);
      },
    });
    const {parseDeploymentConfig, deploymentHostOptions} = await import(${JSON.stringify(entry.href)});
    deploymentHostOptions(process.cwd(), parseDeploymentConfig({mode: 'services-only'}));
  `], {encoding: 'utf8', windowsHide: true});
  assert.equal(result.status, 0, result.stderr);
});
