import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  ArtifactKind,
  ArtifactMimeType,
  BugPlatform,
  BugSeverity,
  BugStatus,
  CommentAuthorType,
  validateMagicBytes,
} from '@bug-smasher/shared';
import {
  BugService,
  createApp,
  InMemoryBugRepository,
  LocalDevAuthVerifier,
  LocalFsArtifactStorage,
} from './index.js';

const execFileAsync = promisify(execFile);
const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '..', '..', '..');

async function isCargoAvailable(): Promise<boolean> {
  try {
    await execFileAsync('cargo', ['--version'], { cwd: REPO_ROOT });
    return true;
  } catch {
    return false;
  }
}

describe('Cross-Stack Rust SDK (crates/bug-smasher-rust) -> Live Fastify API (127.0.0.1)', () => {
  it(
    'uploads a real RGBA PNG + redacted app logs from Rust to live Fastify and passes magic-byte verification',
    { timeout: 60_000 },
    async () => {
      if (!(await isCargoAvailable())) {
        return;
      }

      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bug-smasher-rust-live-'));
      const resultFile = path.join(tmpDir, 'submitted-bug-id.txt');
      const sessionSecret = crypto.randomBytes(32).toString('hex');
      const uploadTokenSecret = crypto.randomBytes(32).toString('hex');

      const repository = new InMemoryBugRepository();
      const storage = new LocalFsArtifactStorage({
        sandboxDir: tmpDir,
        uploadTokenSecret,
      });
      const bugService = new BugService(repository, storage);

      const app = await createApp({
        repository,
        storage,
        authVerifier: new LocalDevAuthVerifier(),
        config: {
          host: '127.0.0.1',
          port: 0,
          publicBaseUrl: 'http://127.0.0.1:0',
          cookieSecure: false,
          sessionSecret,
          uploadTokenSecret,
        },
      });

      await app.listen({ host: '127.0.0.1', port: 0 });

      try {
        const addr = app.server.address() as AddressInfo;
        const apiUrl = `http://127.0.0.1:${addr.port}`;

        const project = await bugService.createProject(
          {
            name: 'Gravitation Native Windows',
            slug: 'gravitation-native',
            platform: BugPlatform.Windows,
          },
          {
            id: 'cross-stack-test',
            name: 'Cross Stack Test',
            type: CommentAuthorType.System,
          },
        );

        await execFileAsync(
          'cargo',
          ['test', '-p', 'bug-smasher-rust', '--test', 'live_fastify_smoke', '--', '--nocapture'],
          {
            cwd: REPO_ROOT,
            env: {
              ...process.env,
              BUG_SMASHER_LIVE_API_URL: apiUrl,
              BUG_SMASHER_LIVE_INGEST_KEY: project.ingestKey,
              BUG_SMASHER_LIVE_PROJECT_ID: project.id,
              BUG_SMASHER_LIVE_RESULT_FILE: resultFile,
            },
          },
        );

        const submittedBugId = (await fs.readFile(resultFile, 'utf8')).trim();
        expect(submittedBugId.length).toBeGreaterThan(0);

        const storedBug = await bugService.getBug(submittedBugId);
        expect(storedBug.projectId).toBe(project.id);
        expect(storedBug.platform).toBe(BugPlatform.Windows);
        expect(storedBug.severity).toBe(BugSeverity.Critical);
        expect(storedBug.status).toBe(BugStatus.Open);
        expect(storedBug.title).toBe('Native wgpu device lost near singularity for [REDACTED]');
        expect(storedBug.description).toContain('[REDACTED]');
        expect(storedBug.description).not.toContain('synthetic_query_secret_777');
        expect(storedBug.artifacts).toHaveLength(3);
        expect(storedBug.artifacts.every((art) => art.verified)).toBe(true);

        // Verify stored PNG bytes pass server-side magic-byte validation
        const screenshotMeta = storedBug.artifacts.find(
          (art) => art.kind === ArtifactKind.Screenshot,
        );
        expect(screenshotMeta).toBeDefined();
        const { bytes: pngBytes } = await bugService.getVerifiedArtifact(
          submittedBugId,
          screenshotMeta!.artifactId,
        );
        expect(validateMagicBytes(pngBytes, ArtifactMimeType.Png)).toBe(true);

        // Verify telemetry logs uploaded from Rust are redacted and retrievable
        const telemetry = await bugService.getBugTelemetry(submittedBugId);
        expect(telemetry.appLogs).toHaveLength(2);
        const combinedLogs = JSON.stringify(telemetry.appLogs);
        expect(combinedLogs).toContain('[REDACTED]');
        expect(combinedLogs).not.toContain('engineer@gravitation.space');
        expect(combinedLogs).not.toContain('synthetic_rust_live_jwt_token');
      } finally {
        await app.close();
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    },
  );
});
