// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  CaptureTargetSchema,
  CapturedObjectDescriptorSchema,
  LogLevel,
  ReportSource,
  ReportType,
  WidgetCorner,
  WidgetTheme,
  validateMagicBytes,
} from '@bug-smasher/shared';
import type { BoundingBox, CapturedObjectDescriptor, IngestBugRequest } from '@bug-smasher/shared';
import {
  BugSmasherClient,
  CanvasContextTracker,
  HostThemeValueKind,
  LogCapture,
  NetworkCapture,
  ObjectPicker,
  PickerMode,
  ResolvedWidgetTheme,
  RingBuffer,
  WasmCapture,
  WidgetCaptureMode,
  buildHostThemeCss,
  captureScreenshot,
  createFallbackPngBytes,
  describeDomElement,
  detectHostAppProfile,
  detectHostResolvedTheme,
  getCaptureModeSpecs,
  mountBugSmasherWidget,
  paintDomIntoCanvas,
  resolveSafeDashboardUrl,
  sanitizeHostThemeValue,
  sha256Hex,
  validateAttachedImage,
} from './index.js';
import { parseIngestBugResponse } from './client.js';
import { FULL_PAGE_OBJECT_ID, describeFullPageElement } from './object-picker.js';

function mockElementRect(element: Element, rect: BoundingBox): void {
  const domRect: DOMRect = {
    x: rect.x,
    y: rect.y,
    left: rect.x,
    top: rect.y,
    width: rect.width,
    height: rect.height,
    right: rect.x + rect.width,
    bottom: rect.y + rect.height,
    toJSON: () => rect,
  };
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: (): DOMRect => domRect,
  });
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('RingBuffer', () => {
  it('enforces bounded capacity and preserves chronological order', () => {
    const buffer = new RingBuffer<number>(3);
    buffer.push(1);
    buffer.push(2);
    buffer.push(3);
    buffer.push(4);
    buffer.push(5);

    expect(buffer.capacity).toBe(3);
    expect(buffer.size).toBe(3);
    expect(buffer.toArray()).toEqual([3, 4, 5]);
    expect(buffer.latest(2)).toEqual([4, 5]);

    buffer.clear();
    expect(buffer.size).toBe(0);
    expect(buffer.toArray()).toEqual([]);
  });

  it('rejects non-positive capacities', () => {
    expect(() => new RingBuffer<string>(0)).toThrow(RangeError);
    expect(() => new RingBuffer<string>(-2)).toThrow(RangeError);
  });
});

describe('LogCapture', () => {
  it('redacts PII in console logs and attributes and restores console on dispose', () => {
    const originalWarn = console.warn;
    const spyOriginal = vi.fn();
    console.warn = spyOriginal;

    const capture = new LogCapture({ maxEntries: 10, captureGlobalErrors: false });
    capture.install();

    console.warn('User alice@example.com failed with Bearer secretToken123');
    capture.log(LogLevel.Error, 'auth', 'Contact bob@corp.io', {
      token: 'super-secret',
      emailNote: 'carol@domain.org',
      retries: 3,
    });

    const entries = capture.getEntries();
    expect(entries).toHaveLength(2);
    expect(entries[0]?.level).toBe(LogLevel.Warn);
    expect(entries[0]?.message).not.toContain('alice@example.com');
    expect(entries[0]?.message).not.toContain('secretToken123');
    expect(entries[0]?.message).toContain('[REDACTED]');

    expect(entries[1]?.message).toBe('Contact [REDACTED]');
    expect(entries[1]?.attributes?.token).toBe('[REDACTED]');
    expect(entries[1]?.attributes?.emailNote).toBe('[REDACTED]');
    expect(entries[1]?.attributes?.retries).toBe(3);

    capture.dispose();
    expect(console.warn).toBe(spyOriginal);
    console.warn = originalWarn;
  });
});

describe('NetworkCapture', () => {
  it('captures fetch calls with redacted URL and headers and restores fetch cleanly on dispose', async () => {
    const originalFetch = globalThis.fetch;
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 201,
        headers: {
          'content-type': 'application/json',
          'set-cookie': 'sid=topsecret',
        },
      }),
    );
    globalThis.fetch = mockFetch;

    const capture = new NetworkCapture({
      maxEntries: 5,
      ignoreUrlPrefixes: ['https://ingest.example.test'],
    });
    capture.install();

    await globalThis.fetch('https://api.example.test/v1/items?token=abc123&page=2', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer my-jwt-token',
        'X-Trace-Id': 'trace-42',
      },
    });
    // Ignored endpoint should not be recorded
    await globalThis.fetch('https://ingest.example.test/api/v1/ingest/bugs', { method: 'POST' });

    const entries = capture.getEntries();
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry?.method).toBe('POST');
    expect(entry?.status).toBe(201);
    expect(entry?.url).toContain('token=%5BREDACTED%5D');
    expect(entry?.url).toContain('page=2');
    expect(entry?.requestHeaders?.Authorization).toBe('[REDACTED]');
    expect(entry?.requestHeaders?.['X-Trace-Id']).toBe('trace-42');
    expect(entry?.responseHeaders?.['set-cookie']).toBe('[REDACTED]');

    capture.dispose();
    expect(globalThis.fetch).toBe(mockFetch);
    globalThis.fetch = originalFetch;
  });
});

describe('WasmCapture', () => {
  it('aggregates registered WASM bridge diagnostics, memory, panics, and custom state', () => {
    const capture = new WasmCapture();
    const memory = new WebAssembly.Memory({ initial: 2 });

    const unregister = capture.registerWasmBridge({
      name: 'gravitation-sim',
      version: '0.4.2',
      memory,
      getDiagnostics: () =>
        JSON.stringify({
          modules: [
            {
              name: 'gravitation-sim',
              memoryBytes: 131072,
              memoryPages: 2,
              lastPanicMessage: 'overflow for user admin@example.com',
              lastPanicLocation: 'crates/sim/src/step.rs:88:9',
            },
          ],
          totalMemoryBytes: 131072,
          panicCount: 1,
          capturedAt: '2026-12-23T00:00:00.000Z',
          customState: {
            bodyCount: 4096,
            api_key: 'should-redact',
          },
          logs: [
            {
              timestamp: '2026-12-23T00:00:00.000Z',
              level: 'error',
              source: 'wasm:gravitation-sim',
              message: 'panic captured',
            },
          ],
        }),
      getStateSnapshot: () => ({
        tick: 9001,
        paused: false,
      }),
    });

    const summary = capture.captureWasmDiagnostics();
    expect(summary.modules).toHaveLength(1);
    expect(summary.modules[0]?.name).toBe('gravitation-sim');
    expect(summary.modules[0]?.version).toBe('0.4.2');
    expect(summary.modules[0]?.memoryBytes).toBe(131072);
    expect(summary.modules[0]?.memoryPages).toBe(2);
    expect(summary.modules[0]?.lastPanicMessage).toBe('overflow for user [REDACTED]');
    expect(summary.modules[0]?.lastPanicLocation).toBe('crates/sim/src/step.rs:88:9');
    expect(summary.totalMemoryBytes).toBe(131072);
    expect(summary.panicCount).toBe(1);
    expect(summary.customState?.['gravitation-sim.bodyCount']).toBe(4096);
    expect(summary.customState?.['gravitation-sim.tick']).toBe(9001);
    expect(summary.customState?.['gravitation-sim.paused']).toBe(false);
    expect(typeof summary.customState?.wasmSimdSupported).toBe('boolean');

    const logs = capture.consumeBridgeLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.level).toBe(LogLevel.Error);

    unregister();
    expect(capture.captureWasmDiagnostics().modules).toHaveLength(0);
  });
});

