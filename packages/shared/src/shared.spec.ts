import { describe, expect, it } from 'vitest';
import {
  AdminCreateReportRequestSchema,
  AppCapability,
  AppParadigm,
  ArtifactKind,
  ArtifactMimeType,
  BUG_PRIORITY_META,
  BUG_PRIORITY_ORDER,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  canAccessProject,
  canMcpKeyAccessProject,
  CanvasContextKind,
  CaptureTargetKind,
  deriveLegacyMcpProjectId,
  FEATURE_PRIORITY_META,
  FinalizeBugRequestSchema,
  getBugPriorityMeta,
  getPermissionsForRole,
  getPriorityMeta,
  hasPermission,
  IngestBugRequestSchema,
  IngestBugResponseSchema,
  MAX_ARTIFACT_BYTES,
  MAX_BUG_TOTAL_BYTES,
  McpProjectScopeMode,
  McpScope,
  Permission,
  PriorityShape,
  priorityToSeverity,
  ProjectTargetsSchema,
  redactHeaders,
  redactPii,
  redactUrl,
  ReportSource,
  ReportTargetSchema,
  ReportType,
  resolveBugPriority,
  resolveMcpKeyProjectIds,
  resolveReportSource,
  resolveReportType,
  sanitizeAttributes,
  severityToPriority,
  UserRole,
  validateMagicBytes,
} from './index.js';

describe('@bug-smasher/shared enums', () => {
  it('exposes expected enum values', () => {
    expect(BugPlatform.Web).toBe('web');
    expect(BugPlatform.Wasm).toBe('wasm');
    expect(BugSeverity.Critical).toBe('critical');
    expect(BugStatus.Open).toBe('open');
    expect(ArtifactKind.Screenshot).toBe('screenshot');
    expect(CaptureTargetKind.MarqueeGroup).toBe('marquee_group');
    expect(McpScope.Admin).toBe('admin');
    expect(ArtifactMimeType.MiniDump).toBe('application/x-dmp');
  });
});

