import type {
  AppLogEntry,
  ArtifactMimeType,
  ArtifactRef,
  ArtifactUploadGrant,
  AuditLogEntry,
  BugComment,
  BugPlatform,
  BugPriority,
  BugReport,
  BugSeverity,
  BugStatus,
  McpKeySummary,
  McpScope,
  NetworkLogEntry,
  Permission,
  Project,
  ReportSource,
  ReportType,
  UserRecord,
  UserRole,
  UserStatus,
  WidgetConfig,
} from '@bug-smasher/shared';

export enum SnippetTarget {
  Web = 'web',
  Wasm = 'wasm',
  RustWindows = 'rust-windows',
  RustAndroid = 'rust-android',
}

export enum AppErrorCode {
  Unauthorized = 'UNAUTHORIZED',
  AccessRequestPending = 'ACCESS_REQUEST_PENDING',
  Forbidden = 'FORBIDDEN',
  NotFound = 'NOT_FOUND',
  BadRequest = 'BAD_REQUEST',
  Conflict = 'CONFLICT',
  PayloadTooLarge = 'PAYLOAD_TOO_LARGE',
  TooManyRequests = 'TOO_MANY_REQUESTS',
  InternalError = 'INTERNAL_ERROR',
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: AppErrorCode;

  public constructor(statusCode: number, code: AppErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface VerifiedIdentity {
  uid: string;
  email: string;
  displayName: string;
  isBootstrapAdmin: boolean;
}

export interface AuthenticatedUser {
  uid: string;
  userId: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  projectIds: string[] | null;
  permissions: Permission[];
  isAdmin: boolean;
}

export interface SessionRecord {
  id: string;
  user: AuthenticatedUser;
  csrfToken: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
}

export interface StoredProject extends Project {
  ingestKeyHash: string;
}

export interface StoredMcpKey extends McpKeySummary {
  keyHash: string;
}

export interface BugTelemetry {
  bugId: string;
  projectId: string;
  appLogs: AppLogEntry[];
  networkLogs: NetworkLogEntry[];
  updatedAt: string;
}

export interface BugSearchFilter {
  projectId?: string;
  projectIds?: string[];
  reportType?: ReportType;
  reportSource?: ReportSource;
  reportTarget?: string;
  platform?: BugPlatform;
  status?: BugStatus;
  severity?: BugSeverity;
  priority?: BugPriority;
  hasWasmError?: boolean;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface CreateProjectInput {
  name: string;
  slug?: string;
  platform: BugPlatform;
  widgetConfig?: Partial<WidgetConfig>;
  targets?: string[];
}

export interface UpdateProjectInput {
  name?: string;
  platform?: BugPlatform;
  widgetConfig?: Partial<WidgetConfig>;
  targets?: string[];
}

export interface UpdateBugInput {
  title?: string;
  description?: string;
  status?: BugStatus;
  severity?: BugSeverity;
  priority?: BugPriority;
  tags?: string[];
  assignee?: string | null;
}

export interface CreateMcpKeyInput {
  projectId?: string;
  projectIds?: string[] | null;
  name: string;
  scopes: McpScope[];
  createdBy: string;
}

export interface CreatedMcpKey {
  key: McpKeySummary;
  apiKey: string;
}

export interface UploadGrantParams {
  projectId: string;
  bugId: string;
  artifactId: string;
  filename: string;
  mimeType: ArtifactMimeType;
  sizeBytes: number;
  sha256: string;
  baseUrl: string;
}

export interface UploadTokenPayload {
  bugId: string;
  projectId: string;
  artifactId: string;
  gcsPath: string;
  mimeType: ArtifactMimeType;
  sizeBytes: number;
  sha256: string;
  expiresAt: string;
}

export interface BugRepositoryPort {
  createProject(project: StoredProject): Promise<StoredProject>;
  getProjectById(id: string): Promise<StoredProject | null>;
  getProjectBySlug(slug: string): Promise<StoredProject | null>;
  getProjectByIngestKeyHash(keyHash: string): Promise<StoredProject | null>;
  listProjects(): Promise<StoredProject[]>;
  updateProject(
    id: string,
    patch: Partial<
      Pick<
        StoredProject,
        | 'name'
        | 'platform'
        | 'widgetConfig'
        | 'targets'
        | 'ingestKeyHash'
        | 'ingestKeyPrefix'
        | 'updatedAt'
      >
    >,
  ): Promise<StoredProject | null>;

  createBug(bug: BugReport): Promise<BugReport>;
  getBugById(bugId: string): Promise<BugReport | null>;
  searchBugs(filter: BugSearchFilter): Promise<BugReport[]>;
  updateBug(
    bugId: string,
    patch: Partial<
      Pick<
        BugReport,
        | 'title'
        | 'description'
        | 'status'
        | 'severity'
        | 'priority'
        | 'tags'
        | 'assignee'
        | 'artifacts'
        | 'updatedAt'
        | 'finalizedAt'
        | 'commentCount'
      >
    >,
  ): Promise<BugReport | null>;
  updateBugArtifacts(
    bugId: string,
    artifacts: ArtifactRef[],
    updatedAt: string,
    finalizedAt?: string,
  ): Promise<BugReport | null>;

  saveBugTelemetry(telemetry: BugTelemetry): Promise<void>;
  getBugTelemetry(bugId: string): Promise<BugTelemetry | null>;

  addComment(comment: BugComment): Promise<BugComment>;
  listComments(bugId: string): Promise<BugComment[]>;

  createMcpKey(key: StoredMcpKey): Promise<StoredMcpKey>;
  getMcpKeyById(keyId: string): Promise<StoredMcpKey | null>;
  getMcpKeyByHash(keyHash: string): Promise<StoredMcpKey | null>;
  listMcpKeys(projectId?: string): Promise<StoredMcpKey[]>;
  touchMcpKeyLastUsed(keyId: string, timestamp: string): Promise<void>;
  revokeMcpKey(keyId: string, revokedAt: string): Promise<StoredMcpKey | null>;

  appendAuditLog(entry: AuditLogEntry): Promise<AuditLogEntry>;
  listAuditLogs(projectId?: string, limit?: number): Promise<AuditLogEntry[]>;

  createSession(session: SessionRecord): Promise<SessionRecord>;
  getSession(sessionId: string): Promise<SessionRecord | null>;
  revokeSession(sessionId: string, revokedAt: string): Promise<void>;
  revokeAllUserSessions(uid: string, revokedAt: string): Promise<void>;

  upsertUser(user: UserRecord): Promise<UserRecord>;
  getUserById(id: string): Promise<UserRecord | null>;
  getUserByUid(uid: string): Promise<UserRecord | null>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  listUsers(status?: UserStatus): Promise<UserRecord[]>;
  deleteUserById(id: string): Promise<void>;
  checkReadiness?(): Promise<void>;
}

export interface ArtifactStoragePort {
  createUploadGrant(params: UploadGrantParams): Promise<ArtifactUploadGrant>;
  verifyUploadToken?(token: string): UploadTokenPayload | null;
  writeObject(gcsPath: string, data: Uint8Array, mimeType: ArtifactMimeType): Promise<void>;
  readFirstBytes(gcsPath: string, maxBytes: number): Promise<Uint8Array | null>;
  readObject(gcsPath: string): Promise<Uint8Array | null>;
  deleteObject(gcsPath: string): Promise<void>;
  checkReadiness?(): Promise<void>;
}

export interface ArtifactScanContext {
  projectId: string;
  bugId: string;
  artifactId: string;
  mimeType: ArtifactMimeType;
  data: Uint8Array;
}

export interface ArtifactScanResult {
  safe: boolean;
  reason?: string;
  engine?: string;
}

export interface ArtifactScannerPort {
  scan(context: ArtifactScanContext): Promise<ArtifactScanResult>;
}

export interface AuthVerifierPort {
  verifyIdToken(token: string): Promise<VerifiedIdentity>;
}
