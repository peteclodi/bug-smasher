import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BugPlatform, WidgetCorner, WidgetTheme, type Project } from '@bug-smasher/shared';
import { createApp } from './server.js';
import { generateWidgetSnippet } from './application/snippet-generator.js';
import { SnippetTarget } from './domain/ports.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '../../..');

describe('Auto-updating hosted widget bundle & snippet generator (bug_b0dcf37619104f55)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('serves /sdk/bug-smasher-widget.mjs with CORP, CORS, revalidating cache, nosniff, and strong ETag 304 support', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-sdk-bundle-'));
    tempDirs.push(tmpDir);
    const fakeBundle = path.join(tmpDir, 'bug-smasher-widget.mjs');
    const bundleSource =
      'export const WIDGET_SDK_VERSION="0.1.0";export const BUILD_SHA="abc1234";\n';
    fs.writeFileSync(fakeBundle, bundleSource, 'utf8');

    const app = await createApp({ widgetBundlePath: fakeBundle });
    await app.ready();

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/sdk/bug-smasher-widget.mjs',
        headers: {
          origin: 'https://gravitation-8f550.web.app',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/javascript');
      expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect(res.headers['access-control-allow-origin']).toBe('*');
      expect(res.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      const etag = res.headers['etag'];
      expect(typeof etag).toBe('string');
      expect(String(etag)).toMatch(/^"[a-f0-9]{32}"$/);
      expect(res.body).toBe(bundleSource);

      const conditionalRes = await app.inject({
        method: 'GET',
        url: '/sdk/bug-smasher-widget.mjs',
        headers: {
          origin: 'https://path-logic.web.app',
          'if-none-match': String(etag),
        },
      });
      expect(conditionalRes.statusCode).toBe(304);
      expect(conditionalRes.body).toBe('');
    } finally {
      await app.close();
    }
  });

  it('generates auto-updating ESM dynamic-import loader snippets pointing to /sdk/bug-smasher-widget.mjs', () => {
    const sampleProject: Project = {
      id: 'proj_demo123',
      name: 'Path Logic',
      slug: 'path-logic',
      platform: BugPlatform.Web,
      ingestKeyPrefix: 'bsk_live_demo',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      widgetConfig: {
        corner: WidgetCorner.BottomRight,
        theme: WidgetTheme.Dark,
        hotkey: 'Alt+Shift+B',
        captureConsole: true,
        captureNetwork: true,
        captureWasm: true,
        maxLogEntries: 200,
        maxNetworkEntries: 100,
        allowedOrigins: ['https://path-logic.web.app'],
      },
    };

    const webSnippet = generateWidgetSnippet(
      sampleProject,
      SnippetTarget.Web,
      'https://bug-smasher-ce9fb.web.app/',
    );
    expect(webSnippet.code).toContain(
      'https://bug-smasher-ce9fb.web.app/sdk/bug-smasher-widget.mjs',
    );
    expect(webSnippet.code).toContain('await import(WIDGET_BUNDLE_URL)');
    expect(webSnippet.code).toContain('sdk.mountBugSmasherWidget(');
    expect(webSnippet.code).toContain('WIDGET_SDK_VERSION');
    expect(webSnippet.code).toContain('BUILD_SHA');

    const wasmSnippet = generateWidgetSnippet(
      sampleProject,
      SnippetTarget.Wasm,
      'https://bug-smasher-ce9fb.web.app',
    );
    expect(wasmSnippet.code).toContain(
      'https://bug-smasher-ce9fb.web.app/sdk/bug-smasher-widget.mjs',
    );
    expect(wasmSnippet.code).toContain('registerWasmBridge');
  });

  it('configures firebase.json with cross-origin revalidating headers for /sdk/bug-smasher-widget.mjs', () => {
    const firebaseConfig = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'firebase.json'), 'utf8'),
    ) as {
      hosting: {
        headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
      };
    };

    const immutableIdx = firebaseConfig.hosting.headers.findIndex(
      (rule) => rule.source === '**/*.@(js|mjs|css)',
    );
    const sdkIdx = firebaseConfig.hosting.headers.findIndex(
      (rule) => rule.source === '/sdk/bug-smasher-widget.mjs',
    );
    expect(sdkIdx).toBeGreaterThan(immutableIdx);

    const sdkHeaders = new Map(
      firebaseConfig.hosting.headers[sdkIdx]!.headers.map((h) => [h.key.toLowerCase(), h.value]),
    );
    expect(sdkHeaders.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(sdkHeaders.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    expect(sdkHeaders.get('x-content-type-options')).toBe('nosniff');
    expect(sdkHeaders.get('access-control-allow-origin')).toBe('*');
  });
});
