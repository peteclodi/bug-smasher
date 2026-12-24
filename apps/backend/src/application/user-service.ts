import crypto from 'node:crypto';
import {
  CommentAuthorType,
  getPermissionsForRole,
  UserRole,
  UserStatus,
  type UserRecord,
} from '@bug-smasher/shared';
import {
  AppError,
  AppErrorCode,
  type AuthenticatedUser,
  type BugRepositoryPort,
  type VerifiedIdentity,
} from '../domain/ports.js';
import { sha256Hex } from '../security/cookies-and-csrf.js';
import type { AuditActor } from './bug-service.js';

export interface PreAddUserInput {
  email: string;
  displayName?: string;
  role: UserRole;
  projectIds: string[] | null;
}

export interface ApproveUserInput {
  role: UserRole;
  projectIds: string[] | null;
}

export interface UpdateUserInput {
  role?: UserRole;
  projectIds?: string[] | null;
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function normalizeProjectIds(raw: string[] | null | undefined): string[] | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const unique = Array.from(new Set(raw.map((id) => id.trim()).filter((id) => id.length > 0)));
  return unique.length === 0 ? null : unique;
}

function isProjectScopeNarrowed(
  previous: readonly string[] | null,
  next: readonly string[] | null,
): boolean {
  if (previous === null && next !== null) {
    return true;
  }
  if (previous !== null && next !== null) {
    return previous.some((id) => !next.includes(id));
  }
  return false;
}

const ROLE_RANK: Readonly<Record<UserRole, number>> = {
  [UserRole.Viewer]: 0,
  [UserRole.Triager]: 1,
  [UserRole.Admin]: 2,
};

export function toAuthenticatedUser(record: UserRecord): AuthenticatedUser {
  const uid = record.uid ?? record.id;
  return {
    uid,
    userId: record.id,
    email: record.email,
    displayName: record.displayName,
    role: record.role,
    status: record.status,
    projectIds: record.projectIds === null ? null : [...record.projectIds],
    permissions: getPermissionsForRole(record.role),
    isAdmin: record.role === UserRole.Admin,
  };
}

export class UserService {
  public constructor(private readonly repo: BugRepositoryPort) {}

  private async recordAudit(
    actor: AuditActor,
    action: string,
    resourceId: string,
    metadata?: Record<string, string | number | boolean | null>,
  ): Promise<void> {
    await this.repo.appendAuditLog({
      id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      actorId: actor.id,
      actorType: actor.type,
      action,
      resourceType: 'user',
      resourceId,
      ...(metadata ? { metadata } : {}),
      createdAt: new Date().toISOString(),
    });
  }

  private async findByIdentity(identity: VerifiedIdentity): Promise<UserRecord | null> {
    const byUid = await this.repo.getUserByUid(identity.uid);
    if (byUid) {
      return byUid;
    }
    const email = normalizeEmail(identity.email);
    if (email.length > 0) {
      const byEmail = await this.repo.getUserByEmail(email);
      if (byEmail) {
        return byEmail;
      }
    }
    return this.repo.getUserById(identity.uid);
  }

  private async migrateRecordIdIfNeeded(
    existing: UserRecord,
    nextRecord: UserRecord,
  ): Promise<UserRecord> {
    const saved = await this.repo.upsertUser(nextRecord);
    if (existing.id !== nextRecord.id) {
      await this.repo.deleteUserById(existing.id);
    }
    return saved;
  }

