import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig, type Plugin } from 'vitest/config';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const VIRTUAL_ANNOTATIONS_ID = 'virtual:/@storybook/builder-vite/project-annotations.js';
const RESOLVED_VIRTUAL_ANNOTATIONS_ID = `\0${VIRTUAL_ANNOTATIONS_ID}`;

function angularStorybookProjectAnnotationsPlugin(): Plugin {
  const previewPath = path.join(dirname, '.storybook/preview.ts').replace(/\\/g, '/');
  return {
    name: 'bug-smasher-angular-storybook-annotations',
    enforce: 'post',
    config(cfg) {
      if (cfg.optimizeDeps?.include) {
        cfg.optimizeDeps.include = cfg.optimizeDeps.include.filter(
          (item) => !item.startsWith('@storybook/addon-vitest/internal/setup-file'),
        );
      }
      return {
        optimizeDeps: {
          include: [
            '@angular/compiler',
            '@storybook/angular/client/config',
            '@storybook/addon-a11y/preview',
            '@spartan-ng/brain/toggle-group',
            'axe-core',
            'class-variance-authority',
            'clsx',
            'tailwind-merge',
          ],
          exclude: ['vitest', 'vitest/browser', '@vitest/runner'],
        },
      };
    },
    resolveId(id: string): string | undefined {
      if (id === VIRTUAL_ANNOTATIONS_ID) {
        return RESOLVED_VIRTUAL_ANNOTATIONS_ID;
      }
      return undefined;
    },
    load(id: string): string | undefined {
      if (id === RESOLVED_VIRTUAL_ANNOTATIONS_ID) {
        return [
          `import '@angular/compiler';`,
          `import { composeConfigs } from 'storybook/preview-api';`,
          `import * as angularAnnotations from '@storybook/angular/client/config';`,
          `import * as a11yAnnotations from '@storybook/addon-a11y/preview';`,
          `import * as previewAnnotations from '${previewPath}';`,
          `export const getProjectAnnotations = async () => composeConfigs([angularAnnotations, a11yAnnotations, previewAnnotations]);`,
        ].join('\n');
      }
      return undefined;
    },
  };
}

export default defineConfig({
  root: dirname,
  define: {
    STORYBOOK_ANGULAR_OPTIONS: JSON.stringify({ experimentalZoneless: true }),
  },
  resolve: {
    alias: [
      {
        find: '@bug-smasher/shared/core',
        replacement: path.resolve(dirname, '../../packages/shared/src/core.ts'),
      },
      {
        find: '@bug-smasher/shared/schemas',
        replacement: path.resolve(dirname, '../../packages/shared/src/schemas.ts'),
      },
      {
        find: '@bug-smasher/shared',
        replacement: path.resolve(dirname, '../../packages/shared/src/index.ts'),
      },
      {
        find: '@bug-smasher/web-sdk',
        replacement: path.resolve(dirname, '../../packages/web-sdk/src/index.ts'),
      },
    ],
  },
  plugins: [
    storybookTest({
      configDir: path.join(dirname, '.storybook'),
    }),
    angularStorybookProjectAnnotationsPlugin(),
  ],
  test: {
    name: 'admin-web-storybook',
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
    },
  },
});
