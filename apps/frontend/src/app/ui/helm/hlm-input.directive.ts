import { computed, Directive, input } from '@angular/core';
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
  readonly size = input<HlmInputSize>(HlmInputSize.Default);
  readonly userClass = input<ClassValue>('', { alias: 'class' });

  protected readonly _computedClass = computed<string>(() =>
    hlm(inputVariants({ size: this.size() }), this.userClass()),
  );
}
