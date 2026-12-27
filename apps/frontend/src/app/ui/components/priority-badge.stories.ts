import { BUG_PRIORITY_ORDER, BugPriority } from '@bug-smasher/shared/core';
import type { Meta, StoryObj } from '@storybook/angular';
import { expect, within } from 'storybook/test';
import { PriorityBadgeComponent } from './priority-badge.component';

const meta: Meta<PriorityBadgeComponent> = {
  title: 'Components/PriorityBadge',
  component: PriorityBadgeComponent,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<PriorityBadgeComponent>;

export const CriticalP1: Story = {
  args: {
    priority: BugPriority.P1,
    displayLabel: true,
    displayDescription: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('P1')).toBeTruthy();
    await expect(canvas.getByText('Critical')).toBeTruthy();
  },
};

export const AllLevelsGuide: Story = {
  render: () => ({
    props: { levels: BUG_PRIORITY_ORDER },
    template: `
      <div class="bs-stack bs-gap-sm" style="max-width: 520px; padding: 1rem;">
        @for (lvl of levels; track lvl) {
          <div class="bs-row" style="align-items: center; gap: 0.75rem;">
            <bs-priority-badge [priority]="lvl" [displayDescription]="true" />
          </div>
        }
      </div>
    `,
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const code of ['P1', 'P2', 'P3', 'P4', 'P5']) {
      await expect(canvas.getByText(code)).toBeTruthy();
    }
  },
};
