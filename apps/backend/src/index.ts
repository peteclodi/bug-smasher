import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { BugPlatform, CommentAuthorType, McpScope } from '@bug-smasher/shared';
import { createApp, API_VERSION } from './server.js';
import {
  buildLocalDevAllowedOrigins,
  type ApiConfig,
  loadConfig,
  RepositoryMode,
} from './infrastructure/config.js';
import { InMemoryBugRepository } from './infrastructure/in-memory-repository.js';
import { LocalFsArtifactStorage } from './infrastructure/local-fs-storage.js';
import { BugService } from './application/bug-service.js';
import type { ArtifactStoragePort, BugRepositoryPort, StoredMcpKey } from './domain/ports.js';
import { sha256Hex, timingSafeStringEqual } from './security/cookies-and-csrf.js';

export {
  API_VERSION,
  createApp,
  HealthStatus,
  ReadinessCheckStatus,
  type CreateAppOptions,
} from './server.js';
export {
  AppError,
  AppErrorCode,
  SnippetTarget,
  type ArtifactScanContext,
  type ArtifactScannerPort,
  type ArtifactScanResult,
  type ArtifactStoragePort,
  type AuthenticatedUser,
  type AuthVerifierPort,
  type BugRepositoryPort,
  type BugSearchFilter,
  type BugTelemetry,
  type CreatedMcpKey,
  type CreateMcpKeyInput,
  type CreateProjectInput,
  type SessionRecord,
  type StoredMcpKey,
  type StoredProject,
  type UpdateBugInput,
  type UpdateProjectInput,
  type UploadGrantParams,
  type UploadTokenPayload,
  type VerifiedIdentity,
} from './domain/ports.js';
export {
  AuthMode,
  buildLocalDevAllowedOrigins,
  loadConfig,
  RepositoryMode,
  resolveLocalDevFrontendPorts,
  StorageMode,
  type ApiConfig,
} from './infrastructure/config.js';
export {
  InMemoryBugRepository,
  type DemoSeedOptions,
  type InMemoryRepositoryOptions,
} from './infrastructure/in-memory-repository.js';
export { FirestoreBugRepository } from './infrastructure/firestore-repository.js';
export {
  LocalFsArtifactStorage,
  type LocalFsStorageOptions,
} from './infrastructure/local-fs-storage.js';
export { GcsArtifactStorage } from './infrastructure/gcs-storage.js';
export {
  FirebaseAuthVerifier,
  HybridLocalDevAuthVerifier,
  LocalDevAuthVerifier,
  type HybridLocalDevAuthOptions,
  type LocalDevAuthOptions,
} from './infrastructure/auth-verifier.js';
export {
  BugService,
  hasRequiredMcpScope,
  sanitizeDownloadFilename,
  type AuditActor,
} from './application/bug-service.js';
export {
  toAuthenticatedUser,
  UserService,
  type ApproveUserInput,
  type PreAddUserInput,
  type UpdateUserInput,
} from './application/user-service.js';
export { generateWidgetSnippet, type GeneratedSnippet } from './application/snippet-generator.js';
export {
  createBugSmasherMcpServer,
  handleMcpHttpRequest,
  invokeMcpToolForAdmin,
  MCP_TOOL_CATALOG,
  McpToolName,
  type AdminMcpInvokeResult,
  type McpPrincipal,
  type McpToolMetadata,
} from './mcp/mcp-server.js';
export {
  buildCsrfCookieOptions,
  buildSessionCookieOptions,
  CSRF_HEADER_NAME,
  DEV_CSRF_COOKIE_NAME,
  DEV_SESSION_COOKIE_NAME,
  FIREBASE_HOSTING_SESSION_COOKIE_NAME,
  generateSecureToken,
  getCsrfCookieName,
  getSessionCookieName,
  HOST_CSRF_COOKIE_NAME,
  HOST_SESSION_COOKIE_NAME,
  INGEST_KEY_HEADER_NAME,
  SESSION_TTL_SECONDS,
  sha256Hex,
  signPreAuthCsrfToken,
  signSessionId,
  timingSafeStringEqual,
  validateCsrfToken,
  verifySignedPreAuthCsrfToken,
  verifySignedSessionId,
} from './security/cookies-and-csrf.js';

export const LOCAL_DEV_ALLOWED_ORIGINS: readonly string[] = buildLocalDevAllowedOrigins();

export interface LocalDevProjectSeed {
  readonly name: string;
  readonly slug: string;
  readonly platform: BugPlatform;
  readonly targets: readonly string[];
}

