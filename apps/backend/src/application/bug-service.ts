import crypto from 'node:crypto';
import {
  AdminCreateReportRequestSchema,
  ArtifactKind,
  ArtifactMimeType,
  BugStatus,
  CommentAuthorType,
  FinalizeBugRequestSchema,
  IngestBugRequestSchema,
  MAX_ARTIFACT_BYTES,
  McpScope,
  ProjectTargetsSchema,
  ReportSource,
  ReportType,
  WidgetConfigSchema,
  WidgetCorner,
  WidgetTheme,
  deriveLegacyMcpProjectId,
  priorityToSeverity,
  redactHeaders,
  redactPii,
  redactUrl,
  resolveBugPriority,
  resolveMcpKeyProjectIds,
  sanitizeAttributes,
  severityToPriority,
  validateMagicBytes,
  type AppLogEntry,
  type ArtifactRef,
  type ArtifactUploadGrant,
  type BugComment,
  type BugReport,
  type CaptureTarget,
  type FinalizeBugRequest,
  type IngestBugRequest,
  type IngestBugResponse,
  type McpKeySummary,
  type NetworkLogEntry,
  type Project,
  type ProjectWithKey,
  type WasmDiagnosticsSummary,
  type WidgetConfig,
} from '@bug-smasher/shared';
import {
  AppError,
  AppErrorCode,
  SnippetTarget,
  type ArtifactScannerPort,
  type ArtifactStoragePort,
  type BugRepositoryPort,
  type BugSearchFilter,
  type BugTelemetry,
  type CreatedMcpKey,
  type CreateMcpKeyInput,
  type CreateProjectInput,
  type StoredMcpKey,
  type StoredProject,
  type UpdateBugInput,
  type UpdateProjectInput,
} from '../domain/ports.js';
import {
  generateSecureToken,
  sha256Hex,
  timingSafeStringEqual,
} from '../security/cookies-and-csrf.js';
import { generateWidgetSnippet, type GeneratedSnippet } from './snippet-generator.js';

const INGEST_KEY_PREFIX = 'bs_ing_';
const MCP_KEY_PREFIX = 'bsmcp_';
const MAGIC_BYTE_READ_LIMIT = 512;

export interface AuditActor {
  id: string;
  name: string;
  type: CommentAuthorType;
}

const DEFAULT_WIDGET_CONFIG: WidgetConfig = {
  corner: WidgetCorner.BottomRight,
  theme: WidgetTheme.Dark,
  hotkey: 'Ctrl+Shift+B',
  captureConsole: true,
  captureNetwork: true,
  captureWasm: true,
  maxLogEntries: 500,
  maxNetworkEntries: 200,
  allowedOrigins: [],
};

function toPublicProject(stored: StoredProject): Project {
  const { ingestKeyHash: _hash, ...project } = stored;
  return project;
}

function toPublicMcpKey(stored: StoredMcpKey): McpKeySummary {
  const { keyHash: _hash, ...summary } = stored;
  return {
    ...summary,
    projectIds: resolveMcpKeyProjectIds(stored),
  };
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `project-${crypto.randomBytes(3).toString('hex')}`;
}

function normalizeContentType(raw: string | undefined): string {
  if (!raw) {
    return '';
  }
  return raw.split(';')[0]?.trim().toLowerCase() ?? '';
}

function sanitizeAppLogs(logs: AppLogEntry[] | undefined): AppLogEntry[] {
  if (!logs || logs.length === 0) {
    return [];
  }
  return logs.map((entry) => ({
    ...entry,
    message: redactPii(entry.message),
    ...(entry.stack ? { stack: redactPii(entry.stack) } : {}),
    ...(entry.attributes ? { attributes: sanitizeAttributes(entry.attributes) } : {}),
  }));
}

function sanitizeNetworkLogs(logs: NetworkLogEntry[] | undefined): NetworkLogEntry[] {
  if (!logs || logs.length === 0) {
    return [];
  }
  return logs.map((entry) => ({
    ...entry,
    url: redactUrl(entry.url),
    ...(entry.requestHeaders ? { requestHeaders: redactHeaders(entry.requestHeaders) } : {}),
    ...(entry.responseHeaders ? { responseHeaders: redactHeaders(entry.responseHeaders) } : {}),
    ...(entry.errorMessage ? { errorMessage: redactPii(entry.errorMessage) } : {}),
  }));
}

function normalizeBugReport(bug: BugReport): BugReport {
  return {
    ...bug,
    priority: resolveBugPriority(bug.priority, bug.severity),
  };
}