describe('ObjectPicker', () => {
  it('supports single DOM pick, Shift+Click group pick, and marquee drag with canvas provider', async () => {
    const picker = new ObjectPicker();

    const btnA = document.createElement('button');
    btnA.id = 'btn-alpha';
    btnA.textContent = 'Alpha';
    btnA.setAttribute('data-token', 'secret-val');
    btnA.setAttribute('aria-label', 'Launch Alpha');
    mockElementRect(btnA, { x: 20, y: 30, width: 100, height: 40 });

    const btnB = document.createElement('button');
    btnB.id = 'btn-beta';
    btnB.textContent = 'Beta';
    mockElementRect(btnB, { x: 150, y: 30, width: 100, height: 40 });

    const canvas = document.createElement('canvas');
    canvas.id = 'sim-canvas';
    mockElementRect(canvas, { x: 0, y: 0, width: 400, height: 300 });

    document.body.append(btnA, btnB, canvas);

    const canvasEntity: CapturedObjectDescriptor = {
      id: 'body-42',
      kind: CaptureTargetKind.CanvasObject,
      label: 'Star #42',
      boundingBox: { x: 180, y: 90, width: 32, height: 32 },
      attributes: { mass: '1.989e30', secret: 'hidden-secret' },
    };

    picker.registerObjectProvider({
      id: 'gravitation-scene',
      canvas,
      hitTest: (cx, cy) => (cx >= 180 && cx <= 212 && cy >= 90 && cy <= 122 ? canvasEntity : null),
      queryRect: (rect) =>
        rect.x <= 212 && rect.x + rect.width >= 180 && rect.y <= 122 && rect.y + rect.height >= 90
          ? [canvasEntity]
          : [],
    });

    // 1. Single DOM element pick
    const singlePromise = picker.pickSingle();
    btnA.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 }));
    const singleTarget = await singlePromise;
    expect(singleTarget).not.toBeNull();
    expect(singleTarget?.kind).toBe(CaptureTargetKind.DomElement);
    expect(singleTarget?.objects).toHaveLength(1);
    expect(singleTarget?.objects[0]?.selector).toBe('button#btn-alpha');
    expect(singleTarget?.objects[0]?.attributes['aria-label']).toBe('Launch Alpha');

    // 2. Shift+Click group pick
    const groupPromise = picker.pickGroup();
    btnA.dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true, clientX: 50, clientY: 50 }),
    );
    btnB.dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true, clientX: 180, clientY: 50 }),
    );
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const groupTarget = await groupPromise;
    expect(groupTarget).not.toBeNull();
    expect(groupTarget?.kind).toBe(CaptureTargetKind.MarqueeGroup);
    expect(groupTarget?.objects).toHaveLength(2);
    expect(groupTarget?.boundingBox).toEqual({ x: 20, y: 30, width: 230, height: 40 });

    // 3. Marquee drag intersecting DOM elements + registered Canvas scene object
    const marqueePromise = picker.start(PickerMode.Marquee);
    document.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 }),
    );
    document.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 260, clientY: 140 }),
    );
    document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 260, clientY: 140 }),
    );
    const marqueeTarget = await marqueePromise;

    expect(marqueeTarget).not.toBeNull();
    expect(marqueeTarget?.kind).toBe(CaptureTargetKind.MarqueeGroup);
    expect(marqueeTarget?.boundingBox).toEqual({ x: 10, y: 10, width: 250, height: 130 });

    const ids = marqueeTarget?.objects.map((o) => o.id) ?? [];
    expect(ids).toContain('dom:button#btn-alpha');
    expect(ids).toContain('dom:button#btn-beta');
    expect(ids).toContain('body-42');

    const capturedStar = marqueeTarget?.objects.find((o) => o.id === 'body-42');
    expect(capturedStar?.kind).toBe(CaptureTargetKind.CanvasObject);
    expect(capturedStar?.attributes.secret).toBe('[REDACTED]');
    expect(capturedStar?.attributes.mass).toBe('1.989e30');
  });
});