export const LOCAL_DEV_SEED_PROJECTS: readonly LocalDevProjectSeed[] = [
  {
    name: 'Bug Smasher Admin',
    slug: 'bug-smasher-admin',
    platform: BugPlatform.Web,
    targets: ['Admin App', 'Bug Smasher Widget', 'Backend API', 'MCP Server'],
  },
  {
    name: 'Gravitation Web',
    slug: 'gravitation-web',
    platform: BugPlatform.Wasm,
    targets: ['Web App', 'WASM Engine', 'Windows Native', 'Android Native'],
  },
  {
    name: 'Path Logic',
    slug: 'path-logic',
    platform: BugPlatform.Web,
    targets: ['Web App', 'Simulation Engine', 'UI / Controls'],
  },
  {
    name: '3D Planner',
    slug: '3d-planner',
    platform: BugPlatform.Web,
    targets: ['Web App', '3D Viewport', 'Floorplan Editor'],
  },
];

const LOCAL_SELF_WIDGET_KEY_FILENAME = 'local-self-widget-key.json';

interface PersistedLocalSelfWidgetKey {
  readonly projectId: string;
  readonly ingestKey: string;
}

function readPersistedLocalSelfWidgetKey(filePath: string): PersistedLocalSelfWidgetKey | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedLocalSelfWidgetKey>;
    if (
      typeof parsed.projectId === 'string' &&
      parsed.projectId.length > 0 &&
      typeof parsed.ingestKey === 'string' &&
      parsed.ingestKey.startsWith('bs_ing_')
    ) {
      return { projectId: parsed.projectId, ingestKey: parsed.ingestKey };
    }
    return null;
  } catch {
    return null;
  }
}

