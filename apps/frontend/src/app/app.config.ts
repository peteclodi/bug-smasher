import {
  type ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import { APP_ROUTES } from './app.routes';
import { ThemeService } from './application/theme.service';
import { provideHttpAdminAdapters } from './infrastructure/http-admin.adapters';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(APP_ROUTES),
    provideAppInitializer(() => {
      inject(ThemeService).initialize();
    }),
    ...provideHttpAdminAdapters(),
  ],
};
