import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  BUG_PRIORITY_ORDER,
  BugPlatform,
  BugPriority,
  BugStatus,
  getPriorityMeta,
  PriorityShape,
  ReportSource,
  ReportType,
  resolveBugPriority,
  resolveReportSource,
  resolveReportType,
  type BugReport,
} from '@bug-smasher/shared/core';
import { AdminStore } from '../../application/admin.store';
import { AdminRoute, FilterAllOption, WasmFilterMode } from '../../domain/view-models';
import { CreateReportDialogComponent } from '../components/create-report-dialog.component';
import { PriorityBadgeComponent } from '../components/priority-badge.component';
import {
  HlmBadgeDirective,
  HlmBadgeVariant,
  HlmButtonDirective,
  HlmButtonSize,
  HlmButtonVariant,
} from '../helm';
import { hasOpenModalDialog, isEditableTarget, isPlainEscape } from '../keyboard-shortcuts';

interface ActiveFilterPill {
  key: string;
  label: string;
  value: string;
  clear: () => void;
}

@Component({
  selector: 'bs-bug-queue-page',
  imports: [
    FormsModule,
    RouterLink,
    PriorityBadgeComponent,
    CreateReportDialogComponent,
    HlmButtonDirective,
    HlmBadgeDirective,
  ],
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
        <span hlmBadge [variant]="badgeVariants.Info" data-testid="bug-count">
          {{ displayedBugs().length }} reports shown
        </span>
        <button
          hlmBtn
          type="button"
          [variant]="buttonVariants.Outline"
          [size]="buttonSizes.Sm"
          data-testid="reset-filters-btn"
          [disabled]="!hasAnyActiveFilter()"
          (click)="resetAllFilters()"
        >
          Reset Filters
        </button>
        @if (store.canCreateBugs() && store.projects().length > 0) {
          <button
            hlmBtn
            type="button"
            [size]="buttonSizes.Sm"
            data-testid="open-create-report-btn"
            (click)="openCreateReport()"
          >
            + New Report
          </button>
        }
      </div>
    </header>

    <bs-create-report-dialog #createReportDialog />

    @if (store.reportCreateNotice(); as createdNotice) {
      <section class="bs-banner" role="status" data-testid="report-created-banner">
        <span>
          Created
          {{ createdNotice.reportType === reportTypes.Feature ? 'feature request' : 'bug report' }}
          <strong>{{ createdNotice.title }}</strong> (<code>{{ createdNotice.bugId }}</code
          >)
        </span>
        <div class="bs-row">
          <a
            hlmBtn
            [variant]="buttonVariants.Outline"
            [size]="buttonSizes.Sm"
            [routerLink]="['/', routes.Bugs, createdNotice.bugId]"
            data-testid="created-report-link"
          >
            Open Report
          </a>
          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Outline"
            [size]="buttonSizes.Sm"
            (click)="store.dismissReportCreateNotice()"
          >
            Dismiss
          </button>
        </div>
      </section>
    }

    <p class="bs-sr-only" role="status" aria-live="polite" data-testid="queue-live-status">
      {{ liveStatusMessage() }}
    </p>

    <search class="bs-bq-toolbar" aria-label="Bug queue filters" data-testid="bug-filter-toolbar">
      <div class="bs-bq-search-row">
        <div class="bs-bq-search-box">
          <svg
            class="bs-bq-search-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <label class="bs-sr-only" for="filter-search">Search Bugs</label>
          <input
            #searchInput
            id="filter-search"
            type="search"
            class="bs-bq-search-input"
            data-testid="filter-search"
            autocomplete="off"
            spellcheck="false"
            placeholder="Search title, ID, tag, or URL..."
            [ngModel]="store.filters().query"
            (ngModelChange)="onQueryChange($event)"
            (keydown)="onSearchKeydown($event)"
          />
          @if (store.filters().query.length > 0) {
            <button
              type="button"
              class="bs-bq-search-clear"
              data-testid="clear-search-btn"
              aria-label="Clear search query"
              (click)="clearSearch()"
            >
              <svg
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
            </button>
          } @else {
            <kbd class="bs-kbd bs-bq-search-kbd" aria-hidden="true">/</kbd>
          }
        </div>
      </div>

      <div class="bs-bq-controls-row">
        <div class="bs-bq-chip-group" role="group" aria-label="Quick filters">
          <button
            type="button"
            class="bs-bq-chip"
            data-testid="quick-chip-all"
            [attr.aria-pressed]="!hasAnyActiveFilter()"
            (click)="resetAllFilters()"
          >
            All
          </button>
          <button
            type="button"
            class="bs-bq-chip"
            data-testid="quick-chip-open"
            [attr.aria-pressed]="isOpenChipActive()"
            (click)="toggleOpenChip()"
          >
            Open
          </button>
          <button
            type="button"
            class="bs-bq-chip"
            data-testid="quick-chip-high-priority"
            [attr.aria-pressed]="highPriorityOnly()"
            (click)="toggleHighPriorityChip()"
          >
            P1–P2
          </button>
          <button
            type="button"
            class="bs-bq-chip"
            data-testid="quick-chip-wasm"
            [attr.aria-pressed]="isWasmChipActive()"
            (click)="toggleWasmChip()"
          >
            WASM
          </button>
        </div>

        <details
          class="bs-bq-filters-details"
          [open]="filtersExpanded()"
          data-testid="filters-disclosure"
          (toggle)="onFiltersToggle($event)"
        >
          <summary class="bs-bq-filters-summary" data-testid="toggle-filters-btn">
            <svg
              class="bs-bq-summary-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
            <span>Filters</span>
            @if (activeFilterCount() > 0) {
              <span class="bs-bq-count-pill" data-testid="active-filter-count">
                {{ activeFilterCount() }}
              </span>
            }
            <svg
              class="bs-bq-chevron"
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
          </summary>

          <div class="bs-bq-dropdown-row">
            <div class="bs-bq-select-field">
              <label class="bs-bq-select-label" for="filter-project">Project</label>
              <select
                id="filter-project"
                class="bs-select bs-bq-select"
                [class.bs-bq-select-active]="store.filters().projectId !== ''"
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

            <div class="bs-bq-select-field">
              <label class="bs-bq-select-label" for="filter-type">Type</label>
              <select
                id="filter-type"
                class="bs-select bs-bq-select"
                [class.bs-bq-select-active]="store.filters().reportType !== allOption"
                data-testid="filter-type"
                [ngModel]="store.filters().reportType"
                (ngModelChange)="onReportTypeFilterChange($event)"
              >
                <option [value]="allOption">All Types</option>
                <option [value]="reportTypes.Bug">Bug Report</option>
                <option [value]="reportTypes.Feature">Feature Request</option>
              </select>
            </div>

            <div class="bs-bq-select-field">
              <label class="bs-bq-select-label" for="filter-source">Source</label>
              <select
                id="filter-source"
                class="bs-select bs-bq-select"
                [class.bs-bq-select-active]="store.filters().reportSource !== allOption"
                data-testid="filter-source"
                [ngModel]="store.filters().reportSource"
                (ngModelChange)="onReportSourceFilterChange($event)"
              >
                <option [value]="allOption">All Sources</option>
                <option [value]="reportSources.Widget">Widget</option>
                <option [value]="reportSources.AdminApp">Admin App</option>
                <option [value]="reportSources.NativeSdk">Native SDK</option>
                <option [value]="reportSources.Api">API</option>
              </select>
            </div>

            <div class="bs-bq-select-field">
              <label class="bs-bq-select-label" for="filter-platform">Platform</label>
              <select
                id="filter-platform"
                class="bs-select bs-bq-select"
                [class.bs-bq-select-active]="store.filters().platform !== allOption"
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

            <div class="bs-bq-select-field">
              <label class="bs-bq-select-label" for="filter-status">Status</label>
              <select
                id="filter-status"
                class="bs-select bs-bq-select"
                [class.bs-bq-select-active]="store.filters().status !== allOption"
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

            <div class="bs-bq-select-field">
              <label class="bs-bq-select-label" for="filter-priority">Priority</label>
              <select
                id="filter-priority"
                class="bs-select bs-bq-select"
                [class.bs-bq-select-active]="store.filters().priority !== allOption"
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
          </div>
        </details>
      </div>

      @if (activeFilterPills().length > 0) {
        <div
          class="bs-bq-active-pills"
          role="region"
          aria-label="Active filters"
          data-testid="active-filter-pills"
        >
          @for (pill of activeFilterPills(); track pill.key) {
            <span class="bs-bq-pill" [attr.data-testid]="'active-pill-' + pill.key">
              <span class="bs-bq-pill-label">{{ pill.label }}:</span>
              <span class="bs-bq-pill-value">{{ pill.value }}</span>
              <button
                type="button"
                class="bs-bq-pill-remove"
                [attr.data-testid]="'remove-filter-' + pill.key"
                [attr.aria-label]="'Remove ' + pill.label + ' filter'"
                (click)="pill.clear()"
              >
                ×
              </button>
            </span>
          }
          <button
            type="button"
            class="bs-bq-clear-all"
            data-testid="clear-all-pills-btn"
            (click)="resetAllFilters()"
          >
            Clear all
          </button>
        </div>
      }
    </search>

    <div
      id="bs-priority-legend-popover"
      popover="auto"
      role="region"
      aria-label="Priority scale guide"
      class="bs-bq-legend-popover"
      data-testid="priority-legend-popover"
      (toggle)="onPriorityLegendToggle($event)"
    >
      <div class="bs-bq-legend-header">
        <strong>Priority Scale (P1–P5)</strong>
        <button
          type="button"
          class="bs-bq-legend-close"
          popovertarget="bs-priority-legend-popover"
          popovertargetaction="hide"
          aria-label="Close priority guide"
        >
          ×
        </button>
      </div>
      <ul class="bs-bq-legend-list">
        @for (prio of priorities; track prio) {
          <li class="bs-bq-legend-item">
            <bs-priority-badge [priority]="prio" />
            <span class="bs-bq-legend-desc">{{ priorityDescription(prio) }}</span>
          </li>
        }
      </ul>
    </div>

    <div tabindex="0" role="region" aria-labelledby="bug-queue-caption" class="bs-table-wrapper">
      <table class="bs-table bs-table-bugs" data-testid="bug-queue-table">
        <caption id="bug-queue-caption">
          Filtered bug captures ordered by recent activity ({{
            displayedBugs().length
          }}
          results)
        </caption>
        <thead>
          <tr>
            <th scope="col">Bug Report</th>
            <th scope="col">Platform</th>
            <th scope="col">
              <div class="bs-bq-th-with-help">
                <span>Priority</span>
                <button
                  type="button"
                  class="bs-bq-help-trigger"
                  data-testid="priority-legend-trigger"
                  popovertarget="bs-priority-legend-popover"
                  popovertargetaction="toggle"
                  aria-label="Priority scale guide (P1 Critical through P5 Trivial)"
                  aria-controls="bs-priority-legend-popover"
                  [attr.aria-expanded]="priorityLegendOpen()"
                >
                  ?
                </button>
              </div>
            </th>
            <th scope="col">Status</th>
            <th scope="col">Telemetry</th>
          </tr>
        </thead>
        <tbody>
          @for (bug of displayedBugs(); track bug.id) {
            <tr
              class="bs-bq-row"
              [attr.data-testid]="'bug-row-' + bug.id"
              (click)="onRowClick($event, bug.id)"
              (auxclick)="onRowAuxClick($event, bug.id)"
            >
              <th scope="row">
                <div class="bs-stack bs-gap-xs">
                  <a
                    [routerLink]="['/', routes.Bugs, bug.id]"
                    [attr.data-testid]="'bug-link-' + bug.id"
                    class="bs-fw-600 bs-bug-title-link"
                  >
                    {{ bug.title }}
                  </a>
                  <div class="bs-bq-meta-row">
                    <span
                      hlmBadge
                      [variant]="
                        bugReportType(bug) === reportTypes.Feature
                          ? badgeVariants.Info
                          : badgeVariants.Destructive
                      "
                      data-testid="report-type-badge"
                    >
                      {{ bugReportType(bug) === reportTypes.Feature ? 'Feature' : 'Bug' }}
                    </span>
                    @if (bugReportSource(bug) !== reportSources.Widget) {
                      <span
                        hlmBadge
                        [variant]="badgeVariants.Outline"
                        class="bs-bq-source-subtle"
                        data-testid="report-source-badge"
                      >
                        {{ formatSourceLabel(bugReportSource(bug)) }}
                      </span>
                    }
                    <span class="bs-bq-id-group">
                      <span class="bs-mono bs-muted bs-text-xs">{{ bug.id }}</span>
                      <button
                        type="button"
                        class="bs-bq-copy-btn"
                        [class.bs-bq-copy-btn-copied]="copiedBugId() === bug.id"
                        [attr.data-testid]="'copy-bug-link-' + bug.id"
                        [attr.aria-label]="
                          copiedBugId() === bug.id
                            ? 'Copied link for ' + bug.id
                            : 'Copy link to ' + bug.id
                        "
                        [attr.title]="
                          copiedBugId() === bug.id ? 'Link copied' : 'Copy link to report'
                        "
                        (click)="copyBugLink($event, bug.id)"
                      >
                        @if (copiedBugId() === bug.id) {
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.5"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M20 6 9 17l-5-5" />
                          </svg>
                        } @else {
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                            <path
                              d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"
                            />
                          </svg>
                        }
                      </button>
                    </span>
                    @if ((bug.wasmDiagnostics?.panicCount ?? 0) > 0) {
                      <span hlmBadge [variant]="badgeVariants.Warn">
                        WASM Panic ({{ bug.wasmDiagnostics?.panicCount }})
                      </span>
                    }
                    @for (tag of bug.tags.slice(0, 3); track tag) {
                      <span hlmBadge [variant]="badgeVariants.Secondary">{{ tag }}</span>
                    }
                  </div>
                </div>
              </th>

              <td>
                <span hlmBadge [variant]="badgeVariants.Secondary">{{ bug.platform }}</span>
              </td>

              <td>
                <div
                  class="bs-bq-priority-control"
                  [attr.data-priority]="bugPriority(bug)"
                  [attr.data-testid]="'priority-control-' + bug.id"
                  [attr.title]="priorityTooltip(bug)"
                >
                  <svg
                    class="bs-bq-priority-shape"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    @switch (priorityShape(bug)) {
                      @case (shapes.Octagon) {
                        <polygon
                          points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86"
                        />
                        <path d="M12 8v4" />
                        <path d="M12 16h.01" />
                      }
                      @case (shapes.Triangle) {
                        <polygon points="12 3 22 20 2 20" />
                        <path d="M12 9v4" />
                        <path d="M12 17h.01" />
                      }
                      @case (shapes.Diamond) {
                        <polygon points="12 2 22 12 12 22 2 12" />
                        <path d="M8 12h8" />
                      }
                      @case (shapes.Circle) {
                        <circle cx="12" cy="12" r="9" />
                        <path d="m8.5 11.5 3.5 3.5 3.5-3.5" />
                      }
                      @case (shapes.Square) {
                        <rect x="4" y="4" width="16" height="16" rx="2" />
                        <path d="M12 9v6" />
                        <path d="M9 12h6" />
                      }
                    }
                  </svg>
                  <select
                    class="bs-bq-priority-select"
                    [attr.aria-label]="'Priority for ' + bug.title"
                    [attr.aria-describedby]="'priority-tip-' + bug.id"
                    [attr.data-testid]="'quick-priority-' + bug.id"
                    [ngModel]="bugPriority(bug)"
                    (ngModelChange)="onQuickPriority(bug.id, $event)"
                  >
                    @for (prio of priorities; track prio) {
                      <option [value]="prio">{{ priorityLabel(prio, bugReportType(bug)) }}</option>
                    }
                  </select>
                  <svg
                    class="bs-bq-priority-chevron"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                  <span
                    class="bs-bq-priority-tooltip"
                    role="tooltip"
                    [id]="'priority-tip-' + bug.id"
                  >
                    {{ priorityTooltip(bug) }}
                  </span>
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
                <div class="bs-row">
                  <span hlmBadge [variant]="badgeVariants.Outline"
                    >{{ bug.artifacts.length }} artifacts</span
                  >
                  <span hlmBadge [variant]="badgeVariants.Outline"
                    >{{ bug.commentCount }} notes</span
                  >
                </div>
              </td>
            </tr>
          } @empty {
            <tr>
              <td colspan="5" class="bs-muted bs-empty-cell">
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
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly searchInputRef = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly createDialogRef = viewChild<CreateReportDialogComponent>('createReportDialog');

  readonly routes = AdminRoute;
  readonly allOption = FilterAllOption.All;
  readonly wasmModes = WasmFilterMode;
  readonly reportTypes = ReportType;
  readonly reportSources = ReportSource;
  readonly shapes = PriorityShape;
  readonly buttonVariants = HlmButtonVariant;
  readonly buttonSizes = HlmButtonSize;
  readonly badgeVariants = HlmBadgeVariant;

  readonly filtersExpanded = signal<boolean>(this.readDefaultFiltersExpanded());
  readonly highPriorityOnly = signal<boolean>(false);
  readonly priorityLegendOpen = signal<boolean>(false);
  readonly copiedBugId = signal<string | null>(null);
  readonly liveStatusMessage = signal<string>('');

  private copyResetTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.copyResetTimer !== null) {
        clearTimeout(this.copyResetTimer);
      }
    });
  }

  readonly displayedBugs = computed<BugReport[]>(() => {
    const bugs = this.store.filteredBugs();
    if (!this.highPriorityOnly()) {
      return bugs;
    }
    return bugs.filter((bug) => {
      const prio = this.bugPriority(bug);
      return prio === BugPriority.P1 || prio === BugPriority.P2;
    });
  });

  readonly isOpenChipActive = computed<boolean>(
    () => this.store.filters().status === BugStatus.Open,
  );

  readonly isWasmChipActive = computed<boolean>(
    () => this.store.filters().wasmFilter === WasmFilterMode.HasWasmError,
  );

  readonly activeFilterCount = computed<number>(() => {
    const f = this.store.filters();
    let count = 0;
    if (f.projectId) {
      count += 1;
    }
    if (f.reportType !== FilterAllOption.All) {
      count += 1;
    }
    if (f.reportSource !== FilterAllOption.All) {
      count += 1;
    }
    if (f.platform !== FilterAllOption.All) {
      count += 1;
    }
    if (f.status !== FilterAllOption.All) {
      count += 1;
    }
    if (
      f.severity !== FilterAllOption.All ||
      f.priority !== FilterAllOption.All ||
      this.highPriorityOnly()
    ) {
      count += 1;
    }
    if (f.wasmFilter === WasmFilterMode.HasWasmError) {
      count += 1;
    }
    return count;
  });

  readonly hasAnyActiveFilter = computed<boolean>(
    () => this.activeFilterCount() > 0 || this.store.filters().query.trim().length > 0,
  );

  readonly activeFilterPills = computed<ActiveFilterPill[]>(() => {
    const f = this.store.filters();
    const pills: ActiveFilterPill[] = [];

    if (f.query.trim().length > 0) {
      pills.push({
        key: 'query',
        label: 'Search',
        value: `"${f.query.trim()}"`,
        clear: () => this.onQueryChange(''),
      });
    }
    if (f.projectId) {
      const projectName =
        this.store.projects().find((p) => p.id === f.projectId)?.name ?? f.projectId;
      pills.push({
        key: 'project',
        label: 'Project',
        value: projectName,
        clear: () => this.onProjectChange(''),
      });
    }
    if (f.reportType !== FilterAllOption.All) {
      pills.push({
        key: 'type',
        label: 'Type',
        value: f.reportType === ReportType.Feature ? 'Feature Request' : 'Bug Report',
        clear: () => this.onReportTypeFilterChange(FilterAllOption.All),
      });
    }
    if (f.reportSource !== FilterAllOption.All) {
      pills.push({
        key: 'source',
        label: 'Source',
        value: this.formatSourceLabel(f.reportSource),
        clear: () => this.onReportSourceFilterChange(FilterAllOption.All),
      });
    }
    if (f.platform !== FilterAllOption.All) {
      pills.push({
        key: 'platform',
        label: 'Platform',
        value: f.platform,
        clear: () => this.onPlatformChange(FilterAllOption.All),
      });
    }
    if (f.status !== FilterAllOption.All) {
      pills.push({
        key: 'status',
        label: 'Status',
        value: f.status,
        clear: () => this.onStatusFilterChange(FilterAllOption.All),
      });
    }
    if (this.highPriorityOnly()) {
      pills.push({
        key: 'high-priority',
        label: 'Priority',
        value: 'P1–P2',
        clear: () => this.highPriorityOnly.set(false),
      });
    } else if (f.priority !== FilterAllOption.All) {
      pills.push({
        key: 'priority',
        label: 'Priority',
        value: this.priorityLabel(f.priority),
        clear: () => this.onPriorityFilterChange(FilterAllOption.All),
      });
    }
    if (f.wasmFilter === WasmFilterMode.HasWasmError) {
      pills.push({
        key: 'wasm',
        label: 'WASM',
        value: 'Has Error',
        clear: () => this.store.updateFilters({ wasmFilter: WasmFilterMode.All }),
      });
    }

    return pills;
  });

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

  openCreateReport(): void {
    this.createDialogRef()?.open(this.store.filters().projectId || undefined);
  }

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

  clearSearch(): void {
    this.onQueryChange('');
    this.searchInputRef()?.nativeElement.focus();
  }

  resetAllFilters(): void {
    this.highPriorityOnly.set(false);
    this.store.resetFilters();
  }

  toggleOpenChip(): void {
    const next = this.isOpenChipActive() ? FilterAllOption.All : BugStatus.Open;
    this.store.updateFilters({ status: next });
  }

  toggleHighPriorityChip(): void {
    const next = !this.highPriorityOnly();
    this.highPriorityOnly.set(next);
    if (next && this.store.filters().priority !== FilterAllOption.All) {
      this.store.updateFilters({ priority: FilterAllOption.All });
    }
  }

  toggleWasmChip(): void {
    const next = this.isWasmChipActive() ? WasmFilterMode.All : WasmFilterMode.HasWasmError;
    this.store.updateFilters({ wasmFilter: next });
  }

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

  onPriorityLegendToggle(event: Event): void {
    const toggleEvent = event as Event & { newState?: string };
    if (toggleEvent.newState === 'open' || toggleEvent.newState === 'closed') {
      this.priorityLegendOpen.set(toggleEvent.newState === 'open');
    } else {
      const el = event.currentTarget as HTMLElement | null;
      this.priorityLegendOpen.set(Boolean(el?.matches(':popover-open')));
    }
  }

  bugPriority(bug: BugReport): BugPriority {
    return resolveBugPriority(bug.priority, bug.severity);
  }

  priorityShape(bug: BugReport): PriorityShape {
    return getPriorityMeta(this.bugPriority(bug), this.bugReportType(bug)).shape;
  }

  priorityTooltip(bug: BugReport): string {
    const meta = getPriorityMeta(this.bugPriority(bug), this.bugReportType(bug));
    return `${meta.code} ${meta.label} — ${meta.description}`;
  }

  bugReportType(bug: BugReport): ReportType {
    return resolveReportType(bug.reportType);
  }

  bugReportSource(bug: BugReport): ReportSource {
    return resolveReportSource(bug.reportSource);
  }

  formatSourceLabel(source: ReportSource): string {
    switch (source) {
      case ReportSource.AdminApp:
        return 'Admin App';
      case ReportSource.NativeSdk:
        return 'Native SDK';
      case ReportSource.Api:
        return 'API';
      case ReportSource.Widget:
      default:
        return 'Widget';
    }
  }

  priorityLabel(prio: BugPriority, reportType: ReportType = ReportType.Bug): string {
    const meta = getPriorityMeta(prio, reportType);
    return `${meta.code} · ${meta.label}`;
  }

  priorityDescription(prio: BugPriority, reportType: ReportType = ReportType.Bug): string {
    return getPriorityMeta(prio, reportType).description;
  }

  onProjectChange(projectId: string): void {
    this.store.updateFilters({ projectId });
  }

  onReportTypeFilterChange(reportType: ReportType | FilterAllOption): void {
    this.store.updateFilters({ reportType });
  }

  onReportSourceFilterChange(reportSource: ReportSource | FilterAllOption): void {
    this.store.updateFilters({ reportSource });
  }

  onPlatformChange(platform: BugPlatform | FilterAllOption): void {
    this.store.updateFilters({ platform });
  }

  onStatusFilterChange(status: BugStatus | FilterAllOption): void {
    this.store.updateFilters({ status });
  }

  onPriorityFilterChange(priority: BugPriority | FilterAllOption): void {
    if (priority !== FilterAllOption.All) {
      this.highPriorityOnly.set(false);
    }
    this.store.updateFilters({ priority });
  }

  onQueryChange(query: string): void {
    this.store.updateFilters({ query });
  }

  async copyBugLink(event: MouseEvent, bugId: string): Promise<void> {
    event.stopPropagation();
    const origin =
      typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    const url = `${origin}/${AdminRoute.Bugs}/${bugId}`;
    try {
      await navigator.clipboard.writeText(url);
      this.copiedBugId.set(bugId);
      this.liveStatusMessage.set(`Copied link for ${bugId}`);
      if (this.copyResetTimer !== null) {
        clearTimeout(this.copyResetTimer);
      }
      this.copyResetTimer = setTimeout(() => {
        if (this.copiedBugId() === bugId) {
          this.copiedBugId.set(null);
        }
        this.copyResetTimer = null;
      }, 1800);
    } catch {
      this.liveStatusMessage.set(`Failed to copy link for ${bugId}`);
    }
  }

  onRowClick(event: MouseEvent, bugId: string): void {
    if (this.isInteractiveRowTarget(event.target)) {
      return;
    }
    if (
      typeof window !== 'undefined' &&
      (window.getSelection()?.toString().trim().length ?? 0) > 0
    ) {
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      this.openBugInNewTab(bugId);
      return;
    }
    void this.router.navigate(['/', AdminRoute.Bugs, bugId]);
  }

  onRowAuxClick(event: MouseEvent, bugId: string): void {
    if (event.button !== 1 || this.isInteractiveRowTarget(event.target)) {
      return;
    }
    event.preventDefault();
    this.openBugInNewTab(bugId);
  }

  private openBugInNewTab(bugId: string): void {
    if (typeof window === 'undefined') {
      return;
    }
    const url = `${window.location.origin}/${AdminRoute.Bugs}/${bugId}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  private isInteractiveRowTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) {
      return false;
    }
    return (
      target.closest('a, button, select, input, textarea, label, [role="button"], [popover]') !==
      null
    );
  }

  async onQuickPriority(bugId: string, priority: BugPriority): Promise<void> {
    await this.store.triageBug(bugId, { priority });
  }

  async onQuickStatus(bugId: string, status: BugStatus): Promise<void> {
    await this.store.triageBug(bugId, { status });
  }
}
