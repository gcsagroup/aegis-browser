import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';

const root = import.meta.dirname;
const index = process.argv.indexOf('--data-root');
if (index < 2 || !process.argv[index + 1]) throw new Error('Missing assistant data root');
const runtime = join(process.argv[index + 1], 'runtime');
const cache = join(runtime, 'firecrawl-npm-cache');
await mkdir(cache, {recursive: true});
const user = join(runtime, 'npm-user-empty.rc');
const global = join(runtime, 'npm-global-empty.rc');
await Promise.all([writeFile(user, ''), writeFile(global, '')]);
const config = JSON.parse(await readFile(join(root, 'deployment.template.json'), 'utf8'));
const service = config.firecrawlMcp;
service.command = join(root, 'tools', 'firecrawl-local.exe');
service.cwd = join(root, 'services', 'firecrawl');
const windows = process.env.SystemRoot;
Object.assign(service.env, {
  FIRECRAWL_CHROME_PATH: resolve(root, '../../chrome.exe'),
  FIRECRAWL_MCP_PACKAGE: 'firecrawl-mcp@3.41.0',
  PATH: [join(root, 'tools', 'pinned'), join(root, 'tools', 'node'),
         join(windows, 'System32'), windows].join(';'),
  npm_config_cache: cache,
  npm_config_offline: 'true',
  npm_config_userconfig: user,
  npm_config_globalconfig: global,
  npm_config_audit: 'false',
  npm_config_fund: 'false',
  npm_config_update_notifier: 'false',
});
const deployment = join(runtime, 'bundled-services.json');
await writeFile(deployment, JSON.stringify(config));
process.argv.push('--model-config', deployment);
await import('./assistant/dist/src/server/main.js');
