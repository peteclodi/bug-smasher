import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export enum StorageMode {
  LocalFs = 'local_fs',
  Gcs = 'gcs',
}

export enum RepositoryMode {
  InMemory = 'in_memory',
  Firestore = 'firestore',
}

export enum AuthMode {
  Firebase = 'firebase',
  LocalDev = 'local_dev',
}

export interface ApiConfig {
  nodeEnv: string;
  isProduction: boolean;
  host: string;
  port: number;
  publicBaseUrl: string;
  dashboardBaseUrl?: string;
  cookieSecure: boolean;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  sessionSecret: string;
  uploadTokenSecret: string;
  adminAllowedOrigins: string[];
  adminEmails: string[];
  storageMode: StorageMode;
  localStorageDir: string;
  gcsBucket?: string;
  repositoryMode: RepositoryMode;
  firestoreProjectId?: string;
  firebaseProjectId?: string;
  firebaseCheckRevoked: boolean;
  authMode: AuthMode;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  seedDemoProject: boolean;
  demoIngestKey?: string;
  localDevMcpKey?: string;
  selfWidgetProjectId?: string;
  selfWidgetIngestKey?: string;
}

function parseCsv(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function resolveRequiredSecret(
  env: NodeJS.ProcessEnv,
  name: 'SESSION_SECRET' | 'UPLOAD_TOKEN_SECRET',
  isProduction: boolean,
): string {
  const value = env[name]?.trim();
  if (value && value.length >= 32) {
    return value;
  }
  if (isProduction) {
    throw new Error(
      `Missing or weak required secret "${name}" in production environment (must be at least 32 characters).`,
    );
  }
  if (value && value.length > 0) {
    return value;
  }
  if (env.NODE_ENV !== 'test') {
    console.warn(
      `[bug-smasher-api] ${name} is not set; generating ephemeral CSPRNG secret for local development. Not suitable for horizontal scaling or production.`,
    );
  }
  return crypto.randomBytes(32).toString('hex');
}

function readPortsJsonPort(appKey: string, fallback: string): string {
  try {
    const raw = fs.readFileSync(path.join(process.cwd(), 'ports.json'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'apps' in parsed &&
      typeof (parsed as Record<string, unknown>)['apps'] === 'object' &&
      (parsed as Record<string, unknown>)['apps'] !== null
    ) {
      const apps = (parsed as { apps: Record<string, unknown> }).apps;
      const entry = apps[appKey];
      if (
        typeof entry === 'object' &&
        entry !== null &&
        'port' in entry &&
        typeof (entry as Record<string, unknown>)['port'] === 'number'
      ) {
        return String((entry as Record<string, unknown>)['port']);
      }
    }
  } catch {
    // Missing or unreadable ports.json falls back to the hardcoded default port.
  }
  return fallback;
}

function parsePort(raw: string | undefined): number {
  const defaultPort = readPortsJsonPort('backend', '5000');
  const parsed = Number.parseInt(raw ?? defaultPort, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid PORT configuration: ${String(raw)}`);
  }
  return parsed;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function readDevFirebaseProjectIdFallback(): string | undefined {
  try {
    const raw = fs.readFileSync(path.join(process.cwd(), '.firebaserc'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'projects' in parsed &&
      typeof (parsed as Record<string, unknown>)['projects'] === 'object' &&
      (parsed as Record<string, unknown>)['projects'] !== null
    ) {
      const projects = (parsed as { projects: Record<string, unknown> }).projects;
      const defaultProject = projects['default'];
      if (typeof defaultProject === 'string' && defaultProject.trim().length > 0) {
        return defaultProject.trim();
      }
    }
  } catch {
    // Missing or unreadable .firebaserc in local dev simply skips Firebase hybrid verification.
  }
  return undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';

  // Cloud Run explicitly injects HOST=0.0.0.0 in Dockerfile; default MUST be 127.0.0.1.
  const host = env.HOST?.trim() || '127.0.0.1';
  const port = parsePort(env.PORT);

  const firestoreProjectId =
    env.FIRESTORE_PROJECT_ID?.trim() ||
    env.GCP_PROJECT_ID?.trim() ||
    env.GOOGLE_CLOUD_PROJECT?.trim() ||
    undefined;

  const firebaseProjectId =
    env.FIREBASE_PROJECT_ID?.trim() ||
    firestoreProjectId ||
    (nodeEnv === 'development' ? readDevFirebaseProjectIdFallback() : undefined);

  // Never allow disabling revocation checks in production.
  const firebaseCheckRevoked = isProduction ? true : env.FIREBASE_CHECK_REVOKED === 'true';

  const gcsBucket = env.GCS_BUCKET?.trim() || env.GCS_ARTIFACTS_BUCKET?.trim() || undefined;

  const tlsCertPath = env.TLS_CERT_PATH?.trim() || undefined;
  const tlsKeyPath = env.TLS_KEY_PATH?.trim() || undefined;
  if (Boolean(tlsCertPath) !== Boolean(tlsKeyPath)) {
    throw new Error('Both TLS_CERT_PATH and TLS_KEY_PATH must be set together to enable HTTPS');
  }
  const hasTls = Boolean(tlsCertPath && tlsKeyPath);

  const fallbackBaseUrl =
    isProduction && firestoreProjectId
      ? `https://${firestoreProjectId}.web.app`
      : `${hasTls ? 'https' : 'http'}://${host}:${port}`;
  const publicBaseUrl = (env.PUBLIC_BASE_URL?.trim() || fallbackBaseUrl).replace(/\/+$/, '');
  const dashboardBaseUrl = env.DASHBOARD_BASE_URL?.trim().replace(/\/+$/, '') || undefined;

  const sessionSecret = resolveRequiredSecret(env, 'SESSION_SECRET', isProduction);
  const uploadTokenSecret = resolveRequiredSecret(env, 'UPLOAD_TOKEN_SECRET', isProduction);

  const defaultProdOrigins =
    isProduction && firestoreProjectId
      ? [`https://${firestoreProjectId}.web.app`, `https://${firestoreProjectId}.firebaseapp.com`]
      : [];
  const useAiPort = Boolean(env.AI_PORT_MODE?.trim() || env.AGENT?.trim());
  const fePort = env.FE_PORT?.trim() || (useAiPort ? '4600' : '4300');
  const defaultOrigins = isProduction
    ? defaultProdOrigins
    : [
        `http://127.0.0.1:${fePort}`,
        `http://localhost:${fePort}`,
        `https://127.0.0.1:${fePort}`,
        `https://localhost:${fePort}`,
        'http://127.0.0.1:4200',
        'http://localhost:4200',
        'http://127.0.0.1:4300',
        'https://127.0.0.1:4300',
        'https://localhost:4300',
        'http://127.0.0.1:4600',
        'https://127.0.0.1:4600',
        'https://localhost:4600',
        'https://127.0.0.1:4200',
        'https://localhost:4200',
      ];
  const configuredOrigins = parseCsv(env.ADMIN_ALLOWED_ORIGINS);
  const adminAllowedOrigins = configuredOrigins.length > 0 ? configuredOrigins : defaultOrigins;

  const storageMode =
    env.STORAGE_MODE === StorageMode.Gcs || (isProduction && Boolean(gcsBucket))
      ? StorageMode.Gcs
      : StorageMode.LocalFs;

  const repositoryMode =
    env.REPOSITORY_MODE === RepositoryMode.Firestore ||
    (isProduction && Boolean(firestoreProjectId))
      ? RepositoryMode.Firestore
      : RepositoryMode.InMemory;

  const authMode =
    isProduction || env.AUTH_MODE === AuthMode.Firebase ? AuthMode.Firebase : AuthMode.LocalDev;

  const cookieSecure = isProduction || hasTls || publicBaseUrl.startsWith('https://');
  const localStorageDir = path.resolve(
    env.LOCAL_STORAGE_DIR?.trim() || path.join(process.cwd(), '.bug-smasher-storage'),
  );

  const seedDemoProject = !isProduction && env.SEED_DEMO_PROJECT === 'true';
  const demoIngestKey = !isProduction ? env.DEMO_INGEST_KEY?.trim() : undefined;
  const localDevMcpKey = !isProduction ? env.LOCAL_DEV_MCP_KEY?.trim() || undefined : undefined;
  const selfWidgetProjectId = env.SELF_WIDGET_PROJECT_ID?.trim() || undefined;
  const selfWidgetIngestKey = env.SELF_WIDGET_INGEST_KEY?.trim() || undefined;

  return {
    nodeEnv,
    isProduction,
    host,
    port,
    publicBaseUrl,
    dashboardBaseUrl,
    cookieSecure,
    tlsCertPath,
    tlsKeyPath,
    sessionSecret,
    uploadTokenSecret,
    adminAllowedOrigins,
    adminEmails: parseCsv(env.ADMIN_EMAILS),
    storageMode,
    localStorageDir,
    gcsBucket,
    repositoryMode,
    firestoreProjectId,
    firebaseProjectId,
    firebaseCheckRevoked,
    authMode,
    rateLimitMax: parsePositiveInt(env.RATE_LIMIT_MAX, 300),
    rateLimitWindowMs: parsePositiveInt(env.RATE_LIMIT_WINDOW_MS, 60_000),
    seedDemoProject,
    demoIngestKey,
    localDevMcpKey,
    selfWidgetProjectId,
    selfWidgetIngestKey,
  };
}
