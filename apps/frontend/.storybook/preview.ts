import '@angular/compiler';
import { inject, provideAppInitializer, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applicationConfig, type Preview } from '@storybook/angular';
import { AdminStore } from '../src/app/application/admin.store';
import { ThemeService } from '../src/app/application/theme.service';
import { provideMockAdminAdapters } from '../src/app/infrastructure/mock-admin.adapters';
import '../src/styles.css';

const preview: Preview = {
  decorators: [
    applicationConfig({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        ...provideMockAdminAdapters(),
        provideAppInitializer(async () => {
          inject(ThemeService).initialize();
          const store = inject(AdminStore);
          await store.initializeSession();
        }),
      ],
    }),
  ],
  parameters: {
    layout: 'fullscreen',
    a11y: {
      // Fail Storybook Vitest runs on any WCAG 2.2 AA violation (including color-contrast).
      test: 'error',
    },
    backgrounds: {
      default: 'dark',
      values: [
        { name: 'dark', value: '#090b10' },
        { name: 'light', value: '#f8fafc' },
      ],
    },
  },
};

export default preview;
