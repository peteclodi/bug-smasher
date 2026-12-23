import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  AppError,
  AppErrorCode,
  type AuthenticatedUser,
  type AuthVerifierPort,
} from '../domain/ports.js';

export class FirebaseAuthVerifier implements AuthVerifierPort {
  private readonly adminEmails: Set<string>;
  private readonly projectId?: string;

  public constructor(options?: { adminEmails?: string[]; projectId?: string }) {
    this.adminEmails = new Set((options?.adminEmails ?? []).map((e) => e.toLowerCase()));
    this.projectId = options?.projectId;
  }

  public async verifyIdToken(token: string): Promise<AuthenticatedUser> {
    if (!token || token.trim().length === 0) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Missing identity token');
    }

    const app = this.getOrInitApp();
    try {
      const decoded = await getAuth(app).verifyIdToken(token, true);
      const email = typeof decoded.email === 'string' ? decoded.email : '';
      const displayName =
        typeof decoded.name === 'string' && decoded.name.length > 0
          ? decoded.name
          : email || decoded.uid;
      const isAdminClaim = decoded.admin === true;
      const isAdminEmail = email.length > 0 && this.adminEmails.has(email.toLowerCase());
      const isAdmin = isAdminClaim || isAdminEmail;

      if (!isAdmin) {
        throw new AppError(403, AppErrorCode.Forbidden, 'User does not have admin privileges');
      }

      return {
        uid: decoded.uid,
        email,
        displayName,
        isAdmin,
      };
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid or expired identity token');
    }
  }

  private getOrInitApp(): App {
    const existing = getApps()[0];
    if (existing) {
      return existing;
    }
    return this.projectId ? initializeApp({ projectId: this.projectId }) : initializeApp();
  }
}

export interface LocalDevAuthOptions {
  tokens?: Record<string, AuthenticatedUser>;
  allowDevPrefix?: boolean;
}

export class LocalDevAuthVerifier implements AuthVerifierPort {
  private readonly tokens: Map<string, AuthenticatedUser>;
  private readonly allowDevPrefix: boolean;

  public constructor(options?: LocalDevAuthOptions) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('LocalDevAuthVerifier is strictly disabled when NODE_ENV === "production"');
    }
    this.tokens = new Map<string, AuthenticatedUser>(Object.entries(options?.tokens ?? {}));
    this.allowDevPrefix = options?.allowDevPrefix ?? true;
  }

  public async verifyIdToken(token: string): Promise<AuthenticatedUser> {
    if (process.env.NODE_ENV === 'production') {
      throw new AppError(500, AppErrorCode.InternalError, 'Local dev auth verifier disabled');
    }
    const trimmed = token.trim();
    if (!trimmed) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Missing identity token');
    }

    const configured = this.tokens.get(trimmed);
    if (configured) {
      if (!configured.isAdmin) {
        throw new AppError(403, AppErrorCode.Forbidden, 'User does not have admin privileges');
      }
      return configured;
    }

    if (this.allowDevPrefix && trimmed.startsWith('dev-admin:')) {
      const email = trimmed.slice('dev-admin:'.length).trim();
      if (!email || !email.includes('@')) {
        throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid local dev token format');
      }
      return {
        uid: `dev_${Buffer.from(email, 'utf8').toString('hex').slice(0, 16)}`,
        email,
        displayName: email.split('@')[0] ?? 'Local Admin',
        isAdmin: true,
      };
    }

    throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid identity token');
  }
}