describe('Screenshot & SHA-256', () => {
  it('returns a valid PNG fallback in jsdom and computes valid 64-hex SHA-256 digests', async () => {
    const shot = await captureScreenshot();
    expect(shot.mimeType).toBe(ArtifactMimeType.Png);
    expect(validateMagicBytes(shot.bytes, ArtifactMimeType.Png)).toBe(true);

    const hash = await sha256Hex(shot.bytes);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('<bug-smasher-widget> and 2-step ingest submission', () => {
  it('opens dialog, switches modes, validates form, executes 2-step + finalize upload, and shows Bug ID', async () => {
    const fetchCalls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    let createdRequest: IngestBugRequest | undefined;
    const putContentTypes: string[] = [];

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      const headersRecord: Record<string, string> = {};
      if (init?.headers && !Array.isArray(init.headers) && !(init.headers instanceof Headers)) {
        for (const [k, v] of Object.entries(init.headers)) {
          if (typeof v === 'string') {
            headersRecord[k] = v;
          }
        }
      }
      fetchCalls.push({ url, method, headers: headersRecord });

      if (url.endsWith('/api/v1/ingest/bugs') && method === 'POST') {
        createdRequest = JSON.parse(String(init?.body)) as IngestBugRequest;
        return new Response(
          JSON.stringify({
            bugId: 'bug_abc123',
            status: BugStatus.Open,
            createdAt: '2026-12-23T21:00:00.000Z',
            uploadGrants: createdRequest.artifacts.map((art) => ({
              artifactId: art.artifactId,
              uploadUrl: `https://storage.example.test/upload/${art.artifactId}`,
              gcsPath: `bugs/bug_abc123/${art.filename}`,
              expiresAt: '2026-12-23T22:00:00.000Z',
            })),
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.startsWith('https://storage.example.test/upload/') && method === 'PUT') {
        putContentTypes.push(headersRecord['Content-Type'] ?? '');
        return new Response(null, { status: 200 });
      }

      if (url.endsWith('/api/v1/ingest/bugs/bug_abc123/finalize') && method === 'POST') {
        return new Response(JSON.stringify({ ok: true, bugId: 'bug_abc123' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response('Not Found', { status: 404 });
    });

    const client = new BugSmasherClient({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_test_key',
      projectId: 'proj_gravitation',
      appVersion: '1.2.3',
      platform: BugPlatform.Web,
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
      fetchImpl: mockFetch,
    });
    client.log(LogLevel.Error, 'sim', 'Frame drop detected');

    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_test_key',
      client,
      corner: WidgetCorner.BottomRight,
      theme: WidgetTheme.Dark,
      label: 'Smash Bug',
    });

    const shadow = mounted.element.shadowRoot;
    expect(shadow).not.toBeNull();

    const trigger = shadow?.querySelector<HTMLButtonElement>('.bs-trigger');
    expect(trigger?.textContent).toContain('Smash Bug');

    // Open dialog via trigger button
    trigger?.click();
    await vi.waitFor(() => {
      expect(mounted.element.isDialogOpen()).toBe(true);
    });

    // Mode switching
    mounted.element.setCaptureMode(WidgetCaptureMode.PickObject);
    expect(mounted.element.getCaptureMode()).toBe(WidgetCaptureMode.PickObject);
    const pickBtn = shadow?.querySelector<HTMLButtonElement>(
      `[data-mode="${WidgetCaptureMode.PickObject}"]`,
    );
    expect(pickBtn?.getAttribute('aria-pressed')).toBe('true');

    mounted.element.setCaptureMode(WidgetCaptureMode.FullViewport);
    expect(mounted.element.getCaptureMode()).toBe(WidgetCaptureMode.FullViewport);

    // Inline form validation (empty title)
    const form = shadow?.querySelector<HTMLFormElement>('form');
    const statusRegion = shadow?.querySelector<HTMLDivElement>('.bs-status');
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(statusRegion?.textContent).toContain('enter a short bug title');
    expect(fetchCalls).toHaveLength(0);

    // Fill title, description, priority and submit
    const titleInput = shadow?.querySelector<HTMLInputElement>('#bs-title-input');
    const descInput = shadow?.querySelector<HTMLTextAreaElement>('#bs-description-input');
    const p1Btn = shadow?.querySelector<HTMLButtonElement>('button[data-priority="p1"]');
    const p2Btn = shadow?.querySelector<HTMLButtonElement>('button[data-priority="p2"]');
    const descNote = shadow?.querySelector<HTMLElement>('.bs-priority-desc');

    if (titleInput) {
      titleInput.value = 'Canvas flickers when zooming';
    }
    if (descInput) {
      descInput.value = 'Zooming past 10x causes flicker';
    }

    // Verify right-docked sidepanel styling, top-layer animation rules, and NO inline preview / diagnostic toggles
    const styleText = readShadowStyleText(shadow);
    expect(styleText).toMatch(/inset-inline-end:\s*0(?:px)?;|inset-inline:\s*auto\s+0(?:px)?;/);
    expect(styleText).toContain('100dvh');
    expect(styleText).toContain('@starting-style');
    expect(styleText).toContain('transition-behavior: allow-discrete');
    expect(shadow?.querySelector('.bs-preview')).toBeNull();
    expect(shadow?.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);

    // Verify P1–P5 radiogroup appears ABOVE Title input in DOM order
    const priorityGroupEl = shadow?.querySelector('.bs-priority-group[role="radiogroup"]');
    expect(priorityGroupEl).not.toBeNull();
    expect(titleInput).not.toBeNull();
    expect(
      Boolean(
        priorityGroupEl &&
        titleInput &&
        priorityGroupEl.compareDocumentPosition(titleInput) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    expect(mounted.element.getPriority()).toBe(BugPriority.P3);
    expect(descNote?.getAttribute('data-priority')).toBe(BugPriority.P3);
    p1Btn?.click();
    expect(mounted.element.getPriority()).toBe(BugPriority.P1);
    expect(descNote?.getAttribute('data-priority')).toBe(BugPriority.P1);
    p2Btn?.click();
    expect(mounted.element.getPriority()).toBe(BugPriority.P2);

    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    const toast = shadow?.querySelector<HTMLDivElement>('.bs-toast');
    await vi.waitFor(() => {
      expect(mounted.element.isDialogOpen()).toBe(false);
      expect(toast?.hidden).toBe(false);
      expect(toast?.textContent).toContain('bug_abc123');
    });

    const detailLink = shadow?.querySelector<HTMLAnchorElement>(
      '[data-testid="bs-toast-detail-link"]',
    );
    const queueLink = shadow?.querySelector<HTMLAnchorElement>(
      '[data-testid="bs-toast-queue-link"]',
    );
    expect(detailLink?.getAttribute('href')).toBe('https://api.bugsmasher.test/bugs/bug_abc123');
    expect(queueLink?.getAttribute('href')).toBe('https://api.bugsmasher.test/bugs');

    // Verify 2-step + finalize protocol
    expect(createdRequest?.title).toBe('Canvas flickers when zooming');
    expect(createdRequest?.priority).toBe(BugPriority.P2);
    expect(createdRequest?.severity).toBe(BugSeverity.High);
    expect(createdRequest?.artifacts.length).toBeGreaterThanOrEqual(2);

    const createCall = fetchCalls[0];
    expect(createCall?.method).toBe('POST');
    expect(createCall?.url).toBe('https://api.bugsmasher.test/api/v1/ingest/bugs');
    expect(createCall?.headers['X-Bug-Smasher-Key']).toBe('bsk_live_test_key');

    expect(putContentTypes).toContain(ArtifactMimeType.Png);
    expect(putContentTypes).toContain(ArtifactMimeType.Json);

    const finalizeCall = fetchCalls[fetchCalls.length - 1];
    expect(finalizeCall?.method).toBe('POST');
    expect(finalizeCall?.url).toBe(
      'https://api.bugsmasher.test/api/v1/ingest/bugs/bug_abc123/finalize',
    );
    expect(finalizeCall?.headers['X-Bug-Smasher-Key']).toBe('bsk_live_test_key');

    mounted.destroy();
    client.destroy();
  });

  it('never invokes unsafe HTML injection sinks or blocking native dialogs during widget & picker lifecycle', async () => {
    const innerHtmlKey = ['inner', 'HTML'].join('') as keyof Element;
    const outerHtmlKey = ['outer', 'HTML'].join('') as keyof Element;
    const insertAdjKey = ['insertAdjacent', 'HTML'].join('') as keyof Element;

    const origElInnerDesc = Object.getOwnPropertyDescriptor(Element.prototype, innerHtmlKey);
    const origElOuterDesc = Object.getOwnPropertyDescriptor(Element.prototype, outerHtmlKey);
    const origShadowInnerDesc =
      typeof ShadowRoot !== 'undefined'
        ? Object.getOwnPropertyDescriptor(ShadowRoot.prototype, innerHtmlKey)
        : undefined;

    const innerSpy = vi.fn();
    const outerSpy = vi.fn();
    const shadowInnerSpy = vi.fn();
    const insertAdjSpy = vi.spyOn(Element.prototype, insertAdjKey as 'insertAdjacentElement');
    const docWriteSpy = vi.spyOn(document, 'write');
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue(null);

    Object.defineProperty(Element.prototype, innerHtmlKey, {
      configurable: true,
      get: origElInnerDesc?.get,
      set: (val: unknown): void => {
        innerSpy(val);
        origElInnerDesc?.set?.call(Element.prototype, val);
      },
    });
    Object.defineProperty(Element.prototype, outerHtmlKey, {
      configurable: true,
      get: origElOuterDesc?.get,
      set: (val: unknown): void => {
        outerSpy(val);
        origElOuterDesc?.set?.call(Element.prototype, val);
      },
    });
    if (origShadowInnerDesc && typeof ShadowRoot !== 'undefined') {
      Object.defineProperty(ShadowRoot.prototype, innerHtmlKey, {
        configurable: true,
        get: origShadowInnerDesc.get,
        set: (val: unknown): void => {
          shadowInnerSpy(val);
          origShadowInnerDesc.set?.call(ShadowRoot.prototype, val);
        },
      });
    }

    try {
      const mounted = mountBugSmasherWidget({
        endpoint: 'https://api.bugsmasher.test',
        ingestKey: 'bsk_live_test_key',
        captureConsole: false,
        captureNetwork: false,
        captureWasm: false,
      });

      await mounted.element.open();
      mounted.element.setCaptureMode(WidgetCaptureMode.GroupMarquee);
      const form = mounted.element.shadowRoot?.querySelector<HTMLFormElement>('form');
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      mounted.element.close();
      mounted.destroy();

      expect(innerSpy).not.toHaveBeenCalled();
      expect(outerSpy).not.toHaveBeenCalled();
      expect(shadowInnerSpy).not.toHaveBeenCalled();
      expect(insertAdjSpy).not.toHaveBeenCalled();
      expect(docWriteSpy).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(promptSpy).not.toHaveBeenCalled();
    } finally {
      if (origElInnerDesc) {
        Object.defineProperty(Element.prototype, innerHtmlKey, origElInnerDesc);
      }
      if (origElOuterDesc) {
        Object.defineProperty(Element.prototype, outerHtmlKey, origElOuterDesc);
      }
      if (origShadowInnerDesc && typeof ShadowRoot !== 'undefined') {
        Object.defineProperty(ShadowRoot.prototype, innerHtmlKey, origShadowInnerDesc);
      }
    }
  });

  it('updates data-theme dynamically via setTheme()', () => {
    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_test_key',
      theme: WidgetTheme.Dark,
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
    });
    expect(mounted.element.getAttribute('data-theme')).toBe(WidgetTheme.Dark);
    mounted.element.setTheme(WidgetTheme.Light);
    expect(mounted.element.getAttribute('data-theme')).toBe(WidgetTheme.Light);
    mounted.element.setTheme(WidgetTheme.Auto);
    expect(mounted.element.getAttribute('data-theme')).toBe(WidgetTheme.Auto);
    mounted.destroy();
  });

  it('captures same-origin app API calls while ignoring self-ingest and self-widget-config endpoints', async () => {
    const originalFetch = globalThis.fetch;
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    globalThis.fetch = mockFetch;

    const client = new BugSmasherClient({
      endpoint: 'https://bug-smasher.example.test',
      ingestKey: 'bsk_live_self_key',
      captureConsole: false,
      captureNetwork: true,
      captureWasm: false,
    });

    try {
      await globalThis.fetch('https://bug-smasher.example.test/api/v1/bugs');
      await globalThis.fetch('https://bug-smasher.example.test/api/v1/ingest/bugs', {
        method: 'POST',
      });
      await globalThis.fetch('/api/v1/ingest/bugs/b1/finalize', { method: 'POST' });
      await globalThis.fetch('https://bug-smasher.example.test/api/v1/self-widget-config');
      await globalThis.fetch('/api/v1/self-widget-config');

      const urls = client.getNetworkLogs().map((entry) => entry.url);
      expect(urls).toEqual(['https://bug-smasher.example.test/api/v1/bugs']);
    } finally {
      client.destroy();
      globalThis.fetch = originalFetch;
    }
  });

  it('supports touch marquee drag selection in ObjectPicker', async () => {
    const btn = document.createElement('button');
    btn.id = 'mobile-target-btn';
    btn.textContent = 'Tap Me';
    mockElementRect(btn, { x: 20, y: 20, width: 120, height: 60 });
    document.body.appendChild(btn);

    const picker = new ObjectPicker();
    const targetPromise = picker.pickMarquee({ documentRef: document });

    const makeTouchEvent = (type: string, x: number, y: number): Event => {
      const evt = new Event(type, { bubbles: true, cancelable: true });
      const touchPoint = { clientX: x, clientY: y } as Touch;
      Object.defineProperty(evt, 'touches', { value: type === 'touchend' ? [] : [touchPoint] });
      Object.defineProperty(evt, 'changedTouches', { value: [touchPoint] });
      return evt;
    };

    document.dispatchEvent(makeTouchEvent('touchstart', 10, 10));
    document.dispatchEvent(makeTouchEvent('touchmove', 160, 100));
    document.dispatchEvent(makeTouchEvent('touchend', 160, 100));

    const result = await targetPromise;
    expect(result).not.toBeNull();
    expect(result?.kind).toBe(CaptureTargetKind.MarqueeGroup);
    expect(result?.boundingBox).toEqual({ x: 10, y: 10, width: 150, height: 90 });
    expect(result?.objects.some((obj) => obj.id === 'dom:button#mobile-target-btn')).toBe(true);
  });
});

describe('Capability detection, computed CSS, and adaptive P1–P5 widget UI', () => {
  it('classifies pure DOM apps as WebDom, hides WASM badge, and exposes zero user capture checkboxes', async () => {
    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_dom_key',
      captureConsole: true,
      captureNetwork: true,
      captureWasm: false,
    });

    await mounted.element.open();
    const profile = mounted.element.getHostAppProfile();
    expect(profile?.paradigm).toBe(AppParadigm.WebDom);
    expect(profile?.capabilities).toContain(AppCapability.DomInspection);
    expect(profile?.capabilities).toContain(AppCapability.ComputedCss);
    expect(profile?.capabilities).not.toContain(AppCapability.WasmRuntime);

    const shadow = mounted.element.shadowRoot;
    const wasmBadge = shadow?.querySelector<HTMLElement>('[data-badge="wasm"]');
    expect(wasmBadge?.hidden).toBe(true);
    expect(shadow?.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(shadow?.querySelector('.bs-preview')).toBeNull();

    // Verify project-type-aware WebDom mode labels
    expect(
      shadow?.querySelector(`[data-mode="${WidgetCaptureMode.FullViewport}"] span`)?.textContent,
    ).toBe('Full Page');
    expect(
      shadow?.querySelector(`[data-mode="${WidgetCaptureMode.PickObject}"] span`)?.textContent,
    ).toBe('Pick Element');
    expect(
      shadow?.querySelector(`[data-mode="${WidgetCaptureMode.GroupMarquee}"] span`)?.textContent,
    ).toBe('Select Region');

    mounted.destroy();
  });

  it('detects WebGL 3D + WASM (Gravitation paradigm) and Hybrid 2D Canvas + WASM (Path Logic paradigm)', () => {
    const canvas = document.createElement('canvas');
    canvas.id = 'sim-canvas';
    canvas.width = 1280;
    canvas.height = 720;
    document.body.appendChild(canvas);

    const tracker = new CanvasContextTracker();
    tracker.recordCanvasContext(canvas, CanvasContextKind.WebGl2, 'MockGPU', 'MockVendor');

    const webglProfile = detectHostAppProfile({
      documentRef: document,
      hasActiveWasm: true,
      canvasProviders: [],
      canvasTracker: tracker,
    });
    expect(webglProfile.paradigm).toBe(AppParadigm.WebCanvas3dWasm);
    expect(webglProfile.capabilities).toContain(AppCapability.WebGl);
    expect(webglProfile.capabilities).toContain(AppCapability.WasmRuntime);
    expect(webglProfile.summary).toContain('WebGL2 3D');
    expect(webglProfile.summary).toContain('WASM');

    tracker.recordCanvasContext(canvas, CanvasContextKind.Canvas2d);
    const hybridProfile = detectHostAppProfile({
      documentRef: document,
      hasActiveWasm: true,
      canvasProviders: [],
      canvasTracker: tracker,
    });
    expect(hybridProfile.paradigm).toBe(AppParadigm.WebHybridDataApp);
    expect(hybridProfile.capabilities).toContain(AppCapability.Canvas2d);
    expect(hybridProfile.capabilities).toContain(AppCapability.WasmRuntime);
    expect(hybridProfile.summary).toContain('2D Canvas');
  });

  it('captures computed CSS styles and canvasContext on DOM elements', () => {
    const card = document.createElement('div');
    card.id = 'styled-card';
    card.style.display = 'flex';
    card.style.color = 'rgb(15, 23, 42)';
    card.style.padding = '12px';
    document.body.appendChild(card);

    const desc = describeDomElement(card, { includeComputedStyles: true });
    expect(desc.computedStyles).toBeDefined();
    expect(desc.computedStyles?.['display']).toBe('flex');
    expect(desc.computedStyles?.['padding']).toBe('12px');

    const descNoCss = describeDomElement(card, { includeComputedStyles: false });
    expect(descNoCss.computedStyles).toBeUndefined();

    const canvas = document.createElement('canvas');
    canvas.id = 'chart-canvas';
    canvas.width = 400;
    canvas.height = 200;
    document.body.appendChild(canvas);

    const canvasDesc = describeDomElement(canvas, {
      canvasContextLookup: () => ({
        contextType: CanvasContextKind.Canvas2d,
        width: 400,
        height: 200,
        hasObjectProvider: false,
      }),
    });
    expect(canvasDesc.canvasContext?.contextType).toBe(CanvasContextKind.Canvas2d);
    expect(canvasDesc.canvasContext?.width).toBe(400);
  });

  it('renders accessible P1–P5 radiogroup with descriptions and Arrow-key navigation', async () => {
    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_prio_key',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
    });

    await mounted.element.open();
    const shadow = mounted.element.shadowRoot;
    const radios = Array.from(
      shadow?.querySelectorAll<HTMLButtonElement>('.bs-priority-group [role="radio"]') ?? [],
    );
    expect(radios).toHaveLength(5);
    expect(mounted.element.getPriority()).toBe(BugPriority.P3);

    const p3Btn = shadow?.querySelector<HTMLButtonElement>('[data-priority="p3"]');
    p3Btn?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(mounted.element.getPriority()).toBe(BugPriority.P2);

    const descNote = shadow?.querySelector<HTMLElement>('.bs-priority-desc');
    expect(descNote?.textContent).toContain('P2');
    expect(descNote?.textContent).toContain('Major feature broken');

    const p1Btn = shadow?.querySelector<HTMLButtonElement>('button[data-priority="p1"]');
    expect(p1Btn).not.toBeNull();
    p1Btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(mounted.element.getPriority()).toBe(BugPriority.P1);
    expect(p1Btn?.getAttribute('aria-checked')).toBe('true');
    expect(descNote?.textContent).toContain('blocker');

    mounted.destroy();
  });

  it('adapts capture mode button specs across WebDom, WebCanvas3dWasm, WebHybridDataApp, and Native', () => {
    const webglSpecs = getCaptureModeSpecs({
      platform: BugPlatform.Wasm,
      paradigm: AppParadigm.WebCanvas3dWasm,
      capabilities: [AppCapability.DomInspection, AppCapability.WebGl, AppCapability.WasmRuntime],
      touchFriendly: false,
      summary: 'Web · DOM + WebGL',
    });
    expect(webglSpecs.map((s) => s.label)).toEqual(['Full Frame', 'Pick 3D / HUD', 'Box Select']);

    const hybridSpecs = getCaptureModeSpecs({
      platform: BugPlatform.Web,
      paradigm: AppParadigm.WebHybridDataApp,
      capabilities: [AppCapability.DomInspection, AppCapability.Canvas2d],
      touchFriendly: true,
      summary: 'Web · Hybrid',
    });
    expect(hybridSpecs.map((s) => s.label)).toEqual(['Full View', 'Tap UI / Chart', 'Drag Region']);

    const nativeSpecs = getCaptureModeSpecs({
      platform: BugPlatform.Windows,
      paradigm: AppParadigm.NativeWindowsEgui,
      capabilities: [AppCapability.NativeFramebuffer],
      touchFriendly: false,
      summary: 'Windows Native',
    });
    expect(nativeSpecs[0]?.visible).toBe(true);
    expect(nativeSpecs[0]?.label).toBe('Full Window');
    expect(nativeSpecs[1]?.visible).toBe(false);
    expect(nativeSpecs[2]?.visible).toBe(false);
  });

  it('validates pasted/dropped images via magic bytes, sanitizes filenames, and rejects bad protocols in dashboard URLs', () => {
    const validPng = createFallbackPngBytes();
    const okPng = validateAttachedImage(validPng, 'image/png', '../../evil/shot.png', 1);
    expect(okPng.ok).toBe(true);
    expect(okPng.image?.filename).toBe('shot.png');
    expect(okPng.image?.mimeType).toBe(ArtifactMimeType.Png);

    // Blank MIME inferred cleanly from magic bytes
    const inferred = validateAttachedImage(validPng, '', undefined, 2);
    expect(inferred.ok).toBe(true);
    expect(inferred.image?.mimeType).toBe(ArtifactMimeType.Png);
    expect(inferred.image?.filename).toBe('attachment-2.png');

    // Reject ELF disguised as PNG and SVG
    const fakeElf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0]);
    expect(validateAttachedImage(fakeElf, 'image/png', 'bad.png').ok).toBe(false);
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(validateAttachedImage(svgBytes, 'image/svg+xml', 'xss.svg').ok).toBe(false);

    // Safe dashboard URL resolution
    expect(
      resolveSafeDashboardUrl('javascript:alert(1)', 'https://bug-smasher-ce9fb.web.app', 'bug_1'),
    ).toEqual({
      detailUrl: 'https://bug-smasher-ce9fb.web.app/bugs/bug_1',
      queueUrl: 'https://bug-smasher-ce9fb.web.app/bugs',
    });
    expect(
      resolveSafeDashboardUrl(
        'https://dashboard.example.dev/bugs/bug_42',
        'https://api.example.dev',
        'bug_42',
      ),
    ).toEqual({
      detailUrl: 'https://dashboard.example.dev/bugs/bug_42',
      queueUrl: 'https://dashboard.example.dev/bugs',
    });
  });

  it('supports pasting and dragging-and-dropping images and displays 8s bottom toast with pause on hover/focus', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const validPng = createFallbackPngBytes();
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/ingest/bugs')) {
        const body = JSON.parse(String(init?.body)) as IngestBugRequest;
        return new Response(
          JSON.stringify({
            bugId: 'bug_toast_8s',
            status: BugStatus.Open,
            createdAt: '2026-12-25T00:00:00.000Z',
            dashboardUrl: 'https://custom-dash.example.dev/bugs/bug_toast_8s',
            uploadGrants: body.artifacts.map((art) => ({
              artifactId: art.artifactId,
              uploadUrl: `https://storage.example.test/${art.artifactId}`,
              gcsPath: `bugs/bug_toast_8s/${art.filename}`,
              expiresAt: '2026-12-25T01:00:00.000Z',
            })),
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.startsWith('https://storage.example.test/')) {
        return new Response(null, { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_attach_key',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
      fetchImpl: mockFetch,
    });

    try {
      await mounted.element.open();
      const shadow = mounted.element.shadowRoot!;
      const dialog = shadow.querySelector<HTMLDialogElement>('dialog.bs-dialog')!;

      // Attach PNG via drag-and-drop event
      const pngFile = new File([new Uint8Array(validPng)], 'dropped-ui.png', { type: 'image/png' });
      const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(dropEvent, 'dataTransfer', {
        value: { files: [pngFile], types: ['Files'] },
      });
      dialog.dispatchEvent(dropEvent);

      await vi.waitFor(() => {
        expect(mounted.element.getAttachedImages()).toHaveLength(1);
      });
      expect(shadow.querySelector('[data-badge="images"]')?.textContent).toBe('Images: 1');

      // Attach invalid ELF file via paste event -> rejected with error message
      const badFile = new File([new Uint8Array([0x7f, 0x45, 0x4c, 0x46])], 'evil.png', {
        type: 'image/png',
      });
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          items: [{ kind: 'file', type: 'image/png', getAsFile: () => badFile }],
          files: [badFile],
        },
      });
      dialog.dispatchEvent(pasteEvent);

      await vi.waitFor(() => {
        expect(shadow.querySelector('.bs-attachment-error')?.textContent).toContain(
          'does not match',
        );
      });
      expect(mounted.element.getAttachedImages()).toHaveLength(1);

      // Submit bug report with attached PNG
      const titleInput = shadow.querySelector<HTMLInputElement>('#bs-title-input')!;
      titleInput.value = 'Dropped image test';
      shadow
        .querySelector<HTMLFormElement>('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

      const toast = shadow.querySelector<HTMLDivElement>('.bs-toast')!;
      await vi.waitFor(() => {
        expect(toast.hidden).toBe(false);
      });

      const detailLink = shadow.querySelector<HTMLAnchorElement>(
        '[data-testid="bs-toast-detail-link"]',
      )!;
      expect(detailLink.getAttribute('href')).toBe(
        'https://custom-dash.example.dev/bugs/bug_toast_8s',
      );

      // Hover pauses timer even past 8s
      toast.dispatchEvent(new Event('pointerenter'));
      await vi.advanceTimersByTimeAsync(9000);
      expect(toast.hidden).toBe(false);

      // Leaving restarts remaining timer (~8s) and hides toast cleanly
      toast.dispatchEvent(new Event('pointerleave'));
      await vi.advanceTimersByTimeAsync(7500);
      expect(toast.hidden).toBe(false);
      await vi.advanceTimersByTimeAsync(600);
      expect(toast.hidden).toBe(true);
    } finally {
      vi.useRealTimers();
      mounted.destroy();
    }
  });

  it('paints DOM text while masking password inputs, redacting PII, and skipping ignored subtrees', () => {
    const label = document.createElement('p');
    label.textContent = 'Contact alice@example.com for help';
    mockElementRect(label, { x: 10, y: 10, width: 300, height: 24 });

    const pwInput = document.createElement('input');
    pwInput.type = 'password';
    pwInput.value = 'supersecretpw';
    mockElementRect(pwInput, { x: 10, y: 40, width: 200, height: 32 });

    const ignored = document.createElement('div');
    ignored.setAttribute('data-bug-smasher-ignore', 'true');
    ignored.textContent = 'SHOULD_NOT_APPEAR';
    mockElementRect(ignored, { x: 10, y: 80, width: 200, height: 24 });

    document.body.append(label, pwInput, ignored);

    const paintedStrings: string[] = [];
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      font: '',
      textBaseline: 'alphabetic',
      fillRect: vi.fn(),
      rect: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      arcTo: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      clip: vi.fn(),
      drawImage: vi.fn(),
      fillText: vi.fn((text: string) => {
        paintedStrings.push(text);
      }),
    } as unknown as CanvasRenderingContext2D;

    const count = paintDomIntoCanvas(mockCtx, document, 800, 600);
    expect(count).toBeGreaterThan(0);
    expect(paintedStrings.some((s) => s.includes('alice@example.com'))).toBe(false);
    expect(paintedStrings.some((s) => s.includes('[REDACTED]'))).toBe(true);
    expect(paintedStrings.some((s) => s.includes('supersecretpw'))).toBe(false);
    expect(paintedStrings.some((s) => s.includes('••••'))).toBe(true);
    expect(paintedStrings.some((s) => s.includes('SHOULD_NOT_APPEAR'))).toBe(false);
  });

  it('includes container-query, mobile bottom sheet, short-landscape, and safe-area responsive rules', async () => {
    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_responsive_key',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
    });

    await mounted.element.open();
    const shadow = mounted.element.shadowRoot!;
    const styleText = readShadowStyleText(shadow);

    expect(styleText).toContain('container: bs-panel / inline-size');
    expect(styleText).toContain('@container bs-panel (inline-size < 24rem)');
    expect(styleText).toContain('@container bs-panel (inline-size < 19.5rem)');
    expect(styleText).toContain('@container bs-panel (inline-size >= 31rem)');
    expect(styleText).toContain('100dvw');
    expect(styleText).toContain('100dvh');
    expect(styleText).toContain('safe-area-inset-left');
    expect(styleText).toContain('safe-area-inset-right');
    expect(styleText).toContain('scroll-padding-block');
    expect(styleText).toContain('max-width: 39.99em');
    expect(styleText).toContain('max-height: 32.5em');
    expect(shadow.querySelector('.bs-sheet-handle')).not.toBeNull();
    expect(shadow.querySelector('.bs-trigger-label')).not.toBeNull();

    mounted.destroy();
  });

  it('submits on Ctrl/Cmd+Enter (IME-safe), sets aria-invalid on empty title, and dismisses toast on Esc', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/ingest/bugs')) {
        return new Response(
          JSON.stringify({
            bugId: 'bug_kbd_1',
            status: BugStatus.Open,
            createdAt: '2026-12-26T00:00:00.000Z',
            uploadGrants: [],
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_kbd_key',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
      fetchImpl: mockFetch,
    });

    try {
      await mounted.element.open();
      const shadow = mounted.element.shadowRoot!;
      const titleInput = shadow.querySelector<HTMLInputElement>('#bs-title-input')!;
      const descInput = shadow.querySelector<HTMLTextAreaElement>('#bs-description-input')!;
      const toast = shadow.querySelector<HTMLDivElement>('.bs-toast')!;

      // Empty submit sets aria-invalid="true"
      titleInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(titleInput.getAttribute('aria-invalid')).toBe('true');
      });

      // Typing clears aria-invalid
      titleInput.value = 'Keyboard submit bug';
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      expect(titleInput.getAttribute('aria-invalid')).toBeNull();

      // IME composition Ctrl+Enter must NOT submit
      descInput.value = 'Line 1\nLine 2';
      descInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(mockFetch).not.toHaveBeenCalled();

      // Cmd+Enter submits cleanly
      descInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );

      await vi.waitFor(() => {
        expect(mockFetch).toHaveBeenCalled();
        expect(toast.hidden).toBe(false);
      });

      // Esc dismisses visible toast while dialog is closed
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(toast.hidden).toBe(true);
    } finally {
      mounted.destroy();
    }
  });

  it('paints multi-line <textarea> and <pre> text across separate lines', () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'First line\nSecond line\nThird line';
    textarea.style.padding = '4px';
    textarea.style.lineHeight = '16px';
    textarea.style.fontSize = '12px';
    mockElementRect(textarea, { x: 10, y: 10, width: 220, height: 80 });

    const pre = document.createElement('pre');
    pre.style.whiteSpace = 'pre';
    pre.style.padding = '4px';
    pre.style.lineHeight = '16px';
    pre.style.fontSize = '12px';
    pre.textContent = '{\n  "status": "ok"\n}';
    mockElementRect(pre, { x: 10, y: 100, width: 220, height: 80 });

    document.body.append(textarea, pre);

    const calls: Array<{ text: string; y: number }> = [];
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      font: '',
      textBaseline: 'alphabetic',
      fillRect: vi.fn(),
      rect: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      arcTo: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      clip: vi.fn(),
      drawImage: vi.fn(),
      fillText: vi.fn((text: string, _x: number, y: number) => {
        calls.push({ text, y });
      }),
    } as unknown as CanvasRenderingContext2D;

    paintDomIntoCanvas(mockCtx, document, 800, 600);

    expect(calls.some((c) => c.text === 'First line')).toBe(true);
    expect(calls.some((c) => c.text === 'Second line')).toBe(true);
    expect(calls.some((c) => c.text === 'Third line')).toBe(true);
    expect(calls.some((c) => c.text.includes('"status": "ok"'))).toBe(true);
    const first = calls.find((c) => c.text === 'First line')!;
    const second = calls.find((c) => c.text === 'Second line')!;
    expect(second.y).toBeGreaterThan(first.y);
  });

  it('supports Feature report mode with adjusted P1–P5 labels, limited telemetry, unified discardable items list, no P* heading, and Title Enter safeguard', async () => {
    let submittedPayload: IngestBugRequest | null = null;
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/ingest/bugs')) {
        submittedPayload = JSON.parse(String(init?.body)) as IngestBugRequest;
        return new Response(
          JSON.stringify({
            bugId: 'feat_001',
            status: BugStatus.Open,
            createdAt: '2026-12-26T00:00:00.000Z',
            uploadGrants: [],
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_feature_key',
      captureConsole: true,
      captureNetwork: true,
      captureWasm: true,
      fetchImpl: mockFetch,
    });

    try {
      await mounted.element.open();
      const shadow = mounted.element.shadowRoot!;

      // No visible heading above P1-P5 buttons; radiogroup has aria-label
      expect(shadow.querySelector('#bs-priority-label')).toBeNull();
      expect(shadow.querySelector('.bs-priority-group')?.getAttribute('aria-label')).toBe(
        'Priority level',
      );

      // Add two selected objects and verify unified discardable list below picker
      mounted.element.setCaptureTarget({
        kind: CaptureTargetKind.MarqueeGroup,
        objects: [
          {
            id: 'obj-1',
            kind: CaptureTargetKind.DomElement,
            label: 'Header Nav',
            tagName: 'nav',
            attributes: {},
          },
          {
            id: 'obj-2',
            kind: CaptureTargetKind.DomElement,
            label: 'Save Button',
            tagName: 'button',
            attributes: {},
          },
        ],
      });
      expect(shadow.querySelectorAll('[data-testid="bs-selected-object-chip"]')).toHaveLength(2);
      shadow.querySelector<HTMLButtonElement>('[data-testid="bs-remove-object-btn"]')!.click();
      expect(shadow.querySelectorAll('[data-testid="bs-selected-object-chip"]')).toHaveLength(1);
      shadow.querySelector<HTMLButtonElement>('[data-testid="bs-remove-object-btn"]')!.click();
      expect(shadow.querySelectorAll('[data-testid="bs-selected-object-chip"]')).toHaveLength(0);
      expect(mounted.element.getCaptureMode()).toBeNull();
      expect(mounted.element.getCaptureTarget()).toBeUndefined();
      expect(mounted.element.isFullPageSelected()).toBe(false);

      // Switch to Feature mode -> P1–P5 labels update and log/network badges hide
      shadow.querySelector<HTMLButtonElement>('[data-testid="bs-type-feature"]')!.click();
      expect(mounted.element.getReportType()).toBe(ReportType.Feature);
      expect(shadow.querySelector('[data-priority="p1"] .bs-priority-name')?.textContent).toBe(
        'Must-Have',
      );
      expect(shadow.querySelector('[data-priority="p5"] .bs-priority-name')?.textContent).toBe(
        'Idea',
      );
      expect(shadow.querySelector<HTMLElement>('[data-badge="logs"]')?.hidden).toBe(true);
      expect(shadow.querySelector<HTMLElement>('[data-badge="network"]')?.hidden).toBe(true);
      expect(shadow.querySelector<HTMLElement>('[data-badge="feature_scope"]')?.hidden).toBe(false);

      // Plain Enter inside Title must do NOTHING
      const titleInput = shadow.querySelector<HTMLInputElement>('#bs-title-input')!;
      titleInput.value = 'Dark mode schedule toggle';
      const plainEnterEvent = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      titleInput.dispatchEvent(plainEnterEvent);
      expect(plainEnterEvent.defaultPrevented).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();

      // Ctrl+Enter inside Title submits Feature report with zero debug telemetry
      titleInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      await vi.waitFor(() => {
        expect(submittedPayload).not.toBeNull();
      });
      const payload = submittedPayload!;
      expect(payload.reportType).toBe(ReportType.Feature);
      expect(payload.reportSource).toBe(ReportSource.Widget);
      expect(payload.appLogs).toBeUndefined();
      expect(payload.networkLogs).toBeUndefined();
      expect(payload.wasmDiagnostics).toBeUndefined();
    } finally {
      mounted.destroy();
    }
  });

  it('invokes onEntry with redacted logs and emitToOriginalConsole avoids duplicate capture', () => {
    const originalInfo = console.info;
    const spy = vi.fn();
    console.info = spy;
    const received: Array<{ source: string; message: string }> = [];
    const capture = new LogCapture({
      captureConsole: true,
      captureGlobalErrors: false,
      onEntry: (entry) => received.push({ source: entry.source, message: entry.message }),
    });
    capture.install();
    try {
      capture.log(LogLevel.Info, 'dashboard', 'User user@example.com signed in');
      capture.emitToOriginalConsole(LogLevel.Info, '[BugSmasher][dashboard] mirrored line');

      expect(received).toHaveLength(1);
      expect(received[0]?.source).toBe('dashboard');
      expect(received[0]?.message).not.toContain('user@example.com');
      expect(received[0]?.message).toContain('[REDACTED]');
      expect(capture.getEntries()).toHaveLength(1);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith('[BugSmasher][dashboard] mirrored line');
    } finally {
      capture.dispose();
      console.info = originalInfo;
    }
  });

  it('orders widget layout: header -> capability strip -> Bug/Feature toggle -> item selection -> P1–P5 -> Title -> Description -> telemetry badges -> footer', async () => {
    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_layout_key',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
    });

    try {
      await mounted.element.open();
      const shadow = mounted.element.shadowRoot!;

      const orderedNodes: Array<{ name: string; el: Element | null }> = [
        { name: 'header', el: shadow.querySelector('header.bs-header') },
        { name: 'profileStrip', el: shadow.querySelector('[data-testid="bs-profile-strip"]') },
        { name: 'typeToggle', el: shadow.querySelector('.bs-type-toggle') },
        { name: 'modeBar', el: shadow.querySelector('.bs-modes') },
        { name: 'dropzone', el: shadow.querySelector('[data-testid="bs-image-dropzone"]') },
        { name: 'capturedItems', el: shadow.querySelector('[data-testid="bs-captured-items"]') },
        {
          name: 'priorityGroup',
          el: shadow.querySelector('.bs-priority-group[role="radiogroup"]'),
        },
        { name: 'priorityDesc', el: shadow.querySelector('.bs-priority-desc') },
        { name: 'titleInput', el: shadow.querySelector('#bs-title-input') },
        { name: 'descInput', el: shadow.querySelector('#bs-description-input') },
        { name: 'telemetryBadges', el: shadow.querySelector('.bs-badges') },
        { name: 'footer', el: shadow.querySelector('footer.bs-footer') },
      ];

      for (const item of orderedNodes) {
        expect(item.el, `${item.name} should exist`).not.toBeNull();
      }

      for (let i = 0; i < orderedNodes.length - 1; i += 1) {
        const current = orderedNodes[i]!;
        const next = orderedNodes[i + 1]!;
        const follows = Boolean(
          current.el!.compareDocumentPosition(next.el!) & Node.DOCUMENT_POSITION_FOLLOWING,
        );
        expect(follows, `${current.name} must precede ${next.name}`).toBe(true);
      }

      // Priority section has no visible heading but retains accessible aria-label
      expect(shadow.querySelector('#bs-priority-label')).toBeNull();
      expect(shadow.querySelector('.bs-priority-group')?.getAttribute('aria-label')).toBe(
        'Priority level',
      );
    } finally {
      mounted.destroy();
    }
  });

  it('starts with zero default selection, supports multiple picked elements + multiple regions + single Full Page invariant, and submits cleanly when empty or populated', async () => {
    const submittedPayloads: IngestBugRequest[] = [];
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/v1/ingest/bugs')) {
        submittedPayloads.push(JSON.parse(String(init?.body)) as IngestBugRequest);
        return new Response(
          JSON.stringify({
            bugId: `bug_multi_${submittedPayloads.length}`,
            status: BugStatus.Open,
            createdAt: '2026-12-26T00:00:00.000Z',
            uploadGrants: [],
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const btnOne = document.createElement('button');
    btnOne.id = 'pick-one';
    btnOne.textContent = 'First Action';
    mockElementRect(btnOne, { x: 10, y: 10, width: 90, height: 32 });

    const btnTwo = document.createElement('button');
    btnTwo.id = 'pick-two';
    btnTwo.textContent = 'Second Action';
    mockElementRect(btnTwo, { x: 120, y: 10, width: 90, height: 32 });

    const cardRegionA = document.createElement('section');
    cardRegionA.id = 'region-card-a';
    cardRegionA.textContent = 'Card A';
    mockElementRect(cardRegionA, { x: 10, y: 100, width: 100, height: 60 });

    const cardRegionB = document.createElement('section');
    cardRegionB.id = 'region-card-b';
    cardRegionB.textContent = 'Card B';
    mockElementRect(cardRegionB, { x: 200, y: 100, width: 100, height: 60 });

    document.body.append(btnOne, btnTwo, cardRegionA, cardRegionB);

    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_zero_default_key',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
      fetchImpl: mockFetch,
    });

    try {
      await mounted.element.open();
      const shadow = mounted.element.shadowRoot!;

      // 1. Zero default selection on open
      expect(mounted.element.isFullPageSelected()).toBe(false);
      expect(mounted.element.getCaptureMode()).toBeNull();
      expect(mounted.element.getCaptureTarget()).toBeUndefined();
      expect(shadow.querySelector<HTMLElement>('[data-testid="bs-captured-items"]')?.hidden).toBe(
        true,
      );
      expect(shadow.querySelector('[data-badge="objects"]')?.textContent).toBe('Objects: 0');
      const modeButtons = Array.from(shadow.querySelectorAll<HTMLButtonElement>('.bs-mode-btn'));
      expect(modeButtons.length).toBe(3);
      for (const btn of modeButtons) {
        expect(btn.getAttribute('aria-pressed')).toBe('false');
      }

      // 2. Submitting with empty selection succeeds with captureTarget undefined
      const titleInput = shadow.querySelector<HTMLInputElement>('#bs-title-input')!;
      titleInput.value = 'Optional context report';
      shadow
        .querySelector<HTMLFormElement>('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => {
        expect(submittedPayloads).toHaveLength(1);
      });
      expect(submittedPayloads[0]?.captureTarget).toBeUndefined();

      // 3. Reopen -> still zero default selection
      await mounted.element.open();
      expect(mounted.element.isFullPageSelected()).toBe(false);
      expect(mounted.element.getCaptureTarget()).toBeUndefined();

      // 4. Add Full Page once, then click Full Page again -> strictly 1 Full Page entry (no duplicate)
      const fullBtn = shadow.querySelector<HTMLButtonElement>(
        `[data-mode="${WidgetCaptureMode.FullViewport}"]`,
      )!;
      fullBtn.click();
      expect(mounted.element.isFullPageSelected()).toBe(true);
      expect(fullBtn.getAttribute('aria-pressed')).toBe('true');
      expect(shadow.querySelectorAll('[data-selection-kind="full_page"]')).toHaveLength(1);

      fullBtn.click();
      expect(shadow.querySelectorAll('[data-selection-kind="full_page"]')).toHaveLength(1);
      const fullChip = shadow.querySelector<HTMLElement>('[data-selection-kind="full_page"]')!;
      expect(fullChip.getAttribute('data-highlighted')).toBe('true');

      // 5. Pick two separate elements -> both coexist with Full Page
      const pickBtn = shadow.querySelector<HTMLButtonElement>(
        `[data-mode="${WidgetCaptureMode.PickObject}"]`,
      )!;
      pickBtn.click();
      btnOne.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 25, clientY: 20 }));
      await vi.waitFor(() => {
        expect(mounted.element.isDialogOpen()).toBe(true);
      });

      pickBtn.click();
      btnTwo.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 140, clientY: 20 }));
      await vi.waitFor(() => {
        expect(mounted.element.isDialogOpen()).toBe(true);
      });

      expect(shadow.querySelectorAll('[data-selection-kind="element"]')).toHaveLength(2);
      expect(shadow.querySelectorAll('[data-selection-kind="full_page"]')).toHaveLength(1);

      // 6. Drag two separate box-select regions -> both regions coexist alongside Full Page & elements
      const regionBtn = shadow.querySelector<HTMLButtonElement>(
        `[data-mode="${WidgetCaptureMode.GroupMarquee}"]`,
      )!;
      regionBtn.click();
      document.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, clientX: 5, clientY: 95 }),
      );
      document.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 115, clientY: 165 }),
      );
      await vi.waitFor(() => {
        expect(mounted.element.isDialogOpen()).toBe(true);
      });

      regionBtn.click();
      document.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, clientX: 195, clientY: 95 }),
      );
      document.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 305, clientY: 165 }),
      );
      await vi.waitFor(() => {
        expect(mounted.element.isDialogOpen()).toBe(true);
      });

      expect(mounted.element.getSelectedRegions()).toHaveLength(2);
      expect(shadow.querySelectorAll('[data-selection-kind="region"]')).toHaveLength(2);
      expect(shadow.querySelectorAll('[data-testid="bs-selected-object-chip"]')).toHaveLength(5);

      const combinedTarget = mounted.element.getCaptureTarget();
      expect(combinedTarget).toBeDefined();
      expect(CaptureTargetSchema.safeParse(combinedTarget).success).toBe(true);
      const objectIds = combinedTarget?.objects.map((o) => o.id) ?? [];
      expect(objectIds).toContain(FULL_PAGE_OBJECT_ID);
      expect(objectIds).toContain('dom:button#pick-one');
      expect(objectIds).toContain('dom:button#pick-two');
      expect(objectIds).toContain('dom:section#region-card-a');
      expect(objectIds).toContain('dom:section#region-card-b');

      // 7. Clicking Full Page again while elements & regions exist keeps single Full Page + all others
      fullBtn.click();
      expect(shadow.querySelectorAll('[data-selection-kind="full_page"]')).toHaveLength(1);
      expect(shadow.querySelectorAll('[data-selection-kind="element"]')).toHaveLength(2);
      expect(shadow.querySelectorAll('[data-selection-kind="region"]')).toHaveLength(2);

      // 8. Individual discard buttons remove one item at a time
      const removeFullBtn = shadow.querySelector<HTMLButtonElement>(
        '[data-selection-kind="full_page"] [data-testid="bs-remove-object-btn"]',
      )!;
      removeFullBtn.click();
      expect(mounted.element.isFullPageSelected()).toBe(false);
      expect(fullBtn.getAttribute('aria-pressed')).toBe('false');
      expect(shadow.querySelectorAll('[data-testid="bs-selected-object-chip"]')).toHaveLength(4);

      // Submit populated multi-selection report -> resets back to zero selection
      titleInput.value = 'Multi-selection context report';
      shadow
        .querySelector<HTMLFormElement>('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => {
        expect(submittedPayloads).toHaveLength(2);
      });
      expect(submittedPayloads[1]?.captureTarget?.objects.length).toBeGreaterThanOrEqual(4);
      expect(mounted.element.getCaptureTarget()).toBeUndefined();
      expect(mounted.element.getCaptureMode()).toBeNull();
      expect(mounted.element.isFullPageSelected()).toBe(false);
    } finally {
      mounted.destroy();
    }
  });

  it('captures full <html> DOM/CSS descriptor for Web Full Page and falls back to <body> when documentElement is absent', async () => {
    const prevTitle = document.title;
    const prevLang = document.documentElement.getAttribute('lang');
    document.title = 'Dashboard for alice@example.com';
    document.documentElement.setAttribute('lang', 'en');
    document.documentElement.setAttribute('data-theme', 'dark');
    document.documentElement.setAttribute('data-token', 'secret-html-token');
    document.documentElement.style.display = 'block';
    document.documentElement.style.fontSize = '16px';
    mockElementRect(document.documentElement, { x: 0, y: 0, width: 1440, height: 900 });

    const mounted = mountBugSmasherWidget({
      endpoint: 'https://api.bugsmasher.test',
      ingestKey: 'bsk_live_fullpage_key',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
    });

    try {
      await mounted.element.open();
      const descriptor = mounted.element.selectFullPage();
      expect(descriptor).not.toBeNull();
      expect(CapturedObjectDescriptorSchema.safeParse(descriptor).success).toBe(true);
      expect(descriptor?.id).toBe(FULL_PAGE_OBJECT_ID);
      expect(descriptor?.kind).toBe(CaptureTargetKind.FullViewport);
      expect(descriptor?.tagName).toBe('html');
      expect(descriptor?.selector).toMatch(/^html/);
      expect(descriptor?.label).toContain('Full Page');
      expect(descriptor?.label).not.toContain('alice@example.com');
      expect(descriptor?.label).toContain('[REDACTED]');
      expect(descriptor?.attributes['lang']).toBe('en');
      expect(descriptor?.attributes['data-theme']).toBe('dark');
      expect(descriptor?.attributes['data-token']).toBe('[REDACTED]');
      expect(descriptor?.computedStyles?.['display']).toBe('block');
      expect(descriptor?.computedStyles?.['font-size']).toBe('16px');
      expect(descriptor?.boundingBox).toEqual({ x: 0, y: 0, width: 1440, height: 900 });

      const target = mounted.element.getCaptureTarget();
      expect(target?.kind).toBe(CaptureTargetKind.FullViewport);
      expect(target?.objects).toHaveLength(1);
      expect(target?.objects[0]?.tagName).toBe('html');
      expect(CaptureTargetSchema.safeParse(target).success).toBe(true);

      // Fallback to document.body when documentElement is null
      const bodyStub = document.createElement('body');
      bodyStub.setAttribute('data-view', 'fallback');
      bodyStub.style.display = 'flex';
      mockElementRect(bodyStub, { x: 0, y: 0, width: 800, height: 600 });
      const docWithoutHtml = {
        documentElement: null,
        body: bodyStub,
        title: 'Body Only Page',
        defaultView: window,
      } as unknown as Document;

      const fallbackDesc = describeFullPageElement(docWithoutHtml, {
        includeComputedStyles: true,
      });
      expect(fallbackDesc).not.toBeNull();
      expect(fallbackDesc?.tagName).toBe('body');
      expect(fallbackDesc?.selector).toBe('body');
      expect(fallbackDesc?.attributes['data-view']).toBe('fallback');
      expect(fallbackDesc?.boundingBox).toEqual({ x: 0, y: 0, width: 800, height: 600 });
      expect(CapturedObjectDescriptorSchema.safeParse(fallbackDesc).success).toBe(true);
    } finally {
      mounted.destroy();
      document.title = prevTitle;
      if (prevLang === null) {
        document.documentElement.removeAttribute('lang');
      } else {
        document.documentElement.setAttribute('lang', prevLang);
      }
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.removeAttribute('data-token');
      document.documentElement.style.display = '';
      document.documentElement.style.fontSize = '';
    }
  });
});

