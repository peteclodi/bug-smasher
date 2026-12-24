import { computed, Injectable, signal } from '@angular/core';

/**
 * Keeps CSRF synchronizer tokens strictly in volatile JS memory.
 * Never persists tokens to persistent browser Web Storage APIs.
 */
@Injectable({ providedIn: 'root' })
export class SecuritySessionState {
  private readonly csrfTokenSignal = signal<string | null>(null);
  private unauthorizedCallback: (() => void) | null = null;

  readonly hasCsrfToken = computed<boolean>(() => this.csrfTokenSignal() !== null);

  getCsrfToken(): string | null {
    return this.csrfTokenSignal();
  }

  setCsrfToken(token: string | null): void {
    const normalized = token && token.trim().length > 0 ? token.trim() : null;
    this.csrfTokenSignal.set(normalized);
  }

  clear(): void {
    this.csrfTokenSignal.set(null);
  }

  registerUnauthorizedHandler(handler: () => void): void {
    this.unauthorizedCallback = handler;
  }

  notifyUnauthorized(): void {
    this.clear();
    if (this.unauthorizedCallback) {
      this.unauthorizedCallback();
    }
  }
}
