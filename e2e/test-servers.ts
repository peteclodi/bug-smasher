import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { BugPlatform, CommentAuthorType, type ProjectWithKey } from '@bug-smasher/shared';
import {
  BugService,
  createApp,
  InMemoryBugRepository,
  LocalDevAuthVerifier,
  LocalFsArtifactStorage,
} from '../apps/backend/src/index.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '..');
const LOOPBACK_HOST = '127.0.0.1';

const ADMIN_DIST_DIR = path.resolve(REPO_ROOT, 'apps', 'frontend', 'dist', 'admin-web', 'browser');
const DEMO_HOST_DIR = path.resolve(REPO_ROOT, 'e2e', 'demo-host');
const WASM_PKG_DIR = path.resolve(REPO_ROOT, 'crates', 'bug-smasher-wasm', 'pkg');

// Matches firebase.json Content-Security-Policy strictly (zero 'unsafe-inline', zero 'unsafe-eval')
export const ADMIN_WEB_CSP =
  "default-src 'self'; script-src 'self' https://apis.google.com; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://bug-smasher-ce9fb.web.app https://bug-smasher-ce9fb.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://storage.googleapis.com https://bug-smasher-ce9fb-artifacts.storage.googleapis.com; frame-src 'self' https://bug-smasher-ce9fb.firebaseapp.com https://bug-smasher-ce9fb.web.app https://accounts.google.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

export interface LiveE2eCluster {
  readonly apiApp: FastifyInstance;
  readonly bugService: BugService;
  readonly repository: InMemoryBugRepository;
  readonly storage: LocalFsArtifactStorage;
  readonly apiUrl: string;
  readonly adminUrl: string;
  readonly demoUrl: string;
  readonly demoProject: ProjectWithKey;
  close(): Promise<void>;
}

function applySecurityHeaders(res: ServerResponse, cspValue: string): void {
  res.setHeader('Content-Security-Policy', cspValue);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
}

function resolveSandboxedFile(sandboxRoot: string, relativeRequestPath: string): string | null {
  const normalizedRoot = path.resolve(sandboxRoot);
  const stripped = relativeRequestPath.replace(/^\/+/, '');
  const candidate = path.resolve(normalizedRoot, stripped);
  if (candidate !== normalizedRoot && !candidate.startsWith(`${normalizedRoot}${path.sep}`)) {
    return null;
  }
  return candidate;
}

async function tryServeFile(
  res: ServerResponse,
  filePath: string,
  cspValue: string,
  cacheControl: string,
): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      return false;
    }
    const bytes = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_BY_EXTENSION[ext] ?? 'application/octet-stream';
    applySecurityHeaders(res, cspValue);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', cacheControl);
    res.writeHead(200);
    res.end(bytes);
    return true;
  } catch {
    return false;
  }
}

function proxyRequestToApi(req: IncomingMessage, res: ServerResponse, targetPort: number): void {
  const forwardHeaders: http.OutgoingHttpHeaders = { ...req.headers };
  forwardHeaders.host = `${LOOPBACK_HOST}:${targetPort}`;

  const upstreamReq = http.request(
    {
      hostname: LOOPBACK_HOST,
      port: targetPort,
      path: req.url ?? '/',
      method: req.method ?? 'GET',
      headers: forwardHeaders,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );

  upstreamReq.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    res.end(
      JSON.stringify({ error: { code: 'BAD_GATEWAY', message: 'Upstream API unreachable' } }),
    );
  });

  req.pipe(upstreamReq);
}

const AI_E2E_PORT_MIN = 4800;
const AI_E2E_PORT_MAX = 4899;

function resolveRequestedE2ePort(): number {
  const rawPort = process.env['E2E_PORT']?.trim();
  if (!rawPort) {
    return 0;
  }
  if (process.env['AGENT'] !== '1') {
    throw new Error('E2E_PORT is only permitted when AGENT=1.');
  }
  const parsed = Number.parseInt(rawPort, 10);
  if (
    !Number.isInteger(parsed) ||
    String(parsed) !== rawPort ||
    parsed < AI_E2E_PORT_MIN ||
    parsed > AI_E2E_PORT_MAX
  ) {
    throw new Error(
      `E2E_PORT must be an integer within ${AI_E2E_PORT_MIN}-${AI_E2E_PORT_MAX} when AGENT=1 (got "${rawPort}").`,
    );
  }
  return parsed;
}

