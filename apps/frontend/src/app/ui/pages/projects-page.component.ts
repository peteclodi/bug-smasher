import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BugPlatform, type Project, WidgetCorner, WidgetTheme } from '@bug-smasher/shared/core';
import { AdminStore } from '../../application/admin.store';
import { SnippetPlatform } from '../../domain/view-models';
import {
  HlmBadgeDirective,
  HlmBadgeVariant,
  HlmButtonDirective,
  HlmButtonSize,
  HlmButtonVariant,
} from '../helm';
import { isModEnter, isPlainEnter, isPlainEscape } from '../keyboard-shortcuts';

export enum ProjectsPageTab {
  Credentials = 'credentials',
  Configurator = 'configurator',
  Snippets = 'snippets',
}

interface ParsedOriginEntry {
  readonly raw: string;
  readonly protocol: string;
  readonly host: string;
  readonly port: string;
  readonly isSecure: boolean;
}

interface OriginGroup {
  readonly host: string;
  readonly items: readonly ParsedOriginEntry[];
}

function parseOriginEntry(raw: string): ParsedOriginEntry {
  try {
    const parsed = new URL(raw);
    const protocol = parsed.protocol.replace(/:$/, '').toLowerCase();
    return {
      raw,
      protocol,
      host: parsed.hostname.toLowerCase(),
      port: parsed.port,
      isSecure: protocol === 'https',
    };
  } catch {
    return {
      raw,
      protocol: 'other',
      host: 'custom',
      port: '',
      isSecure: false,
    };
  }
}

function compareOriginEntries(a: ParsedOriginEntry, b: ParsedOriginEntry): number {
  if (a.isSecure !== b.isSecure) {
    return a.isSecure ? -1 : 1;
  }
  const portA = Number.parseInt(a.port, 10);
  const portB = Number.parseInt(b.port, 10);
  if (Number.isFinite(portA) && Number.isFinite(portB) && portA !== portB) {
    return portA - portB;
  }
  return a.raw.localeCompare(b.raw);
}

const MAX_PROJECT_TARGETS = 20;
const MAX_TARGET_LENGTH = 64;

