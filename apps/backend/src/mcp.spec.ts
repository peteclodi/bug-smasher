import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  ArtifactKind,
  ArtifactMimeType,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  CommentAuthorType,
  LogLevel,
  McpScope,
  type BugComment,
  type IngestBugResponse,
  type ProjectWithKey,
} from '@bug-smasher/shared';
import {
  createApp,
  InMemoryBugRepository,
  loadConfig,
  LocalDevAuthVerifier,
  LocalFsArtifactStorage,
  McpToolName,
  seedLocalDevMcpKey,
  sha256Hex,
  SnippetTarget,
} from './index.js';

const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
);

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string | null;
  result?: {
    content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
    contents?: Array<{ uri: string; mimeType?: string; text?: string }>;
    tools?: Array<{ name: string }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

function extractCookiePairs(setCookies: string[]): string {
  return setCookies
    .map((raw) => raw.split(';')[0]?.trim() ?? '')
    .filter((pair) => pair.length > 0)
    .join('; ');
}

async function loginAsAdmin(baseUrl: string): Promise<{ cookieHeader: string; csrfToken: string }> {
  const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
  const csrfData = (await csrfRes.json()) as { csrfToken: string };
  const preCookies = extractCookiePairs(csrfRes.headers.getSetCookie());

  const loginRes = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: preCookies,
      'X-CSRF-Token': csrfData.csrfToken,
    },
    body: JSON.stringify({ idToken: 'dev-admin:mcp-admin@bugsmasher.local' }),
  });
  const loginData = (await loginRes.json()) as { csrfToken: string };
  return {
    cookieHeader: extractCookiePairs(loginRes.headers.getSetCookie()),
    csrfToken: loginData.csrfToken,
  };
}

async function mcpRpc(
  endpointUrl: string,
  apiKey: string,
  method: string,
  params: Record<string, unknown>,
  id = 1,
): Promise<{ status: number; headers: Headers; body: JsonRpcResponse }> {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params,
    }),
  });
  const body = (await res.json()) as JsonRpcResponse;
  return { status: res.status, headers: res.headers, body };
}

