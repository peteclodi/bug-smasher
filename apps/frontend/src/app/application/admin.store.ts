import { computed, inject, Injectable, linkedSignal, resource, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  type AppLogEntry,
  type BugComment,
  BugPlatform,
  BugPriority,
  type BugReport,
  BugSeverity,
  BugStatus,
  type CapturedObjectDescriptor,
  LogLevel,
  type McpKeySummary,
  type McpScope,
  Permission,
  priorityToSeverity,
  type Project,
  ReportType,
  resolveBugPriority,
  resolveReportSource,
  resolveReportType,
  type UserRecord,
  UserRole,
  UserStatus,
  type WidgetConfig,
  WidgetCorner,
  WidgetTheme,
} from '@bug-smasher/shared/core';
import {
  AdminAuthPort,
  AdminBugsPort,
  AdminMcpPort,
  AdminProjectsPort,
  AdminUsersPort,
} from '../domain/admin-ports';
import {
  AdminRoute,
  type AdminSessionUser,
  type BugFilterCriteria,
  type BugTelemetryBundle,
  type CreateAdHocReportInput,
  type CreatedMcpKeySecret,
  type CreateProjectInput,
  FilterAllOption,
  formatMcpClientConfig,
  formatWidgetSnippet,
  getDefaultMcpToolArgs,
  InspectorTab,
  McpClientKind,
  type McpPlaygroundExecution,
  McpToolName,
  SnippetPlatform,
  WasmFilterMode,
} from '../domain/view-models';
import { AdminApiError } from '../infrastructure/http-admin.adapters';
import { LocalDiagnosticsService } from './local-diagnostics.service';
import { SecuritySessionState } from './security-session.state';

const DEFAULT_WIDGET_CONFIG: WidgetConfig = {
  corner: WidgetCorner.BottomRight,
  theme: WidgetTheme.Dark,
  hotkey: 'Alt+Shift+B',
  captureConsole: true,
  captureNetwork: true,
  captureWasm: true,
  maxLogEntries: 200,
  maxNetworkEntries: 100,
  allowedOrigins: ['http://127.0.0.1:4300'],
};

@Injectable({ providedIn: 'root' })
export class AdminStore {
  private readonly authPort = inject(AdminAuthPort);
  private readonly bugsPort = inject(AdminBugsPort);
  private readonly projectsPort = inject(AdminProjectsPort);
  private readonly mcpPort = inject(AdminMcpPort);
  private readonly usersPort = inject(AdminUsersPort);
  private readonly securitySession = inject(SecuritySessionState);
  private readonly localDiagnostics = inject(LocalDiagnosticsService);
  private readonly router = inject(Router);

  // Auth & Session Signals (Memory-only)
  readonly sessionUser = signal<AdminSessionUser | null>(null);
  readonly sessionChecked = signal<boolean>(false);
  readonly devModeEnabled = signal<boolean>(false);
  readonly firebaseReady = signal<boolean>(false);
  readonly authBusy = signal<boolean>(false);
  readonly authError = signal<string | null>(null);
  readonly authPendingNotice = signal<string | null>(null);
  readonly isAuthenticated = computed<boolean>(() => this.sessionUser() !== null);

  // RBAC Computed Permission Flags
  readonly canReadUsers = computed<boolean>(() => this.hasPermission(Permission.UsersRead));
  readonly canManageUsers = computed<boolean>(() => this.hasPermission(Permission.UsersManage));
  readonly canWriteProjects = computed<boolean>(() => this.hasPermission(Permission.ProjectsWrite));
  readonly canManageMcp = computed<boolean>(() => this.hasPermission(Permission.McpKeysWrite));
  readonly canReadMcp = computed<boolean>(
    () =>
      this.hasPermission(Permission.McpKeysRead) ||
      this.hasPermission(Permission.McpPlaygroundInvoke),
  );
  readonly canTriageBugs = computed<boolean>(() => this.hasPermission(Permission.BugsTriage));
  readonly canCommentBugs = computed<boolean>(() => this.hasPermission(Permission.BugsComment));
  readonly canCreateBugs = computed<boolean>(() => this.hasPermission(Permission.BugsCreate));

  // Ad hoc report creation state
  readonly reportCreateBusy = signal<boolean>(false);
  readonly reportCreateError = signal<string | null>(null);
  readonly reportCreateNotice = signal<{
    bugId: string;
    reportType: ReportType;
    title: string;
  } | null>(null);

