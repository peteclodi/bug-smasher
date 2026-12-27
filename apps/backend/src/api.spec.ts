import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  AppCapability,
  AppParadigm,
  ArtifactKind,
  ArtifactMimeType,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  CanvasContextKind,
  CaptureTargetKind,
  LogLevel,
  ReportSource,
  ReportType,
  UserRole,
  UserStatus,
  type BugComment,
  type BugReport,
  type IngestBugResponse,
  type ProjectWithKey,
  type UserRecord,
} from '@bug-smasher/shared';
import {
  AppError,
  AppErrorCode,
  AuthMode,
  createApp,
  FirebaseAuthVerifier,
  HybridLocalDevAuthVerifier,
  InMemoryBugRepository,
  loadConfig,
  LocalDevAuthVerifier,
  LocalFsArtifactStorage,
  RepositoryMode,
  sha256Hex,
  SnippetTarget,
  StorageMode,
} from './index.js';

// Valid 1x1 transparent PNG (67 bytes)
const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
);

// ELF executable magic header disguised as PNG
const FAKE_ELF_BYTES = Buffer.from([
  0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

interface AdminSession {
  cookieHeader: string;
  csrfToken: string;
}

function extractCookiePairs(setCookies: string[]): string {
  return setCookies
    .map((raw) => raw.split(';')[0]?.trim() ?? '')
    .filter((pair) => pair.length > 0)
    .join('; ');
}

async function loginWithToken(
  baseUrl: string,
  idToken: string,
): Promise<{
  status: number;
  body: Record<string, unknown>;
  session: AdminSession | null;
  rawSetCookies: string[];
}> {
  const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
  expect(csrfRes.status).toBe(200);
  const csrfData = (await csrfRes.json()) as { csrfToken: string };
  const preCookies = extractCookiePairs(csrfRes.headers.getSetCookie());

  const loginRes = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: preCookies,
      'X-CSRF-Token': csrfData.csrfToken,
    },
    body: JSON.stringify({ idToken }),
  });
  const body = (await loginRes.json()) as Record<string, unknown>;
  const rawSetCookies = loginRes.headers.getSetCookie();
  if (loginRes.status !== 201) {
    return { status: loginRes.status, body, session: null, rawSetCookies };
  }
  return {
    status: loginRes.status,
    body,
    session: {
      cookieHeader: extractCookiePairs(rawSetCookies),
      csrfToken: String(body['csrfToken'] ?? ''),
    },
    rawSetCookies,
  };
}

async function loginAsAdmin(baseUrl: string): Promise<{
  session: AdminSession;
  rawSetCookies: string[];
}> {
  const res = await loginWithToken(baseUrl, 'dev-admin:admin@bugsmasher.local');
  expect(res.status).toBe(201);
  return {
    session: res.session!,
    rawSetCookies: res.rawSetCookies,
  };
}

