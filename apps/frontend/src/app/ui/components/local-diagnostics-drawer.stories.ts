import { LogLevel } from '@bug-smasher/shared/core';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular';
import { expect, userEvent, within } from 'storybook/test';
import { LocalDiagnosticsService } from '../../application/local-diagnostics.service';
import { LocalDiagnosticsDrawerComponent } from './local-diagnostics-drawer.component';

const meta: Meta<LocalDiagnosticsDrawerComponent> = {
  title: 'Components/LocalDiagnosticsDrawer',
  component: LocalDiagnosticsDrawerComponent,
  decorators: [
    applicationConfig({
      providers: [LocalDiagnosticsService],
    }),
  ],
  render: () => ({
    props: {},
  }),
};

export default meta;
type Story = StoryObj<LocalDiagnosticsDrawerComponent>;

export const InteractiveCaptureAndFilter: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggle = await canvas.findByTestId('local-diagnostics-toggle');
    await userEvent.click(toggle);

    const drawer = await canvas.findByTestId('local-diagnostics-drawer');
    expect(drawer).toBeTruthy();

    // Verify tabs switch cleanly
    const networkTab = await canvas.findByTestId('local-diag-tab-network');
    await userEvent.click(networkTab);
    expect(networkTab.getAttribute('aria-selected')).toBe('true');

    // Switch back to logs and test level filter
    const logsTab = await canvas.findByTestId('local-diag-tab-logs');
    await userEvent.click(logsTab);
    const levelSelect = await canvas.findByTestId('local-diag-level-filter');
    await userEvent.selectOptions(levelSelect, LogLevel.Error);
    expect((levelSelect as HTMLSelectElement).value).toBe(LogLevel.Error);

    // Clear and close
    await userEvent.click(await canvas.findByTestId('local-diag-clear'));
    expect(canvas.getByTestId('local-diagnostics-count').textContent?.trim()).toBe('0');
    await userEvent.click(await canvas.findByTestId('local-diag-close'));
  },
};
