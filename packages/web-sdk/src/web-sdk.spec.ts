// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppCapability,
  AppParadigm,
  ArtifactMimeType,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  CanvasContextKind,
  CaptureTargetKind,
  LogLevel,
  WidgetCorner,
  WidgetTheme,
  validateMagicBytes,
} from '@bug-smasher/shared';
import type { BoundingBox, CapturedObjectDescriptor, IngestBugRequest } from '@bug-smasher/shared';
import {
  BugSmasherClient,
  CanvasContextTracker,
  LogCapture,
  NetworkCapture,
  ObjectPicker,
  PickerMode,
  RingBuffer,
  WasmCapture,
  WidgetCaptureMode,
  captureScreenshot,
  describeDomElement,
  detectHostAppProfile,
  mountBugSmasherWidget,
  sha256Hex,
} from './index.js';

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

    // Verify right-docked sidepanel styling and top-layer animation rules
    const styleText = shadow?.querySelector('style')?.textContent ?? '';
    expect(styleText).toContain('inset-inline-end: 0;');
    expect(styleText).toContain('100dvh');
    expect(styleText).toContain('@starting-style');
    expect(styleText).toContain('transition-behavior: allow-discrete');

    // Verify retake preview button and accessible P1–P5 priority selector
    const retakeBtn = shadow?.querySelector<HTMLButtonElement>('.bs-retake-btn');
    expect(retakeBtn).not.toBeNull();
    retakeBtn?.click();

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
  it('classifies pure DOM apps as WebDom and hides WASM UI controls', async () => {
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

    const wasmBadge = mounted.element.shadowRoot?.querySelector<HTMLElement>('[data-badge="wasm"]');
    const wasmToggle = mounted.element.shadowRoot
      ?.querySelector<HTMLInputElement>('#bs-attach-wasm')
      ?.closest('label');
    const cssToggle = mounted.element.shadowRoot
      ?.querySelector<HTMLInputElement>('#bs-attach-css')
      ?.closest('label');
    expect(wasmBadge?.hidden).toBe(true);
    expect(wasmToggle?.hidden).toBe(true);
    expect(cssToggle?.hidden).toBe(false);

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
    const radios = Array.from(shadow?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []);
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
});
