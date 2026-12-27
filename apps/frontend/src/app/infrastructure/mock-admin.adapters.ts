import { Injectable, type Provider } from '@angular/core';
import {
  AppCapability,
  AppParadigm,
  ArtifactKind,
  ArtifactMimeType,
  type BugComment,
  BugPlatform,
  BugPriority,
  type BugReport,
  BugSeverity,
  BugStatus,
  canMcpKeyAccessProject,
  CanvasContextKind,
  CaptureTargetKind,
  CommentAuthorType,
  deriveLegacyMcpProjectId,
  getPermissionsForRole,
  LogLevel,
  type McpKeySummary,
  McpScope,
  priorityToSeverity,
  type Project,
  type ProjectWithKey,
  redactHeaders,
  redactUrl,
  ReportSource,
  resolveReportSource,
  resolveReportType,
  type UserRecord,
  UserRole,
  UserStatus,
  type WidgetConfig,
  WidgetCorner,
  WidgetTheme,
} from '@bug-smasher/shared/core';
import {
  AdminAuthPort,
  AdminBugsPort,
  AdminMcpPort,
  AdminProjectsPort,
  AdminUsersPort,
} from '../domain/admin-ports';
import {
  type ApproveUserInput,
  type AuthSessionResponse,
  type BugFilterCriteria,
  type BugTelemetryBundle,
  type CreateAdHocReportInput,
  type CreatedMcpKeySecret,
  type CreateMcpKeyInput,
  type CreateProjectInput,
  FilterAllOption,
  maskEmailAddress,
  type McpPlaygroundExecution,
  type McpPlaygroundRequest,
  McpToolName,
  type PreAddUserInput,
  type UpdateBugTriageInput,
  type UpdateUserAccessInput,
  WasmFilterMode,
} from '../domain/view-models';

