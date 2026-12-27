import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  ArtifactKind,
  ArtifactMimeType,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  CommentAuthorType,
  UserRole,
  type IngestBugResponse,
} from '@bug-smasher/shared';
import { sha256Hex } from '../apps/backend/src/index.js';
import { startLiveE2eCluster, type LiveE2eCluster } from './test-servers.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '..');

// Fake PNG payload carrying ELF executable magic header (\x7fELF)
const FAKE_ELF_MAGIC_BYTES = Buffer.from([
  0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef,
]);

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string | null;
  result?: {
    content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
    tools?: Array<{ name: string }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

interface TrackedBrowserDiagnostics {
  pageErrors: string[];
  consoleErrors: string[];
}

async function attachDiagnosticsTracker(
  page: Page,
  options: { allowSyntheticSimError?: boolean } = {},
): Promise<TrackedBrowserDiagnostics> {
  const diagnostics: TrackedBrowserDiagnostics = {
    pageErrors: [],
    consoleErrors: [],
  };

  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as { __bsCspViolations?: string[] }).__bsCspViolations = violations;
    window.addEventListener('securitypolicyviolation', (event: SecurityPolicyViolationEvent) => {
      // Ignore Playwright's own CDP Page.addScriptToEvaluateOnNewDocument bootstrap (empty sourceFile)
      if (!event.sourceFile) {
        return;
      }
      violations.push(`${event.violatedDirective}: ${event.blockedURI} (${event.sourceFile})`);
    });
  });

  page.on('pageerror', (err) => {
    diagnostics.pageErrors.push(err.message);
  });

  page.on('console', (msg) => {
    if (msg.type() !== 'error') {
      return;
    }
    const text = msg.text();
    if (options.allowSyntheticSimError && text.startsWith('[gravitation-sim]')) {
      return;
    }
    diagnostics.consoleErrors.push(text);
  });

  return diagnostics;
}

async function assertZeroBrowserErrors(page: Page, diag: TrackedBrowserDiagnostics): Promise<void> {
  expect(diag.pageErrors).toEqual([]);
  expect(diag.consoleErrors).toEqual([]);
  const cspViolations = await page.evaluate(
    () => (window as unknown as { __bsCspViolations?: string[] }).__bsCspViolations ?? [],
  );
  expect(cspViolations).toEqual([]);
}

async function invokeMcpJsonRpc(
  mcpEndpointUrl: string,
  bearerToken: string,
  method: string,
  params: Record<string, unknown>,
  id: number,
): Promise<{ status: number; headers: Headers; body: JsonRpcResponse }> {
  const res = await fetch(mcpEndpointUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params,
    }),
  });
  const body = (await res.json()) as JsonRpcResponse;
  return { status: res.status, headers: res.headers, body };
}

function runMcpStdioToolsList(
  mcpEndpointUrl: string,
  bearerToken: string,
): Promise<JsonRpcResponse> {
  const cliPath = path.join(REPO_ROOT, 'packages', 'mcp-stdio', 'dist', 'index.js');
  return new Promise<JsonRpcResponse>((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        BUG_SMASHER_URL: mcpEndpointUrl,
        BUG_SMASHER_API_KEY: bearerToken,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrBuf = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      stdoutBuf += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderrBuf += chunk;
    });

    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`mcp-stdio exited with code ${String(code)}: ${stderrBuf}`));
        return;
      }
      const firstLine = stdoutBuf
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0);
      if (!firstLine) {
        reject(new Error(`mcp-stdio produced empty stdout. stderr: ${stderrBuf}`));
        return;
      }
      try {
        resolve(JSON.parse(firstLine) as JsonRpcResponse);
      } catch (err) {
        reject(err);
      }
    });

    const requestLine = JSON.stringify({
      jsonrpc: '2.0',
      id: 77,
      method: 'tools/list',
      params: {},
    });
    child.stdin.write(`${requestLine}\n`);
    child.stdin.end();
  });
}

