import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '..');

export default async function globalSetup(): Promise<void> {
  const wasmBinaryPath = path.join(
    REPO_ROOT,
    'crates',
    'bug-smasher-wasm',
    'pkg',
    'bug_smasher_wasm_bg.wasm',
  );
  if (!fs.existsSync(wasmBinaryPath)) {
    execFileSync(
      'wasm-pack',
      ['build', 'crates/bug-smasher-wasm', '--target', 'web', '--release'],
      {
        cwd: REPO_ROOT,
        stdio: 'inherit',
      },
    );
  }

  execFileSync('npm', ['run', 'build'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  const outFile = path.join(REPO_ROOT, 'e2e', 'demo-host', 'dist', 'app.bundle.js');
  await esbuild({
    entryPoints: [path.join(REPO_ROOT, 'e2e', 'demo-host', 'app.ts')],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    external: ['/wasm/bug_smasher_wasm.js'],
    sourcemap: false,
    logLevel: 'warning',
  });
}
