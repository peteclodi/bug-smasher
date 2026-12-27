# Client Widget Auto-Update & Adoption Guide

This runbook documents how client applications (`gravitation`, `path-logic`, `3d-planner`, and future web/WASM apps) consume the **live, auto-updating Bug Smasher widget bundle** directly from Bug Smasher so every widget bugfix, layout improvement, or telemetry upgrade propagates automatically upon Bug Smasher compilation and deployment — with zero manual copy-paste or npm version bumps across client repositories.

---

## 1. Architecture Overview

When Bug Smasher compiles (`npm run build --workspace=@bug-smasher/web-sdk` or root `npm run build`), `packages/web-sdk/scripts/build-bundle.mjs` builds a standalone, minified browser ES module bundle:

- **Compiled output**: `packages/web-sdk/dist/bundle/bug-smasher-web-sdk.mjs`
- **Copied frontend asset**: `apps/frontend/public/sdk/bug-smasher-widget.mjs` (automatically packaged into `apps/frontend/dist/admin-web/browser/sdk/bug-smasher-widget.mjs` for Firebase Hosting)
- **Hosted public URL**:
  - **Hosted / Prod / Dev**: `https://bug-smasher-ce9fb.web.app/sdk/bug-smasher-widget.mjs`
  - **Local API Backend**: `http://127.0.0.1:5000/sdk/bug-smasher-widget.mjs` (governed by `ports.json`; override via `PORT`, or `8080` inside Cloud Run containers)
  - **Local Admin Web (Angular dev server)**: `https://127.0.0.1:4300/sdk/bug-smasher-widget.mjs` (normal) or `https://127.0.0.1:4600/sdk/bug-smasher-widget.mjs` (`AI_PORT_MODE=1` / `AGENT=1`), served from `apps/frontend/public/sdk/` or proxied

> [!NOTE]
> Google Frontend (Cloud Run edge) reserves root `/healthz` at the edge. External uptime/smoke checks must probe `/api/healthz` and `/api/readyz` (while `/healthz` and `/readyz` remain available for internal container `HEALTHCHECK` and direct Fastify probes).

Every client app loads the bundle via native ESM dynamic `import()` at runtime. Because the URL is stable and served with revalidating cache headers + strong `ETag`, browsers validate freshness on every page load (`304 Not Modified` when unchanged, instant download when a new Bug Smasher build ships).

---

## 2. Auto-Updating ESM Dynamic-Import Loader

### Environment-Aware Loader Module (TypeScript / Angular / Vite)

Drop this fail-safe loader into your client app bootstrap. Always wrap `import()` in `try/catch` so the host application remains 100% usable even if Bug Smasher is temporarily unreachable or blocked by a corporate proxy.

