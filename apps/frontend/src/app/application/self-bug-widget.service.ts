import { DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { AppParadigm, LogLevel, WidgetCorner, WidgetTheme } from '@bug-smasher/shared/core';
import type { MountedBugSmasherWidget } from '@bug-smasher/web-sdk';
import { ThemeColorMode } from '../domain/view-models';
import { AdminStore } from './admin.store';
import { LocalDiagnosticsService } from './local-diagnostics.service';
import { ThemeService } from './theme.service';

interface SelfWidgetConfigResponse {
  enabled: boolean;
  endpoint?: string;
  projectId?: string;
  ingestKey?: string;
}

function mapColorModeToWidgetTheme(mode: ThemeColorMode): WidgetTheme {
  switch (mode) {
    case ThemeColorMode.Light:
      return WidgetTheme.Light;
    case ThemeColorMode.Dark:
      return WidgetTheme.Dark;
    case ThemeColorMode.System:
      return WidgetTheme.Auto;
  }
}

@Injectable({ providedIn: 'root' })
export class SelfBugWidgetService {
  private readonly theme = inject(ThemeService);
  private readonly adminStore = inject(AdminStore);
  private readonly localDiagnostics = inject(LocalDiagnosticsService);
  private readonly destroyRef = inject(DestroyRef, { optional: true });

  private started = false;
  private mounted: MountedBugSmasherWidget | null = null;
  readonly active = signal<boolean>(false);

  constructor() {
    effect(() => {
      const widgetTheme = mapColorModeToWidgetTheme(this.theme.colorMode());
      this.mounted?.element.setTheme(widgetTheme);
    });
    this.destroyRef?.onDestroy(() => this.destroy());
  }

  async initialize(): Promise<void> {
    if (this.started || typeof window === 'undefined' || typeof fetch !== 'function') {
      return;
    }
    const win = window as unknown as Record<string, unknown>;
    if (win['__STORYBOOK_PREVIEW__']) {
      return;
    }
    this.started = true;

    try {
      const response = await fetch('/api/v1/self-widget-config', {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        this.localDiagnostics.log(
          LogLevel.Debug,
          'self-widget',
          `Skipped mounting self-widget (HTTP ${response.status}).`,
        );
        return;
      }
      const payload = (await response.json()) as SelfWidgetConfigResponse;
      if (!payload.enabled || !payload.projectId || !payload.ingestKey) {
        this.localDiagnostics.log(
          LogLevel.Debug,
          'self-widget',
          'Self-widget disabled by runtime config.',
        );
        return;
      }
      // Guard against component destruction while awaiting network response.
      if (!this.started) {
        return;
      }

      const { mountBugSmasherWidget } = await import('@bug-smasher/web-sdk');
      // Guard again in case destroy() fired while loading the lazy SDK chunk.
      if (!this.started) {
        return;
      }

      const mounted = mountBugSmasherWidget({
        endpoint: window.location.origin,
        dashboardUrl: window.location.origin,
        projectId: payload.projectId,
        ingestKey: payload.ingestKey,
        corner: WidgetCorner.BottomRight,
        theme: mapColorModeToWidgetTheme(this.theme.colorMode()),
        label: 'Report Bug',
        hotkey: 'Alt+Shift+B',
        captureConsole: true,
        captureNetwork: true,
        captureWasm: false,
        captureComputedCss: true,
        appParadigm: AppParadigm.WebDom,
        onSubmitted: () => {
          if (this.adminStore.isAuthenticated()) {
            this.adminStore.bugsResource.reload();
          }
        },
      });
      this.mounted = mounted;
      this.active.set(true);
      this.localDiagnostics.log(
        LogLevel.Info,
        'self-widget',
        `Self-bug widget mounted for project ${payload.projectId}.`,
      );
    } catch (error) {
      this.localDiagnostics.log(
        LogLevel.Warn,
        'self-widget',
        `Unable to initialize self-bug widget: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  destroy(): void {
    this.started = false;
    this.active.set(false);
    this.mounted?.destroy();
    this.mounted = null;
  }
}
