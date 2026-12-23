import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { McpStdioProxy, validateEndpointUrl } from './index.js';

describe('@bug-smasher/mcp-stdio proxy', () => {
  let server: http.Server;
  let baseUrl: string;
  let lastAuthHeader: string | undefined;

  beforeEach(async () => {
    lastAuthHeader = undefined;
    server = http.createServer((req, res) => {
      if (req.url !== '/mcp' || req.method !== 'POST') {
        res.writeHead(404).end();
        return;
      }

      lastAuthHeader = req.headers.authorization;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const msg = JSON.parse(raw) as { id?: number | string | null; method?: string };

        if (lastAuthHeader !== 'Bearer bsmcp_valid_test_key') {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }

        if (msg.method === 'notifications/initialized') {
          res.writeHead(202).end();
          return;
        }

        if (msg.method === 'sse/test') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.end(
            `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { via: 'sse' } })}\n\n`,
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id ?? null,
            result: { echoedMethod: msg.method },
          }),
        );
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('validates endpoint URL protocol strictly (https required except localhost/127.0.0.1)', () => {
    expect(validateEndpointUrl('https://api.bugsmasher.dev').toString()).toBe(
      'https://api.bugsmasher.dev/mcp',
    );
    expect(validateEndpointUrl('https://api.bugsmasher.dev/api/v1/mcp').toString()).toBe(
      'https://api.bugsmasher.dev/api/v1/mcp',
    );
    expect(validateEndpointUrl('http://127.0.0.1:8080').toString()).toBe(
      'http://127.0.0.1:8080/mcp',
    );
    expect(validateEndpointUrl('http://localhost:8080/mcp').toString()).toBe(
      'http://localhost:8080/mcp',
    );

    expect(() => validateEndpointUrl('http://api.bugsmasher.dev/mcp')).toThrow(/Insecure HTTP/i);
    expect(() => validateEndpointUrl('file:///etc/passwd')).toThrow(/Unsupported protocol/i);
    expect(() => validateEndpointUrl('https://user:pass@api.bugsmasher.dev/mcp')).toThrow(
      /credentials/i,
    );
  });

  it('forwards JSON-RPC lines over HTTP with Bearer token and writes JSON & SSE responses to stdout', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const errorOutput = new PassThrough();

    const stdoutChunks: string[] = [];
    output.on('data', (chunk: Buffer) => stdoutChunks.push(chunk.toString('utf8')));

    const proxy = new McpStdioProxy({
      url: baseUrl,
      apiKey: 'bsmcp_valid_test_key',
      input,
      output,
      errorOutput,
    });

    const running = proxy.start();

    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'sse/test' })}\n`);
    input.write(`{invalid-json}\n`);
    input.end();

    await running;

    expect(lastAuthHeader).toBe('Bearer bsmcp_valid_test_key');

    const lines = stdoutChunks
      .join('')
      .trim()
      .split('\n')
      .map(
        (line) =>
          JSON.parse(line) as { id: number | null; result?: unknown; error?: { code: number } },
      );

    // Notification produces no output, so we get 3 responses (id:1, id:2, parse error)
    expect(lines).toHaveLength(3);
    expect(lines.find((l) => l.id === 1)?.result).toEqual({ echoedMethod: 'tools/list' });
    expect(lines.find((l) => l.id === 2)?.result).toEqual({ via: 'sse' });
    expect(lines.find((l) => l.id === null)?.error?.code).toBe(-32700);
  });

  it('returns JSON-RPC error on upstream 401 without leaking API key to stderr', async () => {
    const secretKey = 'bsmcp_wrong_secret_never_log_this';
    const errorOutput = new PassThrough();
    const stderrChunks: string[] = [];
    errorOutput.on('data', (chunk: Buffer) => stderrChunks.push(chunk.toString('utf8')));

    const proxy = new McpStdioProxy({
      url: baseUrl,
      apiKey: secretKey,
      errorOutput,
    });

    const responses = await proxy.forwardMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }),
    );
    expect(responses).toHaveLength(1);
    const parsed = JSON.parse(responses[0]!) as {
      id: number;
      error: { code: number; message: string };
    };
    expect(parsed.id).toBe(99);
    expect(parsed.error.message).toContain('HTTP 401');
    expect(stderrChunks.join('')).not.toContain(secretKey);
  });
});
