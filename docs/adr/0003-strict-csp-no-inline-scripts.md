# ADR 0003: Strict CSP Without Inline Scripts (Pre-Paint Theme Script)

- **Status:** Accepted
- **Date:** 2026-12-27
- **Tracking:** `AUD-015`, `AUD-020` (`docs/reports/PERSONA_AUDIT.md`)

## Context

Both `firebase.json` and `e2e/test-servers.ts` (`ADMIN_WEB_CSP`) enforce a strict Content Security Policy on the Admin Console:

- `script-src 'self' https://apis.google.com`
- `style-src 'self'`
- `object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`

Neither `'unsafe-inline'` nor `'unsafe-eval'` is permitted. However, resolving the user's stored theme preference (`bs_theme_mode` in `localStorage`) exclusively inside Angular's `provideAppInitializer` (`ThemeService.initialize()`) leaves a brief first-paint frame where `<html>` defaults to light styles before `.dark` is toggled — or vice versa when OS preference differs from stored preference.

## Decision

Keep `script-src 'self'` completely free of `'unsafe-inline'` and move pre-paint theme initialization into a tiny, static, same-origin external script:

1. Serve `apps/frontend/public/theme-init.js` at `/theme-init.js` (loaded synchronously in `<head>` of `apps/frontend/src/index.html` immediately after `<meta name="color-scheme" content="light dark" />`).
2. `theme-init.js` reads `localStorage.getItem('bs_theme_mode')` inside a defensive `try/catch`, evaluates `window.matchMedia('(prefers-color-scheme: dark)').matches` when unset or `system`, toggles `.dark` on `document.documentElement`, and updates `meta[name="color-scheme"]` before `<body>` is parsed.
3. Configure `/theme-init.js` in `firebase.json` with `Cache-Control: public, max-age=0, must-revalidate` so updates propagate without immutable cache lock-in.

## Alternatives Rejected

- **Inline `<script>` in `index.html` with `'unsafe-inline'`:** Weakens XSS defense-in-depth across the admin console.
- **Per-request CSP SHA-256 hash or nonce injection:** Requires dynamic SSR/edge HTML rewriting on Firebase Hosting static files for a single 15-line theme reader.
- **Deferring theme application to Angular bootstrap:** Produces visible first-paint theme flash (FOUC) when user preference diverges from OS preference.

## Consequences

- **Positive:** Zero `'unsafe-inline'` in CSP, zero `securitypolicyviolation` events, and flash-free first paint across `System`, `Light`, and `Dark` modes.
- **Trade-off:** Adds one tiny synchronous same-origin `<script>` request in `<head>`; mitigated by small payload size (~500 bytes) and revalidating cache headers.
