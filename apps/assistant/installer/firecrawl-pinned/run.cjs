'use strict';

// firecrawl-local owns the loopback endpoint and the public-only policy.
const path = require('node:path');
const root = path.resolve(__dirname, '../../services/firecrawl/node_modules/firecrawl-mcp');
const pkg = require('../../services/firecrawl/node_modules/firecrawl-mcp/package.json');
if (pkg.name !== 'firecrawl-mcp' || pkg.version !== '3.41.0' ||
    pkg.bin?.['firecrawl-mcp'] !== 'dist/index.js' ||
    !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(process.env.FIRECRAWL_API_URL ?? '')) {
  throw new Error('Unexpected local Firecrawl MCP configuration');
}
const entry = path.join(root, 'dist/index.js');
process.argv[1] = entry;
import('../../services/firecrawl/node_modules/firecrawl-mcp/dist/index.js').catch(() => {
  console.error('Failed to load the local Firecrawl MCP');
  process.exitCode = 1;
});
