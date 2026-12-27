import '@angular/compiler';
import {
  createEnvironmentInjector,
  type EnvironmentInjector,
  Injector,
  NgZone,
  ɵChangeDetectionScheduler,
  ɵEffectScheduler,
  ɵINJECTOR_SCOPE,
  ɵNoopNgZone,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  McpScope,
  ReportType,
  UserRole,
  UserStatus,
  WidgetCorner,
  WidgetTheme,
} from '@bug-smasher/shared/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminAuthPort } from '../domain/admin-ports';
import {
  AdminRoute,
  formatMcpClientConfig,
  formatWidgetSnippet,
  InspectorTab,
  maskEmailAddress,
  McpClientKind,
  McpToolName,
  SnippetPlatform,
  WasmFilterMode,
} from '../domain/view-models';
import { parseFirebaseRuntimeConfig } from '../infrastructure/firebase-config';
import {
  AdminApiError,
  AdminBffHttpClient,
  HttpMethod,
} from '../infrastructure/http-admin.adapters';
import {
  createDemoProjects,
  provideMockAdminAdapters,
} from '../infrastructure/mock-admin.adapters';
import { AdminStore } from './admin.store';
import { SecuritySessionState } from './security-session.state';
import { CreateReportDialogComponent } from '../ui/components/create-report-dialog.component';
import { runInInjectionContext } from '@angular/core';

interface FakeRouter {
  navigatedUrls: string[];
  navigateByUrl: (url: string) => Promise<boolean>;
}

function createTestHarness(): {
  injector: EnvironmentInjector;
  store: AdminStore;
  security: SecuritySessionState;
  router: FakeRouter;
} {
  const fakeRouter: FakeRouter = {
    navigatedUrls: [],
    navigateByUrl: async (url: string): Promise<boolean> => {
      fakeRouter.navigatedUrls.push(url);
      return true;
    },
  };

  let injectorRef: EnvironmentInjector | null = null;
  const scheduler: ɵChangeDetectionScheduler = {
    runningTick: false,
    notify(): void {
      queueMicrotask(() => {
        injectorRef?.get(ɵEffectScheduler).flush();
      });
    },
  };

  const injector = createEnvironmentInjector(
    [
      { provide: ɵINJECTOR_SCOPE, useValue: 'root' },
      { provide: NgZone, useClass: ɵNoopNgZone },
      { provide: ɵChangeDetectionScheduler, useValue: scheduler },
      ...provideMockAdminAdapters(),
      SecuritySessionState,
      AdminBffHttpClient,
      AdminStore,
      { provide: Router, useValue: fakeRouter },
    ],
    Injector.NULL as EnvironmentInjector,
  );
  injectorRef = injector;

  return {
    injector,
    store: injector.get(AdminStore),
    security: injector.get(SecuritySessionState),
    router: fakeRouter,
  };
}

async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 15);
  });
}