@Component({
  selector: 'bs-projects-page',
  imports: [FormsModule, HlmButtonDirective, HlmBadgeDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'bs-page-stack',
  },
  template: `
    <header class="bs-page-header">
      <div class="bs-page-heading-group">
        <h1 class="bs-page-title">Projects &amp; Live Widget Generator</h1>
        <p class="bs-page-subtitle">
          Manage project ingest keys, CORS origin allowlists, report targets, and auto-updating SDK
          snippets.
        </p>
      </div>
      @if (store.canWriteProjects()) {
        <button
          hlmBtn
          type="button"
          data-testid="open-create-project-btn"
          (click)="openCreateDialog(createDialog)"
        >
          + Create Project
        </button>
      }
    </header>

    <!-- Native Modal Dialog (Modern Web Guidance) -->
    <dialog
      #createDialog
      class="bs-dialog"
      closedby="any"
      aria-labelledby="create-project-title"
      (click)="onDialogBackdropClick($event, createDialog)"
    >
      <h2 id="create-project-title" class="bs-page-title bs-title-md">
        Create Bug Smasher Project
      </h2>
      <p class="bs-page-subtitle bs-mb-md">
        Provisions an isolated project namespace and a SHA-256 hashed ingest API key.
      </p>

      <form
        class="bs-stack"
        (ngSubmit)="submitCreateProject(createDialog)"
        (keydown)="onCreateFormKeydown($event, createDialog)"
      >
        <div class="bs-field">
          <label class="bs-label" for="new-proj-name">Project Name</label>
          <input
            id="new-proj-name"
            name="projectName"
            type="text"
            required
            autofocus
            class="bs-input"
            data-testid="new-project-name"
            [ngModel]="newProjectName()"
            (ngModelChange)="onNewProjectNameChange($event)"
          />
        </div>

        <div class="bs-field">
          <label class="bs-label" for="new-proj-slug">Project Slug</label>
          <input
            id="new-proj-slug"
            name="projectSlug"
            type="text"
            required
            autocomplete="off"
            spellcheck="false"
            class="bs-input bs-mono"
            data-testid="new-project-slug"
            [ngModel]="newProjectSlug()"
            (ngModelChange)="newProjectSlug.set($event)"
          />
        </div>

        <div class="bs-field">
          <label class="bs-label" for="new-proj-platform">Primary Target Platform</label>
          <select
            id="new-proj-platform"
            name="projectPlatform"
            class="bs-select"
            [ngModel]="newProjectPlatform()"
            (ngModelChange)="newProjectPlatform.set($event)"
          >
            @for (plat of platforms; track plat) {
              <option [value]="plat">{{ plat }}</option>
            }
          </select>
        </div>

        <div class="bs-field">
          <label class="bs-label" for="new-proj-origin">Initial Allowed Origin</label>
          <input
            id="new-proj-origin"
            name="projectOrigin"
            type="url"
            autocomplete="off"
            spellcheck="false"
            class="bs-input bs-mono"
            [ngModel]="newProjectOrigin()"
            (ngModelChange)="newProjectOrigin.set($event)"
          />
        </div>

        <div class="bs-row bs-justify-end bs-mt-sm">
          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Outline"
            (click)="closeCreateDialog(createDialog)"
          >
            Cancel
          </button>
          <button
            hlmBtn
            type="submit"
            data-testid="confirm-create-project-btn"
            [disabled]="!newProjectName().trim() || !newProjectSlug().trim()"
          >
            Provision Project
          </button>
        </div>
      </form>
    </dialog>

    <!-- Project Selector Row -->
    <section class="bs-project-selector" aria-label="Registered projects">
      @for (proj of store.projects(); track proj.id) {
        <button
          hlmBtn
          type="button"
          class="bs-project-selector-btn"
          [variant]="
            store.activeProject()?.id === proj.id ? buttonVariants.Default : buttonVariants.Outline
          "
          [attr.aria-pressed]="store.activeProject()?.id === proj.id"
          [attr.data-testid]="'select-project-' + proj.id"
          (click)="store.selectActiveProject(proj.id)"
        >
          <span>{{ proj.name }}</span>
          <span
            hlmBadge
            [variant]="
              store.activeProject()?.id === proj.id
                ? badgeVariants.Secondary
                : badgeVariants.Outline
            "
          >
            {{ proj.platform }}
          </span>
        </button>
      }
    </section>

    @if (store.oneTimeIngestSecret(); as secretKey) {
      <section class="bs-banner" role="status" data-testid="one-time-ingest-banner">
        <div class="bs-stack bs-gap-2xs">
          <strong>One-Time Ingest API Key Generated (copy now — never shown again):</strong>
          <code data-testid="one-time-ingest-secret">{{ secretKey }}</code>
        </div>
        <div class="bs-row">
          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Outline"
            [size]="buttonSizes.Sm"
            (click)="copyToClipboard(secretKey, 'Ingest key copied to clipboard.')"
          >
            Copy Key
          </button>
          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Outline"
            [size]="buttonSizes.Sm"
            (click)="store.dismissOneTimeIngestSecret()"
          >
            Dismiss
          </button>
        </div>
      </section>
    }

    @if (copyNotice() || store.projectSaveNotice(); as notice) {
      <div class="bs-banner" role="status" data-testid="projects-status-banner">
        <span>{{ notice }}</span>
      </div>
    }

    @if (store.activeProject(); as activeProj) {
      <div class="bs-tabbed-shell">
        <div
          role="tablist"
          aria-label="Project configuration sections"
          class="bs-tablist bs-page-tablist"
          data-testid="projects-tablist"
          (keydown)="onPageTabKeydown($event)"
        >
          @for (tab of pageTabs; track tab.id) {
            <button
              type="button"
              role="tab"
              class="bs-tab bs-page-tab"
              [id]="'projects-tab-' + tab.id"
              [attr.aria-selected]="activeTab() === tab.id"
              [attr.tabindex]="activeTab() === tab.id ? 0 : -1"
              [attr.data-testid]="'projects-tab-' + tab.id"
              (click)="onSelectPageTab(tab.id, $event)"
            >
              <span>{{ tab.label }}</span>
            </button>
          }
        </div>

        <div
          role="tabpanel"
          [attr.aria-labelledby]="'projects-tab-' + activeTab()"
          class="bs-tabpanel-body bs-page-tabpanel"
          data-testid="projects-tabpanel"
        >
          @switch (activeTab()) {
            @case (projectTabs.Credentials) {
              <div class="bs-grid-2">
                <!-- Ingest Key & Allowed Origins Card -->
                <section class="bs-card bs-stack" aria-labelledby="project-security-heading">
                  <div class="bs-card-header bs-mb-0">
                    <div>
                      <h2 id="project-security-heading" class="bs-card-title">
                        Ingest Credentials &amp; Allowed Origins
                      </h2>
                      <p class="bs-page-subtitle bs-text-xs">
                        Write-only ingest key prefix and CORS origins allowed to submit captures.
                      </p>
                    </div>
                    <span hlmBadge [variant]="badgeVariants.Secondary" class="bs-mono">{{
                      activeProj.id
                    }}</span>
                  </div>

                  <div class="bs-log-item bs-row-between">
                    <div class="bs-stack bs-gap-2xs">
                      <span class="bs-label">Active Ingest Key Prefix</span>
                      <code data-testid="active-ingest-prefix"
                        >{{ activeProj.ingestKeyPrefix }}******</code
                      >
                    </div>
                    @if (store.canWriteProjects()) {
                      <button
                        hlmBtn
                        type="button"
                        [variant]="buttonVariants.Destructive"
                        [size]="buttonSizes.Sm"
                        data-testid="rotate-ingest-key-btn"
                        (click)="store.rotateActiveProjectIngestKey()"
                      >
                        Rotate Ingest Key
                      </button>
                    }
                  </div>

                  <div class="bs-stack bs-gap-sm">
                    <div class="bs-row-between">
                      <span class="bs-label">CORS Allowed Origins (Ingest Allowlist)</span>
                      <span
                        hlmBadge
                        [variant]="badgeVariants.Secondary"
                        data-testid="origins-count-badge"
                      >
                        @if (originFilter().trim().length > 0) {
                          {{ filteredOriginCount() }} /
                          {{ store.draftWidgetConfig().allowedOrigins.length }}
                        } @else {
                          {{ store.draftWidgetConfig().allowedOrigins.length }}
                          {{
                            store.draftWidgetConfig().allowedOrigins.length === 1
                              ? 'origin'
                              : 'origins'
                          }}
                        }
                      </span>
                    </div>

                    @if (store.draftWidgetConfig().allowedOrigins.length > 0) {
                      <div class="bs-origins-toolbar">
                        <input
                          type="search"
                          class="bs-input bs-origins-filter"
                          aria-label="Filter allowed origins"
                          placeholder="Filter by host, port, or protocol..."
                          autocomplete="off"
                          spellcheck="false"
                          data-testid="filter-origins-input"
                          [ngModel]="originFilter()"
                          (ngModelChange)="originFilter.set($event)"
                        />
                        @if (originFilter().trim().length > 0) {
                          <button
                            hlmBtn
                            type="button"
                            [variant]="buttonVariants.Outline"
                            [size]="buttonSizes.Sm"
                            data-testid="clear-origin-filter-btn"
                            (click)="originFilter.set('')"
                          >
                            Clear
                          </button>
                        }
                      </div>
                    }

                    <div
                      class="bs-origins-panel"
                      role="region"
                      aria-label="Allowed origins grouped by host"
                      data-testid="allowed-origins-list"
                    >
                      @for (group of groupedAllowedOrigins(); track group.host) {
                        <section
                          class="bs-origin-group"
                          [attr.data-testid]="'origin-group-' + group.host"
                        >
                          <div class="bs-origin-group-header">
                            <span class="bs-origin-group-host bs-mono">{{ group.host }}</span>
                            <span hlmBadge [variant]="badgeVariants.Secondary">{{
                              group.items.length
                            }}</span>
                          </div>
                          <ul class="bs-origin-rows">
                            @for (item of group.items; track item.raw) {
                              <li class="bs-origin-row" data-testid="allowed-origin-row">
                                <span
                                  hlmBadge
                                  [variant]="
                                    item.isSecure ? badgeVariants.Success : badgeVariants.Info
                                  "
                                  class="bs-origin-proto"
                                >
                                  {{ item.protocol }}
                                </span>
                                <code class="bs-origin-url bs-mono" [attr.title]="item.raw">{{
                                  item.raw
                                }}</code>
                                <div class="bs-origin-actions">
                                  <button
                                    type="button"
                                    class="bs-origin-action-btn"
                                    [attr.aria-label]="'Copy origin ' + item.raw"
                                    [attr.title]="'Copy ' + item.raw"
                                    (click)="
                                      copyToClipboard(
                                        item.raw,
                                        'Copied origin ' + item.raw + ' to clipboard.'
                                      )
                                    "
                                  >
                                    Copy
                                  </button>
                                  @if (store.canWriteProjects()) {
                                    <button
                                      type="button"
                                      class="bs-origin-action-btn bs-origin-action-danger"
                                      [attr.aria-label]="'Remove origin ' + item.raw"
                                      [attr.title]="'Remove ' + item.raw"
                                      (click)="store.removeDraftAllowedOrigin(item.raw)"
                                    >
                                      Remove
                                    </button>
                                  }
                                </div>
                              </li>
                            }
                          </ul>
                        </section>
                      } @empty {
                        <div class="bs-origins-empty" data-testid="allowed-origins-empty">
                          @if (store.draftWidgetConfig().allowedOrigins.length > 0) {
                            <p class="bs-muted bs-m-0 bs-text-xs">
                              No origins match &ldquo;{{ originFilter().trim() }}&rdquo;.
                            </p>
                          } @else {
                            <p class="bs-muted bs-m-0 bs-text-xs">
                              No origins allowlisted yet. Add each host origin where the widget
                              runs.
                            </p>
                          }
                        </div>
                      }
                    </div>

                    @if (store.canWriteProjects()) {
                      <div class="bs-inline-add-row">
                        <input
                          type="url"
                          class="bs-input bs-mono bs-flex-1"
                          aria-label="New allowed origin URL"
                          placeholder="https://app.example.com"
                          autocomplete="off"
                          spellcheck="false"
                          data-testid="new-origin-input"
                          [ngModel]="draftOrigin()"
                          (ngModelChange)="draftOrigin.set($event)"
                          (keydown)="onOriginInputKeydown($event)"
                        />
                        <button
                          hlmBtn
                          type="button"
                          [variant]="buttonVariants.Outline"
                          data-testid="add-origin-btn"
                          (click)="onAddOrigin()"
                        >
                          Add Origin
                        </button>
                      </div>

                      <div class="bs-row bs-justify-end">
                        <button
                          hlmBtn
                          type="button"
                          [size]="buttonSizes.Sm"
                          data-testid="save-origins-btn"
                          (click)="store.saveDraftWidgetConfig()"
                        >
                          Save Allowed Origins
                        </button>
                      </div>
                    }
                  </div>
                </section>

                <!-- Project Report Targets Chip Editor (Phase 1 -> Phase 4 wiring) -->
                <section
                  class="bs-card bs-stack"
                  aria-labelledby="project-targets-heading"
                  data-testid="project-targets-card"
                >
                  <div class="bs-card-header bs-mb-0">
                    <div>
                      <h2 id="project-targets-heading" class="bs-card-title">
                        Report Targets &amp; Components
                      </h2>
                      <p class="bs-page-subtitle bs-text-xs">
                        Populates the Target dropdown in + New Report when this project is selected.
                      </p>
                    </div>
                    <span
                      hlmBadge
                      [variant]="badgeVariants.Secondary"
                      data-testid="project-targets-count"
                    >
                      {{ draftTargets().length }} / {{ maxProjectTargets }}
                    </span>
                  </div>

                  <div class="bs-chip-cloud" data-testid="project-targets-list">
                    @for (target of draftTargets(); track target; let idx = $index) {
                      <span class="bs-origin-chip bs-target-chip" data-testid="project-target-chip">
                        <span>{{ target }}</span>
                        @if (store.canWriteProjects()) {
                          <button
                            type="button"
                            class="bs-chip-dismiss"
                            [attr.aria-label]="'Remove target ' + target"
                            [attr.data-testid]="'remove-target-' + idx"
                            (click)="onRemoveTarget(target)"
                          >
                            &times;
                          </button>
                        }
                      </span>
                    } @empty {
                      <p class="bs-muted bs-m-0 bs-text-xs" data-testid="project-targets-empty">
                        No targets configured. The Target selector is hidden in + New Report until
                        you add at least one target.
                      </p>
                    }
                  </div>

                  @if (targetValidationError(); as err) {
                    <div
                      class="bs-banner bs-banner-danger bs-text-xs"
                      role="alert"
                      data-testid="target-validation-error"
                    >
                      <span>{{ err }}</span>
                    </div>
                  }

                  @if (store.canWriteProjects()) {
                    <div class="bs-inline-add-row">
                      <input
                        type="text"
                        class="bs-input bs-flex-1"
                        aria-label="New report target name"
                        placeholder="e.g. Bug Smasher Widget, Backend API"
                        autocomplete="off"
                        [attr.maxlength]="maxTargetLength"
                        data-testid="new-target-input"
                        [ngModel]="draftTargetInput()"
                        (ngModelChange)="onDraftTargetInputChange($event)"
                        (keydown)="onTargetInputKeydown($event)"
                      />
                      <button
                        hlmBtn
                        type="button"
                        [variant]="buttonVariants.Outline"
                        data-testid="add-target-btn"
                        [disabled]="draftTargets().length >= maxProjectTargets"
                        (click)="onAddTarget()"
                      >
                        Add Target
                      </button>
                    </div>

                    <div class="bs-row-between bs-mt-xs">
                      <span class="bs-muted bs-text-xs">
                        Press <kbd class="bs-kbd">Enter</kbd> to add, then save to persist.
                      </span>
                      <button
                        hlmBtn
                        type="button"
                        [size]="buttonSizes.Sm"
                        data-testid="save-targets-btn"
                        [disabled]="targetsBusy() || !targetsDirty()"
                        (click)="saveProjectTargets(activeProj.id)"
                      >
                        {{ targetsBusy() ? 'Saving...' : 'Save Targets' }}
                      </button>
                    </div>
                  }
                </section>
              </div>
            }

            @case (projectTabs.Configurator) {
              <!-- Widget Live Configurator & Preview -->
              <section
                class="bs-card bs-stack"
                aria-labelledby="widget-config-heading"
                (keydown)="onWidgetConfigKeydown($event)"
              >
                <div class="bs-card-header bs-mb-0">
                  <div>
                    <h2 id="widget-config-heading" class="bs-card-title">
                      Live Capture Widget Configurator
                    </h2>
                    <p class="bs-page-subtitle bs-text-xs">
                      Tune launcher placement, color theme, hotkey, and telemetry collectors.
                    </p>
                  </div>
                  @if (store.canWriteProjects()) {
                    <div class="bs-row">
                      <span class="bs-kbd-hint"><kbd class="bs-kbd">Ctrl+Enter</kbd></span>
                      <button
                        hlmBtn
                        type="button"
                        [size]="buttonSizes.Sm"
                        data-testid="save-widget-config-btn"
                        (click)="store.saveDraftWidgetConfig()"
                      >
                        Save Config
                      </button>
                    </div>
                  }
                </div>

                <div class="bs-configurator-split">
                  <div class="bs-stack">
                    <div class="bs-grid-3">
                      <div class="bs-field">
                        <label class="bs-label" for="cfg-corner">Corner</label>
                        <select
                          id="cfg-corner"
                          class="bs-select"
                          data-testid="widget-corner-select"
                          [ngModel]="store.draftWidgetConfig().corner"
                          (ngModelChange)="onCornerChange($event)"
                        >
                          @for (c of corners; track c) {
                            <option [value]="c">{{ c }}</option>
                          }
                        </select>
                      </div>

                      <div class="bs-field">
                        <label class="bs-label" for="cfg-theme">Theme</label>
                        <select
                          id="cfg-theme"
                          class="bs-select"
                          data-testid="widget-theme-select"
                          [ngModel]="store.draftWidgetConfig().theme"
                          (ngModelChange)="onThemeChange($event)"
                        >
                          @for (t of themes; track t) {
                            <option [value]="t">{{ t }}</option>
                          }
                        </select>
                      </div>

                      <div class="bs-field">
                        <label class="bs-label" for="cfg-hotkey">Trigger Hotkey</label>
                        <input
                          id="cfg-hotkey"
                          type="text"
                          autocomplete="off"
                          spellcheck="false"
                          class="bs-input bs-mono"
                          data-testid="widget-hotkey-input"
                          [ngModel]="store.draftWidgetConfig().hotkey"
                          (ngModelChange)="onHotkeyChange($event)"
                        />
                      </div>
                    </div>

                    <fieldset class="bs-fieldset bs-subpanel">
                      <legend class="bs-label">Telemetry Collectors</legend>
                      <div class="bs-row bs-gap-xl">
                        <label class="bs-checkbox-row" for="cfg-console">
                          <input
                            id="cfg-console"
                            type="checkbox"
                            data-testid="toggle-capture-console"
                            [checked]="store.draftWidgetConfig().captureConsole"
                            (change)="onCheckboxChange('captureConsole', $event)"
                          />
                          <span>Capture Console</span>
                        </label>

                        <label class="bs-checkbox-row" for="cfg-network">
                          <input
                            id="cfg-network"
                            type="checkbox"
                            data-testid="toggle-capture-network"
                            [checked]="store.draftWidgetConfig().captureNetwork"
                            (change)="onCheckboxChange('captureNetwork', $event)"
                          />
                          <span>Capture Network</span>
                        </label>

                        <label class="bs-checkbox-row" for="cfg-wasm">
                          <input
                            id="cfg-wasm"
                            type="checkbox"
                            data-testid="toggle-capture-wasm"
                            [checked]="store.draftWidgetConfig().captureWasm"
                            (change)="onCheckboxChange('captureWasm', $event)"
                          />
                          <span>Capture WASM</span>
                        </label>
                      </div>
                    </fieldset>
                  </div>

                  <!-- Live Simulated Preview Viewport -->
                  <div
                    class="bs-widget-preview-viewport bs-widget-preview-tall"
                    [class.bs-preview-light]="
                      store.draftWidgetConfig().theme === widgetThemes.Light
                    "
                    data-testid="widget-live-preview"
                  >
                    <div class="bs-text-center">
                      <div class="bs-fw-600 bs-text-sm">{{ activeProj.name }} Preview</div>
                      <div class="bs-muted bs-text-xs">
                        Hotkey: <code>{{ store.draftWidgetConfig().hotkey }}</code> &bull;
                        Collectors: {{ activeCollectorsLabel() }}
                      </div>
                    </div>

                    <div
                      class="bs-widget-pill"
                      [class]="
                        'bs-widget-pill bs-corner-' +
                        store.draftWidgetConfig().corner +
                        (store.draftWidgetConfig().theme === widgetThemes.Light
                          ? ' bs-pill-light'
                          : '')
                      "
                      data-testid="widget-preview-pill"
                    >
                      <span>Report Bug</span>
                      <span class="bs-mono bs-pill-hotkey">
                        {{ store.draftWidgetConfig().hotkey }}
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            }

            @case (projectTabs.Snippets) {
              <div class="bs-stack">
                <!-- Hosted Auto-Updating ESM Widget Bundle Banner -->
                <section
                  class="bs-card bs-row-between"
                  aria-labelledby="hosted-bundle-heading"
                  data-testid="hosted-sdk-bundle-card"
                >
                  <div class="bs-stack bs-gap-2xs">
                    <div class="bs-row">
                      <h2 id="hosted-bundle-heading" class="bs-card-title">
                        Auto-Updating Hosted ESM Bundle
                      </h2>
                      <span hlmBadge [variant]="badgeVariants.Success">CORP: cross-origin</span>
                      <span hlmBadge [variant]="badgeVariants.Info">must-revalidate</span>
                    </div>
                    <code class="bs-text-xs" data-testid="hosted-sdk-bundle-url">{{
                      hostedBundleUrl()
                    }}</code>
                  </div>
                  <button
                    hlmBtn
                    type="button"
                    [variant]="buttonVariants.Outline"
                    [size]="buttonSizes.Sm"
                    data-testid="copy-bundle-url-btn"
                    (click)="
                      copyToClipboard(
                        hostedBundleUrl(),
                        'Hosted widget bundle URL copied to clipboard.'
                      )
                    "
                  >
                    Copy Bundle URL
                  </button>
                </section>

                <!-- Platform SDK Snippet Tabs -->
                <section class="bs-card" aria-labelledby="sdk-snippets-heading">
                  <div class="bs-card-header">
                    <div>
                      <h2 id="sdk-snippets-heading" class="bs-card-title">
                        Generated Multi-Platform SDK Integration Snippet
                      </h2>
                      <p class="bs-page-subtitle bs-text-xs">
                        Updates reactively with your Widget Configurator settings.
                      </p>
                    </div>
                    <button
                      hlmBtn
                      type="button"
                      [variant]="buttonVariants.Outline"
                      [size]="buttonSizes.Sm"
                      data-testid="copy-snippet-btn"
                      (click)="
                        copyToClipboard(
                          store.generatedSnippet(),
                          'SDK snippet copied to clipboard.'
                        )
                      "
                    >
                      Copy Snippet
                    </button>
                  </div>

                  <div
                    role="tablist"
                    aria-label="SDK target platforms"
                    class="bs-tablist"
                    (keydown)="onSnippetTabKeydown($event)"
                  >
                    @for (tab of snippetTabs; track tab.id) {
                      <button
                        type="button"
                        role="tab"
                        class="bs-tab"
                        [id]="'snippet-tab-' + tab.id"
                        [attr.aria-selected]="store.activeSnippetPlatform() === tab.id"
                        [attr.tabindex]="store.activeSnippetPlatform() === tab.id ? 0 : -1"
                        [attr.data-testid]="'snippet-tab-' + tab.id"
                        (click)="onSelectSnippetTab(tab.id, $event)"
                      >
                        {{ tab.label }}
                      </button>
                    }
                  </div>

                  <div
                    role="tabpanel"
                    [attr.aria-labelledby]="'snippet-tab-' + store.activeSnippetPlatform()"
                    class="bs-tabpanel-body"
                  >
                    <pre
                      tabindex="0"
                      class="bs-code-block"
                      data-testid="generated-snippet-code"
                    ><code>{{ store.generatedSnippet() }}</code></pre>
                  </div>
                </section>
              </div>
            }
          }
        </div>
      </div>
    }
  `,
})
export class ProjectsPageComponent {
  readonly store = inject(AdminStore);

