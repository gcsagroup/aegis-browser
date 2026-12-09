/** One bounded component probe, isolated from the model and user's Profile. */
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {parseCompanyModelConfig} from '../../src/host/company-model.ts';

const [configuration, directory] = process.argv.slice(2);
if (!configuration || !directory) throw Error('Expected trusted Aegis config and output directory');
const config = parseCompanyModelConfig(JSON.parse(await readFile(resolve(configuration), 'utf8'))).firecrawlMcp;
if (!config) throw Error('No configured Firecrawl MCP');
const output = resolve(directory); await mkdir(output, {recursive: true});
const transport = new StdioClientTransport({command: config.command, args: [...config.args], env: {...config.env},
  ...config.cwd ? {cwd: config.cwd} : {}, stderr: 'pipe'});
let keylessMode = false;
transport.stderr?.on('data', bytes => {keylessMode ||= String(bytes).includes('running in keyless mode');});
const client = new Client({name: 'aegis-component-health', version: '1'});
const started = performance.now(), result: Record<string, unknown> = {at: new Date().toISOString(), target: 'https://example.com', keyConfigured: !!config.env.FIRECRAWL_API_KEY, customBackendConfigured: !!config.env.FIRECRAWL_API_URL};
const signal = AbortSignal.timeout(25000);
try {
  await client.connect(transport, {signal}); result.connectedMs = Math.round(performance.now()-started);
  const tools = await client.listTools(undefined, {signal}); result.scrapeAdvertised = tools.tools.some(tool => tool.name === 'firecrawl_scrape');
  const receipt = await client.callTool({name: 'firecrawl_scrape', arguments: {url: 'https://example.com', formats: ['markdown'], onlyMainContent: true}}, undefined, {signal});
  result.elapsedMs = Math.round(performance.now()-started); result.isError = receipt.isError === true;
  const content = Array.isArray(receipt.content) ? receipt.content.flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n') : '';
  result.responseChars = content.length; result.hasExampleHeading = !receipt.isError && content.includes('Example Domain');
  if (receipt.isError) result.errorExcerpt = content.replace(/https?:\/\/[^\s"<>]+/g, '[URL]').replace(/\bfc-[A-Za-z0-9_-]+\b/g, '[REDACTED]').slice(0, 800);
} catch (error) {result.elapsedMs = Math.round(performance.now()-started); result.errorType = error instanceof Error ? error.name : 'UNKNOWN';}
finally {result.keylessMode = keylessMode; await client.close(); await transport.close(); await writeFile(join(output, 'firecrawl-health.json'), JSON.stringify(result, null, 2));}
process.stdout.write(JSON.stringify(result)+'\n');
