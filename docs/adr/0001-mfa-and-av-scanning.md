# ADR 0001: Phased Admin MFA Enforcement and Artifact Malware Scanning

- **Status:** Accepted
- **Date:** 2026-12-27
- **Tracking:** `AUD-013` (`docs/reports/PERSONA_AUDIT.md`)

## Context

`apps/backend/src/security/cookies-and-csrf.ts` tracked two defense-in-depth `TODO(security)` controls:

1. Enforcing Multi-Factor Authentication (MFA / WebAuthn / TOTP) on admin sessions via Firebase Auth claims.
2. Scanning uploaded bug artifacts (screenshots, logs, minidumps, gzip payloads) for malware before flipping `artifact.verified = true`.

Enabling MFA unconditionally in production mid-deploy would immediately lock out existing admin operators whose Firebase Identity Platform tenant does not yet require a second factor. Similarly, standing up a ClamAV Cloud Run sidecar or external Web Risk integration requires separate infra provisioning and latency budgeting beyond this audit wave.

## Decision

Introduce **both controls behind explicit, testable seams** without breaking live operator sessions or upload availability:

### 1. Opt-in Admin MFA Gate (`REQUIRE_ADMIN_MFA`)

- Added `REQUIRE_ADMIN_MFA` (`requireAdminMfa: boolean`, default `false`) to `ApiConfig` in `apps/backend/src/infrastructure/config.ts`.
- Wired `requireAdminMfa` into `FirebaseAuthVerifier` (`apps/backend/src/infrastructure/auth-verifier.ts`).
- When `requireAdminMfa === true` and the verified token resolves to an admin identity (`decoded.admin === true`, allowlisted `ADMIN_EMAILS`, or local bootstrap admin), `FirebaseAuthVerifier.verifyIdToken()` verifies that **either**:
  - `decoded.firebase?.sign_in_second_factor` is a non-empty string, **or**
  - `decoded.amr` includes a recognized second-factor authentication method (`mfa`, `totp`, `sms`, `hwk`, `swk`, `otp`, `webauthn`).
- Missing second-factor claims fail closed with HTTP `403 FORBIDDEN`.
- Rollout procedure:
  1. Enable TOTP/WebAuthn MFA in Firebase Identity Platform for the `bug-smasher-ce9fb` project.
  2. Enroll all operators listed in `ADMIN_EMAILS` and verify second-factor sign-in.
  3. Set `REQUIRE_ADMIN_MFA=true` on Cloud Run (`bug-smasher-api`).

### 2. Pluggable Artifact Scanner Port (`ArtifactScannerPort`)

- Added `ArtifactScannerPort` and `ArtifactScanResult` (`{ safe: boolean; reason?: string; engine?: string }`) to `apps/backend/src/domain/ports.ts`.
- In `BugService.finalizeBug()` (`apps/backend/src/application/bug-service.ts`), after magic-byte validation passes and **before** flipping `artifact.verified = true`, `BugService` invokes `artifactScanner.scan(context)` when configured.
- Any scan verdict with `safe: false` immediately deletes the uploaded object from storage, records an `artifact.malware_scan_rejected` audit entry, and rejects finalization with HTTP `400 BAD_REQUEST`.
- When no scanner adapter is wired (current default), upload verification relies on existing defense-in-depth gates: magic-byte signature validation (`validateMagicBytes`), strict MIME allowlist, PE/ELF/Mach-O executable rejection, size caps, random server-controlled object keys, and `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` download headers.

## Consequences & Residual Risks

- **Positive:** Both controls are unit-tested end-to-end, fail closed when active, and require zero breaking changes to activate later.
- **Residual Risk (until rollout completes):**
  - While `REQUIRE_ADMIN_MFA=false`, compromised primary Google/Firebase credentials allow admin session creation; mitigated by Firebase token revocation checks (`FIREBASE_CHECK_REVOKED=true` in production), allowlisted `ADMIN_EMAILS`, short-lived HMAC-signed `HttpOnly`/`Secure`/`SameSite=Lax` cookies, and CSRF synchronizer tokens.
  - While no `ArtifactScannerPort` adapter is attached, polyglot/malicious payloads matching valid PNG/JPEG/WebP/Gzip/MDMP/JSON/text headers are not AV-scanned; mitigated by strict magic-byte validation, no inline rendering of untrusted binary artifacts, `nosniff`, and isolated GCS storage outside executable paths.
- **Follow-Up:** Provision a ClamAV Cloud Run sidecar (or Google Cloud Web Risk / VirusTotal hash adapter) implementing `ArtifactScannerPort`, pass it via `CreateAppOptions.artifactScanner`, and flip `REQUIRE_ADMIN_MFA=true` once all admin accounts enroll MFA.