  // Users & Access Requests Signals
  readonly users = signal<UserRecord[]>([]);
  readonly usersNotice = signal<string | null>(null);
  readonly usersError = signal<string | null>(null);
  readonly usersBusy = signal<boolean>(false);
  readonly pendingUsers = computed<UserRecord[]>(() =>
    this.users().filter((u) => u.status === UserStatus.Pending),
  );
  readonly managedUsers = computed<UserRecord[]>(() =>
    this.users().filter((u) => u.status !== UserStatus.Pending),
  );
  readonly pendingRequestCount = computed<number>(() => this.pendingUsers().length);

  // Projects & Widget Generator Signals
  readonly projects = signal<Project[]>([]);
  readonly activeProjectId = signal<string>('');
  readonly oneTimeIngestSecret = signal<string | null>(null);
  readonly projectSaveNotice = signal<string | null>(null);
  readonly activeSnippetPlatform = signal<SnippetPlatform>(SnippetPlatform.AngularWeb);

  readonly activeProject = computed<Project | null>(() => {
    const list = this.projects();
    if (list.length === 0) {
      return null;
    }
    const id = this.activeProjectId();
    return list.find((item) => item.id === id) ?? list[0] ?? null;
  });

  readonly draftWidgetConfig = linkedSignal<Project | null, WidgetConfig>({
    source: () => this.activeProject(),
    computation: (project) =>
      project
        ? {
            ...project.widgetConfig,
            allowedOrigins: [...project.widgetConfig.allowedOrigins],
          }
        : {
            ...DEFAULT_WIDGET_CONFIG,
            allowedOrigins: [...DEFAULT_WIDGET_CONFIG.allowedOrigins],
          },
  });

