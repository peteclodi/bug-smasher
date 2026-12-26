import {
  CaptureTargetKind,
  WidgetCorner,
  WidgetTheme,
  mountBugSmasherWidget,
  rectsIntersect,
  type CanvasObjectProvider,
  type SubmitBugResult,
} from '../../packages/web-sdk/src/index.js';
import type { BoundingBox, CapturedObjectDescriptor } from '../../packages/shared/src/index.js';

interface DemoHostRuntimeConfig {
  apiUrl: string;
  dashboardUrl?: string;
  projectId: string;
  ingestKey: string;
}

interface WasmCollectorInstance {
  install_panic_hook(): void;
  record_log(level: string, message: string): void;
  record_panic(message: string, location: string): void;
  set_state_entry(key: string, valueJson: string): void;
  drain_diagnostics_json(): string;
  panic_count(): number;
  log_count(): number;
  clear(): void;
}

interface WasmPkgExports {
  default: (options: { module_or_path: string }) => Promise<{
    readonly memory: WebAssembly.Memory;
    readonly __wbindgen_externrefs?: WebAssembly.Table;
  }>;
  BugSmasherWasmCollector: new (moduleName: string, maxEntries: number) => WasmCollectorInstance;
  bug_smasher_wasm_version: () => string;
}

interface SceneObjectSpec {
  id: string;
  label: string;
  color: string;
  canvasBox: BoundingBox;
  attributes: Record<string, string>;
}

const SCENE_OBJECTS: readonly SceneObjectSpec[] = [
  {
    id: 'scene3d:orbiter-alpha',
    label: 'Orbiter Alpha Mesh',
    color: '#38bdf8',
    canvasBox: { x: 40, y: 45, width: 130, height: 130 },
    attributes: {
      meshId: 'mesh_orbiter_alpha',
      shader: 'wgsl_pbr_lit',
      massSolar: '0.0042',
      velocityKmS: '7.82',
      apiToken: 'synthetic_scene_token_must_redact',
    },
  },
  {
    id: 'scene3d:gravity-well-core',
    label: 'Singularity Core Attractor',
    color: '#f59e0b',
    canvasBox: { x: 255, y: 65, width: 155, height: 140 },
    attributes: {
      meshId: 'mesh_singularity_core',
      shader: 'wgsl_accretion_disk',
      massSolar: '1420.5',
      horizonRadiusKm: '4192',
    },
  },
];

function drawSimulationCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Background coordinate grid
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  for (let x = 0; x <= canvas.width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y <= canvas.height; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  for (const obj of SCENE_OBJECTS) {
    const { x, y, width, height } = obj.canvasBox;
    ctx.fillStyle = obj.color;
    ctx.fillRect(x, y, width, height);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, width, height);

    ctx.fillStyle = '#020617';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.fillText(obj.label, x + 8, y + 22);
  }
}

function toViewportBox(canvas: HTMLCanvasElement, localBox: BoundingBox): BoundingBox {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width > 0 ? rect.width / canvas.width : 1;
  const scaleY = canvas.height > 0 ? rect.height / canvas.height : 1;
  return {
    x: Math.round((rect.left + localBox.x * scaleX) * 100) / 100,
    y: Math.round((rect.top + localBox.y * scaleY) * 100) / 100,
    width: Math.round(localBox.width * scaleX * 100) / 100,
    height: Math.round(localBox.height * scaleY * 100) / 100,
  };
}

function toCanvasDescriptor(
  canvas: HTMLCanvasElement,
  spec: SceneObjectSpec,
): CapturedObjectDescriptor {
  return {
    id: spec.id,
    kind: CaptureTargetKind.CanvasObject,
    label: spec.label,
    selector: 'canvas#sim-canvas',
    tagName: 'canvas-3d-mesh',
    boundingBox: toViewportBox(canvas, spec.canvasBox),
    attributes: { ...spec.attributes },
  };
}

function buildCanvasProvider(canvas: HTMLCanvasElement): CanvasObjectProvider {
  return {
    id: 'gravitation-scene-3d',
    canvas,
    hitTest: (canvasX: number, canvasY: number): CapturedObjectDescriptor | null => {
      const rect = canvas.getBoundingClientRect();
      const normX = rect.width > 0 ? (canvasX / rect.width) * canvas.width : canvasX;
      const normY = rect.height > 0 ? (canvasY / rect.height) * canvas.height : canvasY;
      for (const spec of SCENE_OBJECTS) {
        const b = spec.canvasBox;
        if (normX >= b.x && normX <= b.x + b.width && normY >= b.y && normY <= b.y + b.height) {
          return toCanvasDescriptor(canvas, spec);
        }
      }
      return null;
    },
    queryRect: (
      _canvasRect: BoundingBox,
      viewportRect: BoundingBox,
    ): CapturedObjectDescriptor[] => {
      const hits: CapturedObjectDescriptor[] = [];
      for (const spec of SCENE_OBJECTS) {
        const vpBox = toViewportBox(canvas, spec.canvasBox);
        if (rectsIntersect(viewportRect, vpBox)) {
          hits.push(toCanvasDescriptor(canvas, spec));
        }
      }
      return hits;
    },
  };
}

