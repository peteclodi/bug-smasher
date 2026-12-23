import type { Meta, StoryObj } from '@storybook/angular';
import { BugPlatform, BugSeverity, BugStatus } from '@bug-smasher/shared';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { BugQueuePageComponent } from './bug-queue-page.component';

const meta: Meta<BugQueuePageComponent> = {
  title: 'Admin/BugQueuePage',
  component: BugQueuePageComponent,
};

export default meta;
type Story = StoryObj<BugQueuePageComponent>;

export const DefaultQueueAndTriage: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 bugs shown');
    });

    // Filter by WASM platform and Critical severity
    const platformSelect = canvas.getByTestId('filter-platform') as HTMLSelectElement;
    await userEvent.selectOptions(platformSelect, BugPlatform.Wasm);

    const severitySelect = canvas.getByTestId('filter-severity') as HTMLSelectElement;
    await userEvent.selectOptions(severitySelect, BugSeverity.Critical);

    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('1 bugs shown');
    });
    await expect(canvas.getByTestId('bug-row-bug-wasm-panic-001')).toBeInTheDocument();

    // Quick status triage change on the filtered row
    const quickStatus = canvas.getByTestId('quick-status-bug-wasm-panic-001') as HTMLSelectElement;
    await userEvent.selectOptions(quickStatus, BugStatus.InProgress);

    await waitFor(async () => {
      await expect(quickStatus.value).toBe(BugStatus.InProgress);
    });

    // Reset filters and verify full queue returns
    await userEvent.click(canvas.getByTestId('reset-filters-btn'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 bugs shown');
    });
  },
};

export const WasmErrorFilterOnly: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('4 bugs shown');
    });

    const wasmCheckbox = canvas.getByTestId('filter-wasm-checkbox');
    await userEvent.click(wasmCheckbox);

    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-count')).toHaveTextContent('1 bugs shown');
    });
  },
};
