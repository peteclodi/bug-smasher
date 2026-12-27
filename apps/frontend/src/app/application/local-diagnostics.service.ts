import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { NavigationEnd, NavigationError, type Router } from '@angular/router';
import {
  type AppLogEntry,
  LogLevel,
  type NetworkLogEntry,
  redactPii,
  redactUrl,
} from '@bug-smasher/shared/core';
import { LogCapture, type LogAttributes, NetworkCapture } from '@bug-smasher/web-sdk';
import { filter } from 'rxjs';
import { FilterAllOption, LocalDiagnosticsTab } from '../domain/view-models';

const DEFAULT_SYNC_INTERVAL_MS = 1000;
const DEV_LOG_FLUSH_DELAY_MS = 400;
const DEV_LOG_MAX_BATCH = 50;
const MAX_SESSION_PERSISTED_LOGS = 150;
const DEV_CLIENT_LOGS_PATH = '/api/v1/dev/client-logs';
export const DIAG_PILL_VISIBLE_KEY = 'bs_diag_pill_visible';
export const DIAG_PILL_POS_KEY = 'bs_diag_pill_pos';
export const DIAG_SESSION_LOGS_KEY = 'bs_diag_session_logs_v1';

export interface FloatingPillPosition {
  x: number;
  y: number;
}

export enum FloatingPillCorner {
  BottomLeft = 'bottom_left',
  BottomRight = 'bottom_right',
  TopLeft = 'top_left',
  TopRight = 'top_right',
}

export interface PillViewportBounds {
  width: number;
  height: number;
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

function isAppLogEntry(value: unknown): value is AppLogEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate['timestamp'] === 'string' &&
    typeof candidate['level'] === 'string' &&
    typeof candidate['source'] === 'string' &&
    typeof candidate['message'] === 'string'
  );
}

function readSessionLogs(): AppLogEntry[] {
  try {
    if (typeof sessionStorage === 'undefined') {
      return [];
    }
    const raw = sessionStorage.getItem(DIAG_SESSION_LOGS_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isAppLogEntry).slice(-MAX_SESSION_PERSISTED_LOGS);
  } catch {
    return [];
  }
}

function writeSessionLogs(entries: readonly AppLogEntry[]): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(
        DIAG_SESSION_LOGS_KEY,
        JSON.stringify(entries.slice(-MAX_SESSION_PERSISTED_LOGS)),
      );
    }
  } catch {
    // Ignore storage quota/blocked-site errors
  }
}

function removeSessionLogs(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(DIAG_SESSION_LOGS_KEY);
    }
  } catch {
    // Ignore storage quota/blocked-site errors
  }
}

function isLocalDevHost(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const win = window as unknown as Record<string, unknown>;
  if (win['__STORYBOOK_PREVIEW__']) {
    return false;
  }
  const hostname = window.location.hostname;
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

function formatError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      message: error.message ? `${error.name}: ${error.message}` : error.name,
      ...(typeof error.stack === 'string' && error.stack.length > 0 ? { stack: error.stack } : {}),
    };
  }
  if (typeof error === 'string') {
    return { message: error };
  }
  try {
    return { message: JSON.stringify(error) };
  } catch {
    return { message: String(error) };
  }
}

@Injectable({ providedIn: 'root' })
export class LocalDiagnosticsService {
  private readonly destroyRef = inject(DestroyRef, { optional: true });
  private readonly logCapture: LogCapture;
  private readonly networkCapture: NetworkCapture;

  private started = false;
  private routerAttached = false;
  private syncTimerId: ReturnType<typeof setInterval> | null = null;
  private flushTimerId: ReturnType<typeof setTimeout> | null = null;
  private keydownHandler: ((event: KeyboardEvent) => void) | null = null;
  private pagehideHandler: (() => void) | null = null;
  private routerUnsubscribe: (() => void) | null = null;
  private readonly pendingDevEntries: AppLogEntry[] = [];
  private devForwardDisabled = false;
  private flushInFlight = false;
  private hydratedEntries: AppLogEntry[] = [];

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
    this.hydratedEntries = readSessionLogs();
    const ignoreUrlPrefixes: string[] = [DEV_CLIENT_LOGS_PATH];
    if (typeof window !== 'undefined' && window.location?.origin) {
      ignoreUrlPrefixes.push(`${window.location.origin}${DEV_CLIENT_LOGS_PATH}`);
    }