const DEMO_SCREENSHOT_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 675" width="1200" height="675">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#0b1120"/>
        <stop offset="100%" stop-color="#152238"/>
      </linearGradient>
      <linearGradient id="mesh" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#14b8a6" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="#6366f1" stop-opacity="0.32"/>
      </linearGradient>
    </defs>
    <rect width="1200" height="675" fill="url(#bg)"/>
    <rect x="24" y="20" width="1152" height="44" rx="8" fill="#0f172a" stroke="#24324a"/>
    <text x="44" y="47" fill="#5eead4" font-family="monospace" font-size="16" font-weight="bold">VOXEL FORGE STUDIO v2.4.1 [WebGPU + WASM]</text>
    <!-- Object 1: Voxel Mesh Canvas Viewport (x:140, y:96, w:640, h:450) -->
    <rect x="140" y="96" width="640" height="450" rx="10" fill="url(#mesh)" stroke="#38bdf8" stroke-width="2"/>
    <polygon points="460,165 650,270 460,380 270,270" fill="#0d9488" fill-opacity="0.45" stroke="#5eead4" stroke-width="2"/>
    <polygon points="460,380 650,270 650,435 460,520" fill="#1e40af" fill-opacity="0.55" stroke="#60a5fa" stroke-width="2"/>
    <polygon points="460,380 270,270 270,435 460,520" fill="#115e59" fill-opacity="0.55" stroke="#2dd4bf" stroke-width="2"/>
    <text x="166" y="132" fill="#e2e8f0" font-family="monospace" font-size="15">canvas#voxel-stage (Chunk [14, -3] panic!)</text>
    <!-- Object 2: Shader Inspector Panel (x:810, y:96, w:340, h:310) -->
    <rect x="810" y="96" width="340" height="310" rx="10" fill="#0f172a" stroke="#475569" stroke-width="2"/>
    <text x="832" y="132" fill="#f8fafc" font-family="monospace" font-size="15" font-weight="bold">Shader &amp; Buffer Inspector</text>
    <text x="832" y="168" fill="#94a3b8" font-family="monospace" font-size="13">Vertex Buffer: 65,536 / 65,536</text>
    <text x="832" y="198" fill="#f87171" font-family="monospace" font-size="13">ERR: Index 65537 OOB trap</text>
    <rect x="832" y="232" width="296" height="36" rx="6" fill="#1e293b" stroke="#334155"/>
    <text x="850" y="255" fill="#5eead4" font-family="monospace" font-size="13">Rebuild Chunk Octree</text>
    <!-- Object 3: FPS & Linear Memory HUD (x:810, y:430, w:340, h:116) -->
    <rect x="810" y="430" width="340" height="116" rx="10" fill="#111827" stroke="#6366f1" stroke-width="2"/>
    <text x="832" y="464" fill="#c084fc" font-family="monospace" font-size="14" font-weight="bold">WASM Telemetry HUD</text>
    <text x="832" y="494" fill="#cbd5e1" font-family="monospace" font-size="13">Pages: 512 (32.00 MB) | 19.4 FPS</text>
    <text x="832" y="520" fill="#fbbf24" font-family="monospace" font-size="12">Trap: unreachable @ chunk.rs:142</text>
  </svg>`,
);

export const DEMO_SCREENSHOT_DATA_URL = `data:image/svg+xml;charset=utf-8,${DEMO_SCREENSHOT_SVG}`;

export function createDemoProjects(): Project[] {
  return [
    {
      id: 'proj-voxel-engine',
      name: 'Voxel Forge Studio',
      slug: 'voxel-forge-studio',
      platform: BugPlatform.Wasm,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-23T18:30:00.000Z',
      ingestKeyPrefix: 'bsk_live_vx91_',
      targets: ['Web App', 'WASM Engine', 'Shader Inspector', 'Bug Smasher Widget'],
      widgetConfig: {
        corner: WidgetCorner.BottomRight,
        theme: WidgetTheme.Dark,
        hotkey: 'Alt+Shift+B',
        captureConsole: true,
        captureNetwork: true,
        captureWasm: true,
        maxLogEntries: 250,
        maxNetworkEntries: 120,
        allowedOrigins: ['https://studio.voxelforge.dev', 'http://127.0.0.1:4300'],
      },
    },
    {
      id: 'proj-native-cad',
      name: 'HyperCAD Native Desktop & Android',
      slug: 'hypercad-native',
      platform: BugPlatform.Windows,
      createdAt: '2026-12-05T14:20:00.000Z',
      updatedAt: '2026-12-22T09:15:00.000Z',
      ingestKeyPrefix: 'bsk_live_hc44_',
      targets: ['Windows Native', 'Android Native', 'DX12 Renderer', 'Vulkan Renderer'],
      widgetConfig: {
        corner: WidgetCorner.TopRight,
        theme: WidgetTheme.Auto,
        hotkey: 'Ctrl+Shift+F12',
        captureConsole: true,
        captureNetwork: true,
        captureWasm: false,
        maxLogEntries: 500,
        maxNetworkEntries: 200,
        allowedOrigins: ['https://cad.hypercad.io'],
      },
    },
  ];
}

export function createDemoBugs(): BugReport[] {
  return [
    {
      id: 'bug-wasm-panic-001',
      projectId: 'proj-voxel-engine',
      title: 'Rust WASM panic in voxel_mesher when subdividing octree chunk [14, -3]',
      description:
        'Marquee selection captured the WebGPU canvas mesh, shader inspector, and WASM memory HUD immediately after runtime unreachable trap during high-density Boolean union.',
      severity: BugSeverity.Critical,
      priority: BugPriority.P1,
      status: BugStatus.Open,
      platform: BugPlatform.Wasm,
      environment: {
        platform: BugPlatform.Wasm,
        appVersion: '2.4.1-rc.3',
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/136.0.0.0',
        osName: 'Linux',
        osVersion: '6.12 x86_64',
        locale: 'en-US',
        timezone: 'America/Chicago',
        url: 'https://studio.voxelforge.dev/workspace/scene-88',
        viewportWidth: 1200,
        viewportHeight: 675,
        devicePixelRatio: 2,
        gpuRenderer: 'ANGLE (NVIDIA RTX 4080, Vulkan 1.3)',
        cpuCores: 16,
        memoryMb: 32768,
        hostProfile: {
          platform: BugPlatform.Wasm,
          paradigm: AppParadigm.WebCanvas3dWasm,
          capabilities: [
            AppCapability.DomInspection,
            AppCapability.ComputedCss,
            AppCapability.WebGpu,
            AppCapability.WasmRuntime,
            AppCapability.ConsoleLogs,
            AppCapability.NetworkLogs,
          ],
          canvases: [
            {
              contextType: CanvasContextKind.WebGpu,
              width: 1200,
              height: 675,
              selector: 'canvas#voxel-stage',
              renderer: 'ANGLE (NVIDIA RTX 4080, Vulkan 1.3)',
              hasObjectProvider: true,
            },
          ],
          touchFriendly: false,
          summary: 'Web · DOM + CSS + WebGPU 3D + WASM',
        },
      },
      captureTarget: {
        kind: CaptureTargetKind.MarqueeGroup,
        boundingBox: { x: 130, y: 88, width: 1030, height: 468 },
        note: 'Marquee capture spanning active WebGPU canvas and right-hand WASM telemetry panels',
        objects: [
          {
            id: 'obj-voxel-canvas',
            kind: CaptureTargetKind.CanvasObject,
            label: 'Voxel Terrain Mesh #chunk_14_-3',
            selector: 'canvas#voxel-stage',
            tagName: 'CANVAS',
            boundingBox: { x: 140, y: 96, width: 640, height: 450 },
            attributes: {
              meshId: 'chunk_14_-3',
              shaderPipeline: 'pbr_voxel_instanced_wgsl',
              vertexCount: '65537',
              drawCalls: '142',
              gpuBufferBytes: '16777216',
            },
            canvasContext: {
              contextType: CanvasContextKind.WebGpu,
              width: 640,
              height: 450,
              selector: 'canvas#voxel-stage',
              renderer: 'ANGLE (NVIDIA RTX 4080, Vulkan 1.3)',
              hasObjectProvider: true,
            },
          },
          {
            id: 'obj-shader-panel',
            kind: CaptureTargetKind.DomElement,
            label: 'Shader & Buffer Inspector',
            selector: 'aside[data-panel="shader-inspector"]',
            tagName: 'ASIDE',
            boundingBox: { x: 810, y: 96, width: 340, height: 310 },
            attributes: {
              activePass: 'greedy_meshing_cs',
              bindGroupStatus: 'overflow_trap',
              selectedMaterial: 'basalt_layered_04',
            },
            computedStyles: {
              display: 'flex',
              'flex-direction': 'column',
              position: 'relative',
              width: '340px',
              padding: '16px',
              'background-color': 'rgb(15, 23, 42)',
            },
          },
          {
            id: 'obj-wasm-hud',
            kind: CaptureTargetKind.DomElement,
            label: 'WASM Telemetry HUD',
            selector: 'section#wasm-telemetry-hud',
            tagName: 'SECTION',
            boundingBox: { x: 810, y: 430, width: 340, height: 116 },
            attributes: {
              fps: '19.4',
              wasmPages: '512',
              lastTrap: 'RuntimeError: unreachable',
            },
          },
        ],
      },
      wasmDiagnostics: {
        totalMemoryBytes: 33554432,
        panicCount: 1,
        capturedAt: '2026-12-23T19:42:11.000Z',
        modules: [
          {
            name: 'voxel_mesher.wasm',
            version: '0.9.4',
            memoryBytes: 25165824,
            memoryPages: 384,
            tableLength: 128,
            lastPanicMessage:
              'panicked at crates/voxel-mesher/src/chunk.rs:142:9: index out of bounds: the len is 65536 but the index is 65537',
            lastPanicLocation: 'crates/voxel-mesher/src/chunk.rs:142:9',
          },
          {
            name: 'physics_rapier.wasm',
            version: '0.22.0',
            memoryBytes: 8388608,
            memoryPages: 128,
            tableLength: 64,
          },
        ],
        customState: {
          activeTool: 'boolean_union_brush',
          octreeDepth: 9,
          dirtyChunks: 17,
          deterministicSeed: '0x9fa2c401',
        },
      },
      artifacts: [
        {
          artifactId: 'art-screen-001',
          kind: ArtifactKind.Screenshot,
          filename: 'capture-marquee-001.png',
          mimeType: ArtifactMimeType.Png,
          sizeBytes: 284120,
          sha256: 'a3f5c8e90123456789abcdef0123456789abcdef0123456789abcdef01234567',
          gcsPath: 'projects/proj-voxel-engine/bugs/bug-wasm-panic-001/capture-marquee-001.png',
          uploadedAt: '2026-12-23T19:42:12.000Z',
          verified: true,
        },
        {
          artifactId: 'art-wasm-001',
          kind: ArtifactKind.WasmDiagnostics,
          filename: 'wasm-diagnostics.json',
          mimeType: ArtifactMimeType.Json,
          sizeBytes: 14820,
          sha256: 'b4e6d7f80123456789abcdef0123456789abcdef0123456789abcdef01234567',
          gcsPath: 'projects/proj-voxel-engine/bugs/bug-wasm-panic-001/wasm-diagnostics.json',
          uploadedAt: '2026-12-23T19:42:12.000Z',
          verified: true,
        },
      ],
      tags: ['wasm-panic', 'webgpu', 'octree', 'marquee-capture'],
      reporterEmail: 'elena.vance@voxelforge.dev',
      assignee: 'pete',
      createdAt: '2026-12-23T19:42:14.000Z',
      updatedAt: '2026-12-23T19:45:00.000Z',
      finalizedAt: '2026-12-23T19:42:15.000Z',
      commentCount: 2,
    },
    {
      id: 'bug-web-checkout-002',
      projectId: 'proj-voxel-engine',
      title: 'Export GLTF modal submit button stays disabled after license refresh',
      description:
        'Single DOM element capture on button[data-action="export-gltf"]. Network log shows HTTP 429 on /api/v2/licenses/verify.',
      severity: BugSeverity.High,
      priority: BugPriority.P2,
      status: BugStatus.InProgress,
      platform: BugPlatform.Web,
      environment: {
        platform: BugPlatform.Web,
        appVersion: '2.4.1-rc.3',
        osName: 'macOS',
        osVersion: '15.2',
        url: 'https://studio.voxelforge.dev/export',
        viewportWidth: 1440,
        viewportHeight: 900,
        devicePixelRatio: 2,
      },
      captureTarget: {
        kind: CaptureTargetKind.DomElement,
        boundingBox: { x: 832, y: 232, width: 296, height: 36 },
        objects: [
          {
            id: 'obj-export-btn',
            kind: CaptureTargetKind.DomElement,
            label: 'Export Binary GLTF (.glb)',
            selector: 'button[data-action="export-gltf"]',
            tagName: 'BUTTON',
            boundingBox: { x: 832, y: 232, width: 296, height: 36 },
            attributes: {
              disabled: 'true',
              ariaBusy: 'false',
              licenseState: 'stale_rate_limited',
            },
          },
        ],
      },
      artifacts: [
        {
          artifactId: 'art-screen-002',
          kind: ArtifactKind.Screenshot,
          filename: 'export-button.png',
          mimeType: ArtifactMimeType.Png,
          sizeBytes: 112400,
          sha256: 'c5f7e8a90123456789abcdef0123456789abcdef0123456789abcdef01234567',
          gcsPath: 'projects/proj-voxel-engine/bugs/bug-web-checkout-002/export-button.png',
          uploadedAt: '2026-12-23T17:10:00.000Z',
          verified: true,
        },
      ],
      tags: ['ui-state', 'rate-limit'],
      reporterEmail: 'marcus.chen@voxelforge.dev',
      createdAt: '2026-12-23T17:10:05.000Z',
      updatedAt: '2026-12-23T18:00:00.000Z',
      finalizedAt: '2026-12-23T17:10:06.000Z',
      commentCount: 1,
    },
    {
      id: 'bug-win-dx12-003',
      projectId: 'proj-native-cad',
      title: 'Windows wgpu DX12 swapchain device lost when undocking multi-monitor viewport',
      description:
        'Captured from embedded egui overlay with attached MiniDump and wgpu validation breadcrumbs.',
      severity: BugSeverity.High,
      priority: BugPriority.P2,
      status: BugStatus.Open,
      platform: BugPlatform.Windows,
      environment: {
        platform: BugPlatform.Windows,
        appVersion: '1.18.0-win64',
        osName: 'Windows',
        osVersion: '11 Pro 24H2 (Build 26100)',
        viewportWidth: 2560,
        viewportHeight: 1440,
        devicePixelRatio: 1.5,
        gpuRenderer: 'DirectX 12 (AMD Radeon RX 7900 XTX)',
        cpuCores: 24,
        memoryMb: 65536,
      },
      captureTarget: {
        kind: CaptureTargetKind.NativeWindow,
        objects: [
          {
            id: 'obj-egui-dock',
            kind: CaptureTargetKind.NativeWindow,
            label: 'egui::ViewportId::SecondaryCadPane',
            tagName: 'WGPU_SURFACE',
            boundingBox: { x: 140, y: 96, width: 640, height: 450 },
            attributes: {
              presentMode: 'Mailbox',
              dxgiError: 'DXGI_ERROR_DEVICE_REMOVED (0x887A0005)',
              dpiScale: '1.5',
            },
          },
        ],
      },
      artifacts: [
        {
          artifactId: 'art-dmp-003',
          kind: ArtifactKind.MiniDump,
          filename: 'hypercad-crash-9912.dmp',
          mimeType: ArtifactMimeType.MiniDump,
          sizeBytes: 1843200,
          sha256: 'd6a8f9b00123456789abcdef0123456789abcdef0123456789abcdef01234567',
          gcsPath: 'projects/proj-native-cad/bugs/bug-win-dx12-003/hypercad-crash-9912.dmp',
          uploadedAt: '2026-12-23T15:20:00.000Z',
          verified: true,
        },
      ],
      tags: ['windows', 'dx12', 'wgpu', 'minidump'],
      reporterEmail: 'sara.kovacs@hypercad.io',
      createdAt: '2026-12-23T15:20:10.000Z',
      updatedAt: '2026-12-23T15:20:10.000Z',
      finalizedAt: '2026-12-23T15:20:11.000Z',
      commentCount: 0,
    },
    {
      id: 'bug-android-vk-004',
      projectId: 'proj-native-cad',
      title: 'Android NDK Vulkan surface recreate race on foldable screen unfold',
      description: 'Captured via egui touch bug widget on Pixel 9 Pro Fold.',
      severity: BugSeverity.Medium,
      priority: BugPriority.P3,
      status: BugStatus.Resolved,
      platform: BugPlatform.Android,
      environment: {
        platform: BugPlatform.Android,
        appVersion: '1.18.0-android-arm64',
        osName: 'Android',
        osVersion: '16 (API 36)',
        viewportWidth: 2076,
        viewportHeight: 2152,
        devicePixelRatio: 3,
        gpuRenderer: 'Mali-G715 Immortalis (Vulkan 1.3)',
      },
      artifacts: [],
      tags: ['android', 'vulkan', 'foldable'],
      createdAt: '2026-12-22T11:05:00.000Z',
      updatedAt: '2026-12-23T09:00:00.000Z',
      finalizedAt: '2026-12-22T11:05:04.000Z',
      commentCount: 1,
    },
  ];
}

export function createDemoTelemetry(bugId: string): BugTelemetryBundle {
  return {
    bugId,
    screenshotDataUrl: DEMO_SCREENSHOT_DATA_URL,
    screenshotWidth: 1200,
    screenshotHeight: 675,
    appLogs: [
      {
        timestamp: '2026-12-23T19:42:08.110Z',
        level: LogLevel.Info,
        source: 'voxel-editor::workspace',
        message: 'Loaded octree scene-88 with 142 active chunks (WebGPU compute enabled).',
      },
      {
        timestamp: '2026-12-23T19:42:10.402Z',
        level: LogLevel.Warn,
        source: 'voxel_mesher::arena',
        message: 'Chunk [14, -3] vertex arena reached 98.4% capacity (64,512 / 65,536 vertices).',
        attributes: { chunkX: 14, chunkZ: -3, capacity: 65536 },
      },
      {
        timestamp: '2026-12-23T19:42:10.994Z',
        level: LogLevel.Error,
        source: 'bug_smasher_wasm::panic_hook',
        message:
          'panicked at crates/voxel-mesher/src/chunk.rs:142:9: index out of bounds: the len is 65536 but the index is 65537',
        stack:
          'at voxel_mesher::chunk::append_quad (chunk.rs:142:9)\nat voxel_mesher::greedy::mesh_subchunk (greedy.rs:88:17)\nat WebAssembly.instantiate.wasm-function[214]',
      },
      {
        timestamp: '2026-12-23T19:42:11.005Z',
        level: LogLevel.Fatal,
        source: 'webgpu::pipeline_runner',
        message: 'Aborted compute dispatch after WASM RuntimeError: unreachable.',
      },
    ],
    networkLogs: [
      {
        timestamp: '2026-12-23T19:42:07.500Z',
        method: 'GET',
        url: redactUrl('https://studio.voxelforge.dev/api/scenes/scene-88?token=sec_99182'),
        status: 200,
        durationMs: 42,
        requestHeaders: redactHeaders({
          Accept: 'application/octet-stream',
          Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.sig',
        }),
        responseHeaders: redactHeaders({
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'private, no-store',
        }),
      },
      {
        timestamp: '2026-12-23T19:42:09.850Z',
        method: 'POST',
        url: redactUrl('https://studio.voxelforge.dev/api/telemetry/checkpoint?api_key= secret123'),
        status: 429,
        durationMs: 118,
        requestHeaders: redactHeaders({
          'Content-Type': 'application/json',
          'X-Api-Key': 'raw-secret-key',
        }),
        errorMessage: 'Rate limit exceeded during rapid brush stroke autosave',
      },
    ],
    nativeDiagnostics: {
      osName: 'Windows 11 Pro 24H2 / Linux WebGPU Host',
      osVersion: 'Build 26100 / Kernel 6.12',
      gpuBackend: 'wgpu 24.0 (Vulkan 1.3 / DirectX 12)',
      adapterName: 'NVIDIA GeForce RTX 4080 (DiscreteGpu)',
      exceptionCode: '0x887A0005 (DXGI_ERROR_DEVICE_REMOVED)',
      crashingThread: 'wgpu-render-worker-02',
      minidumpArtifactId: 'art-dmp-003',
      breadcrumbs: [
        '[19:42:06.100] egui_wgpu::renderer initialized surface (format: Bgra8UnormSrgb)',
        '[19:42:09.410] user dragged secondary CAD viewport across DPI boundary (1.0 -> 1.5)',
        '[19:42:10.990] capture_framebuffer_png captured 1200x675 RGBA buffer (284 KB)',
      ],
    },
  };
}

export function createDemoComments(bugId: string): BugComment[] {
  return [
    {
      id: 'cmt-001',
      bugId,
      projectId: 'proj-voxel-engine',
      authorId: 'usr-elena',
      authorName: 'Elena Vance',
      authorType: CommentAuthorType.User,
      body: 'Happens consistently whenever the Boolean union brush crosses a 64x64x64 octree seam.',
      createdAt: '2026-12-23T19:43:10.000Z',
    },
    {
      id: 'cmt-002',
      bugId,
      projectId: 'proj-voxel-engine',
      authorId: 'agent-antigravity-mcp',
      authorName: 'Antigravity Triage Agent (MCP)',
      authorType: CommentAuthorType.Agent,
      body: 'Verified via get_wasm_diagnostics: voxel_mesher.wasm pre-allocates u16 vertex indices (max 65,536). Recommend widening SlabIndex to u32 before greedy quad emission.',
      createdAt: '2026-12-23T19:44:52.000Z',
    },
  ];
}

export function createDemoMcpKeys(): McpKeySummary[] {
  return [
    {
      id: 'mcpk-001',
      projectId: '*',
      projectIds: null,
      name: 'Antigravity Workspace Triage Key',
      keyPrefix: 'bsm_live_ag82_',
      scopes: [McpScope.Read, McpScope.Triage],
      createdBy: 'pete@bugsmasher.dev',
      createdAt: '2026-12-18T16:00:00.000Z',
      lastUsedAt: '2026-12-23T19:44:52.000Z',
    },
    {
      id: 'mcpk-002',
      projectId: 'proj-voxel-engine',
      projectIds: ['proj-voxel-engine'],
      name: 'CI Read-Only Regression Auditor',
      keyPrefix: 'bsm_live_ci19_',
      scopes: [McpScope.Read],
      createdBy: 'pete@bugsmasher.dev',
      createdAt: '2026-12-10T08:30:00.000Z',
    },
  ];
}

@Injectable()
export class MockAdminAuthAdapter extends AdminAuthPort {
  private authenticated = true;
  private currentEmail = 'pete@bugsmasher.dev';

  setInitialAuthenticated(isAuthed: boolean): void {
    this.authenticated = isAuthed;
  }

  override async getSession(): Promise<AuthSessionResponse> {
    if (!this.authenticated) {
      return {
        authenticated: false,
        user: null,
        csrfToken: null,
        devModeEnabled: true,
      };
    }
    return {
      authenticated: true,
      csrfToken: 'csrf_mem_demo_9f8e7d6c5b4a',
      devModeEnabled: true,
      user: {
        uid: 'admin-pete-01',
        email: this.currentEmail,
        maskedEmail: maskEmailAddress(this.currentEmail),
        displayName: 'Pete (Lead Admin)',
        role: UserRole.Admin,
        permissions: getPermissionsForRole(UserRole.Admin),
        projectIds: null,
        isAdmin: true,
      },
    };
  }

  override async signInWithGoogle(): Promise<AuthSessionResponse> {
    this.authenticated = true;
    return this.getSession();
  }

  override async signInWithEmailPassword(
    email: string,
    _password: string,
  ): Promise<AuthSessionResponse> {
    this.authenticated = true;
    this.currentEmail = email;
    return this.getSession();
  }

  override async signInDevLocal(email: string): Promise<AuthSessionResponse> {
    this.authenticated = true;
    this.currentEmail = email;
    return this.getSession();
  }

  override async signOut(): Promise<void> {
    this.authenticated = false;
  }

  override async isFirebaseReady(): Promise<boolean> {
    return true;
  }
}

@Injectable()
export class MockAdminBugsAdapter extends AdminBugsPort {
  private bugs: BugReport[] = createDemoBugs();
  private readonly commentsByBug = new Map<string, BugComment[]>([
    ['bug-wasm-panic-001', createDemoComments('bug-wasm-panic-001')],
    ['bug-web-checkout-002', createDemoComments('bug-web-checkout-002').slice(0, 1)],
  ]);

  override async listBugs(filters: BugFilterCriteria): Promise<BugReport[]> {
    return this.bugs.filter((bug) => {
      if (filters.projectId && bug.projectId !== filters.projectId) {
        return false;
      }
      if (filters.platform !== FilterAllOption.All && bug.platform !== filters.platform) {
        return false;
      }
      if (
        filters.reportType !== FilterAllOption.All &&
        resolveReportType(bug.reportType) !== filters.reportType
      ) {
        return false;
      }
      if (
        filters.reportSource !== FilterAllOption.All &&
        resolveReportSource(bug.reportSource) !== filters.reportSource
      ) {
        return false;
      }
      if (filters.status !== FilterAllOption.All && bug.status !== filters.status) {
        return false;
      }
      if (filters.severity !== FilterAllOption.All && bug.severity !== filters.severity) {
        return false;
      }
      if (
        filters.priority !== FilterAllOption.All &&
        (bug.priority ?? BugPriority.P3) !== filters.priority
      ) {
        return false;
      }
      if (filters.wasmFilter === WasmFilterMode.HasWasmError) {
        const hasWasm =
          bug.platform === BugPlatform.Wasm || (bug.wasmDiagnostics?.panicCount ?? 0) > 0;
        if (!hasWasm) {
          return false;
        }
      }
      return true;
    });
  }

  override async createAdHocReport(input: CreateAdHocReportInput): Promise<BugReport> {
    const now = new Date().toISOString();
    const id = `bug-adhoc-${Date.now()}`;
    const platform = input.platform ?? BugPlatform.Web;
    const created: BugReport = {
      id,
      projectId: input.projectId,
      reportType: input.reportType,
      reportSource: ReportSource.AdminApp,
      ...(input.reportTarget ? { reportTarget: input.reportTarget } : {}),
      title: input.title,
      description: input.description,
      priority: input.priority,
      severity: priorityToSeverity(input.priority),
      status: BugStatus.Open,
      platform,
      environment: {
        platform,
        appVersion: 'admin-dashboard',
      },
      artifacts: [],
      tags: input.tags ?? [],
      createdAt: now,
      updatedAt: now,
      finalizedAt: now,
      commentCount: 0,
    };
    this.bugs = [created, ...this.bugs];
    return created;
  }

  override async getBugById(bugId: string): Promise<BugReport | null> {
    return this.bugs.find((item) => item.id === bugId) ?? null;
  }

  override async getBugTelemetry(bugId: string): Promise<BugTelemetryBundle> {
    return createDemoTelemetry(bugId);
  }

  override async updateBugTriage(input: UpdateBugTriageInput): Promise<BugReport> {
    const existing = this.bugs.find((item) => item.id === input.bugId);
    if (!existing) {
      throw new Error(`Bug ${input.bugId} not found`);
    }
    const updated: BugReport = {
      ...existing,
      status: input.status ?? existing.status,
      severity: input.severity ?? existing.severity,
      priority: input.priority ?? existing.priority,
      assignee: input.assignee ?? existing.assignee,
      updatedAt: '2026-12-23T21:00:00.000Z',
    };
    this.bugs = this.bugs.map((item) => (item.id === updated.id ? updated : item));
    return updated;
  }

  override async listComments(bugId: string): Promise<BugComment[]> {
    return [...(this.commentsByBug.get(bugId) ?? [])];
  }

  override async addComment(bugId: string, body: string): Promise<BugComment> {
    const nextComment: BugComment = {
      id: `cmt-${Date.now()}`,
      bugId,
      projectId: 'proj-voxel-engine',
      authorId: 'admin-pete-01',
      authorName: 'Pete (Lead Admin)',
      authorType: CommentAuthorType.User,
      body,
      createdAt: '2026-12-23T21:05:00.000Z',
    };
    const prev = this.commentsByBug.get(bugId) ?? [];
    this.commentsByBug.set(bugId, [...prev, nextComment]);
    return nextComment;
  }

  override getArtifactDownloadUrl(bugId: string, artifactId: string): string {
    return `/api/v1/bugs/${encodeURIComponent(bugId)}/artifacts/${encodeURIComponent(artifactId)}`;
  }
}

@Injectable()
export class MockAdminProjectsAdapter extends AdminProjectsPort {
  private projects: Project[] = createDemoProjects();
  private rotationCounter = 1;

  override async listProjects(): Promise<Project[]> {
    return [...this.projects];
  }

  override async createProject(input: CreateProjectInput): Promise<ProjectWithKey> {
    const prefix = `bsk_live_${input.slug
      .replace(/[^a-z0-9]/gi, '')
      .slice(0, 4)
      .toLowerCase()}_`;
    const created: Project = {
      id: `proj-${input.slug}`,
      name: input.name,
      slug: input.slug,
      platform: input.platform,
      createdAt: '2026-12-23T21:00:00.000Z',
      updatedAt: '2026-12-23T21:00:00.000Z',
      ingestKeyPrefix: prefix,
      ...(input.targets ? { targets: [...input.targets] } : {}),
      widgetConfig: {
        corner: WidgetCorner.BottomRight,
        theme: WidgetTheme.Dark,
        hotkey: 'Alt+Shift+B',
        captureConsole: true,
        captureNetwork: true,
        captureWasm: input.platform === BugPlatform.Wasm,
        maxLogEntries: 250,
        maxNetworkEntries: 120,
        allowedOrigins: input.allowedOrigins,
      },
    };
    this.projects = [...this.projects, created];
    return {
      ...created,
      ingestKey: `${prefix}99a8b7c6d5e4f3a2b1c0`,
    };
  }

  override async updateWidgetConfig(
    projectId: string,
    widgetConfig: WidgetConfig,
  ): Promise<Project> {
    const found = this.projects.find((p) => p.id === projectId);
    if (!found) {
      throw new Error(`Project ${projectId} not found`);
    }
    const updated: Project = {
      ...found,
      widgetConfig: {
        ...widgetConfig,
        allowedOrigins: [...widgetConfig.allowedOrigins],
      },
      updatedAt: '2026-12-23T21:10:00.000Z',
    };
    this.projects = this.projects.map((p) => (p.id === projectId ? updated : p));
    return updated;
  }

  override async updateProjectTargets(projectId: string, targets: string[]): Promise<Project> {
    const found = this.projects.find((p) => p.id === projectId);
    if (!found) {
      throw new Error(`Project ${projectId} not found`);
    }
    const updated: Project = {
      ...found,
      targets: [...targets],
      updatedAt: '2026-12-23T21:11:00.000Z',
    };
    this.projects = this.projects.map((p) => (p.id === projectId ? updated : p));
    return updated;
  }

  override async rotateIngestKey(projectId: string): Promise<ProjectWithKey> {
    const found = this.projects.find((p) => p.id === projectId);
    if (!found) {
      throw new Error(`Project ${projectId} not found`);
    }
    this.rotationCounter += 1;
    const nextPrefix = `bsk_live_rot${this.rotationCounter}_`;
    const updated: Project = {
      ...found,
      ingestKeyPrefix: nextPrefix,
      updatedAt: '2026-12-23T21:12:00.000Z',
    };
    this.projects = this.projects.map((p) => (p.id === projectId ? updated : p));
    return {
      ...updated,
      ingestKey: `${nextPrefix}secret7f8e9d0c1b2a3948`,
    };
  }
}

@Injectable()
export class MockAdminMcpAdapter extends AdminMcpPort {
  private keys: McpKeySummary[] = createDemoMcpKeys();
  private keySeq = 10;

  override async listKeys(projectId: string): Promise<McpKeySummary[]> {
    return this.keys.filter((k) =>
      projectId === '' ? true : canMcpKeyAccessProject(k, projectId),
    );
  }

  override async createKey(input: CreateMcpKeyInput): Promise<CreatedMcpKeySecret> {
    this.keySeq += 1;
    const prefix = `bsm_live_k${this.keySeq}_`;
    const resolvedIds =
      input.projectIds !== undefined
        ? input.projectIds
        : input.projectId && input.projectId !== '*'
          ? [input.projectId]
          : null;
    const summary: McpKeySummary = {
      id: `mcpk-${this.keySeq}`,
      projectId: deriveLegacyMcpProjectId(resolvedIds),
      projectIds: resolvedIds,
      name: input.name,
      keyPrefix: prefix,
      scopes: [...input.scopes],
      createdBy: 'pete@bugsmasher.dev',
      createdAt: '2026-12-23T21:15:00.000Z',
    };
    this.keys = [summary, ...this.keys];
    return {
      summary,
      rawToken: `${prefix}4f8a9c2e1d7b6a5039182736`,
    };
  }

  override async revokeKey(keyId: string): Promise<McpKeySummary> {
    const target = this.keys.find((k) => k.id === keyId);
    if (!target) {
      throw new Error(`Key ${keyId} not found`);
    }
    const revoked: McpKeySummary = {
      ...target,
      revokedAt: '2026-12-23T21:16:00.000Z',
    };
    this.keys = this.keys.map((k) => (k.id === keyId ? revoked : k));
    return revoked;
  }

  override async invokeTool(request: McpPlaygroundRequest): Promise<McpPlaygroundExecution> {
    const demoBugs = createDemoBugs();
    let payload: unknown;

    switch (request.toolName) {
      case McpToolName.ListProjects:
        payload = {
          tool: McpToolName.ListProjects,
          projects: createDemoProjects(),
        };
        break;
      case McpToolName.SearchBugs: {
        const severityFilter = request.argumentsObject['severity'];
        const matched = demoBugs.filter((bug) =>
          typeof severityFilter === 'string' ? bug.severity === severityFilter : true,
        );
        payload = {
          tool: McpToolName.SearchBugs,
          totalMatched: matched.length,
          bugs: matched.map((b) => ({
            id: b.id,
            title: b.title,
            severity: b.severity,
            status: b.status,
            platform: b.platform,
            hasWasmDiagnostics: Boolean(b.wasmDiagnostics),
          })),
        };
        break;
      }
      case McpToolName.GetBugDetails:
        payload = {
          tool: McpToolName.GetBugDetails,
          bug: demoBugs[0],
        };
        break;
      case McpToolName.GetWasmDiagnostics:
        payload = {
          tool: McpToolName.GetWasmDiagnostics,
          bugId: demoBugs[0]?.id,
          wasmDiagnostics: demoBugs[0]?.wasmDiagnostics,
        };
        break;
      case McpToolName.TriageBug:
        payload = {
          tool: McpToolName.TriageBug,
          updated: true,
          appliedArguments: request.argumentsObject,
        };
        break;
      case McpToolName.AddBugComment:
        payload = {
          tool: McpToolName.AddBugComment,
          commentId: 'cmt-agent-901',
          stored: true,
          appliedArguments: request.argumentsObject,
        };
        break;
      case McpToolName.GenerateWidgetSnippet:
        payload = {
          tool: McpToolName.GenerateWidgetSnippet,
          projectId: request.projectId,
          target: request.argumentsObject['target'] ?? 'web',
        };
        break;
    }

    return {
      result: {
        toolName: request.toolName,
        ok: true,
        durationMs: 14,
        outputSummary: `Executed ${request.toolName} for project ${request.projectId} in 14 ms`,
      },
      formattedPayload: JSON.stringify(payload, null, 2),
      executedAt: '2026-12-23T21:18:00.000Z',
    };
  }
}

@Injectable()
export class MockAdminUsersAdapter extends AdminUsersPort {
  private users: UserRecord[] = [
    {
      id: 'usr-pending-harry',
      uid: 'uid-harry-01',
      email: 'harry.clodi@gmail.com',
      displayName: 'Harry Clodi',
      role: UserRole.Viewer,
      status: UserStatus.Pending,
      projectIds: null,
      createdAt: '2026-12-23T22:10:00.000Z',
      updatedAt: '2026-12-23T22:15:00.000Z',
      requestedAt: '2026-12-23T22:10:00.000Z',
      lastAttemptAt: '2026-12-23T22:15:00.000Z',
      attemptCount: 2,
    },
    {
      id: 'admin-pete-01',
      uid: 'admin-pete-01',
      email: 'pete@bugsmasher.dev',
      displayName: 'Pete (Lead Admin)',
      role: UserRole.Admin,
      status: UserStatus.Active,
      projectIds: null,
      createdAt: '2026-12-01T09:00:00.000Z',
      updatedAt: '2026-12-23T21:00:00.000Z',
      lastLoginAt: '2026-12-23T21:00:00.000Z',
    },
    {
      id: 'usr-triager-sam',
      uid: 'uid-sam-02',
      email: 'sam@voxelforge.dev',
      displayName: 'Sam Rivera',
      role: UserRole.Triager,
      status: UserStatus.Active,
      projectIds: ['proj-voxel-engine'],
      createdAt: '2026-12-10T12:00:00.000Z',
      updatedAt: '2026-12-22T18:00:00.000Z',
      lastLoginAt: '2026-12-22T18:00:00.000Z',
    },
  ];

  override async listUsers(status?: UserStatus): Promise<UserRecord[]> {
    return this.users
      .filter((u) => (status ? u.status === status : true))
      .map((u) => ({ ...u, projectIds: u.projectIds ? [...u.projectIds] : null }));
  }

  override async preAddUser(input: PreAddUserInput): Promise<UserRecord> {
    const email = input.email.trim().toLowerCase();
    const now = new Date().toISOString();
    const created: UserRecord = {
      id: `invite_${this.users.length + 1}`,
      uid: null,
      email,
      displayName: input.displayName?.trim() || email.split('@')[0] || email,
      role: input.role,
      status: UserStatus.Active,
      projectIds: input.projectIds ? [...input.projectIds] : null,
      createdAt: now,
      updatedAt: now,
      invitedBy: 'admin-pete-01',
    };
    this.users = [created, ...this.users];
    return { ...created };
  }

  override async approveUser(input: ApproveUserInput): Promise<UserRecord> {
    const now = new Date().toISOString();
    let updated: UserRecord | undefined;
    this.users = this.users.map((u) => {
      if (u.id !== input.userId) {
        return u;
      }
      updated = {
        ...u,
        role: input.role,
        projectIds: input.projectIds ? [...input.projectIds] : null,
        status: UserStatus.Active,
        reviewedBy: 'admin-pete-01',
        reviewedAt: now,
        updatedAt: now,
      };
      return updated;
    });
    if (!updated) {
      throw new Error(`User ${input.userId} not found`);
    }
    return { ...updated };
  }

  override async rejectUser(userId: string): Promise<UserRecord> {
    const now = new Date().toISOString();
    let updated: UserRecord | undefined;
    this.users = this.users.map((u) => {
      if (u.id !== userId) {
        return u;
      }
      updated = { ...u, status: UserStatus.Rejected, reviewedAt: now, updatedAt: now };
      return updated;
    });
    if (!updated) {
      throw new Error(`User ${userId} not found`);
    }
    return { ...updated };
  }

  override async updateUser(input: UpdateUserAccessInput): Promise<UserRecord> {
    const now = new Date().toISOString();
    let updated: UserRecord | undefined;
    this.users = this.users.map((u) => {
      if (u.id !== input.userId) {
        return u;
      }
      updated = {
        ...u,
        role: input.role ?? u.role,
        projectIds: input.projectIds !== undefined ? input.projectIds : u.projectIds,
        updatedAt: now,
      };
      return updated;
    });
    if (!updated) {
      throw new Error(`User ${input.userId} not found`);
    }
    return { ...updated };
  }

  override async suspendUser(userId: string): Promise<UserRecord> {
    const now = new Date().toISOString();
    let updated: UserRecord | undefined;
    this.users = this.users.map((u) => {
      if (u.id !== userId) {
        return u;
      }
      updated = { ...u, status: UserStatus.Suspended, updatedAt: now };
      return updated;
    });
    if (!updated) {
      throw new Error(`User ${userId} not found`);
    }
    return { ...updated };
  }

  override async reactivateUser(userId: string): Promise<UserRecord> {
    const now = new Date().toISOString();
    let updated: UserRecord | undefined;
    this.users = this.users.map((u) => {
      if (u.id !== userId) {
        return u;
      }
      updated = { ...u, status: UserStatus.Active, updatedAt: now };
      return updated;
    });
    if (!updated) {
      throw new Error(`User ${userId} not found`);
    }
    return { ...updated };
  }
}

export function provideMockAdminAdapters(): Provider[] {
  return [
    { provide: AdminAuthPort, useClass: MockAdminAuthAdapter },
    { provide: AdminBugsPort, useClass: MockAdminBugsAdapter },
    { provide: AdminProjectsPort, useClass: MockAdminProjectsAdapter },
    { provide: AdminMcpPort, useClass: MockAdminMcpAdapter },
    { provide: AdminUsersPort, useClass: MockAdminUsersAdapter },
  ];
}
