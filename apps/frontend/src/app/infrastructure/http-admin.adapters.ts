import { inject, Injectable, type Provider } from '@angular/core';
import {
  type AdminCreateReportRequest,
  type AppLogEntry,
  ArtifactKind,
  ArtifactMimeType,
  type ArtifactManifestItem,
  type BugComment,
  type BugReport,
  getPermissionsForRole,
  type IngestBugResponse,
  LogLevel,
  type McpKeySummary,
  type McpToolInvocationResult,
  type NetworkLogEntry,
  type Permission,
  type Project,
  type ProjectWithKey,
  type UserRecord,
  UserRole,
  type UserStatus,
  type WidgetConfig,
} from '@bug-smasher/shared/core';
import { sha256Hex } from '@bug-smasher/web-sdk';
import { LocalDiagnosticsService } from '../application/local-diagnostics.service';
import { SecuritySessionState } from '../application/security-session.state';
import {
  AdminAuthPort,
  AdminBugsPort,
  AdminMcpPort,
  AdminProjectsPort,
  AdminUsersPort,
} from '../domain/admin-ports';
import {
  type ApproveUserInput,
  type AuthSessionResponse,
  type BugFilterCriteria,
  type BugTelemetryBundle,
  type CreateAdHocReportInput,
  type CreatedMcpKeySecret,
  type CreateMcpKeyInput,
  type CreateProjectInput,
  FilterAllOption,
  maskEmailAddress,
  type McpPlaygroundExecution,
  type McpPlaygroundRequest,
  type PreAddUserInput,
  type UpdateBugTriageInput,
  type UpdateUserAccessInput,
  WasmFilterMode,
} from '../domain/view-models';
import {
  authenticateWithFirebaseEmail,
  authenticateWithFirebaseGoogle,
  loadFirebaseRuntimeConfig,
  signOutFirebaseClient,
} from './firebase-config';

export enum HttpMethod {
  Get = 'GET',
  Post = 'POST',
  Patch = 'PATCH',
  Put = 'PUT',
  Delete = 'DELETE',
}

const MUTATING_METHODS: ReadonlySet<HttpMethod> = new Set<HttpMethod>([
  HttpMethod.Post,
  HttpMethod.Patch,
  HttpMethod.Put,
  HttpMethod.Delete,
]);

export class AdminApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = code;
  }
}

export interface RequestJsonOptions {
  suppressUnauthorizedRedirect?: boolean;
}

@Injectable({ providedIn: 'root' })
export class AdminBffHttpClient {
  private readonly securitySession = inject(SecuritySessionState);
  private readonly localDiagnostics = inject(LocalDiagnosticsService);

  private async extractErrorDetails(
    response: Response,
    fallback: string,
  ): Promise<{ message: string; code?: string }> {
    try {
      const errPayload: unknown = await response.json();
      if (typeof errPayload === 'object' && errPayload !== null) {
        const record = errPayload as Record<string, unknown>;
        const topCode = typeof record['code'] === 'string' ? record['code'] : undefined;
        const topMessage =
          typeof record['message'] === 'string' && record['message'].trim().length > 0
            ? record['message']
            : undefined;
        if ('error' in record) {
          const innerErr = record['error'];
          if (typeof innerErr === 'string' && innerErr.trim().length > 0) {
            return { message: topMessage ?? innerErr, code: topCode };
          }
          if (typeof innerErr === 'object' && innerErr !== null) {
            const innerRecord = innerErr as Record<string, unknown>;
            const innerCode =
              typeof innerRecord['code'] === 'string' ? innerRecord['code'] : topCode;
            const innerMessage =
              typeof innerRecord['message'] === 'string' ? innerRecord['message'] : undefined;
            return { message: innerMessage ?? topMessage ?? fallback, code: innerCode };
          }
        }
        return { message: topMessage ?? fallback, code: topCode };
      }
    } catch {
      // Ignore non-JSON error body
    }
    return { message: fallback };
  }

