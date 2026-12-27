import { bootstrapApplication } from '@angular/platform-browser';
import { LogLevel, redactPii, redactUrl } from '@bug-smasher/shared/core';
import { AppComponent } from './app/app.component';
import { appConfig } from './app/app.config';
import { DIAG_SESSION_LOGS_KEY } from './app/application/local-diagnostics.service';

function recordBootstrapError(error: unknown): void {
  const message =
    error instanceof Error
      ? redactPii(error.message ? `${error.name}: ${error.message}` : error.name)
      : redactPii(String(error));
  const stack = error instanceof Error && error.stack ? redactPii(error.stack) : undefined;
  const entry = {
    timestamp: new Date().toISOString(),
    level: LogLevel.Fatal,
    source: 'bootstrap',
    message,
    ...(stack ? { stack } : {}),
  };

  try {
    console.error(`[BugSmasher][bootstrap] ${message}`);
  } catch {
    // Ignore console failures
  }

  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(DIAG_SESSION_LOGS_KEY);
      const existing = raw ? (JSON.parse(raw) as unknown[]) : [];
      const next = [...(Array.isArray(existing) ? existing : []), entry].slice(-150);
      sessionStorage.setItem(DIAG_SESSION_LOGS_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage failures
  }

  try {
    if (
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
      typeof fetch === 'function'
    ) {
      void fetch('/api/v1/dev/client-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: [{ ...entry, url: redactUrl(window.location.href) }],
        }),
      }).catch(() => {
        // Best-effort dev sink
      });
    }
  } catch {
    // Ignore fetch failures
  }
}

bootstrapApplication(AppComponent, appConfig).catch((error: unknown) => {
  recordBootstrapError(error);
});