function sanitizeCaptureTarget(target: CaptureTarget | undefined): CaptureTarget | undefined {
  if (!target) {
    return undefined;
  }
  return {
    ...target,
    ...(target.note ? { note: redactPii(target.note) } : {}),
    objects: target.objects.map((obj) => {
      const sanitizedAttrs: Record<string, string> = {};
      for (const [key, value] of Object.entries(obj.attributes)) {
        const cleaned = sanitizeAttributes({ [key]: value })[key];
        sanitizedAttrs[key] = typeof cleaned === 'string' ? cleaned : String(cleaned ?? '');
      }
      let sanitizedStyles: Record<string, string> | undefined;
      if (obj.computedStyles) {
        sanitizedStyles = {};
        for (const [key, value] of Object.entries(obj.computedStyles)) {
          const cleaned = sanitizeAttributes({ [key]: value })[key];
          if (typeof cleaned === 'string' && cleaned.length > 0) {
            sanitizedStyles[key.slice(0, 64)] = cleaned.slice(0, 256);
          }
        }
        if (Object.keys(sanitizedStyles).length === 0) {
          sanitizedStyles = undefined;
        }
      }
      return {
        ...obj,
        ...(obj.label ? { label: redactPii(obj.label) } : {}),
        attributes: sanitizedAttrs,
        ...(sanitizedStyles ? { computedStyles: sanitizedStyles } : {}),
      };
    }),
  };
}

function sanitizeWasmDiagnostics(
  diag: WasmDiagnosticsSummary | undefined,
): WasmDiagnosticsSummary | undefined {
  if (!diag) {
    return undefined;
  }
  return {
    ...diag,
    modules: diag.modules.map((mod) => ({
      ...mod,
      ...(mod.lastPanicMessage ? { lastPanicMessage: redactPii(mod.lastPanicMessage) } : {}),
    })),
    ...(diag.customState ? { customState: sanitizeAttributes(diag.customState) } : {}),
  };
}

function validateReportTarget(project: Project, rawTarget: string | undefined): string | undefined {
  if (rawTarget === undefined) {
    return undefined;
  }
  const trimmed = rawTarget.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (project.targets && project.targets.length > 0 && !project.targets.includes(trimmed)) {
    throw new AppError(
      400,
      AppErrorCode.BadRequest,
      `Invalid reportTarget "${trimmed}" for project "${project.name}". Allowed targets: ${project.targets.join(', ')}`,
    );
  }
  return trimmed;
}

export class BugService {
  private readonly repo: BugRepositoryPort;
  private readonly storage: ArtifactStoragePort;
  private readonly artifactScanner?: ArtifactScannerPort;

  public constructor(
    repo: BugRepositoryPort,
    storage: ArtifactStoragePort,
    artifactScanner?: ArtifactScannerPort,
  ) {
    this.repo = repo;
    this.storage = storage;
    this.artifactScanner = artifactScanner;
  }

