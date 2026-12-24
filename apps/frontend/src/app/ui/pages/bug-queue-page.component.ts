import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { BugPlatform, BugSeverity, BugStatus } from '@bug-smasher/shared';
import { AdminStore } from '../../application/admin.store';
import { AdminRoute, FilterAllOption, WasmFilterMode } from '../../domain/view-models';

@Component({
  selector: 'bs-bug-queue-page',
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="bs-page-header">
      <div>
        <h1 class="bs-page-title">Live Bug Queue</h1>
        <p class="bs-page-subtitle">
          Triage multi-platform DOM, WebGPU/WASM, Windows DX12, and Android Vulkan captures.
        </p>
      </div>
      <div class="bs-row">
        <span class="bs-badge bs-badge-accent" data-testid="bug-count">
          {{ store.filteredBugs().length }} bugs shown
        </span>
        <button
          type="button"
          class="bs-btn bs-btn-sm"
          data-testid="reset-filters-btn"
          (click)="store.resetFilters()"
        >
          Reset Filters
        </button>
      </div>
    </header>

    <section class="bs-card bs-stack" aria-label="Bug queue filters">
      <div class="bs-field">
        <label class="bs-label" for="filter-search">Search Bugs</label>
        <input
          id="filter-search"
          type="search"
          class="bs-input"
          data-testid="filter-search"
          placeholder="Title, ID, tag, URL..."
          [ngModel]="store.filters().query"
          (ngModelChange)="onQueryChange($event)"
        />
      </div>

      <details
        class="bs-filter-disclosure"
        [open]="filtersExpanded()"
        data-testid="filters-disclosure"
        (toggle)="onFiltersToggle($event)"
      >
        <summary class="bs-filter-summary" data-testid="toggle-filters-btn">
          <svg
            class="bs-filter-chevron"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
          <span>Filters</span>
          @if (activeFilterCount() > 0) {
            <span class="bs-badge bs-badge-accent" data-testid="active-filter-count">
              {{ activeFilterCount() }} active
            </span>
          }
        </summary>

        <div class="bs-filter-bar">
          <div class="bs-field">
            <label class="bs-label" for="filter-project">Project</label>
            <select
              id="filter-project"
              class="bs-select"
              data-testid="filter-project"
              [ngModel]="store.filters().projectId"
              (ngModelChange)="onProjectChange($event)"
            >
              <option value="">All Projects</option>
              @for (proj of store.projects(); track proj.id) {
                <option [value]="proj.id">{{ proj.name }}</option>
              }
            </select>
          </div>

          <div class="bs-field">
            <label class="bs-label" for="filter-platform">Platform</label>
            <select
              id="filter-platform"
              class="bs-select"
              data-testid="filter-platform"
              [ngModel]="store.filters().platform"
              (ngModelChange)="onPlatformChange($event)"
            >
              <option [value]="allOption">All Platforms</option>
              @for (plat of platforms; track plat) {
                <option [value]="plat">{{ plat }}</option>
              }
            </select>
          </div>

          <div class="bs-field">
            <label class="bs-label" for="filter-status">Status</label>
            <select
              id="filter-status"
              class="bs-select"
              data-testid="filter-status"
              [ngModel]="store.filters().status"
              (ngModelChange)="onStatusFilterChange($event)"
            >
              <option [value]="allOption">All Statuses</option>
              @for (st of statuses; track st) {
                <option [value]="st">{{ st }}</option>
              }
            </select>
          </div>

          <div class="bs-field">
            <label class="bs-label" for="filter-severity">Severity</label>
            <select
              id="filter-severity"
              class="bs-select"
              data-testid="filter-severity"
              [ngModel]="store.filters().severity"
              (ngModelChange)="onSeverityFilterChange($event)"
            >
              <option [value]="allOption">All Severities</option>
              @for (sev of severities; track sev) {
                <option [value]="sev">{{ sev }}</option>
              }
            </select>
          </div>

          <div class="bs-field">
            <span class="bs-label">WASM Filter</span>
            <label class="bs-checkbox-row" for="filter-wasm-only">
              <input
                id="filter-wasm-only"
                type="checkbox"
                data-testid="filter-wasm-checkbox"
                [checked]="store.filters().wasmFilter === wasmModes.HasWasmError"
                (change)="onWasmToggle($event)"
              />
              <span>Has WASM Error</span>
            </label>
          </div>
        </div>
      </details>
    </section>

    <div tabindex="0" role="region" aria-labelledby="bug-queue-caption" class="bs-table-wrapper">
      <table class="bs-table" data-testid="bug-queue-table">
        <caption id="bug-queue-caption">
          Filtered bug captures ordered by recent activity ({{
            store.filteredBugs().length
          }}
          results)
        </caption>
        <thead>
          <tr>
            <th scope="col">Bug Report</th>
            <th scope="col">Platform</th>
            <th scope="col">Severity</th>
            <th scope="col">Status</th>
            <th scope="col">Capture Target</th>
            <th scope="col">Telemetry</th>
          </tr>
        </thead>
        <tbody>
          @for (bug of store.filteredBugs(); track bug.id) {
            <tr [attr.data-testid]="'bug-row-' + bug.id">
              <th scope="row">
                <div class="bs-stack bs-gap-xs">
                  <a
                    [routerLink]="['/', routes.Bugs, bug.id]"
                    [attr.data-testid]="'bug-link-' + bug.id"
                    class="bs-fw-600"
                  >
                    {{ bug.title }}
                  </a>
                  <div class="bs-row">
                    <span class="bs-mono bs-muted bs-text-xs">{{ bug.id }}</span>
                    @if ((bug.wasmDiagnostics?.panicCount ?? 0) > 0) {
                      <span class="bs-badge bs-badge-wasm">
                        WASM Panic ({{ bug.wasmDiagnostics?.panicCount }})
                      </span>
                    }
                    @for (tag of bug.tags.slice(0, 3); track tag) {
                      <span class="bs-badge">{{ tag }}</span>
                    }
                  </div>
                </div>
              </th>

              <td>
                <span class="bs-badge">{{ bug.platform }}</span>
              </td>

              <td>
                <select
                  class="bs-select bs-min-w-severity"
                  [attr.aria-label]="'Severity for ' + bug.title"
                  [attr.data-testid]="'quick-severity-' + bug.id"
                  [ngModel]="bug.severity"
                  (ngModelChange)="onQuickSeverity(bug.id, $event)"
                >
                  @for (sev of severities; track sev) {
                    <option [value]="sev">{{ sev }}</option>
                  }
                </select>
              </td>

              <td>
                <select
                  class="bs-select bs-min-w-status"
                  [attr.aria-label]="'Status for ' + bug.title"
                  [attr.data-testid]="'quick-status-' + bug.id"
                  [ngModel]="bug.status"
                  (ngModelChange)="onQuickStatus(bug.id, $event)"
                >
                  @for (st of statuses; track st) {
                    <option [value]="st">{{ st }}</option>
                  }
                </select>
              </td>

              <td>
                @if (bug.captureTarget; as target) {
                  <span class="bs-badge bs-badge-info">
                    {{ target.kind }} ({{ target.objects.length }})
                  </span>
                } @else {
                  <span class="bs-muted">Viewport</span>
                }
              </td>

              <td>
                <div class="bs-row">
                  <span class="bs-badge">{{ bug.artifacts.length }} artifacts</span>
                  <span class="bs-badge">{{ bug.commentCount }} notes</span>
                </div>
              </td>
            </tr>
          } @empty {
            <tr>
              <td colspan="6" class="bs-muted bs-empty-cell">
                No bug reports match the active filter criteria.
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class BugQueuePageComponent {
  readonly store = inject(AdminStore);
  readonly routes = AdminRoute;
  readonly allOption = FilterAllOption.All;
  readonly wasmModes = WasmFilterMode;
  readonly filtersExpanded = signal<boolean>(this.readDefaultFiltersExpanded());

  readonly activeFilterCount = computed<number>(() => {
    const f = this.store.filters();
    let count = 0;
    if (f.projectId) {
      count += 1;
    }
    if (f.platform !== FilterAllOption.All) {
      count += 1;
    }
    if (f.status !== FilterAllOption.All) {
      count += 1;
    }
    if (f.severity !== FilterAllOption.All) {
      count += 1;
    }
    if (f.wasmFilter === WasmFilterMode.HasWasmError) {
      count += 1;
    }
    return count;
  });

  private readDefaultFiltersExpanded(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true;
    }
    return !window.matchMedia('(max-width: 767px)').matches;
  }

  onFiltersToggle(event: Event): void {
    const details = event.currentTarget as HTMLDetailsElement | null;
    if (details) {
      this.filtersExpanded.set(details.open);
    }
  }

  readonly platforms: readonly BugPlatform[] = [
    BugPlatform.Web,
    BugPlatform.Wasm,
    BugPlatform.Windows,
    BugPlatform.Android,
    BugPlatform.Desktop,
  ];

  readonly statuses: readonly BugStatus[] = [
    BugStatus.Open,
    BugStatus.InProgress,
    BugStatus.Resolved,
    BugStatus.Closed,
    BugStatus.WontFix,
  ];

  readonly severities: readonly BugSeverity[] = [
    BugSeverity.Critical,
    BugSeverity.High,
    BugSeverity.Medium,
    BugSeverity.Low,
  ];

  onProjectChange(projectId: string): void {
    this.store.updateFilters({ projectId });
  }

  onPlatformChange(platform: BugPlatform | FilterAllOption): void {
    this.store.updateFilters({ platform });
  }

  onStatusFilterChange(status: BugStatus | FilterAllOption): void {
    this.store.updateFilters({ status });
  }

  onSeverityFilterChange(severity: BugSeverity | FilterAllOption): void {
    this.store.updateFilters({ severity });
  }

  onQueryChange(query: string): void {
    this.store.updateFilters({ query });
  }

  onWasmToggle(event: Event): void {
    const checked = (event.target as HTMLInputElement | null)?.checked ?? false;
    this.store.updateFilters({
      wasmFilter: checked ? WasmFilterMode.HasWasmError : WasmFilterMode.All,
    });
  }

  async onQuickSeverity(bugId: string, severity: BugSeverity): Promise<void> {
    await this.store.triageBug(bugId, { severity });
  }

  async onQuickStatus(bugId: string, status: BugStatus): Promise<void> {
    await this.store.triageBug(bugId, { status });
  }
}
