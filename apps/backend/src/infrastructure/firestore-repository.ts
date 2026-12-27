import {
  FieldValue,
  Firestore,
  type DocumentData,
  type Query,
  type Settings,
} from '@google-cloud/firestore';
import {
  canMcpKeyAccessProject,
  resolveBugPriority,
  resolveReportSource,
  resolveReportType,
  type ArtifactRef,
  AuditLogEntry,
  BugComment,
  BugReport,
  UserRecord,
  UserStatus,
} from '@bug-smasher/shared';
import type {
  BugRepositoryPort,
  BugSearchFilter,
  BugTelemetry,
  SessionRecord,
  StoredMcpKey,
  StoredProject,
} from '../domain/ports.js';

const COLLECTION_PROJECTS = 'projects';
const COLLECTION_BUGS = 'bugs';
const SUBCOLLECTION_COMMENTS = 'comments';
const SUBCOLLECTION_TELEMETRY = 'telemetry';
const TELEMETRY_DOC_ID = 'latest';
const COLLECTION_MCP_KEYS = 'mcpKeys';
const COLLECTION_AUDIT_LOGS = 'auditLogs';
const COLLECTION_SESSIONS = 'sessions';
const COLLECTION_USERS = 'users';

export const DEFAULT_AUDIT_LOG_LIMIT = 100;
export const MAX_AUDIT_LOG_LIMIT = 500;
export const DEFAULT_BUG_SEARCH_LIMIT = 50;
export const MAX_BUG_SEARCH_LIMIT = 200;
export const MAX_BUG_SEARCH_SCAN_LIMIT = 500;
export const FIRESTORE_IN_QUERY_MAX = 30;

function clampPositiveInt(value: number, fallback: number, max: number): number {
  const normalized = Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(1, normalized));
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

function stripUndefined<T extends object>(record: T): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
    if (value !== undefined) {
      output[key] = value;
    }
  }
  return output;
}

export class FirestoreBugRepository implements BugRepositoryPort {
  private readonly db: Firestore;

  public constructor(options?: { projectId?: string; firestore?: Firestore }) {
    if (options?.firestore) {
      this.db = options.firestore;
    } else {
      const settings: Settings = { ignoreUndefinedProperties: true };
      if (options?.projectId) {
        settings.projectId = options.projectId;
      }
      this.db = new Firestore(settings);
    }
  }

  public async createProject(project: StoredProject): Promise<StoredProject> {
    await this.db.collection(COLLECTION_PROJECTS).doc(project.id).set(stripUndefined(project));
    return project;
  }

  public async getProjectById(id: string): Promise<StoredProject | null> {
    const snap = await this.db.collection(COLLECTION_PROJECTS).doc(id).get();
    if (!snap.exists) {
      return null;
    }
    return snap.data() as StoredProject;
  }

  public async getProjectBySlug(slug: string): Promise<StoredProject | null> {
    const snap = await this.db
      .collection(COLLECTION_PROJECTS)
      .where('slug', '==', slug)
      .limit(1)
      .get();
    const doc = snap.docs[0];
    return doc ? (doc.data() as StoredProject) : null;
  }

  public async getProjectByIngestKeyHash(keyHash: string): Promise<StoredProject | null> {
    const snap = await this.db
      .collection(COLLECTION_PROJECTS)
      .where('ingestKeyHash', '==', keyHash)
      .limit(1)
      .get();
    const doc = snap.docs[0];
    return doc ? (doc.data() as StoredProject) : null;
  }

  public async listProjects(): Promise<StoredProject[]> {
    const snap = await this.db.collection(COLLECTION_PROJECTS).orderBy('createdAt', 'desc').get();
    return snap.docs.map((doc) => doc.data() as StoredProject);
  }

