import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type McpKeySummary,
  McpProjectScopeMode,
  McpScope,
  resolveMcpKeyProjectIds,
} from '@bug-smasher/shared/core';
import { AdminStore } from '../../application/admin.store';
import { maskEmailAddress, McpClientKind, McpToolName } from '../../domain/view-models';
import {
  HlmBadgeDirective,
  HlmBadgeVariant,
  HlmButtonDirective,
  HlmButtonSize,
  HlmButtonVariant,
} from '../helm';
import { hasOpenModalDialog, isModEnter, isPlainEscape } from '../keyboard-shortcuts';

export enum McpConsoleTab {
  ApiKeys = 'api_keys',
  ClientSetup = 'client_setup',
  Playground = 'playground',
}

@Component({
  selector: 'bs-mcp-console-page',
  imports: [FormsModule, HlmButtonDirective, HlmBadgeDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'bs-page-stack',
    '(document:keydown)': 'onDocumentKeydown($event)',
  },
  template: `
    <header class="bs-page-header">
      <div class="bs-page-heading-group">
        <h1 class="bs-page-title">Hosted MCP Server &amp; AI Agent Console</h1>
        <p class="bs-page-subtitle">
          Mint least-privilege MCP keys, copy Streamable HTTP / stdio bridge configs, and test live
          MCP tools.
        </p>
      </div>
      <span
        hlmBadge
        [variant]="badgeVariants.Info"
        class="max-w-full whitespace-normal break-all"
        data-testid="mcp-endpoint-badge"
      >
        POST {{ store.apiOrigin() }}/mcp
      </span>
    </header>

    @if (store.oneTimeMcpSecret(); as createdSecret) {
      <section class="bs-banner" role="status" data-testid="one-time-mcp-banner">
        <div class="bs-stack bs-gap-2xs">
          <strong>
            One-Time MCP Bearer Token for "{{ createdSecret.summary.name }}" (copy now — stored as
            SHA-256 hash only):
          </strong>
          <code data-testid="one-time-mcp-token">{{ createdSecret.rawToken }}</code>
        </div>
        <div class="bs-row">
          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Outline"
            [size]="buttonSizes.Sm"
            (click)="copyText(createdSecret.rawToken, 'MCP bearer token copied.')"
          >
            Copy Token
          </button>
          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Outline"
            [size]="buttonSizes.Sm"
            data-testid="dismiss-mcp-banner-btn"
            (click)="store.dismissOneTimeMcpSecret()"
          >
            Dismiss
          </button>
        </div>
      </section>
    }

    @if (copyNotice(); as notice) {
      <div class="bs-banner" role="status">
        <span>{{ notice }}</span>
      </div>
    }

    <div class="bs-tabbed-shell">
      <div
        role="tablist"
        aria-label="MCP console sections"
        class="bs-tablist bs-page-tablist"
        data-testid="mcp-tablist"
        (keydown)="onPageTabKeydown($event)"
      >
        @for (tab of pageTabs; track tab.id) {
          <button
            type="button"
            role="tab"
            class="bs-tab bs-page-tab"
            [id]="'mcp-tab-' + tab.id"
            [attr.aria-selected]="activeTab() === tab.id"
            [attr.tabindex]="activeTab() === tab.id ? 0 : -1"
            [attr.data-testid]="'mcp-tab-' + tab.id"
            (click)="onSelectPageTab(tab.id, $event)"
          >
            <span>{{ tab.label }}</span>
            @if (tab.id === mcpTabs.ApiKeys) {
              <span
                hlmBadge
                [variant]="badgeVariants.Secondary"
                class="bs-tab-count"
                data-testid="mcp-keys-tab-badge"
              >
                {{ store.mcpKeys().length }}
              </span>
            }
          </button>
        }
      </div>

      <div
        role="tabpanel"
        [attr.aria-labelledby]="'mcp-tab-' + activeTab()"
        class="bs-tabpanel-body bs-page-tabpanel"
        data-testid="mcp-tabpanel"
      >
        @switch (activeTab()) {
          @case (mcpTabs.ApiKeys) {
            <div [class]="store.canManageMcp() ? 'bs-grid-2' : 'bs-stack'">
              @if (store.canManageMcp()) {
                <section class="bs-card bs-stack" aria-labelledby="mcp-mint-key-heading">
                  <div class="bs-card-header bs-mb-0">
                    <div>
                      <h2 id="mcp-mint-key-heading" class="bs-card-title">Mint Scoped MCP Key</h2>
                      <p class="bs-page-subtitle bs-text-xs">
                        Tokens are shown once and stored strictly as SHA-256 digests.
                      </p>
                    </div>
                  </div>

                  <form
                    class="bs-stack"
                    (ngSubmit)="onCreateKeySubmit()"
                    (keydown)="onCreateKeyFormKeydown($event)"
                  >
                    <div class="bs-field">
                      <label class="bs-label" for="mcp-key-name">Key Name / Agent Label</label>
                      <input
                        id="mcp-key-name"
                        name="keyName"
                        type="text"
                        class="bs-input"
                        autocomplete="off"
                        spellcheck="false"
                        placeholder="e.g. Antigravity Triage Bot"
                        data-testid="mcp-key-name-input"
                        [ngModel]="newKeyName()"
                        (ngModelChange)="newKeyName.set($event)"
                      />
                    </div>

                    <fieldset class="bs-fieldset bs-subpanel">
                      <legend class="bs-label">
                        Granted Scopes (Principle of Least Privilege)
                      </legend>
                      <div class="bs-row bs-gap-lg">
                        <label class="bs-checkbox-row" for="scope-read">
                          <input
                            id="scope-read"
                            type="checkbox"
                            data-testid="scope-checkbox-read"
                            [checked]="hasScope(scopes.Read)"
                            (change)="toggleScope(scopes.Read, $event)"
                          />
                          <span>Read</span>
                        </label>

                        <label class="bs-checkbox-row" for="scope-triage">
                          <input
                            id="scope-triage"
                            type="checkbox"
                            data-testid="scope-checkbox-triage"
                            [checked]="hasScope(scopes.Triage)"
                            (change)="toggleScope(scopes.Triage, $event)"
                          />
                          <span>Triage</span>
                        </label>

                        <label class="bs-checkbox-row" for="scope-admin">
                          <input
                            id="scope-admin"
                            type="checkbox"
                            data-testid="scope-checkbox-admin"
                            [checked]="hasScope(scopes.Admin)"
                            (change)="toggleScope(scopes.Admin, $event)"
                          />
                          <span>Admin</span>
                        </label>
                      </div>
                    </fieldset>

                    <fieldset class="bs-fieldset bs-subpanel">
                      <legend class="bs-label">Project Access Scope</legend>
                      <div class="bs-row bs-gap-lg">
                        @if (canGrantAllProjects()) {
                          <label class="bs-checkbox-row" for="mcp-scope-all">
                            <input
                              id="mcp-scope-all"
                              name="mcpProjectScopeMode"
                              type="radio"
                              data-testid="mcp-scope-mode-all"
                              [checked]="scopeMode() === scopeModes.AllProjects"
                              (change)="setScopeMode(scopeModes.AllProjects)"
                            />
                            <span>All Projects</span>
                          </label>
                        }
                        <label class="bs-checkbox-row" for="mcp-scope-selected">
                          <input
                            id="mcp-scope-selected"
                            name="mcpProjectScopeMode"
                            type="radio"
                            data-testid="mcp-scope-mode-selected"
                            [checked]="scopeMode() === scopeModes.SelectedProjects"
                            (change)="setScopeMode(scopeModes.SelectedProjects)"
                          />
                          <span>Selected Projects</span>
                        </label>
                      </div>

                      @if (scopeMode() === scopeModes.SelectedProjects) {
                        <div class="bs-row bs-gap-md" data-testid="mcp-project-checkboxes">
                          @for (proj of store.projects(); track proj.id) {
                            <label class="bs-checkbox-row" [for]="'mcp-proj-' + proj.id">
                              <input
                                [id]="'mcp-proj-' + proj.id"
                                type="checkbox"
                                [attr.data-testid]="'mcp-scope-project-' + proj.id"
                                [checked]="isProjectSelected(proj.id)"
                                (change)="toggleProject(proj.id, $event)"
                              />
                              <span>{{ proj.name }}</span>
                            </label>
                          }
                        </div>
                      }
                    </fieldset>

                    <div class="bs-row-between">
                      <span class="bs-kbd-hint">
                        <kbd class="bs-kbd">Ctrl+Enter</kbd> to mint key
                      </span>
                      <button
                        hlmBtn
                        type="submit"
                        data-testid="create-mcp-key-btn"
                        [disabled]="!canSubmitKey()"
                      >
                        Create Scoped MCP Key
                      </button>
                    </div>
                  </form>
                </section>
              }

              <!-- Provisioned MCP Keys -->
              <section class="bs-card bs-stack" aria-labelledby="mcp-keys-heading">
                <div class="bs-card-header bs-mb-0">
                  <div>
                    <h2 id="mcp-keys-heading" class="bs-card-title">Provisioned MCP API Keys</h2>
                    <p class="bs-page-subtitle bs-text-xs">
                      {{ activeKeyCount() }} active &bull; {{ store.mcpKeys().length }} total
                    </p>
                  </div>
                  <span hlmBadge [variant]="badgeVariants.Secondary"
                    >{{ store.mcpKeys().length }} keys</span
                  >
                </div>

                <div class="bs-stack">
                  @for (key of store.mcpKeys(); track key.id) {
                    <div
                      class="bs-log-item bs-row-between"
                      [attr.data-testid]="'mcp-key-row-' + key.id"
                    >
                      <div class="bs-stack bs-gap-2xs bs-min-w-0">
                        <div class="bs-row">
                          <strong>{{ key.name }}</strong>
                          <code class="bs-muted">{{ key.keyPrefix }}***</code>
                          @if (key.revokedAt) {
                            <span hlmBadge [variant]="badgeVariants.Destructive">Revoked</span>
                          } @else {
                            <span hlmBadge [variant]="badgeVariants.Success">Active</span>
                          }
                        </div>
                        <div class="bs-row">
                          @for (sc of key.scopes; track sc) {
                            <span hlmBadge [variant]="badgeVariants.Secondary">{{ sc }}</span>
                          }
                          @for (projLabel of formatKeyProjectLabels(key); track projLabel) {
                            <span
                              hlmBadge
                              [variant]="badgeVariants.Info"
                              data-testid="mcp-key-project-badge"
                            >
                              {{ projLabel }}
                            </span>
                          }
                          <span class="bs-muted bs-text-xs">
                            by {{ maskCreator(key.createdBy) }}
                          </span>
                        </div>
                      </div>

                      @if (!key.revokedAt && store.canManageMcp()) {
                        <button
                          hlmBtn
                          type="button"
                          [variant]="buttonVariants.Destructive"
                          [size]="buttonSizes.Sm"
                          [attr.data-testid]="'revoke-mcp-key-' + key.id"
                          (click)="store.revokeMcpKey(key.id)"
                        >
                          Revoke
                        </button>
                      }
                    </div>
                  } @empty {
                    <p class="bs-muted bs-m-0 bs-text-sm">
                      No MCP keys provisioned yet. Mint a least-privilege key to connect AI agents.
                    </p>
                  }
                </div>
              </section>
            </div>
          }

          @case (mcpTabs.ClientSetup) {
            <!-- Copy-Ready Client Config Cards -->
            <section class="bs-card bs-stack" aria-labelledby="mcp-clients-heading">
              <div class="bs-card-header bs-mb-0">
                <div>
                  <h2 id="mcp-clients-heading" class="bs-card-title">
                    Copy-Ready MCP Client Configs
                  </h2>
                  <p class="bs-page-subtitle bs-text-xs">
                    Connect Antigravity, Cursor, Claude Desktop, or the stdio bridge to
                    <code>{{ store.apiOrigin() }}/mcp</code>.
                  </p>
                </div>
                <button
                  hlmBtn
                  type="button"
                  [variant]="buttonVariants.Outline"
                  [size]="buttonSizes.Sm"
                  data-testid="copy-mcp-config-btn"
                  (click)="copyText(store.activeMcpClientSnippet(), 'Client config copied.')"
                >
                  Copy Config
                </button>
              </div>

              <div
                role="tablist"
                aria-label="MCP client targets"
                class="bs-tablist"
                (keydown)="onClientTabKeydown($event)"
              >
                @for (client of clientTabs; track client.id) {
                  <button
                    type="button"
                    role="tab"
                    class="bs-tab"
                    [id]="'mcp-client-tab-' + client.id"
                    [attr.aria-selected]="store.activeMcpClientTab() === client.id"
                    [attr.tabindex]="store.activeMcpClientTab() === client.id ? 0 : -1"
                    [attr.data-testid]="'mcp-client-tab-' + client.id"
                    (click)="onSelectClientTab(client.id, $event)"
                  >
                    {{ client.label }}
                  </button>
                }
              </div>

              <div
                role="tabpanel"
                [attr.aria-labelledby]="'mcp-client-tab-' + store.activeMcpClientTab()"
                class="bs-tabpanel-body"
              >
                <pre
                  tabindex="0"
                  class="bs-code-block"
                  data-testid="mcp-client-config-code"
                ><code>{{ store.activeMcpClientSnippet() }}</code></pre>
              </div>
            </section>
          }

          @case (mcpTabs.Playground) {
            <!-- Interactive MCP Tool Playground -->
            <section class="bs-card bs-stack" aria-labelledby="mcp-playground-heading">
              <div class="bs-card-header bs-mb-0">
                <div>
                  <h2 id="mcp-playground-heading" class="bs-card-title">
                    Interactive MCP Tool Playground
                  </h2>
                  <p class="bs-page-subtitle bs-text-xs">
                    Execute hosted MCP tools against the active project and inspect structured JSON
                    responses.
                  </p>
                </div>

                <div class="bs-row bs-gap-md">
                  <span class="bs-kbd-hint"><kbd class="bs-kbd">Ctrl+Enter</kbd></span>
                  <button
                    hlmBtn
                    type="button"
                    data-testid="run-mcp-tool-btn"
                    [disabled]="store.mcpPlaygroundBusy()"
                    (click)="store.runMcpPlaygroundTool()"
                  >
                    {{ store.mcpPlaygroundBusy() ? 'Running...' : 'Run Tool' }}
                  </button>
                </div>
              </div>

              <div class="bs-grid-2" (keydown)="onPlaygroundKeydown($event)">
                <div class="bs-stack">
                  <div class="bs-field">
                    <label class="bs-label" for="playground-tool-select">MCP Tool</label>
                    <select
                      id="playground-tool-select"
                      class="bs-select bs-mono"
                      data-testid="mcp-tool-select"
                      [ngModel]="store.selectedMcpTool()"
                      (ngModelChange)="store.selectMcpTool($event)"
                    >
                      @for (tool of toolOptions; track tool) {
                        <option [value]="tool">{{ tool }}</option>
                      }
                    </select>
                  </div>

                  <div class="bs-field">
                    <label class="bs-label" for="playground-args">JSON Arguments</label>
                    <textarea
                      id="playground-args"
                      class="bs-textarea bs-min-h-args"
                      autocomplete="off"
                      spellcheck="false"
                      data-testid="mcp-args-textarea"
                      [ngModel]="store.mcpArgumentsJson()"
                      (ngModelChange)="store.setMcpArgumentsJson($event)"
                    ></textarea>
                  </div>

                  @if (store.mcpPlaygroundError(); as playErr) {
                    <div class="bs-banner bs-banner-danger" role="alert">
                      <span>{{ playErr }}</span>
                    </div>
                  }
                </div>

                <div class="bs-stack">
                  @if (store.lastPlaygroundExecution(); as exec) {
                    <div class="bs-row-between">
                      <div class="bs-row">
                        <span
                          hlmBadge
                          [variant]="
                            exec.result.ok ? badgeVariants.Success : badgeVariants.Destructive
                          "
                          data-testid="mcp-exec-status"
                        >
                          {{ exec.result.ok ? 'STATUS: OK' : 'STATUS: ERROR' }}
                        </span>
                        <span
                          hlmBadge
                          [variant]="badgeVariants.Secondary"
                          class="bs-mono"
                          data-testid="mcp-exec-duration"
                        >
                          {{ exec.result.durationMs }} ms
                        </span>
                      </div>
                      <span class="bs-muted bs-text-xs">
                        {{ exec.result.outputSummary }}
                      </span>
                    </div>

                    <pre
                      tabindex="0"
                      class="bs-code-block"
                      data-testid="mcp-tool-output"
                    ><code>{{ exec.formattedPayload }}</code></pre>
                  } @else {
                    <div class="bs-empty-panel">
                      <p class="bs-m-0 bs-text-sm">
                        Select a tool and click <strong>Run Tool</strong> to inspect the live MCP
                        response payload.
                      </p>
                      <span class="bs-kbd-hint">
                        Press <kbd class="bs-kbd">Ctrl+Enter</kbd> in JSON Arguments to run
                      </span>
                    </div>
                  }
                </div>
              </div>
            </section>
          }
        }
      </div>
    </div>
  `,
})
export class McpConsolePageComponent {
  readonly store = inject(AdminStore);
  readonly mcpTabs = McpConsoleTab;
  readonly scopes = McpScope;
  readonly scopeModes = McpProjectScopeMode;
  readonly buttonVariants = HlmButtonVariant;
  readonly buttonSizes = HlmButtonSize;
  readonly badgeVariants = HlmBadgeVariant;