function writePersistedLocalSelfWidgetKey(
  filePath: string,
  record: PersistedLocalSelfWidgetKey,
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(record, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export async function seedLocalDevProjects(
  repository: BugRepositoryPort,
  storage: ArtifactStoragePort,
  config: ApiConfig,
): Promise<ApiConfig> {
  if (config.isProduction || config.repositoryMode !== RepositoryMode.InMemory) {
    return config;
  }

  let nextConfig = config;
  const bootstrapService = new BugService(repository, storage);
  const selfWidgetKeyPath = path.join(config.localStorageDir, LOCAL_SELF_WIDGET_KEY_FILENAME);
  const systemActor = {
    id: 'system-local-dev-seed',
    name: 'Local Dev Project Seeder',
    type: CommentAuthorType.System,
  };
  const allowedOrigins = Array.from(
    new Set([...LOCAL_DEV_ALLOWED_ORIGINS, ...config.adminAllowedOrigins]),
  );

  for (const def of LOCAL_DEV_SEED_PROJECTS) {
    const existing = await repository.getProjectBySlug(def.slug);
    if (existing) {
      if (
        def.slug === 'bug-smasher-admin' &&
        (!nextConfig.selfWidgetProjectId || !nextConfig.selfWidgetIngestKey)
      ) {
        const persisted = readPersistedLocalSelfWidgetKey(selfWidgetKeyPath);
        if (
          persisted &&
          persisted.projectId === existing.id &&
          timingSafeStringEqual(sha256Hex(persisted.ingestKey), existing.ingestKeyHash)
        ) {
          nextConfig = {
            ...nextConfig,
            selfWidgetProjectId: existing.id,
            selfWidgetIngestKey: persisted.ingestKey,
          };
        } else {
          const rotated = await bootstrapService.rotateProjectIngestKey(existing.id, systemActor);
          writePersistedLocalSelfWidgetKey(selfWidgetKeyPath, {
            projectId: existing.id,
            ingestKey: rotated.ingestKey,
          });
          nextConfig = {
            ...nextConfig,
            selfWidgetProjectId: existing.id,
            selfWidgetIngestKey: rotated.ingestKey,
          };
        }
      }
      continue;
    }

    const created = await bootstrapService.createProject(
      {
        name: def.name,
        slug: def.slug,
        platform: def.platform,
        targets: [...def.targets],
        widgetConfig: {
          allowedOrigins,
        },
      },
      systemActor,
    );

    if (
      def.slug === 'bug-smasher-admin' &&
      (!nextConfig.selfWidgetProjectId || !nextConfig.selfWidgetIngestKey)
    ) {
      writePersistedLocalSelfWidgetKey(selfWidgetKeyPath, {
        projectId: created.id,
        ingestKey: created.ingestKey,
      });
      nextConfig = {
        ...nextConfig,
        selfWidgetProjectId: created.id,
        selfWidgetIngestKey: created.ingestKey,
      };
    }
  }

  return nextConfig;
}

export async function seedLocalDevMcpKey(
  repository: BugRepositoryPort,
  config: ApiConfig,
): Promise<boolean> {
  if (config.isProduction || !config.localDevMcpKey) {
    return false;
  }
  const keyHash = sha256Hex(config.localDevMcpKey);
  if (await repository.getMcpKeyByHash(keyHash)) {
    return false;
  }
  const stored: StoredMcpKey = {
    id: 'mcpk_local_dev_seeded',
    projectId: '*',
    projectIds: null,
    name: 'Local Dev MCP Key',
    keyPrefix: config.localDevMcpKey.slice(0, 14),
    scopes: [McpScope.Read, McpScope.Triage, McpScope.Admin],
    createdBy: 'system-local-dev',
    createdAt: new Date().toISOString(),
    keyHash,
  };
  await repository.createMcpKey(stored);
  return true;
}

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 9_000;
const SHUTDOWN_SIGNALS: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

export interface ClosableApp {
  close(): Promise<unknown>;
  log: {
    info(obj: unknown, msg?: string): void;
    error(obj: unknown, msg?: string): void;
  };
}

export interface SignalTarget {
  on(event: NodeJS.Signals, listener: () => void): unknown;
  off(event: NodeJS.Signals, listener: () => void): unknown;
}

export interface GracefulShutdownOptions {
  timeoutMs?: number;
  signalTarget?: SignalTarget;
  exit?: (code: number) => void;
}

export interface GracefulShutdownHandle {
  shutdown(signal: NodeJS.Signals): Promise<void>;
  dispose(): void;
}

export function registerGracefulShutdown(
  app: ClosableApp,
  options: GracefulShutdownOptions = {},
): GracefulShutdownHandle {
  const timeoutMs = options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const signalTarget = options.signalTarget ?? process;
  const exit = options.exit ?? ((code: number): void => process.exit(code));

  let shutdownPromise: Promise<void> | null = null;
  let exitCalled = false;
  let disposed = false;
  const listeners = new Map<NodeJS.Signals, () => void>();

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const [signal, listener] of listeners.entries()) {
      signalTarget.off(signal, listener);
    }
    listeners.clear();
  };

  const runExit = (code: number): void => {
    if (!exitCalled) {
      exitCalled = true;
      exit(code);
    }
  };

  const shutdown = (signal: NodeJS.Signals): Promise<void> => {
    if (shutdownPromise) {
      app.log.info({ signal }, 'Shutdown already in progress; ignoring duplicate signal');
      return shutdownPromise;
    }

    shutdownPromise = (async (): Promise<void> => {
      app.log.info(
        { signal, timeoutMs },
        'Received termination signal; draining in-flight requests',
      );
      let timer: NodeJS.Timeout | undefined;
      try {
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Graceful shutdown timed out after ${timeoutMs}ms`));
          }, timeoutMs);
          timer.unref?.();
        });
        await Promise.race([app.close(), timeoutPromise]);
        app.log.info({ signal }, 'Server closed cleanly');
        runExit(0);
      } catch (err: unknown) {
        app.log.error(
          { signal, err: err instanceof Error ? err.message : String(err) },
          'Graceful shutdown failed',
        );
        runExit(1);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
        dispose();
      }
    })();

    return shutdownPromise;
  };

  for (const signal of SHUTDOWN_SIGNALS) {
    const listener = (): void => {
      void shutdown(signal);
    };
    listeners.set(signal, listener);
    signalTarget.on(signal, listener);
  }

  return { shutdown, dispose };
}

function isDirectCliExecution(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) {
    return false;
  }
  return path.resolve(entryArg) === path.resolve(fileURLToPath(import.meta.url));
}

async function startCli(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const envLocalPath = path.join(process.cwd(), '.env.local');
    if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envLocalPath);
    }
  }
  const loadedConfig = loadConfig();
  let config = loadedConfig;
  let repository: InMemoryBugRepository | undefined;
  let storage: LocalFsArtifactStorage | undefined;

  if (!loadedConfig.isProduction && loadedConfig.repositoryMode === RepositoryMode.InMemory) {
    repository = new InMemoryBugRepository({
      snapshotFilePath: path.join(loadedConfig.localStorageDir, 'local-dev-db.json'),
    });
    storage = new LocalFsArtifactStorage({
      sandboxDir: loadedConfig.localStorageDir,
      uploadTokenSecret: loadedConfig.uploadTokenSecret,
    });
    config = await seedLocalDevProjects(repository, storage, loadedConfig);
    await seedLocalDevMcpKey(repository, config);
  }

  const app = await createApp({
    config,
    ...(repository ? { repository } : {}),
    ...(storage ? { storage } : {}),
    logger: true,
    ...(!config.isProduction
      ? { devClientLogFilePath: path.join(process.cwd(), '.local-logs', 'dashboard.jsonl') }
      : {}),
  });
  const shutdownHandle = registerGracefulShutdown(app);
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (err: unknown) {
    shutdownHandle.dispose();
    await app.close();
    throw err;
  }
  const protocol = config.tlsCertPath && config.tlsKeyPath ? 'https' : 'http';
  app.log.info(
    `Bug Smasher API v${API_VERSION} listening on ${protocol}://${config.host}:${config.port}`,
  );
}

if (isDirectCliExecution()) {
  void startCli().catch((err: unknown) => {
    console.error(
      '[bug-smasher-api] Fatal startup error:',
      err instanceof Error ? err.message : err,
    );
    process.exit(1);
  });
}