async function emitSyntheticTelemetry(collector: WasmCollectorInstance): Promise<void> {
  collector.record_log('info', 'Barnes-Hut octree step 1024 completed (4096 bodies)');
  collector.record_panic(
    'index out of bounds: the len is 4096 but the index is 4096',
    'crates/physics/src/octree.rs:187:13',
  );
  collector.set_state_entry('bodyCount', '4096');
  collector.set_state_entry('integrator', '"symplectic-leapfrog"');

  console.info('[gravitation-sim] Orbital frame synced at 120 FPS');
  console.error(
    '[gravitation-sim] Telemetry sync failed for pilot@gravitation.space using Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJwaWxvdCJ9.sig_demo_secret',
  );

  await fetch('/mock-telemetry?api_key=demo_query_secret_98765&step=1024', {
    method: 'GET',
    headers: {
      Authorization: 'Bearer demo_header_secret_54321',
      'X-Sim-Step': '1024',
    },
  });
}

async function bootstrapDemoHost(): Promise<void> {
  const readyBadge = document.getElementById('wasm-ready-badge');
  const submittedOutput = document.getElementById('last-submitted-bug-id');
  const canvas = document.getElementById('sim-canvas') as HTMLCanvasElement | null;
  const triggerTelemetryBtn = document.getElementById('trigger-telemetry-btn');

  if (!canvas) {
    throw new Error('Missing #sim-canvas element');
  }
  drawSimulationCanvas(canvas);

  const cfgRes = await fetch('/demo-config.json', { cache: 'no-store' });
  if (!cfgRes.ok) {
    throw new Error(`Failed to load /demo-config.json: HTTP ${cfgRes.status}`);
  }
  const runtimeCfg = (await cfgRes.json()) as DemoHostRuntimeConfig;

  const wasmRuntimeUrl = '/wasm/bug_smasher_wasm.js';
  const wasmPkg = (await import(wasmRuntimeUrl)) as unknown as WasmPkgExports;
  const wasmInit = await wasmPkg.default({
    module_or_path: '/wasm/bug_smasher_wasm_bg.wasm',
  });

  const collector = new wasmPkg.BugSmasherWasmCollector('gravitation-physics-wasm', 64);
  collector.install_panic_hook();

  let cachedDiagnosticsJson: string | null = null;

  const refreshCachedDiagnostics = (): string => {
    if (
      collector.panic_count() > 0 ||
      collector.log_count() > 0 ||
      cachedDiagnosticsJson === null
    ) {
      cachedDiagnosticsJson = collector.drain_diagnostics_json();
    }
    return cachedDiagnosticsJson;
  };

  const mounted = mountBugSmasherWidget({
    endpoint: runtimeCfg.apiUrl,
    dashboardUrl: runtimeCfg.dashboardUrl,
    projectId: runtimeCfg.projectId,
    ingestKey: runtimeCfg.ingestKey,
    appVersion: '1.4.0-wasm',
    corner: WidgetCorner.BottomRight,
    theme: WidgetTheme.Dark,
    label: 'Report Bug',
    onSubmitted: (result: SubmitBugResult): void => {
      cachedDiagnosticsJson = null;
      if (submittedOutput) {
        submittedOutput.textContent = `Last Bug: ${result.bugId}`;
      }
    },
  });

  mounted.client.registerObjectProvider(buildCanvasProvider(canvas));
  mounted.client.registerWasmBridge({
    name: 'gravitation-physics-wasm',
    version: wasmPkg.bug_smasher_wasm_version(),
    memory: wasmInit.memory,
    table: wasmInit.__wbindgen_externrefs,
    getDiagnostics: (): string => refreshCachedDiagnostics(),
  });

  await emitSyntheticTelemetry(collector);

  triggerTelemetryBtn?.addEventListener('click', () => {
    cachedDiagnosticsJson = null;
    void emitSyntheticTelemetry(collector);
  });

  if (readyBadge) {
    readyBadge.textContent = 'WASM Ready';
  }
}

void bootstrapDemoHost().catch((err: unknown) => {
  const readyBadge = document.getElementById('wasm-ready-badge');
  if (readyBadge) {
    readyBadge.textContent = 'WASM Boot Failed';
  }
  console.error('[demo-host] Startup error:', err instanceof Error ? err.message : 'Unknown error');
});
