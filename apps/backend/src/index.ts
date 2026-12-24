import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createApp, API_VERSION } from './server.js';
import { loadConfig } from './infrastructure/config.js';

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
  const config = loadConfig();
  const app = await createApp({ config, logger: true });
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
