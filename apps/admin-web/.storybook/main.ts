import type { StorybookConfig } from '@storybook/angular';

const config: StorybookConfig = {
  stories: ['../src/**/*.stories.ts'],
  addons: ['@storybook/addon-vitest'],
  framework: {
    name: '@storybook/angular',
    options: {
      experimentalZoneless: true,
    },
  },
};

export default config;
