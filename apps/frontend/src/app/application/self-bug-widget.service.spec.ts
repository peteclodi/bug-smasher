// @vitest-environment jsdom
import '@angular/compiler';
import {
  createEnvironmentInjector,
  type EnvironmentInjector,
  Injector,
  NgZone,
  ɵChangeDetectionScheduler,
  ɵEffectScheduler,
  ɵINJECTOR_SCOPE,
  ɵNoopNgZone,
} from '@angular/core';
import { Router } from '@angular/router';
import { WidgetTheme } from '@bug-smasher/shared/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeColorMode } from '../domain/view-models';
import { AdminBffHttpClient } from '../infrastructure/http-admin.adapters';
import { provideMockAdminAdapters } from '../infrastructure/mock-admin.adapters';
import { AdminStore } from './admin.store';
import { SecuritySessionState } from './security-session.state';
import { SelfBugWidgetService } from './self-bug-widget.service';
import { ThemeService } from './theme.service';

function createHarness(): {
  injector: EnvironmentInjector;
  service: SelfBugWidgetService;
  theme: ThemeService;
  flushEffects: () => void;
} {
  let injectorRef: EnvironmentInjector | null = null;
  const scheduler: ɵChangeDetectionScheduler = {
    runningTick: false,
    notify(): void {
      queueMicrotask(() => {
        injectorRef?.get(ɵEffectScheduler).flush();
      });
    },
  };
  const injector = createEnvironmentInjector(
    [
      { provide: ɵINJECTOR_SCOPE, useValue: 'root' },
      { provide: NgZone, useClass: ɵNoopNgZone },
      { provide: ɵChangeDetectionScheduler, useValue: scheduler },
      ...provideMockAdminAdapters(),
      SecuritySessionState,
      AdminBffHttpClient,
      AdminStore,
      ThemeService,
      SelfBugWidgetService,
      {
        provide: Router,
        useValue: { navigatedUrls: [], navigateByUrl: async () => true },
      },
    ],
    Injector.NULL as EnvironmentInjector,
  );
  injectorRef = injector;
  return {
    injector,
    service: injector.get(SelfBugWidgetService),
    theme: injector.get(ThemeService),
    flushEffects: () => injector.get(ɵEffectScheduler).flush(),
  };
}

describe('SelfBugWidgetService', () => {
  let injector: EnvironmentInjector | null = null;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    injector?.destroy();
    injector = null;
    document.body.replaceChildren();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('does not mount when /api/v1/self-widget-config returns enabled: false', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ enabled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    ) as typeof fetch;

    const harness = createHarness();
    injector = harness.injector;

    await harness.service.initialize();
    expect(harness.service.active()).toBe(false);
    expect(document.querySelector('bug-smasher-widget')).toBeNull();
  });

  it('mounts <bug-smasher-widget> when enabled and syncs theme changes reactively', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            enabled: true,
            endpoint: 'https://bug-smasher-ce9fb.web.app',
            projectId: 'proj_self_test',
            ingestKey: 'bs_ing_self_test_key',
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
    ) as typeof fetch;

    const harness = createHarness();
    injector = harness.injector;
    harness.theme.setColorMode(ThemeColorMode.Dark);

    await harness.service.initialize();
    harness.flushEffects();

    const widget = document.querySelector('bug-smasher-widget');
    expect(harness.service.active()).toBe(true);
    expect(widget).not.toBeNull();
    expect(widget?.getAttribute('data-theme')).toBe(WidgetTheme.Dark);

    harness.theme.setColorMode(ThemeColorMode.Light);
    harness.flushEffects();
    expect(widget?.getAttribute('data-theme')).toBe(WidgetTheme.Light);

    harness.theme.setColorMode(ThemeColorMode.System);
    harness.flushEffects();
    expect(widget?.getAttribute('data-theme')).toBe(WidgetTheme.Auto);
  });
});
