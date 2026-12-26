import type { Project } from '@bug-smasher/shared';
import { SnippetTarget } from '../domain/ports.js';

export interface GeneratedSnippet {
  target: SnippetTarget;
  language: string;
  filename: string;
  code: string;
  instructions: string;
}

export function generateWidgetSnippet(
  project: Project,
  target: SnippetTarget,
  apiBaseUrl: string,
  ingestKeyPlaceholder?: string,
): GeneratedSnippet {
  const cleanApiUrl = apiBaseUrl.replace(/\/+$/, '');
  const keyLiteral =
    ingestKeyPlaceholder ?? `${project.ingestKeyPrefix}...<REPLACE_WITH_INGEST_KEY>`;
  const cfg = project.widgetConfig;

  switch (target) {
    case SnippetTarget.Web: {
      const bundleUrl = `${cleanApiUrl}/sdk/bug-smasher-widget.mjs`;
      return {
        target,
        language: 'html',
        filename: 'bug-smasher-web.html',
        instructions:
          'Load the auto-updating Bug Smasher ESM widget bundle directly from your Bug Smasher host. Revalidating cache headers ensure every deploy propagates on the next page load.',
        code: [
          `<!-- Bug Smasher Auto-Updating Web / Angular Widget (${project.name}) -->`,
          `<script type="module">`,
          `  const BUG_SMASHER_ORIGIN = ${JSON.stringify(cleanApiUrl)};`,
          `  const WIDGET_BUNDLE_URL = ${JSON.stringify(bundleUrl)};`,
          ``,
          `  async function bootBugSmasher() {`,
          `    try {`,
          `      const sdk = await import(WIDGET_BUNDLE_URL);`,
          `      sdk.mountBugSmasherWidget({`,
          `        endpoint: \`\${BUG_SMASHER_ORIGIN}/api/v1/ingest/bugs\`,`,
          `        ingestKey: ${JSON.stringify(keyLiteral)},`,
          `        projectId: ${JSON.stringify(project.id)},`,
          `        corner: ${JSON.stringify(cfg.corner)},`,
          `        theme: ${JSON.stringify(cfg.theme)},`,
          `        hotkey: ${JSON.stringify(cfg.hotkey)},`,
          `        captureConsole: ${JSON.stringify(cfg.captureConsole)},`,
          `        captureNetwork: ${JSON.stringify(cfg.captureNetwork)},`,
          `        captureWasm: ${JSON.stringify(cfg.captureWasm)},`,
          `        maxLogEntries: ${cfg.maxLogEntries},`,
          `        maxNetworkEntries: ${cfg.maxNetworkEntries},`,
          `      });`,
          `      console.info(`,
          `        \`[bug-smasher] Widget v\${sdk.WIDGET_SDK_VERSION} (\${sdk.BUILD_SHA}) mounted.\`,`,
          `      );`,
          `    } catch (err) {`,
          `      console.warn('[bug-smasher] Widget bundle unavailable; continuing without widget.', err);`,
          `    }`,
          `  }`,
          ``,
          `  void bootBugSmasher();`,
          `</script>`,
        ].join('\n'),
      };
    }

    case SnippetTarget.Wasm: {
      const bundleUrl = `${cleanApiUrl}/sdk/bug-smasher-widget.mjs`;
      return {
        target,
        language: 'typescript',
        filename: 'bug-smasher-wasm.ts',
        instructions:
          'Dynamically import the auto-updating Bug Smasher ESM bundle and register your WebAssembly memory & panic hook so WASM heap metrics and panics are captured automatically.',
        code: [
          `// Bug Smasher Auto-Updating WASM Integration (${project.name})`,
          `const BUG_SMASHER_ORIGIN = ${JSON.stringify(cleanApiUrl)};`,
          `const WIDGET_BUNDLE_URL = ${JSON.stringify(bundleUrl)};`,
          ``,
          `export async function initBugSmasherWasm(`,
          `  wasmMemory: WebAssembly.Memory,`,
          `  getCustomState: () => Record<string, string | number | boolean | null>,`,
          `): Promise<void> {`,
          `  try {`,
          `    const sdk = await import(/* @vite-ignore */ WIDGET_BUNDLE_URL);`,
          `    const mounted = sdk.mountBugSmasherWidget({`,
          `      endpoint: \`\${BUG_SMASHER_ORIGIN}/api/v1/ingest/bugs\`,`,
          `      ingestKey: ${JSON.stringify(keyLiteral)},`,
          `      projectId: ${JSON.stringify(project.id)},`,
          `      corner: ${JSON.stringify(cfg.corner)},`,
          `      theme: ${JSON.stringify(cfg.theme)},`,
          `      hotkey: ${JSON.stringify(cfg.hotkey)},`,
          `      captureConsole: true,`,
          `      captureNetwork: true,`,
          `      captureWasm: true,`,
          `    });`,
          `    mounted.client.registerWasmBridge({`,
          `      moduleName: ${JSON.stringify(project.slug)},`,
          `      moduleVersion: '1.0.0',`,
          `      getMemory: () => wasmMemory,`,
          `      getCustomState,`,
          `    });`,
          `    console.info(`,
          `      \`[bug-smasher] WASM widget v\${sdk.WIDGET_SDK_VERSION} (\${sdk.BUILD_SHA}) mounted.\`,`,
          `    );`,
          `  } catch (err) {`,
          `    console.warn('[bug-smasher] Widget bundle unavailable; continuing without widget.', err);`,
          `  }`,
          `}`,
        ].join('\n'),
      };
    }

    case SnippetTarget.RustWindows:
      return {
        target,
        language: 'rust',
        filename: 'bug_smasher_windows.rs',
        instructions:
          'Add `bug-smasher-rust` to Cargo.toml and wire the BugSmasherOverlay inside your egui Windows desktop application.',
        code: [
          `// Bug Smasher Rust / egui Windows Integration (${project.name})`,
          `use bug_smasher_rust::{BugSmasherClient, BugSmasherConfig, BugPlatform};`,
          ``,
          `pub fn init_bug_smasher() -> BugSmasherClient {`,
          `    let config = BugSmasherConfig {`,
          `        endpoint: ${JSON.stringify(cleanApiUrl)}.to_string(),`,
          `        ingest_key: std::env::var("BUG_SMASHER_INGEST_KEY")`,
          `            .unwrap_or_else(|_| ${JSON.stringify(keyLiteral)}.to_string()),`,
          `        project_id: Some(${JSON.stringify(project.id)}.to_string()),`,
          `        platform: BugPlatform::Windows,`,
          `        app_version: env!("CARGO_PKG_VERSION").to_string(),`,
          `    };`,
          `    BugSmasherClient::new(config)`,
          `}`,
        ].join('\n'),
      };

    case SnippetTarget.RustAndroid:
      return {
        target,
        language: 'rust',
        filename: 'bug_smasher_android.rs',
        instructions:
          'Initialize BugSmasherClient in your Rust/egui Android NDK activity with Android platform metadata and native crash/log capture.',
        code: [
          `// Bug Smasher Rust / egui Android Integration (${project.name})`,
          `use bug_smasher_rust::{BugSmasherClient, BugSmasherConfig, BugPlatform};`,
          ``,
          `pub fn init_bug_smasher_android(ingest_key: String) -> BugSmasherClient {`,
          `    let config = BugSmasherConfig {`,
          `        endpoint: ${JSON.stringify(cleanApiUrl)}.to_string(),`,
          `        ingest_key,`,
          `        project_id: Some(${JSON.stringify(project.id)}.to_string()),`,
          `        platform: BugPlatform::Android,`,
          `        app_version: env!("CARGO_PKG_VERSION").to_string(),`,
          `    };`,
          `    BugSmasherClient::new(config)`,
          `}`,
        ].join('\n'),
      };

    default: {
      const exhaustive: never = target;
      return exhaustive;
    }
  }
}
