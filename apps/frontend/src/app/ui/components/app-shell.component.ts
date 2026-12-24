import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AdminStore } from '../../application/admin.store';
import { AdminRoute } from '../../domain/view-models';
import { HlmBadgeDirective, HlmBadgeVariant, HlmButtonDirective, HlmButtonVariant } from '../helm';
import { ThemeSwitcherComponent } from './theme-switcher.component';

@Component({
  selector: 'bs-app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    HlmButtonDirective,
    HlmBadgeDirective,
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
              <svg
                class="size-4 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <line x1="8" x2="21" y1="6" y2="6" />
                <line x1="8" x2="21" y1="12" y2="12" />
                <line x1="8" x2="21" y1="18" y2="18" />
                <line x1="3" x2="3.01" y1="6" y2="6" />
                <line x1="3" x2="3.01" y1="12" y2="12" />
                <line x1="3" x2="3.01" y1="18" y2="18" />
              </svg>
              <span>Bug Queue</span>
            </span>
            <span hlmBadge [variant]="badgeVariants.Secondary">{{ store.allBugs().length }}</span>
          </a>

          <a
            class="bs-nav-link"
            [routerLink]="['/', routes.Projects]"
            routerLinkActive="bs-active"
            ariaCurrentWhenActive="page"
            data-testid="nav-projects"
          >
            <span class="inline-flex items-center gap-2">
              <svg
                class="size-4 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path
                  d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"
                />
                <path d="m3.3 7 8.7 5 8.7-5" />
                <path d="M12 22V12" />
              </svg>
              <span>Projects &amp; Widgets</span>
            </span>
            <span hlmBadge [variant]="badgeVariants.Secondary">{{ store.projects().length }}</span>
          </a>

          @if (store.canReadMcp()) {
            <a
              class="bs-nav-link"
              [routerLink]="['/', routes.McpConsole]"
              routerLinkActive="bs-active"
              ariaCurrentWhenActive="page"
              data-testid="nav-mcp"
            >
              <span class="inline-flex items-center gap-2">
                <svg
                  class="size-4 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path
                    d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"
                  />
                </svg>
                <span>MCP Console</span>
              </span>
              <span hlmBadge [variant]="badgeVariants.Info">AI</span>
            </a>
          }

          @if (store.canReadUsers()) {
            <a
              class="bs-nav-link"
              [routerLink]="['/', routes.Users]"
              routerLinkActive="bs-active"
              ariaCurrentWhenActive="page"
              data-testid="nav-users"
            >
              <span class="inline-flex items-center gap-2">
                <svg
                  class="size-4 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
                <span>Users &amp; Roles</span>
              </span>
              @if (store.pendingRequestCount() > 0) {
                <span hlmBadge [variant]="badgeVariants.Warn" data-testid="pending-users-badge">
                  {{ store.pendingRequestCount() }}
                </span>
              } @else {
                <span hlmBadge [variant]="badgeVariants.Secondary">{{ store.users().length }}</span>
              }
            </a>
          }
        </nav>

        <div class="bs-sidebar-footer">
          <bs-theme-switcher />

          @if (store.sessionUser(); as user) {
            <div class="bs-user-card" data-testid="session-user-card">
              <div class="bs-user-name">{{ user.displayName }}</div>
              <div class="bs-user-email" title="Masked for PII safety">{{ user.maskedEmail }}</div>
              <div class="bs-row bs-mt-xs">
                <span hlmBadge [variant]="badgeVariants.Info" data-testid="session-role-badge">
                  {{ user.role }}
                </span>
                <span hlmBadge [variant]="badgeVariants.Success">HttpOnly + CSRF</span>
              </div>
            </div>
          }

          <button
            hlmBtn
            type="button"
            [variant]="buttonVariants.Destructive"
            data-testid="logout-btn"
            class="w-full"
            (click)="onLogout()"
          >
            <svg
              class="size-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" x2="9" y1="12" y2="12" />
            </svg>
            <span>Sign Out</span>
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
  readonly buttonVariants = HlmButtonVariant;
  readonly badgeVariants = HlmBadgeVariant;

  async onLogout(): Promise<void> {
    await this.store.logout();
  }
}
