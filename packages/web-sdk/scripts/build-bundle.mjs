import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(pkgRoot, '../..');

const pkgJsonPath = path.join(pkgRoot, 'package.json');
const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
const widgetVersion =
  typeof pkgJson?.version === 'string' && pkgJson.version.length > 0 ? pkgJson.version : '0.1.0';

function resolveBuildSha() {
  const envSha = process.env['BUG_SMASHER_BUILD_SHA']?.trim() || process.env['GITHUB_SHA']?.trim();
  if (envSha) {
    return envSha.slice(0, 12);
  }
  try {
    const gitSha = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (gitSha.length > 0) {
      return gitSha;
    }
  } catch {
    // Git metadata may be absent inside isolated container builds.
  }
  return 'dev';
}

const buildSha = resolveBuildSha();
const entryFile = path.join(pkgRoot, 'dist', 'index.js');
const bundleOutFile = path.join(pkgRoot, 'dist', 'bundle', 'bug-smasher-web-sdk.mjs');
const frontendPublicSdkFile = path.join(
  repoRoot,
  'apps',
  'frontend',
  'public',
  'sdk',
  'bug-smasher-widget.mjs',
);

fs.mkdirSync(path.dirname(bundleOutFile), { recursive: true });

await build({
  entryPoints: [entryFile],
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: bundleOutFile,
  define: {
    __BUG_SMASHER_WIDGET_VERSION__: JSON.stringify(widgetVersion),
    __BUG_SMASHER_BUILD_SHA__: JSON.stringify(buildSha),
  },
});

const frontendPublicDir = path.join(repoRoot, 'apps', 'frontend', 'public');
if (fs.existsSync(frontendPublicDir)) {
  fs.mkdirSync(path.dirname(frontendPublicSdkFile), { recursive: true });
  fs.copyFileSync(bundleOutFile, frontendPublicSdkFile);
}

console.log(
  `Built @bug-smasher/web-sdk bundle v${widgetVersion} (${buildSha}) -> ${path.relative(repoRoot, bundleOutFile)}`,
);