  public async createProject(
    input: CreateProjectInput,
    actor: AuditActor,
  ): Promise<ProjectWithKey> {
    const slug = input.slug ? slugify(input.slug) : slugify(input.name);
    const existingSlug = await this.repo.getProjectBySlug(slug);
    if (existingSlug) {
      throw new AppError(409, AppErrorCode.Conflict, `Project slug "${slug}" already exists`);
    }

    const widgetConfig = WidgetConfigSchema.parse({
      ...DEFAULT_WIDGET_CONFIG,
      ...(input.widgetConfig ?? {}),
    });
    const targets =
      input.targets !== undefined ? ProjectTargetsSchema.parse(input.targets) : undefined;

    const now = new Date().toISOString();
    const ingestKey = `${INGEST_KEY_PREFIX}${generateSecureToken(24)}`;
    const stored: StoredProject = {
      id: `proj_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      name: input.name.trim(),
      slug,
      platform: input.platform,
      createdAt: now,
      updatedAt: now,
      widgetConfig,
      ingestKeyPrefix: ingestKey.slice(0, 14),
      ingestKeyHash: sha256Hex(ingestKey),
      ...(targets !== undefined ? { targets } : {}),
    };

    const saved = await this.repo.createProject(stored);
    await this.recordAudit({
      projectId: saved.id,
      actor,
      action: 'project.create',
      resourceType: 'project',
      resourceId: saved.id,
      metadata: { slug: saved.slug, platform: saved.platform },
    });

    return {
      ...toPublicProject(saved),
      ingestKey,
    };
  }

  public async listProjects(): Promise<Project[]> {
    const projects = await this.repo.listProjects();
    return projects.map(toPublicProject);
  }

  public async getProject(id: string): Promise<Project> {
    const found = await this.repo.getProjectById(id);
    if (!found) {
      throw new AppError(404, AppErrorCode.NotFound, 'Project not found');
    }
    return toPublicProject(found);
  }

  public async updateProject(
    id: string,
    input: UpdateProjectInput,
    actor: AuditActor,
  ): Promise<Project> {
    const existing = await this.repo.getProjectById(id);
    if (!existing) {
      throw new AppError(404, AppErrorCode.NotFound, 'Project not found');
    }

    const nextWidgetConfig = input.widgetConfig
      ? WidgetConfigSchema.parse({ ...existing.widgetConfig, ...input.widgetConfig })
      : existing.widgetConfig;
    const nextTargets =
      input.targets !== undefined ? ProjectTargetsSchema.parse(input.targets) : undefined;

    const updated = await this.repo.updateProject(id, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.platform !== undefined ? { platform: input.platform } : {}),
      ...(nextTargets !== undefined ? { targets: nextTargets } : {}),
      widgetConfig: nextWidgetConfig,
      updatedAt: new Date().toISOString(),
    });

    if (!updated) {
      throw new AppError(404, AppErrorCode.NotFound, 'Project not found');
    }

    await this.recordAudit({
      projectId: id,
      actor,
      action: 'project.update',
      resourceType: 'project',
      resourceId: id,
    });

    return toPublicProject(updated);
  }

  public async rotateProjectIngestKey(id: string, actor: AuditActor): Promise<ProjectWithKey> {
    const existing = await this.repo.getProjectById(id);
    if (!existing) {
      throw new AppError(404, AppErrorCode.NotFound, 'Project not found');
    }

    const ingestKey = `${INGEST_KEY_PREFIX}${generateSecureToken(24)}`;
    const updated = await this.repo.updateProject(id, {
      ingestKeyPrefix: ingestKey.slice(0, 14),
      ingestKeyHash: sha256Hex(ingestKey),
      updatedAt: new Date().toISOString(),
    });

    if (!updated) {
      throw new AppError(404, AppErrorCode.NotFound, 'Project not found');
    }

    await this.recordAudit({
      projectId: id,
      actor,
      action: 'project.rotate_ingest_key',
      resourceType: 'project',
      resourceId: id,
      metadata: { ingestKeyPrefix: updated.ingestKeyPrefix },
    });

    return {
      ...toPublicProject(updated),
      ingestKey,
    };
  }

  public async getProjectSnippet(
    id: string,
    target: SnippetTarget,
    apiBaseUrl: string,
  ): Promise<GeneratedSnippet> {
    const project = await this.getProject(id);
    return generateWidgetSnippet(project, target, apiBaseUrl);
  }

  public async getAllowedIngestOrigins(): Promise<Set<string>> {
    const projects = await this.repo.listProjects();
    const origins = new Set<string>();
    for (const project of projects) {
      for (const origin of project.widgetConfig.allowedOrigins) {
        origins.add(origin);
      }
    }
    return origins;
  }

  public async authenticateIngestKey(rawKey: string | undefined): Promise<Project> {
    if (!rawKey || rawKey.trim().length < 16) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Missing or invalid ingest key');
    }
    const keyHash = sha256Hex(rawKey.trim());
    const stored = await this.repo.getProjectByIngestKeyHash(keyHash);
    if (!stored || !timingSafeStringEqual(stored.ingestKeyHash, keyHash)) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid ingest key');
    }
    return toPublicProject(stored);
  }

  public async ingestBug(
    project: Project,
    rawBody: unknown,
    baseUrl: string,
    dashboardBaseUrl?: string,
  ): Promise<IngestBugResponse> {
    const parsed: IngestBugRequest = IngestBugRequestSchema.parse(rawBody);

    if (parsed.projectId && parsed.projectId !== project.id) {
      throw new AppError(
        403,
        AppErrorCode.Forbidden,
        'Ingest key does not belong to the requested projectId',
      );
    }

    const reportTarget = validateReportTarget(project, parsed.reportTarget);

    const now = new Date().toISOString();
    const bugId = `bug_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const seenArtifactIds = new Set<string>();
    const uploadGrants: ArtifactUploadGrant[] = [];
    const artifactRefs: ArtifactRef[] = [];

    for (const item of parsed.artifacts) {
      if (seenArtifactIds.has(item.artifactId)) {
        throw new AppError(
          400,
          AppErrorCode.BadRequest,
          `Duplicate artifactId "${item.artifactId}" in manifest`,
        );
      }
      seenArtifactIds.add(item.artifactId);

      const grant = await this.storage.createUploadGrant({
        projectId: project.id,
        bugId,
        artifactId: item.artifactId,
        filename: item.filename,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        baseUrl,
      });

      uploadGrants.push(grant);
      artifactRefs.push({
        ...item,
        gcsPath: grant.gcsPath,
        verified: false,
      });
    }

    const sanitizedEnv = {
      ...parsed.environment,
      ...(parsed.environment.url ? { url: redactUrl(parsed.environment.url) } : {}),
    };

    const priority = resolveBugPriority(parsed.priority, parsed.severity);
    const severity = parsed.severity ?? priorityToSeverity(priority);
    const reportType = parsed.reportType ?? ReportType.Bug;
    const reportSource = parsed.reportSource ?? ReportSource.Widget;
    const isFeature = reportType === ReportType.Feature;

    const bug: BugReport = {
      id: bugId,
      projectId: project.id,
      reportType,
      reportSource,
      ...(reportTarget ? { reportTarget } : {}),
      title: parsed.title.trim(),
      description: parsed.description,
      severity,
      priority,
      status: BugStatus.Open,
      platform: parsed.platform,
      environment: sanitizedEnv,
      captureTarget: sanitizeCaptureTarget(parsed.captureTarget),
      wasmDiagnostics: isFeature ? undefined : sanitizeWasmDiagnostics(parsed.wasmDiagnostics),
      artifacts: artifactRefs,
      tags: parsed.tags ?? [],
      reporterEmail: parsed.reporterEmail,
      createdAt: now,
      updatedAt: now,
      commentCount: 0,
    };

    await this.repo.createBug(bug);

    const appLogs = isFeature ? [] : sanitizeAppLogs(parsed.appLogs);
    const networkLogs = isFeature ? [] : sanitizeNetworkLogs(parsed.networkLogs);
    await this.repo.saveBugTelemetry({
      bugId,
      projectId: project.id,
      appLogs,
      networkLogs,
      updatedAt: now,
    });

    const resolvedDashboardBase = (dashboardBaseUrl || baseUrl).replace(/\/+$/, '');

    return {
      bugId,
      status: bug.status,
      uploadGrants,
      createdAt: now,
      dashboardUrl: `${resolvedDashboardBase}/bugs/${encodeURIComponent(bugId)}`,
    };
  }

  public async createAdminReport(
    project: Project,
    rawBody: unknown,
    actor: AuditActor,
    reporterEmail: string | undefined,
    baseUrl: string,
    dashboardBaseUrl?: string,
  ): Promise<IngestBugResponse> {
    const parsed = AdminCreateReportRequestSchema.parse(rawBody);
    const reportTarget = validateReportTarget(project, parsed.reportTarget);
    const now = new Date().toISOString();
    const bugId = `bug_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const seenArtifactIds = new Set<string>();
    const uploadGrants: ArtifactUploadGrant[] = [];
    const artifactRefs: ArtifactRef[] = [];

    for (const item of parsed.artifacts) {
      if (seenArtifactIds.has(item.artifactId)) {
        throw new AppError(
          400,
          AppErrorCode.BadRequest,
          `Duplicate artifactId "${item.artifactId}" in manifest`,
        );
      }
      seenArtifactIds.add(item.artifactId);

      const grant = await this.storage.createUploadGrant({
        projectId: project.id,
        bugId,
        artifactId: item.artifactId,
        filename: item.filename,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        baseUrl,
      });

      uploadGrants.push(grant);
      artifactRefs.push({
        ...item,
        kind: item.kind === ArtifactKind.Screenshot ? ArtifactKind.Custom : item.kind,
        gcsPath: grant.gcsPath,
        verified: false,
      });
    }

    const platform = parsed.platform ?? project.platform;
    const priority = parsed.priority;
    const severity = priorityToSeverity(priority);

    const bug: BugReport = {
      id: bugId,
      projectId: project.id,
      reportType: parsed.reportType,
      reportSource: ReportSource.AdminApp,
      ...(reportTarget ? { reportTarget } : {}),
      title: parsed.title,
      description: parsed.description,
      severity,
      priority,
      status: BugStatus.Open,
      platform,
      environment: {
        platform,
        appVersion: 'admin-dashboard',
      },
      artifacts: artifactRefs,
      tags: parsed.tags ?? [],
      reporterEmail,
      createdAt: now,
      updatedAt: now,
      ...(parsed.artifacts.length === 0 ? { finalizedAt: now } : {}),
      commentCount: 0,
    };

    await this.repo.createBug(bug);
    await this.repo.saveBugTelemetry({
      bugId,
      projectId: project.id,
      appLogs: [],
      networkLogs: [],
      updatedAt: now,
    });
    await this.recordAudit({
      projectId: project.id,
      actor,
      action: 'bug.create_ad_hoc',
      resourceType: 'bug',
      resourceId: bugId,
      metadata: {
        reportType: parsed.reportType,
        reportSource: ReportSource.AdminApp,
        priority,
        artifactCount: parsed.artifacts.length,
      },
    });

    const resolvedDashboardBase = (dashboardBaseUrl || baseUrl).replace(/\/+$/, '');
    return {
      bugId,
      status: bug.status,
      uploadGrants,
      createdAt: now,
      dashboardUrl: `${resolvedDashboardBase}/bugs/${encodeURIComponent(bugId)}`,
    };
  }

  public async handleLocalArtifactUpload(
    token: string,
    body: Uint8Array,
    contentTypeHeader: string | undefined,
  ): Promise<{ artifactId: string; sizeBytes: number }> {
    if (!this.storage.verifyUploadToken) {
      throw new AppError(
        404,
        AppErrorCode.NotFound,
        'Direct local upload endpoint is not enabled for this storage backend',
      );
    }

    const payload = this.storage.verifyUploadToken(token);
    if (!payload) {
      throw new AppError(403, AppErrorCode.Forbidden, 'Invalid or expired upload token');
    }

    const actualType = normalizeContentType(contentTypeHeader);
    if (actualType !== payload.mimeType) {
      throw new AppError(
        400,
        AppErrorCode.BadRequest,
        `Content-Type mismatch: expected ${payload.mimeType}`,
      );
    }

    if (body.byteLength > MAX_ARTIFACT_BYTES) {
      throw new AppError(413, AppErrorCode.PayloadTooLarge, 'Artifact exceeds maximum size limit');
    }

    if (body.byteLength !== payload.sizeBytes) {
      throw new AppError(
        400,
        AppErrorCode.BadRequest,
        `Content-Length mismatch: expected ${payload.sizeBytes} bytes, received ${body.byteLength}`,
      );
    }

    const actualSha256 = sha256Hex(body);
    if (!timingSafeStringEqual(actualSha256, payload.sha256.toLowerCase())) {
      throw new AppError(400, AppErrorCode.BadRequest, 'Artifact SHA-256 digest mismatch');
    }

    await this.storage.writeObject(payload.gcsPath, body, payload.mimeType);
    return {
      artifactId: payload.artifactId,
      sizeBytes: body.byteLength,
    };
  }

  public async finalizeBug(project: Project, bugId: string, rawBody: unknown): Promise<BugReport> {
    const parsed: FinalizeBugRequest = FinalizeBugRequestSchema.parse(rawBody);
    if (parsed.bugId !== bugId) {
      throw new AppError(400, AppErrorCode.BadRequest, 'bugId in body does not match route param');
    }

    const bug = await this.repo.getBugById(bugId);
    if (!bug) {
      throw new AppError(404, AppErrorCode.NotFound, 'Bug report not found');
    }
    if (bug.projectId !== project.id) {
      throw new AppError(403, AppErrorCode.Forbidden, 'Bug does not belong to this project');
    }

    const uploadedIdSet = new Set(parsed.uploadedArtifactIds);
    const now = new Date().toISOString();
    const updatedArtifacts: ArtifactRef[] = [];

    for (const artifact of bug.artifacts) {
      if (!uploadedIdSet.has(artifact.artifactId)) {
        updatedArtifacts.push(artifact);
        continue;
      }

      const needsFullRead =
        artifact.mimeType === ArtifactMimeType.Json ||
        artifact.mimeType === ArtifactMimeType.TextPlain;

      const bytesToValidate = needsFullRead
        ? await this.storage.readObject(artifact.gcsPath)
        : await this.storage.readFirstBytes(artifact.gcsPath, MAGIC_BYTE_READ_LIMIT);

      if (!bytesToValidate || bytesToValidate.byteLength === 0) {
        throw new AppError(
          400,
          AppErrorCode.BadRequest,
          `Artifact "${artifact.artifactId}" was not found in storage`,
        );
      }

      const validMagic = validateMagicBytes(bytesToValidate, artifact.mimeType);
      if (!validMagic) {
        // Reject and immediately delete spoofed/mismatched files from storage!
        await this.storage.deleteObject(artifact.gcsPath);
        await this.recordAudit({
          projectId: project.id,
          actor: {
            id: `ingest:${project.id}`,
            name: 'Ingest Verification',
            type: CommentAuthorType.System,
          },
          action: 'artifact.magic_bytes_rejected',
          resourceType: 'artifact',
          resourceId: artifact.artifactId,
          metadata: { bugId, declaredMimeType: artifact.mimeType },
        });
        throw new AppError(
          400,
          AppErrorCode.BadRequest,
          `Artifact "${artifact.artifactId}" failed magic-byte validation for ${artifact.mimeType} and has been deleted`,
        );
      }

      if (this.artifactScanner) {
        const fullBytes = needsFullRead
          ? bytesToValidate
          : await this.storage.readObject(artifact.gcsPath);
        if (!fullBytes || fullBytes.byteLength === 0) {
          throw new AppError(
            400,
            AppErrorCode.BadRequest,
            `Artifact "${artifact.artifactId}" was not found in storage`,
          );
        }
        const scanResult = await this.artifactScanner.scan({
          projectId: project.id,
          bugId,
          artifactId: artifact.artifactId,
          mimeType: artifact.mimeType,
          data: fullBytes,
        });
        if (!scanResult.safe) {
          await this.storage.deleteObject(artifact.gcsPath);
          await this.recordAudit({
            projectId: project.id,
            actor: {
              id: `ingest:${project.id}`,
              name: 'Artifact Malware Scanner',
              type: CommentAuthorType.System,
            },
            action: 'artifact.malware_scan_rejected',
            resourceType: 'artifact',
            resourceId: artifact.artifactId,
            metadata: {
              bugId,
              declaredMimeType: artifact.mimeType,
              ...(scanResult.engine ? { engine: scanResult.engine } : {}),
              ...(scanResult.reason ? { reason: scanResult.reason.slice(0, 240) } : {}),
            },
          });
          throw new AppError(
            400,
            AppErrorCode.BadRequest,
            `Artifact "${artifact.artifactId}" failed malware scanning and has been deleted`,
          );
        }
      }

      updatedArtifacts.push({
        ...artifact,
        verified: true,
        uploadedAt: now,
      });
    }

    // Verify all requested uploadedArtifactIds actually exist in the bug's manifest
    const knownArtifactIds = new Set(bug.artifacts.map((a) => a.artifactId));
    for (const id of uploadedIdSet) {
      if (!knownArtifactIds.has(id)) {
        throw new AppError(
          400,
          AppErrorCode.BadRequest,
          `Unknown artifactId "${id}" for bug ${bugId}`,
        );
      }
    }

    const finalized = await this.repo.updateBugArtifacts(bugId, updatedArtifacts, now, now);
    if (!finalized) {
      throw new AppError(404, AppErrorCode.NotFound, 'Bug report not found');
    }

    await this.recordAudit({
      projectId: project.id,
      actor: {
        id: `ingest:${project.id}`,
        name: 'Ingest Finalizer',
        type: CommentAuthorType.System,
      },
      action: 'bug.finalize',
      resourceType: 'bug',
      resourceId: bugId,
      metadata: { verifiedArtifactCount: updatedArtifacts.filter((a) => a.verified).length },
    });

    return finalized;
  }

  public async searchBugs(filter: BugSearchFilter): Promise<BugReport[]> {
    const bugs = await this.repo.searchBugs(filter);
    return bugs.map(normalizeBugReport);
  }

  public async getBug(bugId: string): Promise<BugReport> {
    const bug = await this.repo.getBugById(bugId);
    if (!bug) {
      throw new AppError(404, AppErrorCode.NotFound, 'Bug report not found');
    }
    return normalizeBugReport(bug);
  }

  public async getBugTelemetry(bugId: string): Promise<BugTelemetry> {
    const bug = await this.getBug(bugId);
    const telemetry = await this.repo.getBugTelemetry(bugId);
    if (!telemetry) {
      return {
        bugId: bug.id,
        projectId: bug.projectId,
        appLogs: [],
        networkLogs: [],
        updatedAt: bug.updatedAt,
      };
    }
    return telemetry;
  }

  public async updateBug(
    bugId: string,
    input: UpdateBugInput,
    actor: AuditActor,
  ): Promise<BugReport> {
    const existing = await this.getBug(bugId);
    const now = new Date().toISOString();

    const patch: Partial<
      Pick<
        BugReport,
        | 'title'
        | 'description'
        | 'status'
        | 'severity'
        | 'priority'
        | 'tags'
        | 'assignee'
        | 'updatedAt'
      >
    > = {
      updatedAt: now,
    };

    if (input.title !== undefined) {
      patch.title = input.title.trim();
    }
    if (input.description !== undefined) {
      patch.description = input.description;
    }
    if (input.status !== undefined) {
      patch.status = input.status;
    }
    if (input.priority !== undefined) {
      patch.priority = input.priority;
      patch.severity = input.severity ?? priorityToSeverity(input.priority);
    } else if (input.severity !== undefined) {
      patch.severity = input.severity;
      patch.priority = severityToPriority(input.severity);
    }
    if (input.tags !== undefined) {
      patch.tags = input.tags;
    }
    if (input.assignee !== undefined) {
      patch.assignee = input.assignee === null ? undefined : input.assignee;
    }

    const updated = await this.repo.updateBug(bugId, patch);
    if (!updated) {
      throw new AppError(404, AppErrorCode.NotFound, 'Bug report not found');
    }

    await this.recordAudit({
      projectId: existing.projectId,
      actor,
      action: 'bug.triage',
      resourceType: 'bug',
      resourceId: bugId,
      metadata: {
        status: updated.status,
        severity: updated.severity,
        priority: resolveBugPriority(updated.priority, updated.severity),
        assignee: updated.assignee ?? null,
      },
    });

    return normalizeBugReport(updated);
  }

  public async addComment(bugId: string, body: string, actor: AuditActor): Promise<BugComment> {
    const bug = await this.getBug(bugId);
    const trimmed = body.trim();
    if (!trimmed) {
      throw new AppError(400, AppErrorCode.BadRequest, 'Comment body cannot be empty');
    }

    const comment: BugComment = {
      id: `cmt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      bugId: bug.id,
      projectId: bug.projectId,
      authorId: actor.id,
      authorName: actor.name,
      authorType: actor.type,
      body: trimmed,
      createdAt: new Date().toISOString(),
    };

    const saved = await this.repo.addComment(comment);
    await this.recordAudit({
      projectId: bug.projectId,
      actor,
      action: 'bug.comment.add',
      resourceType: 'comment',
      resourceId: saved.id,
      metadata: { bugId: bug.id },
    });

    return saved;
  }