    this.logCapture = new LogCapture({
      maxEntries: 500,
      captureConsole: true,
      captureGlobalErrors: true,
      onEntry: (entry) => this.handleNewLogEntry(entry),
    });
    this.networkCapture = new NetworkCapture({
      maxEntries: 200,
      ignoreUrlPrefixes,
      capturePerformanceResources: false,
    });

    if (this.hydratedEntries.length > 0) {
      this.logs.set([...this.hydratedEntries]);
    }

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

    this.pagehideHandler = () => {
      this.flushDevLogsBeacon();
    };
    window.addEventListener('pagehide', this.pagehideHandler);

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
    if (this.flushTimerId !== null) {
      clearTimeout(this.flushTimerId);
      this.flushTimerId = null;
    }
    if (this.keydownHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    if (this.pagehideHandler && typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.pagehideHandler);
      this.pagehideHandler = null;
    }
    this.routerUnsubscribe?.();
    this.routerUnsubscribe = null;
    this.routerAttached = false;
    this.logCapture.dispose();
    this.networkCapture.dispose();
  }

  attachRouter(router: Router): void {
    if (this.routerAttached) {
      return;
    }
    this.routerAttached = true;
    const sub = router.events
      .pipe(filter((event) => event instanceof NavigationEnd || event instanceof NavigationError))
      .subscribe((event) => {
        if (event instanceof NavigationEnd) {
          this.log(LogLevel.Info, 'router', `Navigated to ${redactUrl(event.urlAfterRedirects)}`);
        } else if (event instanceof NavigationError) {
          this.logError('router', event.error, { url: redactUrl(event.url) });
        }
      });
    this.routerUnsubscribe = () => sub.unsubscribe();
  }

  refresh(): void {
    const merged = [...this.hydratedEntries, ...this.logCapture.getEntries()].slice(-500);
    this.logs.set(merged);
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

  snapPillToCorner(corner: FloatingPillCorner, pillSize?: PillViewportBounds): void {
    if (corner === FloatingPillCorner.BottomLeft) {
      this.resetPillPosition();
      return;
    }
    const margin = 16;
    const minMargin = 8;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    const width = pillSize?.width && pillSize.width > 0 ? pillSize.width : 180;
    const height = pillSize?.height && pillSize.height > 0 ? pillSize.height : 40;
    const maxX = Math.max(minMargin, vw - width - minMargin);
    const maxY = Math.max(minMargin, vh - height - minMargin);
    const rawX =
      corner === FloatingPillCorner.TopLeft ? margin : Math.max(minMargin, vw - width - margin);
    const rawY =
      corner === FloatingPillCorner.TopLeft || corner === FloatingPillCorner.TopRight
        ? margin
        : Math.max(minMargin, vh - height - margin);
    this.setPillPosition({
      x: Math.min(Math.max(minMargin, rawX), maxX),
      y: Math.min(Math.max(minMargin, rawY), maxY),
    });
  }

  nudgePillPosition(
    dx: number,
    dy: number,
    pillSize?: PillViewportBounds,
    currentOrigin?: FloatingPillPosition,
  ): void {
    const minMargin = 8;
    const defaultMargin = 16;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    const width = pillSize?.width && pillSize.width > 0 ? pillSize.width : 180;
    const height = pillSize?.height && pillSize.height > 0 ? pillSize.height : 40;
    const maxX = Math.max(minMargin, vw - width - minMargin);
    const maxY = Math.max(minMargin, vh - height - minMargin);
    const base = this.pillPosition() ??
      currentOrigin ?? {
        x: defaultMargin,
        y: Math.max(minMargin, vh - height - defaultMargin),
      };
    this.setPillPosition({
      x: Math.min(Math.max(minMargin, base.x + dx), maxX),
      y: Math.min(Math.max(minMargin, base.y + dy), maxY),
    });
  }

  setTab(tab: LocalDiagnosticsTab): void {
    this.activeTab.set(tab);
    this.refresh();
  }

  log(level: LogLevel, source: string, message: string, attributes?: LogAttributes): void {
    this.logCapture.log(level, source, message, attributes);
    this.logCapture.emitToOriginalConsole(level, `[BugSmasher][${source}] ${redactPii(message)}`);
    this.refresh();
  }

  logError(source: string, error: unknown, attributes?: LogAttributes): void {
    const { message, stack } = formatError(error);
    this.logCapture.log(LogLevel.Error, source, message, attributes, stack);
    this.logCapture.emitToOriginalConsole(
      LogLevel.Error,
      `[BugSmasher][${source}] ${redactPii(message)}`,
    );
    this.refresh();
    void this.flushDevLogs();
  }

  recordNetworkEntryForTest(entry: NetworkLogEntry): void {
    this.networkCapture.record(entry);
    this.refresh();
  }

  clear(): void {
    this.hydratedEntries = [];
    this.pendingDevEntries.length = 0;
    this.logCapture.clear();
    this.networkCapture.clear();
    this.noticeMessage.set(null);
    removeSessionLogs();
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

  private handleNewLogEntry(entry: AppLogEntry): void {
    const merged = [...this.hydratedEntries, ...this.logCapture.getEntries()].slice(
      -MAX_SESSION_PERSISTED_LOGS,
    );
    writeSessionLogs(merged);

    if (this.devForwardDisabled || !isLocalDevHost()) {
      return;
    }
    this.pendingDevEntries.push(entry);
    if (entry.level === LogLevel.Error || entry.level === LogLevel.Fatal) {
      if (this.flushTimerId !== null) {
        clearTimeout(this.flushTimerId);
        this.flushTimerId = null;
      }
      void this.flushDevLogs();
      return;
    }
    if (this.flushTimerId === null) {
      this.flushTimerId = setTimeout(() => {
        this.flushTimerId = null;
        void this.flushDevLogs();
      }, DEV_LOG_FLUSH_DELAY_MS);
    }
  }

  async flushDevLogs(): Promise<void> {
    if (
      this.flushInFlight ||
      this.devForwardDisabled ||
      !isLocalDevHost() ||
      this.pendingDevEntries.length === 0 ||
      typeof fetch !== 'function'
    ) {
      return;
    }
    this.flushInFlight = true;
    const batch = this.pendingDevEntries.splice(0, DEV_LOG_MAX_BATCH);
    const currentUrl = typeof window !== 'undefined' ? redactUrl(window.location.href) : undefined;
    try {
      const response = await fetch(DEV_CLIENT_LOGS_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: batch.map((entry) => ({
            timestamp: entry.timestamp,
            level: entry.level,
            source: entry.source,
            message: entry.message,
            ...(entry.stack ? { stack: entry.stack } : {}),
            ...(currentUrl ? { url: currentUrl } : {}),
            ...(entry.attributes ? { attributes: entry.attributes } : {}),
          })),
        }),
      });
      if (response.status === 404 || response.status === 405) {
        this.devForwardDisabled = true;
        this.pendingDevEntries.length = 0;
      }
    } catch {
      this.devForwardDisabled = true;
      this.pendingDevEntries.length = 0;
    } finally {
      this.flushInFlight = false;
      if (this.pendingDevEntries.length > 0 && !this.devForwardDisabled) {
        void this.flushDevLogs();
      }
    }
  }

  private flushDevLogsBeacon(): void {
    if (
      this.devForwardDisabled ||
      !isLocalDevHost() ||
      this.pendingDevEntries.length === 0 ||
      typeof navigator === 'undefined' ||
      typeof navigator.sendBeacon !== 'function'
    ) {
      return;
    }
    const batch = this.pendingDevEntries.splice(0, DEV_LOG_MAX_BATCH);
    const currentUrl = typeof window !== 'undefined' ? redactUrl(window.location.href) : undefined;
    const payload = JSON.stringify({
      entries: batch.map((entry) => ({
        timestamp: entry.timestamp,
        level: entry.level,
        source: entry.source,
        message: entry.message,
        ...(entry.stack ? { stack: entry.stack } : {}),
        ...(currentUrl ? { url: currentUrl } : {}),
        ...(entry.attributes ? { attributes: entry.attributes } : {}),
      })),
    });
    try {
      navigator.sendBeacon(DEV_CLIENT_LOGS_PATH, new Blob([payload], { type: 'application/json' }));
    } catch {
      // Best effort on pagehide
    }
  }
}
