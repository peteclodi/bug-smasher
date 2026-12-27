import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import {
  AdminCreateReportRequestSchema,
  ArtifactMimeType,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  canAccessProject,
  CommentAuthorType,
  hasPermission,
  LogLevel,
  MAX_ARTIFACT_BYTES,
  McpScope,
  Permission,
  ProjectTargetsSchema,
  redactPii,
  redactUrl,
  ReportSource,
  ReportTargetSchema,
  ReportType,
  resolveMcpKeyProjectIds,
  sanitizeAttributes,
  UserRole,
  UserStatus,
  WidgetConfigSchema,
} from '@bug-smasher/shared';
import {
  AppError,
  AppErrorCode,
  SnippetTarget,
  type ArtifactStoragePort,
  type AuthVerifierPort,
  type BugRepositoryPort,
  type SessionRecord,
} from './domain/ports.js';
import {
  AuthMode,
  loadConfig,
  RepositoryMode,
  StorageMode,
  type ApiConfig,
} from './infrastructure/config.js';
import { InMemoryBugRepository } from './infrastructure/in-memory-repository.js';
import { FirestoreBugRepository } from './infrastructure/firestore-repository.js';
import { LocalFsArtifactStorage } from './infrastructure/local-fs-storage.js';
import { GcsArtifactStorage } from './infrastructure/gcs-storage.js';
import {
  FirebaseAuthVerifier,
  HybridLocalDevAuthVerifier,
  LocalDevAuthVerifier,
} from './infrastructure/auth-verifier.js';
import {
  buildCsrfCookieOptions,
  buildSessionCookieOptions,
  CSRF_HEADER_NAME,
  FIREBASE_HOSTING_SESSION_COOKIE_NAME,
  generateSecureToken,
  getCsrfCookieName,
  getSessionCookieName,
  INGEST_KEY_HEADER_NAME,
  SESSION_TTL_SECONDS,
  signPreAuthCsrfToken,
  signSessionId,
  validateCsrfToken,
  verifySignedPreAuthCsrfToken,
  verifySignedSessionId,
} from './security/cookies-and-csrf.js';
import {
  BugService,
  sanitizeDownloadFilename,
  type AuditActor,
} from './application/bug-service.js';
import { UserService } from './application/user-service.js';
import {
  handleMcpHttpRequest,
  invokeMcpToolForAdmin,
  MCP_TOOL_CATALOG,
  type McpPrincipal,
} from './mcp/mcp-server.js';

export const API_VERSION = '0.1.0';
const DEFAULT_READINESS_TIMEOUT_MS = 3_000;

export enum HealthStatus {
  Ok = 'ok',
  Degraded = 'degraded',
}

export enum ReadinessCheckStatus {
  Ok = 'ok',
  Unavailable = 'unavailable',
}

enum ReadinessCheckName {
  Repository = 'repository',
  Storage = 'storage',
}

const STRICT_CSP_VALUE =
  "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'";
const PERMISSIONS_POLICY_VALUE = 'camera=(), microphone=(), geolocation=()';
const STATE_CHANGING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

const CreateSessionBodySchema = z.object({
  idToken: z.string().min(1).max(8192),
});

const CreateProjectBodySchema = z.object({
  name: z.string().min(1).max(128),
  slug: z.string().min(1).max(64).optional(),
  platform: z.enum(BugPlatform),
  widgetConfig: WidgetConfigSchema.partial().optional(),
  targets: ProjectTargetsSchema.optional(),
});

const UpdateProjectBodySchema = z.object({
  name: z.string().min(1).max(128).optional(),
  platform: z.enum(BugPlatform).optional(),
  widgetConfig: WidgetConfigSchema.partial().optional(),
  targets: ProjectTargetsSchema.optional(),
});

const SnippetQuerySchema = z.object({
  target: z.enum(SnippetTarget).default(SnippetTarget.Web),
});

