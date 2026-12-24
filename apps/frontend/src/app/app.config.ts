import {
  type ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import { palette, updatePrimaryPalette } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { APP_ROUTES } from './app.routes';
import { ThemeService } from './application/theme.service';
import { provideHttpAdminAdapters } from './infrastructure/http-admin.adapters';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(APP_ROUTES),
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
    provideAppInitializer(() => {
      updatePrimaryPalette(palette('#14b8a6'));
      inject(ThemeService).initialize();
    }),
    ...provideHttpAdminAdapters(),
  ],
};
