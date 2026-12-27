import { ChangeDetectionStrategy, Component } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular';
import { BugPlatform, BugPriority, BugStatus } from '@bug-smasher/shared/core';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { BugQueuePageComponent } from './bug-queue-page.component';

@Component({
  selector: 'bs-story-bug-detail-stub',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class StoryBugDetailStubComponent {}

const meta: Meta<BugQueuePageComponent> = {
  title: 'Admin/BugQueuePage',
  component: BugQueuePageComponent,
  decorators: [
    applicationConfig({
      providers: [
        provideRouter([
          { path: 'bugs/:bugId', component: StoryBugDetailStubComponent },
          { path: '**', component: StoryBugDetailStubComponent },
        ]),
      ],
    }),
  ],
};

export default meta;
type Story = StoryObj<BugQueuePageComponent>;

export const DefaultQueueAndTriage: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 reports shown');
    });

    // Bulky Priority Guide disclosure and Capture Target column are removed
    await expect(canvas.queryByTestId('priority-guide-disclosure')).not.toBeInTheDocument();
    const headers = Array.from(canvasElement.querySelectorAll('thead th')).map((th) =>
      th.textContent?.trim(),
    );
    await expect(headers.length).toBe(5);
    await expect(headers.some((h) => h?.includes('Capture Target'))).toBe(false);

    // Redundant Widget badge is suppressed on widget-sourced bugs
    await expect(canvas.queryAllByTestId('report-source-badge')).toHaveLength(0);

    // Priority legend "?" popover opens on click
    const legendTrigger = canvas.getByTestId('priority-legend-trigger');
    await userEvent.click(legendTrigger);
    const legendPopover = canvas.getByTestId('priority-legend-popover');
    await waitFor(async () => {
      await expect(legendPopover.matches(':popover-open')).toBe(true);
    });
    await userEvent.click(legendTrigger);

    // Filter by WASM platform and P1 Critical priority, verifying active filter pills
    const platformSelect = canvas.getByTestId('filter-platform') as HTMLSelectElement;
    await userEvent.selectOptions(platformSelect, BugPlatform.Wasm);

    const prioritySelect = canvas.getByTestId('filter-priority') as HTMLSelectElement;
    await userEvent.selectOptions(prioritySelect, BugPriority.P1);

    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('1 reports shown');
    });
    await expect(canvas.getByTestId('active-pill-platform')).toBeInTheDocument();
    await expect(canvas.getByTestId('active-pill-priority')).toBeInTheDocument();
    await expect(canvas.getByTestId('bug-row-bug-wasm-panic-001')).toBeInTheDocument();

    // Unified inline priority control & quick status triage (after clearing priority filter so row stays visible)
    await userEvent.click(canvas.getByTestId('remove-filter-priority'));
    await expect(canvas.queryByTestId('active-pill-priority')).not.toBeInTheDocument();

    const quickPriority = canvas.getByTestId(
      'quick-priority-bug-wasm-panic-001',
    ) as HTMLSelectElement;
    await userEvent.selectOptions(quickPriority, BugPriority.P2);
    await waitFor(async () => {
      await expect(quickPriority.value).toBe(BugPriority.P2);
      await expect(canvas.getByTestId('priority-control-bug-wasm-panic-001')).toHaveAttribute(
        'data-priority',
        BugPriority.P2,
      );
    });
    // Restore back to P1
    await userEvent.selectOptions(quickPriority, BugPriority.P1);
    await waitFor(async () => {
      await expect(quickPriority.value).toBe(BugPriority.P1);
    });

    const quickStatus = canvas.getByTestId('quick-status-bug-wasm-panic-001') as HTMLSelectElement;
    await userEvent.selectOptions(quickStatus, BugStatus.InProgress);
    await waitFor(async () => {
      await expect(quickStatus.value).toBe(BugStatus.InProgress);
    });

    // One-click reset via active filter pills bar
    await userEvent.click(canvas.getByTestId('clear-all-pills-btn'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 reports shown');
    });
  },
};

export const QuickChipsAndSearchToolbar: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 reports shown');
    });

    // P1-P2 quick chip filters to P1 and P2 bugs (3 of 4)
    const highPrioChip = canvas.getByTestId('quick-chip-high-priority');
    await userEvent.click(highPrioChip);
    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('3 reports shown');
      await expect(highPrioChip).toHaveAttribute('aria-pressed', 'true');
    });

    // WASM quick chip narrows further to 1 report
    const wasmChip = canvas.getByTestId('quick-chip-wasm');
    await userEvent.click(wasmChip);
    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('1 reports shown');
      await expect(wasmChip).toHaveAttribute('aria-pressed', 'true');
    });

    // "All" chip resets all active chips and filters
    await userEvent.click(canvas.getByTestId('quick-chip-all'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 reports shown');
    });

    // Search input shows clear button and clears cleanly
    const searchInput = canvas.getByTestId('filter-search') as HTMLInputElement;
    await userEvent.type(searchInput, 'voxel_mesher');
    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('1 reports shown');
    });
    const clearSearchBtn = canvas.getByTestId('clear-search-btn');
    await userEvent.click(clearSearchBtn);
    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 reports shown');
      await expect(searchInput.value).toBe('');
    });
  },
};

export const CopyLinkAndFullRowClick: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 reports shown');
    });

    // Copy link button copies URL, swaps to checkmark state, and stops row navigation
    let copiedText = '';
    const originalClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copiedText = value;
        },
      },
    });

    try {
      const copyBtn = canvas.getByTestId('copy-bug-link-bug-wasm-panic-001');
      await userEvent.click(copyBtn);
      await waitFor(async () => {
        await expect(copiedText).toBe(`${window.location.origin}/bugs/bug-wasm-panic-001`);
        await expect(copyBtn).toHaveAttribute('aria-label', 'Copied link for bug-wasm-panic-001');
      });

      // Clicking a non-interactive cell on the row navigates to /bugs/:bugId
      const row = canvas.getByTestId('bug-row-bug-wasm-panic-001');
      const platformCell = row.querySelector('td');
      await expect(platformCell).not.toBeNull();
      if (platformCell) {
        await userEvent.click(platformCell);
      }
      await waitFor(async () => {
        await expect(window.location.pathname).toContain('/bugs/bug-wasm-panic-001');
      });
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
    }
  },
};