describe('AdminStore & Hexagonal Application Layer', () => {
  let injector: EnvironmentInjector | null = null;

  afterEach(() => {
    injector?.destroy();
    injector = null;
    vi.restoreAllMocks();
  });

  it('initializes authenticated session, loads projects & bugs, and keeps CSRF strictly in memory', async () => {
    const harness = createTestHarness();
    injector = harness.injector;

    await harness.store.initializeSession();
    await flushMicrotasks();

    expect(harness.store.isAuthenticated()).toBe(true);
    expect(harness.store.sessionUser()?.maskedEmail).toBe('pe***@bugsmasher.dev');
    expect(harness.store.getCsrfToken()).toBe('csrf_mem_demo_9f8e7d6c5b4a');
    expect(harness.store.projects().length).toBe(2);
    expect(harness.store.allBugs().length).toBe(4);
  });

  it('filters bugs reactively across platform, severity, status, WASM error mode, and search query', async () => {
    const harness = createTestHarness();
    injector = harness.injector;

    await harness.store.initializeSession();
    await flushMicrotasks();

    expect(harness.store.filteredBugs().length).toBe(4);

    harness.store.updateFilters({ platform: BugPlatform.Windows });
    expect(harness.store.filteredBugs().map((b) => b.id)).toEqual(['bug-win-dx12-003']);

    harness.store.resetFilters();
    harness.store.updateFilters({ wasmFilter: WasmFilterMode.HasWasmError });
    expect(harness.store.filteredBugs().map((b) => b.id)).toEqual(['bug-wasm-panic-001']);

    harness.store.resetFilters();
    harness.store.updateFilters({
      severity: BugSeverity.High,
      status: BugStatus.InProgress,
    });
    expect(harness.store.filteredBugs().map((b) => b.id)).toEqual(['bug-web-checkout-002']);

    harness.store.resetFilters();
    harness.store.updateFilters({ query: 'foldable' });
    expect(harness.store.filteredBugs().map((b) => b.id)).toEqual(['bug-android-vk-004']);
  });

  it('selects captured overlay objects via linkedSignal and updates comments & inspector tabs', async () => {
    const harness = createTestHarness();
    injector = harness.injector;

    await harness.store.initializeSession();
    await flushMicrotasks();

    await harness.store.openBugDetail('bug-wasm-panic-001');
    await flushMicrotasks();

    // Defaults to first captured object in marquee group
    expect(harness.store.capturedObjects().length).toBe(3);
    expect(harness.store.selectedOverlayObject()?.id).toBe('obj-voxel-canvas');

    // Selecting second overlay box updates active object
    harness.store.selectOverlayObject('obj-shader-panel');
    expect(harness.store.selectedOverlayObject()?.id).toBe('obj-shader-panel');
    expect(harness.store.selectedOverlayObject()?.attributes['bindGroupStatus']).toBe(
      'overflow_trap',
    );

    // Tab switching & log filtering
    harness.store.setInspectorTab(InspectorTab.AppLogs);
    expect(harness.store.activeInspectorTab()).toBe(InspectorTab.AppLogs);
    expect(harness.store.filteredAppLogs().length).toBe(4);

    // Submitting a comment increments comment list
    const beforeCount = harness.store.bugComments().length;
    await harness.store.submitComment('Verified fix in PR #42');
    expect(harness.store.bugComments().length).toBe(beforeCount + 1);
    expect(harness.store.bugComments().at(-1)?.body).toBe('Verified fix in PR #42');
  });

  it('clears all in-memory tokens, bugs, projects, and one-time secrets on logout and redirects to /login', async () => {
    const harness = createTestHarness();
    injector = harness.injector;

    await harness.store.initializeSession();
    await flushMicrotasks();

    await harness.store.rotateActiveProjectIngestKey();
    await harness.store.createMcpKey('Temp Key', [McpScope.Read]);
    expect(harness.store.oneTimeIngestSecret()).not.toBeNull();
    expect(harness.store.oneTimeMcpSecret()).not.toBeNull();

    await harness.store.logout();

    expect(harness.store.isAuthenticated()).toBe(false);
    expect(harness.store.sessionUser()).toBeNull();
    expect(harness.store.getCsrfToken()).toBeNull();
    expect(harness.store.projects()).toEqual([]);
    expect(harness.store.allBugs()).toEqual([]);
    expect(harness.store.mcpKeys()).toEqual([]);
    expect(harness.store.oneTimeIngestSecret()).toBeNull();
    expect(harness.store.oneTimeMcpSecret()).toBeNull();
    expect(harness.router.navigatedUrls).toContain(`/${AdminRoute.Login}`);
  });

  it('updates live draftWidgetConfig via linkedSignal and formats Web, WASM, Windows, and Android snippets', async () => {
    const harness = createTestHarness();
    injector = harness.injector;

    await harness.store.initializeSession();
    await flushMicrotasks();

    harness.store.updateDraftWidgetConfig({
      corner: WidgetCorner.TopLeft,
      theme: WidgetTheme.Light,
      hotkey: 'Ctrl+Shift+K',
      captureNetwork: false,
    });

    expect(harness.store.generatedSnippet()).toContain("corner: 'top_left'");
    expect(harness.store.generatedSnippet()).toContain('captureNetwork: false');

    harness.store.setSnippetPlatform(SnippetPlatform.RustWasm);
    expect(harness.store.generatedSnippet()).toContain('WasmTelemetryBridge::builder');
    expect(harness.store.generatedSnippet()).toContain('.hotkey("Ctrl+Shift+K")');

    harness.store.setSnippetPlatform(SnippetPlatform.WindowsNative);
    expect(harness.store.generatedSnippet()).toContain('Corner::from_wire("top_left")');
    expect(harness.store.generatedSnippet()).toContain('attach_minidump_handler(true)');

    harness.store.setSnippetPlatform(SnippetPlatform.AndroidNative);
    expect(harness.store.generatedSnippet()).toContain('BugSmasherClient::for_android');
    expect(harness.store.generatedSnippet()).toContain('overlay_theme: "light"');
  });

  it('executes MCP playground tools and validates malformed JSON arguments safely', async () => {
    const harness = createTestHarness();
    injector = harness.injector;

    await harness.store.initializeSession();
    await flushMicrotasks();

    harness.store.setMcpArgumentsJson('{ invalid json');
    await harness.store.runMcpPlaygroundTool();
    expect(harness.store.mcpPlaygroundError()).toContain('valid JSON');

    harness.store.selectMcpTool(McpToolName.SearchBugs);
    await harness.store.runMcpPlaygroundTool();
    expect(harness.store.mcpPlaygroundError()).toBeNull();
    expect(harness.store.lastPlaygroundExecution()?.result.ok).toBe(true);
    expect(harness.store.lastPlaygroundExecution()?.formattedPayload).toContain(
      'bug-wasm-panic-001',
    );
  });

  it('surfaces ACCESS_REQUEST_PENDING notice on sign-in without setting error or session', async () => {
    const harness = createTestHarness();
    injector = harness.injector;
    const authPort = harness.injector.get(AdminAuthPort);
    vi.spyOn(authPort, 'signInWithGoogle').mockRejectedValue(
      new AdminApiError(
        403,
        'Your access request is pending administrator approval.',
        'ACCESS_REQUEST_PENDING',
      ),
    );

    const ok = await harness.store.signInWithGoogle();
    expect(ok).toBe(false);
    expect(harness.store.isAuthenticated()).toBe(false);
    expect(harness.store.authError()).toBeNull();
    expect(harness.store.authPendingNotice()).toContain('pending administrator approval');
  });

  it('approves, rejects, pre-adds, suspends, and reactivates users reactively', async () => {
    const harness = createTestHarness();
    injector = harness.injector;

    await harness.store.initializeSession();
    await flushMicrotasks();

    expect(harness.store.canManageUsers()).toBe(true);
    expect(harness.store.pendingRequestCount()).toBe(1);
    expect(harness.store.pendingUsers()[0]?.email).toBe('harry.clodi@gmail.com');

    // Approve Harry as Triager
    await harness.store.approveUser('usr-pending-harry', UserRole.Triager, ['proj-voxel-engine']);
    expect(harness.store.pendingRequestCount()).toBe(0);
    const harry = harness.store.users().find((u) => u.id === 'usr-pending-harry');
    expect(harry?.status).toBe(UserStatus.Active);
    expect(harry?.role).toBe(UserRole.Triager);
    expect(harry?.projectIds).toEqual(['proj-voxel-engine']);

    // Pre-add a Viewer
    const added = await harness.store.preAddUser({
      email: 'qa@voxelforge.dev',
      displayName: 'QA Analyst',
      role: UserRole.Viewer,
      projectIds: null,
    });
    expect(added).toBe(true);
    const qa = harness.store.users().find((u) => u.email === 'qa@voxelforge.dev');
    expect(qa?.status).toBe(UserStatus.Active);
    expect(qa?.role).toBe(UserRole.Viewer);

    // Suspend and reactivate Sam
    await harness.store.suspendUser('usr-triager-sam');
    expect(harness.store.users().find((u) => u.id === 'usr-triager-sam')?.status).toBe(
      UserStatus.Suspended,
    );
    await harness.store.reactivateUser('usr-triager-sam');
    expect(harness.store.users().find((u) => u.id === 'usr-triager-sam')?.status).toBe(
      UserStatus.Active,
    );

    // Reject QA user
    await harness.store.rejectUser(qa!.id);
    expect(harness.store.users().find((u) => u.id === qa!.id)?.status).toBe(UserStatus.Rejected);
  });
});