describe('Bug Smasher API — Security, BFF Auth, Ingest, Storage & Admin', () => {
  let tmpDir: string;
  let storage: LocalFsArtifactStorage;
  let repository: InMemoryBugRepository;
  let app: FastifyInstance;
  let baseUrl: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bug-smasher-api-test-'));
    const uploadSecret = crypto.randomBytes(32).toString('hex');
    const sessionSecret = crypto.randomBytes(32).toString('hex');

    repository = new InMemoryBugRepository();
    storage = new LocalFsArtifactStorage({
      sandboxDir: tmpDir,
      uploadTokenSecret: uploadSecret,
    });

    app = await createApp({
      repository,
      storage,
      authVerifier: new LocalDevAuthVerifier(),
      config: {
        sessionSecret,
        uploadTokenSecret: uploadSecret,
        publicBaseUrl: 'http://127.0.0.1:0',
        cookieSecure: false,
        adminAllowedOrigins: ['http://127.0.0.1:4200'],
        rateLimitMax: 200,
        rateLimitWindowMs: 60_000,
      },
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('fails closed in production when required secrets are missing and uses __Host- Secure cookies when HTTPS is enabled', async () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
      }),
    ).toThrow(/SESSION_SECRET/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        SESSION_SECRET: 'a'.repeat(32),
      }),
    ).toThrow(/UPLOAD_TOKEN_SECRET/);

    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      GCP_PROJECT_ID: 'bug-smasher-ce9fb',
      GCS_ARTIFACTS_BUCKET: 'bug-smasher-ce9fb-artifacts',
      ADMIN_EMAILS: 'pete.clodi@gmail.com',
      SESSION_SECRET: 'a'.repeat(64),
      UPLOAD_TOKEN_SECRET: 'b'.repeat(64),
    });
    expect(prodConfig.firestoreProjectId).toBe('bug-smasher-ce9fb');
    expect(prodConfig.gcsBucket).toBe('bug-smasher-ce9fb-artifacts');
    expect(prodConfig.publicBaseUrl).toBe('https://bug-smasher-ce9fb.web.app');
    expect(prodConfig.adminAllowedOrigins).toEqual([
      'https://bug-smasher-ce9fb.web.app',
      'https://bug-smasher-ce9fb.firebaseapp.com',
    ]);

    // Verify __Host-bs_session + Secure + HttpOnly + SameSite=Lax + Path=/ + no Domain when cookieSecure=true
    const secureApp = await createApp({
      repository: new InMemoryBugRepository(),
      storage,
      authVerifier: new LocalDevAuthVerifier(),
      config: {
        sessionSecret: crypto.randomBytes(32).toString('hex'),
        uploadTokenSecret: crypto.randomBytes(32).toString('hex'),
        publicBaseUrl: 'https://api.bugsmasher.dev',
        cookieSecure: true,
        rateLimitMax: 100,
        rateLimitWindowMs: 60_000,
      },
    });
    await secureApp.listen({ host: '127.0.0.1', port: 0 });
    const secureAddr = secureApp.server.address() as AddressInfo;
    const secureUrl = `http://127.0.0.1:${secureAddr.port}`;
    try {
      const { rawSetCookies } = await loginAsAdmin(secureUrl);
      const hostCookie = rawSetCookies.find((c) => c.startsWith('__Host-bs_session='));
      expect(hostCookie).toBeDefined();
      expect(hostCookie).toContain('Secure');
      expect(hostCookie).toContain('HttpOnly');
      expect(hostCookie).toContain('SameSite=Lax');
      expect(hostCookie).toContain('Path=/');
      expect(hostCookie).not.toContain('Domain=');

      // Verify Firebase Hosting CDN proxy compatibility where all cookies except `__session` are stripped
      const csrfRes = await fetch(`${secureUrl}/api/auth/csrf`);
      const csrfBody = (await csrfRes.json()) as { csrfToken: string };
      const preSessionOnly =
        csrfRes.headers
          .getSetCookie()
          .find((c) => c.startsWith('__session='))
          ?.split(';')[0] ?? '';
      expect(preSessionOnly).toContain('__session=csrf:');

      const hostingLoginRes = await fetch(`${secureUrl}/api/auth/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: preSessionOnly,
          'X-CSRF-Token': csrfBody.csrfToken,
        },
        body: JSON.stringify({ idToken: 'dev-admin:hosting@bugsmasher.local' }),
      });
      expect(hostingLoginRes.status).toBe(201);
      const hostingSessionOnly =
        hostingLoginRes.headers
          .getSetCookie()
          .find((c) => c.startsWith('__session='))
          ?.split(';')[0] ?? '';
      expect(hostingSessionOnly).toMatch(/^__session=[a-f0-9]+\./);

      const hostingMeRes = await fetch(`${secureUrl}/api/auth/me`, {
        headers: { Cookie: hostingSessionOnly },
      });
      expect(hostingMeRes.status).toBe(200);
    } finally {
      await secureApp.close();
    }
  });

  it('sets strict security headers including CSP (no unsafe-inline/eval), X-Frame-Options, nosniff, and Cache-Control: no-store', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);

    const csp = healthRes.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
    expect(healthRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(healthRes.headers.get('permissions-policy')).toContain('camera=()');

    const { session } = await loginAsAdmin(baseUrl);
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: session.cookieHeader },
    });
    expect(meRes.status).toBe(200);
    expect(meRes.headers.get('cache-control')).toBe('no-store');

    const projectsRes = await fetch(`${baseUrl}/api/v1/projects`, {
      headers: { Cookie: session.cookieHeader },
    });
    expect(projectsRes.status).toBe(200);
    expect(projectsRes.headers.get('cross-origin-resource-policy')).toBe('same-origin');

    const ingestCorpRes = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(ingestCorpRes.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  });

  it('rejects unauthenticated requests with 401 and invalid/missing CSRF with 403', async () => {
    const unauthMe = await fetch(`${baseUrl}/api/auth/me`);
    expect(unauthMe.status).toBe(401);

    const unauthProjects = await fetch(`${baseUrl}/api/v1/projects`);
    expect(unauthProjects.status).toBe(401);

    const unauthBugs = await fetch(`${baseUrl}/api/v1/bugs`);
    expect(unauthBugs.status).toBe(401);

    // Login without CSRF fails with 403
    const badLogin = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'dev-admin:admin@bugsmasher.local' }),
    });
    expect(badLogin.status).toBe(403);

    const { session, rawSetCookies } = await loginAsAdmin(baseUrl);
    const sessionCookie = rawSetCookies.find((c) => c.startsWith('bs_session='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(sessionCookie).toContain('Path=/');
    expect(sessionCookie).not.toContain('Domain=');

    // State-changing request without CSRF token rejected with 403
    const noCsrfProject = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
      },
      body: JSON.stringify({ name: 'No CSRF App', platform: BugPlatform.Web }),
    });
    expect(noCsrfProject.status).toBe(403);

    // State-changing request with wrong CSRF token rejected with 403
    const wrongCsrfProject = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': '0'.repeat(64),
      },
      body: JSON.stringify({ name: 'Wrong CSRF App', platform: BugPlatform.Web }),
    });
    expect(wrongCsrfProject.status).toBe(403);

    // Logout revokes session server-side
    const logoutRes = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'DELETE',
      headers: {
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogoutMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: session.cookieHeader },
    });
    expect(afterLogoutMe.status).toBe(401);
  });

  it('completes full 2-step ingest (PNG + logs + network + WASM) -> upload -> finalize -> admin inspect -> artifact download', async () => {
    const { session } = await loginAsAdmin(baseUrl);

    // Create project
    const createProjRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({
        name: 'Canvas Studio',
        platform: BugPlatform.Wasm,
        widgetConfig: {
          allowedOrigins: ['https://studio.example.com'],
        },
      }),
    });
    expect(createProjRes.status).toBe(201);
    const project = (await createProjRes.json()) as ProjectWithKey;
    expect(project.ingestKey.startsWith('bs_ing_')).toBe(true);

    // Verify snippet generation for all targets
    for (const target of Object.values(SnippetTarget)) {
      const snippetRes = await fetch(
        `${baseUrl}/api/v1/projects/${project.id}/snippet?target=${target}`,
        { headers: { Cookie: session.cookieHeader } },
      );
      expect(snippetRes.status).toBe(200);
      const snippet = (await snippetRes.json()) as { target: string; code: string };
      expect(snippet.target).toBe(target);
      expect(snippet.code).toContain(project.id);
    }

    // Step 1: Ingest bug with PNG + JSON artifact + PII-laden logs + WASM diagnostics
    const jsonBytes = Buffer.from(JSON.stringify({ sceneNodes: 42, fps: 12 }), 'utf8');
    const ingestRes = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': project.ingestKey,
        Origin: 'https://studio.example.com',
      },
      body: JSON.stringify({
        title: 'WASM renderer panics on brush resize',
        description: 'Triggered when resizing the brush over 1024px.',
        severity: BugSeverity.Critical,
        platform: BugPlatform.Wasm,
        environment: {
          platform: BugPlatform.Wasm,
          appVersion: '2.4.1',
          url: 'https://studio.example.com/board?token=supersecret&board=1',
          viewportWidth: 1920,
          viewportHeight: 1080,
        },
        captureTarget: {
          kind: CaptureTargetKind.CanvasObject,
          boundingBox: { x: 10, y: 20, width: 300, height: 200 },
          objects: [
            {
              id: 'brush-layer-1',
              kind: CaptureTargetKind.CanvasObject,
              label: 'Brush Layer',
              attributes: { token: 'secret-val', layer: 'foreground' },
            },
          ],
        },
        wasmDiagnostics: {
          modules: [
            {
              name: 'renderer_core.wasm',
              version: '2.4.1',
              memoryBytes: 134_217_728,
              memoryPages: 2048,
              lastPanicMessage: 'index out of bounds: the len is 64 but the index is 99',
              lastPanicLocation: 'src/brush.rs:214:9',
            },
          ],
          totalMemoryBytes: 134_217_728,
          panicCount: 1,
          capturedAt: new Date().toISOString(),
          customState: { activeTool: 'brush', api_key: 'should-redact' },
        },
        appLogs: [
          {
            timestamp: new Date().toISOString(),
            level: LogLevel.Error,
            source: 'console',
            message: 'Auth failed for user alice@example.com with Bearer tok_secret_123',
          },
        ],
        networkLogs: [
          {
            timestamp: new Date().toISOString(),
            method: 'POST',
            url: 'https://api.example.com/save?secret=abc123',
            status: 500,
            durationMs: 142,
            requestHeaders: {
              Authorization: 'Bearer secret_jwt_value',
              'Content-Type': 'application/json',
            },
          },
        ],
        artifacts: [
          {
            artifactId: 'art_png',
            kind: ArtifactKind.Screenshot,
            filename: 'screenshot.png',
            mimeType: ArtifactMimeType.Png,
            sizeBytes: VALID_PNG_BYTES.byteLength,
            sha256: sha256Hex(VALID_PNG_BYTES),
          },
          {
            artifactId: 'art_scene',
            kind: ArtifactKind.SceneGraph,
            filename: 'scene.json',
            mimeType: ArtifactMimeType.Json,
            sizeBytes: jsonBytes.byteLength,
            sha256: sha256Hex(jsonBytes),
          },
        ],
        tags: ['wasm', 'renderer'],
      }),
    });
    expect(ingestRes.status).toBe(201);
    expect(ingestRes.headers.get('access-control-allow-origin')).toBe('https://studio.example.com');
    const ingestData = (await ingestRes.json()) as IngestBugResponse;
    expect(ingestData.uploadGrants).toHaveLength(2);
    expect(ingestData.dashboardUrl).toBeDefined();
    expect(ingestData.dashboardUrl).toMatch(new RegExp(`/bugs/${ingestData.bugId}$`));

    // Step 2: Upload both artifacts via signed local upload URLs
    const pngGrant = ingestData.uploadGrants.find((g) => g.artifactId === 'art_png')!;
    const jsonGrant = ingestData.uploadGrants.find((g) => g.artifactId === 'art_scene')!;

    const pngPut = await fetch(pngGrant.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': ArtifactMimeType.Png },
      body: VALID_PNG_BYTES,
    });
    expect(pngPut.status).toBe(200);

    const jsonPut = await fetch(jsonGrant.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': ArtifactMimeType.Json },
      body: jsonBytes,
    });
    expect(jsonPut.status).toBe(200);

    // Step 3: Finalize bug
    const finalizeRes = await fetch(`${baseUrl}/api/v1/ingest/bugs/${ingestData.bugId}/finalize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': project.ingestKey,
      },
      body: JSON.stringify({
        bugId: ingestData.bugId,
        uploadedArtifactIds: ['art_png', 'art_scene'],
      }),
    });
    expect(finalizeRes.status).toBe(200);
    const finalizedBug = (await finalizeRes.json()) as BugReport;
    expect(finalizedBug.finalizedAt).toBeDefined();
    expect(finalizedBug.artifacts.every((a) => a.verified)).toBe(true);

    // Admin inspects bug + redacted telemetry
    const bugDetailRes = await fetch(`${baseUrl}/api/v1/bugs/${ingestData.bugId}`, {
      headers: { Cookie: session.cookieHeader },
    });
    expect(bugDetailRes.status).toBe(200);
    const bugDetail = (await bugDetailRes.json()) as BugReport;
    expect(bugDetail.environment.url).not.toContain('supersecret');
    expect(bugDetail.wasmDiagnostics?.customState?.['api_key']).toBe('[REDACTED]');

    const telemetryRes = await fetch(`${baseUrl}/api/v1/bugs/${ingestData.bugId}/telemetry`, {
      headers: { Cookie: session.cookieHeader },
    });
    expect(telemetryRes.status).toBe(200);
    const telemetry = (await telemetryRes.json()) as {
      appLogs: Array<{ message: string }>;
      networkLogs: Array<{ url: string; requestHeaders?: Record<string, string> }>;
    };
    expect(telemetry.appLogs[0]?.message).not.toContain('alice@example.com');
    expect(telemetry.appLogs[0]?.message).not.toContain('tok_secret_123');
    expect(telemetry.networkLogs[0]?.url).not.toContain('abc123');
    expect(telemetry.networkLogs[0]?.requestHeaders?.['Authorization']).toBe('[REDACTED]');

    // Admin downloads verified PNG artifact & verifies headers
    const downloadRes = await fetch(
      `${baseUrl}/api/v1/bugs/${ingestData.bugId}/artifacts/art_png`,
      { headers: { Cookie: session.cookieHeader } },
    );
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get('content-type')).toBe('image/png');
    expect(downloadRes.headers.get('content-disposition')).toBe(
      'attachment; filename="screenshot.png"',
    );
    expect(downloadRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(downloadRes.headers.get('cache-control')).toBe('no-store');
    const downloadedBytes = Buffer.from(await downloadRes.arrayBuffer());
    expect(downloadedBytes.equals(VALID_PNG_BYTES)).toBe(true);

    // Admin updates bug & posts comment
    const patchRes = await fetch(`${baseUrl}/api/v1/bugs/${ingestData.bugId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({ status: BugStatus.InProgress, assignee: 'pete' }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as BugReport;
    expect(patched.status).toBe(BugStatus.InProgress);
    expect(patched.assignee).toBe('pete');

    const commentRes = await fetch(`${baseUrl}/api/v1/bugs/${ingestData.bugId}/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({ body: 'Investigating brush bounds check.' }),
    });
    expect(commentRes.status).toBe(201);
    const comment = (await commentRes.json()) as BugComment;
    expect(comment.body).toBe('Investigating brush bounds check.');

    // Rotate ingest key -> old key fails with 401, new key succeeds
    const rotateRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/rotate-key`, {
      method: 'POST',
      headers: {
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
    });
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as ProjectWithKey;
    expect(rotated.ingestKey).not.toBe(project.ingestKey);

    const oldKeyRes = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': project.ingestKey,
      },
      body: JSON.stringify({
        title: 'Should fail',
        description: '',
        severity: BugSeverity.Low,
        platform: BugPlatform.Web,
        environment: { platform: BugPlatform.Web },
        artifacts: [],
      }),
    });
    expect(oldKeyRes.status).toBe(401);
  });

  it('rejects spoofed PNG containing ELF magic bytes on finalize and deletes the file from storage', async () => {
    const { session } = await loginAsAdmin(baseUrl);
    const projRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({ name: 'Magic Check App', platform: BugPlatform.Web }),
    });
    const project = (await projRes.json()) as ProjectWithKey;

    const ingestRes = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': project.ingestKey,
      },
      body: JSON.stringify({
        title: 'Spoofed screenshot upload',
        description: 'Testing ELF disguised as PNG',
        severity: BugSeverity.Medium,
        platform: BugPlatform.Web,
        environment: { platform: BugPlatform.Web },
        artifacts: [
          {
            artifactId: 'art_spoof',
            kind: ArtifactKind.Screenshot,
            filename: 'evil.png',
            mimeType: ArtifactMimeType.Png,
            sizeBytes: FAKE_ELF_BYTES.byteLength,
            sha256: sha256Hex(FAKE_ELF_BYTES),
          },
        ],
      }),
    });
    expect(ingestRes.status).toBe(201);
    const ingestData = (await ingestRes.json()) as IngestBugResponse;
    const grant = ingestData.uploadGrants[0]!;

    const putRes = await fetch(grant.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': ArtifactMimeType.Png },
      body: FAKE_ELF_BYTES,
    });
    expect(putRes.status).toBe(200);

    // File exists right before finalize
    expect(await storage.readFirstBytes(grant.gcsPath, 16)).not.toBeNull();

    // Finalize MUST reject and delete the spoofed file!
    const finalizeRes = await fetch(`${baseUrl}/api/v1/ingest/bugs/${ingestData.bugId}/finalize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': project.ingestKey,
      },
      body: JSON.stringify({
        bugId: ingestData.bugId,
        uploadedArtifactIds: ['art_spoof'],
      }),
    });
    expect(finalizeRes.status).toBe(400);

    // Confirm file was deleted from local storage
    expect(await storage.readObject(grant.gcsPath)).toBeNull();

    // Confirm unverified artifact download is rejected with 403
    const downloadRes = await fetch(
      `${baseUrl}/api/v1/bugs/${ingestData.bugId}/artifacts/art_spoof`,
      { headers: { Cookie: session.cookieHeader } },
    );
    expect(downloadRes.status).toBe(403);
  });

  it('rejects path traversal attempts in LocalFsArtifactStorage', async () => {
    expect(() => storage.resolveSafePath('../outside.txt')).toThrow(/traversal|Invalid/i);
    expect(() => storage.resolveSafePath('projects/../../etc/passwd')).toThrow(
      /traversal|Invalid/i,
    );
    expect(() => storage.resolveSafePath('projects/a\\..\\evil.png')).toThrow(/traversal|Invalid/i);
    expect(() => storage.resolveSafePath('/etc/passwd')).toThrow(/Invalid/i);
    expect(() => storage.resolveSafePath('projects/p1/bugs/b1/file\0.png')).toThrow(
      /traversal|Invalid/i,
    );

    await expect(
      storage.writeObject('../../escape.bin', new Uint8Array([1, 2, 3]), ArtifactMimeType.Png),
    ).rejects.toThrow();
  });

  it('rejects disallowed CORS origins and enforces rate limiting', async () => {
    // Disallowed origin on admin API
    const badAdminCors = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.attacker.example' },
    });
    expect(badAdminCors.status).toBe(403);
    expect(badAdminCors.headers.get('access-control-allow-origin')).toBeNull();

    // Disallowed origin on ingest endpoint
    const badIngestCors = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.attacker.example',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(badIngestCors.status).toBe(403);
    expect(badIngestCors.headers.get('access-control-allow-origin')).toBeNull();

    // Dedicated tightly rate-limited app instance on 127.0.0.1:0
    const limitedApp = await createApp({
      repository: new InMemoryBugRepository(),
      storage,
      authVerifier: new LocalDevAuthVerifier(),
      config: {
        sessionSecret: crypto.randomBytes(32).toString('hex'),
        uploadTokenSecret: crypto.randomBytes(32).toString('hex'),
        publicBaseUrl: 'http://127.0.0.1:0',
        cookieSecure: false,
        rateLimitMax: 3,
        rateLimitWindowMs: 60_000,
      },
    });
    await limitedApp.listen({ host: '127.0.0.1', port: 0 });
    const limitedAddr = limitedApp.server.address() as AddressInfo;
    const limitedUrl = `http://127.0.0.1:${limitedAddr.port}`;

    try {
      expect((await fetch(`${limitedUrl}/api/health`)).status).toBe(200);
      expect((await fetch(`${limitedUrl}/api/health`)).status).toBe(200);
      expect((await fetch(`${limitedUrl}/api/health`)).status).toBe(200);
      const throttled = await fetch(`${limitedUrl}/api/health`);
      expect(throttled.status).toBe(429);
    } finally {
      await limitedApp.close();
    }
  });

  it('serves /api/v1/self-widget-config with no-store and supports self-dogfooding ingest', async () => {
    const disabledRes = await fetch(`${baseUrl}/api/v1/self-widget-config`);
    expect(disabledRes.status).toBe(200);
    expect(disabledRes.headers.get('cache-control')).toBe('no-store');
    expect(await disabledRes.json()).toEqual({ enabled: false });

    const { session } = await loginAsAdmin(baseUrl);
    const projRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({
        name: 'Bug Smasher Admin',
        slug: 'bug-smasher-admin',
        platform: BugPlatform.Web,
      }),
    });
    const selfProject = (await projRes.json()) as ProjectWithKey;

    const selfApp = await createApp({
      repository,
      storage,
      authVerifier: new LocalDevAuthVerifier(),
      config: {
        sessionSecret: crypto.randomBytes(32).toString('hex'),
        uploadTokenSecret: crypto.randomBytes(32).toString('hex'),
        publicBaseUrl: 'http://127.0.0.1:0',
        cookieSecure: false,
        rateLimitMax: 100,
        rateLimitWindowMs: 60_000,
        selfWidgetProjectId: selfProject.id,
        selfWidgetIngestKey: selfProject.ingestKey,
      },
    });
    await selfApp.listen({ host: '127.0.0.1', port: 0 });
    const selfAddr = selfApp.server.address() as AddressInfo;
    const selfUrl = `http://127.0.0.1:${selfAddr.port}`;
    try {
      const cfgRes = await fetch(`${selfUrl}/api/v1/self-widget-config`);
      expect(cfgRes.status).toBe(200);
      expect(cfgRes.headers.get('cache-control')).toBe('no-store');
      const cfg = (await cfgRes.json()) as {
        enabled: boolean;
        endpoint: string;
        projectId: string;
        ingestKey: string;
      };
      expect(cfg.enabled).toBe(true);
      expect(cfg.endpoint).toBe(selfUrl);
      expect(cfg.projectId).toBe(selfProject.id);
      expect(cfg.ingestKey).toBe(selfProject.ingestKey);

      const ingestRes = await fetch(`${selfUrl}/api/v1/ingest/bugs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bug-Smasher-Key': cfg.ingestKey,
        },
        body: JSON.stringify({
          title: 'Self-reported mobile layout glitch',
          description: 'Testing dogfood widget ingest.',
          severity: BugSeverity.Low,
          platform: BugPlatform.Web,
          environment: { platform: BugPlatform.Web },
          artifacts: [],
        }),
      });
      expect(ingestRes.status).toBe(201);
    } finally {
      await selfApp.close();
    }
  });

  it('persists P1–P5 priority, hostProfile, computedStyles, and canvasContext and filters by priority', async () => {
    const { session } = await loginAsAdmin(baseUrl);
    const projRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({ name: 'Adaptive App', platform: BugPlatform.Web }),
    });
    const project = (await projRes.json()) as ProjectWithKey;

    const createRes = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': project.ingestKey,
      },
      body: JSON.stringify({
        title: 'Button misalignment on chart card',
        description: 'Testing P5 priority + computed CSS + canvasContext.',
        priority: BugPriority.P5,
        platform: BugPlatform.Web,
        environment: {
          platform: BugPlatform.Web,
          hostProfile: {
            platform: BugPlatform.Web,
            paradigm: AppParadigm.WebHybridDataApp,
            capabilities: [
              AppCapability.DomInspection,
              AppCapability.ComputedCss,
              AppCapability.Canvas2d,
              AppCapability.WasmRuntime,
            ],
            touchFriendly: false,
            summary: 'Web · DOM + CSS + 2D Canvas + WASM',
          },
        },
        captureTarget: {
          kind: CaptureTargetKind.DomElement,
          objects: [
            {
              id: 'dom:button#save',
              kind: CaptureTargetKind.DomElement,
              label: 'Save',
              selector: 'button#save',
              tagName: 'button',
              attributes: { id: 'save' },
              computedStyles: { display: 'inline-flex', padding: '8px 12px' },
              canvasContext: {
                contextType: CanvasContextKind.Canvas2d,
                width: 600,
                height: 300,
                hasObjectProvider: false,
              },
            },
          ],
        },
        artifacts: [],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as IngestBugResponse;

    const listP5 = await fetch(`${baseUrl}/api/v1/bugs?priority=p5`, {
      headers: { Cookie: session.cookieHeader },
    });
    expect(listP5.status).toBe(200);
    const p5Body = (await listP5.json()) as { bugs: BugReport[] };
    expect(p5Body.bugs).toHaveLength(1);
    expect(p5Body.bugs[0]?.priority).toBe(BugPriority.P5);
    expect(p5Body.bugs[0]?.severity).toBe(BugSeverity.Low);
    expect(p5Body.bugs[0]?.environment.hostProfile?.paradigm).toBe(AppParadigm.WebHybridDataApp);
    expect(p5Body.bugs[0]?.captureTarget?.objects[0]?.computedStyles?.['display']).toBe(
      'inline-flex',
    );
    expect(p5Body.bugs[0]?.captureTarget?.objects[0]?.canvasContext?.contextType).toBe(
      CanvasContextKind.Canvas2d,
    );

    const patchRes = await fetch(`${baseUrl}/api/v1/bugs/${created.bugId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({ priority: BugPriority.P1 }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as BugReport;
    expect(patched.priority).toBe(BugPriority.P1);
    expect(patched.severity).toBe(BugSeverity.Critical);
  });

  it('creates ad hoc Bug/Feature reports via POST /api/v1/bugs, enforces project access, and strips debug logs for Feature ingest', async () => {
    const { session } = await loginAsAdmin(baseUrl);
    const projRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({ name: 'Direct App Project', platform: BugPlatform.Web }),
    });
    const project = (await projRes.json()) as ProjectWithKey;

    // Ad hoc Feature report created directly in Admin App
    const sha = sha256Hex(VALID_PNG_BYTES);
    const createRes = await fetch(`${baseUrl}/api/v1/bugs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({
        projectId: project.id,
        reportType: ReportType.Feature,
        title: 'Export CSV from queue',
        description: 'Allow exporting filtered reports as CSV.',
        priority: BugPriority.P2,
        tags: ['export'],
        artifacts: [
          {
            artifactId: 'custom-att-1',
            kind: ArtifactKind.Custom,
            filename: 'mockup.png',
            mimeType: ArtifactMimeType.Png,
            sizeBytes: VALID_PNG_BYTES.byteLength,
            sha256: sha,
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as IngestBugResponse;
    expect(created.uploadGrants).toHaveLength(1);

    const uploadRes = await fetch(created.uploadGrants[0]!.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': ArtifactMimeType.Png },
      body: VALID_PNG_BYTES,
    });
    expect(uploadRes.status).toBe(200);

    const finalizeRes = await fetch(`${baseUrl}/api/v1/bugs/${created.bugId}/finalize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.cookieHeader,
        'X-CSRF-Token': session.csrfToken,
      },
      body: JSON.stringify({
        bugId: created.bugId,
        uploadedArtifactIds: ['custom-att-1'],
      }),
    });
    expect(finalizeRes.status).toBe(200);

    const detailRes = await fetch(`${baseUrl}/api/v1/bugs/${created.bugId}`, {
      headers: { Cookie: session.cookieHeader },
    });
    const detail = (await detailRes.json()) as BugReport;
    expect(detail.reportType).toBe(ReportType.Feature);
    expect(detail.reportSource).toBe(ReportSource.AdminApp);
    expect(detail.artifacts[0]?.verified).toBe(true);

    // Filter by reportType=feature & reportSource=admin_app
    const listRes = await fetch(
      `${baseUrl}/api/v1/bugs?reportType=feature&reportSource=admin_app`,
      { headers: { Cookie: session.cookieHeader } },
    );
    const listBody = (await listRes.json()) as { bugs: BugReport[] };
    expect(listBody.bugs.some((b) => b.id === created.bugId)).toBe(true);

    // Widget Feature ingest strips debug telemetry even if supplied by stale client
    const featIngestRes = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': project.ingestKey,
      },
      body: JSON.stringify({
        reportType: ReportType.Feature,
        title: 'Widget feature request',
        description: 'Should omit app/network logs.',
        priority: BugPriority.P4,
        platform: BugPlatform.Web,
        environment: { platform: BugPlatform.Web },
        appLogs: [
          {
            timestamp: '2026-12-26T00:00:00.000Z',
            level: LogLevel.Error,
            source: 'console',
            message: 'Should be stripped',
          },
        ],
        artifacts: [],
      }),
    });
    expect(featIngestRes.status).toBe(201);
    const featIngested = (await featIngestRes.json()) as IngestBugResponse;
    const featTelRes = await fetch(`${baseUrl}/api/v1/bugs/${featIngested.bugId}/telemetry`, {
      headers: { Cookie: session.cookieHeader },
    });
    const featTel = (await featTelRes.json()) as { appLogs: unknown[]; networkLogs: unknown[] };
    expect(featTel.appLogs).toEqual([]);
    expect(featTel.networkLogs).toEqual([]);
  });
});

