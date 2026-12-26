import {
  BugPlatform,
  WidgetCorner,
  WidgetTheme,
  canMcpKeyAccessProject,
  resolveBugPriority,
  resolveReportSource,
  resolveReportType,
  type ArtifactRef,
  type AuditLogEntry,
  type BugComment,
  type BugReport,
  type UserRecord,
  type UserStatus,
  type WidgetConfig,
} from '@bug-smasher/shared';
import type {
  BugRepositoryPort,
  BugSearchFilter,
  BugTelemetry,
  SessionRecord,
  StoredMcpKey,
  StoredProject,
} from '../domain/ports.js';
import { sha256Hex } from '../security/cookies-and-csrf.js';

export interface DemoSeedOptions {
  projectId?: string;
  name?: string;
  slug?: string;
  ingestKey: string;
  allowedOrigins?: string[];
}

function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

function bugHasWasmError(bug: BugReport): boolean {
  if (!bug.wasmDiagnostics) {
    return false;
  }
  if (bug.wasmDiagnostics.panicCount > 0) {
    return true;
  }
  return bug.wasmDiagnostics.modules.some((mod) => Boolean(mod.lastPanicMessage));
}

export class InMemoryBugRepository implements BugRepositoryPort {
  private readonly projects = new Map<string, StoredProject>();
  private readonly bugs = new Map<string, BugReport>();
  private readonly telemetry = new Map<string, BugTelemetry>();
  private readonly comments = new Map<string, BugComment[]>();
  private readonly mcpKeys = new Map<string, StoredMcpKey>();
  private readonly auditLogs: AuditLogEntry[] = [];
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly users = new Map<string, UserRecord>();

  public constructor(seed?: DemoSeedOptions) {
    if (seed) {
      this.seedDemoProject(seed);
    }
  }

  public seedDemoProject(seed: DemoSeedOptions): StoredProject {
    const now = new Date().toISOString();
    const widgetConfig: WidgetConfig = {
      corner: WidgetCorner.BottomRight,
      theme: WidgetTheme.Dark,
      hotkey: 'Ctrl+Shift+B',
      captureConsole: true,
      captureNetwork: true,
      captureWasm: true,
      maxLogEntries: 500,
      maxNetworkEntries: 200,
      allowedOrigins: seed.allowedOrigins ?? [
        'http://127.0.0.1:4200',
        'http://localhost:4200',
        'http://127.0.0.1:4300',
      ],
    };
    const project: StoredProject = {
      id: seed.projectId ?? 'proj_demo',
      name: seed.name ?? 'Bug Smasher Demo App',
      slug: seed.slug ?? 'demo-app',
      platform: BugPlatform.Web,
      createdAt: now,
      updatedAt: now,
      widgetConfig,
      ingestKeyPrefix: seed.ingestKey.slice(0, 14),
      ingestKeyHash: sha256Hex(seed.ingestKey),
    };
    this.projects.set(project.id, cloneValue(project));
    return cloneValue(project);
  }

  public async createProject(project: StoredProject): Promise<StoredProject> {
    this.projects.set(project.id, cloneValue(project));
    return cloneValue(project);
  }

  public async getProjectById(id: string): Promise<StoredProject | null> {
    const found = this.projects.get(id);
    return found ? cloneValue(found) : null;
  }

  public async getProjectBySlug(slug: string): Promise<StoredProject | null> {
    for (const project of this.projects.values()) {
      if (project.slug === slug) {
        return cloneValue(project);
      }
    }
    return null;
  }

  public async getProjectByIngestKeyHash(keyHash: string): Promise<StoredProject | null> {
    for (const project of this.projects.values()) {
      if (project.ingestKeyHash === keyHash) {
        return cloneValue(project);
      }
    }
    return null;
  }