  readonly projectTabs = ProjectsPageTab;
  readonly widgetThemes = WidgetTheme;
  readonly buttonVariants = HlmButtonVariant;
  readonly buttonSizes = HlmButtonSize;
  readonly badgeVariants = HlmBadgeVariant;
  readonly maxProjectTargets = MAX_PROJECT_TARGETS;
  readonly maxTargetLength = MAX_TARGET_LENGTH;

  readonly activeTab = signal<ProjectsPageTab>(ProjectsPageTab.Credentials);
  readonly copyNotice = signal<string | null>(null);
  readonly draftOrigin = signal<string>('');
  readonly originFilter = signal<string>('');
  readonly draftTargetInput = signal<string>('');

  readonly groupedAllowedOrigins = computed<readonly OriginGroup[]>(() => {
    const query = this.originFilter().trim().toLowerCase();
    const rawOrigins = this.store.draftWidgetConfig().allowedOrigins;
    const filtered =
      query.length > 0
        ? rawOrigins.filter((origin) => origin.toLowerCase().includes(query))
        : rawOrigins;

    const groups = new Map<string, ParsedOriginEntry[]>();
    for (const raw of filtered) {
      const parsed = parseOriginEntry(raw);
      const list = groups.get(parsed.host);
      if (list) {
        list.push(parsed);
      } else {
        groups.set(parsed.host, [parsed]);
      }
    }

    return Array.from(groups.entries())
      .sort(([hostA], [hostB]) => hostA.localeCompare(hostB))
      .map(([host, items]) => ({
        host,
        items: [...items].sort(compareOriginEntries),
      }));
  });

