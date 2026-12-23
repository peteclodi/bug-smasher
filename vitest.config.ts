import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.spec.ts', 'apps/*/src/**/*.spec.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/storybook-static/**'],
    environment: 'node',
  },
});
