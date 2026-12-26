import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AdminStore } from '../../application/admin.store';
import { AdminRoute } from '../../domain/view-models';
import { HlmBadgeDirective, HlmBadgeVariant, HlmButtonDirective, HlmButtonVariant } from '../helm';

const COMPACT_MEDIA_QUERY = '(max-width: 959px)';

@Component({
  selector: 'bs-app-shell',
  imports: [
    NgTemplateOutlet,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    HlmButtonDirective,
    HlmBadgeDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #navSidebarContent>
      @if (!isCompactViewport()) {
        <div class="bs-brand">
          <span class="bs-brand-mark" aria-hidden="true">BS</span>
          <div>
            <div class="bs-brand-title">Bug Smasher</div>
            <div class="bs-brand-sub">Multi-Platform Triage &amp; MCP</div>
          </div>
        </div>
      }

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
          (click)="onNavClick()"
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
          (click)="onNavClick()"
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
            (click)="onNavClick()"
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
            (click)="onNavClick()"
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
        <a
          class="bs-nav-link"
          [routerLink]="['/', routes.Settings]"
          routerLinkActive="bs-active"
          ariaCurrentWhenActive="page"
          data-testid="nav-settings"
          (click)="onNavClick()"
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
              <circle cx="12" cy="12" r="3" />
              <path
                d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"
              />
            </svg>
            <span>Settings</span>
          </span>
        </a>
      </nav>

      <div class="bs-sidebar-footer">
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
    </ng-template>

    <div class="bs-shell">
      <a href="#main-content" class="bs-skip-link">Skip to main content</a>

      @if (isCompactViewport()) {
        <header class="bs-mobile-topbar" [class.bs-topbar-hidden]="topbarHidden()">
          <div class="inline-flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              class="bs-mobile-menu-btn"
              aria-label="Open navigation menu"
              aria-controls="mobile-nav-drawer"
              [attr.aria-expanded]="drawerOpen()"
              data-testid="mobile-nav-open-btn"
              (click)="openDrawer()"
            >
              <svg
                class="size-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <line x1="4" x2="20" y1="6" y2="6" />
                <line x1="4" x2="20" y1="12" y2="12" />
                <line x1="4" x2="20" y1="18" y2="18" />
              </svg>
            </button>

            <span class="bs-brand-mark" aria-hidden="true">BS</span>
            <span class="bs-brand-title truncate">Bug Smasher</span>
          </div>

          @if (store.canReadUsers() && store.pendingRequestCount() > 0) {
            <span hlmBadge [variant]="badgeVariants.Warn" data-testid="mobile-pending-badge">
              {{ store.pendingRequestCount() }} pending
            </span>
          }
        </header>

        <dialog
          #mobileNavDrawer
          id="mobile-nav-drawer"
          class="bs-nav-drawer"
          aria-label="Navigation menu"
          (click)="onDrawerClick($event)"
          (cancel)="onDrawerCancel($event)"
        >
          <div #drawerScroller class="bs-nav-drawer-scroller">
            <aside #drawerSheet class="bs-nav-drawer-sheet" aria-label="Mobile navigation">
              <div class="bs-drawer-header">
                <div class="bs-brand bs-px-0">
                  <span class="bs-brand-mark" aria-hidden="true">BS</span>
                  <div>
                    <div class="bs-brand-title">Bug Smasher</div>
                    <div class="bs-brand-sub">Triage &amp; MCP</div>
                  </div>
                </div>
                <button
                  type="button"
                  class="bs-mobile-menu-btn"
                  aria-label="Close navigation menu"
                  data-testid="mobile-nav-close-btn"
                  autofocus
                  (click)="closeDrawer()"
                >
                  <svg
                    class="size-5"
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
              </div>
              <ng-container *ngTemplateOutlet="navSidebarContent" />
            </aside>
          </div>
        </dialog>
      } @else {
        <aside class="bs-sidebar" aria-label="Admin navigation">
          <ng-container *ngTemplateOutlet="navSidebarContent" />
        </aside>
      }

      <main id="main-content" tabindex="-1" class="bs-main">
        <router-outlet />
      </main>
    </div>
  `,
})
export class AppShellComponent {
  readonly store = inject(AdminStore);
  private readonly destroyRef = inject(DestroyRef);
  readonly routes = AdminRoute;
  readonly buttonVariants = HlmButtonVariant;
  readonly badgeVariants = HlmBadgeVariant;

  readonly isCompactViewport = signal<boolean>(this.readIsCompact());
  readonly drawerOpen = signal<boolean>(false);
  readonly topbarHidden = signal<boolean>(false);

  private readonly drawerRef = viewChild<ElementRef<HTMLDialogElement>>('mobileNavDrawer');
  private readonly scrollerRef = viewChild<ElementRef<HTMLElement>>('drawerScroller');
  private readonly sheetRef = viewChild<ElementRef<HTMLElement>>('drawerSheet');

  private observer: IntersectionObserver | null = null;
  private scrollFallbackCleanup: (() => void) | null = null;

  constructor() {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mql = window.matchMedia(COMPACT_MEDIA_QUERY);
      this.isCompactViewport.set(mql.matches);
      const onChange = (event: MediaQueryListEvent): void => {
        this.isCompactViewport.set(event.matches);
        if (!event.matches) {
          this.drawerOpen.set(false);
          this.topbarHidden.set(false);
        }
      };
      mql.addEventListener('change', onChange);
      this.destroyRef.onDestroy(() => {
        mql.removeEventListener('change', onChange);
      });

      const supportsScrollState =
        typeof CSS !== 'undefined' &&
        typeof CSS.supports === 'function' &&
        CSS.supports('container-type', 'scroll-state');
      if (!supportsScrollState) {
        let lastY = window.scrollY;
        const onWindowScroll = (): void => {
          if (!this.isCompactViewport()) {
            this.topbarHidden.set(false);
            return;
          }
          const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          const y = Math.max(0, Math.min(window.scrollY, maxY));
          if (y === lastY) {
            return;
          }
          this.topbarHidden.set(y > lastY && y > 56);
          lastY = y;
        };
        window.addEventListener('scroll', onWindowScroll, { passive: true });
        this.destroyRef.onDestroy(() => {
          window.removeEventListener('scroll', onWindowScroll);
        });
      }
    }

    effect(() => {
      const drawer = this.drawerRef()?.nativeElement;
      const scroller = this.scrollerRef()?.nativeElement;
      const sheet = this.sheetRef()?.nativeElement;

      this.teardownDrawerObservers();
      if (!drawer || !scroller || !sheet) {
        return;
      }

      if (typeof IntersectionObserver !== 'undefined') {
        const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 412;
        const visibleThreshold = 1 / vw;
        this.observer = new IntersectionObserver(
          (entries) => {
            const entry = entries.at(-1);
            if (!entry) {
              return;
            }
            if (entry.intersectionRatio < visibleThreshold && drawer.open) {
              drawer.close();
              this.drawerOpen.set(false);
            } else if (entry.intersectionRatio === 1) {
              this.drawerOpen.set(true);
            }
          },
          { root: drawer, threshold: [visibleThreshold, 1] },
        );
        this.observer.observe(sheet);
      }

      const supportsScrollTimeline =
        typeof CSS !== 'undefined' &&
        typeof CSS.supports === 'function' &&
        CSS.supports('animation-timeline: scroll()');
      if (!supportsScrollTimeline) {
        const onScroll = (): void => {
          const width = sheet.offsetWidth || 1;
          const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / width));
          drawer.style.setProperty('--drawer-backdrop', String(ratio));
        };
        scroller.addEventListener('scroll', onScroll, { passive: true });
        this.scrollFallbackCleanup = () => {
          scroller.removeEventListener('scroll', onScroll);
        };
      }
    });

    this.destroyRef.onDestroy(() => {
      this.teardownDrawerObservers();
    });
  }

  private readIsCompact(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(COMPACT_MEDIA_QUERY).matches;
  }

  private teardownDrawerObservers(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.scrollFallbackCleanup?.();
    this.scrollFallbackCleanup = null;
  }

  async openDrawer(): Promise<void> {
    const drawer = this.drawerRef()?.nativeElement;
    const scroller = this.scrollerRef()?.nativeElement;
    if (!drawer || !scroller) {
      return;
    }
    if (!drawer.open && typeof drawer.showModal === 'function') {
      drawer.showModal();
    }
    this.drawerOpen.set(true);

    const supportsInitialTarget =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('scroll-initial-target', 'nearest');
    if (!supportsInitialTarget) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' as ScrollBehavior });
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
    }
    scroller.scrollTo({ left: 0, behavior: 'auto' });
  }

  closeDrawer(): void {
    const drawer = this.drawerRef()?.nativeElement;
    const scroller = this.scrollerRef()?.nativeElement;
    if (!drawer || !scroller || !drawer.open) {
      this.drawerOpen.set(false);
      return;
    }
    const width = scroller.offsetWidth;
    if (width <= 0 || typeof IntersectionObserver === 'undefined') {
      drawer.close();
      this.drawerOpen.set(false);
      return;
    }
    scroller.scrollTo({ left: width, behavior: 'auto' });
    // Safety net for reduced-motion / synthetic browsers that may not deliver final IO callback promptly.
    setTimeout(() => {
      if (drawer.open && scroller.scrollLeft >= width * 0.9) {
        drawer.close();
        this.drawerOpen.set(false);
      }
    }, 350);
  }

  onDrawerClick(event: MouseEvent): void {
    const sheet = this.sheetRef()?.nativeElement;
    if (sheet && !sheet.contains(event.target as Node)) {
      this.closeDrawer();
    }
  }

  onDrawerCancel(event: Event): void {
    if (event.cancelable) {
      event.preventDefault();
      this.closeDrawer();
    }
  }

  onNavClick(): void {
    if (this.isCompactViewport()) {
      const drawer = this.drawerRef()?.nativeElement;
      if (drawer?.open) {
        drawer.close();
      }
      this.drawerOpen.set(false);
    }
  }

  async onLogout(): Promise<void> {
    this.onNavClick();
    await this.store.logout();
  }
}