  readonly apiOrigin = computed<string>(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return 'https://bug-smasher-ce9fb.web.app';
  });

  readonly generatedSnippet = computed<string>(() => {
    const project = this.activeProject();
    if (!project) {
      return '// Select or create a project to generate SDK integration snippets.';
    }
    return formatWidgetSnippet(
      this.activeSnippetPlatform(),
      project,
      this.draftWidgetConfig(),
      this.apiOrigin(),
    );
  });

  // Bug Queue & Filtering Signals
  readonly filters = signal<BugFilterCriteria>({
    projectId: '',
    reportType: FilterAllOption.All,
    reportSource: FilterAllOption.All,
    platform: FilterAllOption.All,
    status: FilterAllOption.All,
    severity: FilterAllOption.All,
    priority: FilterAllOption.All,
    wasmFilter: WasmFilterMode.All,
    query: '',
  });

  readonly bugsResource = resource<BugReport[], string | undefined>({
    params: () => {
      if (!this.isAuthenticated()) {
        return undefined;
      }
      return `project:${this.filters().projectId}`;
    },
    defaultValue: [],
    loader: async ({ params }) => {
      const projectId = params.slice('project:'.length);
      return this.bugsPort.listBugs({
        projectId,
        reportType: FilterAllOption.All,
        reportSource: FilterAllOption.All,
        platform: FilterAllOption.All,
        status: FilterAllOption.All,
        severity: FilterAllOption.All,
        priority: FilterAllOption.All,
        wasmFilter: WasmFilterMode.All,
        query: '',
      });
    },
  });

  readonly allBugs = computed<BugReport[]>(() => {
    if (this.bugsResource.error()) {
      return [];
    }
    return this.bugsResource.value();
  });

  readonly filteredBugs = computed<BugReport[]>(() => {
    const criteria = this.filters();
    const list = this.allBugs();
    const normalizedQuery = criteria.query.trim().toLowerCase();

    return list.filter((bug) => {
      if (criteria.projectId && bug.projectId !== criteria.projectId) {
        return false;
      }
      if (
        criteria.reportType !== FilterAllOption.All &&
        resolveReportType(bug.reportType) !== criteria.reportType
      ) {
        return false;
      }
      if (
        criteria.reportSource !== FilterAllOption.All &&
        resolveReportSource(bug.reportSource) !== criteria.reportSource
      ) {
        return false;
      }
      if (criteria.platform !== FilterAllOption.All && bug.platform !== criteria.platform) {
        return false;
      }
      if (criteria.status !== FilterAllOption.All && bug.status !== criteria.status) {
        return false;
      }
      if (criteria.severity !== FilterAllOption.All && bug.severity !== criteria.severity) {
        return false;
      }
      if (
        criteria.priority !== FilterAllOption.All &&
        resolveBugPriority(bug.priority, bug.severity) !== criteria.priority
      ) {
        return false;
      }
      if (criteria.wasmFilter === WasmFilterMode.HasWasmError) {
        const hasWasmPanic = (bug.wasmDiagnostics?.panicCount ?? 0) > 0;
        const isWasmPlatform = bug.platform === BugPlatform.Wasm;
        if (!hasWasmPanic && !isWasmPlatform) {
          return false;
        }
      }
      if (normalizedQuery.length > 0) {
        const haystack = [
          bug.id,
          bug.title,
          bug.description,
          ...bug.tags,
          bug.environment.url ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(normalizedQuery)) {
          return false;
        }
      }
      return true;
    });
  });

  // Bug Detail, Overlay Selection, Telemetry & Comments
  readonly selectedBugId = signal<string | null>(null);
  readonly activeInspectorTab = signal<InspectorTab>(InspectorTab.Overview);
  readonly logLevelFilter = signal<LogLevel | FilterAllOption>(FilterAllOption.All);
  readonly standaloneBug = signal<BugReport | null>(null);

  readonly selectedBug = computed<BugReport | null>(() => {
    const id = this.selectedBugId();
    if (!id) {
      return null;
    }
    const fromList = this.allBugs().find((bug) => bug.id === id);
    if (fromList) {
      return fromList;
    }
    const direct = this.standaloneBug();
    return direct && direct.id === id ? direct : null;
  });

  readonly capturedObjects = computed<CapturedObjectDescriptor[]>(() => {
    return this.selectedBug()?.captureTarget?.objects ?? [];
  });

  readonly selectedOverlayObjectId = linkedSignal<CapturedObjectDescriptor[], string | null>({
    source: () => this.capturedObjects(),
    computation: (objects) => objects[0]?.id ?? null,
  });

  readonly selectedOverlayObject = computed<CapturedObjectDescriptor | null>(() => {
    const objects = this.capturedObjects();
    const id = this.selectedOverlayObjectId();
    if (!id) {
      return objects[0] ?? null;
    }
    return objects.find((obj) => obj.id === id) ?? objects[0] ?? null;
  });

  readonly telemetryResource = resource<BugTelemetryBundle | null, string | undefined>({
    params: () => {
      if (!this.isAuthenticated()) {
        return undefined;
      }
      return this.selectedBugId() ?? undefined;
    },
    defaultValue: null,
    loader: async ({ params }) => this.bugsPort.getBugTelemetry(params),
  });

  readonly bugTelemetry = computed<BugTelemetryBundle | null>(() => {
    if (this.telemetryResource.error()) {
      return null;
    }
    return this.telemetryResource.value();
  });

  readonly filteredAppLogs = computed<AppLogEntry[]>(() => {
    const logs = this.bugTelemetry()?.appLogs ?? [];
    const level = this.logLevelFilter();
    if (level === FilterAllOption.All) {
      return logs;
    }
    return logs.filter((entry) => entry.level === level);
  });

  readonly bugComments = signal<BugComment[]>([]);
  readonly commentSubmitting = signal<boolean>(false);

  // MCP Console & Playground Signals
  readonly mcpKeys = signal<McpKeySummary[]>([]);
  readonly oneTimeMcpSecret = signal<CreatedMcpKeySecret | null>(null);
  readonly activeMcpClientTab = signal<McpClientKind>(McpClientKind.Antigravity);
  readonly selectedMcpTool = signal<McpToolName>(McpToolName.SearchBugs);

  readonly mcpArgumentsJson = linkedSignal<{ tool: McpToolName; projectId: string }, string>({
    source: () => ({
      tool: this.selectedMcpTool(),
      projectId: this.activeProject()?.id ?? 'proj-voxel-engine',
    }),
    computation: ({ tool, projectId }) => getDefaultMcpToolArgs(tool, projectId),
  });

  readonly mcpPlaygroundBusy = signal<boolean>(false);
  readonly mcpPlaygroundError = signal<string | null>(null);
  readonly lastPlaygroundExecution = signal<McpPlaygroundExecution | null>(null);

  readonly activeMcpClientSnippet = computed<string>(() => {
    const endpoint = `${this.apiOrigin()}/mcp`;
    const activeToken =
      this.oneTimeMcpSecret()?.rawToken ??
      (this.mcpKeys()[0] ? `${this.mcpKeys()[0].keyPrefix}<YOUR_MCP_KEY>` : '<YOUR_MCP_KEY>');
    return formatMcpClientConfig(this.activeMcpClientTab(), endpoint, activeToken);
  });

  constructor() {
    this.securitySession.registerUnauthorizedHandler(() => {
      this.clearMemoryState();
      void this.router.navigateByUrl(`/${AdminRoute.Login}`);
    });
  }

  getCsrfToken(): string | null {
    return this.securitySession.getCsrfToken();
  }

  hasPermission(permission: Permission): boolean {
    const user = this.sessionUser();
    if (!user) {
      return false;
    }
    return user.permissions.includes(permission);
  }

  private handleAuthError(err: unknown, fallback: string, label: string): void {
    if (err instanceof AdminApiError && err.code === 'ACCESS_REQUEST_PENDING') {
      this.authError.set(null);
      this.authPendingNotice.set(err.message);
      this.localDiagnostics.log(LogLevel.Info, 'auth', `${label}: access request pending.`);
      return;
    }
    const message = this.formatAuthFailure(err, fallback);
    this.authPendingNotice.set(null);
    this.localDiagnostics.log(LogLevel.Error, 'auth', `${label} failed: ${message}`);
    this.authError.set(message);
  }

  async initializeSession(): Promise<void> {
    this.authBusy.set(true);
    this.authError.set(null);
    try {
      const [session, fbReady] = await Promise.all([
        this.authPort.getSession(),
        this.authPort.isFirebaseReady(),
      ]);
      this.firebaseReady.set(fbReady);
      this.devModeEnabled.set(session.devModeEnabled);
      this.securitySession.setCsrfToken(session.csrfToken);
      if (session.authenticated && session.user) {
        this.sessionUser.set(session.user);
        this.localDiagnostics.log(
          LogLevel.Info,
          'auth',
          `Session restored for role ${session.user.role}.`,
        );
        await this.loadWorkspaceData();
      } else {
        this.sessionUser.set(null);
        this.localDiagnostics.log(LogLevel.Info, 'auth', 'No active session found.');
      }
    } catch (error) {
      this.sessionUser.set(null);
      this.securitySession.clear();
      this.localDiagnostics.logError('auth', error);
    } finally {
      this.sessionChecked.set(true);
      this.authBusy.set(false);
    }
  }

  private formatAuthFailure(err: unknown, fallback: string): string {
    const baseMsg = err instanceof Error ? err.message : fallback;
    if (typeof err === 'object' && err !== null && 'code' in err) {
      const code = (err as Record<string, unknown>)['code'];
      if (typeof code === 'string' && code.length > 0 && !baseMsg.includes(code)) {
        return `${baseMsg} (${code})`;
      }
    }
    return baseMsg;
  }

  async signInWithGoogle(): Promise<boolean> {
    this.authBusy.set(true);
    this.authError.set(null);
    this.authPendingNotice.set(null);
    this.localDiagnostics.log(LogLevel.Info, 'auth', 'Starting Google SSO sign-in.');
    try {
      const session = await this.authPort.signInWithGoogle();
      this.localDiagnostics.log(LogLevel.Info, 'auth', 'Google SSO session established.');
      return await this.applyAuthenticatedSession(session.user, session.csrfToken);
    } catch (err) {
      this.handleAuthError(err, 'Google sign-in failed.', 'Google SSO');
      return false;
    } finally {
      this.authBusy.set(false);
    }
  }

  async signInWithEmailPassword(email: string, password: string): Promise<boolean> {
    this.authBusy.set(true);
    this.authError.set(null);
    this.authPendingNotice.set(null);
    this.localDiagnostics.log(LogLevel.Info, 'auth', 'Starting email/password sign-in.');
    try {
      const session = await this.authPort.signInWithEmailPassword(email, password);
      this.localDiagnostics.log(LogLevel.Info, 'auth', 'Email/password session established.');
      return await this.applyAuthenticatedSession(session.user, session.csrfToken);
    } catch (err) {
      this.handleAuthError(err, 'Email/password sign-in failed.', 'Email/password sign-in');
      return false;
    } finally {
      this.authBusy.set(false);
    }
  }

  async signInDevLocal(email: string): Promise<boolean> {
    this.authBusy.set(true);
    this.authError.set(null);
    this.authPendingNotice.set(null);
    this.localDiagnostics.log(LogLevel.Info, 'auth', 'Starting local dev sandbox sign-in.');
    try {
      const session = await this.authPort.signInDevLocal(email);
      this.localDiagnostics.log(LogLevel.Info, 'auth', 'Local dev sandbox session established.');
      return await this.applyAuthenticatedSession(session.user, session.csrfToken);
    } catch (err) {
      this.handleAuthError(err, 'Local dev sign-in failed.', 'Local dev sign-in');
      return false;
    } finally {
      this.authBusy.set(false);
    }
  }

  private async applyAuthenticatedSession(
    user: AdminSessionUser | null,
    csrfToken: string | null,
  ): Promise<boolean> {
    if (!user) {
      this.authError.set('Authentication did not return an authorized admin profile.');
      return false;
    }
    this.securitySession.setCsrfToken(csrfToken);
    this.sessionUser.set(user);
    this.sessionChecked.set(true);
    await this.loadWorkspaceData();
    await this.router.navigateByUrl(`/${AdminRoute.Bugs}`);
    return true;
  }

  async logout(): Promise<void> {
    try {
      await this.authPort.signOut();
      this.localDiagnostics.log(LogLevel.Info, 'auth', 'Signed out cleanly.');
    } catch (error) {
      this.localDiagnostics.logError('auth', error);
    } finally {
      this.clearMemoryState();
      await this.router.navigateByUrl(`/${AdminRoute.Login}`);
    }
  }

  clearMemoryState(): void {
    this.securitySession.clear();
    this.sessionUser.set(null);
    this.projects.set([]);
    this.activeProjectId.set('');
    this.oneTimeIngestSecret.set(null);
    this.projectSaveNotice.set(null);
    this.bugsResource.set([]);
    this.selectedBugId.set(null);
    this.standaloneBug.set(null);
    this.telemetryResource.set(null);
    this.bugComments.set([]);
    this.mcpKeys.set([]);
    this.oneTimeMcpSecret.set(null);
    this.lastPlaygroundExecution.set(null);
    this.mcpPlaygroundError.set(null);
    this.authPendingNotice.set(null);
    this.users.set([]);
    this.usersNotice.set(null);
    this.usersError.set(null);
  }

  async loadWorkspaceData(): Promise<void> {
    const projectList = await this.projectsPort.listProjects();
    this.projects.set(projectList);
    const firstProject = projectList[0];
    if (firstProject && !this.activeProjectId()) {
      this.activeProjectId.set(firstProject.id);
    }
    this.bugsResource.reload();
    const currentProj = this.activeProject();
    if (currentProj && this.hasPermission(Permission.McpKeysRead)) {
      const keys = await this.mcpPort.listKeys('');
      this.mcpKeys.set(keys);
    }
    if (this.hasPermission(Permission.UsersRead)) {
      await this.refreshUsers();
    }
  }

  async selectActiveProject(projectId: string): Promise<void> {
    this.activeProjectId.set(projectId);
    this.oneTimeIngestSecret.set(null);
    this.projectSaveNotice.set(null);
    this.localDiagnostics.log(
      LogLevel.Info,
      'projects',
      `Switched active project to ${projectId}.`,
    );
    if (this.hasPermission(Permission.McpKeysRead)) {
      const keys = await this.mcpPort.listKeys('');
      this.mcpKeys.set(keys);
    }
  }

  updateFilters(patch: Partial<BugFilterCriteria>): void {
    this.filters.update((prev) => ({ ...prev, ...patch }));
  }

  resetFilters(): void {
    this.filters.set({
      projectId: '',
      reportType: FilterAllOption.All,
      reportSource: FilterAllOption.All,
      platform: FilterAllOption.All,
      status: FilterAllOption.All,
      severity: FilterAllOption.All,
      priority: FilterAllOption.All,
      wasmFilter: WasmFilterMode.All,
      query: '',
    });
  }

  dismissReportCreateNotice(): void {
    this.reportCreateNotice.set(null);
  }

  async createAdHocReport(input: CreateAdHocReportInput): Promise<BugReport | null> {
    this.reportCreateBusy.set(true);
    this.reportCreateError.set(null);
    try {
      const created = await this.bugsPort.createAdHocReport(input);
      this.bugsResource.update((list) => [created, ...list.filter((b) => b.id !== created.id)]);
      this.reportCreateNotice.set({
        bugId: created.id,
        reportType: resolveReportType(created.reportType),
        title: created.title,
      });
      this.localDiagnostics.log(
        LogLevel.Info,
        'bugs',
        `Created ${resolveReportType(created.reportType)} report ${created.id} for project ${created.projectId}.`,
      );
      return created;
    } catch (err: unknown) {
      this.localDiagnostics.logError('bugs', err);
      this.reportCreateError.set(
        err instanceof Error ? err.message : 'Unable to create report. Please try again.',
      );
      return null;
    } finally {
      this.reportCreateBusy.set(false);
    }
  }

  async openBugDetail(bugId: string): Promise<void> {
    this.selectedBugId.set(bugId);
    this.activeInspectorTab.set(InspectorTab.Overview);
    this.logLevelFilter.set(FilterAllOption.All);
    const existing = this.allBugs().find((b) => b.id === bugId);
    if (!existing) {
      const fetched = await this.bugsPort.getBugById(bugId);
      this.standaloneBug.set(fetched);
    }
    const comments = await this.bugsPort.listComments(bugId);
    this.bugComments.set(comments);
  }

  selectOverlayObject(objectId: string): void {
    this.selectedOverlayObjectId.set(objectId);
  }

  setInspectorTab(tab: InspectorTab): void {
    this.activeInspectorTab.set(tab);
  }

  setLogLevelFilter(level: LogLevel | FilterAllOption): void {
    this.logLevelFilter.set(level);
  }

  async triageBug(
    bugId: string,
    patch: {
      status?: BugStatus;
      severity?: BugSeverity;
      priority?: BugPriority;
      assignee?: string;
    },
  ): Promise<void> {
    const normalizedPatch =
      patch.priority !== undefined && patch.severity === undefined
        ? { ...patch, severity: priorityToSeverity(patch.priority) }
        : patch;
    const updated = await this.bugsPort.updateBugTriage({ bugId, ...normalizedPatch });
    this.bugsResource.update((list) => list.map((item) => (item.id === bugId ? updated : item)));
    if (this.standaloneBug()?.id === bugId) {
      this.standaloneBug.set(updated);
    }
    this.localDiagnostics.log(
      LogLevel.Info,
      'bugs',
      `Triaged ${bugId} (status=${updated.status}, priority=${updated.priority ?? 'unset'}).`,
    );
  }

  async submitComment(body: string): Promise<void> {
    const bugId = this.selectedBugId();
    const trimmed = body.trim();
    if (!bugId || trimmed.length === 0) {
      return;
    }
    this.commentSubmitting.set(true);
    try {
      const created = await this.bugsPort.addComment(bugId, trimmed);
      this.bugComments.update((items) => [...items, created]);
      this.bugsResource.update((list) =>
        list.map((item) =>
          item.id === bugId ? { ...item, commentCount: item.commentCount + 1 } : item,
        ),
      );
      this.localDiagnostics.log(LogLevel.Info, 'bugs', `Added comment ${created.id} on ${bugId}.`);
    } catch (err) {
      this.localDiagnostics.logError('bugs', err);
      throw err;
    } finally {
      this.commentSubmitting.set(false);
    }
  }

  getArtifactDownloadUrl(bugId: string, artifactId: string): string {
    return this.bugsPort.getArtifactDownloadUrl(bugId, artifactId);
  }

  async createProject(input: CreateProjectInput): Promise<void> {
    const created = await this.projectsPort.createProject(input);
    const { ingestKey, ...projectSummary } = created;
    this.projects.update((list) => [...list, projectSummary]);
    this.activeProjectId.set(projectSummary.id);
    this.oneTimeIngestSecret.set(ingestKey);
    this.projectSaveNotice.set(`Project "${projectSummary.name}" created.`);
    this.localDiagnostics.log(
      LogLevel.Info,
      'projects',
      `Created project ${projectSummary.id} (${projectSummary.platform}).`,
    );
    const keys = await this.mcpPort.listKeys(projectSummary.id);
    this.mcpKeys.set(keys);
  }

  updateDraftWidgetConfig(patch: Partial<WidgetConfig>): void {
    this.draftWidgetConfig.update((current) => ({
      ...current,
      ...patch,
    }));
  }

  addDraftAllowedOrigin(origin: string): void {
    const cleaned = origin.trim();
    if (!cleaned) {
      return;
    }
    this.draftWidgetConfig.update((current) => {
      if (current.allowedOrigins.includes(cleaned)) {
        return current;
      }
      return {
        ...current,
        allowedOrigins: [...current.allowedOrigins, cleaned],
      };
    });
  }

  removeDraftAllowedOrigin(origin: string): void {
    this.draftWidgetConfig.update((current) => ({
      ...current,
      allowedOrigins: current.allowedOrigins.filter((item) => item !== origin),
    }));
  }

  async saveDraftWidgetConfig(): Promise<void> {
    const project = this.activeProject();
    if (!project) {
      return;
    }
    const updated = await this.projectsPort.updateWidgetConfig(
      project.id,
      this.draftWidgetConfig(),
    );
    this.projects.update((list) => list.map((item) => (item.id === updated.id ? updated : item)));
    this.projectSaveNotice.set('Widget configuration & allowed origins saved.');
  }

  async updateProjectTargets(projectId: string, targets: string[]): Promise<Project> {
    const updated = await this.projectsPort.updateProjectTargets(projectId, targets);
    this.projects.update((list) => list.map((item) => (item.id === updated.id ? updated : item)));
    this.projectSaveNotice.set('Project report targets saved.');
    this.localDiagnostics.log(
      LogLevel.Info,
      'projects',
      `Updated report targets for project ${updated.id} (${updated.targets?.length ?? 0} targets).`,
    );
    return updated;
  }

  async rotateActiveProjectIngestKey(): Promise<void> {
    const project = this.activeProject();
    if (!project) {
      return;
    }
    const rotated = await this.projectsPort.rotateIngestKey(project.id);
    const { ingestKey, ...projectSummary } = rotated;
    this.projects.update((list) =>
      list.map((item) => (item.id === projectSummary.id ? projectSummary : item)),
    );
    this.oneTimeIngestSecret.set(ingestKey);
    this.localDiagnostics.log(
      LogLevel.Info,
      'projects',
      `Rotated ingest key for project ${projectSummary.id}.`,
    );
  }

  dismissOneTimeIngestSecret(): void {
    this.oneTimeIngestSecret.set(null);
  }

  setSnippetPlatform(platform: SnippetPlatform): void {
    this.activeSnippetPlatform.set(platform);
  }

  async createMcpKey(
    name: string,
    scopes: McpScope[],
    projectIds?: string[] | null,
  ): Promise<void> {
    const cleanedName = name.trim();
    if (!cleanedName || scopes.length === 0) {
      return;
    }
    const resolvedProjectIds =
      projectIds !== undefined
        ? projectIds
        : this.activeProject()
          ? [this.activeProject()!.id]
          : null;
    if (resolvedProjectIds !== null && resolvedProjectIds.length === 0) {
      return;
    }
    const created = await this.mcpPort.createKey({
      projectIds: resolvedProjectIds,
      name: cleanedName,
      scopes,
    });
    this.mcpKeys.update((list) => [created.summary, ...list]);
    this.oneTimeMcpSecret.set(created);
    this.localDiagnostics.log(
      LogLevel.Info,
      'mcp',
      `Created MCP key ${created.summary.id} (${scopes.length} scopes).`,
    );
  }

  dismissOneTimeMcpSecret(): void {
    this.oneTimeMcpSecret.set(null);
  }

  async revokeMcpKey(keyId: string): Promise<void> {
    const revoked = await this.mcpPort.revokeKey(keyId);
    this.mcpKeys.update((list) => list.map((item) => (item.id === keyId ? revoked : item)));
    this.localDiagnostics.log(LogLevel.Info, 'mcp', `Revoked MCP key ${keyId}.`);
  }

  setMcpClientTab(client: McpClientKind): void {
    this.activeMcpClientTab.set(client);
  }

  selectMcpTool(tool: McpToolName): void {
    this.selectedMcpTool.set(tool);
    const projectId = this.activeProject()?.id ?? 'proj-voxel-engine';
    this.mcpArgumentsJson.set(getDefaultMcpToolArgs(tool, projectId));
    this.mcpPlaygroundError.set(null);
  }

  setMcpArgumentsJson(rawJson: string): void {
    this.mcpArgumentsJson.set(rawJson);
  }

  async runMcpPlaygroundTool(): Promise<void> {
    this.mcpPlaygroundError.set(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.mcpArgumentsJson());
    } catch {
      this.mcpPlaygroundError.set('Arguments must be valid JSON object syntax.');
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.mcpPlaygroundError.set('Tool arguments root value must be a JSON object.');
      return;
    }

    this.mcpPlaygroundBusy.set(true);
    try {
      const execution = await this.mcpPort.invokeTool({
        projectId: this.activeProject()?.id ?? 'proj-voxel-engine',
        toolName: this.selectedMcpTool(),
        argumentsObject: parsed as Record<string, unknown>,
      });
      this.lastPlaygroundExecution.set(execution);
      this.localDiagnostics.log(
        execution.result.ok ? LogLevel.Info : LogLevel.Warn,
        'mcp',
        `Executed MCP tool ${this.selectedMcpTool()} (ok=${String(execution.result.ok)}, durationMs=${execution.result.durationMs}).`,
      );
    } catch (err) {
      this.localDiagnostics.logError('mcp', err);
      this.mcpPlaygroundError.set(err instanceof Error ? err.message : 'Tool invocation failed.');
    } finally {
      this.mcpPlaygroundBusy.set(false);
    }
  }

  // Users & Roles (RBAC Management Actions)
  async refreshUsers(): Promise<void> {
    this.usersError.set(null);
    try {
      const list = await this.usersPort.listUsers();
      this.users.set(list);
    } catch (err) {
      this.usersError.set(err instanceof Error ? err.message : 'Unable to load users.');
    }
  }

  async preAddUser(input: {
    email: string;
    displayName?: string;
    role: UserRole;
    projectIds: string[] | null;
  }): Promise<boolean> {
    this.usersBusy.set(true);
    this.usersError.set(null);
    this.usersNotice.set(null);
    try {
      const created = await this.usersPort.preAddUser(input);
      this.users.update((list) => [created, ...list]);
      this.usersNotice.set(`Pre-approved ${created.email} as ${created.role}.`);
      this.localDiagnostics.log(
        LogLevel.Info,
        'users',
        `Pre-added user ${created.id} with role ${created.role}.`,
      );
      return true;
    } catch (err) {
      this.localDiagnostics.logError('users', err);
      this.usersError.set(err instanceof Error ? err.message : 'Unable to add user.');
      return false;
    } finally {
      this.usersBusy.set(false);
    }
  }

  async approveUser(userId: string, role: UserRole, projectIds: string[] | null): Promise<void> {
    this.usersBusy.set(true);
    this.usersError.set(null);
    this.usersNotice.set(null);
    try {
      const updated = await this.usersPort.approveUser({ userId, role, projectIds });
      this.users.update((list) => list.map((item) => (item.id === userId ? updated : item)));
      this.usersNotice.set(`Approved ${updated.email} as ${updated.role}.`);
      this.localDiagnostics.log(
        LogLevel.Info,
        'users',
        `Approved user ${userId} with role ${updated.role}.`,
      );
    } catch (err) {
      this.localDiagnostics.logError('users', err);
      this.usersError.set(err instanceof Error ? err.message : 'Unable to approve user.');
    } finally {
      this.usersBusy.set(false);
    }
  }

  async rejectUser(userId: string): Promise<void> {
    this.usersBusy.set(true);
    this.usersError.set(null);
    this.usersNotice.set(null);
    try {
      const updated = await this.usersPort.rejectUser(userId);
      this.users.update((list) => list.map((item) => (item.id === userId ? updated : item)));
      this.usersNotice.set(`Rejected access request for ${updated.email}.`);
      this.localDiagnostics.log(LogLevel.Info, 'users', `Rejected access request for ${userId}.`);
    } catch (err) {
      this.localDiagnostics.logError('users', err);
      this.usersError.set(err instanceof Error ? err.message : 'Unable to reject user.');
    } finally {
      this.usersBusy.set(false);
    }
  }

  async updateUserAccess(
    userId: string,
    patch: { role?: UserRole; projectIds?: string[] | null },
  ): Promise<void> {
    this.usersBusy.set(true);
    this.usersError.set(null);
    this.usersNotice.set(null);
    try {
      const updated = await this.usersPort.updateUser({ userId, ...patch });
      this.users.update((list) => list.map((item) => (item.id === userId ? updated : item)));
      this.usersNotice.set(`Updated permissions for ${updated.email}.`);
      this.localDiagnostics.log(
        LogLevel.Info,
        'users',
        `Updated access for user ${userId} (role=${updated.role}).`,
      );
    } catch (err) {
      this.localDiagnostics.logError('users', err);
      this.usersError.set(err instanceof Error ? err.message : 'Unable to update user.');
    } finally {
      this.usersBusy.set(false);
    }
  }

  async suspendUser(userId: string): Promise<void> {
    this.usersBusy.set(true);
    this.usersError.set(null);
    this.usersNotice.set(null);
    try {
      const updated = await this.usersPort.suspendUser(userId);
      this.users.update((list) => list.map((item) => (item.id === userId ? updated : item)));
      this.usersNotice.set(`Suspended ${updated.email} and revoked active sessions.`);
      this.localDiagnostics.log(LogLevel.Info, 'users', `Suspended user ${userId}.`);
    } catch (err) {
      this.localDiagnostics.logError('users', err);
      this.usersError.set(err instanceof Error ? err.message : 'Unable to suspend user.');
    } finally {
      this.usersBusy.set(false);
    }
  }

  async reactivateUser(userId: string): Promise<void> {
    this.usersBusy.set(true);
    this.usersError.set(null);
    this.usersNotice.set(null);
    try {
      const updated = await this.usersPort.reactivateUser(userId);
      this.users.update((list) => list.map((item) => (item.id === userId ? updated : item)));
      this.usersNotice.set(`Reactivated ${updated.email}.`);
      this.localDiagnostics.log(LogLevel.Info, 'users', `Reactivated user ${userId}.`);
    } catch (err) {
      this.localDiagnostics.logError('users', err);
      this.usersError.set(err instanceof Error ? err.message : 'Unable to reactivate user.');
    } finally {
      this.usersBusy.set(false);
    }
  }
}
