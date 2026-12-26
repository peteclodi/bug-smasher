import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  Input,
  signal,
  viewChild,
} from '@angular/core';
import { BrnToggleGroupImports, type ToggleValue } from '@spartan-ng/brain/toggle-group';
import { ThemeService } from '../../application/theme.service';
import { ThemeColorMode } from '../../domain/view-models';
import {
  HlmBadgeDirective,
  HlmBadgeVariant,
  HlmButtonDirective,
  HlmButtonSize,
  HlmButtonVariant,
} from '../helm';
import { hasOpenModalDialog, isPlainEscape } from '../keyboard-shortcuts';

@Component({
  selector: 'bs-theme-switcher',
  imports: [BrnToggleGroupImports, HlmButtonDirective, HlmBadgeDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'onDocumentKeydown($event)',
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
  },
  template: `
    @if (isInline()) {
      <div class="space-y-3" data-testid="theme-switcher-inline">
        <div
          brnToggleGroup
          type="single"
          class="grid max-w-md grid-cols-3 gap-2"
          role="group"
          aria-label="Color mode"
          [value]="theme.colorMode()"
          (valueChange)="onModeChange($event)"
        >
          <button
            hlmBtn
            brnToggleGroupItem
            type="button"
            [variant]="
              theme.colorMode() === modes.System ? buttonVariants.Default : buttonVariants.Outline
            "
            [value]="modes.System"
            data-testid="theme-mode-system"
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
              <rect width="20" height="14" x="2" y="3" rx="2" />
              <path d="M8 21h8" />
              <path d="M12 17v4" />
            </svg>
            <span>System</span>
          </button>
          <button
            hlmBtn
            brnToggleGroupItem
            type="button"
            [variant]="
              theme.colorMode() === modes.Light ? buttonVariants.Default : buttonVariants.Outline
            "
            [value]="modes.Light"
            data-testid="theme-mode-light"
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
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2" />
              <path d="M12 20v2" />
              <path d="m4.93 4.93 1.41 1.41" />
              <path d="m17.66 17.66 1.41 1.41" />
              <path d="M2 12h2" />
              <path d="M20 12h2" />
              <path d="m6.34 17.66-1.41 1.41" />
              <path d="m19.07 4.93-1.41 1.41" />
            </svg>
            <span>Light</span>
          </button>
          <button
            hlmBtn
            brnToggleGroupItem
            type="button"
            [variant]="
              theme.colorMode() === modes.Dark ? buttonVariants.Default : buttonVariants.Outline
            "
            [value]="modes.Dark"
            data-testid="theme-mode-dark"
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
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
            </svg>
            <span>Dark</span>
          </button>
        </div>
        <div class="text-xs text-muted-foreground" data-testid="theme-os-preference">
          OS preference: {{ theme.systemPrefersDark() ? 'Dark' : 'Light' }} &bull; Active:
          {{ theme.activeModeLabel() }}
        </div>
      </div>
    } @else {
      <div class="relative flex w-full flex-col items-stretch">
        <button
          #toggleBtn
          hlmBtn
          type="button"
          [variant]="buttonVariants.Outline"
          [size]="buttonSizes.Sm"
          data-testid="theme-switcher-toggle"
          [attr.aria-expanded]="theme.panelOpen()"
          aria-controls="bs-theme-switcher-panel"
          class="w-full justify-between"
          (click)="theme.togglePanel()"
        >
          <span class="inline-flex items-center gap-2">
            @if (theme.colorMode() === modes.Light) {
              <svg
                class="size-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2" />
                <path d="M12 20v2" />
                <path d="m4.93 4.93 1.41 1.41" />
                <path d="m17.66 17.66 1.41 1.41" />
                <path d="M2 12h2" />
                <path d="M20 12h2" />
                <path d="m6.34 17.66-1.41 1.41" />
                <path d="m19.07 4.93-1.41 1.41" />
              </svg>
            } @else if (theme.colorMode() === modes.Dark) {
              <svg
                class="size-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
              </svg>
            } @else {
              <svg
                class="size-3.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <rect width="20" height="14" x="2" y="3" rx="2" />
                <path d="M8 21h8" />
                <path d="M12 17v4" />
              </svg>
            }
            <span>Theme</span>
          </span>
          <span hlmBadge [variant]="badgeVariants.Secondary" data-testid="theme-active-mode-badge">
            {{ theme.activeModeLabel() }}
          </span>
        </button>

        @if (theme.panelOpen()) {
          <section
            id="bs-theme-switcher-panel"
            class="bs-theme-panel"
            role="region"
            aria-label="Theme settings"
            data-testid="theme-switcher-panel"
          >
            <div class="flex items-center justify-between gap-2 border-b border-border pb-2">
              <strong class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Appearance
              </strong>
              <button
                hlmBtn
                type="button"
                [variant]="buttonVariants.Ghost"
                [size]="buttonSizes.Icon"
                aria-label="Close theme settings"
                data-testid="theme-switcher-close"
                (click)="theme.closePanel()"
              >
                <svg
                  class="size-3.5"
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

            <div class="space-y-2 pt-3">
              <div class="text-xs font-medium text-muted-foreground">Color Mode</div>
              <div
                brnToggleGroup
                type="single"
                class="grid grid-cols-3 gap-1.5"
                role="group"
                aria-label="Color mode"
                [value]="theme.colorMode()"
                (valueChange)="onModeChange($event)"
              >
                <button
                  hlmBtn
                  brnToggleGroupItem
                  type="button"
                  [size]="buttonSizes.Sm"
                  [variant]="
                    theme.colorMode() === modes.System
                      ? buttonVariants.Default
                      : buttonVariants.Outline
                  "
                  [value]="modes.System"
                  data-testid="theme-mode-system"
                  [title]="
                    theme.systemPrefersDark()
                      ? 'System (currently dark)'
                      : 'System (currently light)'
                  "
                  class="px-2"
                >
                  <svg
                    class="size-3.5 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <rect width="20" height="14" x="2" y="3" rx="2" />
                    <path d="M8 21h8" />
                    <path d="M12 17v4" />
                  </svg>
                  <span>Sys</span>
                </button>
                <button
                  hlmBtn
                  brnToggleGroupItem
                  type="button"
                  [size]="buttonSizes.Sm"
                  [variant]="
                    theme.colorMode() === modes.Light
                      ? buttonVariants.Default
                      : buttonVariants.Outline
                  "
                  [value]="modes.Light"
                  data-testid="theme-mode-light"
                  class="px-2"
                >
                  <svg
                    class="size-3.5 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2" />
                    <path d="M12 20v2" />
                    <path d="m4.93 4.93 1.41 1.41" />
                    <path d="m17.66 17.66 1.41 1.41" />
                    <path d="M2 12h2" />
                    <path d="M20 12h2" />
                    <path d="m6.34 17.66-1.41 1.41" />
                    <path d="m19.07 4.93-1.41 1.41" />
                  </svg>
                  <span>Light</span>
                </button>
                <button
                  hlmBtn
                  brnToggleGroupItem
                  type="button"
                  [size]="buttonSizes.Sm"
                  [variant]="
                    theme.colorMode() === modes.Dark
                      ? buttonVariants.Default
                      : buttonVariants.Outline
                  "
                  [value]="modes.Dark"
                  data-testid="theme-mode-dark"
                  class="px-2"
                >
                  <svg
                    class="size-3.5 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                  </svg>
                  <span>Dark</span>
                </button>
              </div>
              <div class="text-xs text-muted-foreground" data-testid="theme-os-preference">
                OS preference: {{ theme.systemPrefersDark() ? 'Dark' : 'Light' }}
              </div>
            </div>
          </section>
        }
      </div>
    }
  `,
})
export class ThemeSwitcherComponent {
  readonly theme = inject(ThemeService);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly toggleBtn = viewChild<ElementRef<HTMLButtonElement>>('toggleBtn');
  protected readonly isInline = signal<boolean>(false);

  @Input()
  set inline(value: boolean) {
    this.isInline.set(value);
  }

  readonly modes = ThemeColorMode;
  readonly buttonVariants = HlmButtonVariant;
  readonly buttonSizes = HlmButtonSize;
  readonly badgeVariants = HlmBadgeVariant;

  onDocumentKeydown(event: KeyboardEvent): void {
    if (!this.theme.panelOpen() || !isPlainEscape(event) || hasOpenModalDialog()) {
      return;
    }
    event.preventDefault();
    this.theme.closePanel();
    this.toggleBtn()?.nativeElement.focus();
  }

  onDocumentPointerDown(event: PointerEvent): void {
    if (!this.theme.panelOpen()) {
      return;
    }
    const target = event.target;
    if (target instanceof Node && !this.hostRef.nativeElement.contains(target)) {
      this.theme.closePanel();
    }
  }

  onModeChange(value: ToggleValue<ThemeColorMode>): void {
    if (
      value === ThemeColorMode.System ||
      value === ThemeColorMode.Light ||
      value === ThemeColorMode.Dark
    ) {
      this.theme.setColorMode(value);
    }
  }
}