describe('AdminBffHttpClient Security & CSRF Enforcement', () => {
  let injector: EnvironmentInjector | null = null;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    injector?.destroy();
    injector = null;
  });

  it('injects X-CSRF-Token and credentials: include on mutating requests and omits CSRF header on GET', async () => {
    const harness = createTestHarness();
    injector = harness.injector;
    const http = harness.injector.get(AdminBffHttpClient);
    harness.security.setCsrfToken('csrf_token_alpha_123');

    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await http.requestJson('/api/admin/bugs', HttpMethod.Get);
    await http.requestJson('/api/admin/projects', HttpMethod.Post, { name: 'Demo' });

    expect(calls[0]?.init?.credentials).toBe('include');
    const getHeaders = calls[0]?.init?.headers as Record<string, string>;
    expect(getHeaders['X-CSRF-Token']).toBeUndefined();

    expect(calls[1]?.init?.credentials).toBe('include');
    const postHeaders = calls[1]?.init?.headers as Record<string, string>;
    expect(postHeaders['X-CSRF-Token']).toBe('csrf_token_alpha_123');
  });

  it('purges memory state and redirects to /login on HTTP 401 Unauthorized', async () => {
    const harness = createTestHarness();
    injector = harness.injector;
    await harness.store.initializeSession();
    await flushMicrotasks();

    const http = harness.injector.get(AdminBffHttpClient);
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await expect(
      http.requestJson('/api/admin/projects', HttpMethod.Post, {}),
    ).rejects.toBeInstanceOf(AdminApiError);

    expect(harness.store.isAuthenticated()).toBe(false);
    expect(harness.store.getCsrfToken()).toBeNull();
    expect(harness.router.navigatedUrls).toContain(`/${AdminRoute.Login}`);
  });
});

