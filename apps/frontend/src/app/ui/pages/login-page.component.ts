import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { TagModule } from 'primeng/tag';
import { AdminStore } from '../../application/admin.store';
import { ThemeSwitcherComponent } from '../components/theme-switcher.component';

@Component({
  selector: 'bs-login-page',
  imports: [
    FormsModule,
    ButtonModule,
    InputTextModule,
    MessageModule,
    TagModule,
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

        @if (store.authError(); as err) {
          <p-message severity="error" styleClass="w-full mb-4" role="alert">
            <span>{{ err }}</span>
          </p-message>
        }

        <div class="bs-stack">
          <button
            pButton
            type="button"
            icon="pi pi-google"
            label="Continue with Google (Firebase Auth)"
            data-testid="google-signin-btn"
            class="w-full"
            [disabled]="store.authBusy()"
            (click)="onGoogleSignIn()"
          ></button>

          <form class="bs-stack" (ngSubmit)="onEmailPasswordSubmit()">
            <div class="bs-field">
              <label class="bs-label" for="login-email">Admin Email</label>
              <input
                pInputText
                id="login-email"
                name="email"
                type="email"
                autocomplete="username"
                required
                class="w-full"
                [ngModel]="email()"
                (ngModelChange)="email.set($event)"
              />
            </div>

            <div class="bs-field">
              <label class="bs-label" for="login-password">Password</label>
              <input
                pInputText
                id="login-password"
                name="password"
                type="password"
                autocomplete="current-password"
                required
                minlength="8"
                class="w-full"
                [ngModel]="password()"
                (ngModelChange)="password.set($event)"
              />
            </div>

            <button
              pButton
              type="submit"
              severity="secondary"
              [outlined]="true"
              icon="pi pi-sign-in"
              label="Sign In with Email & Password"
              data-testid="email-signin-btn"
              class="w-full"
              [disabled]="store.authBusy() || !email().trim() || password().length < 8"
            ></button>
          </form>

          @if (store.devModeEnabled()) {
            <div class="bs-card bs-elevated-card bs-mt-sm">
              <div class="bs-row-between bs-mb-sm">
                <strong class="bs-text-sm">Local Dev Sandbox Mode</strong>
                <p-tag value="DEV ONLY" severity="warn" />
              </div>
              <div class="bs-stack">
                <div class="bs-field">
                  <label class="bs-label" for="dev-login-email">Sandbox Admin Email</label>
                  <input
                    pInputText
                    id="dev-login-email"
                    name="devEmail"
                    type="email"
                    class="w-full"
                    [ngModel]="devEmail()"
                    (ngModelChange)="devEmail.set($event)"
                  />
                </div>
                <button
                  pButton
                  type="button"
                  severity="secondary"
                  label="Sign In via Local Dev Session"
                  data-testid="dev-signin-btn"
                  class="w-full"
                  [disabled]="store.authBusy() || !devEmail().trim()"
                  (click)="onDevSignIn()"
                ></button>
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