  readonly filteredOriginCount = computed<number>(() =>
    this.groupedAllowedOrigins().reduce((sum, group) => sum + group.items.length, 0),
  );
  readonly targetValidationError = signal<string | null>(null);
  readonly targetsBusy = signal<boolean>(false);

  readonly draftTargets = linkedSignal<Project | null, string[]>({
    source: () => this.store.activeProject(),
    computation: (project) => [...(project?.targets ?? [])],
  });

  readonly targetsDirty = computed<boolean>(() => {
    const saved = this.store.activeProject()?.targets ?? [];
    const draft = this.draftTargets();
    if (saved.length !== draft.length) {
      return true;
    }
    return saved.some((val, idx) => val !== draft[idx]);
  });

  readonly hostedBundleUrl = computed<string>(
    () => `${this.store.apiOrigin()}/sdk/bug-smasher-widget.mjs`,
  );

  readonly newProjectName = signal<string>('');
  readonly newProjectSlug = signal<string>('');
  readonly newProjectPlatform = signal<BugPlatform>(BugPlatform.Web);
  readonly newProjectOrigin = signal<string>('https://app.example.com');

  readonly pageTabs: ReadonlyArray<{ id: ProjectsPageTab; label: string }> = [
    { id: ProjectsPageTab.Credentials, label: 'Credentials & Origins' },
    { id: ProjectsPageTab.Configurator, label: 'Widget Configurator' },
    { id: ProjectsPageTab.Snippets, label: 'SDK Snippets' },
  ];

