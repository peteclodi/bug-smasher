#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpStdioProxy } from './proxy.js';

export const MCP_STDIO_VERSION = '0.1.0';
export {
  McpStdioProxy,
  validateEndpointUrl,
  type JsonRpcRequestLike,
  type McpStdioProxyOptions,
} from './proxy.js';

export async function runStdioProxyFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const url = env.BUG_SMASHER_URL?.trim();
  const apiKey = env.BUG_SMASHER_API_KEY?.trim();

  if (!url) {
    throw new Error('Missing required environment variable BUG_SMASHER_URL');
  }
  if (!apiKey) {
    throw new Error('Missing required environment variable BUG_SMASHER_API_KEY');
  }

  const proxy = new McpStdioProxy({ url, apiKey });
  await proxy.start();
}

function isDirectCliExecution(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) {
    return false;
  }
  return path.resolve(entryArg) === path.resolve(fileURLToPath(import.meta.url));
}

if (isDirectCliExecution()) {
  void runStdioProxyFromEnv().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    process.stderr.write(`[bug-smasher-mcp] Fatal error: ${msg}\n`);
    process.exit(1);
  });
}
