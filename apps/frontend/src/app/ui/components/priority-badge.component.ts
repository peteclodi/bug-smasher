import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import {
  BugPriority,
  type BugPriorityMeta,
  getPriorityMeta,
  PriorityShape,
  ReportType,
} from '@bug-smasher/shared';

@Component({
  selector: 'bs-priority-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="bs-priority-pill"
      [class]="'bs-priority-pill bs-priority-' + meta().priority"
      [attr.title]="meta().code + ' ' + meta().label + ' — ' + meta().description"
      [attr.aria-label]="meta().code + ' ' + meta().label + ': ' + meta().description"
      [attr.data-priority]="meta().priority"
    >
      <svg
        class="bs-priority-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        @switch (meta().shape) {
          @case (shapes.Octagon) {
            <polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86" />
            <path d="M12 8v4" />
            <path d="M12 16h.01" />
          }
          @case (shapes.Triangle) {
            <polygon points="12 3 22 20 2 20" />
            <path d="M12 9v4" />
            <path d="M12 17h.01" />
          }
          @case (shapes.Diamond) {
            <polygon points="12 2 22 12 12 22 2 12" />
            <path d="M8 12h8" />
          }
          @case (shapes.Circle) {
            <circle cx="12" cy="12" r="9" />
            <path d="m8.5 11.5 3.5 3.5 3.5-3.5" />
          }
          @case (shapes.Square) {
            <rect x="4" y="4" width="16" height="16" rx="2" />
            <path d="M12 9v6" />
            <path d="M9 12h6" />
          }
        }
      </svg>
      <strong class="bs-priority-code">{{ meta().code }}</strong>
      @if (displayLabel()) {
        <span>{{ meta().label }}</span>
      }
    </span>
    @if (displayDescription()) {
      <span class="bs-priority-caption">{{ meta().description }}</span>
    }
  `,
})
export class PriorityBadgeComponent {
  readonly shapes = PriorityShape;

  readonly priority = input.required<BugPriority>();
  readonly reportType = input<ReportType>(ReportType.Bug);
  readonly displayLabel = input<boolean>(true);
  readonly displayDescription = input<boolean>(false);

  readonly meta = computed<BugPriorityMeta>(() =>
    getPriorityMeta(this.priority(), this.reportType()),
  );
}
