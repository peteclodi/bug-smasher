import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import {
  AppError,
  AppErrorCode,
  type AuthVerifierPort,
  type VerifiedIdentity,
} from '../domain/ports.js';

export interface FirebaseAuthVerifierOptions {
  adminEmails?: string[];
  projectId?: string;
  checkRevoked?: boolean;
  requireAdminMfa?: boolean;
  allowUnlistedLocalDevAdmin?: boolean;
  verifyTokenFn?: (token: string, checkRevoked: boolean) => Promise<DecodedIdToken>;
  logWarn?: (message: string) => void;
}

const SECOND_FACTOR_AMR_METHODS: ReadonlySet<string> = new Set<string>([
  'mfa',
  'totp',
  'sms',
  'hwk',
  'swk',
  'otp',
  'webauthn',
]);

function hasSecondFactorClaim(decoded: DecodedIdToken): boolean {
  const firebaseClaim = decoded.firebase as Record<string, unknown> | undefined;
  const secondFactor = firebaseClaim?.['sign_in_second_factor'];
  if (typeof secondFactor === 'string' && secondFactor.trim().length > 0) {
    return true;
  }
  const amr = (decoded as Record<string, unknown>)['amr'];
  if (Array.isArray(amr)) {
    return amr.some(
      (entry) => typeof entry === 'string' && SECOND_FACTOR_AMR_METHODS.has(entry.toLowerCase()),
    );
  }
  return false;
}

const BACKEND_MISCONFIG_ERROR_CODES: ReadonlySet<string> = new Set<string>([
  'auth/insufficient-permission',
  'app/invalid-credential',
  'auth/internal-error',
  'auth/invalid-credential',
]);

function extractFirebaseErrorInfo(err: unknown): { code: string; message: string } {
  if (typeof err !== 'object' || err === null) {
    return { code: 'unknown', message: String(err) };
  }
  const record = err as Record<string, unknown>;
  const code = typeof record['code'] === 'string' ? record['code'] : 'unknown';
  const rawMessage = typeof record['message'] === 'string' ? record['message'] : 'Unknown error';
  // Truncate and keep single-line to avoid log flooding; never pass raw token strings.
  const safeMessage = rawMessage.replace(/[\r\n]+/g, ' ').slice(0, 240);
  return { code, message: safeMessage };
}

export class FirebaseAuthVerifier implements AuthVerifierPort {
  private readonly adminEmails: Set<string>;
  private readonly projectId?: string;
  private readonly checkRevoked: boolean;
  private readonly requireAdminMfa: boolean;
  private readonly allowUnlistedLocalDevAdmin: boolean;
  private readonly verifyTokenFn?: (
    token: string,
    checkRevoked: boolean,
  ) => Promise<DecodedIdToken>;
  private readonly logWarn: (message: string) => void;

  public constructor(options?: FirebaseAuthVerifierOptions) {
    this.adminEmails = new Set((options?.adminEmails ?? []).map((e) => e.toLowerCase()));
    this.projectId = options?.projectId;
    this.checkRevoked = options?.checkRevoked ?? true;
    this.requireAdminMfa = options?.requireAdminMfa ?? false;
    this.allowUnlistedLocalDevAdmin = options?.allowUnlistedLocalDevAdmin ?? false;
    this.verifyTokenFn = options?.verifyTokenFn;
    this.logWarn = options?.logWarn ?? ((msg: string) => console.warn(msg));
  }

  public async verifyIdToken(token: string): Promise<VerifiedIdentity> {
    if (!token || token.trim().length === 0) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Missing identity token');
    }