  async requestJson<T>(
    path: string,
    method: HttpMethod,
    body?: unknown,
    options?: RequestJsonOptions,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (MUTATING_METHODS.has(method)) {
      const csrfToken = this.securitySession.getCsrfToken();
      if (csrfToken) {
        headers['X-CSRF-Token'] = csrfToken;
      }
    }

    const response = await fetch(path, {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const headerCsrf = response.headers.get('x-csrf-token');
    if (headerCsrf) {
      this.securitySession.setCsrfToken(headerCsrf);
    }

    if (response.status === 401) {
      const errorDetail = await this.extractErrorDetails(
        response,
        'Session expired or unauthorized.',
      );
      this.localDiagnostics.log(
        LogLevel.Warn,
        'http',
        `${method} ${path} -> 401: ${errorDetail.message}`,
      );
      if (!options?.suppressUnauthorizedRedirect) {
        this.securitySession.notifyUnauthorized();
      }
      throw new AdminApiError(401, errorDetail.message, errorDetail.code);
    }

    if (!response.ok) {
      const errorDetail = await this.extractErrorDetails(
        response,
        `Request failed (${response.status})`,
      );
      this.localDiagnostics.log(
        LogLevel.Error,
        'http',
        `${method} ${path} -> ${response.status}: ${errorDetail.message}`,
      );
      throw new AdminApiError(response.status, errorDetail.message, errorDetail.code);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const data: unknown = await response.json();
    if (
      typeof data === 'object' &&
      data !== null &&
      'csrfToken' in data &&
      typeof (data as Record<string, unknown>)['csrfToken'] === 'string'
    ) {
      this.securitySession.setCsrfToken((data as Record<string, string>)['csrfToken'] ?? null);
    }
    return data as T;
  }
}

interface RawSessionPayload {
  csrfToken?: string | null;
  expiresAt?: string;
  user?: {
    uid: string;
    email: string;
    displayName?: string;
    role?: UserRole;
    permissions?: Permission[];
    projectIds?: string[] | null;
    isAdmin?: boolean;
  } | null;
}

function isLocalhostRuntime(): boolean {
  if (typeof window === 'undefined' || !window.location) {
    return false;
  }
  const host = window.location.hostname;
  return host === '127.0.0.1' || host === 'localhost';
}

function normalizeSessionPayload(
  payload: RawSessionPayload,
  devModeEnabled: boolean,
): AuthSessionResponse {
  const rawUser = payload.user;
  const resolvedRole: UserRole =
    rawUser?.role ?? (rawUser?.isAdmin === false ? UserRole.Viewer : UserRole.Admin);
  return {
    authenticated: Boolean(rawUser),
    csrfToken: payload.csrfToken ?? null,
    devModeEnabled,
    user: rawUser
      ? {
          uid: rawUser.uid,
          email: rawUser.email,
          maskedEmail: maskEmailAddress(rawUser.email),
          displayName: rawUser.displayName ?? (rawUser.email.split('@')[0] || 'Admin'),
          role: resolvedRole,
          permissions: rawUser.permissions ?? getPermissionsForRole(resolvedRole),
          projectIds: rawUser.projectIds === undefined ? null : rawUser.projectIds,
          isAdmin: resolvedRole === UserRole.Admin,
        }
      : null,
  };
}

@Injectable()
export class HttpAdminAuthAdapter extends AdminAuthPort {
  private readonly http = inject(AdminBffHttpClient);
  private readonly securitySession = inject(SecuritySessionState);

  private async fetchCsrfHandshake(): Promise<{
    csrfToken: string | null;
    authenticated?: boolean;
  }> {
    const csrfRes = await this.http.requestJson<{ csrfToken: string; authenticated?: boolean }>(
      '/api/auth/csrf',
      HttpMethod.Get,
      undefined,
      { suppressUnauthorizedRedirect: true },
    );
    this.securitySession.setCsrfToken(csrfRes.csrfToken);
    return csrfRes;
  }

  private async ensureCsrfHandshake(): Promise<string | null> {
    const current = this.securitySession.getCsrfToken();
    if (current) {
      return current;
    }
    const csrfRes = await this.fetchCsrfHandshake();
    return csrfRes.csrfToken;
  }

  override async getSession(): Promise<AuthSessionResponse> {
    const fbReady = await this.isFirebaseReady();
    const devMode = !fbReady || isLocalhostRuntime();

    let csrfToken: string | null;
    let hasActiveSession: boolean | undefined;
    try {
      const handshake = await this.fetchCsrfHandshake();
      csrfToken = handshake.csrfToken;
      hasActiveSession = handshake.authenticated;
    } catch {
      csrfToken = null;
    }

    if (hasActiveSession === false) {
      return {
        authenticated: false,
        user: null,
        csrfToken,
        devModeEnabled: devMode,
      };
    }

    try {
      const me = await this.http.requestJson<RawSessionPayload>(
        '/api/auth/me',
        HttpMethod.Get,
        undefined,
        { suppressUnauthorizedRedirect: true },
      );
      return normalizeSessionPayload(me, devMode);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        return {
          authenticated: false,
          user: null,
          csrfToken,
          devModeEnabled: devMode,
        };
      }
      throw err;
    }
  }

  override async signInWithGoogle(): Promise<AuthSessionResponse> {
    await this.ensureCsrfHandshake();
    const idToken = await authenticateWithFirebaseGoogle();
    const raw = await this.http.requestJson<RawSessionPayload>(
      '/api/auth/session',
      HttpMethod.Post,
      { idToken },
    );
    return normalizeSessionPayload(raw, isLocalhostRuntime());
  }

  override async signInWithEmailPassword(
    email: string,
    password: string,
  ): Promise<AuthSessionResponse> {
    // TODO(security): Enforce MFA and leaked-password verification in Firebase Identity Platform policy.
    await this.ensureCsrfHandshake();
    const idToken = await authenticateWithFirebaseEmail(email, password);
    const raw = await this.http.requestJson<RawSessionPayload>(
      '/api/auth/session',
      HttpMethod.Post,
      { idToken },
    );
    return normalizeSessionPayload(raw, isLocalhostRuntime());
  }

  override async signInDevLocal(email: string): Promise<AuthSessionResponse> {
    await this.ensureCsrfHandshake();
    const raw = await this.http.requestJson<RawSessionPayload>(
      '/api/auth/session',
      HttpMethod.Post,
      { idToken: `dev-admin:${email.trim()}` },
    );
    return normalizeSessionPayload(raw, true);
  }

  override async signOut(): Promise<void> {
    await Promise.allSettled([
      this.http.requestJson<{ ok: boolean }>('/api/auth/session', HttpMethod.Delete, {}),
      signOutFirebaseClient(),
    ]);
  }

  override async isFirebaseReady(): Promise<boolean> {
    const cfg = await loadFirebaseRuntimeConfig();
    return cfg.configured;
  }
}

@Injectable()
export class HttpAdminBugsAdapter extends AdminBugsPort {
  private readonly http = inject(AdminBffHttpClient);

  override async listBugs(filters: BugFilterCriteria): Promise<BugReport[]> {
    const query = new URLSearchParams();
    if (filters.projectId) {
      query.set('projectId', filters.projectId);
    }
    if (filters.reportType !== FilterAllOption.All) {
      query.set('reportType', filters.reportType);
    }
    if (filters.reportSource !== FilterAllOption.All) {
      query.set('reportSource', filters.reportSource);
    }
    if (filters.platform !== FilterAllOption.All) {
      query.set('platform', filters.platform);
    }
    if (filters.status !== FilterAllOption.All) {
      query.set('status', filters.status);
    }
    if (filters.severity !== FilterAllOption.All) {
      query.set('severity', filters.severity);
    }
    if (filters.priority !== FilterAllOption.All) {
      query.set('priority', filters.priority);
    }
    if (filters.wasmFilter === WasmFilterMode.HasWasmError) {
      query.set('hasWasmError', 'true');
    }
    if (filters.query.trim()) {
      query.set('query', filters.query.trim());
    }
    const qs = query.toString();
    const url = qs ? `/api/v1/bugs?${qs}` : '/api/v1/bugs';
    const response = await this.http.requestJson<{ bugs?: BugReport[] } | BugReport[]>(
      url,
      HttpMethod.Get,
    );
    return Array.isArray(response) ? response : (response.bugs ?? []);
  }

  override async createAdHocReport(input: CreateAdHocReportInput): Promise<BugReport> {
    const artifacts: ArtifactManifestItem[] = [];
    const bytesById = new Map<string, { bytes: Uint8Array; mimeType: ArtifactMimeType }>();
    for (const att of input.attachments ?? []) {
      const sha256 = await sha256Hex(att.bytes);
      const artifactId = `custom-${crypto.randomUUID()}`;
      artifacts.push({
        artifactId,
        kind: ArtifactKind.Custom,
        filename: att.filename,
        mimeType: att.mimeType,
        sizeBytes: att.bytes.byteLength,
        sha256,
      });
      bytesById.set(artifactId, { bytes: att.bytes, mimeType: att.mimeType });
    }

    const payload: AdminCreateReportRequest = {
      projectId: input.projectId,
      reportType: input.reportType,
      ...(input.reportTarget ? { reportTarget: input.reportTarget } : {}),
      title: input.title,
      description: input.description,
      priority: input.priority,
      ...(input.platform ? { platform: input.platform } : {}),
      ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
      artifacts,
    };

    const created = await this.http.requestJson<IngestBugResponse>(
      '/api/v1/bugs',
      HttpMethod.Post,
      payload,
    );

    const uploadedArtifactIds: string[] = [];
    for (const grant of created.uploadGrants) {
      const entry = bytesById.get(grant.artifactId);
      if (!entry) {
        continue;
      }
      const copy = new ArrayBuffer(entry.bytes.byteLength);
      new Uint8Array(copy).set(entry.bytes);
      const uploadRes = await fetch(grant.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': entry.mimeType },
        body: copy,
      });
      if (!uploadRes.ok) {
        throw new AdminApiError(uploadRes.status, `Failed to upload image attachment.`);
      }
      uploadedArtifactIds.push(grant.artifactId);
    }

    if (created.uploadGrants.length > 0) {
      await this.http.requestJson(
        `/api/v1/bugs/${encodeURIComponent(created.bugId)}/finalize`,
        HttpMethod.Post,
        {
          bugId: created.bugId,
          uploadedArtifactIds,
        },
      );
    }

    const fetched = await this.getBugById(created.bugId);
    if (!fetched) {
      throw new AdminApiError(500, 'Created report could not be loaded.');
    }
    return fetched;
  }

  override async getBugById(bugId: string): Promise<BugReport | null> {
    const response = await this.http.requestJson<{ bug?: BugReport } | BugReport>(
      `/api/v1/bugs/${encodeURIComponent(bugId)}`,
      HttpMethod.Get,
    );
    if ('id' in response) {
      return response;
    }
    return response.bug ?? null;
  }

  override async getBugTelemetry(bugId: string): Promise<BugTelemetryBundle> {
    const [bug, rawTelemetry] = await Promise.all([
      this.getBugById(bugId),
      this.http.requestJson<{
        bugId: string;
        appLogs?: AppLogEntry[];
        networkLogs?: NetworkLogEntry[];
        screenshotDataUrl?: string;
        screenshotWidth?: number;
        screenshotHeight?: number;
      }>(`/api/v1/bugs/${encodeURIComponent(bugId)}/telemetry`, HttpMethod.Get),
    ]);

    const imageMimeTypes = new Set<string>([
      ArtifactMimeType.Png,
      ArtifactMimeType.Jpeg,
      ArtifactMimeType.Webp,
    ]);
    const verifiedScreenshot =
      bug?.artifacts.find((art) => art.kind === ArtifactKind.Screenshot && art.verified) ??
      bug?.artifacts.find((art) => art.verified && imageMimeTypes.has(art.mimeType));
    const screenshotUrl =
      rawTelemetry.screenshotDataUrl ??
      (verifiedScreenshot ? this.getArtifactDownloadUrl(bugId, verifiedScreenshot.artifactId) : '');

    return {
      bugId,
      screenshotDataUrl: screenshotUrl,
      screenshotWidth: rawTelemetry.screenshotWidth ?? bug?.environment.viewportWidth ?? 1200,
      screenshotHeight: rawTelemetry.screenshotHeight ?? bug?.environment.viewportHeight ?? 675,
      appLogs: rawTelemetry.appLogs ?? [],
      networkLogs: rawTelemetry.networkLogs ?? [],
    };
  }

  override async updateBugTriage(input: UpdateBugTriageInput): Promise<BugReport> {
    const { bugId, ...patch } = input;
    const response = await this.http.requestJson<{ bug?: BugReport } | BugReport>(
      `/api/v1/bugs/${encodeURIComponent(bugId)}`,
      HttpMethod.Patch,
      patch,
    );
    return 'id' in response ? response : (response.bug as BugReport);
  }

  override async listComments(bugId: string): Promise<BugComment[]> {
    const response = await this.http.requestJson<{ comments?: BugComment[] } | BugComment[]>(
      `/api/v1/bugs/${encodeURIComponent(bugId)}/comments`,
      HttpMethod.Get,
    );
    return Array.isArray(response) ? response : (response.comments ?? []);
  }

  override async addComment(bugId: string, body: string): Promise<BugComment> {
    const response = await this.http.requestJson<{ comment?: BugComment } | BugComment>(
      `/api/v1/bugs/${encodeURIComponent(bugId)}/comments`,
      HttpMethod.Post,
      { body },
    );
    return 'id' in response ? response : (response.comment as BugComment);
  }

  override getArtifactDownloadUrl(bugId: string, artifactId: string): string {
    // Backend serves artifacts with Content-Disposition: attachment and X-Content-Type-Options: nosniff
    return `/api/v1/bugs/${encodeURIComponent(bugId)}/artifacts/${encodeURIComponent(artifactId)}`;
  }
}

@Injectable()
export class HttpAdminProjectsAdapter extends AdminProjectsPort {
  private readonly http = inject(AdminBffHttpClient);

