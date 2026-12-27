import { computed, Directive, Input, signal } from '@angular/core';
import { cva } from 'class-variance-authority';
import type { ClassValue } from 'clsx';
import { hlm } from './hlm';

export enum HlmAlertVariant {
  Default = 'default',
  Destructive = 'destructive',
}

const alertVariants = cva(
  'relative flex w-full items-start gap-2.5 rounded-lg border px-4 py-3 text-sm',
  {
    variants: {
      variant: {
        [HlmAlertVariant.Default]: 'border-border bg-card text-card-foreground',
        [HlmAlertVariant.Destructive]: 'border-destructive/50 bg-destructive/12 text-destructive',
      },
    },
    defaultVariants: {
      variant: HlmAlertVariant.Default,
    },
  },
);

@Directive({
  selector: '[hlmAlert]',
  host: {
    '[class]': '_computedClass()',
  },
})
export class HlmAlertDirective {
  private readonly _variant = signal<HlmAlertVariant>(HlmAlertVariant.Default);
  private readonly _userClass = signal<ClassValue>('');

  @Input()
  set variant(value: HlmAlertVariant) {
    this._variant.set(value);
  }

  @Input('class')
  set userClass(value: ClassValue) {
    this._userClass.set(value);
  }

  protected readonly _computedClass = computed<string>(() =>
    hlm(alertVariants({ variant: this._variant() }), this._userClass()),
  );
}
