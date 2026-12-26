import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  ArtifactMimeType,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  CommentAuthorType,
  McpScope,
  ReportSource,
  ReportTargetSchema,
  ReportType,
  UserRole,
  canAccessProject,
  resolveBugPriority,
  resolveReportSource,
  resolveReportType,
  type BugReport,
  type McpToolInvocationResult,
} from '@bug-smasher/shared';
import { AppError, AppErrorCode, SnippetTarget, type AuthenticatedUser } from '../domain/ports.js';
import { BugService, hasRequiredMcpScope, type AuditActor } from '../application/bug-service.js';

const MAX_TEXT_ARTIFACT_CHARS = 64 * 1024;
const IMAGE_MIME_TYPES = new Set<ArtifactMimeType>([
  ArtifactMimeType.Png,
  ArtifactMimeType.Jpeg,
  ArtifactMimeType.Webp,
]);

export enum McpToolName {
  ListProjects = 'list_projects',
  SearchBugs = 'search_bugs',
  GetBugDetails = 'get_bug_details',
  GetBugArtifact = 'get_bug_artifact',
  GetWasmDiagnostics = 'get_wasm_diagnostics',
  TriageBug = 'triage_bug',
  AddBugComment = 'add_bug_comment',
  GenerateWidgetSnippet = 'generate_widget_snippet',
}

export interface McpToolMetadata {
  name: McpToolName;
  description: string;
  requiredScope: McpScope;
  parameters: Record<string, string>;
}

export const MCP_TOOL_CATALOG: readonly McpToolMetadata[] = [
  {
    name: McpToolName.ListProjects,
    description: 'List Bug Smasher projects accessible to this API key.',
    requiredScope: McpScope.Read,
    parameters: {},
  },
  {
    name: McpToolName.SearchBugs,
    description:
      'Search and filter bug/feature reports by projectId, reportType (bug|feature), reportSource (widget|admin_app|native_sdk|api), platform, status, priority (p1..p5), severity, hasWasmError, or text query.',
    requiredScope: McpScope.Read,
    parameters: {
      projectId: 'string (optional)',
      reportType: 'ReportType enum: bug | feature (optional)',
      reportSource: 'ReportSource enum: widget | admin_app | native_sdk | api (optional)',
      reportTarget: 'string (optional)',
      platform: 'BugPlatform enum (optional)',
      status: 'BugStatus enum (optional)',
      priority: 'BugPriority enum p1..p5 (optional)',
      severity: 'BugSeverity enum (optional)',
      hasWasmError: 'boolean (optional)',
      query: 'string (optional)',
      limit: 'integer 1..100 (optional)',
    },
  },
  {
    name: McpToolName.GetBugDetails,
    description:
      'Fetch full bug details including captureTarget, wasmDiagnostics, artifact inventory, and appLogs/networkLogs summary.',
    requiredScope: McpScope.Read,
    parameters: { bugId: 'string (required)' },
  },
  {
    name: McpToolName.GetBugArtifact,
    description:
      'Retrieve a verified bug artifact. Returns multimodal image content (base64) for PNG/JPEG/WebP screenshots or bounded text/JSON for logs.',
    requiredScope: McpScope.Read,
    parameters: {
      bugId: 'string (required)',
      artifactId: 'string (required)',
    },
  },
  {
    name: McpToolName.GetWasmDiagnostics,
    description:
      'Inspect focused WebAssembly module diagnostics, memory pressure, panics, and customState for a bug report.',
    requiredScope: McpScope.Read,
    parameters: { bugId: 'string (required)' },
  },
  {
    name: McpToolName.TriageBug,
    description:
      'Update bug status, priority (p1..p5), severity, tags, or assignee with full audit logging.',
    requiredScope: McpScope.Triage,
    parameters: {
      bugId: 'string (required)',
      status: 'BugStatus enum (optional)',
      priority: 'BugPriority enum p1..p5 (optional)',
      severity: 'BugSeverity enum (optional)',
      tags: 'string[] (optional)',
      assignee: 'string | null (optional)',
    },
  },
  {
    name: McpToolName.AddBugComment,
    description: 'Add an agent triage or root-cause analysis comment to a bug report.',
    requiredScope: McpScope.Triage,
    parameters: {
      bugId: 'string (required)',
      body: 'string (required)',
    },
  },
  {
    name: McpToolName.GenerateWidgetSnippet,
    description:
      'Generate a copy-paste integration snippet for Web/Angular, WASM, Rust/egui Windows, or Rust/egui Android.',
    requiredScope: McpScope.Read,
    parameters: {
      projectId: 'string (required)',
      target: 'SnippetTarget enum: web | wasm | rust-windows | rust-android',
    },
  },
];

