import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LogLevel } from '@bug-smasher/shared';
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

@Component({
  selector: 'bs-local-diagnostics-drawer',
  imports: [FormsModule, HlmButtonDirective, HlmInputDirective, HlmBadgeDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="bs-diag-pill"
      aria-label="Local Diagnostic Logs"
      data-testid="local-diagnostics-toggle"
      [attr.aria-expanded]="diagnostics.drawerOpen()"
      aria-controls="bs-local-diagnostics-panel"
      (click)="diagnostics.toggleDrawer()"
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
        <polyline points="4 17 10 11 4 5" />
        <line x1="12" x2="20" y1="19" y2="19" />
      </svg>
      <span><span class="bs-diag-label-full">Local </span>Logs</span>
      <span hlmBadge [variant]="badgeVariants.Secondary" data-testid="local-diagnostics-count">
        {{ diagnostics.totalCount() }}
      </span>
      @if (diagnostics.errorCount() > 0) {
        <span hlmBadge [variant]="badgeVariants.Destructive" data-testid="local-diagnostics-errors">
          {{ diagnostics.errorCount() }} err
        </span>
      }
      <span class="bs-pill-hotkey">Ctrl+Shift+L</span>
    </button>

    @if (diagnostics.drawerOpen()) {
      <section
        id="bs-local-diagnostics-panel"
        class="bs-diag-drawer"
        role="region"
        aria-label="Local Diagnostic Logs"
        data-testid="local-diagnostics-drawer"
      >
        <header class="bs-diag-header">
          <div class="bs-row">
            <strong class="bs-text-sm">Local Capture &amp; Network Diagnostics</strong>
            <span hlmBadge [variant]="badgeVariants.Success">PII-Redacted</span>
          </div>

          <div class="bs-row">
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
          <div class="bs-row" role="tablist" aria-label="Local diagnostics tabs">
            <button
              type="button"
              role="tab"
              class="bs-tab-btn"
              data-testid="local-diag-tab-logs"
              [attr.aria-selected]="diagnostics.activeTab() === tabs.AppLogs"
              (click)="diagnostics.setTab(tabs.AppLogs)"
            >
              App Logs ({{ diagnostics.logs().length }})
            </button>
            <button
              type="button"
              role="tab"
              class="bs-tab-btn"
              data-testid="local-diag-tab-network"
              [attr.aria-selected]="diagnostics.activeTab() === tabs.Network"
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
              [ngModel]="diagnostics.searchQuery()"
              (ngModelChange)="diagnostics.searchQuery.set($event)"
            />
          </div>
        </div>

        @if (diagnostics.noticeMessage(); as notice) {
          <div class="bs-diag-notice" role="status">{{ notice }}</div>
        }

        <div class="bs-diag-body">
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

  async onCopy(): Promise<void> {
    await this.diagnostics.copyJson();
  }
}
