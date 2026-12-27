# Bug Smasher — Phase 2 Holistic 8-Persona Audit

**Audit Date:** 2026-12-27  
**Repository:** `bug-smasher` (`peteclodi/bug-smasher`)  
**Audited Revision:** `9f38696` (`main...origin/main`, with uncommitted port-governance and Angular signal-input changes noted below)

---

## Remediation Status Summary (Re-Baselined 2026-12-27)

All **20 actionable audit findings (`AUD-001` through `AUD-020`)** identified in this Phase 2 audit have been remediated across four sequenced PR waves targeting `main`:

| Wave / PR                                                                | Finding IDs                                | Summary of Shipped Changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| :----------------------------------------------------------------------- | :----------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Port Governance (`#1`, `f777340`)**                                    | Baseline                                   | Committed `ports.json`, `scripts/verify-ports.mjs`, `.githooks/pre-commit`, and dynamic `apps/frontend/proxy.conf.cjs`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Wave 1 — P1 Security, CI & Bundle (`#2`, `3642192`)**                  | `AUD-001`, `AUD-002`, `AUD-003`, `AUD-006` | Upgraded vulnerable npm dependencies (`npm audit --omit=dev` clean); gated CI on `@bug-smasher/admin-web` typecheck and `verify-ports.mjs`; SHA-pinned GitHub Actions, added job timeouts, scoped `id-token: write` to `deploy`, and added `X-Frame-Options: DENY` smoke parity; removed Zod v4 from `@bug-smasher/web-sdk` and lazy-loaded `SelfBugWidgetService` under the 1 MB budget.                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Wave 2 — P1 Backend & Health (`#3`, `92567d0`; `#4`, `70f962c`)**      | `AUD-004`, `AUD-005`                       | Added `.orderBy('createdAt', 'desc')` before `.limit()` in `FirestoreBugRepository.listAuditLogs()` and bounded `searchBugs()` queries with matching composite indexes; added idempotent `SIGTERM`/`SIGINT` graceful shutdown plus `/healthz`, `/readyz`, `/api/healthz`, and `/api/readyz` probes (accommodating Cloud Run GFE's reserved root `/healthz`).                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Wave 3 — P2 A11y, SecOps & Parity (`#5`, `2792fdf`)**                  | `AUD-007` – `AUD-014`                      | Installed `@storybook/addon-a11y` (`color-contrast` enabled) and paired `*.stories.spec.ts` files across all 8 stories; added HSTS in `firebase.json`, explicit `users` deny in `firestore.rules` (via `firestore-rules-author`), and fail-closed `ADMIN_EMAILS` in `infra/deploy.sh`; pruned legacy `4200`/`4201`/`5173`/`4173` CORS/seed origins; redesigned Grouped Allowed Origins UI and closed `[local:bug_c42f5c244fc44ee5]` on `bug-smasher-local`; verified hosted/local MCP `search_bugs` parity; switched dev log sink to async `fs.promises.appendFile` and added `.strict()` request schemas; wired phased `REQUIRE_ADMIN_MFA` & `ArtifactScannerPort` ([ADR 0001](../adr/0001-mfa-and-av-scanning.md)); split `@bug-smasher/shared/core` & `./schemas` and extracted `widget-styles.ts`. |
| **Wave 4 — P3 Polish, Docs & ADRs (`feat/audit-wave-4-p3-polish-docs`)** | `AUD-015` – `AUD-020`                      | Added CSP-safe pre-paint `apps/frontend/public/theme-init.js` and WCAG 2.2 SC 2.5.7 corner-snap/nudge/arrow-key controls for the Debug Logs pill; standardized `projects-page`, `bug-queue-page`, and `mcp-console-page` on Spartan `hlmBtn`/`hlmBadge` and added `OnPush` to `StoryBugDetailStubComponent`; added `390x844` E2E sweep, Playwright JSON reporter, V8 coverage config in `vitest.config.ts`, and `AGENT=1` `E2E_PORT` (`4800–4899`) support; pinned `node:24-slim` digest + added `/api/healthz` `HEALTHCHECK` in `infra/Dockerfile` and read `ports.json` dynamically in `Makefile`; fixed doc-to-code drift in `docs/client-widget-auto-update.md`; expanded `README.md` and authored ADRs `0002`–`0004`.                                                                             |

### Remaining Operator-Only Follow-Ups (Tracked in [ADR 0001](../adr/0001-mfa-and-av-scanning.md))

- **Admin MFA Enrollment (`REQUIRE_ADMIN_MFA=true`)**: Enable TOTP/WebAuthn MFA in the Firebase Identity Platform tenant for `bug-smasher-ce9fb`, enroll all operators listed in `ADMIN_EMAILS`, and set `REQUIRE_ADMIN_MFA=true` on Cloud Run `bug-smasher-api`.
- **Production AV Scanner Adapter (`ArtifactScannerPort`)**: Provision a ClamAV Cloud Run sidecar (or Cloud Web Risk / VirusTotal hash adapter) implementing `ArtifactScannerPort` and pass it via `CreateAppOptions.artifactScanner`.

> **Historical Baseline Note:** Sections 1–4 below reflect the original Phase 2 baseline audit snapshot captured at revision `9f38696` prior to Waves 1–4.

---

## 1. Executive Scorecard

### Project Metadata

| Field                 | Value                                                                                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frameworks & SDKs** | Angular `22.3.4` (Zoneless, Signals, `OnPush`), Fastify `5.12.10`, Zod `4.6.7`, `@modelcontextprotocol/sdk` `1.32.3`, Firebase JS `11.0.0` / Admin `13.0.0`, Tailwind CSS `4.3.5`, Storybook `11.1.0`, Rust edition `2024` (2 crates) |
| **Tooling**           | Node `24` (CI), TypeScript `~6.0.3`, ESLint `10.17.0`, Prettier `3.10.3`, Vitest `5.1.2`, Playwright `1.66.1`, `wasm-pack` / `cargo`                                                                                                  |
| **Codebase Scale**    | ~43,745 LOC across `apps/`, `packages/`, and `crates/` (top monoliths: `packages/web-sdk/src/widget.ts` 3,912 LOC; `apps/frontend/src/styles.css` 3,474 LOC)                                                                          |
| **Governed Ports**    | `ports.json` — FE `4300` (AI `4600`, HTTPS), Storybook `4400` (AI `4700`, HTTP), BE `5000` (HTTP); `node scripts/verify-ports.mjs` passed (17 apps across 9 repos, 30 unique ports)                                                   |
| **Deploy Target**     | GCP / Firebase project `bug-smasher-ce9fb` (`us-central1`): Cloud Run service `bug-smasher-api` + Firebase Hosting + Firestore + GCS bucket `bug-smasher-ce9fb-artifacts` (keyless GitHub Actions OIDC/WIF)                           |
| **Git Status**        | Branch `main` tracking `origin/main` at `9f38696`; `core.hooksPath` = `.githooks`. Dirty worktree: 11 modified files + 4 untracked (`ports.json`, `.githooks/`, `scripts/verify-ports.mjs`, `apps/frontend/proxy.conf.cjs`)           |
| **Verification**      | `format:check` PASS, `lint` PASS, root `typecheck` PASS (omits frontend), `@bug-smasher/admin-web` `typecheck` PASS, `vitest run` PASS (14 files / 119 tests, 12.78s), `verify-ports.mjs` PASS; `npm audit` = 29 vulns (12 prod)      |
| **Bug Smasher Queue** | Hosted `bug-smasher` (`proj_5268fcd32ae64d3c`): **0 open** / 4 total. Local `bug-smasher-local` (`proj_722ae6a8178f468c`): **1 open** / 1 total (`bug_c42f5c244fc44ee5`, `p3`/`medium`)                                               |

### Persona Grades & Finding Totals

| Persona               | Grade               | P0  | P1  | P2  | P3  | 1-Line Verdict                                                                                                  |
| --------------------- | ------------------- | :-: | :-: | :-: | :-: | --------------------------------------------------------------------------------------------------------------- |
| `staff-engineer`      | **Needs Attention** |  0  |  0  |  1  |  0  | Strong Hexagonal layering and strict TS/Rust discipline, eroded by large monoliths and Zod barrel leakage.      |
| `fe-engineer`         | **Needs Attention** |  0  |  1  |  0  |  2  | Modern Angular 22 Zoneless/Signals UI, but Zod bloats initial/SDK bundles and pre-paint theming needs care.     |
| `be-engineer`         | **Needs Attention** |  0  |  2  |  1  |  0  | Clean Fastify/MCP/magic-byte design; missing graceful shutdown, `/readyz`, and Firestore query ordering/bounds. |
| `ci-engineer`         | **Action Required** |  0  |  2  |  0  |  1  | CI skips frontend typecheck & port gate; Actions lack SHA pinning/timeouts; `id-token: write` is over-scoped.   |
| `qa-engineer`         | **Needs Attention** |  0  |  0  |  1  |  1  | 119 Vitest + 13 Storybook `play` + 9 E2E tests shine, but no axe `color-contrast` addon or `*.stories.spec.ts`. |
| `bug-triage-engineer` | **Needs Attention** |  0  |  0  |  2  |  0  | Self-dogfooding and dual-env MCP work well; 1 open local bug and hosted-vs-local `search_bugs` schema drift.    |
| `secops-engineer`     | **Action Required** |  0  |  1  |  3  |  0  | Strong CSP/BFF/rules baseline undermined by 12 prod npm CVEs (4 high), missing HSTS, and legacy CORS origins.   |
| `tech-writer`         | **Needs Attention** |  0  |  0  |  0  |  2  | Clear README and widget runbook, but stale ports/`make dev` refs, `apps/api` drift in rules header, and no ADR. |
| **Total**             | —                   |  0  |  6  |  8  |  6  | **20 actionable items (`0 P0`, `6 P1`, `8 P2`, `6 P3`) — solid foundation requiring targeted hardening.**       |

> **Note:** Zero `P0` findings were observed (no critical CVEs, no leaked server secrets, no broken auth bypass, and default-deny `firestore.rules` blocks direct client access). The two `Action Required` personas reflect production dependency CVEs (`secops-engineer`) and missing CI verification/least-privilege gates (`ci-engineer`).

---

## 2. Per-Persona Assessment Sections

### `staff-engineer` — Needs Attention

- **Architecture & Hexagonal Boundaries (Strong):** Both `apps/backend/src/` (`domain/ports.ts`, `application/`, `infrastructure/`, `mcp/`, `security/`) and `apps/frontend/src/app/` (`domain/`, `application/`, `infrastructure/`, `ui/`) cleanly separate domain ports from HTTP/Firestore/GCS/mock adapters. Workspace packages (`packages/shared`, `packages/web-sdk`, `packages/mcp-stdio`) and Rust crates (`crates/bug-smasher-wasm`, `crates/bug-smasher-rust`) follow an acyclic dependency graph.
- **Type & Safety Discipline (Strong):** Root `tsconfig.base.json` enables `strict`, `noImplicitAny`, `strictNullChecks`, `noUnusedLocals`, `noImplicitReturns`, and `noFallthroughCasesInSwitch`. `eslint.config.mjs:29` enforces `@typescript-eslint/no-explicit-any: 'error'` with zero `any` occurrences in first-party non-spec TypeScript files. `Cargo.toml:15` sets `unsafe_code = "forbid"` with strict `clippy::all` and `clippy::pedantic` warnings.
- **Coupling & Bundle Leakage (Finding — `AUD-014`, cross-linked to `AUD-006`):** `packages/shared/src/index.ts:1-7` re-exports Zod v4 schemas alongside pure enums, types, and redaction helpers. Any browser consumer importing `@bug-smasher/shared` risks pulling Zod runtime internals into browser bundles (`packages/web-sdk/src/client.ts:10` directly imports `IngestBugResponseSchema`). Splitting `@bug-smasher/shared` into subpath exports (`./core`, `./schemas`) decouples browser runtime code from server validation.
- **Monolith Tech Debt (Finding — `AUD-014`):** Eight production source files exceed 1,000 lines:
  - `packages/web-sdk/src/widget.ts` (**3,912 LOC**)
  - `apps/frontend/src/styles.css` (**3,474 LOC**)
  - `apps/backend/src/server.ts` (**1,370 LOC**)
  - `apps/frontend/src/app/ui/pages/bug-detail-page.component.ts` (**1,105 LOC**)
  - `apps/backend/src/application/bug-service.ts` (**1,097 LOC**)
  - `apps/frontend/src/app/ui/pages/bug-queue-page.component.ts` (**1,076 LOC**)
  - `apps/frontend/src/app/application/admin.store.ts` (**1,037 LOC**)
  - `apps/frontend/src/app/ui/pages/projects-page.component.ts` (**1,019 LOC**)
  - `packages/web-sdk/src/object-picker.ts` (**1,017 LOC**)
  - `crates/bug-smasher-rust/src/client.rs` (**1,101 LOC**) and `types.rs` (**1,011 LOC**)
- **Uncommitted Worktree Drift:** `git status -sb` shows an in-progress port-governance refactor (`Makefile`, `apps/backend/src/infrastructure/config.ts`, `apps/backend/src/server.ts`, `apps/frontend/angular.json`, deleted `apps/frontend/proxy.conf.json`, plus untracked `ports.json`, `.githooks/`, `scripts/verify-ports.mjs`, and `apps/frontend/proxy.conf.cjs`). Land and verify that slice via PR before stacking audit fixes. (The accompanying signal-input edit to `priority-badge.component.ts`, `theme-switcher.component.ts`, and `hlm-*.directive.ts` was reverted before merge because `vitest.storybook.config.ts` runs Vite/JIT without `ngtsc`.)

### `fe-engineer` — Needs Attention

- **Angular 22 Standards (Strong):** `apps/frontend/package.json` runs Angular `22.3.4` with `provideZonelessChangeDetection()` (`apps/frontend/src/app/app.config.ts:28`), standalone-by-default components (zero `standalone: true` / zero `NgModule`), modern `@if`/`@for`/`@switch`, Signals / `linkedSignal()` / `resource()` (`apps/frontend/src/app/application/admin.store.ts:1`), and **13 of 13** application `@Component` classes using `ChangeDetectionStrategy.OnPush`. (Only the test stub inside `apps/frontend/src/app/ui/pages/bug-queue-page.stories.ts:8` omits `OnPush`.) Note: `priority-badge.component.ts`, `theme-switcher.component.ts`, and `hlm-*.directive.ts` keep `@Input()` setters backed by `signal()` because `apps/frontend/vitest.storybook.config.ts` compiles stories in Vite/JIT mode without `ngtsc`, which does not discover signal `input()` fields (`NG0303`/`NG0950`).
- **Core Web Vitals & Bundle Budgets (Finding — `AUD-006`):**
  - Production initial output is **`apps/frontend/dist/admin-web/browser/main-WCA45SKP.js` = 989 KB** plus **`styles-D2P37T4Q.css` = 78 KB** (**~1,067 KB uncompressed**, exceeding the `1MB` `maximumWarning` budget in `apps/frontend/angular.json:37`, below `1.5MB` `maximumError`).
  - Standalone hosted SDK bundle **`packages/web-sdk/dist/bundle/bug-smasher-web-sdk.mjs`** (copied to `apps/frontend/public/sdk/bug-smasher-widget.mjs`) is **600.1 KB minified**. An `esbuild --metafile` analysis proved **`zod` accounts for 443.4 KB (73.9%)** of the minified SDK bundle, dragged in via `packages/web-sdk/src/client.ts:10` (`IngestBugResponseSchema`).
  - `SelfBugWidgetService` (`apps/frontend/src/app/application/self-bug-widget.service.ts:3`) statically imports `mountBugSmasherWidget` from `@bug-smasher/web-sdk`, pulling the widget UI + Zod directly into Angular's eager `main` chunk instead of lazily importing it after `/api/v1/self-widget-config` returns `{ enabled: true }`.
- **WASM Bridge (Strong):** `crates/bug-smasher-wasm/pkg/bug_smasher_wasm_bg.wasm` is a compact **113 KB** binary; `packages/web-sdk/src/wasm-capture.ts` keeps WASM telemetry isolated behind typed adapter interfaces.
- **Design Tokens, Dual Theming & FOUC (Finding — `AUD-015`, `AUD-016`):**
  - `apps/frontend/src/styles.css:31-147` defines full semantic Light/Dark tokens (`--background`, `--foreground`, `--primary`, `--bs-*`) with zero hardcoded hex values inside `apps/frontend/src/app/ui/`. `ThemeService` (`apps/frontend/src/app/application/theme.service.ts:60-163`) defaults to `ThemeColorMode.System`, supports `System`/`Light`/`Dark`, syncs `<meta name="color-scheme">`, and listens to both `prefers-color-scheme` and cross-tab `storage` events.
  - However, `apps/frontend/src/index.html:1-18` has no pre-paint theme application script (because strict `script-src 'self'` blocks inline scripts), so users who explicitly override OS theme can experience a brief first-paint theme flash until `provideAppInitializer` runs.
  - Design-system adoption is inconsistent: `login-page.component.ts`, `settings-page.component.ts`, `app-shell.component.ts`, `users-page.component.ts`, and `local-diagnostics-drawer.component.ts` use Spartan `hlmBtn`/`hlmBadge`/`hlmInput`, whereas `projects-page.component.ts:41`, `bug-queue-page.component.ts:59`, and `mcp-console-page.component.ts:51` still use raw `.bs-btn` / `.bs-badge` classes.
- **WCAG 2.2 AA Accessibility (Mostly Strong, 1 Advisory Gap — `AUD-015`):**
  - **Strong:** Skip link (`.bs-skip-link`), semantic landmarks (`<main id="main-content" tabindex="-1">`), native `<dialog>` modals with focus trapping and Escape dismissal, `min-block-size: var(--bs-target-size)` (`32px` desktop, `44px` coarse pointer — well above SC 2.5.8 `24×24px`), `scroll-padding-top`/`scroll-padding-bottom` and `scroll-margin-top` for unobstructed focus (SC 2.4.11), `@media (forced-colors: active)`, `@media (prefers-reduced-motion)`, non-color shape cues on P1–P5 priority badges, and password-manager-friendly `autocomplete="username"` / `autocomplete="current-password"` without blocking paste (SC 3.3.8).
  - **SC 2.5.7 Dragging Alternative Gap:** The floating Debug Logs pill (`apps/frontend/src/app/ui/components/local-diagnostics-drawer.component.ts:38-50`) uses pointer drag (`pointerdown`/`pointermove`/`pointerup`) for repositioning. `settings-page.component.ts:68-75` offers hide/show and "Reset Button Position", which restores default placement, but there is no single-pointer/keyboard alternative for repositioning the pill away from obstructing UI without hiding it.
  - **SC 3.2.6 Consistent Help:** Sidebar navigation order is consistent across views; adding a persistent help/shortcuts link isn't critical for an internal admin console, though `Settings` cleanly houses the keyboard shortcut reference.
- **Dev Proxy Hygiene (Strong):** `apps/frontend/proxy.conf.cjs:1-33` (untracked replacement for deleted `proxy.conf.json`) dynamically reads `ports.json` and honors `BE_PORT` and `BE_HTTPS` overrides, keeping all client calls relative (`/api`, `/mcp`). Note `/sdk` is served locally from `apps/frontend/public/sdk/`. Note also `packages/web-sdk/src/object-picker.ts:600-648` assigns inline `element.style.*` properties on picker overlays (works under `style-src 'self'` CSSOM, unlike HTML `style=""` attributes, though migrating overlay styles to adopted stylesheets keeps styling consistent with `widget.ts`).

### `be-engineer` — Needs Attention

- **HTTP API, MCP & Rust Architecture (Strong):**
  - Fastify `5.12.10` (`apps/backend/src/server.ts`) uses thin route handlers delegating to `BugService` (`apps/backend/src/application/bug-service.ts`) and `UserService` (`apps/backend/src/application/user-service.ts`), centralized error handling mapping `AppError`/`ZodError` to a uniform `{ error: { code, message } }` envelope, `bodyLimit: 2MB`, explicit CORS allowlist enforcement (`403` without ACAO header on disallowed origins), and `@fastify/rate-limit`.
  - Streamable HTTP `/mcp` (`apps/backend/src/server.ts:1336-1367`, `apps/backend/src/mcp/mcp-server.ts`) validates bearer keys (`bsmcp_` SHA-256 lookup + `timingSafeStringEqual`), preserves strict security headers before `reply.hijack()`, enforces per-key project & scope RBAC, and returns structured `isError: true` responses on failures.
  - `@bug-smasher/mcp-stdio` (`packages/mcp-stdio/src/proxy.ts`) enforces HTTPS for non-loopback hosts, forbids embedded credentials, reserves `stdout` exclusively for JSON-RPC payloads, and emits redacted diagnostics to `stderr`.
  - Rust crates (`crates/bug-smasher-rust`, `crates/bug-smasher-wasm`) contain **zero `unsafe` code** and **zero non-test `.unwrap()` calls** (all 41 `.unwrap()` matches sit inside `#[cfg(test)]`).
- **Validation & Uploads (Strong, minor hardening — `AUD-012`):**
  - `validateMagicBytes` (`packages/shared/src/magic-bytes.ts:55-92`) validates PNG, JPEG, WebP, Gzip, MiniDump (`MDMP`), UTF-8 plain text, and JSON signatures while explicitly rejecting PE/MZ, ELF, and Mach-O headers; failed uploads are immediately deleted from storage and audited (`apps/backend/src/application/bug-service.ts:696-722`).
  - Minor gap: request Zod object schemas in `apps/backend/src/server.ts:103-210` and `packages/shared/src/schemas.ts:45-334` do not call `.strict()` to reject unexpected unknown keys at API boundaries.
- **Persistence & Query Scalability (Finding — `AUD-004`):**
  - `FirestoreBugRepository.listAuditLogs()` (`apps/backend/src/infrastructure/firestore-repository.ts:345-355`) applies `.limit(Math.max(1, limit))` **without `.orderBy('createdAt', 'desc')`**, then sorts in memory. Once `auditLogs` exceeds 100 entries, it returns an arbitrary slice rather than the latest logs (note the composite index for `projectId + createdAt DESC` already exists in `firestore.indexes.json:166-172`!).
  - `FirestoreBugRepository.searchBugs()` (`apps/backend/src/infrastructure/firestore-repository.ts:147-205`) executes `query.get()` with no Firestore `.limit()` or `orderBy('createdAt', 'desc')`, filtering `projectIds`, `priority`, `reportType`, `reportSource`, `reportTarget`, `hasWasmError`, and `query` in memory — unbounded read cost and latency risk as bug volume grows.
  - `addComment()` (`apps/backend/src/infrastructure/firestore-repository.ts:272-283`) properly uses a Firestore transaction with `FieldValue.increment(1)`.
- **Event Loop & Runtime Lifecycle (Finding — `AUD-005`, `AUD-012`):**
  - `apps/backend/src/index.ts:241-273` starts Fastify without registering `SIGTERM` or `SIGINT` handlers to drain in-flight requests cleanly via `app.close()` within Cloud Run's shutdown window.
  - `apps/backend/src/server.ts:678` exposes `/api/health` (static `{ status: 'ok', version }`) with no `/healthz` or `/readyz` endpoint checking Firestore/GCS dependency readiness.
  - `POST /api/v1/dev/client-logs` (`apps/backend/src/server.ts:785`) uses synchronous `fs.appendFileSync`, blocking the Node.js event loop in dev (never registered in production).
- **Port & Dev Origin Hygiene (Cross-linked to `AUD-009`):** `apps/backend/src/infrastructure/config.ts:116` correctly defaults `PORT` from `ports.json` (`5000`) and honors `PORT` (`8080` in Cloud Run Dockerfile) while binding `127.0.0.1` locally and `0.0.0.0` in containers. However, legacy `4200`/`5173`/`4173` ports remain hardcoded in `apps/backend/src/index.ts:108`, `apps/backend/src/infrastructure/config.ts:211-220`, and `apps/backend/src/infrastructure/in-memory-repository.ts:216-217`.

### `ci-engineer` — Action Required

- **GitHub Actions Gates & Gaps (Findings — `AUD-002`, `AUD-003`):**
  - `.github/workflows/ci.yml` has solid component-detection fan-out covering TypeScript, headless Storybook, headless E2E, Linux Rust/WASM, Windows Rust, Android ABI `cargo check`, and a `ci-gate` rollup job, with `concurrency:` canceling stale PR runs.
  - **Gap 1 — Frontend typecheck skipped in CI:** `.github/workflows/ci.yml:62` runs `npm run typecheck`, which in root `package.json:10` runs `tsc -b packages/shared packages/web-sdk packages/mcp-stdio apps/backend` — **omitting `@bug-smasher/admin-web`**! (`Makefile:139` runs it explicitly, creating CI-vs-local drift.)
  - **Gap 2 — Port collision gate missing in CI:** `ci.yml` never executes `node scripts/verify-ports.mjs`, even though `.githooks/pre-commit` runs it locally.
  - **Gap 3 — Uncommitted port-governance assets:** `ports.json`, `.githooks/pre-commit`, `scripts/verify-ports.mjs`, and `apps/frontend/proxy.conf.cjs` are untracked on disk (`git config core.hooksPath` is already set to `.githooks` and the hook is executable `755`).
  - **Gap 4 — Action pinning & timeouts:** Both `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` pin external actions to mutable major/branch tags (`actions/checkout@v7`, `actions/setup-node@v7`, `dtolnay/rust-toolchain@stable`, `Swatinem/rust-cache@v2`, `taiki-e/install-action@wasm-pack`, `google-github-actions/auth@v3`) rather than commit SHAs, and **zero jobs declare `timeout-minutes`**.
  - **Gap 5 — Deploy permissions & smoke parity:** `.github/workflows/deploy.yml:10` grants `id-token: write` at **workflow level** instead of scoping it solely to the `deploy` job (which also lacks a GitHub `environment:` protection binding). Its smoke test (`deploy.yml:112-116`) checks `X-Content-Type-Options` and `Content-Security-Policy` but omits the `X-Frame-Options: DENY` check present in `infra/deploy.sh:68`.
- **OIDC/WIF & Containers (Mostly Strong, minor hardening — `AUD-018`):**
  - Keyless WIF via `google-github-actions/auth@v3` is properly wired with zero static service-account JSON keys.
  - `infra/Dockerfile:1-46` is a clean two-stage build using `node:24-slim`, `--omit=dev --ignore-scripts`, `USER node`, `HOST=0.0.0.0`, `PORT=8080`, paired with a strict `.dockerignore` excluding `.git`, `node_modules`, `.env.*`, `*.pem`, `*.key`, and test artifacts. Minor gaps: no base-image digest pinning and no `HEALTHCHECK` directive.
- **GCS CORS & Makefile Ergonomics (Findings — `AUD-009`, `AUD-018`):**
  - `infra/gcs-cors.json:12-24` allowlists legacy non-band dev origins (`4200`, `4201`, `5173`, `4173`) directly on the production GCS artifacts bucket.
  - `Makefile` includes `.PHONY`, `help`, `list-targets`, `completion`, `install-hooks`, and `check-ports`, and respects `PORT`/`AI_PORT_MODE`/`AGENT`/`BE_PORT`. However, `Makefile:78,83` hardcodes `4600`/`4300`/`4700`/`4400` shell fallbacks instead of reading `ports.json`, and lacks conventional targets/aliases (`dev`, `verify-ports`, `deploy-dev`, `status`, `stop`).

### `qa-engineer` — Needs Attention

- **Unit & Integration Suites (Strong):** `npm run test` (`vitest run`) executed **14 test files / 119 tests — all passing in 12.78s**, covering `shared`, `web-sdk`, `mcp-stdio`, `backend` (API, MCP, parity/targets, SDK bundle, Rust live integration), and `frontend` (store, diagnostics, self-widget, theme, keyboard shortcuts). Zero `any` casts in specs; ESLint enforces it globally. Minor gap: `vitest.config.ts:1-9` sets no code-coverage provider or threshold (`AUD-017`).
- **Storybook Interaction & Accessibility Tests (Finding — `AUD-007`):**
  - Eight story files exist under `apps/frontend/src/app/ui/` with **13 `play` interaction functions**, executed headless via `@storybook/addon-vitest` + Playwright Chromium (`apps/frontend/vitest.storybook.config.ts:74-81`).
  - **Gap 1:** `@storybook/addon-a11y` is **not installed or configured** in `apps/frontend/.storybook/main.ts:3-5` or `preview.ts`, so automated axe checks (including mandatory `color-contrast` verification) do not run on individual stories.
  - **Gap 2:** **Zero paired `*.stories.spec.ts` files** exist alongside the 8 story files.
- **Playwright E2E Suite (Strong, minor gaps — `AUD-017`):**
  - `e2e/bug-smasher.spec.ts` (9 thorough end-to-end tests) runs headless Chromium (`playwright.config.ts:17,26`) with `trace: 'retain-on-failure'` and `screenshot: 'only-on-failure'`, enforcing zero `console.error`, `pageerror`, and `securitypolicyviolation` events across the full widget → ingest → magic-byte rejection → admin UI → RBAC → MCP → self-dogfooding lifecycle, plus dark/light WCAG AA contrast, target-size, landmark, overlap, and keyboard audits across `320x568`, `412x915`, `915x412`, `768x1024`, `1280x720`, and `1440x960`.
  - Gaps: no explicit **`390x844`** mobile viewport check; `playwright.config.ts:15` outputs `list` + `html` without a structured `json` reporter for automated failure triage; `e2e/test-servers.ts:131` binds to ephemeral port `0` (safe against collisions, does not opt into `AGENT=1` / `4800–4899` AI E2E port band).
- **Post-Deploy Smoke Checks:** Both `deploy.yml:108-116` and `infra/deploy.sh:58-70` run HTTP probes against `/api/health` and header checks on `/` (see `AUD-003` to align `X-Frame-Options: DENY` in `deploy.yml`).

### `bug-triage-engineer` — Needs Attention

- **Self-Dogfooding & Telemetry Readiness (Strong):** Bug Smasher mounts its own `<bug-smasher-widget>` via `SelfBugWidgetService` (`apps/frontend/src/app/application/self-bug-widget.service.ts`) configured at runtime from `/api/v1/self-widget-config` (exposing only the write-only public ingest key), alongside `LocalDiagnosticsService` (`apps/frontend/src/app/application/local-diagnostics.service.ts`) providing PII-redacted console/network ring buffers, `sessionStorage` persistence, and a dev-only `/api/v1/dev/client-logs` sink. Zero MCP Bearer tokens or Authorization headers were echoed or inspected during this audit.
- **Dual-Environment MCP Intake Scoped to `bug-smasher` (`Bug Smasher Admin`):**

| Environment         | Project ID / Slug                             | Open | Total | Notes                                                                                     |
| ------------------- | --------------------------------------------- | :--: | :---: | ----------------------------------------------------------------------------------------- |
| `bug-smasher`       | `proj_5268fcd32ae64d3c` (`bug-smasher-admin`) |  0   |   4   | Hosted (`https://bug-smasher-ce9fb.web.app/mcp`); 3 `resolved`, 1 `wont_fix`              |
| `bug-smasher-local` | `proj_722ae6a8178f468c` (`bug-smasher-admin`) |  1   |   1   | Local backend reachable and queried; 1 `open` widget report with 3 verified PNG/JSON logs |

- **Origin-Tagged Report Ledger:**
  - `[local:bug_c42f5c244fc44ee5]` — **`open`** | `p3` / `medium` | `web` | `reportType: bug` | `reportSource: widget` | **"Origins list is ugly"** | Created `2026-12-26T15:56:08.953Z` | 3 artifacts (`screenshot-af647497-e289-46c6-b9bf-41aad8730261`, `app_logs-31082fef-b553-4ac0-8209-8169e2ac036a`, `network_logs-87eb6c59-88ab-4f89-8028-8c9df354a1a9`). **Visual screenshot inspection (`screenshot.png`):** light mode on `https://localhost:4300/projects` (`Credentials & Origins` tab); renders 20 wrapped origin pill chips mixing stale legacy ports (`4200`, `5173`, `4173`) with governed ports (`4300`, `4600`), making the list cluttered and hard to scan. Notably, the bottom `Debug Logs` pill shows `126` entries and **`8 err`**, warranting log inspection alongside the UI fix (**`AUD-010`**).
  - `[hosted:bug_8a9712dd7dd046a3]` — `resolved` | `p3` / `medium` | `web` | "Theme is pointless and should only be visible within the application settings" (`2026-12-26T08:58:46.811Z`)
  - `[hosted:bug_7dfe176690bc403d]` — `resolved` | `p2` / `high` | `web` | "What is this Logs bug" (`2026-12-26T08:56:08.877Z`)
  - `[hosted:bug_9ae8edcd7f844600]` — `resolved` | `p2` / `high` | `web` | "Fix the a11y and spacing" (`2026-12-26T02:21:20.628Z`)
  - `[hosted:bug_45c99ffb50ef4927]` — `wont_fix` | `p2` / `high` | `web` | "testing" (`2026-12-25T19:27:56.468Z`)
- **Hosted vs. Local Schema Drift (Finding — `AUD-011`):** Hosted `bug-smasher`'s `search_bugs` tool schema omits `reportSource`, `reportTarget`, and `reportType` filters that `bug-smasher-local` already exposes from `apps/backend/src/mcp/mcp-server.ts:144-156`, indicating the hosted Cloud Run revision lags behind local source or MCP tool registration.

### `secops-engineer` — Action Required

- **Dependency Supply Chain (Finding — `AUD-001`):**
  - `npm audit --omit=dev` reports **12 production vulnerabilities (4 high, 8 moderate, 0 critical)** — all flagged `fixAvailable: true`:
    - **High (4):** `firebase` (direct), `@firebase/firestore`, `@firebase/firestore-compat`, `@grpc/grpc-js`.
    - **Moderate (8):** `firebase-admin` (direct), `@google-cloud/firestore` (direct), `@google-cloud/storage` (direct), `gaxios`, `google-gax`, `retry-request`, `teeny-request`, `uuid`.
  - Full tree `npm audit` (including dev deps) reports **29 vulnerabilities (13 high, 16 moderate, 0 critical)**, adding high findings in `@angular-devkit/build-angular`, `http-proxy-middleware`, `jsdom`, `@types/jsdom`, `parse5`, `htmlparser2`, `css-select`, `domutils`, and `renderkid`.
- **HTTP Security Headers & CSP (Strong baseline, HSTS missing — `AUD-008`):**
  - `firebase.json:41-68` enforces strict CSP (`default-src 'self'; script-src 'self' https://apis.google.com; style-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, zero `'unsafe-inline'` or `'unsafe-eval'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and `COOP: same-origin-allow-popups`. Zod runs with `z.config({ jitless: true })` (`packages/shared/src/schemas.ts:21`).
  - `Access-Control-Allow-Origin: *` and `Cross-Origin-Resource-Policy: cross-origin` are intentionally scoped only to `/sdk/bug-smasher-widget.mjs` (`firebase.json:80-100`).
  - **Gap:** `firebase.json` omits `Strict-Transport-Security` (HSTS).
- **BFF Auth, Cookies, CSRF & RBAC (Strong):**
  - `apps/backend/src/security/cookies-and-csrf.ts` implements HMAC-SHA256 signed `__Host-bs_session` (`HttpOnly`, `Secure`, `SameSite=Lax`, no `Domain`, mirrored to `__session` solely because Firebase Hosting CDN strips non-`__session` cookies), volatile in-memory CSRF synchronizer tokens (`apps/frontend/src/app/application/security-session.state.ts`), `timingSafeStringEqual`, and fail-closed `NODE_ENV === 'production'` guards on `LocalDevAuthVerifier`/`HybridLocalDevAuthVerifier` and required 32-char secrets.
  - Zero tokens in `localStorage`/`sessionStorage` (only theme mode, pill visibility/position, and PII-redacted diagnostic logs).
  - Unfinished defense-in-depth `TODO(security)` items remain in `apps/backend/src/security/cookies-and-csrf.ts:18-21` (AV/malware scanning for uploaded artifacts and MFA/WebAuthn enforcement for admin sessions — **`AUD-013`**).
- **Firestore Security Rules & Secret Hygiene (Strong, minor drift — `AUD-008`, `AUD-009`):**
  - `firestore.rules:149-188` applies strict default-deny (`allow read, write: if false;`) across all collections plus catch-all `/{document=**}`. Minor drift: `users` collection (`apps/backend/src/infrastructure/firestore-repository.ts:37`) is not explicitly listed/documented before the catch-all.
  - Zero committed server secrets or tokens; `.env.local`, `.certs/`, `.bug-smasher-storage/`, and `.local-logs/` are gitignored (`.gitignore:33-40`). `apps/frontend/public/firebase-config.json` contains standard public Firebase Web SDK client config (ensure HTTP referrer/API restrictions are enforced in GCP Console).
  - `infra/deploy.sh:13` hardcodes a personal email (`pete.clodi@gmail.com`) as default `ADMIN_EMAILS` — fail closed or require explicit env var instead.
  - `infra/gcs-cors.json:12-24` widens production GCS bucket CORS to legacy local dev ports (`4200`, `4201`, `5173`, `4173`).
  - Zero `innerHTML`, `outerHTML`, `bypassSecurityTrust*`, `eval()`, or `new Function()` sinks in first-party source.
- **CI/CD Least Privilege (Cross-linked to `AUD-003`):** `.github/workflows/deploy.yml:10` grants `id-token: write` workflow-wide rather than on the `deploy` job only.

### `tech-writer` — Needs Attention

- **Doc-to-Code Drift (Finding — `AUD-019`):**
  - `docs/client-widget-auto-update.md:183` instructs users to run `make dev`, which does **not exist** in `Makefile`.
  - `docs/client-widget-auto-update.md:15,147,187,202,212,219` still cites legacy ports `:8080`, `:4200`, `:5173`, and `:4173` instead of `ports.json`-governed ports (`5000`, `4300`/`4600`, etc.).
  - `firestore.rules:11,18,140` header comments reference `apps/api` instead of `apps/backend`, omit the `users` collection, and omit newer fields (`priority`, `reportType`, `reportSource`, `reportTarget`, `projectIds`).
- **Missing Core Docs & ADRs (Finding — `AUD-020`):**
  - `README.md:1-25` cleanly states capabilities and deployment target, but lacks local development setup (`make install-hooks`, `make check-ports`, `make ssl`, `make dev-backend`, `make dev-frontend`), the `ports.json` port table (normal + AI), verification commands, and a link to `docs/client-widget-auto-update.md`.
  - No `docs/adr/` Architecture Decision Records document key non-obvious constraints (e.g., Firebase Hosting `__session` cookie mirror, strict CSP without inline theme script, Zod-free browser SDK boundary, Rust zero-`unsafe` policy).

---

## 3. Prioritized Actionable Backlog (`P0` -> `P1` -> `P2` -> `P3`)

### P0 — Critical (0 items)

_None._ No critical CVEs, leaked credentials, auth bypasses, or open-access database rules were found.

### P1 — High Priority (6 items)

#### `AUD-001` — Remediate 12 production (29 total) npm vulnerabilities

- **Severity:** `P1` | **Owner:** `secops-engineer`
- **Files:** `package.json:21-34`, `apps/backend/package.json:12-22`, `apps/frontend/package.json:11-41`, `package-lock.json`
- **Remediation:** Upgrade vulnerable direct and transitive dependencies flagged by `npm audit` (prioritizing production high findings: `firebase`, `@firebase/firestore`, `@firebase/firestore-compat`, `@grpc/grpc-js`; prod moderate: `firebase-admin`, `@google-cloud/firestore`, `@google-cloud/storage`, `gaxios`, `google-gax`, `retry-request`, `teeny-request`, `uuid`; and dev high findings including `@angular-devkit/build-angular`, `http-proxy-middleware`, `jsdom`, `@types/jsdom`, `parse5`, `renderkid`). Run `scan_dependencies` before adding/bumping major versions.
- **Acceptance Criteria:** `npm audit --omit=dev` exits `0` with `0` high/critical vulnerabilities; full `npm audit` has `0` high/critical vulnerabilities (or documented non-exploitable dev exceptions); full verification passes.
- **Verification:** `npm audit --omit=dev && npm run test && npm run build`

#### `AUD-002` — Gate CI on frontend typecheck and `ports.json` collision check

- **Severity:** `P1` | **Owner:** `ci-engineer`
- **Files:** `package.json:10`, `.github/workflows/ci.yml:56-68`, `ports.json:1-30`, `.githooks/pre-commit:1-4`, `scripts/verify-ports.mjs:1-200`, `apps/frontend/proxy.conf.cjs:1-33`
- **Remediation:** Commit the pending port-governance files (`ports.json`, `.githooks/pre-commit`, `scripts/verify-ports.mjs`, `apps/frontend/proxy.conf.cjs`, `apps/frontend/angular.json`, `Makefile`). Extend root `package.json` `typecheck` (or add a dedicated step in `.github/workflows/ci.yml`) to run `npm run typecheck --workspace=@bug-smasher/admin-web` and add a `Verify ports` step running `node scripts/verify-ports.mjs`.
- **Acceptance Criteria:** `ci.yml` fails if either `@bug-smasher/admin-web` fails TypeScript compilation or `ports.json` violates standardized port bands; all port-governance files are tracked in git.
- **Verification:** `node scripts/verify-ports.mjs && npm run typecheck && npm run typecheck --workspace=@bug-smasher/admin-web`

#### `AUD-003` — Harden GitHub Actions permissions, Action SHA pinning, timeouts, and deploy smoke parity

- **Severity:** `P1` | **Owner:** `ci-engineer`
- **Files:** `.github/workflows/ci.yml:1-217`, `.github/workflows/deploy.yml:8-116`
- **Remediation:** Move `id-token: write` from workflow level (`.github/workflows/deploy.yml:10`) solely to the `deploy` job (default workflow permissions `contents: read`). Add `environment: production` to `deploy`. Pin all third-party Actions across `ci.yml` and `deploy.yml` to immutable commit SHAs (with version comments) and set `timeout-minutes` on every job. Add `grep -iq "x-frame-options: deny"` to the post-deploy smoke step in `deploy.yml:112-116` to match `infra/deploy.sh:68`.
- **Acceptance Criteria:** Only the `deploy` job holds `id-token: write`; every job declares `timeout-minutes`; zero floating `@v*`/`@stable`/`@wasm-pack` refs remain; deploy smoke checks `X-Content-Type-Options`, `X-Frame-Options`, and `Content-Security-Policy`.
- **Verification:** `bash -n infra/deploy.sh && (command -v actionlint >/dev/null && actionlint .github/workflows/*.yml || echo "install actionlint to lint workflows")`

#### `AUD-004` — Fix Firestore `listAuditLogs` ordering bug and bound `searchBugs` queries

- **Severity:** `P1` | **Owner:** `be-engineer`
- **Files:** `apps/backend/src/infrastructure/firestore-repository.ts:147-205`, `apps/backend/src/infrastructure/firestore-repository.ts:345-355`, `firestore.indexes.json:166-172`
- **Remediation:** Add `.orderBy('createdAt', 'desc')` before `.limit()` in `FirestoreBugRepository.listAuditLogs()` (leveraging the existing composite index on `auditLogs`). In `searchBugs()`, push `orderBy('createdAt', 'desc')` and a bounded `.limit()` (or cursor pagination / indexed composite filters for `priority`/`reportType`/`reportSource`/`reportTarget` with matching `firestore.indexes.json` updates) so queries cannot scan unbounded collections in memory. Add unit tests with a fake Firestore query double asserting call order and limits.
- **Acceptance Criteria:** `listAuditLogs` deterministically returns the newest `limit` entries even when >100 entries exist; `searchBugs` applies server-side ordering and bounded reads; matching indexes are committed in `firestore.indexes.json`.
- **Verification:** `npm run test -- apps/backend/src/api.spec.ts`

#### `AUD-005` — Add graceful `SIGTERM`/`SIGINT` shutdown and `/healthz` + `/readyz` probes

- **Severity:** `P1` | **Owner:** `be-engineer`
- **Files:** `apps/backend/src/index.ts:241-273`, `apps/backend/src/server.ts:678-681`
- **Remediation:** Register `SIGTERM` and `SIGINT` signal handlers in `startCli()` (`apps/backend/src/index.ts`) that call `await app.close()` once (idempotently with a bounded timeout) so Cloud Run drains in-flight requests cleanly. Add `/healthz` (fast liveness) and `/readyz` (lightweight dependency check without leaking secrets/topology) alongside `/api/health`.
- **Acceptance Criteria:** Sending `SIGTERM` closes the Fastify listener cleanly with exit code `0` and no dropped requests; `/healthz` and `/readyz` return `200` when healthy and sanitized `503` if dependencies fail.
- **Verification:** `npm run test -- apps/backend/src/api.spec.ts`

#### `AUD-006` — Remove Zod v4 from `@bug-smasher/web-sdk` and lazy-load self-widget to stay under 1 MB budget

- **Severity:** `P1` | **Owner:** `fe-engineer`
- **Files:** `packages/web-sdk/src/client.ts:10`, `packages/web-sdk/src/client.ts:723`, `packages/shared/src/index.ts:1-7`, `apps/frontend/src/app/application/self-bug-widget.service.ts:3`, `apps/frontend/angular.json:35-39`
- **Remediation:** Replace `IngestBugResponseSchema.parse(...)` in `packages/web-sdk/src/client.ts:723` with a strict lightweight runtime type guard (removing the Zod runtime import, which currently accounts for **443.4 KB / 73.9%** of the 600.1 KB minified SDK bundle). Update `SelfBugWidgetService.initialize()` to dynamically `import('@bug-smasher/web-sdk')` only after `/api/v1/self-widget-config` returns `{ enabled: true }`.
- **Acceptance Criteria:** `packages/web-sdk/dist/bundle/bug-smasher-web-sdk.mjs` drops below `200 KB` minified with zero `zod` bytes in the `esbuild` metafile; `apps/frontend/dist/admin-web/browser/` initial total (`main-*.js` + `styles-*.css`) drops cleanly below `1 MB` with zero Angular budget warnings.
- **Verification:** `npm run build && ls -lh packages/web-sdk/dist/bundle/*.mjs apps/frontend/dist/admin-web/browser/main-*.js apps/frontend/dist/admin-web/browser/styles-*.css`

### P2 — Medium Priority (8 items)

#### `AUD-007` — Add `@storybook/addon-a11y` (keeping `color-contrast` enabled) and paired `*.stories.spec.ts`

- **Severity:** `P2` | **Owner:** `qa-engineer`
- **Files:** `apps/frontend/.storybook/main.ts:3-5`, `apps/frontend/.storybook/preview.ts:10-35`, `apps/frontend/package.json:28-40`
- **Remediation:** Vet `@storybook/addon-a11y` via `scan_dependencies`, install and register it in `.storybook/main.ts`, enable `parameters: { a11y: { test: 'error' } }` in `.storybook/preview.ts` (never disabling `color-contrast`), and pair the 8 story suites under `apps/frontend/src/app/ui/` with headless `*.stories.spec.ts` assertions.
- **Acceptance Criteria:** `npm run test:storybook` fails on any WCAG 2.2 AA or `color-contrast` violation across both Dark and Light backgrounds; all 8 story files have paired headless specs passing.
- **Verification:** `npm run test:storybook`

#### `AUD-008` — Add HSTS header, explicit `users` deny block in `firestore.rules`, and remove hardcoded deploy email

- **Severity:** `P2` | **Owner:** `secops-engineer`
- **Files:** `firebase.json:41-68`, `firestore.rules:149-188`, `infra/deploy.sh:13`
- **Remediation:** Add `Strict-Transport-Security: max-age=31536000; includeSubDomains` under `firebase.json` global headers. Delegate updating `firestore.rules` to the mandatory `firestore-rules-author` subagent to add an explicit `match /users/{userId} { allow read, write: if false; }` rule matching `COLLECTION_USERS`. In `infra/deploy.sh:13`, remove the hardcoded `pete.clodi@gmail.com` fallback and fail closed when `ADMIN_EMAILS` is unset (`: "${ADMIN_EMAILS:?ADMIN_EMAILS must be set}"`).
- **Acceptance Criteria:** Hosting headers include HSTS; `firestore.rules` explicitly locks `users` and passes rules validation; `infra/deploy.sh` contains no hardcoded operator email.
- **Verification:** `bash -n infra/deploy.sh && grep -n "Strict-Transport-Security" firebase.json && grep -n "match /users" firestore.rules`

#### `AUD-009` — Prune legacy non-band ports (`4200`/`4201`/`5173`/`4173`) from CORS and dev seed defaults

- **Severity:** `P2` | **Owner:** `secops-engineer`
- **Files:** `infra/gcs-cors.json:12-24`, `apps/backend/src/index.ts:108-115`, `apps/backend/src/infrastructure/config.ts:211-220`, `apps/backend/src/infrastructure/in-memory-repository.ts:216-217`
- **Remediation:** Remove stale non-band local dev origins (`4200`, `4201`, `5173`, `4173`) from `infra/gcs-cors.json` (production bucket CORS) and backend dev seed lists once sibling client repos migrate to `4300–4399` / `4600–4699`; derive local defaults from `ports.json` and `FE_PORT`/`AI_PORT_MODE`/`AGENT`.
- **Acceptance Criteria:** Zero `4200`/`4201`/`5173`/`4173` entries remain in `infra/gcs-cors.json` or backend default seed configs; `verify-ports.mjs` and API tests pass.
- **Verification:** `node scripts/verify-ports.mjs && npm run test -- apps/backend/src/api.spec.ts apps/backend/src/parity-and-targets.spec.ts`

#### `AUD-010` — Resolve open local bug `[local:bug_c42f5c244fc44ee5]` ("Origins list is ugly")

- **Severity:** `P2` | **Owner:** `bug-triage-engineer`
- **Files:** `apps/frontend/src/app/ui/pages/projects-page.component.ts:260-316`, `apps/backend/src/index.ts:108-115`
- **Remediation:** Hand off `[local:bug_c42f5c244fc44ee5]` (`p3`/`medium`, screenshot inspected) to `fe-engineer` to replace the flat 20-pill chip cloud (`bs-chip-cloud`) with a clean, scannable, protocol/host-grouped table or compact list with search/remove/copy actions (and prune duplicate legacy port origins). Also inspect the `app-logs` and `network-logs` artifacts on `bug_c42f5c244fc44ee5` to root-cause the `8 err` shown in the Debug Logs pill. Close strictly on `bug-smasher-local` after verified fix.
- **Acceptance Criteria:** Origins list renders cleanly with 20+ origins in both Light and Dark modes across `390px`/`768px`/`1280px+`; the 8 diagnostic errors are triaged; `[local:bug_c42f5c244fc44ee5]` is marked `resolved` and re-read on `bug-smasher-local`.
- **Verification:** `npm run test:storybook && npm run test:e2e`

#### `AUD-011` — Eliminate hosted vs. local MCP `search_bugs` schema drift

- **Severity:** `P2` | **Owner:** `bug-triage-engineer`
- **Files:** `apps/backend/src/mcp/mcp-server.ts:144-156`, `.github/workflows/deploy.yml:69-105`
- **Remediation:** Deploy current `main` (including `d6f278c` parity changes) through the PR-first CI-gated deploy pipeline so hosted `bug-smasher` (`https://bug-smasher-ce9fb.web.app/mcp`) exposes `reportType`, `reportSource`, and `reportTarget` on `search_bugs` identically to `bug-smasher-local`. Verify via MCP `tools/list` schema comparison.
- **Acceptance Criteria:** Both `bug-smasher` and `bug-smasher-local` expose identical `search_bugs` parameters and pass read-only MCP smoke queries.
- **Verification:** `npm run test -- apps/backend/src/mcp.spec.ts`

#### `AUD-012` — Replace blocking `fs.appendFileSync` and add `.strict()` to external Zod schemas

- **Severity:** `P2` | **Owner:** `be-engineer`
- **Files:** `apps/backend/src/server.ts:103-210`, `apps/backend/src/server.ts:785`, `packages/shared/src/schemas.ts:45-334`
- **Remediation:** Replace `fs.appendFileSync` in `POST /api/v1/dev/client-logs` with `fs.promises.appendFile` (or a buffered writable stream closed in `onClose` hook). Add `.strict()` to external request object schemas in `server.ts` and `packages/shared/src/schemas.ts` (confirming existing clients/tests send no unexpected extra keys).
- **Acceptance Criteria:** Zero synchronous `fs.*Sync` calls inside HTTP request handlers; unexpected fields on strict endpoints return `400 BAD_REQUEST`.
- **Verification:** `npm run test -- apps/backend/src/api.spec.ts packages/shared/src/shared.spec.ts`

#### `AUD-013` — Complete deferred upload malware-scanning & admin MFA `TODO(security)` controls

- **Severity:** `P2` | **Owner:** `secops-engineer`
- **Files:** `apps/backend/src/security/cookies-and-csrf.ts:18-21`, `apps/backend/src/application/bug-service.ts:696-735`
- **Remediation:** Enforce MFA (WebAuthn/TOTP) in Firebase Identity Platform tenant config for admin accounts and verify the `amr`/`sign_in_second_factor` claim in `FirebaseAuthVerifier` when enabled. Design and wire asynchronous malware scanning (e.g., Cloud Run ClamAV sidecar or Web Risk hash check) before flipping `artifact.verified = true` for binary/minidump uploads, plus document residual risk in an ADR if phased.
- **Acceptance Criteria:** Admin login policy enforces MFA (or tracked rollout flag with tests); uploaded binary artifacts undergo scanning gate before serving; resolved `TODO(security)` comments removed.
- **Verification:** `npm run test -- apps/backend/src/api.spec.ts`

#### `AUD-014` — Split monolith source files and separate `@bug-smasher/shared` subpath exports

- **Severity:** `P2` | **Owner:** `staff-engineer`
- **Files:** `packages/shared/package.json:7-13`, `packages/shared/src/index.ts:1-7`, `packages/web-sdk/src/widget.ts`, `apps/frontend/src/styles.css`, `apps/backend/src/server.ts`, `apps/backend/src/application/bug-service.ts`, `apps/frontend/src/app/application/admin.store.ts`, `apps/frontend/src/app/ui/pages/bug-detail-page.component.ts`, `apps/frontend/src/app/ui/pages/bug-queue-page.component.ts`, `apps/frontend/src/app/ui/pages/projects-page.component.ts`
- **Remediation:** Add `./core` (enums, types, priority, rbac, redaction, magic-bytes) and `./schemas` (Zod v4) subpath exports to `@bug-smasher/shared`. Incrementally split files >1,000 LOC into cohesive modules (e.g., Fastify route plugins per domain under `apps/backend/src/routes/`, widget stylesheet/template/state modules under `packages/web-sdk/src/widget/`, layered CSS partials under `apps/frontend/src/styles/`, and feature sub-components for Angular pages).
- **Acceptance Criteria:** Browser SDK imports `@bug-smasher/shared/core` exclusively; route plugins and UI sub-components stay acyclic and under ~500 LOC per file with zero behavior regression.
- **Verification:** `npm run lint && npm run typecheck && npm run typecheck --workspace=@bug-smasher/admin-web && npm run test && npm run build`

### P3 — Low Priority / Polish (6 items)

#### `AUD-015` — Pre-paint theme script (CSP-safe) and WCAG 2.2 SC 2.5.7 drag alternative

- **Severity:** `P3` | **Owner:** `fe-engineer`
- **Files:** `apps/frontend/src/index.html:1-18`, `apps/frontend/src/app/ui/components/local-diagnostics-drawer.component.ts:38-50`, `apps/frontend/src/app/ui/pages/settings-page.component.ts:68-80`
- **Remediation:** Add a tiny external same-origin pre-paint script (e.g., `/theme-init.js` loaded in `<head>` under `script-src 'self'`, reading `bs_theme_mode` and toggling `.dark` on `<html>` before first paint) to eliminate theme flash when stored preference overrides OS preference. Add keyboard/button corner-snap or nudge controls in `Settings` (or the drawer header) for the draggable Debug Logs pill so repositioning has a single-pointer non-dragging alternative (WCAG 2.2 SC 2.5.7).
- **Acceptance Criteria:** Reloading with stored `Light` on a dark OS renders zero dark-frame flash with zero CSP violations; users can reposition the Debug Logs pill without dragging.
- **Verification:** `npm run test -- apps/frontend/src/app/application/theme.service.spec.ts apps/frontend/src/app/application/local-diagnostics.service.spec.ts && npm run test:e2e`

#### `AUD-016` — Standardize remaining pages on Spartan `hlmBtn`/`hlmBadge` and `OnPush` story stub

- **Severity:** `P3` | **Owner:** `fe-engineer`
- **Files:** `apps/frontend/src/app/ui/pages/projects-page.component.ts:41`, `apps/frontend/src/app/ui/pages/bug-queue-page.component.ts:59`, `apps/frontend/src/app/ui/pages/mcp-console-page.component.ts:51`, `apps/frontend/src/app/ui/pages/bug-queue-page.stories.ts:8-12`
- **Remediation:** Migrate raw `.bs-btn` and `.bs-badge` controls on `projects-page`, `bug-queue-page`, and `mcp-console-page` to `hlmBtn` / `hlmBadge` directives for visual and focus-ring parity with `login-page`, `users-page`, and `settings-page`. Add `changeDetection: ChangeDetectionStrategy.OnPush` to `StoryBugDetailStubComponent`.
- **Acceptance Criteria:** All admin pages share consistent Spartan button/badge/focus styling; 100% of `@Component` classes (including story stubs) declare `OnPush`.
- **Verification:** `npm run lint && npm run typecheck --workspace=@bug-smasher/admin-web && npm run test:storybook`

#### `AUD-017` — Add `390px` viewport, JSON reporter, coverage thresholds, and AI E2E port option

- **Severity:** `P3` | **Owner:** `qa-engineer`
- **Files:** `e2e/bug-smasher.spec.ts:1162-1255`, `playwright.config.ts:15`, `vitest.config.ts:1-9`, `e2e/test-servers.ts:131`
- **Remediation:** Include `{ name: 'mobile-390x844', width: 390, height: 844 }` in the responsive E2E sweep alongside existing `320`/`412`/`768`/`1280`/`1440` checks. Add `['json', { outputFile: 'test-results/playwright.json' }]` to `playwright.config.ts` reporters. Configure Vitest V8 coverage reporting with baseline thresholds in `vitest.config.ts`. Optionally allow `e2e/test-servers.ts` to bind inside `4800–4899` when `AGENT=1` + `E2E_PORT` are set (defaulting to ephemeral `0` for parallel safety).
- **Acceptance Criteria:** E2E produces machine-readable JSON results and covers `390x844`; `npm run test` emits coverage summary.
- **Verification:** `AGENT=1 npm run test:e2e`

#### `AUD-018` — Pin Docker base image digest, add `HEALTHCHECK`, and align `Makefile` with `ports.json`

- **Severity:** `P3` | **Owner:** `ci-engineer`
- **Files:** `infra/Dockerfile:4-46`, `Makefile:7-16`, `Makefile:75-86`
- **Remediation:** Pin `node:24-slim` in `infra/Dockerfile` by immutable SHA-256 digest and add a `HEALTHCHECK` probing `http://127.0.0.1:${PORT}/api/health` (or `/healthz` after `AUD-005`). Read default FE/Storybook ports dynamically from `ports.json` inside `Makefile:75-86` instead of duplicating `4300`/`4600`/`4400`/`4700`, and add convenience `.PHONY` aliases (`verify-ports`, `deploy-dev`, `status`, `stop`).
- **Acceptance Criteria:** Container image builds reproducibly from pinned digest with passing `HEALTHCHECK`; `make -n dev-frontend` and `make -n storybook` read ports from `ports.json`.
- **Verification:** `make check-ports && make -n dev-frontend storybook`

#### `AUD-019` — Fix doc-to-code drift in widget runbook and `firestore.rules` header

- **Severity:** `P3` | **Owner:** `tech-writer`
- **Files:** `docs/client-widget-auto-update.md:15,147,183,187,202,212,219`, `firestore.rules:11,18,140`
- **Remediation:** Replace non-existent `make dev` with `make dev-backend` / `make dev-frontend`, update stale `:8080`, `:4200`, `:5173`, and `:4173` references to `ports.json`-governed ports (`5000`, `4300`/`4600`, etc.) in `docs/client-widget-auto-update.md`. Update `firestore.rules` header comments (`apps/api` → `apps/backend`, add `users` collection and newer schema fields) via `firestore-rules-author`.
- **Acceptance Criteria:** Every `make` target, path, and port in `docs/client-widget-auto-update.md` and `firestore.rules` matches the live codebase.
- **Verification:** `npx prettier --check docs/client-widget-auto-update.md && grep -nE 'make dev\b|apps/api' docs/client-widget-auto-update.md firestore.rules || true`

#### `AUD-020` — Expand `README.md` with local setup, port map, and author core ADRs

- **Severity:** `P3` | **Owner:** `tech-writer`
- **Files:** `README.md:1-25`, `docs/adr/` (new directory)
- **Remediation:** Add Local Development Setup (`make install`, `make install-hooks`, `make check-ports`, `make ssl`, `make dev-backend`, `make dev-frontend`, `make storybook`), a `ports.json` port table (normal + AI bands), Verification Commands, and a link to `docs/client-widget-auto-update.md` in `README.md`. Add concise ADRs under `docs/adr/` covering (1) Firebase Hosting `__session` cookie mirror, (2) strict CSP / zero inline scripts, and (3) Zod-free browser SDK boundary.
- **Acceptance Criteria:** A new engineer can bootstrap, test, and understand key architectural constraints solely from `README.md` and `docs/adr/` with zero broken links.
- **Verification:** `npx prettier --check README.md "docs/**/*.md"`

---

## 4. How to Act on This Report

Open an Antigravity agent directly in the `bug-smasher` repository and paste the prompt below to execute **all** `P1`–`P3` backlog items (`AUD-001` through `AUD-020`) in sequenced PR waves through the CI-gated dev workflow:

```text
Read docs/reports/PERSONA_AUDIT.md and execute ALL P* backlog items (AUD-001 through AUD-020) across three sequenced PR waves targeting main:

- Wave 1 (P1): AUD-001 through AUD-006 (dependency CVE remediation, CI frontend typecheck + verify-ports gate, workflow least-privilege/SHA pinning/timeouts/smoke parity, Firestore listAuditLogs ordering + bounded searchBugs, SIGTERM/SIGINT graceful shutdown + /healthz & /readyz, Zod removal from @bug-smasher/web-sdk + lazy self-widget under 1 MB budget).
- Wave 2 (P2): AUD-007 through AUD-014 (@storybook/addon-a11y + *.stories.spec.ts, HSTS + explicit users deny in firestore.rules + remove hardcoded deploy email, legacy CORS/seed port cleanup, resolve [local:bug_c42f5c244fc44ee5] & triage 8 debug log errors strictly on bug-smasher-local, verify hosted/local MCP search_bugs parity, async dev log append + .strict() Zod schemas, phased MFA/AV scanning controls + ADR, @bug-smasher/shared subpath exports & monolith splits).
- Wave 3 (P3): AUD-015 through AUD-020 (CSP-safe pre-paint theme script + WCAG SC 2.5.7 drag alternative, Spartan hlmBtn/hlmBadge & OnPush story stub standardization, 390px E2E + JSON reporter + coverage thresholds, Docker base digest + HEALTHCHECK + Makefile ports.json lookup, doc-to-code drift + firestore.rules header comments, README.md expansion + ADRs).

Rules:
- First confirm or coordinate any uncommitted changes in the worktree so nothing unrelated is overwritten.
- Load each item's owning specialist persona skill before editing its files.
- Follow Red -> Green -> Refactor with targeted unit/integration/E2E tests.
- Run scan_dependencies before upgrading or adding any npm package (AUD-001, AUD-007).
- Delegate all firestore.rules edits (AUD-008, AUD-019) to the mandatory firestore-rules-author subagent.
- Never echo, print, or commit secrets, tokens, or Authorization headers.
- Run the full verification sequence (npm run lint, npm run typecheck, npm run typecheck --workspace=@bug-smasher/admin-web, npm run test, npm run format:check, npm run build, node scripts/verify-ports.mjs) before committing each wave.
- Ship each wave via PR targeting main, watch CI checks and analyzer/review comments until green, merge, and verify the post-deploy smoke test (including X-Frame-Options: DENY, CSP, HSTS, and /api/health or /healthz).
```