export interface McpPrincipal {
  keyId: string;
  keyName: string;
  projectIds: string[] | null; // null for all projects, or explicit allowed project IDs
  scopes: McpScope[];
  actorType: CommentAuthorType;
}

const SearchBugsArgsSchema = z.object({
  projectId: z.string().min(1).max(128).optional(),
  reportType: z.enum(ReportType).optional(),
  reportSource: z.enum(ReportSource).optional(),
  reportTarget: ReportTargetSchema.optional(),
  platform: z.enum(BugPlatform).optional(),
  status: z.enum(BugStatus).optional(),
  priority: z.enum(BugPriority).optional(),
  severity: z.enum(BugSeverity).optional(),
  hasWasmError: z.boolean().optional(),
  query: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const BugIdArgsSchema = z.object({
  bugId: z.string().min(1).max(128),
});

const GetBugArtifactArgsSchema = z.object({
  bugId: z.string().min(1).max(128),
  artifactId: z.string().min(1).max(128),
});

const TriageBugArgsSchema = z.object({
  bugId: z.string().min(1).max(128),
  status: z.enum(BugStatus).optional(),
  priority: z.enum(BugPriority).optional(),
  severity: z.enum(BugSeverity).optional(),
  tags: z.array(z.string().min(1).max(64)).max(32).optional(),
  assignee: z.string().max(128).nullable().optional(),
});

const AddBugCommentArgsSchema = z.object({
  bugId: z.string().min(1).max(128),
  body: z.string().min(1).max(16384),
});

const GenerateSnippetArgsSchema = z.object({
  projectId: z.string().min(1).max(128),
  target: z.enum(SnippetTarget),
});

function assertScope(principal: McpPrincipal, required: McpScope, actionName: string): void {
  if (!hasRequiredMcpScope(principal.scopes, required)) {
    throw new AppError(
      403,
      AppErrorCode.Forbidden,
      `Insufficient MCP scope for "${actionName}": requires "${required}"`,
    );
  }
}

function assertProjectAccess(principal: McpPrincipal, projectId: string): void {
  if (!canAccessProject(principal.projectIds, projectId)) {
    const scopeDesc =
      principal.projectIds === null ? 'all projects' : principal.projectIds.join(', ');
    throw new AppError(
      403,
      AppErrorCode.Forbidden,
      `MCP key is scoped to [${scopeDesc}] and cannot access "${projectId}"`,
    );
  }
}

function toActor(principal: McpPrincipal): AuditActor {
  return {
    id: principal.keyId,
    name: principal.keyName,
    type: principal.actorType,
  };
}

function formatErrorResult(err: unknown): CallToolResult {
  if (err instanceof AppError) {
    return {
      isError: true,
      content: [{ type: 'text', text: `${err.code}: ${err.message}` }],
    };
  }
  if (err instanceof z.ZodError) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `BAD_REQUEST: ${err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
        },
      ],
    };
  }
  return {
    isError: true,
    content: [{ type: 'text', text: 'INTERNAL_ERROR: Tool execution failed' }],
  };
}

function buildBugMarkdownSummary(bug: BugReport, logCount: number, netCount: number): string {
  const lines = [
    `# Bug ${bug.id}: ${bug.title}`,
    `- **Project**: ${bug.projectId}${bug.reportTarget ? ` | **Target**: ${bug.reportTarget}` : ''}`,
    `- **Status**: ${bug.status} | **Priority**: ${resolveBugPriority(bug.priority, bug.severity).toUpperCase()} | **Severity**: ${bug.severity} | **Platform**: ${bug.platform}`,
    `- **Created**: ${bug.createdAt} | **Comments**: ${bug.commentCount}`,
    `- **Artifacts**: ${bug.artifacts.length} (${bug.artifacts.filter((a) => a.verified).length} verified)`,
    `- **Telemetry**: ${logCount} app logs, ${netCount} network requests`,
  ];
  if (bug.wasmDiagnostics) {
    lines.push(
      `- **WASM**: ${bug.wasmDiagnostics.modules.length} modules, ${bug.wasmDiagnostics.totalMemoryBytes} bytes total, ${bug.wasmDiagnostics.panicCount} panics`,
    );
  }
  lines.push('', '## Description', bug.description || '(empty)');
  return lines.join('\n');
}

async function executeTool(
  bugService: BugService,
  apiBaseUrl: string,
  principal: McpPrincipal,
  toolName: McpToolName,
  rawArgs: unknown,
): Promise<CallToolResult> {
  try {
    switch (toolName) {
      case McpToolName.ListProjects: {
        assertScope(principal, McpScope.Read, toolName);
        const all = await bugService.listProjects();
        const visible = all.filter((project) => canAccessProject(principal.projectIds, project.id));
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ projects: visible }, null, 2),
            },
          ],
        };
      }

      case McpToolName.SearchBugs: {
        assertScope(principal, McpScope.Read, toolName);
        const args = SearchBugsArgsSchema.parse(rawArgs ?? {});
        if (args.projectId) {
          assertProjectAccess(principal, args.projectId);
        }
        const effectiveProjectId =
          args.projectId ??
          (principal.projectIds?.length === 1 ? principal.projectIds[0] : undefined);
        const effectiveProjectIds =
          !args.projectId && principal.projectIds && principal.projectIds.length > 1
            ? principal.projectIds
            : undefined;
        const bugs = await bugService.searchBugs({
          projectId: effectiveProjectId,
          projectIds: effectiveProjectIds,
          platform: args.platform,
          status: args.status,
          priority: args.priority,
          reportType: args.reportType,
          reportSource: args.reportSource,
          reportTarget: args.reportTarget,
          severity: args.severity,
          hasWasmError: args.hasWasmError,
          query: args.query,
          limit: args.limit ?? 25,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  count: bugs.length,
                  bugs: bugs.map((b) => ({
                    id: b.id,
                    projectId: b.projectId,
                    reportType: resolveReportType(b.reportType),
                    reportSource: resolveReportSource(b.reportSource),
                    ...(b.reportTarget ? { reportTarget: b.reportTarget } : {}),
                    title: b.title,
                    status: b.status,
                    priority: resolveBugPriority(b.priority, b.severity),
                    severity: b.severity,
                    platform: b.platform,
                    tags: b.tags,
                    assignee: b.assignee,
                    hasWasmError: Boolean(
                      b.wasmDiagnostics &&
                      (b.wasmDiagnostics.panicCount > 0 ||
                        b.wasmDiagnostics.modules.some((m) => Boolean(m.lastPanicMessage))),
                    ),
                    artifactCount: b.artifacts.length,
                    createdAt: b.createdAt,
                  })),
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case McpToolName.GetBugDetails: {
        assertScope(principal, McpScope.Read, toolName);
        const { bugId } = BugIdArgsSchema.parse(rawArgs);
        const bug = await bugService.getBug(bugId);
        assertProjectAccess(principal, bug.projectId);
        const telemetry = await bugService.getBugTelemetry(bugId);
        const comments = await bugService.listComments(bugId);
        const errorLogs = telemetry.appLogs.filter(
          (l) => l.level === 'error' || l.level === 'fatal',
        );
        const failedRequests = telemetry.networkLogs.filter(
          (n) => n.status >= 400 || n.status === 0 || Boolean(n.errorMessage),
        );

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  bug,
                  comments,
                  telemetrySummary: {
                    appLogCount: telemetry.appLogs.length,
                    errorLogCount: errorLogs.length,
                    recentAppLogs: telemetry.appLogs.slice(-20),
                    networkLogCount: telemetry.networkLogs.length,
                    failedNetworkCount: failedRequests.length,
                    recentNetworkLogs: telemetry.networkLogs.slice(-20),
                  },
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case McpToolName.GetBugArtifact: {
        assertScope(principal, McpScope.Read, toolName);
        const { bugId, artifactId } = GetBugArtifactArgsSchema.parse(rawArgs);
        const { bug, artifact, bytes } = await bugService.getVerifiedArtifact(bugId, artifactId);
        assertProjectAccess(principal, bug.projectId);

        if (IMAGE_MIME_TYPES.has(artifact.mimeType)) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  artifactId: artifact.artifactId,
                  kind: artifact.kind,
                  filename: artifact.filename,
                  mimeType: artifact.mimeType,
                  sizeBytes: bytes.byteLength,
                }),
              },
              {
                type: 'image',
                data: Buffer.from(bytes).toString('base64'),
                mimeType: artifact.mimeType,
              },
            ],
          };
        }

        if (
          artifact.mimeType === ArtifactMimeType.Json ||
          artifact.mimeType === ArtifactMimeType.TextPlain
        ) {
          const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          const truncated = decoded.length > MAX_TEXT_ARTIFACT_CHARS;
          const bounded = truncated
            ? `${decoded.slice(0, MAX_TEXT_ARTIFACT_CHARS)}\n...[TRUNCATED]`
            : decoded;
          return {
            content: [
              {
                type: 'text',
                text: bounded,
              },
            ],
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  artifactId: artifact.artifactId,
                  kind: artifact.kind,
                  filename: artifact.filename,
                  mimeType: artifact.mimeType,
                  sizeBytes: bytes.byteLength,
                  sha256: artifact.sha256,
                  note: 'Binary artifact returned as metadata summary; download via authenticated REST API.',
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case McpToolName.GetWasmDiagnostics: {
        assertScope(principal, McpScope.Read, toolName);
        const { bugId } = BugIdArgsSchema.parse(rawArgs);
        const bug = await bugService.getBug(bugId);
        assertProjectAccess(principal, bug.projectId);

        if (!bug.wasmDiagnostics) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  bugId: bug.id,
                  hasWasmDiagnostics: false,
                  message: 'No WASM diagnostics attached to this bug report.',
                }),
              },
            ],
          };
        }

        const totalMb = Number((bug.wasmDiagnostics.totalMemoryBytes / (1024 * 1024)).toFixed(2));
        const memoryPressure = totalMb >= 512 ? 'critical' : totalMb >= 256 ? 'elevated' : 'normal';
        const panics = bug.wasmDiagnostics.modules
          .filter((mod) => Boolean(mod.lastPanicMessage))
          .map((mod) => ({
            module: mod.name,
            version: mod.version,
            message: mod.lastPanicMessage,
            location: mod.lastPanicLocation,
          }));

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  bugId: bug.id,
                  hasWasmDiagnostics: true,
                  capturedAt: bug.wasmDiagnostics.capturedAt,
                  totalMemoryBytes: bug.wasmDiagnostics.totalMemoryBytes,
                  totalMemoryMb: totalMb,
                  memoryPressure,
                  panicCount: bug.wasmDiagnostics.panicCount,
                  panics,
                  modules: bug.wasmDiagnostics.modules,
                  customState: bug.wasmDiagnostics.customState ?? {},
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case McpToolName.TriageBug: {
        assertScope(principal, McpScope.Triage, toolName);
        const args = TriageBugArgsSchema.parse(rawArgs);
        const existing = await bugService.getBug(args.bugId);
        assertProjectAccess(principal, existing.projectId);
        const updated = await bugService.updateBug(
          args.bugId,
          {
            status: args.status,
            priority: args.priority,
            severity: args.severity,
            tags: args.tags,
            assignee: args.assignee,
          },
          toActor(principal),
        );
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ bug: updated }, null, 2),
            },
          ],
        };
      }

      case McpToolName.AddBugComment: {
        assertScope(principal, McpScope.Triage, toolName);
        const args = AddBugCommentArgsSchema.parse(rawArgs);
        const existing = await bugService.getBug(args.bugId);
        assertProjectAccess(principal, existing.projectId);
        const comment = await bugService.addComment(args.bugId, args.body, {
          id: principal.keyId,
          name: principal.keyName,
          type: CommentAuthorType.Agent,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ comment }, null, 2),
            },
          ],
        };
      }

      case McpToolName.GenerateWidgetSnippet: {
        assertScope(principal, McpScope.Read, toolName);
        const args = GenerateSnippetArgsSchema.parse(rawArgs);
        assertProjectAccess(principal, args.projectId);
        const snippet = await bugService.getProjectSnippet(args.projectId, args.target, apiBaseUrl);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(snippet, null, 2),
            },
          ],
        };
      }

      default: {
        const exhaustive: never = toolName;
        return exhaustive;
      }
    }
  } catch (err) {
    return formatErrorResult(err);
  }
}