describe('Domain Formatters, PII Masking & Firebase Runtime Config', () => {
  it('masks PII email addresses safely', () => {
    expect(maskEmailAddress('elena.vance@voxelforge.dev')).toBe('el***@voxelforge.dev');
    expect(maskEmailAddress('a@b.co')).toBe('a***@b.co');
    expect(maskEmailAddress('invalid')).toBe('***');
  });

  it('formats MCP client configurations and multi-platform widget snippets deterministically', () => {
    const project = createDemoProjects()[0]!;
    const snippet = formatWidgetSnippet(
      SnippetPlatform.AngularWeb,
      project,
      project.widgetConfig,
      'https://bug-smasher-ce9fb.web.app',
    );
    expect(snippet).toContain('mountBugSmasherWidget');
    expect(snippet).toContain("endpoint: 'https://bug-smasher-ce9fb.web.app'");
    expect(snippet).not.toContain('/api/v1/ingest/bugs');

    const antigravityCfg = formatMcpClientConfig(
      McpClientKind.Antigravity,
      'https://bug-smasher-ce9fb.web.app/mcp',
      'bsm_live_test',
    );
    expect(antigravityCfg).toContain('Bearer bsm_live_test');

    const claudeCfg = formatMcpClientConfig(
      McpClientKind.ClaudeDesktop,
      'https://bug-smasher-ce9fb.web.app/mcp',
      'bsm_live_test',
    );
    expect(claudeCfg).toContain('@bug-smasher/mcp-stdio');
  });

  it('parses runtime Firebase config safely without hardcoded fallback secrets', () => {
    const unconfigured = parseFirebaseRuntimeConfig({ configured: false });
    expect(unconfigured.configured).toBe(false);
    expect(unconfigured.apiKey).toBeUndefined();

    const valid = parseFirebaseRuntimeConfig({
      apiKey: 'AIzaRuntimeInjectedKeyOnly',
      authDomain: 'bug-smasher-ce9fb.firebaseapp.com',
      projectId: 'bug-smasher-ce9fb',
    });
    expect(valid.configured).toBe(true);
    expect(valid.authDomain).toBe('bug-smasher-ce9fb.firebaseapp.com');
  });

  it('creates multi-project and all-projects MCP keys and lists them across active project switches', async () => {
    const harness = createTestHarness();
    await harness.store.initializeSession();
    await flushMicrotasks();

    await harness.store.createMcpKey(
      'Multi Key',
      [McpScope.Read, McpScope.Triage],
      ['proj-voxel-engine', 'proj-native-cad'],
    );
    expect(harness.store.oneTimeMcpSecret()?.summary.projectId).toBe('multi');
    expect(harness.store.oneTimeMcpSecret()?.summary.projectIds).toEqual([
      'proj-voxel-engine',
      'proj-native-cad',
    ]);

    await harness.store.createMcpKey('Global Key', [McpScope.Read], null);
    expect(harness.store.oneTimeMcpSecret()?.summary.projectId).toBe('*');
    expect(harness.store.oneTimeMcpSecret()?.summary.projectIds).toBeNull();

    await harness.store.selectActiveProject('proj-native-cad');
    const names = harness.store.mcpKeys().map((k) => k.name);
    expect(names).toContain('Multi Key');
    expect(names).toContain('Global Key');
    harness.injector.destroy();
  });

  it('updates project targets and creates ad-hoc reports with reportTarget', async () => {
    const harness = createTestHarness();
    try {
      await harness.store.initializeSession();
      await flushMicrotasks();

      const updated = await harness.store.updateProjectTargets('proj-voxel-engine', [
        'Admin App',
        'Bug Smasher Widget',
      ]);
      expect(updated.targets).toEqual(['Admin App', 'Bug Smasher Widget']);
      expect(harness.store.projectSaveNotice()).toBe('Project report targets saved.');

      const created = await harness.store.createAdHocReport({
        projectId: 'proj-voxel-engine',
        reportType: ReportType.Bug,
        reportTarget: 'Bug Smasher Widget',
        title: 'Widget target bug',
        description: 'Filed against Bug Smasher Widget',
        priority: BugPriority.P2,
      });
      expect(created?.reportTarget).toBe('Bug Smasher Widget');
    } finally {
      harness.injector.destroy();
    }
  });

  it('reactively updates availableTargets in CreateReportDialogComponent when switching projects', async () => {
    const harness = createTestHarness();
    try {
      await harness.store.initializeSession();
      await flushMicrotasks();

      await harness.store.createProject({
        name: 'No Targets App',
        slug: 'no-targets-app',
        platform: BugPlatform.Web,
        allowedOrigins: ['http://127.0.0.1:4200'],
      });

      const dialog = runInInjectionContext(
        harness.injector,
        () => new CreateReportDialogComponent(),
      );
      dialog.onProjectChange('proj-voxel-engine');
      expect(dialog.availableTargets()).toContain('Bug Smasher Widget');

      dialog.reportTarget.set('Bug Smasher Widget');
      expect(dialog.reportTarget()).toBe('Bug Smasher Widget');

      // Switching to another project with different targets clears incompatible selection
      dialog.onProjectChange('proj-native-cad');
      expect(dialog.availableTargets()).toContain('Windows Native');
      expect(dialog.availableTargets()).not.toContain('Bug Smasher Widget');
      expect(dialog.reportTarget()).toBe('');

      // Switching to a project without configured targets hides selector (empty array)
      dialog.onProjectChange('proj-no-targets-app');
      expect(dialog.availableTargets()).toEqual([]);
      expect(dialog.reportTarget()).toBe('');
    } finally {
      harness.injector.destroy();
    }
  });
});