```ts
// src/bug-smasher-loader.ts
export interface HostBugSmasherOptions {
  projectId: string;
  ingestKey: string;
  corner?: 'bottom_right' | 'bottom_left' | 'top_right' | 'top_left';
  theme?: 'dark' | 'light' | 'auto';
  hotkey?: string;
  captureConsole?: boolean;
  captureNetwork?: boolean;
  captureWasm?: boolean;
}

const HOSTED_ORIGIN = 'https://bug-smasher-ce9fb.web.app';
const LOCAL_ORIGIN = 'http://127.0.0.1:5000'; // Or https://127.0.0.1:4300 (https://127.0.0.1:4600 in AI mode) when using the local Angular proxy

function resolveBugSmasherOrigin(explicitOrigin?: string): string {
  if (explicitOrigin) {
    return explicitOrigin.replace(/\/+$/, '');
  }
  const isLocalHost =
    typeof window !== 'undefined' && ['127.0.0.1', 'localhost'].includes(window.location.hostname);
  return isLocalHost ? LOCAL_ORIGIN : HOSTED_ORIGIN;
}

export async function loadBugSmasherWidget(
  options: HostBugSmasherOptions,
  explicitOrigin?: string,
): Promise<{
  version: string;
  buildSha: string;
  unmount: () => void;
} | null> {
  const origin = resolveBugSmasherOrigin(explicitOrigin);
  const bundleUrl = `${origin}/sdk/bug-smasher-widget.mjs`;

  try {
    // /* @vite-ignore */ prevents Vite/Angular esbuild from trying to statically bundle the remote URL
    const sdk = (await import(/* @vite-ignore */ bundleUrl)) as {
      WIDGET_SDK_VERSION: string;
      BUILD_SHA: string;
      mountBugSmasherWidget: (config: Record<string, unknown>) => {
        unmount: () => void;
      };
    };

    const mounted = sdk.mountBugSmasherWidget({
      endpoint: origin,
      projectId: options.projectId,
      ingestKey: options.ingestKey,
      corner: options.corner ?? 'bottom_right',
      theme: options.theme ?? 'auto',
      hotkey: options.hotkey ?? 'Alt+Shift+B',
      captureConsole: options.captureConsole ?? true,
      captureNetwork: options.captureNetwork ?? true,
      captureWasm: options.captureWasm ?? false,
    });

    console.info(
      `[bug-smasher] Mounted widget v${sdk.WIDGET_SDK_VERSION} (${sdk.BUILD_SHA}) from ${origin}`,
    );

    return {
      version: sdk.WIDGET_SDK_VERSION,
      buildSha: sdk.BUILD_SHA,
      unmount: () => mounted.unmount(),
    };
  } catch (err) {
    console.warn(
      `[bug-smasher] Failed to load hosted widget from ${bundleUrl}; host app continuing without widget.`,
      err,
    );
    return null;
  }
}
```

### Plain HTML `<script type="module">` Loader

For minimal HTML pages (and emitted directly by `GET /api/v1/projects/:id/snippet?target=web` and MCP `generate_widget_snippet`):

```html
<script type="module">
  const BUG_SMASHER_ORIGIN = 'https://bug-smasher-ce9fb.web.app';
  const WIDGET_BUNDLE_URL = `${BUG_SMASHER_ORIGIN}/sdk/bug-smasher-widget.mjs`;

  try {
    const sdk = await import(WIDGET_BUNDLE_URL);
    sdk.mountBugSmasherWidget({
      endpoint: BUG_SMASHER_ORIGIN,
      projectId: '<PROJECT_ID>',
      ingestKey: '<PUBLIC_WRITE_ONLY_INGEST_KEY>',
      corner: 'bottom_right',
      theme: 'dark',
      hotkey: 'Alt+Shift+B',
    });
    console.info(`[bug-smasher] Widget v${sdk.WIDGET_SDK_VERSION} (${sdk.BUILD_SHA}) mounted.`);
  } catch (err) {
    console.warn('[bug-smasher] Widget unavailable; continuing without widget.', err);
  }
</script>
```

---

## 3. Required Host CSP Directives & Bug Smasher Response Headers

### Host Application Content-Security-Policy (CSP)

Every client app enforcing a strict CSP must allow Bug Smasher's origin and signed GCS artifact upload origins:

| CSP Directive | Required Origins                                                                                                                                              | Purpose                                                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `script-src`  | `https://bug-smasher-ce9fb.web.app` (and local dev origin e.g. `http://127.0.0.1:5000` / `https://127.0.0.1:4300` in dev)                                     | Permits native ESM `import()` of `/sdk/bug-smasher-widget.mjs`.                                                                                     |
| `connect-src` | `https://bug-smasher-ce9fb.web.app` `https://storage.googleapis.com` `https://bug-smasher-ce9fb-artifacts.storage.googleapis.com` (+ local dev origin in dev) | Permits bug ingestion POSTs (`/api/v1/ingest/bugs`), artifact finalization, and signed GCS screenshot/log PUT uploads.                              |
| `img-src`     | `'self' data: blob:`                                                                                                                                          | Permits rendering captured screenshot thumbnails and user-attached image previews inside the widget Shadow DOM.                                     |
| `style-src`   | Unchanged (`'self'` remains strict)                                                                                                                           | The Bug Smasher widget renders inside Shadow DOM using adopted / constructed stylesheets without inline `style=""` attributes or `'unsafe-inline'`. |