  public async resolveLogin(identity: VerifiedIdentity): Promise<AuthenticatedUser> {
    const now = new Date().toISOString();
    const email = normalizeEmail(identity.email);
    const displayName =
      identity.displayName.trim().length > 0
        ? identity.displayName.trim()
        : email.split('@')[0] || identity.uid;
    const existing = await this.findByIdentity(identity);

    if (identity.isBootstrapAdmin) {
      const record: UserRecord = {
        id: identity.uid,
        uid: identity.uid,
        email: email || existing?.email || '',
        displayName,
        role: UserRole.Admin,
        status: UserStatus.Active,
        projectIds: null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        lastLoginAt: now,
        ...(existing?.requestedAt ? { requestedAt: existing.requestedAt } : {}),
        ...(existing?.reviewedBy ? { reviewedBy: existing.reviewedBy } : {}),
        ...(existing?.reviewedAt ? { reviewedAt: existing.reviewedAt } : {}),
        ...(existing?.invitedBy ? { invitedBy: existing.invitedBy } : {}),
      };
      const saved = existing
        ? await this.migrateRecordIdIfNeeded(existing, record)
        : await this.repo.upsertUser(record);
      return toAuthenticatedUser(saved);
    }

    if (existing) {
      if (existing.status === UserStatus.Active) {
        const updated: UserRecord = {
          ...existing,
          id: identity.uid,
          uid: identity.uid,
          email: email || existing.email,
          displayName,
          lastLoginAt: now,
          updatedAt: now,
        };
        const saved = await this.migrateRecordIdIfNeeded(existing, updated);
        return toAuthenticatedUser(saved);
      }

      if (existing.status === UserStatus.Pending) {
        const bumped: UserRecord = {
          ...existing,
          id: identity.uid,
          uid: identity.uid,
          email: email || existing.email,
          displayName: existing.displayName || displayName,
          lastAttemptAt: now,
          attemptCount: (existing.attemptCount ?? 1) + 1,
          updatedAt: now,
        };
        await this.migrateRecordIdIfNeeded(existing, bumped);
        throw new AppError(
          403,
          AppErrorCode.AccessRequestPending,
          'Your access request is pending administrator approval.',
        );
      }

      throw new AppError(
        403,
        AppErrorCode.Forbidden,
        'Account access has been denied or suspended.',
      );
    }

    // Unknown identity -> record idempotent Pending access request without issuing any session cookie.
    const pendingRecord: UserRecord = {
      id: identity.uid,
      uid: identity.uid,
      email,
      displayName,
      role: UserRole.Viewer,
      status: UserStatus.Pending,
      projectIds: null,
      createdAt: now,
      updatedAt: now,
      requestedAt: now,
      lastAttemptAt: now,
      attemptCount: 1,
    };
    await this.repo.upsertUser(pendingRecord);
    await this.recordAudit(
      { id: identity.uid, name: displayName, type: CommentAuthorType.User },
      'user.access_requested',
      identity.uid,
      { role: UserRole.Viewer, status: UserStatus.Pending },
    );
    throw new AppError(
      403,
      AppErrorCode.AccessRequestPending,
      'Access request submitted. An administrator must approve your account before you can sign in.',
    );
  }

  public async getActiveAuthenticatedUser(uid: string): Promise<AuthenticatedUser | null> {
    const user = (await this.repo.getUserByUid(uid)) ?? (await this.repo.getUserById(uid));
    if (!user || user.status !== UserStatus.Active) {
      return null;
    }
    return toAuthenticatedUser(user);
  }

  public async listUsers(status?: UserStatus): Promise<UserRecord[]> {
    return this.repo.listUsers(status);
  }

  private async assertNotLastActiveAdmin(target: UserRecord): Promise<void> {
    if (target.status !== UserStatus.Active || target.role !== UserRole.Admin) {
      return;
    }
    const activeAdmins = (await this.repo.listUsers(UserStatus.Active)).filter(
      (u) => u.role === UserRole.Admin,
    );
    if (activeAdmins.length <= 1) {
      throw new AppError(
        409,
        AppErrorCode.Conflict,
        'Cannot remove, demote, or suspend the last active administrator.',
      );
    }
  }

  public async preAddUser(input: PreAddUserInput, actor: AuditActor): Promise<UserRecord> {
    const email = normalizeEmail(input.email);
    if (!email || !email.includes('@')) {
      throw new AppError(400, AppErrorCode.BadRequest, 'A valid email address is required.');
    }

    const existing = await this.repo.getUserByEmail(email);
    if (existing) {
      throw new AppError(
        409,
        AppErrorCode.Conflict,
        'A user or access request for this email already exists.',
      );
    }

    const now = new Date().toISOString();
    const id = `invite_${sha256Hex(email).slice(0, 16)}`;
    const displayName = input.displayName?.trim() || email.split('@')[0] || email;
    const projectIds = normalizeProjectIds(input.projectIds);

    const record: UserRecord = {
      id,
      uid: null,
      email,
      displayName,
      role: input.role,
      status: UserStatus.Active,
      projectIds,
      createdAt: now,
      updatedAt: now,
      invitedBy: actor.id,
      reviewedBy: actor.id,
      reviewedAt: now,
    };
    const saved = await this.repo.upsertUser(record);
    await this.recordAudit(actor, 'user.pre_added', saved.id, {
      role: saved.role,
      scopedProjects: saved.projectIds ? saved.projectIds.length : -1,
    });
    return saved;
  }

