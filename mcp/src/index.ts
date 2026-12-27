#!/usr/bin/env tsx
// Starts the Facet MCP server over stdio. Your agent launches this; you do not run it by hand.
// Env: FACET_KEY (required, from Facet > Settings > Connect an agent), FACET_URL (default http://127.0.0.1:3001).
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { FacetClient } from './client';
import { createFacetMcpServer } from './server';

const key = process.env.FACET_KEY?.trim();
if (!key) {
  console.error('FACET_KEY is not set. Create a connection key in Facet > Settings > Connect an agent, then set FACET_KEY.');
  process.exit(1);
}
const url = process.env.FACET_URL?.trim() || 'http://127.0.0.1:3001';

const server = createFacetMcpServer(new FacetClient(url, key));
await server.connect(new StdioServerTransport());
// stdout carries the protocol, so anything human-readable goes to stderr
console.error(`facet-mcp ready (${url})`);
