import { computed, Directive, Input, signal } from '@angular/core';
import { cva } from 'class-variance-authority';
import type { ClassValue } from 'clsx';
import { hlm } from './hlm';

export enum HlmBadgeVariant {
  Default = 'default',
  Secondary = 'secondary',
  Outline = 'outline',
  Destructive = 'destructive',
  Success = 'success',
  Warn = 'warn',
  Info = 'info',
}

const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold transition-colors',
  {
    variants: {
      variant: {
        [HlmBadgeVariant.Default]: 'border-transparent bg-primary text-primary-foreground',
        [HlmBadgeVariant.Secondary]: 'border-border bg-secondary text-secondary-foreground',
        [HlmBadgeVariant.Outline]: 'border-border bg-transparent text-foreground',
        [HlmBadgeVariant.Destructive]: 'border-destructive/45 bg-destructive/15 text-destructive',
        [HlmBadgeVariant.Success]:
          'border-emerald-600/35 bg-emerald-500/15 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-300',
        [HlmBadgeVariant.Warn]:
          'border-amber-600/35 bg-amber-500/15 text-amber-800 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-300',
        [HlmBadgeVariant.Info]:
          'border-sky-600/35 bg-sky-500/15 text-sky-800 dark:border-sky-400/40 dark:bg-sky-500/15 dark:text-sky-300',
      },
    },
    defaultVariants: {
      variant: HlmBadgeVariant.Default,
    },
  },
);

@Directive({
  selector: '[hlmBadge]',
  host: {
    '[class]': '_computedClass()',
  },
})
export class HlmBadgeDirective {
  private readonly _variant = signal<HlmBadgeVariant>(HlmBadgeVariant.Default);
  private readonly _userClass = signal<ClassValue>('');

  @Input()
  set variant(value: HlmBadgeVariant) {
    this._variant.set(value);
  }

  @Input('class')
  set userClass(value: ClassValue) {
    this._userClass.set(value);
  }

  protected readonly _computedClass = computed<string>(() =>
    hlm(badgeVariants({ variant: this._variant() }), this._userClass()),
  );
}
