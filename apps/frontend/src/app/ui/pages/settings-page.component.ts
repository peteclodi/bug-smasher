import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AdminStore } from '../../application/admin.store';
import {
  FloatingPillCorner,
  LocalDiagnosticsService,
} from '../../application/local-diagnostics.service';
import { ThemeSwitcherComponent } from '../components/theme-switcher.component';
import {
  HlmBadgeDirective,
  HlmBadgeVariant,
  HlmButtonDirective,
  HlmButtonSize,
  HlmButtonVariant,
} from '../helm';

@Component({
  selector: 'bs-settings-page',
  imports: [ThemeSwitcherComponent, HlmButtonDirective, HlmBadgeDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'bs-page-stack',
  },
  template: `
    <header class="bs-page-header">
      <div>
        <h1 class="bs-page-title">Application Settings</h1>
        <p class="bs-page-subtitle">
          Manage appearance, developer diagnostics preferences, and keyboard shortcuts.
        </p>
      </div>
    </header>

    <div class="bs-grid-2">
      <!-- Appearance & Theme (exclusive location per bug_8a9712dd7dd046a3) -->
      <section class="bs-card bs-stack" aria-labelledby="settings-appearance-heading">
        <div class="bs-card-header bs-mb-0">
          <div>
            <h2 id="settings-appearance-heading" class="bs-card-title">Appearance &amp; Theme</h2>
            <p class="bs-page-subtitle bs-text-sm">
              Choose how Bug Smasher Admin renders across this browser.
            </p>
          </div>
        </div>
        <bs-theme-switcher [inline]="true" />
      </section>

      <!-- Developer Diagnostics / Debug Logs (per bug_7dfe176690bc403d) -->
      <section class="bs-card bs-stack" aria-labelledby="settings-diagnostics-heading">
        <div class="bs-card-header bs-mb-0">
          <div>
            <h2 id="settings-diagnostics-heading" class="bs-card-title">
              Developer Diagnostics (Debug Logs)
            </h2>
            <p class="bs-page-subtitle bs-text-sm">
              Captures redacted client-side console logs and API/SSO network requests from this tab
              to help troubleshoot Bug Smasher itself.
            </p>
          </div>
        </div>

        <label class="bs-checkbox-row" for="settings-diag-pill-visible">
          <input
            id="settings-diag-pill-visible"
            type="checkbox"
            data-testid="settings-diag-pill-toggle"
            [checked]="diagnostics.pillVisible()"
            (change)="onPillVisibleChange($event)"
          />
          <span>Show floating Debug Logs button (draggable anywhere on screen)</span>
        </label>

        <div class="bs-row">
          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Outline"
            data-testid="settings-open-diag-btn"
            (click)="diagnostics.openDrawer()"
          >
            Open Debug Logs Drawer
          </button>
          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Outline"
            data-testid="settings-reset-diag-pos-btn"
            [disabled]="diagnostics.pillPosition() === null"
            (click)="diagnostics.resetPillPosition()"
          >
            Reset Button Position
          </button>
        </div>

        <div class="bs-stack bs-gap-xs" role="group" aria-label="Debug Logs button position">
          <span class="bs-label">Button Position (Non-Drag Controls)</span>
          <div class="bs-row">
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="settings-diag-snap-top-left"
              (click)="snapPill(pillCorners.TopLeft)"
            >
              Top Left
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="settings-diag-snap-top-right"
              (click)="snapPill(pillCorners.TopRight)"
            >
              Top Right
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="settings-diag-snap-bottom-left"
              (click)="snapPill(pillCorners.BottomLeft)"
            >
              Bottom Left (Default)
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="settings-diag-snap-bottom-right"
              (click)="snapPill(pillCorners.BottomRight)"
            >
              Bottom Right
            </button>
          </div>
          <div class="bs-row">
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="settings-diag-nudge-left"
              (click)="nudgePill(-32, 0)"
            >
              Move Left
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="settings-diag-nudge-up"
              (click)="nudgePill(0, -32)"
            >
              Move Up
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="settings-diag-nudge-down"
              (click)="nudgePill(0, 32)"
            >
              Move Down
            </button>
            <button
              hlmBtn
              type="button"
              [size]="buttonSizes.Sm"
              [variant]="buttonVariants.Outline"
              data-testid="settings-diag-nudge-right"
              (click)="nudgePill(32, 0)"
            >
              Move Right
            </button>
          </div>
        </div>

        <p class="bs-muted bs-m-0 bs-text-xs">
          Tip: Press <kbd class="bs-kbd">Ctrl+Shift+L</kbd> anytime to toggle the Debug Logs drawer,
          or use Arrow keys while focused on the floating button to reposition it without dragging.
        </p>
      </section>
    </div>

    <div class="bs-grid-2">
      <!-- Account Summary -->
      @if (store.sessionUser(); as user) {
        <section class="bs-card bs-stack" aria-labelledby="settings-account-heading">
          <div class="bs-card-header bs-mb-0">
            <h2 id="settings-account-heading" class="bs-card-title">Account &amp; Access</h2>
            <span hlmBadge [variant]="badgeVariants.Info">{{ user.role }}</span>
          </div>
          <dl class="bs-kv-list bs-kv-list-divided">
            <dt>Display Name</dt>
            <dd>{{ user.displayName }}</dd>
            <dt>Email</dt>
            <dd>{{ user.maskedEmail }}</dd>
            <dt>Project Scope</dt>
            <dd>
              @if (user.projectIds === null) {
                All Projects ({{ store.projects().length }})
              } @else {
                {{ user.projectIds.length }} assigned project(s)
              }
            </dd>
            <dt>Session Security</dt>
            <dd>HttpOnly Cookie + CSRF</dd>
          </dl>
        </section>
      }

      <!-- Keyboard Shortcuts Reference -->
      <section class="bs-card bs-stack" aria-labelledby="settings-shortcuts-heading">
        <div class="bs-card-header bs-mb-0">
          <h2 id="settings-shortcuts-heading" class="bs-card-title">Keyboard Shortcuts</h2>
        </div>
        <dl class="bs-kv-list bs-kv-list-divided">
          <dt><kbd class="bs-kbd">Ctrl+Enter</kbd></dt>
          <dd>Submit report, comment, dialog, or MCP tool</dd>
          <dt><kbd class="bs-kbd">Esc</kbd></dt>
          <dd>Close dialogs, drawers, panels, or clear search</dd>
          <dt><kbd class="bs-kbd">/</kbd></dt>
          <dd>Focus search in Bug Queue</dd>
          <dt><kbd class="bs-kbd">Alt+Shift+B</kbd></dt>
          <dd>Toggle embedded Bug Smasher capture widget</dd>
          <dt><kbd class="bs-kbd">Ctrl+Shift+L</kbd></dt>
          <dd>Toggle Debug Logs drawer</dd>
        </dl>
      </section>
    </div>
  `,
})
export class SettingsPageComponent {
  readonly store = inject(AdminStore);
  readonly diagnostics = inject(LocalDiagnosticsService);
  readonly pillCorners = FloatingPillCorner;
  readonly buttonVariants = HlmButtonVariant;
  readonly buttonSizes = HlmButtonSize;
  readonly badgeVariants = HlmBadgeVariant;

  onPillVisibleChange(event: Event): void {
    const checked = (event.target as HTMLInputElement | null)?.checked ?? true;
    this.diagnostics.setPillVisible(checked);
  }

  snapPill(corner: FloatingPillCorner): void {
    this.diagnostics.snapPillToCorner(corner);
  }

  nudgePill(dx: number, dy: number): void {
    this.diagnostics.nudgePillPosition(dx, dy);
  }
}
