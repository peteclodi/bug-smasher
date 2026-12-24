import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { palette, updatePrimaryPalette, usePreset } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';
import Lara from '@primeuix/themes/lara';
import Nora from '@primeuix/themes/nora';
import { ThemeAccentName, ThemeColorMode, ThemePresetName } from '../domain/view-models';

export const THEME_MODE_STORAGE_KEY = 'bs_theme_mode';
export const THEME_PRESET_STORAGE_KEY = 'bs_theme_preset';
export const THEME_ACCENT_STORAGE_KEY = 'bs_theme_accent';
export const DARK_MODE_CLASS_NAME = 'bs-dark';

const PRESET_MAP = {
  [ThemePresetName.Aura]: Aura,
  [ThemePresetName.Lara]: Lara,
  [ThemePresetName.Nora]: Nora,
} as const;

const ACCENT_HEX_MAP: Readonly<Record<ThemeAccentName, string>> = {
  [ThemeAccentName.Teal]: '#14b8a6',
  [ThemeAccentName.Indigo]: '#6366f1',
  [ThemeAccentName.Emerald]: '#10b981',
  [ThemeAccentName.Amber]: '#f59e0b',
  [ThemeAccentName.Rose]: '#f43f5e',
  [ThemeAccentName.Sky]: '#0ea5e9',
};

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

function parsePreset(raw: string | null): ThemePresetName {
  if (raw === ThemePresetName.Lara) {
    return ThemePresetName.Lara;
  }
  if (raw === ThemePresetName.Nora) {
    return ThemePresetName.Nora;
  }
  return ThemePresetName.Aura;
}

function parseAccent(raw: string | null): ThemeAccentName {
  switch (raw) {
    case ThemeAccentName.Indigo:
      return ThemeAccentName.Indigo;
    case ThemeAccentName.Emerald:
      return ThemeAccentName.Emerald;
    case ThemeAccentName.Amber:
      return ThemeAccentName.Amber;
    case ThemeAccentName.Rose:
      return ThemeAccentName.Rose;
    case ThemeAccentName.Sky:
      return ThemeAccentName.Sky;
    default:
      return ThemeAccentName.Teal;
  }
}

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyPrimeThemePreset(presetName: ThemePresetName, accentName: ThemeAccentName): void {
  try {
    usePreset(PRESET_MAP[presetName]);
    const colorScale = palette(ACCENT_HEX_MAP[accentName]);
    updatePrimaryPalette(colorScale);
  } catch {
    // Headless unit tests without PrimeNG config initialized skip style-sheet injection safely.
  }
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly destroyRef = inject(DestroyRef, { optional: true });
  private initialized = false;
  private mediaQuery: MediaQueryList | null = null;
  private mediaListener: ((event: MediaQueryListEvent) => void) | null = null;
  private storageListener: ((event: StorageEvent) => void) | null = null;

  readonly colorMode = signal<ThemeColorMode>(ThemeColorMode.System);
  readonly preset = signal<ThemePresetName>(ThemePresetName.Aura);
  readonly accent = signal<ThemeAccentName>(ThemeAccentName.Teal);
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

  readonly activeModeIcon = computed<string>(() => {
    const mode = this.colorMode();
    if (mode === ThemeColorMode.Light) {
      return 'pi pi-sun';
    }
    if (mode === ThemeColorMode.Dark) {
      return 'pi pi-moon';
    }
    return 'pi pi-desktop';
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
    this.preset.set(parsePreset(readStorage(THEME_PRESET_STORAGE_KEY)));
    this.accent.set(parseAccent(readStorage(THEME_ACCENT_STORAGE_KEY)));

    this.syncDocumentTheme();
    applyPrimeThemePreset(this.preset(), this.accent());

    if (typeof window !== 'undefined') {
      if (typeof window.matchMedia === 'function') {
        this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        this.mediaListener = (event: MediaQueryListEvent): void => {
          // Never remove an explicit user pin when the OS preference changes to match it.
          this.systemPrefersDark.set(event.matches);
          this.syncDocumentTheme();
        };
        this.mediaQuery.addEventListener('change', this.mediaListener);
      }

      this.storageListener = (event: StorageEvent): void => {
        if (event.key === THEME_MODE_STORAGE_KEY) {
          this.colorMode.set(parseColorMode(event.newValue));
          this.syncDocumentTheme();
        } else if (event.key === THEME_PRESET_STORAGE_KEY) {
          this.preset.set(parsePreset(event.newValue));
          applyPrimeThemePreset(this.preset(), this.accent());
        } else if (event.key === THEME_ACCENT_STORAGE_KEY) {
          this.accent.set(parseAccent(event.newValue));
          applyPrimeThemePreset(this.preset(), this.accent());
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

  setPreset(preset: ThemePresetName): void {
    this.preset.set(preset);
    if (preset === ThemePresetName.Aura) {
      removeStorage(THEME_PRESET_STORAGE_KEY);
    } else {
      writeStorage(THEME_PRESET_STORAGE_KEY, preset);
    }
    applyPrimeThemePreset(preset, this.accent());
  }

  setAccent(accent: ThemeAccentName): void {
    this.accent.set(accent);
    if (accent === ThemeAccentName.Teal) {
      removeStorage(THEME_ACCENT_STORAGE_KEY);
    } else {
      writeStorage(THEME_ACCENT_STORAGE_KEY, accent);
    }
    applyPrimeThemePreset(this.preset(), accent);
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