describe('Bug Smasher Hosted MCP Server — Auth, RBAC, 8 Tools, 3 Resources & Playground', () => {
  let tmpDir: string;
  let repository: InMemoryBugRepository;
  let storage: LocalFsArtifactStorage;
  let app: FastifyInstance;
  let baseUrl: string;
  let admin: { cookieHeader: string; csrfToken: string };
  let projectA: ProjectWithKey;
  let projectB: ProjectWithKey;
  let bugId: string;
  let readKey: string;
  let triageKey: string;
  let triageKeyId: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bug-smasher-mcp-test-'));
    const uploadSecret = crypto.randomBytes(32).toString('hex');
    const sessionSecret = crypto.randomBytes(32).toString('hex');

    repository = new InMemoryBugRepository();
    storage = new LocalFsArtifactStorage({
      sandboxDir: tmpDir,
      uploadTokenSecret: uploadSecret,
    });

    app = await createApp({
      repository,
      storage,
      authVerifier: new LocalDevAuthVerifier(),
      config: {
        sessionSecret,
        uploadTokenSecret: uploadSecret,
        publicBaseUrl: 'http://127.0.0.1:0',
        cookieSecure: false,
        rateLimitMax: 300,
        rateLimitWindowMs: 60_000,
      },
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    admin = await loginAsAdmin(baseUrl);

    // Create two projects
    const resA = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({ name: 'Wasm CAD', platform: BugPlatform.Wasm }),
    });
    projectA = (await resA.json()) as ProjectWithKey;

    const resB = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({ name: 'Other App', platform: BugPlatform.Windows }),
    });
    projectB = (await resB.json()) as ProjectWithKey;

    // Seed a finalized bug with PNG screenshot + JSON log + WASM panic in projectA
    const logBytes = Buffer.from(JSON.stringify({ events: ['init', 'panic'] }), 'utf8');
    const ingestRes = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': projectA.ingestKey,
      },
      body: JSON.stringify({
        title: 'Mesh tessellation OOM in WASM',
        description: 'WASM heap reached 512MB during complex STL import.',
        severity: BugSeverity.High,
        platform: BugPlatform.Wasm,
        environment: { platform: BugPlatform.Wasm, appVersion: '1.2.0' },
        wasmDiagnostics: {
          modules: [
            {
              name: 'cad_kernel.wasm',
              version: '1.2.0',
              memoryBytes: 536_870_912,
              memoryPages: 8192,
              lastPanicMessage: 'memory allocation of 67108864 bytes failed',
              lastPanicLocation: 'src/mesh.rs:88:5',
            },
          ],
          totalMemoryBytes: 536_870_912,
          panicCount: 2,
          capturedAt: new Date().toISOString(),
          customState: { triangles: 1200000 },
        },
        appLogs: [
          {
            timestamp: new Date().toISOString(),
            level: LogLevel.Error,
            source: 'wasm',
            message: 'OOM during mesh build',
          },
        ],
        networkLogs: [
          {
            timestamp: new Date().toISOString(),
            method: 'GET',
            url: 'https://cad.example.com/model.stl',
            status: 200,
            durationMs: 320,
          },
        ],
        artifacts: [
          {
            artifactId: 'shot_1',
            kind: ArtifactKind.Screenshot,
            filename: 'viewport.png',
            mimeType: ArtifactMimeType.Png,
            sizeBytes: VALID_PNG_BYTES.byteLength,
            sha256: sha256Hex(VALID_PNG_BYTES),
          },
          {
            artifactId: 'logs_1',
            kind: ArtifactKind.AppLogs,
            filename: 'events.json',
            mimeType: ArtifactMimeType.Json,
            sizeBytes: logBytes.byteLength,
            sha256: sha256Hex(logBytes),
          },
        ],
        tags: ['wasm', 'oom'],
      }),
    });
    const ingestData = (await ingestRes.json()) as IngestBugResponse;
    bugId = ingestData.bugId;

    await fetch(ingestData.uploadGrants[0]!.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': ArtifactMimeType.Png },
      body: VALID_PNG_BYTES,
    });
    await fetch(ingestData.uploadGrants[1]!.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': ArtifactMimeType.Json },
      body: logBytes,
    });

    const finRes = await fetch(`${baseUrl}/api/v1/ingest/bugs/${bugId}/finalize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': projectA.ingestKey,
      },
      body: JSON.stringify({
        bugId,
        uploadedArtifactIds: ['shot_1', 'logs_1'],
      }),
    });
    expect(finRes.status).toBe(200);

    // Create Read-only MCP key scoped to projectA
    const readKeyRes = await fetch(`${baseUrl}/api/v1/mcp-keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        projectId: projectA.id,
        name: 'Read-Only Agent',
        scopes: [McpScope.Read],
      }),
    });
    expect(readKeyRes.status).toBe(201);
    readKey = ((await readKeyRes.json()) as { apiKey: string }).apiKey;

    // Create Triage MCP key scoped to projectA
    const triageKeyRes = await fetch(`${baseUrl}/api/v1/mcp-keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        projectId: projectA.id,
        name: 'Triage Agent',
        scopes: [McpScope.Read, McpScope.Triage],
      }),
    });
    expect(triageKeyRes.status).toBe(201);
    const triageCreated = (await triageKeyRes.json()) as { key: { id: string }; apiKey: string };
    triageKey = triageCreated.apiKey;
    triageKeyId = triageCreated.key.id;
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('rejects missing, invalid, and revoked MCP Bearer tokens with 401', async () => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(noAuth.status).toBe(401);

    const badAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer bsmcp_invalid_key_value',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(badAuth.status).toBe(401);

    // Revoke triage key and confirm rejection
    const revokeRes = await fetch(`${baseUrl}/api/v1/mcp-keys/${triageKeyId}`, {
      method: 'DELETE',
      headers: {
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
    });
    expect(revokeRes.status).toBe(200);

    const revokedAttempt = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${triageKey}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(revokedAttempt.status).toBe(401);
  });

  it('executes all 8 MCP tools (including multimodal base64 PNG image) and enforces Read vs Triage RBAC', async () => {
    const mcpUrl = `${baseUrl}/mcp`;

    // Verify security headers on /mcp response
    const listTools = await mcpRpc(mcpUrl, triageKey, 'tools/list', {});
    expect(listTools.status).toBe(200);
    expect(listTools.headers.get('x-content-type-options')).toBe('nosniff');
    expect(listTools.headers.get('x-frame-options')).toBe('DENY');
    expect(listTools.headers.get('cache-control')).toBe('no-store');
    expect(listTools.body.result?.tools?.map((t) => t.name).sort()).toEqual(
      Object.values(McpToolName).sort(),
    );

    // 1. list_projects (scoped to projectA, must not leak projectB)
    const projectsCall = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.ListProjects,
      arguments: {},
    });
    const projectsPayload = JSON.parse(projectsCall.body.result?.content?.[0]?.text ?? '{}') as {
      projects: Array<{ id: string }>;
    };
    expect(projectsPayload.projects.map((p) => p.id)).toEqual([projectA.id]);

    // 2. search_bugs (filter hasWasmError: true)
    const searchCall = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.SearchBugs,
      arguments: { hasWasmError: true, query: 'tessellation' },
    });
    const searchPayload = JSON.parse(searchCall.body.result?.content?.[0]?.text ?? '{}') as {
      count: number;
      bugs: Array<{ id: string }>;
    };
    expect(searchPayload.count).toBe(1);
    expect(searchPayload.bugs[0]?.id).toBe(bugId);

    // 3. get_bug_details
    const detailsCall = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.GetBugDetails,
      arguments: { bugId },
    });
    const detailsPayload = JSON.parse(detailsCall.body.result?.content?.[0]?.text ?? '{}') as {
      bug: { id: string };
      telemetrySummary: { appLogCount: number; networkLogCount: number };
    };
    expect(detailsPayload.bug.id).toBe(bugId);
    expect(detailsPayload.telemetrySummary.appLogCount).toBe(1);
    expect(detailsPayload.telemetrySummary.networkLogCount).toBe(1);

    // 4. get_bug_artifact (PNG returns multimodal image content block!)
    const pngArtifactCall = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.GetBugArtifact,
      arguments: { bugId, artifactId: 'shot_1' },
    });
    expect(pngArtifactCall.body.result?.isError).toBeFalsy();
    const imageBlock = pngArtifactCall.body.result?.content?.find((c) => c.type === 'image');
    expect(imageBlock).toBeDefined();
    expect(imageBlock?.mimeType).toBe('image/png');
    expect(Buffer.from(imageBlock?.data ?? '', 'base64').equals(VALID_PNG_BYTES)).toBe(true);

    // Also JSON artifact returns bounded text
    const jsonArtifactCall = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.GetBugArtifact,
      arguments: { bugId, artifactId: 'logs_1' },
    });
    expect(jsonArtifactCall.body.result?.content?.[0]?.text).toContain('"panic"');

    // 5. get_wasm_diagnostics
    const wasmCall = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.GetWasmDiagnostics,
      arguments: { bugId },
    });
    const wasmPayload = JSON.parse(wasmCall.body.result?.content?.[0]?.text ?? '{}') as {
      memoryPressure: string;
      panicCount: number;
      panics: Array<{ module: string }>;
    };
    expect(wasmPayload.memoryPressure).toBe('critical');
    expect(wasmPayload.panicCount).toBe(2);
    expect(wasmPayload.panics[0]?.module).toBe('cad_kernel.wasm');

    // RBAC check: Read-only key MUST be rejected from triage_bug & add_bug_comment
    const deniedTriage = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.TriageBug,
      arguments: { bugId, status: BugStatus.Resolved },
    });
    expect(deniedTriage.body.result?.isError).toBe(true);
    expect(deniedTriage.body.result?.content?.[0]?.text).toContain('FORBIDDEN');

    const deniedComment = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.AddBugComment,
      arguments: { bugId, body: 'Should be blocked' },
    });
    expect(deniedComment.body.result?.isError).toBe(true);
    expect(deniedComment.body.result?.content?.[0]?.text).toContain('FORBIDDEN');

    // 6. triage_bug with Triage key succeeds and writes audit log
    const triageCall = await mcpRpc(`${baseUrl}/api/v1/mcp`, triageKey, 'tools/call', {
      name: McpToolName.TriageBug,
      arguments: {
        bugId,
        status: BugStatus.InProgress,
        priority: BugPriority.P1,
        tags: ['wasm', 'oom', 'triaged'],
        assignee: 'ai-agent',
      },
    });
    expect(triageCall.body.result?.isError).toBeFalsy();
    const triaged = JSON.parse(triageCall.body.result?.content?.[0]?.text ?? '{}') as {
      bug: { status: string; priority: string; severity: string; assignee: string };
    };
    expect(triaged.bug.status).toBe(BugStatus.InProgress);
    expect(triaged.bug.priority).toBe(BugPriority.P1);
    expect(triaged.bug.severity).toBe(BugSeverity.Critical);
    expect(triaged.bug.assignee).toBe('ai-agent');

    // 7. add_bug_comment with Triage key adds Agent comment
    const commentCall = await mcpRpc(mcpUrl, triageKey, 'tools/call', {
      name: McpToolName.AddBugComment,
      arguments: { bugId, body: 'Root cause: unbounded triangle buffer allocation in mesh.rs:88' },
    });
    expect(commentCall.body.result?.isError).toBeFalsy();
    const commentPayload = JSON.parse(commentCall.body.result?.content?.[0]?.text ?? '{}') as {
      comment: BugComment;
    };
    expect(commentPayload.comment.authorType).toBe(CommentAuthorType.Agent);

    // 8. generate_widget_snippet (and cross-project check against projectB)
    const snippetCall = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.GenerateWidgetSnippet,
      arguments: { projectId: projectA.id, target: SnippetTarget.RustAndroid },
    });
    expect(snippetCall.body.result?.isError).toBeFalsy();
    expect(snippetCall.body.result?.content?.[0]?.text).toContain('BugPlatform::Android');

    const crossProjectDenied = await mcpRpc(mcpUrl, readKey, 'tools/call', {
      name: McpToolName.GenerateWidgetSnippet,
      arguments: { projectId: projectB.id, target: SnippetTarget.Web },
    });
    expect(crossProjectDenied.body.result?.isError).toBe(true);
    expect(crossProjectDenied.body.result?.content?.[0]?.text).toContain('FORBIDDEN');

    // Audit log captured triage and comment actions
    const logs = await repository.listAuditLogs(projectA.id);
    expect(logs.some((l) => l.action === 'bug.triage')).toBe(true);
    expect(logs.some((l) => l.action === 'bug.comment.add')).toBe(true);
  });

  it('serves all 3 MCP resources and supports Admin MCP Playground endpoints', async () => {
    const mcpUrl = `${baseUrl}/mcp`;

    // Resource 1: bugsmasher://projects
    const resProjects = await mcpRpc(mcpUrl, readKey, 'resources/read', {
      uri: 'bugsmasher://projects',
    });
    expect(resProjects.body.result?.contents?.[0]?.text).toContain(projectA.id);

    // Resource 2: bugsmasher://bugs/{bugId}
    const resBug = await mcpRpc(mcpUrl, readKey, 'resources/read', {
      uri: `bugsmasher://bugs/${bugId}`,
    });
    expect(resBug.body.result?.contents?.[0]?.text).toContain('Mesh tessellation OOM in WASM');

    // Resource 3: bugsmasher://bugs/{bugId}/summary
    const resSummary = await mcpRpc(mcpUrl, readKey, 'resources/read', {
      uri: `bugsmasher://bugs/${bugId}/summary`,
    });
    const summaryText = resSummary.body.result?.contents?.[0]?.text ?? '';
    expect(summaryText).toContain(`# Bug ${bugId}:`);
    expect(summaryText).toContain('WASM');

    // Admin MCP Playground: GET tools & POST invoke
    const toolsRes = await fetch(`${baseUrl}/api/v1/mcp-playground/tools`, {
      headers: { Cookie: admin.cookieHeader },
    });
    expect(toolsRes.status).toBe(200);
    const toolsData = (await toolsRes.json()) as { tools: Array<{ name: string }> };
    expect(toolsData.tools).toHaveLength(8);

    const invokeRes = await fetch(`${baseUrl}/api/v1/mcp-playground/invoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        toolName: McpToolName.GetWasmDiagnostics,
        arguments: { bugId },
      }),
    });
    expect(invokeRes.status).toBe(200);
    const invokeData = (await invokeRes.json()) as {
      invocation: { ok: boolean; toolName: string };
    };
    expect(invokeData.invocation.ok).toBe(true);
    expect(invokeData.invocation.toolName).toBe(McpToolName.GetWasmDiagnostics);
  });

  it('supports multi-project and global (all-projects) MCP keys with strict isolation', async () => {
    const mcpUrl = `${baseUrl}/mcp`;

    // Create a third project C and seed bugs in B and C
    const projCRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        name: 'Project Gamma',
        slug: 'project-gamma',
        platform: BugPlatform.Web,
      }),
    });
    expect(projCRes.status).toBe(201);
    const projectC = (await projCRes.json()) as ProjectWithKey;

    const ingestSimpleBug = async (key: string, title: string): Promise<string> => {
      const res = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bug-Smasher-Key': key,
        },
        body: JSON.stringify({
          title,
          description: 'multi-project test',
          priority: BugPriority.P2,
          platform: BugPlatform.Web,
          environment: { platform: BugPlatform.Web },
          artifacts: [],
        }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as IngestBugResponse).bugId;
    };

    const bugB = await ingestSimpleBug(projectB.ingestKey, 'Bug in project B');
    const bugC = await ingestSimpleBug(projectC.ingestKey, 'Bug in project C');

    // Create a multi-project key scoped to [A, B] ONLY
    const multiKeyRes = await fetch(`${baseUrl}/api/v1/mcp-keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        projectIds: [projectA.id, projectB.id],
        name: 'Multi A+B Agent',
        scopes: [McpScope.Read, McpScope.Triage],
      }),
    });
    expect(multiKeyRes.status).toBe(201);
    const multiCreated = (await multiKeyRes.json()) as {
      key: { id: string; projectId: string; projectIds: string[] | null };
      apiKey: string;
    };
    expect(multiCreated.key.projectId).toBe('multi');
    expect(multiCreated.key.projectIds).toEqual([projectA.id, projectB.id]);

    // Lists A and B, NOT C
    const multiProjs = await mcpRpc(mcpUrl, multiCreated.apiKey, 'tools/call', {
      name: McpToolName.ListProjects,
      arguments: {},
    });
    const multiProjIds = (
      JSON.parse(multiProjs.body.result?.content?.[0]?.text ?? '{}') as {
        projects: Array<{ id: string }>;
      }
    ).projects.map((p) => p.id);
    expect(multiProjIds.sort()).toEqual([projectA.id, projectB.id].sort());

    // Searches bugs across A and B, excluding C
    const multiSearch = await mcpRpc(mcpUrl, multiCreated.apiKey, 'tools/call', {
      name: McpToolName.SearchBugs,
      arguments: {},
    });
    const multiBugIds = (
      JSON.parse(multiSearch.body.result?.content?.[0]?.text ?? '{}') as {
        bugs: Array<{ id: string }>;
      }
    ).bugs.map((b) => b.id);
    expect(multiBugIds).toContain(bugId);
    expect(multiBugIds).toContain(bugB);
    expect(multiBugIds).not.toContain(bugC);

    // Denied access to project C
    const deniedC = await mcpRpc(mcpUrl, multiCreated.apiKey, 'tools/call', {
      name: McpToolName.GetBugDetails,
      arguments: { bugId: bugC },
    });
    expect(deniedC.body.result?.isError).toBe(true);
    expect(deniedC.body.result?.content?.[0]?.text).toContain('FORBIDDEN');

    // Create a global (all-projects) key with projectIds: null
    const globalKeyRes = await fetch(`${baseUrl}/api/v1/mcp-keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        projectIds: null,
        name: 'Global All-Projects Agent',
        scopes: [McpScope.Read],
      }),
    });
    expect(globalKeyRes.status).toBe(201);
    const globalCreated = (await globalKeyRes.json()) as {
      key: { id: string; projectId: string; projectIds: string[] | null };
      apiKey: string;
    };
    expect(globalCreated.key.projectId).toBe('*');
    expect(globalCreated.key.projectIds).toBeNull();

    // Lists all 3 projects and sees bugs A, B, and C
    const globalProjs = await mcpRpc(mcpUrl, globalCreated.apiKey, 'tools/call', {
      name: McpToolName.ListProjects,
      arguments: {},
    });
    const globalProjIds = (
      JSON.parse(globalProjs.body.result?.content?.[0]?.text ?? '{}') as {
        projects: Array<{ id: string }>;
      }
    ).projects.map((p) => p.id);
    expect(globalProjIds.sort()).toEqual([projectA.id, projectB.id, projectC.id].sort());

    const globalSearch = await mcpRpc(mcpUrl, globalCreated.apiKey, 'tools/call', {
      name: McpToolName.SearchBugs,
      arguments: {},
    });
    const globalBugIds = (
      JSON.parse(globalSearch.body.result?.content?.[0]?.text ?? '{}') as {
        bugs: Array<{ id: string }>;
      }
    ).bugs.map((b) => b.id);
    expect(globalBugIds).toContain(bugId);
    expect(globalBugIds).toContain(bugB);
    expect(globalBugIds).toContain(bugC);

    // Filtering /api/v1/mcp-keys?projectId=projectB returns both the multi-project and global keys
    const listForB = await fetch(`${baseUrl}/api/v1/mcp-keys?projectId=${projectB.id}`, {
      headers: { Cookie: admin.cookieHeader },
    });
    expect(listForB.status).toBe(200);
    const bKeyIds = ((await listForB.json()) as { keys: Array<{ id: string }> }).keys.map(
      (k) => k.id,
    );
    expect(bKeyIds).toContain(multiCreated.key.id);
    expect(bKeyIds).toContain(globalCreated.key.id);
  });

  it('seeds LOCAL_DEV_MCP_KEY only outside production and authenticates live /mcp calls', async () => {
    const fakeDevKey = `bsmcp_test_local_dev_${crypto.randomBytes(8).toString('hex')}`;
    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      SESSION_SECRET: 'test-prod-session-secret-0123456789abcdef',
      UPLOAD_TOKEN_SECRET: 'test-prod-upload-secret-0123456789abcdef',
      FIRESTORE_PROJECT_ID: 'bug-smasher-test-prod',
      LOCAL_DEV_MCP_KEY: fakeDevKey,
    });
    expect(prodConfig.localDevMcpKey).toBeUndefined();
    expect(await seedLocalDevMcpKey(repository, prodConfig)).toBe(false);

    const devConfig = loadConfig({
      NODE_ENV: 'development',
      LOCAL_DEV_MCP_KEY: fakeDevKey,
    });
    expect(devConfig.localDevMcpKey).toBe(fakeDevKey);
    expect(await seedLocalDevMcpKey(repository, devConfig)).toBe(true);
    // Idempotent when already seeded
    expect(await seedLocalDevMcpKey(repository, devConfig)).toBe(false);

    const mcpRes = await mcpRpc(`${baseUrl}/mcp`, fakeDevKey, 'tools/call', {
      name: McpToolName.ListProjects,
      arguments: {},
    });
    expect(mcpRes.status).toBe(200);
    const projs = (
      JSON.parse(mcpRes.body.result?.content?.[0]?.text ?? '{}') as {
        projects: Array<{ id: string }>;
      }
    ).projects.map((p) => p.id);
    expect(projs).toContain(projectA.id);
    expect(projs).toContain(projectB.id);
  });
});