describe('RBAC, Access Requests & Session Revocation', () => {
  let tmpDir: string;
  let storage: LocalFsArtifactStorage;
  let repository: InMemoryBugRepository;
  let app: FastifyInstance;
  let baseUrl: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bug-smasher-rbac-test-'));
    const uploadSecret = crypto.randomBytes(32).toString('hex');
    const sessionSecret = crypto.randomBytes(32).toString('hex');

    repository = new InMemoryBugRepository();
    storage = new LocalFsArtifactStorage({
      sandboxDir: tmpDir,
      uploadTokenSecret: uploadSecret,
    });

    app = await createApp({
      repository,
      storage,
      authVerifier: new LocalDevAuthVerifier(),
      config: {
        sessionSecret,
        uploadTokenSecret: uploadSecret,
        publicBaseUrl: 'http://127.0.0.1:0',
        cookieSecure: false,
        adminAllowedOrigins: ['http://127.0.0.1:4200'],
        rateLimitMax: 200,
        rateLimitWindowMs: 60_000,
      },
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('queues unknown user login as idempotent pending access request without setting session cookies', async () => {
    const first = await loginWithToken(baseUrl, 'dev-user:harry.clodi@gmail.com');
    expect(first.status).toBe(403);
    expect((first.body['error'] as { code: string }).code).toBe('ACCESS_REQUEST_PENDING');
    expect(first.rawSetCookies.some((c) => c.startsWith('bs_session='))).toBe(false);
    expect(first.rawSetCookies.some((c) => c.startsWith('__Host-bs_session='))).toBe(false);

    const second = await loginWithToken(baseUrl, 'dev-user:harry.clodi@gmail.com');
    expect(second.status).toBe(403);
    expect((second.body['error'] as { code: string }).code).toBe('ACCESS_REQUEST_PENDING');

    const { session: admin } = await loginAsAdmin(baseUrl);
    const listRes = await fetch(`${baseUrl}/api/v1/users?status=pending`, {
      headers: { Cookie: admin.cookieHeader },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { users: UserRecord[] };
    expect(listBody.users).toHaveLength(1);
    expect(listBody.users[0]?.email).toBe('harry.clodi@gmail.com');
    expect(listBody.users[0]?.status).toBe(UserStatus.Pending);
    expect(listBody.users[0]?.attemptCount).toBe(2);
  });

  it('approves pending user as project-scoped Triager and enforces role & project boundaries', async () => {
    const { session: admin } = await loginAsAdmin(baseUrl);

    const projARes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({ name: 'Scoped App A', platform: BugPlatform.Wasm }),
    });
    const projA = (await projARes.json()) as ProjectWithKey;

    const projBRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({ name: 'Restricted App B', platform: BugPlatform.Web }),
    });
    const projB = (await projBRes.json()) as ProjectWithKey;

    // Seed one bug in each project
    const ingestBug = async (key: string, title: string): Promise<string> => {
      const res = await fetch(`${baseUrl}/api/v1/ingest/bugs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bug-Smasher-Key': key,
        },
        body: JSON.stringify({
          title,
          description: 'desc',
          severity: BugSeverity.Medium,
          platform: BugPlatform.Web,
          environment: { platform: BugPlatform.Web },
          artifacts: [],
        }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as IngestBugResponse).bugId;
    };
    const bugA = await ingestBug(projA.ingestKey, 'Bug in A');
    const bugB = await ingestBug(projB.ingestKey, 'Bug in B');

    // Harry triggers access request
    const reqLogin = await loginWithToken(baseUrl, 'dev-user:harry.clodi@gmail.com');
    expect(reqLogin.status).toBe(403);

    const usersRes = await fetch(`${baseUrl}/api/v1/users?status=pending`, {
      headers: { Cookie: admin.cookieHeader },
    });
    const pending = ((await usersRes.json()) as { users: UserRecord[] }).users[0]!;

    // Approve Harry as Triager scoped only to projA
    const approveRes = await fetch(`${baseUrl}/api/v1/users/${pending.id}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        role: UserRole.Triager,
        projectIds: [projA.id],
      }),
    });
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as UserRecord;
    expect(approved.status).toBe(UserStatus.Active);
    expect(approved.role).toBe(UserRole.Triager);
    expect(approved.projectIds).toEqual([projA.id]);

    // Harry logs in successfully
    const harryLogin = await loginWithToken(baseUrl, 'dev-user:harry.clodi@gmail.com');
    expect(harryLogin.status).toBe(201);
    const harry = harryLogin.session!;

    // Scoped list only returns projA bug
    const bugsRes = await fetch(`${baseUrl}/api/v1/bugs`, {
      headers: { Cookie: harry.cookieHeader },
    });
    expect(bugsRes.status).toBe(200);
    const bugsList = (await bugsRes.json()) as { bugs: BugReport[] };
    expect(bugsList.bugs.map((b) => b.id)).toEqual([bugA]);

    // Can triage bug in projA
    const triageA = await fetch(`${baseUrl}/api/v1/bugs/${bugA}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: harry.cookieHeader,
        'X-CSRF-Token': harry.csrfToken,
      },
      body: JSON.stringify({ status: BugStatus.InProgress }),
    });
    expect(triageA.status).toBe(200);

    // Blocked (403) from bug in projB
    const getBugB = await fetch(`${baseUrl}/api/v1/bugs/${bugB}`, {
      headers: { Cookie: harry.cookieHeader },
    });
    expect(getBugB.status).toBe(403);

    // Blocked (403) from admin-only user management and project creation
    const usersDenied = await fetch(`${baseUrl}/api/v1/users`, {
      headers: { Cookie: harry.cookieHeader },
    });
    expect(usersDenied.status).toBe(403);

    const createProjDenied = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: harry.cookieHeader,
        'X-CSRF-Token': harry.csrfToken,
      },
      body: JSON.stringify({ name: 'Unauthorized App', platform: BugPlatform.Web }),
    });
    expect(createProjDenied.status).toBe(403);
  });

  it('pre-adds an invited user, binds uid on first login, and revokes live sessions on suspend', async () => {
    const { session: admin } = await loginAsAdmin(baseUrl);

    const preAddRes = await fetch(`${baseUrl}/api/v1/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({
        email: 'invited@example.com',
        displayName: 'Invited Viewer',
        role: UserRole.Viewer,
        projectIds: null,
      }),
    });
    expect(preAddRes.status).toBe(201);
    const invite = (await preAddRes.json()) as UserRecord;
    expect(invite.id.startsWith('invite_')).toBe(true);
    expect(invite.uid).toBeNull();

    // First login binds uid and replaces invite_* doc
    const invitedLogin = await loginWithToken(baseUrl, 'dev-user:invited@example.com');
    expect(invitedLogin.status).toBe(201);
    const invited = invitedLogin.session!;

    const allUsersRes = await fetch(`${baseUrl}/api/v1/users`, {
      headers: { Cookie: admin.cookieHeader },
    });
    const allUsers = ((await allUsersRes.json()) as { users: UserRecord[] }).users;
    const bound = allUsers.find((u) => u.email === 'invited@example.com');
    expect(bound).toBeDefined();
    expect(bound!.id.startsWith('invite_')).toBe(false);
    expect(bound!.uid).toBe(bound!.id);

    // Confirm live session works before suspend
    const meBefore = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: invited.cookieHeader },
    });
    expect(meBefore.status).toBe(200);

    // Suspend user -> live session immediately gets 401 and re-login gets 403
    const suspendRes = await fetch(`${baseUrl}/api/v1/users/${bound!.id}/suspend`, {
      method: 'POST',
      headers: {
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
    });
    expect(suspendRes.status).toBe(200);

    const meAfter = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: invited.cookieHeader },
    });
    expect(meAfter.status).toBe(401);

    const relogin = await loginWithToken(baseUrl, 'dev-user:invited@example.com');
    expect(relogin.status).toBe(403);
  });

  it('prevents demoting, suspending, or rejecting the last remaining active Admin (409 Conflict)', async () => {
    const { session: admin } = await loginAsAdmin(baseUrl);
    const listRes = await fetch(`${baseUrl}/api/v1/users`, {
      headers: { Cookie: admin.cookieHeader },
    });
    const users = ((await listRes.json()) as { users: UserRecord[] }).users;
    expect(users).toHaveLength(1);
    const soleAdmin = users[0]!;

    const demoteRes = await fetch(`${baseUrl}/api/v1/users/${soleAdmin.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: JSON.stringify({ role: UserRole.Triager }),
    });
    expect(demoteRes.status).toBe(409);

    const suspendRes = await fetch(`${baseUrl}/api/v1/users/${soleAdmin.id}/suspend`, {
      method: 'POST',
      headers: {
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
    });
    expect(suspendRes.status).toBe(409);

    const rejectRes = await fetch(`${baseUrl}/api/v1/users/${soleAdmin.id}/reject`, {
      method: 'POST',
      headers: {
        Cookie: admin.cookieHeader,
        'X-CSRF-Token': admin.csrfToken,
      },
    });
    expect(rejectRes.status).toBe(409);
  });
});

describe('FirebaseAuthVerifier error diagnostics & RBAC', () => {
  it('flags allow-listed admin email with isBootstrapAdmin=true and non-listed email with isBootstrapAdmin=false', async () => {
    const verifier = new FirebaseAuthVerifier({
      adminEmails: ['pete.clodi@gmail.com'],
      verifyTokenFn: async (token) =>
        ({
          uid: token === 'admin-tok' ? 'uid_admin' : 'uid_user',
          email: token === 'admin-tok' ? 'pete.clodi@gmail.com' : 'guest@example.com',
          name: 'Test User',
        }) as never,
    });

    const admin = await verifier.verifyIdToken('admin-tok');
    expect(admin.isBootstrapAdmin).toBe(true);
    expect(admin.email).toBe('pete.clodi@gmail.com');

    const guest = await verifier.verifyIdToken('guest-tok');
    expect(guest.isBootstrapAdmin).toBe(false);
    expect(guest.email).toBe('guest@example.com');
  });

  it('maps backend IAM permission failure to 503 and revoked/expired tokens to 401 with safe logs', async () => {
    const makeError = (code: string, message: string): Error =>
      Object.assign(new Error(message), { code });

    const warnings: string[] = [];
    const verifier = new FirebaseAuthVerifier({
      adminEmails: ['pete.clodi@gmail.com'],
      logWarn: (msg) => warnings.push(msg),
      verifyTokenFn: async (token) => {
        if (token === 'iam-fail') {
          throw makeError('auth/insufficient-permission', 'Missing firebaseauth.viewer');
        }
        if (token === 'revoked') {
          throw makeError('auth/id-token-revoked', 'Token revoked');
        }
        if (token === 'expired') {
          throw makeError('auth/id-token-expired', 'Token expired');
        }
        throw makeError('auth/argument-error', 'Bad token');
      },
    });

    await expect(verifier.verifyIdToken('iam-fail')).rejects.toMatchObject({
      statusCode: 503,
      message: 'Authentication backend is temporarily unavailable or misconfigured',
    } satisfies Partial<AppError>);

    await expect(verifier.verifyIdToken('revoked')).rejects.toMatchObject({
      statusCode: 401,
      message: 'Identity token has been revoked',
    } satisfies Partial<AppError>);

    await expect(verifier.verifyIdToken('expired')).rejects.toMatchObject({
      statusCode: 401,
      message: 'Identity token has expired',
    } satisfies Partial<AppError>);

    await expect(verifier.verifyIdToken('bad')).rejects.toMatchObject({
      statusCode: 401,
      message: 'Invalid or expired identity token',
    } satisfies Partial<AppError>);

    expect(warnings.some((w) => w.includes('auth/insufficient-permission'))).toBe(true);
    expect(warnings.every((w) => !w.includes('iam-fail'))).toBe(true);
  });

  it('forces firebaseCheckRevoked=true in production and defaults false in non-production', () => {
    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      SESSION_SECRET: 'a'.repeat(32),
      UPLOAD_TOKEN_SECRET: 'b'.repeat(32),
      FIREBASE_CHECK_REVOKED: 'false',
    });
    expect(prodConfig.firebaseCheckRevoked).toBe(true);

    const devConfigDefault = loadConfig({
      NODE_ENV: 'test',
    });
    expect(devConfigDefault.firebaseCheckRevoked).toBe(false);

    const devConfigExplicit = loadConfig({
      NODE_ENV: 'test',
      FIREBASE_CHECK_REVOKED: 'true',
    });
    expect(devConfigExplicit.firebaseCheckRevoked).toBe(true);
  });

  it('passes checkRevoked=false in local dev and enforces adminEmails when configured', async () => {
    const makeDecodedToken = (uid: string, email: string, name?: string): DecodedIdToken => ({
      aud: 'bug-smasher-ce9fb',
      auth_time: 1_700_000_000,
      exp: 1_900_000_000,
      firebase: {
        identities: {},
        sign_in_provider: 'google.com',
      },
      iat: 1_700_000_000,
      iss: 'https://securetoken.google.com/bug-smasher-ce9fb',
      sub: uid,
      uid,
      email,
      ...(name ? { name } : {}),
    });

    const observedCheckRevoked: boolean[] = [];
    const allowLocal = new FirebaseAuthVerifier({
      adminEmails: [],
      checkRevoked: false,
      allowUnlistedLocalDevAdmin: true,
      verifyTokenFn: async (_token, checkRevoked) => {
        observedCheckRevoked.push(checkRevoked);
        return makeDecodedToken('local-sso-uid', 'developer@example.com', 'Local Developer');
      },
    });

    const devUser = await allowLocal.verifyIdToken('jwt-token');
    expect(observedCheckRevoked).toEqual([false]);
    expect(devUser.email).toBe('developer@example.com');
    expect(devUser.isBootstrapAdmin).toBe(true);

    const strictList = new FirebaseAuthVerifier({
      adminEmails: ['pete.clodi@gmail.com'],
      checkRevoked: false,
      allowUnlistedLocalDevAdmin: true,
      logWarn: () => undefined,
      verifyTokenFn: async () => makeDecodedToken('other-uid', 'not-admin@example.com'),
    });

    const nonBootstrap = await strictList.verifyIdToken('jwt-token');
    expect(nonBootstrap.email).toBe('not-admin@example.com');
    expect(nonBootstrap.isBootstrapAdmin).toBe(false);
  });

  it('routes dev-admin tokens to LocalDevAuthVerifier and JWT tokens to FirebaseAuthVerifier', async () => {
    const calls: string[] = [];
    const hybrid = new HybridLocalDevAuthVerifier({
      localDev: new LocalDevAuthVerifier(),
      firebase: new FirebaseAuthVerifier({
        adminEmails: ['pete.clodi@gmail.com'],
        checkRevoked: false,
        verifyTokenFn: async (token) => {
          calls.push(`firebase:${token}`);
          return {
            aud: 'bug-smasher-ce9fb',
            auth_time: 1_700_000_000,
            exp: 1_900_000_000,
            firebase: {
              identities: {},
              sign_in_provider: 'google.com',
            },
            iat: 1_700_000_000,
            iss: 'https://securetoken.google.com/bug-smasher-ce9fb',
            sub: 'fb-uid',
            uid: 'fb-uid',
            email: 'pete.clodi@gmail.com',
            name: 'Pete',
          };
        },
      }),
    });

    const devUser = await hybrid.verifyIdToken('dev-admin:local@bugsmasher.dev');
    expect(devUser.email).toBe('local@bugsmasher.dev');
    expect(calls).toEqual([]);

    const fbUser = await hybrid.verifyIdToken('eyJhbGciOiJSUzI1NiJ9.payload.sig');
    expect(fbUser.email).toBe('pete.clodi@gmail.com');
    expect(calls).toEqual(['firebase:eyJhbGciOiJSUzI1NiJ9.payload.sig']);
  });
});

describe('Local HTTPS / TLS Configuration', () => {
  it('throws if only one of TLS_CERT_PATH or TLS_KEY_PATH is provided', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        TLS_CERT_PATH: '/tmp/cert.pem',
      }),
    ).toThrow(/TLS_CERT_PATH.*TLS_KEY_PATH/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        TLS_KEY_PATH: '/tmp/key.pem',
      }),
    ).toThrow(/TLS_CERT_PATH.*TLS_KEY_PATH/);
  });

  it('enables secure cookies, https baseUrl, and https dev origins when TLS paths are set', () => {
    const cfg = loadConfig({
      NODE_ENV: 'development',
      PORT: '8443',
      TLS_CERT_PATH: '/tmp/cert.pem',
      TLS_KEY_PATH: '/tmp/key.pem',
    });
    expect(cfg.cookieSecure).toBe(true);
    expect(cfg.publicBaseUrl).toBe('https://127.0.0.1:8443');
    expect(cfg.adminAllowedOrigins).toContain('https://127.0.0.1:4300');
    expect(cfg.adminAllowedOrigins).toContain('https://localhost:4300');
  });

  it('serves GET /api/health over HTTPS when configured with a TLS certificate and key', async () => {
    const tlsTmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bug-smasher-tls-test-'));
    const certPath = path.join(tlsTmpDir, 'localhost.pem');
    const keyPath = path.join(tlsTmpDir, 'localhost-key.pem');
    let tlsApp: FastifyInstance | undefined;

    try {
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-keyout',
          keyPath,
          '-out',
          certPath,
          '-days',
          '1',
          '-subj',
          '/CN=127.0.0.1',
        ],
        { stdio: 'ignore' },
      );

      tlsApp = await createApp({
        repository: new InMemoryBugRepository(),
        storage: new LocalFsArtifactStorage({
          sandboxDir: tlsTmpDir,
          uploadTokenSecret: crypto.randomBytes(32).toString('hex'),
        }),
        authVerifier: new LocalDevAuthVerifier(),
        config: {
          host: '127.0.0.1',
          port: 0,
          publicBaseUrl: 'https://127.0.0.1:0',
          cookieSecure: true,
          tlsCertPath: certPath,
          tlsKeyPath: keyPath,
          sessionSecret: crypto.randomBytes(32).toString('hex'),
          uploadTokenSecret: crypto.randomBytes(32).toString('hex'),
        },
      });

      await tlsApp.listen({ host: '127.0.0.1', port: 0 });
      const addr = tlsApp.server.address() as AddressInfo;

      const response = await new Promise<{ statusCode: number; body: string }>(
        (resolve, reject) => {
          const req = https.request(
            {
              hostname: '127.0.0.1',
              port: addr.port,
              path: '/api/health',
              method: 'GET',
              rejectUnauthorized: false,
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('data', (chunk: Buffer) => chunks.push(chunk));
              res.on('end', () => {
                resolve({
                  statusCode: res.statusCode ?? 0,
                  body: Buffer.concat(chunks).toString('utf8'),
                });
              });
            },
          );
          req.on('error', reject);
          req.end();
        },
      );

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toMatchObject({ status: 'ok' });
    } finally {
      if (tlsApp) {
        await tlsApp.close();
      }
      await fs.rm(tlsTmpDir, { recursive: true, force: true });
    }
  });
});

describe('Dev Client Log Sink (/api/v1/dev/client-logs)', () => {
  it('accepts, PII-redacts, and writes NDJSON in dev mode and returns 404 in production', async () => {
    const logDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bs-dev-logs-'));
    const logFile = path.join(logDir, 'dashboard.jsonl');
    let devApp: Awaited<ReturnType<typeof createApp>> | undefined;
    let prodApp: Awaited<ReturnType<typeof createApp>> | undefined;

    try {
      devApp = await createApp({
        config: {
          nodeEnv: 'development',
          isProduction: false,
          authMode: AuthMode.LocalDev,
          repositoryMode: RepositoryMode.InMemory,
          storageMode: StorageMode.LocalFs,
          localStorageDir: path.join(logDir, 'artifacts'),
          adminAllowedOrigins: ['http://127.0.0.1:4300'],
          sessionSecret: 'test-dev-log-session-secret-0123456789abcdef',
          uploadTokenSecret: 'test-dev-log-upload-secret-0123456789abcdef',
          cookieSecure: false,
        },
        devClientLogFilePath: logFile,
      });

      const devRes = await devApp.inject({
        method: 'POST',
        url: '/api/v1/dev/client-logs',
        payload: {
          entries: [
            {
              timestamp: '2026-12-26T09:00:00.000Z',
              level: LogLevel.Error,
              source: 'auth',
              message: 'Failed for alice@example.com with Bearer super_secret_token_999',
              url: 'http://127.0.0.1:4300/login?token=abc123',
            },
          ],
        },
      });
      expect(devRes.statusCode).toBe(202);
      expect(JSON.parse(devRes.body)).toEqual({ accepted: 1 });

      const written = (await fs.readFile(logFile, 'utf8')).trim();
      const parsed = JSON.parse(written) as { message: string; url?: string; source: string };
      expect(parsed.source).toBe('auth');
      expect(parsed.message).not.toContain('alice@example.com');
      expect(parsed.message).not.toContain('super_secret_token_999');
      expect(parsed.message).toContain('[REDACTED]');
      expect(parsed.url).not.toContain('abc123');

      prodApp = await createApp({
        config: {
          nodeEnv: 'production',
          isProduction: true,
          authMode: AuthMode.LocalDev,
          repositoryMode: RepositoryMode.InMemory,
          storageMode: StorageMode.LocalFs,
          localStorageDir: path.join(logDir, 'prod-artifacts'),
          adminAllowedOrigins: ['https://bug-smasher-ce9fb.web.app'],
          sessionSecret: 'test-prod-log-session-secret-0123456789abcdef',
          uploadTokenSecret: 'test-prod-log-upload-secret-0123456789abcdef',
          cookieSecure: true,
        },
        devClientLogFilePath: logFile,
      });

      const prodRes = await prodApp.inject({
        method: 'POST',
        url: '/api/v1/dev/client-logs',
        payload: {
          entries: [
            {
              timestamp: '2026-12-26T09:00:00.000Z',
              level: LogLevel.Info,
              source: 'auth',
              message: 'Should be rejected in production',
            },
          ],
        },
      });
      expect(prodRes.statusCode).toBe(404);
    } finally {
      await devApp?.close();
      await prodApp?.close();
      await fs.rm(logDir, { recursive: true, force: true });
    }
  });

  it('rejects unexpected extra properties on strict request schemas with 400 (AUD-012)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bs-strict-'));
    let app: Awaited<ReturnType<typeof createApp>> | undefined;
    try {
      app = await createApp({
        config: {
          sessionSecret: 'test-strict-session-secret-0123456789abcdef',
          uploadTokenSecret: 'test-strict-upload-secret-0123456789abcdef',
          adminAllowedOrigins: ['http://127.0.0.1:4300'],
          cookieSecure: false,
          localStorageDir: tmpDir,
        },
        authVerifier: new LocalDevAuthVerifier(),
      });

      const csrfRes = await app.inject({ method: 'GET', url: '/api/auth/csrf' });
      const csrfBody = JSON.parse(csrfRes.body) as { csrfToken: string };
      const csrfCookie = csrfRes.cookies.find((c) => c.name.includes('csrf'));
      const sessionRes = await app.inject({
        method: 'POST',
        url: '/api/auth/session',
        headers: {
          'x-csrf-token': csrfBody.csrfToken,
          cookie: `${csrfCookie?.name}=${csrfCookie?.value}`,
        },
        payload: {
          idToken: 'dev-admin:ops@example.com',
          unexpectedExtraField: 'should-be-rejected',
        },
      });
      expect(sessionRes.statusCode).toBe(400);

      const devLogsRes = await app.inject({
        method: 'POST',
        url: '/api/v1/dev/client-logs',
        payload: {
          entries: [
            {
              timestamp: '2026-12-27T10:00:00.000Z',
              level: LogLevel.Info,
              source: 'ui',
              message: 'hello',
            },
          ],
          sneakyKey: true,
        },
      });
      expect(devLogsRes.statusCode).toBe(400);
    } finally {
      await app?.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces REQUIRE_ADMIN_MFA only when enabled and accepts sign_in_second_factor or amr claims (AUD-013)', async () => {
    const baseToken = {
      uid: 'uid_admin_1',
      email: 'admin@example.com',
      name: 'Admin One',
      admin: true,
      firebase: {
        identities: {},
        sign_in_provider: 'google.com',
      },
    } as unknown as Parameters<
      NonNullable<ConstructorParameters<typeof FirebaseAuthVerifier>[0]>['verifyTokenFn'] extends
        ((token: string, checkRevoked: boolean) => Promise<infer T>) | undefined
        ? (v: T) => void
        : never
    >[0];

    const verifierDefault = new FirebaseAuthVerifier({
      adminEmails: ['admin@example.com'],
      verifyTokenFn: async () => baseToken,
    });
    await expect(verifierDefault.verifyIdToken('tok')).resolves.toMatchObject({
      email: 'admin@example.com',
      isBootstrapAdmin: true,
    });

    const verifierMfaNoClaim = new FirebaseAuthVerifier({
      adminEmails: ['admin@example.com'],
      requireAdminMfa: true,
      verifyTokenFn: async () => baseToken,
    });
    await expect(verifierMfaNoClaim.verifyIdToken('tok')).rejects.toMatchObject({
      statusCode: 403,
      code: AppErrorCode.Forbidden,
    });

    const verifierMfaSecondFactor = new FirebaseAuthVerifier({
      adminEmails: ['admin@example.com'],
      requireAdminMfa: true,
      verifyTokenFn: async () =>
        ({
          ...baseToken,
          firebase: {
            identities: {},
            sign_in_provider: 'google.com',
            sign_in_second_factor: 'totp',
          },
        }) as typeof baseToken,
    });
    await expect(verifierMfaSecondFactor.verifyIdToken('tok')).resolves.toMatchObject({
      email: 'admin@example.com',
      isBootstrapAdmin: true,
    });

    const verifierMfaAmr = new FirebaseAuthVerifier({
      adminEmails: ['admin@example.com'],
      requireAdminMfa: true,
      verifyTokenFn: async () =>
        ({
          ...baseToken,
          amr: ['pwd', 'totp'],
        }) as typeof baseToken,
    });
    await expect(verifierMfaAmr.verifyIdToken('tok')).resolves.toMatchObject({
      email: 'admin@example.com',
      isBootstrapAdmin: true,
    });
  });

  it('invokes ArtifactScannerPort before flipping artifact.verified=true and deletes rejected uploads (AUD-013)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bs-av-'));
    const repo = new InMemoryBugRepository();
    const storage = new LocalFsArtifactStorage({
      sandboxDir: tmpDir,
      uploadTokenSecret: 'test-av-upload-secret-0123456789abcdef',
    });
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52,
    ]);
    const sha256 = crypto.createHash('sha256').update(pngBytes).digest('hex');

    let scanCalls = 0;
    let verdictSafe = true;
    const scanner = {
      async scan() {
        scanCalls += 1;
        return verdictSafe
          ? { safe: true, engine: 'test-clamav' }
          : { safe: false, engine: 'test-clamav', reason: 'Eicar-Test-Signature' };
      },
    };

    let app: Awaited<ReturnType<typeof createApp>> | undefined;
    try {
      app = await createApp({
        repository: repo,
        storage,
        artifactScanner: scanner,
        authVerifier: new LocalDevAuthVerifier(),
        config: {
          sessionSecret: 'test-av-session-secret-0123456789abcdef',
          uploadTokenSecret: 'test-av-upload-secret-0123456789abcdef',
          publicBaseUrl: 'http://127.0.0.1:0',
          adminAllowedOrigins: ['http://127.0.0.1:4300'],
          cookieSecure: false,
          localStorageDir: tmpDir,
        },
      });
      await app.listen({ host: '127.0.0.1', port: 0 });
      const addr = app.server.address() as AddressInfo;
      const url = `http://127.0.0.1:${addr.port}`;

      const admin = await loginWithToken(url, 'dev-admin:secops@example.com');
      expect(admin.status).toBe(201);
      const adminSession = admin.session!;
      const projectRes = await fetch(`${url}/api/v1/projects`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: adminSession.cookieHeader,
          'X-CSRF-Token': adminSession.csrfToken,
        },
        body: JSON.stringify({
          name: 'AV Test Project',
          platform: BugPlatform.Web,
          widgetConfig: { allowedOrigins: ['http://127.0.0.1:4300'] },
        }),
      });
      expect(projectRes.status).toBe(201);
      const project = (await projectRes.json()) as { id: string; ingestKey: string };

      const createAndUpload = async () => {
        const ingestRes = await fetch(`${url}/api/v1/ingest/bugs`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Bug-Smasher-Key': project.ingestKey,
          },
          body: JSON.stringify({
            title: 'AV scan test',
            description: 'Checking scanner seam',
            priority: BugPriority.P3,
            platform: BugPlatform.Web,
            environment: { platform: BugPlatform.Web },
            artifacts: [
              {
                artifactId: 'shot-1',
                kind: ArtifactKind.Screenshot,
                filename: 'shot.png',
                mimeType: ArtifactMimeType.Png,
                sizeBytes: pngBytes.byteLength,
                sha256,
              },
            ],
          }),
        });
        expect(ingestRes.status).toBe(201);
        const ingest = (await ingestRes.json()) as {
          bugId: string;
          uploadGrants: Array<{ uploadUrl: string; gcsPath: string }>;
        };
        const uploadRes = await fetch(ingest.uploadGrants[0]!.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': ArtifactMimeType.Png },
          body: pngBytes,
        });
        expect(uploadRes.status).toBe(200);
        return ingest;
      };

      // Clean verdict succeeds and verifies artifact
      verdictSafe = true;
      const cleanIngest = await createAndUpload();
      const cleanFinalize = await fetch(`${url}/api/v1/ingest/bugs/${cleanIngest.bugId}/finalize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bug-Smasher-Key': project.ingestKey,
        },
        body: JSON.stringify({
          bugId: cleanIngest.bugId,
          uploadedArtifactIds: ['shot-1'],
        }),
      });
      expect(cleanFinalize.status).toBe(200);
      const cleanBug = (await cleanFinalize.json()) as {
        artifacts: Array<{ artifactId: string; verified: boolean }>;
      };
      expect(cleanBug.artifacts[0]?.verified).toBe(true);
      expect(scanCalls).toBe(1);

      // Unsafe verdict deletes object, audits rejection, and returns 400
      verdictSafe = false;
      const infectedIngest = await createAndUpload();
      const infectedFinalize = await fetch(
        `${url}/api/v1/ingest/bugs/${infectedIngest.bugId}/finalize`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Bug-Smasher-Key': project.ingestKey,
          },
          body: JSON.stringify({
            bugId: infectedIngest.bugId,
            uploadedArtifactIds: ['shot-1'],
          }),
        },
      );
      expect(infectedFinalize.status).toBe(400);
      expect(scanCalls).toBe(2);
      expect(await storage.readObject(infectedIngest.uploadGrants[0]!.gcsPath)).toBeNull();
      const auditLogs = await repo.listAuditLogs(project.id, 50);
      expect(auditLogs.some((entry) => entry.action === 'artifact.malware_scan_rejected')).toBe(
        true,
      );
    } finally {
      await app?.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
