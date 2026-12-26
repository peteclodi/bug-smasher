import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  BUG_PRIORITY_META,
  BUG_PRIORITY_ORDER,
  BugPlatform,
  BugPriority,
  BugStatus,
  resolveBugPriority,
  type BugReport,
} from '@bug-smasher/shared';
import { AdminStore } from '../../application/admin.store';
import { AdminRoute, FilterAllOption, WasmFilterMode } from '../../domain/view-models';
import { PriorityBadgeComponent } from '../components/priority-badge.component';
import { hasOpenModalDialog, isEditableTarget, isPlainEscape } from '../keyboard-shortcuts';

@Component({
  selector: 'bs-bug-queue-page',
  imports: [FormsModule, RouterLink, PriorityBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'onDocumentKeydown($event)',
  },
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

    <search class="bs-card bs-stack" aria-label="Bug queue filters">
      <div class="bs-field">
        <label class="bs-label" for="filter-search">Search Bugs</label>
        <input
          #searchInput
          id="filter-search"
          type="search"
          class="bs-input"
          data-testid="filter-search"
          autocomplete="off"
          spellcheck="false"
          placeholder="Title, ID, tag, URL... (Press / to search, Esc to clear)"
          [ngModel]="store.filters().query"
          (ngModelChange)="onQueryChange($event)"
          (keydown)="onSearchKeydown($event)"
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
            <label class="bs-label" for="filter-priority">Priority (P1–P5)</label>
            <select
              id="filter-priority"
              class="bs-select"
              data-testid="filter-priority"
              [ngModel]="store.filters().priority"
              (ngModelChange)="onPriorityFilterChange($event)"
            >
              <option [value]="allOption">All Priorities</option>
              @for (prio of priorities; track prio) {
                <option [value]="prio">
                  {{ priorityLabel(prio) }}
                </option>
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

      <details class="bs-filter-disclosure" data-testid="priority-guide-disclosure">
        <summary class="bs-filter-summary">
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
          <span>Priority Guide (P1 Critical – P5 Trivial)</span>
        </summary>
        <div class="bs-priority-guide-grid">
          @for (prio of priorities; track prio) {
            <div class="bs-priority-guide-item">
              <bs-priority-badge [priority]="prio" />
              <span class="bs-text-xs bs-muted">{{ priorityDescription(prio) }}</span>
            </div>
          }
        </div>
      </details>
    </search>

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
            <th scope="col">Priority</th>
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
                    class="bs-fw-600 bs-bug-title-link"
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
                <div class="bs-stack bs-gap-xs">
                  <bs-priority-badge [priority]="bugPriority(bug)" />
                  <select
                    class="bs-select bs-min-w-severity"
                    [attr.aria-label]="'Priority for ' + bug.title"
                    [attr.data-testid]="'quick-priority-' + bug.id"
                    [ngModel]="bugPriority(bug)"
                    (ngModelChange)="onQuickPriority(bug.id, $event)"
                  >
                    @for (prio of priorities; track prio) {
                      <option [value]="prio">{{ priorityLabel(prio) }}</option>
                    }
                  </select>
                </div>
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
  private readonly searchInputRef = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  readonly routes = AdminRoute;
  readonly allOption = FilterAllOption.All;
  readonly wasmModes = WasmFilterMode;
  readonly filtersExpanded = signal<boolean>(this.readDefaultFiltersExpanded());

  onDocumentKeydown(event: KeyboardEvent): void {
    if (
      event.key === '/' &&
      !event.isComposing &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !isEditableTarget(event.target) &&
      !hasOpenModalDialog()
    ) {
      event.preventDefault();
      this.searchInputRef()?.nativeElement.focus();
    }
  }

  onSearchKeydown(event: KeyboardEvent): void {
    if (!isPlainEscape(event)) {
      return;
    }
    if (this.store.filters().query.length > 0) {
      event.preventDefault();
      this.onQueryChange('');
    } else {
      (event.target as HTMLInputElement | null)?.blur();
    }
  }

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
    if (f.severity !== FilterAllOption.All || f.priority !== FilterAllOption.All) {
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

  readonly priorities: readonly BugPriority[] = BUG_PRIORITY_ORDER;

  bugPriority(bug: BugReport): BugPriority {
    return resolveBugPriority(bug.priority, bug.severity);
  }

  priorityLabel(prio: BugPriority): string {
    const meta = BUG_PRIORITY_META[prio];
    return `${meta.code} · ${meta.label}`;
  }

  priorityDescription(prio: BugPriority): string {
    return BUG_PRIORITY_META[prio].description;
  }

  onProjectChange(projectId: string): void {
    this.store.updateFilters({ projectId });
  }

  onPlatformChange(platform: BugPlatform | FilterAllOption): void {
    this.store.updateFilters({ platform });
  }

  onStatusFilterChange(status: BugStatus | FilterAllOption): void {
    this.store.updateFilters({ status });
  }

  onPriorityFilterChange(priority: BugPriority | FilterAllOption): void {
    this.store.updateFilters({ priority });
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

  async onQuickPriority(bugId: string, priority: BugPriority): Promise<void> {
    await this.store.triageBug(bugId, { priority });
  }

  async onQuickStatus(bugId: string, status: BugStatus): Promise<void> {
    await this.store.triageBug(bugId, { status });
  }
}
