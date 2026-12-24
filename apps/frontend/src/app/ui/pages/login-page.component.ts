import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminStore } from '../../application/admin.store';
import { ThemeSwitcherComponent } from '../components/theme-switcher.component';
import {
  HlmAlertDirective,
  HlmAlertVariant,
  HlmBadgeDirective,
  HlmBadgeVariant,
  HlmButtonDirective,
  HlmButtonVariant,
  HlmInputDirective,
} from '../helm';

@Component({
  selector: 'bs-login-page',
  imports: [
    FormsModule,
    HlmButtonDirective,
    HlmInputDirective,
    HlmAlertDirective,
    HlmBadgeDirective,
    ThemeSwitcherComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bs-login-theme-corner">
      <bs-theme-switcher />
    </div>

    <div class="bs-login-wrap">
      <section class="bs-card bs-login-card" aria-labelledby="login-heading">
        <div class="bs-brand bs-px-0 bs-mb-md">
          <span class="bs-brand-mark" aria-hidden="true">BS</span>
          <div>
            <h1 id="login-heading" class="bs-page-title bs-title-md">Bug Smasher Admin</h1>
            <p class="bs-brand-sub bs-m-0">
              HttpOnly BFF session authentication &bull; Zero browser token storage
            </p>
          </div>
        </div>

        @if (store.authPendingNotice(); as pendingMsg) {
          <div
            hlmAlert
            [variant]="alertVariants.Default"
            class="mb-4 border-amber-500/45 bg-amber-500/10"
            role="status"
            data-testid="access-request-pending-banner"
          >
            <svg
              class="mt-0.5 size-4 shrink-0 text-amber-500"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            <div class="space-y-1">
              <strong class="block text-sm font-semibold">Access Request Pending</strong>
              <span class="block text-xs text-muted-foreground">{{ pendingMsg }}</span>
            </div>
          </div>
        }

        @if (store.authError(); as err) {
          <div hlmAlert [variant]="alertVariants.Destructive" class="mb-4" role="alert">
            <svg
              class="mt-0.5 size-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" x2="12" y1="8" y2="12" />
              <line x1="12" x2="12.01" y1="16" y2="16" />
            </svg>
            <span>{{ err }}</span>
          </div>
        }

        <div class="bs-stack">
          <button
            hlmBtn
            type="button"
            data-testid="google-signin-btn"
            class="w-full"
            [disabled]="store.authBusy()"
            (click)="onGoogleSignIn()"
          >
            <svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path
                d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z"
              />
            </svg>
            <span>Continue with Google (Firebase Auth)</span>
          </button>

          <form class="bs-stack" (ngSubmit)="onEmailPasswordSubmit()">
            <div class="bs-field">
              <label class="bs-label" for="login-email">Admin Email</label>
              <input
                hlmInput
                id="login-email"
                name="email"
                type="email"
                autocomplete="username"
                required
                [ngModel]="email()"
                (ngModelChange)="email.set($event)"
              />
            </div>

            <div class="bs-field">
              <label class="bs-label" for="login-password">Password</label>
              <input
                hlmInput
                id="login-password"
                name="password"
                type="password"
                autocomplete="current-password"
                required
                minlength="8"
                [ngModel]="password()"
                (ngModelChange)="password.set($event)"
              />
            </div>

            <button
              hlmBtn
              type="submit"
              [variant]="buttonVariants.Outline"
              data-testid="email-signin-btn"
              class="w-full"
              [disabled]="store.authBusy() || !email().trim() || password().length < 8"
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
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                <polyline points="10 17 15 12 10 7" />
                <line x1="15" x2="3" y1="12" y2="12" />
              </svg>
              <span>Sign In with Email &amp; Password</span>
            </button>
          </form>

          @if (store.devModeEnabled()) {
            <div class="bs-card bs-elevated-card bs-mt-sm">
              <div class="bs-row-between bs-mb-sm">
                <strong class="bs-text-sm">Local Dev Sandbox Mode</strong>
                <span hlmBadge [variant]="badgeVariants.Warn">DEV ONLY</span>
              </div>
              <div class="bs-stack">
                <div class="bs-field">
                  <label class="bs-label" for="dev-login-email">Sandbox Admin Email</label>
                  <input
                    hlmInput
                    id="dev-login-email"
                    name="devEmail"
                    type="email"
                    [ngModel]="devEmail()"
                    (ngModelChange)="devEmail.set($event)"
                  />
                </div>
                <button
                  hlmBtn
                  type="button"
                  [variant]="buttonVariants.Secondary"
                  data-testid="dev-signin-btn"
                  class="w-full"
                  [disabled]="store.authBusy() || !devEmail().trim()"
                  (click)="onDevSignIn()"
                >
                  Sign In via Local Dev Session
                </button>
              </div>
            </div>
          }
        </div>
      </section>
    </div>
  `,
})
export class LoginPageComponent {
  readonly store = inject(AdminStore);
  readonly email = signal<string>('');
  readonly password = signal<string>('');
  readonly devEmail = signal<string>('pete@bugsmasher.dev');
  readonly buttonVariants = HlmButtonVariant;
  readonly badgeVariants = HlmBadgeVariant;
  readonly alertVariants = HlmAlertVariant;

  async onGoogleSignIn(): Promise<void> {
    await this.store.signInWithGoogle();
  }

  async onEmailPasswordSubmit(): Promise<void> {
    await this.store.signInWithEmailPassword(this.email(), this.password());
  }

  async onDevSignIn(): Promise<void> {
    await this.store.signInDevLocal(this.devEmail());
  }
}
