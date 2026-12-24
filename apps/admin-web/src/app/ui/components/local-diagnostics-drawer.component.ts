import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LogLevel } from '@bug-smasher/shared';
import { LocalDiagnosticsService } from '../../application/local-diagnostics.service';
import { FilterAllOption, LocalDiagnosticsTab } from '../../domain/view-models';

@Component({
  selector: 'bs-local-diagnostics-drawer',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="bs-diag-pill"
      data-testid="local-diagnostics-toggle"
      [attr.aria-expanded]="diagnostics.drawerOpen()"
      aria-controls="bs-local-diagnostics-panel"
      (click)="diagnostics.toggleDrawer()"
    >
      <span>Local Logs</span>
      <span class="bs-badge" data-testid="local-diagnostics-count">{{
        diagnostics.totalCount()
      }}</span>
      @if (diagnostics.errorCount() > 0) {
        <span class="bs-badge bs-badge-critical" data-testid="local-diagnostics-errors">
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
            <span class="bs-badge bs-badge-accent">PII-Redacted</span>
          </div>

          <div class="bs-row">
            <button
              type="button"
              class="bs-btn bs-btn-xs"
              data-testid="local-diag-refresh"
              (click)="diagnostics.refresh()"
            >
              Refresh
            </button>
            <button
              type="button"
              class="bs-btn bs-btn-xs"
              data-testid="local-diag-copy"
              (click)="onCopy()"
            >
              Copy JSON
            </button>
            <button
              type="button"
              class="bs-btn bs-btn-xs"
              data-testid="local-diag-download"
              (click)="diagnostics.downloadJson()"
            >
              Download
            </button>
            <button
              type="button"
              class="bs-btn bs-btn-xs bs-btn-danger"
              data-testid="local-diag-clear"
              (click)="diagnostics.clear()"
            >
              Clear
            </button>
            <button
              type="button"
              class="bs-btn bs-btn-xs"
              data-testid="local-diag-close"
              (click)="diagnostics.closeDrawer()"
            >
              Close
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
              id="bs-diag-search"
              type="search"
              class="bs-input bs-diag-search"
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
                      class="bs-badge"
                      [class.bs-badge-critical]="
                        entry.level === levels.Error || entry.level === levels.Fatal
                      "
                      [class.bs-badge-warn]="entry.level === levels.Warn"
                      [class.bs-badge-accent]="entry.level === levels.Info"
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
                      class="bs-badge"
                      [class.bs-badge-critical]="entry.status === 0 || entry.status >= 400"
                      [class.bs-badge-accent]="entry.status >= 200 && entry.status < 300"
                      [class.bs-badge-warn]="entry.status >= 300 && entry.status < 400"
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