> [!NOTE]
> Make sure the host app's origin (both production e.g. `https://gravitation-8f550.web.app` and local dev origins governed by that repo's `ports.json`, e.g. `https://127.0.0.1:4300` / `https://127.0.0.1:4600`) is listed in the project's **CORS Allowed Origins** under Bug Smasher Admin → **Projects → Credentials & Origins**.

### Guaranteed Bug Smasher `/sdk/bug-smasher-widget.mjs` Headers

Both Firebase Hosting (`firebase.json`) and the Fastify backend (`apps/backend/src/server.ts`) serve `/sdk/bug-smasher-widget.mjs` with:

- `Content-Type: text/javascript; charset=utf-8`
- `Cross-Origin-Resource-Policy: cross-origin` (compatible with COEP/COOP isolated WASM apps like `gravitation`!)
- `Access-Control-Allow-Origin: *` (required because ESM `import()` always executes in CORS mode)
- `Cache-Control: public, max-age=0, must-revalidate`
- `X-Content-Type-Options: nosniff`
- Strong `ETag` (and `304 Not Modified` on matching `If-None-Match`)

---

## 4. Cache Invalidation & Build Metadata Contract

1. **No immutable filename hashing on `/sdk/bug-smasher-widget.mjs`**:
   - Unlike Angular's content-hashed chunks (`**/*.@(js|mjs|css)` with `max-age=31536000, immutable`), `firebase.json` overrides `/sdk/bug-smasher-widget.mjs` with `Cache-Control: public, max-age=0, must-revalidate`.
   - Browsers revalidate the strong `ETag` on every page load: zero stale cache lock-in, near-zero bandwidth cost (`304 Not Modified`) when unchanged.
2. **Runtime Build Verification (`WIDGET_SDK_VERSION` & `BUILD_SHA`)**:
   - The compiled bundle exports:
     - `WIDGET_SDK_VERSION` — injected at build time from `packages/web-sdk/package.json` (`version`).
     - `BUILD_SHA` — injected at build time via `esbuild` `--define` from `BUG_SMASHER_BUILD_SHA`, `GITHUB_SHA`, or `git rev-parse --short=12 HEAD` (fallback `'dev'`).
   - Log both values on widget mount and inspect them in DevTools Console or bug environment metadata to verify instantly that a client app picked up the latest Bug Smasher deploy.

---

## 5. Local Unreleased SDK Testing Fallback

When iterating on unreleased `packages/web-sdk` changes locally against a client app:

1. **Rebuild the standalone browser bundle**:
   ```bash
   npm run build --workspace=@bug-smasher/shared
   npm run build --workspace=@bug-smasher/web-sdk
   ```
   This compiles TypeScript, runs `packages/web-sdk/scripts/build-bundle.mjs` (producing `packages/web-sdk/dist/bundle/bug-smasher-web-sdk.mjs`), and copies the fresh bundle to `apps/frontend/public/sdk/bug-smasher-widget.mjs`.
2. **Serve via local Bug Smasher**:
   - Start local Bug Smasher in separate terminals (`make dev-backend` and `make dev-frontend`).
   - Point the client app's loader origin at `http://127.0.0.1:5000` (or `https://127.0.0.1:4300` / `https://127.0.0.1:4600` for the Angular dev server).
   - Hard-refresh the client app and confirm the console log prints the new `BUILD_SHA`.
3. **Avoid Stale Bundler Pre-Bundle Caches** (only if a client temporarily imports `@bug-smasher/web-sdk` directly from a local link):
   - **Vite (`3d-planner`)**: add `optimizeDeps: { exclude: ['@bug-smasher/web-sdk'] }` in `vite.config.ts` and clear `node_modules/.vite` when switching.
   - **Angular (`gravitation`, `path-logic`)**: add `"prebundle": { "exclude": ["@bug-smasher/shared", "@bug-smasher/web-sdk"] }` under `architect.serve.options` in `angular.json`.
   - Prefer the remote `import(/* @vite-ignore */ bundleUrl)` path even in local dev so Vite/Angular never caches a stale copy of the widget.

---

## 6. Per-Repo Follow-Up Migration Checklists

### A. `gravitation` (Web/WASM + Windows/Android Native)

