import {
  type AppLogEntry,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  type McpKeySummary,
  McpScope,
  type McpToolInvocationResult,
  type NetworkLogEntry,
  type Permission,
  type Project,
  ReportSource,
  ReportType,
  type UserRole,
  type WidgetConfig,
} from '@bug-smasher/shared/core';
import type { AttachedImageInput } from '@bug-smasher/web-sdk';

export enum AdminRoute {
  Login = 'login',
  Bugs = 'bugs',
  Projects = 'projects',
  McpConsole = 'mcp',
  Users = 'users',
  Settings = 'settings',
}

export enum InspectorTab {
  Overview = 'overview',
  AppLogs = 'app_logs',
  Network = 'network',
  Wasm = 'wasm',
  Native = 'native',
  Comments = 'comments',
}

export enum LocalDiagnosticsTab {
  AppLogs = 'app_logs',
  Network = 'network',
}

export enum ThemeColorMode {
  System = 'system',
  Light = 'light',
  Dark = 'dark',
}

export enum SnippetPlatform {
  AngularWeb = 'angular_web',
  RustWasm = 'rust_wasm',
  WindowsNative = 'windows_native',
  AndroidNative = 'android_native',
}

export enum FilterAllOption {
  All = 'all',
}

export enum WasmFilterMode {
  All = 'all',
  HasWasmError = 'has_wasm_error',
}

export enum AuthProviderKind {
  Google = 'google',
  EmailPassword = 'email_password',
  DevLocal = 'dev_local',
}

export enum McpClientKind {
  Antigravity = 'antigravity',
  Cursor = 'cursor',
  ClaudeDesktop = 'claude_desktop',
  StdioCli = 'stdio_cli',
}

export enum McpToolName {
  ListProjects = 'list_projects',
  SearchBugs = 'search_bugs',
  GetBugDetails = 'get_bug_details',
  GetWasmDiagnostics = 'get_wasm_diagnostics',
  TriageBug = 'triage_bug',
  AddBugComment = 'add_bug_comment',
  GenerateWidgetSnippet = 'generate_widget_snippet',
}

export interface AdminSessionUser {
  uid: string;
  email: string;
  maskedEmail: string;
  displayName: string;
  role: UserRole;
  permissions: Permission[];
  projectIds: string[] | null;
  isAdmin: boolean;
}

export interface PreAddUserInput {
  email: string;
  displayName?: string;
  role: UserRole;
  projectIds: string[] | null;
}

export interface ApproveUserInput {
  userId: string;
  role: UserRole;
  projectIds: string[] | null;
}

export interface UpdateUserAccessInput {
  userId: string;
  role?: UserRole;
  projectIds?: string[] | null;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  user: AdminSessionUser | null;
  csrfToken: string | null;
  devModeEnabled: boolean;
}

export interface BugFilterCriteria {
  projectId: string;
  reportType: ReportType | FilterAllOption;
  reportSource: ReportSource | FilterAllOption;
  platform: BugPlatform | FilterAllOption;
  status: BugStatus | FilterAllOption;
  severity: BugSeverity | FilterAllOption;
  priority: BugPriority | FilterAllOption;
  wasmFilter: WasmFilterMode;
  query: string;
}

export interface CreateAdHocReportInput {
  projectId: string;
  reportType: ReportType;
  reportTarget?: string;
  title: string;
  description: string;
  priority: BugPriority;
  platform?: BugPlatform;
  tags?: string[];
  attachments?: AttachedImageInput[];
}

export interface NativeDiagnosticsSummary {
  osName: string;
  osVersion: string;
  gpuBackend: string;
  adapterName: string;
  exceptionCode?: string;
  crashingThread?: string;
  minidumpArtifactId?: string;
  breadcrumbs: string[];
}

export interface BugTelemetryBundle {
  bugId: string;
  screenshotDataUrl: string;
  screenshotWidth: number;
  screenshotHeight: number;
  appLogs: AppLogEntry[];
  networkLogs: NetworkLogEntry[];
  nativeDiagnostics?: NativeDiagnosticsSummary;
}

export interface UpdateBugTriageInput {
  bugId: string;
  status?: BugStatus;
  severity?: BugSeverity;
  priority?: BugPriority;
  assignee?: string;
}