  readonly platforms: readonly BugPlatform[] = [
    BugPlatform.Web,
    BugPlatform.Wasm,
    BugPlatform.Windows,
    BugPlatform.Android,
    BugPlatform.Desktop,
  ];

  readonly corners: readonly WidgetCorner[] = [
    WidgetCorner.BottomRight,
    WidgetCorner.BottomLeft,
    WidgetCorner.TopRight,
    WidgetCorner.TopLeft,
  ];

  readonly themes: readonly WidgetTheme[] = [WidgetTheme.Dark, WidgetTheme.Light, WidgetTheme.Auto];

  readonly snippetTabs: ReadonlyArray<{ id: SnippetPlatform; label: string }> = [
    { id: SnippetPlatform.AngularWeb, label: 'Angular / Web' },
    { id: SnippetPlatform.RustWasm, label: 'Rust WASM' },
    { id: SnippetPlatform.WindowsNative, label: 'Windows Native (Rust/egui)' },
    { id: SnippetPlatform.AndroidNative, label: 'Android Native (Rust/egui)' },
  ];

  onSelectPageTab(tabId: ProjectsPageTab, event: Event): void {
    this.activeTab.set(tabId);
    (event.currentTarget as HTMLElement | null)?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    });
  }

  onPageTabKeydown(event: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      return;
    }
    const currentIndex = this.pageTabs.findIndex((t) => t.id === this.activeTab());
    if (currentIndex < 0) {
      return;
    }
    event.preventDefault();
    const len = this.pageTabs.length;
    const nextIndex =
      event.key === 'ArrowRight'
        ? (currentIndex + 1) % len
        : event.key === 'ArrowLeft'
          ? (currentIndex - 1 + len) % len
          : event.key === 'Home'
            ? 0
            : len - 1;
    const next = this.pageTabs[nextIndex];
    if (!next) {
      return;
    }
    this.activeTab.set(next.id);
    const btn = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLButtonElement>(
      `#projects-tab-${next.id}`,
    );
    btn?.focus();
    btn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  onSelectSnippetTab(tabId: SnippetPlatform, event: Event): void {
    this.store.setSnippetPlatform(tabId);
    (event.currentTarget as HTMLElement | null)?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    });
  }

  onSnippetTabKeydown(event: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      return;
    }
    const currentIndex = this.snippetTabs.findIndex(
      (t) => t.id === this.store.activeSnippetPlatform(),
    );
    if (currentIndex < 0) {
      return;
    }
    event.preventDefault();
    const len = this.snippetTabs.length;
    const nextIndex =
      event.key === 'ArrowRight'
        ? (currentIndex + 1) % len
        : event.key === 'ArrowLeft'
          ? (currentIndex - 1 + len) % len
          : event.key === 'Home'
            ? 0
            : len - 1;
    const next = this.snippetTabs[nextIndex];
    if (!next) {
      return;
    }
    this.store.setSnippetPlatform(next.id);
    const btn = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLButtonElement>(
      `#snippet-tab-${next.id}`,
    );
    btn?.focus();
    btn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  openCreateDialog(dlg: HTMLDialogElement): void {
    if (!dlg.open) {
      dlg.showModal();
    }
  }

  closeCreateDialog(dlg: HTMLDialogElement): void {
    if (dlg.open) {
      dlg.close();
    }
  }

  onNewProjectNameChange(name: string): void {
    this.newProjectName.set(name);
    const autoSlug = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    this.newProjectSlug.set(autoSlug);
  }

  async submitCreateProject(dlg: HTMLDialogElement): Promise<void> {
    const name = this.newProjectName().trim();
    const slug = this.newProjectSlug().trim();
    if (!name || !slug) {
      return;
    }
    const origin = this.newProjectOrigin().trim();
    await this.store.createProject({
      name,
      slug,
      platform: this.newProjectPlatform(),
      allowedOrigins: origin ? [origin] : [],
    });
    this.newProjectName.set('');
    this.newProjectSlug.set('');
    this.closeCreateDialog(dlg);
  }

  onDialogBackdropClick(event: MouseEvent, dlg: HTMLDialogElement): void {
    if (event.target === dlg && dlg.open) {
      this.closeCreateDialog(dlg);
    }
  }

  onCreateFormKeydown(event: KeyboardEvent, dlg: HTMLDialogElement): void {
    if (
      isModEnter(event) &&
      this.newProjectName().trim().length > 0 &&
      this.newProjectSlug().trim().length > 0
    ) {
      event.preventDefault();
      void this.submitCreateProject(dlg);
    }
  }

  onOriginInputKeydown(event: KeyboardEvent): void {
    if (isPlainEnter(event)) {
      event.preventDefault();
      this.onAddOrigin();
    } else if (isPlainEscape(event) && this.draftOrigin().length > 0) {
      event.preventDefault();
      this.draftOrigin.set('');
    }
  }

  onDraftTargetInputChange(value: string): void {
    this.draftTargetInput.set(value);
    if (this.targetValidationError()) {
      this.targetValidationError.set(null);
    }
  }

  onTargetInputKeydown(event: KeyboardEvent): void {
    if (isPlainEnter(event)) {
      event.preventDefault();
      this.onAddTarget();
    } else if (isPlainEscape(event) && this.draftTargetInput().length > 0) {
      event.preventDefault();
      this.draftTargetInput.set('');
      this.targetValidationError.set(null);
    }
  }

  onAddTarget(): void {
    const cleaned = this.draftTargetInput().trim();
    if (!cleaned) {
      return;
    }
    if (cleaned.length > MAX_TARGET_LENGTH) {
      this.targetValidationError.set(
        `Target names must be ${MAX_TARGET_LENGTH} characters or fewer.`,
      );
      return;
    }
    const current = this.draftTargets();
    if (current.length >= MAX_PROJECT_TARGETS) {
      this.targetValidationError.set(`A project can define up to ${MAX_PROJECT_TARGETS} targets.`);
      return;
    }
    if (current.some((item) => item.toLowerCase() === cleaned.toLowerCase())) {
      this.targetValidationError.set(`Target "${cleaned}" is already listed.`);
      return;
    }
    this.draftTargets.set([...current, cleaned]);
    this.draftTargetInput.set('');
    this.targetValidationError.set(null);
  }

  onRemoveTarget(target: string): void {
    this.draftTargets.update((list) => list.filter((item) => item !== target));
    this.targetValidationError.set(null);
  }

  async saveProjectTargets(projectId: string): Promise<void> {
    this.targetsBusy.set(true);
    this.targetValidationError.set(null);
    try {
      await this.store.updateProjectTargets(projectId, this.draftTargets());
    } catch (err: unknown) {
      this.targetValidationError.set(
        err instanceof Error ? err.message : 'Unable to save project targets.',
      );
    } finally {
      this.targetsBusy.set(false);
    }
  }

  onWidgetConfigKeydown(event: KeyboardEvent): void {
    if (isModEnter(event) && this.store.canWriteProjects()) {
      event.preventDefault();
      void this.store.saveDraftWidgetConfig();
    }
  }

  onAddOrigin(): void {
    const val = this.draftOrigin().trim();
    if (!val) {
      return;
    }
    this.store.addDraftAllowedOrigin(val);
    this.draftOrigin.set('');
  }

  onCornerChange(corner: WidgetCorner): void {
    this.store.updateDraftWidgetConfig({ corner });
  }

  onThemeChange(theme: WidgetTheme): void {
    this.store.updateDraftWidgetConfig({ theme });
  }

  onHotkeyChange(hotkey: string): void {
    this.store.updateDraftWidgetConfig({ hotkey });
  }

  onCheckboxChange(field: 'captureConsole' | 'captureNetwork' | 'captureWasm', event: Event): void {
    const checked = (event.target as HTMLInputElement | null)?.checked ?? false;
    this.store.updateDraftWidgetConfig({ [field]: checked });
  }

  activeCollectorsLabel(): string {
    const cfg = this.store.draftWidgetConfig();
    const items: string[] = [];
    if (cfg.captureConsole) {
      items.push('Console');
    }
    if (cfg.captureNetwork) {
      items.push('Network');
    }
    if (cfg.captureWasm) {
      items.push('WASM');
    }
    return items.length > 0 ? items.join(' + ') : 'Screenshots Only';
  }

  async copyToClipboard(value: string, message: string): Promise<void> {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      }
    } catch {
      // Clipboard API may be restricted in headless contexts
    }
    this.copyNotice.set(message);
  }
}