- [ ] **Web/WASM Host**: Replace any vendored or static widget script with the environment-aware ESM dynamic loader (`https://bug-smasher-ce9fb.web.app/sdk/bug-smasher-widget.mjs` in prod, local Bug Smasher origin in dev).
- [ ] **CSP & COEP/CORP**: Add Bug Smasher origin to `script-src` and `connect-src`, add GCS upload origins to `connect-src`, and confirm `Cross-Origin-Resource-Policy: cross-origin` loads cleanly under `Cross-Origin-Embedder-Policy: require-corp` (SharedArrayBuffer / WASM threads).
- [ ] **Origins & Targets**: Verify `https://gravitation-8f550.web.app` and Gravitation's `ports.json`-governed local dev origin are in `Gravitation Web` Allowed Origins, and targets include `Web App`, `WASM Engine`, `Windows Native`, `Android Native`.
- [ ] **WASM & Canvas Capture**: Verify WebGL/WebGPU canvas capture, `registerWasmBridge(...)`, and multi-element / box-select / full-page picking.
- [ ] **Native Rust/egui Builds (Windows & Android)**:
  - Native Rust binaries **cannot** dynamically load browser ESM bundles.
  - Pin the `bug-smasher-rust` crate in `Cargo.toml` by exact git tag or commit rev (e.g. `bug-smasher-rust = { git = "...", rev = "<sha>" }`), include a bump check in the native release checklist, and log `bug_smasher_rust::SDK_VERSION` / `env!("CARGO_PKG_VERSION")` in app startup telemetry.

### B. `path-logic` (Angular Web)

- [ ] **Bootstrap Loader**: Wire `loadBugSmasherWidget(...)` into Angular app initialization (`provideAppInitializer` / `main.ts`) with fail-safe `try/catch`.
- [ ] **CSP Allowlist**: Add Bug Smasher origin (`https://bug-smasher-ce9fb.web.app` / dev origin) to `script-src` & `connect-src`, GCS bucket origin to `connect-src`, and `data: blob:` to `img-src`.
- [ ] **Origins & Targets**: Confirm `https://path-logic.web.app` and Path Logic's `ports.json`-governed local dev origin are in Allowed Origins, and project targets include `Web App`, `Simulation Engine`, `UI / Controls`.
- [ ] **Capture Verification**: Verify DOM/CSS element picker, Full Page `<html>` capture, Bug vs. Feature toggle, and P1–P5 priority selection.

### C. `3d-planner` (Vite Web + 3D Viewport)

- [ ] **Vite Dynamic Loader**: Wire `loadBugSmasherWidget(...)` using `import(/* @vite-ignore */ bundleUrl)` in client entry (`src/main.ts`) so Vite does not attempt to bundle the remote module.
- [ ] **CSP Allowlist**: Add Bug Smasher origin + GCS upload origin to `script-src` / `connect-src` and `data: blob:` to `img-src`.
- [ ] **Origins & Targets**: Confirm production origin plus `3d-planner`'s `ports.json`-governed local dev origins are in Allowed Origins, and project targets include `Web App`, `3D Viewport`, `Floorplan Editor`.
- [ ] **3D Viewport Verification**: Verify WebGL 3D viewport canvas capture (`preserveDrawingBuffer` or frame-hook capture) and object picking.

---

## 7. End-to-End Verification Checklist (Run Per Client Repo)

1. Open the client app in Chrome DevTools → **Network** tab and confirm `GET /sdk/bug-smasher-widget.mjs` returns `200` (or `304` on reload) with:
   - `Cross-Origin-Resource-Policy: cross-origin`
   - `Cache-Control: public, max-age=0, must-revalidate`
   - `ETag` present
2. Check **Console** and verify the logged `WIDGET_SDK_VERSION` and `BUILD_SHA` match the latest Bug Smasher deployment.
3. Submit **1 Bug Report** and **1 Feature Request** from the client app using the mounted widget.
4. Verify the widget's confirmation toast link points to the **matching environment's** Bug Smasher Admin dashboard (`/bugs/<id>`).
5. Open the created reports in Bug Smasher Admin and confirm:
   - Screenshots render cleanly and download properly.
   - Console logs, redacted network spans, and (where applicable) WASM diagnostics are attached.
   - Zero CSP violations or CORS errors appear in DevTools Console.

