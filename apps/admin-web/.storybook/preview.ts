import '@angular/compiler';
import { inject, provideAppInitializer, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applicationConfig, type Preview } from '@storybook/angular';
import { AdminStore } from '../src/app/application/admin.store';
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
          const store = inject(AdminStore);
          await store.initializeSession();
        }),
      ],
    }),
  ],
  parameters: {
    layout: 'fullscreen',
    backgrounds: {
      default: 'dark',
      values: [{ name: 'dark', value: '#090b10' }],
    },
  },
};

export default preview;