export interface CreateProjectInput {
  name: string;
  slug: string;
  platform: BugPlatform;
  allowedOrigins: string[];
  targets?: string[];
}

export interface CreateMcpKeyInput {
  projectId?: string;
  projectIds: string[] | null;
  name: string;
  scopes: McpScope[];
}

export interface CreatedMcpKeySecret {
  summary: McpKeySummary;
  rawToken: string;
}

export interface McpPlaygroundRequest {
  projectId: string;
  toolName: McpToolName;
  argumentsObject: Record<string, unknown>;
}

export interface McpPlaygroundExecution {
  result: McpToolInvocationResult;
  formattedPayload: string;
  executedAt: string;
}

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) {
    return '***';
  }
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const visiblePrefix = local.slice(0, Math.min(2, local.length));
  return `${visiblePrefix}***@${domain}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatWidgetSnippet(
  platform: SnippetPlatform,
  project: Project,
  config: WidgetConfig,
  apiBaseUrl: string,
): string {
  const ingestHint = `${project.ingestKeyPrefix}<YOUR_INGEST_KEY>`;
  const cleanApiBaseUrl = apiBaseUrl.replace(/\/+$/, '');
  switch (platform) {
    case SnippetPlatform.AngularWeb:
      return [
        `<!-- Auto-Updating Bug Smasher Web / Angular Widget (${project.name}) -->`,
        `<script type="module">`,
        `  const WIDGET_BUNDLE_URL = '${cleanApiBaseUrl}/sdk/bug-smasher-widget.mjs';`,
        ``,
        `  async function bootBugSmasher() {`,
        `    try {`,
        `      const sdk = await import(WIDGET_BUNDLE_URL);`,
        `      sdk.mountBugSmasherWidget({`,
        `        endpoint: '${cleanApiBaseUrl}/api/v1/ingest/bugs',`,
        `        projectId: '${project.id}',`,
        `        ingestKey: '${ingestHint}',`,
        `        corner: '${config.corner}',`,
        `        theme: '${config.theme}',`,
        `        hotkey: '${config.hotkey}',`,
        `        captureConsole: ${String(config.captureConsole)},`,
        `        captureNetwork: ${String(config.captureNetwork)},`,
        `        captureWasm: ${String(config.captureWasm)},`,
        `        maxLogEntries: ${config.maxLogEntries},`,
        `        maxNetworkEntries: ${config.maxNetworkEntries},`,
        `      });`,
        `      console.info(\`[bug-smasher] Widget v\${sdk.WIDGET_SDK_VERSION} (\${sdk.BUILD_SHA}) mounted.\`);`,
        `    } catch (err) {`,
        `      console.warn('[bug-smasher] Widget bundle unavailable; continuing without widget.', err);`,
        `    }`,
        `  }`,
        ``,
        `  void bootBugSmasher();`,
        `</script>`,
      ].join('\n');

    case SnippetPlatform.RustWasm:
      return [
        `// Rust WASM Collector (crates/bug-smasher-wasm) + Web SDK Bridge`,
        `use bug_smasher_wasm::{install_panic_hook, WasmTelemetryBridge};`,
        ``,
        `pub fn init_telemetry() -> WasmTelemetryBridge {`,
        `    install_panic_hook();`,
        `    WasmTelemetryBridge::builder("${project.slug}")`,
        `        .capture_wasm_memory(${String(config.captureWasm)})`,
        `        .capture_console(${String(config.captureConsole)})`,
        `        .hotkey("${config.hotkey}")`,
        `        .corner("${config.corner}")`,
        `        .build()`,
        `}`,
      ].join('\n');

    case SnippetPlatform.WindowsNative:
      return [
        `// Windows Native (wgpu + egui — crates/bug-smasher-rust)`,
        `use bug_smasher_rust::{BugSmasherClient, Corner, OverlayTheme, WidgetOptions};`,
        ``,
        `let bug_smasher = BugSmasherClient::builder("${apiBaseUrl}/api/v1/ingest/bugs")`,
        `    .project_id("${project.id}")`,
        `    .ingest_key("${ingestHint}")`,
        `    .attach_minidump_handler(true)`,
        `    .widget(WidgetOptions {`,
        `        corner: Corner::from_wire("${config.corner}"),`,
        `        theme: OverlayTheme::from_wire("${config.theme}"),`,
        `        hotkey: "${config.hotkey}".into(),`,
        `        capture_logs: ${String(config.captureConsole)},`,
        `        capture_network: ${String(config.captureNetwork)},`,
        `    })`,
        `    .build()?;`,
      ].join('\n');

    case SnippetPlatform.AndroidNative:
      return [
        `// Android Native NDK (wgpu + egui — crates/bug-smasher-rust)`,
        `use bug_smasher_rust::{AndroidCaptureConfig, BugSmasherClient};`,
        ``,
        `let client = BugSmasherClient::for_android(AndroidCaptureConfig {`,
        `    endpoint: "${apiBaseUrl}/api/v1/ingest/bugs".into(),`,
        `    project_id: "${project.id}".into(),`,
        `    ingest_key: "${ingestHint}".into(),`,
        `    overlay_corner: "${config.corner}".into(),`,
        `    overlay_theme: "${config.theme}".into(),`,
        `    capture_logcat_breadcrumbs: ${String(config.captureConsole)},`,
        `    capture_http_spans: ${String(config.captureNetwork)},`,
        `})?;`,
      ].join('\n');
  }
}

