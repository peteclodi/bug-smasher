import {
  type ApplicationConfig,
  ErrorHandler,
  inject,
  Injectable,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { APP_ROUTES } from './app.routes';
import { LocalDiagnosticsService } from './application/local-diagnostics.service';
import { ThemeService } from './application/theme.service';
import { provideHttpAdminAdapters } from './infrastructure/http-admin.adapters';

@Injectable()
class DashboardErrorHandler implements ErrorHandler {
  private readonly localDiagnostics = inject(LocalDiagnosticsService);

  handleError(error: unknown): void {
    this.localDiagnostics.logError('angular.error', error);
  }
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    { provide: ErrorHandler, useClass: DashboardErrorHandler },
    provideRouter(APP_ROUTES),
    provideAppInitializer(() => {
      const diagnostics = inject(LocalDiagnosticsService);
      diagnostics.start();
      diagnostics.attachRouter(inject(Router));
      inject(ThemeService).initialize();
    }),
    ...provideHttpAdminAdapters(),
  ],
};