const BugSearchQuerySchema = z.object({
  projectId: z.string().min(1).max(128).optional(),
  reportType: z.enum(ReportType).optional(),
  reportSource: z.enum(ReportSource).optional(),
  reportTarget: ReportTargetSchema.optional(),
  platform: z.enum(BugPlatform).optional(),
  status: z.enum(BugStatus).optional(),
  severity: z.enum(BugSeverity).optional(),
  priority: z.enum(BugPriority).optional(),
  hasWasmError: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  query: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const UpdateBugBodySchema = z.object({
  title: z.string().min(1).max(256).optional(),
  description: z.string().max(32768).optional(),
  status: z.enum(BugStatus).optional(),
  severity: z.enum(BugSeverity).optional(),
  priority: z.enum(BugPriority).optional(),
  tags: z.array(z.string().min(1).max(64)).max(32).optional(),
  assignee: z.string().max(128).nullable().optional(),
});

const CreateCommentBodySchema = z.object({
  body: z.string().min(1).max(16384),
});

const CreateMcpKeyBodySchema = z
  .object({
    projectId: z.string().min(1).max(128).optional(),
    projectIds: z.array(z.string().min(1).max(128)).min(1).max(100).nullable().optional(),
    name: z.string().min(1).max(128),
    scopes: z.array(z.enum(McpScope)).min(1),
  })
  .refine((body) => body.projectIds !== undefined || body.projectId !== undefined, {
    message: 'Either projectIds or projectId is required',
    path: ['projectIds'],
  });

const McpKeyQuerySchema = z.object({
  projectId: z.string().min(1).max(128).optional(),
});

const McpPlaygroundInvokeSchema = z.object({
  toolName: z.string().min(1).max(128),
  arguments: z.unknown().optional(),
});

const ListUsersQuerySchema = z.object({
  status: z.enum(UserStatus).optional(),
});

const PreAddUserBodySchema = z.object({
  email: z.string().email().max(256),
  displayName: z.string().min(1).max(128).optional(),
  role: z.enum(UserRole),
  projectIds: z.array(z.string().min(1).max(128)).max(100).nullable().optional(),
});

const ApproveUserBodySchema = z.object({
  role: z.enum(UserRole),
  projectIds: z.array(z.string().min(1).max(128)).max(100).nullable().optional(),
});

const UpdateUserBodySchema = z.object({
  role: z.enum(UserRole).optional(),
  projectIds: z.array(z.string().min(1).max(128)).max(100).nullable().optional(),
});

const DevClientLogEntrySchema = z.object({
  timestamp: z.string().max(64),
  level: z.enum(LogLevel),
  source: z.string().min(1).max(128),
  message: z.string().max(8000),
  stack: z.string().max(16000).optional(),
  url: z.string().max(2048).optional(),
  attributes: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .optional(),
});

const DevClientLogsBodySchema = z.object({
  entries: z.array(DevClientLogEntrySchema).min(1).max(50),
});

export interface CreateAppOptions {
  config?: Partial<ApiConfig>;
  repository?: BugRepositoryPort;
  storage?: ArtifactStoragePort;
  authVerifier?: AuthVerifierPort;
  logger?: boolean;
  devClientLogFilePath?: string | null;
  widgetBundlePath?: string;
  readinessTimeoutMs?: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    authSession?: SessionRecord;
  }
}

function getHeaderString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function isIngestPath(url: string): boolean {
  return url.startsWith('/api/v1/ingest/');
}

function isPublicSdkBundlePath(url: string): boolean {
  return url === '/sdk/bug-smasher-widget.mjs' || url.startsWith('/sdk/bug-smasher-widget.mjs?');
}

function resolveWidgetBundleFilePath(overridePath?: string): string | null {
  const serverDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    ...(overridePath ? [path.resolve(overridePath)] : []),
    path.resolve(serverDir, '../../../packages/web-sdk/dist/bundle/bug-smasher-web-sdk.mjs'),
    path.resolve(serverDir, '../../../apps/frontend/public/sdk/bug-smasher-widget.mjs'),
    path.resolve(process.cwd(), 'packages/web-sdk/dist/bundle/bug-smasher-web-sdk.mjs'),
    path.resolve(process.cwd(), 'apps/frontend/public/sdk/bug-smasher-widget.mjs'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function matchesIfNoneMatch(headerValue: string | undefined, etag: string): boolean {
  if (!headerValue) {
    return false;
  }
  return headerValue
    .split(',')
    .map((part) => part.trim())
    .some((tag) => tag === '*' || tag === etag || tag === `W/${etag}`);
}

function isProtectedNoStorePath(url: string): boolean {
  return url.startsWith('/api/auth') || url.startsWith('/api/v1/') || url.startsWith('/mcp');
}

function buildDefaultRepository(config: ApiConfig): BugRepositoryPort {
  if (config.repositoryMode === RepositoryMode.Firestore) {
    return new FirestoreBugRepository({ projectId: config.firestoreProjectId });
  }
  const seed =
    config.seedDemoProject && config.demoIngestKey
      ? { ingestKey: config.demoIngestKey }
      : undefined;
  return new InMemoryBugRepository(seed);
}

function buildDefaultStorage(config: ApiConfig): ArtifactStoragePort {
  if (config.storageMode === StorageMode.Gcs) {
    if (!config.gcsBucket) {
      throw new Error('GCS_BUCKET is required when STORAGE_MODE=gcs');
    }
    return new GcsArtifactStorage({ bucketName: config.gcsBucket });
  }
  return new LocalFsArtifactStorage({
    sandboxDir: config.localStorageDir,
    uploadTokenSecret: config.uploadTokenSecret,
  });
}

function buildDefaultAuthVerifier(config: ApiConfig): AuthVerifierPort {
  if (config.authMode === AuthMode.Firebase) {
    return new FirebaseAuthVerifier({
      adminEmails: config.adminEmails,
      projectId: config.firebaseProjectId,
      checkRevoked: config.firebaseCheckRevoked,
    });
  }
  const localDev = new LocalDevAuthVerifier();
  if (!config.isProduction && config.firebaseProjectId) {
    return new HybridLocalDevAuthVerifier({
      localDev,
      firebase: new FirebaseAuthVerifier({
        adminEmails: config.adminEmails,
        projectId: config.firebaseProjectId,
        checkRevoked: config.firebaseCheckRevoked,
        allowUnlistedLocalDevAdmin: config.adminEmails.length === 0,
      }),
    });
  }
  return localDev;
}

function resolveRuntimeBaseUrl(app: FastifyInstance, config: ApiConfig): string {
  if (config.publicBaseUrl && !config.publicBaseUrl.endsWith(':0')) {
    return config.publicBaseUrl;
  }
  const addr = app.server.address();
  if (addr && typeof addr === 'object') {
    const info = addr as AddressInfo;
    const host = info.address === '::' || info.address === '0.0.0.0' ? '127.0.0.1' : info.address;
    const protocol = config.tlsCertPath && config.tlsKeyPath ? 'https' : 'http';
    return `${protocol}://${host}:${info.port}`;
  }
  return config.publicBaseUrl;
}

function resolveDashboardBaseUrl(app: FastifyInstance, config: ApiConfig): string {
  if (config.dashboardBaseUrl) {
    return config.dashboardBaseUrl.replace(/\/+$/, '');
  }
  const runtimeBaseUrl = resolveRuntimeBaseUrl(app, config).replace(/\/+$/, '');
  if (config.isProduction) {
    return runtimeBaseUrl;
  }
  // If PUBLIC_BASE_URL was explicitly set to something other than the raw loopback API port
  // (e.g. Firebase Hosting proxy / E2E admin server), reuse it for dashboard links.
  const addr = app.server.address();
  const isRawApiAddress =
    addr &&
    typeof addr === 'object' &&
    (() => {
      const info = addr as AddressInfo;
      const protocol = config.tlsCertPath && config.tlsKeyPath ? 'https' : 'http';
      const hosts = new Set([
        info.address === '::' || info.address === '0.0.0.0' ? '127.0.0.1' : info.address,
        '127.0.0.1',
        'localhost',
      ]);
      for (const h of hosts) {
        if (runtimeBaseUrl === `${protocol}://${h}:${info.port}`) {
          return true;
        }
      }
      return false;
    })();
  if (!isRawApiAddress) {
    return runtimeBaseUrl;
  }
  // Local dev fallback: prefer matching local admin frontend origin (FE_PORT / AI port / :4300).
  const preferredProtocol = config.tlsCertPath && config.tlsKeyPath ? 'https:' : 'http:';
  const preferredFePort =
    process.env.FE_PORT?.trim() ||
    (process.env.AI_PORT_MODE?.trim() || process.env.AGENT?.trim() ? '4600' : '4300');
  const matchedOrigin =
    config.adminAllowedOrigins.find((o) => {
      try {
        const u = new URL(o);
        return u.protocol === preferredProtocol && u.port === preferredFePort;
      } catch {
        return false;
      }
    }) ??
    config.adminAllowedOrigins.find((o) => {
      try {
        const u = new URL(o);
        return u.protocol === preferredProtocol && u.port === '4300';
      } catch {
        return false;
      }
    }) ??
    config.adminAllowedOrigins.find((o) => {
      try {
        return new URL(o).protocol === preferredProtocol;
      } catch {
        return false;
      }
    });
  return (matchedOrigin ?? runtimeBaseUrl).replace(/\/+$/, '');
}

export async function createApp(options: CreateAppOptions = {}): Promise<FastifyInstance> {
  const baseConfig = loadConfig();
  const config: ApiConfig = {
    ...baseConfig,
    ...(options.config ?? {}),
  };

  const repository = options.repository ?? buildDefaultRepository(config);
  const storage = options.storage ?? buildDefaultStorage(config);
  const authVerifier = options.authVerifier ?? buildDefaultAuthVerifier(config);
  const readinessTimeoutMs = options.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;
  const bugService = new BugService(repository, storage);
  const userService = new UserService(repository);
  let isShuttingDown = false;

  const sessionCookieName = getSessionCookieName(config.cookieSecure);
  const csrfCookieName = getCsrfCookieName(config.cookieSecure);
  const adminAllowedOrigins = new Set(config.adminAllowedOrigins);

  const tlsOptions =
    config.tlsCertPath && config.tlsKeyPath
      ? {
          cert: fs.readFileSync(config.tlsCertPath),
          key: fs.readFileSync(config.tlsKeyPath),
        }
      : undefined;

  const app = Fastify({
    ...(tlsOptions ? { https: tlsOptions } : {}),
    routerOptions: {
      maxParamLength: 2048,
    },
    logger:
      options.logger === true
        ? {
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'req.headers["x-csrf-token"]',
                'req.headers["x-bug-smasher-key"]',
                'res.headers["set-cookie"]',
              ],
              censor: '[REDACTED]',
            },
          }
        : false,
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(fastifyCookie);

  await app.register(fastifyHelmet, {
    global: true,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
      },
    },
    frameguard: { action: 'deny' },
    noSniff: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  await app.register(fastifyRateLimit, {
    global: true,
    max: config.rateLimitMax,
    timeWindow: config.rateLimitWindowMs,
    errorResponseBuilder: () =>
      new AppError(429, AppErrorCode.TooManyRequests, 'Rate limit exceeded. Please retry later.'),
  });

  async function isOriginAllowed(origin: string, url: string): Promise<boolean> {
    if (isPublicSdkBundlePath(url)) {
      return true;
    }
    if (isIngestPath(url)) {
      const ingestOrigins = await bugService.getAllowedIngestOrigins();
      return ingestOrigins.has(origin);
    }
    return adminAllowedOrigins.has(origin);
  }

  // Strict origin enforcement: reject disallowed browser origins explicitly with 403 and no ACAO header.
  app.addHook('onRequest', async (request, reply) => {
    const origin = getHeaderString(request.headers.origin);
    if (!origin) {
      return;
    }
    const allowed = await isOriginAllowed(origin, request.url);
    if (!allowed) {
      reply.code(403).send({
        error: {
          code: AppErrorCode.Forbidden,
          message: 'Origin not allowed by CORS policy',
        },
      });
      return reply;
    }
  });

  await app.register(fastifyCors, {
    hook: 'preHandler',
    delegator: (req, callback) => {
      const origin = getHeaderString(req.headers.origin);
      if (!origin) {
        callback(null, { origin: false });
        return;
      }
      void isOriginAllowed(origin, req.url)
        .then((allowed) => {
          if (!allowed) {
            callback(null, { origin: false });
            return;
          }
          if (isPublicSdkBundlePath(req.url)) {
            callback(null, {
              origin: '*',
              credentials: false,
              methods: ['GET', 'HEAD', 'OPTIONS'],
              maxAge: 600,
            });
            return;
          }
          const ingest = isIngestPath(req.url);
          callback(null, {
            origin: true,
            credentials: !ingest,
            methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
            allowedHeaders: [
              'Content-Type',
              'Authorization',
              'X-CSRF-Token',
              'X-Bug-Smasher-Key',
              'Accept',
            ],
            exposedHeaders: ['Content-Disposition'],
            maxAge: 600,
          });
        })
        .catch((err: unknown) => {
          callback(err instanceof Error ? err : new Error('CORS evaluation failed'));
        });
    },
  });

  // Centralized error handler (registered before routes so every route/scope inherits it)
  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
        },
      });
    }
    if (err instanceof z.ZodError) {
      return reply.code(400).send({
        error: {
          code: AppErrorCode.BadRequest,
          message: 'Request validation failed',
          issues: err.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      });
    }
    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 400 && statusCode < 500) {
      const message = err instanceof Error && err.message.length > 0 ? err.message : 'Bad request';
      return reply.code(statusCode).send({
        error: {
          code: statusCode === 413 ? AppErrorCode.PayloadTooLarge : AppErrorCode.BadRequest,
          message,
        },
      });
    }
    return reply.code(500).send({
      error: {
        code: AppErrorCode.InternalError,
        message: 'Internal server error',
      },
    });
  });

  app.addHook('preClose', async () => {
    isShuttingDown = true;
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('Permissions-Policy', PERMISSIONS_POLICY_VALUE);
    if (isIngestPath(request.url) || isPublicSdkBundlePath(request.url)) {
      reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
    }
    if (isProtectedNoStorePath(request.url)) {
      reply.header('Cache-Control', 'no-store');
    }
    return payload;
  });

  async function loadValidSession(request: FastifyRequest): Promise<SessionRecord | null> {
    const rawCookie =
      request.cookies[sessionCookieName] ?? request.cookies[FIREBASE_HOSTING_SESSION_COOKIE_NAME];
    if (!rawCookie) {
      return null;
    }
    const sessionId = verifySignedSessionId(rawCookie, config.sessionSecret);
    if (!sessionId) {
      return null;
    }
    const session = await repository.getSession(sessionId);
    if (!session || session.revokedAt) {
      return null;
    }
    if (Date.parse(session.expiresAt) <= Date.now()) {
      return null;
    }
    return session;
  }

  async function requireAuthenticatedSession(request: FastifyRequest): Promise<void> {
    const session = await loadValidSession(request);
    if (!session) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Authentication required');
    }
    const liveUser = await userService.getActiveAuthenticatedUser(session.user.uid);
    if (!liveUser) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Authentication required');
    }

    if (STATE_CHANGING_METHODS.has(request.method.toUpperCase())) {
      const headerCsrf = getHeaderString(request.headers[CSRF_HEADER_NAME]);
      if (!validateCsrfToken(session.csrfToken, headerCsrf)) {
        throw new AppError(403, AppErrorCode.Forbidden, 'Invalid or missing CSRF token');
      }
    }

    request.authSession = {
      ...session,
      user: liveUser,
    };
  }

  function requirePermission(permission: Permission) {
    return async (request: FastifyRequest): Promise<void> => {
      await requireAuthenticatedSession(request);
      const user = request.authSession!.user;
      if (!hasPermission(user.role, permission)) {
        throw new AppError(403, AppErrorCode.Forbidden, 'Insufficient permissions for this action');
      }
    };
  }

  function assertProjectAccess(request: FastifyRequest, projectId: string): void {
    const user = request.authSession?.user;
    if (!user) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Authentication required');
    }
    if (!canAccessProject(user.projectIds, projectId)) {
      throw new AppError(403, AppErrorCode.Forbidden, 'Access denied for this project');
    }
  }

  function actorFromRequest(request: FastifyRequest): AuditActor {
    const user = request.authSession?.user;
    if (!user) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Authentication required');
    }
    return {
      id: user.uid,
      name: user.displayName || user.email,
      type: CommentAuthorType.User,
    };
  }

  async function runReadinessCheck(
    name: ReadinessCheckName,
    check: (() => Promise<void>) | undefined,
    log: FastifyRequest['log'],
  ): Promise<ReadinessCheckStatus> {
    if (!check) {
      return ReadinessCheckStatus.Ok;
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Readiness check "${name}" timed out after ${readinessTimeoutMs}ms`));
        }, readinessTimeoutMs);
        timer.unref?.();
      });
      await Promise.race([check(), timeoutPromise]);
      return ReadinessCheckStatus.Ok;
    } catch (err: unknown) {
      log.warn(
        { check: name, reason: err instanceof Error ? err.message : 'unknown' },
        'Dependency readiness check failed',
      );
      return ReadinessCheckStatus.Unavailable;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  async function handleLiveness(
    _request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ status: HealthStatus; version: string }> {
    reply.header('Cache-Control', 'no-store');
    return {
      status: HealthStatus.Ok,
      version: API_VERSION,
    };
  }

  async function handleReadiness(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
    reply.header('Cache-Control', 'no-store');
    if (isShuttingDown) {
      return reply.code(503).send({
        status: HealthStatus.Degraded,
        checks: {
          [ReadinessCheckName.Repository]: ReadinessCheckStatus.Unavailable,
          [ReadinessCheckName.Storage]: ReadinessCheckStatus.Unavailable,
        },
      });
    }

    const [repositoryStatus, storageStatus] = await Promise.all([
      runReadinessCheck(
        ReadinessCheckName.Repository,
        repository.checkReadiness?.bind(repository),
        request.log,
      ),
      runReadinessCheck(
        ReadinessCheckName.Storage,
        storage.checkReadiness?.bind(storage),
        request.log,
      ),
    ]);

    const ready =
      repositoryStatus === ReadinessCheckStatus.Ok && storageStatus === ReadinessCheckStatus.Ok;

    return reply.code(ready ? 200 : 503).send({
      status: ready ? HealthStatus.Ok : HealthStatus.Degraded,
      checks: {
        [ReadinessCheckName.Repository]: repositoryStatus,
        [ReadinessCheckName.Storage]: storageStatus,
      },
    });
  }

  // Healthcheck (legacy API health + liveness & readiness probes).
  // Note: Google Frontend (Cloud Run) reserves /healthz at the edge, so /api/healthz and
  // /api/readyz are exposed alongside /healthz and /readyz for external HTTPS probes.
  app.get('/api/health', async () => ({
    status: HealthStatus.Ok,
    version: API_VERSION,
  }));

  app.get('/healthz', handleLiveness);
  app.get('/api/healthz', handleLiveness);

  app.get('/readyz', handleReadiness);
  app.get('/api/readyz', handleReadiness);

  // Public auto-updating standalone browser ESM widget bundle
  app.get('/sdk/bug-smasher-widget.mjs', async (request, reply) => {
    const bundlePath = resolveWidgetBundleFilePath(options.widgetBundlePath);
    if (!bundlePath) {
      throw new AppError(
        404,
        AppErrorCode.NotFound,
        'Widget bundle not built yet. Run npm run build --workspace=@bug-smasher/web-sdk.',
      );
    }
    const content = await fs.promises.readFile(bundlePath);
    const etag = `"${crypto.createHash('sha256').update(content).digest('hex').slice(0, 32)}"`;

    reply.header('Content-Type', 'text/javascript; charset=utf-8');
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Cache-Control', 'public, max-age=0, must-revalidate');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('ETag', etag);

    if (matchesIfNoneMatch(getHeaderString(request.headers['if-none-match']), etag)) {
      return reply.code(304).send();
    }
    return reply.code(200).send(content);
  });

  // Public runtime config for dogfooding Bug Smasher's own live-capture widget.
  // Exposes only the write-only public ingest key when explicitly configured via env/secret.
  app.get('/api/v1/self-widget-config', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const projectId = config.selfWidgetProjectId?.trim();
    const ingestKey = config.selfWidgetIngestKey?.trim();
    if (!projectId || !ingestKey) {
      return { enabled: false };
    }
    return {
      enabled: true,
      endpoint: resolveRuntimeBaseUrl(app, config),
      projectId,
      ingestKey,
    };
  });

  // Dev-only local client log sink for dashboard diagnostics (never registered in production).
  if (!config.isProduction) {
    const devLogFilePath = options.devClientLogFilePath ?? null;
    let devLogDirReady = false;

    app.post(
      '/api/v1/dev/client-logs',
      {
        config: {
          rateLimit: {
            max: Math.max(config.rateLimitMax, 300),
            timeWindow: config.rateLimitWindowMs,
          },
        },
      },
      async (request, reply) => {
        const parsed = DevClientLogsBodySchema.safeParse(request.body);
        if (!parsed.success) {
          throw new AppError(400, AppErrorCode.BadRequest, 'Invalid client log payload.');
        }

        const sanitizedEntries = parsed.data.entries.map((entry) => {
          const clean = {
            timestamp: entry.timestamp,
            level: entry.level,
            source: redactPii(entry.source).slice(0, 128),
            message: redactPii(entry.message),
            ...(entry.stack ? { stack: redactPii(entry.stack) } : {}),
            ...(entry.url ? { url: redactUrl(entry.url) } : {}),
            ...(entry.attributes ? { attributes: sanitizeAttributes(entry.attributes) } : {}),
          };

          const logPayload = {
            component: 'dashboard-client',
            source: clean.source,
            ...(clean.url ? { url: clean.url } : {}),
            ...(clean.attributes ? { attributes: clean.attributes } : {}),
            ...(clean.stack ? { stack: clean.stack } : {}),
          };

          if (clean.level === LogLevel.Error || clean.level === LogLevel.Fatal) {
            app.log.error(logPayload, clean.message);
          } else if (clean.level === LogLevel.Warn) {
            app.log.warn(logPayload, clean.message);
          } else if (clean.level === LogLevel.Debug || clean.level === LogLevel.Trace) {
            app.log.debug(logPayload, clean.message);
          } else {
            app.log.info(logPayload, clean.message);
          }

          return clean;
        });

        if (devLogFilePath) {
          if (!devLogDirReady) {
            fs.mkdirSync(path.dirname(devLogFilePath), { recursive: true });
            devLogDirReady = true;
          }
          const ndjson = sanitizedEntries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
          fs.appendFileSync(devLogFilePath, ndjson, 'utf8');
        }

        return reply.code(202).send({ accepted: sanitizedEntries.length });
      },
    );
  }

  // Auth / BFF Session + CSRF endpoints
  app.get('/api/auth/csrf', async (request, reply) => {
    const existingSession = await loadValidSession(request);
    const csrfToken = existingSession ? existingSession.csrfToken : generateSecureToken(32);
    reply.setCookie(csrfCookieName, csrfToken, buildCsrfCookieOptions(config.cookieSecure));
    if (!existingSession) {
      reply.setCookie(
        FIREBASE_HOSTING_SESSION_COOKIE_NAME,
        signPreAuthCsrfToken(csrfToken, config.sessionSecret),
        buildSessionCookieOptions(config.cookieSecure),
      );
    }
    return {
      csrfToken,
      authenticated: Boolean(existingSession),
    };
  });

  app.post(
    '/api/auth/session',
    {
      config: {
        rateLimit: {
          max: Math.min(config.rateLimitMax, 60),
          timeWindow: config.rateLimitWindowMs,
        },
      },
    },
    async (request, reply) => {
      const rawHostingCookie = request.cookies[FIREBASE_HOSTING_SESSION_COOKIE_NAME];
      const fallbackPreAuthCsrf = rawHostingCookie
        ? (verifySignedPreAuthCsrfToken(rawHostingCookie, config.sessionSecret) ?? undefined)
        : undefined;
      const cookieCsrf = request.cookies[csrfCookieName] ?? fallbackPreAuthCsrf;
      const headerCsrf = getHeaderString(request.headers[CSRF_HEADER_NAME]);
      if (!validateCsrfToken(cookieCsrf, headerCsrf)) {
        throw new AppError(403, AppErrorCode.Forbidden, 'Invalid or missing CSRF token');
      }

      const { idToken } = CreateSessionBodySchema.parse(request.body);
      const identity = await authVerifier.verifyIdToken(idToken);
      const user = await userService.resolveLogin(identity);

      const sessionId = generateSecureToken(32);
      const csrfToken = generateSecureToken(32);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();

      const session: SessionRecord = {
        id: sessionId,
        user,
        csrfToken,
        createdAt: now.toISOString(),
        expiresAt,
      };
      await repository.createSession(session);

      const signedCookieValue = signSessionId(sessionId, config.sessionSecret);
      reply.setCookie(
        sessionCookieName,
        signedCookieValue,
        buildSessionCookieOptions(config.cookieSecure),
      );
      reply.setCookie(
        FIREBASE_HOSTING_SESSION_COOKIE_NAME,
        signedCookieValue,
        buildSessionCookieOptions(config.cookieSecure),
      );
      reply.setCookie(csrfCookieName, csrfToken, buildCsrfCookieOptions(config.cookieSecure));

      return reply.code(201).send({
        user: session.user,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      });
    },
  );

  app.delete(
    '/api/auth/session',
    { preHandler: requireAuthenticatedSession },
    async (request, reply) => {
      const session = request.authSession!;
      const now = new Date().toISOString();
      // Invalidate all active sessions for the user on logout.
      await repository.revokeAllUserSessions(session.user.uid, now);
      reply.clearCookie(sessionCookieName, buildSessionCookieOptions(config.cookieSecure, 0));
      reply.clearCookie(
        FIREBASE_HOSTING_SESSION_COOKIE_NAME,
        buildSessionCookieOptions(config.cookieSecure, 0),
      );
      reply.clearCookie(csrfCookieName, buildCsrfCookieOptions(config.cookieSecure, 0));
      return { ok: true };
    },
  );

  app.get('/api/auth/me', { preHandler: requireAuthenticatedSession }, async (request) => {
    const session = request.authSession!;
    return {
      user: session.user,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
    };
  });

  // Projects (RBAC + project scoping)
  app.get(
    '/api/v1/projects',
    { preHandler: requirePermission(Permission.ProjectsRead) },
    async (request) => {
      const user = request.authSession!.user;
      const projects = await bugService.listProjects();
      const filtered = projects.filter((proj) => canAccessProject(user.projectIds, proj.id));
      return { projects: filtered };
    },
  );

  app.post(
    '/api/v1/projects',
    { preHandler: requirePermission(Permission.ProjectsWrite) },
    async (request, reply) => {
      const input = CreateProjectBodySchema.parse(request.body);
      const created = await bugService.createProject(input, actorFromRequest(request));
      return reply.code(201).send(created);
    },
  );

  app.get(
    '/api/v1/projects/:id',
    { preHandler: requirePermission(Permission.ProjectsRead) },
    async (request) => {
      const { id } = request.params as { id: string };
      assertProjectAccess(request, id);
      return bugService.getProject(id);
    },
  );

  app.patch(
    '/api/v1/projects/:id',
    { preHandler: requirePermission(Permission.ProjectsWrite) },
    async (request) => {
      const { id } = request.params as { id: string };
      assertProjectAccess(request, id);
      const input = UpdateProjectBodySchema.parse(request.body);
      return bugService.updateProject(id, input, actorFromRequest(request));
    },
  );

  app.post(
    '/api/v1/projects/:id/rotate-key',
    { preHandler: requirePermission(Permission.ProjectsWrite) },
    async (request) => {
      const { id } = request.params as { id: string };
      assertProjectAccess(request, id);
      return bugService.rotateProjectIngestKey(id, actorFromRequest(request));
    },
  );

  app.get(
    '/api/v1/projects/:id/snippet',
    { preHandler: requirePermission(Permission.ProjectsRead) },
    async (request) => {
      const { id } = request.params as { id: string };
      assertProjectAccess(request, id);
      const { target } = SnippetQuerySchema.parse(request.query);
      return bugService.getProjectSnippet(id, target, resolveRuntimeBaseUrl(app, config));
    },
  );

  // Public Ingest (authenticated via X-Bug-Smasher-Key header, never query string)
  app.post('/api/v1/ingest/bugs', async (request, reply) => {
    const rawKey = getHeaderString(request.headers[INGEST_KEY_HEADER_NAME]);
    const project = await bugService.authenticateIngestKey(rawKey);
    const result = await bugService.ingestBug(
      project,
      request.body,
      resolveRuntimeBaseUrl(app, config),
      resolveDashboardBaseUrl(app, config),
    );
    return reply.code(201).send(result);
  });

  // Encapsulated local upload route with raw Buffer parsers so binary images/logs/dumps work cleanly
  if (typeof storage.verifyUploadToken === 'function') {
    await app.register(async (uploadScope) => {
      const rawMimeTypes: readonly string[] = [
        ArtifactMimeType.Png,
        ArtifactMimeType.Jpeg,
        ArtifactMimeType.Webp,
        ArtifactMimeType.Json,
        ArtifactMimeType.TextPlain,
        ArtifactMimeType.Gzip,
        ArtifactMimeType.MiniDump,
        'application/octet-stream',
      ];
      for (const mime of rawMimeTypes) {
        uploadScope.addContentTypeParser(
          mime,
          { parseAs: 'buffer', bodyLimit: MAX_ARTIFACT_BYTES },
          (_req, body, done) => {
            done(null, body);
          },
        );
      }

      uploadScope.put('/api/v1/ingest/uploads/:token', async (request, reply) => {
        const { token } = request.params as { token: string };
        const rawBody = request.body;
        if (!Buffer.isBuffer(rawBody)) {
          throw new AppError(400, AppErrorCode.BadRequest, 'Expected raw binary request body');
        }
        const contentType = getHeaderString(request.headers['content-type']);
        const uploaded = await bugService.handleLocalArtifactUpload(
          token,
          new Uint8Array(rawBody),
          contentType,
        );
        return reply.code(200).send(uploaded);
      });
    });
  }

  app.post('/api/v1/ingest/bugs/:bugId/finalize', async (request) => {
    const { bugId } = request.params as { bugId: string };
    const rawKey = getHeaderString(request.headers[INGEST_KEY_HEADER_NAME]);
    const project = await bugService.authenticateIngestKey(rawKey);
    return bugService.finalizeBug(project, bugId, request.body);
  });

  // Bugs, Telemetry, Comments, Artifacts (RBAC + project scoping)
  app.get(
    '/api/v1/bugs',
    { preHandler: requirePermission(Permission.BugsRead) },
    async (request) => {
      const filter = BugSearchQuerySchema.parse(request.query);
      const user = request.authSession!.user;
      if (filter.projectId) {
        assertProjectAccess(request, filter.projectId);
      }
      const bugs = await bugService.searchBugs(filter);
      const scoped = bugs.filter((bug) => canAccessProject(user.projectIds, bug.projectId));
      return { bugs: scoped };
    },
  );

  app.post(
    '/api/v1/bugs',
    { preHandler: requirePermission(Permission.BugsCreate) },
    async (request, reply) => {
      const parsed = AdminCreateReportRequestSchema.parse(request.body);
      assertProjectAccess(request, parsed.projectId);
      const project = await bugService.getProject(parsed.projectId);
      const result = await bugService.createAdminReport(
        project,
        parsed,
        actorFromRequest(request),
        request.authSession?.user.email,
        resolveRuntimeBaseUrl(app, config),
        resolveDashboardBaseUrl(app, config),
      );
      return reply.code(201).send(result);
    },
  );

  app.post(
    '/api/v1/bugs/:bugId/finalize',
    { preHandler: requirePermission(Permission.BugsCreate) },
    async (request) => {
      const { bugId } = request.params as { bugId: string };
      const existing = await bugService.getBug(bugId);
      assertProjectAccess(request, existing.projectId);
      const project = await bugService.getProject(existing.projectId);
      return bugService.finalizeBug(project, bugId, request.body);
    },
  );

  app.get(
    '/api/v1/bugs/:bugId',
    { preHandler: requirePermission(Permission.BugsRead) },
    async (request) => {
      const { bugId } = request.params as { bugId: string };
      const bug = await bugService.getBug(bugId);
      assertProjectAccess(request, bug.projectId);
      return bug;
    },
  );

  app.patch(
    '/api/v1/bugs/:bugId',
    { preHandler: requirePermission(Permission.BugsTriage) },
    async (request) => {
      const { bugId } = request.params as { bugId: string };
      const existing = await bugService.getBug(bugId);
      assertProjectAccess(request, existing.projectId);
      const update = UpdateBugBodySchema.parse(request.body);
      return bugService.updateBug(bugId, update, actorFromRequest(request));
    },
  );

  app.get(
    '/api/v1/bugs/:bugId/telemetry',
    { preHandler: requirePermission(Permission.BugsRead) },
    async (request) => {
      const { bugId } = request.params as { bugId: string };
      const existing = await bugService.getBug(bugId);
      assertProjectAccess(request, existing.projectId);
      return bugService.getBugTelemetry(bugId);
    },
  );

  app.get(
    '/api/v1/bugs/:bugId/comments',
    { preHandler: requirePermission(Permission.BugsRead) },
    async (request) => {
      const { bugId } = request.params as { bugId: string };
      const existing = await bugService.getBug(bugId);
      assertProjectAccess(request, existing.projectId);
      const comments = await bugService.listComments(bugId);
      return { comments };
    },
  );

  app.post(
    '/api/v1/bugs/:bugId/comments',
    { preHandler: requirePermission(Permission.BugsComment) },
    async (request, reply) => {
      const { bugId } = request.params as { bugId: string };
      const existing = await bugService.getBug(bugId);
      assertProjectAccess(request, existing.projectId);
      const { body } = CreateCommentBodySchema.parse(request.body);
      const comment = await bugService.addComment(bugId, body, actorFromRequest(request));
      return reply.code(201).send(comment);
    },
  );

  app.get(
    '/api/v1/bugs/:bugId/artifacts/:artifactId',
    { preHandler: requirePermission(Permission.BugsRead) },
    async (request, reply) => {
      const { bugId, artifactId } = request.params as { bugId: string; artifactId: string };
      const existing = await bugService.getBug(bugId);
      assertProjectAccess(request, existing.projectId);
      const { artifact, bytes } = await bugService.getVerifiedArtifact(bugId, artifactId);
      const safeName = sanitizeDownloadFilename(artifact.filename);

      reply.header('Content-Type', artifact.mimeType);
      reply.header('Content-Disposition', `attachment; filename="${safeName}"`);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Cache-Control', 'no-store');
      return reply.send(Buffer.from(bytes));
    },
  );

  function canUserManageKeyScope(
    userProjectIds: string[] | null,
    keyProjectIds: string[] | null,
  ): boolean {
    if (userProjectIds === null) {
      return true;
    }
    if (keyProjectIds === null) {
      return false;
    }
    return keyProjectIds.length > 0 && keyProjectIds.every((id) => userProjectIds.includes(id));
  }

  // MCP API Keys (Admin only)
  app.get(
    '/api/v1/mcp-keys',
    { preHandler: requirePermission(Permission.McpKeysRead) },
    async (request) => {
      const { projectId } = McpKeyQuerySchema.parse(request.query);
      if (projectId) {
        assertProjectAccess(request, projectId);
      }
      const user = request.authSession!.user;
      const keys = await bugService.listMcpKeys(projectId);
      const scoped = keys.filter((key) =>
        canUserManageKeyScope(user.projectIds, resolveMcpKeyProjectIds(key)),
      );
      return { keys: scoped };
    },
  );

  app.post(
    '/api/v1/mcp-keys',
    { preHandler: requirePermission(Permission.McpKeysWrite) },
    async (request, reply) => {
      const body = CreateMcpKeyBodySchema.parse(request.body);
      const user = request.authSession!.user;
      const requestedScope: string[] | null =
        body.projectIds !== undefined
          ? body.projectIds
          : body.projectId === '*'
            ? null
            : body.projectId
              ? [body.projectId]
              : null;
      if (!canUserManageKeyScope(user.projectIds, requestedScope)) {
        throw new AppError(
          403,
          AppErrorCode.Forbidden,
          'Cannot create an MCP key outside your allowed project scope',
        );
      }
      const actor = actorFromRequest(request);
      const created = await bugService.createMcpKey(
        {
          projectId: body.projectId,
          projectIds: body.projectIds,
          name: body.name,
          scopes: body.scopes,
          createdBy: actor.id,
        },
        actor,
      );
      return reply.code(201).send(created);
    },
  );

  app.delete(
    '/api/v1/mcp-keys/:keyId',
    { preHandler: requirePermission(Permission.McpKeysWrite) },
    async (request) => {
      const { keyId } = request.params as { keyId: string };
      const existing = await bugService.getMcpKey(keyId);
      if (
        !canUserManageKeyScope(
          request.authSession!.user.projectIds,
          resolveMcpKeyProjectIds(existing),
        )
      ) {
        throw new AppError(403, AppErrorCode.Forbidden, 'Access denied for this MCP key');
      }
      return bugService.revokeMcpKey(keyId, actorFromRequest(request));
    },
  );

  // MCP Playground
  app.get(
    '/api/v1/mcp-playground/tools',
    { preHandler: requirePermission(Permission.McpPlaygroundInvoke) },
    async () => ({
      tools: MCP_TOOL_CATALOG,
    }),
  );

  app.post(
    '/api/v1/mcp-playground/invoke',
    { preHandler: requirePermission(Permission.McpPlaygroundInvoke) },
    async (request) => {
      const body = McpPlaygroundInvokeSchema.parse(request.body);
      return invokeMcpToolForAdmin(
        bugService,
        resolveRuntimeBaseUrl(app, config),
        request.authSession!.user,
        body.toolName,
        body.arguments,
      );
    },
  );

  // Users & Roles (RBAC Management)
  app.get(
    '/api/v1/users',
    { preHandler: requirePermission(Permission.UsersRead) },
    async (request) => {
      const { status } = ListUsersQuerySchema.parse(request.query);
      const users = await userService.listUsers(status);
      return { users };
    },
  );

  app.post(
    '/api/v1/users',
    { preHandler: requirePermission(Permission.UsersManage) },
    async (request, reply) => {
      const body = PreAddUserBodySchema.parse(request.body);
      const created = await userService.preAddUser(
        {
          email: body.email,
          displayName: body.displayName,
          role: body.role,
          projectIds: body.projectIds ?? null,
        },
        actorFromRequest(request),
      );
      return reply.code(201).send(created);
    },
  );

  app.patch(
    '/api/v1/users/:userId',
    { preHandler: requirePermission(Permission.UsersManage) },
    async (request) => {
      const { userId } = request.params as { userId: string };
      const body = UpdateUserBodySchema.parse(request.body);
      return userService.updateUser(userId, body, actorFromRequest(request));
    },
  );

  app.post(
    '/api/v1/users/:userId/approve',
    { preHandler: requirePermission(Permission.UsersManage) },
    async (request) => {
      const { userId } = request.params as { userId: string };
      const body = ApproveUserBodySchema.parse(request.body);
      return userService.approveUser(
        userId,
        { role: body.role, projectIds: body.projectIds ?? null },
        actorFromRequest(request),
      );
    },
  );

  app.post(
    '/api/v1/users/:userId/reject',
    { preHandler: requirePermission(Permission.UsersManage) },
    async (request) => {
      const { userId } = request.params as { userId: string };
      return userService.rejectUser(userId, actorFromRequest(request));
    },
  );

  app.post(
    '/api/v1/users/:userId/suspend',
    { preHandler: requirePermission(Permission.UsersManage) },
    async (request) => {
      const { userId } = request.params as { userId: string };
      return userService.suspendUser(userId, actorFromRequest(request));
    },
  );

  app.post(
    '/api/v1/users/:userId/reactivate',
    { preHandler: requirePermission(Permission.UsersManage) },
    async (request) => {
      const { userId } = request.params as { userId: string };
      return userService.reactivateUser(userId, actorFromRequest(request));
    },
  );

  // Hosted Streamable HTTP MCP Endpoint (/mcp and /api/v1/mcp)
  async function handleMcpEndpoint(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const authHeader = getHeaderString(request.headers.authorization);
    const mcpKey = await bugService.authenticateMcpBearer(authHeader);
    const principal: McpPrincipal = {
      keyId: mcpKey.id,
      keyName: mcpKey.name,
      projectIds: resolveMcpKeyProjectIds(mcpKey),
      scopes: mcpKey.scopes,
      actorType: CommentAuthorType.Agent,
    };

    // Preserve strict security headers before hijacking raw Node ServerResponse
    reply.raw.setHeader('Content-Security-Policy', STRICT_CSP_VALUE);
    reply.raw.setHeader('X-Content-Type-Options', 'nosniff');
    reply.raw.setHeader('X-Frame-Options', 'DENY');
    reply.raw.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.raw.setHeader('Permissions-Policy', PERMISSIONS_POLICY_VALUE);
    reply.raw.setHeader('Cache-Control', 'no-store');

    reply.hijack();
    await handleMcpHttpRequest({
      bugService,
      apiBaseUrl: resolveRuntimeBaseUrl(app, config),
      principal,
      req: request.raw,
      res: reply.raw,
      parsedBody: request.body,
    });
  }

  app.post('/api/v1/mcp', handleMcpEndpoint);
  app.all('/mcp', handleMcpEndpoint);

  return app;
}
