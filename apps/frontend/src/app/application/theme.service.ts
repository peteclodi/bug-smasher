import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { ThemeColorMode } from '../domain/view-models';

export const THEME_MODE_STORAGE_KEY = 'bs_theme_mode';
export const DARK_MODE_CLASS_NAME = 'dark';

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota/blocked-site errors so theme still updates in memory.
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota/blocked-site errors.
  }
}

function parseColorMode(raw: string | null): ThemeColorMode {
  if (raw === ThemeColorMode.Light) {
    return ThemeColorMode.Light;
  }
  if (raw === ThemeColorMode.Dark) {
    return ThemeColorMode.Dark;
  }
  return ThemeColorMode.System;
}

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly destroyRef = inject(DestroyRef, { optional: true });
  private initialized = false;
  private mediaQuery: MediaQueryList | null = null;
  private mediaListener: ((event: MediaQueryListEvent) => void) | null = null;
  private storageListener: ((event: StorageEvent) => void) | null = null;

  readonly colorMode = signal<ThemeColorMode>(ThemeColorMode.System);
  readonly systemPrefersDark = signal<boolean>(true);
  readonly panelOpen = signal<boolean>(false);

  readonly resolvedIsDark = computed<boolean>(() => {
    const mode = this.colorMode();
    if (mode === ThemeColorMode.Dark) {
      return true;
    }
    if (mode === ThemeColorMode.Light) {
      return false;
    }
    return this.systemPrefersDark();
  });

  readonly activeModeLabel = computed<string>(() => {
    const mode = this.colorMode();
    if (mode === ThemeColorMode.Light) {
      return 'Light';
    }
    if (mode === ThemeColorMode.Dark) {
      return 'Dark';
    }
    return 'System';
  });

  constructor() {
    this.destroyRef?.onDestroy(() => this.dispose());
  }

  initialize(): void {
    if (this.initialized) {
      return;
    }
    this.initialized = true;

    this.systemPrefersDark.set(readSystemPrefersDark());
    this.colorMode.set(parseColorMode(readStorage(THEME_MODE_STORAGE_KEY)));

    this.syncDocumentTheme();

    if (typeof window !== 'undefined') {
      if (typeof window.matchMedia === 'function') {
        this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        this.mediaListener = (event: MediaQueryListEvent): void => {
          // Never remove an explicit user choice when the OS preference changes to match it.
          this.systemPrefersDark.set(event.matches);
          this.syncDocumentTheme();
        };
        this.mediaQuery.addEventListener('change', this.mediaListener);
      }

      this.storageListener = (event: StorageEvent): void => {
        if (event.key === THEME_MODE_STORAGE_KEY) {
          this.colorMode.set(parseColorMode(event.newValue));
          this.syncDocumentTheme();
        }
      };
      window.addEventListener('storage', this.storageListener);
    }
  }

  setColorMode(mode: ThemeColorMode): void {
    this.colorMode.set(mode);
    if (mode === ThemeColorMode.System) {
      removeStorage(THEME_MODE_STORAGE_KEY);
    } else {
      writeStorage(THEME_MODE_STORAGE_KEY, mode);
    }
    this.syncDocumentTheme();
  }

  togglePanel(): void {
    this.panelOpen.update((open) => !open);
  }

  closePanel(): void {
    this.panelOpen.set(false);
  }

  syncDocumentTheme(): void {
    if (typeof document === 'undefined') {
      return;
    }
    const mode = this.colorMode();
    const metaContent =
      mode === ThemeColorMode.Light
        ? 'light'
        : mode === ThemeColorMode.Dark
          ? 'dark'
          : 'light dark';

    let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (!meta && document.head) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'color-scheme');
      document.head.appendChild(meta);
    }
    if (meta) {
      meta.setAttribute('content', metaContent);
    }

    document.documentElement.classList.toggle(DARK_MODE_CLASS_NAME, this.resolvedIsDark());
  }

  dispose(): void {
    if (this.mediaQuery && this.mediaListener) {
      this.mediaQuery.removeEventListener('change', this.mediaListener);
      this.mediaQuery = null;
      this.mediaListener = null;
    }
    if (this.storageListener && typeof window !== 'undefined') {
      window.removeEventListener('storage', this.storageListener);
      this.storageListener = null;
    }
    this.initialized = false;
  }
}