function readShadowStyleText(shadow: ShadowRoot | null): string {
  if (!shadow) {
    return '';
  }
  const styleElText = shadow.querySelector('style')?.textContent ?? '';
  if (styleElText.length > 0) {
    return styleElText;
  }
  const sheets = shadow.adoptedStyleSheets ?? [];
  return sheets.flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText)).join('\n');
}

describe('parseIngestBugResponse', () => {
  it('accepts valid ingest responses with uploadGrants and optional dashboardUrl', () => {
    const parsed = parseIngestBugResponse({
      bugId: 'bug_123',
      status: BugStatus.Open,
      uploadGrants: [
        {
          artifactId: 'art_1',
          uploadUrl: 'https://storage.googleapis.com/bucket/object?sig=abc',
          gcsPath: 'projects/p1/bugs/bug_123/art_1.png',
          expiresAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      createdAt: '2026-12-27T07:00:00.000Z',
      dashboardUrl: 'https://bug-smasher-ce9fb.web.app/bugs/bug_123',
    });

    expect(parsed.bugId).toBe('bug_123');
    expect(parsed.status).toBe(BugStatus.Open);
    expect(parsed.uploadGrants).toHaveLength(1);
    expect(parsed.dashboardUrl).toBe('https://bug-smasher-ce9fb.web.app/bugs/bug_123');
  });

  it('accepts valid minimal ingest response without dashboardUrl', () => {
    const parsed = parseIngestBugResponse({
      bugId: 'bug_min',
      status: BugStatus.InProgress,
      uploadGrants: [],
      createdAt: '2026-12-27T07:00:00.000Z',
    });

    expect(parsed).toEqual({
      bugId: 'bug_min',
      status: BugStatus.InProgress,
      uploadGrants: [],
      createdAt: '2026-12-27T07:00:00.000Z',
    });
  });

  it('rejects malformed responses, unknown statuses, and non-http URLs', () => {
    expect(() => parseIngestBugResponse(null)).toThrow(/expected object/);
    expect(() =>
      parseIngestBugResponse({
        bugId: '',
        status: BugStatus.Open,
        uploadGrants: [],
        createdAt: '2026-12-27T07:00:00.000Z',
      }),
    ).toThrow(/bugId/);
    expect(() =>
      parseIngestBugResponse({
        bugId: 'bug_1',
        status: 'not_a_status',
        uploadGrants: [],
        createdAt: '2026-12-27T07:00:00.000Z',
      }),
    ).toThrow(/BugStatus/);
    expect(() =>
      parseIngestBugResponse({
        bugId: 'bug_1',
        status: BugStatus.Open,
        uploadGrants: 'bad',
        createdAt: '2026-12-27T07:00:00.000Z',
      }),
    ).toThrow(/uploadGrants/);
    expect(() =>
      parseIngestBugResponse({
        bugId: 'bug_1',
        status: BugStatus.Open,
        uploadGrants: [
          {
            artifactId: 'art_1',
            uploadUrl: 'javascript:alert(1)',
            gcsPath: 'projects/p1/bugs/bug_1/a.png',
            expiresAt: '2026-12-27T08:00:00.000Z',
          },
        ],
        createdAt: '2026-12-27T07:00:00.000Z',
      }),
    ).toThrow(/http or https/);
    expect(() =>
      parseIngestBugResponse({
        bugId: 'bug_1',
        status: BugStatus.Open,
        uploadGrants: [],
        createdAt: '2026-12-27T07:00:00.000Z',
        dashboardUrl: 'not-a-url',
      }),
    ).toThrow(/dashboardUrl/);
  });

  it('keeps .bs-trigger accessible name aligned with visible label (axe label-content-name-mismatch)', () => {
    const widgetDefault = mountBugSmasherWidget({
      endpoint: 'https://bug-smasher.example.test',
      ingestKey: 'bs_ing_test_key_123456',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
    });
    const triggerDefault = widgetDefault.element.shadowRoot?.querySelector(
      '.bs-trigger',
    ) as HTMLButtonElement | null;
    expect(triggerDefault).not.toBeNull();
    const defaultVisibleText = triggerDefault?.textContent?.trim() ?? '';
    const defaultAriaLabel = triggerDefault?.getAttribute('aria-label') ?? '';
    expect(defaultVisibleText).toBe('Report Bug');
    expect(defaultAriaLabel.toLowerCase()).toContain(defaultVisibleText.toLowerCase());
    expect(defaultAriaLabel.toLowerCase().startsWith(defaultVisibleText.toLowerCase())).toBe(true);
    expect(
      widgetDefault.element.shadowRoot
        ?.querySelector('.bs-trigger-icon')
        ?.getAttribute('aria-hidden'),
    ).toBe('true');
    widgetDefault.destroy();

    const widgetCustom = mountBugSmasherWidget({
      endpoint: 'https://bug-smasher.example.test',
      ingestKey: 'bs_ing_test_key_123456',
      label: 'Send Feedback',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
    });
    const triggerCustom = widgetCustom.element.shadowRoot?.querySelector(
      '.bs-trigger',
    ) as HTMLButtonElement | null;
    const customVisibleText = triggerCustom?.textContent?.trim() ?? '';
    const customAriaLabel = triggerCustom?.getAttribute('aria-label') ?? '';
    expect(customVisibleText).toBe('Send Feedback');
    expect(customAriaLabel.toLowerCase().startsWith(customVisibleText.toLowerCase())).toBe(true);
    widgetCustom.destroy();
  });

  it('normalizes trailing /api/v1/ingest/bugs on endpoint and surfaces actionable diagnostics on blocked Step-2 PUT', async () => {
    const requestedUrls: string[] = [];
    const signedSecret = 'X_GOOG_SIGNATURE_NEVER_LEAK_ME';
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/api/v1/ingest/bugs')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          artifacts?: Array<{ artifactId: string }>;
        };
        const sentArtifactId = body.artifacts?.[0]?.artifactId ?? 'att-1';
        return new Response(
          JSON.stringify({
            bugId: 'bug_upload_blocked_1',
            status: 'open',
            createdAt: '2026-12-27T16:00:00.000Z',
            uploadGrants: [
              {
                artifactId: sentArtifactId,
                kind: ArtifactKind.Screenshot,
                gcsPath: 'projects/test/bugs/bug_upload_blocked_1/proof.png',
                uploadUrl: `https://storage.googleapis.com/bucket/path?X-Goog-Signature=${signedSecret}`,
                method: 'PUT',
                requiredHeaders: { 'Content-Type': 'image/png' },
                expiresAt: '2026-12-27T16:15:00.000Z',
              },
            ],
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://storage.googleapis.com/')) {
        throw new TypeError('Failed to fetch');
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const client = new BugSmasherClient({
      endpoint: 'https://bug-smasher-ce9fb.web.app/api/v1/ingest/bugs/',
      ingestKey: 'bs_ing_test_key_123456',
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
      fetchImpl: mockFetch,
    });

    await expect(
      client.captureAndSubmit({
        title: 'Blocked storage upload test',
        description: 'Simulates host CSP missing storage.googleapis.com.',
        includeScreenshot: false,
        attachments: [
          {
            filename: 'proof.png',
            mimeType: ArtifactMimeType.Png,
            bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          },
        ],
      }),
    ).rejects.toThrow(
      /Report bug_upload_blocked_1 was created, but uploading proof\.png to https:\/\/storage\.googleapis\.com was blocked by the browser \(check host CSP connect-src and storage CORS\): Failed to fetch/,
    );

    expect(requestedUrls[0]).toBe('POST https://bug-smasher-ce9fb.web.app/api/v1/ingest/bugs');
    try {
      await client.captureAndSubmit({
        title: 'Blocked storage upload leak check',
        description: 'Ensures signed query parameters never appear in thrown error.',
        includeScreenshot: false,
        attachments: [
          {
            filename: 'proof.png',
            mimeType: ArtifactMimeType.Png,
            bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          },
        ],
      });
    } catch (err: unknown) {
      expect(err instanceof Error ? err.message : String(err)).not.toContain(signedSecret);
    }
  });
});

describe('Widget host theming (colors, fonts & spacing only) and live theme sync', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('class');
    document.body.removeAttribute('class');
    document.body.removeAttribute('data-theme');
  });

  it('sanitizes valid colors/fonts/lengths and rejects CSS injection payloads', () => {
    expect(sanitizeHostThemeValue(HostThemeValueKind.Color, '#0f766e')).toBe('#0f766e');
    expect(sanitizeHostThemeValue(HostThemeValueKind.Color, 'oklch(0.7 0.15 200)')).toBe(
      'oklch(0.7 0.15 200)',
    );
    expect(sanitizeHostThemeValue(HostThemeValueKind.Font, "'Space Grotesk', sans-serif")).toBe(
      "'Space Grotesk', sans-serif",
    );
    expect(sanitizeHostThemeValue(HostThemeValueKind.Length, '1.25rem')).toBe('1.25rem');

    expect(sanitizeHostThemeValue(HostThemeValueKind.Color, 'red; display:none')).toBeNull();
    expect(sanitizeHostThemeValue(HostThemeValueKind.Color, 'url(https://evil.test/x)')).toBeNull();
    expect(sanitizeHostThemeValue(HostThemeValueKind.Font, '@import url(bad)')).toBeNull();
    expect(sanitizeHostThemeValue(HostThemeValueKind.Length, 'expression(alert(1))')).toBeNull();
    expect(sanitizeHostThemeValue(HostThemeValueKind.Length, 'calc(100vh)')).toBeNull();
    expect(
      sanitizeHostThemeValue(HostThemeValueKind.Color, '#123456 } body { color: red'),
    ).toBeNull();

    const css = buildHostThemeCss({
      colors: {
        bg: '#10141e',
        accent: 'red; display: none',
        text: '#f8fafc',
      },
      fonts: {
        sans: "'Inter', sans-serif",
        baseSize: '15px',
      },
      spacing: {
        panelX: '1.5rem',
        section: 'url(javascript:alert(1))',
        radius: '12px',
      },
    });
    expect(css).toContain('--bug-smasher-color-bg: #10141e;');
    expect(css).toContain('--bug-smasher-color-text: #f8fafc;');
    expect(css).toContain("--bug-smasher-font-family: 'Inter', sans-serif;");
    expect(css).toContain('--bug-smasher-font-size: 15px;');
    expect(css).toContain('--bug-smasher-space-panel-x: 1.5rem;');
    expect(css).toContain('--bug-smasher-radius: 12px;');
    expect(css).not.toContain('display: none');
    expect(css).not.toContain('url(');
    expect(css).not.toContain('javascript:');
  });

  it('detects and reacts to host light/dark changes and keeps layout encapsulated (zero part attrs)', async () => {
    document.documentElement.classList.add('dark');
    expect(detectHostResolvedTheme(document, window)).toBe(ResolvedWidgetTheme.Dark);

    const mounted = mountBugSmasherWidget({
      endpoint: 'https://bug-smasher-ce9fb.web.app',
      ingestKey: 'bs_ing_test_key_123456',
      theme: WidgetTheme.Auto,
      hostTheme: {
        colors: { accent: '#38bdf8' },
        spacing: { panelX: '1.5rem' },
      },
      captureConsole: false,
      captureNetwork: false,
      captureWasm: false,
    });

    try {
      expect(mounted.element.getResolvedTheme()).toBe(ResolvedWidgetTheme.Dark);
      expect(mounted.element.getAttribute('data-resolved-theme')).toBe('dark');
      expect(mounted.element.getAttribute('style')).toBeNull();
      expect(mounted.element.shadowRoot?.querySelector('[part]')).toBeNull();
      expect(mounted.element.shadowRoot?.querySelector('[style]')).toBeNull();

      // Switch host from dark -> light and confirm MutationObserver updates data-resolved-theme
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(mounted.element.getResolvedTheme()).toBe(ResolvedWidgetTheme.Light);
      expect(mounted.element.getAttribute('data-resolved-theme')).toBe('light');

      // Explicit setTheme overrides host sync
      mounted.element.setTheme(WidgetTheme.Dark);
      expect(mounted.element.getResolvedTheme()).toBe(ResolvedWidgetTheme.Dark);
      expect(mounted.element.getAttribute('data-resolved-theme')).toBe('dark');
    } finally {
      mounted.destroy();
    }
  });
});
