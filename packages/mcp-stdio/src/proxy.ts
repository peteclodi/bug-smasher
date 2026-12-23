import readline from 'node:readline';

const ALLOWED_HTTP_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface JsonRpcRequestLike {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

export interface McpStdioProxyOptions {
  url: string;
  apiKey: string;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  errorOutput?: NodeJS.WritableStream;
  fetchImpl?: typeof fetch;
}

export function validateEndpointUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('BUG_SMASHER_URL must be a non-empty URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid BUG_SMASHER_URL: "${trimmed}"`);
  }

  if (parsed.protocol === 'https:') {
    // Allowed for all hosts
  } else if (parsed.protocol === 'http:') {
    if (!ALLOWED_HTTP_LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error(
        `Insecure HTTP endpoint "${parsed.hostname}" is not allowed; use https:// (http:// is permitted only for 127.0.0.1 or localhost)`,
      );
    }
  } else {
    throw new Error(
      `Unsupported protocol "${parsed.protocol}" in BUG_SMASHER_URL; expected https://`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error('BUG_SMASHER_URL must not contain embedded credentials');
  }

  if (parsed.pathname === '' || parsed.pathname === '/') {
    parsed.pathname = '/mcp';
  }

  return parsed;
}

function parseSseDataFrames(bodyText: string): string[] {
  const payloads: string[] = [];
  const lines = bodyText.split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith('data:')) {
      const data = line.slice('data:'.length).trim();
      if (data.length > 0 && data !== '[DONE]') {
        payloads.push(data);
      }
    }
  }
  return payloads;
}

function buildJsonRpcError(id: string | number | null, code: number, message: string): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id,
    error: { code, message },
  });
}

export class McpStdioProxy {
  public readonly endpoint: URL;
  private readonly apiKey: string;
  private readonly input: NodeJS.ReadableStream;
  private readonly output: NodeJS.WritableStream;
  private readonly errorOutput: NodeJS.WritableStream;
  private readonly fetchImpl: typeof fetch;
  private rl: readline.Interface | null = null;

  public constructor(options: McpStdioProxyOptions) {
    this.endpoint = validateEndpointUrl(options.url);
    const trimmedKey = options.apiKey.trim();
    if (!trimmedKey) {
      throw new Error('BUG_SMASHER_API_KEY must be a non-empty MCP API key');
    }
    this.apiKey = trimmedKey;
    this.input = options.input ?? process.stdin;
    this.output = options.output ?? process.stdout;
    this.errorOutput = options.errorOutput ?? process.stderr;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  public start(): Promise<void> {
    return new Promise((resolve) => {
      this.rl = readline.createInterface({
        input: this.input,
        crlfDelay: Infinity,
      });

      const pending: Promise<void>[] = [];

      this.rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return;
        }
        const task = this.handleLine(trimmed).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Unexpected proxy error';
          this.errorOutput.write(`[bug-smasher-mcp] ${msg}\n`);
        });
        pending.push(task);
      });

      this.rl.on('close', () => {
        void Promise.allSettled(pending).then(() => resolve());
      });
    });
  }

  public stop(): void {
    this.rl?.close();
    this.rl = null;
  }

  public async forwardMessage(rawLine: string): Promise<string[]> {
    let parsed: JsonRpcRequestLike;
    try {
      parsed = JSON.parse(rawLine) as JsonRpcRequestLike;
    } catch {
      return [buildJsonRpcError(null, -32700, 'Parse error: invalid JSON-RPC payload')];
    }

    const requestId = parsed.id !== undefined ? parsed.id : undefined;

    try {
      const response = await this.fetchImpl(this.endpoint.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: rawLine,
      });

      if (response.status === 202 || response.status === 204) {
        return [];
      }

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      const bodyText = await response.text();

      if (!response.ok) {
        if (requestId !== undefined) {
          return [
            buildJsonRpcError(
              requestId,
              -32000,
              `Upstream MCP server returned HTTP ${response.status}`,
            ),
          ];
        }
        return [];
      }

      if (!bodyText.trim()) {
        return [];
      }

      if (contentType.includes('text/event-stream')) {
        return parseSseDataFrames(bodyText);
      }

      return [bodyText.trim()];
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Network error';
      // Never log API keys or headers in stderr diagnostics
      this.errorOutput.write(`[bug-smasher-mcp] Failed to reach MCP endpoint: ${detail}\n`);
      if (requestId !== undefined) {
        return [buildJsonRpcError(requestId, -32603, 'Failed to reach upstream MCP server')];
      }
      return [];
    }
  }

  private async handleLine(line: string): Promise<void> {
    const responses = await this.forwardMessage(line);
    for (const payload of responses) {
      this.output.write(`${payload}\n`);
    }
  }
}
