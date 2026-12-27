import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from '@google-cloud/firestore';
import type { Storage } from '@google-cloud/storage';
import {
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  CommentAuthorType,
  ReportSource,
  ReportType,
  type AuditLogEntry,
  type BugReport,
} from '@bug-smasher/shared';
import {
  API_VERSION,
  AuthMode,
  createApp,
  HealthStatus,
  InMemoryBugRepository,
  LocalFsArtifactStorage,
  ReadinessCheckStatus,
  registerGracefulShutdown,
  RepositoryMode,
  StorageMode,
  type ClosableApp,
  type SignalTarget,
} from './index.js';
import {
  FirestoreBugRepository,
  MAX_AUDIT_LOG_LIMIT,
  MAX_BUG_SEARCH_SCAN_LIMIT,
} from './infrastructure/firestore-repository.js';
import { GcsArtifactStorage } from './infrastructure/gcs-storage.js';

type RecordedCall =
  | { op: 'collection'; name: string }
  | { op: 'where'; field: string; operator: string; value: unknown }
  | { op: 'orderBy'; field: string; direction: string }
  | { op: 'limit'; value: number }
  | { op: 'select'; fields: string[] }
  | { op: 'get' };

interface FakeSnapshotDoc {
  data(): Record<string, unknown>;
}

class FakeFirestoreQuery {
  private readonly rows: Record<string, unknown>[];
  private readonly calls: RecordedCall[];
  private readonly failOnGet?: Error;

  public constructor(rows: Record<string, unknown>[], calls: RecordedCall[], failOnGet?: Error) {
    this.rows = rows;
    this.calls = calls;
    this.failOnGet = failOnGet;
  }

  public where(field: string, operator: string, value: unknown): FakeFirestoreQuery {
    this.calls.push({ op: 'where', field, operator, value });
    const filtered = this.rows.filter((row) => {
      const candidate = row[field];
      if (operator === '==') {
        return candidate === value;
      }
      if (operator === 'in' && Array.isArray(value)) {
        return value.includes(candidate);
      }
      throw new Error(`Unsupported fake Firestore operator: ${operator}`);
    });
    return new FakeFirestoreQuery(filtered, this.calls, this.failOnGet);
  }

  public orderBy(field: string, direction: 'asc' | 'desc' = 'asc'): FakeFirestoreQuery {
    this.calls.push({ op: 'orderBy', field, direction });
    const sorted = [...this.rows].sort((a, b) => {
      const left = String(a[field] ?? '');
      const right = String(b[field] ?? '');
      return direction === 'desc' ? right.localeCompare(left) : left.localeCompare(right);
    });
    return new FakeFirestoreQuery(sorted, this.calls, this.failOnGet);
  }

  public limit(count: number): FakeFirestoreQuery {
    this.calls.push({ op: 'limit', value: count });
    // Faithfully slices in current row order so omitting orderBy() before limit() fails tests.
    return new FakeFirestoreQuery(this.rows.slice(0, count), this.calls, this.failOnGet);
  }

  public select(...fields: string[]): FakeFirestoreQuery {
    this.calls.push({ op: 'select', fields });
    return new FakeFirestoreQuery(this.rows, this.calls, this.failOnGet);
  }

  public async get(): Promise<{ docs: FakeSnapshotDoc[] }> {
    this.calls.push({ op: 'get' });
    if (this.failOnGet) {
      throw this.failOnGet;
    }
    return {
      docs: this.rows.map((row) => ({
        data: (): Record<string, unknown> => row,
      })),
    };
  }
}

class FakeFirestore {
  public readonly calls: RecordedCall[] = [];
  private readonly collections: Record<string, Record<string, unknown>[]>;
  private readonly failOnGet?: Error;

  public constructor(
    collections: Record<string, Record<string, unknown>[]>,
    options?: { failOnGet?: Error },
  ) {
    this.collections = collections;
    this.failOnGet = options?.failOnGet;
  }

  public collection(name: string): FakeFirestoreQuery {
    this.calls.push({ op: 'collection', name });
    return new FakeFirestoreQuery([...(this.collections[name] ?? [])], this.calls, this.failOnGet);
  }
}

function makeAuditLog(index: number, projectId = 'proj_a'): AuditLogEntry {
  const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString();
  return {
    id: `aud_${String(index).padStart(4, '0')}`,
    projectId,
    actorId: 'user_1',
    actorType: CommentAuthorType.User,
    action: 'bug.update',
    resourceType: 'bug',
    resourceId: `bug_${index}`,
    metadata: {},
    createdAt,
  };
}

