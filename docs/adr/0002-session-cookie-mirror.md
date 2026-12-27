# ADR 0002: Dual Session Cookie Mirror (`__Host-bs_session` + `__session`)

- **Status:** Accepted
- **Date:** 2026-12-27
- **Tracking:** `AUD-020` (`docs/reports/PERSONA_AUDIT.md`)

## Context

Bug Smasher's Angular admin console is served from Firebase Hosting (`https://bug-smasher-ce9fb.web.app`), which rewrites `/api/**` and `/mcp/**` requests through Firebase Hosting CDN to the Cloud Run service (`bug-smasher-api`).

By design, Firebase Hosting CDN strips every incoming `Cookie` header **except** a cookie named `__session` before forwarding rewritten requests to Cloud Run. At the same time, direct HTTPS backend requests and defense-in-depth cookie hardening favor the `__Host-` cookie prefix (`__Host-bs_session`), which enforces `Secure`, `Path=/`, and the absence of a `Domain` attribute at the browser level.

## Decision

Emit and accept **both** cookies in `apps/backend/src/security/cookies-and-csrf.ts` and `apps/backend/src/server.ts`:

1. Set the primary session cookie (`HOST_SESSION_COOKIE_NAME = '__Host-bs_session'` when `cookieSecure` is `true`, or `DEV_SESSION_COOKIE_NAME = 'bs_session'` in local HTTP dev) with `httpOnly: true`, `secure: cookieSecure`, `sameSite: 'lax'`, `path: '/'`, and **no `domain`**.
2. Mirror the exact same HMAC-SHA256 signed session identifier (`signSessionId`) into `FIREBASE_HOSTING_SESSION_COOKIE_NAME = '__session'` using identical cookie flags (`buildSessionCookieOptions`) whenever `cookieSecure` is `true`.
3. On incoming authenticated requests, read `request.cookies[sessionCookieName] ?? request.cookies[FIREBASE_HOSTING_SESSION_COOKIE_NAME]` and verify the HMAC signature (`verifySignedSessionId`) via constant-time comparison (`timingSafeStringEqual`) before looking up the server-side session record.
4. Clear both cookies symmetrically on sign-out and invalidation.

## Alternatives Rejected

- **Single `__session` cookie only:** Works behind Firebase Hosting CDN, but forfeits browser-enforced `__Host-` prefix invariants on direct HTTPS origins.
- **Bearer tokens in `localStorage` / `sessionStorage`:** Increases XSS token-exfiltration surface compared to `HttpOnly` server-signed cookies paired with volatile in-memory CSRF synchronizer tokens (`X-CSRF-Token`).

## Consequences

- **Positive:** Seamless BFF `HttpOnly` session authentication across both Firebase Hosting rewrites and direct HTTPS endpoints without relaxing `HttpOnly` or `SameSite=Lax`.
- **Trade-off:** Two small session cookies are sent on direct non-Hosting HTTPS origins; if Bug Smasher later migrates from Firebase Hosting CDN rewrites to Cloud Load Balancing with full `__Host-` cookie forwarding, the `__session` mirror can be removed cleanly via `FIREBASE_HOSTING_SESSION_COOKIE_NAME`.
