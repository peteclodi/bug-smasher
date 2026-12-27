# ADR 0004: Zod-Free Browser SDK Boundary (`@bug-smasher/shared/core`)

- **Status:** Accepted
- **Date:** 2026-12-27
- **Tracking:** `AUD-006`, `AUD-014`, `AUD-020` (`docs/reports/PERSONA_AUDIT.md`)

## Context

Previously, `@bug-smasher/shared` (`packages/shared/src/index.ts`) re-exported Zod v4 schemas alongside pure TypeScript enums, types, priority helpers, PII/URL redaction utilities, and magic-byte validators. `packages/web-sdk/src/client.ts` imported `IngestBugResponseSchema` to validate server responses, and `SelfBugWidgetService` (`apps/frontend/src/app/application/self-bug-widget.service.ts`) statically imported `mountBugSmasherWidget` from `@bug-smasher/web-sdk`.

An `esbuild --metafile` audit revealed:

- Zod v4 runtime internals accounted for **443.4 KB (73.9%)** of the **600.1 KB** minified standalone browser widget bundle (`bug-smasher-web-sdk.mjs`).
- Eagerly bundling `@bug-smasher/web-sdk` into Angular's initial `main` chunk pushed `apps/frontend` production output (`~1,067 KB`) past the `1 MB` Angular budget warning threshold.

## Decision

Separate runtime schema validation from browser-facing shared code and lazy-load the self-widget:

1. **Subpath Exports on `@bug-smasher/shared` (`packages/shared/package.json`):**
   - `@bug-smasher/shared/core`: zero-runtime-dependency exports (enums, domain interfaces, constants, priority helpers, `redactPii`, `redactUrl`, `validateMagicBytes`).
   - `@bug-smasher/shared/schemas`: Zod v4 schemas (`z.config({ jitless: true })`) for backend Fastify/MCP boundaries and schema tests.
   - Root `@bug-smasher/shared` remains available for server/test consumers.
2. **Browser SDK Validation (`packages/web-sdk/src/client.ts`):**
   - Import strictly from `@bug-smasher/shared/core`.
   - Validate `POST /api/v1/ingest/bugs` responses using the lightweight `parseIngestBugResponse()` runtime type guard instead of Zod.
3. **Lazy Self-Widget Loading (`apps/frontend/src/app/application/self-bug-widget.service.ts`):**
   - Fetch `/api/v1/self-widget-config` first and dynamically `import('@bug-smasher/web-sdk')` only when `{ enabled: true }`.

## Alternatives Rejected

- **Shipping Zod v4 in the browser widget bundle:** Adds >440 KB minified overhead to every host web/WASM application loading `/sdk/bug-smasher-widget.mjs`.
- **Duplicating shared types/redaction in `packages/web-sdk`:** Reintroduces drift between backend and browser redaction/magic-byte rules.

## Consequences

- **Positive:** Standalone browser SDK bundle stays compact without Zod runtime overhead, `@bug-smasher/admin-web` stays under its `1 MB` initial bundle budget, and backend APIs retain full strict Zod v4 `.strict()` validation.
- **Trade-off:** Browser SDK consumers rely on explicit TypeScript type guards (`parseIngestBugResponse`) for response shape checks rather than Zod schemas; unit tests in `packages/web-sdk/src/web-sdk.spec.ts` guard that contract.
