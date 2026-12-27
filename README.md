# Bug Smasher

[![CI](https://github.com/peteclodi/bug-smasher/actions/workflows/ci.yml/badge.svg)](https://github.com/peteclodi/bug-smasher/actions/workflows/ci.yml)
[![Deploy Production](https://github.com/peteclodi/bug-smasher/actions/workflows/deploy.yml/badge.svg)](https://github.com/peteclodi/bug-smasher/actions/workflows/deploy.yml)

Low-cost, multi-platform bug tracking and live capture platform built on **GCP Cloud Run**, **Cloud Firestore**, **Google Cloud Storage**, and **Angular 22 on Firebase Hosting**, with a **hosted MCP server** for AI agents.

## Capabilities

- **Web & WASM Live Capture Widget (`@bug-smasher/web-sdk`, `bug-smasher-wasm`)**
  - Shadow DOM floating widget (`<bug-smasher-widget>`) with single-element & marquee group capture for DOM and `<canvas>`/WebGPU/WebGL scene objects.
  - Redacted network (`fetch`, `XHR`, `PerformanceObserver`), console/error/app logs, and Rust/WASM linear memory, panic, and state telemetry.
- **Native Windows & Android Rust SDK (`bug-smasher-rust`)**
  - Zero-WebView `wgpu` framebuffer PNG capture, breadcrumb/file log & Windows MiniDump attachment, and embeddable `egui` live capture widget.
- **Admin Dashboard (`apps/frontend`)**
  - Angular 22 (Signals, Standalone, `OnPush`, Zoneless, Hexagonal) hosted on Firebase Hosting behind a BFF HttpOnly session cookie + CSRF protection.
- **Hosted MCP Server (`apps/backend/src/mcp`) & Stdio Bridge (`@bug-smasher/mcp-stdio`)**
  - Streamable HTTP `/mcp` endpoint with scoped API keys (`Read`, `Triage`, `Admin`), multimodal screenshot access, WASM diagnostics, and interactive admin playground.

## Local Development Setup

Prerequisites: **Node 24+**, **Rust / `wasm-pack`** (for WASM/native builds), and **`mkcert`** (for local HTTPS certificates).

```bash
# 1. Install npm dependencies and configure local git hooks (.githooks/pre-commit)
make install
make install-hooks

# 2. Verify governed ports against sibling repositories
make check-ports

# 3. Generate local mkcert TLS certificates (.certs/localhost.pem)
make ssl

# 4. Run the Fastify backend and Angular frontend in separate terminals
make dev-backend
make dev-frontend

# Optional: launch Storybook component workbench
make storybook
```

`make dev-frontend` and `make storybook` read default ports directly from `ports.json` and honor `PORT`, `BE_PORT`, `AI_PORT_MODE=1`, and `AGENT=1`.

## Governed Port Map (`ports.json`)

| Service               | Normal Port     | AI Port (`AI_PORT_MODE=1` / `AGENT=1`) | Protocol | Env Override                |
| --------------------- | --------------- | -------------------------------------- | -------- | --------------------------- |
| **Admin Frontend**    | `4300`          | `4600`                                 | `https`  | `PORT`, `BE_PORT`           |
| **Storybook**         | `4400`          | `4700`                                 | `http`   | `PORT`                      |
| **Backend API / MCP** | `5000`          | `5000` (inside Cloud Run: `8080`)      | `http`   | `PORT`                      |
| **Playwright E2E**    | `0` (ephemeral) | `0` default (optional `4800–4899`)     | `http`   | `E2E_PORT` (`AGENT=1` only) |

Use `make status` to check active listeners on governed ports and `make stop` to stop them cleanly.

## Verification Commands

```bash
# Port governance gate (also enforced in .githooks/pre-commit and CI)
node scripts/verify-ports.mjs

# Static analysis, typechecks (including Angular admin-web), unit tests, Rust tests, and build
make lint
make typecheck
make test
make format-check
npm run build

# Headless Storybook interaction + axe-core WCAG 2.2 AA (including color-contrast) tests
npm run test:storybook

# Full-stack headless Playwright E2E suite (writes JSON report to test-results/playwright.json)
AGENT=1 npm run test:e2e
```

## Health & Readiness Probes

- **Backend Fastify Routes**: exposes `/healthz`, `/readyz`, `/api/health`, `/api/healthz`, and `/api/readyz`.
- **Cloud Run GFE Edge Note**: Google Frontend (Cloud Run edge) intercepts and reserves root `/healthz` at the edge. External uptime monitors and post-deploy smoke checks must target `/api/healthz` and `/api/readyz` (while `infra/Dockerfile` `HEALTHCHECK` probes `http://127.0.0.1:${PORT:-8080}/api/healthz` directly inside the container).

## Documentation & Architecture Decision Records

- [Client Widget Auto-Update & Adoption Guide](docs/client-widget-auto-update.md) — runtime ESM dynamic-import loader, host CSP directives, cache contract, and client checklists.
- [8-Persona Holistic Audit & Remediation Status](docs/reports/PERSONA_AUDIT.md) — complete scorecard and remediation ledger (`AUD-001` through `AUD-020`).
- **Architecture Decision Records (`docs/adr/`)**:
  - [ADR 0001: Phased Admin MFA Enforcement and Artifact Malware Scanning](docs/adr/0001-mfa-and-av-scanning.md)
  - [ADR 0002: Dual Session Cookie Mirror (`__Host-bs_session` + `__session`)](docs/adr/0002-session-cookie-mirror.md)
  - [ADR 0003: Strict CSP Without Inline Scripts (Pre-Paint Theme Script)](docs/adr/0003-strict-csp-no-inline-scripts.md)
  - [ADR 0004: Zod-Free Browser SDK Boundary (`@bug-smasher/shared/core`)](docs/adr/0004-zod-free-browser-sdk.md)

## Deployment Target

- **GitHub Repository**: `peteclodi/bug-smasher` (private)
- **GCP / Firebase Project**: `bug-smasher-ce9fb` (`us-central1`)
- **GCS Artifacts Bucket**: `gs://bug-smasher-ce9fb-artifacts` (private, uniform access, 90-day retention)
- **CI/CD Auth**: Keyless GitHub Actions OIDC via Workload Identity Federation
