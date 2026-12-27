import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LogLevel } from '@bug-smasher/shared/core';
import { LocalDiagnosticsService } from '../../application/local-diagnostics.service';
import { FilterAllOption, LocalDiagnosticsTab } from '../../domain/view-models';
import {
  HlmBadgeDirective,
  HlmBadgeVariant,
  HlmButtonDirective,
  HlmButtonSize,
  HlmButtonVariant,
  HlmInputDirective,
  HlmInputSize,
} from '../helm';
import { hasOpenModalDialog, isPlainEscape } from '../keyboard-shortcuts';

@Component({
  selector: 'bs-local-diagnostics-drawer',
  imports: [FormsModule, HlmButtonDirective, HlmInputDirective, HlmBadgeDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'onDocumentKeydown($event)',
    '(window:resize)': 'onWindowResize()',
  },
  template: `
    @if (diagnostics.pillVisible()) {
      <button
        #toggleBtn
        id="local-diag-toggle-btn"
        type="button"
        class="bs-diag-pill bs-diag-pill-draggable"
        [class.bs-diag-pill-dragging]="isDragging()"
        [class.bs-diag-pill-custom-pos]="diagnostics.pillPosition() !== null"
        [style.left.px]="diagnostics.pillPosition()?.x ?? null"
        [style.top.px]="diagnostics.pillPosition()?.y ?? null"
        title="Drag or use arrow keys to move · Click to inspect redacted client-side console &amp; network logs for Bug Smasher (Ctrl+Shift+L)"
        data-testid="local-diagnostics-toggle"
        [attr.aria-expanded]="diagnostics.drawerOpen()"
        aria-controls="bs-local-diagnostics-panel"
        (pointerdown)="onPillPointerDown($event)"
        (pointermove)="onPillPointerMove($event)"
        (pointerup)="onPillPointerUp($event)"
        (pointercancel)="onPillPointerCancel($event)"
        (keydown)="onPillKeydown($event)"
        (click)="onPillClick($event)"
      >
        <svg
          class="size-3.5 shrink-0 opacity-60"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle cx="9" cy="6" r="1.5" />
          <circle cx="15" cy="6" r="1.5" />
          <circle cx="9" cy="12" r="1.5" />
          <circle cx="15" cy="12" r="1.5" />
          <circle cx="9" cy="18" r="1.5" />
          <circle cx="15" cy="18" r="1.5" />
        </svg>
        <svg
          class="size-3.5 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polyline points="4 17 10 11 4 5" />
          <line x1="12" x2="20" y1="19" y2="19" />
        </svg>
        <span><span class="bs-diag-label-full">Debug </span>Logs</span>
        <span hlmBadge [variant]="badgeVariants.Secondary" data-testid="local-diagnostics-count">
          {{ diagnostics.totalCount() }}
        </span>
        @if (diagnostics.errorCount() > 0) {
          <span
            hlmBadge
            [variant]="badgeVariants.Destructive"
            data-testid="local-diagnostics-errors"
          >
            {{ diagnostics.errorCount() }} err
          </span>
        }
        <span class="bs-pill-hotkey">Ctrl+Shift+L</span>
      </button>
    }

    @if (diagnostics.drawerOpen()) {
      <section
        id="bs-local-diagnostics-panel"
        class="bs-diag-drawer"
        role="region"
        aria-label="Local Diagnostic Logs"
        data-testid="local-diagnostics-drawer"
      >
        <header class="bs-diag-header">
          <div class="bs-stack bs-gap-2xs">
            <div class="bs-row">
              <strong class="bs-text-sm">Local Debug Logs &amp; Network Diagnostics</strong>
              <span hlmBadge [variant]="badgeVariants.Success">PII-Redacted</span>
            </div>
            <span class="bs-muted bs-text-xs">
              Client-side console &amp; API capture for troubleshooting Bug Smasher &bull; Drag
              button to move or hide in Settings
            </span>
          </div>

          <div class="bs-row">
            @if (diagnostics.pillPosition() !== null) {
              <button
                hlmBtn
                type="button"
                [size]="buttonSizes.Sm"
                [variant]="buttonVariants.Outline"
                data-testid="local-diag-reset-pos"
                (click)="diagnostics.resetPillPosition()"
              >
                Reset Pos
              </button>
            }
            @if (diagnostics.pillVisible()) {
              <button
                hlmBtn
                type="button"
                [size]="buttonSizes.Sm"
                [variant]="buttonVariants.Outline"
                data-testid="local-diag-hide-pill"
                (click)="diagnostics.setPillVisible(false)"
              >
                Hide Button
              </button>
            }
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="local-diag-refresh"
              (click)="diagnostics.refresh()"
            >
              <svg
                class="size-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
                <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
                <path d="M8 16H3v5" />
              </svg>
              <span>Refresh</span>
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="local-diag-copy"
              (click)="onCopy()"
            >
              <svg
                class="size-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
              </svg>
              <span>Copy JSON</span>
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="local-diag-download"
              (click)="diagnostics.downloadJson()"
            >
              <svg
                class="size-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" x2="12" y1="15" y2="3" />
              </svg>
              <span>Download</span>
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Destructive"
              data-testid="local-diag-clear"
              (click)="diagnostics.clear()"
            >
              <svg
                class="size-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M3 6h18" />
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
              </svg>
              <span>Clear</span>
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Ghost"
              data-testid="local-diag-close"
              (click)="diagnostics.closeDrawer()"
            >
              <svg
                class="size-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
              <span>Close</span>
            </button>
          </div>
        </header>

        <div class="bs-diag-toolbar">
          <div
            class="bs-tablist bs-tablist-compact"
            role="tablist"
            aria-label="Local diagnostics tabs"
            (keydown)="onTabKeydown($event)"
          >
            <button
              id="local-diag-tab-logs"
              type="button"
              role="tab"
              class="bs-tab"
              data-testid="local-diag-tab-logs"
              aria-controls="local-diag-tabpanel"
              [attr.aria-selected]="diagnostics.activeTab() === tabs.AppLogs"
              [attr.tabindex]="diagnostics.activeTab() === tabs.AppLogs ? 0 : -1"
              (click)="diagnostics.setTab(tabs.AppLogs)"
            >
              App Logs ({{ diagnostics.logs().length }})
            </button>
            <button
              id="local-diag-tab-network"
              type="button"
              role="tab"
              class="bs-tab"
              data-testid="local-diag-tab-network"
              aria-controls="local-diag-tabpanel"
              [attr.aria-selected]="diagnostics.activeTab() === tabs.Network"
              [attr.tabindex]="diagnostics.activeTab() === tabs.Network ? 0 : -1"
              (click)="diagnostics.setTab(tabs.Network)"
            >
              Network ({{ diagnostics.networkEntries().length }})
            </button>
          </div>

          <div class="bs-row">
            @if (diagnostics.activeTab() === tabs.AppLogs) {
              <label class="bs-sr-only" for="bs-diag-level">Log level filter</label>
              <select
                id="bs-diag-level"
                class="bs-select bs-diag-select"
                data-testid="local-diag-level-filter"
                [ngModel]="diagnostics.levelFilter()"
                (ngModelChange)="diagnostics.levelFilter.set($event)"
              >
                <option [value]="allOption">All Levels</option>
                @for (lvl of logLevels; track lvl) {
                  <option [value]="lvl">{{ lvl.toUpperCase() }}</option>
                }
              </select>
            }

            <label class="bs-sr-only" for="bs-diag-search">Filter diagnostics</label>
            <input
              hlmInput
              [size]="inputSizes.Sm"
              id="bs-diag-search"
              type="search"
              class="bs-diag-search"
              placeholder="Search logs or URLs..."
              data-testid="local-diag-search"
              autocomplete="off"
              spellcheck="false"
              [ngModel]="diagnostics.searchQuery()"
              (ngModelChange)="diagnostics.searchQuery.set($event)"
              (keydown)="onSearchKeydown($event)"
            />
          </div>
        </div>

        @if (diagnostics.noticeMessage(); as notice) {
          <div class="bs-diag-notice" role="status">{{ notice }}</div>
        }

        <div
          id="local-diag-tabpanel"
          role="tabpanel"
          [attr.aria-labelledby]="
            diagnostics.activeTab() === tabs.AppLogs
              ? 'local-diag-tab-logs'
              : 'local-diag-tab-network'
          "
          class="bs-diag-body"
        >
          @if (diagnostics.activeTab() === tabs.AppLogs) {
            @if (diagnostics.filteredLogs().length === 0) {
              <p class="bs-diag-empty">No matching local log entries captured.</p>
            } @else {
              <ul class="bs-diag-list" data-testid="local-diag-log-list">
                @for (entry of diagnostics.filteredLogs(); track $index) {
                  <li class="bs-diag-row" [attr.data-level]="entry.level">
                    <span class="bs-diag-ts">{{ entry.timestamp.slice(11, 23) }}</span>
                    <span
                      hlmBadge
                      [variant]="
                        entry.level === levels.Error || entry.level === levels.Fatal
                          ? badgeVariants.Destructive
                          : entry.level === levels.Warn
                            ? badgeVariants.Warn
                            : entry.level === levels.Info
                              ? badgeVariants.Info
                              : badgeVariants.Secondary
                      "
                    >
                      {{ entry.level }}
                    </span>
                    <span class="bs-diag-source">{{ entry.source }}</span>
                    <span class="bs-diag-msg">{{ entry.message }}</span>
                  </li>
                }
              </ul>
            }
          } @else {
            @if (diagnostics.filteredNetwork().length === 0) {
              <p class="bs-diag-empty">No matching network requests captured.</p>
            } @else {
              <ul class="bs-diag-list" data-testid="local-diag-network-list">
                @for (entry of diagnostics.filteredNetwork(); track $index) {
                  <li class="bs-diag-row">
                    <span class="bs-diag-ts">{{ entry.timestamp.slice(11, 23) }}</span>
                    <span
                      hlmBadge
                      [variant]="
                        entry.status === 0 || entry.status >= 400
                          ? badgeVariants.Destructive
                          : entry.status >= 300
                            ? badgeVariants.Warn
                            : badgeVariants.Success
                      "
                    >
                      {{ entry.status === 0 ? 'ERR' : entry.status }}
                    </span>
                    <span class="bs-diag-source">{{ entry.method }}</span>
                    <span class="bs-diag-duration">{{ entry.durationMs.toFixed(0) }}ms</span>
                    <span class="bs-diag-msg">
                      {{ entry.url }}
                      @if (entry.errorMessage) {
                        — {{ entry.errorMessage }}
                      }
                    </span>
                  </li>
                }
              </ul>
            }
          }
        </div>
      </section>
    }
  `,
})
export class LocalDiagnosticsDrawerComponent {
  readonly diagnostics = inject(LocalDiagnosticsService);
  private readonly toggleBtn = viewChild<ElementRef<HTMLButtonElement>>('toggleBtn');
  readonly tabs = LocalDiagnosticsTab;
  readonly levels = LogLevel;
  readonly allOption = FilterAllOption.All;
  readonly buttonVariants = HlmButtonVariant;
  readonly buttonSizes = HlmButtonSize;
  readonly badgeVariants = HlmBadgeVariant;
  readonly inputSizes = HlmInputSize;
  readonly logLevels: readonly LogLevel[] = [
    LogLevel.Trace,
    LogLevel.Debug,
    LogLevel.Info,
    LogLevel.Warn,
    LogLevel.Error,
    LogLevel.Fatal,
  ];
  private readonly tabOrder: readonly LocalDiagnosticsTab[] = [
    LocalDiagnosticsTab.AppLogs,
    LocalDiagnosticsTab.Network,
  ];