  public async updateProject(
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
  ): Promise<StoredProject | null> {
    const ref = this.db.collection(COLLECTION_PROJECTS).doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return null;
    }
    await ref.update(stripUndefined(patch));
    const refreshed = await ref.get();
    return refreshed.exists ? (refreshed.data() as StoredProject) : null;
  }

  public async createBug(bug: BugReport): Promise<BugReport> {
    await this.db.collection(COLLECTION_BUGS).doc(bug.id).set(stripUndefined(bug));
    return bug;
  }

  public async getBugById(bugId: string): Promise<BugReport | null> {
    const snap = await this.db.collection(COLLECTION_BUGS).doc(bugId).get();
    return snap.exists ? (snap.data() as BugReport) : null;
  }

  public async searchBugs(filter: BugSearchFilter): Promise<BugReport[]> {
    const uniqueProjectIds = filter.projectIds ? Array.from(new Set(filter.projectIds)) : undefined;
    if (uniqueProjectIds && uniqueProjectIds.length === 0) {
      return [];
    }
    if (filter.projectId && uniqueProjectIds && !uniqueProjectIds.includes(filter.projectId)) {
      return [];
    }

    let query: Query<DocumentData> = this.db.collection(COLLECTION_BUGS);
    let pushedProjectFilter = false;
    if (filter.projectId) {
      query = query.where('projectId', '==', filter.projectId);
      pushedProjectFilter = true;
    } else if (uniqueProjectIds && uniqueProjectIds.length === 1) {
      query = query.where('projectId', '==', uniqueProjectIds[0]);
      pushedProjectFilter = true;
    } else if (uniqueProjectIds && uniqueProjectIds.length <= FIRESTORE_IN_QUERY_MAX) {
      query = query.where('projectId', 'in', uniqueProjectIds);
      pushedProjectFilter = true;
    }
    if (filter.platform) {
      query = query.where('platform', '==', filter.platform);
    }
    if (filter.status) {
      query = query.where('status', '==', filter.status);
    }
    if (filter.severity) {
      query = query.where('severity', '==', filter.severity);
    }

    const queryLower = filter.query?.trim().toLowerCase();
    const hasPostFilters = Boolean(
      (uniqueProjectIds && !pushedProjectFilter) ||
      filter.priority ||
      filter.reportType ||
      filter.reportSource ||
      filter.reportTarget ||
      filter.hasWasmError !== undefined ||
      queryLower,
    );

    const rawOffset = filter.offset ?? 0;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
    const limit = clampPositiveInt(
      filter.limit ?? DEFAULT_BUG_SEARCH_LIMIT,
      DEFAULT_BUG_SEARCH_LIMIT,
      MAX_BUG_SEARCH_LIMIT,
    );
    const scanLimit = hasPostFilters
      ? MAX_BUG_SEARCH_SCAN_LIMIT
      : Math.min(MAX_BUG_SEARCH_SCAN_LIMIT, offset + limit);

    const snap = await query.orderBy('createdAt', 'desc').limit(scanLimit).get();
    const results = snap.docs
      .map((doc) => doc.data() as BugReport)
      .filter((bug) => {
        if (uniqueProjectIds && !uniqueProjectIds.includes(bug.projectId)) {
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
        if (filter.reportTarget && bug.reportTarget !== filter.reportTarget) {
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
            bug.reportTarget ?? '',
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
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return results.slice(offset, offset + limit);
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
    const ref = this.db.collection(COLLECTION_BUGS).doc(bugId);
    const snap = await ref.get();
    if (!snap.exists) {
      return null;
    }
    const updatePayload = stripUndefined(patch);
    if ('assignee' in patch && patch.assignee === undefined) {
      updatePayload.assignee = FieldValue.delete();
    }
    await ref.update(updatePayload);
    const refreshed = await ref.get();
    return refreshed.exists ? (refreshed.data() as BugReport) : null;
  }

  public async updateBugArtifacts(
    bugId: string,
    artifacts: ArtifactRef[],
    updatedAt: string,
    finalizedAt?: string,
  ): Promise<BugReport | null> {
    return this.updateBug(bugId, {
      artifacts,
      updatedAt,
      ...(finalizedAt ? { finalizedAt } : {}),
    });
  }

  public async saveBugTelemetry(telemetry: BugTelemetry): Promise<void> {
    await this.db
      .collection(COLLECTION_BUGS)
      .doc(telemetry.bugId)
      .collection(SUBCOLLECTION_TELEMETRY)
      .doc(TELEMETRY_DOC_ID)
      .set(stripUndefined(telemetry));
  }

  public async getBugTelemetry(bugId: string): Promise<BugTelemetry | null> {
    const snap = await this.db
      .collection(COLLECTION_BUGS)
      .doc(bugId)
      .collection(SUBCOLLECTION_TELEMETRY)
      .doc(TELEMETRY_DOC_ID)
      .get();
    return snap.exists ? (snap.data() as BugTelemetry) : null;
  }

  public async addComment(comment: BugComment): Promise<BugComment> {
    const bugRef = this.db.collection(COLLECTION_BUGS).doc(comment.bugId);
    const commentRef = bugRef.collection(SUBCOLLECTION_COMMENTS).doc(comment.id);
    await this.db.runTransaction(async (tx) => {
      tx.set(commentRef, stripUndefined(comment));
      tx.update(bugRef, {
        commentCount: FieldValue.increment(1),
        updatedAt: comment.createdAt,
      });
    });
    return comment;
  }

  public async listComments(bugId: string): Promise<BugComment[]> {
    const snap = await this.db
      .collection(COLLECTION_BUGS)
      .doc(bugId)
      .collection(SUBCOLLECTION_COMMENTS)
      .orderBy('createdAt', 'asc')
      .get();
    return snap.docs.map((doc) => doc.data() as BugComment);
  }

  public async createMcpKey(key: StoredMcpKey): Promise<StoredMcpKey> {
    await this.db.collection(COLLECTION_MCP_KEYS).doc(key.id).set(stripUndefined(key));
    return key;
  }

  public async getMcpKeyById(keyId: string): Promise<StoredMcpKey | null> {
    const snap = await this.db.collection(COLLECTION_MCP_KEYS).doc(keyId).get();
    return snap.exists ? (snap.data() as StoredMcpKey) : null;
  }

  public async getMcpKeyByHash(keyHash: string): Promise<StoredMcpKey | null> {
    const snap = await this.db
      .collection(COLLECTION_MCP_KEYS)
      .where('keyHash', '==', keyHash)
      .limit(1)
      .get();
    const doc = snap.docs[0];
    return doc ? (doc.data() as StoredMcpKey) : null;
  }

  public async listMcpKeys(projectId?: string): Promise<StoredMcpKey[]> {
    const snap = await this.db.collection(COLLECTION_MCP_KEYS).get();
    return snap.docs
      .map((doc) => doc.data() as StoredMcpKey)
      .filter((key) => (!projectId ? true : canMcpKeyAccessProject(key, projectId)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async touchMcpKeyLastUsed(keyId: string, timestamp: string): Promise<void> {
    await this.db.collection(COLLECTION_MCP_KEYS).doc(keyId).update({ lastUsedAt: timestamp });
  }

  public async revokeMcpKey(keyId: string, revokedAt: string): Promise<StoredMcpKey | null> {
    const ref = this.db.collection(COLLECTION_MCP_KEYS).doc(keyId);
    const snap = await ref.get();
    if (!snap.exists) {
      return null;
    }
    await ref.update({ revokedAt });
    const updated = await ref.get();
    return updated.exists ? (updated.data() as StoredMcpKey) : null;
  }

  public async appendAuditLog(entry: AuditLogEntry): Promise<AuditLogEntry> {
    await this.db.collection(COLLECTION_AUDIT_LOGS).doc(entry.id).set(stripUndefined(entry));
    return entry;
  }

  public async listAuditLogs(
    projectId?: string,
    limit = DEFAULT_AUDIT_LOG_LIMIT,
  ): Promise<AuditLogEntry[]> {
    let query: Query<DocumentData> = this.db.collection(COLLECTION_AUDIT_LOGS);
    if (projectId) {
      query = query.where('projectId', '==', projectId);
    }
    const boundedLimit = clampPositiveInt(limit, DEFAULT_AUDIT_LOG_LIMIT, MAX_AUDIT_LOG_LIMIT);
    const snap = await query.orderBy('createdAt', 'desc').limit(boundedLimit).get();
    return snap.docs
      .map((doc) => doc.data() as AuditLogEntry)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async createSession(session: SessionRecord): Promise<SessionRecord> {
    await this.db.collection(COLLECTION_SESSIONS).doc(session.id).set(stripUndefined(session));
    return session;
  }

  public async getSession(sessionId: string): Promise<SessionRecord | null> {
    const snap = await this.db.collection(COLLECTION_SESSIONS).doc(sessionId).get();
    return snap.exists ? (snap.data() as SessionRecord) : null;
  }

  public async revokeSession(sessionId: string, revokedAt: string): Promise<void> {
    const ref = this.db.collection(COLLECTION_SESSIONS).doc(sessionId);
    const snap = await ref.get();
    if (snap.exists) {
      await ref.update({ revokedAt });
    }
  }

  public async revokeAllUserSessions(uid: string, revokedAt: string): Promise<void> {
    const snap = await this.db.collection(COLLECTION_SESSIONS).where('user.uid', '==', uid).get();
    const batch = this.db.batch();
    for (const doc of snap.docs) {
      const data = doc.data() as SessionRecord;
      if (!data.revokedAt) {
        batch.update(doc.ref, { revokedAt });
      }
    }
    await batch.commit();
  }

  public async upsertUser(user: UserRecord): Promise<UserRecord> {
    await this.db.collection(COLLECTION_USERS).doc(user.id).set(stripUndefined(user));
    return user;
  }

  public async getUserById(id: string): Promise<UserRecord | null> {
    const snap = await this.db.collection(COLLECTION_USERS).doc(id).get();
    return snap.exists ? (snap.data() as UserRecord) : null;
  }

  public async getUserByUid(uid: string): Promise<UserRecord | null> {
    const snap = await this.db.collection(COLLECTION_USERS).where('uid', '==', uid).limit(1).get();
    const doc = snap.docs[0];
    return doc ? (doc.data() as UserRecord) : null;
  }

  public async getUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    const snap = await this.db
      .collection(COLLECTION_USERS)
      .where('email', '==', normalized)
      .limit(1)
      .get();
    const doc = snap.docs[0];
    return doc ? (doc.data() as UserRecord) : null;
  }

  public async listUsers(status?: UserStatus): Promise<UserRecord[]> {
    let query: Query<DocumentData> = this.db.collection(COLLECTION_USERS);
    if (status) {
      query = query.where('status', '==', status);
    }
    const snap = await query.get();
    return snap.docs
      .map((doc) => doc.data() as UserRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async deleteUserById(id: string): Promise<void> {
    await this.db.collection(COLLECTION_USERS).doc(id).delete();
  }

  public async checkReadiness(): Promise<void> {
    await this.db.collection(COLLECTION_PROJECTS).select().limit(1).get();
  }
}