function listenLoopback(server: http.Server, port = 0): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, LOOPBACK_HOST, () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Expected TCP AddressInfo on 127.0.0.1'));
        return;
      }
      resolve(addr.port);
    });
  });
}

function closeHttpServer(server: http.Server): Promise<void> {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

export async function startLiveE2eCluster(): Promise<LiveE2eCluster> {
  const storageTmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bug-smasher-e2e-artifacts-'));
  const sessionSecret = crypto.randomBytes(32).toString('hex');
  const uploadTokenSecret = crypto.randomBytes(32).toString('hex');

  let apiPort = 0;
  let demoRuntimeConfig = {
    apiUrl: '',
    dashboardUrl: '',
    projectId: '',
    ingestKey: '',
  };

  // 1. Start Admin Web static + reverse-proxy server bound strictly to 127.0.0.1
  const adminServer = http.createServer((req, res) => {
    void (async (): Promise<void> => {
      const parsedUrl = new URL(req.url ?? '/', `http://${LOOPBACK_HOST}`);
      const pathname = parsedUrl.pathname;

      if (
        pathname.startsWith('/api/') ||
        pathname === '/api' ||
        pathname === '/mcp' ||
        pathname.startsWith('/mcp/') ||
        pathname === '/sdk/bug-smasher-widget.mjs' ||
        pathname.startsWith('/sdk/')
      ) {
        proxyRequestToApi(req, res, apiPort);
        return;
      }

      const relPath = pathname === '/' ? 'index.html' : pathname;
      const safeCandidate = resolveSandboxedFile(ADMIN_DIST_DIR, relPath);
      if (safeCandidate) {
        const isNoCache =
          pathname === '/' || pathname === '/index.html' || pathname === '/firebase-config.json';
        const cacheHeader = isNoCache
          ? 'no-cache, no-store, must-revalidate'
          : 'public, max-age=31536000, immutable';
        const served = await tryServeFile(res, safeCandidate, ADMIN_WEB_CSP, cacheHeader);
        if (served) {
          return;
        }
      }

      // SPA fallback -> index.html
      const indexFile = path.join(ADMIN_DIST_DIR, 'index.html');
      const fallbackServed = await tryServeFile(
        res,
        indexFile,
        ADMIN_WEB_CSP,
        'no-cache, no-store, must-revalidate',
      );
      if (!fallbackServed) {
        applySecurityHeaders(res, ADMIN_WEB_CSP);
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Admin Web build not found');
      }
    })();
  });

  // 2. Start Demo Host server bound strictly to 127.0.0.1
  let adminUrlRef = '';
  const demoServer = http.createServer((req, res) => {
    void (async (): Promise<void> => {
      const parsedUrl = new URL(req.url ?? '/', `http://${LOOPBACK_HOST}`);
      const pathname = parsedUrl.pathname;
      const demoCsp = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self' http://${LOOPBACK_HOST}:${apiPort} ${adminUrlRef}; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`;

      if (pathname === '/demo-config.json') {
        applySecurityHeaders(res, demoCsp);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(demoRuntimeConfig));
        return;
      }

      if (pathname === '/mock-telemetry') {
        applySecurityHeaders(res, demoCsp);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify({ ok: true, step: 1024, frameTimeMs: 8.31 }));
        return;
      }

      if (pathname === '/app.bundle.js') {
        const bundlePath = path.join(DEMO_HOST_DIR, 'dist', 'app.bundle.js');
        if (await tryServeFile(res, bundlePath, demoCsp, 'no-store')) {
          return;
        }
      }

      if (pathname.startsWith('/wasm/')) {
        const wasmRel = pathname.slice('/wasm/'.length);
        const safeWasm = resolveSandboxedFile(WASM_PKG_DIR, wasmRel);
        if (safeWasm && (await tryServeFile(res, safeWasm, demoCsp, 'no-store'))) {
          return;
        }
      }

      const demoRel = pathname === '/' ? 'index.html' : pathname;
      const safeDemo = resolveSandboxedFile(DEMO_HOST_DIR, demoRel);
      if (safeDemo && (await tryServeFile(res, safeDemo, demoCsp, 'no-store'))) {
        return;
      }

      applySecurityHeaders(res, demoCsp);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    })();
  });

  const requestedAdminPort = resolveRequestedE2ePort();
  const adminPort = await listenLoopback(adminServer, requestedAdminPort);
  const demoPort = await listenLoopback(demoServer);

  const adminUrl = `http://${LOOPBACK_HOST}:${adminPort}`;
  adminUrlRef = adminUrl;
  const demoUrl = `http://${LOOPBACK_HOST}:${demoPort}`;

  // 3. Provision Self-Widget Project FIRST, then Demo Project with a newer timestamp
  //    (listProjects orders by createdAt DESC, so demoProject stays default activeProject()).
  const repository = new InMemoryBugRepository();
  const storage = new LocalFsArtifactStorage({
    sandboxDir: storageTmpDir,
    uploadTokenSecret,
  });
  const bugService = new BugService(repository, storage);

  const selfProject = await bugService.createProject(
    {
      name: 'Bug Smasher Admin',
      slug: 'bug-smasher-admin',
      platform: BugPlatform.Web,
      targets: ['Admin App', 'Bug Smasher Widget', 'Backend API', 'MCP Server'],
      widgetConfig: {
        allowedOrigins: [adminUrl, demoUrl],
      },
    },
    {
      id: 'e2e-bootstrap',
      name: 'E2E Bootstrap',
      type: CommentAuthorType.System,
    },
  );

  await new Promise<void>((resolve) => {
    setTimeout(resolve, 10);
  });

  const demoProject = await bugService.createProject(
    {
      name: 'Gravitation N-Body Simulation',
      slug: 'gravitation-sim',
      platform: BugPlatform.Wasm,
      widgetConfig: {
        allowedOrigins: [demoUrl, adminUrl],
      },
    },
    {
      id: 'e2e-bootstrap',
      name: 'E2E Bootstrap',
      type: CommentAuthorType.System,
    },
  );

  // 4. Start Live Fastify API bound strictly to 127.0.0.1 with self-widget config wired.
  //    Set publicBaseUrl to adminUrl (matching production Hosting proxy) so same-origin
  //    upload URLs satisfy strict connect-src 'self' CSP.
  const apiApp = await createApp({
    repository,
    storage,
    authVerifier: new LocalDevAuthVerifier(),
    config: {
      host: LOOPBACK_HOST,
      port: 0,
      publicBaseUrl: adminUrl,
      cookieSecure: false,
      sessionSecret,
      uploadTokenSecret,
      adminAllowedOrigins: [adminUrl],
      rateLimitMax: 500,
      rateLimitWindowMs: 60_000,
      selfWidgetProjectId: selfProject.id,
      selfWidgetIngestKey: selfProject.ingestKey,
    },
  });

  await apiApp.listen({ host: LOOPBACK_HOST, port: 0 });
  const apiAddr = apiApp.server.address() as AddressInfo;
  apiPort = apiAddr.port;
  const apiUrl = `http://${LOOPBACK_HOST}:${apiPort}`;

  demoRuntimeConfig = {
    apiUrl,
    dashboardUrl: adminUrl,
    projectId: demoProject.id,
    ingestKey: demoProject.ingestKey,
  };

  return {
    apiApp,
    bugService,
    repository,
    storage,
    apiUrl,
    adminUrl,
    demoUrl,
    demoProject,
    close: async (): Promise<void> => {
      await Promise.allSettled([
        apiApp.close(),
        closeHttpServer(adminServer),
        closeHttpServer(demoServer),
      ]);
      await fs.rm(storageTmpDir, { recursive: true, force: true });
    },
  };
}