  readonly isDragging = signal<boolean>(false);
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOriginLeft = 0;
  private dragOriginTop = 0;
  private movedDuringDrag = false;
  private suppressNextClick = false;

  private clampPosition(
    x: number,
    y: number,
    width: number,
    height: number,
  ): { x: number; y: number } {
    const margin = 8;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    const maxX = Math.max(margin, vw - width - margin);
    const maxY = Math.max(margin, vh - height - margin);
    return {
      x: Math.min(Math.max(margin, x), maxX),
      y: Math.min(Math.max(margin, y), maxY),
    };
  }

  onWindowResize(): void {
    const pos = this.diagnostics.pillPosition();
    const btn = this.toggleBtn()?.nativeElement;
    if (!pos || !btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const clamped = this.clampPosition(pos.x, pos.y, rect.width || 160, rect.height || 36);
    if (clamped.x !== pos.x || clamped.y !== pos.y) {
      this.diagnostics.setPillPosition(clamped);
    }
  }

  onPillPointerDown(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    const btn = event.currentTarget as HTMLButtonElement | null;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    this.dragPointerId = event.pointerId;
    this.dragStartX = event.clientX;
    this.dragStartY = event.clientY;
    this.dragOriginLeft = rect.left;
    this.dragOriginTop = rect.top;
    this.movedDuringDrag = false;
    try {
      btn.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointer events without active capture
    }
  }

  onPillPointerMove(event: PointerEvent): void {
    if (this.dragPointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - this.dragStartX;
    const dy = event.clientY - this.dragStartY;
    if (!this.movedDuringDrag && Math.hypot(dx, dy) < 5) {
      return;
    }
    const btn = event.currentTarget as HTMLButtonElement | null;
    if (!btn) {
      return;
    }
    this.movedDuringDrag = true;
    this.isDragging.set(true);
    const rect = btn.getBoundingClientRect();
    const next = this.clampPosition(
      this.dragOriginLeft + dx,
      this.dragOriginTop + dy,
      rect.width || 160,
      rect.height || 36,
    );
    this.diagnostics.pillPosition.set(next);
  }

  onPillPointerUp(event: PointerEvent): void {
    if (this.dragPointerId !== event.pointerId) {
      return;
    }
    const btn = event.currentTarget as HTMLButtonElement | null;
    if (btn) {
      try {
        btn.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if not captured
      }
    }
    if (this.movedDuringDrag) {
      const pos = this.diagnostics.pillPosition();
      if (pos) {
        this.diagnostics.setPillPosition(pos);
      }
      this.suppressNextClick = true;
    }
    this.dragPointerId = null;
    this.movedDuringDrag = false;
    this.isDragging.set(false);
  }

  onPillPointerCancel(event: PointerEvent): void {
    if (this.dragPointerId !== event.pointerId) {
      return;
    }
    this.dragPointerId = null;
    this.movedDuringDrag = false;
    this.isDragging.set(false);
  }

  onPillClick(event: MouseEvent): void {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    this.diagnostics.toggleDrawer();
  }

  onPillKeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const step = event.shiftKey ? 48 : 16;
    const btn = this.toggleBtn()?.nativeElement;
    const rect = btn?.getBoundingClientRect();
    const pillSize = rect ? { width: rect.width, height: rect.height } : undefined;
    const origin = rect ? { x: rect.left, y: rect.top } : undefined;
    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        this.diagnostics.nudgePillPosition(-step, 0, pillSize, origin);
        break;
      case 'ArrowRight':
        event.preventDefault();
        this.diagnostics.nudgePillPosition(step, 0, pillSize, origin);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.diagnostics.nudgePillPosition(0, -step, pillSize, origin);
        break;
      case 'ArrowDown':
        event.preventDefault();
        this.diagnostics.nudgePillPosition(0, step, pillSize, origin);
        break;
      case 'Home':
        event.preventDefault();
        this.diagnostics.resetPillPosition();
        break;
    }
  }