export function createBugSmasherMcpServer(
  bugService: BugService,
  apiBaseUrl: string,
  principal: McpPrincipal,
): McpServer {
  const server = new McpServer({
    name: 'bug-smasher-mcp',
    version: '0.1.0',
  });

  server.registerTool(
    McpToolName.ListProjects,
    {
      description: 'List Bug Smasher projects accessible to this API key.',
    },
    async () => executeTool(bugService, apiBaseUrl, principal, McpToolName.ListProjects, {}),
  );

  server.registerTool(
    McpToolName.SearchBugs,
    {
      description:
        'Search bug reports by projectId, platform, status, severity, hasWasmError, or query.',
      inputSchema: SearchBugsArgsSchema.shape,
    },
    async (args) => executeTool(bugService, apiBaseUrl, principal, McpToolName.SearchBugs, args),
  );

  server.registerTool(
    McpToolName.GetBugDetails,
    {
      description:
        'Get full bug details including captureTarget, wasmDiagnostics, artifact inventory, and appLogs/networkLogs summary.',
      inputSchema: BugIdArgsSchema.shape,
    },
    async (args) => executeTool(bugService, apiBaseUrl, principal, McpToolName.GetBugDetails, args),
  );

  server.registerTool(
    McpToolName.GetBugArtifact,
    {
      description:
        'Fetch a verified bug artifact (returns multimodal image content for screenshots or bounded text/JSON for logs).',
      inputSchema: GetBugArtifactArgsSchema.shape,
    },
    async (args) =>
      executeTool(bugService, apiBaseUrl, principal, McpToolName.GetBugArtifact, args),
  );

  server.registerTool(
    McpToolName.GetWasmDiagnostics,
    {
      description:
        'Inspect focused WASM module list, memory pressure, panic info, and customState for a bug report.',
      inputSchema: BugIdArgsSchema.shape,
    },
    async (args) =>
      executeTool(bugService, apiBaseUrl, principal, McpToolName.GetWasmDiagnostics, args),
  );

  server.registerTool(
    McpToolName.TriageBug,
    {
      description: 'Update bug status, severity, tags, or assignee with audit logging.',
      inputSchema: TriageBugArgsSchema.shape,
    },
    async (args) => executeTool(bugService, apiBaseUrl, principal, McpToolName.TriageBug, args),
  );

  server.registerTool(
    McpToolName.AddBugComment,
    {
      description: 'Add an Agent comment to a bug report.',
      inputSchema: AddBugCommentArgsSchema.shape,
    },
    async (args) => executeTool(bugService, apiBaseUrl, principal, McpToolName.AddBugComment, args),
  );

  server.registerTool(
    McpToolName.GenerateWidgetSnippet,
    {
      description: 'Generate a copy-paste Web/Angular, WASM, or Rust/egui widget snippet.',
      inputSchema: GenerateSnippetArgsSchema.shape,
    },
    async (args) =>
      executeTool(bugService, apiBaseUrl, principal, McpToolName.GenerateWidgetSnippet, args),
  );

  // Resource 1: bugsmasher://projects
  server.registerResource(
    'projects',
    'bugsmasher://projects',
    {
      title: 'Bug Smasher Projects',
      description: 'JSON catalog of Bug Smasher projects accessible to this key.',
      mimeType: 'application/json',
    },
    async (uri) => {
      assertScope(principal, McpScope.Read, 'resource:projects');
      const all = await bugService.listProjects();
      const visible = all.filter((project) => canAccessProject(principal.projectIds, project.id));
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify({ projects: visible }, null, 2),
          },
        ],
      };
    },
  );

  // Resource 2: bugsmasher://bugs/{bugId}
  server.registerResource(
    'bug-detail',
    new ResourceTemplate('bugsmasher://bugs/{bugId}', {
      list: async () => {
        if (!hasRequiredMcpScope(principal.scopes, McpScope.Read)) {
          return { resources: [] };
        }
        const bugs = await bugService.searchBugs({
          projectId: principal.projectIds?.length === 1 ? principal.projectIds[0] : undefined,
          projectIds:
            principal.projectIds && principal.projectIds.length > 1
              ? principal.projectIds
              : undefined,
          limit: 50,
        });
        return {
          resources: bugs.map((b) => ({
            uri: `bugsmasher://bugs/${b.id}`,
            name: `${b.id}: ${b.title}`,
            mimeType: 'application/json',
          })),
        };
      },
    }),
    {
      title: 'Bug Report Details',
      description: 'Full JSON bug report and telemetry summary.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      assertScope(principal, McpScope.Read, 'resource:bug-detail');
      const bugId = String(variables['bugId'] ?? '');
      const bug = await bugService.getBug(bugId);
      assertProjectAccess(principal, bug.projectId);
      const telemetry = await bugService.getBugTelemetry(bugId);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify({ bug, telemetry }, null, 2),
          },
        ],
      };
    },
  );

  // Resource 3: bugsmasher://bugs/{bugId}/summary
  server.registerResource(
    'bug-summary',
    new ResourceTemplate('bugsmasher://bugs/{bugId}/summary', {
      list: undefined,
    }),
    {
      title: 'Bug Report Summary',
      description: 'Concise Markdown summary of a bug report.',
      mimeType: 'text/markdown',
    },
    async (uri, variables) => {
      assertScope(principal, McpScope.Read, 'resource:bug-summary');
      const bugId = String(variables['bugId'] ?? '');
      const bug = await bugService.getBug(bugId);
      assertProjectAccess(principal, bug.projectId);
      const telemetry = await bugService.getBugTelemetry(bugId);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: buildBugMarkdownSummary(
              bug,
              telemetry.appLogs.length,
              telemetry.networkLogs.length,
            ),
          },
        ],
      };
    },
  );

  return server;
}