  public async listComments(bugId: string): Promise<BugComment[]> {
    await this.getBug(bugId);
    return this.repo.listComments(bugId);
  }

  public async getVerifiedArtifact(
    bugId: string,
    artifactId: string,
  ): Promise<{ bug: BugReport; artifact: ArtifactRef; bytes: Uint8Array }> {
    const bug = await this.getBug(bugId);
    const artifact = bug.artifacts.find((item) => item.artifactId === artifactId);
    if (!artifact) {
      throw new AppError(404, AppErrorCode.NotFound, 'Artifact not found');
    }
    if (!artifact.verified) {
      throw new AppError(
        403,
        AppErrorCode.Forbidden,
        'Artifact has not passed verification and cannot be served',
      );
    }

    const bytes = await this.storage.readObject(artifact.gcsPath);
    if (!bytes) {
      throw new AppError(404, AppErrorCode.NotFound, 'Artifact content not found in storage');
    }

    return { bug, artifact, bytes };
  }

  public async getMcpKey(keyId: string): Promise<McpKeySummary> {
    const found = await this.repo.getMcpKeyById(keyId);
    if (!found) {
      throw new AppError(404, AppErrorCode.NotFound, 'MCP key not found');
    }
    return toPublicMcpKey(found);
  }

  public async createMcpKey(input: CreateMcpKeyInput, actor: AuditActor): Promise<CreatedMcpKey> {
    let resolvedProjectIds: string[] | null;
    if (input.projectIds !== undefined) {
      if (input.projectIds === null) {
        resolvedProjectIds = null;
      } else {
        resolvedProjectIds = Array.from(
          new Set(input.projectIds.map((id) => id.trim()).filter((id) => id.length > 0)),
        );
        if (resolvedProjectIds.length === 0) {
          throw new AppError(
            400,
            AppErrorCode.BadRequest,
            'At least one project ID is required when scoping an MCP key',
          );
        }
        for (const projectId of resolvedProjectIds) {
          await this.getProject(projectId);
        }
      }
    } else if (input.projectId && input.projectId.trim().length > 0) {
      const cleaned = input.projectId.trim();
      if (cleaned === '*') {
        resolvedProjectIds = null;
      } else {
        await this.getProject(cleaned);
        resolvedProjectIds = [cleaned];
      }
    } else {
      throw new AppError(
        400,
        AppErrorCode.BadRequest,
        'Either projectId or projectIds must be provided',
      );
    }

    if (input.scopes.length === 0) {
      throw new AppError(400, AppErrorCode.BadRequest, 'At least one MCP scope is required');
    }

    const legacyProjectId = deriveLegacyMcpProjectId(resolvedProjectIds);
    const apiKey = `${MCP_KEY_PREFIX}${generateSecureToken(24)}`;
    const now = new Date().toISOString();
    const stored: StoredMcpKey = {
      id: `mcpk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      projectId: legacyProjectId,
      projectIds: resolvedProjectIds,
      name: input.name.trim(),
      keyPrefix: apiKey.slice(0, 14),
      scopes: Array.from(new Set(input.scopes)),
      createdBy: input.createdBy,
      createdAt: now,
      keyHash: sha256Hex(apiKey),
    };

    const saved = await this.repo.createMcpKey(stored);
    await this.recordAudit({
      projectId:
        legacyProjectId === '*' || legacyProjectId === 'multi' ? undefined : legacyProjectId,
      actor,
      action: 'mcp_key.create',
      resourceType: 'mcp_key',
      resourceId: saved.id,
      metadata: {
        keyPrefix: saved.keyPrefix,
        scopes: saved.scopes.join(','),
        projectScope: resolvedProjectIds === null ? '*' : resolvedProjectIds.join(','),
      },
    });

    return {
      key: toPublicMcpKey(saved),
      apiKey,
    };
  }

  public async listMcpKeys(projectId?: string): Promise<McpKeySummary[]> {
    const keys = await this.repo.listMcpKeys(projectId);
    return keys.map(toPublicMcpKey);
  }

  public async revokeMcpKey(keyId: string, actor: AuditActor): Promise<McpKeySummary> {
    const revoked = await this.repo.revokeMcpKey(keyId, new Date().toISOString());
    if (!revoked) {
      throw new AppError(404, AppErrorCode.NotFound, 'MCP key not found');
    }
    await this.recordAudit({
      projectId:
        revoked.projectId === '*' || revoked.projectId === 'multi' ? undefined : revoked.projectId,
      actor,
      action: 'mcp_key.revoke',
      resourceType: 'mcp_key',
      resourceId: revoked.id,
    });
    return toPublicMcpKey(revoked);
  }

  public async authenticateMcpBearer(authHeader: string | undefined): Promise<StoredMcpKey> {
    if (!authHeader) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Missing Authorization header');
    }
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const token = match?.[1]?.trim();
    if (!token || !token.startsWith(MCP_KEY_PREFIX)) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid MCP Bearer token');
    }

    const hash = sha256Hex(token);
    const stored = await this.repo.getMcpKeyByHash(hash);
    if (!stored || !timingSafeStringEqual(stored.keyHash, hash)) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid MCP API key');
    }
    if (stored.revokedAt) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'MCP API key has been revoked');
    }

    await this.repo.touchMcpKeyLastUsed(stored.id, new Date().toISOString());
    return stored;
  }

  public async listAuditLogs(projectId?: string, limit = 100) {
    return this.repo.listAuditLogs(projectId, limit);
  }

  private async recordAudit(params: {
    projectId?: string;
    actor: AuditActor;
    action: string;
    resourceType: string;
    resourceId: string;
    metadata?: Record<string, string | number | boolean | null>;
  }): Promise<void> {
    await this.repo.appendAuditLog({
      id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      projectId: params.projectId,
      actorId: params.actor.id,
      actorType: params.actor.type,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      metadata: params.metadata,
      createdAt: new Date().toISOString(),
    });
  }
}

export function hasRequiredMcpScope(
  grantedScopes: readonly McpScope[],
  requiredScope: McpScope,
): boolean {
  if (grantedScopes.includes(McpScope.Admin)) {
    return true;
  }
  if (requiredScope === McpScope.Read) {
    return grantedScopes.includes(McpScope.Read) || grantedScopes.includes(McpScope.Triage);
  }
  if (requiredScope === McpScope.Triage) {
    return grantedScopes.includes(McpScope.Triage);
  }
  return false;
}

export function sanitizeDownloadFilename(filename: string): string {
  const cleaned = filename.replace(/[/\\"\r\n\0]/g, '_').trim();
  return cleaned || 'artifact.bin';
}