  onDocumentKeydown(event: KeyboardEvent): void {
    if (!this.diagnostics.drawerOpen() || !isPlainEscape(event) || hasOpenModalDialog()) {
      return;
    }
    event.preventDefault();
    this.diagnostics.closeDrawer();
    this.toggleBtn()?.nativeElement.focus();
  }

  onSearchKeydown(event: KeyboardEvent): void {
    if (isPlainEscape(event) && this.diagnostics.searchQuery().length > 0) {
      event.preventDefault();
      event.stopPropagation();
      this.diagnostics.searchQuery.set('');
    }
  }

  onTabKeydown(event: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      return;
    }
    const currentIndex = this.tabOrder.indexOf(this.diagnostics.activeTab());
    if (currentIndex < 0) {
      return;
    }
    event.preventDefault();
    const len = this.tabOrder.length;
    const nextIndex =
      event.key === 'ArrowRight'
        ? (currentIndex + 1) % len
        : event.key === 'ArrowLeft'
          ? (currentIndex - 1 + len) % len
          : event.key === 'Home'
            ? 0
            : len - 1;
    const nextTab = this.tabOrder[nextIndex];
    if (!nextTab) {
      return;
    }
    this.diagnostics.setTab(nextTab);
    const id =
      nextTab === LocalDiagnosticsTab.AppLogs ? 'local-diag-tab-logs' : 'local-diag-tab-network';
    const btn = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLButtonElement>(
      `#${id}`,
    );
    btn?.focus();
  }

  async onCopy(): Promise<void> {
    await this.diagnostics.copyJson();
  }
}