export async function handleMcpHttpRequest(params: {
  bugService: BugService;
  apiBaseUrl: string;
  principal: McpPrincipal;
  req: IncomingMessage;
  res: ServerResponse;
  parsedBody?: unknown;
}): Promise<void> {
  const mcpServer = createBugSmasherMcpServer(
    params.bugService,
    params.apiBaseUrl,
    params.principal,
  );
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await mcpServer.connect(transport);
    await transport.handleRequest(params.req, params.res, params.parsedBody);
  } finally {
    await transport.close();
    await mcpServer.close();
  }
}

export interface AdminMcpInvokeResult {
  invocation: McpToolInvocationResult;
  result: CallToolResult;
}

const TOOL_NAME_SET = new Set<string>(Object.values(McpToolName));

export async function invokeMcpToolForAdmin(
  bugService: BugService,
  apiBaseUrl: string,
  user: AuthenticatedUser,
  toolName: string,
  args: unknown,
): Promise<AdminMcpInvokeResult> {
  if (!TOOL_NAME_SET.has(toolName)) {
    throw new AppError(400, AppErrorCode.BadRequest, `Unknown MCP tool "${toolName}"`);
  }

  const typedName = toolName as McpToolName;
  const scopes: McpScope[] =
    user.role === UserRole.Admin ? [McpScope.Admin] : [McpScope.Read, McpScope.Triage];
  const principal: McpPrincipal = {
    keyId: `admin:${user.uid}`,
    keyName: user.displayName || user.email,
    projectIds: user.projectIds,
    scopes,
    actorType: CommentAuthorType.User,
  };

  if (
    user.projectIds !== null &&
    args &&
    typeof args === 'object' &&
    'projectId' in args &&
    typeof (args as Record<string, unknown>)['projectId'] === 'string' &&
    !user.projectIds.includes((args as Record<string, string>)['projectId'] ?? '')
  ) {
    throw new AppError(403, AppErrorCode.Forbidden, 'Access denied for this project.');
  }

  const startedAt = Date.now();
  const result = await executeTool(bugService, apiBaseUrl, principal, typedName, args);
  const durationMs = Math.max(0, Date.now() - startedAt);
  const ok = !result.isError;

  const firstText = result.content.find((item) => item.type === 'text');
  const rawSummary =
    firstText && firstText.type === 'text' ? firstText.text : JSON.stringify(result.content);
  const outputSummary = rawSummary.slice(0, 8192);

  return {
    invocation: {
      toolName: typedName,
      ok,
      durationMs,
      outputSummary,
      ...(ok ? {} : { errorCode: 'TOOL_ERROR' }),
    },
    result,
  };
}