  override async listProjects(): Promise<Project[]> {
    const response = await this.http.requestJson<{ projects?: Project[] } | Project[]>(
      '/api/v1/projects',
      HttpMethod.Get,
    );
    return Array.isArray(response) ? response : (response.projects ?? []);
  }

  override async createProject(input: CreateProjectInput): Promise<ProjectWithKey> {
    return this.http.requestJson<ProjectWithKey>('/api/v1/projects', HttpMethod.Post, {
      name: input.name,
      slug: input.slug,
      platform: input.platform,
      ...(input.targets ? { targets: input.targets } : {}),
      widgetConfig: {
        allowedOrigins: input.allowedOrigins,
      },
    });
  }

  override async updateWidgetConfig(
    projectId: string,
    widgetConfig: WidgetConfig,
  ): Promise<Project> {
    return this.http.requestJson<Project>(
      `/api/v1/projects/${encodeURIComponent(projectId)}`,
      HttpMethod.Patch,
      { widgetConfig },
    );
  }

  override async updateProjectTargets(projectId: string, targets: string[]): Promise<Project> {
    return this.http.requestJson<Project>(
      `/api/v1/projects/${encodeURIComponent(projectId)}`,
      HttpMethod.Patch,
      { targets },
    );
  }

  override async rotateIngestKey(projectId: string): Promise<ProjectWithKey> {
    return this.http.requestJson<ProjectWithKey>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/rotate-key`,
      HttpMethod.Post,
      {},
    );
  }
}

@Injectable()
export class HttpAdminMcpAdapter extends AdminMcpPort {
  private readonly http = inject(AdminBffHttpClient);

  override async listKeys(projectId: string): Promise<McpKeySummary[]> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const response = await this.http.requestJson<{ keys?: McpKeySummary[] } | McpKeySummary[]>(
      `/api/v1/mcp-keys${query}`,
      HttpMethod.Get,
    );
    return Array.isArray(response) ? response : (response.keys ?? []);
  }

  override async createKey(input: CreateMcpKeyInput): Promise<CreatedMcpKeySecret> {
    const response = await this.http.requestJson<
      { key: McpKeySummary; apiKey: string } | CreatedMcpKeySecret
    >('/api/v1/mcp-keys', HttpMethod.Post, input);

    if ('summary' in response) {
      return response;
    }
    return {
      summary: response.key,
      rawToken: response.apiKey,
    };
  }

  override async revokeKey(keyId: string): Promise<McpKeySummary> {
    return this.http.requestJson<McpKeySummary>(
      `/api/v1/mcp-keys/${encodeURIComponent(keyId)}`,
      HttpMethod.Delete,
      {},
    );
  }

  override async invokeTool(request: McpPlaygroundRequest): Promise<McpPlaygroundExecution> {
    const response = await this.http.requestJson<{
      invocation: McpToolInvocationResult;
      result?: {
        content?: Array<{ type: string; text?: string }>;
      };
    }>('/api/v1/mcp-playground/invoke', HttpMethod.Post, {
      toolName: request.toolName,
      arguments: request.argumentsObject,
    });

    const firstText = response.result?.content?.find((item) => item.type === 'text')?.text;
    let formattedPayload =
      firstText ?? JSON.stringify(response.result ?? response.invocation, null, 2);
    if (firstText) {
      try {
        formattedPayload = JSON.stringify(JSON.parse(firstText), null, 2);
      } catch {
        formattedPayload = firstText;
      }
    }

    return {
      result: response.invocation,
      formattedPayload,
      executedAt: new Date().toISOString(),
    };
  }
}

@Injectable()
export class HttpAdminUsersAdapter extends AdminUsersPort {
  private readonly http = inject(AdminBffHttpClient);

  override async listUsers(status?: UserStatus): Promise<UserRecord[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    const response = await this.http.requestJson<{ users?: UserRecord[] }>(
      `/api/v1/users${query}`,
      HttpMethod.Get,
    );
    return response.users ?? [];
  }

  override async preAddUser(input: PreAddUserInput): Promise<UserRecord> {
    return this.http.requestJson<UserRecord>('/api/v1/users', HttpMethod.Post, input);
  }

  override async approveUser(input: ApproveUserInput): Promise<UserRecord> {
    return this.http.requestJson<UserRecord>(
      `/api/v1/users/${encodeURIComponent(input.userId)}/approve`,
      HttpMethod.Post,
      { role: input.role, projectIds: input.projectIds },
    );
  }

  override async rejectUser(userId: string): Promise<UserRecord> {
    return this.http.requestJson<UserRecord>(
      `/api/v1/users/${encodeURIComponent(userId)}/reject`,
      HttpMethod.Post,
      {},
    );
  }

  override async updateUser(input: UpdateUserAccessInput): Promise<UserRecord> {
    const { userId, ...patch } = input;
    return this.http.requestJson<UserRecord>(
      `/api/v1/users/${encodeURIComponent(userId)}`,
      HttpMethod.Patch,
      patch,
    );
  }

  override async suspendUser(userId: string): Promise<UserRecord> {
    return this.http.requestJson<UserRecord>(
      `/api/v1/users/${encodeURIComponent(userId)}/suspend`,
      HttpMethod.Post,
      {},
    );
  }

  override async reactivateUser(userId: string): Promise<UserRecord> {
    return this.http.requestJson<UserRecord>(
      `/api/v1/users/${encodeURIComponent(userId)}/reactivate`,
      HttpMethod.Post,
      {},
    );
  }
}

export function provideHttpAdminAdapters(): Provider[] {
  return [
    { provide: AdminAuthPort, useClass: HttpAdminAuthAdapter },
    { provide: AdminBugsPort, useClass: HttpAdminBugsAdapter },
    { provide: AdminProjectsPort, useClass: HttpAdminProjectsAdapter },
    { provide: AdminMcpPort, useClass: HttpAdminMcpAdapter },
    { provide: AdminUsersPort, useClass: HttpAdminUsersAdapter },
  ];
}
