import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BugPlatform, WidgetCorner, WidgetTheme } from '@bug-smasher/shared';
import { AdminStore } from '../../application/admin.store';
import { SnippetPlatform } from '../../domain/view-models';
import { isModEnter, isPlainEnter, isPlainEscape } from '../keyboard-shortcuts';

@Component({
  selector: 'bs-projects-page',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="bs-page-header">
      <div>
        <h1 class="bs-page-title">Projects &amp; Live Widget Generator</h1>
        <p class="bs-page-subtitle">
          Manage project ingest keys, CORS origin allowlists, and multi-platform live capture SDK
          snippets.
        </p>
      </div>
      @if (store.canWriteProjects()) {
        <button
          type="button"
          class="bs-btn bs-btn-primary"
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
          <button type="button" class="bs-btn" (click)="closeCreateDialog(createDialog)">
            Cancel
          </button>
          <button
            type="submit"
            class="bs-btn bs-btn-primary"
            data-testid="confirm-create-project-btn"
            [disabled]="!newProjectName().trim() || !newProjectSlug().trim()"
          >
            Provision Project
          </button>
        </div>
      </form>
    </dialog>

    <!-- Project Selector Row -->
    <section class="bs-row" aria-label="Registered projects">
      @for (proj of store.projects(); track proj.id) {
        <button
          type="button"
          class="bs-btn"
          [class.bs-btn-primary]="store.activeProject()?.id === proj.id"
          [attr.aria-pressed]="store.activeProject()?.id === proj.id"
          [attr.data-testid]="'select-project-' + proj.id"
          (click)="store.selectActiveProject(proj.id)"
        >
          <span>{{ proj.name }}</span>
          <span class="bs-badge">{{ proj.platform }}</span>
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
            type="button"
            class="bs-btn bs-btn-sm"
            (click)="copyToClipboard(secretKey, 'Ingest key copied to clipboard.')"
          >
            Copy Key
          </button>
          <button
            type="button"
            class="bs-btn bs-btn-sm"
            (click)="store.dismissOneTimeIngestSecret()"
          >
            Dismiss
          </button>
        </div>
      </section>
    }

    @if (copyNotice() || store.projectSaveNotice(); as notice) {
      <div class="bs-banner" role="status">
        <span>{{ notice }}</span>
      </div>
    }

    @if (store.activeProject(); as activeProj) {
      <div class="bs-grid-2">
        <!-- Ingest Key & Allowed Origins Card -->
        <section class="bs-card bs-stack" aria-labelledby="project-security-heading">
          <div class="bs-card-header bs-mb-0">
            <h2 id="project-security-heading" class="bs-card-title">
              Ingest Credentials &amp; Allowed Origins
            </h2>
            <span class="bs-badge bs-mono">{{ activeProj.id }}</span>
          </div>

          <div class="bs-log-item bs-row-between">
            <div class="bs-stack bs-gap-2xs">
              <span class="bs-label">Active Ingest Key Prefix</span>
              <code data-testid="active-ingest-prefix">{{ activeProj.ingestKeyPrefix }}******</code>
            </div>
            @if (store.canWriteProjects()) {
              <button
                type="button"
                class="bs-btn bs-btn-danger bs-btn-sm"
                data-testid="rotate-ingest-key-btn"
                (click)="store.rotateActiveProjectIngestKey()"
              >
                Rotate Ingest Key
              </button>
            }
          </div>

          <div class="bs-stack bs-gap-sm">
            <span class="bs-label">CORS Allowed Origins (Ingest Allowlist)</span>
            <div class="bs-row">
              @for (origin of store.draftWidgetConfig().allowedOrigins; track origin) {
                <span class="bs-origin-chip bs-mono">
                  <span>{{ origin }}</span>
                  <button
                    type="button"
                    class="bs-chip-dismiss"
                    [attr.aria-label]="'Remove origin ' + origin"
                    (click)="store.removeDraftAllowedOrigin(origin)"
                  >
                    &times;
                  </button>
                </span>
              }
            </div>

            @if (store.canWriteProjects()) {
              <div class="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  class="bs-input bs-mono min-w-0 flex-1 basis-[200px]"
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
                  type="button"
                  class="bs-btn w-full sm:w-auto"
                  data-testid="add-origin-btn"
                  (click)="onAddOrigin()"
                >
                  Add Origin
                </button>
              </div>
            }
          </div>
        </section>

        <!-- Widget Live Configurator & Preview -->
        <section
          class="bs-card bs-stack"
          aria-labelledby="widget-config-heading"
          (keydown)="onWidgetConfigKeydown($event)"
        >
          <div class="bs-card-header bs-mb-0">
            <h2 id="widget-config-heading" class="bs-card-title">
              Live Capture Widget Configurator
            </h2>
            @if (store.canWriteProjects()) {
              <button
                type="button"
                class="bs-btn bs-btn-primary bs-btn-sm"
                data-testid="save-widget-config-btn"
                (click)="store.saveDraftWidgetConfig()"
              >
                Save Config
              </button>
            }
          </div>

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

          <!-- Live Simulated Preview Viewport -->
          <div
            class="bs-widget-preview-viewport"
            [class.bs-preview-light]="store.draftWidgetConfig().theme === widgetThemes.Light"
            data-testid="widget-live-preview"
          >
            <div class="bs-text-center">
              <div class="bs-fw-600 bs-text-sm">{{ activeProj.name }} Preview</div>
              <div class="bs-muted bs-text-xs">
                Hotkey: <code>{{ store.draftWidgetConfig().hotkey }}</code> &bull; Collectors:
                {{ activeCollectorsLabel() }}
              </div>
            </div>

            <div
              class="bs-widget-pill"
              [class]="
                'bs-widget-pill bs-corner-' +
                store.draftWidgetConfig().corner +
                (store.draftWidgetConfig().theme === widgetThemes.Light ? ' bs-pill-light' : '')
              "
              data-testid="widget-preview-pill"
            >
              <span>Report Bug</span>
              <span class="bs-mono bs-pill-hotkey">
                {{ store.draftWidgetConfig().hotkey }}
              </span>
            </div>
          </div>
        </section>
      </div>

      <!-- Platform SDK Snippet Tabs -->
      <section class="bs-card" aria-labelledby="sdk-snippets-heading">
        <div class="bs-card-header">
          <h2 id="sdk-snippets-heading" class="bs-card-title">
            Generated Multi-Platform SDK Integration Snippet
          </h2>
          <button
            type="button"
            class="bs-btn bs-btn-sm"
            data-testid="copy-snippet-btn"
            (click)="copyToClipboard(store.generatedSnippet(), 'SDK snippet copied to clipboard.')"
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
    }
  `,
})
export class ProjectsPageComponent {
  readonly store = inject(AdminStore);

  readonly widgetThemes = WidgetTheme;
  readonly copyNotice = signal<string | null>(null);
  readonly draftOrigin = signal<string>('');

  readonly newProjectName = signal<string>('');
  readonly newProjectSlug = signal<string>('');
  readonly newProjectPlatform = signal<BugPlatform>(BugPlatform.Web);
  readonly newProjectOrigin = signal<string>('https://app.example.com');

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