export function formatMcpClientConfig(
  client: McpClientKind,
  mcpUrl: string,
  tokenPlaceholder: string,
): string {
  switch (client) {
    case McpClientKind.Antigravity:
      return JSON.stringify(
        {
          mcpServers: {
            'bug-smasher': {
              serverUrl: mcpUrl,
              headers: {
                Authorization: `Bearer ${tokenPlaceholder}`,
              },
            },
          },
        },
        null,
        2,
      );

    case McpClientKind.Cursor:
      return JSON.stringify(
        {
          mcpServers: {
            'bug-smasher': {
              type: 'streamable-http',
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${tokenPlaceholder}`,
              },
            },
          },
        },
        null,
        2,
      );

    case McpClientKind.ClaudeDesktop:
      return JSON.stringify(
        {
          mcpServers: {
            'bug-smasher': {
              command: 'npx',
              args: ['-y', '@bug-smasher/mcp-stdio', '--endpoint', mcpUrl],
              env: {
                BUG_SMASHER_MCP_KEY: tokenPlaceholder,
              },
            },
          },
        },
        null,
        2,
      );

    case McpClientKind.StdioCli:
      return [
        `export BUG_SMASHER_MCP_URL="${mcpUrl}"`,
        `export BUG_SMASHER_MCP_KEY="${tokenPlaceholder}"`,
        `npx @bug-smasher/mcp-stdio`,
      ].join('\n');
  }
}

export function getDefaultMcpToolArgs(tool: McpToolName, projectId: string): string {
  switch (tool) {
    case McpToolName.ListProjects:
      return JSON.stringify({}, null, 2);
    case McpToolName.SearchBugs:
      return JSON.stringify(
        {
          projectId,
          severity: BugSeverity.Critical,
          status: BugStatus.Open,
          limit: 10,
        },
        null,
        2,
      );
    case McpToolName.GetBugDetails:
      return JSON.stringify({ bugId: 'bug-wasm-panic-001' }, null, 2);
    case McpToolName.GetWasmDiagnostics:
      return JSON.stringify({ bugId: 'bug-wasm-panic-001' }, null, 2);
    case McpToolName.TriageBug:
      return JSON.stringify(
        {
          bugId: 'bug-wasm-panic-001',
          status: BugStatus.InProgress,
          severity: BugSeverity.Critical,
        },
        null,
        2,
      );
    case McpToolName.AddBugComment:
      return JSON.stringify(
        {
          bugId: 'bug-wasm-panic-001',
          body: 'Root cause isolated to out-of-bounds vertex index in voxel_mesher.wasm.',
        },
        null,
        2,
      );
    case McpToolName.GenerateWidgetSnippet:
      return JSON.stringify(
        {
          projectId,
          target: 'web',
        },
        null,
        2,
      );
  }
}
