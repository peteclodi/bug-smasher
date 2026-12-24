import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LogLevel } from '@bug-smasher/shared';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { LocalDiagnosticsService } from '../../application/local-diagnostics.service';
import { FilterAllOption, LocalDiagnosticsTab } from '../../domain/view-models';

@Component({
  selector: 'bs-local-diagnostics-drawer',
  imports: [FormsModule, ButtonModule, InputTextModule, TagModule],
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
      <i class="pi pi-terminal" aria-hidden="true"></i>
      <span>Local Logs</span>
      <p-tag
        [value]="'' + diagnostics.totalCount()"
        severity="secondary"
        data-testid="local-diagnostics-count"
      />
      @if (diagnostics.errorCount() > 0) {
        <p-tag
          [value]="diagnostics.errorCount() + ' err'"
          severity="danger"
          data-testid="local-diagnostics-errors"
        />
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
            <p-tag value="PII-Redacted" severity="success" />
          </div>

          <div class="bs-row">
            <button
              pButton
              type="button"
              size="small"
              severity="secondary"
              [outlined]="true"
              label="Refresh"
              icon="pi pi-refresh"
              data-testid="local-diag-refresh"
              (click)="diagnostics.refresh()"
            ></button>
            <button
              pButton
              type="button"
              size="small"
              severity="secondary"
              [outlined]="true"
              label="Copy JSON"
              icon="pi pi-copy"
              data-testid="local-diag-copy"
              (click)="onCopy()"
            ></button>
            <button
              pButton
              type="button"
              size="small"
              severity="secondary"
              [outlined]="true"
              label="Download"
              icon="pi pi-download"
              data-testid="local-diag-download"
              (click)="diagnostics.downloadJson()"
            ></button>
            <button
              pButton
              type="button"
              size="small"
              severity="danger"
              [outlined]="true"
              label="Clear"
              icon="pi pi-trash"
              data-testid="local-diag-clear"
              (click)="diagnostics.clear()"
            ></button>
            <button
              pButton
              type="button"
              size="small"
              severity="secondary"
              [text]="true"
              label="Close"
              icon="pi pi-times"
              data-testid="local-diag-close"
              (click)="diagnostics.closeDrawer()"
            ></button>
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
              pInputText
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
                    <p-tag
                      [value]="entry.level"
                      [severity]="
                        entry.level === levels.Error || entry.level === levels.Fatal
                          ? 'danger'
                          : entry.level === levels.Warn
                            ? 'warn'
                            : entry.level === levels.Info
                              ? 'info'
                              : 'secondary'
                      "
                    />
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
                    <p-tag
                      [value]="entry.status === 0 ? 'ERR' : '' + entry.status"
                      [severity]="
                        entry.status === 0 || entry.status >= 400
                          ? 'danger'
                          : entry.status >= 300
                            ? 'warn'
                            : 'success'
                      "
                    />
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