  public async listProjects(): Promise<StoredProject[]> {
    return Array.from(this.projects.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((item) => cloneValue(item));
  }

  public async updateProject(
    id: string,
    patch: Partial<
      Pick<
        StoredProject,
        'name' | 'platform' | 'widgetConfig' | 'ingestKeyHash' | 'ingestKeyPrefix' | 'updatedAt'
      >
    >,
  ): Promise<StoredProject | null> {
    const existing = this.projects.get(id);
    if (!existing) {
      return null;
    }
    const updated: StoredProject = {
      ...existing,
      ...patch,
      widgetConfig: patch.widgetConfig ? cloneValue(patch.widgetConfig) : existing.widgetConfig,
    };
    this.projects.set(id, cloneValue(updated));
    return cloneValue(updated);
  }

  public async createBug(bug: BugReport): Promise<BugReport> {
    this.bugs.set(bug.id, cloneValue(bug));
    return cloneValue(bug);
  }

  public async getBugById(bugId: string): Promise<BugReport | null> {
    const found = this.bugs.get(bugId);
    return found ? cloneValue(found) : null;
  }

  public async searchBugs(filter: BugSearchFilter): Promise<BugReport[]> {
    const queryLower = filter.query?.trim().toLowerCase();
    const matches = Array.from(this.bugs.values()).filter((bug) => {
      if (filter.projectId && bug.projectId !== filter.projectId) {
        return false;
      }
      if (filter.projectIds && !filter.projectIds.includes(bug.projectId)) {
        return false;
      }
      if (filter.platform && bug.platform !== filter.platform) {
        return false;
      }
      if (filter.status && bug.status !== filter.status) {
        return false;
      }
      if (filter.severity && bug.severity !== filter.severity) {
        return false;
      }
      if (filter.priority && resolveBugPriority(bug.priority, bug.severity) !== filter.priority) {
        return false;
      }
      if (filter.reportType && resolveReportType(bug.reportType) !== filter.reportType) {
        return false;
      }
      if (filter.reportSource && resolveReportSource(bug.reportSource) !== filter.reportSource) {
        return false;
      }
      if (filter.hasWasmError !== undefined && bugHasWasmError(bug) !== filter.hasWasmError) {
        return false;
      }
      if (queryLower) {
        const haystack = [
          bug.id,
          bug.title,
          bug.description,
          ...bug.tags,
          bug.wasmDiagnostics?.modules.map((m) => m.lastPanicMessage ?? '').join(' ') ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(queryLower)) {
          return false;
        }
      }
      return true;
    });

    matches.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const offset = Math.max(0, filter.offset ?? 0);
    const limit = Math.min(200, Math.max(1, filter.limit ?? 50));
    return matches.slice(offset, offset + limit).map((bug) => cloneValue(bug));
  }

  public async updateBug(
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
  ): Promise<BugReport | null> {
    const existing = this.bugs.get(bugId);
    if (!existing) {
      return null;
    }
    const updated: BugReport = {
      ...existing,
      ...patch,
    };
    if (patch.assignee === undefined && 'assignee' in patch) {
      delete updated.assignee;
    }
    this.bugs.set(bugId, cloneValue(updated));
    return cloneValue(updated);
  }

  public async updateBugArtifacts(
    bugId: string,
    artifacts: ArtifactRef[],
    updatedAt: string,
    finalizedAt?: string,
  ): Promise<BugReport | null> {
    const existing = this.bugs.get(bugId);
    if (!existing) {
      return null;
    }
    const updated: BugReport = {
      ...existing,
      artifacts: cloneValue(artifacts),
      updatedAt,
      ...(finalizedAt ? { finalizedAt } : {}),
    };
    this.bugs.set(bugId, cloneValue(updated));
    return cloneValue(updated);
  }

  public async saveBugTelemetry(telemetry: BugTelemetry): Promise<void> {
    this.telemetry.set(telemetry.bugId, cloneValue(telemetry));
  }

  public async getBugTelemetry(bugId: string): Promise<BugTelemetry | null> {
    const found = this.telemetry.get(bugId);
    return found ? cloneValue(found) : null;
  }

  public async addComment(comment: BugComment): Promise<BugComment> {
    const existingList = this.comments.get(comment.bugId) ?? [];
    existingList.push(cloneValue(comment));
    this.comments.set(comment.bugId, existingList);

    const bug = this.bugs.get(comment.bugId);
    if (bug) {
      bug.commentCount = existingList.length;
      bug.updatedAt = comment.createdAt;
    }
    return cloneValue(comment);
  }

  public async listComments(bugId: string): Promise<BugComment[]> {
    const existingList = this.comments.get(bugId) ?? [];
    return existingList
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((item) => cloneValue(item));
  }

  public async createMcpKey(key: StoredMcpKey): Promise<StoredMcpKey> {
    this.mcpKeys.set(key.id, cloneValue(key));
    return cloneValue(key);
  }

  public async getMcpKeyById(keyId: string): Promise<StoredMcpKey | null> {
    const found = this.mcpKeys.get(keyId);
    return found ? cloneValue(found) : null;
  }

  public async getMcpKeyByHash(keyHash: string): Promise<StoredMcpKey | null> {
    for (const key of this.mcpKeys.values()) {
      if (key.keyHash === keyHash) {
        return cloneValue(key);
      }
    }
    return null;
  }

  public async listMcpKeys(projectId?: string): Promise<StoredMcpKey[]> {
    return Array.from(this.mcpKeys.values())
      .filter((key) => (!projectId ? true : canMcpKeyAccessProject(key, projectId)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((key) => cloneValue(key));
  }

  public async touchMcpKeyLastUsed(keyId: string, timestamp: string): Promise<void> {
    const found = this.mcpKeys.get(keyId);
    if (found) {
      found.lastUsedAt = timestamp;
    }
  }

  public async revokeMcpKey(keyId: string, revokedAt: string): Promise<StoredMcpKey | null> {
    const found = this.mcpKeys.get(keyId);
    if (!found) {
      return null;
    }
    found.revokedAt = revokedAt;
    return cloneValue(found);
  }

  public async appendAuditLog(entry: AuditLogEntry): Promise<AuditLogEntry> {
    this.auditLogs.push(cloneValue(entry));
    return cloneValue(entry);
  }

  public async listAuditLogs(projectId?: string, limit = 100): Promise<AuditLogEntry[]> {
    const filtered = this.auditLogs
      .filter((entry) => (!projectId ? true : entry.projectId === projectId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return filtered.slice(0, Math.max(1, limit)).map((entry) => cloneValue(entry));
  }

  public async createSession(session: SessionRecord): Promise<SessionRecord> {
    this.sessions.set(session.id, cloneValue(session));
    return cloneValue(session);
  }

  public async getSession(sessionId: string): Promise<SessionRecord | null> {
    const found = this.sessions.get(sessionId);
    return found ? cloneValue(found) : null;
  }

  public async revokeSession(sessionId: string, revokedAt: string): Promise<void> {
    const found = this.sessions.get(sessionId);
    if (found) {
      found.revokedAt = revokedAt;
    }
  }

  public async revokeAllUserSessions(uid: string, revokedAt: string): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.user.uid === uid && !session.revokedAt) {
        session.revokedAt = revokedAt;
      }
    }
  }

  public async upsertUser(user: UserRecord): Promise<UserRecord> {
    this.users.set(user.id, cloneValue(user));
    return cloneValue(user);
  }

  public async getUserById(id: string): Promise<UserRecord | null> {
    const found = this.users.get(id);
    return found ? cloneValue(found) : null;
  }

  public async getUserByUid(uid: string): Promise<UserRecord | null> {
    for (const user of this.users.values()) {
      if (user.uid === uid) {
        return cloneValue(user);
      }
    }
    return null;
  }

  public async getUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === normalized) {
        return cloneValue(user);
      }
    }
    return null;
  }

  public async listUsers(status?: UserStatus): Promise<UserRecord[]> {
    return Array.from(this.users.values())
      .filter((user) => (status ? user.status === status : true))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((user) => cloneValue(user));
  }

  public async deleteUserById(id: string): Promise<void> {
    this.users.delete(id);
  }
}
