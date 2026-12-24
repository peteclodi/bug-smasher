import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { TagModule } from 'primeng/tag';
import { ThemeService } from '../../application/theme.service';
import { ThemeAccentName, ThemeColorMode, ThemePresetName } from '../../domain/view-models';

interface AccentOption {
  readonly name: ThemeAccentName;
  readonly label: string;
  readonly swatchClass: string;
}

@Component({
  selector: 'bs-theme-switcher',
  imports: [ButtonModule, TagModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="relative inline-flex flex-col items-stretch">
      <button
        pButton
        type="button"
        severity="secondary"
        [outlined]="true"
        size="small"
        data-testid="theme-switcher-toggle"
        [attr.aria-expanded]="theme.panelOpen()"
        aria-controls="bs-theme-switcher-panel"
        class="w-full justify-between"
        (click)="theme.togglePanel()"
      >
        <span class="inline-flex items-center gap-2">
          <i [class]="theme.activeModeIcon()" aria-hidden="true"></i>
          <span>Theme</span>
        </span>
        <p-tag [value]="theme.preset()" severity="secondary" />
      </button>

      @if (theme.panelOpen()) {
        <section
          id="bs-theme-switcher-panel"
          class="bs-theme-panel"
          role="region"
          aria-label="Theme settings"
          data-testid="theme-switcher-panel"
        >
          <div
            class="flex items-center justify-between gap-2 pb-2 border-b border-[var(--p-content-border-color)]"
          >
            <strong
              class="text-xs font-semibold uppercase tracking-wide text-[var(--p-text-muted-color)]"
            >
              Appearance
            </strong>
            <button
              pButton
              type="button"
              icon="pi pi-times"
              severity="secondary"
              [text]="true"
              size="small"
              aria-label="Close theme settings"
              data-testid="theme-switcher-close"
              (click)="theme.closePanel()"
            ></button>
          </div>

          <div class="space-y-2 pt-2">
            <div class="text-xs font-medium text-[var(--p-text-muted-color)]">Color Mode</div>
            <div class="grid grid-cols-3 gap-1.5" role="group" aria-label="Color mode">
              <button
                pButton
                type="button"
                size="small"
                [severity]="theme.colorMode() === modes.System ? 'primary' : 'secondary'"
                [outlined]="theme.colorMode() !== modes.System"
                data-testid="theme-mode-system"
                [attr.aria-pressed]="theme.colorMode() === modes.System"
                [title]="
                  theme.systemPrefersDark() ? 'System (currently dark)' : 'System (currently light)'
                "
                (click)="theme.setColorMode(modes.System)"
              >
                <i class="pi pi-desktop" aria-hidden="true"></i>
                <span>Sys</span>
              </button>
              <button
                pButton
                type="button"
                size="small"
                [severity]="theme.colorMode() === modes.Light ? 'primary' : 'secondary'"
                [outlined]="theme.colorMode() !== modes.Light"
                data-testid="theme-mode-light"
                [attr.aria-pressed]="theme.colorMode() === modes.Light"
                (click)="theme.setColorMode(modes.Light)"
              >
                <i class="pi pi-sun" aria-hidden="true"></i>
                <span>Light</span>
              </button>
              <button
                pButton
                type="button"
                size="small"
                [severity]="theme.colorMode() === modes.Dark ? 'primary' : 'secondary'"
                [outlined]="theme.colorMode() !== modes.Dark"
                data-testid="theme-mode-dark"
                [attr.aria-pressed]="theme.colorMode() === modes.Dark"
                (click)="theme.setColorMode(modes.Dark)"
              >
                <i class="pi pi-moon" aria-hidden="true"></i>
                <span>Dark</span>
              </button>
            </div>
            <div class="text-[0.7rem] text-[var(--p-text-muted-color)]">
              OS preference: {{ theme.systemPrefersDark() ? 'Dark' : 'Light' }}
            </div>
          </div>

          <div class="space-y-2 pt-3">
            <div class="text-xs font-medium text-[var(--p-text-muted-color)]">PrimeNG Preset</div>
            <div class="grid grid-cols-3 gap-1.5" role="group" aria-label="PrimeNG preset">
              @for (preset of presets; track preset) {
                <button
                  pButton
                  type="button"
                  size="small"
                  [severity]="theme.preset() === preset ? 'primary' : 'secondary'"
                  [outlined]="theme.preset() !== preset"
                  [attr.data-testid]="'theme-preset-' + preset"
                  [attr.aria-pressed]="theme.preset() === preset"
                  (click)="theme.setPreset(preset)"
                >
                  {{ preset[0].toUpperCase() + preset.slice(1) }}
                </button>
              }
            </div>
          </div>

          <div class="space-y-2 pt-3">
            <div class="text-xs font-medium text-[var(--p-text-muted-color)]">Accent Palette</div>
            <div class="flex flex-wrap gap-2" role="group" aria-label="Accent color">
              @for (option of accents; track option.name) {
                <button
                  type="button"
                  class="bs-accent-swatch"
                  [class]="option.swatchClass"
                  [class.bs-swatch-active]="theme.accent() === option.name"
                  [attr.aria-label]="option.label"
                  [attr.aria-pressed]="theme.accent() === option.name"
                  [attr.data-testid]="'theme-accent-' + option.name"
                  [title]="option.label"
                  (click)="theme.setAccent(option.name)"
                ></button>
              }
            </div>
          </div>
        </section>
      }
    </div>
  `,
})
export class ThemeSwitcherComponent {
  readonly theme = inject(ThemeService);
  readonly modes = ThemeColorMode;
  readonly presets: readonly ThemePresetName[] = [
    ThemePresetName.Aura,
    ThemePresetName.Lara,
    ThemePresetName.Nora,
  ];
  readonly accents: readonly AccentOption[] = [
    { name: ThemeAccentName.Teal, label: 'Teal accent', swatchClass: 'bg-teal-500' },
    { name: ThemeAccentName.Indigo, label: 'Indigo accent', swatchClass: 'bg-indigo-500' },
    { name: ThemeAccentName.Emerald, label: 'Emerald accent', swatchClass: 'bg-emerald-500' },
    { name: ThemeAccentName.Amber, label: 'Amber accent', swatchClass: 'bg-amber-500' },
    { name: ThemeAccentName.Rose, label: 'Rose accent', swatchClass: 'bg-rose-500' },
    { name: ThemeAccentName.Sky, label: 'Sky accent', swatchClass: 'bg-sky-500' },
  ];
}
