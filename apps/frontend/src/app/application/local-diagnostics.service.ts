import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { type AppLogEntry, LogLevel, type NetworkLogEntry } from '@bug-smasher/shared';
import { LogCapture, type LogAttributes, NetworkCapture } from '@bug-smasher/web-sdk';
import { FilterAllOption, LocalDiagnosticsTab } from '../domain/view-models';

const DEFAULT_SYNC_INTERVAL_MS = 1000;
export const DIAG_PILL_VISIBLE_KEY = 'bs_diag_pill_visible';
export const DIAG_PILL_POS_KEY = 'bs_diag_pill_pos';

export interface FloatingPillPosition {
  x: number;
  y: number;
}

function readBoolStorage(key: string, fallback: boolean): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return fallback;
    }
    const raw = localStorage.getItem(key);
    if (raw === 'true') {
      return true;
    }
    if (raw === 'false') {
      return false;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function readPosStorage(key: string): FloatingPillPosition | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    const raw = localStorage.getItem(key);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { x?: unknown }).x === 'number' &&
      typeof (parsed as { y?: unknown }).y === 'number' &&
      Number.isFinite((parsed as { x: number }).x) &&
      Number.isFinite((parsed as { y: number }).y)
    ) {
      return { x: (parsed as { x: number }).x, y: (parsed as { y: number }).y };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota/blocked-site errors
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota/blocked-site errors
  }
}

@Injectable({ providedIn: 'root' })
export class LocalDiagnosticsService {
  private readonly destroyRef = inject(DestroyRef, { optional: true });
  private readonly logCapture = new LogCapture({
    maxEntries: 500,
    captureConsole: true,
    captureGlobalErrors: true,
  });
  private readonly networkCapture = new NetworkCapture({
    maxEntries: 200,
    capturePerformanceResources: false,
  });

  private started = false;
  private syncTimerId: ReturnType<typeof setInterval> | null = null;
  private keydownHandler: ((event: KeyboardEvent) => void) | null = null;

  readonly drawerOpen = signal<boolean>(false);
  readonly pillVisible = signal<boolean>(readBoolStorage(DIAG_PILL_VISIBLE_KEY, true));
  readonly pillPosition = signal<FloatingPillPosition | null>(readPosStorage(DIAG_PILL_POS_KEY));
  readonly activeTab = signal<LocalDiagnosticsTab>(LocalDiagnosticsTab.AppLogs);
  readonly levelFilter = signal<LogLevel | FilterAllOption>(FilterAllOption.All);
  readonly searchQuery = signal<string>('');
  readonly logs = signal<readonly AppLogEntry[]>([]);
  readonly networkEntries = signal<readonly NetworkLogEntry[]>([]);
  readonly noticeMessage = signal<string | null>(null);

  readonly filteredLogs = computed<readonly AppLogEntry[]>(() => {
    const level = this.levelFilter();
    const query = this.searchQuery().trim().toLowerCase();
    return this.logs().filter((entry) => {
      if (level !== FilterAllOption.All && entry.level !== level) {
        return false;
      }
      if (query.length === 0) {
        return true;
      }
      return (
        entry.source.toLowerCase().includes(query) ||
        entry.message.toLowerCase().includes(query) ||
        entry.level.toLowerCase().includes(query)
      );
    });
  });

  readonly filteredNetwork = computed<readonly NetworkLogEntry[]>(() => {
    const query = this.searchQuery().trim().toLowerCase();
    return this.networkEntries().filter((entry) => {
      if (query.length === 0) {
        return true;
      }
      return (
        entry.method.toLowerCase().includes(query) ||
        entry.url.toLowerCase().includes(query) ||
        String(entry.status).includes(query) ||
        (entry.errorMessage ?? '').toLowerCase().includes(query)
      );
    });
  });

  readonly totalCount = computed<number>(() => this.logs().length + this.networkEntries().length);

  readonly errorCount = computed<number>(() => {
    const logErrors = this.logs().filter(
      (entry) => entry.level === LogLevel.Error || entry.level === LogLevel.Fatal,
    ).length;
    const netErrors = this.networkEntries().filter(
      (entry) => entry.status === 0 || entry.status >= 400,
    ).length;
    return logErrors + netErrors;
  });

  constructor() {
    this.destroyRef?.onDestroy(() => this.stop());
  }

  start(): void {
    if (this.started || typeof window === 'undefined') {
      return;
    }
    this.started = true;
    this.logCapture.install();
    this.networkCapture.install();
    this.log(LogLevel.Info, 'diagnostics', 'Local log and network capture started.');

    this.keydownHandler = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        this.toggleDrawer();
      }
    };
    window.addEventListener('keydown', this.keydownHandler);

    this.syncTimerId = setInterval(() => {
      this.refresh();
    }, DEFAULT_SYNC_INTERVAL_MS);
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    this.started = false;
    if (this.syncTimerId !== null) {
      clearInterval(this.syncTimerId);
      this.syncTimerId = null;
    }
    if (this.keydownHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    this.logCapture.dispose();
    this.networkCapture.dispose();
  }

  refresh(): void {
    this.logs.set(this.logCapture.getEntries());
    this.networkEntries.set(this.networkCapture.getEntries());
  }

  toggleDrawer(): void {
    const next = !this.drawerOpen();
    this.drawerOpen.set(next);
    if (next) {
      this.refresh();
    }
  }

  openDrawer(): void {
    this.drawerOpen.set(true);
    this.refresh();
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  setPillVisible(visible: boolean): void {
    this.pillVisible.set(visible);
    writeStorage(DIAG_PILL_VISIBLE_KEY, String(visible));
  }

  setPillPosition(pos: FloatingPillPosition | null): void {
    this.pillPosition.set(pos);
    if (pos) {
      writeStorage(
        DIAG_PILL_POS_KEY,
        JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }),
      );
    } else {
      removeStorage(DIAG_PILL_POS_KEY);
    }
  }

  resetPillPosition(): void {
    this.setPillPosition(null);
  }

  setTab(tab: LocalDiagnosticsTab): void {
    this.activeTab.set(tab);
    this.refresh();
  }

  log(level: LogLevel, source: string, message: string, attributes?: LogAttributes): void {
    this.logCapture.log(level, source, message, attributes);
    this.refresh();
  }

  recordNetworkEntryForTest(entry: NetworkLogEntry): void {
    this.networkCapture.record(entry);
    this.refresh();
  }

  clear(): void {
    this.logCapture.clear();
    this.networkCapture.clear();
    this.noticeMessage.set(null);
    this.refresh();
  }

  buildExportPayload(): string {
    this.refresh();
    const payload = {
      capturedAt: new Date().toISOString(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      origin: typeof window !== 'undefined' ? window.location.origin : 'unknown',
      logs: this.logs(),
      networkEntries: this.networkEntries(),
    };
    return JSON.stringify(payload, null, 2);
  }

  async copyJson(): Promise<void> {
    const json = this.buildExportPayload();
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      this.noticeMessage.set('Clipboard API unavailable in this browser context.');
      return;
    }
    try {
      await navigator.clipboard.writeText(json);
      this.noticeMessage.set('Copied redacted diagnostics JSON to clipboard.');
    } catch {
      this.noticeMessage.set('Unable to copy diagnostics JSON.');
    }
  }

  downloadJson(): void {
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return;
    }
    const json = this.buildExportPayload();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bug-smasher-local-logs-${Date.now()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    this.noticeMessage.set('Downloaded redacted diagnostics JSON.');
  }
}
