import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { TagModule } from 'primeng/tag';
import { AdminStore } from '../../application/admin.store';
import { AdminRoute } from '../../domain/view-models';
import { ThemeSwitcherComponent } from './theme-switcher.component';

@Component({
  selector: 'bs-app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    ButtonModule,
    TagModule,
    ThemeSwitcherComponent,
  ],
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
            <span class="inline-flex items-center gap-2">
              <i class="pi pi-list" aria-hidden="true"></i>
              <span>Bug Queue</span>
            </span>
            <p-tag [value]="'' + store.allBugs().length" severity="secondary" />
          </a>

          <a
            class="bs-nav-link"
            [routerLink]="['/', routes.Projects]"
            routerLinkActive="bs-active"
            ariaCurrentWhenActive="page"
            data-testid="nav-projects"
          >
            <span class="inline-flex items-center gap-2">
              <i class="pi pi-box" aria-hidden="true"></i>
              <span>Projects &amp; Widgets</span>
            </span>
            <p-tag [value]="'' + store.projects().length" severity="secondary" />
          </a>

          <a
            class="bs-nav-link"
            [routerLink]="['/', routes.McpConsole]"
            routerLinkActive="bs-active"
            ariaCurrentWhenActive="page"
            data-testid="nav-mcp"
          >
            <span class="inline-flex items-center gap-2">
              <i class="pi pi-sparkles" aria-hidden="true"></i>
              <span>MCP Console</span>
            </span>
            <p-tag value="AI" severity="info" />
          </a>
        </nav>

        <div class="bs-sidebar-footer">
          <bs-theme-switcher />

          @if (store.sessionUser(); as user) {
            <div class="bs-user-card" data-testid="session-user-card">
              <div class="bs-user-name">{{ user.displayName }}</div>
              <div class="bs-user-email" title="Masked for PII safety">{{ user.maskedEmail }}</div>
              <div class="bs-row bs-mt-xs">
                <p-tag value="HttpOnly + Memory CSRF" severity="success" />
              </div>
            </div>
          }

          <button
            pButton
            type="button"
            severity="danger"
            [outlined]="true"
            icon="pi pi-sign-out"
            label="Sign Out"
            data-testid="logout-btn"
            class="w-full"
            (click)="onLogout()"
          ></button>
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
