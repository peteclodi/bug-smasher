import { computed, Directive, Input, signal } from '@angular/core';
import { cva } from 'class-variance-authority';
import type { ClassValue } from 'clsx';
import { hlm } from './hlm';

export enum HlmButtonVariant {
  Default = 'default',
  Secondary = 'secondary',
  Outline = 'outline',
  Ghost = 'ghost',
  Destructive = 'destructive',
}

export enum HlmButtonSize {
  Default = 'default',
  Sm = 'sm',
  Icon = 'icon',
}

const buttonVariants = cva(
  'inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        [HlmButtonVariant.Default]: 'bg-primary text-primary-foreground hover:bg-primary/90',
        [HlmButtonVariant.Secondary]:
          'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        [HlmButtonVariant.Outline]:
          'border border-input bg-background text-foreground hover:bg-accent hover:text-accent-foreground',
        [HlmButtonVariant.Ghost]: 'text-foreground hover:bg-accent hover:text-accent-foreground',
        [HlmButtonVariant.Destructive]:
          'border border-destructive/40 bg-destructive/15 text-destructive hover:bg-destructive/25',
      },
      size: {
        [HlmButtonSize.Default]: 'h-9 px-4 py-2',
        [HlmButtonSize.Sm]: 'h-8 rounded-md px-3 text-xs',
        [HlmButtonSize.Icon]: 'size-8',
      },
    },
    defaultVariants: {
      variant: HlmButtonVariant.Default,
      size: HlmButtonSize.Default,
    },
  },
);

@Directive({
  selector: '[hlmBtn]',
  host: {
    '[class]': '_computedClass()',
  },
})
export class HlmButtonDirective {
  private readonly _variant = signal<HlmButtonVariant>(HlmButtonVariant.Default);
  private readonly _size = signal<HlmButtonSize>(HlmButtonSize.Default);
  private readonly _userClass = signal<ClassValue>('');

  @Input()
  set variant(value: HlmButtonVariant) {
    this._variant.set(value);
  }

  @Input()
  set size(value: HlmButtonSize) {
    this._size.set(value);
  }

  @Input('class')
  set userClass(value: ClassValue) {
    this._userClass.set(value);
  }

  protected readonly _computedClass = computed<string>(() =>
    hlm(buttonVariants({ variant: this._variant(), size: this._size() }), this._userClass()),
  );
}
