import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const require = createRequire(new URL('../package.json', import.meta.url));
const loaderImporter = require.resolve('@deepseek-ai/cordis-plugin-loader').replaceAll('\\', '/');
export const PINNED_LOADER_SHA256 = '7d434738dbbe5b12db22aba93aa7542a5a0031d1c5340a6e55f8a5547ad8178e';
const expressionBackend = [
  'const evaluate = new Function("ctx", "expr", `',
  '  with (ctx) {',
  '    return eval(expr)',
  '  }',
  '`);',
].join('\n');

/** Pinned build-only restriction of Loader's YAML !!js backend, never its module/runtime machinery. */
export function restrictBrowserLoader(source) {
  if (source.split(expressionBackend).length !== 2) throw new Error('Review pinned Loader __jsExpr backend: expected exactly one source fragment');
  if (createHash('sha256').update(source).digest('hex') !== PINNED_LOADER_SHA256) throw new Error('Review pinned Loader artifact: SHA-256 drift');
  return source.replace(expressionBackend,
    'const evaluate = (_ctx, _expr) => { throw new Error("Loader __jsExpr configuration is not supported in the assistant browser"); };');
}

/** Build-only browser adaptation of the pinned Loader, never a general Node polyfill. */
export function browserBuildOptions() {
  return {
    bundle: true, platform: 'browser', format: 'iife', target: 'es2022',
    loader: { '.module.css': 'local-css' },
    // Same backend-discovery constants as the official web build.
    define: {
      'process.env.NODE_ENV': '"production"', 'process.versions.node': '"0.0.0"',
      'process.platform': '"browser"', 'process.execArgv': '[]', 'process.env.CORDIS_SHARED': 'undefined',
    },
    plugins: [{ name: 'browser-has-no-node-backend', setup(builder) {
      builder.onLoad({ filter: /\.js$/, namespace: 'file' }, async args => {
        if (args.path.replaceAll('\\', '/') !== loaderImporter) return;
        return { contents: restrictBrowserLoader(await readFile(args.path, 'utf8')), loader: 'js', resolveDir: dirname(args.path) };
      });
      const known = new Set(['node:module', 'node:fs', 'node:fs/promises', 'node:path', 'node:url', 'node:timers/promises']);
      builder.onResolve({ filter: /^node:/ }, args => {
        if (!known.has(args.path) || args.importer.replaceAll('\\', '/') !== loaderImporter) {
          throw new Error(`Review browser Node dependency: ${args.path} from ${args.importer}`);
        }
        return { path: args.path, namespace: 'unavailable-node-backend' };
      });
      builder.onLoad({ filter: /.*/, namespace: 'unavailable-node-backend' }, args => ({
        // Official node-module-stub uses this same fail-loud createRequire contract.
        // Other Loader defaults fail on use, rather than emulate file operations.
        contents: args.path === 'node:module'
          ? 'export const createRequire=()=>{throw new Error("node:module is not available in the browser")}'
          : `export default new Proxy({}, {get(){throw new Error(${JSON.stringify(`${args.path} is not available in the browser`)})}})`,
        loader: 'js',
      }));
    } }],
  };
}