describe('@bug-smasher/shared schemas', () => {
  const validSha = 'a'.repeat(64);

  it('validates a well-formed IngestBugRequest', () => {
    const result = IngestBugRequestSchema.safeParse({
      title: 'Canvas freezes after resize',
      description: 'WebGPU swapchain failed to recreate.',
      severity: BugSeverity.High,
      platform: BugPlatform.Wasm,
      environment: {
        platform: BugPlatform.Wasm,
        viewportWidth: 1920,
        viewportHeight: 1080,
      },
      artifacts: [
        {
          artifactId: 'art-1',
          kind: ArtifactKind.Screenshot,
          filename: 'screenshot.png',
          mimeType: ArtifactMimeType.Png,
          sizeBytes: 1024,
          sha256: validSha,
        },
      ],
      tags: ['webgpu', 'resize'],
    });
    expect(result.success).toBe(true);
  });

  it('rejects path traversal in artifact filenames', () => {
    const result = IngestBugRequestSchema.safeParse({
      title: 'Bad filename',
      description: 'Attempted traversal',
      severity: BugSeverity.Low,
      platform: BugPlatform.Web,
      environment: { platform: BugPlatform.Web },
      artifacts: [
        {
          artifactId: 'art-1',
          kind: ArtifactKind.AppLogs,
          filename: '../../etc/passwd',
          mimeType: ArtifactMimeType.TextPlain,
          sizeBytes: 128,
          sha256: validSha,
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rejects requests exceeding MAX_BUG_TOTAL_BYTES', () => {
    const result = IngestBugRequestSchema.safeParse({
      title: 'Oversized bug',
      description: 'Too many large artifacts',
      severity: BugSeverity.Medium,
      platform: BugPlatform.Windows,
      environment: { platform: BugPlatform.Windows },
      artifacts: [
        {
          artifactId: 'a1',
          kind: ArtifactKind.MiniDump,
          filename: 'dump1.dmp',
          mimeType: ArtifactMimeType.MiniDump,
          sizeBytes: MAX_ARTIFACT_BYTES,
          sha256: validSha,
        },
        {
          artifactId: 'a2',
          kind: ArtifactKind.MiniDump,
          filename: 'dump2.dmp',
          mimeType: ArtifactMimeType.MiniDump,
          sizeBytes: MAX_ARTIFACT_BYTES,
          sha256: validSha,
        },
        {
          artifactId: 'a3',
          kind: ArtifactKind.MiniDump,
          filename: 'dump3.dmp',
          mimeType: ArtifactMimeType.MiniDump,
          sizeBytes: MAX_BUG_TOTAL_BYTES - 2 * MAX_ARTIFACT_BYTES + 1,
          sha256: validSha,
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('validates IngestBugResponse and FinalizeBugRequest', () => {
    const resp = IngestBugResponseSchema.safeParse({
      bugId: 'bug_123',
      status: BugStatus.Open,
      uploadGrants: [
        {
          artifactId: 'art-1',
          uploadUrl: 'https://storage.googleapis.com/bucket/path',
          gcsPath: 'projects/p1/bugs/bug_123/art-1.png',
          expiresAt: '2026-12-23T22:00:00Z',
        },
      ],
      createdAt: '2026-12-23T21:50:00Z',
    });
    expect(resp.success).toBe(true);

    const fin = FinalizeBugRequestSchema.safeParse({
      bugId: 'bug_123',
      uploadedArtifactIds: ['art-1'],
    });
    expect(fin.success).toBe(true);
  });
});

describe('@bug-smasher/shared redaction', () => {
  it('redacts Bearer tokens, JWTs, emails, and credit cards', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const input = `Auth Bearer secret_tok_123 for alice@example.com with jwt ${jwt} and card 4111-1111-1111-1111 (id 1700000000123)`;
    const out = redactPii(input);
    expect(out).not.toContain('secret_tok_123');
    expect(out).not.toContain('alice@example.com');
    expect(out).not.toContain(jwt);
    expect(out).not.toContain('4111-1111-1111-1111');
    expect(out).toContain('1700000000123');
  });

  it('redacts sensitive HTTP headers case-insensitively', () => {
    const redacted = redactHeaders({
      Authorization: 'Bearer abcdef',
      Cookie: 'session=xyz',
      'Set-Cookie': 'session=xyz; HttpOnly',
      'X-Api-Key': 'key-123',
      'X-Bug-Smasher-Key': 'bsk-999',
      'X-Custom-User': 'bob@example.com',
      'Content-Type': 'application/json',
    });
    expect(redacted['Authorization']).toBe('[REDACTED]');
    expect(redacted['Cookie']).toBe('[REDACTED]');
    expect(redacted['Set-Cookie']).toBe('[REDACTED]');
    expect(redacted['X-Api-Key']).toBe('[REDACTED]');
    expect(redacted['X-Bug-Smasher-Key']).toBe('[REDACTED]');
    expect(redacted['X-Custom-User']).toBe('[REDACTED]');
    expect(redacted['Content-Type']).toBe('application/json');
  });

  it('redacts sensitive URL query parameters and userinfo', () => {
    const url =
      'https://admin:superpass@api.example.com/v1/bugs?token=abc&key=123&secret=s&password=p&code=c&auth=a&session=ses&page=2';
    const out = redactUrl(url);
    expect(out).toContain('page=2');
    expect(out).not.toContain('superpass');
    expect(out).not.toContain('token=abc');
    expect(out).not.toContain('key=123');
    expect(out).not.toContain('secret=s');
    expect(out).not.toContain('password=p');
    expect(out).not.toContain('code=c');
    expect(out).not.toContain('auth=a');
    expect(out).not.toContain('session=ses');

    const rel = redactUrl('/callback?code=oauth123&state=ok');
    expect(rel).toBe('/callback?code=%5BREDACTED%5D&state=ok');
  });

  it('sanitizes attribute maps', () => {
    const out = sanitizeAttributes({
      token: 'raw-token',
      userEmail: 'user@example.com',
      retryCount: 3,
      enabled: true,
    });
    expect(out['token']).toBe('[REDACTED]');
    expect(out['userEmail']).toBe('[REDACTED]');
    expect(out['retryCount']).toBe(3);
    expect(out['enabled']).toBe(true);
  });
});

describe('@bug-smasher/shared magic bytes', () => {
  it('accepts valid PNG, JPEG, WebP, GZIP, MDMP, JSON, and UTF-8 text', () => {
    expect(
      validateMagicBytes(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
        ArtifactMimeType.Png,
      ),
    ).toBe(true);
    expect(
      validateMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), ArtifactMimeType.Jpeg),
    ).toBe(true);
    expect(
      validateMagicBytes(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
        ArtifactMimeType.Webp,
      ),
    ).toBe(true);
    expect(validateMagicBytes(new Uint8Array([0x1f, 0x8b, 0x08]), ArtifactMimeType.Gzip)).toBe(
      true,
    );
    expect(
      validateMagicBytes(new Uint8Array([0x4d, 0x44, 0x4d, 0x50, 0x93]), ArtifactMimeType.MiniDump),
    ).toBe(true);
    expect(validateMagicBytes(new TextEncoder().encode('{"ok":true}'), ArtifactMimeType.Json)).toBe(
      true,
    );
    expect(
      validateMagicBytes(new TextEncoder().encode('hello log line\n'), ArtifactMimeType.TextPlain),
    ).toBe(true);
  });

  it('rejects spoofed images and executable binaries (ELF / MZ / Mach-O)', () => {
    const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
    const mz = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const macho = new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01]);

    expect(validateMagicBytes(elf, ArtifactMimeType.Png)).toBe(false);
    expect(validateMagicBytes(mz, ArtifactMimeType.Png)).toBe(false);
    expect(validateMagicBytes(elf, ArtifactMimeType.TextPlain)).toBe(false);
    expect(validateMagicBytes(mz, ArtifactMimeType.TextPlain)).toBe(false);
    expect(validateMagicBytes(macho, ArtifactMimeType.TextPlain)).toBe(false);
    expect(validateMagicBytes(mz, ArtifactMimeType.Json)).toBe(false);
    expect(
      validateMagicBytes(new TextEncoder().encode('{invalid json'), ArtifactMimeType.Json),
    ).toBe(false);
    expect(validateMagicBytes(new Uint8Array([0xff, 0xfe, 0x00]), ArtifactMimeType.TextPlain)).toBe(
      false,
    );
  });
});

describe('@bug-smasher/shared RBAC matrix & project scoping', () => {
  it('maps exact permissions for Admin, Triager, and Viewer roles', () => {
    expect(getPermissionsForRole(UserRole.Admin)).toContain(Permission.UsersManage);
    expect(getPermissionsForRole(UserRole.Admin)).toContain(Permission.McpKeysWrite);

    expect(hasPermission(UserRole.Triager, Permission.BugsTriage)).toBe(true);
    expect(hasPermission(UserRole.Triager, Permission.BugsComment)).toBe(true);
    expect(hasPermission(UserRole.Triager, Permission.McpPlaygroundInvoke)).toBe(true);
    expect(hasPermission(UserRole.Triager, Permission.ProjectsWrite)).toBe(false);
    expect(hasPermission(UserRole.Triager, Permission.UsersManage)).toBe(false);

    expect(hasPermission(UserRole.Viewer, Permission.BugsRead)).toBe(true);
    expect(hasPermission(UserRole.Viewer, Permission.BugsCreate)).toBe(true);
    expect(hasPermission(UserRole.Viewer, Permission.ProjectsRead)).toBe(true);
    expect(hasPermission(UserRole.Viewer, Permission.BugsTriage)).toBe(false);
    expect(hasPermission(UserRole.Viewer, Permission.BugsComment)).toBe(false);
    expect(hasPermission(UserRole.Viewer, Permission.UsersRead)).toBe(false);
  });

  it('defines ReportType, ReportSource, feature priority metadata, and AdminCreateReportRequestSchema', () => {
    expect(resolveReportType(undefined)).toBe(ReportType.Bug);
    expect(resolveReportType(ReportType.Feature)).toBe(ReportType.Feature);
    expect(resolveReportSource(undefined)).toBe(ReportSource.Widget);
    expect(resolveReportSource(ReportSource.AdminApp)).toBe(ReportSource.AdminApp);

    expect(getPriorityMeta(BugPriority.P1, ReportType.Bug).label).toBe('Critical');
    expect(getPriorityMeta(BugPriority.P1, ReportType.Feature).label).toBe('Must-Have');
    expect(FEATURE_PRIORITY_META[BugPriority.P5].label).toBe('Idea');

    const parsed = AdminCreateReportRequestSchema.safeParse({
      projectId: 'proj_demo',
      reportType: ReportType.Feature,
      title: 'Add keyboard shortcut cheatsheet',
      description: 'Show shortcuts in settings.',
      priority: BugPriority.P2,
      tags: ['ux'],
      artifacts: [],
    });
    expect(parsed.success).toBe(true);
  });

  it('evaluates project scope access cleanly', () => {
    expect(canAccessProject(null, 'proj_any')).toBe(true);
    expect(canAccessProject(['proj_a', 'proj_b'], 'proj_a')).toBe(true);
    expect(canAccessProject(['proj_a', 'proj_b'], 'proj_c')).toBe(false);
    expect(canAccessProject([], 'proj_a')).toBe(false);
  });

  it('resolves legacy, single-project, multi-project, and global MCP key scopes', () => {
    expect(McpProjectScopeMode.AllProjects).toBe('all_projects');
    expect(McpProjectScopeMode.SelectedProjects).toBe('selected_projects');

    // Legacy wildcard & single-project records without projectIds
    expect(resolveMcpKeyProjectIds({ projectId: '*' })).toBeNull();
    expect(resolveMcpKeyProjectIds({ projectId: 'proj_a' })).toEqual(['proj_a']);
    expect(canMcpKeyAccessProject({ projectId: '*' }, 'proj_x')).toBe(true);
    expect(canMcpKeyAccessProject({ projectId: 'proj_a' }, 'proj_a')).toBe(true);
    expect(canMcpKeyAccessProject({ projectId: 'proj_a' }, 'proj_b')).toBe(false);

    // Explicit global & multi-project records
    expect(resolveMcpKeyProjectIds({ projectId: '*', projectIds: null })).toBeNull();
    expect(
      resolveMcpKeyProjectIds({ projectId: 'multi', projectIds: ['proj_a', 'proj_b', 'proj_a'] }),
    ).toEqual(['proj_a', 'proj_b']);
    expect(
      canMcpKeyAccessProject({ projectId: 'multi', projectIds: ['proj_a', 'proj_b'] }, 'proj_b'),
    ).toBe(true);
    expect(
      canMcpKeyAccessProject({ projectId: 'multi', projectIds: ['proj_a', 'proj_b'] }, 'proj_c'),
    ).toBe(false);

    // Legacy projectId derivation
    expect(deriveLegacyMcpProjectId(null)).toBe('*');
    expect(deriveLegacyMcpProjectId(['proj_a'])).toBe('proj_a');
    expect(deriveLegacyMcpProjectId(['proj_a', 'proj_b'])).toBe('multi');
  });
});

describe('@bug-smasher/shared P1–P5 priorities and host capabilities', () => {
  it('defines distinct shapes, explanations, and bidirectional severity mapping for P1..P5', () => {
    expect(BUG_PRIORITY_ORDER).toEqual([
      BugPriority.P1,
      BugPriority.P2,
      BugPriority.P3,
      BugPriority.P4,
      BugPriority.P5,
    ]);

    const shapes = new Set(BUG_PRIORITY_ORDER.map((p) => BUG_PRIORITY_META[p].shape));
    expect(shapes.size).toBe(5);
    expect(getBugPriorityMeta(BugPriority.P1).shape).toBe(PriorityShape.Octagon);
    expect(getBugPriorityMeta(BugPriority.P5).description.length).toBeGreaterThan(10);

    expect(priorityToSeverity(BugPriority.P1)).toBe(BugSeverity.Critical);
    expect(priorityToSeverity(BugPriority.P2)).toBe(BugSeverity.High);
    expect(priorityToSeverity(BugPriority.P3)).toBe(BugSeverity.Medium);
    expect(priorityToSeverity(BugPriority.P4)).toBe(BugSeverity.Low);
    expect(priorityToSeverity(BugPriority.P5)).toBe(BugSeverity.Low);

    expect(severityToPriority(BugSeverity.Critical)).toBe(BugPriority.P1);
    expect(severityToPriority(BugSeverity.High)).toBe(BugPriority.P2);
    expect(severityToPriority(BugSeverity.Medium)).toBe(BugPriority.P3);
    expect(severityToPriority(BugSeverity.Low)).toBe(BugPriority.P4);

    expect(resolveBugPriority(BugPriority.P5, BugSeverity.Low)).toBe(BugPriority.P5);
    expect(resolveBugPriority(undefined, BugSeverity.High)).toBe(BugPriority.P2);
    expect(resolveBugPriority(undefined, undefined)).toBe(BugPriority.P3);
  });

  it('accepts priority-only ingest requests with hostProfile, computedStyles, and canvasContext', () => {
    const valid = IngestBugRequestSchema.safeParse({
      title: 'WebGL viewport clipped',
      description: 'Canvas clipped at 1280px width.',
      priority: BugPriority.P2,
      platform: BugPlatform.Wasm,
      environment: {
        platform: BugPlatform.Wasm,
        hostProfile: {
          platform: BugPlatform.Wasm,
          paradigm: AppParadigm.WebCanvas3dWasm,
          capabilities: [
            AppCapability.DomInspection,
            AppCapability.ComputedCss,
            AppCapability.WebGl,
            AppCapability.WasmRuntime,
          ],
          canvases: [
            {
              contextType: CanvasContextKind.WebGl2,
              width: 1280,
              height: 720,
              selector: 'canvas#sim',
              hasObjectProvider: true,
            },
          ],
          touchFriendly: false,
          summary: 'Web · WebGL2 3D + WASM + HUD',
        },
      },
      captureTarget: {
        kind: CaptureTargetKind.DomElement,
        objects: [
          {
            id: 'dom:canvas#sim',
            kind: CaptureTargetKind.DomElement,
            label: 'sim',
            selector: 'canvas#sim',
            tagName: 'canvas',
            attributes: { id: 'sim' },
            computedStyles: { display: 'block', position: 'relative' },
            canvasContext: {
              contextType: CanvasContextKind.WebGl2,
              width: 1280,
              height: 720,
              hasObjectProvider: true,
            },
          },
        ],
      },
      artifacts: [],
    });
    expect(valid.success).toBe(true);
  });

  it('rejects ingest requests missing both priority and severity', () => {
    const invalid = IngestBugRequestSchema.safeParse({
      title: 'Missing priority',
      description: 'Neither priority nor severity sent',
      platform: BugPlatform.Web,
      environment: { platform: BugPlatform.Web },
      artifacts: [],
    });
    expect(invalid.success).toBe(false);
  });

  it('validates ProjectTargetsSchema and reportTarget on ingest/admin report schemas', () => {
    const parsedTargets = ProjectTargetsSchema.parse([
      ' Admin App ',
      'Bug Smasher Widget',
      'Backend API',
    ]);
    expect(parsedTargets).toEqual(['Admin App', 'Bug Smasher Widget', 'Backend API']);

    expect(ProjectTargetsSchema.safeParse(['Admin App', 'Admin App']).success).toBe(false);
    expect(
      ProjectTargetsSchema.safeParse(Array.from({ length: 21 }, (_, idx) => `Target ${idx}`))
        .success,
    ).toBe(false);
    expect(ReportTargetSchema.safeParse('x'.repeat(65)).success).toBe(false);
    expect(ReportTargetSchema.parse('  Bug Smasher Widget  ')).toBe('Bug Smasher Widget');

    const adminParsed = AdminCreateReportRequestSchema.parse({
      projectId: 'proj_1',
      title: 'Widget layout issue',
      reportTarget: '  Bug Smasher Widget  ',
    });
    expect(adminParsed.reportTarget).toBe('Bug Smasher Widget');

    const ingestParsed = IngestBugRequestSchema.parse({
      title: 'Widget capture issue',
      description: 'Details',
      priority: BugPriority.P2,
      platform: BugPlatform.Web,
      reportTarget: 'Admin App',
      environment: { platform: BugPlatform.Web },
      artifacts: [],
    });
    expect(ingestParsed.reportTarget).toBe('Admin App');
  });
});
