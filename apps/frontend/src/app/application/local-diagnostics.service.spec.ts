// @vitest-environment jsdom
import '@angular/compiler';
import { Injector } from '@angular/core';
import { LogLevel } from '@bug-smasher/shared/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalDiagnosticsTab } from '../domain/view-models';
import {
  DIAG_SESSION_LOGS_KEY,
  FloatingPillCorner,
  LocalDiagnosticsService,
} from './local-diagnostics.service';

function createService(): LocalDiagnosticsService {
  const injector = Injector.create({
    providers: [{ provide: LocalDiagnosticsService, useClass: LocalDiagnosticsService }],
  });
  return injector.get(LocalDiagnosticsService);
}

describe('LocalDiagnosticsService', () => {
  let service: LocalDiagnosticsService;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    service = createService();
    service.start();
  });

  afterEach(() => {
    service.stop();
    sessionStorage.clear();
    localStorage.clear();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('captures explicit logs with PII redaction and computes error counts', () => {
    service.log(
      LogLevel.Error,
      'auth',
      'SSO failed for pete.clodi@gmail.com with Bearer secret_jwt_token_123',
    );
    const logs = service.logs();
    const last = logs[logs.length - 1];
    expect(last?.level).toBe(LogLevel.Error);
    expect(last?.message).toContain('[REDACTED]');
    expect(last?.message).not.toContain('pete.clodi@gmail.com');
    expect(last?.message).not.toContain('secret_jwt_token_123');
    expect(service.errorCount()).toBe(1);
  });

  it('captures and filters network entries with URL secret redaction', () => {
    service.recordNetworkEntryForTest({
      timestamp: new Date().toISOString(),
      method: 'POST',
      url: 'https://bug-smasher-ce9fb.web.app/api/auth/session?token=supersecret',
      status: 401,
      durationMs: 42,
      errorMessage: 'Unauthorized',
    });

    service.setTab(LocalDiagnosticsTab.Network);
    const entries = service.filteredNetwork();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.status).toBe(401);
    expect(entries[0]?.url).not.toContain('supersecret');
    expect(service.errorCount()).toBe(1);

    const exported = JSON.parse(service.buildExportPayload()) as {
      logs: unknown[];
      networkEntries: unknown[];
    };
    expect(exported.networkEntries).toHaveLength(1);
    expect(exported.logs.length).toBeGreaterThan(0);

    service.clear();
    expect(service.totalCount()).toBe(0);
    expect(service.errorCount()).toBe(0);
    expect(sessionStorage.getItem(DIAG_SESSION_LOGS_KEY)).toBeNull();
  });

  it('persists floating pill visibility and position cleanly with reset', () => {
    service.setPillPosition({ x: 320, y: 180 });
    expect(service.pillPosition()).toEqual({ x: 320, y: 180 });
    expect(JSON.parse(localStorage.getItem('bs_diag_pill_pos') ?? 'null')).toEqual({
      x: 320,
      y: 180,
    });

    service.setPillVisible(false);
    expect(service.pillVisible()).toBe(false);
    expect(localStorage.getItem('bs_diag_pill_visible')).toBe('false');

    service.resetPillPosition();
    expect(service.pillPosition()).toBeNull();
    expect(localStorage.getItem('bs_diag_pill_pos')).toBeNull();
  });

  it('supports corner-snap and keyboard/button nudge positioning without dragging (SC 2.5.7)', () => {
    service.snapPillToCorner(FloatingPillCorner.TopRight, { width: 160, height: 36 });
    const topRight = service.pillPosition();
    expect(topRight).not.toBeNull();
    expect(topRight!.y).toBe(16);
    expect(topRight!.x).toBeGreaterThan(100);

    service.nudgePillPosition(-20, 24, { width: 160, height: 36 });
    const nudged = service.pillPosition();
    expect(nudged).toEqual({ x: topRight!.x - 20, y: topRight!.y + 24 });

    service.snapPillToCorner(FloatingPillCorner.BottomLeft);
    expect(service.pillPosition()).toBeNull();
  });

  it('hydrates persisted sessionStorage logs across service re-instantiation and clears cleanly', () => {
    service.log(LogLevel.Info, 'router', 'Navigated to /bugs');
    const raw = sessionStorage.getItem(DIAG_SESSION_LOGS_KEY);
    expect(raw).not.toBeNull();

    const nextService = createService();
    expect(nextService.logs().some((entry) => entry.message === 'Navigated to /bugs')).toBe(true);

    nextService.clear();
    expect(sessionStorage.getItem(DIAG_SESSION_LOGS_KEY)).toBeNull();
    expect(nextService.logs()).toHaveLength(0);
  });

  it('mirrors explicit logs to original console without duplicating entries and redacts logError stacks', () => {
    service.stop();
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fresh = createService();
    fresh.start();
    try {
      const beforeCount = fresh.logs().length;
      const err = new Error('Boom for bob@example.com');
      err.stack = 'Error: Boom for bob@example.com\n    at admin.store.ts:16:3';
      fresh.logError('angular.error', err);

      expect(fresh.logs()).toHaveLength(beforeCount + 1);
      const last = fresh.logs()[fresh.logs().length - 1];
      expect(last?.source).toBe('angular.error');
      expect(last?.message).not.toContain('bob@example.com');
      expect(last?.stack).not.toContain('bob@example.com');
      expect(last?.message).toContain('[REDACTED]');
      expect(consoleSpy).toHaveBeenCalledTimes(1);
    } finally {
      fresh.stop();
    }
  });

  it('disables dev log forwarding cleanly when /api/v1/dev/client-logs returns 404', async () => {
    service.stop();
    const mockFetch = vi.fn(async () => new Response(null, { status: 404 })) as typeof fetch;
    globalThis.fetch = mockFetch;

    // jsdom defaults to http://localhost:3000 so isLocalDevHost() is true
    const localService = createService();
    localService.start();
    try {
      localService.log(LogLevel.Error, 'auth', 'Trigger immediate flush');
      await vi.waitFor(() => {
        expect(mockFetch).toHaveBeenCalledTimes(1);
      });

      const callsAfter404 = (mockFetch as ReturnType<typeof vi.fn>).mock.calls.length;
      localService.log(LogLevel.Error, 'auth', 'Should not retry after 404');
      await localService.flushDevLogs();
      expect(mockFetch).toHaveBeenCalledTimes(callsAfter404);
    } finally {
      localService.stop();
    }
  });
});
