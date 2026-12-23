import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AdminStore } from '../../application/admin.store';
import { AdminRoute } from '../../domain/view-models';

@Component({
  selector: 'bs-app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bs-shell">
      <aside class="bs-sidebar" aria-label="Admin navigation">
        <div class="bs-brand">
          <span class="bs-brand-mark" aria-hidden="true">BS</span>
          <div>
            <div class="bs-brand-title">Bug Smasher</div>
            <div class="bs-brand-sub">Multi-Platform Triage &amp; MCP</div>
          </div>
        </div>

        @if (store.activeProject(); as project) {
          <div class="bs-user-card">
            <div class="bs-label">Active Project</div>
            <div class="bs-user-name">{{ project.name }}</div>
            <div class="bs-user-email">{{ project.slug }}</div>
          </div>
        }

        <nav class="bs-nav" aria-label="Primary sections">
          <a
            class="bs-nav-link"
            [routerLink]="['/', routes.Bugs]"
            routerLinkActive="bs-active"
            ariaCurrentWhenActive="page"
            data-testid="nav-bugs"
          >
            <span>Bug Queue</span>
            <span class="bs-badge">{{ store.allBugs().length }}</span>
          </a>

          <a
            class="bs-nav-link"
            [routerLink]="['/', routes.Projects]"
            routerLinkActive="bs-active"
            ariaCurrentWhenActive="page"
            data-testid="nav-projects"
          >
            <span>Projects &amp; Widgets</span>
            <span class="bs-badge">{{ store.projects().length }}</span>
          </a>

          <a
            class="bs-nav-link"
            [routerLink]="['/', routes.McpConsole]"
            routerLinkActive="bs-active"
            ariaCurrentWhenActive="page"
            data-testid="nav-mcp"
          >
            <span>MCP Console</span>
            <span class="bs-badge bs-badge-wasm">AI</span>
          </a>
        </nav>

        <div class="bs-sidebar-footer">
          @if (store.sessionUser(); as user) {
            <div class="bs-user-card" data-testid="session-user-card">
              <div class="bs-user-name">{{ user.displayName }}</div>
              <div class="bs-user-email" title="Masked for PII safety">{{ user.maskedEmail }}</div>
              <div class="bs-row" style="margin-block-start: 0.4rem">
                <span class="bs-badge bs-badge-accent">HttpOnly + Memory CSRF</span>
              </div>
            </div>
          }

          <button
            type="button"
            class="bs-btn bs-btn-danger"
            data-testid="logout-btn"
            (click)="onLogout()"
          >
            Sign Out
          </button>
        </div>
      </aside>

      <main class="bs-main">
        <router-outlet />
      </main>
    </div>
  `,
})
export class AppShellComponent {
  readonly store = inject(AdminStore);
  readonly routes = AdminRoute;

  async onLogout(): Promise<void> {
    await this.store.logout();
  }
}