  readonly activeTab = signal<McpConsoleTab>(McpConsoleTab.ApiKeys);
  readonly newKeyName = signal<string>('');
  readonly selectedScopes = signal<McpScope[]>([McpScope.Read, McpScope.Triage]);
  readonly scopeMode = signal<McpProjectScopeMode>(McpProjectScopeMode.AllProjects);
  readonly selectedProjectIds = signal<string[]>([]);
  readonly copyNotice = signal<string | null>(null);

  readonly activeKeyCount = computed<number>(
    () => this.store.mcpKeys().filter((k) => !k.revokedAt).length,
  );

  readonly canGrantAllProjects = computed<boolean>(
    () => (this.store.sessionUser()?.projectIds ?? null) === null,
  );

  readonly canSubmitKey = computed<boolean>(() => {
    if (!this.newKeyName().trim() || this.selectedScopes().length === 0) {
      return false;
    }
    if (this.scopeMode() === McpProjectScopeMode.AllProjects) {
      return this.canGrantAllProjects();
    }
    return this.selectedProjectIds().length > 0;
  });

  readonly pageTabs: ReadonlyArray<{ id: McpConsoleTab; label: string }> = [
    { id: McpConsoleTab.ApiKeys, label: 'API Keys' },
    { id: McpConsoleTab.ClientSetup, label: 'Client Setup' },
    { id: McpConsoleTab.Playground, label: 'Tool Playground' },
  ];