test.describe('Bug Smasher Phase 6 — Full-Stack Headless Chrome E2E & Security Suite', () => {
  let cluster: LiveE2eCluster;
  let singlePickBugId = '';
  let marqueeGroupBugId = '';
  let readOnlyMcpToken = '';
  let triageMcpToken = '';

  test.beforeAll(async () => {
    cluster = await startLiveE2eCluster();
  });

  test.afterAll(async () => {
    await cluster.close();
  });

  test('1. Widget Live Capture: single canvas object pick + group marquee capture + WASM panic + 2-step PNG upload', async ({
    page,
  }) => {
    const diag = await attachDiagnosticsTracker(page, { allowSyntheticSimError: true });

    await page.goto(cluster.demoUrl);
    await expect(page.getByTestId('wasm-ready-badge')).toHaveText('WASM Ready');

    // --- Capture A: Single 3D Canvas Object Pick ---
    await page.locator('bug-smasher-widget .bs-trigger').click();
    const dialogLocator = page.locator('bug-smasher-widget dialog.bs-dialog');
    await expect(dialogLocator).toBeVisible();

    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    await expect
      .poll(async () => {
        const box = await dialogLocator.boundingBox();
        if (!box || !viewport) {
          return Number.POSITIVE_INFINITY;
        }
        return Math.max(
          Math.abs(box.x + box.width - viewport.width),
          Math.abs(box.y),
          Math.abs(box.height - viewport.height),
        );
      })
      .toBeLessThanOrEqual(2);

    await expect(page.locator('bug-smasher-widget [data-badge="wasm"]')).toHaveText('WASM: 1');

    // No user capture toggles and no inline preview in the widget
    await expect(page.locator('bug-smasher-widget input[type="checkbox"]')).toHaveCount(0);
    await expect(page.locator('bug-smasher-widget .bs-preview')).toHaveCount(0);

    // Project-type-aware mode labels on Gravitation 3D/WASM host
    await expect(page.locator('bug-smasher-widget [data-mode="full_viewport"]')).toContainText(
      'Full Frame',
    );
    await expect(page.locator('bug-smasher-widget [data-mode="pick_object"]')).toContainText(
      'Pick 3D / HUD',
    );
    await expect(page.locator('bug-smasher-widget [data-mode="group_marquee"]')).toContainText(
      'Box Select',
    );

    // Zero-default selection on open: all mode buttons start unpressed & 0 captured items
    const modeButtons = page.locator('bug-smasher-widget .bs-mode-btn');
    await expect(modeButtons).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) {
      await expect(modeButtons.nth(i)).toHaveAttribute('aria-pressed', 'false');
    }
    await expect(
      page.locator('bug-smasher-widget [data-testid="bs-selected-object-chip"]'),
    ).toHaveCount(0);

    // Reordered widget layout: capability strip -> Bug/Feature toggle -> Item selection UI -> P1–P5 -> Title
    const profileStripBox = await page
      .locator('bug-smasher-widget [data-testid="bs-profile-strip"]')
      .boundingBox();
    const typeToggleBox = await page
      .locator('bug-smasher-widget [data-testid="bs-type-bug"]')
      .boundingBox();
    const pickerModeBox = await page
      .locator('bug-smasher-widget [data-mode="full_viewport"]')
      .boundingBox();
    const priorityBox = await page.locator('bug-smasher-widget .bs-priority-group').boundingBox();
    const titleBox = await page.locator('bug-smasher-widget #bs-title-input').boundingBox();
    expect(profileStripBox).not.toBeNull();
    expect(typeToggleBox).not.toBeNull();
    expect(pickerModeBox).not.toBeNull();
    expect(priorityBox).not.toBeNull();
    expect(titleBox).not.toBeNull();
    expect(profileStripBox!.y + profileStripBox!.height).toBeLessThanOrEqual(typeToggleBox!.y + 4);
    expect(typeToggleBox!.y + typeToggleBox!.height).toBeLessThanOrEqual(pickerModeBox!.y + 4);
    expect(pickerModeBox!.y + pickerModeBox!.height).toBeLessThanOrEqual(priorityBox!.y + 4);
    expect(priorityBox!.y + priorityBox!.height).toBeLessThanOrEqual(titleBox!.y + 2);

    await page.locator('bug-smasher-widget [data-mode="pick_object"]').click();
    await expect(dialogLocator).toBeHidden();

    // Click inside Orbiter Alpha Mesh on #sim-canvas (canvasBox x:40..170, y:45..175)
    await page.locator('#sim-canvas').click({ position: { x: 100, y: 100 } });

    await expect(dialogLocator).toBeVisible();
    await expect(page.locator('bug-smasher-widget [data-badge="objects"]')).toHaveText(
      'Objects: 1',
    );
    await expect(page.locator('bug-smasher-widget [data-badge="wasm"]')).toHaveText('WASM: 1');

    // Attach an extra valid PNG via hidden file input backing the dropzone
    const extraPngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    await page.locator('bug-smasher-widget [data-testid="bs-image-file-input"]').setInputFiles({
      name: 'extra-proof.png',
      mimeType: 'image/png',
      buffer: extraPngBuffer,
    });
    await expect(page.locator('bug-smasher-widget [data-badge="images"]')).toHaveText('Images: 1');

    await page
      .locator('bug-smasher-widget #bs-title-input')
      .fill('Orbiter Alpha NaN trajectory panic');
    await page
      .locator('bug-smasher-widget #bs-description-input')
      .fill('Triggered during periapsis pass for pilot@gravitation.space');
    await page.locator('bug-smasher-widget button[data-priority="p1"]').click();
    await expect(page.locator('bug-smasher-widget .bs-priority-desc')).toContainText('P1');
    await page.locator('bug-smasher-widget button[type="submit"]').click();

    await expect(dialogLocator).toBeHidden();
    const toastLocator = page.locator('bug-smasher-widget .bs-toast');
    await expect(toastLocator).toBeVisible();
    await expect(toastLocator).toContainText('Submitted! Bug ID: ');
    const toastTextEl = page.locator('bug-smasher-widget .bs-toast-text');
    const singleStatusText = (await toastTextEl.textContent()) ?? '';
    singlePickBugId = singleStatusText.replace('Submitted! Bug ID:', '').trim();
    expect(singlePickBugId.length).toBeGreaterThan(4);

    // Verify env-aware View Bug & Dashboard links inside bottom toast
    await expect(
      page.locator('bug-smasher-widget [data-testid="bs-toast-detail-link"]'),
    ).toHaveAttribute('href', `${cluster.adminUrl}/bugs/${singlePickBugId}`);
    await expect(
      page.locator('bug-smasher-widget [data-testid="bs-toast-queue-link"]'),
    ).toHaveAttribute('href', `${cluster.adminUrl}/bugs`);

    await expect(page.getByTestId('demo-submitted-bug-id')).toHaveText(
      `Last Bug: ${singlePickBugId}`,
    );

    // --- Capture B: Group Marquee Drag across Canvas + Interactive DOM Controls ---
    await page.getByTestId('demo-trigger-telemetry-btn').click();

    await page.locator('bug-smasher-widget .bs-trigger').click();
    await expect(dialogLocator).toBeVisible();
    await page.locator('bug-smasher-widget [data-mode="group_marquee"]').click();
    await expect(dialogLocator).toBeHidden();

    const canvasBox = await page.locator('#sim-canvas').boundingBox();
    const hudBox = await page.locator('#hud-cluster').boundingBox();
    expect(canvasBox).not.toBeNull();
    expect(hudBox).not.toBeNull();

    const startX = canvasBox!.x + 20;
    const startY = canvasBox!.y + 20;
    const endX = hudBox!.x + hudBox!.width - 10;
    const endY = Math.max(canvasBox!.y + canvasBox!.height - 10, hudBox!.y + hudBox!.height - 10);

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(endX, endY, { steps: 10 });
    await page.mouse.up();

    await expect(dialogLocator).toBeVisible();
    const objectsBadgeText =
      (await page.locator('bug-smasher-widget [data-badge="objects"]').textContent()) ?? '';
    const capturedCount = Number.parseInt(objectsBadgeText.replace('Objects:', '').trim(), 10);
    expect(capturedCount).toBeGreaterThanOrEqual(4);

    await page
      .locator('bug-smasher-widget #bs-title-input')
      .fill('Multi-object HUD & thruster desync');
    await page
      .locator('bug-smasher-widget #bs-description-input')
      .fill('Marquee capture covering 3D orbital meshes and thruster DOM controls');
    await page.locator('bug-smasher-widget button[data-priority="p2"]').click();
    await expect(page.locator('bug-smasher-widget .bs-priority-desc')).toContainText('P2');
    await page.locator('bug-smasher-widget button[type="submit"]').click();

    await expect(dialogLocator).toBeHidden();
    await expect(toastLocator).toBeVisible();
    await expect(toastTextEl).toHaveText(/^Submitted! Bug ID: /);
    const marqueeStatusText = (await toastTextEl.textContent()) ?? '';
    marqueeGroupBugId = marqueeStatusText.replace('Submitted! Bug ID:', '').trim();
    expect(marqueeGroupBugId.length).toBeGreaterThan(4);
    expect(marqueeGroupBugId).not.toBe(singlePickBugId);

    await assertZeroBrowserErrors(page, diag);
  });

  test('2. Admin Dashboard Flow: HttpOnly BFF session, zero Web Storage tokens, object overlays, redacted logs/network, WASM panic, triage & comments', async ({
    page,
    context,
  }) => {
    const diag = await attachDiagnosticsTracker(page);

    await page.goto(`${cluster.adminUrl}/login`);
    await expect(page.getByTestId('dev-signin-btn')).toBeVisible();
    await page.getByTestId('dev-signin-btn').click();

    // Verify navigation to Bug Queue & session card
    await expect(page.getByTestId('bug-queue-table')).toBeVisible();
    await expect(page.getByTestId('session-user-card')).toContainText('pe***@bugsmasher.dev');

    // Verify HttpOnly session cookie and ZERO tokens in localStorage / sessionStorage
    const cookies = await context.cookies(cluster.adminUrl);
    const sessionCookie = cookies.find((c) => c.name === 'bs_session');
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe('Lax');

    const webStorageState = await page.evaluate(() => ({
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
      sessionDiagRaw: window.sessionStorage.getItem('bs_diag_session_logs_v1') ?? '',
    }));
    expect(webStorageState.localKeys).toEqual([]);
    expect(webStorageState.sessionKeys.every((key) => key === 'bs_diag_session_logs_v1')).toBe(
      true,
    );
    expect(webStorageState.sessionDiagRaw).not.toContain('bs_session=');
    if (sessionCookie?.value) {
      expect(webStorageState.sessionDiagRaw).not.toContain(sessionCookie.value);
    }

    // Confirm both live-captured bugs appear in Bug Queue + Phase 3 Bug Queue Redesign assertions
    await expect(page.getByTestId('priority-guide-disclosure')).toHaveCount(0);
    await expect(page.getByTestId('filter-wasm-checkbox')).toHaveCount(0);
    const headerTexts = await page
      .getByTestId('bug-queue-table')
      .locator('thead th')
      .allInnerTexts();
    expect(headerTexts.length).toBe(5);
    expect(headerTexts.join(' ')).not.toContain('Capture Target');

    // Priority legend popover trigger opens native popover
    await page.getByTestId('priority-legend-trigger').click();
    await expect(page.getByTestId('priority-legend-popover')).toBeVisible();
    await page.getByTestId('priority-legend-trigger').click();
    await expect(page.getByTestId('priority-legend-popover')).toBeHidden();

    // Quick chip WASM filters to WASM panic bugs & shows active filter pills
    await page.getByTestId('quick-chip-wasm').click();
    await expect(page.getByTestId('active-filter-pills')).toBeVisible();
    await expect(page.getByTestId(`bug-row-${singlePickBugId}`)).toBeVisible();
    await page.getByTestId('quick-chip-all').click();

    const singleRow = page.getByTestId(`bug-row-${singlePickBugId}`);
    await expect(singleRow).toContainText('Orbiter Alpha NaN trajectory panic');
    await expect(singleRow).toContainText('WASM Panic (1)');
    // Redundant Widget source badge is omitted on widget-originated reports
    await expect(singleRow.getByTestId('report-source-badge')).toHaveCount(0);
    await expect(page.getByTestId(`priority-control-${singlePickBugId}`)).toBeVisible();
    await expect(page.getByTestId(`quick-priority-${singlePickBugId}`)).toHaveValue(BugPriority.P1);

    // Copy bug link button stops row-click propagation and updates status feedback
    await page.getByTestId(`copy-bug-link-${singlePickBugId}`).click();
    await expect(page).toHaveURL(/\/bugs$/);
    await expect(page.getByTestId('queue-live-status')).toContainText(singlePickBugId);

    await expect(page.getByTestId(`bug-row-${marqueeGroupBugId}`)).toContainText(
      'Multi-object HUD & thruster desync',
    );

    // Open Single-Object Bug Detail Inspector
    await page.getByTestId(`bug-link-${singlePickBugId}`).click();
    await expect(page.getByTestId('bug-detail-title')).toHaveText(
      'Orbiter Alpha NaN trajectory panic',
    );
    await expect(page.getByTestId('screenshot-stage')).toBeVisible();

    // Verify auto-captured screenshot renders cleanly AND attachment gallery previews extra-proof.png
    const primaryImg = page.getByTestId('active-preview-img');
    await expect
      .poll(async () =>
        primaryImg.evaluate((el) => {
          const img = el as HTMLImageElement;
          return img.complete && img.naturalWidth > 0;
        }),
      )
      .toBe(true);
    await expect(page.getByTestId('attachment-gallery')).toBeVisible();
    const extraThumb = page.locator('[data-testid^="gallery-thumb-"]', {
      hasText: 'extra-proof.png',
    });
    await expect(extraThumb).toBeVisible();
    await extraThumb.click();
    await expect
      .poll(async () =>
        primaryImg.evaluate((el) => {
          const img = el as HTMLImageElement;
          return img.complete && img.naturalWidth > 0;
        }),
      )
      .toBe(true);
    // Switch back to primary screenshot for overlay inspection
    await page.locator('[data-testid^="gallery-thumb-"]', { hasText: 'screenshot.png' }).click();

    // Click captured 3D Canvas object overlay box and verify sanitized attributes
    const canvasOverlayBox = page.getByTestId('overlay-box-scene3d:orbiter-alpha');
    await expect(canvasOverlayBox).toBeVisible();
    await canvasOverlayBox.click();
    await expect(page.getByTestId('inspector-object-id')).toHaveText('scene3d:orbiter-alpha');
    await expect(page.getByTestId('inspector-object-kind')).toHaveText('canvas_object');
    await expect(page.getByTestId('inspector-object-label')).toHaveText('Orbiter Alpha Mesh');
    await expect(page.getByTestId('inspector-attributes')).toContainText('mesh_orbiter_alpha');
    await expect(page.getByTestId('inspector-attributes')).toContainText('wgsl_pbr_lit');
    await expect(page.getByTestId('inspector-attributes')).toContainText('[REDACTED]');
    await expect(page.getByTestId('inspector-attributes')).not.toContainText(
      'synthetic_scene_token_must_redact',
    );

    // Switch to App Logs tab -> verify PII & JWT redaction
    await page.getByTestId('tab-app_logs').click();
    const appLogsPanel = page.getByTestId('app-logs-list');
    await expect(appLogsPanel).toContainText('Barnes-Hut octree step 1024 completed');
    await expect(appLogsPanel).toContainText('[REDACTED]');
    await expect(appLogsPanel).not.toContainText('pilot@gravitation.space');
    await expect(appLogsPanel).not.toContainText('sig_demo_secret');

    // Switch to Network tab -> verify redacted Authorization header & URL query secret
    await page.getByTestId('tab-network').click();
    const networkTimeline = page.getByTestId('network-timeline');
    await expect(networkTimeline).toContainText('/mock-telemetry');
    await expect(networkTimeline).toContainText('[REDACTED]');
    await expect(networkTimeline).not.toContainText('demo_header_secret_54321');
    await expect(networkTimeline).not.toContainText('demo_query_secret_98765');

    // Switch to WASM Diagnostics tab -> verify Rust WASM panic message, location & state
    await page.getByTestId('tab-wasm').click();
    const wasmPanel = page.getByTestId('wasm-diagnostics-panel');
    await expect(wasmPanel).toContainText('gravitation-physics-wasm');
    await expect(wasmPanel).toContainText(
      'index out of bounds: the len is 4096 but the index is 4096',
    );
    await expect(wasmPanel).toContainText('crates/physics/src/octree.rs:187:13');
    await expect(wasmPanel).toContainText('4096');

    // Triage priority & status
    await page.getByTestId('detail-status-select').selectOption(BugStatus.InProgress);
    await page.getByTestId('detail-priority-select').selectOption(BugPriority.P2);
    await expect(page.getByTestId('detail-status-select')).toHaveValue(BugStatus.InProgress);
    await expect(page.getByTestId('detail-priority-select')).toHaveValue(BugPriority.P2);

    // Post a triage comment
    await page.getByTestId('tab-comments').click();
    await page
      .getByTestId('comment-input')
      .fill('Confirmed Barnes-Hut octree leaf index boundary off-by-one.');
    await page.getByTestId('comment-submit-btn').click();
    await expect(page.getByTestId('comments-panel')).toContainText(
      'Confirmed Barnes-Hut octree leaf index boundary off-by-one.',
    );

    // Also inspect Group Marquee bug overlays via full-row click navigation (non-interactive Platform cell)
    await page.getByTestId('nav-bugs').click();
    await page.getByTestId(`bug-row-${marqueeGroupBugId}`).locator('td').nth(0).click();
    await expect(page.getByTestId('bug-detail-title')).toHaveText(
      'Multi-object HUD & thruster desync',
    );
    await expect(page.getByTestId('overlay-box-dom:button#thrust-btn')).toBeVisible();
    await expect(page.getByTestId('overlay-box-scene3d:gravity-well-core')).toBeVisible();
    await page.getByTestId('inspector-pill-dom:button#thrust-btn').click();
    await expect(page.getByTestId('inspector-object-kind')).toHaveText('dom_element');
    await expect(page.getByTestId('inspector-attributes')).toContainText('thruster-prograde');

    await assertZeroBrowserErrors(page, diag);
  });

  test('3. Projects & Widget Generator: tabbed Credentials/Targets, Configurator, and all 4 platform SDK snippets', async ({
    page,
  }) => {
    const diag = await attachDiagnosticsTracker(page);

    await page.goto(`${cluster.adminUrl}/login`);
    await page.getByTestId('dev-signin-btn').click();
    await page.getByTestId('nav-projects').click();

    // Tab 1 (default): Credentials & Origins + Project Targets editor
    await expect(page.getByTestId('projects-tablist')).toBeVisible();
    await expect(page.getByTestId('projects-tab-credentials')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByTestId('project-targets-card')).toBeVisible();
    await page.getByTestId('new-target-input').fill('WASM Physics Worker');
    await page.getByTestId('add-target-btn').click();
    await expect(page.getByTestId('project-targets-list')).toContainText('WASM Physics Worker');
    await page.getByTestId('save-targets-btn').click();

    // Tab 2: Widget Configurator
    await page.getByTestId('projects-tab-configurator').click();
    await expect(page.getByTestId('projects-tab-configurator')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.getByTestId('widget-corner-select').selectOption('top_left');
    await page.getByTestId('toggle-capture-console').uncheck();

    // Tab 3: SDK Snippets + auto-updating hosted bundle URL
    await page.getByTestId('projects-tab-snippets').click();
    await expect(page.getByTestId('projects-tab-snippets')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByTestId('hosted-sdk-bundle-url')).toContainText(
      '/sdk/bug-smasher-widget.mjs',
    );

    const snippetCode = page.getByTestId('generated-snippet-code');
    await expect(snippetCode).toContainText('/sdk/bug-smasher-widget.mjs');
    await expect(snippetCode).toContainText('sdk.mountBugSmasherWidget');
    await expect(snippetCode).toContainText("corner: 'top_left'");
    await expect(snippetCode).toContainText('captureConsole: false');

    // Switch through Rust WASM, Windows Native, and Android Native tabs
    await page.getByTestId('snippet-tab-rust_wasm').click();
    await expect(snippetCode).toContainText('use bug_smasher_wasm::');
    await expect(snippetCode).toContainText('.corner("top_left")');
    await expect(snippetCode).toContainText('.capture_console(false)');

    await page.getByTestId('snippet-tab-windows_native').click();
    await expect(snippetCode).toContainText('use bug_smasher_rust::');
    await expect(snippetCode).toContainText('Corner::from_wire("top_left")');
    await expect(snippetCode).toContainText('capture_logs: false');

    await page.getByTestId('snippet-tab-android_native').click();
    await expect(snippetCode).toContainText('BugSmasherClient::for_android');
    await expect(snippetCode).toContainText('overlay_corner: "top_left".into()');
    await expect(snippetCode).toContainText('capture_logcat_breadcrumbs: false');

    await assertZeroBrowserErrors(page, diag);
  });

  test('4. MCP Console, Live /mcp Streamable HTTP Protocol, RBAC enforcement & @bug-smasher/mcp-stdio smoke check', async ({
    page,
  }) => {
    const diag = await attachDiagnosticsTracker(page);

    await page.goto(`${cluster.adminUrl}/login`);
    await page.getByTestId('dev-signin-btn').click();
    await page.getByTestId('nav-mcp').click();

    // 4a. Create a Read-only MCP key via MCP Console UI
    await page.getByTestId('mcp-key-name-input').fill('E2E Read-Only Auditor');
    const triageCheckbox = page.getByTestId('scope-checkbox-triage');
    if (await triageCheckbox.isChecked()) {
      await triageCheckbox.uncheck();
    }
    await expect(page.getByTestId('scope-checkbox-read')).toBeChecked();
    await page.getByTestId('create-mcp-key-btn').click();

    await expect(page.getByTestId('one-time-mcp-banner')).toBeVisible();
    readOnlyMcpToken = ((await page.getByTestId('one-time-mcp-token').textContent()) ?? '').trim();
    expect(readOnlyMcpToken).toMatch(/^bsmcp_/);
    await page.getByTestId('dismiss-mcp-banner-btn').click();

    // 4b. Create a Read + Triage MCP key via MCP Console UI
    await page.getByTestId('mcp-key-name-input').fill('E2E Triage Engineer Agent');
    await triageCheckbox.check();
    await page.getByTestId('create-mcp-key-btn').click();

    await expect(page.getByTestId('one-time-mcp-banner')).toBeVisible();
    triageMcpToken = ((await page.getByTestId('one-time-mcp-token').textContent()) ?? '').trim();
    expect(triageMcpToken).toMatch(/^bsmcp_/);
    expect(triageMcpToken).not.toBe(readOnlyMcpToken);
    await page.getByTestId('dismiss-mcp-banner-btn').click();

    // 4b-bis. Switch to Client Setup tab & verify generated MCP client configuration
    await expect(page.getByTestId('mcp-tab-api_keys')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('mcp-tab-client_setup').click();
    await expect(page.getByTestId('mcp-client-config-code')).toContainText('/mcp');

    // 4c. Switch to Tool Playground tab & execute `get_bug_details`
    await page.getByTestId('mcp-tab-playground').click();
    await page.getByTestId('mcp-tool-select').selectOption('get_bug_details');
    await page
      .getByTestId('mcp-args-textarea')
      .fill(JSON.stringify({ bugId: singlePickBugId }, null, 2));
    await page.getByTestId('run-mcp-tool-btn').click();

    await expect(page.getByTestId('mcp-exec-status')).toHaveText('STATUS: OK');
    await expect(page.getByTestId('mcp-tool-output')).toContainText(
      'Orbiter Alpha NaN trajectory panic',
    );

    // 4d. Direct POST http://127.0.0.1:<port>/mcp JSON-RPC verification
    const mcpUrl = `${cluster.apiUrl}/mcp`;

    // search_bugs
    const searchRes = await invokeMcpJsonRpc(
      mcpUrl,
      readOnlyMcpToken,
      'tools/call',
      {
        name: 'search_bugs',
        arguments: { projectId: cluster.demoProject.id, hasWasmError: true },
      },
      1,
    );
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.result?.isError).not.toBe(true);
    const searchText = searchRes.body.result?.content?.[0]?.text ?? '';
    expect(searchText).toContain(singlePickBugId);

    // get_bug_details
    const detailRes = await invokeMcpJsonRpc(
      mcpUrl,
      readOnlyMcpToken,
      'tools/call',
      {
        name: 'get_bug_details',
        arguments: { bugId: singlePickBugId },
      },
      2,
    );
    expect(detailRes.status).toBe(200);
    const detailJson = JSON.parse(detailRes.body.result?.content?.[0]?.text ?? '{}') as {
      bug: { artifacts: Array<{ artifactId: string; kind: string }> };
    };
    const screenshotArt = detailJson.bug.artifacts.find((a) => a.kind === ArtifactKind.Screenshot);
    expect(screenshotArt).toBeDefined();

    // get_bug_artifact -> multimodal base64 PNG verification
    const artifactRes = await invokeMcpJsonRpc(
      mcpUrl,
      readOnlyMcpToken,
      'tools/call',
      {
        name: 'get_bug_artifact',
        arguments: {
          bugId: singlePickBugId,
          artifactId: screenshotArt!.artifactId,
        },
      },
      3,
    );
    expect(artifactRes.status).toBe(200);
    const imageBlock = artifactRes.body.result?.content?.find((item) => item.type === 'image');
    expect(imageBlock).toBeDefined();
    expect(imageBlock?.mimeType).toBe(ArtifactMimeType.Png);
    const decodedPng = Buffer.from(imageBlock?.data ?? '', 'base64');
    expect(decodedPng.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );

    // Read-only key MUST be rejected (FORBIDDEN / error) when calling triage_bug
    const forbiddenTriageRes = await invokeMcpJsonRpc(
      mcpUrl,
      readOnlyMcpToken,
      'tools/call',
      {
        name: 'triage_bug',
        arguments: {
          bugId: singlePickBugId,
          status: BugStatus.Resolved,
        },
      },
      4,
    );
    expect(forbiddenTriageRes.body.result?.isError).toBe(true);
    expect(forbiddenTriageRes.body.result?.content?.[0]?.text).toContain('FORBIDDEN');

    // Triage-scoped key succeeds on triage_bug
    const allowedTriageRes = await invokeMcpJsonRpc(
      mcpUrl,
      triageMcpToken,
      'tools/call',
      {
        name: 'triage_bug',
        arguments: {
          bugId: singlePickBugId,
          status: BugStatus.Resolved,
        },
      },
      5,
    );
    expect(allowedTriageRes.status).toBe(200);
    expect(allowedTriageRes.body.result?.isError).not.toBe(true);
    expect(allowedTriageRes.body.result?.content?.[0]?.text).toContain('"status": "resolved"');

    // 4e. @bug-smasher/mcp-stdio CLI proxy smoke check against live 127.0.0.1 /mcp
    const stdioListResponse = await runMcpStdioToolsList(mcpUrl, readOnlyMcpToken);
    const listedToolNames = (stdioListResponse.result?.tools ?? []).map((t) => t.name);
    expect(listedToolNames).toEqual(
      expect.arrayContaining([
        'list_projects',
        'search_bugs',
        'get_bug_details',
        'get_bug_artifact',
        'get_wasm_diagnostics',
        'triage_bug',
        'add_bug_comment',
        'generate_widget_snippet',
      ]),
    );

    await assertZeroBrowserErrors(page, diag);
  });

  test('5. Security Assertions: strict CSP & security headers, missing CSRF rejected (403), fake PNG with ELF magic bytes rejected (400)', async () => {
    // 5a. Verify Admin Hosting & API security headers
    const adminIndexRes = await fetch(`${cluster.adminUrl}/`);
    expect(adminIndexRes.status).toBe(200);
    const adminCsp = adminIndexRes.headers.get('content-security-policy') ?? '';
    expect(adminCsp).toContain("default-src 'self'");
    expect(adminCsp).toContain("style-src 'self'");
    expect(adminCsp).toContain("font-src 'self'");
    expect(adminCsp).toContain("object-src 'none'");
    expect(adminCsp).toContain("frame-ancestors 'none'");
    expect(adminCsp).not.toContain('unsafe-inline');
    expect(adminCsp).not.toContain('unsafe-eval');
    expect(adminIndexRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(adminIndexRes.headers.get('x-frame-options')).toBe('DENY');
    expect(adminIndexRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(adminIndexRes.headers.get('permissions-policy')).toContain('camera=()');

    const healthRes = await fetch(`${cluster.apiUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const apiCsp = healthRes.headers.get('content-security-policy') ?? '';
    expect(apiCsp).not.toContain('unsafe-inline');
    expect(apiCsp).not.toContain('unsafe-eval');
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');

    // 5a-bis. Verify auto-updating hosted SDK bundle (/sdk/bug-smasher-widget.mjs) CORP, Cache-Control, nosniff & strong ETag
    for (const base of [cluster.apiUrl, cluster.adminUrl]) {
      const sdkRes = await fetch(`${base}/sdk/bug-smasher-widget.mjs`, {
        headers: { Origin: 'https://gravitation-8f550.web.app' },
      });
      expect(sdkRes.status).toBe(200);
      expect(sdkRes.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      expect(sdkRes.headers.get('access-control-allow-origin')).toBe('*');
      expect(sdkRes.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
      expect(sdkRes.headers.get('x-content-type-options')).toBe('nosniff');
      const etag = sdkRes.headers.get('etag') ?? '';
      expect(etag).toMatch(/^"[a-f0-9]{32}"$/);
      const sdkSource = await sdkRes.text();
      expect(sdkSource).toContain('mountBugSmasherWidget');

      const notModifiedRes = await fetch(`${base}/sdk/bug-smasher-widget.mjs`, {
        headers: { 'If-None-Match': etag },
      });
      expect(notModifiedRes.status).toBe(304);
    }

    // 5b. Authenticate a session and verify state-changing request WITHOUT CSRF token is rejected (403)
    const csrfRes = await fetch(`${cluster.apiUrl}/api/auth/csrf`);
    const { csrfToken: preCsrf } = (await csrfRes.json()) as { csrfToken: string };
    const preCookie = csrfRes.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');

    const loginRes = await fetch(`${cluster.apiUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: preCookie,
        'X-CSRF-Token': preCsrf,
      },
      body: JSON.stringify({ idToken: 'dev-admin:security-audit@bugsmasher.dev' }),
    });
    expect(loginRes.status).toBe(201);
    const authCookie = loginRes.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');

    const missingCsrfRes = await fetch(`${cluster.apiUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: authCookie,
      },
      body: JSON.stringify({
        name: 'CSRF Bypass Attempt',
        platform: BugPlatform.Web,
      }),
    });
    expect(missingCsrfRes.status).toBe(403);

    // 5c. Fake PNG carrying ELF executable magic bytes (\x7fELF) MUST be rejected with HTTP 400
    const elfSha256 = sha256Hex(FAKE_ELF_MAGIC_BYTES);
    const createMaliciousBugRes = await fetch(`${cluster.apiUrl}/api/v1/ingest/bugs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bug-Smasher-Key': cluster.demoProject.ingestKey,
      },
      body: JSON.stringify({
        projectId: cluster.demoProject.id,
        title: 'Disguised ELF binary upload test',
        description: 'Attempting to smuggle ELF binary as image/png',
        severity: BugSeverity.Low,
        platform: BugPlatform.Web,
        environment: { platform: BugPlatform.Web },
        artifacts: [
          {
            artifactId: `malicious-elf-${crypto.randomUUID()}`,
            kind: ArtifactKind.Screenshot,
            filename: 'exploit.png',
            mimeType: ArtifactMimeType.Png,
            sizeBytes: FAKE_ELF_MAGIC_BYTES.byteLength,
            sha256: elfSha256,
          },
        ],
      }),
    });
    expect(createMaliciousBugRes.status).toBe(201);
    const createdMalicious = (await createMaliciousBugRes.json()) as IngestBugResponse;
    const grant = createdMalicious.uploadGrants[0];
    expect(grant).toBeDefined();

    const uploadElfRes = await fetch(grant!.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': ArtifactMimeType.Png,
      },
      body: FAKE_ELF_MAGIC_BYTES,
    });

    if (uploadElfRes.status === 400) {
      expect(uploadElfRes.status).toBe(400);
    } else {
      const finalizeElfRes = await fetch(
        `${cluster.apiUrl}/api/v1/ingest/bugs/${createdMalicious.bugId}/finalize`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Bug-Smasher-Key': cluster.demoProject.ingestKey,
          },
          body: JSON.stringify({
            bugId: createdMalicious.bugId,
            uploadedArtifactIds: [grant!.artifactId],
          }),
        },
      );
      expect(finalizeElfRes.status).toBe(400);
    }
  });

  test('6. RBAC & Access Request Flow: pending request -> Admin UI approval as Triager -> scoped access -> suspend revokes live session', async ({
    page,
  }) => {
    const diag = await attachDiagnosticsTracker(page);

    const attemptLogin = async (
      idToken: string,
    ): Promise<{ status: number; body: Record<string, unknown>; cookieHeader: string }> => {
      const csrfRes = await fetch(`${cluster.apiUrl}/api/auth/csrf`);
      const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
      const preCookies = csrfRes.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
      const res = await fetch(`${cluster.apiUrl}/api/auth/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: preCookies,
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({ idToken }),
      });
      const body = (await res.json()) as Record<string, unknown>;
      const cookieHeader = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
      return { status: res.status, body, cookieHeader };
    };

    // Step 1: Harry attempts sign-in -> 403 ACCESS_REQUEST_PENDING with no session cookie
    const pendingAttempt = await attemptLogin('dev-user:harry.clodi@gmail.com');
    expect(pendingAttempt.status).toBe(403);
    expect((pendingAttempt.body['error'] as { code: string }).code).toBe('ACCESS_REQUEST_PENDING');
    expect(pendingAttempt.cookieHeader).not.toContain('bs_session=');

    // Step 2: Admin signs in, sees pending badge on nav-users, opens /users, and approves Harry as Triager
    const harryUid = `devu_${Buffer.from('harry.clodi@gmail.com', 'utf8').toString('hex').slice(0, 16)}`;
    await page.goto(`${cluster.adminUrl}/login`);
    await page.getByTestId('dev-signin-btn').click();
    await expect(page.getByTestId('pending-users-badge')).toHaveText('1');

    await page.getByTestId('nav-users').click();
    await expect(page.getByTestId('pending-requests-section')).toContainText(
      'harry.clodi@gmail.com',
    );
    await page.getByTestId(`approve-role-${harryUid}`).selectOption(UserRole.Triager);
    await page.getByTestId(`approve-user-${harryUid}`).click();
    await expect(page.getByTestId('users-notice')).toContainText(
      'Approved harry.clodi@gmail.com as triager.',
    );

    // Step 3: Harry signs in successfully (201), reads bugs (200), denied /users & project creation (403)
    const harrySession = await attemptLogin('dev-user:harry.clodi@gmail.com');
    expect(harrySession.status).toBe(201);

    const harryBugsRes = await fetch(`${cluster.apiUrl}/api/v1/bugs`, {
      headers: { Cookie: harrySession.cookieHeader },
    });
    expect(harryBugsRes.status).toBe(200);

    const harryUsersRes = await fetch(`${cluster.apiUrl}/api/v1/users`, {
      headers: { Cookie: harrySession.cookieHeader },
    });
    expect(harryUsersRes.status).toBe(403);

    const harryCsrf = String(harrySession.body['csrfToken'] ?? '');
    const harryCreateProjRes = await fetch(`${cluster.apiUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: harrySession.cookieHeader,
        'X-CSRF-Token': harryCsrf,
      },
      body: JSON.stringify({ name: 'Triager Blocked Project', platform: BugPlatform.Web }),
    });
    expect(harryCreateProjRes.status).toBe(403);

    // Step 4: Admin switches to Members tab & suspends Harry via UI -> live session immediately gets 401 on /api/auth/me
    await page.getByTestId('users-tab-pre_approve').click();
    await expect(page.getByTestId('invite-user-form')).toBeVisible();
    await page.getByTestId('users-tab-members').click();
    await expect(page.getByTestId('users-table')).toBeVisible();
    await page.getByTestId(`suspend-user-${harryUid}`).click();
    await expect(page.getByTestId('users-notice')).toContainText(
      'Suspended harry.clodi@gmail.com and revoked active sessions.',
    );

    const meAfterSuspend = await fetch(`${cluster.apiUrl}/api/auth/me`, {
      headers: { Cookie: harrySession.cookieHeader },
    });
    expect(meAfterSuspend.status).toBe(401);

    await assertZeroBrowserErrors(page, diag);
  });

  test('7. Self-Dogfooding: embedded <bug-smasher-widget> mounts on Admin Web and submits a bug against itself', async ({
    page,
  }) => {
    const diag = await attachDiagnosticsTracker(page);

    await page.goto(`${cluster.adminUrl}/login`);
    await page.getByTestId('dev-signin-btn').click();
    await expect(page.getByTestId('bug-queue-table')).toBeVisible();

    const trigger = page.locator('bug-smasher-widget .bs-trigger');
    await expect(trigger).toBeVisible();
    await trigger.click();

    const dialog = page.locator('bug-smasher-widget dialog.bs-dialog');
    await expect(dialog).toBeVisible();

    // Verify widget inherits host --bug-smasher-* tokens and syncs light/dark theme dynamically
    const widgetTokenState = await page.evaluate(() => {
      const widget = document.querySelector('bug-smasher-widget');
      const rootStyle = getComputedStyle(document.documentElement);
      const widgetStyle = widget ? getComputedStyle(widget) : null;
      return {
        resolvedTheme: widget?.getAttribute('data-resolved-theme'),
        rootAccent: rootStyle.getPropertyValue('--bug-smasher-color-accent').trim(),
        widgetAccent: widgetStyle?.getPropertyValue('--bug-smasher-color-accent').trim(),
        hasPartAttr: Boolean(widget?.shadowRoot?.querySelector('[part]')),
      };
    });
    expect(widgetTokenState.rootAccent.length).toBeGreaterThan(0);
    expect(widgetTokenState.widgetAccent).toBe(widgetTokenState.rootAccent);
    expect(widgetTokenState.hasPartAttr).toBe(false);
    expect(widgetTokenState.resolvedTheme).toMatch(/^(light|dark)$/);
    await expect(page.locator('bug-smasher-widget [data-testid="bs-profile-strip"]')).toContainText(
      'DOM + CSS',
    );
    await expect(page.locator('bug-smasher-widget [data-badge="wasm"]')).toBeHidden();
    await expect(page.locator('bug-smasher-widget [data-mode="full_viewport"]')).toContainText(
      'Full Page',
    );
    await expect(page.locator('bug-smasher-widget [data-mode="pick_object"]')).toContainText(
      'Pick Element',
    );
    await expect(page.locator('bug-smasher-widget input[type="checkbox"]')).toHaveCount(0);
    await expect(page.locator('bug-smasher-widget .bs-preview')).toHaveCount(0);

    // Zero-default selection on open
    for (const mode of ['full_viewport', 'pick_object', 'group_marquee']) {
      await expect(page.locator(`bug-smasher-widget [data-mode="${mode}"]`)).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    }
    const selectedChips = page.locator(
      'bug-smasher-widget [data-testid="bs-selected-object-chip"]',
    );
    await expect(selectedChips).toHaveCount(0);

    // Single Full Page invariant: clicking Full Page twice yields at most 1 full_page item
    await page.locator('bug-smasher-widget [data-mode="full_viewport"]').click();
    await expect(
      page.locator(
        'bug-smasher-widget [data-testid="bs-selected-object-chip"][data-selection-kind="full_page"]',
      ),
    ).toHaveCount(1);
    await page.locator('bug-smasher-widget [data-mode="full_viewport"]').click();
    await expect(
      page.locator(
        'bug-smasher-widget [data-testid="bs-selected-object-chip"][data-selection-kind="full_page"]',
      ),
    ).toHaveCount(1);

    // Multi-pick alongside Full Page: pick two DOM elements, then discard one
    await page.locator('bug-smasher-widget [data-mode="pick_object"]').click();
    await expect(dialog).toBeHidden();
    await page.getByTestId('bug-count').click();
    await expect(dialog).toBeVisible();
    await expect(selectedChips).toHaveCount(2);

    await page.locator('bug-smasher-widget [data-mode="pick_object"]').click();
    await expect(dialog).toBeHidden();
    await page.getByTestId('bug-filter-toolbar').click({ position: { x: 24, y: 24 } });
    await expect(dialog).toBeVisible();
    await expect(selectedChips).toHaveCount(3);

    await page
      .locator(
        'bug-smasher-widget [data-testid="bs-selected-object-chip"][data-selection-kind="element"] [data-testid="bs-remove-object-btn"]',
      )
      .last()
      .click();
    await expect(selectedChips).toHaveCount(2);

    await page
      .locator('bug-smasher-widget #bs-title-input')
      .fill('Self-dogfooded admin filter spacing tweak');
    await page
      .locator('bug-smasher-widget #bs-description-input')
      .fill('Submitted directly from Bug Smasher Admin using its own widget.');
    await page.locator('bug-smasher-widget button[data-priority="p5"]').click();
    await expect(page.locator('bug-smasher-widget .bs-priority-desc')).toContainText('Trivial');
    await page.locator('bug-smasher-widget button[type="submit"]').click();

    await expect(dialog).toBeHidden();
    const toast = page.locator('bug-smasher-widget .bs-toast');
    const toastTextEl = page.locator('bug-smasher-widget .bs-toast-text');
    await expect(toast).toBeVisible();
    await expect(toastTextEl).toHaveText(/^Submitted! Bug ID: /);
    const toastText = (await toastTextEl.textContent()) ?? '';
    const selfBugId = toastText.replace('Submitted! Bug ID:', '').trim();

    await expect(
      page.locator('bug-smasher-widget [data-testid="bs-toast-detail-link"]'),
    ).toHaveAttribute('href', `${cluster.adminUrl}/bugs/${selfBugId}`);

    await expect(page.getByTestId(`bug-row-${selfBugId}`)).toContainText(
      'Self-dogfooded admin filter spacing tweak',
    );

    // Verify Web Full Page captured <html> DOM + computed CSS descriptor matching Pick Element depth
    const selfBugDetailRes = await page.request.get(`${cluster.adminUrl}/api/v1/bugs/${selfBugId}`);
    expect(selfBugDetailRes.status()).toBe(200);
    const selfBugJson = (await selfBugDetailRes.json()) as {
      captureTarget?: {
        objects?: Array<{
          id: string;
          tagName?: string;
          computedStyles?: Record<string, string>;
        }>;
      };
    };
    const fullPageObj = selfBugJson.captureTarget?.objects?.find(
      (obj) => obj.id === 'full_page:document',
    );
    expect(fullPageObj).toBeDefined();
    expect(fullPageObj?.tagName).toBe('html');
    expect(Object.keys(fullPageObj?.computedStyles ?? {}).length).toBeGreaterThan(0);
    await assertZeroBrowserErrors(page, diag);
  });

  test('8. Responsive Mobile (Pixel 8a 412x915) & Tablet (768x1024): swipeable drawer, no horizontal overflow, non-overlapping pills', async ({
    page,
  }) => {
    const diag = await attachDiagnosticsTracker(page);

    const assertNoHorizontalOverflow = async (label: string): Promise<void> => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth, `${label} overflow`).toBeLessThanOrEqual(
        overflow.innerWidth + 1,
      );
    };

    // Pixel 8a viewport (412 x 915)
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto(`${cluster.adminUrl}/login`);
    await expect(page.getByTestId('dev-signin-btn')).toBeVisible();
    await assertNoHorizontalOverflow('mobile /login');

    await page.getByTestId('dev-signin-btn').click();
    await expect(page.getByTestId('bug-queue-table')).toBeVisible();
    await expect(page.getByTestId('mobile-nav-open-btn')).toBeVisible();
    await expect(page.locator('.bs-sidebar')).toHaveCount(0);
    await assertNoHorizontalOverflow('mobile /bugs');

    // Verify OS text-scale opt-in meta tag & no hardcoded 14px root font-size
    const textScaleInfo = await page.evaluate(() => ({
      metaContent:
        document.querySelector('meta[name="text-scale"]')?.getAttribute('content') ?? null,
      rootFontSize: getComputedStyle(document.documentElement).fontSize,
    }));
    expect(textScaleInfo.metaContent).toBe('scale');
    expect(textScaleInfo.rootFontSize).not.toBe('14px');

    // Secondary filters start collapsed on Pixel 8a so Bug Queue stays above the fold
    const filtersDisclosure = page.getByTestId('filters-disclosure');
    await expect(filtersDisclosure).not.toHaveAttribute('open', '');
    await page.getByTestId('toggle-filters-btn').click();
    await expect(page.getByTestId('filter-platform')).toBeVisible();
    await page.getByTestId('toggle-filters-btn').click();
    await expect(filtersDisclosure).not.toHaveAttribute('open', '');

    // Confirm bottom-left Logs pill and right-docked Report Bug trigger do not overlap
    const diagPillBox = await page.getByTestId('local-diagnostics-toggle').boundingBox();
    const widgetTriggerBox = await page.locator('bug-smasher-widget .bs-trigger').boundingBox();
    expect(diagPillBox).not.toBeNull();
    expect(widgetTriggerBox).not.toBeNull();
    const overlaps = !(
      diagPillBox!.x + diagPillBox!.width <= widgetTriggerBox!.x ||
      widgetTriggerBox!.x + widgetTriggerBox!.width <= diagPillBox!.x ||
      diagPillBox!.y + diagPillBox!.height <= widgetTriggerBox!.y ||
      widgetTriggerBox!.y + widgetTriggerBox!.height <= diagPillBox!.y
    );
    expect(overlaps).toBe(false);

    // Open hamburger drawer & verify Settings link exists while Theme Switcher is NOT in sidebar
    await page.getByTestId('mobile-nav-open-btn').click();
    await expect(page.locator('#mobile-nav-drawer')).toHaveAttribute('open', '');
    await page.waitForFunction(
      () => (document.querySelector('.bs-nav-drawer-scroller')?.scrollLeft ?? 999) < 2,
    );
    await expect(page.getByTestId('theme-switcher-toggle')).toHaveCount(0);
    await expect(page.getByTestId('nav-settings')).toBeVisible();
    await page.getByTestId('mobile-nav-close-btn').click();
    await expect(page.locator('#mobile-nav-drawer')).not.toHaveAttribute('open', '');

    // Open mobile navigation drawer & navigate to Projects, MCP Console, Users, and Settings
    const navSections: Array<{ testId: string; expectTestId: string; label: string }> = [
      { testId: 'nav-projects', expectTestId: 'projects-tablist', label: 'mobile /projects' },
      { testId: 'nav-mcp', expectTestId: 'mcp-endpoint-badge', label: 'mobile /mcp' },
      { testId: 'nav-users', expectTestId: 'users-tablist', label: 'mobile /users' },
      { testId: 'nav-settings', expectTestId: 'theme-switcher-inline', label: 'mobile /settings' },
    ];
    for (const section of navSections) {
      await page.getByTestId('mobile-nav-open-btn').click();
      await expect(page.locator('#mobile-nav-drawer')).toHaveAttribute('open', '');
      await page.getByTestId(section.testId).click();
      await expect(page.locator('#mobile-nav-drawer')).not.toHaveAttribute('open', '');
      await expect(page.getByTestId(section.expectTestId)).toBeVisible();
      await assertNoHorizontalOverflow(section.label);
    }

    // Navigate to Bug Detail on Pixel 8a and verify zero horizontal overflow across tabs
    await page.getByTestId('mobile-nav-open-btn').click();
    await page.getByTestId('nav-bugs').click();
    await page.getByTestId(`bug-link-${singlePickBugId}`).click();
    await expect(page.getByTestId('bug-detail-title')).toBeVisible();
    for (const tabId of ['overview', 'app_logs', 'network', 'wasm', 'comments']) {
      await page.getByTestId(`tab-${tabId}`).click();
      await assertNoHorizontalOverflow(`mobile /bugs/:id tab=${tabId}`);
    }

    // Verify <bug-smasher-widget> responsiveness across 5 viewports:
    // narrow phone (320x568), Pixel 8a portrait (412x915), Pixel 8a landscape (915x412),
    // tablet portrait (768x1024), and desktop (1280x720)
    const widgetDialog = page.locator('bug-smasher-widget dialog.bs-dialog');
    const widgetViewports = [
      { name: 'narrow-320x568', width: 320, height: 568 },
      { name: 'mobile-390x844', width: 390, height: 844 },
      { name: 'pixel8a-portrait', width: 412, height: 915 },
      { name: 'pixel8a-landscape', width: 915, height: 412 },
      { name: 'tablet-768x1024', width: 768, height: 1024 },
      { name: 'desktop-1280x720', width: 1280, height: 720 },
    ] as const;

    for (const vp of widgetViewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await assertNoHorizontalOverflow(`host ${vp.name}`);

      const triggerBox = await page.locator('bug-smasher-widget .bs-trigger').boundingBox();
      expect(triggerBox, `trigger visible on ${vp.name}`).not.toBeNull();
      if (vp.width <= 360) {
        expect(triggerBox!.width, `compact trigger on ${vp.name}`).toBeLessThanOrEqual(64);
      }

      await page.locator('bug-smasher-widget .bs-trigger').click();
      await expect(widgetDialog).toBeVisible();
      await expect
        .poll(async () => {
          const box = await widgetDialog.boundingBox();
          if (!box) {
            return Number.POSITIVE_INFINITY;
          }
          return Math.max(
            box.x < -1 ? Math.abs(box.x) : 0,
            box.y < -1 ? Math.abs(box.y) : 0,
            box.x + box.width - (vp.width + 1),
            box.y + box.height - (vp.height + 1),
          );
        })
        .toBeLessThanOrEqual(1);

      const metrics = await page.evaluate(() => {
        const w = document.querySelector('bug-smasher-widget');
        const sr = w?.shadowRoot;
        const dlg = sr?.querySelector<HTMLDialogElement>('dialog.bs-dialog');
        const body = sr?.querySelector<HTMLElement>('.bs-body');
        const header = sr?.querySelector<HTMLElement>('.bs-header');
        const footer = sr?.querySelector<HTMLElement>('.bs-footer');
        const dlgRect = dlg?.getBoundingClientRect();
        const modeBtns = Array.from(sr?.querySelectorAll<HTMLElement>('.bs-mode-btn') ?? []);
        const prioBtns = Array.from(sr?.querySelectorAll<HTMLElement>('.bs-priority-btn') ?? []);
        return {
          dialogOverflowX: (dlg?.scrollWidth ?? 0) > (dlg?.clientWidth ?? 0) + 1,
          bodyOverflowX: (body?.scrollWidth ?? 0) > (body?.clientWidth ?? 0) + 1,
          headerHeight: header?.getBoundingClientRect().height ?? 0,
          footerHeight: footer?.getBoundingClientRect().height ?? 0,
          dialogLeft: dlgRect?.left ?? 0,
          dialogRight: dlgRect?.right ?? 0,
          dialogBottom: dlgRect?.bottom ?? 0,
          dialogTop: dlgRect?.top ?? 0,
          modeOverflow: modeBtns.some((b) => b.scrollWidth > b.clientWidth + 1),
          prioOverflow: prioBtns.some((b) => b.scrollWidth > b.clientWidth + 1),
          modesInsideDialog: modeBtns.every((b) => {
            const r = b.getBoundingClientRect();
            return dlgRect ? r.left >= dlgRect.left - 1 && r.right <= dlgRect.right + 1 : false;
          }),
          priosInsideDialog: prioBtns.every((b) => {
            const r = b.getBoundingClientRect();
            return dlgRect ? r.left >= dlgRect.left - 1 && r.right <= dlgRect.right + 1 : false;
          }),
        };
      });

      expect(metrics.dialogOverflowX, `dialog overflowX on ${vp.name}`).toBe(false);
      expect(metrics.bodyOverflowX, `body overflowX on ${vp.name}`).toBe(false);
      expect(metrics.modeOverflow, `mode button overflow on ${vp.name}`).toBe(false);
      expect(metrics.prioOverflow, `priority button overflow on ${vp.name}`).toBe(false);
      expect(metrics.modesInsideDialog, `modes inside dialog on ${vp.name}`).toBe(true);
      expect(metrics.priosInsideDialog, `priorities inside dialog on ${vp.name}`).toBe(true);

      if (vp.name === 'pixel8a-portrait') {
        expect(Math.abs(metrics.dialogBottom - vp.height)).toBeLessThanOrEqual(2);
        expect(metrics.dialogTop, 'bottom sheet leaves top backdrop on Pixel 8a').toBeGreaterThan(
          20,
        );
      } else if (vp.name === 'pixel8a-landscape') {
        expect(
          metrics.headerHeight + metrics.footerHeight,
          'compact chrome on short landscape',
        ).toBeLessThanOrEqual(116);
      } else if (vp.width >= 768) {
        expect(Math.abs(metrics.dialogRight - vp.width)).toBeLessThanOrEqual(2);
      }

      await page.locator('bug-smasher-widget .bs-close-btn').click();
      await expect(widgetDialog).toBeHidden();
    }

    // Tablet viewport (768 x 1024)
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.getByTestId('mobile-nav-open-btn').click();
    await expect(page.locator('#mobile-nav-drawer')).toHaveAttribute('open', '');
    await page.getByTestId('nav-bugs').click();
    await expect(page.getByTestId('bug-queue-table')).toBeVisible();
    await assertNoHorizontalOverflow('tablet /bugs');

    await assertZeroBrowserErrors(page, diag);
  });

  test('passes WCAG AA contrast, target-size, landmark, overlap, and keyboard-shortcut audits', async ({
    page,
  }) => {
    const diag = await attachDiagnosticsTracker(page);

    // Seed one bug report so /bugs and /bugs/:id are fully populated
    const seedRes = await page.request.post(`${cluster.apiUrl}/api/v1/ingest/bugs`, {
      headers: {
        'content-type': 'application/json',
        'x-bug-smasher-key': cluster.demoProject.ingestKey,
        origin: cluster.demoUrl,
      },
      data: {
        title: 'A11y and keyboard audit bug',
        description: 'Verifies contrast, target sizes, landmarks, and keyboard shortcuts.',
        priority: BugPriority.P2,
        severity: BugSeverity.High,
        platform: BugPlatform.Web,
        environment: {
          platform: BugPlatform.Web,
          viewportWidth: 1440,
          viewportHeight: 960,
          url: `${cluster.adminUrl}/mcp`,
        },
        tags: ['a11y', 'keyboard'],
        artifacts: [],
      },
    });
    expect(seedRes.ok()).toBe(true);
    const seeded = (await seedRes.json()) as IngestBugResponse;

    const auditA11y = async (label: string, theme: 'dark' | 'light'): Promise<void> => {
      await page.evaluate((t) => {
        document.documentElement.classList.toggle('dark', t === 'dark');
        document.documentElement.dataset.theme = t;
      }, theme);
      await page.waitForTimeout(300);

      const report = await page.evaluate(() => {
        const parseRgb = (str: string): [number, number, number, number] | null => {
          const m = str.match(/rgba?\(([^)]+)\)/);
          if (!m || !m[1]) return null;
          const parts = m[1]
            .split(/[,\s/]+/)
            .filter(Boolean)
            .map(Number);
          return parts.length >= 3 && !parts.some(Number.isNaN)
            ? [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1]
            : null;
        };
        const blend = (
          fg: [number, number, number, number],
          bg: [number, number, number],
        ): [number, number, number] => [
          Math.round(fg[0] * fg[3] + bg[0] * (1 - fg[3])),
          Math.round(fg[1] * fg[3] + bg[1] * (1 - fg[3])),
          Math.round(fg[2] * fg[3] + bg[2] * (1 - fg[3])),
        ];
        const lum = ([r, g, b]: [number, number, number]): number => {
          const c = [r, g, b].map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
        };
        const ratio = (a: [number, number, number], b: [number, number, number]): number =>
          (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
        const effBg = (el: Element): [number, number, number] => {
          const chain: Array<[number, number, number, number]> = [];
          let cur: Element | null = el;
          while (cur) {
            const bg = parseRgb(getComputedStyle(cur).backgroundColor);
            if (bg && bg[3] > 0) chain.unshift(bg);
            cur = cur.parentElement;
          }
          let acc: [number, number, number] = [255, 255, 255];
          for (const layer of chain) acc = blend(layer, acc);
          return acc;
        };

        const contrastFails: Array<{
          tag: string;
          cls: string;
          text: string;
          ratio: number;
          required: number;
        }> = [];
        const smallTargets: Array<{
          tag: string;
          cls: string;
          text: string;
          w: number;
          h: number;
        }> = [];

        for (const el of Array.from(document.querySelectorAll('*'))) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const st = getComputedStyle(el);
          if (
            st.visibility === 'hidden' ||
            st.display === 'none' ||
            Number(st.opacity) === 0 ||
            el.closest('.bs-sr-only, .bs-skip-link')
          ) {
            continue;
          }
          const txt = Array.from(el.childNodes)
            .filter((n) => n.nodeType === 3)
            .map((n) => (n.textContent ?? '').trim())
            .join(' ')
            .trim();
          if (txt && !el.closest('[aria-hidden="true"]') && !el.matches(':disabled')) {
            const fgRgba = parseRgb(st.color);
            if (fgRgba) {
              const bg = effBg(el);
              const fg = blend(fgRgba, bg);
              const r = ratio(fg, bg);
              const fs = parseFloat(st.fontSize);
              const fw = parseInt(st.fontWeight, 10) || 400;
              const req = fs >= 24 || (fs >= 18.66 && fw >= 700) ? 3.0 : 4.5;
              if (r < req) {
                contrastFails.push({
                  tag: el.tagName.toLowerCase(),
                  cls: String(el.className).slice(0, 60),
                  text: txt.slice(0, 30),
                  ratio: Math.round(r * 100) / 100,
                  required: req,
                });
              }
            }
          }
          if (
            el.matches('button, a[href], select, textarea, [role="tab"]') &&
            (rect.width < 24 || rect.height < 24)
          ) {
            smallTargets.push({
              tag: el.tagName.toLowerCase(),
              cls: String(el.className).slice(0, 40),
              text: (el.textContent ?? '').trim().slice(0, 20),
              w: Math.round(rect.width),
              h: Math.round(rect.height),
            });
          }
        }
        return {
          title: document.title,
          mainCount: document.querySelectorAll('main#main-content').length,
          h1Count: document.querySelectorAll('h1').length,
          contrastFails,
          smallTargets,
        };
      });

      expect(report.mainCount, `${label} (${theme}) main#main-content`).toBe(1);
      expect(report.h1Count, `${label} (${theme}) single h1`).toBe(1);
      expect(report.contrastFails, `${label} (${theme}) contrast fails`).toEqual([]);
      expect(report.smallTargets, `${label} (${theme}) small targets`).toEqual([]);
    };

    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(`${cluster.adminUrl}/login`);
    await expect(page).toHaveTitle('Sign In | Bug Smasher');
    await auditA11y('/login', 'dark');
    await auditA11y('/login', 'light');

    // Sign in via Enter inside dev login form
    await page.locator('#dev-login-email').fill('pete@bugsmasher.dev');
    await page.locator('#dev-login-email').press('Enter');
    await page.waitForURL('**/bugs');
    await expect(page).toHaveTitle('Bug Queue | Bug Smasher');

    // Verify skip link exists
    await expect(page.locator('a.bs-skip-link')).toHaveAttribute('href', '#main-content');

    // Verify Local Logs pill does NOT overlap Sign Out button on desktop
    const pillBox = await page.getByTestId('local-diagnostics-toggle').boundingBox();
    const logoutBox = await page.getByTestId('logout-btn').boundingBox();
    expect(pillBox).not.toBeNull();
    expect(logoutBox).not.toBeNull();
    const overlaps =
      pillBox!.x < logoutBox!.x + logoutBox!.width &&
      pillBox!.x + pillBox!.width > logoutBox!.x &&
      pillBox!.y < logoutBox!.y + logoutBox!.height &&
      pillBox!.y + pillBox!.height > logoutBox!.y;
    expect(overlaps, 'Local Logs pill must not overlap Sign Out button').toBe(false);

    // /bugs audit (dark & light) + '/' search focus & Esc clear
    await auditA11y('/bugs', 'dark');
    await auditA11y('/bugs', 'light');
    await page.keyboard.press('/');
    await expect(page.getByTestId('filter-search')).toBeFocused();
    await page.keyboard.type('audit');
    await expect(page.getByTestId('filter-search')).toHaveValue('audit');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('filter-search')).toHaveValue('');

    // /bugs/:id audit + Ctrl+Enter comment submission
    await page.getByTestId(`bug-link-${seeded.bugId}`).click();
    await expect(page.getByTestId('bug-detail-title')).toBeVisible();
    await expect(page).toHaveTitle('Bug Detail | Bug Smasher');
    await auditA11y('/bugs/:id', 'dark');
    await auditA11y('/bugs/:id', 'light');
    await page.getByTestId('tab-comments').click();
    await page.getByTestId('comment-input').fill('Submitted via Ctrl+Enter');
    await page.getByTestId('comment-input').press('Control+Enter');
    await expect(page.getByTestId('comments-panel')).toContainText('Submitted via Ctrl+Enter');

    // /projects audit across tabbed views + Enter adds origin
    await page.getByTestId('nav-projects').click();
    await expect(page.getByTestId('new-origin-input')).toBeVisible();
    await expect(page).toHaveTitle('Projects & Widgets | Bug Smasher');
    await auditA11y('/projects (credentials)', 'dark');
    await auditA11y('/projects (credentials)', 'light');
    await page.getByTestId('new-origin-input').fill('https://kbd-origin.example.com');
    await page.getByTestId('new-origin-input').press('Enter');
    await expect(page.getByTestId('allowed-origins-list')).toContainText(
      'https://kbd-origin.example.com',
    );
    await page.getByTestId('projects-tab-configurator').click();
    await auditA11y('/projects (configurator)', 'dark');
    await auditA11y('/projects (configurator)', 'light');
    await page.getByTestId('projects-tab-snippets').click();
    await auditA11y('/projects (snippets)', 'dark');
    await auditA11y('/projects (snippets)', 'light');

    // /mcp audit across tabbed views + Ctrl+Enter executes playground tool + Esc closes diagnostics & theme panel
    await page.getByTestId('nav-mcp').click();
    await expect(page.getByTestId('mcp-endpoint-badge')).toBeVisible();
    await expect(page).toHaveTitle('MCP Console | Bug Smasher');
    await auditA11y('/mcp (api_keys)', 'dark');
    await auditA11y('/mcp (api_keys)', 'light');
    await page.getByTestId('mcp-tab-client_setup').click();
    await auditA11y('/mcp (client_setup)', 'dark');
    await auditA11y('/mcp (client_setup)', 'light');
    await page.getByTestId('mcp-tab-playground').click();
    await auditA11y('/mcp (playground)', 'dark');
    await auditA11y('/mcp (playground)', 'light');
    await page.getByTestId('mcp-args-textarea').click();
    await page.getByTestId('mcp-args-textarea').press('Control+Enter');
    await expect(page.getByTestId('mcp-tool-output')).toBeVisible();

    // Local diagnostics drawer: ArrowRight switches tabs, Esc closes
    await page.getByTestId('local-diagnostics-toggle').click();
    await expect(page.getByTestId('local-diagnostics-drawer')).toBeVisible();
    await page.getByTestId('local-diag-tab-logs').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('local-diag-tab-network')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('local-diagnostics-drawer')).toBeHidden();

    // Theme Switcher is NOT rendered outside Settings (bug_8a9712dd7dd046a3)
    await expect(page.getByTestId('theme-switcher-toggle')).toHaveCount(0);

    // /users audit across tabbed views
    await page.getByTestId('nav-users').click();
    await expect(page.getByTestId('users-tablist')).toBeVisible();
    await expect(page).toHaveTitle('Users & Roles | Bug Smasher');
    await auditA11y('/users (pending)', 'dark');
    await auditA11y('/users (pending)', 'light');
    await page.getByTestId('users-tab-members').click();
    await expect(page.getByTestId('users-table')).toBeVisible();
    await auditA11y('/users (members)', 'dark');
    await auditA11y('/users (members)', 'light');
    await page.getByTestId('users-tab-pre_approve').click();
    await expect(page.getByTestId('invite-user-form')).toBeVisible();
    await auditA11y('/users (pre_approve)', 'dark');
    await auditA11y('/users (pre_approve)', 'light');

    // /settings audit + inline theme switcher (bug_8a9712dd7dd046a3)
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('theme-switcher-inline')).toBeVisible();
    await expect(page).toHaveTitle('Settings | Bug Smasher');
    await auditA11y('/settings', 'dark');
    await auditA11y('/settings', 'light');
    await page.getByTestId('theme-mode-light').click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    // Reload under dark OS preference with stored Light preference to verify pre-paint theme-init.js
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await expect(page.getByTestId('theme-switcher-inline')).toBeVisible();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.getByTestId('theme-mode-dark').click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Draggable Debug Logs pill (bug_7dfe176690bc403d) + WCAG 2.2 SC 2.5.7 non-drag alternatives
    const pill = page.getByTestId('local-diagnostics-toggle');
    const beforeBox = await pill.boundingBox();
    expect(beforeBox).not.toBeNull();
    await page.mouse.move(
      beforeBox!.x + beforeBox!.width / 2,
      beforeBox!.y + beforeBox!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      beforeBox!.x + beforeBox!.width / 2 + 180,
      beforeBox!.y + beforeBox!.height / 2 - 120,
      {
        steps: 8,
      },
    );
    await page.mouse.up();
    await expect(page.getByTestId('local-diagnostics-drawer')).toBeHidden();
    const afterBox = await pill.boundingBox();
    expect(afterBox!.x - beforeBox!.x).toBeGreaterThan(100);
    expect(beforeBox!.y - afterBox!.y).toBeGreaterThan(60);

    // Reset button position from Settings
    await page.getByTestId('settings-reset-diag-pos-btn').click();
    await expect(pill).not.toHaveClass(/bs-diag-pill-custom-pos/);
    await expect
      .poll(async () => Math.abs(((await pill.boundingBox())?.x ?? -999) - beforeBox!.x))
      .toBeLessThan(10);

    // Single-pointer corner-snap and keyboard arrow nudge (SC 2.5.7)
    await page.getByTestId('settings-diag-snap-top-right').click();
    await expect(pill).toHaveClass(/bs-diag-pill-custom-pos/);
    const snappedBox = await pill.boundingBox();
    expect(snappedBox!.y).toBeLessThan(40);
    expect(snappedBox!.x).toBeGreaterThan(beforeBox!.x);

    await page.getByTestId('settings-diag-snap-bottom-left').click();
    await expect(pill).not.toHaveClass(/bs-diag-pill-custom-pos/);

    await pill.focus();
    await page.keyboard.press('ArrowRight');
    await expect(pill).toHaveClass(/bs-diag-pill-custom-pos/);
    await page.keyboard.press('Home');
    await expect(pill).not.toHaveClass(/bs-diag-pill-custom-pos/);

    // Ad hoc Feature Report creation directly in Bug Smasher Admin (including reactive Bug Smasher Widget target)
    await page.getByTestId('nav-bugs').click();
    await page.getByTestId('open-create-report-btn').click();
    await expect(page.getByTestId('create-report-dialog')).toHaveAttribute('open', '');
    await expect(page.getByTestId('adhoc-source-badge')).toContainText('Admin App');
    await page
      .getByTestId('adhoc-project-select')
      .selectOption({ label: 'Bug Smasher Admin (web)' });
    await expect(page.getByTestId('adhoc-target-select')).toBeVisible();
    await page.getByTestId('adhoc-target-select').selectOption('Bug Smasher Widget');
    await auditA11y('create-report-dialog', 'dark');
    await auditA11y('create-report-dialog', 'light');
    await page.getByTestId('adhoc-type-feature').click();
    await expect(page.getByTestId('adhoc-priority-p1')).toContainText('Must-Have');
    await page.getByTestId('adhoc-title-input').fill('Ad hoc admin feature request');
    // Plain Enter in Title does NOT submit
    await page.getByTestId('adhoc-title-input').press('Enter');
    await expect(page.getByTestId('create-report-dialog')).toHaveAttribute('open', '');
    await page.getByTestId('adhoc-description-input').fill('Created directly in Admin App.');
    await page.getByTestId('adhoc-description-input').press('Control+Enter');
    await expect(page.getByTestId('create-report-dialog')).toBeHidden();
    await expect(page.getByTestId('report-created-banner')).toContainText(
      'Ad hoc admin feature request',
    );
    await expect(page.getByTestId('bug-queue-table')).toContainText('Feature');
    await expect(page.getByTestId('bug-queue-table')).toContainText('Admin App');

    // Widget Feature mode, plain Enter safeguard, and Ctrl+Enter submit
    await page.locator('bug-smasher-widget .bs-trigger').click();
    await expect(page.locator('bug-smasher-widget dialog.bs-dialog')).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
    await expect(page.locator('bug-smasher-widget dialog.bs-dialog')).toBeHidden();

    await page.locator('bug-smasher-widget .bs-trigger').click();
    await page.locator('bug-smasher-widget [data-testid="bs-type-feature"]').click();
    await expect(
      page.locator('bug-smasher-widget [data-priority="p1"] .bs-priority-name'),
    ).toHaveText('Must-Have');
    await expect(page.locator('bug-smasher-widget [data-badge="logs"]')).toBeHidden();
    await page.locator('bug-smasher-widget #bs-title-input').fill('Widget feature plain enter');
    await page.locator('bug-smasher-widget #bs-title-input').press('Enter');
    await expect(page.locator('bug-smasher-widget dialog.bs-dialog')).toHaveAttribute('open', '');
    await page.locator('bug-smasher-widget #bs-description-input').fill('Submitted from keyboard');
    await page.locator('bug-smasher-widget #bs-description-input').press('Control+Enter');
    await expect(page.locator('bug-smasher-widget dialog.bs-dialog')).toBeHidden();
    await expect(page.locator('bug-smasher-widget .bs-toast')).toBeVisible();

    await assertZeroBrowserErrors(page, diag);
  });

  test('10. Cross-origin strict CSP + COEP: require-corp host: full 3-step upload succeeds when storage is allowed and surfaces actionable connect-src error when blocked', async ({
    page,
  }) => {
    const signedSecret = 'E2E_SIGNED_QUERY_TOKEN_DO_NOT_LEAK';
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const uploadedPaths: string[] = [];
    const realUploadUrlByArtifactId = new Map<string, string>();
    const createdBugIds: string[] = [];
    let hostUrl = '';

    // Cross-origin mock object-storage server (mirrors GCS signed PUT + CORS + CORP)
    const storageServer = http.createServer((req, res) => {
      const origin = req.headers.origin;
      if (origin === hostUrl) {
        res.setHeader('Access-Control-Allow-Origin', origin);
      }
      res.setHeader('Access-Control-Allow-Methods', 'PUT, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'PUT') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          void (async () => {
            const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
            const artifactId = decodeURIComponent(reqUrl.pathname.replace(/^\/upload\//, ''));
            const realUploadUrl = realUploadUrlByArtifactId.get(artifactId);
            if (!realUploadUrl) {
              res.writeHead(404, { 'Content-Type': 'text/plain' });
              res.end(`unknown artifactId: ${artifactId}`);
              return;
            }
            const body = Buffer.concat(chunks);
            const contentType = req.headers['content-type'] ?? 'application/octet-stream';
            const forwardResp = await fetch(realUploadUrl, {
              method: 'PUT',
              headers: { 'Content-Type': contentType },
              body,
            });
            const forwardText = await forwardResp.text();
            uploadedPaths.push(req.url ?? '');
            res.writeHead(forwardResp.status, { 'Content-Type': 'text/plain' });
            res.end(forwardText);
          })().catch((err: unknown) => {
            res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end(err instanceof Error ? err.message : String(err));
          });
        });
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise<void>((resolve) => storageServer.listen(0, '127.0.0.1', resolve));
    const storageUrl = `http://127.0.0.1:${(storageServer.address() as AddressInfo).port}`;

    // Cross-origin Gravitation-style host server with COEP: require-corp + COOP: same-origin + strict CSP
    let testProject!: { id: string; ingestKey: string };
    const hostServer = http.createServer((req, res) => {
      const reqPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      const allowStorage = reqPath === '/allowed';
      const connectSrc = allowStorage
        ? `'self' ${cluster.apiUrl} ${storageUrl}`
        : `'self' ${cluster.apiUrl}`;
      const csp = `default-src 'self'; script-src 'self' ${cluster.apiUrl}/sdk/; style-src 'self'; img-src 'self' data: blob:; connect-src ${connectSrc}; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`;
      res.setHeader('Content-Security-Policy', csp);
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (reqPath === '/loader.js') {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.writeHead(200);
        res.end(
          `import { mountBugSmasherWidget } from ${JSON.stringify(`${cluster.apiUrl}/sdk/bug-smasher-widget.mjs`)};
mountBugSmasherWidget({
  endpoint: ${JSON.stringify(cluster.apiUrl)},
  dashboardUrl: ${JSON.stringify(cluster.adminUrl)},
  projectId: ${JSON.stringify(testProject.id)},
  ingestKey: ${JSON.stringify(testProject.ingestKey)},
  captureConsole: true,
  captureNetwork: false,
  captureWasm: false,
});`,
        );
        return;
      }

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.writeHead(200);
      res.end(
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Strict CSP Host</title></head><body><h1>Strict CSP + COEP Host</h1><script type="module" src="/loader.js"></script></body></html>',
      );
    });
    await new Promise<void>((resolve) => hostServer.listen(0, '127.0.0.1', resolve));
    hostUrl = `http://127.0.0.1:${(hostServer.address() as AddressInfo).port}`;

    try {
      testProject = await cluster.bugService.createProject(
        {
          name: 'Strict CSP COEP Host',
          slug: 'strict-csp-coep-host',
          platform: BugPlatform.Web,
          widgetConfig: { allowedOrigins: [hostUrl] },
        },
        {
          id: 'e2e-csp-test',
          name: 'E2E CSP Test',
          type: CommentAuthorType.System,
        },
      );

      // Rewrite uploadGrant URLs in Step-1 response to point at our cross-origin storageServer
      // while letting Chromium execute the REAL cross-origin PUT under its REAL CSP policy.
      await page.route(`${cluster.apiUrl}/api/v1/ingest/bugs`, async (route) => {
        if (route.request().method() !== 'POST') {
          await route.continue();
          return;
        }
        const upstream = await route.fetch();
        const json = (await upstream.json()) as IngestBugResponse;
        createdBugIds.push(json.bugId);
        const rewrittenGrants = json.uploadGrants.map((grant) => {
          realUploadUrlByArtifactId.set(grant.artifactId, grant.uploadUrl);
          return {
            ...grant,
            uploadUrl: `${storageUrl}/upload/${encodeURIComponent(grant.artifactId)}?X-Goog-Signature=${signedSecret}`,
          };
        });
        await route.fulfill({
          response: upstream,
          json: { ...json, uploadGrants: rewrittenGrants },
        });
      });

      const violations: Array<{ directive: string; blockedURI: string }> = [];
      await page.addInitScript(() => {
        const list: Array<{ directive: string; blockedURI: string }> = [];
        (window as unknown as { __cspViolations: typeof list }).__cspViolations = list;
        document.addEventListener('securitypolicyviolation', (event) => {
          if (!event.sourceFile && !event.effectiveDirective.startsWith('connect-src')) {
            return;
          }
          list.push({ directive: event.effectiveDirective, blockedURI: event.blockedURI });
        });
      });

      // Case A: storageUrl allowed in connect-src -> full 3-step submit succeeds with 0 CSP violations
      await page.goto(`${hostUrl}/allowed`, { waitUntil: 'load' });
      await page.locator('bug-smasher-widget .bs-trigger').click();
      await page.locator('bug-smasher-widget input[type="file"]').setInputFiles({
        name: 'allowed.png',
        mimeType: 'image/png',
        buffer: pngBytes,
      });
      await page.locator('bug-smasher-widget #bs-title-input').fill('COEP CSP allowed upload');
      await page
        .locator('bug-smasher-widget #bs-description-input')
        .fill('Full 3-step submit succeeds cross-origin.');
      await page.locator('bug-smasher-widget button[type="submit"]').click();
      await expect(page.locator('bug-smasher-widget .bs-toast')).toBeVisible();
      violations.push(
        ...(await page.evaluate(
          () => (window as unknown as { __cspViolations: typeof violations }).__cspViolations ?? [],
        )),
      );
      expect(violations).toEqual([]);
      expect(uploadedPaths.length).toBeGreaterThan(0);
      const finalizedBug = await cluster.repository.getBugById(createdBugIds[0]!);
      expect(finalizedBug?.finalizedAt).toBeTruthy();
      expect(finalizedBug!.artifacts.length).toBeGreaterThan(0);
      expect(finalizedBug!.artifacts.every((a) => a.verified)).toBe(true);

      // Case B: storageUrl omitted from connect-src (Gravitation regression) -> actionable error & 0 leaked secrets
      await page.goto(`${hostUrl}/blocked-upload`, { waitUntil: 'load' });
      await page.locator('bug-smasher-widget .bs-trigger').click();
      await page.locator('bug-smasher-widget input[type="file"]').setInputFiles({
        name: 'blocked.png',
        mimeType: 'image/png',
        buffer: pngBytes,
      });
      await page.locator('bug-smasher-widget #bs-title-input').fill('COEP CSP blocked upload');
      await page
        .locator('bug-smasher-widget #bs-description-input')
        .fill('Storage origin missing from connect-src.');
      await page.locator('bug-smasher-widget button[type="submit"]').click();

      const statusEl = page.locator('bug-smasher-widget .bs-status');
      await expect(statusEl).toContainText(/was created, but uploading/i);
      await expect(statusEl).toContainText(storageUrl);
      await expect(statusEl).toContainText(/connect-src/i);
      await expect(statusEl).not.toContainText(signedSecret);

      const blockedViolations = await page.evaluate(
        () => (window as unknown as { __cspViolations: typeof violations }).__cspViolations ?? [],
      );
      expect(blockedViolations.some((v) => v.directive.startsWith('connect-src'))).toBe(true);
      const unfinalizedBug = await cluster.repository.getBugById(createdBugIds[1]!);
      expect(unfinalizedBug?.finalizedAt).toBeUndefined();
      expect(unfinalizedBug!.artifacts.every((a) => !a.verified)).toBe(true);
    } finally {
      await Promise.all([
        new Promise<void>((resolve) => hostServer.close(() => resolve())),
        new Promise<void>((resolve) => storageServer.close(() => resolve())),
      ]);
    }
  });
});