---

## 8. Host Theming (Colors, Fonts & Spacing Only)

The widget stays structurally encapsulated inside Shadow DOM (**no `::part()` selectors**), so host apps can customize **only colors, fonts, and spacing** — overall layout, spacing bounds, and accessibility contrast remain owned by Bug Smasher.

### Automatic Host Light/Dark & Font Sync

By default (`theme: 'auto'`, `syncHostTheme: true`), `<bug-smasher-widget>` detects and reactively tracks the host's active color scheme via a `MutationObserver` and `prefers-color-scheme` listener:

1. `data-theme`, `data-color-scheme`, or `data-bs-theme` on `<html>` / `<body>`
2. `.dark` / `.theme-dark` / `.dark-theme` or `.light` / `.theme-light` / `.light-theme` classes
3. `<meta name="color-scheme" content="light" | "dark">`
4. Computed `color-scheme` and `background-color` luminance
5. System `prefers-color-scheme` media query fallback

It also inherits the host's computed `font-family` when no explicit font token is supplied. Pass `syncHostTheme: false` or an explicit `theme: 'light' | 'dark'` to opt out.

### Option A: Inherited CSS Custom Properties (Recommended)

Set any subset of `--bug-smasher-*` tokens on `:root`, `body`, or `<bug-smasher-widget>`. Derived surfaces, borders, focus rings, and translucent overlays automatically harmonize via `color-mix()`.

```css
:root {
  /* Colors */
  --bug-smasher-color-bg: #121621;
  --bug-smasher-color-bg-elevated: #181e2c;
  --bug-smasher-color-surface: #1e2638;
  --bug-smasher-color-surface-hover: #242e43;
  --bug-smasher-color-border: #242d3f;
  --bug-smasher-color-border-strong: #35425c;
  --bug-smasher-color-text: #f1f5f9;
  --bug-smasher-color-text-secondary: #b6c2d4;
  --bug-smasher-color-text-muted: #94a3b8;
  --bug-smasher-color-accent: #5eead4;
  --bug-smasher-color-accent-hover: #99f6e4;
  --bug-smasher-color-accent-text: #041316;
  --bug-smasher-color-danger: #f87171;
  --bug-smasher-color-success: #34d399;

  /* Fonts */
  --bug-smasher-font-family: 'Inter', system-ui, sans-serif;
  --bug-smasher-font-mono: 'JetBrains Mono', ui-monospace, monospace;
  --bug-smasher-font-size: 1rem; /* clamped 0.875rem–1.125rem */

  /* Spacing & corner radius (clamped to preserve layout integrity) */
  --bug-smasher-space-panel-x: 1.25rem;
  --bug-smasher-space-panel-y: 1rem;
  --bug-smasher-space-section: 1.125rem;
  --bug-smasher-space-group: 0.5rem;
  --bug-smasher-space-field: 0.5rem;
  --bug-smasher-radius: 0.5625rem;
}
```

### Option B: JavaScript `hostTheme` Config & `setHostTheme()`

```ts
const mounted = sdk.mountBugSmasherWidget({
  endpoint: 'https://bug-smasher-ce9fb.web.app',
  projectId: '<PROJECT_ID>',
  ingestKey: '<PUBLIC_WRITE_ONLY_INGEST_KEY>',
  hostTheme: {
    colors: { bg: '#0f172a', accent: '#38bdf8', text: '#f8fafc' },
    fonts: { sans: "'Space Grotesk', system-ui, sans-serif" },
    spacing: { panelX: '1.5rem', section: '1.25rem', radius: '0.75rem' },
  },
});

// Update dynamically at runtime (pass null to clear)
mounted.element.setHostTheme({ colors: { accent: '#a78bfa' } });
```

All `hostTheme` values are strictly sanitized and applied through a dedicated `CSSStyleSheet` (`adoptedStyleSheets`) with zero inline `style=""` attributes, preserving strict `'self'` CSP compatibility. Invalid CSS tokens, `;`, `{`, `}`, `url()`, `@import`, and `expression()` are rejected.