  public async approveUser(
    userId: string,
    input: ApproveUserInput,
    actor: AuditActor,
  ): Promise<UserRecord> {
    const existing = await this.repo.getUserById(userId);
    if (!existing) {
      throw new AppError(404, AppErrorCode.NotFound, 'User not found.');
    }
    const now = new Date().toISOString();
    const updated: UserRecord = {
      ...existing,
      role: input.role,
      status: UserStatus.Active,
      projectIds: normalizeProjectIds(input.projectIds),
      reviewedBy: actor.id,
      reviewedAt: now,
      updatedAt: now,
    };
    const saved = await this.repo.upsertUser(updated);
    await this.recordAudit(actor, 'user.approved', saved.id, {
      role: saved.role,
      scopedProjects: saved.projectIds ? saved.projectIds.length : -1,
    });
    return saved;
  }

  public async rejectUser(userId: string, actor: AuditActor): Promise<UserRecord> {
    const existing = await this.repo.getUserById(userId);
    if (!existing) {
      throw new AppError(404, AppErrorCode.NotFound, 'User not found.');
    }
    await this.assertNotLastActiveAdmin(existing);

    const now = new Date().toISOString();
    const updated: UserRecord = {
      ...existing,
      status: UserStatus.Rejected,
      reviewedBy: actor.id,
      reviewedAt: now,
      updatedAt: now,
    };
    const saved = await this.repo.upsertUser(updated);
    if (saved.uid) {
      await this.repo.revokeAllUserSessions(saved.uid, now);
    }
    await this.recordAudit(actor, 'user.rejected', saved.id);
    return saved;
  }

  public async updateUser(
    userId: string,
    input: UpdateUserInput,
    actor: AuditActor,
  ): Promise<UserRecord> {
    const existing = await this.repo.getUserById(userId);
    if (!existing) {
      throw new AppError(404, AppErrorCode.NotFound, 'User not found.');
    }

    const nextRole = input.role ?? existing.role;
    const nextProjectIds =
      input.projectIds !== undefined ? normalizeProjectIds(input.projectIds) : existing.projectIds;

    if (nextRole !== UserRole.Admin) {
      await this.assertNotLastActiveAdmin(existing);
    }

    const now = new Date().toISOString();
    const updated: UserRecord = {
      ...existing,
      role: nextRole,
      projectIds: nextProjectIds,
      updatedAt: now,
    };
    const saved = await this.repo.upsertUser(updated);

    const downgraded =
      ROLE_RANK[nextRole] < ROLE_RANK[existing.role] ||
      isProjectScopeNarrowed(existing.projectIds, nextProjectIds);
    if (downgraded && saved.uid) {
      await this.repo.revokeAllUserSessions(saved.uid, now);
    }

    await this.recordAudit(actor, 'user.updated', saved.id, {
      previousRole: existing.role,
      role: saved.role,
      scopedProjects: saved.projectIds ? saved.projectIds.length : -1,
    });
    return saved;
  }

  public async suspendUser(userId: string, actor: AuditActor): Promise<UserRecord> {
    const existing = await this.repo.getUserById(userId);
    if (!existing) {
      throw new AppError(404, AppErrorCode.NotFound, 'User not found.');
    }
    await this.assertNotLastActiveAdmin(existing);

    const now = new Date().toISOString();
    const updated: UserRecord = {
      ...existing,
      status: UserStatus.Suspended,
      reviewedBy: actor.id,
      reviewedAt: now,
      updatedAt: now,
    };
    const saved = await this.repo.upsertUser(updated);
    if (saved.uid) {
      await this.repo.revokeAllUserSessions(saved.uid, now);
    }
    await this.recordAudit(actor, 'user.suspended', saved.id);
    return saved;
  }

  public async reactivateUser(userId: string, actor: AuditActor): Promise<UserRecord> {
    const existing = await this.repo.getUserById(userId);
    if (!existing) {
      throw new AppError(404, AppErrorCode.NotFound, 'User not found.');
    }
    const now = new Date().toISOString();
    const updated: UserRecord = {
      ...existing,
      status: UserStatus.Active,
      reviewedBy: actor.id,
      reviewedAt: now,
      updatedAt: now,
    };
    const saved = await this.repo.upsertUser(updated);
    await this.recordAudit(actor, 'user.reactivated', saved.id, { role: saved.role });
    return saved;
  }
}
