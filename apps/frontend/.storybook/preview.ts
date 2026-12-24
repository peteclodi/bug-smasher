import '@angular/compiler';
import { inject, provideAppInitializer, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { applicationConfig, type Preview } from '@storybook/angular';
import { providePrimeNG } from 'primeng/config';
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
        providePrimeNG({
          ripple: true,
          theme: {
            preset: Aura,
            options: {
              darkModeSelector: '.bs-dark',
              cssLayer: {
                name: 'primeng',
                order: 'theme, base, primeng',
              },
            },
          },
        }),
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
