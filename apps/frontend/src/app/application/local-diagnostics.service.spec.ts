// @vitest-environment jsdom
import '@angular/compiler';
import { Injector } from '@angular/core';
import { LogLevel } from '@bug-smasher/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalDiagnosticsTab } from '../domain/view-models';
import { LocalDiagnosticsService } from './local-diagnostics.service';

describe('LocalDiagnosticsService', () => {
  let service: LocalDiagnosticsService;

  beforeEach(() => {
    const injector = Injector.create({
      providers: [{ provide: LocalDiagnosticsService, useClass: LocalDiagnosticsService }],
    });
    service = injector.get(LocalDiagnosticsService);
    service.start();
  });

  afterEach(() => {
    service.stop();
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
  });

  it('persists floating pill visibility and position cleanly with reset', () => {
    localStorage.clear();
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
});
