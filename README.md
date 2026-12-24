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

## Deployment Target

- **GitHub Repository**: `peteclodi/bug-smasher` (private)
- **GCP / Firebase Project**: `bug-smasher-ce9fb` (`us-central1`)
- **GCS Artifacts Bucket**: `gs://bug-smasher-ce9fb-artifacts` (private, uniform access, 90-day retention)
- **CI/CD Auth**: Keyless GitHub Actions OIDC via Workload Identity Federation