  readonly clientTabs: ReadonlyArray<{ id: McpClientKind; label: string }> = [
    { id: McpClientKind.Antigravity, label: 'Antigravity' },
    { id: McpClientKind.Cursor, label: 'Cursor' },
    { id: McpClientKind.ClaudeDesktop, label: 'Claude Desktop' },
    { id: McpClientKind.StdioCli, label: 'stdio CLI' },
  ];

  readonly toolOptions: readonly McpToolName[] = [
    McpToolName.SearchBugs,
    McpToolName.ListProjects,
    McpToolName.GetBugDetails,
    McpToolName.GetWasmDiagnostics,
    McpToolName.TriageBug,
    McpToolName.AddBugComment,
    McpToolName.GenerateWidgetSnippet,
  ];

  onSelectPageTab(tabId: McpConsoleTab, event: Event): void {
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
      `#mcp-tab-${next.id}`,
    );
    btn?.focus();
    btn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  onSelectClientTab(clientId: McpClientKind, event: Event): void {
    this.store.setMcpClientTab(clientId);
    (event.currentTarget as HTMLElement | null)?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    });
  }

  onClientTabKeydown(event: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      return;
    }
    const currentIndex = this.clientTabs.findIndex((c) => c.id === this.store.activeMcpClientTab());
    if (currentIndex < 0) {
      return;
    }
    event.preventDefault();
    const len = this.clientTabs.length;
    const nextIndex =
      event.key === 'ArrowRight'
        ? (currentIndex + 1) % len
        : event.key === 'ArrowLeft'
          ? (currentIndex - 1 + len) % len
          : event.key === 'Home'
            ? 0
            : len - 1;
    const next = this.clientTabs[nextIndex];
    if (!next) {
      return;
    }
    this.store.setMcpClientTab(next.id);
    const btn = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLButtonElement>(
      `#mcp-client-tab-${next.id}`,
    );
    btn?.focus();
    btn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  hasScope(scope: McpScope): boolean {
    return this.selectedScopes().includes(scope);
  }

  toggleScope(scope: McpScope, event: Event): void {
    const checked = (event.target as HTMLInputElement | null)?.checked ?? false;
    this.selectedScopes.update((current) => {
      if (checked) {
        return current.includes(scope) ? current : [...current, scope];
      }
      return current.filter((item) => item !== scope);
    });
  }

  setScopeMode(mode: McpProjectScopeMode): void {
    this.scopeMode.set(mode);
    if (mode === McpProjectScopeMode.SelectedProjects && this.selectedProjectIds().length === 0) {
      const active = this.store.activeProject();
      if (active) {
        this.selectedProjectIds.set([active.id]);
      }
    }
  }

  isProjectSelected(projectId: string): boolean {
    return this.selectedProjectIds().includes(projectId);
  }

  toggleProject(projectId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement | null)?.checked ?? false;
    this.selectedProjectIds.update((current) => {
      if (checked) {
        return current.includes(projectId) ? current : [...current, projectId];
      }
      return current.filter((id) => id !== projectId);
    });
  }

  formatKeyProjectLabels(key: McpKeySummary): string[] {
    const ids = resolveMcpKeyProjectIds(key);
    if (ids === null) {
      return ['All Projects'];
    }
    const projects = this.store.projects();
    return ids.map((id) => projects.find((p) => p.id === id)?.name ?? id);
  }

  onDocumentKeydown(event: KeyboardEvent): void {
    if (isPlainEscape(event) && this.copyNotice() && !hasOpenModalDialog()) {
      event.preventDefault();
      this.copyNotice.set(null);
    }
  }

  onCreateKeyFormKeydown(event: KeyboardEvent): void {
    if (isModEnter(event) && this.canSubmitKey()) {
      event.preventDefault();
      void this.onCreateKeySubmit();
    }
  }

  onPlaygroundKeydown(event: KeyboardEvent): void {
    if (isModEnter(event) && !this.store.mcpPlaygroundBusy()) {
      event.preventDefault();
      void this.store.runMcpPlaygroundTool();
    }
  }

  async onCreateKeySubmit(): Promise<void> {
    const name = this.newKeyName().trim();
    const scopes = this.selectedScopes();
    if (!this.canSubmitKey()) {
      return;
    }
    const projectIds =
      this.scopeMode() === McpProjectScopeMode.AllProjects ? null : this.selectedProjectIds();
    await this.store.createMcpKey(name, scopes, projectIds);
    this.newKeyName.set('');
  }

  maskCreator(creator: string | null | undefined): string {
    if (!creator) {
      return 'system';
    }
    return creator.includes('@') ? maskEmailAddress(creator) : creator;
  }

  async copyText(text: string, notice: string): Promise<void> {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
    } catch {
      // Ignore headless clipboard permission error
    }
    this.copyNotice.set(notice);
  }
}
