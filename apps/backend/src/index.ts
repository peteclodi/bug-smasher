import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { BugPlatform, CommentAuthorType } from '@bug-smasher/shared';
import { createApp, API_VERSION } from './server.js';
import { loadConfig, RepositoryMode } from './infrastructure/config.js';
import { InMemoryBugRepository } from './infrastructure/in-memory-repository.js';
import { LocalFsArtifactStorage } from './infrastructure/local-fs-storage.js';
import { BugService } from './application/bug-service.js';

export { API_VERSION, createApp, type CreateAppOptions } from './server.js';
export {
  AppError,
  AppErrorCode,
  SnippetTarget,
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
  loadConfig,
  RepositoryMode,
  StorageMode,
  type ApiConfig,
} from './infrastructure/config.js';
export {
  InMemoryBugRepository,
  type DemoSeedOptions,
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

function isDirectCliExecution(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) {
    return false;
  }
  return path.resolve(entryArg) === path.resolve(fileURLToPath(import.meta.url));
}

async function startCli(): Promise<void> {
  const loadedConfig = loadConfig();
  let config = loadedConfig;
  let repository: InMemoryBugRepository | undefined;
  let storage: LocalFsArtifactStorage | undefined;

  if (
    !loadedConfig.isProduction &&
    loadedConfig.repositoryMode === RepositoryMode.InMemory &&
    !loadedConfig.selfWidgetProjectId
  ) {
    repository = new InMemoryBugRepository();
    storage = new LocalFsArtifactStorage({
      sandboxDir: loadedConfig.localStorageDir,
      uploadTokenSecret: loadedConfig.uploadTokenSecret,
    });
    const bootstrapService = new BugService(repository, storage);
    const selfProject = await bootstrapService.createProject(
      {
        name: 'Bug Smasher Admin',
        slug: 'bug-smasher-admin',
        platform: BugPlatform.Web,
        widgetConfig: {
          allowedOrigins: loadedConfig.adminAllowedOrigins,
        },
      },
      {
        id: 'system-self-widget',
        name: 'Self-Widget Bootstrap',
        type: CommentAuthorType.System,
      },
    );
    config = {
      ...loadedConfig,
      selfWidgetProjectId: selfProject.id,
      selfWidgetIngestKey: selfProject.ingestKey,
    };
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
  await app.listen({ host: config.host, port: config.port });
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