function makeBug(index: number, overrides: Partial<BugReport> = {}): BugReport {
  const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString();
  return {
    id: `bug_${String(index).padStart(4, '0')}`,
    projectId: 'proj_a',
    title: `Bug #${index}`,
    description: `Description for bug ${index}`,
    platform: BugPlatform.Web,
    environment: { platform: BugPlatform.Web },
    status: BugStatus.Open,
    severity: BugSeverity.Medium,
    priority: BugPriority.P3,
    reportType: ReportType.Bug,
    reportSource: ReportSource.Widget,
    tags: [],
    artifacts: [],
    commentCount: 0,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

function baseTestConfig(localStorageDir: string) {
  return {
    nodeEnv: 'test',
    isProduction: false,
    authMode: AuthMode.LocalDev,
    repositoryMode: RepositoryMode.InMemory,
    storageMode: StorageMode.LocalFs,
    localStorageDir,
    adminAllowedOrigins: ['http://127.0.0.1:4300'],
    sessionSecret: 'wave2-test-session-secret-0123456789abcdef',
    uploadTokenSecret: 'wave2-test-upload-secret-0123456789abcdef',
    cookieSecure: false,
  };
}

function createFakeLogger(): {
  log: ClosableApp['log'];
  info: ReturnType<typeof vi.fn>;
  error: ReturnType<typeof vi.fn>;
} {
  const info = vi.fn();
  const error = vi.fn();
  return {
    log: { info, error },
    info,
    error,
  };
}

describe('AUD-004: Firestore query ordering and bounds', () => {
  it('orders auditLogs by createdAt desc BEFORE applying limit and returns newest entries', async () => {
    // Store oldest-first so a query that limits before ordering would return the oldest entries.
    const auditLogs = Array.from({ length: 150 }, (_, idx) => makeAuditLog(idx + 1, 'proj_a'));
    const fakeDb = new FakeFirestore({
      auditLogs: auditLogs.map((entry) => ({ ...entry })),
    });
    const repo = new FirestoreBugRepository({ firestore: fakeDb as unknown as Firestore });

    const results = await repo.listAuditLogs('proj_a', 5);
    expect(results.map((entry) => entry.id)).toEqual([
      'aud_0150',
      'aud_0149',
      'aud_0148',
      'aud_0147',
      'aud_0146',
    ]);

    const orderByIdx = fakeDb.calls.findIndex(
      (call) => call.op === 'orderBy' && call.field === 'createdAt' && call.direction === 'desc',
    );
    const limitIdx = fakeDb.calls.findIndex((call) => call.op === 'limit' && call.value === 5);
    expect(orderByIdx).toBeGreaterThan(-1);
    expect(limitIdx).toBeGreaterThan(orderByIdx);
  });

  it('caps listAuditLogs limit at MAX_AUDIT_LOG_LIMIT and supports global queries', async () => {
    const fakeDb = new FakeFirestore({
      auditLogs: [makeAuditLog(1, 'proj_a'), makeAuditLog(2, 'proj_b')].map((entry) => ({
        ...entry,
      })),
    });
    const repo = new FirestoreBugRepository({ firestore: fakeDb as unknown as Firestore });

    const results = await repo.listAuditLogs(undefined, 9_999);
    expect(results.map((entry) => entry.id)).toEqual(['aud_0002', 'aud_0001']);

    const orderByIdx = fakeDb.calls.findIndex(
      (call) => call.op === 'orderBy' && call.field === 'createdAt' && call.direction === 'desc',
    );
    const limitIdx = fakeDb.calls.findIndex(
      (call) => call.op === 'limit' && call.value === MAX_AUDIT_LOG_LIMIT,
    );
    expect(orderByIdx).toBeGreaterThan(-1);
    expect(limitIdx).toBeGreaterThan(orderByIdx);
    expect(fakeDb.calls.some((call) => call.op === 'where')).toBe(false);
  });

  it('orders searchBugs by createdAt desc before limit and bounds reads to offset + limit for indexed filters', async () => {
    const bugs = Array.from({ length: 120 }, (_, idx) =>
      makeBug(idx + 1, {
        projectId: 'proj_a',
        status: BugStatus.Open,
        severity: BugSeverity.High,
        platform: BugPlatform.Web,
      }),
    );
    const fakeDb = new FakeFirestore({ bugs: bugs.map((bug) => ({ ...bug })) });
    const repo = new FirestoreBugRepository({ firestore: fakeDb as unknown as Firestore });

    const results = await repo.searchBugs({
      projectId: 'proj_a',
      status: BugStatus.Open,
      severity: BugSeverity.High,
      platform: BugPlatform.Web,
      offset: 2,
      limit: 3,
    });

    expect(results.map((bug) => bug.id)).toEqual(['bug_0118', 'bug_0117', 'bug_0116']);

    const orderByIdx = fakeDb.calls.findIndex(
      (call) => call.op === 'orderBy' && call.field === 'createdAt' && call.direction === 'desc',
    );
    const limitIdx = fakeDb.calls.findIndex((call) => call.op === 'limit' && call.value === 5);
    expect(orderByIdx).toBeGreaterThan(-1);
    expect(limitIdx).toBeGreaterThan(orderByIdx);
  });

  it('pushes single and multi projectIds filters and short-circuits empty/disjoint scopes', async () => {
    const bugs = [
      makeBug(1, { projectId: 'proj_a' }),
      makeBug(2, { projectId: 'proj_b' }),
      makeBug(3, { projectId: 'proj_c' }),
    ];
    const emptyDb = new FakeFirestore({ bugs: bugs.map((bug) => ({ ...bug })) });
    const emptyRepo = new FirestoreBugRepository({ firestore: emptyDb as unknown as Firestore });
    expect(await emptyRepo.searchBugs({ projectIds: [] })).toEqual([]);
    expect(emptyDb.calls).toHaveLength(0);

    expect(
      await emptyRepo.searchBugs({ projectId: 'proj_a', projectIds: ['proj_b', 'proj_c'] }),
    ).toEqual([]);
    expect(emptyDb.calls).toHaveLength(0);

    const multiDb = new FakeFirestore({ bugs: bugs.map((bug) => ({ ...bug })) });
    const multiRepo = new FirestoreBugRepository({ firestore: multiDb as unknown as Firestore });
    const multiRes = await multiRepo.searchBugs({ projectIds: ['proj_a', 'proj_c'], limit: 10 });
    expect(multiRes.map((bug) => bug.id)).toEqual(['bug_0003', 'bug_0001']);
    expect(multiDb.calls).toContainEqual({
      op: 'where',
      field: 'projectId',
      operator: 'in',
      value: ['proj_a', 'proj_c'],
    });

    const singleDb = new FakeFirestore({ bugs: bugs.map((bug) => ({ ...bug })) });
    const singleRepo = new FirestoreBugRepository({ firestore: singleDb as unknown as Firestore });
    const singleRes = await singleRepo.searchBugs({ projectIds: ['proj_b'], limit: 10 });
    expect(singleRes.map((bug) => bug.id)).toEqual(['bug_0002']);
    expect(singleDb.calls).toContainEqual({
      op: 'where',
      field: 'projectId',
      operator: '==',
      value: 'proj_b',
    });
  });

  it('bounds searchBugs scan limit to MAX_BUG_SEARCH_SCAN_LIMIT with post-filters and preserves legacy defaults', async () => {
    const legacyDoc: Record<string, unknown> = {
      ...makeBug(1, {
        title: 'Legacy widget bug',
        severity: BugSeverity.High,
      }),
    };
    delete legacyDoc['priority'];
    delete legacyDoc['reportType'];
    delete legacyDoc['reportSource'];

    const recentDocs = Array.from({ length: 10 }, (_, idx) =>
      makeBug(idx + 2, {
        title: `Modern bug ${idx + 2}`,
        priority: BugPriority.P4,
        reportType: ReportType.Feature,
        reportSource: ReportSource.AdminApp,
      }),
    );

    const fakeDb = new FakeFirestore({
      bugs: [legacyDoc, ...recentDocs.map((bug) => ({ ...bug }))],
    });
    const repo = new FirestoreBugRepository({ firestore: fakeDb as unknown as Firestore });

    const matched = await repo.searchBugs({
      priority: BugPriority.P2,
      reportType: ReportType.Bug,
      reportSource: ReportSource.Widget,
      limit: 5,
    });

    expect(matched.map((bug) => bug.id)).toEqual(['bug_0001']);
    const orderByIdx = fakeDb.calls.findIndex(
      (call) => call.op === 'orderBy' && call.field === 'createdAt' && call.direction === 'desc',
    );
    const limitIdx = fakeDb.calls.findIndex(
      (call) => call.op === 'limit' && call.value === MAX_BUG_SEARCH_SCAN_LIMIT,
    );
    expect(orderByIdx).toBeGreaterThan(-1);
    expect(limitIdx).toBeGreaterThan(orderByIdx);
  });

  it('performs lightweight readiness checks on Firestore, GCS, and LocalFs adapters', async () => {
    const fakeDb = new FakeFirestore({ projects: [] });
    const firestoreRepo = new FirestoreBugRepository({ firestore: fakeDb as unknown as Firestore });
    await firestoreRepo.checkReadiness();
    expect(fakeDb.calls).toEqual([
      { op: 'collection', name: 'projects' },
      { op: 'select', fields: [] },
      { op: 'limit', value: 1 },
      { op: 'get' },
    ]);

    const failingDb = new FakeFirestore({}, { failOnGet: new Error('firestore unavailable') });
    const failingFirestoreRepo = new FirestoreBugRepository({
      firestore: failingDb as unknown as Firestore,
    });
    await expect(failingFirestoreRepo.checkReadiness()).rejects.toThrow('firestore unavailable');

    const getFiles = vi.fn().mockResolvedValue([[]]);
    const fakeStorage = {
      bucket: vi.fn().mockReturnValue({ getFiles }),
    };
    const gcs = new GcsArtifactStorage({
      bucketName: 'test-bucket',
      storage: fakeStorage as unknown as Storage,
    });
    await gcs.checkReadiness();
    expect(getFiles).toHaveBeenCalledWith({ maxResults: 1, autoPaginate: false });

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bs-wave2-storage-'));
    try {
      const nestedDir = path.join(tmpDir, 'nested', 'artifacts');
      const localFs = new LocalFsArtifactStorage({
        sandboxDir: nestedDir,
        uploadTokenSecret: 'wave2-local-fs-upload-token-secret',
      });
      await expect(localFs.checkReadiness()).resolves.toBeUndefined();

      const blockingFile = path.join(tmpDir, 'not-a-directory');
      await fs.writeFile(blockingFile, 'x', 'utf8');
      const blockedFs = new LocalFsArtifactStorage({
        sandboxDir: path.join(blockingFile, 'child'),
        uploadTokenSecret: 'wave2-local-fs-upload-token-secret',
      });
      await expect(blockedFs.checkReadiness()).rejects.toThrow();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('AUD-005: Health probes (/healthz, /readyz) and graceful shutdown', () => {
  it('returns 200 on /healthz and /readyz with no-store when dependencies are healthy', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bs-wave2-health-'));
    const app = await createApp({
      config: baseTestConfig(tmpDir),
      repository: new InMemoryBugRepository(),
      storage: new LocalFsArtifactStorage({
        sandboxDir: tmpDir,
        uploadTokenSecret: 'wave2-health-upload-token-secret',
      }),
    });
    try {
      for (const livenessPath of ['/healthz', '/api/healthz']) {
        const healthz = await app.inject({ method: 'GET', url: livenessPath });
        expect(healthz.statusCode).toBe(200);
        expect(healthz.headers['cache-control']).toBe('no-store');
        expect(JSON.parse(healthz.body)).toEqual({
          status: HealthStatus.Ok,
          version: API_VERSION,
        });
      }

      for (const readinessPath of ['/readyz', '/api/readyz']) {
        const readyz = await app.inject({ method: 'GET', url: readinessPath });
        expect(readyz.statusCode).toBe(200);
        expect(readyz.headers['cache-control']).toBe('no-store');
        expect(JSON.parse(readyz.body)).toEqual({
          status: HealthStatus.Ok,
          checks: {
            repository: ReadinessCheckStatus.Ok,
            storage: ReadinessCheckStatus.Ok,
          },
        });
      }
    } finally {
      await app.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps /healthz 200 and returns sanitized 503 on /readyz when dependencies fail or time out', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bs-wave2-degraded-'));
    const secretLeak = 'super-secret-bucket-and-token-value';
    const failingRepo = new InMemoryBugRepository();
    failingRepo.checkReadiness = async (): Promise<void> => {
      throw new Error(`Firestore auth failed for ${secretLeak}`);
    };

    const hangingStorage = new LocalFsArtifactStorage({
      sandboxDir: tmpDir,
      uploadTokenSecret: 'wave2-degraded-upload-token-secret',
    });
    hangingStorage.checkReadiness = async (): Promise<void> => {
      await new Promise<void>(() => {
        // Intentionally never resolves to verify bounded timeout behavior.
      });
    };

    const app = await createApp({
      config: baseTestConfig(tmpDir),
      repository: failingRepo,
      storage: hangingStorage,
      readinessTimeoutMs: 25,
    });
    try {
      const healthz = await app.inject({ method: 'GET', url: '/healthz' });
      expect(healthz.statusCode).toBe(200);

      const readyz = await app.inject({ method: 'GET', url: '/readyz' });
      expect(readyz.statusCode).toBe(503);
      expect(readyz.headers['cache-control']).toBe('no-store');
      expect(readyz.body).not.toContain(secretLeak);
      expect(readyz.body).not.toContain('Firestore');
      expect(readyz.body).not.toContain(tmpDir);
      expect(JSON.parse(readyz.body)).toEqual({
        status: HealthStatus.Degraded,
        checks: {
          repository: ReadinessCheckStatus.Unavailable,
          storage: ReadinessCheckStatus.Unavailable,
        },
      });
    } finally {
      await app.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns 503 on /readyz once preClose shutdown drain begins', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bs-wave2-drain-'));
    const repo = new InMemoryBugRepository();
    let releaseReadiness!: () => void;
    let markPreCloseStarted!: () => void;
    const preCloseStarted = new Promise<void>((resolve) => {
      markPreCloseStarted = resolve;
    });

    const app = await createApp({
      config: baseTestConfig(tmpDir),
      repository: repo,
      storage: new LocalFsArtifactStorage({
        sandboxDir: tmpDir,
        uploadTokenSecret: 'wave2-drain-upload-token-secret',
      }),
    });

    const gatePromise = new Promise<void>((resolve) => {
      releaseReadiness = resolve;
    });
    app.addHook('preClose', async () => {
      markPreCloseStarted();
      await gatePromise;
    });

    try {
      const address = await app.listen({ host: '127.0.0.1', port: 0 });
      const closePromise = app.close();
      await preCloseStarted;

      const readyz = await fetch(`${address}/readyz`);
      expect(readyz.status).toBe(503);
      const body = (await readyz.json()) as Record<string, unknown>;
      // Fastify's built-in return503OnClosing responds 503 immediately while preClose drains.
      expect(body['statusCode']).toBe(503);
      expect(body['error']).toBe('Service Unavailable');

      releaseReadiness();
      await closePromise;
    } finally {
      releaseReadiness();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('registers idempotent SIGTERM/SIGINT handlers that close once and exit cleanly with code 0', async () => {
    const emitter = new EventEmitter();
    const signalTarget: SignalTarget = emitter;
    const exit = vi.fn();
    let resolveClose!: () => void;
    const close = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveClose = resolve;
        }),
    );
    const { log } = createFakeLogger();

    const handle = registerGracefulShutdown({ close, log }, { signalTarget, exit, timeoutMs: 500 });
    expect(emitter.listenerCount('SIGTERM')).toBe(1);
    expect(emitter.listenerCount('SIGINT')).toBe(1);

    emitter.emit('SIGTERM');
    emitter.emit('SIGTERM');
    emitter.emit('SIGINT');

    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();

    resolveClose();
    await handle.shutdown('SIGTERM');

    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(emitter.listenerCount('SIGTERM')).toBe(0);
    expect(emitter.listenerCount('SIGINT')).toBe(0);
  });

  it('exits with code 1 when app.close() hangs past the bounded timeout or rejects', async () => {
    const timeoutEmitter = new EventEmitter();
    const timeoutExit = vi.fn();
    const timeoutLogger = createFakeLogger();

    const timeoutHandle = registerGracefulShutdown(
      {
        close: () => new Promise<void>(() => {}),
        log: timeoutLogger.log,
      },
      { signalTarget: timeoutEmitter, exit: timeoutExit, timeoutMs: 25 },
    );
    await timeoutHandle.shutdown('SIGTERM');
    expect(timeoutExit).toHaveBeenCalledTimes(1);
    expect(timeoutExit).toHaveBeenCalledWith(1);
    expect(timeoutEmitter.listenerCount('SIGTERM')).toBe(0);

    const errEmitter = new EventEmitter();
    const errExit = vi.fn();
    const errLogger = createFakeLogger();

    const errHandle = registerGracefulShutdown(
      {
        close: async () => {
          throw new Error('close boom');
        },
        log: errLogger.log,
      },
      { signalTarget: errEmitter, exit: errExit, timeoutMs: 500 },
    );
    await errHandle.shutdown('SIGINT');
    expect(errExit).toHaveBeenCalledTimes(1);
    expect(errExit).toHaveBeenCalledWith(1);
    expect(errEmitter.listenerCount('SIGINT')).toBe(0);

    const disposeEmitter = new EventEmitter();
    const disposeLogger = createFakeLogger();
    const disposeHandle = registerGracefulShutdown(
      { close: async () => {}, log: disposeLogger.log },
      { signalTarget: disposeEmitter, exit: vi.fn() },
    );
    disposeHandle.dispose();
    expect(disposeEmitter.listenerCount('SIGTERM')).toBe(0);
    expect(disposeEmitter.listenerCount('SIGINT')).toBe(0);
  });
});
