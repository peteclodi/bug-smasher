// @vitest-environment jsdom
import '@angular/compiler';
import { Injector } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThemeAccentName, ThemeColorMode, ThemePresetName } from '../domain/view-models';
import {
  DARK_MODE_CLASS_NAME,
  THEME_ACCENT_STORAGE_KEY,
  THEME_MODE_STORAGE_KEY,
  THEME_PRESET_STORAGE_KEY,
  ThemeService,
} from './theme.service';

describe('ThemeService', () => {
  let service: ThemeService;

  beforeEach(() => {
    localStorage.clear();
    document.head.replaceChildren();
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'color-scheme');
    meta.setAttribute('content', 'light dark');
    document.head.appendChild(meta);
    document.documentElement.classList.remove(DARK_MODE_CLASS_NAME);

    const injector = Injector.create({
      providers: [{ provide: ThemeService, useClass: ThemeService }],
    });
    service = injector.get(ThemeService);
    service.initialize();
  });

  afterEach(() => {
    service.dispose();
    localStorage.clear();
  });

  it('keeps localStorage clean on default System + Aura + Teal initialization', () => {
    expect(service.colorMode()).toBe(ThemeColorMode.System);
    expect(service.preset()).toBe(ThemePresetName.Aura);
    expect(service.accent()).toBe(ThemeAccentName.Teal);
    expect(localStorage.length).toBe(0);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    expect(meta?.getAttribute('content')).toBe('light dark');
  });

  it('switches Light / Dark / System modes and syncs meta color-scheme + .bs-dark class', () => {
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

  it('persists Lara/Nora preset & accent changes and clears when returning to Aura/Teal', () => {
    service.setPreset(ThemePresetName.Lara);
    expect(localStorage.getItem(THEME_PRESET_STORAGE_KEY)).toBe(ThemePresetName.Lara);
    service.setPreset(ThemePresetName.Nora);
    expect(localStorage.getItem(THEME_PRESET_STORAGE_KEY)).toBe(ThemePresetName.Nora);
    service.setPreset(ThemePresetName.Aura);
    expect(localStorage.getItem(THEME_PRESET_STORAGE_KEY)).toBeNull();

    service.setAccent(ThemeAccentName.Indigo);
    expect(localStorage.getItem(THEME_ACCENT_STORAGE_KEY)).toBe(ThemeAccentName.Indigo);
    service.setAccent(ThemeAccentName.Teal);
    expect(localStorage.getItem(THEME_ACCENT_STORAGE_KEY)).toBeNull();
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
        key: THEME_PRESET_STORAGE_KEY,
        newValue: ThemePresetName.Lara,
      }),
    );
    expect(service.preset()).toBe(ThemePresetName.Lara);
  });
});
