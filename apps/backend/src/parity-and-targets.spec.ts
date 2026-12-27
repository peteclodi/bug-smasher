import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BugPlatform,
  BugPriority,
  CommentAuthorType,
  LogLevel,
  McpScope,
  ReportType,
  UserRole,
  UserStatus,
} from '@bug-smasher/shared';
import {
  createApp,
  InMemoryBugRepository,
  loadConfig,
  LOCAL_DEV_SEED_PROJECTS,
  LocalFsArtifactStorage,
  RepositoryMode,
  seedLocalDevProjects,
} from './index.js';
import { invokeMcpToolForAdmin, McpToolName } from './mcp/mcp-server.js';
import { BugService } from './application/bug-service.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-parity-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('InMemoryBugRepository local dev disk persistence', () => {
  it('persists projects, bugs, telemetry, comments, mcpKeys, users, sessions, and auditLogs across reload', async () => {
    const tmpDir = createTempDir();
    const snapshotPath = path.join(tmpDir, 'nested', 'local-dev-db.json');

    const repo1 = new InMemoryBugRepository({ snapshotFilePath: snapshotPath });
    const storage = new LocalFsArtifactStorage({
      sandboxDir: tmpDir,
      uploadTokenSecret: 'test-upload-secret-1234567890abcdef',
    });
    const service1 = new BugService(repo1, storage);

    const project = await service1.createProject(
      {
        name: 'Bug Smasher Admin',
        slug: 'bug-smasher-admin',
        platform: BugPlatform.Web,
        targets: ['Admin App', 'Bug Smasher Widget'],
        widgetConfig: { allowedOrigins: ['http://127.0.0.1:4300'] },
      },
      { id: 'u1', name: 'Tester', type: CommentAuthorType.User },
    );

    const created = await service1.createAdminReport(
      project,
      {
        projectId: project.id,
        reportType: ReportType.Bug,
        reportTarget: 'Bug Smasher Widget',
        title: 'Survives restart',
        description: 'Persisted to local-dev-db.json',
        priority: BugPriority.P2,
      },
      { id: 'u1', name: 'Tester', type: CommentAuthorType.User },
      'tester@example.com',
      'http://127.0.0.1:5000',
    );

    await repo1.saveBugTelemetry({
      bugId: created.bugId,
      projectId: project.id,
      appLogs: [
        {
          timestamp: new Date().toISOString(),
          level: LogLevel.Error,
          source: 'test',
          message: 'persisted error log',
        },
      ],
      networkLogs: [],
      updatedAt: new Date().toISOString(),
    });
    await service1.addComment(created.bugId, 'Persisted comment', {
      id: 'u1',
      name: 'Tester',
      type: CommentAuthorType.User,
    });
    const mcpKey = await service1.createMcpKey(
      {
        projectIds: [project.id],
        name: 'Persisted Key',
        scopes: [McpScope.Read],
        createdBy: 'u1',
      },
      { id: 'u1', name: 'Tester', type: CommentAuthorType.User },
    );
    await repo1.upsertUser({
      id: 'usr_persisted',
      uid: 'uid_persisted',
      email: 'persisted@example.com',
      displayName: 'Persisted User',
      role: UserRole.Admin,
      status: UserStatus.Active,
      projectIds: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await repo1.createSession({
      id: 'sess_persisted',
      user: {
        uid: 'uid_persisted',
        userId: 'usr_persisted',
        email: 'persisted@example.com',
        displayName: 'Persisted User',
        role: UserRole.Admin,
        status: UserStatus.Active,
        projectIds: null,
        permissions: [],
        isAdmin: true,
      },
      csrfToken: 'csrf_123',
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    expect(fs.existsSync(snapshotPath)).toBe(true);

    // Reload from disk into a fresh InMemoryBugRepository instance
    const repo2 = new InMemoryBugRepository({ snapshotFilePath: snapshotPath });
    const reloadedProject = await repo2.getProjectBySlug('bug-smasher-admin');
    expect(reloadedProject?.id).toBe(project.id);
    expect(reloadedProject?.targets).toEqual(['Admin App', 'Bug Smasher Widget']);

    const reloadedBug = await repo2.getBugById(created.bugId);
    expect(reloadedBug?.title).toBe('Survives restart');
    expect(reloadedBug?.reportTarget).toBe('Bug Smasher Widget');

    const reloadedTelemetry = await repo2.getBugTelemetry(created.bugId);
    expect(reloadedTelemetry?.appLogs).toHaveLength(1);
    expect(reloadedTelemetry?.appLogs[0]?.message).toBe('persisted error log');

    const reloadedComments = await repo2.listComments(created.bugId);
    expect(reloadedComments).toHaveLength(1);
    expect(reloadedComments[0]?.body).toBe('Persisted comment');

    const reloadedKey = await repo2.getMcpKeyById(mcpKey.key.id);
    expect(reloadedKey?.name).toBe('Persisted Key');

    const reloadedUser = await repo2.getUserByEmail('persisted@example.com');
    expect(reloadedUser?.id).toBe('usr_persisted');

    const reloadedSession = await repo2.getSession('sess_persisted');
    expect(reloadedSession?.csrfToken).toBe('csrf_123');

    const reloadedAudits = await repo2.listAuditLogs(project.id);
    expect(reloadedAudits.length).toBeGreaterThanOrEqual(2);
  });

  it('starts cleanly when snapshot file contains invalid JSON', async () => {
    const tmpDir = createTempDir();
    const snapshotPath = path.join(tmpDir, 'corrupt.json');
    fs.writeFileSync(snapshotPath, '{not valid json', 'utf8');

    const repo = new InMemoryBugRepository({ snapshotFilePath: snapshotPath });
    expect(await repo.listProjects()).toEqual([]);
  });
});

describe('Local dev 4-project seed parity & idempotency', () => {
  it('seeds all 4 dev/hosted projects with targets and skips existing slugs on reload', async () => {
    const tmpDir = createTempDir();
    const snapshotPath = path.join(tmpDir, 'local-dev-db.json');
    const storage = new LocalFsArtifactStorage({
      sandboxDir: tmpDir,
      uploadTokenSecret: 'test-upload-secret-1234567890abcdef',
    });
    const baseConfig = {
      ...loadConfig({ NODE_ENV: 'development', REPOSITORY_MODE: RepositoryMode.InMemory }),
      isProduction: false,
      repositoryMode: RepositoryMode.InMemory,
      localStorageDir: tmpDir,
      selfWidgetProjectId: undefined,
      selfWidgetIngestKey: undefined,
    };

    const repo1 = new InMemoryBugRepository({ snapshotFilePath: snapshotPath });
    const config1 = await seedLocalDevProjects(repo1, storage, baseConfig);

    const seededProjects = await repo1.listProjects();
    expect(seededProjects).toHaveLength(LOCAL_DEV_SEED_PROJECTS.length);

    const bySlug = new Map(seededProjects.map((p) => [p.slug, p]));
    expect(bySlug.get('bug-smasher-admin')?.targets).toEqual([
      'Admin App',
      'Bug Smasher Widget',
      'Backend API',
      'MCP Server',
    ]);
    expect(bySlug.get('gravitation-web')?.platform).toBe(BugPlatform.Wasm);
    expect(bySlug.get('gravitation-web')?.targets).toEqual([
      'Web App',
      'WASM Engine',
      'Windows Native',
      'Android Native',
    ]);
    expect(bySlug.get('path-logic')?.targets).toEqual([
      'Web App',
      'Simulation Engine',
      'UI / Controls',
    ]);
    expect(bySlug.get('3d-planner')?.targets).toEqual([
      'Web App',
      '3D Viewport',
      'Floorplan Editor',
    ]);

    expect(config1.selfWidgetProjectId).toBe(bySlug.get('bug-smasher-admin')?.id);
    expect(config1.selfWidgetIngestKey).toMatch(/^bs_ing_/);
    expect(bySlug.get('bug-smasher-admin')?.widgetConfig.allowedOrigins).toContain(
      'http://127.0.0.1:4300',
    );
    expect(bySlug.get('3d-planner')?.widgetConfig.allowedOrigins).toContain(
      'http://localhost:4600',
    );
    for (const project of seededProjects) {
      for (const origin of project.widgetConfig.allowedOrigins) {
        expect(origin).not.toMatch(/:(4200|4201|5173|4173)\b/);
      }
    }

    // Reload from snapshot and re-run seeder -> strictly idempotent (same IDs, no duplicates, self-widget key reused without rotation)
    const repo2 = new InMemoryBugRepository({ snapshotFilePath: snapshotPath });
    const config2 = await seedLocalDevProjects(repo2, storage, baseConfig);
    const afterReload = await repo2.listProjects();
    expect(afterReload).toHaveLength(4);
    expect(afterReload.find((p) => p.slug === 'bug-smasher-admin')?.id).toBe(
      bySlug.get('bug-smasher-admin')?.id,
    );
    expect(config2.selfWidgetProjectId).toBe(config1.selfWidgetProjectId);
    expect(config2.selfWidgetIngestKey).toBe(config1.selfWidgetIngestKey);

    // Simulate upgrading an existing local-dev-db.json without local-self-widget-key.json
    fs.unlinkSync(path.join(tmpDir, 'local-self-widget-key.json'));
    const repo3 = new InMemoryBugRepository({ snapshotFilePath: snapshotPath });
    const config3 = await seedLocalDevProjects(repo3, storage, baseConfig);
    expect(config3.selfWidgetProjectId).toBe(config1.selfWidgetProjectId);
    expect(config3.selfWidgetIngestKey).toMatch(/^bs_ing_/);
    expect(config3.selfWidgetIngestKey).not.toBe(config1.selfWidgetIngestKey);

    // Subsequent reload reuses the newly persisted rotated key
    const repo4 = new InMemoryBugRepository({ snapshotFilePath: snapshotPath });
    const config4 = await seedLocalDevProjects(repo4, storage, baseConfig);
    expect(config4.selfWidgetProjectId).toBe(config1.selfWidgetProjectId);
    expect(config4.selfWidgetIngestKey).toBe(config3.selfWidgetIngestKey);
  });
});

describe('Project targets validation, filtering & MCP exposure', () => {
  async function authenticateAdmin(app: Awaited<ReturnType<typeof createApp>>) {
    const csrfRes = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
    const csrfBody = csrfRes.json() as { csrfToken: string };
    const csrfCookie = csrfRes.cookies.find((c) => c.name.includes('csrf'));
    const sessionRes = await app.inject({
      method: 'POST',
      url: '/api/auth/session',
      headers: {
        'x-csrf-token': csrfBody.csrfToken,
        cookie: `${csrfCookie?.name}=${csrfCookie?.value}`,
      },
      payload: { idToken: 'dev-admin:admin@bugsmasher.dev' },
    });
    expect(sessionRes.statusCode).toBe(201);
    const sessionBody = sessionRes.json() as { csrfToken: string };
    const cookieHeader = sessionRes.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    return { csrfToken: sessionBody.csrfToken, cookieHeader };
  }

  it('enforces project targets on admin & ingest creation, supports PATCH targets, filtering, and MCP search/get', async () => {
    const tmpDir = createTempDir();
    const repository = new InMemoryBugRepository();
    const storage = new LocalFsArtifactStorage({
      sandboxDir: tmpDir,
      uploadTokenSecret: 'test-upload-secret-1234567890abcdef',
    });
    const app = await createApp({
      repository,
      storage,
      config: {
        isProduction: false,
        cookieSecure: false,
        adminEmails: ['admin@bugsmasher.dev'],
        adminAllowedOrigins: ['http://127.0.0.1:4300'],
      },
    });

    try {
      const auth = await authenticateAdmin(app);

      // Create project with targets
      const createProjRes = await app.inject({
        method: 'POST',
        url: '/api/v1/projects',
        headers: {
          'x-csrf-token': auth.csrfToken,
          cookie: auth.cookieHeader,
        },
        payload: {
          name: 'Bug Smasher Admin',
          slug: 'bug-smasher-admin',
          platform: BugPlatform.Web,
          targets: ['Admin App', 'Bug Smasher Widget'],
        },
      });
      expect(createProjRes.statusCode).toBe(201);
      const createdProj = createProjRes.json() as {
        id: string;
        ingestKey: string;
        targets: string[];
      };
      expect(createdProj.targets).toEqual(['Admin App', 'Bug Smasher Widget']);

      // PATCH targets
      const patchProjRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/projects/${createdProj.id}`,
        headers: {
          'x-csrf-token': auth.csrfToken,
          cookie: auth.cookieHeader,
        },
        payload: {
          targets: ['Admin App', 'Bug Smasher Widget', 'Backend API'],
        },
      });
      expect(patchProjRes.statusCode).toBe(200);
      expect((patchProjRes.json() as { targets: string[] }).targets).toEqual([
        'Admin App',
        'Bug Smasher Widget',
        'Backend API',
      ]);

      // Reject invalid reportTarget on admin ad-hoc create (400)
      const invalidAdminRes = await app.inject({
        method: 'POST',
        url: '/api/v1/bugs',
        headers: {
          'x-csrf-token': auth.csrfToken,
          cookie: auth.cookieHeader,
        },
        payload: {
          projectId: createdProj.id,
          title: 'Invalid target',
          reportTarget: 'Unknown Target',
          priority: BugPriority.P3,
        },
      });
      expect(invalidAdminRes.statusCode).toBe(400);

      // Accept valid reportTarget on admin ad-hoc create (201)
      const validAdminRes = await app.inject({
        method: 'POST',
        url: '/api/v1/bugs',
        headers: {
          'x-csrf-token': auth.csrfToken,
          cookie: auth.cookieHeader,
        },
        payload: {
          projectId: createdProj.id,
          title: 'Valid widget target bug',
          reportTarget: 'Bug Smasher Widget',
          priority: BugPriority.P2,
        },
      });
      expect(validAdminRes.statusCode).toBe(201);
      const adminBugId = (validAdminRes.json() as { bugId: string }).bugId;

      // Reject invalid reportTarget on public ingest (400)
      const invalidIngestRes = await app.inject({
        method: 'POST',
        url: '/api/v1/ingest/bugs',
        headers: { 'x-bug-smasher-key': createdProj.ingestKey },
        payload: {
          title: 'Bad ingest target',
          description: 'desc',
          priority: BugPriority.P3,
          platform: BugPlatform.Web,
          reportTarget: 'Does Not Exist',
          environment: { platform: BugPlatform.Web },
          artifacts: [],
        },
      });
      expect(invalidIngestRes.statusCode).toBe(400);

      // Accept valid reportTarget on public ingest (201)
      const validIngestRes = await app.inject({
        method: 'POST',
        url: '/api/v1/ingest/bugs',
        headers: { 'x-bug-smasher-key': createdProj.ingestKey },
        payload: {
          title: 'Valid API target bug',
          description: 'desc',
          priority: BugPriority.P3,
          platform: BugPlatform.Web,
          reportTarget: 'Backend API',
          environment: { platform: BugPlatform.Web },
          artifacts: [],
        },
      });
      expect(validIngestRes.statusCode).toBe(201);

      // Filter by reportTarget via REST API
      const filteredRes = await app.inject({
        method: 'GET',
        url: `/api/v1/bugs?projectId=${createdProj.id}&reportTarget=${encodeURIComponent('Bug Smasher Widget')}`,
        headers: { cookie: auth.cookieHeader },
      });
      expect(filteredRes.statusCode).toBe(200);
      const filteredBody = filteredRes.json() as {
        bugs: Array<{ id: string; reportTarget?: string }>;
      };
      expect(filteredBody.bugs).toHaveLength(1);
      expect(filteredBody.bugs[0]?.id).toBe(adminBugId);
      expect(filteredBody.bugs[0]?.reportTarget).toBe('Bug Smasher Widget');

      // Verify MCP search_bugs & get_bug_details expose and filter by reportTarget
      const bugService = new BugService(repository, storage);
      const adminUser = {
        uid: 'u-admin',
        userId: 'u-admin',
        email: 'admin@bugsmasher.dev',
        displayName: 'Admin',
        role: UserRole.Admin,
        status: UserStatus.Active,
        projectIds: null,
        permissions: [],
        isAdmin: true,
      };
      const searchMcp = await invokeMcpToolForAdmin(
        bugService,
        'http://127.0.0.1:5000',
        adminUser,
        McpToolName.SearchBugs,
        { projectId: createdProj.id, reportTarget: 'Bug Smasher Widget' },
      );
      expect(searchMcp.invocation.ok).toBe(true);
      const searchText = searchMcp.result.content.find((c) => c.type === 'text');
      const searchParsed = JSON.parse(
        searchText && 'text' in searchText ? searchText.text : '{}',
      ) as { count: number; bugs: Array<{ id: string; reportTarget?: string }> };
      expect(searchParsed.count).toBe(1);
      expect(searchParsed.bugs[0]?.reportTarget).toBe('Bug Smasher Widget');

      const detailMcp = await invokeMcpToolForAdmin(
        bugService,
        'http://127.0.0.1:5000',
        adminUser,
        McpToolName.GetBugDetails,
        { bugId: adminBugId },
      );
      expect(detailMcp.invocation.ok).toBe(true);
      const detailText = detailMcp.result.content.find((c) => c.type === 'text');
      const detailParsed = JSON.parse(
        detailText && 'text' in detailText ? detailText.text : '{}',
      ) as { bug: { reportTarget?: string } };
      expect(detailParsed.bug.reportTarget).toBe('Bug Smasher Widget');
    } finally {
      await app.close();
    }
  });
});
