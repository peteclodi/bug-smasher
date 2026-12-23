import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminStore } from '../../application/admin.store';

@Component({
  selector: 'bs-login-page',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bs-login-wrap">
      <section class="bs-card bs-login-card" aria-labelledby="login-heading">
        <div class="bs-brand" style="padding-inline: 0; margin-block-end: 1rem">
          <span class="bs-brand-mark" aria-hidden="true">BS</span>
          <div>
            <h1 id="login-heading" class="bs-page-title" style="font-size: 1.25rem">
              Bug Smasher Admin
            </h1>
            <p class="bs-brand-sub" style="margin: 0">
              HttpOnly BFF session authentication &bull; Zero browser token storage
            </p>
          </div>
        </div>

        @if (store.authError(); as err) {
          <div class="bs-banner bs-banner-danger" role="alert" style="margin-block-end: 1rem">
            <span>{{ err }}</span>
          </div>
        }

        <div class="bs-stack">
          <button
            type="button"
            class="bs-btn bs-btn-primary"
            data-testid="google-signin-btn"
            [disabled]="store.authBusy()"
            (click)="onGoogleSignIn()"
          >
            Continue with Google (Firebase Auth)
          </button>

          <form class="bs-stack" (ngSubmit)="onEmailPasswordSubmit()">
            <div class="bs-field">
              <label class="bs-label" for="login-email">Admin Email</label>
              <input
                id="login-email"
                name="email"
                type="email"
                autocomplete="username"
                required
                class="bs-input"
                [ngModel]="email()"
                (ngModelChange)="email.set($event)"
              />
            </div>

            <div class="bs-field">
              <label class="bs-label" for="login-password">Password</label>
              <input
                id="login-password"
                name="password"
                type="password"
                autocomplete="current-password"
                required
                minlength="8"
                class="bs-input"
                [ngModel]="password()"
                (ngModelChange)="password.set($event)"
              />
            </div>

            <button
              type="submit"
              class="bs-btn"
              data-testid="email-signin-btn"
              [disabled]="store.authBusy() || !email().trim() || password().length < 8"
            >
              Sign In with Email &amp; Password
            </button>
          </form>

          @if (store.devModeEnabled()) {
            <div
              class="bs-card"
              style="background-color: var(--bs-bg-elevated); margin-block-start: 0.5rem"
            >
              <div class="bs-row-between" style="margin-block-end: 0.6rem">
                <strong style="font-size: 0.84rem">Local Dev Sandbox Mode</strong>
                <span class="bs-badge bs-badge-warn">DEV ONLY</span>
              </div>
              <div class="bs-stack">
                <div class="bs-field">
                  <label class="bs-label" for="dev-login-email">Sandbox Admin Email</label>
                  <input
                    id="dev-login-email"
                    name="devEmail"
                    type="email"
                    class="bs-input"
                    [ngModel]="devEmail()"
                    (ngModelChange)="devEmail.set($event)"
                  />
                </div>
                <button
                  type="button"
                  class="bs-btn"
                  data-testid="dev-signin-btn"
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
