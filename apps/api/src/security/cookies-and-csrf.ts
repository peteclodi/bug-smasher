import crypto from 'node:crypto';
import type { CookieSerializeOptions } from '@fastify/cookie';

export const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours

export const HOST_SESSION_COOKIE_NAME = '__Host-bs_session';
export const DEV_SESSION_COOKIE_NAME = 'bs_session';
export const HOST_CSRF_COOKIE_NAME = '__Host-bs_csrf';
export const DEV_CSRF_COOKIE_NAME = 'bs_csrf';
// Firebase Hosting CDN strips all incoming cookies except `__session` when rewriting `/api/**` to Cloud Run.
// We emit `__Host-bs_session` as primary and mirror HMAC-signed state into `__session` (HttpOnly, Secure, SameSite=Lax, Path=/, no Domain) so both direct HTTPS origins and Firebase Hosting rewrites stay authenticated.
// TODO(security): Remove `__session` mirror if migrating off Firebase Hosting CDN proxy to Cloud Load Balancing with full `__Host-` cookie forwarding.
export const FIREBASE_HOSTING_SESSION_COOKIE_NAME = '__session';
const PRE_AUTH_CSRF_PREFIX = 'csrf:';

export const CSRF_HEADER_NAME = 'x-csrf-token';
export const INGEST_KEY_HEADER_NAME = 'x-bug-smasher-key';

// TODO(security): Integrate antivirus/malware scanning (e.g., Cloud Run ClamAV sandbox or VirusTotal/Google Cloud Web Risk) on uploaded artifacts prior to marking them verified.
// TODO(security): Enforce Multi-Factor Authentication (MFA / WebAuthn / TOTP via Firebase Auth) for all admin sessions before production rollout.
// TODO(security): Add Content Disarm & Reconstruction (CDR) stripping if complex document formats (PDF/Office/SVG) are ever added to the artifact allow-list.
// TODO(security): Delegate OAuth/OIDC provider sign-in and leaked password detection policies to Firebase Identity Platform tenant configuration.

export function sha256Hex(input: string | Uint8Array): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function generateSecureToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Perform a dummy constant-time comparison to avoid leaking length timing trivially
    const dummy = Buffer.alloc(bufA.length);
    crypto.timingSafeEqual(bufA, dummy);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getSessionCookieName(cookieSecure: boolean): string {
  return cookieSecure ? HOST_SESSION_COOKIE_NAME : DEV_SESSION_COOKIE_NAME;
}

export function getCsrfCookieName(cookieSecure: boolean): string {
  return cookieSecure ? HOST_CSRF_COOKIE_NAME : DEV_CSRF_COOKIE_NAME;
}

export function buildSessionCookieOptions(
  cookieSecure: boolean,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): CookieSerializeOptions {
  // Never set `domain` so `__Host-` prefix requirements are strictly satisfied.
  return {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function buildCsrfCookieOptions(
  cookieSecure: boolean,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): CookieSerializeOptions {
  // Readable by same-origin SPA to echo in X-CSRF-Token header; paired with server-side session token check.
  return {
    httpOnly: false,
    secure: cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function signSessionId(sessionId: string, secret: string): string {
  const mac = crypto.createHmac('sha256', secret).update(sessionId).digest('base64url');
  return `${sessionId}.${mac}`;
}

export function verifySignedSessionId(cookieValue: string, secret: string): string | null {
  const dotIndex = cookieValue.indexOf('.');
  if (dotIndex <= 0 || dotIndex === cookieValue.length - 1) {
    return null;
  }
  const sessionId = cookieValue.slice(0, dotIndex);
  const providedMac = cookieValue.slice(dotIndex + 1);
  if (!/^[a-fA-F0-9]{32,128}$/.test(sessionId)) {
    return null;
  }
  const expectedMac = crypto.createHmac('sha256', secret).update(sessionId).digest('base64url');
  if (!timingSafeStringEqual(providedMac, expectedMac)) {
    return null;
  }
  return sessionId;
}

export function signPreAuthCsrfToken(csrfToken: string, secret: string): string {
  const payload = `${PRE_AUTH_CSRF_PREFIX}${csrfToken}`;
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

export function verifySignedPreAuthCsrfToken(cookieValue: string, secret: string): string | null {
  if (!cookieValue.startsWith(PRE_AUTH_CSRF_PREFIX)) {
    return null;
  }
  const dotIndex = cookieValue.indexOf('.');
  if (dotIndex <= PRE_AUTH_CSRF_PREFIX.length || dotIndex === cookieValue.length - 1) {
    return null;
  }
  const payload = cookieValue.slice(0, dotIndex);
  const providedMac = cookieValue.slice(dotIndex + 1);
  const csrfToken = payload.slice(PRE_AUTH_CSRF_PREFIX.length);
  if (!/^[a-fA-F0-9]{32,128}$/.test(csrfToken)) {
    return null;
  }
  const expectedMac = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!timingSafeStringEqual(providedMac, expectedMac)) {
    return null;
  }
  return csrfToken;
}

export function validateCsrfToken(
  expectedToken: string | undefined,
  headerToken: string | undefined,
): boolean {
  if (!expectedToken || !headerToken) {
    return false;
  }
  if (expectedToken.length < 16 || headerToken.length < 16) {
    return false;
  }
  return timingSafeStringEqual(expectedToken, headerToken);
}
