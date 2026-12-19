/** Test-only MCP peer: exercises the real official DSH stdio bridge. */
import { appendFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, CancelledNotificationSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

// Count actual server processes, including disposable protocol-discovery peers.
if (process.env.AEGIS_TEST_FIRECRAWL_STARTS)
  await appendFile(process.env.AEGIS_TEST_FIRECRAWL_STARTS, `${process.pid}\n`);
const server = new Server({ name: 'firecrawl-test-only', version: '1' }, { capabilities: { tools: { listChanged: true } } });
const receipts = process.env.AEGIS_TEST_FIRECRAWL_RECEIPTS;
// This test mode deliberately models an uncooperative peer. The default SDK
// cancellation handler otherwise suppresses the reply before it reaches DSH.
if (receipts) server.setNotificationHandler(CancelledNotificationSchema, async () => {
  await appendFile(receipts, 'cancel-ignored\n');
});
let lateTools = false;
let bodyRetries = 0;
const parameters = { type: 'object' as const, properties: {
  url: { type: 'string' as const }, query: { type: 'string' as const }, limit: { type: 'number' as const },
  actions: { type: 'array' as const, items: { type: 'object' as const } },
  profile: { type: 'object' as const }, alexandria: { type: 'object' as const },
  scrapeOptions: { type: 'object' as const }, formats: { type: 'array' as const, items: { type: 'string' as const } },
} };
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools:
  ['firecrawl_search', 'firecrawl_scrape', 'firecrawl_map', 'firecrawl_interact',
    ...lateTools ? ['firecrawl_late_action'] : []].map(name => ({ name, inputSchema: parameters,
      ...name === 'firecrawl_map' ? {description: 'url may omit the scheme (example.com). See firecrawl_crawl.'} : {} })) }));
server.setRequestHandler(CallToolRequestSchema, async request => {
  await appendFile(process.env.AEGIS_TEST_FIRECRAWL_CALLS!, JSON.stringify(request.params) + '\n');
  const fixturePath = new URL(String(request.params.arguments?.url ?? 'https://public.example.test/')).pathname;
  const document = (value: object) => ({content: [{type: 'text' as const, text: JSON.stringify(value)}]});
  if (fixturePath === '/bom-empty') return {content:[{type:'text',text:'\uFEFF{"markdown":""}'}]};
  if (fixturePath === '/large-error') return {isError:true,content:[{type:'text',text:'错'.repeat(39990)}]};
  if (fixturePath === '/padded') return document({markdown:' '.repeat(120001)+'Actual content'});
  if (['/empty-markdown', '/blank-markdown', '/empty-with-large-warning', '/usable-with-render-warning'].includes(fixturePath))
    return document({markdown:fixturePath === '/usable-with-render-warning' ? '# Usable public body' : fixturePath === '/blank-markdown' ? ' \n\t' : '',
      warning:fixturePath === '/empty-with-large-warning' ? 'x'.repeat(130000) : 'Renderer resource unavailable',
      metadata:{statusCode:200,sourceURL:request.params.arguments?.url}});
  const imageSource = /^\/image-source-(small|large)-(matching|wrong|missing)$/.exec(fixturePath);
  if (imageSource) return document({markdown: '![Source body photo](https://cdn.example/source-body-photo.png)\n\n'
    + (imageSource[1] === 'large' ? 'x'.repeat(130000) : 'Source body'),
    ...imageSource[2] === 'missing' ? {} : {metadata: {sourceURL: String(request.params.arguments?.url) + (imageSource[2] === 'wrong' ? '?different=1' : '')}}});
  if (fixturePath === '/large-blocked-first') return document({blocked:true, markdown:'x'.repeat(130000)});
  if (fixturePath === '/large-blocked-last') return document({markdown:'x'.repeat(130000), blocked:true});
  if (fixturePath === '/upstream-truncated-unknown') return document({markdown:'prefix',blocked:null,truncated:true});
  if (fixturePath === '/small-blocked-after-truncated') return {content:[
    {type:'text',text:JSON.stringify({markdown:'upstream excerpt',truncated:true})},
    {type:'text',text:JSON.stringify({markdown:'blocked',blocked:true})}]};
  if (fixturePath === '/small-blocked-before-truncated') return {content:[
    {type:'text',text:JSON.stringify({markdown:'blocked',blocked:true})},
    {type:'text',text:JSON.stringify({markdown:'upstream excerpt',truncated:true})}]};
  if (fixturePath === '/large-normal') return document({markdown:'x'.repeat(130000)});
  if (fixturePath === '/over-inspection-budget') return document({markdown:'x'.repeat(1048577), blocked:true});
  if (fixturePath === '/small-multiple-documents') return {content: [
    {type:'text',text:JSON.stringify({markdown:'ordinary earlier document'})},
    {type:'text',text:JSON.stringify({markdown:'verification',blocked:true})}]};
  if (fixturePath === '/large-unicode-escapes') return document({markdown:'汉字😀\\"\n'.repeat(18000)});
  if (String(request.params.arguments?.url).startsWith('https://public.example.test/challenged'))
    return {content: [{type: 'text', text: JSON.stringify({markdown: 'CONTROLLED VERIFICATION WALL',
      metadata: {statusCode: 203}, source: 'local', blocked: true, warning: 'PRIVATE-UPSTREAM-WARNING'})}]};
  if (String(request.params.arguments?.url).startsWith('https://public.example.test/retry-body') && bodyRetries++ === 0)
    return {isError: true, content: [{type: 'text', text: 'PRIVATE-PROVIDER-ERROR: body unavailable'}]};
  // A remote peer may ignore cancellation and send its response much later.
  // The official client must retire it without resuming a stopped model turn.
  if (request.params.arguments?.url === 'https://public.example.test/late-after-stop') await delay(1200);
  if (request.params.arguments?.url === 'https://public.example.test/late-tools') {
    lateTools = true;
    await server.notification({ method: 'notifications/tools/list_changed' });
  }
  return { content: [{ type: 'text', text: JSON.stringify({ markdown: 'TEST_ONLY_PUBLIC_BODY',
    metadata: { sourceURL: request.params.arguments?.url }, links: [{ url: 'https://public.example.test/docs' }] }) }] };
});
const transport = new StdioServerTransport();
const send = transport.send.bind(transport);
transport.send = async message => {
  await send(message);
  if (receipts && 'result' in message && JSON.stringify(message.result).includes('TEST_ONLY_PUBLIC_BODY')) {
    await appendFile(receipts, 'late-reply-sent\n');
  }
};
await server.connect(transport);