    try {
      const decoded = this.verifyTokenFn
        ? await this.verifyTokenFn(token, this.checkRevoked)
        : await getAuth(this.getOrInitApp()).verifyIdToken(token, this.checkRevoked);
      const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
      const displayName =
        typeof decoded.name === 'string' && decoded.name.trim().length > 0
          ? decoded.name.trim()
          : email || decoded.uid;
      const isAdminClaim = decoded.admin === true;
      const isAdminEmail = email.length > 0 && this.adminEmails.has(email);
      const allowLocalDev =
        this.allowUnlistedLocalDevAdmin &&
        process.env.NODE_ENV !== 'production' &&
        this.adminEmails.size === 0 &&
        email.length > 0;
      const isBootstrapAdmin = isAdminClaim || isAdminEmail || allowLocalDev;
      if (this.requireAdminMfa && isBootstrapAdmin && !hasSecondFactorClaim(decoded)) {
        throw new AppError(
          403,
          AppErrorCode.Forbidden,
          'Multi-factor authentication (MFA) is required for admin sessions',
        );
      }

      return {
        uid: decoded.uid,
        email,
        displayName,
        isBootstrapAdmin,
      };
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      const { code, message } = extractFirebaseErrorInfo(err);
      this.logWarn(`[bug-smasher-api] Firebase verifyIdToken failed (code=${code}): ${message}`);

      if (BACKEND_MISCONFIG_ERROR_CODES.has(code)) {
        throw new AppError(
          503,
          AppErrorCode.InternalError,
          'Authentication backend is temporarily unavailable or misconfigured',
        );
      }
      if (code === 'auth/id-token-revoked') {
        throw new AppError(401, AppErrorCode.Unauthorized, 'Identity token has been revoked');
      }
      if (code === 'auth/id-token-expired') {
        throw new AppError(401, AppErrorCode.Unauthorized, 'Identity token has expired');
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
  tokens?: Record<string, VerifiedIdentity>;
  allowDevPrefix?: boolean;
}

const DEV_ADMIN_PREFIX = 'dev-admin:';
const DEV_USER_PREFIX = 'dev-user:';

export class LocalDevAuthVerifier implements AuthVerifierPort {
  private readonly tokens: Map<string, VerifiedIdentity>;
  private readonly allowDevPrefix: boolean;

  public constructor(options?: LocalDevAuthOptions) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('LocalDevAuthVerifier is strictly disabled when NODE_ENV === "production"');
    }
    this.tokens = new Map<string, VerifiedIdentity>(Object.entries(options?.tokens ?? {}));
    this.allowDevPrefix = options?.allowDevPrefix ?? true;
  }

  public canHandleToken(token: string): boolean {
    const trimmed = token.trim();
    if (this.tokens.has(trimmed)) {
      return true;
    }
    return (
      this.allowDevPrefix &&
      (trimmed.startsWith(DEV_ADMIN_PREFIX) || trimmed.startsWith(DEV_USER_PREFIX))
    );
  }

  public async verifyIdToken(token: string): Promise<VerifiedIdentity> {
    if (process.env.NODE_ENV === 'production') {
      throw new AppError(500, AppErrorCode.InternalError, 'Local dev auth verifier disabled');
    }
    const trimmed = token.trim();
    if (!trimmed) {
      throw new AppError(401, AppErrorCode.Unauthorized, 'Missing identity token');
    }

    const configured = this.tokens.get(trimmed);
    if (configured) {
      return configured;
    }

    if (this.allowDevPrefix && trimmed.startsWith(DEV_ADMIN_PREFIX)) {
      const email = trimmed.slice(DEV_ADMIN_PREFIX.length).trim().toLowerCase();
      if (!email || !email.includes('@')) {
        throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid local dev token format');
      }
      return {
        uid: `dev_${Buffer.from(email, 'utf8').toString('hex').slice(0, 16)}`,
        email,
        displayName: email.split('@')[0] ?? 'Local Admin',
        isBootstrapAdmin: true,
      };
    }

    if (this.allowDevPrefix && trimmed.startsWith(DEV_USER_PREFIX)) {
      const email = trimmed.slice(DEV_USER_PREFIX.length).trim().toLowerCase();
      if (!email || !email.includes('@')) {
        throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid local dev token format');
      }
      return {
        uid: `devu_${Buffer.from(email, 'utf8').toString('hex').slice(0, 16)}`,
        email,
        displayName: email.split('@')[0] ?? 'Local User',
        isBootstrapAdmin: false,
      };
    }

    throw new AppError(401, AppErrorCode.Unauthorized, 'Invalid identity token');
  }
}

export interface HybridLocalDevAuthOptions {
  localDev: LocalDevAuthVerifier;
  firebase: FirebaseAuthVerifier;
}

export class HybridLocalDevAuthVerifier implements AuthVerifierPort {
  private readonly localDev: LocalDevAuthVerifier;
  private readonly firebase: FirebaseAuthVerifier;

  public constructor(options: HybridLocalDevAuthOptions) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'HybridLocalDevAuthVerifier is strictly disabled when NODE_ENV === "production"',
      );
    }
    this.localDev = options.localDev;
    this.firebase = options.firebase;
  }

  public async verifyIdToken(token: string): Promise<VerifiedIdentity> {
    if (process.env.NODE_ENV === 'production') {
      throw new AppError(500, AppErrorCode.InternalError, 'Hybrid local dev auth disabled');
    }
    if (this.localDev.canHandleToken(token)) {
      return this.localDev.verifyIdToken(token);
    }
    return this.firebase.verifyIdToken(token);
  }
}
