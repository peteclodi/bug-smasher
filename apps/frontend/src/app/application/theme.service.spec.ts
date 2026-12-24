// @vitest-environment jsdom
import '@angular/compiler';
import { Injector } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeColorMode } from '../domain/view-models';
import { DARK_MODE_CLASS_NAME, THEME_MODE_STORAGE_KEY, ThemeService } from './theme.service';

describe('ThemeService', () => {
  let service: ThemeService;
  let mediaListeners: Array<(event: MediaQueryListEvent) => void>;
  let originalMatchMedia: typeof window.matchMedia | undefined;

  beforeEach(() => {
    localStorage.clear();
    document.head.replaceChildren();
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'color-scheme');
    meta.setAttribute('content', 'light dark');
    document.head.appendChild(meta);
    document.documentElement.classList.remove(DARK_MODE_CLASS_NAME);

    mediaListeners = [];
    originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void): void => {
          mediaListeners.push(listener);
        },
        removeEventListener: (
          _type: string,
          listener: (event: MediaQueryListEvent) => void,
        ): void => {
          mediaListeners = mediaListeners.filter((item) => item !== listener);
        },
      })),
    });

    const injector = Injector.create({
      providers: [{ provide: ThemeService, useClass: ThemeService }],
    });
    service = injector.get(ThemeService);
    service.initialize();
  });

  afterEach(() => {
    service.dispose();
    localStorage.clear();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it('keeps localStorage clean on default System initialization', () => {
    expect(service.colorMode()).toBe(ThemeColorMode.System);
    expect(service.activeModeLabel()).toBe('System');
    expect(localStorage.length).toBe(0);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    expect(meta?.getAttribute('content')).toBe('light dark');
    expect(document.documentElement.classList.contains(DARK_MODE_CLASS_NAME)).toBe(true);
  });

  it('switches Light / Dark / System modes and syncs meta color-scheme + .dark class', () => {
    service.setColorMode(ThemeColorMode.Light);
    expect(localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe(ThemeColorMode.Light);
    expect(document.documentElement.classList.contains(DARK_MODE_CLASS_NAME)).toBe(false);
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('light');

    service.setColorMode(ThemeColorMode.Dark);
    expect(localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe(ThemeColorMode.Dark);
    expect(document.documentElement.classList.contains(DARK_MODE_CLASS_NAME)).toBe(true);
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('dark');

    service.setColorMode(ThemeColorMode.System);
    expect(localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBeNull();
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('light dark');
  });

  it('reacts to OS prefers-color-scheme changes without overriding explicit user selection', () => {
    expect(mediaListeners.length).toBe(1);
    mediaListeners[0]?.({ matches: false } as MediaQueryListEvent);
    expect(service.systemPrefersDark()).toBe(false);
    expect(document.documentElement.classList.contains(DARK_MODE_CLASS_NAME)).toBe(false);

    service.setColorMode(ThemeColorMode.Dark);
    mediaListeners[0]?.({ matches: true } as MediaQueryListEvent);
    expect(service.colorMode()).toBe(ThemeColorMode.Dark);
    expect(localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe(ThemeColorMode.Dark);
    expect(document.documentElement.classList.contains(DARK_MODE_CLASS_NAME)).toBe(true);
  });

  it('syncs theme across browser tabs on storage events', () => {
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: THEME_MODE_STORAGE_KEY,
        newValue: ThemeColorMode.Light,
      }),
    );
    expect(service.colorMode()).toBe(ThemeColorMode.Light);
    expect(document.documentElement.classList.contains(DARK_MODE_CLASS_NAME)).toBe(false);

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: THEME_MODE_STORAGE_KEY,
        newValue: null,
      }),
    );
    expect(service.colorMode()).toBe(ThemeColorMode.System);
  });
});
