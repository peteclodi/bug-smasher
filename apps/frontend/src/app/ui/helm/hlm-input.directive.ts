import { computed, Directive, Input, signal } from '@angular/core';
import { cva } from 'class-variance-authority';
import type { ClassValue } from 'clsx';
import { hlm } from './hlm';

export enum HlmInputSize {
  Default = 'default',
  Sm = 'sm',
}

const inputVariants = cva(
  'flex w-full rounded-md border border-input bg-background text-foreground shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50',
  {
    variants: {
      size: {
        [HlmInputSize.Default]: 'h-9 px-3 py-1.5 text-sm',
        [HlmInputSize.Sm]: 'h-7 px-2.5 py-1 text-xs',
      },
    },
    defaultVariants: {
      size: HlmInputSize.Default,
    },
  },
);

@Directive({
  selector: '[hlmInput]',
  host: {
    '[class]': '_computedClass()',
  },
})
export class HlmInputDirective {
  private readonly _size = signal<HlmInputSize>(HlmInputSize.Default);
  private readonly _userClass = signal<ClassValue>('');

  @Input()
  set size(value: HlmInputSize) {
    this._size.set(value);
  }

  @Input('class')
  set userClass(value: ClassValue) {
    this._userClass.set(value);
  }

  protected readonly _computedClass = computed<string>(() =>
    hlm(inputVariants({ size: this._size() }), this._userClass()),
  );
}
